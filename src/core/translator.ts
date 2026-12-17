import type { TranslationProvider } from './types';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function sanitizeLineForBatch(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').trim();
}

export async function translateBatchWithGoogle(
  texts: string[],
  fetchFn: FetchLike = fetch,
): Promise<string[]> {
  if (texts.length === 0) return [];

  const sanitized = texts.map(sanitizeLineForBatch);
  const joined = sanitized.join('\n');
  const encodedQuery = encodeURIComponent(joined);

  // Tự chia nhỏ nếu URL quá dài để tránh lỗi HTTP 414 URI Too Long
  if (encodedQuery.length > 1400 && sanitized.length > 1) {
    const mid = Math.ceil(sanitized.length / 2);
    const [left, right] = await Promise.all([
      translateBatchWithGoogle(sanitized.slice(0, mid), fetchFn),
      translateBatchWithGoogle(sanitized.slice(mid), fetchFn),
    ]);
    return [...left, ...right];
  }

  const url =
    'https://translate.googleapis.com/translate_a/single' +
    `?client=gtx&sl=en&tl=vi&dt=t&q=${encodedQuery}`;

  const response = await fetchFn(url, { method: 'GET' });
  if (!response.ok) {
    throw new Error(`Google Translate HTTP ${response.status}`);
  }

  const data: unknown = await response.json();
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new Error('Phản hồi Google Translate không hợp lệ');
  }

  const fullTranslated = (data[0] as unknown[])
    .map((part) => (Array.isArray(part) && typeof part[0] === 'string' ? part[0] : ''))
    .join('');

  if (sanitized.length === 1) {
    return [fullTranslated.trim()];
  }

  const splitLines = fullTranslated.split('\n').map((l) => l.trim());

  if (splitLines.length !== sanitized.length) {
    const mid = Math.ceil(sanitized.length / 2);
    const [left, right] = await Promise.all([
      translateBatchWithGoogle(sanitized.slice(0, mid), fetchFn),
      translateBatchWithGoogle(sanitized.slice(mid), fetchFn),
    ]);
    return [...left, ...right];
  }

  return splitLines;
}

export async function translateBatchWithOpenAI(
  texts: string[],
  apiKey: string,
  model: string,
  fetchFn: FetchLike = fetch,
): Promise<string[]> {
  if (texts.length === 0) return [];
  const chosenModel = model.trim() || 'gpt-4o-mini';

  const response = await fetchFn('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: chosenModel,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'You are a professional subtitle translator. Translate each English subtitle line in the input array into natural, concise Vietnamese. Return strictly a JSON object: {"translations": [...]} with the exact same array length and order.',
        },
        {
          role: 'user',
          content: JSON.stringify({ lines: texts.map(sanitizeLineForBatch) }),
        },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };

  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('OpenAI không trả về nội dung');
  }

  const parsed = JSON.parse(content) as { translations?: unknown };
  if (!Array.isArray(parsed.translations) || parsed.translations.length !== texts.length) {
    throw new Error('Số lượng câu dịch OpenAI không khớp');
  }

  return parsed.translations.map((item) => String(item).trim());
}

export async function translateBatchWithGemini(
  texts: string[],
  apiKey: string,
  model: string,
  fetchFn: FetchLike = fetch,
): Promise<string[]> {
  if (texts.length === 0) return [];
  const chosenModel = model.trim() || 'gemini-2.0-flash';
  const endpoint =
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent` +
    `?key=${encodeURIComponent(apiKey.trim())}`;

  const response = await fetchFn(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text:
                'Translate each English subtitle line in the JSON array below into natural, concise Vietnamese. ' +
                'Return strictly a JSON object {"translations": [...]} with the exact same length and order.\n' +
                JSON.stringify({ lines: texts.map(sanitizeLineForBatch) }),
            },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`Gemini HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };

  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini không trả về nội dung');
  }

  const parsed = JSON.parse(rawText) as { translations?: unknown };
  if (!Array.isArray(parsed.translations) || parsed.translations.length !== texts.length) {
    throw new Error('Số lượng câu dịch Gemini không khớp');
  }

  return parsed.translations.map((item) => String(item).trim());
}

export async function translateBatch(
  texts: string[],
  provider: TranslationProvider,
  apiKey: string,
  model: string,
  fetchFn: FetchLike = fetch,
): Promise<{ translations: string[]; usedFallback: boolean; warning?: string }> {
  if (texts.length === 0) {
    return { translations: [], usedFallback: false };
  }

  if (provider === 'openai' && apiKey.trim()) {
    try {
      const translations = await translateBatchWithOpenAI(texts, apiKey, model, fetchFn);
      return { translations, usedFallback: false };
    } catch (err) {
      const fallback = await translateBatchWithGoogle(texts, fetchFn);
      return {
        translations: fallback,
        usedFallback: true,
        warning: `OpenAI lỗi (${err instanceof Error ? err.message : 'unknown'}), đã chuyển sang Google Translate.`,
      };
    }
  }

  if (provider === 'gemini' && apiKey.trim()) {
    try {
      const translations = await translateBatchWithGemini(texts, apiKey, model, fetchFn);
      return { translations, usedFallback: false };
    } catch (err) {
      const fallback = await translateBatchWithGoogle(texts, fetchFn);
      return {
        translations: fallback,
        usedFallback: true,
        warning: `Gemini lỗi (${err instanceof Error ? err.message : 'unknown'}), đã chuyển sang Google Translate.`,
      };
    }
  }

  const translations = await translateBatchWithGoogle(texts, fetchFn);
  return { translations, usedFallback: false };
}

import {
  DEFAULT_SETTINGS,
  type DisplayMode,
  type DubEngine,
  type ExtensionSettings,
  type PaceStatus,
  type TranslationProvider,
} from '../core/types';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

interface PaceQueryResponse {
  ok?: boolean;
  pace?: PaceStatus;
}

async function refreshLivePaceBox(
  box: HTMLDivElement,
  autoEnabled: boolean,
): Promise<void> {
  if (!autoEnabled) {
    box.textContent = 'Đang tắt tự nhận diện (dùng tốc độ cố định bên dưới).';
    return;
  }

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tabId = tabs[0]?.id;
    if (typeof tabId !== 'number') return;

    const res = (await chrome.tabs.sendMessage(tabId, {
      type: 'GET_PACE_STATUS',
    })) as PaceQueryResponse | undefined;

    if (res?.ok && res.pace) {
      const p = res.pace;
      box.textContent =
        `Người nói: ~${p.wpm} từ/phút (${p.label}) • Đang đọc: ${p.lastAppliedRate.toFixed(2)}x`;
    }
  } catch {
    box.textContent = 'Mở video YouTube để tự động đo tốc độ người nói.';
  }
}

async function initPopup(): Promise<void> {
  const enabledInput = byId<HTMLInputElement>('enabled');
  const displayModeSelect = byId<HTMLSelectElement>('displayMode');
  const hideNativeInput = byId<HTMLInputElement>('hideNativeCaptions');
  const fontSizeInput = byId<HTMLInputElement>('fontSize');
  const fontSizeValue = byId<HTMLSpanElement>('fontSizeValue');
  const bgOpacityInput = byId<HTMLInputElement>('bgOpacity');
  const bgOpacityValue = byId<HTMLSpanElement>('bgOpacityValue');

  const dubEnabledInput = byId<HTMLInputElement>('dubEnabled');
  const dubEngineSelect = byId<HTMLSelectElement>('dubEngine');
  const autoMatchInput = byId<HTMLInputElement>('autoMatchSpeakerPace');
  const paceLiveBox = byId<HTMLDivElement>('paceLiveBox');
  const dubRateInput = byId<HTMLInputElement>('dubRate');
  const dubRateValue = byId<HTMLSpanElement>('dubRateValue');
  const dubVolumeInput = byId<HTMLInputElement>('dubVolume');
  const dubVolumeValue = byId<HTMLSpanElement>('dubVolumeValue');
  const duckOriginalInput = byId<HTMLInputElement>('duckOriginalAudio');
  const duckVolumeField = byId<HTMLDivElement>('duckVolumeField');
  const originalDuckInput = byId<HTMLInputElement>('originalDuckVolume');
  const originalDuckValue = byId<HTMLSpanElement>('originalDuckVolumeValue');

  const providerSelect = byId<HTMLSelectElement>('provider');
  const apiFields = byId<HTMLDivElement>('apiFields');
  const apiKeyInput = byId<HTMLInputElement>('apiKey');
  const modelInput = byId<HTMLInputElement>('model');
  const openaiTtsVoiceSelect = byId<HTMLSelectElement>('openaiTtsVoice');
  const clearCacheBtn = byId<HTMLButtonElement>('clearCacheBtn');
  const statusText = byId<HTMLParagraphElement>('statusText');

  const rawStored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  const stored: ExtensionSettings = {
    ...DEFAULT_SETTINGS,
    ...(rawStored as Partial<ExtensionSettings>),
  };

  enabledInput.checked = stored.enabled;
  displayModeSelect.value = stored.displayMode;
  hideNativeInput.checked = stored.hideNativeCaptions;
  fontSizeInput.value = String(stored.fontSize);
  fontSizeValue.textContent = `${stored.fontSize}px`;
  bgOpacityInput.value = String(Math.round(stored.bgOpacity * 100));
  bgOpacityValue.textContent = `${Math.round(stored.bgOpacity * 100)}%`;

  dubEnabledInput.checked = stored.dubEnabled;
  dubEngineSelect.value = stored.dubEngine;
  autoMatchInput.checked = stored.autoMatchSpeakerPace;
  dubRateInput.value = String(stored.dubRate);
  dubRateValue.textContent = `${stored.dubRate.toFixed(2)}x`;
  dubVolumeInput.value = String(Math.round(stored.dubVolume * 100));
  dubVolumeValue.textContent = `${Math.round(stored.dubVolume * 100)}%`;
  duckOriginalInput.checked = stored.duckOriginalAudio;
  originalDuckInput.value = String(Math.round(stored.originalDuckVolume * 100));
  originalDuckValue.textContent = `${Math.round(stored.originalDuckVolume * 100)}%`;

  providerSelect.value = stored.provider;
  apiKeyInput.value = stored.apiKey;
  modelInput.value = stored.model;
  openaiTtsVoiceSelect.value = stored.openaiTtsVoice;

  const toggleDynamicFields = () => {
    const needsKey = providerSelect.value !== 'google' || dubEngineSelect.value === 'openai-tts';
    apiFields.classList.toggle('hidden', !needsKey);
    duckVolumeField.classList.toggle('hidden', !duckOriginalInput.checked);
  };
  toggleDynamicFields();

  const savePartial = (partial: Partial<ExtensionSettings>) => {
    void chrome.storage.sync.set(partial);
    statusText.textContent = 'Đã lưu cài đặt';
    window.setTimeout(() => {
      if (statusText.textContent === 'Đã lưu cài đặt') {
        statusText.textContent = '';
      }
    }, 1500);
  };

  enabledInput.addEventListener('change', () => savePartial({ enabled: enabledInput.checked }));
  displayModeSelect.addEventListener('change', () =>
    savePartial({ displayMode: displayModeSelect.value as DisplayMode }),
  );
  hideNativeInput.addEventListener('change', () =>
    savePartial({ hideNativeCaptions: hideNativeInput.checked }),
  );

  fontSizeInput.addEventListener('input', () => {
    const val = Number(fontSizeInput.value);
    fontSizeValue.textContent = `${val}px`;
    savePartial({ fontSize: val });
  });

  bgOpacityInput.addEventListener('input', () => {
    const pct = Number(bgOpacityInput.value);
    bgOpacityValue.textContent = `${pct}%`;
    savePartial({ bgOpacity: pct / 100 });
  });

  dubEnabledInput.addEventListener('change', () =>
    savePartial({ dubEnabled: dubEnabledInput.checked }),
  );

  dubEngineSelect.addEventListener('change', () => {
    toggleDynamicFields();
    savePartial({ dubEngine: dubEngineSelect.value as DubEngine });
  });

  autoMatchInput.addEventListener('change', () => {
    savePartial({ autoMatchSpeakerPace: autoMatchInput.checked });
    void refreshLivePaceBox(paceLiveBox, autoMatchInput.checked);
  });

  dubRateInput.addEventListener('input', () => {
    const rate = Number(dubRateInput.value);
    dubRateValue.textContent = `${rate.toFixed(2)}x`;
    savePartial({ dubRate: rate });
  });

  dubVolumeInput.addEventListener('input', () => {
    const pct = Number(dubVolumeInput.value);
    dubVolumeValue.textContent = `${pct}%`;
    savePartial({ dubVolume: pct / 100 });
  });

  duckOriginalInput.addEventListener('change', () => {
    toggleDynamicFields();
    savePartial({ duckOriginalAudio: duckOriginalInput.checked });
  });

  originalDuckInput.addEventListener('input', () => {
    const pct = Number(originalDuckInput.value);
    originalDuckValue.textContent = `${pct}%`;
    savePartial({ originalDuckVolume: pct / 100 });
  });

  providerSelect.addEventListener('change', () => {
    toggleDynamicFields();
    savePartial({ provider: providerSelect.value as TranslationProvider });
  });

  apiKeyInput.addEventListener('change', () => savePartial({ apiKey: apiKeyInput.value.trim() }));
  modelInput.addEventListener('change', () => savePartial({ model: modelInput.value.trim() }));
  openaiTtsVoiceSelect.addEventListener('change', () =>
    savePartial({ openaiTtsVoice: openaiTtsVoiceSelect.value }),
  );

  clearCacheBtn.addEventListener('click', () => {
    void chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' }).then(() => {
      statusText.textContent = 'Đã xóa toàn bộ bộ nhớ đệm phụ đề';
    });
  });

  void refreshLivePaceBox(paceLiveBox, autoMatchInput.checked);
  window.setInterval(() => {
    void refreshLivePaceBox(paceLiveBox, autoMatchInput.checked);
  }, 1000);
}

void initPopup();

import {
  DEFAULT_SETTINGS,
  type DisplayMode,
  type ExtensionSettings,
  type TranslationProvider,
} from '../core/types';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

async function initPopup(): Promise<void> {
  const enabledInput = byId<HTMLInputElement>('enabled');
  const displayModeSelect = byId<HTMLSelectElement>('displayMode');
  const hideNativeInput = byId<HTMLInputElement>('hideNativeCaptions');
  const fontSizeInput = byId<HTMLInputElement>('fontSize');
  const fontSizeValue = byId<HTMLSpanElement>('fontSizeValue');
  const bgOpacityInput = byId<HTMLInputElement>('bgOpacity');
  const bgOpacityValue = byId<HTMLSpanElement>('bgOpacityValue');
  const providerSelect = byId<HTMLSelectElement>('provider');
  const apiFields = byId<HTMLDivElement>('apiFields');
  const apiKeyInput = byId<HTMLInputElement>('apiKey');
  const modelInput = byId<HTMLInputElement>('model');
  const clearCacheBtn = byId<HTMLButtonElement>('clearCacheBtn');
  const statusText = byId<HTMLParagraphElement>('statusText');

  const stored = (await chrome.storage.sync.get(DEFAULT_SETTINGS)) as ExtensionSettings;

  enabledInput.checked = stored.enabled;
  displayModeSelect.value = stored.displayMode;
  hideNativeInput.checked = stored.hideNativeCaptions;
  fontSizeInput.value = String(stored.fontSize);
  fontSizeValue.textContent = `${stored.fontSize}px`;
  bgOpacityInput.value = String(Math.round(stored.bgOpacity * 100));
  bgOpacityValue.textContent = `${Math.round(stored.bgOpacity * 100)}%`;
  providerSelect.value = stored.provider;
  apiKeyInput.value = stored.apiKey;
  modelInput.value = stored.model;

  const toggleApiFields = () => {
    apiFields.classList.toggle('hidden', providerSelect.value === 'google');
  };
  toggleApiFields();

  const savePartial = (partial: Partial<ExtensionSettings>) => {
    void chrome.storage.sync.set(partial);
    statusText.textContent = 'Đã lưu cài đặt';
    window.setTimeout(() => {
      if (statusText.textContent === 'Đã lưu cài đặt') {
        statusText.textContent = '';
      }
    }, 1500);
  };

  enabledInput.addEventListener('change', () => {
    savePartial({ enabled: enabledInput.checked });
  });

  displayModeSelect.addEventListener('change', () => {
    savePartial({ displayMode: displayModeSelect.value as DisplayMode });
  });

  hideNativeInput.addEventListener('change', () => {
    savePartial({ hideNativeCaptions: hideNativeInput.checked });
  });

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

  providerSelect.addEventListener('change', () => {
    toggleApiFields();
    savePartial({ provider: providerSelect.value as TranslationProvider });
  });

  apiKeyInput.addEventListener('change', () => {
    savePartial({ apiKey: apiKeyInput.value.trim() });
  });

  modelInput.addEventListener('change', () => {
    savePartial({ model: modelInput.value.trim() });
  });

  clearCacheBtn.addEventListener('click', () => {
    void chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' }).then(() => {
      statusText.textContent = 'Đã xóa toàn bộ bộ nhớ đệm phụ đề';
    });
  });
}

void initPopup();

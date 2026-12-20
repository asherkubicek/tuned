const EQ_BAND_LABELS = ["31", "62", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"];
const EQ_BAND_ARIA_LABELS = [
  "31 Hz",
  "62 Hz",
  "125 Hz",
  "250 Hz",
  "500 Hz",
  "1 kHz",
  "2 kHz",
  "4 kHz",
  "8 kHz",
  "16 kHz"
];
const EQ_MIN_DB = -12;
const EQ_MAX_DB = 12;
const EQ_STEP_DB = 0.5;
const EQ_BAND_COUNT = EQ_BAND_LABELS.length;
const DEFAULT_EQ_BANDS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const DEFAULT_EQ_PRESET = "flat";

const CUSTOM_EQ_SLOT_IDS = ["custom-1", "custom-2"];
const DEFAULT_CUSTOM_EQ_SLOTS = {
  "custom-1": [...DEFAULT_EQ_BANDS],
  "custom-2": [...DEFAULT_EQ_BANDS]
};

const EQ_PRESETS = [
  { id: "flat", name: "Flat", bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: "v-shape", name: "V-Shape", bands: [5, 4, 2, -1, -3, -2, 1, 3, 4, 5] },
  { id: "bass-boost", name: "Bass Boost", bands: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0] },
  { id: "vocal", name: "Vocal", bands: [-2, -2, -1, 1, 3, 4, 3, 1, 0, -1] },
  { id: "rock", name: "Rock", bands: [4, 3, 1, -1, -2, 0, 2, 3, 4, 3] },
  { id: "hip-hop", name: "Hip-Hop", bands: [5, 5, 3, 1, -1, -1, 1, 2, 3, 2] },
  { id: "pop", name: "Pop", bands: [-1, 1, 3, 3, 1, 0, 1, 2, 3, 2] },
  { id: "electronic", name: "Electronic", bands: [5, 4, 2, 0, -2, 0, 2, 3, 4, 5] },
  { id: "custom-1", name: "Custom 1", bands: [...DEFAULT_EQ_BANDS], custom: true },
  { id: "custom-2", name: "Custom 2", bands: [...DEFAULT_EQ_BANDS], custom: true }
];

const DEFAULTS = {
  speed: 1,
  preservePitch: false,
  bass: 0,
  volume: 100
};

const sliders = {
  speed: document.querySelector("#speed"),
  bass: document.querySelector("#bass"),
  volume: document.querySelector("#volume")
};

const valueFields = {
  speed: document.querySelector("#speed-value"),
  bass: document.querySelector("#bass-value"),
  volume: document.querySelector("#volume-value")
};

const sliderRanges = {
  speed: { min: 0.25, max: 2.5, defaultValue: 1, step: 0.01, decimals: 2 },
  bass: { min: -15, max: 15, defaultValue: 0, step: 0.5, decimals: 1 },
  volume: { min: 0, max: 300, defaultValue: 100, step: 1, decimals: 0 }
};

const valueRanges = {
  speed: { min: 0.0625, max: 16, step: null, decimals: 4 },
  bass: { min: -40, max: 40, step: 0.5, decimals: 1 },
  volume: { min: 0, max: 1000, step: 1, decimals: 0 }
};

const mainView = document.querySelector("#main-view");
const eqView = document.querySelector("#eq-view");
const eqOpenButton = document.querySelector("#eq-open");
const eqBackButton = document.querySelector("#eq-back");
const eqResetButton = document.querySelector("#eq-reset");
const eqPresetBadge = document.querySelector("#eq-preset-badge");
const eqBandsContainer = document.querySelector("#eq-bands");
const eqPresetsContainer = document.querySelector("#eq-presets");
const eqBassNote = document.querySelector("#eq-bass-note");
const eqActiveBadge = document.querySelector("#eq-active-badge");
const status = document.querySelector("#status");
const preservePitch = document.querySelector("#preserve-pitch");
const resetButton = document.querySelector("#reset");
const settingsControl = document.querySelector(".settings-control");
const settingsToggle = document.querySelector("#settings-toggle");
const settingsPopover = document.querySelector("#settings-popover");
const accentOptions = [...document.querySelectorAll(".accent-option")];
const themeButtons = [...document.querySelectorAll("[data-theme-choice]")];
const scaleDecreaseButton = document.querySelector("#scale-decrease");
const scaleIncreaseButton = document.querySelector("#scale-increase");
const scaleValue = document.querySelector("#scale-value");
const captureToggle = document.querySelector("#capture-toggle");
const detectedKey = document.querySelector("#detected-key");
const waveform = document.querySelector(".waveform");
const waveformBars = waveform ? [...waveform.querySelectorAll(".waveform-bar")] : [];
const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

const currentSettings = {
  ...DEFAULTS,
  eqBands: [...DEFAULT_EQ_BANDS],
  eqPreset: DEFAULT_EQ_PRESET
};

const DEFAULT_THEME = "dark";
const DEFAULT_ACCENT = "blue";
const ACCENT_PRESETS = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "monochrome"];
const DEFAULT_UI_SCALE = 1;
const MIN_UI_SCALE = 0.75;
const MAX_UI_SCALE = 1.5;
const UI_SCALE_STEP = 0.05;
const STORAGE_DEFAULTS = {
  ...DEFAULTS,
  eqBands: [...DEFAULT_EQ_BANDS],
  eqPreset: DEFAULT_EQ_PRESET,
  customEqSlots: {
    "custom-1": [...DEFAULT_EQ_BANDS],
    "custom-2": [...DEFAULT_EQ_BANDS]
  },
  theme: DEFAULT_THEME,
  accent: DEFAULT_ACCENT,
  uiScale: DEFAULT_UI_SCALE
};

let customEqSlots = {
  "custom-1": [...DEFAULT_EQ_BANDS],
  "custom-2": [...DEFAULT_EQ_BANDS]
};

let uiScale = DEFAULT_UI_SCALE;
let activeTabId;
let captureActive = false;
let visualizerPort;
let visualizerSource;
let visualizerReconnectTimer;
let popupClosing = false;
let pendingStoragePatch = {};
let storageFlushTimer;
let storageFlushTask;
let pendingSaveMessage = "";
let activeDragState;

const eqBandSliders = [];
const eqBandValueLabels = [];
const eqPresetButtons = new Map();

const WAVEFORM_LERP_FACTOR = 0.26;
const WAVEFORM_SETTLE_EPSILON = 0.002;
const targetBars = new Array(waveformBars.length).fill(0);
const displayBars = new Array(waveformBars.length).fill(0);
let waveformRafId;

const SLIDER_MAX = 1000;
const SLIDER_MIDDLE = SLIDER_MAX / 2;
const SNAP_TOLERANCE = 1;
const STORAGE_DEBOUNCE_MS = 180;

function toDisplayNumber(key, value) {
  const numeric = Number(value);
  if (key === "speed") {
    return Number((numeric * 100).toFixed(2));
  }
  return numeric;
}

function fromDisplayNumber(key, value) {
  const numeric = Number(value);
  if (key === "speed") {
    return numeric / 100;
  }
  return numeric;
}

function formatNumber(key, value) {
  const numeric = Number(value);
  if (key === "speed") {
    return String(toDisplayNumber(key, numeric));
  }
  return numeric.toFixed(valueRanges[key].decimals);
}

function formatValue(key, value) {
  switch (key) {
    case "speed":
      return `${formatNumber(key, value)}%`;
    case "bass":
      return `${formatNumber(key, value)} dB`;
    case "volume":
      return `${formatNumber(key, value)}%`;
  }
}

function normalizeEqBand(rawValue) {
  const numeric = Number(rawValue);
  if (!Number.isFinite(numeric)) {
    return 0;
  }
  const bounded = Math.min(EQ_MAX_DB, Math.max(EQ_MIN_DB, numeric));
  const stepped = Math.round(bounded / EQ_STEP_DB) * EQ_STEP_DB;
  return stepped === 0 ? 0 : Number(stepped.toFixed(1));
}

function normalizeEqBands(rawBands) {
  if (!Array.isArray(rawBands)) {
    return [...DEFAULT_EQ_BANDS];
  }
  return Array.from({ length: EQ_BAND_COUNT }, (_, index) => normalizeEqBand(rawBands[index]));
}

function eqBandsEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== EQ_BAND_COUNT || b.length !== EQ_BAND_COUNT) {
    return false;
  }
  return a.every((value, index) => value === b[index]);
}

function isCustomEqSlot(presetId) {
  return CUSTOM_EQ_SLOT_IDS.includes(presetId);
}

function normalizeCustomEqSlots(rawSlots) {
  const result = {};
  for (const id of CUSTOM_EQ_SLOT_IDS) {
    result[id] = rawSlots && Array.isArray(rawSlots[id])
      ? normalizeEqBands(rawSlots[id])
      : [...DEFAULT_CUSTOM_EQ_SLOTS[id]];
  }
  return result;
}

function cloneCustomEqSlots() {
  const copy = {};
  for (const id of CUSTOM_EQ_SLOT_IDS) {
    copy[id] = [...customEqSlots[id]];
  }
  return copy;
}

function findMatchingEqPreset(bands) {
  const preset = EQ_PRESETS.find((item) => !item.custom && eqBandsEqual(item.bands, bands));
  return preset ? preset.id : "custom";
}

function getEqPresetName(presetId) {
  const preset = EQ_PRESETS.find((item) => item.id === presetId);
  return preset ? preset.name : "Custom";
}

function formatEqDb(value) {
  const normalized = normalizeEqBand(value);
  if (normalized === 0) {
    return "0";
  }
  const text = Number.isInteger(normalized) ? String(normalized) : normalized.toFixed(1);
  return normalized > 0 ? `+${text}` : text;
}

function updateEqBandUi(index, value) {
  const normalized = normalizeEqBand(value);
  const slider = eqBandSliders[index];
  const label = eqBandValueLabels[index];
  if (slider) {
    const nextValue = String(normalized);
    if (slider.value !== nextValue) {
      slider.value = nextValue;
    }
    const percent = ((normalized - EQ_MIN_DB) / (EQ_MAX_DB - EQ_MIN_DB)) * 100;
    const fillStart = Math.min(50, percent);
    const fillEnd = Math.max(50, percent);
    slider.style.setProperty("--eq-fill-start", `${fillStart}%`);
    slider.style.setProperty("--eq-fill-end", `${fillEnd}%`);
    slider.setAttribute("aria-valuenow", String(normalized));
    slider.setAttribute("aria-valuetext", `${formatEqDb(normalized)} dB`);
  }
  if (label) {
    label.textContent = formatEqDb(normalized);
    if (normalized !== 0) {
      label.dataset.nonzero = "true";
    } else {
      delete label.dataset.nonzero;
    }
  }
}

function updateEqActiveBadge() {
  if (!eqActiveBadge) {
    return;
  }
  const hasActiveEq = currentSettings.eqBands.some((band) => Math.abs(band) > 0.0001);
  eqActiveBadge.hidden = !hasActiveEq;
}

function updateEqPresetUi(presetId) {
  currentSettings.eqPreset = presetId;
  if (eqPresetBadge) {
    eqPresetBadge.textContent = getEqPresetName(presetId);
  }
  for (const [id, button] of eqPresetButtons.entries()) {
    button.setAttribute("aria-pressed", String(id === presetId));
  }
  updateEqActiveBadge();
}

function displayEqSettings(bands, presetId) {
  const normalizedBands = normalizeEqBands(bands);
  currentSettings.eqBands = normalizedBands;
  for (let i = 0; i < EQ_BAND_COUNT; i += 1) {
    updateEqBandUi(i, normalizedBands[i]);
  }
  const resolvedPreset = isCustomEqSlot(presetId)
    ? presetId
    : findMatchingEqPreset(normalizedBands);
  updateEqPresetUi(resolvedPreset);
}

function applyEqBands(bands, { presetId, immediate = false, message = "EQ updated" } = {}) {
  const normalizedBands = normalizeEqBands(bands);
  let resolvedPreset;
  if (isCustomEqSlot(presetId)) {
    resolvedPreset = presetId;
  } else if (presetId && EQ_PRESETS.some((p) => p.id === presetId && !p.custom && eqBandsEqual(p.bands, normalizedBands))) {
    resolvedPreset = presetId;
  } else {
    resolvedPreset = findMatchingEqPreset(normalizedBands);
  }
  currentSettings.eqBands = normalizedBands;
  for (let i = 0; i < EQ_BAND_COUNT; i += 1) {
    updateEqBandUi(i, normalizedBands[i]);
  }
  updateEqPresetUi(resolvedPreset);
  const patch = { eqBands: [...normalizedBands], eqPreset: resolvedPreset };
  if (isCustomEqSlot(resolvedPreset)) {
    customEqSlots[resolvedPreset] = [...normalizedBands];
    patch.customEqSlots = cloneCustomEqSlots();
  }
  saveSettings(patch, message, { immediate });
}

function buildEqUi() {
  if (!eqBandsContainer || !eqPresetsContainer) {
    return;
  }

  const bandsFragment = document.createDocumentFragment();
  for (let i = 0; i < EQ_BAND_COUNT; i += 1) {
    const band = document.createElement("div");
    band.className = "eq-band";

    const valueLabel = document.createElement("span");
    valueLabel.className = "eq-band-value";
    valueLabel.textContent = "0";
    valueLabel.setAttribute("aria-hidden", "true");

    const sliderWrap = document.createElement("div");
    sliderWrap.className = "eq-slider-wrap";

    const slider = document.createElement("input");
    slider.type = "range";
    slider.className = "eq-slider";
    slider.id = `eq-band-${i}`;
    slider.min = String(EQ_MIN_DB);
    slider.max = String(EQ_MAX_DB);
    slider.step = String(EQ_STEP_DB);
    slider.value = "0";
    slider.setAttribute("aria-label", `${EQ_BAND_ARIA_LABELS[i]} equalizer band`);
    slider.setAttribute("aria-valuemin", String(EQ_MIN_DB));
    slider.setAttribute("aria-valuemax", String(EQ_MAX_DB));
    slider.setAttribute("aria-valuenow", "0");
    slider.setAttribute("aria-valuetext", "0 dB");

    const eqDragState = { active: false, lastValue: 0, locked: false };
    slider.addEventListener("pointerdown", () => {
      eqDragState.active = true;
      eqDragState.lastValue = normalizeEqBand(slider.value);
      eqDragState.locked = false;
    });
    const endEqDrag = () => {
      eqDragState.active = false;
      eqDragState.locked = false;
    };
    document.addEventListener("pointerup", endEqDrag);
    document.addEventListener("pointercancel", endEqDrag);

    slider.addEventListener("input", () => {
      const rawValue = normalizeEqBand(slider.value);
      let nextValue = rawValue;
      if (eqDragState.active) {
        if (eqDragState.locked) {
          nextValue = 0;
        } else if (
          (eqDragState.lastValue < 0 && rawValue >= 0)
          || (eqDragState.lastValue > 0 && rawValue <= 0)
        ) {
          eqDragState.locked = true;
          nextValue = 0;
        }
        eqDragState.lastValue = nextValue;
        if (eqDragState.locked && slider.value !== "0") {
          slider.value = "0";
        }
      }
      if (nextValue === currentSettings.eqBands[i]) {
        return;
      }
      const nextBands = [...currentSettings.eqBands];
      nextBands[i] = nextValue;
      currentSettings.eqBands = nextBands;
      updateEqBandUi(i, nextValue);
      const nextPreset = isCustomEqSlot(currentSettings.eqPreset)
        ? currentSettings.eqPreset
        : findMatchingEqPreset(nextBands);
      updateEqPresetUi(nextPreset);
      const patch = { eqBands: [...nextBands], eqPreset: nextPreset };
      if (isCustomEqSlot(nextPreset)) {
        customEqSlots[nextPreset] = [...nextBands];
        patch.customEqSlots = cloneCustomEqSlots();
      }
      saveSettings(patch, "EQ updated");
    });

    slider.addEventListener("change", () => flushStoragePatch());

    slider.addEventListener("dblclick", () => {
      const nextBands = [...currentSettings.eqBands];
      nextBands[i] = 0;
      const presetId = isCustomEqSlot(currentSettings.eqPreset)
        ? currentSettings.eqPreset
        : undefined;
      applyEqBands(nextBands, { presetId, immediate: true, message: "EQ band reset" });
    });

    slider.addEventListener("wheel", (event) => {
      if (event.deltaY === 0) {
        return;
      }
      event.preventDefault();
      const delta = event.deltaY < 0 ? EQ_STEP_DB : -EQ_STEP_DB;
      const nextValue = normalizeEqBand(currentSettings.eqBands[i] + delta);
      if (nextValue === currentSettings.eqBands[i]) {
        return;
      }
      const nextBands = [...currentSettings.eqBands];
      nextBands[i] = nextValue;
      const presetId = isCustomEqSlot(currentSettings.eqPreset)
        ? currentSettings.eqPreset
        : undefined;
      applyEqBands(nextBands, { presetId, message: "EQ updated" });
    }, { passive: false });

    sliderWrap.append(slider);

    const freqLabel = document.createElement("span");
    freqLabel.className = "eq-band-freq";
    freqLabel.textContent = EQ_BAND_LABELS[i];
    freqLabel.setAttribute("aria-hidden", "true");

    band.append(valueLabel, sliderWrap, freqLabel);
    bandsFragment.append(band);

    eqBandSliders.push(slider);
    eqBandValueLabels.push(valueLabel);
  }
  eqBandsContainer.append(bandsFragment);

  const presetsFragment = document.createDocumentFragment();
  for (const preset of EQ_PRESETS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "eq-preset-btn";
    button.dataset.preset = preset.id;
    button.textContent = preset.name;
    button.setAttribute("aria-pressed", String(preset.id === DEFAULT_EQ_PRESET));
    button.addEventListener("click", () => {
      const targetBands = preset.custom ? customEqSlots[preset.id] : preset.bands;
      applyEqBands(targetBands, {
        presetId: preset.id,
        immediate: true,
        message: `${preset.name} EQ preset applied`
      });
    });
    presetsFragment.append(button);
    eqPresetButtons.set(preset.id, button);
  }
  eqPresetsContainer.append(presetsFragment);
}

function setEqViewOpen(isOpen) {
  if (isOpen) {
    setSettingsPopoverOpen(false);
  }
  mainView.hidden = isOpen;
  eqView.hidden = !isOpen;
  document.body.classList.toggle("eq-open", isOpen);
  if (isOpen) {
    eqBackButton.focus();
  } else if (eqOpenButton) {
    eqOpenButton.focus();
  }
}

function normalizeValue(key, rawValue) {
  const range = valueRanges[key];
  const numeric = Number(rawValue);
  if (!Number.isFinite(numeric)) {
    return DEFAULTS[key];
  }
  const bounded = Math.min(range.max, Math.max(range.min, numeric));
  const stepped = range.step === null
    ? bounded
    : Math.round(bounded / range.step) * range.step;
  return Number(Math.min(range.max, Math.max(range.min, stepped)).toFixed(range.decimals));
}

function normalizeSliderValue(key, rawValue) {
  const range = sliderRanges[key];
  const bounded = Math.min(range.max, Math.max(range.min, Number(rawValue)));
  const steps = Math.round((bounded - range.min) / range.step);
  return Number(Math.min(range.max, range.min + steps * range.step).toFixed(range.decimals));
}

function valueAtPosition(key, position) {
  const range = sliderRanges[key];
  const boundedPosition = Math.min(SLIDER_MAX, Math.max(0, Number(position)));
  if (Math.abs(boundedPosition - SLIDER_MIDDLE) <= SNAP_TOLERANCE) {
    return range.defaultValue;
  }

  const fraction = boundedPosition / SLIDER_MAX;
  const value = fraction < 0.5
    ? range.min + fraction * 2 * (range.defaultValue - range.min)
    : range.defaultValue + (fraction - 0.5) * 2 * (range.max - range.defaultValue);
  return normalizeSliderValue(key, value);
}

function positionAtValue(key, value) {
  const range = sliderRanges[key];
  const boundedValue = normalizeSliderValue(key, value);
  const fraction = boundedValue <= range.defaultValue
    ? 0.5 * (boundedValue - range.min) / (range.defaultValue - range.min)
    : 0.5 + 0.5 * (boundedValue - range.defaultValue) / (range.max - range.defaultValue);
  return Math.round(fraction * SLIDER_MAX);
}

function updateEqBassNote() {
  if (!eqBassNote) {
    return;
  }
  const bass = currentSettings.bass;
  if (!bass) {
    eqBassNote.hidden = true;
    eqBassNote.textContent = "";
    return;
  }
  const sign = bass > 0 ? "+" : "";
  eqBassNote.textContent = `Bass slider active (${sign}${bass} dB at 120 Hz)`;
  eqBassNote.hidden = false;
}

function updateSliderProgress(control) {
  const percent = (Number(control.value) / SLIDER_MAX) * 100;
  control.style.setProperty("--slider-progress", `${percent}%`);
}

function updateSingleControl(key, value, { updateSlider = true, resizeField = false } = {}) {
  const normalized = normalizeValue(key, value);
  currentSettings[key] = normalized;
  const field = valueFields[key];
  const nextText = String(toDisplayNumber(key, normalized));
  if (field.value !== nextText) {
    field.value = nextText;
  }
  if (resizeField) {
    resizeValueField(field);
  }
  const control = sliders[key];
  if (updateSlider) {
    const nextPosition = String(positionAtValue(key, normalized));
    if (control.value !== nextPosition) {
      control.value = nextPosition;
    }
  }
  updateSliderProgress(control);
  const accessibleValue = Math.min(
    sliderRanges[key].max,
    Math.max(sliderRanges[key].min, normalized)
  );
  control.setAttribute("aria-valuenow", String(toDisplayNumber(key, accessibleValue)));
  control.setAttribute("aria-valuetext", formatValue(key, normalized));
  if (key === "bass") {
    updateEqBassNote();
  }
}

function displaySettings(settings) {
  for (const key of Object.keys(sliders)) {
    updateSingleControl(key, settings[key], { updateSlider: true, resizeField: true });
  }
  currentSettings.preservePitch = Boolean(settings.preservePitch);
  preservePitch.checked = currentSettings.preservePitch;
  if ("eqBands" in settings || "eqPreset" in settings) {
    displayEqSettings(settings.eqBands, settings.eqPreset);
  }
}

function resizeValueField(field, extraCharacters = 0) {
  const characters = Math.max(2, field.value.length + extraCharacters);
  const nextWidth = `${characters}ch`;
  if (field.style.width !== nextWidth) {
    field.style.width = nextWidth;
  }
}

function settingsSnapshot() {
  return {
    speed: currentSettings.speed,
    preservePitch: preservePitch.checked,
    bass: currentSettings.bass,
    volume: currentSettings.volume,
    eqBands: [...currentSettings.eqBands],
    eqPreset: currentSettings.eqPreset
  };
}

function applyTheme(theme) {
  const isLight = theme === "light";
  const resolvedTheme = isLight ? "light" : "dark";
  document.documentElement.dataset.theme = resolvedTheme;
  for (const button of themeButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.themeChoice === resolvedTheme));
  }
  return resolvedTheme;
}

function applyAccent(accent) {
  const selectedAccent = ACCENT_PRESETS.includes(accent) ? accent : DEFAULT_ACCENT;
  document.documentElement.dataset.accent = selectedAccent;
  for (const option of accentOptions) {
    option.setAttribute("aria-pressed", String(option.dataset.accent === selectedAccent));
  }
  return selectedAccent;
}

function setSettingsPopoverOpen(isOpen) {
  settingsPopover.hidden = !isOpen;
  settingsToggle.setAttribute("aria-expanded", String(isOpen));
}

function normalizeUiScale(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return DEFAULT_UI_SCALE;
  }
  const stepped = Math.round(numeric / UI_SCALE_STEP) * UI_SCALE_STEP;
  return Number(Math.min(MAX_UI_SCALE, Math.max(MIN_UI_SCALE, stepped)).toFixed(2));
}

function applyUiScale(value) {
  uiScale = normalizeUiScale(value);
  document.documentElement.style.zoom = String(uiScale);
  scaleValue.textContent = `${Math.round(uiScale * 100)}%`;
  scaleDecreaseButton.disabled = uiScale <= MIN_UI_SCALE;
  scaleIncreaseButton.disabled = uiScale >= MAX_UI_SCALE;
}

function hasNonDefaultAudioSettings() {
  if (Math.abs(currentSettings.speed - DEFAULTS.speed) > 0.0001) {
    return true;
  }
  if (currentSettings.preservePitch !== DEFAULTS.preservePitch) {
    return true;
  }
  if (Math.abs(currentSettings.bass - DEFAULTS.bass) > 0.0001) {
    return true;
  }
  if (Math.abs(currentSettings.volume - DEFAULTS.volume) > 0.0001) {
    return true;
  }
  return currentSettings.eqBands.some((band) => Math.abs(band) > 0.0001);
}

function syncActionIcon() {
  chrome.runtime.sendMessage({
    type: "icon:update",
    active: hasNonDefaultAudioSettings()
  }).catch(() => {});
}

function sendLiveSettings(patch) {
  syncActionIcon();
  const hasPlayback = "speed" in patch || "preservePitch" in patch;
  const hasAudio = "bass" in patch || "volume" in patch || "eqBands" in patch;

  if (activeTabId !== undefined && (hasPlayback || (hasAudio && !captureActive))) {
    chrome.tabs.sendMessage(activeTabId, {
      type: "settings:update",
      settings: patch
    }).catch(() => {});
  }
  if (hasAudio && captureActive) {
    const offscreenPatch = {
      ...(Object.hasOwn(patch, "bass") ? { bass: patch.bass } : {}),
      ...(Object.hasOwn(patch, "volume") ? { volume: patch.volume } : {}),
      ...(Object.hasOwn(patch, "eqBands") ? { eqBands: patch.eqBands } : {})
    };
    chrome.runtime.sendMessage({
      target: "offscreen",
      type: "settings:update",
      settings: offscreenPatch
    }).catch(() => {});
  }
}

function setStatusIfHidden(message) {
  if (message && status.classList.contains("visually-hidden")) {
    status.textContent = message;
  }
}

function flushStoragePatch() {
  if (storageFlushTimer !== undefined) {
    clearTimeout(storageFlushTimer);
    storageFlushTimer = undefined;
  }
  if (storageFlushTask || Object.keys(pendingStoragePatch).length === 0) {
    return storageFlushTask;
  }

  storageFlushTask = (async () => {
    while (Object.keys(pendingStoragePatch).length > 0) {
      const patch = pendingStoragePatch;
      const saveMessage = pendingSaveMessage;
      pendingStoragePatch = {};
      pendingSaveMessage = "";
      try {
        await chrome.storage.local.set(patch);
        if (Object.keys(pendingStoragePatch).length === 0) {
          setStatusIfHidden(saveMessage);
        }
      } catch (error) {
        console.error("Could not save audio settings:", error);
        setStatusIfHidden("Could not save settings");
      }
    }
  })().finally(() => {
    storageFlushTask = undefined;
    if (Object.keys(pendingStoragePatch).length > 0) {
      flushStoragePatch();
    }
  });
  return storageFlushTask;
}

function saveSettings(patch, message = "Settings saved", { immediate = false } = {}) {
  sendLiveSettings(patch);
  Object.assign(pendingStoragePatch, patch);
  pendingSaveMessage = message;

  if (immediate) {
    return flushStoragePatch();
  }
  if (storageFlushTimer === undefined) {
    storageFlushTimer = setTimeout(() => {
      storageFlushTimer = undefined;
      flushStoragePatch();
    }, STORAGE_DEBOUNCE_MS);
  }
}

window.addEventListener("pagehide", () => {
  popupClosing = true;
  flushStoragePatch();
  disconnectVisualizer();
});

function stepControl(key, direction) {
  const range = sliderRanges[key];
  const current = currentSettings[key];
  let next = normalizeSliderValue(key, current + direction * range.step);
  if (
    (current < range.defaultValue && next >= range.defaultValue)
    || (current > range.defaultValue && next <= range.defaultValue)
  ) {
    next = range.defaultValue;
  }
  if (next === current) {
    return;
  }
  updateSingleControl(key, next, { updateSlider: true, resizeField: true });
  saveSettings({ [key]: next });
}

function handleSliderInput(key, dragState) {
  const control = sliders[key];
  const rawPosition = Number(control.value);
  let effectivePosition = rawPosition;

  if (dragState.active) {
    if (dragState.locked) {
      effectivePosition = SLIDER_MIDDLE;
    } else {
      const lastPosition = dragState.lastPosition;
      const reachedNeutralFromLeft = lastPosition < SLIDER_MIDDLE
        && rawPosition >= SLIDER_MIDDLE - SNAP_TOLERANCE;
      const reachedNeutralFromRight = lastPosition > SLIDER_MIDDLE
        && rawPosition <= SLIDER_MIDDLE + SNAP_TOLERANCE;
      if (reachedNeutralFromLeft || reachedNeutralFromRight) {
        dragState.locked = true;
        effectivePosition = SLIDER_MIDDLE;
      }
    }
    dragState.lastPosition = effectivePosition;
    if (dragState.locked && control.value !== String(SLIDER_MIDDLE)) {
      control.value = String(SLIDER_MIDDLE);
    }
  }

  const value = valueAtPosition(key, effectivePosition);
  updateSliderProgress(control);
  if (value === currentSettings[key]) {
    return;
  }
  updateSingleControl(key, value, { updateSlider: false, resizeField: false });
  saveSettings({ [key]: value });
}

function handleNumberInput(key) {
  const field = valueFields[key];
  if (!Number.isFinite(field.valueAsNumber)) {
    return;
  }

  const value = normalizeValue(key, fromDisplayNumber(key, field.valueAsNumber));
  if (value === currentSettings[key]) {
    return;
  }
  currentSettings[key] = value;
  const control = sliders[key];
  control.value = String(positionAtValue(key, value));
  updateSliderProgress(control);
  const accessibleValue = Math.min(
    sliderRanges[key].max,
    Math.max(sliderRanges[key].min, value)
  );
  control.setAttribute("aria-valuenow", String(toDisplayNumber(key, accessibleValue)));
  control.setAttribute("aria-valuetext", formatValue(key, value));
  if (key === "bass") {
    updateEqBassNote();
  }
  saveSettings({ [key]: value });
}

function commitNumber(key) {
  const field = valueFields[key];
  if (!Number.isFinite(field.valueAsNumber)) {
    field.value = String(toDisplayNumber(key, currentSettings[key]));
    resizeValueField(field);
    return;
  }

  const entered = fromDisplayNumber(key, field.valueAsNumber);
  const value = normalizeValue(key, entered);
  if (value === currentSettings[key]) {
    field.value = String(toDisplayNumber(key, value));
    resizeValueField(field);
    flushStoragePatch();
    return;
  }
  updateSingleControl(key, value, { updateSlider: true, resizeField: true });
  saveSettings(
    { [key]: value },
    value !== entered ? "Value adjusted to the supported range" : "Settings saved",
    { immediate: true }
  );
}

const endActiveDrag = () => {
  if (!activeDragState) {
    return;
  }
  const { key, state } = activeDragState;
  activeDragState = undefined;
  state.active = false;
  state.locked = false;
  const snappedPosition = String(positionAtValue(key, currentSettings[key]));
  if (sliders[key].value !== snappedPosition) {
    sliders[key].value = snappedPosition;
  }
  updateSliderProgress(sliders[key]);
  flushStoragePatch();
};
document.addEventListener("pointerup", endActiveDrag);
document.addEventListener("pointercancel", endActiveDrag);

for (const [key, control] of Object.entries(sliders)) {
  const dragState = { active: false, lastPosition: SLIDER_MIDDLE, locked: false };
  control.addEventListener("pointerdown", () => {
    dragState.active = true;
    dragState.lastPosition = Number(control.value);
    dragState.locked = false;
    activeDragState = { key, state: dragState };
  });

  control.addEventListener("input", () => handleSliderInput(key, dragState));
  control.addEventListener("change", () => flushStoragePatch());
  control.addEventListener("wheel", (event) => {
    if (event.deltaY === 0) {
      return;
    }
    event.preventDefault();
    stepControl(key, event.deltaY < 0 ? 1 : -1);
  }, { passive: false });
  control.addEventListener("keydown", (event) => {
    const directions = {
      ArrowRight: 1,
      ArrowUp: 1,
      ArrowLeft: -1,
      ArrowDown: -1
    };
    if (directions[event.key] !== undefined) {
      event.preventDefault();
      stepControl(key, directions[event.key]);
    }
  });
  control.addEventListener("dblclick", () => {
    const defaultValue = sliderRanges[key].defaultValue;
    updateSingleControl(key, defaultValue, { updateSlider: true, resizeField: true });
    saveSettings({ [key]: defaultValue }, "Settings saved", { immediate: true });
  });

  valueFields[key].addEventListener("focus", (event) => {
    resizeValueField(event.currentTarget, 3);
  });
  valueFields[key].addEventListener("input", (event) => {
    resizeValueField(event.currentTarget, 1);
    handleNumberInput(key);
  });
  valueFields[key].addEventListener("blur", (event) => {
    resizeValueField(event.currentTarget);
    flushStoragePatch();
  });
  valueFields[key].addEventListener("change", () => commitNumber(key));
  valueFields[key].addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitNumber(key);
      event.currentTarget.blur();
    }
  });
}

preservePitch.addEventListener("change", () => {
  currentSettings.preservePitch = preservePitch.checked;
  saveSettings({ preservePitch: currentSettings.preservePitch }, "Settings saved", { immediate: true });
});

resetButton.addEventListener("click", () => {
  const resetState = {
    ...DEFAULTS,
    eqBands: [...DEFAULT_EQ_BANDS],
    eqPreset: DEFAULT_EQ_PRESET
  };
  displaySettings(resetState);
  saveSettings(resetState, "Reset to defaults", { immediate: true });
});

buildEqUi();
displayEqSettings(DEFAULT_EQ_BANDS, DEFAULT_EQ_PRESET);

if (eqOpenButton) {
  eqOpenButton.addEventListener("click", () => setEqViewOpen(true));
}
if (eqBackButton) {
  eqBackButton.addEventListener("click", () => setEqViewOpen(false));
}
if (eqResetButton) {
  eqResetButton.addEventListener("click", () => {
    const activePreset = currentSettings.eqPreset;
    if (isCustomEqSlot(activePreset)) {
      applyEqBands(DEFAULT_EQ_BANDS, {
        presetId: activePreset,
        immediate: true,
        message: `${getEqPresetName(activePreset)} cleared`
      });
      return;
    }
    applyEqBands(DEFAULT_EQ_BANDS, {
      presetId: DEFAULT_EQ_PRESET,
      immediate: true,
      message: "Equalizer reset to Flat"
    });
  });
}

applyTheme(DEFAULT_THEME);
applyAccent(DEFAULT_ACCENT);
applyUiScale(DEFAULT_UI_SCALE);

settingsToggle.addEventListener("click", () => {
  setSettingsPopoverOpen(settingsPopover.hidden);
});

for (const option of accentOptions) {
  option.addEventListener("click", async () => {
    const accent = applyAccent(option.dataset.accent);
    try {
      await chrome.storage.local.set({ accent });
    } catch (error) {
      console.error("Could not save the accent color:", error);
      status.textContent = "Could not save the accent color";
    }
  });
}

for (const button of themeButtons) {
  button.addEventListener("click", async () => {
    const nextTheme = applyTheme(button.dataset.themeChoice);
    try {
      await chrome.storage.local.set({ theme: nextTheme });
    } catch (error) {
      console.error("Could not save the color theme:", error);
      status.textContent = "Could not save the color theme";
    }
  });
}

document.addEventListener("click", (event) => {
  if (!settingsPopover.hidden && !settingsControl.contains(event.target)) {
    setSettingsPopoverOpen(false);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") {
    return;
  }
  if (!settingsPopover.hidden) {
    setSettingsPopoverOpen(false);
    settingsToggle.focus();
  } else if (!eqView.hidden) {
    setEqViewOpen(false);
  }
});

scaleDecreaseButton.addEventListener("click", async () => {
  await saveUiScale(uiScale - UI_SCALE_STEP);
});

scaleIncreaseButton.addEventListener("click", async () => {
  await saveUiScale(uiScale + UI_SCALE_STEP);
});

async function saveUiScale(value) {
  applyUiScale(value);
  try {
    await chrome.storage.local.set({ uiScale });
  } catch (error) {
    console.error("Could not save popup size:", error);
    status.textContent = "Could not save popup size";
  }
}

chrome.storage.local.get(STORAGE_DEFAULTS).then(async (storedSettings) => {
  customEqSlots = normalizeCustomEqSlots(storedSettings.customEqSlots);
  displaySettings({
    ...DEFAULTS,
    ...storedSettings,
    eqBands: storedSettings.eqBands,
    eqPreset: storedSettings.eqPreset
  });
  const theme = applyTheme(storedSettings.theme);
  const accent = applyAccent(storedSettings.accent);
  applyUiScale(storedSettings.uiScale);
  const normalized = settingsSnapshot();
  const hasUnnormalizedSettings = Object.keys(DEFAULTS)
    .some((key) => storedSettings[key] !== normalized[key]);
  const hasUnnormalizedEq = !eqBandsEqual(storedSettings.eqBands, normalized.eqBands)
    || storedSettings.eqPreset !== normalized.eqPreset;
  if (
    hasUnnormalizedSettings
    || hasUnnormalizedEq
    || storedSettings.theme !== theme
    || storedSettings.accent !== accent
    || storedSettings.uiScale !== uiScale
  ) {
    await chrome.storage.local.set({ ...normalized, theme, accent, uiScale });
  }
}).catch((error) => {
  console.error("Could not load audio settings:", error);
  applyTheme(DEFAULT_THEME);
  applyAccent(DEFAULT_ACCENT);
  applyUiScale(DEFAULT_UI_SCALE);
  status.textContent = "Could not load settings";
});

function stopWaveformAnimation() {
  if (waveformRafId !== undefined) {
    cancelAnimationFrame(waveformRafId);
    waveformRafId = undefined;
  }
}

function stepLiveWaveform() {
  waveformRafId = undefined;
  if (!waveform || waveform.dataset.live !== "true") {
    return;
  }
  let maxDelta = 0;
  for (let i = 0; i < waveformBars.length; i += 1) {
    const rawDelta = targetBars[i] - displayBars[i];
    if (Math.abs(rawDelta) > maxDelta) {
      maxDelta = Math.abs(rawDelta);
    }
    const next = displayBars[i] + rawDelta * WAVEFORM_LERP_FACTOR;
    displayBars[i] = Math.abs(targetBars[i] - next) < WAVEFORM_SETTLE_EPSILON
      ? targetBars[i]
      : next;
    const scale = 0.06 + displayBars[i] * 0.94;
    waveformBars[i].style.transform = `scaleY(${scale.toFixed(3)})`;
  }
  if (maxDelta >= WAVEFORM_SETTLE_EPSILON) {
    waveformRafId = requestAnimationFrame(stepLiveWaveform);
  }
}

function clearLiveWaveform() {
  stopWaveformAnimation();
  targetBars.fill(0);
  displayBars.fill(0);
  if (!waveform) {
    return;
  }
  delete waveform.dataset.live;
  for (const bar of waveformBars) {
    bar.style.transform = "";
  }
}

function renderLiveWaveform(bars) {
  if (!waveform || !Array.isArray(bars)) {
    return;
  }
  waveform.dataset.live = "true";
  for (let i = 0; i < waveformBars.length; i += 1) {
    const level = i < bars.length
      ? Math.min(1, Math.max(0, Number(bars[i]) || 0))
      : 0;
    targetBars[i] = level;
    if (reducedMotionQuery.matches) {
      displayBars[i] = level;
      const scale = 0.06 + level * 0.94;
      waveformBars[i].style.transform = `scaleY(${scale.toFixed(3)})`;
    }
  }
  if (reducedMotionQuery.matches) {
    stopWaveformAnimation();
    return;
  }
  if (waveformRafId === undefined) {
    waveformRafId = requestAnimationFrame(stepLiveWaveform);
  }
}

function clearVisualizerReconnect() {
  if (visualizerReconnectTimer !== undefined) {
    clearTimeout(visualizerReconnectTimer);
    visualizerReconnectTimer = undefined;
  }
}

function scheduleVisualizerReconnect() {
  if (popupClosing || activeTabId === undefined || visualizerReconnectTimer !== undefined) {
    return;
  }
  visualizerReconnectTimer = setTimeout(() => {
    visualizerReconnectTimer = undefined;
    if (!popupClosing && activeTabId !== undefined && !visualizerPort) {
      connectVisualizer(captureActive ? "offscreen" : "content");
    }
  }, 400);
}

function disconnectVisualizer() {
  clearVisualizerReconnect();
  if (visualizerPort) {
    const port = visualizerPort;
    visualizerPort = undefined;
    visualizerSource = undefined;
    try {
      port.disconnect();
    } catch {}
  } else {
    visualizerSource = undefined;
  }
  clearLiveWaveform();
}

function connectVisualizer(source) {
  if (popupClosing || activeTabId === undefined) {
    return;
  }
  clearVisualizerReconnect();
  if (visualizerPort && visualizerSource === source) {
    return;
  }
  disconnectVisualizer();
  let port;
  try {
    port = source === "offscreen"
      ? chrome.runtime.connect({ name: "visualizer" })
      : chrome.tabs.connect(activeTabId, { name: "visualizer" });
  } catch {
    scheduleVisualizerReconnect();
    return;
  }
  visualizerPort = port;
  visualizerSource = source;
  port.onMessage.addListener((message) => {
    if (port !== visualizerPort || !message || message.type !== "visualizer:frame") {
      return;
    }
    if (!message.active) {
      clearLiveWaveform();
      return;
    }
    renderLiveWaveform(message.bars);
  });
  port.onDisconnect.addListener(() => {
    if (port === visualizerPort) {
      visualizerPort = undefined;
      visualizerSource = undefined;
      clearLiveWaveform();
      scheduleVisualizerReconnect();
    }
  });
  if (source === "offscreen") {
    try {
      port.postMessage({ type: "visualizer:subscribe", tabId: activeTabId });
    } catch {
      disconnectVisualizer();
      scheduleVisualizerReconnect();
    }
  }
}

function setWaveformState(state) {
  if (waveform) {
    waveform.dataset.state = state;
  }
}

function showAnalysis(analysis) {
  if (analysis && analysis.capturing) {
    captureActive = true;
    updateCaptureButton();
    setWaveformState(analysis.audible ? "active" : "listening");
    detectedKey.textContent = analysis.audible
      ? analysis.key || "Analyzing…"
      : "Listening…";
    return;
  }
  if (!analysis || !analysis.active) {
    setWaveformState(captureActive ? "listening" : "idle");
    detectedKey.textContent = captureActive ? "Listening…" : "Off";
    return;
  }
  setWaveformState("active");
  detectedKey.textContent = analysis.key || "Analyzing…";
}

function updateCaptureButton(label) {
  captureToggle.textContent = label || (captureActive ? "Stop listening" : "Listen to tab");
  captureToggle.setAttribute("aria-pressed", String(captureActive));
}

function showCaptureError(error) {
  const message = error && error.message
    ? error.message
    : "The tab audio capture could not be started.";
  setWaveformState("idle");
  detectedKey.textContent = "Audio capture unavailable";
  detectedKey.title = message;
  status.textContent = message;
  status.classList.remove("visually-hidden");
}

async function setPageCaptureMode(active) {
  if (activeTabId === undefined) {
    return;
  }
  await chrome.scripting.executeScript({
    target: { tabId: activeTabId, allFrames: true },
    func: (isActive) => {
      if (typeof globalThis.__asherAudioSetTabCaptureActive === "function") {
        globalThis.__asherAudioSetTabCaptureActive(isActive);
      }
    },
    args: [active]
  });
}

async function startTabCapture() {
  if (activeTabId === undefined) {
    throw new Error("There is no active tab to capture.");
  }
  const captures = await chrome.tabCapture.getCapturedTabs();
  const alreadyCapturing = captures.some((capture) =>
    capture.tabId === activeTabId && capture.status === "active"
  );
  if (!alreadyCapturing) {
    const response = await chrome.runtime.sendMessage({
      type: "capture:start",
      tabId: activeTabId
    });
    if (!response || !response.ok) {
      throw new Error(response && response.error
        ? response.error
        : "The tab audio processor did not start.");
    }
  }
  await setPageCaptureMode(true);
  captureActive = true;
  updateCaptureButton();
  connectVisualizer("offscreen");
  status.textContent = "";
  status.classList.add("visually-hidden");
  detectedKey.removeAttribute("title");
  showAnalysis({ active: true, capturing: true, audible: false, key: null });
}

async function stopTabCapture() {
  if (activeTabId === undefined) {
    throw new Error("There is no active tab to stop capturing.");
  }
  const response = await chrome.runtime.sendMessage({
    type: "capture:stop",
    tabId: activeTabId
  });
  if (!response || !response.ok) {
    throw new Error(response && response.error
      ? response.error
      : "The tab audio processor did not stop.");
  }
  captureActive = false;
  updateCaptureButton();
  connectVisualizer("content");
  showAnalysis(null);
}

captureToggle.addEventListener("click", async () => {
  captureToggle.disabled = true;
  updateCaptureButton(captureActive ? "Stopping…" : "Starting…");
  try {
    if (captureActive) {
      await stopTabCapture();
    } else {
      await startTabCapture();
    }
  } catch (error) {
    console.error("Could not change tab audio capture:", error);
    captureActive = false;
    updateCaptureButton("Retry listening");
    showCaptureError(error);
  } finally {
    captureToggle.disabled = false;
  }
});

async function loadAnalysis() {
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTabId = activeTab ? activeTab.id : undefined;
    if (activeTabId === undefined) {
      showAnalysis(null);
      return;
    }
    try {
      await chrome.scripting.executeScript({
        target: { tabId: activeTabId, allFrames: true },
        files: ["key-analysis.js", "content.js"]
      });
    } catch (error) {
      console.warn("Could not activate media controls on this tab:", error);
      status.textContent = "Media controls may be unavailable on this page";
    }
    try {
      await chrome.scripting.executeScript({
        target: { tabId: activeTabId, allFrames: true },
        world: "MAIN",
        files: ["page-speed-control.js"]
      });
    } catch (error) {
      console.warn("Could not activate page-side speed controls on this tab:", error);
    }
    let alreadyCapturing = false;
    try {
      const captures = await chrome.tabCapture.getCapturedTabs();
      alreadyCapturing = captures.some((capture) =>
        capture.tabId === activeTabId && capture.status === "active"
      );
    } catch (error) {
      console.warn("Could not check active tab capture status:", error);
    }
    if (alreadyCapturing) {
      captureActive = true;
      updateCaptureButton();
      connectVisualizer("offscreen");
      const analysis = await chrome.runtime.sendMessage({
        type: "analysis:get",
        tabId: activeTabId
      });
      showAnalysis(analysis || {
        active: true,
        capturing: true,
        audible: false,
        key: null
      });
    } else {
      captureActive = false;
      updateCaptureButton();
      connectVisualizer("content");
      showAnalysis(null);
    }
  } catch (error) {
    console.error("Could not load audio analysis:", error);
    showAnalysis(null);
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "analysis:update" && message.tabId === activeTabId) {
    if (message.analysis && message.analysis.capturing) {
      connectVisualizer("offscreen");
      showAnalysis(message.analysis);
    } else {
      captureActive = false;
      updateCaptureButton();
      connectVisualizer("content");
      showAnalysis(message.analysis);
    }
  }
});

loadAnalysis();

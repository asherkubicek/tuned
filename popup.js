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

const status = document.querySelector("#status");
const preservePitch = document.querySelector("#preserve-pitch");
const resetButton = document.querySelector("#reset");
const themeToggle = document.querySelector("#theme-toggle");
const detectedKey = document.querySelector("#detected-key");
const currentSettings = { ...DEFAULTS };
const DEFAULT_THEME = "dark";
const STORAGE_DEFAULTS = { ...DEFAULTS, theme: DEFAULT_THEME };
let activeTabId;

const SLIDER_MAX = 1000;
const SLIDER_MIDDLE = SLIDER_MAX / 2;
const SNAP_TOLERANCE = 1;

function formatNumber(key, value) {
  const numeric = Number(value);
  if (key === "speed") {
    return String(numeric);
  }
  return numeric.toFixed(valueRanges[key].decimals);
}

function formatValue(key, value) {
  switch (key) {
    case "speed":
      return `${formatNumber(key, value)}x`;
    case "bass":
      return `${formatNumber(key, value)} dB`;
    case "volume":
      return `${formatNumber(key, value)}%`;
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

function displaySettings(settings) {
  for (const key of Object.keys(sliders)) {
    currentSettings[key] = normalizeValue(key, settings[key]);
    valueFields[key].value = String(currentSettings[key]);
    resizeValueField(valueFields[key]);
    sliders[key].value = String(positionAtValue(key, currentSettings[key]));
    const accessibleValue = Math.min(
      sliderRanges[key].max,
      Math.max(sliderRanges[key].min, currentSettings[key])
    );
    sliders[key].setAttribute("aria-valuenow", String(accessibleValue));
    sliders[key].setAttribute("aria-valuetext", formatValue(key, currentSettings[key]));
  }
  currentSettings.preservePitch = Boolean(settings.preservePitch);
  preservePitch.checked = currentSettings.preservePitch;
}

function resizeValueField(field, extraCharacters = 0) {
  const characters = Math.max(2, field.value.length + extraCharacters);
  field.style.width = `${characters}ch`;
}

function settingsSnapshot() {
  return {
    ...currentSettings,
    preservePitch: preservePitch.checked
  };
}

function applyTheme(theme) {
  const isLight = theme === "light";
  const nextTheme = isLight ? "dark" : "light";
  document.documentElement.dataset.theme = isLight ? "light" : "dark";
  themeToggle.setAttribute("aria-pressed", String(isLight));
  themeToggle.setAttribute("aria-label", `Switch to ${nextTheme} mode`);
  themeToggle.title = `Switch to ${nextTheme} mode`;
}

async function saveSettings(message = "Settings saved") {
  const settings = settingsSnapshot();
  status.textContent = "";
  try {
    await chrome.storage.local.set(settings);
    status.textContent = message;
  } catch (error) {
    console.error("Could not save audio settings:", error);
    status.textContent = "Could not save settings";
  }
}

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
  currentSettings[key] = next;
  displaySettings(settingsSnapshot());
  saveSettings();
}

function handleSliderInput(key, dragState) {
  const control = sliders[key];
  let position = Number(control.value);

  if (dragState.active) {
    if (dragState.locked) {
      position = SLIDER_MIDDLE;
    } else {
      const lastPosition = dragState.lastPosition;
      const reachedNeutralFromLeft = lastPosition < SLIDER_MIDDLE
        && position >= SLIDER_MIDDLE - SNAP_TOLERANCE;
      const reachedNeutralFromRight = lastPosition > SLIDER_MIDDLE
        && position <= SLIDER_MIDDLE + SNAP_TOLERANCE;
      if (reachedNeutralFromLeft || reachedNeutralFromRight) {
        dragState.locked = true;
        position = SLIDER_MIDDLE;
      }
    }
  }

  const value = valueAtPosition(key, position);
  currentSettings[key] = value;
  control.value = String(positionAtValue(key, value));
  if (dragState.active) {
    dragState.lastPosition = Number(control.value);
  }
  valueFields[key].value = String(value);
  const accessibleValue = Math.min(
    sliderRanges[key].max,
    Math.max(sliderRanges[key].min, value)
  );
  control.setAttribute("aria-valuenow", String(accessibleValue));
  control.setAttribute("aria-valuetext", formatValue(key, value));
  saveSettings();
}

function commitNumber(key) {
  const field = valueFields[key];
  if (!Number.isFinite(field.valueAsNumber)) {
    field.value = String(currentSettings[key]);
    resizeValueField(field);
    return;
  }

  const entered = field.valueAsNumber;
  const value = normalizeValue(key, entered);
  if (value === currentSettings[key]) {
    field.value = String(value);
    resizeValueField(field);
    return;
  }
  currentSettings[key] = value;
  displaySettings(settingsSnapshot());
  saveSettings(value !== entered ? "Value adjusted to the supported range" : "Settings saved");
}

for (const [key, control] of Object.entries(sliders)) {
  const dragState = { active: false, lastPosition: SLIDER_MIDDLE, locked: false };
  control.addEventListener("pointerdown", () => {
    dragState.active = true;
    dragState.lastPosition = Number(control.value);
    dragState.locked = false;
  });
  const endDrag = () => {
    dragState.active = false;
    dragState.locked = false;
  };
  document.addEventListener("pointerup", endDrag);
  document.addEventListener("pointercancel", endDrag);

  control.addEventListener("input", () => handleSliderInput(key, dragState));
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
    currentSettings[key] = sliderRanges[key].defaultValue;
    displaySettings(settingsSnapshot());
    saveSettings();
  });

  valueFields[key].addEventListener("focus", (event) => {
    resizeValueField(event.currentTarget, 3);
  });
  valueFields[key].addEventListener("input", (event) => {
    resizeValueField(event.currentTarget, 1);
  });
  valueFields[key].addEventListener("blur", (event) => {
    resizeValueField(event.currentTarget);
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
  saveSettings();
});

resetButton.addEventListener("click", () => {
  displaySettings(DEFAULTS);
  saveSettings("Reset to defaults");
});

applyTheme(DEFAULT_THEME);
themeToggle.addEventListener("click", async () => {
  const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(nextTheme);
  try {
    await chrome.storage.local.set({ theme: nextTheme });
  } catch (error) {
    console.error("Could not save the color theme:", error);
    status.textContent = "Could not save the color theme";
  }
});

chrome.storage.local.get(STORAGE_DEFAULTS).then(async (storedSettings) => {
  displaySettings({ ...DEFAULTS, ...storedSettings });
  applyTheme(storedSettings.theme);
  const normalized = settingsSnapshot();
  if (Object.keys(DEFAULTS).some((key) => storedSettings[key] !== normalized[key])) {
    await chrome.storage.local.set(normalized);
  }
}).catch((error) => {
  console.error("Could not load audio settings:", error);
  applyTheme(DEFAULT_THEME);
  status.textContent = "Could not load settings";
});

function showAnalysis(analysis) {
  if (!analysis || !analysis.active) {
    detectedKey.textContent = "No key detected";
    return;
  }
  detectedKey.textContent = analysis.key || "Analyzing…";
}

async function loadAnalysis() {
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTabId = activeTab ? activeTab.id : undefined;
    if (activeTabId === undefined) {
      showAnalysis(null);
      return;
    }
    const analysis = await chrome.runtime.sendMessage({
      type: "analysis:get",
      tabId: activeTabId
    });
    showAnalysis(analysis);
  } catch (error) {
    console.error("Could not load audio analysis:", error);
    showAnalysis(null);
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "analysis:update" && message.tabId === activeTabId) {
    showAnalysis(message.analysis);
  }
});

loadAnalysis();

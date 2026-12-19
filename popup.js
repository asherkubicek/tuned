const DEFAULTS = {
  speed: 1,
  pitch: 0,
  bass: 0,
  volume: 100
};

const controls = {
  speed: document.querySelector("#speed"),
  pitch: document.querySelector("#pitch"),
  bass: document.querySelector("#bass"),
  volume: document.querySelector("#volume")
};

const ranges = {
  speed: { min: 0.25, max: 2.5, defaultValue: 1, step: 0.01, decimals: 2 },
  pitch: { min: -12, max: 12, defaultValue: 0, step: 1, decimals: 0 },
  bass: { min: -15, max: 15, defaultValue: 0, step: 0.5, decimals: 1 },
  volume: { min: 0, max: 300, defaultValue: 100, step: 1, decimals: 0 }
};

const outputs = {
  speed: document.querySelector("#speed-value"),
  pitch: document.querySelector("#pitch-value"),
  bass: document.querySelector("#bass-value"),
  volume: document.querySelector("#volume-value")
};

const status = document.querySelector("#status");
const detectedNote = document.querySelector("#detected-note");
const detectedKey = document.querySelector("#detected-key");
const resetButton = document.querySelector("#reset");
let activeTabId;
const SLIDER_MAX = 1000;
const SLIDER_MIDDLE = SLIDER_MAX / 2;
const SNAP_TOLERANCE = 1;

function formatValue(key, value) {
  switch (key) {
    case "speed":
      return `${Number(value).toFixed(2)}x`;
    case "pitch":
      return `${value} st`;
    case "bass":
      return `${value} dB`;
    case "volume":
      return `${value}%`;
  }
}

function normalizeValue(key, value) {
  const range = ranges[key];
  const numeric = Number(value);
  const bounded = Number.isFinite(numeric)
    ? Math.min(range.max, Math.max(range.min, numeric))
    : range.defaultValue;
  const steps = Math.round((bounded - range.min) / range.step);
  return Number(Math.min(range.max, range.min + steps * range.step).toFixed(range.decimals));
}

function valueAtPosition(key, position) {
  const range = ranges[key];
  const boundedPosition = Math.min(SLIDER_MAX, Math.max(0, Number(position)));
  if (Math.abs(boundedPosition - SLIDER_MIDDLE) <= SNAP_TOLERANCE) {
    return range.defaultValue;
  }

  const fraction = boundedPosition / SLIDER_MAX;
  const value = fraction < 0.5
    ? range.min + fraction * 2 * (range.defaultValue - range.min)
    : range.defaultValue + (fraction - 0.5) * 2 * (range.max - range.defaultValue);
  return normalizeValue(key, value);
}

function positionAtValue(key, value) {
  const range = ranges[key];
  const normalized = normalizeValue(key, value);
  const fraction = normalized <= range.defaultValue
    ? 0.5 * (normalized - range.min) / (range.defaultValue - range.min)
    : 0.5 + 0.5 * (normalized - range.defaultValue) / (range.max - range.defaultValue);
  return Math.round(fraction * SLIDER_MAX);
}

function displaySettings(settings) {
  for (const key of Object.keys(controls)) {
    const value = normalizeValue(key, settings[key]);
    controls[key].value = String(positionAtValue(key, value));
    outputs[key].value = formatValue(key, value);
    controls[key].setAttribute("aria-valuenow", String(value));
    controls[key].setAttribute("aria-valuetext", formatValue(key, value));
  }
}

function readSettings() {
  const settings = {};
  for (const key of Object.keys(controls)) {
    settings[key] = valueAtPosition(key, controls[key].value);
  }
  return settings;
}

function stepControl(key, direction) {
  const currentSettings = readSettings();
  const range = ranges[key];
  let next = normalizeValue(key, currentSettings[key] + direction * range.step);
  if (
    (currentSettings[key] < range.defaultValue && next >= range.defaultValue)
    || (currentSettings[key] > range.defaultValue && next <= range.defaultValue)
  ) {
    next = range.defaultValue;
  }
  currentSettings[key] = next;
  displaySettings(currentSettings);
  saveSettings();
}

async function saveSettings(message = "Settings saved") {
  const settings = readSettings();
  displaySettings(settings);
  status.textContent = "";
  try {
    await chrome.storage.local.set(settings);
    status.textContent = message;
  } catch (error) {
    console.error("Could not save audio settings:", error);
    status.textContent = "Could not save settings";
  }
}

function showAnalysis(analysis) {
  if (!analysis || !analysis.active) {
    detectedNote.textContent = "--";
    detectedKey.textContent = "No audio detected";
    return;
  }
  detectedNote.textContent = analysis.note || "…";
  detectedKey.textContent = analysis.key ? `Key: ${analysis.key}` : "Key: analyzing";
}

for (const [key, control] of Object.entries(controls)) {
  control.addEventListener("input", () => saveSettings());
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
    const settings = readSettings();
    settings[key] = ranges[key].defaultValue;
    displaySettings(settings);
    saveSettings();
  });
}

resetButton.addEventListener("click", () => {
  displaySettings(DEFAULTS);
  saveSettings("Reset to defaults");
});

chrome.storage.local.get(DEFAULTS).then(async (storedSettings) => {
  displaySettings(storedSettings);
  const normalized = readSettings();
  if (Object.keys(DEFAULTS).some((key) => Number(storedSettings[key]) !== normalized[key])) {
    await chrome.storage.local.set(normalized);
  }
}).catch((error) => {
  console.error("Could not load audio settings:", error);
  status.textContent = "Could not load settings";
});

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

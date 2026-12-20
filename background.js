const analysesByTab = new Map();
const OFFSCREEN_URL = chrome.runtime.getURL("offscreen.html");
let creatingOffscreenDocument;
const DEFAULT_AUDIO_SETTINGS = {
  bass: 0,
  volume: 100,
  eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
};
const DEFAULT_ICON_SETTINGS = {
  speed: 1,
  preservePitch: false,
  ...DEFAULT_AUDIO_SETTINGS
};
const BASE_ICON_PATHS = {
  16: "icons/note-16.png",
  32: "icons/note-32.png"
};
let cachedDottedIcons;
let lastIconActive;
let audioSettingsUpdatePending = false;
let audioSettingsUpdateTask;

function hasNonDefaultAudioSettings(settings) {
  if (Math.abs((Number(settings.speed) || 1) - 1) > 0.0001) {
    return true;
  }
  if (Boolean(settings.preservePitch)) {
    return true;
  }
  if (Math.abs(Number(settings.bass) || 0) > 0.0001) {
    return true;
  }
  const volume = settings.volume === undefined ? 100 : Number(settings.volume);
  if (!Number.isFinite(volume) || Math.abs(volume - 100) > 0.0001) {
    return true;
  }
  if (Array.isArray(settings.eqBands)) {
    if (settings.eqBands.some((band) => Math.abs(Number(band) || 0) > 0.0001)) {
      return true;
    }
  }
  return false;
}

async function buildDottedIconData(size) {
  const response = await fetch(chrome.runtime.getURL(BASE_ICON_PATHS[size]));
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(bitmap, 0, 0, size, size);
  bitmap.close();

  const radius = size === 16 ? 2.5 : 5;
  const cx = size - radius - (size === 16 ? 0.5 : 1);
  const cy = radius + (size === 16 ? 0.5 : 1);
  const gap = size === 16 ? 1 : 2;

  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath();
  ctx.arc(cx, cy, radius + gap, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = "#ef4444";
  ctx.fill();

  return ctx.getImageData(0, 0, size, size);
}

async function setActionIconActive(active) {
  const nextActive = Boolean(active);
  if (nextActive === lastIconActive) {
    return;
  }
  lastIconActive = nextActive;
  try {
    if (!nextActive) {
      await chrome.action.setIcon({ path: BASE_ICON_PATHS });
      return;
    }
    if (!cachedDottedIcons) {
      const [icon16, icon32] = await Promise.all([
        buildDottedIconData(16),
        buildDottedIconData(32)
      ]);
      cachedDottedIcons = { 16: icon16, 32: icon32 };
    }
    await chrome.action.setIcon({ imageData: cachedDottedIcons });
  } catch (error) {
    lastIconActive = undefined;
    console.error("Could not update extension icon indicator:", error);
  }
}

async function syncActionIconFromStorage() {
  try {
    const stored = await chrome.storage.local.get(DEFAULT_ICON_SETTINGS);
    await setActionIconActive(hasNonDefaultAudioSettings(stored));
  } catch (error) {
    console.error("Could not read settings for extension icon:", error);
  }
}

function queueAudioSettingsUpdate() {
  audioSettingsUpdatePending = true;
  if (audioSettingsUpdateTask) {
    return;
  }

  audioSettingsUpdateTask = (async () => {
    while (audioSettingsUpdatePending) {
      audioSettingsUpdatePending = false;
      try {
        const settings = await chrome.storage.local.get(DEFAULT_AUDIO_SETTINGS);
        const contexts = await chrome.runtime.getContexts({
          contextTypes: ["OFFSCREEN_DOCUMENT"],
          documentUrls: [OFFSCREEN_URL]
        });
        if (contexts.length === 0) {
          continue;
        }
        const response = await chrome.runtime.sendMessage({
          target: "offscreen",
          type: "settings:update",
          settings
        });
        if (!response || !response.ok) {
          throw new Error("The tab audio processor did not accept the settings.");
        }
      } catch (error) {
        console.error("Could not update captured audio settings:", error);
      }
    }
  })().finally(() => {
    audioSettingsUpdateTask = undefined;
    if (audioSettingsUpdatePending) {
      queueAudioSettingsUpdate();
    }
  });
}

function getAnalysis(tabId) {
  const frames = analysesByTab.get(tabId);
  if (!frames) {
    return null;
  }

  const now = Date.now();
  for (const [frameId, entry] of frames) {
    if (now - entry.updatedAt > 1500) {
      frames.delete(frameId);
    }
  }
  if (frames.size === 0) {
    analysesByTab.delete(tabId);
    return null;
  }

  const capture = frames.get(-1);
  if (capture) {
    return capture.analysis;
  }

  let latest;
  for (const entry of frames.values()) {
    if (!latest || entry.updatedAt > latest.updatedAt) {
      latest = entry;
    }
  }
  return latest ? latest.analysis : null;
}

async function ensureOffscreenDocument() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [OFFSCREEN_URL]
  });
  if (contexts.length > 0) {
    return;
  }
  if (!creatingOffscreenDocument) {
    creatingOffscreenDocument = chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["USER_MEDIA"],
      justification: "Capture and process audio from the tab the user selected."
    }).finally(() => {
      creatingOffscreenDocument = undefined;
    });
  }
  await creatingOffscreenDocument;
}

async function sendCaptureMessage(message) {
  await ensureOffscreenDocument();
  const response = await chrome.runtime.sendMessage({
    ...message,
    target: "offscreen"
  });
  if (!response || !response.ok) {
    throw new Error(response && response.error
      ? response.error
      : "The tab audio processor did not respond.");
  }
  return response;
}

async function startTabCapture(tabId) {
  await ensureOffscreenDocument();
  const settings = await chrome.storage.local.get(DEFAULT_AUDIO_SETTINGS);
  const streamId = await chrome.tabCapture.getMediaStreamId({
    targetTabId: tabId
  });
  const response = await chrome.runtime.sendMessage({
    target: "offscreen",
    type: "capture:start",
    tabId,
    streamId,
    settings
  });
  if (!response || !response.ok) {
    throw new Error(response && response.error
      ? response.error
      : "The tab audio processor did not start.");
  }
  setContentCaptureMode(tabId, true);
}

function setContentCaptureMode(tabId, active) {
  chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: (isActive) => {
      if (typeof globalThis.__asherAudioSetTabCaptureActive === "function") {
        globalThis.__asherAudioSetTabCaptureActive(isActive);
      }
    },
    args: [active]
  }).catch((error) => {
    console.error("Could not update media processing for the captured tab:", error);
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "icon:update" && sender.url === chrome.runtime.getURL("popup.html")) {
    setActionIconActive(message.active);
    return;
  }

  if (message.type === "analysis:get") {
    sendResponse(getAnalysis(message.tabId));
    return;
  }

  if (message.type === "capture:status:get") {
    if (sender.tab === undefined) {
      sendResponse({ active: false });
      return;
    }
    chrome.tabCapture.getCapturedTabs().then((captures) => {
      const active = captures.some((capture) =>
        capture.tabId === sender.tab.id && capture.status === "active"
      );
      if (active) {
        setContentCaptureMode(sender.tab.id, true);
      }
      sendResponse({ active });
    }).catch((error) => {
      console.error("Could not check tab audio capture status:", error);
      sendResponse({ active: false, error: error.message });
    });
    return true;
  }

  if (message.type === "capture:start" && sender.url === chrome.runtime.getURL("popup.html")) {
    if (!Number.isInteger(message.tabId)) {
      sendResponse({ ok: false, error: "The active tab capture request was invalid." });
      return;
    }
    startTabCapture(message.tabId).then(() => {
      sendResponse({ ok: true });
    }).catch((error) => {
      console.error("Could not start tab audio processing:", error);
      sendResponse({ ok: false, error: error.message });
    });
    return true;
  }

  if (message.type === "capture:stop" && sender.url === chrome.runtime.getURL("popup.html")) {
    if (!Number.isInteger(message.tabId)) {
      sendResponse({ ok: false, error: "The active tab capture request was invalid." });
      return;
    }
    sendCaptureMessage({
      type: "capture:stop",
      tabId: message.tabId
    }).then((response) => {
      if (response.stopped) {
        setContentCaptureMode(message.tabId, false);
      }
      sendResponse({ ok: true, stopped: response.stopped });
    }).catch((error) => {
      console.error("Could not stop tab audio processing:", error);
      sendResponse({ ok: false, error: error.message });
    });
    return true;
  }

  if (message.type === "capture:ended" && sender.url === OFFSCREEN_URL) {
    if (Number.isInteger(message.tabId)) {
      setContentCaptureMode(message.tabId, false);
    }
    return;
  }

  if (message.type !== "analysis:report") {
    return;
  }

  let tabId;
  let frameId;
  if (sender.tab !== undefined) {
    tabId = sender.tab.id;
    frameId = sender.frameId ?? 0;
  } else if (sender.url === OFFSCREEN_URL && Number.isInteger(message.tabId)) {
    tabId = message.tabId;
    frameId = -1;
  } else {
    return;
  }
  let frames = analysesByTab.get(tabId);
  if (!frames) {
    frames = new Map();
    analysesByTab.set(tabId, frames);
  }

  if (message.analysis && message.analysis.active) {
    frames.set(frameId, {
      analysis: message.analysis,
      updatedAt: Date.now()
    });
  } else {
    frames.delete(frameId);
    if (frames.size === 0) {
      analysesByTab.delete(tabId);
    }
  }

  chrome.runtime.sendMessage({
    type: "analysis:update",
    tabId,
    analysis: getAnalysis(tabId)
  }).catch((error) => {
    const message = error && typeof error.message === "string"
      ? error.message
      : String(error);
    if (!message.includes("Receiving end does not exist")) {
      console.error("Could not publish audio analysis:", error);
    }
  });
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") {
    return;
  }
  if (
    changes.speed
    || changes.preservePitch
    || changes.bass
    || changes.volume
    || changes.eqBands
  ) {
    syncActionIconFromStorage();
  }
  if (!changes.bass && !changes.volume && !changes.eqBands) {
    return;
  }
  queueAudioSettingsUpdate();
});

chrome.runtime.onInstalled.addListener(() => {
  syncActionIconFromStorage();
});

chrome.runtime.onStartup.addListener(() => {
  syncActionIconFromStorage();
});

syncActionIconFromStorage();

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    analysesByTab.delete(tabId);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  analysesByTab.delete(tabId);
});

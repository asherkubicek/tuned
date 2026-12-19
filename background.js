const analysesByTab = new Map();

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

  let latest;
  for (const entry of frames.values()) {
    if (!latest || entry.updatedAt > latest.updatedAt) {
      latest = entry;
    }
  }
  return latest ? latest.analysis : null;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "analysis:get") {
    sendResponse(getAnalysis(message.tabId));
    return;
  }

  if (message.type !== "analysis:report" || sender.tab === undefined) {
    return;
  }

  const tabId = sender.tab.id;
  const frameId = sender.frameId ?? 0;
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

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    analysesByTab.delete(tabId);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  analysesByTab.delete(tabId);
});

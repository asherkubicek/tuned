(() => {
const initializedFlag = "__asherAudioContentScriptInitialized";
if (globalThis[initializedFlag]) {
  return;
}
globalThis[initializedFlag] = true;

const DEFAULTS = {
  speed: 1,
  preservePitch: false,
  bass: 0,
  volume: 100
};

const graphs = new WeakMap();
const graphFailures = new WeakSet();
const failedSources = new WeakMap();
const watchedMedia = new WeakSet();
const nativeOnlyMedia = new WeakSet();
const fallbackVolumes = new WeakMap();
const activeMedia = new Set();
let tabCaptureActive = false;
let settings = { ...DEFAULTS };
let settingsLoaded = false;
let lastAnalysisReport = 0;
let hasReportedActive = false;

function publishPageSpeedSettings() {
  if (!settingsLoaded) {
    return;
  }
  window.postMessage({
    source: "__asherAudioPageSpeedBridge",
    type: "settings:update",
    speed: settings.speed,
    preservePitch: settings.preservePitch
  }, "*");
}

window.addEventListener("message", (event) => {
  const message = event.data;
  if (
    event.source === window
    && message
    && message.source === "__asherAudioPageSpeedBridge"
    && message.type === "settings:request"
  ) {
    publishPageSpeedSettings();
  }
});

function applyPlaybackSettings(media) {
  try {
    media.playbackRate = Math.min(16, Math.max(0.0625, Number(settings.speed) || 1));
  } catch (error) {
    console.error("Could not set media playback speed:", error);
  }
  try {
    media.preservesPitch = Boolean(settings.preservePitch);
  } catch (error) {
    console.error("Could not set media pitch preservation:", error);
  }
}

function enforcePlaybackRate(media) {
  const desiredRate = Math.min(16, Math.max(0.0625, Number(settings.speed) || 1));
  if (Math.abs(media.playbackRate - desiredRate) > 0.001) {
    applyPlaybackSettings(media);
  }
}

function applyGraphSettings(graph) {
  graph.filter.gain.setTargetAtTime(
    tabCaptureActive ? 0 : settings.bass,
    graph.context.currentTime,
    0.015
  );
  graph.gain.gain.setTargetAtTime(
    tabCaptureActive ? 1 : settings.volume / 100,
    graph.context.currentTime,
    0.015
  );
}

function applyFallbackVolume(media) {
  if (tabCaptureActive) {
    restoreFallbackVolume(media);
    return;
  }
  if (!fallbackVolumes.has(media)) {
    fallbackVolumes.set(media, media.volume);
  }
  try {
    media.volume = Math.min(1, Math.max(0, settings.volume / 100));
  } catch (error) {
    console.error("Could not set native media volume:", error);
  }
}

function restoreFallbackVolume(media) {
  if (fallbackVolumes.has(media)) {
    try {
      media.volume = fallbackVolumes.get(media);
    } catch (error) {
      console.error("Could not restore native media volume:", error);
    }
    fallbackVolumes.delete(media);
  }
}

function canProcessWithWebAudio(media) {
  const source = media.currentSrc || media.src;
  if (!source) {
    return Boolean(media.srcObject);
  }

  try {
    const sourceUrl = new URL(source, document.baseURI);
    return sourceUrl.origin === location.origin
      || sourceUrl.protocol === "data:"
      || media.crossOrigin !== null;
  } catch (error) {
    console.warn("Could not inspect media source; using native playback controls:", error);
    return false;
  }
}

function watchMediaSource(media) {
  if (watchedMedia.has(media)) {
    return;
  }
  watchedMedia.add(media);
  const retryAttachment = () => {
    const source = media.currentSrc || media.src;
    if (graphFailures.has(media) && failedSources.get(media) === source) {
      return;
    }
    graphFailures.delete(media);
    failedSources.delete(media);
    attachMedia(media);
  };
  media.addEventListener("loadstart", retryAttachment);
  media.addEventListener("loadedmetadata", retryAttachment);
  media.addEventListener("emptied", retryAttachment);
  media.addEventListener("ratechange", () => enforcePlaybackRate(media));
}

function attachMedia(media) {
  applyPlaybackSettings(media);
  watchMediaSource(media);
  const existingGraph = graphs.get(media);
  if (tabCaptureActive) {
    if (existingGraph) {
      applyGraphSettings(existingGraph);
    }
    restoreFallbackVolume(media);
    return;
  }
  if (existingGraph) {
    applyGraphSettings(existingGraph);
    return;
  }

  const canProcess = canProcessWithWebAudio(media);
  if (graphFailures.has(media) || !canProcess) {
    if (!canProcess && (media.currentSrc || media.src) && !nativeOnlyMedia.has(media)) {
      nativeOnlyMedia.add(media);
      console.info("This media source cannot be routed through Web Audio; using native playback controls.");
    }
    applyFallbackVolume(media);
    return;
  }

  let context;
  try {
    context = new AudioContext();
    const source = context.createMediaElementSource(media);
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    const analyser = context.createAnalyser();
    const analysisMute = context.createGain();
    filter.type = "lowshelf";
    filter.frequency.value = 120;
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0.12;
    analysisMute.gain.value = 0;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(context.destination);
    filter.connect(analyser);
    analyser.connect(analysisMute);
    analysisMute.connect(context.destination);

    const graph = {
      context,
      filter,
      gain,
      analyser,
      samples: new Float32Array(analyser.fftSize),
      spectrum: new Float32Array(analyser.frequencyBinCount),
      history: []
    };
    graphs.set(media, graph);
    failedSources.delete(media);
    nativeOnlyMedia.delete(media);
    restoreFallbackVolume(media);
    const resumeContext = () => {
      if (context.state === "suspended") {
        context.resume().catch((error) => {
          console.error("Could not resume audio processing:", error);
        });
      }
    };
    media.addEventListener("play", () => {
      activeMedia.add(media);
      resumeContext();
    });
    media.addEventListener("pause", () => activeMedia.delete(media));
    media.addEventListener("ended", () => activeMedia.delete(media));
    if (!media.paused && !media.ended) {
      activeMedia.add(media);
    }
    applyGraphSettings(graph);
    resumeContext();
  } catch (error) {
    graphFailures.add(media);
    failedSources.set(media, media.currentSrc || media.src);
    if (context) {
      context.close().catch((closeError) => {
        console.error("Could not close failed audio context:", closeError);
      });
    }
    applyFallbackVolume(media);
    console.error("Could not create an audio graph for media:", error);
  }
}

function scan(root) {
  if (root instanceof HTMLMediaElement) {
    attachMedia(root);
  }
  if (!root.querySelectorAll) {
    return;
  }

  if (root.shadowRoot) {
    observeRoot(root.shadowRoot);
    scan(root.shadowRoot);
  }
  root.querySelectorAll("video, audio").forEach(attachMedia);
  root.querySelectorAll("*").forEach((element) => {
    if (element.shadowRoot) {
      observeRoot(element.shadowRoot);
      scan(element.shadowRoot);
    }
  });
}

function measureLevel(graph) {
  graph.analyser.getFloatTimeDomainData(graph.samples);
  let energy = 0;
  for (let index = 0; index < graph.samples.length; index += 1) {
    energy += graph.samples[index] * graph.samples[index];
  }
  return Math.sqrt(energy / graph.samples.length);
}

function reportAnalysis(analysis) {
  chrome.runtime.sendMessage({ type: "analysis:report", analysis }).catch((error) => {
    console.error("Could not report audio analysis:", error);
  });
}

function analyzeMedia() {
  const now = Date.now();
  let loudest = null;
  for (const media of activeMedia) {
    if (media.paused || media.ended || !media.isConnected) {
      activeMedia.delete(media);
      continue;
    }
    const graph = graphs.get(media);
    if (!graph) {
      continue;
    }
    const level = measureLevel(graph);
    const chroma = globalThis.__asherAudioKeyAnalysis.readChroma(graph);
    if (chroma) {
      graph.history.push({ chroma, at: now });
      while (graph.history.length && now - graph.history[0].at > 30000) {
        graph.history.shift();
      }
    }
    if (level > 0.012 && (!loudest || level > loudest.level)) {
      loudest = { graph, level };
    }
  }

  if (activeMedia.size === 0) {
    if (hasReportedActive) {
      reportAnalysis({ active: false });
      lastAnalysisReport = now;
      hasReportedActive = false;
    }
    return;
  }

  if (now - lastAnalysisReport < 300) {
    return;
  }
  lastAnalysisReport = now;
  hasReportedActive = true;
  reportAnalysis({
    active: true,
    key: loudest
      ? globalThis.__asherAudioKeyAnalysis.estimateKey(loudest.graph.history, now)
      : null
  });
}

chrome.storage.local.get(DEFAULTS).then((storedSettings) => {
  settings = {
    ...DEFAULTS,
    ...storedSettings,
    speed: Math.min(16, Math.max(0.0625, Number(storedSettings.speed) || 1)),
    preservePitch: Boolean(storedSettings.preservePitch),
    bass: Math.min(40, Math.max(-40, Number(storedSettings.bass) || 0)),
    volume: Math.min(1000, Math.max(0, Number(storedSettings.volume) || 0))
  };
  settingsLoaded = true;
  publishPageSpeedSettings();
  scan(document);
}).catch((error) => {
  console.error("Could not load audio settings:", error);
  settingsLoaded = true;
  publishPageSpeedSettings();
  scan(document);
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") {
    return;
  }

  let pageSpeedSettingsChanged = false;
  for (const key of Object.keys(DEFAULTS)) {
    if (changes[key]) {
      const value = changes[key].newValue ?? DEFAULTS[key];
      if (key === "speed") {
        settings.speed = Math.min(16, Math.max(0.0625, Number(value) || 1));
        pageSpeedSettingsChanged = true;
      } else if (key === "bass") {
        settings.bass = Math.min(40, Math.max(-40, Number(value) || 0));
      } else if (key === "volume") {
        settings.volume = Math.min(1000, Math.max(0, Number(value) || 0));
      } else {
        settings.preservePitch = Boolean(value);
        pageSpeedSettingsChanged = true;
      }
    }
  }
  if (pageSpeedSettingsChanged) {
    publishPageSpeedSettings();
  }
  scan(document);
});

const observedRoots = new WeakSet();
const observer = new MutationObserver((mutations) => {
  for (const mutation of mutations) {
    for (const node of mutation.removedNodes) {
      if (node instanceof HTMLMediaElement) {
        activeMedia.delete(node);
      }
      if (node.querySelectorAll) {
        node.querySelectorAll("video, audio").forEach((media) => activeMedia.delete(media));
      }
    }
    for (const node of mutation.addedNodes) {
      if (node instanceof Element) {
        scan(node);
      }
    }
  }
});

function observeRoot(root) {
  if (observedRoots.has(root)) {
    return;
  }
  observedRoots.add(root);
  observer.observe(root, { childList: true, subtree: true });
}

function setTabCaptureActive(active) {
  tabCaptureActive = Boolean(active);
  scan(document);
}

globalThis.__asherAudioSetTabCaptureActive = setTabCaptureActive;
observeRoot(document.documentElement);
if (window.top === window) {
  chrome.runtime.sendMessage({ type: "capture:status:get" }).then((capture) => {
    if (capture && capture.active) {
      setTabCaptureActive(true);
    }
  }).catch((error) => {
    console.error("Could not check tab audio processing status:", error);
  });
}
setInterval(analyzeMedia, 250);
})();

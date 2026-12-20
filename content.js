(() => {
const initializedFlag = "__asherAudioContentScriptInitialized";
if (globalThis[initializedFlag]) {
  return;
}
globalThis[initializedFlag] = true;

const EQ_FREQUENCIES = [31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const DEFAULTS = {
  speed: 1,
  preservePitch: false,
  bass: 0,
  volume: 100,
  eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
};

const graphs = new WeakMap();
const graphFailures = new WeakSet();
const failedSources = new WeakMap();
const watchedMedia = new WeakSet();
const mediaToRef = new WeakMap();
const mediaRefs = new Set();
const nativeOnlyMedia = new WeakSet();
const fallbackVolumes = new WeakMap();
const activeMedia = new Set();
const dirtySettings = new Set();
const visualizerPorts = new Set();
let visualizerTimer;
let tabCaptureActive = false;
let pageSpeedBridgeActive = false;
let settings = { ...DEFAULTS, eqBands: [...DEFAULTS.eqBands] };
let settingsLoaded = false;
let lastAnalysisReport = 0;
let hasReportedActive = false;

function clampSpeed(value) {
  return Math.min(16, Math.max(0.0625, Number(value) || 1));
}

function clampBass(value) {
  return Math.min(40, Math.max(-40, Number(value) || 0));
}

function clampVolume(value) {
  return Math.min(1000, Math.max(0, Number(value) || 0));
}

function normalizeEqBands(value, fallback = DEFAULTS.eqBands) {
  if (!Array.isArray(value) || value.length !== EQ_FREQUENCIES.length) {
    return [...fallback];
  }
  return value.map((band) => {
    const numeric = Number(band);
    const clamped = Math.min(12, Math.max(-12, Number.isFinite(numeric) ? numeric : 0));
    return Math.round(clamped * 100) / 100;
  });
}

function eqBandsEqual(left, right) {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }
  return true;
}

function registerMediaRef(media) {
  let ref = mediaToRef.get(media);
  if (!ref) {
    ref = new WeakRef(media);
    mediaToRef.set(media, ref);
  }
  mediaRefs.add(ref);
}

function forEachTrackedMedia(callback) {
  for (const ref of mediaRefs) {
    const media = ref.deref();
    if (!media) {
      mediaRefs.delete(ref);
      continue;
    }
    callback(media);
  }
}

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
    event.source !== window
    || !message
    || message.source !== "__asherAudioPageSpeedBridge"
  ) {
    return;
  }
  if (message.type === "settings:request" || message.type === "bridge:ready") {
    pageSpeedBridgeActive = true;
    if (message.type === "settings:request") {
      publishPageSpeedSettings();
    }
  }
});

function applyPlaybackSettings(media, force = false) {
  if (!force && pageSpeedBridgeActive) {
    return;
  }
  const desiredRate = clampSpeed(settings.speed);
  try {
    if (Math.abs(media.playbackRate - desiredRate) > 0.001) {
      media.playbackRate = desiredRate;
    }
  } catch (error) {
    console.error("Could not set media playback speed:", error);
  }
  const desiredPreservePitch = Boolean(settings.preservePitch);
  if ("preservesPitch" in media && media.preservesPitch !== desiredPreservePitch) {
    try {
      media.preservesPitch = desiredPreservePitch;
    } catch (error) {
      console.error("Could not set media pitch preservation:", error);
    }
  }
}

function enforcePlaybackRate(media) {
  if (pageSpeedBridgeActive) {
    return;
  }
  const desiredRate = clampSpeed(settings.speed);
  if (Math.abs(media.playbackRate - desiredRate) > 0.001) {
    applyPlaybackSettings(media, true);
  }
}

function applyGraphSettings(graph) {
  graph.filter.gain.setTargetAtTime(
    tabCaptureActive ? 0 : settings.bass,
    graph.context.currentTime,
    0.015
  );
  for (let index = 0; index < graph.eqFilters.length; index += 1) {
    graph.eqFilters[index].gain.setTargetAtTime(
      tabCaptureActive ? 0 : settings.eqBands[index],
      graph.context.currentTime,
      0.015
    );
  }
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
  const targetVolume = Math.min(1, Math.max(0, settings.volume / 100));
  if (Math.abs(media.volume - targetVolume) <= 0.001) {
    return;
  }
  try {
    media.volume = targetVolume;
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
  registerMediaRef(media);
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
    const eqFilters = EQ_FREQUENCIES.map((frequency, index) => {
      const bandFilter = context.createBiquadFilter();
      if (index === 0) {
        bandFilter.type = "lowshelf";
      } else if (index === EQ_FREQUENCIES.length - 1) {
        bandFilter.type = "highshelf";
      } else {
        bandFilter.type = "peaking";
        bandFilter.Q.value = 1.4;
      }
      bandFilter.frequency.value = frequency;
      return bandFilter;
    });
    const gain = context.createGain();
    const analyser = context.createAnalyser();
    const visAnalyser = context.createAnalyser();
    const analysisMute = context.createGain();
    filter.type = "lowshelf";
    filter.frequency.value = 120;
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0.12;
    visAnalyser.fftSize = 4096;
    visAnalyser.smoothingTimeConstant = 0.62;
    visAnalyser.minDecibels = -92;
    visAnalyser.maxDecibels = -24;
    analysisMute.gain.value = 0;
    source.connect(filter);
    let previousNode = filter;
    for (const bandFilter of eqFilters) {
      previousNode.connect(bandFilter);
      previousNode = bandFilter;
    }
    previousNode.connect(gain);
    gain.connect(context.destination);
    previousNode.connect(analyser);
    previousNode.connect(visAnalyser);
    analyser.connect(analysisMute);
    visAnalyser.connect(analysisMute);
    analysisMute.connect(context.destination);

    const graph = {
      context,
      filter,
      eqFilters,
      gain,
      analyser,
      visAnalyser,
      visSampler: globalThis.__asherAudioKeyAnalysis.createVisualizerSampler(
        visAnalyser,
        context.sampleRate
      ),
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

function applySettingsUpdate(partial, fromStorage = false) {
  let playbackChanged = false;
  let audioChanged = false;

  if ("speed" in partial && (!fromStorage || !dirtySettings.has("speed"))) {
    const nextSpeed = clampSpeed(partial.speed);
    if (nextSpeed !== settings.speed) {
      settings.speed = nextSpeed;
      playbackChanged = true;
    }
    if (!fromStorage) {
      dirtySettings.add("speed");
    }
  }
  if ("preservePitch" in partial && (!fromStorage || !dirtySettings.has("preservePitch"))) {
    const nextPreservePitch = Boolean(partial.preservePitch);
    if (nextPreservePitch !== settings.preservePitch) {
      settings.preservePitch = nextPreservePitch;
      playbackChanged = true;
    }
    if (!fromStorage) {
      dirtySettings.add("preservePitch");
    }
  }
  if ("bass" in partial && (!fromStorage || !dirtySettings.has("bass"))) {
    const nextBass = clampBass(partial.bass);
    if (nextBass !== settings.bass) {
      settings.bass = nextBass;
      audioChanged = true;
    }
    if (!fromStorage) {
      dirtySettings.add("bass");
    }
  }
  if ("volume" in partial && (!fromStorage || !dirtySettings.has("volume"))) {
    const nextVolume = clampVolume(partial.volume);
    if (nextVolume !== settings.volume) {
      settings.volume = nextVolume;
      audioChanged = true;
    }
    if (!fromStorage) {
      dirtySettings.add("volume");
    }
  }
  if ("eqBands" in partial && (!fromStorage || !dirtySettings.has("eqBands"))) {
    const nextEqBands = normalizeEqBands(partial.eqBands, DEFAULTS.eqBands);
    if (!eqBandsEqual(nextEqBands, settings.eqBands)) {
      settings.eqBands = nextEqBands;
      audioChanged = true;
    }
    if (!fromStorage) {
      dirtySettings.add("eqBands");
    }
  }

  if (fromStorage) {
    for (const key of Object.keys(partial)) {
      dirtySettings.delete(key);
    }
  }

  if (playbackChanged) {
    publishPageSpeedSettings();
    if (!pageSpeedBridgeActive) {
      forEachTrackedMedia((media) => applyPlaybackSettings(media, true));
    }
  }

  if (audioChanged) {
    forEachTrackedMedia((media) => {
      const existingGraph = graphs.get(media);
      if (existingGraph) {
        applyGraphSettings(existingGraph);
      } else if (!tabCaptureActive) {
        applyFallbackVolume(media);
      }
    });
  }
}

function stopVisualizerTimer() {
  if (visualizerTimer !== undefined) {
    clearInterval(visualizerTimer);
    visualizerTimer = undefined;
  }
}

function broadcastVisualizerFrame(frame) {
  for (const port of visualizerPorts) {
    try {
      port.postMessage(frame);
    } catch {
      visualizerPorts.delete(port);
    }
  }
  if (visualizerPorts.size === 0) {
    stopVisualizerTimer();
  }
}

function tickVisualizer() {
  if (visualizerPorts.size === 0 || tabCaptureActive) {
    stopVisualizerTimer();
    return;
  }
  let targetGraph = null;
  for (const media of activeMedia) {
    if (media.paused || media.ended || !media.isConnected) {
      activeMedia.delete(media);
      continue;
    }
    const graph = graphs.get(media);
    if (graph && graph.context.state === "running") {
      targetGraph = graph;
      break;
    }
  }
  if (!targetGraph) {
    return;
  }
  const { bars, hasEnergy } = targetGraph.visSampler.sample(true);
  broadcastVisualizerFrame({
    type: "visualizer:frame",
    active: true,
    audible: hasEnergy,
    bars
  });
}

function ensureVisualizerTimer() {
  if (visualizerTimer === undefined && visualizerPorts.size > 0 && !tabCaptureActive) {
    visualizerTimer = setInterval(tickVisualizer, 30);
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message && message.type === "settings:update" && message.settings) {
    settingsLoaded = true;
    applySettingsUpdate(message.settings, false);
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "visualizer") {
    return;
  }
  visualizerPorts.add(port);
  ensureVisualizerTimer();
  port.onDisconnect.addListener(() => {
    visualizerPorts.delete(port);
    if (visualizerPorts.size === 0) {
      stopVisualizerTimer();
    }
  });
});

chrome.storage.local.get(DEFAULTS).then((storedSettings) => {
  if (!dirtySettings.has("speed")) {
    settings.speed = clampSpeed(storedSettings.speed);
  }
  if (!dirtySettings.has("preservePitch")) {
    settings.preservePitch = Boolean(storedSettings.preservePitch);
  }
  if (!dirtySettings.has("bass")) {
    settings.bass = clampBass(storedSettings.bass);
  }
  if (!dirtySettings.has("volume")) {
    settings.volume = clampVolume(storedSettings.volume);
  }
  if (!dirtySettings.has("eqBands")) {
    settings.eqBands = normalizeEqBands(storedSettings.eqBands, DEFAULTS.eqBands);
  }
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
  const patch = {};
  let hasRelevant = false;
  for (const key of Object.keys(DEFAULTS)) {
    if (changes[key]) {
      patch[key] = changes[key].newValue ?? DEFAULTS[key];
      hasRelevant = true;
    }
  }
  if (hasRelevant) {
    applySettingsUpdate(patch, true);
  }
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
  const nextActive = Boolean(active);
  if (nextActive === tabCaptureActive) {
    return;
  }
  tabCaptureActive = nextActive;
  if (tabCaptureActive) {
    stopVisualizerTimer();
    broadcastVisualizerFrame({
      type: "visualizer:frame",
      active: false,
      audible: false,
      bars: globalThis.__asherAudioKeyAnalysis.ZERO_BARS
    });
  } else {
    ensureVisualizerTimer();
  }
  forEachTrackedMedia((media) => {
    const existingGraph = graphs.get(media);
    if (existingGraph) {
      applyGraphSettings(existingGraph);
    }
    if (tabCaptureActive) {
      restoreFallbackVolume(media);
    } else if (!existingGraph) {
      applyFallbackVolume(media);
    }
  });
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

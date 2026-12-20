const EQ_FREQUENCIES = [31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const DEFAULTS = {
  speed: 1,
  preservePitch: false,
  bass: 0,
  volume: 100,
  eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
};

let settings = { ...DEFAULTS, eqBands: [...DEFAULTS.eqBands] };
let activeCapture;
let settingsVersion = 0;
const visualizerPorts = new Map();
let visualizerTimer;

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

function normalizeSettings(storedSettings) {
  return {
    ...DEFAULTS,
    ...storedSettings,
    speed: Math.min(16, Math.max(0.0625, Number(storedSettings.speed) || 1)),
    bass: Math.min(40, Math.max(-40, Number(storedSettings.bass) || 0)),
    volume: Math.min(1000, Math.max(0, Number(storedSettings.volume) || 0)),
    eqBands: normalizeEqBands(storedSettings.eqBands, DEFAULTS.eqBands)
  };
}

function applySettings() {
  if (!activeCapture) {
    return;
  }
  const { context, filter, eqFilters, gain } = activeCapture;
  filter.gain.setTargetAtTime(settings.bass, context.currentTime, 0.015);
  for (let index = 0; index < eqFilters.length; index += 1) {
    eqFilters[index].gain.setTargetAtTime(settings.eqBands[index], context.currentTime, 0.015);
  }
  gain.gain.setTargetAtTime(settings.volume / 100, context.currentTime, 0.015);
}

function reportAnalysis(analysis, tabId) {
  chrome.runtime.sendMessage({
    type: "analysis:report",
    tabId,
    analysis
  }).catch((error) => {
    console.error("Could not report captured audio analysis:", error);
  });
}

function reportCaptureEnded(tabId) {
  chrome.runtime.sendMessage({
    type: "capture:ended",
    tabId
  }).catch((error) => {
    console.error("Could not report that tab audio capture ended:", error);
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

async function startCapture(tabId, streamId, initialSettings) {
  const versionAtStart = settingsVersion;
  const startingSettings = normalizeSettings(initialSettings || DEFAULTS);
  await stopCapture();
  if (settingsVersion === versionAtStart) {
    settings = startingSettings;
  }

  let stream;
  let context;
  try {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          mandatory: {
            chromeMediaSource: "tab",
            chromeMediaSourceId: streamId
          },
          optional: [
            { echoCancellation: false },
            { autoGainControl: false },
            { noiseSuppression: false }
          ]
        },
        video: false
      });
    } catch (constraintError) {
      if (
        constraintError
        && (constraintError.name === "OverconstrainedError" || constraintError.name === "TypeError")
      ) {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            mandatory: {
              chromeMediaSource: "tab",
              chromeMediaSourceId: streamId
            }
          },
          video: false
        });
      } else {
        throw constraintError;
      }
    }
    const [initialTrack] = stream.getAudioTracks();
    if (initialTrack && typeof initialTrack.applyConstraints === "function") {
      initialTrack.applyConstraints({
        echoCancellation: false,
        autoGainControl: false,
        noiseSuppression: false
      }).catch(() => {});
    }
    context = new AudioContext({ latencyHint: "playback" });
    const source = context.createMediaStreamSource(stream);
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
    if (context.destination.maxChannelCount >= 2) {
      source.channelInterpretation = "speakers";
      filter.channelCount = 2;
      filter.channelInterpretation = "speakers";
      for (const bandFilter of eqFilters) {
        bandFilter.channelCount = 2;
        bandFilter.channelInterpretation = "speakers";
      }
      gain.channelCount = 2;
      gain.channelInterpretation = "speakers";
    }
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
    gain.connect(analyser);
    gain.connect(visAnalyser);
    analyser.connect(analysisMute);
    visAnalyser.connect(analysisMute);
    analysisMute.connect(context.destination);

    const capture = {
      tabId,
      stream,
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
      history: [],
      lastReport: 0,
      lastAudible: false
    };
    activeCapture = capture;
    const [audioTrack] = stream.getAudioTracks();
    if (!audioTrack) {
      throw new Error("The current tab did not provide an audio track.");
    }
    audioTrack.addEventListener("ended", () => {
      if (activeCapture === capture) {
        stopCapture(tabId).catch((error) => {
          console.error("Could not stop ended tab audio capture:", error);
        });
      }
    }, { once: true });

    await context.resume();
    if (context.state !== "running") {
      throw new Error("The audio processing context did not start.");
    }
    applySettings();
    reportAnalysis({
      active: true,
      capturing: true,
      audible: false,
      key: null
    }, tabId);
  } catch (error) {
    activeCapture = undefined;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
    }
    if (context) {
      await context.close().catch((closeError) => {
        console.error("Could not close the failed audio processing context:", closeError);
      });
    }
    throw error;
  }
}

async function stopCapture(tabId) {
  const capture = activeCapture;
  if (!capture || (tabId !== undefined && capture.tabId !== tabId)) {
    return false;
  }

  activeCapture = undefined;
  broadcastVisualizerFrame(capture.tabId, {
    type: "visualizer:frame",
    active: false,
    audible: false,
    bars: globalThis.__asherAudioKeyAnalysis.ZERO_BARS
  });
  capture.stream.getTracks().forEach((track) => track.stop());
  await capture.context.close().catch((error) => {
    console.error("Could not close the audio processing context:", error);
  });
  reportAnalysis({ active: false, capturing: false }, capture.tabId);
  reportCaptureEnded(capture.tabId);
  return true;
}

function analyzeCapture() {
  if (!activeCapture) {
    return;
  }

  const now = Date.now();
  const level = measureLevel(activeCapture);
  const audible = level > 0.003;
  activeCapture.lastAudible = audible;
  if (audible) {
    const chroma = globalThis.__asherAudioKeyAnalysis.readChroma(activeCapture);
    if (chroma) {
      activeCapture.history.push({ chroma, at: now });
      while (activeCapture.history.length && now - activeCapture.history[0].at > 30000) {
        activeCapture.history.shift();
      }
    }
  }

  if (now - activeCapture.lastReport < 400) {
    return;
  }
  activeCapture.lastReport = now;
  reportAnalysis({
    active: true,
    capturing: true,
    audible,
    key: audible
      ? globalThis.__asherAudioKeyAnalysis.estimateKey(activeCapture.history, now)
      : null
  }, activeCapture.tabId);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.target !== "offscreen") {
    return;
  }

  if (message.type === "settings:update") {
    settingsVersion += 1;
    settings = normalizeSettings({ ...settings, ...message.settings });
    applySettings();
    sendResponse({ ok: true });
    return;
  }

  if (message.type === "capture:start") {
    startCapture(message.tabId, message.streamId, message.settings)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => {
        console.error("Could not start tab audio capture:", error);
        sendResponse({ ok: false, error: error.message });
      });
    return true;
  }

  if (message.type === "capture:stop") {
    stopCapture(message.tabId)
      .then((stopped) => sendResponse({ ok: true, stopped }))
      .catch((error) => {
        console.error("Could not stop tab audio capture:", error);
        sendResponse({ ok: false, error: error.message });
      });
    return true;
  }
});

function broadcastVisualizerFrame(tabId, frame) {
  for (const [port, subscribedTabId] of visualizerPorts) {
    if (subscribedTabId !== tabId) {
      continue;
    }
    try {
      port.postMessage(frame);
    } catch {
      visualizerPorts.delete(port);
    }
  }
  if (visualizerPorts.size === 0 && visualizerTimer !== undefined) {
    clearInterval(visualizerTimer);
    visualizerTimer = undefined;
  }
}

function tickVisualizer() {
  if (visualizerPorts.size === 0) {
    clearInterval(visualizerTimer);
    visualizerTimer = undefined;
    return;
  }
  if (!activeCapture || activeCapture.context.state !== "running") {
    return;
  }
  const hasSubscriber = [...visualizerPorts.values()].includes(activeCapture.tabId);
  if (!hasSubscriber) {
    return;
  }
  const audible = activeCapture.lastAudible || settings.volume > 0;
  const { bars, hasEnergy } = activeCapture.visSampler.sample(audible);
  broadcastVisualizerFrame(activeCapture.tabId, {
    type: "visualizer:frame",
    active: true,
    audible: hasEnergy || activeCapture.lastAudible,
    bars
  });
}

function ensureVisualizerTimer() {
  if (visualizerTimer === undefined && visualizerPorts.size > 0) {
    visualizerTimer = setInterval(tickVisualizer, 30);
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "visualizer") {
    return;
  }
  port.onMessage.addListener((message) => {
    if (message && message.type === "visualizer:subscribe" && Number.isInteger(message.tabId)) {
      visualizerPorts.set(port, message.tabId);
      ensureVisualizerTimer();
    }
  });
  port.onDisconnect.addListener(() => {
    visualizerPorts.delete(port);
    if (visualizerPorts.size === 0 && visualizerTimer !== undefined) {
      clearInterval(visualizerTimer);
      visualizerTimer = undefined;
    }
  });
});

setInterval(analyzeCapture, 250);

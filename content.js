const DEFAULTS = {
  speed: 1,
  preservePitch: false,
  bass: 0,
  volume: 100
};

const graphs = new WeakMap();
const activeMedia = new Set();
let settings = { ...DEFAULTS };
let lastAnalysisReport = 0;
let hasReportedActive = false;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function applySettings(media, graph) {
  media.playbackRate = Math.min(16, Math.max(0.0625, Number(settings.speed) || 1));
  media.preservesPitch = Boolean(settings.preservePitch);
  graph.filter.gain.setTargetAtTime(
    settings.bass,
    graph.context.currentTime,
    0.015
  );
  graph.gain.gain.setTargetAtTime(
    settings.volume / 100,
    graph.context.currentTime,
    0.015
  );
}

function attachMedia(media) {
  if (graphs.has(media)) {
    applySettings(media, graphs.get(media));
    return;
  }

  const context = new AudioContext();
  try {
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
    applySettings(media, graph);
    resumeContext();
  } catch (error) {
    context.close().catch((closeError) => {
      console.error("Could not close failed audio context:", closeError);
    });
    console.error("Could not create an audio graph for media:", error);
  }
}

function scan(root) {
  if (root instanceof HTMLMediaElement) {
    attachMedia(root);
  }
  if (root.querySelectorAll) {
    root.querySelectorAll("video, audio").forEach(attachMedia);
  }
}

function measureLevel(graph) {
  graph.analyser.getFloatTimeDomainData(graph.samples);
  let energy = 0;
  for (let index = 0; index < graph.samples.length; index += 1) {
    energy += graph.samples[index] * graph.samples[index];
  }
  return Math.sqrt(energy / graph.samples.length);
}

function readChroma(graph) {
  graph.analyser.getFloatFrequencyData(graph.spectrum);
  const chroma = Array(12).fill(0);
  const binFrequency = graph.context.sampleRate / graph.analyser.fftSize;
  const peaks = [];
  let total = 0;

  for (let bin = 2; bin < graph.spectrum.length - 1; bin += 1) {
    const frequency = bin * binFrequency;
    const decibels = graph.spectrum[bin];
    if (
      frequency < 70
      || frequency > 1800
      || decibels < -55
      || decibels < graph.spectrum[bin - 1]
      || decibels < graph.spectrum[bin + 1]
    ) {
      continue;
    }

    const left = graph.spectrum[bin - 1];
    const right = graph.spectrum[bin + 1];
    const denominator = left - 2 * decibels + right;
    const offset = denominator === 0
      ? 0
      : Math.max(-0.5, Math.min(0.5, 0.5 * (left - right) / denominator));
    const peakFrequency = (bin + offset) * binFrequency;
    const midi = Math.round(69 + 12 * Math.log2(peakFrequency / 440));
    peaks.push({
      pitch: (midi % 12 + 12) % 12,
      energy: 10 ** (decibels / 20)
    });
  }

  peaks.sort((left, right) => right.energy - left.energy);
  for (const peak of peaks.slice(0, 8)) {
    chroma[peak.pitch] += peak.energy;
    total += peak.energy;
  }
  return total > 0 ? chroma.map((value) => value / total) : null;
}

function estimateKey(history, now) {
  const recent = history.filter((entry) => now - entry.at <= 30000);
  if (recent.length < 12 || recent[recent.length - 1].at - recent[0].at < 2000) {
    return null;
  }

  const pitchClasses = Array(12).fill(0);
  for (const entry of recent) {
    for (let pitch = 0; pitch < 12; pitch += 1) {
      pitchClasses[pitch] += entry.chroma[pitch];
    }
  }
  const loudestPitch = Math.max(...pitchClasses);
  if (pitchClasses.filter((energy) => energy >= loudestPitch * 0.08).length < 3) {
    return null;
  }

  const profiles = [
    { name: "major", values: MAJOR_PROFILE },
    { name: "minor", values: MINOR_PROFILE }
  ];
  const mean = pitchClasses.reduce((sum, energy) => sum + energy, 0) / 12;
  let best = null;
  for (let tonic = 0; tonic < 12; tonic += 1) {
    for (const profile of profiles) {
      const profileMean = profile.values.reduce((sum, value) => sum + value, 0) / 12;
      let covariance = 0;
      let pitchVariance = 0;
      let profileVariance = 0;
      for (let pitch = 0; pitch < 12; pitch += 1) {
        const centeredPitch = pitchClasses[(pitch + tonic) % 12] - mean;
        const centeredProfile = profile.values[pitch] - profileMean;
        covariance += centeredPitch * centeredProfile;
        pitchVariance += centeredPitch * centeredPitch;
        profileVariance += centeredProfile * centeredProfile;
      }
      const score = covariance / Math.sqrt(pitchVariance * profileVariance);
      if (!best || score > best.score) {
        best = { tonic, mode: profile.name, score };
      }
    }
  }
  return best ? `${NOTE_NAMES[best.tonic]} ${best.mode}` : null;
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
    const chroma = readChroma(graph);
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
    key: loudest ? estimateKey(loudest.graph.history, now) : null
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
  scan(document);
}).catch((error) => {
  console.error("Could not load audio settings:", error);
  scan(document);
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") {
    return;
  }

  for (const key of Object.keys(DEFAULTS)) {
    if (changes[key]) {
      const value = changes[key].newValue ?? DEFAULTS[key];
      if (key === "speed") {
        settings.speed = Math.min(16, Math.max(0.0625, Number(value) || 1));
      } else if (key === "bass") {
        settings.bass = Math.min(40, Math.max(-40, Number(value) || 0));
      } else if (key === "volume") {
        settings.volume = Math.min(1000, Math.max(0, Number(value) || 0));
      } else {
        settings.preservePitch = Boolean(value);
      }
    }
  }
  document.querySelectorAll("video, audio").forEach(attachMedia);
});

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

observer.observe(document.documentElement, { childList: true, subtree: true });
setInterval(analyzeMedia, 250);

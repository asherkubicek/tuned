const DEFAULTS = {
  speed: 1,
  pitch: 0,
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
  media.playbackRate = Math.min(2.5, Math.max(0.25, Number(settings.speed) || 1));
  media.preservesPitch = false;
  const pitch = Math.min(12, Math.max(-12, Number(settings.pitch) || 0));
  if (graph.pitchNode) {
    graph.pitchNode.parameters.get("semitones").setTargetAtTime(
      pitch,
      graph.context.currentTime,
      0.015
    );
  }
  const usePitchNode = graph.pitchNode && Math.abs(pitch) > 0.001;
  graph.dryGain.gain.setTargetAtTime(
    usePitchNode ? 0 : 1,
    graph.context.currentTime,
    0.03
  );
  graph.wetGain.gain.setTargetAtTime(
    usePitchNode ? 1 : 0,
    graph.context.currentTime,
    0.03
  );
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

function attachPitchShifter(media, graph) {
  if (!graph.context.audioWorklet) {
    console.error("AudioWorklet is unavailable; pitch shifting cannot be enabled.");
    return;
  }

  graph.context.audioWorklet.addModule(chrome.runtime.getURL("pitch-processor.js"))
    .then(() => {
      if (graphs.get(media) !== graph) {
        return;
      }
      const pitchNode = new AudioWorkletNode(
        graph.context,
        "asher-pitch-shifter",
        { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] }
      );
      graph.pitchNode = pitchNode;
      graph.filter.connect(pitchNode);
      pitchNode.connect(graph.wetGain);
      applySettings(media, graph);
    })
    .catch((error) => {
      console.error("Could not load the pitch shifter:", error);
    });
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
    const dryGain = context.createGain();
    const wetGain = context.createGain();
    const mixGain = context.createGain();
    const analyser = context.createAnalyser();
    const analysisMute = context.createGain();
    filter.type = "lowshelf";
    filter.frequency.value = 150;
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0.12;
    dryGain.gain.value = 1;
    wetGain.gain.value = 0;
    analysisMute.gain.value = 0;
    source.connect(filter);
    filter.connect(dryGain);
    dryGain.connect(mixGain);
    wetGain.connect(mixGain);
    mixGain.connect(gain);
    gain.connect(context.destination);
    mixGain.connect(analyser);
    analyser.connect(analysisMute);
    analysisMute.connect(context.destination);

    const graph = {
      context,
      filter,
      gain,
      dryGain,
      wetGain,
      pitchNode: null,
      analyser,
      samples: new Float32Array(analyser.fftSize),
      spectrum: new Float32Array(analyser.frequencyBinCount),
      differences: new Float32Array(Math.floor(context.sampleRate / 55) + 1),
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
    attachPitchShifter(media, graph);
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

function detectNote(graph) {
  graph.analyser.getFloatTimeDomainData(graph.samples);
  const samples = graph.samples;
  let energy = 0;
  for (let index = 0; index < samples.length; index += 1) {
    energy += samples[index] * samples[index];
  }
  const level = Math.sqrt(energy / samples.length);
  if (level < 0.012) {
    return null;
  }

  const minimumLag = Math.max(2, Math.floor(graph.context.sampleRate / 1000));
  const maximumLag = Math.min(
    Math.floor(graph.context.sampleRate / 55),
    Math.floor(samples.length / 2)
  );
  const windowLength = samples.length - maximumLag;
  let cumulativeDifference = 0;
  let bestLag = 0;
  let bestDifference = Infinity;

  for (let lag = minimumLag; lag <= maximumLag; lag += 1) {
    let difference = 0;
    for (let index = 0; index < windowLength; index += 2) {
      const delta = samples[index] - samples[index + lag];
      difference += delta * delta;
    }
    cumulativeDifference += difference;
    const normalized = difference * (lag - minimumLag + 1) / cumulativeDifference;
    graph.differences[lag] = normalized;
    if (normalized < bestDifference) {
      bestDifference = normalized;
      bestLag = lag;
    }
  }

  let selectedLag = 0;
  for (let lag = minimumLag; lag <= maximumLag; lag += 1) {
    if (graph.differences[lag] < 0.18) {
      selectedLag = lag;
      while (
        selectedLag < maximumLag
        && graph.differences[selectedLag + 1] < graph.differences[selectedLag]
      ) {
        selectedLag += 1;
      }
      break;
    }
  }
  if (selectedLag === 0) {
    if (bestDifference > 0.35) {
      return null;
    }
    selectedLag = bestLag;
  }

  const frequency = graph.context.sampleRate / selectedLag;
  const midi = Math.round(69 + 12 * Math.log2(frequency / 440));
  return {
    midi,
    note: `${NOTE_NAMES[(midi % 12 + 12) % 12]}${Math.floor(midi / 12) - 1}`,
    level
  };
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
    const detected = detectNote(graph);
    const chroma = readChroma(graph);
    if (chroma) {
      graph.history.push({ chroma, at: now });
      while (graph.history.length && now - graph.history[0].at > 30000) {
        graph.history.shift();
      }
    }
    if (!loudest || (detected && detected.level > loudest.level)) {
      loudest = {
        detected,
        graph,
        level: detected ? detected.level : 0
      };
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
    note: loudest && loudest.detected ? loudest.detected.note : null,
    key: loudest ? estimateKey(loudest.graph.history, now) : null
  });
}

chrome.storage.local.get(DEFAULTS).then((storedSettings) => {
  settings = {
    ...DEFAULTS,
    ...storedSettings,
    speed: Math.min(2.5, Math.max(0.25, Number(storedSettings.speed) || 1))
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
      settings[key] = key === "speed"
        ? Math.min(2.5, Math.max(0.25, Number(value) || 1))
        : value;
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

(() => {
  if (globalThis.__asherAudioKeyAnalysis) {
    return;
  }

  const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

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

  const VISUALIZER_BAR_COUNT = 20;
  const VISUALIZER_MIN_FREQ = 20;
  const VISUALIZER_MAX_FREQ = 20000;
  const ZERO_BARS = Array(VISUALIZER_BAR_COUNT).fill(0);

  function createVisualizerSampler(analyser, sampleRate) {
    const bins = new Uint8Array(analyser.frequencyBinCount);
    const maxFreq = Math.min(VISUALIZER_MAX_FREQ, sampleRate / 2);
    const nyquistRatio = analyser.fftSize / sampleRate;
    const dbRange = (
      Number.isFinite(analyser.maxDecibels)
      && Number.isFinite(analyser.minDecibels)
      && analyser.maxDecibels > analyser.minDecibels
    )
      ? (analyser.maxDecibels - analyser.minDecibels)
      : 67;
    const bandRanges = [];
    for (let i = 0; i < VISUALIZER_BAR_COUNT; i += 1) {
      const fLow = VISUALIZER_MIN_FREQ * ((maxFreq / VISUALIZER_MIN_FREQ) ** (i / VISUALIZER_BAR_COUNT));
      const fHigh = VISUALIZER_MIN_FREQ * ((maxFreq / VISUALIZER_MIN_FREQ) ** ((i + 1) / VISUALIZER_BAR_COUNT));
      const centerFreq = Math.sqrt(fLow * fHigh);
      bandRanges.push({
        start: fLow * nyquistRatio,
        end: fHigh * nyquistRatio,
        tiltOffset: (2.2 * Math.log2(centerFreq / 1000)) / dbRange
      });
    }
    const smoothed = new Float32Array(VISUALIZER_BAR_COUNT);
    const bars = Array(VISUALIZER_BAR_COUNT).fill(0);

    function sample(audible) {
      let hasEnergy = false;
      if (audible) {
        analyser.getByteFrequencyData(bins);
      }

      for (let i = 0; i < VISUALIZER_BAR_COUNT; i += 1) {
        let target = 0;
        if (audible) {
          const { start, end, tiltOffset } = bandRanges[i];
          const maxIndex = bins.length - 1;
          let raw = 0;
          if (end - start < 1) {
            const center = Math.min(maxIndex, Math.max(1, (start + end) * 0.5));
            const lowIdx = Math.max(1, Math.floor(center));
            const highIdx = Math.min(maxIndex, Math.max(1, lowIdx + 1));
            const frac = center - lowIdx;
            raw = (bins[lowIdx] * (1 - frac) + bins[highIdx] * frac) / 255;
          } else {
            const lo = Math.max(1, Math.floor(start));
            const hi = Math.min(maxIndex, Math.ceil(end));
            let sum = 0;
            let peak = 0;
            let count = 0;
            for (let bin = lo; bin <= hi; bin += 1) {
              const value = bins[bin];
              sum += value;
              if (value > peak) {
                peak = value;
              }
              count += 1;
            }
            const avg = count > 0 ? sum / count : 0;
            const avgWeight = i < 12 ? 0.68 : 0.75;
            const peakWeight = i < 12 ? 0.32 : 0.25;
            raw = (avgWeight * avg + peakWeight * peak) / 255;
          }
          target = raw > 0.008
            ? Math.min(1, (Math.max(0, raw + tiltOffset) ** 0.95) * 1.15)
            : 0;
        }

        const prev = smoothed[i];
        const factor = target >= prev ? 0.50 : 0.16;
        const next = prev + (target - prev) * factor;
        smoothed[i] = next < 0.004 ? 0 : next;
        if (smoothed[i] > 0) {
          hasEnergy = true;
        }
        bars[i] = Math.round(smoothed[i] * 1000) / 1000;
      }

      return { bars, hasEnergy };
    }

    return { sample };
  }

  globalThis.__asherAudioKeyAnalysis = {
    readChroma,
    estimateKey,
    createVisualizerSampler,
    VISUALIZER_BAR_COUNT,
    ZERO_BARS
  };
})();

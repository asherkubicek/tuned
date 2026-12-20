const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { join } = require("node:path");
const vm = require("node:vm");

const script = readFileSync(join(__dirname, "..", "page-speed-control.js"), "utf8");

function createHarness({ origin = "https://soundcloud.com", staleAudioParam = false } = {}) {
  const listeners = new Map();
  const posted = [];
  const window = {
    addEventListener(type, listener) {
      const entries = listeners.get(type) || [];
      entries.push(listener);
      listeners.set(type, entries);
    },
    postMessage(data) {
      posted.push(data);
      for (const listener of listeners.get("message") || []) {
        listener({ data, source: window, origin });
      }
    }
  };

  class FakeMedia {
    constructor() {
      this.playbackRate = 1;
      this.preservesPitch = false;
      this.handlers = new Map();
    }

    addEventListener(type, listener, options) {
      const entries = this.handlers.get(type) || [];
      entries.push({ listener, once: Boolean(options && options.once) });
      this.handlers.set(type, entries);
    }

    dispatchEvent(type) {
      const entries = this.handlers.get(type) || [];
      const remaining = [];
      for (const entry of entries) {
        entry.listener();
        if (!entry.once) {
          remaining.push(entry);
        }
      }
      this.handlers.set(type, remaining);
    }

    play() {
      return "playing";
    }
  }

  class FakeBufferSource {
    constructor(context) {
      this.context = context;
      this.handlers = new Map();
      this.scheduled = [];
      this.playbackRate = {
        value: 1,
        cancelAndHoldAtTime() {},
        cancelScheduledValues() {},
        setTargetAtTime(value) {
          this.lastTarget = value;
          if (!staleAudioParam) {
            this.value = value;
          }
        },
        setValueAtTime(value) {
          this.lastTarget = value;
          if (!staleAudioParam) {
            this.value = value;
          }
        }
      };
    }

    addEventListener(type, listener, options) {
      const entries = this.handlers.get(type) || [];
      entries.push({ listener, once: Boolean(options && options.once) });
      this.handlers.set(type, entries);
    }

    start() {
      return "started";
    }
  }

  class FakeAudioContext {
    constructor() {
      this.currentTime = 0;
      this.state = "running";
    }

    createBufferSource() {
      return new FakeBufferSource(this);
    }
  }

  const document = {
    querySelectorAll() {
      return [];
    }
  };
  const context = {
    AudioBufferSourceNode: FakeBufferSource,
    AudioContext: FakeAudioContext,
    HTMLMediaElement: FakeMedia,
    WeakRef,
    console,
    document,
    globalThis: null,
    location: { origin: "https://soundcloud.com" },
    window
  };
  context.globalThis = context;
  vm.runInNewContext(script, context);

  return {
    FakeAudioContext,
    FakeMedia,
    posted,
    sendSettings(settings) {
      window.postMessage({
        source: "__asherAudioPageSpeedBridge",
        type: "settings:update",
        ...settings
      });
    }
  };
}

test("applies speed and pitch settings to detached media when it starts", () => {
  const { FakeMedia, sendSettings } = createHarness();
  const media = new FakeMedia();

  assert.equal(media.play(), "playing");
  sendSettings({ speed: 1.75, preservePitch: true });

  assert.equal(media.playbackRate, 1.75);
  assert.equal(media.preservesPitch, true);
});

test("applies speed changes to active Web Audio buffer sources", () => {
  const { FakeAudioContext, sendSettings } = createHarness();
  sendSettings({ speed: 1.5, preservePitch: false });

  const source = new FakeAudioContext().createBufferSource();
  source.playbackRate.value = 1.25;
  assert.equal(source.start(), "started");
  assert.equal(source.playbackRate.value, 1.875);

  sendSettings({ speed: 2, preservePitch: false });
  assert.equal(source.playbackRate.value, 2.5);
});

test("ignores invalid speed updates", () => {
  const { FakeMedia, sendSettings } = createHarness();
  const media = new FakeMedia();
  media.play();
  sendSettings({ speed: 1.5, preservePitch: false });
  sendSettings({ speed: "invalid", preservePitch: true });

  assert.equal(media.playbackRate, 1.5);
  assert.equal(media.preservesPitch, false);
});

test("does not drift baseRate during rapid speed changes with stale AudioParam.value", () => {
  const { FakeAudioContext, sendSettings } = createHarness({ staleAudioParam: true });
  const source = new FakeAudioContext().createBufferSource();
  source.playbackRate.value = 1.25;
  source.start();

  for (const speed of [1.2, 1.5, 2, 1.1, 0.5, 0.25, 1]) {
    sendSettings({ speed, preservePitch: false });
  }

  assert.equal(source.playbackRate.lastTarget, 1.25);
});

test("re-tracks replayed detached media after ended", () => {
  const { FakeMedia, sendSettings } = createHarness();
  const media = new FakeMedia();
  media.play();
  media.dispatchEvent("ended");
  media.play();
  sendSettings({ speed: 1.8, preservePitch: true });

  assert.equal(media.playbackRate, 1.8);
  assert.equal(media.preservesPitch, true);
});

test("accepts same-window messages in opaque origin fallback frames", () => {
  const { FakeMedia, sendSettings } = createHarness({ origin: "null" });
  const media = new FakeMedia();
  media.play();
  sendSettings({ speed: 1.4, preservePitch: true });

  assert.equal(media.playbackRate, 1.4);
  assert.equal(media.preservesPitch, true);
});

test("visualizer sampler outputs 20 left-to-right EQ bars and rejects DC", () => {
  const keyScript = readFileSync(join(__dirname, "..", "key-analysis.js"), "utf8");
  const ctx = { globalThis: null };
  ctx.globalThis = ctx;
  vm.runInNewContext(keyScript, ctx);
  const { createVisualizerSampler, VISUALIZER_BAR_COUNT } = ctx.__asherAudioKeyAnalysis;

  assert.equal(VISUALIZER_BAR_COUNT, 20);

  const fftSize = 4096;
  const binCount = fftSize / 2;
  let activeBin = -1;
  let activeValue = 0;
  const analyser = {
    fftSize,
    frequencyBinCount: binCount,
    minDecibels: -85,
    maxDecibels: -18,
    getByteFrequencyData(target) {
      target.fill(0);
      if (activeBin >= 0) {
        target[activeBin] = activeValue;
      }
    }
  };

  const sumRange = (bars, start, end) => {
    let total = 0;
    for (let i = start; i <= end; i += 1) {
      total += bars[i];
    }
    return total;
  };
  const assertInRange = (bars) => {
    assert.equal(bars.length, VISUALIZER_BAR_COUNT);
    for (const value of bars) {
      assert.ok(Number.isFinite(value) && value >= 0 && value <= 1, `bar out of range: ${value}`);
    }
  };

  // DC offset (bin 0 only) must produce zero energy across all bands.
  const dcSampler = createVisualizerSampler(analyser, 48000);
  activeBin = 0;
  activeValue = 255;
  const dcFrame = dcSampler.sample(true);
  assertInRange(dcFrame.bars);
  assert.equal(dcFrame.hasEnergy, false);
  assert.ok(dcFrame.bars.every((value) => value === 0));

  // Low-frequency bin (bin 4 ≈ 47 Hz at 48 kHz / 4096) drives left bands >> right bands.
  const lowSampler = createVisualizerSampler(analyser, 48000);
  activeBin = 4;
  activeValue = 240;
  let lowFrame;
  for (let i = 0; i < 4; i += 1) {
    lowFrame = lowSampler.sample(true);
  }
  assertInRange(lowFrame.bars);
  assert.equal(lowFrame.hasEnergy, true);
  assert.ok(
    sumRange(lowFrame.bars, 0, 3) > sumRange(lowFrame.bars, 16, 19) + 0.1,
    `expected left bands to dominate for low freq, got ${JSON.stringify(lowFrame.bars)}`
  );
  assert.equal(sumRange(lowFrame.bars, 16, 19), 0);

  // High-frequency bin (bin 1024 ≈ 12 kHz at 48 kHz / 4096) drives right bands >> left bands.
  const highSampler = createVisualizerSampler(analyser, 48000);
  activeBin = 1024;
  activeValue = 240;
  let highFrame;
  for (let i = 0; i < 4; i += 1) {
    highFrame = highSampler.sample(true);
  }
  assertInRange(highFrame.bars);
  assert.equal(highFrame.hasEnergy, true);
  assert.ok(
    sumRange(highFrame.bars, 16, 19) > sumRange(highFrame.bars, 0, 3) + 0.1,
    `expected right bands to dominate for high freq, got ${JSON.stringify(highFrame.bars)}`
  );
  assert.equal(sumRange(highFrame.bars, 0, 3), 0);
});

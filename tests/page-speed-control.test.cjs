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

test("visualizer sampler outputs 21 symmetric normalized bars", () => {
  const keyScript = readFileSync(join(__dirname, "..", "key-analysis.js"), "utf8");
  const ctx = { globalThis: null };
  ctx.globalThis = ctx;
  vm.runInNewContext(keyScript, ctx);
  const { createVisualizerSampler, VISUALIZER_BAR_COUNT } = ctx.__asherAudioKeyAnalysis;

  const fftSize = 2048;
  const binCount = fftSize / 2;
  const analyser = {
    fftSize,
    frequencyBinCount: binCount,
    getByteFrequencyData(target) {
      target.fill(0);
      target[3] = 240; // ~70 Hz bass energy
    }
  };

  const sampler = createVisualizerSampler(analyser, 48000);
  const frame = sampler.sample(true);
  assert.equal(frame.bars.length, VISUALIZER_BAR_COUNT);
  assert.equal(frame.hasEnergy, true);
  assert.ok(frame.bars[10] > 0.2, "center bass bar should react");
  assert.equal(frame.bars[0], frame.bars[20]);
  assert.equal(frame.bars[5], frame.bars[15]);
});

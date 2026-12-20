const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { join } = require("node:path");
const vm = require("node:vm");

const script = readFileSync(join(__dirname, "..", "page-speed-control.js"), "utf8");

function createHarness() {
  const listeners = new Map();
  const window = {
    addEventListener(type, listener) {
      const entries = listeners.get(type) || [];
      entries.push(listener);
      listeners.set(type, entries);
    },
    postMessage(data) {
      for (const listener of listeners.get("message") || []) {
        listener({ data, source: window, origin: "https://soundcloud.com" });
      }
    }
  };

  class FakeMedia {
    constructor() {
      this.playbackRate = 1;
      this.preservesPitch = false;
      this.handlers = new Map();
    }

    addEventListener(type, listener) {
      const entries = this.handlers.get(type) || [];
      entries.push(listener);
      this.handlers.set(type, entries);
    }

    play() {
      return "playing";
    }
  }

  class FakeBufferSource {
    constructor(context) {
      this.context = context;
      this.handlers = new Map();
      this.playbackRate = {
        value: 1,
        setValueAtTime(value) {
          this.value = value;
        }
      };
    }

    addEventListener(type, listener) {
      const entries = this.handlers.get(type) || [];
      entries.push(listener);
      this.handlers.set(type, entries);
    }

    start() {
      return "started";
    }
  }

  class FakeAudioContext {
    constructor() {
      this.currentTime = 0;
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

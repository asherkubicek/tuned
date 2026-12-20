(() => {
  const bridgeKey = "__asherAudioPageSpeedBridgeInstalled";
  const messageSource = "__asherAudioPageSpeedBridge";

  function requestSettings() {
    window.postMessage({
      source: messageSource,
      type: "settings:request"
    }, "*");
  }

  if (globalThis[bridgeKey]) {
    requestSettings();
    return;
  }
  globalThis[bridgeKey] = true;

  let settings = { speed: 1, preservePitch: false };
  const watchedMedia = new WeakSet();
  const mediaRefs = new Set();
  const sourceStates = new WeakMap();
  const sourceRefs = new Set();

  function normalizeSpeed(value) {
    const speed = Number(value);
    if (!Number.isFinite(speed)) {
      return null;
    }
    return Math.min(16, Math.max(0.0625, speed));
  }

  function applyMediaSettings(media) {
    try {
      if (Math.abs(media.playbackRate - settings.speed) > 0.001) {
        media.playbackRate = settings.speed;
      }
    } catch (error) {
      console.error("Could not set page media playback speed:", error);
    }
    if ("preservesPitch" in media) {
      try {
        media.preservesPitch = settings.preservePitch;
      } catch (error) {
        console.error("Could not set page media pitch preservation:", error);
      }
    }
  }

  function trackMedia(media) {
    if (!watchedMedia.has(media)) {
      watchedMedia.add(media);
      const ref = new WeakRef(media);
      mediaRefs.add(ref);
      media.addEventListener("ratechange", () => {
        if (Math.abs(media.playbackRate - settings.speed) > 0.001) {
          applyMediaSettings(media);
        }
      });
      media.addEventListener("ended", () => mediaRefs.delete(ref), { once: true });
    }
    applyMediaSettings(media);
  }

  function applyBufferSourceRate(source, state, speed) {
    const rate = state.baseRate * speed;
    if (!Number.isFinite(rate) || rate < 0) {
      return;
    }
    try {
      source.playbackRate.setValueAtTime(rate, source.context.currentTime);
      state.appliedSpeed = speed;
    } catch (error) {
      console.error("Could not set Web Audio playback speed:", error);
    }
  }

  function trackBufferSource(source) {
    if (sourceStates.has(source)) {
      return;
    }
    sourceStates.set(source, { started: false, appliedSpeed: 1, baseRate: 1 });
  }

  function applySettings(nextSettings) {
    const speed = normalizeSpeed(nextSettings.speed);
    if (speed === null) {
      return;
    }
    settings = {
      speed,
      preservePitch: Boolean(nextSettings.preservePitch)
    };

    for (const ref of mediaRefs) {
      const media = ref.deref();
      if (!media) {
        mediaRefs.delete(ref);
        continue;
      }
      applyMediaSettings(media);
    }

    for (const ref of sourceRefs) {
      const source = ref.deref();
      if (!source) {
        sourceRefs.delete(ref);
        continue;
      }
      const state = sourceStates.get(source);
      if (!state || !state.started) {
        continue;
      }
      const currentRate = Number(source.playbackRate.value);
      if (Number.isFinite(currentRate) && state.appliedSpeed > 0) {
        state.baseRate = currentRate / state.appliedSpeed;
      }
      applyBufferSourceRate(source, state, speed);
    }
  }

  function installMediaHooks() {
    if (!globalThis.HTMLMediaElement) {
      return;
    }

    const prototype = HTMLMediaElement.prototype;
    const nativePlay = prototype.play;
    if (typeof nativePlay === "function") {
      prototype.play = function (...args) {
        trackMedia(this);
        return Reflect.apply(nativePlay, this, args);
      };
    }
  }

  function installWebAudioHooks() {
    if (!globalThis.AudioContext || !globalThis.AudioBufferSourceNode) {
      return;
    }

    const contextPrototype = AudioContext.prototype;
    const nativeCreateBufferSource = contextPrototype.createBufferSource;
    if (typeof nativeCreateBufferSource === "function") {
      contextPrototype.createBufferSource = function (...args) {
        const source = Reflect.apply(nativeCreateBufferSource, this, args);
        trackBufferSource(source);
        return source;
      };
    }

    const sourcePrototype = AudioBufferSourceNode.prototype;
    const nativeStart = sourcePrototype.start;
    if (typeof nativeStart === "function") {
      sourcePrototype.start = function (...args) {
        const state = sourceStates.get(this);
        if (state && !state.started) {
          const currentRate = Number(this.playbackRate.value);
          state.baseRate = Number.isFinite(currentRate) ? currentRate : 1;
          state.started = true;
          const ref = new WeakRef(this);
          sourceRefs.add(ref);
          this.addEventListener("ended", () => sourceRefs.delete(ref), { once: true });
          applyBufferSourceRate(this, state, settings.speed);
        }
        return Reflect.apply(nativeStart, this, args);
      };
    }
  }

  function scanMedia(root) {
    if (root instanceof HTMLMediaElement) {
      trackMedia(root);
    }
    if (!root.querySelectorAll) {
      return;
    }
    root.querySelectorAll("audio, video").forEach(trackMedia);
    root.querySelectorAll("*").forEach((element) => {
      if (element.shadowRoot) {
        scanMedia(element.shadowRoot);
      }
    });
  }

  installMediaHooks();
  installWebAudioHooks();
  if (globalThis.document) {
    scanMedia(document);
  }
  window.addEventListener("message", (event) => {
    const message = event.data;
    if (
      event.source !== window
      || event.origin !== location.origin
      || !message
      || message.source !== messageSource
      || message.type !== "settings:update"
    ) {
      return;
    }
    applySettings(message);
  });
  requestSettings();
})();

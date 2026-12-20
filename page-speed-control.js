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
  let bridgeAcked = false;
  const watchedMedia = new WeakSet();
  const mediaToRef = new WeakMap();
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
    if ("preservesPitch" in media && media.preservesPitch !== settings.preservePitch) {
      try {
        media.preservesPitch = settings.preservePitch;
      } catch (error) {
        console.error("Could not set page media pitch preservation:", error);
      }
    }
  }

  function registerMediaRef(media) {
    let ref = mediaToRef.get(media);
    if (!ref) {
      ref = new WeakRef(media);
      mediaToRef.set(media, ref);
    }
    if (!mediaRefs.has(ref)) {
      mediaRefs.add(ref);
      media.addEventListener("ended", () => mediaRefs.delete(ref), { once: true });
    }
  }

  function trackMedia(media) {
    if (!watchedMedia.has(media)) {
      watchedMedia.add(media);
      media.addEventListener("ratechange", () => {
        if (Math.abs(media.playbackRate - settings.speed) > 0.001) {
          applyMediaSettings(media);
        }
      });
    }
    registerMediaRef(media);
    applyMediaSettings(media);
  }

  function applyBufferSourceRate(source, state, speed) {
    if (source.context && source.context.state === "closed") {
      return;
    }
    const rate = state.baseRate * speed;
    if (!Number.isFinite(rate) || rate < 0) {
      return;
    }
    if (
      state.appliedSpeed === speed
      && state.appliedRate !== undefined
      && Math.abs(rate - state.appliedRate) < 1e-4
    ) {
      return;
    }
    try {
      const param = source.playbackRate;
      const now = source.context.currentTime;
      if (typeof param.cancelAndHoldAtTime === "function") {
        param.cancelAndHoldAtTime(now);
      } else if (typeof param.cancelScheduledValues === "function") {
        param.cancelScheduledValues(now);
      }
      if (typeof param.setTargetAtTime === "function") {
        param.setTargetAtTime(rate, now, 0.008);
      } else {
        param.setValueAtTime(rate, now);
      }
      state.appliedSpeed = speed;
      state.appliedRate = rate;
    } catch (error) {
      console.error("Could not set Web Audio playback speed:", error);
    }
  }

  function trackBufferSource(source) {
    if (sourceStates.has(source)) {
      return;
    }
    sourceStates.set(source, {
      started: false,
      appliedSpeed: 1,
      appliedRate: undefined,
      baseRate: 1
    });
  }

  function applySettings(nextSettings) {
    const speed = normalizeSpeed(nextSettings.speed);
    if (speed === null) {
      return;
    }
    const preservePitch = Boolean(nextSettings.preservePitch);
    if (speed === settings.speed && preservePitch === settings.preservePitch) {
      return;
    }
    settings = { speed, preservePitch };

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
      if (source.context && source.context.state === "closed") {
        sourceRefs.delete(ref);
        continue;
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
        let addedRef;
        if (state && !state.started) {
          const currentRate = Number(this.playbackRate.value);
          state.baseRate = Number.isFinite(currentRate) ? currentRate : 1;
          state.started = true;
          addedRef = new WeakRef(this);
          sourceRefs.add(addedRef);
          this.addEventListener("ended", () => sourceRefs.delete(addedRef), { once: true });
          applyBufferSourceRate(this, state, settings.speed);
        }
        try {
          return Reflect.apply(nativeStart, this, args);
        } catch (error) {
          if (state && addedRef) {
            state.started = false;
            sourceRefs.delete(addedRef);
          }
          throw error;
        }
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
      || !message
      || message.source !== messageSource
      || message.type !== "settings:update"
    ) {
      return;
    }
    if (!bridgeAcked) {
      bridgeAcked = true;
      window.postMessage({ source: messageSource, type: "bridge:ready" }, "*");
    }
    applySettings(message);
  });
  requestSettings();
})();

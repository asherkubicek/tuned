# Asher Audio

Asher Audio is a no-build Manifest V3 Chrome extension that adjusts and
analyzes audio playback in the active tab. Requires Chrome 116+ for offscreen
`tabCapture` stream consumption.

## Architecture

- `background.js` (MV3 service worker) manages the single `offscreen.html`
  document (`reasons: ["USER_MEDIA"]`), starts/stops `tabCapture` via
  `chrome.tabCapture.getMediaStreamId`, aggregates key-analysis updates from
  content scripts and offscreen capture (using synthetic `frameId = -1` for
  offscreen, expiring entries after 1500 ms), coalesces `bass`/`volume` storage
  updates to offscreen, and notifies tab frames via
  `globalThis.__asherAudioSetTabCaptureActive`.
- `offscreen.html` / `offscreen.js` consume the captured tab stream through
  `lowshelf` (120 Hz) → `GainNode` → speakers, plus muted `AnalyserNode`
  branches for key analysis (`fftSize = 4096`, `smoothingTimeConstant = 0.12`,
  post-gain) and the live popup visualizer (`fftSize = 2048`,
  `smoothingTimeConstant = 0.62`, streamed over `chrome.runtime` port
  `"visualizer"` only while subscribed). Only `bass` and `volume` apply here; a
  `settingsVersion` guard prevents startup races from overwriting newer updates.
- `key-analysis.js` is shared by `offscreen.html` and `content.js`. It extracts
  12-bin chroma from FFT peaks (70–1800 Hz, ≥ −55 dB, top 8 peaks), scores all
  24 major/minor keys via Krumhansl-Schmuckler Pearson correlation over a
  30-second rolling window, and exposes `createVisualizerSampler` (11
  log-spaced bands, 50 Hz–14 kHz, mirrored across 21 bars).
- `content.js` runs in all matching frames (`document_idle`,
  `match_origin_as_fallback: true`). It tracks `<audio>`/`<video>` elements via
  `WeakRef`s (avoiding full DOM rescans on setting updates), applies
  `playbackRate` (0.0625–16) and `preservesPitch`, builds per-element Web Audio
  graphs (pre-gain analysis + fallback visualizer port) when allowed by CORS,
  falls back to native `media.volume` (`[0, 1]`) otherwise, and disables its
  own bass/gain processing while tab capture is active. It accepts fast-path
  direct `settings:update` messages from `popup.js` and bridges
  `speed`/`preservePitch` to `page-speed-control.js` (deferring media-element
  `ratechange` enforcement once the main-world bridge acknowledges readiness to
  avoid cross-world ping-pong).
- `page-speed-control.js` runs in the `MAIN` world at `document_start`
  (`all_frames: true`, `match_origin_as_fallback: true`). It patches
  `HTMLMediaElement.prototype.play`, `AudioContext.prototype.createBufferSource`,
  and `AudioBufferSourceNode.prototype.start` to control detached media
  elements and Web Audio buffer sources. `baseRate` is captured once at
  `start()` (never recomputed from stale `playbackRate.value`), and updates
  cancel prior automation before `setTargetAtTime`. Buffer sources shift pitch
  when speed changes because Web Audio has no `preservesPitch`.
- `popup.html` / `popup.css` / `popup.js` send direct live `settings:update`
  messages for instant response while debouncing `chrome.storage.local` writes
  (flushing immediately on release, blur, commit, reset, and `pagehide`),
  connect directly to the `"visualizer"` port (offscreen primary, content
  fallback), inject `key-analysis.js`, `content.js`, and `page-speed-control.js`
  into the active tab's frames on open, and start or manage tab capture.

## Popup controls

- **Header:** Bouncing `♫` link and `ASHER AUDIO` brand words (smaller bounce
  under `prefers-reduced-motion`), decorative 21-bar CSS waveform graphic below
  the brand title reflecting `idle` / `listening` / `active` state (animations
  disabled under `prefers-reduced-motion`), and the key-analysis panel with
  detected key and **Listen to tab** / **Stop listening** toggle.
- **Speed slider:** 0.25x–2.5x, default 1x; editable value supports 0.0625x–16x.
- **Preserve pitch:** checkbox, off by default; controls `media.preservesPitch`
  on media elements only.
- **Bass slider:** −15 to +15 dB, default 0 dB (120 Hz low-shelf); editable
  value supports −40 to +40 dB and applies while typing.
- **Volume slider:** 0%–300%, default 100%; editable value supports 0%–1000%
  and applies while typing.
- **Sliders & footer:** Sliders snap to defaults when dragged across the center
  and reset on double-click; **Reset** restores audio defaults. Theme
  (dark/light), accent preset (blue default, red, orange, yellow, green, cyan,
  purple, monochrome), and popup scale (90%–130% in 10% steps) persist across
  tabs.

## Known constraints

- Chromium always shows a tab-sharing indicator during `chrome.tabCapture`; it
  cannot be hidden by an extension.
- `page-speed-control.js` does not patch `new AudioBufferSourceNode(...)`,
  `BaseAudioContext.prototype.createBufferSource`, `OfflineAudioContext`, or
  other Web Audio nodes (`AudioWorkletNode`, `OscillatorNode`, etc.).
- DRM-protected media and browser-internal pages remain unavailable.
- Invalid `volume` values in `normalizeSettings` coerce to `0`, whereas invalid
  `speed`/`bass` coerce to defaults (`1`/`0`).

## Validation

Run automated checks:

```sh
node --test tests/page-speed-control.test.cjs
node --check background.js
node --check offscreen.js
node --check key-analysis.js
node --check content.js
node --check page-speed-control.js
node --check popup.js
git diff --check
```

Manual checks: load the repo folder unpacked from `chrome://extensions` in
Chrome 116+, then verify popup layout (dark/light themes, accents, 90%–130%
scale, waveform states), tab capture and key analysis (including SoundCloud
pages without exposed media elements), audio return to speakers, capture
stop/move, and native speed controls on embedded frames, open shadow roots, and
dynamically added media.

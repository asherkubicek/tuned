# Asher Audio

Asher Audio is a no-build Manifest V3 Chrome extension that adjusts and
analyzes audio playback in the active tab. Requires Chrome 116+ for offscreen
`tabCapture` stream consumption.

## Architecture

- `background.js` (MV3 service worker) manages the single `offscreen.html`
  document (`reasons: ["USER_MEDIA"]`), starts/stops `tabCapture` via
  `chrome.tabCapture.getMediaStreamId`, aggregates key-analysis updates from
  content scripts and offscreen capture (using synthetic `frameId = -1` for
  offscreen, expiring entries after 1500 ms), coalesces `bass`/`volume`/
  `eqBands` storage updates to offscreen, notifies tab frames via
  `globalThis.__asherAudioSetTabCaptureActive`, and composites a small red dot
  onto the toolbar icon via `OffscreenCanvas` whenever any audio setting
  differs from defaults (clearing it when all audio defaults are restored).
- `offscreen.html` / `offscreen.js` consume the captured tab stream through
  `lowshelf` (120 Hz) → 10-band graphic EQ (`31.25 Hz` lowshelf, 8 peaking
  `Q = 1.4`, `16 kHz` highshelf, `[-12, 12]` dB) → `GainNode` → speakers, plus
  muted `AnalyserNode` branches for key analysis (`fftSize = 4096`,
  `smoothingTimeConstant = 0.12`, post-gain) and the live popup EQ viewer
  (`fftSize = 4096`, `smoothingTimeConstant = 0.66`, streamed over
  `chrome.runtime` port `"visualizer"` only while subscribed). A
  `settingsVersion` guard prevents startup races from overwriting newer updates.
- `key-analysis.js` is shared by `offscreen.html` and `content.js`. It extracts
  12-bin chroma from FFT peaks (70–1800 Hz, ≥ −55 dB, top 8 peaks), scores all
  24 major/minor keys via Krumhansl-Schmuckler Pearson correlation over a
  30-second rolling window, and exposes `createVisualizerSampler` (20
  log-spaced left-to-right EQ bands, 20 Hz–20 kHz, DC bin excluded, +2.2 dB/oct
  tilt, attack `0.40` / decay `0.15`).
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
  under `prefers-reduced-motion`), clickable live 20-band segmented EQ spectrum
  viewer (20 Hz–20 kHz, smoothed via `requestAnimationFrame`, same panel shade
  as the key box) that opens `#eq-view`, and the key-analysis panel with
  detected key and **Listen to tab** / **Stop listening** toggle.
- **10-band EQ screen (`#eq-view`, `430px` wide):** Back button, preset badge,
  Reset to Flat, 10 vertical sliders (`31 Hz`–`16 kHz`, `−12` to `+12 dB`,
  bipolar fill, double-click reset), and 10 presets (**Flat** first, V-Shape,
  Bass Boost, Vocal, Rock, Hip-Hop, Pop, Electronic, **Custom 1**, **Custom 2**
  saved in `customEqSlots`).
- **Speed slider:** 25%–250%, default 100% (stored internally as multiplier
  `0.0625`–`16`, default `1`); editable value supports 6.25%–1600%.
- **Preserve pitch:** checkbox, off by default; controls `media.preservesPitch`
  on media elements only.
- **Volume slider:** 0%–300%, default 100%; editable value supports 0%–1000%
  and applies while typing.
- **Bass slider:** −15 to +15 dB, default 0 dB (120 Hz low-shelf); editable
  value supports −40 to +40 dB and applies while typing. When non-zero, a
  notice banner (`#eq-bass-note`) appears on the EQ screen.
- **Sliders & footer:** Sliders snap to defaults when dragged across the center
  and reset on double-click; **Reset** restores all audio defaults including
  EQ. The bottom-left gear icon toggles a single unified settings popover
  containing **Color** (8 accent swatches), **Size** (75%–150% in 5% steps),
  and **Theme** (Dark/Light segmented toggle); all persist across tabs.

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
Chrome 116+, then verify popup layout (dark/light themes, accents, 75%–150%
scale, waveform states), tab capture and key analysis (including SoundCloud
pages without exposed media elements), audio return to speakers, capture
stop/move, and native speed controls on embedded frames, open shadow roots, and
dynamically added media.

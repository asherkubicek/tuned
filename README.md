# Asher Audio

A no-build Manifest V3 Chrome extension for adjusting and analyzing audio from
the active browser tab. Requires Chrome 116 or newer (or a compatible
Chromium-based browser such as Brave).

## Features and controls

| Control | Slider range | Editable range | Default | Notes |
| --- | --- | --- | --- | --- |
| **Speed** | 0.25x–2.5x | 0.0625x–16x | 1x | Applies to accessible media elements and hooked Web Audio buffer sources |
| **Preserve pitch** | Toggle | — | Off | Controls `media.preservesPitch` on `<audio>`/`<video>` elements |
| **Bass** | −15 to +15 dB | −40 to +40 dB | 0 dB | Low-shelf filter at 120 Hz |
| **Volume** | 0%–300% | 0%–1000% | 100% | Values above 100% require tab capture or an accessible Web Audio path |

- **Snapping and resets:** Each slider places its default at the center and
  catches there when dragged across it. Scroll or use arrow keys on a slider
  for fine steps, double-click a slider to restore its default, or press
  **Reset** to restore all audio settings. Bass and volume edits apply as you
  type.
- **Header and key analysis:** Below the bouncing **ASHER AUDIO** brand title
  sits a decorative accent-tinted waveform indicator that reflects whether
  analysis is idle, listening, or actively analyzing audio (static under
  `prefers-reduced-motion`). The panel on the right displays the detected
  musical key (major/minor) and the **Listen to tab** / **Stop listening**
  toggle. Hover the note icon or either word in the brand name to play its
  bounce animation.
- **Appearance:** Theme (dark/light), accent color (blue default, red, orange,
  yellow, green, cyan, purple, and monochrome), and popup size (90%–130% in 10%
  steps) persist across tabs in `chrome.storage.local`.

## How it works

- **Tab-wide capture (`background.js`, `offscreen.html`, `offscreen.js`):**
  Opening the popup captures the active tab's rendered audio through
  `chrome.tabCapture` and routes it through an offscreen Web Audio graph
  (`lowshelf` at 120 Hz → `GainNode` → speakers, plus a muted `AnalyserNode`
  branch). Capture continues after the popup closes; click **Stop listening**
  to end it, or open the popup on another tab to move capture there. While tab
  capture is active, `content.js` neutralizes its per-element bass/gain graph
  and restores fallback native volume so audio is not processed twice.
- **Key detection (`key-analysis.js`):**
  Both `offscreen.js` and `content.js` share `key-analysis.js`, which extracts
  normalized 12-bin chroma from FFT peaks between 70 Hz and 1800 Hz and scores
  all 24 major/minor keys using Krumhansl-Schmuckler profiles over a 30-second
  rolling window. Tab capture shows **Listening…** until audio crosses the
  audibility threshold, then **Analyzing…** until enough samples accumulate.
  Note that `offscreen.js` analyzes audio post-gain while `content.js`
  analyzes pre-gain.
- **Media-element controls (`content.js`):**
  Runs in all matching frames (`run_at: "document_idle"`), discovers dynamic
  `<audio>`/`<video>` elements including inside open shadow roots, enforces
  playback speed and `preservesPitch`, and provides per-element Web Audio
  processing (or native `media.volume` fallback up to 100% when CORS restricts
  Web Audio access).
- **Main-world speed bridge (`page-speed-control.js`):**
  Injected into the page's `MAIN` world at `document_start` (and injected into
  already-open tabs when opening the popup). It patches
  `HTMLMediaElement.prototype.play`, `AudioContext.prototype.createBufferSource`,
  and `AudioBufferSourceNode.prototype.start` to reach detached media elements
  and Web Audio buffer sources on sites such as SoundCloud where regular DOM
  media discovery may miss playback. `content.js` syncs `speed` and
  `preservePitch` to it via `window.postMessage`.

## Load unpacked

1. Use Chrome 116 or newer and open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this repository folder (containing
   `manifest.json`).
4. Accept the permission prompts. The extension requests `<all_urls>` for
   media-element speed controls; if those only work on certain sites, set
   **Site access** to **On all sites** in the extension details and reload the
   affected tabs.
5. Start audio playback in a tab and open the extension popup to start
   listening and adjusting controls.

After editing files, click **Reload** on the extension card in
`chrome://extensions` and refresh open tabs you want to test.

## Limitations

- **Tab-sharing indicator:** Chromium always displays a browser-level tab
  sharing/capture indicator while `chrome.tabCapture` is active. Extensions
  cannot hide, restyle, or suppress it—it is an intentional browser security
  feature.
- **Playback speed coverage:**
  - `AudioBufferSourceNode` does not support `preservesPitch`, so speed changes
    on Web Audio buffer sources also shift pitch.
  - The main-world hook only patches `AudioContext.prototype.createBufferSource`
    (not `new AudioBufferSourceNode(context)`, `BaseAudioContext`,
    `OfflineAudioContext`, `AudioWorkletNode`, `OscillatorNode`, or
    `MediaStreamAudioSourceNode`).
  - Detached media elements are only tracked if `.play()` runs after the
    `document_start` hook is installed.
  - Chrome has no generic tab-wide playback-rate API, so some site-specific or
    DRM-protected playback may remain uncontrollable.
- **Restricted pages:** Extensions cannot run on browser-internal pages (such
  as `chrome://` or the Chrome Web Store). Tab capture processes only the tab
  selected by opening the popup, not system audio or multiple tabs at once.
- **Permissions:** `manifest.json` declares `storage`, `activeTab`,
  `scripting`, `tabCapture`, `offscreen`, and `<all_urls>` host access.

## Project structure

- `manifest.json` — MV3 manifest, permissions, and content-script entries
- `popup.html`, `popup.css`, `popup.js` — popup UI, header waveform, controls,
  themes, accents, scaling, and serialized settings writes
- `background.js` — service worker coordinating offscreen capture, analysis
  aggregation, storage updates, and frame capture-mode state
- `offscreen.html`, `offscreen.js` — offscreen tab-capture audio graph and
  analysis loop
- `key-analysis.js` — shared chroma extraction and Krumhansl-Schmuckler key
  estimator
- `content.js` — frame-level media discovery, per-element audio graph,
  fallback controls, and main-world settings bridge
- `page-speed-control.js` — `MAIN`-world hook for detached media elements and
  `AudioBufferSourceNode` playback rate
- `tests/page-speed-control.test.cjs` — Node unit tests for the speed hook
- `icons/` — extension icons

## Development checks

No build step is required. Before committing changes:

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

Then reload the unpacked extension and manually verify popup layout (dark and
light modes, accents, 90%–130% scaling), tab capture and key detection
(including SoundCloud or other sites without standard DOM media elements),
capture stop/move behavior, and playback speed on embedded frames, open shadow
roots, and dynamically added media.

## License

See [LICENSE](LICENSE).

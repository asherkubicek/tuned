# Asher Audio

Asher Audio is a no-build Manifest V3 Chrome extension that adjusts audio and
video playback in web pages.

## Architecture

- `content.js` runs in every matching frame and attaches to existing or
  dynamically added audio and video elements.
- Each media element uses a Web Audio graph with a low-shelf BiquadFilter at
  120 Hz and a GainNode.
- `background.js` combines key-analysis updates from frames for the popup.
- Popup and content-script settings are stored with `chrome.storage.local`.

## Popup controls

- Speed slider: 0.25x–2.5x, default 1x. The editable value supports
  0.0625x–16x.
- Preserve-pitch checkbox: off by default; controls `media.preservesPitch`.
- Bass slider: −15 to +15 dB, default 0 dB. The editable value supports
  −40 to +40 dB.
- Volume slider: 0%–300%, default 100%. The editable value supports 0%–1000%.
- Sliders snap to their defaults when dragged across them. Reset restores
  defaults, and the theme toggle switches between dark and light appearance.
- The popup displays the detected key.

## Validation

Load the repository folder as an unpacked extension from `chrome://extensions`.
Check playback controls on a page with media, including media in embedded
frames and elements added dynamically.

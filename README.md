# Asher Audio

Asher Audio is a simple Chrome extension that lets you adjust and analyze
audio in your current tab. It works in Chrome 116 or newer (and other
Chromium browsers like Brave).

## What it does

| Control | Slider range | Typed range | Default |
| --- | --- | --- | --- |
| **Speed** | 0.25x to 2.5x | 0.0625x to 16x | 1x |
| **Preserve pitch** | On / Off | — | Off |
| **Bass** | −15 to +15 dB | −40 to +40 dB | 0 dB |
| **Volume** | 0% to 300% | 0% to 1000% | 100% |

- **Easy sliders:** Every slider snaps to its default in the middle. You can
  also scroll, use the arrow keys, double-click a slider to reset it, or click
  **Reset** to put all audio settings back to normal. Bass and volume changes
  apply as you type.
- **Live visualizer and key finder:** The top bar shows a live 21-bar sound
  visualizer that moves with the audio playing while the popup is open. Next to
  it, you'll see the detected musical key and the **Listen to tab** /
  **Stop listening** button.
- **Custom look:** Switch between dark and light mode, pick from 8 accent
  colors (blue, red, orange, yellow, green, cyan, purple, or monochrome), and
  resize the popup from 90% to 130%. Your look preferences are saved across
  tabs.

## How to install it

1. Open `chrome://extensions` in Chrome 116 or newer (or Brave).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose this repo's folder (the one with
   `manifest.json`).
4. Play audio in a tab and click the Asher Audio icon to start.

If speed controls only work on some websites, open the extension's details,
set **Site access** to **On all sites**, and reload your tabs. After changing
any files, click **Reload** on the extension card and refresh the page you're
testing.

## Good to know

- **Tab sharing bar:** Chrome always shows a small "sharing this tab" notice
  when tab audio is captured. Extensions cannot hide this because it is a
  built-in browser privacy feature.
- **Pitch and speed:** **Preserve pitch** works on normal `<audio>` and
  `<video>` players. Some sites (like SoundCloud) use Web Audio buffer sources,
  where changing speed also changes pitch.
- **Restricted pages:** The extension cannot run on browser pages like
  `chrome://`, the Chrome Web Store, or some DRM-protected streams. It only
  captures the tab you open the popup on.

## Files

- `manifest.json` — extension setup and permissions
- `popup.html`, `popup.css`, `popup.js` — the popup menu, themes, and controls
- `background.js` — manages tab capture and shares key results
- `offscreen.html`, `offscreen.js` — processes tab audio and sends live bars
  to the popup
- `key-analysis.js` — detects the musical key and shapes the visualizer bars
- `content.js` — adjusts audio and video elements on web pages
- `page-speed-control.js` — helps control speed on sites that hide their audio
  elements or use Web Audio
- `tests/page-speed-control.test.cjs` — basic automated checks

## Quick checks

There is no build step. To run the tests and syntax checks:

```sh
node --test tests/page-speed-control.test.cjs
node --check background.js offscreen.js key-analysis.js content.js page-speed-control.js popup.js
```

## License

See [LICENSE](LICENSE).

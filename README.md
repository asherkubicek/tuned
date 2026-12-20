![Asher Audio Banner](docs/banner.png)

Asher Audio is a simple Chrome extension that lets you adjust and analyze
audio in your current tab. It works in Chrome 116 or newer (and other
Chromium browsers like Brave).

## Preview

![Main controls, live key detection, and settings menu](docs/main-controls.png)

![10-band equalizer with presets and custom slots](docs/equalizer.png)

![All 8 accent colors across dark and light modes](docs/themes.png)

## What it does

| Control | Slider range | Typed range | Default |
| --- | --- | --- | --- |
| **Speed** | 25% to 250% | 6.25% to 1600% | 100% |
| **Preserve pitch** | On / Off | — | Off |
| **Volume** | 0% to 300% | 0% to 1000% | 100% |
| **Bass** | −15 to +15 dB | −40 to +40 dB | 0 dB |

- **Easy sliders:** Every slider snaps to its default in the middle. You can
  also scroll, use the arrow keys, double-click a slider to reset it, or click
  **Reset** to put all audio settings back to normal. Bass and volume changes
  apply as you type.
- **Live EQ viewer & 10-band EQ:** The top bar shows a smooth, live 20-band
  spectrum viewer (20 Hz on the left to 20,000 Hz on the right) while the popup
  is open. **Click the viewer** to open the **10-band EQ** screen (`31 Hz` to
  `16 kHz`, `−12` to `+12 dB`) with 10 built-in presets including **Flat**
  (default), **V-Shape**, **Bass Boost**, **Vocal**, four music genres
  (Rock, Hip-Hop, Pop, and Electronic), and two saveable slots (**Custom 1**
  and **Custom 2**) that remember your edits when selected. Double-click any EQ
  slider to reset that band to `0 dB`, or click **Back** to return.
- **Key finder (off by default):** Next to the spectrum viewer, click
  **Listen to tab** to start key detection and whole-tab audio capture. It
  stays off until you turn it on (so there's no tab-sharing notice when you
  just open the popup).
- **Active indicator dot:** A small red dot appears on the toolbar icon
  whenever any audio setting (speed, preserve pitch, volume, bass, or EQ) is
  changed from its default, and disappears when everything is reset.
- **Simple settings menu:** Click the **gear icon** in the bottom-left corner
  to pick your accent color (8 choices), resize the popup (75%–150%), or switch
  between **Dark** and **Light** mode — all in one clean menu. Your look
  preferences are saved across tabs.

## How to install it

1. Download this repo from GitHub (**Code → Download ZIP**) and unzip it — or
   clone it with `git clone https://github.com/asherkubicek/asher-audio.git`.
2. Open `chrome://extensions` in Chrome 116 or newer (or `brave://extensions`
   in Brave).
3. Turn on **Developer mode** (top-right switch).
4. Click **Load unpacked** and choose the unzipped `asher-audio` folder (the
   one with `manifest.json`).
5. Play audio in a tab and click the Asher Audio icon in your toolbar to start.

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

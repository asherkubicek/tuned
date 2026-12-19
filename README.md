# Asher Audio

A no-build Manifest V3 Chrome extension for controlling web media playback.
The popup provides speed, bass, and volume controls, plus an optional
**Preserve pitch while changing speed** setting. Pitch preservation is off by
default. The editable numeric values can exceed the slider ranges within safe
limits: speed 0.0625x–16x, bass −40–40 dB, and volume 0–1000%.

The sliders cover 0.25x–2.5x speed, −15–15 dB bass, and 0–300% volume. Each
slider maps its default to the center and catches there when dragged across.
Double-click a slider to restore that setting; use **Reset** to restore all
settings. Audio and video elements in matching frames are processed, including
media added dynamically. The popup shows a best-effort estimate of the playing
key; it needs time to analyze and may be unreliable with layered instruments,
noise, or speech.

## Load the extension unpacked

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode**.
3. Select **Load unpacked**.
4. Choose this repository's folder (the one containing `manifest.json`).
5. Accept Chrome's site-access permission prompt. The extension requests access
   to all websites so it can process media in tabs and embedded frames.
6. Open a page with audio or video and use the extension button to adjust it.

After changing the extension files, select **Reload** on its card at
`chrome://extensions`. Chrome may ask you to confirm site access again. The
extension cannot run on protected pages such as `chrome://` pages or the Chrome
Web Store.

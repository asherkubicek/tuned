# Asher Audio

A no-build Manifest V3 Chrome extension for adjusting web media playback
speed, pitch, bass, and volume. Pitch-only changes use an AudioWorklet so they
do not change playback speed. The real-time granular pitch shifter may add
artifacts at larger shifts.

The speed range is 0.25x–2.5x with 0.01x slider and mouse-wheel increments.
Each slider maps its default to the center notch and snaps to it when dragged
across. Use **Reset** to restore every control to its default. The popup's note
and key display uses best-effort dominant-pitch and spectral key estimates; it
is not chord transcription and may be unreliable with layered instruments,
noise, or speech.

## Load the extension unpacked

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode**.
3. Select **Load unpacked**.
4. Choose this repository's folder (the one containing `manifest.json`).
5. Open a page with audio or video and use the extension button to adjust the
   sliders. The content script runs in matching frames and observes dynamically
   added media elements.

The extension cannot be injected into Chrome's protected pages, such as
`chrome://` pages or the Chrome Web Store. Browser permissions may also limit
some embedded content.
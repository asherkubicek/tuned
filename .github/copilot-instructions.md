# Asher Audio
Chrome extension (Manifest V3) that changes playback speed, pitch,
bass, and volume of web audio/video in real time.

## Stack
- Vanilla JS, no build step at first
- Web Audio API; AudioWorklet for pitch shifting

## UI
The popup has exactly 4 rotary knobs (custom-built with HTML/CSS/JS,
no UI frameworks). Each knob needs a numeric readout, double-click
to reset to default, and mouse-wheel and keyboard (arrow key) support.

1. Speed & Pitch: 0.25x to 4x, default 1x. Changes playback speed
   and pitch together (playbackRate with preservesPitch = false).
2. Pitch Only: -12 to +12 semitones, default 0. Shifts pitch without
   changing speed. Stacks on top of knob 1's pitch change.
3. Bass: -15 to +15 dB, default 0. Low-shelf BiquadFilter at ~150 Hz.
4. Volume: 0% to 300%, default 100%. GainNode.

## Behavior
- Applies to all <video> and <audio> elements in all frames,
  including ones added dynamically.
- Changes apply live with no audio glitches (use setTargetAtTime
  for gain/filter changes).
- Save settings with chrome.storage and restore them on load.

## Testing
Load unpacked at chrome://extensions (Developer mode on).
Test on YouTube, a plain <audio> page, and an embedded iframe player.
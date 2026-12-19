const MIN_DELAY_SECONDS = 0.02;
const MAX_DELAY_SECONDS = 0.08;
const FADE_SECONDS = 0.04;

class AsherPitchShifter extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{
      name: "semitones",
      defaultValue: 0,
      minValue: -12,
      maxValue: 12,
      automationRate: "k-rate"
    }];
  }

  constructor() {
    super();
    this.maxDelay = Math.ceil(sampleRate * MAX_DELAY_SECONDS);
    this.minDelay = Math.floor(sampleRate * MIN_DELAY_SECONDS);
    this.delaySpan = this.maxDelay - this.minDelay;
    this.bufferLength = this.maxDelay + 2;
    this.buffers = [];
    this.writeIndex = 0;
    this.samplesWritten = 0;
    this.phase = 0;
    this.wetMix = 0;
  }

  readDelayed(buffer, delay) {
    let position = this.writeIndex - delay;
    while (position < 0) {
      position += this.bufferLength;
    }
    const index = Math.floor(position);
    const fraction = position - index;
    const nextIndex = (index + 1) % this.bufferLength;
    return buffer[index] * (1 - fraction) + buffer[nextIndex] * fraction;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0) {
      return true;
    }

    const semitones = parameters.semitones;
    for (let frame = 0; frame < output[0].length; frame += 1) {
      const shift = semitones.length === 1 ? semitones[0] : semitones[frame];
      const ratio = 2 ** (shift / 12);
      const shifted = Math.abs(shift) > 0.001;
      const ready = this.samplesWritten >= this.maxDelay;
      const canShift = shifted && ready;
      const phaseA = this.phase;
      const phaseB = (phaseA + 0.5) % 1;
      const weightA = 0.5 - 0.5 * Math.cos(2 * Math.PI * phaseA);
      const weightB = 1 - weightA;
      const mix = canShift
        ? Math.min(1, this.wetMix + 1 / (sampleRate * FADE_SECONDS))
        : 0;

      for (let channel = 0; channel < output.length; channel += 1) {
        const source = input[Math.min(channel, input.length - 1)];
        const sample = source ? source[frame] : 0;
        if (!this.buffers[channel]) {
          this.buffers[channel] = new Float32Array(this.bufferLength);
        }
        const buffer = this.buffers[channel];
        buffer[this.writeIndex] = sample;

        if (!canShift) {
          output[channel][frame] = sample;
          continue;
        }

        const delayA = shift > 0
          ? this.maxDelay - phaseA * this.delaySpan
          : this.minDelay + phaseA * this.delaySpan;
        const delayB = shift > 0
          ? this.maxDelay - phaseB * this.delaySpan
          : this.minDelay + phaseB * this.delaySpan;
        const pitched = this.readDelayed(buffer, delayA) * weightA
          + this.readDelayed(buffer, delayB) * weightB;
        output[channel][frame] = sample * (1 - mix) + pitched * mix;
      }

      this.writeIndex = (this.writeIndex + 1) % this.bufferLength;
      this.samplesWritten = Math.min(this.maxDelay, this.samplesWritten + 1);
      this.wetMix = canShift ? mix : 0;
      if (canShift) {
        this.phase = (
          this.phase + Math.abs(1 - ratio) / this.delaySpan
        ) % 1;
      }
    }
    return true;
  }
}

registerProcessor("asher-pitch-shifter", AsherPitchShifter);

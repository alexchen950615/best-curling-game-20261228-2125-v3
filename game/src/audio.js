// Procedural WebAudio: no samples, no network. Stone rumble tracks speed,
// granite clacks scale with impact, brushes swish while sweeping, the
// crowd swells on big shots, and star grades chime. Everything is built
// from oscillators and filtered noise, started on first user gesture.

export class AuroraAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.rumbleGain = null;
    this.brushGain = null;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return false;
    try {
      this.ctx = new AC();
    } catch {
      return false;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(this.ctx.destination);
    this.noiseBuffer = this.makeNoise();
    this.startLoops();
    return true;
  }

  makeNoise() {
    const len = this.ctx.sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02; // pinkish
      data[i] = last * 3.2;
    }
    return buffer;
  }

  startLoops() {
    // Stone rumble: lowpassed noise, gain follows stone speed.
    const rumbleSrc = this.ctx.createBufferSource();
    rumbleSrc.buffer = this.noiseBuffer;
    rumbleSrc.loop = true;
    const rumbleFilter = this.ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 240;
    this.rumbleGain = this.ctx.createGain();
    this.rumbleGain.gain.value = 0;
    rumbleSrc.connect(rumbleFilter).connect(this.rumbleGain).connect(this.master);
    rumbleSrc.start();

    // Brush swish: bandpassed noise, gain follows sweeping.
    const brushSrc = this.ctx.createBufferSource();
    brushSrc.buffer = this.noiseBuffer;
    brushSrc.loop = true;
    brushSrc.playbackRate.value = 1.7;
    const brushFilter = this.ctx.createBiquadFilter();
    brushFilter.type = 'bandpass';
    brushFilter.frequency.value = 2600;
    brushFilter.Q.value = 0.7;
    this.brushGain = this.ctx.createGain();
    this.brushGain.gain.value = 0;
    brushSrc.connect(brushFilter).connect(this.brushGain).connect(this.master);
    brushSrc.start();
  }

  setRumble(speed) {
    if (!this.ctx) return;
    const target = Math.min(0.5, speed * 0.09);
    this.rumbleGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
  }

  setBrush(active) {
    if (!this.ctx) return;
    this.brushGain.gain.setTargetAtTime(active ? 0.16 : 0, this.ctx.currentTime, 0.05);
  }

  clack(impact) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1900 + Math.random() * 500, t);
    osc.frequency.exponentialRampToValueAtTime(700, t + 0.07);
    const gain = this.ctx.createGain();
    const level = Math.min(0.65, 0.12 + impact * 0.16);
    gain.gain.setValueAtTime(level, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.16);
    // Granite body thock underneath.
    const body = this.ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(210, t);
    body.frequency.exponentialRampToValueAtTime(90, t + 0.1);
    const bodyGain = this.ctx.createGain();
    bodyGain.gain.setValueAtTime(level * 0.7, t);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    body.connect(bodyGain).connect(this.master);
    body.start(t);
    body.stop(t + 0.14);
  }

  chime(stars) {
    if (!this.ctx || stars <= 0) return;
    const base = 523.25;
    const notes = [1, 1.25, 1.5, 2, 2.5].slice(0, stars);
    notes.forEach((ratio, i) => {
      const t = this.ctx.currentTime + i * 0.09;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = base * ratio;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.16, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
      osc.connect(gain).connect(this.master);
      osc.start(t);
      osc.stop(t + 0.55);
    });
  }

  crowdSwell(big) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    src.playbackRate.value = 0.8;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(600, t);
    filter.frequency.linearRampToValueAtTime(1100, t + 0.5);
    filter.Q.value = 0.5;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(big ? 0.34 : 0.16, t + 0.45);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 2.2);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t);
    src.stop(t + 2.3);
  }

  uiClick() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 880;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.08, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.09);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, this.ctx.currentTime, 0.03);
    }
    return this.muted;
  }
}

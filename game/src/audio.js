// Lanterndeep — all sound is synthesized live with WebAudio.
// No audio files, no samples: soft pad chords, footsteps, chimes and thuds.

export class SoundBank {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.padTimer = null;
    this.chordStep = 0;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(this.ctx.destination);
    return true;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }

  tone(freq, dur, { type = 'sine', gain = 0.12, slide = 0, delay = 0 } = {}) {
    if (!this.ensure()) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  noise(dur, { gain = 0.08, freq = 800, delay = 0 } = {}) {
    if (!this.ensure()) return;
    const t0 = this.ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(filter).connect(g).connect(this.master);
    src.start(t0);
  }

  step() { this.noise(0.07, { gain: 0.025, freq: 420 + Math.random() * 160 }); }
  bump() { this.tone(90, 0.12, { type: 'triangle', gain: 0.08, slide: -35 }); }
  dash() { this.noise(0.22, { gain: 0.07, freq: 1400 }); }
  shard() {
    this.tone(1318, 0.35, { gain: 0.1 });
    this.tone(1975, 0.45, { gain: 0.07, delay: 0.07 });
    this.tone(2637, 0.5, { gain: 0.05, delay: 0.14 });
  }
  key() {
    this.tone(880, 0.18, { type: 'triangle', gain: 0.1 });
    this.tone(1174, 0.3, { type: 'triangle', gain: 0.1, delay: 0.1 });
  }
  gate() {
    this.noise(0.7, { gain: 0.1, freq: 240 });
    this.tone(65, 0.8, { type: 'sawtooth', gain: 0.05, slide: 25 });
    this.tone(523, 0.4, { gain: 0.07, delay: 0.55 });
  }
  hurt() {
    this.tone(220, 0.35, { type: 'sawtooth', gain: 0.09, slide: -140 });
    this.noise(0.25, { gain: 0.06, freq: 500 });
  }
  marker() { this.tone(740, 0.12, { type: 'triangle', gain: 0.06 }); }
  click() { this.tone(660, 0.08, { type: 'triangle', gain: 0.05 }); }
  win() {
    [523, 659, 784, 1046, 1318].forEach((f, i) =>
      this.tone(f, 0.7, { type: 'triangle', gain: 0.09, delay: i * 0.13 }));
    this.noise(1.2, { gain: 0.03, freq: 3200, delay: 0.2 });
  }

  // A slow, quiet pad progression (Am – F – C – G colour, root position).
  startPad() {
    if (!this.ensure() || this.padTimer) return;
    const chords = [
      [110, 164.8, 261.6, 329.6],
      [87.3, 130.8, 174.6, 261.6],
      [98, 146.8, 196, 293.7],
      [82.4, 123.5, 164.8, 246.9],
    ];
    const play = () => {
      const chord = chords[this.chordStep++ % chords.length];
      for (const f of chord) {
        const t0 = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = f;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(0.022, t0 + 1.6);
        g.gain.linearRampToValueAtTime(0.0001, t0 + 5.2);
        osc.connect(g).connect(this.master);
        osc.start(t0);
        osc.stop(t0 + 5.3);
      }
    };
    play();
    this.padTimer = setInterval(play, 4800);
  }
}

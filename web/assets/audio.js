// All sound is synthesised here with Web Audio: no samples, nothing to license or load.
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
export const audio = {
  ctx: null, muted: store.get("rst.muted", false), volume: store.get("rst.volume", .6), speed: 0, tunnel: 0,
  /** Browsers only allow sound after a gesture, so this is called from the first one. */
  unlock() {
    if (this.ctx) { if (this.ctx.state === "suspended") this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; const c = this.ctx = new AC();
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : this.volume; const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; this.master.connect(comp).connect(c.destination);
    const buf = this.noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate), d = buf.getChannelData(0); let b = 0; for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const loop = (type, f, q, g) => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = .7 + Math.random() * .3; const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const gn = c.createGain(); gn.gain.value = g; s.connect(fl).connect(gn).connect(this.master); s.start(); return { fl, gn }; };
    this.wind = loop("bandpass", 520, .6, 0); this.rumble = loop("lowpass", 95, .8, 0); this.rain = loop("highpass", 5200, .3, 0);
    this.hum = c.createOscillator(); this.hum.type = "sawtooth"; this.hum.frequency.value = 46; const hf = c.createBiquadFilter(); hf.type = "lowpass"; hf.frequency.value = 130; this.humG = c.createGain(); this.humG.gain.value = 0; this.hum.connect(hf).connect(this.humG).connect(this.master); this.hum.start();
    // Short, dark reverb for tunnels.
    const ir = c.createBuffer(2, c.sampleRate * 1.6, c.sampleRate); for (let ch = 0; ch < 2; ch++) { const x = ir.getChannelData(ch); for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * (1 - i / x.length) ** 3; }
    this.rev = c.createConvolver(); this.rev.buffer = ir; this.revG = c.createGain(); this.revG.gain.value = .06; this.rev.connect(this.revG).connect(this.master); this.nextClack = c.currentTime;
  },
  setVolume(v) { this.volume = v; store.set("rst.volume", v); if (v > 0 && this.muted) this.muted = false; this._gain(); },
  toggle() { this.muted = !this.muted; store.set("rst.muted", this.muted); this._gain(); return this.muted; },
  _gain() { if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, .04); },
  /** Continuous beds follow the train; the rail rhythm is scheduled a little ahead. */
  tick({ speed, tunnel, calmScene }) {
    const c = this.ctx; if (!c || c.state !== "running") return; const n = c.currentTime, v = Math.min(1, speed / 30), gust = .75 + .25 * Math.sin(n * .7) * Math.sin(n * .23);
    this.wind.gn.gain.setTargetAtTime(.1 * v * gust * (1 - tunnel * .5), n, .2); this.wind.fl.frequency.setTargetAtTime(330 + 420 * v * gust, n, .3); this.rumble.gn.gain.setTargetAtTime(.34 * v + tunnel * .3 * v, n, .2); this.rumble.fl.frequency.setTargetAtTime(95 + tunnel * 130, n, .2); this.humG.gain.setTargetAtTime(.05 * v + .012, n, .3); this.hum.frequency.setTargetAtTime(34 + v * 24, n, .4); this.rain.gn.gain.setTargetAtTime(.02 * (1 - tunnel), n, .3); this.revG.gain.setTargetAtTime(.06 + tunnel * .5, n, .2);
    if (Math.abs(tunnel - this.tunnel) > .4) { this.tunnel = Math.round(tunnel); this.whoosh(.16); }
    if (v < .12) { this.nextClack = n + .2; return; }
    while (this.nextClack < n + .15) { const t = Math.max(n, this.nextClack), g = .085 * v * (.8 + Math.random() * .35) * (1 + tunnel * .6); for (const o of [0, .085]) this._thud(t + o * (1.6 - v * .6), 105 + Math.random() * 14, g, .055); this._hit(t, 1900, .012 * v, .03); this.nextClack = t + 1.9 - v * 1.15 + (Math.random() - .5) * .03; }
  },
  _env(t, g, a, d) { const e = this.ctx.createGain(); e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + a); e.gain.exponentialRampToValueAtTime(.0001, t + a + d); e.connect(this.master); e.connect(this.rev); return e; },
  _thud(t, f, g, d) { const o = this.ctx.createOscillator(); o.frequency.setValueAtTime(f * 1.7, t); o.frequency.exponentialRampToValueAtTime(f * .6, t + d + .03); o.connect(this._env(t, g, .003, d + .05)); o.start(t); o.stop(t + d + .15); },
  _hit(t, f, g, d, q = 2, type = "bandpass") { const s = this.ctx.createBufferSource(); s.buffer = this.noise; const fl = this.ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; s.connect(fl).connect(this._env(t, g, .002, d)); s.start(t, Math.random() * 2); s.stop(t + d + .1); return fl; },
  _tone(t, f, g, d, type = "sine", to = null) { const o = this.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + d); o.connect(this._env(t, g, .006, d)); o.start(t); o.stop(t + d + .1); },
  whoosh(g = .12) { const n = this.ctx?.currentTime; if (n == null) return; const f = this._hit(n, 300, g, .8, .7); f.frequency.exponentialRampToValueAtTime(1500, n + .3); f.frequency.exponentialRampToValueAtTime(200, n + .8); },
  play(name, k = 1) {
    if (!this.ctx || this.ctx.state !== "running" || k <= .02) return; const n = this.ctx.currentTime, T = this;
    ({
      step() { T._hit(n, 950 + Math.random() * 500, .11 * k, .04, 3); T._thud(n, 150 + Math.random() * 30, .1 * k, .04); },
      jump() { T.whoosh(.09 * k); T._hit(n, 700, .16 * k, .07, 2); },
      land() { T._thud(n, 78, .55 * k, .16); T._hit(n, 480, .26 * k, .14, 3); for (const f of [311, 467, 742]) T._tone(n, f, .025 * k, .5, "triangle"); },
      slip() { const f = T._hit(n, 2400, .16 * k, .42, 6); f.frequency.exponentialRampToValueAtTime(700, n + .4); },
      fall() { T.whoosh(.2 * k); T._tone(n, 190, .1 * k, .9, "sine", 48); },
      gust() { const f = T._hit(n, 260, .34 * k, 1.25, .9); f.frequency.exponentialRampToValueAtTime(1900, n + .55); f.frequency.exponentialRampToValueAtTime(320, n + 1.25); const h = T._hit(n + .1, 1400, .07 * k, 1, 9); h.frequency.exponentialRampToValueAtTime(2600, n + .6); h.frequency.exponentialRampToValueAtTime(900, n + 1.1); },
      hero() { T._thud(n, 58, .8 * k, .28); T._hit(n, 340, .34 * k, .2, 2); for (const f of [208, 311, 523]) T._tone(n, f, .035 * k, .8, "triangle"); },
      respawn() { T._hit(n, 1200, .1 * k, .06, 4); T._thud(n + .12, 120, .16 * k, .06); T._hit(n + .3, 900, .09 * k, .05, 4); },
      eliminated() { T._tone(n, 73, .3, 2.2, "sine", 55); T._tone(n + .02, 109, .11, 1.8, "triangle", 82); T._hit(n, 200, .2, .9, .8, "lowpass"); },
      wrong() { T._tone(n, 155, .13, .16, "square"); T._tone(n + .13, 116, .13, .26, "square"); },
      right() { T._tone(n, 392, .07, .2, "triangle"); T._tone(n + .09, 587, .07, .4, "triangle"); },
      turn() { T._tone(n, 660, .1, .12, "triangle"); T._tone(n + .14, 880, .1, .3, "triangle"); },
      tick() { T._hit(n, 2600, .14, .025, 8); T._tone(n, 940, .05, .05, "square"); },
      flap() { T._hit(n, 1700 + Math.random() * 900, .05, .018, 4); },
      depart() { for (const [f, g] of [[277, .1], [349, .09], [415, .07]]) { T._tone(n, f, g, 1.1, "sawtooth"); T._tone(n + .02, f * 1.004, g * .6, 1.1, "sawtooth"); } T._hit(n + .5, 260, .24, 1.6, .7, "lowpass"); },
      thunder() { T._hit(n + .9, 110, .35, 2.6, .6, "lowpass"); T._hit(n + 1.3, 70, .3, 3, .6, "lowpass"); },
      victory() { [220, 277, 330, 440].forEach((f, i) => { T._tone(n + i * .16, f, .1, 2.6 - i * .2, "triangle"); T._tone(n + i * .16, f / 2, .06, 2.6, "sine"); }); T._tone(n + .85, 659, .06, 2.4, "sine"); },
    })[name]?.();
  },
};

// The 3D stage: renderer, camera rig, quality control, and a small command API that
// the director calls. Knows nothing about sockets or rules.
import * as THREE from "three";
import { Actor, SLOTS } from "./motion.js";
import { COACH, Train, coachX } from "./train.js";
import { World } from "./world.js";
import { clamp, damp, lerp, smooth } from "./util.js";

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const SHOTS = {
  //          camera offset      look offset     fov
  home:     [V(-9.5, 1.9, 11.8), V(3.4, 1.0, -.6), 38],
  platform: [V(-2.4, 1.15, 11.2), V(.4, .95, 0), 34],
  play:     [V(-5.2, 2.75, 11.8), V(1.4, 1.35, 0), 36],
  tense:    [V(-3.7, 1.9, 8.8), V(.7, 1.25, 0), 35],
  jump:     [V(-6.0, 2.3, 11.4), V(2.7, 1.2, 0), 39],
  fall:     [V(-3.2, 2.1, 12.6), V(-2.2, .1, .8), 39],
  gust:     [V(-3.6, 2.7, 13.4), V(-.7, 1.9, .3), 40],
  hero:     [V(-2.6, 1.0, 7.4), V(.5, 1.0, 0), 34],
  wide:     [V(-13, 5.2, 16), V(4.5, .4, 0), 40],
  over:     [V(-6.6, .55, 9.4), V(1.7, 1.45, -.4), 40],
};

export class Stage {
  static supported() { try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2")); } catch { return false; } }

  constructor(canvas, { calm = false, onEvent = () => {} } = {}) {
    this.canvas = canvas; this.calm = calm; this.onEvent = onEvent; this.actors = new Map(); this.leaving = new Set(); this.demo = [];
    const mobile = matchMedia("(pointer: coarse)").matches; this.q = mobile ? 1 : 2; this.mobile = mobile;
    const r = this.r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.12; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(36, 1, .1, 460);
    this.world = new World(this.q); this.train = new Train(); this.scene.fog = this.world.fog; this.scene.add(this.world.group, this.train.group);
    this.scene.environment = this._env(); this.world.onThunder = () => onEvent("thunder");
    this.speed = 0; this.speedTo = 30; this.focus = V(0, 0, 0); this.camPos = V(-12, 4, 14); this.look = V(0, 0, 0); this.fov = 36; this.t = 0; this.alarm = 0; this.dawn = 0; this.dawnTo = 0; this.inset = { l: 0, r: 0, t: 0, b: 0 }; this.insetNow = { ...this.inset };
    this.mode = "home"; this.active = null; this.hold = 0; this.holdShot = null; this.frames = 0; this.acc = 0; this.last = performance.now();
    this.marker = this._marker(); this.scene.add(this.marker); this.wisps = this._wisps(); this.ring = this._ring(); this.scene.add(this.wisps, this.ring); this.jolt = 0;
    this.onLost = e => { e.preventDefault(); this.lost = true; }; canvas.addEventListener("webglcontextlost", this.onLost); canvas.addEventListener("webglcontextrestored", () => { this.lost = false; });
    this.resize(); addEventListener("resize", this._rs = () => this.resize());
    document.fonts?.load("800 100px 'Big Shoulders Display'").then(() => this.train.retexture()).catch(() => {});
    this._quality(); this.loop = this.loop.bind(this); r.setAnimationLoop(this.loop);
  }

  _env() { // A dim street: cold sky panel, a few warm strips. Gives wet metal something to reflect.
    const s = new THREE.Scene(); s.background = new THREE.Color(0x10181d);
    const b = (c, k, w, h, x, y, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
    b(0x5c7b8c, 1.6, 30, 12, 0, 9, -16); b(0x3f5866, 1.2, 40, 30, 0, 20, 0); for (let i = -2; i <= 2; i++) b(0xffa550, 7, .8, 5, i * 7, 5, -13); 
    const p = new THREE.PMREMGenerator(this.r), t = p.fromScene(s, .03).texture; p.dispose(); return t;
  }
  _marker() {
    const g = new THREE.Group(), m = new THREE.MeshBasicMaterial({ color: 0xe39a1f, transparent: true, opacity: .9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    for (let i = 0; i < 4; i++) { const a = new THREE.Mesh(new THREE.RingGeometry(.44, .53, 14, 1, i * Math.PI / 2 + .22, Math.PI / 2 - .44).rotateX(-Math.PI / 2), m); g.add(a); } g.mat = m; g.visible = false; return g;
  }

  // Streaks of wind that wrap round whoever is being carried, and a ring of spray on landing.
  _wisps() {
    const n = 34, S = 7, l = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * S * 6), 3)), new THREE.LineBasicMaterial({ color: 0xc6d8e0, transparent: true, opacity: 0, depthWrite: false }));
    l.frustumCulled = false; l.visible = false; l.who = null; l.n = n; l.S = S; return l;
  }
  _ring() { const m = new THREE.Mesh(new THREE.RingGeometry(.8, 1, 40).rotateX(-PI / 2), new THREE.MeshBasicMaterial({ color: 0xc6d8e0, transparent: true, opacity: 0, depthWrite: false })); m.visible = false; m.age = 1; return m; }
  _impact(a) { this.ring.position.set(a.pos.x, a.pos.y + .06, a.pos.z); this.ring.age = 0; if (!this.calm) this.jolt = 1; }
  _gust(dt) {
    const l = this.wisps, c = l.who?.centre, m = l.material; m.opacity = damp(m.opacity, c ? .5 : 0, c ? 7 : 9, dt); l.visible = m.opacity > .01; if (c) l.position.copy(c); else l.who = null;
    if (l.visible) { const p = l.geometry.attributes.position, A = p.array; let i = 0; for (let k = 0; k < l.n; k++) { const h = k * .618 % 1, r = .55 + h * 1.1, y = (k / l.n - .5) * 2.6, a0 = k * 2.4 + this.t * (7 + h * 4); for (let s = 0; s < l.S; s++) for (const q of [s, s + 1]) { const a = a0 + q * .13; A[i++] = Math.cos(a) * r - .35 * y; A[i++] = y + q * .035; A[i++] = Math.sin(a) * r; } } p.needsUpdate = true; }
    const g = this.ring; if (g.visible = g.age < 1) { g.age += dt * 2.2; const u = min(1, g.age); g.scale.setScalar(.3 + 1.5 * (1 - (1 - u) ** 2)); g.material.opacity = .55 * (1 - u); } this.jolt = damp(this.jolt, 0, 9, dt);
  }

  resize() {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight; this.w = w; this.h = h;
    this.r.setPixelRatio(min(devicePixelRatio || 1, [1, 1.35, 1.75][this.q])); this.r.setSize(w, h, false);
  }
  _quality() { this.world.setQuality(this.q); this.resize(); }
  setQuality(q) { this.auto = false; if (q === "auto") { this.auto = true; return; } this.q = q; this._quality(); }
  setInsets(i) { this.inset = { ...this.inset, ...i }; }

  // ---------------------------------------------------------------- cast
  _actor(p) {
    let a = this.actors.get(p.id);
    if (a && a.look !== p.look) { a.dispose(); this.actors.delete(p.id); a = null; }
    if (!a) { a = new Actor(p.look, p.look % SLOTS.length, p.look * 1.37 + .4); a.id = p.id; a.on = (e, who) => { if (e === "gust") this.wisps.who = who; if (e === "dive" && this.holdId === who.id && this.t < this.hold) this.follow(who.id, "hero", 1.35); if (e === "hero") this._impact(who); this.onEvent(e, who.id, this._near(who)); }; this.scene.add(a.root); this.actors.set(p.id, a); a.fresh = true; }
    return a;
  }
  _near(a) { return clamp(1 - Math.abs(a.pos.x - this.focus.x) / 26); }
  _prune(players) { const ids = new Set(players.map(p => p.id)); for (const [id, a] of this.actors) if (!ids.has(id)) { a.dispose(); this.actors.delete(id); } }

  /** On the platform, anyone removed walks back out the way they came in. */
  _walkOut(players) {
    const ids = new Set(players.map(p => p.id));
    for (const [id, a] of this.actors) if (!ids.has(id)) {
      this.actors.delete(id); a.clear(); a.play("walkTo", -(this.lobbyWidth || 0) / 2 - 8, a.pos.z + .9, -PI / 2); this.leaving.add(a);
    }
  }
  _endLeaving() { this.leaving.forEach(a => a.dispose()); this.leaving.clear(); }

  home() {
    this._endLeaving();
    for (const a of this.actors.values()) a.dispose(); this.actors.clear();
    if (!this.demo.length) this.demo = [0, 1, 3].map((l, i) => { const a = new Actor(l, [1, 3, 5][i], l * 1.37 + .4); a.homeOnRoof(1); a.next = 2.5 + i * 2.6; this.scene.add(a.root); return a; });
    this.mode = "home"; this.world.platform.visible = false; this.speed = this.speed || 26; this.speedTo = 30; this.dawnTo = 0; this.dawn = 0; this.active = null; this.cut();
  }
  _endDemo() { this.demo.forEach(a => a.dispose()); this.demo = []; }

  lobby(players, instant) {
    this._endDemo(); if (this.mode === "platform" && !this.calm) this._walkOut(players); else { this._endLeaving(); this._prune(players); }
    if (this.mode !== "platform") { this.mode = "platform"; this.speed = this.speedTo = 0; this.dawn = this.dawnTo = 0; this.alarm = 0; this.world.parkPlatform(); this.focus.set(0, 0, 0); this.train.setFocus(0); for (const a of this.actors.values()) a.fresh = true; this.active = null; this.cut(); }
    const order = [...players].sort((a, b) => (a.team ?? 0) - (b.team ?? 0)), gaps = order.map((p, i) => order.slice(1, i + 1).filter((q, j) => q.team !== order[j].team).length), W = (order.length - 1) * 1.3 + gaps.at(-1) * .7;
    order.forEach((p, i) => {
      const a = this._actor(p), x = -W / 2 + i * 1.3 + gaps[i] * .7, z = 4.3 + (i % 2) * .75;
      if (a.fresh) { a.fresh = false; if (instant || this.calm) a.homeOnPlatform(x, z, .1); else { a.homeOnPlatform(-W / 2 - 6.5 - i * .5, z + .5, 1.5); a.play("walkTo", x, z, .1); } a.spot = x; }
      else if (Math.abs(a.spot - x) > .05) { a.spot = x; a.clear(); a.play("walkTo", x, z, .1); }
    });
    this.lobbyWidth = W;
  }

  /** Put everyone on the roof where the server says they are. `depart` plays the start sequence. */
  board(players, { depart = false } = {}) {
    this._endDemo(); this._endLeaving(); this._prune(players); this.mode = "roof"; this.dawn = this.dawnTo = 0; this.speedTo = this.calm ? 20 : 30;
    for (const p of players) { const a = this._actor(p); a.fresh = false; a.homeOnRoof(p.words); if (p.gone) a.vanish(); else if (depart) { a.root.visible = false; a.play("respawn"); } }
    if (depart) { this.world.canopy.visible = false; this.shoot("wide", 1.5); } else { this.speed = this.speedTo; this.world.platform.visible = false; this.cut(); }
  }
  snap(p) { const a = this._actor(p); if (p.gone) a.vanish(); else a.homeOnRoof(p.words); }
  coachOf(id) { const a = this.actors.get(id); return a ? a.coach + a.queue.filter(q => q[0] === "advance").length + (a.scriptName === "advance" && !a.air && a.state !== "land" && a.state !== "walk" ? 1 : 0) : 0; }
  busy(id) { return !!this.actors.get(id)?.busy; }
  advance(id) { const a = this.actors.get(id); if (!a || a.gone) return; a.fast = this.calm ? 1.6 : 1.12; a.play("advance"); this.follow(id, "jump", 2.0); }
  fall(id, { quick = false, out = false, aside = false } = {}) { const a = this.actors.get(id); if (!a || a.gone) return; a.fast = 1.1; if (out) a.play("fall", quick); else a.play("rescue", quick, this.calm); if (!aside) this.follow(id, out ? "fall" : "gust", out ? 2.3 : this.calm ? 1.2 : 2.9); }
  follow(id, shot, secs) { this.hold = this.t + secs; this.holdShot = shot; this.holdId = id; }
  shoot(shot, secs) { this.hold = this.t + secs; this.holdShot = shot; this.holdId = null; }
  setActive(id, { mine = false } = {}) { this.active = id; if (mine) this.hold = Math.min(this.hold, this.t + 1.1); }
  setDanger(k) { this.danger = k; for (const [id, a] of this.actors) a.danger = id === this.active ? k : 0; }

  finish(winners) {
    this.mode = "over"; this.active = null; this.setDanger(0); this.speedTo = 15; this.dawnTo = 1; this.world.platform.visible = false;
    const ws = winners.map(id => this.actors.get(id)).filter(Boolean), at = Math.max(0, ...ws.map(a => a.coach));
    for (const [id, a] of this.actors) { if (winners.includes(id)) { a.homeOnRoof(at); a.play("cheer"); } else a.vanish(); }
    this.star = ws[0] || null; if (this.star) this.focus.x = this.star.pos.x; else this.focus.x = coachX(at); this.stars = ws; this.cut();
  }

  cut() { this.snapCam = true; }

  /** Screen position of a point above someone's head, in CSS pixels. */
  project(id, lift = 0) {
    const a = this.actors.get(id); if (!a || !a.root.visible) return null;
    const v = this._pv ??= V(0, 0, 0); if (a.centre) v.copy(a.centre).setY(a.centre.y + 1.1 + lift); else v.set(a.pos.x, a.pos.y + 1.98 + lift, a.pos.z); v.project(this.cam);
    if (v.z > 1 || Math.abs(v.x) > 1.08) return null; return { x: (v.x + 1) / 2 * this.w, y: (1 - v.y) / 2 * this.h, z: v.z };
  }

  loop(now) {
    const raw = max(0, now - this.last) / 1000; this.last = now; // the first frame can predate the constructor's clock
    if (this.lost) return;
    if (raw > 1.5) this.onEvent("resume"); // tab was hidden: let the director resync
    const dt = min(raw, .05); this.t += dt; this._perf(raw);
    this.speed = damp(this.speed, this.speedTo, this.speedTo > this.speed ? .75 : .5, dt); this.dawn = damp(this.dawn, this.dawnTo, .32, dt); if (this.dawnTo) this.dawn = min(1, this.dawn + dt * .05);
    const wind = clamp(this.speed / 28);
    if (this.mode === "home") this._demo(dt);
    for (const a of [...this.actors.values(), ...this.demo, ...this.leaving]) a.update(dt, { wind, sway: i => this.train.sway(i, this.t, this.speed) });
    for (const a of this.leaving) if (!a.busy) { a.dispose(); this.leaving.delete(a); }
    this._gust(dt); this._camera(dt);
    this.train.setFocus(this.focus.x / COACH.PITCH); this.train.update(this.t, this.speed, this.alarm);
    this.world.update(dt, { speed: this.speed, focusX: this.focus.x, camera: this.cam, alarm: this.alarm, dawn: this.dawn, calm: this.calm });
    const m = this.actors.get(this.active); this.marker.visible = !!m && m.root.visible && !m.air && this.mode === "roof";
    if (this.marker.visible) { this.marker.position.set(m.pos.x, m.pos.y + .025 + this.train.sway(m.coach, this.t, this.speed), m.pos.z); this.marker.rotation.y = this.t * .9; this.marker.mat.color.setHex(this.alarm > 0 ? 0xe0362b : 0xe39a1f); }
    this.r.render(this.scene, this.cam); this.onFrame?.(dt);
  }

  _demo(dt) { for (const a of this.demo) { a.fast = 1; if ((a.next -= dt) < 0 && !a.busy) { a.play("advance"); a.next = 4.5 + Math.random() * 3; } } this.demoX = damp(this.demoX ?? this.demo[0].pos.x, this.demo.reduce((s, a) => s + a.pos.x, 0) / this.demo.length, .9, dt); if (this.demo[0].coach > 60 && this.demo.every(a => !a.busy)) { this.demo.forEach(a => { a.homeOnRoof(1); }); this.demoX = coachX(1); this.cut(); } }

  _camera(dt) {
    let shot = "play", tx = this.focus.x, ty = 0, tz = 0; const held = this.t < this.hold, who = this.actors.get(held && this.holdId ? this.holdId : this.active);
    if (this.mode === "home") { shot = "home"; tx = this.demoX ?? 0; }
    else if (this.mode === "platform") { shot = "platform"; tx = 0; ty = COACH.FLOOR; tz = 3.6; }
    else if (this.mode === "over") { shot = "over"; if (this.stars?.length) tx = this.stars.reduce((s, a) => s + a.pos.x, 0) / this.stars.length; }
    else { if (held) shot = this.holdShot; else if (this.alarm > 0 && !this.calm) shot = "tense"; if (who && who.root.visible !== false || who?.scriptName === "fall") tx = who.pos.x; else if (who) tx = who.slotX(); if ((shot === "fall" || shot === "gust" || shot === "hero") && who) tx = who.slotX(); }
    const cut = this.snapCam; this.snapCam = false; if (cut) dt = 10; const k = 1, [off, look, fov] = SHOTS[shot], far = Math.abs(tx - this.focus.x) > 40;
    this.focus.x = far ? tx : damp(this.focus.x, tx, (shot === "jump" ? 5 : 3.4) * k, dt); this.focus.y = damp(this.focus.y, ty, 1.7 * k, dt); this.focus.z = damp(this.focus.z, tz, 1.7 * k, dt);
    for (const s of ["l", "r", "t", "b"]) this.insetNow[s] = damp(this.insetNow[s], this.inset[s], 5 * k, dt);
    const I = this.insetNow, fw = max(200, this.w - I.l - I.r), fh = max(160, this.h - I.t - I.b), asp = fw / fh;
    let scale = max(1, 1.42 / asp) ** .8 * (this.h / fh) ** .55; if (this.mode === "platform") scale *= max(.86, (this.lobbyWidth || 0) / 7.6 * max(1, 1.5 / asp)); if (this.mode === "over" && this.stars?.length > 1) scale *= 1.2;
    const drift = this.calm ? 0 : 1, T = this.t, wantP = this._a ??= V(0, 0, 0), wantL = this._b ??= V(0, 0, 0);
    wantP.copy(off).multiplyScalar(scale); if (this.mode !== "platform") { wantP.x += Math.sin(T * .13) * .9 * drift; wantP.y += Math.sin(T * .17) * .25 * drift; } wantL.copy(look);
    const kk = (shot === "hero" ? 4.2 : shot === "tense" ? 1.3 : shot === "wide" ? 1.4 : 2.3) * k; this.camPos.lerp(wantP, cut ? 1 : 1 - Math.exp(-kk * dt)); this.look.lerp(wantL, cut ? 1 : 1 - Math.exp(-kk * dt)); this.fov = damp(this.fov, fov, 2.3 * k, dt);
    const sh = drift * this.speed / 30 * .011 * (1 + this.alarm * .8);
    this.cam.position.set(this.focus.x + this.camPos.x, max(this.focus.y + this.camPos.y, COACH.GROUND + .9) + (Math.sin(T * 31) + Math.sin(T * 47.3)) * sh + Math.sin(T * 60) * .07 * this.jolt, this.focus.z + this.camPos.z);
    this._l ??= V(0, 0, 0); this._l.copy(this.look).add(this.focus); this._l.y += Math.sin(T * 27) * sh * .5; this.cam.lookAt(this._l);
    this.cam.fov = this.fov; this.cam.aspect = this.w / this.h; this.cam.setViewOffset(this.w, this.h, (I.r - I.l) / 2, (I.b - I.t) / 2, this.w, this.h); this.cam.updateProjectionMatrix(); this.cam.updateMatrixWorld();
  }

  // Step quality down when frames run long. If a step buys nothing (a capped display or
  // a busy CPU, not the GPU), put it back and stop trying.
  _perf(raw) {
    if (this.auto === false || document.hidden || raw > .5) return; this.acc += raw; this.frames++;
    if (this.acc > 3) { const fps = this.frames / this.acc; this.fps = fps; this.acc = this.frames = 0; if (this.settled && fps < (this.mobile ? 34 : 45) && this.q > 0) { this.slow = (this.slow || 0) + 1; if (this.slow >= 2) { this.slow = 0; if (this.before && fps < this.before * 1.12) { this.q++; this.auto = false; } else { this.before = fps; this.q--; } this._quality(); this.settled = false; return; } } else this.slow = 0; this.settled = true; }
  }
}
const { min, max, PI } = Math;

// Poses and the per-character state machine. A pose is a flat array: three Euler
// angles per bone plus a root offset. Scripts (generators) drive position and choose
// the pose each frame; the skeleton eases towards it, so any change of plan blends.
import * as THREE from "three";
import { BI, BONES, LEG, makeBody } from "./character.js";
import { COACH, coachX, roofY } from "./train.js";
import { clamp, damp, lerp, smooth } from "./util.js";

const N = BONES.length * 3, RY = N, RZ = N + 1, SIZE = N + 3;
const P = new Float32Array(SIZE);
const set = (b, x = 0, y = 0, z = 0) => { const i = BI[b] * 3; P[i] = x; P[i + 1] = y; P[i + 2] = z; };
const add = (b, x = 0, y = 0, z = 0) => { const i = BI[b] * 3; P[i] += x; P[i + 1] += y; P[i + 2] += z; };
const { sin, cos, max, min, PI, abs } = Math;

function legs(tl, kl, tr, kr, spread = .06) {
  set("legL", tl, 0, spread); set("shinL", kl); set("footL", -(tl + kl) * .85, 0, -spread);
  set("legR", tr, 0, -spread); set("shinR", kr); set("footR", -(tr + kr) * .85, 0, spread);
}
function arms(lx, lz, le, rx, rz, re) { set("armL", lx, 0, lz); set("foreL", le); set("armR", rx, 0, -rz); set("foreR", re); }
const squat = a => { const drop = LEG * (1 - cos(a)); P[RY] -= drop; return drop; };
function cloth(t, wind) {
  const f = sin(t * 9) * .12 + sin(t * 14.3) * .07; set("tail1", .25 * wind + f * wind); set("tail2", .35 * wind + f * 1.6 * wind); set("str1", .75 * wind + f * wind, sin(t * 5) * .15 * wind); set("str2", .5 * wind - f * 1.8 * wind, sin(t * 6.4) * .3 * wind);
}

export const POSES = {
  // Riding the roof: knees soft, weight into the wind, arms out more as danger rises.
  idle(t, { wind, danger, seed }) {
    const d = danger, T = t * (1 + d * 1.4) + seed * 9, s = sin(T * 1.9) * .5 + sin(T * 3.1 + 1) * .5, br = sin(t * 1.9 + seed);
    const k = .14 * wind + .06 + d * .34; squat(k); legs(-k - .1 * wind + s * .03, k * 2, -k + .1 * wind - s * .03, k * 2, .1 + .1 * wind + d * .12);
    set("hips", .06 * wind, 0, s * .05 * (wind + d * 3)); set("spine", .09 * wind + .02 * br + d * .1, 0, -s * .06 * (wind + d * 2)); set("chest", .03 * br, sin(T * .6) * .06, -s * .04 * (wind + d * 2.4)); set("neck", -.05, 0, 0); set("head", -.05 * wind, sin(T * .37) * .3 * (1 - d), s * .05);
    const o = .16 + .3 * wind + d * .95;
    arms(-.12 + s * .1 + d * sin(T * 4.4) * .55, o + s * .1 * wind + d * sin(T * 3.7) * .3, -.32 - .25 * wind, -.08 - s * .1 - d * sin(T * 4.1) * .55, o - s * .1 * wind + d * sin(T * 4.6) * .3, -.36 - .25 * wind);
  },
  // Standing on the platform, no wind to fight.
  wait(t, { seed }) {
    const T = t + seed * 11, s = sin(T * .7), br = sin(T * 1.7); squat(.03); legs(-.05 + s * .02, .06, .02, .05, .05); P[RY] += 0; set("hips", 0, 0, s * .025); set("spine", .015 * br, 0, -s * .03); set("chest", .02 * br); set("head", .05 + sin(T * .43) * .08, sin(T * .31) * .5);
    if (seed % 3 < 1) arms(-.05, .12, -.5, -.05, .12, -.55); else if (seed % 3 < 2) arms(.12, .13, -.25, .1, .13, -.3); else arms(-.2, .12, -1.0, .08, .12, -.2);
  },
  walk(t, { phase }) {
    const f = q => { const c = cos(q); return [-sin(q) * .46 - .06, .12 + .75 * max(0, c) ** 1.4]; }, [a, b] = f(phase), [c, d] = f(phase + PI);
    legs(a, b, c, d, .03); P[RY] -= .025 + .02 * cos(phase * 2); set("spine", .07); set("chest", 0, sin(phase) * .12); set("hips", .02, -sin(phase) * .1); set("head", -.05); arms(sin(phase) * .5, .12, -.4, -sin(phase) * .5, .12, -.4);
  },
  run(t, { phase }) {
    const f = q => { const c = cos(q), s = sin(q); return [-s * .95 - .32, .32 + 1.35 * max(0, c) ** 1.2]; }, [a, b] = f(phase), [c, d] = f(phase + PI);
    legs(a, b, c, d, .02); set("footL", .2 - a * .3); set("footR", .2 - c * .3); P[RY] -= .07 - .05 * abs(cos(phase)); set("hips", .16, -sin(phase) * .16); set("spine", .2); set("chest", .08, sin(phase) * .3); set("neck", -.14); set("head", -.2, -sin(phase) * .1); arms(sin(phase) * 1.0 - .05, .14, -1.45, -sin(phase) * 1.0 - .05, .14, -1.45);
  },
  prep(t, { k }) { const a = .75 * k; squat(a); legs(-a * 1.25, a * 1.9, -a * .7, a * 2.05, .06); set("hips", .2 * k); set("spine", .4 * k); set("chest", .18 * k); set("head", -.45 * k); arms(.9 * k, .2, -.7, .7 * k, .2, -.7); },
  air(t, { k }) { // k runs 0..1 over the flight
    const o = sin(k * PI), l = smooth((k - .62) / .38); legs(lerp(-1.25, -.75, l), lerp(.75, .3, l), lerp(.75, -.55, l), lerp(1.0, .35, l), .07); set("hips", lerp(.1, .22, l)); set("spine", .14 + .12 * l); set("chest", .02, .16 * (1 - l)); set("head", -.12 - .12 * l); arms(lerp(-2.1, -.8, l), .55 + .5 * o, -.5, lerp(-.9, -.6, l), 1.0 + .3 * o, -.45);
  },
  land(t, { k }) { const a = 1.12 * (1 - k); squat(a); legs(-a * 1.2, a * 2.05, -a * .75, a * 2.05, .1); set("hips", .28 * (1 - k)); set("spine", .42 * (1 - k)); set("chest", .16 * (1 - k)); set("head", -.55 * (1 - k)); arms(-.4 * (1 - k), .75 - k * .4, -.35, .55 * (1 - k), .8 - k * .4, -.4); },
  stumble(t, { k }) {
    const w = t * 15, e = smooth(k * 1.4); legs(-.5 - .35 * sin(w * .55), .9 + .3 * sin(w * .7), .25 + .45 * sin(w * .5 + 1), .55 + .4 * max(0, sin(w * .5)), .16); P[RY] -= .1 * e;
    set("hips", -.12 * e, .2 * sin(w * .3), .1 * sin(w * .4)); set("spine", -.22 * e, 0, .22 * sin(w * .45)); set("chest", -.12 * e, .2 * sin(w * .5)); set("head", .28 * e, .25 * sin(w * .3)); arms(-1.7 + sin(w) * 1.0, 1.05 + cos(w) * .5, -.4, -1.7 + sin(w + 2.4) * 1.0, 1.05 + cos(w + 2.4) * .5, -.4);
  },
  fall(t, { k }) { const w = t * 8; legs(-.8 + sin(w) * .4, 1.0 + sin(w * 1.2) * .3, -.1 - sin(w) * .5, .8 + cos(w) * .4, .25); set("spine", -.3); set("chest", -.15, .2 * sin(w * .6)); set("head", .2); arms(-2.2 + sin(w * 1.3) * .5, .9, -.5, -2.0 + cos(w * 1.2) * .5, 1.0, -.6); },
  // Caught by the wind: spread out and riding it, then one knee up and a fist leading the dive.
  gust(t) { const w = t * 7; legs(.25 + sin(w) * .12, .55, .5 - sin(w) * .12, .8, .2); set("spine", -.32); set("chest", -.2, .12 * sin(w * .7)); set("head", -.2); arms(-.5 + sin(w * 1.1) * .15, 1.45, -.25, -.5 - sin(w * 1.1) * .15, 1.45, -.25); },
  dive() { legs(-1.35, 1.7, .35, .5, .08); set("hips", .3); set("spine", .25); set("head", -.45); arms(1.0, .6, -.3, -2.3, .2, -.3); },
  // Three-point landing, held for a beat, then up. k: 0 down, 1 standing.
  hero(t, { k }) { const d = 1 - k; P[RY] -= LEG * .5 * d; legs(-1.5 * d, 1.55 * d, .12 * d, 1.7 * d, .1 + .14 * d); set("hips", .3 * d); set("spine", .72 * d); set("chest", .2 * d, -.2 * d); set("neck", -.2 * d); set("head", -.62 * d); arms(1.0 * d, .16 + .85 * d, -.2 * d - .1, -1.2 * d, .16, -.1 * k); },
  climb(t, { k }) { const u = smooth(k), a = 1.25 * sin(min(1, u * 1.25) * PI) + .05; squat(a * .8); legs(-a * 1.35, a * 1.95, -a * .45, a * 1.6, .1); set("spine", .75 * (1 - u) + .1); set("hips", .35 * (1 - u)); set("head", -.6 * (1 - u)); arms(lerp(-2.7, -.1, u), .2, lerp(-.5, -.4, u), lerp(-2.6, -.1, u), .2, lerp(-.45, -.4, u)); },
  victory(t, { seed }) { const w = t * 5.2, h = max(0, sin(w)); squat(.12 + .2 * (1 - h)); legs(-.2, .42, -.1, .38, .13); P[RY] += h * .02; set("spine", -.1); set("chest", -.14, .12 * sin(w * .5)); set("head", -.28); arms(-2.75 - .15 * h, .22 + .1 * h, -.35 - .5 * (1 - h), seed % 2 ? -2.7 : -.35, seed % 2 ? .25 : .6, seed % 2 ? -.4 - .4 * (1 - h) : -1.8); },
};
const RATE = { idle: 9, wait: 7, walk: 24, run: 34, prep: 20, air: 17, land: 30, stumble: 18, fall: 15, gust: 9, dive: 14, hero: 26, climb: 18, victory: 9 };

export const SLOTS = [-4.3, -2.85, -1.4, .05, 1.5, 2.95, 4.4];
const SLOT_Z = [.55, -.1, .7, .05, .6, -.05, .65];
const HALF = COACH.L / 2, FWD = PI / 2, IDLE_YAW = .62;

export class Actor {
  constructor(look, slot, seed) {
    Object.assign(this, { look, slot, seed, coach: 0, state: "idle", params: { wind: 1, danger: 0, seed, phase: 0, k: 0 }, yaw: IDLE_YAW, yawTo: IDLE_YAW, queue: [], script: null, fast: 1, t: seed * 3, gone: false, onPlatform: false, danger: 0, tilt: 0 });
    const b = makeBody(look); this.body = b; this.root = new THREE.Group(); this.root.add(b.mesh); this.pose = new Float32Array(SIZE); this.pos = this.root.position; this.first = true;
    this.homeOnRoof(0);
  }
  slotX(c = this.coach) { return coachX(c) + SLOTS[this.slot]; }
  get slotZ() { return SLOT_Z[this.slot]; }
  get busy() { return !!this.script || this.queue.length > 0; }
  clear() { this.queue.length = 0; this.script = null; this.tilt = 0; this.centre = null; this.root.rotation.set(0, this.yaw, 0); }
  homeOnRoof(c) { this.clear(); this.coach = c; this.onPlatform = false; this.gone = false; this.root.visible = true; this.pos.set(this.slotX(c), roofY(this.slotZ), this.slotZ); this.state = "idle"; this.yawTo = IDLE_YAW + (this.seed % 1 - .5) * .5; this.air = false; this.first = true; }
  homeOnPlatform(x, z, yaw) { this.clear(); this.onPlatform = true; this.gone = false; this.root.visible = true; this.pos.set(x, COACH.FLOOR - .1, z); this.state = "wait"; this.yawTo = yaw; this.first = true; }
  vanish() { this.clear(); this.gone = true; this.root.visible = false; }
  play(name, ...a) { this.queue.push([name, a]); }

  // ---- scripts: each yields once per frame and receives dt
  *walkTo(x, z, yaw) {
    const dx = x - this.pos.x, dz = z - this.pos.z, d = Math.hypot(dx, dz); let v = 0, s = 0; if (d > .05) { this.yawTo = Math.atan2(dx, dz); const x0 = this.pos.x, z0 = this.pos.z; while (s < d) { const dt = yield; v = min(d > 4 ? 2.6 : 1.7, v + 5 * dt, .35 + (d - s) * 3); s += v * dt; this.state = "walk"; this.params.phase += v * 4.6 * dt; const u = min(1, s / d); this.pos.x = x0 + dx * u; this.pos.z = z0 + dz * u; this.step(); } }
    this.state = this.onPlatform ? "wait" : "idle"; this.yawTo = yaw;
  }
  step() { const f = Math.floor(this.params.phase / PI); if (f !== this.lastStep) { this.lastStep = f; this.on?.("step", this); } }
  *advance() {
    const to = this.coach + 1, edge = coachX(this.coach) + HALF, take = edge - .4, touch = coachX(to) - HALF + 1.45; let dt = 0, t = 0;
    this.yawTo = FWD; this.on?.("ready", this);
    while (t < .24) { dt = yield; t += dt; this.state = "prep"; this.params.k = smooth(t / .2); }
    let v = 1.5; this.params.phase = 0;
    while (this.pos.x < take) { dt = yield; v = min(10.2, v + 17 * dt); this.pos.x += v * dt; this.pos.z = damp(this.pos.z, .15, 3, dt); this.pos.y = roofY(this.pos.z); this.state = "run"; this.params.phase += v * 1.62 * dt; this.step(); }
    this.pos.x = min(this.pos.x, take + .2); this.on?.("jump", this); const x0 = this.pos.x, y0 = this.pos.y, T = .64, H = 1.05; t = 0; this.air = true; this.coach = to; this.state = "air";
    while (t < T) { dt = yield; t = min(T, t + dt); const u = t / T; this.pos.x = lerp(x0, touch, u); this.pos.y = y0 + 4 * H * u * (1 - u); this.params.k = u; this.state = "air"; }
    this.air = false; this.pos.y = roofY(this.pos.z); this.on?.("land", this); t = 0; v = 5.2; const D = .46;
    while (t < D) { dt = yield; t += dt; v = max(0, v - 15 * dt); const hx = this.slotX(); this.pos.x = min(max(hx, touch), this.pos.x + v * dt); this.state = "land"; this.params.k = smooth(max(0, t - .1) / (D - .1)); }
    if (this.queue[0]?.[0] === "advance") return;
    yield* this.walkTo(this.slotX(), this.slotZ, IDLE_YAW + (this.seed % 1 - .5) * .5);
  }
  *stagger(D) {
    let t = 0, dt = 0; const x0 = this.pos.x, z0 = this.pos.z; this.yawTo = .25; this.on?.("slip", this);
    while (t < D) { dt = yield; t += dt; const u = t / D; this.state = "stumble"; this.params.k = u; this.pos.z = lerp(z0, COACH.W / 2 + .05, u * u); this.pos.x = x0 - .9 * u * u; this.pos.y = roofY(min(this.pos.z, COACH.W / 2)); this.tilt = .5 * u * u; }
  }
  // Last life gone: over the edge. Out of sight before the ground, never graphic.
  *fall(quick) {
    yield* this.stagger(quick ? .5 : .85);
    let t = 0, dt = 0, vy = 1.4, vx = -1.5, vz = 2.3; this.air = true; this.on?.("fall", this);
    while (t < 1.15) { dt = yield; t += dt; vy -= 11 * dt; vx -= 8 * dt; this.pos.x += vx * dt; this.pos.y += vy * dt; this.pos.z += vz * dt; vz *= 1 - .6 * dt; this.tilt += 1.9 * dt; this.state = "fall"; }
    this.root.visible = false; this.tilt = 0; this.air = false; this.gone = true; this.on?.("eliminated", this);
  }
  // Lives left: over the edge, but a gust catches them, flips them and drops them back on
  // the same coach. Moves the body's centre (hips), so the flip turns about the middle.
  *rescue(quick, steady) {
    yield* this.stagger(quick ? .45 : .7); const rest = IDLE_YAW + (this.seed % 1 - .5) * .5;
    if (steady) { this.tilt = 0; yield* this.walkTo(this.slotX(), this.slotZ, rest); return; }
    const H = .95, c = this.centre = new THREE.Vector3(), a0 = this.tilt, place = () => { const s = sin(this.tilt); this.pos.set(c.x - H * s * sin(this.yaw), c.y - H * cos(this.tilt), c.z - H * s * cos(this.yaw)); };
    const from = (v = new THREE.Vector3()) => v.set(this.pos.x + H * sin(this.tilt) * sin(this.yaw), this.pos.y + H * cos(this.tilt), this.pos.z + H * sin(this.tilt) * cos(this.yaw));
    from(c); let t = 0, dt = 0, vy = .6; this.air = true; this.on?.("fall", this);
    while (t < .3) { dt = yield; t += dt; vy -= 9 * dt; c.x -= 1.8 * dt; c.y += vy * dt; c.z += 2.4 * dt; this.tilt = a0 + t * 1.6; this.state = "fall"; place(); }
    const p = c.clone(), a1 = this.tilt, top = new THREE.Vector3(this.slotX() - 2.3, roofY(0) + H + 2.7, 1.5); t = 0; this.yawTo = FWD; this.on?.("gust", this);
    while (t < 1) { dt = yield; t = min(1, t + dt); const u = 1 - (1 - t) ** 2.4; c.x = lerp(p.x, top.x, t) - sin(t * PI) * .9; c.y = lerp(p.y, top.y, u); c.z = lerp(p.z, top.z, u) + sin(t * PI) * .5; this.tilt = lerp(a1, PI * 2, smooth(t)); this.state = "gust"; place(); }
    this.tilt = 0; const x = this.slotX(), z = this.slotZ, y = roofY(z) + H; t = 0; this.on?.("dive", this);
    while (t < .4) { dt = yield; t = min(.4, t + dt); const u = t / .4; c.set(lerp(top.x, x, u), lerp(top.y, y, u * u), lerp(top.z, z, u)); this.state = "dive"; place(); }
    this.centre = null; this.air = false; this.pos.set(x, roofY(z), z); this.on?.("hero", this); t = 0;
    while (t < 1) { dt = yield; t += dt; this.state = "hero"; this.params.k = smooth((t - .55) / .45); }
    this.state = "idle"; this.yawTo = rest;
  }
  *respawn() {
    let t = 0, dt = 0; const x = this.slotX(), zE = -COACH.W / 2 - .05; this.root.visible = true; this.first = true; this.yaw = this.yawTo = 0; this.on?.("respawn", this); this.air = true;
    while (t < .95) { dt = yield; t += dt; const u = t / .95, up = smooth(u / .72), inn = smooth((u - .4) / .6); this.pos.set(x, lerp(-1.75, roofY(-1.2), up), lerp(zE, -.95, inn)); this.state = "climb"; this.params.k = u; }
    this.air = false; yield* this.walkTo(x, this.slotZ, IDLE_YAW + (this.seed % 1 - .5) * .5);
  }
  *cheer() { this.yawTo = .1; while (true) { yield; this.state = "victory"; } }

  update(dt, { wind, sway }) {
    this.t += dt; const p = this.params; p.wind = damp(p.wind, this.onPlatform ? 0 : wind, 4, dt); p.danger = damp(p.danger, this.busy ? 0 : this.danger, 5, dt);
    if (!this.script && this.queue.length) { const [n, a] = this.queue.shift(); this.script = this[n](...a); this.script.next(); this.scriptName = n; }
    if (this.script) { const r = this.script.next(dt * this.fast * (this.queue.length ? 1.7 : 1)); if (r.done) { this.script = null; this.scriptName = null; } }
    if (!this.root.visible) return;
    P.fill(0); POSES[this.state](this.t, p); if (!["wait"].includes(this.state)) cloth(this.t, ["fall", "gust", "dive"].includes(this.state) ? 1.6 : .35 + .75 * p.wind); else cloth(this.t, .12);
    const k = this.first ? 1 : 1 - Math.exp(-RATE[this.state] * dt); this.first = false;
    for (let i = 0; i < SIZE; i++) this.pose[i] += (P[i] - this.pose[i]) * k;
    const b = this.body.bones; for (let i = 0; i < b.length; i++) b[i].rotation.set(this.pose[i * 3], this.pose[i * 3 + 1], this.pose[i * 3 + 2]);
    b[0].position.y = .95 + this.pose[RY];
    let dy = this.yawTo - this.yaw; dy = Math.atan2(sin(dy), cos(dy)); this.yaw += dy * (1 - Math.exp(-11 * dt)); this.root.rotation.set(this.tilt, this.yaw, 0, "YXZ");
    this.body.mesh.position.y = this.onPlatform || this.air ? 0 : sway(this.coach);
  }
  headY() { return this.pos.y + 1.92 + this.pose[RY]; }
  dispose() { this.body.mesh.material.dispose(); this.body.mesh.skeleton.dispose(); this.root.removeFromParent(); }
}

// The train: a pool of coaches that is re-used as the focus moves forward, so the
// train is endless. Coach 0 is the rear coach. Roof level at the centre line is y = 0.
import * as THREE from "three";
import { mergeGeometries } from "../vendor/BufferGeometryUtils.js";
import { box, canvasTexture, glowTexture, mod, rng } from "./util.js";

export const COACH = { L: 12.4, GAP: 1.7, W: 3.3, PITCH: 14.1, FLOOR: -3.15, GROUND: -4.75, CAMBER: .16 };
export const coachX = i => i * COACH.PITCH;
export const roofY = z => -COACH.CAMBER * (z / (COACH.W / 2)) ** 2;
const POOL = 9;

function roofGeometry() {
  const { L, W } = COACH, prof = [];
  const N = 12;
  for (let i = 0; i <= N; i++) { const z = -W / 2 + W * i / N * 1; prof.push([z, roofY(z)]); }
  prof.unshift([-W / 2 - .07, -.3], [-W / 2 - .03, -.21]); prof.push([W / 2 + .03, -.21], [W / 2 + .07, -.3]);
  const nx = 2, pos = [], uv = [], idx = [];
  for (let a = 0; a <= nx; a++) for (let p = 0; p < prof.length; p++) {
    pos.push(-L / 2 + L * a / nx, prof[p][1], prof[p][0]); uv.push(a / nx, 1 - p / (prof.length - 1));
  }
  const m = prof.length;
  for (let a = 0; a < nx; a++) for (let p = 0; p < m - 1; p++) { const i = a * m + p; idx.push(i, i + 1, i + m, i + 1, i + m + 1, i + m); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}

function grime(g, w, h, r, n, color, vertical = true) {
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h * .8, len = 20 + r() * h * .5, a = .03 + r() * .1;
    const gr = g.createLinearGradient(0, y, 0, y + len);
    gr.addColorStop(0, `rgba(${color},${a})`); gr.addColorStop(1, `rgba(${color},0)`);
    g.fillStyle = gr; if (vertical) g.fillRect(x, y, 1 + r() * 7, len); else g.fillRect(x, y, len, 1 + r() * 4);
  }
}

// Roof: three aligned maps (colour, roughness, bump) drawn by the same seeded script.
function roofMaps() {
  const W = 2048, H = 640;
  const seams = Array.from({ length: 9 }, (_, i) => (i + .5) * W / 9);
  const col = canvasTexture(W, H, g => {
    const r = rng(4);
    g.fillStyle = "#6d777c"; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 9; i++) { g.fillStyle = `rgba(${r() > .5 ? "20,28,33" : "150,160,165"},${.05 + r() * .13})`; g.fillRect(i * W / 9, 0, W / 9, H); }
    for (let i = 0; i < 260; i++) { // stains and rust blooms
      const x = r() * W, y = r() * H, R = 8 + r() * 70, rust = r() > .62;
      const gr = g.createRadialGradient(x, y, 0, x, y, R);
      gr.addColorStop(0, rust ? `rgba(112,62,34,${.1 + r() * .3})` : `rgba(18,22,25,${.08 + r() * .2})`); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr; g.fillRect(x - R, y - R, R * 2, R * 2);
    }
    for (let i = 0; i < 420; i++) { g.strokeStyle = `rgba(${r() > .5 ? "200,208,210" : "10,12,14"},${.04 + r() * .13})`; g.lineWidth = .5 + r() * 1.4; const x = r() * W, y = r() * H; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 20 + r() * 160, y + (r() - .5) * 14); g.stroke(); }
    // worn walkway down the middle, with hazard edges at both ends
    g.fillStyle = "rgba(20,24,27,.42)"; g.fillRect(0, H * .3, W, H * .4);
    for (let x = 0; x < W; x += 14) for (let y = H * .3; y < H * .7; y += 14) { g.fillStyle = `rgba(170,180,184,${.05 + r() * .12})`; g.fillRect(x + (y / 14 % 2) * 7, y, 6, 2); }
    for (const x0 of [0, W - 62]) {
      g.save(); g.beginPath(); g.rect(x0, H * .13, 62, H * .74); g.clip();
      g.fillStyle = "#1b1d1e"; g.fillRect(x0, 0, 62, H); g.fillStyle = "#b98221";
      for (let y = -80; y < H; y += 64) { g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + 62, y + 40); g.lineTo(x0 + 62, y + 72); g.lineTo(x0, y + 32); g.fill(); }
      for (let i = 0; i < 160; i++) { g.fillStyle = `rgba(50,54,56,${r() * .8})`; g.fillRect(x0 + r() * 62, r() * H, 2 + r() * 12, 2 + r() * 5); }
      g.restore();
    }
    for (const x of seams) {
      g.fillStyle = "rgba(8,10,12,.75)"; g.fillRect(x - 3, 0, 6, H); g.fillStyle = "rgba(190,200,204,.25)"; g.fillRect(x + 3, 0, 2, H);
      for (let y = 14; y < H; y += 26) for (const s of [-16, 16]) { g.fillStyle = "rgba(10,12,13,.7)"; g.beginPath(); g.arc(x + s, y, 4.4, 0, 7); g.fill(); g.fillStyle = "rgba(190,196,198,.65)"; g.beginPath(); g.arc(x + s - 1, y - 1, 2.6, 0, 7); g.fill(); }
    }
  });
  const rough = canvasTexture(W, H, g => {
    const r = rng(9); g.fillStyle = "rgb(0,120,190)"; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 90; i++) { // standing water: smooth patches
      const x = r() * W, y = r() * H, a = 40 + r() * 170, b = 10 + r() * 44;
      g.save(); g.translate(x, y); g.scale(1, b / a);
      const gr = g.createRadialGradient(0, 0, a * .4, 0, 0, a); gr.addColorStop(0, "rgba(0,28,150,.95)"); gr.addColorStop(1, "rgba(0,28,150,0)");
      g.fillStyle = gr; g.fillRect(-a, -a, a * 2, a * 2); g.restore();
    }
  }, { srgb: false });
  const bump = canvasTexture(W, H, g => {
    g.fillStyle = "#808080"; g.fillRect(0, 0, W, H);
    for (const x of seams) { g.fillStyle = "#b8b8b8"; g.fillRect(x - 22, 0, 44, H); g.fillStyle = "#303030"; g.fillRect(x - 3, 0, 6, H); for (let y = 14; y < H; y += 26) for (const s of [-16, 16]) { g.fillStyle = "#fff"; g.beginPath(); g.arc(x + s, y, 5, 0, 7); g.fill(); } }
  }, { srgb: false });
  return { col, rough, bump };
}

// Side: body paint and a matching emissive map holding only the lit windows.
function sideMaps(seed, power) {
  const W = 2048, H = 512, wins = [];
  const r0 = rng(seed);
  for (let i = 0; i < 9; i++) {
    const door = i === 1 || i === 7; const x = 70 + i * 213;
    wins.push({ x, y: door ? 105 : 118, w: door ? 92 : 172, h: door ? 150 : 128, door, on: r0() < power, tone: r0(), split: r0() });
  }
  const pane = (g, w, fill) => { g.fillStyle = fill; const parts = w.door ? [[0, .46], [.54, 1]] : [[0, 1]]; for (const [a, b] of parts) { g.beginPath(); g.roundRect(w.x + w.w * a, w.y, w.w * (b - a), w.h, 14); g.fill(); } };
  const map = canvasTexture(W, H, g => {
    const r = rng(seed + 50);
    g.fillStyle = "#3f5260"; g.fillRect(0, 0, W, H);
    g.fillStyle = "#2a363f"; g.fillRect(0, 0, W, 74);
    g.fillStyle = "#8f959391"; g.fillRect(0, 292, W, 9);
    g.fillStyle = "#8c2a2c"; g.fillRect(0, 308, W, 46);
    g.fillStyle = "#20292f"; g.fillRect(0, 440, W, 72);
    for (const w of wins) {
      if (w.door) { g.strokeStyle = "rgba(10,13,15,.9)"; g.lineWidth = 5; g.strokeRect(w.x - 14, 78, w.w + 28, 400); g.beginPath(); g.moveTo(w.x + w.w / 2, 78); g.lineTo(w.x + w.w / 2, 478); g.stroke(); }
      g.fillStyle = "rgba(9,12,14,.9)"; g.beginPath(); g.roundRect(w.x - 8, w.y - 8, w.w + 16, w.h + 16, 20); g.fill();
      pane(g, w, "#10181d");
    }
    for (let x = 0; x < W; x += 34) { g.fillStyle = "rgba(170,180,184,.22)"; g.fillRect(x, 84, 3, 3); g.fillRect(x, 430, 3, 3); }
    grime(g, W, H, r, 420, "12,14,15"); grime(g, W, H, r, 130, "104,58,34"); grime(g, W, H, r, 60, "170,178,180");
    for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(92,54,34,${.2 + r() * .4})`; const x = r() * W, y = 280 + r() * 220; g.beginPath(); g.ellipse(x, y, 3 + r() * 20, 2 + r() * 8, 0, 0, 7); g.fill(); }
  });
  const glow = canvasTexture(W, H, g => {
    const r = rng(seed + 90);
    g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
    for (const w of wins) {
      if (!w.on) { pane(g, w, "#05080a"); continue; }
      const c = w.tone > .84 ? ["#a7b9b6", "#40524f"] : ["#ffcf86", "#8a5420"];
      const gr = g.createLinearGradient(0, w.y, 0, w.y + w.h); gr.addColorStop(0, c[0]); gr.addColorStop(1, c[1]);
      pane(g, w, gr);
      g.save(); g.beginPath(); g.rect(w.x, w.y, w.w, w.h); g.clip();
      g.fillStyle = "rgba(20,12,6,.78)"; // seat backs, straps and curtains, no people
      if (!w.door) { for (let s = 0; s < 3; s++) g.fillRect(w.x + 12 + s * 56, w.y + w.h - 36, 38, 40); for (let s = 0; s < 4; s++) { g.fillRect(w.x + 22 + s * 42, w.y, 3, 26); g.beginPath(); g.arc(w.x + 23 + s * 42, w.y + 33, 7, 0, 7); g.lineWidth = 3; g.strokeStyle = "rgba(20,12,6,.8)"; g.stroke(); } if (w.split > .6) g.fillRect(w.x, w.y, w.w * .3, w.h); }
      g.restore();
      for (let i = 0; i < 14; i++) { g.fillStyle = `rgba(0,0,0,${r() * .3})`; g.fillRect(w.x + r() * w.w, w.y, 2 + r() * 14, w.h); }
    }
  });
  return { map, glow };
}

const numberCache = new Map();
function numberTexture(n) {
  if (!numberCache.has(n)) numberCache.set(n, canvasTexture(256, 160, (g, w, h) => {
    const r = rng(n + 3);
    g.font = "800 168px 'Big Shoulders Display', Impact, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillStyle = "#d9d5c7"; g.fillText(String(n + 1).padStart(2, "0"), w / 2, h / 2 + 10);
    g.globalCompositeOperation = "destination-out";
    for (let i = 0; i < 220; i++) { g.fillStyle = `rgba(0,0,0,${r() * .8})`; g.fillRect(r() * w, r() * h, 1 + r() * 9, 1 + r() * 3); }
  }));
  return numberCache.get(n);
}

export class Train {
  constructor() {
    this.group = new THREE.Group();
    const { L, W, GAP, FLOOR, GROUND } = COACH;
    const roof = roofMaps();
    this.glow = glowTexture();
    this.mats = {
      roof: new THREE.MeshStandardMaterial({ map: roof.col, roughnessMap: roof.rough, roughness: 1, metalness: .55, bumpMap: roof.bump, bumpScale: 1.6, envMapIntensity: 1.5 }),
      sides: [0, 1, 2].map(i => { const s = sideMaps(20 + i * 7, [.85, .5, .7][i]); return new THREE.MeshStandardMaterial({ map: s.map, emissiveMap: s.glow, emissive: 0xffffff, emissiveIntensity: 1.5, roughness: .42, metalness: .35 }); }),
      dark: new THREE.MeshStandardMaterial({ color: 0x15191c, roughness: .8, metalness: .4 }),
      metal: new THREE.MeshStandardMaterial({ color: 0x59646a, roughness: .45, metalness: .65 }),
      lamp: new THREE.MeshBasicMaterial({ color: 0xff2a22, toneMapped: false }),
      halo: new THREE.SpriteMaterial({ map: this.glow, color: 0xe0231c, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
      spill: new THREE.MeshBasicMaterial({ map: this.glow, color: 0xffa648, transparent: true, opacity: .16, depthWrite: false, blending: THREE.AdditiveBlending }),
    };
    const roofG = roofGeometry();
    const sideH = -.3 - FLOOR;
    const sideF = new THREE.PlaneGeometry(L, sideH).translate(0, -.3 - sideH / 2, W / 2 + .07);
    const sideB = new THREE.PlaneGeometry(L, sideH).rotateY(Math.PI).translate(0, -.3 - sideH / 2, -W / 2 - .07);
    const sideG = mergeGeometries([sideF, sideB]);

    // Everything dark: end walls, under-frame, bogies, bellows, couplers, grilles.
    const dark = [box(.05, sideH, W + .1, -L / 2 + .02, -.3 - sideH / 2, 0), box(.05, sideH, W + .1, L / 2 - .02, -.3 - sideH / 2, 0), box(.05, .3, W - .1, -L / 2 + .02, -.22, 0), box(.05, .3, W - .1, L / 2 - .02, -.22, 0),
      box(L - .6, .4, W - .5, 0, FLOOR - .18, 0), box(3, .55, W - .7, 0, FLOOR - .5, 0)];
    for (const bx of [-L / 2 + 2.3, L / 2 - 2.3]) {
      dark.push(box(3, .32, .22, bx, GROUND + .85, W / 2 - .35), box(3, .32, .22, bx, GROUND + .85, -W / 2 + .35));
      for (const wx of [-.95, .95]) for (const z of [W / 2 - .55, -W / 2 + .55]) { const c = new THREE.CylinderGeometry(.48, .48, .14, 20).rotateX(Math.PI / 2); c.translate(bx + wx, GROUND + .62, z); dark.push(c); }
    }
    for (let k = 0; k < 6; k++) { const s = k % 2 ? 0 : .1; dark.push(box(GAP / 6 + .01, 2.1 + s, 1.3 + s, L / 2 + GAP * (k + .5) / 6, FLOOR + 1.1, 0)); }
    dark.push(box(GAP, .16, .22, L / 2 + GAP / 2, FLOOR - .32, 0), box(GAP, .09, .09, L / 2 + GAP / 2, -.75, 1.05), box(GAP, .09, .09, L / 2 + GAP / 2, -.75, -1.05));
    const darkG = mergeGeometries(dark.map(g => { const c = g.index ? g.toNonIndexed() : g; return c; }));

    // Roof furniture sits along the far edge so the running line stays clear.
    const variants = [0, 1, 2].map(v => {
      const m = [], d = [], r = rng(70 + v);
      const vent = (x, z, w, h, dep) => { m.push(box(w, h, dep, x, h / 2 - .1, z)); for (let i = 0; i < 5; i++) d.push(box(w * .84, .025, .03, x, h * .16 + i * h * .13, z + dep / 2 + .005)); d.push(box(w * .8, .03, dep * .7, x, h - .09, z)); };
      if (v === 0) { vent(-3.1, -1.05, 1.9, .5, .85); vent(2.7, -1.05, 1.2, .42, .8); }
      if (v === 1) { vent(.2, -1.05, 2.6, .55, .85); for (const x of [-4.2, 4]) { const c = new THREE.CylinderGeometry(.3, .36, .4, 14); c.translate(x, .1, -1.05); m.push(c.toNonIndexed()); } }
      if (v === 2) { vent(-1.8, -1.05, 1.3, .42, .8); vent(3.6, -1.05, 1.5, .5, .85); const c = new THREE.CylinderGeometry(.05, .05, 3.4, 6).rotateZ(Math.PI / 2); c.translate(-4, .06, -1.1); d.push(c); }
      for (const z of [-W / 2 + .1, W / 2 - .1]) { m.push(box(L - 1.2, .035, .035, 0, .06, z)); for (let x = -5; x <= 5; x += 2) m.push(box(.035, .2, .035, x, -.03, z)); }
      for (const s of [-1, 1]) m.push(box(.16, .1, .2, s * (L / 2 - .2), 0, -W / 2 + .3), box(.16, .1, .2, s * (L / 2 - .2), 0, W / 2 - .3));
      const flat = a => mergeGeometries(a.map(g => g.index ? g.toNonIndexed() : g));
      return { metal: flat(m), dark: flat(d) };
    });
    const lampG = mergeGeometries([[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b]) => box(.1, .1, .12, a * (L / 2 - .2), .1, b * (W / 2 - .3))));
    const tailG = mergeGeometries([box(.08, .26, .5, -L / 2 - .04, -.85, 1.05), box(.08, .26, .5, -L / 2 - .04, -.85, -1.05)]);
    const numRoof = new THREE.PlaneGeometry(1.5, .95).rotateX(-Math.PI / 2);
    const numSide = new THREE.PlaneGeometry(.95, .6);

    this.coaches = Array.from({ length: POOL }, () => {
      const g = new THREE.Group();
      const add = (geo, mat, cast = false, recv = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = recv; g.add(m); return m; };
      add(roofG, this.mats.roof); const side = add(sideG, this.mats.sides[0]); add(darkG, this.mats.dark);
      const fm = add(variants[0].metal, this.mats.metal, true), fd = add(variants[0].dark, this.mats.dark);
      add(lampG, this.mats.lamp, false, false);
      const halos = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([a, b]) => { const s = new THREE.Sprite(this.mats.halo); s.position.set(a * (L / 2 - .2), .14, b * (W / 2 - .3)); s.scale.setScalar(.9); g.add(s); return s; });
      const nm = new THREE.MeshStandardMaterial({ transparent: true, roughness: .7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false });
      const n1 = add(numRoof, nm); n1.position.set(-L / 2 + 1.55, .012, .1);
      const n2 = add(numSide, nm); n2.position.set(-L / 2 + 1.05, -2.15, W / 2 + .085); n2.position.x = 0; n2.position.y = -2.42;
      const tail = add(tailG, this.mats.lamp, false, false);
      const tailHalos = [1.05, -1.05].map(z => { const s = new THREE.Sprite(this.mats.halo); s.position.set(-L / 2 - .25, -.85, z); s.scale.setScalar(2.6); g.add(s); return s; });
      const sp = new THREE.Mesh(new THREE.PlaneGeometry(L * 1.25, 5).rotateX(-Math.PI / 2), this.mats.spill); sp.position.set(0, GROUND + .06, W / 2 + 1.9); g.add(sp);
      this.group.add(g);
      return { g, side, fm, fd, nm, tail, tailHalos, halos, index: null, setIndex: null };
    });
    this.variants = variants;
    this.focus = null;
    this.setFocus(0);
  }

  setFocus(i) {
    const first = Math.max(0, Math.round(i) - 3);
    if (first === this.focus) return;
    this.focus = first;
    for (let k = first; k < first + POOL; k++) {
      const c = this.coaches[mod(k, POOL)];
      if (c.index === k) continue;
      c.index = k; c.g.position.x = coachX(k);
      const v = [0, 1, 2, 1, 0, 2, 2][k % 7];
      c.side.material = this.mats.sides[(k * 2 + 1) % 3];
      c.fm.geometry = this.variants[v].metal; c.fd.geometry = this.variants[v].dark;
      c.nm.map = numberTexture(k); c.nm.needsUpdate = true;
      const rear = k === 0; c.tail.visible = rear; c.tailHalos.forEach(s => s.visible = rear);
    }
  }

  /** Suspension offset for coach i: shared by the coach and whoever stands on it. */
  sway(i, t, speed) { const a = speed / 30; return (Math.sin(t * 7.3 + i * 1.7) * .012 + Math.sin(t * 2.1 + i * 2.6) * .02) * a; }

  update(t, speed, alarm) {
    for (const c of this.coaches) { c.g.position.y = this.sway(c.index, t, speed); c.g.rotation.x = Math.sin(t * 1.7 + c.index) * .004 * speed / 30; }
    const beat = alarm > 0 ? .35 + .65 * Math.max(0, Math.sin(t * Math.PI * 2 * (1.5 + alarm))) : .3;
    this.mats.lamp.color.setRGB(1.5 * beat + .3, .09 * beat + .02, .07 * beat + .02);
    this.mats.halo.opacity = alarm > 0 ? beat : .32 + .1 * Math.sin(t * 3);
    this.mats.sides.forEach((m, i) => { m.emissiveIntensity = 1.5 * (Math.sin(t * 23 + i * 9) * Math.sin(t * 3.1 + i * 4) > .93 ? .45 : 1); });
  }

  retexture() { numberCache.forEach(t => t.dispose()); numberCache.clear(); for (const c of this.coaches) { c.nm.map = numberTexture(c.index); c.nm.needsUpdate = true; } }
}

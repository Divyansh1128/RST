// Passengers: original low-poly humans built in code as one skinned mesh each
// (vertex colours, 21 bones). Seven looks, so nobody in a room is a duplicate.
import * as THREE from "three";
import { clamp, lerp, rng } from "./util.js";

// name: [parent, x, y, z] in the bind pose. Model faces +z, feet at y = 0.
const RIG = {
  hips: [null, 0, .95, 0], spine: ["hips", 0, 1.08, 0], chest: ["spine", 0, 1.26, 0], neck: ["chest", 0, 1.475, 0], head: ["neck", 0, 1.56, .005],
  armL: ["chest", .185, 1.41, 0], foreL: ["armL", .235, 1.135, 0], handL: ["foreL", .265, .885, .015],
  armR: ["chest", -.185, 1.41, 0], foreR: ["armR", -.235, 1.135, 0], handR: ["foreR", -.265, .885, .015],
  legL: ["hips", .092, .92, 0], shinL: ["legL", .1, .5, .01], footL: ["shinL", .105, .085, -.012],
  legR: ["hips", -.092, .92, 0], shinR: ["legR", -.1, .5, .01], footR: ["shinR", -.105, .085, -.012],
  tail1: ["hips", 0, 1.0, -.1], tail2: ["tail1", 0, .72, -.13], str1: ["neck", 0, 1.5, -.08], str2: ["str1", 0, 1.38, -.2],
};
export const BONES = Object.keys(RIG);
export const BI = Object.fromEntries(BONES.map((b, i) => [b, i]));
export const LEG = .84;

export const LOOKS = [
  { id: "parka",   key: "#c98a24", top: "#b57a22", trim: "#3a3227", legs: "#2c3136", shoe: "#17191b", skin: "#c99a78", hair: "#1d1916", style: "short", hem: .82, flare: .03, hood: true, pack: null, h: 1.02, w: 1.06 },
  { id: "coat",    key: "#a8333a", top: "#8e2a31", trim: "#5a1a1f", legs: "#1d2023", shoe: "#2b211d", skin: "#e0b795", hair: "#2a1b15", style: "bob", hem: .52, flare: .09, scarf: "#d2cbbb", h: .97, w: .93 },
  { id: "worker",  key: "#5f87a0", top: "#4a6b80", trim: "#d0a040", legs: "#4a6b80", shoe: "#241f1b", skin: "#8d6146", hair: "#141210", style: "cap", hem: .9, flare: .012, stripe: "#d8b45a", h: 1.05, w: 1.1 },
  { id: "runner",  key: "#6f9a72", top: "#54785a", trim: "#d9d5c7", legs: "#22282a", shoe: "#b9b4a6", skin: "#b88562", hair: "#231a14", style: "pony", hem: .9, flare: .008, pack: "#2c3330", h: .98, w: .92 },
  { id: "suit",    key: "#c9c3b3", top: "#b9b3a3", trim: "#5b2226", legs: "#5e5c55", shoe: "#1a1715", skin: "#dcae8c", hair: "#77726a", style: "swept", hem: .8, flare: .015, tie: "#7c2529", h: 1.04, w: .99 },
  { id: "hoodie",  key: "#7d7f9c", top: "#5a5d74", trim: "#2a2c36", legs: "#6e6a5e", shoe: "#c5bfae", skin: "#d6a684", hair: "#0f0f11", style: "hoodup", hem: .86, flare: .012, h: .95, w: .96 },
  { id: "poncho",  key: "#c2683a", top: "#a4552f", trim: "#e0b26a", legs: "#33363a", shoe: "#3b2a20", skin: "#6f4a35", hair: "#0d0b0a", style: "bun", hem: .7, flare: .13, poncho: true, h: .99, w: .97 },
];

class Builder {
  constructor() { this.p = []; this.c = []; this.si = []; this.sw = []; this.i = []; this.col = new THREE.Color(); }
  vert(x, y, z, color, w) {
    this.p.push(x, y, z); this.col.set(color); this.c.push(this.col.r, this.col.g, this.col.b);
    const a = Object.entries(w).filter(e => e[1] > .001).sort((m, n) => n[1] - m[1]).slice(0, 4); const s = a.reduce((k, e) => k + e[1], 0);
    for (let k = 0; k < 4; k++) { this.si.push(a[k] ? BI[a[k][0]] : 0); this.sw.push(a[k] ? a[k][1] / s : 0); }
    return this.p.length / 3 - 1;
  }
  /** Stack of ellipses. ring: {y, x, z, rx, rz, w, c, sq} ; w may be fn(angle). */
  loft(rings, color, seg = 14, caps = true) {
    const rows = rings.map(r => Array.from({ length: seg }, (_, k) => {
      const a = k / seg * Math.PI * 2, e = r.sq || 1, cx = Math.cos(a), sz = Math.sin(a);
      const px = Math.sign(cx) * Math.abs(cx) ** e * r.rx, pz = Math.sign(sz) * Math.abs(sz) ** e * r.rz;
      return this.vert((r.x || 0) + px, r.y + (r.dy ? r.dy(a) : 0), (r.z || 0) + pz, (typeof r.c === "function" ? r.c(a) : r.c) || color, typeof r.w === "function" ? r.w(a) : r.w);
    }));
    const up = rings.at(-1).y > rings[0].y;
    for (let j = 0; j < rows.length - 1; j++) for (let k = 0; k < seg; k++) {
      const a = rows[j][k], b = rows[j][(k + 1) % seg], c = rows[j + 1][k], d = rows[j + 1][(k + 1) % seg];
      up ? this.i.push(a, c, b, b, c, d) : this.i.push(a, b, c, b, d, c);
    }
    if (caps) for (const [row, r, flip] of [[rows[0], rings[0], up], [rows.at(-1), rings.at(-1), !up]]) {
      const m = this.vert(r.x || 0, r.y, r.z || 0, (typeof r.c === "function" ? r.c(0) : r.c) || color, typeof r.w === "function" ? r.w(0) : r.w);
      for (let k = 0; k < seg; k++) flip ? this.i.push(m, row[k], row[(k + 1) % seg]) : this.i.push(m, row[(k + 1) % seg], row[k]);
    }
  }
  ball(cx, cy, cz, rx, ry, rz, color, w, { seg = 14, rows = 10, f = null } = {}) {
    const base = this.p.length / 3;
    for (let j = 0; j <= rows; j++) for (let k = 0; k <= seg; k++) {
      const th = j / rows * Math.PI, ph = k / seg * Math.PI * 2; let d = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)], s = f ? f(d) : [1, 1, 1];
      if (typeof s === "number") s = [s, s, s];
      this.vert(cx + d[0] * rx * s[0], cy + d[1] * ry * s[1], cz + d[2] * rz * s[2], typeof color === "function" ? color(d) : color, w);
    }
    for (let j = 0; j < rows; j++) for (let k = 0; k < seg; k++) { const a = base + j * (seg + 1) + k, b = a + seg + 1; this.i.push(a, a + 1, b, b, a + 1, b + 1); }
  }
  slab(cx, cy, cz, w, h, d, color, wt, seg = 10) { const r = (y, k) => ({ y, x: cx, z: cz, rx: w / 2 * k, rz: d / 2 * k, w: wt, sq: .35 }); this.loft([r(cy - h / 2, .86), r(cy - h / 2 + .02, 1), r(cy + h / 2 - .03, 1), r(cy + h / 2, .84)], color, seg * 2); }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(this.si, 4)); g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(this.sw, 4));
    g.setIndex(this.i); g.computeVertexNormals(); return g;
  }
}
const shade = (c, k) => "#" + new THREE.Color(c).multiplyScalar(k).getHexString();

function buildGeometry(L) {
  const b = new Builder(), W = L.w, top = L.top, dk = shade(top, .72);
  const front = a => Math.sin(a) > .93; // narrow strip at +z, for zips, ties and shirts
  // Torso
  const open = L.tie ? a => (Math.sin(a) > .985 ? L.tie : Math.sin(a) > .9 ? "#e4dfd2" : top) : a => (Math.sin(a) > .985 ? (L.stripe ? dk : L.trim) : top);
  b.loft([
    { y: .9, rx: .15 * W, rz: .108, w: { hips: 1 }, c: L.legs }, { y: .99, rx: .158 * W, rz: .115, w: { hips: .8, spine: .2 }, c: dk }, { y: 1.08, rx: .155 * W, rz: .115, w: { hips: .4, spine: .6 }, c: open },
    { y: 1.17, rx: .162 * W, rz: .12, w: { spine: .6, chest: .4 }, c: open }, ...(L.stripe ? [[1.215, open], [1.22, L.stripe], [1.262, L.stripe], [1.267, open]].map(([y, c]) => ({ y, rx: .176 * W, rz: .127, w: { chest: .8, spine: .2 }, c })) : []), { y: 1.28, rx: .182 * W, rz: .128, w: { chest: 1 }, c: open }, { y: 1.315, rx: .188 * W, rz: .128, w: { chest: 1 }, c: open },
    { y: 1.38, rx: .19 * W, rz: .12, w: { chest: 1 }, c: open }, { y: 1.43, rx: .158 * W, rz: .104, w: { chest: 1 }, c: open }, { y: 1.47, rx: .085, rz: .08, w: { chest: .7, neck: .3 }, c: L.trim },
  ], top, 20);
  // Hem: coat skirts hang from the hips and trail in the wind.
  if (L.hem < .9) {
    const n = 6, rings = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, y = lerp(1.06, L.hem, t), f = L.flare * t;
      rings.push({ y, rx: .162 * W + f + .012, rz: .12 + f + .012, c: t > .93 ? dk : open, w: a => {
        const back = clamp(-Math.sin(a) * 1.2 + .1), side = Math.cos(a), drop = clamp((1.0 - y) / .4);
        const o = { hips: 1 - drop * .85, tail1: back * drop * (y > .75 ? 1 : .5), tail2: back * drop * (y > .75 ? 0 : .6) };
        o[side > 0 ? "legL" : "legR"] = (1 - back) * drop * .8; return o;
      } });
    }
    b.loft(rings, top, 24, false);
    b.loft(rings.map(r => ({ ...r, rx: r.rx - .008, rz: r.rz - .008, c: shade(top, .35) })).reverse(), top, 24, false);
  }
  if (L.poncho) b.loft([{ y: 1.49, rx: .08, rz: .08, w: { chest: 1 } }, { y: 1.43, rx: .2, rz: .13, w: { chest: 1 } }, { y: 1.3, rx: .285, rz: .17, w: { chest: .8, spine: .2 }, c: L.trim }, { y: 1.27, rx: .295, rz: .175, w: { chest: .8, spine: .2 } }, { y: 1.08, rx: .33, rz: .2, w: { chest: .5, spine: .5 } }, { y: 1.05, rx: .33, rz: .2, w: { chest: .5, spine: .5 }, c: L.trim }], top, 22, false);
  // Arms and hands
  for (const [s, S] of [[1, "L"], [-1, "R"]]) {
    const A = "arm" + S, F = "fore" + S, H = "hand" + S, slim = W;
    b.loft([
      { y: 1.445, x: s * .155 * W, rx: .05, rz: .062, w: { chest: .8, [A]: .2 } }, { y: 1.405, x: s * .19 * W, rx: .062, rz: .068, w: { chest: .35, [A]: .65 } }, { y: 1.33, x: s * .203 * W, rx: .056 * slim, rz: .062, w: { [A]: 1 } },
      { y: 1.21, x: s * .222, rx: .05 * slim, rz: .055, w: { [A]: 1 } }, { y: 1.165, x: s * .23, rx: .049, rz: .054, w: { [A]: .75, [F]: .25 } }, { y: 1.135, x: s * .235, rx: .049, rz: .053, w: { [A]: .5, [F]: .5 } }, { y: 1.1, x: s * .24, rx: .048, rz: .051, w: { [A]: .2, [F]: .8 } },
      { y: 1.0, x: s * .252, z: .006, rx: .043, rz: .046, w: { [F]: 1 } }, { y: .985, x: s * .253, z: .006, rx: .043, rz: .046, w: { [F]: 1 } }, { y: .905, x: s * .262, z: .012, rx: .04, rz: .043, w: { [F]: 1 }, c: L.trim }, { y: .89, x: s * .263, z: .012, rx: .034, rz: .036, w: { [F]: .5, [H]: .5 }, c: L.trim },
    ], top, 12);
    b.loft([{ y: .9, x: s * .264, z: .013, rx: .022, rz: .028, w: { [H]: 1 } }, { y: .86, x: s * .268, z: .018, rx: .024, rz: .04, w: { [H]: 1 } }, { y: .82, x: s * .268, z: .022, rx: .022, rz: .04, w: { [H]: 1 } }, { y: .775, x: s * .264, z: .022, rx: .015, rz: .03, w: { [H]: 1 } }], L.skin, 9);
    b.ball(s * .256, .845, .058, .013, .032, .014, L.skin, { [H]: 1 }, { seg: 6, rows: 5 });
    // Legs and shoes
    const T = "leg" + S, K = "shin" + S, Q = "foot" + S, lg = L.legs;
    b.loft([
      { y: .965, x: s * .07, rx: .085, rz: .1, w: { hips: 1 } }, { y: .9, x: s * .085, rx: .09 * W, rz: .102, w: { hips: .5, [T]: .5 } }, { y: .8, x: s * .092, rx: .082 * W, rz: .09, w: { [T]: 1 } }, { y: .65, x: s * .097, rx: .068 * W, rz: .074, w: { [T]: 1 } },
      { y: .54, x: s * .1, z: .005, rx: .058, rz: .063, w: { [T]: .75, [K]: .25 } }, { y: .5, x: s * .1, z: .008, rx: .057, rz: .062, w: { [T]: .5, [K]: .5 } }, { y: .45, x: s * .101, z: .004, rx: .055, rz: .06, w: { [T]: .2, [K]: .8 } },
      { y: .34, x: s * .103, z: -.012, rx: .053, rz: .062, w: { [K]: 1 } }, { y: .31, x: s * .103, z: -.012, rx: .053, rz: .061, w: { [K]: 1 } }, { y: .13, x: s * .105, z: -.012, rx: .046, rz: .05, w: { [K]: 1 } }, { y: .1, x: s * .105, z: -.012, rx: .047, rz: .052, w: { [K]: .6, [Q]: .4 } },
    ], lg, 12);
    b.loft([{ y: 0, x: s * .107, z: .045, rx: .049, rz: .128, w: { [Q]: 1 }, sq: .7, c: shade(L.shoe, .5) }, { y: .024, x: s * .107, z: .045, rx: .051, rz: .131, w: { [Q]: 1 }, sq: .7, c: shade(L.shoe, .6) }, { y: .03, x: s * .107, z: .043, rx: .047, rz: .124, w: { [Q]: 1 }, sq: .8 }, { y: .065, x: s * .106, z: .024, rx: .045, rz: .098, w: { [Q]: 1 } }, { y: .105, x: s * .105, z: -.01, rx: .042, rz: .052, w: { [Q]: .8, [K]: .2 } }, { y: .13, x: s * .105, z: -.012, rx: .04, rz: .046, w: { [K]: .7, [Q]: .3 } }], L.shoe, 14);
  }
  // Neck and head
  b.loft([{ y: 1.44, rx: .055, rz: .056, w: { neck: 1 } }, { y: 1.56, z: .008, rx: .048, rz: .053, w: { neck: .5, head: .5 } }, { y: 1.6, z: .012, rx: .046, rz: .055, w: { head: 1 } }], L.skin, 12);
  const hy = 1.665, hd = { head: 1 };
  const skull = d => { const jaw = d[1] < 0 ? 1 - .3 * Math.abs(d[1]) ** 1.4 : 1, chin = d[1] < -.3 && d[2] > 0 ? 1.07 : 1; return [jaw, 1, jaw * chin * (d[2] < 0 ? 1.04 : .96)]; };
  b.ball(0, hy, .012, .088, .122, .1, L.skin, hd, { seg: 20, rows: 16, f: skull });
  b.ball(0, hy - .012, .112, .012, .026, .017, shade(L.skin, .97), hd, { seg: 8, rows: 6 });
  for (const s of [1, -1]) {
    b.ball(s * .034, hy + .013, .093, .015, .0085, .007, "#ece8df", hd, { seg: 8, rows: 6 }); b.ball(s * .034, hy + .013, .0985, .0075, .0085, .004, "#14110f", hd, { seg: 8, rows: 6 });
    b.ball(s * .036, hy + .036, .092, .021, .0055, .009, L.hair, hd, { seg: 8, rows: 5 }); b.ball(s * .09, hy - .002, .004, .012, .025, .017, shade(L.skin, .92), hd, { seg: 8, rows: 6 });
  }
  b.ball(0, hy - .055, .097, .021, .0045, .006, shade(L.skin, .55), hd, { seg: 8, rows: 5 });
  // Hair and headwear
  const r = rng(L.id.length * 97), hr = L.hair, hair = (line, low, vol) => b.ball(0, hy + .008, .004, .096 * vol, .13 * vol, .108 * vol, d => Math.sin(d[0] * 19 + d[2] * 11) > .4 ? shade(hr, 1.35) : hr, hd, { seg: 24, rows: 18, f: d => (d[2] > .28 && d[1] < line + d[0] * .18) || d[1] < low ? .8 : 1 + .035 * Math.sin(d[0] * 17 + d[1] * 9) });
  if (L.style === "short") { hair(.55, -.35, 1); for (let i = 0; i < 9; i++) b.ball((r() - .5) * .13, hy + .105 + r() * .025, (r() - .35) * .13, .03, .022, .036, hr, hd, { seg: 7, rows: 5 }); }
  if (L.style === "swept") { hair(.5, -.3, 1); b.ball(.01, hy + .105, .05, .08, .035, .062, hr, hd, { seg: 12, rows: 8 }); b.slab(0, hy + .013, .101, .1, .026, .012, "#1c1d1f", hd); }
  if (L.style === "bob") { hair(.42, -.72, 1.06); b.ball(0, hy - .04, -.045, .1, .1, .075, hr, hd, { seg: 14, rows: 10 }); for (const s of [1, -1]) b.ball(s * .083, hy - .03, .03, .024, .1, .046, hr, hd, { seg: 8, rows: 8 }); b.ball(0, hy + .07, .083, .072, .034, .028, hr, hd, { seg: 12, rows: 6 }); }
  if (L.style === "pony") { hair(.5, -.42, 1); b.loft([{ y: 1.735, z: -.1, rx: .03, rz: .03, w: { head: 1 } }, { y: 1.68, z: -.15, rx: .038, rz: .036, w: { str1: 1 } }, { y: 1.56, z: -.175, rx: .034, rz: .032, w: { str1: .6, str2: .4 } }, { y: 1.42, z: -.18, rx: .012, rz: .012, w: { str2: 1 } }], hr, 9); b.ball(0, 1.735, -.095, .034, .02, .03, L.trim, hd, { seg: 9, rows: 6 }); }
  if (L.style === "bun") { hair(.5, -.45, 1); b.ball(0, hy + .14, -.045, .052, .047, .052, hr, hd, { seg: 12, rows: 9 }); }
  if (L.style === "cap") { hair(.9, -.4, .985); b.ball(0, hy + .035, .004, .105, .108, .117, L.trim, hd, { seg: 20, rows: 14, f: d => d[1] < .12 ? [1, .12 / Math.max(.12, Math.abs(d[1])) * (d[1] < 0 ? -.9 : 1), 1] : 1 }); b.loft([{ y: hy + .042, z: .125, rx: .076, rz: .062, w: hd }, { y: hy + .056, z: .12, rx: .078, rz: .062, w: hd }], shade(L.trim, .6), 14); }
  if (L.style === "hoodup") { hair(.45, -.3, .98); b.ball(0, hy + .003, -.012, .118, .148, .128, d => d[2] > .5 ? shade(top, .4) : top, hd, { seg: 24, rows: 18, f: d => d[2] > .5 && Math.hypot(d[0], d[1] * .9) < .83 ? [1, 1, .1] : 1 }); b.loft([{ y: 1.46, rx: .11, rz: .1, w: { chest: 1 } }, { y: 1.52, z: -.01, rx: .118, rz: .115, w: { neck: 1 } }, { y: 1.58, z: -.02, rx: .1, rz: .1, w: { head: 1 } }], top, 16, false); }
  if (L.hood) { b.ball(0, 1.485, -.085, .135, .07, .085, dk, { chest: 1 }, { seg: 16, rows: 10 }); b.loft([{ y: 1.45, rx: .1, rz: .095, w: { chest: 1 } }, { y: 1.535, rx: .088, rz: .086, w: { neck: 1 } }, { y: 1.54, rx: .075, rz: .073, w: { neck: 1 } }], L.trim, 16, false); }
  if (L.scarf) { b.loft([{ y: 1.45, rx: .1, rz: .094, w: { chest: .6, neck: .4 } }, { y: 1.48, z: .005, rx: .108, rz: .104, w: { neck: 1 } }, { y: 1.53, z: .005, rx: .1, rz: .096, w: { neck: 1 } }, { y: 1.55, rx: .078, rz: .076, w: { neck: 1 } }], L.scarf, 16); b.loft([{ y: 1.51, x: .04, z: -.09, rx: .045, rz: .016, w: { neck: 1 } }, { y: 1.4, x: .045, z: -.15, rx: .05, rz: .012, w: { str1: 1 } }, { y: 1.22, x: .05, z: -.175, rx: .052, rz: .011, w: { str2: 1 } }, { y: 1.02, x: .05, z: -.18, rx: .055, rz: .01, w: { str2: 1 } }], L.scarf, 8); }
  if (L.pack) { b.slab(0, 1.24, -.185, .27, .36, .15, L.pack, { chest: 1 }); b.slab(0, 1.17, -.268, .19, .15, .04, shade(L.pack, 1.5), { chest: 1 }); for (const s of [1, -1]) b.slab(s * .105, 1.3, .118, .035, .24, .022, L.pack, { chest: 1 }, 5); }
  return b.geometry();
}

const geos = new Map();
export function makeBody(look) {
  const L = LOOKS[look % LOOKS.length];
  if (!geos.has(L.id)) geos.set(L.id, buildGeometry(L));
  const bones = {}, list = [];
  for (const n of BONES) {
    const [par, x, y, z] = RIG[n], bn = new THREE.Bone(), p = par ? RIG[par] : null; bn.name = n;
    bn.position.set(x - (p ? p[1] : 0), y - (p ? p[2] : 0), z - (p ? p[3] : 0)); if (par) bones[par].add(bn); bones[n] = bn; list.push(bn);
  }
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .68, metalness: .04, transparent: false });
  mat.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace("#include <opaque_fragment>", "float rimF = pow(1. - saturate(dot(normalize(vViewPosition), normal)), 2.6); outgoingLight += diffuseColor.rgb * rimF * vec3(.75,.92,1.05) * 1.1 + rimF * vec3(.05,.065,.075);\n#include <opaque_fragment>"); };
  const mesh = new THREE.SkinnedMesh(geos.get(L.id), mat); mesh.add(bones.hips); mesh.bind(new THREE.Skeleton(list)); mesh.castShadow = true; mesh.frustumCulled = false; mesh.scale.setScalar(L.h);
  return { mesh, bones: list, L };
}

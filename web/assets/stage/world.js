// Everything that moves past the train: city, track, lamps, tunnels, weather and sky.
// Scenery is driven only by `scroll` (distance travelled), never by game state.
import * as THREE from "three";
import { mergeGeometries } from "../vendor/BufferGeometryUtils.js";
import { COACH } from "./train.js";
import { box, canvasTexture, clamp, glowTexture, lerp, mod, rng, smooth } from "./util.js";

const G = COACH.GROUND, TRACKS = [0, -5.2, 5.6], SPAN = 720, LAMP_GAP = 38;
const NIGHT = { fog: new THREE.Color("#26343d"), top: new THREE.Color("#0b1014"), hor: new THREE.Color("#566c78"), key: new THREE.Color("#a9c4d6"), amb: new THREE.Color("#5d7685") };
const DAWN = { fog: new THREE.Color("#8a6f63"), top: new THREE.Color("#3d5566"), hor: new THREE.Color("#f0a860"), key: new THREE.Color("#ffc58a"), amb: new THREE.Color("#a99c96") };

const CITY_VERT = `
  attribute float aSeed; varying vec3 vP; varying vec3 vN; varying float vSeed; varying float vDist; varying float vWy;
  void main() { vec3 s = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
    vP = position * s; vN = normal; vSeed = aSeed; vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.); vWy = w.y; vec4 mv = viewMatrix * w; vDist = -mv.z; gl_Position = projectionMatrix * mv; }`;
const CITY_FRAG = `
  uniform vec3 uFog; uniform float uDensity, uFlash, uDawn, uTime; uniform vec3 uHor;
  varying vec3 vP; varying vec3 vN; varying float vSeed; varying float vDist; varying float vWy;
  float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1)) + vSeed * 17.) * 43758.5453); }
  void main() {
    vec2 q = abs(vN.x) > .5 ? vP.zy : vP.xy; float side = abs(vN.z) > .5 ? 1. : .62;
    vec3 c = mix(vec3(.045, .058, .066), vec3(.085, .1, .108), fract(vSeed * 7.3)) * side;
    c = mix(c, vec3(.3, .22, .18) * side, uDawn * .7);
    if (vN.y < .5) {
      vec2 cell = vec2(1.0 + fract(vSeed * 3.1) * 1.5, 1.7 + fract(vSeed * 5.7) * .9); vec2 id = floor(q / cell), f = fract(q / cell);
      float aa = fwidth(q.x / cell.x) * 1.2; float w = smoothstep(.16, .16 + aa, f.x) * smoothstep(.84, .84 - aa, f.x) * step(.25, f.y) * step(f.y, .78);
      w *= smoothstep(1.1, .3, aa);
      float broken = step(.72, h(id + 9.)); c = mix(c, c * (broken > .5 ? .25 : .5), w);
      float lit = step(1. - .03 - .07 * step(.8, fract(vSeed * 11.)), h(id)); if (fract(vSeed * 23.) > .7) { w *= step(.5, fract(id.x * .5)); } c *= 1. - .3 * step(.93, fract(q.y / (cell.y * 4.)));
      vec3 warm = mix(vec3(1., .66, .32), vec3(.62, .78, .8), step(.8, h(id + 3.)));
      c += warm * w * lit * (.75 + .25 * sin(uTime * (1. + h(id) * 9.))) * (1. - uDawn * .7);
      c *= .8 + .2 * h(vec2(id.x, floor(q.y * 3.)));
    }
    c += uFlash * vec3(.3, .36, .42) * (vN.x < -.5 || vN.y > .5 ? 1. : .35);
    float fog = 1. - exp(-pow(vDist * uDensity, 1.5)); float low = exp(-max(0., vWy + 5.) * .09); fog = clamp(fog * .86 + low * .6 * smoothstep(20., 110., vDist), 0., .97);
    gl_FragColor = vec4(mix(c, uFog, fog), 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export class World {
  constructor(quality) {
    this.group = new THREE.Group(); this.scroll = 0; this.dawn = 0; this.flash = 0; this.tunnel = 0; this.t = 0;
    this.nextFlash = 9; this.platformAt = null; this.lampPhase = 0;
    this.fog = new THREE.FogExp2(NIGHT.fog.clone(), .0125);
    this.glow = glowTexture();
    this.haloMat = new THREE.SpriteMaterial({ map: this.glow, color: 0xffb765, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    this.concrete = new THREE.MeshStandardMaterial({ color: 0x4a5257, roughness: .85, metalness: .05 });
    this.iron = new THREE.MeshStandardMaterial({ color: 0x262d31, roughness: .6, metalness: .6 });
    this.lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.45, .7), toneMapped: false });
    this._sky(); this._lights(); this._ground(); this._city(); this._trackside(); this._structures(); this._platform(); this._weather(quality);
  }

  _sky() {
    this.skyU = { uTop: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uFlash: { value: 0 }, uDawn: { value: 0 }, uT: { value: 0 } };
    const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: this.skyU,
      vertexShader: "varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }",
      fragmentShader: `uniform vec3 uTop,uHor; uniform float uFlash,uDawn,uT; varying vec3 d;
        float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);} float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
        float fb(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*n(p);p=p*2.1+3.;a*=.5;}return s;}
        void main(){ vec3 v=normalize(d); float y=max(v.y,0.); vec2 q=v.xz/(y+.22); float c=fb(q*1.6+vec2(-uT*.03,0.)); float hz=pow(1.-y,5.);
          vec3 col=mix(uTop,uHor,hz); col=mix(col,col*.45+uHor*.12,smoothstep(.35,.8,c)*(1.-hz*.8));
          float sun=max(dot(v,normalize(vec3(.75,.05,-.65))),0.); col+=uDawn*(vec3(1.,.55,.22)*pow(sun,7.)*.6+vec3(1.6,1.2,.8)*smoothstep(.9975,.999,sun));
          col+=uFlash*vec3(.45,.53,.6)*(.35+c)*hz; gl_FragColor=vec4(col,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(420, 32, 20), m); this.sky.renderOrder = -10; this.group.add(this.sky);
  }

  _lights() {
    this.hemi = new THREE.HemisphereLight(0x5d7685, 0x14181a, 1.5);
    this.key = new THREE.DirectionalLight(0xa9c4d6, 2.3); this.key.castShadow = true;
    Object.assign(this.key.shadow.camera, { left: -13, right: 13, top: 10, bottom: -10, near: 1, far: 50 }); this.key.shadow.mapSize.set(1024, 1024); this.key.shadow.bias = -.0012; this.key.shadow.normalBias = .03;
    this.rim = new THREE.DirectionalLight(0x8fb1c4, 1.3);
    this.group.add(this.hemi, this.key, this.key.target, this.rim, this.rim.target);
    this.lampLights = [0, 1].map(() => { const l = new THREE.PointLight(0xffb060, 0, 30, 1.6); this.group.add(l); return l; });
    this.alarm = new THREE.PointLight(0xff2018, 0, 14, 1.5); this.group.add(this.alarm);
    this.spark = new THREE.PointLight(0xbfe0ff, 0, 22, 1.8); this.group.add(this.spark);
  }

  _ground() {
    // Ballast drawn already streaked along the direction of travel: cheap motion blur.
    const tex = blur => canvasTexture(1024, 512, (g, w, h) => {
      const r = rng(5); g.fillStyle = "#23292c"; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 5200; i++) { const l = blur ? 40 + r() * 240 : 3 + r() * 6; g.fillStyle = `rgba(${r() > .5 ? "104,114,118" : "8,10,12"},${blur ? .05 + r() * .1 : .15 + r() * .4})`; g.fillRect(r() * w - l / 2, r() * h, l, blur ? 1 + r() * 2.5 : 2 + r() * 4); }
    }, { repeat: [16, 14] });
    this.gSharp = tex(false); this.gBlur = tex(true);
    const mk = (map, o) => new THREE.MeshStandardMaterial({ map, color: 0x5b666c, roughness: .62, metalness: .15, envMapIntensity: .5, transparent: o, opacity: 1 });
    const geo = new THREE.PlaneGeometry(500, 320).rotateX(-Math.PI / 2);
    this.ground = new THREE.Mesh(geo, mk(this.gSharp, false)); this.ground.position.y = G;
    this.groundB = new THREE.Mesh(geo, mk(this.gBlur, true)); this.groundB.position.y = G + .012;
    this.ground.receiveShadow = true;
    const rails = []; for (const z of TRACKS) for (const s of [-.95, .95]) rails.push(box(500, .16, .09, 0, G + .12, z + s));
    this.rails = new THREE.Mesh(mergeGeometries(rails), new THREE.MeshStandardMaterial({ color: 0x9aa7ad, roughness: .22, metalness: .9 }));
    const N = 200; this.sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(.28, .1, 2.7), new THREE.MeshStandardMaterial({ color: 0x3b3a37, roughness: .9, transparent: true }), N * TRACKS.length);
    const m = new THREE.Matrix4(); TRACKS.forEach((z, k) => { for (let i = 0; i < N; i++) { m.setPosition((i - N / 2) * .75, G + .05, z); this.sleepers.setMatrixAt(k * N + i, m); } });
    this.sleepers.frustumCulled = false;
    this.group.add(this.ground, this.groundB, this.rails, this.sleepers);
  }

  _city() {
    this.cityU = { uFog: { value: this.fog.color }, uDensity: { value: .0125 }, uFlash: { value: 0 }, uDawn: { value: 0 }, uTime: { value: 0 }, uHor: this.skyU.uHor };
    const mat = new THREE.ShaderMaterial({ uniforms: this.cityU, vertexShader: CITY_VERT, fragmentShader: CITY_FRAG });
    const r = rng(77), items = [], thin = [];
    const row = (z0, z1, n, h0, h1, w0, w1) => { for (let i = 0; i < n; i++) {
      const x = (i + r() * .8) * SPAN / n, z = lerp(z0, z1, r()), w = lerp(w0, w1, r()), d = lerp(w0, w1, r()), h = lerp(h0, h1, r() ** 1.7), s = r(), ry = (r() - .5) * .25;
      items.push([x, h, z, w, d, s, ry]);
      if (r() > .45) items.push([x + (r() - .5) * w * .3, h + 2 + r() * h * .16, z, w * (.35 + r() * .3), d * .5, s, ry]);
      if (r() > .5) thin.push([x + (r() - .5) * w * .5, h + 3 + r() * 9, z, .22, .22, s, 0]);
      if (r() > .86) { const th = h + 16 + r() * 14; thin.push([x + w, th, z, 1.1, 1.1, s, 0], [x + w + 9, th - 2, z, 34, 1, s, 0, 1.2], [x + w - 6, th - 5, z, 3, 3, s, 0, 2.6]); } // idle cranes
    } };
    row(-36, -54, 22, 3, 8, 9, 18); row(-70, -110, 24, 8, 30, 11, 20); row(-130, -225, 44, 20, 96, 13, 26);
    const all = [...items, ...thin], N = all.length;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0), mat, N * 2), seeds = new Float32Array(N * 2);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    all.forEach(([x, h, z, w, d, s, ry, tall], i) => { for (const k of [0, 1]) {
      const hh = tall || h + 6; q.setFromAxisAngle(up, ry); m.compose(new THREE.Vector3(x + k * SPAN, tall ? h + G : G + h - hh / 2, z), q, new THREE.Vector3(w, hh, d)); mesh.setMatrixAt(i + k * N, m); seeds[i + k * N] = s;
    } });
    mesh.geometry.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds, 1)); mesh.frustumCulled = false;
    this.city = mesh; this.group.add(mesh);
    // Aircraft beacons on a few towers, still blinking.
    this.beacons = items.filter(i => i[1] > 55).slice(0, 9).flatMap(([x, h, z]) => [0, 1].map(k => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: 0xff2a1c, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })); s.scale.setScalar(9); s.position.set(x + k * SPAN, h + G + 1, z + 12); this.city.add(s); return s; }));
  }

  // One repeating cell of overhead-line masts and lamps, laid out as many times as needed.
  _trackside() {
    const cells = 8, mast = [], lamps = [], conc = [];
    const steel = [box(.2, 10.4, .26, 0, G + 5.2, -8), box(.12, .12, 6.4, 0, 4.6, -5), box(.08, .08, 5.2, 0, 3.7, -5.6), box(.5, .3, .6, 0, G + .15, -8), box(.07, .9, .07, 0, 4.2, -2.2), box(.07, .9, .07, 0, 4.2, -5.4)];
    const diag = new THREE.BoxGeometry(.07, .07, 3.2).rotateX(.42); diag.translate(0, 4.15, -6.6); steel.push(diag);
    const cell = mergeGeometries(steel), post = mergeGeometries([box(.14, 7.6, .14, 19, G + 3.8, -7.4), box(.1, .1, 2.2, 19, G + 7.6, -6.4)]);
    const lamp = box(.5, .09, .26, 19, G + 7.52, -5.4);
    const fence = []; for (let i = 0; i < 8; i++) fence.push(box(.08, 1.6, .08, i * LAMP_GAP / 8, G + .8, -10.5)); fence.push(box(LAMP_GAP, .05, .05, LAMP_GAP / 2, G + 1.55, -10.5), box(LAMP_GAP, .05, .05, LAMP_GAP / 2, G + .8, -10.5));
    fence.push(box(LAMP_GAP, 1.5, .5, LAMP_GAP / 2, G + .75, -13)); for (let i = 0; i < 5; i++) fence.push(box(.7, 1.9, .9, i * LAMP_GAP / 5 + 2, G + .95, -12.8)); fence.push(box(1.1, 1.7, .7, 9, G + .85, -9.4), box(.8, 1.3, .6, 10.4, G + .65, -9.4), box(.16, 3.6, .16, 28, G + 1.8, -9.6), box(.5, 1, .3, 28, G + 3.5, -9.5), box(LAMP_GAP, .14, .3, LAMP_GAP / 2, G + .07, 3), box(LAMP_GAP, .14, .3, LAMP_GAP / 2, G + .07, 8.4));
    const all = mergeGeometries([cell, post, ...fence]);
    this.cells = new THREE.Group();
    const im = new THREE.InstancedMesh(all, this.iron, cells), il = new THREE.InstancedMesh(lamp, this.lampMat, cells), m = new THREE.Matrix4();
    this.lampHalos = [];
    for (let i = 0; i < cells; i++) { const x = (i - 3) * LAMP_GAP; m.setPosition(x, 0, 0); im.setMatrixAt(i, m); il.setMatrixAt(i, m); const s = new THREE.Sprite(this.haloMat); s.position.set(x + 19, G + 7.4, -5.4); s.scale.setScalar(5.5); this.cells.add(s); }
    im.frustumCulled = il.frustumCulled = false; this.cells.add(im, il); this.group.add(this.cells);
    const wire = mergeGeometries([box(500, .025, .025, 0, 3.75, -2.2), box(500, .025, .025, 0, 4.65, -2.2), box(500, .025, .025, 0, 3.75, -5.4), box(500, .03, .03, 0, 4.9, -8)]);
    this.group.add(new THREE.Mesh(wire, this.iron));
  }

  // Rare set pieces, each parked at its own distance along a long loop.
  _structures() {
    this.LOOP = 1500; this.pieces = [];
    const put = (obj, at, len) => { this.group.add(obj); this.pieces.push({ obj, at, len }); return obj; };
    // Tunnel, cut away on the camera side.
    const len = 190, tun = new THREE.Group(), wall = [box(len, 13, .8, len / 2, G + 6.5, -9.2), box(len, .8, 13, len / 2, G + 11.6, -3.4)];
    for (let x = 0; x <= len; x += 9.5) wall.push(box(.9, 12, .7, x, G + 6, -8.6), box(.9, .7, 11.5, x, G + 11, -3.6));
    wall.push(box(3, 26, 80, 1.5, G + 13, -49), box(3, 15, 12, 1.5, G + 18.6, -3), box(3, 26, 80, len - 1.5, G + 13, -49), box(3, 15, 12, len - 1.5, G + 18.6, -3), box(len, 1, 80, len / 2, G + 24, -49));
    tun.add(new THREE.Mesh(mergeGeometries(wall), new THREE.MeshStandardMaterial({ color: 0x343b3f, roughness: .7, metalness: .1 })));
    const strips = []; for (let x = 6; x < len; x += 19) strips.push(box(2.4, .14, .14, x, G + 8.2, -8.5));
    tun.add(new THREE.Mesh(mergeGeometries(strips), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.15, .45), toneMapped: false })));
    for (let x = 6; x < len; x += 19) { const s = new THREE.Sprite(this.haloMat); s.scale.set(8, 5, 1); s.position.set(x, G + 8.2, -8); tun.add(s); }
    this.tunnelPiece = { at: 1050, len }; put(tun, 1050, len);
    // Truss railway bridge.
    const tr = []; for (let x = 0; x < 130; x += 10) { for (const [y, z] of [[G + .2, -8.6], [G + 6.6, -8.6]]) tr.push(box(10, .4, .4, x + 5, y, z)); tr.push(box(.35, 6.6, .35, x, G + 3.3, -8.6)); const d = new THREE.BoxGeometry(.28, 11.7, .28).rotateZ((x / 10) % 2 ? .99 : -.99); d.translate(x + 5, G + 3.4, -8.6); tr.push(d); }
    put(new THREE.Mesh(mergeGeometries(tr), this.iron), 420, 130);
    // Dead motorway crossing overhead, and a low viaduct following the line.
    const ov = mergeGeometries([box(9, 1.1, 150, 0, 10.6, -62), box(9.3, .8, .3, 0, 11.4, 12), box(.3, .9, 150, -4.6, 11.4, -62), box(.3, .9, 150, 4.6, 11.4, -62), box(2.4, 16, 1.6, 0, G + 7.6, -13), box(2.4, 16, 1.6, 0, G + 7.6, -38)]);
    put(new THREE.Mesh(ov, this.concrete), 700, 10); put(new THREE.Mesh(ov, this.concrete), 190, 10);
    const va = []; for (let x = 0; x < 200; x += 20) va.push(box(20, 1.3, 5, x + 10, G + 7, -17), box(1.8, 7, 3, x, G + 3.2, -17)); put(new THREE.Mesh(mergeGeometries(va), this.concrete), 760, 200);
  }

  _platform() {
    const p = new THREE.Group(), L = 86, top = COACH.FLOOR - .1, x0 = -30, cx = x0 + L / 2;
    const tile = canvasTexture(512, 512, (g, w) => { const r = rng(8); g.fillStyle = "#59646a"; g.fillRect(0, 0, w, w); for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) { g.fillStyle = `rgba(${r() > .5 ? "25,30,33" : "160,166,166"},${.05 + r() * .2})`; g.fillRect(a * 64 + 1, b * 64 + 1, 62, 62); } g.strokeStyle = "rgba(10,13,15,.6)"; for (let i = 0; i <= 8; i++) { g.strokeRect(i * 64, -9, 0, w + 20); g.strokeRect(-9, i * 64, w + 20, 0); } for (let i = 0; i < 60; i++) { const x = r() * w, y = r() * w, R = 10 + r() * 60, q = g.createRadialGradient(x, y, 0, x, y, R); q.addColorStop(0, "rgba(12,15,17,.4)"); q.addColorStop(1, "rgba(12,15,17,0)"); g.fillStyle = q; g.fillRect(x - R, y - R, 2 * R, 2 * R); } }, { repeat: [L / 4, 2] });
    const slab = new THREE.Mesh(box(L, 1.5, 9.4, cx, top - .75, 6.9), new THREE.MeshStandardMaterial({ map: tile, roughness: .32, metalness: .2, envMapIntensity: 1.4 })); slab.receiveShadow = true;
    const edge = new THREE.Mesh(mergeGeometries([box(L, .02, .32, cx, top + .012, 2.95)]), new THREE.MeshStandardMaterial({ color: 0xb98221, roughness: .6 }));
    const fur = []; for (const x of [-22, 24, 48]) { fur.push(box(.24, 5.6, .24, x, top + 2.8, 9.6), box(.18, .18, 6.5, x, top + 5.5, 7)); }
    fur.push(box(L, .14, 5.4, cx, top + 5.68, 7.6));
    const canopy = this.canopy = new THREE.Mesh(mergeGeometries(fur), this.iron);
    const tubes = [], halos = []; for (let x = x0 + 11; x < x0 + L; x += 12) { tubes.push(box(3, .08, .14, x, top + 5.3, 5.6)); const s = new THREE.Sprite(this.haloMat.clone()); s.material.color.set(0xcfe0dc); s.material.opacity = .5; s.scale.set(9, 5, 1); s.position.set(x, top + 5.2, 5.6); halos.push(s); }
    canopy.add(...halos); p.add(slab, edge, canopy); canopy.add(new THREE.Mesh(mergeGeometries(tubes), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.7, 1.65), toneMapped: false })));
    this.pLights = [0, 9].map(x => { const l = new THREE.PointLight(0xd5e6e2, 60, 19, 1.7); l.position.set(x, top + 4.7, 5.8); p.add(l); return l; });
    p.visible = false; this.platform = p; this.group.add(p);
  }

  _weather(q) {
    const N = 1500, pos = new Float32Array(N * 6), tip = new Float32Array(N * 2), r = rng(3);
    for (let i = 0; i < N; i++) { const a = [r() * 44, r() * 22, r() * 30]; pos.set([...a, ...a], i * 6); tip[i * 2 + 1] = 1; }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("tip", new THREE.BufferAttribute(tip, 1));
    this.rainU = { uT: { value: 0 }, uX: { value: 0 }, uWind: { value: 20 }, uC: { value: new THREE.Vector3() }, uA: { value: .34 }, uCol: { value: new THREE.Color("#b9cdd6") } };
    this.rain = new THREE.LineSegments(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: this.rainU,
      vertexShader: `attribute float tip; uniform float uT,uX,uWind; uniform vec3 uC; varying float a; void main(){ vec3 b=vec3(44.,22.,30.); vec3 p=position; p.y-=uT*19.; p.x-=uX; p=mod(p-uC+b*.5,b)-b*.5+uC; vec3 v=vec3(-uWind*.75,-19.,0.); p-=v*.028*tip; a=(1.-tip)*smoothstep(15.,9.,abs(p.z-uC.z))*smoothstep(1.5,5.,distance(p,cameraPosition)); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
      fragmentShader: "uniform float uA; uniform vec3 uCol; varying float a; void main(){ gl_FragColor=vec4(uCol,a*uA); }" }));
    this.rain.frustumCulled = false; this.group.add(this.rain);
    // Splashes on the roof.
    const S = 260, sp = new Float32Array(S * 3); for (let i = 0; i < S; i++) sp.set([r() * 36 - 18, .015, (r() - .5) * 3], i * 3);
    const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.BufferAttribute(sp, 3));
    this.splash = new THREE.Points(sg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: this.rainU,
      vertexShader: `uniform float uT; varying float a; float h(float n){return fract(sin(n)*43758.5);} void main(){ float s=h(position.x*7.+position.z*31.); float k=fract(uT*2.6+s); float c=floor(uT*2.6+s); vec3 p=position; p.x+=(h(c+s*50.)-.5)*5.; p.z=clamp(p.z+(h(c*3.+s*9.)-.5)*1.,-1.55,1.55); p.y-=.16*p.z*p.z/2.7; p.y+=k*.05; a=(1.-k)*.5; float gap=abs(mod((modelMatrix*vec4(p,1.)).x+7.05,14.1)-7.05); a*=step(gap,6.1); vec4 mv=modelViewMatrix*vec4(p,1.); gl_PointSize=(14.+k*60.)/-mv.z; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: "uniform vec3 uCol; varying float a; void main(){ float d=length(gl_PointCoord-.5); gl_FragColor=vec4(uCol,a*smoothstep(.5,.4,d)*smoothstep(.2,.4,d)); }" }));
    this.splash.frustumCulled = false; this.group.add(this.splash);
    // Drifting fog banks between the rows of buildings.
    const ft = canvasTexture(512, 128, (g2, w, h) => { const r2 = rng(6); for (let i = 0; i < 46; i++) { const x = 60 + r2() * (w - 120), y = h * .35 + r2() * h * .3, R = 20 + r2() * 38, q2 = g2.createRadialGradient(x, y, 0, x, y, R); q2.addColorStop(0, "rgba(255,255,255,.11)"); q2.addColorStop(1, "rgba(255,255,255,0)"); g2.fillStyle = q2; g2.fillRect(x - R, y - R, R * 2, R * 2); } });
    this.fogMat = new THREE.MeshBasicMaterial({ map: ft, transparent: true, depthWrite: false, fog: false, opacity: .8 });
    this.banks = Array.from({ length: 12 }, (_, i) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(90 + r() * 60, 11 + r() * 12), this.fogMat); m.userData = { x: r() * 360, k: .75 + r() * .3 }; m.position.set(0, G + 3 + r() * 5, -13 - i * 7); this.group.add(m); return m; });
    // Sparks from the overhead line.
    this.sparkN = 70; this.sparkP = Array.from({ length: this.sparkN }, () => ({ l: 0, x: 0, y: -99, z: 0, vx: 0, vy: 0, vz: 0 }));
    const kg = new THREE.BufferGeometry(); kg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.sparkN * 6).fill(-99), 3).setUsage(THREE.DynamicDrawUsage));
    this.sparks = new THREE.LineSegments(kg, new THREE.LineBasicMaterial({ color: new THREE.Color(2.4, 1.7, .9), transparent: true, blending: THREE.AdditiveBlending, toneMapped: false })); this.sparks.frustumCulled = false; this.group.add(this.sparks);
    this.nextSpark = 3;
    this.setQuality(q);
  }

  setQuality(q) {
    this.q = q; this.rain.geometry.setDrawRange(0, [500, 1500, 3000][q]); this.splash.visible = q > 0;
    this.key.castShadow = q > 0; this.banks.forEach((b, i) => b.visible = q > 0 || i % 2 === 0);
  }

  parkPlatform() { this.platform.visible = this.canopy.visible = true; this.platformScroll = this.scroll; }
  burst(x, y, z, n = 26, hot = 1) {
    let k = 0; for (const s of this.sparkP) { if (s.l > 0) continue; if (k++ >= n) break; Object.assign(s, { l: .35 + Math.random() * .6, x, y, z, vx: -6 - Math.random() * 12, vy: 1 + Math.random() * 5, vz: (Math.random() - .3) * 6 }); }
    this.sparkFlash = hot;
  }

  update(dt, { speed, focusX, camera, alarm, dawn, calm }) {
    this.t += dt; this.scroll += speed * dt; const t = this.t, s = this.scroll;
    this.dawn = dawn; const d = smooth(dawn);
    // Tunnel cover: 1 when the focus is inside.
    const at = x => { const v = mod(x - s + focusX * 0, this.LOOP); return v > this.LOOP / 2 + 200 ? v - this.LOOP : v; };
    let inside = 0;
    for (const p of this.pieces) { const x = at(p.at); p.obj.position.x = focusX + x; p.obj.visible = x < 230 && x + p.len > -120; if (p.len === 190 && x < 6 && x + p.len > -6) inside = Math.min(clamp((6 - x) / 12), clamp((x + p.len + 6) / 12)); }
    this.tunnel = inside;
    this.city.position.x = focusX - 260 - mod(s, SPAN);
    this.cells.position.x = focusX - mod(s, LAMP_GAP);
    this.sleepers.position.x = focusX - mod(s + focusX * 0, .75);
    this.ground.position.x = this.groundB.position.x = this.rails.position.x = focusX;
    this.gSharp.offset.x = this.gBlur.offset.x = mod(s / (500 / 16), 1);
    const blur = smooth(speed / 12); this.groundB.material.opacity = blur; this.sleepers.material.opacity = 1 - blur * .72;
    this.sky.position.set(camera.position.x, 0, camera.position.z);
    for (const b of this.banks) b.position.x = focusX + mod(b.userData.x - s * b.userData.k, 360) - 180;
    if (this.platform.visible) { this.platform.position.x = -(s - this.platformScroll); if (this.platform.position.x < -140) this.platform.visible = false; }
    this.pLights.forEach(l => { l.intensity = this.platform.visible ? 62 * (Math.sin(t * 31) * Math.sin(t * 2.3) > .95 ? .4 : 1) : 0; });

    // Lightning, far behind the skyline.
    if (!calm && !inside && (this.nextFlash -= dt) < 0) { this.flash = 1; this.nextFlash = 14 + Math.random() * 20; this.onThunder?.(); }
    this.flash = Math.max(0, this.flash - dt * 1.9); const fl = calm ? 0 : this.flash * (Math.sin(t * 48) > -.35 ? 1 : .25) * (1 - d);
    // Passing lamps sweep warm light over the roofs.
    const lx = 19 - mod(s, LAMP_GAP); const run = smooth(speed / 6);
    this.lampLights.forEach((l, i) => { const x = lx + (i - (lx > 0 ? 1 : 0)) * LAMP_GAP; l.position.set(focusX + x, inside ? 3.2 : 2.6, inside ? -6 : -4.4); l.intensity = 95 * (1 - d * .85) * (this.platform.visible ? smooth((speed - 4) / 14) : 1) * (inside ? 1.25 : 1); l.color.setHex(inside ? 0xff9a3c : 0xffb060); });
    this.lampSweep = clamp(1 - Math.abs(lx) / 6) * run;
    const dim = 1 - inside * .72;
    const mix = k => NIGHT[k].clone().lerp(DAWN[k], d);
    this.skyU.uTop.value.copy(mix("top")); this.skyU.uHor.value.copy(mix("hor")); this.skyU.uFlash.value = this.cityU.uFlash.value = fl; this.skyU.uDawn.value = this.cityU.uDawn.value = d; this.skyU.uT.value = this.cityU.uTime.value = t;
    this.fog.color.copy(mix("fog")).multiplyScalar(1 - inside * .6 + fl * .25); this.fog.density = this.cityU.uDensity.value = lerp(.0125, .0085, d);
    this.fogMat.color.copy(this.fog.color).multiplyScalar(1.7); 
    this.hemi.color.copy(mix("amb")); this.hemi.intensity = (1.5 + d * .9 + fl * 3) * dim;
    this.key.color.copy(mix("key")); this.key.intensity = (2.3 + d * 1.6 + fl * 4) * dim; this.rim.intensity = (1.3 + d * 2) * dim; this.rim.color.copy(mix("key"));
    this.key.position.set(focusX - 9, 15, 11); this.key.target.position.set(focusX + 1, 0, 0); this.rim.position.set(focusX + 14, 6, -12); this.rim.target.position.set(focusX, 0, 0);
    this.alarm.position.set(focusX, 1.7, 2.6); this.alarm.intensity = alarm > 0 ? alarm * 34 * (.3 + .7 * Math.max(0, Math.sin(t * Math.PI * 2 * (1.5 + alarm)))) : 0;
    this.beacons.forEach((b, i) => { b.material.opacity = Math.max(0, Math.sin(t * 1.9 + i * .7)) ** 3 * (1 - d); });
    const wet = (1 - d) * (1 - inside);
    this.rainU.uT.value = t; this.rainU.uX.value = s * .75; this.rainU.uWind.value = speed; this.rainU.uC.value.set(focusX, 5, 3); this.rainU.uA.value = .34 * wet; this.rain.visible = wet > .02; this.splash.position.x = focusX; this.splash.visible = this.q > 0 && wet > .3;
    // Sparks
    if (speed > 10 && (this.nextSpark -= dt) < 0) { this.nextSpark = 5 + Math.random() * 9; this.burst(focusX + (Math.random() - .5) * 26, 3.7, -2.2, 26); }
    const a = this.sparks.geometry.attributes.position; let live = false;
    this.sparkP.forEach((p, i) => { if (p.l > 0) { p.l -= dt; live = true; p.vy -= 13 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; a.setXYZ(i * 2, p.x, p.y, p.z); a.setXYZ(i * 2 + 1, p.x - p.vx * .025, p.y - p.vy * .025, p.z - p.vz * .025); if (p.l <= 0) { a.setXYZ(i * 2, 0, -99, 0); a.setXYZ(i * 2 + 1, 0, -99, 0); } } });
    this.sparks.visible = live; if (live) a.needsUpdate = true;
    this.sparkFlash = Math.max(0, (this.sparkFlash || 0) - dt * 4); this.spark.intensity = this.sparkFlash * 90 * (calm ? .3 : 1); this.spark.position.set(focusX, 3.2, -2);
  }
}

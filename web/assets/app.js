// RST client: screens, HUD and input. The stage draws, the director decides what to
// animate, net talks to the server. Plain ES modules, no build step.
import { audio } from "./audio.js";
import { Director } from "./director.js";
import { setFlaps } from "./flaps.js";
import { Net, store } from "./net.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const COLORS = ["#d99a35", "#d0525a", "#7ba6c0", "#86b389", "#d8d2c1", "#9a9cc0", "#d97a48"];

const SKILLS = [
  { id: "rookie", label: "Rookie", pips: 1, desc: "Thinks slowly, reaches for loose links, and now and then blurts out a banned-letter word." },
  { id: "casual", label: "Casual", pips: 2, desc: "A friendly table guest. Solid links, the occasional slip." },
  { id: "sharp", label: "Sharp", pips: 3, desc: "Quick and reliable. Rarely makes a mistake." },
  { id: "pro", label: "Pro", pips: 4, desc: "Fast, and nearly always plays the strongest association." },
  { id: "grandmaster", label: "Grandmaster", pips: 5, desc: "Never slips. Picks words whose best answers start with a banned letter — leaving you stuck." },
];
const REASONS = {
  "already used": "already used", "not in dictionary": "not in the dictionary", "not related enough": "not related enough",
  "time's up": "out of time", "letters only": "letters only", "too short": "too short",
};
const reason = r => { const b = /^starts with ([A-Z])$/.exec(r || ""); return b ? `${b[1]} is banned` : REASONS[r] || r || "rejected"; };

const S = { me: null, state: null, offset: 0, skill: "casual", solo: 0, view: "home", typing: {}, said: new Map() };
const player = id => S.state?.players.find(p => p.id === id);
const color = p => COLORS[p.look % COLORS.length];
const isHost = () => S.state?.hostId === S.me;
const skillLabel = id => SKILLS.find(s => s.id === id)?.label || id;
const teams = () => S.state?.settings.mode === "teams";
const shared = () => teams() && S.state.settings.lifePool === "team";
const livesOf = p => shared() ? S.state.teams[p.team].lives : p.lives;
const pips = n => `<span class="lives" title="${n} ${n === 1 ? "life" : "lives"} left">${Array.from({ length: S.state.settings.lives }, (_, i) => `<i class="${i < n ? "" : "gone"}"></i>`).join("")}</span>`;

// ---------------------------------------------------------------- stage
let stage;
async function openStage() {
  const canvas = $("#stage"), opts = { calm, onEvent: stageEvent };
  const flat = async () => { const { FlatStage } = await import("./stage/flat.js"); return new FlatStage($("#stage"), opts); };
  if (new URLSearchParams(location.search).has("flat")) return flat();
  try { const { Stage } = await import("./stage/stage.js"); if (!Stage.supported()) return flat(); return new Stage(canvas, opts); }
  catch (e) { console.warn("3D stage unavailable, using the 2D one:", e); canvas.replaceWith(Object.assign(document.createElement("canvas"), { id: "stage" })); return flat(); }
}
function stageEvent(name, id, near = 1) {
  if (name === "resume") { director?.resync(); return; }
  const loud = id && id === S.state?.currentId || id === S.me ? 1 : .7;
  if (S.view === "home" && name !== "thunder") near *= .35;
  audio.play(name, near * loud);
}
stage = await openStage();
const director = new Director(stage, {
  me: () => S.me,
  depart: () => audio.play("depart"),
  success: m => { say(m.playerId, `<div class="said ok">${esc(m.word)}</div>`); setTimeout(() => audio.play("right"), m.playerId === S.me ? 0 : 60); },
  failure: (m, out) => {
    const w = m.word === "\u23f1" ? "" : `<b>${esc(m.word)}</b>`;
    say(m.playerId, `<div class="said bad">${w}<small>${esc(reason(m.reason))}${out ? ", eliminated" : ""}</small></div>`); audio.play("wrong", m.playerId === S.me ? 1 : .6);
  },
});

// ---------------------------------------------------------------- shell
function toast(msg, ms = 2600) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), ms); }
function show(view) {
  S.view = view; document.body.dataset.view = view; for (const v of ["home", "lobby", "game", "over"]) $(`#view-${v}`).hidden = v !== view;
  $("#endBtn").hidden = view !== "game" || !isHost(); $("#menuLeave").hidden = view === "home"; closeMenu(); insets();
}
function insets() {
  const w = innerWidth, narrow = w <= 820, short = innerHeight <= 520;
  if (S.view === "home") stage.setInsets(narrow && !short ? { l: 0, r: 0, t: 0, b: innerHeight * .45 } : { l: Math.min(w * .42, 580), r: 0, t: 0, b: 0 });
  else if (S.view === "lobby") stage.setInsets(narrow ? { l: 0, r: 0, t: 60, b: innerHeight * (short ? .44 : .56) } : { l: 0, r: 348, t: 130, b: $(".manifest").offsetHeight + 24 });
  else if (S.view === "game") stage.setInsets({ l: 0, r: narrow ? 0 : 120, t: $("#clock").offsetHeight + (narrow && !document.body.classList.contains("kb") ? 60 : 8), b: $("#dock").offsetHeight });
  else stage.setInsets({ l: 0, r: 0, t: $(".winner").offsetHeight * .8, b: Math.min(innerHeight * .5, $(".arrivals").offsetHeight + 20) });
}
// Carriage doors cover hard scene changes. They never delay a running turn.
const doors = { busy: false, fn: null, t: 0 };
function throughDoors(fn) {
  if (calm) return fn(); doors.busy = true; doors.fn = fn; $("#doors").classList.add("shut"); audio.play("respawn", .6); clearTimeout(doors.t); doors.t = setTimeout(openDoors, 380);
}
function openDoors() { if (!doors.busy) return; clearTimeout(doors.t); doors.busy = false; const f = doors.fn; doors.fn = null; f?.(); requestAnimationFrame(() => requestAnimationFrame(() => $("#doors").classList.remove("shut"))); }

function sizeUp() {
  const vv = visualViewport, h = vv ? vv.height : innerHeight; document.documentElement.style.setProperty("--vh", `${h}px`); S.full = Math.max(S.fullW === innerWidth ? S.full || 0 : 0, h); S.fullW = innerWidth;
  document.body.classList.toggle("kb", matchMedia("(pointer: coarse)").matches && h < S.full * .74 && document.activeElement?.id === "moveInput"); if (vv && vv.offsetTop) scrollTo(0, 0); insets();
}
visualViewport?.addEventListener("resize", sizeUp); addEventListener("resize", sizeUp); sizeUp();

for (const ev of ["pointerdown", "keydown"]) addEventListener(ev, () => audio.unlock(), { capture: true });
const muteBtn = $("#muteBtn"), paintMute = () => { muteBtn.setAttribute("aria-pressed", audio.muted); muteBtn.setAttribute("aria-label", audio.muted ? "Turn sound on" : "Mute sound"); };
muteBtn.onclick = () => { audio.toggle(); paintMute(); }; paintMute(); $("#volume").value = audio.volume; $("#volume").oninput = e => { audio.setVolume(+e.target.value); paintMute(); };
function closeMenu() { $("#menu").hidden = true; $("#menuBtn").setAttribute("aria-expanded", false); }
$("#menuBtn").onclick = () => { const m = $("#menu"); m.hidden = !m.hidden; $("#menuBtn").setAttribute("aria-expanded", !m.hidden); };
addEventListener("pointerdown", e => { if (!e.target.closest(".controls")) closeMenu(); }); addEventListener("keydown", e => { if (e.key === "Escape") { closeMenu(); setLog(false); } });
function setQuality(q) { store.set("rst.gfx", q); stage.setQuality(q === "auto" ? q : +q); $$("#qualitySeg button").forEach(b => b.classList.toggle("on", b.dataset.q === String(q))); }
$("#qualitySeg").onclick = e => { const b = e.target.closest("button"); if (b) setQuality(b.dataset.q); }; setQuality(store.get("rst.gfx", "auto"));
$("#howBtn").onclick = $("#menuHow").onclick = () => { closeMenu(); $("#how").showModal(); };

// ---------------------------------------------------------------- home
const nameInput = $("#nameInput"), codeInput = $("#codeInput"); nameInput.value = store.get("rst.name", "");
const pathCode = location.pathname.match(/^\/r\/([A-Za-z0-9]{5})/)?.[1].toUpperCase(); if (pathCode) codeInput.value = pathCode;
const homeError = m => { $("#homeError").textContent = m; };
codeInput.addEventListener("input", () => { codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, ""); });
function needName() { const n = nameInput.value.trim(); if (!n) { homeError("Enter your name first."); nameInput.focus(); return null; } store.set("rst.name", n); homeError(""); return n; }
async function createRoom(bots) { const n = needName(); if (!n) return; try { const { code } = await (await fetch("/api/rooms", { method: "POST" })).json(); S.solo = bots; join(code, n); } catch { homeError("Can't reach the server. Check your connection and try again."); } }
$("#createBtn").onclick = () => createRoom(0); $("#soloBtn").onclick = () => createRoom(2);
$("#joinBtn").onclick = async () => {
  const n = needName(); if (!n) return; const code = codeInput.value; if (code.length !== 5) { homeError("Room codes have 5 characters."); codeInput.focus(); return; }
  try {
    const r = await fetch(`/api/rooms/${code}`); if (!r.ok) return homeError("No room has that code."); const i = await r.json(), seat = store.get(`rst.tok.${code}`);
    if (i.phase !== "lobby" && !seat) return homeError("That train has left. Ask for a new room code."); if (i.players >= i.maxPlayers && !seat) return homeError("That room is full."); join(code, n);
  } catch { homeError("Can't reach the server. Check your connection and try again."); }
};
$("#nameForm").addEventListener("submit", e => e.preventDefault());
[nameInput, codeInput].forEach(el => el.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); (codeInput.value.length === 5 ? $("#joinBtn") : $("#createBtn")).click(); } }));
function goHome() { net.leave(); S.state = null; S.me = null; clearTimeout(S.overT); director.reset(); history.replaceState(null, "", "/"); throughDoors(() => { stage.home(); show("home"); clearTags(); }); }

// ---------------------------------------------------------------- network
const net = new Net({ message: onMessage, lost: () => { toast("Connection lost. Reconnecting."); director.missed = true; }, dead: () => { toast("Disconnected from the room."); goHome(); } });
function join(code, name) { document.body.classList.remove("intro"); director.reset(); S.state = null; net.connect(code, name); history.replaceState(null, "", `/r/${code}`); }
function onMessage(m) {
  if (m.type === "welcome") { S.me = m.playerId; store.set(`rst.tok.${net.code}`, m.token); }
  else if (m.type === "state") {
    const st = m.state; S.state = st; S.offset = st.serverTime - Date.now() / 1000;
    if (S.solo && st.hostId === S.me && st.phase === "lobby") { for (let i = 0; i < S.solo; i++) net.send("add_bot", { difficulty: i ? "sharp" : "casual" }); S.solo = 0; }
    render();
  }
  else if (m.type === "typing") { S.typing[m.playerId] = m.text; paintTyping(); }
  else if (m.type === "error") { if (!S.state) { homeError(m.message); net.leave({ forget: true }); history.replaceState(null, "", "/"); if (S.view !== "home") goHome(); } else toast(m.message); }
  else if (m.type === "kicked") { net.leave({ forget: true }); toast("The host removed you from the room."); goHome(); }
}

// Decide which screen a state belongs on, and how to get there.
function render() {
  const st = S.state; if (!st) return;
  if (doors.busy) { if (st.phase === "playing") openDoors(); return; }
  if (st.phase === "playing") { clearTimeout(S.overT); S.overT = null; if (S.view !== "game") { S.word = null; show("game"); setLog(false); } renderGame(); director.apply(st); insets(); }
  else if (st.phase === "lobby") { clearTimeout(S.overT); S.overT = null; const go = () => { if (S.state?.phase !== "lobby") return render(); show("lobby"); renderLobby(); director.apply(S.state); insets(); }; S.view === "lobby" ? go() : throughDoors(go); }
  else if (S.view === "game") { // let the last fall play before the wide shot
    if (S.overT) return; renderGame(); const wait = director.apply(st); S.overT = setTimeout(() => throughDoors(() => { if (S.state?.phase !== "over") return render(); director.finish(S.state); showOver(); }), calm ? 300 : wait * 1000 + 250);
  } else if (S.view === "over") paintOver(); else throughDoors(() => { if (S.state?.phase !== "over") return render(); director.apply(S.state); showOver(); });
}

// ---------------------------------------------------------------- lobby
const seat = (p, host, grip = "") => `<li class="seat" style="--c:${color(p)}" data-pid="${p.id}" ${grip ? "data-drag" : ""}>${grip}<div class="who"><div class="name">${esc(p.name)}</div><div class="tag">${[p.isBot ? `${skillLabel(p.difficulty)} AI` : p.id === S.state.hostId ? "Host" : "Player", p.id === S.me && "you", !p.connected && "away"].filter(Boolean).join(", ")}</div></div>${host && p.id !== S.me ? `<button class="x" data-kick="${p.id}" aria-label="Remove ${esc(p.name)}">\u00d7</button>` : ""}</li>`;
function renderLobby() {
  const st = S.state, host = isHost(), t = teams(); setFlaps($("#bigCode"), st.code, { calm, onTick: () => audio.play("flap", .7) }); $("#seatCount").textContent = `${st.players.length}/${st.maxPlayers}`;
  $("#seatList").hidden = t; $("#teamBoard").hidden = $("#teamHint").hidden = $("#teamsSetting").hidden = $("#lifePoolSetting").hidden = !t; $("#livesLabel").textContent = !t ? "Lives" : shared() ? "Lives per team" : "Lives per player";
  if (t) renderTeamBoard(host); else $("#seatList").innerHTML = st.players.map(p => seat(p, host)).join("") + '<li class="seat empty">Open seat</li>'.repeat(st.maxPlayers - st.players.length);
  $$("[data-kick]").forEach(b => b.onclick = () => net.send("remove", { playerId: b.dataset.kick }));
  $("#botPanel").hidden = !host; $("#addBotBtn").disabled = st.players.length >= st.maxPlayers;
  for (const seg of $$(".seg[data-key]")) { const v = String(st.settings[seg.dataset.key]); for (const b of $$("button", seg)) { const on = b.dataset.v === v; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); b.disabled = !host && !on; } }
  renderLetters(host); $("#hostHint").textContent = host ? "You're the host, so these are yours to set." : `${player(st.hostId)?.name || "The host"} sets these and starts the game.`;
  const start = $("#startBtn"), filled = t ? st.teams.filter(x => x.players.length).length : 2; start.disabled = !host || st.players.length < 2 || filled < 2;
  start.textContent = !host ? "Waiting for the host" : st.players.length < 2 ? "Need 2 players" : filled < 2 ? "Fill 2 teams" : "Start game";
}
function renderTeamBoard(host) {
  const st = S.state; $("#teamBoard").style.setProperty("--cols", st.settings.teams);
  $("#teamBoard").innerHTML = st.teams.map(t => `<section class="team-col" data-team="${t.team}" style="--team:var(--team${t.team})"><header><span>${esc(t.name)}</span><span>${t.players.length}</span></header><ul>${t.players.map(player).filter(Boolean).map(p => seat(p, host, host || p.id === S.me ? `<button class="grip" data-grip="${p.id}" aria-label="Move ${esc(p.name)} to the next team" title="Drag to another team">\u283f</button>` : "")).join("")}<li class="drop-hint">Drop players here</li></ul></section>`).join("");
  $$("[data-grip]").forEach(b => b.onclick = () => { if (drag.justDropped) return; const p = player(b.dataset.grip); net.send("set_team", { playerId: p.id, team: (p.team + 1) % st.settings.teams }); });
  $("#teamHint").textContent = host ? "Drag players between teams. Teams take turns, so uneven teams still get equal turns." : "Drag yourself to a team. The host can move anyone.";
}
// Pointer-based drag and drop: works for mouse and touch (touch drags by the grip).
const drag = { justDropped: false };
document.addEventListener("pointerdown", e => {
  const card = e.target.closest("#teamBoard .seat[data-drag]");
  if (!card || e.button > 0) return;
  if (e.target.closest("button:not(.grip)")) return;
  if (e.pointerType !== "mouse" && !e.target.closest(".grip")) return;
  const r = card.getBoundingClientRect();
  Object.assign(drag, { pid: card.dataset.pid, x0: e.clientX, y0: e.clientY, dx: e.clientX - r.left,
                        dy: e.clientY - r.top, w: r.width, src: card, ghost: null, over: null });
});
document.addEventListener("pointermove", e => {
  if (!drag.pid) return;
  if (!drag.ghost) {
    if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
    drag.ghost = drag.src.cloneNode(true);
    drag.ghost.classList.add("drag-ghost");
    drag.ghost.style.width = `${drag.w}px`;
    document.body.appendChild(drag.ghost);
    drag.src.classList.add("dragging");
    document.body.classList.add("is-dragging");
  }
  e.preventDefault();
  drag.ghost.style.transform = `translate(${e.clientX - drag.dx}px, ${e.clientY - drag.dy}px) rotate(-2deg)`;
  const col = document.elementFromPoint(e.clientX, e.clientY)?.closest(".team-col");
  if (col !== drag.over) {
    drag.over?.classList.remove("drop-over");
    col?.classList.add("drop-over");
    drag.over = col;
  }
}, { passive: false });
function endDrag(commit) {
  if (!drag.pid) return;
  if (drag.ghost) {
    const team = drag.over ? Number(drag.over.dataset.team) : null;
    const p = player(drag.pid);
    if (commit && p && team !== null && team !== p.team) net.send("set_team", { playerId: p.id, team });
    drag.ghost.remove();
    drag.over?.classList.remove("drop-over");
    $$(".dragging").forEach(x => x.classList.remove("dragging"));
    document.body.classList.remove("is-dragging");
    drag.justDropped = true; setTimeout(() => { drag.justDropped = false; }, 0);
  }
  drag.pid = null; drag.ghost = null; drag.over = null;
}
document.addEventListener("pointerup", () => endDrag(true));
document.addEventListener("pointercancel", () => endDrag(false));

$(".skill-picker").innerHTML = SKILLS.map(s => `<button class="skill" role="radio" data-skill="${s.id}">${s.label}</button>`).join("");
function pickSkill(id) { S.skill = id; $$(".skill").forEach(b => b.setAttribute("aria-checked", b.dataset.skill === id)); $("#skillDesc").textContent = SKILLS.find(s => s.id === id).desc; }
$$(".skill").forEach(b => b.onclick = () => pickSkill(b.dataset.skill)); pickSkill(S.skill); $("#addBotBtn").onclick = () => net.send("add_bot", { difficulty: S.skill });
$$(".seg[data-key]").forEach(seg => seg.addEventListener("click", e => { const b = e.target.closest("button"); if (!b || b.disabled) return; const v = isNaN(Number(b.dataset.v)) ? b.dataset.v : Number(b.dataset.v); net.send("settings", { settings: { [seg.dataset.key]: v } }); }));
// banned letters
const LETTER_PRESETS = ["rst", "xyz", "aei", "cps"];
const letterInputs = $$("#letterPick input");
function renderLetters(host) {
  const st = S.state, set = st.settings.banned;
  // While the host is typing letters, don't overwrite the boxes with the server's sorted copy.
  const editing = letterInputs.includes(document.activeElement);
  letterInputs.forEach((inp, i) => {
    if (!editing) inp.value = set[i].toUpperCase();
    inp.disabled = !host;
  });
  $$("#letterPresets button").forEach(b => {
    b.classList.toggle("on", b.dataset.set === set);
    b.disabled = !host && b.dataset.set !== set;
    b.hidden = !host && b.dataset.set === "random";
  });
  const share = st.bannedShare ?? 0, pct = Math.round(share * 100);
  const level = share < 0.08 ? "easy" : share < 0.2 ? "medium" : share < 0.27 ? "hard" : "brutal";
  $("#blockFill").style.width = `${Math.min(100, share / 0.35 * 100)}%`;
  $("#blockFill").classList.toggle("hard", share >= 0.2);
  $("#blockLabel").textContent = `blocks ${pct}% of words (${level})`;
}
function sendLetters(set) { net.send("settings", { settings: { banned: set } }); }
$("#letterPresets").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b || b.disabled) return;
  let set = b.dataset.set;
  if (set === "random") {
    const pool = "abcdefghijklmnopqrstuvwxyz".split("").filter(c => !"xqz".includes(c));
    do { set = [...pool].sort(() => Math.random() - .5).slice(0, 3).sort().join(""); } while (LETTER_PRESETS.includes(set));
  }
  sendLetters(set);
});
function onLetterChange(i) {
  const set = letterInputs.map(x => x.value.toLowerCase()).join("");
  if (letterInputs[i].value && i < 2) letterInputs[i + 1].focus();
  if (set.length === 3) {
    if (new Set(set).size < 3) { toast("Pick three different letters."); return; }
    sendLetters(set);
  }
}
letterInputs.forEach((inp, i) => {
  // A letter key always replaces the box's letter (a full maxlength=1 box would ignore it).
  inp.addEventListener("keydown", e => {
    if (/^[a-z]$/i.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault(); inp.value = e.key.toUpperCase(); onLetterChange(i);
    }
  });
  // Mobile keyboards and paste don't always send usable key events.
  inp.addEventListener("input", () => {
    inp.value = inp.value.replace(/[^a-z]/gi, "").slice(-1).toUpperCase();
    onLetterChange(i);
  });
  inp.addEventListener("focus", () => inp.select());
  inp.addEventListener("blur", () => setTimeout(() => {
    if (S.state?.phase === "lobby" && !letterInputs.includes(document.activeElement)) renderLetters(S.state.hostId === S.me);
  }, 0));
});
$("#startBtn").onclick = () => net.send("start");
const leave = () => { net.leave({ forget: true }); goHome(); }; $("#leaveBtn").onclick = $("#homeBtn").onclick = $("#menuLeave").onclick = leave;
$("#copyLink").onclick = async () => { const url = `${location.origin}/r/${net.code}`; try { await navigator.clipboard.writeText(url); toast("Invite link copied."); } catch { toast(url, 6000); } };

// ---------------------------------------------------------------- game
const moveInput = $("#moveInput"), moveForm = $("#moveForm");
function renderGame() {
  const st = S.state, cur = player(st.currentId), mine = st.phase === "playing" && st.currentId === S.me, me = player(S.me), word = st.chain.at(-1)?.word || "";
  if (S.word !== word) { S.word = word; S.typing = {}; setFlaps($("#currentWord"), word, { calm, onTick: () => audio.play("flap", .6) }); }
  const banned = st.settings.banned.toUpperCase(); if ($("#bannedStrip").dataset.b !== banned) { $("#bannedStrip").dataset.b = banned; $("#bannedStrip").innerHTML = [...banned].map(c => `<b data-l="${c}">${c}</b>`).join(""); $("#bannedStrip").setAttribute("aria-label", `Words can't start with ${[...banned].join(", ")}`); $("#bannedStrip").setAttribute("role", "img"); }
  $("#roomChip").textContent = `Room ${st.code}`; $("#turnNo").textContent = `Turn ${(st.history.at(-1)?.n || 0) + (st.phase === "playing" ? 1 : 0)}`;
  $("#turnLabel").textContent = st.phase !== "playing" ? "Game over" : st.paused ? "Paused" : mine ? "Your turn" : `${cur?.name || ""}'s turn`; $("#clock").classList.toggle("mine", mine); $("#endBtn").hidden = !isHost() || S.view !== "game";
  const row = p => { const out = livesOf(p) <= 0; return `<li class="pl ${p.id === st.currentId ? "turn" : ""} ${out ? "out" : ""} ${!p.connected && !p.isBot ? "away" : ""} ${teams() ? "in-team" : ""}" style="--c:${color(p)};--team:var(--team${p.team})"><span class="name">${esc(p.id === S.me ? `${p.name} (you)` : p.name)}</span>${shared() ? "<span></span>" : pips(p.lives)}<span class="score num">${p.score}</span></li>`; };
  $("#players").innerHTML = teams() ? st.teams.filter(t => t.players.length).map(t => `<li class="team-head" style="--team:var(--team${t.team})"><span>${esc(t.name)}</span>${shared() ? pips(t.lives) : ""}<span class="num">${t.score}</span></li>${t.players.map(player).filter(Boolean).map(row).join("")}`).join("") : [...st.players].sort((a, b) => b.score - a.score).map(row).join("");
  const out = me && livesOf(me) <= 0 && st.phase === "playing"; $("#spectate").hidden = !out; if (out) $("#spectate").textContent = "You're off the train. Watching the rest.";
  renderMap(); renderFeed(); moveForm.classList.toggle("waiting", !mine); moveInput.disabled = !mine; $("#moveBtn").disabled = !mine;
  const key = `${st.gameNo}:${st.history.at(-1)?.n || 0}`; if (mine && S.myTurn !== key) { S.myTurn = key; moveInput.value = ""; updateWarn(); audio.play("turn"); moveInput.focus({ preventScroll: true }); } paintTyping();
}
function paintTyping() { const st = S.state; if (!st || S.view !== "game" && st.phase !== "playing") return; const mine = st.currentId === S.me, txt = S.typing[st.currentId], p = player(st.currentId); moveInput.placeholder = mine ? "Type a related word" : p ? (txt ? `${p.name} is typing: ${txt}` : `${p.name} is thinking`) : ""; if (!mine) moveInput.value = ""; }
function renderMap() {
  const st = S.state, w = st.players.map(p => p.words), lo = Math.max(0, Math.min(...w) - 1), hi = Math.max(...w, lo + 6) + 1, X = c => (c - lo) / (hi - lo) * 100, every = Math.ceil((hi - lo) / 14), at = {};
  const el = $("#map"); el.setAttribute("aria-label", st.players.map(p => `${p.name} is on coach ${p.words + 1}`).join(". ")); $$(".stop", el).forEach(s => s.remove());
  for (let c = lo; c <= hi; c++) if (!((c - lo) % every)) el.insertAdjacentHTML("afterbegin", `<span class="stop" style="left:${X(c)}%"><em>${c + 1}</em></span>`);
  const ids = new Set(st.players.map(p => p.id)); $$(".dot", el).forEach(d => { if (!ids.has(d.dataset.id)) d.remove(); });
  for (const p of st.players) { let d = $(`.dot[data-id="${p.id}"]`, el); if (!d) { d = document.createElement("span"); d.dataset.id = p.id; d.textContent = p.name[0].toUpperCase(); d.style.setProperty("--c", color(p)); el.append(d); } const k = at[p.words] = (at[p.words] ?? -1) + 1; d.className = `dot ${p.id === st.currentId ? "turn" : ""} ${livesOf(p) <= 0 ? "out" : ""}`; d.style.left = `${X(p.words)}%`; d.style.transform = `translate(${(k >> 1) * 21}px, ${-(k % 2) * 21}px)`; }
}
function renderFeed() { const st = S.state; $("#feed").innerHTML = st.history.slice().reverse().map(m => `<li class="${m.ok ? "ok" : "bad"}"><span class="w">${m.word === "\u23f1" ? "No answer" : esc(m.word)}</span><span class="verdict">${m.ok ? `${Math.round(m.score * 100)}% link` : esc(reason(m.reason))}</span><span class="by">${esc(player(m.playerId)?.name || "")}</span></li>`).join("") || `<li class="by">Moves appear here once someone plays.</li>`; }
function setLog(open) { $("#log").hidden = !open; $("#logBtn").setAttribute("aria-expanded", open); } $("#logBtn").onclick = () => setLog($("#log").hidden); $("#logClose").onclick = () => setLog(false);
function updateWarn() { const v = moveInput.value.trim().toUpperCase(), bad = !!v && (S.state?.settings.banned || "rst").toUpperCase().includes(v[0]); $("#moveWrap").classList.toggle("warn", bad); $("#moveWarn").textContent = bad ? `${v[0]} is banned` : ""; $$("#bannedStrip b").forEach(b => b.classList.toggle("hit", bad && b.dataset.l === v[0])); }
let typedAt = 0; moveInput.addEventListener("input", () => { updateWarn(); if (Date.now() - typedAt > 250) { typedAt = Date.now(); net.send("typing", { text: moveInput.value.slice(0, 32) }); } });
moveForm.addEventListener("submit", e => { e.preventDefault(); const w = moveInput.value.trim(); if (!w || S.state?.currentId !== S.me) return; net.send("submit", { word: w }); moveInput.value = ""; updateWarn(); });
moveInput.addEventListener("focus", () => setTimeout(sizeUp, 60)); moveInput.addEventListener("blur", () => setTimeout(sizeUp, 60));
$("#endBtn").onclick = () => { closeMenu(); const d = $("#confirm"); d.returnValue = ""; d.showModal(); d.onclose = () => { if (d.returnValue === "yes") net.send("end"); }; };

// ---------------------------------------------------------------- per frame: clock, name tags, sound beds
const tagEls = new Map(); function clearTags() { tagEls.forEach(t => t.el.remove()); tagEls.clear(); }
function say(id, html) { S.said.set(id, { html, until: performance.now() + 2150 }); const t = tagEls.get(id); if (t) t.key = null; }
function paintTags() {
  const st = S.state; if (!st || S.view === "home") return; const placed = [], now = performance.now(), ids = new Set();
  for (const p of st.players) {
    ids.add(p.id); let t = tagEls.get(p.id); if (!t) { const el = document.createElement("div"); $("#tags").append(el); tagEls.set(p.id, t = { el }); } const pos = stage.project(p.id); const s = S.said.get(p.id); if (s && s.until < now) S.said.delete(p.id);
    const talk = S.said.get(p.id), hush = S.view === "over" && !teams(), act = st.phase === "playing" && p.id === st.currentId; if (hush || !pos && !(talk && t.last)) { t.el.style.opacity = 0; continue; } if (pos) t.last = pos; const raw = pos || t.last, edge = talk ? 125 : 70, at = { x: Math.min(innerWidth - edge, Math.max(edge, raw.x)), y: Math.max(S.view === "game" ? 110 : 40, raw.y) };
    const key = `${act}|${livesOf(p)}|${S.view}|${talk?.until || 0}|${p.name}|${!pos}`; if (t.key !== key) { t.key = key; t.el.className = `ptag ${p.id === S.me ? "me" : ""} ${act ? "active" : ""}`; t.el.style.setProperty("--c", teams() ? `var(--team${p.team})` : color(p)); t.el.innerHTML = `${talk ? talk.html : ""}${pos ? `<div class="plate">${esc(p.name)}${S.view === "game" ? pips(livesOf(p)) : ""}</div>` : ""}`; t.w = t.el.firstElementChild ? Math.max(40, t.el.lastElementChild.offsetWidth) : 40; }
    placed.push({ t, x: at.x, y: at.y, w: t.w, up: talk ? 62 : 0, pr: talk ? 3 : act ? 2 : p.id === S.me ? 1 : 0 });
  }
  for (const [id, t] of tagEls) if (!ids.has(id)) { t.el.remove(); tagEls.delete(id); }
  placed.sort((a, b) => b.pr - a.pr || a.x - b.x); const done = []; // lift tags that would cover each other
  for (const a of placed) { let y = a.y - 32, n = 0; while (n++ < 9 && done.some(b => Math.abs(b.x - a.x) < (b.w + a.w) / 2 + 4 && y < b.y + 27 && y + 27 > b.y - b.up)) y -= 28; a.t.ly = a.t.ly === undefined || Math.abs(a.t.ly - (y - a.y)) > 200 ? y - a.y : a.t.ly + (y - a.y - a.t.ly) * .4; done.push({ x: a.x, y, w: a.w, up: a.up }); a.t.el.style.opacity = 1; a.t.el.style.transform = `translate(${a.x.toFixed(1)}px, ${(a.y + a.t.ly).toFixed(1)}px) translateX(-50%)`; }
}
let lastSec = null;
stage.onFrame = () => {
  const st = S.state; let alarm = 0;
  if (st?.phase === "playing" && S.view === "game") {
    const left = Math.max(0, st.deadline - (Date.now() / 1000 + S.offset)), txt = st.paused ? "--.-" : (left < 10 ? "0" : "") + (Math.floor(left * 10) / 10).toFixed(1); if ($("#digits").textContent !== txt) $("#digits").textContent = txt;
    const hot = !st.paused && left <= 3; if (hot) alarm = Math.min(1, .3 + (3 - left) / 3 * .7); $("#clock").classList.toggle("hot", hot); stage.setDanger(Math.min(1, Math.max(0, (6 - left) / 5)) ** 1.5);
    const sec = Math.ceil(left); if (hot && sec !== lastSec && left > 0) { audio.play("tick", 1); $("#alarmGlow").style.opacity = st.currentId === S.me ? .9 : .45; setTimeout(() => { $("#alarmGlow").style.opacity = .12; }, 240); } lastSec = sec;
  } else stage.setDanger(0);
  if (!alarm && $("#alarmGlow").style.opacity !== "0") $("#alarmGlow").style.opacity = 0; stage.alarm = alarm; paintTags(); audio.tick({ speed: stage.flat ? (stage.speed || 0) / 14 : stage.speed, tunnel: stage.world?.tunnel || 0 });
};

// ---------------------------------------------------------------- game over
function showOver() { show("over"); paintOver(true); audio.play("victory"); insets(); }
function paintOver(first) {
  const st = S.state, t = teams(), w = player(st.winnerId), wt = t ? st.teams[st.winnerTeam] : null, host = isHost();
  const youWon = t ? wt?.players.includes(S.me) : w?.id === S.me;
  $("#winnerLine").textContent = t ? (wt ? `Team ${wt.name}` : "Nobody") : w?.name || "Nobody"; $("#winnerHow").textContent = !(w || wt) ? "The train runs on empty" : st.endedBy === "host" ? `${youWon ? "You win" : "Wins"} on points` : youWon ? "You're the last one on the train" : "Last one on the train"; if (t && wt && st.endedBy !== "host") $("#winnerHow").textContent = youWon ? "Your team is the last on the train" : "Last team on the train";
  $("#againBtn").hidden = $("#lobbyBtn").hidden = !host; $("#overHint").textContent = host ? "" : `${player(st.hostId)?.name || "The host"} can start another game.`; if (!first) return;
  let i = 0; const cells = p => `<td>${p.score}</td><td>${p.words}</td><td>${p.misses}</td><td>${p.bestStreak}</td>`, row = (p, r, cls = "") => `<tr class="${cls}" style="--i:${i++};--c:${color(p)}"><td>${r}</td><td><span class="sw"></span>${esc(p.name)}${p.isBot ? `<small>${skillLabel(p.difficulty)} AI</small>` : p.id === S.me ? "<small>you</small>" : ""}</td>${cells(p)}<td>${shared() ? "" : p.lives}</td></tr>`;
  $("#standings").innerHTML = t ? (st.teamStandings || []).map((k, r) => { const T = st.teams[k], ms = T.players.map(player).filter(Boolean).sort((a, b) => b.score - a.score), sum = f => ms.reduce((s, p) => s + p[f], 0); return `<tr class="${r ? "" : "first"}" style="--i:${i++};--c:var(--team${k})"><td>${r + 1}</td><td><span class="sw"></span>${esc(T.name)}</td><td>${T.score}</td><td>${sum("words")}</td><td>${T.misses}</td><td>${Math.max(...ms.map(p => p.bestStreak))}</td><td>${T.lives}</td></tr>${ms.map(p => row(p, "", "sub")).join("")}`; }).join("") : (st.standings || []).map(player).filter(Boolean).map((p, r) => row(p, r + 1, r ? "" : "first")).join("");
  $("#finalChain").textContent = st.chain.map(m => m.word).join(", ");
}
$("#againBtn").onclick = () => { net.send("lobby"); net.send("start"); }; $("#lobbyBtn").onclick = () => net.send("lobby");

// ---------------------------------------------------------------- boot
fetch("/api/health").then(r => r.json()).then(h => { $("#modelTag").textContent = h.model ? `Judge model ${h.model}` : ""; }).catch(() => {});
window.__rst = { S, stage, director, audio }; stage.home(); show("home");
if (pathCode && store.get(`rst.tok.${pathCode}`) && nameInput.value) join(pathCode, nameInput.value); // refresh: take your seat back
else if (!calm) { document.body.classList.add("intro"); setTimeout(() => document.body.classList.remove("intro"), 3200); if (pathCode) (nameInput.value ? $("#joinBtn") : nameInput).focus(); }

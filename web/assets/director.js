// Turns authoritative room state into stage commands. The server's move history is the
// only trigger: each move has a number, so repeats and late arrivals are ignored, and a
// client that missed too much (reconnect, hidden tab) is placed, not replayed.
export class Director {
  constructor(stage, hooks) { this.stage = stage; this.h = hooks; this.reset(); }
  reset() { this.game = null; this.seen = 0; this.phase = null; this.missed = false; }

  static alive(st, p) { return st.settings.mode === "teams" && st.settings.lifePool === "team" ? (st.teams?.[p.team]?.lives ?? 1) > 0 : p.lives > 0; }

  apply(st) {
    const S = this.stage, cast = st.players.map(p => ({ id: p.id, look: p.look, team: p.team, words: p.words, gone: !Director.alive(st, p) }));
    const was = this.phase; this.phase = st.phase; this.st = st;
    if (st.phase === "lobby") { S.lobby(cast, was === null); this.seen = 0; this.game = st.gameNo; return 0; }
    const last = st.history.at(-1)?.n || 0;
    if (st.phase === "playing" && (was !== "playing" || this.game !== st.gameNo)) {
      const depart = was === "lobby" && last === 0; this.game = st.gameNo; this.seen = last; S.board(cast, { depart }); if (depart) this.h.depart?.();
      S.setActive(st.currentId, { mine: st.currentId === this.h.me() }); return 0;
    }
    if (st.phase === "over" && was !== "playing") { this.game = st.gameNo; this.seen = last; S.board(cast); this.finish(st); return 0; }

    // Same game, newer state: animate the moves we have not shown yet.
    const fresh = st.history.filter(m => m.n > this.seen); this.seen = Math.max(this.seen, last);
    let wait = 0;
    if (this.missed || fresh.length > 3) { cast.forEach(p => S.snap(p)); this.missed = false; }
    else {
      for (const m of fresh) {
        const p = cast.find(c => c.id === m.playerId); if (!p) continue;
        if (m.ok) { S.advance(p.id); this.h.success?.(m); wait = 2.2; }
        else { S.fall(p.id, { quick: m.reason === "time's up", out: p.gone }); this.h.failure?.(m, p.gone); wait = 2.1; }
        // A shared pool ran dry: the rest of the team goes with the last miss.
        if (p.gone && !m.ok) cast.filter(c => c.gone && c.team === p.team && c.id !== p.id && !this.isGone(c.id)).forEach(c => S.fall(c.id, { quick: true, out: true, aside: true }));
      }
      // Whatever happened, positions must end up equal to the server's.
      for (const p of cast) if (!S.busy(p.id) && !p.gone && S.coachOf(p.id) !== p.words) S.snap(p);
    }
    this.gone = new Set(cast.filter(c => c.gone).map(c => c.id));
    if (st.phase === "playing") S.setActive(st.currentId, { mine: st.currentId === this.h.me() });
    else { S.setActive(null); clearTimeout(this.end); return wait; }
    return 0;
  }
  isGone(id) { return this.gone?.has(id); }
  finish(st) { this.stage.finish(st.settings.mode === "teams" ? (st.teams?.[st.winnerTeam]?.players || []) : [st.winnerId].filter(Boolean)); }
  resync() { this.missed = false; if (this.st?.phase === "playing") { this.st.players.forEach(p => this.stage.snap({ id: p.id, look: p.look, words: p.words, gone: !Director.alive(this.st, p) })); } }
}

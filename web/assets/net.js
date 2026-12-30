// One room connection: ordered messages in, commands out, automatic reconnection.
export const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
export class Net {
  constructor({ message, lost, dead }) { Object.assign(this, { message, lost, dead, ws: null, tries: 0, code: null }); }
  connect(code, name) {
    clearTimeout(this.timer); const old = this.ws; this.ws = null; if (old && old.readyState <= 1) old.close();
    this.code = code; this.leaving = false;
    const ws = this.ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/${code}`);
    ws.onopen = () => { ws.send(JSON.stringify({ name, token: store.get(`rst.tok.${code}`) })); };
    ws.onmessage = e => { if (this.ws !== ws) return; this.tries = 0; this.message(JSON.parse(e.data)); };
    ws.onclose = () => {
      if (this.leaving || this.ws !== ws) return;
      if (this.tries++ < 6) { this.lost(); this.timer = setTimeout(() => { if (!this.leaving && this.ws === ws) this.connect(code, name); }, 600 * this.tries); } else this.dead();
    };
  }
  send(type, data = {}) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ type, ...data })); }
  leave({ forget = false } = {}) { clearTimeout(this.timer); this.leaving = true; if (forget) store.del(`rst.tok.${this.code}`); const ws = this.ws; this.ws = null; ws?.close(); this.code = null; this.tries = 0; }
}

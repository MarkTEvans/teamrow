// Everything that talks to a rowing machine: Concept2 PM5, standard Bluetooth fitness-machine rowers, and the simulator.
const c2 = id => `ce06${id}-43e5-11e4-916c-0800200c9a66`;
const u16 = (d, i) => d.getUint16(i, true), u24 = (d, i) => d.getUint8(i) | d.getUint8(i + 1) << 8 | d.getUint8(i + 2) << 16;

// ---- packet parsers (pure, tested) ----
export const pm5 = {
  // General status: elapsed .01 s, distance .1 m, drag factor in the last byte (0 until the flywheel has been measured)
  '0031': d => (d.byteLength >= 6 ? { time: u24(d, 0) / 100, dist: u24(d, 3) / 10, ...(d.byteLength >= 19 && d.getUint8(18) ? { drag: d.getUint8(18) } : {}) } : {}),
  // Additional status 1: stroke rate
  '0032': d => (d.byteLength >= 6 ? { spm: d.getUint8(5) === 255 ? 0 : d.getUint8(5) } : {}),
  // Additional status 2: total calories
  '0033': d => (d.byteLength >= 8 ? { cal: u16(d, 6) } : {}),
  // Stroke data: stroke count
  '0035': d => (d.byteLength >= 20 ? { st: u16(d, 18) } : {}),
};
export function parseRowerData(d) {
  const out = {}; if (d.byteLength < 2) return out;
  const f = u16(d, 0); let i = 2;
  const has = n => i + n <= d.byteLength;
  if (!(f & 1) && has(3)) { out.spm = d.getUint8(i) / 2; out.st = u16(d, i + 1); i += 3; }
  if (f & 2) i += 1;
  if (f & 4 && has(3)) { out.dist = u24(d, i); i += 3; }
  for (const b of [8, 16, 32, 64]) if (f & b) i += 2;
  if (f & 128) { // resistance is 1 or 2 bytes depending on the spec revision: let the packet length decide
    const rest = (f & 256 ? 5 : 0) + (f & 512 ? 1 : 0) + (f & 1024 ? 1 : 0) + (f & 2048 ? 2 : 0) + (f & 4096 ? 2 : 0);
    i += d.byteLength - i - rest === 1 ? 1 : 2;
  }
  if (f & 256) { if (has(2)) { const c = u16(d, i); if (c !== 0xffff) out.cal = c; } i += 5; }
  if (f & 512) i += 1; if (f & 1024) i += 1;
  if (f & 2048 && has(2)) out.time = u16(d, i);
  return out;
}

const timeout = (p, ms, msg) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(msg)), ms); })]).finally(() => clearTimeout(t)); };

export class Erg {
  constructor({ onReading, onStatus }) {
    this.onReading = onReading; this.onStatus = onStatus;
    this.state = 'off'; this.device = null; this.kind = null; this.simOn = false; this.lastData = 0; this.spm = 0; this.want = false; this.gen = 0;
    this._lost = this._lost.bind(this);
    setInterval(() => this._watch(), 1000);
  }
  // off | connecting | connected | reconnecting  (plus `silent` when connected without data)
  _set(s) { this.state = s; if (s !== 'connected') this.drag = null; this.onStatus(); }
  // Drag factor as text, or '' when there is none to show: only the PM5 (and the simulator) report it.
  get dragText() { return this.state !== 'connected' || !(this.kind === 'pm5' || this.simOn) ? '' : `D: ${this.drag ?? '–'}`; }
  get silent() { return this.state === 'connected' && Date.now() - this.lastData > 6000; }
  static get supported() { return !!(globalThis.navigator && navigator.bluetooth); }

  async connect(kind) {
    if (this.simOn) this.simulate(false);
    if (this.state === 'connected' && this.device && this.kind === kind) { this._drop(); return; } // link open but useless: start it over
    if (!Erg.supported) throw new Error('This browser has no Bluetooth. Use Chrome or Edge, on a site that starts with https.');
    const opts = kind === 'pm5'
      ? { filters: [{ namePrefix: 'PM5' }], optionalServices: [c2('0030')] }
      : { filters: [{ services: [0x1826] }, { namePrefix: 'Rogue' }, { namePrefix: 'ROGUE' }], optionalServices: [0x1826] };
    let dev; try { dev = await navigator.bluetooth.requestDevice(opts); } catch (e) { if (e.name === 'NotFoundError') return; throw e; }
    this.disconnect(); this.kind = kind; this.device = dev; this.want = true;
    dev.addEventListener('gattserverdisconnected', this._lost);
    this._loop('connecting');
  }
  disconnect() {
    this.want = false; this.gen++; const d = this.device; this.device = null;
    if (d) { d.removeEventListener('gattserverdisconnected', this._lost); try { d.gatt.disconnect(); } catch {} }
    if (!this.simOn) this._set('off');
  }
  _lost() { if (this.want && this.state !== 'reconnecting' && this.state !== 'connecting') this._loop('reconnecting'); }
  _drop() { try { this.device.gatt.disconnect(); } catch {} this._lost(); }
  async _loop(first) { // keeps trying for as long as it takes
    const gen = ++this.gen; this._set(first);
    for (let wait = 1000; this.want && gen === this.gen; wait = Math.min(wait * 1.6, 10000)) {
      try {
        await this._open(gen); if (gen !== this.gen) return;
        this.error = null; this.lastData = Date.now(); this._set('connected');
        if (this.device && !this.device.gatt.connected) this._lost(); return;
      } catch (e) {
        if (gen !== this.gen) return;
        this.error = e.message; try { this.device.gatt.disconnect(); } catch {}
        if (e.notRower) { this.disconnect(); this.onError?.('That device does not send rowing data. Pick the rower’s console.'); return; }
        await new Promise(r => setTimeout(r, wait));
      }
    }
  }
  async _open(gen) {
    const g = await timeout(this.device.gatt.connect(), 15000, 'Timed out');
    const src = `${this.kind}:${this.device.name || this.device.id}`;
    const cum = {}; let synth = 0, lastT = 0, sawStrokes = false;
    const sub = async (svc, id, parse, must) => {
      let ch; try { ch = await svc.getCharacteristic(id); } catch (e) { if (must) e.notRower = e.name === 'NotFoundError'; if (must) throw e; return; }
      ch.addEventListener('characteristicvaluechanged', ev => {
        if (gen !== this.gen) return;
        const p = parse(ev.target.value), now = Date.now(); this.lastData = now;
        if (p.spm != null) this.spm = p.spm;
        if (p.drag) this.drag = p.drag;
        if (p.st != null) sawStrokes = true;
        Object.assign(cum, p);
        // Consoles that never report a stroke count: estimate it from the stroke rate.
        if (!sawStrokes && lastT && this.spm) synth += this.spm * Math.min(3000, now - lastT) / 60000; lastT = now;
        if (p.dist != null) this.onReading({ src, dist: cum.dist, time: cum.time, st: sawStrokes ? cum.st : synth > 3 ? Math.floor(synth) : undefined, cal: cum.cal });
      });
      await timeout(ch.startNotifications(), 10000, 'Timed out');
    };
    if (this.kind === 'pm5') {
      const s = await timeout(g.getPrimaryService(c2('0030')), 10000, 'Timed out');
      for (const id of ['0032', '0033', '0035']) await sub(s, c2(id), pm5[id]);
      await sub(s, c2('0031'), pm5['0031'], true);
    } else {
      let s; try { s = await timeout(g.getPrimaryService(0x1826), 10000, 'Timed out'); } catch (e) { e.notRower = e.name === 'NotFoundError'; throw e; }
      await sub(s, 0x2ad1, parseRowerData, true);
    }
  }
  _watch() {
    const s = this.silent; if (s !== this._wasSilent) { this._wasSilent = s; this.onStatus(); }
    // A PM5 sends data all the time; 20 s of silence means the link is dead even if it looks open.
    if (this.kind === 'pm5' && this.want && this.state === 'connected' && Date.now() - this.lastData > 20000) this._drop();
    if (Date.now() - this.lastData > 5000) this.spm = 0;
  }

  // ---- simulator ----
  simulate(on) {
    if (on === this.simOn) return;
    if (on) {
      this.disconnect(); this.simOn = true; this.kind = 'sim'; this.sim = new SimRower();
      this.simTimer = setInterval(() => this._simTick(), 500); this._set('connected'); this.lastData = Date.now(); this._simTick();
    } else { this.simOn = false; clearInterval(this.simTimer); this.spm = 0; this._set('off'); }
  }
  _simTick() { const now = Date.now(); this.lastData = now; const r = this.sim.step(now, this.who?.() ?? null); this.spm = r.spm; this.drag = r.drag; this.onReading(r); }
}

// Fake rower: each person has a typical pace and rate, drifts around it, starts hard and fades a little.
export class SimRower {
  constructor() { this.d = this.t = this.st = this.cal = 0; this.last = null; this.who = undefined; this.n = 0; this.speed = 0; }
  step(now, who) {
    const dt = this.last == null ? 0 : Math.min(5, Math.max(0, (now - this.last) / 1000)); this.last = now;
    if (who !== this.who) { this.who = who; this.n = 0; this.day = (Math.random() - 0.5) * 5; }
    this.n += dt;
    const base = [118, 123, 127, 121][who] ?? 130, rate = [27, 25, 23, 29][who] ?? 22;
    this.drift = (this.drift || 0) * 0.98 + (Math.random() - 0.5) * 0.5;
    const pace = base + this.day + this.drift - 6 * Math.exp(-this.n / 15) + Math.min(6, this.n / 400);
    const target = who == null ? 0 : 500 / pace;                         // nobody rowing: the flywheel spins down
    this.speed += (target - this.speed) * Math.min(1, dt / (who == null ? 4 : 1.5)); if (this.speed < 0.05) this.speed = 0;
    const spm = this.speed > 1 ? rate + this.drift : 0;
    this.d += this.speed * dt; if (this.speed) this.t += dt; this.st += spm * dt / 60;
    this.cal += this.speed ? (300 + 4 * 2.8 * this.speed ** 3 * 0.8604) / 3600 * dt : 0;
    return { src: 'sim', dist: Math.round(this.d * 10) / 10, time: Math.round(this.t * 100) / 100, st: Math.floor(this.st), cal: Math.floor(this.cal), spm: Math.max(0, spm), drag: this.t > 3 ? 121 + Math.round(Math.sin(this.t / 40)) : null };
  }
}

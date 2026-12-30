// Team Row engine: all rules about time, meters, sessions and awards. No DOM here, so it can be tested in Node.

export const MIN_SESSION_MS = 10_000;   // shorter sessions are not official
export const UNDO_MS = 7_000;
export const MIN_PACE_M = 100;          // meters needed before a pace can win something
export const IMPOSSIBLE_PACE = 75;      // sec/500 m: a needed pace faster than 1:15 is "out of reach"
const MAX_SPEED = 10;                   // m/s, no human rows faster; used to reject bogus monitor jumps
const HOUR = 3_600_000, MIN = 60_000;

export const AWARDS = [
  { id: 'iron',  name: 'Iron Lungs',      desc: 'Most total meters',        locked: true },
  { id: 'speed', name: 'Speed Demon',     desc: 'Fastest average pace',     locked: true },
  { id: 'mara',  name: 'Marathon Man',    desc: 'Longest single session' },
  { id: 'rate',  name: 'Rate Machine',    desc: 'Highest average stroke rate' },
  { id: 'metro', name: 'Metronome',       desc: 'Steadiest pace across sessions' },
  { id: 'finish',name: 'Strong Finish',   desc: 'Biggest pace gain, start to finish' },
  { id: 'stroke',name: 'Stroke Machine',  desc: 'Most total strokes' },
  { id: 'smooth',name: 'Long and Smooth', desc: 'Most meters per stroke' },
];

// ---------- formatting ----------
export const fmtM = m => Math.floor((m || 0) + 1e-6).toLocaleString('en-US');
export const pace = (ms, m) => (m >= 1 && ms > 0 ? ms / 1000 / m * 500 : null);
export function fmtPace(s) {
  if (s == null || !isFinite(s) || s >= 3600) return '–';
  const t = Math.round(s * 10);
  return `${Math.floor(t / 600)}:${String(Math.floor(t % 600 / 10)).padStart(2, '0')}.${t % 10}`;
}
export function fmtDur(ms) {            // 1:02:03 or 2:03
  const s = Math.max(0, Math.floor(ms / 1000 + 1e-6)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
export const fmtHM = ms => {            // 5h 12m
  const m = Math.floor(ms / MIN), h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : m ? `${m}m` : `${Math.floor(ms / 1000)}s`;
};
export const fmtClock = remainingMs => fmtDur(Math.ceil(remainingMs / 1000 - 1e-6) * 1000);
// '#2A78D6', '2a78d6' or '2ad' -> '#2a78d6'; anything else -> null
export function parseHex(t) {
  const h = String(t).trim().replace(/^#/, '').toLowerCase();
  return /^[0-9a-f]{6}$/.test(h) ? `#${h}` : /^[0-9a-f]{3}$/.test(h) ? '#' + [...h].map(c => c + c).join('') : null;
}
export const signed = (v, d = 0) => (v < 0 ? '−' : '+') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const lengthLabel = h => {
  if (h < 1) { const m = Math.round(h * 600) / 10; return `${m}-Minute`; }
  return `${Math.round(h * 100) / 100}-Hour`;
};

// ---------- state ----------
const blank = () => ({ m: 0, st: 0, cal: 0, ms: 0, b: {} });
export function defaultSettings() {
  return {
    eventName: '', hours: 24, goal: 320000, machine: 'pm5',
    alarm: true, alarmSound: true, autoResults: true, goalLane: true, dark: false, schedOn: false, schedChime: true, sched: [],
    night: true, nightStart: '23:00', nightEnd: '05:00',
    captainUnlocked: false, captain: null,
    rowers: [['Rower 1', '#2a78d6'], ['Rower 2', '#e2620e'], ['Rower 3', '#0c9a86'], ['Rower 4', '#b8328f']]
      .map(([name, color]) => ({ name, color })),
  };
}
export function freshEvent() {
  return {
    startedAt: null, pausedAt: null, pausedMs: 0, ended: false,
    sessions: [], active: null, nextId: 1, carry: blank(), un: blank(),
    last: null, prev: null,                        // monitor counters at the last reading / before the last reset
    plan: { e0: 0, m0: 0 }, gh: [],                // pace-boat anchor, gap history [elapsedMs, gap, goalChanged?]
    hw: { team: 0, r: [0, 0, 0, 0] },              // highest totals already checked for milestones
  };
}
export const defaultState = () => ({ app: 'teamrow', v: 1, savedAt: 0, settings: defaultSettings(), ev: freshEvent() });

// Accepts anything (old save, backup file) and returns a safe, complete state, or null when it isn't ours.
export function sanitize(raw) {
  if (!raw || typeof raw !== 'object' || raw.app !== 'teamrow' || !raw.settings || !raw.ev) return null;
  const num = (v, d, lo = -Infinity, hi = Infinity) => (typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const bool = (v, d) => (typeof v === 'boolean' ? v : d);
  const time = (v, d) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);
  const rower = v => (Number.isInteger(v) && v >= 0 && v < 4 ? v : null);
  const D = defaultSettings(), S = raw.settings, E = raw.ev;
  const bucket = o => {
    o = o || {}; const b = {};
    for (const k in o.b || {}) if (/^-?\d+$/.test(k)) b[k] = num(o.b[k], 0, 0);
    return { m: num(o.m, 0, 0), st: num(o.st, 0, 0), cal: num(o.cal, 0, 0), ms: num(o.ms, 0, 0), b };
  };
  const settings = {
    eventName: String(S.eventName ?? '').slice(0, 40), hours: num(S.hours, 24, 0.05, 72), goal: num(S.goal, D.goal, 1, 1e8),
    machine: S.machine === 'ftms' ? 'ftms' : 'pm5',
    alarm: bool(S.alarm, true), alarmSound: bool(S.alarmSound, true), autoResults: bool(S.autoResults, true),
    goalLane: bool(S.goalLane, true), dark: bool(S.dark, false), schedOn: bool(S.schedOn, false), schedChime: bool(S.schedChime, true),
    sched: (Array.isArray(S.sched) ? S.sched : []).filter(t => t && rower(t.r) != null && typeof t.s === 'number' && isFinite(t.s) && t.s >= 0).slice(0, 2000).sort((a, b) => a.s - b.s).filter((t, i, L) => !i || t.s > L[i - 1].s).map(t => ({ r: t.r, s: Math.round(t.s) })), night: bool(S.night, true),
    nightStart: time(S.nightStart, D.nightStart), nightEnd: time(S.nightEnd, D.nightEnd),
    captainUnlocked: bool(S.captainUnlocked, false), captain: rower(S.captain),
    rowers: D.rowers.map((d, i) => {
      const r = (Array.isArray(S.rowers) && S.rowers[i]) || {};
      return { name: String(r.name ?? d.name).trim().slice(0, 14) || d.name, color: /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : d.color };
    }),
  };
  const ids = new Set(); let maxId = 0;
  const sessions = (Array.isArray(E.sessions) ? E.sessions : []).filter(s => s && rower(s.r) != null && typeof s.e0 === 'number' && Number.isInteger(s.id) && !ids.has(s.id) && ids.add(s.id))
    .map(s => { maxId = Math.max(maxId, s.id); return { id: s.id, r: s.r, t0: num(s.t0, 0), e0: s.e0, e1: s.e1 == null ? null : num(s.e1, s.e0, s.e0), ...bucket(s) }; });
  let active = sessions.some(s => s.id === E.active) ? E.active : null;
  for (const s of sessions) if (s.e1 == null && s.id !== active) s.e1 = s.e0;
  const counters = l => (l && typeof l === 'object' && typeof l.dist === 'number'
    ? { src: String(l.src ?? ''), dist: num(l.dist, 0, 0), time: l.time == null ? null : num(l.time, 0), st: l.st == null ? null : num(l.st, 0, 0), cal: l.cal == null ? null : num(l.cal, 0, 0), t: num(l.t, 0), e: num(l.e, 0) } : null);
  const ev = {
    startedAt: typeof E.startedAt === 'number' ? E.startedAt : null, pausedAt: typeof E.pausedAt === 'number' ? E.pausedAt : null,
    pausedMs: num(E.pausedMs, 0, 0), ended: bool(E.ended, false), sessions, active, nextId: maxId + 1,
    carry: bucket(E.carry), un: bucket(E.un), last: counters(E.last), prev: null,
    plan: { e0: num(E.plan?.e0, 0), m0: num(E.plan?.m0, 0, 0) },
    gh: (Array.isArray(E.gh) ? E.gh : []).filter(p => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1])).map(p => (p[2] ? [+p[0], +p[1], 1] : [+p[0], +p[1]])),
    hw: { team: num(E.hw?.team, 0, 0), r: [0, 1, 2, 3].map(i => num(E.hw?.r?.[i], 0, 0)) },
  };
  return { app: 'teamrow', v: 1, savedAt: num(raw.savedAt, 0), settings, ev };
}

// ---------- milestones ----------
const label = m => (m === 42195 ? 'Marathon' : m === 21097.5 ? 'Half marathon' : m === 160934.4 ? '100 miles' : `${(m / 1000).toLocaleString('en-US')} km`);
export function crossed(from, to, kind) {
  const fixed = kind === 'team' ? [42195, 160934.4] : [21097.5, 42195], step = kind === 'team' ? 50000 : 20000, out = [];
  for (const f of fixed) if (from < f && to >= f) out.push(f);
  for (let k = Math.floor(from / step) + 1; k * step <= to; k++) out.push(k * step);
  return out.sort((a, b) => a - b).map(m => ({ m, label: label(m) }));
}

export class Engine {
  constructor(state) { this.state = state; this.undoInfo = null; this.listeners = {}; }
  on(name, fn) { (this.listeners[name] ||= []).push(fn); }
  emit(name, data) { for (const f of this.listeners[name] || []) f(data); }
  get ev() { return this.state.ev; }
  get set() { return this.state.settings; }

  // ---- clock ----
  get length() { return Math.round(this.set.hours * HOUR); }
  elapsed(now) {
    const e = this.ev; if (e.startedAt == null) return 0;
    if (e.ended) return this.length;
    return Math.max(0, Math.min(this.length, (e.pausedAt ?? now) - e.startedAt - e.pausedMs));
  }
  remaining(now) { return this.length - this.elapsed(now); }
  get started() { return this.ev.startedAt != null; }
  get paused() { return this.ev.pausedAt != null && !this.ev.ended; }
  get running() { return this.started && !this.paused && !this.ev.ended; }
  get activeSession() { return this.ev.active == null ? null : this.ev.sessions.find(s => s.id === this.ev.active) || null; }
  get activeRower() { return this.activeSession?.r ?? null; }
  get eventName() { return this.set.eventName.trim() || `${lengthLabel(this.set.hours)} Row Challenge`; }

  // ---- switching ----
  switchTo(r, now) {
    this.tick(now);
    if (this.ev.ended) return { ok: false, why: 'ended' };
    if (this.paused) return { ok: false, why: 'paused' };
    const ev = this.ev, from = this.activeRower;
    const snap = structuredClone({ startedAt: ev.startedAt, sessions: ev.sessions, active: ev.active, nextId: ev.nextId, carry: ev.carry, un: ev.un, plan: ev.plan, gh: ev.gh, hwR: ev.hw.r });
    const first = ev.startedAt == null;
    if (first) this._start(now);
    const e = this.elapsed(now);
    this._endActive(e);
    if (from !== r) {
      const s = { id: ev.nextId++, r, t0: now, e0: e, e1: null, ...blank() };
      ev.sessions.push(s); ev.active = s.id;
    }
    this.undoInfo = { snap, log: [], until: now + UNDO_MS, from, to: from === r ? null : r };
    this.emit('switch', { from, to: this.undoInfo.to, first });
    return { ok: true, from, to: this.undoInfo.to, first };
  }
  _start(now) {
    const ev = this.ev;
    ev.startedAt = now; ev.pausedMs = 0; ev.pausedAt = null; ev.plan = { e0: 0, m0: this.total() }; ev.gh = [[0, 0]];
    if (ev.last) ev.last.e = 0; // nothing rowed before the start counts
  }
  startClock(now) { if (!this.started) { this._start(now); this.undoInfo = null; this.emit('change'); } }
  // Full length again from now. Sessions and meters stay; they move to negative time, before the new start.
  restartClock(now) {
    const ev = this.ev, E = this.elapsed(now), shift = Math.round(E);
    const reb = o => { const b = {}; for (const k in o.b) { const n = +k - Math.ceil(shift / MIN); b[n] = (b[n] || 0) + o.b[k]; } o.b = b; };
    for (const s of ev.sessions) { s.e0 -= shift; if (s.e1 != null) s.e1 -= shift; reb(s); }
    reb(ev.carry); reb(ev.un);
    ev.ended = false; this._start(now); this.undoInfo = null; this.emit('change');
  }
  canUndo(now) { return !!this.undoInfo && now < this.undoInfo.until && !this.paused && !this.ev.ended; }
  undo(now) {
    this.tick(now);
    if (!this.canUndo(now)) return false;
    const { snap, log } = this.undoInfo, ev = this.ev; this.undoInfo = null;
    const { hwR, ...rest } = snap; Object.assign(ev, rest); ev.hw.r = hwR;
    if (ev.startedAt == null) { if (ev.last) ev.last.e = 0; ev.hw.team = this.total(); }
    else for (const d of log) this._credit(d);
    this.tick(now); this.emit('change'); return true;
  }
  _endActive(e) {
    const ev = this.ev, s = this.activeSession; if (!s) return;
    if (e - s.e0 >= MIN_SESSION_MS) { this._mergeCarry(s); s.e1 = e; }
    else { // not official: everything moves on to the next real session
      ev.sessions.splice(ev.sessions.indexOf(s), 1);
      addTo(ev.carry, s); ev.carry.ms += e - s.e0;
    }
    ev.active = null;
  }
  _mergeCarry(s) { const c = this.ev.carry; if (!c.ms && !c.m && !c.st && !c.cal) return; addTo(s, c); this.ev.carry = blank(); }

  pause(now) { this.tick(now); if (!this.running) return false; this.ev.pausedAt = now; this.undoInfo = null; this.emit('change'); return true; }
  resume(now) { if (!this.paused) return false; this.ev.pausedMs += Math.max(0, now - this.ev.pausedAt); this.ev.pausedAt = null; this.emit('change'); return true; }

  // ---- time passing ----
  tick(now) {
    const ev = this.ev; if (!this.running) return;
    const raw = now - ev.startedAt - ev.pausedMs, e = this.elapsed(now);
    if (raw >= this.length) {
      this._sampleGap(this.length, true); this._endActive(this.length); this.undoInfo = null;
      ev.ended = true; this.emit('end', { late: raw - this.length }); return;
    }
    const s = this.activeSession;
    if (s && e - s.e0 >= MIN_SESSION_MS) this._mergeCarry(s);
    this._sampleGap(e);
  }
  _sampleGap(e, force) {
    const gh = this.ev.gh, step = Math.min(180_000, Math.max(1000, this.length / 1440));
    if (force || !gh.length || e - gh.at(-1)[0] >= step) gh.push([Math.round(e), Math.round(this.gap(e) * 10) / 10]);
  }

  // ---- monitor data ----
  // r: {src, dist, time?, st?, cal?}: running totals; missing fields are simply unknown in this packet.
  reading(r, now) {
    this.tick(now);
    const ev = this.ev, e = this.elapsed(now), L = ev.last;
    if (typeof r.dist !== 'number' || !isFinite(r.dist)) return 0;
    const cur = { src: r.src || '', dist: r.dist, time: r.time ?? null, st: r.st ?? null, cal: r.cal ?? null, t: now, e };
    if (!L || L.src !== cur.src) { ev.last = cur; ev.prev = null; return 0; } // first sight of this monitor: baseline only
    if (cur.st == null) cur.st = L.st; if (cur.cal == null) cur.cal = L.cal;
    const gapS = Math.max(0, (now - L.t) / 1000), possible = gapS * MAX_SPEED + 100;
    const timeBack = cur.time != null && L.time != null && cur.time < L.time - 1;
    let dm = cur.dist - L.dist, fresh = false;
    if (dm < 0 && !timeBack && dm > -3) return 0;            // rounding jitter: keep the old baseline
    if (dm < 0 || (timeBack && cur.dist <= possible)) {      // monitor was reset: everything it shows is new
      ev.prev = { dist: L.dist, st: L.st, cal: L.cal, got: 0, gotSt: 0, gotCal: 0 }; fresh = true;
      dm = cur.dist <= possible ? cur.dist : 0;
    } else if (dm > possible) {                              // impossible jump
      // a momentary zero that came back: credit only what is beyond the old total
      const p = ev.prev;
      dm = p && cur.dist >= p.dist && cur.dist - p.dist - p.got <= possible + 1000 ? Math.max(0, cur.dist - p.dist - p.got) : 0;
      if (p) { L.st = Math.max(L.st ?? 0, (p.st ?? 0) + p.gotSt); L.cal = Math.max(L.cal ?? 0, (p.cal ?? 0) + p.gotCal); }
      ev.prev = null;
    }
    const part = (a, b, max) => { if (a == null || b == null) return 0; const d = a < b ? a : a - b; return d > max ? 0 : d; };
    let ds = part(cur.st, L.st, gapS * 1.5 + 30), dc = part(cur.cal, L.cal, gapS * 1 + 30);
    if (cur.st < L.st && !fresh && L.st - cur.st < 3) { ds = 0; cur.st = L.st; }
    if (cur.cal < L.cal && !fresh && L.cal - cur.cal < 2) { dc = 0; cur.cal = L.cal; }
    if (ev.prev) { ev.prev.got += dm; ev.prev.gotSt += ds; ev.prev.gotCal += dc; }
    // Only the share of the gap when the clock was running counts (pause, before the start, after zero).
    const wall = now - L.t, f = !this.running ? 0 : wall > 0 ? Math.max(0, Math.min(1, (e - L.e) / wall)) : 1;
    const e0 = L.e; ev.last = cur;
    if (f <= 0 || (!dm && !ds && !dc)) return 0;
    const d = { dm: dm * f, ds: ds * f, dc: dc * f, e0: Math.min(e0, e), e1: e };
    if (this.undoInfo && now < this.undoInfo.until) this.undoInfo.log.push(d);
    this._credit(d);
    return d.dm;
  }
  _credit(d) {
    const ev = this.ev, o = this.activeSession || ev.un;
    o.m += d.dm; o.st += d.ds; o.cal += d.dc;
    const a = Math.floor(d.e0 / MIN), z = Math.floor(d.e1 / MIN), span = d.e1 - d.e0;
    if (a === z || span <= 0) o.b[z] = (o.b[z] || 0) + d.dm;
    else for (let k = a; k <= z; k++) {                       // after a long dropout, spread the meters over the gap
      const w = (Math.min(d.e1, (k + 1) * MIN) - Math.max(d.e0, k * MIN)) / span;
      if (w > 0) o.b[k] = (o.b[k] || 0) + d.dm * w;
    }
    this._milestones();
  }
  _milestones(silent) {
    const hw = this.ev.hw, T = this.total(), out = [];
    if (T > hw.team) { for (const c of crossed(hw.team, T, 'team')) out.push({ kind: 'team', ...c }); hw.team = T; }
    const per = [0, 0, 0, 0]; for (const s of this.ev.sessions) per[s.r] += s.m;
    per.forEach((m, r) => { if (m > hw.r[r]) { for (const c of crossed(hw.r[r], m, 'rower')) out.push({ kind: 'rower', r, ...c }); hw.r[r] = m; } });
    if (!silent) for (const o of out) this.emit('milestone', o);
  }
  silenceMilestones() { this._milestones(true); }

  // ---- goal ----
  total() { const e = this.ev; let t = e.un.m + e.carry.m; for (const s of e.sessions) t += s.m; return t; }
  paceMeters(e) {
    const { e0, m0 } = this.ev.plan, L = this.length, g = this.set.goal;
    if (e <= e0 || g <= m0) return m0; return L <= e0 ? g : m0 + (g - m0) * (e - e0) / (L - e0);
  }
  gap(e) { return this.total() - this.paceMeters(e); }
  goalInfo(now) {
    const left = this.set.goal - this.total(), rem = this.remaining(now);
    if (left <= 0) return { state: 'reached' };
    const need = rem * 0.98 / 1000 / left * 500;
    return need < IMPOSSIBLE_PACE ? { state: 'out' } : { state: 'open', need };
  }
  setGoal(g, now) {
    this.tick(now); if (g === this.set.goal) return;
    const e = this.elapsed(now);
    if (this.started && !this.ev.ended) {
      this.ev.gh.push([Math.round(e), this.gap(e)]);
      this.ev.plan = { e0: e, m0: this.total() }; this.ev.gh.push([Math.round(e), 0, 1]);
    }
    this.set.goal = g; this.undoInfo = null; this.emit('change');
  }
  setHours(h, now) {
    this.tick(now);
    if (this.ev.ended) return 'The challenge is over. Restart the clock or reset to change its length.';
    const e = this.elapsed(now);
    if (this.started && h * HOUR <= e + 1000) return `${fmtHM(e)} have already been rowed. Choose a longer challenge.`;
    if (this.started) this.ev.plan = { e0: e, m0: this.paceMeters(e) }; // pace boat carries on from where it is
    this.set.hours = h; this.emit('change'); return null;
  }

  reassign(id, r) {
    const s = this.ev.sessions.find(x => x.id === id); if (!s || s.r === r) return;
    s.r = r; this.undoInfo = null; this._milestones(true); this.emit('change');
  }
  // Where the schedule stands: the turn due now (cur), the next one, and times. null when the schedule is off.
  schedule(now) {
    const L = this.set.sched; if (!this.set.schedOn || !L.length || this.ev.ended) return null;
    const e = this.elapsed(now); let i = -1; while (i + 1 < L.length && L[i + 1].s <= e) i++;
    const cur = i >= 0 ? L[i] : null, next = L[i + 1] || null;
    return { e, i, cur, next, toNext: next ? next.s - e : null, left: (next ? next.s : this.length) - e, late: cur ? e - cur.s : 0 };
  }
  reset() { this.state.ev = freshEvent(); this.undoInfo = null; this.emit('change'); }

  // ---- statistics ----
  dur(s, e) { return (s.e1 ?? Math.max(e, s.e0)) - s.e0 + s.ms; }
  stats(now) {
    const e = this.elapsed(now);
    const rowers = this.set.rowers.map((r, i) => ({ i, name: r.name, color: r.color, m: 0, ms: 0, st: 0, cal: 0, sessions: [], best: null, longest: null }));
    for (const s of this.ev.sessions) {
      const R = rowers[s.r], ms = this.dur(s, e), prior = pace(R.ms, R.m), p = pace(ms, s.m);
      const x = { id: s.id, no: R.sessions.length + 1, r: s.r, t0: s.t0, e0: s.e0, e1: s.e1 ?? Math.max(e, s.e0), ms, m: s.m, st: s.st, cal: s.cal, pace: p, spm: ms > 0 ? s.st / (ms / MIN) : 0, live: s.id === this.ev.active, delta: prior != null && p != null ? p - prior : null };
      R.sessions.push(x); R.m += s.m; R.ms += ms; R.st += s.st; R.cal += s.cal;
      if (p != null && s.m >= MIN_PACE_M && (!R.best || p < R.best.pace)) R.best = x;
      if (!R.longest || ms > R.longest.ms) R.longest = x;
    }
    for (const R of rowers) { R.pace = pace(R.ms, R.m); R.spm = R.ms > 0 ? R.st / (R.ms / MIN) : 0; R.mps = R.st > 0 ? R.m / R.st : null; }
    const c = this.ev.carry, u = this.ev.un, sum = k => rowers.reduce((a, R) => a + R[k], 0);
    const team = { m: sum('m') + c.m + u.m, ms: sum('ms') + c.ms, st: sum('st') + c.st + u.st, cal: sum('cal') + c.cal + u.cal, loose: c.m + u.m };
    team.pace = pace(team.ms, team.m);
    const top = Math.max(...rowers.map(R => R.m));
    const fast = rowers.filter(R => R.m >= MIN_PACE_M).sort((a, b) => a.pace - b.pace)[0];
    return { e, rowers, team, leader: top >= 1 ? rowers.findIndex(R => R.m === top) : null, fastest: fast ? fast.i : null };
  }
  bars(binMin, count) { // meters per bin: [r0,r1,r2,r3,nobody]
    const out = Array.from({ length: count }, () => [0, 0, 0, 0, 0]);
    const put = (o, c) => { for (const k in o.b) { const i = Math.floor(k / binMin); if (k >= 0 && i < count) out[i][c] += o.b[k]; } };
    for (const s of this.ev.sessions) put(s, s.r); put(this.ev.un, 4); put(this.ev.carry, 4); return out;
  }

  // ---- awards ----
  awards(now, st = this.stats(now)) {
    const T = st.e, w = T >= 12 * HOUR ? 6 * HOUR : T / 2;
    const windowPace = (R, a, b) => {
      let m = 0, ms = 0;
      for (const s of R.sessions) { const own = s.e1 - s.e0, o = Math.min(b, s.e1) - Math.max(a, s.e0); if (o > 0 && own > 0) { m += s.m * o / own; ms += s.ms * o / own; } }
      return m >= MIN_PACE_M ? pace(ms, m) : null;
    };
    const val = {
      iron: R => (R.m >= 1 ? [R.m, `${fmtM(R.m)} m`] : null),
      speed: R => (R.m >= MIN_PACE_M ? [-R.pace, `${fmtPace(R.pace)} /500 m`] : null),
      mara: R => (R.longest && R.m >= 1 ? [R.longest.ms, fmtDur(R.longest.ms)] : null),
      rate: R => (R.st >= 1 ? [R.spm, `${R.spm.toFixed(1)} spm`] : null),
      metro: R => {
        const p = R.sessions.filter(s => s.m >= MIN_PACE_M).map(s => s.pace); if (p.length < 3) return null;
        const a = p.reduce((x, y) => x + y) / p.length, sd = Math.sqrt(p.reduce((x, y) => x + (y - a) ** 2, 0) / p.length);
        return [-sd, `±${sd.toFixed(1)} s`];
      },
      finish: R => { const a = windowPace(R, -Infinity, w), b = windowPace(R, T - w, Infinity); return a && b && a - b >= 0.05 ? [a - b, `${(a - b).toFixed(1)} s faster`] : null; },
      stroke: R => (R.st >= 1 ? [R.st, `${fmtM(R.st)} strokes`] : null),
      smooth: R => (R.st >= 1 && R.m >= 1 ? [R.mps, `${R.mps.toFixed(2)} m/stroke`] : null),
    };
    const ranks = AWARDS.map(a => st.rowers.map(R => { const v = val[a.id](R); return v && { r: R.i, v: v[0], text: v[1] }; }).filter(Boolean).sort((x, y) => y.v - x.v));
    const did = st.rowers.filter(R => R.m >= 1).map(R => R.i);
    // Try every way to hand out the awards; take the one that departs least from the real ranking.
    const cnt = [0, 0, 0, 0], pick = []; let best = null, bestCost = Infinity;
    const go = (k, cost) => {
      if (cost >= bestCost) return;
      if (k === AWARDS.length) { const c = cost + 1e4 * did.filter(r => !cnt[r]).length; if (c < bestCost) { bestCost = c; best = pick.slice(); } return; }
      const L = ranks[k]; let any = false;
      L.forEach((c, i) => {
        if (i && AWARDS[k].locked) return; if (cnt[c.r] >= 3) return; any = true;
        const loss = L[0].v !== 0 ? Math.min(1, Math.abs((L[0].v - c.v) / L[0].v)) : 0;
        cnt[c.r]++; pick[k] = c; go(k + 1, cost + (i ? 10 * i * i + loss : 0)); cnt[c.r]--;
      });
      if (!any || !L.length || !AWARDS[k].locked) { pick[k] = null; go(k + 1, cost + (L.length ? 1000 : 0)); }
    };
    go(0, 0);
    return AWARDS.map((a, k) => ({ ...a, r: best?.[k]?.r ?? null, text: best?.[k]?.text ?? null }));
  }

  // ---- CSV ----
  csv(now) {
    const st = this.stats(now), q = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s) && isNaN(+s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const d = t => { const x = new Date(t), p = n => String(n).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())} ${p(x.getHours())}:${p(x.getMinutes())}:${p(x.getSeconds())}`; };
    const f = (v, n = 1) => (v == null ? '' : v.toFixed(n)), sec = ms => Math.round(ms / 1000), P = p => (p == null ? '' : fmtPace(p));
    const rows = [['SESSIONS'], ['Rower', 'Session #', 'Start', 'Length', 'Length (s)', 'Meters', 'Pace /500m', 'Pace (s)', 'Diff vs avg pace (s)', 'SPM', 'Meters/stroke', 'Calories', 'Strokes', 'In progress']];
    const all = st.rowers.flatMap(R => R.sessions).sort((a, b) => a.e0 - b.e0);
    for (const s of all) rows.push([st.rowers[s.r].name, s.no, d(s.t0), fmtDur(s.ms), sec(s.ms), f(s.m), P(s.pace), f(s.pace), f(s.delta), f(s.spm), s.st ? f(s.m / s.st, 2) : '', Math.round(s.cal), Math.round(s.st), s.live ? 'yes' : '']);
    rows.push([], ['ROWER TOTALS'], ['Rower', 'Meters', 'Share %', 'Rowing time', 'Rowing time (s)', 'Avg pace /500m', 'Avg pace (s)', 'Avg SPM', 'Meters/stroke', 'Calories', 'Strokes', 'Sessions', 'Best session pace', 'Best session #']);
    for (const R of st.rowers) rows.push([R.name, f(R.m), st.team.m ? f(R.m / st.team.m * 100) : '', fmtDur(R.ms), sec(R.ms), P(R.pace), f(R.pace), f(R.spm), f(R.mps, 2), Math.round(R.cal), Math.round(R.st), R.sessions.length, R.best ? P(R.best.pace) : '', R.best?.no ?? '']);
    rows.push([], ['GROUP TOTALS'], ['Event', this.eventName], ['Clock started', this.started ? d(this.ev.startedAt) : ''], ['Challenge length (h)', this.set.hours], ['Time elapsed', fmtDur(st.e)], ['Team goal (m)', this.set.goal],
      ['Total meters', f(st.team.m)], ['Not credited to a rower (m)', f(st.team.loose)], ['Rowing time', fmtDur(st.team.ms)], ['Avg pace /500m', P(st.team.pace)], ['Calories', Math.round(st.team.cal)], ['Strokes', Math.round(st.team.st)]);
    return '\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n');
  }
}
function addTo(a, b) { a.m += b.m; a.st += b.st; a.cal += b.cal; a.ms += b.ms; for (const k in b.b) a.b[k] = (a.b[k] || 0) + b.b[k]; }

// ---------- rowing schedule ----------
// Time into the challenge: 0:20, 1:05:30, 23:40. Accepts what spreadsheets write back (0:20:00, 12:20:00 AM).
export function parseClock(t) {
  const m = /^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?\s*([AaPp][Mm])?$/.exec(String(t ?? '').trim()); if (!m) return null;
  let h = +m[1]; if (m[4]) { if (h < 1 || h > 12) return null; h = (h % 12) + (/p/i.test(m[4]) ? 12 : 0); }
  return ((h * 60 + +m[2]) * 60 + +(m[3] || 0)) * 1000;
}
export const fmtStart = ms => { const s = Math.round(ms / 1000), m = Math.floor(s / 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}${s % 60 ? ':' + String(s % 60).padStart(2, '0') : ''}`; };
// CSV with the columns Rower,Start. Returns the turns plus readable problems; nothing is used when there are errors.
export function parseSchedule(text, names, lengthMs) {
  const errs = [], list = [], low = names.map(n => n.trim().toLowerCase()); let dropped = 0, seen = 0;
  const rows = String(text ?? '').replace(/^\ufeff/, '').split(/\r\n|\n|\r/);
  rows.forEach((raw, k) => {
    const cells = raw.split(/[,;\t]/).map(c => c.trim().replace(/^"(.*)"$/, '$1').trim());
    if (!cells.join('')) return; seen++;
    const [who, when] = cells, n = k + 1;
    if (seen === 1 && parseClock(when) == null && /rower|name|who/i.test(who)) return; // header
    if (list.length + errs.length >= 2000) return;
    let r = low.indexOf(who.toLowerCase()); if (r < 0 && /^[1-4]$/.test(who)) r = +who - 1;
    const s = parseClock(when);
    if (r < 0) errs.push(`Line ${n}: “${who || '(empty)'}” is not one of the rowers (${names.join(', ')}).`);
    if (s == null) errs.push(`Line ${n}: “${when || '(empty)'}” is not a start time like 0:20 or 13:40.`);
    if (r < 0 || s == null) return;
    const prev = list.at(-1);
    if (prev && s <= prev.s) { errs.push(`Line ${n}: ${fmtStart(s)} is not later than the turn before it (${fmtStart(prev.s)}).`); return; }
    if (s >= lengthMs) { dropped++; return; }
    if (prev && prev.r === r) return; // same rower again: their turn simply carries on
    list.push({ r, s });
  });
  if (!list.length && !errs.length) errs.push('The file has no turns. Each line needs a rower and a start time, like: Anna,0:40');
  return { list, errs, dropped };
}
export function templateCSV(names, lengthMs) {
  const turn = lengthMs >= 2 * HOUR ? 20 * MIN : Math.max(MIN, Math.round(lengthMs / 12 / MIN) * MIN), rows = ['Rower,Start'];
  for (let s = 0, i = 0; s < lengthMs; s += turn, i++) rows.push(`${/[",]/.test(names[i % 4]) ? `"${names[i % 4].replace(/"/g, '')}"` : names[i % 4]},${fmtStart(s)}`);
  return '\ufeff' + rows.join('\r\n') + '\r\n';
}

// Night window, may cross midnight. Equal times mean "never".
export function nightNow(set, d) {
  if (!set.night || set.nightStart === set.nightEnd) return false;
  const t = d.getHours() * 60 + d.getMinutes(), p = s => +s.slice(0, 2) * 60 + +s.slice(3);
  const a = p(set.nightStart), b = p(set.nightEnd); return a < b ? t >= a && t < b : t >= a || t < b;
}

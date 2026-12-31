import { Engine, defaultState, sanitize, fmtM, fmtPace, fmtDur, fmtClock, fmtHM, pace, signed, parseHex, nightNow, UNDO_MS, parseSchedule, templateCSV, fmtStart } from './core.js';
import { Erg } from './erg.js';
import * as store from './store.js';
import * as snd from './audio.js';
import { esc, inkOn, tinted, NOBODY, binFor, hourly, gapChart, paceChart, donut } from './charts.js';
import { resultsHTML, resultsPNG } from './results.js';

const $ = id => document.getElementById(id), now = () => Date.now();
const txt = (el, s) => { if (el && el.textContent !== s) el.textContent = s; };
const html = (el, s) => { if (el._h !== s) { el._h = s; el.innerHTML = s; } };
const show = (el, on) => { if (el.hidden === on) el.hidden = !on; };
const reduced = matchMedia('(prefers-reduced-motion:reduce)').matches;

// Only one open copy may write the data.
const framed = window.top !== window; // shown inside another page as a preview: no downloads, Bluetooth or offline copy
if (navigator.locks && !framed) {
  const mine = await new Promise(r => navigator.locks.request('teamrow', { ifAvailable: true }, l => { r(!!l); return l && new Promise(() => {}); }).catch(() => r(true)));
  if (!mine) {
    document.body.innerHTML = '<div class="emp" style="padding-top:20vh;font-size:20px">Team Row is already open in another tab or window.<br>Close that one and this one starts by itself.</div>';
    await navigator.locks.request('teamrow', () => location.reload()); await new Promise(() => {});
  }
}

const saved = await store.load();
const g = new Engine(saved || defaultState());
const erg = new Erg({ onReading: r => g.reading(r, now()), onStatus: () => { drawStatus(); if ($('ovSettings')) drawErg(); } });
erg.who = () => (g.running ? g.activeRower : null);
erg.onError = m => toast(m, 6000);
const color = i => g.set.rowers[i].color, name = i => g.set.rowers[i].name;

// ---------- saving ----------
let dirty = false, lastSave = 0, saveWarned = false;
function persist() { dirty = false; lastSave = now(); if (!store.save(g.state) && !saveWarned) { saveWarned = true; toast('This device refuses to store data. Keep the app open and download a backup.', 9000); } }
addEventListener('pagehide', persist); document.addEventListener('visibilitychange', () => { if (document.hidden) persist(); else wake(); });
navigator.storage?.persist?.().catch(() => {});
g.on('change', () => { dirty = true; persist(); refresh(true); });

// ---------- keep the screen on ----------
let lock = null;
async function wake() { if (document.hidden || (lock && !lock.released)) return; try { lock = await navigator.wakeLock.request('screen'); } catch {} }
wake(); addEventListener('pointerdown', wake, true);

// ---------- small messages ----------
let toastT; function toast(m, ms = 3200) { txt($('toast'), m); show($('toast'), true); clearTimeout(toastT); toastT = setTimeout(() => show($('toast'), false), ms); }
function ask(title, body, ok, danger, solo) {
  return new Promise(res => {
    const a = $('ask'); a.innerHTML = `<div><h3>${esc(title)}</h3><p>${esc(body)}</p><div class="row">${solo ? '' : '<button class="b" id="askNo">Cancel</button>'}<button class="b ${danger ? 'd' : 'p'}" id="askYes">${esc(ok)}</button></div></div>`;
    show(a, true); ($('askNo') || $('askYes')).focus(); ask.done = v => { show(a, false); ask.done = null; res(v); };
    if ($('askNo')) $('askNo').onclick = () => ask.done?.(false); $('askYes').onclick = () => ask.done?.(true);
  });
}

// ---------- top bar ----------
async function connect() { if (framed) { toast('Bluetooth works in the hosted app. In this preview, turn on the simulator in Settings.', 6000); return; } graceFrom = now(); try { await erg.connect(g.set.machine); } catch (e) { toast(e.name === 'SecurityError' || e.name === 'NotAllowedError' ? 'Bluetooth is blocked for this page. Allow it in the browser and open the app from its own https address.' : e.message || 'Connecting failed. Try again.', 7000); } }
const connectLabel = () => (g.set.machine === 'pm5' ? 'Connect PM5' : 'Connect rower');
function drawStatus() {
  const s = erg.state, m = s === 'off' ? '' : s === 'connecting' ? 'Connecting…' : s === 'reconnecting' ? 'Reconnecting…' : erg.silent ? 'No data from erg' : 'ok';
  html($('status'), m === 'ok' ? '<span class="dot" role="img" aria-label="Connected"></span>' : `<button class="tb warn" data-connect>${m || connectLabel()}</button>`);
  txt($('drag'), erg.dragText); show($('drag'), !!erg.dragText);
  if (m === 'ok') show($('notice'), false);
}
document.addEventListener('click', e => { if (e.target.closest('[data-connect]')) connect(); });
let pauseAsk = 0;
$('pause').onclick = () => {
  if (g.paused) { graceFrom = now(); g.resume(now()); } else if (now() < pauseAsk) { pauseAsk = 0; g.pause(now()); show($('undo'), false); } else { pauseAsk = now() + 4000; refresh(); }
};
$('openSettings').onclick = () => openSettings();
$('stopMusic').onclick = () => stopMusic();
function music(on) { document.body.classList.toggle('music', on); show($('stopMusic'), on); }
function stopMusic() { snd.stopFinale(); music(false); }

// ---------- name buttons: press and hold ----------
const names = $('names');
names.innerHTML = [0, 1, 2, 3].map(i => `<button class="nm" data-i="${i}"><i></i><strong></strong><small></small></button>`).join('');
const nm = [...names.children]; let hold = null;
nm.forEach((b, i) => {
  const start = e => {
    if (hold || (e.button ?? 0) > 0) return; if (g.ev.ended) { toast('Time’s up! The challenge is over.'); return; }
    if (g.paused) { toast('The challenge is paused. Tap Resume first.'); return; }
    b.classList.add('holding'); hold = { b, t: setTimeout(() => { hold.done = true; b.classList.remove('holding'); doSwitch(i); }, 1000) };
  };
  const stop = hint => { if (!hold || hold.b !== b) return; clearTimeout(hold.t); b.classList.remove('holding'); if (!hold.done && hint) toast(i === g.activeRower ? `Hold ${name(i)} for 1 second to stop rowing` : `Hold ${name(i)} for 1 second to start rowing`); hold = null; };
  b.addEventListener('pointerdown', e => { start(e); }); b.addEventListener('pointerup', () => stop(true)); b.addEventListener('pointercancel', () => stop(false));
  b.addEventListener('pointerleave', () => stop(true)); b.addEventListener('contextmenu', e => e.preventDefault());
  b.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); start(e); } });
  b.addEventListener('keyup', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); stop(true); } }); b.addEventListener('blur', () => stop(false));
});
function doSwitch(i) {
  const r = g.switchTo(i, now());
  if (!r.ok) { toast(r.why === 'ended' ? 'Time’s up! The challenge is over.' : 'The challenge is paused. Tap Resume first.'); return; }
  try { navigator.vibrate?.(80); } catch {}
  graceFrom = now(); show($('toast'), false);
  const u = $('undo'); show(u, false); u.innerHTML = `<span>${esc(r.to == null ? `${name(r.from)} stopped rowing` : `${name(r.to)} is rowing`)}</span><button class="b y">Undo</button>`; void u.offsetWidth; show(u, true);
  u.querySelector('button').onclick = () => { if (g.undo(now())) { graceFrom = now(); toast(g.activeRower == null ? 'Undone. Nobody is rowing.' : `Undone. ${name(g.activeRower)} is rowing.`); } show(u, false); };
  persist(); refresh(true);
}

// ---------- race page ----------
const oars = (x, c = 'currentColor') => `<g transform="translate(${x - 50} 0)"><g class="oarT"><path d="M50 13L50-1" stroke="${c}" stroke-width="1.6"/><path d="M50 3L50-5" stroke="${c}" stroke-width="5"/></g><g class="oarB"><path d="M50 17L50 31" stroke="${c}" stroke-width="1.6"/><path d="M50 27L50 35" stroke="${c}" stroke-width="5"/></g></g>`;
const scull = `<svg viewBox="0 0 100 30" aria-hidden="true"><path d="M1 15C20 9 30 8.6 50 8.6S86 10.500 99 15C86 19.500 70 21.400 50 21.400S20 21 1 15Z" fill="currentColor"/><path d="M34 15C38 12.500 62 12.500 66 15C62 17.500 38 17.500 34 15Z" fill="#fff" opacity=".75"/>${oars(50)}<circle cx="47" cy="15" r="4.400" fill="currentColor" stroke="#fff" stroke-width="1.400"/></svg>`;
const quad = `<svg viewBox="0 0 100 30" aria-hidden="true"><path d="M0 15C20 10.500 30 10 50 10S84 11 100 15C84 19 70 20 50 20S20 19.500 0 15Z" fill="currentColor"/>${[26, 42, 58, 74].map(x => oars(x) + `<circle cx="${x - 2}" cy="15" r="2.600" fill="#fff"/>`).join('')}</svg>`;
$('lanes').innerHTML = `<div class="yas" hidden>YAAAASSSS</div><div class="lane goal"><div class="ln"><span id="goalT"></span><small id="goalS"></small></div><div class="water"><div class="buoys"></div><div class="boat ghost">${quad}</div><div class="boat team">${quad}<span class="gapL"></span></div></div><div class="rt"></div></div>` +
  [0, 1, 2, 3].map(i => `<div class="lane" data-i="${i}"><div class="ln"></div><div class="water"><div class="fx"></div><div class="boat"><div class="hearts"></div>${scull}</div></div><div class="rt"></div></div>`).join('');
const lanes = [...$('lanes').querySelectorAll('.lane[data-i]')].map(el => ({ el, ln: el.querySelector('.ln'), w: el.querySelector('.water'), boat: el.querySelector('.boat'), rt: el.querySelector('.rt'), fx: el.querySelector('.fx'), he: el.querySelector('.hearts') }));
const goalEl = $('lanes').querySelector('.goal'), yas = $('lanes').querySelector('.yas'), ghost = goalEl.querySelector('.ghost'), team = goalEl.querySelector('.team'), gapL = goalEl.querySelector('.gapL'), buoys = goalEl.querySelector('.buoys'), goalW = goalEl.querySelector('.water');
const COLS = [['Rower', 'Rower'], ['Meters', 'Meters'], ['Rowing time', 'Time'], ['Avg pace', 'Pace'], ['Avg SPM', 'SPM'], ['Cals', 'Cals'], ['Sessions', 'Sess'], ['Best session', 'Best']];
$('board').innerHTML = `<div class="br h">${COLS.map(([a, b]) => `<span><span class="w">${a}</span><span class="s">${b}</span></span>`).join('')}</div>` + [0, 1, 2, 3].map(i => `<button class="br" data-i="${i}">${'<span></span>'.repeat(8)}</button>`).join('');
const rowsEl = [...$('board').querySelectorAll('button.br')];
rowsEl.forEach((r, i) => { r.onclick = () => openSheet(i); });
const SMALL_RANGE = () => Math.max(100, Math.min(3000, g.length / 1000 * 0.03));

function drawRace(st, captainOn) {
  const on = g.running ? g.activeRower : null, act = g.activeRower, lead = st.leader, top = lead == null ? 0 : st.rowers[lead].m;
  const range = Math.max(SMALL_RANGE(), top - Math.min(...st.rowers.map(R => R.m)));
  const spin = on != null ? `${Math.max(1.4, Math.min(4, 60 / (erg.spm || 24))).toFixed(1)}s` : '';
  const laneH = lanes[0].el.clientHeight, W = lanes[0].w.clientWidth, bw = Math.round(Math.max(36, Math.min(W * .16, laneH * 2.2, 150)));
  if (drawRace.bw !== bw) { drawRace.bw = bw; $('lanes').style.setProperty('--bw', `${bw}px`); $('lanes').style.setProperty('--gw', `${Math.round(bw * .8)}px`); }
  st.rowers.forEach((R, i) => {
    const L = lanes[i], p = lead == null ? 0 : 1 - (top - R.m) / range;
    L.el.style.setProperty('--c', R.color); txt(L.ln, R.name); L.el.classList.toggle('on', i === act);
    L.boat.style.transform = `translateX(${Math.round(p * (W - bw - 6)) + 2}px)`; L.boat.classList.toggle('row', i === on); if (i === on && L.sd !== spin) { L.sd = spin; L.boat.style.setProperty('--sd', spin); }
    txt(L.rt, lead == null ? '' : i === lead ? 'LEAD' : `${fmtM(top - R.m)} m`); L.rt.classList.toggle('behind', lead != null && i !== lead);
    const c = captainOn && i === g.set.captain;
    html(L.he, c ? [0, 1, 2, 3].map(k => `<span class="heart" style="animation-delay:${-k * .5}s;margin-top:${-14 + k * 4}px">♥</span>`).join('') : '');
    html(L.fx, c ? Array.from({ length: 14 }, (_, k) => `<span class="spark" style="left:${(k * 37 + 5) % 97}%;top:${(k * 29) % 70}%;animation-delay:${-(k * .37) % 1.6}s">✦</span>`).join('') : '');
    const b = rowsEl[i], S = b.children; b.style.setProperty('--c', R.color); b.classList.toggle('on', i === act); txt(S[0], R.name);
    html(S[1], lead === i ? `<em>${fmtM(R.m)}</em>` : fmtM(R.m)); txt(S[2], fmtDur(R.ms)); html(S[3], st.fastest === i ? `<em>${fmtPace(R.pace)}</em>` : fmtPace(R.pace));
    txt(S[4], R.st ? R.spm.toFixed(1) : '–'); txt(S[5], fmtM(R.cal)); txt(S[6], String(R.sessions.length)); txt(S[7], R.best ? `${fmtPace(R.best.pace)} (#${R.best.no})` : '–');
  });
  show(yas, !!captainOn); if (captainOn) { const L = lanes[g.set.captain].el; yas.style.top = `${L.offsetTop + L.offsetHeight / 2}px`; yas.style.fontSize = `${Math.min(L.offsetHeight * 2.3, $('lanes').clientWidth / 6.6)}px`; }
  show(goalEl, g.set.goalLane); if (!g.set.goalLane) return;
  const gap = g.gap(st.e), gi = g.goalInfo(now()), GW = goalW.clientWidth;
  txt($('goalT'), `Goal ${fmtM(g.set.goal)} m`);
  txt($('goalS'), gi.state === 'reached' ? 'Goal reached!' : gi.state === 'out' ? 'out of reach' : `needs ${fmtPace(gi.need)} /500 m`);
  const gb = bw * .8, lab = 104, reach = Math.max(gb * .25, Math.min(GW * .3, GW / 2 - gb / 2 - lab)), x = reach * gap / (Math.abs(gap) + Math.max(15, g.length / 1000 * .004)), c = (GW - gb) / 2, G = Math.round(gap);
  $('lanes').style.setProperty('--off', `${Math.round(goalEl.clientHeight * .17)}px`);
  ghost.style.transform = `translateX(${Math.round(c)}px)`; team.style.transform = `translateX(${Math.round(c + x)}px)`; team.classList.toggle('row', on != null); if (spin) team.style.setProperty('--sd', spin);
  txt(gapL, `${signed(G)} m`); gapL.className = `gapL ${gap >= 0 ? 'r' : 'l neg'}`;
  buoys.style.backgroundPositionX = `${-((g.paceMeters(st.e) * 4) % 48).toFixed(1)}px`; // the course slides past the pace boat
}

let night = false; const dashInk = c => (night ? (inkOn(tinted(c)) === '#ffffff' ? '#fff' : '#1a0f05') : inkOn(c));
// ---------- session panel ----------
function drawSession(st) {
  const el = $('session'), s = g.activeSession;
  if (!s) {
    el.className = 'empty'; el.style.cssText = '';
    html(el, g.ev.ended ? '<h2>The challenge is over</h2><span>Open Settings to see the results</span>' : `<h2>Nobody is rowing</h2><span>Hold your name for 1 second to ${g.started ? 'start rowing' : 'start the challenge'}</span>`); return;
  }
  const R = st.rowers[s.r], x = R.sessions.find(q => q.id === s.id);
  el.className = ''; el.style.setProperty('--c', R.color); el.style.setProperty('--ci', dashInk(R.color));
  if (!el.querySelector('.vals')) html(el, `<h2><span class="hn"></span><span class="tl"></span></h2><div class="vals">${['Session meters', 'Rowing time', 'Average pace', 'Strokes per minute'].map(l => `<div class="v"><span>${l}</span><b></b><small></small></div>`).join('')}</div>`);
  txt(el.querySelector('.hn'), `${R.name}, session ${x.no}`); const sc = g.schedule(now()); txt(el.querySelector('.tl'), sc?.cur && sc.cur.r === s.r ? (sc.next ? `${fmtDur(Math.ceil(sc.left / 1000 - 1e-6) * 1000)} left in turn` : 'Last turn') : ''); const b = el.querySelectorAll('b'), sm = el.querySelectorAll('small');
  txt(b[0], fmtM(x.m)); txt(b[1], fmtDur(x.ms)); txt(b[2], x.m >= 10 ? fmtPace(x.pace) : '–'); txt(b[3], x.st >= 2 ? x.spm.toFixed(1) : '–');
  txt(sm[1], `total ${fmtDur(R.ms)}`); txt(sm[2], 'per 500 m');
}

// ---------- carousel ----------
const pages = $('pages'), view = $('view'), PAGES = ['The race', 'Meters per hour', 'Gap to goal', 'Pace and rowing time']; let cur = 0, lastTouch = 0, drag = null, swallow = 0;
$('dots').innerHTML = PAGES.map((p, i) => `<button aria-label="${p}" data-p="${i}"></button>`).join('');
function go(p, snap = true) { cur = Math.max(0, Math.min(PAGES.length - 1, p)); pages.classList.toggle('snap', snap); pages.style.transform = `translateX(${-100 * cur}%)`; [...$('dots').children].forEach((d, i) => d.classList.toggle('on', i === cur)); $('prev').style.visibility = cur ? '' : 'hidden'; $('next').style.visibility = cur < 3 ? '' : 'hidden'; [...pages.children].forEach((x, i) => { x.inert = i !== cur; }); lastTouch = now(); drawCharts(); }
$('prev').onclick = () => go(cur - 1); $('next').onclick = () => go(cur + 1); $('dots').onclick = e => { const b = e.target.closest('button'); if (b) go(+b.dataset.p); };
$('carousel').addEventListener('pointerdown', () => { lastTouch = now(); }, true); $('carousel').addEventListener('pointermove', () => { lastTouch = now(); }, true);
// Follows the finger once a drag is clearly sideways; taps and vertical drags stay with the page.
function swipe(el, api) {
  el.addEventListener('pointerdown', e => { if (e.isPrimary && !(e.button > 0)) drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: now(), el, dir: null, dx: 0, lx: e.clientX, lt: now(), v: 0 }; });
  el.addEventListener('pointermove', e => {
    const d = drag; if (!d || d.el !== el || e.pointerId !== d.id) return; d.dx = e.clientX - d.x; const dy = e.clientY - d.y;
    if (!d.dir) { if (Math.hypot(d.dx, dy) < 10) return; d.dir = Math.abs(d.dx) > Math.abs(dy) * 1.3 ? 'x' : 'y'; if (d.dir === 'x') try { el.setPointerCapture(e.pointerId); } catch {} }
    if (d.dir !== 'x') return; const t = now(); if (t > d.lt) { d.v = .6 * d.v + .4 * (e.clientX - d.lx) / (t - d.lt); d.lx = e.clientX; d.lt = t; } api.move(d.dx);
  });
  const end = e => { const d = drag; if (!d || d.el !== el || e.pointerId !== d.id) return; drag = null; if (d.dir !== 'x') return; swallow = now() + 350; const w = el.clientWidth, v = now() - d.lt > 120 ? 0 : d.v; api.end(e.type === 'pointercancel' ? 0 : d.dx < -w * .3 || (v < -.35 && d.dx < -20) ? 1 : d.dx > w * .3 || (v > .35 && d.dx > 20) ? -1 : 0); };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
}
addEventListener('click', e => { if (now() < swallow && e.detail) { e.stopPropagation(); e.preventDefault(); swallow = 0; } }, true);
swipe(view, { move: dx => { const edge = (cur === 0 && dx > 0) || (cur === 3 && dx < 0); pages.classList.remove('snap'); pages.style.transform = `translateX(calc(${-100 * cur}% + ${edge ? dx / 3 : dx}px))`; }, end: s => go(cur + s) });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!$('ask').hidden) ask.done?.(false); else closeTop(); return; }
  if (/INPUT|SELECT/.test(e.target.tagName) || !/^Arrow(Left|Right)$/.test(e.key)) return; const d = e.key === 'ArrowLeft' ? -1 : 1;
  const t = ovs.at(-1); if (t?.step) t.step(d); else if (!t) go(cur + d);
});
let chartAt = 0;
function drawCharts(all) {
  chartAt = now(); if (cur === 0 && !all && !drag) return; const st = g.stats(now());
  const put = (id, fn) => { const el = $(id), w = el.clientWidth, h = el.clientHeight; if (w > 60 && h > 60) html(el, fn(w, h, g, st)); };
  const want = p => all || Math.abs(p - cur) <= 1;
  if (want(1)) {
    const b = binFor(g.set.hours); txt($('hourT'), b === 60 ? 'Meters per hour' : `Meters per ${b === 1 ? 'minute' : `${b} minutes`}`);
    html($('hourL'), st.rowers.map(R => `<span><i style="background:${R.color}"></i>${esc(R.name)} (${st.team.m >= 1 ? (R.m / st.team.m * 100).toFixed(1) : '0.0'}%)</span>`).join('') + (st.team.loose >= 1 ? `<span><i style="background:${NOBODY}"></i>No name (${(st.team.loose / st.team.m * 100).toFixed(1)}%)</span>` : ''));
    put('hourP', hourly);
  }
  if (want(2)) put('gapP', gapChart); if (want(3)) { put('paceP', paceChart); put('donutP', donut); }
}
addEventListener('resize', () => { refresh(); drawCharts(true); });
let tipT; addEventListener('pointerdown', e => { const m = e.target.closest?.('[data-tip]'); show($('tip'), false); if (m) tip(m, e); });
addEventListener('pointermove', e => { if (e.pointerType !== 'mouse') return; const m = e.target.closest?.('[data-tip]'); if (m) tip(m, e); else show($('tip'), false); });
function tip(m, e) { const t = $('tip'); txt(t, m.dataset.tip); show(t, true); t.style.left = `${Math.max(4, Math.min(innerWidth - t.offsetWidth - 4, e.clientX - t.offsetWidth / 2))}px`; t.style.top = `${e.clientY - t.offsetHeight - 14 < 4 ? e.clientY + 18 : e.clientY - t.offsetHeight - 14}px`; clearTimeout(tipT); tipT = setTimeout(() => show(t, false), 4000); }

// ---------- full-screen panels ----------
const ovs = [];
function overlay(id, head, body, opt = {}) {
  closeOv(id); const el = document.createElement('section'); el.className = 'ov'; el.id = id; el.innerHTML = `<div class="ovh">${head}<button class="b p" data-close>Close</button></div><div class="ovb">${body}</div>`;
  $('overlays').append(el); const o = { id, el, ...opt }; ovs.push(o); el.querySelector('[data-close]').onclick = () => closeOv(id); $('app').inert = true; $('top').parentElement.inert = !document.body.classList.contains('music'); el.querySelector('[data-close]').focus({ preventScroll: true }); return o;
}
function closeOv(id) { const i = ovs.findIndex(o => o.id === id); if (i < 0) return; const [o] = ovs.splice(i, 1); o.el.remove(); o.onClose?.(); if (!ovs.length) $('app').inert = false; }
function closeTop() { const o = ovs.at(-1); if (o) closeOv(o.id); return !!o; }
const closeAll = () => { while (closeTop()); };
try { history.replaceState({ a: 0 }, ''); history.pushState({ a: 1 }, ''); addEventListener('popstate', () => { history.pushState({ a: 1 }, ''); if (!$('ask').hidden) ask.done?.(false); else closeTop(); }); } catch {}

// session sheet
function openSheet(i) {
  let who = i, idle = now();
  const o = overlay('ovSheet', '<button class="b sq" data-d="-1" aria-label="Previous rower">‹</button><button class="b sq" data-d="1" aria-label="Next rower">›</button><h2></h2>', '<div class="tw"><table><thead><tr><th>#</th><th>Start</th><th>Length</th><th>Meters</th><th>Pace</th><th>+/− Avg pace</th><th>SPM</th><th>Meters/stroke</th><th>Cals</th><th>Strokes</th></tr></thead><tbody></tbody><tfoot></tfoot></table></div>', {
    step: d => { who = (who + d + 4) % 4; idle = now(); o.el.querySelector('.tw').scrollTop = 0; o.draw(); },
    draw() {
      if (now() - idle > 30000) { closeOv('ovSheet'); return; }
      const R = g.stats(now()).rowers[who]; o.el.style.setProperty('--c', R.color); txt(o.el.querySelector('h2'), `${R.name}: sessions`); o.el.querySelector('.ovh').style.borderBottom = `8px solid ${R.color}`;
      const c = v => `<td>${v}</td>`;
      html(o.el.querySelector('tbody'), R.sessions.slice().reverse().map(s => `<tr class="${s.live ? 'now' : ''}">${c(s.no)}${c(s.live ? `<b>NOW</b> ${clockTime(s.t0)}` : clockTime(s.t0))}${c(fmtDur(s.ms))}${c(fmtM(s.m))}${c(R.best && s.id === R.best.id ? `<span class="best">${fmtPace(s.pace)}</span>` : fmtPace(s.pace))}${c(delta(s.delta))}${c(s.st ? s.spm.toFixed(1) : '–')}${c(s.st ? (s.m / s.st).toFixed(2) : '–')}${c(fmtM(s.cal))}${c(fmtM(s.st))}</tr>`).join('') || `<tr><td colspan="10" class="emp">${esc(R.name)} has not rowed yet</td></tr>`);
      html(o.el.querySelector('tfoot'), `<tr>${['Total', '', fmtDur(R.ms), fmtM(R.m), fmtPace(R.pace), '', R.st ? R.spm.toFixed(1) : '–', R.mps ? R.mps.toFixed(2) : '–', fmtM(R.cal), fmtM(R.st)].map(c).join('')}</tr>`);
    },
  });
  o.el.onclick = e => { const b = e.target.closest('[data-d]'); if (b) o.step(+b.dataset.d); };
  for (const t of ['pointerdown', 'touchmove', 'wheel', 'keydown']) o.el.addEventListener(t, e => { if (e.isTrusted) idle = now(); }, { capture: true, passive: true });
  o.draw();
}
const delta = d => { if (d == null) return '–'; const r = Math.round(d * 10) / 10; return r === 0 ? '0.0' : `<span class="${r < 0 ? 'up' : 'dn'}">${signed(r, 1)}</span>`; };
const clockTime = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// edit sessions
function openEdit() {
  const o = overlay('ovEdit', '<h2>Edit sessions</h2>', '<div class="tw"><table class="edit"><thead><tr><th>Rower and #</th><th>Start</th><th>Length</th><th>Meters</th><th>Pace</th><th>Who rowed it</th></tr></thead><tbody></tbody></table></div>', {
    draw() {
      const all = g.stats(now()).rowers.flatMap(R => R.sessions).sort((a, b) => b.id - a.id);
      html(o.el.querySelector('tbody'), all.map(s => `<tr class="${s.live ? 'now' : ''}" style="--c:${color(s.r)}"><td>${esc(name(s.r))} #${s.no}</td><td>${s.live ? '<b>NOW</b> ' : ''}${clockTime(s.t0)}</td><td>${fmtDur(s.ms)}</td><td>${fmtM(s.m)}</td><td>${fmtPace(s.pace)}</td><td><span class="who">${g.set.rowers.map((r, i) => `<button class="${i === s.r ? 'on' : ''}" aria-pressed="${i === s.r}" style="--c:${r.color};--ci:${inkOn(r.color)}" data-s="${s.id}" data-r="${i}">${esc(r.name)}</button>`).join('')}</span></td></tr>`).join('') || '<tr><td colspan="6" class="emp">No sessions yet. They appear here as soon as someone starts rowing.</td></tr>');
    },
  });
  // Live rows are redrawn while open, so act on press position rather than on the replaced button.
  o.el.querySelector('tbody').addEventListener('pointerup', e => { const b = e.target.closest('[data-s]'); if (b) swap(b); });
  o.el.querySelector('tbody').addEventListener('keydown', e => { const b = e.target.closest('[data-s]'); if (b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); swap(b); } });
  const swap = b => { if (o.moved) return; const r = +b.dataset.r, s = g.ev.sessions.find(x => x.id === +b.dataset.s); if (!s || s.r === r) return; g.reassign(s.id, r); show($('undo'), false); toast(`Session moved to ${name(r)}`); };
  let y0 = 0; o.el.addEventListener('pointerdown', e => { y0 = e.clientY; o.moved = false; }, true); o.el.addEventListener('pointermove', e => { if (e.buttons && Math.abs(e.clientY - y0) > 10) o.moved = true; }, true);
  o.draw();
}

// results
function openResults() {
  let page = 0, last = 0;
  const o = overlay('ovRes', `<h2>${g.ev.ended ? 'Results' : 'Results so far'}</h2><button class="b" data-save>Save image</button><button class="b" data-share>Share</button>`, '<div id="resV"><div class="resW"></div></div><div class="resnav"><button class="b sq" data-d="-1" aria-label="Previous">‹</button><div class="dots" id="resD" style="display:flex"></div><button class="b sq" data-d="1" aria-label="Next">›</button></div>', {
    step: d => o.go(page + d), go: p => { page = (p + 5) % 5; last = 0; $('resV').scrollTop = 0; o.draw(); },
    draw() {
      if (last && (g.ev.ended || now() - last < 3000)) return; last = now(); const w = o.el.querySelector('.resW'); html(w, resultsHTML(g, page, now(), w.clientWidth));
      html($('resD'), [0, 1, 2, 3, 4].map(i => `<button class="b" style="box-shadow:none;min-width:40px;padding:0 10px;${i === page ? 'background:var(--ink);color:#fff' : ''}" data-go="${i}">${i ? esc(name(i - 1)) : 'Group'}</button>`).join(''));
    },
    resize: () => { last = 0; o.draw(); },
  });
  const body = o.el.querySelector('.ovb'); body.id = 'resB';
  o.el.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return; if (b.dataset.d) o.step(+b.dataset.d); else if (b.dataset.go) o.go(+b.dataset.go);
    else if ('save' in b.dataset || 'share' in b.dataset) {
      b.disabled = true;
      try {
        const blob = await resultsPNG(g, page), file = new File([blob], `${slug(g.eventName)}-${page ? slug(name(page - 1)) : 'group'}.png`, { type: 'image/png' });
        if ('share' in b.dataset && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: g.eventName });
        else { download(file, file.name); if ('share' in b.dataset && !framed) toast('Sharing is not available here, so the image was saved instead.', 5000); }
      } catch (x) { if (x.name !== 'AbortError') toast(`The image was not created: ${x.message}`, 6000); }
      b.disabled = false;
    }
  };
  const w = o.el.querySelector('.resW'); swipe($('resV'), { move: dx => { w.style.transition = ''; w.style.transform = `translateX(${dx}px)`; }, end: s => { w.style.transition = 'transform .25s'; w.style.transform = ''; if (s) o.step(s); } });
  o.draw();
}
addEventListener('resize', () => ovs.forEach(o => o.resize?.()));
const slug = s => s.normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '') || 'team-row';
const day = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function download(blob, fn) { if (framed) { setTimeout(() => toast('Saving files works in the hosted app, not in this preview.', 5000)); return; } const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fn; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }

// settings
const sw = (k, l) => `<label class="f"><span>${l}</span><input type="checkbox" class="sw" data-sw="${k}" ${g.set[k] ? 'checked' : ''}></label>`;
function openSettings() {
  const o = overlay('ovSettings', '<h2>Settings</h2>', '', { draw() { nightHint(); } }); drawSettings();
  return o;
}
function drawSettings() {
  const o = ovs.find(x => x.id === 'ovSettings'); if (!o) return; const s = g.set, dis = g.ev.ended ? 'disabled' : '';
  o.el.querySelector('.ovb').innerHTML = `<div class="set"><div class="c">
  <fieldset><legend>Erg and display</legend><div id="ergF"></div></fieldset>
  <fieldset><legend>Challenge</legend>
    <label class="f"><span>Event name</span><input type="text" id="sName" maxlength="40" value="${esc(s.eventName)}" placeholder="${esc(autoName())}"></label>
    <label class="f"><span>Length in hours</span><input type="number" id="sHours" min="0.05" max="72" step="any" inputmode="decimal" value="${+s.hours.toFixed(4)}" ${dis}></label>
    <label class="f"><span>Team goal in meters</span><input type="number" id="sGoal" min="1" step="1" inputmode="numeric" value="${s.goal}" ${dis}></label>
    <button class="b" id="sClock">${g.started ? 'Restart clock' : 'Start clock'}</button></fieldset></div>
  <div class="c"><fieldset><legend>Rowers</legend>${s.rowers.map((r, i) => `<div class="f rw"><input type="color" data-col="${i}" value="${r.color}" aria-label="Color of rower ${i + 1}"><input type="text" class="hex" data-hex="${i}" maxlength="7" value="${r.color.toUpperCase()}" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Hex color of rower ${i + 1}"><input type="text" data-nm="${i}" maxlength="14" value="${esc(r.name)}" aria-label="Name of rower ${i + 1}">${s.captainUnlocked ? `<label class="cb"><input type="checkbox" data-cap="${i}" ${s.captain === i ? 'checked' : ''}>Captain</label>` : ''}</div>`).join('')}</fieldset>
  <fieldset><legend>Options</legend>${sw('alarm', 'Connection alarm')}${sw('alarmSound', 'Alarm sound')}${sw('autoResults', 'Show results at the end')}${sw('goalLane', 'Goal lane')}${sw('dark', 'Dark mode')}${sw('night', 'Night mode')}
    <div class="f"><input type="time" id="nA" value="${s.nightStart}" aria-label="Night mode starts"><span style="flex:none">to</span><input type="time" id="nB" value="${s.nightEnd}" aria-label="Night mode ends"></div><div class="hint" id="nH"></div></fieldset></div>
  <div class="c one"><fieldset><legend>Data</legend><div class="bt"><button class="b p" id="dRes">${g.ev.ended ? 'Show results' : 'Results so far'}</button><button class="b" id="dEdit">Edit sessions</button><button class="b" id="dCsv">Export CSV</button><button class="b" id="dBak">Download backup</button><button class="b" id="dRest">Restore backup</button><button class="b d" id="dReset">Reset everything</button></div><input type="file" id="dFile" accept=".json,application/json" hidden></fieldset>
  <fieldset><legend>Schedule</legend>${sw('schedOn', 'Rowing schedule')}${sw('schedChime', 'Changeover chime')}<div class="bt"><button class="b" id="sImp">Import schedule</button><button class="b" id="sTpl">Download template</button></div><div class="hint" id="sH"></div><input type="file" id="sFile" accept=".csv,text/csv,text/plain" hidden></fieldset></div></div>`;
  drawErg(); nightHint();
  const upd = () => { persist(); refresh(true); };
  $('sName').oninput = e => { s.eventName = e.target.value; dirty = true; refresh(true); };
  $('sHours').onchange = e => { const v = parseFloat(e.target.value), bad = !(v >= 0.05 && v <= 72) ? 'Choose a length from 0.05 hours (3 minutes) to 72 hours.' : v === s.hours ? null : g.setHours(v, now()); if (bad) { toast(bad, 5000); e.target.value = +s.hours.toFixed(4); } else { $('sName').placeholder = autoName(); toast(`Challenge length: ${fmtDur(g.length)}`); } };
  $('sGoal').onchange = e => { const v = Math.round(+e.target.value); if (!(v >= 1 && v <= 1e8)) { toast('Enter the goal in meters, for example 320000.'); e.target.value = s.goal; return; } if (v === s.goal) return; g.setGoal(v, now()); if (g.started) toast('New goal set. The pace boat restarts level with the team.', 4500); };
  $('sClock').onclick = async () => {
    const again = g.started;
    if (!await ask(again ? 'Restart the clock?' : 'Start the clock now?', again ? `The countdown goes back to ${fmtDur(g.length)} and starts right away. Sessions and meters so far are kept.` : 'The countdown starts right away, with nobody rowing yet.', again ? 'Restart clock' : 'Start clock')) return;
    graceFrom = now(); stopMusic(); g.silenceMilestones(); again ? g.restartClock(now()) : g.startClock(now()); drawSettings(); toast(again ? 'Clock restarted' : 'Clock started');
  };
  o.el.querySelectorAll('[data-nm]').forEach(el => { el.oninput = () => { const v = el.value.trim(); if (v) { s.rowers[el.dataset.nm].name = v; dirty = true; refresh(true); } }; el.onchange = () => { el.value = s.rowers[el.dataset.nm].name; upd(); }; });
  o.el.querySelectorAll('[data-col]').forEach(el => { el.oninput = () => { s.rowers[el.dataset.col].color = el.value; o.el.querySelector(`[data-hex="${el.dataset.col}"]`).value = el.value.toUpperCase(); dirty = true; refresh(true); }; });
  o.el.querySelectorAll('[data-hex]').forEach(el => {
    const r = s.rowers[el.dataset.hex], set = c => { r.color = c; o.el.querySelector(`[data-col="${el.dataset.hex}"]`).value = c; dirty = true; refresh(true); };
    el.onfocus = () => el.select(); el.onkeydown = e => { if (e.key === 'Enter') el.blur(); };
    el.oninput = () => { const c = parseHex(el.value); if (c && el.value.replace('#', '').trim().length === 6) set(c); }; // three digits may still be growing into six
    el.onchange = () => { const c = parseHex(el.value); if (c) { set(c); persist(); } else toast('Enter a hex color with 6 digits, for example #2A78D6.', 5000); el.value = r.color.toUpperCase(); };
  });
  o.el.querySelectorAll('[data-cap]').forEach(el => { el.onchange = () => { s.captain = el.checked ? +el.dataset.cap : null; o.el.querySelectorAll('[data-cap]').forEach(x => { if (x !== el) x.checked = false; }); upd(); }; });
  o.el.querySelectorAll('[data-sw]').forEach(el => { el.onchange = () => { s[el.dataset.sw] = el.checked; nightHint(); upd(); }; });
  for (const [id, k] of [['nA', 'nightStart'], ['nB', 'nightEnd']]) $(id).onchange = e => { if (e.target.value) s[k] = e.target.value.slice(0, 5); else e.target.value = s[k]; nightHint(); upd(); };
  schedHint();
  $('sTpl').onclick = () => { download(new Blob([templateCSV(s.rowers.map(r => r.name), g.length)], { type: 'text/csv;charset=utf-8' }), 'TeamRow-schedule-template.csv'); toast('Template saved to your downloads'); };
  $('sImp').onclick = () => $('sFile').click();
  $('sFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const p = parseSchedule(await f.text(), s.rowers.map(r => r.name), g.length);
    if (p.errs.length) { await ask('Schedule not loaded', p.errs.slice(0, 6).join('\n') + (p.errs.length > 6 ? `\n…and ${p.errs.length - 6} more` : ''), 'OK', false, true); return; }
    s.sched = p.list; s.schedOn = true; schedChimed = null; persist(); drawSettings(); refresh(true);
    toast(`Schedule loaded: ${p.list.length} turns` + (p.dropped ? `. ${p.dropped} after the end of the challenge left out.` : ''), 6000);
  };
  const so = o.el.querySelector('[data-sw="schedOn"]'); so.addEventListener('change', () => { if (so.checked && !s.sched.length) { so.checked = s.schedOn = false; persist(); toast('Import a schedule first'); $('sFile').click(); } schedHint(); });
  $('dRes').onclick = openResults; $('dEdit').onclick = openEdit;
  $('dCsv').onclick = () => { download(new Blob([g.csv(now())], { type: 'text/csv;charset=utf-8' }), `${slug(g.eventName)}-${day()}.csv`); toast('CSV saved to your downloads'); };
  $('dBak').onclick = () => { persist(); download(new Blob([JSON.stringify(g.state)], { type: 'application/json' }), `TeamRow-backup-${day()}.json`); toast('Backup saved to your downloads'); };
  $('dRest').onclick = () => $('dFile').click();
  $('dFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return; let st = null; try { st = sanitize(JSON.parse(await f.text())); } catch {}
    if (!st) { toast('That file is not a Team Row backup.', 5000); return; }
    if (!await ask('Restore this backup?', `It replaces everything in the app now. The backup was made ${new Date(st.savedAt).toLocaleString()}.`, 'Restore backup', true)) return;
    adopt(st); drawSettings(); toast('Backup restored', 4000);
  };
  $('dReset').onclick = async () => { if (!await ask('Reset everything?', 'This erases all rowing data, sessions and the clock, and it can’t be undone. Names, colors, options, event name and goal stay.', 'Erase rowing data', true)) return; stopMusic(); stopCelebrations(); show($('notice'), false); show($('undo'), false); g.reset(); drawSettings(); toast('Rowing data erased. Ready for a new challenge.', 4500); };
}
function schedHint() {
  const L = g.set.sched, el = $('sH'); if (!el) return;
  txt(el, !L.length ? 'No schedule loaded. Download the template to start.' : `${L.length} turns, ${name(L[0].r)} at ${fmtStart(L[0].s)} to ${name(L.at(-1).r)} at ${fmtStart(L.at(-1).s)}` + (g.set.schedOn ? '' : '. Turned off.'));
}
const autoName = () => { const n = g.set.eventName; g.set.eventName = ''; const a = g.eventName; g.set.eventName = n; return a; };
function drawErg() {
  const el = $('ergF'); if (!el) return; const on = erg.state !== 'off' && !erg.simOn, fs = !!document.fullscreenElement;
  html(el, `<div class="f"><span>${on ? esc(erg.state === 'connected' ? `Connected to ${erg.device?.name || 'rower'}` : 'Trying to reconnect…') : 'Rowing machine'}</span><button class="b p" id="eCon">${on ? 'Disconnect' : connectLabel()}</button></div>
  <div class="f"><span>Machine type</span><select id="eType" aria-label="Machine type"><option value="pm5" ${g.set.machine === 'pm5' ? 'selected' : ''}>Concept2 PM5</option><option value="ftms" ${g.set.machine === 'ftms' ? 'selected' : ''}>Rogue or standard</option></select></div>
  <label class="f"><span>Simulator (fake data)</span><input type="checkbox" class="sw" id="eSim" ${erg.simOn ? 'checked' : ''}></label>
  <label class="f"><span>Full screen</span><input type="checkbox" class="sw" id="eFs" ${fs ? 'checked' : ''}></label>`);
  $('eCon').onclick = () => (on ? erg.disconnect() : connect()); $('eSim').onchange = e => { graceFrom = now(); erg.simulate(e.target.checked); };
  $('eType').onchange = e => { g.set.machine = e.target.value; if (on) erg.disconnect(); persist(); drawErg(); drawStatus(); };
  $('eFs').onchange = async () => { try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch { toast('Full screen is not available here'); } el._h = ''; drawErg(); };
}
document.addEventListener('fullscreenchange', drawErg);
const t12 = s => { const d = new Date(2000, 0, 1, +s.slice(0, 2), +s.slice(3)); return clockTime(d); };
function nightHint() { const s = g.set, el = $('nH'); if (el) txt(el, !s.night ? 'Night mode is off' : s.nightStart === s.nightEnd ? 'Start and end are the same, so it never turns on' : nightNow(s, new Date()) ? `On now, until ${t12(s.nightEnd)}` : `Off now, starts at ${t12(s.nightStart)}`); }

// ---------- celebrations ----------
const cv = $('confetti'), cx = cv.getContext('2d'); let bits = [], confOn = false, cols = [], raf = 0;
function confetti(c) { cols = c; confOn = true; cv.width = innerWidth; cv.height = innerHeight; show(cv, true); if (!raf) { confetti.t = performance.now(); raf = requestAnimationFrame(frame); } }
function frame(t) {
  const dt = Math.min(.05, (t - confetti.t) / 1000); confetti.t = t; cx.clearRect(0, 0, cv.width, cv.height);
  if (confOn && bits.length < (reduced ? 25 : 170)) for (let i = 0; i < 4; i++) bits.push({ x: Math.random() * cv.width, y: -20, v: 160 + Math.random() * 220, a: Math.random() * 6, s: 2 + Math.random() * 6, w: 8 + Math.random() * 9, c: cols[Math.random() * cols.length | 0], d: Math.random() * 60 - 30 });
  bits = bits.filter(b => b.y < cv.height + 20);
  for (const b of bits) { b.y += b.v * dt; b.a += b.s * dt; b.x += (b.d + Math.sin(b.a) * 40) * dt; cx.save(); cx.translate(b.x, b.y); cx.rotate(b.a); cx.fillStyle = b.c; cx.fillRect(-b.w / 2, -b.w / 4 * Math.abs(Math.cos(b.a * 1.3)), b.w, b.w / 2 * Math.abs(Math.cos(b.a * 1.3)) + 1); cx.restore(); }
  if (confOn || bits.length) raf = requestAnimationFrame(frame); else { raf = 0; show(cv, false); }
}
const tint = (h, k) => '#' + [1, 3, 5].map(i => Math.round(parseInt(h.slice(i, i + 2), 16) * (1 - k) + 255 * k).toString(16).padStart(2, '0')).join('');
const queue = []; let playing = false;
g.on('milestone', m => { queue.push(m); dirty = true; if (!playing) nextMilestone(); });
async function nextMilestone() {
  const m = queue.shift(); if (!m) { playing = false; return; } playing = true; const b = $('banner'), t = m.kind === 'team', c = t ? '' : color(m.r);
  b.style.cssText = t ? '' : `--c:${c};--ci:${inkOn(c)}`; b.innerHTML = `<b>${esc(m.label)}!</b><span>${t ? 'The team just passed' : `${esc(name(m.r))} just passed`} ${fmtM(m.m)} meters</span>`;
  show(b, true); confetti(t ? g.set.rowers.map(r => r.color).concat('#ffc629') : [c, tint(c, .35), tint(c, .65), '#ffffff']);
  await snd.fanfare(); show(b, false); if (!timeUp) confOn = false; nextMilestone();
}
function stopCelebrations() { queue.length = 0; snd.stopFanfare(); show($('banner'), false); confOn = false; timeUp = false; show($('time'), false); clearTimeout(timeT); }
let timeUp = false, timeT;
g.on('end', ({ late }) => {
  persist(); show($('undo'), false); if (late > 60000 || !booted) return; // ended while the app was closed: no show, no song
  stopCelebrations(); closeAll(); timeUp = true; $('time').innerHTML = `<h2>TIME!</h2><b>${fmtM(g.total())} m</b><span>rowed by the team in ${esc(g.eventName)}</span>`; show($('time'), true);
  confetti(g.set.rowers.map(r => r.color).concat('#ffc629', '#ffffff')); music(true); snd.finale(() => music(false));
  timeT = setTimeout(() => { timeUp = false; confOn = false; show($('time'), false); if (g.set.autoResults) openResults(); }, 8000);
});

// ---------- connection alarm ----------
let graceFrom = now(), snooze = 0, lastM = now(), lastTotal = g.total(), ergLast = 0;
function alarmState(t) { // null or a message
  const T = g.total(); if (T > lastTotal + .05 || T < lastTotal) lastM = t; lastTotal = T;
  if (!g.set.alarm || !g.running || g.activeRower == null || t < snooze) return null;
  const data = Math.max(graceFrom, erg.lastData), m = Math.max(graceFrom, lastM);
  if (t - data >= 30000) return erg.state === 'connected' ? ['No data from the erg', 'The erg is connected but sends nothing. Wake the monitor.'] : ['Erg not connected', 'Meters are not being counted.'];
  if (t - m >= 60000) return ['No meters counting', 'Data arrives but the distance stands still. Check the monitor.'];
  return null;
}
function drawAlarm(t) {
  const a = alarmState(t), el = $('alarm'); show(el, !!a); snd.alarmSound(!!a && g.set.alarmSound);
  if (a) html(el, `<div><div><h3>${a[0]}</h3>${a[1]}</div><button class="b" data-connect>Reconnect</button><button class="b" data-snooze>Snooze 5 min</button></div>`);
}
$('alarm').onclick = e => { if (e.target.closest('[data-snooze]')) { snooze = now() + 300000; drawAlarm(now()); toast('Alarm snoozed for 5 minutes'); } };

// ---------- captain mode ----------
let taps = [];
$('totals').addEventListener('click', () => { const t = now(); taps = taps.filter(x => t - x < 3000); taps.push(t); if (taps.length >= 7) { taps = []; g.set.captainUnlocked = !g.set.captainUnlocked; persist(); toast(g.set.captainUnlocked ? 'Captain Mode Activated' : 'Captain Mode Deactivated', 2500); refresh(true); } });

// ---------- rowing schedule ----------
let schedChimed = null; const HEADS_UP = 30000; // flash and chime this long before a changeover
function drawSched(t) {
  const sc = g.schedule(t), el = $('sched'), a = g.activeRower; let flash = null, cls = '', msg = '', c = null;
  if (sc) {
    const { cur, next } = sc;
    if (!g.started) msg = `First up: ${name((cur || next).r)}`;
    else if (cur && a !== cur.r) { c = cur.r; flash = cur.r; if (sc.late < 60000) { cls = 'now'; msg = `${name(cur.r)}’s turn now`; } else { cls = 'late'; msg = `${name(cur.r)} is ${fmtDur(sc.late)} late`; } }
    else if (next) {
      msg = `Up next: ${name(next.r)} in ${fmtDur(Math.ceil(sc.toNext / 1000 - 1e-6) * 1000)}`;
      if (sc.toNext <= HEADS_UP && a !== next.r && g.running) {
        flash = next.r; cls = 'now'; c = next.r;
        if (schedChimed !== sc.i + 1) { schedChimed = sc.i + 1; if (g.set.schedChime) snd.chime(); }
      }
    } else msg = cur ? `Last turn: ${name(cur.r)} until the end` : '';
  }
  show(el, !!msg); txt(el, msg); el.className = cls;
  if (c != null) { el.style.setProperty('--c', color(c)); el.style.setProperty('--ci', dashInk(color(c))); }
  nm.forEach((b, i) => b.classList.toggle('due', i === flash && !g.paused));
}
// ---------- main loop ----------
function drawClock() {
  const t = now(); g.tick(t); const rem = g.remaining(t), s = fmtClock(rem), T = $('totals'), live = g.started && !g.ev.ended;
  txt($('clock'), s); T.classList.toggle('red', live && !g.paused && rem <= 20 * 60000 && rem > 0); T.classList.toggle('paused', g.paused);
  txt($('clockSub'), !g.started ? 'starts on first tap-in' : g.paused ? 'PAUSED' : g.ev.ended ? 'Time!' : '');
  const c = live && rem <= 10000 && rem > 0 ? Math.ceil(rem / 1000 - 1e-6) : 0; show($('count'), c > 0 && !g.paused); if (c) txt($('count'), String(c));
}
let lastFull = 0;
function refresh(force) {
  const t = now(); lastFull = t; const st = g.stats(t), on = g.activeRower;
  const cap = g.set.captainUnlocked && g.running && on != null && on === g.set.captain, changed = document.body.classList.contains('captain') !== cap || refresh.dark !== g.set.dark; refresh.dark = g.set.dark; document.body.classList.toggle('captain', cap);
  night = nightNow(g.set, new Date(t)); show($('nightTint'), night); $('app').classList.toggle('night', night && !cap);
  document.body.classList.toggle('dark', g.set.dark && !cap); document.querySelector('meta[name=theme-color]').content = g.set.dark ? '#04141a' : '#0b2b33'; try { localStorage.setItem('teamrow.dark', g.set.dark ? '1' : ''); } catch {}
  const title = cap ? '✨ CAPTAIN ON DECK ✨' : g.eventName; txt($('evName'), title); if (document.title !== title) document.title = title;
  drawClock(); txt($('teamM'), fmtM(st.team.m));
  show($('pause'), g.started && !g.ev.ended); if (pauseAsk && t > pauseAsk) pauseAsk = 0; txt($('pause'), g.paused ? 'Resume' : pauseAsk ? 'Tap again to pause' : 'Pause'); $('pause').classList.toggle('warn', g.paused || !!pauseAsk);
  nm.forEach((b, i) => { const a = i === on; b.style.setProperty('--c', color(i)); b.style.setProperty('--ci', dashInk(color(i))); b.style.setProperty('--fk', Math.min(1, 10 / name(i).length)); b.classList.toggle('on', a); b.classList.toggle('locked', g.paused || g.ev.ended); b.setAttribute('aria-pressed', a); txt(b.children[1], name(i)); txt(b.children[2], g.paused ? (a ? 'Rowing, paused' : 'Locked while paused') : g.ev.ended ? 'Finished' : a ? 'Rowing now' : 'Hold to row'); });
  drawSched(t); drawSession(st); drawRace(st, cap); drawStatus(); if (!g.canUndo(t)) show($('undo'), false);
  if (cur && t - lastTouch > 30000 && !drag) go(0); else if (changed || force || (cur && t - chartAt > 2000)) drawCharts(changed);
  ovs.slice().forEach(o => o.draw?.());
}
setInterval(() => { drawClock(); const t = now(); if (t - lastFull >= 240) { refresh(); drawAlarm(t); if ((dirty || g.running) && t - lastSave > 2500) persist(); } }, 80);

// ---------- start, restore, recover ----------
let booted = false;
function adopt(st) { // used for a restored backup
  stopMusic(); stopCelebrations(); show($('undo'), false); g.state = st; g.undoInfo = null; booted = false; g.silenceMilestones(); g.tick(now()); booted = true; graceFrom = now(); lastTotal = g.total(); g.emit('change'); recover();
}
function recover() {
  if (!g.started) return; const n = $('notice'), who = g.activeRower;
  const m = g.ev.ended ? 'The challenge is finished. Your results are saved.' : `Picked up where it left off. ${who == null ? 'Nobody was rowing' : `${name(who)} ${g.paused ? 'is up, clock paused' : 'is rowing'}`}.`;
  const need = !g.ev.ended && erg.state === 'off';
  n.innerHTML = `<span>${esc(m)}</span>${need ? `<button class="b y" data-connect>${connectLabel()}</button>` : ''}${g.ev.ended ? '<button class="b y" id="nRes">Show results</button>' : ''}<button class="b" id="nOk">${need ? 'Not now' : 'OK'}</button>`;
  show(n, true); $('nOk').onclick = () => show(n, false); if ($('nRes')) $('nRes').onclick = () => { show(n, false); openResults(); };
}
g.silenceMilestones(); g.tick(now()); booted = true; go(0, false); refresh(true); recover(); if (saved) persist();
window.addEventListener('beforeunload', persist);

// ---------- offline copy and updates ----------
if (!framed && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
  const t0 = now(); let touched = false; addEventListener('pointerdown', () => { touched = true; }, { once: true });
  navigator.serviceWorker.addEventListener('message', e => { if (e.data === 'updated' && !touched && erg.state === 'off' && now() - t0 < 60000) { persist(); location.reload(); } }); // otherwise the new version starts next time
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(() => navigator.serviceWorker.ready).then(r => { if (navigator.onLine) r.active?.postMessage('refresh'); }).catch(() => {});
}
window.teamrow = { g, erg, snd, go, openResults }; // handy for testing from the console

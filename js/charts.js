// All charts are plain SVG strings drawn at the size of their box.
import { fmtM, fmtPace, fmtHM, fmtDur, signed, pace } from './core.js';
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const HOUR = 3600e3, MIN = 60e3, r1 = v => Math.round(v * 10) / 10;
export const tinted = hex => '#' + [1, 3, 5].map((i, k) => Math.round(parseInt(hex.slice(i, i + 2), 16) * [.84, .68, .5][k]).toString(16).padStart(2, '0')).join(''); // a colour as seen through the night tint
export const NOBODY = '#8a9a9d';
export function inkOn(hex) { // white or dark ink, whichever reads better on the colour
  const l = [1, 3, 5].map(i => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
  const L = .2126 * l[0] + .7152 * l[1] + .0722 * l[2], dark = 0.0207; return 1.05 / (L + .05) >= Math.min(4.5, (L + .05) / (dark + .05)) ? '#ffffff' : '#0b2b33';
}
const open = (w, h, label) => `<svg viewBox="0 0 ${r1(w)} ${r1(h)}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(label)}">`;
function nice(max, n = 4) { const raw = Math.max(max, 1) / n, p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map(k => k * p).find(s => s >= raw); }
export const compact = v => (Math.abs(v) >= 10000 ? `${r1(v / 1000)}k` : Math.round(v).toLocaleString('en-US'));
const tickStep = (L, w) => [0.25, .5, 1, 2, 5, 10, 15, 30, 60, 120, 180, 240, 360, 720].map(m => m * MIN).find(s => L / s <= Math.max(3, w / 62)) || 1440 * MIN;
const tl = t => (t === 0 ? '0' : t % HOUR === 0 ? `${t / HOUR} h` : t < HOUR ? (t % MIN ? `${Math.floor(t / MIN)}:${String(t % MIN / 1000).padStart(2, '0')}` : `${t / MIN} min`) : `${Math.floor(t / HOUR)}:${String(t % HOUR / MIN).padStart(2, '0')}`);
function xAxis(L, x0, x1, y, grid) {
  const st = tickStep(L, x1 - x0); let s = '';
  for (let t = 0; t <= L + 1; t += st) { const x = x0 + (x1 - x0) * t / L; if (grid) s += `<line class="grid" x1="${r1(x)}" x2="${r1(x)}" y1="${grid}" y2="${y}"/>`; s += `<text class="ax" x="${r1(x)}" y="${y + 17}" text-anchor="${t === 0 ? 'start' : x > x1 - 12 ? 'end' : 'middle'}">${tl(t)}</text>`; }
  return s;
}
export const binFor = h => (h >= 3 ? 60 : h > 0.75 ? 10 : 1);

export function hourly(w, h, g, st) {
  const L = g.length, bin = binFor(g.set.hours), n = Math.ceil(L / MIN / bin - 1e-9), data = g.bars(bin, n);
  const tot = data.map(b => b.reduce((a, c) => a + c, 0)), max = Math.max(...tot, 1), step = nice(max), top = Math.ceil(max * 1.02 / step) * step;
  const x0 = 46, x1 = w - 6, y0 = h - 24, y1 = 26, X = t => x0 + (x1 - x0) * Math.min(t, L) / L, Y = v => y0 - (y0 - y1) * v / top;
  let s = open(w, h, 'Meters per time block by rower');
  for (let v = 0; v <= top + 1; v += step) s += `<line class="grid" x1="${x0}" x2="${x1}" y1="${r1(Y(v))}" y2="${r1(Y(v))}"/><text class="ax" x="${x0 - 6}" y="${r1(Y(v) + 4)}" text-anchor="end">${compact(v)}</text>`;
  s += xAxis(L, x0, x1, y0);
  if (g.started && !g.ev.ended) { const x = X(st.e); s += `<line x1="${r1(x)}" x2="${r1(x)}" y1="16" y2="${y0}" stroke="var(--ink)" stroke-width="1.5"/><text class="ax" style="fill:var(--ink)" x="${r1(x)}" y="12" text-anchor="${x > x1 - 14 ? 'end' : x < x0 + 14 ? 'start' : 'middle'}">now</text>`; }
  const cols = [...st.rowers.map(R => R.color), NOBODY], names = [...st.rowers.map(R => R.name), 'No name'];
  data.forEach((b, i) => {
    if (tot[i] < .5) return; const a = X(i * bin * MIN), z = X((i + 1) * bin * MIN), bw = Math.min(56, (z - a) * .78), x = (a + z - bw) / 2; let y = y0;
    const tip = `${tl(i * bin * MIN)} to ${tl(Math.min(L, (i + 1) * bin * MIN))}: ${fmtM(tot[i])} m` + b.map((v, k) => (v >= 1 ? `\n${names[k]}: ${fmtM(v)} m` : '')).join('');
    s += `<g data-tip="${esc(tip)}"><rect x="${r1(a)}" y="${y1}" width="${r1(z - a)}" height="${y0 - y1}" fill="transparent"/>`;
    b.forEach((v, k) => { const hh = y0 - Y(v); if (hh < .4) return; y -= hh; s += `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(bw)}" height="${r1(Math.max(.8, hh - (hh > 4 ? 2 : 0)))}" fill="${cols[k]}"/>`; });
    const cx = r1(x + bw / 2);
    s += z - a >= 38 ? `<text class="v halo" x="${cx}" y="${r1(y - 6)}" text-anchor="middle">${fmtM(tot[i])}</text>` : z - a >= 13 ? `<text class="v halo" style="font-size:13px" transform="translate(${r1(+cx + 4)} ${r1(Math.max(y - 5, y1 + 12))}) rotate(-90)">${compact(tot[i])}</text>` : '';
    s += '</g>';
  });
  return s + '</svg>';
}

export function gapChart(w, h, g, st) {
  const L = g.length, now = g.gap(st.e), pts = g.started ? [...g.ev.gh.filter(p => p[0] >= 0 && p[0] <= st.e), [st.e, now]] : [[0, 0]];
  let lo = 0, hi = 0; for (const p of pts) { if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; }
  const step = nice(Math.max(hi - lo, 40), 5); hi = Math.ceil((hi + step * .35) / step) * step; lo = Math.floor((lo - step * .35) / step) * step;
  const x0 = 58, x1 = w - 8, y0 = h - 24, y1 = 8, X = t => x0 + (x1 - x0) * t / L, Y = v => y0 - (y0 - y1) * (v - lo) / (hi - lo), z = r1(Y(0));
  let s = open(w, h, `Gap to goal pace, now ${signed(Math.round(now))} meters`);
  for (let v = lo; v <= hi + 1e-6; v += step) s += `<line class="grid" x1="${x0}" x2="${x1}" y1="${r1(Y(v))}" y2="${r1(Y(v))}"/><text class="ax" x="${x0 - 6}" y="${r1(Y(v) + 4)}" text-anchor="end">${Math.abs(v) < 1e-6 ? '0' : (v > 0 ? '+' : '−') + compact(Math.abs(v))}</text>`;
  s += xAxis(L, x0, x1, y0);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${r1(X(p[0]))} ${r1(Y(p[1]))}`).join(''), area = `${line}L${r1(X(pts.at(-1)[0]))} ${z}L${r1(X(pts[0][0]))} ${z}Z`;
  s += `<clipPath id="ga"><rect x="0" y="0" width="${w}" height="${z}"/></clipPath><clipPath id="gb"><rect x="0" y="${z}" width="${w}" height="${h}"/></clipPath>`;
  for (const [c, col] of [['ga', '#128a4a'], ['gb', '#d0382b']]) s += `<g clip-path="url(#${c})"><path d="${area}" fill="${col}" opacity=".2"/><path d="${line}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linejoin="round"/></g>`;
  s += `<line class="zero" x1="${x0}" x2="${x1}" y1="${z}" y2="${z}"/>`;
  for (const p of pts) if (p[2]) s += `<text class="ax" x="${r1(X(p[0]))}" y="${r1(z + (now >= 0 ? 30 : -22))}" text-anchor="${X(p[0]) > x1 - 60 ? 'end' : 'middle'}">new goal</text>`;
  const px = X(st.e), py = Y(now), right = px > x1 - 130;
  s += `<text class="ax" style="fill:var(--ink)" x="${right ? x0 + 6 : x1}" y="${r1(z + (now >= 0 ? 16 : -7))}" text-anchor="${right ? 'start' : 'end'}">on goal pace</text>`;
  if (g.started) s += `<circle class="ring" cx="${r1(px)}" cy="${r1(py)}" r="6" fill="${now >= 0 ? '#128a4a' : '#d0382b'}"/><text class="gapbig" style="fill:var(${now >= 0 ? '--up' : '--down'})" x="${r1(right ? px - 12 : px + 12)}" y="${r1(Math.max(22, Math.min(y0 - 6, py + (now >= 0 ? -8 : 22))))}" text-anchor="${right ? 'end' : 'start'}">${signed(Math.round(now))} m</text>`;
  return s + '</svg>';
}

function paceScale(list) {
  const v = list.slice().sort((a, b) => a - b); let lo = v[0] ?? 110, hi = Math.min(v.at(-1) ?? 130, (v[Math.floor(v.length / 2)] ?? 120) + 40);
  const step = [1, 2, 5, 10, 20, 30].find(s => (hi - lo + 2) / s <= 5) || 60; lo = Math.floor((lo - .6) / step) * step; hi = Math.ceil((hi + .6) / step) * step; return { lo, hi: Math.max(hi, lo + step), step };
}
const pT = p => fmtPace(p).slice(0, -2);
export function paceChart(w, h, g, st) {
  const L = g.length, all = st.rowers.flatMap(R => R.sessions).filter(s => s.pace && s.m >= 50);
  if (!all.length) return open(w, h, 'No sessions yet') + `<text x="${w / 2}" y="${h / 2}" text-anchor="middle" style="fill:var(--soft)">Each session appears here once it passes 50 m</text></svg>`;
  const { lo, hi, step } = paceScale(all.map(s => s.pace)), x0 = 44, x1 = w - 8, y0 = h - 24, y1 = 12, X = t => x0 + (x1 - x0) * Math.max(0, t) / L, Y = p => y1 + (y0 - y1) * (Math.min(p, hi) - lo) / (hi - lo);
  let s = open(w, h, 'Average pace of every session, faster is higher');
  for (let v = lo; v <= hi; v += step) s += `<line class="grid" x1="${x0}" x2="${x1}" y1="${r1(Y(v))}" y2="${r1(Y(v))}"/><text class="ax" x="${x0 - 6}" y="${r1(Y(v) + 4)}" text-anchor="end">${pT(v)}</text>`;
  s += xAxis(L, x0, x1, y0);
  const pts = st.rowers.map(R => R.sessions.filter(q => all.includes(q)).map(q => [X((q.e0 + q.e1) / 2), Y(q.pace), q]));
  st.rowers.forEach((R, i) => { if (pts[i].length > 1) s += `<path d="${pts[i].map((p, k) => `${k ? 'L' : 'M'}${r1(p[0])} ${r1(p[1])}`).join('')}" fill="none" stroke="${R.color}" stroke-width="2" opacity=".75"/>`; });
  st.rowers.forEach((R, i) => { for (const [x, y, q] of pts[i]) s += `<g data-tip="${esc(`${R.name}, session ${q.no}\n${fmtPace(q.pace)} /500 m\n${fmtM(q.m)} m in ${fmtDur(q.ms)}`)}"><circle cx="${r1(x)}" cy="${r1(y)}" r="14" fill="transparent"/><circle class="ring" cx="${r1(x)}" cy="${r1(y)}" r="6" fill="${R.color}"/></g>`; });
  return s + '</svg>';
}

export function donut(w, h, g, st) {
  const list = st.rowers.filter(R => R.ms >= 1000), T = list.reduce((a, R) => a + R.ms, 0), R0 = Math.max(40, Math.min(w, h) / 2 - 4), ri = R0 * .36, cx = w / 2, cy = h / 2;
  if (!T) return open(w, h, 'No rowing yet') + `<text x="${cx}" y="${cy}" text-anchor="middle" style="fill:var(--soft)">No rowing time yet</text></svg>`;
  let a = -Math.PI / 2, s = open(w, h, 'Rowing time per rower: ' + list.map(R => `${R.name} ${fmtHM(R.ms)}`).join(', ')), txt = '';
  const P = (r, t) => `${r1(cx + r * Math.cos(t))} ${r1(cy + r * Math.sin(t))}`;
  for (const R of list) {
    const f = R.ms / T, b = a + f * 2 * Math.PI, mid = (a + b) / 2, rm = (R0 + ri) / 2, big = f > .5 ? 1 : 0;
    s += `<g data-tip="${esc(`${R.name}: ${fmtDur(R.ms)} (${(f * 100).toFixed(1)}%)`)}">` + (f > .999
      ? `<circle cx="${cx}" cy="${cy}" r="${r1(rm)}" fill="none" stroke="${R.color}" stroke-width="${r1(R0 - ri)}"/>`
      : `<path class="ring" d="M${P(R0, a)}A${r1(R0)} ${r1(R0)} 0 ${big} 1 ${P(R0, b)}L${P(ri, b)}A${r1(ri)} ${r1(ri)} 0 ${big} 0 ${P(ri, a)}Z" fill="${R.color}"/>`) + '</g>';
    const t = fmtHM(R.ms), room = Math.min(R0 - ri - 8, f > .4 ? 1e9 : 2 * rm * Math.sin(f * Math.PI) * 1.25), fs = Math.max(7, Math.min(20, room / (Math.max(R.name.length * .5, t.length * .48)))), r2 = f > .999 ? rm : rm + R0 * .02;
    txt += `<text text-anchor="middle" pointer-events="none" style="fill:${inkOn(R.color)};font-family:var(--num);font-weight:700;font-size:${r1(fs)}px" x="${r1(cx + r2 * Math.cos(mid))}" y="${r1(cy + r2 * Math.sin(mid) - fs * .1)}">${esc(R.name)}<tspan x="${r1(cx + r2 * Math.cos(mid))}" dy="1.05em">${t}</tspan></text>`;
    a = b;
  }
  return s + txt + '</svg>';
}

export function personalChart(w, h, R) {
  const q = R.sessions.filter(s => s.pace && s.m >= 50); if (!q.length) return open(w, h, 'No sessions') + `<text x="${w / 2}" y="${h / 2}" text-anchor="middle">No sessions to chart yet</text></svg>`;
  const { lo, hi, step } = paceScale([...q.map(s => s.pace), R.pace]), x0 = 46, x1 = w - 14, y0 = h - 40, y1 = 30, X = i => (q.length === 1 ? (x0 + x1) / 2 : x0 + 22 + (x1 - x0 - 44) * i / (q.length - 1)), Y = p => y1 + (y0 - y1) * (Math.min(p, hi) - lo) / (hi - lo);
  let s = open(w, h, `${R.name}: pace by session`);
  for (let v = lo; v <= hi; v += step) s += `<line class="grid" x1="${x0}" x2="${x1}" y1="${r1(Y(v))}" y2="${r1(Y(v))}"/><text class="ax" x="${x0 - 6}" y="${r1(Y(v) + 4)}" text-anchor="end">${pT(v)}</text>`;
  const k = Math.ceil(q.length / Math.floor((x1 - x0) / 34)); q.forEach((x, i) => { if (i % k === 0) s += `<text class="ax" x="${r1(X(i))}" y="${y0 + 17}" text-anchor="middle">${x.no}</text>`; });
  s += `<text class="ax" x="${(x0 + x1) / 2}" y="${h - 4}" text-anchor="middle">Session number</text>`;
  const ya = Y(R.pace); s += `<line class="zero" x1="${x0}" x2="${x1}" y1="${r1(ya)}" y2="${r1(ya)}"/><line class="zero" x1="${x1 - 138}" x2="${x1 - 110}" y1="9" y2="9"/><text x="${x1}" y="14" text-anchor="end">average ${fmtPace(R.pace)}</text>`;
  if (q.length > 1) s += `<path d="${q.map((p, i) => `${i ? 'L' : 'M'}${r1(X(i))} ${r1(Y(p.pace))}`).join('')}" fill="none" stroke="${R.color}" stroke-width="2"/>`;
  q.forEach((p, i) => { const best = R.best && p.id === R.best.id; s += `<circle class="ring" cx="${r1(X(i))}" cy="${r1(Y(p.pace))}" r="${best ? 9 : 6}" fill="${R.color}" data-tip="${esc(`Session ${p.no}: ${fmtPace(p.pace)} /500 m`)}"/>`; if (best) s += `<text x="${r1(Math.max(x0 + 34, Math.min(x1 - 34, X(i))))}" y="${r1(Y(p.pace) - 14)}" text-anchor="middle" style="font-weight:700;paint-order:stroke;stroke:var(--card);stroke-width:4px">best ${fmtPace(p.pace)}</text>`; });
  return s + '</svg>';
}

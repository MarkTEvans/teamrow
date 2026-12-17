import { fmtM, fmtPace, fmtDur } from './core.js';
import { esc, inkOn, personalChart } from './charts.js';
const dateLine = g => { const f = t => new Date(t).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }); const a = g.ev.startedAt || Date.now(); const z = g.ev.ended ? a + g.ev.pausedMs + g.length : Math.max(a, Date.now()); return f(a) === f(z) || !g.started ? f(a) : `${f(a)} to ${f(z)}`; };
const badges = list => (list.length ? `<div class="aw">${list.map(a => `<div class="bd" title="${esc(a.desc)}"><b>${esc(a.name)}</b>${esc(a.text)}</div>`).join('')}</div>` : '');
const dl = rows => `<dl>${rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl>`;

export function resultsHTML(g, page, now, width) {
  const st = g.stats(now), aw = g.awards(now, st), T = st.team, state = g.ev.ended ? 'Final results' : 'Results so far';
  if (page === 0) return `<div class="res"><div><h3>${esc(g.eventName)}</h3><div class="dt">${state}, ${dateLine(g)}</div></div>
    <div class="big"><div><b>${fmtM(T.m)} m</b><span>Total meters</span></div><div><b>${fmtDur(T.ms)}</b><span>Rowing time</span></div><div><b>${fmtPace(T.pace)}</b><span>Average pace /500 m</span></div></div>
    <div class="cards">${st.rowers.map(R => `<button class="rc" data-go="${R.i + 1}" style="--c:${R.color}"><h4>${esc(R.name)}</h4><div class="m">${fmtM(R.m)} m</div>${dl([['Rowing time', fmtDur(R.ms)], ['Average pace', fmtPace(R.pace)], ['Average SPM', R.st ? R.spm.toFixed(1) : '–'], ['Sessions', R.sessions.length]])}${badges(aw.filter(a => a.r === R.i))}</button>`).join('')}</div></div>`;
  const R = st.rowers[page - 1], wide = width > 900, cw = wide ? (width - 40) * .62 - 32 : width - 72;
  return `<div class="res" style="--c:${R.color}"><div class="ph"><div><h3>${esc(R.name)}</h3><div class="dt">${esc(g.eventName)}, ${state.toLowerCase()}</div></div>${badges(aw.filter(a => a.r === R.i))}</div>
    <div class="big"><div><b>${fmtM(R.m)} m</b><span>Total meters</span></div><div><b>${fmtDur(R.ms)}</b><span>Rowing time</span></div><div><b>${fmtPace(R.pace)}</b><span>Average pace /500 m</span></div><div><b>${T.m >= 1 ? (R.m / T.m * 100).toFixed(1) : '0.0'}%</b><span>Share of group meters</span></div></div>
    <div class="pers"><div><h4>Pace by session</h4>${personalChart(Math.max(240, cw), wide ? 300 : 280, R)}</div><div><h4>Details</h4>${dl([['Sessions', R.sessions.length], ['Best session', R.best ? `${fmtPace(R.best.pace)} (#${R.best.no})` : '–'], ['Longest session', R.longest ? `${fmtDur(R.longest.ms)} (#${R.longest.no})` : '–'], ['Average stroke rate', R.st ? `${R.spm.toFixed(1)} spm` : '–'], ['Meters per stroke', R.mps ? R.mps.toFixed(2) : '–'], ['Calories', fmtM(R.cal)], ['Strokes', fmtM(R.st)]])}</div></div></div>`;
}

// Turns a results screen into a PNG: the same HTML and styles inside an SVG image, fonts included.
let cssP = null;
const b64 = async url => { const b = new Uint8Array(await (await fetch(url)).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
async function css() {
  let t = await (await fetch('css/app.css')).text();
  for (const m of new Set([...t.matchAll(/url\(\.\.\/(fonts\/[^)]+)\)/g)].map(x => x[1]))) t = t.replaceAll(`../${m}`, `data:font/woff2;base64,${await b64(m)}`);
  return t;
}
export async function resultsPNG(g, page) {
  const W = 1200, box = document.createElement('div'); box.className = 'resW'; box.style.cssText = `position:fixed;left:-9999px;top:0;width:${W}px;min-height:0`;
  box.innerHTML = resultsHTML(g, page, Date.now(), W); document.body.append(box); const H = Math.ceil(box.scrollHeight);
  box.style.cssText = `width:${W}px;height:${H}px`; const xml = new XMLSerializer().serializeToString(box); box.remove();
  const style = (await (cssP ||= css())).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const mode = document.body.classList.contains('captain') ? 'captain' : document.body.classList.contains('dark') ? 'dark' : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject width="100%" height="100%"><body xmlns="http://www.w3.org/1999/xhtml" class="${mode}" style="margin:0;animation:none"><style>${style}</style>${xml}</body></foreignObject></svg>`;
  const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await img.decode(); await new Promise(r => setTimeout(r, 120)); // fonts inside the image settle
  const c = document.createElement('canvas'); c.width = W * 2; c.height = H * 2; const x = c.getContext('2d'); x.fillStyle = mode === 'dark' ? '#071d24' : '#eef4f3'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('The image could not be created'))), 'image/png'));
}

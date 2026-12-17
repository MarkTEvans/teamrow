// Saves the whole state on the device: localStorage (instant) plus an IndexedDB copy (survives sudden power loss better).
import { sanitize } from './core.js';
const KEY = 'teamrow.state';
let dbp = null;
const db = () => dbp ||= new Promise((ok, no) => {
  const r = indexedDB.open('teamrow', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}).catch(() => null);
export async function load() {
  const found = [];
  try { const s = sanitize(JSON.parse(localStorage.getItem(KEY))); if (s) found.push(s); } catch {}
  try {
    const d = await Promise.race([db(), new Promise(r => setTimeout(r, 2500, null))]);
    if (d) { const raw = await new Promise((ok, no) => { const q = d.transaction('kv').objectStore('kv').get(KEY); q.onsuccess = () => ok(q.result); q.onerror = no; }); const s = raw && sanitize(JSON.parse(raw)); if (s) found.push(s); }
  } catch {}
  return found.sort((a, b) => b.savedAt - a.savedAt)[0] || null;
}
let busy = false;
export function save(state) {
  state.savedAt = Date.now(); const txt = JSON.stringify(state); let ok = false;
  try { localStorage.setItem(KEY, txt); ok = true; } catch {}
  if (!busy) { busy = true; db().then(d => { if (!d) return; const t = d.transaction('kv', 'readwrite', { durability: 'strict' }); t.objectStore('kv').put(txt, KEY); return new Promise(r => { t.oncomplete = t.onerror = t.onabort = r; }); }).catch(() => {}).finally(() => { busy = false; }); }
  return ok;
}

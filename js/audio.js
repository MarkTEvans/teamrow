// Plays the three sound files in /sounds. They are loaded up front so they also work offline.
const el = {};
for (const n of ['alarm', 'fanfare', 'finale', 'chime']) {
  const a = el[n] = new Audio(); a.preload = 'auto'; a.src = `sounds/${n}.mp3`;
  fetch(a.src).then(r => (r.ok ? r.blob() : Promise.reject())).then(b => { if (a.paused) a.src = URL.createObjectURL(b); }).catch(() => {});
}
el.alarm.loop = true;
let retry = null; // a browser may refuse sound until the screen has been touched once
addEventListener('pointerdown', () => { const f = retry; retry = null; f?.(); }, true);

export function alarmSound(on) {
  if (on) { if (el.alarm.paused) el.alarm.play().catch(() => { retry = () => { if (alarmSound.want) el.alarm.play().catch(() => {}); }; }); }
  else if (!el.alarm.paused) { el.alarm.pause(); el.alarm.currentTime = 0; }
  alarmSound.want = on;
}
// Resolves when the fanfare ends, so the banner lasts exactly as long as the sound (6 s if no sound can play).
export function fanfare() {
  const a = el.fanfare; a.currentTime = 0;
  return new Promise(res => {
    let t; const end = () => { clearTimeout(t); a.onended = a.onerror = a.onpause = null; res(); };
    a.onended = a.onerror = a.onpause = end;
    a.play().then(() => { t = setTimeout(end, ((isFinite(a.duration) ? a.duration : 30) + 1) * 1000); }).catch(() => { a.onended = a.onerror = a.onpause = null; t = setTimeout(res, 6000); });
  });
}
export function chime() { const a = el.chime; a.currentTime = 0; a.play().catch(() => {}); }
export function stopFanfare() { el.fanfare.pause(); }
export function finale(onEnd) {
  const a = el.finale; a.currentTime = 0; a.onended = onEnd;
  a.play().catch(() => { retry = () => { if (a.onended) a.play().catch(() => {}); }; });
}
export function stopFinale() { const a = el.finale; a.onended = null; a.pause(); a.currentTime = 0; }
export const debug = el;

// Timers: blijven doorlopen als je van scherm wisselt, en geven een
// geluidssignaal plus trilling als ze aflopen.
import { esc, formatClock } from './util.js';

const timers = [];
let dock = null;
let tick = null;
let audioCtx = null;
let alarmLoop = null;

function ensureAudio() {
  // Moet vanuit een tik van de gebruiker gebeuren (iOS-regel).
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch (e) { /* geen geluid beschikbaar */ }
}

function beep() {
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  [0, 0.25, 0.5].forEach(offset => {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, now + offset);
    g.gain.exponentialRampToValueAtTime(0.5, now + offset + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.2);
    o.connect(g).connect(audioCtx.destination);
    o.start(now + offset);
    o.stop(now + offset + 0.22);
  });
  if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
}

function updateAlarm() {
  const ringing = timers.some(t => t.done && !t.dismissed);
  if (ringing && !alarmLoop) {
    beep();
    alarmLoop = setInterval(beep, 2000);
  } else if (!ringing && alarmLoop) {
    clearInterval(alarmLoop);
    alarmLoop = null;
  }
}

function remaining(t) {
  if (t.pausedLeft != null) return t.pausedLeft;
  return Math.max(0, (t.endsAt - Date.now()) / 1000);
}

export function addTimer(label, seconds) {
  ensureAudio();
  timers.push({ id: Math.random().toString(36).slice(2), label, total: seconds, endsAt: Date.now() + seconds * 1000, pausedLeft: null, done: false, dismissed: false });
  ensureTick();
  render();
}

function ensureTick() {
  if (tick) return;
  tick = setInterval(() => {
    let changed = false;
    for (const t of timers) {
      if (!t.done && t.pausedLeft == null && remaining(t) <= 0) {
        t.done = true;
        changed = true;
        if ('Notification' in window && Notification.permission === 'granted') {
          try { new Notification('Timer klaar', { body: t.label }); } catch (e) { /* */ }
        }
      }
    }
    updateAlarm();
    if (changed) render(); else updateTimes();
    if (!timers.length) { clearInterval(tick); tick = null; }
  }, 500);
}

// Alleen tijden bijwerken, zodat knoppen niet onder je vinger vervangen worden.
function updateTimes() {
  if (!dock) return;
  for (const t of timers) {
    if (t.done) continue;
    const el = dock.querySelector(`[data-id="${t.id}"]`);
    if (!el) continue;
    const left = remaining(t);
    el.querySelector('.t-time').textContent = formatClock(left);
    el.querySelector('.t-bar').style.width = `${t.total ? Math.min(100, 100 * (1 - left / t.total)) : 100}%`;
  }
}

function render() {
  if (!dock) {
    dock = document.createElement('div');
    dock.id = 'timer-dock';
    dock.setAttribute('aria-live', 'polite');
    document.body.appendChild(dock);
    dock.addEventListener('click', onClick);
  }
  dock.hidden = !timers.length;
  document.body.classList.toggle('has-timers', timers.length > 0);
  dock.innerHTML = timers.map(t => {
    const left = remaining(t);
    const pct = t.total ? Math.min(100, 100 * (1 - left / t.total)) : 100;
    if (t.done) {
      return `<div class="timer done" data-id="${t.id}">
        <div class="t-label">${esc(t.label)}</div>
        <div class="t-time">Klaar!</div>
        <div class="t-btns"><button class="btn primary" data-act="dismiss">OK</button></div>
      </div>`;
    }
    return `<div class="timer ${t.pausedLeft != null ? 'paused' : ''}" data-id="${t.id}">
      <div class="t-bar" style="width:${pct}%"></div>
      <div class="t-label">${esc(t.label)}</div>
      <div class="t-time">${formatClock(left)}</div>
      <div class="t-btns">
        <button class="icon-btn" data-act="pause" aria-label="${t.pausedLeft != null ? 'Verder' : 'Pauze'}">${t.pausedLeft != null ? '▶' : '❚❚'}</button>
        <button class="icon-btn" data-act="plus" aria-label="1 minuut erbij">+1</button>
        <button class="icon-btn" data-act="remove" aria-label="Timer stoppen">✕</button>
      </div>
    </div>`;
  }).join('');
}

function onClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  ensureAudio();
  const id = btn.closest('[data-id]').dataset.id;
  const i = timers.findIndex(t => t.id === id);
  if (i < 0) return;
  const t = timers[i];
  const act = btn.dataset.act;
  if (act === 'pause') {
    if (t.pausedLeft != null) { t.endsAt = Date.now() + t.pausedLeft * 1000; t.pausedLeft = null; }
    else t.pausedLeft = remaining(t);
  } else if (act === 'plus') {
    if (t.pausedLeft != null) t.pausedLeft += 60; else t.endsAt += 60000;
    t.total += 60;
  } else if (act === 'remove' || act === 'dismiss') {
    timers.splice(i, 1);
  }
  updateAlarm();
  render();
}

export function openTimerDialog(defaultLabel = 'Timer') {
  ensureAudio();
  if ('Notification' in window && Notification.permission === 'default') {
    try { Notification.requestPermission(); } catch (e) { /* */ }
  }
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `
    <div class="dialog" role="dialog" aria-modal="true" aria-label="Timer instellen">
      <h2>Timer instellen</h2>
      <div class="quick">${[1, 2, 3, 5, 8, 10, 12, 15, 20, 25, 30, 45, 60].map(m => `<button class="btn" data-min="${m}">${m} min</button>`).join('')}</div>
      <form class="custom">
        <label>Naam<input name="label" value="${esc(defaultLabel)}"></label>
        <label>Minuten<input name="min" type="number" min="0" step="1" inputmode="numeric" placeholder="0"></label>
        <label>Seconden<input name="sec" type="number" min="0" max="59" step="1" inputmode="numeric" placeholder="0"></label>
        <button class="btn primary" type="submit">Start</button>
      </form>
      <button class="btn link close">Annuleren</button>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  const label = () => overlay.querySelector('[name=label]').value.trim() || 'Timer';
  overlay.addEventListener('click', e => {
    if (e.target === overlay || e.target.classList.contains('close')) close();
    const m = e.target.dataset.min;
    if (m) { addTimer(label(), Number(m) * 60); close(); }
  });
  overlay.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const s = (Number(e.target.min.value) || 0) * 60 + (Number(e.target.sec.value) || 0);
    if (s > 0) { addTimer(label(), s); close(); }
  };
}

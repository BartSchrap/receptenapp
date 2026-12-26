// Kookmodus: groot, rustig, scherm blijft aan.
import { esc, findDurations, formatNum } from './util.js';
import { renderIngredientList, stepItems } from './render.js';
import { addTimer, openTimerDialog } from './timers.js';
import { confirmDialog } from './dialog.js';
import { TIMER_ICON } from './icons.js';

let wakeLock = null;
let active = false;
let keyHandler = null;

async function requestWakeLock(statusEl) {
  try {
    if ('wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      if (statusEl) statusEl.textContent = '☀︎ Scherm blijft aan';
      wakeLock.addEventListener('release', () => { wakeLock = null; });
      return;
    }
  } catch (e) { /* bijv. batterijbesparing */ }
  if (statusEl) {
    statusEl.textContent = 'Scherm kan uitgaan';
    statusEl.title = 'Dit apparaat ondersteunt "scherm aanhouden" niet. Zet automatisch vergrendelen tijdelijk uit in Instellingen.';
  }
}

function onVisibility() {
  if (active && document.visibilityState === 'visible' && !wakeLock) {
    requestWakeLock(document.getElementById('wake-status'));
  }
}
document.addEventListener('visibilitychange', onVisibility);

export function leaveCookMode() {
  if (!active) return;
  active = false;
  document.body.classList.remove('cooking');
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  if (keyHandler) { document.removeEventListener('keydown', keyHandler); keyHandler = null; }
}

function loadState(id) {
  try { return JSON.parse(localStorage.getItem('cook:' + id)) || {}; } catch (e) { return {}; }
}

export function renderCookMode(app, r, { onDone }) {
  active = true;
  document.body.classList.add('cooking');
  const saved = loadState(r.id);
  const items = stepItems(r.steps);
  const stepIdx = items.map((s, i) => (s.text ? i : -1)).filter(i => i >= 0);
  const base = Number(r.servings) || 0;
  const st = {
    servings: saved.servings || base,
    checked: new Set(saved.checked || []),
    done: new Set(saved.done || []),
    current: Math.min(saved.current || 0, Math.max(0, stepIdx.length - 1)), // index binnen stepIdx
    mode: saved.mode || 'overzicht',
    font: Number(localStorage.getItem('cookFont')) || 1,
    showIngs: saved.showIngs !== false,
  };
  const save = () => localStorage.setItem('cook:' + r.id, JSON.stringify({
    servings: st.servings, checked: [...st.checked], done: [...st.done], current: st.current, mode: st.mode, showIngs: st.showIngs,
  }));

  app.innerHTML = `
    <div class="cook" style="--cook-scale:${st.font}">
      <header class="cook-bar">
        <a class="btn" href="#/recept/${encodeURIComponent(r.id)}" aria-label="Kookmodus sluiten">‹ Sluiten</a>
        <h1>${esc(r.title)}</h1>
        <span id="wake-status" class="wake"></span>
        ${base ? `<div class="stepper" aria-label="Porties">
          <button class="icon-btn" data-a="minus" aria-label="Minder porties">−</button>
          <span id="c-serv"></span>
          <button class="icon-btn" data-a="plus" aria-label="Meer porties">+</button></div>` : ''}
        <div class="seg" role="group" aria-label="Weergave">
          <button data-a="mode" data-mode="overzicht">Overzicht</button>
          <button data-a="mode" data-mode="stap">Stap voor stap</button>
        </div>
        <div class="seg" role="group" aria-label="Lettergrootte">
          <button data-a="font-" aria-label="Kleinere letters">A−</button>
          <button data-a="font+" aria-label="Grotere letters">A+</button>
        </div>
        <button class="btn" data-a="timer">${TIMER_ICON} Timer</button>
      </header>
      <div class="cook-body" id="cook-body"></div>
    </div>`;

  const body = app.querySelector('#cook-body');
  const cookEl = app.querySelector('.cook');
  requestWakeLock(app.querySelector('#wake-status'));

  const factor = () => (base ? st.servings / base : 1);

  function ingredientsPanel() {
    return `<section class="c-ings ${st.showIngs ? '' : 'collapsed'}">
      <div class="section-head">
        <h2>Ingrediënten</h2>
        <button class="btn link" data-a="toggle-ings">${st.showIngs ? 'Verbergen' : 'Tonen'}</button>
      </div>
      <div class="c-ings-list">${renderIngredientList(r.ingredients, factor(), { checkable: true, checked: st.checked })}</div>
    </section>`;
  }

  function timerChips(text, label) {
    const d = findDurations(text);
    if (!d.length) return '';
    return `<div class="timer-chips">${d.map(x =>
      `<button class="chip timer-chip" data-a="start-timer" data-sec="${x.seconds}" data-label="${esc(label)}">${TIMER_ICON} ${esc(x.label)} starten</button>`).join('')}</div>`;
  }

  function drawOverview() {
    const currentItem = stepIdx[st.current];
    body.className = 'cook-body overview';
    body.innerHTML = `
      ${ingredientsPanel()}
      <section class="c-steps">
        <h2>Bereiding</h2>
        <p class="hint">Tik op een stap om hem af te vinken.</p>
        <ol class="steps big">
          ${items.map((s, i) => s.heading
            ? `<li class="step-heading">${esc(s.heading)}</li>`
            : `<li class="${st.done.has(i) ? 'done' : ''} ${i === currentItem ? 'current' : ''}" data-a="toggle-step" data-i="${i}">
                <span class="num">${st.done.has(i) ? '✓' : s.n}</span>
                <div><p>${esc(s.text)}</p>${timerChips(s.text, `Stap ${s.n}`)}</div>
              </li>`).join('')}
        </ol>
        ${finishBlock()}
      </section>`;
  }

  function drawStep() {
    body.className = 'cook-body stepmode';
    if (!stepIdx.length) { body.innerHTML = `${ingredientsPanel()}<section class="c-step"><p>Dit recept heeft nog geen stappen.</p></section>`; return; }
    const i = stepIdx[st.current];
    const s = items[i];
    // Zoek het dichtstbijzijnde kopje boven deze stap.
    let heading = '';
    for (let j = i; j >= 0; j--) if (items[j].heading) { heading = items[j].heading; break; }
    const last = st.current === stepIdx.length - 1;
    body.innerHTML = `
      ${ingredientsPanel()}
      <section class="c-step">
        <div class="step-progress" aria-hidden="true">${stepIdx.map((_, k) => `<span class="${k < st.current ? 'past' : ''} ${k === st.current ? 'now' : ''}"></span>`).join('')}</div>
        <p class="step-count">${heading ? `${esc(heading)} · ` : ''}Stap ${s.n} van ${stepIdx.length}</p>
        <p class="step-text">${esc(s.text)}</p>
        ${timerChips(s.text, `Stap ${s.n}`)}
        <div class="step-nav">
          <button class="btn big" data-a="prev" ${st.current === 0 ? 'disabled' : ''}>‹ Vorige</button>
          ${last ? '<button class="btn primary big" data-a="finish">Klaar met koken ✓</button>'
            : '<button class="btn primary big" data-a="next">Volgende ›</button>'}
        </div>
      </section>`;
  }

  function finishBlock() {
    return `<div class="finish">
      <button class="btn primary big" data-a="finish">Klaar met koken ✓</button>
      <button class="btn link" data-a="reset">Opnieuw beginnen</button>
    </div>`;
  }

  function draw() {
    cookEl.style.setProperty('--cook-scale', st.font);
    const sv = app.querySelector('#c-serv');
    if (sv) sv.textContent = `${formatNum(st.servings)} ${r.servingsUnit || 'personen'}`;
    app.querySelectorAll('[data-a=mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === st.mode));
    if (st.mode === 'stap') drawStep(); else drawOverview();
    save();
  }

  function go(delta) {
    const n = st.current + delta;
    if (n < 0 || n >= stepIdx.length) return;
    if (delta > 0) st.done.add(stepIdx[st.current]);
    st.current = n;
    draw();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  cookEl.addEventListener('change', e => {
    if (!active) return;
    const i = e.target.dataset.ing;
    if (i === undefined) return;
    const n = Number(i);
    if (e.target.checked) st.checked.add(n); else st.checked.delete(n);
    e.target.closest('.ing-check').classList.toggle('done', e.target.checked);
    save();
  });

  cookEl.addEventListener('click', e => {
    if (!active) return;
    const el = e.target.closest('[data-a]');
    if (!el) return;
    const a = el.dataset.a;
    if (a === 'minus' && st.servings > 1) { st.servings--; draw(); }
    else if (a === 'plus') { st.servings++; draw(); }
    else if (a === 'mode') { st.mode = el.dataset.mode; draw(); }
    else if (a === 'font+') { st.font = Math.min(1.8, +(st.font + 0.1).toFixed(1)); localStorage.setItem('cookFont', st.font); draw(); }
    else if (a === 'font-') { st.font = Math.max(0.8, +(st.font - 0.1).toFixed(1)); localStorage.setItem('cookFont', st.font); draw(); }
    else if (a === 'timer') openTimerDialog(r.title);
    else if (a === 'start-timer') {
      e.stopPropagation();
      addTimer(`${el.dataset.label}: ${r.title}`, Number(el.dataset.sec));
    }
    else if (a === 'toggle-ings') { st.showIngs = !st.showIngs; draw(); }
    else if (a === 'toggle-step') {
      const i = Number(el.dataset.i);
      if (st.done.has(i)) st.done.delete(i); else st.done.add(i);
      // De eerste stap die nog niet af is wordt de huidige stap.
      const firstOpen = stepIdx.findIndex(k => !st.done.has(k));
      st.current = firstOpen < 0 ? stepIdx.length - 1 : firstOpen;
      draw();
    }
    else if (a === 'prev') go(-1);
    else if (a === 'next') go(1);
    else if (a === 'reset') {
      confirmDialog('Alle vinkjes wissen en opnieuw beginnen?', { ok: 'Opnieuw beginnen' }).then(yes => {
        if (yes) { st.checked.clear(); st.done.clear(); st.current = 0; draw(); }
      });
    }
    else if (a === 'finish') {
      localStorage.removeItem('cook:' + r.id);
      leaveCookMode();
      onDone();
    }
  });

  // Vegen in stap-voor-stap-weergave.
  let touchX = null, touchY = null;
  body.addEventListener('touchstart', e => { touchX = e.touches[0].clientX; touchY = e.touches[0].clientY; }, { passive: true });
  body.addEventListener('touchend', e => {
    if (st.mode !== 'stap' || touchX == null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    const dy = e.changedTouches[0].clientY - touchY;
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5 && !e.target.closest('.c-ings')) go(dx < 0 ? 1 : -1);
    touchX = null;
  });

  keyHandler = e => {
    if (st.mode !== 'stap' || e.target.matches('input, textarea')) return;
    if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); go(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
  };
  document.addEventListener('keydown', keyHandler);

  draw();
}

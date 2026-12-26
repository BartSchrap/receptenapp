import * as db from './db.js';
import {
  esc, normalize, splitLines, splitTags, isHeading, formatMinutes, totalTime,
  scaleIngredient, findDurations, formatClock, resizeImage, debounce, formatNum,
} from './util.js';
import { renderCookMode, leaveCookMode } from './cook.js';
import { renderIngredientList, stepItems, stepBar } from './render.js';
import { confirmDialog } from './dialog.js';
import { SAMPLE_RECIPES } from './sample.js';
import { renderImport, takeImportDraft } from './import.js';
import { getSettings, saveSettings } from './importers.js';
import { AI_MODELS, aiTestKey } from './ai.js';
import { editImage } from './imageedit.js';
import { isGeneratedDescription } from './parse.js';
import * as cloud from './cloud.js';
import { shouldWelcome, renderWelcome, renderSignInPage } from './signin.js';
import { renderCirclesSection, renderCircle, renderInvite, openShareDialog, setupCircles, acceptPendingInvite } from './circles.js';

export const CATEGORIES = ['Ontbijt', 'Lunch', 'Voorgerecht', 'Soep', 'Salade', 'Hoofdgerecht', 'Bijgerecht',
  'Nagerecht', 'Gebak', 'Brood', 'Snack', 'Saus', 'Drank'];
export const CUISINES = ['Nederlands', 'Frans', 'Italiaans', 'Spaans', 'Grieks', 'Midden-Oosters', 'Marokkaans',
  'Indiaas', 'Thais', 'Chinees', 'Japans', 'Indonesisch', 'Mexicaans', 'Amerikaans'];
export const DIETS = ['Vegetarisch', 'Veganistisch', 'Glutenvrij', 'Lactosevrij', 'Notenvrij', 'Eivrij', 'Zonder vis/schaaldieren'];
export const DIFFICULTIES = ['Makkelijk', 'Gemiddeld', 'Uitdagend'];

const app = document.getElementById('app');

// Zoekstatus blijft bewaard als je naar een recept gaat en weer terugkomt.
const searchState = {
  q: '', category: '', cuisine: '', diet: '', difficulty: '', maxTime: '', favorites: false, tags: [], sort: 'name', owner: '', imported: '',
};
const importCheck = r => (r.importInfo && r.importInfo.check) || [];

let recipesCache = null;
async function loadRecipes(force = false) {
  if (!recipesCache || force) recipesCache = await db.getAllRecipes();
  return recipesCache;
}
function invalidate() { recipesCache = null; }

// ---------- Router ----------

async function route() {
  const full = location.hash.replace(/^#/, '') || '/';
  const [hash, query = ''] = full.split('?');
  const params = new URLSearchParams(query);
  const [, view, id] = hash.split('/');
  if (view !== 'koken') leaveCookMode();
  if (view) selection = null;
  window.scrollTo(0, 0);
  try {
    if (!view) return renderList();
    if (view === 'recept' && id) return renderDetail(id);
    if (view === 'nieuw') return renderEdit(null, params.has('import') ? takeImportDraft() : null);
    if (view === 'importeren') return renderImport(app, header, id);
    if (view === 'bewerk' && id) return renderEdit(decodeURIComponent(id));
    if (view === 'koken' && id) return renderCook(id);
    if (view === 'instellingen') return renderSettings();
    if (view === 'account-maken' || view === 'inloggen') {
      const back = params.get('van') === 'instellingen' ? '#/instellingen' : '#/';
      if (cloud.isLoggedIn()) { location.replace(back); return; }
      return renderSignInPage(app, header, view === 'inloggen' ? 'login' : 'new', {
        back,
        onDone: () => { toast(view === 'inloggen' ? 'Ingelogd' : 'Account gemaakt'); location.hash = back; },
      });
    }
    if (view === 'kring' && id) return renderCircle(app, header, decodeURIComponent(id));
    if (view === 'uitnodiging' && id) return renderInvite(app, header, decodeURIComponent(id));
    location.hash = '#/';
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="page"><p class="error">Er ging iets mis: ${esc(e.message)}</p><a class="btn" href="#/">Terug naar overzicht</a></div>`;
  }
}

window.addEventListener('hashchange', route);

export function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2600);
}

function header(title, { back = null, actions = '' } = {}) {
  return `
    <header class="topbar">
      ${back ? `<a class="icon-btn" href="${back}" aria-label="Terug">‹</a>` : '<span class="logo" aria-hidden="true">🍲</span>'}
      <h1>${esc(title)}</h1>
      <div class="topbar-actions">${actions}</div>
    </header>`;
}

// ---------- Overzicht en zoeken ----------

function recipeSearchFields(r) {
  // Alleen velden die je in de app ziet. De oude 'korte beschrijving' doet niet meer mee.
  return {
    title: normalize(r.title),
    ingredients: normalize((r.ingredients || []).join(' \n ')),
    tags: normalize([...(r.tags || []), r.category, r.cuisine, ...(r.diet || []), r.difficulty].join(' \n ')),
    other: normalize([(r.steps || []).join(' \n '), r.notes, r.variations, r.source, (r.equipment || []).join(' \n ')].join(' \n ')),
  };
}

// Een zoekwoord telt als het aan het begin of eind van een woord staat:
// 'kip' vindt 'kipfilet', 'kippendijen' en 'soepkip', maar niet 'omkippen'.
// Woorden van 5 letters of meer mogen overal in een woord staan.
function wordMatcher(w) {
  const e = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (w.length >= 5) return new RegExp(e);
  return new RegExp(`(^|[^a-z0-9])${e}|${e}($|[^a-z0-9])`);
}

function matchRecipe(r, words) {
  if (!words.length) return { score: 1, where: [] };
  const f = recipeSearchFields(r);
  let score = 0;
  const where = new Set();
  for (const w of words) {
    const re = wordMatcher(w);
    let hit = false;
    if (re.test(f.title)) { score += 10; hit = true; where.add('naam'); }
    if (re.test(f.ingredients)) { score += 5; hit = true; where.add('ingrediënten'); }
    if (re.test(f.tags)) { score += 4; hit = true; where.add('tags/categorie'); }
    if (re.test(f.other)) { score += 1; hit = true; where.add('bereiding/notities/bron'); }
    if (!hit) return null; // alle woorden moeten ergens voorkomen
  }
  return { score, where: [...where] };
}

function filterRecipes(all) {
  const s = searchState;
  const words = normalize(s.q).split(/\s+/).filter(Boolean);
  const out = [];
  for (const r of all) {
    if (s.category && r.category !== s.category) continue;
    if (s.cuisine && r.cuisine !== s.cuisine) continue;
    if (s.difficulty && r.difficulty !== s.difficulty) continue;
    if (s.diet && !(r.diet || []).includes(s.diet)) continue;
    if (s.favorites && !r.favorite) continue;
    if (s.owner === 'mine' && cloud.isForeign(r)) continue;
    if (s.owner === 'shared' && !cloud.isForeign(r)) continue;
    if (s.imported === 'new' && !r.importInfo) continue;
    if (s.imported === 'check' && !importCheck(r).length) continue;
    if (s.maxTime) {
      const t = totalTime(r);
      if (!t || t > Number(s.maxTime)) continue;
    }
    if (s.tags.length && !s.tags.every(t => (r.tags || []).includes(t))) continue;
    const m = matchRecipe(r, words);
    if (!m) continue;
    out.push({ r, ...m });
  }
  const sorters = {
    recent: (a, b) => (b.r.updatedAt || '').localeCompare(a.r.updatedAt || ''),
    name: (a, b) => a.r.title.localeCompare(b.r.title, 'nl'),
    time: (a, b) => (totalTime(a.r) || 1e9) - (totalTime(b.r) || 1e9),
    rating: (a, b) => (b.r.rating || 0) - (a.r.rating || 0),
    cooked: (a, b) => (b.r.lastCooked || '').localeCompare(a.r.lastCooked || ''),
  };
  out.sort((a, b) => (words.length ? b.score - a.score : 0) || sorters[s.sort](a, b));
  return out;
}

function uniqueValues(all, key) {
  const set = new Set();
  for (const r of all) {
    const v = r[key];
    if (Array.isArray(v)) v.forEach(x => x && set.add(x));
    else if (v) set.add(v);
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'nl'));
}

function options(list, selected, emptyLabel) {
  return `<option value="">${esc(emptyLabel)}</option>` +
    list.map(v => `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(v)}</option>`).join('');
}

function stars(n) {
  n = Number(n) || 0;
  if (!n) return '';
  return `<span class="stars" aria-label="${n} van 5 sterren">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>`;
}

// Selecteren om meerdere recepten tegelijk te delen: null = uit, anders de gekozen ids.
let selection = null;

// Weergave van het overzicht: 'cards' (kaartjes) of 'list' (compacte lijst), onthouden per apparaat.
function getListView() {
  try { return localStorage.getItem('listView') === 'list' ? 'list' : 'cards'; } catch (e) { return 'cards'; }
}

function viewToggle(view) {
  return `<div class="view-toggle" role="group" aria-label="Weergave">
    ${[['cards', 'Kaartjes'], ['list', 'Lijst']].map(([v, l]) =>
      `<button type="button" data-view="${v}" aria-pressed="${v === view}">${l}</button>`).join('')}
  </div>`;
}

// Prullenbak als eigen tekening: de emoji 🗑 wordt niet in elke browser als plaatje getoond.
// Opmaak zit in de svg zelf, zodat het icoon ook klopt met een oudere stylesheet uit de cache.
const TRASH_ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>';

// Twee mensen in één effen kleur (petrol, net als de accentknoppen), voor delen met een kring.
const shareIcon = (size, style = '') => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" style="color:var(--accent2);${style}" aria-hidden="true"><circle cx="8.5" cy="8" r="3.7"/><path d="M1.5 19.5v-1.7c0-3 3.1-4.6 7-4.6s7 1.6 7 4.6v1.7z"/><path d="M14 4.7a3.7 3.7 0 1 1 0 6.6 5.6 5.6 0 0 0 0-6.6z"/><path d="M15.4 13.2c4 0 7.1 1.6 7.1 4.6v1.7h-5.2v-1.7c0-1.9-.7-3.4-1.9-4.6z"/></svg>`;

function recipeCard({ r, where }) {
  const t = totalTime(r);
  const foreign = cloud.isForeign(r);
  const sharedIn = !foreign && cloud.isLoggedIn() ? cloud.sharedWith(r.id) : [];
  const picked = selection && selection.has(r.id);
  const img = r.photo
    ? `<img src="${r.photo}" alt="" loading="lazy">`
    : `<div class="placeholder" aria-hidden="true">${esc((r.title || '?').charAt(0).toUpperCase())}</div>`;
  return `
    <div class="card-wrap${selection ? ' selecting' : ''}${picked ? ' picked' : ''}${selection && foreign ? ' unpickable' : ''}" data-id="${esc(r.id)}">
    <a class="card" href="#/recept/${encodeURIComponent(r.id)}">
      <div class="card-img">${img}${r.favorite ? '<span class="fav-badge" aria-label="Favoriet">♥</span>' : ''}${r.importInfo ? (importCheck(r).length ? '<span class="import-badge check">Nakijken</span>' : '<span class="import-badge">Nieuw</span>') : ''}</div>
      <div class="card-body">
        <h3>${esc(r.title)}</h3>
        <div class="card-meta">
          ${r.category ? `<span>${esc(r.category)}</span>` : ''}
          ${t ? `<span>⏱ ${formatMinutes(t)}</span>` : ''}
          ${stars(r.rating)}
        </div>
        ${foreign ? `<div class="card-source shared-by">Van ${esc(cloud.ownerName(r))}</div>` : r.source ? `<div class="card-source">Bron: ${esc(sourceLabel(r.source))}</div>` : ''}
        ${sharedIn.length ? `<div class="card-shared" title="Gedeeld met ${esc(sharedIn.join(', '))}">${shareIcon(16, 'vertical-align:-3px')} ${esc(sharedIn.join(', '))}</div>` : ''}
        ${where && where.length && searchState.q ? `<div class="card-where">Gevonden in: ${esc(where.join(', '))}</div>` : ''}
      </div>
    </a>
    ${selection ? (foreign ? '' : `<span class="card-pick" aria-hidden="true">${picked ? '✓' : ''}</span>`) : foreign ? '' : `<span class="card-tools">
      <button type="button" class="icon-btn trash card-delete" data-delete="${esc(r.id)}" aria-label="${esc(r.title)} verwijderen" title="Recept verwijderen">${TRASH_ICON}</button>
      ${cloud.isLoggedIn() ? `<button type="button" class="icon-btn card-share" data-share="${esc(r.id)}" aria-label="${esc(r.title)} delen" title="Delen met een kring">${shareIcon(24)}</button>` : ''}</span>`}
    </div>`;
}

// Net ingelogd en de recepten uit het account zijn nog onderweg.
function firstSyncBusy() {
  const st = cloud.status();
  return st.loggedIn && !st.lastSync && !st.error;
}

async function renderList() {
  const all = await loadRecipes();
  if (shouldWelcome(all)) return renderWelcome(app, header, route);
  const s = searchState;
  const categories = [...new Set([...CATEGORIES.filter(c => all.some(r => r.category === c)), ...uniqueValues(all, 'category')])];
  const cuisines = uniqueValues(all, 'cuisine');
  const diets = uniqueValues(all, 'diet');
  const allTags = uniqueValues(all, 'tags');
  const activeFilters = [s.category, s.cuisine, s.diet, s.difficulty, s.maxTime, s.favorites || '', s.owner, s.imported, ...s.tags].filter(Boolean).length;
  const hasShared = all.some(r => cloud.isForeign(r));
  // Na een bulkimport meteen de geïmporteerde recepten tonen.
  if (sessionStorage.getItem('listImportFilter')) { s.imported = sessionStorage.getItem('listImportFilter'); sessionStorage.removeItem('listImportFilter'); s.q = ''; }
  const importedCount = all.filter(r => r.importInfo).length;
  const checkCount = all.filter(r => importCheck(r).length).length;

  app.innerHTML = `
    ${header('Mijn recepten', { actions: `
      <a class="icon-btn" href="#/instellingen" aria-label="Instellingen en back-up">⚙︎</a>
      ${cloud.isLoggedIn() && all.some(r => !cloud.isForeign(r)) ? '<button class="btn" id="select-mode">Selecteren</button>' : ''}
      <span class="main-actions"><a class="btn" href="#/importeren">Importeer een recept</a>
      <a class="btn primary" href="#/nieuw">+ Nieuw recept</a></span>` })}
    <div class="page">
      <div class="search">
        <input id="q" type="search" placeholder="Zoek op naam, ingrediënt, tag…" value="${esc(s.q)}" autocomplete="off" enterkeyhint="search" aria-label="Zoeken">
        <button class="btn ${activeFilters ? 'active' : ''}" id="toggle-filters" aria-expanded="false">Filters${activeFilters ? ` (${activeFilters})` : ''}</button>
      </div>
      <div class="filters" id="filters" hidden>
        <label>Categorie<select data-f="category">${options(categories, s.category, 'Alle')}</select></label>
        <label>Keuken<select data-f="cuisine">${options(cuisines, s.cuisine, 'Alle')}</select></label>
        <label>Totale tijd<select data-f="maxTime">
          ${[['', 'Maakt niet uit'], ['15', 'Max. 15 min'], ['30', 'Max. 30 min'], ['45', 'Max. 45 min'], ['60', 'Max. 1 uur'], ['90', 'Max. 1,5 uur'], ['120', 'Max. 2 uur']]
            .map(([v, l]) => `<option value="${v}" ${String(s.maxTime) === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></label>
        <label>Dieet<select data-f="diet">${options(diets.length ? diets : DIETS, s.diet, 'Alle')}</select></label>
        <label>Moeilijkheid<select data-f="difficulty">${options(DIFFICULTIES, s.difficulty, 'Alle')}</select></label>
        <label>Sorteren<select data-f="sort">
          ${[['name', 'Naam (A-Z)'], ['recent', 'Laatst gewijzigd'], ['time', 'Snelste eerst'], ['rating', 'Hoogste beoordeling'], ['cooked', 'Laatst gekookt']]
            .map(([v, l]) => `<option value="${v}" ${s.sort === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></label>
        ${hasShared || s.owner ? `<label>Recepten<select data-f="owner">
          ${[['', 'Alle'], ['mine', 'Alleen mijn eigen'], ['shared', 'Gedeeld met mij']]
            .map(([v, l]) => `<option value="${v}" ${s.owner === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></label>` : ''}
        ${importedCount || s.imported ? `<label>Geïmporteerd<select data-f="imported">
          ${[['', 'Alle recepten'], ['new', 'Net geïmporteerd'], ['check', 'Alleen nakijken']]
            .map(([v, l]) => `<option value="${v}" ${s.imported === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></label>` : ''}
        <label class="check"><input type="checkbox" data-f="favorites" ${s.favorites ? 'checked' : ''}> Alleen favorieten</label>
        <button class="btn link" id="reset-filters">Filters wissen</button>
        ${allTags.length ? `<div class="tag-filter"><span>Tags:</span>${allTags.map(t =>
          `<button class="chip ${s.tags.includes(t) ? 'on' : ''}" data-tag="${esc(t)}">${esc(t)}</button>`).join('')}</div>` : ''}
      </div>
      ${importedCount ? `<div class="import-notice">
        <span>${importedCount} ${importedCount === 1 ? 'recept' : 'recepten'} net geïmporteerd${checkCount ? `, waarvan <b>${checkCount} nakijken</b>` : ''}.</span>
        <span class="actions">
          ${s.imported ? '<button class="btn" data-imp="">Alle recepten tonen</button>' : `<button class="btn" data-imp="new">Toon ze</button>${checkCount ? '<button class="btn" data-imp="check">Toon wat nagekeken moet</button>' : ''}`}
          <button class="btn link" id="imp-clear">Markeringen weghalen</button>
        </span></div>` : ''}
      <div id="results"></div>
      <div class="select-bar" id="select-bar" hidden>
        <span id="select-count"></span>
        <span class="actions">
          <button class="btn" id="select-all">Alles selecteren</button>
          <button class="btn primary" id="select-share">Delen…</button>
          <button class="btn link" id="select-done">Klaar</button>
        </span>
      </div>
      <p class="app-version"><a href="#/instellingen">Versie ${esc(window.APP_VERSION || '')}</a></p>
    </div>`;

  const results = app.querySelector('#results');
  let visible = [];
  let view = getListView();
  const draw = () => {
    if (!all.length && firstSyncBusy()) {
      results.innerHTML = '<div class="empty" data-first-sync><p class="big">Je recepten worden opgehaald…</p><p>Dit kan even duren.</p></div>';
      return;
    }
    if (!all.length) {
      results.innerHTML = `
        <div class="empty">
          <p class="big">Nog geen recepten.</p>
          <p>Voeg je eerste recept toe, of laad een paar voorbeeldrecepten om de app uit te proberen.</p>
          <p><a class="btn primary" href="#/nieuw">+ Nieuw recept</a> <a class="btn" href="#/importeren">Importeer een recept</a> <button class="btn" id="load-samples">Voorbeeldrecepten laden</button></p>
          ${cloud.isLoggedIn() ? '' : '<p><a href="#/account-maken">Account maken</a> of <a href="#/inloggen">inloggen</a></p>'}
        </div>`;
      results.querySelector('#load-samples').onclick = async () => {
        await db.importRecipes(SAMPLE_RECIPES.map(r => ({ ...r, id: db.newId(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })));
        invalidate();
        toast('Voorbeeldrecepten toegevoegd');
        renderList();
      };
      return;
    }
    const list = filterRecipes(all);
    visible = list.map(x => x.r);
    results.innerHTML = `
      <div class="list-head"><p class="count">${list.length} ${list.length === 1 ? 'recept' : 'recepten'}${list.length !== all.length ? ` van ${all.length}` : ''}</p>${viewToggle(view)}</div>
      ${list.length ? `<div class="grid ${view === 'list' ? 'as-list' : ''}">${list.map(recipeCard).join('')}</div>` : '<p class="empty">Geen recepten gevonden. Probeer een ander zoekwoord of wis de filters.</p>'}`;
  };
  draw();
  const bar = app.querySelector('#select-bar');
  const updateBar = () => {
    bar.hidden = !selection;
    if (!selection) return;
    const n = selection.size;
    app.querySelector('#select-count').textContent = n ? `${n} ${n === 1 ? 'recept' : 'recepten'} geselecteerd` : 'Tik op recepten om ze te selecteren';
    app.querySelector('#select-share').disabled = !n;
  };
  const setSelecting = on => {
    selection = on ? new Set() : null;
    const b = app.querySelector('#select-mode');
    if (b) b.classList.toggle('active', !!on);
    draw();
    updateBar();
  };
  const selBtn = app.querySelector('#select-mode');
  if (selBtn) selBtn.onclick = () => setSelecting(!selection);
  app.querySelector('#select-done').onclick = () => setSelecting(false);
  app.querySelector('#select-all').onclick = () => {
    const own = visible.filter(r => !cloud.isForeign(r));
    const allPicked = own.every(r => selection.has(r.id));
    own.forEach(r => allPicked ? selection.delete(r.id) : selection.add(r.id));
    draw();
    updateBar();
  };
  app.querySelector('#select-share').onclick = async () => {
    const chosen = all.filter(r => selection.has(r.id));
    if (await openShareDialog(chosen)) setSelecting(false);
  };
  if (selection) { if (selBtn) selBtn.classList.add('active'); draw(); updateBar(); }

  results.addEventListener('click', async e => {
    const viewBtn = e.target.closest('[data-view]');
    if (viewBtn) {
      view = viewBtn.dataset.view;
      try { localStorage.setItem('listView', view); } catch (err) { /* */ }
      draw();
      results.querySelector(`[data-view="${view}"]`).focus({ preventScroll: true });
      return;
    }
    if (selection) {
      const wrap = e.target.closest('.card-wrap');
      if (!wrap) return;
      e.preventDefault();
      const r = all.find(x => x.id === wrap.dataset.id);
      if (!r || cloud.isForeign(r)) { toast('Recepten van anderen kun je niet delen'); return; }
      selection.has(r.id) ? selection.delete(r.id) : selection.add(r.id);
      draw();
      updateBar();
      return;
    }
    const shareBtn = e.target.closest('[data-share]');
    if (shareBtn) {
      const r = all.find(x => x.id === shareBtn.dataset.share);
      if (r && await openShareDialog(r) && results.isConnected) draw();
      return;
    }
    const btn = e.target.closest('[data-delete]');
    if (!btn) return;
    const i = all.findIndex(r => r.id === btn.dataset.delete);
    if (i < 0 || !await confirmDelete(all[i])) return;
    // Is het overzicht intussen opnieuw opgebouwd (bijv. na synchroniseren), teken dan het nieuwe.
    if (!results.isConnected) { if (app.querySelector('#results')) renderList(); return; }
    // Alleen de lijst opnieuw tekenen, zodat zoekopdracht, filters en scrollpositie blijven staan.
    const at = all.findIndex(r => r.id === btn.dataset.delete);
    if (at >= 0) all.splice(at, 1);
    draw();
  });

  const q = app.querySelector('#q');
  q.addEventListener('input', debounce(() => { s.q = q.value; draw(); }, 150));
  const filtersEl = app.querySelector('#filters');
  const toggle = app.querySelector('#toggle-filters');
  if (activeFilters) { filtersEl.hidden = false; toggle.setAttribute('aria-expanded', 'true'); }
  toggle.onclick = () => {
    filtersEl.hidden = !filtersEl.hidden;
    toggle.setAttribute('aria-expanded', String(!filtersEl.hidden));
  };
  filtersEl.addEventListener('change', e => {
    const f = e.target.dataset.f;
    if (!f) return;
    s[f] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    updateFilterCount();
    draw();
  });
  filtersEl.addEventListener('click', e => {
    const tag = e.target.dataset.tag;
    if (tag) {
      s.tags = s.tags.includes(tag) ? s.tags.filter(t => t !== tag) : [...s.tags, tag];
      e.target.classList.toggle('on');
      updateFilterCount();
      draw();
    }
  });
  app.querySelectorAll('[data-imp]').forEach(b => b.onclick = () => { s.imported = b.dataset.imp; renderList(); });
  const impClear = app.querySelector('#imp-clear');
  if (impClear) impClear.onclick = async () => {
    const marked = all.filter(r => r.importInfo);
    const ok = await confirmDialog(`De markering "Nieuw" of "Nakijken" weghalen bij ${marked.length} ${marked.length === 1 ? 'recept' : 'recepten'}${checkCount ? `, ook bij de ${checkCount} die nog nagekeken moeten worden` : ''}? De recepten zelf blijven staan.`, { ok: 'Weghalen' });
    if (!ok) return;
    for (const r of marked) { const c = { ...r }; delete c.importInfo; await db.saveRecipe(c); }
    invalidate();
    s.imported = '';
    toast('Markeringen weggehaald');
    renderList();
  };
  app.querySelector('#reset-filters').onclick = () => {
    Object.assign(s, { category: '', cuisine: '', diet: '', difficulty: '', maxTime: '', favorites: false, owner: '', imported: '', tags: [] });
    renderList();
  };
  function updateFilterCount() {
    const n = [s.category, s.cuisine, s.diet, s.difficulty, s.maxTime, s.favorites || '', s.owner, s.imported, ...s.tags].filter(Boolean).length;
    toggle.textContent = 'Filters' + (n ? ` (${n})` : '');
    toggle.classList.toggle('active', !!n);
  }
}

// ---------- Receptdetail ----------

// Korte bronnaam voor de kaartjes: bij een link alleen de websitenaam.
function sourceLabel(src) {
  src = String(src).trim();
  if (/^https?:\/\//i.test(src)) {
    try { return new URL(src).hostname.replace(/^www\./, ''); } catch (e) { /* */ }
  }
  return src;
}

function sourceHtml(src) {
  if (!src) return '';
  if (/^https?:\/\//i.test(src)) {
    let host = src;
    try { host = new URL(src).hostname.replace(/^www\./, ''); } catch (e) { /* */ }
    return `<a href="${esc(src)}" target="_blank" rel="noopener">${esc(host)}</a>`;
  }
  return esc(src);
}

async function renderDetail(id) {
  const r = await db.getRecipe(decodeURIComponent(id));
  if (!r) { toast('Recept niet gevonden'); location.hash = '#/'; return; }
  let servings = Number(r.servings) || 0;
  const base = servings;

  const meta = [
    r.category && ['Categorie', esc(r.category)],
    r.cuisine && ['Keuken', esc(r.cuisine)],
    r.prepTime && ['Actief', formatMinutes(r.prepTime)],
    r.waitTime && ['Wachten/oven', formatMinutes(r.waitTime)],
    totalTime(r) && ['Totaal', formatMinutes(totalTime(r))],
    r.difficulty && ['Moeilijkheid', esc(r.difficulty)],
    r.ovenTemp && ['Oven', esc(r.ovenTemp)],
    r.lastCooked && ['Laatst gekookt', new Date(r.lastCooked).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })],
  ].filter(Boolean);

  const foreign = cloud.isForeign(r);
  app.innerHTML = `
    ${header(r.title, { back: '#/', actions: `
      <button class="icon-btn fav ${r.favorite ? 'on' : ''}" id="fav" aria-pressed="${!!r.favorite}" aria-label="Favoriet">♥</button>
      ${foreign ? '<button class="btn" id="copy">Kopie maken</button>' : `
      <button class="icon-btn trash" id="delete-top" aria-label="Recept verwijderen" title="Recept verwijderen">${TRASH_ICON}</button>
      ${cloud.isLoggedIn() ? '<button class="btn" id="share">Delen</button>' : ''}
      <a class="btn" href="#/bewerk/${encodeURIComponent(r.id)}">Wijzigen</a>`}
      <a class="btn primary" href="#/koken/${encodeURIComponent(r.id)}">Kookmodus</a>` })}
    <article class="page detail">
      ${foreign ? `<p class="shared-note">Gedeeld door <strong>${esc(cloud.ownerName(r))}</strong>. Alleen ${esc(cloud.ownerName(r))} kan dit recept wijzigen; maak een kopie als je het zelf wilt aanpassen.</p>` : ''}
      ${r.importInfo && !foreign ? `<div class="import-check ${importCheck(r).length ? 'warn' : ''}">
        <p>${importCheck(r).length ? `<b>Nakijken:</b> ${esc(importCheck(r).join(', '))}.` : '<b>Net geïmporteerd</b> en nog niet nagekeken.'} <span class="muted">Uit ${esc(r.importInfo.from || 'bulkimport')}.</span></p>
        <p class="actions"><button class="btn primary" id="imp-ok">Klopt, markering weghalen</button> <a class="btn" href="#/bewerk/${encodeURIComponent(r.id)}">Wijzigen</a></p>
      </div>` : ''}
      ${r.photo ? `<img class="hero" src="${r.photo}" alt="${esc(r.title)}">` : ''}
      ${r.rating ? `<p>${stars(r.rating)}</p>` : ''}
      ${r.description && !isGeneratedDescription(r.description) ? `<div class="description">${r.description.split(/\n+/).map(par => `<p>${esc(par)}</p>`).join('')}</div>` : ''}
      <dl class="meta">${meta.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
      ${(r.diet || []).length || (r.tags || []).length ? `<div class="chips">
        ${(r.diet || []).map(d => `<span class="chip diet">${esc(d)}</span>`).join('')}
        ${(r.tags || []).map(t => `<span class="chip">${esc(t)}</span>`).join('')}</div>` : ''}
      <div class="detail-cols">
        <section>
          <div class="section-head">
            <h2>Ingrediënten</h2>
            ${base ? `<div class="stepper" aria-label="Porties">
              <button class="icon-btn" id="minus" aria-label="Minder porties">−</button>
              <span id="serv">${servings} ${esc(r.servingsUnit || 'personen')}</span>
              <button class="icon-btn" id="plus" aria-label="Meer porties">+</button></div>` : ''}
          </div>
          <div id="ings">${renderIngredientList(r.ingredients, 1)}</div>
          ${(r.equipment || []).length ? `<h3>Benodigdheden</h3><p>${(r.equipment).map(esc).join(', ')}</p>` : ''}
        </section>
        <section>
          <h2>Bereiding</h2>
          <ol class="steps">${stepItems(r.steps).map(s => s.heading
            ? `<li class="step-heading">${esc(s.heading)}</li>`
            : `<li><span class="num">${s.n}</span><span>${esc(s.text)}</span></li>`).join('')}</ol>
        </section>
      </div>
      ${r.variations ? `<section class="note"><h2>Variaties en tips</h2><p>${esc(r.variations).replace(/\n/g, '<br>')}</p></section>` : ''}
      ${r.notes ? `<section class="note"><h2>Notities</h2><p>${esc(r.notes).replace(/\n/g, '<br>')}</p></section>` : ''}
      ${r.source ? `<p class="source">Bron: ${sourceHtml(r.source)}</p>` : ''}
      ${foreign ? '' : '<p class="danger-zone"><button class="btn danger" id="delete">Recept verwijderen</button></p>'}
    </article>`;

  const updateServ = () => {
    app.querySelector('#serv').textContent = `${formatNum(servings)} ${r.servingsUnit || 'personen'}`;
    app.querySelector('#ings').innerHTML = renderIngredientList(r.ingredients, servings / base);
  };
  if (base) {
    app.querySelector('#minus').onclick = () => { if (servings > 1) { servings--; updateServ(); } };
    app.querySelector('#plus').onclick = () => { servings++; updateServ(); };
  }
  // Gekozen aantal porties meenemen naar de kookmodus.
  app.querySelector('a[href^="#/koken"]').addEventListener('click', () => {
    if (!base || servings === base) return;
    let st = {};
    try { st = JSON.parse(localStorage.getItem('cook:' + r.id)) || {}; } catch (e) { /* */ }
    st.servings = servings;
    localStorage.setItem('cook:' + r.id, JSON.stringify(st));
  });
  const impOk = app.querySelector('#imp-ok');
  if (impOk) impOk.onclick = async () => {
    const c = { ...r }; delete c.importInfo;
    await db.saveRecipe(c);
    invalidate();
    app.querySelector('.import-check')?.remove();
    toast('Nagekeken');
  };
  app.querySelector('#fav').onclick = async e => {
    const btn = e.currentTarget; // na await is currentTarget leeg
    r.favorite = !r.favorite;
    await db.patchRecipe(r);
    invalidate();
    btn.classList.toggle('on', r.favorite);
    btn.setAttribute('aria-pressed', String(r.favorite));
    toast(r.favorite ? 'Toegevoegd aan favorieten' : 'Uit favorieten gehaald');
  };
  if (foreign) {
    app.querySelector('#copy').onclick = async () => {
      const copy = await cloud.copyToMine(r);
      invalidate();
      toast('Kopie gemaakt in je eigen recepten');
      location.hash = `#/bewerk/${encodeURIComponent(copy.id)}`;
    };
    return;
  }
  const del = () => deleteWithConfirm(r);
  app.querySelector('#delete').onclick = del;
  app.querySelector('#delete-top').onclick = del;
  const share = app.querySelector('#share');
  if (share) share.onclick = () => openShareDialog(r);
}

// Vraagt om bevestiging en verwijdert het recept. Geeft terug of het verwijderd is.
async function confirmDelete(r) {
  if (!await confirmDialog(`"${r.title}" definitief verwijderen? Dit kan niet ongedaan worden gemaakt.`, { ok: 'Verwijderen', danger: true })) return false;
  await db.deleteRecipe(r.id);
  localStorage.removeItem('cook:' + r.id);
  invalidate();
  toast('Recept verwijderd');
  return true;
}

async function deleteWithConfirm(r) {
  if (await confirmDelete(r)) location.hash = '#/';
}

// ---------- Toevoegen en wijzigen ----------

const STEP_NUM_RE = /^\s*(?:stap\s*)?\d+\s*[.):-]\s*/i;

const FORM_STEPS = [
  { label: 'Basis', title: 'Naam en foto', hint: 'Alleen de titel is verplicht. Je kunt tussendoor altijd al opslaan en later verder gaan.' },
  { label: 'Ingrediënten', title: 'Ingrediënten', hint: 'Voor hoeveel personen is het, en wat heb je nodig?' },
  { label: 'Bereiding', title: 'Bereiding', hint: 'Hoe maak je het, en hoe lang duurt het?' },
  { label: 'Extra', title: 'Extra informatie', hint: 'Alles hier is optioneel. Het helpt om het recept later terug te vinden.' },
];
// Dezelfde stappen als je een geïmporteerd recept nakijkt.
const CHECK_STEPS = [
  { title: 'Kloppen de naam en de foto?', hint: 'Pas aan wat niet goed is overgenomen.' },
  { title: 'Kloppen de ingrediënten?', hint: 'Let vooral op de hoeveelheden en het aantal personen.' },
  { title: 'Klopt de bereiding?', hint: 'Elke stap staat op een eigen regel.' },
  { title: 'Wil je nog iets toevoegen?', hint: 'Alles hier is optioneel. Het helpt om het recept later terug te vinden.' },
];

async function renderEdit(id, draft = null) {
  const existing = id ? await db.getRecipe(id) : null;
  if (id && !existing) { toast('Recept niet gevonden'); location.hash = '#/'; return; }
  if (cloud.isForeign(existing)) { toast('Dit recept is van iemand anders. Maak een kopie om het aan te passen.'); location.hash = `#/recept/${encodeURIComponent(id)}`; return; }
  const r = existing || draft || { servings: 4, servingsUnit: 'personen', diet: [], tags: [] };
  const all = await loadRecipes();
  let photo = r.photo || '';
  let dirty = !!draft;

  const cats = [...new Set([...CATEGORIES, ...uniqueValues(all, 'category')])];
  const cuis = [...new Set([...CUISINES, ...uniqueValues(all, 'cuisine')])];

  // Nieuw en geïmporteerd gaat stap voor stap; bij wijzigen staat alles onder elkaar.
  // Bij een geïmporteerd recept kom je pas na een oké in de volgende stap.
  const wizard = !existing;
  const checkHint = i => i === 3 && !draft.source ? 'Alles hier is optioneel, maar vul in elk geval de bron in. Dan weet je later waar het recept vandaan komt.' : CHECK_STEPS[i].hint;
  const stepHead = i => `<div class="full form-step-head"><h2 tabindex="-1">${wizard ? `<small>${draft ? 'Nakijken' : 'Stap'} ${i + 1} van ${FORM_STEPS.length}</small> ` : ''}${draft ? CHECK_STEPS[i].title : FORM_STEPS[i].title}</h2>${wizard ? `<p class="muted">${draft ? checkHint(i) : FORM_STEPS[i].hint}</p>` : ''}</div>`;

  app.innerHTML = `
    ${header(existing ? 'Recept wijzigen' : draft ? 'Nakijken en opslaan' : 'Nieuw recept', { back: existing ? `#/recept/${encodeURIComponent(r.id)}` : draft ? '#/importeren' : '#/',
      actions: `<button class="btn ${wizard ? '' : 'primary'}" form="edit" type="submit" id="save-top" ${draft ? 'hidden' : ''}>Opslaan</button>` })}
    <form class="page form" id="edit" autocomplete="off" novalidate>
      ${wizard ? '<nav id="wizard-bar" aria-label="Stappen"></nav>' : ''}
      ${draft && draft._unsure ? '<div class="full import-banner">De app kon de ingrediënten en de bereiding niet goed uit elkaar houden. Alle tekst staat nu bij de bereiding. Verplaats de ingrediënten zelf naar stap 2.</div>' : ''}
      <section class="form-step ${wizard ? '' : 'form-block'}" data-step="0" ${wizard && 0 !== 0 ? 'hidden' : ''}>
        ${stepHead(0)}
        ${wizard && !draft ? '<p class="full muted">Recept van een website, foto of document? <a href="#/importeren">Importeer het recept</a>, dan hoef je minder te typen.</p>' : ''}
      <label class="full">Titel *<input name="title" required value="${esc(r.title)}" placeholder="Bijv. Lasagne van oma"></label>
      <label class="full">Beschrijving <small>(inleiding of verhaal bij het recept)</small><textarea name="description" rows="${Math.min(14, Math.max(3, Math.ceil(((isGeneratedDescription(r.description) ? '' : r.description) || '').length / 70) + 1))}" placeholder="Waar komt het recept vandaan, wat maakt het bijzonder…">${esc(isGeneratedDescription(r.description) ? '' : (r.description || ''))}</textarea></label>

      <div class="full photo-field">
        <div class="photo-preview" id="photo-preview">${photo ? `<img src="${photo}" alt="">` : '<span>Geen foto</span>'}</div>
        <div>
          <label class="btn">Foto kiezen<input type="file" accept="image/*" id="photo" hidden></label>
          <button type="button" class="btn" id="photo-edit" ${photo ? '' : 'hidden'}>Bijsnijden of draaien</button>
          <button type="button" class="btn link" id="photo-remove" ${photo ? '' : 'hidden'}>Foto verwijderen</button>
        </div>
      </div>
      </section>

      <section class="form-step ${wizard ? '' : 'form-block'}" data-step="1" ${wizard && 1 !== 0 ? 'hidden' : ''}>
        ${stepHead(1)}
      <div class="row">
        <label>Porties<input name="servings" type="number" min="0" step="1" inputmode="numeric" value="${esc(r.servings ?? '')}"></label>
        <label>Eenheid<input name="servingsUnit" value="${esc(r.servingsUnit || 'personen')}" placeholder="personen, stuks…"></label>
      </div>
      <label class="full">Ingrediënten <small>(één per regel; een regel die eindigt op een dubbele punt wordt een kopje, bijv. "Voor de saus:")</small>
        <textarea name="ingredients" rows="10" placeholder="400 g spaghetti&#10;2 tenen knoflook&#10;1 el olijfolie">${esc((r.ingredients || []).join('\n'))}</textarea></label>
      <div class="full list-preview" id="ing-preview" aria-live="polite"></div>
      </section>

      <section class="form-step ${wizard ? '' : 'form-block'}" data-step="2" ${wizard && 2 !== 0 ? 'hidden' : ''}>
        ${stepHead(2)}
      <label class="full">Bereidingsstappen <small>(één stap per regel; nummering gaat automatisch)</small>
        <textarea name="steps" rows="12" placeholder="Breng een grote pan water aan de kook.&#10;Kook de spaghetti in 9 minuten beetgaar.">${esc((r.steps || []).join('\n'))}</textarea></label>
      <div class="full list-preview" id="steps-preview" aria-live="polite"></div>
      <div class="row">
        <label>Actieve tijd (min)<input name="prepTime" type="number" min="0" inputmode="numeric" value="${esc(r.prepTime ?? '')}"></label>
        <label>Wacht/oventijd (min)<input name="waitTime" type="number" min="0" inputmode="numeric" value="${esc(r.waitTime ?? '')}"></label>
      </div>
      <label>Moeilijkheid<select name="difficulty">${options(DIFFICULTIES, r.difficulty, 'Niet opgegeven')}</select></label>
      <label>Oventemperatuur<input name="ovenTemp" value="${esc(r.ovenTemp)}" placeholder="Bijv. 180 °C hetelucht"></label>
      <label class="full">Benodigdheden <small>(keukengerei, gescheiden door komma's)</small><input name="equipment" value="${esc((r.equipment || []).join(', '))}" placeholder="Bijv. ovenschaal, staafmixer"></label>
      </section>

      <section class="form-step ${wizard ? '' : 'form-block'}" data-step="3" ${wizard && 3 !== 0 ? 'hidden' : ''}>
        ${stepHead(3)}
      <label>Categorie<input name="category" list="dl-cat" value="${esc(r.category)}" placeholder="Bijv. Hoofdgerecht"></label>
      <label>Keuken<input name="cuisine" list="dl-cui" value="${esc(r.cuisine)}" placeholder="Bijv. Italiaans"></label>
      <datalist id="dl-cat">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist>
      <datalist id="dl-cui">${cuis.map(c => `<option value="${esc(c)}">`).join('')}</datalist>

      <label class="full">Tags <small>(gescheiden door komma's)</small><input name="tags" list="dl-tags" value="${esc((r.tags || []).join(', '))}" placeholder="Bijv. pasta, comfortfood, feestelijk"></label>
      <fieldset class="full">
        <legend>Dieet en allergenen</legend>
        <div class="checks">${DIETS.map(d => `<label class="check"><input type="checkbox" name="diet" value="${esc(d)}" ${(r.diet || []).includes(d) ? 'checked' : ''}> ${esc(d)}</label>`).join('')}</div>
      </fieldset>
      <label class="full">Variaties en tips<textarea name="variations" rows="3">${esc(r.variations)}</textarea></label>
      <label class="full">Notities<textarea name="notes" rows="3" placeholder="Eigen ervaringen, aanpassingen…">${esc(r.notes)}</textarea></label>
      <label class="full">Bron<input name="source" value="${esc(r.source)}" placeholder="Website, kookboek + pagina, of persoon"></label>

      <div class="row full">
        <fieldset>
          <legend>Beoordeling</legend>
          <div class="rating" id="rating">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-n="${n}" aria-label="${n} sterren" class="${n <= (r.rating || 0) ? 'on' : ''}">★</button>`).join('')}
            <button type="button" class="btn link" data-n="0">Wissen</button></div>
        </fieldset>
        <label class="check"><input type="checkbox" name="favorite" ${r.favorite ? 'checked' : ''}> Favoriet</label>
      </div>
      </section>

      <datalist id="dl-tags">${uniqueValues(all, 'tags').map(t => `<option value="${esc(t)}">`).join('')}</datalist>
      <div class="full form-actions">
        ${wizard ? `<button class="btn big" type="button" id="step-prev" hidden>Vorige</button>
        <button class="btn primary big" type="button" id="step-next"></button>` : ''}
        <button class="btn primary big" type="submit" id="save-main" ${wizard ? 'hidden' : ''}>${draft ? 'Oké, opslaan' : 'Opslaan'}</button>
        <a class="btn" href="${existing ? `#/recept/${encodeURIComponent(r.id)}` : '#/'}" id="cancel">Annuleren</a>
        ${existing ? '<button type="button" class="btn danger push-right" id="delete-edit">Recept verwijderen</button>' : ''}
      </div>
    </form>`;

  const form = app.querySelector('#edit');
  // Voorbeeld van de lijsten zoals ze in het recept komen: bolletjes en nummers.
  const lines = v => v.split('\n').map(l => l.trim()).filter(Boolean);
  const updatePreview = () => {
    const ing = lines(form.ingredients.value);
    const st = lines(form.steps.value);
    app.querySelector('#ing-preview').innerHTML = ing.length ? `<p class="muted">Zo komt het in het recept:</p>${renderIngredientList(ing, 1)}` : '';
    app.querySelector('#steps-preview').innerHTML = st.length ? `<p class="muted">Zo komt het in het recept:</p><ol class="steps">${stepItems(st).map(x => x.heading
      ? `<li class="step-heading">${esc(x.heading)}</li>`
      : `<li><span class="num">${x.n}</span><span>${esc(x.text)}</span></li>`).join('')}</ol>` : '';
  };
  form.ingredients.addEventListener('input', updatePreview);
  form.steps.addEventListener('input', updatePreview);
  updatePreview();
  let rating = Number(r.rating) || 0;
  form.addEventListener('input', () => { dirty = true; });

  app.querySelector('#rating').onclick = e => {
    const n = e.target.dataset.n;
    if (n === undefined) return;
    rating = Number(n);
    dirty = true;
    app.querySelectorAll('#rating [data-n]').forEach(b => b.classList.toggle('on', Number(b.dataset.n) > 0 && Number(b.dataset.n) <= rating));
  };

  const preview = app.querySelector('#photo-preview');
  const removeBtn = app.querySelector('#photo-remove');
  app.querySelector('#photo').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      e.target.value = '';
      const edited = await editImage(file, { title: 'Receptfoto bijsnijden' });
      preview.innerHTML = '<span>Bezig…</span>';
      photo = await resizeImage(edited || file);
      preview.innerHTML = `<img src="${photo}" alt="">`;
      removeBtn.hidden = false;
      editBtn.hidden = false;
      dirty = true;
    } catch (err) {
      preview.innerHTML = '<span>Foto kon niet worden gelezen</span>';
    }
  };
  const editBtn = app.querySelector('#photo-edit');
  editBtn.onclick = async () => {
    if (!photo) return;
    const edited = await editImage(photo, { title: 'Receptfoto bijsnijden' });
    if (!edited) return;
    photo = await resizeImage(edited);
    preview.innerHTML = `<img src="${photo}" alt="">`;
    dirty = true;
  };
  removeBtn.onclick = () => {
    editBtn.hidden = true;
    photo = '';
    preview.innerHTML = '<span>Geen foto</span>';
    removeBtn.hidden = true;
    dirty = true;
  };

  app.querySelector('#cancel').onclick = async e => {
    if (!dirty) return;
    e.preventDefault();
    const href = e.currentTarget.getAttribute('href');
    if (await confirmDialog('Je wijzigingen zijn nog niet opgeslagen. Weggooien?', { ok: 'Weggooien', cancel: 'Verder bewerken', danger: true })) location.hash = href;
  };
  if (draft) app.querySelector('.topbar a').onclick = async e => {
    e.preventDefault();
    if (step > 0) { showStep(step - 1); return; }
    if (await confirmDialog('Dit recept is nog niet opgeslagen. Weggooien?', { ok: 'Weggooien', cancel: 'Verder nakijken', danger: true })) location.hash = '#/importeren';
  };
  const delEdit = app.querySelector('#delete-edit');
  if (delEdit) delEdit.onclick = () => deleteWithConfirm(r);

  let step = 0;
  let reached = 0; // verste stap waar je bij een geïmporteerd recept al oké op gaf
  function showStep(n, focus = true) {
    step = n;
    reached = Math.max(reached, n);
    app.querySelectorAll('.form-step').forEach(s => { s.hidden = Number(s.dataset.step) !== n; });
    app.querySelector('#wizard-bar').innerHTML = stepBar(FORM_STEPS.map(s => s.label), n, FORM_STEPS.map((s, i) => i).filter(i => !draft || i <= reached));
    const last = n === FORM_STEPS.length - 1;
    app.querySelector('#step-prev').hidden = n === 0;
    const next = app.querySelector('#step-next');
    next.hidden = last;
    if (!last) next.textContent = `${draft ? 'Oké, volgende' : 'Volgende'}: ${FORM_STEPS[n + 1].label.toLowerCase()}`;
    app.querySelector('#save-main').hidden = !last;
    if (draft) app.querySelector('#save-top').hidden = !last;
    if (focus) {
      window.scrollTo(0, 0);
      app.querySelector(`.form-step[data-step="${n}"] h2`).focus({ preventScroll: true });
    }
  }
  // Eerste veld dat niet klopt tonen, ook als het in een andere stap staat.
  function checkFields(root) {
    const title = form.elements.title;
    title.setCustomValidity(!title.value.trim() ? 'Geef het recept een titel' : '');
    const bad = root.querySelector('input:invalid, select:invalid, textarea:invalid');
    if (!bad) return true;
    if (wizard) {
      const n = Number(bad.closest('.form-step').dataset.step);
      if (n !== step) showStep(n, false);
    }
    bad.reportValidity();
    return false;
  }
  if (wizard) {
    const nextStep = () => { if (checkFields(app.querySelector(`.form-step[data-step="${step}"]`))) showStep(step + 1); };
    showStep(0, false);
    app.querySelector('#wizard-bar').onclick = e => { const b = e.target.closest('[data-goto]'); if (b) showStep(Number(b.dataset.goto)); };
    app.querySelector('#step-prev').onclick = () => showStep(step - 1);
    app.querySelector('#step-next').onclick = nextStep;
    // Enter in een veld gaat naar de volgende stap in plaats van het recept half op te slaan.
    form.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.isComposing || !e.target.matches('input') || step === FORM_STEPS.length - 1) return;
      e.preventDefault();
      nextStep();
    });
  }

  form.onsubmit = async e => {
    e.preventDefault();
    if (!checkFields(form)) return;
    const fd = new FormData(form);
    const num = k => { const v = fd.get(k); return v === '' || v === null ? null : Number(v); };
    const recipe = {
      ...r,
      title: fd.get('title').trim(),
      description: fd.get('description').trim(),
      photo,
      category: fd.get('category').trim(),
      cuisine: fd.get('cuisine').trim(),
      tags: [...new Set(splitTags(fd.get('tags')))],
      servings: num('servings'),
      servingsUnit: fd.get('servingsUnit').trim() || 'personen',
      prepTime: num('prepTime'),
      waitTime: num('waitTime'),
      difficulty: fd.get('difficulty'),
      ovenTemp: fd.get('ovenTemp').trim(),
      diet: fd.getAll('diet'),
      ingredients: splitLines(fd.get('ingredients')).map(l => l.replace(/^[-•*·]\s*/, '')),
      steps: splitLines(fd.get('steps')).map(l => l.replace(STEP_NUM_RE, '')),
      equipment: splitTags(fd.get('equipment')),
      variations: fd.get('variations').trim(),
      notes: fd.get('notes').trim(),
      source: fd.get('source').trim(),
      rating,
      favorite: fd.get('favorite') === 'on',
    };
    if (!recipe.title) { toast('Geef het recept een titel'); return; }
    delete recipe.importInfo; // opgeslagen in het formulier = nagekeken
    const saved = await db.saveRecipe(recipe);
    invalidate();
    dirty = false;
    toast('Recept opgeslagen');
    location.hash = `#/recept/${encodeURIComponent(saved.id)}`;
  };
}

// ---------- Kookmodus ----------

async function renderCook(id) {
  const r = await db.getRecipe(id);
  if (!r) { toast('Recept niet gevonden'); location.hash = '#/'; return; }
  renderCookMode(app, r, {
    onDone: async () => {
      r.lastCooked = new Date().toISOString();
      await db.patchRecipe(r);
      invalidate();
      toast('Mooi! Gemarkeerd als gekookt.');
      location.hash = `#/recept/${encodeURIComponent(r.id)}`;
    },
  });
}

// ---------- Instellingen en back-up ----------

async function renderSettings() {
  const all = await loadRecipes(true);
  let usage = '';
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      usage = `${(est.usage / 1024 / 1024).toFixed(1)} MB in gebruik`;
    }
  } catch (e) { /* */ }
  let persisted = false;
  try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false; } catch (e) { /* */ }
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const lastBackup = localStorage.getItem('lastBackup');
  const importSettings = getSettings();

  app.innerHTML = `
    ${header('Instellingen en back-up', { back: '#/' })}
    <div class="page settings">
      <section id="account"></section>
      <section id="circles"></section>
      <section>
        <h2>Back-up</h2>
        <p>${cloud.isLoggedIn() ? 'Je recepten staan op dit apparaat en in je account. Een eigen back-up blijft verstandig' : 'Je recepten staan alleen op dit apparaat. Maak regelmatig een back-up'}, bijvoorbeeld naar iCloud Drive of Bestanden.</p>
        <p class="muted">${all.length} recepten${usage ? `, ${usage}` : ''}. ${lastBackup ? `Laatste back-up: ${new Date(lastBackup).toLocaleString('nl-NL')}.` : 'Nog geen back-up gemaakt.'}</p>
        <p><button class="btn primary" id="export">Back-up downloaden</button></p>
        <h3>Back-up terugzetten</h3>
        <p>Recepten uit een back-upbestand worden toegevoegd. Recepten die al bestaan worden overschreven door de versie uit het bestand.</p>
        <p><label class="btn">Back-upbestand kiezen<input type="file" accept="application/json,.json" id="import" hidden></label></p>
      </section>
      <section>
        <h2>Recepten importeren</h2>
        <p>Recepten importeren werkt gratis: de app leest webpagina's en herkent tekst op foto's zelf. Voor foto's van kookboeken en rommelige tekst kun je optioneel Claude laten helpen, met je eigen API-sleutel van Anthropic. Je betaalt dan per recept een paar cent aan Anthropic; de sleutel blijft alleen op dit apparaat.</p>
        <label class="full">Claude API-sleutel<input id="api-key" type="password" autocomplete="off" placeholder="sk-ant-…" value="${esc(importSettings.apiKey || '')}"></label>
        <label class="full">Model<select id="ai-model">${AI_MODELS.map(([v, l]) => `<option value="${v}" ${(importSettings.model || AI_MODELS[0][0]) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <p class="actions"><button class="btn primary" id="save-import">Opslaan</button> <button class="btn" id="test-key">Sleutel testen</button> <span id="key-status" class="muted"></span></p>
        <p class="muted">Een sleutel maak je op <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>. Stel daar ook een maandlimiet in.</p>
        <h3>Eigen namen voor kopjes</h3>
        <p class="muted">De app herkent al veel kopjes, zoals Ingrediënten, Benodigdheden, Wat heb je nodig, Bereiding, Bereidingswijze, Voorbereidingswijze, Werkwijze, Instructies en Methode. Gebruiken jouw recepten andere namen, vul ze hier in, gescheiden door komma's.</p>
        <label class="full">Kopjes voor ingrediënten<input id="hdr-ing" placeholder="bijvoorbeeld: Dit gebruik je, Spullen" value="${esc(((importSettings.headers || {}).ingredients || []).join(', '))}"></label>
        <label class="full">Kopjes voor de bereiding<input id="hdr-steps" placeholder="bijvoorbeeld: Zo doe je het, Aan de slag" value="${esc(((importSettings.headers || {}).steps || []).join(', '))}"></label>
        <p class="actions"><button class="btn" id="save-headers" type="button">Kopjes opslaan</button></p>
        <details>
          <summary>Geavanceerd: eigen doorgeefdienst voor links</summary>
          <p class="muted">Websites ophalen gaat via gratis openbare doorgeefdiensten. Werkt dat niet goed, dan kun je hier je eigen dienst invullen (bijvoorbeeld een gratis Cloudflare Worker). Gebruik {url} op de plek van de link.</p>
          <label class="full">Adres<input id="proxy" placeholder="https://mijn-worker.workers.dev/?url={url}" value="${esc(importSettings.proxy || '')}"></label>
        </details>
      </section>
      <section>
        <h2>App op je iPad zetten</h2>
        ${standalone ? '<p>✓ De app draait als geïnstalleerde app.</p>' : `
        <ol>
          <li>Open deze pagina in Safari.</li>
          <li>Tik op het deel-icoon (vierkantje met pijl omhoog).</li>
          <li>Kies <strong>Zet op beginscherm</strong>.</li>
        </ol>
        <p class="muted">Als geïnstalleerde app werkt alles offline en blijven je recepten goed bewaard.</p>`}
        <p class="muted">Opslag ${persisted ? 'is vastgezet (wordt niet automatisch opgeruimd)' : 'is niet vastgezet; installeer de app op je beginscherm en maak back-ups'}.</p>
      </section>
      <section>
        <h2>Alles wissen</h2>
        <p><button class="btn danger" id="wipe">Alle recepten verwijderen</button></p>
      </section>
      <p class="muted">Receptenapp versie ${esc(window.APP_VERSION || '')}. Nieuwe versies komen vanzelf binnen; sluit de app en open hem opnieuw als je een update mist.</p>
    </div>`;

  renderAccount(app.querySelector('#account'));
  renderCirclesSection(app.querySelector('#circles'));

  app.querySelector('#export').onclick = async () => {
    const data = { app: 'receptenapp', version: 1, exportedAt: new Date().toISOString(), recipes: await db.getAllRecipes() };
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const name = `recepten-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const file = new File([blob], name, { type: 'application/json' });
    // Op iPad werkt delen (naar Bestanden/iCloud) het prettigst.
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); markBackup(); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    markBackup();
  };
  function markBackup() {
    localStorage.setItem('lastBackup', new Date().toISOString());
    toast('Back-up gemaakt');
  }

  app.querySelector('#import').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const list = Array.isArray(data) ? data : data.recipes;
      if (!Array.isArray(list)) throw new Error('Geen recepten gevonden in dit bestand');
      const n = await db.importRecipes(list);
      invalidate();
      toast(`${n} recepten teruggezet`);
      renderSettings();
    } catch (err) {
      alert('Terugzetten mislukt: ' + err.message);
    }
  };

  const readImportSettings = () => ({
    ...getSettings(),
    apiKey: app.querySelector('#api-key').value.trim(),
    model: app.querySelector('#ai-model').value,
    proxy: app.querySelector('#proxy').value.trim(),
    headers: {
      ingredients: app.querySelector('#hdr-ing').value.split(',').map(x => x.trim()).filter(Boolean),
      steps: app.querySelector('#hdr-steps').value.split(',').map(x => x.trim()).filter(Boolean),
    },
  });
  app.querySelector('#save-headers').onclick = () => {
    saveSettings(readImportSettings());
    toast('Kopjes opgeslagen');
  };
  app.querySelector('#save-import').onclick = () => {
    saveSettings(readImportSettings());
    toast('Importinstellingen opgeslagen');
  };
  app.querySelector('#test-key').onclick = async () => {
    const st = readImportSettings();
    const out = app.querySelector('#key-status');
    if (!st.apiKey) { out.textContent = 'Vul eerst een sleutel in.'; return; }
    out.textContent = 'Testen…';
    try {
      await aiTestKey(st.apiKey, st.model);
      saveSettings(st);
      out.textContent = '✓ De sleutel werkt en is opgeslagen.';
    } catch (e) {
      out.textContent = 'Werkt niet: ' + e.message;
    }
  };

  app.querySelector('#wipe').onclick = async () => {
    if (!all.length) return;
    if (!await confirmDialog(`Weet je het zeker? Alle ${all.length} recepten worden verwijderd. Maak eerst een back-up.`, { ok: 'Doorgaan', danger: true })) return;
    if (!await confirmDialog('Echt alles verwijderen? Dit kan niet ongedaan worden gemaakt.', { ok: 'Alles verwijderen', danger: true })) return;
    for (const r of all) await db.deleteRecipe(r.id);
    invalidate();
    toast('Alle recepten verwijderd');
    location.hash = '#/';
  };
}

// ---------- Account en synchronisatie ----------

export function renderAccount(el) {
  if (!el || !el.isConnected) return;
  const st = cloud.status();
  if (!st.loggedIn) {
    el.innerHTML = `
      <h2>Account</h2>
      ${cloud.linkLoginError ? `<p class="error">${esc(cloud.linkLoginError)}</p>` : ''}
      <p>Met een account staan je recepten veilig bewaard en heb je ze op al je apparaten. Ze blijven privé, tot je er zelf een deelt.</p>
      <p class="actions"><a class="btn primary" href="#/account-maken?van=instellingen">Account maken</a> <a class="btn" href="#/inloggen?van=instellingen">Ik heb al een account</a></p>`;
    return;
  }
  const when = st.lastSync ? new Date(st.lastSync).toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' }) : 'nog niet';
  el.innerHTML = `
    <h2>Account en synchronisatie</h2>
    <p>Ingelogd als <strong>${esc(st.email)}</strong>. Je recepten worden automatisch bijgewerkt op al je apparaten waarop je bent ingelogd.</p>
    <p class="muted">${st.syncing ? 'Bezig met synchroniseren…' : `Laatst gesynchroniseerd: ${esc(when)}.`}${st.pending ? ` Nog ${st.pending} wijziging${st.pending === 1 ? '' : 'en'} te versturen.` : ''}</p>
    ${st.error ? `<p class="error">${esc(st.error)}</p>` : ''}
    ${st.localOnly ? `<p>${st.localOnly} recept${st.localOnly === 1 ? ' staat' : 'en staan'} alleen op dit apparaat en nog niet in je account.</p><p><button class="btn primary" id="upload-local">Toevoegen aan mijn account</button></p>` : ''}
    <p class="actions"><button class="btn" id="sync-now" ${st.syncing ? 'disabled' : ''}>Nu synchroniseren</button> <button class="btn link" id="logout">Uitloggen</button></p>
    <details id="pw-box" ${cloud.passwordRecovery ? 'open' : ''}>
      <summary>Wachtwoord instellen of wijzigen</summary>
      ${cloud.passwordRecovery ? '<p>Je bent ingelogd via een link. Stel een wachtwoord in, dan kun je voortaan overal gewoon inloggen, ook in de app op je beginscherm.</p>' : ''}
      <form id="pw-form" class="fields-box" novalidate>
        <input type="email" autocomplete="username" value="${esc(st.email)}" hidden>
        <label class="full">Nieuw wachtwoord<input id="new-pw" type="password" autocomplete="new-password" minlength="8"></label>
        <p class="actions"><button class="btn primary" type="submit">Wachtwoord opslaan</button> <span id="pw-status" class="muted"></span></p>
      </form>
    </details>`;
  el.querySelector('#sync-now').onclick = () => cloud.syncNow().catch(() => {});
  const up = el.querySelector('#upload-local');
  if (up) up.onclick = () => cloud.uploadLocalOnly().catch(() => {});
  el.querySelector('#logout').onclick = async () => {
    if (!await confirmDialog('Uitloggen? Je recepten blijven op dit apparaat staan, maar worden niet meer gesynchroniseerd.', { ok: 'Uitloggen' })) return;
    await cloud.logout();
    toast('Uitgelogd');
  };
  el.querySelector('#pw-form').onsubmit = async e => {
    e.preventDefault();
    const out = el.querySelector('#pw-status');
    const pw = el.querySelector('#new-pw').value;
    if (pw.length < 8) { out.textContent = 'Minstens 8 tekens.'; return; }
    out.textContent = 'Opslaan…';
    try {
      await cloud.setPassword(pw);
      toast('Wachtwoord opgeslagen');
      renderAccount(el);
    } catch (err) { out.textContent = err.message; }
  };
}

setupCircles({ toast });
// Nog een openstaande uitnodiging en inmiddels ingelogd (bijv. via de link in een mail)? Dan meteen lid worden.
setTimeout(() => acceptPendingInvite(), 1500);
window.addEventListener('sync-status', () => { if (cloud.isLoggedIn() && !location.hash.startsWith('#/uitnodiging/')) acceptPendingInvite(); });

let wasLoggedIn = cloud.isLoggedIn();
window.addEventListener('sync-status', () => {
  if (wasLoggedIn !== cloud.isLoggedIn()) {
    wasLoggedIn = cloud.isLoggedIn();
    renderCirclesSection(document.getElementById('circles'));
  }
  if (document.querySelector('[data-first-sync]') && !firstSyncBusy()) route(); // eerste keer ophalen is klaar
  const el = document.getElementById('account');
  if (el && el.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return; // niet storen tijdens typen
  renderAccount(el);
});

window.addEventListener('shares-changed', () => {
  const h = location.hash.replace(/^#/, '');
  if ((!h || h === '/') && !selection && !document.querySelector('.overlay')) route();
});

window.addEventListener('recipes-synced', () => {
  invalidate();
  const h = location.hash.replace(/^#/, '');
  if (!h || h === '/') route();
});

window.addEventListener('sync-local-recipes', async e => {
  const n = e.detail.count;
  const ok = await confirmDialog(`Er staan ${n} recept${n === 1 ? '' : 'en'} op dit apparaat die nog niet in je account staan. Wil je ze toevoegen? Ze blijven privé.`, { ok: 'Toevoegen', cancel: 'Later' });
  if (ok) { await cloud.uploadLocalOnly().catch(() => {}); toast('Recepten worden toegevoegd'); }
});

// ---------- Start ----------

export { findDurations, formatClock };

db.requestPersistentStorage();

// Gedeeld vanuit een andere app (Android/computer): ?url=…&text=…
(() => {
  const sp = new URLSearchParams(location.search);
  if (!sp.has('url') && !sp.has('text') && !sp.has('title')) return;
  const text = [sp.get('title'), sp.get('text')].filter(Boolean).join('\n');
  const url = sp.get('url') || (text.match(/https?:\/\/\S+/) || [])[0] || '';
  sessionStorage.setItem('shareIn', JSON.stringify({ url, text: url ? '' : text }));
  history.replaceState(null, '', location.pathname + '#/importeren');
})();
route();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch(err => console.warn('Service worker niet geregistreerd', err));
}

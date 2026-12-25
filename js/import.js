// Scherm "Recept importeren": link, foto/scan, tekst plakken of bestand.
// Het resultaat gaat als concept naar het gewone receptformulier, zodat je alles kunt controleren voor je opslaat.

import { esc, resizeImage, ensureDecodable } from './util.js';
import { parseHtml, parseRecipeText, normalizeImported, recipeFromSchema } from './parse.js';
import { fetchPage, fetchImageAsPhoto, ocrUpright, readFile, fileKind, pdfToImages, imageToBase64, getSettings, suggestPhotoCrop, lastTextBoxes, uprightImages, ocrHandwriting } from './importers.js';
import { stepBar, IMPORT_STEPS } from './render.js';
import { getAllRecipes } from './db.js';
import { ownRecipeWords } from './handwriting.js';
import { aiAvailable, aiExtract } from './ai.js';
import { editImage } from './imageedit.js';
import { bookmarkletUrl, readBookmarkData } from './bookmarklet.js';
import { bulkState, addItems, removeItem, runBulk, stopBulk, summary, renderBulkItems } from './bulk.js';

const DRAFT_KEY = 'importDraft';

export function takeImportDraft() {
  const raw = sessionStorage.getItem(DRAFT_KEY);
  if (!raw) return null;
  sessionStorage.removeItem(DRAFT_KEY);
  try { return JSON.parse(raw); } catch (e) { return null; }
}

function openDraft(recipe) {
  const r = normalizeImported(recipe);
  delete r._imageUrl;
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(r));
  } catch (e) {
    // Foto te groot voor de tijdelijke opslag: zonder foto verder.
    r.photo = '';
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(r));
  }
  location.hash = '#/nieuw?import=1';
}

const TABS = [
  ['link', 'Link'],
  ['foto', 'Foto of scan'],
  ['tekst', 'Tekst plakken'],
  ['bestand', 'Bestand'],
  ['meerdere', 'Meerdere tegelijk'],
];

let lastTab = 'link';

export function renderImport(app, header, initialTab) {
  const shared = (() => {
    try { return JSON.parse(sessionStorage.getItem('shareIn')) || null; } catch (e) { return null; }
  })();
  sessionStorage.removeItem('shareIn');
  let tab = initialTab || (shared ? (shared.url ? 'link' : 'tekst') : lastTab);
  const ai = aiAvailable();
  let photos = []; // File-objecten voor tekstherkenning
  let busy = false;

  app.innerHTML = `
    ${header('Importeer een recept', { back: '#/' })}
    <div class="page import">
      <nav id="import-steps" aria-label="Stappen"></nav>
      <h2 id="source-head">Waar staat het recept?</h2>
      <div class="tabs" role="tablist">
        ${TABS.map(([id, label]) => `<button role="tab" class="tab" data-tab="${id}" aria-selected="${id === tab}">${label}</button>`).join('')}
      </div>

      <section class="tab-panel" data-panel="link">
        <p>Plak de link van een recept op een website. De meeste receptensites (zoals Allerhande, 24Kitchen, Leukerecepten en BBC Good Food) worden automatisch herkend.</p>
        <form id="link-form" class="inline-form">
          <input type="url" id="url" placeholder="https://…" inputmode="url" autocomplete="off" required value="${esc(shared?.url || '')}">
          <button class="btn primary" type="submit">Ophalen</button>
        </form>
        <p><button class="btn link" id="paste-url" type="button">Link uit klembord plakken</button></p>
        <details class="bookmark-help" id="bookmark-help">
          <summary><strong>Lukt het niet bij een site, zoals Albert Heijn?</strong> Gebruik de bladwijzer.</summary>
          <p>Sommige sites (zoals ah.nl) laten de app hun pagina niet ophalen. Met de bladwijzer <strong>Naar receptenapp</strong> neem je het recept over vanuit je eigen browser: hij leest het recept uit de pagina die je open hebt en kopieert het.</p>
          <h4>Zo gebruik je hem</h4>
          <ol>
            <li>Open het recept op de website, bijvoorbeeld op ah.nl.</li>
            <li>Kies de bladwijzer <strong>Naar receptenapp</strong>. Er verschijnt een melding rechtsboven.</li>
            <li>Op de Mac: klik op <strong>Open in receptenapp</strong>, dan staat het recept direct klaar.<br>
                Op de iPad (of als de app op je beginscherm staat): open de app, ga naar <strong>Importeer een recept, Tekst plakken</strong>, tik op <strong>Plakken uit klembord</strong> en dan op <strong>Omzetten naar recept</strong>.</li>
          </ol>
          <h4>Installeren op de Mac (Safari, Firefox of Chrome)</h4>
          <ol>
            <li>Zet de favorietenbalk aan (Safari: Weergave, Toon favorietenbalk).</li>
            <li>Sleep deze knop naar de favorietenbalk: <a class="btn bookmark-btn" id="bm-link" href="#">⭐ Naar receptenapp</a></li>
          </ol>
          <h4>Installeren op de iPad (Safari)</h4>
          <ol>
            <li>Tik hier: <button class="btn" id="bm-copy" type="button">Code van de bladwijzer kopiëren</button> <span class="muted" id="bm-copy-status"></span></li>
            <li>Open in Safari een willekeurige pagina, tik op het deel-icoon en kies <strong>Voeg bladwijzer toe</strong>. Noem hem <strong>Naar receptenapp</strong> en bewaar.</li>
            <li>Open je bladwijzers (boekje-icoon), tik op <strong>Wijzig</strong>, kies <strong>Naar receptenapp</strong>, wis het adres en plak de gekopieerde code. Tik op Gereed.</li>
            <li>Gebruiken: open een recept, tik op het boekje-icoon en kies <strong>Naar receptenapp</strong>.</li>
          </ol>
        </details>
      </section>

      <section class="tab-panel" data-panel="foto">
        <p>Maak een foto van een kookboekpagina of kies screenshots en foto's. Meerdere foto's van één recept (bijvoorbeeld twee pagina's) worden samengevoegd.</p>
        <div class="photo-buttons">
          <label class="btn big">📷 Foto maken<input type="file" accept="image/*" capture="environment" id="camera" hidden></label>
          <label class="btn big">🖼 Kies foto's of screenshots<input type="file" accept="image/*" multiple id="pick" hidden></label>
        </div>
        <div class="thumbs" id="thumbs"></div>
        <p class="muted" id="thumbs-hint" hidden>Tik op een foto om hem bij te snijden of te draaien.</p>
        <label class="check hand-choice" id="hand-wrap" hidden><input type="checkbox" id="hand"> <span>Handgeschreven recept <small class="muted">(eenmalig ongeveer 40 MB laden)</small></span></label>
        <fieldset class="layout-choice" id="layout-wrap" hidden>
          <legend>Indeling van de foto</legend>
          <label class="check"><input type="radio" name="layout" value="auto" checked> Automatisch</label>
          <label class="check"><input type="radio" name="layout" value="single"> Eén pagina</label>
          <label class="check"><input type="radio" name="layout" value="double"> Twee pagina's naast elkaar</label>
        </fieldset>
        <p><button class="btn primary big" id="ocr-go" type="button" disabled>Recept herkennen</button></p>
      </section>

      <section class="tab-panel" data-panel="tekst">
        <p>Plak hier de tekst van een recept, bijvoorbeeld uit een e-mail, een notitie of een website. Je kunt hier ook een afbeelding plakken.</p>
        <textarea id="paste" rows="12" placeholder="Titel&#10;&#10;Ingrediënten&#10;200 g bloem&#10;…&#10;&#10;Bereiding&#10;1. …">${esc(shared?.text || '')}</textarea>
        <p class="actions">
          <button class="btn primary" id="text-go" type="button">Omzetten naar recept</button>
          <button class="btn link" id="paste-text" type="button">Plakken uit klembord</button>
        </p>
      </section>

      <section class="tab-panel" data-panel="bestand">
        <p>Kies een Word-document (.docx), OpenOffice-document (.odt), Pages-document, PDF, tekstbestand of opgeslagen webpagina. Je kunt een bestand ook hierheen slepen.</p>
        <label class="btn big">📄 Bestand kiezen<input type="file" id="file" hidden
          accept=".docx,.odt,.pages,.pdf,.txt,.md,.rtf,.html,.htm,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.oasis.opendocument.text,application/vnd.apple.pages,application/x-iwork-pages-sffpages,text/plain,text/html,image/*"></label>
        <p class="muted">Werkt met Word (.docx), OpenOffice en LibreOffice (.odt), Apple Pages (.pages), PDF (ook gescand), tekst (.txt, .rtf, .md), webpagina's (.html) en afbeeldingen.</p>
      </section>

      <section class="tab-panel" data-panel="meerdere">
        <p>Importeer een hele stapel recepten in één keer: bestanden, foto's en links door elkaar. De recepten worden direct opgeslagen, zonder dat je ze eerst één voor één hoeft te controleren. In het overzicht krijgen ze de markering <b>Nieuw</b>, of <b>Nakijken</b> als de app twijfelt (bijvoorbeeld geen ingrediënten gevonden of een slecht leesbare foto).</p>
        <p><label class="btn big">📚 Bestanden en foto's kiezen<input type="file" id="bulk-files" multiple hidden
          accept=".docx,.odt,.pages,.pdf,.txt,.md,.rtf,.html,.htm,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.oasis.opendocument.text,application/vnd.apple.pages,text/plain,text/html,image/*"></label></p>
        <label class="full">Links <small>(één per regel)</small><textarea id="bulk-links" rows="4" placeholder="https://www.24kitchen.nl/recepten/...&#10;https://www.leukerecepten.nl/recepten/..."></textarea></label>
        <p class="actions"><button class="btn" id="bulk-add-links" type="button">Links toevoegen</button></p>
        <p class="muted">Eén foto is één recept; staat een recept op twee foto's, gebruik dan "Foto of scan". Een document met meerdere recepten wordt automatisch opgesplitst.</p>
        <label class="check"><input type="checkbox" id="bulk-hand"> De foto's zijn handgeschreven recepten</label>
        <label class="check"><input type="checkbox" id="bulk-skip" checked> Recepten die er al zijn overslaan (zelfde titel of link)</label>
        <ul class="bulk-list" id="bulk-list"></ul>
        <p class="actions" id="bulk-actions">
          <button class="btn primary big" id="bulk-go" type="button" disabled>Importeer alles</button>
          <button class="btn" id="bulk-stop" type="button" hidden>Stoppen na dit recept</button>
          <button class="btn link" id="bulk-clear" type="button" hidden>Lijst leegmaken</button>
        </p>
        <div class="bulk-summary" id="bulk-summary" hidden></div>
      </section>

      <div class="ai-row" id="ai-row">
        ${ai ? `<label class="check"><input type="checkbox" id="use-ai" ${localStorage.getItem('useAi') === '0' ? '' : 'checked'}> Slim herkennen met Claude</label>
          <span class="muted">Beter bij foto's en rommelige tekst. Kost een paar cent per recept via je eigen sleutel.</span>`
        : `<span class="muted">Tip: met een eigen Claude-sleutel worden foto's van kookboeken veel beter herkend. <a href="#/instellingen">Instellen</a></span>`}
      </div>

      <div class="status" id="status" hidden role="status"><span class="spinner" aria-hidden="true"></span><span id="status-text"></span></div>
      <div class="error" id="error" hidden></div>

      <section class="review" id="review" hidden>
        <h2>Controleer de gevonden tekst</h2>
        <p class="muted">Controleer de tekst en haal weg wat niet bij het recept hoort. Het woord "Ingrediënten" of "Bereiding" op een eigen regel geldt als kopje: wat eronder staat wordt de ingrediëntenlijst of de bereiding.</p>
        <div class="unsure" id="unsure" hidden></div>
        <div class="review-photos" id="review-photos" hidden></div>
        <textarea id="review-text" rows="14"></textarea>
        <div class="photo-pick" id="photo-pick" hidden>
          <h3>Receptfoto</h3>
          <div class="photo-pick-row">
            <div class="photo-pick-prev" id="photo-pick-prev"><span class="muted">Geen foto</span></div>
            <div>
              <p class="muted" id="photo-pick-text">Staat er een foto van het gerecht op de pagina? Snijd die uit als receptfoto.</p>
              <p class="actions"><button class="btn" id="photo-cut" type="button">Foto uitsnijden uit de pagina</button> <button class="btn link" id="photo-clear" type="button" hidden>Geen foto</button></p>
            </div>
          </div>
        </div>
        <p class="actions">
          <button class="btn" id="review-back" type="button">Vorige</button>
          <button class="btn primary" id="review-go" type="button">Omzetten naar recept</button>
          ${ai ? '<button class="btn" id="review-ai" type="button">Met Claude omzetten</button>' : ''}
        </p>
      </section>
    </div>`;

  const $ = s => app.querySelector(s);
  const statusEl = $('#status');
  const errorEl = $('#error');
  const reviewEl = $('#review');
  const reviewText = $('#review-text');
  let reviewContext = {}; // extra info bij de te controleren tekst (bron, foto)

  // Stap 1 = recept kiezen, stap 2 = gevonden tekst controleren. Stap 3 is het receptformulier.
  let hasReview = false;
  function showImportStep(n) {
    const steps = $('#import-steps');
    steps.innerHTML = stepBar(IMPORT_STEPS, n, hasReview ? [0, 1] : [0]);
    steps.hidden = n === 0 && tab === 'meerdere'; // meerdere tegelijk gaat in één keer, zonder tussenstappen
    $('#source-head').hidden = $('.tabs').hidden = $('#ai-row').hidden = n !== 0;
    app.querySelectorAll('.tab-panel').forEach(p => { p.hidden = n !== 0 || p.dataset.panel !== tab; });
    reviewEl.hidden = n !== 1;
  }
  $('#import-steps').onclick = e => {
    const b = e.target.closest('[data-goto]');
    if (b && !busy) { setError(''); showImportStep(Number(b.dataset.goto)); }
  };
  $('#review-back').onclick = () => { setError(''); showImportStep(0); window.scrollTo(0, 0); };

  function showTab(id) {
    tab = id;
    lastTab = id;
    app.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === id)));
    showImportStep(0);
  }
  showTab(tab);
  app.querySelector('.tabs').onclick = e => { const t = e.target.closest('[data-tab]'); if (t) showTab(t.dataset.tab); };

  const useAi = () => {
    const box = $('#use-ai');
    return !!(box && box.checked);
  };
  if ($('#use-ai')) $('#use-ai').onchange = e => { localStorage.setItem('useAi', e.target.checked ? '1' : '0'); drawPhotoOptions(); };

  function setStatus(msg) {
    statusEl.hidden = !msg;
    $('#status-text').textContent = msg || '';
  }
  function setError(msg, details) {
    errorEl.hidden = !msg;
    errorEl.innerHTML = msg ? `<p>${esc(msg)}</p>${details && details.length ? `<details><summary>Details</summary><ul>${details.map(d => `<li>${esc(d)}</li>`).join('')}</ul></details>` : ''}` : '';
  }
  async function run(fn) {
    if (busy) return;
    busy = true;
    setError('');
    app.querySelector('.import').classList.add('busy');
    try {
      await fn();
    } catch (e) {
      console.error(e);
      setError(e.message || String(e), e.details);
    } finally {
      busy = false;
      app.querySelector('.import')?.classList.remove('busy');
      setStatus('');
    }
  }

  function showReview(text, ctx = {}) {
    reviewContext = ctx;
    reviewText.value = text;
    $('#photo-pick').hidden = true;
    $('#unsure').hidden = true;
    $('#review-photos').hidden = true;
    hasReview = true;
    showImportStep(1);
    window.scrollTo(0, 0);
  }

  async function finishFromText(text, ctx = {}) {
    const r = parseRecipeText(text, { fallbackTitle: ctx.title || '', headers: getSettings().headers });
    if (ctx.source && !r.source) r.source = ctx.source;
    if (ctx.photo) r.photo = ctx.photo;
    if (!r.title && !r.description && !r.ingredients.length && !r.steps.length) {
      setError('Er staat geen tekst om om te zetten.');
      return;
    }
    openDraft(r);
  }

  async function finishWithAi(input, ctx = {}) {
    const r = await aiExtract(input, setStatus);
    if (ctx.source && !r.source) r.source = ctx.source;
    if (ctx.photo) r.photo = ctx.photo;
    openDraft(r);
  }

  // ---------- Link ----------
  async function importUrl(url) {
    url = url.trim();
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    let parsed;
    try { parsed = new URL(url); } catch (e) { throw new Error('Dit is geen geldige link.'); }
    const html = await fetchPage(parsed.href, setStatus);
    setStatus('Recept zoeken op de pagina…');
    const res = parseHtml(html, parsed.href);
    if (res.recipe) {
      const r = res.recipe;
      if (r._imageUrl) {
        setStatus('Foto ophalen…');
        r.photo = await fetchImageAsPhoto(r._imageUrl);
      }
      openDraft(r);
      return;
    }
    // Geen gestructureerd recept op de pagina: tekst gebruiken.
    let photo = '';
    if (res.imageUrl) { setStatus('Foto ophalen…'); photo = await fetchImageAsPhoto(res.imageUrl); }
    const ctx = { source: parsed.href, photo, title: res.title };
    if (useAi() && res.text) return finishWithAi({ text: res.text, pageUrl: parsed.href }, ctx);
    if (!res.text) throw new Error('Op deze pagina is geen recept gevonden.');
    setError('Deze website geeft het recept niet in een standaardvorm door. Hieronder staat de tekst van de pagina; haal weg wat niet bij het recept hoort en zet het om.');
    showReview(res.text, ctx);
  }

  $('#link-form').onsubmit = e => {
    e.preventDefault();
    run(() => importUrl($('#url').value));
  };
  $('#paste-url').onclick = async () => {
    try {
      const t = await navigator.clipboard.readText();
      const m = t.match(/https?:\/\/\S+/);
      $('#url').value = m ? m[0] : t.trim();
      if (m) run(() => importUrl(m[0]));
    } catch (e) { setError('Plakken lukt niet automatisch. Houd je vinger in het veld en kies "Plak".'); }
  };

  // ---------- Foto's ----------
  const thumbs = $('#thumbs');
  function drawPhotoOptions() {
    $('#hand-wrap').hidden = !photos.length || useAi();
    $('#layout-wrap').hidden = !photos.length || useAi() || $('#hand').checked;
  }
  $('#hand').onchange = drawPhotoOptions;
  function drawThumbs() {
    thumbs.innerHTML = photos.map((f, i) => `<figure><button type="button" class="thumb-edit" data-edit="${i}" aria-label="Foto ${i + 1} bijsnijden of draaien"><img src="${URL.createObjectURL(f)}" alt=""><span>✎ Bewerk</span></button><button type="button" class="icon-btn" data-rm="${i}" aria-label="Foto ${i + 1} verwijderen">✕</button></figure>`).join('');
    $('#thumbs-hint').hidden = !photos.length;
    $('#ocr-go').disabled = !photos.length;
    drawPhotoOptions();
  }
  thumbs.onclick = async e => {
    const i = e.target.closest('[data-rm]')?.dataset.rm;
    if (i !== undefined) { photos.splice(Number(i), 1); drawThumbs(); return; }
    const j = e.target.closest('[data-edit]')?.dataset.edit;
    if (j !== undefined) {
      const edited = await editImage(photos[Number(j)]);
      if (edited) { photos[Number(j)] = edited; drawThumbs(); }
    }
  };
  async function addPhotos(files) {
    let imgs = [...files].filter(f => fileKind(f) === 'image');
    if (!imgs.length) return;
    // iPhone-foto's (HEIC) omzetten voor browsers die ze niet zelf kunnen tonen.
    if (imgs.some(f => /hei[cf]/i.test(f.type || f.name || ''))) setStatus('Foto omzetten…');
    try { imgs = await Promise.all(imgs.map(f => ensureDecodable(f))); }
    catch (e) { console.warn(e); setError('Deze foto kan niet worden geopend. Probeer hem als JPEG te bewaren.'); return; }
    setStatus('');
    photos.push(...imgs);
    showTab('foto');
    drawThumbs();
  }
  // Na het maken van een foto direct de bewerker openen om bij te snijden of te draaien.
  $('#camera').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const edited = await editImage(f);
    addPhotos([edited || f]);
  };
  $('#pick').onchange = e => { addPhotos(e.target.files); e.target.value = ''; };

  // Handschrift: de foto komt naast de tekst te staan, met een lijst van woorden om na te kijken.
  async function importHandwriting(files, ctx) {
    files = await uprightImages(files, setStatus);
    const { text, unsure } = await ocrHandwriting(files, setStatus, { ownWords: ownRecipeWords(await getAllRecipes()) });
    if (!text.trim()) throw new Error('Er is geen tekst gevonden op de foto. Probeer een scherpere foto, recht van boven en met goed licht.');
    showReview(text, ctx);
    const box = $('#unsure');
    box.hidden = false;
    box.innerHTML = `<p><b>Handschrift lezen gaat niet foutloos.</b> Vergelijk de tekst met de foto, en let vooral op de hoeveelheden.</p>
      ${unsure.length ? `<p>Hier twijfelt de app over:</p><ul>${unsure.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}`;
    const ph = $('#review-photos');
    ph.hidden = false;
    ph.innerHTML = files.map((f, i) => `<img src="${URL.createObjectURL(f)}" alt="Foto ${i + 1} van het handgeschreven recept">`).join('');
    // Geen voorstel voor een receptfoto: op een receptkaartje staat meestal geen gerecht. Zelf uitsnijden kan wel.
    $('#photo-pick').hidden = false;
    cutSource = { file: files[0], crop: null };
    showPickedPhoto(ctx);
  }

  async function importImages(files, ctx = {}) {
    if (useAi()) {
      setStatus('Foto\'s voorbereiden…');
      const images = [];
      for (const f of files.slice(0, 8)) images.push(await imageToBase64(f));
      return finishWithAi({ images }, ctx);
    }
    if (tab === 'foto' && $('#hand').checked) return importHandwriting(files, ctx);
    const layout = app.querySelector('input[name=layout]:checked')?.value || 'auto';
    const res = await ocrUpright(files, setStatus, { layout });
    const text = res.text;
    files = res.files;
    if (!text.trim()) throw new Error('Er is geen tekst gevonden op de foto. Probeer een scherpere foto, recht van boven en met goed licht.');
    showReview(text, ctx);
    await offerPhotoCut(files, ctx);
  }
  $('#ocr-go').onclick = () => run(() => importImages(photos));

  // ---------- Receptfoto uit de pagina ----------
  let cutSource = null; // { file, crop }
  function showPickedPhoto(ctx) {
    const prev = $('#photo-pick-prev');
    prev.innerHTML = ctx.photo ? `<img src="${ctx.photo}" alt="Receptfoto">` : '<span class="muted">Geen foto</span>';
    $('#photo-clear').hidden = !ctx.photo;
    $('#photo-cut').textContent = ctx.photo ? 'Uitsnede aanpassen' : 'Foto uitsnijden uit de pagina';
  }
  async function cropToDataUrl(file, crop) {
    const f = await ensureDecodable(file);
    const bmp = await createImageBitmap(f);
    const sx = Math.round(crop.x * bmp.width), sy = Math.round(crop.y * bmp.height);
    const sw = Math.round(crop.w * bmp.width), sh = Math.round(crop.h * bmp.height);
    const scale = Math.min(1, 1600 / Math.max(sw, sh));
    const c = document.createElement('canvas');
    c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
    c.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
    bmp.close && bmp.close();
    return c.toDataURL('image/jpeg', 0.85);
  }
  async function offerPhotoCut(files, ctx) {
    $('#photo-pick').hidden = false;
    cutSource = { file: files[0], crop: null };
    showPickedPhoto(ctx);
    if (ctx.photo) return;
    // Voorstel: het grootste stuk zonder tekst dat wel beeld bevat.
    for (let i = 0; i < files.length; i++) {
      const crop = await suggestPhotoCrop(files[i], lastTextBoxes[i] || []).catch(() => null);
      if (crop) {
        cutSource = { file: files[i], crop };
        ctx.photo = await cropToDataUrl(files[i], crop);
        $('#photo-pick-text').textContent = 'Deze foto stond op de pagina. Klopt de uitsnede niet, pas hem dan aan.';
        break;
      }
    }
    showPickedPhoto(ctx);
  }
  $('#photo-cut').onclick = async () => {
    if (!cutSource) return;
    const ctx = reviewContext;
    const file = cutSource.file;
    const edited = await editImage(file, {
      title: 'Receptfoto uitsnijden',
      crop: file === cutSource.file ? cutSource.crop : null,
      hint: 'Sleep de hoeken rond de foto van het gerecht.',
    });
    if (!edited) return;
    ctx.photo = await resizeImage(edited);
    cutSource = { file, crop: null };
    $('#photo-pick-text').textContent = 'Deze foto komt bij het recept.';
    showPickedPhoto(ctx);
  };
  $('#photo-clear').onclick = () => {
    reviewContext.photo = '';
    $('#photo-pick-text').textContent = 'Geen receptfoto. Je kunt er later altijd een toevoegen.';
    showPickedPhoto(reviewContext);
  };

  // ---------- Tekst ----------
  $('#text-go').onclick = () => run(async () => {
    const text = $('#paste').value.trim();
    if (!text) throw new Error('Plak eerst de tekst van een recept.');
    const bm = readBookmarkData(text);
    if (bm) return importBookmark(bm);
    const url = text.match(/^https?:\/\/\S+$/);
    if (url) return importUrl(url[0]);
    if (useAi()) return finishWithAi({ text });
    return finishFromText(text);
  });
  $('#paste-text').onclick = async () => {
    try {
      const t = await navigator.clipboard.readText();
      const bm = readBookmarkData(t);
      if (bm) { $('#paste').value = ''; return run(() => importBookmark(bm)); }
      $('#paste').value = t;
    } catch (e) { setError('Plakken lukt niet automatisch. Houd je vinger in het tekstveld en kies "Plak".'); }
  };

  // ---------- Bladwijzer ----------
  // Recept dat de bladwijzer uit een webpagina haalde (via het klembord of de link "Open in receptenapp").
  async function importBookmark(bm) {
    let photo = '';
    if (bm.recipe) {
      const r = recipeFromSchema(bm.recipe, bm.url || '');
      if (!r.source && bm.url) r.source = bm.url;
      const img = r._imageUrl || bm.image;
      if (img) { setStatus('Foto ophalen…'); r.photo = await fetchImageAsPhoto(img).catch(() => ''); }
      openDraft(r);
      return;
    }
    if (bm.image) { setStatus('Foto ophalen…'); photo = await fetchImageAsPhoto(bm.image).catch(() => ''); }
    const ctx = { source: bm.url || '', photo, title: bm.title || '' };
    if (!bm.text) throw new Error('De bladwijzer vond op deze pagina geen recept.');
    if (useAi()) return finishWithAi({ text: bm.text, pageUrl: bm.url || '' }, ctx);
    showTab('tekst');
    setError('Deze website geeft het recept niet in een standaardvorm door. Hieronder staat de tekst van de pagina; haal weg wat niet bij het recept hoort en zet het om.');
    showReview(bm.text, ctx);
  }
  const appUrl = location.origin + location.pathname.replace(/index\.html$/, '');
  const bmUrl = bookmarkletUrl(appUrl);
  const bmLink = $('#bm-link');
  bmLink.setAttribute('href', bmUrl);
  bmLink.onclick = e => { e.preventDefault(); setError('Sleep deze knop naar je favorietenbalk; klikken doet hier niets.'); };
  $('#bm-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(bmUrl); $('#bm-copy-status').textContent = 'Gekopieerd.'; }
    catch (e) { $('#bm-copy-status').textContent = 'Kopiëren lukte niet.'; }
  };
  // Geopend via "Open in receptenapp": het recept zit in de link.
  const bmParam = new URLSearchParams(location.hash.split('?')[1] || '').get('bladwijzer');
  if (bmParam) {
    history.replaceState(null, '', '#/importeren/tekst');
    const bm = readBookmarkData(bmParam);
    if (bm) run(() => importBookmark(bm));
  }

  // ---------- Bestanden ----------
  async function importFile(file) {
    const res = await readFile(file, setStatus);
    if (res.images) return importImages(res.images);
    if (res.html) {
      const p = parseHtml(res.html, '');
      if (p.recipe) { delete p.recipe.source; return openDraft(p.recipe); }
      res.text = p.text;
    }
    const ctx = {};
    if (res.source) ctx.source = res.source;
    if (res.image) ctx.photo = await resizeImage(res.image).catch(() => '');
    if (res.scanned) {
      // Gescande PDF zonder tekst: pagina's als foto's herkennen.
      const imgs = await pdfToImages(res.pdf, setStatus);
      return importImages(imgs, ctx);
    }
    if (!res.text || !res.text.trim()) throw new Error('Er staat geen tekst in dit bestand.');
    if (useAi()) return finishWithAi({ text: res.text }, ctx);
    showReview(res.text, ctx);
  }
  $('#file').onchange = e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) run(() => importFile(f));
  };

  // ---------- Controleren ----------
  $('#review-go').onclick = () => run(() => finishFromText(reviewText.value, reviewContext));
  if ($('#review-ai')) $('#review-ai').onclick = () => run(() => finishWithAi({ text: reviewText.value, pageUrl: reviewContext.source || '' }, reviewContext));

  // ---------- Meerdere tegelijk ----------
  const bulk = bulkState();
  function drawBulk() {
    if (!$('#bulk-list')) return;
    $('#bulk-list').innerHTML = renderBulkItems();
    const c = summary();
    const waiting = c.wait;
    $('#bulk-go').disabled = bulk.running || !waiting;
    $('#bulk-go').textContent = bulk.running ? 'Bezig met importeren…' : `Importeer alles${waiting ? ` (${waiting})` : ''}`;
    $('#bulk-stop').hidden = !bulk.running;
    $('#bulk-clear').hidden = bulk.running || !bulk.items.length;
    const done = !bulk.running && bulk.items.length && !waiting;
    const sumEl = $('#bulk-summary');
    sumEl.hidden = !done;
    if (done) {
      const bits = [`${c.recipes} ${c.recipes === 1 ? 'recept' : 'recepten'} geïmporteerd`];
      if (c.checkRecipes) bits.push(`waarvan ${c.checkRecipes} om na te kijken`);
      if (c.skip) bits.push(`${c.skip} overgeslagen omdat ze er al waren`);
      if (c.fail) bits.push(`${c.fail} mislukt`);
      sumEl.innerHTML = `<p><b>Klaar.</b> ${esc(bits.join(', '))}.</p>
        ${c.recipes ? '<p><button class="btn primary" id="bulk-show" type="button">Bekijk de geïmporteerde recepten</button></p>' : ''}
        ${c.fail ? '<p class="muted">Mislukte bestanden kun je los importeren via de andere tabbladen, en dan zelf de tekst controleren.</p>' : ''}`;
      const show = $('#bulk-show');
      if (show) show.onclick = () => { sessionStorage.setItem('listImportFilter', 'new'); location.hash = '#/'; };
    }
  }
  bulk.onChange = drawBulk;
  drawBulk();
  const addBulkFiles = files => { addItems([...files].map(file => ({ file }))); showTab('meerdere'); };
  $('#bulk-files').onchange = e => { addBulkFiles(e.target.files); e.target.value = ''; };
  $('#bulk-add-links').onclick = () => {
    const urls = $('#bulk-links').value.split(/\s+/).map(u => u.trim()).filter(u => /^(https?:\/\/|www\.)\S+\.\S+/i.test(u));
    if (!urls.length) { setError('Plak eerst één of meer links, elk op een eigen regel.'); return; }
    setError('');
    addItems(urls.map(url => ({ url })));
    $('#bulk-links').value = '';
  };
  $('#bulk-list').onclick = e => { const k = e.target.closest('[data-bulk-rm]')?.dataset.bulkRm; if (k) removeItem(k); };
  $('#bulk-clear').onclick = () => { bulk.items = []; drawBulk(); };
  $('#bulk-stop').onclick = () => { stopBulk(); $('#bulk-stop').textContent = 'Stopt na dit recept…'; };
  $('#bulk-go').onclick = async () => {
    const links = $('#bulk-links').value.trim();
    if (links) $('#bulk-add-links').click();
    setError('');
    $('#bulk-stop').textContent = 'Stoppen na dit recept';
    await runBulk({ useAi: useAi(), skipDuplicates: $('#bulk-skip').checked, handwritten: $('#bulk-hand').checked });
  };

  // ---------- Slepen en plakken van afbeeldingen/bestanden ----------
  const page = app.querySelector('.import');
  page.addEventListener('dragover', e => { e.preventDefault(); page.classList.add('drop'); });
  page.addEventListener('dragleave', () => page.classList.remove('drop'));
  page.addEventListener('drop', e => {
    e.preventDefault();
    page.classList.remove('drop');
    const files = [...(e.dataTransfer?.files || [])];
    if (!files.length) {
      const url = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
      if (/^https?:\/\//.test(url)) { showTab('link'); $('#url').value = url.trim(); run(() => importUrl(url)); }
      return;
    }
    if (tab === 'meerdere' || files.length > 1 && !files.every(f => fileKind(f) === 'image')) { addBulkFiles(files); return; }
    if (files.every(f => fileKind(f) === 'image')) addPhotos(files);
    else run(() => importFile(files[0]));
  });
  page.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])].filter(f => fileKind(f) === 'image');
    if (files.length) { e.preventDefault(); addPhotos(files); }
  });

  // Gedeelde link (vanuit een andere app) direct ophalen.
  if (shared?.url) run(() => importUrl(shared.url));
}

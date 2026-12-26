// Scherm "Recept importeren": link, foto/scan, tekst plakken of bestand.
// Het resultaat gaat als concept naar het gewone receptformulier, zodat je alles kunt controleren voor je opslaat.

import { esc, resizeImage, ensureDecodable } from './util.js';
import { parseHtml, parseRecipeText, normalizeImported, recipeFromSchema } from './parse.js';
import { fetchPage, fetchImageAsPhoto, ocrUpright, readFile, fileKind, pdfToImages, imageToBase64, getSettings, suggestPhotoCrop, lastTextBoxes, uprightImages, ocrHandwriting } from './importers.js';
import { getAllRecipes } from './db.js';
import { ownRecipeWords } from './handwriting.js';
import { aiAvailable, aiExtract } from './ai.js';
import { confirmDialog } from './dialog.js';
import { editImage } from './imageedit.js';
import { PICTURE_ICON } from './icons.js';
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

// Waar het recept vandaan komt. Zonder keuze (#/importeren) staat de lijst in beeld, daarna heeft elke bron zijn eigen scherm.
const SOURCES = {
  link: 'Van een website',
  foto: 'Van een foto',
  bestand: 'Uit een bestand',
  tekst: 'Uit een mail of notitie',
  meerdere: 'Meerdere recepten tegelijk',
};

const choiceRow = (icon, title, sub, attrs) => `<a class="choice" ${attrs}><span class="choice-icon" aria-hidden="true">${icon}</span><span><strong>${title}</strong><small>${sub}</small></span><span class="choice-go" aria-hidden="true">›</span></a>`;

export function renderImport(app, header, initialTab) {
  const shared = (() => {
    try { return JSON.parse(sessionStorage.getItem('shareIn')) || null; } catch (e) { return null; }
  })();
  sessionStorage.removeItem('shareIn');
  // Geopend via "Open in receptenapp" (bladwijzer): het recept zit in de link. Lezen voordat het adres verandert.
  const bmParam = new URLSearchParams(location.hash.split('?')[1] || '').get('bladwijzer');
  let tab = SOURCES[initialTab] ? initialTab : shared ? (shared.url ? 'link' : 'tekst') : bmParam ? 'tekst' : null;
  const ai = aiAvailable();
  let photos = []; // { orig, file }: de gekozen foto en de bijgesneden versie voor tekstherkenning
  let busy = false;

  app.innerHTML = `
    ${header('Recept toevoegen', { back: '#/' })}
    <div class="page import">
      <div class="error" id="error" role="alert" hidden></div>
      <div id="rescue" hidden>
        ${choiceRow('📋', 'Kopieer de tekst', 'Kopieer het recept op de site en plak het hier', 'href="#/importeren/tekst"')}
        ${choiceRow(PICTURE_ICON, "Gebruik schermfoto's", 'De app leest de tekst van de foto', 'href="#/importeren/foto"')}
        ${choiceRow('⭐', 'Gebruik de bladwijzer', 'Eenmalig instellen, handig als je vaak recepten van deze site haalt', 'href="#" id="rescue-bookmark"')}
        <p class="center"><a class="btn link" id="rescue-open" target="_blank" rel="noopener">Open de pagina</a> <button class="btn link" id="rescue-retry" type="button">Andere link proberen</button></p>
      </div>

      <section id="choices">
        <h2>Waar staat je recept?</h2>
        ${choiceRow('🌐', 'Op een website', 'Plak de link', 'href="#/importeren/link"')}
        ${choiceRow('📷', 'In een kookboek of op papier', 'Maak een foto of kies er een', 'href="#/importeren/foto"')}
        ${choiceRow('📄', 'In een bestand', 'Word, Pages of PDF', 'href="#/importeren/bestand"')}
        ${choiceRow('📋', 'In een mail of notitie', 'Plak de tekst', 'href="#/importeren/tekst"')}
        ${choiceRow('✏️', 'In mijn hoofd', 'Typ het zelf in', 'href="#/nieuw"')}
        <p class="center"><a class="btn link" href="#/importeren/meerdere">${bulkState().running ? 'Bezig met importeren, bekijk de voortgang' : 'Meerdere recepten tegelijk importeren'}</a></p>
      </section>

      <section class="tab-panel" data-panel="link">
        <h2>Plak de link van het recept</h2>
        <p>Open het recept in je browser, kopieer het adres en kom hier terug.</p>
        <p><button class="btn primary big wide" id="paste-url" type="button">Plak de gekopieerde link</button></p>
        <p class="muted center">of typ het adres</p>
        <form id="link-form" class="inline-form" novalidate>
          <input type="url" id="url" placeholder="https://…" aria-label="Adres van het recept" inputmode="url" autocomplete="off" value="${esc(shared?.url || '')}">
          <button class="btn" type="submit">Ophalen</button>
        </form>
        <details class="bookmark-help" id="bookmark-help">
          <summary>Hulp voor sites die niet lukken, zoals Albert Heijn</summary>
          <p>Sommige sites (zoals ah.nl) laten de app hun pagina niet ophalen. Met de bladwijzer <strong>Naar receptenapp</strong> neem je het recept over vanuit je eigen browser: hij leest het recept uit de pagina die je open hebt en kopieert het.</p>
          <h4>Zo gebruik je hem</h4>
          <ol>
            <li>Open het recept op de website, bijvoorbeeld op ah.nl.</li>
            <li>Kies de bladwijzer <strong>Naar receptenapp</strong>. Er verschijnt een melding rechtsboven.</li>
            <li>Op de Mac: klik op <strong>Open in receptenapp</strong>, dan staat het recept direct klaar.<br>
                Op de iPad (of als de app op je beginscherm staat): open de app, ga naar <strong>Importeer een recept, Op een website</strong> en tik op <strong>Plak de gekopieerde link</strong>.</li>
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
        <input type="file" accept="image/*" capture="environment" id="camera" hidden>
        <input type="file" accept="image/*" multiple id="pick" hidden>
        <div data-photo-step="kies">
          <h2><small>Stap 1</small> Maak of kies een foto</h2>
          <p>Zorg voor goed licht en houd je toestel recht boven het recept. Hierna snijd je de foto bij.</p>
          <label class="btn primary big wide" for="camera">📷 Foto maken</label>
          <label class="btn big wide" for="pick">${PICTURE_ICON} Kies foto's of schermfoto's</label>
        </div>
        <div data-photo-step="compleet" hidden>
          <h2><small>Stap 3</small> Staat het hele recept erop?</h2>
          <p>Gaat het recept verder op een andere pagina, voeg die dan toe. Tik op een foto om hem opnieuw bij te snijden.</p>
          <div class="thumbs" id="thumbs"></div>
          <button class="btn primary big wide" id="photos-ok" type="button">Oké, dit is het hele recept</button>
          <p class="center">Nog een pagina: <label class="btn link" for="camera">Foto maken</label> <label class="btn link" for="pick">Foto kiezen</label></p>
        </div>
        <div data-photo-step="soort" hidden>
          <h2><small>Stap 4</small> Wat voor tekst is het?</h2>
          <p>Tik op wat het beste past. Daarna leest de app de tekst.</p>
          ${choiceRow('📖', 'Gedrukte tekst', 'Uit een boek, tijdschrift of schermfoto', 'href="#" data-kind="auto"')}
          ${choiceRow('📰', "Twee pagina's naast elkaar", 'Een opengeslagen boek op één foto', 'href="#" data-kind="double"')}
          ${choiceRow('✍️', 'Handgeschreven', 'De eerste keer laadt de app ongeveer 40 MB', 'href="#" data-kind="hand"')}
          <p class="center"><button class="btn link" data-kind="single" type="button">Staat de tekst straks door elkaar? Lees hem als één pagina</button></p>
        </div>
      </section>

      <section class="tab-panel" data-panel="tekst">
        <h2>Plak de tekst van het recept</h2>
        <p>Kopieer het hele recept, dus de titel, de ingrediënten en de bereiding.</p>
        <p><button class="btn big wide" id="paste-text" type="button">Plak de gekopieerde tekst</button></p>
        <textarea id="paste" rows="12" aria-label="Tekst van het recept" placeholder="Titel&#10;&#10;Ingrediënten&#10;200 g bloem&#10;…&#10;&#10;Bereiding&#10;1. …">${esc(shared?.text || '')}</textarea>
        <p class="actions">
          <button class="btn primary big wide" id="text-go" type="button">Omzetten naar recept</button>
        </p>
      </section>

      <section class="tab-panel" data-panel="bestand">
        <h2>Kies het bestand met het recept</h2>
        <label class="btn primary big wide">📄 Bestand kiezen<input type="file" id="file" hidden
          accept=".docx,.odt,.pages,.pdf,.txt,.md,.rtf,.html,.htm,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.oasis.opendocument.text,application/vnd.apple.pages,application/x-iwork-pages-sffpages,text/plain,text/html,image/*"></label>
        <p class="muted">Werkt met Word (.docx), OpenOffice en LibreOffice (.odt), Apple Pages (.pages), PDF (ook gescand), tekst (.txt, .rtf, .md), webpagina's (.html) en afbeeldingen. Op een computer kun je het bestand ook hierheen slepen.</p>
      </section>

      <section class="tab-panel" data-panel="meerdere">
        <p>Importeer een hele stapel recepten in één keer: bestanden, foto's en links door elkaar. De recepten worden direct opgeslagen, zonder dat je ze eerst één voor één hoeft te controleren. In het overzicht krijgen ze de markering <b>Nieuw</b>, of <b>Nakijken</b> als de app twijfelt (bijvoorbeeld geen ingrediënten gevonden of een slecht leesbare foto).</p>
        <p><label class="btn primary big wide">📚 Bestanden en foto's kiezen<input type="file" id="bulk-files" multiple hidden
          accept=".docx,.odt,.pages,.pdf,.txt,.md,.rtf,.html,.htm,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.oasis.opendocument.text,application/vnd.apple.pages,text/plain,text/html,image/*"></label></p>
        <label class="full">Links <small>(één per regel)</small><textarea id="bulk-links" rows="4" placeholder="https://www.24kitchen.nl/recepten/...&#10;https://www.leukerecepten.nl/recepten/..."></textarea></label>
        <p class="actions"><button class="btn" id="bulk-add-links" type="button">Links toevoegen</button></p>
        <p class="muted">Eén foto is één recept; staat een recept op twee foto's, kies dan "In een kookboek of op papier". Een document met meerdere recepten wordt automatisch opgesplitst.</p>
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
        : `<span class="muted">Leest de app je foto's niet goed? Met een eigen Claude-sleutel gaat het veel beter. <a href="#/instellingen">Instellen</a></span>`}
      </div>

      <div class="status" id="status" hidden role="status"><span class="spinner" aria-hidden="true"></span><span id="status-text"></span></div>

      <section class="review" id="review" hidden>
        <div data-review-step="tekst">
          <h2><small id="review-num"></small> Klopt de tekst?</h2>
          <p>Verbeter fouten en haal weg wat niet bij het recept hoort. Zet "Ingrediënten" en "Bereiding" elk op een eigen regel, dan weet de app wat waar hoort.</p>
          <div class="unsure" id="unsure" hidden></div>
          <div class="review-photos" id="review-photos" hidden></div>
          <textarea id="review-text" rows="14" aria-label="Gevonden tekst"></textarea>
          <button class="btn primary big wide" id="review-ok" type="button">Oké, tekst klopt</button>
          ${ai ? '<button class="btn wide" id="review-ai" type="button">Met Claude omzetten</button>' : ''}
        </div>
        <div data-review-step="gerecht" hidden>
          <h2><small id="dish-num"></small> Kies een foto van het gerecht</h2>
          <p id="photo-pick-text"></p>
          <div class="photo-pick-prev" id="photo-pick-prev"></div>
          <button class="btn primary big wide" id="dish-ok" type="button">Oké, deze foto gebruiken</button>
          <button class="btn big wide" id="photo-cut" type="button"></button>
          <button class="btn link wide" id="dish-none" type="button">Verder zonder foto</button>
        </div>
      </section>
    </div>`;

  const $ = s => app.querySelector(s);
  const statusEl = $('#status');
  const errorEl = $('#error');
  const reviewEl = $('#review');
  const reviewText = $('#review-text');
  let cutSource = null; // { file, crop }: foto waaruit je de foto van het gerecht kunt snijden
  let reviewContext = {}; // extra info bij de te controleren tekst (bron, foto)

  // De keuzelijst (tab = null), het scherm van één bron, of het controleren van wat gevonden is.
  // Elk scherm heeft één vraag; pas na een oké komt het volgende.
  let photoStep = 'kies';  // binnen de bron foto: kies, (bijsnijden in de fotobewerker), compleet, soort
  let reviewStep = null;   // null, 'tekst' of 'gerecht'
  const backLink = app.querySelector('.topbar a');
  function show(review = null) {
    reviewStep = review;
    app.querySelector('.topbar h1').textContent = tab ? SOURCES[tab] : 'Recept toevoegen';
    backLink.setAttribute('href', tab ? '#/importeren' : '#/');
    $('#rescue').hidden = true;
    $('#choices').hidden = !!tab || !!review;
    // Bij foto's komt deze keuze pas als de foto's klaar zijn; zonder sleutel is de tip alleen daar nuttig.
    $('#ai-row').hidden = !!review || !tab || (tab === 'foto' ? photoStep !== 'compleet' : !ai);
    app.querySelectorAll('.tab-panel').forEach(p => { p.hidden = !!review || p.dataset.panel !== tab; });
    app.querySelectorAll('[data-photo-step]').forEach(p => { p.hidden = p.dataset.photoStep !== photoStep; });
    reviewEl.hidden = !review;
    app.querySelectorAll('[data-review-step]').forEach(p => { p.hidden = p.dataset.reviewStep !== review; });
    $('#review-num').textContent = tab === 'foto' ? 'Stap 5' : '';
    $('#dish-num').textContent = tab === 'foto' ? 'Stap 6' : '';
  }
  function goTo(review, step = photoStep) { photoStep = step; setError(''); show(review); window.scrollTo(0, 0); }
  // Terug gaat steeds één stap terug, en pas vanaf de eerste stap naar de keuzelijst.
  backLink.onclick = async e => {
    if (!reviewStep && !(tab === 'foto' && photoStep !== 'kies')) return;
    e.preventDefault();
    if (busy) return;
    if (reviewStep === 'gerecht') goTo('tekst');
    else if (reviewStep) goTo(null);
    else if (photoStep === 'soort') goTo(null, 'compleet');
    else if (await confirmDialog("Opnieuw beginnen met andere foto's?", { ok: 'Opnieuw beginnen', cancel: 'Hier blijven' })) { photos = []; goTo(null, 'kies'); }
  };

  function showTab(id) {
    tab = id;
    if (id) history.replaceState(null, '', `#/importeren/${id}`); // zodat Terug naar de keuzelijst gaat
    show();
  }
  showTab(tab);

  // Een link lukt niet: laat zien wat dan wel werkt, in plaats van alleen een foutmelding.
  function showRescue(url, blocked, details) {
    setError(blocked ? 'Deze site laat zich niet uitlezen. Dat ligt niet aan jou. Zo lukt het wel:'
      : 'Het recept kon niet van deze pagina worden gehaald. Klopt de link? Dan lukt het zo:', details);
    app.querySelector('[data-panel="link"]').hidden = true;
    $('#ai-row').hidden = true;
    $('#rescue').hidden = false;
    $('#rescue-open').setAttribute('href', url);
    window.scrollTo(0, 0);
  }
  $('#rescue-retry').onclick = () => { setError(''); show(); $('#url').value = ''; $('#url').focus(); };
  $('#rescue-bookmark').onclick = e => {
    e.preventDefault();
    setError('');
    show();
    $('#bookmark-help').open = true;
    $('#bookmark-help').scrollIntoView();
  };

  const useAi = () => {
    const box = $('#use-ai');
    return !!(box && box.checked);
  };
  if ($('#use-ai')) $('#use-ai').onchange = e => { localStorage.setItem('useAi', e.target.checked ? '1' : '0'); };

  function setStatus(msg) {
    const appears = msg && statusEl.hidden;
    statusEl.hidden = !msg;
    $('#status-text').textContent = msg || '';
    if (appears) statusEl.scrollIntoView({ block: 'nearest' });
  }
  function setError(msg, details) {
    errorEl.hidden = !msg;
    errorEl.innerHTML = msg ? `<p>${esc(msg)}</p>${details && details.length ? `<details><summary>Details</summary><ul>${details.map(d => `<li>${esc(d)}</li>`).join('')}</ul></details>` : ''}` : '';
    if (msg) errorEl.scrollIntoView({ block: 'nearest' }); // staat bovenaan, dus zorgen dat je hem ziet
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
      if (e.rescueUrl) showRescue(e.rescueUrl, e.blocked, e.details);
      else setError(e.message || String(e), e.details);
    } finally {
      busy = false;
      app.querySelector('.import')?.classList.remove('busy');
      setStatus('');
    }
  }

  function showReview(text, ctx = {}) {
    reviewContext = ctx;
    reviewText.value = text;
    cutSource = null; // alleen bij foto's volgt nog de vraag om een foto van het gerecht
    $('#unsure').hidden = true;
    $('#review-photos').hidden = true;
    show('tekst');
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
    showTab('link');
    $('#url').value = parsed.href;
    if (!navigator.onLine) throw new Error('Je hebt geen internetverbinding. Probeer het opnieuw als je weer online bent.');
    const html = await fetchPage(parsed.href, setStatus).catch(e => { e.rescueUrl = parsed.href; throw e; });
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
    if (!res.text) throw Object.assign(new Error('Op deze pagina is geen recept gevonden.'), { rescueUrl: parsed.href });
    setError('Deze website geeft het recept niet in een standaardvorm door. Hieronder staat de tekst van de pagina; haal weg wat niet bij het recept hoort en zet het om.');
    showReview(res.text, ctx);
  }

  $('#link-form').onsubmit = e => {
    e.preventDefault();
    if (!$('#url').value.trim()) { setError('Plak of typ eerst het adres van het recept.'); $('#url').focus(); return; }
    run(() => importUrl($('#url').value));
  };
  $('#paste-url').onclick = async () => {
    setError('');
    let t = '';
    try { t = await navigator.clipboard.readText(); }
    catch (e) { setError('Plakken lukt niet automatisch. Houd je vinger in het veld en kies "Plak".'); $('#url').focus(); return; }
    const bm = readBookmarkData(t);
    if (bm) { run(() => importBookmark(bm)); return; }
    const m = t.match(/https?:\/\/\S+/);
    if (!m) { setError('Er staat geen link op je klembord. Kopieer eerst het adres van het recept in je browser.'); return; }
    $('#url').value = m[0];
    run(() => importUrl(m[0]));
  };

  // ---------- Foto's ----------
  const thumbs = $('#thumbs');
  function drawThumbs() {
    thumbs.innerHTML = photos.map((p, i) => `<figure><button type="button" class="thumb-edit" data-edit="${i}" aria-label="Foto ${i + 1} opnieuw bijsnijden"><img src="${URL.createObjectURL(p.file)}" alt=""><span>✎ Bijsnijden</span></button><button type="button" class="icon-btn" data-rm="${i}" aria-label="Foto ${i + 1} verwijderen">✕</button></figure>`).join('');
  }
  const cropPhoto = (file, title) => editImage(file, {
    title: `Stap 2: ${title}`,
    hint: 'Sleep de hoeken tot alleen het recept in het kader staat. Staat de foto scheef of op zijn kant, draai hem dan recht.',
    cancel: 'Terug',
  });
  thumbs.onclick = async e => {
    const i = e.target.closest('[data-rm]')?.dataset.rm;
    if (i !== undefined) {
      photos.splice(Number(i), 1);
      drawThumbs();
      if (!photos.length) goTo(null, 'kies');
      return;
    }
    const p = photos[e.target.closest('[data-edit]')?.dataset.edit];
    if (!p) return;
    const file = await cropPhoto(p.orig, 'foto bijsnijden');
    if (file) { p.file = file; drawThumbs(); }
  };
  // Elke foto eerst bijsnijden; pas na oké komt de volgende foto of de volgende stap.
  async function addPhotos(files) {
    let imgs = [...files].filter(f => fileKind(f) === 'image');
    if (!imgs.length || busy) return;
    if (tab !== 'foto') { photoStep = 'kies'; showTab('foto'); }
    setError('');
    // iPhone-foto's (HEIC) omzetten voor browsers die ze niet zelf kunnen tonen.
    if (imgs.some(f => /hei[cf]/i.test(f.type || f.name || ''))) setStatus('Foto omzetten…');
    try { imgs = await Promise.all(imgs.map(f => ensureDecodable(f))); }
    catch (e) { console.warn(e); setError('Deze foto kan niet worden geopend. Probeer hem als JPEG te bewaren.'); return; }
    finally { setStatus(''); }
    for (let i = 0; i < imgs.length; i++) {
      const file = await cropPhoto(imgs[i], imgs.length > 1 ? `foto ${i + 1} van ${imgs.length} bijsnijden` : 'foto bijsnijden');
      if (!page.isConnected) return;
      if (!file) break; // Terug: deze en de volgende foto's niet toevoegen
      photos.push({ orig: imgs[i], file });
    }
    if (photos.length) { drawThumbs(); goTo(null, 'compleet'); }
  }
  $('#camera').onchange = $('#pick').onchange = e => { const files = [...e.target.files]; e.target.value = ''; addPhotos(files); };
  let photoKind = 'auto';
  const readPhotos = () => run(() => importImages(photos.map(p => p.file)));
  $('#photos-ok').onclick = () => { if (useAi()) readPhotos(); else goTo(null, 'soort'); };
  app.querySelectorAll('[data-kind]').forEach(b => { b.onclick = e => { e.preventDefault(); photoKind = b.dataset.kind; readPhotos(); }; });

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
    cutSource = { file: files[0], crop: null };
    showPickedPhoto();
  }

  async function importImages(files, ctx = {}) {
    if (useAi()) {
      setStatus('Foto\'s voorbereiden…');
      const images = [];
      for (const f of files.slice(0, 8)) images.push(await imageToBase64(f));
      return finishWithAi({ images }, ctx);
    }
    const kind = tab === 'foto' ? photoKind : 'auto';
    if (kind === 'hand') return importHandwriting(files, ctx);
    const res = await ocrUpright(files, setStatus, { layout: kind });
    const text = res.text;
    files = res.files;
    if (!text.trim()) throw new Error('Er is geen tekst gevonden op de foto. Probeer een scherpere foto, recht van boven en met goed licht.');
    showReview(text, ctx);
    await offerPhotoCut(files, ctx);
  }

  // ---------- Receptfoto uit de pagina ----------
  function showPickedPhoto() {
    const { photo } = reviewContext;
    $('#photo-pick-prev').innerHTML = photo ? `<img src="${photo}" alt="Foto van het gerecht">` : '';
    $('#photo-pick-prev').hidden = $('#dish-ok').hidden = !photo;
    $('#photo-pick-text').textContent = photo ? 'Deze foto komt boven het recept te staan. Klopt de uitsnede?'
      : 'Staat er een foto van het gerecht op de pagina? Dan kun je die uitsnijden voor boven het recept.';
    $('#photo-cut').textContent = photo ? 'Uitsnede aanpassen' : 'Foto uitsnijden uit de pagina';
    $('#photo-cut').classList.toggle('primary', !photo);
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
    cutSource = { file: files[0], crop: null };
    showPickedPhoto();
    if (ctx.photo) return;
    // Voorstel: het grootste stuk zonder tekst dat wel beeld bevat.
    for (let i = 0; i < files.length; i++) {
      const crop = await suggestPhotoCrop(files[i], lastTextBoxes[i] || []).catch(() => null);
      if (crop) {
        cutSource = { file: files[i], crop };
        ctx.photo = await cropToDataUrl(files[i], crop);
        break;
      }
    }
    showPickedPhoto();
  }
  $('#photo-cut').onclick = async () => {
    if (!cutSource) return;
    const ctx = reviewContext;
    const file = cutSource.file;
    const edited = await editImage(file, {
      title: 'Foto van het gerecht',
      crop: file === cutSource.file ? cutSource.crop : null,
      hint: 'Sleep de hoeken rond de foto van het gerecht.',
    });
    if (!edited) return;
    ctx.photo = await resizeImage(edited);
    cutSource = { file, crop: null };
    showPickedPhoto();
  };
  const finishReview = () => run(() => finishFromText(reviewText.value, reviewContext));
  $('#review-ok').onclick = () => {
    if (!reviewText.value.trim()) { setError('Er staat geen tekst om om te zetten.'); return; }
    if (cutSource) goTo('gerecht'); else finishReview();
  };
  $('#dish-ok').onclick = finishReview;
  $('#dish-none').onclick = () => { reviewContext.photo = ''; showPickedPhoto(); finishReview(); };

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
  if (bmParam) {
    const bm = readBookmarkData(bmParam);
    if (bm) run(() => importBookmark(bm));
  }

  // ---------- Bestanden ----------
  async function importFile(file) {
    showTab('bestand');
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
        ${c.fail ? '<p class="muted">Mislukte bestanden kun je los importeren via Importeer een recept, en dan zelf de tekst controleren.</p>' : ''}`;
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
      if (/^https?:\/\//.test(url)) { run(() => importUrl(url)); }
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

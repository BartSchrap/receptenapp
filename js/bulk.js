// Meerdere recepten tegelijk importeren: bestanden, foto's en links in één keer.
// Recepten worden direct opgeslagen. Wat twijfelachtig is, krijgt de markering "Nakijken"
// in het overzicht; de rest de markering "Nieuw", zodat je ze later nog kunt nalopen.

import * as db from './db.js';
import { esc, resizeImage, ensureDecodable } from './util.js';
import { parseHtml, parseRecipeText, normalizeImported, splitRecipeTexts } from './parse.js';
import { fetchPage, fetchImageAsPhoto, ocrUpright, readFile, fileKind, pdfToImages, imageToBase64, getSettings, suggestPhotoCrop, lastTextBoxes, uprightImages, ocrHandwriting } from './importers.js';
import { ownRecipeWords } from './handwriting.js';
import { aiExtract } from './ai.js';
import { SKIP_ICON } from './icons.js';

// De lopende klus blijft bestaan als je even naar een ander scherm gaat.
const job = { items: [], running: false, stop: false, batch: '', onChange: null };

const STATUS = {
  wait: ['○', 'Wacht'],
  busy: ['…', 'Bezig'],
  ok: ['✓', 'Geïmporteerd'],
  check: ['⚠', 'Geïmporteerd, nakijken'],
  skip: [SKIP_ICON, 'Overgeslagen'],
  fail: ['✕', 'Mislukt'],
};

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Redenen om een recept na te kijken.
export function reviewReasons(r, { fromPhoto = false, text = '' } = {}) {
  const out = [];
  const ing = (r.ingredients || []).filter(l => !/:\s*$/.test(l));
  const steps = (r.steps || []).filter(l => !/:\s*$/.test(l));
  if (!r.title || r._fallbackTitle) out.push('titel niet gevonden');
  if (!ing.length) out.push('geen ingrediënten gevonden');
  else if (ing.length < 3) out.push('maar ' + ing.length + ' ingrediënt' + (ing.length === 1 ? '' : 'en') + ' gevonden');
  if (!steps.length) out.push('geen bereiding gevonden');
  if (r._unsure) out.push('ingrediënten en bereiding niet goed te scheiden');
  if (/stond nog een recept/.test(r.notes || '')) out.push('er stond nog een recept bij');
  if (fromPhoto && text) {
    // Veel woorden met vreemde tekens wijst op leesfouten in de foto.
    const words = text.split(/\s+/).filter(w => w.length > 1);
    const odd = words.filter(w => !/^[\p{L}\d½¼¾⅓⅔⅛'’"“”().,:;!?%°/–—+-]+$/u.test(w) || /\d[a-z]{3,}\d|[a-z]\d[a-z]/i.test(w)).length;
    // Losse letters ("m et h ertenstoof") ontstaan als de herkenning woorden uit elkaar trekt.
    const single = text.split(/\s+/).filter(w => /^[a-zà-ÿ]$/i.test(w) && !/^[ae]$/i.test(w)).length;
    const titleBroken = /(^|\s)[a-zà-ÿ](\s|$)/i.test(r.title || '');
    if (titleBroken || (words.length > 20 && (odd / words.length > 0.06 || single / words.length > 0.03))) out.push('foto slecht leesbaar, let op leesfouten');
  }
  return out;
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

// Tekst naar één of meer recepten.
function recipesFromText(text, ctx) {
  const headers = getSettings().headers;
  const parts = splitRecipeTexts(text, { headers });
  return parts.map(part => {
    const r = parseRecipeText(part, { fallbackTitle: parts.length === 1 ? (ctx.title || '') : '', headers });
    if (!r.title && ctx.title && parts.length === 1) { r.title = ctx.title; r._fallbackTitle = true; }
    if (parts.length === 1 && ctx.title && r.title === ctx.title && ctx.titleIsFileName && !part.includes(ctx.title)) r._fallbackTitle = true;
    if (ctx.source && !r.source) r.source = ctx.source;
    if (ctx.photo && parts.length === 1) r.photo = ctx.photo;
    return { r, text: part };
  });
}

async function fromImages(files, ctx, useAi, onStatus, hand = false) {
  if (useAi) {
    const images = [];
    for (const f of files.slice(0, 8)) images.push(await imageToBase64(f));
    const r = await aiExtract({ images }, onStatus);
    return [{ r: { ...r, photo: ctx.photo || r.photo || '' }, fromPhoto: true }];
  }
  if (hand) {
    const { text } = await ocrHandwriting(await uprightImages(files, onStatus), onStatus, { ownWords: ownRecipeWords(await db.getAllRecipes()) });
    if (!text.trim()) throw new Error('geen tekst gevonden op de foto');
    // Eén kaartje is één recept: niet splitsen.
    const r = parseRecipeText(text, { fallbackTitle: ctx.title || '', headers: getSettings().headers });
    return [{ r: { ...r, photo: ctx.photo || '' }, text, fromPhoto: true, hand: true }];
  }
  const res = await ocrUpright(files, onStatus, { layout: 'auto' });
  const text = res.text;
  files = res.files;
  if (!text.trim()) throw new Error('geen tekst gevonden op de foto');
  const out = recipesFromText(text, ctx).map(x => ({ ...x, fromPhoto: true }));
  // Receptfoto uit de pagina halen, alleen als er één recept op stond.
  if (out.length === 1 && !out[0].r.photo) {
    for (let i = 0; i < files.length; i++) {
      const crop = await suggestPhotoCrop(files[i], lastTextBoxes[i] || []).catch(() => null);
      if (crop) { out[0].r.photo = await cropToDataUrl(files[i], crop).catch(() => ''); break; }
    }
  }
  return out;
}

async function fromFile(file, useAi, onStatus, hand = false) {
  const kind = fileKind(file);
  const base = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const ctx = { title: base, titleIsFileName: true };
  if (kind === 'image') return fromImages([await ensureDecodable(file)], ctx, useAi, onStatus, hand);
  const res = await readFile(file, onStatus);
  if (res.images) return fromImages(res.images, ctx, useAi, onStatus);
  if (res.html) {
    const p = parseHtml(res.html, '');
    if (p.recipe) { delete p.recipe.source; return [{ r: p.recipe }]; }
    res.text = p.text;
  }
  if (res.source) ctx.source = res.source;
  if (res.image) ctx.photo = await resizeImage(res.image).catch(() => '');
  if (res.scanned) return fromImages(await pdfToImages(res.pdf, onStatus), ctx, useAi, onStatus);
  if (!res.text || !res.text.trim()) throw new Error('er staat geen tekst in dit bestand');
  if (useAi) {
    const r = await aiExtract({ text: res.text }, onStatus);
    return [{ r: { ...r, source: r.source || ctx.source || '', photo: ctx.photo || '' } }];
  }
  return recipesFromText(res.text, ctx);
}

async function fromUrl(url, useAi, onStatus) {
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const parsed = new URL(url);
  const html = await fetchPage(parsed.href, onStatus);
  const res = parseHtml(html, parsed.href);
  if (res.recipe) {
    const r = res.recipe;
    if (r._imageUrl) r.photo = await fetchImageAsPhoto(r._imageUrl).catch(() => '');
    return [{ r }];
  }
  if (!res.text) throw new Error('geen recept gevonden op deze pagina');
  const photo = res.imageUrl ? await fetchImageAsPhoto(res.imageUrl).catch(() => '') : '';
  const ctx = { source: parsed.href, photo, title: res.title };
  if (useAi) {
    const r = await aiExtract({ text: res.text, pageUrl: parsed.href }, onStatus);
    return [{ r: { ...r, source: r.source || parsed.href, photo: photo || r.photo || '' } }];
  }
  // Een webpagina bevat één recept: niet splitsen.
  const r = parseRecipeText(res.text, { fallbackTitle: res.title || '', headers: getSettings().headers });
  if (!r.source) r.source = parsed.href;
  if (photo) r.photo = photo;
  return [{ r, text: res.text }];
}

export function bulkState() { return job; }

export function addItems(list) {
  if (job.running) return;
  // Een vorige, afgeronde klus opruimen.
  if (job.items.length && job.items.every(i => i.status !== 'wait')) job.items = [];
  for (const it of list) {
    const key = it.url ? 'u:' + it.url : 'f:' + it.file.name + ':' + it.file.size;
    if (job.items.some(x => x.key === key)) continue;
    job.items.push({ ...it, key, name: it.url || it.file.name, status: 'wait', note: '', ids: [] });
  }
  job.onChange && job.onChange();
}

export function removeItem(key) {
  if (job.running) return;
  job.items = job.items.filter(i => i.key !== key);
  job.onChange && job.onChange();
}

export function stopBulk() { job.stop = true; }

export async function runBulk({ useAi = false, skipDuplicates = true, handwritten = false } = {}) {
  if (job.running) return;
  job.running = true;
  job.stop = false;
  job.batch = new Date().toISOString();
  const changed = () => job.onChange && job.onChange();
  const existing = await db.getAllRecipes();
  const titles = new Set(existing.map(r => norm(r.title)).filter(Boolean));
  const sources = new Set(existing.map(r => /^https?:/i.test(r.source || '') ? r.source.replace(/[#?].*$/, '').replace(/\/$/, '') : '').filter(Boolean));
  try {
    for (const it of job.items) {
      if (job.stop) break;
      if (it.status !== 'wait') continue;
      it.status = 'busy'; it.note = ''; changed();
      const onStatus = msg => { it.note = msg; changed(); };
      try {
        if (it.url && skipDuplicates && sources.has(it.url.replace(/[#?].*$/, '').replace(/\/$/, ''))) {
          it.status = 'skip'; it.note = 'deze link staat al in je recepten'; changed(); continue;
        }
        const found = it.url ? await fromUrl(it.url, useAi, onStatus) : await fromFile(it.file, useAi, onStatus, handwritten);
        const saved = [], skipped = [], reasonsAll = [];
        for (const { r: raw, fromPhoto, text, hand } of found) {
          const r = normalizeImported(raw);
          if (!r.title && !r.ingredients.length && !r.steps.length) continue;
          if (skipDuplicates && r.title && titles.has(norm(r.title))) { skipped.push(r.title); continue; }
          const reasons = reviewReasons({ ...raw, ...r }, { fromPhoto, text });
          if (hand) reasons.push('handgeschreven, vergelijk met het kaartje');
          if (!r.title) r.title = it.file ? it.file.name.replace(/\.[^.]+$/, '') : 'Geïmporteerd recept';
          delete r._imageUrl; delete r._unsure; delete r._fallbackTitle;
          r.importInfo = { batch: job.batch, at: new Date().toISOString(), from: it.name, check: reasons };
          const rec = await db.saveRecipe(r);
          titles.add(norm(r.title));
          saved.push(rec);
          reasonsAll.push(...reasons);
        }
        it.ids = saved.map(s => s.id);
        it.checks = saved.filter(s => s.importInfo.check.length).length;
        if (!saved.length && skipped.length) { it.status = 'skip'; it.note = `staat al in je recepten: ${skipped.join(', ')}`; }
        else if (!saved.length) { it.status = 'fail'; it.note = 'geen recept gevonden'; }
        else {
          it.status = reasonsAll.length ? 'check' : 'ok';
          const parts = [saved.length > 1 ? `${saved.length} recepten` : saved[0].title];
          if (skipped.length) parts.push(`${skipped.length} al aanwezig`);
          if (reasonsAll.length) parts.push([...new Set(reasonsAll)].join(', '));
          it.note = parts.join(' · ');
        }
      } catch (e) {
        console.error(e);
        it.status = 'fail';
        it.note = (e.message || String(e)).replace(/^./, c => c.toLowerCase());
      }
      changed();
    }
  } finally {
    job.running = false;
    job.stop = false;
    changed();
  }
}

export function summary() {
  const c = { ok: 0, check: 0, skip: 0, fail: 0, wait: 0, recipes: 0, checkRecipes: 0 };
  for (const i of job.items) { c[i.status === 'busy' ? 'wait' : i.status]++; c.recipes += i.ids.length; c.checkRecipes += i.checks || 0; }
  return c;
}

export function renderBulkItems() {
  return job.items.map(i => {
    const [icon, label] = STATUS[i.status];
    const link = i.ids.length === 1 ? `<a href="#/recept/${encodeURIComponent(i.ids[0])}">Bekijk</a>` : '';
    return `<li class="bulk-item st-${i.status}">
      <span class="bulk-icon" aria-hidden="true">${i.status === 'busy' ? '<span class="spinner"></span>' : icon}</span>
      <span class="bulk-name">${esc(i.name)}<small>${esc(label)}${i.note ? ': ' + esc(i.note) : ''}</small></span>
      ${link}
      ${i.status === 'wait' && !job.running ? `<button type="button" class="icon-btn" data-bulk-rm="${esc(i.key)}" aria-label="Weghalen">✕</button>` : ''}
    </li>`;
  }).join('');
}

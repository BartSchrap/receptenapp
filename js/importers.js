// Bronnen inlezen: webpagina's, afbeeldingen (tekstherkenning), Word, PDF en tekstbestanden.
// Zware onderdelen (tekstherkenning, PDF) worden pas geladen als je ze gebruikt.

import { resizeImage, ensureDecodable } from './util.js';
import { layoutText } from './ocrlayout.js';
import { handwritingText, makeLexicon } from './handwriting.js';

// ---------- Webpagina's ophalen ----------

// Een website mag je vanuit een andere website meestal niet direct ophalen (CORS).
// Daarom proberen we eerst direct, en daarna een paar gratis doorgeefdiensten.
// In de instellingen kun je een eigen doorgeefdienst opgeven (bijv. een gratis Cloudflare Worker).
const PUBLIC_PROXIES = [
  { name: 'jina', url: u => `https://r.jina.ai/${u}`, headers: { 'X-Return-Format': 'html' } },
  { name: 'allorigins', url: u => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}` },
  { name: 'codetabs', url: u => `https://api.codetabs.com/v1/proxy/?quest=${encodeURIComponent(u)}` },
];

export function getSettings() {
  try { return JSON.parse(localStorage.getItem('importSettings')) || {}; } catch (e) { return {}; }
}
export function saveSettings(s) {
  localStorage.setItem('importSettings', JSON.stringify(s));
}

function proxies() {
  const own = (getSettings().proxy || '').trim();
  const list = [];
  if (own) {
    list.push({ name: 'eigen', url: u => own.includes('{url}') ? own.replace('{url}', encodeURIComponent(u)) : own + encodeURIComponent(u) });
  }
  return [...list, ...PUBLIC_PROXIES];
}

async function fetchWithTimeout(url, opts = {}, ms = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  } finally {
    clearTimeout(t);
  }
}

function looksLikePage(html) {
  return typeof html === 'string' && html.length > 500 && /<(html|head|body|script|div)/i.test(html);
}

// Sommige sites (bijv. Albert Heijn) blokkeren ophalen door een dienst en tonen dan een foutpagina.
function isBlockedPage(html) {
  const head = html.slice(0, 4000);
  return /<title>[^<]*(access (blocked|denied)|attention required|just a moment|forbidden|captcha|are you a robot|toegang geweigerd)/i.test(head);
}

// Haalt de HTML van een webpagina op. onStatus krijgt korte voortgangsberichten.
export async function fetchPage(url, onStatus = () => {}) {
  const errors = [];
  let blocked = false;
  try {
    onStatus('Pagina ophalen…');
    const res = await fetchWithTimeout(url, {}, 8000);
    if (res.ok) {
      const html = await res.text();
      if (looksLikePage(html) && !isBlockedPage(html)) return html;
    }
  } catch (e) { errors.push('direct: ' + e.message); }
  for (const p of proxies()) {
    try {
      onStatus(`Pagina ophalen via ${p.name}…`);
      const res = await fetchWithTimeout(p.url(url), { headers: p.headers || {} });
      if (!res.ok) { errors.push(`${p.name}: ${res.status}`); continue; }
      const html = await res.text();
      if (looksLikePage(html) && !isBlockedPage(html)) return html;
      if (isBlockedPage(html)) { blocked = true; errors.push(`${p.name}: de website blokkeert het ophalen`); continue; }
      errors.push(`${p.name}: lege of onbruikbare pagina`);
    } catch (e) { errors.push(`${p.name}: ${e.name === 'AbortError' ? 'te traag' : e.message}`); }
  }
  const err = new Error(blocked
    ? 'Deze website laat de app de pagina niet ophalen. Gebruik de bladwijzer "Naar receptenapp" (uitleg hieronder): open het recept in je browser, tik op de bladwijzer en plak het hier.'
    : 'De pagina kon niet worden opgehaald. Controleer de link, of kopieer de tekst van het recept en kies "In een mail of notitie".');
  err.blocked = blocked;
  err.details = errors;
  throw err;
}

// Haalt een afbeelding op en verkleint hem tot een foto voor in de app.
export async function fetchImageAsPhoto(url) {
  if (!url) return '';
  const tries = [
    url,
    `https://images.weserv.nl/?url=${encodeURIComponent(url)}&w=1600&h=1600&fit=inside&output=jpg`,
    ...proxies().filter(p => p.name !== 'jina').map(p => p.url(url)),
  ];
  for (const u of tries) {
    try {
      const res = await fetchWithTimeout(u, {}, 12000);
      if (!res.ok) continue;
      const blob = await res.blob();
      if (!/^image\//.test(blob.type) && blob.size < 2000) continue;
      return await resizeImage(new File([blob], 'foto', { type: blob.type || 'image/jpeg' }));
    } catch (e) { /* volgende proberen */ }
  }
  return '';
}

// ---------- Tekstherkenning (OCR) in de browser ----------

let tesseractLoading = null;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Kon ' + src + ' niet laden'));
    document.head.appendChild(s);
  });
}

function vendorUrl(path) {
  return new URL('../vendor/' + path, import.meta.url).href;
}

// Maakt een afbeelding geschikt voor tekstherkenning: niet te groot, grijs, met wat extra contrast.
async function prepareForOcr(file, { plain = false } = {}) {
  file = await ensureDecodable(file).catch(() => file);
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return null;
  const o = window.__ocrOpts || {};
  const max = o.max || (plain ? 2400 : 3400);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.filter = plain ? 'none' : (o.filter || 'grayscale(1) blur(1px) contrast(1.3)');
  ctx.drawImage(bmp, 0, 0, w, h);
  ctx.filter = 'none';
  bmp.close && bmp.close();
  if (!plain && o.flatten !== false) flattenLighting(c);
  return c;
}

// Egaliseert de belichting (schaduwen, een donkere hoek, een vignet van een schermfoto):
// elke pixel wordt gedeeld door de gemiddelde helderheid van zijn omgeving.
function flattenLighting(c) {
  const w = c.width;
  const h = c.height;
  const sw = Math.max(8, Math.round(w / 24));
  const sh = Math.max(8, Math.round(h / 24));
  const small = document.createElement('canvas');
  small.width = sw; small.height = sh;
  const sctx = small.getContext('2d');
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(c, 0, 0, sw, sh);
  const bg = document.createElement('canvas');
  bg.width = w; bg.height = h;
  const bctx = bg.getContext('2d', { willReadFrequently: true });
  bctx.imageSmoothingQuality = 'high';
  bctx.drawImage(small, 0, 0, w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, w, h);
  const px = img.data;
  const bpx = bctx.getImageData(0, 0, w, h).data;
  // Donkere achtergrond (witte tekst op zwart): niet aanpassen.
  let sum = 0;
  for (let i = 0; i < bpx.length; i += 4 * 64) sum += bpx[i];
  if (sum / (bpx.length / (4 * 64)) < 90) return;
  for (let i = 0; i < px.length; i += 4) {
    const b = Math.max(bpx[i], 30);
    // Iets boven de achtergrond = wit; tekst wordt verhoudingsgewijs donker.
    let v = (px[i] / b) * 255 * 1.08;
    v = v > 255 ? 255 : v;
    px[i] = px[i + 1] = px[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
}

// Zoekt een verticale scheiding tussen twee pagina's (of kolommen) naast elkaar:
// een doorlopende lijn of een lege strook in het midden, met aan beide kanten tekst.
// Geeft de x-positie (in pixels) terug, of null.
export function findSpreadSplit(canvas) {
  const W = 600;
  const scale = W / canvas.width;
  const H = Math.max(1, Math.round(canvas.height * scale));
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, W, H);
  const px = ctx.getImageData(0, 0, W, H).data;
  const lum = new Uint8Array(W * H);
  const hist = new Uint32Array(256);
  for (let i = 0; i < W * H; i++) {
    const v = (px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11) | 0;
    lum[i] = v;
    hist[v]++;
  }
  // Achtergrond = meest voorkomende helderheid (werkt ook bij witte tekst op donker).
  let bg = 0;
  for (let v = 1; v < 256; v++) if (hist[v] > hist[bg]) bg = v;
  const y0 = Math.round(H * 0.08);
  const y1 = Math.round(H * 0.92);
  const band = y1 - y0;
  const ink = new Float32Array(W);
  let total = 0;
  for (let x = 0; x < W; x++) {
    let n = 0;
    for (let y = y0; y < y1; y++) if (Math.abs(lum[y * W + x] - bg) > 55) n++;
    ink[x] = n / band;
    total += n;
  }
  if (!total) return null;
  const inkBetween = (a, b) => { let n = 0; for (let x = a; x < b; x++) n += ink[x]; return n * band; };
  const balanced = x => {
    const l = inkBetween(0, x) / total;
    return l > 0.2 && l < 0.8;
  };
  const lo = Math.round(W * 0.3);
  const hi = Math.round(W * 0.7);
  // 1. Een verticale lijn (scheiding van een tweepagina-weergave of de rug van een boek).
  let best = null;
  for (let x = lo; x < hi; x++) {
    if (ink[x] > 0.6) {
      let e = x;
      while (e < hi && ink[e] > 0.6) e++;
      if (e - x <= W * 0.03) {
        const mid = (x + e) / 2;
        if (balanced(Math.round(mid)) && (!best || Math.abs(mid - W / 2) < Math.abs(best - W / 2))) best = mid;
      }
      x = e;
    }
  }
  if (best !== null) return Math.round(best / scale);
  // 2. Een lege strook (marge tussen twee pagina's of kolommen).
  let gap = null;
  for (let x = lo; x < hi; x++) {
    if (ink[x] < 0.004) {
      let e = x;
      while (e < hi && ink[e] < 0.004) e++;
      const width = e - x;
      const mid = (x + e) / 2;
      if (width >= W * 0.025 && balanced(Math.round(mid)) && (!gap || width > gap.width)) gap = { width, mid };
      x = e;
    }
  }
  return gap ? Math.round(gap.mid / scale) : null;
}

function cropCanvas(src, x, w) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w); c.height = src.height;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, x, 0, w, src.height, 0, 0, w, src.height);
  return c;
}

// Deelt een afbeelding op in de delen die apart gelezen moeten worden.
// layout: 'auto' (zelf bepalen), 'single' (niet splitsen) of 'double' (altijd in twee delen).
function splitForOcr(canvas, layout) {
  if (layout === 'single') return [canvas];
  let x = layout === 'double' ? null : findSpreadSplit(canvas);
  if (x === null && layout === 'double') x = findSpreadSplit(canvas) ?? Math.round(canvas.width / 2);
  if (x === null) return [canvas];
  const margin = Math.round(canvas.width * 0.012); // de lijn zelf niet meelezen
  return [cropCanvas(canvas, 0, x - margin), cropCanvas(canvas, x + margin, canvas.width - x - margin)];
}

// ---------- Tekstherkenning met PaddleOCR (standaard) ----------
// PaddleOCR (PP-OCRv6 tiny) draait via ONNX Runtime in de browser. Het herkent foto's van schermen,
// scheve pagina's en kookboeken veel beter dan Tesseract. Lukt het laden niet (oud apparaat), dan valt
// de app terug op Tesseract.
// Voor handschrift is er een groter leesmodel (21 MB), dat alleen geladen wordt als je dat kiest.
const PADDLE_MODELS = {
  print: ['PP-OCRv6_tiny_rec.ort', 'ppocrv6_tiny_dict.txt'],
  hand: ['PP-OCRv6_small_rec.ort', 'ppocrv6_dict.txt'],
};
const paddleLoading = {};
function getPaddle(kind = 'print') {
  if (!paddleLoading[kind]) {
    paddleLoading[kind] = (async () => {
      const mod = await import(vendorUrl('paddle/paddle-ocr.js'));
      mod.ort.env.wasm.wasmPaths = vendorUrl('paddle/');
      if (!self.crossOriginIsolated) mod.ort.env.wasm.numThreads = 1;
      const get = async p => {
        const res = await fetch(vendorUrl('paddle/' + p));
        if (!res.ok) throw new Error('Model niet gevonden: ' + p);
        return res.arrayBuffer();
      };
      const [detection, recognition, charactersDictionary] = await Promise.all([
        get('PP-OCRv6_tiny_det.ort'), ...PADDLE_MODELS[kind].map(get),
      ]);
      const svc = new mod.PaddleOcrService({
        model: { detection, recognition, charactersDictionary },
        session: { executionProviders: ['wasm'], graphOptimizationLevel: 'all' },
      });
      await svc.initialize();
      return svc;
    })().catch(e => { delete paddleLoading[kind]; throw e; });
  }
  return paddleLoading[kind];
}

// Tekstkaders van de laatste herkenning, per foto (in fracties van de foto), om een receptfoto voor te stellen.
export let lastTextBoxes = [];

// Lag een foto bij de laatste herkenning op zijn kant? (per foto)
export let lastSideways = [];

async function readLines(svc, canvas) {
  const r = await svc.recognize(canvas, { flatten: true });
  return { r, items: Array.isArray(r) ? r : (r.results || r.lines?.flat() || []) };
}

function turnCanvas(src, quarter) {
  const c = document.createElement('canvas');
  const side = quarter % 2 !== 0;
  c.width = side ? src.height : src.width;
  c.height = side ? src.width : src.height;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(quarter * Math.PI / 2);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

// Ligt de foto op zijn kant? Dan zijn de meeste tekstregels hoger dan breed.
export function isSideways(items) {
  const long = items.filter(it => it.box && Math.max(it.box.width, it.box.height) > Math.min(it.box.width, it.box.height) * 2);
  return long.length >= 3 && long.filter(it => it.box.height > it.box.width).length > long.length * 0.6;
}

const readScore = items => items.reduce((n, it) => n + (it.confidence || 0) ** 2 * String(it.text || '').replace(/[^\p{L}\d]/gu, '').length, 0);

// Aantal kwartslagen (met de klok mee) waarmee de foto rechtop komt: 0, 1 of 3.
async function findTurn(svc, canvas, items) {
  if (!isSideways(items)) return 0;
  const right = readScore((await readLines(svc, turnCanvas(canvas, 1))).items);
  const left = readScore((await readLines(svc, turnCanvas(canvas, 3))).items);
  return right >= left ? 1 : 3;
}

// Zet foto's die op hun kant liggen rechtop. Geeft dezelfde bestanden terug als dat niet nodig is.
export async function uprightImages(files, onStatus = () => {}) {
  const out = [];
  for (const f of files) {
    try {
      onStatus('Kijken of de foto rechtop staat…');
      const svc = await getPaddle('print');
      const canvas = await prepareForOcr(f, { plain: true });
      const turn = canvas ? await findTurn(svc, canvas, (await readLines(svc, canvas)).items) : 0;
      if (!turn) { out.push(f); continue; }
      const blob = await new Promise(res => turnCanvas(canvas, turn).toBlob(res, 'image/jpeg', 0.92));
      out.push(new File([blob], (f.name || 'foto').replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }));
    } catch (e) {
      console.warn('Draaien mislukt', e);
      out.push(f);
    }
  }
  return out;
}

// Woordenlijst om leesfouten in handschrift te herkennen (OpenTaal, ingepakt).
let wordsLoading = null;
function getKnownWords() {
  if (!wordsLoading) {
    wordsLoading = (async () => {
      const res = await fetch(vendorUrl('woorden/nl.txt.gz'));
      if (!res.ok || typeof DecompressionStream === 'undefined') throw new Error('Woordenlijst niet beschikbaar');
      const text = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text();
      return new Set(text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').split('\n'));
    })().catch(e => { wordsLoading = null; throw e; });
  }
  return wordsLoading;
}

// Leest foto's van handgeschreven recepten. Geeft { text, unsure } terug; unsure zijn de woorden om na te kijken.
export async function ocrHandwriting(files, onStatus = () => {}, { ownWords = [] } = {}) {
  onStatus('Handschriftherkenning laden (eenmalig ongeveer 40 MB)…');
  const svc = await getPaddle('hand');
  const known = await getKnownWords().catch(e => { console.warn(e); return null; });
  const lex = makeLexicon({ known, own: ownWords });
  const texts = [];
  const unsure = [];
  lastTextBoxes = [];
  for (let i = 0; i < files.length; i++) {
    onStatus(`Handschrift lezen${files.length > 1 ? ` (foto ${i + 1} van ${files.length})` : ''}…`);
    const canvas = await prepareForOcr(files[i], { plain: true });
    if (!canvas) throw new Error('Deze afbeelding kan niet worden geopend.');
    const { items } = await readLines(svc, canvas);
    lastTextBoxes[i] = items.filter(it => it.box).map(({ box: b }) => ({ x0: b.x / canvas.width, y0: b.y / canvas.height, x1: (b.x + b.width) / canvas.width, y1: (b.y + b.height) / canvas.height }));
    const res = handwritingText(items.filter(it => it.box), lex);
    if (res.text) texts.push(res.text);
    unsure.push(...res.unsure);
  }
  return { text: texts.join('\n\n'), unsure: [...new Set(unsure)] };
}

async function ocrImagesPaddle(files, onStatus, layout) {
  onStatus('Tekstherkenning laden (eenmalig ongeveer 21 MB)…');
  const svc = await getPaddle();
  const texts = [];
  lastTextBoxes = [];
  lastSideways = [];
  for (let i = 0; i < files.length; i++) {
    const canvas = await prepareForOcr(files[i], { plain: true });
    if (!canvas) throw new Error('Deze afbeelding kan niet worden geopend.');
    const parts = splitForOcr(canvas, layout);
    const boxes = [];
    lastTextBoxes[i] = boxes;
    for (let p = 0; p < parts.length; p++) {
      const offset = p === 0 ? 0 : canvas.width - parts[p].width;
      const bits = [];
      if (files.length > 1) bits.push(`foto ${i + 1} van ${files.length}`);
      if (parts.length > 1) bits.push(p === 0 ? 'linkerpagina' : 'rechterpagina');
      onStatus(`Tekst herkennen${bits.length ? ` (${bits.join(', ')})` : ''}…`);
      const { r, items } = await readLines(svc, parts[p]);
      if (isSideways(items)) lastSideways[i] = true;
      for (const it of items) {
        const b = it.box;
        if (b && (it.confidence || 0) > 0.5) boxes.push({ x0: (b.x + offset) / canvas.width, y0: b.y / canvas.height, x1: (b.x + offset + b.width) / canvas.width, y1: (b.y + b.height) / canvas.height });
      }
      let text = '';
      try { text = layoutText({ paddle: items }); } catch (e) { console.warn('Indeling lezen mislukt', e); }
      texts.push(cleanOcr(text || r.text || items.map(x => x.text).join('\n')));
    }
  }
  return texts.filter(Boolean).join('\n\n');
}

// Gedrukte tekst lezen, en een foto die op zijn kant ligt eerst rechtop zetten.
// Geeft { text, files } terug; files zijn de (eventueel gedraaide) foto's.
export async function ocrUpright(files, onStatus = () => {}, opts = {}) {
  const text = await ocrImages(files, onStatus, opts);
  if (!lastSideways.some(Boolean)) return { text, files };
  const turned = await uprightImages(files, onStatus);
  if (turned.every((f, i) => f === files[i])) return { text, files };
  return { text: await ocrImages(turned, onStatus, opts), files: turned };
}

export async function ocrImages(files, onStatus = () => {}, { layout = 'auto' } = {}) {
  lastSideways = [];
  const engine = (window.__ocrOpts && window.__ocrOpts.engine) || 'paddle';
  if (engine === 'paddle') {
    try {
      return await ocrImagesPaddle(files, onStatus, layout);
    } catch (e) {
      console.warn('PaddleOCR mislukt, terugvallen op Tesseract', e);
    }
  }
  return ocrImagesTesseract(files, onStatus, { layout });
}

async function ocrImagesTesseract(files, onStatus = () => {}, { layout = 'auto' } = {}) {
  if (!tesseractLoading) tesseractLoading = loadScript(vendorUrl('tesseract/tesseract.min.js'));
  onStatus('Tekstherkenning laden (eenmalig ongeveer 7 MB)…');
  await tesseractLoading;
  let label = '';
  const worker = await window.Tesseract.createWorker('nld', 1, {
    workerPath: vendorUrl('tesseract/worker.min.js'),
    corePath: vendorUrl('tesseract/core'),
    langPath: vendorUrl('tesseract/lang'),
    gzip: true,
    logger: m => {
      if (m.status === 'recognizing text') onStatus(`Tekst herkennen${label}: ${Math.round(m.progress * 100)}%`);
      else if (/load|initializ/i.test(m.status)) onStatus('Tekstherkenning starten…');
    },
  });
  try {
    const texts = [];
    for (let i = 0; i < files.length; i++) {
      const canvas = await prepareForOcr(files[i]);
      const parts = canvas ? splitForOcr(canvas, layout) : [files[i]];
      for (let p = 0; p < parts.length; p++) {
        const bits = [];
        if (files.length > 1) bits.push(`foto ${i + 1} van ${files.length}`);
        if (parts.length > 1) bits.push(p === 0 ? 'linkerpagina' : 'rechterpagina');
        label = bits.length ? ` (${bits.join(', ')})` : '';
        const { data } = await worker.recognize(parts[p], {}, { text: true, blocks: true });
        let text = '';
        try { text = layoutText(data); } catch (e) { console.warn('Indeling lezen mislukt', e); }
        texts.push(cleanOcr(text || data.text));
      }
    }
    return texts.filter(Boolean).join('\n\n');
  } finally {
    worker.terminate();
  }
}

function cleanOcr(t) {
  return String(t || '')
    .replace(/ﬁ/g, 'fi').replace(/ﬂ/g, 'fl')
    .replace(/[‘’‚]/g, "'").replace(/[“”„]/g, '"')
    // Losse strepen en tekens die van lijnen of randen komen weghalen.
    .replace(/(^|[ \t])[|¦]+(?=[ \t]|$)/gm, '$1')
    .replace(/(^|[ \t])['"#~_*=]{1,3}(?=[ \t]|$)/gm, '$1')
    .replace(/(?<=[a-zà-ÿ])\|(?=[a-zà-ÿ])/g, 'l')
    .split('\n')
    .map(l => l.replace(/[ \t]{2,}/g, ' ').trim())
    .filter(l => l === '' || /[\p{L}\p{N}]/u.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------- Bestanden ----------

export function fileKind(file) {
  const name = (file.name || '').toLowerCase();
  const type = file.type || '';
  if (type.startsWith('image/') || /\.(jpe?g|png|heic|heif|webp|gif|bmp|tiff?)$/.test(name)) return 'image';
  if (type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (name.endsWith('.docx') || type.includes('wordprocessingml')) return 'docx';
  if (name.endsWith('.odt') || type.includes('opendocument.text')) return 'odt';
  if (/\.pages(\.zip)?$/.test(name) || type.includes('iwork.pages') || type.includes('x-iwork-pages')) return 'pages';
  if (name.endsWith('.doc') || type === 'application/msword') return 'doc';
  if (name.endsWith('.rtf') || type.includes('rtf')) return 'rtf';
  if (/\.(html?|webarchive|mhtml?)$/.test(name) || type === 'text/html') return 'html';
  if (/\.(txt|md|markdown|text)$/.test(name) || type.startsWith('text/')) return 'text';
  if (name.endsWith('.json')) return 'json';
  return 'unknown';
}

// Minimale zip-lezer (Word- en OpenOffice-bestanden zijn zip-bestanden).
async function readZip(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(buf.buffer);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Dit bestand is geen geldig Word-document.');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const entries = {};
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    entries[name] = { method, csize, local };
    p += 46 + nameLen + extraLen + commentLen;
  }
  return {
    names: Object.keys(entries),
    async get(name, asText = true) {
      const e = entries[name];
      if (!e) return null;
      const lnameLen = dv.getUint16(e.local + 26, true);
      const lextraLen = dv.getUint16(e.local + 28, true);
      const start = e.local + 30 + lnameLen + lextraLen;
      const data = buf.subarray(start, start + e.csize);
      let out;
      if (e.method === 0) out = data;
      else if (e.method === 8) {
        if (typeof DecompressionStream === 'undefined') throw new Error('Deze browser kan Word-bestanden niet uitpakken. Werk je browser bij.');
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        out = new Uint8Array(await new Response(stream).arrayBuffer());
      } else throw new Error('Onbekende compressie in dit bestand.');
      return asText ? new TextDecoder().decode(out) : out;
    },
  };
}

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

async function docxToText(file) {
  const zip = await readZip(file);
  const xml = await zip.get('word/document.xml');
  if (!xml) throw new Error('Geen tekst gevonden in dit Word-document.');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const lines = [];
  const paras = doc.getElementsByTagNameNS(W_NS, 'p');
  for (const p of paras) {
    let line = '';
    const walk = node => {
      for (const ch of node.childNodes) {
        if (ch.namespaceURI === W_NS) {
          if (ch.localName === 't') line += ch.textContent;
          else if (ch.localName === 'tab') line += '\t';
          else if (ch.localName === 'br' || ch.localName === 'cr') line += '\n';
          else if (ch.localName === 'p') continue; // geneste alinea's (tekstvakken) apart
          else walk(ch);
        } else if (ch.nodeType === 1) walk(ch);
      }
    };
    walk(p);
    // Opsommingen en nummering uit Word als streepje bewaren, zodat ze als lijst herkend worden.
    const isList = p.getElementsByTagNameNS(W_NS, 'numPr').length > 0;
    const style = p.getElementsByTagNameNS(W_NS, 'pStyle')[0]?.getAttributeNS(W_NS, 'val') || '';
    if (/^(Heading|Kop|Title|Titel)/i.test(style) && line.trim()) lines.push('');
    lines.push((isList && line.trim() ? '- ' : '') + line);
  }
  // Eerste afbeelding uit het document, als mogelijke receptfoto.
  const media = zip.names.filter(n => /^word\/media\/.+\.(jpe?g|png)$/i.test(n));
  let image = null;
  if (media.length) {
    const bytes = await zip.get(media[0], false);
    image = new File([bytes], media[0].split('/').pop(), { type: /png$/i.test(media[0]) ? 'image/png' : 'image/jpeg' });
  }
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), image };
}

async function odtToText(file) {
  const zip = await readZip(file);
  const xml = await zip.get('content.xml');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const lines = [];
  const TEXT_NS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
  for (const el of doc.getElementsByTagNameNS(TEXT_NS, '*')) {
    if (el.localName === 'p' || el.localName === 'h') {
      const inList = el.parentNode && el.parentNode.localName === 'list-item';
      lines.push((inList ? '- ' : '') + el.textContent);
    }
  }
  return { text: lines.join('\n').trim(), image: null };
}

// ---------- Apple Pages ----------
// Een .pages-bestand is een zip met Index/Document.iwa: Snappy-gecomprimeerde protobuf-berichten.
// We pakken de tekst uit zonder het volledige formaat te kennen: tekstvelden van de tekstopslag
// (veldnummer 3, type string) worden opgezocht. Lukt dat niet, dan gebruiken we de voorbeeldafbeelding
// van de eerste pagina en herkennen we die tekst.

function snappyDecompress(src) {
  let pos = 0;
  let len = 0;
  let shift = 0;
  for (;;) {
    if (pos >= src.length || shift > 28) throw new Error('Ongeldige compressie');
    const b = src[pos++];
    len |= (b & 0x7f) << shift;
    if (b < 0x80) break;
    shift += 7;
  }
  const out = new Uint8Array(len);
  let op = 0;
  while (pos < src.length && op < len) {
    const tag = src[pos++];
    const type = tag & 3;
    if (type === 0) {
      let n = tag >> 2;
      if (n >= 60) {
        const bytes = n - 59;
        n = 0;
        for (let i = 0; i < bytes; i++) n |= src[pos++] << (8 * i);
      }
      n += 1;
      out.set(src.subarray(pos, pos + n), op);
      pos += n; op += n;
      continue;
    }
    let n;
    let off;
    if (type === 1) { n = ((tag >> 2) & 7) + 4; off = ((tag >> 5) << 8) | src[pos++]; }
    else if (type === 2) { n = (tag >> 2) + 1; off = src[pos] | (src[pos + 1] << 8); pos += 2; }
    else { n = (tag >> 2) + 1; off = (src[pos] | (src[pos + 1] << 8) | (src[pos + 2] << 16) | (src[pos + 3] << 24)) >>> 0; pos += 4; }
    if (!off || off > op) throw new Error('Ongeldige compressie');
    for (let i = 0; i < n; i++, op++) out[op] = out[op - off];
  }
  return out.subarray(0, op);
}

function iwaDecompress(buf) {
  const parts = [];
  let pos = 0;
  while (pos + 4 <= buf.length) {
    const kind = buf[pos];
    const n = buf[pos + 1] | (buf[pos + 2] << 8) | (buf[pos + 3] << 16);
    const chunk = buf.subarray(pos + 4, pos + 4 + n);
    pos += 4 + n;
    if (kind !== 0 || !n) continue;
    try { parts.push(snappyDecompress(chunk)); } catch (e) { /* kapot blok overslaan */ }
  }
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// Zoekt protobuf-velden "nummer 3, string" met leesbare tekst.
function findTextFields(data) {
  const dec = new TextDecoder('utf-8', { fatal: true });
  const found = [];
  for (let i = 0; i < data.length - 2; i++) {
    if (data[i] !== 0x1a) continue;
    let p = i + 1;
    let len = 0;
    let shift = 0;
    let ok = false;
    for (let k = 0; k < 5 && p < data.length; k++) {
      const b = data[p++];
      len |= (b & 0x7f) << shift;
      shift += 7;
      if (b < 0x80) { ok = true; break; }
    }
    if (!ok || len < 12 || p + len > data.length) continue;
    let text;
    try { text = dec.decode(data.subarray(p, p + len)); } catch (e) { continue; }
    const letters = (text.match(/\p{L}/gu) || []).length;
    const control = (text.match(/[\u0000-\u0008\u000e-\u001f\ufffc]/g) || []).length;
    if (letters < len * 0.4 || control > text.length * 0.02) continue;
    if ((text.match(/\s/g) || []).length < 2) continue;
    found.push({ at: i, text });
    i = p + len - 1;
  }
  return found;
}

async function pagesToText(file, onStatus) {
  onStatus('Pages-document lezen…');
  const zip = await readZip(file).catch(() => null);
  if (!zip) throw new Error('Dit Pages-bestand kan niet worden geopend. Exporteer het in Pages als Word (.docx) of PDF (Deel > Exporteer) en probeer het opnieuw.');
  // Oude Pages-versies (tot 2009): XML.
  if (zip.names.includes('index.xml')) {
    const xml = await zip.get('index.xml');
    const text = xml.replace(/<sf:br\/>|<\/sf:p>|<sf:lnbr\/>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    return { text: text.replace(/\n{3,}/g, '\n\n').trim() };
  }
  const name = zip.names.find(n => /(^|\/)Index\/Document\.iwa$/.test(n));
  let text = '';
  if (name) {
    const fields = findTextFields(iwaDecompress(await zip.get(name, false)));
    if (fields.length) {
      // De hoofdtekst is het langste tekstveld; losse tekstvakken (zoals een titel) komen erbij.
      const longest = fields.reduce((a, b) => (b.text.length > a.text.length ? b : a));
      const extra = fields.filter(f => f !== longest && !longest.text.includes(f.text.trim()) && f.text.trim().split(/\s+/).length >= 3);
      text = [...extra.filter(f => f.at < longest.at), longest, ...extra.filter(f => f.at > longest.at)]
        .map(f => f.text).join('\n')
        .replace(/[\u2028\u2029\r]/g, '\n').replace(/\ufffc/g, '').replace(/\n{3,}/g, '\n\n').trim();
    }
  }
  if (text.replace(/\s/g, '').length > 30) return { text };
  // Geen tekst gevonden: de voorbeeldafbeelding van de eerste pagina laten herkennen.
  const preview = zip.names.find(n => /(^|\/)preview\.jpg$/i.test(n)) || zip.names.find(n => /QuickLook\/Thumbnail\.jpg$/i.test(n));
  if (preview) {
    const bytes = await zip.get(preview, false);
    return { images: [new File([bytes], 'pages-voorbeeld.jpg', { type: 'image/jpeg' })] };
  }
  throw new Error('Er is geen tekst gevonden in dit Pages-bestand. Exporteer het in Pages als Word (.docx) of PDF en probeer het opnieuw.');
}

function rtfToText(rtf) {
  return rtf
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\'([0-9a-f]{2})/gi, (_, h) => new TextDecoder('windows-1252').decode(new Uint8Array([parseInt(h, 16)])))
    .replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(n < 0 ? 65536 + Number(n) : Number(n)))
    .replace(/\{\\\*[^{}]*\}/g, '')
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

let pdfjsPromise = null;
async function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(vendorUrl('pdfjs/pdf.min.mjs')).then(m => {
      m.GlobalWorkerOptions.workerSrc = vendorUrl('pdfjs/pdf.worker.min.mjs');
      return m;
    });
  }
  return pdfjsPromise;
}

async function pdfToText(file, onStatus) {
  onStatus('PDF openen…');
  const pdfjs = await loadPdfjs();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const pages = Math.min(pdf.numPages, 20);
  const texts = [];
  for (let i = 1; i <= pages; i++) {
    onStatus(`PDF lezen: pagina ${i} van ${pages}…`);
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    // Tekststukjes op dezelfde hoogte samenvoegen tot regels.
    let line = '';
    let lastY = null;
    const lines = [];
    for (const it of content.items) {
      const y = Math.round(it.transform[5]);
      if (lastY !== null && Math.abs(y - lastY) > 3) { lines.push(line); line = ''; }
      line += (line && !line.endsWith(' ') && it.str && !it.str.startsWith(' ') ? ' ' : '') + it.str;
      if (it.hasEOL) { lines.push(line); line = ''; lastY = null; continue; }
      lastY = y;
    }
    if (line) lines.push(line);
    texts.push(lines.map(l => l.trim()).filter(Boolean).join('\n'));
  }
  const { text, source } = cleanPrintedPdf(texts.join('\n\n').trim());
  if (text.replace(/\s/g, '').length > 40) {
    onStatus('Foto zoeken in de PDF…');
    const image = await pdfLargestImage(pdf, pdfjs).catch(() => null);
    return { text, image, pdf, source };
  }
  return { text: '', image: null, pdf, scanned: true };
}

// Een webpagina die als PDF is afgedrukt heeft kop- en voetregels ("Titel | Site  https://..." en
// "1 van 2  20/12/2026, 17:15"). Die gaan eruit; het webadres wordt de bron.
export function cleanPrintedPdf(text) {
  let source = '';
  const lines = text.split('\n');
  const count = {};
  for (const l of lines) count[l.trim()] = (count[l.trim()] || 0) + 1;
  const out = [];
  for (let l of lines) {
    const t = l.trim();
    let m;
    if ((m = t.match(/^(.{0,120}?)\s*(https?:\/\/\S+)$/)) && (count[t] > 1 || /\|/.test(m[1]))) { if (!source) source = m[2]; continue; }
    if (/^\d+\s*(van|of|\/)\s*\d+\s+\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}(,?\s*\d{1,2}:\d{2})?$/i.test(t)) continue;
    if (/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4},?\s*\d{1,2}:\d{2}.*\d+\s*(van|of|\/)\s*\d+$/i.test(t)) continue;
    if (/^(lekker van|gemaakt met|bron)\b.{0,40}https?:\/\/\S+$/i.test(t)) continue;
    if (/^([a-z]\s?){1,4}$/i.test(t) && t.length <= 7) continue; // losse letters van een logo
    // Letterspatiëring uit de PDF: "A chtergrondinfo : tekst" -> "Achtergrondinfo: tekst"
    l = l.replace(/^(\s*)([A-Z]) ([a-z]{3,})/, '$1$2$3').replace(/^(\s*\S+) : /, '$1: ');
    out.push(l);
  }
  return { text: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), source };
}

// Zoekt de grootste ingebedde foto in de eerste pagina's (bijv. AH-recept-PDF).
// Logo's, pictogrammen en smalle balken worden overgeslagen.
async function pdfLargestImage(pdf, pdfjs) {
  const OPS = pdfjs.OPS;
  const wanted = new Set([OPS.paintImageXObject, OPS.paintJpegXObject].filter(v => v !== undefined));
  let best = null;
  for (let i = 1; i <= Math.min(pdf.numPages, 3); i++) {
    const page = await pdf.getPage(i);
    const ops = await page.getOperatorList();
    for (let k = 0; k < ops.fnArray.length; k++) {
      if (!wanted.has(ops.fnArray[k])) continue;
      const id = ops.argsArray[k][0];
      const store = String(id).startsWith('g_') ? page.commonObjs : page.objs;
      const img = await new Promise(res => {
        try { store.get(id, res); } catch (e) { res(null); }
        setTimeout(() => res(null), 3000);
      });
      if (!img) continue;
      const w = img.width || img.bitmap?.width, h = img.height || img.bitmap?.height;
      if (!w || !h || w < 150 || h < 100 || w / h > 4 || h / w > 4) continue;
      if (!best || w * h > best.w * best.h) best = { img, w, h };
    }
  }
  if (!best) return null;
  const c = document.createElement('canvas');
  c.width = best.w; c.height = best.h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  const { img } = best;
  if (img.bitmap) ctx.drawImage(img.bitmap, 0, 0);
  else if (img.data) {
    const n = best.w * best.h, src = img.data, out = new Uint8ClampedArray(n * 4);
    const bpp = src.length / n;
    if (bpp >= 4) out.set(src.subarray(0, n * 4));
    else if (bpp >= 3) for (let p = 0; p < n; p++) { out[p*4] = src[p*3]; out[p*4+1] = src[p*3+1]; out[p*4+2] = src[p*3+2]; out[p*4+3] = 255; }
    else if (bpp >= 1) for (let p = 0; p < n; p++) { out[p*4] = out[p*4+1] = out[p*4+2] = src[p]; out[p*4+3] = 255; }
    else return null;
    ctx.putImageData(new ImageData(out, best.w, best.h), 0, 0);
  } else return null;
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
  return blob ? new File([blob], 'pdf-foto.jpg', { type: 'image/jpeg' }) : null;
}

// Rendert PDF-pagina's naar afbeeldingen (voor gescande PDF's).
export async function pdfToImages(pdf, onStatus = () => {}) {
  const out = [];
  const pages = Math.min(pdf.numPages, 10);
  for (let i = 1; i <= pages; i++) {
    onStatus(`PDF-pagina ${i} omzetten…`);
    const page = await pdf.getPage(i);
    const vp = page.getViewport({ scale: 2 });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
    out.push(new File([blob], `pagina-${i}.jpg`, { type: 'image/jpeg' }));
  }
  return out;
}

// Leest een bestand en geeft { text, html, image, images } terug.
export async function readFile(file, onStatus = () => {}) {
  const kind = fileKind(file);
  switch (kind) {
    case 'docx': onStatus('Word-document lezen…'); return docxToText(file);
    case 'odt': onStatus('Document lezen…'); return odtToText(file);
    case 'pages': return pagesToText(file, onStatus);
    case 'rtf': return { text: rtfToText(await file.text()) };
    case 'html': return { html: await file.text() };
    case 'text': return { text: await file.text() };
    case 'pdf': return pdfToText(file, onStatus);
    case 'image': return { images: [file] };
    case 'doc': throw new Error('Oude Word-bestanden (.doc) kan de app niet lezen. Open het bestand in Word of Pages en bewaar het als .docx, of kopieer de tekst en plak die hier.');
    case 'json': throw new Error('Een back-upbestand zet je terug via Instellingen en back-up.');
    default: {
      const t = await file.text().catch(() => '');
      if (t && !/[\u0000-\u0008]/.test(t.slice(0, 1000))) return { text: t };
      throw new Error('Dit soort bestand wordt niet ondersteund. Probeer Word (.docx), OpenOffice (.odt), Pages, PDF, tekst of een foto.');
    }
  }
}

// Afbeeldingen omzetten naar base64 voor de AI (verkleind om kosten laag te houden).
export async function imageToBase64(file, max = 1600) {
  const dataUrl = await resizeImage(file, max, 0.85);
  return dataUrl.split(',')[1];
}

// ---------- Receptfoto voorstellen ----------
// Zoekt op een gefotografeerde pagina het grootste stuk zonder tekst dat wel beeld bevat (geen lege marge).
// Geeft een uitsnede in fracties terug ({ x, y, w, h }) of null.
export async function suggestPhotoCrop(file, textBoxes = []) {
  file = await ensureDecodable(file).catch(() => file);
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return null;
  const N = 48;
  const cw = 4 * N, ch = 4 * N;
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, cw, ch);
  bmp.close && bmp.close();
  const px = ctx.getImageData(0, 0, cw, ch).data;
  // Per cel: spreiding van de helderheid en kleurigheid. Beeld (foto) is onrustig of kleurig, papier niet.
  const pic = [];
  for (let gy = 0; gy < N; gy++) {
    const row = [];
    for (let gx = 0; gx < N; gx++) {
      let s = 0, s2 = 0, sat = 0, n = 0;
      for (let y = gy * 4; y < gy * 4 + 4; y++) {
        for (let x = gx * 4; x < gx * 4 + 4; x++) {
          const i = (y * cw + x) * 4;
          const r = px[i], g = px[i + 1], b = px[i + 2];
          const l = 0.3 * r + 0.59 * g + 0.11 * b;
          s += l; s2 += l * l; sat += Math.max(r, g, b) - Math.min(r, g, b); n++;
        }
      }
      const mean = s / n;
      const sd = Math.sqrt(Math.max(0, s2 / n - mean * mean));
      row.push({ ok: sd > 14 || sat / n > 40, sd, sat: sat / n });
    }
    pic.push(row);
  }
  // Cellen met tekst (iets ruimer genomen) tellen niet mee.
  for (const b of textBoxes) {
    const gx0 = Math.max(0, Math.floor(b.x0 * N) - 1), gx1 = Math.min(N - 1, Math.ceil(b.x1 * N));
    const gy0 = Math.max(0, Math.floor(b.y0 * N) - 1), gy1 = Math.min(N - 1, Math.ceil(b.y1 * N));
    for (let y = gy0; y <= gy1; y++) for (let x = gx0; x <= gx1; x++) pic[y][x].ok = false;
  }
  // Grootste rechthoek van beeldcellen (histogrammethode).
  const heights = new Array(N).fill(0);
  let best = null;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) heights[x] = pic[y][x].ok ? heights[x] + 1 : 0;
    const stack = [];
    for (let x = 0; x <= N; x++) {
      const h = x < N ? heights[x] : 0;
      let start = x;
      while (stack.length && stack[stack.length - 1].h >= h) {
        const top = stack.pop();
        const area = top.h * (x - top.x);
        if (!best || area > best.area) best = { area, x0: top.x, x1: x, y1: y + 1, y0: y + 1 - top.h };
        start = top.x;
      }
      stack.push({ x: start, h });
    }
  }
  if (!best || best.area < N * N * 0.08) return null;
  const w = (best.x1 - best.x0) / N, h = (best.y1 - best.y0) / N;
  // Smalle stroken (een rand of de spiraalrug) zijn geen foto.
  if (w < 0.25 || h < 0.15) return null;
  // Een foto van een gerecht is kleurig of heeft veel detail; een tafelblad of egale achtergrond niet.
  let sd = 0, sat = 0, n = 0;
  for (let y = best.y0; y < best.y1; y++) for (let x = best.x0; x < best.x1; x++) { sd += pic[y][x].sd; sat += pic[y][x].sat; n++; }
  if (sd / n < 22 && sat / n < 45) return null;
  return { x: best.x0 / N, y: best.y0 / N, w, h };
}

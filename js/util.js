// Hulpfuncties: tekst, hoeveelheden omrekenen, tijden herkennen.

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function normalize(s) {
  return String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

export function splitLines(text) {
  return String(text ?? '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
}

export function splitTags(text) {
  return String(text ?? '').split(/[,;]/).map(t => t.trim()).filter(Boolean);
}

// Een regel die eindigt op ':' is een kopje (bijv. "Voor de saus:").
export function isHeading(line) {
  return /:\s*$/.test(line) && line.length < 60;
}

export function formatMinutes(min) {
  min = Number(min) || 0;
  if (min <= 0) return '';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} u ${m} min` : `${h} uur`;
}

export function totalTime(r) {
  return (Number(r.prepTime) || 0) + (Number(r.waitTime) || 0);
}

// ---------- Hoeveelheden omrekenen ----------

const UNICODE_FRAC = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };

// Herkent een hoeveelheid aan het begin van een regel:
// "200", "1,5", "1.5", "1/2", "1 1/2", "½", "1½", "2-3", "2 à 3"
const QTY_RE = /^(\d+\s+\d+\/\d+|\d+\/\d+|\d*[½¼¾⅓⅔⅛]|\d+(?:[.,]\d+)?)(\s*(?:-|–|à|tot)\s*(\d+(?:[.,]\d+)?|\d*[½¼¾⅓⅔⅛]))?/;

function parseNum(s) {
  s = s.trim();
  if (/^\d+\s+\d+\/\d+$/.test(s)) {
    const [w, f] = s.split(/\s+/);
    const [a, b] = f.split('/');
    return Number(w) + Number(a) / Number(b);
  }
  if (/^\d+\/\d+$/.test(s)) {
    const [a, b] = s.split('/');
    return Number(a) / Number(b);
  }
  const m = s.match(/^(\d*)([½¼¾⅓⅔⅛])$/);
  if (m) return (Number(m[1]) || 0) + UNICODE_FRAC[m[2]];
  return Number(s.replace(',', '.'));
}

export function formatNum(n) {
  if (!isFinite(n)) return '';
  const whole = Math.floor(n + 1e-9);
  const frac = n - whole;
  const fracs = [[0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾']];
  if (n < 10) {
    if (frac < 0.06) return String(whole);
    if (frac > 0.94) return String(whole + 1);
    for (const [v, sym] of fracs) {
      if (Math.abs(frac - v) < 0.06) return (whole ? whole : '') + sym;
    }
    return (Math.round(n * 10) / 10).toString().replace('.', ',');
  }
  if (n < 100) return String(Math.round(n * 2) / 2).replace('.', ',');
  if (n < 1000) return String(Math.round(n / 5) * 5);
  return String(Math.round(n / 10) * 10);
}

// Vermenigvuldigt de hoeveelheid aan het begin van een ingredientregel.
// Geeft { qty, rest } terug zodat de hoeveelheid apart opgemaakt kan worden.
export function scaleIngredient(line, factor) {
  const m = line.match(QTY_RE);
  if (!m) return { qty: '', rest: line };
  const rest = line.slice(m[0].length);
  if (factor === 1) return { qty: m[0].trim(), rest };
  const a = parseNum(m[1]) * factor;
  let qty = formatNum(a);
  if (m[3]) qty += '-' + formatNum(parseNum(m[3]) * factor);
  return { qty, rest };
}

// ---------- Tijden in stappen herkennen (voor timers) ----------

const DUR_RE = /(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|à|tot)\s*(\d+(?:[.,]\d+)?))?\s*(uur|uren|u\b|minuten|minuut|min\b|min\.|seconden|seconde|sec\b|s\b)/gi;

export function findDurations(text) {
  const out = [];
  let m;
  DUR_RE.lastIndex = 0;
  while ((m = DUR_RE.exec(text))) {
    const n = Number((m[2] || m[1]).replace(',', '.'));
    const unit = m[3].toLowerCase();
    let sec;
    if (unit.startsWith('u')) sec = n * 3600;
    else if (unit.startsWith('m')) sec = n * 60;
    else sec = n;
    if (sec > 0 && sec <= 24 * 3600) out.push({ label: m[0].trim(), seconds: Math.round(sec) });
  }
  return out;
}

export function formatClock(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = n => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

// ---------- HEIC (iPhone-foto's) ----------
// Safari opent HEIC zelf; Firefox en Chrome niet. Dan zetten we de foto eerst om naar JPEG.

async function looksLikeHeic(file) {
  if (!file || typeof file.slice !== 'function') return false;
  if (/image\/hei[cf]/i.test(file.type || '') || /\.(heic|heif)$/i.test(file.name || '')) return true;
  try {
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const brand = String.fromCharCode(...head.slice(4, 12));
    return /^ftyp(heic|heix|hevc|hevx|heim|heis|mif1|msf1)/.test(brand);
  } catch (e) { return false; }
}

export async function ensureDecodable(file) {
  if (!(await looksLikeHeic(file))) return file;
  // Kan de browser het zelf openen (Safari), dan niets doen.
  const bmp = await createImageBitmap(file).catch(() => null);
  if (bmp) { bmp.close && bmp.close(); return file; }
  const { heicTo } = await import(new URL('../vendor/heic/heic-to.js', import.meta.url).href);
  const jpeg = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.92 });
  const name = (file.name || 'foto').replace(/\.(heic|heif)$/i, '') + '.jpg';
  return new File([jpeg], name, { type: 'image/jpeg' });
}

// ---------- Foto verkleinen ----------

export async function resizeImage(file, maxSize = 1600, quality = 0.82) {
  if (file && typeof file !== 'string') file = await ensureDecodable(file);
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Afbeelding kon niet worden gelezen')); };
    img.src = url;
  });
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

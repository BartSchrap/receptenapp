// Zet de woorden die de tekstherkenning vond (met hun positie en zekerheid) om naar leesbare tekst
// in de juiste volgorde. Dit lost drie problemen op bij foto's van schermen en kookboeken:
// - kolommen of pagina's naast elkaar die als één regel werden gelezen (eerst links, dan rechts);
// - rommel uit menu's, randen, foto's en moiré (woorden met lage zekerheid vallen weg);
// - de titel: de grootste tekst bovenaan wordt de eerste regel, wat erboven staat (menu's) valt weg.

const MIN_WORD_CONF = (typeof window !== 'undefined' && window.__ocrOpts?.word) || 30;
const MIN_SEG_CONF = (typeof window !== 'undefined' && window.__ocrOpts?.seg) || 45;

function median(arr) {
  if (!arr.length) return 0;
  const a = [...arr].sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)];
}

function isWordLike(text) {
  return /[\p{L}\p{N}]/u.test(text);
}

// Regels opdelen in stukken waar een grote witruimte tussen woorden zit (kolomgrens).
function lineSegments(line) {
  const words = (line.words || []).filter(w => w.text && w.text.trim() && w.confidence >= MIN_WORD_CONF && isWordLike(w.text));
  if (!words.length) return [];
  words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
  const h = median(words.map(w => w.bbox.y1 - w.bbox.y0)) || 10;
  const segs = [];
  let cur = null;
  for (const w of words) {
    const gap = cur ? w.bbox.x0 - cur.x1 : 0;
    // Een dubbele punt hoort bij het label ervoor ("Gang : Hoofdgerecht").
    const keep = cur && (/:\s*$/.test(cur.text) || /^:/.test(w.text));
    if (!cur || (gap > h * 2.2 && !keep)) {
      cur = { x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1, words: [], confs: [] };
      segs.push(cur);
    }
    cur.words.push(w.text);
    cur.confs.push(w.confidence);
    cur.text = cur.words.join(' ');
    cur.x1 = Math.max(cur.x1, w.bbox.x1);
    cur.y0 = Math.min(cur.y0, w.bbox.y0);
    cur.y1 = Math.max(cur.y1, w.bbox.y1);
  }
  for (const s of segs) {
    s.conf = s.confs.reduce((a, b) => a + b, 0) / s.confs.length;
    s.h = s.y1 - s.y0;
    // Lettergrootte: hoogte van de woorden.
    s.size = s.h;
  }
  return segs.filter(s => {
    const letters = (s.text.match(/\p{L}/gu) || []).length;
    if (s.conf < MIN_SEG_CONF && !(letters >= 4 && s.conf >= MIN_SEG_CONF - 10)) return false;
    // Losse letters of cijfers zonder context zijn bijna altijd ruis.
    if (letters + (s.text.match(/\p{N}/gu) || []).length < 2) return false;
    return true;
  });
}

// Vindt lege stroken in een reeks intervallen [a, b].
function gaps(intervals, min) {
  const iv = [...intervals].sort((p, q) => p[0] - q[0]);
  const out = [];
  let end = iv.length ? iv[0][1] : 0;
  for (let i = 1; i < iv.length; i++) {
    if (iv[i][0] - end >= min) out.push({ at: (end + iv[i][0]) / 2, size: iv[i][0] - end });
    end = Math.max(end, iv[i][1]);
  }
  return out;
}

// Recursieve XY-snede: eerst kolommen (verticale stroken), anders blokken (horizontale stroken).
function xyCut(segs, mh, depth = 0) {
  if (segs.length <= 1 || depth > 12) return [segs];
  const vgaps = gaps(segs.map(s => [s.x0, s.x1]), mh * 2.5)
    .filter(g => segs.filter(s => s.x1 <= g.at).length >= 2 && segs.filter(s => s.x0 >= g.at).length >= 2);
  if (vgaps.length) {
    const g = vgaps.reduce((a, b) => (b.size > a.size ? b : a));
    return [
      ...xyCut(segs.filter(s => s.x1 <= g.at), mh, depth + 1),
      ...xyCut(segs.filter(s => s.x0 >= g.at), mh, depth + 1),
    ];
  }
  const hgaps = gaps(segs.map(s => [s.y0, s.y1]), mh * 0.9);
  if (hgaps.length) {
    const cuts = hgaps.map(g => g.at).sort((a, b) => a - b);
    const bands = cuts.map(() => []).concat([[]]);
    for (const s of segs) {
      const cy = (s.y0 + s.y1) / 2;
      let i = 0;
      while (i < cuts.length && cy > cuts[i]) i++;
      bands[i].push(s);
    }
    return bands.filter(b => b.length).flatMap(b => xyCut(b, mh, depth + 1));
  }
  // Eén blok: regels van boven naar beneden.
  return [[...segs].sort((a, b) => (Math.abs(a.y0 - b.y0) < mh * 0.5 ? a.x0 - b.x0 : a.y0 - b.y0))];
}

export function layoutText(data) {
  const lines = [];
  for (const block of data.blocks || []) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) lines.push(line);
    }
  }
  const segs = lines.flatMap(lineSegments);
  if (!segs.length) return '';
  const mh = median(segs.map(s => s.h)) || 12;
  const groups = xyCut(segs, mh);
  let ordered = [];
  groups.forEach((g, i) => {
    if (i > 0) ordered.push(null); // lege regel tussen blokken
    ordered.push(...g);
  });

  // Titel: de grootste tekst in het bovenste deel van de leesvolgorde.
  const real = ordered.filter(Boolean);
  const sizes = real.map(s => s.size);
  const ms = median(sizes);
  // Zoek de titel vlak voor de eerste kop "Ingrediënten" of "Bereiding" (daarboven staan vaak menu's).
  const headerIdx = real.findIndex(seg => /^(ingredi[eë]nten|ingredients|benodigdheden|bereiding|bereidingswijze|werkwijze)\b/i.test(seg.text.trim()));
  const firstPart = headerIdx > 0 ? real.slice(Math.max(0, headerIdx - 14), headerIdx) : real.slice(0, Math.max(3, Math.ceil(real.length * 0.4)));
  const titleSize = s2 => s2.size >= ms * 1.15;
  const candidates = firstPart.filter(s2 => titleSize(s2)
    && /[a-zà-ÿ]{3,}/i.test(s2.text)
    && !/(?:[A-Z][a-z]){3,}/.test(s2.text) // stijlvoorbeelden uit Word ("AaBbCc")
    && s2.conf >= 75
    && (s2.text.match(/\p{L}/gu) || []).length >= 6
    && s2.text.length <= 70
    && !/^[\d•*·+-]/.test(s2.text)
    && !/^(gang|categorie|aantal|personen|porties|bereidingstijd|voorbereiding|kooktijd|wachtt?ijd|oventijd|baktijd|totale|keuken|bron|tags?)\b/i.test(s2.text));
  // Geen grotere tekst gevonden: dan de eerste nette regel voor de kop.
  if (!candidates.length && headerIdx > 0) {
    const near = real.slice(Math.max(0, headerIdx - 6), headerIdx).filter(s2 => s2.conf >= 70 && /[a-zà-ÿ]{3,}/i.test(s2.text) && s2.text.length < 80);
    if (near.length) candidates.push(near[0]);
  }
  if (candidates.length) {
    const title = candidates.reduce((a, b) => (b.size > a.size ? b : a));
    const ti = ordered.indexOf(title);
    // Wat in de leesvolgorde voor de titel staat en er boven ligt, is meestal menu of kop van de pagina.
    ordered = ordered.filter((s, i) => !(s && i < ti && s.y1 <= title.y0 + mh * 0.3));
    // Titel over twee regels (zelfde grootte, direct eronder) samenvoegen.
    const idx = ordered.indexOf(title);
    const next = ordered[idx + 1];
    if (next && next.conf >= 75 && Math.abs(next.size - title.size) < title.size * 0.2 && next.y0 - title.y1 < title.size && !/:\s*$/.test(title.text + next.text)
      && !/^(ingredi|bereiding|benodigd|werkwijze)/i.test(next.text) && Math.abs(next.x0 - title.x0) < title.size * 3) {
      title.text += ' ' + next.text;
      ordered.splice(idx + 1, 1);
    }
    ordered.splice(ordered.indexOf(title), 1);
    ordered.unshift(title, null);
  }
  return ordered.map(s => (s ? s.text : '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

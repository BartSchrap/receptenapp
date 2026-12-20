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

// Zet tekstregels van PaddleOCR (tekst + kader + zekerheid 0..1) om naar stukken zoals lineSegments ze maakt.
const NON_LATIN_RE = /[\u0370-\u03ff\u0400-\u052f\u0590-\u06ff\u0900-\u0dff\u0e00-\u0e7f\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/g;
const STEP_NO_RE = /^\d{1,2}\s*[.):]?$/;

function paddleSegments(items) {
  const segs = items.map(it => {
    const b = it.box || {};
    // Het model kent ook Chinese en andere tekens; in Nederlandse recepten zijn dat altijd leesfouten.
    const text = String(it.text || '').replace(NON_LATIN_RE, ' ').replace(/\s+/g, ' ').trim();
    const h = b.height || 0;
    // Lettergrootte: bij PaddleOCR zegt de kaderhoogte weinig (er zit marge omheen), de breedte per teken wel.
    const size = (b.width || 0) / Math.max(4, text.replace(/\s/g, '').length);
    return { x0: b.x, y0: b.y, x1: b.x + b.width, y1: b.y + h, text, conf: (it.confidence || 0) * 100, h, size };
  });
  // Losse stapnummers ("2.") aan de tekst rechts ernaast plakken, anders vallen ze weg of komen ze in een eigen kolom.
  for (const n of segs) {
    if (!STEP_NO_RE.test(n.text)) continue;
    let best = null;
    for (const o of segs) {
      if (o === n || o.merged || STEP_NO_RE.test(o.text)) continue;
      const overlap = Math.min(n.y1, o.y1) - Math.max(n.y0, o.y0);
      const gap = o.x0 - n.x1;
      if (overlap > Math.min(n.h, o.h) * 0.5 && gap > -n.h && gap < Math.max(n.h, o.h) * 1.2 && (!best || o.x0 < best.x0)) best = o;
    }
    if (best) {
      best.text = n.text.replace(/\s*[.):]?$/, '.') + ' ' + best.text;
      best.x0 = Math.min(best.x0, n.x0);
      n.merged = true;
    }
  }
  return segs.filter(sg => {
    if (sg.merged || !sg.text || !isWordLike(sg.text)) return false;
    const letters = (sg.text.match(/\p{L}/gu) || []).length;
    if (sg.conf < MIN_SEG_CONF && !(letters >= 4 && sg.conf >= MIN_SEG_CONF - 10)) return false;
    return letters + (sg.text.match(/\p{N}/gu) || []).length >= 2;
  });
}

// Kookboekopmaak met ingrediënten in een smalle kolom links (rechts uitgelijnd) en de bereiding rechts,
// waarbij elk ingrediënt naast de zin staat waarin het gebruikt wordt. We maken daar een ingrediëntenlijst
// van en lezen de bereiding rij voor rij, zodat de zinnen compleet blijven ("Snijd 250 g champignons in plakjes.").
const QTY_LEAD = /^\s*(\d|[½¼¾⅓⅔]|een\b|één\b|half\b|halve\b|snufje\b|scheutje\b|zout\b|peper\b)/i;
const JOIN_NEXT = /(,|\ben|\bof|\bmet|gehakte|gehakt|gesneden|geraspte|gesnipperde|gemalen|gedroogde|gekookte|verse|fijne|grove|zachte|witte|rode|groene|gele|zwarte|halve)$/i;

function inlineIngredientLayout(segs) {
  const W = Math.max(...segs.map(sg => sg.x1));
  const qty = segs.filter(sg => QTY_LEAD.test(sg.text) && sg.text.length <= 45 && (sg.x1 - sg.x0) < W * 0.45);
  if (qty.length < 4) return null;
  const edge = median(qty.map(sg => sg.x1));
  const tol = W * 0.03;
  const left = segs.filter(sg => Math.abs(sg.x1 - edge) <= tol && sg.text.length <= 45 && (sg.x1 - sg.x0) < W * 0.45);
  const right = segs.filter(sg => sg.x0 >= edge - tol && sg.x0 <= edge + W * 0.06 && !left.includes(sg));
  const qtyShare = left.filter(sg => QTY_LEAD.test(sg.text)).length / left.length;
  // Rechts uitgelijnd: de linkerkanten wisselen sterk, de rechterkanten niet.
  const spread = Math.max(...left.map(sg => sg.x0)) - Math.min(...left.map(sg => sg.x0));
  if (left.length < 4 || right.length < 4 || qtyShare < 0.6 || spread < tol * 2) return null;

  const top = Math.min(...left.map(sg => sg.y0), ...right.map(sg => sg.y0));
  const bottom = Math.max(...left.map(sg => sg.y1), ...right.map(sg => sg.y1));
  const lh = median(right.map(sg => sg.y1 - sg.y0)) || 20;
  const byY = arr => [...arr].sort((p, q) => p.y0 - q.y0);

  // Titel: de grootste tekst boven het recept.
  const above = segs.filter(sg => sg.y1 <= top + lh * 0.5 && (sg.text.match(/\p{L}/gu) || []).length >= 5 && sg.conf >= 60);
  const title = above.length ? above.reduce((p, q) => (q.size > p.size ? q : p)) : null;

  // Ingrediënten: een regel zonder hoeveelheid hoort bij de vorige als die op een bijvoeglijk woord eindigt.
  const ingredients = [];
  for (const sg of byY(left)) {
    const prev = ingredients[ingredients.length - 1];
    if (prev && !QTY_LEAD.test(sg.text) && JOIN_NEXT.test(prev.trim())) ingredients[ingredients.length - 1] = prev + ' ' + sg.text;
    else ingredients.push(sg.text);
  }

  // Bereiding: rij voor rij, links en rechts samen.
  const rows = [];
  for (const sg of byY([...left, ...right])) {
    const cy = (sg.y0 + sg.y1) / 2;
    const row = rows.find(r => Math.abs(r.cy - cy) < lh * 0.5);
    if (row) row.items.push(sg); else rows.push({ cy, items: [sg] });
  }
  rows.sort((p, q) => p.cy - q.cy);
  const lines = rows.map(r => r.items.sort((p, q) => p.x0 - q.x0).map(sg => sg.text).join(' '));

  // Wat onder het recept staat (tips, paginanummer) gaat mee als losse tekst.
  const below = byY(segs.filter(sg => sg.y0 >= bottom && !left.includes(sg) && !right.includes(sg))).map(sg => sg.text);
  return [title ? title.text : '', '', 'Ingrediënten', ...ingredients.map(t => t.replace(/[.,;]$/, '')), '', 'Bereiding', ...lines, ...(below.length ? ['', ...below] : [])]
    .join('\n').trim();
}

const LABEL_WORDS = /^(gang|categorie|aantal|personen|porties|bereidingstijd|voorbereiding|voorbereiden|bereiden|kooktijd|wachtt?ijd|oventijd|baktijd|totale?|keuken|bron|tags?|tijd|moeilijkheid)\b/i;

export function layoutText(data) {
  let segs;
  if (data.paddle) {
    segs = paddleSegments(data.paddle);
  } else {
    const lines = [];
    for (const block of data.blocks || []) {
      for (const para of block.paragraphs || []) {
        for (const line of para.lines || []) lines.push(line);
      }
    }
    segs = lines.flatMap(lineSegments);
  }
  if (!segs.length) return '';
  const inline = inlineIngredientLayout(segs);
  if (inline) return inline;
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
  const headerIdx = real.findIndex(seg => /^(ingr[eé]di\S?nten|ingredients|benodigdheden|bereiding|bereidingswijze|werkwijze)\b/i.test(seg.text.trim()));
  const firstPart = headerIdx > 0 ? real.slice(Math.max(0, headerIdx - 20), headerIdx) : real.slice(0, Math.max(3, Math.ceil(real.length * 0.4)));
  const titleSize = s2 => s2.size >= ms * 1.15;
  const candidates = firstPart.filter(s2 => titleSize(s2)
    && /[a-zà-ÿ]{3,}/i.test(s2.text)
    && !/(?:[A-Z][a-z]){3,}/.test(s2.text) // stijlvoorbeelden uit Word ("AaBbCc")
    && s2.conf >= 60
    && (s2.text.match(/\p{L}/gu) || []).length >= 6
    && s2.text.length <= 70
    && !/^[\d•*·+-]/.test(s2.text)
    && !LABEL_WORDS.test(s2.text));
  // Geen grotere tekst gevonden: dan de eerste nette regel voor de kop.
  if (!candidates.length && headerIdx > 0) {
    const near = real.slice(Math.max(0, headerIdx - 6), headerIdx).filter(s2 => s2.conf >= 70 && /[a-zà-ÿ]{3,}/i.test(s2.text) && s2.text.length < 80 && !/^[:\d•*·+-]/.test(s2.text) && !LABEL_WORDS.test(s2.text));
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

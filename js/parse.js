// Omzetten van tekst, webpagina's en gestructureerde data naar een recept.
// Alles in dit bestand werkt zonder internet en zonder externe diensten.

// Engelse of afwijkende categorieën omzetten naar de categorieën van de app.
const CATEGORY_MAP = [
  [/ontbijt|breakfast|brunch/, 'Ontbijt'],
  [/lunch/, 'Lunch'],
  [/voorgerecht|starter|appetizer|entree|amuse/, 'Voorgerecht'],
  [/soep|soup/, 'Soep'],
  [/salade|salad/, 'Salade'],
  [/hoofdgerecht|main|dinner|diner|avondeten/, 'Hoofdgerecht'],
  [/bijgerecht|side/, 'Bijgerecht'],
  [/nagerecht|dessert|toetje/, 'Nagerecht'],
  [/gebak|taart|cake|baking|koek|cookie|pie/, 'Gebak'],
  [/brood|bread/, 'Brood'],
  [/snack|borrel|hapje/, 'Snack'],
  [/saus|sauce|dip|dressing/, 'Saus'],
  [/drank|drink|cocktail|smoothie/, 'Drank'],
];
// ---------- Hulpjes ----------

function decodeEntities(s) {
  if (!s || !/[&<]/.test(s)) return s || '';
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${s}`, 'text/html');
  // Regeleinden behouden bij <br> en blokken.
  doc.querySelectorAll('br').forEach(b => b.replaceWith('\n'));
  doc.querySelectorAll('p,li,div').forEach(b => b.append('\n'));
  return doc.body.textContent || '';
}

function clean(s) {
  return decodeEntities(String(s ?? '')).replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

function oneLine(s) {
  return clean(s).replace(/\n+/g, ' ').trim();
}

// ISO 8601-duur (PT1H30M, P0DT0H45M) naar minuten.
export function isoToMinutes(s) {
  if (!s) return null;
  if (typeof s === 'number') return s;
  const m = String(s).match(/P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+)S)?)?/i);
  if (!m || !m[0] || m[0] === 'P') {
    const plain = parseDutchDuration(String(s));
    return plain || null;
  }
  const min = (Number(m[1]) || 0) * 1440 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0) + Math.round((Number(m[4]) || 0) / 60);
  return min || null;
}

// "1 uur en 15 minuten", "45 min", "1,5 uur", "1u30" naar minuten.
export function parseDutchDuration(s) {
  s = String(s || '').toLowerCase();
  let total = 0;
  let found = false;
  const hm = s.match(/(\d+)\s*u(?:ur)?\s*(\d{1,2})\b(?!\s*(?:min|m\b))/);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
  const re = /(\d+(?:[.,]\d+)?)\s*(dagen|dag|uur|uren|u\b|hours?|hrs?|h\b|minuten|minuut|min\.?|mins?|m\b)/g;
  let m;
  while ((m = re.exec(s))) {
    const n = Number(m[1].replace(',', '.'));
    const u = m[2];
    found = true;
    if (u.startsWith('dag')) total += n * 1440;
    else if (/^(uur|uren|u|h)/.test(u)) total += n * 60;
    else total += n;
  }
  return found ? Math.round(total) : 0;
}

function firstNumber(s) {
  const m = String(s ?? '').match(/(\d+(?:[.,]\d+)?)/);
  return m ? Number(m[1].replace(',', '.')) : null;
}

function yieldToServings(y) {
  if (Array.isArray(y)) {
    // Vaak ["4", "4 personen"]: neem de meest beschrijvende.
    const withText = y.find(v => /[a-z]/i.test(String(v)));
    y = withText ?? y[0];
  }
  if (y == null || y === '') return { servings: null, servingsUnit: '' };
  const s = oneLine(y);
  const n = firstNumber(s);
  let unit = s.replace(/^[^\d]*\d+(?:[.,]\d+)?(?:\s*(?:-|–|à|tot)\s*\d+)?\s*/, '').trim().toLowerCase();
  if (!unit || /^(servings?|porties?|portions?|people|persons?|pers\.?|personen|serves)$/.test(unit)) unit = 'personen';
  if (/^(stuks?|pieces?)$/.test(unit)) unit = 'stuks';
  return { servings: n ? Math.round(n) : null, servingsUnit: unit.slice(0, 30) };
}

function mapCategory(c) {
  if (Array.isArray(c)) c = c[0];
  c = oneLine(c);
  if (!c) return '';
  const key = c.toLowerCase();
  for (const [re, nl] of CATEGORY_MAP) if (re.test(key)) return nl;
  return c.charAt(0).toUpperCase() + c.slice(1);
}

function imageUrl(img) {
  if (!img) return '';
  if (typeof img === 'string') return img;
  if (Array.isArray(img)) {
    // Kies de grootste als er afmetingen bij staan, anders de eerste.
    const objs = img.map(i => (typeof i === 'string' ? { url: i } : i)).filter(i => i && (i.url || i.contentUrl));
    if (!objs.length) return '';
    objs.sort((a, b) => (Number(b.width) || 0) - (Number(a.width) || 0));
    return objs.length ? (objs[0].url || objs[0].contentUrl) : '';
  }
  return img.url || img.contentUrl || (img['@id'] && /^https?:[^#]+$/.test(img['@id']) ? img['@id'] : '');
}

function instructionsToSteps(ins) {
  const out = [];
  const walk = (node, depth = 0) => {
    if (!node) return;
    if (typeof node === 'string') {
      // Soms is alles één lange string met regeleinden of nummers.
      splitStepText(clean(node)).forEach(s => out.push(s));
      return;
    }
    if (Array.isArray(node)) { node.forEach(n => walk(n, depth)); return; }
    const type = [].concat(node['@type'] || []).join(' ');
    if (/HowToSection/i.test(type) || (node.itemListElement && !node.text)) {
      const name = oneLine(node.name);
      if (name) out.push(name.replace(/:?\s*$/, ':'));
      walk(node.itemListElement, depth + 1);
      return;
    }
    const text = clean(node.text || node.description || node.name || '');
    if (text) splitStepText(text).forEach(s => out.push(s));
  };
  walk(ins);
  return out.filter(Boolean);
}

function splitStepText(text) {
  const lines = text.split(/\n+/).map(l => l.trim()).filter(Boolean);
  if (lines.length > 1) return lines.map(stripStepNumber);
  // "1. Doe dit. 2. Doe dat." in één regel
  const parts = text.split(/\s(?=(?:stap\s*)?\d{1,2}[.)]\s+[A-ZÀ-Ý])/i);
  return parts.map(stripStepNumber).filter(Boolean);
}

const STEP_NUM_RE = /^\s*(?:stap|step)?\s*\d{1,2}\s*[.):-]\s*/i;
function stripStepNumber(s) { return s.replace(STEP_NUM_RE, '').trim(); }

function keywordsToTags(k, exclude = []) {
  if (!k) return [];
  const list = Array.isArray(k) ? k : String(k).split(/[,;]/);
  const ex = new Set(exclude.map(x => String(x).toLowerCase()));
  const tags = [];
  for (const t of list) {
    const v = oneLine(t).toLowerCase();
    if (v && v.length <= 30 && !ex.has(v) && !tags.includes(v)) tags.push(v);
    if (tags.length >= 8) break;
  }
  return tags;
}

// ---------- Schema.org Recipe (JSON-LD) ----------

function findRecipeNodes(data, out = []) {
  if (!data || typeof data !== 'object') return out;
  if (Array.isArray(data)) { data.forEach(d => findRecipeNodes(d, out)); return out; }
  const type = [].concat(data['@type'] || []);
  if (type.some(t => /(^|\/)Recipe$/i.test(String(t)))) out.push(data);
  if (data['@graph']) findRecipeNodes(data['@graph'], out);
  if (data.mainEntity) findRecipeNodes(data.mainEntity, out);
  if (data.itemListElement && !type.some(t => /Recipe/i.test(t))) findRecipeNodes(data.itemListElement, out);
  if (data.item) findRecipeNodes(data.item, out);
  return out;
}

export function recipeFromSchema(node, pageUrl = '') {
  const { servings, servingsUnit } = yieldToServings(node.recipeYield ?? node.yield);
  const prep = isoToMinutes(node.prepTime);
  const cook = isoToMinutes(node.cookTime);
  const total = isoToMinutes(node.totalTime);
  let prepTime = prep;
  let waitTime = cook;
  if (!prep && !cook && total) prepTime = total;
  else if (total && prep && !cook && total > prep) waitTime = total - prep;
  const category = mapCategory(node.recipeCategory);
  const cuisine = oneLine([].concat(node.recipeCuisine || [])[0] || '');
  const img = imageUrl(node.image);
  const steps = instructionsToSteps(node.recipeInstructions);
  const oven = { ovenTemp: '' };
  extractMeta(steps.filter(st => /oven|°|graden/i.test(st)), oven);
  return {
    title: oneLine(node.name || node.headline),
    description: oneLine(node.description).slice(0, 4000),
    ingredients: [].concat(node.recipeIngredient || node.ingredients || []).map(oneLine).filter(Boolean),
    steps,
    equipment: [].concat(node.tool || []).map(t => oneLine(typeof t === 'object' ? (t.name || '') : t)).filter(Boolean),
    ovenTemp: oven.ovenTemp || '',
    servings,
    servingsUnit: servingsUnit || 'personen',
    prepTime: prepTime || null,
    waitTime: waitTime || null,
    category,
    cuisine,
    tags: keywordsToTags(node.keywords, [category, cuisine]),
    source: pageUrl || (typeof node.url === 'string' ? node.url : ''),
    _imageUrl: img ? absoluteUrl(img, pageUrl) : '',
  };
}

function absoluteUrl(u, base) {
  try { return new URL(u, base || undefined).href; } catch (e) { return u; }
}

// Zoekt een recept in de HTML van een webpagina.
// Geeft { recipe, text } terug: recipe als er gestructureerde data is, anders alleen de leesbare tekst.
export function parseHtml(html, pageUrl = '') {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const nodes = [];
  doc.querySelectorAll('script[type="application/ld+json"]').forEach(s => {
    try {
      // Sommige sites zetten ongeldige tekens of meerdere objecten in één blok.
      const raw = s.textContent.trim().replace(/[\u0000-\u001f]+/g, ' ');
      findRecipeNodes(JSON.parse(raw), nodes);
    } catch (e) { /* ongeldige JSON overslaan */ }
  });
  if (nodes.length) {
    // Kies het recept met de meeste ingrediënten (sommige pagina's tonen ook gerelateerde recepten).
    nodes.sort((a, b) => [].concat(b.recipeIngredient || []).length - [].concat(a.recipeIngredient || []).length);
    const recipe = recipeFromSchema(nodes[0], pageUrl);
    if (recipe.title && (recipe.ingredients.length || recipe.steps.length)) return { recipe, text: '' };
  }
  const micro = parseMicrodata(doc, pageUrl);
  if (micro) return { recipe: micro, text: '' };
  const ogImage = doc.querySelector('meta[property="og:image"]')?.content || '';
  let text = htmlToText(doc);
  // Ingekorte samenvatting ("... met …") die meteen voluit herhaald wordt: weg.
  const tl = text.split('\n');
  text = tl.filter((l, i) => !(/(…|\.\.\.)$/.test(l) && l.length > 60 && (tl[i + 1] || '').startsWith(l.replace(/\s*(…|\.\.\.)$/, '')))).join('\n');
  // Paginatitel (h1) bovenaan, als die buiten het artikel stond.
  const h1 = oneLine(doc.querySelector('h1')?.textContent || '');
  if (h1 && h1.length < 90 && !text.slice(0, 300).includes(h1)) text = h1 + '\n\n' + text;
  return { recipe: null, text, imageUrl: ogImage ? absoluteUrl(ogImage, pageUrl) : '', title: oneLine(doc.querySelector('meta[property="og:title"]')?.content || doc.title) };
}

function parseMicrodata(doc, pageUrl) {
  const scope = doc.querySelector('[itemtype*="schema.org/Recipe" i]');
  if (!scope) return null;
  const prop = name => [...scope.querySelectorAll(`[itemprop="${name}"]`)];
  const val = el => el.getAttribute('content') || el.getAttribute('datetime') || el.getAttribute('src') || el.textContent;
  const node = {
    name: prop('name')[0] && val(prop('name')[0]),
    description: prop('description')[0] && val(prop('description')[0]),
    recipeIngredient: [...prop('recipeIngredient'), ...prop('ingredients')].map(val),
    recipeInstructions: prop('recipeInstructions').map(el => {
      const steps = el.querySelectorAll('li');
      return steps.length ? [...steps].map(li => li.textContent) : val(el);
    }).flat(),
    recipeYield: prop('recipeYield')[0] && val(prop('recipeYield')[0]),
    prepTime: prop('prepTime')[0] && val(prop('prepTime')[0]),
    cookTime: prop('cookTime')[0] && val(prop('cookTime')[0]),
    totalTime: prop('totalTime')[0] && val(prop('totalTime')[0]),
    recipeCategory: prop('recipeCategory')[0] && val(prop('recipeCategory')[0]),
    recipeCuisine: prop('recipeCuisine')[0] && val(prop('recipeCuisine')[0]),
    image: prop('image')[0] && val(prop('image')[0]),
  };
  const r = recipeFromSchema(node, pageUrl);
  return r.title && r.ingredients.length ? r : null;
}

// Leesbare tekst uit een HTML-document, met regeleinden bij blokken.
export function htmlToText(doc) {
  const body = (doc.querySelector('article') || doc.querySelector('main') || doc.body);
  if (!body) return '';
  const clone = body.cloneNode(true);
  clone.querySelectorAll('script,style,noscript,nav,footer,header,aside,form,iframe,svg,button').forEach(e => e.remove());
  clone.querySelectorAll('br').forEach(b => b.replaceWith('\n'));
  clone.querySelectorAll('p,li,div,h1,h2,h3,h4,h5,h6,tr,section,article,dt,dd').forEach(b => { b.prepend('\n'); b.append('\n'); });
  return clone.textContent.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- Vrije tekst (plakken, OCR, documenten) ----------

const SECTION_PATTERNS = [
  ['ingredients', /^(ingredi[eë]nten(lijst)?|ingredients?|benodigdheden|benodigd|wat heb je nodig|wat moet je hebben|wat je nodig hebt|wat (je|we) nodig hebben|dit heb je nodig|je hebt nodig|nodig|boodschappen(lijst(je)?)?|zutaten)\b/i],
  ['steps', /^((voor)?bereiding(swijze|sinstructies)?|kookinstructies|werkwijze|instructies?|instructions?|directions?|method(e)?|aanpak|stappen(plan)?|preparation|zo maak je (het|'t)|zo maak je dit|hoe maak je (het|dit)|aan de slag|bereiden|recept|zubereitung|zo doe je (het|dat)|zo bereid je (het|dit)|wat (je|we) gaan doen|wat je gaat doen|zo ga je (te werk|aan de slag)|zo pak je het aan|klaarmaken|en nu koken|aan het fornuis|kookwijze|stap voor stap)\b/i],
  ['variations', /^(tips?|variaties?|variatie|variations?|variant(en)?|serveertips?|serveersuggesties?|tip van de kok|combinatietips?|wijntips?|wijnadvies|drankadvies|drankje erbij|lekker met|lekker erbij|variëren|varieer|ook lekker)\b/i],
  ['notes', /^(notities?|notes?|opmerkingen?|bewaren|bewaartips?|houdbaarheid|invriezen|vooruit (maken|werken)|voorbereiden en bewaren|achtergrond(info)?|bereidingstips?|kooktips?|weetjes?|wist je dat|goed om te weten)\b/i],
  ['skip', /^(voedingswaarden?( per (portie|persoon|100 ?g(ram)?))?|voedingsinformatie|nutrition( facts)?)$/i],
];
// Kopjes voor keukengerei. "Dit heb je nodig" na een ingrediëntenlijst betekent keukengerei.
const EQUIPMENT_RE = /^(keukengerei|keukenspullen|materialen|materiaal|gereedschap|apparatuur|hulpmiddelen|benodigdheden|dit heb je (ook )?nodig|wat heb je (ook )?nodig|je hebt (ook )?nodig|ook nodig|verder nodig|extra nodig|nodig)\b/i;
// Notitie met het label en de tekst op één regel ("Bereidingstip: laat de kip langer marineren").
const INLINE_NOTE_RE = /^(achtergrond(info)?|bereidingstips?|kooktips?|tip|weetje|wist je dat|bewaartip|serveertip|variatietip)\s*:\s*\S/i;

// Kopwoorden die ook met OCR-foutjes ("lngrediënten", "Bereidlng") nog herkend worden.
const FUZZY_HEADERS = [
  ['ingredients', ['ingredienten', 'ingredients', 'ingredient', 'benodigdheden', 'boodschappen', 'boodschappenlijst']],
  ['steps', ['bereiding', 'bereidingswijze', 'voorbereidingswijze', 'werkwijze', 'instructies', 'kookinstructies', 'instructions', 'directions', 'preparation', 'methode']],
  ['variations', ['variaties', 'serveertips']],
  ['notes', ['notities', 'opmerkingen']],
];

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 99;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// Maakt van een (OCR-)woord een vergelijkbare vorm: kleine letters, zonder accenten en typische verwisselingen.
function headerWord(w) {
  return w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/^[l1|!]/, m => 'i')
    .replace(/[1|!]/g, 'i').replace(/0/g, 'o').replace(/5/g, 's').replace(/rn/g, 'm')
    .replace(/[^a-z]/g, '');
}

function fuzzySection(l) {
  const m = l.match(/^(\S+)\s*(.*)$/);
  if (!m) return null;
  const word = headerWord(m[1]);
  if (word.length < 6) return null;
  for (const [name, words] of FUZZY_HEADERS) {
    for (const w of words) {
      const cand = headerWord(w);
      // Met "(2 personen)" erachter is het vrijwel zeker een kop, dan mag de leesfout groter zijn.
      const loose = /\(?\s*\d*\s*(personen|pers\b|porties)/i.test(m[2]);
      if (editDistance(word, cand) <= Math.floor(cand.length / (loose ? 4 : 6))) return { name, rest: m[2].replace(/^[\s:.-]+/, '') };
    }
  }
  return null;
}

// Eigen kopnamen uit de instellingen: { ingredients: [...], steps: [...] }.
let customHeaders = [];
function plain(s) {
  return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function setCustomHeaders(h) {
  customHeaders = [];
  for (const name of ['ingredients', 'steps', 'variations', 'notes']) {
    for (const w of (h && h[name]) || []) { const p = plain(w); if (p) customHeaders.push([name, p]); }
  }
}

function sectionOf(line) {
  // Opsommingstekens, hekjes en losse OCR-tekens voor het kopwoord negeren ("e Ingrediënten", "# Bereiding").
  const l = line.replace(/^[#*\s]+/, '').replace(/[*_]+/g, '').replace(/^(?:[-•·▪●○◦«»°+>|=~]|[eo](?=\s))\s*/, '').replace(/[\s:;.,|_-]+$/, '').trim();
  if (!l || l.length > 45) return null;
  const okRest = rest => !rest || /^(voor|for|\(|:)/i.test(rest) || rest.length < 25;
  for (const [name, re] of SECTION_PATTERNS) {
    if (re.test(l)) {
      // "Ingrediënten voor 4 personen:" is een kop; "Ingrediënten mengen en..." niet.
      const rest = l.replace(re, '').replace(/^[\s:.-]+/, '');
      if (okRest(rest)) return { name, rest };
    }
  }
  const pl = plain(l);
  for (const [name, p] of customHeaders) {
    if (pl === p || pl.startsWith(p + ' ')) {
      const rest = pl.slice(p.length).trim();
      if (okRest(rest)) return { name, rest };
    }
  }
  const f = fuzzySection(l);
  if (f && (!f.rest || /^(voor|for|\(|\d*\s*personen)/i.test(f.rest))) return f;
  return null;
}

const UNIT_WORDS = 'g|gr|gram|kg|kilo|mg|ml|cl|dl|l|liter|el|tl|eetlepels?|theelepels?|eetl|theel|kopjes?|kop|cups?|tbsp|tsp|tablespoons?|teaspoons?|oz|lb|snufje|snuf|scheutje|scheut|takje|takjes|teentjes?|tenen|teen|stuks?|st|blik|blikje|blikken|pakje|pakken|pak|zakje|zak|bosje|bos|handvol|plakjes?|plakken|sneetjes?|bol|bollen|stengels?|blaadjes?|potje|pot|beker|bekertje|glas|mespunt|druppels?|knoflookteentjes?';
const QTY_START_RE = new RegExp(`^\\s*(?:[-–—•*·▪●○]\\s*)?(?:\\d+(?:[.,/]\\d+)?|[½¼¾⅓⅔⅛]|een|één|twee|drie|vier|vijf|zes|half|halve|paar|enkele)\\s*(?:-|–|à|tot)?\\s*\\d*\\s*(?:${UNIT_WORDS})?\\b`, 'i');
const UNIT_ONLY_RE = new RegExp(`^\\s*(?:${UNIT_WORDS})\\b`, 'i');
const BULLET_RE = /^\s*(?:[-–—•*·▪●○◦«»°+>✓✔■□]|[eo](?=\s+\S)|[.,:;](?=\s+\S))\s*(?=\S)/;
const NUMBERED_RE = /^\s*(?:stap|step)?\s*(\d{1,2})\s*[.):](?:\s+\S|(?=[A-Za-zÀ-ÿ]))/i;

// Gebiedende wijs waarmee bereidingsstappen meestal beginnen.
const STEP_VERB_RE = /^(?:\d{1,2}\s*[.)]\s*)?(snijd|snij|verhit|bak|kook|voeg|meng|roer|doe|giet|schenk|laat|breng|schil|rasp|hak|pel|verwarm|zet|leg|strooi|bestrooi|besprenkel|serveer|klop|kneed|rol|vul|schep|haal|spoel|was|dep|fruit|stoof|smelt|blancheer|pureer|mix|zeef|week|marineer|verdeel|garneer|proef|bedek|dek|draai|keer|prik|rooster|grill|gril|frituur|wok|maak|neem|plaats|pers|kruid|wrijf|vet|bekleed|snipper|plet|prak|stamp|bind|schuif|controleer|bewaar|zeef|halveer|ontdooi|wikkel|spatel|smeer|giet|gaar|trek|kluts|spuit|steek|bestrijk|ris|droog|wassen|snijden|koken|bakken|mengen|toevoegen|verwarmen|heat|add|mix|stir|cook|bake|chop|slice|place|put|serve|combine|preheat|whisk|pour|bring|let|season|remove|transfer|cut|fry|boil|simmer|drain|spread|sprinkle)\b/i;

function looksLikeIngredient(line) {
  if (line.length > 90) return false;
  if (STEP_VERB_RE.test(line) && !QTY_START_RE.test(line)) return false;
  if (NUMBERED_RE.test(line) && line.length > 60) return false;
  if (BULLET_RE.test(line)) return true;
  if (QTY_START_RE.test(line) && !/[.!?]\s+\S/.test(line)) return true;
  if (/\b(naar smaak|snuf(je)?|peper en zout|zout en peper|om te bakken|voor erbij)\b/i.test(line) && line.length < 50) return true;
  return false;
}

function looksLikeStep(line) {
  return line.length > 50 || /[.!]$/.test(line) || NUMBERED_RE.test(line) || STEP_VERB_RE.test(line);
}

// Regels samenvoegen die door OCR of opmaak middenin een zin zijn afgebroken.
function joinWrapped(lines, kind) {
  const out = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const prev = out[out.length - 1];
    if (prev !== undefined) {
      const isNewItem = NUMBERED_RE.test(line) || BULLET_RE.test(line) || /:\s*$/.test(prev);
      if (kind === 'steps' && !isNewItem && !/[.!?:)]$/.test(prev) && /^[a-zà-ÿ(,0-9½¼¾⅓⅔]/.test(line)) {
        out[out.length - 1] = (prev.endsWith('-') ? prev.slice(0, -1) : prev + ' ') + line;
        continue;
      }
      if (kind === 'ingredients' && !isNewItem && /^[a-zà-ÿ(,]/.test(line) && !QTY_START_RE.test(line) && prev.length < 60 && /[,(]$|\b(en|of|met|in)$/.test(prev)) {
        out[out.length - 1] = prev + ' ' + line;
        continue;
      }
    }
    out.push(line);
  }
  return out;
}

// Splits stappen op als er genummerde stappen in een doorlopende tekst staan.
function splitNumberedSteps(lines) {
  const joined = lines.join('\n');
  if (!/(^|\n)\s*(?:stap\s*)?1\s*[.):]/i.test(joined)) return lines;
  // Nummers 1, 2, 3... zonder gaten: die nummering klopt, dus niet ook nog op werkwoorden splitsen.
  const nums = lines.map(l => l.match(NUMBERED_RE)).filter(Boolean).map(m => Number(m[1]));
  const trusted = nums.length >= 3 && nums.every((n, i) => n === i + 1);
  const out = [];
  for (const l of lines) {
    // Een nieuwe zin met een werkwoord vooraan is ook een nieuwe stap (stapnummer weggevallen bij het lezen).
    if (NUMBERED_RE.test(l) || /:\s*$/.test(l) || !out.length || (!trusted && /^[A-Z]/.test(l) && STEP_VERB_RE.test(l))) out.push(l);
    else out[out.length - 1] += ' ' + l;
  }
  return out;
}

// Soorten tijd. Actief: je bent zelf bezig. Wachten: het gerecht staat (marineren, oven, rijzen, stoven...).
export const TIME_WORDS = {
  active: ['voorbereiden', 'voorbereiding', 'voorbereidingstijd', 'voorbereidingsduur', 'bereiden', 'bereiding', 'bereidingstijd', 'bereidingsduur',
    'actieve tijd', 'actief', 'werktijd', 'hands-on', 'handelingstijd', 'kooktijd', 'koken', 'snijden', 'prep time', 'prep', 'preparation time', 'active time'],
  wait: ['marineren', 'marineertijd', 'wachten', 'wachttijd', 'wachtijd', 'rusten', 'rusttijd', 'laten rusten', 'rijzen', 'rijstijd', 'rijtijd', 'laten rijzen',
    'oventijd', 'in de oven', 'oven', 'baktijd', 'bakken', 'stoven', 'stooftijd', 'sudderen', 'suddertijd', 'garen', 'gaartijd', 'nagaren',
    'afkoelen', 'koelen', 'koeltijd', 'koelkast', 'opstijven', 'opstijftijd', 'laten staan', 'weken', 'weektijd', 'trekken', 'laten trekken', 'intrekken',
    'inwerken', 'invriezen', 'vriezer', 'pekelen', 'fermenteren', 'ontdooien', 'cook time', 'cooking time', 'baking time', 'resting time', 'chill time', 'marinating'],
  total: ['totaal', 'totale tijd', 'totale bereidingstijd', 'total', 'total time', 'klaar in', 'tijd totaal'],
};
const TIME_LABELS = Object.entries(TIME_WORDS).flatMap(([kind, ws]) => ws.map(w => [kind, w])).sort((a, b) => b[1].length - a[1].length);
const DUR_RE = /\d+([.,]\d+)?\s*(dagen|dag|uur|uren|u|hours?|hrs?|h|minuten|minuut|min|mins|m)\b/;

// Herkent "Voorbereiden 15 minuten", "Tijd marineren: 2 uur", "25 min bereiden", "Oventijd 1 uur".
function timeOf(line) {
  const l = line.toLowerCase().replace(/[^a-z0-9à-ÿ:.,\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  if (l.length > 50 || !DUR_RE.test(l)) return null;
  const words = l.replace(/^(tijd|duur)\s*:?\s*/, '');
  for (const [kind, w] of TIME_LABELS) {
    const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const before = new RegExp(`^${esc}\\s*(tijd)?\\s*:?\\s*(ca\\.?|circa|ongeveer|±)?\\s*\\d`);
    const after = new RegExp(`^(ca\\.?|circa|ongeveer|±)?\\s*\\d+([.,]\\d+)?\\s*\\S+(\\s*(en\\s*)?\\d+\\s*\\S+)?\\s*${esc}\\s*$`);
    if (before.test(words) || after.test(words)) {
      const minutes = parseDutchDuration(words);
      if (minutes) return { kind, minutes };
    }
  }
  return null;
}

function extractMeta(lines, r) {
  const rest = [];
  for (const line of lines) {
    const l = line.toLowerCase();
    let used = false;
    let m;
    // "(Op basis van 4 personen)" onder de ingrediëntenkop, "445 kcal", of alleen "hoofdgerecht".
    if (l.length < 45 && (m = l.match(/^\(?\s*(?:op basis van|voor)\s+(\d+)\s+(?:personen|porties)\s*\)?$/))) {
      if (!r.servings) r.servings = Number(m[1]);
      continue;
    }
    if (/^\d+\s*(kcal|calorie[eë]n|kj)$/.test(l)) continue;
    // Voedingswaarden ("eiwit 30 g", "energie: 445 kcal") en knoppen of beoordelingen van een website.
    if (l.length < 40 && /^(energie|calorie[eë]n|eiwit(ten)?|koolhydraten|waarvan suikers|suikers?|vet|verzadigd vet|vezels|zout|natrium)\s*:?\s*[\d.,]+\s*(g|gram|mg|kcal|kj)?$/.test(l)) continue;
    if (l.length < 40 && /^(bewaar recept|recept bewaren|print|printen|deel|delen|\d+([.,]\d)?\s*\(\d+\)|\d+\s*(beoordelingen|reviews|keer bewaard|reacties))$/.test(l)) continue;
    if (l.length < 25 && (m = l.match(/^(vegetarisch|veggie|veganistisch|vegan|plantaardig|glutenvrij|lactosevrij|zuivelvrij|notenvrij|eivrij)$/))) {
      const d = { vegetarisch: 'Vegetarisch', veggie: 'Vegetarisch', veganistisch: 'Veganistisch', vegan: 'Veganistisch', plantaardig: 'Veganistisch', glutenvrij: 'Glutenvrij', lactosevrij: 'Lactosevrij', zuivelvrij: 'Lactosevrij', notenvrij: 'Notenvrij', eivrij: 'Eivrij' }[m[1]];
      r.diet = r.diet || [];
      if (!r.diet.includes(d)) r.diet.push(d);
      continue;
    }
    if (!r.category && /^(ontbijt|brunch|lunch|voorgerecht|hoofdgerecht|bijgerecht|nagerecht|dessert|soep|salade|snack|tussendoortje|borrelhapje|bakken|gebak)$/.test(l)) { r.category = mapCategory(l); continue; }
    if (!r.servings && (m = l.match(/(?:^|\b)(?:voor|serves|porties?|aantal\s*personen|personen|yield|makes|opbrengst)\s*:?\s*(\d+)(?:\s*(?:-|–|à|tot)\s*\d+)?\s*([a-z]+)?/)) && l.length < 60) {
      r.servings = Number(m[1]);
      const unit = (m[2] || '').replace(/^(pers|persons?|people|servings?|porties?)$/, 'personen');
      r.servingsUnit = unit && !/^(min|minuten|uur)$/.test(unit) ? unit : 'personen';
      used = l.length < 40 && !sectionOf(line);
    } else if (!r.servings && (m = l.match(/^(\d+)\s*(personen|porties|pers\.?|stuks|servings)\b/)) && l.length < 40) {
      r.servings = Number(m[1]);
      r.servingsUnit = /stuks/.test(m[2]) ? 'stuks' : 'personen';
      used = true;
    }
    // Losse regel met alleen een tijd ("30 min", "1 uur 15 min") is de bereidingstijd.
    if (!used && !r._active && l.length < 25 && /^[^a-z0-9]*\d+([.,]\d+)?\s*(min(uten|uut|\.)?|m|uur|u|hr|hours?)\b(\s*(en\s*)?\d+\s*(min(uten)?|m)\b)?[^a-z0-9]*$/.test(l)) {
      r._active = parseDutchDuration(l) || 0; used = !!r._active;
    }
    if (!used && !r.difficulty && (m = l.match(/^(moeilijkheid(sgraad)?|niveau|difficulty)\s*:?\s*(makkelijk|eenvoudig|simpel|gemiddeld|normaal|moeilijk|uitdagend|easy|medium|hard)\b/))) {
      r.difficulty = /makkelijk|eenvoudig|simpel|easy/.test(m[3]) ? 'Makkelijk' : /moeilijk|uitdagend|hard/.test(m[3]) ? 'Uitdagend' : 'Gemiddeld';
      used = true;
    }
    if (l.length < 80) {
      const t = timeOf(line);
      if (t) {
        if (t.kind === 'active') r._active = (r._active || 0) + t.minutes;
        else if (t.kind === 'wait') r._wait = (r._wait || 0) + t.minutes;
        else if (!r._totalTime) r._totalTime = t.minutes;
        used = true;
      }
      if (!r.ovenTemp && (m = line.match(/(\d{2,3})\s*(?:°|graden|º)\s*c?(?:elsius)?(\s*hete\s*lucht|\s*heteluchtoven|\s*boven-?\s*en\s*onderwarmte)?/i)) && /oven|verwarm|°|graden/i.test(l)) {
        r.ovenTemp = `${m[1]} °C${m[2] ? ' ' + m[2].trim().replace(/\s+/g, ' ') : ''}`;
        if (l.length < 30) used = true;
      }
      if (!r.category && (m = l.match(/^(categorie|gang|soort gerecht|category|course)\s*:\s*(.+)$/))) { r.category = mapCategory(m[2]); used = true; }
      if (!r.cuisine && (m = l.match(/^(keuken|cuisine)\s*:\s*(.+)$/))) { r.cuisine = line.split(/:\s*/)[1].trim(); used = true; }
      if ((m = l.match(/^(bron|source|uit)\s*:\s*(.+)$/))) { r.source = line.split(/:\s*/).slice(1).join(':').trim(); used = true; }
      if ((m = l.match(/^(tags?|trefwoorden|keywords)\s*:\s*(.+)$/))) { r.tags = keywordsToTags(m[2]); used = true; }
    }
    if (!used && /^(bewaren|bewaar|houdbaar|houdbaarheid|bewaartip|tip:? bewaren)\b/i.test(line) && line.length < 160) {
      (r._storage = r._storage || []).push(line); used = true;
    }
    if (!used) rest.push(line);
  }
  return rest;
}

const STAPLES = /^(zout|peper|zwarte peper|peper en zout|zout en peper|olie|olijfolie|zonnebloemolie|boter|roomboter|margarine|water|suiker|bloem|bakpapier|ijsblokjes|bakboter)$/i;

function ingredientName(line) {
  let t = line.replace(QTY_START_RE, ' ').replace(UNIT_ONLY_RE, ' ').replace(/\(.*?\)/g, ' ').split(/[,;]| of | voor /)[0];
  t = t.replace(/^\s*(?:[-•*]\s*)?(?:\d+(?:[.,/]\d+)?\s*)+/, '').replace(new RegExp(`^\\s*(?:${UNIT_WORDS})\\b\\.?`, 'i'), '');
  return t.replace(/\s+/g, ' ').trim().toLowerCase();
}

function formatMinutes(min) {
  if (!min) return '';
  const h = Math.floor(min / 60), m = min % 60;
  if (!h) return `${m} minuten`;
  return m ? `${h} uur en ${m} minuten` : `${h} uur`;
}

// Korte beschrijving als het recept er zelf geen heeft, bijv. "Hoofdgerecht met varkenshaas, paprika en ui voor 4 personen. Klaar in 2 uur en 40 minuten."
// Herkent de samenvatting die eerdere versies zelf maakten ("Hoofdgerecht met kip, ui en rijst voor 4 personen. Klaar in ...").
// Die tonen we niet als beschrijving.
export function isGeneratedDescription(d) {
  return !!d && d.length < 260 && /^(Gerecht|Ontbijt|Lunch|Voorgerecht|Soep|Salade|Hoofdgerecht|Bijgerecht|Nagerecht|Gebak|Brood|Snack|Saus|Drank|[A-Z][a-zà-ÿ]+) met [^.]+?( voor \d+ [a-zà-ÿ]+)?\.( Klaar in [^.]+\.)?$/.test(d.trim());
}

function makeDescription(r) {
  const names = [];
  const pick = skip => {
    for (const l of r.ingredients || []) {
      if (names.length === 3) return;
      if (/:\s*$/.test(l)) continue;
      const n = ingredientName(l);
      if (n.length < 2 || n.length > 30 || skip.test(n) || names.includes(n)) continue;
      names.push(n);
    }
  };
  pick(STAPLES);
  if (!names.length) pick(/^(zout|peper|water|olie|.*peper en zout|zout en peper)$/i);
  if (!names.length) return '';
  const list = names.length > 1 ? names.slice(0, -1).join(', ') + ' en ' + names[names.length - 1] : names[0];
  let out = `${r.category || 'Gerecht'} met ${list}`;
  if (r.servings) out += ` voor ${r.servings} ${r.servingsUnit || 'personen'}`;
  out += '.';
  const total = (r.prepTime || 0) + (r.waitTime || 0);
  if (total) out += ` Klaar in ${formatMinutes(total)}${r.waitTime && r.prepTime ? `, waarvan ${formatMinutes(r.prepTime)} zelf bezig` : ''}.`;
  return out;
}

// Zet ruwe tekst (geplakt, uit een foto of document) om naar een recept.
// Onder een recept op een website volgen knoppen, links naar sociale media, categorieën en andere recepten.
// Daar stoppen; categorieën en tags wel overnemen.
const TAIL_RE = /^(bewaar (dit|het) recept( op| in)?|wil je dit recept (opslaan|bewaren)|pin (dit|het) recept|volg .{0,40}\b(ook )?op (facebook|instagram|pinterest|youtube|tiktok)|deel (dit recept|met anderen)|delen met anderen|ook heerlijk voor jou|ook lekker voor jou|gerelateerde (recepten|berichten)|meer (van dit|recepten)|bekijk ook|heb je een vraag over dit recept|laat een reactie achter|reacties \(\d+\)|\d+ reacties|plaats een reactie|schrijf een reactie|abonneer je|meld je aan voor)/i;
function trimWebsiteTail(lines, r) {
  const cut = lines.findIndex((l, i) => i > 3 && TAIL_RE.test(l));
  if (cut < 0) return lines;
  const tail = lines.slice(cut);
  for (let i = 0; i < tail.length; i++) {
    const m = tail[i].match(/^(categorie[eë]n|categorie|tags|trefwoorden)\s*:?\s*(.*)$/i);
    if (!m) continue;
    const list = (m[2] || tail[i + 1] || '').split(/\s*,\s*/).map(x => x.trim()).filter(Boolean);
    if (/^tag|^tref/i.test(m[1])) { if (!r.tags.length) r.tags = list.map(t => t.toLowerCase()).filter(t => t !== 'recept' && t.length < 30).slice(0, 10); }
    else if (!r.category) {
      const names = list.map(c => mapCategory(c.replace(/\s*recepten$/i, '')));
      r.category = ['Hoofdgerecht', 'Voorgerecht', 'Nagerecht', 'Bijgerecht', 'Soep', 'Salade', 'Ontbijt', 'Lunch', 'Gebak', 'Brood', 'Snack', 'Saus'].find(c => names.includes(c)) || '';
    }
  }
  return lines.slice(0, cut);
}

export function parseRecipeText(text, { fallbackTitle = '', headers = null } = {}) {
  setCustomHeaders(headers);
  const r = { title: '', description: '', ingredients: [], steps: [], equipment: [], diet: [], variations: '', notes: '', servings: null, servingsUnit: 'personen', prepTime: null, waitTime: null, category: '', cuisine: '', tags: [], source: '', ovenTemp: '' };
  let lines = String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map(l => l.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/^#+\s*/, '').replace(/\*\*/g, '').trim());
  // Paginanummers en losse tekens van OCR weg.
  lines = lines.filter(l => !/^(\d{1,3}|[|_=~.\-•]+)$/.test(l));
  lines = trimWebsiteTail(lines, r);

  // Label en waarde die op twee regels terecht zijn gekomen ("Gang" / ": Hoofdgerecht") weer samenvoegen.
  const LABEL_RE = /^(gang|categorie|soort( gerecht)?|aantal personen|personen|porties|bereidingstijd|voorbereidingstijd|kooktijd|wachtt?ijd|oventijd|baktijd|stooftijd|totale tijd|keuken|bron)\s*:?$/i;
  for (let i = 0; i < lines.length - 1; i++) {
    if ((LABEL_RE.test(lines[i]) || (lines[i].length < 30 && timeOf(lines[i] + ' ' + (lines[i + 1] || '')) && !DUR_RE.test(lines[i].toLowerCase()))) && lines[i + 1] && lines[i + 1].length < 40 && !sectionOf(lines[i + 1])) {
      lines[i] = lines[i].replace(/\s*:?$/, '') + ': ' + lines[i + 1].replace(/^[:\s]+/, '');
      lines.splice(i + 1, 1);
    }
  }
  // Meta (porties, tijden, oven) eruit halen, maar oventemperatuur ook in de stap laten staan.
  const ovenLines = lines.filter(l => /oven/i.test(l));
  lines = extractMeta(lines, r);
  if (!r.ovenTemp) extractMeta(ovenLines, r);

  // Indelen in secties.
  const sections = { pre: [], ingredients: [], steps: [], variations: [], notes: [], equipment: [], skip: [] };
  let current = 'pre';
  let sawHeader = false;
  for (const line of lines) {
    if (!line) { sections[current].push(''); continue; }
    if (INLINE_NOTE_RE.test(line) && sawHeader) { current = 'notes'; sections.notes.push(line); continue; }
    // Keukengerei na de ingrediënten.
    const bare = line.replace(/[\s:.]+$/, '');
    if (line.length < 40 && (/^(keukengerei|keukenspullen|gereedschap|apparatuur|hulpmiddelen)$/i.test(bare) || (sawHeader && sections.ingredients.filter(Boolean).length && EQUIPMENT_RE.test(bare)))) { current = 'equipment'; sawHeader = true; continue; }
    // Een los kort woord (zoals "staafmixer") tussen de notities hoort bij het keukengerei.
    if (current === 'notes' && sections.equipment.length && line.length < 30 && /^[a-zà-ÿ]/.test(line) && !/[.,]$/.test(line) && /[.!?]$/.test(sections.notes.filter(Boolean).slice(-1)[0] || '')) { sections.equipment.push(line); continue; }
    const sec = sectionOf(line);
    // Een tweede ingrediëntenlijst na de bereiding hoort bij het volgende recept: daar stoppen.
    if (sec && sec.name === 'ingredients' && sections.steps.filter(Boolean).length && sections.ingredients.filter(Boolean).length) {
      // De titel van het volgende recept staat vlak boven die kop; die weghalen.
      while (sections.steps.length && (!sections.steps[sections.steps.length - 1] || sections.steps[sections.steps.length - 1].length < 70 && !/[.!]$/.test(sections.steps[sections.steps.length - 1]))) sections.steps.pop();
      r._more = true;
      break;
    }
    if (sec) {
      // Een eerste genummerde stap die (door de opmaak) net boven de bereidingskop belandde, hoort bij de stappen.
      if (sec.name === 'steps' && current === 'ingredients') {
        const carry = [];
        const ing = sections.ingredients;
        while (ing.length && (!ing[ing.length - 1] || (NUMBERED_RE.test(ing[ing.length - 1]) && ing[ing.length - 1].length > 40))) {
          const l = ing.pop();
          if (l) carry.unshift(l);
        }
        sections.steps.push(...carry);
      }
      current = sec.name;
      sawHeader = true;
      // "Invriezen", "Wijntip" en dergelijke als kopje bij de notities of tips laten staan.
      if ((current === 'notes' || current === 'variations') && !/^(notities?|notes?|opmerkingen?|tips?|variaties?|variatie|variations?)$/i.test(bare) && bare.length < 30) sections[current].push(bare.charAt(0).toUpperCase() + bare.slice(1) + ':');
      if (sec.rest && current === 'ingredients') {
        const n = firstNumber(sec.rest);
        if (n && !r.servings) r.servings = n;
      }
      continue;
    }
    // Subkopjes binnen ingrediënten of stappen ("Voor de saus:") behouden.
    if (current === 'skip') continue;
    sections[current].push(line);
  }

  let pre = sections.pre.filter(Boolean);
  // Titel: eerste korte regel die geen ingrediënt is.
  const titleIdx = pre.findIndex(l => l.length >= 3 && l.length <= 90 && !looksLikeIngredient(l) && !/^(https?:|www\.)/i.test(l));
  if (titleIdx >= 0) { r.title = pre[titleIdx].replace(/[.:]$/, ''); pre = pre.slice(titleIdx + 1); }
  else r.title = fallbackTitle;

  if (!sawHeader || (!sections.ingredients.filter(Boolean).length && !sections.steps.filter(Boolean).length)) {
    // Geen kopjes gevonden: per regel raden.
    const desc = [];
    let phase = 'desc';
    for (const l of pre) {
      if (looksLikeIngredient(l) && phase !== 'steps') { phase = 'ing'; sections.ingredients.push(l); continue; }
      if (phase === 'ing' && /:\s*$/.test(l) && l.length < 40) { sections.ingredients.push(l); continue; }
      if (phase === 'desc' && !NUMBERED_RE.test(l) && !STEP_VERB_RE.test(l) && desc.join(' ').length < 400 && !sections.ingredients.length) { desc.push(l); continue; }
      phase = 'steps';
      sections.steps.push(l);
    }
    pre = desc;
    // Als de "beschrijving" eigenlijk de stappen zijn (geen ingrediënten herkend).
  } else if (sections.ingredients.length && !sections.steps.filter(Boolean).length) {
    // Alleen een ingrediëntenkop: alles na de ingrediënten wat geen ingrediënt is, zijn stappen.
    const ing = [];
    let inSteps = false;
    for (const l of sections.ingredients) {
      if (!l) continue;
      if (!inSteps && (looksLikeIngredient(l) || (l.length < 45 && !/[.!]$/.test(l) && !STEP_VERB_RE.test(l)))) ing.push(l);
      else { inSteps = true; sections.steps.push(l); }
    }
    sections.ingredients = ing;
  } else if (!sections.ingredients.filter(Boolean).length && sections.steps.filter(Boolean).length) {
    // Alleen een bereidingskop: ingrediënt-achtige regels erboven zijn de ingrediënten.
    const keep = [];
    for (const l of pre) (looksLikeIngredient(l) || (sections.ingredients.length && /:\s*$/.test(l) && l.length < 40) ? sections.ingredients : keep).push(l);
    pre = keep;
  }

  // Inleidende tekst: alinea's behouden, afgebroken regels weer aan elkaar.
  r.description = joinWrapped(pre.filter(l => !/^(https?:|www\.)/i.test(l)), 'steps').join('\n').slice(0, 4000);
  const urlLine = lines.find(l => /^https?:\/\/\S+$/i.test(l));
  if (urlLine && !r.source) r.source = urlLine;

  r.ingredients = joinWrapped(sections.ingredients.filter(Boolean), 'ingredients')
    .map(l => l.replace(BULLET_RE, '').trim())
    // "Voor de saus" zonder hoeveelheid is een kopje.
    .map(l => (/^(voor (de|het|een)|for the)\b/i.test(l) && l.length < 40 && !/\d/.test(l) && !/:$/.test(l) ? l + ':' : l))
    .filter(l => l && !/^(\d+\s*)?(personen|porties)$/i.test(l));
  // Ingrediënten in twee kolommen ("200 g bloem    100 g suiker") staan soms op één regel.
  r.ingredients = r.ingredients.flatMap(l => l.split(/\s{3,}|\t+/)).map(s => s.trim()).filter(Boolean);

  r.steps = splitNumberedSteps(joinWrapped(sections.steps.filter(Boolean), 'steps'))
    .map(l => l.replace(BULLET_RE, '').replace(STEP_NUM_RE, '').trim())
    .filter(Boolean);
  if (!r.ingredients.length && !r.steps.length && pre.length) {
    r.steps = splitNumberedSteps(joinWrapped(pre, 'steps')).map(l => l.replace(STEP_NUM_RE, '').trim()).filter(Boolean);
    r.description = '';
    r._unsure = true;
  }
  r.variations = joinWrapped(sections.variations.filter(Boolean), 'steps').join('\n');
  r.notes = joinWrapped(sections.notes.filter(Boolean), 'steps').join('\n');
  r.equipment = sections.equipment.flatMap(l => l.replace(BULLET_RE, '').split(/\s*[,;]\s*/)).map(l => l.trim().replace(/[.]$/, '')).filter(l => l && l.length < 50);

  // Alleen een bereidingstijd bekend? Marineren, rijzen of rusten uit de stappen is wachttijd.
  if (r._active && !r._wait && !r._totalTime) {
    let w = 0;
    for (const st of r.steps) {
      const re = /(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|à|tot)\s*(\d+))?\s*(uur|u\.?|minuten|min\.?)\s+(?:\S+\s+){0,4}?(marineren|rijzen|rusten|laten staan|staan|afkoelen|opstijven|weken|trekken)\b/gi;
      let mm;
      while ((mm = re.exec(st))) {
        const n = Number((mm[2] || mm[1]).replace(',', '.'));
        w += /^u/i.test(mm[3]) ? n * 60 : n;
      }
    }
    if (w && w < r._active) { r._wait = w; r._active -= w; }
  }
  if (r._active) r.prepTime = r._active;
  if (r._wait) r.waitTime = r._wait;
  if (r._totalTime) {
    if (!r.prepTime && !r.waitTime) r.prepTime = r._totalTime;
    else if (r.prepTime && !r.waitTime && r._totalTime > r.prepTime) r.waitTime = r._totalTime - r.prepTime;
    else if (!r.prepTime && r.waitTime && r._totalTime > r.waitTime) r.prepTime = r._totalTime - r.waitTime;
  }
  delete r._totalTime; delete r._active; delete r._wait;
  if (r._storage) {
    r.notes = [r._storage.join('\n'), r.notes].filter(Boolean).join('\n');
    delete r._storage;
  }
  if (r._more) {
    r.notes = [r.notes, 'Let op: op de foto of in het document stond nog een recept. Importeer dat apart.'].filter(Boolean).join('\n');
    delete r._more;
  }
  return r;
}

// Maakt een geïmporteerd recept compleet zodat het formulier het kan tonen.
export function normalizeImported(r) {
  const out = {
    title: '', photo: '', description: '', category: '', cuisine: '', tags: [], servings: null, servingsUnit: 'personen',
    prepTime: null, waitTime: null, difficulty: '', ovenTemp: '', diet: [], ingredients: [], steps: [], equipment: [],
    variations: '', notes: '', source: '', ...r,
  };
  out.title = oneLine(out.title).slice(0, 150);
  out.ingredients = (out.ingredients || []).map(s => String(s).trim()).filter(Boolean);
  out.steps = (out.steps || []).map(s => String(s).trim()).filter(Boolean);
  out.tags = [...new Set((out.tags || []).map(t => String(t).trim().toLowerCase()).filter(Boolean))];
  for (const k of ['servings', 'prepTime', 'waitTime']) {
    const n = Number(out[k]);
    out[k] = n > 0 ? Math.round(n) : null;
  }
  if (!out.servingsUnit) out.servingsUnit = 'personen';
  return out;
}

// Splitst een tekst met meerdere recepten (een Word-document of kookboekpagina met meer recepten).
// Een nieuw recept begint bij een volgende ingrediëntenkop als er sinds de vorige ingrediëntenkop
// een bereidingskop stond; de titel en korte regels (porties, tijd) vlak boven die kop horen erbij.
export function splitRecipeTexts(text, { headers = null } = {}) {
  setCustomHeaders(headers);
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const starts = [0];
  let sawIng = false, sawSteps = false;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    const sec = sectionOf(t);
    if (!sec) continue;
    if (sec.name === 'steps') { sawSteps = true; continue; }
    if (sec.name !== 'ingredients') continue;
    if (sawIng && sawSteps && !EQUIPMENT_RE.test(t.replace(/[\s:.]+$/, ''))) {
      // Terug naar boven over de titel en korte regels (porties, tijd, gang).
      let j = i - 1, b = i, seen = 0;
      while (j > starts[starts.length - 1] && seen < 7) {
        const l = lines[j].trim();
        if (!l) { j--; continue; }
        if (l.length > 80 || (/[.!?]$/.test(l) && !/\b(personen|porties|pers|min(uten)?|uur|stuks)\.?$/i.test(l)) || NUMBERED_RE.test(l) || STEP_VERB_RE.test(l) || sectionOf(l)) break;
        b = j; seen++; j--;
      }
      starts.push(b);
      sawSteps = false;
    }
    sawIng = true;
  }
  if (starts.length === 1) return [String(text || '')];
  return starts.map((s, k) => lines.slice(s, starts[k + 1] ?? lines.length).join('\n').trim()).filter(Boolean);
}

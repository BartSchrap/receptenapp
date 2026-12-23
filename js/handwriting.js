// Handgeschreven recepten: maakt van de ruwe regels van de tekstherkenning een leesbaar recept.
// 1. Leesfouten verbeteren met een lijst van keukenwoorden (en de woorden uit je eigen recepten).
//    Een woord dat al goed Nederlands is, blijft staan. Wat niet te plaatsen is, komt in de lijst "onzeker".
// 2. Indeling: ingrediënten links en bereiding rechts, ook als een regel over beide kolommen doorloopt.
// Dit bestand gebruikt geen browserfuncties, zodat het los te testen is.

const words = s => s.trim().split(/\s+/);

// Ingrediënten: ook gebruikt om te bepalen of een regel over een ingrediënt gaat.
const INGREDIENTS = words(`
aardappel aardappelen aardappelpuree aardbei aardbeien abrikoos abrikozen amandel amandelen amandelschaafsel amandelspijs andijvie ananas ansjovis appel appels appelmoes appelstroop artisjok asperge asperges aubergine aubergines augurk augurken avocado azijn
bacon bakmeel bakpoeder balsamico banaan bananen basilicum basterdsuiker biefstuk bier bieslook biet bieten bladerdeeg bladselderij bladspinazie bleekselderij bloem bloemkool boerenkool bonen boontjes bosbessen boter bouillon bouillonblokje bouillonblokjes braadworst brie broccoli brood broodjes broodkruim bruine bosui bosuitjes
cacao cacaopoeder camembert cashewnoten cayennepeper champignon champignons cheddar chilipeper chilipoeder chilisaus chocolade chorizo citroen citroenen citroenrasp citroensap citroenschil couscous courgette courgettes creme cranberry's custard custardpoeder currypasta
dadels deeg dille doperwten dragon druiven eend ei eieren eidooier eidooiers eigeel eiwit eiwitten erwten erwtjes
feta filet filodeeg fraiche framboos frambozen garnaal garnalen garam gehakt geitenkaas gelatine gember gemberpoeder gerst gist groente groenten groentebouillon gruyere
ham hamblokjes hamlap hamlappen hamreepjes haring havermout hazelnoten honing hutspot hüttenkäse ijs ijsbergsla jam jus
kaas kabeljauw kalfsvlees kalkoen kalkoenfilet kaneel kaneelstokje kappertjes kardemom karnemelk kerrie kerriepoeder kersen kervel ketchup ketjap kidneybonen kikkererwten kip kipdijfilet kipfilet kippenbouillon kipbouillon kippendijen kippenpoten kiwi knakworst knoflook knoflookteen knoflooktenen knolselderij kokos kokosmelk komijn komkommer koolraap koriander korianderzaad krenten kruidnagel kruidnagels kruiden kurkuma kwark
lamsvlees lasagne lasagnebladen laurier laurierblad laurierblaadjes likeur limoen limoensap linzen
macaroni maggi mais maïs maizena mandarijn mango margarine marjolein marsepein mascarpone mayonaise meel melk mie mihoen mosselen mosterd mozzarella munt muisjes
nootmuskaat noedels noten oesterzwammen olie olijf olijfolie olijven oregano ossenhaas paksoi paneermeel paprika paprika's paprikapoeder parmezaan parmezaanse passata pasta pastinaak peer peren penne peper peperkorrels pepers perzik perziken pesto peterselie peultjes pijnboompitten pinda's pindakaas pistachenoten pitten poedersuiker polenta pompoen prei preien prosciutto pruimen puddingpoeder
rabarber radijs ravioli ricotta rijst risottorijst rode roggebrood room roomboter roomkaas rookworst rookspek rozemarijn rozijnen rucola rundergehakt rundvlees rundvleesbouillon rum
saffraan salami salie sambal savooiekool selderij sesamolie sesamzaad sherry sinaasappel sinaasappels sinaasappelsap sjalot sjalotten sjalotjes sla slagroom snijbonen soepgroente soepvlees sojasaus spaghetti spek spekblokjes spekjes speculaas speculaaskruiden sperziebonen spinazie spitskool spliterwten sprits spruitjes stoofvlees stroop sucadelappen suiker
tabasco tagliatelle taartdeeg tahoe tarwebloem tauge taugé tijm tofu tomaat tomaten tomatenblokjes tomatenketchup tomatenpuree tomatensaus tonijn tortilla's truffel tuinbonen tuinkers ui uien uitje uitjes
vanille vanillestokje vanillesuiker vanillevla varkenshaas varkensvlees venkel vermicelli vis visbouillon vla vlees walnoten water waterkers wijn wijnazijn witlof wortel wortels worteltjes worst worcestersaus yoghurt zalm zalmfilet zeezout zout zuurkool zilveruitjes zonnebloemolie zonnebloempitten zoetstof
`);

// Overige woorden die veel in recepten voorkomen.
const OTHER = words(`
aan aanbakken aanbraden aangebraden aanrecht af afblussen afdekken afgieten afkoelen afmaken afspoelen al alle alles als anders apart
bak bakblik bakje bakjes bakken bakpan bakpapier bakplaat bakt beboter beboterd beboterde beetje bedekken beide beker bekleed bekleden belegen beleg belegd bereiden bereiding bessen bestrijk bestrijken bestrooi bestrooien bestuiven bij bijna bijvoegen binden blaadjes blancheer blancheren blender blik blikje blikjes blijven blijft blokje blokjes blok blokken blussen bodem boven bovenop bosje braadpan braden breng brengen bruin bruine bruinbakken bruisend buiten
combi combinatie controleer controleren dan dat de deel dek dekken deksel delen deze die diep dik dikke dikker dit doe doen door doorbakken doorroeren draai draaien drie droge drogen droog droogkoken dun dunne duurt
een eerst eetlepel eetlepels eiersaus eimengsel eisaus elke en er eraan erbij erdoor erin erop erover ertussen even eventueel extra
fijn fijne fijngehakte fijngesneden fijnhakken fijnsnijden flink flinke folie fruit fruiten frituren
gaan gaar gaat gaatjes garde garen garneer garneren garnering gebakken gebruik gedroogde geef geel gehakte gehaktmengsel gekookte gekruid gele gelijke gemalen gemengde gepelde gepureerd gerecht geraspt geraspte gerookte geroosterd geroosterde geschild geschilde gesmolten gesneden gesnipperd gesnipperde gewassen giet gieten glad glazig glas goed goede goud goudbruin goudgeel graden gram grill groene grof grofgesneden grote groot grove
haal hakken half halve halveren handen handig handje handvol hap hard harde hartig hartige heel heet heerlijk helft hele herhaal herhalen het hete heteluchtoven hetelucht hierbij hierdoor hierin hierover hij hoog houd houden houten huid
ieder iets ijskoud ijskoude in indikken ingredienten ingrediënten inkoken inschenken insmeren invetten is
jaar je jonge
kan keer keukenmachine keukenpapier klaar klaarmaken klein kleine klontje klop kloppen kneed kneden knijp knijpen koel koelkast koken kook kookt kookvocht kom kommetje koekenpan kopje kopjes kort koud koude krijgt krokant kruid kruidig kruiden kruimel kruimelen kruimels kruimelig kunnen kwartier
laag laagje laat laatste lagen lang langzaam lauw lauwwarm leg leggen lekker lengte lepel lepels liter los losroeren losse
maak maal maar maatbeker maken mag marineren massa mee meebakken meekoken meer meng mengen mengsel mespunt met midden min minder minuten minuut mix mixen mixer moet mooi
na naar naast nat neem nemen net niet nog nodig nu of om omdraaien omkeren omroeren omscheppen onder onderkant ongeveer ook op opdienen opgelost opkloppen oplossen opnieuw oprollen opstijven opvangen opwarmen oud oude over overgieten overheen oven ovenschaal ovenschotel ovenvast
paar pak pakje pakjes pan pannenkoek per personen persoon pellen pers plaats plak plakje plakjes plakken plat plet plus poeder pollepel portie porties pot potje prik prikken prikker proef proeven punten puree pureer pureren
quiche quichevorm randen randje randjes rand rasp raspen rauwe reep reepjes rest resten ring ringen rijp rijzen roer roerbakken roeren rol rollen rond rondom rooster roosteren rul rund rust rusten ruim
salade samen samenhang samenvoegen sap saus schaal schep scheppen scheutje schijf schijfjes schil schillen schoon schoonmaken schotel schuim serveer serveren slaan smaak smeer smelt smelten smeren snij snijd snijden snipper snipperen snippers snufje snuf soep soeppan soort spatel spoel spoelen staafmixer staan stamppot stap steeds steel stevig stijf stoof stoven strooi strooien stuk stukje stukjes stukken suddert sudderen
taart taartvorm taart takje takjes te teen teentje teentjes temperatuur tenen terug theelepel tip tips toe toevoegen toevoeging tot tussen twee uit uitbakken uitgelekt uitgelekte uithalen uitlekken uitpersen uitrollen uur
mexicaanse italiaanse franse griekse spaanse turkse indische thaise chinese hollandse
vaak van vast veel vel velletje velletjes verbreden verdeel verdelen verder verhit verhitten vermengen vers verse verspreid vervolgens verwarm verwarmen verwijder verwijderen vet vetten vier vijf vingers vlam vocht vochtig voeg voegen voor voorverwarm voorverwarmde voorverwarmen vooraf vorm vormen vul vullen vulling vuur
waar warm warme was wassen weer weg weken wel wikkel wikkelen wit witte wok wokken worden wordt wrijf wrijven
zacht zachte zachtjes zeef zeer zelf zelfrijzend zes zet zetten zeven zij zijn zo zodat zoet zoete zonder zuur zure zwart zwarte
`);

// Korte woordjes die als "goed" gelden. Andere korte woorden zijn bij handschrift vrijwel altijd leesfouten.
const SHORT_OK = new Set(words('ei ui en in is op om of af al na nu te de je er uw zo el tl kg gr ml cl dl evt ipv st min ltr uur per cm mm an tot'));
const UNITS = new Set(words('g gr gram kg ml cl dl l ltr liter el tl eetl theel min uur cm mm graden evt ipv st marg'));

// Vaste leesfouten van korte woorden, die je niet op afstand tussen woorden kunt herkennen.
const SHORT_FIX = {
  wi: 'ui', ul: 'ui', uit: null, cle: 'de', ole: 'de', dle: 'de', cie: 'de', die: null, ale: 'de', ade: 'de',
  im: 'in', m: 'in', mn: 'in', vam: 'van', var: 'van', vaw: 'van', wit: null, mel: 'met', mef: 'met', miet: 'niet',
  qan: 'aan', gan: 'aan', eri: 'en', cn: 'en', er: null, ot: 'tot', jul: 'rul', evl: 'evt', wien: 'uien', wen: 'uien', wur: 'uur', wr: 'uur',
};

// Lettergroepen die in handschrift op elkaar lijken: verwisselen kost weinig.
const CONFUSE = {};
function conf(cost, ...pairs) {
  for (const p of pairs) {
    const [a, b] = p.split('=');
    CONFUSE[a + '>' + b] = cost;
    CONFUSE[b + '>' + a] = cost;
  }
}
conf(0.25, 'd=cl', 'd=ol', 'd=ci', 'd=dl', 'd=di', 'w=ui', 'w=uu', 'w=ur', 'm=in', 'm=ni', 'm=nn', 'pm=m', 'pn=n', 'y=ij', 'y=j', 'u=ii', 'ij=yi', 'ij=ii');
conf(0.4, 'n=r', 'r=p', 'r=n', 'n=u', 'u=v', 'u=w', 'm=n', 'm=w', 'n=w', 'h=k', 'h=l', 'a=o', 'a=u', 'a=ci', 'o=e', 'e=c', 'e=l', 'i=l', 'i=j', 'i=e', 'f=b', 'f=l', 'b=l', 'g=q', 'g=y', 's=r', 't=l', 't=i', 'z=2', 'o=0', 'l=1', 'i=1', 's=5', 'c=l', 'd=a', 'k=h', 'rs=ts', 'ot=st', 'j=y', 'n=p', 'v=r');

// Bewerkingsafstand met lage kosten voor verwisselingen die bij handschrift horen.
export function writtenDistance(a, b, max = 99) {
  const n = a.length;
  const m = b.length;
  if (Math.abs(n - m) > 4) return 99;
  const D = [];
  for (let i = 0; i <= n; i++) {
    D.push(new Float32Array(m + 1));
    let low = 99;
    for (let j = 0; j <= m; j++) {
      if (!i && !j) continue;
      let v = 99;
      if (i) v = Math.min(v, D[i - 1][j] + (i > 1 && a[i - 1] === a[i - 2] ? 0.4 : 0.9));
      if (j) v = Math.min(v, D[i][j - 1] + (j > 1 && b[j - 1] === b[j - 2] ? 0.4 : 0.9));
      if (i && j) v = Math.min(v, D[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : (CONFUSE[a[i - 1] + '>' + b[j - 1]] || 1)));
      for (let p = 1; p <= 2 && p <= i; p++) {
        for (let q = 1; q <= 2 && q <= j; q++) {
          if (p === 1 && q === 1) continue;
          const c = CONFUSE[a.slice(i - p, i) + '>' + b.slice(j - q, j)];
          if (c) v = Math.min(v, D[i - p][j - q] + c);
        }
      }
      D[i][j] = v;
      if (v < low) low = v;
    }
    if (low > max + 1) return 99;
  }
  return D[n][m];
}

const strip = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Woordenboek: known = alle goede Nederlandse woorden (Set), own = woorden uit de eigen recepten.
export function makeLexicon({ known = null, own = [] } = {}) {
  const cook = new Map(); // zonder accenten -> schrijfwijze
  for (const w of [...INGREDIENTS, ...OTHER, ...own]) {
    const k = strip(w);
    if (k.length >= 2 && !cook.has(k)) cook.set(k, w.toLowerCase());
  }
  const byLength = new Map();
  for (const k of cook.keys()) {
    if (k.length < 4) continue;
    if (!byLength.has(k.length)) byLength.set(k.length, []);
    byLength.get(k.length).push([k, letterMask(k)]);
  }
  return { cook, byLength, known: known || new Set(), cache: new Map() };
}

// Woorden uit bestaande recepten, zodat de app jouw ingrediënten beter herkent.
export function ownRecipeWords(recipes) {
  const out = new Set();
  for (const r of recipes || []) {
    // Handgeschreven imports die nog niet zijn nagekeken, kunnen zelf leesfouten bevatten.
    if (r.importInfo?.check?.length) continue;
    for (const line of [r.title, ...(r.ingredients || [])]) {
      for (const w of String(line || '').toLowerCase().split(/[^\p{L}']+/u)) if (w.length >= 5) out.add(w);
    }
  }
  return [...out];
}

// Verzameling letters van een woord als bits.
function letterMask(w) {
  let m = 0;
  for (let i = 0; i < w.length; i++) { const c = w.charCodeAt(i) - 97; if (c >= 0 && c < 26) m |= 1 << c; }
  return m;
}
function bits(m) {
  let n = 0;
  for (; m; m &= m - 1) n++;
  return n;
}

// Dichtstbijzijnde keukenwoord, of null als niets dichtbij genoeg of duidelijk het beste is.
function nearest(raw, lex) {
  if (lex.cache.has(raw)) return lex.cache.get(raw);
  const limit = raw.length <= 4 ? 0.5 : raw.length <= 6 ? 1.3 : Math.min(2.6, raw.length * 0.2);
  const mask = letterMask(raw);
  let best = null;
  let second = 99;
  for (let len = raw.length - 3; len <= raw.length + 3; len++) {
    for (const [k, km] of lex.byLength.get(len) || []) {
      // Snel overslaan wat te weinig letters gemeen heeft; de precieze vergelijking is traag.
      if (bits(mask & km) * 2 < Math.min(bits(mask), bits(km))) continue;
      const d = writtenDistance(raw, k, limit);
      if (d > limit) continue;
      if (!best || d < best.cost) { second = best ? best.cost : 99; best = { word: k, cost: d }; }
      else if (d < second) second = d;
    }
  }
  // Twee woorden die bijna even goed passen: niet gokken.
  const res = best && second - best.cost >= 0.1 ? best : null;
  lex.cache.set(raw, res);
  return res;
}

const isKnown = (w, lex) => lex.cook.has(w) || UNITS.has(w) || (w.length <= 3 ? SHORT_OK.has(w) : lex.known.has(w));

// Beoordeelt een (samengevoegd) woord: goed, te verbeteren of onbekend. Lagere kosten = beter.
function judge(raw, lex) {
  const w = strip(raw);
  if (UNITS.has(w) || lex.cook.has(w)) return { cost: 0, out: lex.cook.get(w) || w };
  if (w.length <= 4 && SHORT_FIX[w]) return { cost: 0.5, out: SHORT_FIX[w], fixed: true };
  // Een geschreven ij wordt vaak als y gelezen.
  if (w.includes('y') && lex.cook.has(w.replace(/y/g, 'ij'))) return { cost: 0.2, out: lex.cook.get(w.replace(/y/g, 'ij')), fixed: true };
  const cand = w.length >= 4 ? nearest(w, lex) : null;
  if (isKnown(w, lex)) {
    // Een bestaand woord blijft altijd staan, ook als een ander keukenwoord erop lijkt.
    return { cost: 0.35, out: raw.toLowerCase() };
  }
  if (cand) return { cost: 0.4 + cand.cost * 0.5, out: lex.cook.get(cand.word), fixed: true, guess: cand.cost > 1.2 };
  return { cost: 1.6 + w.length * 0.12, out: raw, unsure: w.length >= 2 };
}

// Samenstelling van twee keukenwoorden ("zuurkooltaart") waarin leesfouten zitten.
function compound(raw, lex) {
  const w = strip(raw);
  if (w.length < 9 || w.length > 22) return null;
  let best = null;
  for (let i = 4; i <= w.length - 4; i++) {
    const a = lex.cook.has(w.slice(0, i)) ? { word: w.slice(0, i), cost: 0 } : nearest(w.slice(0, i), lex);
    const b = a && (lex.cook.has(w.slice(i)) ? { word: w.slice(i), cost: 0 } : nearest(w.slice(i), lex));
    if (!b || a.word.length < 4 || b.word.length < 4) continue;
    const cost = 0.6 + (a.cost + b.cost) * 0.5;
    if (!best || cost < best.cost) best = { cost, out: lex.cook.get(a.word) + lex.cook.get(b.word), fixed: true };
  }
  // Alleen als het samen een bestaand woord is.
  return best && lex.known.has(strip(best.out)) ? best : null;
}

// Woord dat uit twee aan elkaar gelezen woorden bestaat ("meenkom", "deboter").
function splitWord(raw, lex) {
  const w = strip(raw);
  if (w.length < 6) return null;
  let best = null;
  for (let i = 2; i <= w.length - 2; i++) {
    const a = judge(w.slice(0, i), lex);
    const b = judge(w.slice(i), lex);
    if (a.unsure || b.unsure) continue;
    // Kleine stukjes passen bijna altijd: alleen als beide helften exact kloppen.
    if ((i < 4 && a.cost > 0) || (w.length - i < 4 && b.cost > 0)) continue;
    const cost = a.cost + b.cost + 0.7;
    if (!best || cost < best.cost) best = { cost, out: a.out + ' ' + b.out, fixed: true };
  }
  return best;
}

const NUMERIC = /^[(]?[\dIl|oOSsZz/½¼¾]{1,6}[)]?$/;

// Hoeveelheden: "15ogr." -> "150 gr.", "I kg" -> "1 kg". Een S of Z vooraan is niet zeker te lezen.
function fixNumbers(line, unsure) {
  let s = line.replace(/^\s*[)\]}]\s*/, '');
  const digits = t => t.replace(/[oO]/g, '0').replace(/[Il|]/g, '1');
  s = s.replace(/(^|\s)([\dIl|oO]{1,5})\s?(gr|kg|ml|cl|dl|ltr|liter|el|tl|cm|min)(?=\b|\.)/g, (m, p, n, u) => (/\d|^[Il|]$|^[Il|][oO]/.test(n) ? `${p}${digits(n)} ${u}` : m));
  s = s.replace(/(^|\s)([SsZzB])([oO0]{1,2}|\d[oO0]?)\s?(gr|ml)(?=\b|\.)/g, (m, p, a, n, u) => {
    const out = `${{ s: 5, z: 2, b: 3 }[a.toLowerCase()]}${digits(n)} ${u}`;
    unsure.add(out);
    return p + out;
  });
  s = s.replace(/^[iIl1]t[l1ie]\s+(?=\p{L})/u, '1 tl ');
  s = s.replace(/^[iIl|]\s+(?=[a-zà-ÿ])/, '1 ');
  s = s.replace(/\b(op\s+)([\dIiloO]{3})(?=[°\s]|$)/, (m, p, n) => (/\d/.test(n) || /^[iIl]/.test(n) ? p + digits(n).replace(/i/g, '1').replace(/g/g, '9') : m));
  s = s.replace(/\b(op\s+)[iIl1]g[oO0](?=[°\s]|$)/, '$1190').replace(/\bl[oO0]\s?min\b/, '10 min').replace(/\blo\b(?=\s+min)/, '10');
  return s.replace(/\s{2,}/g, ' ').trim();
}

// Verbetert één regel. Geeft { text, unsure: [woorden], hits } terug.
export function correctLine(line, lex) {
  const unsure = new Set();
  const src = fixNumbers(line, unsure);
  // Leestekens tussen woorden los behandelen, zodat "kom.knijp" twee woorden is.
  const toks = [];
  for (const part of src.replace(/([a-zà-ÿ]{2})([.,;:)+(\/-])(?=[a-zà-ÿ]{2})/gi, '$1$2 ').split(/\s+/).filter(Boolean)) {
    const m = part.match(/^([^\p{L}\d]*)(.*?)([^\p{L}\d]*)$/u);
    toks.push({ pre: m[1], core: m[2], post: m[3], raw: part });
  }
  const n = toks.length;
  const best = Array(n + 1).fill(null);
  best[0] = { cost: 0, parts: [] };
  for (let i = 0; i < n; i++) {
    if (!best[i]) continue;
    for (let k = 1; k <= 4 && i + k <= n; k++) {
      const span = toks.slice(i, i + k);
      if (k > 1 && span.some((t, x) => (x < k - 1 && t.post) || (x && t.pre) || !/^\p{L}+$/u.test(t.core))) break;
      const core = span.map(t => t.core).join('');
      let j;
      if (!core) j = { cost: 0, out: '' };
      else if (/^\p{L}+$/u.test(core)) {
        j = judge(core, lex);
        if (j.unsure) j = compound(core, lex) || j;
        if (k === 1 && j.cost > 0.35) { const sp = splitWord(core, lex); if (sp && sp.cost < j.cost) j = sp; }
        // Samenvoegen mag alleen als het samen een goed keukenwoord oplevert.
        if (k > 1 && (j.unsure || !(j.fixed || lex.cook.has(strip(core))))) continue;
        if (k > 1 && core.length < 4) continue;
        // Een losse letter aan het begin of eind ("b uitrollen") kan een cijfer zijn: niet stil laten verdwijnen.
        const last = span[k - 1].core;
        if (k > 1 && last.length <= 2 && strip(last).slice(-1) !== strip(j.out).slice(-1)) continue;
        if (k > 1 && span[0].core.length <= 2 && strip(span[0].core)[0] !== strip(j.out)[0]) continue;
      } else if (/\d/.test(core)) j = { cost: 0, out: core, odd: !NUMERIC.test(core) && !/^[\d.,/()-]+(\p{L}{1,3})?°?$/u.test(core) || /^["'“]/.test(span[0].pre) };
      else j = { cost: 0.5, out: core };
      const cost = best[i].cost + j.cost + (k - 1) * 0.2;
      if (!best[i + k] || cost < best[i + k].cost) {
        let out = j.out;
        if (/^\p{Lu}/u.test(span[0].core) && out) out = out[0].toUpperCase() + out.slice(1);
        best[i + k] = { cost, parts: [...best[i].parts, { text: span[0].pre + out + span[k - 1].post, note: j.guess ? `${out} (gelezen als "${span.map(t => t.core).join(' ')}")` : j.odd ? out : '', unsure: j.unsure ? core : '', ok: !j.unsure && /\p{L}{2}/u.test(core) }] };
      }
    }
  }
  const parts = best[n].parts;
  for (const p of parts) if (p.note) unsure.add(p.note);
  for (const p of parts) if (p.unsure) unsure.add(p.text.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, ''));
  return { text: parts.map(p => p.text).filter(Boolean).join(' ').replace(/(\p{L}) ?([/-]) (?=\p{L})/gu, (m, a, b) => a + b), unsure: [...unsure].filter(Boolean), hits: parts.filter(p => p.ok).length };
}

const INGR_SET = new Set(INGREDIENTS.map(strip));
const hasIngredient = s => strip(s).split(/[^a-z']+/).some(w => INGR_SET.has(w));
const QTY = /^[\d½¼¾(±]/;
const VERB = /^(uitbakken|bakken|toevoegen|fruiten|koken|roosteren|pureren|snijden|raspen|mengen|smelten|uitrollen|leggen|garen|erbij|erin|erover|opdienen|bestrooien|kloppen|laten|glazig|verwarmen|schoonmaken|invetten|in|met|naar|tot|op|snijd|voeg|over|door|en)$/;

// Regel als "gerookte spekblokjes uitbakken": het deel voor het werkwoord is het ingrediënt.
function ingredientPart(text) {
  const toks = text.split(/\s+/);
  let i = 0;
  while (i < toks.length && !(i > 0 && VERB.test(strip(toks[i]).replace(/[^a-z]/g, '')))) i++;
  // "zout en peper" hoort bij elkaar.
  if (/^en$/i.test(toks[i] || '') && INGR_SET.has(strip(toks[i + 1] || '').replace(/[^a-z]/g, ''))) i += 2;
  const head = toks.slice(0, i).join(' ').replace(/[.,;:]+$/, '');
  return i < toks.length && i <= 6 && hasIngredient(head) ? head : '';
}

const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] || 0;

// items: [{ text, confidence, box: { x, y, width, height } }] van een rechtopstaande foto.
export function handwritingText(items, lex) {
  const unsure = [];
  let segs = items.map(it => ({
    raw: String(it.text || '').replace(/\s+/g, ' ').trim(), conf: it.confidence || 0,
    x0: it.box.x, y0: it.box.y, x1: it.box.x + it.box.width, y1: it.box.y + it.box.height,
    cy: it.box.y + it.box.height / 2, h: it.box.height, w: it.box.width,
  })).filter(s => /[\p{L}\d]/u.test(s.raw) && !(s.h > s.w * 1.5 && s.raw.length > 2));
  if (!segs.length) return { text: '', unsure };

  // Begin van de rechterkolom: een plek waar minstens drie regels beginnen, met links ervan andere regels.
  const W = Math.max(...segs.map(s => s.x1));
  const starts = segs.filter(s => s.x0 > W * 0.25 && s.x0 < W * 0.75);
  let col = null;
  for (const s of starts) {
    const near = starts.filter(o => Math.abs(o.x0 - s.x0) <= W * 0.035);
    if (near.length >= 3 && (!col || near.length > col.n)) col = { n: near.length, x: median(near.map(o => o.x0)) };
  }
  const isRight = s => col && s.x0 >= col.x - W * 0.05;
  const lh = median(segs.map(s => s.h));
  // Rijen met zowel links als rechts tekst bepalen waar de twee kolommen lopen.
  let top = Infinity;
  let bottom = -Infinity;
  if (col) {
    for (const r of segs.filter(isRight)) {
      const partner = segs.find(l => !isRight(l) && l.x1 <= col.x + W * 0.04 && Math.abs(l.cy - r.cy) < lh * 0.6);
      if (!partner) continue;
      top = Math.min(top, partner.y0, r.y0);
      bottom = Math.max(bottom, partner.y1, r.y1);
    }
  }
  // Regels die binnen dat gebied over beide kolommen lopen, knippen op de kolomgrens.
  segs = segs.flatMap(s => {
    if (!col || isRight(s) || s.cy < top || s.cy > bottom || s.x1 < col.x + W * 0.12) return [s];
    const at = ((col.x - s.x0) / s.w) * s.raw.length;
    let cut = -1;
    for (let i = 1; i < s.raw.length; i++) if (s.raw[i] === ' ' && (cut < 0 || Math.abs(i - at) < Math.abs(cut - at))) cut = i;
    if (cut < 3 || Math.abs(cut - at) > 6) return [s];
    return [{ ...s, raw: s.raw.slice(0, cut), x1: col.x - 1 }, { ...s, raw: s.raw.slice(cut + 1), x0: col.x }];
  });

  const byRow = [...segs].sort((a, b) => (Math.abs(a.cy - b.cy) < lh * 0.45 ? a.x0 - b.x0 : a.cy - b.cy));
  const lines = [];
  for (const s of byRow) {
    const c = correctLine(s.raw, lex);
    // Onleesbare regels met lage zekerheid zijn meestal rommel buiten het recept.
    if (!c.text || (!c.hits && s.conf < 0.8 && !/\d/.test(c.text))) continue;
    // Losse tekens en getallen zonder tekst komen van lijntjes, vlekken en de rand van de foto.
    if (!/\p{L}{2}/u.test(c.text)) continue;
    lines.push({ ...s, text: c.text });
    unsure.push(...c.unsure);
  }
  if (!lines.length) return { text: '', unsure };

  let title = '';
  let intro = [];
  if (!QTY.test(lines[0].text)) {
    title = lines.shift().text.replace(/[\s.:]+$/, '');
    title = title[0].toUpperCase() + title.slice(1);
  }
  if (lines[0] && /^\(\s*\p{L}/u.test(lines[0].text)) intro = [lines.shift().text.replace(/^\(\s*|\s*\)$/g, '')];

  const ingredients = [];
  const steps = [];
  const inColumns = s => col && s.cy >= top && s.cy <= bottom;
  for (const s of lines) {
    const narrow = s.x1 <= (col ? col.x + W * 0.05 : W * 0.6);
    if (isRight(s)) steps.push(s.text);
    else if (inColumns(s) && narrow) ingredients.push(s.text);
    else {
      // "en peterselie" is het vervolg van de vorige zin.
      const goesOn = steps.length && /^(en|met|of)\s/i.test(s.text);
      const part = goesOn ? '' : ingredientPart(s.text);
      if (part) { ingredients.push(part); steps.push(s.text[0].toUpperCase() + s.text.slice(1)); }
      else if (!goesOn && (QTY.test(s.text) || (narrow && s.text.split(' ').length <= 4 && hasIngredient(s.text)))) ingredients.push(s.text);
      else steps.push(s.text);
    }
  }
  const out = [title, ...intro];
  if (ingredients.length) out.push('', 'Ingrediënten', ...ingredients);
  if (steps.length) out.push('', 'Bereiding', ...steps);
  return { text: out.join('\n').trim(), unsure: [...new Set(unsure)] };
}

// Optioneel: recepten laten herkennen door Claude (Anthropic) met je eigen API-sleutel.
// De sleutel staat alleen op dit apparaat (localStorage) en gaat alleen naar api.anthropic.com.

import { getSettings } from './importers.js';

export const AI_MODELS = [
  ['claude-opus-5-5', 'Claude Opus 5.5 (beste herkenning, ca. 3 tot 5 cent per recept)'],
  ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (goed, ca. 1 tot 2 cent per recept)'],
  ['claude-haiku-5-5', 'Claude Haiku 5.5 (snel en goedkoop, minder dan 0,1 cent per recept)'],
];

export function aiAvailable() {
  return !!(getSettings().apiKey || '').trim();
}

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['found', 'title', 'description', 'servings', 'servingsUnit', 'prepTime', 'waitTime', 'category', 'cuisine',
    'tags', 'ovenTemp', 'ingredients', 'steps', 'variations', 'notes', 'source'],
  properties: {
    found: { type: 'boolean', description: 'false als er geen recept in de invoer staat' },
    title: { type: 'string' },
    description: { type: 'string', description: 'De inleidende tekst of beschrijving uit de bron, volledig en letterlijk, alinea'\''s gescheiden door een nieuwe regel; leeg als die er niet is. Zelf niets verzinnen.' },
    servings: { type: 'integer', description: 'Aantal porties, 0 als onbekend' },
    servingsUnit: { type: 'string', description: 'Meestal "personen", of bijv. "stuks"' },
    prepTime: { type: 'integer', description: 'Actieve bereidingstijd in minuten, 0 als onbekend' },
    waitTime: { type: 'integer', description: 'Wacht-, oven- of rijstijd in minuten, 0 als onbekend' },
    category: { type: 'string', description: 'Een van: Ontbijt, Lunch, Voorgerecht, Soep, Salade, Hoofdgerecht, Bijgerecht, Nagerecht, Gebak, Brood, Snack, Saus, Drank; of leeg' },
    cuisine: { type: 'string', description: 'Keuken in het Nederlands, bijv. Italiaans, of leeg' },
    tags: { type: 'array', items: { type: 'string' }, description: 'Hooguit 5 korte trefwoorden in kleine letters' },
    ovenTemp: { type: 'string', description: 'Bijv. "180 °C hetelucht", of leeg' },
    ingredients: { type: 'array', items: { type: 'string' }, description: 'Een ingrediënt per item, met hoeveelheid vooraan. Een kopje als "Voor de saus:" is een eigen item dat eindigt op een dubbele punt.' },
    steps: { type: 'array', items: { type: 'string' }, description: 'Een stap per item, zonder nummer. Een kopje eindigt op een dubbele punt.' },
    variations: { type: 'string' },
    notes: { type: 'string' },
    source: { type: 'string', description: 'Bron als die in de invoer staat (website, boek en pagina), of leeg' },
  },
};

const SYSTEM = `Je zet recepten om naar een vaste structuur voor een Nederlandse receptenapp.
- Neem de tekst van het recept getrouw over. Verzin geen ingrediënten, stappen of tijden die er niet staan.
- Schrijf in het Nederlands. Staat het recept in een andere taal, vertaal het dan naar natuurlijk Nederlands en zet maten om naar metrische eenheden (gram, ml, °C), met de originele maat tussen haakjes als dat nuttig is.
- Hoeveelheden komen vooraan in de ingrediëntregel, bijv. "200 g bloem" of "2 tenen knoflook".
- Bij foto's van kookboekpagina's: lees kolommen in de juiste volgorde en negeer paginanummers, kopteksten en andere recepten op dezelfde pagina. Staan er meerdere recepten op, neem dan het belangrijkste of eerste volledige recept.
- Onbekende getallen worden 0, onbekende teksten worden leeg.`;

export async function aiExtract({ text = '', images = [], pageUrl = '' }, onStatus = () => {}) {
  const s = getSettings();
  const key = (s.apiKey || '').trim();
  if (!key) throw new Error('Geen API-sleutel ingesteld.');
  const model = s.model || AI_MODELS[0][0];
  const content = [];
  for (const img of images) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img } });
  let prompt = images.length ? `Haal het recept uit ${images.length > 1 ? 'deze afbeeldingen (samen één recept)' : 'deze afbeelding'}.` : 'Haal het recept uit deze tekst.';
  if (pageUrl) prompt += `\nDe tekst komt van ${pageUrl}.`;
  if (text) prompt += `\n\n<tekst>\n${text.slice(0, 60000)}\n</tekst>`;
  content.push({ type: 'text', text: prompt });

  onStatus('Recept laten herkennen door Claude…');
  const body = {
    model,
    max_tokens: 8000,
    system: SYSTEM,
    messages: [{ role: 'user', content }],
    output_config: { format: { type: 'json_schema', schema: SCHEMA }, effort: 'low' },
  };
  const headers = {
    'content-type': 'application/json',
    'x-api-key': key,
    'anthropic-version': '2026-10-21',
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  // Bij een onterechte weigering automatisch een ander model laten proberen (alleen Opus/Sonnet).
  if (!/haiku/.test(model)) {
    headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    body.fallbacks = 'default';
  }
  let res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body) });
  if (res.status === 400 && body.fallbacks) {
    // Mocht de fallback-optie niet geaccepteerd worden, dan zonder proberen.
    const errText = await res.clone().text();
    if (/fallback/i.test(errText)) {
      delete body.fallbacks;
      delete headers['anthropic-beta'];
      res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body) });
    }
  }
  if (!res.ok) {
    let msg = `Claude gaf een foutmelding (${res.status}).`;
    try {
      const err = await res.json();
      if (res.status === 401) msg = 'De API-sleutel klopt niet. Controleer hem in Instellingen.';
      else if (res.status === 429) msg = 'Te veel verzoeken tegelijk. Probeer het over een minuut opnieuw.';
      else if (/credit|billing|balance/i.test(err?.error?.message || '')) msg = 'Je Anthropic-tegoed is op. Vul het aan op console.anthropic.com.';
      else if (err?.error?.message) msg += ' ' + err.error.message;
    } catch (e) { /* */ }
    throw new Error(msg);
  }
  const data = await res.json();
  if (data.stop_reason === 'refusal') throw new Error('Claude kon dit recept niet verwerken. Probeer de gratis herkenning.');
  const textBlock = (data.content || []).find(b => b.type === 'text');
  if (!textBlock) throw new Error('Geen antwoord ontvangen van Claude.');
  let out;
  try { out = JSON.parse(textBlock.text); } catch (e) { throw new Error('Het antwoord van Claude kon niet gelezen worden.'); }
  if (!out.found) throw new Error('Claude vond geen recept in deze invoer.');
  delete out.found;
  if (!out.servingsUnit) out.servingsUnit = 'personen';
  return out;
}

// Test of de sleutel werkt, met een heel klein verzoek.
export async function aiTestKey(key, model) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key.trim(),
      'anthropic-version': '2026-10-21',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({ model, max_tokens: 20, messages: [{ role: 'user', content: 'Zeg alleen: ok' }] }),
  });
  if (res.ok) return true;
  let m = `Fout ${res.status}`;
  try { const e = await res.json(); m += ': ' + (e.error?.message || ''); } catch (e) { /* */ }
  throw new Error(m);
}

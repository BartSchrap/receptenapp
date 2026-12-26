// Bladwijzer ("bookmarklet") om een recept over te nemen van een website die de app zelf niet kan ophalen
// (zoals Albert Heijn). De bladwijzer draait in je eigen browser op de pagina die je al open hebt,
// leest het recept uit en kopieert het. In de app plak je het bij Importeren, of je opent de app direct.
export const BOOKMARK_PREFIX = 'RECEPTENAPP:';

// Deze functie wordt als tekst in de bladwijzer gezet. Ze mag niets van buiten gebruiken behalve APP_URL en PREFIX.
function grab(APP_URL, PREFIX) {
  const isRecipe = n => [].concat(n && n['@type'] || []).some(t => /recipe/i.test(String(t)));
  const find = n => {
    if (!n || typeof n !== 'object') return null;
    if (Array.isArray(n)) { for (const x of n) { const r = find(x); if (r) return r; } return null; }
    if (isRecipe(n)) return n;
    return find(n['@graph']) || find(n.mainEntity) || find(n.mainEntityOfPage) || null;
  };
  let recipe = null;
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try { recipe = find(JSON.parse(s.textContent)); } catch (e) { /* volgende */ }
    if (recipe) break;
  }
  const main = document.querySelector('main, article, [role=main]') || document.body;
  const meta = p => (document.querySelector(`meta[property="${p}"], meta[name="${p}"]`) || {}).content || '';
  const payload = {
    v: 1,
    url: location.href,
    title: meta('og:title') || document.title,
    image: meta('og:image'),
    recipe,
    text: recipe ? '' : (main.innerText || '').slice(0, 30000),
  };
  const data = PREFIX + JSON.stringify(payload);
  const copyOld = () => {
    const ta = document.createElement('textarea');
    ta.value = data; ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { /* niets */ }
    ta.remove();
    return ok;
  };
  const show = copied => {
    const old = document.getElementById('receptenapp-bw');
    if (old) old.remove();
    const box = document.createElement('div');
    box.id = 'receptenapp-bw';
    box.style.cssText = 'position:fixed;z-index:2147483647;top:16px;right:16px;max-width:340px;background:#fff;color:#222;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.25);padding:16px 18px;font:15px/1.4 -apple-system,system-ui,sans-serif';
    const name = (recipe && recipe.name) || payload.title || 'Recept';
    box.innerHTML = '<strong style="display:block;margin-bottom:6px">Receptenapp</strong><div id="rbw-msg"></div>'
      + '<div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><button id="rbw-open" style="background:#b8572f;color:#fff;border:0;border-radius:99px;padding:8px 14px;font:inherit;cursor:pointer">Open in receptenapp</button>'
      + '<button id="rbw-close" style="background:#eee;border:0;border-radius:99px;padding:8px 14px;font:inherit;cursor:pointer">Sluiten</button></div>';
    document.body.appendChild(box);
    box.querySelector('#rbw-msg').textContent = (recipe ? '"' + name + '" gevonden. ' : 'Geen standaardrecept gevonden; de tekst van de pagina is meegenomen. ')
      + (copied ? 'Het staat op je klembord: open de app, kies Importeer een recept, Op een website, en plak het daar.' : 'Kopiëren lukte niet; gebruik de knop hieronder.');
    box.querySelector('#rbw-open').onclick = () => { window.open(APP_URL + '#/importeren?bladwijzer=' + encodeURIComponent(data), '_blank'); box.remove(); };
    box.querySelector('#rbw-close').onclick = () => box.remove();
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(data).then(() => show(true), () => show(copyOld()));
  } else show(copyOld());
}

export function bookmarkletUrl(appUrl) {
  const code = `(${grab.toString()})(${JSON.stringify(appUrl)}, ${JSON.stringify(BOOKMARK_PREFIX)})`;
  return 'javascript:' + encodeURIComponent(code.replace(/\n\s*/g, '\n'));
}

// Leest wat de bladwijzer meegaf (uit het klembord of de link) en geeft { recipe, text, url, title, image } terug, of null.
export function readBookmarkData(s) {
  s = String(s || '').trim();
  if (!s.startsWith(BOOKMARK_PREFIX)) return null;
  try { return JSON.parse(s.slice(BOOKMARK_PREFIX.length)); } catch (e) { return null; }
}

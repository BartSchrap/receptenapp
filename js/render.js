import { esc, isHeading, scaleIngredient } from './util.js';

export function renderIngredientList(ingredients, factor, { checkable = false, checked = new Set() } = {}) {
  let html = '';
  let open = false;
  (ingredients || []).forEach((line, i) => {
    if (isHeading(line)) {
      if (open) html += '</ul>';
      html += `<h4 class="ing-heading">${esc(line.replace(/:\s*$/, ''))}</h4><ul class="ingredients">`;
      open = true;
      return;
    }
    if (!open) { html += '<ul class="ingredients">'; open = true; }
    const { qty, rest } = scaleIngredient(line, factor);
    const content = `${qty ? `<strong class="qty">${esc(qty)}</strong>` : ''}${esc(rest)}`;
    if (checkable) {
      html += `<li><label class="ing-check ${checked.has(i) ? 'done' : ''}"><input type="checkbox" data-ing="${i}" ${checked.has(i) ? 'checked' : ''}><span>${content}</span></label></li>`;
    } else {
      html += `<li>${content}</li>`;
    }
  });
  if (open) html += '</ul>';
  return html;
}

export function stepItems(steps) {
  // Geeft een lijst met { heading } of { text, n } terug, met doorlopende nummering.
  let n = 0;
  return (steps || []).map(s => isHeading(s) ? { heading: s.replace(/:\s*$/, '') } : { text: s, n: ++n });
}


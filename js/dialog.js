// Eigen bevestigingsvenster. window.confirm() wordt in sommige omgevingen
// (bijv. ingebouwde browsers en sommige app-weergaven) stil overgeslagen.
import { esc } from './util.js';

export function confirmDialog(message, { ok = 'OK', cancel = 'Annuleren', danger = false } = {}) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = `
      <div class="dialog confirm" role="alertdialog" aria-modal="true">
        <p class="confirm-msg">${esc(message)}</p>
        <div class="confirm-btns">
          <button class="btn" data-r="0">${esc(cancel)}</button>
          <button class="btn ${danger ? 'danger-fill' : 'primary'}" data-r="1">${esc(ok)}</button>
        </div>
      </div>`;
    const done = v => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    // Enter werkt vanzelf op de knop met de focus, dus op Annuleren annuleert het ook echt.
    const onKey = e => { if (e.key === 'Escape') done(false); };
    overlay.addEventListener('click', e => {
      if (e.target === overlay) return done(false);
      const b = e.target.closest('[data-r]');
      if (b) done(b.dataset.r === '1');
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
    overlay.querySelector('[data-r="1"]').focus();
  });
}

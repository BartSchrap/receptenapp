// Kringen: samen recepten delen met familie of vrienden.
// Schermen: overzicht in Instellingen, #/kring/<id>, #/uitnodiging/<code>, en het venster "Delen" bij een recept.
import * as cloud from './cloud.js';
import { esc } from './util.js';
import { confirmDialog } from './dialog.js';
import { renderSignInForm } from './signin.js';
// app.js geeft deze door (niet importeren: app.js wordt met ?v=... geladen en zou dan dubbel starten).
let toast = msg => console.log(msg);
export function setupCircles(deps) { ({ toast } = deps); }

const errText = e => (e instanceof TypeError || !navigator.onLine) ? 'Geen internetverbinding. Kringen beheren kan alleen online.' : e.message;

// ---------- Overzicht (in Instellingen) ----------

export async function renderCirclesSection(el) {
  if (!el) return;
  if (!cloud.isLoggedIn()) {
    el.innerHTML = `<h2>Kringen</h2><p class="muted">Maak hierboven een account of log in om recepten te delen met familie of vrienden.</p>`;
    return;
  }
  el.innerHTML = `<h2>Kringen</h2><p class="muted">Laden…</p>`;
  let circles;
  try { circles = await cloud.listCircles(); } catch (e) {
    el.innerHTML = `<h2>Kringen</h2><p class="error">${esc(errText(e))}</p>`;
    return;
  }
  el.innerHTML = `
    <h2>Kringen</h2>
    <p>Een kring is een groep mensen met wie je recepten deelt, bijvoorbeeld je familie. Je kiest per recept met welke kring je het deelt; de rest blijft privé.</p>
    ${circles.length ? `<ul class="circle-list">${circles.map(c => `
      <li><a href="#/kring/${esc(c.id)}"><strong>${esc(c.name)}</strong>
        <span class="muted">${c.members} ${c.members === 1 ? 'lid' : 'leden'}${c.role === 'beheerder' ? ', jij bent beheerder' : ''}</span></a></li>`).join('')}</ul>`
      : '<p class="muted">Je zit nog in geen enkele kring.</p>'}
    <form id="new-circle" class="inline-form" novalidate>
      <label class="full">Naam nieuwe kring<input id="circle-name" maxlength="60" placeholder="bijvoorbeeld: Familie"></label>
      <label class="full">Jouw naam in de kring<input id="circle-me" maxlength="40" value="${esc(cloud.myName())}" placeholder="bijvoorbeeld: Bart"></label>
      <p class="actions"><button class="btn primary" type="submit">Kring maken</button> <span class="muted" id="circle-status"></span></p>
    </form>`;
  el.querySelector('#new-circle').onsubmit = async e => {
    e.preventDefault();
    const name = el.querySelector('#circle-name').value.trim();
    const me = el.querySelector('#circle-me').value.trim();
    const out = el.querySelector('#circle-status');
    if (!name) { out.textContent = 'Geef de kring een naam.'; return; }
    if (!me) { out.textContent = 'Vul je naam in, zodat anderen zien wie je bent.'; return; }
    out.textContent = 'Maken…';
    try {
      const id = await cloud.createCircle(name, me);
      toast('Kring gemaakt');
      location.hash = `#/kring/${id}`;
    } catch (err) { out.textContent = errText(err); }
  };
}

// ---------- Eén kring ----------

export async function renderCircle(app, header, cid) {
  app.innerHTML = `${header('Kring', { back: '#/instellingen' })}<div class="page settings"><p class="muted">Laden…</p></div>`;
  if (!cloud.isLoggedIn()) { location.hash = '#/instellingen'; return; }
  let c;
  try { c = await cloud.getCircle(cid); } catch (e) {
    app.querySelector('.page').innerHTML = `<p class="error">${esc(errText(e))}</p>`;
    return;
  }
  if (!c) { toast('Kring niet gevonden'); location.hash = '#/instellingen'; return; }
  const me = cloud.myId();
  const admins = c.members.filter(m => m.role === 'beheerder').length;
  const date = d => new Date(d).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long' });

  app.innerHTML = `
    ${header(c.name, { back: '#/instellingen' })}
    <div class="page settings">
      <section>
        <h2>Leden</h2>
        <ul class="member-list">${c.members.map(m => `
          <li>
            <span><strong>${esc(m.display_name || 'Naamloos')}</strong>${m.user_id === me ? ' (jij)' : ''}<br>
              <span class="muted">${m.role === 'beheerder' ? 'Beheerder' : 'Lid'}</span></span>
            ${c.admin && m.user_id !== me ? `<span class="member-actions">
              <button class="btn" data-role="${esc(m.user_id)}" data-to="${m.role === 'beheerder' ? 'lid' : 'beheerder'}">${m.role === 'beheerder' ? 'Maak lid' : 'Maak beheerder'}</button>
              <button class="btn link" data-remove="${esc(m.user_id)}" data-name="${esc(m.display_name)}">Verwijderen</button></span>` : ''}
          </li>`).join('')}</ul>
        <p class="muted">${c.recipeCount} ${c.recipeCount === 1 ? 'recept' : 'recepten'} gedeeld in deze kring. Beheerders kunnen mensen uitnodigen en verwijderen; leden kunnen recepten bekijken, delen en kopiëren. Alleen de maker van een recept kan het wijzigen.</p>
      </section>
      ${c.admin ? `<section>
        <h2>Uitnodigen</h2>
        <p>Maak een uitnodigingslink en stuur die via WhatsApp, mail of sms. Wie de link opent, maakt een account (of logt in) en wordt lid. Een link is 7 dagen geldig.</p>
        <p><button class="btn primary" id="invite">Uitnodigingslink maken</button></p>
        <div id="invite-out"></div>
        ${c.invites.length ? `<h3>Openstaande uitnodigingen</h3><ul class="invite-list">${c.invites.map(i => `
          <li><span><code>${esc(i.code)}</code> <span class="muted">geldig tot ${date(i.expires_at)}</span></span>
            <span><button class="btn" data-share="${esc(i.code)}">Delen</button> <button class="btn link" data-revoke="${esc(i.code)}">Intrekken</button></span></li>`).join('')}</ul>` : ''}
      </section>
      <section>
        <h2>Naam van de kring</h2>
        <form id="rename" class="inline-form" novalidate>
          <label class="full">Naam<input id="new-name" maxlength="60" value="${esc(c.name)}"></label>
          <p class="actions"><button class="btn" type="submit">Opslaan</button></p>
        </form>
      </section>` : ''}
      <section>
        <h2>Jouw naam in deze kring</h2>
        <form id="my-name" class="inline-form" novalidate>
          <label class="full">Naam<input id="me-name" maxlength="40" value="${esc((c.me && c.me.display_name) || cloud.myName())}"></label>
          <p class="actions"><button class="btn" type="submit">Opslaan</button></p>
        </form>
      </section>
      <section>
        <h2>Verlaten</h2>
        <p class="muted">Verlaat je de kring, dan verdwijnen jouw gedeelde recepten uit de kring (ze blijven in jouw eigen verzameling) en zie je de recepten van de anderen niet meer.${c.admin && admins === 1 && c.members.length > 1 ? ' Je bent de enige beheerder; het langst zittende lid wordt dan beheerder.' : ''}</p>
        <p><button class="btn danger" id="leave">Kring verlaten</button>
        ${c.admin ? ' <button class="btn danger" id="delete-circle">Kring opheffen</button>' : ''}</p>
      </section>
    </div>`;

  const page = app.querySelector('.page');
  const reload = () => renderCircle(app, header, cid);
  const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(errText(e)); } };

  page.addEventListener('click', guard(async e => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.role) {
      await cloud.setRole(cid, t.dataset.role, t.dataset.to);
      toast('Rol aangepast');
      reload();
    } else if (t.dataset.remove) {
      if (!await confirmDialog(`${t.dataset.name || 'Dit lid'} uit de kring verwijderen? Diens gedeelde recepten verdwijnen dan uit de kring.`, { ok: 'Verwijderen', danger: true })) return;
      await cloud.removeMember(cid, t.dataset.remove);
      toast('Verwijderd uit de kring');
      reload();
    } else if (t.dataset.revoke) {
      await cloud.revokeInvite(t.dataset.revoke);
      toast('Uitnodiging ingetrokken');
      reload();
    } else if (t.dataset.share) {
      shareInvite(c.name, t.dataset.share);
    }
  }));

  const inviteBtn = app.querySelector('#invite');
  if (inviteBtn) inviteBtn.onclick = guard(async () => {
    inviteBtn.disabled = true;
    const code = await cloud.createInvite(cid);
    const url = cloud.inviteUrl(code);
    app.querySelector('#invite-out').innerHTML = `
      <p>Je uitnodigingslink:</p>
      <p><input class="invite-url" readonly value="${esc(url)}"></p>
      <p class="actions"><button class="btn primary" id="share-new">Delen…</button> <button class="btn" id="copy-new">Kopiëren</button></p>`;
    app.querySelector('#share-new').onclick = () => shareInvite(c.name, code);
    app.querySelector('#copy-new').onclick = () => copy(url);
    inviteBtn.disabled = false;
  });

  const rename = app.querySelector('#rename');
  if (rename) rename.onsubmit = guard(async e => {
    e.preventDefault();
    const name = app.querySelector('#new-name').value.trim();
    if (!name) return;
    await cloud.renameCircle(cid, name);
    toast('Naam opgeslagen');
    reload();
  });
  app.querySelector('#my-name').onsubmit = guard(async e => {
    e.preventDefault();
    const name = app.querySelector('#me-name').value.trim();
    if (!name) return;
    await cloud.setMyDisplayName(cid, name);
    toast('Naam opgeslagen');
    reload();
  });
  app.querySelector('#leave').onclick = guard(async () => {
    if (!await confirmDialog(`De kring "${c.name}" verlaten?`, { ok: 'Verlaten', danger: true })) return;
    await cloud.leaveCircle(cid);
    toast('Kring verlaten');
    location.hash = '#/instellingen';
  });
  const del = app.querySelector('#delete-circle');
  if (del) del.onclick = guard(async () => {
    if (!await confirmDialog(`De kring "${c.name}" opheffen voor iedereen? Alle recepten blijven bij hun eigenaar, maar worden niet meer gedeeld.`, { ok: 'Opheffen', danger: true })) return;
    await cloud.deleteCircle(cid);
    toast('Kring opgeheven');
    location.hash = '#/instellingen';
  });
}

async function shareInvite(circleName, code) {
  const url = cloud.inviteUrl(code);
  const text = `Je bent uitgenodigd voor de receptenkring "${circleName}". Open deze link om mee te doen:`;
  if (navigator.share) {
    try { await navigator.share({ title: 'Uitnodiging receptenkring', text, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  copy(url);
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Link gekopieerd'); }
  catch (e) { toast('Kopiëren lukte niet; selecteer de link en kopieer hem zelf.'); }
}

// ---------- Uitnodiging openen ----------

export async function renderInvite(app, header, code) {
  app.innerHTML = `${header('Uitnodiging', { back: '#/' })}<div class="page settings"><p class="muted">Uitnodiging ophalen…</p></div>`;
  let info;
  try { info = await cloud.inviteInfo(code); } catch (e) {
    app.querySelector('.page').innerHTML = `<p class="error">${esc(errText(e))}</p>`;
    return;
  }
  const page = app.querySelector('.page');
  if (!info || info.expired) {
    page.innerHTML = `<section><h2>Deze uitnodiging werkt niet meer</h2><p>De link is verlopen of ingetrokken. Vraag degene die je uitnodigde om een nieuwe link.</p><p><a class="btn" href="#/">Naar de recepten</a></p></section>`;
    return;
  }
  if (info.member) {
    page.innerHTML = `<section><h2>Je bent al lid van "${esc(info.circle_name)}"</h2><p><a class="btn primary" href="#/kring/${esc(info.circle_id)}">Bekijk de kring</a> <a class="btn" href="#/">Naar de recepten</a></p></section>`;
    return;
  }
  const by = info.invited_by ? `${esc(info.invited_by)} nodigt je uit` : 'Je bent uitgenodigd';
  const nameField = `<label class="full">Je naam<input id="join-name" maxlength="40" autocomplete="given-name" value="${esc(pendingName(code) || cloud.myName())}" placeholder="Zo zien de anderen je"></label>`;
  if (!cloud.isLoggedIn()) {
    const draw = mode => {
      page.classList.add('signin');
      page.innerHTML = `
        <h2>${by} voor "${esc(info.circle_name)}"</h2>
        <p>${mode === 'new' ? 'Maak een account' : 'Log in'}, dan zie je meteen de recepten van deze kring. Jouw eigen recepten blijven privé, tot je er zelf een deelt.</p>
        <div id="signin"></div>`;
      let nameInput = null;
      // Onthouden, zodat lid worden ook lukt als het inloggen via een omweg gaat (bijv. een link in de mail).
      const remember = () => localStorage.setItem(PENDING, JSON.stringify({ code, name: nameInput.value.trim() }));
      renderSignInForm(page.querySelector('#signin'), {
        mode, nameField, suffix: ' en meedoen',
        before: say => {
          remember();
          if (!nameInput.value.trim()) { say('Vul je naam in.', nameInput); return false; }
          return true;
        },
        onSwitch: draw,
      });
      nameInput = page.querySelector('#join-name');
      nameInput.addEventListener('input', remember);
      remember();
    };
    draw('new');
    const onStatus = async () => {
      const here = () => location.hash.startsWith(`#/uitnodiging/${code}`);
      if (here() && !cloud.isLoggedIn()) return;
      window.removeEventListener('sync-status', onStatus);
      if (!here()) return;
      await acceptPendingInvite();
      if (here()) renderInvite(app, header, code); // lukte niet: toon de knop om het opnieuw te proberen
    };
    window.addEventListener('sync-status', onStatus);
    return;
  }
  page.innerHTML = `
    <section>
      <h2>${by} voor de kring "${esc(info.circle_name)}"</h2>
      <p>In een kring delen mensen recepten met elkaar. Jouw eigen recepten blijven privé, tenzij je ze zelf deelt.</p>
      <form id="join" class="fields-box" novalidate>
        ${nameField}
        <p class="actions"><button class="btn primary" type="submit">Lid worden</button> <span class="muted" id="join-status"></span></p>
      </form>
    </section>`;
  const nameInput = page.querySelector('#join-name');
  page.querySelector('#join').onsubmit = async e => {
    e.preventDefault();
    const name = nameInput.value.trim();
    const out = page.querySelector('#join-status');
    if (!name) { out.textContent = 'Vul je naam in.'; return; }
    out.textContent = 'Lid worden…';
    try {
      const cid = await cloud.acceptInvite(code, name);
      localStorage.removeItem(PENDING);
      toast(`Welkom in ${info.circle_name}`);
      location.hash = `#/kring/${cid}`;
    } catch (err) { out.textContent = errText(err); }
  };
}

// Uitnodiging die nog wacht tot je bent ingelogd.
const PENDING = 'pendingInvite';
function pendingName(code) {
  try { const p = JSON.parse(localStorage.getItem(PENDING)); return p && p.code === code ? p.name : ''; } catch (e) { return ''; }
}
let accepting = false;
export async function acceptPendingInvite() {
  if (accepting || !cloud.isLoggedIn()) return;
  let p;
  try { p = JSON.parse(localStorage.getItem(PENDING)); } catch (e) { p = null; }
  if (!p || !p.code) return;
  accepting = true;
  try {
    const name = p.name || cloud.myName() || (cloud.status().email || '').split('@')[0];
    const cid = await cloud.acceptInvite(p.code, name);
    localStorage.removeItem(PENDING);
    const info = await cloud.inviteInfo(p.code).catch(() => null);
    toast(info ? `Je bent nu lid van ${info.circle_name}` : 'Je bent nu lid van de kring');
    location.hash = `#/kring/${cid}`;
  } catch (e) {
    if (/verlopen|ingetrokken/i.test(e.message)) { localStorage.removeItem(PENDING); toast(e.message); location.hash = `#/uitnodiging/${p.code}`; }
    else toast('Lid worden lukte nog niet: ' + errText(e));
  } finally { accepting = false; }
}

// ---------- Recepten delen (één of meerdere) ----------

// Toont per kring een vinkje. Bij meerdere recepten: aangevinkt = alle gedeeld,
// half = sommige gedeeld (blijft zo tenzij je erop tikt). Geeft true als er iets is opgeslagen.
export async function openShareDialog(recipes) {
  const list = Array.isArray(recipes) ? recipes : [recipes];
  if (!list.length) return false;
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = `<div class="dialog share-dialog" role="dialog" aria-modal="true" aria-label="Delen"><h2>Delen</h2><p class="muted">Laden…</p></div>`;
    document.body.appendChild(overlay);
    const box = overlay.querySelector('.dialog');
    let saved = false;
    const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(saved); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    (async () => {
      let circles, shares;
      try {
        [circles, shares] = await Promise.all([cloud.listCircles(), cloud.getSharesFor(list.map(r => r.id)).catch(() => ({}))]);
      } catch (e) {
        box.innerHTML = `<h2>Delen</h2><p class="error">${esc(errText(e))}</p><p><button class="btn" id="x">Sluiten</button></p>`;
        box.querySelector('#x').onclick = close;
        return;
      }
      if (!circles.length) {
        box.innerHTML = `<h2>Delen</h2><p>Je zit nog in geen enkele kring. Maak eerst een kring, bijvoorbeeld "Familie", en nodig mensen uit.</p>
          <p class="actions"><a class="btn primary" href="#/instellingen" id="go">Naar kringen</a> <button class="btn" id="x">Sluiten</button></p>`;
        box.querySelector('#x').onclick = close;
        box.querySelector('#go').onclick = close;
        return;
      }
      const countIn = cid => list.filter(r => (shares[r.id] || []).includes(cid)).length;
      const title = list.length === 1 ? `"${esc(list[0].title)}" delen` : `${list.length} recepten delen`;
      box.innerHTML = `
        <h2>${title}</h2>
        <p class="muted">Vink de kringen aan waarmee je ${list.length === 1 ? 'dit recept' : 'deze recepten'} wilt delen. Leden kunnen ze bekijken en een eigen kopie maken; alleen jij kunt ze wijzigen.</p>
        <div class="share-options">${circles.map(c => {
          const n = countIn(c.id);
          const state = n === 0 ? 'none' : n === list.length ? 'all' : 'some';
          return `<label class="check"><input type="checkbox" value="${esc(c.id)}" data-start="${state}" ${state === 'all' ? 'checked' : ''}> ${esc(c.name)}
            <span class="muted">(${c.members} ${c.members === 1 ? 'lid' : 'leden'}${state === 'some' ? `; nu ${n} van ${list.length} gedeeld` : ''})</span></label>`;
        }).join('')}</div>
        <p class="actions"><button class="btn primary" id="save">Opslaan</button> <button class="btn" id="x">Annuleren</button> <span class="muted" id="share-status"></span></p>`;
      for (const cb of box.querySelectorAll('input[data-start="some"]')) cb.indeterminate = true;
      box.querySelector('#x').onclick = close;
      box.querySelector('#save').onclick = async () => {
        const add = [], remove = [];
        for (const cb of box.querySelectorAll('.share-options input')) {
          if (cb.indeterminate) continue; // niet aangeraakt: laten zoals het is
          if (cb.checked && cb.dataset.start !== 'all') add.push(cb.value);
          if (!cb.checked && cb.dataset.start !== 'none') remove.push(cb.value);
        }
        if (!add.length && !remove.length) { close(); return; }
        const out = box.querySelector('#share-status');
        out.textContent = 'Opslaan…';
        box.querySelector('#save').disabled = true;
        try {
          await cloud.changeShares(list.map(r => r.id), { add, remove });
          saved = true;
          const names = ids => circles.filter(c => ids.includes(c.id)).map(c => c.name).join(' en ');
          const what = list.length === 1 ? 'Recept' : `${list.length} recepten`;
          toast(add.length ? `${what} gedeeld met ${names(add)}` : `${what} niet meer gedeeld met ${names(remove)}`);
          close();
        } catch (e) { out.textContent = errText(e); box.querySelector('#save').disabled = false; }
      };
    })();
  });
}

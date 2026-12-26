// Aanmelden: welkomstscherm en het formulier voor account maken of inloggen.
// Het formulier staat ook op de uitnodigingspagina (circles.js), daar met een naamveld erbij.
import * as cloud from './cloud.js';
import { esc } from './util.js';

const SKIP_WELCOME = 'skipWelcome';
let email = ''; // blijft staan als je wisselt tussen account maken en inloggen

export function shouldWelcome(recipes) {
  return !recipes.length && !cloud.isLoggedIn() && !localStorage.getItem(SKIP_WELCOME);
}

export function renderWelcome(app, header, onSkip) {
  app.innerHTML = `
    ${header('Receptenapp')}
    <div class="page welcome">
      <h2>Al je recepten bij elkaar</h2>
      <p>Met een account staan je recepten veilig bewaard en heb je ze op al je apparaten.</p>
      <a class="btn primary big" href="#/account-maken">Account maken</a>
      <a class="btn big" href="#/inloggen">Ik heb al een account</a>
      <button class="btn link" id="skip-welcome" type="button">Eerst rondkijken zonder account</button>
      <p class="muted">Uitnodiging gekregen? Open dan de link uit dat bericht.</p>
    </div>`;
  app.querySelector('#skip-welcome').onclick = () => { localStorage.setItem(SKIP_WELCOME, '1'); onSkip(); };
}

export function renderSignInPage(app, header, mode, { back = '#/', onDone }) {
  const isNew = mode === 'new';
  app.innerHTML = `
    ${header(isNew ? 'Account maken' : 'Inloggen', { back })}
    <div class="page signin settings">
      <p>${isNew ? 'Je recepten blijven privé, tot je er zelf een deelt.' : 'Log in met het e-mailadres en wachtwoord van je account.'}</p>
      <div id="signin"></div>
    </div>`;
  const from = back === '#/instellingen' ? '?van=instellingen' : '';
  renderSignInForm(app.querySelector('#signin'), {
    mode,
    onSwitch: m => { location.hash = `#/${m === 'new' ? 'account-maken' : 'inloggen'}${from}`; },
    onDone,
  });
}

// mode: 'new' (account maken) of 'login'. nameField: extra HTML boven het e-mailadres.
// before() draait vóór het versturen en geeft false terug als er nog iets ontbreekt.
export function renderSignInForm(el, { mode, nameField = '', suffix = '', before = () => true, onSwitch, onDone = () => {} }) {
  const isNew = mode === 'new';
  const label = (isNew ? 'Account maken' : 'Inloggen') + suffix;
  el.innerHTML = `
    <form id="login-form" novalidate>
      <div class="fields-box">
        ${nameField}
        <label class="full">E-mailadres<input id="login-email" type="email" autocomplete="username" inputmode="email" value="${esc(email)}" placeholder="naam@voorbeeld.nl"></label>
        <label class="full">${isNew ? 'Kies een wachtwoord' : 'Wachtwoord'}<input id="login-pw" type="password" autocomplete="${isNew ? 'new-password' : 'current-password'}" placeholder="${isNew ? 'Minstens 8 tekens' : 'Je wachtwoord'}"></label>
        <label class="check"><input type="checkbox" id="login-show"> Wachtwoord tonen</label>
      </div>
      <p id="login-status" class="form-status" role="status"></p>
      <button class="btn primary big" id="login-btn" type="submit">${esc(label)}</button>
      <button class="btn link" id="login-switch" type="button">${isNew ? 'Ik heb al een account' : 'Ik heb nog geen account'}</button>
      ${isNew ? '' : '<button class="btn link" id="link-btn" type="button">Wachtwoord vergeten? Stuur me een inloglink</button>'}
    </form>`;
  const $ = s => el.querySelector(s);
  const mail = $('#login-email'), pw = $('#login-pw'), out = $('#login-status'), btn = $('#login-btn');
  const say = (msg, field) => { out.textContent = msg; if (field) field.focus(); };
  const readEmail = () => {
    email = mail.value.trim();
    if (/^\S+@\S+\.\S+$/.test(email)) return true;
    say('Vul een geldig e-mailadres in.', mail);
    return false;
  };
  const busy = async fn => {
    btn.disabled = true;
    try { await fn(); } catch (e) {
      say(e instanceof TypeError ? 'Geen verbinding. Controleer je internet en probeer het opnieuw.' : e.message);
    } finally { btn.disabled = false; }
  };
  mail.oninput = () => { email = mail.value.trim(); };
  $('#login-show').onchange = e => { pw.type = e.target.checked ? 'text' : 'password'; };
  $('#login-switch').onclick = () => onSwitch(isNew ? 'login' : 'new');
  $('#login-form').onsubmit = e => {
    e.preventDefault();
    if (btn.disabled) return;
    say('');
    if (!before(say) || !readEmail()) return;
    if (isNew && pw.value.length < 8) { say('Kies een wachtwoord van minstens 8 tekens.', pw); return; }
    if (!pw.value) { say('Vul je wachtwoord in.', pw); return; }
    say(isNew ? 'Account maken…' : 'Inloggen…');
    busy(async () => {
      if (isNew && !await cloud.signUp(email, pw.value)) {
        say('Bijna klaar: klik op de link in de mail die je net kreeg om je adres te bevestigen. Daarna kun je inloggen.');
        return;
      }
      if (!isNew) await cloud.loginWithPassword(email, pw.value);
      cloud.scheduleSync(0);
      onDone();
    });
  };
  if ($('#link-btn')) $('#link-btn').onclick = () => {
    if (!before(say) || !readEmail()) return;
    say('Versturen…');
    busy(async () => {
      await cloud.sendLoginLink(email);
      say('Inloglink verstuurd. Kijk in je mail (ook bij ongewenst) en open de link op dit apparaat.');
    });
  };
}

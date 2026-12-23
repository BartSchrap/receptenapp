// Cloud-synchronisatie met Supabase (stap 1: eigen recepten op al je apparaten).
// Werkt "offline eerst": de app leest en schrijft altijd lokaal (db.js). Wijzigingen
// gaan in een wachtrij en worden verstuurd zodra er internet is.
// Inloggen gaat met een code per e-mail (geen wachtwoord). Een code werkt ook in de
// app op het beginscherm van de iPad; een inloglink zou in Safari openen.
import * as db from './db.js';

export const SUPABASE_URL = 'https://azurgywoggdjeeapnbtk.supabase.co';
const SUPABASE_KEY = 'sb_publishable_25yyhuHGaV_dTI7WfMD2tg_VKADaKEY';
const BUCKET = 'fotos';

const K = {
  session: 'cloud:session',
  user: 'sync:user',          // id van het account waaraan dit apparaat gekoppeld is
  dirty: 'sync:dirty',        // ids die nog naar de cloud moeten
  deleted: 'sync:deleted',    // ids die in de cloud verwijderd moeten worden
  lastPull: 'sync:lastPull',  // tijd van de laatst opgehaalde wijziging (servertijd)
  lastSync: 'sync:lastSync',  // wanneer de laatste sync klaar was (voor de weergave)
  localOnly: 'sync:localOnly', // recepten die bij het koppelen bewust lokaal zijn gehouden
};

const readJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
const writeJson = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const readSet = k => new Set(readJson(k, []));
const writeSet = (k, s) => writeJson(k, [...s]);

// ---------- Inloggen ----------

export function getSession() { return readJson(K.session, null); }
export function currentUser() { const s = getSession(); return s ? s.user : null; }
export function isLoggedIn() { return !!getSession(); }

function storeSession(data) {
  const s = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
    user: { id: data.user.id, email: data.user.email },
  };
  writeJson(K.session, s);
  return s;
}

async function authFetch(path, body, { method = 'POST', token = '' } = {}) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    method,
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(authMessage(data, res.status));
  return data;
}

function authMessage(data, status) {
  const msg = data.msg || data.message || data.error_description || data.error || '';
  if (status === 429 || /rate limit/i.test(msg)) return 'Er zijn net te veel codes verstuurd. Wacht even en probeer het later opnieuw.';
  if (/invalid login credentials/i.test(msg)) return 'E-mailadres of wachtwoord klopt niet.';
  if (/not confirmed/i.test(msg)) return 'Bevestig eerst je e-mailadres via de link in de mail die je kreeg.';
  if (/already registered|already exists/i.test(msg)) return 'Er bestaat al een account met dit adres. Log in, of laat een inloglink sturen als je nog geen wachtwoord hebt.';
  if (/password should be|weak/i.test(msg)) return 'Kies een langer wachtwoord (minstens 8 tekens).';
  if (/same.*password|different from the old/i.test(msg)) return 'Dit is al je huidige wachtwoord.';
  if (/error sending/i.test(msg)) return 'Supabase kon de mail niet versturen. Controleer de mailinstellingen (SMTP) van het project.';
  if (/expired|invalid/i.test(msg)) return 'Deze code of link klopt niet of is verlopen. Vraag een nieuwe aan.';
  return msg || `Fout ${status}`;
}

const redirectTo = () => `redirect_to=${encodeURIComponent(location.origin + location.pathname)}`;

// Inloglink per e-mail (ook om de eerste keer of na "wachtwoord vergeten" binnen te komen).
export async function sendLoginLink(email) {
  await authFetch(`otp?${redirectTo()}`, { email, create_user: true });
}
export const sendLoginCode = sendLoginLink;

export async function loginWithPassword(email, password) {
  const data = await authFetch('token?grant_type=password', { email, password });
  const s = storeSession(data);
  emitStatus();
  return s;
}

// Account aanmaken. Geeft true als je direct bent ingelogd, false als je eerst je adres moet bevestigen.
export async function signUp(email, password) {
  const data = await authFetch(`signup?${redirectTo()}`, { email, password });
  if (data.access_token) { storeSession(data); emitStatus(); return true; }
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new Error('Er bestaat al een account met dit adres. Log in, of laat een inloglink sturen als je nog geen wachtwoord hebt.');
  }
  return false;
}

export async function setPassword(password) {
  const token = await validToken();
  if (!token) throw new Error('Niet ingelogd');
  await authFetch('user', { password }, { method: 'PUT', token });
  passwordRecovery = false;
}

export let passwordRecovery = false;

export async function verifyLoginCode(email, code) {
  const data = await authFetch('verify', { type: 'email', email, token: code.replace(/\s/g, '') });
  return storeSession(data);
}

async function validToken() {
  let s = getSession();
  if (!s) return null;
  if (s.expires_at - 60 > Date.now() / 1000) return s.access_token;
  try {
    const data = await authFetch('token?grant_type=refresh_token', { refresh_token: s.refresh_token });
    s = storeSession(data);
    return s.access_token;
  } catch (e) {
    if (!navigator.onLine || e instanceof TypeError) throw e; // geen verbinding: later opnieuw
    localStorage.removeItem(K.session);                    // sessie echt verlopen
    emitStatus();
    return null;
  }
}

export async function logout() {
  const s = getSession();
  if (s) {
    fetch(`${SUPABASE_URL}/auth/v1/logout`, {
      method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access_token}` },
    }).catch(() => {});
  }
  // De recepten blijven op dit apparaat staan; alleen de koppeling verdwijnt.
  for (const k of Object.values(K)) localStorage.removeItem(k);
  emitStatus();
}

// ---------- Database en foto-opslag ----------

async function api(path, { method = 'GET', body, headers = {}, raw = false } = {}) {
  const token = await validToken();
  if (!token) throw new Error('Niet ingelogd');
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, ...(body && !(body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    let msg = t;
    try { const j = JSON.parse(t); msg = j.message || j.error || t; } catch (e) { /* */ }
    if (/relation .*recipes.* does not exist|Could not find the table/i.test(msg)) msg = 'De database is nog niet ingericht (het SQL-script is nog niet uitgevoerd).';
    throw new Error(msg || `Fout ${res.status}`);
  }
  if (raw) return res;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function photoSig(dataUrl) {
  // Korte vingerafdruk van de foto, zodat we alleen uploaden als hij veranderd is.
  let h = 0;
  const step = Math.max(1, Math.floor(dataUrl.length / 4000));
  for (let i = 0; i < dataUrl.length; i += step) h = (h * 31 + dataUrl.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + dataUrl.length.toString(36);
}

async function dataUrlToBlob(dataUrl) { return (await fetch(dataUrl)).blob(); }
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

async function uploadPhoto(uid, r) {
  const sig = photoSig(r.photo);
  if (r.photoPath && r.photoSig === sig) return false;
  const old = r.photoPath;
  const blob = await dataUrlToBlob(r.photo);
  const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
  const path = `${uid}/${r.id}-${sig}.${ext}`;
  await api(`/storage/v1/object/${BUCKET}/${path}`, { method: 'POST', body: blob, headers: { 'x-upsert': 'true', 'Content-Type': blob.type || 'image/jpeg' } });
  r.photoPath = path;
  r.photoSig = sig;
  if (old && old !== path) removePhoto(old);
  return true;
}

function removePhoto(path) {
  return api(`/storage/v1/object/${BUCKET}`, { method: 'DELETE', body: { prefixes: [path] } }).catch(() => {});
}

async function downloadPhoto(path) {
  const res = await api(`/storage/v1/object/authenticated/${BUCKET}/${path}`, { raw: true });
  return blobToDataUrl(await res.blob());
}

// ---------- Synchronisatie ----------

let syncing = null;
let again = false;
let lastError = '';
let timer = null;

export function status() {
  const s = getSession();
  return {
    loggedIn: !!s,
    email: s ? s.user.email : '',
    pending: readSet(K.dirty).size + readSet(K.deleted).size,
    lastSync: localStorage.getItem(K.lastSync) || '',
    syncing: !!syncing,
    error: lastError,
    localOnly: readSet(K.localOnly).size,
  };
}

function emitStatus() { window.dispatchEvent(new CustomEvent('sync-status', { detail: status() })); }

// Lokale wijzigingen bijhouden zodra dit apparaat aan een account gekoppeld is.
db.onLocalChange((kind, ids) => {
  if (!localStorage.getItem(K.user)) return;
  const dirty = readSet(K.dirty), deleted = readSet(K.deleted), localOnly = readSet(K.localOnly);
  for (const id of ids) {
    localOnly.delete(id);
    if (kind === 'delete') { dirty.delete(id); deleted.add(id); }
    else { deleted.delete(id); dirty.add(id); }
  }
  writeSet(K.dirty, dirty); writeSet(K.deleted, deleted); writeSet(K.localOnly, localOnly);
  scheduleSync(1500);
});

export function scheduleSync(ms = 0) {
  if (!isLoggedIn()) return;
  clearTimeout(timer);
  timer = setTimeout(() => { syncNow().catch(() => {}); }, ms);
}

export function syncNow() {
  if (!isLoggedIn()) return Promise.resolve();
  if (syncing) { again = true; return syncing; }
  syncing = (async () => {
    emitStatus();
    try {
      await runSync();
      lastError = '';
      localStorage.setItem(K.lastSync, new Date().toISOString());
    } catch (e) {
      lastError = (e instanceof TypeError || !navigator.onLine) ? 'Geen verbinding; wordt later opnieuw geprobeerd.' : e.message;
      throw e;
    } finally {
      syncing = null;
      emitStatus();
      if (again) { again = false; scheduleSync(500); }
    }
  })();
  return syncing;
}

const sameRecipeKey = r => `${(r.title || '').trim().toLowerCase()}|${(r.ingredients || '').toString().replace(/\s+/g, ' ').trim().toLowerCase()}`;

async function runSync() {
  const s = getSession();
  if (!s) return;
  const uid = s.user.id;
  const firstLink = localStorage.getItem(K.user) !== uid;
  if (firstLink) {
    // Nieuw gekoppeld (of ander account): alles opnieuw ophalen.
    localStorage.removeItem(K.lastPull);
    writeSet(K.dirty, new Set()); writeSet(K.deleted, new Set());
  }

  const changed = await pull(uid);

  if (firstLink) {
    const remoteIds = new Set(changed.ids);
    const remoteKeys = new Set(changed.keys);
    const local = await db.getAllRecipes();
    const onlyLocal = [];
    for (const r of local) {
      if (remoteIds.has(r.id)) continue;
      if (remoteKeys.has(sameRecipeKey(r))) { await db.deleteSilently(r.id); changed.count++; continue; } // staat al in je account
      onlyLocal.push(r.id);
    }
    localStorage.setItem(K.user, uid);
    if (onlyLocal.length) {
      writeSet(K.localOnly, new Set(onlyLocal));
      window.dispatchEvent(new CustomEvent('sync-local-recipes', { detail: { count: onlyLocal.length } }));
    }
  }

  await push(uid);
  if (changed.count) window.dispatchEvent(new CustomEvent('recipes-synced', { detail: { count: changed.count } }));
}

// Lokale recepten die nog niet in het account staan, alsnog uploaden.
export async function uploadLocalOnly() {
  const ids = readSet(K.localOnly);
  const dirty = readSet(K.dirty);
  for (const id of ids) dirty.add(id);
  writeSet(K.dirty, dirty);
  writeSet(K.localOnly, new Set());
  emitStatus();
  return syncNow();
}
export function keepLocalOnly() { emitStatus(); }

function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

async function pull(uid) {
  const since = localStorage.getItem(K.lastPull);
  const dirty = readSet(K.dirty), deleted = readSet(K.deleted);
  const pageSize = 200;
  let offset = 0, newest = since, count = 0;
  const ids = [], keys = [];
  for (;;) {
    const filter = since ? `&updated_at=gt.${encodeURIComponent(since)}` : '';
    const rows = await api(`/rest/v1/recipes?select=id,data,deleted,updated_at&owner_id=eq.${uid}${filter}&order=updated_at.asc,id.asc&limit=${pageSize}&offset=${offset}`);
    for (const row of rows) {
      if (!newest || row.updated_at > newest) newest = row.updated_at;
      if (dirty.has(row.id) || deleted.has(row.id)) continue; // lokale wijziging gaat voor
      const local = await db.getRecipe(row.id);
      if (row.deleted) {
        if (local) { await db.deleteSilently(row.id); count++; }
        continue;
      }
      const r = { ...row.data, id: row.id };
      ids.push(r.id); keys.push(sameRecipeKey(r));
      if (local) {
        const { photo, ...mine } = local;
        if (stable(mine) === stable(r)) continue; // niets veranderd (bijv. onze eigen upload)
      }
      if (r.photoPath) {
        if (local && local.photo && local.photoPath === r.photoPath) r.photo = local.photo;
        else {
          try { r.photo = await downloadPhoto(r.photoPath); } catch (e) { console.warn('Foto ophalen mislukt', e); r.photo = local ? local.photo || '' : ''; }
        }
      } else {
        r.photo = '';
      }
      await db.putSilently(r);
      count++;
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }
  if (newest) localStorage.setItem(K.lastPull, newest);
  return { count, ids, keys };
}

async function push(uid) {
  // Verwijderingen
  for (const id of readSet(K.deleted)) {
    await api(`/rest/v1/recipes?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: { deleted: true, data: { id } }, headers: { Prefer: 'return=minimal' } });
    const rest = readSet(K.deleted); rest.delete(id); writeSet(K.deleted, rest);
    emitStatus();
  }
  // Nieuwe en gewijzigde recepten
  for (const id of readSet(K.dirty)) {
    const r = await db.getRecipe(id);
    if (r) {
      if (r.photo) {
        if (await uploadPhoto(uid, r)) await db.putSilently(r);
      } else if (r.photoPath) {
        removePhoto(r.photoPath);
        delete r.photoPath; delete r.photoSig;
        await db.putSilently(r);
      }
      const { photo, ...data } = r;
      await api('/rest/v1/recipes?on_conflict=id', {
        method: 'POST',
        body: [{ id: r.id, owner_id: uid, data, deleted: false }],
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      });
    }
    const rest = readSet(K.dirty); rest.delete(id); writeSet(K.dirty, rest);
    emitStatus();
  }
}

// ---------- Inloggen via de link in de e-mail ----------
// Supabase stuurt je na het klikken terug met #access_token=...&refresh_token=...
// (of #error=...). Dat moet weg zijn voordat de router de hash leest.
export let linkLoginError = '';
(() => {
  const h = location.hash.replace(/^#/, '');
  if (!/(^|&)(access_token|error)=/.test(h)) return;
  const p = new URLSearchParams(h);
  history.replaceState(null, '', location.pathname + location.search + '#/instellingen');
  if (p.get('error')) {
    linkLoginError = /expired/i.test(p.get('error_code') || p.get('error_description') || '')
      ? 'Deze inloglink is verlopen. Vraag hieronder een code aan.'
      : (p.get('error_description') || 'Inloggen via de link is mislukt.').replace(/\+/g, ' ');
    return;
  }
  const access = p.get('access_token'), refresh = p.get('refresh_token');
  if (!access || !refresh) return;
  if (p.get('type') === 'recovery' || p.get('type') === 'magiclink') passwordRecovery = true;
  fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${access}` } })
    .then(r => r.ok ? r.json() : Promise.reject(new Error('Gebruiker ophalen mislukt')))
    .then(user => {
      storeSession({ access_token: access, refresh_token: refresh, expires_at: +p.get('expires_at') || 0, expires_in: +p.get('expires_in') || 3600, user });
      emitStatus();
      scheduleSync(100);
    })
    .catch(e => { linkLoginError = e.message; emitStatus(); });
})();

// ---------- Automatisch synchroniseren ----------

window.addEventListener('online', () => scheduleSync(500));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleSync(300); });
scheduleSync(800);

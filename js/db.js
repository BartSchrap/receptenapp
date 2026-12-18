// Opslaglaag. Alle data-toegang loopt via dit bestand, zodat we later
// eenvoudig kunnen overstappen op Supabase (cloud-sync + meerdere gebruikers).

const DB_NAME = 'receptenapp';
const DB_VERSION = 1;
const STORE = 'recepten';

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(mode, fn) {
  return openDb().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    Promise.resolve(fn(store)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'r-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export async function getAllRecipes() {
  const db = await openDb();
  return reqToPromise(db.transaction(STORE).objectStore(STORE).getAll());
}

export async function getRecipe(id) {
  const db = await openDb();
  return reqToPromise(db.transaction(STORE).objectStore(STORE).get(id));
}

export function saveRecipe(recipe) {
  const now = new Date().toISOString();
  const r = { ...recipe };
  if (!r.id) r.id = newId();
  if (!r.createdAt) r.createdAt = now;
  r.updatedAt = now;
  return tx('readwrite', store => { store.put(r); return r; });
}

// Bijwerken zonder updatedAt te wijzigen (bijv. favoriet of 'laatst gekookt').
export function patchRecipe(recipe) {
  return tx('readwrite', store => { store.put(recipe); return recipe; });
}

export function deleteRecipe(id) {
  return tx('readwrite', store => { store.delete(id); });
}

export function importRecipes(list, { overwrite = true } = {}) {
  return tx('readwrite', async store => {
    let count = 0;
    for (const r of list) {
      if (!r || !r.title) continue;
      const rec = { ...r };
      if (!rec.id) rec.id = newId();
      if (!overwrite) {
        const existing = await reqToPromise(store.get(rec.id));
        if (existing) continue;
      }
      store.put(rec);
      count++;
    }
    return count;
  });
}

export async function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      return await navigator.storage.persist();
    }
  } catch (e) { /* niet ondersteund */ }
  return false;
}

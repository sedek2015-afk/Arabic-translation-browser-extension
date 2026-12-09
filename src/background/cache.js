/* Persistent translation cache (IndexedDB in the service worker). */
const DB = 'vat-cache';
const STORE = 'tr';
let dbp = null;

function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
}

function tx(mode, fn) {
  return db().then((d) => new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const st = t.objectStore(STORE);
    const out = fn(st);
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
  }));
}

export async function getMany(keys) {
  const out = new Array(keys.length);
  await tx('readonly', (st) => keys.forEach((k, i) => { const r = st.get(k); r.onsuccess = () => { out[i] = r.result; }; }));
  return out;
}

export async function putMany(entries) {
  if (!entries.length) return;
  await tx('readwrite', (st) => entries.forEach(([k, v]) => st.put(v, k)));
}

export async function count() {
  let n = 0;
  await tx('readonly', (st) => { const r = st.count(); r.onsuccess = () => { n = r.result; }; });
  return n;
}

export async function clear() { await tx('readwrite', (st) => st.clear()); }

export function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

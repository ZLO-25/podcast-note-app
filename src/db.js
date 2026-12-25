// 這台裝置上的資料庫（IndexedDB）。內容都先加密才放進來。
// 同網域（zlo-25.github.io）的其他網頁共用儲存空間，所以名稱加前綴。
const NAME = 'podcast-note';
const STORES = ['files', 'kv', 'session'];
let opening;
const memory = Object.fromEntries(STORES.map((s) => [s, new Map()])); // 無法使用 IndexedDB 時的替代
export let durable = true;

function open() {
  return (opening ??= new Promise((resolve) => {
    let req;
    try { req = indexedDB.open(NAME, 1); } catch { durable = false; return resolve(null); }
    req.onupgradeneeded = () => { for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); };
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); opening = null; };
      resolve(req.result);
    };
    req.onerror = req.onblocked = () => { durable = false; resolve(null); };
  }));
}
async function run(store, mode, fn, fallback) {
  const db = await open();
  if (!db) return fallback(memory[store]);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(new Error(tx.error?.name === 'QuotaExceededError' ? '這台裝置的空間不足，筆記存不進來。' : '這台裝置無法儲存資料。'));
  });
}
export const get = (s, k) => run(s, 'readonly', (o) => o.get(k), (m) => m.get(k));
export const all = (s) => run(s, 'readonly', (o) => o.getAll(), (m) => [...m.values()]);
export const keys = (s) => run(s, 'readonly', (o) => o.getAllKeys(), (m) => [...m.keys()]);
export const put = (s, k, v) => run(s, 'readwrite', (o) => o.put(v, k), (m) => { m.set(k, v); });
export const del = (s, k) => run(s, 'readwrite', (o) => o.delete(k), (m) => { m.delete(k); });
export const clear = async () => { for (const s of STORES) await run(s, 'readwrite', (o) => o.clear(), (m) => m.clear()); };

// 加解密：網頁和電腦上的腳本共用這一份。只用 Web Crypto，不裝套件。
const ITERATIONS = 600_000;
const enc = new TextEncoder();
const dec = new TextDecoder();

// 一次轉一小段：整包展開成參數時，長筆記會讓瀏覽器當掉（測試抓到的 bug）
function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// 密語 → 金鑰。故意算很多次，讓別人猜密語的成本變高。
async function deriveKey(passphrase, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptJSON(obj, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16)); // 每次重新產生
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
  return { v: 1, salt: toB64(salt), iv: toB64(iv), ct: toB64(new Uint8Array(ct)) };
}

export async function decryptJSON(blob, passphrase) {
  try {
    const key = await deriveKey(passphrase, fromB64(blob.salt));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(blob.iv) }, key, fromB64(blob.ct));
    return JSON.parse(dec.decode(plain));
  } catch {
    throw new Error('密語錯誤或檔案損壞');
  }
}

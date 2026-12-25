// 加解密：網頁和電腦上的腳本共用這一份。只用 Web Crypto，不裝套件。
// 檔案格式 { v, salt, iv, ct } 不可以改，改了舊筆記會打不開。
const ITERATIONS = 600_000;
const enc = new TextEncoder();
const dec = new TextDecoder();

// 一次轉一小段：整包展開成參數時，長筆記會讓瀏覽器當掉（測試抓到的 bug）
export function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
export const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// 密語 → 金鑰。故意算很多次，讓別人猜密語的成本變高。
export async function deriveKey(passphrase, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

// 用現成的金鑰加密。同一把金鑰可以重複用，但 iv 每次一定要重新產生。
export async function sealWith(key, saltB64, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
  return { v: 1, salt: saltB64, iv: toB64(iv), ct: toB64(new Uint8Array(ct)) };
}

export async function openWith(key, blob) {
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(blob.iv) }, key, fromB64(blob.ct));
    return JSON.parse(dec.decode(plain));
  } catch {
    throw new Error('密語錯誤或檔案損壞');
  }
}

export async function encryptJSON(obj, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16)); // 每次重新產生
  return sealWith(await deriveKey(passphrase, salt), toB64(salt), obj);
}

export async function decryptJSON(blob, passphrase) {
  let key;
  try { key = await deriveKey(passphrase, fromB64(blob.salt)); } catch { throw new Error('密語錯誤或檔案損壞'); }
  return openWith(key, blob);
}

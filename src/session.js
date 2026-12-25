// 「保持解鎖」：手機切去 Spotify 再回來，瀏覽器常會重新載入網頁，每次都打密語沒人受得了。
// 密語用一把「不能匯出」的金鑰加密後放在這台裝置，到期或按上鎖就刪掉。
import * as db from './db.js';
const HOUR = 3600_000;

export async function remember(passphrase, ms = 12 * HOUR) {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(passphrase));
  await db.put('session', 'unlock', { key, iv, ct, until: Date.now() + ms });
}
export async function recall() {
  const s = await db.get('session', 'unlock').catch(() => null);
  if (!s) return null;
  if (Date.now() > s.until) { await forget(); return null; }
  try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv }, s.key, s.ct)); } catch { return null; }
}
export const forget = () => db.del('session', 'unlock').catch(() => {});

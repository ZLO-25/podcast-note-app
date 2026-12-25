// 保險箱：解鎖後記住算好的金鑰。
// 每把金鑰要算 60 萬次，手機約半秒。同一台裝置共用一個 salt，之後加解密就幾乎不用等。
import { deriveKey, sealWith, openWith, toB64, fromB64 } from './crypto.js';

export class Vault {
  #pass;
  #keys = new Map();
  constructor(passphrase, salt = toB64(crypto.getRandomValues(new Uint8Array(16)))) {
    this.#pass = passphrase;
    this.salt = salt;
  }
  #key(salt) {
    if (!this.#keys.has(salt)) this.#keys.set(salt, deriveKey(this.#pass, fromB64(salt)));
    return this.#keys.get(salt);
  }
  async seal(obj) { return sealWith(await this.#key(this.salt), this.salt, obj); }
  async open(blob) {
    if (!blob?.salt || !blob.iv || !blob.ct) throw new Error('密語錯誤或檔案損壞');
    const key = this.#key(blob.salt);
    // 同一台裝置寫的檔案 salt 都一樣，所以留著最近 8 把。換新手機時幾百集也只要算幾次
    for (const salt of this.#keys.keys()) if (this.#keys.size > 9 && salt !== this.salt && salt !== blob.salt) this.#keys.delete(salt);
    return openWith(await key, blob);
  }
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { Vault } from '../src/vault.js';
import { encryptJSON, decryptJSON } from '../src/crypto.js';

test('和 scripts/ 用同一種格式，兩邊互相打得開', async () => {
  const v = new Vault('test-only-passphrase');
  assert.deepEqual(await decryptJSON(await v.seal({ a: '中文' }), 'test-only-passphrase'), { a: '中文' });
  assert.deepEqual(await v.open(await encryptJSON({ b: 1 }, 'test-only-passphrase')), { b: 1 });
  await assert.rejects(new Vault('wrong').open(await v.seal({})), /密語錯誤/);
  await assert.rejects(v.open({}), /密語錯誤/);
});
test('同一個 salt 重複加密，iv 和密文每次都不同', async () => {
  const v = new Vault('test-only-passphrase'); const [a, b] = [await v.seal({ x: 1 }), await v.seal({ x: 1 })];
  assert.equal(a.salt, b.salt); assert.notEqual(a.iv, b.iv); assert.notEqual(a.ct, b.ct);
});
test('另一台裝置寫的 200 個檔案，5 秒內打得開', async () => {
  const a = new Vault('test-only-passphrase'); const files = await Promise.all(Array.from({ length: 200 }, (_, i) => a.seal({ i })));
  const b = new Vault('test-only-passphrase'); const t = Date.now();
  for (const f of files) await b.open(f);
  assert.ok(Date.now() - t < 5000);
});

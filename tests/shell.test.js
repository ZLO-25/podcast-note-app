import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stamped } from '../tools/stamp.mjs';

const root = path.resolve(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r/g, '');
const src = fs.readdirSync(path.join(root, 'src'), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => `src/${f}`);

test('sw.js 的版本要跟著檔案更新（沒過就跑 node tools/stamp.mjs）', () => assert.equal(read('sw.js'), stamped()));
test('程式不用 innerHTML 這類會執行內容的寫法', () => {
  for (const f of src) assert.doesNotMatch(read(f), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, f);
});
test('CSP：只能連到三個網域，圖片只能來自自己和 Spotify', () => {
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(read('index.html'))[1];
  const rule = Object.fromEntries(csp.split(';').map((r) => { const [k, ...v] = r.trim().split(' '); return [k, v.join(' ')]; }));
  assert.equal(rule['default-src'], "'none'");
  assert.equal(rule['script-src'], "'self'");
  assert.equal(rule['connect-src'], 'https://accounts.spotify.com https://api.spotify.com https://api.github.com');
  assert.equal(rule['img-src'], "'self' https://*.scdn.co https://*.spotifycdn.com");
});
test('樣式和程式都放在 src/，不和第一版的檔名重複（瀏覽器會暫存舊檔 10 分鐘）', () => {
  for (const old of ['app.js', 'style.css', 'lib']) assert.ok(!fs.existsSync(path.join(root, old)), old);
});

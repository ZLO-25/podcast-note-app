// 改完網頁程式後執行：node tools/stamp.mjs
// 依檔案內容算出版本號寫進 sw.js，使用者的裝置才知道有新版本。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..');
const walk = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(`${d}/${f.name}`) : `${d}/${f.name}`));
export function stamped() {
  const files = ['index.html', 'style.css', 'manifest.webmanifest', ...walk('src'), ...walk('icons')].sort();
  const hash = crypto.createHash('sha256');
  const body = fs.readFileSync(path.join(root, 'sw.js'), 'utf8').replace(/\r/g, '');
  for (const f of files) { const b = fs.readFileSync(path.join(root, f)); hash.update(f).update(/\.(png)$/.test(f) ? b : b.toString().replace(/\r/g, '')); }
  hash.update(body.split('\n').filter((l) => !/^const (VERSION|FILES)/.test(l)).join('\n'));
  return body
    .replace(/^const VERSION = .*$/m, `const VERSION = 'pn-${hash.digest('hex').slice(0, 10)}';`)
    .replace(/^const FILES = .*$/m, `const FILES = ${JSON.stringify(['./', ...files.filter((f) => f !== 'index.html')])};`);
}
if (process.argv[1] === import.meta.filename) { fs.writeFileSync(path.join(root, 'sw.js'), stamped()); console.log(/VERSION = '(.*)'/.exec(stamped())[1]); }

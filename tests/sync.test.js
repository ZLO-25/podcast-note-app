import test from 'node:test';
import assert from 'node:assert/strict';
import { Vault } from '../src/vault.js';
import { Sync } from '../src/sync.js';
import { encryptJSON, decryptJSON } from '../src/crypto.js';

const PASS = 'test-only-passphrase';
const meta = { episodeId: 'ep1', title: '第一集', show: '節目', url: '' };
const add = (id, text, ms = 1000) => (d) => d.notes.push({ id, ms, text, at: Date.now(), updatedAt: Date.now() });

function memoryDb() {
  const m = new Map();
  return { m, all: async () => structuredClone([...m.values()]), get: async (_, k) => structuredClone(m.get(k)), put: async (_, k, v) => { m.set(k, structuredClone(v)); }, del: async (_, k) => { m.delete(k); } };
}
// 假的 GitHub：版本不對就回 409，和真的一樣
function fakeRepo() {
  const files = new Map(); let v = 0;
  const repo = { files, writes: 0, reads: 0, fail: null, before: null };
  const guard = () => { if (repo.fail) throw repo.fail; };
  repo.gh = {
    info: async () => (guard(), { default_branch: 'main', private: true }),
    tree: async () => (guard(), { files: new Map([...files].map(([p, f]) => [p, f.sha])), complete: true }),
    read: async (p) => { guard(); repo.reads++; return structuredClone(files.get(p)) ?? null; },
    write: async (p, blob, sha) => {
      guard(); await repo.before?.();
      if ((files.get(p)?.sha ?? null) !== (sha ?? null)) throw Object.assign(new Error('409'), { status: 409 });
      repo.writes++; files.set(p, { sha: 's' + ++v, blob }); return 's' + v;
    },
  };
  return repo;
}
const device = async (repo, db = memoryDb()) => { const s = new Sync({ gh: repo.gh, vault: new Vault(PASS), db, locks: null }); await s.load(); s.db = db; return s; };
const open = (repo) => decryptJSON(repo.files.get('notes/ep1.enc').blob, PASS);

test('寫下就先加密存在裝置，再同步；兩邊都沒有明文', async () => {
  const repo = fakeRepo(); const a = await device(repo);
  await a.edit(meta, add('1', '秘密筆記'));
  assert.equal(a.db.m.size, 1);
  assert.equal(repo.writes, 0);
  await a.run();
  assert.equal(repo.writes, 1); assert.equal(a.pending, 0); assert.equal(a.status.state, 'idle');
  assert.ok(!/秘密|第一集/.test(JSON.stringify([...a.db.m.values(), ...repo.files.values()])));
  assert.equal((await open(repo)).notes[0].t, '00:01');
  a.stop();
});
test('離線記的筆記，重開網頁還在，連上後自動送出', async () => {
  const repo = fakeRepo(); const db = memoryDb(); const a = await device(repo, db);
  repo.fail = Object.assign(new Error('x'), { offline: true });
  await a.edit(meta, add('1', 'A')); await a.run();
  assert.equal(a.status.state, 'offline'); assert.equal(a.pending, 1); a.stop();
  repo.fail = null;
  const b = await device(repo, db);
  assert.equal(b.docs.get('ep1').doc.notes.length, 1); assert.equal(b.pending, 1);
  await b.run(); assert.equal(repo.writes, 1); b.stop();
});
test('兩台裝置同時記同一集，衝突自動合併', async () => {
  const repo = fakeRepo(); const a = await device(repo); const b = await device(repo);
  await a.edit(meta, add('1', 'A')); await b.edit(meta, add('2', 'B', 2000));
  await a.run(); await b.run(); await a.run();
  for (const s of [a, b]) assert.deepEqual(s.docs.get('ep1').doc.notes.map((n) => n.text), ['A', 'B']);
  a.stop(); b.stop();
});
test('送出的瞬間被別台搶先（409），重讀合併後再送', async () => {
  const repo = fakeRepo(); const a = await device(repo);
  await a.edit(meta, add('1', 'A'));
  let once = true;
  repo.before = async () => { if (once) { once = false; repo.files.set('notes/ep1.enc', { sha: 'other', blob: await encryptJSON({ ...meta, notes: [{ t: '00:09', text: '別台', at: 5 }], updatedAt: 5 }, PASS) }); } };
  await a.run();
  assert.deepEqual((await open(repo)).notes.map((n) => n.text), ['A', '別台']); a.stop();
});
test('送出途中又記一筆，不會漏', async () => {
  const repo = fakeRepo(); const a = await device(repo);
  await a.edit(meta, add('1', 'A'));
  let once = true; repo.before = async () => { if (once) { once = false; await a.edit(meta, add('2', 'B')); } };
  await a.run(); assert.equal(a.pending, 1);
  await a.run(); assert.equal((await open(repo)).notes.length, 2); assert.equal(a.pending, 0); a.stop();
});
test('刪除會同步到別台，不會復活', async () => {
  const repo = fakeRepo(); const a = await device(repo); const b = await device(repo);
  await a.edit(meta, add('1', 'A')); await a.run(); await b.run();
  await b.edit(meta, (d) => { d.notes = []; d.deleted['1'] = Date.now() + 1; }); await b.run(); await a.run();
  assert.equal(a.docs.get('ep1').doc.notes.length, 0); a.stop(); b.stop();
});
test('沒有變的檔案不重複下載', async () => {
  const repo = fakeRepo(); const a = await device(repo); const b = await device(repo);
  await a.edit(meta, add('1', 'A')); await a.run(); await b.run();
  const n = repo.reads; await b.run(); await b.run(); assert.equal(repo.reads, n); a.stop(); b.stop();
});
test('token 失效時停下來，筆記仍在裝置上', async () => {
  const repo = fakeRepo(); const a = await device(repo);
  repo.fail = Object.assign(new Error('GitHub token 無效'), { auth: true });
  await a.edit(meta, add('1', 'A')); await a.run();
  assert.equal(a.status.state, 'blocked'); assert.equal(a.pending, 1); a.stop();
});
test('兩個分頁共用同一份裝置資料，不會互相蓋掉', async () => {
  const repo = fakeRepo(); const db = memoryDb(); const a = await device(repo, db); const b = await device(repo, db);
  await a.edit(meta, add('1', 'A')); await b.edit(meta, add('2', 'B')); a.stop(); b.stop();
  const c = await device(repo, db); assert.equal(c.docs.get('ep1').doc.notes.length, 2); c.stop();
});
test('打不開的檔案不影響其他檔案，也不會被覆蓋', async () => {
  const repo = fakeRepo(); const a = await device(repo);
  repo.files.set('notes/bad.enc', { sha: 'x', blob: await encryptJSON({ notes: [] }, 'other-passphrase') });
  await a.edit(meta, add('1', 'A')); await a.run();
  assert.equal(a.unreadable, 1); assert.equal(repo.files.get('notes/bad.enc').sha, 'x'); assert.equal(a.pending, 0); a.stop();
});
test('只加星號、沒寫筆記也會同步到別台；不會變成「最新的筆記」', async () => {
  const repo = fakeRepo(); const a = await device(repo); const b = await device(repo);
  await a.edit(meta, (d) => { d.star = { on: true, at: 5 }; }); await a.run(); await b.run();
  assert.equal(repo.writes, 1); assert.equal(b.docs.get('ep1').doc.star.on, true); assert.equal(b.docs.get('ep1').doc.updatedAt, 0);
  await b.edit(meta, (d) => { d.star = { on: false, at: 6 }; }); await b.run(); await a.run();
  assert.equal(a.docs.get('ep1').doc.star.on, false); assert.equal(a.pending, 0); a.stop(); b.stop();
});
test('還沒同步就取消星號，不留下空檔案', async () => {
  const repo = fakeRepo(); const a = await device(repo);
  await a.edit(meta, (d) => { d.star = { on: true, at: 5 }; }); await a.edit(meta, (d) => { d.star = { on: false, at: 6 }; }); await a.run();
  assert.equal(repo.writes, 0); assert.equal(a.docs.size, 0); a.stop();
});

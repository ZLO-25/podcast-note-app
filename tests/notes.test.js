import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, parseClock, merge, normalize, toMarkdown, matches } from '../src/notes.js';

const doc = (notes, extra = {}) => ({ episodeId: 'e', title: 't', show: 's', url: '', notes, updatedAt: 1, ...extra });
const n = (id, ms, text, updatedAt = 1) => ({ id, ms, text, at: 1, updatedAt });
const texts = (d) => d.notes.map((x) => x.text);

test('時間顯示與輸入', () => {
  assert.equal(clock(754_000), '12:34');
  assert.equal(clock(3_723_000), '1:02:03');
  assert.equal(clock(null), '');
  assert.equal(parseClock('12:34'), 754_000);
  assert.equal(parseClock('1:02:03'), 3_723_000);
  assert.equal(parseClock('72:05'), 4_325_000);
  assert.equal(parseClock('12：34'), 754_000);
  for (const bad of ['', 'abc', '12', '1:75', '1:2:3:4']) assert.equal(parseClock(bad), null);
});
test('舊版筆記可以直接讀，72:05 變成 1:12:05', () => {
  const d = normalize(doc([{ t: '72:05', text: 'b', at: 9 }, { t: '01:05', text: 'a', at: 8 }]));
  assert.deepEqual(texts(d), ['a', 'b']);
  assert.equal(d.notes[1].t, '1:12:05');
  assert.equal(d.notes[1].id, '9');
});
test('兩台裝置各記一筆，合併後都在', () => {
  assert.deepEqual(texts(merge(doc([n('a', 1000, 'A')]), doc([n('b', 2000, 'B')]))), ['A', 'B']);
});
test('同一筆兩邊都改，留較晚的', () => {
  assert.deepEqual(texts(merge(doc([n('a', 1, '新', 5)]), doc([n('a', 1, '舊', 2)]))), ['新']);
});
test('刪除不會因為別台還有舊資料而復活；刪除後再改會留著', () => {
  assert.deepEqual(texts(merge(doc([], { deleted: { a: 5 } }), doc([n('a', 1, 'A', 2)]))), []);
  assert.deepEqual(texts(merge(doc([], { deleted: { a: 5 } }), doc([n('a', 1, 'A', 6)]))), ['A']);
});
test('合併順序不影響結果，重複合併不會變（隨機 300 組）', () => {
  let seed = 7; const r = (k) => (seed = (seed * 48271) % 2147483647) % k;
  const make = () => doc(Array.from({ length: r(5) }, () => n('n' + r(5), r(3) * 1000, 'x' + r(9), r(6) + 1)).filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i),
    { deleted: r(2) ? { ['n' + r(5)]: r(6) + 1 } : {}, updatedAt: r(9) });
  for (let i = 0; i < 300; i++) {
    const [a, b, c] = [make(), make(), make()];
    const s = (d) => JSON.stringify([d.notes.map((x) => [x.id, x.ms, x.text, x.updatedAt]), Object.entries(d.deleted).sort()]);
    assert.equal(s(merge(a, b)), s(merge(b, a)));
    assert.equal(s(merge(merge(a, b), c)), s(merge(a, merge(b, c))));
    assert.equal(s(merge(a, a)), s(normalize(merge(a, a))));
  }
});
test('匯出 Markdown 與搜尋', () => {
  const md = toMarkdown(normalize(doc([n('a', 65_000, '第一行\n第二行'), n('b', 70_000, '')])), '## 關鍵重點\n- 甲');
  assert.match(md, /- \[01:05\] 第一行\n {2}第二行/);
  assert.match(md, /- \[01:10\] （標記）/);
  assert.ok(matches('spaced  複習', '間隔複習 SPACED'));
  assert.ok(!matches('spaced 沒有', '間隔複習 SPACED'));
});
test('星號：最後一次按的為準，不受筆記新舊影響，順序不影響結果', () => {
  const on = doc([n('a', 1, 'A', 9)], { updatedAt: 9, star: { on: true, at: 5 } });
  const off = doc([], { updatedAt: 1, star: { on: false, at: 7 } });
  assert.deepEqual(merge(on, off).star, { on: false, at: 7 }); assert.deepEqual(merge(off, on).star, { on: false, at: 7 });
  assert.deepEqual(merge(on, doc([])).star, { on: true, at: 5 }); assert.equal(merge(doc([]), doc([])).star, undefined);
});

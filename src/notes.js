// 筆記的純邏輯：時間、合併、匯出。不碰畫面和網路，所以可以完整測試。

// 1 小時以上顯示 h:mm:ss，和 Spotify 一致
export function clock(ms) {
  if (ms == null || !Number.isFinite(ms)) return '';
  const s = Math.max(0, Math.floor(ms / 1000));
  const [h, m, r] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  const two = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(r)}` : `${two(m)}:${two(r)}`;
}
// 接受 12:34、72:05、1:02:03 和全形冒號；看不懂回傳 null
export function parseClock(text) {
  const p = String(text ?? '').trim().replace(/：/g, ':');
  if (!/^\d{1,3}(:\d{1,2}){1,2}$/.test(p)) return null;
  const n = p.split(':').map(Number);
  if (n.slice(1).some((x) => x > 59)) return null;
  return n.reduce((a, b) => a * 60 + b, 0) * 1000;
}

// 舊版筆記只有 { t, text, at }，補齊欄位
export function normalize(doc) {
  const notes = (doc.notes || []).map((n) => {
    const ms = n.ms !== undefined ? n.ms : parseClock(n.t);
    return { id: n.id || String(n.at), ms, t: clock(ms), text: n.text || '', at: n.at, updatedAt: n.updatedAt || n.at };
  });
  return { ...doc, v: 2, notes: notes.sort(byTime), deleted: { ...doc.deleted }, updatedAt: doc.updatedAt || 0 };
}
// 沒有時間的筆記（整集心得）排最前面
export const byTime = (a, b) => (a.ms ?? -1) - (b.ms ?? -1) || a.at - b.at || (a.id < b.id ? -1 : 1);

// 合併兩份筆記。順序不影響結果，重複合併也不會變，所以離線、多裝置、重試都安全。
// 同一筆以較晚修改的為準；刪除也有時間，刪除後又改回來會留著。
export function merge(a, b) {
  a = normalize(a); b = normalize(b);
  const deleted = { ...a.deleted };
  for (const [id, at] of Object.entries(b.deleted)) deleted[id] = Math.max(deleted[id] || 0, at);
  const notes = new Map();
  for (const n of [...a.notes, ...b.notes]) {
    const old = notes.get(n.id);
    if (!old || n.updatedAt > old.updatedAt || (n.updatedAt === old.updatedAt && signature(n) > signature(old))) notes.set(n.id, n);
  }
  for (const [id, at] of Object.entries(deleted)) if (notes.has(id) && notes.get(id).updatedAt <= at) notes.delete(id);
  const [older, newer] = a.updatedAt <= b.updatedAt ? [a, b] : [b, a];
  const meta = { ...older };
  for (const [k, v] of Object.entries(newer)) if (v !== undefined && v !== '' && v !== null) meta[k] = v;
  // 星號自己記時間：最後一次按的為準，和筆記誰比較新無關
  const star = [a.star, b.star].filter(Boolean).sort((x, y) => y.at - x.at || Number(y.on) - Number(x.on))[0];
  return { ...meta, v: 2, notes: [...notes.values()].sort(byTime), deleted, updatedAt: Math.max(a.updatedAt, b.updatedAt), ...(star && { star }) };
}

const signature = (n) => JSON.stringify([n.text, n.ms]);
// 只比筆記內容
export const sameNotes = (a, b) => {
  const key = (d) => JSON.stringify([d.notes.map((n) => [n.id, n.ms, n.text, n.updatedAt]), Object.entries(d.deleted).sort()]);
  return key(normalize(a)) === key(normalize(b));
};
// 筆記和星號都一樣，才不用再同步（不看標題等資料）
export const sameDoc = (a, b) => sameNotes(a, b) && !!a.star?.on === !!b.star?.on && (a.star?.at || 0) === (b.star?.at || 0);

export function toMarkdown(doc, summary) {
  const out = [`# ${doc.star?.on ? '★ ' : ''}${doc.title || '未命名'}`, ''];
  if (doc.show) out.push(doc.show, '');
  if (doc.url) out.push(doc.url, '');
  if (summary) out.push(summary.trim(), '');
  out.push('## 我的筆記', ...doc.notes.map((n) => `- ${n.ms == null ? '' : `[${clock(n.ms)}] `}${n.text.replace(/\n/g, '\n  ') || '（標記）'}`), '');
  return out.join('\n');
}

// 搜尋：不分大小寫，空白隔開的字要全部出現
export function matches(query, ...texts) {
  const all = texts.join('\n').toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => all.includes(w));
}

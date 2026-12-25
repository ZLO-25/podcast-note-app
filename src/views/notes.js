import { h, icon, download, toast, run, toggleButton } from '../ui.js';
import { app, events, withNotes, kept, isStarred, episode, cached, remember } from '../store.js';
import { matches, toMarkdown } from '../notes.js';
import { rowList } from './row.js';
import { addEpisode } from './home.js';

export function exportAll() {
  const docs = withNotes();
  if (!docs.length) return toast('還沒有筆記可以匯出');
  download(`podcast-note-${new Date().toISOString().slice(0, 10)}.md`, docs.map((d) => toMarkdown(d, app.sync.summaries.get(d.episodeId)?.md)).join('\n---\n\n'));
  toast('已下載。這個檔案沒有加密，請自己保管好');
}

// 所有節目的筆記攤開在同一頁，直接改、直接寫
let query = '';
let stars = false;
const PAGE = 30;
export async function notes(ctx, { ep: target, write, star } = {}) {
  if (star) { stars = true; query = ''; } else if (target) stars = false;
  let pinned = target && (episode(target) || await cached(`ep:${target}`));
  if (target && !pinned && !target.startsWith('manual-') && app.spotify.connected) pinned = await app.spotify.episode(target);
  if (pinned) remember(pinned);
  if (target) query = '';
  let limit = PAGE;
  const rows = rowList(ctx, { withShow: true });
  const status = h('p', { class: 'hint', role: 'status' });
  const foot = h('div', { class: 'foot' });
  const order = new Map(); // 編輯時順序不變，免得正在寫的那一集跳走
  function draw() {
    const docs = kept();
    for (const d of docs) if (!order.has(d.episodeId)) order.set(d.episodeId, order.size);
    docs.sort((a, b) => order.get(a.episodeId) - order.get(b.episodeId));
    const q = query.trim();
    const hits = docs.filter((d) => (!stars || isStarred(d.episodeId)) && matches(q, d.title, d.show || '', app.sync.summaries.get(d.episodeId)?.md || '', ...d.notes.map((n) => n.text)));
    const items = hits.slice(0, limit).map((d) => episode(d.episodeId));
    if (pinned && !q && !stars && !items.some((e) => e.episodeId === target)) items.unshift(pinned);
    rows.show(items);
    status.textContent = q ? (hits.length ? `${hits.length} 集符合` : `沒有筆記提到「${q}」。`) : stars ? (hits.length ? `${hits.length} 集要重聽` : '還沒有加星號的集數。在集數右上角按星星，就會出現在這裡。') : docs.length ? `${docs.length} 集，${docs.reduce((n, d) => n + d.notes.length, 0)} 筆` : '';
    foot.replaceChildren(...[
      !docs.length && !pinned && !stars && h('section', { class: 'callout' }, h('h2', {}, '還沒有筆記'), h('p', {}, '挑一個節目，在集數右邊直接寫，筆記就會集中在這裡。'), h('a', { class: 'button primary', href: '#/' }, '挑節目')),
      hits.length > limit && h('button', { onclick: run(() => { limit += PAGE; draw(); }) }, '顯示更多'),
    ].filter(Boolean));
  }
  ctx.on(app.sync, 'change', draw);
  ctx.on(events, 'player', rows.tick);
  draw();
  return { title: '筆記', root: true, tab: 'notes', ready: () => { const r = rows.get(target); if (r && write) r.write(); else r?.el.scrollIntoView({ block: 'center' }); }, el: h('div', { class: 'show' },
    h('div', { class: 'filters' }, h('label', { class: 'search' }, icon('search'), h('input', { type: 'search', placeholder: '搜尋所有筆記', 'aria-label': '搜尋所有筆記', value: query, oninput: (e) => { query = e.target.value; limit = PAGE; draw(); } })),
      h('div', { class: 'toggles' }, toggleButton('星號', () => stars, (v) => { stars = v; draw(); }, 'star'), h('button', { onclick: addEpisode }, icon('plus'), '新增一集'))), status, rows.el, foot) };
}

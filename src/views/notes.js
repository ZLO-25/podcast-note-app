import { h, icon, cover, ago, download, toast } from '../ui.js';
import { app, withNotes } from '../store.js';
import { clock, matches, toMarkdown } from '../notes.js';

let query = '';
// 把符合的字標出來
function highlight(text) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const out = [];
  let rest = text;
  while (rest && words.length) {
    const low = rest.toLowerCase();
    const hit = words.map((w) => [low.indexOf(w), w.length]).filter(([i]) => i >= 0).sort((a, b) => a[0] - b[0])[0];
    if (!hit) break;
    out.push(rest.slice(0, hit[0]), h('mark', {}, rest.slice(hit[0], hit[0] + hit[1])));
    rest = rest.slice(hit[0] + hit[1]);
  }
  return [...out, rest];
}
export function exportAll() {
  const docs = withNotes();
  if (!docs.length) return toast('還沒有筆記可以匯出');
  download(`podcast-note-${new Date().toISOString().slice(0, 10)}.md`, docs.map((d) => toMarkdown(d, app.sync.summaries.get(d.episodeId)?.md)).join('\n---\n\n'));
  toast('已下載。這個檔案沒有加密，請自己保管好');
}
export function notes({ on }) {
  const results = h('div', {});
  function draw() {
    const docs = withNotes();
    if (!docs.length) return results.replaceChildren(h('section', { class: 'callout' }, h('h2', {}, '還沒有筆記'), h('p', {}, '挑一個節目、選一集，邊聽邊寫，筆記就會集中在這裡。'), h('a', { class: 'button primary', href: '#/' }, '挑節目')));
    const q = query.trim();
    const items = docs.map((d) => {
      const md = app.sync.summaries.get(d.episodeId)?.md;
      if (!q) return { d, md, hits: [] };
      const hits = d.notes.filter((n) => matches(q, n.text));
      return hits.length || matches(q, d.title, d.show, md || '') ? { d, md, hits } : null;
    }).filter(Boolean);
    results.replaceChildren(h('p', { class: 'hint', role: 'status' }, q ? (items.length ? `${items.length} 集符合` : `沒有筆記提到「${q}」。`) : `${docs.length} 集，${docs.reduce((n, d) => n + d.notes.length, 0)} 筆`),
      h('ul', { class: 'list' }, items.map(({ d, md, hits }) => h('li', {}, h('a', { class: 'entry', href: `#/ep/${d.episodeId}` }, cover(d.image, 'small', d.title),
        h('span', { class: 'grow' }, h('strong', { class: 'clamp', title: d.title }, highlight(d.title)), d.show && h('span', { class: 'meta' }, highlight(d.show)),
          h('span', { class: 'meta' }, h('mark', {}, `${d.notes.length} 筆`), md && h('span', {}, '有總結'), h('span', {}, ago(d.updatedAt))))),
      hits.length > 0 && h('ul', { class: 'hits' }, hits.slice(0, 5).map((n) => h('li', {}, n.ms != null && h('span', { class: 'stamp' }, clock(n.ms)), h('span', {}, highlight(n.text)))), hits.length > 5 && h('li', { class: 'meta' }, `還有 ${hits.length - 5} 筆`))))));
  }
  on(app.sync, 'change', draw);
  draw();
  return { title: '筆記', root: true, el: h('div', { class: 'notes-page' }, h('label', { class: 'search' }, icon('search'), h('input', { type: 'search', placeholder: '搜尋所有筆記', 'aria-label': '搜尋所有筆記', value: query, oninput: (e) => { query = e.target.value; draw(); } })), results) };
}

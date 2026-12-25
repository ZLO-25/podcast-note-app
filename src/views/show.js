import { h, icon, cover, run, oops, toggleButton } from '../ui.js';
import { app, events, savedEpisodes, loadEpisodes, fresh, notesOf, kept, isStarred, episode } from '../store.js';
import { matches } from '../notes.js';
import { reconnect } from './home.js';
import { rowList } from './row.js';

export async function show(ctx, id, { ep: target, write } = {}) {
  const { on } = ctx;
  let data = await savedEpisodes(id);
  let info = app.shows?.items.find((s) => s.id === id) || data?.show;
  if (!info && app.spotify.connected) info = await app.spotify.show(id);
  if (!info) return { title: '節目', parent: '#/', el: reconnect() };
  let query = '';
  let only = false; // 只看有筆記的
  let stars = false; // 只看星號
  const rows = rowList(ctx);
  const foot = h('div', { class: 'foot' });

  function draw() {
    const items = [...(data?.items || [])];
    const have = new Set(items.map((e) => e.episodeId));
    // 有筆記或星號、但還沒載入到的舊集數，也要看得到
    for (const d of kept()) if (!have.has(d.episodeId) && (d.showId === id || (!d.showId && d.show === info.name))) items.push(episode(d.episodeId));
    if (target && !items.some((e) => e.episodeId === target) && episode(target)) items.unshift(episode(target));
    const shown = items.filter((e) => (!only || notesOf(e.episodeId).length) && (!stars || isStarred(e.episodeId)) && matches(query, e.title, ...notesOf(e.episodeId).map((n) => n.text)));
    rows.show(shown);
    const rest = data?.next != null;
    foot.replaceChildren(...[
      !data && !items.length && h('p', { class: 'hint', role: 'status' }, '載入集數中'),
      data && !shown.length && h('p', { class: 'hint', role: 'status' }, !query && stars ? '這個節目還沒有加星號的集數。按集數右上角的星星就會出現在這裡。' : !query && only ? '這個節目還沒有筆記。' : query ? `已載入的集數裡沒有「${query}」。${rest ? '更早的集數要先載入。' : ''}` : '這個節目目前沒有可以播放的集數。'),
      rest && h('button', { onclick: run(async () => { data = await loadEpisodes(info, { more: true }); draw(); }) }, '載入更早的集數'),
      data && h('p', { class: 'hint' }, `已載入 ${data.items.length} 集，共 ${data.total} 集`),
    ].filter(Boolean));
  }
  async function update(force) {
    if (!force && fresh(data)) return;
    try { data = await loadEpisodes(info); draw(); rows.refresh(); } catch (e) {
      if (data) { if (force) oops(e); } else foot.replaceChildren(h('p', { role: 'status' }, e.message), h('button', { onclick: run(() => update(true)) }, '再試一次'));
    }
  }
  on(events, 'player', rows.tick);
  on(app.sync, 'change', (e) => { if (!e.detail?.id || !rows.get(e.detail.id)) draw(); });
  draw();
  update();
  return { title: info.name, parent: '#/', showId: id, ready: () => { const r = rows.get(target); if (r && write) r.write(); else r?.el.scrollIntoView({ block: 'center' }); }, el: h('div', { class: 'show' },
    h('header', { class: 'masthead' }, cover(info.image, 'medium', info.name), h('div', {}, h('h1', {}, info.name), info.publisher && h('p', { class: 'meta' }, info.publisher),
      h('div', { class: 'row' }, h('a', { class: 'button quiet', href: `https://open.spotify.com/show/${id}`, target: '_blank', rel: 'noopener noreferrer' }, icon('out'), '在 Spotify 開啟'),
        h('button', { class: 'quiet icon-only', 'aria-label': '更新集數', onclick: run(() => update(true)) }, icon('refresh'))))),
    h('div', { class: 'filters' }, h('label', { class: 'search' }, icon('search'), h('input', { type: 'search', placeholder: '找集數或筆記', 'aria-label': '找集數或筆記', oninput: (e) => { query = e.target.value; draw(); } })),
      h('div', { class: 'toggles' }, toggleButton('有筆記', () => only, (v) => { only = v; draw(); }, 'pen'), toggleButton('星號', () => stars, (v) => { stars = v; draw(); }, 'star'))),
    rows.el, foot) };
}

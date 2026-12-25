import { h, icon, cover, day, minutes, run, oops } from '../ui.js';
import { app, savedEpisodes, loadEpisodes, fresh, notesOf } from '../store.js';
import { matches } from '../notes.js';
import { reconnect } from './home.js';

export async function show({ on }, id) {
  let data = await savedEpisodes(id);
  let info = app.shows?.items.find((s) => s.id === id) || data?.show;
  if (!info && app.spotify.connected) info = await app.spotify.show(id);
  if (!info) return { title: '節目', el: reconnect() };
  let query = '';
  const list = h('ul', { class: 'list episodes' });
  const foot = h('div', { class: 'foot' });

  const row = (e) => {
    const n = notesOf(e.episodeId).length;
    const left = e.durationMs - (e.resumeMs || 0);
    return h('li', {}, h('a', { class: 'entry', href: `#/ep/${e.episodeId}` }, h('span', { class: 'grow' },
      h('strong', { class: 'clamp', title: e.title }, e.title),
      h('span', { class: 'meta' }, n > 0 && h('mark', {}, `${n} 筆`), h('span', {}, day(e.date)),
        h('span', {}, e.played ? '已聽完' : e.resumeMs > 30_000 ? `剩 ${minutes(left)}` : minutes(e.durationMs))))));
  };
  function draw() {
    const items = (data?.items || []).filter((e) => matches(query, e.title));
    list.replaceChildren(...items.map(row));
    const rest = data?.next != null;
    foot.replaceChildren(...[
      !data && h('p', { class: 'hint', role: 'status' }, '載入集數中'),
      data && !items.length && h('p', { class: 'hint', role: 'status' }, query ? `已載入的 ${data.items.length} 集裡沒有「${query}」。${rest ? '更早的集數要先載入。' : ''}` : '這個節目目前沒有可以播放的集數。'),
      rest && h('button', { onclick: run(async () => { data = await loadEpisodes(info, { more: true }); draw(); }) }, '載入更早的集數'),
      data && h('p', { class: 'hint' }, `已載入 ${data.items.length} 集，共 ${data.total} 集`),
    ].filter(Boolean));
  }
  async function update(force) {
    if (!force && fresh(data)) return;
    try { data = await loadEpisodes(info); draw(); } catch (e) {
      if (data) { if (force) oops(e); } else foot.replaceChildren(h('p', { role: 'status' }, e.message), h('button', { onclick: run(() => update(true)) }, '再試一次'));
    }
  }
  on(app.sync, 'change', draw);
  draw();
  update();
  return { title: info.name, el: h('div', { class: 'show' },
    h('header', { class: 'masthead' }, cover(info.image, 'large'), h('div', {}, h('h1', {}, info.name), info.publisher && h('p', { class: 'meta' }, info.publisher),
      h('div', { class: 'row' }, h('a', { class: 'button quiet', href: `https://open.spotify.com/show/${id}`, target: '_blank', rel: 'noopener noreferrer' }, icon('out'), '在 Spotify 開啟'),
        h('button', { class: 'quiet icon-only', 'aria-label': '更新集數', onclick: run(() => update(true)) }, icon('refresh'))))),
    h('label', { class: 'search' }, icon('search'), h('input', { type: 'search', placeholder: '找集數', 'aria-label': '找集數', oninput: (e) => { query = e.target.value; draw(); } })),
    list, foot) };
}

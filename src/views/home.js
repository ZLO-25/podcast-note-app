import { h, icon, cover, ago, dialog, run, oops, toast } from '../ui.js';
import { app, loadShows, withNotes, starred, cache, remember } from '../store.js';
import { login, episodeIdFrom } from '../spotify.js';
import { matches } from '../notes.js';

export function reconnect() {
  const first = !app.spotify.connected;
  return h('section', { class: 'callout' },
    h('h2', {}, first ? '連接 Spotify，載入你關注的節目' : '再連接一次，就能看到你關注的節目'),
    h('p', {}, first ? '授權後，這裡會列出你關注的所有 podcast。' : '新功能需要多兩項權限：讀取關注的節目、控制播放。你的筆記不受影響。'),
    h('button', { class: 'primary', onclick: run(() => login(app.config.clientId)) }, first ? '連接 Spotify' : '重新連接 Spotify'));
}

export function addEpisode() {
  const input = h('input', { name: 'q', required: true, maxlength: '300', autocomplete: 'off', placeholder: 'https://open.spotify.com/episode/…' });
  const d = dialog('新增一集', h('form', { onsubmit: run(async () => {
    const text = input.value.trim();
    const id = episodeIdFrom(text);
    if (/^https?:|^spotify:/.test(text) && !id) throw new Error('這不是 Spotify 單集的連結。請在 Spotify 的單集頁按「分享」再複製連結。');
    let ep;
    if (id) { ep = await app.spotify.episode(id); } else ep = { episodeId: `manual-${Date.now().toString(36)}`, title: text, manual: true };
    remember(ep);
    await cache(`ep:${ep.episodeId}`, ep); // 還沒寫筆記前，重新整理也找得回來
    d.close();
    location.hash = `#/ep/${ep.episodeId}`;
  }) }, h('label', {}, '貼上 Spotify 單集連結，或輸入標題', input),
  h('p', { class: 'hint' }, '不在 Spotify 上的講座、影片，直接輸入標題就能記。'),
  h('div', { class: 'row end' }, h('button', { type: 'button', class: 'quiet', onclick: () => d.close() }, '取消'), h('button', { class: 'primary' }, '開始記'))));
}

let query = '';
let sort = 'used';

export function home({ on }) {
  const recent = h('section', {});
  const again = h('section', {});
  const library = h('section', {});
  const grid = h('ul', { class: 'shows' });
  const status = h('p', { class: 'hint', role: 'status' });
  const reload = h('button', { class: 'quiet icon-only', 'aria-label': '更新關注的節目', onclick: run(() => update(true)) }, icon('refresh'));

  function drawRecent() {
    const docs = withNotes().slice(0, 4);
    recent.replaceChildren(...(docs.length ? [h('h2', {}, '繼續寫'), h('ul', { class: 'list' }, docs.map((d) => h('li', {}, h('a', { class: 'entry', href: `#/ep/${d.episodeId}` },
      cover(d.image, 'small', d.title), h('span', { class: 'grow' }, h('strong', { class: 'clamp', title: d.title }, d.title), h('span', { class: 'meta' }, h('mark', {}, `${d.notes.length} 筆`), h('span', {}, ago(d.updatedAt))))))))] : []));
  }
  const entry = (d) => h('li', {}, h('a', { class: 'entry', href: `#/ep/${d.episodeId}` }, cover(d.image, 'small', d.title),
    h('span', { class: 'grow' }, h('strong', { class: 'clamp', title: d.title }, d.title), h('span', { class: 'meta' }, d.notes.length > 0 && h('mark', {}, `${d.notes.length} 筆`), h('span', {}, d.show || '')))));
  function drawAgain() {
    const docs = starred();
    again.replaceChildren(...(docs.length ? [h('div', { class: 'bar' }, h('h2', {}, '要重聽', h('span', { class: 'count' }, String(docs.length))), docs.length > 4 && h('a', { class: 'button quiet', href: '#/notes?star' }, '看全部')), h('ul', { class: 'list' }, docs.slice(0, 4).map(entry))] : []));
  }
  function drawGrid() {
    const used = new Map();
    for (const d of withNotes()) if (d.showId || d.show) { const k = d.showId || d.show; used.set(k, Math.max(used.get(k) || 0, d.updatedAt)); }
    const last = (s) => used.get(s.id) || used.get(s.name) || 0;
    const items = (app.shows?.items || []).filter((s) => matches(query, s.name, s.publisher));
    items.sort(sort === 'name' ? (a, b) => a.name.localeCompare(b.name, 'zh-Hant') : sort === 'added' ? (a, b) => b.addedAt - a.addedAt : (a, b) => last(b) - last(a) || b.addedAt - a.addedAt);
    grid.replaceChildren(...items.map((s) => h('li', {}, h('a', { href: `#/show/${s.id}` }, cover(s.image, '', s.name), h('strong', { class: 'clamp', title: s.name }, s.name), s.publisher && h('span', { class: 'meta clamp one' }, s.publisher)))));
    if (app.shows && !items.length) status.textContent = query ? `沒有符合「${query}」的節目。` : '你在 Spotify 還沒有關注節目。關注後按右上角的更新，就會出現在這裡。';
    else status.textContent = '';
  }
  function drawLibrary() {
    if (!app.spotify.ready && !app.shows) return library.replaceChildren(reconnect());
    const n = app.shows?.items.length || 0;
    library.replaceChildren(...[!app.spotify.ready && reconnect(),
      h('div', { class: 'bar' }, h('h2', {}, '關注的節目', n > 0 && h('span', { class: 'count' }, String(n))), reload),
      n > 6 && h('div', { class: 'filters' },
        h('label', { class: 'search' }, icon('search'), h('input', { type: 'search', placeholder: '找節目', 'aria-label': '找節目', value: query, oninput: (e) => { query = e.target.value; drawGrid(); } })),
        h('select', { 'aria-label': '排序', onchange: (e) => { sort = e.target.value; drawGrid(); } }, [['used', '最近記過'], ['added', '最近關注'], ['name', '名稱']].map(([v, t]) => h('option', { value: v, selected: v === sort }, t)))),
      status, app.shows ? grid : h('ul', { class: 'shows loading', 'aria-label': '載入中' }, Array.from({ length: 9 }, () => h('li', {}, cover('')))),
    ].filter(Boolean));
    drawGrid();
  }
  async function update(force) {
    if (!app.spotify.ready) return;
    const before = app.shows;
    try {
      await loadShows(force);
      if (app.shows !== before) drawLibrary();
      if (force) toast('節目清單已更新');
    } catch (e) {
      if (!before) library.replaceChildren(h('section', { class: 'callout' }, h('h2', {}, '節目清單還沒載入'), h('p', {}, e.message), h('button', { class: 'primary', onclick: run(() => update(true)) }, '再試一次')));
      else if (force) oops(e);
    }
  }
  on(app.sync, 'change', () => { drawRecent(); drawAgain(); drawGrid(); });
  drawRecent();
  drawAgain();
  drawLibrary();
  update();
  return { title: 'Podcast Note', root: true, el: h('div', { class: 'home' }, recent, again, library,
    h('p', { class: 'add' }, h('button', { class: 'quiet', onclick: addEpisode }, icon('plus'), '貼上單集連結，或手動建立'))) };
}

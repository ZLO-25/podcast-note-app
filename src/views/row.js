// 一集 = 一列：左邊是集數，右邊直接寫筆記。沒有「新增、儲存」按鈕，打字就會存。
import { h, icon, cover, day, minutes, toast, oops, run, grow, touch, dialog, copy, starButton } from '../ui.js';
import { app, episode, notesOf, change, isStarred, setStar } from '../store.js';
import { clock, parseClock, toMarkdown, normalize } from '../notes.js';

const SAVE = 500; // 停止打字半秒後存檔
const autosize = !globalThis.CSS?.supports?.('field-sizing', 'content');
const pending = new Set(); // 還沒存的行。切走、換頁、上鎖前要先存
export const flushAll = () => Promise.all([...pending].map((l) => l.flush())).catch(oops);

export async function playFrom(ep, ms) {
  const from = app.player.is(ep.episodeId) ? app.player.position() : null;
  try {
    await app.player.go(ep, ms);
    toast(`從 ${clock(ms)} 播放`, from != null ? { label: `回到 ${clock(from)}`, action: () => app.player.go(ep, from).catch(oops) } : {});
  } catch (e) { cannotPlay(e, ep, ms); }
}
export function cannotPlay(e, ep, ms) {
  if (ep.url && !e.limited) toast(e.message, { error: true, label: '打開 Spotify', href: `${ep.url}?t=${Math.floor((ms || 0) / 1000)}` }); else oops(e);
}

// 總結是 Markdown，只認標題和條列，其他當成文字
function digest(md) {
  const box = h('div', { class: 'digest' });
  let ul = null;
  for (const line of md.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith('- ')) { if (!ul) box.append((ul = h('ul'))); ul.append(h('li', {}, line.slice(2))); continue; }
    ul = null;
    box.append(line.startsWith('#') ? h('h4', {}, line.replace(/^#+\s*/, '')) : h('p', {}, line));
  }
  return box;
}
const MODES = [['重點', '這集最重要的觀念'], ['行動清單', '我可以做的具體行動'], ['金句', '值得記住的句子，附時間'], ['反方', '這集觀點的漏洞或反例'], ['工作應用', '和我工作的關聯']];
function askSummary(id) {
  const own = h('input', { placeholder: '例如：整理成三個能教同事的觀念', maxlength: '120' });
  const radios = MODES.map(([m, hint], i) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'mode', value: m, checked: i === 0 }), h('span', {}, h('strong', {}, m), h('span', { class: 'meta' }, hint))));
  const d = dialog('請 Claude 總結這一集', h('form', { onsubmit: run(async (e) => {
    const mode = own.value.trim() || new FormData(e.target).get('mode');
    d.close();
    await copy(`/podcast-summary ${id} 模式：${mode}`, '已複製，到 Claude Code 貼上');
  }) }, ...radios, h('label', {}, '或自己說要怎麼總結', own),
  h('p', { class: 'hint' }, '指令只有集數代號，不含筆記內容。Claude Code 總結完會推回 GitHub，這裡同步後就看得到。'),
  h('div', { class: 'row end' }, h('button', { type: 'button', class: 'quiet', onclick: run(async () => { d.close(); await copy(toMarkdown(normalize(app.sync.docs.get(id).doc), app.sync.summaries.get(id)?.md), '整集筆記已複製'); }) }, '只複製筆記'), h('span', { class: 'grow' }), h('button', { class: 'primary' }, '複製指令'))));
}

export function episodeRow(first, { withShow } = {}) {
  const id = first.episodeId;
  let ep = { ...first, ...episode(id) };
  const player = () => app.player;
  const live = () => player().is(id);
  const save = (fn) => change(ep, fn);

  // ---- 左邊：集數 ----
  const title = h('h3', {}, ep.title);
  const meta = h('p', { class: 'meta' });
  const play = h('button', { class: 'play', onclick: run(async () => {
    try { if (live()) await player().toggle(); else await player().go(ep, ep.played ? 0 : ep.resumeMs || 0); } catch (e) { cannotPlay(e, ep, ep.resumeMs); }
  }) });
  const sum = h('button', { class: 'quiet', onclick: () => askSummary(id) }, '請 Claude 總結');
  const star = starButton(() => isStarred(id), (on) => setStar(ep, on));
  const info = h('div', { class: 'info' }, withShow && cover(ep.image, 'small', ep.title), h('div', {}, title, meta, h('div', { class: 'acts' }, play, sum)), star);

  // ---- 右邊：筆記 ----
  const summary = h('details', { open: true, hidden: true }, h('summary', {}, 'Claude 的總結'));
  const list = h('ol', { class: 'lines' });
  const lines = new Map(); // noteId → 這一行
  let blank;
  const el = h('li', { class: 'ep', id: `ep-${id}` }, info, h('div', { class: 'pad' }, summary, list));

  function line(note) {
    const l = { id: note?.id || null, ms: note ? note.ms : null, wall: 0, saved: note?.text ?? '', timer: null, isNew: !note };
    const stamp = h('button', { class: 'stamp', type: 'button', onclick: run(() => playFrom(ep, l.ms)) });
    const text = h('textarea', { rows: '1', 'aria-label': `${ep.title}的筆記`, placeholder: note ? '只有標記，補上內容' : '寫筆記，會自動儲存', enterkeyhint: touch() ? 'enter' : 'next' });
    text.value = l.saved;
    const time = h('input', { class: 'stamp', 'aria-label': '時間，例如 12:34', placeholder: '沒有時間', autocomplete: 'off' });
    const keepFocus = { onpointerdown: (e) => e.preventDefault() };
    const tools = h('div', { class: 'tools' }, time, h('button', { type: 'button', class: 'quiet', ...keepFocus, onclick: () => { if (l.ms != null) setTime(Math.max(0, l.ms - 10_000)); } }, '−10 秒'),
      h('span', { class: 'grow' }), h('button', { type: 'button', class: 'quiet danger', ...keepFocus, onclick: run(() => remove()) }, '刪除'));
    Object.assign(l, { stamp, text, el: h('li', {}, stamp, text, tools) });

    l.draw = () => {
      const showLive = l.isNew && l.ms == null && live();
      stamp.hidden = l.ms == null && !showLive;
      const t = clock(showLive ? player().position() : l.ms);
      if (stamp.textContent !== t) stamp.textContent = t;
      stamp.classList.toggle('live', showLive);
      stamp.disabled = showLive || !!ep.manual || !app.spotify.connected;
      stamp.setAttribute('aria-label', showLive ? `現在播到 ${t}` : `從 ${t} 播放`);
      if (document.activeElement !== time) time.value = clock(l.ms);
      l.el.classList.toggle('new', l.isNew);
    };
    // 開始寫的那一刻就記下時間；上次對時太久，再向 Spotify 確認一次修準
    l.lock = () => {
      if (!l.isNew || l.wall || !live()) return;
      const wall = (l.wall = Date.now());
      l.ms = Math.floor(player().position());
      l.draw();
      if (wall - player().now.at > 8_000) player().refresh().then(() => { if (l.wall === wall && live()) { l.ms = Math.floor(player().position(wall)); l.draw(); if (!l.isNew) l.touch(0); } });
    };
    const setTime = (ms) => { l.wall = -1; l.ms = ms; l.draw(); if (text.value.trim() || !l.isNew) l.touch(0); };
    l.touch = (wait = SAVE) => { pending.add(l); clearTimeout(l.timer); l.timer = setTimeout(() => l.flush().catch(oops), wait); };
    l.flush = async () => {
      clearTimeout(l.timer);
      pending.delete(l);
      const value = text.value.trim();
      const old = notesOf(id).find((n) => n.id === l.id);
      if (!l.id || (!value && l.saved) || (old && old.text === value && old.ms === l.ms)) return; // 清空的行等離開時再決定刪不刪
      if (!value && !old) return;
      l.saved = value;
      const now = Date.now();
      try {
        await save((d) => {
          const x = d.notes.find((n) => n.id === l.id);
          if (x) Object.assign(x, { text: value, ms: l.ms, updatedAt: now }); else d.notes.push({ id: l.id, ms: l.ms, text: value, at: now, updatedAt: now });
        });
      } catch (e) { pending.add(l); throw e; }
    };
    async function remove() {
      clearTimeout(l.timer);
      pending.delete(l);
      const old = notesOf(id).find((n) => n.id === l.id);
      drop();
      if (!old) return;
      const when = Date.now();
      await save((d) => { d.notes = d.notes.filter((n) => n.id !== l.id); d.deleted[l.id] = when; });
      toast('已刪除', { label: '復原', action: () => save((d) => { d.notes.push({ ...old, updatedAt: Math.max(Date.now(), when + 1) }); }).catch(oops) });
    }
    function drop() { lines.delete(l.id); if (l.el.contains(document.activeElement)) blank.text.focus(); l.el.remove(); }
    text.addEventListener('focus', () => l.lock());
    text.addEventListener('input', () => {
      if (l.isNew && text.value.trim()) { // 空白行一有字就變成正式的一筆，下面再補一行空白
        l.lock();
        l.isNew = false;
        l.id = crypto.randomUUID();
        lines.set(l.id, l);
        addBlank();
        l.draw();
      }
      if (autosize) grow(text);
      if (!l.isNew) l.touch();
    });
    text.addEventListener('keydown', (e) => {
      // 電腦：Enter 換下一筆、Shift+Enter 換行。中文選字時的 Enter 不算
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229 || touch()) return;
      e.preventDefault();
      if (!text.value.trim()) return;
      l.flush().catch(oops);
      blank.text.focus();
    });
    time.addEventListener('focus', () => time.select());
    time.addEventListener('change', () => {
      const ms = time.value.trim() ? parseClock(time.value) : null;
      if (time.value.trim() && ms == null) { toast('時間請寫成 12:34 或 1:02:03。', { error: true }); time.value = clock(l.ms); } else setTime(ms);
    });
    time.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); text.focus(); } });
    l.el.addEventListener('focusout', (e) => {
      if (l.el.contains(e.relatedTarget)) return;
      if (l.isNew) { l.wall = 0; l.ms = null; l.draw(); return; }
      if (!text.value.trim() && l.saved) return void remove().catch(oops);
      if (!text.value.trim() && !notesOf(id).some((n) => n.id === l.id)) return void drop();
      l.flush().then(update).catch(oops);
    });
    l.draw();
    return l;
  }
  function addBlank() { blank = line(null); list.append(blank.el); }

  // 資料有變時只更新沒在編輯的行，游標和正在選的字不會被打斷
  function update() {
    ep = { ...ep, ...episode(id) };
    if (title.textContent !== ep.title) title.textContent = ep.title;
    const notes = notesOf(id);
    meta.replaceChildren(...[withShow && ep.show && (ep.showId ? h('a', { href: `#/show/${ep.showId}` }, ep.show) : h('span', {}, ep.show)), ep.manual && h('span', {}, '手動建立'), ep.date && h('span', {}, day(ep.date)),
      ep.durationMs > 0 && h('span', {}, ep.played ? '已聽完' : ep.resumeMs > 30_000 ? `剩 ${minutes(ep.durationMs - ep.resumeMs)}` : minutes(ep.durationMs))].filter(Boolean));
    for (const n of notes) {
      const l = lines.get(n.id);
      if (!l) { const x = line(n); lines.set(n.id, x); list.insertBefore(x.el, blank.el); continue; }
      if (pending.has(l) || l.el.contains(document.activeElement)) continue;
      l.saved = n.text;
      l.ms = n.ms;
      if (l.text.value !== n.text) { l.text.value = n.text; if (autosize) grow(l.text); }
      l.draw();
    }
    for (const [key, l] of lines) if (!notes.some((n) => n.id === key) && !pending.has(l) && !l.el.contains(document.activeElement)) { lines.delete(key); l.el.remove(); }
    if (!list.contains(document.activeElement)) { // 照時間排好；打字時不亂跳
      const order = notes.map((n) => lines.get(n.id)?.el).filter(Boolean);
      if (order.some((x, i) => list.children[i] !== x)) list.prepend(...order);
    }
    star.draw();
    sum.hidden = !notes.length;
    const md = app.sync.summaries.get(id)?.md;
    summary.hidden = !md;
    if (md && summary.dataset.md !== md) { summary.dataset.md = md; summary.replaceChildren(summary.firstChild, digest(md)); }
    sum.textContent = md ? '重新總結' : '請 Claude 總結';
    tick();
  }
  let state = '';
  function tick() {
    const on = live();
    const playing = on && player().now.playing;
    if (on || state.startsWith('true')) { blank.draw(); }
    const next = `${on}${playing}${ep.resumeMs}${app.spotify.ready}`;
    if (next === state) return;
    state = next;
    el.classList.toggle('on', on);
    const from = !ep.played && ep.resumeMs > 30_000 ? `從 ${clock(ep.resumeMs)} 繼續` : '播放';
    const label = playing ? '暫停' : on ? '繼續播放' : from;
    play.replaceChildren(icon(playing ? 'pause' : 'play'), label);
    play.hidden = !!ep.manual || !app.spotify.ready;
  }
  addBlank();
  update();
  return { id, el, update, tick,
    grow: () => { if (autosize) for (const t of list.querySelectorAll('textarea')) grow(t); },
    write: () => { el.scrollIntoView({ block: 'center' }); blank.text.focus({ preventScroll: true }); } };
}

// 一整串集數：共用的更新與計時
export function rowList({ on, every }, options) {
  const el = h('ul', { class: 'eps' });
  const rows = new Map();
  function show(items) {
    const keep = new Set(items.map((e) => e.episodeId));
    for (const [id, r] of rows) if (!keep.has(id) && !r.el.contains(document.activeElement)) { rows.delete(id); r.el.remove(); }
    const fresh = [];
    for (const e of items) if (!rows.has(e.episodeId)) { const r = episodeRow(e, options); rows.set(e.episodeId, r); fresh.push(r); }
    const order = items.map((e) => rows.get(e.episodeId).el);
    if (!el.contains(document.activeElement) && order.some((x, i) => el.children[i] !== x)) el.replaceChildren(...order); else for (const r of fresh) el.append(r.el);
    if (autosize) requestAnimationFrame(() => fresh.forEach((r) => r.grow()));
  }
  on(app.sync, 'change', (e) => { const id = e.detail?.id; if (id) rows.get(id)?.update(); else for (const r of rows.values()) r.update(); });
  every(500, () => { for (const r of rows.values()) r.tick(); });
  return { el, show, get: (id) => rows.get(id), refresh: () => { for (const r of rows.values()) r.update(); }, tick: () => { for (const r of rows.values()) r.tick(); } };
}

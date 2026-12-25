import { h, icon, cover, day, link, toast, oops, run, grow, touch, dialog, copy } from '../ui.js';
import { app, events, episode, notesOf, change, remember, cache, cached } from '../store.js';
import { clock, parseClock, toMarkdown, normalize } from '../notes.js';

const at = (url, ms) => (url ? `${url}?t=${Math.floor((ms || 0) / 1000)}` : '');

// 總結是 Markdown，只認標題和條列，其他當成文字
function digest(md) {
  const box = h('div', { class: 'digest' });
  let ul = null;
  for (const line of md.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith('- ')) { if (!ul) box.append((ul = h('ul'))); ul.append(h('li', {}, line.slice(2))); continue; }
    ul = null;
    box.append(line.startsWith('#') ? h('h3', {}, line.replace(/^#+\s*/, '')) : h('p', {}, line));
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
  h('div', { class: 'row end' }, h('button', { type: 'button', class: 'quiet', onclick: () => d.close() }, '取消'), h('button', { class: 'primary' }, '複製指令'))));
}

export async function episodeView({ on, every }, id, focus) {
  let ep = episode(id) || await cached(`ep:${id}`);
  if (!ep && !id.startsWith('manual-') && app.spotify.connected) { ep = await app.spotify.episode(id); }
  if (!ep) return { title: '找不到這一集', el: h('section', { class: 'callout' }, h('h2', {}, '找不到這一集'), h('p', {}, '它可能還沒同步到這台裝置，或是已經被刪掉。'), h('a', { class: 'button primary', href: '#/' }, '回到節目')) };
  remember(ep);
  const player = () => app.player;
  const live = () => player().is(id);
  const save = (fn) => change(ep, fn);
  // 舊筆記沒有封面和長度：在背景補一次，失敗也不影響使用
  if (!ep.manual && (!ep.durationMs || !ep.image) && app.spotify.connected) app.spotify.episode(id).then((e) => { remember(e); ep = { ...ep, ...e }; draw(); drawHead(); }).catch(() => {});

  // ---- 節目資料與時間軸 ----
  const head = h('div', { class: 'masthead' });
  function drawHead() {
    head.replaceChildren(cover(ep.image, 'medium', ep.title), h('div', {}, h('h1', {}, ep.title),
      h('p', { class: 'meta' }, ep.manual ? h('span', {}, '手動建立') : ep.showId ? h('a', { href: `#/show/${ep.showId}` }, ep.show) : h('span', {}, ep.show), ep.date && h('span', {}, day(ep.date)))));
  }
  const ticks = h('div', { class: 'ticks' });
  const head2 = h('div', { class: 'playhead', hidden: true });
  const track = h('div', { class: 'track', 'aria-hidden': 'true', onclick: (e) => {
    if (!ep.durationMs || ep.manual || !app.spotify.ready || e.target.closest('.tick')) return;
    const r = track.getBoundingClientRect();
    jump(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * ep.durationMs);
  } }, ticks, head2);
  const nowText = h('span', { class: 'now' });
  const endText = h('span', {});
  const speed = h('span', { class: 'meta' });
  const toggle = h('button', { class: 'round', onclick: run(playPause) });
  const back = h('button', { class: 'quiet', 'aria-label': '倒退 15 秒', onclick: run(() => skip(-15_000)) }, '−15');
  const ahead = h('button', { class: 'quiet', 'aria-label': '快轉 30 秒', onclick: run(() => skip(30_000)) }, '+30');
  const controls = h('div', { class: 'controls' }, back, toggle, ahead, speed, h('span', { class: 'grow' }), link(ep.url, icon('out'), 'Spotify'));
  const timeline = h('section', { class: 'timeline', 'aria-label': '播放進度' }, track, h('div', { class: 'ends' }, nowText, endText), controls);

  async function playPause() { try { if (live()) await player().toggle(); else await player().go(ep, ep.played ? 0 : ep.resumeMs || 0); } catch (e) { cannotPlay(e, ep.resumeMs); } }
  const skip = (d) => player().go(ep, Math.max(0, player().position() + d)).catch((e) => cannotPlay(e));
  async function jump(ms) {
    const from = live() ? player().position() : null;
    try {
      await player().go(ep, ms);
      toast(`從 ${clock(ms)} 播放`, from != null ? { label: `回到 ${clock(from)}`, action: () => player().go(ep, from).catch(oops) } : {});
    } catch (e) { cannotPlay(e, ms); }
  }
  function cannotPlay(e, ms) { if (ep.url) toast(e.message, { error: true, label: '打開 Spotify', href: at(ep.url, ms) }); else oops(e); }

  // ---- 筆記清單 ----
  const list = h('ol', { class: 'notes' });
  const empty = h('div', { class: 'empty' });
  let editing = null;
  function jumpable() { return !ep.manual && app.spotify.connected; }
  function noteRow(n) {
    if (editing === n.id) return editRow(n);
    const stamp = n.ms == null ? h('span', { class: 'stamp none' }, '整集') : jumpable()
      ? h('button', { class: 'stamp', 'aria-label': `從 ${clock(n.ms)} 播放`, onclick: run(() => jump(n.ms)) }, clock(n.ms)) : h('span', { class: 'stamp' }, clock(n.ms));
    return h('li', { id: `n-${n.id}` }, stamp, h('button', { class: `text ${n.text ? '' : 'blank'}`, title: '修改', onclick: () => { editing = n.id; draw(); } }, n.text || '還沒寫，點一下補上'));
  }
  function editRow(n) {
    const time = h('input', { class: 'stamp', inputmode: 'text', 'aria-label': '時間', value: clock(n.ms), placeholder: '整集' });
    const text = h('textarea', { 'aria-label': '筆記內容', rows: '2', oninput: (e) => grow(e.target) });
    text.value = n.text;
    const close = () => { editing = null; draw(); };
    const done = run(async () => {
      const ms = time.value.trim() ? parseClock(time.value) : null;
      if (time.value.trim() && ms == null) { time.focus(); throw new Error('時間請寫成 12:34 或 1:02:03。'); }
      const value = text.value.trim();
      editing = null;
      if (value !== n.text || ms !== n.ms) await save((d) => { const x = d.notes.find((y) => y.id === n.id); if (x) Object.assign(x, { text: value, ms, updatedAt: Date.now() }); });
      draw();
    });
    const li = h('li', { class: 'editing' }, h('form', { onsubmit: done, onkeydown: (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Enter' && !e.isComposing && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.currentTarget.requestSubmit(); }
    } }, time, text, h('div', { class: 'row' }, h('button', { class: 'primary' }, '完成'), h('button', { type: 'button', class: 'quiet', onclick: close }, '取消'), h('span', { class: 'grow' }), h('button', { type: 'button', class: 'quiet danger', onclick: run(() => remove(n)) }, '刪除'))));
    queueMicrotask(() => { grow(text); text.focus({ preventScroll: true }); text.setSelectionRange(text.value.length, text.value.length); li.scrollIntoView({ block: 'nearest' }); });
    return li;
  }
  async function remove(n) {
    editing = null;
    const when = Date.now();
    await save((d) => { d.notes = d.notes.filter((x) => x.id !== n.id); d.deleted[n.id] = when; });
    toast('已刪除', { label: '復原', action: () => save((d) => { d.notes.push({ ...n, updatedAt: Math.max(Date.now(), when + 1) }); }).catch(oops) });
  }

  // ---- 總結 ----
  const summary = h('section', { class: 'summary' });
  const tools = h('div', { class: 'bar tools' });
  function drawSummary() {
    const s = app.sync.summaries.get(id);
    const n = notesOf(id).length;
    summary.hidden = !s;
    tools.hidden = !n;
    if (s) summary.replaceChildren(h('details', { open: summary.querySelector('details')?.open ?? true }, h('summary', {}, 'Claude 的總結'), digest(s.md)));
    tools.replaceChildren(h('h2', {}, '筆記', h('span', { class: 'count' }, String(n))), h('div', { class: 'row' },
      h('button', { class: 'quiet', onclick: run(() => copy(toMarkdown(normalize(app.sync.docs.get(id).doc), s?.md), '整集筆記已複製')) }, '複製'),
      h('button', { onclick: () => askSummary(id) }, s ? '重新總結' : '請 Claude 總結')));
  }

  let shown = '';
  function draw() {
    const notes = notesOf(id);
    list.replaceChildren(...notes.map(noteRow));
    empty.hidden = notes.length > 0;
    empty.replaceChildren(h('h2', {}, '聽到想記的，就寫在下面'), h('p', {}, ep.manual ? '時間可以自己填，也可以留空。' : '開始打字的那一刻，時間會自動記下來。來不及寫就先按「標記」，之後再補。'));
    ticks.replaceChildren(...(ep.durationMs ? notes.filter((n) => n.ms != null).map((n) => {
      const t = h('span', { class: 'tick', onclick: () => document.getElementById(`n-${n.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }) });
      t.style.left = `${Math.min(100, (n.ms / ep.durationMs) * 100)}%`;
      return t;
    }) : []));
    drawSummary();
  }
  // 資料更新時，正在修改的那一筆不能被重畫蓋掉
  on(app.sync, 'change', (e) => { if (e.detail?.id && e.detail.id !== id) return; if (!editing) draw(); else drawSummary(); });

  // ---- 記錄列 ----
  let locked = null; // { ms, wall, manual }：開始打字的那一刻
  const time = h('input', { class: 'stamp', 'aria-label': '筆記時間，例如 12:34', placeholder: '整集', autocomplete: 'off',
    onfocus: () => { lock(true); time.select(); },
    onchange: () => {
      const ms = parseClock(time.value);
      if (time.value.trim() && ms == null) { toast('時間請寫成 12:34 或 1:02:03。', { error: true }); time.value = clock(locked?.ms); return; }
      locked = { ms, wall: Date.now(), manual: true };
      tick();
    },
    onblur: () => { if (!text.value.trim() && !locked?.manual) unlock(); } });
  const text = h('textarea', { rows: '1', placeholder: '寫下你聽到的', 'aria-label': '寫筆記', enterkeyhint: touch() ? 'enter' : 'send',
    onfocus: () => lock(), oninput: () => { if (text.value.trim() || locked?.manual) lock(); else unlock(); grow(text); keep(); tick(); }, // 全部刪掉就回到即時時間
    onblur: () => { if (!text.value.trim() && !locked?.manual) unlock(); },
    onkeydown: (e) => {
      // 中文輸入法選字時的 Enter 不能送出
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
      if (e.ctrlKey || e.metaKey || (!e.shiftKey && !touch())) { e.preventDefault(); composer.requestSubmit(); }
    } });
  const earlier = h('button', { type: 'button', class: 'quiet', 'aria-label': '時間往前 10 秒', onpointerdown: (e) => e.preventDefault(), onclick: () => { lock(); if (locked?.ms != null) { locked = { ...locked, ms: Math.max(0, locked.ms - 10_000), manual: true }; tick(); keep(); } } }, '−10 秒');
  const later = h('button', { type: 'button', class: 'quiet', onpointerdown: (e) => e.preventDefault(), onclick: () => { locked = null; lock(); tick(); keep(); } }, '改成現在');
  const add = h('button', { class: 'primary', onpointerdown: (e) => e.preventDefault() }, '標記');
  const composer = h('form', { class: 'composer', onsubmit: run(submit) }, h('div', { class: 'when' }, time, earlier, later), h('div', { class: 'write' }, text, add));

  function lock(byHand) {
    if (locked) return;
    const wall = Date.now();
    locked = { ms: live() ? Math.floor(player().position()) : null, wall, manual: !!byHand && !live() };
    tick();
    // 上次對時太久了：向 Spotify 再確認一次，把時間修準
    if (!ep.manual && app.spotify.connected && (!player().now || wall - player().now.at > 8_000)) {
      player().refresh()?.then(() => { if (locked?.wall === wall && !locked.manual && live()) { locked.ms = Math.floor(player().position(wall)); tick(); } });
    }
  }
  function unlock() { locked = null; tick(); }
  let keeping;
  function keep() { clearTimeout(keeping); keeping = setTimeout(async () => {
    try {
      if (text.value && !notesOf(id).length) await cache(`ep:${id}`, ep); // 還沒有任何筆記時，連節目資料一起留著，離線也打得開
      await cache(`draft:${id}`, text.value ? { text: text.value, ms: locked?.ms ?? null } : null);
    } catch (e) { oops(e); }
  }, 400); }

  async function submit() {
    if (document.activeElement === time) { const ms = parseClock(time.value); if (time.value.trim() && ms == null) throw new Error('時間請寫成 12:34 或 1:02:03。'); locked = { ms, wall: Date.now(), manual: true }; }
    const value = text.value.trim();
    lock();
    const { ms } = locked;
    if (!value && ms == null) { text.focus(); throw new Error('先寫點內容，或播放這一集再標記時間。'); }
    const now = Date.now();
    const noteId = crypto.randomUUID();
    const held = locked;
    text.value = ''; // 馬上清空，可以立刻接著打下一筆
    grow(text);
    unlock();
    try { await save((d) => d.notes.push({ id: noteId, ms, text: value, at: now, updatedAt: now })); } catch (e) {
      if (!text.value) { text.value = value; locked = { ...held, manual: true }; grow(text); tick(); } // 存不進去就把字還回來
      throw e;
    }
    keep();
    if (!value) toast(`已標記 ${clock(ms)}，之後再補內容`);
    const row = document.getElementById(`n-${noteId}`);
    row?.classList.add('fresh');
    row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---- 每半秒更新一次時間 ----
  function tick() {
    const on = live();
    const pos = on ? player().position() : null;
    if (document.activeElement !== time) time.value = clock(locked ? locked.ms : pos);
    time.classList.toggle('live', on && player().now.playing && !locked);
    earlier.hidden = !(locked ? locked.ms != null : on);
    later.hidden = !(locked && on && Math.abs(pos - (locked.ms ?? -1e9)) > 3_000);
    const ms = locked ? locked.ms : pos;
    add.textContent = !text.value.trim() && ms != null ? '標記' : '加入';
    add.disabled = !text.value.trim() && ms == null;
    timeline.hidden = !!ep.manual;
    const p = on ? pos : ep.resumeMs || 0;
    head2.hidden = !ep.durationMs || (!on && !p);
    head2.classList.toggle('idle', !on);
    if (ep.durationMs) head2.style.left = `${(p / ep.durationMs) * 100}%`;
    nowText.textContent = on ? clock(pos) : '';
    endText.textContent = ep.durationMs ? clock(ep.durationMs) : '';
    const state = `${on}${on && player().now.playing}${player().rate}${app.spotify.ready}${ep.resumeMs}`;
    if (state === shown) return;
    shown = state;
    const playing = on && player().now.playing;
    const from = !on && !ep.played && ep.resumeMs > 30_000 ? `從 ${clock(ep.resumeMs)} 繼續聽` : '播放這一集';
    toggle.className = on ? 'round' : 'primary';
    toggle.replaceChildren(icon(playing ? 'pause' : 'play'), on ? '' : from);
    toggle.setAttribute('aria-label', playing ? '暫停' : on ? '繼續播放' : from);
    back.hidden = ahead.hidden = !on;
    toggle.hidden = !app.spotify.ready;
    speed.textContent = on && player().rate !== 1 ? `${player().rate} 倍速` : '';
  }
  on(events, 'player', tick);
  every(500, tick);

  const saved = await cached(`draft:${id}`);
  if (saved?.text) { text.value = saved.text; locked = { ms: saved.ms, wall: 0, manual: true }; queueMicrotask(() => grow(text)); }
  drawHead();
  draw();
  tick();
  return {
    title: ep.title, dock: composer, episodeId: id, parent: ep.showId && `#/show/${ep.showId}`,
    ready: () => { grow(text); if (focus) text.focus(); },
    el: h('div', { class: 'episode' }, h('div', { class: 'aside' }, head, timeline, summary), h('div', { class: 'main' }, tools, empty, list)),
  };
}

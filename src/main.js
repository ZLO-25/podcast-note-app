// 進入點：解鎖 → 切換頁面 → 底部的播放列與分頁。
import { h, cover, oops, toast, run } from './ui.js';
import { app, configured, unlock, saveConfig, episode, cached } from './store.js';
import { takeRedirect, exchangeCode } from './spotify.js';
import * as session from './session.js';
import { unlockForm, setupForm } from './views/gate.js';
import { home } from './views/home.js';
import { show } from './views/show.js';
import { flushAll } from './views/row.js';
import { playerBar } from './views/playerbar.js';
import { notes } from './views/notes.js';
import { settings, syncState } from './views/settings.js';

const $ = (id) => document.getElementById(id);
history.scrollRestoration = 'manual';
const redirect = takeRedirect();
const back = sessionStorage.getItem('pn.return'); // 去 Spotify 授權前看的頁面
sessionStorage.removeItem('pn.return');
const tabs = 'BroadcastChannel' in globalThis ? new BroadcastChannel('pn-lock') : null;
let pass = '';

// ---------- 上鎖與解鎖 ----------
async function lock() {
  await flushAll(); // 還在打的字先存好
  await session.forget();
  tabs?.postMessage('lock');
  location.replace(location.pathname);
}
if (tabs) tabs.onmessage = async () => { await flushAll(); location.replace(location.pathname); };

async function open(passphrase, keep) {
  pass = passphrase;
  if (keep !== undefined && keep !== app.config.keep) await saveConfig({ keep });
  if (app.config.keep !== false) await session.remember(passphrase).catch(() => {}); else await session.forget();
  $('gate').replaceChildren();
  $('app').hidden = false;
  if (redirect?.code) {
    try {
      await app.spotify.keep(await exchangeCode(app.config.clientId, redirect));
      app.shows = null;
      toast('Spotify 已連接');
    } catch (e) { oops(e); }
  } else if (redirect?.error) oops(new Error(redirect.error));
  if (redirect && back) history.replaceState(null, '', back);
  addEventListener('hashchange', () => route());
  await route();
  app.player.wake();
  app.sync.run();
}
async function boot() {
  if (!configured()) return $('gate').replaceChildren(setupForm(open, redirect && '這個瀏覽器還沒有設定。請回到原本的瀏覽器，再連接一次 Spotify。'));
  const saved = await session.recall();
  if (saved) { try { await unlock(saved); return await open(saved); } catch (e) { console.warn(e.message); await session.forget(); } }
  $('gate').replaceChildren(unlockForm(open, redirect?.code && '已從 Spotify 回來，輸入密語完成連接。'));
  $('gate').querySelector('[name=pass]')?.focus();
}

// ---------- 切換頁面 ----------
const scroll = new Map();
let leave = null;
let page = null;
let here = '';
let depth = 0;
async function route() {
  const hash = location.hash || '#/';
  scroll.set(here, scrollY);
  const returning = scroll.has(hash) && hash !== here;
  here = hash;
  depth++;
  leave?.abort();
  const life = (leave = new AbortController());
  const on = (target, name, fn) => target.addEventListener(name, fn, { signal: life.signal });
  const every = (ms, fn) => { const t = setInterval(() => { if (!document.hidden) fn(); }, ms); life.signal.addEventListener('abort', () => clearInterval(t)); };
  flushAll();
  const [path, search] = hash.split('?');
  const [, name, id] = path.split('/');
  const opt = { ep: new URLSearchParams(search).get('ep'), write: /(^|&)write/.test(search || ''), star: /(^|&)star/.test(search || '') };
  const ctx = { on, every, lock, passphrase: () => pass };
  let next;
  try {
    // 單集沒有自己的頁面：帶到節目頁（或筆記頁）的那一列
    if (name === 'ep' && /^[\w-]+$/.test(id)) {
      const e = episode(id) || await cached(`ep:${id}`);
      const to = `${e?.showId ? `#/show/${e.showId}` : '#/notes'}?ep=${id}${opt.write ? '&write' : ''}`;
      history.replaceState(null, '', to);
      if (!life.signal.aborted) return await route();
      return;
    }
    next = await (name === 'show' && /^\w+$/.test(id) ? show(ctx, id, opt) : name === 'notes' ? notes(ctx, opt) : name === 'settings' ? settings(ctx) : home(ctx));
  } catch (e) {
    next = { title: '打不開', el: h('section', { class: 'callout' }, h('h2', {}, '這一頁沒有載入成功'), h('p', {}, e.message), h('button', { class: 'primary', onclick: () => route() }, '再試一次')) };
  }
  if (life.signal.aborted) return;
  page = next;
  document.title = next.root && name !== 'notes' ? 'Podcast Note' : `${next.title}｜Podcast Note`;
  $('back').hidden = !!next.root;
  $('title').textContent = next.root ? 'Podcast Note' : next.title;
  $('title').classList.toggle('brand', !!next.root);
  $('view').replaceChildren(next.el);
  drawSide(next.showId);
  for (const a of document.querySelectorAll('nav a')) { if ((a.dataset.tab === 'notes') === (name === 'notes')) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); if (!next.root) a.removeAttribute('aria-current'); }
  // 內文的大標題還看得到時，頁首就不重複顯示
  const h1 = next.el.querySelector('h1');
  $('title').classList.toggle('seen', !!h1);
  if (h1) { const io = new IntersectionObserver(([x]) => $('title').classList.toggle('seen', x.isIntersecting), { rootMargin: '-60px 0px 0px' }); io.observe(h1); life.signal.addEventListener('abort', () => io.disconnect()); }
  scrollTo(0, returning ? scroll.get(hash) : 0);
  next.ready?.();
  drawBar();
}
$('back').addEventListener('click', () => { if (depth > 1) history.back(); else location.hash = page?.parent || '#/'; });

// ---------- 左側的節目清單（寬螢幕）----------
let sideFor = null;
function drawSide(showId) {
  const side = $('side');
  side.hidden = !showId || !app.shows?.items.length;
  document.body.classList.toggle('sided', !side.hidden);
  if (side.hidden) return;
  if (sideFor !== app.shows) {
    sideFor = app.shows;
    side.replaceChildren(h('ul', {}, app.shows.items.map((s) => h('li', {}, h('a', { href: `#/show/${s.id}`, title: s.name }, cover(s.image, 'tiny', s.name), h('span', { class: 'clamp' }, s.name))))));
  }
  for (const a of side.querySelectorAll('a')) if (a.hash === `#/show/${showId}`) { a.setAttribute('aria-current', 'page'); a.scrollIntoView({ block: 'nearest' }); } else a.removeAttribute('aria-current');
}

// ---------- 正在播放 ----------
const drawBar = playerBar($('playing'), (e) => {
  const hash = `#/ep/${e.episodeId}?write`;
  const field = document.querySelector(`#ep-${CSS.escape(e.episodeId)} .new textarea`);
  if (field) { field.closest('.ep').scrollIntoView({ block: 'center' }); field.focus({ preventScroll: true }); } else location.hash = hash;
});

// ---------- 同步狀態 ----------
function drawSync() {
  const [kind, text] = syncState();
  const b = $('sync');
  if (b.textContent !== text) b.textContent = text;
  b.dataset.state = kind;
}
const syncTo = run(async () => { if (app.sync.status.state === 'blocked') { location.hash = '#/settings'; return; } await app.sync.run(); if (app.sync.status.error) throw new Error(app.sync.status.error); });
$('sync').addEventListener('click', syncTo);
const watch = setInterval(() => { if (!app.sync) return; clearInterval(watch); app.sync.addEventListener('status', drawSync); drawSync(); }, 100);

// 切走時先把筆記送出去；切回來時對時、拿別台裝置的新筆記
document.addEventListener('visibilitychange', () => {
  if (!app.sync) return;
  app.player.wake();
  if (document.hidden) flushAll();
  if (document.hidden ? app.sync.pending : Date.now() - app.sync.status.at > 60_000) app.sync.run();
});
addEventListener('pagehide', () => flushAll());
addEventListener('online', () => { app.sync?.run(); app.player?.wake(); });
addEventListener('unhandledrejection', (e) => oops(e.reason instanceof Error ? e.reason : new Error('發生沒預期的問題，請重新整理。')));
// 按 / 就能開始寫（電腦）
addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
  const target = document.querySelector('.ep.on .new textarea') || document.querySelector('#view .new textarea') || document.querySelector('#view input[type=search]');
  if (target) { e.preventDefault(); target.focus(); }
});

// ---------- 離線可開、整包更新 ----------
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloading) { reloading = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').then((reg) => {
    const offer = (w) => w && navigator.serviceWorker.controller && toast('有新版本', { label: '更新', action: () => w.postMessage('activate') });
    offer(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state === 'installed') offer(w); }); });
  }).catch((e) => console.warn(e.message));
}
boot().catch(oops);

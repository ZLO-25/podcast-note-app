import { h, run, toast, ago, dialog, copy } from '../ui.js';
import { app, events, updateToken, saveConfig, connectSpotify, wipe, withNotes } from '../store.js';
import { login } from '../spotify.js';
import * as session from '../session.js';
import { exportAll } from './notes.js';
import { durable } from '../db.js';

export const STATE = {
  idle: () => ['ok', '已同步'], busy: () => ['busy', '同步中'],
  offline: (n) => ['wait', n ? `離線，${n} 集待送出` : '離線'], retry: (n) => ['wait', n ? `${n} 集待送出` : '稍後重試'], blocked: () => ['bad', '同步中斷'],
};
export function syncState() {
  const { state } = app.sync.status;
  const n = app.sync.pending;
  return state === 'idle' && n ? ['busy', '已存，準備同步'] : STATE[state](n);
}

export function settings({ on, lock, passphrase }) {
  const sync = h('p', { role: 'status' });
  const spotify = h('div', {});
  function draw() {
    const { error, at } = app.sync.status;
    sync.replaceChildren(syncState()[1], at ? `，上次成功是${ago(at)}` : '', error ? h('span', { class: 'bad' }, ` ${error}`) : '', app.sync.unreadable ? h('span', { class: 'bad' }, ` 有 ${app.sync.unreadable} 個檔案打不開，可能是用別的密語加密的。`) : '');
    spotify.replaceChildren(h('p', {}, app.spotify.ready ? '已連接，可以讀關注的節目和控制播放。' : app.spotify.connected ? '已連接，但缺少新的權限，看不到關注的節目。' : '還沒連接。'),
      h('button', { onclick: run(() => login(app.config.clientId)) }, app.spotify.connected ? '重新連接 Spotify' : '連接 Spotify'));
  }
  on(app.sync, 'status', draw);
  on(events, 'spotify', draw);
  draw();
  const token = h('input', { type: 'password', autocomplete: 'off', required: true, 'aria-label': '新的 GitHub token', placeholder: '貼上新的 token' });
  const client = h('input', { required: true, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Spotify Client ID', value: app.config.clientId });
  const keep = h('input', { type: 'checkbox', checked: app.config.keep !== false, onchange: async (e) => {
    await saveConfig({ keep: e.target.checked });
    if (e.target.checked) await session.remember(passphrase()); else await session.forget();
    toast(e.target.checked ? '這台裝置會保持解鎖 12 小時' : '之後每次打開都要輸入密語');
  } });
  const part = (title, ...c) => h('section', {}, h('h2', {}, title), ...c);
  function confirmWipe() {
    const n = app.sync.pending;
    const d = dialog('清除這台裝置的資料？', h('p', {}, n ? `有 ${n} 集還沒送到 GitHub，清除後會永久消失。建議先同步或匯出。` : '所有筆記都已在 GitHub，不受影響。之後要重新輸入密語、Client ID 和 token。'),
      h('div', { class: 'row end' }, h('button', { class: 'quiet', onclick: () => d.close() }, '取消'), h('button', { class: 'danger solid', onclick: run(async () => { await wipe(); location.replace(location.pathname); }) }, '清除')));
  }
  return { title: '設定', el: h('div', { class: 'settings' },
    part('同步', sync, h('button', { onclick: run(async () => { await app.sync.run(); if (app.sync.status.state === 'idle') toast('已同步'); }) }, '立即同步')),
    part('Spotify', spotify),
    part('安全', h('label', { class: 'check' }, keep, h('span', {}, '這台裝置保持解鎖 12 小時', h('span', { class: 'hint' }, '切去 Spotify 再回來，不用重打密語。公用電腦請關掉。'))),
      h('button', { onclick: run(lock) }, '立刻上鎖')),
    part('匯出', h('p', {}, `把 ${withNotes().length} 集筆記存成一個 Markdown 檔。檔案是明文，請自己保管。`), h('button', { onclick: exportAll }, '匯出全部筆記')),
    h('details', {}, h('summary', {}, '連線資料'),
      h('form', { onsubmit: run(async (e) => { await updateToken(token.value.trim()); e.target.reset(); toast('token 已更新'); }) }, h('label', {}, 'GitHub token', token), h('p', { class: 'hint' }, `筆記存在 ${app.config.repo}。token 過期時，在這裡換新的就好。`), h('button', {}, '更新 token')),
      h('form', { onsubmit: run(async () => { await saveConfig({ clientId: client.value.trim(), refreshToken: null, scope: '' }); connectSpotify(); draw(); toast('已更新，請重新連接 Spotify'); }) }, h('label', {}, 'Spotify Client ID', client), h('button', {}, '更新 Client ID'))),
    h('details', {}, h('summary', {}, '問題排查'), h('p', { class: 'hint' }, '回報問題時可以複製這段，裡面沒有筆記、密語或 token。'),
      h('button', { onclick: run(async () => copy(JSON.stringify({ version: (await (globalThis.caches?.keys() ?? [])).filter((k) => k.startsWith('pn-')), sync: app.sync.status, pending: app.sync.pending, unreadable: app.sync.unreadable || 0, notes: app.sync.docs.size, summaries: app.sync.summaries.size, storage: durable ? 'indexeddb' : 'memory', spotify: { connected: app.spotify.connected, ready: app.spotify.ready, error: app.player.error?.message || null }, online: navigator.onLine, ua: navigator.userAgent }, null, 2), '診斷資料已複製')) }, '複製診斷資料')),
    h('details', {}, h('summary', {}, '清除這台裝置'), h('p', { class: 'hint' }, '換手機或在別人的電腦用完時使用。'), h('button', { class: 'danger', onclick: confirmWipe }, '清除這台裝置的資料'))) };
}

import { h, run } from '../ui.js';
import { unlock, setup, wipe } from '../store.js';

const field = (label, props, hint) => h('label', {}, label, h('input', { required: true, autocapitalize: 'off', spellcheck: 'false', ...props }), hint && h('span', { class: 'hint' }, hint));
const keep = () => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'keep', checked: true }), h('span', {}, '這台裝置保持解鎖 12 小時', h('span', { class: 'hint' }, '切去 Spotify 再回來，不用重打。公用電腦請不要勾。')));
// 給密碼管理器辨認用
const user = () => h('input', { class: 'offscreen', autocomplete: 'username', value: 'podcast-note', tabindex: '-1', 'aria-hidden': 'true', readOnly: true });

export function unlockForm(done, notice) {
  const pass = h('input', { type: 'password', name: 'pass', autocomplete: 'current-password', required: true });
  const reset = h('div', { hidden: true }, h('p', { class: 'hint' }, '忘記密語，已加密的筆記就打不開。清除後可以用新的密語重新設定，但還沒同步的筆記會消失。'), h('button', { type: 'button', class: 'danger', onclick: run(async () => { await wipe(); location.reload(); }) }, '清除這台裝置的設定'));
  return h('form', { class: 'gate', onsubmit: run(async (e) => {
    const f = new FormData(e.target);
    try { await unlock(f.get('pass')); } catch (err) { pass.select(); throw err; }
    await done(f.get('pass'), !!f.get('keep'));
  }) }, h('h1', {}, 'Podcast Note'), notice && h('p', {}, notice), user(), h('label', {}, '密語', pass), keep(), h('button', { class: 'primary' }, '解鎖'),
  h('button', { type: 'button', class: 'quiet', onclick: (e) => { reset.hidden = false; e.target.remove(); } }, '忘記密語'), reset);
}

export function setupForm(done, notice) {
  return h('form', { class: 'gate', onsubmit: run(async (e) => {
    const f = new FormData(e.target);
    const get = (k) => f.get(k).trim();
    if (f.get('pass') !== f.get('pass2')) throw new Error('兩次密語不一樣。');
    await setup(f.get('pass'), { clientId: get('client'), token: get('token'), repo: get('repo') });
    await done(f.get('pass'), !!f.get('keep'));
  }) }, h('h1', {}, 'Podcast Note'), h('p', {}, '邊聽邊記，時間自動對上。筆記先加密，再存進你自己的私有 GitHub repo。'), notice && h('p', {}, notice), user(),
  field('密語', { type: 'password', name: 'pass', autocomplete: 'new-password', minlength: '8' }, '至少 8 個字，建議用 4 個以上不相關的詞。忘記就救不回來，請存進密碼管理器。'),
  field('再輸入一次密語', { type: 'password', name: 'pass2', autocomplete: 'new-password' }),
  field('Spotify Client ID', { name: 'client', autocomplete: 'off' }),
  field('GitHub token', { type: 'password', name: 'token', autocomplete: 'off' }, '只給 podcast-note-data 這個 repo 的 Contents 讀寫權限。'),
  field('私有 repo', { name: 'repo', value: 'ZLO-25/podcast-note-data', pattern: '[\\w.\\-]+/[\\w.\\-]+' }), keep(),
  h('button', { class: 'primary' }, '檢查並開始'));
}

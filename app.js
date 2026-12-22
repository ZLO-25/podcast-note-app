import { encryptJSON, decryptJSON } from './lib/crypto.js';
import * as spotify from './lib/spotify.js';
import { github } from './lib/github.js';

const $ = (id) => document.getElementById(id);
const CONFIG = 'pn.config'; // Client ID、GitHub token、Spotify refresh token（加密）
const DRAFTS = 'pn.drafts'; // 還沒儲存的筆記（加密）

// 密語和解密後的內容只放在記憶體，關掉網頁就消失
let pass = '';
let config = null;
let drafts = {};
let current = null; // 目前的集數 { episodeId, show, title, url, manual?, notes }
let access = null; // { token, until }
let gh = null;
const redirect = spotify.takeRedirect();

// ---------- 小工具 ----------
function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text; // 一律 textContent，筆記內容不會被當成程式執行
  if (cls) n.className = cls;
  return n;
}
function say(text, kind = '') {
  $('message').textContent = text;
  $('message').className = kind;
  $('message').hidden = !text;
}
// 按鈕動作共用：執行時停用按鈕、出錯時顯示原因
const busy = (button, fn) => async (event) => {
  event?.preventDefault();
  const b = button || event?.submitter;
  if (b) b.disabled = true;
  try { await fn(); } catch (e) { say(e.message, 'error'); } finally { if (b) b.disabled = false; drawDock(); }
};
const loadLocal = async (k) => decryptJSON(JSON.parse(localStorage.getItem(k)), pass);
let writing = Promise.resolve(); // 排隊寫入，避免舊版本蓋掉新版本
const saveLocal = (k, obj) => {
  const copy = structuredClone(obj);
  return (writing = writing.catch(() => {}).then(async () => localStorage.setItem(k, JSON.stringify(await encryptJSON(copy, pass)))));
};

// ---------- 設定與解鎖 ----------
function show(view) {
  for (const v of ['setup', 'unlock', 'app']) $(v).hidden = v !== view;
  $('lock').hidden = view !== 'app';
}

$('setup').addEventListener('submit', busy(null, async () => {
  if ($('s-pass').value !== $('s-pass2').value) throw new Error('兩次密語不一樣。');
  const c = { clientId: $('s-client').value.trim(), token: $('s-token').value.trim(), repo: $('s-repo').value.trim() };
  const g = github(c.repo, c.token);
  if ((await g.info()).private !== true) throw new Error('這個 repo 是公開的，不能放筆記。請改用私有 repo。');
  const [first] = await g.list('notes');
  if (first) await decryptJSON((await g.read(`notes/${first}`)).blob, $('s-pass').value) // 確認和以前是同一組密語
    .catch(() => { throw new Error('這組密語打不開 repo 裡原有的筆記，請用原本的密語。'); });
  pass = $('s-pass').value;
  config = c;
  await saveLocal(CONFIG, config);
  $('setup').reset();
  await start();
}));

$('unlock').addEventListener('submit', busy(null, async () => {
  pass = $('u-pass').value;
  config = await loadLocal(CONFIG).catch(() => { throw new Error('密語不對，再試一次。'); });
  $('u-pass').value = '';
  if (localStorage.getItem(DRAFTS)) drafts = await loadLocal(DRAFTS);
  await start();
}));

$('reset').addEventListener('click', () => {
  if (!confirm('會清除這個瀏覽器的設定，還沒儲存的草稿也會消失。已經存到 GitHub 的筆記不受影響。要清除嗎？')) return;
  localStorage.removeItem(CONFIG);
  localStorage.removeItem(DRAFTS);
  location.reload();
});
$('lock').addEventListener('click', () => writing.finally(() => location.reload()));

async function start() {
  gh = github(config.repo, config.token);
  say('');
  show('app');
  current = Object.values(drafts)[0] || null;
  if (redirect?.error) say(redirect.error, 'error');
  if (redirect?.code) {
    const { code } = redirect;
    redirect.code = null; // code 只能用一次
    await keepToken(await spotify.exchangeCode(config.clientId, { ...redirect, code }));
  }
  draw();
  if (config.refreshToken) await refreshEpisode();
}

// ---------- Spotify ----------
async function keepToken(t) {
  access = { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 };
  if (t.refresh_token && t.refresh_token !== config.refreshToken) {
    config.refreshToken = t.refresh_token;
    await saveLocal(CONFIG, config);
  }
}
async function nowPlaying() {
  if (!config.refreshToken) return null;
  try {
    if (!access || Date.now() > access.until) await keepToken(await spotify.refresh(config.clientId, config.refreshToken));
    return await spotify.nowPlaying(access.token);
  } catch (e) {
    if (e.expired) access = null;
    if (e.relogin) { delete config.refreshToken; await saveLocal(CONFIG, config); draw(); }
    throw e;
  }
}
$('spotify-login').addEventListener('click', busy($('spotify-login'), async () => { await writing; await spotify.login(config.clientId); }));

function selectEpisode({ progressMs, ...ep }) {
  if (current?.episodeId !== ep.episodeId) current = drafts[ep.episodeId] || { ...ep, notes: [] };
}
async function refreshEpisode() {
  const now = await nowPlaying();
  if (now) { selectEpisode(now); say(''); } else say('Spotify 目前沒有在播 podcast。先播放再抓一次，或手動建立。');
  draw();
}
$('refresh').addEventListener('click', busy($('refresh'), refreshEpisode));

$('manual').addEventListener('click', () => { $('manual-form').hidden = false; $('m-title').focus(); });
$('manual-form').addEventListener('submit', (e) => {
  e.preventDefault();
  current = { episodeId: `manual-${Date.now().toString(36)}`, title: $('m-title').value.trim(), show: '', url: '', manual: true, notes: [] };
  $('manual-form').reset();
  $('manual-form').hidden = true;
  say('');
  draw();
});

// ---------- 記筆記 ----------
$('mark').addEventListener('click', busy($('mark'), async () => {
  let time = '';
  if (!current?.manual) {
    try {
      const now = await nowPlaying();
      if (now) { selectEpisode(now); time = spotify.mmss(now.progressMs ?? 0); say(''); }
      else say(current ? '沒在播放，請自己輸入時間。' : 'Spotify 目前沒有在播 podcast。先播放，或手動建立。');
    } catch (e) { say(e.message, 'error'); }
  }
  if (!current) return;
  draw();
  $('composer').hidden = false;
  $('c-time').value = time;
  $(time ? 'c-text' : 'c-time').focus();
}));
$('c-cancel').addEventListener('click', () => { $('composer').reset(); $('composer').hidden = true; });
$('composer').addEventListener('submit', busy(null, async () => {
  const [m, s] = $('c-time').value.split(':');
  current.notes.push({ t: `${m.padStart(2, '0')}:${s}`, text: $('c-text').value.trim(), at: Date.now() });
  drafts[current.episodeId] = current;
  $('composer').reset();
  $('composer').hidden = true;
  draw();
  await saveLocal(DRAFTS, drafts); // 每記一筆就先存加密草稿，關掉網頁也不會丟
}));

async function removeNote(note) {
  current.notes = current.notes.filter((n) => n !== note);
  if (!current.notes.length) delete drafts[current.episodeId];
  draw();
  await saveLocal(DRAFTS, drafts);
}

const bySeconds = (a, b) => { const v = (n) => n.t.split(':').reduce((x, y) => x * 60 + +y, 0); return v(a) - v(b) || a.at - b.at; };

$('save').addEventListener('click', busy($('save'), async () => {
  const doc = current;
  const sent = [...doc.notes];
  const path = `notes/${doc.episodeId}.enc`;
  say('儲存中…');
  for (let attempt = 1; ; attempt++) {
    const old = await gh.read(path);
    const before = old ? (await decryptJSON(old.blob, pass)).notes : [];
    // 和 repo 裡原有的筆記合併，不會互相蓋掉
    const notes = [...before, ...sent.filter((n) => !before.some((b) => b.at === n.at))].sort(bySeconds);
    const { episodeId, show, title, url, manual } = doc;
    try {
      await gh.write(path, await encryptJSON({ episodeId, show, title, url, ...(manual && { manual }), notes, updatedAt: Date.now() }, pass), old?.sha);
      break;
    } catch (e) {
      if (![409, 422].includes(e.status) || attempt === 3) throw e; // 別的裝置剛好也在存，重讀再試
    }
  }
  doc.notes = doc.notes.filter((n) => !sent.includes(n)); // 儲存期間新加的筆記要留著
  if (!doc.notes.length) delete drafts[doc.episodeId];
  await saveLocal(DRAFTS, drafts);
  say(`已加密儲存 ${sent.length} 筆。`, 'ok');
  draw();
}));

// ---------- 畫面 ----------
function drawDock() {
  $('save').disabled = !current?.notes.length;
  $('save').textContent = current?.notes.length ? `儲存 ${current.notes.length} 筆` : '儲存';
}
function draw() {
  $('connect').hidden = !!config.refreshToken;
  $('refresh').hidden = !config.refreshToken;
  $('ep-show').textContent = current?.show || (current?.manual ? '手動建立' : '');
  $('ep-title').textContent = current?.title || '還沒選節目';
  $('ep-link').hidden = !current?.url;
  if (current?.url) $('ep-link').href = current.url;

  $('notes').replaceChildren(...[...(current?.notes || [])].sort(bySeconds).map((n) => {
    const li = el('li');
    const del = el('button', '刪除', 'quiet');
    del.setAttribute('aria-label', `刪除 ${n.t} 的筆記`);
    del.addEventListener('click', busy(del, () => removeNote(n)));
    li.append(el('time', n.t), el('p', n.text), del);
    return li;
  }));

  const rest = Object.values(drafts).filter((d) => d !== current);
  $('others').hidden = !rest.length;
  $('others').replaceChildren(el('p', '其他還沒儲存的集數', 'hint'), ...rest.map((d) => {
    const b = el('button', `${d.title}（${d.notes.length} 筆）`, 'quiet');
    b.addEventListener('click', () => { current = d; $('composer').hidden = true; draw(); });
    return b;
  }));
  drawDock();
}

// ---------- 歷史 ----------
const cache = new Map();
async function open(folder, name) {
  const f = await gh.read(`${folder}/${name}`);
  const known = cache.get(name + folder);
  if (known?.sha === f.sha) return known.doc;
  const doc = await decryptJSON(f.blob, pass);
  cache.set(name + folder, { sha: f.sha, doc });
  return doc;
}
async function loadHistory() {
  $('history').replaceChildren(el('p', '讀取並解密中…', 'hint'));
  const [notes, summaries] = await Promise.all([gh.list('notes'), gh.list('summaries')]);
  const ids = [...new Set([...notes, ...summaries])];
  const items = [];
  while (ids.length) { // 一次處理 4 集，手機比較不會卡
    items.push(...await Promise.all(ids.splice(0, 4).map(async (name) => {
      try {
        const [note, summary] = await Promise.all([
          notes.includes(name) ? open('notes', name) : null,
          summaries.includes(name) ? open('summaries', name) : null,
        ]);
        return { name, note, summary, at: Math.max(note?.updatedAt || 0, summary?.updatedAt || 0) };
      } catch (e) { return { name, error: e.message, at: 0 }; }
    })));
  }
  items.sort((a, b) => b.at - a.at);
  $('history').replaceChildren(...(items.length ? items.map(historyItem) : [el('p', '還沒有筆記。記完按「儲存」，就會出現在這裡。', 'hint')]));
}
function historyItem({ name, note, summary, error, at }) {
  const d = el('details');
  const head = el('summary');
  head.append(el('strong', note?.title || name.slice(0, -4)));
  head.append(el('span', error || [note?.show, new Date(at).toLocaleDateString('zh-TW'), `${note?.notes.length || 0} 筆`, summary ? '有總結' : ''].filter(Boolean).join(' · '), 'hint'));
  d.append(head);
  if (summary) {
    const box = el('div', null, 'digest');
    for (const line of summary.md.split('\n').filter((l) => l.trim())) {
      if (line.startsWith('#')) box.append(el('h3', line.replace(/^#+\s*/, '')));
      else box.append(el('p', line.replace(/^- /, ''), line.startsWith('- ') ? 'point' : ''));
    }
    d.append(box);
  }
  if (note) {
    const ol = el('ol');
    for (const n of note.notes) { const li = el('li'); li.append(el('time', n.t), el('p', n.text)); ol.append(li); }
    d.append(ol);
    if (/^https:\/\/open\.spotify\.com\//.test(note.url)) {
      const a = el('a', '在 Spotify 開啟');
      Object.assign(a, { href: note.url, target: '_blank', rel: 'noopener noreferrer' });
      d.append(a);
    }
  }
  return d;
}
function tab(name) {
  say('');
  for (const t of ['note', 'history']) {
    $(`${t}-view`).hidden = t !== name;
    $(`tab-${t}`).setAttribute('aria-pressed', t === name);
  }
}
$('tab-note').addEventListener('click', () => tab('note'));
$('tab-history').addEventListener('click', busy(null, async () => { tab('history'); await loadHistory(); }));
$('history-reload').addEventListener('click', busy($('history-reload'), loadHistory));

show(localStorage.getItem(CONFIG) ? 'unlock' : 'setup');
if (redirect) say(redirect.error || '已從 Spotify 回來，輸入密語完成連接。', redirect.error ? 'error' : '');

// 整個網頁共用的狀態。密語和解密後的內容只留在記憶體。
import { Vault } from './vault.js';
import { github } from './github.js';
import { Sync } from './sync.js';
import { Spotify } from './spotify.js';
import { Player } from './player.js';
import { normalize } from './notes.js';
import * as db from './db.js';

const CONFIG = 'pn.config'; // Client ID、GitHub token、Spotify refresh token（加密）
const LEGACY = 'pn.drafts'; // 第一版的草稿（加密）
const HOUR = 3600_000;

export const app = { config: null, vault: null, gh: null, sync: null, spotify: null, player: null, shows: null, episodes: new Map(), known: new Map() };
export const events = new EventTarget();
export const configured = () => !!localStorage.getItem(CONFIG);

export async function unlock(passphrase) {
  const blob = JSON.parse(localStorage.getItem(CONFIG));
  const vault = new Vault(passphrase, blob.salt);
  let config;
  try { config = await vault.open(blob); } catch { throw new Error('密語不對，再試一次。'); }
  await start(vault, config);
}
export async function setup(passphrase, config) {
  const gh = github(config.repo, config.token);
  const info = await gh.info();
  if (info.private !== true) throw new Error('這個 repo 是公開的，不能放筆記。請改用私有 repo。');
  const { files } = await gh.tree(info.default_branch).catch((e) => { if (e.status === 409) return { files: new Map() }; throw e; });
  const vault = new Vault(passphrase);
  const [first] = files.keys();
  if (first) await vault.open((await gh.read(first)).blob).catch(() => { throw new Error('這組密語打不開 repo 裡原有的筆記，請用原本的密語。'); });
  await start(vault, config);
  await saveConfig({});
}
let saving = Promise.resolve();
export function saveConfig(patch) {
  Object.assign(app.config, patch);
  return (saving = saving.catch(() => {}).then(async () => localStorage.setItem(CONFIG, JSON.stringify(await app.vault.seal(app.config)))));
}

async function start(vault, config) {
  app.vault = vault;
  app.config = config;
  app.gh = github(config.repo, config.token);
  const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel('pn-docs') : null;
  app.sync = new Sync({ gh: app.gh, vault, db, branch: config.branch, channel });
  connectSpotify();
  const bad = await app.sync.load();
  if (bad) console.warn(`${bad} 個本機檔案打不開`);
  app.shows = await cached('shows');
  await importLegacy();
  await importDrafts();
}
export function connectSpotify() {
  const { clientId, refreshToken, scope } = app.config;
  app.spotify = new Spotify({ clientId, refreshToken, scope, onToken: async (t) => { await saveConfig(t); events.dispatchEvent(new Event('spotify')); } });
  const old = app.player;
  app.player = new Player(app.spotify);
  app.player.addEventListener('change', () => { if (app.player.now) remember(app.player.now); events.dispatchEvent(new Event('player')); });
  if (old) old.spotify = { connected: false, playback: async () => null };
}
export async function updateToken(token) {
  const gh = github(app.config.repo, token);
  if ((await gh.info()).private !== true) throw new Error('這個 repo 是公開的，不能放筆記。');
  app.gh = app.sync.gh = gh;
  await saveConfig({ token });
  app.sync.run();
}
// 第一版沒送出的草稿：確定存好才刪掉舊的
async function importLegacy() {
  const raw = localStorage.getItem(LEGACY);
  if (!raw) return;
  const drafts = await app.vault.open(JSON.parse(raw));
  for (const d of Object.values(drafts)) {
    const { notes, ...meta } = normalize(d);
    if (!notes.length) continue;
    await app.sync.edit(meta, (doc) => { for (const n of notes) if (!doc.notes.some((x) => x.id === n.id)) doc.notes.push(n); });
  }
  localStorage.removeItem(LEGACY);
}
// 上一版「打到一半的字」：變成正式的筆記，一個字都不丟
async function importDrafts() {
  for (const key of await db.keys('kv').catch(() => [])) {
    if (!String(key).startsWith('draft:')) continue;
    const id = key.slice(6);
    const draft = await cached(key);
    if (draft?.text?.trim()) {
      const ep = app.sync.docs.get(id)?.doc || await cached(`ep:${id}`) || {};
      const now = Date.now();
      await change({ ...ep, episodeId: id }, (d) => d.notes.push({ id: crypto.randomUUID(), ms: draft.ms ?? null, text: draft.text.trim(), at: now, updatedAt: now }));
    }
    await cache(key, null);
  }
}
export async function wipe() {
  app.sync?.stop();
  await saving.catch(() => {});
  await db.clear();
  for (const k of Object.keys(localStorage)) if (k.startsWith('pn.')) localStorage.removeItem(k);
}

// ---- 加密的暫存（節目清單、集數、打到一半的字）----
export async function cached(key) {
  const blob = await db.get('kv', key).catch(() => null);
  return blob ? app.vault.open(blob).catch(() => null) : null;
}
export const cache = async (key, value) => (value == null ? db.del('kv', key) : db.put('kv', key, await app.vault.seal(value)));

// ---- 節目庫：先給舊的，需要時才在背景更新 ----
export async function loadShows(force) {
  if (!force && app.shows && Date.now() - app.shows.at < 6 * HOUR) return app.shows;
  const items = await app.spotify.followedShows();
  app.shows = { at: Date.now(), items };
  cache('shows', app.shows).catch(() => {});
  return app.shows;
}
export async function savedEpisodes(id) {
  if (!app.episodes.has(id)) { const c = await cached(`show:${id}`); if (c) app.episodes.set(id, c); }
  const c = app.episodes.get(id);
  c?.items.forEach(remember);
  return c || null;
}
export async function loadEpisodes(show, { more } = {}) {
  const old = app.episodes.get(show.id);
  const page = await app.spotify.episodes(show, more ? old.next : 0);
  const items = more ? [...old.items, ...page.items.filter((e) => !old.items.some((o) => o.episodeId === e.episodeId))] : page.items;
  const next = { at: more ? old.at : Date.now(), show, items, total: page.total, next: page.next };
  app.episodes.set(show.id, next);
  items.forEach(remember);
  cache(`show:${show.id}`, { ...next, items: items.slice(0, 50), next: items.length > 50 || page.next ? 50 : null }).catch(() => {});
  return next;
}
export const fresh = (c) => !!c && Date.now() - c.at < HOUR;

// 看過的集數資料，打開集數頁時不用再問 Spotify
function remember(e) { app.known.set(e.episodeId, { ...app.known.get(e.episodeId), ...Object.fromEntries(Object.entries(e).filter(([, v]) => v !== '' && v != null)) }); }
export { remember };
export function episode(id) {
  const doc = app.sync.docs.get(id)?.doc;
  const known = app.known.get(id);
  if (!doc && !known) return null;
  const { progressMs, playing, at, device, ...info } = known || {};
  const { notes, deleted, updatedAt, v, star, ...meta } = doc || {};
  return { ...meta, ...info, episodeId: id };
}
export const notesOf = (id) => app.sync.docs.get(id)?.doc.notes || [];
// ---- 星號：喜愛、要重聽 ----
export const isStarred = (id) => !!app.sync.docs.get(id)?.doc.star?.on;
export const starred = () => [...app.sync.docs.values()].map((r) => r.doc).filter((d) => d.star?.on).sort((a, b) => b.star.at - a.star.at);
export const setStar = (ep, on) => change(ep, (d) => { d.star = { on, at: Math.max(Date.now(), (d.star?.at || 0) + 1) }; });
export const kept = () => [...new Set([...withNotes(), ...starred()])];
export const withNotes = () => [...app.sync.docs.values()].map((r) => r.doc).filter((d) => d.notes.length).sort((a, b) => b.updatedAt - a.updatedAt);

// 存進筆記檔的節目資料（不含聽到哪裡）
export function change(ep, fn) {
  const meta = {};
  for (const k of ['episodeId', 'title', 'show', 'showId', 'url', 'image', 'durationMs', 'date', 'manual']) if (ep[k]) meta[k] = ep[k];
  navigator.storage?.persist?.().catch(() => {}); // 請瀏覽器不要自動清掉還沒送出的筆記
  return app.sync.edit(meta, (d) => { Object.assign(d, meta); fn(d); });
}

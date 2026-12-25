// Spotify：登入（Authorization Code + PKCE，不需要 Client Secret）、關注的節目、集數、播放控制。
const AUTH = 'https://accounts.spotify.com';
const API = 'https://api.spotify.com/v1';
export const SCOPES = [
  'user-library-read', // 讀關注的節目
  'user-read-playback-state', 'user-read-currently-playing', // 讀播到哪裡
  'user-read-playback-position', // 讀每集聽到哪裡
  'user-modify-playback-state', // 播放、暫停、跳到筆記的時間
];
export const hasAllScopes = (granted) => SCOPES.every((s) => (granted || '').split(' ').includes(s));

const PKCE = 'pn.pkce';
const COOLDOWN = 'pn.cooldown';
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));

// 要和 Spotify Dashboard 登記的 Redirect URI 一字不差
export const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');

export async function login(clientId) {
  const verifier = random(64);
  const state = random(16);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  // 放 localStorage：手機授權完可能會開在另一個分頁。用完就刪，超過 10 分鐘不算數
  localStorage.setItem(PKCE, JSON.stringify({ verifier, state, at: Date.now() }));
  sessionStorage.setItem('pn.return', location.hash); // 授權完回到原本的頁面
  location.assign(`${AUTH}/authorize?` + new URLSearchParams({
    client_id: clientId, response_type: 'code', redirect_uri: redirectUri(), scope: SCOPES.join(' '), state,
    code_challenge_method: 'S256', code_challenge: challenge,
  }));
}

// 從 Spotify 跳回來時，取出網址上的 code，並馬上把網址清乾淨
export function takeRedirect() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return null;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(PKCE)); } catch { /* 沒有就當作驗證失敗 */ }
  localStorage.removeItem(PKCE);
  history.replaceState(null, '', redirectUri());
  if (q.has('error')) return { error: '你取消了 Spotify 授權，還沒有連接。' };
  if (!saved || saved.state !== q.get('state') || Date.now() - saved.at > 600_000) return { error: 'Spotify 登入驗證不符，請再按一次連接。' };
  return { code: q.get('code'), verifier: saved.verifier };
}

const fail = (message, extra) => Object.assign(new Error(message), extra);

async function token(body) {
  let r;
  try { r = await fetch(`${AUTH}/api/token`, { method: 'POST', body: new URLSearchParams(body), signal: AbortSignal.timeout(20_000) }); } catch { throw fail('連不上 Spotify。', { offline: true }); }
  if (r.ok) return r.json();
  const relogin = r.status === 400 || r.status === 401;
  throw fail(relogin ? 'Spotify 登入失效，請重新連接。' : `Spotify 暫時無法回應（${r.status}）。`, { relogin });
}
export const exchangeCode = (clientId, { code, verifier }) =>
  token({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(), client_id: clientId, code_verifier: verifier });

// ---- 把 Spotify 的資料整理成網頁要用的欄位 ----
const image = (images) => (images || []).filter((i) => !i.width || i.width >= 300).at(-1)?.url || images?.[0]?.url || '';
export const toShow = (s, addedAt) => ({ id: s.id, name: s.name, publisher: s.publisher || '', image: image(s.images), total: s.total_episodes, addedAt });
export const toEpisode = (e, show) => ({
  episodeId: e.id, title: e.name, show: e.show?.name || show?.name || '', showId: e.show?.id || show?.id || '',
  url: `https://open.spotify.com/episode/${e.id}`, image: image(e.images) || image(e.show?.images) || show?.image || '',
  durationMs: e.duration_ms || 0, date: e.release_date || '',
  ...(e.resume_point && { resumeMs: e.resume_point.resume_position_ms || 0, played: !!e.resume_point.fully_played }),
});

export class Spotify {
  #access = null;
  #refreshing = null;
  // onToken：Spotify 可能換發新的 refresh token，要馬上存起來
  constructor({ clientId, refreshToken, scope, onToken }) { Object.assign(this, { clientId, refreshToken, scope, onToken }); }
  get connected() { return !!this.refreshToken; }
  get ready() { return this.connected && hasAllScopes(this.scope); }

  async keep(t) {
    this.#access = { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 };
    const changed = (t.refresh_token && t.refresh_token !== this.refreshToken) || (t.scope && t.scope !== this.scope);
    if (t.refresh_token) this.refreshToken = t.refresh_token;
    if (t.scope) this.scope = t.scope;
    if (changed) await this.onToken?.({ refreshToken: this.refreshToken, scope: this.scope });
  }
  // 同時有好幾個請求時，只換發一次 token
  async #token() {
    if (this.#access && Date.now() < this.#access.until) return this.#access.token;
    this.#refreshing ??= token({ grant_type: 'refresh_token', refresh_token: this.refreshToken, client_id: this.clientId })
      .then((t) => this.keep(t))
      .catch(async (e) => { if (e.relogin) { this.refreshToken = null; await this.onToken?.({ refreshToken: null, scope: '' }); } throw e; })
      .finally(() => { this.#refreshing = null; });
    await this.#refreshing;
    return this.#access.token;
  }

  // Spotify 要求暫停時，記下可以再試的時間。重新整理網頁也不會偷跑
  #cooldown(group) { try { return JSON.parse(localStorage.getItem(COOLDOWN) || '{}')[group] || 0; } catch { return 0; } }
  #setCooldown(group, until) {
    let all = {};
    try { all = JSON.parse(localStorage.getItem(COOLDOWN) || '{}'); } catch { /* 壞掉就重來 */ }
    localStorage.setItem(COOLDOWN, JSON.stringify({ ...all, [group]: until }));
  }

  async #call(path, { method = 'GET', body, group = 'library' } = {}) {
    if (!this.connected) throw fail('還沒連接 Spotify。', { relogin: true });
    for (let attempt = 1; ; attempt++) {
      const until = this.#cooldown(group);
      if (until > Date.now()) throw this.#limited(until);
      const access = await this.#token();
      let r;
      try {
        r = await fetch(API + path, {
          method, cache: 'no-store', signal: AbortSignal.timeout(20_000),
          headers: { Authorization: `Bearer ${access}`, ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }),
        });
      } catch { throw fail('連不上 Spotify。', { offline: true }); }
      if (r.ok) return r.status === 204 ? null : r.json().catch(() => null);
      const detail = (await r.json().catch(() => null))?.error || {};
      if (r.status === 401 && attempt === 1) { this.#access = null; continue; }
      if (r.status === 429) {
        const quota = detail.reason === 'QUOTA_EXCEEDED';
        const wait = Number(r.headers.get('retry-after')) || (quota ? 1800 : 5);
        // 短暫限流：等一下再試。額度用完：照官方規定停下來，不自動重試
        if (!quota && wait <= 5 && attempt <= 3) { await new Promise((ok) => setTimeout(ok, wait * 1000)); continue; }
        this.#setCooldown(group, Date.now() + wait * 1000);
        throw this.#limited(Date.now() + wait * 1000);
      }
      if (r.status === 403 && /scope/i.test(detail.message || '')) throw fail('需要重新連接 Spotify，才有這項權限。', { scope: true });
      if (r.status === 403 && detail.reason === 'PREMIUM_REQUIRED') throw fail('這個功能需要 Spotify Premium。', { premium: true });
      if (r.status === 403) throw fail('Spotify 拒絕了這個動作。請確認登入的是建立 app 的那個帳號。', { status: 403 });
      if (r.status === 404) throw fail('Spotify 找不到這個項目。', { status: 404, noDevice: group === 'player' });
      throw fail(r.status === 401 ? 'Spotify 登入過期，請重新連接。' : `Spotify 暫時無法回應（${r.status}）。`, { status: r.status, relogin: r.status === 401 });
    }
  }
  #limited(until) {
    const m = Math.ceil((until - Date.now()) / 60_000);
    return fail(`Spotify 要求先暫停，${m > 1 ? `約 ${m} 分鐘` : '一分鐘內'}後再試。筆記功能不受影響。`, { limited: true, until });
  }

  // ---- 節目與集數 ----
  async followedShows() {
    const shows = [];
    for (let offset = 0; offset < 1000; offset += 50) {
      const page = await this.#call(`/me/shows?limit=50&offset=${offset}`);
      shows.push(...(page?.items || []).filter((i) => i?.show).map((i) => toShow(i.show, Date.parse(i.added_at) || 0)));
      if (!page?.next) break;
    }
    return shows;
  }
  async episodes(show, offset = 0) {
    const page = await this.#call(`/shows/${show.id}/episodes?limit=50&offset=${offset}`);
    return { items: (page?.items || []).filter(Boolean).map((e) => toEpisode(e, show)), total: page?.total || 0, next: page?.next ? offset + 50 : null };
  }
  async show(id) { return toShow(await this.#call(`/shows/${id}`), 0); }
  async episode(id) { return toEpisode(await this.#call(`/episodes/${id}`)); }

  // ---- 播放 ----
  // 沒在播、或播的是音樂時回傳 null
  async playback() {
    const sent = Date.now();
    const d = await this.#call('/me/player?additional_types=episode', { group: 'player' });
    if (d?.item?.type !== 'episode') return null;
    const v = d.device || {};
    return {
      ...toEpisode(d.item), progressMs: d.progress_ms || 0, playing: !!d.is_playing, at: (sent + Date.now()) / 2,
      device: { id: v.id || '', name: v.name || '', volume: v.supports_volume === false ? null : v.volume_percent ?? null },
    };
  }
  async play(episodeId, positionMs = 0) {
    const body = { uris: [`spotify:episode:${episodeId}`], position_ms: Math.max(0, Math.round(positionMs)) };
    try { await this.#call('/me/player/play', { method: 'PUT', body, group: 'player' }); } catch (e) {
      if (!e.noDevice) throw e;
      // 沒有正在使用的裝置：找一台開著 Spotify 的
      const { devices = [] } = (await this.#call('/me/player/devices', { group: 'player' })) || {};
      const device = devices.find((x) => x.id && !x.is_restricted);
      if (!device) throw fail('找不到開著的 Spotify。先打開 Spotify 再播放。', { noDevice: true });
      await this.#call(`/me/player/play?device_id=${encodeURIComponent(device.id)}`, { method: 'PUT', body, group: 'player' });
    }
  }
  resume() { return this.#call('/me/player/play', { method: 'PUT', group: 'player' }); }
  pause() { return this.#call('/me/player/pause', { method: 'PUT', group: 'player' }); }
  volume(percent) { return this.#call(`/me/player/volume?volume_percent=${Math.round(percent)}`, { method: 'PUT', group: 'player' }); }
  async devices() { return ((await this.#call('/me/player/devices', { group: 'player' }))?.devices || []).filter((d) => d.id && !d.is_restricted).map((d) => ({ id: d.id, name: d.name, active: d.is_active })); }
  transfer(id) { return this.#call('/me/player', { method: 'PUT', body: { device_ids: [id], play: true }, group: 'player' }); }
  seek(ms) { return this.#call(`/me/player/seek?position_ms=${Math.max(0, Math.round(ms))}`, { method: 'PUT', group: 'player' }); }
}

export function episodeIdFrom(text) {
  return /(?:open\.spotify\.com\/(?:intl-[\w-]+\/)?episode\/|spotify:episode:)([A-Za-z0-9]{22})/.exec(text)?.[1] || null;
}

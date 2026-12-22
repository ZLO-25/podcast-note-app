// Spotify 登入（Authorization Code + PKCE，不需要 Client Secret）與播放進度
const AUTH = 'https://accounts.spotify.com';
const SCOPE = 'user-read-currently-playing user-read-playback-state user-read-playback-position';

const b64url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));

// 要和 Spotify Dashboard 登記的 Redirect URI 一字不差
export const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');

export async function login(clientId) {
  const verifier = random(64);
  const state = random(16);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  sessionStorage.setItem('pn.pkce', JSON.stringify({ verifier, state }));
  location.assign(`${AUTH}/authorize?` + new URLSearchParams({
    client_id: clientId, response_type: 'code', redirect_uri: redirectUri(), scope: SCOPE, state,
    code_challenge_method: 'S256', code_challenge: challenge,
  }));
}

// 從 Spotify 跳回來時，取出網址上的 code，並馬上把網址清乾淨
export function takeRedirect() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return null;
  const saved = JSON.parse(sessionStorage.getItem('pn.pkce') || 'null');
  sessionStorage.removeItem('pn.pkce');
  history.replaceState(null, '', redirectUri());
  if (q.has('error')) return { error: '你取消了 Spotify 授權。' };
  if (!saved || saved.state !== q.get('state')) return { error: 'Spotify 登入驗證不符，請重新連接。' };
  return { code: q.get('code'), verifier: saved.verifier };
}

async function token(body) {
  const r = await fetch(`${AUTH}/api/token`, { method: 'POST', body: new URLSearchParams(body) });
  if (!r.ok) throw Object.assign(new Error('Spotify 登入失效，請重新連接。'), { relogin: r.status === 400 || r.status === 401 });
  return r.json();
}
export const exchangeCode = (clientId, { code, verifier }) =>
  token({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(), client_id: clientId, code_verifier: verifier });
export const refresh = (clientId, refreshToken) =>
  token({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId });

// 回傳目前播放的集數；沒在播或播的是音樂時回傳 null
export async function nowPlaying(accessToken) {
  const r = await fetch('https://api.spotify.com/v1/me/player/currently-playing?additional_types=episode', {
    headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store',
  });
  if (r.status === 204) return null;
  if (r.status === 401) throw Object.assign(new Error('Spotify 登入過期。'), { expired: true });
  if (r.status === 403) throw new Error('Spotify 拒絕存取。請確認帳號是 Premium，而且是建立 app 的那個帳號。');
  if (r.status === 429) throw new Error('抓得太頻繁，Spotify 要求等一下。可以先手動輸入時間。');
  if (!r.ok) throw new Error(`Spotify 暫時無法回應（${r.status}）。可以先手動輸入時間。`);
  const d = await r.json();
  if (d.item?.type !== 'episode') return null;
  return {
    episodeId: d.item.id, show: d.item.show?.name || '', title: d.item.name,
    url: `https://open.spotify.com/episode/${d.item.id}`, progressMs: d.progress_ms,
  };
}

export function mmss(ms) {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

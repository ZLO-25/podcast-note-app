import test from 'node:test';
import assert from 'node:assert/strict';
import { Spotify, SCOPES, hasAllScopes, episodeIdFrom, toEpisode } from '../src/spotify.js';
import { estimateRate } from '../src/player.js';

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
// 假的 Spotify：answers 依序回應 API 呼叫
function mock(answers) {
  const calls = []; let tokens = 0;
  globalThis.fetch = async (url, init = {}) => {
    if (url.includes('/api/token')) { tokens++; await new Promise((r) => setTimeout(r, 5)); return Response.json({ access_token: 'AT' + tokens, expires_in: 3600, scope: SCOPES.join(' ') }); }
    calls.push([init.method || 'GET', url.replace('https://api.spotify.com/v1', ''), init.body]);
    const [status, body, headers] = answers.shift() || [200, {}];
    return new Response(status === 204 ? null : JSON.stringify(body ?? {}), { status, headers });
  };
  store.clear();
  return { calls, tokens: () => tokens, sp: new Spotify({ clientId: 'c', refreshToken: 'r', scope: SCOPES.join(' ') }) };
}
const show = (id) => ({ added_at: '2026-01-01T00:00:00Z', show: { id, name: 'n' + id, images: [{ url: 'big', width: 640 }, { url: 'mid', width: 300 }, { url: 'small', width: 64 }], total_episodes: 3 } });

test('關注的節目會一頁一頁讀完，選大小剛好的封面', async () => {
  const { sp, calls } = mock([[200, { items: [show('1'), null], next: 'x' }], [200, { items: [show('2')], next: null }]]);
  const s = await sp.followedShows();
  assert.deepEqual(s.map((x) => x.id), ['1', '2']); assert.equal(s[0].image, 'mid'); assert.equal(calls.length, 2);
});
test('同時多個請求只換發一次 token', async () => {
  const { sp, tokens } = mock([]); await Promise.all([sp.show('a').catch(() => {}), sp.show('b').catch(() => {}), sp.playback()]); assert.equal(tokens(), 1);
});
test('額度用完：不自動重試，時間到之前不再送請求', async () => {
  const { sp, calls } = mock([[429, { error: { reason: 'QUOTA_EXCEEDED' } }, { 'retry-after': '600' }]]);
  await assert.rejects(sp.followedShows(), (e) => e.limited && /10 分鐘/.test(e.message));
  await assert.rejects(sp.followedShows(), (e) => e.limited); assert.equal(calls.length, 1);
  await sp.playback(); assert.equal(calls.length, 2); // 播放是另一組，不受影響
});
test('短暫限流：等一下自動重試', async () => {
  const { sp, calls } = mock([[429, {}, { 'retry-after': '1' }], [200, { items: [show('1')] }]]);
  assert.equal((await sp.followedShows()).length, 1); assert.equal(calls.length, 2);
});
test('401 換新 token 再試一次', async () => {
  const { sp, tokens } = mock([[401, {}], [200, { items: [] }]]); await sp.followedShows(); assert.equal(tokens(), 2);
});
test('權限不足時說明要重新連接', async () => {
  const { sp } = mock([[403, { error: { message: 'Insufficient client scope' } }]]); await assert.rejects(sp.followedShows(), (e) => e.scope);
});
test('沒有使用中的裝置：改用另一台開著的 Spotify；都沒有就說清楚', async () => {
  let m = mock([[404, { error: { reason: 'NO_ACTIVE_DEVICE' } }], [200, { devices: [{ id: 'd1' }] }], [204]]);
  await m.sp.play('e', 5000.4); assert.match(m.calls[2][1], /device_id=d1/); assert.equal(JSON.parse(m.calls[2][2]).position_ms, 5000);
  m = mock([[404, {}], [200, { devices: [] }]]); await assert.rejects(m.sp.play('e'), (e) => e.noDevice);
});
test('播音樂或沒在播，回傳 null', async () => {
  const { sp } = mock([[204], [200, { item: { type: 'track' } }]]); assert.equal(await sp.playback(), null); assert.equal(await sp.playback(), null);
});
test('推算播放倍速；拖進度、暫停、換集時不亂猜', () => {
  const at = (episodeId, progressMs, t, playing = true) => ({ episodeId, progressMs, at: t, playing });
  assert.equal(estimateRate(at('a', 0, 0), at('a', 45_100, 30_000)), 1.5);
  assert.equal(estimateRate(at('a', 0, 0), at('a', 30_200, 30_000)), 1);
  assert.equal(estimateRate(at('a', 0, 0), at('a', 600_000, 30_000)), null);
  assert.equal(estimateRate(at('a', 0, 0), at('b', 45_000, 30_000)), null);
  assert.equal(estimateRate(at('a', 0, 0, false), at('a', 0, 30_000)), null);
});
test('讀懂集數連結，舊授權會要求重新連接', () => {
  const id = '4rOoJ6Egrf8K2IrywzwOMk';
  assert.equal(episodeIdFrom(`https://open.spotify.com/episode/${id}?si=x`), id);
  assert.equal(episodeIdFrom(`https://open.spotify.com/intl-zh/episode/${id}`), id);
  assert.equal(episodeIdFrom('隨便一個標題'), null);
  assert.ok(!hasAllScopes('user-read-playback-state')); assert.ok(!hasAllScopes(undefined));
  assert.equal(toEpisode({ id, name: 't', images: [] }, { name: 's', image: 'cover' }).image, 'cover');
});

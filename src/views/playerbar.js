// 底部播放列：進度、筆記位置、播放控制、音量、記一筆。
import { h, icon, cover, run, toast, oops, dialog, starButton } from '../ui.js';
import { app, events, notesOf, isStarred, setStar } from '../store.js';
import { clock } from '../notes.js';
import { cannotPlay, playFrom } from './row.js';

export function playerBar(bar, write) {
  const p = () => app.player;
  const now = () => p()?.now;
  const act = (fn) => run(async () => { const e = now(); try { await fn(); } catch (err) { cannotPlay(err, e, p().position()); } });
  const skip = (d) => act(() => p().go(now(), Math.max(0, p().position() + d)));
  const art = h('span', {});
  const name = h('strong', { class: 'clamp one' });
  const sub = h('span', { class: 'meta clamp one' });
  const open = h('a', { class: 'entry' }, art, h('span', { class: 'grow' }, name, sub));
  const toggle = h('button', { class: 'round', onclick: act(() => p().toggle()) });
  const pos = h('span', { class: 'now' });
  const end = h('span', { class: 'end' });
  const speed = h('span', { class: 'end' });
  const ticks = h('div', { class: 'ticks' });
  const head = h('div', { class: 'playhead' });
  const track = h('div', { class: 'track', 'aria-hidden': 'true', onclick: (e) => {
    const r = track.getBoundingClientRect();
    if (now()?.durationMs) playFrom(now(), Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * now().durationMs);
  } }, ticks, head);
  // 音量改的是 Spotify 正在播放的那台裝置
  const slider = () => {
    const input = h('input', { type: 'range', min: '0', max: '100', step: '1', 'aria-label': 'Spotify 音量', oninput: () => { out.textContent = `${input.value}%`; }, onchange: () => p().setVolume(Number(input.value)).catch(oops) });
    const out = h('span', { class: 'end' });
    const set = () => { const v = now()?.device?.volume; if (v == null) return false; if (!input.matches(':active')) { input.value = v; out.textContent = `${v}%`; } return true; };
    return { el: h('span', { class: 'volume' }, input, out), set };
  };
  const inline = slider();
  const sound = h('button', { class: 'quiet icon-only', 'aria-label': '音量與播放裝置', onclick: run(devices) }, icon('sound'));
  async function devices() {
    const v = slider();
    const can = v.set();
    const list = await app.spotify.devices();
    const d = dialog('音量與播放裝置',
      can ? h('label', {}, `${now().device.name || '目前裝置'}的音量`, v.el) : h('p', {}, '這台裝置不能從網頁調音量，請直接按裝置上的音量鍵。'),
      h('p', { class: 'hint' }, '這裡調的是 Spotify 的音量。還是太小聲，再調電腦或手機本身的音量。'),
      list.length > 1 && h('h3', {}, '換一台播放'),
      list.length > 1 && h('div', { class: 'stack' }, list.map((x) => h('button', { disabled: x.active, onclick: run(async () => { await app.spotify.transfer(x.id); d.close(); toast(`改在 ${x.name} 播放`); setTimeout(() => p().refresh(), 1500); }) }, x.active ? `${x.name}（播放中）` : x.name))),
      h('div', { class: 'row end' }, h('button', { class: 'quiet', onclick: () => d.close() }, '關閉')));
  }
  const star = starButton(() => !!now() && isStarred(now().episodeId), (on) => setStar(now(), on).then(draw));
  const pen = h('button', { class: 'primary', onclick: () => write(now()) }, icon('pen'), '記一筆');
  bar.replaceChildren(open, h('div', { class: 'mid' }, h('div', { class: 'controls' },
    h('button', { class: 'quiet', 'aria-label': '倒退 15 秒', onclick: skip(-15_000) }, '−15'), toggle, h('button', { class: 'quiet', 'aria-label': '快轉 30 秒', onclick: skip(30_000) }, '+30')),
  h('div', { class: 'line' }, pos, track, end, speed)), h('div', { class: 'tail' }, star, sound, inline.el, pen));

  let seen = '';
  function draw() {
    const e = now();
    bar.hidden = !e;
    if (!e) return;
    const at = p().position();
    pos.textContent = clock(at);
    if (e.durationMs) head.style.left = `${(at / e.durationMs) * 100}%`;
    inline.el.hidden = !inline.set();
    star.draw();
    const notes = notesOf(e.episodeId);
    const state = [e.episodeId, e.playing, p().rate, e.title, notes.map((n) => n.ms)].join();
    if (state === seen) return;
    seen = state;
    open.href = `#/ep/${e.episodeId}`;
    art.replaceChildren(cover(e.image, 'small', e.title));
    name.textContent = name.title = e.title;
    sub.textContent = e.show;
    end.textContent = clock(e.durationMs);
    speed.textContent = p().rate !== 1 ? `${p().rate} 倍速` : '';
    toggle.replaceChildren(icon(e.playing ? 'pause' : 'play'));
    toggle.setAttribute('aria-label', e.playing ? '暫停' : '繼續播放');
    ticks.replaceChildren(...notes.filter((n) => n.ms != null && e.durationMs).map((n) => { const t = h('span', { class: 'tick' }); t.style.left = `${Math.min(100, (n.ms / e.durationMs) * 100)}%`; return t; }));
  }
  events.addEventListener('player', draw);
  setInterval(() => { if (!document.hidden && app.player) draw(); }, 500);
  return draw;
}

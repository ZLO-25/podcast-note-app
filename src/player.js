// 播放時鐘：每隔一段時間問一次 Spotify，中間自己推算，畫面上的秒數才會順、又不浪費額度。
const PLAYING = 30_000;
const IDLE = 60_000;

// Spotify 的 API 不會告訴我們播放倍速。用前後兩次的進度推算：30 秒前進 45 秒就是 1.5 倍。
// 不像任何一種倍速（例如使用者拖了進度）就回傳 null
export function estimateRate(a, b) {
  if (!a || !b || a.episodeId !== b.episodeId || !a.playing || !b.playing || b.at - a.at < 8_000) return null;
  const r = (b.progressMs - a.progressMs) / (b.at - a.at);
  const nice = Math.round(r * 10) / 10;
  return nice >= 0.5 && nice <= 3.5 && Math.abs(r - nice) < 0.03 ? nice : null;
}

export class Player extends EventTarget {
  now = null; // 目前播放的集數，null = 沒在播 podcast
  rate = 1;
  error = null;
  #timer; #job = null; #base = null;
  constructor(spotify) { super(); this.spotify = spotify; }

  position(t = Date.now()) {
    if (!this.now) return null;
    const p = this.now.progressMs + (this.now.playing ? (t - this.now.at) * this.rate : 0);
    return Math.max(0, this.now.durationMs ? Math.min(p, this.now.durationMs) : p);
  }
  is(episodeId) { return this.now?.episodeId === episodeId; }

  refresh() {
    clearTimeout(this.#timer);
    return (this.#job ??= this.spotify.playback().then((next) => {
      if (next?.episodeId !== this.#base?.episodeId) this.rate = 1;
      const rate = estimateRate(this.#base, next);
      if (rate) this.rate = rate;
      this.#base = next;
      this.now = next;
      this.error = null;
    }).catch((e) => { this.error = e; if (!e.offline) this.now = null; }).finally(() => {
      this.#job = null;
      this.dispatchEvent(new Event('change'));
      this.#plan();
    }));
  }
  #plan() {
    clearTimeout(this.#timer);
    if (document.hidden || !this.spotify.connected || this.error?.relogin) return;
    const wait = this.error?.until ? this.error.until - Date.now() + 1000 : this.now?.playing ? PLAYING : IDLE;
    this.#timer = setTimeout(() => this.refresh(), Math.min(wait, 2 ** 31 - 1));
  }
  // 切回網頁時馬上對時；切走就停
  wake() { if (document.hidden) clearTimeout(this.#timer); else if (this.spotify.connected) this.refresh(); }

  // 按下去畫面先反應，再向 Spotify 確認
  async #act(change, call) {
    const before = this.now;
    if (before) { this.now = { ...before, progressMs: this.position(), at: Date.now(), ...change }; this.#base = null; this.dispatchEvent(new Event('change')); }
    try { await call(); } catch (e) { this.now = before; this.dispatchEvent(new Event('change')); throw e; }
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.refresh(), 1500);
  }
  toggle() { return this.now?.playing ? this.#act({ playing: false }, () => this.spotify.pause()) : this.#act({ playing: true }, () => this.spotify.resume()); }
  // 調音量不需要暫停對時
  async setVolume(percent) {
    const before = this.now;
    this.now = { ...before, device: { ...before.device, volume: percent } };
    this.dispatchEvent(new Event('change'));
    try { await this.spotify.volume(percent); } catch (e) { this.now = before; this.dispatchEvent(new Event('change')); throw e; }
  }
  async go(episode, ms) {
    if (this.is(episode.episodeId)) {
      const wasPaused = !this.now.playing;
      return this.#act({ progressMs: ms, playing: true }, async () => { await this.spotify.seek(ms); if (wasPaused) await this.spotify.resume(); });
    }
    await this.spotify.play(episode.episodeId, ms);
    this.now = { ...episode, progressMs: ms, playing: true, at: Date.now(), device: this.now?.device };
    this.#base = null;
    this.rate = 1;
    this.dispatchEvent(new Event('change'));
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.refresh(), 2500);
  }
}

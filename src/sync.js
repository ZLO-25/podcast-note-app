// 同步引擎：先存這台裝置，再送到 GitHub。
// 原則：筆記一寫下就安全；網路、衝突、重開網頁都不會掉資料。
import { merge, normalize, sameNotes, sameDoc } from './notes.js';

const BACKOFF = [3_000, 10_000, 30_000, 120_000, 300_000];
const QUIET = 5_000; // 停止編輯 5 秒後才送，避免每打一個字就一個 commit

export class Sync extends EventTarget {
  docs = new Map(); // episodeId → { doc, sha, dirty, rev }
  summaries = new Map(); // episodeId → { md, sha }
  status = { state: 'idle', error: null, at: 0 };
  #timer; #tries = 0; #running = null; #writes = new Map(); #stopped = false;

  constructor({ gh, vault, db, branch, locks = globalThis.navigator?.locks, channel }) {
    super();
    Object.assign(this, { gh, vault, db, branch, locks, channel });
    if (channel) channel.onmessage = ({ data }) => this.#reload(data);
  }
  get pending() { return [...this.docs.values()].filter((r) => r.dirty).length; }
  #emit(name, detail) { this.dispatchEvent(Object.assign(new Event(name), { detail })); }
  #set(state, error = null) {
    this.status = { state, error, at: state === 'idle' ? Date.now() : this.status.at };
    this.#emit('status');
  }

  // ---- 這台裝置 ----
  async load() {
    let bad = 0;
    await Promise.all((await this.db.all('files')).map(async (f) => {
      try { this.#take(f, await this.vault.open(f.blob)); } catch { bad++; }
    }));
    this.#emit('change');
    return bad;
  }
  #take(f, data) {
    const [folder, name] = f.path.split('/');
    const id = name.slice(0, -4);
    if (folder === 'summaries') this.summaries.set(id, { md: data.md || '', sha: f.sha });
    else this.docs.set(id, { doc: normalize(data), sha: f.sha, dirty: !!f.dirty, rev: 0 });
  }
  // 同一集的寫入排隊；寫之前先和資料庫裡的合併，兩個分頁同時開也不會互相蓋掉
  #persist(id) {
    const job = (this.#writes.get(id) || Promise.resolve()).catch(() => {}).then(() => this.#exclusive(`pn-doc-${id}`, async () => {
      const r = this.docs.get(id);
      if (!r) return;
      const path = `notes/${id}.enc`;
      const old = await this.db.get('files', path);
      if (old) {
        const before = await this.vault.open(old.blob).catch(() => null);
        if (before) {
          const merged = merge(before, r.doc);
          if (old.dirty && !sameDoc(merged, r.doc)) { r.dirty = true; r.rev++; } // 另一個分頁有還沒送出的筆記
          r.doc = merged;
        }
      }
      await this.db.put('files', path, { path, sha: r.sha, dirty: r.dirty, blob: await this.vault.seal(r.doc) });
      this.channel?.postMessage(path);
    }));
    this.#writes.set(id, job);
    return job;
  }
  #exclusive(name, fn) { return this.locks ? this.locks.request(name, fn) : fn(); }
  async #reload(path) {
    const f = await this.db.get('files', path).catch(() => null);
    if (!f || this.#stopped) return;
    try {
      const data = await this.vault.open(f.blob);
      const id = path.split('/')[1].slice(0, -4);
      const mine = this.docs.get(id);
      if (path.startsWith('notes/') && mine) { mine.doc = merge(mine.doc, data); mine.sha = f.sha; mine.dirty = f.dirty || !sameDoc(mine.doc, data); mine.rev++; } else this.#take(f, data);
      this.#emit('change', { id });
    } catch { /* 另一個分頁用了不同密語，忽略 */ }
  }

  // 修改一集筆記。回傳的 Promise 完成 = 已安全存在這台裝置
  edit(meta, change) {
    const id = meta.episodeId;
    if (!/^[\w-]+$/.test(id)) throw new Error('集數代號不正確。');
    let r = this.docs.get(id);
    if (!r) this.docs.set(id, (r = { doc: normalize({ ...meta, notes: [] }), sha: null, dirty: false, rev: 0 }));
    const next = { ...r.doc, notes: r.doc.notes.map((n) => ({ ...n })), deleted: { ...r.doc.deleted } };
    change(next);
    // 只按星號不算改筆記，免得「最近的筆記」「總結最新一集」跟著跑掉
    r.doc = normalize({ ...next, updatedAt: sameNotes(r.doc, next) ? r.doc.updatedAt : Date.now() });
    r.dirty = true;
    r.rev++;
    this.#emit('change', { id });
    this.#emit('status');
    const saved = this.#persist(id);
    this.schedule(QUIET);
    return saved;
  }

  // ---- GitHub ----
  schedule(ms) {
    if (this.#stopped) return;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.run(), ms);
    this.#timer.unref?.(); // 測試用的 Node 才有：不要讓計時器卡住程式結束
  }
  run() {
    if (this.#stopped) return Promise.resolve();
    clearTimeout(this.#timer);
    return (this.#running ??= this.#once().finally(() => { this.#running = null; }));
  }
  async #once() {
    this.#set('busy');
    try {
      await this.#exclusive('pn-sync', async () => { await this.#pull(); await this.#push(); });
      this.#tries = 0;
      this.#set('idle');
      if (this.pending) this.schedule(QUIET);
    } catch (e) {
      this.#set(e.auth ? 'blocked' : e.offline ? 'offline' : 'retry', e.message);
      if (!e.auth) this.schedule(BACKOFF[Math.min(this.#tries++, BACKOFF.length - 1)]);
    }
  }
  async #pull() {
    this.branch ||= (await this.gh.info()).default_branch;
    const { files, complete } = await this.gh.tree(this.branch);
    const local = (path) => { const [f, n] = path.split('/'); return (f === 'notes' ? this.docs : this.summaries).get(n.slice(0, -4)); };
    const queue = [...files].filter(([path, sha]) => local(path)?.sha !== sha).map(([path]) => path);
    const bad = [];
    const worker = async () => {
      for (let path; (path = queue.shift());) {
        const f = await this.gh.read(path);
        if (!f) continue;
        try { await this.#absorb(path, f); } catch (e) { if (/密語錯誤/.test(e.message)) bad.push(path); else throw e; }
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
    this.unreadable = bad.length;
    // 在別的地方刪掉的檔案。還有沒送出的修改就留著
    if (complete) for (const [id, r] of this.docs) {
      if (r.sha && !r.dirty && !files.has(`notes/${id}.enc`)) { this.docs.delete(id); await this.db.del('files', `notes/${id}.enc`); this.#emit('change', { id }); }
    }
  }
  async #absorb(path, { sha, blob }) {
    const data = await this.vault.open(blob);
    const [folder, name] = path.split('/');
    const id = name.slice(0, -4);
    if (folder === 'summaries') {
      this.summaries.set(id, { md: data.md || '', sha });
      await this.db.put('files', path, { path, sha, blob: await this.vault.seal(data) });
    } else {
      const mine = this.docs.get(id);
      if (mine) { mine.doc = merge(mine.doc, data); mine.sha = sha; mine.dirty = !sameDoc(mine.doc, data); mine.rev++; } else this.docs.set(id, { doc: normalize(data), sha, dirty: false, rev: 0 });
      await this.#persist(id);
    }
    this.#emit('change', { id });
  }
  async #push() {
    for (const [id, r] of this.docs) {
      if (!r.dirty) continue;
      if (!r.sha && !r.doc.notes.length && !r.doc.star?.on) { this.docs.delete(id); await this.db.del('files', `notes/${id}.enc`); continue; } // 寫了又刪光，不用送
      const path = `notes/${id}.enc`;
      for (let attempt = 1; ; attempt++) {
        const rev = r.rev;
        try {
          r.sha = await this.gh.write(path, await this.vault.seal(r.doc), r.sha);
          r.dirty = r.rev !== rev; // 送出途中又改了，下一輪再送
          break;
        } catch (e) {
          if (![409, 422].includes(e.status) || attempt === 4) throw e;
          const now = await this.gh.read(path); // 別台裝置先存了：拿最新的合併再送
          if (now) await this.#absorb(path, now); else r.sha = null;
        }
      }
      await this.#persist(id);
    }
  }
  stop() { this.#stopped = true; clearTimeout(this.#timer); this.channel?.close(); }
}

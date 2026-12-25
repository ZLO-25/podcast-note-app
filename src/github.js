// 透過 GitHub API 讀寫私有 repo。進出這裡的筆記都已經是密文。
const TEXT = {
  401: 'GitHub token 無效或過期，請到設定更新。',
  403: 'GitHub 拒絕存取。token 的 Contents 要設成 Read and write。',
  404: '找不到這個 repo。請確認名稱，以及 token 有選到它。',
};
export function github(repo, token) {
  async function call(path, init = {}) {
    let r;
    try {
      r = await fetch(`https://api.github.com/repos/${repo}${path}`, {
        ...init, cache: 'no-store', signal: AbortSignal.timeout(25_000),
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
      });
    } catch { throw Object.assign(new Error('連不上 GitHub。'), { offline: true }); }
    if (r.ok) return r.json();
    const limited = r.status === 429 || (r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0');
    throw Object.assign(new Error(limited ? 'GitHub 要求先等一下，稍後會自動再試。' : TEXT[r.status] || `GitHub 暫時無法回應（${r.status}）。`), {
      status: r.status, auth: !limited && [401, 403, 404].includes(r.status),
    });
  }
  return {
    info: () => call(''),
    // 一次拿到所有檔案的路徑和版本，只下載有變的
    async tree(branch) {
      const t = await call(`/git/trees/${encodeURIComponent(branch)}?recursive=1`);
      const files = new Map(t.tree.filter((f) => f.type === 'blob' && /^(notes|summaries)\/[^/]+\.enc$/.test(f.path)).map((f) => [f.path, f.sha]));
      return { files, complete: !t.truncated };
    },
    async read(path) {
      try {
        const f = await call(`/contents/${path}`);
        return { sha: f.sha, blob: JSON.parse(atob(f.content.replace(/\s/g, ''))) };
      } catch (e) { if (e.status === 404) return null; throw e; }
    },
    async write(path, blob, sha) {
      const r = await call(`/contents/${path}`, {
        method: 'PUT', body: JSON.stringify({ message: 'update note', content: btoa(JSON.stringify(blob)), ...(sha && { sha }) }),
      });
      return r.content.sha;
    },
  };
}

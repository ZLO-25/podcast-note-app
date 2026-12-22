// 透過 GitHub Contents API 讀寫私有 repo。進出這裡的筆記都已經是密文
export function github(repo, token) {
  const call = async (path, init = {}) => {
    const r = await fetch(`https://api.github.com/repos/${repo}${path}`, {
      ...init, cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
    });
    if (r.ok) return r.json();
    const text = {
      401: 'GitHub token 無效或過期，請重新申請。',
      403: 'GitHub token 權限不足，Contents 要選 Read and write。',
      404: '找不到這個 repo 或檔案。請確認 token 有選到這個 repo。',
    }[r.status] || `GitHub 暫時無法回應（${r.status}）。`;
    throw Object.assign(new Error(text), { status: r.status });
  };
  const orNull = (p) => p.catch((e) => { if (e.status === 404) return null; throw e; });

  return {
    info: () => call(''),
    // 資料夾還不存在時當作空的
    list: async (folder) =>
      ((await orNull(call(`/contents/${folder}`))) || []).filter((f) => f.name.endsWith('.enc')).map((f) => f.name),
    // 檔案不存在時回傳 null
    read: async (path) => {
      const f = await orNull(call(`/contents/${path}`));
      return f && { blob: JSON.parse(atob(f.content.replace(/\s/g, ''))), sha: f.sha };
    },
    // 更新時要帶舊檔的 sha，GitHub 才知道你不是在蓋掉別人的新版本
    write: (path, blob, sha) =>
      call(`/contents/${path}`, {
        method: 'PUT',
        body: JSON.stringify({ message: 'update note', content: btoa(JSON.stringify(blob)), ...(sha && { sha }) }),
      }),
  };
}

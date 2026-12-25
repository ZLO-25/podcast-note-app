// 畫面小工具。所有文字都用 text node 放進畫面，筆記內容不會被當成程式執行。
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

const PATHS = {
  back: 'M15 5l-7 7 7 7', play: 'M8 5.5v13l10.5-6.5z', pause: 'M8 5.5v13M16 5.5v13', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
  search: 'M10.5 17a6.5 6.5 0 100-13 6.5 6.5 0 000 13zM15.5 15.5L20 20', plus: 'M12 5v14M5 12h14', out: 'M14 5h5v5M19 5l-8 8M10 6H5v13h13v-5',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', pen: 'M5 19l1-4L16 5l3 3L9 18zM14 7l3 3', star: 'M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z', check: 'M5 12.5l4.5 4.5L19 7.5', sound: 'M4 10v4h3.5L12 18V6L7.5 10zM15.5 9a4 4 0 010 6M18 6.5a8 8 0 010 11', refresh: 'M19 12a7 7 0 11-2-5M19 4v4h-4',
};
export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');
  if (name === 'play') svg.classList.add('solid');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', PATHS[name]);
  svg.append(p);
  return svg;
}
// 封面照 Spotify 規範：不裁切、不加濾鏡、上面不放東西
export function cover(url, size = '', name = '') {
  const box = h('span', { class: `cover ${size}`, 'aria-hidden': 'true' });
  if (/^https:\/\/([\w-]+\.)*(scdn\.co|spotifycdn\.com)\//.test(url || '')) {
    const load = () => box.replaceChildren(h('img', { src: url, alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => { e.target.remove(); addEventListener('online', load, { once: true }); } }));
    load();
  } else if (name) box.append(name.trim().slice(0, 1)); // 沒有封面時用標題的第一個字
  return box;
}
// 星號按鈕：按了馬上變，並說清楚代表什麼
export function starButton(get, set) {
  const b = h('button', { type: 'button', class: 'quiet icon-only star', onclick: run(async () => { const on = !get(); await set(on); if (on) toast('已加星號，首頁「要重聽」找得到'); }) }, icon('star'));
  b.draw = () => { const on = get(); b.setAttribute('aria-pressed', on); b.setAttribute('aria-label', '星號：喜愛、要重聽'); b.title = on ? '取消星號' : '加星號：喜愛、要重聽'; };
  b.draw();
  return b;
}
// 可以開關的篩選鈕
export function toggleButton(text, get, set, name) {
  const b = h('button', { type: 'button', class: 'toggle', 'aria-pressed': String(get()), onclick: () => { set(!get()); b.setAttribute('aria-pressed', get()); } }, name && icon(name), text);
  return b;
}
export const link = (url, ...c) => /^https:\/\/open\.spotify\.com\//.test(url || '') && h('a', { class: 'button quiet', href: url, target: '_blank', rel: 'noopener noreferrer' }, ...c);

// 底部提示。有「復原」時多留幾秒
let hide;
let shown = 0;
export function toast(text, { label, action, href, error } = {}) {
  const box = document.getElementById('toast');
  clearTimeout(hide);
  const close = () => { box.replaceChildren(); box.hidden = true; };
  shown++;
  box.className = error ? 'error' : '';
  box.hidden = false;
  box.replaceChildren(...[h('span', {}, text),
    href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer', onclick: close }, label) : label && h('button', { type: 'button', onclick: () => { close(); action(); } }, label)].filter(Boolean));
  hide = setTimeout(close, label && error ? 12_000 : label ? 7000 : error ? 6000 : 2600);
}
export const oops = (e) => { console.warn(e.message); toast(e.message, { error: true }); };

// 按鈕執行期間停用，出錯時說明原因
export const run = (fn) => async (event) => {
  event.preventDefault();
  const b = event.submitter || event.currentTarget;
  if (b.getAttribute('aria-busy') === 'true') return;
  b.setAttribute('aria-busy', 'true');
  const before = shown;
  try {
    await fn(event);
    const box = document.getElementById('toast');
    if (shown === before && box.className === 'error') box.hidden = true; // 這次成功了，舊的錯誤訊息就收起來
  } catch (e) { oops(e); } finally { b.removeAttribute('aria-busy'); }
};

export function dialog(title, ...body) {
  const d = h('dialog', { 'aria-label': title, onclose: () => d.remove(), onclick: (e) => { if (e.target === d) d.close(); } },
    h('div', { class: 'sheet' }, h('h2', {}, title), ...body));
  document.body.append(d);
  d.showModal();
  return d;
}

export function ago(t) {
  const m = Math.floor((Date.now() - t) / 60_000);
  if (m < 1) return '剛剛';
  if (m < 60) return `${m} 分鐘前`;
  if (m < 1440) return `${Math.floor(m / 60)} 小時前`;
  if (m < 10080) return `${Math.floor(m / 1440)} 天前`;
  return day(t);
}
export function day(t) {
  const d = new Date(t);
  if (!t || Number.isNaN(+d)) return '';
  return d.toLocaleDateString('zh-TW', { month: 'long', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}
export const minutes = (ms) => { const m = Math.max(1, Math.round(ms / 60_000)); return m < 60 ? `${m} 分鐘` : `${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ''}`; };

export function grow(area) { area.style.height = 'auto'; area.style.height = `${area.scrollHeight + 2}px`; }
export const touch = () => matchMedia('(pointer: coarse)').matches;

export async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); } catch {
    const area = h('textarea', { readOnly: true, rows: '6' }, text);
    dialog('手動複製', h('p', {}, '瀏覽器不讓我直接複製，請全選後複製。'), area);
    area.select();
  }
}
export function download(name, text) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/markdown' })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

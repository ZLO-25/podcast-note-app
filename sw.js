// 離線也打得開。整包檔案一起更新，不會新舊混用。
// VERSION 和 FILES 由 `node tools/stamp.mjs` 產生，不要手改。
const VERSION = 'pn-d6b671182d';
const FILES = ["./","icons/192.png","icons/512.png","icons/mask.png","manifest.webmanifest","src/crypto.js","src/db.js","src/github.js","src/main.js","src/notes.js","src/player.js","src/session.js","src/spotify.js","src/store.js","src/style.css","src/sync.js","src/ui.js","src/vault.js","src/views/gate.js","src/views/home.js","src/views/notes.js","src/views/playerbar.js","src/views/row.js","src/views/settings.js","src/views/show.js"];

addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))));
addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('pn-') && k !== VERSION) await caches.delete(k);
  await clients.claim();
})()));
addEventListener('message', (e) => { if (e.data === 'activate') skipWaiting(); });
addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Spotify 和 GitHub 的請求不經過這裡，也不會被存下來
  e.respondWith(caches.open(VERSION).then(async (c) => (await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true })) || fetch(e.request)));
});

# podcast-note-app（公開 repo）

從 Spotify 關注的節目選一集，邊聽邊記筆記的純前端網頁。沒有框架、沒有 build、不裝套件。

## 鐵律
- 這個 repo 任何人都看得到：不可放筆記、密語、token、Client ID。
- 筆記、設定、節目清單一定要先加密才能存進裝置或送出（`src/vault.js`）。
- `src/crypto.js` 和私有 repo 的 `scripts/crypto.js` 必須一模一樣，改了要兩邊一起改，否則舊筆記會打不開。
- 顯示文字一律走 `src/ui.js` 的 `h()`，不用 `innerHTML`。
- 不可放寬 `index.html` 的 Content-Security-Policy，除非使用者同意。
- 筆記檔要讓私有 repo 的 `scripts/decrypt.mjs` 讀得懂：`notes[].t`、`notes[].text`、`episodeId`、`updatedAt` 不可改名。
- Spotify 封面不裁切、不加效果、上面不放東西；名稱要能看到全文；保留「來自 Spotify」。

## 檔案
- `src/main.js` 解鎖、切換頁面、左側節目清單；`src/views/` 每一頁
- `src/views/row.js` 一集一列，右邊直接寫、自動儲存（沒有單集頁，也沒有儲存鈕）；`src/views/playerbar.js` 底部播放列與音量
- `src/store.js` 共用狀態與暫存；`src/sync.js` 同步；`src/notes.js` 合併與時間
- `src/spotify.js` API 與限流；`src/player.js` 播放時鐘；`src/db.js` IndexedDB
- 顏色有意義：螢光黃 = 記下的時間，紅 = 現在播到這裡，不拿來裝飾

## 改完一定要做
1. `node tools/stamp.mjs`（更新 `sw.js` 版本號，使用者才會收到新版）
2. `node --test`，說出實際結果

使用者想邊做邊學：用繁體中文，先講結論，說明改了哪個檔、為什麼。

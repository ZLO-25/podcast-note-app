# podcast-note-app（公開 repo）

邊聽 Spotify podcast 邊記筆記的純前端網頁。沒有框架、沒有 build、不裝套件。

- 這個 repo 任何人都看得到：不可放筆記、密語、token、Client ID。
- 筆記一定要先用 `lib/crypto.js` 加密才能送出或存進 localStorage。
- `lib/crypto.js` 和私有 repo 的 `scripts/crypto.js` 必須一模一樣，改了要兩邊一起改，否則舊筆記會打不開。
- 顯示筆記一律用 `textContent`，不用 `innerHTML`。
- 不可放寬 `index.html` 的 Content-Security-Policy，除非使用者同意。
- 使用者想邊做邊學：用繁體中文，先講結論，說明改了哪個檔、為什麼。

# Green Screen BASIC

[English](README.md)

在瀏覽器裡的曲面綠色磷光 CRT 上，跑一個 70 年代末風格的 BASIC。
螢幕上是真的 HTML 表單（打字、選取、焦點、游標都是瀏覽器原生的），
用 [html-in-canvas](https://github.com/WICG/html-in-canvas) 畫進 WebGPU 材質，
再用 three.js 貼到微微鼓起的玻璃面板上。點在曲面上也會點到正確的字。

## 瀏覽器

需要 html-in-canvas 加 WebGPU：Chrome 158 以上和最新版 Edge，桌機和 Android 都可以。
Safari / iOS 和 Firefox 目前還不支援，頁面會說明原因，螢幕保持空白。

## 執行

頁面用 ES module，要透過靜態伺服器開：

```sh
python3 -m http.server 8000     # 或 npm start
# 開 http://localhost:8000/
```

## 怎麼玩

```
]CATALOG           列出磁片上的程式
]RUN GUESS         載入並執行
]LIST              顯示記憶體裡的程式
]10 PRINT "HI"     新增或取代一行；打 ]10 刪除
]SAVE MINE         存在這個瀏覽器（localStorage）
]HELP
```

Ctrl-C 或 Esc 中斷執行中的程式，↑ / ↓ 叫回先前的指令。
右上角的按鈕切換 40 × 24 和放大字。

### 磁片上的遊戲

都是為這個專案寫的原創遊戲。

| 程式 | |
|---|---|
| `GUESS` | 7 次內猜出 1 到 100 的數字 |
| `ORCHARD` | 經營蘋果園 8 年：天氣、市價、何時賣、何時種 |
| `MOONDROP` | 每回合 5 秒噴燃料，以低於 5 m/s 的速度觸地 |

### 支援的 BASIC

`PRINT`（`;` `,` `TAB()` `SPC()`）、`INPUT`、`LET`、`IF … THEN`、`GOTO`、
`GOSUB` / `RETURN`、`FOR … TO … STEP` / `NEXT`、`END`、`STOP`、`REM`、`HOME`、
`HTAB`、`CLEAR`；數值和字串變數（`A$`）；`AND OR NOT`、`^`；
`RND INT ABS SGN SQR LEN VAL ASC STR$ CHR$ LEFT$ RIGHT$ MID$`。
還沒有陣列和 `DATA`。

## 檔案

| 檔案 | |
|---|---|
| `index.html` | CRT 本體：three.js 場景、面板 shader、點擊定位、終端機 |
| `basic.js` | 直譯器；本身不畫任何東西，由頁面顯示 `screen()` |
| `disk.js` | 模擬磁片上的程式 |
| `dot5x7.woff2` | 5 × 7 點陣字型，由 `make-font.py` 產生（`pip install fonttools brotli`） |
| `test/` | `npm test`（Node 20+）：直譯器測試，並讓自動玩家把每個遊戲玩完 |

從 [threejs-html-in-canvas](https://github.com/ianTPE/threejs-html-in-canvas) 拆出來，
曲面 kiosk 螢幕最早是那邊的實驗。

## 授權

MIT

Apple 和 Apple ][ 是 Apple Inc. 的商標。本專案與 Apple 無關，也未經 Apple 認可；
開機字樣是向啟發它的那台電腦致敬。字型、直譯器和遊戲都是從頭自製，沒有使用 Apple 的 ROM 或素材。

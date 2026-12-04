# Apple ][ CRT

[English](README.md)

在瀏覽器裡的曲面綠色磷光 CRT 上，跑一個 Apple ][ 風格的 BASIC。
螢幕上是真的 HTML 表單（打字、選取、焦點、游標都是瀏覽器原生的），
用 [html-in-canvas](https://github.com/WICG/html-in-canvas) 畫進 WebGPU 材質，
再用 three.js 貼到微微鼓起的玻璃面板上。點在曲面上也會點到正確的字。

**線上試玩：https://iantpe.github.io/apple2-crt/**

## 瀏覽器

需要 html-in-canvas 加 WebGPU：Chrome 158 以上和最新版 Edge，桌機和 Android 都可以。
Safari / iOS 和 Firefox 目前還不支援，頁面會說明原因，螢幕保持空白。

## 執行

也可以在本機跑。頁面用 ES module，要透過靜態伺服器開：

```sh
python3 -m http.server 8000     # 或 npm start
# 開 http://localhost:8000/
```

## 怎麼玩

```
]CATALOG           列出磁片上的程式
]RUN GUESS         載入並執行
]LIST              顯示記憶體裡的程式（開機預設為 HELLO）
]10 PRINT "HI"     新增或取代一行；打 ]10 刪除
]SAVE MINE         存在這個瀏覽器（localStorage）
]PR#6              重新啟動 DOS 3.3 System Master 磁片
]HELP
```

Ctrl-C 或 Esc 中斷執行中的程式，↑ / ↓ 叫回先前的指令。
拖曳背景可以 360° 旋轉檢視機身與 CRT 背面；右上角的 `RESET` 按鈕重置重開機（模擬 `Ctrl-Open-Apple-Reset` 冷重置，含 1kHz 開機嗶聲與 Disk II 磁頭歸零聲），螢幕內框右上角的實體電源鍵只開關螢幕：主機照常在跑，再打開時映像管亮起就是原本的畫面。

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
`HTAB`、`INVERSE`、`NORMAL`、`SPEED=`、`CALL`、`CLEAR`；數值和字串變數（`A$`）；
`AND OR NOT`、`^`、`MOD`；`RND INT ABS SGN SQR LEN VAL ASC STR$ CHR$ LEFT$ RIGHT$ MID$`。
`CHR$(7)` 和 `CALL -198` 讓喇叭嗶一聲，`CALL -936` 清畫面。
還沒有陣列和 `DATA`。

### DOS 3.3 指令

```
]SAVE MINE  ]LOAD MINE  ]RUN MINE   存在這個瀏覽器
]LOCK MINE  ]UNLOCK MINE            CATALOG 前面打 *；鎖住的檔案不能 SAVE／DELETE
]RENAME MINE,YOURS  ]DELETE YOURS
]VERIFY HELLO                       檔案不在就印 FILE NOT FOUND
]INIT HELLO,V12                     設定磁片編號，並存下目前的程式
]INT                                Integer BASIC：> 提示字元，只有整數
>FP                                 回到 Applesoft 的 ]
]MON C  ]NOMON                      顯示程式送出的 DOS 指令
]10 PRINT CHR$(4);"CATALOG"         程式用 Ctrl-D 送出 DOS 指令
```

磁片和當年 140 KB 的軟碟一樣只有 560 個磁區；`CATALOG` 會標出 `A`（Applesoft）或
`I`（Integer BASIC），`RUN` 一個 `I` 檔案會自動切到 `>`。Integer BASIC 超出範圍時印
`*** >32767 ERR`，除法沒有小數，`RND(6)` 給 0–5。磁片錯誤照 DOS 的樣子不加問號（`FILE LOCKED`）。
這裡的 `INIT` 不會清空磁片，內建程式都會留著。

## 時代定位（約 1983 年）

這裡模擬的不是 1977 年 6 月剛上市的初代 Apple II，也不是 1984 年以後的 ProDOS，而是軟硬體交會在 **1983 年前後（Apple II Plus 到早期 IIe）**最廣為人知的黃金時期風景：

- **不是 1977 初代無碟機時期**：初代 Apple II 上市時還沒有軟碟機與 DOS，通電是滿螢幕未初始化亂碼，按 `RESET` 進 `*` 機器碼監控程式、再按 `Ctrl-B` 才會進 `>` 提示字元的 Integer BASIC（僅支援整數，靠卡式錄音帶 `LOAD` / `SAVE`）。開機自動清畫面印出置中 `APPLE ][`、浮點數運算與 `]` 提示字元，始於 1979 年 **Apple II Plus** 的 Autostart ROM 與 Applesoft BASIC。
- **是 DOS 3.3（1980–1983），還不是 ProDOS（1984）**：1983 年初 Apple IIe 上市時隨機附的仍是 **DOS 3.3 System Master（January 1, 1983 版）**，ProDOS 要到 1983 年底發表、1984 年初才正式普及。開機時會以約 6.2 秒的實機慢節奏重現這張母片的啟動儀式——從冷開機瞬間的未初始化畫面記憶體紋理、Autostart ROM 頂端印出 `APPLE ][` 同時**左下角出現 `]`** 等待 Disk II 慢速讀完第 0～2 軌與第 17 軌目錄，接著 `HELLO` 先印出 `DOS VERSION 3.3  SYSTEM MASTER` 與 `JANUARY 1, 1983`、由 `LOADER.OBJ0` 在第 10 列短暫顯示 `LOADING INTEGER BASIC INTO MEMORY` 將 `INTBASIC` 載入高階記憶體，最後再由 `VTAB 10 : CALL -958` 覆寫成版權列與**綠底黑字反白（`INVERSE`）**的 `BE SURE CAPS LOCK IS DOWN` 提醒。打 `CATALOG` 印出的 `DISK VOLUME 254`、`*A 004 GUESS`，以及磁片錯誤單獨印 `FILE NOT FOUND` 不帶 `?…ERROR`，也都是標準的 DOS 3.3 格式。
- **1983 Apple Monitor II（A2M2010）外殼**：3D 外觀採用 1983 年推出的原廠 12 吋綠色單色螢幕——淺米色寬扁方正外殼包覆可微仰的深咖啡色內框、右上角自鎖式方形電源鍵與綠色指示燈，轉到背面則看得到內縮的深褐色映像管後蓋、電子槍頸部護蓋、散熱百葉、三顆微調旋鈕與 RCA 複合視訊端子。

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

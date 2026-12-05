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

## 第一次用 Apple II？

1983 年的電腦沒有滑鼠、視窗和圖示。開機後螢幕上只有字，你打一行指令、按 Enter，電腦回你一行字。
就這樣而已，下面跟著打一遍就會了。

**1. 等它開機。** 打開頁面後，軟碟機會慢慢讀大約 6 秒，最後停在這樣的畫面：

```
]█
```

`]` 是提示字元，意思是「我準備好了，請下指令」，旁邊閃爍的方塊是游標。
點一下螢幕，就可以開始打字。小寫會自動變成大寫，因為那時的電腦只認大寫字母。

**2. 把它當計算機。** 打 `PRINT 2+3` 再按 Enter，電腦回答 `5`。
`PRINT` 是「印出來」的意思，可以縮寫成 `?`，例如打 `? 10*7`。乘號是 `*`，除號是 `/`。

**3. 玩一個遊戲。** 打 `CATALOG` 看磁片上有哪些程式，再打 `RUN GUESS` 開始玩猜數字。
看到 `YOUR GUESS?` 就打一個數字、按 Enter。玩到一半想離開，按 Ctrl-C 或 Esc。

**4. 寫你的第一個程式。** 開頭有編號的行不會馬上執行，而是存成程式，電腦會照編號由小到大一行一行跑：

```
]NEW
]10 INPUT "WHAT IS YOUR NAME? ";N$
]20 PRINT "HELLO, ";N$;"!"
]RUN
WHAT IS YOUR NAME? ANNA
HELLO, ANNA!
```

`NEW` 清掉記憶體裡的舊程式，`INPUT` 等你打字並存進變數 `N$`（`$` 表示裝的是文字），`RUN` 開始執行。
打 `LIST` 可以看程式的內容。想改哪一行，就用同一個編號重打一次；只打編號（例如 `20`）就是刪掉那一行。
習慣上編號取 10、20、30，中間留空位，之後要插入新的一行比較方便。

**5. 讓它一直跑。** 加上 `30 GOTO 20` 再 `RUN`，程式跑到第 30 行會跳回第 20 行，於是一直重複印下去。
這就是迴圈。按 Ctrl-C 停下來，畫面會印 `BREAK IN 30`，告訴你停在第幾行。

**6. 存起來。** 打 `SAVE NAME` 把程式存到磁片上（其實是存在這個瀏覽器裡），`CATALOG` 就會多一個 `NAME`。
下次開頁面，打 `RUN NAME` 就能叫回來。

**7. 畫圖。** `GR` 把畫面大部分變成可以畫的大方塊：

```
]GR
]COLOR= 15
]HLIN 5,34 AT 5
]VLIN 5,35 AT 20
]NEW
]10 FOR I = 0 TO 15: COLOR= I: PLOT I * 2 + 4, 30: NEXT
]RUN
```

`HLIN` 畫橫線，`VLIN` 畫直線，`PLOT` 畫一個方塊；橫的是 0–39，直的是 0–39。
這台螢幕只有綠色，所以 16 種顏色會變成亮度不同的條紋。打 `TEXT` 回到全文字畫面。

**打錯了也沒關係。** `?SYNTAX ERROR` 只是「我看不懂」，例如把 `PRINT` 打成 `PRNT`。
文字要加雙引號：打 `PRINT HELLO` 會印出 `0`，因為電腦把 HELLO 當成一個還沒放東西的變數。
真的卡住了，就按右上角的 `RESET` 重開機，存過的程式都還在。

## 怎麼玩

```
]CATALOG           列出磁片上的程式
]RUN GUESS         載入並執行
]LIST              顯示記憶體裡的程式（開機預設為 HELLO）
]10 PRINT "HI"     新增或取代一行；打 ]10 刪除
]SAVE MINE         存在這個瀏覽器（localStorage）
]PR#6              重新啟動 DOS 3.3 System Master 磁片
]VERSION           顯示這份頁面的版本（更新後重新整理，直到版本號改變）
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
| `ROCKET` | 用滑鼠操控火箭穿過星空：`XDRAW` 動畫 |
| `TUNE` | 用一小段 6502 機器碼演奏音階，就像當年雜誌上的程式 |
| `MOONDROP` | 每回合 5 秒噴燃料，以低於 5 m/s 的速度觸地 |

### 支援的 BASIC

`PRINT`（`;` `,` `TAB()` `SPC()`）、`INPUT`、`GET`、`LET`、`IF … THEN`、`GOTO`、
`GOSUB` / `RETURN`、`ON … GOTO` / `ON … GOSUB`、`FOR … TO … STEP` / `NEXT`、`END`、
`STOP`、`REM`；`DIM` 陣列（沒宣告時最多到 `A(10)`）；`READ` / `DATA` / `RESTORE`；`DEF FN`；
`HOME`、`VTAB`、`HTAB`、`INVERSE`、`FLASH`、`NORMAL`、`TEXT`、`SPEED=`、`CALL`、`CLEAR`；
數值和字串變數（`A$`）；`AND OR NOT`、`^`、`MOD`；
`RND INT ABS SGN SQR SIN COS TAN ATN LOG EXP LEN VAL ASC STR$ CHR$ LEFT$ RIGHT$ MID$ POS FRE`。
`CHR$(7)` 和 `CALL -198` 讓喇叭嗶一聲；`CALL -936` 清畫面，`CALL -958` 清掉游標以下，`CALL -868` 清掉這一列剩下的部分；
`CALL 62450` 清掉高解析度畫面，`CALL 62454` 用目前的 `HCOLOR=` 填滿它。

`VTAB` 和 `HTAB` 可以把游標移到 24 × 40 畫面的任何位置，印出的字會蓋掉原本的字，跟真機一樣。
`GET` 不用按 Enter、也不顯示，按一個鍵就讀一個，適合要馬上反應的遊戲；方向鍵會給
`CHR$(8)`、`CHR$(21)`、`CHR$(11)`、`CHR$(10)`。

低解析度繪圖：`GR` 把畫面上方變成 40 × 40 個方塊，下面留 4 列文字（`PLOT` 可以畫到第 0–47 列，40–47 列在文字底下）。
`COLOR=` 0–15、`PLOT X,Y`、`HLIN X1,X2 AT Y`、`VLIN Y1,Y2 AT X`，`SCRN(X,Y)` 讀回方塊的顏色，`TEXT` 回到全文字畫面。
Monitor II 只有綠色，16 種顏色照真機的方式呈現：每種顏色的 4 位元圖樣沿著一列、每半個點重複一次，
所以會變成 16 種疏密不同的條紋，從黑色（0）、灰色（5、10）到整片實心（15）。


高解析度繪圖：`HGR` 顯示第 1 頁，280 × 160 個點，下面留 4 列文字；`HGR2` 顯示第 2 頁，整個 280 × 192，沒有文字。
`HCOLOR=` 0–7、`HPLOT X,Y`、`HPLOT X1,Y1 TO X2,Y2 TO …`，`HPLOT TO X,Y` 從上一個點接著畫。
在綠色螢幕上，顏色的表現跟真機一樣：綠色和橙色（1、5）只點亮奇數欄，紫色和藍色（2、6）只點亮偶數欄，
4–7 會讓那一組 7 個點往右偏半個點。所以用綠色在偶數 X 畫一個點，是看不到的。

`PEEK` 和 `POKE` 可以讀寫 64K 記憶體和硬體開關：

| | |
|---|---|
| `PEEK(-16336)` | 喇叭響一下；放在迴圈裡就是一個音 |
| `PEEK(-16384)`、`POKE -16368,0` | 最後按的鍵（清掉之前會加 128），以及清掉它 |
| `POKE -16304,0` … `-16297,0` | 圖形／文字、全螢幕／混合、第 1／2 頁、低／高解析度 |
| `PEEK(-16287)`、`PEEK(-16286)` | 搖桿按鈕：按下時是 128 |
| `PEEK(36)`、`PEEK(37)`、`POKE 36,X`、`POKE 37,Y` | 游標所在的欄和列 |
| `POKE 34,T`、`POKE 35,B` | 文字視窗：第 T 到 B − 1 列會捲動，其他列不動 |
| 1024–2047（2048–3071） | 文字第 1（2）頁：一個位元組一個字；128 + 字碼是一般字，64 + 是閃爍，0 + 是反白 |
| 8192–16383（16384–24575） | 高解析度第 1（2）頁：一個位元組 7 個點，最高位元讓它們偏移 |

畫面就是這塊記憶體，跟真機一樣：`PRINT`、`PLOT`、`HPLOT` 都寫在這裡，`POKE 1024,193` 會在左上角出現一個 A。
列的排列是 Apple 的交錯方式：第 1 列從 1152 開始，第 8 列從 1064 開始。
低解析度圖形也用文字頁的記憶體，所以在圖形區印字會變成色塊；`GR` 之後再 `TEXT`，色塊會變成一堆字元，打 `HOME` 就清掉了。
畫面只有 24 列，捲出上方的內容就不見了。

`PDL(0)` 和 `PDL(1)` 是遊戲搖桿，0–255：這裡用滑鼠在視窗裡的左右和上下位置。
按鈕 0 是滑鼠左鍵或左 Alt，按鈕 1 是右 Alt。程式執行時按的鍵，會等著給 `PEEK(-16384)` 或 `GET` 讀取。

程式照當年的速度執行：每個敘述大約 1 毫秒，所以 `FOR I = 1 TO 3000: NEXT` 大約要等 3 秒，
用空迴圈控制速度的遊戲和動畫，會跟當年一樣快慢。喇叭的「喀」聲照機器的時間播放，所以音高和長度都對。
（瀏覽器要在頁面上點過或按過鍵之後才會出聲。）
圖形表：`DRAW N AT X,Y` 用 `HCOLOR=` 畫出 232–233 指向的圖形表裡第 N 個圖形；
`XDRAW` 則是把點反轉，所以同一個位置再 `XDRAW` 一次就會擦掉，這是當年 BASIC 做動畫最常用的方法。
`SCALE=` 1–255（0 代表 256），`ROT=` 0–63（16 是轉四分之一圈）。只寫 `DRAW N` 會畫在上一個點。
圖形表的格式：圖形個數、一個空位元組、每個圖形 2 個位元組的位移，接著是圖形本身。
每個位元組最多放三步（位元 0–2、3–5、6–7）：低 2 位元是往上、右、下、左，第 3 位元代表先畫點再移動，0 代表圖形結束。
磁片上的 `ROCKET` 就是用 `DATA` 把一個圖形表 `POKE` 進記憶體。

`CALL -151` 進入 Monitor，提示符號是 `*`：`300` 顯示一個位元組，`300.30F` 顯示一段範圍，
`300:A9 01` 寫入位元組，`300L` 反組譯 20 個指令（只打 `L` 接著列下 20 個），`300G` 執行那裡的程式，
`3D0G`（或 Ctrl-C）回到 BASIC，程式還在。

### 機器碼

`CALL` 到其他位址，就會執行那裡的 6502 機器碼，遇到 `RTS` 回到 BASIC。
這顆 6502 就是 1983 年 IIe 用的 NMOS 版本：151 個正式指令全部都有，包含十進位模式和 `JMP ($xxFF)` 的 bug；
速度照機器時間的 1.023 MHz 計算，所以機器碼裡的延遲迴圈和喇叭音高都跟當年一樣。
它和上面那些記憶體共用：螢幕、硬體開關、喇叭、鍵盤都通。

Apple 的 ROM 有版權，不能放進來。取而代之的是：6502 跑到機器碼最常呼叫的那些 ROM 副程式時，
由頁面做同樣的事，再返回：

| | |
|---|---|
| 文字 | `COUT` $FDED、`COUT1` $FDF0、`CROUT` $FD8E、`CROUT1` $FD8B、`PRBYTE` $FDDA、`PRHEX` $FDE3、`PRNTAX` $F941、`PRBLNK` $F948、`PRBL2` $F94A |
| 畫面 | `HOME` $FC58、`CLREOP` $FC42、`CLREOL` $FC9C、`VTAB` $FC22、`TABV` $FB5B、`BASCALC` $FBC1、`SETINV` $FE80、`SETNORM` $FE84、`INIT` $FB2F、`SETGR` $FB40 |
| 鍵盤 | `RDKEY` $FD0C、`KEYIN` $FD1B、`RDCHAR` $FD35、`GETLN` $FD6A（一行字放在 $200，X 是長度）、`GETLNZ` $FD67、`GETLN1` $FD6F |
| 聲音和時間 | `BELL` $FF3A、`BELL1` $FBDD、`WAIT` $FCA8 |
| 低解析度 | `PLOT` $F800、`HLINE` $F819、`VLINE` $F828、`CLRSCR` $F832、`CLRTOP` $F836、`SETCOL` $F864、`SCRN` $F871 |
| 高解析度（Applesoft） | `HGR` $F3E2、`HGR2` $F3D8、`HCLR` $F3F2、`BKGND` $F3F6、`HPOSN` $F411、`HPLOT` $F457、`HLIN` $F53A、`HCOLOR` $F6EC |
| 離開 | `MON` $FF65、`MONZ` $FF69、`OLDRST` $FF59 進入 Monitor；$3D0、$3D3、$E003 回到 BASIC；$E000 也回到 BASIC，但會清掉程式 |

跑到其他 ROM 位址或遇到 `BRK`，會像真機的 `BRK` 一樣停下來：印出位址和暫存器、嗶一聲，進入 Monitor 的 `*`。
跑不停的機器碼可以按 Ctrl-C 停下（真機得按 RESET）。讀 ROM 會得到 0，只有中斷向量和 IIe 的識別位元組（$FBB3 = 6）例外；寫入 ROM 會被忽略。
還沒有的：用到 Applesoft 變數的副程式（`USR`、傳值給 `CALL`），以及 ROM 的其他部分。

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
| `cpu6502.js` | 6502，以及 Monitor 的 `L` 用的反組譯器 |
| `scripts/stamp.mjs` | `npm run stamp`：把 `basic.js`、`disk.js` 和 `cpu6502.js` 的雜湊值寫進頁面的 import map，讓存著舊檔的瀏覽器抓到新版；沒跑的話 `npm test` 會失敗 |
| `test/` | `npm test`（Node 20+）：直譯器測試，並讓自動玩家把每個遊戲玩完 |

從 [threejs-html-in-canvas](https://github.com/ianTPE/threejs-html-in-canvas) 拆出來，
曲面 kiosk 螢幕最早是那邊的實驗。

## 授權

MIT

Apple 和 Apple ][ 是 Apple Inc. 的商標。本專案與 Apple 無關，也未經 Apple 認可；
開機字樣是向啟發它的那台電腦致敬。字型、直譯器和遊戲都是從頭自製，沒有使用 Apple 的 ROM 或素材。

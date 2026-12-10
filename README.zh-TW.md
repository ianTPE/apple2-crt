# Apple ][ CRT

[English](README.md)

我在瀏覽器裡做了一個 1983 年的 Apple II 環境——包含 Applesoft BASIC、Integer BASIC、DOS 3.3 磁片指令、System Monitor 與 NMOS 6502 CPU——跑在一台 3D 綠色磷光 Apple Monitor II 映像管螢幕上。線上試玩：https://iantpe.github.io/apple2-crt/

## 技術架構

- **純 JS 實作的 Applesoft 與 Integer BASIC 直譯器（`basic.js`）：** 從頭自製，不含任何 Apple ROM。同時支援浮點數 Applesoft（`]`）與 Wozniak 風格的 16 位元 Integer BASIC（`>`），並用 `localStorage` 模擬 560 磁區的 DOS 3.3 軟碟（支援 `CATALOG`、`SAVE`、`LOAD`、`LOCK` 與 `CHR$(4)` 程式內呼叫）。
- **記憶體映射的文字、低解析度與高解析度畫面：** 畫面狀態直接放在一塊 64 KB 的 `Uint8Array` 裡。`PRINT`、`PLOT`、`HPLOT`、`DRAW`/`XDRAW`、`POKE` 與 6502 機器碼讀寫的都是同一塊依 Apple II 交錯排列的顯示記憶體——文字與低解析度頁在 `$0400–$0BFF`、高解析度頁在 `$2000–$5FFF`、軟開關在 `$C000–$C0FF`。由於螢幕是單色綠幕，16 色低解析度與 8 色高解析度並非轉成 RGB 色塊，而是直接照硬體位元圖樣繪出半點寬條紋、奇偶欄遮罩與高位元半點位移。
- **依真機速度節流執行：** BASIC 每執行一個敘述推進約 1 ms 虛擬時間，6502 機器碼則以 NTSC 真機的 1.0205 MHz（每毫秒 `1,020.48` 週期：14.318 MHz 晶振 912 拍的一條掃描線跑 65 個週期）推進，每個執行切片最多超前 `performance.now()` 16 ms。當年靠 `FOR … NEXT` 空迴圈計時的程式會維持原本速度（`FOR I = 1 TO 3000: NEXT` 約 3 秒），對 `$C030` 的喇叭切換也會依虛擬時鐘的時間點透過 Web Audio 播出（在機器碼裡精確到每個週期，所以音高正確）。
- **通過測試套件驗證的 NMOS 6502 核心（`cpu6502.js`）：** 實作全部 151 個正式 opcode、NMOS 十進位模式旗標（`ADC` 的 `N`、`V` 取自個位數調整後的和，`Z` 取自二進位和；`SBC` 的旗標全部取自二進位結果）、跨頁週期加成與 `JMP ($xxFF)` 跨頁讀取 bug，`npm test` 會直接跑完 [Klaus Dormann 的 6502 功能測試](https://github.com/Klaus2m5/6502_65C02_functional_tests)和他的十進位測試：兩個位元組的每一種 `ADC` 與 `SBC`，進位清除和設定各跑一次，檢查 `A`、`N`、`V`、`Z`、`C`。內附查表式反組譯器供 Monitor 的 `L` 指令使用。
- **以 JS 攔截 ROM 進入點：** Apple 的 ROM 受版權保護，因此 `$D000–$FFFF` 不放任何原廠韌體映像。當 `CALL` 或 6502 執行到常見的 Monitor 與 Applesoft 副程式位址（如 `$FDED COUT`、`$FC58 HOME`、`$FD0C RDKEY`、`$FCA8 WAIT`、`$F800` 低解析度繪圖、`$F3E2` 高解析度繪圖），JS 會直接在共用的 64 KB 記憶體上完成對應動作並模擬 `RTS` 返回。
- **位元層級的 Disk II 與 WOZ 磁片（`woz.js`、`diskii.js`）：** 原版磁片的 `.woz` 映像會通過自己的載入程式與防拷開機：slot 6 的 Disk II 逐位元模擬（步進馬達相位、每 4 個週期一個位元、資料鎖存器的時序），slot 的開機 ROM 則以 JS 實作。遊戲可以存檔到磁片上（見〈[存檔](#存檔)〉）。woz-a-day 的《Lode Runner》（1983）可以開機並遊玩；詳見〈[DOS 3.3 與 Integer BASIC](#dos-33-與-integer-basic)〉。
- **遊戲手把當 Apple 搖桿（`joystick.js`）：** 在桌機（Linux、Windows 或 macOS）接上 USB 或藍牙手把，頁面打開後先按一下手把上的任一個鈕，瀏覽器的 Gamepad API 就會把它交給網頁，取代滑鼠。左類比搖桿或十字鍵是搖桿，放開時停在 `127`，和 Apple 搖桿一樣；A、B 鍵是搖桿的兩個按鈕。推到最右或最下時，計時會像真的搖桿一樣超過 `PDL()` 的 `255`，《Lode Runner》要靠這段才看得出搖桿推到底：先用鍵盤開始遊戲，之後直接用手把玩，不必按 Ctrl-K。
- **用數據機撥號上 BBS（`modem.js`）：** 打 `RUN BBS`，就像 1983 年的 Apple IIe 一樣，透過 slot 2 的 Super Serial Card 和 Hayes 相容的 1200 baud 數據機，撥到 [Apple ][ CRT BBS](https://github.com/ianTPE/apple2-crt-bbs)。會先聽到撥號音、按鍵音、回鈴音和兩台數據機連線的沙沙聲，接著出現 `CONNECT 1200`，BBS 的字以每秒 120 個字出現。也可以照 SSC 原廠手冊手動操作：`IN#2`，按 Ctrl-A（出現 `APPLE SSC:`），打 `T` 加 Return 進入終端機模式，打 `ATDT 555-1983` 撥號，在 BBS 選單按 `H` 掛斷。用 `RUN BBS` 撥的，掛斷後會自動回到 `]`；手動撥的會留在終端機模式，方便再撥一次，要按 Ctrl-A、`Q`、Return 才回到 `]`。手機可以用畫面上的 CTRL 鈕送出 Ctrl-A。用到序列卡之後，Disk II 下方（手機上是疊在 Disk II 上面）會出現這台數據機，前面板照 Smartmodem 1200 的順序有 8 顆燈：HS（1200 baud）、AA（自動接聽，這裡不亮）、CD（有載波）、OH（摘機）、RD 和 SD（收、送每個字時閃一下）、TR（電腦準備好）、MR（電源）。
- **綠色 Monitor II、琥珀色螢幕或彩色電視：** 預設是綠色。`RESET` 旁的按鈕標著目前用的螢幕，每按一次換下一種：**GREEN**、**AMBER**（琥珀色單色螢幕的 P3 磷光，1980 年代中期很多辦公室用這種：點、條紋和餘暉都和綠幕一樣，只是換成琥珀色），然後是 **COLOR**，會顯示彩色電視從同一個複合訊號得到的畫面，就像當年在彩色電視上玩《Lode Runner》的樣子：lo-res 有 16 色，hi-res 有紫、綠、藍、橘、白。在桌機上會照電視的方式、連同濾波器一起解碼訊號，所以顏色會往旁邊暈開，白色筆畫邊緣帶彩色邊；手機則用同一組顏色的輕量查表。Apple II 本身沒有彩色或單色的設定：它一直送出同一條複合視訊訊號，顏色藏在點的排列間距裡。彩色電視會把這種排列解成顏色；Monitor II 這類單色螢幕只顯示哪些點亮著，所以同一個畫面在綠幕上是綠色的條紋和網點。當年把視訊線從一台換到另一台不用重新開機，電腦也不知道接的是哪一種，所以 COLOR 在程式執行中就能切換，機器裡什麼都不會變。唯一的例外是文字：IIe 顯示文字時會關掉訊號裡的色彩同步，所以彩色電視上的文字是白色，COLOR 模式也一樣。選擇會被記住；簡化的地方見〈[已知限制](#已知限制)〉。
- **磁碟加速：** **FAST DISK** 預設開啟。磁碟機馬達通電時，讓機器跑得比時鐘快（馬達關掉後慣性多轉的那 1 秒不算，因為載入完的遊戲可能已經開始放音樂），和 AppleWin 的「加速磁碟存取」一樣。DOS 3.3 大約每轉一圈才讀一個磁區，《Montezuma's Revenge》原本要黑畫面載入約 40 秒，現在只要幾秒。省掉的只是等待：機器自己的時間照舊，磁片位元經過讀寫頭的時機、載入程式量到的時序都不變，所以防拷看不出差別。加速期間喇叭不出聲。關掉後一切照真機速度；選擇會被記住。
- **以 [html-in-canvas](https://github.com/WICG/html-in-canvas) 繪製曲面 CRT：** 終端機是 `<canvas>` 裡一個真正的 HTML `<form>`，打字、反白選取、剪貼簿、焦點與游標移動都由瀏覽器原生處理。每次重繪時透過 `GPUQueue.drawElementImageToTexture()` 將表單上傳成 WebGPU 材質；低解析度與高解析度圖形則不走這條路（否則遊戲每一幀都要上傳整個表單）：它們的 560 × 192 個點直接寫進自己的材質，再由一個小 pass 疊到快照上表單替它們保留的位置。接著由 three.js 的 TSL shader 在鼓起的球面 1R 映像管玻璃上加上磷光暈開、掃描線暗紋、暗角與玻璃反光，再透過 `canvas.updateElementGeometry()` 以指標所在位置的切平面做投影轉換，讓點在曲面玻璃上的點擊落回正確的字元格。另有一個自己的小 WebGPU pass 模擬磷光餘暉：點亮的像素立刻全亮；熄滅後約 30 ms 內降到暗綠色的餘暉（線性光 9%，肉眼看起來約三分之一亮），再於約 0.7 秒內隱入黑底。捲動時文字依然清楚，清畫面或關掉螢幕時則留下淡淡的綠色拖尾。這個回饋緩衝區只有畫面快照的一半大小（1280 × 960 的快照用 640 × 480，每幀的記憶體讀寫量只剩四分之一）：亮著的字由映像管直接從全尺寸快照銳利地取樣，半尺寸緩衝區只提供已經熄滅的部分。剛點亮的像素會在約 60 ms 內畫得偏白一些，讓剛打的字比停留一陣子的字亮（`?hot=毫秒` 可調整時間，`?hot=0` 關閉）；電子束的光斑則是約三分之一 texel 寬的四點取樣，而不是邊緣銳利的方塊。`crt.js` 預設的 `PERSIST` 參數（`TAIL: 0.09, SLOW: 210`）稍微偏向早期長餘暉綠幕（如 Monitor III／P39 磷光）的味道；若用久覺得稍微太搶眼、想收斂成更內斂一點的 Monitor II P31 磷光感，可調低至 `TAIL: 0.04, SLOW: 140` 左右。

## 瀏覽器需求與本機執行

需要支援 WICG `html-in-canvas` 加 WebGPU 的瀏覽器：桌機與 Android 上的 **Chrome 158+** 或**最新版 Edge**。Safari / iOS 與 Firefox 目前尚未實作 `html-in-canvas`，開啟時頁面會顯示說明，映像管保持空白。

若要在本機執行，因頁面使用 ES module，需透過靜態 HTTP 伺服器開啟：

```sh
python3 -m http.server 8000     # 或 npm start
# 開啟 http://localhost:8000/
```

## 基本操作

```
]CATALOG           列出磁片上的程式
]RUN GUESS         載入並執行程式
]LIST              顯示記憶體裡的程式（開機預設為 HELLO）
]10 PRINT "HI"     新增或取代第 10 行；只打 ]10 則刪除該行
]SAVE MINE         存進這個瀏覽器（localStorage）
]PR#6              重新啟動 DOS 3.3 System Master 磁片
]VERSION           顯示目前載入的建置雜湊碼（更新後可重新整理確認是否變更）
]HELP              列出支援的指令與語法
```

- **鍵盤：** `Ctrl-C` 或 `Esc` 中斷執行中的程式或無窮迴圈；`↑` / `↓` 叫回先前的指令。
- **3D 視角：** 在螢幕文字外拖曳可 360° 旋轉檢視 Apple Monitor II 機殼與 CRT 背面構造；拖曳右上角轉盤外圈（或按左右方向鍵）可旋轉畫面傾角，點中間 `Straighten` 轉回正面。
- **硬體按鍵：** 右上角 `RESET` 按鈕觸發冷重置（同實機 `Ctrl-Open-Apple-Reset`，含 1 kHz 開機嗶聲與 Disk II 第 0 軌步進馬達歸零聲）；螢幕內框右上角的自鎖式電源鍵只開關 CRT 螢幕本身，關掉時 Apple II 主機仍在背後繼續執行，再按開就能看到原本的畫面。

### 磁片上的內建程式

`disk.js` 裡的程式皆為本專案從頭編寫（另含開機自動執行的 `HELLO`）：

| 程式 | 說明 |
|---|---|
| `GUESS` | 在 7 次內猜出 1 到 100 的數字 |
| `ORCHARD` | 經營蘋果園 8 年：決定每年買賣數量與種樹時機 |
| `ROCKET` | 用滑鼠上下操控火箭穿過星空，示範高解析度圖形表 `XDRAW` 動畫 |
| `TUNE` | 把一段 21 位元組的 6502 機器碼 `POKE` 進 `$0302`，切換 `$C030` 演奏音階 |
| `MOONDROP` | 每回合 5 秒決定噴射 0–20 單位燃料，以低於 5 m/s 登陸月球 |

## 第一次接觸 Apple II？

1983 年的家用電腦沒有滑鼠桌面、視窗或圖示。開機後只有文字提示符號：打一行指令、按 Enter，電腦回你文字。照下面打一遍就能上手：

1. **等它開機。** 軟碟開機約需 6 秒，最後停在 `]█`。`]` 是 Applesoft 提示字元，`█` 是游標。點一下畫面直接打字，輸入小寫會自動轉成大寫。
2. **當計算機用。** 打 `PRINT 2+3` 按 Enter 會印出 `5`。`?` 是 `PRINT` 的縮寫（例如 `? 10*7`）。乘號是 `*`，除號是 `/`。
3. **跑一個遊戲。** 打 `CATALOG` 看磁片目錄，再打 `RUN GUESS`。中途想離開按 `Ctrl-C` 或 `Esc`。
4. **寫第一個程式。** 行首帶數字的輸入不會立刻執行，而是依行號大小存進記憶體：
   ```
   ]NEW
   ]10 INPUT "WHAT IS YOUR NAME? ";N$
   ]20 PRINT "HELLO, ";N$;"!"
   ]RUN
   WHAT IS YOUR NAME? ANNA
   HELLO, ANNA!
   ```
   `NEW` 清空舊程式，`INPUT` 等待輸入並存進字串變數 `N$`，`RUN` 開始跑，`LIST` 列出程式碼。重打同一行號會覆蓋該行；只打行號（如 `20`）會刪除該行。行號間隔 10 是為了預留插入新行的空間。`LIST` 列出的是 Applesoft 存起來的樣子，不是你打的原樣：每個指令字和運算符號前後各一個空格（`10  PRINT 1`、`20 A = 5`），引號外你打的空格會不見，太長的行從第 5 欄接著印。
5. **做一個迴圈。** 補上 `30 GOTO 20` 再 `RUN` 就會無限重複。按 `Ctrl-C` 中斷時會印出 `BREAK IN 30` 標示停在哪一行。
6. **存檔。** 打 `SAVE NAME` 會存進瀏覽器的 `localStorage`，`CATALOG` 裡會多出 `NAME`，下次打開網頁打 `RUN NAME` 即可載回。
7. **畫圖。** `GR` 會把畫面上半部切成 40 × 40 的方塊畫布：
   ```
   ]GR
   ]COLOR= 15
   ]HLIN 5,34 AT 5
   ]VLIN 5,35 AT 20
   ]NEW
   ]10 FOR I = 0 TO 15: COLOR= I: PLOT I * 2 + 4, 30: NEXT
   ]RUN
   ```
   `HLIN` 畫橫線、`VLIN` 畫直線、`PLOT` 畫單一方塊（座標 `0–39` × `0–39`）。單色綠幕下 16 種顏色會呈現為不同密度的條紋。打 `TEXT` 切回純文字畫面。
8. **打錯字怎麼辦。** `?SYNTAX ERROR` 只是語法無法解析（例如把 `PRINT` 打成 `PRNT`）。字串要加雙引號，打 `PRINT HELLO` 會印出 `0`，因為 `HELLO` 被當成未賦值的數值變數。和 Applesoft 一樣，變數名稱只看前兩個字母（`COUNT` 和 `CO` 是同一個變數），名稱裡藏了指令字也不行（`SCORE` 含有 `OR`，會出現 `?SYNTAX ERROR`）。名稱以 `%` 結尾的是整數變數：`A% = -2.7` 會存成 `-3`（和 `INT` 一樣往下取整），範圍是 -32768 到 32767。和真機一樣，每次出現 `]` 之前游標都會先往下一列（Applesoft 回到提示字元時一定先換行），所以有印出東西的那一行後面會空一列；`SAVE`、`LOAD` 這些 DOS 指令回來時不會空。`RND` 給的是 ROM 自己的亂數，每次開機都從同一個地方開始（開機後第一個 `RND(1)` 一定是 `.270011996`）；當年的程式會寫 `X = RND(-PEEK(78))` 換個起點，因為等待按鍵時 `$4E`/`$4F` 會一直往上數。`INPUT`、`GET`、`DEF FN` 只能寫在程式裡（直接打會出現 `?ILLEGAL DIRECT ERROR`）。卡住時按右上角 `RESET` 重開機即可，存過的檔案不會消失。

## BASIC、繪圖與記憶體映射

### 支援的 BASIC 語法

- **敘述：** `PRINT`（`;`、`,`、`TAB()`、`SPC()`）、`INPUT`、`GET`、`LET`、`IF … THEN`、`GOTO`、`GOSUB` / `RETURN`、`ON … GOTO` / `ON … GOSUB`、`FOR … TO … STEP` / `NEXT`、`END`、`STOP`、`REM`、`DIM`（未宣告陣列預設各維度 `0..10`）、`READ` / `DATA` / `RESTORE`、`DEF FN`、`HOME`、`VTAB`、`HTAB`、`INVERSE`、`FLASH`、`NORMAL`、`TEXT`、`GR`、`COLOR=`、`PLOT`、`HLIN … AT`、`VLIN … AT`、`HGR`、`HGR2`、`HCOLOR=`、`HPLOT … TO`、`DRAW … AT`、`XDRAW … AT`、`ROT=`、`SCALE=`、`SPEED=`、`POKE`、`CALL`、`CLEAR`、`ONERR GOTO` / `RESUME`（照 ROM 的 HANDLERR：錯誤碼在 `PEEK(222)`，出錯的行號是 `PEEK(218) + 256 * PEEK(219)`；`POKE 216,0` 或在提示字元下輸入一行即取消；`INPUT` 輸入不符是 254、Ctrl-C 是 255，DOS 錯誤則是 DOS 的錯誤碼，例如 `END OF DATA` 是 5）。
- **型別與運算子：** 浮點數（最多 9 位有效數字、省略前導零）、16 位元整數（`INT` 模式下 `-32767..32767`）、字串（`A$`）、多維數值與字串陣列、`AND`、`OR`、`NOT`、`^`、`MOD`、`=`、`<>`、`<`、`>`、`<=`、`>=`。
- **函數：** `RND`、`INT`、`ABS`、`SGN`、`SQR`、`SIN`、`COS`、`TAN`、`ATN`、`LOG`、`EXP`、`LEN`、`VAL`、`ASC`、`STR$`、`CHR$`、`LEFT$`、`RIGHT$`、`MID$`、`POS`、`FRE`、`SCRN`、`PEEK`、`PDL`。
- **BASIC 直接處理的 `CALL` 位址：** `CALL -936` 清空畫面（同 `HOME`）；`CALL -958` 清除游標以下畫面；`CALL -868` 清除游標至該列結尾；`CALL -198`（及 `CHR$(7)`）觸發喇叭嗶聲；`CALL 62450` 清空目前高解析度頁；`CALL 62454` 以目前的 `HCOLOR=` 填滿高解析度頁；`CALL -151` 進入 System Monitor（`*`）。`CALL` 其他位址則直接啟動 6502 執行該處機器碼。

### 文字定位、按鍵、搖桿與繪圖模式

- **24 × 40 文字格：** `VTAB`（1–24）與 `HTAB`（1–40；和 ROM 一樣，41–255 每多 40 就往下一行，`HTAB 0` 是往下六行的第 16 欄）可將游標移到任意格並直接覆寫原有字元。畫面只保留目前可見的 24 列，捲出頂端的內容不會保留。
- **即時按鍵與搖桿：** `GET` 不需按 Enter 也不回顯，單鍵即讀（左、右、上、下方向鍵分別傳回 `CHR$(8)`、`CHR$(21)`、`CHR$(11)`、`CHR$(10)`）。程式執行中按下的鍵會鎖存在 `$C000`（`PEEK(-16384)`）供 `GET` 或 `PEEK` 讀取。`PDL(0)` 與 `PDL(1)` 將滑鼠在螢幕玻璃上的水平與垂直位置對應為 `0–255`（指在外框上時停在玻璃邊緣的值）；滑鼠離開顯示器，例如停在 `RESET` 或磁碟機上時，就當作放開搖桿，回到中間的 `127`，和 Apple 的搖桿一樣。像《Math Man》這種只在搖桿放開時才讀鍵盤的遊戲，點完 `RESET` 後鍵盤照樣有用；按鈕 0 為滑鼠左鍵或左 `Alt`，按鈕 1 為右 `Alt`。接上遊戲手把（USB 或藍牙，透過瀏覽器的 Gamepad API；頁面打開後先按一下手把上的任一按鈕，瀏覽器才會讓網頁看到它）就會改用它當 Apple 搖桿：左類比搖桿或十字鍵，中間是 `127`，A、B 鍵是按鈕 0 和 1。真的搖桿推到最右或最下時，計時器會超過 `PDL()` 與 ROM 的 PREAD 能數到的 `255`（150 kΩ 配主機板上的 0.022 µF，約 3.6 ms，而 PREAD 到 2.82 ms 就停在 255）；像《Lode Runner》這種自己計時讀搖桿的遊戲需要這段，才看得出搖桿推到底。手把也照這樣模擬，`PDL()` 則仍停在 `255`。玩《Lode Runner》時，先用鍵盤開始遊戲（標題畫面不讀搖桿），之後不按 Ctrl-K，直接用手把玩。
- **低解析度繪圖（`GR`）：** 上方 40 × 40 格色塊搭配下方 4 列文字（`PLOT` 可畫 Y `0–47`，`40–47` 位於下方文字視窗同一塊記憶體），支援 `COLOR=` `0–15`、`PLOT X,Y`、`HLIN X1,X2 AT Y`、`VLIN Y1,Y2 AT X` 與 `SCRN(X,Y)`。低解析度與文字第 1 頁共用 `$0400–$07FF`，因此在繪圖區印字會寫成色塊，從 `GR` 切回 `TEXT` 也會看到色塊對應的字元直到執行 `HOME`。在綠色 Monitor II 上，每個顏色的 4 位元圖樣每半個點重複一次，形成黑（`0`）、灰（`5`、`10`）到全亮（`15`）共 16 種疏密條紋。
- **高解析度繪圖（`HGR` / `HGR2`）：** `HGR` 開啟第 1 頁（`280 × 160` 加底部 4 列文字；和真機一樣不會移動文字視窗和游標，所以印在上方的字會被圖蓋住，要 `VTAB 21` 才看得到）；`HGR2` 開啟第 2 頁（`280 × 192` 全螢幕無文字）。支援 `HCOLOR=` `0–7`、`HPLOT X,Y`、`HPLOT X1,Y1 TO X2,Y2 TO …` 與從上一點延伸的 `HPLOT TO X,Y`；斜線和 ROM 一樣每次只往橫或往下走一點，轉角的點和 Applesoft 逐點相同。綠幕上的點亮規則比照硬體：綠與橙（`1`、`5`）只點亮奇數 X 欄，紫與藍（`2`、`6`）只點亮偶數 X 欄，`4–7` 會將該位元組最高位元設為 1 使整組 7 個點往右偏移半個點——因此用 `HCOLOR= 1` 畫在偶數 X 座標上不會發亮。
- **向量圖形表（Shape tables）：** `DRAW N AT X,Y`（或只寫 `DRAW N` 接續上一點）依位址 `232–233`（`$E8–$E9`）指向的圖形表畫出第 `N` 號圖形；`XDRAW` 則將點做 XOR 反轉，同位置畫第二次即可擦除。每一步都照 ROM 的兩個計數器走，所以非直角的旋轉（例如 `ROT= 7`）和超出畫面邊緣的圖形（會從另一邊出現）都和 Applesoft 逐點相同。支援 `SCALE=` `1–255`（`0` 代表 256）與 `ROT=` `0–63`（`16` 代表旋轉 90°）。表格格式比照 Applesoft：`[圖形數量, 保留位元組, 2 位元組位移…, 圖形向量位元組…]`，每個位元組最多編碼三步（位元 `0–2`、`3–5`、`6–7`：低 2 位元代表上、右、下、左，第 3 位元代表移動前先畫點，`0` 位元組結束圖形）。完整範例見 `disk.js` 中的 `ROCKET`。

### 記憶體映射與軟開關（`PEEK` / `POKE`）

| 位址（十進位／十六進位） | 功能 |
|---|---|
| `PEEK(-16336)`（`$C030`） | 切換喇叭振膜一次；放在計時迴圈中可發出指定頻率音調 |
| `PEEK(-16384)`（`$C000`）、`POKE -16368,0`（`$C010`） | 讀取鍵盤鎖存值（未清除前為字碼 `+ 128`），以及清除鍵盤旗標 |
| `POKE -16304,0` … `-16297,0`（`$C050–$C057`） | 顯示軟開關：圖形／文字、全螢幕／混合、第 1／2 頁、低／高解析度 |
| `PEEK(-16287)`、`PEEK(-16286)`（`$C061`、`$C062`） | 搖桿按鈕 0 與 1（按下為 `128`，放開為 `0`） |
| `PEEK(36)`、`PEEK(37)`、`POKE 36,X`、`POKE 37,Y` | 游標所在欄 `CH`（`$24`）與列 `CV`（`$25`） |
| `POKE 34,T`、`POKE 35,B` | 文字捲動視窗頂端（`$22`）與底端（`$23`）：僅第 `T` 到 `B - 1` 列會捲動 |
| `232–233`（`$E8–$E9`） | 圖形表起始位址指標（低位元組、高位元組） |
| `1024–2047`（`$0400–$07FF`）、`2048–3071`（`$0800–$0BFF`） | 文字／低解析度第 1、2 頁（Apple 交錯列序：第 0 列 = `1024`、第 1 列 = `1152`、第 8 列 = `1064`；`128+` 一般、`64+` 閃爍、`0+` 反白；`POKE 1024,193` 會在左上角寫入 `'A'`） |
| `8192–16383`（`$2000–$3FFF`）、`16384–24575`（`$4000–$5FFF`） | 高解析度第 1、2 頁（位元 `0–6` 對應 7 個點，位元 `7` 控制半點右移） |

## 6502 機器碼、Monitor 與 ROM 攔截

執行 `CALL -151` 會進入 `*` 提示符號的 System Monitor：

- `300` — 檢視單一位元組；只按 Return 會接著列出到這一列 8 個位元組結束
- `300.30F` — 傾印一段位址範圍（每列 8 個位元組）；只打 `.30F` 會從上次停下的地方接著列
- `300:A9 01` — 從 `$0300` 起寫入十六進位位元組；之後另一行打 `: 02 03` 會接在後面寫
- `300<400.4FFM` / `300<400.4FFV` — 把 `$0400–$04FF` 搬到 `$0300`，或比對兩段並列出不同處
- `300L` — 反組譯 20 條 6502 指令（單打 `L` 繼續往下反組譯 20 條）
- `300G` — 從 `$0300` 開始執行 6502 機器碼；遇到 `BRK` 會停下並顯示暫存器，`Ctrl-E` 可再看一次
- `1+2`、`10-2` — 一個位元組的十六進位加減（`=03`、`=0E`）；`I`、`N` 讓之後的輸出變反白或正常
- `3D0G`（或 `3D3G`、`E003G`、`Ctrl-C`）— 保留程式回到 BASIC（`E000G` 或 `Ctrl-B` 則會清空 BASIC 程式冷啟動）

畫面的空列也和 ROM 一樣：列出位址的輸出前面會空一列（第一個位址前會先換行），不印東西的指令後面也會空一列才出現下一個 `*`。一行可以打好幾項（`300 301 302`），解讀方式和 ROM 相同：位址和模式存在零頁（`$3C–$45`、`$31`），跨行保留。右上角的 **CTRL** 會把下一個字母當成控制鍵送出，瀏覽器自己攔下 `Ctrl-E` 時可以用它。

在 BASIC 裡 `CALL 位址`（或在 Monitor 打 `位址G`）會以 1.0205 MHz 執行該處的 6502 機器碼，與 BASIC 共用整塊 64 KB 記憶體、顯示頁、鍵盤鎖存、搖桿與 `$C030` 喇叭，遇到 `RTS` 返回 BASIC。

Applesoft 程式裡的 `&` 會像真機一樣，經 page 3 的向量（`$3F5`，那裡放一個 `JMP`）執行程式自己的常式：A 是 `&` 後面的字元，`TXTPTR`（`$B8`）指向 RAM 裡 token 化程式中的那個字元，常式再用 Applesoft 的 `CHRGET`（`$B1`）、`CHRGOT`（`$B7`）、`GETBYT`（`$E6F8`）、`FRMNUM`（`$DD67`）、`GETADR`（`$E752`）、`SYNCHR`（`$DEC0`）、`CHKCOM`（`$DEBE`）往下讀（這些都在這裡實作），返回後這一行從它留下 `TXTPTR` 的地方繼續。自己打的程式、從磁片載入的程式，以及在 `]` 直接打的一行（照 ROM 放進 `$200` 的輸入緩衝區）都能用；`&` 後面的內容交給常式自己讀，所以 `& @` 不會出現 `?SYNTAX ERROR`。《Music Games》（`& TY,X` 奏一個音）和《Ten Little Robots》（`& LOMEM: 24576` 把執行中的程式搬到高解析畫面之後）都用到它。

為了不散佈受版權保護的 Apple ROM，當 6502 跳到下列常用進入點時，會由 JS 直接執行對應動作並返回：

| 類別 | 攔截實作的 ROM 進入點 |
|---|---|
| 文字輸出 | `COUT` `$FDED`、`COUT1` `$FDF0`、`CROUT` `$FD8E`、`CROUT1` `$FD8B`、`PRBYTE` `$FDDA`、`PRHEX` `$FDE3`、`PRNTAX` `$F941`、`PRNTX` `$F944`、`PRBLNK` `$F948`、`PRBL2` `$F94A` |
| 畫面與視窗 | `HOME` `$FC58`、`CLREOP` `$FC42`、`CLREOL` `$FC9C`、`VTAB` `$FC22`、`TABV` `$FB5B`、`BASCALC` `$FBC1`、`SETINV` `$FE80`、`SETNORM` `$FE84`、`INIT` `$FB2F`、`SETTXT` `$FB39`、`SETGR` `$FB40` |
| 鍵盤輸入 | `RDKEY` `$FD0C`、`KEYIN` `$FD1B`、`RDCHAR` `$FD35`、`GETLN` `$FD6A`（讀入 `$0200`，長度放 `X`）、`GETLNZ` `$FD67`、`GETLN1` `$FD6F`、`SETKBD` `$FE89`、`SETVID` `$FE93`（接受呼叫但不做事） |
| 聲音與延遲 | `BELL` `$FF3A`、`BELL1` `$FBDD`、`WAIT` `$FCA8` |
| 低解析度繪圖 | `PLOT` `$F800`、`HLINE` `$F819`、`VLINE` `$F828`、`CLRSCR` `$F832`、`CLRTOP` `$F836`、`SETCOL` `$F864`、`SCRN` `$F871` |
| 高解析度繪圖（Applesoft） | `HGR` `$F3E2`、`HGR2` `$F3D8`、`HCLR` `$F3F2`、`BKGND` `$F3F6`、`HPOSN` `$F411`、`HPLOT` `$F457`、`HLIN` `$F53A`、`HCOLOR` `$F6EC` |
| 離開／重置 | `MON` `$FF65`、`MONZ` `$FF69`、`OLDRST` `$FF59`（進入 `*`）；`$03D0`、`$03D3`、`$E003`（回 BASIC 保留程式）；`$E000`（回 BASIC 並清空程式） |

若執行到 `BRK` 或跳進其他未實作的 `$C000–$FFFF` 位址，會照真機 `BRK` 行為印出位址與暫存器、發出嗶聲並停在 Monitor 的 `*`。無窮迴圈的機器碼可按 `Ctrl-C` 停下（真機需按 `RESET`）。

## DOS 3.3 與 Integer BASIC

```
]SAVE MINE  ]LOAD MINE  ]RUN MINE   存於瀏覽器 localStorage
]LOCK MINE  ]UNLOCK MINE            切換 CATALOG 前方的 *；鎖定檔案拒絕 SAVE／DELETE
]RENAME MINE,YOURS  ]DELETE YOURS   改成已存在的檔名會顯示 FILE LOCKED
]VERIFY HELLO                       檔案不存在時印出 FILE NOT FOUND
]INIT HELLO,V12                     抹除已存檔案、設定磁片編號（1–254）並存下目前程式
]INT                                切換至 Integer BASIC（> 提示字元，16 位元整數）
>FP                                 切回 Applesoft（] 提示字元）
]MON C,I  ]NOMON C,I                回顯 DOS 指令（C）與從檔案讀入的內容（I）
]10 PRINT CHR$(4);"CATALOG"         在程式裡用 Ctrl-D 送出 DOS 指令
```

磁片容量上限為 560 磁區（同 140 KB 的 5.25 吋 DOS 3.3 軟碟）。`CATALOG` 會標示 `A`（Applesoft）或 `I`（Integer BASIC），`LOAD` / `RUN` 會依檔案型態自動切換語言。Integer BASIC 限制數值範圍在 `-32767..32767`（溢位印 `*** >32767 ERR`）、除法無條件捨去小數，且 `RND(N)` 回傳 `0..N-1`。`INPUT` 照 Integer BASIC ROM 的做法：提示文字後面用逗號（`INPUT "WHO",W$`），只有數字會顯示 `?`，字串整行照收，數字打錯會印出錯誤訊息和 `RETYPE LINE`。和 Apple ][ 的 ROM 一樣，字串用切片來取和組（`DIM A$(10)` 設最長長度，`A$(2,4)`、`A$(4)`，`A$(3)="CD"` 接在後面，超過長度印 `*** STR OVFL ERR`）；`IF ... THEN` 條件不成立時只跳過 `THEN` 後面那一句；`TAB 5` 可以單獨當一句；逗號每 8 欄分一區；`ASC` 傳回帶最高位元的碼（`H` 是 `200`）；`MOD` 的正負號看兩邊；`POP` 丟掉一層 `GOSUB`，`DEL 20,30` 刪掉一段行號；錯誤訊息也是它自己的（`BAD BRANCH`、`BAD RETURN`、`BAD NEXT`、`16 GOSUBS`、`16 FORS`）。除錯指令也照當年運作：`TRACE` 在每一行開始時印 `#10 #20 …`，`DSP A` 在 `A` 每次改變時印 `#20 A=5`（`NO TRACE`、`NO DSP A` 關掉），`CLR` 清掉變數但保留程式，`Ctrl-C` 停下出現 `STOPPED AT` 後打 `CON` 會接著執行。規矩也和當年一樣嚴：字串要先 `DIM A$(n)` 才能放東西（否則 `*** STR OVFL ERR`），程式要執行到 `END`（否則 `*** NO END ERR`），`LIST` 的行號靠右對齊 5 格。它的 `>` 出現前也會先換行（ROM 的 `$E2B3`），所以有印出東西的那一行後面會空一列；打進程式的行和錯誤訊息後面則不會。磁片錯誤訊息比照 DOS 3.3 不加前導 `?` 與 `ERROR`（例如直接印 `FILE LOCKED`、`FILE NOT FOUND`）。

### 真的磁片映像檔

把 DOS 3.3 磁片映像檔（`.dsk`、`.do`，或 ProDOS 磁區順序的 `.po`）拖進頁面，就等於放進磁碟機；在提示字元下會自動列出目錄。`dsk.js` 讀取 VTOC、目錄和每個檔案的磁軌／磁區清單，並照兩種 BASIC 的 `LIST` 還原方式，把 Applesoft（`A`）和 Integer BASIC（`I`）檔從 ROM 的 token 還原成文字，所以 `RUN NAME`、`LOAD NAME`（可加 `,S6,D1`）都能用，並自動切換到該檔的 BASIC。`BLOAD NAME` 把 `B` 檔的內容放到它當初存檔的位址（可用 `,A$2000`、`,L$100` 指定位址和長度），`BRUN NAME` 載入後直接跳過去執行：直接打的話，機器碼 `RTS` 後回到提示字元；從程式裡（`PRINT CHR$(4);"BRUN NAME"`）執行的話，程式會接著跑下去。磁片是防寫的（`SAVE`、`BSAVE`、`DELETE`、`LOCK`、`RENAME`、`INIT` 會印 `WRITE PROTECTED`）；`T` 檔照 DOS 的方式由程式讀取：`OPEN NAME`（加 `,L` 為隨機存取）與 `READ NAME`（可加 `,R`、`,B`）之後，`INPUT` 和 `GET` 改從檔案讀，直到下一個 DOS 指令為止（單獨一行 `PRINT D$` 即可結束）；讀過檔尾會關閉檔案並印 `END OF DATA`（`ONERR GOTO` 收到的錯誤碼是 5）。跟 DOS 3.3 一樣，`READ` 遇到還沒開的檔案會自己開。想看磁片上的 `README` 這類文字檔，可以打：

```
]10 D$ = CHR$(4): PRINT D$;"OPEN README": PRINT D$;"READ README"
]20 GET C$: PRINT C$;: GOTO 20
]RUN
```

在提示字元下直接打 `OPEN`、`READ` 會印 `NOT DIRECT COMMAND`；`WRITE`、`APPEND` 與開新檔會印 `WRITE PROTECTED`。要從磁片開機，跟真機一樣：放入磁片後按 `RESET`（Ctrl-Open-Apple-Reset），畫面清空、磁碟機燈亮一下，接著執行磁片上的 `HELLO`（沒有 `HELLO` 的磁片會改為列出目錄）。在提示字元下打 `PR#6` 也一樣，只是不重新開機。磁碟機下方的 **⏏ EJECT** 可以退片，退片後再按 `RESET` 就回到 System Master。140 KB 的 ProDOS 磁片（1984 年才有，比這台機器晚一年）也讀得進來，當成 DOS 3.3 的磁片處理：檔案（子目錄裡的列成 `目錄/檔名`）用 DOS 的格式列出（`BAS` 顯示為 `A`、`INT` 為 `I`、`BIN` 為 `B` 並帶載入位址、`TXT` 為 `T`，其餘為 `S`），所以 `RUN`、`BRUN` 都能用；但不模擬 ProDOS 本身（開機選單、`CAT`、`/VOLUME/` 路徑）。兩者都不是的檔案會印 `I/O ERROR`，磁碟機裡的磁片不變。用到本機未模擬的 ROM 常式、軟開關或 DOS 內部的程式（或機器碼），不會跟當年一樣執行；檔案不會上傳到任何地方，網頁也不附任何磁片映像檔。

`.woz` 映像（WOZ 1 或 2，也就是 Applesauce 與 [woz-a-day](https://archive.org/details/wozaday) 收藏使用的格式）保存的是原版磁片經過讀寫頭時的每一個位元，連拷貝保護也一起保存，所以用的是另一種方式：不讀它的檔案，而是按 `RESET` 像真機一樣開機。`woz.js` 讀出映像裡的磁軌，以及每個 1/4 軌位置下是哪一條磁軌的對照表；`diskii.js` 則在位元層級模擬插在 slot 6 的 Disk II 控制卡：步進馬達的四個相位磁鐵以半軌為單位移動讀寫頭（相鄰兩個同時通電時停在 1/4 軌），磁片以 1.0205 MHz 6502 每 4 個週期一個位元的速度轉過讀寫頭，資料鎖存器在 nibble 的最高位元進來後顯示它，並停留兩個 bit cell，和磁碟機的 sequencer 一樣。slot 的開機 ROM 不是用 Apple 的位元組，而是在 `basic.js` 裡實作，並遵守開機程式所依賴的行為（第 0 磁區讀到 `$800`、6-and-2 對照表在 `$36C`、`$C65C` 把第 `$41` 軌的第 `$3D` 磁區讀進 `($26)`）。之後就由磁片自己的程式讀取磁碟機。DOS 3.3 磁片的 DOS 載入後會接著啟動 Applesoft（`JMP $E000`），但這裡沒有 ROM，所以在那一跳由這裡的 DOS 指令接手：把磁片上的標準磁區按 DOS 的順序讀回來（`wozToDsk`），再執行 DOS 本來要下的開機指令：`RUN`、`BRUN` 或 `EXEC` 加檔名，取自 `INIT` 留在 `$9E42` 與 `$AA75` 的內容。同時裝好 DOS 的 page 3 向量和檔案緩衝區（由磁片上 DOS 自己的 `$A7D4` 建立），也照用磁片自己改過的指令名稱（《Centipede》的 DOS 把 `BRUN` 叫做 `BN`）。《Centipede》、《Xevious》、《Jungle Hunt》、《Crossfire》、《Ten Little Robots》都能這樣進到標題畫面（《Ten Little Robots》能進選單、玩各個小遊戲：它的 `& LOMEM:` 把選單程式搬到 `$6001`，之後 `RUN` 的程式也載入到那裡，因為 DOS 的 `LOAD` 本來就把程式放在 `TXTTAB`（`$67`）所指的位置；選單文字由它自己的機器碼畫在高解析畫面上，經由 DOS 3.3 替它保留在 `$AA53` 的輸出掛鉤）；《Montezuma's Revenge》也可以，但要先載入約 40 秒，因為 DOS 3.3 本來就大約每轉一圈才讀一個磁區。《Dig Dug》也可以：它的載入程式是 token 化的 BASIC，由 DOS 直接在 RAM 裡執行（先呼叫 `$D665` 的 `SETPTRS`，再跳 `$D7D2` 的 `NEWSTT`），這裡就把 RAM 裡的程式交給 JS BASIC 執行。13 磁區的 DOS 3.2.1 磁片也用同樣的方式讀取（5-and-3 解碼，開機指令和檔名照 DOS 3.2.1 在 RAM 裡的位置讀）：《Robotwar》能進到選單，選單上的功能都能用：編輯器、組譯、測試台、對戰、排程比賽。磁片有兩面的遊戲，在執行中選另一面的 `.woz` 就是翻面：磁碟機會換上新的片子，不會重開機（《Conan》在標題後顯示 `FLIP DISK AND PRESS ANY KEY`，換上 B 面後接著玩）。它的程式借用 Applesoft 的浮點運算常式（`$E2F2–$EFF1`：四則運算、`SQR`、`SIN`、`COS`、`RND`、印出數字），由 `floating-point.js` 實作，結果和 ROM 逐位元相同（已對照 IIe 的 ROM 驗證）；常式用到的數值（1、√2/2、正弦的多項式係數等）以精確的十進位值寫在程式裡，和公開的 Applesoft 反組譯資料一致。它用自己的程式（`CSW`）在戰場上印字，用 `DRAW`（`$F601`）畫機器人。其他呼叫 Applesoft ROM 裡這些與高解析繪圖以外常式的機器碼，仍會停在那裡。woz-a-day 的《Lode Runner》（1983）可以通過防拷開機，進到標題、示範和遊戲：先按 Ctrl-K 切換成鍵盤操作，再用 I J K L 移動、U O 挖洞。開機磁片執行時，整個鍵盤都交給它（包含 Ctrl 鍵與 Esc）；Chrome 會攔走部分 Ctrl 組合鍵（Ctrl-K、Ctrl-J），所以磁碟機下方另有 **CTRL + next key** 按鈕：點一下後按的下一個字母會以 Ctrl 鍵送出。磁碟機的 IN USE 燈會跟著馬達亮滅。磁片自己的程式寫入的內容會寫進它的位元（見〈[存檔](#存檔)〉）；經由這裡的 DOS 指令 `BSAVE` 覆寫磁片上已有的 B 檔（《Robotwar》就是這樣存機器人名稱），仍然只在退出磁片前有效。缺磁軌的映像在任何模擬器上都會失敗（同一張磁片換一份映像可能就能開：可以先用 [AppleWin](https://github.com/AppleWin/AppleWin) 試）。

### slot 1 的印表機

`PR#1` 之後，本來要顯示在螢幕上的東西改印到印表機，就像當年不回顯的印表機卡；`PR#0`（或 RESET）把螢幕換回來。程式太長不好看時，當年就是 `PR#1` 再 `LIST`，印在紙上看。左上角會出現一台 **PRINTER**，印表機接手時燈會亮，底下寫著 `ON LINE: PR#0 to stop`；按它可以捲動看印出來的內容、存成 `printout.txt`，或撕掉重來。

### 可以玩的磁片

左上角的 **DISKS** 按鈕列出在這裡能開機、能執行的磁片，按一下就從 Internet Archive 下載那片的 `.woz`（woz-a-day 的檔名都叫 `00playable.woz`），再拖到網頁上，或按 Disk II 選它，就會開始。下面的連結下載的是同樣的檔案。

- **學習：** [Number Munchers](https://archive.org/download/wozaday_Number_Munchers/00playable.woz), [Reader Rabbit](https://archive.org/download/wozaday_Reader_Rabbit_v10/00playable.woz), [Odell Lake](https://archive.org/download/wozaday_Odell_Lake_v10/00playable.woz), [Gertrude's Secrets](https://archive.org/download/wozaday_Gertrudes_Secrets_v12/00playable.woz), [Rocky's Boots](https://archive.org/download/wozaday_Rockys_Boots/00playable.woz), [Stickybear ABC](https://archive.org/download/a2woz_Stickybear_ABC_1982_Optimum_Resource/Stickybear_ABC_1982_Optimum_Resource.woz), [Stickybear Numbers](https://archive.org/download/a2woz_Stickybear_Numbers_1982_Optimum_Resource/Stickybear_Numbers_1982_Optimum_Resource.woz), [Galaxy Math](https://archive.org/download/a2woz_Galaxy_Math_1982_Random_House/Galaxy_Math_1982_Random_House.woz), [Math Man](https://archive.org/download/a2woz_Math_Man_1984_Scholastic/Math_Man_1984_Scholastic.woz), [Music Games](https://archive.org/download/a2woz_Music_Games_1982_Sams_Software/Music_Games_1982_Sams_Software.woz), [Ten Little Robots](https://archive.org/download/a2woz_Ten_Little_Robots_1983_Unicorn_Software/Ten_Little_Robots_1983_Unicorn_Software.woz)。
- **文字冒險**（打英文指令玩；存檔存在存檔片上，見〈[存檔](#存檔)〉）：[Zork I](https://archive.org/download/wozaday_Zork_I_r88_K/00playable.woz), [The Hitchhiker's Guide to the Galaxy](https://archive.org/download/wozaday_The_Hitchhikers_Guide_to_the_Galaxy_r56/00playable.woz), [Cranston Manor](https://archive.org/download/wozaday_Cranston_Manor/00playable.woz), [Transylvania](https://archive.org/download/wozaday_Transylvania_1982/00playable.woz)。
- **遊戲：** [Pac-Man](https://archive.org/download/wozaday_Pac_Man/00playable.woz), [Mystery House](https://archive.org/download/online-mystery-house-a2-ph/software/Mystery%20House%20-%20Disk%201%2C%20Side%20A.woz), [BurgerTime](https://archive.org/download/wozaday_BurgerTime/00playable.woz), [Joust](https://archive.org/download/wozaday_Joust/00playable.woz), [Moon Patrol](https://archive.org/download/wozaday_Moon_Patrol/00playable.woz), [Miner 2049er](https://archive.org/download/wozaday_Miner_2049er/00playable.woz), [Boulder Dash](https://archive.org/download/wozaday_Boulder_Dash/00playable.woz), [Apple Panic](https://archive.org/download/wozaday_Apple_Panic/00playable.woz), [Drol](https://archive.org/download/wozaday_Drol/00playable.woz), [Apple Galaxian](https://archive.org/download/wozaday_Apple_Galaxian/00playable.woz), [David's Midnight Magic](https://archive.org/download/wozaday_Davids_Midnight_Magic/00playable.woz), [One on One](https://archive.org/download/wozaday_One_on_One/00playable.woz), [Archon](https://archive.org/download/wozaday_Archon/00playable.woz), [Swashbuckler](https://archive.org/download/wozaday_Swashbuckler/00playable.woz), [Sargon II](https://archive.org/download/wozaday_Sargon_II/00playable.woz), [Lode Runner](https://archive.org/download/wozaday_Lode_Runner/00playable.woz), [Karateka](https://archive.org/download/wozaday_Karateka/00playable.woz), [Frogger](https://archive.org/download/wozaday_Frogger/00playable.woz), [Donkey Kong](https://archive.org/download/wozaday_Donkey_Kong/00playable.woz), [Ms. Pac-Man](https://archive.org/download/wozaday_Ms_Pac_Man/00playable.woz), [Dig Dug](https://archive.org/download/a2woz_Dig_Dug/Dig_Dug.woz), [Centipede](https://archive.org/download/a2woz_Centipede/Centipede.woz), [Hard Hat Mack](https://archive.org/download/wozaday_Hard_Hat_Mack/00playable.woz), [Snack Attack](https://archive.org/download/wozaday_Snack_Attack/00playable.woz), [Lock 'n' Chase](https://archive.org/download/a2woz_Lock_N_Chase/Lock_N_Chase.woz), [Jungle Hunt](https://archive.org/download/a2woz_Jungle_Hunt/Jungle_Hunt.woz), [Apple Stellar Invaders](https://archive.org/download/wozaday_Apple_Stellar_Invaders/00playable.woz), [Space Raiders](https://archive.org/download/a2woz_Space_Raiders_1983_General_Masters/Space_Raiders_1983_General_Masters.woz), [Cannonball Blitz](https://archive.org/download/a2woz_Cannonball_Blitz_1982_On-Line_Systems/Cannonball_Blitz_1982_On-Line_Systems.woz), [Crossfire](https://archive.org/download/wozaday_Crossfire/00playable.woz), [Snake Byte](https://archive.org/download/wozaday_Snake_Byte/00playable.woz), [Rescue Raiders](https://archive.org/download/wozaday_Rescue_Raiders/00playable.woz), [Xevious](https://archive.org/download/a2woz_Xevious/Xevious.woz), [Battlezone](https://archive.org/download/a2woz_Battlezone/Battlezone.woz), [Ghostbusters](https://archive.org/download/a2woz_Ghostbusters_1984_Activision/Ghostbusters_1984_Activision.woz), [Robotwar](https://archive.org/download/wozaday_Robotwar/00playable.woz), [Conan](https://archive.org/download/wozaday_Conan/00playable.woz)（遊戲要求換面時用 [B 面](https://archive.org/download/wozaday_Conan/Conan%20%28woz-a-day%20collection%29.zip/Conan%20%28woz-a-day%20collection%29%2FConan%20side%20B.woz)）。

### 存檔

`.woz` 磁片可以寫入：Disk II 照磁碟機 sequencer 的方式逐位元寫入，遊戲存的東西會寫進磁碟機裡那張磁片的位元。放進 `.woz` 之後，磁碟機下方會出現兩個按鈕：

- **SAVE DISK**：換上一張空白存檔片（格式和 DOS 3.3 `INIT` 過的一樣）；再按一次（這時顯示 **STORY DISK**）把遊戲片換回來。遊戲在等按鍵時，畫面上若出現 `INSERT SAVE DISK`（或 `INSERT STORY DISK`、`GAME DISK`），會自動換片：等上方的訊息出現再按 Return。每個遊戲有自己的存檔片，不同遊戲的存檔不會互相覆蓋。
- **DOWNLOAD .WOZ**：把磁碟機裡的磁片（含寫入的內容）下載成以遊戲檔名命名的 `.woz` 檔（woz-a-day 的檔案都叫 `00playable.woz`，所以遊戲片是 `00playable-saved.woz`，存檔片是 `00playable-save-disk.woz`），可以備份，或拿到其他模擬器開。下載的磁片之後再放進磁碟機，會被當成遊戲片：目前還沒辦法把它放回去當存檔片。

遊戲關掉磁碟機馬達後，寫入的內容會保存在這個瀏覽器裡（IndexedDB）；換片、退片或重新載入前也會先保存。存在存檔片上的遊戲，下次按 SAVE DISK 換上存檔片時，存檔還在上面。寫入遊戲片本身的遊戲，之後再選同一個 `.woz` 檔時，會問要**繼續**存檔的進度還是**重新開始**（重新開始會丟掉保存的遊戲片，存檔片保留）。防寫的磁片寫不進去：遊戲自己的磁碟程式通常會先檢查防寫開關，自己顯示錯誤（DOS 的 `WRITE PROTECTED`）；不檢查就寫入的程式，畫面上會提示改按 SAVE DISK。瀏覽器無法保存時（無痕視窗、空間不足）也會提示，請改用 DOWNLOAD .WOZ。在瀏覽器清除這個網站的資料，保存的磁片也會一起清掉。

### 去哪裡找老程式

1. **David Ahl《BASIC Computer Games》系列：** 收錄 *Hamurabi*、*Super Star Trek* 等打字輸入遊戲的《BASIC Computer Games》（1978）與續集《More BASIC Computer Games》、《Big Computer Games》可在 [atariarchives.org](https://www.atariarchives.org/basicgames/) 線上閱讀；純文字 `.bas` 原始碼亦收錄於 [Vintage BASIC](http://www.vintage-basic.net/games.html)（HTTP）與 GitHub 的 [`coding-horror/basic-computer-games`](https://github.com/coding-horror/basic-computer-games)。這些程式是寫給早期各種微電腦通用的 BASIC，幾乎不用 `POKE`，很適合直接跑在這套直譯器上——可以整段複製多行程式清單，直接貼到提示字元，畫面會自動逐行輸入（清單裡若有 `RUN`、`NEW`、`HOME`，會等它執行完再送下一行；按 Ctrl-C 或 Esc 可放棄剩下的行）。只有一行的貼上則留在輸入框，可以先編輯再按 Enter。Ahl 已於 2022 年 6 月將自己撰寫的所有文章、書籍與軟體釋出至公眾領域（見 [Adafruit 報導](https://blog.adafruit.com/2022/06/16/david-ahl-places-all-his-classic-computing-publications-into-the-public-domain/)與[維基百科](https://en.wikipedia.org/wiki/David_H._Ahl)），但書中有不少遊戲是其他作者投稿的，轉散佈前仍請先確認原作者授權。
2. **《Nibble》雜誌（1980–1992）：** 專門面向 Apple II 愛好者的雜誌程式，大量使用 `POKE` 搭配 `CALL`、`DATA` 機器碼載入與高解析度 shape table，適合用來測試本機的 6502 核心與 ROM 進入點。網際網路檔案館（Internet Archive）保存了《[*Nibble Express*](https://archive.org/details/nibbleexpress0000unse)》合訂本掃描檔與各期隨刊 `.dsk` 磁片映像（例如 [`nibbledisks_nib18`](https://archive.org/details/nibbledisks_nib18)），Asimov 的 `images/publications/nibble/` 目錄下亦找得到。
3. **《COMPUTE!》系列：** 網際網路檔案館收錄了《[*Compute!'s First Book of Apple*](https://archive.org/details/Computes_First_Book_of_Apple)》等書刊掃描檔，Apple II 檔案庫與復古電腦論壇上也有愛好者將書中打字遊戲整理成的 `.dsk` 磁片映像。
4. **Asimov Apple II 檔案庫：** 歷史悠久的 Apple II 收藏庫（`ftp.apple.asimov.net`，HTTPS 鏡像見 [apple2.org.za](https://mirrors.apple2.org.za/ftp.apple.asimov.net/)，網際網路檔案館亦有完整快照如 [`asimov_apple_archive_2016_07`](https://archive.org/details/asimov_apple_archive_2016_07)），`images/` 目錄下保存了數以萬計的檔案與 `.dsk`／`.po` 磁片映像。把 `.dsk` 放進 Disk II 磁碟機後輸入 `CATALOG` 即可，DOS 3.3 與 ProDOS 磁片都讀得進來；有自己的載入程式或防拷的軟體，則要改用原版磁片的 `.woz` 映像（見下文「已知限制」）。

## 為什麼鎖定在 1983 年

這套軟硬體對準的是 **1983 年初（Apple II Plus 到早期 Apple IIe）**，而非 1977 年首發機或 1984 年後的 ProDOS：

- **晚於 1977 無軟碟機時期：** 1977 年 6 月上市的初代 Apple II 沒有軟碟機與 DOS，開機畫面是未初始化的 VRAM 亂碼，需按 `RESET` 進 `*` Monitor、再按 `Ctrl-B` 進 Integer BASIC（`>`），以卡式錄音帶 `LOAD`/`SAVE`。開機自動清畫面印出 `APPLE ][` 與內建浮點數 Applesoft（`]`），始於 1979 年 Apple II Plus 的 Autostart ROM。
- **屬於 DOS 3.3（1980–1983），早於 ProDOS（1984）：** 1983 年 1 月上市的 Apple IIe 隨附的仍是 **January 1, 1983 版 DOS 3.3 System Master**（ProDOS 到 1984 年 1 月才正式普及）。冷開機會跑完約 6.2 秒的對應流程：DRAM 通電亂碼、Autostart 在第 1 列印出 `APPLE ][` 且左下角第 24 列顯示 `]` 等待 Disk II 歸零與讀取 DOS／VTOC、`HELLO` 印出 `DOS VERSION 3.3  SYSTEM MASTER` 與 `JANUARY 1, 1983`、`LOADER.OBJ0` 在第 10 列顯示 `LOADING INTEGER BASIC INTO MEMORY`，最後由 `VTAB 10 : CALL -958` 覆寫成版權列與反白（`INVERSE`）的 `BE SURE CAPS LOCK IS DOWN`。`CATALOG` 採用 DOS 3.3 的 `DISK VOLUME 254` 與 `*A 004` 磁區格式，而非 ProDOS 的 `/VOLUME` 路徑與 `CAT` 表格。
- **1983 Apple Monitor II（A2M2010）外殼：** 3D 模型依 1983 年原廠 12 吋單色綠幕比例（`37 × 27 cm`）建模——淺米色方正外殼、內縮可微仰的深咖啡色內框、右上角自鎖式電源鍵與綠色指示燈，背面則有階梯狀深褐色映像管護蓋、散熱百葉孔、三顆畫面微調旋鈕、三孔 AC 電源座與 RCA 複合視訊端子。

## 已知限制

- **瀏覽器支援：** 依賴 `html-in-canvas` + WebGPU（Chrome 158+ / Edge），Firefox 與 Safari 目前無法顯示畫面。
- **手機在背景時 GPU 被收走：** Android 可能在網頁進入背景時收走它的 GPU（例如開啟磁碟機的檔案選擇器時），回到網頁後螢幕會一片空白。這時網頁會自動重新載入，並把原本在磁碟機裡、或剛選好的磁片放回去；尚未存檔的 BASIC 程式或玩到一半的遊戲則會遺失（遊戲已存進磁片的內容會在重新載入前保存）。
- **不含原廠 ROM：** 讀取 `$D000–$FFFF` 除硬體向量、`$FBC0` 與 IIe 識別位元組（`$FBB3 = 6`）外皆回傳 `0`，寫入 ROM 會被忽略。依賴 Applesoft 內部變數表或零頁結構的副程式（如 `USR`、`CALL` 傳參）、卡帶介面與其餘未列出的 ROM 位址均未實作。把 ROM 當資料讀、或拿 ROM 來執行的磁片開不起來，而且光有 ROM 的位元組也不夠：《Choplifter》會把整段 `$D000–$FFFF` 複製到 language card，逐位元組比對 `$F800–$FFF9` 和每個 slot 的 256 bytes，執行複製過去的程式碼，再切到 IIe 內建的 `$C100` ROM（`$C007`）執行那裡的常式；《Star Dance》會把 Disk II 的開機 PROM 複製到 `$8600`，改掉其中幾個位元組再執行；《Cannonball Blitz》會把 `$F800–$FFFF` 加總，沒有真正的總和就會出錯。
- **BASIC 程式是從 JS 結構執行，不是從 RAM 裡的 token：** 程式行與變數從 JS 結構執行，因此無法用 `POKE` 自我修改 BASIC 程式碼。Applesoft 程式（打的或載入的）也會照 IIe ROM 把 token 放在 `$801`，變數、陣列與字串排在後面（整數、多維與字串陣列、`DEF FN`、留在程式裡的字串都照 ROM），所以 `FRE(0)` 算的是真正剩下的空間，空間不夠時先整理字串，`?OUT OF MEMORY ERROR` 也出現在 ROM 會出現的地方，而且記憶體維持原狀。從磁片映像載入的程式，其位元組也會放到 ROM 原本放的位置（Applesoft 在 `$801`，Integer BASIC 在 `HIMEM` `$9600` 正下方），並設好指標（`TXTTAB`/`PRGEND`、`PP`/`HIMEM`），所以會 `PEEK` 自己內容的程式（例如把機器碼藏在程式裡）找得到；`INT` 與 `FP` 也會把 `HIMEM` 設在 DOS 下方的 `$9600`。
- **6502 簡化部分：** 105 個未公開（undocumented）opcode 照 NMOS 6502 的實際行為執行，以 AppleWin 為準（Choplifter 的開機程式就用到它們），不過 Monitor 的 `L` 仍和真機一樣把它們列成 `???`；未模擬硬體 IRQ/NMI 中斷線與掃描線週期級別的 beam racing（畫面中段切換軟開關）。
- **彩色電視的解碼：** 半點就是以 14.318 MHz 取樣的訊號，每個 3.58 MHz 色彩副載波週期 4 個取樣。在桌機上，**COLOR** 照電視的方式濾波：亮度經過在副載波頻率有零點的 5 點陷波濾波器，色差在兩個軸上解調，並低通到約 0.6 MHz（大多數電視兩軸都用這個頻寬，而不是廣播規格中 I、Q 的 1.3 與 0.4 MHz），最後用一個對 16 種穩定排列擬合 [Robert Munafo 的 RGB 值](https://mrob.com/pub/xapple2/colors.html) 的矩陣轉成 RGB（平均誤差約 9/255，最大 33）。手機（粗略指標裝置）則讓每個半點取周圍 4 個半點的排列對應的顏色，沒有暈開；`?signal=1` 或 `?signal=0` 可以指定用哪一種。文字是白色，對應 IIe 在文字模式關掉色彩同步訊號；混合模式下方的文字沒有真機電視上的彩色邊，也沒有畫出蔭罩，外殼仍是只能顯示綠色的 Monitor II。彩色管的 P22 磷光只保留 30 ms 的快速衰減，沒有綠幕的長餘輝。
- **`.dsk` 是高階磁片模擬：** DOS 磁片映像只讀出其中的檔案（見上文），不是逐磁區執行（只有 `.woz` 映像會在位元層級經過 Disk II，磁片自己的程式可以寫入）：無 `$B7B5` RWTS 介面、無法 `BSAVE` 到內建磁片、無法寫入 DOS 文字檔（`WRITE` / `APPEND`；磁片映像上的檔案可以 `OPEN`、`READ`）；`INIT` 會抹除這個瀏覽器裡存的所有檔案（含已鎖定的），設定磁片編號，並把目前程式存成開機程式；內建程式不受影響。
- **觸控點擊投影誤差：** `updateElementGeometry()` 只接受單一投影矩陣；滑鼠與觸控筆懸停時會即時追蹤曲面切平面（誤差小於 1 px），手指觸控因無事前懸停，第一次點擊改用面板平均深度平面（正面誤差最多約 16 表單像素，最斜視角約 35 像素）。
- **Web Audio 自動播放限制：** 瀏覽器在首次點擊或按鍵前會靜音音訊，因此剛打開網頁的第一次開機不會出聲；點 `RESET`、按螢幕電源鍵或輸入 `PR#6` 即可聽見開機嗶聲與軟碟機步進聲。

## 檔案結構

| 檔案 | 用途 |
|---|---|
| `index.html` | 頁面本身：版面與 CSS、System Master 開機流程、鍵盤與貼上、磁碟機，並把下列模組接在一起 |
| `crt.js` | Three.js WebGPU 場景、html-in-canvas 上傳、磷光殘影、在 GPU 上把圖形疊到畫面、TSL CRT shader、電源開關、切平面點擊投影 |
| `monitor-ii.js` | 以 three.js 建出的 Apple Monitor II 外殼：1R 映像管的弧面、面框、電源鈕與指示燈 |
| `signal.js` | 把圖形點陣轉成顏色：綠色或琥珀色、彩色電視的查表法，以及完整的複合訊號解碼（不碰 DOM，可在 Node 裡測試） |
| `graphics.js` | 把 lo-res、hi-res 畫到 GPU 材質；加 `?gpugfx=0` 時改畫到畫面裡的 `<img>` |
| `sound.js` | Web Audio：開機聲、喇叭聲與嗶聲 |
| `joystick.js` | 滑鼠當搖桿旋鈕，遊戲手把當搖桿 |
| `modem.js` | Hayes 1200 baud 數據機：AT 指令、撥號、`+++`、1200 baud 出字速度；555-1983 透過 WebSocket 連到 BBS |
| `status.js` | 除錯面板，以及瀏覽器無法繪製畫面時的提示 |
| `basic.js` | Applesoft / Integer BASIC 直譯器、64 KB 記憶體映射、繪圖轉譯、System Monitor、ROM 攔截與 DOS 3.3 指令 |
| `floating-point.js` | 給呼叫 Applesoft 浮點運算常式（`$E2F2–$EFF1`）的機器碼使用，結果和 ROM 逐位元相同，也含這些常式用到的 ROM 數值 |
| `cpu6502.js` | 計時週期的 NMOS 6502 核心與 6502 反組譯器 |
| `disk.js` | 磁片內建 BASIC 程式（`HELLO`、`GUESS`、`ORCHARD`、`ROCKET`、`TUNE`、`MOONDROP`） |
| `dsk.js` | DOS 3.3 磁片映像：目錄、磁軌／磁區清單、Applesoft 與 Integer BASIC 的 token 表及還原 |
| `woz.js` | WOZ 1 / WOZ 2 磁片映像：各磁軌的位元與 1/4 軌對照表；把磁片寫回 WOZ 2、空白的 DOS 3.3 存檔片 |
| `diskii.js` | 位元層級的 slot 6 Disk II 控制卡：步進馬達相位、馬達、資料鎖存器時序、寫入模式 |
| `saves.js` | 遊戲寫過的磁片，以檔名、大小與 CRC-32 為鍵保存在瀏覽器的 IndexedDB |
| `dot5x7.woff2` | 含掃描線間隙的 7 × 8 字元格內 5 × 7 點陣字型，由 `make-font.py` 產生（`pip install fonttools brotli`） |
| `scripts/stamp.mjs` | `npm run stamp`：計算頁面所有自有 `.js` 模組的雜湊值寫入 `index.html` 的 import map 以更新快取；`npm test` 會檢查是否同步 |
| `test/` | `npm test`（Node 20+）：直譯器、繪圖、DOS 與 Monitor 測試，自動玩完每個內建遊戲，並執行 [Klaus Dormann 的 6502 功能測試與十進位測試](https://github.com/Klaus2m5/6502_65C02_functional_tests)（因採 GPL-3.0 授權不收入 repo，首次執行時下載至 `test/.cache/`，離線時自動略過；十進位測試只有原始碼，所以測試檔裡附了一個小型組譯器） |

本專案自 [threejs-html-in-canvas](https://github.com/ianTPE/threejs-html-in-canvas) 獨立出來，曲面螢幕最早是那邊的實驗。

## 授權

MIT

Apple 與 Apple ][ 為 Apple Inc. 的商標。本專案與 Apple 無關，亦未經 Apple 認可；開機畫面字樣僅為向啟發本專案的機器致敬。字型、直譯器、CPU 核心與內建遊戲皆從頭自製，未使用任何 Apple 的 ROM 或素材。

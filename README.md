# Apple ][ CRT

[繁體中文](README.zh-TW.md)

An Apple ][-style BASIC running on a curved green-phosphor CRT in the browser.
The screen is a real HTML form (typing, selection, focus and the caret are the
browser's own), drawn into a WebGPU texture with
[html-in-canvas](https://github.com/WICG/html-in-canvas) and bent onto a
pillow-shaped glass faceplate with three.js. Clicks on the curved glass land on
the right character.

**Try it: https://iantpe.github.io/apple2-crt/**

## Browsers

html-in-canvas with WebGPU: Chrome 158+ and the latest Edge, desktop and
Android. Not available in Safari / iOS or Firefox yet; there the page says so
and the screen stays blank.

## Run

Or run it locally with any static file server, since the page uses ES modules:

```sh
python3 -m http.server 8000     # or: npm start
# open http://localhost:8000/
```

## New to the Apple II?

A 1983 computer has no mouse, windows or icons. After it starts up there is only
text: you type a line, press Enter, and the computer answers in text. That's all
there is to it; type along with the steps below.

**1. Let it boot.** The floppy drive reads for about 6 seconds, then stops at:

```
]█
```

`]` is the prompt, meaning "ready, give me a command", and the blinking block
is the cursor. Click the screen and type. Lowercase turns into capitals, because
the computers of the time only knew capital letters.

**2. Use it as a calculator.** Type `PRINT 2+3` and Enter; it answers `5`.
`PRINT` can be shortened to `?`, as in `? 10*7`. Multiply is `*`, divide is `/`.

**3. Play a game.** `CATALOG` lists the programs on the disk; `RUN GUESS` starts
the number game. At `YOUR GUESS?` type a number and Enter. Ctrl-C or Esc quits.

**4. Write your first program.** A line that starts with a number isn't run at
once; it's kept as part of the program, which runs in line-number order:

```
]NEW
]10 INPUT "WHAT IS YOUR NAME? ";N$
]20 PRINT "HELLO, ";N$;"!"
]RUN
WHAT IS YOUR NAME? ANNA
HELLO, ANNA!
```

`NEW` clears the old program, `INPUT` waits for typing and keeps it in the
variable `N$` (`$` means it holds text), and `RUN` starts it. `LIST` shows the
program. To change a line, type it again with the same number; type just the
number (`20`) to delete it. Numbering by tens leaves room to add lines between.

**5. Make it repeat.** Add `30 GOTO 20` and `RUN`: line 30 jumps back to line
20, so it prints forever. That's a loop. Ctrl-C stops it with `BREAK IN 30`,
the line it stopped at.

**6. Keep it.** `SAVE NAME` puts the program on the disk (really, in this
browser), and `CATALOG` now lists `NAME`. Next visit, `RUN NAME` brings it back.

**7. Draw.** `GR` turns most of the screen into big blocks for drawing:

```
]GR
]COLOR= 15
]HLIN 5,34 AT 5
]VLIN 5,35 AT 20
]NEW
]10 FOR I = 0 TO 15: COLOR= I: PLOT I * 2 + 4, 30: NEXT
]RUN
```

`HLIN` draws across, `VLIN` down, and `PLOT` one block; across goes 0–39, down
0–39. The screen here is green only, so the 16 colours show as stripes of
different brightness. `TEXT` brings the full text screen back.

**Mistakes are fine.** `?SYNTAX ERROR` only means "I don't understand", as when
`PRINT` is typed `PRNT`. Text needs double quotes: `PRINT HELLO` prints `0`,
because HELLO is taken as a variable with nothing in it yet. If you're stuck,
the `RESET` button at the top right reboots; saved programs stay.

## Using it

```
]CATALOG           list the programs on the disk
]RUN GUESS         load and run one
]LIST              show the program in memory (HELLO after boot)
]10 PRINT "HI"     add or replace a line;  ]10  deletes it
]SAVE MINE         save to this browser (localStorage)
]PR#6              reboot the DOS 3.3 System Master disk
]VERSION           which copy of the page this is (after an update, reload until it changes)
]HELP
```

Ctrl-C or Esc stops a running program. ↑ / ↓ recall earlier commands. Drag
outside the text to orbit 360° around the cabinet and rear CRT housing; the
top-right button triggers a cold
`RESET` (like `Ctrl-Open-Apple-Reset`, with the 1 kHz speaker beep and Disk II
Track-0 stepper chatter), and the latching power button on the upper-right bezel
switches only the monitor on and off: the Apple II keeps running behind a dark tube.

### Games on the disk

All written for this project.

| Program | |
|---|---|
| `GUESS` | find a number from 1 to 100 in 7 tries |
| `ORCHARD` | run an apple farm for 8 years: weather, prices, when to sell and plant |
| `ROCKET` | steer a rocket through the stars with the mouse: `XDRAW` animation |
| `TUNE` | a scale played by a small 6502 routine, as magazine listings did |
| `MOONDROP` | burn fuel in 5-second turns and touch down under 5 m/s |

### The BASIC

`PRINT` (`;` `,` `TAB()` `SPC()`), `INPUT`, `GET`, `LET`, `IF … THEN`, `GOTO`,
`GOSUB` / `RETURN`, `ON … GOTO` / `ON … GOSUB`, `FOR … TO … STEP` / `NEXT`, `END`,
`STOP`, `REM`; arrays with `DIM` (up to `A(10)` without one); `READ` / `DATA` /
`RESTORE`; `DEF FN`; `HOME`, `VTAB`, `HTAB`, `INVERSE`, `FLASH`, `NORMAL`, `TEXT`,
`SPEED=`, `CALL`, `CLEAR`; numbers and string variables (`A$`); `AND OR NOT`, `^`, `MOD`;
`RND INT ABS SGN SQR SIN COS TAN ATN LOG EXP LEN VAL ASC STR$ CHR$ LEFT$ RIGHT$ MID$ POS FRE`.
`CHR$(7)` and `CALL -198` beep the speaker; `CALL -936` clears the screen,
`CALL -958` clears below the cursor and `CALL -868` the rest of its row;
`CALL 62450` clears the hi-res page and `CALL 62454` fills it with the `HCOLOR=`.

`VTAB` and `HTAB` move the cursor anywhere on the 24 × 40 screen, and what is
printed there overwrites what was, as on the machine. `GET` takes one key
without Enter or echo, for games that react at once; the arrow keys give
`CHR$(8)`, `CHR$(21)`, `CHR$(11)` and `CHR$(10)`.

Low-resolution graphics: `GR` turns the top of the screen into 40 × 40 blocks
(`PLOT` takes rows 0–47; 40–47 sit under the 4 rows of text left at the
bottom), `COLOR=` 0–15, `PLOT X,Y`, `HLIN X1,X2 AT Y`, `VLIN Y1,Y2 AT X`,
`SCRN(X,Y)` reads a block back, and `TEXT` returns to the full text screen.
The Monitor II is green only, and shows the 16 colours as the real one did:
each colour's 4-bit pattern repeats along the row a bit per half dot, so they
come out as 16 textures of stripes, from black (0) through grey (5, 10) to
solid (15).

High-resolution graphics: `HGR` shows page 1, 280 × 160 dots over 4 rows of
text; `HGR2` page 2, all 280 × 192 and no text. `HCOLOR=` 0–7, `HPLOT X,Y`,
`HPLOT X1,Y1 TO X2,Y2 TO …`, and `HPLOT TO X,Y` from the last point. On the
green screen the colours behave as on the real one: green and orange (1, 5)
light only odd columns, violet and blue (2, 6) only even ones, and 4–7 shift
their 7-dot byte half a dot right; so a green dot at an even X doesn't show.

`PEEK` and `POKE` reach 64K of memory and the soft switches:

| | |
|---|---|
| `PEEK(-16336)` | click the speaker; a loop of them is a tone |
| `PEEK(-16384)`, `POKE -16368,0` | the last key pressed (+ 128 until cleared), and clear it |
| `POKE -16304,0` … `-16297,0` | graphics / text, full screen / mixed, page 1 / 2, lo-res / hi-res |
| `PEEK(-16287)`, `PEEK(-16286)` | paddle buttons: 128 when pressed |
| `PEEK(36)`, `PEEK(37)`, `POKE 36,X`, `POKE 37,Y` | the cursor's column and row |
| `POKE 34,T`, `POKE 35,B` | the text window: rows T to B − 1 scroll, the rest stay |
| 1024–2047 (2048–3071) | text page 1 (2): a byte a character; 128 + code normal, 64 + flashing, 0 + inverse |
| 8192–16383 (16384–24575) | hi-res page 1 (2): 7 dots a byte, the high bit shifting them |

The screen is that memory, as on the machine: `PRINT`, `PLOT` and `HPLOT`
write there, and `POKE 1024,193` puts an A in the top left corner. The rows
are interleaved the Apple way: row 1 starts at 1152, row 8 at 1064. Lo-res
graphics use the text page too, so text printed in the graphics area shows as
coloured blocks, and after `GR` then `TEXT` the blocks show as characters until
`HOME`. The screen keeps 24 rows; what scrolls off the top is gone.

`PDL(0)` and `PDL(1)` are the game paddles, 0–255: here the pointer's position
across and down the window. Button 0 is the mouse button or left Alt, button 1
right Alt. Keys pressed while a program runs wait for `PEEK(-16384)` or `GET`.

Programs run at the old pace: each statement takes about a millisecond, so
`FOR I = 1 TO 3000: NEXT` waits about 3 seconds, and games and animations
timed with empty loops move as they did. Speaker clicks are played at the
machine's times, so tones have the right pitch and length. (Browsers play
sound only after a click or key on the page.)
Shape tables: `DRAW N AT X,Y` draws shape N of the table that 232–233 point
to, in `HCOLOR=`; `XDRAW` flips the dots instead, so a second `XDRAW` erases the
shape, the usual way BASIC programs animated. `SCALE=` 1–255 (0 is 256) and
`ROT=` 0–63 (16 a quarter turn). `DRAW N` alone draws at the last point. A table
is a count, a spare byte, 2-byte offsets, then the shapes: each byte holds up to
three moves (bits 0–2, 3–5, 6–7); the low 2 bits go up, right, down or left, the
third bit plots first, and a 0 byte ends the shape. `ROCKET` on the disk
`POKE`s one in from `DATA`.

`CALL -151` opens the Monitor at a `*` prompt: `300` shows a byte, `300.30F` a
range, `300:A9 01` stores bytes, `300L` lists 20 instructions (`L` the next 20),
`300G` runs the code there, and `3D0G` (or Ctrl-C) goes back to BASIC with the
program still there.

### Machine code

`CALL` to any other address runs 6502 machine code there, and `RTS` comes back
to BASIC. The 6502 is the 1983 IIe's NMOS one: all 151 documented
instructions, decimal mode, and the `JMP ($xxFF)` bug, at 1.023 MHz of the
machine's time, so delay loops and speaker tones in machine code keep their
speed and pitch. It shares the memory above: the screen, the soft switches,
the speaker and the keyboard.

There is no ROM to copy (Apple's is copyrighted). Instead, when the 6502
reaches one of the routines machine code most often calls, the page does
what the routine did and returns:

| | |
|---|---|
| Text | `COUT` $FDED, `COUT1` $FDF0, `CROUT` $FD8E, `CROUT1` $FD8B, `PRBYTE` $FDDA, `PRHEX` $FDE3, `PRNTAX` $F941, `PRBLNK` $F948, `PRBL2` $F94A |
| Screen | `HOME` $FC58, `CLREOP` $FC42, `CLREOL` $FC9C, `VTAB` $FC22, `TABV` $FB5B, `BASCALC` $FBC1, `SETINV` $FE80, `SETNORM` $FE84, `INIT` $FB2F, `SETGR` $FB40 |
| Keyboard | `RDKEY` $FD0C, `KEYIN` $FD1B, `RDCHAR` $FD35, `GETLN` $FD6A (the line at $200, X its length), `GETLNZ` $FD67, `GETLN1` $FD6F |
| Sound and time | `BELL` $FF3A, `BELL1` $FBDD, `WAIT` $FCA8 |
| Lo-res | `PLOT` $F800, `HLINE` $F819, `VLINE` $F828, `CLRSCR` $F832, `CLRTOP` $F836, `SETCOL` $F864, `SCRN` $F871 |
| Hi-res (Applesoft) | `HGR` $F3E2, `HGR2` $F3D8, `HCLR` $F3F2, `BKGND` $F3F6, `HPOSN` $F411, `HPLOT` $F457, `HLIN` $F53A, `HCOLOR` $F6EC |
| Leaving | `MON` $FF65, `MONZ` $FF69, `OLDRST` $FF59 to the Monitor; $3D0, $3D3, $E003 back to BASIC; $E000 too, erasing the program |

Running into any other ROM address, or into a `BRK`, stops as a `BRK` did:
the address and registers, a beep, and the Monitor's `*`. Ctrl-C stops
machine code that runs on (the real machine needed RESET). Reading the ROM
gives 0, except the vectors and the IIe's ID byte ($FBB3 = 6); writes to it
are ignored. Not there: routines in Applesoft that use its variables
(`USR`, passing values to `CALL`), and the rest of the ROM.

### DOS 3.3 commands

```
]SAVE MINE  ]LOAD MINE  ]RUN MINE   saved in this browser
]LOCK MINE  ]UNLOCK MINE            * in CATALOG; locked files refuse SAVE/DELETE
]RENAME MINE,YOURS  ]DELETE YOURS
]VERIFY HELLO                       FILE NOT FOUND if it isn't there
]INIT HELLO,V12                     sets the disk volume, saves the program
]INT                                Integer BASIC: > prompt, whole numbers only
>FP                                 back to Applesoft at ]
]MON C  ]NOMON                      echo DOS commands a program sends
]10 PRINT CHR$(4);"CATALOG"         a program sends a DOS command with Ctrl-D
```

The disk holds 560 sectors, as a 140 KB floppy did, and `CATALOG` marks each
file `A` (Applesoft) or `I` (Integer BASIC); `RUN` of an `I` file switches to
`>` by itself. Integer BASIC stops at `*** >32767 ERR`, divides without
fractions, and has `RND(6)` give 0–5. Disk errors print bare (`FILE LOCKED`),
as DOS did. `INIT` here doesn't wipe the disk: the built-in programs stay.

## Era (circa 1983)

Rather than the June 1977 launch machine or a post-1984 ProDOS setup, the
hardware and software here meet around **1983—the classic Apple II Plus / early
Apple IIe era**:

- **After the 1977 cassette-only original:** The first Apple II shipped without
  floppy drives or DOS; power-on filled the screen with uninitialised VRAM
  garbage until `RESET` dropped into the `*` Monitor and `Ctrl-B` entered
  Integer BASIC's `>` prompt, loading programs from audio cassette. Automatic
  screen clear with the centred `APPLE ][` banner and floating-point Applesoft
  BASIC at the `]` prompt arrived with the 1979 **Apple II Plus** (Autostart ROM).
- **DOS 3.3 (1980–1983), just before ProDOS (1984):** Even the original January
  1983 Apple IIe shipped with the **January 1, 1983 DOS 3.3 System Master** disk
  (ProDOS was announced late in 1983 and shipped broadly in January 1984). Power
  on replays that disk's unhurried ~6.2-second boot ritual: cold DRAM garbage,
  the Autostart `APPLE ][` banner on row 1 with `]` at the bottom-left corner
  during Disk II Track-0 chatter and DOS / VTOC seeks, `HELLO` printing `DOS
  VERSION 3.3  SYSTEM MASTER` and `JANUARY 1, 1983`, `LOADER.OBJ0` showing
  `LOADING INTEGER BASIC INTO MEMORY` on row 10 while reading `INTBASIC`, and `VTAB 10 : CALL -958` replacing row 10 with the copyright line plus the
  inverse-video (`INVERSE`) `BE SURE CAPS LOCK IS DOWN` reminder. `CATALOG`
  printing `DISK VOLUME 254` and `*A 004 GUESS`—along with bare disk messages
  like `FILE NOT FOUND`—follows DOS 3.3 rather than ProDOS's `/VOLUME` paths and
  `CAT` tables.
- **1983 Apple Monitor II (A2M2010) enclosure:** The 3D case models Apple's
  12-inch green monochrome display: a wide, crisp-cornered beige shell around a
  tilted dark earth-brown inner bezel, the latching power push-button and green
  pilot light at the upper right, and a stepped dark-brown rear CRT cover with
  ventilation louvers, three calibration knobs, AC inlet, and composite RCA jack.

## Files

| File | |
|---|---|
| `index.html` | the CRT: three.js scene, faceplate shader, hit testing, terminal |
| `basic.js` | the interpreter; draws nothing, the page shows `screen()` |
| `disk.js` | programs on the pretend disk |
| `dot5x7.woff2` | 5 × 7 dot-matrix font, built by `make-font.py` (`pip install fonttools brotli`) |
| `cpu6502.js` | the 6502, and the disassembler the Monitor's `L` uses |
| `scripts/stamp.mjs` | `npm run stamp`: puts a hash of `basic.js`, `disk.js` and `cpu6502.js` in the page's import map, so browsers holding old copies fetch the new ones; `npm test` fails until it's run |
| `test/` | `npm test` (Node 20+): interpreter checks, and a bot plays each game |

Split out of [threejs-html-in-canvas](https://github.com/ianTPE/threejs-html-in-canvas),
where the curved kiosk screen started as an experiment.

## License

MIT

Apple and Apple ][ are trademarks of Apple Inc. This project is not affiliated with
or endorsed by Apple; the boot banner is a nod to the machine that inspired it.
The font, interpreter and games were made from scratch, with no Apple ROMs or assets.

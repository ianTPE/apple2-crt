# Apple ][ CRT

[繁體中文](README.zh-TW.md)

I built an in-browser 1983 Apple II environment—Applesoft BASIC, Integer BASIC, DOS 3.3 commands, System Monitor, and an NMOS 6502—displayed on a 3D green-phosphor Apple Monitor II CRT. Live demo: https://iantpe.github.io/apple2-crt/

## How it works

- **Applesoft and Integer BASIC in JS (`basic.js`):** Written from scratch with no Apple ROMs. Supports floating-point Applesoft (`]`), Wozniak-style 16-bit Integer BASIC (`>`), and a `localStorage`-backed 560-sector DOS 3.3 disk (`CATALOG`, `SAVE`, `LOAD`, `LOCK`, `CHR$(4)` hooks).
- **Memory-mapped text, lo-res, and hi-res video:** Display state lives in a 64 KB `Uint8Array`. `PRINT`, `PLOT`, `HPLOT`, `DRAW`/`XDRAW`, `POKE`, and 6502 instructions all read and write the same interleaved Apple II pages—text/lo-res at `$0400–$0BFF`, hi-res at `$2000–$5FFF`, and soft switches at `$C000–$C0FF`. On the monochrome green tube, the 16 lo-res colours and 8 hi-res colours render as their actual hardware bit patterns (half-dot stripes, odd/even column masks, and high-bit half-dot shifts) rather than RGB approximations.
- **Real-machine pacing:** BASIC statements advance a virtual clock at ~1 ms per statement and 6502 instructions advance it at the NTSC machine's 1.0205 MHz (`1,020.48` cycles/ms: 65 cycles to a scan line of 912 ticks of the 14.318 MHz crystal), running in slices up to 16 ms ahead of `performance.now()`. Empty `FOR … NEXT` delay loops run at 1983 speed (`FOR I = 1 TO 3000: NEXT` takes ~3 s), and `$C030` speaker toggles play through Web Audio at their virtual-clock times (exact to the cycle inside machine code, so the pitch is right).
- **NMOS 6502 core (`cpu6502.js`):** Implements all 151 documented opcodes, NMOS decimal-mode flags (`ADC` takes `N` and `V` from the half-adjusted sum and `Z` from the binary sum; `SBC` sets all flags from the binary result), page-crossing cycle penalties, and the `JMP ($xxFF)` page-wrap bug. `npm test` runs it through [Klaus Dormann's 6502 functional test](https://github.com/Klaus2m5/6502_65C02_functional_tests) and his decimal test, which tries every `ADC` and `SBC` of two bytes with carry clear and set and checks `A`, `N`, `V`, `Z` and `C`. Includes a table-driven disassembler for the Monitor's `L` command.
- **ROM entry points trapped in JS:** Because Apple's ROMs are copyrighted, `$D000–$FFFF` holds no firmware binary. When `CALL` or 6502 execution reaches a common Monitor or Applesoft routine (`$FDED COUT`, `$FC58 HOME`, `$FD0C RDKEY`, `$FCA8 WAIT`, `$F800` lo-res, `$F3E2` hi-res), JS executes the equivalent operation on the shared 64 KB RAM and simulates `RTS`.
- **WOZ disks on a bit-level Disk II (`woz.js`, `diskii.js`):** A `.woz` image of an original disk boots through its own loader and copy protection: the Disk II in slot 6 is emulated bit by bit (stepper phases, a bit every 4 cycles, the data latch's timing), and the slot's boot ROM is done in JS. The woz-a-day *Lode Runner* (1983) boots and plays; see [DOS 3.3 and Integer BASIC](#dos-33-and-integer-basic).
- **A gamepad as the Apple joystick (`joystick.js`):** Plug a USB or Bluetooth gamepad into a desktop (Linux, Windows or macOS) and press any of its buttons once the page is open; the browser's Gamepad API then hands it over in place of the mouse. The left stick or d-pad is the joystick, resting at `127` as an Apple stick did, and A and B are its two buttons. Held all the way right or down, its timer runs past `PDL()`'s `255` as a real stick's did, which is what *Lode Runner* needs to see it pushed: start a game from the keyboard, then play with the gamepad, no Ctrl-K needed.
- **Dial a BBS by modem (`modem.js`):** `RUN BBS` calls [Apple ][ CRT BBS](https://github.com/ianTPE/apple2-crt-bbs) as a 1983 Apple IIe did: a Super Serial Card in slot 2 and a Hayes-compatible 1200 baud modem. You hear the dial tone, the number in touch tones, the ring and the carriers' hiss; then `CONNECT 1200`, and the BBS's text arrives at 120 characters a second. By hand it goes as the SSC manual has it: `IN#2`, then Ctrl-A (the `APPLE SSC:` prompt), `T` and Return for Terminal Mode, `ATDT 555-1983` to dial, and `H` at the BBS menu to hang up. Called by `RUN BBS`, the call ending brings you back to `]`; dialled by hand you stay in Terminal Mode, to dial again, until Ctrl-A, `Q`, Return. The CTRL button on the page sends Ctrl-A on a phone. Once the serial card is used, the modem appears under the Disk II (on top of it on a phone) with a Smartmodem 1200's eight front lights in their order: HS (1200 baud), AA (auto-answer, off here), CD (carrier), OH (off hook), RD and SD (flickering with each character received and sent), TR (the computer ready) and MR (power).
- **Green Monitor II or a colour TV:** Green is the default. **COLOR** beside `RESET` shows what a colour TV made of the same composite signal, as *Lode Runner* looked on a colour set: lo-res has its 16 colours and hi-res its violet, green, blue, orange and white. On a desktop the signal is decoded the way a set did it, with its filters, so colours bleed sideways and white strokes pick up coloured edges; a phone uses a lighter lookup of the same colours. The Apple II itself has no colour setting: it always sends the same composite signal, with colour carried in the way the dots are spaced. A colour TV decoded that spacing into colour; a monochrome monitor such as the Monitor II showed only which dots were lit, so the same picture came out as green stripes and textures. Moving the video cable from one to the other needed no restart, and the computer couldn't tell which was attached, so COLOR switches while a program runs and changes nothing in the machine. The one exception is text: the IIe turns the signal's colour burst off for text, so a colour TV showed it white, as COLOR does. The choice is remembered; see [Known limitations](#known-limitations) for what is simplified.
- **Fast disk:** **FAST DISK**, on unless turned off, lets the machine run ahead of the clock while the drive's motor is switched on (not in the second it coasts after, when a game that has loaded may already be playing its tune), as AppleWin's enhanced disk speed does: DOS 3.3 read about a sector a turn, so *Montezuma's Revenge* took some 40 seconds of a blank screen to load, and now takes a few. Only the wait goes: the machine's own time, by which the disk's bits pass the head and a loader times them, runs as before, so copy protection sees no difference. The speaker is quiet while it runs ahead. Off, everything keeps the machine's pace; the choice is remembered.
- **Curved CRT via [html-in-canvas](https://github.com/WICG/html-in-canvas):** The terminal is a real HTML `<form>` inside the `<canvas>`—typing, text selection, clipboard, focus, and caret navigation are handled natively by the browser. Each paint uploads the form into a WebGPU texture with `GPUQueue.drawElementImageToTexture()`; lo-res and hi-res graphics skip that path (a whole-form upload for every frame of a game): their 560 × 192 dots go straight to a texture of their own, and a small pass lays them over the snapshot where the form keeps their place. Then a three.js TSL shader adds phosphor bloom, scanline darkening, vignette, and curved-glass glare on a spherical 1R CRT faceplate mesh, and `canvas.updateElementGeometry()` projects clicks through the pointer's tangent plane on the curved faceplate so they land on the right character cell. A small WebGPU pass of its own gives the phosphor its persistence: lit dots light at once, and when they go out they drop within about 30 ms to a dark green afterglow (9% in linear light, about a third as bright to the eye) that fades into the black in about two-thirds of a second, so text stays sharp while scrolling, a cleared screen or the switched-off tube leaves a dim green trail. That feedback buffer is half the snapshot's size (640 × 480 for a 1280 × 960 snapshot, a quarter of the memory traffic each frame): the tube takes lit text sharp from the full-size snapshot and only what has gone out from the half-size buffer. A dot that has just lit is drawn whiter for about 60 ms, so a key just typed lands brighter than text that has sat there (`?hot=ms` changes the time, `?hot=0` turns it off), and the beam's spot is a 4-tap sample about a third of a texel wide rather than a hard-edged square. The default `PERSIST` constants in `crt.js` (`TAIL: 0.09, SLOW: 210`) lean slightly toward older long-persistence green tubes (such as the Monitor III / P39); if that feels too noticeable over long sessions and you want a subtler Monitor II P31 phosphor feel, lower them to around `TAIL: 0.04, SLOW: 140`.

## Browsers and running locally

Requires WICG `html-in-canvas` with WebGPU: **Chrome 158+** or the **latest Edge** on desktop and Android. Safari / iOS and Firefox do not implement `html-in-canvas` yet; on those browsers the page explains why and leaves the tube blank.

To run locally, serve the directory over HTTP (ES modules do not load from `file://`):

```sh
python3 -m http.server 8000     # or: npm start
# open http://localhost:8000/
```

## Quick start and controls

```
]CATALOG           list programs on the disk
]RUN GUESS         load and run a program
]LIST              show the program in memory (HELLO after boot)
]10 PRINT "HI"     add or replace line 10; typing ]10 alone deletes it
]SAVE MINE         save to this browser (localStorage)
]PR#6              reboot the DOS 3.3 System Master disk
]VERSION           print the build hash (reload after an update until it changes)
]HELP              list supported commands and statements
```

- **Keyboard:** `Ctrl-C` or `Esc` breaks a running program or infinite loop. `↑` / `↓` step through command history.
- **3D view:** Drag outside the screen text to orbit 360° around the Apple Monitor II case and rear CRT housing. Drag the top-right dial rim (or use Left/Right arrows) to roll the camera; click `Straighten` to face the glass head-on.
- **Hardware buttons:** `RESET` at the top right triggers a cold reset (`Ctrl-Open-Apple-Reset`), playing the 1 kHz speaker beep and Disk II Track-0 stepper recalibration chatter. The latching push-button on the upper-right monitor bezel switches only the CRT power on and off; the Apple II keeps running behind the dark glass.

### Programs on the disk

All programs in `disk.js` were written from scratch for this repo (plus `HELLO`, which runs at boot):

| Program | Description |
|---|---|
| `GUESS` | Guess a number from 1 to 100 in 7 tries |
| `ORCHARD` | Manage an apple farm for 8 years: weather, market prices, selling, planting |
| `ROCKET` | Steer a rocket through stars with the mouse using hi-res shape-table `XDRAW` animation |
| `TUNE` | Play a musical scale via a 21-byte 6502 routine `POKE`d into `$0302` that clicks `$C030` |
| `MOONDROP` | Burn 0–20 fuel units per 5-second turn and touch down under 5 m/s |

## New to the Apple II?

A 1983 home computer boots straight into a text prompt—no mouse desktop, windows, or icons. Type a line, press Enter, and it responds.

1. **Let it boot.** Floppy boot takes ~6 seconds and stops at `]█`. `]` is the Applesoft prompt and `█` is the cursor. Click the screen and type; lowercase input is converted to uppercase.
2. **Use it as a calculator.** Type `PRINT 2+3` and press Enter to get `5`. `?` is shorthand for `PRINT` (`? 10*7`). Multiplication is `*`, division is `/`.
3. **Run a game.** Type `CATALOG` to list disk files, then `RUN GUESS`. Press `Ctrl-C` or `Esc` to quit early.
4. **Write a program.** Lines starting with a number are stored in memory and run in numeric order:
   ```
   ]NEW
   ]10 INPUT "WHAT IS YOUR NAME? ";N$
   ]20 PRINT "HELLO, ";N$;"!"
   ]RUN
   WHAT IS YOUR NAME? ANNA
   HELLO, ANNA!
   ```
   `NEW` clears memory, `INPUT` reads into string variable `N$`, `RUN` executes, and `LIST` prints the program. Retype a line number to replace it; type the number alone (`20`) to delete it. Numbering by 10s leaves room to insert lines later. `LIST` shows each line as Applesoft stored it, not as typed: a space on each side of every keyword and operator (`10  PRINT 1`, `20 A = 5`), the spaces you typed outside quotes gone, and a long line carried on from column 5.
5. **Write a loop.** Add `30 GOTO 20` and `RUN`. Press `Ctrl-C` to stop; BASIC reports `BREAK IN 30`.
6. **Save to disk.** `SAVE NAME` writes the program to `localStorage`; `CATALOG` lists it and `RUN NAME` loads it on future visits.
7. **Draw on screen.** `GR` switches the upper screen to a 40 × 40 block grid:
   ```
   ]GR
   ]COLOR= 15
   ]HLIN 5,34 AT 5
   ]VLIN 5,35 AT 20
   ]NEW
   ]10 FOR I = 0 TO 15: COLOR= I: PLOT I * 2 + 4, 30: NEXT
   ]RUN
   ```
   `HLIN` draws horizontally, `VLIN` vertically, and `PLOT` sets one cell (`0–39` × `0–39`). Because this is a green monochrome tube, the 16 colours appear as stripe patterns of varying density. Type `TEXT` to return to full-screen text.
8. **Errors.** `?SYNTAX ERROR` just means the parser could not read the line (e.g. `PRNT`). Unquoted words are variable names, so `PRINT HELLO` prints `0`. As in Applesoft, only a name's first two letters count (`COUNT` and `CO` are one variable), and a keyword inside a name breaks it (`SCORE` holds `OR`: `?SYNTAX ERROR`). A name ending in `%` is an integer variable: `A% = -2.7` keeps `-3` (rounded down, as `INT` does), and it holds -32768 to 32767. As on the real machine, the cursor drops a row before each `]` (Applesoft began every prompt with a return), so a line that printed something is followed by an empty row; DOS commands such as `SAVE` and `LOAD` come back without one. `RND` gives the ROM's own numbers, from the same start each time the machine is switched on (the first `RND(1)` is always `.270011996`); programs of the time wrote `X = RND(-PEEK(78))` to start elsewhere, since `$4E`/`$4F` count up while the machine waits for a key. `INPUT`, `GET` and `DEF FN` work only in a program (typed alone they give `?ILLEGAL DIRECT ERROR`). Clicking `RESET` reboots without erasing saved programs.

## BASIC, graphics, and memory map

### Supported BASIC

- **Statements:** `PRINT` (`;`, `,`, `TAB()`, `SPC()`), `INPUT`, `GET`, `LET`, `IF … THEN`, `GOTO`, `GOSUB` / `RETURN`, `ON … GOTO` / `ON … GOSUB`, `FOR … TO … STEP` / `NEXT`, `END`, `STOP`, `REM`, `DIM` (undeclared arrays default to `0..10` per dimension), `READ` / `DATA` / `RESTORE`, `DEF FN`, `HOME`, `VTAB`, `HTAB`, `INVERSE`, `FLASH`, `NORMAL`, `TEXT`, `GR`, `COLOR=`, `PLOT`, `HLIN … AT`, `VLIN … AT`, `HGR`, `HGR2`, `HCOLOR=`, `HPLOT … TO`, `DRAW … AT`, `XDRAW … AT`, `ROT=`, `SCALE=`, `SPEED=`, `POKE`, `CALL`, `CLEAR`, `ONERR GOTO` / `RESUME` (as the ROM's HANDLERR: the error code in `PEEK(222)`, its line in `PEEK(218) + 256 * PEEK(219)`; `POKE 216,0` or a typed line turns it off; a bad `INPUT` answer is 254, Ctrl-C 255, a DOS error its DOS number, such as 5 for `END OF DATA`).
- **Types and operators:** Floating-point numbers (9 significant digits, no leading zero), integers (`-32767..32767` in `INT` mode), strings (`A$`), N-dimensional numeric and string arrays, `AND`, `OR`, `NOT`, `^`, `MOD`, `=`, `<>`, `<`, `>`, `<=`, `>=`.
- **Functions:** `RND`, `INT`, `ABS`, `SGN`, `SQR`, `SIN`, `COS`, `TAN`, `ATN`, `LOG`, `EXP`, `LEN`, `VAL`, `ASC`, `STR$`, `CHR$`, `LEFT$`, `RIGHT$`, `MID$`, `POS`, `FRE`, `SCRN`, `PEEK`, `PDL`.
- **Direct `CALL` targets from BASIC:** `CALL -936` clears the screen (`HOME`); `CALL -958` clears from the cursor to the bottom of the screen; `CALL -868` clears to the end of the current row; `CALL -198` (and `CHR$(7)`) beeps the speaker; `CALL 62450` clears the active hi-res page; `CALL 62454` fills the active hi-res page with `HCOLOR=`; `CALL -151` enters the System Monitor (`*`). Any other `CALL` address executes 6502 machine code at that address.

### Text, input, paddles, and graphics modes

- **24 × 40 text grid:** `VTAB` (1–24) and `HTAB` (1–40; as the ROM, 41–255 go on down a line for each 40, and `HTAB 0` is column 16 six lines down) position the cursor anywhere on screen and overwrite existing characters in place. Only the 24 visible rows exist in video RAM; lines scrolled off the top are discarded.
- **Immediate keys and paddles:** `GET` reads a single keystroke without waiting for Enter or echoing (`CHR$(8)`, `CHR$(21)`, `CHR$(11)`, `CHR$(10)` for Left, Right, Up, Down). Keys pressed while a program runs are latched at `$C000` (`PEEK(-16384)`) for `GET` or `PEEK`. `PDL(0)` and `PDL(1)` map pointer X and Y across the screen's glass to `0–255` (held at the glass's edges on the bezel); off the monitor, on `RESET` or the drive, the stick is let go and rests at `127`, as an Apple joystick did, so a game that reads the keyboard only while the stick rests, such as *Math Man*, still hears it after a click on `RESET`; paddle button 0 is mouse button / left `Alt`, button 1 is right `Alt`. A gamepad (USB or Bluetooth, through the browser's Gamepad API; press one of its buttons once the page is open so the browser shows it) takes over as the Apple joystick: the left stick or d-pad, centred at `127`, with A and B as buttons 0 and 1. Held all the way right or down, a real joystick's timer ran past the `255` that `PDL()` and the ROM's PREAD count to (150 kΩ with the board's 0.022 µF, roughly 3.6 ms against PREAD's 2.82 ms), and games that time the stick themselves, such as *Lode Runner*, need that to see it pushed; the gamepad's does too, while `PDL()` still stops at `255`. In *Lode Runner*, start a game from the keyboard (its title doesn't read the stick), then play with the gamepad without Ctrl-K.
- **Lo-res (`GR`):** 40 × 40 blocks above a 4-row text window (`PLOT` accepts Y `0–47`; rows `40–47` share memory under the text window), `COLOR=` `0–15`, `PLOT X,Y`, `HLIN X1,X2 AT Y`, `VLIN Y1,Y2 AT X`, and `SCRN(X,Y)`. Because lo-res shares text page 1 (`$0400–$07FF`), printing into the graphics region writes block nibbles, and switching `GR` → `TEXT` exposes those bytes as characters until `HOME`. On the green tube, each colour's 4-bit nibble repeats every half dot, producing 16 vertical stripe densities from black (`0`) through 50% grey (`5`, `10`) to solid green (`15`).
- **Hi-res (`HGR` / `HGR2`):** `HGR` opens page 1 (`280 × 160` above 4 rows of text; as on the machine it leaves the text window and the cursor where they were, so what is printed up top goes behind the picture until `VTAB 21`); `HGR2` opens page 2 (`280 × 192` full screen). `HCOLOR=` `0–7`, `HPLOT X,Y`, `HPLOT X1,Y1 TO X2,Y2 TO …`, and `HPLOT TO X,Y` (from the last plotted point); a slanted line steps as the ROM's did, one dot across or down at a time, so its corners match Applesoft's dot for dot. Monochrome bit rules match the hardware: green/orange (`1`, `5`) light odd X columns only, violet/blue (`2`, `6`) light even X columns only, and colours `4–7` set bit 7 of the byte to shift its 7 dots half a dot right—plotting `HCOLOR= 1` at an even X leaves the dot unlit.
- **Shape tables:** `DRAW N AT X,Y` (or `DRAW N` at the last point) plots vector shape `N` from the table pointed to by `232–233` (`$E8–$E9`); `XDRAW` XOR-flips dots so drawing twice erases cleanly. Each move steps as the ROM's two counters stepped it, so a turn that isn't a quarter (`ROT= 7`) and a shape off the screen's edge (it comes in at the other side) match Applesoft dot for dot. `SCALE=` `1–255` (`0` = 256) and `ROT=` `0–63` (`16` = 90°). Table layout follows Applesoft: `[count, unused, 2-byte offsets…, shape bytes…]`, where each shape byte encodes up to three directional vectors in bits `0–2`, `3–5`, and `6–7` (low 2 bits = up/right/down/left, bit 2 = plot before move, `0` byte terminates). See `ROCKET` in `disk.js` for a working example.

### Memory map and soft switches (`PEEK` / `POKE`)

| Address (decimal / hex) | Function |
|---|---|
| `PEEK(-16336)` (`$C030`) | Toggle speaker diaphragm; a timed loop produces a pitched tone |
| `PEEK(-16384)` (`$C000`), `POKE -16368,0` (`$C010`) | Read keyboard latch (`code + 128` while unread) and clear strobe |
| `POKE -16304,0` … `-16297,0` (`$C050–$C057`) | Soft switches: graphics/text, full/mixed, page 1/2, lo-res/hi-res |
| `PEEK(-16287)`, `PEEK(-16286)` (`$C061`, `$C062`) | Paddle buttons 0 and 1 (`128` when pressed, `0` otherwise) |
| `PEEK(36)`, `PEEK(37)`, `POKE 36,X`, `POKE 37,Y` | Cursor column `CH` (`$24`) and row `CV` (`$25`) |
| `POKE 34,T`, `POKE 35,B` | Scroll window top (`$22`) and bottom (`$23`): rows `T` to `B - 1` scroll |
| `232–233` (`$E8–$E9`) | Shape table pointer (low byte, high byte) |
| `1024–2047` (`$0400–$07FF`), `2048–3071` (`$0800–$0BFF`) | Text / lo-res pages 1 and 2 (Apple interleaved row order: row 0 = `1024`, row 1 = `1152`, row 8 = `1064`; `128+` normal, `64+` flash, `0+` inverse; `POKE 1024,193` writes `'A'` at top-left) |
| `8192–16383` (`$2000–$3FFF`), `16384–24575` (`$4000–$5FFF`) | Hi-res pages 1 and 2 (7 pixels per byte in bits `0–6`, half-dot shift in bit `7`) |

## 6502 machine code, Monitor, and ROM traps

`CALL -151` enters the System Monitor at the `*` prompt:

- `300` — inspect one byte; Return alone shows the next bytes up to the end of that row of 8
- `300.30F` — dump a hex range (8 bytes per row); `.30F` alone goes on from where the last one stopped
- `300:A9 01` — write hex bytes starting at `$0300`; `: 02 03` on a later line goes on writing after them
- `300<400.4FFM` / `300<400.4FFV` — move `$0400–$04FF` to `$0300`, or verify the two and list what differs
- `300L` — disassemble 20 instructions (`L` alone continues for the next 20)
- `300G` — run 6502 code at `$0300`; a `BRK` stops it and shows the registers, `Ctrl-E` shows them again
- `1+2`, `10-2` — hex sums and differences of a byte (`=03`, `=0E`); `I` and `N` print what follows inverse or normal
- `3D0G` (or `3D3G`, `E003G`, `Ctrl-C`) — warm-return to BASIC with the program intact (`E000G` or `Ctrl-B` cold-starts BASIC and clears the program)

The rows fall as the ROM put them: a listing of addresses starts after an empty row (its first address begins with a return), and a command that prints nothing is followed by one before the next `*`. Several items can go on one line (`300 301 302`), read as the ROM read them: the addresses and the mode stay in page zero (`$3C–$45`, `$31`) from line to line. **CTRL** at the top right sends the next letter as a control key, for `Ctrl-E` where the browser keeps it for itself.

`CALL addr` from BASIC (or `addrG` in the Monitor) runs 6502 machine code at 1.0205 MHz sharing the 64 KB RAM, display pages, keyboard latch, paddles, and `$C030` speaker; `RTS` returns to BASIC.

`&` in an Applesoft program runs the program's own routine through the page 3 vector (`$3F5`, a `JMP` there), as Applesoft did: A holds the character after the `&`, `TXTPTR` (`$B8`) points at it in the tokenized program in RAM, and the routine reads on with Applesoft's `CHRGET` (`$B1`), `CHRGOT` (`$B7`), `GETBYT` (`$E6F8`), `FRMNUM` (`$DD67`), `GETADR` (`$E752`), `SYNCHR` (`$DEC0`) and `CHKCOM` (`$DEBE`), done here; the line goes on from where it leaves `TXTPTR`. It works in a typed program, in one loaded from a disk, and on a line typed at `]` (crunched into the input buffer at `$200`, as the ROM did); what follows `&` is the routine's to read, so `& @` is no `?SYNTAX ERROR`. *Music Games* (`& TY,X` plays a note) and *Ten Little Robots* (`& LOMEM: 24576` moves the running program up past the hi-res pages) use it.

Instead of shipping Apple's ROM binaries, jumping to any of these standard entry points runs a JS implementation and returns:

| Category | Trapped ROM entry points |
|---|---|
| Text output | `COUT` `$FDED`, `COUT1` `$FDF0`, `CROUT` `$FD8E`, `CROUT1` `$FD8B`, `PRBYTE` `$FDDA`, `PRHEX` `$FDE3`, `PRNTAX` `$F941`, `PRNTX` `$F944`, `PRBLNK` `$F948`, `PRBL2` `$F94A` |
| Screen / window | `HOME` `$FC58`, `CLREOP` `$FC42`, `CLREOL` `$FC9C`, `VTAB` `$FC22`, `TABV` `$FB5B`, `BASCALC` `$FBC1`, `SETINV` `$FE80`, `SETNORM` `$FE84`, `INIT` `$FB2F`, `SETTXT` `$FB39`, `SETGR` `$FB40` |
| Keyboard | `RDKEY` `$FD0C`, `KEYIN` `$FD1B`, `RDCHAR` `$FD35`, `GETLN` `$FD6A` (line at `$0200`, length in `X`), `GETLNZ` `$FD67`, `GETLN1` `$FD6F`, `SETKBD` `$FE89`, `SETVID` `$FE93` (accepted, do nothing) |
| Sound and delay | `BELL` `$FF3A`, `BELL1` `$FBDD`, `WAIT` `$FCA8` |
| Lo-res graphics | `PLOT` `$F800`, `HLINE` `$F819`, `VLINE` `$F828`, `CLRSCR` `$F832`, `CLRTOP` `$F836`, `SETCOL` `$F864`, `SCRN` `$F871` |
| Hi-res (Applesoft) | `HGR` `$F3E2`, `HGR2` `$F3D8`, `HCLR` `$F3F2`, `BKGND` `$F3F6`, `HPOSN` `$F411`, `HPLOT` `$F457`, `HLIN` `$F53A`, `HCOLOR` `$F6EC` |
| Exit / reset | `MON` `$FF65`, `MONZ` `$FF69`, `OLDRST` `$FF59` (to `*`); `$03D0`, `$03D3`, `$E003` (warm BASIC); `$E000` (cold BASIC, clears program) |

Executing `BRK` or jumping to any unmapped `$C000–$FFFF` address prints the PC and registers, beeps, and drops into the `*` Monitor. `Ctrl-C` halts runaway 6502 loops (real hardware required `RESET`).

## DOS 3.3 and Integer BASIC

```
]SAVE MINE  ]LOAD MINE  ]RUN MINE   stored in localStorage
]LOCK MINE  ]UNLOCK MINE            toggles * in CATALOG; locked files reject SAVE/DELETE
]RENAME MINE,YOURS  ]DELETE YOURS   RENAME onto a name in use says FILE LOCKED
]VERIFY HELLO                       prints FILE NOT FOUND if missing
]INIT HELLO,V12                     erases saved files, sets volume (1–254), saves program
]INT                                switch to Integer BASIC (> prompt, 16-bit ints)
>FP                                 switch back to Applesoft (] prompt)
]MON C,I  ]NOMON C,I                echo DOS commands (C) and lines read from a file (I)
]10 PRINT CHR$(4);"CATALOG"         issue a DOS command from BASIC via Ctrl-D
```

Total disk capacity is 560 sectors (matching a 140 KB 5.25-inch DOS 3.3 floppy). `CATALOG` labels files `A` (Applesoft) or `I` (Integer BASIC), and `LOAD` / `RUN` switches dialect automatically. Integer BASIC enforces `-32767..32767` (`*** >32767 ERR`), truncating integer division, and `RND(N)` returning `0..N-1`. Its `INPUT` follows the Integer BASIC ROM: `INPUT "WHO",W$` (a comma after the prompt), `?` only for numbers, a string takes the whole line, and a bad number prints the error and `RETYPE LINE`. As on the Apple ][ ROM, strings are cut and built with slices (`DIM A$(10)` sets the longest, `A$(2,4)`, `A$(4)`, `A$(3)="CD"` to add on, `*** STR OVFL ERR` past it); `IF ... THEN` skips only the one statement after `THEN`; `TAB 5` is a statement; commas print in 8-column zones; `ASC` gives the code with the high bit (`200` for `H`); `MOD` takes the sign of both sides; `POP` drops a `GOSUB`, `DEL 20,30` takes lines out; and the errors are its own (`BAD BRANCH`, `BAD RETURN`, `BAD NEXT`, `16 GOSUBS`, `16 FORS`). Its debugging aids work as they did: `TRACE` prints `#10 #20 …` as each line starts, `DSP A` prints `#20 A=5` each time `A` changes (`NO TRACE`, `NO DSP A` stop them), `CLR` clears the variables and keeps the program, and `CON` goes on after `Ctrl-C`'s `STOPPED AT`. And it is as strict as it was: a string needs `DIM A$(n)` before it holds anything (`*** STR OVFL ERR`), a program must reach `END` (`*** NO END ERR`), and `LIST` puts line numbers right in 5 columns. Its prompt comes after a return too, as its ROM's `$E2B3` gave one, so a line that printed something is followed by an empty row; a line typed into the program and an error message are not. Disk errors print without a leading `?` or `ERROR` (`FILE LOCKED`, `FILE NOT FOUND`), matching DOS 3.3.

### Real disk images

Drag a DOS 3.3 disk image (`.dsk` or `.do`, or `.po` in ProDOS sector order) onto the page to put it in the drive; at the prompt it is catalogued. `dsk.js` reads the VTOC, the catalog and each file's track/sector list, and turns Applesoft (`A`) and Integer BASIC (`I`) files back from the ROMs' tokens into text, the way their `LIST` unpacked them, so `RUN NAME` and `LOAD NAME` (with `,S6,D1` allowed) work and switch to the file's BASIC. `BLOAD NAME` puts a `B` file's bytes at the address it was saved from (`,A$2000` and `,L$100` override it), and `BRUN NAME` loads and jumps to it: typed, its `RTS` comes back to the prompt; from a program (`PRINT CHR$(4);"BRUN NAME"`) the program goes on. The disk is write-protected (`SAVE`, `BSAVE`, `DELETE`, `LOCK`, `RENAME` and `INIT` say `WRITE PROTECTED`), and `T` files are read the way DOS read them, from a program: `OPEN NAME` (`,L` for random access) and `READ NAME` (`,R`, `,B`) make `INPUT` and `GET` take from the file until the next DOS command (`PRINT D$` alone ends it), and reading past the end closes the file and is `END OF DATA` (error 5 for `ONERR GOTO`). As in DOS 3.3, `READ` opens a file that isn't open yet. To see a text file such as a disk's `README`:

```
]10 D$ = CHR$(4): PRINT D$;"OPEN README": PRINT D$;"READ README"
]20 GET C$: PRINT C$;: GOTO 20
]RUN
```

`OPEN` and `READ` typed at the prompt say `NOT DIRECT COMMAND`, and `WRITE`, `APPEND` and opening a new file say `WRITE PROTECTED`. To boot a disk, as on the machine, put it in and press `RESET` (Ctrl-Open-Apple-Reset): the screen clears while the drive's light is on, then the disk's `HELLO` runs (a disk without one is catalogued instead). `PR#6` typed at the prompt does the same without the reset. **⏏ EJECT**, under the drive, takes the disk out; `RESET` then boots the System Master again. A 140 KB ProDOS disk (from 1984, a year past this machine) is read too, as if DOS 3.3 had it: its files, subdirectories' as `DIR/NAME`, are catalogued DOS-style (`BAS` as `A`, `INT` as `I`, `BIN` as `B` with its load address, `TXT` as `T`, the rest as `S`), so `RUN` and `BRUN` work on them; ProDOS itself (its menus, `CAT`, `/VOLUME/` paths) isn't emulated. Something that is neither says `I/O ERROR` and the drive keeps its disk. Programs (or machine code) that reach ROM routines, soft switches or DOS internals beyond what this machine emulates won't run as they did; nothing is uploaded anywhere, and no disk images ship with this page.

A `.woz` image (WOZ 1 or 2, as Applesauce and the [woz-a-day](https://archive.org/details/wozaday) collection make them) holds the bits of an original disk as they passed the head, copy protection and all, and is run the other way: nothing reads its files; `RESET` boots it as the machine did. `woz.js` reads the image's tracks and its map of which track lies under each quarter-track position, and `diskii.js` is the Disk II controller in slot 6 at the bit level: the stepper's four phase magnets move the head by half tracks (two neighbours on hold it at a quarter track), the disk spins under it at a bit every 4 cycles of the 1.0205 MHz 6502, and the data latch shows a nibble once its top bit is in, for two bit cells, as the drive's sequencer did. The slot's boot ROM is done in `basic.js` rather than as Apple's bytes, keeping to what boot code relied on (sector 0 to `$800`, the 6-and-2 table at `$36C`, `$C65C` reading sector `$3D` of track `$41` into `($26)`). From there the disk's own code reads the drive. A DOS 3.3 disk whose DOS goes on to start Applesoft (`JMP $E000`) finds no ROM there, so DOS's commands here take over at that jump: the disk's standard sectors are read back in DOS's order (`wozToDsk`), and the greeting DOS would have given, `RUN`, `BRUN` or `EXEC` and the name as `INIT` left them at `$9E42` and `$AA75`, runs from them, with DOS's page 3 vectors and file buffers in place (the disk DOS's own `$A7D4` builds the buffers) and the disk's own names for its commands (*Centipede*'s DOS calls `BRUN` `BN`). *Centipede*, *Xevious*, *Jungle Hunt*, *Crossfire* and *Ten Little Robots* reach their titles that way (*Ten Little Robots* goes on to its menu and games: its `& LOMEM:` moves the menu program up to `$6001`, and the next program it `RUN`s is loaded there too, as DOS's `LOAD` put a program wherever `TXTTAB` (`$67`) pointed; its machine code draws the menu's text on the hi-res page through the output hook DOS 3.3 keeps for it at `$AA53`), and so does *Montezuma's Revenge*, after some 40 seconds of loading at DOS 3.3's own pace of about a sector a turn; so does *Dig Dug*, whose loaders are tokenized BASIC that DOS runs from RAM (`SETPTRS` at `$D665`, then `NEWSTT` at `$D7D2`: the program in RAM goes to the BASIC here). A 13-sector DOS 3.2.1 disk is read the same way (5-and-3 decoding, DOS 3.2.1's own places in RAM): *Robotwar* reaches its menu, and all of it works: its editor, assembler, test bench, battles and scheduled matches. A game on two sides of a disk is turned over by choosing the other side's `.woz` while it runs: the drive takes it as a disk put in, with no reboot (*Conan* asks `FLIP DISK AND PRESS ANY KEY` after its title, then plays on from side B). Its code borrows Applesoft's floating-point routines (`$E2F2–$EFF1`: arithmetic, `SQR`, `SIN`, `COS`, `RND`, printing a number), which `floating-point.js` does to the ROM's own results, bit for bit, as checked against the IIe's ROM; the numbers they use (1, √2/2, the sine's polynomial and so on) are written in it as their exact decimal values, as the published Applesoft listings give them. It prints its battlefield's text with its own routine (`CSW`) and draws its robots with `DRAW` (`$F601`). Other machine code that calls into Applesoft's ROM, beyond these and the hi-res routines, still stops there. The woz-a-day *Lode Runner* (1983) boots through its protection to the title, the demo and a game: press Ctrl-K for the keyboard, then I J K L to move and U O to dig. While a booted disk runs it has the keyboard to itself, Ctrl keys and Esc included; Chrome keeps some Ctrl keys for itself (Ctrl-K, Ctrl-J), so a **CTRL + next key** button under the drive sends the next letter as a control key instead, and the drive's IN USE light follows its motor. Writing to a WOZ disk isn't emulated (a `BSAVE` over a B file already on it, as *Robotwar* saves its robots' names, holds until the disk comes out), and an image with missing tracks fails as it would in any emulator (the same disk from a different imaging may work: try it in [AppleWin](https://github.com/AppleWin/AppleWin) first).

### Disks to play

The **DISKS** button at the top left lists disks that boot and run here, each a click away from its `.woz` at the Internet Archive (the woz-a-day ones are all called `00playable.woz`); drop it on the page, or click the Disk II and pick it. The links below download the same files.

- **Learning:** [Stickybear ABC](https://archive.org/download/a2woz_Stickybear_ABC_1982_Optimum_Resource/Stickybear_ABC_1982_Optimum_Resource.woz), [Stickybear Numbers](https://archive.org/download/a2woz_Stickybear_Numbers_1982_Optimum_Resource/Stickybear_Numbers_1982_Optimum_Resource.woz), [Galaxy Math](https://archive.org/download/a2woz_Galaxy_Math_1982_Random_House/Galaxy_Math_1982_Random_House.woz), [Math Man](https://archive.org/download/a2woz_Math_Man_1984_Scholastic/Math_Man_1984_Scholastic.woz), [Music Games](https://archive.org/download/a2woz_Music_Games_1982_Sams_Software/Music_Games_1982_Sams_Software.woz), [Ten Little Robots](https://archive.org/download/a2woz_Ten_Little_Robots_1983_Unicorn_Software/Ten_Little_Robots_1983_Unicorn_Software.woz).
- **Games:** [Lode Runner](https://archive.org/download/wozaday_Lode_Runner/00playable.woz), [Karateka](https://archive.org/download/wozaday_Karateka/00playable.woz), [Frogger](https://archive.org/download/wozaday_Frogger/00playable.woz), [Donkey Kong](https://archive.org/download/wozaday_Donkey_Kong/00playable.woz), [Ms. Pac-Man](https://archive.org/download/wozaday_Ms_Pac_Man/00playable.woz), [Dig Dug](https://archive.org/download/a2woz_Dig_Dug/Dig_Dug.woz), [Centipede](https://archive.org/download/a2woz_Centipede/Centipede.woz), [Hard Hat Mack](https://archive.org/download/wozaday_Hard_Hat_Mack/00playable.woz), [Snack Attack](https://archive.org/download/wozaday_Snack_Attack/00playable.woz), [Lock 'n' Chase](https://archive.org/download/a2woz_Lock_N_Chase/Lock_N_Chase.woz), [Jungle Hunt](https://archive.org/download/a2woz_Jungle_Hunt/Jungle_Hunt.woz), [Apple Stellar Invaders](https://archive.org/download/wozaday_Apple_Stellar_Invaders/00playable.woz), [Space Raiders](https://archive.org/download/a2woz_Space_Raiders_1983_General_Masters/Space_Raiders_1983_General_Masters.woz), [Cannonball Blitz](https://archive.org/download/a2woz_Cannonball_Blitz_1982_On-Line_Systems/Cannonball_Blitz_1982_On-Line_Systems.woz), [Crossfire](https://archive.org/download/wozaday_Crossfire/00playable.woz), [Snake Byte](https://archive.org/download/wozaday_Snake_Byte/00playable.woz), [Rescue Raiders](https://archive.org/download/wozaday_Rescue_Raiders/00playable.woz), [Xevious](https://archive.org/download/a2woz_Xevious/Xevious.woz), [Battlezone](https://archive.org/download/a2woz_Battlezone/Battlezone.woz), [Ghostbusters](https://archive.org/download/a2woz_Ghostbusters_1984_Activision/Ghostbusters_1984_Activision.woz), [Robotwar](https://archive.org/download/wozaday_Robotwar/00playable.woz), [Conan](https://archive.org/download/wozaday_Conan/00playable.woz) (and [side B](https://archive.org/download/wozaday_Conan/Conan%20%28woz-a-day%20collection%29.zip/Conan%20%28woz-a-day%20collection%29%2FConan%20side%20B.woz), when it asks for it).

### Where to find old programs

1. **David Ahl's *BASIC Computer Games* series:** *BASIC Computer Games* (1978, including *Hamurabi* and *Super Star Trek*), *More BASIC Computer Games*, and *Big Computer Games* are online at [atariarchives.org](https://www.atariarchives.org/basicgames/), with plain-text `.bas` source listings at [Vintage BASIC](http://www.vintage-basic.net/games.html) (HTTP) and in [`coding-horror/basic-computer-games`](https://github.com/coding-horror/basic-computer-games). Written for generic microcomputer BASICs with almost no `POKE`s, they are easy to run here—copy a whole listing and paste it at the prompt: its lines are entered one by one, as if typed (each waits while a `RUN`, `NEW` or `HOME` in the listing finishes; Ctrl-C or Esc drops the rest). A paste without a line break stays in the prompt to edit. In June 2022 Ahl placed all of his own articles, books, and software into the public domain ([Adafruit](https://blog.adafruit.com/2022/06/16/david-ahl-places-all-his-classic-computing-publications-into-the-public-domain/), [Wikipedia](https://en.wikipedia.org/wiki/David_H._Ahl)), though many games in those books were contributed by other authors, so check authorship before redistributing.
2. ***Nibble* magazine (1980–1992):** Apple II magazine type-in programs that make heavy use of `POKE` + `CALL`, `DATA` machine-code loaders, and hi-res shape tables—good exercises for the 6502 core and ROM entry points. Scanned [*Nibble Express*](https://archive.org/details/nibbleexpress0000unse) anthologies and companion `.dsk` issue disks (such as [`nibbledisks_nib18`](https://archive.org/details/nibbledisks_nib18)) are preserved on the Internet Archive and under `images/publications/nibble/` in Asimov.
3. ***COMPUTE!* series:** Apple II type-in games and articles collected in books such as [*Compute!'s First Book of Apple*](https://archive.org/details/Computes_First_Book_of_Apple) on the Internet Archive, alongside community-typed `.dsk` compilations in Apple II archives and forums.
4. **Asimov Apple II Archive:** Long-running Apple II repository (`ftp.apple.asimov.net`, mirrored over HTTPS at [apple2.org.za](https://mirrors.apple2.org.za/ftp.apple.asimov.net/) with snapshots on the Internet Archive such as [`asimov_apple_archive_2016_07`](https://archive.org/details/asimov_apple_archive_2016_07)) holding tens of thousands of files and `.dsk` / `.po` disk images under `images/`. Drop a `.dsk` onto the Disk II drive and `CATALOG` it; DOS 3.3 and ProDOS disks both read, while software with its own loaders or copy protection needs a `.woz` image of the original disk instead (see Known limitations).

## Why circa 1983

The hardware and software target **early 1983 (Apple II Plus / early Apple IIe)** rather than the 1977 launch model or a post-1984 ProDOS machine:

- **Post-1977 cassette era:** The June 1977 Apple II had no floppy drive or DOS; power-on left uninitialised VRAM garbage on screen until `RESET` entered the `*` Monitor and `Ctrl-B` entered Integer BASIC (`>`), using audio cassette for `LOAD`/`SAVE`. Automatic screen clear with the `APPLE ][` banner and ROM Applesoft (`]`) arrived with the 1979 Apple II Plus Autostart ROM.
- **DOS 3.3 (1980–1983), pre-ProDOS (1984):** The January 1983 Apple IIe shipped with the **January 1, 1983 DOS 3.3 System Master** disk (ProDOS shipped broadly in January 1984). Cold boot replays that ~6.2 s sequence: DRAM power-on pattern, Autostart `APPLE ][` on row 1 with `]` at row 24 column 1 during Disk II Track-0 recalibration and DOS/VTOC seeks, `HELLO` printing `DOS VERSION 3.3  SYSTEM MASTER` and `JANUARY 1, 1983`, `LOADER.OBJ0` showing `LOADING INTEGER BASIC INTO MEMORY` on row 10, and `VTAB 10 : CALL -958` overwriting row 10 with the copyright line and inverse `BE SURE CAPS LOCK IS DOWN` notice. `CATALOG` uses DOS 3.3's `DISK VOLUME 254` and `*A 004` sector format rather than ProDOS `/VOLUME` paths and `CAT` tables.
- **Apple Monitor II (A2M2010) enclosure:** The 3D model follows the 1983 12-inch green monochrome display—beige outer shell (`37 × 27 cm` proportions), recessed dark-brown tilting inner bezel, upper-right latching power switch and green pilot LED, and a stepped rear CRT cover with cooling louvers, three calibration potentiometers, AC inlet, and composite RCA jack.

## Known limitations

- **Browser support:** Requires `html-in-canvas` + WebGPU (Chrome 158+ / Edge). Does not render in Firefox or Safari yet.
- **A phone's GPU taken in the background:** Android can take the GPU from a page while it is in the background, as when the disk drive's file picker is open, and the screen comes back blank. The page then reloads itself with the disk that was in the drive, or the one just chosen, back in it; a BASIC program that wasn't saved, or a game in progress, is lost.
- **No Apple ROMs:** Reading `$D000–$FFFF` returns `0` apart from hardware vectors, `$FBC0`, and the IIe ID byte (`$FBB3 = 6`); writes to ROM are ignored. Applesoft internal routines that inspect interpreter zero-page/variable tables (`USR`, passing parameters via `CALL`), cassette I/O, and unmapped ROM addresses are not implemented. Disks that read the ROMs as data or run them don't boot, and having the ROM bytes alone wouldn't be enough: *Choplifter* copies all of `$D000–$FFFF` into the language card, compares `$F800–$FFF9` and each slot's 256 bytes, runs the copy, and then switches in the IIe's internal `$C100` ROM (`$C007`) to run code there; *Star Dance* copies the Disk II's boot PROM to `$8600`, changes a few of its bytes, and runs it; *Cannonball Blitz* adds up `$F800–$FFFF` and goes wrong without the real sum.
- **BASIC programs run from JS, not from their tokens in RAM:** Program lines and variables are run from JS maps, so `POKE` cannot self-modify BASIC code. An Applesoft program, typed or loaded, also has its tokens at `$801` and its variables, arrays and strings laid out above it as the IIe ROM did (integer, multi-dimensional and string arrays, `DEF FN`, strings left in the program), so `FRE(0)` counts the real room, strings are gathered up when it runs short, and `?OUT OF MEMORY ERROR` comes where the ROM's did, leaving memory as it was. A program loaded from a disk image also has its bytes put where its ROM kept them (Applesoft at `$801`, Integer BASIC just below `HIMEM` at `$9600`) with the pointers set (`TXTTAB`/`PRGEND`, `PP`/`HIMEM`), so programs that `PEEK` their own bytes, such as machine code tucked inside, find them; `INT` and `FP` set `HIMEM` to `$9600`, below DOS.
- **6502 simplifications:** The 105 undocumented opcodes do what the NMOS part did, as AppleWin has them (Choplifter's boot leans on them), though the Monitor's `L` still lists them as `???`. Hardware IRQ/NMI lines and cycle-exact video beam racing (mid-frame soft-switch splits) are not emulated.
- **Colour TV decoding:** The half dots are the signal sampled at 14.318 MHz, four to a cycle of the 3.58 MHz colour subcarrier. On a desktop, **COLOR** filters it as a set did: luma through a 5-tap trap with nulls at the subcarrier, chroma demodulated on two axes and low-passed to about 0.6 MHz (the bandwidth most sets gave both axes, rather than broadcast I and Q's 1.3 and 0.4 MHz), then a matrix fitted to [Robert Munafo's RGB](https://mrob.com/pub/xapple2/colors.html) for the 16 steady patterns (about 9 of 255 off on average, 33 at worst). A phone (a coarse pointer) instead gives each half dot the colour of the 4-half-dot pattern around it, without the bleed; `?signal=1` or `?signal=0` picks one. Text is white, as with the IIe's colour burst off; the text under mixed-mode graphics isn't fringed as a real set showed it, the shadow mask isn't drawn, and the cabinet stays the green-only Monitor II. The colour tube's P22 phosphors get the 30 ms fast fade without the green tube's long afterglow.
- **High-level disk simulation for `.dsk`:** DOS disk images are read for their files (above), not run sector by sector (only `.woz` images go through the Disk II at the bit level, and writing to them isn't emulated): there is no RWTS `$B7B5` interface, `BSAVE` to the built-in disk, or writing DOS text files (`WRITE` / `APPEND`; `OPEN` and `READ` work on a disk image's files). `INIT` erases every file saved in this browser (locked ones too), sets the volume number and saves the current BASIC program as the greeting; the built-in programs stay.
- **Touch hit-testing:** `updateElementGeometry()` accepts a single projective matrix. Mouse and pen hover track the local tangent plane on the curved glass (under 1 px error), whereas a touch tap without hover projects onto the faceplate's average depth plane (up to ~16 form px off head-on, ~35 px at the steepest orbit angle).
- **Web Audio autoplay policy:** Browsers mute audio until the first user gesture on the page, so the initial page-load boot runs silently; clicking `RESET`, cycling the bezel power switch, or typing `PR#6` plays the boot audio.

## Files

| File | Purpose |
|---|---|
| `index.html` | The page: layout and CSS, the System Master boot sequence, keyboard and paste handling, the disk drive, wiring the modules below together |
| `crt.js` | Three.js WebGPU scene, html-in-canvas upload, phosphor persistence, graphics laid over the snapshot on the GPU, TSL CRT shader, power switch, tangent-plane hit testing |
| `monitor-ii.js` | The Apple Monitor II cabinet in three.js: the 1R tube's curve, bezel, power button and pilot light |
| `signal.js` | Graphics dots to colours: green, the colour TV lookup, and the composite-signal decode (no DOM; tested in Node) |
| `graphics.js` | Draws lo-res and hi-res to the GPU texture, or to the form's `<img>` with `?gpugfx=0` |
| `sound.js` | Web Audio: the boot sounds, speaker clicks, and the bell |
| `joystick.js` | The mouse as the paddles, a gamepad as the joystick |
| `modem.js` | A Hayes 1200 baud modem: AT commands, dialling, `+++`, 1200 baud pacing; 555-1983 is the BBS over a WebSocket |
| `status.js` | The status panel and the notice shown when the browser can't draw the screen |
| `basic.js` | Applesoft / Integer BASIC interpreter, 64 KB memory map, graphics rasteriser, System Monitor, ROM traps, DOS 3.3 commands |
| `floating-point.js` | Applesoft's floating-point routines (`$E2F2–$EFF1`) for machine code that calls them, bit for bit as the ROM, and the ROM's numbers they use |
| `cpu6502.js` | Cycle-counted NMOS 6502 core and 6502 disassembler |
| `disk.js` | Built-in BASIC programs (`HELLO`, `GUESS`, `ORCHARD`, `ROCKET`, `TUNE`, `MOONDROP`) |
| `dsk.js` | DOS 3.3 disk images: catalog, track/sector lists, Applesoft and Integer BASIC token tables and detokenizers |
| `woz.js` | WOZ 1 / WOZ 2 disk images: the tracks' bits and the quarter-track map |
| `diskii.js` | The Disk II controller in slot 6 at the bit level: stepper phases, motor, data latch timing |
| `dot5x7.woff2` | 5 × 7 dot-matrix font in 7 × 8 scanlined cells, generated by `make-font.py` (`pip install fonttools brotli`) |
| `scripts/stamp.mjs` | `npm run stamp`: writes a content hash of all the page's own `.js` modules into the `index.html` import map for cache busting; checked by `npm test` |
| `test/` | `npm test` (Node 20+): interpreter, graphics, DOS, and Monitor tests; automated game bots; and [Klaus Dormann's 6502 functional and decimal tests](https://github.com/Klaus2m5/6502_65C02_functional_tests) (GPL-3.0, downloaded to `test/.cache/` on first run rather than committed; skipped offline; the decimal test ships only as source, so its test file carries a small assembler) |

Split out of [threejs-html-in-canvas](https://github.com/ianTPE/threejs-html-in-canvas), where the curved screen started as an experiment.

## License

MIT

Apple and Apple ][ are trademarks of Apple Inc. This project is not affiliated with or endorsed by Apple; the boot banner is a nod to the machine that inspired it. The font, interpreter, CPU core, and games were written from scratch, with no Apple ROMs or assets.

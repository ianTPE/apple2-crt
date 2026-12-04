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

## Using it

```
]CATALOG           list the programs on the disk
]RUN GUESS         load and run one
]LIST              show the program in memory (HELLO after boot)
]10 PRINT "HI"     add or replace a line;  ]10  deletes it
]SAVE MINE         save to this browser (localStorage)
]PR#6              reboot the DOS 3.3 System Master disk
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
| `MOONDROP` | burn fuel in 5-second turns and touch down under 5 m/s |

### The BASIC

`PRINT` (`;` `,` `TAB()` `SPC()`), `INPUT`, `LET`, `IF … THEN`, `GOTO`,
`GOSUB` / `RETURN`, `FOR … TO … STEP` / `NEXT`, `END`, `STOP`, `REM`, `HOME`,
`HTAB`, `INVERSE`, `NORMAL`, `SPEED=`, `CALL`, `CLEAR`; numbers and string variables (`A$`);
`AND OR NOT`, `^`, `MOD`; `RND INT ABS SGN SQR LEN VAL ASC STR$ CHR$ LEFT$ RIGHT$ MID$`.
`CHR$(7)` and `CALL -198` beep the speaker, `CALL -936` clears the screen.
No arrays or `DATA` yet.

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
| `test/` | `npm test` (Node 20+): interpreter checks, and a bot plays each game |

Split out of [threejs-html-in-canvas](https://github.com/ianTPE/threejs-html-in-canvas),
where the curved kiosk screen started as an experiment.

## License

MIT

Apple and Apple ][ are trademarks of Apple Inc. This project is not affiliated with
or endorsed by Apple; the boot banner is a nod to the machine that inspired it.
The font, interpreter and games were made from scratch, with no Apple ROMs or assets.

# Green Screen BASIC

[繁體中文](README.zh-TW.md)

A late-70s style BASIC running on a curved green-phosphor CRT in the browser.
The screen is a real HTML form (typing, selection, focus and the caret are the
browser's own), drawn into a WebGPU texture with
[html-in-canvas](https://github.com/WICG/html-in-canvas) and bent onto a
pillow-shaped glass faceplate with three.js. Clicks on the curved glass land on
the right character.

## Browsers

html-in-canvas with WebGPU: Chrome 158+ and the latest Edge, desktop and
Android. Not available in Safari / iOS or Firefox yet; there the page says so
and the screen stays blank.

## Run

Any static file server, since the page uses ES modules:

```sh
python3 -m http.server 8000     # or: npm start
# open http://localhost:8000/
```

## Using it

```
]CATALOG           list the programs on the disk
]RUN GUESS         load and run one
]LIST              show the program in memory
]10 PRINT "HI"     add or replace a line;  ]10  deletes it
]SAVE MINE         save to this browser (localStorage)
]HELP
```

Ctrl-C or Esc stops a running program. ↑ / ↓ recall earlier commands. The
button at the top right switches between 40 × 24 and double-size text.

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
`HTAB`, `CLEAR`; numbers and string variables (`A$`); `AND OR NOT`, `^`;
`RND INT ABS SGN SQR LEN VAL ASC STR$ CHR$ LEFT$ RIGHT$ MID$`.
No arrays or `DATA` yet.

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

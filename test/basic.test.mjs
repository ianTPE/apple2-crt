// Run with: npm test   (Node 20+)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBasic } from "../basic.js";

const settle = (b) => new Promise((r) => { const t = () => (b.mode === "running" ? setTimeout(t, 0) : r()); t(); });

// Type lines one after another, waiting for each program step; return all
// that was printed (the screen keeps only the last 24 rows).
async function session(lines) {
  let printed = "";
  const b = createBasic({ log: (ch) => { printed += ch; } });
  for (const line of lines) { await settle(b); b.submit(line); }
  await settle(b);
  return { b, text: printed.replace(/\n\n?$/, "") };   // up to the prompt, its CRDO too
}

test("expressions and PRINT separators", async () => {
  const { text } = await session(['PRINT 3*(4+1)', '? "A";"B",1/3', 'X$="HI"+"!": PRINT X$; LEN(X$)', 'PRINT MID$("ABCDEF",2,3)']);
  assert.match(text, /\n15\n/);
  assert.match(text, /AB {14}\.333333333/);
  assert.match(text, /HI!3/);
  assert.match(text, /\nBCD/);
});

test("FOR with STEP, IF, GOSUB", async () => {
  const { text } = await session([
    "NEW", "10 FOR I = 10 TO 1 STEP -3", "20 IF I < 5 THEN GOSUB 100", "30 NEXT", "40 END",
    '100 PRINT "SMALL ";I', "110 RETURN", "RUN",
  ]);
  assert.match(text, /SMALL 4\nSMALL 1$/);
});

test("errors name the line", async () => {
  const { text } = await session(["NEW", "10 GOTO 99", "RUN", "PRINT 1/0", "FOO BAR"]);
  assert.match(text, /\?UNDEF'D STATEMENT ERROR IN 10/);
  assert.match(text, /\?DIVISION BY ZERO ERROR/);
  assert.match(text, /\?SYNTAX ERROR/);
});

test("INPUT waits and Ctrl-C breaks a loop", async () => {
  const b = createBasic({});
  for (const l of ["NEW", '10 INPUT "NAME? ";N$', '20 PRINT "HI ";N$', "30 GOTO 30", "RUN"]) b.submit(l);
  await settle(b);
  assert.equal(b.mode, "input");
  assert.equal(b.screen().prompt, "NAME? ");
  b.submit("ADA");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(b.mode, "running");
  b.interrupt();
  assert.match(b.screen().text, /HI ADA\n\nBREAK IN 30/);
});

test("long lines wrap at 40 columns without blank rows", async () => {
  const { b } = await session(['PRINT "' + "X".repeat(40) + '"', 'PRINT "' + "Y".repeat(45) + '"']);
  const text = b.screen().text;
  assert.match(text, /\nX{40}\n\n\]PRINT/);   // a full row's wrap is its return; then RESTART's blank row
  assert.match(text, /\nY{40}\nY{5}\n$/);
});

test("PR#6 and HELLO print the Jan 1, 1983 DOS 3.3 System Master screen", async () => {
  const { b } = await session(["PR#6"]);
  assert.equal(b.screen().text, [
    "",
    "               APPLE II",
    "",
    "    DOS VERSION 3.3  SYSTEM MASTER",
    "",
    "",
    "           JANUARY 1, 1983",
    "",
    "",
    "COPYRIGHT APPLE COMPUTER, INC. 1980,1982",
    "",
    "      BE SURE CAPS LOCK IS DOWN",
    "",
    "",
  ].join("\n"));
  assert.match(b.screen().html, /^      <span class="inverse">BE SURE CAPS LOCK IS DOWN<\/span>$/m);
});

// Play each game on the disk with a simple strategy until it ends.
const players = {
  GUESS(prompt, text, s) {
    const tail = text.split("\n").slice(-3).join(" ");
    s.lo ??= 1; s.hi ??= 100;
    if (/HIGHER/.test(tail)) s.lo = s.g + 1;
    if (/LOWER/.test(tail)) s.hi = s.g - 1;
    return String((s.g = Math.floor((s.lo + s.hi) / 2)));
  },
  ORCHARD(prompt, text) {
    if (/SELL/.test(prompt)) return (text.match(/IN THE BARN: (\d+)/g).at(-1).match(/\d+/)[0]);
    return "1";
  },
  MOONDROP: () => "8",
};
for (const [name, play] of Object.entries(players)) {
  test(`${name} plays to the end`, async () => {
    for (let round = 0; round < 5; round++) {
      const b = createBasic({});
      b.submit("RUN " + name);
      const state = {};
      for (let steps = 0; ; steps++) {
        await settle(b);
        const { text, prompt } = b.screen();
        if (b.mode === "ready") { assert.doesNotMatch(text, /ERROR/); break; }
        assert.ok(steps < 100, "game never ended");
        b.submit(/AGAIN/.test(prompt) ? "N" : play(prompt, text, state));
      }
    }
  });
}

// A pretend localStorage, so SAVE / LOCK / DELETE have a disk to write to.
function withDisk() {
  const store = {};
  globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
}

test("DOS 3.3 SAVE, LOCK, RENAME, DELETE", async () => {
  withDisk();
  const { text } = await session([
    "NEW", '10 PRINT "HI"', "SAVE MINE", "LOCK MINE", "CATALOG", "DELETE MINE",
    "UNLOCK MINE", "RENAME MINE,OURS", "LOAD MINE", "DELETE OURS", "DELETE GUESS", "CATALOG",
  ]);
  assert.match(text, /\*A 002 MINE/);
  assert.match(text, /\]DELETE MINE\n\nFILE LOCKED/);
  assert.match(text, /\]LOAD MINE\n\nFILE NOT FOUND/);
  assert.match(text, /\]DELETE GUESS\n\nFILE LOCKED/);
  assert.doesNotMatch(text.split("]CATALOG").at(-1), /OURS|MINE/);
  delete globalThis.localStorage;
});

test("RENAME onto a name in use is refused, so neither file is lost", async () => {
  withDisk();
  const { text } = await session([
    "NEW", "10 PRINT 1", "SAVE ONE", "NEW", "10 PRINT 2", "SAVE TWO",
    "RENAME ONE,TWO", "RUN ONE", "RUN TWO",
  ]);
  assert.match(text, /\]RENAME ONE,TWO\n\nFILE LOCKED/);
  assert.match(text, /\]RUN ONE\n1\n/);
  assert.match(text, /\]RUN TWO\n2$/);
  delete globalThis.localStorage;
});

test("INT switches to Integer BASIC at >, FP back to Applesoft at ]", async () => {
  withDisk();
  const { b, text } = await session([
    "INT", "PRINT 7/2", "PRINT 40000", "10 PRINT 10 MOD 3: END", "RUN", "SAVE INTPROG",
    "FP", "PRINT 7/2", "CATALOG", "RUN INTPROG",
  ]);
  assert.match(text, />PRINT 7\/2\n3\n/);
  assert.match(text, /\*\*\* >32767 ERR/);
  assert.match(text, /\]PRINT 7\/2\n3\.5\n/);
  assert.match(text, / I 002 INTPROG/);
  assert.equal(b.dialect, "int"); // RUN of an Integer file switches back
  assert.equal(b.screen().prompt, ">");
  delete globalThis.localStorage;
});

test("PRINT CHR$(4) runs a DOS command; MON C echoes it; CHR$(7) beeps", async () => {
  let beeps = 0;
  let text = "";
  const b = createBasic({ bell: () => beeps++, log: (ch) => { text += ch; } });
  for (const line of ["NEW", 'MON C', '10 PRINT CHR$(4);"CATALOG"', "RUN", "PRINT CHR$(7)", "CALL -198"]) {
    await settle(b); b.submit(line);
  }
  await settle(b);
  assert.match(text, /\]RUN\nCATALOG\n\nDISK VOLUME 254/);
  assert.equal(beeps, 2);
});

// Burns that touch down exactly at the end of a 5-second turn: rounding used to
// leave the lander at 0 m (or -1 m) still asking BURN?.
test("MOONDROP ends when touchdown falls exactly on the end of a turn", async () => {
  const b = createBasic({});
  for (const line of ["RUN MOONDROP", "0", "0", "12", "10", "10"]) { await settle(b); b.submit(line); }
  await settle(b);
  const { text, prompt } = b.screen();
  assert.match(text, /TOUCHDOWN AFTER 25 SECONDS\nAT 58 M\/S/);
  assert.match(text, /CRASH!/);
  assert.equal(prompt, "FLY AGAIN (Y/N)? ");
});

test("DIM, READ / DATA / RESTORE and their errors", async () => {
  const { text } = await session([
    "NEW", "10 DIM A(3),N$(2)", "20 FOR I=0 TO 3: READ A(I): NEXT", "30 READ N$(0),N$(1)",
    '40 PRINT A(0)+A(3);" ";N$(0);"/";N$(1)', "50 RESTORE: READ X: PRINT X",
    '60 DATA 5,6,7,8, HELLO WORLD ,"A,B"', "70 B(12)=1", "RUN",
    "10 DIM A(2): DIM A(3)", "RUN",
    "NEW", "10 READ X,Y", "20 DATA 1", "RUN",
    "NEW", "10 READ X", "20 DATA ABC", "RUN",
  ]);
  assert.match(text, /\n13 HELLO WORLD\/A,B\n5\n\n\?BAD SUBSCRIPT ERROR IN 70/);
  assert.match(text, /\?REDIM'D ARRAY ERROR IN 10/);
  assert.match(text, /\?OUT OF DATA ERROR IN 10/);
  assert.match(text, /\?SYNTAX ERROR IN 20/); // the DATA line, as Applesoft reported it
});

test("ON GOTO / GOSUB, DEF FN, SIN COS ATN LOG EXP, and REM with punctuation", async () => {
  const { text } = await session([
    "NEW", "5 REM HELLO! # @", "10 FOR K=0 TO 4", "20 ON K GOTO 100,200", '25 PRINT "NONE";K', "30 NEXT",
    '35 ON 2 GOSUB 400,500: PRINT "BACK"', "40 DEF FN SQ(X)=X*X+1",
    '45 X=7: PRINT FN SQ(3);" ";X;" ";FNSQ(2)',
    '50 PRINT INT(SIN(3.14159/2)*100);" ";COS(0);" ";INT(ATN(1)*4000);" ";LOG(EXP(2))', "60 END",
    '100 PRINT "ONE": GOTO 30', '200 PRINT "TWO": GOTO 30', '400 PRINT "G4": RETURN', '500 PRINT "G5": RETURN', "RUN",
  ]);
  assert.match(text, /NONE0\nONE\nTWO\nNONE3\nNONE4\nG5\nBACK\n10 7 5\n99 1 3141 2$/);
});

test("VTAB and HTAB overwrite the screen; INPUT shows the rows below", async () => {
  const { b } = await session([
    "NEW", "10 HOME", '20 VTAB 5: HTAB 10: PRINT "ROW5"', '30 VTAB 2: PRINT "ROW2"',
    '40 VTAB 2: HTAB 3: PRINT "X"', '50 VTAB 3: INPUT "NAME? ";N$', "RUN",
  ]);
  const s = b.screen();
  assert.equal(s.text, "\nROX2");
  assert.equal(s.prompt, "NAME? ");
  assert.equal(s.below, "\n         ROW5");
});

test("GET takes single keys without Enter; FLASH marks its text", async () => {
  const { b } = await session([
    "NEW", '10 PRINT "PRESS:";', '20 GET K$: PRINT K$;: IF K$ <> "Q" THEN 20', "30 GET N: PRINT N*2",
    '40 FLASH: PRINT "HI": NORMAL', "RUN",
  ]);
  assert.equal(b.mode, "get");
  for (const k of ["a", "b", "q", "7"]) { b.key(k); await settle(b); }
  assert.match(b.screen().text, /PRESS:ABQ14\nHI\n$/);
  assert.match(b.screen().html, /<span class="inverse flash">HI<\/span>/);
});

test("GR, COLOR=, PLOT, HLIN, VLIN, SCRN and TEXT", async () => {
  const { b, text } = await session([
    "NEW", "10 GR", "20 COLOR= 13: PLOT 3,4", "30 COLOR= 6: HLIN 10,12 AT 39", "40 COLOR= 17: VLIN 5,1 AT 39",
    '50 PRINT SCRN(3,4);" ";SCRN(11,39);" ";SCRN(39,3);" ";SCRN(0,0)', "60 PLOT 40,0", "RUN",
  ]);
  assert.match(text, /\n13 6 1 0\n\n\?ILLEGAL QUANTITY ERROR IN 60/);
  const g = b.screen().graphics;
  assert.equal(g.pixels[4 * 40 + 3], 13);
  assert.deepEqual([...g.pixels.slice(39 * 40 + 10, 39 * 40 + 13)], [6, 6, 6]);
  b.submit("TEXT");
  await settle(b);
  assert.equal(b.screen().graphics, null);
});

test("HGR, HCOLOR=, HPLOT ... TO, and the colour columns", async () => {
  const { b } = await session([
    "NEW", "10 HGR: HCOLOR= 3: HPLOT 0,0 TO 3,3", "20 HCOLOR= 1: HPLOT 10,5: HPLOT 11,5",
    "30 HCOLOR= 6: HPLOT 20,7 TO 22,7", "40 HCOLOR= 3: HPLOT TO 22,9", "RUN",
  ]);
  const g = b.screen().graphics;
  assert.equal(g.mode, "hires");
  assert.equal(g.mixed, true);
  for (let k = 0; k <= 3; k++) assert.equal(g.pixels[k * 280 + k], 1);       // the diagonal
  assert.deepEqual([g.pixels[5 * 280 + 10], g.pixels[5 * 280 + 11]], [0, 1]); // green: odd columns only
  assert.deepEqual([...g.pixels.slice(7 * 280 + 20, 7 * 280 + 23)], [1, 0, 1]); // blue: even columns only
  assert.equal(g.high[7 * 40 + 2], 1);                                        // and the half-dot shift
  assert.equal(g.pixels[9 * 280 + 22], 1);                                    // HPLOT TO goes on from there
  b.submit("HGR2");
  await settle(b);
  assert.equal(b.screen().graphics.mixed, false);
});

test("PEEK, POKE, the keyboard latch, the speaker and the paddles", async () => {
  const times = [];
  const b = createBasic({
    speaker: (clicks) => { times.push(...clicks); return 0; },
    paddles: () => ({ paddle: [128, 300, 0, 0], buttons: [true, false, false] }),
  });
  const lines = [
    "NEW", '10 POKE 768,42: PRINT PEEK(768);" ";PDL(0);" ";PDL(1);" ";PEEK(-16287);" ";PEEK(-16286)',
    "20 FOR I = 1 TO 10: S = PEEK(-16336): NEXT", "30 K = PEEK(-16384): POKE -16368,0: PRINT K;\" \";PEEK(-16384)",
    "40 GET A$: PRINT A$", "RUN",
  ];
  for (const line of lines) { await settle(b); b.submit(line); }
  b.press("x"); // pressed while it runs: PEEK(-16384) sees it, then GET waits for another
  await settle(b);
  assert.equal(b.mode, "get");
  b.key("q");
  await settle(b);
  assert.match(b.screen().text, /\n42 128 255 128 0\n216 88\nQ\n$/);
  assert.equal(times.length, 10);
  assert.ok(times.slice(1).every((t, k) => Math.abs(t - times[k] - 2.02) < 0.01)); // ~250 Hz
});

test("a joystick held right times out past PREAD's 255, though PDL() stops there", async () => {
  // Machine code: start the timers, wait about 2,970 cycles (past 255 x 11 =
  // 2,805, short of 337 x 11 = 3,707), then keep $C064 and $C065's top bits.
  const code = [173, 112, 192, 162, 0, 202, 208, 253, 202, 208, 253, 162, 80, 202, 208, 253,
    173, 100, 192, 133, 6, 173, 101, 192, 133, 7, 96];
  const b = createBasic({ paddles: () => ({ paddle: [337, 255, 0, 0], buttons: [false, false, false] }) });
  for (const line of ["NEW", `10 FOR I = 0 TO ${code.length - 1}: READ V: POKE 768 + I,V: NEXT`,
    `20 DATA ${code.join(",")}`, '30 CALL 768: PRINT PEEK(6);" ";PEEK(7);" ";PDL(0)', "RUN"]) {
    await settle(b); b.submit(line);
  }
  await settle(b);
  assert.match(b.screen().text, /\n128 0 255\n$/);
});

test("VERSION names the copy of the page (LOCAL without ?v=)", async () => {
  const { text } = await session(["VERSION"]);
  assert.match(text, /\]VERSION\nAPPLE \]\[ CRT  VERSION LOCAL$/);
});

test("the text page is memory: POKE shows, PRINT and HOME change PEEK", async () => {
  const { b, text } = await session([
    "HOME", "POKE 1024,193: POKE 1025,1: POKE 1026,65", "PRINT PEEK(1024)",
  ]);
  assert.match(b.screen().text, /^AAA/);                         // normal A, inverse A, flashing A
  assert.match(b.screen().html, /^A<span class="inverse">A<\/span><span class="inverse flash">A<\/span>/);
  assert.match(text, /\n193$/);
  b.submit("HOME: P = PEEK(1024): Q = PEEK(1152): VTAB 5: PRINT P;\" \";Q"); await settle(b);
  assert.match(b.screen().text, /\n160 160\n$/);                   // HOME blanked rows 0 (1024) and 1 (1152)
});

test("the hi-res page is memory: HPLOT shows in PEEK, POKE shows on screen", async () => {
  const { b, text } = await session([
    "NEW", "10 HGR: HPLOT 0,1: HPLOT 6,0", "20 POKE 8192 + 40,129", "30 PRINT PEEK(9216);\" \";PEEK(8192)", "RUN",
  ]);
  assert.match(text, /\n1 64$/);                                 // y = 1 is at $2400; x = 6 is bit 6
  const g = b.screen().graphics;
  assert.equal(g.pixels[64 * 280], 1);                           // $2028 is the row y = 64
  assert.equal(g.high[64 * 40], 1);
});

test("with pace, a program keeps the machine's time: about a millisecond a statement", async () => {
  const b = createBasic({ pace: true });
  b.bootHello();                                                 // runs HELLO at once, paced or not
  assert.match(b.screen().text, /BE SURE CAPS LOCK IS DOWN/);
  const t0 = performance.now();
  b.submit("FOR I = 1 TO 150: NEXT");
  await settle(b);
  const ms = performance.now() - t0;
  assert.ok(ms > 130 && ms < 500, `${ms} ms`);                    // 151 statements: NEXT is one a time round
});

// A shape table at 768 ($300): one shape, a 2 x 2 square drawn clockwise
// from its top left: plot+right, plot+down, plot+left, plot+up.
const SQUARE = "POKE 768,1: POKE 769,0: POKE 770,4: POKE 771,0: POKE 772,53: POKE 773,39: POKE 774,0: POKE 232,0: POKE 233,3";

test("DRAW, XDRAW, SCALE= and ROT= follow the shape table at 232-233", async () => {
  const dot = (b, x, y) => b.screen().graphics.pixels[y * 280 + x];
  const { b } = await session(["NEW", `10 HGR: ${SQUARE}`, "20 DRAW 1 AT 10,10", "RUN"]);
  // 53 = plot right, plot down; 39 = plot left, plot up: the dots of a 2 x 2 square.
  assert.deepEqual([dot(b, 10, 10), dot(b, 11, 10), dot(b, 11, 11), dot(b, 10, 11), dot(b, 12, 10)], [1, 1, 1, 1, 0]);
  b.submit("XDRAW 1 AT 10,10"); await settle(b);
  assert.deepEqual([dot(b, 10, 10), dot(b, 11, 10), dot(b, 11, 11), dot(b, 10, 11)], [0, 0, 0, 0]); // erased
  b.submit("SCALE= 3: ROT= 16: DRAW 1 AT 50,50"); await settle(b);   // 3 times as big, turned a quarter right
  assert.deepEqual([dot(b, 50, 50), dot(b, 50, 52), dot(b, 48, 53), dot(b, 47, 50)], [1, 1, 1, 1]);
  b.submit("VTAB 21: DRAW 2"); await settle(b);                       // down where the text shows under HGR
  assert.match(b.screen().text, /\?ILLEGAL QUANTITY ERROR$/);
});

test("CALL 62454 fills the hi-res page in HCOLOR=, CALL 62450 clears it", async () => {
  const { b } = await session(["NEW", "10 HGR: HCOLOR= 3: CALL 62454", "RUN"]);
  assert.ok(b.screen().graphics.pixels.every((v) => v === 1));
  b.submit("CALL 62450"); await settle(b);
  assert.ok(b.screen().graphics.pixels.every((v) => v === 0));
});

// $F3F4 is the ROM's fill entered with the fill byte in A, as Transylvania
// calls it: $FF fills the page solid; $2A, whose bits 6 and 5 differ, fills it
// $2A, $55, $2A, $55 ... (the ROM's $F47E, run for each byte). It leaves $1B
// at the page's end and $1C with the fill byte. 768 holds LDA #n; JMP $F3F4.
test("CALL 62452 fills the hi-res page with A, as the ROM's fill does", async () => {
  const { text } = await session([
    "NEW", "10 HGR", "RUN",
    "POKE 768,169: POKE 769,255: POKE 770,76: POKE 771,244: POKE 772,243",
    "CALL 768: PRINT PEEK(8192);\" \";PEEK(8193);\" \";PEEK(16383);\" \";PEEK(27);\" \";PEEK(28)",
    "POKE 769,42: CALL 768",
    "PRINT PEEK(8192);\" \";PEEK(8193);\" \";PEEK(16382);\" \";PEEK(16383);\" \";PEEK(27);\" \";PEEK(28)",
  ]);
  assert.match(text, /\n255 255 255 64 255\n/);
  assert.match(text, /\n42 85 42 85 64 42$/);
});

test("CALL -151 opens the Monitor: look, change, and 3D0G back to BASIC", async () => {
  const { b } = await session(["NEW", "10 PRINT 1", "POKE 768,169: CALL -151"]);
  assert.equal(b.screen().prompt, "*");
  for (const line of ["300", "301:1 2 3", "300.30A", "XYZ", "3D0G"]) b.submit(line);
  assert.match(b.screen().text, /\*300\n\n0300- A9\n\*301:1 2 3\n\n\*300\.30A\n\n0300- A9 01 02 03 00 00 00 00\n0308- 00 00 00\n\*XYZ\n\n\*3D0G\n$/);   // $3D0 to RESTART: a blank row
  assert.equal(b.screen().prompt, "]");
  b.submit("LIST"); await settle(b);
  assert.match(b.screen().text, /\n10  PRINT 1\n$/);              // the program is still there
  b.submit("CALL -151"); await settle(b);
  b.interrupt();                                                    // Ctrl-C also leaves
  assert.equal(b.screen().prompt, "]");
});

test("ROCKET flies, flies again, and says BYE", async () => {
  const { b } = await session(["RUN ROCKET"]);
  assert.equal(b.mode, "get");
  for (const k of ["Y", "N"]) { b.key(k); await settle(b); }
  assert.match(b.screen().text, /BYE\.\n$/);
});

// --- Mixed graphics, the text window, zero page, strings ---------------------------

test("with graphics above, the text shown is rows 20-23 only, not the picture's memory", async () => {
  for (const setup of ["GR: HOME", "GR: COLOR= 15: HLIN 0,39 AT 10: VTAB 21", "HGR: HOME"]) {
    const { b } = await session(["NEW", setup]);
    const s = b.screen();
    assert.doesNotMatch(s.text + s.below, /@/, setup);           // GR's 0 bytes are inverse @ as text
    assert.ok(s.rows <= 3, `${setup}: ${s.rows} rows above the cursor`);
  }
  const { b } = await session(["NEW", "GR: HOME", 'PRINT "A"', 'PRINT "B"']);
  assert.equal(b.screen().text, "]PRINT \"A\"\nA\n\n]PRINT \"B\"\nB\n".split("\n").slice(-3).join("\n"));
});

test("a blank row above the cursor is still a row", async () => {
  const { b } = await session(["NEW", "HOME: VTAB 2"]);
  // HOME leaves row 1 blank, VTAB 2 goes to row 2, and RESTART's return puts the prompt on row 3.
  assert.deepEqual([b.screen().text, b.screen().rows], ["\n", 2]);
});

test("TEXT gives the whole screen back to the text window, 35 included", async () => {
  const { b, text } = await session(["NEW", "POKE 34,5: POKE 35,10: TEXT: PRINT PEEK(34); PEEK(35)", 'PRINT "NEXT"']);
  assert.match(text, /\n024\n/);
  assert.match(b.screen().text, /024\n\n\]PRINT "NEXT"\nNEXT\n$/);
});

test("PRINT follows INVFLG (50) and the flash bit, however they were set", async () => {
  const { b } = await session(["NEW", 'POKE 50,63: PRINT "INV": POKE 50,127: PRINT "FL": NORMAL']);
  assert.match(b.screen().html, /<span class="inverse">INV<\/span>/);
  assert.match(b.screen().html, /<span class="inverse flash">FL<\/span>/);
  const { b: c } = await session(["NEW", 'FLASH: PRINT "!": NORMAL']);
  assert.match(c.screen().html, /<span class="inverse flash">!<\/span>/);   // FLASH's $F3 bit makes "!" flash
});

test("HPLOT uses the page at 230 and the colour byte at 228", async () => {
  const { text } = await session([
    "NEW", "HGR: HCOLOR= 3: POKE 230,64: HPLOT 0,0: PRINT PEEK(8192); \" \"; PEEK(16384)",
    "POKE 230,32: POKE 228,255: HPLOT 1,0: PRINT PEEK(8192)",
  ]);
  assert.match(text, /\n0 1\n/);          // drawn on page 2, not page 1
  assert.match(text, /\n130$/);           // dot 1 and the high bit, from $FF
});

test("XDRAW flips dots whatever HCOLOR= is; HPLOT TO the same point plots it", async () => {
  const dot = (b, x, y) => b.screen().graphics.pixels[y * 280 + x];
  const { b } = await session(["NEW", `HGR: ${SQUARE}: HCOLOR= 0: XDRAW 1 AT 10,10`]);
  assert.deepEqual([dot(b, 10, 10), dot(b, 11, 10), dot(b, 11, 11), dot(b, 10, 11)], [1, 1, 1, 1]);
  const { text } = await session(["NEW", "HGR: HCOLOR= 3: HPLOT 5,0 TO 5,0: HPLOT TO 5,0: PRINT PEEK(8192)"]);
  assert.match(text, /\n32$/);            // dot 5 of the first byte
});

test("LEFT$, RIGHT$ and MID$ check their numbers as Applesoft did", async () => {
  for (const bad of ['LEFT$("HELLO",-2)', 'LEFT$("HELLO",0)', 'RIGHT$("HELLO",0)', 'RIGHT$("HELLO",256)',
    'MID$("HELLO",0,2)', 'MID$("HELLO",256)', 'MID$("HELLO",2,-1)']) {
    const { text } = await session([`PRINT ${bad}`]);
    assert.match(text, /\?ILLEGAL QUANTITY ERROR$/, bad);
  }
  const { text } = await session(['PRINT LEFT$("HELLO",9);"/";RIGHT$("HELLO",2);"/";MID$("HELLO",2,0);"/";MID$("HELLO",9)']);
  assert.match(text, /\nHELLO\/LO\/\/$/);
});

test("NEW is a statement: after a colon, inside a program, and with nothing after it", async () => {
  const { b, text } = await session([
    "NEW", '10 PRINT "OLD"', "A = 5: DIM Z(3)", "TEXT: HOME: NEW", "LIST", "PRINT A; Z(3)",
  ]);
  assert.doesNotMatch(text, /SYNTAX/);
  assert.doesNotMatch(text.split("]LIST")[1], /OLD/);
  assert.match(text, /\]PRINT A; Z\(3\)\n00$/);                    // variables and arrays gone too
  const run = await session([
    "NEW", '10 FOR I = 1 TO 3: GOSUB 100: READ D', '20 PRINT "BYE": NEW: PRINT "NO"', "100 RETURN",
    "110 DATA 7", "RUN", "LIST", "NEXT I",
  ]);
  assert.match(run.text, /\]RUN\nBYE\n\n\]LIST\n\n\n\]NEXT I\n\n\?NEXT WITHOUT FOR ERROR$/);   // stopped; FOR gone
  const bad = await session(["NEW", "10 PRINT 1", "NEW 10", "LIST"]);
  assert.match(bad.text, /\]NEW 10\n\n\?SYNTAX ERROR\n\]LIST\n\n10  PRINT 1$/);
  void b;
});

test("PRINT CHR$(4);\"NEW\" is not a DOS command, so it prints", async () => {
  const { text } = await session(["NEW", "10 PRINT 1", 'PRINT CHR$(4);"NEW"', "LIST"]);
  assert.match(text, /\]LIST\n\n10  PRINT 1$/);
});

test("NEW, RUN, CLEAR and the prompt leave INVERSE and FLASH as they are; NORMAL or a cold start ends them", async () => {
  const { b } = await session(["INVERSE: NEW", 'PRINT "HI"', "FLASH: NEW", 'PRINT "FL"', "CLEAR", 'PRINT "CL"']);
  assert.match(b.screen().html, /<span class="inverse">HI<\/span>/);
  assert.match(b.screen().html, /<span class="inverse flash">FL<\/span>/);
  assert.match(b.screen().html, /<span class="inverse flash">CL<\/span>/);
  // INVERSE in a program: the typed answer echoes normal, PRINT stays inverse.
  const { b: c } = await session(["NEW", "10 INVERSE : INPUT A$ : PRINT A$", "RUN", "XY", 'PRINT "AFTER"']);
  assert.match(c.screen().html, /\?XY\n<span class="inverse">XY<\/span>\n\n\]PRINT "AFTER"\n<span class="inverse">AFTER<\/span>/);
  // $E000, Applesoft's cold start, is back to NORMAL.
  const { b: d } = await session(["INVERSE", "CALL -151", "E000G", 'PRINT "N"']);
  assert.match(d.screen().html, /\]PRINT "N"\nN\n$/);
});

test("NEW leaves SPEED= as it is", async () => {
  const { b } = await session(["SPEED= 0: NEW", '10 PRINT "ABCDE"']);
  const t0 = performance.now();
  b.submit("RUN"); await settle(b);
  assert.ok(performance.now() - t0 > 400, "still printing slowly");
});

// --- Review: Applesoft truth, control characters, windows, CHR$, INPUT, INIT ---------

test("Applesoft truth is 1, and AND, OR and NOT are logical, not bitwise", async () => {
  // Unlike Microsoft's other BASICs (true = -1, bitwise AND/OR), Applesoft's
  // relations give 1 or 0 and AND / OR / NOT test for nonzero.
  const { text } = await session(["PRINT 1=1; 1=2; NOT 0; NOT 5; 4 AND 2; 1 OR 2; 0 OR 0; 3 AND 0"]);
  assert.match(text, /\n10101100$/);
  const int = await session(["INT", "PRINT 1=1; NOT 0; 4 AND 2; 1 OR 2"]);
  assert.match(int.text, /\n1111$/);
});

test("PRINT does what COUT did with CHR$(13), CHR$(10), CHR$(8) and other control characters", async () => {
  const row = (b, r) => b.screen().text.split("\n")[r];
  const { b } = await session(['HOME: PRINT "A";CHR$(13);"B": PRINT "CD";CHR$(8);"E": PRINT "F";CHR$(10);"G";CHR$(1);"H"']);
  assert.equal(row(b, 0), "A");          // return: a new row, no M
  assert.equal(row(b, 1), "B");
  assert.equal(row(b, 2), "CE");         // backspace: E over D
  assert.equal(row(b, 3), "F");          // line feed: down a row, same column
  assert.equal(row(b, 4), " GH");        // CHR$(1) shows nothing
});

// GR's SETGR makes the window rows 20 to 24; HGR leaves it as it was, as
// the ROM's did (text up top then goes behind the picture).
test("GR makes the text window rows 20 to 24; HGR leaves it be", async () => {
  for (const [mode, window] of [["GR", "20 24"], ["HGR", "0 10"]]) {
    const { text } = await session([`POKE 35,10: ${mode}: PRINT PEEK(34); " "; PEEK(35)`]);
    assert.match(text, new RegExp(`\\n${window}$`), mode);
  }
});

test("CHR$ takes 0 to 255", async () => {
  for (const bad of ["CHR$(256)", "CHR$(-1)"]) {
    const { text } = await session([`PRINT ${bad}`]);
    assert.match(text, /\?ILLEGAL QUANTITY ERROR$/, bad);
  }
  const { text } = await session(['PRINT ASC(CHR$(0)); " "; ASC(CHR$(255)); " "; LEN(CHR$(13))']);
  // ASC of an empty string is the error, not ASC of CHR$(0).
  assert.match(text, /\n0 255 1$/);
  const empty = await session(['PRINT ASC("")']);
  assert.match(empty.text, /\?ILLEGAL QUANTITY ERROR$/);
});

test("INPUT keeps commas inside quotes", async () => {
  const { text } = await session(["NEW", "10 INPUT A$,B$", '20 PRINT A$;"/";B$', "RUN", '"HELLO, WORLD","OK"']);
  assert.match(text, /\nHELLO, WORLD\/OK$/);
});

test("INIT starts a new disk: saved files go, the built-in ones stay", async () => {
  withDisk();
  const { text } = await session([
    "NEW", "10 PRINT 1", "SAVE OLD", "LOCK OLD", "NEW", "20 PRINT 2", "INIT HELLO2", "CATALOG", "RUN OLD", "RUN HELLO2",
  ]);
  const listing = text.split("]CATALOG").at(-1).split("]RUN OLD")[0];
  assert.doesNotMatch(listing, /OLD/);
  assert.match(listing, /A 002 HELLO2/);
  assert.match(listing, /GUESS/);
  assert.match(text, /\]RUN OLD\n\nFILE NOT FOUND/);
  assert.match(text, /\]RUN HELLO2\n2$/);
  delete globalThis.localStorage;
});

test("INPUT asks for the rest with ??, and says ?EXTRA IGNORED for too many", async () => {
  const short = await session(["NEW", "10 INPUT A,B$,C", '20 PRINT A;"/";B$;"/";C', "RUN", "1", "TWO", "3"]);
  assert.match(short.text, /\]RUN\n\?1\n\?\?TWO\n\?\?3\n1\/TWO\/3$/);
  const extra = await session(["NEW", '10 INPUT "NAME? ";N$', "20 PRINT N$", "RUN", "SMITH, JOHN"]);
  assert.match(extra.text, /NAME\? SMITH, JOHN\n\?EXTRA IGNORED\nSMITH$/);
  const colon = await session(["NEW", "10 INPUT T$", "20 PRINT T$", "RUN", "12:30"]);
  assert.match(colon.text, /\?12:30\n\?EXTRA IGNORED\n12$/);
  const quoted = await session(["NEW", "10 INPUT T$", "20 PRINT T$", "RUN", '"12:30, SHARP"']);
  assert.match(quoted.text, /\n12:30, SHARP$/);
});

test("INPUT: a bad number is ?REENTER and the whole INPUT again", async () => {
  const { text } = await session(["NEW", '10 INPUT "X,Y? ";X,Y', '20 PRINT X+Y', "RUN", "1", "Z", "4,5"]);
  assert.match(text, /X,Y\? 1\n\?\?Z\n\?REENTER\nX,Y\? 4,5\n9$/);
});

test("Integer BASIC INPUT: ? only for numbers, strings take the whole line", async () => {
  const { b, text } = await session(["INT", "NEW", '5 DIM W$(20)', '10 INPUT "WHO",W$', "20 INPUT N", '30 PRINT W$;"/";N: END', "RUN", "SMITH, JOHN", "7"]);
  assert.match(text, /\nWHOSMITH, JOHN\n\?7\nSMITH, JOHN\/7$/);
  assert.equal(b.dialect, "int");
});

test("Integer BASIC INPUT: numbers between commas, ? for the rest, extras dropped", async () => {
  const short = await session(["INT", "NEW", "10 INPUT A,B,C", '20 PRINT A;" ";B;" ";C: END', "RUN", "1, 2", "-3,4,5"]);
  assert.match(short.text, /\]?RUN\n\?1, 2\n\?-3,4,5\n1 2 -3$/);
  const empty = await session(["INT", "NEW", "10 INPUT A", "20 PRINT A: END", "RUN", "", "9"]);
  assert.match(empty.text, /RUN\n\?\n\?9\n9$/);                       // nothing typed: asked again
});

test("Integer BASIC INPUT: a bad line is the error and RETYPE LINE, for that item only", async () => {
  const { text } = await session(["INT", "NEW", "10 INPUT A,B", '20 PRINT A;" ";B: END', "RUN", "1", "X", "40000", "2"]);
  assert.match(text, /\?1\n\?X\n\*\*\* SYNTAX ERR\nRETYPE LINE\n\?40000\n\*\*\* >32767 ERR\nRETYPE LINE\n\?2\n1 2$/);
});

test("errors ring the bell, as both BASICs did; ?REENTER, ?EXTRA IGNORED and DOS errors don't", async () => {
  const beeps = async (lines) => {
    let n = 0;
    const b = createBasic({ bell: () => n++ });
    for (const line of lines) { await settle(b); b.submit(line); }
    await settle(b);
    return n;
  };
  withDisk();
  assert.equal(await beeps(["PRNT"]), 1);                                   // ?SYNTAX ERROR
  assert.equal(await beeps(["NEW", "10 PRINT 1/0", "RUN"]), 1);            // ?DIVISION BY ZERO ERROR IN 10
  assert.equal(await beeps(["NEW", "10 STOP", "RUN"]), 1);                 // BREAK IN 10
  assert.equal(await beeps(["NEW", "10 INPUT A", "RUN", "X", "1"]), 0);    // ?REENTER
  assert.equal(await beeps(["NEW", "10 INPUT A$", "RUN", "A,B"]), 0);      // ?EXTRA IGNORED
  assert.equal(await beeps(["RUN NOSUCH"]), 0);                             // FILE NOT FOUND
  assert.equal(await beeps(["INT", "PRNT"]), 1);                            // *** SYNTAX ERR
  assert.equal(await beeps(["INT", "NEW", "10 INPUT A: END", "RUN", "X", "1"]), 1); // *** SYNTAX ERR, RETYPE LINE
  delete globalThis.localStorage;
});

test("Integer BASIC: an error in a program says STOPPED AT, and so does Ctrl-C", async () => {
  const { text } = await session(["INT", "NEW", "10 PRINT 1/0", "RUN", "PRNT"]);
  assert.match(text, />RUN\n\*\*\* >32767 ERR\nSTOPPED AT 10\n>PRNT\n\*\*\* SYNTAX ERR$/);
  let printed = "", beeps = 0;
  const b = createBasic({ log: (ch) => { printed += ch; }, bell: () => beeps++ });
  for (const line of ["INT", "10 GOTO 10", "RUN"]) { await settle(b); b.submit(line); }
  await new Promise((r) => setTimeout(r, 20));
  b.interrupt(); await settle(b);
  assert.match(printed, />RUN\nSTOPPED AT 10\n$/);
  assert.equal(beeps, 0);                                   // Ctrl-C in Integer BASIC is quiet
});

test("dividing by zero: *** >32767 ERR in Integer BASIC, ?DIVISION BY ZERO ERROR in Applesoft", async () => {
  const int = await session(["INT", "NEW", "10 PRINT 1/0", "RUN", "PRINT 5 MOD 0"]);
  assert.match(int.text, />RUN\n\*\*\* >32767 ERR\nSTOPPED AT 10\n>PRINT 5 MOD 0\n\*\*\* >32767 ERR$/);
  const fp = await session(["PRINT 1/0"]);
  assert.match(fp.text, /\?DIVISION BY ZERO ERROR$/);
});

test("Integer BASIC checks a line's syntax as it is typed, and doesn't keep a bad one", async () => {
  const { b, text } = await session([
    "INT", "NEW", "10 PRNT 1", "20 PRINT (1", "30 A = 40000", "40 HOME", "50 PRINT CHR$(65)", "60 STOP",
    "70 NEW", '80 INPUT "X";A', "LIST",
  ]);
  for (const n of [10, 20, 40, 50, 60, 70, 80]) assert.match(text, new RegExp(`>${n} [^\\n]*\\n\\*\\*\\* SYNTAX ERR\\n`), String(n));
  assert.match(text, />30 A = 40000\n\*\*\* >32767 ERR\n/);
  assert.match(text, />LIST$/);                                  // none of them was kept
  assert.equal(b.dialect, "int");
});

test("Integer BASIC accepts its own statements as typed", async () => {
  const good = [
    '10 PRINT "A";B,C$;', "20 INPUT A,B", '30 INPUT "WHO",W$', "40 FOR I = 1 TO 10 STEP 2: NEXT I",
    "50 IF A # 0 THEN 10", "60 IF A > 1 AND B < 2 THEN PRINT A", "70 DIM A(10), B$(20)", "80 GOSUB 100: RETURN",
    "90 GR: COLOR= 3: PLOT 1,2: HLIN 1,10 AT 5: VLIN 2,8 AT 3: TEXT", "100 POKE 768,0: CALL -936: VTAB 5",
    "110 LET X = ABS(-3) + SGN(Y) + PEEK(0) + PDL(0) + RND(9) + ASC(A$) + LEN(A$) + SCRN(1,2) MOD 3",
    "120 A$ = \"HI\": REM ANYTHING ; AT ALL", "130 END", "140 X = -32767",
  ];
  const { text } = await session(["INT", "NEW", ...good]);
  assert.doesNotMatch(text, /ERR/);
});

test("Integer BASIC's typing check: THEN needs something, and a bad line leaves the old one", async () => {
  const { text } = await session(["INT", "NEW", "10 PRINT 42", "10 IF 1 THEN", "10 IF 1 THEN 40000", "LIST"]);
  assert.match(text, />10 IF 1 THEN\n\*\*\* SYNTAX ERR\n/);
  assert.match(text, />10 IF 1 THEN 40000\n\*\*\* >32767 ERR\n/);
  assert.match(text, />LIST\n {3}10 PRINT 42$/);                     // line 10 as it was
  const ok = await session(["INT", "NEW", "10 IF 1 THEN 20", "20 IF 0 THEN PRINT 1", "LIST"]);
  assert.doesNotMatch(ok.text, /ERR/);
});

test("Integer BASIC: a REM is free text, after a colon too", async () => {
  const { text } = await session(["INT", "NEW", "10 REM COST = $5!", '20 A = 1: REM 50% OFF; "OK"?', "30 PRINT A: END", "RUN", "LIST"]);
  assert.doesNotMatch(text, /ERR/);
  assert.match(text, />RUN\n1\n\n>LIST\n {3}10 REM COST = \$5!\n {3}20 A = 1: REM 50% OFF; "OK"\?\n {3}30 PRINT A: END$/);
});

test("Integer BASIC checks how many arguments a function gets", async () => {
  const { text } = await session(["INT", "NEW", "10 PRINT SCRN(1)", "20 PRINT ABS(1,2)", "30 PRINT ABS(-5); SCRN(1,2): END", "LIST", "RUN"]);
  assert.match(text, />10 PRINT SCRN\(1\)\n\*\*\* SYNTAX ERR\n/);
  assert.match(text, />20 PRINT ABS\(1,2\)\n\*\*\* SYNTAX ERR\n/);
  assert.match(text, />LIST\n {3}30 PRINT ABS\(-5\); SCRN\(1,2\): END\n\n>RUN\n5\d+$/);   // 5, then the text page's nibble
});

test("REM after THEN is a remark to the end of the line, colons and all", async () => {
  const { text } = await session([
    "INT", "NEW", "10 IF 1 THEN REM NOTE: PRINT 99", "20 PRINT 42", "30 IF 1 THEN REM $5!", "40 END", "RUN", "LIST",
  ]);
  assert.doesNotMatch(text, /ERR/);
  assert.match(text, />RUN\n42\n\n>LIST\n {3}10 IF 1 THEN REM NOTE: PRINT 99\n {3}20 PRINT 42\n {3}30 IF 1 THEN REM \$5!\n {3}40 END$/);
  // REM inside quotes is only text, and the colon after it still ends the statement
  const quoted = await session(["INT", "NEW", '10 PRINT "THEN REM": PRINT 7: END', "RUN"]);
  assert.match(quoted.text, />RUN\nTHEN REM\n7$/);
  const fp = await session(["NEW", "10 IF 1 THEN REM X: PRINT 99", "20 PRINT 42", "RUN"]);
  assert.match(fp.text, /\]RUN\n42$/);
});

test("Integer BASIC's typing check goes by types, not by what the variables hold", async () => {
  const unset = await session(["INT", "NEW", "10 PRINT 1", '10 PRINT A AND "X"', "LIST"]);
  const set = await session(["INT", "NEW", "A = 1", "10 PRINT 1", '10 PRINT A AND "X"', "LIST"]);
  for (const { text } of [unset, set]) {
    assert.match(text, />10 PRINT A AND "X"\n\*\*\* SYNTAX ERR\n>LIST\n {3}10 PRINT 1$/);
  }
  const { text } = await session([
    "INT", "NEW", "10 PRINT 1", "10 PRINT LEN(7)", "10 PRINT ABS(A$)", '10 A = "X"', "10 A$ = 5",
    '10 POKE "X",1', '10 FOR I = 1 TO "X"', "LIST",
  ]);
  assert.equal(text.match(/\*\*\* SYNTAX ERR/g).length, 6);
  assert.match(text, />LIST\n {3}10 PRINT 1$/);                     // the old line, every time
  const ok = await session(["INT", "NEW", '10 DIM A$(2): A$ = "HI": PRINT LEN(A$); ASC(A$); A AND B: END', "RUN"]);
  assert.match(ok.text, />RUN\n2\d+0$/);
});

test("AND and OR look at both sides even when the left decides", async () => {
  const { text } = await session(['PRINT 0 AND "X"', 'PRINT 1 OR "X"']);
  assert.equal(text.match(/\?TYPE MISMATCH ERROR/g).length, 2);
});

test("after THEN only REM itself is a remark: REMAIN and REM$ are variables", async () => {
  const { text } = await session([
    "INT", "NEW", "5 DIM REM$(1)", "10 IF 1 THEN REMAIN=7: PRINT REMAIN", '20 IF 1 THEN REM$="A": PRINT REM$',
    "30 IF 1 THEN REM: PRINT 99", "40 IF 1 THEN REM;,!?$: PRINT 98", "50 PRINT 42: END", "RUN",
  ]);
  assert.doesNotMatch(text, /ERR/);
  assert.match(text, />RUN\n7\nA\n42$/);
  // Applesoft's ROM finds REM inside REMAIN, so there it is a remark after all.
  const fp = await session(["NEW", "10 IF 1 THEN REMAIN=7: PRINT 99", "20 IF 1 THEN REM: PRINT 98", "30 PRINT 42", "RUN"]);
  assert.match(fp.text, /\]RUN\n42$/);
});

test("a DEF FN that calls itself is ?OUT OF MEMORY ERROR, and the machine goes on", { timeout: 5000 }, async () => {
  const { b, text } = await session(["NEW", "10 DEF FN A(X) = FN A(X)", "20 PRINT FN A(1)", "RUN", "PRINT 2+3"]);
  assert.match(text, /\]RUN\n\n\?OUT OF MEMORY ERROR IN 20\n\]PRINT 2\+3\n5$/);
  assert.equal(b.mode, "ready");
  const direct = await session(["NEW", "10 DEF FN B(X) = FN B(X) + 1", "RUN", "PRINT FN B(1)", "PRINT 7"]);
  assert.match(direct.text, /\?OUT OF MEMORY ERROR\n\]PRINT 7\n7$/);
  const fine = await session(["NEW", "10 DEF FN S(X) = X * X", "20 DEF FN T(X) = FN S(X) + 1", "30 PRINT FN T(3)", "RUN"]);
  assert.match(fine.text, /10$/);                                // functions calling others still work
});

test("Applesoft finds its keywords without spaces, as its ROM did", async () => {
  const { text } = await session([
    "NEW", "10 FORI=1TO3:PRINTI;:NEXTI", '20 IFX=0THENPRINT"OK"', "30 GOTO50", "40 PRINT 99",
    "50 ?\"A  B\";TAB(9);ATN(0)", "60 FOR J=A TO 1: PRINT J;: NEXT", "70 IF 1=<2 AND 3=>2 AND 1><2 THEN PRINT \"Y\"",
    "80 DATA HI THERE, 2", "90 READ A$, B: PRINT A$; B", "RUN", "LIST 10",
  ]);
  assert.match(text, /\]RUN\n123OK\nA  B    0\n01Y\nHI THERE2\n\n\]LIST 10\n\n10  FOR I = 1 TO 3: PRINT I;: NEXT \n     I$/);
  // A name holding a keyword splits as it did on the machine: SCORE is SC OR E,
  // and IF A THEN is IF AT HEN.
  const odd = await session(["NEW", "10 SCORE = 5", "20 IF A THEN 10", "RUN 10", "RUN 20"]);
  assert.equal(odd.text.match(/\?SYNTAX ERROR IN (10|20)/g).length, 2);
});

test("# is not-equal in Integer BASIC, typed or run; Applesoft has no #", async () => {
  const { text } = await session([
    "INT", "NEW", '10 DIM A$(1): A = 3: A$ = "X"', '20 IF A # 4 THEN PRINT "NE"', "30 IF A # 3 THEN PRINT 99",
    '40 IF A$ # "Y" THEN PRINT "S"', "50 PRINT (A # 3); (A # 2): END", "RUN", "PRINT 1 # 2",
  ]);
  assert.doesNotMatch(text, /ERR/);
  assert.match(text, />RUN\nNE\nS\n01\n\n>PRINT 1 # 2\n1$/);
  const fp = await session(["NEW", "PRINT 1 # 2"]);
  assert.match(fp.text, /\?SYNTAX ERROR$/);
});

test("the Monitor's MOVE ($FE2C) copies A1..A2 to A4, as DOS used it", async () => {
  // A1=$340 A2=$342 A4=$350, LDY #0, JSR MOVE, RTS
  const code = [0xa9, 0x40, 0x85, 0x3c, 0xa9, 0x03, 0x85, 0x3d, 0xa9, 0x42, 0x85, 0x3e, 0xa9, 0x03, 0x85, 0x3f,
    0xa9, 0x50, 0x85, 0x42, 0xa9, 0x03, 0x85, 0x43, 0xa0, 0x00, 0x20, 0x2c, 0xfe, 0x60];
  const pokes = code.map((v, k) => `POKE ${768 + k},${v}`);
  const { text } = await session(["NEW", ...pokes, "POKE 832,7: POKE 833,8: POKE 834,9: POKE 835,1",
    "CALL 768", "PRINT PEEK(848); PEEK(849); PEEK(850); PEEK(851); PEEK(60); PEEK(66)"]);
  // $340-$342 moved to $350-$352, $353 untouched; A1 ends at $343 (67), A4 at $353 (83)
  assert.match(text, /PEEK\(66\)\n78906783$/);
});

test("PRINT CHR$(4);\"FP\" or \"INT\" in a program starts that BASIC afresh: the program stops", async () => {
  const fp = await session(["NEW", '10 PRINT CHR$(4);"FP"', "20 PRINT 99", "RUN", "LIST"]);
  assert.match(fp.text, /\]RUN\n\n\]LIST\n$/);
  const int = await session(["NEW", '10 PRINT CHR$(4);"INT"', "20 PRINT 99", "RUN", "LIST"]);
  assert.match(int.text, /\]RUN\n>LIST$/);
  assert.equal(int.b.dialect, "int");
});

test("a DOS command DOS doesn't know is SYNTAX ERROR and stops the program; MAXFILES, CLOSE, PR#0 pass", async () => {
  const { text } = await session(["NEW", '10 PRINT CHR$(4);"FOOBAR"', "20 PRINT 99", "RUN"]);
  assert.match(text, /\]RUN\n\n\nSYNTAX ERROR\n\nBREAK IN 10$/);
  const ok = await session(["NEW", '10 D$ = CHR$(4): PRINT D$;"MAXFILES 3": PRINT D$;"CLOSE": PRINT D$;"PR#0"', "20 PRINT 5", "RUN"]);
  assert.match(ok.text, /\]RUN\n5$/);
});

test("LIST 10,30 is LIST 10-30, and LIST is a statement that goes on", async () => {
  const { text } = await session(["NEW", "10 PRINT 1", "20 PRINT 2", "30 PRINT 3", "LIST 10,20",
    "PRINT 0: LIST 20,30", '40 LIST 10,10: PRINT "GO"', "RUN 40"]);
  assert.match(text, /\]LIST 10,20\n\n10  PRINT 1\n20  PRINT 2\n\n\]PRINT 0: LIST 20,30\n0\n\n20  PRINT 2\n30  PRINT 3\n/);
  assert.match(text, /\]RUN 40\n\n10  PRINT 1\nGO$/);
  const int = await session(["INT", "NEW", "10 PRINT 1", "20 LIST 10,10: END", "RUN"]);
  assert.match(int.text, />RUN\n1\n {3}10 PRINT 1$/);
});

test("Applesoft ONERR GOTO: the ROM's error codes in PEEK(222), the line in 218/219, RESUME", async () => {
  const { text } = await session(["NEW", 
    "10 ONERR GOTO 100: PRINT \"SKIPPED\"",
    "20 X = 1 / D",
    "30 PRINT \"BACK\";X: A(11) = 1",
    "40 PRINT \"DONE\": END",
    "100 E = PEEK(222): PRINT E;\" IN \";PEEK(218) + 256 * PEEK(219)",
    "110 IF E = 133 THEN D = 4: RESUME",
    "120 GOTO 40", "RUN",
  ]);
  assert.match(text, /\]RUN\n133 IN 20\nBACK\.25\n107 IN 30\nDONE$/);
  assert.doesNotMatch(text, /\nSKIPPED|ERROR/);
});

test("ONERR: POKE 216,0 turns it off, a typed line turns it off, and a bad INPUT answer is 254", async () => {
  const off = await session(["NEW", "10 ONERR GOTO 100", "20 POKE 216,0: X = 1 / 0", "100 PRINT \"CAUGHT\"", "RUN"]);
  assert.match(off.text, /\?DIVISION BY ZERO ERROR IN 20/);
  const typed = await session(["NEW", "10 ONERR GOTO 100", "20 END", "100 PRINT \"CAUGHT\"", "RUN", "X = 1 / 0"]);
  assert.match(typed.text, /\]X = 1 \/ 0\n\n\?DIVISION BY ZERO ERROR$/);
  assert.doesNotMatch(typed.text, /\nCAUGHT/);
  const input = await session(["NEW", "10 ONERR GOTO 100", "20 INPUT N", "30 END", "100 PRINT \"CODE \";PEEK(222)", "RUN", "ABC"]);
  assert.match(input.text, /CODE 254/);
  assert.doesNotMatch(input.text, /REENTER/);
});

test("ONERR: Ctrl-C while the program runs is error 255", async () => {
  const b = createBasic({});
  for (const l of ["NEW", "10 ONERR GOTO 100", "20 GOTO 20", '100 PRINT "CODE ";PEEK(222)', "RUN"]) b.submit(l);
  await new Promise((r) => setTimeout(r, 20));
  b.interrupt();
  await settle(b);
  assert.match(b.screen().text, /\]RUN\nCODE 255/);
  assert.equal(b.mode, "ready");
  assert.doesNotMatch(b.screen().text, /BREAK/);
});

test("a window with no rows keeps printing on one row, from WNDLFT, as the Monitor's LF did", async () => {
  const { b } = await session([
    "NEW", '10 HOME: POKE 34,7: POKE 35,7: POKE 32,7: VTAB 7: PRINT "AB": PRINT "CD"', "20 TEXT: VTAB 20", "RUN",
  ]);
  const rows = b.screen().text.split("\n");
  assert.equal(rows[6], "       CD");
  assert.equal(rows[7], "");
});

test("WNDLFT and WNDWDTH: text starts at the left edge and wraps at the width; TEXT resets them", async () => {
  const { b } = await session([
    "NEW", '10 HOME: POKE 32,5: POKE 33,10: PRINT "ABCDEFGHIJKL"', '20 TEXT: VTAB 3: PRINT "X": VTAB 20', "RUN",       // TEXT (SETWND) puts the cursor on row 24
  ]);
  const rows = b.screen().text.split("\n");
  assert.deepEqual(rows.slice(0, 3), ["     ABCDEFGHIJ", "     KL", "X"]);
});

// Ten Little Robots' story, Robot Drawing and Letter Match, and Music Games'
// Rhythm games use integer variables (V%, JX% = PDL(0)).
test("integer variables: A% rounded down as INT does, -32768 to 32767, apart from A; FOR and DEF FN take none", async () => {
  const { text } = await session([
    "A% = -2.7: A = 5: B%(3) = 9.9: PRINT A%;\" \";A;\" \";B%(3)", "C% = 32768", "C% = -32768: PRINT C%",
    "FOR I% = 1 TO 2: NEXT", 'D% = "X"', "E% = -32768.5", "NEW", "10 DEF FNF(X%) = X% + 1", "RUN", "DEF FNF(X) = X + 1",
  ]);
  assert.match(text, /\n-3 5 9\n/);
  assert.match(text, /E% = -32768.5\n\n\?ILLEGAL QUANTITY ERROR\n/);
  assert.match(text, /\]RUN\n\n\?SYNTAX ERROR IN 10\n/);               // a % parameter (IIe ROM)
  assert.match(text, /X \+ 1\n\n\?ILLEGAL DIRECT ERROR$/);                // DEF only in a program
  assert.match(text, /C% = 32768\n\n\?ILLEGAL QUANTITY ERROR\n/);
  assert.match(text, /\n-32768\n/);
  assert.match(text, /NEXT\n\n\?SYNTAX ERROR\n/);
  assert.match(text, /D% = "X"\n\n\?TYPE MISMATCH ERROR\n/);
});

// The printer card in slot 1: PR#1 prints what the screen shows, PR#0 stops.
test("PR#1 prints LIST and RUN to the printer instead of the screen; PR#0 stops it", async () => {
  const { createBasic } = await import("../basic.js");
  let paper = "";
  const b = createBasic({ printer: (t) => { paper += t; } });
  for (const line of ["NEW", '10 PRINT "HI"', "PR#1", "LIST", "RUN", "PR#0", 'PRINT "NOT ON PAPER"']) {
    b.submit(line);
    while (b.mode === "running") await new Promise((r) => setTimeout(r, 0));
  }
  assert.match(paper, /^\]LIST\n\n10  PRINT "HI"\n/);
  assert.match(paper, /\]RUN\nHI\n\n\]PR#0\n$/);
  assert.equal(b.printing, false);
  const screen = b.screen().text;
  assert.doesNotMatch(screen, /\]LIST|\nHI\n/);              // on the paper only
  assert.match(screen, /NOT ON PAPER/);
});

// The IIe ROM: a function's name is read before ERRDIR, its parameter after;
// % is a SYNTAX ERROR, $ a TYPE MISMATCH. E with no digits is no exponent.
test("DEF FN with a % or $ name or parameter; 1E and 1E- read as 1", async () => {
  const { text } = await session([
    "DEF FNF$(X)=X", "DEF FNF%(X)=X", "DEF FNF(X%)=X", "10 DEF FNF$(X)=X", "RUN", "PRINT 1E;2E-;3E+;1.5E3",
  ]);
  assert.match(text, /FNF\$\(X\)=X\n\n\?TYPE MISMATCH ERROR\n/);
  assert.match(text, /FNF%\(X\)=X\n\n\?SYNTAX ERROR\n/);
  assert.match(text, /FNF\(X%\)=X\n\n\?ILLEGAL DIRECT ERROR\n/);
  assert.match(text, /\]RUN\n\n\?TYPE MISMATCH ERROR IN 10\n/);
  assert.match(text, /\n1231500$/);
});

// As the ROM ($F7E7): the byte less one, a return for each 40 past the 40th
// column. Ten Little Robots' story does HTAB 0.
test("HTAB 0 is column 16 six lines down, HTAB 41 the next line's first; 256 is too big", async () => {
  const { b, text } = await session(["HOME: HTAB 0: PRINT \"X\";: PRINT PEEK(36);\" \";PEEK(37)", "HTAB 256"]);
  assert.equal(b.screen().text.split("\n")[6], "               X16 6");
  assert.match(text, /\?ILLEGAL QUANTITY ERROR$/);
});

// Ten Little Robots' story READs DATA "X9" written DATA  "X9" (a space first).
test("DATA: the spaces before a quote aren't the string's, those in it are", async () => {
  const { text } = await session(['10 DATA  " X ", Y ,  "Z"', '20 READ A$, B$, C$: PRINT "[";A$;"][";B$;"][";C$;"]"', "RUN"]);
  assert.match(text, /RUN\n\[ X \]\[Y\]\[Z\]\n/);
});

// One stack in Applesoft: FOR looks for its variable's loop, NEXT for its
// loop, only back to the last GOSUB, and RETURN takes the subroutine's loops
// with it (Music Games' Rhythm 2: FOR PAUSE in a subroutine under FOR PA).
test("FOR and NEXT don't reach past a GOSUB; RETURN drops the subroutine's loops", async () => {
  const { text } = await session([
    '10 FOR PA = 1 TO 2: FOR J = 1 TO 2: GOSUB 100: PRINT PA;J;" ";: NEXT J: NEXT PA: PRINT: GOTO 200',
    "100 FOR PAUSE = 1 TO 3: NEXT PAUSE: RETURN",
    "200 FOR I = 1 TO 2: FOR K = 1 TO 2: FOR I = 1 TO 1: NEXT I: NEXT K",
    "RUN", "NEW", "10 GOSUB 20: NEXT I", "20 FOR I = 1 TO 2: RETURN", "RUN",
  ]);
  assert.match(text, /RUN\n41 42 \n\n\?NEXT WITHOUT FOR ERROR IN 200\n/);
  assert.match(text, /\?NEXT WITHOUT FOR ERROR IN 10$/);
});

// COUT's STORADV wrote at CH and then wrapped: an HTAB past a narrow window
// puts its character on that row, and the cursor goes to the next.
test("HTAB past a narrow window writes on that row first, then wraps", async () => {
  const { text } = await session([
    'HOME: POKE 32,10: POKE 33,20: HTAB 25: PRINT "X";: A = PEEK(36): B = PEEK(37): TEXT: PRINT PEEK(1058);" ";PEEK(1162);" ";A;" ";B',
  ]);
  assert.match(text, /X216 160 0 1$/);                      // the log has no wrap; the screen and RAM do
});

// As the ROM's FOUT ($ED34) wrote them (Kilo measured each): E, a sign, two
// digits. And E's minus, which PARSE makes a token, still the exponent's.
test("numbers past E print as FOUT did; 1E-9 is one number", async () => {
  const { text } = await session(["PRINT 1E9;\" \";1E-9;\" \";.0001;\" \";1234567890;\" \";1E38", "X=1E-9: PRINT X*1E9", "PRINT -2E-5"]);
  assert.match(text, /\n1E\+09 1E-09 1E-04 1\.23456789E\+09 1E\+38\n/);
  assert.match(text, /\n1\n/);
  assert.match(text, /\n-2E-05$/);
});

// Integer BASIC as the Apple ][ ROM ran it (agy measured each with Apple2.rom).
test("Integer BASIC: string slices, IF's one statement, TAB, 8-column commas, ASC, MOD, POP, DEL, its errors", async () => {
  const run = async (...lines) => (await session(["INT", "NEW", ...lines, "RUN"])).text.split("\n>RUN\n").at(-1);
  assert.equal(await run('10 DIM A$(10): A$="ABCDEF": PRINT A$(2,4);" ";A$(4): END'), "BCD DEF");
  assert.equal(await run('10 DIM A$(10): A$="AB": A$(3)="CD": PRINT A$;" ";LEN(A$): END'), "ABCD 4");
  assert.match(await run('10 DIM A$(3): A$="ABCD": END'), /^\*\*\* STR OVFL ERR/);
  assert.equal(await run('10 DIM A$(10): A$="HELLO": PRINT ASC(A$): END'), "200");
  assert.equal(await run('10 IF 0 THEN PRINT "NO": PRINT "YES": END'), "YES");
  const tab = await session(["INT", "NEW", '10 TAB 5: PRINT "X": END', "RUN"]);
  assert.match(tab.b.screen().text, /\n {4}X$/m);
  assert.equal(await run("10 PRINT 1,2,3,4,5: END"), "1       2       3       4       5");
  assert.equal(await run('10 PRINT -7 MOD 2;" ";7 MOD -2;" ";-7 MOD -2;" ";-6 MOD 2: END'), "-1 -1 1 0");
  assert.equal(await run("10 GOSUB 20: END", '20 POP : PRINT "POPPED": END'), "POPPED");
  assert.equal(await run("10 DIM A(5): DIM A(5): PRINT 1: END"), "1");
  assert.match(await run("10 GOTO 999: END"), /^\*\*\* BAD BRANCH ERR/);
  assert.match(await run("10 RETURN : END"), /^\*\*\* BAD RETURN ERR/);
  assert.match(await run("10 FOR I=1 TO 2: NEXT J: END"), /^\*\*\* BAD NEXT ERR/);
  assert.match(await run("10 N=N+1: GOSUB 10: END"), /^\*\*\* 16 GOSUBS ERR/);
  assert.match(await run("10 PRINT RND(0): END"), /^\*\*\* >32767 ERR/);
  const { text } = await session(["INT", "NEW", "10 PRINT 1", "20 PRINT 2", "30 PRINT 3", "DEL 20,30", "LIST"]);
  assert.match(text, /LIST\n *10 PRINT 1$/);
});

test("Applesoft: TAB is no statement, POP takes the subroutine's loops, DEL needs both numbers", async () => {
  const { text } = await session(["NEW", "10 TAB 5", "RUN", "10 GOSUB 20: PRINT \"BACK\": END", "20 FOR I=1 TO 2: POP : NEXT", "RUN", "DEL 10", "DEL 10,10", "LIST"]);
  assert.match(text, /\]RUN\n\n\?SYNTAX ERROR IN 10\n/);
  assert.match(text, /\?NEXT WITHOUT FOR ERROR IN 20\n/);
  assert.match(text, /\]DEL 10\n\n\?SYNTAX ERROR\n/);
  assert.match(text, /\]LIST\n\n20  FOR I = 1 TO 2: POP : NEXT $/);
});

// As the ROM drew a line (HGLIN, Kimi traced it): one step across or down at a
// time, a corner dot where it turns; and the page-zero state HPOSN left.
test("HPLOT TO steps as HGLIN did; HPLOT and SCALE= leave page zero as the ROM", async () => {
  const at = [8192, 9216, 9217, 10241, 10242, 11266];          // $2000 $2400 $2401 $2801 $2802 $2C02
  const { text } = await session([`HGR: HCOLOR= 3: HPLOT 0,0 TO 20,3: PRINT ${at.map((a) => `PEEK(${a})`).join(';" ";')}`,
    'HPLOT 279,191: SCALE= 3: PRINT PEEK(38);" ";PEEK(39);" ";PEEK(48);" ";PEEK(229);" ";PEEK(231)']);
  assert.match(text, /\n127 64 127 64 127 64\n/);
  assert.match(text, /\n208 63 192 39 3$/);                     // $26/$27 = $3FD0, $30 = $C0, $E5 = 39
});

// Codex's review, each measured on the ROMs.
test("Integer BASIC: DIM again grows the array, TAB to 255, STRING ERR past a string; Applesoft's float range", async () => {
  const run = async (...lines) => (await session(["INT", "NEW", ...lines, "RUN"])).text.split("\n>RUN\n").at(-1);
  assert.equal(await run("10 DIM A(2): A(2)=91", '20 DIM A(5): A(5)=92: PRINT A(2);",";A(5)', "90 END"), "91,92");
  assert.match(await run('10 DIM A$(8): A$="AB": A$(4)="X": END'), /^\*\*\* STRING ERR/);
  assert.match(await run('10 DIM A$(8): A$="AB": PRINT A$(3): END'), /^\*\*\* STRING ERR/);
  assert.match(await run('10 TAB 256: END'), /^\*\*\* >255 ERR/);
  const tab = await session(["INT", "NEW", '10 PRINT "A";: TAB 41: PRINT "X": END', "RUN"]);
  assert.match(tab.b.screen().text, /\nA\nX$/m);
  const { text } = await session(["PRINT 1E-309", "PRINT 1E39", "PRINT 1E38*10"]);
  assert.match(text, /1E-309\n0\n\n.*\n\n\?OVERFLOW ERROR\n.*\n\n\?OVERFLOW ERROR$/);
});

// Integer BASIC's commands and debugging statements, as agy measured them on Apple2.rom.
test("Integer BASIC: CLR, CON after Ctrl-C, TRACE, DSP; LOMEM: only as a command; Applesoft's NO is a variable", async () => {
  const { text } = await session(["INT", "A=7", "CLR", "PRINT A", "NEW", "10 TRACE : A=1", "20 A=A+2", "30 NO TRACE : PRINT A: END", "RUN",
    "NEW", "10 DSP A: A=1", "20 A=5", "30 NO DSP A: A=9: END", "RUN", "NEW", "10 LOMEM: 4096"]);
  assert.match(text, />PRINT A\n0\n/);
  assert.match(text, />RUN\n#20 #30 3\n/);
  assert.match(text, />RUN\n#10 A=1\n#20 A=5\n\n>NEW/);
  assert.match(text, />10 LOMEM: 4096\n\*\*\* SYNTAX ERR$/);
  const { b } = await session(["INT", '10 FOR I=1 TO 30000: NEXT I: PRINT "DONE": END']);
  b.submit("RUN"); await new Promise((r) => setTimeout(r, 20)); b.interrupt(); await settle(b); b.submit("CON"); await settle(b);
  assert.equal(b.screen().text.trimEnd().split("\n").slice(-3).join("|"), "STOPPED AT 10|>CON|DONE");
  const fp = await session(["NO=5: PRINT NO"]);
  assert.match(fp.text, /\n5$/);
});

// As Apple2.rom ran them (agy): no END is an error; a string needs DIM's
// room; LIST puts the number right in 5 columns; NOTRACE without the space.
test("Integer BASIC: *** NO END ERR, a string without DIM, LIST's numbers, NOTRACE", async () => {
  const { text } = await session(["INT", "NEW", "10 PRINT 1", "RUN", "NEW", '10 A$="HI": END', "RUN",
    "NEW", "10 TRACE : A=1", "20 NOTRACE : END", "RUN", "LIST"]);
  assert.match(text, />RUN\n1\n\*\*\* NO END ERR\n/);
  assert.match(text, />RUN\n\*\*\* STR OVFL ERR\nSTOPPED AT 10\n/);
  assert.match(text, />RUN\n#20 \n>LIST\n {3}10 TRACE : A=1\n {3}20 NOTRACE : END$/);
});

// DRAW as the ROM's two accumulators stepped it (Kimi matched 2,560 cases of
// ROT, SCALE and shape against Apple2e.rom): a turn that isn't a quarter.
test("DRAW at ROT= 7 steps as the ROM did, and leaves HPOSN's state at the last point", async () => {
  const { text } = await session([
    "POKE 232,0: POKE 233,3: POKE 768,1: POKE 769,0: POKE 770,4: POKE 771,0: POKE 772,45: POKE 773,22: POKE 774,0",
    "HGR: HCOLOR= 3: SCALE= 2: ROT= 7: DRAW 1 AT 140,100",
    'PRINT PEEK(12860);" ";PEEK(13884);" ";PEEK(14908);" ";PEEK(15932)',
    'PRINT PEEK(38);" ";PEEK(39);" ";PEEK(48);" ";PEEK(229);" ";PEEK(224);" ";PEEK(226)']);
  assert.match(text, /\n3 14 24 24\n/);
  assert.match(text, /\n168 42 132 20 140 100$/);                // $26/$27 $30 $E5 at the end; $E0/$E2 the start
});

// ERRDIR ($E306): GET, INPUT and DEF only in a program (Kilo checked them on
// the ROM). INPUT prints its prompt, or ?, first.
test("Applesoft: INPUT, GET and DEF typed without a line number are ?ILLEGAL DIRECT ERROR", async () => {
  const { text } = await session(["INPUT A", 'INPUT "AGE";A', "GET A$", "DEF FN S(X)=X*X"]);
  assert.match(text, /\]INPUT A\n\?\n\?ILLEGAL DIRECT ERROR\n/);
  assert.match(text, /\]INPUT "AGE";A\nAGE\n\?ILLEGAL DIRECT ERROR\n/);
  assert.match(text, /\]GET A\$\n\n\?ILLEGAL DIRECT ERROR\n/);
  assert.match(text, /\]DEF FN S\(X\)=X\*X\n\n\?ILLEGAL DIRECT ERROR$/);
});

// Applesoft's RND is the ROM's ($EFAE) from the cold start's seed: the same
// numbers on every machine just turned on (Kilo read them off the ROM).
test("RND: the ROM's sequence from its cold-start seed; RND(-n) starts it again", async () => {
  const { text } = await session(["PRINT RND(0)", "PRINT RND(1)", "PRINT RND(1)", "PRINT RND(1)", "X = RND(-5): PRINT RND(1)", "X = RND(-5): PRINT RND(1)"]);
  assert.match(text, /\n\.811635137\n\n.*\n\.270011996\n\n.*\n\.139756248\n\n.*\n\.690102028\n/);
  assert.equal(text.match(/\n\.407457285/g).length, 2);
});

// RESTART ($D43C) began with CRDO, a return wherever the cursor was, and so
// did the error handler ($D419): rows as the IIe's ROM and AppleWin showed them.
// DOS's commands went back without it; its errors through it.
test("back at ]: Applesoft's return first (an empty row after a full line), DOS's commands without it", async () => {
  const { text } = await session([
    "NEW", "10 PRINT 1", '20 PRINT "A";', "LIST", "RUN", "PRINT 2", "FOO", "", "LOAD HELLO", "LOCK HELLO", "LOAD NOPE", "STOP",
  ]);
  assert.equal(text, [
    "]NEW", "", "]10 PRINT 1", "", ']20 PRINT "A";', "", "]LIST", "", "10  PRINT 1", '20  PRINT "A";', "",
    "]RUN", "1", "A", "]PRINT 2", "2", "", "]FOO", "", "?SYNTAX ERROR", "]", "", "]LOAD HELLO", "]LOCK HELLO",
    "]LOAD NOPE", "", "FILE NOT FOUND", "", "]STOP", "", "BREAK",
  ].join("\n"));
});

// Integer BASIC's WARM ($E2B3) began with CROUT; storing a line and its own
// errors went to $E2B6, past it (agy, on Apple2.rom; AppleWin agrees).
test("back at >: Integer BASIC's return first, but not after a line typed in or an error", async () => {
  const { text } = await session(["INT", "PRINT 3", 'PRINT "A";', "10 PRINT 4", "LIST", "RUN", "FOO", "", "20 END", "RUN"]);
  assert.equal(text, [
    "]INT", ">PRINT 3", "3", "", '>PRINT "A";', "A", ">10 PRINT 4", ">LIST", "   10 PRINT 4", "",
    ">RUN", "4", "*** NO END ERR", ">FOO", "*** SYNTAX ERR", ">", "", ">20 END", ">RUN", "4",
  ].join("\n"));
});

// Codex checked these on the IIe ROM: LIST's column 33 counts inside the text
// window, LIST goes through COUT (INVERSE shows), and Ctrl-C at INPUT leaves
// its ? on the row.
test("LIST in a narrow window and under INVERSE; Ctrl-C at INPUT keeps its prompt", async () => {
  const { b } = await session(["NEW", '10 PRINT "ABCDEFGHIJKLMNO":PRINT "ABCDEFGHIJKLMNO"', "POKE 33,20", "HOME", "LIST"]);
  assert.match(b.screen().text, /\n10  PRINT "ABCDEFGHI\nJKLMNO": PRINT "ABCD\nEFGHIJKLMNO"\n$/);
  const { b: c } = await session(["NEW", '10 PRINT "A"', "INVERSE", "LIST", "NORMAL"]);
  assert.match(c.screen().html, /<span class="inverse">10  PRINT "A"<\/span>/);
  const { b: d } = await session(["NEW", "10 INPUT A: END", "RUN"]);
  d.interrupt(); await settle(d);
  assert.match(d.screen().text, /\]RUN\n\?\n\nBREAK IN 10$/);
});

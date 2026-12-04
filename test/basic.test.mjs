// Run with: npm test   (Node 20+)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBasic } from "../basic.js";

const settle = (b) => new Promise((r) => { const t = () => (b.mode === "running" ? setTimeout(t, 0) : r()); t(); });

// Type lines one after another, waiting for each program step; return the screen text.
async function session(lines) {
  const b = createBasic({});
  for (const line of lines) { await settle(b); b.submit(line); }
  await settle(b);
  return { b, text: b.screen().text };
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
  assert.match(b.screen().text, /HI ADA\nBREAK IN 30/);
});

test("long lines wrap at 40 columns without blank rows", async () => {
  const { text } = await session(['PRINT "' + "X".repeat(40) + '"', 'PRINT "' + "Y".repeat(45) + '"']);
  assert.match(text, /\nX{40}\n\]PRINT/);   // no blank row after a full one
  assert.match(text, /\nY{40}\nY{5}$/);
});

test("PR#6 and HELLO print the Jan 1, 1983 DOS 3.3 System Master screen", async () => {
  const { b, text } = await session(["PR#6"]);
  assert.equal(text, [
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

test("INT switches to Integer BASIC at >, FP back to Applesoft at ]", async () => {
  withDisk();
  const { b, text } = await session([
    "INT", "PRINT 7/2", "PRINT 40000", "10 PRINT 10 MOD 3", "RUN", "SAVE INTPROG",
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
  const b = createBasic({ bell: () => beeps++ });
  for (const line of ["NEW", 'MON C', '10 PRINT CHR$(4);"CATALOG"', "RUN", "PRINT CHR$(7)", "CALL -198"]) {
    await settle(b); b.submit(line);
  }
  await settle(b);
  const { text } = b.screen();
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

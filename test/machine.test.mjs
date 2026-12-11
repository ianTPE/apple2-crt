// Machine code through CALL and the Monitor. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBasic } from "../basic.js";

const settle = (b) => new Promise((r) => { const t = () => (b.mode === "running" ? setTimeout(t, 0) : r()); t(); });

// A BASIC with all it printed in .printed, and a way to POKE bytes in.
function machine(options = {}) {
  const b = createBasic({ ...options, log: (ch) => { b.printed += ch; } });
  b.printed = "";
  b.run = async (line) => { b.submit(line); await settle(b); };
  b.load = async (at, bytes) => {
    for (let k = 0; k < bytes.length; k += 12) {
      await b.run(bytes.slice(k, k + 12).map((v, j) => `POKE ${at + k + j},${v}`).join(": "));
    }
  };
  return b;
}

test("CALL runs 6502 code; COUT prints and RTS comes back to BASIC", async () => {
  const b = machine();
  // LDX #0; loop: LDA $310,X; BEQ done; JSR COUT; INX; BNE loop; done: RTS
  await b.load(0x300, [0xa2, 0, 0xbd, 0x10, 3, 0xf0, 6, 0x20, 0xed, 0xfd, 0xe8, 0xd0, 0xf5, 0x60]);
  await b.load(0x310, [0xc8, 0xc9, 0xa1, 0x8d, 0]);                 // "HI!" and a return
  await b.run('CALL 768: PRINT "BACK"');
  assert.match(b.printed, /CALL 768: PRINT "BACK"\nHI!\nBACK\n\n$/);
});

test("the Monitor: G runs code, L lists it, a BRK stops with the registers", async () => {
  const b = machine();
  await b.load(0x300, [0xa9, 0x41, 0x20, 0xed, 0xfd, 0xa2, 0x07, 0x00]);  // LDA #$41; JSR COUT; LDX #7; BRK
  await b.run("CALL -151");
  await b.run("300L");
  assert.match(b.printed, /0300- {3}A9 41 {7}LDA {3}#\$41\n0302- {3}20 ED FD {4}JSR {3}\$FDED\n0305- {3}A2 07 {7}LDX {3}#\$07\n0307- {3}00 {10}BRK\n/);
  await b.run("300G");
  // As the ROM showed a BRK: the address it pushed, two past it, and P with B set.
  assert.match(b.printed, /\*300G\nA\n0309- {4}A=41 X=07 Y=00 P=30 S=\w\w\n$/);   // G set P from $48 (0)
  assert.match(b.screen().html, /<span class="inverse flash">A<\/span>/);   // $41, no high bit: a flashing A
  assert.equal(b.screen().prompt, "*");
  await b.run("3D0G");
  assert.equal(b.screen().prompt, "]");
});

test("code that runs into the missing ROM stops as a BRK", async () => {
  const b = machine();
  await b.load(0x300, [0x20, 0x00, 0xe0 + 0x0e]);                    // JSR $EE00
  await b.run("10 CALL 768", "RUN");
  await b.run("RUN");
  assert.match(b.printed, /\nEE00- {4}A=00 X=00 Y=00 P=\w\w S=\w\w\n$/);
  assert.equal(b.screen().prompt, "*");
});

test("RDKEY waits for a key, GETLN for a line", async () => {
  const b = machine();
  // JSR RDKEY; JSR COUT; JSR GETLN; LDA $200; JSR COUT; TXA; ORA #$B0; JSR COUT; RTS
  await b.load(0x300, [0x20, 0x0c, 0xfd, 0x20, 0xed, 0xfd, 0x20, 0x6a, 0xfd, 0xad, 0x00, 0x02,
    0x20, 0xed, 0xfd, 0x8a, 0x09, 0xb0, 0x20, 0xed, 0xfd, 0x60]);
  await b.run("CALL 768");
  assert.equal(b.mode, "get");
  b.key("q"); await settle(b);
  assert.equal(b.mode, "input");
  assert.equal(b.screen().prompt, "Q]");                              // GETLN's prompt is $33's "]"
  b.submit("hello"); await settle(b);
  assert.match(b.printed, /Q\]HELLO\nH5\n$/);
});

test("a speaker loop in machine code clicks at the machine's pitch", async () => {
  const times = [];
  const b = machine({ speaker: (c) => { times.push(...c); return 0; } });
  // LDY #20; loop: LDA $C030; LDX #200; delay: DEX; BNE delay; DEY; BNE loop; RTS
  await b.load(0x300, [0xa0, 20, 0xad, 0x30, 0xc0, 0xa2, 200, 0xca, 0xd0, 0xfd, 0x88, 0xd0, 0xf5, 0x60]);
  await b.run("CALL 768");
  assert.equal(times.length, 20);
  // Each round: LDA 4, LDX 2, 200 DEX x 2 + 199 BNE taken x 3 + 1 not x 2, DEY 2, BNE 3 = 1010 cycles.
  const ms = 1010 / (315e3 / 22 * 65 / 912);
  assert.ok(times.slice(1).every((t, k) => Math.abs(t - times[k] - ms) < 0.001), String(times[1] - times[0]));
});

test("the keyboard reads anywhere in $C000-$C00F (Frogger's $C006), the speaker clicks anywhere in $C030-$C03F", async () => {
  const times = [];
  const b = machine({ speaker: (c) => { times.push(...c); return 0; } });
  b.press("A");
  await b.run("PRINT PEEK(-16384); \" \"; PEEK(-16378); \" \"; PEEK(-16369)");
  assert.match(b.printed, /\n193 193 193\n\n$/);
  // LDA $C034; LDA $C03F; RTS
  await b.load(0x300, [0xad, 0x34, 0xc0, 0xad, 0x3f, 0xc0, 0x60]);
  await b.run("CALL 768");
  assert.equal(times.length, 2);
});

test("WAIT, PLOT and HPLOT in the ROM; the ROM can't be POKEd", async () => {
  const b = machine();
  await b.run("GR");
  // LDA #6; JSR SETCOL; LDY #3; LDA #4; JSR PLOT; RTS
  await b.load(0x300, [0xa9, 6, 0x20, 0x64, 0xf8, 0xa0, 3, 0xa9, 4, 0x20, 0x00, 0xf8, 0x60]);
  await b.run("CALL 768: PRINT SCRN(3,4)");
  assert.match(b.printed, /\n6\n\n$/);
  await b.run("HGR");
  // LDX #10; LDY #0; LDA #20; JSR HPLOT; LDA #12; LDX #0; LDY #20; JSR HLIN; RTS
  await b.load(0x300, [0xa2, 10, 0xa0, 0, 0xa9, 20, 0x20, 0x57, 0xf4, 0xa9, 12, 0xa2, 0, 0xa0, 20, 0x20, 0x3a, 0xf5, 0x60]);
  await b.run("CALL 768");
  const row = b.screen().graphics.pixels.slice(20 * 280, 20 * 280 + 14);
  assert.deepEqual([...row], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0]);
  await b.run("POKE 64435,0: PRINT PEEK(64435)");                     // $FBB3 stays $06: an Apple IIe
  assert.match(b.printed, /\n6\n\n$/);
});

test("Ctrl-C stops a machine-code loop; with pace, code keeps the machine's time", async () => {
  const b = machine({ pace: true });
  await b.load(0x300, [0x4c, 0x00, 0x03]);                            // JMP $0300, for ever
  b.submit("CALL 768");
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(b.mode, "running");
  b.interrupt();
  assert.equal(b.mode, "ready");
  // LDA #0; JSR WAIT: (26 + 27 x 256 + 5 x 256^2) / 2 cycles, about 164 ms.
  await b.load(0x300, [0xa9, 0, 0x20, 0xa8, 0xfc, 0x60]);
  const t0 = performance.now();
  await b.run("CALL 768");
  const ms = performance.now() - t0;
  assert.ok(ms > 130 && ms < 400, `${ms} ms`);
});

test("frame-driven, each frame runs the machine up to its own time: even steps, none missed", async () => {
  const b = machine({ pace: true });
  await b.load(0x300, [0x4c, 0x00, 0x03]);                            // JMP $0300, for ever
  b.frameDriven = true;
  const t0 = performance.now();
  b.frame(t0);                                                        // frames are coming
  b.submit("CALL 768");
  assert.equal(b.mode, "running");
  // A display at 60 Hz: each frame's step is the time since the last frame.
  const steps = [];
  for (let k = 1; k <= 30; k++) {
    const before = b.vtime;
    b.frame(t0 + k * (1000 / 60));
    steps.push(b.vtime - before);
  }
  for (const step of steps.slice(1)) assert.ok(Math.abs(step - 1000 / 60) < 0.01, `step ${step}`);
  // A stall (the browser missed 6 frames): one frame's worth, not a race to catch up.
  const before = b.vtime;
  b.frame(t0 + 37 * (1000 / 60));
  assert.ok(b.vtime - before <= 16.01, `after a stall ${b.vtime - before}`);
  b.interrupt();
});

test("frame-driven, the timers take over when frames stop coming (a hidden tab)", async () => {
  const b = machine({ pace: true });
  await b.load(0x300, [0x4c, 0x00, 0x03]);
  b.frameDriven = true;
  b.frame(performance.now());
  b.submit("CALL 768");
  const before = b.vtime, t0 = performance.now();
  await new Promise((r) => setTimeout(r, 900));                       // no frames
  const ran = b.vtime - before, wall = performance.now() - t0;
  b.interrupt();
  assert.ok(ran > wall - 450 && ran < wall + 50, `${ran} ms of machine time in ${wall} ms`);
});

test("TUNE plays its scale through the machine-code routine at 770", async () => {
  const times = [];
  const b = machine({ speaker: (c) => { times.push(...c); return 0; } });
  await b.run("RUN TUNE");
  assert.match(b.printed, /\nC D E F G A B C B A G F E D C \n/);
  const hz = 1000 / (2 * (times[10] - times[9]));
  assert.ok(Math.abs(hz - 262) < 2, `${hz} Hz`);                      // middle C first
});

test("a cold RESET clears decimal mode, as the ROM's CLD did", async () => {
  // CLC; LDA #9; ADC #1; STA $310; RTS
  const sum = [0x18, 0xa9, 0x09, 0x69, 0x01, 0x8d, 0x10, 0x03, 0x60];
  const b = machine();
  await b.load(0x300, [0xf8, 0x60]);                                 // SED; RTS
  await b.run("CALL 768");
  b.reset();
  await b.load(0x300, sum);
  await b.run("CALL 768: PRINT PEEK(784)");
  assert.match(b.printed, /\n10\n\n$/);
});

test("COLOR= and HCOLOR= are the same in BASIC and in the ROM routines", async () => {
  const b = machine();
  // LDA #4; LDY #3; JSR PLOT; LDX #6; JSR HCOLOR; RTS
  await b.load(0x300, [0xa9, 0x04, 0xa0, 0x03, 0x20, 0x00, 0xf8, 0xa2, 0x06, 0x20, 0xec, 0xf6, 0x60]);
  await b.run("GR: COLOR= 6: CALL 768: PRINT SCRN(3,4)");
  assert.match(b.printed, /\n6\n\n$/);
  await b.load(0x310, [0xa9, 0x0b, 0x20, 0x64, 0xf8, 0x60]);       // LDA #11; JSR SETCOL; RTS
  await b.run("CALL 784: PLOT 5,5: PRINT SCRN(5,5)");
  assert.match(b.printed, /\n11\n\n$/);
  await b.run("HGR: HPLOT 0,0: PRINT PEEK(8192)");                  // HCOLOR= 6 set from code: blue lights even X, bit 7 set
  assert.match(b.printed, /\n129\n\n$/);
});

test("$F6F0, inside HCOLOR=, takes the colour from X unchecked (Math Man calls it there)", async () => {
  const b = machine();
  await b.load(0x300, [0xa2, 0x05, 0x20, 0xf0, 0xf6, 0x85, 0x06, 0x60]);  // LDX #5; JSR $F6F0; STA 6; RTS
  await b.run("CALL 768: PRINT PEEK(228); PEEK(6)");
  assert.match(b.printed, /\n170170\n\n$/);
});

test("JMP ($FFFC) resets: on through $3F2 when $3F4 checks out, else a cold start", async () => {
  const b = machine();
  // LDA #$10; STA $3F2; LDA #3; STA $3F3; JSR SETPWRC; JMP ($FFFC) -- and at $310: LDA #'R'; JSR COUT; RTS
  await b.load(0x300, [0xa9, 0x10, 0x8d, 0xf2, 0x03, 0xa9, 0x03, 0x8d, 0xf3, 0x03, 0x20, 0x6f, 0xfb, 0x6c, 0xfc, 0xff]);
  await b.load(0x310, [0xa9, 0xd2, 0x20, 0xed, 0xfd, 0x60]);
  await b.run("CALL 768");
  assert.match(b.printed, /CALL 768\nR\n$/);
  await b.run("10 PRINT 1");
  await b.load(0x30a, [0xea, 0xea, 0xea]);                          // no SETPWRC: $3F4 doesn't match
  await b.run("POKE 1012,0: CALL 768");
  await b.run("LIST");
  assert.doesNotMatch(b.printed.split("LIST").at(-1), /10 PRINT 1/);  // a cold start: the program is gone
});

test("WAIT ($FCA8) returns A = 0 with Z and C set, as the ROM did", async () => {
  const b = machine();
  // LDX #1 (Z clear); CLC; LDA #$28; JSR WAIT; PHP; PLA; STA $300; RTS
  await b.load(0x310, [0xa2, 0x01, 0x18, 0xa9, 0x28, 0x20, 0xa8, 0xfc, 0x08, 0x68, 0x8d, 0x00, 0x03, 0x60]);
  await b.run("CALL 784: PRINT PEEK(768)");
  assert.match(b.printed, /\n55\n\n$/);                             // $37 as PHP pushed it: Z and C set, N clear, as the ROM's $27
});

test("HPLOT and HLIN leave A, X, Y and the zero page as the ROM did (Math Man's MOVE takes HLIN's Y)", async () => {
  const b = machine();
  // HPLOT 279,191: LDX #$17; LDY #1; LDA #191; JSR $F457; STA/STX/STY $300-$302
  // HPOSN 10,10 then HLIN to 100,150 (a dot a row); STA/STX/STY $303-$305
  await b.load(0x310, [
    0xa2, 0x17, 0xa0, 0x01, 0xa9, 0xbf, 0x20, 0x57, 0xf4, 0x8d, 0x00, 0x03, 0x8e, 0x01, 0x03, 0x8c, 0x02, 0x03,
    0xa2, 0x0a, 0xa0, 0x00, 0xa9, 0x0a, 0x20, 0x11, 0xf4,
    0xa9, 0x64, 0xa2, 0x00, 0xa0, 0x96, 0x20, 0x3a, 0xf5, 0x8d, 0x03, 0x03, 0x8e, 0x04, 0x03, 0x8c, 0x05, 0x03, 0x60,
  ]);
  await b.run("HGR: HCOLOR=3: CALL 784: FOR I = 0 TO 5: PRINT PEEK(768 + I);\" \";: NEXT: PRINT PEEK(48); \" \"; PEEK(229); \" \"; PEEK(38) + PEEK(39) * 256");
  assert.match(b.printed, /\n64 [0-9]+ 39 4 0 14 132 14 14672\n\n$/);   // as the ROM left them; $3950 is row 150
});

test("SCRN ($F871) sets the flags as the ROM's ending did (Snake Byte branches on them)", async () => {
  const b = machine();
  // COLOR=0 at 5,5; LDY #5; LDA #5; LDX #1 (Z clear); JSR SCRN; BEQ +2; LDX #9; STX $300 ... then RTS
  await b.load(0x310, [0xa0, 0x05, 0xa9, 0x05, 0xa2, 0x01, 0x20, 0x71, 0xf8, 0xf0, 0x02, 0xa2, 0x09, 0x8e, 0x00, 0x03, 0x60]);
  await b.run("GR: COLOR=0: PLOT 5,5: CALL 784: PRINT PEEK(768)");
  assert.match(b.printed, /\n1\n\n$/);
});

test("CR, LF and $FC68 move the cursor as the Monitor's did", async () => {
  const b = machine();
  // VTAB 3: HTAB 9; JSR $FC66 (LF: column stays); LDA #'A'; JSR COUT; JSR $FC62 (CR); LDA #'B'; JSR COUT
  await b.load(0x300, [0x20, 0x66, 0xfc, 0xa9, 0xc1, 0x20, 0xed, 0xfd, 0x20, 0x62, 0xfc, 0xa9, 0xc2, 0x20, 0xed, 0xfd, 0x60]);
  await b.run("HOME: VTAB 3: HTAB 9: CALL 768");
  const rows = b.screen().text.split("\n");
  assert.equal(rows[3], "        A");
  assert.equal(rows[4].trimEnd(), "B");
});

test("slot 6's ROM adds up past 255, as Apple Pascal looks for a card", async () => {
  const b = machine();
  await b.run("S = 0: FOR I = 0 TO 255: S = S + PEEK(50688 + I): NEXT: PRINT S > 255; PEEK(50689); PEEK(50943)");
  assert.match(b.printed, /\n1320\n\n$/);
});

test("$3D0 is DOS's way back only while page 3 holds no other code there (Space Raiders puts its own)", async () => {
  const b = machine();
  await b.load(0x3d0, [0xa9, 0xd1, 0x20, 0xed, 0xfd, 0x60]);      // at $3D0: LDA #'Q'; JSR COUT; RTS
  await b.load(0x300, [0x20, 0xd0, 0x03, 0x60]);                  // JSR $3D0; RTS
  await b.run('CALL 768: PRINT "ON"');
  assert.match(b.printed, /\nQON\n\n$/);
});

test("SETPTRS then NEWSTT from code runs the Applesoft program in RAM from its start (DOS's RUN, as Dig Dug's RUNNER uses it)", async () => {
  const b = machine();
  // 10 PRINT "OK" tokenized at $801, TXTTAB there; JSR $D665; JMP $D7D2
  await b.load(0x801, [0x0b, 0x08, 0x0a, 0x00, 0xba, 0x22, 0x4f, 0x4b, 0x22, 0x00, 0x00, 0x00]);
  await b.load(0x300, [0x20, 0x65, 0xd6, 0x4c, 0xd2, 0xd7]);
  await b.run("POKE 103,1: POKE 104,8: X = 5: CALL 768");
  assert.match(b.printed, /\nOK\n\n$/);
  await b.run("PRINT X");
  assert.match(b.printed, /\n0\n\n$/);                             // CLEARed
  await b.run("LIST");
  assert.match(b.printed, /\n10  PRINT "OK"\n\n$/);
});

test("HIMEM: and LOMEM: move the pointers, the colon no statement's end", async () => {
  const b = machine();
  await b.run("A = 1: HIMEM: 16384: PRINT PEEK(115) + PEEK(116) * 256; A");
  assert.match(b.printed, /\n163841\n\n$/);
  await b.run("LOMEM: 8192: PRINT PEEK(105) + PEEK(106) * 256; A");   // and the variables are gone
  assert.match(b.printed, /\n81920\n\n$/);
  await b.run("LOMEM: 30000");
  assert.match(b.printed, /\?OUT OF MEMORY ERROR\n$/);                   // past HIMEM
  await b.run("HIMEM: 100");
  assert.match(b.printed, /\?OUT OF MEMORY ERROR\n$/);                   // below the variables
});

test("$E000 starts Applesoft cold the same way from the Monitor and from code", async () => {
  for (const enter of [["CALL -151", "E000G"], ["CALL -151", "300G"]]) {
    const b = machine();
    await b.load(0x300, [0x4c, 0x00, 0xe0]);                         // JMP $E000
    await b.run("10 PRINT 42");
    for (const line of enter) await b.run(line);
    assert.equal(b.screen().prompt, "]");
    b.printed = "";
    await b.run("LIST");
    assert.doesNotMatch(b.printed, /PRINT 42/, enter.join(" "));
  }
  const b = machine();
  await b.run("10 PRINT 42");
  for (const line of ["CALL -151", "3D0G", "LIST"]) await b.run(line);
  assert.match(b.printed, /10 PRINT 42/);                            // $3D0 is a warm start
});

test("SETINV from code changes what PRINT writes; the Monitor's printers follow INVFLG", async () => {
  const b = machine();
  await b.load(0x300, [0x20, 0x80, 0xfe, 0x60]);                     // JSR SETINV; RTS
  await b.run('CALL 768: PRINT "INV": NORMAL');
  assert.match(b.screen().html, /<span class="inverse">INV<\/span>/);
  // LDA #$AB; JSR PRBYTE; LDX #5; JSR PRBLNK; STX $320; JSR SETNORM; RTS
  await b.load(0x300, [0xa9, 0xab, 0x20, 0xda, 0xfd, 0xa2, 0x05, 0x20, 0x48, 0xf9, 0x8e, 0x20, 0x03, 0x20, 0x84, 0xfe, 0x60]);
  await b.run("INVERSE: CALL 768: NORMAL: PRINT: PRINT PEEK(800)");
  assert.match(b.screen().html, /<span class="inverse">AB {3}<\/span>/);
  assert.match(b.printed, /\n0\n\n$/);                                 // PRBLNK leaves X = 0
});

test("HLIN from code to the point it starts at plots it", async () => {
  const b = machine();
  // LDX #5; LDY #0; LDA #0; JSR HPOSN; LDA #5; LDX #0; LDY #0; JSR HLIN; RTS
  await b.load(0x300, [0xa2, 0x05, 0xa0, 0x00, 0xa9, 0x00, 0x20, 0x11, 0xf4,
    0xa9, 0x05, 0xa2, 0x00, 0xa0, 0x00, 0x20, 0x3a, 0xf5, 0x60]);
  await b.run("HGR: HCOLOR= 3: CALL 768: PRINT PEEK(8192)");
  assert.match(b.printed, /\n32\n\n$/);
});

test("SETGR from code sets the text window to rows 20-24; HGR leaves it", async () => {
  for (const [at, window] of [[0xfb40, "20 24"], [0xf3e2, "0 10"]]) {
    const b = machine();
    await b.load(0x300, [0x20, at & 0xff, at >> 8, 0x60]);           // JSR SETGR / HGR; RTS
    await b.run("POKE 35,10: CALL 768: PRINT PEEK(34); \" \"; PEEK(35)");
    assert.match(b.printed, new RegExp(`\\n${window}\\n\\n$`), at.toString(16));
  }
});

test("SETPWRC from code makes $3F4 the reset vector's check byte, $3F3 EOR $A5", async () => {
  const b = machine();
  await b.load(0x300, [0x20, 0x6f, 0xfb, 0x60]);                     // JSR SETPWRC; RTS
  await b.run('POKE 1011,3: POKE 1012,0: CALL 768: PRINT PEEK(1012)');
  assert.match(b.printed, /\n166\n\n$/);
});

test("PREAD from code gives the paddle's count in Y", async () => {
  const b = machine({ paddles: () => ({ paddle: [100, 300, 0, 0], buttons: [false, false, false] }) });
  // LDX #0; JSR PREAD; STY $320; LDX #1; JSR PREAD; STY $321; RTS
  await b.load(0x300, [0xa2, 0, 0x20, 0x1e, 0xfb, 0x8c, 0x20, 3, 0xa2, 1, 0x20, 0x1e, 0xfb, 0x8c, 0x21, 3, 0x60]);
  await b.run('CALL 768: PRINT PEEK(800); " "; PEEK(801)');
  assert.match(b.printed, /\n100 255\n\n$/);
});

test("INSDS2 from code gives an opcode's format and length less one, as the II+ ROM did", async () => {
  const b = machine();
  await b.load(0x300, [0xa9, 0, 0x20, 0x8e, 0xf8, 0x60]);           // LDA #op; JSR INSDS2; RTS
  // JSR, LDA #, JMP (), LDA (),Y, BNE, NOP, and an undocumented one: the II+ ROM's answers.
  for (const [op, format, length] of [[0x20, 0x82, 2], [0xa9, 0x21, 1], [0x6c, 0x4a, 2], [0xb1, 0x4d, 1], [0xd0, 0x9d, 1], [0xea, 0, 0], [0x02, 0, 0]]) {
    b.printed = "";
    await b.run(`POKE 769,${op}: CALL 768: PRINT PEEK(46); " "; PEEK(47)`);
    assert.match(b.printed, new RegExp(`\\n${format} ${length}\\n\\n$`), op.toString(16));
  }
});

test("SCRN's end from code ($F87B) gives A's top nibble", async () => {
  const b = machine();
  await b.load(0x300, [0xa9, 0x6c, 0x20, 0x7b, 0xf8, 0x8d, 0x20, 0x03, 0x60]); // LDA #$6C; JSR $F87B; STA $320; RTS
  await b.run("CALL 768: PRINT PEEK(800)");
  assert.match(b.printed, /\n6\n\n$/);
});

test("the language card: $C083 read twice gives RAM at $D000 to read and write, two banks of it; $C082 the ROM", async () => {
  const b = machine();
  const run = async (line) => { b.printed = ""; await b.run(line); return b.printed.split("\n").at(-3); };
  // RESET left the RAM written: an even address ($C080) stops that, and $C083 once doesn't start it.
  assert.equal(await run("X = PEEK(49280): X = PEEK(49283): POKE 53248,42: PRINT PEEK(53248); \" \"; PEEK(49170) > 127"), "0 1");
  assert.equal(await run("X = PEEK(49283): X = PEEK(49283): POKE 53248,42: POKE 57344,9: PRINT PEEK(53248)"), "42");
  assert.equal(await run("X = PEEK(49291): X = PEEK(49291): POKE 53248,7: PRINT PEEK(53248); \" \"; PEEK(49169) > 127"), "7 0");
  assert.equal(await run("X = PEEK(49283): PRINT PEEK(53248); \" \"; PEEK(57344); \" \"; PEEK(49169) > 127"), "42 9 1"); // bank 2 again; $E000 is one
  assert.equal(await run("X = PEEK(49282): PRINT PEEK(53248); \" \"; PEEK(49170) > 127"), "0 0");           // the ROM (none here)
});

test("code in the language card runs, and a ROM routine's address left 0 there is still the ROM's", async () => {
  const b = machine();
  await b.run("X = PEEK(49283): X = PEEK(49283)");                    // RAM read and written
  // At $D000: LDA #'A'; JSR COUT ($FDED, 0 in the card's RAM); RTS
  await b.load(0xd000, [0xa9, 0xc1, 0x20, 0xed, 0xfd, 0x60]);
  b.printed = "";
  await b.run("CALL 53248");
  assert.match(b.printed, /\nA\n?$/);
});

// Robotwar's editor: SETVID and SETKBD point CSW and KSW back at the Monitor
// (DOS 3.2.1 then goes through them), SETWND sets the window's top, NXTCHAR
// ($FD75) reads on into $200 from X.
test("SETVID, SETKBD, SETWND; NXTCHAR goes on with the line from X", async () => {
  const b = machine();
  // LDA #0: STA $36: STA $37: JSR SETVID: JSR SETKBD: LDA #5: JSR SETWND: RTS
  await b.load(0x300, [0xa9, 0, 0x85, 0x36, 0x85, 0x37, 0x20, 0x93, 0xfe, 0x20, 0x89, 0xfe, 0xa9, 5, 0x20, 0x4b, 0xfb, 0x60]);
  await b.run("CALL 768: PRINT PEEK(54);\" \";PEEK(55);\" \";PEEK(56);\" \";PEEK(57);\" \";PEEK(34);\" \";PEEK(35);\" \";PEEK(37)");
  assert.match(b.printed, /\n240 253 27 253 5 24 23\n/);
  // LDA #$C1: STA $200: LDX #1: JSR NXTCHAR: STX $340: RTS
  await b.run("TEXT");
  await b.load(0x300, [0xa9, 0xc1, 0x8d, 0x00, 0x02, 0xa2, 1, 0x20, 0x75, 0xfd, 0x8e, 0x40, 0x03, 0x60]);
  await b.run("CALL 768");
  b.submit("BC"); await settle(b);
  await b.run('PRINT PEEK(832);" ";PEEK(512);PEEK(513);PEEK(514);PEEK(515)');
  assert.match(b.printed, /\n3 193194195141\n/);
});

// Robotwar's scheduler reads a typed number with FIN ($EC4A), its test bench
// steps with MUL10 ($EA39) and DIV10 ($EA55); GETADR puts FAC in $50, $51.
test("FIN reads a number at TXTPTR into FAC; MUL10 and DIV10", async () => {
  const b = machine();
  const fin = (ops) => [0xa9, 0x50, 0x85, 0xb8, 0xa9, 3, 0x85, 0xb9, 0x20, 0x4a, 0xec, ...ops, 0x20, 0x52, 0xe7, 0x60];
  await b.load(0x350, [...Buffer.from(" 1234:")]);
  await b.load(0x300, fin([0x20, 0x39, 0xea]));                           // FIN, MUL10, GETADR
  await b.run('CALL 768: PRINT PEEK(80) + PEEK(81) * 256;" ";PEEK(184)');
  assert.match(b.printed, /\n12340 85\n/);                               // TXTPTR at the ":"
  await b.load(0x300, fin([0x20, 0x55, 0xea, 0x20, 0x39, 0xea, 0x20, 0x55, 0xea, 0x20, 0x55, 0xea])); // /10 *10 /10 /10
  await b.run("CALL 768: PRINT PEEK(80) + PEEK(81) * 256");
  assert.match(b.printed, /\n12\n\n$/);
});

// As the ROM: BLTU's loop leaves in A the last byte it copied, before the
// page step; CLEARC leaves X $F8 and Y its return address's low byte.
test("BLTU's loop leaves A the last byte copied; CLEARC leaves X and Y as the ROM did", async () => {
  const b = machine();
  await b.run("POKE 150,0: POKE 151,48: POKE 148,0: POKE 149,49: POKE 12288,165: POKE 12032,90: POKE 12289,7");
  // LDX #1: LDY #1: JSR $D3C3: STA $340: RTS
  await b.load(0x300, [0xa2, 1, 0xa0, 1, 0x20, 0xc3, 0xd3, 0x8d, 0x40, 0x03, 0x60]);
  await b.run('CALL 768: PRINT PEEK(832);" ";PEEK(12544);" ";PEEK(12545)');
  assert.match(b.printed, /\n165 165 7\n/);
  // LDX #1: JSR CLEARC: STX $340: STY $341: JMP $C0FF (back to BASIC: CLEARC left only its own return)
  await b.load(0x310, [0xa2, 1, 0x20, 0x6c, 0xd6, 0x8e, 0x40, 0x03, 0x8c, 0x41, 0x03, 0x4c, 0xff, 0xc0]);
  await b.run('A = 1: CALL 784: PRINT PEEK(832);" ";PEEK(833);" ";A');
  assert.match(b.printed, /\n248 20 0\n/);
});

// From the ROM: MUL10's exponent past $FF is ?OVERFLOW ERROR; FIN takes E in
// capitals only, an E with no digits as E0, and one too big is ?OVERFLOW
// ERROR; SETVID and SETKBD leave $3E 0; GETLN leaves the return in A.
test("MUL10 and FIN overflow; FIN's E; SETVID clears $3E; GETLN returns $8D in A", async () => {
  const b = machine();
  const fin = (text, ops) => [...Buffer.from(text + ":")].concat([0]).length && [
    0xa9, 0x50, 0x85, 0xb8, 0xa9, 3, 0x85, 0xb9, 0x20, 0x4a, 0xec, ...ops, 0x20, 0x52, 0xe7, 0x60];
  const at = async (text, ops) => { await b.load(0x350, [...Buffer.from(text + ":")]); await b.load(0x300, fin(text, ops)); };
  await at("1E", []);
  await b.run("CALL 768: PRINT PEEK(80) + PEEK(81) * 256;\" \";PEEK(184)");
  assert.match(b.printed, /\n1 82\n/);
  await at("3e2", []);
  await b.run("CALL 768: PRINT PEEK(80) + PEEK(81) * 256;\" \";PEEK(184)");
  assert.match(b.printed, /\n3 81\n/);                                  // stops at the small e
  await at("1E39", []);
  await b.run("CALL 768");
  assert.match(b.printed, /\?OVERFLOW ERROR\n$/);
  await at("1E37", [0x20, 0x39, 0xea, 0x20, 0x39, 0xea, 0x20, 0x39, 0xea]);
  await b.run("CALL 768");
  assert.match(b.printed, /CALL 768\n\n\?OVERFLOW ERROR\n$/);   // $D412's CRDO first
  // POKE 62,7: JSR SETVID; JSR GETLN; STA $340; RTS
  await b.load(0x300, [0x20, 0x93, 0xfe, 0x20, 0x6a, 0xfd, 0x8d, 0x40, 0x03, 0x60]);
  await b.run("POKE 62,7: CALL 768");
  b.submit("HI"); await settle(b);
  await b.run('PRINT PEEK(62);" ";PEEK(832)');
  assert.match(b.printed, /\n0 141\n\n$/);
});

// The Monitor's line as the ROM read it (Codex checked each against the ROM).
test("the Monitor: return goes on, . and : go on from before, several items a line, M V + - I N Ctrl-E", async () => {
  const b = machine();
  await b.load(0x300, [...Array(16).keys()]);
  await b.run("CALL -151");
  const ask = async (line) => { b.printed = ""; await b.run(line); return b.printed.replace(/^\*.*\n/, ""); };
  assert.equal(await ask("300"), "\n0300- 00\n");                      // PRA1 returns first ($FD96)
  assert.equal(await ask(""), " 01 02 03 04 05 06 07\n");               // on to the next 8, no address
  assert.equal(await ask(".30A"), "\n0308- 08 09 0A\n");                   // . alone: on from A1
  assert.equal(await ask("310.30F"), "\n0310- 00\n");                      // the first byte, whatever the end
  assert.equal(await ask("300 301 302"), "\n0300- 00\n0301- 01\n0302- 02\n");
  await ask("300: A9 01 60"); await ask(": 11 22");
  assert.equal(await ask("300.304"), "\n0300- A9 01 60 11 22\n");          // : alone goes on from A3
  await ask("5000: C1 C2");
  await ask("300<5000.5001M");
  assert.equal(await ask("300.301"), "\n0300- C1 C2\n");
  await ask("5000: 07");
  assert.equal(await ask("300<5000.5001V"), "\n5000-07 (C1)\n");          // only what differs
  assert.equal(await ask("1+2"), "=03\n");
  assert.equal(await ask("10-2"), "=0E\n");
  assert.equal(await ask("300: A9 Q"), "\n");                            // Q beeps; A9 is in already; GETLNZ's return
  assert.equal(await ask("300"), "\n0300- A9\n");
  await ask("I");                                                       // INVFLG $3F: what follows prints inverse
  await ask("300");
  assert.match(b.screen().html, /<span class="inverse">0300- A9<\/span>/);
  await ask("N");
  await ask("310: A9 01 A2 02 A0 03 C9 01 00");                         // LDA #1: LDX #2: LDY #3: CMP #1: BRK
  assert.match(await ask("310G"), /^\n031A- {4}A=01 X=02 Y=03 P=33 S=F9\n$/);   // S as the ROM's Monitor left it
  assert.equal(await ask("\x05"), "\n A=01 X=02 Y=03 P=33 S=" + b.printed.slice(-3, -1) + "\n");
  await b.run("\x03");
  assert.equal(b.screen().prompt, "]");
});

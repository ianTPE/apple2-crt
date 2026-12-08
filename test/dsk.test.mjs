// Real disk images: a DOS 3.3 disk built here byte by byte, read back by
// dsk.js, and put in the drive of the BASIC.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readDisk, detokenizeApplesoft, detokenizeInteger, APPLESOFT_TOKENS, DISK_BYTES } from "../dsk.js";
import { createBasic } from "../basic.js";

// Applesoft's tokens for a line of a test program (no spaces in keywords,
// nothing needing the AT rule: these programs are written for it).
function tokenizeLine(text) {
  const out = [];
  for (let i = 0; i < text.length;) {
    if (text[i] === '"') {
      const end = text.indexOf('"', i + 1);
      for (const ch of text.slice(i, end + 1)) out.push(ch.charCodeAt(0));
      i = end + 1; continue;
    }
    const k = APPLESOFT_TOKENS.findIndex((w) => text.startsWith(w, i));
    if (k < 0) { if (text[i] !== " ") out.push(text.charCodeAt(i)); i++; continue; }
    out.push(0x80 + k); i += APPLESOFT_TOKENS[k].length;
    if (APPLESOFT_TOKENS[k] === "REM") { for (const ch of text.slice(i)) out.push(ch.charCodeAt(0)); break; }
  }
  return out;
}
// A file of type A: its length, then the lines as they sat from $0801.
function applesoftFile(lines) {
  const body = [];
  let addr = 0x801;
  for (const [n, text] of lines) {
    const tokens = tokenizeLine(text);
    addr += 4 + tokens.length + 1;
    body.push(addr & 255, addr >> 8, n & 255, n >> 8, ...tokens, 0);
  }
  body.push(0, 0);
  return [body.length & 255, body.length >> 8, ...body];
}

// A disk: VTOC at 17/0, one catalog sector at 17/15, files from track 18 on.
function buildDisk(files, volume = 254) {
  const disk = new Uint8Array(DISK_BYTES);
  const sector = (t, s) => disk.subarray((t * 16 + s) * 256, (t * 16 + s + 1) * 256);
  const vtoc = sector(17, 0);
  vtoc[1] = 17; vtoc[2] = 15; vtoc[3] = 3; vtoc[6] = volume; vtoc[0x27] = 122; vtoc[0x34] = 35; vtoc[0x35] = 16;
  const cat = sector(17, 15);
  let t = 18, s = 0;
  files.forEach((f, k) => {
    const e = 0x0b + k * 35;
    const listT = t, listS = s;
    const data = f.bytes ?? [];
    const dataSectors = Math.max(1, Math.ceil(data.length / 256));
    const list = sector(listT, listS);
    for (let d = 0; d < dataSectors; d++) {
      s++; if (s > 15) { t++; s = 0; }
      list[0x0c + d * 2] = t; list[0x0d + d * 2] = s;
      sector(t, s).set(data.slice(d * 256, d * 256 + 256));
    }
    s++; if (s > 15) { t++; s = 0; }
    cat[e] = f.deleted ? 0xff : listT; cat[e + 1] = listS;
    cat[e + 2] = ({ T: 0, I: 1, A: 2, B: 4 })[f.type] | (f.locked ? 0x80 : 0);
    for (let c = 0; c < 30; c++) cat[e + 3 + c] = (f.name.charCodeAt(c) || 32) | 0x80;
    cat[e + 33] = dataSectors + 1;
  });
  return disk;
}
// The same disk in ProDOS order (.po).
function toProdosOrder(disk) {
  const order = [0, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 15];
  const po = new Uint8Array(DISK_BYTES);
  for (let t = 0; t < 35; t++) for (let d = 0; d < 16; d++) {
    po.set(disk.subarray((t * 16 + d) * 256, (t * 16 + d + 1) * 256), (t * 16 + order[d]) * 256);
  }
  return po;
}

const HELLO = [
  [10, "HOME"],
  [20, 'PRINT "HELLO FROM THE DISK"'],
  [30, "FOR I=1 TO 3:PRINT I;:NEXT"],
  [40, "PRINT:REM  A REMARK, KEPT"],
];
const GAME = [[10, 'PRINT "GAME"'], [20, "END"]];
const sampleDisk = () => buildDisk([
  { name: "HELLO", type: "A", bytes: applesoftFile(HELLO) },
  { name: "OLD ONE", type: "A", bytes: applesoftFile(GAME), deleted: true },
  { name: "MY GAME", type: "A", locked: true, bytes: applesoftFile(GAME) },
  { name: "PICTURE", type: "B", bytes: [0, 0x20, 4, 0, 1, 2, 3, 4] },
  { name: "NOTES", type: "T", bytes: [0xc8, 0xc9, 0x8d] },
], 17);

const settle = (b) => new Promise((resolve) => {
  const tick = () => (b.mode === "running" ? setTimeout(tick, 0) : resolve());
  tick();
});
async function drive(bytes, lines) {
  let text = "";
  const b = createBasic({ log: (ch) => { text += ch; } });
  const inserted = b.insertDisk(bytes);
  for (const line of lines) { await settle(b); b.submit(line); }
  await settle(b);
  return { b, inserted, text: text.replace(/\s+$/, "") };
}

test("readDisk lists a DOS 3.3 catalog: types, locks, sector counts, deleted files left out", () => {
  const { volume, files } = readDisk(sampleDisk());
  assert.equal(volume, 17);
  assert.deepEqual(files.map((f) => [f.name, f.type, f.locked, f.sectors]), [
    ["HELLO", "A", false, 2], ["MY GAME", "A", true, 2], ["PICTURE", "B", false, 2], ["NOTES", "T", false, 2],
  ]);
  assert.deepEqual([...readDisk(sampleDisk()).files[2].data().slice(0, 8)], [0, 0x20, 4, 0, 1, 2, 3, 4]);
});

test("detokenizeApplesoft turns a program's tokens back into text", () => {
  const hello = readDisk(sampleDisk()).files[0];
  assert.deepEqual(detokenizeApplesoft(hello.data()), [
    [10, "HOME"], [20, 'PRINT "HELLO FROM THE DISK"'], [30, "FOR I = 1 TO 3: PRINT I;: NEXT"],
    [40, "PRINT : REM   A REMARK, KEPT"],                     // the remark's own spaces, after REM's
  ]);
});

test("a .po image (ProDOS order) reads the same", async () => {
  const a = readDisk(sampleDisk()), b = readDisk(toProdosOrder(sampleDisk()), { prodosOrder: true });
  assert.deepEqual(b.files.map((f) => f.name), a.files.map((f) => f.name));
  assert.deepEqual([...b.files[0].data()], [...a.files[0].data()]);
  let text = "";
  const basic = createBasic({ log: (ch) => { text += ch; } });
  basic.insertDisk(toProdosOrder(sampleDisk()), "GAMES.PO");
  basic.submit("RUN HELLO"); await settle(basic);
  assert.match(text, /HELLO FROM THE DISK\n123/);
});

test("a disk in the drive: CATALOG, RUN and LOAD, LIST", async () => {
  const { inserted, text } = await drive(sampleDisk(), ["CATALOG", "RUN HELLO", "LOAD MY GAME,S6,D1", "LIST"]);
  assert.deepEqual(inserted, { volume: 17, files: 4 });
  assert.match(text, /\]CATALOG\n\nDISK VOLUME 017\n\n A 002 HELLO\n\*A 002 MY GAME\n B 002 PICTURE\n T 002 NOTES\n\n/);
  assert.match(text, /HELLO FROM THE DISK\n123\n\n\]LOAD MY GAME,S6,D1\n\]LIST\n\n10  PRINT "GAME"\n20  END$/);
});

test("the disk is write-protected, and binary and text files don't LOAD", async () => {
  const { text } = await drive(sampleDisk(), [
    "10 PRINT 1", "SAVE MINE", "DELETE HELLO", "LOCK HELLO", "RENAME HELLO,HI", "INIT NEW",
    "LOAD PICTURE", "RUN NOTES", "LOAD NOPE", "VERIFY HELLO",
  ]);
  assert.equal(text.match(/WRITE PROTECTED/g).length, 5);
  assert.equal(text.match(/FILE TYPE MISMATCH/g).length, 2);
  assert.match(text, /\]LOAD NOPE\n\nFILE NOT FOUND\n\n\]VERIFY HELLO$/);
});

test("PR#6 runs the disk's HELLO; the power switch brings back the System Master", async () => {
  const { b, text } = await drive(sampleDisk(), ["PR#6"]);
  assert.match(text, /\]PR#6\n.*HELLO FROM THE DISK\n123$/s);
  b.bootHello(); await settle(b);
  let after = "";
  const c = createBasic({ log: (ch) => { after += ch; } });
  c.insertDisk(sampleDisk()); c.bootHello(); await settle(c);
  c.submit("CATALOG");
  assert.match(after, /\*A \d{3} HELLO\n/);
  assert.doesNotMatch(after, /MY GAME/);
});

test("something that isn't a DOS 3.3 disk is I/O ERROR, and the drive keeps its disk", async () => {
  let text = "";
  const b = createBasic({ log: (ch) => { text += ch; } });
  assert.equal(b.insertDisk(new Uint8Array(1000)), null);
  assert.equal(b.insertDisk(new Uint8Array(DISK_BYTES)), null);
  b.submit("CATALOG");
  assert.equal(text.match(/I\/O ERROR/g).length, 2);
  assert.match(text, /GUESS/);                                  // still the System Master
});

// An Integer BASIC file, byte by byte as the ROM kept it: each line its
// length, its number, its tokens and $01. Text and names have bit 7 set; a
// number is $B0 + its first digit, then its value.
const high = (s) => [...s].map((c) => c.charCodeAt(0) | 0x80);
const num = (v) => [0xb0 + Number(String(v)[0]), v & 255, v >> 8];
const intLine = (n, tokens) => [tokens.length + 4, n & 255, n >> 8, ...tokens, 0x01];
function integerFile(lines) {
  const body = lines.flat();
  return [body.length & 255, body.length >> 8, ...body];
}
const INT_PROGRAM = integerFile([
  intLine(10, [0x61, 0x28, ...high("HI THERE"), 0x29]),                         // PRINT "HI THERE"
  intLine(20, [...high("X1"), 0x71, ...num(5), 0x03, 0x62, ...high("X1")]),       // X1=5: PRINT X1
  intLine(30, [0x5d, ...high(" NOTE: $5!")]),                                    // REM NOTE: $5!
  intLine(40, [0x60, ...high("X1"), 0x19, ...num(3), 0x25, 0x61, 0x28, ...high("BIG"), 0x29]), // IF X1>3 THEN PRINT "BIG"
  intLine(50, [0x4e, ...high("A"), 0x40, 0x22, ...num(5), 0x72, 0x03,             // DIM A$(5):
    ...high("A"), 0x40, 0x70, 0x28, ...high("OK"), 0x29, 0x03, 0x61, ...high("A"), 0x40]), // A$="OK": PRINT A$
  intLine(60, [0x51]),                                                         // END
]);

test("detokenizeInteger unpacks Integer BASIC's tokens as LIST did", () => {
  assert.deepEqual(detokenizeInteger(new Uint8Array(INT_PROGRAM)), [
    [10, 'PRINT "HI THERE"'], [20, "X1 = 5: PRINT X1"], [30, "REM  NOTE: $5!"],
    [40, 'IF X1 > 3 THEN PRINT "BIG"'], [50, 'DIM A$ (5): A$ = "OK": PRINT A$'], [60, "END"],
  ]);
});

test("an Integer BASIC file on a disk: CATALOG shows I, RUN switches to Integer BASIC", async () => {
  const disk = buildDisk([{ name: "INTPROG", type: "I", bytes: INT_PROGRAM }]);
  const { b, text } = await drive(disk, ["CATALOG", "RUN INTPROG", "LIST 20"]);
  assert.match(text, / I 002 INTPROG\n/);
  assert.match(text, /\]RUN INTPROG\nHI THERE\n5\nBIG\nOK\n\n>LIST 20\n {3}20 X1 = 5: PRINT X1$/);
  assert.equal(b.dialect, "int");
});

// LDA #"H" JSR COUT LDA #"I" JSR COUT RTS, to load at $300.
const CODE = [0xa9, 0xc8, 0x20, 0xed, 0xfd, 0xa9, 0xc9, 0x20, 0xed, 0xfd, 0x60];
const codeDisk = () => buildDisk([
  { name: "PICTURE", type: "B", bytes: [0, 0x20, 4, 0, 1, 2, 3, 4] },
  { name: "CODE", type: "B", bytes: [0, 3, CODE.length, 0, ...CODE] },
  { name: "HELLO", type: "A", bytes: applesoftFile(HELLO) },
]);

test("BLOAD puts a B file's bytes where it says, or at ,A for ,L bytes", async () => {
  const { text } = await drive(codeDisk(), [
    "BLOAD PICTURE", "PRINT PEEK(8192); PEEK(8193); PEEK(8194); PEEK(8195)",
    "BLOAD PICTURE,A$300,L2,S6,D1", "PRINT PEEK(768); PEEK(769); PEEK(770)",
    "BLOAD PICTURE,A800", "PRINT PEEK(803)",
    "BLOAD HELLO", "BLOAD NOPE", "BLOAD PICTURE,X1", "BSAVE NEWPIC,A$2000,L4",
  ]);
  assert.match(text, /\]PRINT PEEK\(8192\); PEEK\(8193\); PEEK\(8194\); PEEK\(8195\)\n1234\n/);
  assert.match(text, /\]PRINT PEEK\(768\); PEEK\(769\); PEEK\(770\)\n120\n/);
  assert.match(text, /\]PRINT PEEK\(803\)\n4\n/);
  const dos = await drive(codeDisk(), [
    "BLOAD PICTURE", "PRINT PEEK(43616); PEEK(43617); PEEK(43634); PEEK(43635)",
    "BLOAD PICTURE,A$300,L2", "PRINT PEEK(43616); PEEK(43617); PEEK(43634); PEEK(43635)",
  ]);
  // DOS's last BLOAD: length at $AA60, address at $AA72
  assert.match(dos.text, /PEEK\(43635\)\n40032\n.*PEEK\(43635\)\n2003$/s);
  assert.match(text, /\]BLOAD HELLO\n\nFILE TYPE MISMATCH\n\n\]BLOAD NOPE\n\nFILE NOT FOUND\n\n\]BLOAD PICTURE,X1\n\n\?SYNTAX ERROR\n\]BSAVE NEWPIC,A\$2000,L4\n\nWRITE PROTECTED$/);
});

test("BSAVE over a B file on the disk replaces it while the disk is in; HELLO isn't B", async () => {
  const { text } = await drive(codeDisk(), [
    "POKE 768, 9: POKE 769, 8: POKE 770, 7", "BSAVE PICTURE,A$300,L3",
    "POKE 768, 0: POKE 769, 0", "BLOAD PICTURE", "PRINT PEEK(768); PEEK(769); PEEK(770); PEEK(43616)",
    "BSAVE HELLO,A$300,L3", "BSAVE PICTURE,A$300",
  ]);
  assert.match(text, /PEEK\(43616\)\n9873\n/);
  assert.match(text, /\]BSAVE HELLO,A\$300,L3\n\nWRITE PROTECTED\n\n\]BSAVE PICTURE,A\$300\n\n\?SYNTAX ERROR$/);
});

// & T a,b, as Music Games' & TY,X: at $300, CMP #'T' ; BNE SYNERR ; JSR CHRGET ;
// JSR GETBYT ; STX $00 ; JSR CHKCOM ; JSR GETBYT ; STX $01 ; RTS.
const AMP = [0xc9, 0x54, 0xd0, 0x11, 0x20, 0xb1, 0x00, 0x20, 0xf8, 0xe6, 0x86, 0x00, 0x20, 0xbe, 0xde,
  0x20, 0xf8, 0xe6, 0x86, 0x01, 0x60, 0x4c, 0xc9, 0xde];
test("& runs the program's routine through $3F5: CHRGET, GETBYT and CHKCOM read on in its line", async () => {
  const disk = () => buildDisk([
    { name: "AMP", type: "B", bytes: [0, 3, AMP.length, 0, ...AMP] },
    { name: "PROG", type: "A", bytes: applesoftFile([
      [10, 'POKE 1013,76:POKE 1014,0:POKE 1015,3:PRINT CHR$(4)"BLOAD AMP"'],
      [20, 'Y=7:X=2*3:& T Y+1,X:PRINT "BACK";PEEK(0);" ";PEEK(1)'],
      [30, "IF Y THEN & T 2,3:PRINT PEEK(0);PEEK(1)"],
      [40, "& T 300,1"],
    ]) },
  ]);
  const { text } = await drive(disk(), ["RUN PROG", "& T1,2", "PRINT PEEK(0);PEEK(1)"]);
  assert.match(text, /BACK8 6\n23\n\n\?ILLEGAL QUANTITY ERROR IN 40\n/);
  assert.match(text, /\]& T1,2\n\n\]PRINT PEEK\(0\);PEEK\(1\)\n12$/);
});

test("& passes the raw token stream in typed and direct lines, then resumes at a colon or the next line", async () => {
  const RAW = [0x8d, 0, 3, 0x20, 0xb1, 0, 0x60];       // STA $300 ; JSR CHRGET ; RTS
  const { text } = await drive(buildDisk([
    { name: "RAW", type: "B", bytes: [0x10, 3, RAW.length, 0, ...RAW] },
  ]), [
    "POKE 1013,76:POKE 1014,16:POKE 1015,3", 'PRINT CHR$(4)"BLOAD RAW"',
    '10 IF 1 THEN & @:PRINT "TYPED"', '20 PRINT "NEXT"', "RUN",
    '& @:PRINT "DIRECT"', "PRINT PEEK(768)",
    "POKE 784,230:POKE 785,0:POKE 786,96", "&", "PRINT PEEK(0)",
  ]);
  assert.match(text, /RUN\nTYPED\nNEXT\n/);
  assert.match(text, /& @:PRINT "DIRECT"\nDIRECT\n/);
  assert.match(text, /PRINT PEEK\(768\)\n64\n/);
  assert.match(text, /\]&\n\n\]PRINT PEEK\(0\)\n1$/);
});

// & L n and & B, as Ten Little Robots' & LOMEM: n: L is SYNCHR, FRMNUM, GETADR
// (n to $00, $01), then JMP CLEARC; B copies $4000-$4003 to $5000 with BLTU's loop.
const AMP2 = [0xc9, 0x42, 0xf0, 0x18, 0xa9, 0x4c, 0x20, 0xc0, 0xde, 0x20, 0x67, 0xdd, 0x20, 0x52, 0xe7,
  0xa5, 0x50, 0x85, 0x00, 0xa5, 0x51, 0x85, 0x01, 0x4c, 0x6c, 0xd6, 0xea, 0xea,
  0x20, 0xb1, 0x00, 0xa9, 0x00, 0x85, 0x96, 0xa9, 0x40, 0x85, 0x97, 0xa9, 0x00, 0x85, 0x94, 0xa9, 0x50, 0x85, 0x95,
  0xa2, 0x01, 0xa0, 0x03, 0x20, 0xc3, 0xd3, 0x60];
test("& with FRMNUM, GETADR and CLEAR (variables gone), and BLTU's copying loop", async () => {
  const { text } = await drive(buildDisk([
    { name: "AMP2", type: "B", bytes: [0, 3, AMP2.length, 0, ...AMP2] },
    { name: "PROG", type: "A", bytes: applesoftFile([
      [10, 'POKE 1013,76:POKE 1014,0:POKE 1015,3:PRINT CHR$(4)"BLOAD AMP2"'],
      [20, 'A=5:& L 4660:PRINT A;" ";PEEK(0);" ";PEEK(1)'],
      [30, "FOR I=0 TO 3:POKE 16384+I,I+1:NEXT:& B:PRINT PEEK(20480);PEEK(20483)"],
    ]) },
  ]), ["RUN PROG"]);
  assert.match(text, /\n0 52 18\n14$/);
});

test("a program saved from elsewhere ($6001) has its links fixed when loaded, as DOS's LOAD did", async () => {
  const file = applesoftFile([
    [10, 'POKE 1013,76:POKE 1014,0:POKE 1015,3:PRINT CHR$(4)"BLOAD AMP"'],
    [20, "& T 4,5:PRINT PEEK(0);PEEK(1)"],
  ]);
  // Its links as they were at $6001.
  for (let at = 2; file[at] | file[at + 1]; ) {
    const next = (file[at] | (file[at + 1] << 8)) - 0x801 + 2;
    const link = next - 2 + 0x6001;
    file[at] = link & 255; file[at + 1] = link >> 8;
    at = next;
  }
  const { text } = await drive(buildDisk([
    { name: "AMP", type: "B", bytes: [0, 3, AMP.length, 0, ...AMP] },
    { name: "PROG", type: "A", bytes: file },
  ]), ["RUN PROG", "PRINT PEEK(2049) + PEEK(2050) * 256"]);
  assert.match(text, /\n45\n/);
  assert.match(text, /\]PRINT PEEK\(2049\) \+ PEEK\(2050\) \* 256\n20\d\d$/);
});

// Ten Little Robots' MENU: its names are COLR$ and CO$ for one variable, its
// last line runs the next program with PRINT CHR$(4);"RUN";A$; (the CR when it
// ends hands DOS the command), and it has moved TXTTAB to $6001 (& LOMEM:), so
// the program it runs is LOADed there, not on top of its machine code at $800.
test("Applesoft names count to two characters; CHR$(4) with ; runs when the program ends; LOAD goes to TXTTAB", async () => {
  const { text } = await drive(buildDisk([
    { name: "MENU", type: "A", bytes: applesoftFile([
      [10, 'COLR$ = "RED":PRINT CO$;LEN(COOL$):NUMB = 3:PRINT NU'],
      [20, 'POKE 103,1:POKE 104,96:A$ = "NEXT":PRINT CHR$(4);"RUN ";A$;'],
    ]) },
    { name: "NEXT", type: "A", bytes: applesoftFile([[10, "PRINT PEEK(103) + PEEK(104) * 256"]]) },
  ]), ["RUN MENU"]);
  assert.match(text, /RED3\n3\n24577$/);
});

// LDA #23: STA $25: INC $25: LDA $25: STA $340 (CV past 23, a BRUN program's
// own RAM, as Ten Little Robots' T3 counts it), WNDLFT 4 ($20) then LDA #5:
// JSR VTABZ: the row's base plus WNDLFT in BASL, BASH ($28, $29) to $341, $342.
const ROW = [0xa9, 23, 0x85, 0x25, 0xe6, 0x25, 0xa5, 0x25, 0x8d, 0x40, 0x03,
  0xa9, 4, 0x85, 0x20, 0xa9, 5, 0x20, 0x24, 0xfc, 0xa5, 0x28, 0x8d, 0x41, 0x03, 0xa5, 0x29, 0x8d, 0x42, 0x03,
  0xa9, 0, 0x85, 0x20, 0x60];
test("a program's BRUN owns CV ($25) past 23; VTABZ ($FC24) adds WNDLFT", async () => {
  const { text } = await drive(buildDisk([
    { name: "ROW", type: "B", bytes: [0, 3, ROW.length, 0, ...ROW] },
    { name: "PROG", type: "A", bytes: applesoftFile([[10, 'PRINT CHR$(4)"BRUN ROW"'], [20, 'PRINT PEEK(832);" ";PEEK(833);" ";PEEK(834)']]) },
  ]), ["RUN PROG"]);
  assert.match(text, /\n24 132 6$/);                     // 24, $84 = $80 + 4, $06
});

// After DOS 3.3's CALL 1002 (JMP $A851) CSW is DOS's $9EBD, and the program's
// own hook waits at $AA53: PRINT goes through it (Ten Little Robots' T3 draws
// MENU's text on the hi-res page so). The hook here counts the characters.
test("PRINT goes through the program's output hook that DOS 3.3 keeps at $AA53", async () => {
  const COUNT = [0xee, 0x20, 0x03, 0x60];                     // INC $320: RTS
  const { text } = await drive(buildDisk([
    { name: "COUNT", type: "B", bytes: [0, 3, COUNT.length, 0, ...COUNT] },
    { name: "PROG", type: "A", bytes: applesoftFile([
      [10, 'PRINT CHR$(4)"BLOAD COUNT":POKE 800,0:POKE 1002,76:POKE 1003,81:POKE 1004,168'],
      [20, 'POKE 43603,0:POKE 43604,3:POKE 54,189:POKE 55,158:PRINT "ABC"'],
      [30, "POKE 54,240:POKE 55,253:PRINT PEEK(800)"],
    ]) },
  ]), ["RUN PROG"]);
  assert.match(text, /\n4$/);
  assert.doesNotMatch(text, /ABC/);
});

// A routine may leave TXTPTR in another line: on from there, as NEWSTT went.
// Here it moves TXTPTR to line 20's 0, so line 30 is next and 20 is skipped.
test("& goes on from wherever the routine leaves TXTPTR, another line's end too", async () => {
  // Along the links from TXTTAB to line 20 (the third), then TXTPTR to its 0.
  const SKIP = [0xa0, 0, 0xb1, 0x67, 0x85, 0x06, 0xc8, 0xb1, 0x67, 0x85, 0x07,   // $06,$07 = line 10's address
    0xa0, 0, 0xb1, 0x06, 0xaa, 0xc8, 0xb1, 0x06, 0x85, 0x07, 0x86, 0x06,          // line 20's
    0xa0, 4, 0xb1, 0x06, 0xf0, 0x03, 0xc8, 0xd0, 0xf9,                             // Y to its 0
    0x98, 0x18, 0x65, 0x06, 0x85, 0xb8, 0xa5, 0x07, 0x69, 0, 0x85, 0xb9, 0x60];
  const { text } = await drive(buildDisk([
    { name: "SKIP", type: "B", bytes: [0, 3, SKIP.length, 0, ...SKIP] },
    { name: "PROG", type: "A", bytes: applesoftFile([
      [5, 'POKE 1013,76:POKE 1014,0:POKE 1015,3:PRINT CHR$(4)"BLOAD SKIP"'],
      [10, "IF 1 THEN &"], [20, 'PRINT "BAD"'], [30, 'PRINT "OK"'],
    ]) },
  ]), ["RUN PROG"]);
  assert.match(text, /\nOK$/);
  assert.doesNotMatch(text, /BAD/);
});

// DOS took its command at the return, one in the text as well as the line's.
test("a DOS command runs at a CHR$(13) in what's printed, and the next after a Ctrl-D", async () => {
  const { text } = await drive(sampleDisk(), [
    '10 PRINT CHR$(4);"CATALOG";CHR$(13);"AFTER"', "RUN",
    '10 PRINT CHR$(4);"BLOAD PICTURE,A$3000";CHR$(13);CHR$(4);"BLOAD PICTURE,A$3100";CHR$(13);', "20 PRINT PEEK(12288);PEEK(12544)", "RUN",
  ]);
  assert.match(text, /\]RUN\n11\n/);                       // both BLOADs: PICTURE starts with a 1
  assert.match(text, /RUN\n\nDISK VOLUME 017\n[\s\S]*MY GAME[\s\S]*\nAFTER\n/);
});

test("BLOAD at $D000 goes to the language card when it takes writes, and nowhere when it doesn't", async () => {
  const { text } = await drive(codeDisk(), [
    // two reads of $C083: read and write the card's RAM, bank 2
    "X = PEEK(-16253) + PEEK(-16253)", "BLOAD PICTURE,A$D000", "PRINT PEEK(53248); PEEK(53251)",
    // $C08A: read ROM, writes off
    "X = PEEK(-16246)", "BLOAD PICTURE,A$D100", "X = PEEK(-16253) + PEEK(-16253)", "PRINT PEEK(53504)",
  ]);
  assert.match(text, /\]PRINT PEEK\(53248\); PEEK\(53251\)\n14\n/);
  assert.match(text, /\]PRINT PEEK\(53504\)\n0$/);
});

test("BRUN runs the code it loads: typed, back to the prompt; from a program, on with the program", async () => {
  const typed = await drive(codeDisk(), ["BRUN CODE", "PRINT 7"]);
  assert.match(typed.text, /\]BRUN CODE\nHI\n\]PRINT 7\n7$/);
  // DOS takes the PRINT's return for itself, so AFTER follows HI on its row.
  const run = await drive(codeDisk(), ["NEW", '10 PRINT CHR$(4);"BRUN CODE"', '20 PRINT "AFTER"', "RUN"]);
  assert.match(run.text, /\]RUN\nHIAFTER$/);
  assert.equal(run.b.mode, "ready");
});

test("the built-in disk has no B files to BLOAD", async () => {
  let text = "";
  const b = createBasic({ log: (ch) => { text += ch; } });
  for (const line of ["BLOAD GUESS", "BLOAD NOPE", "BRUN GUESS"]) b.submit(line);
  assert.match(text, /\]BLOAD GUESS\n\nFILE TYPE MISMATCH\n\n\]BLOAD NOPE\n\nFILE NOT FOUND\n\n\]BRUN GUESS\n\nFILE TYPE MISMATCH/);
});

test("a loaded Integer program sits below HIMEM ($9600) with PP pointing at it, as Journey needs", async () => {
  // Like Journey: machine code kept in the program (here in a REM line), found
  // from PP, moved to $300 with the Monitor's MOVE (CALL -468), then run.
  const code = [0xa9, 0xc8, 0x20, 0xed, 0xfd, 0xa9, 0xc9, 0x20, 0xed, 0xfd, 0x60];   // prints HI
  const poke = (a, v) => [0x64, ...num(a), 0x65, ...num(v), 0x03];
  const build = (pp) => {
    const a1 = pp + 4, a2 = a1 + code.length - 1;
    return integerFile([
      intLine(5, [0x5d, ...code]),
      intLine(10, [...poke(60, a1 & 255), ...poke(61, a1 >> 8), ...poke(62, a2 & 255), ...poke(63, a2 >> 8),
        ...poke(66, 0), ...poke(67, 3), 0x4d, 0x36, ...num(468), 0x03, 0x4d, ...num(768), 0x03, 0x51]),   // ...: END
    ]);
  };
  const length = build(0).length - 2;
  const pp = 0x9600 - length;
  const disk = buildDisk([{ name: "JOURNEY", type: "I", bytes: build(pp) }]);
  const { text } = await drive(disk, ["RUN JOURNEY", "PRINT PEEK(202)", "PRINT PEEK(203)", "PRINT PEEK(76)", "PRINT PEEK(77)"]);
  assert.match(text, /\]RUN JOURNEY\nHI\n>/);
  assert.match(text, new RegExp(`PEEK\\(202\\)\\n${pp & 255}\\n\\n>PRINT PEEK\\(203\\)\\n${pp >> 8}\\n\\n>PRINT PEEK\\(76\\)\\n0\\n\\n>PRINT PEEK\\(77\\)\\n150$`));
});

test("a loaded Applesoft program sits at $801, with TXTTAB, its end and HIMEM set", async () => {
  const file = applesoftFile(GAME);
  const length = file[0] | (file[1] << 8);
  const disk = buildDisk([{ name: "GAME", type: "A", bytes: file }]);
  const { text } = await drive(disk, ["LOAD GAME",
    "PRINT PEEK(103) + 256 * PEEK(104); PEEK(175) + 256 * PEEK(176); PEEK(115) + 256 * PEEK(116)",
    "PRINT PEEK(2049); PEEK(2050); PEEK(2051)"]);
  assert.match(text, new RegExp(`\\n2049${2049 + length}38400\\n`));
  assert.match(text, new RegExp(`\\n${file[2]}${file[3]}${file[4]}$`));
});

test("INT and FP set HIMEM to $9600, below DOS", async () => {
  const { text } = await drive(sampleDisk(), ["INT", "PRINT PEEK(77)", "FP", "PRINT PEEK(116)"]);
  assert.match(text, />PRINT PEEK\(77\)\n150\n\n>FP\n\n\]PRINT PEEK\(116\)\n150$/);
});

// A ProDOS disk, 280 blocks of 512 bytes in ProDOS order: the volume
// directory at block 2, a BAS seedling, a BIN sapling (two data blocks), a
// deleted entry and a subdirectory holding a TXT file.
function buildProdos() {
  const po = new Uint8Array(DISK_BYTES);
  const block = (b) => po.subarray(b * 512, b * 512 + 512);
  const put16 = (blk, at, v) => { blk[at] = v & 255; blk[at + 1] = v >> 8; };
  const header = (blk, storage, name) => {
    blk[4] = (storage << 4) | name.length;
    for (let k = 0; k < name.length; k++) blk[5 + k] = name.charCodeAt(k);
    blk[4 + 0x1f] = 0x27; blk[4 + 0x20] = 0x0d;
  };
  const entry = (blk, slot, { storage, name, type, key, used, eof, aux = 0, access = 0xc3 }) => {
    const e = 4 + slot * 0x27;
    blk[e] = (storage << 4) | name.length;
    for (let k = 0; k < name.length; k++) blk[e + 1 + k] = name.charCodeAt(k);
    blk[e + 0x10] = type; put16(blk, e + 0x11, key); put16(blk, e + 0x13, used);
    blk[e + 0x15] = eof & 255; blk[e + 0x16] = (eof >> 8) & 255; blk[e + 0x1e] = access; put16(blk, e + 0x1f, aux);
  };
  const program = applesoftFile(HELLO).slice(2);
  const code = [...CODE, ...new Array(600 - CODE.length).fill(0xea)];
  const vol = block(2);
  header(vol, 0xf, "GAMES");
  entry(vol, 1, { storage: 1, name: "HELLO", type: 0xfc, key: 10, used: 1, eof: program.length, aux: 0x801 });
  entry(vol, 2, { storage: 2, name: "CODE", type: 0x06, key: 11, used: 3, eof: code.length, aux: 0x300, access: 0x01 });
  entry(vol, 3, { storage: 0, name: "GONE", type: 0x04, key: 0, used: 0, eof: 0 });
  entry(vol, 4, { storage: 0xd, name: "SUB", type: 0x0f, key: 14, used: 1, eof: 512 });
  block(10).set(program);
  block(11)[0] = 12; block(11)[1] = 13;            // the index block: low bytes, then high bytes at 256
  block(12).set(code.slice(0, 512)); block(13).set(code.slice(512));
  const sub = block(14);
  header(sub, 0xe, "SUB");
  entry(sub, 1, { storage: 1, name: "NOTES", type: 0x04, key: 15, used: 1, eof: 3 });
  block(15).set([0xc8, 0xc9, 0x8d]);
  return po;
}
const fromProdosOrder = (po) => {
  const order = [0, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 15];
  const dsk = new Uint8Array(DISK_BYTES);
  for (let t = 0; t < 35; t++) for (let d = 0; d < 16; d++) {
    dsk.set(po.subarray((t * 16 + order[d]) * 256, (t * 16 + order[d] + 1) * 256), (t * 16 + d) * 256);
  }
  return dsk;
};

test("a ProDOS disk, .po or .dsk, reads as if DOS 3.3 had it: BAS is A, BIN is B, TXT is T", () => {
  for (const [bytes, options] of [[buildProdos(), { prodosOrder: true }], [fromProdosOrder(buildProdos()), {}],
    [buildProdos(), {}]]) {
    const { volume, files } = readDisk(bytes, options);
    assert.equal(volume, 254);
    assert.deepEqual(files.map((f) => [f.name, f.type, f.locked]), [
      ["HELLO", "A", false], ["CODE", "B", true], ["SUB/NOTES", "T", false],
    ]);
    const code = files[1].data();
    assert.deepEqual([...code.slice(0, 4)], [0x00, 0x03, 600 & 255, 600 >> 8]);   // load address and length in front
    assert.equal(code.length, 604);
    assert.equal(code[4 + 599], 0xea);                                             // the second data block too
  }
});

test("a ProDOS disk in the drive: CATALOG, RUN its BAS file, BRUN its BIN file", async () => {
  const { text } = await drive(fromProdosOrder(buildProdos()), ["CATALOG", "RUN HELLO", "BRUN CODE", "PRINT 5"]);
  assert.match(text, /DISK VOLUME 254\n\n A 002 HELLO\n\*B 006 CODE\n T 002 SUB\/NOTES\n/);
  assert.match(text, /HELLO FROM THE DISK\n123\n\n\]BRUN CODE\nHI\n\]PRINT 5\n5$/);
});

// Text files as DOS kept them: high-bit characters, a return after each line.
const textFile = (s) => [...s].map((c) => (c === "\n" ? 0x8d : c.charCodeAt(0) | 0x80));
const textDisk = () => buildDisk([
  { name: "NOTES", type: "T", bytes: textFile("HELLO, WORLD\nSECOND\n42\n") },
  { name: "TABLE", type: "T", bytes: [...textFile("AB\n"), 0, ...textFile("CD\n"), 0] },  // records of 4
  { name: "HELLO", type: "A", bytes: applesoftFile(HELLO) },
]);

test("OPEN and READ a text file: INPUT and GET take from it, until PRINT D$; then END OF DATA", async () => {
  const { text } = await drive(textDisk(), [
    "NEW",
    '10 D$ = CHR$(4): PRINT D$;"OPEN NOTES": PRINT D$;"READ NOTES"',
    "20 INPUT A$,B$: INPUT C$: GET G$: GET H$",
    '30 PRINT D$: PRINT A$;"|";B$;"|";C$;"|";G$;H$',
    '40 PRINT D$;"READ NOTES": GET R$: PRINT D$: PRINT ASC(R$): PRINT D$;"READ NOTES": INPUT X',
    "RUN",
  ]);
  // the GETs took 4 and 2; the next GET, the return after them; then nothing is left
  assert.match(text, /\]RUN\nHELLO\|WORLD\|SECOND\|42\n13\n\n\nEND OF DATA\n\nBREAK IN 40$/);
});

test("a random-access text file: OPEN with ,L and READ with ,R", async () => {
  const { text } = await drive(textDisk(), [
    "NEW", '10 D$ = CHR$(4): PRINT D$;"OPEN TABLE,L4": PRINT D$;"READ TABLE,R1": INPUT A$',
    '20 PRINT D$;"READ TABLE,R0": INPUT B$: PRINT D$;"CLOSE": PRINT A$;B$', "RUN",
  ]);
  assert.match(text, /\]RUN\nCDAB$/);
});

test("text file errors as DOS gave them", async () => {
  const cases = [
    ["OPEN NOTES", "NOT DIRECT COMMAND"],
    ['10 PRINT CHR$(4);"READ NOPE"', "FILE NOT FOUND"],       // READ opens a file, but can't make one
    ['10 PRINT CHR$(4);"OPEN NOTES": PRINT CHR$(4);"APPEND NOTES"', "WRITE PROTECTED"],
    ['10 PRINT CHR$(4);"OPEN HELLO"', "FILE TYPE MISMATCH"],
    ['10 PRINT CHR$(4);"OPEN NEWFILE"', "WRITE PROTECTED"],
    ['10 D$ = CHR$(4): PRINT D$;"OPEN NOTES": PRINT D$;"WRITE NOTES"', "WRITE PROTECTED"],
  ];
  for (const [line, message] of cases) {
    const inProg = line.startsWith("10");
    const { text } = await drive(textDisk(), inProg ? ["NEW", line, "RUN"] : [line]);
    assert.match(text, inProg ? new RegExp(`\\n\\n\\n${message}\\n\\nBREAK IN 10$`) : new RegExp(`\\n\\n${message}$`), line);
  }
});

test("READ opens a file not yet open, and END OF DATA closes it", async () => {
  // HELLO, WORLD is two answers: one INPUT gives ?EXTRA IGNORED, as Applesoft did
  const { text } = await drive(textDisk(), [
    "NEW", "10 D$ = CHR$(4): ONERR GOTO 40",
    '20 PRINT D$;"READ NOTES"', "30 INPUT A$: GOTO 30",
    '40 POKE 216,0: PRINT D$;"READ NOTES": INPUT A$,B$: PRINT D$: PRINT A$;B$', "RUN",
  ]);
  assert.match(text, /\]RUN\n\?EXTRA IGNORED\nHELLOWORLD$/);  // read again from the top
});

test("ONERR GOTO catches END OF DATA: PEEK(222) is 5 and the program goes on", async () => {
  const { text } = await drive(textDisk(), [
    "NEW",
    '10 D$ = CHR$(4): N = 0',
    "20 ONERR GOTO 100",
    '30 PRINT D$;"OPEN NOTES"',
    '40 PRINT D$;"READ NOTES"',
    "50 INPUT L$: N = N + 1: GOTO 50",
    '100 E = PEEK(222): PRINT D$;"CLOSE": PRINT "--- ";N;" LINES, ERROR CODE ";E',
    "RUN",
  ]);
  assert.match(text, /\]RUN\n\?EXTRA IGNORED\n--- 3 LINES, ERROR CODE 5$/);
});

// Machine code that prints a zero-ended message through COUT, then goes on
// with `tail`; the message follows the code. At `origin`.
function printing(origin, message, tail) {
  const at = origin + 13 + tail.length;
  return [0xa2, 0x00, 0xbd, at & 255, at >> 8, 0xf0, 0x06, 0x20, 0xed, 0xfd, 0xe8, 0xd0, 0xf5, ...tail, ...message, 0];
}
const hi = (s) => [...s].map((c) => c.charCodeAt(0) | 0x80);

test("DOS commands need no space after their name, as DOS 3.3's table search found them", async () => {
  const { text } = await drive(codeDisk(), ["NEW", '10 PRINT CHR$(4);"BLOADPICTURE": PRINT PEEK(8192)', "RUN"]);
  assert.match(text, /\]RUN\n1$/);
});

test("machine code's COUT reaches DOS: BRUN jumps, READ feeds GETLN, an empty command ends it", async () => {
  // LOADER prints Ctrl-D BRUN NEXT. NEXT opens NOTES, READs from byte $7,
  // takes a line with GETLN1, ends the READ, prints the line and goes to $3D0.
  const loader = printing(0x6000, [0x8d, 0x84, ...high("BRUN NEXT"), 0x8d], [0x60]);
  const o = 0x6100, m1 = [0x8d, 0x84, ...high("OPEN NOTES"), 0x8d, 0x84, ...high("READ NOTES,B$7"), 0x8d];
  const m2 = [0x8d, 0x84, 0x8d];
  const tail = [
    0x20, 0x6f, 0xfd,                                                   // JSR GETLN1
    ...printing(o + 16, [], []).slice(0, 13),                           // print m2 (its address set below)
    0xa2, 0x00, 0xbd, 0x00, 0x02, 0x20, 0xed, 0xfd, 0xe8, 0xc9, 0x8d, 0xd0, 0xf5,   // print $200 to the return
    0x4c, 0xd0, 0x03,                                                   // JMP $3D0
  ];
  const next = printing(o, m1, tail);
  const m2At = o + 13 + tail.length + m1.length + 1;
  next[16 + 3] = m2At & 255; next[16 + 4] = m2At >> 8;
  next.push(...m2, 0);
  const disk = buildDisk([
    { name: "NOTES", type: "T", bytes: textFile("HELLO, WORLD\nSECOND\n") },
    { name: "LOADER", type: "B", bytes: [0x00, 0x60, loader.length & 255, loader.length >> 8, ...loader] },
    { name: "NEXT", type: "B", bytes: [0x00, 0x61, next.length & 255, next.length >> 8, ...next] },
  ]);
  const { b, text } = await drive(disk, ["BRUN LOADER"]);
  assert.match(text, /\]BRUN LOADER\n+WORLD$/);
  assert.equal(b.mode, "ready");
});

test("booting the disk in the drive runs its HELLO on a cleared screen; eject brings the System Master back", async () => {
  let text = "";
  const b = createBasic({ log: (ch) => { text += ch; } });
  b.insertDisk(sampleDisk());
  b.submit('PRINT "OLD"');
  assert.equal(b.bootDisk(), true);
  await settle(b);
  assert.match(b.screen().text, /^HELLO FROM THE DISK\n123\n$/);
  b.eject();
  b.submit("CATALOG");
  await settle(b);
  assert.match(b.screen().text, /DISK VOLUME 254/);
  assert.doesNotMatch(b.screen().text, /GAME/);
  b.insertDisk(buildDisk([{ name: "GAME", type: "A", bytes: applesoftFile(GAME) }]));
  assert.equal(b.bootDisk(), false);                  // no HELLO: left at the prompt
  assert.equal(b.mode, "ready");
});

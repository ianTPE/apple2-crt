// WOZ disks: a disk built here bit by bit, as Applesauce would have read it,
// parsed by woz.js, spun under the Disk II of diskii.js, and booted by the
// slot 6 boot ROM of basic.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isWoz, readWoz, wozToDsk, writeWoz, blankDisk } from "../woz.js";
import { readDisk } from "../dsk.js";
import { createDiskII } from "../diskii.js";
import { createBasic } from "../basic.js";

// The 64 nibbles of 6-and-2, in order: the standard table, written out.
const NIBBLES = `96 97 9a 9b 9d 9e 9f a6 a7 ab ac ad ae af b2 b3 b4 b5 b6 b7 b9 ba bb bc bd be bf cb cd ce cf d3
  d6 d7 d9 da db dc dd de df e5 e6 e7 e9 ea eb ec ed ee ef f2 f3 f4 f5 f6 f7 f9 fa fb fc fd fe ff`
  .trim().split(/\s+/).map((h) => parseInt(h, 16));

// One sector's nibbles, as DOS 3.3 wrote them: the address field (4-and-4),
// then the data field: 86 nibbles of the bytes' low two bits (swapped, three
// bytes to a nibble), 256 of their top six, each XORed with the one before,
// and a checksum.
function sectorNibbles(track, sector, data, volume = 254, epilogue = [0xde, 0xaa, 0xeb], bare = false) {
  const sync = (n) => Array(n).fill("sync");
  const fourAndFour = (v) => [(v >> 1) | 0xaa, v | 0xaa];
  const low = (v) => ((v & 1) << 1) | ((v >> 1) & 1);
  const values = [];
  for (let n = 0; n < 86; n++) values.push(low(data[n]) | (low(data[n + 86]) << 2) | (n + 172 < 256 ? low(data[n + 172]) << 4 : 0));
  for (let i = 0; i < 256; i++) values.push(data[i] >> 2);
  const field = [];
  let last = 0;
  for (const v of values) { field.push(NIBBLES[v ^ last]); last = v; }
  field.push(NIBBLES[last]);
  return [...sync(12), 0xd5, 0xaa, 0x96, ...fourAndFour(volume), ...fourAndFour(track), ...fourAndFour(sector),
    ...(bare ? [] : [...fourAndFour(volume ^ track ^ sector), 0xde, 0xaa, 0xeb, ...sync(6)]), 0xd5, 0xaa, 0xad, ...field, ...epilogue];
}
// The bits: each nibble's 8, a sync byte's FF and two 0s.
function trackBits(nibbles) {
  const bits = [];
  for (const n of nibbles) {
    const byte = n === "sync" ? 0xff : n;
    for (let b = 7; b >= 0; b--) bits.push((byte >> b) & 1);
    if (n === "sync") bits.push(0, 0);
  }
  return bits;
}
// A WOZ2 file: INFO, TMAP (track 0 under quarter tracks 0 and 1, any more
// tracks under their whole tracks' quarter), TRKS. more: { track: sectors },
// or { track: { nibbles } } for a track given as its nibbles.
function buildWoz(sectors, epilogue, bare, more = {}) {
  const all = [[0, sectors], ...Object.entries(more).map(([t, s]) => [Number(t), s])];
  const tracks = all.map(([t, list]) => {
    let nibbles = list.nibbles ?? [];
    if (!list.nibbles) for (let s = 0; s < 16; s++) nibbles = nibbles.concat(sectorNibbles(t, s, list[s] ?? new Uint8Array(256), 254, epilogue, bare));
    const bits = trackBits(nibbles.concat(Array(40).fill("sync")));
    const bytes = new Uint8Array(Math.ceil(bits.length / 512 / 8) * 512);
    bits.forEach((b, i) => { if (b) bytes[i >> 3] |= 0x80 >> (i & 7); });
    return { t, bits, bytes };
  });
  const out = new Uint8Array(1536 + tracks.reduce((n, k) => n + k.bytes.length, 0));
  out.set([0x57, 0x4f, 0x5a, 0x32, 0xff, 0x0a, 0x0d, 0x0a]);
  const view = new DataView(out.buffer);
  const chunk = (at, id, size) => { for (let k = 0; k < 4; k++) out[at + k] = id.charCodeAt(k); view.setUint32(at + 4, size, true); return at + 8; };
  const info = chunk(12, "INFO", 60);
  out.set([2, 1, 0, 1, 1], info);                     // WOZ2, 5.25", not write protected, synchronized, cleaned
  const tmap = chunk(80, "TMAP", 160);
  out.fill(0xff, tmap, tmap + 160);
  const trks = chunk(248, "TRKS", out.length - 256);
  let block = 3;                                      // the first track's bits from byte 1536
  tracks.forEach(({ t, bits, bytes }, k) => {
    out[tmap + t * 4] = k;
    if (t === 0) out[tmap + 1] = k;
    view.setUint16(trks + k * 8, block, true);
    view.setUint16(trks + k * 8 + 2, bytes.length / 512, true);
    view.setUint32(trks + k * 8 + 4, bits.length, true);
    out.set(bytes, block * 512);
    block += bytes.length / 512;
  });
  return out;
}

// Boot code: $800 says how many sectors the ROM reads (2: sectors 0 and 1,
// to $800 and $900). It puts H on the screen, then stores $5A at $24 and
// shows what it reads back there (Z: RAM, not the cursor), then the byte
// that sector 1 brought in at $900, and waits.
const BOOT = new Uint8Array(256);
BOOT.set([
  0x02,
  0xa9, 0xc8, 0x8d, 0x00, 0x04,             // LDA #'H' ; STA $0400
  0xa9, 0x5a, 0x85, 0x24,                   // LDA #$5A ; STA $24
  0xa5, 0x24, 0x09, 0x80, 0x8d, 0x01, 0x04, // LDA $24 ; ORA #$80 ; STA $0401
  0xad, 0x00, 0x09, 0x8d, 0x02, 0x04,       // LDA $0900 ; STA $0402
  0x4c, 0x17, 0x08,                         // JMP *
]);
const SECOND = new Uint8Array(256).map((_, i) => (i === 0 ? 0xc9 : i));   // 'I', then every low-bit pattern

test("a WOZ image is told from a DOS disk, and its tracks are under the quarter tracks TMAP says", () => {
  const woz = buildWoz([BOOT, SECOND]);
  assert.equal(isWoz(woz), true);
  assert.equal(isWoz(new Uint8Array(143360)), false);
  const disk = readWoz(woz);
  assert.equal(disk.writeProtected, false);
  assert.ok(disk.track(0).length > 40000 && disk.track(0).bits.length === disk.track(0).length);
  assert.equal(disk.track(1), disk.track(0));
  assert.equal(disk.track(2), null);
});

test("the Disk II's latch shows a nibble once its top bit is in, for two bit cells", () => {
  let now = 0;
  const bits = Uint8Array.from([1, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  const drive = createDiskII({ cycles: () => now, random: () => 0.9 });
  drive.insert({ writeProtected: false, track: (q) => (q === 0 ? { bits, length: bits.length } : null) });
  drive.io(0xc0e9);                                    // motor on
  drive.io(0xc0ee);                                    // read mode
  now = 28; assert.equal(drive.io(0xc0ec) & 0x80, 0);  // 7 bits in
  now = 32; assert.equal(drive.io(0xc0ec), 0xd5);      // 8: D5
  now = 36; assert.equal(drive.io(0xc0ec), 0xd5);      // still there a cell later
  now = 40; assert.equal(drive.io(0xc0ec), 0x03);      // then the next bits shift in
  drive.io(0xc0ed);                                    // Q6 on: the write-protect sense
  assert.equal(drive.io(0xc0ee), 0);
});

test("$C08D while the disk turns clears the latch: the next read waits for a nibble off the disk (Stickybear's RWTS)", () => {
  let now = 0;
  const bits = Uint8Array.from([1, 1, 0, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 1, 0]);
  const drive = createDiskII({ cycles: () => now, random: () => 0.9 });
  drive.insert({ writeProtected: false, track: () => ({ bits, length: bits.length }) });
  drive.io(0xc0e9); drive.io(0xc0ee);
  now = 32; assert.equal(drive.io(0xc0ec), 0xd5);      // D5 in the latch
  drive.io(0xc0ed);                                    // write protect sense: 0, and the sequencer starts over
  assert.equal(drive.io(0xc0ec), 0);                   // not D5 again
  now = 60; assert.equal(drive.io(0xc0ec) & 0x80, 0);  // 7 bits of AA
  now = 64; assert.equal(drive.io(0xc0ec), 0xaa);      // then AA
});

test("0 bits after a nibble keep it in the latch, so it can be read twice (Snack Attack's check)", () => {
  let now = 0;
  const bits = Uint8Array.from([1, 1, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1]);
  const drive = createDiskII({ cycles: () => now, random: () => 0.9 });
  drive.insert({ writeProtected: false, track: () => ({ bits, length: bits.length }) });
  drive.io(0xc0e9); drive.io(0xc0ee);
  now = 32; assert.equal(drive.io(0xc0ec), 0xd5);      // 8 bits: D5
  now = 40; assert.equal(drive.io(0xc0ec), 0xd5);      // two 0s go by: still D5
  now = 44; assert.equal(drive.io(0xc0ec), 0xd5);      // the first 1, and a cell more
  now = 48; assert.equal(drive.io(0xc0ec), 0x03);      // then what came in behind it
});

test("motor off, the disk turns on for a second, as the card's timer kept it, then stops", () => {
  let now = 0;
  const bits = Uint8Array.from({ length: 4096 }, (_, i) => (i % 9 === 0 ? 0 : 1));
  const drive = createDiskII({ cycles: () => now, random: () => 0.9 });
  drive.insert({ writeProtected: false, track: () => ({ bits, length: bits.length }) });
  drive.io(0xc0e9); drive.io(0xc0ee);
  now = 1000; drive.io(0xc0e8);                        // motor off
  const turning = () => { const seen = new Set(); for (let k = 0; k < 6; k++) { now += 6; seen.add(drive.io(0xc0ec)); } return seen.size > 1; };
  now = 500000;
  assert.equal(turning(), true);                       // half a second on: still turning, as DOS's $BD34 sees
  assert.equal(drive.motor, true);                     // and the IN USE light still on
  now = 1500000;
  assert.equal(turning(), false);                      // a second and a half: stopped, the latch holds
  assert.equal(drive.motor, false);
});

test("the stepper's magnets move the head by half tracks, and two neighbours on hold it at a quarter", () => {
  const drive = createDiskII({ cycles: () => 0 });
  drive.io(0xc0e9);
  drive.io(0xc0e1);                                    // phase 0 on: track 0
  assert.equal(drive.quarter, 0);
  drive.io(0xc0e3);                                    // phase 1 too: between them
  assert.equal(drive.quarter, 1);
  drive.io(0xc0e0);                                    // phase 0 off: half track 0.5
  assert.equal(drive.quarter, 2);
  drive.io(0xc0e5); drive.io(0xc0e2);                  // phase 2 on, 1 off: track 1
  assert.equal(drive.quarter, 4);
  drive.io(0xc0e4); drive.io(0xc0e1);                  // phase 0 alone, on the far side: no pull
  assert.equal(drive.quarter, 4);
  drive.io(0xc0e0); drive.io(0xc0e3);                  // back: phase 1, then phase 0
  assert.equal(drive.quarter, 2);
  drive.io(0xc0e2); drive.io(0xc0e1);
  assert.equal(drive.quarter, 0);
});

test("RESET boots a WOZ disk: the slot's ROM reads its sectors to $800 and runs its code, with $24-$25 as plain RAM", async () => {
  const b = createBasic();
  const disk = b.insertDisk(buildWoz([BOOT, SECOND]), "boot.woz");
  assert.equal(disk.woz, true);
  assert.equal(b.bootDisk(), true);
  assert.equal(b.booted, true);
  // The boot code never ends: wait for its screen, then stop it (Ctrl-C's way).
  const shownBy = async (until) => {
    while (Date.now() < until) {
      const s = b.screen().text || b.screen().row;
      if (s.startsWith("HZI")) return s;
      await new Promise((r) => setTimeout(r, 5));
    }
    return b.screen().text || b.screen().row;
  };
  let shown;
  try {
    shown = await shownBy(Date.now() + 5000);
    assert.equal(b.motor, true);
  } finally {
    b.interrupt();
  }
  assert.equal(shown.slice(0, 3), "HZI");
  b.eject();
  assert.equal(b.bootDisk(), false);                   // the drive is empty again
});

for (const [what, epilogue, bare] of [["without the $DE $AA after it (as Math Man's has $FF $FF)", [0xff, 0xff, 0xeb], false],
  ["with no checksum after the address field's sector, the data field straight after (as Frogger's)", undefined, true]])
test(`the boot ROM takes a sector ${what}`, async () => {
  const b = createBasic();
  b.insertDisk(buildWoz([BOOT, SECOND], epilogue, bare), "odd.woz");
  b.bootDisk();
  const until = Date.now() + 5000;
  const shown = () => b.screen().text || b.screen().row;
  while (Date.now() < until && !shown().startsWith("HZI")) await new Promise((r) => setTimeout(r, 5));
  const seen = shown();
  b.interrupt();
  assert.equal(seen.slice(0, 3), "HZI");
  b.eject();
});

test("the boot ROM jumps to $801 with the carry set and Z clear, as CMP $800 and LDX $2B left them (Frogger looks)", async () => {
  const code = new Uint8Array(256);
  code.set([
    0x01,
    0xa9, 0xce, 0x90, 0x04, 0xf0, 0x02,     // LDA #'N' ; BCC +4 ; BEQ +2
    0xa9, 0xd9,                             // LDA #'Y'
    0x8d, 0x00, 0x04, 0x4c, 0x0c, 0x08,     // STA $0400 ; JMP *
  ]);
  const b = createBasic();
  b.insertDisk(buildWoz([code]), "carry.woz");
  b.bootDisk();
  const until = Date.now() + 5000;
  const shown = () => (b.screen().text || b.screen().row).slice(0, 1);
  while (Date.now() < until && !"NY".includes(shown() || "x")) await new Promise((r) => setTimeout(r, 5));
  const seen = shown();
  b.interrupt();
  assert.equal(seen, "Y");
  b.eject();
});

// A DOS 3.3 disk, as far as the greeting needs: on track 17 the VTOC, a
// catalog of HELLO (10 PRINT "HI") and EXEC (a T file of lines to type),
// each sector where DOS's skew puts its logical number.
const PHYSICAL = [0, 13, 11, 9, 7, 5, 3, 1, 14, 12, 10, 8, 6, 4, 2, 15];
const EXEC_LINES = "HIMEM: 16384\rPRINT PEEK(116)\rCG\r";
// PROG, a B file at $6000 for BRUN (with `prog`): its code in sector 9.
function dosTrack(prog = null) {
  const logical = Array.from({ length: 16 }, () => new Uint8Array(256));
  logical[0].set([0x04, 17, 15, 3], 0); logical[0][6] = 254; logical[0][0x27] = 122;
  logical[0][0x34] = 35; logical[0][0x35] = 16; logical[0][0x37] = 1;
  const entry = (at, ts, type, name, sectors) => {
    logical[15].set([17, ts, type], at);
    for (let k = 0; k < 30; k++) logical[15][at + 3 + k] = (name.charCodeAt(k) || 32) | 0x80;
    logical[15][at + 33] = sectors;
  };
  entry(0x0b, 14, 0x02, "HELLO", 2);
  entry(0x0b + 35, 12, 0x00, "EXEC", 2);
  logical[14].set([17, 13], 0x0c);
  logical[13].set([12, 0, 0x0b, 0x08, 10, 0, 0xba, 0x22, 0x48, 0x49, 0x22, 0, 0, 0]);
  logical[12].set([17, 11], 0x0c);
  logical[11].set([...EXEC_LINES].map((c) => c.charCodeAt(0) | 0x80));
  if (prog) {
    entry(0x0b + 70, 10, 0x04, "PROG", 2);
    logical[10].set([17, 9], 0x0c);
    logical[9].set([0x00, 0x60, prog.length, 0, ...prog]);
  }
  const physical = [];
  logical.forEach((data, l) => { physical[PHYSICAL[l]] = data; });
  return physical;
}
// Boot code that leaves in RAM what DOS 3.3 had there when it started
// Applesoft: the greeting's command ($9E42, twice its number in DOS's table)
// and name ($AA75), its page 3 image ($9E51) and its command names ($A884),
// then JMP $E000. Stored a byte at a time: LDA #v ; STA addr.
const DOS_NAMES = ["INIT", "LOAD", "SAVE", "RUN", "CHAIN", "DELETE", "LOCK", "UNLOCK", "CLOSE", "READ", "EXEC",
  "WRITE", "POSITION", "OPEN", "APPEND", "RENAME", "CATALOG", "MON", "NOMON", "PR#", "IN#", "MAXFILES", "FP", "INT",
  "BSAVE", "BLOAD", "BRUN", "VERIFY"];
// Its file buffer builder at $A7D4 starts as DOS 3.3's (SEC; LDA $9D00; STA
// $40), then here just marks $9CF3 with $5A and returns.
const BUILD_BUFFERS = [0x38, 0xad, 0x00, 0x9d, 0x85, 0x40, 0xa9, 0x5a, 0x8d, 0xf3, 0x9c, 0x60];
function dosBoot(command, name, names = DOS_NAMES) {
  const stores = [[0x9e42, DOS_NAMES.indexOf(command) * 2], [0x9e51, 0x4c], [0x9e52, 0x11], [0x9e53, 0x22]];
  BUILD_BUFFERS.forEach((v, k) => stores.push([0xa7d4 + k, v]));
  for (let k = 0; k < 30; k++) stores.push([0xaa75 + k, (name.charCodeAt(k) || 32) | 0x80]);
  let at = 0xa884;
  for (const n of names) [...n].forEach((c, k) => stores.push([at++, c.charCodeAt(0) | (k === n.length - 1 ? 0x80 : 0)]));
  const code = stores.flatMap(([a, v]) => [0xa9, v, 0x8d, a & 0xff, a >> 8]).concat([0x4c, 0x00, 0xe0]);
  const count = Math.ceil((code.length + 1) / 256);
  const bytes = new Uint8Array(count * 256);
  bytes[0] = count; bytes.set(code, 1);
  return Array.from({ length: count }, (_, k) => bytes.subarray(k * 256, k * 256 + 256));
}
// 13 sectors: 5-and-3, the inverse of woz.js's reading, written out from
// the layout (DOS 3.2's): the 32 nibbles, then a sector's 411.
const FIVE_NIBBLES = [];
for (let v = 0x80; v <= 0xff; v++) if (v !== 0xaa && v !== 0xd5 && !v.toString(2).includes("00")) FIVE_NIBBLES.push(v);
function sector53(data) {
  const values = new Uint8Array(410);
  for (let i = 0; i < 51; i++) {
    const low = [0, 1, 2, 3, 4].map((k) => data[i * 5 + k] & 7);
    for (let k = 0; k < 5; k++) values[154 + (50 - i) + k * 51] = data[i * 5 + k] >> 3;
    const bit = (v, b) => (v >> b) & 1;
    values[103 + i] = (low[0] << 2) | (bit(low[3], 2) << 1) | bit(low[4], 2);
    values[52 + i] = (low[1] << 2) | (bit(low[3], 1) << 1) | bit(low[4], 1);
    values[1 + i] = (low[2] << 2) | (bit(low[3], 0) << 1) | bit(low[4], 0);
  }
  values[0] = data[255] & 7; values[409] = data[255] >> 3;
  const field = [];
  let last = 0;
  for (const v of values) { field.push(FIVE_NIBBLES[v ^ last]); last = v; }
  field.push(FIVE_NIBBLES[last]);
  return field;
}
// A 13-sector track: { number: data } under $D5 $AA $B5 address fields.
function track53(track, sectors, volume = 254) {
  const fourAndFour = (v) => [(v >> 1) | 0xaa, v | 0xaa];
  let nibbles = [];
  for (const [n, data] of Object.entries(sectors)) {
    nibbles = nibbles.concat(Array(12).fill("sync"), 0xd5, 0xaa, 0xb5, ...fourAndFour(volume), ...fourAndFour(track),
      ...fourAndFour(Number(n)), ...fourAndFour(volume ^ track ^ Number(n)), 0xde, 0xaa, 0xeb, Array(6).fill("sync"),
      0xd5, 0xaa, 0xad, ...sector53(data), 0xde, 0xaa, 0xeb);
  }
  return { nibbles: nibbles.concat(Array(40).fill("sync")) };
}
// A DOS 3.2 disk's tracks 17 and 18: the VTOC (13 sectors), a catalog in
// sector 12 of HELLO (10 PRINT "HI"), its track/sector list at 18/0, its
// program at 18/1, and every byte value at 18/5. scale: what the sector
// numbers on the disk are, times the logical one, from track 3 (Robotwar: 2).
const EVERY = new Uint8Array(256).map((_, i) => (i * 7 + 3) & 255);
function dos32Tracks(scale = 1) {
  const t17 = {}, t18 = {};
  for (let s = 0; s < 13; s++) { t17[s] = new Uint8Array(256); t18[s] = new Uint8Array(256); }
  t17[0].set([0x02, 17, 12, 2], 0); t17[0][6] = 254; t17[0][0x27] = 122; t17[0][0x34] = 35; t17[0][0x35] = 13; t17[0][0x37] = 1;
  t17[12].set([18, 0, 0x02], 0x0b);
  for (let k = 0; k < 30; k++) t17[12][0x0b + 3 + k] = ("HELLO".charCodeAt(k) || 32) | 0x80;
  t17[12][0x0b + 33] = 2;
  t18[0].set([18, 1], 0x0c);
  t18[1].set([12, 0, 0x0b, 0x08, 10, 0, 0xba, 0x22, 0x48, 0x49, 0x22, 0, 0, 0]);
  t18[5] = EVERY;
  const label = (list) => Object.fromEntries(Object.entries(list).map(([s, d]) => [Number(s) * scale, d]));
  return { 17: track53(17, label(t17)), 18: track53(18, label(t18)) };
}
// DOS 3.2.1 in RAM as dosGreeting reads it: $9E0D LDA $9E33,X and $9E22 JMP
// $A476 (its RUN), the name at $A9B8, page 3's image at $9E33, MAXFILES at
// $A9F4, the buffer builder at $A730, the command names at $A7E0.
function dos32Boot(name) {
  const stores = [[0x9e0d, 0xbd], [0x9e0e, 0x33], [0x9e0f, 0x9e], [0x9e22, 0x4c], [0x9e23, 0x76], [0x9e24, 0xa4],
    [0x9e33, 0x4c], [0x9e34, 0x11], [0x9e35, 0x22], [0xa9f4, 3]];
  BUILD_BUFFERS.forEach((v, k) => stores.push([0xa730 + k, v]));
  for (let k = 0; k < 30; k++) stores.push([0xa9b8 + k, (name.charCodeAt(k) || 32) | 0x80]);
  let at = 0xa7e0;
  for (const n of DOS_NAMES) [...n].forEach((c, k) => stores.push([at++, c.charCodeAt(0) | (k === n.length - 1 ? 0x80 : 0)]));
  const code = stores.flatMap(([a, v]) => [0xa9, v, 0x8d, a & 0xff, a >> 8]).concat([0x4c, 0x00, 0xe0]);
  const count = Math.ceil((code.length + 1) / 256);
  const bytes = new Uint8Array(count * 256);
  bytes[0] = count; bytes.set(code, 1);
  return Array.from({ length: count }, (_, k) => bytes.subarray(k * 256, k * 256 + 256));
}
async function bootUntil(b, done) {
  const until = Date.now() + 10000;
  while (Date.now() < until && !done()) await new Promise((r) => setTimeout(r, 5));
  return b.screen().text;
}

test("wozToDsk reads a WOZ's standard sectors back into DOS's order", () => {
  const dsk = wozToDsk(readWoz(buildWoz(dosBoot("RUN", "HELLO"), undefined, false, { 17: dosTrack() })));
  assert.equal(dsk.sectors, 32);
  const disk = readDisk(dsk.bytes);
  assert.deepEqual(disk.files.map((f) => f.type + f.name), ["AHELLO", "TEXEC"]);
  assert.deepEqual([...disk.files[0].data().subarray(0, 4)], [12, 0, 0x0b, 0x08]);
});

test("wozToDsk reads a 13-sector disk (5-and-3) as one, every byte value through, its sector numbers doubled too (Robotwar)", () => {
  assert.equal(FIVE_NIBBLES.length, 32);
  for (const scale of [1, 2]) {
    const dsk = wozToDsk(readWoz(buildWoz(dos32Boot("HELLO"), undefined, false, dos32Tracks(scale))));
    assert.equal(dsk.bytes.length, 35 * 13 * 256);
    assert.deepEqual([...dsk.bytes.subarray((18 * 13 + 5) * 256, (18 * 13 + 6) * 256)], [...EVERY]);
    const disk = readDisk(dsk.bytes);
    assert.deepEqual(disk.files.map((f) => f.type + f.name), ["AHELLO"]);
    assert.deepEqual([...disk.files[0].data().subarray(0, 4)], [12, 0, 0x0b, 0x08]);
  }
});

test("DOS 3.2.1 booted from a WOZ: its greeting runs here, from its own layout in RAM", async () => {
  const b = createBasic();
  b.insertDisk(buildWoz(dos32Boot("HELLO"), undefined, false, dos32Tracks()), "dos32.woz");
  b.bootDisk();
  const shown = await bootUntil(b, () => b.mode === "ready" && /HI/.test(b.screen().text));
  assert.match(shown, /^HI$/m);
  b.submit('PRINT PEEK(976)" "PEEK(977)" "PEEK(40179)" "PEEK(43418)');
  assert.match(b.screen().text, /^76 17 90 3$/m);       // page 3 from $9E33; $A730 built the buffers; MAXFILES at $A99A
  b.submit("CATALOG");
  assert.match(b.screen().text, / A 002 HELLO$/m);
  b.eject();
});

test("DOS booted from a WOZ starts Applesoft at $E000: its greeting runs here, with its page 3 vectors and file buffers", async () => {
  const b = createBasic();
  b.insertDisk(buildWoz(dosBoot("RUN", "HELLO"), undefined, false, { 17: dosTrack() }), "dos.woz");
  b.bootDisk();
  const shown = await bootUntil(b, () => b.mode === "ready" && /HI/.test(b.screen().text));
  assert.match(shown, /^HI$/m);
  assert.equal(b.booted, false);                       // DOS's commands have the disk now
  b.submit('PRINT PEEK(976)" "PEEK(977)" "PEEK(1010) + PEEK(1011) * 256');
  assert.match(b.screen().text, /^76 17 40383$/m);      // JMP from $9E51's image; RESET to $9DBF
  b.submit("PRINT PEEK(40179)");
  assert.match(b.screen().text, /^90$/m);              // DOS's own $A7D4 built its file buffers first
  b.submit("CATALOG");
  assert.match(b.screen().text, / A 002 HELLO$/m);
  b.eject();
});

test("a greeting's BRUN runs the disk's own program, CH and CV ($24, $25) its RAM", async () => {
  // Jungle Hunt's title tune counts in $25 past 255: LDA #$C1 STA $24, LDA #$FE
  // STA $25, INC $25 twice; then $24 and $25 + $C2 to the screen: "AB"; RTS.
  const prog = [0xa9, 0xc1, 0x85, 0x24, 0xa9, 0xfe, 0x85, 0x25, 0xe6, 0x25, 0xe6, 0x25,
    0xa5, 0x24, 0x8d, 0x00, 0x04, 0xa5, 0x25, 0x18, 0x69, 0xc2, 0x8d, 0x01, 0x04, 0x60];
  const b = createBasic();
  b.insertDisk(buildWoz(dosBoot("BRUN", "PROG"), undefined, false, { 17: dosTrack(prog) }), "brun.woz");
  b.bootDisk();
  // The cursor is still on that top row, so "AB" is the line being typed on.
  await bootUntil(b, () => b.mode === "ready" && b.screen().row.startsWith("AB"));
  assert.match(b.screen().row, /^AB/);
  b.eject();
});

test("an EXEC greeting types its file's lines, under the disk DOS's own command names (CG for CATALOG)", async () => {
  const names = DOS_NAMES.map((n) => (n === "CATALOG" ? "CG" : n));
  const b = createBasic();
  b.insertDisk(buildWoz(dosBoot("EXEC", "EXEC", names), undefined, false, { 17: dosTrack() }), "exec.woz");
  b.bootDisk();
  const shown = await bootUntil(b, () => / T 002 EXEC$/m.test(b.screen().text));
  assert.match(shown, /^\]\n\n\]\n64\n\n\]\n/m);
  assert.match(shown, / T 002 EXEC$/m);
  b.eject();
});

test("fast disk: with the motor on, the machine runs ahead of the clock, its own time unchanged", async () => {
  // About 3.3 s of the machine's time with the motor on (the boot ROM leaves it
  // so), then 'D' on the screen: X counts 256 * 256 * 10 turns of DEX/BNE.
  const code = new Uint8Array(256);
  code.set([
    0x01,
    0xa9, 0x0a, 0x85, 0x06,             // LDA #10 ; STA $06
    0xa0, 0x00, 0xa2, 0x00,             // LDY #0 ; LDX #0
    0xca, 0xd0, 0xfd,                   // DEX ; BNE
    0x88, 0xd0, 0xf8,                   // DEY ; BNE
    0xc6, 0x06, 0xd0, 0xf2,             // DEC $06 ; BNE
    0xa9, 0xc4, 0x8d, 0x00, 0x04,       // LDA #'D' ; STA $0400
    0x4c, 0x18, 0x08,                   // JMP *
  ]);
  const shownWithin = async (b, ms) => {
    const until = Date.now() + ms;
    while (Date.now() < until && !(b.screen().text || b.screen().row).startsWith("D")) await new Promise((r) => setTimeout(r, 5));
    return (b.screen().text || b.screen().row).startsWith("D");
  };
  const fast = createBasic({ pace: true, fastDisk: true });
  fast.insertDisk(buildWoz([code]), "fast.woz");
  fast.bootDisk();
  const quick = await shownWithin(fast, 1500);
  fast.interrupt();
  assert.equal(quick, true);
  const slow = createBasic({ pace: true });
  assert.equal(slow.fastDisk, false);
  slow.insertDisk(buildWoz([code]), "slow.woz");
  slow.bootDisk();
  const early = await shownWithin(slow, 1000);
  slow.interrupt();
  assert.equal(early, false);                           // at the machine's own pace it takes its 3 s
});

test("blankDisk is a formatted DOS 3.3 disk: 35 tracks of 16 sectors, a VTOC and an empty catalog, writable", () => {
  const disk = blankDisk();
  assert.equal(disk.writeProtected, false);
  const again = readWoz(writeWoz(disk));
  const dsk = wozToDsk(again);
  assert.equal(dsk.sectors, 560);
  const dos = readDisk(dsk.bytes);
  assert.equal(dos.volume, 254);
  assert.deepEqual(dos.files, []);
  // The VTOC as DOS 3.3 reads it: its fields, and the free sectors from $38,
  // none on tracks 0 to 2 (DOS's) or 17 (the VTOC and catalog).
  const vtoc = dsk.bytes.subarray((17 * 16) * 256, (17 * 16 + 1) * 256);
  assert.deepEqual([vtoc[1], vtoc[2], vtoc[3], vtoc[6], vtoc[0x27], vtoc[0x30], vtoc[0x31], vtoc[0x34], vtoc[0x35], vtoc[0x36], vtoc[0x37]],
    [17, 15, 3, 254, 122, 17, 1, 35, 16, 0, 1]);
  const free = (t) => [vtoc[0x38 + t * 4], vtoc[0x38 + t * 4 + 1], vtoc[0x38 + t * 4 + 2], vtoc[0x38 + t * 4 + 3]];
  for (let t = 0; t < 35; t++) assert.deepEqual(free(t), t < 3 || t === 17 ? [0, 0, 0, 0] : [0xff, 0xff, 0, 0], `track ${t}`);
  assert.deepEqual(Array.from(vtoc.subarray(0x38 + 35 * 4)), new Array(256 - 0x38 - 35 * 4).fill(0));
  // A whole track sits under quarter tracks 4t - 1, 4t and 4t + 1, nothing under the half track.
  assert.equal(disk.track(3), disk.track(4)); assert.equal(disk.track(5), disk.track(4));
  assert.equal(disk.track(2), null); assert.notEqual(disk.track(1), null);
});

test("writeWoz writes a WOZ2 with its CRC, and readWoz reads back the same tracks", () => {
  const bytes = writeWoz(readWoz(buildWoz([new Uint8Array(256).fill(0x5a)])));
  assert.deepEqual(Array.from(bytes.subarray(0, 8)), [0x57, 0x4f, 0x5a, 0x32, 0xff, 0x0a, 0x0d, 0x0a]);
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  let c = 0xffffffff;
  for (let i = 12; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  const stored = new DataView(bytes.buffer).getUint32(8, true);
  assert.equal(stored, (c ^ 0xffffffff) >>> 0);
  const before = readWoz(buildWoz([new Uint8Array(256).fill(0x5a)])), after = readWoz(bytes);
  for (const q of [0, 1]) {
    assert.equal(after.track(q).length, before.track(q).length);
    assert.deepEqual(Array.from(after.track(q).bits), Array.from(before.track(q).bits));
  }
  assert.equal(after.track(4), null);              // nothing was written under that quarter track
  assert.equal(after.writeProtected, false);
  const protectedDisk = readWoz(bytes);
  protectedDisk.writeProtected = true;
  assert.equal(readWoz(writeWoz(protectedDisk)).writeProtected, true);
});

test("the Disk II writes: a byte loaded in write mode goes onto the track, top bit first; a protected disk takes nothing", () => {
  const run = (writeProtected) => {
    let now = 0;
    const drive = createDiskII({ cycles: () => now });
    const disk = blankDisk();
    disk.writeProtected = writeProtected;
    drive.insert(disk);
    drive.recalibrate();                          // motor on, drive 1, reading, track 0
    now += 4 * 40;                                // 40 bit cells
    drive.io(0xc0ed);                             // $C08D: the write-protect switch, the sequencer started over
    now += 4 * 4;                                 // four bit cells go by before the first byte
    drive.io(0xc0ef, true, 0xd5);                 // $C08F with Q6 on: $D5 into the latch and the shift register
    now += 4 * 5;                                 // it goes out from the load on: five of its bits
    drive.io(0xc0ec);                             // $C08C: Q6 off
    now += 4 * 3;                                 // three more cells, the last three bits
    drive.io(0xc0ee);                             // $C08E: Q7 off, reading again
    return { bits: Array.from(drive.disk.track(0).bits.slice(44, 52)), dirty: drive.dirty };
  };
  const before = Array.from(blankDisk().track(0).bits.slice(44, 52));     // a sync byte and the two 0 bits after it
  assert.deepEqual(run(false), { bits: [1, 1, 0, 1, 0, 1, 0, 1], dirty: true });
  assert.deepEqual(run(true), { bits: before, dirty: false });
});

test("the Disk II, writing every 32 cycles on a clock kept in milliseconds, puts every bit down; a write after a long idle erases nothing", () => {
  const CYCLES_PER_MS = 315e3 / 22 * 65 / 912;           // as basic.js keeps time
  for (const startMs of [1000, 65536.25, 1234567.5]) {
    let vtime = startMs;
    const drive = createDiskII({ cycles: () => vtime * CYCLES_PER_MS });
    const disk = blankDisk();
    drive.insert(disk);
    drive.recalibrate();
    const tick = (cycles) => { vtime += cycles / CYCLES_PER_MS; };
    tick(400); drive.io(0xc0ed); tick(4);
    const t = disk.track(0), from = Math.floor((vtime * CYCLES_PER_MS - (startMs * CYCLES_PER_MS)) / 4) % t.length;
    const bytes = Array.from({ length: 343 }, (_, i) => 0x96 + (i * 7) % 0x69 | 0x80);
    drive.io(0xc0ef, true, bytes[0]); tick(4); drive.io(0xc0ec);
    for (let i = 1; i < bytes.length; i++) { tick(28); drive.io(0xc0ed, true, bytes[i]); tick(4); drive.io(0xc0ec); }
    tick(28); drive.io(0xc0ee);
    // The bits, from wherever the first byte began: each byte's eight in a row.
    let at = -1;
    for (let p = Math.max(0, from - 4); p < from + 4 && at < 0; p++) {
      let ok = true;
      for (let k = 0; k < 8 && ok; k++) ok = t.bits[p + k] === ((bytes[0] >> (7 - k)) & 1);
      if (ok) at = p;
    }
    assert.ok(at >= 0, `first byte at ${startMs} ms`);
    const got = [];
    for (let i = 0; i < bytes.length; i++) { let v = 0; for (let k = 0; k < 8; k++) v = (v << 1) | t.bits[at + i * 8 + k]; got.push(v); }
    assert.deepEqual(got, bytes, `at ${startMs} ms`);
  }
  // The motor off a long time, then on, then write mode at once: only the cells since then are written.
  let now = 0;
  const drive = createDiskII({ cycles: () => now });
  const disk = blankDisk();
  drive.insert(disk);
  const ones = () => disk.track(0).bits.reduce((n, b) => n + b, 0);
  const before = ones();
  now = 5e8;
  drive.io(0xc0e9); now += 4; drive.io(0xc0ef); now += 4; drive.io(0xc0ed, true, 0xd5); drive.io(0xc0ee);
  assert.ok(before - ones() <= 2, `${before - ones()} bits lost`);
});

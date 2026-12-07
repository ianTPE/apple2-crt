// WOZ disks: a disk built here bit by bit, as Applesauce would have read it,
// parsed by woz.js, spun under the Disk II of diskii.js, and booted by the
// slot 6 boot ROM of basic.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isWoz, readWoz } from "../woz.js";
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
// A WOZ2 file: INFO, TMAP (track 0 under quarter tracks 0 and 1), TRKS.
function buildWoz(sectors, epilogue, bare) {
  let nibbles = [];
  for (let s = 0; s < 16; s++) nibbles = nibbles.concat(sectorNibbles(0, s, sectors[s] ?? new Uint8Array(256), 254, epilogue, bare));
  const bits = trackBits(nibbles.concat(Array(40).fill("sync")));
  const trackBytes = new Uint8Array(Math.ceil(bits.length / 512 / 8) * 512);
  bits.forEach((b, i) => { if (b) trackBytes[i >> 3] |= 0x80 >> (i & 7); });
  const out = new Uint8Array(1536 + trackBytes.length);
  out.set([0x57, 0x4f, 0x5a, 0x32, 0xff, 0x0a, 0x0d, 0x0a]);
  const view = new DataView(out.buffer);
  const chunk = (at, id, size) => { for (let k = 0; k < 4; k++) out[at + k] = id.charCodeAt(k); view.setUint32(at + 4, size, true); return at + 8; };
  const info = chunk(12, "INFO", 60);
  out.set([2, 1, 0, 1, 1], info);                     // WOZ2, 5.25", not write protected, synchronized, cleaned
  const tmap = chunk(80, "TMAP", 160);
  out.fill(0xff, tmap, tmap + 160);
  out[tmap] = out[tmap + 1] = 0;
  const trks = chunk(248, "TRKS", 1280 + trackBytes.length);
  view.setUint16(trks, 3, true);                      // track 0 from block 3 (byte 1536)
  view.setUint16(trks + 2, trackBytes.length / 512, true);
  view.setUint32(trks + 4, bits.length, true);
  out.set(trackBytes, 1536);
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

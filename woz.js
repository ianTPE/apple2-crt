// WOZ disk images (WOZ1 and WOZ2, from Applesauce and the like): the bits
// of each track as they pass the head, copy protection and all, rather than
// the sectors DOS read. Only 5.25" disks.
//
//   const disk = readWoz(bytes);    // throws DiskError when it isn't one
//   disk.track(quarter)             // { bits: Uint8Array of 0/1, length } or null
//   wozToDsk(disk)                  // its standard sectors as a .dsk, or a 13-sector .d13 (below)
//   writeWoz(disk)                  // the disk as a WOZ2 file again, CRC and all
//   blankDisk()                     // a blank disk, formatted in DOS 3.3's 16 sectors
//
// The TMAP chunk says which track's bits are under the head at each quarter
// track (0 to 159; 0xFF: nothing written there). A disk's tracks are its own
// bits: writing to them changes the disk in memory, and writeWoz writes it out.

export class WozError extends Error {}

const text = (bytes, at, n) => String.fromCharCode(...bytes.subarray(at, at + n));

export function isWoz(bytes) {
  return bytes.length >= 12 && /^WOZ[12]$/.test(text(bytes, 0, 4)) &&
    bytes[4] === 0xff && bytes[5] === 0x0a && bytes[6] === 0x0d && bytes[7] === 0x0a;
}

export function readWoz(bytes) {
  if (!isWoz(bytes)) throw new WozError("not a WOZ image");
  const version = bytes[3] - 0x30;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks = new Map();
  for (let at = 12; at + 8 <= bytes.length;) {
    const size = view.getUint32(at + 4, true);
    chunks.set(text(bytes, at, 4), { at: at + 8, size });
    at += 8 + size;
  }
  const info = chunks.get("INFO"), tmap = chunks.get("TMAP"), trks = chunks.get("TRKS");
  if (!info || !tmap || !trks) throw new WozError("no INFO, TMAP or TRKS");
  if (bytes[info.at + 1] !== 1) throw new WozError("not a 5.25-inch disk");
  const writeProtected = bytes[info.at + 2] === 1;

  // Each track's bits, most significant bit of each byte first.
  const bitsOf = (start, count) => {
    const bits = new Uint8Array(count);
    for (let i = 0; i < count; i++) bits[i] = (bytes[start + (i >> 3)] >> (7 - (i & 7))) & 1;
    return bits;
  };
  const tracks = [];
  for (let t = 0; t < 160; t++) {
    if (version === 1) {
      // WOZ1: 160 records of 6656 bytes, the bit count at offset 6648.
      const at = trks.at + t * 6656;
      if (at + 6656 > trks.at + trks.size) break;
      const count = view.getUint16(at + 6648, true);
      tracks.push(count ? { bits: bitsOf(at, count), length: count } : null);
    } else {
      // WOZ2: 160 entries of start block, block count and bit count.
      const at = trks.at + t * 8;
      const block = view.getUint16(at, true), count = view.getUint32(at + 4, true);
      tracks.push(block && count ? { bits: bitsOf(block * 512, count), length: count } : null);
    }
  }
  const map = bytes.subarray(tmap.at, tmap.at + 160);
  return {
    writeProtected,
    version,
    info: new Uint8Array(60).map((_, i) => bytes[info.at + i] ?? 0),
    track: (quarter) => (quarter >= 0 && quarter < 160 && map[quarter] !== 0xff ? tracks[map[quarter]] ?? null : null),
  };
}

// CRC-32 as the WOZ files carry it: over everything from offset 12 on, in the
// four bytes at offset 8.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes, from, to) {
  let c = 0xffffffff;
  for (let i = from; i < to; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// A disk as a WOZ2 file: the INFO the disk came with (its write-protect flag
// and ours as the creator), a TMAP, and each distinct track's bits in 512-byte
// blocks from block 3 on.
export function writeWoz(disk, { creator = "apple2-crt" } = {}) {
  const tracks = [], tmap = new Uint8Array(160).fill(0xff);
  for (let q = 0; q < 160; q++) {
    const t = disk.track(q);
    if (!t) continue;
    let index = tracks.indexOf(t);
    if (index < 0) { index = tracks.length; tracks.push(t); }
    tmap[q] = index;
  }
  const blocks = tracks.map((t) => Math.max(1, Math.ceil(t.length / 4096)));
  const out = new Uint8Array(1536 + blocks.reduce((n, b) => n + b, 0) * 512);
  const view = new DataView(out.buffer);
  out.set([0x57, 0x4f, 0x5a, 0x32, 0xff, 0x0a, 0x0d, 0x0a]);
  const chunk = (at, id, size) => { for (let k = 0; k < 4; k++) out[at + k] = id.charCodeAt(k); view.setUint32(at + 4, size, true); return at + 8; };
  const info = chunk(12, "INFO", 60);
  const from = disk.info ?? new Uint8Array(60);
  out.set(from.subarray(0, 60), info);
  out[info] = 2; out[info + 1] = 1; out[info + 2] = disk.writeProtected ? 1 : 0; out[info + 3] = 1; out[info + 4] = 1;
  out.fill(0x20, info + 5, info + 37);
  for (let k = 0; k < 32 && k < creator.length; k++) out[info + 5 + k] = creator.charCodeAt(k) & 0x7f;
  out[info + 37] = 1;                                   // one side
  if (disk.version !== 2) {                             // a WOZ1's INFO stops before these
    out[info + 38] = 0; out[info + 39] = 32;            // boot sector format unknown, 4 us a bit cell
    view.setUint16(info + 40, 0x3f, true); view.setUint16(info + 42, 0x30, true);
  }
  view.setUint16(info + 44, Math.max(0, ...blocks), true);
  const tmapAt = chunk(info + 60, "TMAP", 160);
  out.set(tmap, tmapAt);
  const trks = chunk(tmapAt + 160, "TRKS", out.length - 256);
  let block = 3;
  tracks.forEach((t, k) => {
    view.setUint16(trks + k * 8, block, true); view.setUint16(trks + k * 8 + 2, blocks[k], true);
    view.setUint32(trks + k * 8 + 4, t.length, true);
    const at = block * 512;
    for (let i = 0; i < t.length; i++) if (t.bits[i]) out[at + (i >> 3)] |= 0x80 >> (i & 7);
    block += blocks[k];
  });
  view.setUint32(8, crc32(out, 12, out.length), true);
  return out;
}

// A blank 5.25" disk as DOS 3.3's INIT left one: 35 tracks of 16 sectors, the
// VTOC and an empty catalog on track 17, every other sector zeros. Not write
// protected. Its tracks sit under quarter tracks 4t - 1, 4t and 4t + 1, as the WOZ spec has a whole track.
export function blankDisk({ volume = 254 } = {}) {
  const sectors = new Uint8Array(35 * 16 * 256);
  const at = (t, s) => (t * 16 + s) * 256;
  const vtoc = sectors.subarray(at(17, 0), at(17, 0) + 256);
  vtoc[1] = 17; vtoc[2] = 15; vtoc[3] = 3; vtoc[6] = volume;   // the catalog starts at 17,15; DOS 3.3; the volume
  vtoc[0x27] = 122;                                            // track/sector pairs a list holds
  vtoc[0x30] = 17; vtoc[0x31] = 1;                             // the last track allocated, and onward from it
  vtoc[0x34] = 35; vtoc[0x35] = 16; vtoc[0x37] = 1;            // 35 tracks, 16 sectors, 256 bytes a sector
  // The free sectors from $38, four bytes a track (a set bit is free): all
  // but tracks 0 to 2, where INIT put DOS, and 17, the VTOC and catalog.
  for (let t = 3; t < 35; t++) if (t !== 17) { vtoc[0x38 + t * 4] = 0xff; vtoc[0x38 + t * 4 + 1] = 0xff; }
  for (let s = 15; s >= 1; s--) {                              // the catalog: sectors 15 down to 1, each linking to the next
    const cat = sectors.subarray(at(17, s), at(17, s) + 256);
    cat[1] = s > 1 ? 17 : 0; cat[2] = s > 1 ? s - 1 : 0;
  }
  const NIBBLE = new Uint8Array(64);
  for (let v = 0x96; v < 0x100; v++) if (SIX_AND_TWO[v] >= 0) NIBBLE[SIX_AND_TWO[v]] = v;
  const fourAndFour = (v) => [(v >> 1) | 0xaa, v | 0xaa];
  const swap = (v) => ((v & 1) << 1) | ((v >> 1) & 1);
  const tracks = [];
  for (let t = 0; t < 35; t++) {
    const bits = [];
    const nibble = (n) => { for (let b = 7; b >= 0; b--) bits.push((n >> b) & 1); };
    const sync = (n) => { for (let k = 0; k < n; k++) { nibble(0xff); bits.push(0, 0); } };   // a sync byte: FF and two 0 bits
    for (let p = 0; p < 16; p++) {
      const data = sectors.subarray(at(t, DOS_LOGICAL[p]), at(t, DOS_LOGICAL[p]) + 256);
      sync(12);
      nibble(0xd5); nibble(0xaa); nibble(0x96);
      for (const v of [volume, t, p, volume ^ t ^ p]) for (const n of fourAndFour(v)) nibble(n);
      nibble(0xde); nibble(0xaa); nibble(0xeb);
      sync(6);
      nibble(0xd5); nibble(0xaa); nibble(0xad);
      let last = 0;
      const field = (v) => { nibble(NIBBLE[v ^ last]); last = v; };
      for (let n = 0; n < 86; n++) field(swap(data[n]) | (swap(data[n + 86]) << 2) | (n + 172 < 256 ? swap(data[n + 172]) << 4 : 0));
      for (let i = 0; i < 256; i++) field(data[i] >> 2);
      nibble(NIBBLE[last]);
      nibble(0xde); nibble(0xaa); nibble(0xeb);
    }
    sync(40);
    tracks.push({ bits: Uint8Array.from(bits), length: bits.length });
  }
  const map = new Uint8Array(160).fill(0xff);
  for (let t = 0; t < 35; t++) for (const q of [t * 4 - 1, t * 4, t * 4 + 1]) if (q >= 0) map[q] = t;
  const info = new Uint8Array(60);
  info.set([2, 1, 0, 1, 1], 0); info.fill(0x20, 5, 37);
  info.set([1, 1, 32, 0x3f, 0, 0x30, 0], 37);            // one side, 16-sector boot, 4 us a bit cell, any II, 48K
  return {
    writeProtected: false,
    version: 2,
    info,
    track: (quarter) => (quarter >= 0 && quarter < 160 && map[quarter] !== 0xff ? tracks[map[quarter]] : null),
  };
}

// The sectors DOS 3.3 would read from it, in DOS order, as a 140K .dsk: each
// whole track's D5 AA 96 address fields (or D4 AA 96, as Transylvania's odd
// tracks have) and D5 AA AD 6-and-2 data fields whose checksum holds. A
// sector not found, or not standard, stays zeros.
//   wozToDsk(disk)                  // { bytes: Uint8Array(143360), sectors }
const SIX_AND_TWO = new Int16Array(256).fill(-1);
for (let v = 0x96, n = 0; v < 0x100; v++) {
  // The 64 disk bytes: high bit set, two 1s side by side below it, no more than one pair of 0s.
  const b = v.toString(2);
  if (/11/.test(b.slice(1)) && (b.match(/(?=00)/g) ?? []).length <= 1 && v !== 0xaa && v !== 0xd5) SIX_AND_TWO[v] = n++;
}
// DOS 3.3's skew: the physical sector (the address field's) that holds each logical one.
const DOS_PHYSICAL = [0, 13, 11, 9, 7, 5, 3, 1, 14, 12, 10, 8, 6, 4, 2, 15];
const DOS_LOGICAL = DOS_PHYSICAL.map((_, p) => DOS_PHYSICAL.indexOf(p));
// 13 sectors (DOS 3.2, $D5 $AA $B5 address fields): 5-and-3. Its 32 nibbles
// have the top bit set, no two 0 bits running, and aren't $AA or $D5; their
// order is their value. The data field is 411 of them, each XORed with the one
// before (the last a checksum): 154 of the bytes' low three bits (three groups
// of 51, five bytes sharing three), then 256 of their top five, the 256th
// byte's low bits in the first. As CiderPress II's DecodeSector53_256 reads
// them. The skew is in the address fields' numbers, not here.
const FIVE = new Int16Array(256).fill(-1);
for (let v = 0x80, n = 0; v <= 0xff; v++) {
  if (v !== 0xaa && v !== 0xd5 && !v.toString(2).includes("00")) FIVE[v] = n++;
}
function unpack53(nib, j) {
  const values = new Uint8Array(410);
  let previous = 0;
  for (let i = 0; i <= 410; i++) {
    const v = FIVE[nib[j + i]];
    if (v < 0) return null;
    previous ^= v;
    if (i < 410) values[i] = previous;
  }
  if (previous !== 0) return null;
  const bytes = new Uint8Array(256);
  for (let i = 0; i < 51; i++) {
    const a = values[103 + i], b = values[52 + i], c = values[1 + i];
    const low = [a >> 2, b >> 2, c >> 2,
      ((a & 2) << 1) | (b & 2) | ((c & 2) >> 1),
      ((a & 1) << 2) | ((b & 1) << 1) | (c & 1)];
    for (let k = 0; k < 5; k++) bytes[i * 5 + k] = (values[154 + (50 - i) + k * 51] << 3) | low[k];
  }
  bytes[255] = (values[409] << 3) | (values[0] & 7);
  return bytes;
}
export function wozToDsk(disk) {
  const d13 = new Uint8Array(35 * 13 * 256);
  let count13 = 0;
  const records = Array.from({ length: 35 }, () => new Map());
  const out = new Uint8Array(143360);
  let sectors = 0;
  for (let t = 0; t < 35; t++) {
    const track = disk.track(t * 4);
    if (!track) continue;
    // The disk bytes as the latch would give them, twice round so a field may span the seam.
    const nib = [];
    for (let pass = 0, v = 0; pass < 2; pass++) {
      for (let i = 0; i < track.length; i++) {
        v = ((v << 1) | track.bits[i]) & 0xff;
        if (v & 0x80) { nib.push(v); v = 0; }
      }
    }
    const found = new Set();
    for (let i = 0; i + 420 < nib.length; i++) {
      if (nib[i + 1] !== 0xaa || (nib[i + 2] !== 0x96 && nib[i + 2] !== 0xb5) || (nib[i] !== 0xd5 && nib[i] !== 0xd4)) continue;
      const pair = (k) => ((nib[k] << 1) | 1) & nib[k + 1];
      const sector = pair(i + 7), is13 = nib[i + 2] === 0xb5;
      const key = sector + (is13 ? 256 : 0);
      // The fourth pair is the checksum. The 13-sector fields are taken only
      // when it holds, and so is a $D4 AA 96 field (Transylvania's odd tracks
      // begin their address fields with $D4); a standard one isn't checked.
      if ((is13 || nib[i] === 0xd4) && pair(i + 9) !== (pair(i + 3) ^ t ^ sector)) continue;
      if (pair(i + 5) !== t || (!is13 && sector > 15) || found.has(key)) continue;
      let j = i + 11;
      while (j < i + 60 && !(nib[j] === 0xd5 && nib[j + 1] === 0xaa && nib[j + 2] === 0xad)) j++;
      if (j >= i + 60) continue;
      j += 3;
      if (is13) {
        const bytes = unpack53(nib, j);
        if (!bytes) continue;
        found.add(key);
        count13++;
        records[t].set(sector, bytes);
        continue;
      }
      const six = new Uint8Array(343);
      let x = 0, ok = true;
      for (let k = 0; k < 343 && ok; k++) {
        const n = SIX_AND_TWO[nib[j + k]];
        ok = n >= 0;
        x ^= n; six[k] = x;
      }
      if (!ok || x !== 0) continue;
      // 86 bytes of low bit pairs (each pair reversed), then 256 of the high six bits.
      const at = (t * 16 + DOS_LOGICAL[sector]) * 256;
      for (let k = 0; k < 256; k++) {
        const two = six[k % 86] >> (2 * Math.floor(k / 86));
        out[at + k] = (six[86 + k] << 2) | ((two & 1) << 1) | ((two >> 1) & 1);
      }
      found.add(sector);
      sectors++;
    }
  }
  // A 13-sector disk (a VTOC on track 17 saying 13) is read as one, track 0
  // keeping any 16-sector boot sector. Robotwar's RWTS doubles the sector
  // numbers it looks for from track 3 on (AppleWin: $BFEE ASL), so where track
  // 17's 13 sectors are numbered 0, 2 ... 24, sector s is the one numbered 2s.
  const doubled = records[17].size === 13 &&
    Array.from({ length: 13 }, (_, s) => 2 * s).every(s => records[17].has(s));
  for (let t = 0; t < 35; t++) {
    for (let s = 0; s < 13; s++) {
      const sector = records[t].get(t >= 3 && doubled ? 2 * s : s);
      if (sector) d13.set(sector, (13 * t + s) * 256);
    }
  }
  for (const vt of [17, 16]) {
    const vtoc = vt * 13 * 256;
    if (d13[vtoc + 0x35] === 13 && d13[vtoc + 0x27] === 122) {
      return { bytes: d13, sectors: count13, sectors16: sectors };
    }
  }
  return { bytes: out, sectors };
}

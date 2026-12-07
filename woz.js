// WOZ disk images (WOZ1 and WOZ2, from Applesauce and the like): the bits
// of each track as they pass the head, copy protection and all, rather than
// the sectors DOS read. Only 5.25" disks.
//
//   const disk = readWoz(bytes);    // throws DiskError when it isn't one
//   disk.track(quarter)             // { bits: Uint8Array of 0/1, length } or null
//   wozToDsk(disk)                  // its standard DOS 3.3 sectors as a .dsk (below)
//
// The TMAP chunk says which track's bits are under the head at each quarter
// track (0 to 159; 0xFF: nothing written there).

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
    track: (quarter) => (quarter >= 0 && quarter < 160 && map[quarter] !== 0xff ? tracks[map[quarter]] ?? null : null),
  };
}

// The sectors DOS 3.3 would read from it, in DOS order, as a 140K .dsk: each
// whole track's D5 AA 96 address fields and D5 AA AD 6-and-2 data fields
// whose checksum holds. A sector not found, or not standard, stays zeros.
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
export function wozToDsk(disk) {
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
      if (nib[i] !== 0xd5 || nib[i + 1] !== 0xaa || nib[i + 2] !== 0x96) continue;
      const pair = (k) => ((nib[k] << 1) | 1) & nib[k + 1];
      const sector = pair(i + 7);
      if (pair(i + 5) !== t || sector > 15 || found.has(sector)) continue;
      let j = i + 11;
      while (j < i + 60 && !(nib[j] === 0xd5 && nib[j + 1] === 0xaa && nib[j + 2] === 0xad)) j++;
      if (j >= i + 60) continue;
      j += 3;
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
  return { bytes: out, sectors };
}

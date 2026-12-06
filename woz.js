// WOZ disk images (WOZ1 and WOZ2, from Applesauce and the like): the bits
// of each track as they pass the head, copy protection and all, rather than
// the sectors DOS read. Only 5.25" disks.
//
//   const disk = readWoz(bytes);    // throws DiskError when it isn't one
//   disk.track(quarter)             // { bits: Uint8Array of 0/1, length } or null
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

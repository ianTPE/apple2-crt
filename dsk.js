// Real disks: DOS 3.3 disk images (.dsk / .do, or .po in ProDOS order) and
// the Applesoft programs on them, which DOS kept as the ROM's tokens.
//
// A DOS 3.3 disk: 35 tracks of 16 sectors of 256 bytes. Track 17 sector 0 is
// the VTOC, which points at the catalog; each catalog sector holds seven file
// entries, and each file's track/sector list names its sectors in order.

// Applesoft's keywords, tokens $80 to $EA in this order: the order its ROM
// tried them when it turned a typed line into tokens.
export const APPLESOFT_TOKENS = ("END FOR NEXT DATA INPUT DEL DIM READ GR TEXT PR# IN# CALL PLOT HLIN VLIN HGR2 HGR " +
  "HCOLOR= HPLOT DRAW XDRAW HTAB HOME ROT= SCALE= SHLOAD TRACE NOTRACE NORMAL INVERSE FLASH COLOR= POP VTAB " +
  "HIMEM: LOMEM: ONERR RESUME RECALL STORE SPEED= LET GOTO RUN IF RESTORE & GOSUB RETURN REM STOP ON WAIT LOAD " +
  "SAVE DEF POKE PRINT CONT LIST CLEAR GET NEW TAB( TO FN SPC( THEN AT NOT STEP + - * / ^ AND OR > = < SGN INT " +
  "ABS USR FRE SCRN( PDL POS SQR RND LOG EXP COS SIN TAN ATN PEEK LEN STR$ VAL ASC CHR$ LEFT$ RIGHT$ MID$").split(" ");

export const DISK_BYTES = 35 * 16 * 256;   // 143,360

// Where DOS 3.3's sector d of a track lies in a ProDOS-ordered (.po) image.
const PRODOS_ORDER = [0, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 15];

// The file types a catalog shows, by the low bits of the type byte.
const TYPES = { 0x00: "T", 0x01: "I", 0x02: "A", 0x04: "B", 0x08: "S", 0x10: "R", 0x20: "A", 0x40: "B" };

export class DiskError extends Error {}

// Read a disk image: { volume, files: [{ name, type, locked, sectors, data }] }.
// prodosOrder: a .po image. Its VTOC and first catalog sector sit where a
// .dsk's do (sectors 0 and 15 don't move), so only the file name tells.
// data is the file's bytes, its sectors joined; a sector the list leaves out
// (track 0, sector 0) reads as zeros.
export function readDisk(bytes, { prodosOrder = false } = {}) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  const spt = bytes.length === 35*13*256 ? 13 : 16;
  if (bytes.length !== 35*spt*256) throw new DiskError("NOT A 140K DOS 3.3 DISK IMAGE");
  const sectorAt = (order) => (t, s) => {
    if (t > 34 || s >= spt) throw new DiskError("DAMAGED DISK");
    const at = (t * spt + order(s)) * 256;
    return bytes.subarray(at, at + 256);
  };
  const looksLikeVtoc = (v) => v[0x27] === 122 && v[0x35] === spt && v[0x34] > 0 && v[0x34] <= 50 && v[1] <= 34 && v[2] < spt;
  const sector = sectorAt(prodosOrder && spt === 16 ? (s) => PRODOS_ORDER[s] : (s) => s);
  const vtocTrack = looksLikeVtoc(sector(17, 0)) ? 17 : (spt === 13 && looksLikeVtoc(sector(16, 0)) ? 16 : -1);
  if (vtocTrack < 0) {
    if (spt === 13) throw new DiskError("NOT A DOS 3.2 DISK");
    // Not DOS 3.3: a ProDOS disk, in either sector order, its files shown as DOS's.
    for (const order of prodosOrder ? [true, false] : [false, true]) {
      const disk = readProdos(bytes, order);
      if (disk) return disk;
    }
    throw new DiskError("NOT A DOS 3.3 DISK");
  }
  const vtoc = sector(vtocTrack, 0);
  const files = [];
  const seen = new Set();
  let t = vtoc[1], s = vtoc[2];
  while ((t || s) && !seen.has(t * 16 + s)) {
    seen.add(t * 16 + s);
    const cat = sector(t, s);
    for (let e = 0x0b; e + 35 <= 256; e += 35) {
      const listT = cat[e], listS = cat[e + 1];
      if (listT === 0) continue;                 // never used
      if (listT === 0xff) continue;              // deleted
      const typeByte = cat[e + 2];
      let name = "";
      for (let k = 0; k < 30; k++) name += String.fromCharCode(cat[e + 3 + k] & 0x7f);
      name = name.replace(/ +$/, "");
      const sectors = cat[e + 33] | (cat[e + 34] << 8);
      files.push({
        name, type: TYPES[typeByte & 0x7f] ?? "?", locked: (typeByte & 0x80) !== 0, sectors,
        data: () => fileData(sector, listT, listS),
      });
    }
    t = cat[1]; s = cat[2];
  }
  return { volume: vtoc[6], files };
}

function fileData(sector, t, s) {
  const parts = [];
  const seen = new Set();
  while ((t || s) && !seen.has(t * 16 + s)) {
    seen.add(t * 16 + s);
    const list = sector(t, s);
    for (let k = 0x0c; k + 1 < 256; k += 2) {
      const dt = list[k], ds = list[k + 1];
      parts.push(dt || ds ? sector(dt, ds) : new Uint8Array(256));
    }
    t = list[1]; s = list[2];
  }
  // A list's unused pairs are zeros too: trim trailing empty sectors.
  while (parts.length && parts.at(-1).every((b) => b === 0)) parts.pop();
  const out = new Uint8Array(parts.length * 256);
  parts.forEach((p, k) => out.set(p, k * 256));
  return out;
}

// An Applesoft file: a two-byte length, then the program as it sat in memory
// from $0801: each line a link, its number and its tokens, ending in a zero.
// Returns [[lineNumber, text]], the text with each keyword spaced apart.
export function detokenizeApplesoft(data) {
  const length = data[0] | (data[1] << 8);
  const program = data.subarray(2, 2 + length);
  const lines = [];
  let at = 0;
  while (at + 4 <= program.length) {
    const link = program[at] | (program[at + 1] << 8);
    if (link === 0) break;
    const n = program[at + 2] | (program[at + 3] << 8);
    at += 4;
    let text = "";
    while (at < program.length && program[at] !== 0) {
      const b = program[at++];
      if (b >= 0x80) {
        const word = APPLESOFT_TOKENS[b - 0x80] ?? " ";
        text += (text === "" || text.endsWith(" ") ? "" : " ") + word + " ";
      } else text += String.fromCharCode(b);
    }
    at++;                                         // the zero
    lines.push([n, text.trim()]);
  }
  return lines;
}

// Integer BASIC's tokens, $00 to $7F. One word can have several tokens, by
// the place it holds in a statement (PRINT a string, PRINT a number, ...).
export const INTEGER_TOKENS = [
  "HIMEM:", "", "_", ":", "LOAD", "SAVE", "CON", "RUN", "RUN", "DEL", ",", "NEW", "CLR", "AUTO", ",", "MAN",
  "HIMEM:", "LOMEM:", "+", "-", "*", "/", "=", "#", ">=", ">", "<=", "<>", "<", "AND", "OR", "MOD",
  "^", "+", "(", ",", "THEN", "THEN", ",", ",", '"', '"', "(", "!", "!", "(", "PEEK", "RND",
  "SGN", "ABS", "PDL", "RNDX", "(", "+", "-", "NOT", "(", "=", "#", "LEN(", "ASC(", "SCRN(", ",", "(",
  "$", "$", "(", ",", ",", ";", ";", ";", ",", ",", ",", "TEXT", "GR", "CALL", "DIM", "DIM",
  "TAB", "END", "INPUT", "INPUT", "INPUT", "FOR", "=", "TO", "STEP", "NEXT", ",", "RETURN", "GOSUB", "REM", "LET", "GOTO",
  "IF", "PRINT", "PRINT", "PRINT", "POKE", ",", "COLOR=", "PLOT", ",", "HLIN", ",", "AT", "VLIN", ",", "AT", "VTAB",
  "=", "=", ")", ")", "LIST", ",", "LIST", "POP", "NODSP", "NODSP", "NOTRACE", "DSP", "DSP", "TRACE", "PR#", "IN#",
];

// An Integer BASIC file: a two-byte length, then each line as its length,
// its number, its tokens and $01, as LIST unpacked them: a byte of $80-$BF
// starts a number (its value in the next two bytes), $C0 and up a name (its
// letters and digits all have bit 7 set), and after REM or an opening quote
// the characters run on as they were typed. Returns [[lineNumber, text]].
export function detokenizeInteger(data) {
  const length = data[0] | (data[1] << 8);
  const program = data.subarray(2, 2 + length);
  const lines = [];
  let at = 0;
  while (at + 4 <= program.length) {
    const size = program[at];
    if (size < 4) break;
    const end = Math.min(at + size, program.length);
    const n = program[at + 1] | (program[at + 2] << 8);
    let text = "";
    const piece = (p, glue = false) => {
      if (!glue && text && !/[ (]$/.test(text) && !/^[,;)$:]/.test(p)) text += " ";
      text += p;
    };
    let k = at + 3;
    while (k < end) {
      const b = program[k++];
      if (b === 0x01) break;                       // end of the line
      if (b >= 0xc0) {                             // a name
        let name = String.fromCharCode(b & 0x7f);
        while (k < end && program[k] >= 0x80) name += String.fromCharCode(program[k++] & 0x7f);
        piece(name);
      } else if (b >= 0x80) {                      // a number
        piece(String(program[k] | (program[k + 1] << 8)));
        k += 2;
      } else if (b === 0x28) {                     // "text"
        let s = '"';
        while (k < end && program[k] >= 0x80) s += String.fromCharCode(program[k++] & 0x7f);
        if (program[k] === 0x29) { s += '"'; k++; }
        piece(s);
      } else if (b === 0x5d) {                     // REM and the rest of the line
        let s = "REM ";
        while (k < end && program[k] >= 0x80) s += String.fromCharCode(program[k++] & 0x7f);
        piece(s.replace(/ $/, ""));
      } else if (b === 0x40 || b === 0x41) piece("$", true);
      else piece(INTEGER_TOKENS[b]);
    }
    lines.push([n, text]);
    at += size;
  }
  return lines;
}

// --- ProDOS disks (1984), read as if DOS 3.3 had them ----------------------------
// A ProDOS disk is 280 blocks of 512 bytes; the volume directory starts at
// block 2. Each file is a seedling (one data block), a sapling (an index
// block of up to 256 data blocks) or a tree (a master index of index blocks);
// a directory is a chain of blocks of entries. Files are given back in DOS
// 3.3's shape, so LOAD, RUN, BLOAD and BRUN take them as they are: BAS ($FC)
// as A and INT ($FA) as I with their length in front, BIN ($06) as B with its
// load address (the aux type) and length, TXT ($04) as T; anything else is S.
// Files in subdirectories are listed as DIR/NAME. Null if it isn't ProDOS.
const PRODOS_TYPES = { 0xfc: "A", 0xfa: "I", 0x06: "B", 0x04: "T" };
function readProdos(bytes, prodosOrder) {
  const fromDos = PRODOS_ORDER.map((_, p) => PRODOS_ORDER.indexOf(p));   // ProDOS-order sector -> DOS sector
  const block = (b) => {
    if (b >= 280) throw new DiskError("DAMAGED DISK");
    if (prodosOrder) return bytes.subarray(b * 512, b * 512 + 512);
    const t = b >> 3, k = (b & 7) * 2, out = new Uint8Array(512);
    out.set(bytes.subarray((t * 16 + fromDos[k]) * 256, (t * 16 + fromDos[k]) * 256 + 256), 0);
    out.set(bytes.subarray((t * 16 + fromDos[k + 1]) * 256, (t * 16 + fromDos[k + 1]) * 256 + 256), 256);
    return out;
  };
  const key = block(2);
  const nameLength = key[4] & 15;
  if (key[4] >> 4 !== 0xf || nameLength === 0 || key[0x23] !== 0x27 || key[0x24] !== 0x0d) return null;
  for (let k = 0; k < nameLength; k++) if (!/[A-Z0-9.]/.test(String.fromCharCode(key[5 + k]))) return null;
  const word = (b, at) => b[at] | (b[at + 1] << 8);
  const files = [];
  const seenDirs = new Set();
  function directory(first, prefix) {
    const seen = new Set();
    for (let b = first, k = 0; b && !seen.has(b) && !seenDirs.has(b); b = word(block(b), 2), k++) {
      seen.add(b); seenDirs.add(b);
      const blk = block(b);
      for (let e = 4; e + 0x27 <= 512; e += 0x27) {
        const storage = blk[e] >> 4, n = blk[e] & 15;
        if (storage === 0 || storage >= 0xe) continue;   // deleted, or the directory's own header
        let name = "";
        for (let c = 0; c < n; c++) name += String.fromCharCode(blk[e + 1 + c] & 0x7f);
        const type = blk[e + 0x10], keyBlock = word(blk, e + 0x11), used = word(blk, e + 0x13);
        const eof = blk[e + 0x15] | (blk[e + 0x16] << 8) | (blk[e + 0x17] << 16);
        const access = blk[e + 0x1e], aux = word(blk, e + 0x1f);
        if (storage === 0xd) { directory(keyBlock, prefix + name + "/"); continue; }
        const letter = PRODOS_TYPES[type] ?? "S";
        files.push({
          name: prefix + name, type: letter, locked: (access & 0x02) === 0, sectors: used * 2,
          data: () => {
            const raw = prodosData(block, storage, keyBlock, eof);
            const head = letter === "B" ? [aux & 255, aux >> 8, eof & 255, (eof >> 8) & 255]
              : letter === "A" || letter === "I" ? [eof & 255, (eof >> 8) & 255] : [];
            const out = new Uint8Array(head.length + raw.length);
            out.set(head, 0); out.set(raw, head.length);
            return out;
          },
        });
      }
    }
  }
  directory(2, "");
  return { volume: 254, files };
}

function prodosData(block, storage, keyBlock, eof) {
  const out = new Uint8Array(eof);
  const pointers = (b) => { const x = block(b); return Array.from({ length: 256 }, (_, k) => x[k] | (x[256 + k] << 8)); };
  let dataBlocks;
  if (storage === 1) dataBlocks = [keyBlock];
  else if (storage === 2) dataBlocks = pointers(keyBlock);
  else dataBlocks = pointers(keyBlock).flatMap((index) => (index ? pointers(index) : new Array(256).fill(0)));
  for (let k = 0; k * 512 < eof && k < dataBlocks.length; k++) {
    if (dataBlocks[k]) out.set(block(dataBlocks[k]).subarray(0, Math.min(512, eof - k * 512)), k * 512);
  }
  return out;
}

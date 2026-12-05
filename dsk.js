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
  if (bytes.length !== DISK_BYTES) throw new DiskError("NOT A 140K DOS 3.3 DISK IMAGE");
  const sectorAt = (order) => (t, s) => {
    if (t > 34 || s > 15) throw new DiskError("DAMAGED DISK");
    const at = (t * 16 + order(s)) * 256;
    return bytes.subarray(at, at + 256);
  };
  const looksLikeVtoc = (v) => v[0x27] === 122 && v[0x35] === 16 && v[0x34] > 0 && v[0x34] <= 50 && v[1] <= 34 && v[2] <= 15;
  const sector = sectorAt(prodosOrder ? (s) => PRODOS_ORDER[s] : (s) => s);
  if (!looksLikeVtoc(sector(17, 0))) throw new DiskError("NOT A DOS 3.3 DISK");
  const vtoc = sector(17, 0);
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

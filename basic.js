// Apple ][ CRT: a small BASIC for a 40-column text screen, in the style of
// the late-70s home computers' ROM BASICs: line-numbered programs, a "]" prompt,
// INPUT that waits for the user, a pretend disk with CATALOG / LOAD / RUN / SAVE,
// and Ctrl-C to stop a running program. The games on the disk were written for
// this project. It draws nothing itself: index.html shows screen() on a page.
//
//   const basic = createBasic({ initial, update, clear });
//   basic.submit(line)     // a typed line: a command, a program line, or INPUT's answer
//   basic.key(ch)          // one key for GET
//   basic.press(ch)        // a key pressed while a program runs (PEEK(-16384))
//   basic.interrupt()      // Ctrl-C
//   basic.screen()         // { text, prompt, row, below, ...Html }: prompt is null while a program runs
//   basic.mode             // "ready" | "input" | "get" | "running"
//
// update() is called whenever the screen changed; clear() on HOME.

import { DISK } from "./disk.js";
import { APPLESOFT_TOKENS, readDisk, detokenizeApplesoft, detokenizeInteger } from "./dsk.js";
import { createCpu, disassemble, opcode } from "./cpu6502.js";
import { isWoz, readWoz, wozToDsk, writeWoz, blankDisk } from "./woz.js";
import { createDiskII } from "./diskii.js";
import { floatingPoint, facBytes, packFloat } from "./floating-point.js";

const WIDTH = 40, SLICE = 2000;
// The page loads this file as basic.js?v=<hash of basic.js and disk.js>
// (npm run stamp); VERSION shows it. Without one, as under npm test: LOCAL.
const VERSION = (new URL(import.meta.url).searchParams.get("v") ?? "local").toUpperCase();
const STORE = "apple2-crt-disk";

class BasicError extends Error {}
// The host's stack running out (too deep a nesting) is the 6502's running out.
const asBasicError = (e) => (e instanceof RangeError ? new BasicError("OUT OF MEMORY") : e);
const fail = (message) => { throw new BasicError(message); };

// --- Tokens -----------------------------------------------------------------
const TOKEN = /\s*(?:(\d*\.\d+|\d+\.?)(?:E\s*([+-]?\s*\d*))?|("[^"]*"?)|([A-Z][A-Z0-9]*[$%]?)|(<=|>=|<>|[-+*/^=<>(),;:?#&]))/y;

function tokenize(source) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.length) {
    const start = TOKEN.lastIndex;
    const m = TOKEN.exec(source);
    if (!m) {
      if (/^\s*$/.test(source.slice(start))) break;
      fail("SYNTAX");
    }
    if (m[1] !== undefined) {
      // E with no digits after it (1E, 1E-) is an exponent of 0, as FIN reads it.
      const exponent = (m[2] ?? "").replace(/\s/g, "");
      tokens.push({ type: "num", value: Number(m[1] + (/\d/.test(exponent) ? "E" + exponent : "")) });
    }
    else if (m[3] !== undefined) tokens.push({ type: "str", value: m[3].replace(/^"|"$/g, "") });
    else if (m[4] !== undefined) {
      // REM after THEN: the rest of the line is the remark, $ and : included.
      // Only REM itself: REMAIN or REM$ after THEN is a variable.
      if (m[4] === "REM" && tokens.at(-1)?.value === "THEN") { tokens.push({ type: "word", value: "REM" }); break; }
      tokens.push({ type: "word", value: m[4] });
    }
    else tokens.push({ type: "op", value: m[5] === "?" ? "PRINT" : m[5], word: m[5] === "?" });
    tokens.at(-1).end = TOKEN.lastIndex;          // where it ends in the text (the & statement's GETBYT)
    // The bytes after & belong to its machine code, not to this parser.
    if (tokens.at(-1).type === "op" && tokens.at(-1).value === "&") break;
  }
  return tokens;
}

// --- Applesoft's keywords, found as its ROM found them ------------------------------
// Applesoft turned a typed line into tokens by trying its keyword table, in
// this order, at every place outside quotes, REM and DATA, skipping spaces: so
// FORI=1TO3 is FOR I=1 TO 3, and a name holding a keyword (SCORE: SC OR E)
// splits just as it did on the machine.


// The tokens and literal text as the ROM's cruncher separated them. Keeping
// the tokens apart also preserves the order of adjacent comparison tokens.
function crunchApplesoftParts(text) {
  const parts = [];
  let plain = "", i = 0;
  const flush = () => { if (plain) { parts.push({ text: plain }); plain = ""; } };
  const word = (w) => { flush(); parts.push({ token: w }); };
  // Does keyword k start at i, spaces skipped? The index after it, or -1.
  const match = (k, at) => {
    let j = at;
    for (const ch of k) {
      while (text[j] === " ") j++;
      if (text[j] !== ch) return -1;
      j++;
    }
    return j;
  };
  while (i < text.length) {
    const ch = text[i];
    if (ch === " ") { i++; continue; }
    if (ch === '"') {                                    // a string, as typed
      const end = text.indexOf('"', i + 1);
      const stop = end < 0 ? text.length : end + 1;
      plain += text.slice(i, stop); i = stop; continue;
    }
    if (ch === "?") { word("PRINT"); i++; continue; }
    let found = null, next = -1;
    for (const k of APPLESOFT_TOKENS) {
      const j = match(k, i);
      if (j < 0) continue;
      // AT, unless the very next character (no space skipped) makes it ATN or
      // "A TO". So IF A THEN is AT HEN, as on the machine.
      if (k === "AT" && (text[j] === "N" || text[j] === "O")) continue;
      found = k; next = j; break;
    }
    if (!found) { plain += ch; i++; continue; }
    i = next;
    if ("<=>".includes(found)) {
      word(found);
      let k;
      while ((k = ["<", "=", ">"].find((o) => match(o, i) >= 0))) { word(k); i = match(k, i); }
      continue;
    }
    word(found);
    if (found === "REM") { plain += text.slice(i); break; }
    if (found === "DATA") {                              // as typed, to a colon outside quotes
      let quoted = false;
      while (i < text.length && (quoted || text[i] !== ":")) { if (text[i] === '"') quoted = !quoted; plain += text[i++]; }
    }
  }
  flush();
  return parts;
}

function crunchApplesoftBytes(text) {
  const bytes = [];
  for (const part of crunchApplesoftParts(text)) {
    if (part.token !== undefined) bytes.push(0x80 + APPLESOFT_TOKENS.indexOf(part.token));
    else for (const ch of part.text) bytes.push(ch.charCodeAt(0) & 0x7f);
  }
  return bytes;
}

// The line again with each keyword spaced apart (text in quotes, after REM and
// in DATA kept as typed), for the tokenizer below.
export function crunchApplesoft(text) {
  const parts = crunchApplesoftParts(text);
  let out = "";
  const word = (w) => { out += (out === "" || out.endsWith(" ") ? "" : " ") + w + " "; };
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.text !== undefined) { out += part.text; continue; }
    if ("<=>".includes(part.token)) {
      let ops = "";
      while (i < parts.length && parts[i].token !== undefined && "<=>".includes(parts[i].token)) ops += parts[i++].token;
      i--;
      const set = new Set(ops);
      word(set.size === 1 && ops.length === 1 ? ops
        : set.has("<") && set.has(">") ? "<>" : set.has("<") ? "<=" : set.has(">") ? ">=" : ops);
    } else word(part.token);
  }
  return out.trim();
}

// LIST put one space on each side of every token, left literal text alone, and
// returned after column 33 with the continuation at column 5 ($D6F7-$D764).
// CH counts within the text window, so a narrow one (POKE 33,20) wraps first.
function listApplesoftLine(n, text, width = 40) {
  let out = `${n} `, column = out.length, indent = false;
  const emit = (ch, check = true) => {
    if (indent) { out += "     "; indent = false; }
    out += ch;
    column = (column + 1) % width;                     // CH, back to 0 past the window's edge
    if (check && column >= 33) { out += "\n"; column = 5; indent = true; }
  };
  for (const part of crunchApplesoftParts(text)) {
    if (part.text !== undefined) { for (const ch of part.text) emit(ch); continue; }
    emit(" ", false);
    for (const ch of part.token) emit(ch, false);
    emit(" ");
  }
  return out;
}

// Split a line into statements at colons outside quotes, but for the one that
// is part of HIMEM: and LOMEM:. REM swallows the rest, as a statement of its
// own or after THEN.
function splitStatements(text) {
  const parts = [];
  let current = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    if (ch === ":" && !quoted && !/\b(HIMEM|LOMEM)\s*$/.test(current)) { parts.push(current.trim()); current = ""; continue; }
    current += ch;
    // After THEN only the whole word REM counts: THEN REMAIN=7 sets a variable.
    const remark = /^\s*REM$/.test(current) ||
      (/\bTHEN\s*REM$/.test(current) && !/[A-Z0-9$]/.test(text[i + 1] ?? ""));
    if (!quoted && remark) { current += text.slice(i + 1); break; }
  }
  parts.push(current.trim());
  return parts.filter(Boolean);
}

// Numbers print as the ROM did: up to 9 significant digits, no leading zero.
export function formatNumber(n) {
  if (Number.isInteger(n) && Math.abs(n) < 1e9) return String(n);
  let s = Math.abs(n) >= 1e9 || Math.abs(n) < 0.01 ? n.toExponential(8) : n.toPrecision(9);
  // The exponent as FOUT wrote it: a sign and two digits (1E+09, 1E-04).
  s = s.replace(/\.?0+(?=E|e|$)/, "").replace(/e([+-])(\d+)/, (_, sign, d) => "E" + sign + d.padStart(2, "0"));
  return s.replace(/^(-?)0\./, "$1.");
}

// A seedable random generator, so RND(-n) can repeat a sequence.
function makeRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createBasic({
  initial = "", update = () => {}, clear = () => {}, reboot = null, bell = () => {},
  speaker = null, paddles = () => ({ paddle: [127, 127, 127, 127], buttons: [false, false, false] }),
  pace = false, fastDisk = false, log = () => {}, serial = () => {}, printer = () => {},
} = {}) {
  // --- Screen and display memory -----------------------------------------------
  // The screen is memory, as on the machine. Text page 1 is $400-$7FF (page 2
  // $800-$BFF): 24 rows of 40 bytes, interleaved, a byte a character with
  // $80-$FF normal, $40-$7F flashing and $00-$3F inverse. Lo-res graphics use
  // the same bytes, a block per nibble. Hi-res page 1 is $2000-$3FFF (page 2
  // $4000-$5FFF), 7 dots a byte with the high bit shifting them half a dot.
  // PRINT, PLOT and HPLOT write there and POKE can too; the page draws from it.
  const ram = new Uint8Array(65536);
  const ROWS = 24, HEIGHT = ROWS;
  const textRow = (row, page = 1) => (page === 1 ? 0x400 : 0x800) + (row % 8) * 0x80 + Math.floor(row / 8) * 0x28;
  const hiresRow = (y, page = 1) => (page === 1 ? 0x2000 : 0x4000) + (y % 8) * 0x400 + (Math.floor(y / 8) % 8) * 0x80 + Math.floor(y / 64) * 0x28;
  let cx = 0, cy = 0;            // the cursor: column and row (CH and CV, 36 and 37)
  let dialect = "fp";            // "fp" = Applesoft ("]"), "int" = Integer BASIC (">")
  let speed = 255;               // SPEED= 0..255 (255 = full speed)
  let volume = 254;              // DOS 3.3 disk volume number (1..254)
  let monC = false, monI = false, monO = false; // MON C,I,O echo flags
  let monitor = false;           // in the Monitor, after CALL -151: "*"
  const promptChar = () => (monitor ? "*" : dialect === "int" ? ">" : "]");
  // The text window (32-35): scrolling and HOME stay inside rows top to bottom - 1.
  const windowTop = () => Math.min(ram[34], ROWS - 1);
  const windowBottom = () => Math.max(windowTop() + 1, Math.min(ram[35] || ROWS, ROWS));
  // The window's left edge and width (WNDLFT $20, WNDWDTH $21): the cursor's
  // column (CH) counts from the left edge, as the Monitor's BASCALC added it.
  const windowLeft = () => ram[32];
  const windowWidth = () => ram[33] || WIDTH;

  // PLOT's colour is at $30, as the Monitor keeps it; HPLOT's colour byte, page
  // and last point are Applesoft's, at $E4, $E6 and $E0-$E2 (see below).
  let rot = 0, scale = 1;        // ROT= and SCALE= for DRAW and XDRAW
  // The display soft switches ($C050-$C057), which GR, HGR, HGR2, TEXT and POKE set.
  const display = { graphics: false, mixed: true, page2: false, hires: false };
  let gfxVersion = 0;            // goes up whenever what graphics show may have changed
  const setDisplay = (changes) => { Object.assign(display, changes); gfxVersion++; };
  // TEXT, GR and HGR / HGR2, shared by the statements and the ROM's entry points.
  function textMode() { ram[32] = 0; ram[33] = WIDTH; ram[34] = 0; ram[35] = ROWS; setDisplay({ graphics: false, page2: false }); cy = 23; cx = 0; }
  // GR clears the top 20 rows to black and keeps text to the bottom 4.
  function grMode() {
    for (let r = 0; r < 20; r++) ram.fill(0, textRow(r), textRow(r) + WIDTH);
    ram[32] = 0; ram[33] = WIDTH; ram[34] = 20; ram[35] = ROWS;     // SETGR's SETWND
    if (cy < 20) { cy = 23; cx = 0; }
    setDisplay({ graphics: true, mixed: true, page2: false, hires: false });
  }
  function hgrMode(page) {
    ram.fill(0, hiresRow(0, page), hiresRow(0, page) + 0x2000);
    // The text window and the cursor stay where they were, as HGR ($F3E2)
    // left them (Kimi measured it): text typed up top goes behind the
    // picture until VTAB 21 or so - unlike GR, whose SETGR moves the window.
    setDisplay({ graphics: true, mixed: page === 1, page2: page === 2, hires: true });
  }
  // Applesoft keeps HCOLOR='s byte at $E4, the HGR page at $E6 and the text
  // mode at $32 (INVFLG: $FF normal, $3F inverse, $7F flash); machine code reads them.
  const HCOLOR_BYTES = [0x00, 0x2a, 0x55, 0x7f, 0x80, 0xaa, 0xd5, 0xff];
  function setHcolor(c) { ram[0xe4] = HCOLOR_BYTES[c]; }
  function setHpage(page) { ram[0xe6] = page === 1 ? 0x20 : 0x40; }
  const hiresPage = () => (ram[0xe6] === 0x40 ? 2 : 1);
  const lastPoint = () => [ram[0xe0] | (ram[0xe1] << 8), ram[0xe2]];
  // Where HPOSN, HPLOT and HLIN leave the point: as well as its x and y at
  // $E0-$E2, its row's address at $26/$27, its byte across at $E5 and in Y,
  // and its dot's mask at $30. Code goes on from them: Math Man's MOVE after
  // an HLIN takes its Y.
  function setHiresPosition([x, y]) {
    const col = Math.floor(x / 7);
    setWord(0x26, hiresRow(y, hiresPage()));
    ram[0xe5] = cpu.y = col;
    ram[0x30] = 0x80 | (1 << (x % 7));
  }
  function hposn([x, y]) {
    setLastPoint([x, y]);
    if (x >= 280 || y >= 192) return;
    setHiresPosition([x, y]);
  }
  const hposnByte = () => ram[(word16(0x26) + ram[0xe5]) & 0xffff];
  function setLastPoint([x, y]) { ram[0xe0] = x & 0xff; ram[0xe1] = x >> 8; ram[0xe2] = y; }
  // NORMAL, INVERSE and FLASH ("0", "1", "2") set INVFLG ($32) and Applesoft's
  // flash bit ($F3); PRINT ORs a character with $F3 and ANDs it with $32, as
  // Applesoft did, so a POKE to either (or SETINV from code) changes PRINT too.
  function setVideo(bit) { ram[0x32] = { 0: 0xff, 1: 0x3f, 2: 0x7f }[bit]; ram[0xf3] = bit === "2" ? 0x40 : 0; }
  const ATTRS = { 0: { and: 0xff, or: 0 }, 1: { and: 0x3f, or: 0 }, 2: { and: 0x7f, or: 0x40 } };
  const printAttr = () => ({ and: ram[0x32], or: ram[0xf3] });   // what PRINT uses now
  const coutAttr = () => ({ and: ram[0x32], or: 0 });              // the Monitor's COUT: INVFLG only
  const inDisplayMemory = (a) => (a >= 0x400 && a < 0xc00) || (a >= 0x2000 && a < 0x6000);

  // Characters to screen codes and back. Lower case shows as upper case.
  // bit is "0", "1" or "2", or the { and, or } masks the ROM applied.
  function encode(ch, bit) {
    let c = ch.charCodeAt(0) & 0x7f;
    if (c >= 0x60) c -= 0x20;
    if (c < 0x20) return c | 0x80;    // control characters aren't masked
    const { and, or } = typeof bit === "object" ? bit : ATTRS[bit] ?? ATTRS[0];
    return ((c | 0x80) | or) & and;     // inverse and flash have 64 characters: @A-Z[\]^_ !"#...?
  }
  function decode(code) {
    const c = code & 0x3f;
    const ch = String.fromCharCode(c < 0x20 ? c + 0x40 : c);
    if (code >= 0x80) {
      const n = code & 0x7f;
      return [String.fromCharCode(n < 0x20 ? n + 0x40 : n), "0"];
    }
    return [ch, code < 0x40 ? "1" : "2"];
  }
  function putCode(row, col, code) { ram[textRow(row) + col] = code; if (display.graphics) gfxVersion++; }
  function clearRow(row, from = 0, to = WIDTH) {
    const a = textRow(row);
    ram.fill(0xa0, a + from, a + to);
    if (display.graphics) gfxVersion++;
  }
  // The Monitor's SCROLL: each row of the window from WNDTOP up a row, within
  // its left edge and width, and the last one cleared (WNDTOP itself if the
  // window has no rows).
  function scrollWindow() {
    const top = windowTop(), bottom = Math.min(ram[35] || ROWS, ROWS), left = windowLeft(), width = windowWidth();
    for (let r = top; r + 1 < bottom; r++) ram.copyWithin(textRow(r) + left, textRow(r + 1) + left, textRow(r + 1) + left + width);
    clearRow(Math.max(top, bottom - 1), left, left + width);
  }
  // LF: down a row; at or past WNDBTM the cursor stays on its row and the
  // window scrolls, as the Monitor's LF did. A window with no rows (WNDTOP =
  // WNDBTM, Mystery House's title) so keeps printing on one row.
  function lineDown() {
    if (++cy < Math.min(ram[35] || ROWS, ROWS)) return;
    cy--;
    scrollWindow();
  }
  // A booted disk's own code, run from its boot or by its DOS's greeting
  // BRUN, has plain RAM at CH and CV ($24, $25): Lode Runner keeps a JMP at
  // $23-$25, and Jungle Hunt's title tune counts its notes' length in $25.
  const diskOwnsRam = () => machine?.from === "boot" || machine?.disk === true;
  // The Monitor's CH and CV as its own code had them: the cursor, or a booted
  // disk's RAM there, the cursor following it.
  function setCh(v) {
    if (diskOwnsRam()) ram[0x24] = v;
    cx = Math.min(v, WIDTH - 1);
  }
  function monitorLF(v) {
    const bottom = Math.min(ram[35] || ROWS, ROWS);
    if (v >= bottom) { v = bottom - 1; scrollWindow(); }
    if (diskOwnsRam()) { ram[0x25] = v; cx = Math.min(ram[0x24], WIDTH - 1); }
    cy = v;
    // VTABZ, as the ROM's LF and CR ended: the row's base plus WNDLFT.
    const a = textRow(cy);
    ram[0x28] = ((a & 0xff) + ram[0x20]) & 0xff; ram[0x29] = a >> 8;
  }
  function lineFeed() {
    cx = 0;
    lineDown();
  }
  // Text wraps at 40 columns, as on the screen. A full row wraps only when the
  // next character comes, so a 40-character PRINT doesn't leave a blank row.
  // Control characters do what COUT did with them: return (CHR$(13)) starts a
  // new row, line feed (CHR$(10), passed here as LF) goes down a row in the
  // same column, backspace (CHR$(8)) goes back one, bell (CHR$(7)) beeps, and
  // the rest show nothing. "\n" is how this file ends a line.
  function write(text, bit = printAttr()) {
    if (bit === false || bit == null) bit = "0";
    for (const ch of String(text)) {
      if (printerOn) { toPrinter(ch); continue; }
      if (ch === "\n" || ch === "\r") { log("\n"); lineFeed(); continue; }
      if (ch === LF) { log("\n"); lineDown(); continue; }
      const c = ch.charCodeAt(0);
      if (c < 0x20 || c === 0x7f) {
        if (c === 7) bell();
        else if (c === 8 && cx > 0) cx--;
        continue;
      }
      log(ch);
      putChar(encode(ch, bit));
    }
  }
  const LF = "\u240a";           // a printed CHR$(10), told apart from the "\n" ending a line
  // One screen code at the cursor, wrapping at 40 columns. A row filled by
  // the last character wraps when the next comes; a cursor put past the
  // window (HTAB in a narrow one) writes there first and then wraps, as
  // COUT's STORADV did.
  let filledAt = -1;
  function putChar(code) {
    if (cx >= windowWidth() && filledAt === cy * 256 + cx) lineFeed();
    putCode(cy, windowLeft() + cx, code);
    cx++;
    if (cx > windowWidth()) lineFeed();
    filledAt = cx >= windowWidth() ? cy * 256 + cx : -1;
  }
  const newline = () => write("\n", "0");
  // Back to the left edge of a fresh row, as the prompt and error messages are.
  const freshLine = () => { if (cx > 0) { log("\n"); lineFeed(); } };
  // Back to the prompt: Applesoft's RESTART ($D43C) and Integer BASIC's WARM
  // ($E2B3) both began with a return (CRDO / CROUT) wherever the cursor was,
  // so a line that ended with one is followed by an empty line before ] or >.
  // Only the Monitor just starts a fresh line.
  const crdo = () => { if (!monitor) newline(); else freshLine(); };
  // HOME: clear the text window and go to its top.
  function clearScreen() {
    const left = windowLeft(), right = left + windowWidth();
    for (let r = windowTop(); r < windowBottom(); r++) clearRow(r, left, right);
    cy = windowTop(); cx = 0;
  }
  // VTAB n: row n of the 24.
  function moveToRow(n) { cy = n - 1; }
  // CALL -958: clear from the cursor to the end of the window.
  function clearToEnd() {
    const left = windowLeft(), right = left + windowWidth();
    clearRow(cy, left + cx, right);
    for (let r = cy + 1; r < windowBottom(); r++) clearRow(r, left, right);
  }
  // CALL -868: clear from the cursor to the end of the row.
  function clearToEol() { clearRow(cy, windowLeft() + cx, windowLeft() + windowWidth()); }
  // A text row as text and a mask of "0" normal, "1" inverse, "2" flash.
  function readRow(row, page) {
    let text = "", mask = "";
    const a = textRow(row, page);
    for (let k = 0; k < WIDTH; k++) { const [ch, bit] = decode(ram[a + k]); text += ch; mask += bit; }
    return { text, mask };
  }
  // Trailing normal spaces are no part of what a row says.
  const trimRow = ({ text, mask }) => {
    let n = text.length;
    while (n > 0 && text[n - 1] === " " && mask[n - 1] === "0") n--;
    return { text: text.slice(0, n), mask: mask.slice(0, n) };
  };

  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const CLASSES = { 1: "inverse", 2: "inverse flash" };
  function renderRowHtml(row, mask) {
    let out = "", i = 0;
    while (i < row.length) {
      const bit = mask[i] ?? "0";
      let j = i + 1;
      while (j < row.length && (mask[j] ?? "0") === bit) j++;
      const chunk = esc(row.slice(i, j));
      out += CLASSES[bit] ? `<span class="${CLASSES[bit]}">${chunk}</span>` : chunk;
      i = j;
    }
    return out;
  }
  // The page shows three parts: the rows above the cursor (text), the cursor
  // row with the prompt and the typing on it (prompt; null while a program
  // runs, when row is that row's text), and the rows below it (below).
  // Text page 2 shows instead when the switches say so.
  function screen() {
    const page = display.page2 && !display.graphics ? 2 : 1;
    const all = Array.from({ length: ROWS }, (_, r) => trimRow(readRow(r, page)));
    const html = (list) => list.map((r) => renderRowHtml(r.text, r.mask)).join("\n");
    const here = readRow(cy, page);
    const before = { text: here.text.slice(0, windowLeft() + cx), mask: here.mask.slice(0, windowLeft() + cx) };
    let last = ROWS;
    while (last > cy + 1 && !all[last - 1].text) last--;
    // With graphics above, only rows 20-23 are text; the rest is the picture.
    const first = display.graphics && display.mixed ? 20 : 0;
    const above = all.slice(first, Math.max(first, cy));
    const below = all.slice(Math.max(cy + 1, first), last);
    const tail = { ready: promptChar(), input: inputPrompt, get: "", terminal: "", ssc: SSC_PROMPT }[mode];
    return {
      text: above.map((r) => r.text).join("\n"),
      rows: above.length,          // text has this many rows, even when they're all blank
      html: html(above),
      prompt: mode === "running" ? null : before.text + tail,
      promptHtml: mode === "running" ? renderRowHtml(all[cy].text, all[cy].mask) : renderRowHtml(before.text, before.mask) + esc(tail),
      row: all[cy].text,
      below: below.map((r) => r.text).join("\n"),
      belowHtml: html(below),
      graphics: display.graphics ? graphics() : null,
    };
  }
  // What the graphics show, from display memory.
  let graphicsCache = null;
  function graphics() {
    const page = display.page2 ? 2 : 1;
    const key = `${gfxVersion} ${page} ${display.hires} ${display.mixed}`;
    if (graphicsCache?.key === key) return graphicsCache.value;
    let value;
    if (!display.hires) {
      const pixels = new Uint8Array(40 * 48);
      for (let by = 0; by < 48; by++) {
        const a = textRow(by >> 1, page);
        for (let bx = 0; bx < 40; bx++) pixels[by * 40 + bx] = by & 1 ? ram[a + bx] >> 4 : ram[a + bx] & 15;
      }
      value = { mode: "lores", mixed: display.mixed, pixels, version: gfxVersion };
    } else {
      const pixels = new Uint8Array(280 * 192), high = new Uint8Array(40 * 192);
      for (let y = 0; y < 192; y++) {
        const a = hiresRow(y, page);
        for (let b = 0; b < 40; b++) {
          const byte = ram[a + b];
          high[y * 40 + b] = byte >> 7;
          for (let k = 0; k < 7; k++) pixels[y * 280 + b * 7 + k] = (byte >> k) & 1;
        }
      }
      value = { mode: "hires", mixed: display.mixed, pixels, high, version: gfxVersion };
    }
    graphicsCache = { key, value };
    return value;
  }
  ram[33] = WIDTH; ram[35] = ROWS; ram[0x32] = 0xff; ram[0x33] = 0xdd; ram[0xe4] = 0x7f; ram[0xe6] = 0x20;
  seedRnd();
  clearScreen();
  if (initial) { write(initial, "0"); newline(); }

  // --- Program, variables and the pretend disk ------------------------------------
  const program = new Map();
  let variables = new Map();
  let random = makeRandom(Date.now());           // Integer BASIC's RND
  // Applesoft's cold start puts RND's first seed at $C9-$CC; $CD keeps what
  // the RAM held (0 here). Its first RND(0) is then .811635137, every time.
  function seedRnd() { packFloat(0xcfc75200 / 2 ** 32).slice(0, 4).forEach((b, k) => { ram[0xc9 + k] = b; }); }
  // KEYIN counted $4E/$4F up while it waited for a key, about 12,856 a second
  // on the IIe (79 cycles a turn, the cursor's blinking with it), so a program
  // could seed RND from how long its user took: RND(-PEEK(78)).
  let keyWaitFrom = performance.now();
  function keyArrived() {
    const at = performance.now(), v = (ram[0x4e] | (ram[0x4f] << 8)) + Math.floor((at - keyWaitFrom) * 12.856);
    ram[0x4e] = v & 255; ram[0x4f] = (v >> 8) & 255;
    keyWaitFrom = at;
  }
  const tokenCache = new Map();
  const tokensOf = (statement) => {
    let tokens = tokenCache.get(statement);
    if (!tokens) {
      tokens = tokenize(statement);
      if (tokenCache.size > 2000) tokenCache.clear();
      tokenCache.set(statement, tokens);
    }
    return tokens;
  };

  const sectorsOf = (text) => Math.ceil(text.length / 256) + 1;
  const pad3 = (n) => String(n).padStart(3, "0");

  function savedFiles() {
    let raw = {};
    try { raw = JSON.parse(globalThis.localStorage?.getItem(STORE) ?? "{}"); } catch {}
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      out[k] = typeof v === "string"
        ? { program: v, type: "A", locked: false }
        : { program: String(v?.program ?? ""), type: v?.type === "I" ? "I" : "A", locked: Boolean(v?.locked) };
    }
    return out;
  }
  function writeSavedFiles(files) {
    try { globalThis.localStorage?.setItem(STORE, JSON.stringify(files)); } catch { fail("DISK FULL"); }
  }
  function validFileName(name) {
    if (!name || !/^[A-Z][A-Z0-9 .]{0,29}$/.test(name)) fail("SYNTAX");
    return name;
  }
  function usedSectors(files = savedFiles()) {
    let total = 3; // DOS tracks
    for (const f of Object.values(DISK)) total += sectorsOf(f.program);
    for (const f of Object.values(files)) total += sectorsOf(f.program);
    return total;
  }
  // A real disk image put in the drive (insertDisk): it stands in for the
  // pretend disk until the page is reloaded, and is write-protected.
  let inserted = null;           // { volume, files } from readDisk
  const insertedFile = (name) => inserted.files.find((f) => f.name === name);
  const writeProtect = () => { if (inserted) fail("WRITE PROTECTED"); };
  // The BASIC's pointers into memory, and the program's bytes where the ROM kept
  // them, for programs that PEEK their own code (Journey finds machine code
  // after its lines from PP, and moves it to $300). DOS 3.3 sets HIMEM below
  // itself, at $9600. Integer BASIC: the program runs down from HIMEM, PP
  // ($CA) to HIMEM ($4C), LOMEM ($4A) at $800. Applesoft: from $801 (TXTTAB,
  // $67) to the end (VARTAB $69, PRGEND $AF), HIMEM at $73. The program run
  // is still the one in this interpreter; POKEs into these bytes don't change it.
  const DOS_HIMEM = 0x9600;
  const programWord = (a) => ram[a] | (ram[a + 1] << 8);
  const setProgramWord = (a, v) => { ram[a] = v & 255; ram[a + 1] = (v >> 8) & 255; };
  let variableLayout = null;

  function basicEndInRam(start) {
    let at = start;
    for (let k = 0; k < 4096 && at + 1 < ram.length; k++) {
      const next = programWord(at);
      if (!next) return at + 3;
      if (next <= at) break;
      at = next;
    }
    return programWord(0xaf);
  }

  function syncProgram(preserveTail = true, candidate = program) {
    if (dialect !== "fp") {
      if (candidate !== program) {
        program.clear();
        for (const [n, text] of candidate) program.set(n, text);
      }
      return;
    }
    const start = programWord(0x67) >= 0x801 ? programWord(0x67) : 0x801;
    const oldBasicEnd = basicEndInRam(start), oldEnd = programWord(0xaf);
    const tail = preserveTail && oldEnd > oldBasicEnd ? ram.slice(oldBasicEnd, oldEnd) : new Uint8Array(0);
    const bytes = [];
    for (const [n, text] of [...candidate].sort(([a], [b]) => a - b)) {
      const at = start + bytes.length, content = crunchApplesoftBytes(text);
      const next = at + 5 + content.length;
      bytes.push(next & 255, next >> 8, n & 255, n >> 8, ...content, 0);
    }
    bytes.push(0, 0);
    if (preserveTail) bytes.push(0);
    const basicEnd = start + bytes.length + (preserveTail ? 0 : 1);
    const end = basicEnd + tail.length;
    if (end > programWord(0x6f)) fail("OUT OF MEMORY");
    ram[start - 1] = 0;
    ram.set(bytes, start);
    ram.set(tail, basicEnd);
    if (candidate !== program) {
      program.clear();
      for (const [n, text] of candidate) program.set(n, text);
    }
    setProgramWord(0x67, start);
    for (const a of [0x69, 0x6b, 0x6d, 0xaf]) setProgramWord(a, end);
    setProgramWord(0x6f, programWord(0x73));
    variables = new Map();
    rebuildVariables();
    gfxVersion++;
  }

  const integerVariable = (name) => name.endsWith("%") || name.endsWith("%(");
  const scalarSize = () => 7;
  const elementSize = (name) => name.endsWith("$(") ? 3 : integerVariable(name) ? 2 : 5;
  const variableNameBytes = (name) => {
    const plain = name.replace(/[$%]$/, ""), second = plain.length > 1 ? plain.charCodeAt(1) & 0x7f : 0;
    const high = integerVariable(name) ? 0x80 : 0;
    return [(plain.charCodeAt(0) & 0x7f) | high, second | (name.endsWith("$") || integerVariable(name) ? 0x80 : 0)];
  };
  const variableNumberBytes = (name, value) => {
    if (integerVariable(name)) return [(value >> 8) & 255, value & 255];
    const f = facBytes(value) ?? [0, 0, 0, 0, 0, 0];
    return [f[0], (f[1] & 0x7f) | (f[5] ? 0x80 : 0), f[2], f[3], f[4]];
  };
  const writeDescriptor = (at, value, address, emptyAddress = 0) => {
    ram[at] = value.length;
    setProgramWord(at + 1, value.length ? address ?? programWord(0x6f) : emptyAddress);
  };

  function arrayCellAddress(name, index) {
    const array = variables.get(name);
    return variableLayout.arrays.get(name) + 5 + 2 * array.dims.length + index * elementSize(name);
  }

  function descriptorKey(name, index = "") { return `${name}\0${index}`; }
  function descriptorAddress(name, index) {
    const at = index === "" ? variableLayout?.scalars.get(name) : variableLayout?.arrays.has(name) && arrayCellAddress(name, index);
    return at === undefined || at === false ? undefined : programWord(at + (index === "" ? 3 : 1));
  }
  function programString(address) {
    return address !== undefined && address >= programWord(0x67) && address < programWord(0xaf);
  }
  function liveStringBytes() {
    let bytes = 0;
    for (const [name, value] of variables) {
      if (name.endsWith("$(")) value.cells.forEach((text, i) => {
        if (text.length && !programString(descriptorAddress(name, i))) bytes += text.length;
      });
      else if (typeof value === "string" && value.length && !programString(descriptorAddress(name))) bytes += value.length;
    }
    return bytes;
  }

  // GETSPA ($E452): gather only when there is enough room after gathering. If
  // even that cannot fit, leave the old descriptors and FRETOP untouched.
  let compacting = false;
  function allocateString(value) {
    let top = programWord(0x6f) - value.length;
    if (top < programWord(0x6d) && !compacting) {
      if (programWord(0x73) - liveStringBytes() - value.length < programWord(0x6d)) fail("OUT OF MEMORY");
      compacting = true;
      try { compactStrings(); } finally { compacting = false; }
      top = programWord(0x6f) - value.length;
    }
    if (top < programWord(0x6d)) fail("OUT OF MEMORY");
    for (let i = 0; i < value.length; i++) ram[top + i] = value.charCodeAt(i) & 0x7f;
    setProgramWord(0x6f, top);
    return top;
  }

  function compactStrings() {
    setProgramWord(0x6f, programWord(0x73));
    for (const [name, value] of variables) {
      if (name.endsWith("(")) {
        if (!name.endsWith("$(")) continue;
        value.cells.forEach((text, i) => {
          const at = arrayCellAddress(name, i), old = descriptorAddress(name, i);
          if (programString(old)) return;
          if (text.length) allocateString(text);
          writeDescriptor(at, text);
        });
      } else if (typeof value === "string") {
        const at = variableLayout.scalars.get(name) + 2, old = descriptorAddress(name);
        if (programString(old)) continue;
        if (value.length) allocateString(value);
        writeDescriptor(at, value, undefined, programWord(0x73));
      }
    }
  }

  function variableBytesNeeded() {
    let bytes = 0;
    for (const [name, value] of variables) {
      if (name.endsWith("(")) bytes += 5 + 2 * value.dims.length + value.cells.length * elementSize(name);
      else if (name.startsWith("FN ")) bytes += 7;
      else if (!name.endsWith("$dim")) bytes += scalarSize(name);
    }
    return bytes;
  }

  function writeFunction(name, fn) {
    const at = variableLayout.functions.get(name), param = variableLayout.scalars.get(fn.param);
    const plain = fn.param;
    ram.set([name.charCodeAt(3) | 0x80, name.length > 4 ? name.charCodeAt(4) & 0x7f : 0], at);
    setProgramWord(at + 2, fn.address);
    setProgramWord(at + 4, param + 2);
    ram[at + 6] = plain.charCodeAt(0) & 0x7f;
  }

  function rebuildVariables() {
    if (dialect !== "fp") return;
    const literals = new Map();
    if (variableLayout) for (const [name, value] of variables) {
      if (name.endsWith("$(")) value.cells.forEach((text, i) => {
        const address = descriptorAddress(name, i);
        if (programString(address)) literals.set(descriptorKey(name, i), address);
      });
      else if (typeof value === "string") {
        const address = descriptorAddress(name);
        if (programString(address)) literals.set(descriptorKey(name), address);
      }
    }
    const basicEnd = basicEndInRam(programWord(0x67));
    const vartab = Math.max(programWord(0x69), basicEnd), end = vartab + variableBytesNeeded();
    if (end > programWord(0x6f) && end > programWord(0x73) - liveStringBytes()) fail("OUT OF MEMORY");
    if (programWord(0x69) < basicEnd) {
      setProgramWord(0x69, vartab);
      setProgramWord(0xaf, vartab);
    }
    const layout = { variables, vartab, scalars: new Map(), arrays: new Map(), functions: new Map() };
    let at = vartab;
    for (const [name, value] of variables) {
      if (name.endsWith("(") || name.endsWith("$dim")) continue;
      if (name.startsWith("FN ")) { layout.functions.set(name, at); at += 7; continue; }
      layout.scalars.set(name, at);
      ram.set(variableNameBytes(name), at);
      if (typeof value === "string") {
        writeDescriptor(at + 2, value, literals.get(descriptorKey(name)), programWord(0x73));
        setProgramWord(at + 5, 0);
      } else ram.set(variableNumberBytes(name, value), at + 2);
      at += scalarSize(name);
    }
    setProgramWord(0x6b, at);
    layout.arytab = at;
    for (const [name, array] of variables) {
      if (!name.endsWith("(")) continue;
      const start = at, stringArray = name.endsWith("$(");
      layout.arrays.set(name, start);
      ram.set(variableNameBytes(name.slice(0, -1)), at);
      ram[start + 4] = array.dims.length;
      at += 5;
      for (let d = array.dims.length - 1; d >= 0; d--) {
        const size = array.dims[d]; ram[at] = size >> 8; ram[at + 1] = size & 255; at += 2;
      }
      array.cells.forEach((value, i) => {
        if (stringArray) writeDescriptor(at, value, literals.get(descriptorKey(name, i)));
        else ram.set(variableNumberBytes(name, value), at);
        at += elementSize(name);
      });
      setProgramWord(start + 2, at - start);
    }
    setProgramWord(0x6d, at);
    layout.strend = at;
    variableLayout = layout;
    for (const [name, fn] of variables) if (name.startsWith("FN ")) writeFunction(name, fn);
    compactStrings();
  }

  function ensureVariableLayout() {
    if (dialect !== "fp") return;
    if (!variableLayout || variableLayout.variables !== variables || variableLayout.vartab !== programWord(0x69) ||
        variableLayout.arytab !== programWord(0x6b) || variableLayout.strend !== programWord(0x6d)) rebuildVariables();
    else {
      variableLayout.vartab = programWord(0x69);
      variableLayout.arytab = programWord(0x6b);
      variableLayout.strend = programWord(0x6d);
    }
  }

  function ensureInsertRoom(size, stringLength = 0) {
    const end = programWord(0x6d) + size;
    if (end + stringLength <= programWord(0x6f)) return;
    if (end + stringLength > programWord(0x73) - liveStringBytes()) fail("OUT OF MEMORY");
    compactStrings();
  }

  function writeScalar(name, value, literalAddress) {
    const at = variableLayout.scalars.get(name);
    ram.set(variableNameBytes(name), at);
    if (typeof value === "string") {
      const address = literalAddress !== undefined ? literalAddress : value.length ? allocateString(value) : undefined;
      writeDescriptor(at + 2, value, address, programWord(0x73));
      setProgramWord(at + 5, 0);
    } else ram.set(variableNumberBytes(name, value), at + 2);
  }

  function insertScalar(name, value, literalAddress) {
    const size = scalarSize(name), heapLength = typeof value === "string" && literalAddress === undefined ? value.length : 0;
    ensureInsertRoom(size, heapLength);
    const address = literalAddress !== undefined ? literalAddress : heapLength ? allocateString(value) : undefined;
    const at = programWord(0x6b), end = programWord(0x6d);
    ram.copyWithin(at + size, at, end);
    for (const [array, arrayAddress] of variableLayout.arrays) variableLayout.arrays.set(array, arrayAddress + size);
    setProgramWord(0x6b, at + size);
    setProgramWord(0x6d, end + size);
    variableLayout.scalars.set(name, at);
    variableLayout.arytab = at + size;
    variableLayout.strend = end + size;
    variables.set(name, value);
    writeScalar(name, value, address);
  }

  function insertFunction(name, fn) {
    if (variables.has(name)) { variables.set(name, fn); writeFunction(name, fn); return; }
    const makeParam = !variables.has(fn.param), size = makeParam ? 14 : 7;
    ensureInsertRoom(size);
    const at = programWord(0x6b), end = programWord(0x6d);
    ram.copyWithin(at + size, at, end);
    for (const [array, arrayAddress] of variableLayout.arrays) variableLayout.arrays.set(array, arrayAddress + size);
    setProgramWord(0x6b, at + size);
    setProgramWord(0x6d, end + size);
    variableLayout.functions.set(name, at);
    if (makeParam) variableLayout.scalars.set(fn.param, at + 7);
    variableLayout.arytab = at + size;
    variableLayout.strend = end + size;
    variables.set(name, fn);
    if (makeParam) { variables.set(fn.param, 0); writeScalar(fn.param, 0); }
    writeFunction(name, fn);
  }

  function placeProgram(kind, image = new Uint8Array(0)) {
    const put16 = (a, v) => { ram[a] = v & 255; ram[a + 1] = (v >> 8) & 255; };
    if (kind === "int") {
      const pp = DOS_HIMEM - image.length;
      ram.set(image, pp);
      put16(0x4a, 0x800); put16(0xcc, 0x800); put16(0x4c, DOS_HIMEM); put16(0xca, pp);
    } else {
      const bytes = image.length ? image : new Uint8Array(2);  // an empty program: its 0 0 link
      const cur = ram[0x67] | (ram[0x68] << 8);
      const start = cur >= 0x801 && cur + bytes.length < DOS_HIMEM ? cur : 0x801;
      ram[start - 1] = 0;
      ram.set(bytes, start);
      const end = start + bytes.length;
      // A file saved from elsewhere (Ten Little Robots' MENU, from $6001)
      // has that place's links in it: each is moved by as much as the first
      // one is off, along the links themselves. A program whose first link
      // is right is left as it is (Robotwar's HELLO, one line of BASIC with
      // its machine code after it).
      let first = start + 4;
      while (first < end && ram[first] !== 0) first++;
      const link = (a) => ram[a] | (ram[a + 1] << 8);
      const delta = link(start) - (first + 1);
      for (let at = start, k = 0; delta && k < 4096 && at + 1 < end && ram[at + 1] !== 0; k++) {
        const next = (link(at) - delta) & 0xffff;
        put16(at, next);
        if (next <= at) break;
        at = next;
      }
      put16(0x67, start);
      for (const a of [0x69, 0x6b, 0x6d, 0xaf]) put16(a, end);
      put16(0x73, DOS_HIMEM); put16(0x6f, DOS_HIMEM);
    }
    gfxVersion++;
  }
  function loadInserted(name) {
    const file = insertedFile(name) ?? fail("FILE NOT FOUND");
    if (file.type !== "A" && file.type !== "I") fail("FILE TYPE MISMATCH");
    const lines = file.type === "I" ? detokenizeInteger(file.data()) : detokenizeApplesoft(file.data());
    dialect = file.type === "I" ? "int" : "fp";
    variables = new Map();
    program.clear();
    for (const [n, text] of lines) program.set(n, text);
    const data = file.data(), length = data[0] | (data[1] << 8);
    placeProgram(dialect, data.subarray(2, 2 + length));
  }
  // --- DOS text files: OPEN, READ, CLOSE -------------------------------------------
  // OPEN NAME[,L] opens a T file of the disk in the drive (,L: random access,
  // records of L bytes); READ NAME[,R][,B] makes INPUT and GET take from it
  // until the next DOS command, with no prompt shown. A line ends in a return,
  // a sequential file at its first zero, and reading past the end closes the
  // file and is END OF DATA. As in DOS 3.3's COMRDWR, READ, WRITE and POSITION
  // open a file that isn't open yet; only OPEN may make a new one (bit 0 of
  // its CMDATTRB), so for the others a missing file is FILE NOT FOUND. The
  // drive is write-protected: a new file, WRITE and APPEND can't be.
  let openFiles = new Map();     // name -> { data, at, record }
  let reading = null;            // the open file INPUT and GET read from
  const dosOptions = (parts) => {
    const out = {};
    for (const part of parts) {
      const m = /^\s*([LRBSDV])\s*(\$[0-9A-F]{1,4}|\d{1,5})\s*$/.exec(part);    // DOS took $hex as well
      if (!m) fail("SYNTAX ERROR");
      out[m[1]] = m[2][0] === "$" ? parseInt(m[2].slice(1), 16) : Number(m[2]);
    }
    return out;
  };
  function openText(arg, create = true) {
    const [rawName, ...rest] = arg.split(",");
    const name = rawName.trim(), options = dosOptions(rest);
    if (!name) fail("SYNTAX ERROR");
    const file = inserted ? insertedFile(name) : null;
    if (!file) {
      if (!inserted && (DISK[name] || savedFiles()[name])) fail("FILE TYPE MISMATCH");
      fail(inserted && create ? "WRITE PROTECTED" : "FILE NOT FOUND");
    }
    if (file.type !== "T") fail("FILE TYPE MISMATCH");
    const open = { name, data: file.data(), at: 0, record: options.L ?? 0 };
    openFiles.set(name, open);
    return open;
  }
  const openedFile = (arg) => openFiles.get(arg.split(",")[0].trim()) ?? openText(arg.split(",")[0], false);
  function readText(arg) {
    const [, ...rest] = arg.split(",");
    const options = dosOptions(rest);
    const file = openedFile(arg);
    if (file.record) file.at = (options.R ?? 0) * file.record + (options.B ?? 0);
    else if (options.B !== undefined) file.at = options.B;
    reading = file;
  }
  function closeText(arg) {
    const name = arg.split(",")[0].trim();
    if (name) openFiles.delete(name); else openFiles.clear();
    reading = null;
  }
  // The next character of the file being read, its high bit off; null at the end.
  function fileChar() {
    const f = reading;
    if (f.at >= f.data.length || (!f.record && f.data[f.at] === 0)) return null;
    return String.fromCharCode(f.data[f.at++] & 0x7f);
  }
  // Out of data: DOS closes the file first (READTEXT's CLOSEONE), then errs.
  function endOfData() {
    openFiles.delete(reading.name);
    reading = null;
    fail("END OF DATA");
  }
  function fileLine() {
    let line = "", ch = fileChar();
    if (ch === null) endOfData();
    for (; ch !== null && ch !== "\r"; ch = fileChar()) line += ch;
    return line;
  }
  // INPUT from the file: Applesoft's rules (commas between answers, ?REENTER,
  // ?EXTRA IGNORED), lines read as answers are needed; Integer BASIC gives a
  // string the whole line.
  function inputFromFile(targets) {
    const got = [];
    while (got.length < targets.length) {
      const line = fileLine();
      if (monI) write("?" + line + "\n", false);
      if (dialect === "int" && targets[got.length].name.endsWith("$")) { got.push(line); continue; }
      const { items, extra } = splitAnswer(line);
      let used = 0, bad = false;
      while (got.length < targets.length && used < items.length) {
        const text = items[used++];
        if (targets[got.length].name.endsWith("$")) got.push(text);
        else if (NUMBER.test(text)) got.push(Number(text));
        else if (onErrActive()) fail("REENTER");   // with ONERR, error 254 (RESPERR)
        else { write("?REENTER\n", false); got.length = 0; bad = true; break; }
      }
      if (!bad && got.length === targets.length && dialect !== "int" && (used < items.length || extra)) write("?EXTRA IGNORED\n", false);
    }
    targets.forEach((into, k) => into.set(got[k]));
  }

  // BLOAD NAME[,A$2000][,L$100]: a B file's bytes into memory, at the address
  // its first two bytes give (or A), as many as the next two say (or L).
  // Returns the address. The built-in disk holds no B files.
  function bload(arg) {
    const [rawName, ...options] = arg.split(",");
    const name = rawName.trim();
    if (!name) fail("SYNTAX");
    const given = {};
    for (const option of options) {
      const m = /^\s*([ALSDV])\s*(\$[0-9A-F]{1,4}|\d{1,5})\s*$/.exec(option);
      if (!m) fail("SYNTAX");
      const v = m[2][0] === "$" ? parseInt(m[2].slice(1), 16) : Number(m[2]);
      if (v > 65535) fail("SYNTAX");
      given[m[1]] = v;
    }
    if (!inserted) fail(DISK[name] || savedFiles()[name] ? "FILE TYPE MISMATCH" : "FILE NOT FOUND");
    const file = insertedFile(name) ?? fail("FILE NOT FOUND");
    if (file.type !== "B") fail("FILE TYPE MISMATCH");
    const data = file.data();
    const at = given.A ?? (data[0] | (data[1] << 8));
    const length = Math.min(given.L ?? (data[2] | (data[3] << 8)), Math.max(0, data.length - 4), 0x10000 - at);
    for (let k = 0; k < length; k++) {
      const a = at + k, v = data[4 + k];
      // $D000 up goes where the language card's switches send a write, as
      // DOS's own copy loop did (Xevious BLOADs XEV/S at $D000); I/O stops it.
      if (a >= 0xd000) writeMemory(a, v);
      else if (a >= 0xc000) break;
      else if (a === 36 || a === 37) writeMemory(a, v); else ram[a] = v;
    }
    gfxVersion++;
    // DOS 3.3 kept the last BLOAD's length at $AA60 and address at $AA72
    // (DOS 3.2.1 has executable code at $AA5E-$AA75, so don't overwrite it).
    if (!(ram[0x9e22] === 0x4c && word16(0x9e23) === 0xa476)) {
      ram[0xaa60] = length & 255; ram[0xaa61] = length >> 8;
      ram[0xaa72] = at & 255; ram[0xaa73] = at >> 8;
    }
    return at;
  }
  // BSAVE NAME,A$2000,L$100 to the disk in the drive: over a B file already
  // there, for as long as the disk is in (the image itself isn't changed, so
  // it's as it was when inserted again); a new file can't be made on it.
  // Robotwar keeps its robots' names this way.
  function bsave(arg) {
    const [rawName, ...options] = arg.split(",");
    const name = rawName.trim(), given = {};
    for (const option of options) {
      const m = /^\s*([ALSDV])\s*(\$[0-9A-F]{1,4}|\d{1,5})\s*$/.exec(option);
      if (!name || !m) fail("SYNTAX");
      given[m[1]] = m[2][0] === "$" ? parseInt(m[2].slice(1), 16) : Number(m[2]);
    }
    if (given.A === undefined || given.L === undefined || given.A + given.L > 0x10000) fail("SYNTAX");
    const file = insertedFile(name);
    if (file?.type !== "B") writeProtect();
    if (file.locked) fail("FILE LOCKED");
    const bytes = new Uint8Array(4 + given.L);
    bytes.set([given.A & 255, given.A >> 8, given.L & 255, given.L >> 8]);
    for (let k = 0; k < given.L; k++) bytes[4 + k] = readMemory(given.A + k);
    file.data = () => bytes;
  }
  function loadFile(rawName) {
    // DOS's ,S6 ,D1 ,V254 after a name choose the slot, drive and volume: one drive here.
    const name = rawName.replace(/(\s*,\s*[SDV]\d+)+\s*$/, "").trim();
    if (inserted) return loadInserted(name);
    const entry = DISK[name]
      ? { program: DISK[name].program, type: DISK[name].type ?? "A" }
      : savedFiles()[name];
    if (!entry) fail("FILE NOT FOUND");
    dialect = entry.type === "I" ? "int" : "fp";
    placeProgram(dialect);
    variables = new Map();
    program.clear();
    for (const row of entry.program.trim().split("\n")) {
      const m = /^(\d+)\s*(.*)$/.exec(row.trim());
      if (m) program.set(Number(m[1]), m[2]);
    }
  }
  function saveFile(rawName) {
    writeProtect();
    const name = validFileName(rawName.trim());
    if (DISK[name]) fail("FILE LOCKED");
    const files = savedFiles();
    if (files[name]?.locked) fail("FILE LOCKED");
    const text = [...program].sort(([a], [b]) => a - b).map(([n, s]) => `${n} ${s}`).join("\n");
    const nextFiles = { ...files, [name]: { program: text, type: dialect === "int" ? "I" : "A", locked: false } };
    if (usedSectors(nextFiles) > 560) fail("DISK FULL");
    writeSavedFiles(nextFiles);
  }
  function deleteFile(rawName) {
    writeProtect();
    const name = rawName.trim();
    if (!name) fail("SYNTAX");
    if (DISK[name]) fail("FILE LOCKED");
    const files = savedFiles();
    if (!files[name]) fail("FILE NOT FOUND");
    if (files[name].locked) fail("FILE LOCKED");
    delete files[name];
    writeSavedFiles(files);
  }
  function lockFile(rawName, locked) {
    writeProtect();
    const name = rawName.trim();
    if (!name) fail("SYNTAX");
    if (DISK[name]) { if (!locked) fail("WRITE PROTECTED"); return; }
    const files = savedFiles();
    if (!files[name]) fail("FILE NOT FOUND");
    files[name].locked = locked;
    writeSavedFiles(files);
  }
  function renameFile(arg) {
    writeProtect();
    const parts = arg.split(",");
    if (parts.length !== 2) fail("SYNTAX");
    const oldName = parts[0].trim(), newName = validFileName(parts[1].trim());
    if (!oldName) fail("SYNTAX");
    if (DISK[oldName]) fail("FILE LOCKED");
    if (DISK[newName]) fail("FILE LOCKED");
    const files = savedFiles();
    if (!files[oldName]) fail("FILE NOT FOUND");
    if (files[oldName].locked || files[newName]?.locked) fail("FILE LOCKED");
    // DOS 3.3 didn't check and left two files of one name; here that would
    // lose the other file, so a name in use is refused like a locked one.
    if (oldName !== newName && files[newName]) fail("FILE LOCKED");
    if (oldName !== newName) {
      files[newName] = files[oldName];
      delete files[oldName];
      writeSavedFiles(files);
    }
  }
  function verifyFile(rawName) {
    const name = rawName.trim();
    if (!name) fail("SYNTAX");
    if (inserted ? !insertedFile(name) : !DISK[name] && !savedFiles()[name]) fail("FILE NOT FOUND");
  }
  function initDisk(arg) {
    writeProtect();
    const m = /^([A-Z][A-Z0-9 .]{0,29}?)(?:\s*,\s*V(\d{1,3}))?$/.exec(arg.trim());
    if (!m) fail("SYNTAX");
    if (m[2] !== undefined) {
      const v = Number(m[2]);
      if (v < 1 || v > 254) fail("SYNTAX");
      volume = v;
    }
    writeSavedFiles({});                  // INIT formats the disk: every saved file goes
    if (!DISK[m[1]] && program.size > 0) saveFile(m[1]);
  }
  function catalog(fromProgram = false) {
    newline();
    if (inserted) {
      write(`DISK VOLUME ${pad3(inserted.volume)}\n\n`);
      for (const f of inserted.files) write(`${f.locked ? "*" : " "}${f.type} ${pad3(f.sectors % 1000)} ${f.name}\n`);
      if (!fromProgram) newline();
      return;
    }
    write(`DISK VOLUME ${pad3(volume)}\n\n`);
    for (const [name, file] of Object.entries(DISK)) {
      write(`*${file.type ?? "A"} ${pad3(sectorsOf(file.program))} ${name}\n`);
    }
    for (const [name, file] of Object.entries(savedFiles())) {
      write(`${file.locked ? "*" : " "}${file.type} ${pad3(sectorsOf(file.program))} ${name}\n`);
    }
    newline();
    for (const [name, file] of Object.entries(DISK)) if (file.about) write(`${name.padEnd(9)}${file.about}\n`);
  }

  // --- Run state ------------------------------------------------------------------
  let mode = "ready";
  let code = [];                 // [{ n, statements }]
  let pc = { li: 0, si: 0 };
  let current = null;            // line number being run, for error messages
  let loops = [], calls = [];
  let inputPrompt = "", inputTargets = [];
  let getTarget = null;          // GET's variable while waiting for a key
  let pendingOut = [];           // [{ ch, inv }] when SPEED < 255
  let timer = null;
  let paceAnchor = null;         // with pace: performance.now() when vtime was 0
  // Frame-driven (the page's display loop calls frame() each frame, set by
  // frameDriven): a paced program runs a frame's worth of the machine's time
  // just before each frame is drawn, so every frame shows one step and the
  // steps are even. A timer's slices beat against the display's frames: now
  // and then a frame got none (the picture held) and the next got two (it
  // jumped). Timers still run fast disk, SPEED= and, if frames stop coming
  // (a hidden tab, the GPU lost), the machine meanwhile.
  let frameDriven = false, lastFrameAt = -Infinity, burst = false, speakerResync = false, watchdog = null;
  const framesComing = () => frameDriven && !burst && performance.now() - lastFrameAt < 250;
  const fastNow = () => pace && fastDisk && machine !== null && drive.motorOn;

  const isDosError = (message) => /^(FILE |DISK |WRITE |I\/O |SYNTAX ERROR$|END OF DATA$|NOT DIRECT COMMAND$)/.test(message);

  // --- ONERR GOTO and RESUME (Applesoft) -----------------------------------------
  // ONERR GOTO n sets ERRFLG ($D8) and skips the rest of its line. An error
  // then goes to HANDLERR ($F2E9) instead of being printed: its code to
  // ERRNUM ($DE, PEEK(222)), the line to ERRLIN ($DA/$DB), and on to line n,
  // ERRFLG left set. RESUME runs the failed statement again, with the stack
  // as it was. A typed line clears ERRFLG (RESTART's LSR), so does POKE
  // 216,0. The codes are offsets into the ROM's message table; 254 is a bad
  // INPUT answer (RESPERR) and 255 Ctrl-C (ISCNTC). A DOS error comes with
  // DOS's own number (its ERRHNDLR, which resets READ first).
  const ERROR_CODES = {
    "NEXT WITHOUT FOR": 0, SYNTAX: 16, "RETURN WITHOUT GOSUB": 22, "OUT OF DATA": 42, "ILLEGAL QUANTITY": 53,
    OVERFLOW: 69, "OUT OF MEMORY": 77, "UNDEF'D STATEMENT": 90, "BAD SUBSCRIPT": 107, "REDIM'D ARRAY": 120,
    "DIVISION BY ZERO": 133, "ILLEGAL DIRECT": 149, "TYPE MISMATCH": 163, "STRING TOO LONG": 176,
    "FORMULA TOO COMPLEX": 191, "CAN'T CONTINUE": 210, "UNDEF'D FUNCTION": 224, REENTER: 254,
    "LANGUAGE NOT AVAILABLE": 1, "RANGE ERROR": 2, "WRITE PROTECTED": 4, "END OF DATA": 5, "FILE NOT FOUND": 6,
    "VOLUME MISMATCH": 7, "I/O ERROR": 8, "DISK FULL": 9, "FILE LOCKED": 10, "SYNTAX ERROR": 11,
    "NO BUFFERS AVAILABLE": 12, "FILE TYPE MISMATCH": 13, "PROGRAM TOO LARGE": 14, "NOT DIRECT COMMAND": 15,
  };
  let onErrLine = 0;
  let resumeAt = null;        // the statement that failed, and the stack then
  let statementAt = null;     // the statement being run
  const onErrActive = () => dialect !== "int" && (ram[0xd8] & 0x80) !== 0;
  // True if ONERR took the error; the program goes on at its line.
  function trapError(code) {
    if (!onErrActive() || code === undefined || machine) return false;
    ram[0xde] = code;
    const line = current ?? 0xffff;
    ram[0xda] = line & 255; ram[0xdb] = line >> 8;
    resumeAt = { ...statementAt, line: current, loops: loops.slice(), calls: calls.slice() };
    reading = null;
    pendingOut = [];
    mode = "running";
    try {
      jump(onErrLine);
    } catch (e) {
      if (!(e instanceof BasicError)) throw e;
      stop(errorLine(e.message, current));     // the ROM would go round for ever
      return true;
    }
    schedule();
    return true;
  }
  const trapMessage = (message) => trapError(ERROR_CODES[message]);
  function formatError(message, lineNo = null) {
    if (isDosError(message)) return `\n${message}`;
    // Integer BASIC: "*** SYNTAX ERR", and in a program "STOPPED AT 10" on
    // the next row, as its ROM printed them.
    return dialect === "int"
      ? `*** ${message} ERR${lineNo == null ? "" : "\nSTOPPED AT " + lineNo}`
      : `?${message} ERROR${lineNo == null ? "" : " IN " + lineNo}`;
  }

  // An error message as it is printed, ringing the bell as both BASICs did:
  // Applesoft's " ERROR" string ends in a bell (Ctrl-G), and Integer BASIC
  // calls BELL after "*** ... ERR". DOS's own messages are left quiet.
  function errorLine(message, lineNo = null) {
    if (!isDosError(message)) bell();
    return formatError(message, lineNo);
  }
  // Ctrl-C: Applesoft's "BREAK IN 10" ends in a bell; Integer BASIC goes
  // straight to "STOPPED AT 10", without one.
  const breakBell = () => { if (dialect !== "int") bell(); };
  const breakLine = () => (dialect === "int"
    ? (current == null ? "" : `STOPPED AT ${current}`)
    : (current == null ? "BREAK" : `BREAK IN ${current}`));
  function compile() {
    return [...program].sort(([a], [b]) => a - b).map(([n, text]) => ({ n, statements: splitStatements(crunch(text)) }));
  }
  function jump(target) {
    if (code !== programCode) code = programCode;
    const li = code.findIndex((line) => line.n === target);
    if (li < 0) fail(dialect === "int" ? "BAD BRANCH" : "UNDEF'D STATEMENT");
    pc = { li, si: 0 };
  }
  let programCode = [];
  // Integer BASIC's TRACE (#line before each line), DSP's variables (#line
  // NAME=value at each change) and where CON goes on from after Ctrl-C.
  let tracing = false, dspVars = new Set(), contState = null;
  function start(fromLine) {
    openFiles = new Map(); reading = null;     // RUN closes DOS's files
    restartCrdo = true;                        // a program ends through RESTART
    programCode = compile();
    code = programCode;
    variables = new Map();
    rebuildVariables();
    dspVars.clear();                           // RUN clears the variables, DSP's marks with them
    contState = null;
    loops = []; calls = [];
    dataItems = null; dataNext = 0;
    pendingOut = [];
    pc = { li: 0, si: 0 };
    if (fromLine !== undefined) jump(fromLine);
    mode = "running";
    schedule();
  }
  // Back to the prompt, which always starts a fresh line. INVERSE, FLASH and
  // SPEED= stay as they were, as they did on the machine, until NORMAL, a
  // reset or a cold start.
  // DOS 3.3's commands went back to the prompt without RESTART's CRDO
  // (AppleWin: "]SAVE TT" then "]LOAD TT" on the next row); its errors went
  // through RESTART: "\nFILE NOT FOUND\n\n]".
  let restartCrdo = true;
  let stops = 0;                 // how many times stop() has run, so submit doesn't CRDO twice
  function stop(message, toPrompt = true) {
    mode = "ready";
    stops++;
    const crdoHere = toPrompt && restartCrdo;
    restartCrdo = true;
    execSoon();
    reading = null;
    dosPending = null;
    machine = null; machineWait = null;
    pendingOut = [];
    clearTimeout(timer); timer = null;
    clearTimeout(watchdog); watchdog = null;
    // DOS's messages ("\nFILE NOT FOUND") print their own return first.
    const dosMessage = message?.startsWith("\n");
    if (toPrompt && !dosMessage && crdoHere && !(dialect === "int" && message)) crdo(); else freshLine();
    if (message) write(message + "\n", "0");
    if (toPrompt && dosMessage && crdoHere) crdo();
  }
  function schedule(delay = 0) {
    clearTimeout(timer);
    timer = null;
    clearTimeout(watchdog);
    if (pace && framesComing() && !pendingOut.length && !fastNow()) {
      // The next frame runs it; should frames stop (a hidden tab, the GPU
      // lost), the timers take over, as before there were frames.
      watchdog = setTimeout(() => { if (mode === "running" && timer === null && !framesComing()) slice(); }, 300);
      return;
    }
    timer = setTimeout(() => { timer = null; slice(); }, delay);
  }
  // One frame: run the machine up to the frame's time (requestAnimationFrame's,
  // when it began), before it is drawn. The frame's time, not the moment this
  // runs: that comes anywhere from 0 to 20 ms into a busy frame, and the steps
  // would follow it. False when there was nothing to run (or a timer has it:
  // fast disk, SPEED=).
  let frameTime = null;
  function frame(time = performance.now()) {
    lastFrameAt = performance.now();
    if (!frameDriven || !pace || mode !== "running" || timer !== null) return false;
    if (pendingOut.length || fastNow()) { schedule(); return false; }
    frameTime = time;
    try { slice(); } finally { frameTime = null; }
    return true;
  }

  function slice() {
    if (mode === "running" && pendingOut.length) {
      const next = pendingOut.shift();
      if (next.fn) next.fn(); else write(next.ch, next.bit);
      update();
      if (pendingOut.length) {
        schedule(Math.max(4, Math.round((255 - speed) * 0.45)));
        return;
      }
    }
    const sliceStart = vtime;
    // With pace, the machine's time keeps to the clock: a slice runs until it
    // is 16 ms ahead of it, so drawing the page between slices costs nothing.
    // A program over 0.25 s behind (it waited for INPUT, or the tab slept)
    // starts again from now rather than racing to catch up.
    // Fast disk: while the drive's motor is on, the machine runs ahead of the
    // clock, a slice at a time, as AppleWin's enhanced disk speed did. Its own
    // time goes as before (the disk's bits pass the head at the same cycles,
    // so a loader's timing holds); only the wait between slices goes, and the
    // speaker is quiet meanwhile. DOS 3.3 took some 40 s to load Montezuma's
    // Revenge, a sector a turn, with nothing on the screen.
    // Only while the motor is switched on: in the second it turns on after,
    // a game that has loaded may already be playing its tune.
    const fast = fastNow();
    let paceUntil = Infinity;
    // Frame-driven, a slice runs up to now: the frame is drawn straight after.
    // Over 40 ms behind (a frame or two missed, a stall), it runs one frame's
    // worth (16 ms) and lets the rest go, rather than racing to catch up.
    const framed = pace && !fast && framesComing();
    if (framed) {
      const now = frameTime ?? performance.now();
      if (paceAnchor === null || now - paceAnchor - vtime > 40) paceAnchor = now - vtime - 16;
      paceUntil = now - paceAnchor;
    } else if (pace && !fast && !burst) {
      const now = performance.now();
      if (paceAnchor === null || now - paceAnchor - vtime > 250) paceAnchor = now - vtime;
      paceUntil = now - paceAnchor + 16;
    }
    try {
      for (let budget = SLICE; mode === "running" && budget > 0; budget--) {
        if (machine) { if (!runMachineCode(paceUntil, sliceStart)) break; continue; }
        // About a millisecond a statement, as Applesoft took. Without pace, a
        // slice with sound stops after 50 ms of it, so the page can keep the
        // sound in time.
        if (vtime >= paceUntil || (clicks.length && vtime - sliceStart >= 50)) break;
        tickMs(1);
        const line = code[pc.li];
        if (!line) {
          if (dosPending !== null) {
            const dosCmd = dosPending.trim().toUpperCase();
            dosPending = null; reading = null;
            if (dosCmd && command(dosCmd, true)) continue;
          }
          // Integer BASIC ran off its last line as an error: *** NO END ERR,
          // with no STOPPED AT (agy measured it on Apple2.rom).
          if (dialect === "int" && code === programCode && program.size) { current = null; fail("NO END"); }
          stop(); break;
        }
        if (pc.si >= line.statements.length) { pc = { li: pc.li + 1, si: 0 }; continue; }
        if (tracing && dialect === "int" && pc.si === 0 && line.n != null) emitPrint(`#${line.n} `);
        current = line.n;
        const statement = line.statements[pc.si];
        statementAt = { code, li: pc.li, si: pc.si };
        pc = { li: pc.li, si: pc.si + 1 };
        // REM and DATA hold free text, which needn't be BASIC.
        if (/^(REM|DATA)/.test(statement)) continue;
        execute(tokensOf(statement), 0);
        if (pendingOut.length) {
          schedule(Math.max(4, Math.round((255 - speed) * 0.45)));
          update();
          return;
        }
      }
    } catch (caught) {
      const e = asBasicError(caught);
      if (!(e instanceof BasicError)) throw e;
      if (!trapMessage(e.message)) {
        if (isDosError(e.message) && current != null && dialect !== "int") {
          // In a running Applesoft program without ONERR, DOS 3.3's ERRHNDLR
          // prints CR+CR+msg+CR (2 blank rows when MON C is off, 1 after the
          // echoed command when MON C is on), then jumps to BREAK IN <line>.
          restartCrdo = false;
          stop(`${monC ? "\n" : "\n\n"}${e.message}\n\nBREAK IN ${current}`);
        } else {
          stop(errorLine(e.message, current));
        }
      }
    }
    // On from here, not racing to catch up; the speaker's clock starts over
    // too, or the next click would wait for the time the disk ran ahead.
    if (fast) { clicks = []; paceAnchor = performance.now() - vtime; speakerResync = true; }
    let wait = flushClicks();
    // Frame-driven, the machine's time already keeps to the clock: the next
    // frame comes when it comes, whatever the speaker has queued.
    if (pace && !framed) wait = Math.max(wait, vtime - (performance.now() - paceAnchor));
    if (mode === "running") schedule(wait);
    update();
  }

  // --- Expressions ---------------------------------------------------------------
  // dry: parse only, as Integer BASIC's syntax check did when a line was typed:
  // no functions called, no arrays made, no arithmetic errors; only a written
  // number over 32767 is an error.
  function parser(tokens, at, dry = false) {
    let i = at;
    const peek = (value) => tokens[i] && tokens[i].value === value && (tokens[i].type === "op" || tokens[i].type === "word");
    const take = (value) => (peek(value) ? (i++, true) : false);
    const need = (value) => { if (!take(value)) fail("SYNTAX"); };
    const num = (v) => (typeof v === "number" ? v : fail("TYPE MISMATCH"));
    const byteArg = (v, low) => { const n = Math.floor(num(v)); if (n < low || n > 255) fail("ILLEGAL QUANTITY"); return n; };
    const str = (v) => (typeof v === "string" ? v : fail("TYPE MISMATCH"));
    const truth = (b) => (b ? 1 : 0);
    const checkNum = (v) => {
      if (dry) return typeof v === "number" && Number.isFinite(v) ? v : 0;
      if (typeof v !== "number" || !Number.isFinite(v)) fail("OVERFLOW");
      if (dialect === "int") {
        const k = Math.trunc(v);
        if (Math.abs(k) > 32767) fail(">32767");
        return k;
      }
      // Applesoft's five-byte float: 2^127 and past is ?OVERFLOW; below
      // 2^-128 it is 0 (1E39, 1E-39), as FIN and the arithmetic left it.
      const fac = facBytes(v);
      if (!fac) fail("OVERFLOW");
      return fac[0] === 0 ? 0 : v;
    };
    const FUNCTIONS = {
      INT: (x) => checkNum(Math.floor(num(x))), ABS: (x) => checkNum(Math.abs(num(x))), SGN: (x) => Math.sign(num(x)),
      SQR: (x) => (num(x) < 0 ? fail("ILLEGAL QUANTITY") : checkNum(Math.sqrt(x))),
      RND: (x) => {
        const n = num(x);
        if (dialect === "int") {
          if (n === 0) fail(">32767");
          return checkNum(Math.trunc(random() * n));
        }
        // Applesoft's own RND ($EFAE), bit for bit: the seed at $C9-$CD, as
        // the cold start left it ($80 $4F $C7 $52), so a machine just turned
        // on gives the same numbers every time (.811635137 for RND(0) first).
        return romFunction(0xefae, n);
      },
      LEN: (s) => str(s).length, VAL: (s) => parseFloat(str(s)) || 0,
      ASC: (s) => {
        const t = str(s);
        if (!t.length) fail("ILLEGAL QUANTITY");
        return dialect === "int" ? (t.charCodeAt(0) | 0x80) : t.charCodeAt(0);
      },
      "STR$": (x) => formatNumber(num(x)), "CHR$": (x) => String.fromCharCode(byteArg(x, 0)),
      // Applesoft: a length of 1-255 for LEFT$ and RIGHT$; MID$ starts at 1-255
      // and takes 0-255 characters.
      "LEFT$": (s, n) => str(s).slice(0, byteArg(n, 1)),
      "RIGHT$": (s, n) => { const k = byteArg(n, 1), t = str(s); return t.slice(Math.max(0, t.length - k)); },
      "MID$": (s, a, n) => str(s).substr(byteArg(a, 1) - 1, n === undefined ? undefined : byteArg(n, 0)),
      SIN: (x) => Math.sin(num(x)), COS: (x) => Math.cos(num(x)), TAN: (x) => Math.tan(num(x)),
      ATN: (x) => Math.atan(num(x)), EXP: (x) => checkNum(Math.exp(num(x))),
      LOG: (x) => (num(x) <= 0 ? fail("ILLEGAL QUANTITY") : Math.log(x)),
      POS: () => cx,
      FRE: () => {
        ensureVariableLayout();
        compactStrings();
        const free = (programWord(0x6f) - programWord(0x6d)) & 0xffff;
        return free & 0x8000 ? free - 0x10000 : free;
      },
      SCRN: (x, y) => { const [a, high] = blockAt(num(x), num(y)); return high ? ram[a] >> 4 : ram[a] & 15; },
      PEEK: (a) => readMemory(address(num(a))),
      PDL: (n) => {
        n = Math.floor(num(n));
        if (n < 0 || n > 3) fail("ILLEGAL QUANTITY");
        return Math.max(0, Math.min(255, Math.round(paddles().paddle[n] ?? 0)));
      },
    };

    function expression() { return or(); }
    // Both sides are checked for a number, whatever the left one is.
    function or() { let v = and(); while (take("OR")) { const a = num(v), b = num(and()); v = truth(a || b); } return v; }
    function and() { let v = not(); while (take("AND")) { const a = num(v), b = num(not()); v = truth(a && b); } return v; }
    function not() { return take("NOT") ? truth(!num(not())) : relation(); }
    function relation() {
      let v = sum();
      for (;;) {
        // Integer BASIC wrote not-equal as # as well as <>; Applesoft had no #.
        let op = ["=", "<>", "<", ">", "<=", ">="].find((o) => peek(o));
        if (!op && dialect === "int" && peek("#")) op = "<>";
        if (!op) return v;
        i++;
        const r = sum();
        if (typeof v !== typeof r) fail("TYPE MISMATCH");
        v = truth({ "=": v === r, "<>": v !== r, "<": v < r, ">": v > r, "<=": v <= r, ">=": v >= r }[op]);
      }
    }
    function sum() {
      let v = product();
      for (;;) {
        if (take("+")) {
          const r = product();
          if (typeof v === "string" && typeof r === "string") v += r;
          else v = checkNum(num(v) + num(r));
        } else if (take("-")) v = checkNum(num(v) - num(product()));
        else return v;
      }
    }
    // Integer BASIC's divide routine (for / and MOD) gives ">32767" for a zero
    // divisor; Applesoft has its own DIVISION BY ZERO.
    const divideByZero = () => (dry ? 0 : fail(dialect === "int" ? ">32767" : "DIVISION BY ZERO"));
    function product() {
      let v = unary();
      for (;;) {
        if (take("*")) v = checkNum(num(v) * num(unary()));
        else if (take("/")) {
          const r = num(unary());
          if (r === 0) divideByZero();
          v = checkNum(dialect === "int" ? Math.trunc(num(v) / r) : num(v) / r);
        } else if (take("MOD")) {
          const r = num(unary());
          if (r === 0) divideByZero();
          const a = Math.trunc(num(v)), b = Math.trunc(r), rem = Math.abs(a) % Math.abs(b);
          v = checkNum(rem === 0 ? 0 : Math.sign(a) * Math.sign(b) * rem);
        } else return v;
      }
    }
    function unary() {
      if (take("-")) return checkNum(-num(unary()));
      if (take("+")) return checkNum(num(unary()));
      return power();
    }
    function power() {
      let v = atom();
      while (take("^")) v = checkNum(Math.pow(num(v), num(unary())));
      return v;
    }
    function atom() {
      const t = tokens[i++];
      if (!t) fail("SYNTAX");
      if (t.type === "str") return t.value;
      if (t.type === "num") {
        if (dialect === "int" && !Number.isInteger(t.value)) fail("SYNTAX");
        if (dry && dialect === "int" && t.value > 32767) fail(">32767");
        return checkNum(t.value);
      }
      if (t.type === "op" && t.value === "(") { const v = expression(); need(")"); return v; }
      if (t.type === "word") {
        if (FUNCTIONS[t.value]) {
          if (dry && dialect === "int" && !INT_FUNCTIONS.has(t.value)) fail("SYNTAX");
          need("(");
          const args = [expression()];
          while (take(",")) args.push(expression());
          need(")");
          if (dry && dialect === "int") {
            const kinds = INT_FUNCTIONS.get(t.value);   // "n" a number, "s" a string
            if (args.length !== kinds.length) fail("SYNTAX");
            args.forEach((a, k) => (kinds[k] === "s" ? str(a) : num(a)));
          }
          if (dry) return t.value.endsWith("$") ? "" : 0;
          const v = FUNCTIONS[t.value](...args);
          if (typeof v === "number" && !Number.isFinite(v)) fail("OVERFLOW");
          return v;
        }
        if (t.value === "FN" || (/^FN[A-Z]/.test(t.value) && peek("("))) {
          if (dry && dialect === "int") fail("SYNTAX");
          const fnName = t.value === "FN" ? name() : t.value.slice(2);
          need("(");
          const arg = expression();
          need(")");
          return callFn(fnName, arg);
        }
        if (isKeyword(t.value)) fail("SYNTAX");
        const blank = t.value.endsWith("$") ? "" : 0;
        if (peek("(")) {
          const at = subscripts();
          if (dialect === "int" && t.value.endsWith("$")) return dry ? blank : intStringSlice(t.value, at);
          return dry ? blank : arrayCell(t.value, at).get();
        }
        if (dry) return blank;                           // its type, never its value
        return variables.get(varKey(t.value)) ?? blank;
      }
      fail("SYNTAX");
    }
    // A variable name, for FOR and NEXT.
    function name() {
      const t = tokens[i];
      if (!t || t.type !== "word" || isKeyword(t.value) || FUNCTIONS[t.value]) fail("SYNTAX");
      i++;
      return varKey(t.value);
    }
    // (I, J): the subscripts of an array element.
    function subscripts() {
      need("(");
      const index = () => num(expression());
      const at = [index()];
      while (take(",")) at.push(index());
      need(")");
      return at;
    }
    // Something to store into: A, A$ or A(I, J), for LET, INPUT, READ and GET.
    function target() {
      const n = name();
      if (dry) { if (peek("(")) subscripts(); return { name: n, set: () => {} }; }
      if (peek("(")) {
        const at = subscripts();
        if (dialect === "int" && n.endsWith("$")) return { name: n, set: (v) => intStringAssign(n, at, v) };
        const cell = arrayCell(n, at);
        return { name: n, set: cell.set };
      }
      return { name: n, set: (v, literalAddress) => assign(n, v, literalAddress) };
    }
    return { expression, peek, take, need, name, target, subscripts, token: () => tokens[i],
      get i() { return i; }, set i(v) { i = v; }, done: () => i >= tokens.length };
  }

  const KEYWORDS = new Set(["PRINT", "INPUT", "LET", "IF", "THEN", "GOTO", "GOSUB", "RETURN", "POP", "FOR", "TO", "STEP",
    "NEXT", "END", "STOP", "REM", "HOME", "HTAB", "VTAB", "INVERSE", "NORMAL", "FLASH", "TEXT", "SPEED", "CALL", "MOD",
    "DIM", "DATA", "READ", "RESTORE", "ON", "DEF", "FN", "GET",
    "GR", "COLOR", "PLOT", "HLIN", "VLIN", "AT", "HGR", "HGR2", "HCOLOR", "HPLOT", "POKE",
    "DRAW", "XDRAW", "ROT", "SCALE",
    "AND", "OR", "NOT", "TAB", "SPC", "CLEAR", "NEW", "LIST", "HIMEM", "LOMEM"]);
  const APPLESOFT_ONLY = new Set(["ONERR", "RESUME"]);
  const INTEGER_ONLY = new Set(["TRACE", "DSP", "NO", "NOTRACE", "NODSP"]);   // NO TRACE, NO DSP: spaces or none, as it read them
  const isKeyword = (word) => KEYWORDS.has(word) || (dialect !== "int" ? APPLESOFT_ONLY : INTEGER_ONLY).has(word);
  // Applesoft finds its keywords anywhere; Integer BASIC's lines go as typed.
  const crunch = (text) => (dialect === "int" ? text : crunchApplesoft(text));

  // --- Integer BASIC's syntax check ---------------------------------------------
  // Integer BASIC turned each line into tokens as it was typed, against its
  // syntax table, so a mistake was "*** SYNTAX ERR" at once and the line wasn't
  // kept (a number over 32767 was "*** >32767 ERR"). These are the statements
  // and functions of its table that this BASIC does; Applesoft's others (HOME,
  // GET, READ, CHR$ ...) were never Integer BASIC's.
  // Integer BASIC's functions and their arguments: "n" a number, "s" a string.
  const INT_FUNCTIONS = new Map([["ABS", "n"], ["ASC", "s"], ["LEN", "s"], ["PDL", "n"], ["PEEK", "n"], ["RND", "n"],
    ["SCRN", "nn"], ["SGN", "n"]]);
  function checkSyntax(statement, direct) {
    if (/^REM\b/.test(statement)) return;            // a remark is free text, $ and ! included
    try {
      checkStatement(tokenize(statement), 0, direct);
    } catch (e) {
      if (!(e instanceof BasicError)) throw e;
      fail(e.message === ">32767" ? ">32767" : "SYNTAX");
    }
  }
  function checkStatement(tokens, at, direct) {
    const p = parser(tokens, at, true);
    const t = tokens[at];
    if (!t) return;
    const word = (t.type === "word" || t.word) && isKeyword(t.value) ? t.value : null;
    if (word) p.i = at + 1;
    const expr = () => p.expression();
    const number = () => { if (typeof expr() !== "number") fail("SYNTAX"); };
    const pair = () => { number(); p.need(","); number(); };
    switch (word) {
      case "REM": return;
      case "END": case "RETURN": case "POP": case "TEXT": case "GR": case "TRACE": break;
      case "DSP": case "NODSP": p.name(); break;
      case "NOTRACE": break;
      case "NO":
        if (p.take("TRACE")) break;
        if (p.take("DSP")) { p.name(); break; }
        fail("SYNTAX");
      case "NEW": if (!direct) fail("SYNTAX"); break;     // a command, not a statement
      case "PRINT":
        while (!p.done()) { if (!p.take(";") && !p.take(",")) expr(); }
        break;
      case "INPUT":
        if (p.token()?.type === "str") { p.i++; p.need(","); }
        p.target();
        while (p.take(",")) p.target();
        break;
      case "GOTO": case "GOSUB": case "CALL": case "VTAB": number(); break;
      case "TAB": if (dialect !== "int") fail("SYNTAX"); number(); break;   // Integer BASIC's TAB n; Applesoft has only TAB(
      case "HIMEM": case "LOMEM": if (!direct) fail("SYNTAX"); p.need(":"); number(); break;   // commands only
      case "LIST": if (!p.done()) { number(); if (p.take(",")) number(); } break;
      case "COLOR": p.need("="); number(); break;
      case "POKE": case "PLOT": pair(); break;
      case "HLIN": case "VLIN": pair(); p.need("AT"); number(); break;
      case "FOR":
        if (p.name().endsWith("$")) fail("SYNTAX");
        p.need("="); number(); p.need("TO"); number();
        if (p.take("STEP")) number();
        break;
      case "NEXT":
        if (!p.done()) { p.name(); while (p.take(",")) p.name(); }
        break;
      case "DIM":
        do { p.name(); p.subscripts(); } while (p.take(","));
        break;
      case "IF":
        number(); p.need("THEN");
        if (p.done()) fail("SYNTAX");                    // THEN needs a line number or a statement
        if (p.token().type === "num") {
          const n = p.token().value;
          if (n > 32767) fail(">32767");
          if (!Number.isInteger(n)) fail("SYNTAX");
          p.i++;
          break;
        }
        checkStatement(tokens, p.i, false);
        return;
      case "LET": case null: {
        const { name } = p.target(); p.need("=");
        if (name.endsWith("$") !== (typeof expr() === "string")) fail("SYNTAX");
        break;
      }
      default: fail("SYNTAX");                           // not one of Integer BASIC's
    }
    if (!p.done()) fail("SYNTAX");
  }

  // Applesoft variable names are significant only in their first two characters
  // (plus the "$" or "%" after them): COLR$ and CO$, LARGE$ and LA$ are the
  // same variable. A name ending in % is an integer one (Applesoft's only;
  // Integer BASIC has no %).
  const varKey = (n) => {
    if (dialect !== "fp") { if (n.endsWith("%")) fail("SYNTAX"); return n; }
    const s = /[$%]$/.test(n) ? n.at(-1) : "";
    return (s ? n.slice(0, -1) : n).slice(0, 2) + s;
  };
  // A number as the variable named keeps it: an integer one (A%) as INT does
  // it, down (-2.7 is -3), -32768 to 32767 (AYINT, $E10C), else ?ILLEGAL
  // QUANTITY ERROR.
  function numberFor(name, value) {
    if (typeof value !== "number") return value;
    if (dialect === "int") {
      value = Math.trunc(value);
      if (Math.abs(value) > 32767) fail(">32767");
    } else if (name.endsWith("%")) {
      value = Math.floor(value) || 0;
      if (value < -32768 || value > 32767) fail("ILLEGAL QUANTITY");
    }
    return value;
  }
  function assign(name, value, literalAddress) {
    name = varKey(name);
    if (name.endsWith("$") !== (typeof value === "string")) fail("TYPE MISMATCH");
    if (dialect === "int" && name.endsWith("$")) {
      // Integer BASIC's strings have the room DIM gave them, none without it.
      const maxLen = variables.get(name + "$dim") ?? 0;
      if (value.length > maxLen) fail("STR OVFL");
    }
    const v = numberFor(name, value);
    if (dialect === "fp") {
      ensureVariableLayout();
      if (variables.has(name)) { writeScalar(name, v, literalAddress); variables.set(name, v); }
      else insertScalar(name, v, literalAddress);
    } else variables.set(name, v);
    if (dialect === "int" && dspVars.has(name) && current != null) emitPrint(`#${current} ${name}=${v}\n`);
  }
  function intStringSlice(name, at) {
    if (at.length < 1 || at.length > 2) fail("SYNTAX");
    const s = variables.get(name) ?? "";
    const from = Math.floor(at[0]), to = at.length === 2 ? Math.floor(at[1]) : s.length;
    if (from < 1) fail("RANGE");
    if (from > s.length || to > s.length) fail("STRING");          // past the string's end: *** STRING ERR
    if (to < from) fail("RANGE");
    return s.slice(from - 1, to);
  }
  function intStringAssign(name, at, value) {
    if (typeof value !== "string") fail("TYPE MISMATCH");
    if (at.length !== 1) fail("SYNTAX");
    const pos = Math.floor(at[0]);
    const cur = variables.get(name) ?? "";
    if (pos < 1) fail("RANGE");
    if (pos > cur.length + 1) fail("STRING");
    const next = cur.slice(0, pos - 1) + value;
    const maxLen = variables.get(name + "$dim");
    if (maxLen !== undefined && next.length > maxLen) fail("STR OVFL");
    variables.set(name, next);
  }

  // Arrays live among the variables as "A(": { dims, cells }. A(10) holds
  // A(0) to A(10); one used without DIM gets 10 in each dimension, as in Applesoft.
  function dimension(name, sizes) {
    name = varKey(name);
    if (dialect === "int" && name.endsWith("$")) {
      if (sizes.length !== 1) fail("SYNTAX");
      const n = Math.floor(sizes[0]);
      if (n < 1 || n > 255) fail("RANGE");
      variables.set(name + "$dim", n);
      if (!variables.has(name)) variables.set(name, "");
      return null;
    }
    const old = variables.get(name + "(");
    if (old && dialect !== "int") fail("REDIM'D ARRAY");
    const dims = sizes.map((n) => { n = Math.floor(n); if (n < 0) fail("ILLEGAL QUANTITY"); return n + 1; });
    const count = dims.reduce((a, b) => a * b, 1);
    if (count > 32767) fail("OUT OF MEMORY");
    const array = { dims, cells: new Array(count).fill(name.endsWith("$") ? "" : 0) };
    // Integer BASIC's DIM again gives the array its new size, the old
    // elements kept (DIM A(2): A(2)=91: DIM A(5) still has A(2) 91).
    if (old) old.cells.slice(0, count).forEach((v, k) => { array.cells[k] = v; });
    const previous = variables;
    variables = new Map(variables);
    variables.set(name + "(", array);
    try { rebuildVariables(); }
    catch (e) { variables = previous; throw e; }
    return array;
  }
  function arrayCell(name, at) {
    name = varKey(name);
    const array = variables.get(name + "(") ?? dimension(name, at.map(() => 10));
    if (at.length !== array.dims.length) fail("BAD SUBSCRIPT");
    let index = 0, stride = 1;
    at.forEach((k, d) => {
      k = Math.floor(k);
      if (k < 0) fail("ILLEGAL QUANTITY");
      if (k >= array.dims[d]) fail("BAD SUBSCRIPT");
      index += k * stride;
      stride *= array.dims[d];
    });
    return {
      get: () => array.cells[index],
      set: (v, literalAddress) => {
        if (name.endsWith("$") !== (typeof v === "string")) fail("TYPE MISMATCH");
        v = numberFor(name, v);
        if (dialect === "fp") {
          ensureVariableLayout();
          const at = arrayCellAddress(name + "(", index);
          if (typeof v === "string") {
            const address = literalAddress !== undefined ? literalAddress : v.length ? allocateString(v) : undefined;
            writeDescriptor(at, v, address);
          } else ram.set(variableNumberBytes(name + "(", v), at);
        }
        array.cells[index] = v;
      },
    };
  }

  // DEF FN A(X) = X * X: kept among the variables as "FN A".
  // A function that calls itself ran Applesoft out of stack: ?OUT OF MEMORY.
  // Bounded here, so it is an error and not a frozen machine.
  let fnDepth = 0;
  // The innermost loop of that variable (or any, for null) that NEXT and FOR
  // see: in Applesoft only those since the last GOSUB, as FNDFOR stopped at
  // its frame; Integer BASIC kept FOR and GOSUB on stacks of their own.
  function loopIndex(name) {
    for (let k = loops.length - 1; k >= 0; k--) {
      if (dialect === "fp" && loops[k].depth !== calls.length) return -1;
      if (name === null || loops[k].name === name) return k;
    }
    return -1;
  }
  function callFn(fnName, arg) {
    const fn = variables.get("FN " + fnName) ?? fail("UNDEF'D FUNCTION");
    if (fnDepth >= 100) fail("OUT OF MEMORY");
    const saved = variables.get(fn.param);
    variables.set(fn.param, arg);
    fnDepth++;
    try {
      const p = parser(fn.body, 0);
      const v = p.expression();
      if (!p.done()) fail("SYNTAX");
      return v;
    } finally {
      fnDepth--;
      if (saved === undefined) variables.delete(fn.param); else variables.set(fn.param, saved);
    }
  }

  // DATA items, in program order: { value, quoted, line }. READ takes the next.
  let dataItems = null, dataNext = 0;
  function collectData() {
    const items = [];
    for (const line of programCode) {
      for (const statement of line.statements) {
        if (!/^DATA/.test(statement)) continue;
        let item = "", quoted = false, wasQuoted = false;
        const push = () => { items.push({ value: wasQuoted ? item : item.trim(), quoted: wasQuoted, line: line.n }); item = ""; wasQuoted = false; };
        for (const ch of statement.slice(4)) {
          // The spaces before an opening quote are skipped, as READ's CHRGET skipped them.
          if (ch === '"') { if (!quoted && !wasQuoted && !item.trim()) item = ""; quoted = !quoted; wasQuoted = true; continue; }
          if (ch === "," && !quoted) { push(); continue; }
          if (wasQuoted && !quoted) continue; // text after a closing quote
          item += ch;
        }
        push();
      }
    }
    return items;
  }
  function readData(into) {
    dataItems ??= collectData();
    const item = dataItems[dataNext++] ?? fail("OUT OF DATA");
    if (into.name.endsWith("$")) return into.set(item.value);
    const text = item.value.replace(/\s+/g, "");
    if (text === "") return into.set(0);
    if (item.quoted || !/^[-+]?(\d+\.?\d*|\.\d+)(E[-+]?\d+)?$/.test(text)) { current = item.line; fail("SYNTAX"); }
    into.set(Number(text));
  }

  // --- Statements ---------------------------------------------------------------
  function execute(tokens, at) {
    const p = parser(tokens, at);
    const t = tokens[at];
    if (!t) return;
    // IF ... THEN 100 lands here with a bare line number.
    if (t.type === "num") { jump(t.value); return; }
    if (t.type === "op" && t.value === "&" && dialect !== "int") { ampersand(tokens, at); return; }
    const word = (t.type === "word" || t.word) && isKeyword(t.value) ? t.value : null;
    if (word) p.i = at + 1;
    switch (word) {
      case "REM": return;
      case "END": stop(); return;
      // NEW is a statement like any other, after a colon or in a program, and
      // nothing after it runs.
      case "NEW": end(p); scratch(); stop(); return;
      case "STOP": breakBell(); stop(breakLine()); return;
      case "HOME": screenOp(() => { clearScreen(); clear(); }); return end(p);
      case "TRACE": tracing = true; return end(p);
      case "DSP": { const n = varKey(p.name()); end(p); dspVars.add(n); return; }
      case "NOTRACE": tracing = false; return end(p);
      case "NODSP": { const n = varKey(p.name()); end(p); dspVars.delete(n); return; }
      case "NO": {
        if (p.take("TRACE")) { tracing = false; return end(p); }
        if (p.take("DSP")) { const n = varKey(p.name()); end(p); dspVars.delete(n); return; }
        fail("SYNTAX");
      }
      case "CLEAR": variables = new Map(); rebuildVariables(); loops = []; calls = []; dataNext = 0; dspVars.clear(); return;
      case "INVERSE": setVideo("1"); return end(p);
      case "FLASH": setVideo("2"); return end(p);
      case "NORMAL": setVideo("0"); return end(p);
      case "TEXT": end(p); screenOp(textMode); return;
      case "GR": end(p); ram[0x30] = 0; screenOp(grMode); return;
      case "HGR": case "HGR2": {
        end(p);
        const page = word === "HGR" ? 1 : 2;
        setHpage(page);
        screenOp(() => hgrMode(page));
        return;
      }
      case "ROT": case "SCALE": {
        p.need("=");
        const v = Math.floor(p.expression());
        if (v < 0 || v > 255) fail("ILLEGAL QUANTITY");
        end(p);
        if (word === "ROT") rot = v; else { scale = v; ram[0xe7] = v; }   // SCALE= keeps it at $E7, as Applesoft did
        return;
      }
      case "DRAW": case "XDRAW": {
        const n = Math.floor(p.expression());
        let at = lastPoint();
        if (p.take("AT")) {
          const x = Math.floor(p.expression()); p.need(","); const y = Math.floor(p.expression());
          if (x < 0 || x > 279 || y < 0 || y > 191) fail("ILLEGAL QUANTITY");
          at = [x, y];
        }
        end(p);
        const drawing = shapeDots(n, at), c = ram[0xe4], page = hiresPage(), xor = word === "XDRAW";
        hposn(at);
        screenOp(() => {
          for (const [x, y] of drawing.dots) (xor ? hflip : hplot)(page, x, y, c);
          setHiresPosition(drawing.end);
          gfxVersion++;
        });
        return;
      }
      case "HCOLOR": {
        p.need("=");
        const c = Math.floor(p.expression());
        if (c < 0 || c > 7) fail("ILLEGAL QUANTITY");
        setHcolor(c);
        return end(p);
      }
      case "HPLOT": {
        const point = () => {
          const x = Math.floor(p.expression()); p.need(","); const y = Math.floor(p.expression());
          if (x < 0 || x > 279 || y < 0 || y > 191) fail("ILLEGAL QUANTITY");
          return [x, y];
        };
        const dots = [];
        let from;
        if (p.peek("TO")) from = lastPoint();
        else { from = point(); dots.push(from); }
        while (p.take("TO")) { const to = point(); dots.push(...lineDots(from, to)); from = to; }
        end(p);
        // HPOSN's page-zero state ($E0-$E2, $26-$27, $30, $E5) for the last point, as the ROM left it.
        hposn(from);
        const c = ram[0xe4], page = hiresPage();
        screenOp(() => { for (const [x, y] of dots) hplot(page, x, y, c); hposn(from); gfxVersion++; });
        return;
      }
      case "POKE": {
        const a = address(p.expression()); p.need(",");
        const v = Math.floor(p.expression()); end(p);
        if (v < 0 || v > 255) fail("ILLEGAL QUANTITY");
        writeMemory(a, v);
        return;
      }
      case "COLOR": {
        p.need("=");
        const c = Math.floor(p.expression());
        if (c < 0 || c > 255) fail("ILLEGAL QUANTITY");
        ram[0x30] = (c % 16) * 17;
        return end(p);
      }
      case "PLOT": {
        const x = p.expression(); p.need(","); const y = p.expression(); end(p);
        plot([blockAt(x, y)]);
        return;
      }
      case "HLIN": case "VLIN": {
        let a = Math.floor(p.expression()); p.need(",");
        let b = Math.floor(p.expression()); p.need("AT");
        const at = p.expression(); end(p);
        if (a > b) [a, b] = [b, a];
        const cells = [];
        for (let k = a; k <= b; k++) cells.push(word === "HLIN" ? blockAt(k, at) : blockAt(at, k));
        plot(cells);
        return;
      }
      // HIMEM: and LOMEM: move the pointers the ROM kept: the top of memory
      // (Applesoft's MEMSIZ and FRETOP, Integer BASIC's HIMEM) and the start
      // of the variables (VARTAB, ARYTAB, STREND; Integer BASIC's LOMEM), which
      // clears them. Past the program or the other end: OUT OF MEMORY.
      case "HIMEM": case "LOMEM": {
        p.need(":");
        const v = address(p.expression());
        end(p);
        const int = dialect === "int";
        if (word === "HIMEM") {
          if (v < word16(int ? 0x4a : 0x6d)) fail(int ? "MEM FULL" : "OUT OF MEMORY");
          for (const a of int ? [0x4c] : [0x73, 0x6f]) setWord(a, v);
        } else {
          if (v >= word16(int ? 0x4c : 0x73) || (!int && v < word16(0xaf))) fail(int ? "MEM FULL" : "OUT OF MEMORY");
          for (const a of int ? [0x4a, 0xcc] : [0x69, 0x6b, 0x6d]) setWord(a, v);
          variables = new Map(); rebuildVariables(); loops = []; calls = [];
        }
        return;
      }
      case "SPEED": {
        p.need("=");
        const s = Math.floor(p.expression());
        if (s < 0 || s > 255) fail("ILLEGAL QUANTITY");
        speed = s;
        return end(p);
      }
      case "CALL": {
        let addr = Math.trunc(p.expression());
        end(p);
        if (addr < 0) addr += 65536;
        if (addr === 64600) screenOp(() => { clearScreen(); clear(); });  // CALL -936: HOME
        else if (addr === 64578) screenOp(clearToEnd);                   // CALL -958
        else if (addr === 64668) screenOp(clearToEol);                   // CALL -868
        else if (addr === 65338 || addr === 65245) bell();               // CALL -198 / -291
        else if (addr === 62450 || addr === 62454) {                     // HGR's clear, and fill with HCOLOR
          const page = hiresPage(), c = addr === 62454 ? ram[0xe4] : 0;
          screenOp(() => {
            for (let y = 0; y < 192; y++) for (let x = 0; x < 280; x++) hplot(page, x, y, c);
            gfxVersion++;
          });
        } else if (addr === 65385 || addr === 65392) {                    // CALL -151: the Monitor
          stop();
          monitor = true;
        } else startMachineCode(addr, "basic");                         // anything else runs as 6502 code
        return;
      }
      // LIST as a statement (HOME: LIST 10,30): it lists and goes on, as
      // Applesoft's did (its LIST ends with JMP NEWSTT).
      case "LIST": {
        const number = () => (p.token()?.type === "num" ? String(tokens[p.i++].value) : undefined);
        const first = number();
        const dash = p.take("-") || p.take(",") ? "-" : undefined;
        const last = dash ? number() : undefined;
        end(p);
        listLines(first, dash, last);
        return;
      }
      case "PRINT": return print(p);
      case "INPUT": return input(p);
      case "TAB": {                                   // Integer BASIC: TAB n, 1-255; past 40 on down a line for each 40
        if (dialect !== "int") fail("SYNTAX");
        const col = Math.floor(p.expression());
        if (col > 255) fail(">255");
        if (col < 1) fail("RANGE");
        end(p);
        screenOp(() => { let c = col - 1; while (c >= WIDTH) { newline(); c -= WIDTH; } cx = c; });
        return;
      }
      case "HTAB": {
        // As the ROM ($F7E7): a byte, less one, wrapping; past the 40th
        // column a return for each 40 (HTAB 0 is column 16, six lines down).
        const n = Math.floor(p.expression());
        if (n < 0 || n > 255) fail("ILLEGAL QUANTITY");
        end(p);
        let col = (n - 1) & 255;
        for (; col >= WIDTH; col -= WIDTH) newline();
        screenOp(() => { cx = col; });
        return;
      }
      case "VTAB": {
        const row = Math.floor(p.expression());
        if (row < 1 || row > HEIGHT) fail("ILLEGAL QUANTITY");
        end(p);
        screenOp(() => moveToRow(row));
        return;
      }
      case "GOTO": { const n = p.expression(); end(p); jump(n); return; }
      case "GOSUB": {
        const n = p.expression(); end(p);
        calls.push({ code, pc });
        if (dialect === "int" && calls.length > 16) fail("16 GOSUBS");
        if (calls.length > 100) fail("OUT OF MEMORY");
        jump(n);
        return;
      }
      case "POP": {
        end(p);
        // POP: a RETURN that stays where it is (Applesoft's takes the
        // subroutine's FOR loops too, as its RETURN does).
        if (!calls.length) fail(dialect === "int" ? "BAD RETURN" : "RETURN WITHOUT GOSUB");
        calls.pop();
        if (dialect === "fp") while (loops.length && loops.at(-1).depth > calls.length) loops.pop();
        return;
      }
      case "RETURN": {
        const back = calls.pop() ?? fail(dialect === "int" ? "BAD RETURN" : "RETURN WITHOUT GOSUB");
        // Applesoft's RETURN took the subroutine's FOR loops off the stack with it.
        if (dialect === "fp") while (loops.length && loops.at(-1).depth > calls.length) loops.pop();
        code = back.code; pc = back.pc;
        return;
      }
      case "IF": {
        const condition = p.expression();
        if (!p.take("THEN") && !p.peek("GOTO")) fail("SYNTAX");
        const truthy = typeof condition === "string" ? condition !== "" : condition !== 0;
        // Applesoft: false skips the rest of the line; Integer BASIC: only the single statement after THEN.
        if (!truthy) { if (dialect !== "int") pc = { li: pc.li + 1, si: 0 }; return; }
        return execute(tokens, p.i);
      }
      case "FOR": {
        const v = { value: p.name() };
        if (v.value.endsWith("$")) fail("TYPE MISMATCH");
        if (v.value.endsWith("%")) fail("SYNTAX");              // Applesoft's FOR takes no integer variable
        p.need("=");
        const from = p.expression();
        p.need("TO");
        const to = p.expression();
        const step = p.take("STEP") ? p.expression() : 1;
        end(p);
        assign(v.value, from);
        // A FOR of a variable already looping drops that loop and those inside
        // it. Applesoft looked for it on its one stack only back to the last
        // GOSUB (FNDFOR, $D365): one in a subroutine leaves the caller's be.
        const existing = loopIndex(v.value);
        if (existing >= 0) loops.length = existing;
        if (dialect === "int" && loops.length >= 16) fail("16 FORS");
        loops.push({ name: v.value, to, step, code, pc, depth: calls.length });
        return;
      }
      case "NEXT": {
        const names = [];
        if (!p.done()) do names.push(p.name()); while (p.take(","));
        for (const name of names.length ? names : [null]) {
          const index = name ? loopIndex(name) : loopIndex(null);
          if (index < 0) fail(dialect === "int" ? "BAD NEXT" : "NEXT WITHOUT FOR");
          loops.length = index + 1;
          const loop = loops[index];
          const value = variables.get(loop.name) + loop.step;
          variables.set(loop.name, value);
          if (dialect === "fp") { ensureVariableLayout(); writeScalar(loop.name, value); }
          if (loop.step >= 0 ? value <= loop.to : value >= loop.to) { code = loop.code; pc = loop.pc; return; }
          loops.pop();
        }
        return;
      }
      case "DIM":
        do { const n = p.name(); dimension(n, p.subscripts()); } while (p.take(","));
        return end(p);
      case "DATA": return;
      case "READ":
        do readData(p.target()); while (p.take(","));
        return end(p);
      case "RESTORE": dataNext = 0; return end(p);
      case "ON": {
        const k = Math.floor(p.expression());
        if (k < 0 || k > 255) fail("ILLEGAL QUANTITY");
        const gosub = p.take("GOSUB");
        if (!gosub) p.need("GOTO");
        const targets = [p.expression()];
        while (p.take(",")) targets.push(p.expression());
        end(p);
        if (k < 1 || k > targets.length) return; // out of range: on to the next statement
        if (gosub) { calls.push({ code, pc }); if (calls.length > 100) fail("OUT OF MEMORY"); }
        jump(targets[k - 1]);
        return;
      }
      case "DEF": {
        const t = p.token();
        let fnName;
        if (t && t.value === "FN") { p.i++; fnName = p.name(); }
        else if (t && t.type === "word" && /^FN[A-Z]/.test(t.value)) { p.i++; fnName = t.value.slice(2); }
        else fail("SYNTAX");
        // Applesoft's functions and their parameter are real numbers only: a
        // % name is a SYNTAX ERROR, a $ one a TYPE MISMATCH. The name is read
        // (FNC) before ERRDIR ($E316), the parameter after (IIe ROM).
        const realOnly = (name) => { if (/%$/.test(name)) fail("SYNTAX"); if (/\$$/.test(name)) fail("TYPE MISMATCH"); };
        if (dialect === "fp") realOnly(fnName);
        if (dialect === "fp" && current == null) fail("ILLEGAL DIRECT");
        p.need("(");
        const param = p.name();
        if (dialect === "fp") realOnly(param);
        p.need(")");
        p.need("=");
        if (p.done()) fail("SYNTAX");
        ensureVariableLayout();
        insertFunction("FN " + fnName, { param, body: tokens.slice(p.i), address: functionDefinitionAddress() });
        return;
      }
      case "GET": {
        if (dialect === "fp" && current == null) fail("ILLEGAL DIRECT");   // ERRDIR first ($DBA0)
        getTarget = p.target();
        end(p);
        if (reading) { const ch = fileChar() ?? endOfData(); setGet(ch); return; }
        // A key already in the latch is taken at once.
        if (kbd & 0x80) { const ch = String.fromCharCode(kbd & 0x7f); kbd &= 0x7f; setGet(ch); return; }
        mode = "get";
        return;
      }
      case "ONERR": {
        p.need("GOTO");
        const t = p.token();
        onErrLine = t && t.type === "num" ? t.value : 0;
        ram[0xd8] = (ram[0xd8] >> 1) | 0x80;           // SEC, ROR ERRFLG
        pc = { li: pc.li + 1, si: 0 };                 // REMN: the rest of the line is skipped
        return;
      }
      case "RESUME": {
        end(p);
        if (!resumeAt) return;
        code = resumeAt.code; pc = { li: resumeAt.li, si: resumeAt.si }; current = resumeAt.line;
        loops = resumeAt.loops.slice(); calls = resumeAt.calls.slice();
        return;
      }
      case "LET": case null: break;
      default: fail("SYNTAX"); // a keyword that can't start a statement (THEN, TO, ...)
    }
    // Assignment, with or without LET.
    const into = p.target();
    p.need("=");
    const first = p.i, value = p.expression();
    const literalAddress = p.i === first + 1 && tokens[first]?.type === "str" ? programLiteralAddress(value) : undefined;
    into.set(value, literalAddress);
    end(p);
  }
  const end = (p) => { if (!p.done()) fail("SYNTAX"); };

  // Where block (x, y) is, x 0-39 and y 0-47: the text page byte, and whether
  // it is the byte's high nibble (odd y) or low one.
  function blockAt(x, y) {
    x = Math.floor(x); y = Math.floor(y);
    if (x < 0 || x > 39 || y < 0 || y > 47) fail("ILLEGAL QUANTITY");
    return [textRow(y >> 1) + x, y & 1];
  }
  function plot(cells) {
    const c = ram[0x30] & 15;
    screenOp(() => {
      for (const [a, high] of cells) ram[a] = high ? (ram[a] & 0x0f) | (c << 4) : (ram[a] & 0xf0) | c;
      gfxVersion++;
    });
  }

  // The dots from a to b, b included and a not, as HPLOT ... TO draws them;
  // a line to the point it starts from still plots that point.
  function lineDots([x0, y0], [x1, y1]) {
    if (x0 === x1 && y0 === y1) return [[x1, y1]];
    // As HGLIN ($F53A) stepped: one dot across or one down at a time, never
    // both (a corner dot where it turns), across first while the error is 0
    // or more - |dx|+|dy|+1 dots in all (Kimi traced it in the ROM).
    const dots = [], dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy, x = x0, y = y0;
    while (x !== x1 || y !== y1) {
      if (err >= 0) { err -= dy; x += sx; }
      else { err += dx; y += sy; }
      dots.push([x, y]);
    }
    return dots;
  }
  // One dot in the colour byte c ($E4), as Applesoft's HPLOT put it: the dot's
  // bit and the byte's high bit are copied from c. In odd bytes a two-colour
  // pattern (bits 5 and 6 differ, as in $2A and $55) is inverted, so green and
  // orange (1, 5) light only odd columns and violet and blue (2, 6) only even
  // ones; 4-7 set the high bit, shifting the byte's dots half a dot.
  function hplot(page, x, y, c) {
    const col = Math.floor(x / 7), a = hiresRow(y, page) + col;
    if (col & 1 && ((c >> 6) & 1) !== ((c >> 5) & 1)) c ^= 0x7f;
    const mask = 0x80 | (1 << (x % 7));
    ram[a] = (ram[a] & ~mask) | (c & mask);
  }

  // XDRAW's dot: flipped whatever HCOLOR= is, so drawing twice puts the
  // screen back. (The byte's high bit is left alone.)
  function hflip(page, x, y) {
    const a = hiresRow(y, page) + Math.floor(x / 7);
    ram[a] ^= 1 << (x % 7);
  }
  // Shape n of the table at 232-233: a count, a spare byte, then each shape's
  // offset. A shape is bytes of up to three moves, bits 0-2, 3-5 and 6-7:
  // the low two bits of a move go up, right, down or left, and its third bit
  // plots the dot before moving (the 2-bit last move never plots). A byte of
  // 0 ends the shape. SCALE= sets the integer counters' iterations (0 = 256);
  // ROT= selects a quadrant and the two increments, 64 to the circle.
  function shapeDots(n, at) {
    const table = ram[232] | (ram[233] << 8);
    if (n < 1 || n > ram[table]) fail("ILLEGAL QUANTITY");
    return shapeAt(table + (ram[(table + 2 * n) & 0xffff] | (ram[(table + 2 * n + 1) & 0xffff] << 8)), at, rot, scale);
  }
  // DRAW's two 8-bit accumulators: an overflow plots, if requested, then moves
  // along the vector or its clockwise perpendicular. Coordinates wrap at the
  // screen edges, as the Monitor's horizontal and vertical routines did.
  function shapeAt(at, [x, y], rotation, size) {
    const quadrant = (rotation >> 4) & 3, angle = (rotation & 15) * Math.PI / 32;
    const dx = (Math.round(256 * Math.cos(angle)) - 1) & 255;
    const dy = Math.round(256 * Math.sin(angle)) & 255;
    const steps = size || 256, dots = [];
    const move = (direction) => {
      switch (direction & 3) {
        case 0: y = (y + 191) % 192; break;
        case 1: x = (x + 1) % 280; break;
        case 2: y = (y + 1) % 192; break;
        case 3: x = (x + 279) % 280; break;
      }
    };
    for (let guard = 0; guard < 65536; guard++) {
      let vector = ram[at & 0xffff];
      at = (at + 1) & 0xffff;
      if (vector === 0) break;
      while (vector) {
        const direction = (vector & 3) + quadrant, plot = vector & 4;
        let ax = 128, ay = 128;
        for (let k = 0; k < steps; k++) {
          ax += dx + 1;
          if (ax > 255) {
            ax &= 255;
            if (plot) dots.push([x, y]);
            move(direction);
          }
          ay += dy;
          if (ay > 255) {
            ay &= 255;
            if (plot) dots.push([x, y]);
            move(direction + 1);
          }
        }
        vector >>= 3;
      }
    }
    return { dots, end: [x, y] };
  }

  // --- Machine code ------------------------------------------------------------
  // CALL to an address the BASIC doesn't know runs 6502 code there, at the
  // machine's speed. There is no ROM: the Monitor and Applesoft routines
  // machine code most often calls are done here instead, when the 6502
  // reaches their address. Running into the rest of the ROM, or into a BRK,
  // stops as a BRK did: the registers, a beep and the Monitor's "*".
  // The 6502's clock: the 14.318 MHz crystal (4 x NTSC's 315/88 MHz colour
  // burst) over 14, with every 65th cycle (the end of a scan line) two ticks
  // longer, so 65 cycles in 912 ticks: 1.0205 MHz (AppleWin's CLK_6502_NTSC).
  const CYCLES_PER_MS = 315e3 / 22 * 65 / 912;
  const RETURN_TRAP = 0xc0ff;    // what CALL leaves on the stack: RTS here goes back to BASIC
  const BRK_TRAP = 0xfa40;       // where the IRQ / BRK vector points
  const GREETING_TRAP = 0xc0fe;  // DOS's file buffers built: on to its greeting (dosGreeting)
  const OUTPUT_TRAP = 0xc0fd;    // a program's own output routine (CSW) returns here to a ROM routine (output)
  // The ROM bytes programs read: the vectors and the IIe's ID bytes.
  const ROM = { 0xfbb3: 0x06, 0xfbc0: 0xea, 0xfffa: 0xfb, 0xfffb: 0x03, 0xfffc: 0x62, 0xfffd: 0xfa,
    0xfffe: BRK_TRAP & 0xff, 0xffff: BRK_TRAP >> 8 };
  let machine = null;            // { from: "basic" | "monitor" } while machine code runs
  let machineWait = null;        // "key" or "line" while the ROM waits for the keyboard
  const cpu = createCpu({ read: (a) => readMemory(a), write: (a, v) => writeMemory(a, v) });
  const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, "0");
  const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, "0");

  function startMachineCode(at, from) {
    cpu.pc = at;
    cpu.push((RETURN_TRAP - 1) >> 8); cpu.push((RETURN_TRAP - 1) & 0xff);
    machine = { from };
    coutCommand = null;
    mode = "running";
  }
  // The end of a ROM routine: back to whoever called it.
  function returnFromRom() { const lo = cpu.pull(); cpu.pc = (((cpu.pull() << 8) | lo) + 1) & 0xffff; }
  // --- The & statement ------------------------------------------------------------
  // Applesoft's & runs a program's own routine through the page 3 vector at
  // $3F5 (a JMP there): A holds the character after the &, TXTPTR ($B8) points
  // at it in the tokenized program or direct line in RAM, and the routine reads
  // on from there with CHRGET, GETBYT and the rest (below), then returns; the
  // line goes on from wherever it left TXTPTR (Music Games' & TY,X).
  function ramLine(n) {
    let at = word16(0x67);
    for (let guard = 0; guard < 4096 && at >= 0x800 && at < 0xc000; guard++) {
      const link = word16(at);
      if (!link) return null;
      if (word16(at + 2) === n) return at;
      if (link <= at) return null;
      at = link;
    }
    return null;
  }
  function currentStatementRam() {
    const { code: lines, li, si } = statementAt;
    if (lines !== programCode) return null;
    const line = lines[li], start = line ? ramLine(line.n) : null;
    if (start === null) return null;
    let at = start + 4;
    for (let k = 0; k < si; k++) {
      let quoted = false;
      for (; ram[at]; at++) {
        if (ram[at] === 0x22) quoted = !quoted;
        else if (ram[at] === 0x3a && !quoted) { at++; break; }
      }
    }
    return at;
  }
  function programLiteralAddress(value) {
    let at = currentStatementRam();
    if (at === null) return undefined;
    let found;
    while (ram[at]) {
      if (ram[at++] !== 0x22) continue;
      const start = at;
      while (ram[at] && ram[at] !== 0x22) at++;
      if (at - start === value.length && value.split("").every((ch, i) => ram[start + i] === ch.charCodeAt(0))) found = start;
      if (ram[at]) at++;
    }
    return found;
  }
  function functionDefinitionAddress() {
    let at = currentStatementRam(), quoted = false;
    if (at === null) fail("SYNTAX");
    for (; ram[at]; at++) {
      if (ram[at] === 0x22) quoted = !quoted;
      else if (ram[at] === 0xd0 && !quoted) return at + 1;
    }
    fail("SYNTAX");
  }
  function ampersand(tokens, at) {
    const { code: lines, li, si } = statementAt;
    const line = lines[li], direct = lines !== programCode;
    const start = direct ? 0x200 : line ? ramLine(line.n) : null;
    if (start === null) fail("SYNTAX");
    // Which of the line's &s this is (in RAM the statement's & is token $AF;
    // one in a string, REM or DATA is the character).
    let nth = tokens.slice(0, at).filter((t) => t.type === "op" && t.value === "&").length;
    for (let k = 0; k < si; k++) {
      if (!/^(REM|DATA)\b/.test(line.statements[k])) nth += (line.statements[k].replace(/"[^"]*"?/g, "").match(/&/g) ?? []).length;
    }
    let amp = -1, quoted = false;
    for (let a = start + (direct ? 0 : 4); a < 0xc000 && ram[a] !== 0; a++) {
      if (ram[a] === 0x22) quoted = !quoted;
      else if (ram[a] === 0xaf && !quoted && nth-- === 0) { amp = a; break; }
    }
    if (amp < 0) fail("SYNTAX");
    setWord(0xb8, amp);
    romChrget(true);                        // the character after it, in A
    startMachineCode(0x3f5, "basic");
    machine.amp = { direct, code: lines };
  }
  // Back from the routine: on from TXTPTR, at a ":" (the statement after it)
  // or a line's 0 (the line after that one), as NEWSTT went on; anything else
  // there is ?SYNTAX ERROR. The line is the one TXTPTR is in, found along the
  // links again: the routine may have moved TXTPTR to another line, or moved
  // the program (Ten Little Robots' & LOMEM: moves it up to $6000).
  function ampersandDone(amp) {
    const at = word16(0xb8);
    if (amp.direct && at >= 0x200 && at < 0x300) {
      if (ram[at] === 0) { code = amp.code; pc = { li: 1, si: 0 }; return; }
      if (ram[at] !== 0x3a) fail("SYNTAX");
      let si = 0, quoted = false;
      for (let a = 0x200; a <= at; a++) {
        if (ram[a] === 0x22) quoted = !quoted;
        else if (ram[a] === 0x3a && !quoted) si++;
      }
      code = amp.code; pc = { li: 0, si };
      return;
    }
    let line = null;
    for (let l = word16(0x67), guard = 0; guard < 4096 && l >= 0x800 && l < 0xc000; guard++) {
      const link = word16(l);
      if (!link || link <= l) break;
      if (at >= l + 4 && at < link) { line = l; break; }
      l = link;
    }
    const li = line === null ? -1 : programCode.findIndex((c) => c.n === word16(line + 2));
    if (li < 0) fail("SYNTAX");
    if (ram[at] === 0) { pc = { li: li + 1, si: 0 }; return; }
    if (ram[at] !== 0x3a) fail("SYNTAX");
    let si = 0, quoted = false;
    for (let a = line + 4; a <= at; a++) {
      if (ram[a] === 0x22) quoted = !quoted;
      else if (ram[a] === 0x3a && !quoted) si++;
    }
    code = programCode; pc = { li, si };
  }
  // CHRGET ($B1) and CHRGOT ($B7), which Applesoft copies into page zero:
  // the character at TXTPTR, CHRGET stepping on to it first, blanks skipped;
  // carry clear for a digit, Z set for ":" or the line's 0.
  function romChrget(advance) {
    let at = word16(0xb8);
    for (;;) {
      if (advance) setWord(0xb8, at = (at + 1) & 0xffff);
      const c = readMemory(at);
      if (c === 0x20) { advance = true; continue; }
      cpu.a = c;
      if (c >= 0x3a) setNZC((c - 0x3a) & 0xff, 1);          // CMP #':' ; BCS
      else setNZC(c, ((c - 0x30) & 0xff) >= 0xd0 ? 1 : 0);  // SEC ; SBC #'0' ; SEC ; SBC #$D0
      return;
    }
  }
  // GETBYT ($E6F8): the expression at TXTPTR, by this BASIC's rules and
  // variables, a number 0-255 into X; TXTPTR after it, then CHRGOT.
  function romGetbyt() {
    const v = expressionAtTxtptr();
    if (typeof v !== "number") fail("TYPE MISMATCH");
    if (v < 0 || v >= 256) fail("ILLEGAL QUANTITY");
    cpu.x = Math.floor(v);
    romChrget(false);
  }
  // The expression at TXTPTR, by this BASIC's rules and variables; TXTPTR after it.
  function expressionAtTxtptr() {
    const from = word16(0xb8);
    let text = "", quoted = false;
    const after = [];                       // each character's address after it
    for (let a = from; a < 0xc000 && ram[a] !== 0 && (quoted || ram[a] !== 0x3a); a++) {
      if (ram[a] === 0x22) quoted = !quoted;
      const piece = ram[a] >= 0x80 ? ` ${APPLESOFT_TOKENS[ram[a] - 0x80] ?? ""} ` : String.fromCharCode(ram[a]);
      for (let k = 0; k < piece.length; k++) after.push(a + 1);
      text += piece;
    }
    // Only as much as reads as BASIC: what follows the expression may not.
    let tokens = null;
    for (let n = text.length; tokens === null; n--) {
      try { tokens = tokenize(text.slice(0, n)); } catch (e) { if (!(e instanceof BasicError) || n <= 1) throw e; }
    }
    const p = parser(tokens, 0);
    const v = p.expression();
    setWord(0xb8, p.i ? after[tokens[p.i - 1].end - 1] : from);
    return v;
  }
  // FIN ($EC4A): ASCII number at TXTPTR (spaces skipped, as CHRGET does) into FAC.
  function romFin() {
    let at = word16(0xb8), s = "";
    const skip = () => { while (readMemory(at) === 0x20) at = (at + 1) & 0xffff; };
    skip();
    const first = readMemory(at);
    if (first === 0x2b || first === 0x2d) { s += String.fromCharCode(first); at = (at + 1) & 0xffff; skip(); }
    let digits = false, dot = false;
    for (;;) {
      const c = readMemory(at);
      if (c === 0x20) { at = (at + 1) & 0xffff; continue; }
      if (c >= 0x30 && c <= 0x39) { s += String.fromCharCode(c); digits = true; at = (at + 1) & 0xffff; continue; }
      if (c === 0x2e && !dot) { s += "."; dot = true; at = (at + 1) & 0xffff; continue; }
      // E only in capitals, as the ROM; an E with no digits after it is E0.
      if (digits && c === 0x45) {
        s += "E"; at = (at + 1) & 0xffff; skip();
        const sg = readMemory(at);
        if (sg === 0x2b || sg === 0x2d) { s += String.fromCharCode(sg); at = (at + 1) & 0xffff; skip(); }
        let exp = "";
        while (readMemory(at) === 0x20 || (readMemory(at) >= 0x30 && readMemory(at) <= 0x39)) {
          if (readMemory(at) !== 0x20) exp += String.fromCharCode(readMemory(at));
          at = (at + 1) & 0xffff;
        }
        s += exp || "0";
      }
      break;
    }
    setWord(0xb8, at);
    const v = digits ? Number(s) : 0;
    const fac = facBytes(v) ?? fail("OVERFLOW");
    fac.forEach((b, k) => { ram[0x9d + k] = b; });
    ram[0xac] = 0;
    cpu.a = ram[0xa2];
    setNZC(cpu.a, cpu.a ? 0 : 1);
  }
  // FRMNUM ($DD67): the numeric expression at TXTPTR into FAC, as GETBYT reads it.
  function romFrmnum() {
    const v = expressionAtTxtptr();
    if (typeof v !== "number") fail("TYPE MISMATCH");
    const fac = facBytes(v) ?? fail("OVERFLOW");
    fac.forEach((b, k) => { ram[0x9d + k] = b; });
    ram[0xac] = 0;
    romChrget(false);
  }
  // An Applesoft function done by the ROM's own routine (floating-point.js):
  // the number into FAC, the routine, and what it left. RND's answer is its
  // new seed ($C9-$CD), as stored and rounded.
  function romFunction(at, v) {
    const saved = [cpu.a, cpu.x, cpu.y, cpu.p];
    (facBytes(v) ?? fail("OVERFLOW")).forEach((b, k) => { ram[0x9d + k] = b; });
    ram[0xac] = 0;
    ROUTINES.get(at)();
    [cpu.a, cpu.x, cpu.y, cpu.p] = saved;
    if (!ram[0xc9]) return 0;
    const mantissa = (((ram[0xca] | 0x80) << 24) | (ram[0xcb] << 16) | (ram[0xcc] << 8) | ram[0xcd]) >>> 0;
    return mantissa * 2 ** (ram[0xc9] - 160);
  }
  // GETADR ($E752): FAC to a 16-bit number in LINNUM ($50, $51), through QINT.
  function romGetadr() {
    if (ram[0x9d] >= 0x91) fail("ILLEGAL QUANTITY");
    ROUTINES.get(0xebf2)();
    cpu.a = ram[0xa0]; cpu.y = ram[0xa1];
    ram[0x50] = cpu.y; ram[0x51] = cpu.a;
    setNZC(cpu.y, cpu.p & 1);
  }
  // BLTU's copying loop, from $D3C3: (HIGHTR $96),Y to (HIGHDS $94),Y, Y bytes
  // down to 0, then a page down, X pages in all.
  function romBltu() {
    let x = cpu.x, y = cpu.y, last = 0;
    const copy = () => { last = readMemory((word16(0x96) + y) & 0xffff); writeMemory((word16(0x94) + y) & 0xffff, last); };
    for (;;) {
      copy(); y = (y - 1) & 255;
      if (y) continue;
      copy(); ram[0x97] = (ram[0x97] - 1) & 255; ram[0x95] = (ram[0x95] - 1) & 255;
      x = (x - 1) & 255;
      if (!x) break;
      y = 255;
    }
    cpu.a = last; cpu.x = 0; cpu.y = 0; setNZC(0, cpu.p & 1);   // A the last byte copied
  }
  // CLEARC ($D66C), CLEAR's work: no variables, strings from HIMEM, DATA from
  // the start, the stack (FOR and GOSUB with it) back to $F8.
  function romClear() {
    setWord(0x6f, word16(0x73));
    setWord(0x6b, word16(0x69)); setWord(0x6d, word16(0x69));
    setWord(0x7d, (word16(0x67) - 1) & 0xffff);
    ram[0x52] = 0x55; ram[0x7a] = 0; ram[0x14] = 0;
    variables = new Map(); loops = []; calls = []; dataNext = 0;
    const lo = cpu.pull(), hi = cpu.pull();               // PLA: TAY: PLA: LDX #$F8: TXS: PHA: TYA: PHA
    cpu.s = 0xf8; cpu.push(hi); cpu.push(lo);
    cpu.x = 0xf8; cpu.y = lo; cpu.a = 0; setNZC(0, cpu.p & 1);
  }
  // SYNCHR ($DEC0): the character at TXTPTR must be A, then CHRGET.
  function romSynchr(c) {
    cpu.a = c; cpu.y = 0;
    if (readMemory(word16(0xb8)) !== c) fail("SYNTAX");
    romChrget(true);
  }
  function leaveMachineCode() {
    const from = machine?.from, amp = machine?.amp;
    machine = null;
    if (amp) ampersandDone(amp);
    if (from === "monitor") { mode = "ready"; restartCrdo = true; newline(); execSoon(); } // back to MONZ -> GETLNZ's CROUT
    else if (from === "dos") { mode = "ready"; restartCrdo = true; freshLine(); execSoon(); }
  }
  // Out of machine code to the Monitor or to BASIC's prompt, the program stopped.
  function toMonitor() { monitor = true; stop(); }   // the Monitor's own return, not RESTART's
  // $E000 and $E003 are Applesoft's cold and warm starts; $3D0 and $3D3 are
  // DOS's, back to whichever BASIC was in use.
  function toBasic(cold, applesoft = true) {
    monitor = false;
    if (applesoft) dialect = "fp";
    if (cold && applesoft) newline();                // AppleWin: E000G gives two empty rows
    stop();                                          // RESTART's CRDO, at the new prompt
    if (cold) { scratch(); setVideo("0"); speed = 255; }   // a cold start, unlike NEW, starts NORMAL at full speed
  }
  // A stop in machine code, as the ROM's BRK showed it: the address BRK
  // pushed (two past it) and the registers, kept where the Monitor keeps them
  // ($45-$49, PC at $3A) for Ctrl-E and L; P as BRK pushed it, B set.
  function brk(at, p = cpu.p) {
    newline();                                      // $FA59 -> PRA1 ($FD96): unconditional CROUT before address
    [cpu.a, cpu.x, cpu.y, p, cpu.s].forEach((v, k) => { ram[0x45 + k] = v; });
    ram[0x3a] = at & 255; ram[0x3b] = at >> 8;
    write(`${hex4(at)}-   ${registers()}\n`, "0");
    bell();
    toMonitor();
  }
  // COUT: a character with the high bit set prints as INVFLG ($32) says;
  // without it, it goes on the screen as it is (inverse or flashing).
  // DOS's output hook saw COUT too: a Ctrl-D at the start of a line begins a
  // command, gathered unseen until the return and then run, as a program's
  // PRINT D$ would (Mystery House sends BRUN ADVENTURE this way). Returns how
  // the machine code goes on: "jump" if BRUN went to new code (DOS JMPs to it,
  // never back), "left" if RUN went back to BASIC.
  let coutCommand = null, dosJumped = false;
  // A ROM routine's character out, as the ROM sent it: through COUT, so to
  // the program's own routine when CSW ($36/$37) points into its memory
  // (Robotwar draws its battlefield's text with one), else as COUT here.
  function userCsw() {
    const csw = ram[0x36] | (ram[0x37] << 8);
    if (csw >= 0x200 && csw < 0x9d00) return csw;
    // DOS 3.3's $03EA reconnects CSW to $9EBD and keeps the program's hook at $AA53.
    if (csw === 0x9ebd && ram[0x3ea] === 0x4c && ram[0x3eb] === 0x51 && ram[0x3ec] === 0xa8) {
      const dos = ram[0xaa53] | (ram[0xaa54] << 8);
      if (dos >= 0x200 && dos < 0x9d00) return dos;
    }
    return 0;
  }
  function output(a) {
    const csw = userCsw();
    if (!csw) return cout(a);
    const pc = cpu.pc;
    cpu.a = a; cpu.push((OUTPUT_TRAP - 1) >> 8); cpu.push((OUTPUT_TRAP - 1) & 0xff); cpu.pc = csw;
    for (let steps = 0; cpu.pc !== OUTPUT_TRAP && steps < 500000; steps++) {
      const routine = ROUTINES.get(cpu.pc);
      if (routine) { if (routine() !== "jump") returnFromRom(); tick(20); continue; }
      if (cpu.pc >= 0xc000) break;
      tick(cpu.step());
    }
    cpu.pc = pc;
  }
  function cout(a) {
    const c = a & 0x7f;
    if (coutCommand !== null) {
      if (c !== 0x0d) { coutCommand += String.fromCharCode(c); return; }
      const line = coutCommand.toUpperCase();
      coutCommand = null;
      dosJumped = false;
      reading = null;                      // any DOS command, an empty one too, ends READ
      if (line.trim() && !command(line, true)) fail("SYNTAX ERROR");
      if (!machine) return "left";
      if (dosJumped) { dosJumped = false; return "jump"; }
      return;
    }
    if (c === 0x04 && cx === 0) { coutCommand = ""; return; }
    if (a >= 0x80 && c < 0x20) {
      // A booted disk's own code has CH and CV for its cursor: the ROM's return,
      // backspace (CH - 1, or WNDWDTH from the left edge) and line feed on those.
      if (c === 0x0d) { if (diskOwnsRam()) { setCh(0); monitorLF(ram[0x25] + 1); } else newline(); }
      else if (c === 0x07) bell();
      else if (c === 0x08) { if (diskOwnsRam()) { ram[0x24] = ram[0x24] > 0 ? ram[0x24] - 1 : windowWidth(); cx = Math.min(ram[0x24], WIDTH); } else if (cx > 0) cx--; }
      else if (c === 0x0a) { if (diskOwnsRam()) monitorLF(ram[0x25] + 1); else lineDown(); }
      return;
    }
    log(String.fromCharCode(c));
    const bash = ram[0x29];
    // Machine code's character goes where the ROM's COUT1 put it (below): a
    // booted disk's own code keeps CH, CV and BASL itself, on either text page
    // (Pac-Man's menu is on page 2); other code's cursor is ours.
    if (machine && ((bash >= 0x08 && bash <= 0x0b) || (diskOwnsRam() && bash >= 0x04 && bash <= 0x07))) { coutRaw(a, c); return; }
    if (a < 0x80) { putChar(a); return; }
    putChar(encode(String.fromCharCode(c), coutAttr()));
  }
  // Machine code's character, as the ROM's COUT1 left it: at (BASL),Y with
  // Y = CH, then CH + 1; at the window's right edge a return (CH = 0, CV + 1,
  // the window scrolling at the bottom) and VTABZ, which is page 1's row plus
  // WNDLFT whatever page the program prints on, as the ROM's BASCALC had it.
  function coutRaw(a, c) {
    ram[(word16(0x28) + ram[0x24]) & 0xffff] = a < 0x80 ? a : encode(String.fromCharCode(c), coutAttr());
    ram[0x24] = (ram[0x24] + 1) & 0xff;
    if (ram[0x24] >= windowWidth()) {
      ram[0x24] = 0;
      let cv = ram[0x25] + 1;
      const bottom = Math.min(ram[35] || ROWS, ROWS);
      if (cv >= bottom) { cv = bottom - 1; scrollWindow(); }
      ram[0x25] = cv;
      const at = textRow(cv);
      ram[0x28] = ((at & 0xff) + ram[0x20]) & 0xff; ram[0x29] = at >> 8;
    }
    cx = Math.min(ram[0x24], WIDTH);
    cy = Math.min(ram[0x25], ROWS - 1);
    gfxVersion++;
  }
  const setBase = (row) => { const a = textRow(row); ram[0x28] = a & 0xff; ram[0x29] = a >> 8; };
  const vtabz = (row) => {
    const a = textRow(row % ROWS);
    ram[0x28] = ((a & 0xff) + ram[0x20]) & 0xff;
    ram[0x29] = a >> 8;
    cpu.a = ram[0x28];
  };
  // While DOS is READing a file, its input hook gives machine code the file's
  // characters, not keys, and nothing is echoed (NOMON).
  function waitForKey() {
    if (reading) { cpu.a = (fileChar() ?? endOfData()).charCodeAt(0) | 0x80; returnFromRom(); return; }
    if (kbd & 0x80) { cpu.a = kbd; kbd &= 0x7f; returnFromRom(); return; }
    machineWait = "key"; mode = "get";
  }
  let lineStart = 0;
  function getLine(prompt, startX = 0) {
    lineStart = startX;
    if (reading) {
      const text = fileLine().slice(0, 255 - lineStart);
      for (let k = 0; k < text.length; k++) ram[0x200 + lineStart + k] = text.charCodeAt(k) | 0x80;
      ram[0x200 + lineStart + text.length] = 0x8d;
      cpu.x = lineStart + text.length; cpu.a = 0x8d;         // and the return in A, as GETLN left it
      returnFromRom();
      return;
    }
    inputPrompt = ram[0x33] >= 0xa0 && prompt ? String.fromCharCode(ram[0x33] & 0x7f) : "";
    machineWait = "line"; mode = "input";
  }
  function hiresDots(dots) { const c = ram[0xe4], page = hiresPage(); for (const [x, y] of dots) if (x < 280 && y < 192) hplot(page, x, y, c); gfxVersion++; }
  function loresBlock(x, y, c) {
    if (x > 39 || y > 47) return;
    const a = textRow(y >> 1) + x;
    ram[a] = y & 1 ? (ram[a] & 0x0f) | (c << 4) : (ram[a] & 0xf0) | c;
    gfxVersion++;
  }
  // Each returns, as the routine's RTS did, unless it says otherwise.
  const word16 = (a) => ram[a] | (ram[a + 1] << 8);
  const setWord = (a, v) => { ram[a] = v & 255; ram[a + 1] = (v >> 8) & 255; };
  function nxtA1() {
    const reached = word16(0x3c) >= word16(0x3e);
    setWord(0x3c, word16(0x3c) + 1);
    cpu.p = reached ? cpu.p | 1 : cpu.p & ~1;
    return reached;
  }
  function nxtA4() { setWord(0x42, word16(0x42) + 1); return nxtA1(); }
  // The Monitor's instruction formats by addressing mode (the low two bits
  // are the length less one), checked against the II+ ROM for all 256 opcodes.
  const INSDS_FORMAT = { imp: 0x00, acc: 0x00, imm: 0x21, zp: 0x81, zpx: 0x91, zpy: 0x85, abs: 0x82, absx: 0x92,
    absy: 0x86, ind: 0x4a, izx: 0x59, izy: 0x4d, rel: 0x9d };
  // N and Z from v, carry c, as the ROM's last instructions left them.
  const setNZC = (v, c) => { cpu.p = (cpu.p & ~0x83) | (v & 0x80) | (v ? 0 : 0x02) | (c & 1); };
  const ROUTINES = new Map(Object.entries({
    // Monitor: text
    // COUT: JMP (CSW), to a program's own routine if it put one there.
    FDED: () => { const csw = userCsw(); if (csw) { cpu.pc = csw; return "jump"; } return cout(cpu.a); },
    FDF0: () => cout(cpu.a),                                                 // COUT1
    FE1F: () => {},                                                          // IIgs IDROUTINE (RTS with C unchanged on IIe)
    // MOVE: (A1),Y to (A4),Y, byte by byte, until A1 passes A2; NXTA4 and NXTA1
    // step them, carry set once A1 had reached A2.
    FE2C: () => { do writeMemory((word16(0x42) + cpu.y) & 0xffff, readMemory((word16(0x3c) + cpu.y) & 0xffff)); while (!nxtA4()); },
    FCB4: () => { nxtA4(); }, FCBA: () => { nxtA1(); },
    FD8E: () => cout(0x8d), FD8B: () => { clearToEol(); cout(0x8d); },      // CROUT, CROUT1
    // PRBYTE, PRHEX, PRNTAX, PRNTX: through COUT, so DOS takes them as part of
    // a command (Robotwar's BSAVE NAMES,A$xxxx,L$xxxx).
    FDDA: () => { for (const ch of hex2(cpu.a)) output(ch.charCodeAt(0) | 0x80); },
    FDE3: () => { output(hex2(cpu.a).charCodeAt(1) | 0x80); },
    F941: () => { for (const ch of hex2(cpu.a) + hex2(cpu.x)) output(ch.charCodeAt(0) | 0x80); },
    F944: () => { for (const ch of hex2(cpu.x)) output(ch.charCodeAt(0) | 0x80); },
    // STROUT: the text at (A,Y) to its 0 byte, out through COUT.
    DB3A: () => {
      const at = cpu.a + cpu.y * 256;
      let n = 0;
      while (n < 255 && readMemory((at + n) & 0xffff)) { output(readMemory((at + n) & 0xffff) | 0x80); n++; }
      cpu.a = n ? readMemory((at + n - 1) & 0xffff) & 0x7f : 0; cpu.x = 0; cpu.y = n; cpu.p = (cpu.p & ~0x82) | 0x02;
    },
    // The & statement's helpers (see ampersand): CHRGET, CHRGOT, GETBYT;
    // SYNCHR and CHKCLS, CHKOPN, CHKCOM for ")", "(" and ","; SYNERR.
    B1: () => romChrget(true), B7: () => romChrget(false), E6F8: romGetbyt,
    DEC0: () => romSynchr(cpu.a), DEB8: () => romSynchr(0x29), DEBB: () => romSynchr(0x28), DEBE: () => romSynchr(0x2c),
    DEC9: () => fail("SYNTAX"), E199: () => fail("ILLEGAL QUANTITY"),
    // FRMNUM, GETADR, BLTU's loop and CLEAR, for Ten Little Robots' & LOMEM:.
    DD67: romFrmnum, E752: romGetadr, EC4A: romFin, D3C3: romBltu, D66C: romClear,
    // Applesoft's error handler: X is the message's offset in its table.
    D412: () => fail(Object.keys(ERROR_CODES).find((k) => ERROR_CODES[k] === cpu.x && cpu.x >= 16 || k === "NEXT WITHOUT FOR" && cpu.x === 0) ?? "SYNTAX"),
    // DRAW: the shape at (X,Y), turned A, from the last point, SCALE at $E7.
    F601: () => {
      const page = hiresPage(), c = ram[0xe4];
      const drawing = shapeAt(cpu.x + 256 * cpu.y, lastPoint(), cpu.a, ram[0xe7]);
      for (const [x, y] of drawing.dots) hplot(page, x, y, c);
      setHiresPosition(drawing.end);
      gfxVersion++;
    },
    F65D: () => {
      const drawing = shapeAt(cpu.x + 256 * cpu.y, lastPoint(), cpu.a, ram[0xe7]);
      for (const [x, y] of drawing.dots) hflip(hiresPage(), x, y);
      setHiresPosition(drawing.end);
      gfxVersion++;
    },
    F948: () => { write("   ", coutAttr()); cpu.x = 0; cpu.a = 0xa0; },  // PRBLNK: 3 blanks
    F94A: () => { write(" ".repeat(cpu.x || 256), coutAttr()); cpu.x = 0; cpu.a = 0xa0; }, // PRBL2: X blanks
    // HOME: a booted disk's own code has CH and CV for itself, and the ROM's
    // HOME put WNDTOP in CV, 0 in CH and BASL at the top row before clearing.
    FC58: () => { if (diskOwnsRam()) { ram[0x25] = ram[0x22]; ram[0x24] = 0; vtabz(ram[0x22]); } clearScreen(); clear(); },
    FC42: clearToEnd, FC9C: clearToEol,                                      // CLREOP, CLREOL
    // CR ($FC62: CH = 0, then LF), LF ($FC66: CV + 1, then $FC68) and $FC68:
    // CV below WNDBTM is VTAB'd to, else CV goes back a row and the window
    // scrolls. CH and CV are read as the program left them (plain RAM to a
    // booted disk's own code: Snake Byte's prints call $FC68).
    FC62: () => { setCh(0); monitorLF(readMemory(37) + 1); },
    FC66: () => monitorLF(readMemory(37) + 1),
    FC68: () => monitorLF(readMemory(37)),
    F818: () => {},                                                         // PLOT1's RTS (Conan calls it)
    FF4A: () => { ram[0x45] = cpu.a; ram[0x46] = cpu.x; ram[0x47] = cpu.y; ram[0x48] = cpu.p; ram[0x49] = cpu.s; cpu.p &= ~0x08; }, // SAVE
    FF3F: () => { cpu.a = ram[0x45]; cpu.x = ram[0x46]; cpu.y = ram[0x47]; cpu.p = ram[0x48] | 0x30; }, // RESTORE
    FC22: () => { const r = readMemory(37); cy = Math.min(r, ROWS - 1); vtabz(r); }, FC24: () => vtabz(cpu.a), FB5B: () => { cy = Math.min(cpu.a, ROWS - 1); vtabz(cpu.a); }, // VTAB, VTABZ, TABV
    FBC1: () => setBase(cpu.a % ROWS),                                      // BASCALC
    FE80: () => { ram[0x32] = 0x3f; }, FE84: () => { ram[0x32] = 0xff; },   // SETINV, SETNORM
    FE89: () => { ram[0x38] = 0x1b; ram[0x39] = 0xfd; ram[0x3e] = 0; cpu.a = 0xfd; cpu.x = 0x38; cpu.y = 0x1b; }, // SETKBD
    FE93: () => { ram[0x36] = 0xf0; ram[0x37] = 0xfd; ram[0x3e] = 0; cpu.a = 0xfd; cpu.x = 0x36; cpu.y = 0xf0; }, // SETVID
    FF58: () => {},                                                         // IORTS: a bare RTS, called to find the slot
    // The Disk II's boot ROM in slot 6 (below): boot, and read a sector.
    C600: () => { bootSlot6(); return "jump"; }, C65C: () => { readSector(); return "jump"; },
    FB2F: textMode, FB39: textMode, FB40: grMode,                           // INIT, SETTXT, SETGR
    // SETTXT past its $C051: the full window, the cursor to the bottom, the
    // display left as it is (Ten Little Robots calls it under its graphics).
    FB3C: () => { ram[32] = 0; ram[33] = WIDTH; ram[34] = 0; ram[35] = ROWS; ram[37] = 23; cy = 23; vtabz(23); cpu.a = 23; },
    FB4B: () => { ram[32] = 0; ram[33] = WIDTH; ram[34] = cpu.a; ram[35] = ROWS; ram[37] = 23; cy = 23; vtabz(23); cpu.a = 23; }, // SETWND
    FB6F: () => { cpu.a = ram[0x3f3] ^ 0xa5; ram[0x3f4] = cpu.a; },        // SETPWRC: the reset vector's check byte
    // RESET, as code reaches it with JMP ($FFFC) (Montezuma's Revenge, to start
    // the code it has put at $0000): SETNORM, INIT, the keyboard's strobe
    // cleared and a beep, then on through SOFTEV ($3F2) if PWREDUP ($3F4) is
    // its high byte EOR $A5 ($E000 there made $E003, as the ROM did), else the
    // power-up boot.
    FA62: () => {
      cpu.p &= ~0x08;
      ram[0x32] = 0xff; textMode(); kbd &= 0x7f; bell();
      if ((ram[0x3f3] ^ 0xa5) !== ram[0x3f4]) {
        if (!bootDisk()) toBasic(true);
        return "left";
      }
      if (ram[0x3f2] === 0 && ram[0x3f3] === 0xe0) ram[0x3f2] = 3;
      cpu.pc = ram[0x3f2] | (ram[0x3f3] << 8);
      return "jump";
    },
    FB1E: () => {                                                           // PREAD: paddle X's count in Y
      io(0xc070);                                                           // start the timers, then 11 cycles a step
      const v = Math.max(0, Math.min(255, Math.round(paddles().paddle[cpu.x & 3] ?? 0)));
      cpu.y = v; cpu.a = v === 255 ? 0x80 : 0;
      tick(12 + 11 * v);
    },
    FF3A: bell, FBDD: bell,                                                 // BELL, BELL1
    FCA8: () => {                                                           // WAIT: A decides how long
      const a = cpu.a || 256;
      tick((26 + 27 * a + 5 * a * a) / 2);
      cpu.a = 0;
      cpu.p = (cpu.p & ~0x80) | 0x03;                    // as its last SBC left them: Z and C set, N clear (Karateka's seek branches on Z)
    },
    // Monitor: the keyboard. These wait for a key or a line, then return.
    FD0C: () => { waitForKey(); return "wait"; }, FD1B: () => { waitForKey(); return "wait"; }, // RDKEY, KEYIN
    FD35: () => { waitForKey(); return "wait"; },                           // RDCHAR
    FD6A: () => { getLine(true); return "wait"; }, FD6F: () => { getLine(false); return "wait"; }, // GETLN, GETLN1
    FD75: () => { getLine(false, cpu.x); return "wait"; },                   // NXTCHAR (GETLN from X)
    FD67: () => { newline(); getLine(true); return "wait"; },               // GETLNZ
    // Monitor: lo-res graphics, the colour byte at $30
    F800: () => loresBlock(cpu.y, cpu.a, ram[0x30] & 15),                  // PLOT: Y across, A down
    F819: () => { for (let x = cpu.y; x <= ram[0x2c]; x++) loresBlock(x, cpu.a, ram[0x30] & 15); }, // HLINE to $2C
    F828: () => { for (let y = cpu.a; y <= ram[0x2d]; y++) loresBlock(cpu.y, y, ram[0x30] & 15); }, // VLINE to $2D
    F832: () => { for (let y = 0; y < 48; y++) for (let x = 0; x < 40; x++) loresBlock(x, y, 0); }, // CLRSCR
    F836: () => { for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) loresBlock(x, y, 0); }, // CLRTOP
    F864: () => { ram[0x30] = (cpu.a & 15) * 17; },                        // SETCOL
    // SCRN's end, jumped into for a byte's top nibble (Star Dance): LSR x4, AND #$0F.
    F87B: () => { const c = (cpu.a >> 3) & 1; cpu.a >>= 4; setNZC(cpu.a, c); },
    F87F: () => { cpu.a &= 0x0f; setNZC(cpu.a, cpu.p & 1); },
    // INSDS2: the opcode in A's format in $2E and length less one in $2F, as
    // the Monitor's disassembler had them (Robotwar relocates its code by
    // them). Undocumented opcodes are 1 byte, format 0, as the ROM said.
    F88E: () => {
      const o = opcode(cpu.a);
      const format = o ? INSDS_FORMAT[o.mode] : 0;
      ram[0x2e] = format; ram[0x2f] = format & 3;
      cpu.y = 0;
    },
    F871: () => {                                                           // SCRN: the colour in A
      const a = textRow((cpu.a >> 1) % ROWS) + (cpu.y % 40), odd = cpu.a & 1;
      cpu.a = ram[a];
      if (odd) ROUTINES.get(0xf87b)(); else { setNZC(cpu.a, 0); ROUTINES.get(0xf87f)(); } // LSR x4, or AND #$0F, with their flags
    },
    // Applesoft: hi-res graphics, HCOLOR='s byte at $E4, the page at $E6
    F3E2: () => { setHpage(1); hgrMode(1); }, F3D8: () => { setHpage(2); hgrMode(2); }, // HGR, HGR2
    F3F2: () => { const a = hiresRow(0, hiresPage()); ram.fill(0, a, a + 0x2000); gfxVersion++; }, // HCLR
    // The ROM's fill entered with the fill byte in A (Transylvania calls it
    // so): the page at $E6, every byte A - or, when A's bits 6 and 5 differ,
    // A and its low seven bits flipped in turn (the ROM's $F47E, run for each
    // byte). It leaves $1A = 0, $1B the page's end, $1C = A, A = 0 and Y = 0.
    F3F4: () => {
      const fill = cpu.a, page = hiresPage(), at = hiresRow(0, page);
      const flip = ((fill >> 6) & 1) !== ((fill >> 5) & 1);
      for (let i = 0; i < 0x2000; i++) ram[at + i] = flip && (i & 1) ? fill ^ 0x7f : fill;
      ram[0x1a] = 0; ram[0x1b] = ((at >> 8) + 0x20) & 0xff; ram[0x1c] = fill;
      cpu.a = 0; cpu.y = 0; setNZC(0, cpu.p & 1);
      gfxVersion++;
    },
    F3F6: () => { const c = ram[0xe4], page = hiresPage(); for (let y = 0; y < 192; y++) for (let x = 0; x < 280; x++) hplot(page, x, y, c); gfxVersion++; }, // BKGND
    F411: () => { hposn([cpu.x | (cpu.y << 8), cpu.a]); },                 // HPOSN: X, Y = x; A = y
    F457: () => { hposn([cpu.x | (cpu.y << 8), cpu.a]); hiresDots([lastPoint()]); cpu.a = hposnByte(); }, // HPLOT
    F53A: () => {                                                           // HLIN: to A, X = x; Y = y
      const to = [cpu.a | (cpu.x << 8), cpu.y];
      hiresDots(lineDots(lastPoint(), to));
      hposn(to);
      cpu.a = hposnByte(); cpu.x = 0;
    },
    F6EC: () => { if (cpu.x < 8) setHcolor(cpu.x); },        // HCOLOR= from X
    F6F0: () => { cpu.a = HCOLOR_BYTES[cpu.x & 7]; ram[0xe4] = cpu.a; },   // the same, X already checked
    // SETPTRS: TXTPTR to the program's start, then CLEAR: FRETOP from MEMSIZ,
    // ARYTAB and STREND from VARTAB, DATA from the start, the stack reset to
    // $F8 under the caller's return, A = 0. DOS calls it before running a
    // program in RAM (runRamProgram).
    D665: () => {
      const before = (word16(0x67) - 1) & 0xffff;
      setWord(0xb8, before); setWord(0x7d, before);
      setWord(0x6f, word16(0x73)); setWord(0x6b, word16(0x69)); setWord(0x6d, word16(0x69));
      variables = new Map(); loops = []; calls = [];
      const lo = cpu.pull(), hi = cpu.pull();
      cpu.s = 0xf8; cpu.push(hi); cpu.push(lo);
      cpu.a = 0; cpu.p = (cpu.p & ~0x80) | 0x02;
    },
    // Leaving: to the Monitor, or back to BASIC.
    FF59: () => { toMonitor(); return "left"; }, FF69: () => { toMonitor(); return "left"; }, // OLDRST, MONZ
    FF65: () => { bell(); toMonitor(); return "left"; },                    // MON
    "3D0": () => { toBasic(false, false); return "left"; }, "3D3": () => { toBasic(false, false); return "left"; },
    E003: () => { toBasic(false); return "left"; }, E000: () => { toBasic(true); return "left"; },
  }).map(([a, fn]) => [parseInt(a, 16), fn]));
  // Applesoft's floating point ($E2F2-$EFF1), for programs that call it.
  for (const [at, routine] of floatingPoint(cpu, ram, readMemory, writeMemory, output)) ROUTINES.set(at, routine);

  // --- The Disk II's boot ROM (slot 6) ------------------------------------------
  // Done here, not as Apple's 256 bytes, but keeping to what boot code relied
  // on: $C600 builds the 6-and-2 table at $36C-$3D5 (a nibble's 6 bits at
  // $2D6 + nibble), puts the slot times 16 in $2B and X, starts the motor,
  // brings the head to track 0, and reads track 0, sector 0 to $800. $C65C
  // reads sector $3D of track $41 (the address field's volume, track and sector,
  // not its checksum) into ($26): the 86 nibbles of 2-bit pieces
  // into $355 down to $300, the 256 others into the buffer and a checksum (not
  // the $DE $AA after it), then puts the pieces back on. Then, as the ROM's end
  // did, it adds one to $27 and to $3D, reads again while $3D is below the
  // byte at $800, and jumps to $801.
  // The bytes at $C601-$C607 and $C6FF are the ones that told ProDOS this
  // was a 16-sector Disk II; $C600-$C607 is the ROM's first instructions,
  // LDX #$20, LDY #$00, LDX #$03, STX $3C. Apple Pascal also adds up the 256
  // bytes and takes a sum under 256 for an empty slot (Apple Stellar
  // Invaders); the opcodes put this one over.
  const SLOT6_ID = { 0x00: 0xa2, 0x01: 0x20, 0x02: 0xa0, 0x03: 0x00, 0x04: 0xa2, 0x05: 0x03, 0x06: 0x86, 0x07: 0x3c, 0xff: 0x00 };
  const DISK_NIBBLES = [];       // the 64 nibbles: a top bit, no two 0s in a row
  for (let v = 0x96; v < 0x100; v++) {   // but once, two 1s together below it
    const b = v.toString(2);
    if ((b.match(/(?=00)/g) ?? []).length <= 1 && /11/.test(b.slice(1)) && v !== 0xaa && v !== 0xd5) DISK_NIBBLES.push(v);
  }
  function bootSlot6() {
    DISK_NIBBLES.forEach((v, i) => { ram[0x2d6 + v] = i; });
    ram[0x2b] = 0x60; cpu.x = 0x60;
    drive.recalibrate();
    ram[0x26] = 0; ram[0x27] = 0x08; ram[0x3d] = 0; ram[0x41] = 0;
    readSector();
  }
  function readSector() {
    const next = () => { const n = drive.nibble(); tick(n.cycles); return n.value; };
    const pair = () => { const a = next(); return ((a << 1) | 1) & next(); };
    // The prologue D5 AA and then b; false if another third byte came.
    const prologue = (b) => {
      for (let tries = 0; tries < 8000; tries++) {
        if (next() !== 0xd5) continue;
        if (next() !== 0xaa) continue;
        return next() === b;
      }
      return false;
    };
    for (let tries = 0; tries < 64; tries++) {
      if (!prologue(0x96)) continue;
      // Three pairs, as the ROM's LDY #3 loop read them: no checksum after
      // (Frogger's address field has none; its data field follows at once).
      pair();                                         // volume
      const track = pair(), sector = pair();
      ram[0x40] = track;
      if (sector !== ram[0x3d] || track !== ram[0x41]) continue;
      if (!prologue(0xad)) continue;
      let x = 0;
      for (let i = 0x55; i >= 0; i--) { x ^= ram[0x2d6 + next()]; ram[0x300 + i] = x; }
      const buffer = ram[0x26] | (ram[0x27] << 8);
      for (let i = 0; i < 256; i++) { x ^= ram[0x2d6 + next()]; writeMemory((buffer + i) & 0xffff, x); }
      // The checksum, and nothing after it: the ROM never looked for the
      // $DE $AA that DOS ended a sector with (Math Man's has $FF $FF there).
      if ((x ^ ram[0x2d6 + next()]) !== 0) continue;
      for (let i = 0, k = 0x56; i < 256; i++) {
        if (--k < 0) k = 0x55;
        const at = (buffer + i) & 0xffff;
        let a = readMemory(at);
        for (let b = 0; b < 2; b++) { const c = ram[0x300 + k] & 1; ram[0x300 + k] >>= 1; a = ((a << 1) | c) & 0xff; }
        writeMemory(at, a);
      }
      ram[0x27] = (ram[0x27] + 1) & 0xff;
      ram[0x3d] = (ram[0x3d] + 1) & 0xff;
      cpu.x = ram[0x2b];
      if (ram[0x3d] < ram[0x800]) { tries = -1; continue; }
      // As the ROM left it: LDA $3D, CMP $800 (carry set: done), then LDX $2B
      // (Z and N from the slot times 16). Frogger's boot code looks at both.
      cpu.a = ram[0x3d];
      cpu.p = (cpu.p & ~0x83) | 0x01 | (cpu.x === 0 ? 0x02 : 0) | (cpu.x & 0x80);
      cpu.pc = 0x801;
      return;
    }
    cpu.pc = 0xc600;                                  // no such sector: the ROM kept on looking
  }

  // A DOS 3.3 disk booted from its bits: DOS, in RAM now, starts Applesoft
  // at $E000, and Applesoft's first prompt would have DOS give the greeting
  // command. With no Applesoft ROM here, DOS's commands take over: they read
  // the disk's standard sectors, and the command and the name are DOS's own,
  // as INIT left them in its RAM - $9E42, twice the command's number in DOS's
  // table (RUN, BRUN or EXEC), and the 30 characters at $AA75. False, and the
  // jump goes on to nowhere, if the disk's DOS isn't one to read like that.
  // DOS 3.2.1 (13 sectors, Robotwar) keeps its own layout: with $A9A2 zero it
  // RUNs the name at $A9B8 (its code at $9E16-$9E22 checks that, then JMP
  // $A476), copies 40 bytes of page 3 from $9E33 ($9E0D: LDA $9E33,X), takes
  // MAXFILES from $A9F4 to $A99A, builds its buffers at $A730, and has its
  // command names at $A7E0, as AppleWin ran it.
  function dosGreeting() {
    const dos32 = ram[0x9e22] === 0x4c && word16(0x9e23) === 0xa476 &&
      ram[0x9e0d] === 0xbd && word16(0x9e0e) === 0x9e33;
    if (dos32 && ram[0xa9a2] !== 0) return false;
    const verb = dos32 ? "RUN" : DOS_COMMANDS[ram[0x9e42] >> 1];
    const type = { RUN: "A", BRUN: "B", EXEC: "T" }[verb];
    if ((!dos32 && (ram[0x9e42] & 1)) || !type) return false;
    const fileName = dos32 ? 0xa9b8 : 0xaa75;
    const name = Array.from(ram.subarray(fileName, fileName + 30), (c) => String.fromCharCode(c & 0x7f)).join("").replace(/ +$/, "");
    let disk;
    try { disk = readDisk(wozToDsk(drive.disk).bytes); } catch { return false; }
    const file = disk.files.find((f) => f.name === name);
    if (!file || file.type !== type || (verb === "BRUN" && name.includes(","))) return false;   // BLOAD's options start at a comma
    inserted = disk;
    // What DOS does when Applesoft first asks for a line: its vectors on page
    // 3 from the image at $9E51, RESET to its warm start, $9DBF, and its file
    // buffers (below).
    if (dos32) {
      ram.copyWithin(0x3d0, 0x9e33, 0x9e5b);
      ram[0xa99a] = ram[0xa9f4];
    } else {
      ram.copyWithin(0x3d0, 0x9e51, 0x9e81);
      ram[0x3f2] = 0xbf; ram[0x3f3] = 0x9d; ram[0x3f4] = 0x9d ^ 0xa5;
    }
    const names = [];
    for (let a = dos32 ? 0xa7e0 : 0xa884, name = ""; a < 0xa984 && names.length < DOS_COMMANDS.length; a++) {
      name += String.fromCharCode(ram[a] & 0x7f);
      if (ram[a] & 0x80) { names.push(name); name = ""; }
    }
    dosNames = names.length === DOS_COMMANDS.length && names.every((n) => /^[ -_]+$/.test(n)) ? names : null;
    greeting = { verb, name, dos32 };
    // The buffers are the disk DOS's own code to build, at $A7D4 (SEC; LDA
    // $9D00; STA $40 ...): MAXFILES of them down from $9D00's address, their
    // pointers where the file manager looks. Montezuma's Revenge opens PBGAME
    // through DOS and needs them. Run as a subroutine, back to GREETING_TRAP.
    const build = [0x38, 0xad, 0x00, 0x9d, 0x85, 0x40];
    const builder = dos32 ? 0xa730 : 0xa7d4;
    if (build.every((v, k) => ram[builder + k] === v)) {
      cpu.push((GREETING_TRAP - 1) >> 8); cpu.push((GREETING_TRAP - 1) & 0xff);
      cpu.pc = builder;
    } else runGreeting();
    return true;
  }
  let greeting = null;
  function runGreeting() {
    if (!greeting.hooked && !greeting.dos32 && greeting.verb === "RUN" && ram[0xa42d] === 0x20 && word16(0xa42e) !== 0xa47a) {
      // A disk's DOS patched CMDRUN's JSR $A47A (Reader Rabbit sets TXTTAB=$5D01
      // at $B620 before jumping to $A47A); run its hook up to $A47A first.
      greeting.hooked = true;
      cpu.push((GREETING_TRAP - 1) >> 8); cpu.push((GREETING_TRAP - 1) & 0xff);
      cpu.pc = word16(0xa42e);
      return;
    }
    const { verb, name } = greeting;
    greeting = null;
    screenOp(() => { cx = Math.min(ram[36], WIDTH - 1); cy = Math.min(ram[37], ROWS - 1); });
    machine = null; machineWait = null;
    if (verb === "RUN") { loadInserted(name); start(); }
    // A booted disk's own program, though DOS ran it: CH and CV are its RAM.
    else if (verb === "BRUN") { startMachineCode(bload(name), "dos"); machine.disk = true; }
    else { mode = "ready"; execText(name); }
  }

  // NEWSTT ($D7D2) from machine code with TXTPTR just before the program:
  // DOS running the Applesoft program in RAM from its start (Dig Dug's RUNNER
  // and LOADER are tokenized BASIC that BRUN puts at $801; DOS's code at $A4FC
  // calls SETPTRS, then JMP NEWSTT). Its lines, read from TXTTAB along their
  // links, run here. False, and the jump stops there, if TXTPTR is elsewhere
  // or the lines don't hold together.
  function runRamProgram() {
    const txttab = word16(0x67);
    if (word16(0xb8) !== ((txttab - 1) & 0xffff)) return false;
    let at = txttab, last = -1;
    for (;;) {
      if (at + 4 > 0xc000) return false;
      const link = word16(at), n = word16(at + 2);
      if (link === 0) break;
      if (link <= at + 4 || link > 0xc000 || n <= last || n > 63999 || ram[link - 1] !== 0) return false;
      last = n; at = link;
    }
    const bytes = ram.slice(txttab, at + 2);
    const data = new Uint8Array(bytes.length + 2);
    data[0] = bytes.length & 0xff; data[1] = bytes.length >> 8; data.set(bytes, 2);
    dialect = "fp";
    variables = new Map();
    program.clear();
    for (const [n, text] of detokenizeApplesoft(data)) program.set(n, text);
    machine = null; machineWait = null;
    start();
    return true;
  }

  // Runs machine code until it returns, waits for the keyboard, leaves, or
  // the slice is up (with pace, 16 ms ahead of the clock; otherwise 100,000
  // cycles, about a tenth of a second). True when the slice may go on.
  function runMachineCode(paceUntil, sliceStart) {
    let budget = 100000;
    while (machine) {
      if (vtime >= paceUntil || (clicks.length && vtime - sliceStart >= 50) || budget <= 0) return false;
      const at = cpu.pc;
      if (at === RETURN_TRAP) { leaveMachineCode(); break; }
      if ((at === GREETING_TRAP || (greeting?.hooked && at === 0xa47a)) && greeting) { runGreeting(); continue; }
      if (at === BRK_TRAP) { const p = cpu.pull() | 0x30, lo = cpu.pull(); brk(((cpu.pull() << 8) | lo) & 0xffff, p); break; }
      // Code in the language card's RAM runs as it is, unless it is a copy
      // of a ROM routine (copied from our empty ROM: a 0 there) - that runs
      // as the ROM's own.
      const own = at >= 0xd000 && lc.read && lcRam[lcOffset(at)] !== 0;
      if (at === 0xe000 && !own && machine.from === "boot" && dosGreeting()) continue;
      if (at === 0xd7d2 && !own && runRamProgram()) continue;
      // $3D0 and $3D3 are DOS's way back to BASIC while page 3 holds nothing
      // there, or DOS's own JMP into $9Dxx; a program may have put its own
      // code there (Space Raiders has LDA #$0B at $3CE), and that runs.
      const ownPage3 = (at === 0x3d0 || at === 0x3d3) && ram[at] !== 0 && !(ram[at] === 0x4c && ram[at + 2] === 0x9d);
      // CHRGET and CHRGOT are Applesoft's own in page zero unless a program put code there.
      const ownZero = (at === 0xb1 || at === 0xb7) && ram[at] !== 0;
      const routine = own || ownPage3 || ownZero ? null : ROUTINES.get(at);
      if (routine) {
        const how = routine();
        tick(20);
        if (how === "wait") { if (machineWait) return false; continue; }
        if (how === "left") return false;
        if (how === "jump") continue;
        returnFromRom();
        continue;
      }
      if (at >= 0xc000 && !own) { brk(at); break; }                     // no ROM here
      const cycles = cpu.step();
      tick(cycles);
      budget -= cycles;
    }
    return mode === "running";
  }

  // --- Memory: PEEK, POKE and the soft switches ----------------------------------
  // RAM (with the screen in it, above), except the I/O page ($C000-$C0FF) and
  // the cursor position (36, 37).
  let kbd = 0;                   // keyboard latch: the last key, + 128 until read
  let clicks = [], vtime = 0;    // speaker clicks, in ms of the machine's time
  // The machine's time is kept in cycles, and vtime (ms) follows from it:
  // adding whole cycles to a count stays exact, where adding each one's
  // fraction of a millisecond drifted, enough over minutes for the Disk II
  // to lose a bit cell of a write.
  let vcycles = 0;
  function tick(cycles) { vcycles += cycles; vtime = vcycles / CYCLES_PER_MS; }
  function tickMs(ms) { tick(ms * CYCLES_PER_MS); }
  let paddleStart = -Infinity;
  const PADDLE_FULL = 337;      // a joystick's full deflection, in PREAD's 11-cycle steps (see io)
  const drive = createDiskII({ cycles: () => vcycles });
  function address(a) {
    a = Math.floor(a);
    if (a < -65535 || a > 65535) fail("ILLEGAL QUANTITY");
    return a < 0 ? a + 65536 : a;
  }
  // The IIe's language card: 16K of RAM over $D000-$FFFF, two 4K banks at
  // $D000 and 8K above. $C080-$C08F choose (Understanding the Apple IIe,
  // 5-23, as AppleWin does it): bit 3 clear is bank 2; the low two bits 00 or
  // 11 read RAM, else ROM; an odd address read twice in a row lets writes go
  // to the RAM, an even one stops them. RESET leaves bank 2, ROM read, RAM written.
  const lcRam = new Uint8Array(0x4000);       // bank 1, bank 2, then $E000-$FFFF
  const lc = { bank2: true, read: false, write: true, armed: false };
  const aux1k = new Uint8Array(0x400);        // 64K IIe 1K 80-col aux mirror (ProDOS $0800/$0C00 test sees 64K)
  const aux = { read: false, write: false };
  const lcOffset = (a) => (a >= 0xe000 ? a - 0xc000 : a - 0xd000 + (lc.bank2 ? 0x1000 : 0));
  function resetLanguageCard() { Object.assign(lc, { bank2: true, read: false, write: true, armed: false }); aux.read = aux.write = false; }
  function languageCard(a, write) {
    lc.bank2 = !(a & 8);
    lc.read = ((a >> 1) & 1) === (a & 1);
    if (!(a & 1)) lc.write = false;
    else if (!write && lc.armed) lc.write = true;
    lc.armed = (a & 1) === 1 && !write;
  }
  // Reading or writing a soft switch does the same; undefined if a isn't one.
  function io(a, write = false, value = 0) {
    // -16384 keyboard: reads anywhere in $C000-$C00F give it, as on the IIe
    // (writes there are its memory switches). Frogger reads it at $C006.
    if (a >= 0xc000 && a <= 0xc00f && !write) return kbd;
    if (write && a === 0xc002) { aux.read = false; return 0; }
    if (write && a === 0xc003) { aux.read = true; return 0; }
    if (write && a === 0xc004) { aux.write = false; return 0; }
    if (write && a === 0xc005) { aux.write = true; return 0; }
    if (a === 0xc013) return (aux.read ? 0x80 : 0) | (kbd & 0x7f);
    if (a === 0xc014) return (aux.write ? 0x80 : 0) | (kbd & 0x7f);
    if (a === 0xc010) { kbd &= 0x7f; return kbd; }            // -16368 clear strobe
    if (a >= 0xc030 && a <= 0xc03f) { clicks.push(machine ? vtime : (tickMs(0.02), vtime)); return 0; } // -16336 speaker, all 16
    if (a >= 0xc050 && a <= 0xc057) {
      const k = a - 0xc050;
      screenOp(() => setDisplay([{ graphics: true }, { graphics: false }, { mixed: false }, { mixed: true },
        { page2: false }, { page2: true }, { hires: false }, { hires: true }][k]));
      return 0;
    }
    if (a >= 0xc061 && a <= 0xc063) return paddles().buttons[a - 0xc061] ? 128 : 0; // -16287 PB0...
    // The paddle timers: $C070 starts all four; each reads with its top bit
    // set until about 11 cycles a step of the paddle's value have passed
    // (PREAD's count). PREAD stops at 255 (2.82 ms, Apple's TN IIe #6), but a
    // joystick held right or down runs past it: its 150 kOhm with the board's
    // 0.022 uF is about 1.1 RC = 3.6 ms, some 337 steps. Lode Runner times
    // the stick itself and needs more than 255 to see it pushed right or down.
    if (a === 0xc070) { paddleStart = vtime; return 0; }
    if (a >= 0xc064 && a <= 0xc067) {
      const value = Math.max(0, Math.min(PADDLE_FULL, Math.round(paddles().paddle[a - 0xc064] ?? 0)));
      return (vtime - paddleStart) * CYCLES_PER_MS < value * 11 ? 128 : 0;
    }
    if (a >= 0xc0e0 && a <= 0xc0ef) return drive.io(a, write, value);     // the Disk II in slot 6
    if (a >= 0xc080 && a <= 0xc08f) { languageCard(a, write); return 0; }  // the IIe's language card
    if (a === 0xc011) return (lc.bank2 ? 0x80 : 0) | (kbd & 0x7f);         // RDLCBNK2, and the key below
    if (a === 0xc012) return (lc.read ? 0x80 : 0) | (kbd & 0x7f);          // RDLCRAM
    if (a >= 0xc000 && a <= 0xc0ff) return 0;
    return undefined;
  }
  function readMemory(a) {
    const v = io(a);
    if (v !== undefined) return v;
    // CH and CV are the cursor, but only to the ROM and BASIC: a booted
    // disk's own program (Lode Runner keeps a JMP at $23-$25) has plain RAM there.
    const booted = diskOwnsRam();
    if (a === 36 && !booted) return cx;
    if (a === 37 && !booted) return cy;
    if (a >= 0xd000 && lc.read) return lcRam[lcOffset(a)];        // the language card's RAM
    if (a >= 0xd000) return ROM[a] ?? 0;
    if (a >= 0xc100) return a >> 8 === 0xc6 ? SLOT6_ID[a & 0xff] ?? 0 : 0; // the cards' ROMs
    if (aux.read && a >= 0x0200) return aux1k[a & 0x3ff];
    return ram[a];
  }
  function writeMemory(a, v) {
    if (io(a, true, v) !== undefined) return;
    const booted = diskOwnsRam();
    if (a === 36 && !booted) { screenOp(() => { cx = Math.min(v, WIDTH - 1); }); return; }
    if (a === 37 && !booted) { screenOp(() => { cy = Math.min(v, ROWS - 1); }); return; }
    if (aux.write && a >= 0x0200 && a < 0xc000) { aux1k[a & 0x3ff] = v; return; }
    if (inDisplayMemory(a)) { screenOp(() => { ram[a] = v; gfxVersion++; }); return; }
    if (a >= 0xd000 && lc.write) { lcRam[lcOffset(a)] = v; return; }  // the language card's RAM
    if (a >= 0xc100) return;                                 // ROM
    ram[a] = v;
  }
  // A key pressed while a program runs: it waits in the latch for PEEK or GET.
  function press(ch) { kbd = (ch.toUpperCase().charCodeAt(0) & 0x7f) | 0x80; }
  // The clicks so far go to the page to be heard; it says how long to wait
  // before running on, so a program with sound keeps the machine's pace.
  function flushClicks() {
    if (!clicks.length) return 0;
    const wait = speaker?.(clicks, speakerResync) ?? 0;
    clicks = [];
    speakerResync = false;
    return wait;
  }

  // HTAB, VTAB, HOME and the like move the cursor; with SPEED= slowing the text
  // they wait their turn behind the characters still to be printed.
  function screenOp(fn) {
    if (pendingOut.length) pendingOut.push({ fn }); else fn();
  }
  function emitPrint(text, bit = printAttr()) {
    if (speed < 255 && mode === "running") {
      for (const ch of String(text)) pendingOut.push({ ch, bit: ch === "\n" ? "0" : bit });
    } else {
      write(text, bit);
    }
  }

  let dosPending = null;
  function print(p) {
    const atLineStart = cx === 0 && pendingOut.length === 0;
    let buf = "";
    let newlineAfter = true;
    while (!p.done()) {
      newlineAfter = true;
      if (p.take(";")) { newlineAfter = false; continue; }
      if (p.take(",")) {
        newlineAfter = false;
        const zone = dialect === "int" ? 8 : 16;
        const col = (cx + buf.length) % WIDTH;
        const next = (Math.floor(col / zone) + 1) * zone;
        buf += next >= WIDTH ? "\n" : " ".repeat(next - col);
        continue;
      }
      if (p.peek("TAB") || p.peek("SPC")) {
        const fn = p.take("TAB") ? "TAB" : (p.take("SPC"), "SPC");
        p.need("(");
        const n = Math.floor(p.expression());
        p.need(")");
        if (n < 0 || n > 255) fail("ILLEGAL QUANTITY");
        const col = (cx + buf.length) % WIDTH;
        buf += " ".repeat(fn === "SPC" ? n : Math.max(0, n - 1 - col));
        newlineAfter = false;
        continue;
      }
      const v = p.expression();
      // A string's own line feeds (CHR$(10)) aren't the "\n" PRINT ends lines with.
      buf += typeof v === "number" ? formatNumber(v) : v.replace(/\n/g, LF);
    }
    // DOS 3.3 CHR$(4) (Ctrl-D) hook at the start of a printed line.
    if (dosPending !== null || (atLineStart && buf.startsWith("\x04"))) {
      let part = dosPending !== null ? dosPending + buf : buf.slice(1);
      // DOS took the command at its return, a CHR$(13) in the text too; a
      // Ctrl-D starting what follows is the next command, anything else
      // prints as it would after any line.
      for (;;) {
        const cr = part.indexOf("\r");
        let after = null;
        if (cr >= 0) { after = part.slice(cr + 1); part = part.slice(0, cr); }
        else if (!newlineAfter) { dosPending = part; return; }
        dosPending = null;
        const dosCmd = part.trim().toUpperCase();
        // Any DOS command ends READ (PRINT D$ alone is the usual way, and prints
        // nothing). DOS took the line whatever it was: one it didn't know is its
        // SYNTAX ERROR.
        reading = null;
        if (dosCmd && !command(dosCmd, true)) fail("SYNTAX ERROR");
        if (after?.startsWith("\x04")) { part = after.slice(1); continue; }
        if (after) emitPrint(after + (newlineAfter ? "\n" : ""));
        return;
      }
    }
    if (ssc.out) { for (const ch of buf + (newlineAfter ? "\r" : "")) cardOut(ch === LF ? "\n" : ch); return; }
    const csw = userCsw();
    if (csw) {
      const saved = machine;
      ram[0x24] = cx; ram[0x25] = cy; setBase(cy);
      machine = { from: "basic", disk: true };
      for (const ch of buf + (newlineAfter ? "\r" : "")) output((ch === LF ? 0x0a : ch.charCodeAt(0) & 0x7f) | 0x80);
      cx = Math.min(ram[0x24], WIDTH - 1); cy = Math.min(ram[0x25], ROWS - 1);
      machine = saved;
      return;
    }
    emitPrint(buf + (newlineAfter ? "\n" : ""));
  }

  // --- The Super Serial Card in slot 2, in Communications Mode -----------------
  // Its cable goes to a modem (serial(ch) sends it a character; receive(ch)
  // is one back). IN#2 has the card read the keyboard, and PR#2 sends what
  // PRINT prints down the line. Commands to the card start with its command
  // character, Ctrl-A, and end with Return; typed after IN#2, Ctrl-A shows
  // APPLE SSC: to type one at. As the SSC manual (1981) has them:
  //   T  Terminal Mode: the keys go down the line, what comes back is shown
  //   Q  quit Terminal Mode (typed there: Ctrl-A, Q, Return)
  //   nB the speed: 6 300 baud, 8 1200       E E / E D  echo the keys or not
  // Terminal Mode starts full duplex (E D): the far end echoes. Begun from a
  // program's PRINT, the program goes on after Q.
  const SSC_PROMPT = "APPLE SSC:";
  const BAUDS = [0, 50, 75, 110, 135, 150, 300, 600, 1200, 1800, 2400, 3600, 4800, 7200, 9600, 19200];
  const ssc = { in: false, out: false, echo: false, baud: 1200, typing: null, printing: null, resume: false };
  function cardCommand(text) {
    const c = text.trim().toUpperCase();
    let m;
    if (c === "T") {
      ssc.resume = mode === "running";
      ssc.echo = false;
      mode = "terminal";
    } else if (c === "Q") {
      if (mode !== "terminal") return;
      if (ssc.resume) { mode = "running"; ssc.resume = false; schedule(); }
      else { mode = "ready"; freshLine(); }
    } else if ((m = /^(\d+)\s*B$/.exec(c)) && Number(m[1]) < 16) {
      if (BAUDS[m[1]]) ssc.baud = BAUDS[m[1]];
    } else if ((m = /^E\s*([ED])$/.exec(c))) {
      ssc.echo = m[1] === "E";
    }
  }
  // A character PRINT sends the card (after PR#2).
  function cardOut(ch) {
    if (ssc.printing !== null) {
      if (ch === "\r") { const text = ssc.printing; ssc.printing = null; cardCommand(text); }
      else ssc.printing += ch;
      return;
    }
    if (ch === "\x01") { ssc.printing = ""; return; }
    serial(ch === "\n" ? "\r" : ch);
  }
  // Ctrl-A typed at the prompt after IN#2: APPLE SSC: and a command.
  function commandChar() {
    if (!ssc.in || mode !== "ready" || monitor) return false;
    mode = "ssc";
    update();
    return true;
  }
  // A key in Terminal Mode: down the line, but for Ctrl-A's commands to the card
  // (Ctrl-A twice sends one).
  function type(ch) {
    if (mode !== "terminal") return;
    if (ssc.typing !== null) {
      if (ch === "\x01" && ssc.typing === "") { ssc.typing = null; serial(ch); return; }
      if (ch === "\r" || ch === "\n") { const text = ssc.typing; ssc.typing = null; cardCommand(text); update(); return; }
      if (ch === "\b" || ch === "\x7f") { ssc.typing = ssc.typing.slice(0, -1); return; }
      ssc.typing += ch.toUpperCase();
      return;
    }
    if (ch === "\x01") { ssc.typing = ""; return; }
    serial(ch);
    if (ssc.echo) { show(ch); update(); }
  }
  // A character from the line, shown in Terminal Mode (elsewhere it's lost).
  function show(ch) {
    if (ch === "\r") write("\n", "0");
    else if (ch === "\b") { if (cx > 0) cx--; }
    else if (ch === "\x07") bell();
    else if (ch >= " " && ch < "\x7f") write(ch, "0");
  }
  function receive(ch) {
    if (mode !== "terminal") return;
    show(ch);
    update();
  }
  // The call ended. Terminal Mode begun by a program (RUN BBS) ends with it,
  // so the program goes on and the caller is back at ] without Ctrl-A Q, the
  // step a newcomer wouldn't know. Begun by hand, it stays, to dial again.
  function carrierLost() {
    if (mode === "terminal" && ssc.resume) { ssc.typing = null; cardCommand("Q"); update(); }
  }
  // --- A printer card in slot 1 -------------------------------------------------
  // PR#1 sends what would go to the screen to the printer instead, as a
  // printer card that doesn't echo did; PR#0, another PR# or RESET stops it. PR#1 then LIST was how a long program was read on paper. The
  // page gets the paper as text, a line at a time (printer(text)).
  let printerOn = false;
  function toPrinter(ch) {
    if (ch === "\n" || ch === "\r" || ch === LF) printer("\n");
    else if (ch >= " " && ch < "\x7f") printer(ch);
  }
  // IN#n / PR#n, typed or from DOS: slot 2 has the serial card, slot 1 the printer.
  function slotCommand(trimmed) {
    const m = /^(PR|IN)#\s*([0-7])$/.exec(trimmed);
    if (!m || m[2] === "6" && m[1] === "PR") return false;
    ssc[m[1] === "IN" ? "in" : "out"] = m[2] === "2";
    if (m[1] === "PR") { ssc.printing = null; printerOn = m[2] === "1"; }
    return true;
  }

  // INPUT "PROMPT";A  shows the prompt as is; INPUT A,B  shows "?".
  // Integer BASIC: INPUT "QUANTITY",Q takes a comma after the prompt, and
  // only a number asks with "?"; a string waits without one.
  function input(p) {
    let prompt = "?", text = null;
    const t = p.token();
    if (t && t.type === "str") { p.i++; p.need(dialect === "int" ? "," : ";"); prompt = text = t.value; }
    const targets = [p.target()];
    while (p.take(",")) targets.push(p.target());
    end(p);
    // Applesoft's INPUT typed without a line number: its prompt (or ?), then
    // ?ILLEGAL DIRECT ERROR (ERRDIR, $DBC7).
    if (dialect === "fp" && current == null) { emitPrint(prompt); fail("ILLEGAL DIRECT"); }
    if (reading) { inputFromFile(targets); return; }
    inputTargets = targets;
    inputGot = [];
    if (dialect === "int") {
      intInput = { next: 0, numbers: [] };
      prompt = (text ?? "") + (targets[0].name.endsWith("$") ? "" : "?");
    }
    inputPrompt = prompt;
    mode = "input";
  }

  // --- Typed lines & DOS 3.3 commands -----------------------------------------------
  // NEW: no program, no variables or arrays, no FOR or GOSUB in progress, DATA
  // read from the start. INVERSE, FLASH and SPEED= are left as they are.
  function scratch() {
    program.clear(); syncProgram(false); variables = new Map(); loops = []; calls = []; dataItems = null; dataNext = 0;
  }
  // LIST 10, LIST 10-30 or LIST 10,30 (Applesoft took a comma as a dash), LIST -30.
  function listLines(first, dash, last) {
    if (dialect === "fp") emitPrint("\n", false);    // Applesoft's LIST began with CRDO
    const from = first !== undefined ? Number(first) : 0;
    const to = last !== undefined ? Number(last) : dash || first === undefined ? Infinity : from;
    for (const [n, text] of [...program].sort(([a], [b]) => a - b)) {
      // Integer BASIC's LIST puts the number right in 5 columns ("   10 PRINT 1").
      if (n >= from && n <= to) {
        const line = dialect === "int" ? `${String(n).padStart(5)} ${text}` : listApplesoftLine(n, text, windowWidth());
        emitPrint(`${line}\n`);                       // through COUT, so INVERSE shows (Codex, on the ROM)
      }
    }
  }
  // DOS 3.3 found a command by trying its table (CMDTXTBL) in order against the
  // start of the line, skipping spaces (PURGECMD), so no space is needed after
  // the name: PRINT D$;"BLOADAUTO LOAD OBJ" is BLOAD AUTO LOAD OBJ.
  const DOS_COMMANDS = ["INIT", "LOAD", "SAVE", "RUN", "CHAIN", "DELETE", "LOCK", "UNLOCK", "CLOSE", "READ", "EXEC",
    "WRITE", "POSITION", "OPEN", "APPEND", "RENAME", "CATALOG", "MON", "NOMON", "PR#", "IN#", "MAXFILES", "FP", "INT",
    "BSAVE", "BLOAD", "BRUN", "VERIFY"];
  // The commands that are BASIC's (or start it), which end through RESTART.
  // (DOS's INT has no return before > on AppleWin; its FP has one before ].)
  const BASIC_COMMANDS = new Set(["CLR", "CON", "DEL", "LIST", "RUN", "FP"]);
  // A booted disk's DOS may have its own names for them (Centipede's BRUN is
  // BN): dosGreeting reads them from its table, in the same order, at $A884.
  let dosNames = null;
  function dosCommand(text) {
    for (const [k, name] of (dosNames ?? DOS_COMMANDS).entries()) {
      let i = 0;
      const matched = [...name].every((ch) => { while (text[i] === " ") i++; return text[i++] === ch; });
      if (matched) return [DOS_COMMANDS[k], text.slice(i).trim()];
    }
    return null;
  }
  // EXEC NAME: the lines of a T file are typed at the prompt, one each time
  // it comes back, DOS's commands and BASIC's alike, until the file ends.
  let execLines = [], execTimer = null;
  function execText(name) {
    const file = insertedFile(name) ?? fail("FILE NOT FOUND");
    if (file.type !== "T") fail("FILE TYPE MISMATCH");
    const data = file.data(), end = data.indexOf(0);
    const text = Array.from(end < 0 ? data : data.subarray(0, end), (c) => String.fromCharCode(c & 0x7f)).join("");
    execLines = text.split("\r");
    if (execLines.at(-1) === "") execLines.pop();
    execSoon();
  }
  function execSoon() {
    if (execLines.length && execTimer === null) execTimer = setTimeout(execNext, 0);
  }
  function execNext() {
    execTimer = null;
    if (mode !== "ready" || monitor || !execLines.length) return;
    const line = execLines.shift().toUpperCase();
    const found = dosCommand(line.trim());
    if (!found) { submit(line, monI); execSoon(); return; }
    write(promptChar() + (monI ? line : "") + "\n", false);
    const monCBefore = monC;
    try {
      command(line.trim(), true, false);
      if (mode === "ready" && !monitor && (BASIC_COMMANDS.has(found[0]) || monCBefore || monC)) crdo();
    } catch (caught) {
      const e = asBasicError(caught);
      if (!(e instanceof BasicError)) throw e;
      const dos = isDosError(e.message);
      // As typed: Applesoft's CRDO, message (its return is RESTART's); DOS's
      // return, message, return, then RESTART's (agy, on AppleWin). EXEC goes on.
      if (!dos && dialect !== "int") crdo();
      write(errorLine(e.message) + "\n", false);
      if (dos) crdo();
    }
    update();
    execSoon();
  }
  function command(line, fromCtrlD = false, echoCmd = fromCtrlD) {
    const trimmed = line.trim();
    let [verb, ...rest] = trimmed.split(/\s+/);
    let arg = rest.join(" ");
    const found = fromCtrlD ? dosCommand(trimmed) : null;
    if (found && found[0] !== "PR#" && found[0] !== "IN#") [verb, arg] = found;
    const echoDos = () => { if (monC && echoCmd) write(trimmed + "\n", false); };
    switch (verb) {
      // Integer BASIC's CLR (the variables go, the program stays) and CON
      // (on from where Ctrl-C stopped it): commands, not statements.
      case "CLR":
        if (fromCtrlD || dialect !== "int" || arg) return false;
        variables = new Map(); loops = []; calls = []; dspVars.clear(); contState = null;
        return true;
      case "CON":
        if (fromCtrlD || dialect !== "int" || arg) return false;
        if (contState) {
          ({ code, pc, current } = contState);
          contState = null;
          mode = "running";
          slice();
        }
        return true;
      // DEL from,to takes those lines out. Applesoft's ($F331) needs both
      // numbers; Integer BASIC's takes one line too.
      case "DEL": {
        if (fromCtrlD) return false;
        const m = /^(\d+)(?:\s*,\s*(\d+))?$/.exec(arg);
        if (!m || (dialect === "fp" && !m[2])) fail("SYNTAX");
        const from = Number(m[1]), to = m[2] ? Number(m[2]) : from, candidate = new Map(program);
        for (const n of [...candidate.keys()]) if (n >= from && n <= to) candidate.delete(n);
        syncProgram(true, candidate);
        return true;
      }
      case "LIST": {
        if (fromCtrlD) return false;
        const m = /^(\d+)?\s*([-,])?\s*(\d+)?$/.exec(arg);
        if (!m) return false;                // HOME: LIST 10 and the like: LIST the statement
        listLines(m[1], m[2], m[3]);
        return true;
      }
      // INT and FP start the other BASIC afresh: the program goes, and one that
      // gave the command (PRINT CHR$(4);"FP") stops at the new prompt.
      case "INT": case "FP":
        echoDos();
        dialect = verb === "INT" ? "int" : "fp"; program.clear(); variables = new Map(); setVideo("0"); speed = 255;
        placeProgram(dialect);
        if (mode === "running") { if (verb === "INT") restartCrdo = false; stop(); }   // as typed: > at once, ] after a return
        return true;
      // DOS commands that need nothing doing here: no files are ever open, one
      // drive is all there is, and PR#/IN# other than 6 change nothing visible.
      case "MAXFILES":
        if (!fromCtrlD && !/^\d+$/.test(arg)) return false;
        echoDos();
        return true;
      case "CLOSE": echoDos(); closeText(arg); return true;
      case "EXEC": if (!arg) fail("SYNTAX"); echoDos(); execText(arg.replace(/(\s*,\s*[RSDV]\d+)+\s*$/, "").trim()); return true;
      case "RUN":
        echoDos();
        machine = null; machineWait = null;      // from machine code's COUT: on to BASIC
        if (/^\d+$/.test(arg)) start(Number(arg));
        else { if (arg) loadFile(arg); start(); }
        return true;
      case "LOAD": if (!arg) fail("SYNTAX"); echoDos(); loadFile(arg); return true;
      case "BLOAD": if (!arg) fail("SYNTAX"); echoDos(); bload(arg); return true;
      case "OPEN": case "READ": case "WRITE": case "APPEND": case "POSITION":
        if (!echoCmd) fail("NOT DIRECT COMMAND");
        if (!arg) fail("SYNTAX ERROR");
        echoDos();
        if (verb === "OPEN") openText(arg);
        else if (verb === "READ") readText(arg);
        else if (verb === "POSITION") openedFile(arg);
        else { openedFile(arg); writeProtect(); }
        return true;
      // BRUN: BLOAD, then JMP to it. From a program (PRINT CHR$(4)"BRUN ...") its
      // RTS goes on with the program, as a CALL's does; typed, back to the prompt.
      case "BRUN": {
        if (!arg) fail("SYNTAX");
        echoDos();
        const at = bload(arg);
        if (machine) { cpu.pc = at; dosJumped = true; return true; }   // from machine code's COUT: JMP (ADRPRSD)
        if (mode === "running") { startMachineCode(at, "basic"); machine.disk = true; return true; }
        startMachineCode(at, "dos");
        slice();
        return true;
      }
      case "BSAVE": if (!inserted) return false; echoDos(); bsave(arg); return true;
      case "SAVE": if (!arg) fail("SYNTAX"); echoDos(); saveFile(arg); return true;
      case "DELETE": if (!arg) fail("SYNTAX"); echoDos(); deleteFile(arg); return true;
      case "LOCK": if (!arg) fail("SYNTAX"); echoDos(); lockFile(arg, true); return true;
      case "UNLOCK": if (!arg) fail("SYNTAX"); echoDos(); lockFile(arg, false); return true;
      case "RENAME": if (!arg) fail("SYNTAX"); echoDos(); renameFile(arg); return true;
      case "VERIFY": if (!arg) fail("SYNTAX"); echoDos(); verifyFile(arg); return true;
      case "INIT": if (!arg) fail("SYNTAX"); echoDos(); initDisk(arg); return true;
      case "MON": {
        const f = arg.toUpperCase();
        if (!f) { monC = monI = monO = true; }
        else {
          if (f.includes("C")) monC = true;
          if (f.includes("I")) monI = true;
          if (f.includes("O")) monO = true;
        }
        return true;
      }
      case "NOMON": {
        const f = arg.toUpperCase();
        if (!f) { monC = monI = monO = false; }
        else {
          if (f.includes("C")) monC = false;
          if (f.includes("I")) monI = false;
          if (f.includes("O")) monO = false;
        }
        return true;
      }
      case "CATALOG": echoDos(); catalog(echoCmd && mode === "running"); return true;
      case "VERSION":
        if (fromCtrlD || arg) return false;
        write(`APPLE ][ CRT  VERSION ${VERSION}\n`, "0");
        return true;
      case "HELP":
        write([
          "DOS 3.3: CATALOG  RUN  LOAD  SAVE",
          "  LOCK UNLOCK RENAME DELETE VERIFY",
          "  INT (>)  FP (])  MON/NOMON  PR#6",
          "BASIC: LIST  NEW   CTRL-C TO BREAK",
          "VERSION: WHICH COPY OF THIS PAGE",
          "RUN BBS: CALL THE BBS BY MODEM",
          "",
          "PRINT INPUT GET LET IF..THEN GOTO",
          "GOSUB RETURN ON..GOTO FOR..NEXT END",
          "DIM READ DATA RESTORE DEF FN REM",
          "HOME VTAB HTAB INVERSE FLASH NORMAL",
          "SPEED= CALL  RND INT ABS SGN SQR MOD",
          "SIN COS TAN ATN LOG EXP LEN VAL STR$",
          "LEFT$ RIGHT$ MID$ CHR$ ASC POS",
          "GR COLOR= PLOT HLIN VLIN SCRN TEXT",
          "HGR HGR2 HCOLOR= HPLOT X,Y TO X,Y",
          "PEEK POKE PDL   PEEK(-16336) CLICKS",
          "DRAW XDRAW N AT X,Y  ROT= SCALE=",
          "CALL -151: MONITOR (3D0G TO LEAVE)",
          "  300L LIST  300G RUN  300:A9 STORE",
          "CALL 768: RUN 6502 MACHINE CODE",
        ].join("\n") + "\n", false);
        return true;
    }
    if (slotCommand(trimmed)) { echoDos(); return true; }
    if (/^PR#\s*6$/.test(trimmed)) {
      if (inserted) {
        if (!insertedFile("HELLO")) return true;
        loadInserted("HELLO"); start();
        return true;
      }
      if (reboot) reboot();
      else { loadFile("HELLO"); start(); }
      return true;
    }
    return false;
  }

  function submit(typed, echo = true) {
    keyArrived();
    const line = typed.toUpperCase().replace(/\s+$/, "");
    if (mode === "running") return;
    if (mode === "input") return answer(line);
    if (mode === "get") return key(typed[0] ?? "\r");
    if (mode === "ssc") {
      mode = "ready";
      write(SSC_PROMPT + line + "\n", false);
      cardCommand(line);
      return update();
    }
    if (mode === "terminal") return;
    if (monitor) return monitorLine(line);
    const stopsBefore = stops;
    restartCrdo = true;
    write(promptChar() + (echo ? line : "") + "\n", false); // the echo is normal; INVFLG is left alone
    ram[0xd8] >>= 1;                                 // RESTART: LSR ERRFLG, ONERR off
    const trimmed = line.trim();
    if (!trimmed) { crdo(); return update(); }
    const edit = /^(\d+)\s*(.*)$/.exec(trimmed);
    const monCBefore = monC;
    try {
      if (edit) {
        const n = Number(edit[1]);
        if (n > (dialect === "int" ? 32767 : 63999)) fail(dialect === "int" ? ">32767" : "SYNTAX");
        if (edit[2] && dialect === "int") for (const st of splitStatements(edit[2])) checkSyntax(st, false);
        const candidate = new Map(program);
        if (edit[2]) candidate.set(n, edit[2]); else candidate.delete(n);
        syncProgram(true, candidate);
        if (dialect === "int") restartCrdo = false;     // storing a line jumps to $E2B6, skipping $E2B3's CROUT
      } else if (command(trimmed)) {
        // BASIC's own commands go back through RESTART; DOS's don't unless MON C
        // was on before or after the command (one that started a program, PR#6
        // and its HELLO, ends as the program does).
        if (mode === "ready" && !BASIC_COMMANDS.has(trimmed.split(/\s+/)[0]) && !(monCBefore || monC)) restartCrdo = false;
        if (pendingOut.length) { mode = "running"; slice(); return; }
      } else {
        if (dialect === "int") for (const st of splitStatements(trimmed)) checkSyntax(st, true);
        // A statement typed without a line number runs at once.
        programCode = compile();
        dataItems = null;
        if (dialect === "fp") {
          const bytes = crunchApplesoftBytes(trimmed);
          // Keep GETLN's input intact unless this direct line needs its token image for &.
          if (bytes.includes(0xaf)) {
            ram.set(bytes, 0x200);
            ram[0x200 + bytes.length] = 0;
            setWord(0xb8, 0x1ff);
          }
        }
        code = [{ n: null, statements: splitStatements(crunch(trimmed)) }];
        pc = { li: 0, si: 0 };
        current = null;
        loops = []; calls = [];
        mode = "running";
        slice();
        return;
      }
    } catch (caught) {
      const e = asBasicError(caught);
      if (!(e instanceof BasicError)) throw e;
      restartCrdo = true;
      // Applesoft's errors: CRDO, the message, CRDO. DOS's print their own
      // return first ("\nFILE NOT FOUND"), then RESTART's.
      const dos = isDosError(e.message);
      // Integer BASIC's own errors go to $E2B6, past WARM's CROUT; DOS's
      // errors come back through WARM ($E003, JMP $E2B3) in either BASIC.
      if (!dos && dialect !== "int") crdo();
      write(errorLine(e.message) + "\n", false);
      if (dos) crdo();
      return update();
    }
    if (mode === "ready" && !monitor && stops === stopsBefore && restartCrdo) crdo();
    update();
  }

  // The Monitor's prompt, its line read as the ROM read it (MON, $FF69): hex
  // digits gather into A2 ($3E), and A1 and A3 ($3C, $40) too while no mode
  // is set; each other character is a command, done at once:
  //   . : + -   set the mode for what follows     <    A2 to A4 ($42)
  //   space, return: with digits, by the mode: examine A1 to A2, store A2's
  //             low byte at A3 (and on), or print A1 plus or minus A2
  //   return alone: the next 8 bytes on from A1
  //   M V       move or verify A1..A2 to/with A4     L    20 instructions
  //   G         go to A1 (or PC)                      I N  inverse, normal
  //   Ctrl-E    the registers   Ctrl-B, Ctrl-C  Applesoft cold, warm   Ctrl-Y $3F8
  // Anything else beeps and the rest of the line is dropped. A1-A5, the mode
  // and PC ($3A) stay in page zero between lines, as the ROM kept them.
  function monitorLine(line) {
    write("*" + line.replace(/[\x00-\x1f]/g, "") + "\n", "0");
    const word = (a) => ram[a] | (ram[a + 1] << 8);
    const setW = (a, v) => { ram[a] = v & 255; ram[a + 1] = (v >> 8) & 255; };
    const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, "0");
    const out = (text) => { for (const ch of text) { if (ch === "\r") newline(); else cout(ch.charCodeAt(0) | 0x80); } };
    const pra1 = () => out("\r" + hex2(ram[0x3d]) + hex2(ram[0x3c]) + "-");
    // NXTA1: carry once A1 had reached A2, then A1 on by one.
    const nxta1 = () => { const done = word(0x3c) >= word(0x3e); setW(0x3c, word(0x3c) + 1); return done; };
    const modxam = () => {
      for (;;) {
        if ((ram[0x3c] & 7) === 0) pra1();
        out(" " + hex2(readMemory(word(0x3c))));
        if (nxta1()) return;
      }
    };
    const xam = () => { pra1(); out(" " + hex2(readMemory(word(0x3c)))); if (!nxta1()) modxam(); };
    const chars = line.toUpperCase() + "\r";
    let y = 0, mode = 0;
    const blank = (old, digits) => {
      if (!digits) { mode = old; return; }
      if (old === ":") { writeMemory(word(0x40), ram[0x3e]); setW(0x40, word(0x40) + 1); mode = ":"; return; }
      if (old === "+" || old === "-") { out("=" + hex2((old === "+" ? ram[0x3c] + ram[0x3e] : ram[0x3c] - ram[0x3e]) & 255)); return; }
      xam();
    };
    for (;;) {
      // GETNUM
      let digits = 0, ch;
      setW(0x3e, 0);
      while (/[0-9A-F]/.test(ch = chars[y++])) {
        setW(0x3e, ((word(0x3e) << 4) | parseInt(ch, 16)) & 0xffff);
        digits = 1;
        if (!mode) { setW(0x3c, word(0x3e)); setW(0x40, word(0x3e)); }
      }
      const old = mode;
      mode = 0;
      ram[0x31] = 0;
      if (ch === "\r") {
        if (y === 1) {                                   // XAM8: return alone
          ram[0x3e] = ram[0x3c] | 7; ram[0x3f] = ram[0x3d];
          if (ram[0x3c] & 7) { out(" " + hex2(readMemory(word(0x3c)))); if (!nxta1()) modxam(); } else xam();
        } else blank(old, digits);
        break;
      }
      if (ch === " ") { blank(old, digits); continue; }
      if (".:+-".includes(ch)) { mode = ch; continue; }
      if (ch === "<") { setW(0x42, word(0x3e)); setW(0x44, word(0x3e)); continue; }
      if (ch === "M" || ch === "V") {
        for (;;) {
          const from = readMemory(word(0x3c)), to = readMemory(word(0x42));
          if (ch === "M") writeMemory(word(0x42), from);
          else if (from !== to) { pra1(); out(hex2(from) + " (" + hex2(to) + ")"); }
          setW(0x42, word(0x42) + 1);
          if (nxta1()) break;
        }
        continue;
      }
      if (ch === "L") {
        if (digits) setW(0x3a, word(0x3c));
        let at = word(0x3a);
        for (let k = 0; k < 20; k++) { const { text, size } = disassemble(readMemory, at); out("\r" + text); at = (at + size) & 0xffff; }
        setW(0x3a, at);
        continue;
      }
      if (ch === "G" || ch === "\x19") {
        if (ch === "G" && digits) setW(0x3a, word(0x3c));
        // G: RESTORE first, the registers from where the Monitor keeps them.
        if (ch === "G") { cpu.a = ram[0x45]; cpu.x = ram[0x46]; cpu.y = ram[0x47]; cpu.p = (ram[0x48] & ~0x10) | 0x20; }
        // The code runs with S at $F9, where the Monitor's own stack left it
        // (Codex measured it on both ROMs): $FB here, less our return address.
        cpu.s = 0xfb;
        update();
        startMachineCode(ch === "G" ? word(0x3a) : 0x3f8, "monitor");
        slice();
        return;
      }
      if (ch === "I") { ram[0x32] = 0x3f; continue; }
      if (ch === "N") { ram[0x32] = 0xff; continue; }
      if (ch === "\x05") { out("\r" + registers()); continue; }
      if (ch === "\x02" || ch === "\x03") { toBasic(ch === "\x02"); update(); return; }
      bell();
      break;
    }
    out("\r");
    update();
  }
  // The Monitor's register line, from where it keeps them ($45-$49).
  const registers = () => ["A", "X", "Y", "P", "S"].map((r, k) => ` ${r}=${ram[0x45 + k].toString(16).toUpperCase().padStart(2, "0")}`).join("");

  // An INPUT line's answers, read as Applesoft read them: separated by commas;
  // a quoted answer is what is inside the quotes, commas and colons included;
  // an unquoted one ends at a comma or a colon. extra: something was left
  // over after the answers (a colon and what follows it, for one).
  function splitAnswer(line) {
    const items = [];
    let k = 0;
    for (;;) {
      while (line[k] === " ") k++;
      let text = "";
      if (line[k] === '"') {
        const close = line.indexOf('"', k + 1);
        text = close < 0 ? line.slice(k + 1) : line.slice(k + 1, close);
        k = close < 0 ? line.length : close + 1;
        while (line[k] === " ") k++;
      } else {
        while (k < line.length && line[k] !== "," && line[k] !== ":") text += line[k++];
        text = text.trim();
      }
      items.push(text);
      if (line[k] !== ",") return { items, extra: k < line.length };
      k++;
    }
  }
  // Integer BASIC's INPUT, as its ROM did it. A string takes the whole line,
  // commas and all. A number line is numbers between commas: they go to the
  // number variables in turn, and when a line runs out the next number is
  // asked for with "?"; numbers left over are dropped without a word. A line
  // that isn't numbers is the error (*** SYNTAX ERR, or *** >32767 ERR) and
  // "RETYPE LINE", and that item is asked for again; what was already given
  // stays given.
  let intInput = { next: 0, numbers: [] };
  function intAnswer(line) {
    const at = intInput;
    const isString = (k) => inputTargets[k].name.endsWith("$");
    const set = (k, v) => {
      try { inputTargets[k].set(v); return true; } catch (e) {
        if (!(e instanceof BasicError)) throw e;
        stop(errorLine(e.message, current)); update(); return false;
      }
    };
    if (isString(at.next)) {
      if (!set(at.next, line)) return;
      at.next++;
    } else {
      const fields = line.replace(/ /g, "") === "" ? [] : line.split(",").map((f) => f.replace(/ /g, ""));
      const bad = fields.find((f) => !/^[-+]?\d+$/.test(f));
      if (bad !== undefined || fields.some((f) => Math.abs(Number(f)) > 32767)) {
        write(errorLine(bad !== undefined ? "SYNTAX" : ">32767") + "\nRETYPE LINE\n", false);
        inputPrompt = "?";
        update();
        return;
      }
      at.numbers = fields.map(Number);
      while (at.next < inputTargets.length && !isString(at.next) && at.numbers.length) {
        if (!set(at.next, at.numbers.shift())) return;
        at.next++;
      }
    }
    if (at.next < inputTargets.length) {
      inputPrompt = isString(at.next) ? "" : "?";
      update();
      return;
    }
    mode = "running";
    slice();
  }
  const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)(E[-+]?\d+)?$/;
  let inputGot = [], inputFirstPrompt = "";   // answers so far; the prompt to go back to
  function answer(line) {
    if (machineWait === "line" && diskOwnsRam()) {
      // GETLN for a booted disk's own code: its prompt and the typed line go
      // through COUT, and the return ends with one, as the ROM's GETLN did.
      for (const ch of inputPrompt + line) cout(ch.charCodeAt(0) | 0x80);
      cout(0x8d);
    } else write(inputPrompt + line + "\n", false);
    if (machineWait === "line") {
      // GETLN: the line at $200+lineStart with the high bit set, then a return; X its length.
      const text = line.slice(0, 255 - lineStart);
      for (let k = 0; k < text.length; k++) ram[0x200 + lineStart + k] = text.charCodeAt(k) | 0x80;
      ram[0x200 + lineStart + text.length] = 0x8d;
      cpu.x = lineStart + text.length; cpu.a = 0x8d;         // and the return in A, as GETLN left it
      lineStart = 0;
      machineWait = null;
      mode = "running";
      returnFromRom();
      slice();
      return;
    }
    let parsed;
    if (dialect === "int") { intAnswer(line); return; }
    // Applesoft: a bad number is ?REENTER and the whole INPUT again; too few
    // answers asks for the rest with "??"; too many is ?EXTRA IGNORED.
    if (!inputGot.length) inputFirstPrompt = inputPrompt;
    const { items, extra } = splitAnswer(line);
    let used = 0;
    while (inputGot.length < inputTargets.length && used < items.length) {
      const text = items[used++];
      if (inputTargets[inputGot.length].name.endsWith("$")) inputGot.push(text);
      else if (NUMBER.test(text)) inputGot.push(Number(text));
      else {
        if (onErrActive()) { inputGot = []; inputPrompt = inputFirstPrompt; trapError(ERROR_CODES.REENTER); update(); return; }
        write("?REENTER\n", false);
        inputGot = []; inputPrompt = inputFirstPrompt;
        update();
        return;
      }
    }
    if (inputGot.length < inputTargets.length) { inputPrompt = "??"; update(); return; }
    if (used < items.length || extra) write("?EXTRA IGNORED\n", false);
    parsed = inputGot;
    inputGot = []; inputPrompt = inputFirstPrompt;
    mode = "running";
    try {
      inputTargets.forEach((into, k) => into.set(parsed[k]));
    } catch (e) {
      if (!(e instanceof BasicError)) throw e;
      if (trapMessage(e.message)) { update(); return; }
      stop(errorLine(e.message, current));
      update();
      return;
    }
    slice();
  }

  function setGet(ch) {
    if (getTarget.name.endsWith("$")) getTarget.set(ch);
    else if (/^\d$/.test(ch)) getTarget.set(Number(ch));
    else fail("SYNTAX");
  }
  // GET: one key, without Enter and without echo.
  function key(ch) {
    if (mode !== "get") return;
    keyArrived();
    ch = ch.toUpperCase();
    kbd = ch.charCodeAt(0) & 0x7f;
    mode = "running";
    if (machineWait === "key") { machineWait = null; cpu.a = kbd | 0x80; returnFromRom(); slice(); return; }
    try {
      setGet(ch);
    } catch (e) {
      if (!(e instanceof BasicError)) throw e;
      if (trapMessage(e.message)) { update(); return; }
      stop(errorLine(e.message, current));
      update();
      return;
    }
    slice();
  }

  function interrupt() {
    if (monitor && mode !== "ready") { stop(); update(); return; }        // stops code run with G
    if (monitor) { write("*\n", "0"); monitor = false; crdo(); update(); return; } // Ctrl-C, Return: back to BASIC, $E003 to RESTART
    if (mode === "ready") return;
    if (mode === "running" && trapError(255)) { update(); return; }   // ISCNTC: Ctrl-C is error 255 under ONERR
    if (dialect === "int" && mode === "running" && code === programCode) contState = { code, pc, current };
    // Ctrl-C at Applesoft's INPUT: its prompt stays on its row, GETLN's
    // return ends it, then BREAK's CRDO (Codex, on the IIe ROM).
    if (mode === "input" && dialect === "fp") write(inputPrompt + "\n", false);
    breakBell();
    stop(breakLine());
    update();
  }

  function reset(screenText = "") {
    execLines = []; dosNames = null; greeting = null;
    stop(null, false);
    kbd = 0; clicks = [];
    rot = 0; scale = 1; monitor = false;
    cpu.p = 0x24; cpu.s = 0xff; cpu.a = cpu.x = cpu.y = 0;   // RESET: the ROM's handler does CLD first
    ram.fill(0); lcRam.fill(0); aux1k.fill(0); resetLanguageCard(); ram[33] = WIDTH; ram[35] = ROWS; ram[0x32] = 0xff; ram[0x33] = 0xdd; ram[0x36] = 0xf0; ram[0x37] = 0xfd; ram[0x38] = 0x1b; ram[0x39] = 0xfd; ram[0xe4] = 0x7f; ram[0xe6] = 0x20;
    if (drive.disk) inserted = null;
    seedRnd();
    setDisplay({ graphics: false, mixed: true, page2: false, hires: false });
    dialect = "fp";
    placeProgram("fp");
    speed = 255;
    volume = 254;
    monC = monI = monO = false;
    Object.assign(ssc, { in: false, out: false, echo: false, typing: null, printing: null, resume: false });
    printerOn = false;
    clearScreen();
    if (screenText) { write(screenText, "0"); newline(); }
    variables = new Map();
    if (!inserted) loadFile("HELLO");
    else if (insertedFile("HELLO")) loadInserted("HELLO");
    else program.clear();
    update();
  }

  // The power switch and reset boot the System Master again: out with any disk.
  function bootHello() {
    inserted = null; drive.eject(); execLines = []; dosNames = null; greeting = null;
    stop(null, false);
    restartCrdo = true;                        // its greeting program ends through RESTART
    monitor = false;
    dialect = "fp";
    speed = 255;
    loadFile("HELLO");
    programCode = compile();
    code = programCode;
    variables = new Map();
    loops = []; calls = [];
    setVideo("0");
    pc = { li: 0, si: 0 };
    mode = "running";
    // All at once, as before: HELLO is short, and frames needn't wait on it.
    burst = true;
    try { while (mode === "running") slice(); } finally { burst = false; }
  }

  // Booting the disk in the drive (Ctrl-Open-Apple-Reset with a disk in):
  // a fresh machine, a cleared screen, and DOS runs the disk's greeting
  // program, HELLO. False, at the prompt, if the disk has none.
  function bootDisk() {
    execLines = []; dosNames = null; greeting = null;
    stop(null, false);
    restartCrdo = true;                        // its greeting program ends through RESTART
    monitor = false;
    speed = 255;
    setVideo("0");
    textMode();
    clearScreen();
    dialect = "fp";
    placeProgram("fp");
    program.clear();
    variables = new Map();
    openFiles = new Map(); reading = null;
    if (drive.disk) {
      // A WOZ disk: the slot's boot ROM reads its first sector and runs it.
      drive.reset();
      resetLanguageCard();
      cpu.s = 0xff; cpu.p = 0x24;
      machine = { from: "boot" };
      inserted = null;                 // until DOS, booted, hands over (dosGreeting)
      cpu.pc = 0xc600;
      mode = "running";
      schedule();
      update();
      return true;
    }
    if (!inserted || !insertedFile("HELLO")) { update(); return false; }
    try {
      loadInserted("HELLO");
      start();
    } catch (e) {
      if (!(e instanceof BasicError)) throw e;
      stop(errorLine(e.message));
    }
    update();
    return true;
  }
  // Out of the drive: the System Master's files are back.
  function eject() { inserted = null; drive.eject(); openFiles = new Map(); reading = null; }

  loadFile("HELLO");
  // Put a disk image in the drive. Throws DiskError when it isn't a DOS 3.3 disk.
  // One that can't be read leaves the drive as it was and says I/O ERROR, as DOS did.
  // writeProtected: defaults to the WOZ image's own flag, so write-protected
  // story disks (like Zork I) cannot be overwritten if the player forgets to
  // swap in a save disk; pass true or false to override.
  function insertDisk(bytes, fileName = "", { writeProtected } = {}) {
    if (isWoz(bytes)) {
      // The bits of a disk, copy protection and all: only its own code reads
      // it, booted from the drive; DOS's commands don't see it.
      try {
        const disk = readWoz(bytes);
        if (writeProtected !== undefined) disk.writeProtected = writeProtected;
        drive.insert(disk);
      } catch { return null; }
      inserted = null; openFiles = new Map(); reading = null;
      return { volume: null, files: 0, woz: true };
    }
    drive.eject();
    try {
      inserted = readDisk(bytes, { prodosOrder: /\.po$/i.test(fileName) });
      openFiles = new Map(); reading = null;
      return { volume: inserted.volume, files: inserted.files.length };
    } catch (e) {
      if (mode === "ready" && !monitor) { write(errorLine("I/O ERROR") + "\n", false); update(); }
      return null;
    }
  }
  // The disk in the drive as a WOZ2 file, its writes included; null when the drive is empty.
  function diskImage() { return drive.disk ? writeWoz(drive.disk) : null; }
  // A blank, formatted disk, for a game that asks for a save disk.
  function insertBlankDisk() {
    drive.insert(blankDisk());
    inserted = null; openFiles = new Map(); reading = null;
    return { volume: null, files: 0, woz: true, blank: true };
  }
  return { submit, key, press, interrupt, commandChar, type, receive, carrierLost,
    get serial() { return ssc.in || mode === "terminal"; },
    // The card's DTR (on while IN#2, PR#2 or Terminal Mode use it) and speed.
    get printing() { return printerOn; },
    get card() { return { ready: ssc.in || ssc.out || mode === "terminal", baud: ssc.baud }; }, reset, bootHello, bootDisk, eject, screen, insertDisk, insertBlankDisk, diskImage, get mode() { return mode; },
    // A WOZ disk's own code is running (it has the keyboard to itself), and
    // whether the drive's motor is on (the IN USE light).
    get booted() { return machine?.from === "boot" || Boolean(machine?.disk); }, get motor() { return drive.motor; },
    // The motor switched on ($C0E9), not just still turning down.
    get motorOn() { return drive.motorOn; },
    // The display loop: frameDriven on, then frame() once a frame, before it
    // is drawn (see frame). vtime: the machine's time in ms.
    get frameDriven() { return frameDriven; }, set frameDriven(on) { frameDriven = Boolean(on); },
    frame,
    get vtime() { return vtime; },
    // Fast disk (above): on or off, and whether it is running ahead now.
    get fastDisk() { return fastDisk; }, set fastDisk(on) { fastDisk = Boolean(on); },
    get monitor() { return monitor; }, get dialect() { return dialect; },
    // The disk in the drive has been written to: it is no longer the one that went in.
    get diskDirty() { return drive.dirty; },
    clearDiskDirty() { drive.clearDirty(); },
    get diskWriteBlocked() { return drive.writeBlocked; },
    clearDiskWriteBlocked() { drive.clearWriteBlocked(); } };
}

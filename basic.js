// Apple ][ CRT: a small BASIC for a 40-column text screen, in the style of
// the late-70s home computers' ROM BASICs: line-numbered programs, a "]" prompt,
// INPUT that waits for the user, a pretend disk with CATALOG / LOAD / RUN / SAVE,
// and Ctrl-C to stop a running program. The games on the disk were written for
// this project. It draws nothing itself: index.html shows screen() on a page.
//
//   const basic = createBasic({ initial, update, clear });
//   basic.submit(line)     // a typed line: a command, a program line, or INPUT's answer
//   basic.interrupt()      // Ctrl-C
//   basic.screen()         // { text, prompt }: prompt is null while a program runs
//   basic.mode             // "ready" | "input" | "running"
//
// update() is called whenever the screen changed; clear() on HOME.

import { DISK } from "./disk.js";

const WIDTH = 40, MAX_LINES = 200, SLICE = 2000;
const STORE = "apple2-crt-disk";

class BasicError extends Error {}
const fail = (message) => { throw new BasicError(message); };

// --- Tokens -----------------------------------------------------------------
const TOKEN = /\s*(?:(\d*\.\d+|\d+\.?)(?:E([+-]?\d+))?|("[^"]*"?)|([A-Z][A-Z0-9]*\$?)|(<=|>=|<>|[-+*/^=<>(),;:?]))/y;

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
    if (m[1] !== undefined) tokens.push({ type: "num", value: Number(m[1] + (m[2] ? "E" + m[2] : "")) });
    else if (m[3] !== undefined) tokens.push({ type: "str", value: m[3].replace(/^"|"$/g, "") });
    else if (m[4] !== undefined) tokens.push({ type: "word", value: m[4] });
    else tokens.push({ type: "op", value: m[5] === "?" ? "PRINT" : m[5], word: m[5] === "?" });
  }
  return tokens;
}

// Split a line into statements at colons outside quotes. REM swallows the rest.
function splitStatements(text) {
  const parts = [];
  let current = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    if (ch === ":" && !quoted) { parts.push(current.trim()); current = ""; continue; }
    current += ch;
    if (!quoted && /^\s*REM\b/.test(current)) { current += text.slice(i + 1); break; }
  }
  parts.push(current.trim());
  return parts.filter(Boolean);
}

// Numbers print as the ROM did: up to 9 significant digits, no leading zero.
export function formatNumber(n) {
  if (Number.isInteger(n) && Math.abs(n) < 1e9) return String(n);
  let s = Math.abs(n) >= 1e9 || Math.abs(n) < 0.01 ? n.toExponential(8) : n.toPrecision(9);
  s = s.replace(/\.?0+(?=E|e|$)/, "").replace(/e\+?/, "E");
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
} = {}) {
  // --- Screen ---------------------------------------------------------------
  const lines = initial ? initial.split("\n") : [];
  const invLines = lines.map((l) => "0".repeat(l.length));
  let partial = "", invPartial = "", inverse = false;
  let dialect = "fp";            // "fp" = Applesoft ("]"), "int" = Integer BASIC (">")
  let speed = 255;               // SPEED= 0..255 (255 = full speed)
  let volume = 254;              // DOS 3.3 disk volume number (1..254)
  let monCommands = false;       // MON C,I,O echo flag
  const promptChar = () => (dialect === "int" ? ">" : "]");

  // Text wraps at 40 columns, as on the screen. A full row wraps only when the
  // next character comes, so a 40-character PRINT doesn't leave a blank row.
  function write(text, asInverse = inverse) {
    const bit = asInverse ? "1" : "0";
    for (const ch of String(text)) {
      if (ch === "\x07") { bell(); continue; } // CHR$(7): Apple II speaker beep
      if (ch === "\n") { lines.push(partial); invLines.push(invPartial); partial = ""; invPartial = ""; continue; }
      if (partial.length === WIDTH) { lines.push(partial); invLines.push(invPartial); partial = ""; invPartial = ""; }
      partial += ch;
      invPartial += bit;
    }
    if (lines.length > MAX_LINES) {
      invLines.splice(0, lines.length - MAX_LINES);
      lines.splice(0, lines.length - MAX_LINES);
    }
  }
  const newline = () => write("\n", false);
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  function renderRowHtml(row, mask) {
    let out = "", i = 0;
    while (i < row.length) {
      const bit = mask[i];
      let j = i + 1;
      while (j < row.length && mask[j] === bit) j++;
      const chunk = esc(row.slice(i, j));
      out += bit === "1" ? `<span class="inverse">${chunk}</span>` : chunk;
      i = j;
    }
    return out;
  }
  // The text still to be ended belongs to the prompt line while one is shown.
  function screen() {
    const prompt = mode === "running" ? null : partial + (mode === "input" ? inputPrompt : promptChar());
    const rows = mode === "running" && partial ? [...lines, partial] : lines;
    const masks = mode === "running" && partial ? [...invLines, invPartial] : invLines;
    const html = rows.map((r, idx) => renderRowHtml(r, masks[idx] ?? "0".repeat(r.length))).join("\n");
    return { text: rows.join("\n"), html, prompt };
  }

  // --- Program, variables and the pretend disk ------------------------------------
  const program = new Map();
  let variables = new Map();
  let random = makeRandom(Date.now()), lastRandom = random();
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
  function loadFile(rawName) {
    const name = rawName.trim();
    const entry = DISK[name]
      ? { program: DISK[name].program, type: DISK[name].type ?? "A" }
      : savedFiles()[name];
    if (!entry) fail("FILE NOT FOUND");
    dialect = entry.type === "I" ? "int" : "fp";
    variables = new Map();
    program.clear();
    for (const row of entry.program.trim().split("\n")) {
      const m = /^(\d+)\s*(.*)$/.exec(row.trim());
      if (m) program.set(Number(m[1]), m[2]);
    }
  }
  function saveFile(rawName) {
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
    const name = rawName.trim();
    if (!name) fail("SYNTAX");
    if (DISK[name]) { if (!locked) fail("WRITE PROTECTED"); return; }
    const files = savedFiles();
    if (!files[name]) fail("FILE NOT FOUND");
    files[name].locked = locked;
    writeSavedFiles(files);
  }
  function renameFile(arg) {
    const parts = arg.split(",");
    if (parts.length !== 2) fail("SYNTAX");
    const oldName = parts[0].trim(), newName = validFileName(parts[1].trim());
    if (!oldName) fail("SYNTAX");
    if (DISK[oldName]) fail("FILE LOCKED");
    if (DISK[newName]) fail("FILE LOCKED");
    const files = savedFiles();
    if (!files[oldName]) fail("FILE NOT FOUND");
    if (files[oldName].locked || files[newName]?.locked) fail("FILE LOCKED");
    if (oldName !== newName) {
      files[newName] = files[oldName];
      delete files[oldName];
      writeSavedFiles(files);
    }
  }
  function verifyFile(rawName) {
    const name = rawName.trim();
    if (!name) fail("SYNTAX");
    if (!DISK[name] && !savedFiles()[name]) fail("FILE NOT FOUND");
  }
  function initDisk(arg) {
    const m = /^([A-Z][A-Z0-9 .]{0,29}?)(?:\s*,\s*V(\d{1,3}))?$/.exec(arg.trim());
    if (!m) fail("SYNTAX");
    if (m[2] !== undefined) {
      const v = Number(m[2]);
      if (v < 1 || v > 254) fail("SYNTAX");
      volume = v;
    }
    if (!DISK[m[1]] && program.size > 0) saveFile(m[1]);
  }
  function catalog() {
    newline();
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
  let pendingOut = [];           // [{ ch, inv }] when SPEED < 255
  let timer = null;

  function formatError(message, lineNo = null) {
    if (/^(FILE |DISK |WRITE )/.test(message)) return `\n${message}`;
    return dialect === "int"
      ? `*** ${message} ERR${lineNo == null ? "" : " IN " + lineNo}`
      : `?${message} ERROR${lineNo == null ? "" : " IN " + lineNo}`;
  }

  function compile() {
    return [...program].sort(([a], [b]) => a - b).map(([n, text]) => ({ n, statements: splitStatements(text) }));
  }
  function jump(target) {
    if (code !== programCode) code = programCode;
    const li = code.findIndex((line) => line.n === target);
    if (li < 0) fail("UNDEF'D STATEMENT");
    pc = { li, si: 0 };
  }
  let programCode = [];
  function start(fromLine) {
    programCode = compile();
    code = programCode;
    variables = new Map();
    loops = []; calls = [];
    pendingOut = [];
    inverse = false;
    pc = { li: 0, si: 0 };
    if (fromLine !== undefined) jump(fromLine);
    mode = "running";
    schedule();
  }
  // Back to the prompt, which always starts a fresh line.
  function stop(message) {
    mode = "ready";
    pendingOut = [];
    inverse = false;
    clearTimeout(timer);
    if (partial) newline();
    if (message) write(message + "\n");
  }
  function schedule(delay = 0) {
    clearTimeout(timer);
    timer = setTimeout(slice, delay);
  }

  function slice() {
    if (mode === "running" && pendingOut.length) {
      const next = pendingOut.shift();
      write(next.ch, next.inv);
      update();
      if (pendingOut.length) {
        schedule(Math.max(4, Math.round((255 - speed) * 0.45)));
        return;
      }
    }
    try {
      for (let budget = SLICE; mode === "running" && budget > 0; budget--) {
        const line = code[pc.li];
        if (!line) { stop(); break; }
        if (pc.si >= line.statements.length) { pc = { li: pc.li + 1, si: 0 }; continue; }
        current = line.n;
        const statement = line.statements[pc.si];
        pc = { li: pc.li, si: pc.si + 1 };
        execute(tokensOf(statement), 0);
        if (pendingOut.length) {
          schedule(Math.max(4, Math.round((255 - speed) * 0.45)));
          update();
          return;
        }
      }
    } catch (e) {
      if (!(e instanceof BasicError)) throw e;
      if (partial) newline();
      stop(formatError(e.message, current));
    }
    if (mode === "running") schedule();
    update();
  }

  // --- Expressions ---------------------------------------------------------------
  function parser(tokens, at) {
    let i = at;
    const peek = (value) => tokens[i] && tokens[i].value === value && (tokens[i].type === "op" || tokens[i].type === "word");
    const take = (value) => (peek(value) ? (i++, true) : false);
    const need = (value) => { if (!take(value)) fail("SYNTAX"); };
    const num = (v) => (typeof v === "number" ? v : fail("TYPE MISMATCH"));
    const str = (v) => (typeof v === "string" ? v : fail("TYPE MISMATCH"));
    const truth = (b) => (b ? 1 : 0);
    const checkNum = (v) => {
      if (typeof v !== "number" || !Number.isFinite(v)) fail("OVERFLOW");
      if (dialect === "int") {
        const k = Math.trunc(v);
        if (Math.abs(k) > 32767) fail(">32767");
        return k;
      }
      return v;
    };
    const FUNCTIONS = {
      INT: (x) => checkNum(Math.floor(num(x))), ABS: (x) => checkNum(Math.abs(num(x))), SGN: (x) => Math.sign(num(x)),
      SQR: (x) => (num(x) < 0 ? fail("ILLEGAL QUANTITY") : checkNum(Math.sqrt(x))),
      RND: (x) => {
        const n = num(x);
        if (dialect === "int") {
          if (n === 0) fail("RANGE");
          return checkNum(Math.trunc(random() * n));
        }
        if (n < 0) { random = makeRandom(Math.round(-n * 1000)); lastRandom = random(); return lastRandom; }
        return n === 0 ? lastRandom : (lastRandom = random());
      },
      LEN: (s) => str(s).length, VAL: (s) => parseFloat(str(s)) || 0, ASC: (s) => str(s).charCodeAt(0) || fail("ILLEGAL QUANTITY"),
      "STR$": (x) => formatNumber(num(x)), "CHR$": (x) => String.fromCharCode(num(x)),
      "LEFT$": (s, n) => str(s).slice(0, num(n)), "RIGHT$": (s, n) => (num(n) <= 0 ? "" : str(s).slice(-n)),
      "MID$": (s, a, n) => str(s).substr(num(a) - 1, n === undefined ? undefined : num(n)),
    };

    function expression() { return or(); }
    function or() { let v = and(); while (take("OR")) { const r = and(); v = truth(num(v) || num(r)); } return v; }
    function and() { let v = not(); while (take("AND")) { const r = not(); v = truth(num(v) && num(r)); } return v; }
    function not() { return take("NOT") ? truth(!num(not())) : relation(); }
    function relation() {
      let v = sum();
      for (;;) {
        const op = ["=", "<>", "<", ">", "<=", ">="].find((o) => peek(o));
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
    function product() {
      let v = unary();
      for (;;) {
        if (take("*")) v = checkNum(num(v) * num(unary()));
        else if (take("/")) {
          const r = num(unary());
          if (r === 0) fail("DIVISION BY ZERO");
          v = checkNum(dialect === "int" ? Math.trunc(num(v) / r) : num(v) / r);
        } else if (take("MOD")) {
          const r = num(unary());
          if (r === 0) fail("DIVISION BY ZERO");
          v = checkNum(Math.trunc(num(v)) % Math.trunc(r));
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
        return checkNum(t.value);
      }
      if (t.type === "op" && t.value === "(") { const v = expression(); need(")"); return v; }
      if (t.type === "word") {
        if (FUNCTIONS[t.value]) {
          need("(");
          const args = [expression()];
          while (take(",")) args.push(expression());
          need(")");
          const v = FUNCTIONS[t.value](...args);
          if (typeof v === "number" && !Number.isFinite(v)) fail("OVERFLOW");
          return v;
        }
        if (isKeyword(t.value)) fail("SYNTAX");
        return variables.get(t.value) ?? (t.value.endsWith("$") ? "" : 0);
      }
      fail("SYNTAX");
    }
    // A variable name, for INPUT, FOR and assignments.
    function name() {
      const t = tokens[i];
      if (!t || t.type !== "word" || isKeyword(t.value) || FUNCTIONS[t.value]) fail("SYNTAX");
      i++;
      return t.value;
    }
    return { expression, peek, take, need, name, token: () => tokens[i],
      get i() { return i; }, set i(v) { i = v; }, done: () => i >= tokens.length };
  }

  const KEYWORDS = new Set(["PRINT", "INPUT", "LET", "IF", "THEN", "GOTO", "GOSUB", "RETURN", "FOR", "TO", "STEP",
    "NEXT", "END", "STOP", "REM", "HOME", "HTAB", "INVERSE", "NORMAL", "SPEED", "CALL", "MOD",
    "AND", "OR", "NOT", "TAB", "SPC", "CLEAR"]);
  const isKeyword = (word) => KEYWORDS.has(word);

  function assign(name, value) {
    if (name.endsWith("$") !== (typeof value === "string")) fail("TYPE MISMATCH");
    if (typeof value === "number" && dialect === "int") {
      value = Math.trunc(value);
      if (Math.abs(value) > 32767) fail(">32767");
    }
    variables.set(name, value);
  }

  // --- Statements ---------------------------------------------------------------
  function execute(tokens, at) {
    const p = parser(tokens, at);
    const t = tokens[at];
    if (!t) return;
    // IF ... THEN 100 lands here with a bare line number.
    if (t.type === "num") { jump(t.value); return; }
    const word = (t.type === "word" || t.word) && isKeyword(t.value) ? t.value : null;
    if (word) p.i = at + 1;
    switch (word) {
      case "REM": return;
      case "END": stop(); return;
      case "STOP": stop(`BREAK IN ${current}`); return;
      case "HOME": lines.length = 0; invLines.length = 0; partial = ""; invPartial = ""; clear(); return;
      case "CLEAR": variables = new Map(); loops = []; calls = []; inverse = false; return;
      case "INVERSE": inverse = true; return end(p);
      case "NORMAL": inverse = false; return end(p);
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
        if (addr === 64600) { lines.length = 0; invLines.length = 0; partial = ""; invPartial = ""; clear(); }
        else if (addr === 64578) { partial = ""; invPartial = ""; }
        else if (addr === 65338 || addr === 65245) bell();
        return;
      }
      case "PRINT": return print(p);
      case "INPUT": return input(p);
      case "HTAB": {
        const col = Math.floor(p.expression());
        if (col < 1 || col > WIDTH) fail("ILLEGAL QUANTITY");
        if (partial.length >= col) { newline(); }
        write(" ".repeat(col - 1 - partial.length), false);
        return end(p);
      }
      case "GOTO": { const n = p.expression(); end(p); jump(n); return; }
      case "GOSUB": {
        const n = p.expression(); end(p);
        calls.push({ code, pc });
        if (calls.length > 100) fail("OUT OF MEMORY");
        jump(n);
        return;
      }
      case "RETURN": {
        const back = calls.pop() ?? fail("RETURN WITHOUT GOSUB");
        code = back.code; pc = back.pc;
        return;
      }
      case "IF": {
        const condition = p.expression();
        if (!p.take("THEN") && !p.peek("GOTO")) fail("SYNTAX");
        const truthy = typeof condition === "string" ? condition !== "" : condition !== 0;
        // False: skip the rest of the line, as the ROM did.
        if (!truthy) { pc = { li: pc.li + 1, si: 0 }; return; }
        return execute(tokens, p.i);
      }
      case "FOR": {
        const v = { value: p.name() };
        if (v.value.endsWith("$")) fail("TYPE MISMATCH");
        p.need("=");
        const from = p.expression();
        p.need("TO");
        const to = p.expression();
        const step = p.take("STEP") ? p.expression() : 1;
        end(p);
        assign(v.value, from);
        const existing = loops.findIndex((l) => l.name === v.value);
        if (existing >= 0) loops.length = existing;
        loops.push({ name: v.value, to, step, code, pc });
        return;
      }
      case "NEXT": {
        const names = [];
        if (!p.done()) do names.push(p.name()); while (p.take(","));
        for (const name of names.length ? names : [null]) {
          let index = loops.length - 1;
          if (name) while (index >= 0 && loops[index].name !== name) index--;
          if (index < 0) fail("NEXT WITHOUT FOR");
          loops.length = index + 1;
          const loop = loops[index];
          const value = variables.get(loop.name) + loop.step;
          variables.set(loop.name, value);
          if (loop.step >= 0 ? value <= loop.to : value >= loop.to) { code = loop.code; pc = loop.pc; return; }
          loops.pop();
        }
        return;
      }
      case "LET": case null: break;
      default: fail("SYNTAX"); // a keyword that can't start a statement (THEN, TO, ...)
    }
    // Assignment, with or without LET.
    const name = p.name();
    p.need("=");
    assign(name, p.expression());
    end(p);
  }
  const end = (p) => { if (!p.done()) fail("SYNTAX"); };

  function emitPrint(text, asInverse = inverse) {
    if (speed < 255 && mode === "running") {
      for (const ch of String(text)) pendingOut.push({ ch, inv: ch === "\n" ? false : asInverse });
    } else {
      write(text, asInverse);
    }
  }

  function print(p) {
    const atLineStart = partial.length === 0 && pendingOut.length === 0;
    let buf = "";
    let newlineAfter = true;
    while (!p.done()) {
      newlineAfter = true;
      if (p.take(";")) { newlineAfter = false; continue; }
      if (p.take(",")) {
        newlineAfter = false;
        const col = (partial.length + buf.length) % WIDTH;
        const next = (Math.floor(col / 16) + 1) * 16;
        buf += next >= WIDTH ? "\n" : " ".repeat(next - col);
        continue;
      }
      if (p.peek("TAB") || p.peek("SPC")) {
        const fn = p.take("TAB") ? "TAB" : (p.take("SPC"), "SPC");
        p.need("(");
        const n = Math.floor(p.expression());
        p.need(")");
        if (n < 0 || n > 255) fail("ILLEGAL QUANTITY");
        const col = (partial.length + buf.length) % WIDTH;
        buf += " ".repeat(fn === "SPC" ? n : Math.max(0, n - 1 - col));
        newlineAfter = false;
        continue;
      }
      const v = p.expression();
      buf += typeof v === "number" ? formatNumber(v) : v;
    }
    // DOS 3.3 CHR$(4) (Ctrl-D) hook at the start of a printed line.
    if (atLineStart && newlineAfter && buf.startsWith("\x04")) {
      const dosCmd = buf.slice(1).trim().toUpperCase();
      if (dosCmd && command(dosCmd, true)) return;
    }
    emitPrint(buf + (newlineAfter ? "\n" : ""));
  }

  // INPUT "PROMPT";A  shows the prompt as is; INPUT A,B  shows "?".
  function input(p) {
    let prompt = "?";
    const t = p.token();
    if (t && t.type === "str") { p.i++; p.need(";"); prompt = t.value; }
    const targets = [p.name()];
    while (p.take(",")) targets.push(p.name());
    end(p);
    inputPrompt = prompt;
    inputTargets = targets;
    mode = "input";
  }

  // --- Typed lines & DOS 3.3 commands -----------------------------------------------
  function command(line, fromCtrlD = false) {
    const trimmed = line.trim();
    const [verb, ...rest] = trimmed.split(/\s+/);
    const arg = rest.join(" ");
    const echoDos = () => { if (monCommands && fromCtrlD) write(trimmed + "\n", false); };
    switch (verb) {
      case "LIST": {
        if (fromCtrlD) return false;
        const m = /^(\d+)?\s*(-)?\s*(\d+)?$/.exec(arg);
        if (!m) fail("SYNTAX");
        const from = m[1] ? Number(m[1]) : 0;
        const to = m[3] ? Number(m[3]) : m[2] || !m[1] ? Infinity : from;
        for (const [n, text] of [...program].sort(([a], [b]) => a - b)) {
          if (n >= from && n <= to) emitPrint(`${n} ${text}\n`, false);
        }
        return true;
      }
      case "NEW":
        if (fromCtrlD) return false;
        program.clear(); variables = new Map(); inverse = false; speed = 255;
        return true;
      case "INT":
        echoDos();
        dialect = "int"; program.clear(); variables = new Map(); inverse = false; speed = 255;
        return true;
      case "FP":
        echoDos();
        dialect = "fp"; program.clear(); variables = new Map(); inverse = false; speed = 255;
        return true;
      case "RUN":
        echoDos();
        if (/^\d+$/.test(arg)) start(Number(arg));
        else { if (arg) loadFile(arg); start(); }
        return true;
      case "LOAD": if (!arg) fail("SYNTAX"); echoDos(); loadFile(arg); return true;
      case "SAVE": if (!arg) fail("SYNTAX"); echoDos(); saveFile(arg); return true;
      case "DELETE": if (!arg) fail("SYNTAX"); echoDos(); deleteFile(arg); return true;
      case "LOCK": if (!arg) fail("SYNTAX"); echoDos(); lockFile(arg, true); return true;
      case "UNLOCK": if (!arg) fail("SYNTAX"); echoDos(); lockFile(arg, false); return true;
      case "RENAME": if (!arg) fail("SYNTAX"); echoDos(); renameFile(arg); return true;
      case "VERIFY": if (!arg) fail("SYNTAX"); echoDos(); verifyFile(arg); return true;
      case "INIT": if (!arg) fail("SYNTAX"); echoDos(); initDisk(arg); return true;
      case "MON": monCommands = true; return true;
      case "NOMON": monCommands = false; return true;
      case "CATALOG": echoDos(); catalog(); return true;
      case "HELP":
        write([
          "DOS 3.3: CATALOG  RUN  LOAD  SAVE",
          "  LOCK UNLOCK RENAME DELETE VERIFY",
          "  INT (>)  FP (])  MON/NOMON  PR#6",
          "BASIC: LIST  NEW   CTRL-C TO BREAK",
          "",
          "PRINT INPUT LET IF..THEN GOTO GOSUB",
          "RETURN FOR..TO..STEP NEXT END REM",
          "HOME HTAB INVERSE NORMAL SPEED= CALL",
          "RND INT ABS SGN SQR MOD LEN VAL STR$",
          "LEFT$ RIGHT$ MID$ CHR$ ASC",
        ].join("\n") + "\n", false);
        return true;
    }
    if (/^PR#\s*6$/.test(trimmed)) {
      if (reboot) reboot();
      else { loadFile("HELLO"); start(); }
      return true;
    }
    return false;
  }

  function submit(typed) {
    const line = typed.toUpperCase().replace(/\s+$/, "");
    if (mode === "running") return;
    if (mode === "input") return answer(line);
    inverse = false;
    write(promptChar() + line + "\n", false);
    const trimmed = line.trim();
    if (!trimmed) return update();
    const edit = /^(\d+)\s*(.*)$/.exec(trimmed);
    try {
      if (edit) {
        const n = Number(edit[1]);
        if (n > (dialect === "int" ? 32767 : 63999)) fail(dialect === "int" ? ">32767" : "SYNTAX");
        if (edit[2]) program.set(n, edit[2]); else program.delete(n);
      } else if (!command(trimmed)) {
        // A statement typed without a line number runs at once.
        programCode = compile();
        code = [{ n: null, statements: splitStatements(trimmed) }];
        pc = { li: 0, si: 0 };
        current = null;
        loops = []; calls = [];
        mode = "running";
        slice();
        return;
      } else if (pendingOut.length) {
        mode = "running";
        slice();
        return;
      }
    } catch (e) {
      if (!(e instanceof BasicError)) throw e;
      write(formatError(e.message) + "\n", false);
    }
    update();
  }

  function answer(line) {
    inverse = false;
    write(inputPrompt + line + "\n", false);
    const values = inputTargets.length > 1 ? line.split(",") : [line];
    const parsed = [];
    for (let k = 0; k < inputTargets.length; k++) {
      const raw = (values[k] ?? "").trim();
      if (inputTargets[k].endsWith("$")) parsed.push(raw.replace(/^"|"$/g, ""));
      else if (dialect === "int" ? /^[-+]?\d+$/.test(raw) && Math.abs(Number(raw)) <= 32767
        : /^[-+]?(\d+\.?\d*|\.\d+)(E[-+]?\d+)?$/.test(raw)) parsed.push(Number(raw));
      else { write("?REENTER\n", false); update(); return; }
    }
    if (values.length < inputTargets.length) { write("?REENTER\n"); update(); return; }
    inputTargets.forEach((name, k) => variables.set(name, parsed[k]));
    mode = "running";
    slice();
  }

  function interrupt() {
    if (mode === "ready") return;
    stop(current == null ? "BREAK" : `BREAK IN ${current}`);
    update();
  }

  function reset(screenText = "") {
    stop();
    dialect = "fp";
    speed = 255;
    volume = 254;
    monCommands = false;
    lines.length = 0;
    invLines.length = 0;
    partial = "";
    invPartial = "";
    if (screenText) {
      for (const row of screenText.split("\n")) {
        lines.push(row);
        invLines.push("0".repeat(row.length));
      }
    }
    variables = new Map();
    loadFile("HELLO");
    update();
  }

  function bootHello() {
    stop();
    dialect = "fp";
    speed = 255;
    loadFile("HELLO");
    programCode = compile();
    code = programCode;
    variables = new Map();
    loops = []; calls = [];
    inverse = false;
    pc = { li: 0, si: 0 };
    mode = "running";
    while (mode === "running") slice();
  }

  loadFile("HELLO");
  return { submit, interrupt, reset, bootHello, screen, get mode() { return mode; }, get dialect() { return dialect; } };
}

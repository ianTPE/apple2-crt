// Green Screen BASIC: a small BASIC for a 40-column text screen, in the style of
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
const STORE = "green-screen-basic-disk";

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

export function createBasic({ initial = "", update = () => {}, clear = () => {} } = {}) {
  // --- Screen ---------------------------------------------------------------
  const lines = initial ? initial.split("\n") : [];
  let partial = "";
  // Text wraps at 40 columns, as on the screen. A full row wraps only when the
  // next character comes, so a 40-character PRINT doesn't leave a blank row.
  function write(text) {
    for (const ch of String(text)) {
      if (ch === "\n") { lines.push(partial); partial = ""; continue; }
      if (partial.length === WIDTH) { lines.push(partial); partial = ""; }
      partial += ch;
    }
    if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
  }
  const newline = () => write("\n");
  // The text still to be ended belongs to the prompt line while one is shown.
  function screen() {
    const prompt = mode === "running" ? null : partial + (mode === "input" ? inputPrompt : "]");
    const rows = mode === "running" && partial ? [...lines, partial] : lines;
    return { text: rows.join("\n"), prompt };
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

  function savedFiles() {
    try { return JSON.parse(globalThis.localStorage?.getItem(STORE) ?? "{}"); } catch { return {}; }
  }
  function loadFile(name) {
    const text = DISK[name]?.program ?? savedFiles()[name];
    if (text === undefined) fail("FILE NOT FOUND");
    program.clear();
    for (const row of text.trim().split("\n")) {
      const m = /^(\d+)\s*(.*)$/.exec(row.trim());
      if (m) program.set(Number(m[1]), m[2]);
    }
  }
  function saveFile(name) {
    if (DISK[name]) fail("FILE LOCKED");
    const files = savedFiles();
    files[name] = [...program].sort(([a], [b]) => a - b).map(([n, s]) => `${n} ${s}`).join("\n");
    try { globalThis.localStorage?.setItem(STORE, JSON.stringify(files)); } catch { fail("DISK FULL"); }
  }
  function catalog() {
    newline();
    write("DISK VOLUME 254\n\n");
    const sectors = (text) => String(Math.ceil(text.length / 256) + 1).padStart(3, "0");
    for (const [name, file] of Object.entries(DISK)) write(`*A ${sectors(file.program)} ${name}\n`);
    for (const [name, text] of Object.entries(savedFiles())) write(` A ${sectors(text)} ${name}\n`);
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
  let timer = null;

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
    pc = { li: 0, si: 0 };
    if (fromLine !== undefined) jump(fromLine);
    mode = "running";
    schedule();
  }
  // Back to the prompt, which always starts a fresh line.
  function stop(message) {
    mode = "ready";
    clearTimeout(timer);
    if (partial) newline();
    if (message) write(message + "\n");
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(slice, 0);
  }

  function slice() {
    try {
      for (let budget = SLICE; mode === "running" && budget > 0; budget--) {
        const line = code[pc.li];
        if (!line) { stop(); break; }
        if (pc.si >= line.statements.length) { pc = { li: pc.li + 1, si: 0 }; continue; }
        current = line.n;
        const statement = line.statements[pc.si];
        pc = { li: pc.li, si: pc.si + 1 };
        execute(tokensOf(statement), 0);
      }
    } catch (e) {
      if (!(e instanceof BasicError)) throw e;
      if (partial) newline();
      stop(`?${e.message} ERROR${current == null ? "" : " IN " + current}`);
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
    const FUNCTIONS = {
      INT: (x) => Math.floor(num(x)), ABS: (x) => Math.abs(num(x)), SGN: (x) => Math.sign(num(x)),
      SQR: (x) => (num(x) < 0 ? fail("ILLEGAL QUANTITY") : Math.sqrt(x)),
      RND: (x) => {
        if (num(x) < 0) { random = makeRandom(Math.round(-x * 1000)); lastRandom = random(); return lastRandom; }
        return x === 0 ? lastRandom : (lastRandom = random());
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
          else v = num(v) + num(r);
        } else if (take("-")) v = num(v) - num(product());
        else return v;
      }
    }
    function product() {
      let v = unary();
      for (;;) {
        if (take("*")) v = num(v) * num(unary());
        else if (take("/")) { const r = num(unary()); if (r === 0) fail("DIVISION BY ZERO"); v = num(v) / r; }
        else return v;
      }
    }
    function unary() {
      if (take("-")) return -num(unary());
      if (take("+")) return num(unary());
      return power();
    }
    function power() {
      let v = atom();
      while (take("^")) v = Math.pow(num(v), num(unary()));
      return v;
    }
    function atom() {
      const t = tokens[i++];
      if (!t) fail("SYNTAX");
      if (t.type === "num" || t.type === "str") return t.value;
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
    "NEXT", "END", "STOP", "REM", "HOME", "HTAB", "AND", "OR", "NOT", "TAB", "SPC", "CLEAR"]);
  const isKeyword = (word) => KEYWORDS.has(word);

  function assign(name, value) {
    if (name.endsWith("$") !== (typeof value === "string")) fail("TYPE MISMATCH");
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
      case "HOME": lines.length = 0; partial = ""; clear(); return;
      case "CLEAR": variables = new Map(); loops = []; calls = []; return;
      case "PRINT": return print(p);
      case "INPUT": return input(p);
      case "HTAB": {
        const col = Math.floor(p.expression());
        if (col < 1 || col > WIDTH) fail("ILLEGAL QUANTITY");
        if (partial.length >= col) { newline(); }
        write(" ".repeat(col - 1 - partial.length));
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

  function print(p) {
    let newlineAfter = true;
    while (!p.done()) {
      newlineAfter = true;
      if (p.take(";")) { newlineAfter = false; continue; }
      if (p.take(",")) {
        newlineAfter = false;
        const next = (Math.floor(partial.length / 16) + 1) * 16;
        if (next >= WIDTH) newline(); else write(" ".repeat(next - partial.length));
        continue;
      }
      if (p.peek("TAB") || p.peek("SPC")) {
        const fn = p.take("TAB") ? "TAB" : (p.take("SPC"), "SPC");
        p.need("(");
        const n = Math.floor(p.expression());
        p.need(")");
        if (n < 0 || n > 255) fail("ILLEGAL QUANTITY");
        write(" ".repeat(fn === "SPC" ? n : Math.max(0, n - 1 - partial.length)));
        newlineAfter = false;
        continue;
      }
      const v = p.expression();
      write(typeof v === "number" ? formatNumber(v) : v);
    }
    if (newlineAfter) newline();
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

  // --- Typed lines ------------------------------------------------------------------
  function command(line) {
    const [verb, ...rest] = line.trim().split(/\s+/);
    const arg = rest.join(" ");
    switch (verb) {
      case "LIST": {
        const m = /^(\d+)?\s*(-)?\s*(\d+)?$/.exec(arg);
        if (!m) fail("SYNTAX");
        const from = m[1] ? Number(m[1]) : 0;
        const to = m[3] ? Number(m[3]) : m[2] || !m[1] ? Infinity : from;
        for (const [n, text] of [...program].sort(([a], [b]) => a - b)) if (n >= from && n <= to) write(`${n} ${text}\n`);
        return true;
      }
      case "NEW": program.clear(); variables = new Map(); return true;
      case "RUN":
        if (/^\d+$/.test(arg)) start(Number(arg));
        else { if (arg) loadFile(arg); start(); }
        return true;
      case "LOAD": if (!arg) fail("SYNTAX"); loadFile(arg); return true;
      case "SAVE": if (!arg) fail("SYNTAX"); saveFile(arg); return true;
      case "CATALOG": catalog(); return true;
      case "HELP":
        write([
          "CATALOG    LIST THE PROGRAMS ON DISK",
          "RUN NAME   LOAD AND RUN A PROGRAM",
          "LOAD NAME  SAVE NAME   LIST  NEW",
          "CTRL-C STOPS A RUNNING PROGRAM.",
          "",
          "PRINT INPUT LET IF..THEN GOTO GOSUB",
          "RETURN FOR..TO..STEP NEXT END REM",
          "HOME HTAB  RND INT ABS SGN SQR LEN",
          "VAL STR$ LEFT$ RIGHT$ MID$ CHR$ ASC",
        ].join("\n") + "\n");
        return true;
    }
    return false;
  }

  function submit(typed) {
    const line = typed.toUpperCase().replace(/\s+$/, "");
    if (mode === "running") return;
    if (mode === "input") return answer(line);
    write("]" + line + "\n");
    const trimmed = line.trim();
    if (!trimmed) return update();
    const edit = /^(\d+)\s*(.*)$/.exec(trimmed);
    try {
      if (edit) {
        const n = Number(edit[1]);
        if (n > 63999) fail("SYNTAX");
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
      }
    } catch (e) {
      if (!(e instanceof BasicError)) throw e;
      // Disk errors print bare, as DOS did; the rest as BASIC errors.
      write(/^(FILE |DISK )/.test(e.message) ? `\n${e.message}\n` : `?${e.message} ERROR\n`);
    }
    update();
  }

  function answer(line) {
    write(inputPrompt + line + "\n");
    const values = inputTargets.length > 1 ? line.split(",") : [line];
    const parsed = [];
    for (let k = 0; k < inputTargets.length; k++) {
      const raw = (values[k] ?? "").trim();
      if (inputTargets[k].endsWith("$")) parsed.push(raw.replace(/^"|"$/g, ""));
      else if (/^[-+]?(\d+\.?\d*|\.\d+)(E[-+]?\d+)?$/.test(raw)) parsed.push(Number(raw));
      else { write("?REENTER\n"); update(); return; }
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

  loadFile("HELLO");
  return { submit, interrupt, screen, get mode() { return mode; } };
}

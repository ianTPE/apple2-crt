// Klaus Dormann's decimal-mode test (after Bruce Clark): every ADC and SBC of
// two bytes, with carry clear and set, in decimal mode, against a prediction
// the test computes in binary. It ships only as source, so this file carries a
// small assembler for the part of the AS65 syntax that source uses. Like the
// functional test it is GPL-3.0: downloaded into test/.cache/ on first run,
// never kept here, and skipped offline.
// https://github.com/Klaus2m5/6502_65C02_functional_tests
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createCpu, OPCODES } from "../cpu6502.js";

const URL_SOURCE = "https://raw.githubusercontent.com/Klaus2m5/6502_65C02_functional_tests/master/6502_decimal_test.a65";
const CACHE = new URL("./.cache/", import.meta.url);

async function fetchCached(name, url) {
  const file = new URL(name, CACHE);
  try { return await readFile(file, "utf8"); } catch {}
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  const text = await response.text();
  await mkdir(CACHE, { recursive: true });
  await writeFile(file, text);
  return text;
}

// mnemonic -> mode -> opcode, from the CPU's table. A wrong entry there would
// assemble wrong code and make this test fail, never pass by mistake.
const ENCODE = {};
for (const [code, { name, mode }] of Object.entries(OPCODES)) (ENCODE[name] ??= {})[mode] = Number(code);

// Two passes over the source. Handles: labels, NAME = expr, org, ds, db,
// bss/code/end, if/endif (with = and !=), macro bodies (skipped; a call to
// end_of_test becomes JMP * so the run can stop on it), and the 6502 modes.
function assemble(source, overrides = {}) {
  const lines = source.split("\n").map((line) => line.replace(/;.*$/, "").replace(/\s+$/, ""));
  let symbols = {};
  const memory = new Uint8Array(65536);
  for (const pass of [1, 2]) {
    const known = symbols;
    symbols = { ...overrides };
    let pc = 0, skipping = 0, inMacro = false;
    const value = (text) => {
      let total = 0, sign = 1;
      for (const token of text.replace(/\s+/g, "").split(/([+-])/)) {
        if (token === "+") { sign = 1; continue; }
        if (token === "-") { sign = -1; continue; }
        if (token === "") continue;
        let v;
        if (token === "*") v = pc;
        else if (token.startsWith("$")) v = parseInt(token.slice(1), 16);
        else if (/^\d+$/.test(token)) v = parseInt(token, 10);
        else if (token in symbols) v = symbols[token];
        else if (token in known) v = known[token];     // a label further on, found in pass 1
        else if (pass === 1) v = 0x1234;               // not seen yet: assume a full address
        else throw new Error(`unknown symbol ${token}`);
        total += sign * v;
      }
      return total;
    };
    const emit = (...bytes) => { for (const b of bytes) { if (pass === 2) memory[pc] = b & 0xff; pc++; } };
    for (const raw of lines) {
      if (!raw.trim()) continue;
      const words = raw.trim().split(/\s+/);
      const head = words[0].toLowerCase();
      if (head === "endm") { inMacro = false; continue; }
      if (inMacro) continue;
      if (head === "endif") { if (skipping) skipping--; continue; }
      if (head === "if") {
        if (skipping) { skipping++; continue; }
        const [, l, op, r] = raw.trim().match(/^if\s+(.+?)\s*(!=|=)\s*(.+)$/i);
        const same = value(l) === value(r);
        if (op === "=" ? !same : same) skipping = 1;
        continue;
      }
      if (skipping) continue;
      // NAME = expr
      const equate = raw.match(/^(\w+)\s*=\s*(.+)$/);
      if (equate) { symbols[equate[1]] ??= value(equate[2]); continue; }
      let rest = raw;
      if (!/^\s/.test(raw)) {               // a label in column 1
        const [label, ...more] = raw.split(/\s+/);
        if (more[0]?.toLowerCase() === "macro") { inMacro = true; continue; }
        symbols[label] = pc;
        rest = more.join(" ");
      }
      rest = rest.trim();
      if (!rest) continue;
      const [word, ...args] = rest.split(/\s+/);
      const op = word.toUpperCase();
      const operand = args.join("");
      if (op === "BSS" || op === "CODE" || op === "END") continue;
      if (op === "ORG") { pc = value(operand); continue; }
      if (op === "DS") { pc += value(operand); continue; }
      if (op === "DB") { emit(...operand.split(",").map(value)); continue; }
      if (op === "END_OF_TEST") { emit(0x4c, pc & 0xff, pc >> 8); continue; }   // JMP *
      const modes = ENCODE[op];
      if (!modes) throw new Error(`unknown instruction: ${rest}`);
      let m;
      if (!operand) emit(modes.imp ?? modes.acc);
      else if (operand.toUpperCase() === "A") emit(modes.acc);
      else if (operand.startsWith("#")) emit(modes.imm, value(operand.slice(1)));
      else if (modes.rel !== undefined) {
        const offset = value(operand) - (pc + 2);
        if (pass === 2 && (offset < -128 || offset > 127)) throw new Error(`branch out of range: ${rest}`);
        emit(modes.rel, offset);
      } else if ((m = operand.match(/^\((.+),x\)$/i))) emit(modes.izx, value(m[1]));
      else if ((m = operand.match(/^\((.+)\),y$/i))) emit(modes.izy, value(m[1]));
      else if ((m = operand.match(/^\((.+)\)$/))) { const v = value(m[1]); emit(modes.ind, v, v >> 8); }
      else {
        const [, base, index = ""] = operand.match(/^(.+?)(?:,([xy]))?$/i);
        const v = value(base), i = index.toLowerCase();
        const zp = v < 0x100 && modes["zp" + i] !== undefined;
        if (zp) emit(modes["zp" + i], v);
        else emit(modes["abs" + i], v, v >> 8);
      }
    }
  }
  return { memory, symbols };
}

let source = null, why = "";
try { source = await fetchCached("6502_decimal_test.a65", URL_SOURCE); }
catch (error) { why = `Dormann decimal test not available: ${error.message}`; }

// cputype 0 is the NMOS 6502. The source checks only A and C by default; on
// the NMOS part N, V and Z are predictable too, so all of them are checked.
const NMOS = { cputype: 0, vld_bcd: 0, chk_a: 1, chk_n: 1, chk_v: 1, chk_z: 1, chk_c: 1 };

test("Klaus Dormann's decimal test: every ADC and SBC, A and all four flags", { skip: source ? false : why, timeout: 120000 }, () => {
  const { memory, symbols } = assemble(source, NMOS);
  const ram = memory;
  const cpu = createCpu({ read: (a) => ram[a], write: (a, v) => { ram[a] = v; } });
  cpu.pc = symbols.TEST;
  let steps = 0;
  while (cpu.pc !== symbols.DONE && steps < 50_000_000) { cpu.step(); steps++; }
  assert.equal(cpu.pc, symbols.DONE, `never reached DONE after ${steps} instructions`);
  const n1 = ram[symbols.N1], n2 = ram[symbols.N2], carry = cpu.y & 1;
  const hex = (v) => "$" + v.toString(16).padStart(2, "0");
  assert.equal(ram[symbols.ERROR], 0,
    `first mismatch: ${hex(n1)} and ${hex(n2)} with carry ${carry}: ` +
    `got A=${hex(ram[symbols.DA])} P=${hex(ram[symbols.DNVZC])}, ` +
    `expected A=${hex(ram[symbols.AR])} N=${hex(ram[symbols.NF] & 0x80)} V=${hex(ram[symbols.VF] & 0x40)} ` +
    `Z=${hex(ram[symbols.ZF] & 2)} C=${hex(ram[symbols.CF] & 1)}`);
});

// Klaus Dormann's 6502 functional test, the usual yardstick for a 6502 core.
// It is GPL-3.0, so it is not kept in this repository: the first run downloads
// it into test/.cache/ (ignored by git), and without a network the test skips.
// https://github.com/Klaus2m5/6502_65C02_functional_tests
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createCpu, disassemble } from "../cpu6502.js";

const SOURCE = "https://raw.githubusercontent.com/Klaus2m5/6502_65C02_functional_tests/master/bin_files/";
const CACHE = new URL("./.cache/", import.meta.url);
const START = 0x0400;
const SUCCESS = 0x3469;   // "jmp *  ;test passed, no errors" in the listing

async function fetchCached(name) {
  const file = new URL(name, CACHE);
  try { return await readFile(file); } catch {}
  const response = await fetch(SOURCE + name);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await mkdir(CACHE, { recursive: true });
  await writeFile(file, bytes);
  return bytes;
}

let image = null, why = "";
try { image = await fetchCached("6502_functional_test.bin"); }
catch (error) { why = `Dormann test not available: ${error.message}`; }

test("Klaus Dormann's 6502 functional test reaches its success trap", { skip: image ? false : why, timeout: 120000 }, () => {
  const ram = new Uint8Array(image);
  const read = (a) => ram[a];
  const cpu = createCpu({ read, write: (a, v) => { ram[a] = v; } });
  cpu.pc = START;
  let steps = 0;
  for (;;) {
    const at = cpu.pc;
    cpu.step();
    steps++;
    if (cpu.pc === at) break;                   // every trap is a jump or branch to itself
    if (steps > 200_000_000) break;
  }
  // On failure, look the address up in test/.cache/6502_functional_test.lst.
  const where = disassemble(read, cpu.pc).text;
  assert.equal(cpu.pc, SUCCESS,
    `trapped at $${cpu.pc.toString(16).padStart(4, "0")} (${where}) after ${steps} instructions; ` +
    `A=${cpu.a.toString(16)} X=${cpu.x.toString(16)} Y=${cpu.y.toString(16)} P=${cpu.p.toString(16)} S=${cpu.s.toString(16)}`);
});

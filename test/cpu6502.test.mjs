// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCpu, disassemble, FLAGS } from "../cpu6502.js";

// A CPU over 64K of RAM, with code at $0300; runs until a BRK ($00) or limit.
function machine(bytes, at = 0x300) {
  const ram = new Uint8Array(65536);
  ram.set(bytes, at);
  const cpu = createCpu({ read: (a) => ram[a], write: (a, v) => { ram[a] = v; } });
  cpu.pc = at;
  let cycles = 0;
  const run = (limit = 100000) => {
    while (ram[cpu.pc] !== 0 && limit-- > 0) cycles += cpu.step();
    return cycles;
  };
  return { ram, cpu, run };
}

test("loads, stores, transfers and flags", () => {
  // LDA #$80; STA $10; LDX $10; INX; TXA; LDY #0; BRK
  const { cpu, ram, run } = machine([0xa9, 0x80, 0x85, 0x10, 0xa6, 0x10, 0xe8, 0x8a, 0xa0, 0x00]);
  run();
  assert.equal(ram[0x10], 0x80);
  assert.equal(cpu.a, 0x81);
  assert.equal(cpu.p & FLAGS.Z, FLAGS.Z);       // from LDY #0
  assert.equal(cpu.p & FLAGS.N, 0);
});

test("ADC and SBC, binary and decimal, with carry and overflow", () => {
  const sum = (a, v, c, d) => {
    // SEC/CLC; SED/CLD; LDA #a; ADC #v; BRK
    const { cpu, run } = machine([c ? 0x38 : 0x18, d ? 0xf8 : 0xd8, 0xa9, a, 0x69, v]);
    run();
    return [cpu.a, cpu.p & FLAGS.C, (cpu.p & FLAGS.V) >> 6];
  };
  const diff = (a, v, c, d) => {
    const { cpu, run } = machine([c ? 0x38 : 0x18, d ? 0xf8 : 0xd8, 0xa9, a, 0xe9, v]);
    run();
    return [cpu.a, cpu.p & FLAGS.C, (cpu.p & FLAGS.V) >> 6];
  };
  assert.deepEqual(sum(0x50, 0x50, 0, false), [0xa0, 0, 1]);   // overflow into the sign
  assert.deepEqual(sum(0xff, 0x01, 0, false), [0x00, 1, 0]);
  assert.deepEqual(sum(0x19, 0x28, 1, true), [0x48, 0, 0]);    // 19 + 28 + 1 = 48
  assert.deepEqual(sum(0x99, 0x01, 0, true), [0x00, 1, 0]);    // 99 + 1 = 100
  assert.deepEqual(diff(0x50, 0xf0, 1, false), [0x60, 0, 0]);
  assert.deepEqual(diff(0x80, 0x01, 1, false), [0x7f, 1, 1]);
  assert.deepEqual(diff(0x42, 0x13, 1, true), [0x29, 1, 0]);   // 42 - 13 = 29
  assert.deepEqual(diff(0x00, 0x01, 1, true), [0x99, 0, 0]);   // 0 - 1 = 99, borrow
});

test("JSR / RTS, the stack, loops and branch timing", () => {
  // LDX #5; loop: JSR $0310; DEX; BNE loop; BRK  ...  $0310: INC $20; RTS
  const code = [0xa2, 0x05, 0x20, 0x10, 0x03, 0xca, 0xd0, 0xfa];
  const { cpu, ram, run } = machine(code);
  ram.set([0xe6, 0x20, 0x60], 0x310);
  const cycles = run();
  assert.equal(ram[0x20], 5);
  assert.equal(cpu.s, 0xff);
  // LDX 2, then 5 x (JSR 6, INC 5, RTS 6, DEX 2, BNE 3), the last BNE not taken: 2.
  assert.equal(cycles, 2 + 5 * 22 - 1);
});

test("JMP ($xxFF) wraps within the page, as the NMOS 6502 did", () => {
  const { cpu, ram } = machine([0x6c, 0xff, 0x02]);
  ram[0x2ff] = 0x34; ram[0x200] = 0x12;                    // the high byte from $0200, not $0300
  cpu.step();
  assert.equal(cpu.pc, 0x1234);
});

test("page crossing adds a cycle to indexed reads", () => {
  const { cpu } = machine([0xa2, 0x01, 0xbd, 0xff, 0x10, 0xbd, 0x00, 0x10]);  // LDX #1; LDA $10FF,X; LDA $1000,X
  assert.deepEqual([cpu.step(), cpu.step(), cpu.step()], [2, 5, 4]);
});

test("disassemble lists as the Monitor did", () => {
  const { ram } = machine([0xa9, 0x01, 0x8d, 0x30, 0xc0, 0xd0, 0xfb, 0xb1, 0x28]);
  const read = (a) => ram[a];
  const lines = [];
  for (let at = 0x300, k = 0; k < 4; k++) { const { text, size } = disassemble(read, at); lines.push(text); at += size; }
  assert.deepEqual(lines, [
    "0300-   A9 01       LDA   #$01",
    "0302-   8D 30 C0    STA   $C030",
    "0305-   D0 FB       BNE   $0302",
    "0307-   B1 28       LDA   ($28),Y",
  ]);
});

test("undocumented opcodes take their operands, as the NMOS part did (Choplifter's $14 is two bytes)", () => {
  // $14 $A9 is NOP zp,X: then INX. Taken as one byte, $A9 $E8 would be LDA #$E8.
  const { cpu, run } = machine([0x14, 0xa9, 0xe8]);
  run();
  assert.equal(cpu.x, 1);
  assert.equal(cpu.a, 0);
  for (const [op, size] of [[0x1a, 1], [0x80, 2], [0x04, 2], [0x0c, 3], [0x1c, 3], [0xa7, 2], [0xcf, 3]]) {
    const m = machine([op, 0x10, 0x20]);
    m.cpu.step();
    assert.equal(m.cpu.pc, 0x300 + size, op.toString(16));
  }
  const jam = machine([0x02]);
  jam.cpu.step(); jam.cpu.step();
  assert.equal(jam.cpu.pc, 0x300);                // JAM: the machine hangs there
});

test("undocumented opcodes' work: LAX, SAX, SLO, DCP, ISC, ALR, ANC, SBX", () => {
  const { cpu, ram, run } = machine([
    0xa7, 0x10,               // LAX $10      A = X = $84
    0xa9, 0xf0, 0xa2, 0x3c,   // LDA #$F0 ; LDX #$3C
    0x87, 0x11,               // SAX $11      $11 = $30
    0xa9, 0x02, 0x07, 0x12,   // LDA #2 ; SLO $12   $81 -> $02, carry; A = 2 | 2
  ]);
  ram[0x10] = 0x84; ram[0x12] = 0x81;
  run();
  assert.equal(ram[0x11], 0x30);
  assert.equal(ram[0x12], 0x02);
  assert.equal(cpu.a, 0x02);
  assert.equal(cpu.p & FLAGS.C, FLAGS.C);
  const m = machine([
    0xa9, 0x04, 0xc7, 0x13,   // LDA #4 ; DCP $13   5 -> 4, equal: Z and C
  ]);
  m.ram[0x13] = 5; m.run();
  assert.equal(m.ram[0x13], 4);
  assert.equal(m.cpu.p & (FLAGS.Z | FLAGS.C), FLAGS.Z | FLAGS.C);
  const n = machine([0x38, 0xa9, 0x05, 0xe7, 0x14]);   // SEC ; LDA #5 ; ISC $14   1 -> 2, A = 5 - 2
  n.ram[0x14] = 1; n.run();
  assert.equal(n.ram[0x14], 2);
  assert.equal(n.cpu.a, 3);
  const o = machine([0xa9, 0x07, 0x4b, 0x03]);          // LDA #7 ; ALR #3   (7 AND 3) >> 1, carry from the bit out
  o.run();
  assert.equal(o.cpu.a, 1);
  assert.equal(o.cpu.p & FLAGS.C, FLAGS.C);
  const q = machine([0xa9, 0xff, 0x0b, 0x80]);          // LDA #$FF ; ANC #$80   carry = N
  q.run();
  assert.equal(q.cpu.a, 0x80);
  assert.equal(q.cpu.p & FLAGS.C, FLAGS.C);
  const r = machine([0xa9, 0x0f, 0xa2, 0x06, 0xcb, 0x02]); // SBX #2: X = (A AND X) - 2
  r.run();
  assert.equal(r.cpu.x, 4);
});

test("undocumented opcodes stay ??? to the disassembler, as the Monitor's L had them", () => {
  assert.match(disassemble((a) => (a === 0x300 ? 0xa7 : 0x10), 0x300).text, /A7\s+\?\?\?$/);
});

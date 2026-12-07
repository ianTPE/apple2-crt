// Applesoft's floating point routines, against answers the IIe's ROM gave for
// the same calls (run in the 6502 core; the ROM itself isn't here).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCpu } from "../cpu6502.js";
import { floatingPoint, packFloat, ROM_NUMBERS } from "../floating-point.js";

function rig() {
  const m = new Uint8Array(65536), printed = [];
  const c = createCpu({ read: (a) => m[a], write: (a, v) => { m[a] = v; } });
  const routines = floatingPoint(c, m, undefined, undefined, (ch) => printed.push(ch & 0x7f));
  const call = (at, regs = {}) => {
    Object.assign(c, { a: 0, x: 0, y: 0, p: 0x20, s: 0xff, pc: at }, regs);
    return routines.get(at)();
  };
  const load = (v) => { packFloat(v).forEach((b, i) => { m[0x4000 + i] = b; }); call(0xeaf9, { a: 0x00, y: 0x40 }); }; // MOVFM
  const fac = () => { call(0xeb2b, { x: 0x10, y: 0x40 }); return [...m.subarray(0x4010, 0x4015)]; }; // MOVMF
  return { m, c, call, load, fac, printed };
}

test("the ROM's numbers are their five bytes, from their exact values", () => {
  assert.deepEqual(packFloat(1), [0x81, 0, 0, 0, 0]);
  assert.deepEqual(packFloat(-0.5), [0x80, 0x80, 0, 0, 0]);
  assert.deepEqual(packFloat(0.7071067811921239), [0x80, 0x35, 0x04, 0xf3, 0x34]);
  assert.equal(ROM_NUMBERS.size, 172);
  assert.equal(ROM_NUMBERS.get(0xe918), 3);      // LOG's polynomial: four terms
  assert.equal(ROM_NUMBERS.get(0xefaa), 0x68);   // RND's addend starts on the multiplier's last byte
  assert.equal(ROM_NUMBERS.get(0xefae), 0x20);   // and ends on RND's JSR
  assert.throws(() => packFloat(0.1));           // not five bytes exactly
});

test("divide, square root, sine, cosine and integers come out as the ROM's", () => {
  const t = rig();
  t.load(3); packFloat(1).forEach((b, i) => { t.m[0x4005 + i] = b; });
  t.call(0xea66, { a: 0x05, y: 0x40 });                                  // FDIV: 1 / 3
  assert.deepEqual(t.fac(), [0x7f, 0x2a, 0xaa, 0xaa, 0xab]);
  t.load(2); t.call(0xee8d);                                             // SQR(2)
  assert.deepEqual(t.fac(), [0x81, 0x35, 0x04, 0xf3, 0x34]);
  t.load(1); t.call(0xeff1);                                             // SIN(1)
  assert.deepEqual(t.fac(), [0x80, 0x57, 0x6a, 0xa4, 0x78]);
  t.load(0); t.call(0xefea);                                             // COS(0): .999999999, as on the IIe
  assert.deepEqual(t.fac(), [0x80, 0x7f, 0xff, 0xff, 0xff]);
  t.call(0xe2f2, { a: 0xfc, y: 0x18 });                                  // GIVAYF: -1000
  assert.deepEqual(t.fac(), [0x8a, 0xfa, 0, 0, 0]);
  t.load(2.5); t.call(0xebf2);                                           // QINT
  assert.deepEqual([...t.m.subarray(0x9e, 0xa2)], [0, 0, 0, 2]);
});

test("RND steps its seed as the ROM's does, and dividing by zero goes to the error handler", () => {
  const t = rig();
  t.m.set([0x80, 0x4f, 0xc7, 0x52, 0x58], 0xc9);
  t.load(1); t.call(0xefae);
  assert.deepEqual([...t.m.subarray(0xc9, 0xce)], [0x80, 0x03, 0x1f, 0x81, 0x94]);
  t.load(1); t.call(0xefae);
  assert.deepEqual([...t.m.subarray(0xc9, 0xce)], [0x7f, 0x39, 0x61, 0x67, 0x73]);
  t.load(0); packFloat(7).forEach((b, i) => { t.m[0x4005 + i] = b; });
  assert.equal(t.call(0xea66, { a: 0x05, y: 0x40, p: 0x22 }), "jump");
  assert.equal(t.c.pc, 0xd412);
  assert.equal(t.c.x, 0x85);                                             // DIVISION BY ZERO
});

test("PRNTFAC prints a number as PRINT does", () => {
  const t = rig();
  t.m[0x52] = 0x55; t.m[0x54] = 0;
  for (const [v, text] of [[1, "1"], [-1000, "-1000"], [0.25, ".25"], [1e10, "1E+10"]]) {
    t.printed.length = 0;
    t.load(v); t.call(0xed2e);
    assert.equal(String.fromCharCode(...t.printed), text);
  }
  t.load(3); packFloat(1).forEach((b, i) => { t.m[0x4005 + i] = b; });
  t.call(0xea66, { a: 0x05, y: 0x40 });
  t.printed.length = 0; t.call(0xed2e);
  assert.equal(String.fromCharCode(...t.printed), ".333333333");
});

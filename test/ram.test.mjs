import { test } from "node:test";
import assert from "node:assert/strict";
import { createBasic } from "../basic.js";

const settle = async (b) => { for (let i = 0; i < 100 && b.mode === "running"; i++) await new Promise((r) => setTimeout(r, 1)); };
async function session(lines = []) {
  const state = { text: "" }, b = createBasic({ log: (ch) => { state.text += ch; } });
  for (const line of lines) { b.submit(line); await settle(b); }
  return { b, state };
}
async function evaluate(b, state, expression) {
  state.text = "";
  b.submit(`PRINT ${expression}`);
  await settle(b);
  const values = [...state.text.matchAll(/\n(-?\d+(?:\.\d+)?)\n/g)];
  assert.ok(values.length, state.text);
  return Number(values.at(-1)[1]);
}
const peek = (b, state, at) => evaluate(b, state, `PEEK(${at})`);
const word = (b, state, at) => evaluate(b, state, `PEEK(${at})+256*PEEK(${at + 1})`);
async function hex(b, state, at, length) {
  const bytes = [];
  for (let i = 0; i < length; i++) bytes.push((await peek(b, state, at + i)).toString(16).padStart(2, "0"));
  return bytes.join("");
}

test("Applesoft integer scalars and arrays use the ROM's names, values and element sizes", async () => {
  const { b, state } = await session(["NEW", 'A%=258:B$="":D=1:DIM ARR%(2)']);
  const start = await word(b, state, 0x69);
  assert.equal(start, 0x804);
  assert.equal(await word(b, state, 0x6b), 0x819);
  assert.equal(await word(b, state, 0x6d), 0x826);
  assert.equal(await hex(b, state, start, 0x22), "c18001020000004280000096000044008100000000c1d20d00010003000000000000");
});

test("numeric and string multidimensional arrays have reversed dimensions and ROM element order", async () => {
  const numeric = await session(["NEW", "DIM AR(1,2):AR(1,0)=1:AR(0,1)=2"]);
  assert.equal(await hex(numeric.b, numeric.state, 0x804, 0x27), "415227000200030002000000000081000000008200000000000000000000000000000000000000");
  const strings = await session(["NEW", 'DIM A$(1,2):A$(1,0)="X":A$(0,1)="Y"']);
  assert.equal(await hex(strings.b, strings.state, 0x804, 0x1b), "41801b00020003000200000001ff9501fe95000000000000000000");
});

test("NEXT writes the value past the loop limit back to the variable area", async () => {
  const { b, state } = await session(["NEW", "10 FOR I=1 TO 2:NEXT I:END", "RUN"]);
  const start = await word(b, state, 0x69);
  assert.equal(await hex(b, state, start, 7), "49008240000000");
});

test("DEF FN records its body and parameter pointers in the variable area", async () => {
  const { b, state } = await session(["NEW", "10 DEF FN S(X)=X*X", "20 END", "RUN"]);
  const start = await word(b, state, 0x69);
  assert.equal(start, 0x819);
  assert.equal(await hex(b, state, start, 14), "d3000c0822085858000000000000");
  assert.equal(await word(b, state, 0x6d), 0x827);
});

test("a program string literal points into the program without allocating string space", async () => {
  const { b, state } = await session(["NEW", '10 A$="X"', "20 END", "RUN"]);
  const start = await word(b, state, 0x69);
  assert.equal(await hex(b, state, start, 7), "41800109080000");
  assert.equal(await word(b, state, 0x6f), 0x9600);
});

test("OUT OF MEMORY leaves scalar, DIM, edit and HGR memory untouched", async () => {
  for (const [lines, address, pointers] of [
    [["NEW", "HIMEM: 2304", "LOMEM: 2300", "POKE 2304,99", "A=1"], 2304, [2300, 2300]],
    [["NEW", "HIMEM: 2304", "LOMEM: 2288", "POKE 2304,99", "DIM A(8)"], 2304, [2288, 2288]],
    [["NEW", "HIMEM: 2060", "POKE 2060,99", '10 PRINT "1234567890"'], 2060, [0x804, 0x804]],
    [["NEW", "HGR", "HIMEM: 8192", "LOMEM: 8188", "POKE 8192,165", "A=1"], 8192, [8188, 8188]],
  ]) {
    const { b, state } = await session(lines);
    assert.match(state.text, /\?OUT OF MEMORY ERROR/);
    assert.equal(await peek(b, state, address), address === 8192 ? 165 : 99);
    assert.equal(await word(b, state, 0x6b), pointers[0]);
    assert.equal(await word(b, state, 0x6d), pointers[1]);
  }
});

test("failed string assignments keep the old scalar and array values and descriptors", async () => {
  const scalar = await session(["NEW", "HIMEM: 2304", "LOMEM: 2256", 'A$="OLD"', `A$="${"X".repeat(48)}"`]);
  assert.match(scalar.state.text, /\?OUT OF MEMORY ERROR/);
  assert.equal(await evaluate(scalar.b, scalar.state, "LEN(A$)"), 3);
  assert.equal(await hex(scalar.b, scalar.state, 0x8d0, 7), "418003fd080000");
  assert.equal(await word(scalar.b, scalar.state, 0x6f), 0x8fd);
  const array = await session(["NEW", "HIMEM: 2304", "LOMEM: 2256", 'DIM A$(1):A$(1)="OLD"', `A$(1)="${"X".repeat(48)}"`]);
  assert.match(array.state.text, /\?OUT OF MEMORY ERROR/);
  assert.equal(await evaluate(array.b, array.state, "LEN(A$(1))"), 3);
  assert.equal(await hex(array.b, array.state, 0x8d0, 13), "41800d0001000200000003fd08");
  assert.equal(await word(array.b, array.state, 0x6f), 0x8fd);
});

// signal.js: the graphics' dots as the screen shows them, green or in colour.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NTSC_COLORS, COLOR_GLASS, GREEN, GREEN_GLASS, AMBER, AMBER_GLASS, MONO, dotRow, lookupColors, decodeComposite } from "../signal.js";

const at = (rgb, x) => [rgb[x * 3], rgb[x * 3 + 1], rgb[x * 3 + 2]];
// A lo-res screen of one colour, and its first dot row as half dots.
const loresRow = (color) => {
  const row = new Uint8Array(560);
  dotRow({ mode: "lores", pixels: new Uint8Array(40 * 48).fill(color) }, 0, row);
  return row;
};

test("a lo-res colour is its 4-bit pattern along the row, a bit per half dot", () => {
  assert.deepEqual([...loresRow(6).slice(0, 8)], [0, 1, 1, 0, 0, 1, 1, 0]);
  assert.ok(loresRow(15).every((b) => b === 1));
  assert.ok(loresRow(0).every((b) => b === 0));
});

test("a hi-res dot is two half dots, half a dot further right when its byte's high bit is set", () => {
  const graphics = (high) => ({ mode: "hires", pixels: Uint8Array.from({ length: 280 * 192 }, (_, i) => (i === 0 ? 1 : 0)),
    high: new Uint8Array(40 * 192).fill(high) });
  const row = new Uint8Array(560);
  dotRow(graphics(0), 0, row);
  assert.deepEqual([...row.slice(0, 4)], [1, 1, 0, 0]);
  dotRow(graphics(1), 0, row);
  assert.deepEqual([...row.slice(0, 4)], [0, 1, 1, 0]);
});

test("the Monitor II shows lit half dots green on its glass; a colour TV, each lo-res colour as Munafo's RGB", () => {
  const rgb = new Uint8ClampedArray(560 * 3);
  lookupColors(loresRow(5), rgb, false);
  assert.deepEqual(at(rgb, 0), GREEN);
  assert.deepEqual(at(rgb, 1), GREEN_GLASS);
  for (let color = 0; color < 16; color++) {
    lookupColors(loresRow(color), rgb, true);
    assert.deepEqual(at(rgb, 100), color ? NTSC_COLORS[color] : COLOR_GLASS, `colour ${color}`);
  }
});

test("an amber monitor shows the same half dots, amber on its own glass", () => {
  const green = new Uint8ClampedArray(560 * 3), amber = new Uint8ClampedArray(560 * 3);
  for (let color = 0; color < 16; color++) {
    lookupColors(loresRow(color), green, false);
    lookupColors(loresRow(color), amber, false, MONO.amber);
    for (let x = 0; x < 560; x++) {
      const lit = at(green, x).join() === GREEN.join();
      assert.deepEqual(at(amber, x), lit ? AMBER : AMBER_GLASS, `colour ${color}, half dot ${x}`);
    }
  }
});

test("the decoded composite signal: a steady pattern comes out near its colour, and nothing lit is the glass", () => {
  const rgb = new Uint8ClampedArray(560 * 3);
  for (const color of [1, 2, 6, 9, 12, 15]) {
    decodeComposite(loresRow(color), rgb);
    const got = at(rgb, 280), want = NTSC_COLORS[color];
    assert.ok(got.every((v, c) => Math.abs(v - want[c]) <= 40), `colour ${color}: ${got} for ${want}`);
  }
  decodeComposite(loresRow(0), rgb);
  assert.deepEqual(at(rgb, 280), COLOR_GLASS);
});

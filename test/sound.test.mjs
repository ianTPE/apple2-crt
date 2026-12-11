// The speaker's clicks into Web Audio buffers, with a stand-in AudioContext.
import { test } from "node:test";
import assert from "node:assert/strict";

const RATE = 1000;                         // a sample a millisecond, to read the waves easily
const sources = [];
class FakeContext {
  state = "running"; currentTime = 0; sampleRate = RATE; destination = {};
  constructor() { FakeContext.made = this; }
  resume() { return Promise.resolve(); }
  createBuffer(channels, length) { const data = new Float32Array(length); return { length, getChannelData: () => data }; }
  createBufferSource() {
    const node = { connect() {}, start(at) { node.at = at; }, stop(at) { node.stoppedAt = at; } };
    sources.push(node);
    return node;
  }
}
globalThis.window = { AudioContext: FakeContext };
const { speakerClicks, silenceSpeaker } = await import("../sound.js");

// The cone's level at machine time t (ms), from the buffers as they'd play:
// each from its start until the next one's, or its stop.
function levelAt(t, base) {
  let v = 0;
  for (const s of sources) {
    const from = (s.at - base) * 1000, until = s.stoppedAt === undefined ? Infinity : (s.stoppedAt - base) * 1000;
    const i = Math.floor(t - from);
    if (t >= from && t < until && i < s.buffer.length) v += s.buffer.getChannelData(0)[i];
  }
  return v;
}

test("clicks handed over in two batches make one square wave: no seam, the cone where it was", () => {
  silenceSpeaker(); sources.length = 0;
  // A 100 Hz tone, a click every 5 ms, handed over as the BASIC does: 0-45, then 50-95.
  const all = Array.from({ length: 20 }, (_, k) => 100 + 5 * k);
  speakerClicks(all.slice(0, 10));
  const base = sources[0].at - 0.1;         // machine time 100 ms plays at the first buffer's start
  speakerClicks(all.slice(10));
  assert.equal(sources.length, 2);
  assert.ok(Math.abs(sources[0].stoppedAt - sources[1].at) < 1e-9);   // the first's tail cut where the second starts
  for (let t = 100.5; t < 195; t += 1) {
    const clicks = all.filter((c) => c <= t).length;
    assert.ok(Math.abs(Math.abs(levelAt(t, base)) - 0.06) < 1e-6, `level at ${t}`);  // never doubled, never dropped
    assert.equal(Math.sign(levelAt(t, base)), clicks % 2 ? 1 : -1, `polarity at ${t}`);
  }
  // 50 ms after the last click the cone lets go, over 10 ms.
  assert.ok(Math.abs(Math.abs(levelAt(240, base)) - 0.06) < 1e-6);
  assert.equal(levelAt(256, base), 0);
});

test("the clicks start over from now on a resync, or when they'd play far ahead; a resync isn't lost while sound waits", () => {
  silenceSpeaker(); sources.length = 0;
  speakerClicks([1000]);
  const ctx = FakeContext.made;
  // Fast disk ran the machine 5 s ahead: with resync the next click plays 50 ms from now.
  speakerClicks([6000], true);
  assert.ok(Math.abs(sources.at(-1).at - (ctx.currentTime + 0.05)) < 1e-9);
  // Without one, a click over 250 ms ahead starts over too.
  speakerClicks([7000]);
  speakerClicks([9000]);
  assert.ok(Math.abs(sources.at(-1).at - (ctx.currentTime + 0.05)) < 1e-9);
  // A resync while sound may not play yet still counts once it may.
  ctx.state = "suspended";
  speakerClicks([20000], true);
  ctx.state = "running";
  speakerClicks([20010]);
  assert.ok(Math.abs(sources.at(-1).at - (ctx.currentTime + 0.05)) < 1e-9);
});

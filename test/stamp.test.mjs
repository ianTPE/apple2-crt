import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { moduleVersion } from "../scripts/stamp.mjs";

test("index.html loads this version of basic.js and disk.js (npm run stamp)", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const v = moduleVersion();
  assert.ok(html.includes(`"./basic.js": "./basic.js?v=${v}"`), "basic.js changed: run npm run stamp");
  assert.ok(html.includes(`"./disk.js": "./disk.js?v=${v}"`), "disk.js changed: run npm run stamp");
  assert.ok(html.includes(`"./cpu6502.js": "./cpu6502.js?v=${v}"`), "cpu6502.js changed: run npm run stamp");
  assert.ok(html.includes(`"./dsk.js": "./dsk.js?v=${v}"`), "dsk.js changed: run npm run stamp");
  assert.ok(html.includes(`"./woz.js": "./woz.js?v=${v}"`), "woz.js changed: run npm run stamp");
  assert.ok(html.includes(`"./diskii.js": "./diskii.js?v=${v}"`), "diskii.js changed: run npm run stamp");
});

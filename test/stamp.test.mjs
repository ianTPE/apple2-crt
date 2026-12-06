import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { moduleVersion, MODULES } from "../scripts/stamp.mjs";

test("index.html loads this version of each of its modules (npm run stamp)", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const v = moduleVersion();
  for (const name of MODULES) {
    assert.ok(html.includes(`"./${name}.js": "./${name}.js?v=${v}"`), `${name}.js changed or isn't in the import map: run npm run stamp`);
  }
});

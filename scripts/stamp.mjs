// Stamp index.html's import map with a hash of the page's own modules, so a
// browser holding an old copy of any of them fetches the new one with the new page.
// Run after changing them: npm run stamp   (npm test checks it was done)
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const root = new URL("../", import.meta.url);
export const MODULES = ["basic", "disk", "dsk", "cpu6502", "woz", "diskii", "saves", "status", "sound", "joystick", "monitor-ii", "signal", "graphics", "crt", "modem", "floating-point"];
export function moduleVersion() {
  const hash = createHash("sha256");
  for (const name of MODULES) hash.update(readFileSync(new URL(`${name}.js`, root)));
  return hash.digest("hex").slice(0, 10);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const page = new URL("index.html", root);
  const html = readFileSync(page, "utf8");
  const names = MODULES.join("|").replaceAll("-", "\\-");
  const stamped = html.replace(new RegExp(`(\\./(?:${names})\\.js\\?v=)[0-9a-f]+`, "g"), `$1${moduleVersion()}`);
  if (stamped === html) console.log(`index.html already at ${moduleVersion()}`);
  else { writeFileSync(page, stamped); console.log(`index.html stamped ${moduleVersion()}`); }
}

// Stamp index.html's import map with a hash of the modules (basic.js, disk.js, dsk.js, cpu6502.js, woz.js, diskii.js), so a
// browser holding an old copy of either fetches the new one with the new page.
// Run after changing them: npm run stamp   (npm test checks it was done)
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const root = new URL("../", import.meta.url);
export function moduleVersion() {
  const hash = createHash("sha256");
  for (const file of ["basic.js", "disk.js", "dsk.js", "cpu6502.js", "woz.js", "diskii.js"]) hash.update(readFileSync(new URL(file, root)));
  return hash.digest("hex").slice(0, 10);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const page = new URL("index.html", root);
  const html = readFileSync(page, "utf8");
  const stamped = html.replace(/(\.\/(?:basic|disk|dsk|cpu6502|woz|diskii)\.js\?v=)[0-9a-f]+/g, `$1${moduleVersion()}`);
  if (stamped === html) console.log(`index.html already at ${moduleVersion()}`);
  else { writeFileSync(page, stamped); console.log(`index.html stamped ${moduleVersion()}`); }
}

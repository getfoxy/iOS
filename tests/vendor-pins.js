'use strict';
/* vendor-pins.js — the from-source checks of the vendored libraries clone each one by its tag, and a tag can be moved: every
 * clone is held to the commit its tag named when the pin was written (red team FSV-L5). Read as text, no network.
 *
 *     node tests/vendor-pins.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let failed = 0;
const ok = (good, what) => { console.log((good ? 'ok   ' : 'FAIL ') + what); if (!good) failed += 1; };

for (const file of ['tools/vendor/verify-cashu-ts.sh', 'tools/vendor/verify-bip39.sh']) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const recipes = src.split('\n').filter((l) => /^\s*@(noble|scure)\/[a-z0-9]+\)\s+repo="https:\/\/github\.com\/paulmillr\//.test(l));
  ok(recipes.length >= 2, file + ': its recipes for the noble and scure libraries are read (' + recipes.length + ')');
  ok(recipes.every((l) => /commit="[0-9a-f]{40}"/.test(l)), file + ': every one names the commit its tag must be');
  const clone = src.indexOf('git clone -q --depth 1 --branch "$tag"');
  const held = src.indexOf('rev-parse HEAD)" != "$commit"');
  const built = src.indexOf('npm ci --ignore-scripts', clone);
  ok(clone > 0 && held > clone && built > held, file + ': and the clone is held to it before anything of it is built');
}
console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
process.exit(failed ? 1 : 0);

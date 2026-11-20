'use strict';
/* gen-money-ties.js — the page's counters for seedAdopt merged by slot where two
 * ids tie, worked out by Android's rule (RestoreWindow.kt countersBySlot) written
 * again here, for the Swift (RestoreWindow.countersBySlot) to match.
 *
 *     node tools/gen-money-ties.js     write tests/fixtures/money-ties.json
 *
 * tests/fixtures/money-vectors.json (iOS's own answers, which Android replays)
 * leaves ties out: iOS kept whichever id its dictionary met first, so its answer
 * changed from one process to the next (review 2026-11-20: the slot dropped at
 * the 256 cap in 9 of 20 runs). These are the ties: two or four ids of one 00
 * slot with one value, upper and lower case, with and without the cap, and the
 * cap cut through ids of one value. The rule: per slot the highest value, on a
 * tie the smaller lowercase id; then the `most` highest values, on a tie the
 * smaller id. The first three cases are the review's (p1-money/gen-tie.js), and
 * Android's own RestoreWindow answers them as this file does (out-tie.txt).
 * FoxyTests/MoneyVectorsTests.swift replays every case. Fixed stream: rerunning
 * writes the same file. */
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'tests', 'fixtures', 'money-ties.json');
const M = 0x7fffffffn;

function slot(id) {
  const low = id.toLowerCase();
  if (/^00[0-9a-f]{14}$/.test(low)) return '00:' + (BigInt('0x' + low) % M).toString();
  if (/^01[0-9a-f]{64}$/.test(low)) return low;
  return null;
}

function countersBySlot(given, most) {
  const best = new Map();
  for (const [id, n] of given) {
    const s = slot(id);
    if (s === null) continue;
    const low = id.toLowerCase();
    const had = best.get(s);
    if (had && (had[1] > n || (had[1] === n && had[0] <= low))) continue;
    best.set(s, [low, n]);
  }
  const top = [...best.values()].sort((x, y) => (x[1] !== y[1] ? y[1] - x[1] : (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)));
  return top.slice(0, Math.max(0, most)).sort((x, y) => (x[0] < y[0] ? -1 : 1));
}

const hex14 = (n) => '00' + n.toString(16).padStart(14, '0');
// aliases of one slot: the same index mod 2^31 - 1
function aliases(x, k) {
  const out = [hex14(x)];
  let step = 1n;
  while (out.length < k) {
    const v = x + step * 7919n * M;
    if (v < 0xff000000000000n) out.push(hex14(v));
    step += 1n;
  }
  return out;
}

let seed = 7n;
function rand48() {
  seed = (seed * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n);
  return seed & ((1n << 48n) - 1n);
}
const others = (n, prefix = '0001') => Array.from({ length: n }, () => prefix + rand48().toString(16).padStart(12, '0'));

const cases = [];
const add = (name, given, most) => cases.push({ name, given, most, kept: countersBySlot(given, most) });

// the review's three
const a = hex14(0x1234n);
const N = (0xff000000000000n - 0x1234n) / M;
const z = hex14(0x1234n + N * M);
const review = others(256);
add('tie, no cap', [[a, 500], [z, 500]], 256);
add('tie, no cap, z first', [[z, 500], [a, 500]], 256);
add('tie at the 256 cap', [[a, 500], [z, 500], ...review.map((id) => [id, 500])], 256);

// four aliases of one slot, one value, in every order the list can be given in, some upper case
const four = aliases(0x9a1f29n, 4);
for (let r = 0; r < 4; r++) {
  const order = four.slice(r).concat(four.slice(0, r)).map((id, i) => [i % 2 ? id.toUpperCase() : id, 777]);
  add('four aliases, one value, rotation ' + r, order, 256);
  add('four aliases, one value, at a cap of 1 with another slot of the same value, rotation ' + r,
    order.concat([[others(1, '0002')[0], 777]]), 1);
}
// a tie with a higher value beside it: the higher wins whatever the ids
add('alias of a higher value wins over a smaller id', [[four[0], 5], [four[3], 6]], 256);
// the cap cut through one value: the smaller ids are kept
for (const most of [0, 1, 3, 255, 256]) {
  const many = others(300, '0003').map((id) => [id, 42]);
  add('300 slots of one value, most ' + most, many, most);
}
// ties inside slots at the cap
for (let k = 0; k < 6; k++) {
  const g = [];
  for (let s = 0; s < 130; s++) {
    const al = aliases(BigInt(0x10000 + s * 31 + k), 2);
    g.push([al[0], 1000 + (s % 3)], [al[1], 1000 + (s % 3)]);
  }
  add('130 slots of two tied aliases, cap 128, set ' + k, g, 128);
}

fs.writeFileSync(OUT, JSON.stringify({
  about: 'RestoreWindow.countersBySlot where ids tie, by Android\'s rule (tools/gen-money-ties.js). Pairs are [id, value]; kept is sorted by id.',
  cases,
}) + '\n');
console.log('wrote', cases.length, 'cases to', path.relative(process.cwd(), OUT));

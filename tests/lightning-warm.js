'use strict';
/* lightning-warm.js: the screens a Lightning payment or receive waits on keep the spare and the twin ready, warm only (Build 31).
 *
 *     node tests/lightning-warm.js
 *
 * An invoice shown and asked about (`confirm`) and paying one (`sendHow`, `sendConfirm`) open the road as a card's screen does
 * (`warmRoad`'s hold): the spare and the twin ready, the keeper armed. Nothing there is raced: a melt is never sent twice and a quote's
 * polls go on one circuit (tests/swap-race-calls.js F). Kept apart from that suite so it runs on the app's change alone.
 */
const { funded, newCard, binaryLoad, settle, OTHER_WORDS } = require('./flashcard-kit');
const { booksWrong } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (!good) failed += 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, ms) => { const end = Date.now() + (ms || 3000); while (Date.now() < end) { if (await cond()) return true; await wait(10); } return false; };
const booksGood = (name, ...pages) => {
  const wrong = [];
  pages.forEach((c) => booksWrong(c).forEach((l) => wrong.push(l)));
  ok(wrong.length === 0, name + ': the books are off by 0', wrong.join(' | '));
};
const quiet = console.log;
const hush = () => { if (!process.env.FOXY_RACE_TRACE) console.log = (...a) => { const s = a.join(' '); if (/^(ok|FAIL|note) /.test(s)) quiet(...a); }; };
const loud = () => { console.log = quiet; };

/* Every request a page sends, with its circuit and body (`fate`, which answers nothing itself). */
function watch(c) {
  const log = [];
  c.fate = (m) => { log.push({ path: new URL(m.url).pathname, method: m.method || 'GET', circuit: m.circuit || '', body: m.body || '' }); return null; };
  return log;
}
// a page that keeps the road open, at a screen where a tap or a payment may come: the spare and the twin ready
async function ready(c) {
  c.W._spareAfterMs = 0;
  await c.W.warm(undefined, { hold: true });
  await until(() => !!c.W._spare() && !!c.W._twin());
  return { spare: c.W._spare(), twin: c.W._twin() };
}
// the requests to `path` since `from`, grouped by body: each group's circuits
function copies(log, from, path) {
  const by = new Map();
  log.slice(from).filter((r) => r.path === path && r.method === 'POST').forEach((r) => { if (!by.has(r.body)) by.set(r.body, []); by.get(r.body).push(r.circuit); });
  return [...by.values()];
}
const racedOn = (groups, road) => groups.length >= 1 && groups.every((g) => g.length === 2 && new Set(g).size === 2) && groups.some((g) => g.indexOf(road.twin) >= 0);

(async () => {
  /* ---- G: the screens a Lightning payment or receive waits on keep the road open (warm only) ----------------------------------- */
  {
    // (the app class's screen change, read from its part: its component cannot run here without React)
    const fs = require('fs');
    const src = fs.readFileSync(require('path').join(__dirname, '..', 'build', 'app', '19-update-keypad-balance.js'), 'utf8');
    const ln = /const lnWait = ([^;]+);/.exec(src);
    const names = ln ? (ln[1].match(/'([a-zA-Z]+)'/g) || []).map((x) => x.replace(/'/g, '')) : [];
    const warms = /\|\| lnWait\) this\.warmRoad\(\{ hold: true \}\)/.test(src);
    ok(warms && ['confirm', 'sendHow', 'sendConfirm'].every((n) => names.indexOf(n) >= 0),
       'G an invoice shown (confirm) and paying one (sendHow, sendConfirm) open the spare and the twin and keep them (warmRoad hold)', JSON.stringify({ warms, names }));
    // and what that does in the wallet: the twin ready beside the spare, the keeper armed
    hush();
    const R = await funded({ spare: true }, 1000);
    R.W._spareAfterMs = 0;
    await R.W.warm(undefined, { hold: true });
    const both = await until(() => !!R.W._spare() && !!R.W._twin());
    loud();
    ok(both && R.W._keepArmed(), 'G the road held open: spare and twin ready, the keeper armed');
  }

  console.log(failed ? failed + ' failed' : 'all pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { loud(); console.error(e); process.exit(1); });

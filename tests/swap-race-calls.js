'use strict';
/* swap-race-calls.js: which of a phone's requests to its mint are raced on the spare and the twin, and which never are (Build 31).
 *
 *     FOXY_CARD_VERSION=3.2 node tests/swap-race-calls.js
 *
 * The race is under the library (03-seed-counters-logs.js `racedAsk`, in `onLabel`'s request): a swap, a spent check (NUT-07) or a
 * restore (NUT-09) at the connected mint, on a view a person waits on (`viewNow`, `raceView`) or with a card held, where the twin is ready.
 * Each copy is the very same body; the first answer is the one the library, the swap's record and the books see.
 *   A  a token pasted (receive, `now`): its claim swap on two circuits, the same body, taken once
 *   B  a send's swap (the pieces a token is made of): on two circuits, the same body, sent once
 *   C  a card loaded from the owner's phone (Send to card / top-up): its swap raced, the card holds what was loaded
 *   D  PICKUP MONEY: a card's waiting change asked of the mint (NUT-09 restore) on two circuits, held for the card once
 *   E  a till's spent check with a card held: on two circuits; the same check with no card held and nobody waiting (background): one
 *   F  a Lightning payment: its melt sent once, never raced, with the twin ready; and an invoice's quote polls never raced
 * Build 31, second extension (each also with both copies failed and one made: the spare refused 403 by a firewall, the twin's made and
 * its answer lost; found, nothing lost):
 *   H  Bluetooth pay-by-tap: the screen keeps the road open, and the payer's locked swap is raced
 *   I  an Ecash ID contact's payment: its locked send (the same call 08e-cashu-id.js makes) raced
 *   J  a Cashu payment request (creqA) paid: its swap raced
 *   K  a Lightning receive's last step, the NUT-04 mint after the invoice is paid: raced; its polls never
 *   L  a crossing's landing: its claim raced at the mint it lands at, on a twin opened there as the crossing began
 *   V  every pair of two copies' failures: the race ends with the most open fate (review of 163873e5)
 *   M  the made copy answered by a proxy's 502 and the other refused as signed, spent or issued, at every raced site, both orders
 *   N  a claim the mint did, ended on a refusal of its own copy: the sweep restores every range it ever reserved before letting go
 *   O  counters behind the mint and a claim made but answered with its own refusal: the other claim's range never credited, its own once
 *   W  a request delivered twice outside the race (outside review of Build 32): locked, plain and split sends, a token's claim
 *      (`FOXY_RACE_ONLY=W` runs W alone; `FOXY_W_CASES=EW,M0` some of its cases)
 *   T  timings: one Bluetooth pay's swap and one Lightning receive's claim, race off and on, a quarter of circuits slow (the
 *      circuit's delay alone: the stand-in's own signing is not network)
 * Each with the books off by 0.
 */
/* (every case's pages stay in this one process to the end, where the kit checks that no page asked its mint while a card was held, and
 * T alone makes 240: at the mint-race tip node's default 4 GB heap held 4,220 MB at the last check, and the merged Build 31, a little
 * more per page, ran out in T. The same in both trees, the kit's pages and not one page growing: as tests/store-prefix.js does, it runs
 * again in a child given more.) */
if (require('v8').getHeapStatistics().heap_size_limit < 6000 * 1024 * 1024) {
  const r = require('child_process').spawnSync(process.execPath, ['--max-old-space-size=8192', __filename, ...process.argv.slice(2)], { stdio: 'inherit', env: process.env });
  process.exit(r.status === null ? 1 : r.status);
}
const { funded, newCard, binaryLoad, settle, OTHER_WORDS, MINT } = require('./flashcard-kit');
const { booksWrong, noBooks } = require('./harness');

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
const openSwapsOf = (c) => JSON.parse(c.window.localStorage.getItem('foxy.cashu.swaps') || '[]').length;
const racedOn = (groups, road) => groups.length >= 1 && groups.every((g) => g.length === 2 && new Set(g).size === 2) && groups.some((g) => g.indexOf(road.twin) >= 0);

/* ---- W: a request delivered twice, outside the race (outside review of Build 32: H3, H4, M11, L3, and the M0 hole) -------------
 * One request the mint made and answered with a refusal a second copy of it would get (Nutshell 0.22.1, CDK 0.18.4: "spent" 11001
 * once the first is finished, "pending" 11004 while it is in flight, "already signed" 11003 in a narrow window): a proxy that sends
 * a POST again, or a swap no race covers (a split, a merge, a background receive). Each case on one page at the kit's stand-in mint,
 * its first `/v1/swap` scripted, then three settles (with the 3 s a held record waits between asks). Each with its end balance, no
 * spent piece left in the pile, no record left open, and the books off by 0.
 *   EW  a locked send made, "already signed", the states after it say UNSPENT once (a replica behind), its retry refused 403: the
 *       earlier attempt looked for before it is let go, the payment found (H3; 9000 with a spent 512 in the pile, the 333 gone)
 *   EN  the same not made (an honest refusal): let go at once, nothing held, nothing shown as "may have gone through"
 *   E0  the control: made, the retry told "spent": found
 *   S3, S4  a Lightning payment's split made, answered 11003 / 11004: restored from its counters, nothing paid twice (H4; 7530, 768
 *       stranded); SN3, SN4 not made: set out again and paid once
 *   R3, R4  a pasted token's claim made, answered 11003 / 11004: received, the token's own pieces asked (H4; R = 0, "already spent");
 *       RN3, RN4 not made: set out again and received (RN4 is never held for good)
 *   D   a plain send made, "pending", NUT-07 down while it runs: held, its outputs restored (H4; "spent", a spent 512 in the pile)
 *   D0  the control, NUT-07 up
 *   M   a locked send of 8500 made, "spent", its lookup empty, the states once [UNSPENT, RESERVED]: held, found (M11; 296, 8704 lost)
 *   M0  the same, the states once all UNSPENT (a replica behind): held, found at the next settle (296, the 8500 paid twice and lost)
 *   M0N "spent" to a locked send never made, the states all UNSPENT both times: held once, given back at the next settle, 9000
 *   LP  a locked send with no answer, its change restore one output short once: the record kept, found whole (L3; 8659, 8 lost)
 *   LU  the lookup's B_ in upper case once; LUL every locked lookup's B_ in upper case: found (L3; LUL held for good, 8488)
 *   NL  a locked send made and never answered, its first settle's lookup empty and its states all UNSPENT (a replica behind): kept
 *       with its pieces held, and rebuilt at the next settle (dropped at the first, the 333 gone)
 *   NN  a locked send never made and never answered, the same two answers at both settles: kept at the first, given back at the
 *       second, 9000
 *   MG3, MG4  a pile merge made, answered 11003 / 11004: its outputs restored, the pile what the mint honours (H4); MGN4 not made:
 *       set out again, merged once
 * (review of b32/ext2-lost)
 *   NNC NN with its mark a day in the future after the first settle (a clock that ran fast, put right): given back, 9000 (F1; held)
 *   NNF NN with the mark's write refused by the store: the mark kept in memory, given back at the second settle (F3)
 *   RC3, RC4  a take-back (reclaim) made, answered 11003 / 11004: 9000 back (F2; "spent", 8500, 500 stranded); RCN3 not made
 *   IM3, IM4  an import made, answered 11003 / 11004: the receiving phone holds 500 (F2); IMN3 not made */
async function sectionW(G_PUB) {
  const SAID = {
    signed: '400\n{"detail":"outputs already signed","code":11003}',
    pending: '400\n{"detail":"outputs are pending","code":11004}',
    spent: '400\n{"detail":"Token already spent.","code":11001}',
    waf: '403\n<html>Forbidden</html>',
    gone: '503\n<html>Service Unavailable</html>',
  };
  const statesReply = (m, f) => { const ys = (JSON.parse(m.body || '{}').Ys) || []; return '200\n' + JSON.stringify({ states: ys.map((Y, i) => ({ Y, state: f(i), witness: null })) }); };
  const settleAll = async (c, st) => {
    for (const pause of [0, 3200, 3200]) {
      await wait(pause);
      for (let k = 0; k < 2; k++) { await c.W.recoverSwaps().then(null, () => null); await wait(200); await settle(); }
      // (what is open after the first settle: a record kept there, not let go on one round of answers)
      if (st && st.openFirst === undefined) {
        st.openFirst = openSwapsOf(c);
        // (NNC: a clock a day fast at the first settle, put right since: the mark is a day in the future)
        if (st.clock) {
          const l = JSON.parse(c.window.localStorage.getItem('foxy.cashu.swaps') || '[]');
          l.forEach((x) => { if (x.unspentAt) { x.unspentAt = Date.now() + 86400000; st.clocked = 1; } });
          c.window.localStorage.setItem('foxy.cashu.swaps', JSON.stringify(l));
        }
      }
    }
  };
  const lockedBs = (c) => {
    const out = new Set();
    JSON.parse(c.window.localStorage.getItem('foxy.cashu.swaps') || '[]').forEach((r) => {
      [r.locked || []].concat((r.earlier || []).map((g) => g.locked || [])).forEach((rows) => rows.forEach((x) => x && x.B_ && out.add(String(x.B_).toLowerCase())));
    });
    return out;
  };
  const CASES = {
    EW: { who: 'locked', first: 'signed', made: true, cs: 'lie-once', second: 'waf' },
    EN: { who: 'locked', first: 'signed', made: false, second: 'waf' },
    E0: { who: 'locked', first: 'signed', made: true, cs: 'lie-once' },
    S3: { who: 'split', first: 'signed', made: true },
    S4: { who: 'split', first: 'pending', made: true },
    SN3: { who: 'split', first: 'signed', made: false },
    SN4: { who: 'split', first: 'pending', made: false },
    R3: { who: 'receive', first: 'signed', made: true },
    R4: { who: 'receive', first: 'pending', made: true },
    RN3: { who: 'receive', first: 'signed', made: false },
    RN4: { who: 'receive', first: 'pending', made: false },
    D: { who: 'plain', first: 'pending', made: true, cs: '503-send' },
    D0: { who: 'plain', first: 'pending', made: true },
    M: { who: 'locked', amt: 8500, first: 'spent', made: true, cs: 'mixed-once', rs: 'empty-send' },
    M0: { who: 'locked', amt: 8500, first: 'spent', made: true, cs: 'lie-once', rs: 'empty-send' },
    M0N: { who: 'locked', first: 'spent', made: false },
    LP: { who: 'locked', first: 'gone', made: true, rs: 'short-change' },
    LU: { who: 'locked', first: 'gone', made: true, rs: 'upper-once' },
    LUL: { who: 'locked', first: 'gone', made: true, rs: 'upper-locked' },
    NL: { who: 'locked', first: 'silent', made: true, cs: 'lie-once', rs: 'empty-lag' },
    NN: { who: 'locked', first: 'silent', made: false },
    MG3: { who: 'merge', first: 'signed', made: true },
    MG4: { who: 'merge', first: 'pending', made: true },
    MGN4: { who: 'merge', first: 'pending', made: false },
    NNC: { who: 'locked', first: 'silent', made: false, clock: true },
    NNF: { who: 'locked', first: 'silent', made: false, refuseMark: true },
    RC3: { who: 'reclaim', first: 'signed', made: true },
    RC4: { who: 'reclaim', first: 'pending', made: true },
    RCN3: { who: 'reclaim', first: 'signed', made: false },
    IM3: { who: 'import', first: 'signed', made: true },
    IM4: { who: 'import', first: 'pending', made: true },
    IMN3: { who: 'import', first: 'signed', made: false },
  };
  const only = process.env.FOXY_W_CASES ? process.env.FOXY_W_CASES.split(',') : Object.keys(CASES);
  for (const name of only) {
    const C = CASES[name];
    hush();
    const st = { swaps: 0, phase: 'send', checks: 0, restores: 0, clock: !!C.clock };
    const H = C.who === 'merge' ? await funded({}, 0) : await funded({}, 9000);
    // (a merge needs a pile of 300 pieces or more: claims of 65535, each 16 pieces)
    if (C.who === 'merge') {
      for (let i = 0; i < 40 && (JSON.parse(H.window.localStorage.getItem('foxy.cashu.proofs.' + MINT) || '[]')).length < 305; i++) {
        await H.W.claim((await H.W.invoice(65535, '')).hash);
      }
      H.W._mergeRest();
    }
    const mint = H.mint;
    const R = (C.who === 'receive' || C.who === 'import') ? await funded({ sharedMint: mint, words: OTHER_WORDS }, 0) : null;
    const page = R || H;
    page.W._checkAgainMs = 250;
    let token = null, inv = null;
    if (C.who === 'receive' || C.who === 'reclaim' || C.who === 'import') token = (await H.W.sendToken(500)).token;
    // (NNF: the store refuses every write of the swaps that carries a mark)
    if (C.refuseMark) {
      const proto = page.window.Storage.prototype, set = proto.setItem;
      proto.setItem = function (k, v) {
        if (String(k) === 'foxy.cashu.swaps' && /unspentAt/.test(String(v))) { st.refused = (st.refused || 0) + 1; throw new page.window.DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        return set.call(this, k, v);
      };
    }
    if (C.who === 'split') {
      const payee = await funded({ sharedMint: mint, words: OTHER_WORDS }, 0);
      inv = await payee.W.invoice(700, '');
      H.W._meltExactOff = true;
    }
    page.hold = (m, at, reply) => {
      if (String(m.method).toUpperCase() !== 'POST') return false;
      const p = new URL(m.url).pathname;
      if (/\/v1\/checkstate$/.test(p) && st.swaps >= 1) {
        st.checks += 1;
        if (C.cs === '503-send' && st.phase === 'send') { setTimeout(() => reply(SAID.gone), 5); return true; }
        if (C.cs === 'lie-once' && !st.lied) { st.lied = 1; setTimeout(() => reply(statesReply(m, () => 'UNSPENT')), 5); return true; }
        if (C.cs === 'mixed-once' && !st.lied) { st.lied = 1; setTimeout(() => reply(statesReply(m, (i) => (i === 0 ? 'UNSPENT' : 'RESERVED'))), 5); return true; }
        return false;
      }
      if (/\/v1\/restore$/.test(p) && st.swaps >= 1) {
        st.restores += 1;
        if (C.rs === 'empty-send' && st.phase === 'send') { setTimeout(() => reply('200\n{"outputs":[],"signatures":[]}'), 5); return true; }
        // (a replica behind: every lookup while the send runs, and the first of the settles, empty)
        if (C.rs === 'empty-lag' && (st.phase === 'send' || !st.lagged)) {
          if (st.phase !== 'send') st.lagged = 1;
          setTimeout(() => reply('200\n{"outputs":[],"signatures":[]}'), 5);
          return true;
        }
        const upperOnce = C.rs === 'upper-once' && st.phase === 'send' && st.restores === 1;
        const shortOnce = C.rs === 'short-change' && st.phase === 'send' && st.restores >= 2;
        if (upperOnce || shortOnce || C.rs === 'upper-locked') {
          const ours = lockedBs(page);
          Promise.resolve(at.handle(m)).then((txt) => {
            const nl = txt.indexOf('\n');
            const body = JSON.parse(txt.slice(nl + 1));
            if (upperOnce) body.outputs = body.outputs.map((o) => Object.assign({}, o, { B_: String(o.B_).toUpperCase() }));
            if (C.rs === 'upper-locked') body.outputs = body.outputs.map((o) => (ours.has(String(o.B_).toLowerCase()) ? Object.assign({}, o, { B_: String(o.B_).toUpperCase() }) : o));
            if (shortOnce && !st.cut && body.outputs.length > 1) { body.outputs = body.outputs.slice(0, -1); body.signatures = body.signatures.slice(0, -1); st.cut = 1; }
            reply(txt.slice(0, nl) + '\n' + JSON.stringify(body));
          });
          return true;
        }
        return false;
      }
      if (!/\/v1\/swap$/.test(p)) return false;
      st.swaps += 1;
      if (st.swaps === 1) {
        if (C.made) at.handle(m);
        setTimeout(() => (C.first === 'silent' ? reply(null, 'mintRequest did not answer.') : reply(SAID[C.first])), 40);
        return true;
      }
      if (st.swaps === 2 && C.second) { setTimeout(() => reply(SAID[C.second]), 20); return true; }
      return false;
    };
    let r;
    if (C.who === 'receive') r = await R.W.receiveToken(token, { now: true }).then((x) => ({ ok: true, sats: x.sats }), (e) => ({ err: String(e.message).slice(0, 70), unasked: !!e.foxyLockedUnasked }));
    else if (C.who === 'reclaim') r = await H.W.reclaimToken(token).then(() => ({ ok: true }), (e) => ({ err: String(e.message).slice(0, 70) }));
    else if (C.who === 'import') r = await Promise.resolve().then(() => R.W.importProofs(token)).then(() => ({ ok: true }), (e) => ({ err: String(e.message).slice(0, 70) }));
    else if (C.who === 'merge') r = await H.W.mergePile().then((x) => ({ ok: true, x: JSON.stringify(x).slice(0, 60) }), (e) => ({ err: String(e.message).slice(0, 70) }));
    else if (C.who === 'split') r = await H.W.pay(inv.bolt11).then(() => ({ ok: true }), (e) => ({ err: String(e.message).slice(0, 70) }));
    else r = await H.W.sendToken(C.amt || 333, C.who === 'locked' ? { lockTo: G_PUB } : {}).then((x) => ({ token: !!x.token }), (e) => ({ err: String(e.message).slice(0, 70), unasked: !!e.foxyLockedUnasked }));
    const openAfter = openSwapsOf(page);
    st.phase = 'recover';
    await settleAll(page, st);
    page.hold = null;
    loud();
    const ls = page.window.localStorage;
    const pile = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (/^foxy\.cashu\.proofs/.test(k)) { try { (JSON.parse(ls.getItem(k)) || []).forEach((q) => pile.push(q)); } catch (x) {} }
    }
    const spentHere = pile.filter((q) => q && mint.spentSecrets.indexOf(String(q.secret)) >= 0).length;
    const outtok = !!r.token || !!(H.window.localStorage.getItem('foxy.cashu.outtoken') || '');
    const hb = await H.W.balanceSats();
    const rb = R ? await R.W.balanceSats() : 0;
    const honours = mint.issuedSats() - mint.takenSats();
    // (an import of a backup writes no history entry, as before this branch: that page is judged by the mint's count instead, below)
    if (C.who === 'import') noBooks(R, 'an import writes no entry; judged by what the mint honours');
    const books = [].concat(...[H, R].filter(Boolean).map((c) => booksWrong(c))).join(' | ');
    const want = {
      EW: hb === 8667 && outtok, EN: hb === 9000 && !!r.err && !r.unasked && openAfter === 0, E0: hb === 8667 && outtok,
      S3: hb === 9000 && honours === 9000, S4: hb === 9000 && honours === 9000, SN3: !!r.ok && hb === 8298, SN4: !!r.ok && hb === 8298,
      R3: rb === 500 && hb === 8500, R4: rb === 500 && hb === 8500, RN3: rb === 500 && hb === 8500, RN4: rb === 500 && hb === 8500,
      D: hb === 9000 && !!r.unasked && openAfter === 1, D0: hb === 9000,
      M: hb === 500 && outtok && !!r.unasked, M0: hb === 500 && outtok && !!r.unasked, M0N: hb === 9000 && !!r.unasked && openAfter === 1 && !outtok,
      LP: hb === 8667 && outtok, LU: hb === 8667 && outtok, LUL: hb === 8667 && outtok,
      NL: hb === 8667 && outtok, NN: hb === 9000 && !outtok && st.openFirst === 1,
      NNC: hb === 9000 && !outtok && st.clocked === 1, NNF: hb === 9000 && !outtok && st.openFirst === 1 && st.refused > 0,
      RC3: hb === 9000, RC4: hb === 9000, RCN3: hb === 9000 && st.swaps === 2,
      IM3: rb === 500 && hb + rb === honours, IM4: rb === 500 && hb + rb === honours, IMN3: rb === 500 && hb + rb === honours && st.swaps === 2,
      MG3: hb === honours && st.swaps === 1, MG4: hb === honours && st.swaps === 1, MGN4: hb === honours && st.swaps === 2,
    }[name];
    ok(want && openSwapsOf(page) === 0 && spentHere === 0 && !books.length,
       'W ' + name + ': ' + { EW: 'a locked send made, "already signed", the states UNSPENT once, its retry refused 403: found, 8667',
         EN: 'the same not made: let go at once, nothing held or shown as may have gone through, 9000',
         E0: 'made, "already signed", the retry told "spent": found, 8667',
         S3: 'a Lightning payment’s split made, 11003: restored from its counters, nothing paid twice, 9000',
         S4: 'a Lightning payment’s split made, 11004: restored from its counters, nothing paid twice, 9000',
         SN3: 'a split not made, 11003: set out again, paid once, 8298', SN4: 'a split not made, 11004: set out again, paid once, 8298',
         R3: 'a token’s claim made, 11003: received, 500', R4: 'a token’s claim made, 11004: received, 500',
         RN3: 'a claim not made, 11003: set out again, received, 500', RN4: 'a claim not made, 11004: set out again, received, 500 (never held for good)',
         D: 'a plain send made, 11004, NUT-07 down: held, restored, 9000', D0: 'the same with NUT-07 up: restored, 9000',
         M: 'a locked 8500 made, "spent", lookup empty, states [UNSPENT, RESERVED] once: held, found, 500',
         M0: 'a locked 8500 made, "spent", lookup empty, states all UNSPENT once: held, found at the next settle, 500',
         M0N: 'a locked send never made, "spent", states all UNSPENT twice: held once, given back at the next settle, 9000',
         LP: 'a locked send, no answer, its change one short once: kept, found whole, 8667',
         LU: 'the lookup’s B_ in upper case once: found, 8667', LUL: 'every locked lookup’s B_ in upper case: found, 8667',
         NL: 'a locked send made, no answer, lookup empty and states all UNSPENT at its first settle: kept, rebuilt at the next, 8667',
         NN: 'a locked send never made, no answer, the same answers at two settles: kept at the first, given back at the second, 9000',
         MG3: 'a pile merge made, 11003: restored, the pile what the mint honours', MG4: 'a pile merge made, 11004: restored, the pile what the mint honours',
         MGN4: 'a pile merge not made, 11004: set out again, merged once',
         NNC: 'NN with its mark a day in the future (a clock put right): given back, 9000',
         NNF: 'NN with the mark\u2019s write refused: kept in memory, given back at the second settle, 9000',
         RC3: 'a take-back made, 11003: 9000 back', RC4: 'a take-back made, 11004: 9000 back', RCN3: 'a take-back not made, 11003: set out again, 9000 back',
         IM3: 'an import made, 11003: 500 imported', IM4: 'an import made, 11004: 500 imported', IMN3: 'an import not made, 11003: set out again, 500 imported' }[name]
         + ', nothing open, no spent piece in the pile, the books off by 0',
       JSON.stringify({ r, openAfter, H: hb, R: rb, honours, outtok, open: openSwapsOf(page), spentHere, st, books: books.slice(0, 160) }));
  }
}

(async () => {
  if (process.env.FOXY_RACE_ONLY === 'W') {
    await sectionW('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
    console.log(failed ? failed + ' failed' : 'all pass');
    process.exit(failed ? 1 : 0);
  }
  /* ---- A: a pasted token's claim ---------------------------------------------------------------------------------------------- */
  {
    hush();
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS, spare: true }, 0);
    const sent = await H.W.sendToken(500);
    const road = await ready(R);
    const log = watch(R);
    const got = await R.W.receiveToken(sent.token, { now: true }).then((r) => r, (e) => ({ err: e.message }));
    await wait(200); await settle();
    loud();
    const g = copies(log, 0, '/v1/swap');
    ok(racedOn(g, road), 'A a pasted token’s claim: its swap on two circuits, the very same body', JSON.stringify(g.map((x) => x.length)));
    ok(!got.err && (await R.W.balanceSats()) === 500, 'A taken once: the phone holds 500', JSON.stringify({ err: got.err, bal: await R.W.balanceSats() }));
    booksGood('A', R, H);
  }

  /* ---- B: a send's swap -------------------------------------------------------------------------------------------------------- */
  {
    hush();
    const H = await funded({ spare: true }, 9000);
    const before = await H.W.balanceSats();
    const road = await ready(H);
    const log = watch(H);
    const sent = await H.W.sendToken(333).then((r) => r, (e) => ({ err: e.message }));
    await wait(200); await settle();
    loud();
    const g = copies(log, 0, '/v1/swap');
    ok(racedOn(g, road), 'B a send’s swap: on two circuits, the very same body', JSON.stringify(g.map((x) => x.length)));
    ok(!sent.err && (await H.W.balanceSats()) === before - 333, 'B sent once: 333 less, no more', JSON.stringify({ err: sent.err, before, after: await H.W.balanceSats() }));
    booksGood('B', H);
  }

  /* ---- C: a card loaded from the owner's phone --------------------------------------------------------------------------------- */
  {
    hush();
    const H = await funded({ spare: true }, 20000);
    const card = newCard(H);
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    const road = await ready(H);
    const log = watch(H);
    const before = await H.W.balanceSats();
    await binaryLoad(H, card, 777, { pin: '1234' });
    await wait(200); await settle();
    loud();
    const g = copies(log, 0, '/v1/swap');
    ok(racedOn(g, road), 'C Send to card: the load’s swap on two circuits, the very same body', JSON.stringify(g.map((x) => x.length)));
    ok(card.balance() === 777 && (await H.W.balanceSats()) === before - 777, 'C the card holds 777, the phone 777 less, once', JSON.stringify({ card: card.balance(), before, after: await H.W.balanceSats() }));
    booksGood('C', H);
  }

  /* ---- D: PICKUP MONEY --------------------------------------------------------------------------------------------------------- */
  {
    hush();
    const { makeCard } = require('./flashcard-card');
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const T = await funded({ sharedMint: H.mint, words: 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above', spare: true }, 0);
    const card = makeCard({ window: H.window, version: '3.1' });
    await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
    card.tap();
    await binaryLoad(H, card, 2000, { pin: '1234' });
    card.tap();
    await R.W.cardPay(card, { sats: 1000, pin: '1234' }).then(() => null, () => null);
    R.storage.setItem('foxy.flashcard.owed', '[]');
    card.tap();
    const first = await T.W.cardPay(card, { sats: 990, pin: '1234' }).then(() => null, (e) => e);
    const road = await ready(T);
    const log = watch(T);
    const got = await T.W.cardPickupFetch(first.waiting);
    await wait(200); await settle();
    loud();
    const g = copies(log, 0, '/v1/restore');
    ok(racedOn(g, road), 'D PICKUP MONEY: the waiting change asked for on two circuits, the very same body', JSON.stringify(g.map((x) => x.length)));
    ok(got.amount === 24 && T.W.cardInHand(first.waiting.card.key) === 24, 'D held for the card once: 24', JSON.stringify(got));
    // (the pickup queue and a card's delivery, which nobody waits on, never race: their wallet is a plain view; re-review of cae6b1f8, N2)
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'wallet', '08a-flashcard.js'), 'utf8');
    const now = src.slice(src.indexOf('  function cardPickupWalletNow('), src.indexOf('  function cardPickupAsk('));
    ok(now.length > 0 && !/race: true/.test(now) && !/raceView\(/.test(now), 'D the background pickup queue\u2019s wallet is never raced');
  }

  /* ---- E: a spent check with a card held, and the same in the background ----------------------------------------------------- */
  {
    hush();
    const R = await funded({ spare: true }, 3000);
    const road = await ready(R);
    const log = watch(R);
    const release = R.W._cardHeldTest();
    await R.W.reconcile().then(() => null, () => null);
    release();
    const held = copies(log, 0, '/v1/checkstate');
    await until(() => !!R.W._twin());
    const n = log.length;
    await R.W.reconcile().then(() => null, () => null);
    const bg = copies(log, n, '/v1/checkstate');
    loud();
    ok(racedOn(held, road), 'E a spent check with a card held: on two circuits, the very same body', JSON.stringify(held.map((x) => x.length)));
    ok(bg.length >= 1 && bg.every((x) => x.length === 1), 'E the same check with no card held and nobody waiting (background): one circuit, never raced', JSON.stringify(bg.map((x) => x.length)));
    ok((await R.W.balanceSats()) === 3000, 'E nothing moved');
  }

  /* ---- F: Lightning: melts and quote polls never raced ------------------------------------------------------------------------- */
  {
    hush();
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS, spare: true }, 4000);
    const inv = await H.W.invoice(700, '');
    const road = await ready(R);
    const log = watch(R);
    const before = await R.W.balanceSats();
    const paid = await R.W.pay(inv.bolt11).then((r) => r, (e) => ({ err: e.message }));
    await wait(200); await settle();
    const melts = log.filter((r) => r.method === 'POST' && /\/v1\/melt\/bolt11$/.test(r.path));
    const n = log.length;
    await ready(R);
    const mine = await R.W.invoice(300, '');
    await R.W.claim(mine.hash).then(() => null, () => null);
    const twinAsked = log.slice(n).filter((r) => r.circuit === R.W._twin() && /\/v1\/mint/.test(r.path));
    loud();
    ok(!paid.err && melts.length === 1 && melts[0].circuit !== road.twin, 'F a Lightning payment: its melt sent once, on one circuit, never on the twin', JSON.stringify({ err: paid.err, melts: melts.length }));
    ok((await R.W.balanceSats()) < before, 'F and paid', JSON.stringify({ before, after: await R.W.balanceSats() }));
    ok(twinAsked.length === 0 && log.slice(n).filter((r) => /\/v1\/mint\//.test(r.path)).length >= 1, 'F an invoice’s quote polls and claim: never on the twin', String(twinAsked.length));
    booksGood('F', R, H);
  }

  /* ---- the second extension ------------------------------------------------------------------------------------------------------ */
  const G_PUB = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
  const mintAt = (c, m) => (c.mint2 && new URL(m.url).origin === 'https://n.test') ? c.mint2 : c.mint;
  /* Both copies fail, one made: the spare's copy refused 403 by a firewall, the twin's made at the mint and its answer lost (`hold`). */
  const oneMade = (c, road, re) => {
    c.hold = (m, at, reply) => {
      if (!(String(m.method).toUpperCase() === 'POST' && re.test(new URL(m.url).pathname))) return false;
      if (m.circuit === road.twin) { at.handle(m); setTimeout(() => reply(null, 'mintRequest did not answer.'), 30); return true; }
      setTimeout(() => reply('403\n<html>Forbidden</html>'), 10);
      return true;
    };
  };
  const recover = async (c) => { for (let k = 0; k < 2; k++) { await c.W.recoverSwaps().then(null, () => null); await c.W.sweepQuotes().then(null, () => null); await wait(200); await settle(); } };

  // H and I: a locked send (the payer's swap in a tap; an Ecash ID contact's payment), raced; then both fail and one is made
  for (const [tag, what, opts] of [['H', 'Bluetooth pay-by-tap: the payer’s locked swap', { lockTo: G_PUB }],
                                   ['I', 'an Ecash ID contact’s payment', { lockTo: G_PUB, lockUntil: Math.floor(Date.now() / 1000) + 86400, refundTo: G_PUB, blindKeys: true, hash: 'cid-test-' + Date.now() }]]) {
    for (const made of [false, true]) {
      hush();
      const H = await funded({ spare: true }, 9000);
      const before = await H.W.balanceSats();
      const road = await ready(H);
      const log = watch(H);
      if (made) oneMade(H, road, /\/v1\/swap$/);
      const sent = await H.W.sendToken(400, Object.assign({}, opts)).then((r) => r, (e) => ({ err: e.message }));
      H.hold = null;
      if (made) await recover(H);
      await wait(200); await settle();
      loud();
      const g = copies(log, 0, '/v1/swap');
      if (!made) ok(racedOn(g, road) && !sent.err && (await H.W.balanceSats()) === before - 400, tag + ' ' + what + ': raced on two circuits, the same body, sent once', JSON.stringify({ g: g.map((x) => x.length), err: sent.err, bal: await H.W.balanceSats() }));
      else ok(!!sent.token || (await H.W.balanceSats()) === before - 400 || openSwapsOf(H) > 0, tag + ' both failed and one made: the send is had (a token, or the record kept to restore), never 400 lost', JSON.stringify({ token: !!sent.token, err: sent.err, bal: await H.W.balanceSats(), open: openSwapsOf(H) }));
      booksGood(tag + (made ? ' one made' : ''), H);
    }
  }
  {
    const fs = require('fs');
    const tap = fs.readFileSync(require('path').join(__dirname, '..', 'build', 'app', '26d-tap.js'), 'utf8');
    const body = tap.slice(tap.indexOf('  tapStartPay() {'), tap.indexOf('W.tapPay()', tap.indexOf('  tapStartPay() {')));
    ok(/this\.warmRoad\(\{ hold: true \}\)/.test(body), 'H the pay-by-tap screen keeps the spare and the twin ready while it is up (warmRoad hold, before the tap begins)');
  }

  // J: a creqA paid
  for (const made of [false, true]) {
    hush();
    const H = await funded({ spare: true }, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const ask = R.W.decodeRequest(R.W.paymentRequest(300, { purpose: 'receive' })) || {};
    const before = await H.W.balanceSats();
    const road = await ready(H);
    const log = watch(H);
    if (made) oneMade(H, road, /\/v1\/swap$/);
    const paid = await H.W.payRequest(Object.assign({}, ask, { sats: 300, unit: 'sat', viaTap: true, theirRoute: false }), () => {}, { overpayOk: true }).then((r) => r, (e) => ({ err: e.message }));
    H.hold = null;
    if (made) await recover(H);
    await wait(200); await settle();
    loud();
    const g = copies(log, 0, '/v1/swap');
    // (its delivery to the receiver is not this test's: the stand-in has no road to it; the swap is)
    if (!made) ok(racedOn(g, road), 'J a creqA paid: its swap raced on two circuits, the same body', JSON.stringify({ g: g.map((x) => x.length), err: paid.err }));
    // (nothing lost: the swap's record finished, and the 300 either out as the payment's token or back in the pile, nothing between)
    else { const bal = await H.W.balanceSats(); ok(openSwapsOf(H) === 0 && (bal === before || bal === before - 300), 'J both failed and one made: the record finished, and the 300 paid out or back, never lost', JSON.stringify({ err: paid.err, before, bal, open: openSwapsOf(H) })); }
    booksGood('J' + (made ? ' one made' : ''), H);
  }

  // K: a Lightning receive's claim
  for (const made of [false, true]) {
    hush();
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS, spare: true }, 0);
    const inv = await R.W.invoice(600, '');
    await H.W.pay(inv.bolt11).then(null, () => null);
    const road = await ready(R);
    const log = watch(R);
    if (made) oneMade(R, road, /\/v1\/mint\/bolt11$/);
    const got = await R.W.claim(inv.hash, undefined, { now: true }).then((r) => r, (e) => ({ err: e.message }));
    R.hold = null;
    if (made) await recover(R);
    await wait(200); await settle();
    loud();
    const g = copies(log, 0, '/v1/mint/bolt11');
    const polls = log.filter((r) => /\/v1\/mint\/quote\//.test(r.path) && r.circuit === road.twin).length;
    if (!made) ok(racedOn(g, road) && polls === 0 && (await R.W.balanceSats()) === 600, 'K a Lightning receive’s claim: raced on two circuits, the same body, 600 once; no poll on the twin', JSON.stringify({ g: g.map((x) => x.length), polls, err: got.err, bal: await R.W.balanceSats() }));
    else ok((await R.W.balanceSats()) === 600, 'K both failed and one made: restored by its outputs (NUT-09), 600 once', JSON.stringify({ err: got.err, bal: await R.W.balanceSats() }));
    booksGood('K' + (made ? ' one made' : ''), R, H);
  }
  {
    hush();
    const R = await funded({ spare: true }, 0);
    const inv = await R.W.invoice(200, '');
    await ready(R);
    const log = watch(R);
    await R.W.claim(inv.hash).then(null, () => null);
    loud();
    ok(copies(log, 0, '/v1/mint/bolt11').every((x) => x.length === 1), 'K a claim nobody waits on (a sweep’s): one circuit, never raced');
  }

  // L: a crossing's landing
  for (const made of [false, true]) {
    hush();
    const R = await funded({ spare: true, second: true }, 4000);
    R.W._twinApartMs = 0;
    const MINT2 = 'https://n.test';
    const plan = await R.W.transferQuote(MINT, 300, { to: MINT2, land: true });
    await until(() => !!R.W._farTwin(MINT2));
    const far = R.W._farTwin(MINT2);
    const log = watch(R);
    if (made) oneMade(R, { twin: far }, /\/v1\/mint\/bolt11$/);
    const r = await R.W.moveRun(plan, () => {}, { visit: true }).then((x) => x, (e) => ({ err: e.message }));
    R.hold = null;
    const kept = (() => { const v = JSON.parse(R.window.localStorage.getItem('foxy.cashu.move') || 'null'); return !v ? 0 : Array.isArray(v) ? v.length : 1; })();
    let landed = 0;
    if (made) {
      // Foxy goes on as a person would: the crossing's note finished (its claim's outputs restored by NUT-09)
      await R.W.finishMove().then(null, () => null); await recover(R);
      landed = await R.W.balanceSats();
    }
    await wait(200); await settle();
    loud();
    const g = copies(log, 0, '/v1/mint/bolt11');
    if (!made) ok(!!far && g.length >= 1 && g.some((x) => x.length === 2 && x.indexOf(far) >= 0), 'L a crossing’s landing: its claim raced at the mint it lands at, on the twin opened there', JSON.stringify({ far: !!far, g: g.map((x) => x.length), err: r.err }));
    else ok(kept >= 1 && landed === 300, 'L both failed and one made: the crossing\u2019s note kept, and finished: 300 landed once', JSON.stringify({ err: r.err, kept, landed }));
  }

  /* ---- V: the verdict when every copy failed, every pair (review of 163873e5): the most open fate wins, the first copy on a tie ---- */
  {
    hush();
    const P = await funded({}, 0);
    loud();
    const mk = (status, code, detail, more) => Object.assign(new Error(detail || 'x'), { status, code, body: code ? { code, detail } : null }, more || {});
    // each failure, and how open the request's fate is after it: 5 nothing heard, 4 a proxy's 5xx, 3 a refusal the other copy may have
    // caused, 2 turned away before the mint looked (429, 408, 425), 1 a refusal of the request itself, 0 never sent
    const KINDS = [
      ['silent', () => Object.assign(new Error('mintRequest did not answer.'), {}), 5],
      ['timeout', () => Object.assign(new Error('timed out'), { status: 0 }), 5],
      ['502', () => mk(502, 0, 'Bad Gateway'), 4],
      ['504', () => mk(504, 0, 'Gateway Timeout'), 4],
      ['signed 10002', () => mk(400, 10002, 'outputs have already been signed before.'), 3],
      ['spent 11001', () => mk(400, 11001, 'Token already spent.'), 3],
      ['pending 11002', () => mk(400, 11002, 'Token is pending.'), 3],
      ['issued 20002', () => mk(400, 20002, 'quote already issued'), 3],
      ['pending 20005', () => mk(400, 20005, 'quote is pending'), 3],
      // (turned away before the mint looked: below a 5xx, never a tie with it; review of 45fd4c4f)
      ['429', () => mk(429, 0, 'Too many'), 2],
      ['408', () => mk(408, 0, 'Request Timeout'), 2],
      ['425', () => mk(425, 0, 'Too Early'), 2],
      ['403 firewall', () => mk(403, 0, 'Forbidden'), 1],
      ['400 not verified', () => mk(400, 10003, 'Token could not be verified'), 1],
      ['400 unbalanced', () => mk(400, 11005, 'Transaction is not balanced'), 1],
      ['unsent', () => Object.assign(new Error('not sent'), { unsent: true }), 0],
    ];
    const wrong = [];
    let unsure = 0;
    for (const [na, fa, ra] of KINDS) {
      for (const [nb, fb, rb] of KINDS) {
        const ea = fa(), eb = fb();
        const got = P.W._raceVerdict([ea, eb]);
        /* (a refusal the other copy may have caused (3) beside a copy turned away with 429, 408 or 425 (2): neither decides, since a front
         * end may answer 408 after passing the request on (outside review of Build 31, C1). Said as no answer: an error with no status,
         * `foxyRaceUnsure`, so the record looks for the payment (NUT-09, `findLocked`) before reading any refusal as its own.) */
        if ((ra === 3 && rb === 2) || (ra === 2 && rb === 3)) {
          unsure += 1;
          if (!(got && got !== ea && got !== eb && got.foxyRaceUnsure === true && !(Number(got.status) > 0) && !got.unsent)) wrong.push(na + ' + ' + nb + ' -> not said as no answer');
          continue;
        }
        const want = rb > ra ? eb : ea;
        if (got !== want) wrong.push(na + ' + ' + nb + ' -> ' + (got === ea ? na : got === eb ? nb : '?'));
      }
    }
    ok(wrong.length === 0 && unsure === 30, 'V every pair of failures (' + KINDS.length * KINDS.length + '): the race ends with the most open fate, the first copy on a tie; a refusal beside a turn-away (' + unsure + ' pairs) is said as no answer', wrong.slice(0, 6).join(' | '));
  }

  /* ---- M: the made copy answered by a proxy's 502, the other refused as signed, spent or issued (review of 163873e5): at every raced
   * site and in both orders, the money is found ------------------------------------------------------------------------------- */
  {
    const SAYS = {
      signed: '400\n{"detail":"outputs have already been signed before.","code":10002}',
      spent: '400\n{"detail":"Token already spent.","code":11001}',
      issued: '400\n{"detail":"quote already issued","code":20002}',
      // (turned away at the door: review of 45fd4c4f)
      429: '429\n{"detail":"Rate limit exceeded."}',
      408: '408\n<html>Request Timeout</html>',
    };
    // the first two copies of `re` held: the one on `madeOn` done by the mint and answered 502, the other refused with `say`
    const heard = (c, re, madeOn, say) => {
      const held = { n: 0 };
      c.hold = (m, at, reply) => {
        if (!(String(m.method).toUpperCase() === 'POST' && re.test(new URL(m.url).pathname)) || held.n >= 2) return false;
        held.n += 1;
        if (m.circuit === madeOn) { at.handle(m); setTimeout(() => reply('502\n<html>Bad Gateway</html>'), 120); } else setTimeout(() => reply(say), 20);
        return true;
      };
      return held;
    };
    const lost = [];
    // (and only where the request really went on two circuits: a case with one copy would prove nothing)
    const note = (name, good, detail, held) => { if (!good || !held || held.n !== 2) lost.push(name + ' ' + detail + ' copies ' + (held && held.n)); };
    for (const made of ['spare', 'twin']) {
      // plain send, and locked send (the payer's swap in a tap, an Ecash ID payment), each refused as signed and as spent
      for (const [kind, opts] of [['plain send', {}], ['locked send', { lockTo: G_PUB }]]) {
        for (const say of ['signed', 'spent', '429']) {
          hush();
          const H = await funded({ spare: true }, 9000);
          const road = await ready(H);
          const held = heard(H, /\/v1\/swap$/, road[made], SAYS[say]);
          const before = await H.W.balanceSats();
          const r = await H.W.sendToken(333, Object.assign({}, opts)).then((x) => ({ token: !!x.token }), (e) => ({ err: e.message }));
          H.hold = null;
          await recover(H);
          loud();
          const bal = await H.W.balanceSats();
          // (and a send found and put back is never said as "nothing was done": review of 45fd4c4f)
          note(kind + ', made on the ' + made + ', the other ' + say, bal === (r.token ? before - 333 : before) && openSwapsOf(H) === 0 && !(r.err && /Nothing was done/.test(r.err)), JSON.stringify({ r, before, bal, open: openSwapsOf(H) }), held);
        }
      }
      // a pasted token's claim
      for (const say of ['signed', 'spent']) {
        hush();
        const H = await funded({}, 9000);
        const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS, spare: true }, 0);
        const sent = await H.W.sendToken(500);
        const road = await ready(R);
        const held = heard(R, /\/v1\/swap$/, road[made], SAYS[say]);
        await R.W.receiveToken(sent.token, { now: true }).then(null, () => null);
        R.hold = null;
        await recover(R);
        loud();
        note('a pasted token’s claim, made on the ' + made + ', the other ' + say, (await R.W.balanceSats()) === 500, String(await R.W.balanceSats()), held);
      }
      // a Lightning receive's claim
      for (const say of ['issued', 'signed', '429', '408']) {
        hush();
        const H = await funded({}, 9000);
        const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS, spare: true }, 0);
        const inv = await R.W.invoice(600, '');
        await H.W.pay(inv.bolt11).then(null, () => null);
        const road = await ready(R);
        const held = heard(R, /\/v1\/mint\/bolt11$/, road[made], SAYS[say]);
        await R.W.claim(inv.hash, undefined, { now: true }).then(null, () => null);
        R.hold = null;
        await recover(R);
        loud();
        note('a Lightning claim, made on the ' + made + ', the other ' + say, (await R.W.balanceSats()) === 600, String(await R.W.balanceSats()), held);
      }
      // a card payment's swap
      for (const say of ['signed', 'spent', '408']) {
        hush();
        const H = await funded({}, 20000);
        const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS, spare: true }, 0);
        R.W._checkAgainMs = 250;
        const card = newCard(H);
        await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
        await binaryLoad(H, card, 4096, { pin: '1234' });
        const road = await ready(R);
        const held = heard(R, /\/v1\/swap$/, road[made], SAYS[say]);
        const had = card.balance();
        card.tap();
        await R.W.cardPay(card, { sats: 1000, pin: '1234' }).then(null, () => null);
        R.hold = null;
        for (let k = 0; k < 2; k++) { await R.W.recoverSwaps().then(null, () => null); await R.W.cardSettle().then(null, () => null); await wait(200); await settle(); }
        loud();
        const owed = R.W.cardOwed().filter((x) => x.card === card.key).reduce((n, x) => n + (x.sats || 0), 0);
        note('a card payment, made on the ' + made + ', the other ' + say, (await R.W.balanceSats()) === 1000 && had - card.balance() - owed === 1000, JSON.stringify({ bal: await R.W.balanceSats(), taken: had - card.balance(), owed }), held);
      }
      // a crossing's landing
      for (const say of ['issued', 'signed', '408']) {
        hush();
        const R = await funded({ spare: true, second: true }, 4000);
        R.W._twinApartMs = 0;
        const plan = await R.W.transferQuote(MINT, 300, { to: 'https://n.test', land: true });
        await until(() => !!R.W._farTwin('https://n.test'));
        const far = R.W._farTwin('https://n.test');
        // (the landing's own circuit is the claim's, `quote:<id>`: the made copy is the twin, or the one that is not the twin)
        const held = { n: 0 };
        R.hold = (m, at, reply) => {
          if (!(String(m.method).toUpperCase() === 'POST' && /\/v1\/mint\/bolt11$/.test(new URL(m.url).pathname)) || held.n >= 2) return false;
          held.n += 1;
          const isMade = made === 'twin' ? m.circuit === far : m.circuit !== far;
          if (isMade) { at.handle(m); setTimeout(() => reply('502\n<html>Bad Gateway</html>'), 120); } else setTimeout(() => reply(SAYS[say]), 20);
          return true;
        };
        await R.W.moveRun(plan, () => {}, { visit: true }).then(null, () => null);
        R.hold = null;
        await R.W.finishMove().then(null, () => null);
        await recover(R);
        loud();
        note('a crossing’s landing, made on the ' + (made === 'twin' ? 'twin' : 'claim’s own circuit') + ', the other ' + say, (await R.W.balanceSats()) === 300, String(await R.W.balanceSats()), held);
      }
    }
    ok(lost.length === 0, 'M the made copy answered 502, the other refused as signed, spent or issued or turned away (429, 408), at every raced site (plain send, locked send, a pasted token, a Lightning claim, a card payment, a crossing’s landing) in both orders: the money found, nothing lost',
       lost.slice(0, 4).join(' | '));
  }

  /* ---- P: the made copy answered 408 or 425, the other refused as spent, signed or outputs pending (outside review of Build 31, C1):
   * a front end that answers 408 after passing the request on leaves the made copy's fate open, and the other copy's refusal is one
   * the made copy caused. At 68b3f450 a locked send lost its 512 sats for good, a plain send stranded them on counters taken off its
   * record, and a Lightning claim made on the twin ended at 0 of 600. Now neither answer decides: the record looks for the payment
   * first (NUT-09, `findLocked`). (429 is left out: a rate limiter turns a request away before the mint, and the bridge's own 429 asks
   * again on a new circuit, which is the copy that then hears "spent".) -------------------------------------------------------- */
  {
    const MADE = { 408: '408\n<html>Request Timeout</html>', 425: '425\n<html>Too Early</html>' };
    const OTHER = {
      spent: '400\n{"detail":"Token already spent.","code":11001}',
      signed: '400\n{"detail":"outputs have already been signed before.","code":10002}',
      'outputs pending': '400\n{"detail":"outputs are pending.","code":11004}',
      issued: '400\n{"detail":"quote already issued","code":20002}',
    };
    const heard = (c, re, madeOn, madeSay, say) => {
      const held = { n: 0 };
      c.hold = (m, at, reply) => {
        if (!(String(m.method).toUpperCase() === 'POST' && re.test(new URL(m.url).pathname)) || held.n >= 2) return false;
        held.n += 1;
        if (m.circuit === madeOn) { at.handle(m); setTimeout(() => reply(madeSay), 120); } else setTimeout(() => reply(say), 20);
        return true;
      };
      return held;
    };
    const lost = [];
    let cases = 0;
    const note = (name, good, detail, held) => { cases += 1; if (!good || !held || held.n !== 2) lost.push(name + ' ' + detail + ' copies ' + (held && held.n)); };
    for (const made of ['spare', 'twin']) {
      for (const mx of ['408', '425']) {
        for (const [kind, opts] of [['plain send', {}], ['locked send', { lockTo: G_PUB }]]) {
          for (const say of ['spent', 'signed', 'outputs pending']) {
            hush();
            const H = await funded({ spare: true }, 9000);
            const road = await ready(H);
            const held = heard(H, /\/v1\/swap$/, road[made], MADE[mx], OTHER[say]);
            const before = await H.W.balanceSats();
            const r = await H.W.sendToken(333, Object.assign({}, opts)).then((x) => ({ token: !!x.token }), (e) => ({ err: String(e.message).slice(0, 70) }));
            H.hold = null;
            await recover(H);
            loud();
            const bal = await H.W.balanceSats();
            const books = booksWrong(H);
            note(kind + ', made on the ' + made + ' and answered ' + mx + ', the other ' + say,
                 bal === (r.token ? before - 333 : before) && openSwapsOf(H) === 0 && !books.length,
                 JSON.stringify({ r, before, bal, open: openSwapsOf(H), books: books.join(' | ').slice(0, 100) }), held);
          }
        }
        for (const say of ['issued', 'signed', 'outputs pending']) {
          hush();
          const H = await funded({}, 9000);
          const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS, spare: true }, 0);
          const inv = await R.W.invoice(600, '');
          await H.W.pay(inv.bolt11).then(null, () => null);
          const road = await ready(R);
          const held = heard(R, /\/v1\/mint\/bolt11$/, road[made], MADE[mx], OTHER[say]);
          await R.W.claim(inv.hash, undefined, { now: true }).then(null, () => null);
          R.hold = null;
          await recover(R);
          loud();
          note('a Lightning claim, made on the ' + made + ' and answered ' + mx + ', the other ' + say, (await R.W.balanceSats()) === 600, String(await R.W.balanceSats()), held);
        }
      }
    }
    /* (and the defence under it, with no race: a locked send whose one request the mint made and answered "spent", as a request delivered
     * twice is answered, is looked for before it is let go; at 68b3f450 `spentOurs` left locked sends out and the 512 sats were gone) */
    {
      hush();
      const H = await funded({}, 9000);
      const held = { n: 0 };
      H.hold = (m, at, reply) => {
        if (!(String(m.method).toUpperCase() === 'POST' && /\/v1\/swap$/.test(new URL(m.url).pathname)) || held.n >= 1) return false;
        held.n += 1;
        at.handle(m);
        setTimeout(() => reply(OTHER.spent), 60);
        return true;
      };
      const before = await H.W.balanceSats();
      const r = await H.W.sendToken(333, { lockTo: G_PUB }).then((x) => ({ token: !!x.token }), (e) => ({ err: String(e.message).slice(0, 70) }));
      H.hold = null;
      await recover(H);
      loud();
      const bal = await H.W.balanceSats();
      const books = booksWrong(H);
      ok(held.n === 1 && bal === (r.token ? before - 333 : before) && openSwapsOf(H) === 0 && !books.length,
         'P a locked send the mint made and answered "spent" (one request, no race): looked for before it is let go, the money found, the books off by 0',
         JSON.stringify({ copies: held.n, r, before, bal, open: openSwapsOf(H), books: books.join(' | ').slice(0, 100) }));
    }
    /* (and that look failing: the mint made the locked send and answered "spent", and its first two NUT-09 lookups answer 503. At
     * ab276d8b the inputs stayed in the pile and `retryWithoutSpent` made the send again from other pieces: paid twice, 8334 of 9000.
     * Now it waits with its record, as the same send with no answer does, and the next settle finds it: 8667, one swap. The C1
     * verifier's vx31a-single-spent.js, its control vx31a-single-silent.js.) */
    for (const say of ['spent', 'silent']) {
      hush();
      const H = await funded({}, 9000);
      const held = { n: 0, swaps: 0, failed: 0 };
      H.hold = (m, at, reply) => {
        if (String(m.method).toUpperCase() !== 'POST') return false;
        const p = new URL(m.url).pathname;
        if (/\/v1\/restore$/.test(p) && held.n >= 1 && held.failed < 2) { held.failed += 1; setTimeout(() => reply('503\n<html>Service Unavailable</html>'), 10); return true; }
        if (/\/v1\/swap$/.test(p)) held.swaps += 1;
        if (!/\/v1\/swap$/.test(p) || held.n >= 1) return false;
        held.n += 1;
        at.handle(m);
        setTimeout(() => (say === 'silent' ? reply(null, 'mintRequest did not answer.') : reply(OTHER.spent)), 60);
        return true;
      };
      const before = await H.W.balanceSats();
      const r = await H.W.sendToken(333, { lockTo: G_PUB }).then((x) => ({ token: !!x.token }), (e) => ({ err: String(e.message).slice(0, 70), shown: H.W.reason(e) }));
      H.hold = null;
      await recover(H);
      loud();
      const bal = await H.W.balanceSats();
      const books = booksWrong(H);
      /* (what the person is shown for the held "spent" send: not "Already claimed", which invites a second payment, but the
       * line FOXY wrote for it, 2026-12-04) */
      if (say === 'spent') {
        ok(r.shown === 'This payment may have gone through, and Foxy is checking with the mint. Check your history before trying again.',
           'P the held "spent" locked send is shown as one that may have gone through, being checked with the mint', JSON.stringify(r));
      }
      // (two lookups for no answer; one for "spent", whose empty lookup no longer goes on to the change's restore, `heldLocked`)
      ok(held.swaps === 1 && held.failed === (say === 'spent' ? 1 : 2) && bal === before - 333 && openSwapsOf(H) === 0 && !books.length,
         'P a locked send the mint made, answered ' + (say === 'silent' ? 'nothing' : '"spent"') + ', its lookups 503: not sent again, it waits with its record and is found (one payment of 333)',
         JSON.stringify({ swaps: held.swaps, failed: held.failed, r, before, bal, open: openSwapsOf(H), books: books.join(' | ').slice(0, 100) }));
    }
    /* (and a locked send NOT made, refused "spent" because one of its pieces was stale (spent before, an old copy of the pile
     * written back), with its lookups answering 503 (review of 727cd72f, MEDIUM, the reviewer's stale-locked.js). At 727cd72f
     * every input was held and the unspent 512 never came back: 296 for 808, 8704 held, the record kept for good. Now the inputs'
     * states say it was not made, nothing is held, and it ends as it does with the lookups answering.) */
    {
      const out = {};
      // (blind: the inputs' states can't be had at the send either, so it is held, and the next settle gives the unspent back:
      // `finishLockedSend`, which a relaunch runs too)
      for (const mode of ['up', 'down', 'blind']) {
        const fail503 = mode !== 'up';
        hush();
        const H = await funded({}, 9000);
        const ls = H.window.localStorage;
        const keys = []; for (let i = 0; i < ls.length; i++) keys.push(ls.key(i));
        const snap = {}; keys.forEach((k) => { snap[k] = ls.getItem(k); });
        const pileKeys = keys.filter((k) => /proof/i.test(k));
        await H.W.sendToken(4500, {}).then(() => null, () => null);
        // (the old copy written back also drops the 3692 change the send above filed: the books are off by that, on purpose)
        pileKeys.forEach((k) => ls.setItem(k, snap[k]));
        noBooks(H, 'an old copy of the pile written back, its change lost with it, to make a stale piece');
        let restores = 0;
        H.hold = (m, at, reply) => {
          const path = new URL(m.url).pathname;
          if ((fail503 && /\/v1\/restore$/.test(path)) || (mode === 'blind' && /\/v1\/checkstate$/.test(path))) {
            if (/restore$/.test(path)) restores += 1;
            setTimeout(() => reply('503\n<html>Service Unavailable</html>'), 10);
            return true;
          }
          return false;
        };
        const r = await H.W.sendToken(8500, { lockTo: G_PUB }).then((x) => ({ token: !!x.token }), (e) => ({ err: String(e.message).slice(0, 60), unasked: !!e.foxyLockedUnasked }));
        H.hold = null;
        await recover(H);
        loud();
        const held = JSON.parse(ls.getItem('foxy.cashu.held') || '{}');
        const heldSats = Object.values(held).reduce((n, h) => n + ((h && h.proofs) || []).reduce((a, q) => a + Number(q.amount || 0), 0), 0);
        out[mode] = { r, restores, bal: await H.W.balanceSats(), heldSats, open: openSwapsOf(H) };
      }
      const same = (x) => x.restores > 0 && x.heldSats === 0 && x.open === 0 && x.bal === out.up.bal;
      ok(same(out.down) && same(out.blind) && out.blind.r.unasked && out.up.heldSats === 0,
         'P a locked send not made, refused "spent" for a stale piece, its lookups 503 (and its pieces\' states too, then asked at the next settle): nothing held, no record left, the balance as with the lookups answering',
         JSON.stringify(out));
    }
    /* (and a locked send the mint MADE, answered "spent" or nothing, its lookups 503, then one restore answered 200 with nothing (a
     * replica behind, a restore that misses): never ended on that. At 577b0add one empty answer ended the record with its inputs all
     * spent, and the payment and its change were gone (review of 577b0add, HIGH, the reviewer's c-empty-restore.js and
     * c-empty-silent.js). Kept, the next settle finds it: one payment of 333, nothing open.) */
    for (const say of ['spent', 'silent']) {
      hush();
      const H = await funded({}, 9000);
      const st = { n: 0, restores: 0, empty: 0 };
      H.hold = (m, at, reply) => {
        if (String(m.method).toUpperCase() !== 'POST') return false;
        const p = new URL(m.url).pathname;
        if (/\/v1\/restore$/.test(p) && st.n >= 1) {
          st.restores += 1;
          if (st.restores <= 2) { setTimeout(() => reply('503\n<html>Service Unavailable</html>'), 10); return true; }
          if (st.empty < 1) { st.empty += 1; setTimeout(() => reply('200\n{"outputs":[],"signatures":[],"promises":[]}'), 10); return true; }
          return false;
        }
        if (!/\/v1\/swap$/.test(p) || st.n >= 1) return false;
        st.n += 1;
        at.handle(m);
        setTimeout(() => (say === 'silent' ? reply(null, 'mintRequest did not answer.') : reply(OTHER.spent)), 60);
        return true;
      };
      const before = await H.W.balanceSats();
      const r = await H.W.sendToken(333, { lockTo: G_PUB }).then((x) => ({ token: !!x.token }), (e) => ({ err: String(e.message).slice(0, 60) }));
      for (let k = 0; k < 3; k++) { await H.W.recoverSwaps().then(null, () => null); await wait(200); await settle(); }
      H.hold = null;
      /* (a held record is asked again 3 s after its last try: since the lookups that find nothing no longer go on to the change's
       * restore (`heldLocked`), the empty answer can land on the last of the settles above) */
      await wait(3200);
      await recover(H);
      loud();
      const bal = await H.W.balanceSats();
      ok(st.empty === 1 && bal === before - 333 && openSwapsOf(H) === 0 && !booksWrong(H).length,
         'P a locked send the mint made, answered ' + (say === 'silent' ? 'nothing' : '"spent"') + ', its lookups 503 and then one empty restore: never ended on that, found at the next settle (one payment of 333)',
         JSON.stringify({ r, st, before, bal, open: openSwapsOf(H), books: booksWrong(H).join(' | ').slice(0, 100) }));
    }
    /* (and the other ways a locked send the mint MADE lost its record at the moment of failure: present since 68b3f450, the reviewer's
     * other-drops.js, review of 692c16d7. A: "spent", the immediate lookup answers 200 empty once (8334: the change found alone
     * settled it and the payment went with the record); A2: two empty lookups (8155: let go as not restored, then sent again from
     * other pieces); B: "outputs already signed" (a request delivered twice) and C: "outputs pending" (8155: set out again on new
     * outputs written over the signed ones, then let go and sent again); D: exact pieces, no change, "spent" with empty lookups (808,
     * the 8192 gone). Now each is held with its record, never sent again, and found: one payment, nothing open, the books off by 0.
     * E, the control: "outputs already signed" for the change's counters behind, the send NOT made (its pieces unspent): set out
     * again as before, and made once.) */
    {
      const SAID = {
        spent: '400\n{"detail":"Token already spent.","code":11001}',
        signed: '400\n{"detail":"outputs have already been signed before.","code":11003}',
        pending: '400\n{"detail":"outputs are pending.","code":11004}',
      };
      /* (review of 59bb80b1: G, "outputs already signed" for counters behind at a mint with no NUT-07: its own outputs are the
       * witness, set out again and made, where 59bb80b1 held 512 for good; H, made, and the one states answer after it says
       * UNSPENT (a replica behind): set out again, and the first attempt's outputs, kept as their own group, rebuild the payment
       * (59bb80b1: 8488, the 333 never rebuilt); K, a plain send made and answered "outputs already signed": its outputs
       * restored from the counters it used and nothing sent, never sent again from other pieces (8155, the books off by 512);
       * L and B2, a held "pending" or "already signed" send shows FOXY's "may have gone through" line, not the mint's words.) */
      const MAY = 'This payment may have gone through, and Foxy is checking with the mint. Check your history before trying again.';
      // name, amount, answer, empty lookups, made, checkstate ('' | '503' always | '503-send' while the send runs | 'lie' once), locked, swaps, left, token, shown
      const drops = [
        ['A "spent", one empty lookup', 333, 'spent', 1, true, '', true, 1, 8667, true, ''],
        ['A2 "spent", two empty lookups', 333, 'spent', 3, true, '', true, 1, 8667, true, ''],
        ['B "outputs already signed"', 333, 'signed', 0, true, '', true, 1, 8667, true, ''],
        ['B2 "outputs already signed", one empty lookup', 333, 'signed', 1, true, '', true, 1, 8667, true, MAY],
        ['C "outputs pending"', 333, 'pending', 0, true, '', true, 1, 8667, true, ''],
        ['D exact pieces, no change, "spent", empty lookups', 8192, 'spent', 3, true, '', true, 1, 808, true, ''],
        ['E "outputs already signed", not made (the change\'s counters behind)', 333, 'signed', 0, false, '', true, 2, 8667, true, ''],
        ['G "outputs already signed", not made, at a mint with no NUT-07', 333, 'signed', 0, false, '503', true, 2, 8667, true, ''],
        ['H "outputs already signed", made, the states after it say UNSPENT once', 333, 'signed', 0, true, 'lie', true, 2, 8667, true, ''],
        ['K a plain send made, "outputs already signed"', 333, 'signed', 0, true, '', false, 1, 9000, false, ''],
        ['L "outputs pending", made, NUT-07 503 while the send runs', 333, 'pending', 0, true, '503-send', true, 1, 8667, true, MAY],
      ];
      for (const [name, amt, say, empties, makes, cs, lockIt, swaps, left, wantToken, shown] of drops) {
        hush();
        const H = await funded({}, 9000);
        const ls = H.window.localStorage;
        const st = { n: 0, swaps: 0, restores: 0, checks: 0, lied: 0, phase: 'send' };
        let mintAt = null;
        H.hold = (m, at, reply) => {
          mintAt = at;
          if (String(m.method).toUpperCase() !== 'POST') return false;
          const p = new URL(m.url).pathname;
          if (/\/v1\/checkstate$/.test(p) && st.n >= 1 && cs) {
            st.checks += 1;
            if (cs === '503' || (cs === '503-send' && st.phase === 'send')) { setTimeout(() => reply('503\n<html>Service Unavailable</html>'), 10); return true; }
            if (cs === 'lie' && !st.lied) {
              st.lied = 1;
              const ys = (JSON.parse(m.body || '{}').Ys) || [];
              setTimeout(() => reply('200\n' + JSON.stringify({ states: ys.map((Y) => ({ Y, state: 'UNSPENT', witness: null })) })), 10);
              return true;
            }
            return false;
          }
          if (/\/v1\/restore$/.test(p) && st.n >= 1) {
            st.restores += 1;
            if (st.restores <= empties) { setTimeout(() => reply('200\n{"outputs":[],"signatures":[],"promises":[]}'), 10); return true; }
            return false;
          }
          if (!/\/v1\/swap$/.test(p)) return false;
          st.swaps += 1;
          if (st.n >= 1) return false;
          st.n += 1;
          if (makes) at.handle(m);
          setTimeout(() => reply(SAID[say]), 60);
          return true;
        };
        const before = await H.W.balanceSats();
        const r = await H.W.sendToken(amt, lockIt ? { lockTo: G_PUB } : {}).then((x) => ({ token: !!x.token }),
          (e) => ({ err: String(e.message).slice(0, 50), unasked: !!e.foxyLockedUnasked, shown: H.W.reason(e) }));
        st.phase = 'recover';
        for (let k = 0; k < 3; k++) { await H.W.recoverSwaps().then(null, () => null); await wait(200); await settle(); }
        H.hold = null;
        // (a held record is asked again 3 s after its last try)
        await wait(3200);
        await recover(H);
        loud();
        const bal = await H.W.balanceSats();
        const token = !!r.token || !!(ls.getItem('foxy.cashu.outtoken') || '');
        const books = booksWrong(H);
        /* (and no piece the mint has spent left in the pile: the books count the pile, so a spent input left there with the
         * restored outputs beside it adds up the same way a payment's would; review of 8b2290e3, T1: K passed with `madePlain`
         * taken out of the drop condition) */
        const pile = [];
        for (let i = 0; i < ls.length; i++) {
          const k = ls.key(i);
          if (/^foxy\.cashu\.proofs/.test(k)) { try { (JSON.parse(ls.getItem(k)) || []).forEach((q) => pile.push(q)); } catch (x) {} }
        }
        const spentHere = mintAt ? pile.filter((q) => q && mintAt.spentSecrets.indexOf(String(q.secret)) >= 0).length : -1;
        // (made: the one swap the mint made, never sent again; E and G: the refused one and its retry; H: the made one and its retry, refused)
        ok(st.swaps === swaps && bal === left && token === wantToken && openSwapsOf(H) === 0 && !books.length && (!shown || r.shown === shown)
             && spentHere === 0 && pile.length > 0,
           'P ' + name + ': ' + (!lockIt ? 'its outputs restored from its counters, nothing sent, never sent again' : makes ? 'the made locked send never paid twice, and found' : 'set out again and made once')
             + (shown ? ', shown as one that may have gone through' : '') + ' (' + left + ' left)',
           JSON.stringify({ r, st, before, bal, token, open: openSwapsOf(H), pile: pile.length, spentHere, books: books.join(' | ').slice(0, 100) }));
      }
    }
    ok(lost.length === 0 && cases === 36, 'P the made copy answered 408 or 425, the other refused as spent, signed, outputs pending or issued (' + cases + ' cases: plain send, locked send, a Lightning claim, in both orders): the money found, nothing lost, the books off by 0',
       lost.slice(0, 4).join(' | '));
  }

  /* ---- N: defence in depth (review of 45fd4c4f): a claim the mint did, answered with a refusal of its own (its ranges taken off its
   * record), is not dropped by the sweep as ISSUED with no outputs: every range its claims ever reserved is restored first ------------ */
  {
    hush();
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const inv = await R.W.invoice(600, '');
    await H.W.pay(inv.bolt11).then(null, () => null);
    let n = 0;
    R.hold = (m, at, reply) => {
      if (!(String(m.method).toUpperCase() === 'POST' && /\/v1\/mint\/bolt11$/.test(new URL(m.url).pathname)) || n >= 1) return false;
      n += 1;
      at.handle(m);
      setTimeout(() => reply('400\n{"detail":"Token could not be verified","code":10003}'), 10);
      return true;
    };
    await R.W.claim(inv.hash).then(null, () => null);
    R.hold = null;
    const rec = (JSON.parse(R.window.localStorage.getItem('foxy.cashu.quotes') || '[]').filter((q) => q && q.quote === inv.hash)[0]) || {};
    await recover(R);
    loud();
    ok(n === 1 && (await R.W.balanceSats()) === 600, 'N a claim the mint did, answered with its own refusal (its ranges off its record): the sweep restores every range it ever reserved, 600 found, not dropped',
       JSON.stringify({ n, outputs: (rec.outputs || []).length, ever: (rec.outputsEver || []).length, bal: await R.W.balanceSats() }));
    booksGood('N', R, H);
  }

  /* ---- O: counters behind the mint, and a claim made and answered with its own refusal (re-review of caf44f4e): the range the mint
   * refused as signed already (another claim's, whose pieces were handed on as a token) is never credited; the claim's own, once -- */
  {
    hush();
    const H = await funded({}, 9000);
    const R = await funded({ sharedMint: H.mint, words: OTHER_WORDS }, 0);
    const snap = () => new Map([...R.phone.counters].map(([k, v]) => [k, new Map(v)]));
    const back = (m) => { R.phone.counters.clear(); m.forEach((v, k) => R.phone.counters.set(k, new Map(v))); };
    // an earlier claim of 600 (range X), its pieces then handed on whole as a token: unspent, and held nowhere here
    const inv1 = await R.W.invoice(600, '');
    await H.W.pay(inv1.bolt11).then(null, () => null);
    const before = snap();
    await R.W.claim(inv1.hash).then(null, () => null);
    const token = await R.W.sendToken(600).then((x) => x, (e) => ({ err: e.message }));
    const away = await R.W.balanceSats();
    // the phone's counters set back behind the mint: the next claim reserves X again, is refused 10002, and is sent again on Y
    back(before);
    const inv2 = await R.W.invoice(600, '');
    await H.W.pay(inv2.bolt11).then(null, () => null);
    let n = 0, refusedSigned = false;
    R.hold = (m, at, reply) => {
      if (!(String(m.method).toUpperCase() === 'POST' && /\/v1\/mint\/bolt11$/.test(new URL(m.url).pathname))) return false;
      n += 1;
      const text = at.handle(m);
      if (/10002/.test(String(text))) { refusedSigned = true; setTimeout(() => reply(text), 5); return true; }
      // Y: made, and answered with a refusal of its own (its range taken off the record)
      setTimeout(() => reply('400\n{"detail":"Token could not be verified","code":10003}'), 5);
      return true;
    };
    await R.W.claim(inv2.hash).then(null, () => null);
    R.hold = null;
    await recover(R);
    loud();
    ok(!token.err && away === 0 && refusedSigned && n >= 2 && (await R.W.balanceSats()) === 600,
       'O counters behind the mint: the range refused as signed already (another claim\u2019s pieces, handed on) is never credited; the claim\u2019s own 600, once',
       JSON.stringify({ token: !token.err, away, refusedSigned, n, bal: await R.W.balanceSats() }));
  }

  await sectionW(G_PUB);

  // T: timings, one Bluetooth pay's swap and one Lightning receive's claim
  {
    let a = 31 >>> 0;
    const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const q = (xs, k) => { const v = xs.slice().sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(k * (v.length - 1) + 0.5))]; };
    const model = (c, re, times) => {
      const speed = new Map();
      c.hold = (m, at, reply) => {
        if (!(String(m.method).toUpperCase() === 'POST' && re.test(new URL(m.url).pathname))) return false;
        if (!speed.has(m.circuit)) speed.set(m.circuit, rnd() < 0.25 ? 300 + rnd() * 300 : 60 + rnd() * 100);
        /* (the circuit's delay alone is what is timed: the stand-in mint signs on this one thread, and at a tenth of real time its
         * signing of a locked send's outputs would be counted as network ten times over; review of 163873e5) */
        const ms = speed.get(m.circuit);
        setTimeout(() => { const text = at.handle(m); setTimeout(() => { if (/^200\n/.test(String(text))) times.push(ms); reply(text); }, ms / 2); }, ms / 2);
        return true;
      };
    };
    const run = async (kind, raceOff) => {
      const out = [];
      for (let i = 0; i < (Number(process.env.FOXY_T_RUNS) || 40); i++) {
        hush();
        const H = await funded({ spare: true }, 9000);
        H.W._raceOff = !!raceOff;
        let R = null, inv = null;
        if (kind === 'receive') { R = await funded({ sharedMint: H.mint, words: OTHER_WORDS, spare: true }, 0); R.W._raceOff = !!raceOff; inv = await R.W.invoice(500, ''); await H.W.pay(inv.bolt11).then(null, () => null); }
        const c = kind === 'receive' ? R : H;
        await ready(c);
        const got = [];
        model(c, kind === 'receive' ? /\/v1\/mint\/bolt11$/ : /\/v1\/swap$/, got);
        if (kind === 'receive') await R.W.claim(inv.hash, undefined, { now: true }).then(null, () => null);
        else await H.W.sendToken(400, { lockTo: G_PUB }).then(null, () => null);
        c.hold = null;
        loud();
        if (process.env.FOXY_T_TRACE) quiet('trace ' + kind + (raceOff ? ' off' : ' on') + ' got ' + JSON.stringify(got.map(Math.round)) + ' sent ' + c.circuits.filter((x) => /\/v1\/(swap|mint\/bolt11)$/.test(x.path)).length);
        if (got.length) out.push(Math.min(...got) * 10);
      }
      return out;
    };
    for (const kind of ['tap', 'receive']) {
      const off = await run(kind, true), on = await run(kind, false);
      const name = kind === 'tap' ? 'one Bluetooth pay’s swap' : 'one Lightning receive’s claim';
      console.log('note  ' + name + ', a quarter of circuits slow, real time: before median ' + Math.round(q(off, 0.5)) + ' ms p95 ' + Math.round(q(off, 0.95))
        + ' ms; after median ' + Math.round(q(on, 0.5)) + ' ms p95 ' + Math.round(q(on, 0.95)) + ' ms (' + off.length + '/' + on.length + ' runs)');
      ok(off.length === (Number(process.env.FOXY_T_RUNS) || 40) && on.length === off.length && q(on, 0.95) < q(off, 0.95), 'T ' + name + ': the p95 lower raced', Math.round(q(off, 0.95)) + ' -> ' + Math.round(q(on, 0.95)));
    }
  }

  console.log(failed ? failed + ' failed' : 'all pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { loud(); console.error(e); process.exit(1); });

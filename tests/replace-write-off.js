'use strict';
/* replace-write-off.js — Seed Replace past a cashier's payment at a mint gone for good (build/wallet/98a-replace-write-off.js).
 *
 *     node tests/replace-write-off.js
 *
 * The real wallet on the phone's stand-in (harness.js nativePhone) and a fake mint that answers, with a second mint
 * that never does. A cashier's payment kept for later at that second mint holds Replace (`settling`). The write-off is
 * offered only when nothing else holds the seed and that mint has been silent a fortnight and is silent again when asked
 * now; it writes off only the rows the person was shown; Replace then goes through, the rows are kept in the written-off
 * store and in history; a No on the phone's Replace alert leaves every row where it was.
 *
 * Where a row is, is decided by the words in use (review R1): the page killed at the phone's alert, after the phone wrote,
 * or at any write in between, comes back with each row in exactly one place, the inbox while the old words are the phone's
 * and the written-off store once they are not, and history counting it once at most. And the way back the screen promises
 * (R2) is run with real money: kept words take the payment in once the mint answers again; replaced words put back on the
 * phone bring it home and take it in.
 *
 * What it runs: the wallet's settlingHolds, refuseWhileSettling, adoptCandidate (adoptNow, maybeSaved, mayBeSaved), seedReady,
 * tillDrain (tillDrainNow), tillCatchUp, storageReport, and all of 98a-replace-write-off.js (writtenOffList, writeOffSwapsOf,
 * tillTakeSwap, writeOffTaken, writeOffSwapFound, writeOffSeedPrint, writeOffHeld, writeOffSilentSince, writeOffProbe,
 * writeOffProbed, writeOffRoomFor, writeOffPlan, writeOffRefusal, writeOffForReplace (each row's silentSince), writeOffForget,
 * writeOffHash, writeOffSwapBack, writeOffFinish,
 * writeOffPutBack, writeOffPending, writeOffLookedAt, writeOffReconcile, writeOffReconciling, writeOffUnsettled,
 * writeOffBusy, adoptPastSettling, WRITTEN_OFF_KEY, WRITE_OFF_SILENT_MS, WRITE_OFF_PROBE_MS, WRITE_OFF_PROBED_FOR_MS,
 * WRITTEN_OFF_BYTES_MAX, WRITE_OFF_SEED_TAG); the app's adoptRestoreWriteOff and adoptRestoreMint, storageFullCard, and
 * renderRestore's woMints, woSeveral, rsConfirmCancel, rsNoWriteOff, rsWriteOffLead, rsWriteOffLines, rsWriteOffTail,
 * rsWriteOffCta and rsWriteOffGo. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadReal, fakeMint, nativePhone, tillSaleKey, noBooks } = require('./harness');

const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const OTHER = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const PAYER = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
const MINT = 'https://m.test';
const DEAD = 'https://dead.test';
// a real fake mint that a test can make go silent, for the money taken back in the end
const TILLM = 'https://tillm.test';
const DAY = 86400000;
const SETTLING = 'A payment or swap is still settling. Wait for it to finish before replacing the seed.';
const PASS = 'aaaaaaaaaaaaaaaa';
const KEY = PASS + ':fp1';
const WO = 'foxy.replace.writtenoff';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  if (!good || process.env.FOXY_VERBOSE) console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ': ' + detail : ''));
  if (good) passed += 1; else failed += 1;
};
const threw = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };

/* A page on a phone, connected to nothing yet. `o.words` (or `o.phone`), `o.storage` (a relaunch's copy), `o.real`: the
 * shared fake mints. `ctx.dead.answers` makes DEAD answer; `ctx.dead.down` makes TILLM silent. `ctx.adoptFate`:
 * 'unsaved' answers seedAdopt with an error the page does not know and the phone writes nothing; 'saved' lets the phone
 * write the words and answers the same error. `ctx.afterAdopt(words)`: called once the phone has answered seedAdopt,
 * before the page hears it. `ctx.phoneSilent`: the phone answers no p2pkPubkeys. `o.real`: the fake mints of one real-money
 * scenario ({ main, till }, made by its first page), shared by its pages as one mint is by every phone, and by no other
 * scenario's: two phones on the same words at one mint would find each other's money. */
function page(o) {
  o = o || {};
  const phone = o.phone || nativePhone({ words: o.words || WORDS });
  const dead = o.dead || { answers: false, down: false, asked: 0 };
  let mint = null;
  const answer = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    storage: o.storage,
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const origin = new URL(m.url).origin;
        if (origin === DEAD) {
          dead.asked += 1;
          // `answerAt`: answers from that ask on (the yes's second or third ask, N3)
          return (dead.answers || (dead.answerAt && dead.asked >= dead.answerAt)) ? answer(w, m.id, '200\n{"name":"back"}') : answer(w, m.id, null, 'mintRequest did not answer.');
        }
        if (origin === TILLM) {
          if (dead.down) { dead.asked += 1; return answer(w, m.id, null, 'mintRequest did not answer.'); }
          return answer(w, m.id, o.real.till.handle(m));
        }
        return answer(w, m.id, (o.real ? o.real.main : mint).handle(m));
      }
      // the till's side of the phone (FoxyBridge+Till.swift), as tests/till-wallet.js stands it in
      if (m.action === 'tillKeyMake') return answer(w, m.id, 'nprofile1' + 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.repeat(2));
      if (m.action === 'tillKeyDrop' || m.action === 'tillInboxClose') return answer(w, m.id, 'ok');
      if (m.action === 'tillInboxOpen') return answer(w, m.id, String((m.ids || []).length));
      if (m.action === 'p2pkPubkeys' && ctx.phoneSilent) return answer(w, m.id, null, 'The phone did not answer.');
      if (m.action === 'seedAdopt' && ctx.adoptFate === 'unsaved') return answer(w, m.id, null, 'seedAdopt timed out');
      const got = phone.answer(w, m);
      if (!got) return answer(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => {
        if (m.action === 'seedAdopt') {
          if (ctx.afterAdopt) ctx.afterAdopt(phone.keychain.words);
          if (ctx.adoptFate === 'saved') return answer(w, m.id, null, 'seedAdopt timed out');
        }
        answer(w, m.id, r[0], r[1]);
      });
    },
    before: (w) => {
      phone.attach(w);
      if (o.real) {
        if (!o.real.main) o.real.main = fakeMint(w, { p2pk: true });
        if (!o.real.till) o.real.till = fakeMint(w, { p2pk: true, fill: 9, quoteFrom: 50000 });
      } else {
        mint = fakeMint(w, {});
      }
    },
  });
  // the yes's three asks of a mint a few milliseconds apart, not seconds (N3)
  if (ctx.W._writeOffAskGap) ctx.W._writeOffAskGap(o.gap == null ? 5 : o.gap);
  return Object.assign(ctx, { phone, dead });
}

// everything the page holds, as a relaunch is given it
function dump(P) {
  const out = {};
  for (let i = 0; i < P.storage.length; i++) { const k = P.storage.key(i); out[k] = P.storage.getItem(k); }
  return out;
}
const read = (P, k, d) => { try { const v = JSON.parse(P.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const inboxKeys = (P) => read(P, 'foxy.till.inbox', []).map((r) => r.key);
const woRows = (P) => read(P, WO, []).reduce((a, r) => a.concat((r.rows || []).map((x) => Object.assign({ state: r.state }, x))), []);
const woLog = (P, key) => read(P, 'foxy.cashu.log', []).filter((t) => t && t.writtenOff && (!key || t.hash === 'writeoff-' + key));

/* A cashier's payment kept for later at DEAD, of a code of this phone's, and the mint's record silent `days`. `take`: and
 * a try to take it that DEAD never answered, as a drain with a route leaves one (a receive swap's record with the till's
 * `till`, for the same sale). */
const SALE_N = '5a'.repeat(16);
const TAKE = 'receive-1-dead';
/* The code ran out nine days ago, so it can no longer be paid by (a code that can refuses Replace: review 2, P1). Its lock
 * row is this phone's words' key at index 7, as the phone derives it. */
function lockRowOf(P, i) {
  const got = P.phone.answer(P.window, { action: 'p2pkPubkeys', start: i, count: 1, id: 'lock-row' });
  return { i, pub: JSON.parse(got[0]).pubkeys[0], at: Date.now() };
}
function holdAtDead(P, days, amount, extra, take) {
  P.storage.setItem('foxy.till.passes', JSON.stringify([{ id: PASS, lock: '02' + 'ab'.repeat(32),
    to: 'nprofile1' + 'q'.repeat(40), exp: Math.floor((Date.now() - 9 * DAY) / 1000), mint: DEAD }]));
  const locks = read(P, 'foxy.req.lockkeys', {});
  locks['till-' + PASS] = lockRowOf(P, 7);
  P.storage.setItem('foxy.req.lockkeys', JSON.stringify(locks));
  const body = JSON.stringify(Object.assign({ mint: DEAD, unit: 'sat', proofs: [{ id: '00ad268c4d1f5826', amount: amount || 2100, secret: 's1', C: '02' + 'cd'.repeat(32) }] },
    take ? { n: SALE_N } : {}));
  const rows = [{ key: KEY, pass: PASS, body: body, at: Date.now() - days * DAY }].concat(extra || []);
  P.storage.setItem('foxy.till.inbox', JSON.stringify(rows));
  if (take) {
    P.storage.setItem('foxy.cashu.swaps', JSON.stringify([{ id: TAKE, kind: 'receive', mint: DEAD, unit: 'sat', at: Math.floor(Date.now() / 1000) - 3600,
      amount: amount || 2100, outputs: [{ keysetId: '00ad268c4d1f5826', start: 0, count: 3 }], expect: amount || 2100, entry: 'token-dead-1',
      till: { pass: PASS, notSale: false, tip: 0, base: 0, sum: amount || 2100, at: 0, n: SALE_N, arrived: Date.now() - days * DAY, across: null } }]));
  }
  silent(P, DEAD, days);
}
const swapIds = (P) => read(P, 'foxy.cashu.swaps', []).map((s) => s.id);
const woSwaps = (P) => read(P, WO, []).reduce((a, r) => a.concat((r.swaps || []).map((s) => Object.assign({ state: r.state }, s))), []);
function silent(P, mint, days) {
  const first = Date.now() - days * DAY;
  const all = read(P, 'foxy.mint.health', {});
  all[mint] = { lastOk: first - DAY, failures: 6, firstFailAt: first, lastFailAt: Date.now() - 3600000 };
  P.storage.setItem('foxy.mint.health', JSON.stringify(all));
}

// Tor shown carrying other traffic: up, and the price answered a moment ago (98-mint-health.js `torCarrying`)
function torUp(W) { W._privacy({ tor: 'up', everUp: true }); W._rateAt = Date.now(); }

async function ready(o) {
  const P = page(o);
  await P.W.seedReady();
  await P.W.connect(MINT);
  await P.W.claim((await P.W.invoice(64, '')).hash);
  P.phone.hooks.enter = () => OTHER;
  const other = await P.W.enterSeedNative();
  const rows = await P.W.scanSeed({ candidate: other }, [MINT]);
  torUp(P.W);
  return Object.assign(P, { other, rows });
}

// a page on what P holds now, on a phone holding `words`: the relaunch after a kill
async function relaunch(items, words) {
  const R = page({ words, storage: items });
  await R.W.seedReady();
  await R.W._writeOffReconcile();
  torUp(R.W);
  return R;
}

// and a take, where there is one: in the swaps' records alone under the old words, written off alone under any other
function oneTake(R, id, oldWords, label) {
  const inSwaps = swapIds(R).filter((x) => x === id).length;
  const inStore = woSwaps(R).filter((s) => s.id === id);
  const where = inSwaps + ' in the swaps’ records, ' + inStore.length + ' written off (' + inStore.map((s) => s.state).join(',') + ')';
  if (oldWords) ok(inSwaps === 1 && inStore.length === 0, label + ': the take is in the swaps’ records alone', where);
  else ok(inSwaps === 0 && inStore.length === 1 && inStore[0].state === 'written off', label + ': the take is written off alone', where);
}

/* Each row in exactly one place, and the place the words in use say: the inbox under the words written off under, the
 * written-off store under any other; history counting it once at most, and only when written off. */
function onePlace(R, key, oldWords, label) {
  const inInbox = inboxKeys(R).filter((k) => k === key).length;
  const inStore = woRows(R).filter((x) => x.key === key);
  const logs = woLog(R, key).length;
  const where = inInbox + ' in the inbox, ' + inStore.length + ' written off (' + inStore.map((x) => x.state).join(',') + '), '
    + logs + ' in history';
  if (oldWords) {
    ok(inInbox === 1 && inStore.length === 0 && logs === 0, label + ': the old words still the phone’s, the row is in the inbox alone', where);
  } else {
    ok(inInbox === 0 && inStore.length === 1 && inStore[0].state === 'written off' && logs === 1,
      label + ': the words replaced, the row is written off alone, and once in history', where);
  }
}

(async () => {
  {
    const P = await ready();
    holdAtDead(P, 15);
    const plan = await P.W.replaceWriteOffPlan();
    ok(!!plan && plan.mints.length === 1 && plan.mints[0].host === 'dead.test' && plan.mints[0].amount === 2100 && plan.mints[0].unit === 'sat'
      && plan.mints[0].unchecked === 0,
      'a cashier payment at a mint silent fifteen days, and silent again now: the write-off is offered, by mint and amount', JSON.stringify(plan));
    ok(P.dead.asked >= 1, 'the mint was asked again before anything was offered', String(P.dead.asked));
    ok(!!plan && plan.keys.length === 1 && plan.keys[0] === KEY, 'the plan names the row it would write off', JSON.stringify(plan && plan.keys));

    // the plain Replace is still refused, as before
    const plain = await threw(() => P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true }));
    ok(!!plain && plain.message === SETTLING && plain.foxySettling === true, 'without the yes, Replace is still refused as settling', plain && plain.message);
    ok(P.phone.keychain.words === WORDS, 'and the seed is the same');

    // a yes for other rows than those held: refused, nothing written off
    const wrong = await threw(() => P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: ['someone-else'] }));
    ok(!!wrong && wrong.message === SETTLING, 'a yes for rows the person was not shown writes nothing off', wrong && wrong.message);
    ok(inboxKeys(P).length === 1 && P.W.writtenOff().length === 0, 'and the row is still in the inbox');

    // the phone's Replace alert answered No: every row where it was, and no record
    let atAlert = null;
    P.phone.hooks.adopt = () => { atAlert = { inbox: inboxKeys(P), wo: read(P, WO, []) }; return false; };
    const no = await threw(() => P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: plan.keys }));
    ok(!!no && P.phone.keychain.words === WORDS, 'a No on the phone\'s Replace alert replaces nothing', no && no.message);
    ok(!!atAlert && atAlert.inbox.length === 1 && atAlert.wo.length === 1 && atAlert.wo[0].state === 'replacing'
      && !!atAlert.wo[0].locks && !!atAlert.wo[0].locks['till-' + PASS] && atAlert.wo[0].locks['till-' + PASS].i === 7 && atAlert.wo[0].rows.length === 1,
      'while the phone asks, the row stays in the inbox, and the record keeps its code\u2019s lock row, by which the phone says whose words it is (N1)',
      JSON.stringify(atAlert && { inbox: atAlert.inbox, state: atAlert.wo[0] && atAlert.wo[0].state, locks: atAlert.wo[0] && atAlert.wo[0].locks }));
    ok(atAlert && JSON.stringify(atAlert.wo).indexOf('abandon') < 0, 'the record holds no word of the seed');
    ok(inboxKeys(P).length === 1 && P.W.writtenOff().length === 0,
      'after the No the row is in the inbox, with no record of a write-off', inboxKeys(P).length + ' / ' + JSON.stringify(P.W.writtenOff()));
    P.phone.hooks.adopt = null;

    // the yes: asked afresh at the yes (R3), and once more after the phone's alert
    const before = P.dead.asked;
    let askedAtAlert = -1;
    P.phone.hooks.adopt = () => { askedAtAlert = P.dead.asked; return true; };
    await P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: plan.keys });
    P.phone.hooks.adopt = null;
    ok(askedAtAlert > before, 'R3: the yes asks the mint afresh, though the offer asked it a moment ago', before + ' -> ' + askedAtAlert);
    ok(P.dead.asked > askedAtAlert, 'R3: and the mint is asked once more after the phone’s alert, before the row leaves', askedAtAlert + ' -> ' + P.dead.asked);
    ok(P.phone.keychain.words === OTHER, 'with the yes, Replace goes through');
    ok(inboxKeys(P).length === 0, 'the row is out of the inbox');
    const kept = P.W.writtenOff();
    const r0 = kept[0] && kept[0].rows && kept[0].rows[0];
    ok(kept.length === 1 && kept[0].state === 'written off' && !!r0 && r0.mint === DEAD && r0.amount === 2100
      && JSON.parse(r0.row.body).proofs[0].secret === 's1' && kept[0].passes.length === 1 && kept[0].passes[0].id === PASS && !kept[0].answeredAfter,
      'the written-off store keeps the row whole, its pieces and its cashier code', JSON.stringify(kept).slice(0, 400));
    const entry = woLog(P)[0];
    ok(woLog(P).length === 1 && !!entry && entry.failed === true && entry.sats === 2100 && entry.mint === DEAD && entry.dir === 'in',
      'history has the write-off once, as a failed row outside the sums', JSON.stringify(entry));
    // looked at again (a later drain, a relaunch on the new words): nothing moves
    await P.W._writeOffReconcile();
    ok(inboxKeys(P).length === 0 && P.W.writtenOff().length === 1 && woLog(P).length === 1, 'looked at again under the new words, nothing moves');
    const R = await relaunch(dump(P), OTHER);
    onePlace(R, KEY, false, 'a relaunch on the new words');
    const rep = R.W.storageReport();
    ok(rep.writtenOff > 0 && rep.writtenOff >= String(R.storage.getItem(WO)).length, 'R7: the storage report names the written-off store', String(rep.writtenOff));
  }
  {
    // R1, the reviewer's first proof: Foxy killed while the phone's Replace alert is up
    const P = await ready();
    holdAtDead(P, 15);
    const plan = await P.W.replaceWriteOffPlan();
    let items = null;
    P.phone.hooks.adopt = () => { items = dump(P); return false; };
    await threw(() => P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: plan.keys }));
    ok(!!items && JSON.parse(items[WO])[0].state === 'replacing', '(set-up) killed at the alert, a record is replacing');
    const R = await relaunch(items, WORDS);
    onePlace(R, KEY, true, 'R1: killed at the alert, then relaunched');
    ok(R.W.writtenOff().length === 0, 'and the record is gone', JSON.stringify(R.W.writtenOff()));
    const again = await R.W.replaceWriteOffPlan();
    ok(!!again && again.keys[0] === KEY, 'and the row holds Replace again, offered again', JSON.stringify(again));
    // killed at the alert, the phone answering yes and writing the words as the page died
    const S = await relaunch(items, OTHER);
    onePlace(S, KEY, false, 'R1: killed at the alert as the phone wrote the new words, then relaunched');
  }
  {
    // R1, the reviewer's second proof: seedAdopt answered with an error the page does not know, the words not written
    const P = await ready();
    holdAtDead(P, 15);
    const plan = await P.W.replaceWriteOffPlan();
    P.adoptFate = 'unsaved';
    const e = await threw(() => P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: plan.keys }));
    P.adoptFate = null;
    ok(!!e && /may have been saved/.test(e.message) && P.phone.keychain.words === WORDS, '(set-up) an answer the page cannot read, the words not written', e && e.message);
    onePlace(P, KEY, true, 'R1: seedAdopt timed out, the words kept');
    // the mint back: the yes asks it afresh and is refused, though the offer a moment ago still stands (R3)
    P.dead.answers = true;
    const yes = await threw(() => P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: plan.keys }));
    ok(!!yes && yes.message === SETTLING && P.phone.keychain.words === WORDS && inboxKeys(P).length === 1 && P.W.writtenOff().length === 0,
      'the mint back, a yes is refused, and nothing is written off', yes && yes.message);
  }
  {
    // the same error, and the phone did write the words: the words decide
    const P = await ready();
    holdAtDead(P, 15);
    const plan = await P.W.replaceWriteOffPlan();
    P.adoptFate = 'saved';
    const e = await threw(() => P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: plan.keys }));
    P.adoptFate = null;
    ok(!!e && P.phone.keychain.words === OTHER, '(set-up) an answer the page cannot read, the words written', e && e.message);
    onePlace(P, KEY, false, 'R1: seedAdopt timed out, the words replaced');
  }
  {
    /* a relaunch at every write the yes makes, the phone holding the words it held then: the row and its unanswered take each
     * in one place (R1, R7) */
    const P = await ready();
    holdAtDead(P, 15, 2100, null, true);
    const plan = await P.W.replaceWriteOffPlan();
    ok(!!plan && plan.keys.length === 2 && plan.keys.indexOf('swap:' + TAKE) >= 0 && plan.mints[0].amount === 2100,
      '(set-up) the row and its take are offered, the money counted once', JSON.stringify(plan));
    const points = [{ at: 'before the yes', words: P.phone.keychain.words, items: dump(P) }];
    const S = P.window.FoxyStore;
    const set0 = S.setItem, rm0 = S.removeItem;
    let on = true;
    S.setItem = function (k) { const r = set0.apply(S, arguments); if (on) points.push({ at: 'after writing ' + k, words: P.phone.keychain.words, items: dump(P) }); return r; };
    S.removeItem = function (k) { const r = rm0.apply(S, arguments); if (on) points.push({ at: 'after removing ' + k, words: P.phone.keychain.words, items: dump(P) }); return r; };
    // and the moment the phone has written the words, before the page hears of it
    P.afterAdopt = (words) => points.push({ at: 'the phone wrote, the page not told', words, items: dump(P) });
    await P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: plan.keys });
    on = false;
    S.setItem = set0; S.removeItem = rm0; P.afterAdopt = null;
    ok(points.length >= 6, '(set-up) the yes was cut at ' + points.length + ' points', points.map((p) => p.at).join('; '));
    let bad = 0;
    for (const pt of points) {
      const R = await relaunch(pt.items, pt.words);
      const before = failed;
      onePlace(R, KEY, pt.words === WORDS, 'killed ' + pt.at);
      oneTake(R, TAKE, pt.words === WORDS, 'killed ' + pt.at);
      // and looked at again: nothing moves twice
      await R.W._writeOffReconcile();
      onePlace(R, KEY, pt.words === WORDS, 'killed ' + pt.at + ', looked at twice');
      oneTake(R, TAKE, pt.words === WORDS, 'killed ' + pt.at + ', looked at twice');
      ok(read(R, WO, []).length <= 1, 'killed ' + pt.at + ': one record at most', String(read(R, WO, []).length));
      if (failed > before) bad += 1;
    }
    ok(bad === 0, 'R1: killed at each of ' + points.length + ' points, no row is lost and none is counted twice', bad + ' points wrong');
  }
  {
    // the phone not saying which words it has: nothing moves, nothing more is offered, and the drain leaves the row alone
    const P = await ready();
    holdAtDead(P, 15);
    const plan = await P.W.replaceWriteOffPlan();
    let items = null;
    P.phone.hooks.adopt = () => { items = dump(P); return false; };
    await threw(() => P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: plan.keys }));
    const R = page({ words: WORDS, storage: items });
    R.phoneSilent = true;
    await R.W.seedReady();
    ok((await R.W._writeOffReconcile()) === 0 && R.W.writtenOff().length === 1 && R.W.writtenOff()[0].state === 'replacing' && inboxKeys(R).length === 1,
      'the phone not saying which words it has: the record and the row stay as they are', JSON.stringify(R.W.writtenOff().map((r) => r.state)));
    torUp(R.W);
    ok(await R.W.replaceWriteOffPlan() === null, 'and nothing more is offered until it says');
    R.phoneSilent = false;
    await R.W._writeOffReconcile();
    onePlace(R, KEY, true, 'once the phone says');
  }
  {
    // R3: the mint answers after the phone's alert, the words replaced: noted on the record, kept for those words
    const P = await ready();
    holdAtDead(P, 15);
    const plan = await P.W.replaceWriteOffPlan();
    P.phone.hooks.adopt = () => { P.dead.answers = true; return true; };
    await P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: plan.keys });
    const rec = P.W.writtenOff()[0];
    ok(P.phone.keychain.words === OTHER && !!rec && rec.state === 'written off' && !!rec.answeredAfter && rec.answeredAfter.mints[0] === DEAD,
      'R3: a mint that answers after the phone replaced the words is noted on the record, kept for the replaced words', JSON.stringify(rec && rec.answeredAfter));
    // R3: the yes refused when the mint answers at the yes itself, with the offer a moment old
    const Q = await ready();
    holdAtDead(Q, 15);
    const plan2 = await Q.W.replaceWriteOffPlan();
    Q.dead.answers = true;
    const e = await threw(() => Q.W.adoptScan(Q.rows, { candidate: Q.other, overwrite: true, writeOff: plan2.keys }));
    ok(!!e && e.message === SETTLING && Q.phone.keychain.words === WORDS && Q.W.writtenOff().length === 0 && inboxKeys(Q).length === 1,
      'R3: a mint that answers at the yes, the offer a moment old: nothing is written off, nothing replaced', e && e.message);
  }
  {
    // a row Foxy could not check (kept before the mint's keys could check it): named apart, counted in no amount, not in history
    const P = await ready();
    const odd = { key: PASS + ':fp2', pass: PASS, unchecked: true, at: Date.now() - 15 * DAY,
      body: JSON.stringify({ mint: DEAD, unit: 'sat', proofs: [{ id: '00ad268c4d1f5826', amount: 999999, secret: 's2', C: '02' + 'ef'.repeat(32) }] }) };
    holdAtDead(P, 15, 2100, [odd]);
    /* An unchecked row holds Replace only while its code can be paid by (`tillInboxHolding`), and such a code refuses Replace
     * itself (P1): past it, the row holds nothing and is neither offered nor counted. */
    const plan = await P.W.replaceWriteOffPlan();
    ok(!!plan && plan.mints.length === 1 && plan.mints[0].amount === 2100 && plan.mints[0].count === 1 && plan.mints[0].unchecked === 0 && plan.keys.length === 1,
      'a payment Foxy could not check, its code past its week: it holds nothing, and is neither offered nor counted', JSON.stringify(plan && plan.mints));
    await P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: plan.keys });
    const rows = woRows(P);
    ok(rows.length === 1 && !rows[0].unchecked && woLog(P).length === 1 && woLog(P)[0].sats === 2100 && inboxKeys(P).indexOf(PASS + ':fp2') >= 0,
      'the checked one is written off, history has it alone; the unchecked one stays where it was', JSON.stringify(rows.map((x) => [x.key, x.unchecked])) + ' / ' + woLog(P).length);
  }
  {
    // a try to take it the mint never answered (every drain with a route leaves one): the same money, written off with its row
    const P = await ready();
    holdAtDead(P, 15, 2100, null, true);
    const plan = await P.W.replaceWriteOffPlan();
    ok(!!plan && plan.keys.length === 2 && plan.keys.indexOf(KEY) >= 0 && plan.keys.indexOf('swap:' + TAKE) >= 0
      && plan.mints.length === 1 && plan.mints[0].amount === 2100 && plan.mints[0].count === 1,
      'an unanswered take of the payment: offered with it, the same money counted once', JSON.stringify(plan));
    await P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: plan.keys });
    ok(P.phone.keychain.words === OTHER && inboxKeys(P).length === 0 && swapIds(P).length === 0 && woSwaps(P).length === 1 && woRows(P).length === 1
      && woLog(P).length === 1, 'the take leaves the swaps’ records with its row, kept with it; history counts the payment once',
      JSON.stringify({ swaps: swapIds(P), wo: woSwaps(P).map((s) => s.id), log: woLog(P).length }));
    // a take whose row is gone: a payment of its own
    const Q = await ready();
    holdAtDead(Q, 15, 2100, null, true);
    Q.storage.setItem('foxy.till.inbox', '[]');
    const plan2 = await Q.W.replaceWriteOffPlan();
    ok(!!plan2 && plan2.keys.length === 1 && plan2.keys[0] === 'swap:' + TAKE && plan2.mints[0].amount === 2100 && plan2.mints[0].count === 1,
      'an unanswered take with no row left: offered alone, as a payment of its own', JSON.stringify(plan2));
  }
  {
    // R7: the written-off store at its limit: nothing more is offered
    const P = await ready();
    holdAtDead(P, 15);
    P.storage.setItem(WO, JSON.stringify([{ id: 'wo-old', at: 1, state: 'written off', seed: 'f'.repeat(32), keys: ['x'],
      rows: [{ key: 'x', row: { key: 'x', pass: 'bbbbbbbbbbbbbbbb', body: 'y'.repeat(2 * 1024 * 1024) } }], passes: [], locks: {} }]));
    const full = await P.W.replaceWriteOffPlan();
    ok(!!full && full.full === true && full.keys.length === 0 && full.mints.length === 0,
      'R7, N4: the written-off store at its limit: nothing more is offered, and the plan says why', JSON.stringify(full));
    ok(JSON.parse(P.storage.getItem(WO)).length === 1, 'N4: and nothing kept there is deleted for room');
    const e = await threw(() => P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: [KEY] }));
    ok(!!e && e.message === SETTLING && P.phone.keychain.words === WORDS, 'N4: a yes given anyway is refused', e && e.message);
  }
  {
    // silent six days: not yet
    const P = await ready();
    holdAtDead(P, 6);
    ok(await P.W.replaceWriteOffPlan() === null, 'a mint silent six days: nothing offered');
  }
  {
    // the mint answers when asked now: its record clears, nothing offered
    const P = await ready();
    holdAtDead(P, 30);
    P.dead.answers = true;
    ok(await P.W.replaceWriteOffPlan() === null, 'a mint that answers when asked now: nothing offered');
    const rec = P.W.mintHealth(DEAD);
    ok(!rec || rec.failures === 0, 'and its record is cleared', JSON.stringify(rec));
  }
  {
    // Tor not shown carrying anything: no proof the mint is gone
    const P = await ready();
    holdAtDead(P, 30);
    P.W._privacy({ tor: 'starting', everUp: true });
    ok(await P.W.replaceWriteOffPlan() === null, 'Tor not up: nothing offered');
  }
  {
    // anything else holding the seed as well: a melt still routing
    const P = await ready();
    holdAtDead(P, 30);
    P.storage.setItem('foxy.cashu.melting', JSON.stringify([{ quote: 'm1', mint: MINT, proofs: [], amount: 1, at: 1 }]));
    ok(await P.W.replaceWriteOffPlan() === null, 'a melt still routing as well: nothing offered');
    const refused = await threw(() => P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: [KEY] }));
    ok(!!refused && refused.message === SETTLING && P.phone.keychain.words === WORDS, 'and a yes given anyway is refused', refused && refused.message);
  }
  {
    // money that can still be moved: a payment waiting to be swapped in
    const P = await ready();
    holdAtDead(P, 30);
    P.storage.setItem('foxy.req.unclaimed', JSON.stringify({ 'req-1': { token: 'cashuBwaiting', at: 1, sats: 9, mint: MINT } }));
    ok(await P.W.replaceWriteOffPlan() === null, 'a payment waiting to be swapped in as well: nothing offered');
  }
  {
    // a card's money (kept in the unclaimed store), even at the dead mint
    const P = await ready();
    holdAtDead(P, 30);
    P.storage.setItem('foxy.req.unclaimed', JSON.stringify({ 'card-1': { token: 'cashuBcard', at: 1, sats: 9, mint: DEAD, card: 'c1', cardKept: true } }));
    ok(await P.W.replaceWriteOffPlan() === null, 'money owed to a card, even at the silent mint: nothing offered');
  }
  {
    // a cashier payment at a mint that answers: the mint has no silent record
    const P = await ready();
    holdAtDead(P, 30);
    P.storage.removeItem('foxy.mint.health');
    ok(await P.W.replaceWriteOffPlan() === null, 'a cashier payment at a mint with no silence on record: nothing offered');
  }
  {
    // nothing holds the seed: nothing to offer, and Replace goes as ever
    const P = await ready();
    ok(await P.W.replaceWriteOffPlan() === null, 'nothing holding the seed: nothing offered');
  }

  /* ---- R2, with real money: the way back the screen promises ---------------------------------------------------------
   * A keeper on WORDS with a cashier code at TILLM, a real payment of 21 sats to one of its sales kept for later (no route
   * when it came), and TILLM silent for fifteen days. */
  async function realTill() {
    const real = {};
    const K = page({ words: WORDS, real });
    const Pay = page({ words: PAYER, real });
    noBooks(Pay, 'the payer only pays');
    await K.W.seedReady(); await Pay.W.seedReady();
    await K.W.connect(TILLM, { remember: true });
    ok((await K.W.primeLocks()) > 0, '(set-up) the keeper derived lock keys');
    const made = await K.W.tillPassMake();
    const pass = K.W.tillDecode(made.text);
    await Pay.W.connect(TILLM, { remember: true });
    await Pay.W.claim((await Pay.W.invoice(300, '')).hash);
    const n = crypto.randomBytes(16).toString('hex');
    const sent = await Pay.W.sendToken(21, { unit: 'sat', lockTo: tillSaleKey(pass.lock, n) });
    const proofs = JSON.parse(JSON.stringify(Pay.W.tokenInfo(sent.token).proofs, (k, v) => (typeof v === 'bigint' ? Number(v)
      : (v && typeof v === 'object' && typeof v.toNumber === 'function' && !Array.isArray(v) ? v.toNumber() : v))));
    const body = JSON.stringify({ id: 'till:' + pass.id + ':1', mint: TILLM, unit: 'sat', proofs, n });
    K.W._privacy({ tor: 'connecting', progress: 40, everUp: true });
    ok((await K.W._tillArrived(pass.id, body)) === 'kept', '(set-up) a real cashier payment, no route when it came: kept, checked');
    ok(read(K, 'foxy.till.inbox', []).length === 1 && !read(K, 'foxy.till.inbox', [])[0].unchecked, '(set-up) in the inbox, checked');
    // the code runs out and its week after goes by (a code that can still be paid by refuses Replace: P1)
    const passes0 = read(K, 'foxy.till.passes', []);
    passes0.forEach((p) => { p.exp = Math.floor((Date.now() - 9 * DAY) / 1000); });
    K.storage.setItem('foxy.till.passes', JSON.stringify(passes0));
    // TILLM goes silent, and the keeper is back on its own mint with a route
    K.dead.down = true;
    torUp(K.W);
    await K.W.connect(MINT, { remember: true });
    await K.W.claim((await K.W.invoice(64, '')).hash);
    await K.W.tillListen(); await wait(50);
    ok(read(K, 'foxy.till.inbox', []).length === 1, '(set-up) TILLM silent: a drain leaves the payment kept');
    silent(K, TILLM, 15);
    K.phone.hooks.enter = () => OTHER;
    const other = await K.W.enterSeedNative();
    const rows = await K.W.scanSeed({ candidate: other }, [MINT]);
    torUp(K.W);
    const plan = await K.W.replaceWriteOffPlan();
    ok(read(K, 'foxy.cashu.swaps', []).some((x) => x.kind === 'receive' && x.till && x.mint === TILLM),
      '(set-up) the drain\u2019s try to take it left a swap\u2019s record TILLM never answered', JSON.stringify(read(K, 'foxy.cashu.swaps', [])).slice(0, 160));
    ok(!!plan && plan.mints.length === 1 && plan.mints[0].host === 'tillm.test' && plan.mints[0].amount === 21 && plan.mints[0].count === 1
      && plan.keys.length === 2 && plan.keys.some((k) => /^swap:/.test(k)),
      'TILLM silent fifteen days, a take of it unanswered: the write-off is offered for the 21 sats, counted once', JSON.stringify(plan));
    return { K, pass, plan, rows, other, real };
  }
  {
    /* B4-H08: a drain while the page's own Replace is in flight (the phone's alert up) holds the record's rows: it starts no
     * take of a row inside the `replacing` record. It held nothing while busy, and a take begun then was cut out of the record. */
    const { K, plan, rows, other } = await realTill();
    let at = -1;
    K.phone.hooks.adopt = () => { at = K.dead.asked; K.W.tillListen(); return false; };
    await threw(() => K.W.adoptScan(rows, { candidate: other, overwrite: true, writeOff: plan.keys }));
    await wait(150);
    ok(at >= 0 && K.dead.asked === at && read(K, 'foxy.till.inbox', []).length === 1,
      'B4-H08: a drain under the Replace alert starts no take of a row the write-off holds', 'TILLM asked ' + (K.dead.asked - at) + ' times');
  }
  {
    /* B4-H08 (review): the hold read at each row's turn. A record made while a drain takes its first row (here: the moment
     * the drain first asks the mint) holds a later row of that same drain: its take is not started. */
    const { K } = await realTill();
    let a0 = K.dead.asked;
    await K.W.tillListen(); await wait(100);
    const one = K.dead.asked - a0;
    const inbox = read(K, 'foxy.till.inbox', []);
    const b = JSON.parse(inbox[0].body);
    // the same pieces (a second delivery of them, as a relay can repeat one), under a key of its own
    delete b.id;
    const key2 = inbox[0].key + 'b';
    K.storage.setItem('foxy.till.inbox', JSON.stringify(inbox.concat([Object.assign({}, inbox[0], { key: key2, body: JSON.stringify(b) })])));
    let n = K.dead.asked, armed = true;
    Object.defineProperty(K.dead, 'asked', { configurable: true, get: () => n, set: (v) => {
      n = v;
      if (!armed) return;
      armed = false;
      K.storage.setItem(WO, JSON.stringify([{ id: 'wo-test', at: Date.now(), state: 'replacing', keys: [key2], rows: [], swaps: [], passes: [], locks: {} }]));
    } });
    a0 = n;
    await K.W.tillListen(); await wait(150);
    ok(one > 0 && n - a0 === one && read(K, 'foxy.till.inbox', []).length === 2,
      'B4-H08: a record made during a drain holds that drain\u2019s later row (the hold read at its turn)', 'one row asks ' + one + ', two rows asked ' + (n - a0));
  }
  {
    // kept words take it in once the mint answers: killed at the alert, relaunched on the old words, the mint back
    const { K, plan, rows, other, real } = await realTill();
    let items = null;
    K.phone.hooks.adopt = () => { items = dump(K); return false; };
    await threw(() => K.W.adoptScan(rows, { candidate: other, overwrite: true, writeOff: plan.keys }));
    // the same phone, its counters as they were: the page alone was killed
    const R = page({ phone: K.phone, storage: items, real, dead: { answers: false, down: false, asked: 0 } });
    await R.W.seedReady();
    await R.W._writeOffReconcile();
    ok(read(R, 'foxy.till.inbox', []).length === 1 && R.W.writtenOff().length === 0, 'R2: killed at the alert, the payment is back in the inbox on relaunch');
    torUp(R.W);
    await R.W.connect(MINT, { remember: true });
    await R.W.tillListen(); await wait(100);
    ok(R.W.balanceAt(TILLM) === 21 && read(R, 'foxy.till.inbox', []).length === 0,
      'R2: with the old words kept, the mint answering again, Foxy takes the 21 sats in', R.W.balanceAt(TILLM) + ' at tillm, inbox ' + read(R, 'foxy.till.inbox', []).length);
    await R.W.tillListen(); await wait(50);
    ok(R.W.balanceAt(TILLM) === 21 && woLog(R).length === 0, 'and once only', String(R.W.balanceAt(TILLM)));
  }
  {
    // replaced words: the money waits for the words it was written under; those put back on this phone bring it home
    const { K, pass, plan, rows, other } = await realTill();
    await K.W.adoptScan(rows, { candidate: other, overwrite: true, writeOff: plan.keys });
    ok(K.phone.keychain.words === OTHER && read(K, 'foxy.till.inbox', []).length === 0 && woRows(K).length === 1 && woLog(K).length === 1
      && !read(K, 'foxy.cashu.swaps', []).some((x) => x.till) && woSwaps(K).length === 1,
      'R2: replaced, the 21 sats are written off, the payment and its unanswered take', JSON.stringify(read(K, 'foxy.cashu.swaps', [])).slice(0, 120));
    // a week past the code's end: a prune lets the code and its lock row go, as it does any code with nothing kept
    const passes = read(K, 'foxy.till.passes', []);
    passes.forEach((p) => { p.exp = Math.floor((Date.now() - 9 * DAY) / 1000); });
    K.storage.setItem('foxy.till.passes', JSON.stringify(passes));
    await K.W.tillListen(); await wait(50);
    ok(read(K, 'foxy.till.passes', []).length === 0 && !read(K, 'foxy.req.lockkeys', {})['till-' + pass.id],
      '(set-up) the code and its lock row are pruned away', JSON.stringify(read(K, 'foxy.till.passes', [])).slice(0, 80));
    // the old words put back on this phone
    K.phone.hooks.enter = () => WORDS;
    const back = await K.W.enterSeedNative();
    const rows2 = await K.W.scanSeed({ candidate: back }, [MINT]);
    await K.W.adoptScan(rows2, { candidate: back, overwrite: true });
    ok(K.phone.keychain.words === WORDS, '(set-up) the old words are the phone’s again');
    K.dead.down = false;
    torUp(K.W);
    await K.W.connect(MINT, { remember: true });
    await K.W.tillListen(); await wait(100);
    ok(read(K, 'foxy.till.passes', []).some((p) => p.id === pass.id) && woRows(K).length === 0 && woLog(K).length === 0,
      'R2: the old words back, the payment comes home with its code, off the written-off store and out of history', JSON.stringify(read(K, WO, [])).slice(0, 120));
    await K.W.tillListen(); await wait(100);
    ok(K.W.balanceAt(TILLM) === 21 && read(K, 'foxy.till.inbox', []).length === 0,
      'R2: and the mint answering, Foxy takes the 21 sats in', K.W.balanceAt(TILLM) + ' at tillm, inbox ' + read(K, 'foxy.till.inbox', []).length);
    await K.W._writeOffReconcile(); await K.W.tillListen(); await wait(50);
    ok(K.W.balanceAt(TILLM) === 21, 'and once only', String(K.W.balanceAt(TILLM)));
  }

  /* ---- review 2: N1 and P1, a cashier code older than the words ----------------------------------------------------
   * A code made on WORDS outlives a Replace to OTHER (an older build let it, the code open). Its payments are WORDS' money:
   * OTHER cannot take them. They must not hold Replace, must not be offered as OTHER's to lose, must be kept and not tried,
   * and must be taken in once WORDS are this phone's again. */
  const setExp = (K, ms) => {
    const ps = read(K, 'foxy.till.passes', []);
    ps.forEach((p) => { p.exp = Math.floor(ms / 1000); });
    K.storage.setItem('foxy.till.passes', JSON.stringify(ps));
  };
  async function tillOn(words) {
    const real = {};
    const K = page({ words, real });
    await K.W.seedReady();
    await K.W.connect(TILLM, { remember: true });
    ok((await K.W.primeLocks()) > 0, '(set-up) the keeper derived lock keys');
    const made = await K.W.tillPassMake();
    return { K, real, pass: K.W.tillDecode(made.text), made };
  }
  async function replaceTo(K, words, mint) {
    // one candidate for each set of words, as a phone keeps only so many
    K.cands = K.cands || {};
    K.phone.hooks.enter = () => words;
    const cand = K.cands[words] || (K.cands[words] = await K.W.enterSeedNative());
    const rows = await K.W.scanSeed({ candidate: cand }, [mint]);
    return threw(() => K.W.adoptScan(rows, { candidate: cand, overwrite: true }));
  }
  async function payTill(real, pass, sats) {
    const Pay = page({ words: PAYER, real });
    noBooks(Pay, 'the payer only pays');
    await Pay.W.seedReady();
    await Pay.W.connect(TILLM, { remember: true });
    await Pay.W.claim((await Pay.W.invoice(300, '')).hash);
    const n = crypto.randomBytes(16).toString('hex');
    const sent = await Pay.W.sendToken(sats, { unit: 'sat', lockTo: tillSaleKey(pass.lock, n) });
    const proofs = JSON.parse(JSON.stringify(Pay.W.tokenInfo(sent.token).proofs, (k, v) => (typeof v === 'bigint' ? Number(v)
      : (v && typeof v === 'object' && typeof v.toNumber === 'function' && !Array.isArray(v) ? v.toNumber() : v))));
    return JSON.stringify({ id: 'till:' + pass.id + ':1', mint: TILLM, unit: 'sat', proofs, n });
  }
  {
    const { K, real, pass } = await tillOn(WORDS);
    const exp = read(K, 'foxy.till.passes', [])[0].exp * 1000;
    setExp(K, Date.now() - 9 * DAY);
    const e1 = await replaceTo(K, OTHER, TILLM);
    setExp(K, exp);
    ok(!e1 && K.phone.keychain.words === OTHER && read(K, 'foxy.till.passes', []).length === 1,
      '(set-up) WORDS replaced by OTHER with the code still listening, as an older build allowed', e1 && e1.message);
    const body = await payTill(real, pass, 21);
    torUp(K.W);
    await K.W.connect(TILLM, { remember: true });
    const got = await K.W._tillArrived(pass.id, body);
    const inbox = read(K, 'foxy.till.inbox', []);
    ok(got === 'kept' && inbox.length === 1 && inbox[0].otherWords === true && !read(K, 'foxy.cashu.swaps', []).some((s) => s.till)
      && K.W.balanceAt(TILLM) === 0,
      'P1.3: a payment by a code made on other words, the mint answering: kept, marked as waiting for other words, not tried',
      got + ' / ' + JSON.stringify(inbox.map((r) => r.otherWords)) + ' / swaps ' + read(K, 'foxy.cashu.swaps', []).length);
    await K.W.tillListen(); await wait(100);
    ok(read(K, 'foxy.till.inbox', []).length === 1 && !read(K, 'foxy.cashu.swaps', []).some((s) => s.till) && K.W.balanceAt(TILLM) === 0,
      'P1.3: and a drain leaves it alone, with no take begun', JSON.stringify(read(K, 'foxy.cashu.swaps', [])).slice(0, 120));
    // the code's week goes by, and TILLM falls silent for fifteen days
    setExp(K, Date.now() - 9 * DAY);
    K.dead.down = true;
    silent(K, TILLM, 15);
    torUp(K.W);
    ok(await K.W.replaceWriteOffPlan() === null,
      'N1: under OTHER, a payment locked to WORDS is not offered as OTHER’s to write off (keeping OTHER would never take it in)');
    ok((K.W.replaceOtherWords ? await K.W.replaceOtherWords() : -1) === 1, 'P1.1: the Replace screen is told one payment waits for the words its code was made with');
    const e2 = await replaceTo(K, WORDS, TILLM);
    ok(!e2 && K.phone.keychain.words === WORDS, 'P1.1: it holds no Replace: Replace back to WORDS, the words that can take it, goes through', e2 && e2.message);
    ok(read(K, 'foxy.till.inbox', []).length === 1 && K.W.writtenOff().length === 0, 'and the payment is still in the inbox, nothing written off');
    K.dead.down = false;
    torUp(K.W);
    await K.W.connect(MINT, { remember: true });
    await K.W.tillListen(); await wait(150);
    ok(K.W.balanceAt(TILLM) === 21 && read(K, 'foxy.till.inbox', []).length === 0,
      'N1, P1.1: on WORDS, the mint answering, Foxy takes the 21 sats in', K.W.balanceAt(TILLM) + ' at tillm, inbox ' + read(K, 'foxy.till.inbox', []).length);
    ok((K.W.replaceOtherWords ? await K.W.replaceOtherWords() : -1) === 0, 'and nothing waits for other words now');
    await K.W.tillListen(); await wait(50);
    ok(K.W.balanceAt(TILLM) === 21, 'and once only', String(K.W.balanceAt(TILLM)));
  }
  {
    // P1.2: Replace refused while a cashier code of this phone's can still be paid by, in use or ended inside its week
    const { K, pass } = await tillOn(WORDS);
    const e1 = await replaceTo(K, OTHER, TILLM);
    ok(!!e1 && e1.foxyTillCodes === true && !e1.foxySettling && /^Cashier codes can still take payments, and those only open with your current words\. Replace works in \d+ (days|hours)\. See POINT OF SALE > CASHIER CODES\.$/.test(e1.message)
      && K.phone.keychain.words === WORDS,
      'P1.2: a code in use refuses Replace, says why, when and where, and offers no write-off', e1 && e1.message);
    ok(K.W.tillPassEnd(pass.id) === true, '(set-up) the code ended');
    const e2 = await replaceTo(K, OTHER, TILLM);
    ok(!!e2 && e2.foxyTillCodes === true && /^An ended cashier code can still take late payments/.test(e2.message) && K.phone.keychain.words === WORDS,
      'P1.2: an ended code inside its week still refuses Replace', e2 && e2.message);
    setExp(K, Date.now() - 9 * DAY);
    const e3 = await replaceTo(K, OTHER, TILLM);
    ok(!e3 && K.phone.keychain.words === OTHER, 'P1.2: its week over, Replace goes through', e3 && e3.message);
  }
  {
    // N2: killed at each write of the put-back (the words written off under brought back): no "Written off" row is left by a payment come home
    const { K, plan, rows, other, real } = await realTill();
    const key = plan.keys.filter((k) => !/^swap:/.test(k))[0];
    await K.W.adoptScan(rows, { candidate: other, overwrite: true, writeOff: plan.keys });
    ok(woLog(K).length === 1 && woRows(K).length === 1, '(set-up) written off, with its history row');
    const e = await replaceTo(K, WORDS, MINT);
    ok(!e && K.phone.keychain.words === WORDS && woRows(K).length === 1, '(set-up) the old words back, the record not looked at yet', e && e.message);
    const points = [];
    const S = K.window.FoxyStore;
    const set0 = S.setItem, rm0 = S.removeItem;
    S.setItem = function (k) { const r = set0.apply(S, arguments); points.push({ at: 'after writing ' + k, items: dump(K) }); return r; };
    S.removeItem = function (k) { const r = rm0.apply(S, arguments); points.push({ at: 'after removing ' + k, items: dump(K) }); return r; };
    await K.W._writeOffReconcile();
    S.setItem = set0; S.removeItem = rm0;
    ok(points.length >= 3 && woRows(K).length === 0 && woLog(K).length === 0, '(set-up) the put-back made ' + points.length + ' writes', points.map((p) => p.at).join('; '));
    let bad = 0;
    for (const pt of points) {
      const R = page({ phone: K.phone, storage: pt.items, real, dead: { answers: false, down: false, asked: 0 } });
      await R.W.seedReady();
      await R.W._writeOffReconcile();
      const before = failed;
      onePlace(R, key, true, 'N2: killed in the put-back ' + pt.at);
      if (failed > before) bad += 1;
    }
    ok(bad === 0, 'N2: killed at each of ' + points.length + ' writes of the put-back, the payment is home with no "Written off" row', bad + ' wrong');
  }
  {
    // N5: a put-back a full store refuses is tried again at the next look, not the next launch
    const { K, plan, rows, other } = await realTill();
    await K.W.adoptScan(rows, { candidate: other, overwrite: true, writeOff: plan.keys });
    const e = await replaceTo(K, WORDS, MINT);
    ok(!e && woRows(K).length === 1 && read(K, 'foxy.till.inbox', []).length === 0, '(set-up) the old words back, the record not looked at yet', e && e.message);
    const S = K.window.FoxyStore;
    const set0 = S.setItem;
    S.setItem = function (k) { if (k === 'foxy.till.inbox') throw new Error('QuotaExceededError'); return set0.apply(S, arguments); };
    await K.W._writeOffReconcile();
    S.setItem = set0;
    ok(woRows(K).length === 1 && read(K, 'foxy.till.inbox', []).length === 0, '(set-up) the full store refused the put-back; the record stays');
    await K.W._writeOffReconcile();
    ok(woRows(K).length === 0 && read(K, 'foxy.till.inbox', []).length === 1 && woLog(K).length === 0,
      'N5: the next look, in the same launch, puts it back', woRows(K).length + ' kept, inbox ' + read(K, 'foxy.till.inbox', []).length);
  }
  {
    // N3: at the yes each mint is asked three times, a few seconds apart; an answer to any of them writes nothing off
    const P = await ready({ gap: 60 });
    holdAtDead(P, 15);
    const plan = await P.W.replaceWriteOffPlan();
    const before = P.dead.asked;
    let atAlert = -1;
    const t0 = Date.now();
    P.phone.hooks.adopt = () => { atAlert = P.dead.asked; return true; };
    await P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: plan.keys });
    P.phone.hooks.adopt = null;
    ok(atAlert - before === 3 && Date.now() - t0 >= 120 && P.phone.keychain.words === OTHER,
      'N3: the yes asks the silent mint three times, apart, before the phone is asked', (atAlert - before) + ' asks in ' + (Date.now() - t0) + ' ms');
    const Q = await ready({ gap: 20 });
    holdAtDead(Q, 15);
    const plan2 = await Q.W.replaceWriteOffPlan();
    Q.dead.answerAt = Q.dead.asked + 2;
    const e = await threw(() => Q.W.adoptScan(Q.rows, { candidate: Q.other, overwrite: true, writeOff: plan2.keys }));
    ok(!!e && e.message === SETTLING && Q.phone.keychain.words === WORDS && Q.W.writtenOff().length === 0 && inboxKeys(Q).length === 1,
      'N3: the mint answering the yes’s second ask: nothing written off, nothing replaced', e && e.message);
  }
  {
    /* The Replace screen (06-wallet-boot-and-restore.js), against a stand-in wallet: REPLACE AND RESTORE refused as settling asks
     * for the plan and shows it; THIS MONEY IS LOST. REPLACE ANYWAY sends the plan's keys, and nothing is sent without that tap. */
    const text = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '06-wallet-boot-and-restore.js'), 'utf8');
    const methodOf = (name) => {
      const m = new RegExp('^(  )' + name + '\\s*\\(([^)]*)\\)\\s*\\{', 'm').exec(text);
      const end = text.indexOf('\n  }\n', m.index);
      return new Function('return ({' + text.slice(m.index, end + 4) + '}).' + name + ';')();
    };
    const plan = { keys: ['k1'], mints: [{ mint: DEAD, host: 'dead.test', unit: 'sat', amount: 2100, count: 1, unchecked: 0, since: 1 }] };
    const sent = [];
    let held = true;
    const W = {
      reason: (e) => e.message,
      adoptScan: (rows, o) => {
        sent.push(o);
        if (held && !o.writeOff) { const e = new Error(SETTLING); e.foxySettling = true; return Promise.reject(e); }
        return Promise.resolve();
      },
      replaceWriteOffPlan: () => Promise.resolve(plan),
      connect: () => Promise.resolve({ name: 'm' }),
    };
    global.window = { FoxyWallet: W };
    const row = { url: MINT, host: 'm.test', sats: 64, state: 'done' };
    const app = {
      state: { screen: 'rsConfirm', rsPick: row, rsRows: [row], rsCandidate: 'cand-1', rsBusy2: false },
      setState(p, cb) { Object.assign(this.state, typeof p === 'function' ? p(this.state) : p); if (cb) cb(); },
      rowUnits: () => [], rowAside: () => false, refuseSwitchWhileBusy: () => false, rsRowKeeps: () => false,
      walletReady: () => {}, toast: () => {}, group: (n) => String(n), forgetRestoreCandidates: () => {},
      adoptRestoreMint: methodOf('adoptRestoreMint'), adoptRestoreWriteOff: methodOf('adoptRestoreWriteOff'),
    };
    const settle = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 0)); };
    app.adoptRestoreMint();
    await settle();
    ok(sent.length === 1 && !sent[0].writeOff, 'REPLACE AND RESTORE sends no write-off', JSON.stringify(sent));
    ok(app.state.rsWriteOff === plan && app.state.rsPickErr === '' && app.state.rsBusy2 === false,
      'refused as settling, the screen shows the write-off the wallet offers', JSON.stringify(app.state.rsWriteOff));
    app.adoptRestoreWriteOff();
    await settle();
    ok(sent.length === 2 && JSON.stringify(sent[1].writeOff) === '["k1"]' && sent[1].candidate === 'cand-1',
      'THIS MONEY IS LOST. REPLACE ANYWAY sends the keys it showed, with the words', JSON.stringify(sent[1]));
    ok(app.state.rsAdopted === true && app.state.rsWriteOff === null, 'and the Replace goes on', JSON.stringify(app.state));
    // offered nothing: the settling words stay, as before
    W.replaceWriteOffPlan = () => Promise.resolve(null);
    Object.assign(app.state, { screen: 'rsConfirm', rsPick: row, rsBusy2: false, rsAdopted: false, rsWriteOff: null, rsWriteOffYes: false });
    app.adoptRestoreMint();
    await settle();
    ok(app.state.rsWriteOff === null && app.state.rsPickErr === SETTLING, 'nothing offered: the screen says it is still settling', app.state.rsPickErr);
    // N4: the written-off store full: no offer, and the screen says why
    W.replaceWriteOffPlan = () => Promise.resolve({ full: true, keys: [], mints: [] });
    Object.assign(app.state, { screen: 'rsConfirm', rsPick: row, rsBusy2: false, rsAdopted: false, rsWriteOff: null, rsWriteOffYes: false, rsPickErr: '' });
    app.adoptRestoreMint();
    await settle();
    ok(app.state.rsWriteOff === null && app.state.rsWriteOffFull === true && app.state.rsPickErr === SETTLING,
      'N4: the written-off store full: nothing offered, and the screen is told why', JSON.stringify({ full: app.state.rsWriteOffFull, err: app.state.rsPickErr }));
    // P1.1: the payments that wait for other words, counted for the screen as it opens
    W.replaceOtherWords = () => Promise.resolve(2);
    app.pickRestoreMint = methodOf('pickRestoreMint');
    app.state.stack = [];
    app.state.screen = 'importSeed';
    app.pickRestoreMint(row);
    await settle();
    ok(app.state.screen === 'rsConfirm' && app.state.rsOtherWords === 2 && app.state.rsWriteOffFull === false,
      'P1.1: the confirm screen is told how many payments wait for other words', JSON.stringify({ n: app.state.rsOtherWords }));
    // R4: left while the mint is asked: the buttons are let go, and nothing is offered
    let answerPlan = null;
    W.replaceWriteOffPlan = () => new Promise((r) => { answerPlan = r; });
    Object.assign(app.state, { screen: 'rsConfirm', rsPick: row, rsBusy2: false, rsAdopted: false, rsWriteOff: null, rsWriteOffYes: false, rsPickErr: '' });
    app.adoptRestoreMint();
    await settle();
    ok(app.state.rsBusy2 === true, '(set-up) the mint being asked, the screen shows WORKING');
    app.state.screen = 'importSeed';
    answerPlan(plan);
    await settle();
    ok(app.state.rsBusy2 === false && app.state.rsWriteOff === null, 'R4: left while the mint was asked, the buttons are let go and nothing is offered',
      JSON.stringify({ busy: app.state.rsBusy2, wo: app.state.rsWriteOff }));
    delete global.window;
  }
  {
    // R6: the general warning stays on screen with the write-off's
    const markup = fs.readFileSync(path.join(__dirname, '..', 'build', 'markup.html'), 'utf8');
    const at = markup.indexOf('This erases the seed phrase on this phone');
    const before = markup.slice(markup.lastIndexOf('<sc-if value="{{ isRsConfirm }}">', at), at);
    ok(at > 0 && before.indexOf('rsNoWriteOff') < 0, 'R6: the screen’s general warning is shown whether or not a write-off is offered');
  }
  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

'use strict';
/* replace-write-off.js — Seed Replace past a cashier's payment at a mint gone for good (build/wallet/98a-replace-write-off.js).
 *
 *     node tests/replace-write-off.js
 *
 * The real wallet on the phone's stand-in (harness.js nativePhone) and a fake mint that answers, with a second mint
 * that never does. A cashier's payment kept for later at that second mint holds Replace (`settling`). The write-off is
 * offered only when nothing else holds the seed and that mint has been silent a fortnight and is silent again when asked
 * now; it writes off only the rows the person was shown; Replace then goes through, the rows are kept in the written-off
 * store and in history; a No on the phone's Replace alert puts every row back.
 *
 * What it runs: the wallet's settlingHolds, refuseWhileSettling, adoptCandidate (adoptNow, maybeSaved, mayBeSaved) and all
 * of 98a-replace-write-off.js (writtenOffList, writeOffRows, writeOffSilentSince, writeOffProbe, writeOffProbed,
 * writeOffPlan, writeOffRefusal, writeOffForReplace (each row's silentSince), writeOffForget, writeOffUndo, writeOffKept, adoptPastSettling,
 * WRITTEN_OFF_KEY, WRITE_OFF_SILENT_MS, WRITE_OFF_PROBE_MS, WRITE_OFF_PROBED_FOR_MS); the app's adoptRestoreWriteOff and
 * adoptRestoreMint, and renderRestore's rsConfirmCancel, rsNoWriteOff, rsWriteOffLead, rsWriteOffLines, rsWriteOffTail,
 * rsWriteOffCta and rsWriteOffGo. */
const { loadReal, fakeMint, nativePhone } = require('./harness');

const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const OTHER = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const MINT = 'https://m.test';
const DEAD = 'https://dead.test';
const DAY = 86400000;
const SETTLING = 'A payment or swap is still settling. Wait for it to finish before replacing the seed.';
const PASS = 'aaaaaaaaaaaaaaaa';

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  if (!good || process.env.FOXY_VERBOSE) console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ': ' + detail : ''));
  if (good) passed += 1; else failed += 1;
};
const threw = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };

/* A page on a phone holding WORDS, connected to MINT. `dead.answers` makes the second mint answer. */
function page() {
  const phone = nativePhone({ words: WORDS });
  const dead = { answers: false, asked: 0 };
  let mint = null;
  const answer = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        if (new URL(m.url).origin === DEAD) {
          dead.asked += 1;
          return dead.answers ? answer(w, m.id, '200\n{"name":"back"}') : answer(w, m.id, null, 'mintRequest did not answer.');
        }
        return answer(w, m.id, mint.handle(m));
      }
      const got = phone.answer(w, m);
      if (!got) return answer(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => answer(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      if (!phone.toSeed) phone.attach(w);
      mint = fakeMint(w, {});
    },
  });
  return Object.assign(ctx, { phone, dead });
}

// a cashier's payment kept for later at DEAD, of a code of this phone's, and the mint's record silent `days`
function holdAtDead(P, days, amount) {
  P.storage.setItem('foxy.till.passes', JSON.stringify([{ id: PASS, lock: '02' + 'ab'.repeat(32),
    to: 'nprofile1' + 'q'.repeat(40), exp: Math.floor(Date.now() / 1000) + 3600, mint: DEAD }]));
  const body = JSON.stringify({ mint: DEAD, unit: 'sat', proofs: [{ id: '00ad268c4d1f5826', amount: amount || 2100, secret: 's1', C: '02' + 'cd'.repeat(32) }] });
  P.storage.setItem('foxy.till.inbox', JSON.stringify([{ key: PASS + ':fp1', pass: PASS, body: body, at: Date.now() - days * DAY }]));
  const first = Date.now() - days * DAY;
  P.storage.setItem('foxy.mint.health', JSON.stringify({ [DEAD]: { lastOk: first - DAY, failures: 6, firstFailAt: first, lastFailAt: Date.now() - 3600000 } }));
}

// Tor shown carrying other traffic: up, and the price answered a moment ago (98-mint-health.js `torCarrying`)
function torUp(W) { W._privacy({ tor: 'up', everUp: true }); W._rateAt = Date.now(); }

async function ready() {
  const P = page();
  await P.W.seedReady();
  await P.W.connect(MINT);
  await P.W.claim((await P.W.invoice(64, '')).hash);
  P.phone.hooks.enter = () => OTHER;
  const other = await P.W.enterSeedNative();
  const rows = await P.W.scanSeed({ candidate: other }, [MINT]);
  torUp(P.W);
  return Object.assign(P, { other, rows });
}

(async () => {
  {
    const P = await ready();
    holdAtDead(P, 15);
    const plan = await P.W.replaceWriteOffPlan();
    ok(!!plan && plan.mints.length === 1 && plan.mints[0].host === 'dead.test' && plan.mints[0].amount === 2100 && plan.mints[0].unit === 'sat',
      'a cashier payment at a mint silent fifteen days, and silent again now: the write-off is offered, by mint and amount', JSON.stringify(plan));
    ok(P.dead.asked >= 1, 'the mint was asked again before anything was offered', String(P.dead.asked));
    ok(!!plan && plan.keys.length === 1 && plan.keys[0] === PASS + ':fp1', 'the plan names the row it would write off', JSON.stringify(plan && plan.keys));

    // the plain Replace is still refused, as before
    const plain = await threw(() => P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true }));
    ok(!!plain && plain.message === SETTLING && plain.foxySettling === true, 'without the yes, Replace is still refused as settling', plain && plain.message);
    ok(P.phone.keychain.words === WORDS, 'and the seed is the same');

    // a yes for other rows than those held: refused, nothing written off
    const wrong = await threw(() => P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: ['someone-else'] }));
    ok(!!wrong && wrong.message === SETTLING, 'a yes for rows the person was not shown writes nothing off', wrong && wrong.message);
    ok(JSON.parse(P.storage.getItem('foxy.till.inbox')).length === 1 && P.W.writtenOff().length === 0, 'and the row is still in the inbox');

    // the phone's Replace alert answered No: every row back where it was
    P.phone.hooks.adopt = () => false;
    const no = await threw(() => P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: plan.keys }));
    ok(!!no && P.phone.keychain.words === WORDS, 'a No on the phone\'s Replace alert replaces nothing', no && no.message);
    ok(JSON.parse(P.storage.getItem('foxy.till.inbox')).length === 1 && P.W.writtenOff().length === 0,
      'and puts the row back in the inbox, with no record of a write-off', P.storage.getItem('foxy.till.inbox').length + ' / ' + JSON.stringify(P.W.writtenOff()));
    P.phone.hooks.adopt = null;

    // the yes: Replace goes through
    await P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: plan.keys });
    ok(P.phone.keychain.words === OTHER, 'with the yes, Replace goes through');
    ok(JSON.parse(P.storage.getItem('foxy.till.inbox') || '[]').length === 0, 'the row is out of the inbox');
    const kept = P.W.writtenOff();
    const r0 = kept[0] && kept[0].rows && kept[0].rows[0];
    ok(kept.length === 1 && kept[0].state === 'written off' && !!r0 && r0.mint === DEAD && r0.amount === 2100
      && JSON.parse(r0.row.body).proofs[0].secret === 's1' && !!r0.pass && r0.pass.id === PASS,
      'the written-off store keeps the row whole, its pieces and its cashier code', JSON.stringify(kept));
    const log = JSON.parse(P.storage.getItem('foxy.cashu.log') || '[]');
    const entry = log.filter((t) => t && t.writtenOff)[0];
    ok(!!entry && entry.failed === true && entry.sats === 2100 && entry.mint === DEAD && entry.dir === 'in',
      'history has the write-off, as a failed row outside the sums', JSON.stringify(entry));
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
    const refused = await threw(() => P.W.adoptScan(P.rows, { candidate: P.other, overwrite: true, writeOff: [PASS + ':fp1'] }));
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
  {
    /* The Replace screen (06-wallet-boot-and-restore.js), against a stand-in wallet: REPLACE AND RESTORE refused as settling asks
     * for the plan and shows it; THIS MONEY IS LOST. REPLACE ANYWAY sends the plan's keys, and nothing is sent without that tap. */
    const fs = require('fs');
    const path = require('path');
    const text = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '06-wallet-boot-and-restore.js'), 'utf8');
    const methodOf = (name) => {
      const m = new RegExp('^(  )' + name + '\\s*\\(([^)]*)\\)\\s*\\{', 'm').exec(text);
      const end = text.indexOf('\n  }\n', m.index);
      return new Function('return ({' + text.slice(m.index, end + 4) + '}).' + name + ';')();
    };
    const plan = { keys: ['k1'], mints: [{ mint: DEAD, host: 'dead.test', unit: 'sat', amount: 2100, count: 1, since: 1 }] };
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
  }
  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

'use strict';
require('./page-store');
/* something-new-false-alerts.js — Build 35 false SOMETHING NEW alerts (Fixes A, B, D).
 *
 *   node tests/something-new-false-alerts.js
 *
 * Covers:
 *   A1. Fixed cross-language copy-mark key vectors (must match Swift SomethingNewFalseAlertsTests byte-for-byte)
 *   A2. Payer: cidPay puts 64-hex `mk` in cidBody & cidCopyBody; first send uses random key (no wrapKey);
 *       next-day copy (`cidAheadAll`) uses kind=1 wrapKey + deterministic slot; daily re-send (`cidDeliverAll`)
 *       uses kind=0 wrapKey + deterministic slot (two tries on same day share wrapKey and target)
 *   A3. Receiver: saves marks on taken & refused (bad mint/unit) even while SOMETHING NEW is OFF, syncs them to
 *       phone on turning on; ignores malformed `mk` and still takes the payment; cap drops oldest marks
 *   B.  Daily re-send checks mint first: skips re-send and marks collected if SPENT; re-sends if UNSPENT or mint
 *       does not answer; first send never asks the mint
 *   D.  `newOutstanding` skips records with `swap`
 *
 * Covers: CID_COPY_TAG, CID_MARK_DONE, CID_MARK_SEEDS_KEY, cidCopySecret, cidCopyPub, cidCopyTarget, cidRawMark,
 * cidMarkSeedsLoad, cidMarksPump, cidMarksPumpTimer, _cidMarksPump, cidMarksSave, cidReadDelivery, cidArriveInner,
 * cidCopyBody, cidCopyKeep, NEW_MARKS_KEY, NEW_MARKS_MOST, NEW_MARK_HEX, newMarksLoad, newMarksAdd, newMarksSync,
 * _newMarksSync. */
process.env.TZ = 'UTC';
const { loadReal, fakeMint, nativePhone, cashuIdKeys, PHONE_WORDS } = require('./harness');
const crypto = require('crypto');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 60000).unref();

const seedOfWords = (words) => crypto.pbkdf2Sync(Buffer.from(words, 'utf8'), Buffer.from('mnemonic', 'utf8'), 2048, 64, 'sha512');
const ALICE_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const KEYS_BOB = cashuIdKeys(seedOfWords(PHONE_WORDS));

function makePage(words, mintHolder, opts) {
  const o = opts || {};
  const phone = nativePhone({ words });
  const said = { nostr: [], sn: [], checkstate: 0 };
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') {
        const url = String(m.url || '');
        if (url.indexOf('/checkstate') >= 0) {
          said.checkstate += 1;
          if (o.failCheckstate && o.failCheckstate()) return reply(w, m.id, null, 'mint unreachable');
        }
        return reply(w, m.id, mintHolder.mint.handle(m));
      }
      if (m.action === 'nostrSend') {
        said.nostr.push({ target: m.target, body: m.body, wrapKey: m.wrapKey, ecashId: m.ecashId });
        return reply(w, m.id, '3');
      }
      if (m.action === 'somethingNew') {
        said.sn.push({ op: m.op, marks: m.marks, today: m.today });
        return reply(w, m.id, 'ok');
      }
      if (m.action === 'cashuIdInboxOpen') return reply(w, m.id, '1');
      if (m.action === 'cashuIdCopiesOpen') return reply(w, m.id, '1');
      if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      if (!mintHolder.mint) mintHolder.mint = fakeMint(w, { p2pk: true });
    },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._cashuIdRetryMs = 40;
  ctx.W._cashuIdAheadMs = 3600000;
  ctx.said = said;
  return ctx;
}

(async () => {
  // ---- A1: Fixed vectors (must match Swift SomethingNewFalseAlertsTests) ----
  {
    const { W } = loadReal();
    const S = '0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20';
    const vectors = [
      [20435, 0,
       '4f3bc174d38f70bc4b3af295ff60f13b53adbf9db574c7260b80d79c722c90d8',
       'e86fc59dc05b2e14374510ab9e10dd6fecf1d6a4c2728d47ae2b3c4902c1e96c'],
      [20435, 1,
       '9e730d23eaf35fdc807d87e98409580e38c6994afc55003753e771722e436e86',
       'a4856cc6db377185adbdaba97eabebc2bb6c6f02923db6c218c23277689a42df'],
      [20436, 1,
       '0295275e54463c2552bc1b82261ed2fe3264abf32fe4141dab97adf1739ac9c0',
       '3b8964af1894b5298a81ad996aecb73b2a430f1e8eb519d77ce0a64d56a0263f'],
    ];
    let vecOk = typeof W._cidCopySecret === 'function' && typeof W._cidCopyPub === 'function';
    for (const [d, k, sec, pub] of vectors) {
      if (!vecOk) break;
      if (W._cidCopySecret(S, d, k) !== sec || W._cidCopyPub(S, d, k) !== pub) vecOk = false;
    }
    ok(vecOk, 'A1: JS copy-mark fixed vectors match Swift byte-for-byte');
  }

  // ---- D: newOutstanding skips swap quotes ----
  {
    const { W, window: win } = loadReal();
    const now = Date.now();
    const exp = Math.floor(now / 1000) + 3600;
    win.FoxyStore.setItem('foxy.cashu.quotes', JSON.stringify([
      { quote: 'normal-q', mint: 'https://m.test', expiry: exp, at: now },
      { quote: 'swap-q', mint: 'https://m.test', expiry: exp, at: now, swap: 'sw-123' },
    ]));
    const by = W._newOutstanding(now);
    const ids = (by['https://m.test'] || []).map((x) => x.id);
    ok(ids.includes('normal-q') && !ids.includes('swap-q'), 'D: newOutstanding skips a quote with swap', JSON.stringify(ids));
  }

  // ---- A3: mark store saves while off, syncs on turnOn, caps at 4096 ----
  {
    const sentOps = [];
    const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
    const { W } = loadReal({
      bridge: (w, m) => {
        if (m.action === 'somethingNew') { sentOps.push({ op: m.op, marks: m.marks, today: m.today }); return reply(w, m.id, 'ok'); }
        return reply(w, m.id, 'ok');
      },
    });
    const today = Math.floor(Date.now() / 86400000);
    const hasApi = typeof W._newMarksAdd === 'function' && typeof W._newMarksLoad === 'function';
    ok(hasApi, 'A3: mark store API exists');
    if (hasApi) {
      const p1 = '11'.repeat(32);
      const pOld = '22'.repeat(32);
      W._newMarksAdd([[p1, today + 5], [pOld, today - 1], ['bad', today + 1]], today);
      const loaded = W._newMarksLoad(today);
      ok(loaded.length === 1 && loaded[0][0] === p1, 'A3: marks saved while off, expired & invalid dropped', JSON.stringify(loaded));
      ok(sentOps.filter((x) => x.op === 'marks').length === 0, 'A3: marks not sent to phone while off');

      await W.newTurnOn();
      const synced = sentOps.filter((x) => x.op === 'marks');
      ok(synced.length === 1 && synced[0].marks.some((m) => m[0] === p1), 'A3: turning SOMETHING NEW on hands saved marks to phone');
      W._newMarksSync(today);
      await new Promise((r) => setTimeout(r, 20));
      ok(sentOps.filter((x) => x.op === 'marks').length === 2, 'A3: _newMarksSync sends active marks to phone');

      const batch = [];
      for (let i = 1; i <= 4120; i++) batch.push([i.toString(16).padStart(64, '0'), today + 2]);
      W._newMarksAdd(batch, today);
      const capped = W._newMarksLoad(today);
      const keys = new Set(capped.map((m) => m[0]));
      ok(capped.length === 4096 && !keys.has((1).toString(16).padStart(64, '0')) && keys.has((4120).toString(16).padStart(64, '0')),
        'A3: mark cap drops oldest and keeps newest (an alert too many, never one too few)', 'len=' + capped.length);
    }
  }

  // ---- A2 + A3 + B end-to-end with fake mint and stand-in bridge ----
  {
    const mintHolder = { mint: null };
    let failCheck = false;
    const payer = makePage(ALICE_WORDS, mintHolder, { failCheckstate: () => failCheck });
    const receiver = makePage(PHONE_WORDS, mintHolder);

    await payer.W.connect('https://m.test');
    await receiver.W.connect('https://m.test');
    // Fund payer
    await payer.W.claim((await payer.W.invoice(500, '')).hash);

    const bobId = payer.W._cashuIdEncode(KEYS_BOB.id, KEYS_BOB.nostr, KEYS_BOB.sig);

    // First send: must NOT call checkstate and must NOT carry wrapKey
    const checksBeforeFirst = payer.said.checkstate;
    const res = await payer.W.cashuIdPay(bobId, 100, { name: 'Bob' });
    ok(res && res.sent === true, 'A2/B: first send succeeds');
    ok(payer.said.checkstate === checksBeforeFirst, 'B: first send never waits on mint checkstate', `before=${checksBeforeFirst} after=${payer.said.checkstate}`);
    ok(payer.said.nostr.length === 1 && !payer.said.nostr[0].wrapKey, 'A2: very first copy keeps a random key (no wrapKey)');
    const firstEnvelope = JSON.parse(payer.said.nostr[0].body);
    ok(typeof firstEnvelope.mk === 'string' && /^[0-9a-f]{64}$/.test(firstEnvelope.mk), 'A2: cidBody carries 64-hex mk', firstEnvelope.mk);
    const mk = firstEnvelope.mk;

    // Next-day copy (cidAheadAll): must carry wrapKey = copySecret(mk, aheadDay, 1)
    const rows1 = JSON.parse(payer.window.FoxyStore.getItem('foxy.cid.outbox') || '[]');
    rows1[0].aheadAt = Date.now() - 1000;
    payer.window.FoxyStore.setItem('foxy.cid.outbox', JSON.stringify(rows1));
    payer.W._resumed(40);
    await new Promise((r) => setTimeout(r, 250));
    const aheadDay = rows1[0].aheadDay;
    const wantAheadKey = payer.W._cidCopySecret(mk, aheadDay, 1);
    ok(payer.said.nostr.length === 2 && payer.said.nostr[1].wrapKey === wantAheadKey, 'A2: next-day copy uses derived kind=1 wrapKey');

    // Two tries of the same next-day copy on the same day must share wrapKey AND target (same slot)
    rows1[0].aheadAt = Date.now() - 1000;
    payer.window.FoxyStore.setItem('foxy.cid.outbox', JSON.stringify(rows1));
    payer.W._resumed(40);
    await new Promise((r) => setTimeout(r, 250));
    ok(payer.said.nostr.length === 3 && payer.said.nostr[2].wrapKey === payer.said.nostr[1].wrapKey && payer.said.nostr[2].target === payer.said.nostr[1].target,
      'A2: two tries of same copy on one day share wrapKey and day-key slot');

    // Daily re-send (Fix B + Fix A): while UNSPENT, asks mint then sends with kind=0 wrapKey
    const rows2 = JSON.parse(payer.window.FoxyStore.getItem('foxy.cid.outbox') || '[]');
    rows2[0].lastSentAt = Date.now() - 25 * 3600 * 1000;
    payer.window.FoxyStore.setItem('foxy.cid.outbox', JSON.stringify(rows2));
    const checksBeforeResend = payer.said.checkstate;
    await payer.W.cashuIdDeliver();
    const today = Math.floor(Date.now() / 86400000);
    const wantResendKey = payer.W._cidCopySecret(mk, today, 0);
    ok(payer.said.checkstate > checksBeforeResend, 'B: daily re-send asks mint before sending');
    ok(payer.said.nostr.length === 4 && payer.said.nostr[3].wrapKey === wantResendKey, 'A2/B: unspent daily re-send goes with kind=0 wrapKey');

    // Daily re-send when mint does not answer (Fix B): still sends!
    const rows3 = JSON.parse(payer.window.FoxyStore.getItem('foxy.cid.outbox') || '[]');
    rows3[0].lastSentAt = Date.now() - 25 * 3600 * 1000;
    payer.window.FoxyStore.setItem('foxy.cid.outbox', JSON.stringify(rows3));
    failCheck = true;
    await payer.W.cashuIdDeliver();
    failCheck = false;
    ok(payer.said.nostr.length === 5 && payer.said.nostr[4].wrapKey === wantResendKey && payer.said.nostr[4].target === payer.said.nostr[3].target,
      'B/A2: mint unreachable still re-sends with same kind=0 wrapKey and target');

    // Receiver takes the payment (with SOMETHING NEW OFF!) -> arrival resolves BEFORE cidMarksSave runs, then marks save off the arrival path
    const arrivedState = await receiver.W._cashuIdArrived(payer.said.nostr[0].body);
    ok(arrivedState === 'taken', 'A3: receiver takes marked payment', arrivedState);
    const marksImmediate = new Set(receiver.W._newMarksLoad(today).map((m) => m[0]));
    const aheadPub = receiver.W._cidCopyPub(mk, aheadDay, 1);
    const resendPub = receiver.W._cidCopyPub(mk, today, 0);
    ok(!marksImmediate.has(aheadPub), 'A3 speed: cidMarksSave is deferred off arrival path (0 point-muls before arrival state returns)');
    await new Promise((r) => setTimeout(r, 25));
    const savedMarks = new Set(receiver.W._newMarksLoad(today).map((m) => m[0]));
    const day2Pub = receiver.W._cidCopyPub(mk, today + 2, 0);
    const day6Pub = receiver.W._cidCopyPub(mk, today + 6, 0);
    ok(savedMarks.has(aheadPub) && savedMarks.has(resendPub) && !savedMarks.has(day2Pub),
      'A3: cidMarksSave computes only today+tomorrow (4 marks) right away and defers later days');
    const pumped1 = receiver.W._cidMarksPump(today);
    const marksAfterPump1 = new Set(receiver.W._newMarksLoad(today).map((m) => m[0]));
    ok(pumped1 === 8 && marksAfterPump1.has(day2Pub) && !marksAfterPump1.has(day6Pub),
      'A3 speed: _cidMarksPump computes at most 8 marks (4 days) per tick', `pumped1=${pumped1}`);
    let pumpRounds = 1;
    while (receiver.W._cidMarksPump(today) > 0 && pumpRounds < 20) pumpRounds += 1;
    const marksAfterAll = new Set(receiver.W._newMarksLoad(today).map((m) => m[0]));
    ok(marksAfterAll.has(day6Pub) && !receiver.window.FoxyStore.getItem('foxy.cid.markSeeds'),
      'A3: subsequent pump ticks finish remaining days and clear seed queue', `rounds=${pumpRounds}`);

    // Now that receiver collected the payment, payer's next daily re-send MUST NOT send (Fix B)!
    const rows4 = JSON.parse(payer.window.FoxyStore.getItem('foxy.cid.outbox') || '[]');
    rows4[0].lastSentAt = Date.now() - 25 * 3600 * 1000;
    payer.window.FoxyStore.setItem('foxy.cid.outbox', JSON.stringify(rows4));
    const sendsBeforeCollected = payer.said.nostr.length;
    await payer.W.cashuIdDeliver();
    const rowsAfter = JSON.parse(payer.window.FoxyStore.getItem('foxy.cid.outbox') || '[]');
    ok(payer.said.nostr.length === sendsBeforeCollected && rowsAfter[0].state === 'collected',
      'B: daily re-send sees payment SPENT at mint, marks collected, and sends nothing',
      `sends=${payer.said.nostr.length - sendsBeforeCollected} state=${rowsAfter[0] && rowsAfter[0].state}`);

    // Fix B edge: proofs SPENT past locktime (e.g. reclaimed from another phone with same words) must NOT be marked collected,
    // and must NOT stay stuck as 'out' forever: marked state='spent' with doneAt>0, tx settled with cidSpent:true (no cidCollected).
    const rowsPast = JSON.parse(payer.window.FoxyStore.getItem('foxy.cid.outbox') || '[]');
    const vmDate = payer.window.Date;
    const origVmNow = vmDate.now;
    const pastHash = rowsPast[0].hash;
    const historyBefore = JSON.parse(payer.window.FoxyStore.getItem('foxy.cashu.log') || '[]');
    historyBefore.forEach((t) => {
      if (t && t.hash === pastHash) { t.settled = false; t.state = 'pending'; delete t.cidCollected; }
    });
    payer.window.FoxyStore.setItem('foxy.cashu.log', JSON.stringify(historyBefore));
    const reclaimedRow = Object.assign({}, rowsPast[0], {
      id: 'reclaimed-after-lock',
      hash: pastHash,
      state: 'out',
      doneAt: 0,
      lastSentAt: origVmNow() - 25 * 3600 * 1000,
      lockUntil: Math.floor(origVmNow() / 1000) + 2,
    });
    payer.window.FoxyStore.setItem('foxy.cid.outbox', JSON.stringify([reclaimedRow]));
    const sendsBeforeReclaim = payer.said.nostr.length;
    const pReclaim = payer.W.cashuIdDeliver();
    vmDate.now = () => origVmNow() + 10000; // now >= lockUntil while checkstate is resolving
    await pReclaim;
    vmDate.now = origVmNow;
    const rowsReclaimAfter = JSON.parse(payer.window.FoxyStore.getItem('foxy.cid.outbox') || '[]');
    const txAfterReclaim = (JSON.parse(payer.window.FoxyStore.getItem('foxy.cashu.log') || '[]')).find((t) => t && t.hash === pastHash);
    ok(payer.said.nostr.length === sendsBeforeReclaim
      && rowsReclaimAfter[0].state === 'spent'
      && Number(rowsReclaimAfter[0].doneAt) > 0
      && txAfterReclaim && txAfterReclaim.cidSpent === true && !txAfterReclaim.cidCollected && txAfterReclaim.settled === true,
      'B: SPENT proofs past locktime marked state=spent (not collected, not stuck out) and tx settled with cidSpent:true',
      `sends=${payer.said.nostr.length - sendsBeforeReclaim} state=${rowsReclaimAfter[0] && rowsReclaimAfter[0].state} tx=${JSON.stringify(txAfterReclaim)}`);

    // Receiver refuses a payment for good -> STILL saves marks (off arrival path)!
    const badUnitMk = 'aa'.repeat(32);
    const refusedBody = JSON.stringify({
      v: 2, type: 'foxy-cashu-id', token: 'cashuBinvalid', E: firstEnvelope.E, mk: badUnitMk,
    });
    const refusedState = await receiver.W._cashuIdArrived(refusedBody);
    await new Promise((r) => setTimeout(r, 25));
    const marksAfterRefuse = new Set(receiver.W._newMarksLoad(today).map((m) => m[0]));
    ok(refusedState === 'refused' && marksAfterRefuse.has(receiver.W._cidCopyPub(badUnitMk, today + 1, 1)),
      'A3: refused-for-good delivery still saves its copy marks', refusedState);

    // Bridge delta check (Item 2): repeated _newMarksSync on same UTC day sends 0 bytes; new mark sends only delta; next day syncs once
    {
      const syncSent = [];
      const ctxSync = loadReal({
        bridge: (w, m) => {
          if (m.action === 'somethingNew' && m.op === 'marks') {
            syncSent.push({ n: (m.marks || []).length, bytes: JSON.stringify(m).length });
            setTimeout(() => w.FoxyWallet._scanResult(m.id, 'ok', null), 0);
            return;
          }
          if (m.action === 'somethingNew' && m.op === 'on') {
            setTimeout(() => w.FoxyWallet._scanResult(m.id, 'ok', null), 0);
            return;
          }
          setTimeout(() => w.FoxyWallet._scanResult(m.id, 'ok', null), 0);
        },
      });
      ctxSync.W._newMarksAdd([['1'.repeat(64), today + 5], ['2'.repeat(64), today + 5]], today);
      await ctxSync.W.newTurnOn();
      await new Promise((r) => setTimeout(r, 20));
      const afterOn = syncSent.length;
      ctxSync.W._newMarksSync(today);
      ctxSync.W._newMarksSync(today);
      await new Promise((r) => setTimeout(r, 20));
      ok(syncSent.length === afterOn, 'A3 bridge: repeated _newMarksSync on same UTC day sends 0 bytes', JSON.stringify(syncSent));
      ctxSync.W._newMarksAdd([['3'.repeat(64), today + 5]], today);
      await new Promise((r) => setTimeout(r, 20));
      ok(syncSent.length === afterOn + 1 && syncSent[syncSent.length - 1].n === 1,
        'A3 bridge: adding 1 mark sends only that 1-mark delta', JSON.stringify(syncSent));
      ctxSync.W._newMarksSync(today);
      await new Promise((r) => setTimeout(r, 20));
      ok(syncSent.length === afterOn + 1, 'A3 bridge: subsequent listen after delta sends 0 bytes', JSON.stringify(syncSent));
      ctxSync.W._newMarksSync(today + 1);
      await new Promise((r) => setTimeout(r, 20));
      ok(syncSent.length === afterOn + 2 && syncSent[syncSent.length - 1].n === 3,
        'A3 bridge: new UTC day syncs once (newMarksFullDay / newMarksSent)', JSON.stringify(syncSent));
    }

    // Malformed mk is ignored and payment is still taken
    const res2 = await payer.W.cashuIdPay(bobId, 50, { name: 'Bob' });
    ok(res2 && res2.sent === true, 'A3: second payment sent for malformed-mk test');
    const env2 = JSON.parse(payer.said.nostr[payer.said.nostr.length - 1].body);
    env2.mk = 'not-a-valid-hex-mark';
    const stateMalformed = await receiver.W._cashuIdArrived(JSON.stringify(env2));
    ok(stateMalformed === 'taken', 'A3: malformed mk is ignored and payment is still taken', stateMalformed);
  }

  console.log('');
  console.log(failed ? failed + ' failed, ' + passed + ' passed' : passed + ' passed, 0 failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + (e && e.stack || e)); process.exit(1); });

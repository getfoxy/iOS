'use strict';
/* card-pin-wire-33.js — the outside review of Build 31 (VERIFY-B, VERIFY-C), each finding held here, failing on 68b3f450:
 *   C2   a PIN typed for one card never reaches another: `only` is held to before VERIFY_PIN in cardLook's PIN-first read
 *        (cardWithdraw, cardQrTap, cardQrLoadFast), so a second card is told `wrong-card` with no VERIFY sent and no try burned;
 *   M9   no PIN's hex on a card object handed to the page (`pinGivenAs` is a flag and P2); FINISH's and GET CHANGE's load taps after a
 *        put-away with no lock ask the PIN again and send nothing (no dead TRY AGAIN loop); each card's wait its own; a currency the card
 *        never held, declined, lets the held PIN go;
 *   M12  an opening 8 to 15 of a card 3.3 can be given up by hand (`cardGiveUp`, `cardChangeCap`); 16 never, and 8 never on a card 3.2.
 *
 *     node tests/card-pin-wire-33.js
 */
const fs = require('fs');
const path = require('path');
const { funded, newCard, binaryLoad } = require('./flashcard-kit');
const { appOn } = require('./flashcard-ui-kit');

let failed = 0, passed = 0;
const ok = (good, name, detail) => { if (good) { passed += 1; console.log('ok    ' + name); } else { failed += 1; console.log('FAIL  ' + name + (detail !== undefined ? '  (' + detail + ')' : '')); } };
const ver = (card) => card.sent.filter((a) => a.slice(0, 4) === 'b040');
// a method of the app's source, as written (`lift`): the suite holds the source, whatever bundle the harness loads
const lift = (file, sig) => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', file), 'utf8');
  const at = src.indexOf('\n  ' + sig);
  if (at < 0) return undefined;
  let i = src.indexOf('{', at + 3 + sig.length - 1), d = 0;
  for (; i < src.length; i++) { if (src[i] === '{') d++; else if (src[i] === '}') { d--; if (!d) break; } }
  return eval('({' + src.slice(at + 3, i + 1) + '})')[sig.split('(')[0]];
};
const find = (o, seen = new Set()) => {
  if (!o || typeof o !== 'object' || seen.has(o)) return [];
  seen.add(o);
  const out = [];
  for (const k of Object.keys(o)) { if (k === 'pinGivenAs') out.push(String(o[k])); else out.push(...find(o[k], seen)); }
  return out;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const H = await funded({}, 3000);
  const A = newCard(H, undefined, { version: '3.3' });
  await H.W.cardSetUp(A, { pin: '1234', recoverable: true, anyCard: true });
  const B = newCard(H, undefined, { version: '3.3' });
  await H.W.cardSetUp(B, { pin: '1234', recoverable: true, anyCard: true });
  const C = newCard(H, undefined, { version: '3.3' });
  await H.W.cardSetUp(C, { pin: '9999', recoverable: true, anyCard: true });

  /* ---- C2 ---- */
  const run = async (card, fn) => {
    card.tap(); card.sent.length = 0;
    const r = await fn(card).then(() => 'went through', (e) => (e && e.card) || String(e && e.message));
    const v = ver(card).length;
    card.tap();
    const seen = await H.W.cardLook(card).catch(() => null);
    return { r, v, tries: seen ? seen.info.tries : -1, pin: seen ? seen.info.pin : '' };
  };
  for (const [nm, card] of [['B (the same PIN)', B], ['C (another PIN)', C]]) {
    for (const [how, fn] of [['WITHDRAW', (c) => H.W.cardWithdraw(c, { pin: '1234', only: A.key })],
                             ['the PIN tap', (c) => H.W.cardQrTap(c, { pin: '1234', only: A.key })],
                             ['"Tap to load"', (c) => H.W.cardQrLoadFast(c, { pin: '1234', only: A.key })]]) {
      const x = await run(card, fn);
      ok(x.r === 'wrong-card' && x.v === 0 && x.pin !== 'blocked', 'C2  ' + how + ' with A’s PIN on card ' + nm + ': wrong-card, no VERIFY_PIN sent', JSON.stringify(x));
    }
  }
  C.tap();
  const cSeen = await H.W.cardLook(C);
  ok(cSeen.info.pin === 'set' && C.state.marks.wrong === 0, 'C2  and card C burned no try', JSON.stringify({ pin: cSeen.info.pin, wrong: C.state.marks.wrong }));

  /* ---- M9: the card object ---- */
  await binaryLoad(H, A, 200, { pin: '1234' });
  A.tap();
  const q = await H.W.cardQrTap(A, { pin: '1234', only: A.key }).catch((e) => ({ err: e.card }));
  A.tap();
  const wd = await H.W.cardWithdraw(A, { pin: '1234', only: A.key }).catch((e) => ({ err: e.card, card: e.cardRead }));
  const marks = find(q).concat(find(wd));
  ok(marks.length > 0 && !marks.some((m) => /3132333/.test(m)) && marks.every((m) => /^1\/[01]$/.test(m)), 'M9  no card object handed back carries the PIN’s hex (`pinGivenAs` a flag and P2)', JSON.stringify(marks));

  /* ---- M9: the app's held PIN ---- */
  const a = appOn(H, { screen: 'home', stack: [] });
  a.fcQrPinLive = lift('26z-qr-claim.js', 'fcQrPinLive(flow) {');
  a.fcQrFinish = lift('26z-qr-claim.js', 'fcQrFinish(key, claimed, flow) {');
  const timer = lift('26z-qr-claim.js', 'fcQrTimer(key, t) {');
  if (timer) a.fcQrTimer = timer;
  a.fcQrFinishWhenSwapped = lift('26z-qr-claim.js', 'fcQrFinishWhenSwapped(key, claimed, flow) {');
  a.fcQrNewUnitAsk = lift('26z-qr-claim.js', 'fcQrNewUnitAsk(key, add, later) {') || lift('26z-qr-claim.js', 'fcQrNewUnitAsk(key, add) {');
  a.fcQrSums = lift('26z-qr-claim.js', 'fcQrSums(ev) {');
  a.fcTillChangeLoad = lift('26zz-till-card.js', 'fcTillChangeLoad(flow, key, r, rows, rest, tapped) {');
  const W = a.fcW();
  let solid = null, fails = [], sent = [], asked = 0, found = null;
  a.fcFamilyScreen = (n, o) => { solid = o.solid; };
  a.fcDpFound = (o) => { found = o; };
  a.fcPriceAll = () => '8 sats'; a.stageMoney = () => ''; a.fcWrote = () => {}; a.fcDpLand = () => {};
  a.fcAskPin = () => { asked += 1; };
  a.fcTap = (o, fn) => Promise.resolve().then(() => { A.tap(); A.sent.length = 0; return fn(A, () => {}, () => {}); }).then((r) => { sent.push(A.sent.length); return r; }, (e) => { sent.push(A.sent.length); throw e; });
  a.fcFailed = (e, opt) => { fails.push({ kind: e && e.card, again: typeof opt.again, pinAgain: typeof opt.pinAgain }); };
  const hold = (p) => (a.fcPinHold ? a.fcPinHold(p) : W.cardPinHold(p));
  const flow = a.fcFlowStart(hold('1234'), A.key);
  a.fcPinsForget();   // the app put away, no screen lock: `_lockGen` as it was
  ok(!a.fcQrPinLive(flow), 'M9  after a put-away with no lock the flow’s PIN is not live (fcPinLive)');
  W.cardQrOwed = () => 8;
  a.fcQrFinish(A.key, { amount: 8, unit: 'sat' }, flow);
  for (let i = 0; i < 3; i++) { if (solid) solid.go(); await wait(30); }
  ok(asked === 3 && sent.length === 0 && fails.length === 0, 'M9  FINISH after a put-away asks the PIN again each time and sends nothing (no dead TRY AGAIN)', JSON.stringify({ asked, sent, fails }));
  fails = []; sent = []; asked = 0;
  const flow2 = a.fcFlowStart(hold('1234'), A.key);
  a.fcPinsForget();
  W.cardOwed = () => [{ id: 'row1' }];
  W.cardQrLeftovers = () => Promise.resolve(0);
  await a.fcTillChangeLoad(flow2, A.key, { unit: 'sat', amount: 8, pieces: 1 }, ['row1'], [], A.key);
  ok(fails.length === 1 && fails[0].pinAgain === 'function', 'M9  GET CHANGE’s load with a PIN let go: refused with a pinAgain, never the same PIN again', JSON.stringify(fails));
  // each card's wait its own
  a.FC_QR_SWAP_WAIT_MS = 400; a.FC_QR_POLL_MS = 10;
  let owedX = 0, owedY = 0;
  W.cardQrOwed = (k) => (k === 'X' ? owedX : owedY);
  const finished = [];
  a.fcQrFinish = (k) => finished.push(k);
  a.fcQrFinishWhenSwapped('X', { amount: 1, unit: 'sat' }, null);
  a.fcQrFinishWhenSwapped('Y', { amount: 1, unit: 'sat' }, null);
  await wait(40);
  owedX = 1; owedY = 1;
  await wait(60);
  ok(finished.indexOf('X') >= 0 && finished.indexOf('Y') >= 0, 'M9  two cards’ waits at once: the second does not end the first’s', JSON.stringify(finished));
  // a currency the card never held, NOT NOW: the held PIN let go
  let released = 0;
  a.fcQrNewUnitAsk('X', () => {}, () => { released += 1; });
  if (found && found.later) found.later();
  ok(released === 1, 'M9  MONEY FOUND for a new currency, NOT NOW: the pickup’s held PIN and road let go', String(released));

  /* ---- b32 review LOW-1: cardLook's PIN-first read with no card named sends no PIN (fails closed, as `cardPinUnbound`) ---- */
  B.tap(); B.sent.length = 0;
  const pinHex = Buffer.from('1234', 'ascii').toString('hex');
  const noOnly = await H.W.cardLook(B, { pinFirst: pinHex }).then(() => 'went through', (e) => (e && e.card) || String(e && e.message));
  ok(noOnly === 'no-card' && ver(B).length === 0, 'LOW-1 a PIN-first read naming no card: no-card, no VERIFY_PIN sent', JSON.stringify({ noOnly, v: ver(B).length }));
  B.tap(); B.sent.length = 0;
  const named = await H.W.cardLook(B, { pinFirst: pinHex, only: B.key }).then(() => 'went through', (e) => (e && e.card) || String(e && e.message));
  ok(named === 'went through' && ver(B).length === 1, 'LOW-1 and naming the card it is: the PIN given once', JSON.stringify({ named, v: ver(B).length }));

  /* ---- b32 review LOW-2: the PIN's hex is not held for the card object's life (a hash of it with the card's key instead): no string
   * "<PIN hex>/<P2>" anywhere in this process's heap after a PIN-first read, while the card object lives ---- */
  {
    const D = newCard(H, undefined, { version: '3.3' });
    await H.W.cardSetUp(D, { pin: '6071', recoverable: true, anyCard: true });
    D.tap();
    const keep = await H.W.cardLook(D, { pinFirst: Buffer.from('6071', 'ascii').toString('hex'), only: D.key });
    // (the needles as bytes alone: as a string they would be in the heap themselves)
    const asciiHex = (buf) => Buffer.from(Array.from(buf).flatMap((b) => [(b >> 4).toString(16).charCodeAt(0), (b & 15).toString(16).charCodeAt(0)]));
    const pinBytes = Buffer.from('6071', 'ascii');
    const needle = Buffer.concat([asciiHex(pinBytes), Buffer.from([0x2f, 0x30])]);
    /* (and the coordinator's hardening: no unsalted sha256(PIN ‖ card key), which 4 to 8 digits would let anyone who reads the closure
     * work back by trying every PIN; the mark is salted with a page-start random salt kept nowhere else) */
    // (the hash's 64 hex digits alone: the mark is the hash joined to "/0", a joined string whose parts the heap keeps apart)
    const unsalted = asciiHex(require('crypto').createHash('sha256').update(Buffer.concat([pinBytes, Buffer.from(D.key, 'hex')])).digest());
    const v8 = require('v8');
    let found = false, foundUnsalted = false, tail = Buffer.alloc(0);
    await new Promise((res, rej) => {
      const snap = v8.getHeapSnapshot();
      snap.on('data', (chunk) => {
        const t = Buffer.concat([tail, chunk]);
        if (t.indexOf(needle) >= 0) found = true;
        if (t.indexOf(unsalted) >= 0) foundUnsalted = true;
        tail = t.subarray(Math.max(0, t.length - Math.max(needle.length, unsalted.length)));
      });
      snap.on('end', res); snap.on('error', rej);
    });
    ok(!foundUnsalted, 'LOW-2 nor its unsalted hash with the card key: the mark is salted per page start', JSON.stringify({ foundUnsalted }));
    ok(keep && keep.pinGivenAs === '1/0' && !found, 'LOW-2 with the card object alive, the PIN’s hex is nowhere in the heap as "<hex>/0"', JSON.stringify({ given: keep && keep.pinGivenAs, found }));
  }

  /* ---- b32 review LOW-3: MONEY FOUND left with neither FINISH nor ADD LATER lets the PIN held for FINISH go ---- */
  {
    const a3 = appOn(H, { screen: 'home', stack: [] });
    a3.fcQrPinLive = lift('26z-qr-claim.js', 'fcQrPinLive(flow) {');
    a3.fcQrFinish = lift('26z-qr-claim.js', 'fcQrFinish(key, claimed, flow) {');
    a3.fcPriceAll = () => '8 sats';
    let letGo = 0;
    const W3 = a3.fcW();
    W3.cardQrLetGo = () => { letGo += 1; };
    const hold3 = (p) => (a3.fcPinHold ? a3.fcPinHold(p) : W3.cardPinHold(p));
    const f3 = a3.fcFlowStart(hold3('1234'), A.key);
    a3.fcQrFinish(A.key, { amount: 8, unit: 'sat' }, f3);
    const up = a3.stageUp('cardDrop');
    const pinBefore = !!f3.pin;
    a3.hideStage();
    ok(up && pinBefore && f3.pin === '' && letGo === 1, 'LOW-3 MONEY FOUND left another way: the flow’s PIN cleared and the pickup let go, once', JSON.stringify({ up, pinBefore, pin: !!f3.pin, letGo }));
    // FINISH keeps it for its tap (its button takes the leaving off first)
    const f4 = a3.fcFlowStart(hold3('1234'), A.key);
    let tapped = '';
    a3.fcTap = (o, fn) => { tapped = f4.pin ? 'with the PIN' : 'no PIN'; return new Promise(() => {}); };
    a3.fcQrFinish(A.key, { amount: 8, unit: 'sat' }, f4);
    const solidBtn = a3._fcDoc.querySelector('#foxy-stage [data-tp-solid]');
    if (solidBtn && typeof solidBtn._go === 'function') solidBtn._go();
    ok(tapped === 'with the PIN', 'LOW-3 and FINISH still taps with the held PIN', tapped);
  }

  /* ---- the set-up's PIN warning (the keeper, 2026-12-04; card 3.3 candidate 14, D276: a simple card's PIN can never be replaced): on
   * CREATE A PIN for a card set up for its holder, SEND > FOXY CARD and the till's new card alike, on 3.3 only ---- */
  {
    const WARN = 'This card isn’t tied to any phone, so its PIN can’t be reset. Remember it.';
    const a4 = appOn(H, { screen: 'home', stack: [] });
    const doc = a4._fcDoc;
    const shown = () => { const h = doc.querySelector('[data-pin-hint]'); const t = doc.querySelector('[data-pin-title]'); return { title: t ? t.textContent : '', hint: h ? h.textContent : '' }; };
    const pad = (o) => { if (a4.pinDismiss) a4.pinDismiss(); a4._fcSu = null; a4.fcSetUpSteps(Object.assign({ unit: 'sat', run: () => {} }, o)); return shown(); };
    const s33 = pad({ other: true, info: { key: 'k', version: '3.3' } });
    const s32 = pad({ other: true, info: { key: 'k', version: '3.2' } });
    const sOwn = pad({ info: { version: '3.3' } });
    const sKeep = pad({ other: true, keepPin: true, info: { key: 'k', version: '3.3', keepPin: true } });
    ok(s33.title === 'CREATE A PIN' && s33.hint === WARN && s32.title === 'CREATE A PIN' && s32.hint === '' && sOwn.hint === '' && sKeep.hint === '',
      'WARN CREATE A PIN for a card 3.3 set up for its holder says its PIN can’t be reset; a card 3.2, this phone’s own card and a set-up taken up again do not', JSON.stringify({ s33, s32, sOwn, sKeep }));
    // the till's new card: the payment's read of a fresh card 3.3 carries its software, and the till's CREATE A PIN says it
    const F = newCard(H, undefined, { version: '3.3' });
    F.tap();
    const fresh = await H.W.cardPay(F, { sats: 1 }).then(() => null, (e) => e);
    a4.fcTillSetUp = lift('26zz-till-card.js', 'fcTillSetUp(e) {');
    a4.fcTillSetUpPin = lift('26zz-till-card.js', 'fcTillSetUpPin(key, version) {') || lift('26zz-till-card.js', 'fcTillSetUpPin(key) {');
    a4.fcTillReqKeep = () => {};
    a4.state.till = true;
    if (a4.pinDismiss) a4.pinDismiss();
    a4._fcSu = null;
    const took = a4.fcTillSetUp(fresh);
    const sTill = shown();
    ok(fresh && fresh.card === 'empty' && fresh.fresh && fresh.version === '3.3' && took === true && sTill.title === 'CREATE A PIN' && sTill.hint === WARN,
      'WARN the till’s new card 3.3: its holder’s CREATE A PIN says the same', JSON.stringify({ e: fresh && { card: fresh.card, fresh: fresh.fresh, version: fresh.version }, took, sTill }));
    const F2 = newCard(H, undefined, { version: '3.2' });
    F2.tap();
    const fresh2 = await H.W.cardPay(F2, { sats: 1 }).then(() => null, (e) => e);
    if (a4.pinDismiss) a4.pinDismiss();
    a4._fcSu = null;
    a4.fcTillSetUp(fresh2);
    const sTill2 = shown();
    ok(fresh2 && fresh2.fresh && sTill2.title === 'CREATE A PIN' && sTill2.hint === '', 'WARN and a till’s new card 3.2 is told nothing (its old rule)', JSON.stringify(sTill2));
    // (and translated: the German pack's line)
    const de = require('vm');
    let pack = null;
    de.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'Web', 'foxy-i18n-de.js'), 'utf8'), { window: { FoxyI18n: { register(c, p) { pack = p; } } } });
    ok(pack && pack.exact && /PIN nicht zurückgesetzt/.test(pack.exact[WARN] || ''), 'WARN the line is in the language packs (de)', pack && pack.exact && pack.exact[WARN]);
    if (a4.pinDismiss) a4.pinDismiss();
  }

  /* ---- M12 ---- */
  const S3 = newCard(H, undefined, { version: '3.3' });
  await H.W.cardSetUp(S3, { pin: '1234', recoverable: true, anyCard: true });
  const B_ = '02' + '33'.repeat(32);
  S3.tap(); S3.sent.length = 0;
  const g12 = await H.W.cardGiveUp(S3, { number: 12, B_, pin: '1234', only: S3.key }).then(() => 'went through', (e) => (e && e.card) || String(e));
  ok(g12 !== 'refused' && S3.sent.length > 0, 'M12 opening 12 of a card 3.3 is asked of the card (16 openings), not refused before the tap', g12);
  S3.tap(); S3.sent.length = 0;
  const g16 = await H.W.cardGiveUp(S3, { number: 16, B_, pin: '1234', only: S3.key }).then(() => 'went through', (e) => (e && e.card) || String(e));
  ok(g16 === 'refused' && S3.sent.length === 0, 'M12 opening 16: refused before any tap', g16);
  const S2 = newCard(H, undefined, { version: '3.2' });
  await H.W.cardSetUp(S2, { pin: '1234', recoverable: true, anyCard: true });
  S2.tap(); S2.sent.length = 0;
  const g8 = await H.W.cardGiveUp(S2, { number: 8, B_, pin: '1234', only: S2.key }).then(() => 'went through', (e) => (e && e.card) || String(e));
  ok(g8 === 'refused' && !S2.sent.some((x) => x.slice(0, 4) === 'b051'), 'M12 opening 8 of a card 3.2 (eight openings): refused, no RESET_CARD sent', g8);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

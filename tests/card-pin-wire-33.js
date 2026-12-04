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

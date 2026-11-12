'use strict';
/* tap-paused.js: after handshakes that showed no code, a person starts the tap again.
 *
 *     node tests/tap-paused.js
 *
 * The native side counts handshakes that ended before a code was on the
 * screen (`TapGuesses`, TapProtocol.swift) and, after three, stops and tells
 * the page `{side, stage:'paused'}`. On the receive screen the page then does
 * not arm itself again: TAP is what puts it back on the air, as a new
 * receiver, and leaving the screen ends the pause. A payer's listen stays
 * stopped until the page starts the next one: a card says so, and its RESUME
 * starts that next listen on the spot, as a new screen would, with a count of
 * its own. Nothing resumes without the press, and the card is not up while
 * nothing is paused.
 */
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ': ' + detail : ''));
  if (!good) failed += 1;
};
function block(start) {
  let i = src.indexOf('{', start), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(start, i + 1);
}
function method(sig) {
  const at = src.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('missing ' + sig);
  return block(at + 3);
}
const has = (sig) => src.indexOf('\n  ' + sig) >= 0;
const methods = new Function('CONFIRM_SCREENS', 'return {'
  + ['tapHeard(ev) {', 'tapPaused(side) {', 'tapArm() {', 'syncTap() {', 'tapStartPay() {']
    .concat(has('tapResume() {') ? ['tapResume() {'] : []).map(method).join(',\n') + '}')([]);

/* A stand-in page on the receive screen, with a record of what it said and
 * what reached the native side. */
function app(state) {
  const a = {
    state: Object.assign({ screen: 'confirm', flow: 'receive', tapArmed: true, tapShownCode: '',
                           tapRecvStage: '', tapCardOff: true, tapAutoFresh: true }, state || {}),
    toasts: [], radio: [], hid: [], cards: [], listens: 0,
    setState(o) { Object.assign(a.state, typeof o === 'function' ? o(a.state) : o); },
    offer: { inv: 'lnbc1', req: 'creqA1', req2: '' },
    tapOffering() { return a.offer; },
    tapAutoArms() { return true; },
    offlineNow() { return false; }, priceAgo() { return ''; }, walletNow() { return 'sat'; },
    changeStillDue() { return false; },
    toast(t) { a.toasts.push(t); }, haptic() {}, hideConnecting() { a.hid.push('connecting'); },
    hideConnectRecv() { a.hid.push('card'); }, hideTapNearby() { a.hid.push('nearby'); },
    hideStage() {}, stageUp() { return false; }, tapTalking() {}, tapBuzz() {},
    syncConnectRecv() {},
    // the blocked card, one at a time, and taken down by kind (11-cards.js)
    blockedCard(kind, over) { a.cards.push(Object.assign({ kind, up: true }, over)); },
    dismissCard(kind) { a.cards.forEach((c) => { if (c.kind === kind) c.up = false; }); },
    upCard(kind) { return a.cards.filter((c) => c.kind === kind && c.up)[0] || null; },
    press(kind) { const c = a.upCard(kind); if (c) { c.up = false; if (c.go) c.go(); } return !!c; },
  };
  Object.assign(a, methods);
  global.window = { FoxyWallet: {
    mintUrl: 'https://m.test',
    tapReceive(offer) { a.radio.push('on'); return Promise.resolve(''); },
    tapReceiveStop() { a.radio.push('off'); return Promise.resolve(''); },
    tapPayStop() { a.radio.push('payStop'); return Promise.resolve(''); },
    // a listen: counted, and left waiting, as a listen that hears nothing is
    tapPay() { a.listens += 1; return new Promise(() => {}); },
  } };
  return a;
}
const paused = (side) => ({ side, stage: 'paused' });

// ---- the receiver: told, off the air, and not armed again by the screen ------
{
  const a = app();
  a._tapOffer = '{"v":2}';
  a.tapHeard(paused('receive'));
  ok(a.state.tapArmed === false && a.state.tapShownCode === '' && a.state.tapRecvStage === '',
    'a pause takes the arming off the receive screen', JSON.stringify(a.state));
  ok(a.toasts.join('|') === 'That phone was let go.', 'and says so in the words the X on the code uses', a.toasts.join('|'));
  ok(a._tapPaused === true, 'and marks the screen paused');

  a.syncTap();
  ok(a.radio.join(',') === 'off', 'the next pass lets the stopped receiver go', a.radio.join(','));
  ok(a.state.tapArmed === false, 'and the screen does not arm itself again');
  a.syncTap();
  a.syncTap();
  ok(a.state.tapArmed === false && a.radio.indexOf('on') < 0, 'however many passes come', a.radio.join(','));

  // TAP, pressed: back on the air
  a.tapArm();
  ok(a.state.tapArmed === true && a._tapPaused === false, 'TAP puts it back on the air');
  a.syncTap();
  ok(a.radio[a.radio.length - 1] === 'on', 'as a new receiver', a.radio.join(','));
}

// ---- without a pause the screen arms itself, as before ---------------------
{
  const a = app({ tapArmed: false });
  a.syncTap();
  ok(a.state.tapArmed === true, 'a receive screen with no pause arms itself');
}

// ---- leaving the screen ends the pause -------------------------------------
{
  const a = app();
  a._tapOffer = '{"v":2}';
  a.tapHeard(paused('receive'));
  a.syncTap();
  a.offer = null;          // the screen has nothing to offer: it was left
  a.state.screen = 'home';
  a.syncTap();
  ok(a._tapPaused === false, 'leaving the receive screen ends the pause');
  a.offer = { inv: 'lnbc2', req: 'creqA2', req2: '' };
  a.state.screen = 'confirm';
  a.syncTap();
  ok(a.state.tapArmed === true, 'and the next receive screen arms itself');
}

// ---- the payer: told, and its waiting screens put away ---------------------
{
  const a = app({ screen: 'home', flow: '' });
  a._tapPaying = {};
  a._tapHeldUntil = Date.now() + 12000;
  a.tapHeard(paused('pay'));
  const told = a.upCard('tapPayPaused');
  ok(!!told && /^That phone was let go\./.test(told.reason || '') && a.toasts.length === 0,
    'a payer that stopped linking is told, on its card, in the words the X on the code uses', JSON.stringify({ card: told && told.reason, toasts: a.toasts }));
  ok(a.hid.indexOf('connecting') >= 0 && a.hid.indexOf('nearby') >= 0, 'and CONNECTING and the near card come down', a.hid.join(','));
  ok(a._tapHeldUntil === 0, 'and the connecting latch is let go');
  ok(a._tapPaused !== true, 'a payer pause does not touch the receive screen');
}

// ---- the payer: RESUME, on the spot --------------------------------------------
{
  const a = app({ screen: 'home', flow: '', tapArmed: false });
  a.offer = null;          // home offers nothing: it is where a payer listens
  a.syncTap();
  ok(a.listens === 1 && !!a._tapPaying, 'home listens', String(a.listens));
  ok(!a.upCard('tapPayPaused'), 'and no RESUME card is up while nothing is paused');
  const first = a._tapPaying;
  a.tapHeard(paused('pay'));
  const card = a.upCard('tapPayPaused');
  ok(!!card && card.retry === 'RESUME' && typeof card.go === 'function' && card.tone === 'ask',
    'a paused payer gets a card with RESUME', JSON.stringify(card && { title: card.title, retry: card.retry, tone: card.tone }));
  ok(!!card && /^[A-Z ]+$/.test(card.title || '') && !/[;\u2014!]/.test((card.title || '') + (card.reason || '')),
    'in the app\u2019s card words, no semicolon, dash or exclamation', JSON.stringify(card && { title: card.title, reason: card.reason }));
  ok(a._tapPaying === first, 'and the stopped listen is left as it is');

  // nothing resumes by itself: however many passes come, no new listen
  a.syncTap(); a.syncTap(); a.syncTap();
  ok(a.listens === 1 && a.radio.indexOf('payStop') < 0, 'nothing resumes without the press', a.listens + ' listen(s), ' + a.radio.join(','));

  // RESUME: the stopped listen is let go and a new one starts, as a new screen would
  ok(a.press('tapPayPaused'), 'RESUME is pressed');
  ok(a.listens === 2 && a._tapPaying && a._tapPaying !== first && a.radio.indexOf('payStop') >= 0,
    'RESUME lets the stopped listen go and starts a new one', a.listens + ' listen(s), ' + a.radio.join(','));
  ok(!a.upCard('tapPayPaused') && !a._tapPayPaused, 'and the card is down, nothing paused');
  a.syncTap();
  ok(a.listens === 2, 'and the next pass starts nothing more', String(a.listens));

  // a second pause, on the new listen: the card again, with its own RESUME
  a.tapHeard(paused('pay'));
  ok(!!a.upCard('tapPayPaused'), 'the new listen pauses on its own count, and says so again');

  // leaving home ends the listen: the card goes, and a stale RESUME starts nothing
  const stale = a.upCard('tapPayPaused');
  a.state.screen = 'confirm'; a.state.flow = 'receive';
  a.syncTap();
  ok(!a.upCard('tapPayPaused') && !a._tapPayPaused, 'leaving home takes the card down', JSON.stringify(a.cards.map((c) => c.up)));
  const before = a.listens;
  if (stale && stale.go) stale.go();
  ok(a.listens === before, 'and a RESUME pressed after that starts nothing', a.listens + ' vs ' + before);

  // back home: a new listen, as ever, and no card
  a.state.screen = 'home'; a.state.flow = '';
  a.syncTap();
  ok(a.listens === before + 1 && !a.upCard('tapPayPaused'), 'home again listens afresh, no card', String(a.listens));
  // and the old card's RESUME, pressed now, leaves that live listen alone
  const live = a._tapPaying;
  const stops = a.radio.filter((x) => x === 'payStop').length;
  if (stale && stale.go) stale.go();
  ok(a._tapPaying === live && a.listens === before + 1 && a.radio.filter((x) => x === 'payStop').length === stops,
    'an old RESUME pressed under a new listen leaves it alone', a.listens + ' listen(s)');
}

// ---- RESUME on a listen that paused, after the page started another --------------
{
  const a = app({ screen: 'home', flow: '', tapArmed: false });
  a.offer = null;
  a.syncTap();
  a.tapHeard(paused('pay'));
  const card = a.upCard('tapPayPaused');
  // the listen ran out its own budget and the page started the next one (`tapStartPay`)
  a._tapPaying = null;
  a.syncTap();
  ok(a.listens === 2 && !a.upCard('tapPayPaused'), 'a listen started any other way takes the RESUME card down', a.listens + ' listen(s)');
  const live = a._tapPaying;
  if (card && card.go) card.go();
  ok(a._tapPaying === live && a.listens === 2 && a.radio.indexOf('payStop') < 0, 'and its RESUME, pressed late, starts nothing', a.radio.join(','));
}

// ---- a pause told after the page let the listen go shows no RESUME ------------
{
  const a = app({ screen: 'home', flow: '' });
  a._tapPaying = null;
  a.tapHeard(paused('pay'));
  ok(!a.upCard('tapPayPaused'), 'no RESUME for a listen the page is not running');
}

// ---- the receiver: no RESUME card, TAP is its way back ------------------------
{
  const a = app();
  a._tapOffer = '{"v":2}';
  a.tapHeard(paused('receive'));
  ok(!a.upCard('tapPayPaused'), 'a paused receiver gets no RESUME card');
}

// ---- the native side names the stage the page reads -------------------------
{
  const link = fs.readFileSync(path.join(__dirname, '..', 'Foxy', 'Bluetooth', 'TapLink.swift'), 'utf8');
  ok(/case paused\b/.test(link) && /onEvent\(\.paused, nil\)/.test(link) && /onStage\(\.paused\)/.test(link),
    'Swift: both sides say paused');
  ok(/ev\.stage === 'paused'/.test(src), 'the page reads paused');
}

console.log('\n' + (failed ? failed + ' tap-paused check(s) failed' : 'all tap-paused checks pass'));
process.exit(failed ? 1 : 0);

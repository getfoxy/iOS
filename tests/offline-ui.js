'use strict';
/* offline-ui.js — what the screens offer when the person chose to work offline.
 *
 *     node tests/offline-ui.js
 *
 * Working offline is a state somebody picked and stays in, not a blip. Most of
 * Foxy cannot work in it: a Lightning invoice is the mint's to make, an on-chain
 * address is the mint's to give, a Lightning address has to be resolved and then
 * paid. What can work is Cashu — a request this phone writes itself, answered by
 * pieces already held.
 *
 * So the screens have to say which is which. Greyed rather than hidden, because a
 * control that vanishes leaves somebody hunting for a feature they used
 * yesterday, and every greyed control says why when tapped, because one that
 * looks dead and does nothing reads as a bug.
 *
 * The one that matters most is the receive screen: it asked for an invoice
 * whatever the rail, so opening RECEIVE while offline would spend the three tries
 * and put the person back where they came from with an error.
 */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'build', 'foxy-app.js'), 'utf8');
const markup = fs.readFileSync(path.join(root, 'build', 'markup.html'), 'utf8');
const wallet = fs.readFileSync(path.join(root, 'Web', 'foxy-wallet.js'), 'utf8');
const gate = fs.readFileSync(path.join(root, 'Web', 'foxy-tor-gate.js'), 'utf8');

const R = { pass: 0, fail: 0 };
function check(name, ok, detail) {
  if (ok) { R.pass++; console.log('  OK    ' + name + (detail ? ' — ' + detail : '')); }
  else { R.fail++; console.log('  FAIL  ' + name + (detail ? ' — ' + detail : '')); }
}
function body(src, sig, label) {
  const at = src.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('missing ' + (label || sig));
  let i = src.indexOf('{', at), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(at + 3, i + 1);
}

/* 1 — the predicate, run for real ------------------------------------------ */

const probe = new Function('return {' + body(app, 'offlineNow() {', 'offlineNow') + '}')();
const at = (privacy) => {
  global.window = { FoxyWallet: privacy === null ? null : { privacy: () => privacy } };
  return probe.offlineNow();
};
check('the choice is read from the route', at({ tor: 'connecting', offline: true }) === true);
check('merely connecting is not offline', at({ tor: 'connecting', offline: false }) === false,
  'the gate is up saying so; nothing should be greyed on a screen they cannot see');
check('Tor up is not offline', at({ tor: 'up', offline: false }) === false);
check('no wallet yet does not throw', at(null) === false);
/* Never remembered: `_privacy` surrenders the choice the moment Tor is up, and a
 * screen that cached this would go on grey­ing out controls that work again. */
check('nothing is cached between reads',
  at({ tor: 'connecting', offline: true }) === true && at({ tor: 'up', offline: false }) === false);

/* 2 — the receive screen: one network, and no invoice ----------------------- */

const recv = body(app, 'openReceiveNow() {', 'openReceiveNow');
check('offline forces the Cashu rail', /offlineNow\(\)\)\s*rail\s*=\s*'CASHU'/.test(recv));
/* The early return is the whole point: everything after it asks the mint for an
 * invoice. A gate that only set the rail would still bounce the person out. */
const guard = /if\s*\(this\.offlineNow\(\)\)\s*\{[\s\S]{0,400}?return;\s*\}/.test(recv);
check('and returns before an invoice is ever asked for', guard);
const retAt = recv.search(/if\s*\(this\.offlineNow\(\)\)\s*\{[\s\S]{0,400}?return;\s*\}/);
const askAt = recv.indexOf('W.invoice(');
check('the return really is above the ask', retAt >= 0 && askAt >= 0 && retAt < askAt,
  'offline: ' + retAt + ', invoice: ' + askAt);

const rend = body(app, 'renderReceive(c) {', 'renderReceive');
check('the network chooser refuses offline and says why',
  /pickNetwork[\s\S]{0,200}?offlineNow\(\)[\s\S]{0,120}?offlineNo\(/.test(rend));
check('and the pill is dimmed with it', /networkPillDim/.test(rend) && /networkPillDim/.test(markup));

/* 3 — the send screen: two of four go grey --------------------------------- */

const send = body(app, 'renderSend(c) {', 'renderSend');
check('typing an address refuses offline',
  /pickType[\s\S]{0,200}?offlineNow[\s\S]{0,140}?offlineNo\(/.test(send)
  || /if\s*\(off\)\s*\{\s*this\.offlineNo\(/.test(send));
check('TYPE and CONTACTS are dimmed', /clTypeDim/.test(send) && /clContactsDim/.test(send));
check('and the markup actually applies both opacities',
  /opacity:\{\{ clTypeDim \}\}/.test(markup) && /opacity:\{\{ clContactsDim \}\}/.test(markup));
/* SCAN and PASTE stay live: both can carry a Cashu payment request, which a
 * phone with the right pieces can answer without asking the mint anything. */
check('SCAN and PASTE are left alone', !/clPasteDim/.test(send) && !/clScanDim/.test(send),
  'a request paid from pieces already held needs no route');

const contacts = /goContacts[\s\S]{0,260}?offlineNow\(\)[\s\S]{0,140}?offlineNo\(/.test(app);
check('paying a contact refuses offline', contacts);

/* 4 — no price must not become no spending -------------------------------- */

/* The trap: `satUsd()` is null with no price, so `renderContext`'s cap becomes
 * zero and every typed dollar figure reads as more than the balance, while
 * `amountInSats` cannot convert it either. A keypad left in USD is one that
 * cannot send at all — permanent while offline, which is precisely when an
 * offline payer needs to spend the pieces they already hold. */
const unit = body(app, 'syncUnit() {', 'syncUnit');
check('a keypad in dollars with no price goes back to sats',
  /unit\s*!==\s*'USD'/.test(unit) && /satUsd\(\)/.test(unit) && /unit:\s*'SATS'/.test(unit));
check('and does nothing at all while there is a price',
  /if\s*\(this\.satUsd\(\)\)\s*return;/.test(unit));
check('it runs on every update, not once', /this\.syncUnit\(\)/.test(app));

/* And the NO BITCOIN PRICE card's TRY AGAIN calls refreshBalance, which cannot
 * succeed without a route — so offline it is a loop with no exit but NOT NOW,
 * sitting over somebody who chose this and can read the banner. */
const card = body(app, 'showPriceError() {', 'showPriceError');
check('the price card stays away while offline', /offlineNow\(\)\)\s*return;/.test(card));

/* 5 — a stale price says how stale ----------------------------------------- */

/* `livePrice` is never cleared, so a price that stopped refreshing goes on being
 * shown — and dollar figures go on being computed from it — with nothing to say
 * how old it is. Offline that can be hours. The age is the fix, and it goes in
 * the one label the collapsed pill and the open chart share. */
const PRICE_STANDS_MS = 3 * 60 * 1000;
const ago = new Function('PRICE_STANDS_MS', 'return {' + body(app, 'priceAgo() {', 'priceAgo') + '}')(PRICE_STANDS_MS);
const now = Date.now();
const aged = (agoMs, live) => {
  global.window = { FoxyWallet: { _rateAt: agoMs === null ? 0 : now - agoMs } };
  ago.state = { livePrice: live === undefined ? 84000 : live };
  return ago.priceAgo();
};
const ageCases = [
  [0, '', 'a price fetched just now says nothing'],
  [60 * 1000, '', 'a minute old is still current'],
  [2.9 * 60 * 1000, '', 'under three minutes is the window the app already calls current'],
  [4 * 60 * 1000, '4M AGO', 'four minutes says so'],
  [59 * 60 * 1000, '59M AGO', 'minutes, up to an hour'],
  [90 * 60 * 1000, '1H AGO', 'then hours'],
  [23 * 3600 * 1000, '23H AGO', 'hours, up to a day'],
  [50 * 3600 * 1000, '2D AGO', 'then days'],
  [null, '', 'no stamp says nothing rather than guessing'],
];
let ageOk = 0;
for (const [ms, want, why] of ageCases) {
  if (aged(ms) === want) ageOk++; else check(why, false, 'got ' + JSON.stringify(aged(ms)));
}
check('the price says how old it is, coarsely', ageOk === ageCases.length,
  ageOk + '/' + ageCases.length + ' ages');
check('and with no price there is no age to claim', aged(50 * 3600 * 1000, null) === '');
/* The label must actually incorporate the age — `priceLabel` merely existing
 * proved nothing, and a version that dropped priceAgo() passed this once. */
/* On its own line under the price, in red. */
check('the age line is built from the age, not just named',
  /priceAge: this\.priceAgeWords\(\)/.test(app)
  // given no age, the home line asks priceAgo(); given one (another phone's price), it says that age
  && /priceAgeWords\(ms\) \{[\s\S]{0,800}?if \(!this\.priceAgo\(\)\) return '';/.test(app));
/* Collapsed, the age is red beside the label; opened, it is in the pill under the price that otherwise says the day's change
 * (`deltaText`), in red, so nothing under the price moves when the connection comes and goes. */
check('and the age is red beside the label in the collapsed pill, once',
  (markup.match(/color:var\(--bad\)[^>]*>\{\{ priceAge \}\}/g) || []).length === 1);
check('and opened, the age takes the day-change pill, in red, with held sats first',
  /deltaText: this\.heldPill\(\) \|\| this\.priceAgeWords\(\) \|\| \(chart \? chart\.t : ''\)/.test(app)
  && /deltaInk: \(!this\.heldPill\(\) && this\.priceAgeWords\(\)\) \? 'var\(--bad\)'/.test(app)
  && /color:\{\{ deltaInk \}\};white-space:nowrap">\{\{ deltaText \}\}/.test(markup));
check('and both the pill and the chart use it',
  (markup.match(/\{\{ priceLabel \}\}/g) || []).length === 2,
  'collapsed and expanded share one label');

/* A dated price may be read, and it may name what somebody is owed. It may not
 * decide how much money leaves: a rate hours old converting a typed dollar
 * amount into sats is a real mis-send, and sats need no rate at all.
 *
 * Asking to be paid is the other direction — the person naming the amount is
 * the one carrying the stale price — so that one is allowed and warned about
 * instead of taken away. */
check('offline a SEND keypad is put back into sats',
  /offlineNow\(\) && this\.state\.flow !== 'receive'\)[\s\S]{0,200}?unit:\s*'SATS'/.test(unit));
check('and a RECEIVE keypad is left in dollars',
  /flow !== 'receive'/.test(unit),
  'the person asking is the one who carries a stale price');
check('the warning says what it is based on and how old that is',
  /WARNING: This is based on the price of Bitcoin '\s*\+/.test(app));
/* Only where a figure typed in one unit is put into the other offline (`keypadStale`): dollars for bitcoin, or,
 * now that the dollar balance takes sats too (the owner, 2026-10-22), sats for dollars. Run for real below. */
check('and only offline, typed in the other unit, with a price to convert at',
  /priceWarn: sendHeld \? sendHeld\s*: this\.keypadStale\(\)\s*\? 'WARNING: This is based on the price of Bitcoin '/.test(app)
  && /priceWarnShown: \(sendHeld \|\| this\.keypadStale\(\)\)/.test(app));
check('the markup draws it',
  /\{\{ priceWarn \}\}/.test(markup) && /\{\{ priceWarnShown \}\}/.test(markup),
  'a warning nothing reads is a warning nobody sees');

/* The price itself has to survive being killed, or none of the above has
 * anything to work with: it lived in two variables and died with the app, and a
 * relaunch in airplane mode came up with no price at all twenty-two seconds
 * after being told one. */
check('a price that arrives is written down, not just held',
  // (Build 34) written where the price shown is settled: `_keepMarket`, and 98b-one-price.js `saveFlashState` beside Flash's state
  /save\(K\.rate, \{ rate: (?:n|shown|FoxyWallet\._rate), at: FoxyWallet\._rateAt[ ,}]/.test(wallet));
check('and read back at load',
  /lastPriceBack[\s\S]{0,600}?FoxyWallet\._rateAt = at;/.test(wallet));
check('a stored price outside the sane band is ignored',
  /lastPriceBack[\s\S]{0,400}?n < 5000 \|\| n > 1000000/.test(wallet),
  'a wrong price is worse than none');
check('offline, the last price stands however old it is',
  /age < PRICE_STANDS_MS \|\| this\.offlineNow\(\)/.test(app),
  'three minutes is the window for a fetch that will succeed in a moment');

/* 6 — the way back is in the banner ---------------------------------------- */

check('the banner tap leaves offline rather than explaining Tor',
  /torBannerOffline\) \{[\s\S]{0,400}?leaveOffline/.test(app),
  'the tap on an offline banner has to bring the connection screen');

/* 7 — the mint list, offline ------------------------------------------------
 *
 * A wallet with no route is rebuilt from the keysets a mint gave this phone
 * earlier, so the mints that can be switched to are exactly the ones on file.
 * The rest are greyed, say why under their name, and say it again when tapped —
 * a person could not select a mint at all before this. */
const mintUi = new Function('return {' + body(app, 'mintReachable(url) {', 'mintReachable')
  + ',' + body(app, 'mintDownText(url) {', 'mintDownText')
  + ',' + body(app, 'mintQuietSince(t, now) {', 'mintQuietSince')
  + ',' + body(app, 'offlineNow() {', 'offlineNow') + '}')();
const asPhone = (offline, cached) => {
  global.window = { FoxyWallet: {
    privacy: () => ({ tor: offline ? 'connecting' : 'up', offline: offline }),
    mintCached: (u) => cached.indexOf(String(u)) >= 0,
    mintDown: () => null,
  } };
};

asPhone(true, ['https://m.test']);
check('offline, a mint whose keysets are on file can be switched to',
  mintUi.mintReachable('https://m.test') === true);
check('and one whose are not cannot',
  mintUi.mintReachable('https://other.test') === false);
check('the row says why, under the name',
  mintUi.mintDownText('https://other.test') === 'needs a connection',
  JSON.stringify(mintUi.mintDownText('https://other.test')));
check('and the usable one says nothing',
  mintUi.mintDownText('https://m.test') === '');

asPhone(false, []);
check('with a route every mint is reachable, cache or no cache',
  mintUi.mintReachable('https://other.test') === true);
check('and nothing is labelled', mintUi.mintDownText('https://other.test') === '');

check('the row is dimmed by what the render decided, not by a guess',
  /dim: \(reach \|\| histPick\) \? '1' : '0.4'/.test(app));
check('and the markup really binds it',
  /opacity:\{\{ m\.dim \}\}/.test(markup),
  'a computed dim nothing reads is a dim nobody sees');
check('a tap on a greyed mint says why rather than doing nothing',
  /!reach \? \(\(\) => this\.offlineNo\(/.test(app));

/* 8 — money that is out there and can still be taken away ------------------
 *
 * Every other thing the history ring turns for is money in Foxy's own hands
 * that needs time: a broadcast, a redeem, a bill being collected. Nobody can
 * take those away. A payment accepted while both phones were offline is the one
 * kind somebody else can still make disappear, and it is counted in the balance
 * while they can — so it rings red and the row says what it is, rather than
 * sitting in a list reading "Pending". */
check('the history ring turns red for a payment that can still be taken back',
  /const atRisk = someOf\(W21 && W21\.trustedWaiting\)/.test(app));
check('and red beats amber, so one glance tells them apart',
  /histRingInk = \(atRisk \|\| short \|\| changeTodo\) \? RISK_RED : waiting \? AMBER/.test(app));
check('and it turns at all',
  /histRing = \(atRisk \|\| waiting \|\| short \|\| changeTodo\) \? 'foxyRing/.test(app));

check('the row says AT RISK rather than Pending',
  /t\.failed \? 'Failed' : t\.atRisk \? 'AT RISK/.test(app));
check('in the colour of something wrong, not of something slow',
  // (an invoice's own row that expired is grey first, Build 33: no failure, and never at risk)
  /metaColor: (t\.invoice === 'expired' \? '[^']*' : )?\(t\.failed \|\| t\.atRisk \|\| (A\.)?flagged\.has\(t\)\) \? 'var\(--bad\)'/.test(app));
check('and the tile matches it',
  /tileBg: (t\.invoice === 'expired' \? '[^']*' : )?\(t\.failed \|\| t\.atRisk \|\| (A\.)?flagged\.has\(t\)\) \? 'var\(--bad\)'/.test(app));
check('a row is at risk only while it is still waiting',
  /atRisk: !!t\.trusted && !t\.settled && t\.state !== 'failed'/.test(app),
  'the claim settles the same entry, and settled money is ordinary money');

// (a card's payment taken offline says SETTLES ONLINE there instead: it is received, and nobody else can take it)
// (after NOT PAID, since a09a184c: a payment a till kept for its shop is not paid, whatever else it is)
// (and a cashier's payment written off at a Seed Replace says WRITTEN OFF, not FAILED: 98a-replace-write-off.js; it is never
//  at risk, being failed, so AT RISK still comes first)
check('the detail screen says AT RISK where it would say PENDING',
  // (Build 33: a payment that did not go and pieces spent elsewhere say so, then an invoice's own row, after WRITTEN OFF and before FAILED)
  // (Build 35 1A: an unclaimed locked send says NOT PICKED UP YET before PENDING)
  /txStatus: tx\.tillKept \? 'NOT PAID' : tx\.highRisk \? 'HIGH RISK' : tx\.atRisk \? 'AT RISK' : tx\.writtenOff \? 'WRITTEN OFF'\s*: tx\.didNotGo \? 'DID NOT GO' : tx\.spentElsewhere \? 'SPENT ELSEWHERE' : tx\.cidSpent \? 'TAKEN BACK OR COLLECTED' : tx\.invoice === 'expired' \? 'EXPIRED' : tx\.invoice === 'waiting' \? 'NOT PAID YET' : tx\.failed \? 'FAILED' : tx\.cardWaits \? 'SETTLES ONLINE' : \(tx\.pending && tx\.dir === 'out' && txLocked && !tx\.card\) \? 'NOT PICKED UP YET' : tx\.pending \? 'PENDING' : 'COMPLETE'/.test(app));
check('and explains what that means, in the person\u2019s words',
  /txAtRiskLine[\s\S]{0,240}?spend their copy and take it back/.test(app));
check('and the markup really draws that explanation',
  /\{\{ txAtRiskLine \}\}/.test(markup) && /\{\{ txStatusInk \}\}/.test(markup),
  'a line nothing reads is a line nobody sees');

/* 9 — the four gates that have to agree about one question ------------------
 *
 * "Can this phone reach anything." Tor's `up` is a circuit Foxy built and it
 * outlives the interface by up to its whole deadline; the path monitor is the
 * system's answer and it is current. Four places ask, and every time one of
 * them believed the older answer the app argued with itself:
 *
 *   the gate said NO CONNECTION while `setOffline` refused the choice, and the
 *   two looped until there was no way in;
 *   `routeOpen` said the route was open, so a send tried to swap instead of
 *   using pieces on hand, a payer kept a lock it could not make, and a receiver
 *   recorded the net of change it could not make;
 *   and `_privacy` threw the person's choice away on the next push.
 *
 * Only a definite 'none' counts in any of them: 'unknown', before the monitor's
 * first word, is not an accusation that the phone is off the air. */
check('the gate: no interface is no route, whatever Tor says',
  /if \(p && p\.network === 'none' && !p\.offline\) return false;/.test(gate),
  'through()');
check('the gate: and NO CONNECTION is the honest screen even unprotected',
  /return !!p && p\.network === 'none';\s*\}/.test(gate), 'noNetwork()');
check('the wallet: routeOpen agrees',
  /if \(privacy\.network === 'none'\) return false;/.test(wallet), 'routeOpen()');
check('the wallet: setOffline agrees',
  /var reallyUp = privacy\.tor === 'up' && privacy\.network !== 'none';[\s\S]{0,900}?privacy\.offline = !!on && \(!!chosen \|\| !reallyUp\);/.test(wallet),
  'the automatic choice yields to a route; the holder\'s own (chosen) sticks');
check('the wallet: and a push does not throw the choice away',
  /offline: !!privacy\.offline[\s\S]{0,300}?String\(next\.network \|\| 'unknown'\) !== 'none'/
    .test(wallet), '_privacy');

/* 10 — a payment handed over is not the payer's to take back -----------------
 *
 * RECLAIM is a swap that takes a token's proofs back. It exists for a token
 * that was made and never handed to anybody. Offered on a payment that crossed
 * a tap it is a double spend, and the receiver is the one who cannot see it
 * coming: with no route they are holding it on trust, unswapped, exactly
 * because they agreed to that risk. One phone reclaimed one and the other
 * read `spent by the payer`. */
check('a payment that crossed a tap is marked as handed over',
  /if \(req && req\.viaTap && W\.tag\)[\s\S]{0,80}?handed: 'tap'/.test(app));
check('and the token is kept, because an unconfirmed tap may not have arrived',
  /handedByTap: meta\.handed === 'tap'/.test(app) && /txHasToken: !!txText,/.test(app),
  'showing it again hands it to the same person, which is not a double spend');
check('but it is never offered back',
  /txCanReclaim: !!tx\.token && tx\.dir !== 'in' && !tx\.handedByTap && !txLocked && !this\.offlineNow\(\)/.test(app),
  'RECLAIM swaps the proofs away from whoever is holding them on trust');
check('and the markup really gates the button on it',
  /<sc-if value="\{\{ txCanReclaim \}\}">/.test(markup),
  'a computed guard nothing reads guards nothing');

check('a payment still on its way is not announced as one that happened',
  /if \(tags\.inflight\) return;/.test(app),
  'the history pass announces settled entries, and a token exists before it is handed over');
check('and the mark is cleared the moment it lands or fails',
  (app.match(/W\.tag\((?:r|made)\.hash, \{ inflight: false \}\)/g) || []).length >= 3,
  'delivered, refused, and made-but-undelivered');

/* Offline, asking to be paid: dollars typed stay dollars, sats typed stay sats --
 *
 * This phone's bitcoin price may be hours old, so it does not convert the
 * figure it asks for: dollars typed are asked as dollars, and the paying
 * phone, which has a current rate, says what that makes in sats and offers it
 * back. It used to go further and lock the keypad into dollars offline. The
 * owner, 2026-10-22: "setting an amount should always allow a dollar amount
 * or the user to switch to enter a sat amount", so the swap is there offline
 * as online, and sats typed are asked as sats, which need no price at all.
 * What is still pinned: no conversion this phone refuses to make goes out,
 * a swap converts the figure rather than relabelling it, a send offline is
 * still in sats, and the price's age is said under a figure put through it. */
{
  const only = new Function('return {' + body(app, 'dollarsOnly() {', 'dollarsOnly') + ','
    + body(app, 'syncUnit() {', 'syncUnit') + ',' + body(app, 'toggleUnit() {', 'toggleUnit') + ','
    + body(app, 'centsOfSats(sats, px) {', 'centsOfSats') + ',' + body(app, 'keypadStale() {', 'keypadStale') + '}')();
  const put = (o) => {
    only.state = Object.assign({ flow: 'receive', unit: 'SATS', screen: 'amount' }, o.state || {});
    only.offlineNow = () => o.offline !== false;
    only.satUsd = () => (o.price === undefined ? 84000 / 1e8 : o.price);
    only.px = () => (only.satUsd() || 0) * 1e8;
    only.keypadLocked = () => false;
    only.usdKeypad = () => false;
    only.toasts = [];
    only.toast = (m) => only.toasts.push(String(m));
    only._set = null;
    only.setState = (u) => {
      const patch = typeof u === 'function' ? u(only.state) : u;
      only._set = patch; Object.assign(only.state, patch);
    };
    return only;
  };
  check('offline, dollars typed to be paid into bitcoin are asked as dollars',
    put({ state: { unit: 'USD' } }).dollarsOnly() === true);
  check('and sats typed are asked as sats: no lock into dollars',
    put({}).dollarsOnly() === false);
  check('with a route it is the person\'s choice as before',
    put({ offline: false, state: { unit: 'USD' } }).dollarsOnly() === false);
  check('sending offline is unchanged: sats, which need no rate',
    put({ state: { flow: 'send', unit: 'USD' } }).dollarsOnly() === false);
  check('and with no price ever seen there is nothing to type dollars against',
    put({ price: null, state: { unit: 'USD' } }).dollarsOnly() === false,
    'the keypad stays in sats rather than offering a unit it cannot use');

  const left = put({ state: { amount: '2100' } });
  left.syncUnit();
  check('offline, a receive keypad in sats is left in sats, with the figure as typed',
    left.state.unit === 'SATS' && left.state.amount === '2100' && left._set === null, JSON.stringify(left.state));
  const swapped = put({ state: { amount: '2100' } });
  swapped.toggleUnit();
  check('and its swap works offline, with no word against it',
    swapped.state.unit === 'USD' && swapped.toasts.length === 0, JSON.stringify({ state: swapped.state, toasts: swapped.toasts }));
  check('the figure is converted, not relabelled',
    swapped.state.amount === '1.76', swapped.state.amount
      + ' \u2014 2,100 sats at $84,000 is $1.76, and calling it $2,100 is eighty thousand times the money');
  swapped.toggleUnit();
  check('and back, to the sats the dollars make', swapped.state.unit === 'SATS' && swapped.state.amount === '2095', JSON.stringify(swapped.state));
  const sending = put({ state: { flow: 'send', unit: 'USD' } });
  sending.syncUnit();
  check('while a send offline still goes back to sats',
    sending.state.unit === 'SATS', JSON.stringify(sending.state));

  check('the price\'s age is said under dollars typed for bitcoin offline',
    put({ state: { unit: 'USD' } }).keypadStale() === true && put({}).keypadStale() === false
    && put({ offline: false, state: { unit: 'USD' } }).keypadStale() === false);
  const usdBal = put({ state: { unit: 'SATS' } });
  usdBal.usdKeypad = () => true;
  check('and under sats typed for the dollar balance offline, which are put into cents at it',
    usdBal.keypadStale() === true && (usdBal.state.unit = 'USD', usdBal.keypadStale() === false));

  check('the sats line under the figure is dropped where dollars are asked as dollars',
    /if \(this\.dollarsOnly\(\)\) return '';/.test(app),
    'amountSub, 23-render-home-and-amount.js');
  check('the swap control is hidden only on a card\'s own dollar amounts',
    /swapVis: \(this\.keypadLocked && this\.keypadLocked\(\)\) \? 'hidden' : 'visible'/.test(app)
    && !/swapVis: this\.dollarsOnly\(\)/.test(app)
    && /visibility:\{\{ swapVis \}\};pointer-events:\{\{ swapPE \}\}[^>]*toggleUnit|toggleUnit[^>]*visibility:\{\{ swapVis \}\}/.test(markup),
    'hidden, not removed: taking it out of the flow moves the keypad mid-entry');
  check('and toggleUnit no longer refuses offline',
    !/Offline, Foxy asks in dollars/.test(app), 'toggleUnit');
  check('the request that goes out names the dollars, not a conversion',
    /if \(this\.dollarsOnly\(\)\) \{\s*const cents = Math\.round\(\(parseFloat\(s\.amount\)/.test(app),
    'cashuRequest');
}

/* ---- a code too dense to read is animated, and one that is not is not -------
 *
 * `qrTooDense` measured this and nothing acted on it. A request
 * carrying both an onion address and a Nostr profile is 93 modules, which is
 * 2.6 points each in the box an iPhone XS gives it; phone cameras want about three,
 * and more at an angle or in poor light. So the code was drawn, and it could
 * not be scanned, and the same code read fine on the bigger phone. The measurement now drives the same animated frames the token
 * screen has always used.
 */
function densityDrives() {
  /* The measurement itself has no harness here — `qr()` needs `window.qrcode`,
   * which this source-level test does not load — so what is held is the wiring:
   * that the screen asks the measurement rather than guessing, and draws the
   * frames the token screen already draws. */
  check('the receive screen animates on that measurement, not on a guess',
    /const animate = !!\(text && this\.qrDense\(text\)\)/.test(app)
    && /qrDense\(text\) \{[\s\S]{0,400}W\.qrTooDense\(t\)/.test(app),
    'syncReqQr asks qrDense, which asks qrTooDense once per request');
  check('and the frames it draws are the ones the token screen already uses',
    /syncReqQr\(\)[\s\S]{0,1600}W\.animatedQr\(text, this\.REQ_QR\.fragment\)/.test(app),
    'the same UR frames cashu.me and Foxy both read');
  check('the image it writes into is on the receive screen',
    /data-req-qr="1"/.test(markup), 'markup.html');
  check('and the driver runs on every update, as the token one does',
    /this\.syncTokenQr\(\);[\s\S]{0,200}this\.syncReqQr\(\);/.test(app),
    '19-update-keypad-balance.js');
}

densityDrives();

/* ---- an invoice of your own does not refuse somebody else's payment --------
 *
 * `refuseSwitchWhileBusy` counts a watched invoice as busy, and rightly for a
 * mint switch the PERSON asked for: the live watch claims at whichever mint is
 * connected. But a cross-mint payment reached for the same guard and refused
 * the payment — "Wait for the payment to finish before switching mints", about
 * an invoice of the payer's own that had nothing to do with it.
 *
 * The watch is stopped instead. Nothing is lost: the quote is written down with
 * the mint that issued it, and the sweep claims it there on the next connect.
 */
{
  const src2 = app;
  check('a crossing asks whether money is moving, not whether a screen is busy',
    /tapCrossMint[\s\S]{0,2600}if \(this\.moneyMoving\(\)\) \{/.test(src2),
    '26d-tap.js');
  check('and a watched invoice is stopped rather than used to refuse the payment',
    /tapCrossMint[\s\S]{0,3000}if \(this\._watching\) \{[\s\S]{0,260}this\.stopReceive\(\);/.test(src2),
    'the sweep claims it at the mint that issued it');
  check('the quote is written down with its own mint, which is what makes that safe',
    /mint: mintOf\(w\),/.test(wallet),
    '15-receiving.js');
  check('money genuinely in flight still stops it',
    /moneyMoving\(\) \{[\s\S]{0,320}proofLockDepth\(\) > 0[\s\S]{0,120}_sendRun/.test(src2),
    'a swap or a melt holding the proof lock');
}

/* ---- a connection on its way is not a connection that is not coming ------------
 *
 * Foxy opens, and comes back from the background, working offline for the few
 * seconds Tor takes to connect. The banner says SECURING YOUR CONNECTION then,
 * and what is scanned in those seconds is not turned away: an invoice goes to
 * the confirmation, whose button reads CHECKING (tests/home-first.js runs it;
 * tests/send-fee-check.js draws it). Here is the wiring, which a run of the
 * screens would not notice losing: that the question is the wallet's, the
 * banner's own; that a scan still turns away what it always turned away; and
 * that every update keeps the confirmation up with the route.
 */
{
  check('"coming" is asked of the wallet, from the record the banner is drawn from',
    /connecting\(\) \{[\s\S]{0,260}W\.routeComing\(\)/.test(app)
    && /routeComing: function \(\) \{ return routeComing\(\); \}/.test(wallet)
    && /making = offline && !noNet && \(p\.tor === 'connecting' \|\| p\.tor === 'stuck'\)/.test(app),
    'the banner\'s `making` and the wallet\'s `routeComing` are one reading');
  check('and not a signal of the page\'s own: no clock, no memory of it',
    !/connecting\(\) \{[\s\S]{0,300}(Date\.now|setTimeout|this\._)/.test(body(app, 'connecting() {', 'connecting')),
    'read live, as offlineNow is');
  const accept = body(app, 'acceptTarget(text) {', 'acceptTarget');
  check('an invoice is turned away offline only when no connection is coming',
    /if \(off && !this\.connecting\(\)\) \{[\s\S]{0,260}this\.offlineInvoiceCard\(\);\s*return true;/.test(accept),
    'the card is the same one, from the same function');
  /* To the confirmation first, which says it is paid as a token, and SEND makes it (QR-C1): no token is made at the scan,
   * which put one on screen for a payee to scan before the payer had read the amount. */
  check('the mint\'s own invoice goes to the token confirmation first when no connection is coming, and no token is made at the scan',
    accept.search(/if \(off && !this\.connecting\(\) && W\.invoiceFromThisMint && W\.invoiceFromThisMint\(t\)\) \{[\s\S]{0,400}screen: 'sendConfirm'[\s\S]{0,300}payAsToken: t/) >= 0
    && !/payThisMintWithToken/.test(accept)
    && accept.search(/off && !this\.connecting\(\) && W\.invoiceFromThisMint/) < accept.search(/if \(off && !this\.connecting\(\)\) \{/),
    'only with no connection coming (one on its way goes to the ordinary confirmation), and SEND on the confirmation makes it');
  check('and that confirmation\'s SEND is what makes the token',
    /payAsTokenSpec\(\) \{[\s\S]{0,900}go: \(\) => this\.payThisMintWithToken\(sats\)/.test(app)
    && /'PAID AS', value: 'A TOKEN'/.test(app),
    'the amount, PAID AS A TOKEN, and SEND');
  check('one that is coming goes to the confirmation, and nothing in acceptTarget asks the mint anything any more',
    /if \(off\) \{[^}]{0,200}overLightning\(\);\s*return true;\s*\}/.test(accept)
    && !/learnThisMintNode|mintNodeKnown/.test(accept),
    'the question of whose invoice it is went with the USE CASHU card on 2026-11-01: an invoice of this mint is paid through the mint like any other');
  check('a lightning address and a request never had an offline refusal at the scan, and have none now',
    !/kind === 'lnurl'[\s\S]{0,600}offlineInvoiceCard/.test(accept) && !/kind === 'request'[\s\S]{0,200}offline/.test(accept),
    'they reach their screens; the confirmation is what waits');
  check('the card for no connection is one function, which the scan and the confirmation both call',
    /offlineInvoiceCard\(\) \{[\s\S]{0,300}blockedCard\('offlineInvoice'/.test(app)
    && /notOnlineCard\(\) \{[\s\S]{0,200}this\.offlineInvoiceCard\(\)/.test(app),
    'the same words, wherever it comes up');
  const update = body(app, 'componentDidUpdate(prevProps, prevState) {', 'componentDidUpdate');
  check('every update keeps the send confirmation up with the route',
    /this\.syncSend\(\);/.test(update) && !/quoteSendFee\(\)/.test(update.replace(/\/\*[\s\S]*?\*\//g, '')),
    'the route coming up is an update (onPrivacy → routeAt), and asks what the screen needs by itself');
  check('and a route change is an update',
    /* (the handler's own lines up to the update, comments taken out: only guarded calls of the app's own, such as 12-receive.js
     * `inboxWakeRoute`, may come before it, nothing that returns) */
    (() => {
      const at = app.indexOf('W.onPrivacy(() => {');
      const upd = at < 0 ? -1 : app.indexOf('this.setState({ routeAt: Date.now() });', at);
      if (upd < 0) return false;
      const before = app.slice(at + 'W.onPrivacy(() => {'.length, upd).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
      return before.split('\n').map((l) => l.trim()).filter(Boolean).every((l) => /^if \(this\.(\w+)\) this\.\1\(\);$/.test(l));
    })(),
    '06-wallet-boot-and-restore.js');
  const sync = body(app, 'syncSend() {', 'syncSend');
  check('it remembers that the confirmation waited, to tell a connection that does not come',
    /this\._sendWaited = key/.test(sync) && /this\.notOnlineCard\(\)/.test(sync) && /this\.offlineNow\(\)/.test(sync),
    'and says nothing of one that did');
  const quote = body(app, 'quoteSendFee() {', 'quoteSendFee');
  check('nothing is asked while there is no route, and what is asked is asked again by nothing but the route',
    /if \(this\.offlineNow\(\)\) \{[\s\S]{0,260}return;\s*\}\s*this\._quotedFor = target;/.test(quote),
    'the early return is above the marking, so the next update asks');
  check('an answer to an older question is nothing to this one',
    /const stale = \(\) => run !== this\._askRun;/.test(quote) && (quote.match(/if \(stale\(\)\)/g) || []).length === 3,
    'three places an answer lands');
  const hold = body(app, 'confirmSpec() {', 'confirmSpec');
  check('the button and the FEE row read one state',
    /const held = asks && \(this\.connecting\(\) \|\| !!s\.quotingFee \|\| this\.sendToAsk\(\)\);/.test(hold)
    && /: held \? 'CHECKING…' : 'UNKNOWN'/.test(hold)
    && /cta: held \? 'CHECKING…' : \(asks && !out\) \? 'PAY '/.test(hold) && /ctaBusy: held,/.test(hold) && /go: held \? \(\) => \{\} : \(\) => this\.startSend\(\)/.test(hold),
    'one `held`');
  check('and the request\'s the same, where its route is part of how it is paid',
    /const held = !!\(sats > 0 && this\.connecting\(\) && this\.requestNeedsRoute\(req\)\);/.test(app)
    /* `held` first in the hold, which since 38205ad also holds the button
     * while an owed move is collected (COLLECTING…); the route's hold is the
     * one this is about, and it is still there, on the button and its busy. */
    // (and while a swap from the other balance is made first, SWAPPING…, 26l-pay-from.js `pfSwapThenPay`)
    && /go: \(held \|\| s\.reqCollecting \|\| s\.reqSwapping\) \? \(\) => \{\} : \(\) => this\.makeTokenForRequest\(\)/.test(app)
    && /ctaBusy: held \|\| !!s\.reqBusy \|\| !!s\.reqCollecting \|\| !!s\.reqSwapping,/.test(app),
    'requestSpec');
}

console.log('\n' + (R.fail ? 'FAILED ' + R.fail : 'PASSED ' + R.pass) + ' of ' + (R.pass + R.fail));
process.exit(R.fail ? 1 : 0);

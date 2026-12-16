'use strict';
/* kept-token.js — a claimed payment's token stays in history, within a budget.
 *
 *     node tests/kept-token.js
 *
 * A token used to be deleted the moment it was claimed. Then somebody says
 * they never got their money, or their change, and there is nothing to show
 * them. Now the text moves from `token` (not claimed: RECLAIM is offered) to
 * `kept` (claimed: SHOW QR and SHARE TOKEN only), so they can scan it with any
 * Cashu wallet and be told it was already claimed. The receiver keeps the
 * payer's change the same way, as `changeToken`.
 */
const fs = require('fs');
const path = require('path');
const { loadReal } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const token = (secret) => 'cashuA' + Buffer.from(JSON.stringify({
  token: [{ mint: 'https://m.test', proofs: [{ amount: 8, id: '009a1f293253e41e', secret, C: '02' + 'ab'.repeat(32) }] }],
})).toString('base64url');

{
  const t = token('one');
  const c = loadReal({ storage: { 'foxy.txmeta': JSON.stringify({ a: { token: t, note: 'lunch' }, b: { token: token('two') } }) } });
  const W = c.W || c.window.FoxyWallet;
  const store = c.storage || c.window.localStorage;
  ok(W.forgetClaimedToken(t) !== undefined, 'a claimed token is forgotten without throwing');
  const m = JSON.parse(store.getItem('foxy.txmeta'));
  ok(m.a.kept === t && !('token' in m.a), 'its text moves from token to kept', JSON.stringify(Object.keys(m.a)));
  ok(m.a.note === 'lunch', 'and the rest of the entry is untouched');
  ok(!!m.b.token && !m.b.kept, 'a payment not yet claimed keeps its token as it was');
}

{
  const t = token('three');
  const big = 'x'.repeat(1600000);
  const c = loadReal({ storage: { 'foxy.txmeta': JSON.stringify({
    old: { kept: big }, owed: { token: big, changeToken: 'c'.repeat(10) }, now: { token: t },
  }) } });
  const W = c.W || c.window.FoxyWallet;
  const store = c.storage || c.window.localStorage;
  W.forgetClaimedToken(t);
  const m = JSON.parse(store.getItem('foxy.txmeta'));
  ok(!m.old.kept, 'over the budget, the oldest kept text goes first');
  ok(m.owed.token === big, 'an unclaimed token is never trimmed, whatever its size');
  ok(m.now.kept === t, 'and the one just claimed is kept');
}

const lost = read('build/wallet/04-lost-answers.js');
const deliver = read('build/wallet/07-request-delivery.js');
const split = read('build/wallet/19-bill-split.js');
const hist = read('build/app/26-render-history-and-contacts.js');
const markup = read('build/markup.html');
ok(/function trimKeptTokens\(all, budget\) \{\s*var BUDGET = 500000;/.test(lost), 'the budget is half a million characters (half a megabyte, as WebKit counts)');
ok(/changeToken/.test(deliver) && /changeToken/.test(split), 'the receiver keeps the change it made, both ways it is made');
ok(/tx\.token \|\| \(tx\.dir === 'in' \? tx\.changeToken : tx\.kept\)/.test(hist),
   'history shows the unclaimed token, else the change or the kept one');
ok(/txCanReclaim: !!tx\.token && tx\.dir !== 'in'/.test(hist), 'RECLAIM is offered only for a token not yet claimed');
ok(/PAYER CHANGE TOKENS/.test(hist) && /PAYMENT TOKEN \\u00b7 CLAIMED/.test(hist), 'and the card says which it is');
ok(/txTokenTitle/.test(markup) && /txTokenNoteShown/.test(markup), 'the title and note are on the screen');

const send = read('build/app/03-send.js');
const sent = read('build/app/24-render-receive-and-send.js');
ok(/if \(this\.state\.screen === 'sendDone' \|\| this\.state\.sendPhase\) \{\s*this\.toConfirm\(\);\s*\}\s*\/\/ not enough money/.test(send),
   'a failed send leaves SENDING at once, before any card');
ok(/insufficient\|balance\|not enough/.test(send), '"Not enough ecash" is a balance problem, not a lost connection');
ok(/sendStopWaiting: \(\) => \{[\s\S]{0,1600}?sendSlow: false, sendPhase: null/.test(sent),
   'STOP WAITING clears the sending mark, so the phone listens for a tap again');

const tidy = read('build/app/07-history-tokens-mints.js');
const native = read('Foxy/FoxyWebView.swift');
const route = read('Foxy/Network/Route.swift');
ok(/_putAway\(true\)/.test(native) && /FoxyWallet\._tidying/.test(native)
   && /Route\.leaving\(money: money, tidying: tidying, out: out,/.test(native)
   && /static let waitForMoney: TimeInterval = 20\n/.test(route)
   && /if waited > waitForMoney \{ return \.leave\(/.test(route) && /if money > 0 \|\| tidying \{ return \.wait \}/.test(route),
   'and the phone holds Tor up while it runs, twenty seconds at most');
// the door shuts as the work ends, and is shut again all the while Tor is held on the network (`hold`), which ends in `park`
ok(/Route\.shutDoor\(\)\s*DispatchQueue\.main\.asyncAfter\(deadline: \.now\(\) \+ after\) \{ hold\(\) \}/.test(native)
   && /func hold\(\) \{[\s\S]{0,900}?park\(\)[\s\S]{0,700}?Route\.shutDoor\(\)\s*DispatchQueue\.main\.asyncAfter\(deadline: \.now\(\) \+ 0\.5\) \{ hold\(\) \}/.test(native)
   && /guard !shut\(\) else \{[\s\S]{0,200}?return nil/.test(route)
   && (native.match(/Route\.openDoor\(\)/g) || []).length >= 3,
   'then nothing new leaves until Tor is off the network, and coming back opens the door');
ok(/TIDY_AWAY_STOP = 12000;/.test(tidy)
   && /if \(this\._putAway && Date\.now\(\) - \(this\._putAwayAt \|\| 0\) > this\.TIDY_AWAY_STOP\) \{[\s\S]{0,200}?this\._tidyOwed = true;[\s\S]{0,140}?return;/.test(tidy),
   'no new swap starts after twelve seconds away, so none is cut off at twenty');
// (nor while a card's sheet is up: `cardSheetUp`, the card's tap time first)
ok(/this\.movingMints\(\) \|\| this\._changeDueAt( \|\| \(W\.cardSheetUp && W\.cardSheetUp\(\)\))?\) \{ this\.tidyChangeLater\(more\); return; \}/.test(tidy),
   'but not while change is on its way back to this phone');
ok(/tidySteps: function \(\) \{/.test(read('build/wallet/19-bill-split.js')), 'the wallet says how many swaps that is');
ok(/if TorReturn\.returnFindsRouteUp\(ready: ready, wasParked: wasParked, away: away,/.test(read('Foxy/Tor/TorService.swift'))
   // (and never over a SOCKS listener that does not answer: `listenerUp` false is a Tor iOS broke in its sleep, set up again)
   && /guard ready, !wasParked, listenerUp != false else \{ return false \}\s*return min\(away, sinceBroughtBack \?\? away\) < upLeftAlone/.test(read('Foxy/Tor/TorReturn.swift'))
   && /static let upLeftAlone: TimeInterval = 30\n/.test(read('Foxy/Tor/TorReturn.swift')),
   'back while Tor was being kept up, it is left alone and the swap is not cut');
// whether the time away is known reaches Tor on every return: worked out in `appBecameActive` and handed on under that name
{
  const became = native.slice(native.indexOf('@objc private func appBecameActive() {'), native.indexOf('/// Whether the cover over a return comes off now'));
  const bridgeSrc = read('Foxy/Bridge/FoxyBridge.swift');
  ok(/var leftKnown = TorReturn\.leftKnown\(wentAway: wentAway, firstFront: !everActive,\s*sinceLaunch: Date\(\)\.timeIntervalSince\(launchedAt\)\)/.test(became)
     && /if !wentAway && !everActive, let background = launchedInBackground \{ leftKnown = !background \}/.test(became)
     && became.indexOf('everActive = true') > became.indexOf('leftKnown = !background')
     && /bridge\.torResumed\(away: away, leftKnown: leftKnown\)/.test(became)
     && /func torResumed\(away: Int, leftKnown: Bool\) \{[\s\S]{0,40}?TorService\.resumed\(away: TimeInterval\(away\), leftKnown: leftKnown\)/.test(bridgeSrc),
     'a return works out whether its time away is known, and hands that to Tor under its own name');
  // and how the run began is iOS's word as the view loads, not the clock: already active, the first return heard is a focus given back
  ok(/let state = UIApplication\.shared\.applicationState\s*if state == \.active \{ everActive = true \}\s*launchedInBackground = state == \.background/.test(native)
     && native.indexOf('launchedInBackground = state == .background') > native.indexOf('selector: #selector(appBecameActive)'),
     'a run already active as the view loads counts as in front before; one in the background as launched there');
}
{
  const paid = read('build/app/15-paid-wake-keyboard.js');
  const at = (s) => paid.indexOf(s);
  ok(at('const told = W.tapChangeKept(true);') > 0 && at('const told = W.tapChangeKept(true);') < at('this.changeArrived(net, changeShort);'),
     'the receiver is told the change was kept before the link is let go');
  ok(/if \(this\._ackHold && Date\.now\(\) < this\._ackHold\) return true;/.test(read('build/app/26d-tap.js')),
     'and the link is held while that word goes out');
}
{
  const lock = read('build/wallet/02-dleq-lock-holds-imports.js');
  ok(/if \(proofGaveUpAt >= asked && \/\^\(sendToken\|pay\|payLnurl\)\$\/\.test/.test(lock) && /stopped\.foxyStopped = true;/.test(lock),
     'a send still waiting its turn when the person stops waiting is not made');
  ok(/if \(W && W\.giveUpWaiting\) W\.giveUpWaiting\(\);/.test(sent) && /Stopped\. The payment was not made\./.test(sent),
     'STOP WAITING says so, and tells the wallet');
  ok(/this\.sendBehindChange\(\) \? 'FINISHING CHANGE' : 'SENDING'/.test(sent), 'and a send that is behind the top-up says FINISHING CHANGE');
}
{
  const pool = read('build/wallet/05-paying-this-mint.js');
  ok(/var PIECES_LOW = 6;/.test(pool) && /if \(count\[d\] > PIECES_LOW\) return;/.test(pool) && /if \(count\[d\] <= DEEP_LOW\) \{/.test(pool),
     'a tier is refilled once it is half gone, not at the first piece spent');
}
// the pill had a mint half and a balance half; the mint is the card's heading now, at every mint (tests/home-shield.js)
ok(/goMintHeading: \(\) => this\.goSwitchMint\(\),/.test(read('build/app/23-render-home-and-amount.js'))
   && /tap: \(\) => this\.goHistoryIn\('sat'\),/.test(read('build/app/23-render-home-and-amount.js')),
   'the money card: its mint heading to the mints, the balance pill to history');
{
  const tidy2 = read('build/app/07-history-tokens-mints.js');
  ok(/if \(!this\._putAway\) \{ this\._tidyOwed = true; this\._tidyMore = !!more; return; \}/.test(tidy2),
     'a top-up only runs with Foxy put away; in the foreground it is only noted');
  ok(/tidyChangeNow\(\) \{\s*this\._tidyOwed = true;\s*this\._tidyAt = 0;\s*\}/.test(tidy2), 'a payment notes one, and sets the twenty-second rule aside');
  // (or with a pile big enough to merge: tests/pile-merge.js)
  ok(/if \(this\._tidyOwed \|\| this\._tidyT( \|\| mergeDue)?\) this\.tidyChangeLater\(this\._tidyMore\);/.test(tidy2), 'put away, it starts');
  ok(/W\.topUpClosing\(\)/.test(tidy2) && /\}, 18000\);/.test(tidy2), 'and at eighteen seconds a swap still out has its piece checked');
  ok(!/changeMakingShow|data-foxy-making-change/.test(tidy2), 'there is no MAKING CHANGE screen');
  const lost = read('build/wallet/04-lost-answers.js');
  ok(/if \(rec\.freeInputs\) \{[\s\S]{0,300}?writeSwap\(rec\);\s*return 0;/.test(lost), 'a piece checked unspent at the close is not held');
  ok(/topUpClosing: function \(\) \{/.test(read('build/wallet/19-bill-split.js')), 'the wallet does that check');
}
{
  ok(/static let beyond: UInt64 = 1000/.test(read('Foxy/Keychain/SeedCandidates.swift'))
     && /var NATIVE_RESTORE_WINDOW = 1000;/.test(read('build/wallet/03-seed-counters-logs.js'))
     && /if \(empty \* size >= RESTORE_GAP\)/.test(read('build/wallet/13-restore.js')),
     'a restore walks a thousand empty counters before it stops, on the phone and on the page alike');
  ok(/recoveringSats: function \((mint)?\) \{/.test(read('build/wallet/22-screen-lock.js'))
     && /is being recovered from the mint/.test(read('build/app/26-render-history-and-contacts.js'))
     && /being recovered from the mint/.test(read('build/app/16-history-lists.js')),
     'what a swap took after Foxy was put away is named on the audit and the home screen');
}
ok(/static let authenticationTries = 8/.test(read('Foxy/Tor/TorService.swift')),
   'Tor is given eight control links, half a minute, to finish loading a large cache before Foxy says it cannot connect');

// A receiver bringing a cross-mint payment home is off the air until it is.
{
  const tap = read('build/app/26d-tap.js');
  ok(/if \(this\._carryingHome\) return null;/.test(tap)
     && /this\._carryingHome = true;\n    if \(this\.syncTap\) this\.syncTap\(\);/.test(tap)
     // (the wait is the fox's, or the melt loader where it cannot be drawn: 26r-fox-wait.js; ALL SET only where it landed)
     && /const settle = \(landed\) => \{\n      if \(fox\) this\.foxEnd\('carryMove', landed\); else this\.hideMelt\(\);\n      this\._quiet = false;\n      this\._carryingHome = false;/.test(tap)
     && /\}\)\.then\(\(r\) => \{\n      settle\(!!\(r && r\.state === 'home'\)\);/.test(tap) && /\}\)\.catch\(e => \{\n      settle\(false\);/.test(tap),
     'the invoice screen offers nothing while its payment is carried home, and offers again whichever way that ends');
}

// The card asks the swap's own selection whether the amount can be made.
ok(/var sel = w\.selectProofsToSend\(have, out, true\);/.test(read('build/wallet/19-bill-split.js'))
   && /W\.sendShortfall\(sats, \{ locked: /.test(read('build/app/24-render-receive-and-send.js')),
   'the shortfall check puts the amount to the same selection the swap makes, locked as the send will be');

// A request another Foxy paid is ecash on the detail screen, not Lightning.
ok(/\/\^\(token-\|req-\|tap-change-\|reclaim-\)\/\.test\(String\(tx\.hash \|\| ''\)\)\) \? 'CASHU'/.test(read('build/app/26-render-history-and-contacts.js')),
   'a paid request, returned change and reclaimed ecash are named CASHU on the detail screen');

// The change maker and the entry work out what is owed the same way: less
// the mint's fee on the pieces that came.
ok(/var owed = Math\.max\(0, paid - asked - \(Number\(p\.inFee\) \|\| 0\)\);\n    if \(!\(owed > 0\)\) \{ stays\(\); return; \}/.test(read('build/wallet/07-request-delivery.js')),
   'changeBack makes no change for the fee a payer added on purpose');

// Change carries its own cost: cut to what is left over less what it costs to
// make and to take, settled against what was left over, and none at all when
// that leaves nothing. Both change makers, and the payer does the same sum.
{
  const req = read('build/wallet/07-request-delivery.js');
  const split = read('build/wallet/19-bill-split.js');
  // in the payment's unit (`u`): sats, or cents from the dollar pile (tests/usd-tap.js)
  ok(/var back = changeFromPile\(uw, owed, u\);\n    if \(!\(back > 0\)\) \{/.test(req)
     && /function changeFromPile\(w, owed, unit\) \{\n    var most = changeFor\(w, owed\);/.test(req)
     && /FoxyWallet\.sendToken\(back, \{ unit: u, lockTo: p\.changeTo, purpose: 'change',\n\s+forHash: 'req-' \+ p\.id, owed: owed \}\)/.test(req)
     && /settleChangeMade\('req-' \+ p\.id, owed, \{ sats: amountOfRecord\(made\), fee: made\.fee, back: back \}\);/.test(req),
     'change over the link is what was paid over less its cost, and is settled against what was paid over');
  // (none at all when that leaves nothing, and the entry then says it was kept: neon HIGH-08)
  ok(/var back = changeFromPile\(wallet, owed\);\n      if \(!\(back > 0\)\) \{\n[\s\S]{0,300}?FoxyWallet\.changeSettled\(hash, 0\)[\s\S]{0,120}?return Promise\.resolve\(null\);/.test(split)
     && /if \(hash\) settleChangeMade\(hash, owed, \{ sats: made\.sats, fee: made\.fee, back: back \}\);/.test(split),
     'and so is change for a scanned token');
  ok(/if \(Number\(split\.over\) > 0 && !\(changeFor\(w, Number\(split\.over\)\) > 0\)\) \{\n\s+dust = Number\(split\.over\);\n\s+split\.over = 0;/.test(split),
     'a payer that paid over by too little to come back does not wait for change');
  ok(/var kept = Math\.max\(0, satsOf\(p\.amount\) - giveBack - \(Number\(p\.inFee\) \|\| 0\)\);/.test(read('build/wallet/20-helpers.js'))
     && /fee: tokFee,/.test(split)
     && /var charged = prior \? \(Number\(prior\.changeFee\) \|\| 0\) \+ \(Number\(prior\.topUpFee\) \|\| 0\) : 0;/.test(split)
     && /if \(prior && Number\(prior\.changeDust\) > 0\) entry\.sats \+= Number\(prior\.changeDust\);/.test(split),
     'the kept amount is net of the receive fee, and what was settled on an entry survives the swap that lands after it');
  ok(/const net = W\.changeNet \? W\.changeNet\(token\) : sats;/.test(read('build/app/15-paid-wake-keyboard.js'))
     && /changeNet: function \(token\) \{/.test(read('build/wallet/21-native-bridges.js')),
     'the payer settles its entry with what the change is worth to it, less this mint\u2019s fee for taking it');
}

// A locked payment Foxy was killed in the middle of is finished on reopening:
// held at launch, asked about by its written-down outputs, rebuilt onto its
// own entry, and never dropped on its age.
{
  const lost = read('build/wallet/04-lost-answers.js');
  const recv = read('build/wallet/15-receiving.js');
  ok(/try \{ holdUnanswered\(u\); \}/.test(read('build/wallet/11-routing.js'))
     // (and a pile merge's: tests/pile-merge.js)
     // (a held copy alone does not skip it: a kill between the hold's two writes, tests/pile-merge-recovery.js)
     && /if \(!merge && \(r\.kind !== 'send' \|\| !\(r\.locked && r\.locked\.length\)\)\) return;[\s\S]{0,400}?if \(r\.freeInputs\) return;\s*sats \+= holdInputs\(r\);/.test(lost)
     // at every mint a record names, not only the one connected to (2026-11-04)
     && /if \(!r \|\| !r\.mint \|\| liveSwap\[r\.id\]\) return;/.test(lost),
     'the pieces of a locked send no page is waiting on are held as the wallet connects');
  ok(/if \(r\.kind === 'send' && r\.locked && r\.locked\.length\) \{\n\s+if \(liveSwap\[r\.id\]\) return null;\n\s+return finishLockedSend\(uw, r\)/.test(recv)
     && /var wrote = writeLockedSend\(uw, r, got\.send, got\.change\);/.test(recv),
     'the sweep asks the mint about a locked send by its written-down outputs and writes the payment it rebuilds');
  /* (b32/ext-general: the lookup by any attempt's outputs, `restoreLockedAny`; given up when every piece is unspent, or when some are
   * and the rest are SPENT, with none pending or unknown (a swap is all or nothing: review of 727cd72f, MEDIUM); anything else kept) */
  const fin = lost.slice(lost.indexOf('function finishLockedSend('), lost.indexOf('return restoreRanges(w, hit.outputs', lost.indexOf('function finishLockedSend(')));
  const gives = fin.split("return { state: 'never' };").length - 1;
  ok(/return restoreLockedAny\(w, rec\)\.then\(function \(hit\) \{\n      var made = hit \? hit\.send : null;\n      if \(!made\) \{/.test(fin)
     && /var unspent = whole && states\.every\(function \(st\) \{ return st === 'UNSPENT'; \}\);/.test(fin)
     && /if \(unspent\) \{\n\s+\/\/[^\n]*\n\s+releaseHeld\(rec\.id, true\);/.test(fin)
     && /if \(!pending && !unknown && someUnspent\) \{\n\s+releaseHeld\(rec\.id, true, spent\);/.test(fin)
     && gives === 2
     && /\}\n\s+(?:\/\*[\s\S]*?\*\/\n\s+)?console\.warn\('\[foxy\] a locked payment the mint took the pieces for could not be rebuilt yet; its record is kept'\);\n\s+return \{ state: 'kept' \};/.test(fin)
     && /var hash = \(typeof rec\.hash === 'string' && rec\.hash\) \? rec\.hash : 'token-' \+ String\(rec\.id\)\.replace\(\/\^send-\/, ''\);/.test(lost),
     'it is given up only when the mint says its pieces are unspent, and its entry is named from the record so a second pass amends it');
}

// A refusal that keeps nothing, a not-yet said as one, a failed payment's split
// counted once, and a melt held elsewhere asked about from here.
{
  const help = read('build/wallet/20-helpers.js');
  const recv = read('build/wallet/15-receiving.js');
  // (and a "not verified" of ecash this phone has proved the mint signed is kept as unsure: review 2026-11-20 H1, tests/mint-answer-keeps.js A5)
  // (the drop may sit in a block with neon HIGH-03's reopen beside it, its comments over it: tests/crit-*.js hold the reopen)
  ok(/var unsure = unverified \|\| ownSwap \|\| \(!spent\n\s+&& loadSwaps\(\)\.some\(function \(r\) \{ return r && r\.into === into; \}\)\);\n(?:[^\n]*\n){0,5}?\s+if \(unverified\) unclaimedNotVerified\(p\.id, null, e\);\n(?:\s*\/\/[^\n]*\n)*\s+if \(!spent && !unsure\) \{? ?dropUnclaimed\(p\.id\);/.test(help)
     && /var code = \(spent \|\| unsure\) \? 409 : 422;/.test(help)
     && /let status = \[200, 409, 422\]\.contains\(asked\) \? asked : 422/.test(read('Foxy/Bridge/FoxyBridge+Delivery.swift'))
     && /if \(!\(code > 0\) \|\| code === 409 \|\| code === 504\) return 'unconfirmed';/.test(read('build/wallet/21-native-bridges.js')),
     'plain ecash the receiver could not swap in is kept and answered 409 only while the mint may have it — a status the phone passes on and the payer reads as unconfirmed; refused, nothing is kept');
  ok(/if \(meltGone\(quote\.quote\)\) chargeUnsentFee\(at, splitFee\);/.test(read('build/wallet/16-sending.js'))
     // and the crossing's note goes with it only on FAILED: a melt given back on UNPAID or PENDING may still land (2026-11-04)
     && (recv.match(/if \(meltGone\(entry\.quote\)\) \{? ?chargeUnsentFee\(here, entry\.splitFee\);/g) || []).length === 2
     && (recv.match(/if \(state === 'FAILED'\) dropMoveNoteFor\(entry\.bolt11\);/g) || []).length === 1,
     'a melt that did not go charges its split\u2019s fee once, wherever the hold is given back');
  ok(/return FoxyWallet\._sweepMeltsOnce\(\{ w: ow, here: at \}\);/.test(recv)
     && /return awayWallet\(at\)\.then\(function \(ow\) \{ return FoxyWallet\._sweepMeltsOnce\(\{ w: ow, here: at \}\); \}\)/.test(recv)
     && /counterSource: sharedCounters, requireSigDleq: true \} : \{\}\);\n\s+return withTimeout\(ow\.loadMint\(\), 25000, hostOf\(at\)\)/.test(read('build/wallet/04-lost-answers.js'))
     && /if \(restoreFailed && \(\(q && q\.change\) \|\| \[\]\)\.length\) \{/.test(recv),
     'a melt held at another mint is swept with a wallet on this phone\u2019s seed, and a failed change restore keeps the hold');
}

// Locked pieces signed into a token are struck off once that token is written
// down, never one signature at a time before it exists.
ok(/keepSentToken\(\{ token: token, sats: sumProofs\(split\.send\), unit: 'sat', mint: at,\n\s+hash: hash, at: Date\.now\(\), swapped: split\.swapped \},\n[\s\S]{0,900}if \(split\.handedOn && split\.handedOn\.length\) \{\n\s+rememberHandedOn\(split\.handedOn\);\n\s+takeFromUnclaimed\(split\.handedOn\);/.test(read('build/wallet/19-bill-split.js'))
   && /if \(opts && opts\.defer\) \{\n\s+return \{ token: out, sats: fu === 'sat' \? sumProofs\(signed\) : 0, unit: fu, amount: sumProofs\(signed\), signed: signed \};/.test(read('build/wallet/19-bill-split.js')),
   'locked pieces paid out of are struck off after the token is saved, all together');

// A visit to another mint is never saved as the phone's own, and a launch
// catches up on what was left between two mints.
{
  const move = read('build/wallet/14-moving-between-mints.js');
  const route = read('build/wallet/11-routing.js');
  ok(/if \(!opts \|\| opts\.remember !== false\) \{ save\(K\.mint, u\); chooseMint\(u\); \}/.test(route)
     && /var how = \(visit \|\| !FoxyWallet\.mintChosen\(plan\.to\)\) \? \{ remember: false \} : undefined;/.test(move)
     && /return FoxyWallet\.connect\(terms\.from, null, null, \{ remember: false \}\)/.test(move)
     && /W\.moveRun\(plan, (fox \? this\.foxHears\('crossMove'\) : )?\(\) => \{\}, \{ visit: true(, quoted: true, warm: true)? \}\)/.test(read('build/app/26d-tap.js')),
     'a crossing and a carry visit the other mint without saving it as the phone\u2019s own');
  ok(/if \(opts && opts\.remember === false\) return null;\n\s+return FoxyWallet\.crossingsWaiting\(\) \? FoxyWallet\.catchUpCrossings\(\) : null;/.test(route)
     && /return \(mintUrl && FoxyWallet\.crossingsWaiting\(\)\) \? FoxyWallet\.catchUpCrossings\(\) : null;/.test(read('build/wallet/23-screen-capture.js'))
     && /W\.catchUpCrossings\(\)\.then/.test(read('build/app/06-wallet-boot-and-restore.js')),
     'a connect, a resume and a route coming back each catch up on crossings, carries and refusals, and a visit does not');
  ok(/if \(e && e\.movePaid\) \{/.test(read('build/app/26d-tap.js'))
     && /title: 'YOUR SATS ARE ON THEIR WAY'/.test(read('build/app/26d-tap.js'))
     && /chip: made\.lockedTo\n\s+\? 'HIGH RISK: these '/.test(read('build/app/07-history-tokens-mints.js')),
     'the crossing card says the sats left when they did, and a refused locked payment is not called still yours');
}

// Money only passing through a mint is not cut into small change there.
ok(/var shaped = \(isFinite\(expect\) && expect > 0 && !\(opts && opts\.plain\)\)/.test(read('build/wallet/19-bill-split.js'))
   // (and, since the till at several mints, whether the payment is at a mint the phone is not on: `away`)
   && /plain: \/\^carry:\/\.test\(String\(p\.purpose \|\| ''\)\)(?:, away: away)? \}\)/.test(read('build/wallet/20-helpers.js'))
   && /if \(plain\) all\[id\]\.plain = true;/.test(read('build/wallet/07-request-delivery.js'))
   && /plain: !!one\.plain, visit: true(?:, now: now)?(?:, away: awayRow)? \}(?:, tailOpts\))?\)/.test(read('build/wallet/20-helpers.js')),
   'a payment taken to be carried home is received as the fewest pieces, late or not');

// The receiver tells only the payers still owed the door byte, drops one that
// refuses forty times, and prints the line when it changes (the storm:
// 8,500 lines in fifteen seconds).
{
  const link = read('Foxy/Bluetooth/TapLink.swift');
  ok(/if !doorOwedTo\.isEmpty \{ tellTurned\(only: doorOwedTo\) \}/.test(link)
     && /if n >= 40 \{/.test(link) && /if line != doorSaid \{/.test(link),
     'the door byte is re-sent only to the payers owed it, a dead payer is dropped, and the line prints once');
}

ok(/exact\.length > 24 && exact\.length <= mintArrayCap\(w\) && routeOpen\(\)/.test(read('build/wallet/05-paying-this-mint.js'))
   && /if \(!exactGoesAsIs\(w, exact\)\) exact = null;/.test(read('build/wallet/19-bill-split.js'))
   && /shapeOutputs\(proofs\(intoMint, unit\), expect, mintArrayCap\(w\) - 16\)/.test(read('build/wallet/19-bill-split.js')),
   'a swap never asks a mint for more inputs or outputs than it takes in one request');
ok(/if \(px && n > 0 && \(n \/ 1e8\) \* px < 0\.005\) return /.test(read('build/app/26e-loaders.js')),
   'an amount under half a cent is shown in sats, never as $ 0.00');
// (a stop while the drain runs waits for it too, and the drain holds the payer: red team TAP-H4)
// (and the two seconds' end closes it whatever is still going out, `force`: review of lows-a)
ok(/if closingAfterWrites, !force \{ return \}\n        if !force, \(writing \|\| !outgoing\.isEmpty\), let t = target, t\.state == \.connected \{/.test(read('Foxy/Bluetooth/TapLink.swift'))
   && /the receiver was told the change was kept/.test(read('Foxy/Bluetooth/TapLink.swift')),
   'the payer finishes writing "I kept the change" before it lets the link go, and says when it got through');
{
  const gate = read('Web/foxy-tor-gate.js');
  ok(/askBluetooth\(\);/.test(gate.slice(gate.indexOf('function showWarning'), gate.indexOf('function bluetoothAnswered')))
     && /askBluetooth: function \(then\) \{ return askBluetooth\(then\); \}/.test(gate) && /action: 'bluetoothAsk'/.test(gate)
     && !/iOS said no; staying/.test(gate) && /rejected; iOS asks when TAP is pressed/.test(gate),
     'the Bluetooth screen appears once on first open right after the opening screen (and stays as FoxyGate.askBluetooth fallback): APPROVE asks the phone and moves on whatever iOS says, REJECT moves on without asking');
  ok(/"bluetoothAsk": FoxyBridge\.handleBluetoothAsk/.test(read('Foxy/Bridge/FoxyBridge.swift'))
     && /final class BluetoothAsk: NSObject, CBCentralManagerDelegate/.test(read('Foxy/Bridge/FoxyBridge+Tap.swift'))
     && /`bluetoothAsk`/.test(read('docs/THREAT-MODEL.md')),
     'the phone answers that question with one action, and the threat model lists it');
}
ok(/function changeAllowance\(owed\) \{/.test(read('build/wallet/07-request-delivery.js'))
   && /sum > Number\(owed\) \+ changeAllowance\(owed\)/.test(read('build/wallet/07-request-delivery.js')),
   'change a fee over what is owed is kept, on arrival and when matched to its payment later');
ok(/if Date\(\)\.timeIntervalSince\(bootEventAt\) >= 25, nudgedEventAt != bootEventAt \{/.test(read('Foxy/Tor/TorService.swift')),
   'a direct bootstrap that reports nothing for 25 seconds has its connections started again, once per step');
ok(/var owed = Math\.max\(0, paid - asked - \(Number\(p\.inFee\) \|\| 0\)\);\n    \/\/ too little to be worth sending back stays, and the entry says what stayed\n    return changeFor\(feeWalletFor\(p\.unit\), owed\) > 0 \? owed : 0;/.test(read('build/wallet/07-request-delivery.js'))
   && /inFee: inFee, purpose: open\.purpose/.test(read('build/wallet/07-request-delivery.js')),
   'the fee a payer adds for the receiver is fee, not change');
ok(/topUpFees: 'foxy\.cashu\.topupfees'/.test(read('build/wallet/00-header-and-mint-errors.js'))
   && /topUpFeeSats: function \((mint)?\) \{/.test(read('build/wallet/22-screen-lock.js'))
   && /const off = whole \? Math\.round\(run\) \+ held \+ back \+ fees \+ melting - aside - trusted : 0;/.test(read('build/app/16-history-lists.js')),
   'the fees top-ups cost are written down and the audit counts them');
ok(/if \(!this\._lockedOnce && this\.pinLock\) this\.pinLock\(\);/.test(read('build/app/06-wallet-boot-and-restore.js')),
   'a cold launch asks for the PIN once the wallet can say one is set');
ok(/\}, 13000\);/.test(read('build/app/19-update-keypad-balance.js')) && /\}, 13000\);/.test(read('Web/foxy-receive-progress.js')),
   'STOP WAITING appears after thirteen seconds, not eight');

// the second review's native findings, pinned where the rule is not a pure function the Swift tests can reach
{
  const view = read('Foxy/FoxyWebView.swift');
  const tor = read('Foxy/Tor/TorService.swift');
  const routeSrc = read('Foxy/Network/Route.swift');
  ok(/@objc private func appBecameActive\(\) \{[\s\S]{0,1400}?if let token = unlockWait, UIApplication\.shared\.isProtectedDataAvailable \{\s*NotificationCenter\.default\.removeObserver\(token\)\s*unlockWait = nil[\s\S]{0,160}?openStore\(\)/.test(view),
     'a store check waiting for the unlock starts when Foxy comes back to the front unlocked, not only on the unlock’s notice');
  ok(/if WebStore\.isBlank\(webView\.url\) \{ return \}/.test(view) && !/WebStoreCheck|checkURL|loadStaged\(\)\s*return\s*\}\s*\n\s*print\("\[foxy\] web store: THE PAGE IS NOT STARTED/.test(view),
     'no check page: the page is never started without its store, and the blank page a stopped session is left on runs nothing');
  ok(/guard let folder = NativeStore\.liveFolder\(\), let setup = WebStore\.Setup\.live\(\) else \{[\s\S]{0,200}?showFatal\(StoreLaunch\.stopWords\("cannotOpen"\)\)/.test(view),
     'with no folder for the store the page is not started: the stop, never the page on WebKit\u2019s store');
  ok(/guard TorReturn\.reconnectsDeadLink\(relinked: deadLinks\) else \{[\s\S]{0,500}?return\s*\}\s*answered = true\s*deadLinks \+= 1[\s\S]{0,1200}?keepClock = true[^\n]*\n\s*if deadline == nil \{ armDeadline\(\) \}\s*connectControl\(\)/.test(tor)
     && /let wait = TorReturn\.linkAnswerWait\(onReturn: setUpOnReturn, relinked: deadLinks\)/.test(tor)
     && /deadLinks = 0\s*\} else \{[^\n]*\n[^\n]*\n\s*setUpOnReturn = false\s*\}/.test(tor),
     'a silent control link is connected again twice a set-up at most, the set-up’s clock kept, and the new link given the full wait');
  // (through dropAllForNetworkOff, which lets go of every job's kept connection too: build 3, speed 1A)
  ok(/if args\.contains\("DisableNetwork=1"\) \{ Route\.dropAllForNetworkOff\(\) \}/.test(tor) && /\n    static func dropWarm\(\) \{/.test(routeSrc)
     && /static func dropAllForNetworkOff\(\) \{\s*dropWarm\(\)/.test(routeSrc),
     'Tor’s network going off lets go of the spare’s kept connection');
  ok(/const picked = !send && !xm && !!\(this\.recvPicked && this\.recvPicked\(usd \? 'usd' : 'sat'\)\);[\s\S]{0,3500}?picked \? \{ kept: true \} : \{\}/.test(read('build/app/26f-flashcard.js'))
     && /kept: opts\.kept === true \};/.test(read('build/wallet/08a-flashcard.js')),
     'a card’s payment to a receive whose unit the person picked is kept in that unit, offline too');
}
console.log('\n' + (failed ? failed + ' kept-token check(s) failed' : 'all kept-token checks pass'));
process.exit(failed ? 1 : 0);

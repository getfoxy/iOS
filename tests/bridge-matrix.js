'use strict';
/* bridge-matrix.js — THREAT-MODEL.md's table of what each bridge action needs,
 * held to the Swift that implements it.
 *
 *     node tests/bridge-matrix.js
 *
 * The bridge is the line a script in the page has to cross to reach the camera,
 * the clipboard, notifications, the network and the seed. `BridgeTests` already
 * asserts the action table is exactly the list §1 documents. This asserts the
 * harder half: that what §1 says stands in front of each action is what the
 * handler actually does.
 *
 * Both directions, because only one of them is the interesting one:
 *
 *   - a row claiming a gate its handler does not have — the table flattering
 *     the code, which is how a reviewer is misled;
 *   - a handler with a gate no row mentions — the table falling behind, which
 *     is how the next reviewer stops trusting it.
 *
 * Whoever removes `guard Route.available` from `handlePrice` fails this, and so
 * does whoever adds a gate and leaves the table alone.
 *
 * Why here and not in Swift: a Swift version would need `FoxyBridge`, which the
 * test package cannot build (it compiles `Foxy/Keychain` alone), so it would run
 * only on the simulator, where nothing runs it in CI. This runs in check-all and
 * on every push. It reads the sources as text, which is what `BridgeTests`
 * already does with THREAT-MODEL.md.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const BRIDGE = read('Foxy/Bridge/FoxyBridge.swift');
const SEED = read('Foxy/Bridge/NativeSeedBridge.swift');
const DELIVERY = read('Foxy/Bridge/FoxyBridge+Delivery.swift');
const TAP = read('Foxy/Bridge/FoxyBridge+Tap.swift');
const CARD = read('Foxy/Bridge/FoxyBridge+Flashcard.swift');
const TILL = read('Foxy/Bridge/FoxyBridge+Till.swift');
const CASHUID = read('Foxy/Bridge/FoxyBridge+CashuID.swift');
const STORE = read('Foxy/Bridge/FoxyBridge+Store.swift');
const CARDMAIL = read('Foxy/Bridge/FoxyBridge+CardMail.swift');
// a mint quote's NUT-17 socket, on (instant pay; FoxyBridge+MintPush.swift, PERF-APP-06)
const MINTPUSH = read('Foxy/Bridge/FoxyBridge+MintPush.swift');
// a Cashu Card 3.3's printed code: its mailbox, the notes posted to it, and its viewing keys (FoxyBridge+QrBox.swift)
const QRBOX = read('Foxy/Bridge/FoxyBridge+QrBox.swift');
// REPORT A PROBLEM: the phone's line for a report, and the report over Tor (FoxyBridge+Problem.swift, Build 33)
const PROBLEM = read('Foxy/Bridge/FoxyBridge+Problem.swift');
const DOC = read('docs/THREAT-MODEL.md');

/* The tokens the table may use, and the Swift each one means. A token with no
 * pattern is documentation: named in a row, not checked here, and listed as
 * unchecked at the end so nobody mistakes it for a guarantee. */
const TOKENS = {
  'route': /Route\.available/,
  'mint url': /Route\.urlProblem/,
  'seed queue': /onSeedQueue\(|seedQueue\.async/,
  'one change': /beginSeedChange/,
  'seed alert': /confirmSeedChange/,
  'tor alert': /confirmUnprotected/,
  'screen queue': /SeedScreens\.queue/,
  'presenter': /guard let presenter/,
  'throttle': /lastNotifyAt/,
  'once': /carryOver/,
  'expiry': /expirationDate/,
  'reasons': /biometricReason/,
  'kinds': /case "sent"/,
  // the reminder after fifteen days away: only the fixed number of days is taken, and the words are the phone's own (Reminder.swift)
  'fixed days': /Reminder\.parse\(/,
  'rect limits': /let sane =/,
  // the bridge's clipboard read: in front, one at a time, quiet after an empty one (PagePasteGuard.swift `ClipboardAsk`)
  'clipboard ask': /ClipboardAsk\.refusal\(/,
  // NAME CARD's field: over the page's own name field, asked in a content world the page's scripts cannot change (NameFieldRules.swift)
  'name field': /NameFieldRules\.look\(/,
  // payment requests paid over Tor (FoxyBridge+Delivery.swift)
  'onion inbox': /OnionInbox \{/,
  // (`open`: the connection ahead of a payment, by the same onion checks as `send`)
  'onion only': /OnionPost\.(send|open)\(/,
  'answer limits': /\[200, 409, 422\]\.contains/,
  'nostr only': /NostrDelivery\.send/,
  // 24-hour Cashu-code request keys (RequestKeys, FoxyBridge+Delivery.swift)
  'req id': /RequestKeys\.validID\(/,
  'req pub': /RequestKeys\.validHex32\(/,
  'req window': /RequestKeys\.listenSince\(/,
  // the till (FoxyBridge+Till.swift): a cashier code's id is checked for shape before the Keychain is touched
  'till id': /Self\.tillID\(/,
  // and how far back the relays are asked: the page's start, held to the last twelve days (`tillSince`)
  'till window': /Self\.tillSince\(/,
  // the Ecash ID's inbox (FoxyBridge+CashuID.swift): how far back the relays are asked, held to the last twelve days
  'ecash id window': /Self\.cashuIdSince\(/,
  // and which days' drop-box keys it asks for: whole days from 33 back to tomorrow, 34 at most (`cashuIdDays`)
  'ecash id days': /Self\.cashuIdDays\(/,
  // several IDs: which IDs a listen asks and from which day (`cashuIdListenIds`: [index, oldest day], each index once,
  // below 2^31, inside the window; with none, ID 0 on `cashuIdDays`)
  'ecash id ids': /Self\.cashuIdListen(Ids|Pick)\(/,
  // a card's boxes (FoxyBridge+CardMail.swift): at most four REQs of at most 48 keys of 64 hex each, reaching back no more than 24 days
  'card box': /Self\.cardMailAsks\(/,
  // a printed code's mailbox (FoxyBridge+QrBox.swift): ONE box of 32 hex bytes, its window and byte cap checked by QrBox.check
  'qr box': /QrBox\.check\(/,
  // a note posted to a printed code's box: the box and the sealed inner layer, shape and size checked by QrNote.check
  'qr note': /QrNote\.check\(/,
  // a card's viewing keys, kept, read and wiped on a queue of their own, one request at a time (CardViewKeys)
  'card view keys queue': /CardViewKeys\.queue\.async/,
  // the screen kept lit: the flag is the only thing this action touches
  'screen only': /isIdleTimerDisabled = on/,
  // tap to pay over Bluetooth (FoxyBridge+Tap.swift)
  'offer only': /TapProtocol\.isPayload/,
  // TapTx: the Bluetooth payer on a phone, its stand-in in the simulator (TapLink.swift)
  'tap payer': /Tap(Payer|Tx)\(/,
  /* Over the link this tap already has, or not at all.
   *
   * Five actions go across that one link and each does it through its own
   * method: the payment out (`payer.send`), the change back (`sendChange`), the
   * payer's page saying it kept the change (the closure the receiver is
   * holding), the receiver's page saying a person is deciding (`sendAsking`),
   * and the receiver's page saying change is owed (`expectChange`). All five
   * mean the same thing — there is one link, and when it has gone the action
   * does not reach for another.
   *
   * `tapAsking` is the one of the four that carries no money, and it is the one
   * that resolves rather than refusing when the link has gone: a card is already
   * on screen by then and the person's answer still has to go somewhere. What it
   * must not do — and what this pins — is find some other way to tell them. */
  'one link': /payer\.send\(text\)|\.sendChange\(|answer\(kept\)|\.sendAsking\(|\.expectChange\(|\.sendQuote\(|\.sendTerms\(/,
  /* A card held to the phone (FoxyBridge+Flashcard.swift). All four actions
   * act on the one session the bridge holds and on nothing else; and the one
   * that carries a command to the card reads it first (CardGate), so only
   * Foxy's own applet is ever spoken to. */
  'card session': /self\.cardLink/,
  'card commands': /CardGate\.allows\(/,
  // a card's secret c (keys per load), kept and read on a queue of its own, one request at a time (CardSecrets.swift)
  'card secrets queue': /CardSecrets\.queue\.async/,
  // a flag, and nothing else: a shake is told to the page as a stage while it is set (TAP-TO-PAY.md)
  'shake flag': /self\.shakeArmed = true/,
  // the one URL iOS provides for an app's own Settings page, and nothing else
  'settings url': /UIApplication\.openSettingsURLString/,
  // four fixed web addresses picked by name; the page never supplies a URL
  'company sites': /Self\.companySites\[which\]/,
  // the native store's batch: through the one link, whose put checks the batch's shape and its place in order (StoreGate.swift)
  'store batch': /link\.storePut\(body\)/,
};

const failures = [];
const fail = (msg) => { failures.push(msg); console.log('FAIL  ' + msg); };
const ok = (msg) => console.log('ok    ' + msg);

/* ---- the code: every action, and the body of its handler ------------------ */

const handlers = {};
for (const m of BRIDGE.matchAll(/"([A-Za-z][A-Za-z0-9]*)": FoxyBridge\.([A-Za-z][A-Za-z0-9]*),/g)) handlers[m[1]] = m[2];

/* A Swift function body, by brace matching from its declaration. */
function body(name) {
  for (const source of [BRIDGE, SEED, DELIVERY, TAP, CARD, TILL, CASHUID, STORE, CARDMAIL, MINTPUSH, QRBOX, PROBLEM]) {
    const at = source.search(new RegExp('\\n {4}(?:private )?(?:static )?func ' + name + '\\('));
    if (at < 0) continue;
    let depth = 0;
    for (let i = source.indexOf('{', at); i < source.length; i++) {
      if (source[i] === '{') depth++;
      else if (source[i] === '}' && --depth === 0) return source.slice(at, i);
    }
  }
  return null;
}

/* ---- the table: what THREAT-MODEL.md says each action needs --------------- */

const rows = {};
for (const line of DOC.split('\n')) {
  const m = /^\| `([A-Za-z][A-Za-z0-9]*)` \| ([^|]+) \| /.exec(line);
  if (!m) continue;
  const needs = m[2].trim();
  rows[m[1]] = needs === '—' ? [] : needs.split('+').map((s) => s.trim());
}

/* ---- 1. the table covers exactly the actions that exist ------------------- */

const inCode = Object.keys(handlers).sort();
const inDoc = Object.keys(rows).sort();
if (!inCode.length) fail('no actions found in FoxyBridge.swift — the table is not being read');
else if (inCode.join() !== inDoc.join()) {
  const missing = inCode.filter((a) => !rows[a]);
  const extra = inDoc.filter((a) => !handlers[a]);
  fail('the table and the bridge disagree about which actions exist'
    + (missing.length ? '\n      no row for: ' + missing.join(' ') : '')
    + (extra.length ? '\n      a row for what is not an action: ' + extra.join(' ') : ''));
} else ok(inCode.length + ' actions, each with one row');

/* ---- 1b. and the page asks for nothing that is not an action -------------- */
/*
 * The other direction, which nothing checked. §1 reads as "every action the
 * page may ask for", and `BridgeTests` and the check above both work from the
 * Swift outwards — so a door the page knocks on that native never opens is
 * invisible to all of them. `tapArm` was one: written when the payer was armed
 * by a call of its own, left behind when arming moved inside `tapPayStart`, and
 * it would have thrown if anything had ever called it.
 *
 * Dead is the harmless half. The same blind spot would hide a page asking for
 * an action somebody had removed, and a reviewer reading §1 would see a
 * complete list and a page that does not match it.
 */
const WALLET_SRC = fs.readdirSync(path.join(ROOT, 'build', 'wallet'))
  .filter((f) => f.endsWith('.js'))
  .map((f) => read(path.join('build', 'wallet', f)))
  .join('\n');
/*
 * Both of the page's doors, not one.
 *
 * This read `bridgeAsk(` alone, and the seed and counter actions do not go
 * through it — they go through `nativeJson(`, which wraps `bridgeSeed`. So the
 * half of the bridge that holds the seed, the counters and the lock keys was
 * outside the only check that looks from the page outwards: sixteen actions the
 * page asks for by name, and a typo in any of them would have reached the phone
 * as an unknown action and been invisible here (found while adding the
 * p2pk actions).
 */
const asked = [...new Set([
  ...[...WALLET_SRC.matchAll(/bridgeAsk\(\s*'([A-Za-z][A-Za-z0-9]*)'/g)].map((m) => m[1]),
  ...[...WALLET_SRC.matchAll(/nativeJson\(\s*'([A-Za-z][A-Za-z0-9]*)'/g)].map((m) => m[1]),
])].sort();
const unserved = asked.filter((a) => !handlers[a]);
if (!asked.length) fail('no bridgeAsk or nativeJson calls found in build/wallet — the page side is not being read');
else if (unserved.length) {
  fail('the page asks for actions no bridge serves: ' + unserved.join(' '));
} else ok('the page asks for ' + asked.length + ' actions, every one of them served');

/*
 * And the doors past those two (red team FSG-H4): a message posted straight to the bridge, `FoxyStore.post({ action: … })`
 * or `postMessage({ action: … })`, from the screens (build/app) and the page's own scripts in Web/ as well as the wallet,
 * read with the comments taken out, so a name in a comment is not counted as asked and a call commented out is not either.
 */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n')
  .filter((line) => !/^\s*\/\//.test(line)).join('\n');
const PAGE_FILES = [
  ...fs.readdirSync(path.join(ROOT, 'build', 'wallet')).filter((f) => f.endsWith('.js')).map((f) => path.join('build', 'wallet', f)),
  ...fs.readdirSync(path.join(ROOT, 'build', 'app')).filter((f) => f.endsWith('.js')).map((f) => path.join('build', 'app', f)),
  ...fs.readdirSync(path.join(ROOT, 'Web')).filter((f) => /^foxy-.*\.js$/.test(f) && f !== 'foxy-wallet.js').map((f) => path.join('Web', f)),
];
const PAGE_SRC = PAGE_FILES.map((f) => stripComments(read(f))).join('\n');
const posted = [...new Set([
  ...[...PAGE_SRC.matchAll(/(?:FoxyStore\.post|postMessage)\(\s*\{[^{}]*?\baction:\s*'([A-Za-z][A-Za-z0-9]*)'/g)].map((m) => m[1]),
  ...[...PAGE_SRC.matchAll(/bridgeAsk\(\s*'([A-Za-z][A-Za-z0-9]*)'/g)].map((m) => m[1]),
  ...[...PAGE_SRC.matchAll(/nativeJson\(\s*'([A-Za-z][A-Za-z0-9]*)'/g)].map((m) => m[1]),
])].sort();
const postedUnserved = posted.filter((a) => !handlers[a]);
const postedOnly = posted.filter((a) => asked.indexOf(a) < 0);
if (!posted.length) fail('no direct posts to the bridge found in the page — the page side is not being read');
else if (postedUnserved.length) fail('the page posts actions no bridge serves: ' + postedUnserved.join(' '));
else ok('the page, screens and scripts included, comments left out, posts ' + posted.length + ' actions, every one of them served'
  + (postedOnly.length ? ' (' + postedOnly.length + ' beyond bridgeAsk and nativeJson: ' + postedOnly.join(' ') + ')' : ''));
// a name only in a comment is not asked: checked on a sample, so the stripping cannot quietly stop working
if (stripComments("// bridgeAsk('ghostAction')\n/* nativeJson('ghost2') */\nx").indexOf('ghost') >= 0) fail('comments are not taken out before the page is read');

/* And the seed half of the bridge routes every action its own table names. */
const SEED_LISTED = [...(/nativeSeedActions: Set<String> = \[([^\]]*)\]/.exec(SEED) || ['', ''])[1]
  .matchAll(/"([A-Za-z][A-Za-z0-9]*)"/g)].map((m) => m[1]).sort();
const seedUnserved = SEED_LISTED.filter((a) => !handlers[a]);
if (!SEED_LISTED.length) fail('nativeSeedActions was not found in NativeSeedBridge.swift');
else if (seedUnserved.length) fail('nativeSeedActions names actions the table does not run: ' + seedUnserved.join(' '));
else ok(SEED_LISTED.length + ' seed actions, every one of them in the table');

/* ---- 2. every token is one the table is allowed to use -------------------- */

for (const [action, needs] of Object.entries(rows)) {
  for (const token of needs) {
    if (!(token in TOKENS)) fail(action + ': "' + token + '" is not a token this test knows');
  }
}

/* ---- 3. the row and the handler say the same thing, both ways ------------- */

for (const action of inCode) {
  const fn = handlers[action];
  const text = body(fn);
  if (text === null) { fail(action + ': the body of ' + fn + ' was not found'); continue; }
  const claimed = new Set(rows[action] || []);
  for (const [token, pattern] of Object.entries(TOKENS)) {
    const inSwift = pattern.test(text);
    if (inSwift && !claimed.has(token)) {
      fail(action + ': ' + fn + ' has "' + token + '" (' + pattern + ') and the table does not say so');
    }
    if (!inSwift && claimed.has(token)) {
      fail(action + ': the table says "' + token + '" and ' + fn + ' does not have it');
    }
  }
}
if (!failures.length) ok('every row matches its handler, and every handler its row');

/* ---- 4. the frame gate, which covers all of them -------------------------- */

const frame = body('answers');
const store = fs.readFileSync(path.join(ROOT, 'Foxy', 'WebStore', 'WebStore.swift'), 'utf8');
if (!frame || !/isMainFrame && originProtocol == WebStore\.scheme && originHost == WebStore\.host/.test(frame)
    || !/static let scheme = "foxy-app"\n/.test(store) || !/static let host = "wallet"\n/.test(store)) {
  fail('FoxyBridge.answers no longer refuses subframes and every origin but foxy-app://wallet');
} else ok('every message still has to come from the main frame of the page at foxy-app://wallet');

/* ---- 5. the store's stamps never overwrite an action's own fields ---------- */
/*
 * The page stamps every gated message with `w` (its last batch of writes) and
 * `dl` (its deadline) for the native store's gate (Web/foxy-store.js, StoreGate).
 * previewStart and nameFieldStart carry a rectangle whose width is `w`; they are free
 * actions, so they are never stamped. A gated action reading `w` or `dl` of its
 * own would have it written over: fail here first.
 */
const STORE_FREE = JSON.parse(read('tests/fixtures/native-store.json')).free;
const stamped = [];
for (const action of inCode) {
  const text = body(handlers[action]) || '';
  if (/body\["(w|dl)"\]/.test(text) && !(action in STORE_FREE)) stamped.push(action);
}
if (stamped.length) fail('gated actions that read their own w or dl, which the store\'s stamp would write over: ' + stamped.join(' '));
else ok('no gated action reads a w or dl of its own (the store\'s stamps)');

/* ---- what this does not check -------------------------------------------- */

const unchecked = Object.entries(TOKENS).filter(([, p]) => !p).map(([t]) => t);
console.log('');
console.log('not checked here: each action\'s own argument checks (FoxyTests/NativeSeedTests.swift,');
console.log('CounterRangeCheckTests), and Face ID or the passcode, which SeedVault enforces on the');
console.log('read rather than at the bridge' + (unchecked.length ? '; tokens: ' + unchecked.join(', ') : '.'));
console.log('');
console.log(failures.length
  ? failures.length + ' mismatch(es) between THREAT-MODEL.md §1 and the bridge'
  : 'all ' + inCode.length + ' actions match what THREAT-MODEL.md §1 says they need');
process.exit(failures.length ? 1 : 0);

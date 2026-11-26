'use strict';
/* audit-wallet.js — the wallet's items of the external audit of 2026-11-23 (build 3), each held to the function it is about, lifted
 * out of build/wallet and run against stubs.
 *
 *     node tests/audit-wallet.js
 *
 *   B3-H9  payments to the Ecash ID key itself (bare rows) do not hold the seed (`cidInboxWaiting`), and are kept a month at most
 *   CARD   a card's change counts as proved only where the piece's C is the mint's C_ unblinded by the card's r (`cardChangeProve`)
 *   CARD   a piece given no proof at a payment is taken as this phone's own load only where its keyset's keys are here (as a read does)
 *   LOCK   a proof's locktime is its one exact `locktime` tag, as the mint reads it; two such tags, or one written otherwise, is unreadable
 *   BARE   TAKE IT ANYWAY refused or failed lets the card go from memory, so it is raised again and takes none of the places asked about
 *   TILLW  a cashier's payment kept unchecked holds the seed, at most TILL_INBOX_UNCHECKED_MAX of them a code (`tillInboxWaiting`)
 *   CHOICE "always" for a mint is saved only once the payment it came with went that way (`cidDecide`)
 *   DROP   a drop-off row partly spent or pending is not asked of the mint at every tap; a pickup's "on the card already" reads what any
 *          read of the card listed; a drop-off posted in parts and cut short by a card sheet posts the rest once the sheet has gone
 *   OWN    a piece taken as one this phone put on a card (no proof read for it) matches the whole secret and keyset id it was put on with
 *   TILL   a till row sent in parts splits its tip across them by each part's amount, and measures a part in UTF-8 bytes (`tillParts`)
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const wallet = (f) => read(path.join('build/wallet', f));
/* A function's source by its name: from `function name(` to the closing brace at the same indent. */
function fnSrc(text, name) {
  const m = new RegExp('^([ \\t]*)function ' + name + '\\s*\\(', 'm').exec(text);
  if (!m) throw new Error('no function ' + name);
  const end = text.indexOf('\n' + m[1] + '}', m.index);
  if (end < 0) throw new Error('no end of ' + name);
  return text.slice(m.index, end + m[1].length + 2);
}
/* The functions `names` of `text`, with `deps` in scope and any other name a do-nothing function (globals stay globals). */
function liftAuto(text, names, deps) {
  const d = deps || {};
  const own = new Set(names);
  const scope = new Proxy(d, {
    has: (t, k) => typeof k === 'string' && !own.has(k) && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : (k in globalThis ? globalThis[k] : () => undefined)),
  });
  const body = 'with (scope) {\n' + names.map((n) => fnSrc(text, n)).join('\n') + '\nreturn {' + names.join(',') + '};\n}';
  return new Function('scope', body)(scope);
}
const cases = [];
const test = (name, fn) => cases.push([name, fn]);

/* ---- B3-H9: bare rows never hold the seed, and are kept a month at most ---------------------------------------------------------- */
test('B3-H9', () => {
  const store = {};
  const DAY = 86400;
  const deps = {
    K: { cidInbox: 'inbox' }, CID_DAY_S: DAY, CID_BARE_KEEP_S: 30 * DAY, CID_BARE_INBOX_MAX: 10, CID_BARE_INBOX_BYTES: 1 << 20,
    CID_INBOX_MAX: 40, CID_INBOX_BYTES: 1 << 22,
    load: (k, d) => (k in store ? JSON.parse(JSON.stringify(store[k])) : d), save: (k, v) => { store[k] = v; }, mustSave: (k, v) => { store[k] = v; },
    cidLocktimeOf: (p) => Number(p.lt) || 0,
  };
  const T = liftAuto(wallet('08e-cashu-id.js'), ['cidRowsOf', 'cidInboxRows', 'cidInboxWaiting', 'cidInboxKeep', 'cidBareKeep'], deps);
  const far = Math.floor(Date.now() / 1000) + 5 * 365 * DAY;
  ok(T.cidBareKeep('bare1', '{"x":1}', 'https://m.test', [{ lt: far }]) === '', 'B3-H9 a bare delivery with a far locktime is kept');
  const row = store.inbox.filter((r) => r.key === 'bare1')[0];
  ok(!!row && row.drop <= Date.now() + 30 * DAY * 1000 + 1000, 'B3-H9 kept a month at most, not until a locktime years away',
    row && new Date(row.drop).toISOString());
  ok(T.cidInboxWaiting() === 0, 'B3-H9 a bare row does not count as waiting, so it never holds the seed (Replace)', String(T.cidInboxWaiting()));
  store.inbox.push({ key: 'blind1', body: '{}', at: Date.now(), mint: 'https://m.test', drop: Date.now() + 3600000 });
  ok(T.cidInboxWaiting() === 1, 'B3-H9 a blinded delivery kept still does');
});

/* ---- tillParts: the tip in proportion, the size in UTF-8 bytes --------------------------------------------------------------- */
test('TILL parts', () => {
  const T = liftAuto(wallet('08d-till.js'), ['tillParts', 'tillBodyOf'], {
    TILL_SEND_MAX: 2000, TILL_PROOFS_MAX: 2, TILL_NONCE: /^[0-9a-f]{64}$/,
    sumProofs: (ps) => ps.reduce((n, p) => n + Number(p.amount), 0), satsOf: (x) => Number(x) || 0,
    utf8Length: (t) => Buffer.byteLength(String(t), 'utf8'),
  });
  const pr = (amount, i, secret) => ({ id: '00ab', amount, secret: secret || ('s' + i), C: '02' + 'c'.repeat(64) });
  // a sale of 900 and a tip of 100, in four pieces sent two to a part
  const r = { passId: 'p', n: 1, mint: 'https://m.test', unit: 'sat', amount: 1000, tip: 100, proofs: [pr(250, 1), pr(250, 2), pr(250, 3), pr(250, 4)] };
  const parts = T.tillParts(r).map((b) => JSON.parse(b));
  const tips = parts.map((b) => b.tip || 0);
  ok(parts.length === 2 && tips[0] === 50 && tips[1] === 50 && parts.every((b) => b.base === 450),
    'TILL a tip split across parts by each part’s amount, not all on the first', JSON.stringify(parts.map((b) => [b.tip, b.base])));
  ok(tips.reduce((n, t) => n + t, 0) === 100, 'TILL and the whole tip is sent');
  // pieces whose secrets are two bytes a character: each part within TILL_SEND_MAX bytes, as the relays count them
  const wide = 'é'.repeat(300);
  const r2 = Object.assign({}, r, { tip: 0, proofs: [pr(250, 1, wide + 1), pr(250, 2, wide + 2), pr(250, 3, wide + 3), pr(250, 4, wide + 4)] });
  const T2 = liftAuto(wallet('08d-till.js'), ['tillParts', 'tillBodyOf'], {
    TILL_SEND_MAX: 1500, TILL_PROOFS_MAX: 100, TILL_NONCE: /^[0-9a-f]{64}$/,
    sumProofs: (ps) => ps.reduce((n, p) => n + Number(p.amount), 0), satsOf: (x) => Number(x) || 0,
    utf8Length: (t) => Buffer.byteLength(String(t), 'utf8'),
  });
  const parts2 = T2.tillParts(r2);
  const biggest = Math.max(...parts2.map((b) => Buffer.byteLength(b, 'utf8')));
  ok(biggest <= 1500, 'TILL each part is within the most a relay takes, in UTF-8 bytes', biggest + ' bytes in ' + parts2.length + ' parts');
});

/* ---- cardChangeProve: the card's r rebuilds the output, and its C is the mint's signature unblinded by it ---------------------------- */
test('CARD change C', async () => {
  const CT = new Function(read('Web/cashu-ts.js') + ';\nreturn CashuTS;')();
  const G = CT.pointFromHex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
  const k = 0x1234567890abcdefn, r = 0x0fedcba987654321n;
  const secret = '["P2PK",{"nonce":"ab","data":"02"}]';
  const blind = CT.blindMessage(new TextEncoder().encode(secret), r);
  const K = G.multiply(k), C_ = blind.B_.multiply(k), C = C_.subtract(K.multiply(r));
  const b = { B_: blind.B_.toHex(true), C_: C_.toHex(true), K: K.toHex(true) };
  const prove = (pieceC) => liftAuto(wallet('08a-flashcard.js'), ['cardChangeProve'], {
    window: { CashuTS: CT }, lastDleq: {}, CARD_INS: { dleq: 0x1a },
    cardKeysFor: () => Promise.resolve(), cardSecretOf: () => secret, cardCommand: () => '',
    cardDleqParse: () => [{}], cardDleqOf: () => ({ r: r.toString(16).padStart(64, '0') }),
  }).cardChangeProve({ ask: () => Promise.resolve({ sw: '9000', data: '' }) }, { key: '02' + 'a'.repeat(64) },
    [{ b, nonce: 'ab', date: 0, place: 3, piece: { C: pieceC } }]);
  const good = await prove(C.toHex(true));
  ok(good.length === 1 && good[0].ok === true, 'CARD a piece whose C is the mint’s signature unblinded by its r is proved', JSON.stringify(good.map((x) => x.ok)));
  const made = await prove(G.multiply(99n).toHex(true));
  ok(made.length === 1 && made[0].ok === null, 'CARD one whose C the card (or a relay) made up is not, though its r rebuilds the output', JSON.stringify(made.map((x) => x.ok)));
});

/* ---- a piece with no proof, taken as this phone's own load, only with its keyset's keys here (08a, as the read before it) ---------- */
test('CARD own load keys', () => {
  const src = wallet('08a-flashcard.js');
  const at = src.indexOf('        if (!x.raw) {\n');
  const branch = at < 0 ? '' : src.slice(at, at + 400);
  ok(/if \(cardLoadedHas\(card\.key, p\) && keysOf\(p\)\) \{ proven \+= 1; own \+= 1;/.test(branch),
    'CARD a piece the card gave no proof for counts as this phone’s own load only where its keyset’s keys are here', branch.slice(0, 300));
});

/* ---- locktimeOf: the mint's reading (the first exact tag); two, or another spelling, is no time this phone trusts ----------------- */
test('LOCK locktimeOf', () => {
  const T = liftAuto(wallet('00-header-and-mint-errors.js'), ['locktimeOf'], {});
  const of = (tags) => T.locktimeOf({ secret: JSON.stringify(['P2PK', { nonce: 'ab', data: '02', tags }]) });
  const soon = Math.floor(Date.now() / 1000) + 60, far = soon + 10 * 86400;
  ok(of([]) === 0 && of([['locktime', String(far)]]) === far, 'LOCK none is 0, one exact tag is its time');
  ok(of([['locktime', String(soon)], ['LOCKTIME', String(far)]]) === -1, 'LOCK the mint’s locktime soon and a far one in capitals: unreadable, never the far one', String(of([['locktime', String(soon)], ['LOCKTIME', String(far)]])));
  ok(of([['locktime', String(soon)], ['locktime', String(far)]]) === -1, 'LOCK two locktime tags: unreadable, never the last', String(of([['locktime', String(soon)], ['locktime', String(far)]])));
  ok(of([['LockTime', String(far)]]) === -1, 'LOCK one written otherwise: unreadable', String(of([['LockTime', String(far)]])));
});

/* ---- cidBareDecide: a TAKE that did not take leaves nothing waiting in memory ---------------------------------------------------- */
test('BARE take refused', async () => {
  for (const how of ['refused', 'kept', 'threw']) {
    const waiting = { k1: { key: 'k1', text: '{}' } };
    const T = liftAuto(wallet('08e-cashu-id.js'), ['cidBareDecide'], {
      cidBareWaiting: waiting, cidLeftAdd() {}, cidInboxDrop() {},
      cidArrived: () => (how === 'threw' ? Promise.reject(new Error('no route')) : Promise.resolve(how)),
    });
    const r = await T.cidBareDecide('k1', true);
    ok(!waiting.k1 && r.state === (how === 'threw' ? 'refused' : how), 'BARE a TAKE IT ANYWAY that ended ' + how + ' is no longer waiting in memory', JSON.stringify([r, Object.keys(waiting)]));
  }
  const waiting = { k2: { key: 'k2', text: '{}' } };
  const T = liftAuto(wallet('08e-cashu-id.js'), ['cidBareDecide'], { cidBareWaiting: waiting, cidArrived: () => Promise.resolve('taken') });
  ok((await T.cidBareDecide('k2', true)).state === 'taken', 'BARE a TAKE that took answers taken');
});

/* ---- tillInboxWaiting: only checked rows hold the seed ------------------------------------------------------------------------- */
test('TILLW unchecked', () => {
  const pass = { id: 'p1', exp: Math.floor(Date.now() / 1000) + 3600 };
  const ended = { id: 'p2', exp: Math.floor(Date.now() / 1000) - 3600 };
  const rows = [{ pass: 'p1', body: '{}', unchecked: true }, { pass: 'p1', body: '{"y":1}', unchecked: true }];
  const T = liftAuto(wallet('08d-till.js'), ['tillInboxWaiting', 'tillInboxHolding', 'tillListening'], {
    TILL_LISTEN_AFTER_MS: 0, TILL_INBOX_UNCHECKED_MAX: 10, tillInboxRows: () => rows,
    tillPassById: (id) => (id === 'p1' ? pass : id === 'p2' ? ended : null),
  });
  /* (an unchecked row has passed the sale key's lock check: it is money locked to a key this seed derives, kept because the mint's keys
   * could not be read; review of the audit fixes, 2) */
  ok(T.tillInboxWaiting() === 2, 'TILLW rows kept unchecked (locked to this seed’s sale keys) still hold the seed against Replace', String(T.tillInboxWaiting()));
  for (let i = 0; i < 12; i++) rows.push({ pass: 'p1', body: '{"f":' + i + '}', unchecked: true });
  ok(T.tillInboxWaiting() === 10, 'TILLW but no more of them a code than the inbox keeps unchecked (TILL_INBOX_UNCHECKED_MAX)', String(T.tillInboxWaiting()));
  rows.push({ pass: 'p1', body: '{"x":1}' });
  ok(T.tillInboxWaiting() === 11, 'TILLW a checked row kept for a route counts as well', String(T.tillInboxWaiting()));
  rows.push({ pass: 'p2', body: '{"z":1}', unchecked: true });
  ok(T.tillInboxWaiting() === 11, 'TILLW and none of a code whose listen has ended', String(T.tillInboxWaiting()));
});

/* ---- cidDecide: "always" saved only once the choice went through ---------------------------------------------------------------- */
test('CHOICE saved after', async () => {
  /* The states each choice really ends in: BRING IT HOME 'taken'; KEEP IT THERE 'there' (cidKeepThere, run for real below, turns its
   * take into 'there'); SEND IT BACK 'back', or 'there' where the pay-back failed and the money stayed (cidSendBack). 'kept' is a
   * deferral: kept in the inbox, nothing went (review of the audit fixes, 3). */
  const cases = [['home', 'taken', true], ['home', 'kept', false], ['home', 'refused', false],
    ['keep', 'taken', true], ['keep', 'kept', false],
    ['back', 'back', true], ['back', 'there', false], ['back', 'waiting', false]];
  for (const [choice, inner, saved] of cases) {
    const set = [];
    const T = liftAuto(wallet('08e-cashu-id.js'), ['cidDecide', 'cidKeepThere'], {
      cidArriving: Promise.resolve(), CID_CHOICES: { home: 1, keep: 1, back: 1 }, wallet: {}, routeOpen: () => true,
      cidOfferRows: () => [{ key: 'k', mint: 'https://m.test', body: '{}', from: 'x' }], cidBackTo: () => true,
      cidChoiceSet: (m, c) => set.push([m, c]), cidHistoryChanged() {}, cidOfferView: () => null, cidUseMint() {}, cidOfferDrop() {},
      hostOf: (m) => m,
      // the choice's own way, as cidArriveOne takes it (08e 1584): KEEP IT THERE for real, the others by the states they resolve
      cidArriveOne: (body, o) => (o && o.choice === 'keep' ? T.cidKeepThere({ text: body, at: 'k' }, 'https://m.test', 'sat') : Promise.resolve(inner)),
    });
    const r = await T.cidDecide('k', choice, true);
    ok((set.length === 1) === saved, 'CHOICE ' + choice + ' with "always" ' + (saved ? 'saved' : 'not saved') + ' when it ended ' + r.state, JSON.stringify(set));
  }
});

/* ---- drop-offs: a partly spent row, the pickup's "already", a drop-off cut short by a sheet ------------------------------------------ */
const CARD = '02' + 'a'.repeat(64);
test('DROP partly spent', async () => {
  let rows = [{ id: 'r1', card: CARD, elsewhere: true, token: 'tok', unit: 'sat' }];
  const asked = [];
  const T = liftAuto(wallet('08j-card-delivery.js'), ['cdHandOffFresh'], {
    CD_HEX33: /^0[23][0-9a-f]{64}$/, CD_HANDOFF_FRESH_WAIT: 8000, CD_HANDOFF_PART_MS: 6 * 3600 * 1000, CARD_OWED: 'owed',
    cardSheetUp: () => false, routeOpen: () => true, cdHandSeen: {}, cdHandFound: {}, cdHandOffDrops: () => [],
    cardStore: () => rows.map((r) => Object.assign({}, r)), mustSave: (k, v) => { rows = v; },
    FoxyWallet: { tokenInfo: () => ({ mint: 'https://m.test', unit: 'sat', proofs: [{ secret: 'a' }, { secret: 'b' }] }) },
    canonicalMint: (m) => m, unitOf: (u) => u, wallet: {}, mintOf: () => 'https://m.test', withTimeout: (p) => p, cdId: () => 'x',
    cdStates: (w, k, ps) => { asked.push(ps.length); return Promise.resolve(['SPENT', 'PENDING']); }, hostOf: (m) => m,
  });
  await T.cdHandOffFresh(CARD);
  ok(rows.length === 1 && Number(rows[0].partAt) > 0, 'DROP a row partly spent or pending at the mint is marked, not left to be asked again', JSON.stringify(rows));
  await T.cdHandOffFresh(CARD);
  ok(asked.length === 1, 'DROP and is not asked of the mint again at the next tap', String(asked.length));
});
test('DROP pickup already', () => {
  const body = fnSrc(wallet('08j-card-delivery.js'), 'cdPickup');
  ok(/cdHandSeen\[key\] && cdHandSeen\[key\]\.onCard/.test(body), 'DROP a pickup’s "on the card already" reads what a read of the card for drop-offs listed too (`cdHandSeen`)');
});
test('DROP parts after the sheet', async () => {
  let rows = [{ id: 'r1', card: CARD, token: 'tok', unit: 'sat' }];
  let sheet = false, soon = 0;
  const posted = [];
  const ps = [1, 2, 3, 4].map((i) => ({ secret: 's' + i, amount: 1 }));
  const deps = {
    CARD_HANDOFF: true, CD_HEX33: /^0[23][0-9a-f]{64}$/, CD_HANDOFF_AGAIN_MS: 24 * 3600 * 1000, CD_PIECES_MOST: 2, CD_HANDOFF_TYPE: 'foxy-card-handoff',
    CARD_OWED: 'owed', cdHandOffBusy: null, cdHandOffPosting: {},
    routeOpen: () => true, cardSheetUp: () => sheet, cdHandOffSoon: () => { soon += 1; },
    cardStore: () => rows.map((r) => Object.assign({}, r)), mustSave: (k, v) => { rows = v; },
    FoxyWallet: { tokenInfo: () => ({ mint: 'https://m.test', unit: 'sat', proofs: ps }) },
    cdHandOffParts: () => ({ D: 0, nonces: [], ids: [] }), cardDateMargin: () => 0, cdNow: () => 1, cdWeekOf: () => 1,
    cdHandOffBox: () => ({ s: 's', Q: 'q' }), canonicalMint: (m) => m, unitOf: (u) => u,
    encodeToken: (m, list) => list.map((p) => p.secret).join('+'), cdId: () => 'id', cdSign: () => 'sig', cdPad: () => '', cidNprofile: () => 'np',
    cdPostTwice: (to, make) => { posted.push(JSON.parse(make()).token); if (posted.length === 1) sheet = true; return Promise.resolve(); },
    sumProofs: (l) => l.length, cardSaid: (n) => String(n),
  };
  const T = liftAuto(wallet('08j-card-delivery.js'), ['cdHandOffAll', 'cdHandOffDue'], deps);
  await T.cdHandOffAll();
  ok(posted.length === 1 && !(Number(rows[0].handedAt) > 0) && soon > 0,
    'DROP a drop-off in two parts cut short by a card sheet stays due, to go on once the sheet has gone (not in an hour)', JSON.stringify({ posted, row: rows[0], soon }));
  sheet = false;
  deps.cdHandOffBusy = null;
  await T.cdHandOffAll();
  ok(JSON.stringify(posted) === JSON.stringify(['s1+s2', 's3+s4']) && Number(rows[0].handedAt) > 0,
    'DROP then the part not sent goes, and not the one sent already', JSON.stringify({ posted, row: rows[0] }));
});

/* ---- cardLoadedIn: the whole secret and the whole keyset id, where this phone wrote them down ---------------------------------------- */
test('OWN whole secret', () => {
  const crypto = require('crypto');
  const sha = (arr) => Array.from(crypto.createHash('sha256').update(Buffer.from(arr)).digest());
  const T = liftAuto(wallet('08a-flashcard.js'), ['cardLoadedIn', 'cardLoadedHash'], {
    cardSecretParts: (sec) => { try { const j = JSON.parse(sec)[1]; return { nonce: j.nonce, date: 7 }; } catch (e) { return null; } },
    cardShortId: (id) => String(id || '').toLowerCase().slice(0, 16), satsOf: (x) => Number(x) || 0,
    sha256: sha, hexOf: (a) => Buffer.from(a).toString('hex'), cardAscii: (t) => Array.from(Buffer.from(String(t), 'latin1')),
  });
  const nonce = 'ab'.repeat(32), C = '02' + 'c'.repeat(64);
  const secretA = JSON.stringify(['P2PK', { nonce, data: '02' + '1'.repeat(64), tags: [['sigflag', 'SIG_ALL']] }]);
  const secretB = JSON.stringify(['P2PK', { nonce, data: '02' + '2'.repeat(64), tags: [] }]);
  const idA = '01' + 'd'.repeat(64), idB = '01' + 'd'.repeat(14) + 'e'.repeat(50);
  const row = { pieces: { [nonce]: { keyset: idA.slice(0, 16), amount: 8, C, date: 7, sh: T.cardLoadedHash(secretA), fid: idA } } };
  ok(T.cardLoadedIn(row, { secret: secretA, id: idA, amount: 8, C }) === true, 'OWN the piece as it was put on matches');
  ok(T.cardLoadedIn(row, { secret: secretB, id: idA, amount: 8, C }) === false, 'OWN one with the same nonce, amount, C and date and another key in its secret does not');
  ok(T.cardLoadedIn(row, { secret: secretA, id: idB, amount: 8, C }) === false, 'OWN nor one in another keyset of the same short id');
});

(async () => {
  for (const [name, fn] of cases) {
    try { await fn(); } catch (e) { ok(false, name + ' ran', (e && e.stack) || e); }
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();

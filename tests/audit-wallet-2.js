'use strict';
/* audit-wallet-2.js — the shared page's items of the outside red team 2 (2026-11-24), RT-JS1 to RT-JS5 and the JS lows.
 *
 *     node tests/audit-wallet-2.js
 *
 *   JS2   a payment in a keyset the mint has retired, read on a page made after the retirement (a relaunch): the keyset's keys are
 *         fetched by id and the payment taken, never refused and dropped; with no keys to be had it stays in the inbox. The till, a
 *         blinded Ecash ID delivery, and one paid to the ID key itself.
 *   BARE  a failed reload of the dollar wallet is a read that did not come (kept), and a delivery locked to more than the ID key is
 *         refused at once and let go
 *   JS4   a till row kept checked holds Seed Replace whatever the code's date (`tillInboxWaiting`)
 *   JS3   a blinded Ecash ID delivery kept before any check is kept a month at most, and such rows hold Replace only up to a cap
 *   JS1   a drop-off for a card: the mint asked first, by piece; a twin keeps the larger UNSPENT piece; a spent copy never hides the
 *         real one; the cap is on the mint's questions, and spent pieces are not asked about again
 *   JS5   a drop-off row the mint says is partly spent is no longer fresh
 *   AWAY  putting Foxy away ends a card flow's PIN (`_fcFlowGen`)
 *   LT    a locktime is a whole number, given as a number or as digits; the Ecash ID reads it the same way
 *   PICK  change a card is owed is filed in the unit of each opening's keyset
 *   LOAD  a card's own change is noted with its whole secret's hash and whole keyset id
 *   PARTS a till row in parts takes what the pieces hold over its amount off every part's sale in proportion, never below its tip
 *   HIST  a dollar row at a mint of one currency shows no bitcoin balance
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG'); process.exit(2); }, 600000).unref();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const wallet = (f) => read(path.join('build/wallet', f));
function fnSrc(text, name) {
  const m = new RegExp('^([ \\t]*)function ' + name + '\\s*\\(', 'm').exec(text);
  if (!m) throw new Error('no function ' + name);
  const end = text.indexOf('\n' + m[1] + '}', m.index);
  if (end < 0) throw new Error('no end of ' + name);
  return text.slice(m.index, end + m[1].length + 2);
}
function liftAuto(text, names, deps) {
  const d = deps || {};
  const own = new Set(names);
  const scope = new Proxy(d, {
    has: (t, k) => typeof k === 'string' && !own.has(k) && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : (k in globalThis ? globalThis[k] : () => undefined)),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const body = 'with (scope) {\n' + names.map((n) => fnSrc(text, n)).join('\n') + '\nreturn {' + names.join(',') + '};\n}';
  return new Function('scope', body)(scope);
}
// a class method of the app (`  name(args) {` to the closing brace at its indent), as a plain function of `this`
function methodOf(file, name) {
  const text = read(path.join('build/app', file));
  const m = new RegExp('^(  )' + name + '\\s*\\(([^)]*)\\)\\s*\\{', 'm').exec(text);
  if (!m) throw new Error('no method ' + name);
  const end = text.indexOf('\n  }\n', m.index);
  const src = text.slice(m.index, end + 4);
  return new Function('return ({' + src + '}).' + name + ';')();
}
const DAY = 86400;
const cases = [];
const test = (name, fn) => cases.push([name, fn]);

/* ---- JS2: a retired keyset's payment after a relaunch (end to end, harness.js's fake mint and its `rotate`) ------------------------- */
test('JS2', async () => {
  const H = require('./harness');
  const { storeSettled } = require('./page-store');
  const { loadReal, fakeMint, nativePhone, PHONE_WORDS, tillSaleKey } = H;
  const MINT = 'https://m.test';
  const PAYER = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
  const OTHER = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const mints = {};
  let calls = [];
  let keysDown = false;
  let relay = [];
  const page = (words, storage) => {
    const phone = nativePhone({ words });
    const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
    const ctx = loadReal({ storage,
      bridge: (w, m) => {
        if (m.action === 'mintRequest') {
          calls.push(String(m.url).replace(MINT, ''));
          // (no answer, as the phone says it in its own words: NSError's localizedDescription; review round 2, R2-1, rv-rt2w/js2conn.js)
          if (keysDown && /\/v1\/keys\/[0-9a-f]+$/.test(String(m.url))) return reply(w, m.id, null, 'Could not connect to the server.');
          return reply(w, m.id, mints.main.handle(m));
        }
        if (m.action === 'tillKeyMake') return reply(w, m.id, 'nprofile1' + 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.repeat(2));
        if (/^till/.test(m.action)) return reply(w, m.id, 'ok');
        if (m.action === 'nostrSend') { relay.push({ target: m.target, body: m.body }); return reply(w, m.id, '2'); }
        if (m.action === 'cashuIdInboxOpen' || m.action === 'cashuIdCopiesOpen') return reply(w, m.id, '1');
        if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
        const got = phone.answer(w, m);
        if (!got) return reply(w, m.id, null, 'not in this test');
        return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
      },
      before: (w) => { phone.attach(w); if (!mints.main) mints.main = fakeMint(w, { p2pk: true }); },
    });
    ctx.W._nodeProbeDelay = [86400000, 86400000];
    ctx.W._cashuIdAheadMs = 3600000;
    ctx.store = (k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
    ctx.snap = () => { const o = {}; for (let i = 0; i < ctx.storage.length; i++) { const k = ctx.storage.key(i); o[k] = ctx.storage.getItem(k); } return o; };
    return ctx;
  };
  const plain = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x)
    : (x && typeof x === 'object' && typeof x.toNumber === 'function' && !Array.isArray(x) ? x.toNumber() : x))));
  const proofsOf = (ctx, token) => plain(ctx.W.tokenInfo(token).proofs);

  const K = page(PHONE_WORDS), P = page(PAYER), B = page(OTHER);
  await K.W.connect(MINT, { remember: true });
  await P.W.connect(MINT, { remember: true });
  await B.W.connect(MINT, { remember: true });
  await K.W.primeLocks(); await P.W.primeLocks(); await B.W.primeLocks();
  await P.W.claim((await P.W.invoice(2000, '')).hash);
  await B.W.claim((await B.W.invoice(2000, '')).hash);
  const made = await K.W.tillPassMake();
  const pass = K.W.tillDecode(made.text);
  const sale = () => { const n = crypto.randomBytes(16).toString('hex'); return { n, key: tillSaleKey(pass.lock, n) }; };
  const s1 = sale(), s2 = sale();
  const pr1 = proofsOf(P, (await P.W.sendToken(21, { unit: 'sat', lockTo: s1.key })).token);
  const pr2 = proofsOf(P, (await P.W.sendToken(13, { unit: 'sat', lockTo: s2.key })).token);
  // an Ecash ID delivery, blinded, and one paid to the ID key itself
  const mine = await K.W.cashuIdMine();
  K.storage.setItem('foxy.cid.shown', String(Date.now()));
  relay = [];
  await B.W.cashuIdPay(mine.text, 40);
  const blinded = relay.filter((x) => /foxy-cashu-id/.test(x.body) || true)[0];
  const bareBody = JSON.stringify({ id: '', memo: 'x', mint: MINT, unit: 'sat',
    proofs: proofsOf(B, (await B.W.sendToken(9, { unit: 'sat', lockTo: mine.id })).token) });
  const oldId = pr1[0].id;
  mints.main.rotate();
  // a relaunch after the rotation: a page on the same storage, its wallet made from the mint as it is now
  const K2 = page(PHONE_WORDS, K.snap());
  await K2.W.connect(MINT, { remember: true });
  await wait(50);
  const bal0 = Number(await K2.W.balanceSats());
  calls = [];
  const got1 = await K2.W._tillArrived(pass.id, JSON.stringify({ id: 'till:' + pass.id + ':1', mint: MINT, unit: 'sat', proofs: pr1, n: s1.n }));
  await storeSettled(K2); await wait(100);
  const bal1 = Number(await K2.W.balanceSats());
  ok(got1 === 'taken' && bal1 === bal0 + 21 && calls.some((u) => u === '/v1/keys/' + oldId),
    'JS2 till: a cashier payment in a keyset the mint retired, read after a relaunch, has that keyset\'s keys fetched and is taken',
    got1 + ', ' + bal0 + ' -> ' + bal1 + ', ' + JSON.stringify(calls));

  // the same with the keys not to be had: kept, unchecked, never refused
  const K3 = page(PHONE_WORDS, K.snap());
  await K3.W.connect(MINT, { remember: true });
  await wait(50);
  keysDown = true;
  const body2 = JSON.stringify({ id: 'till:' + pass.id + ':2', mint: MINT, unit: 'sat', proofs: pr2, n: s2.n });
  const got2 = await K3.W._tillArrived(pass.id, body2);
  await storeSettled(K3); await wait(50);
  const row2 = (K3.store('foxy.till.inbox', []) || []).filter((r) => r.body === body2)[0];
  ok(got2 === 'kept' && !!row2 && row2.unchecked === true,
    'JS2 till: with the retired keyset\'s keys not to be had, the payment is kept unchecked in the inbox', got2 + ', row ' + JSON.stringify(row2 && { unchecked: row2.unchecked }));
  // read again from the inbox with the keys still away: still kept
  const got2b = await K3.W._tillArrived(pass.id, body2);
  const still = (K3.store('foxy.till.inbox', []) || []).some((r) => r.body === body2);
  ok(got2b === 'kept' && still, 'JS2 till: and read again from the inbox it stays there', got2b);
  keysDown = false;

  // Ecash ID, blinded
  const K4 = page(PHONE_WORDS, K.snap());
  await K4.W.connect(MINT, { remember: true });
  await wait(50);
  const b4 = Number(await K4.W.balanceSats());
  calls = [];
  const got3 = blinded ? await K4.W._cashuIdArrived(blinded.body) : 'no delivery';
  await storeSettled(K4); await wait(100);
  const b4b = Number(await K4.W.balanceSats());
  ok(got3 === 'taken' && b4b === b4 + 40, 'JS2 Ecash ID: a blinded delivery in a retired keyset, read after a relaunch, is taken',
    got3 + ', ' + b4 + ' -> ' + b4b + ', ' + JSON.stringify(calls.slice(0, 6)));

  // Ecash ID, paid to the ID key itself: its receiver is asked, not refused
  const K5 = page(PHONE_WORDS, K.snap());
  await K5.W.connect(MINT, { remember: true });
  await wait(50);
  const cards = [];
  K5.W._onCashuIdUnblinded = (v) => cards.push(v);
  const got4 = await K5.W._cashuIdArrived(bareBody);
  await wait(100);
  ok(got4 === 'unblinded' && cards.length === 1, 'JS2 Ecash ID: one paid to the ID key itself in a retired keyset has its receiver asked, not refused', got4);
  // with the keys not to be had: kept in the inbox, not refused
  const K6 = page(PHONE_WORDS, K.snap());
  await K6.W.connect(MINT, { remember: true });
  await wait(50);
  keysDown = true;
  const got5 = await K6.W._cashuIdArrived(bareBody);
  await wait(100);
  keysDown = false;
  const kept5 = (K6.store('foxy.cid.inbox', []) || []).length;
  ok(got5 === 'kept' && kept5 === 1, 'JS2 Ecash ID: and with the keys not to be had it is kept for a later listen', got5 + ', inbox ' + kept5);
});

/* ---- SHORT: a 16-hex prefix of a long keyset id is not a keyset to fetch (review of the RT-JS2 fix, finding 1; rv-rt2w/shortid.js) -- */
test('SHORT', async () => {
  const H = require('./harness');
  const { storeSettled } = require('./page-store');
  const { loadReal, fakeMint, nativePhone, PHONE_WORDS, tillSaleKey } = H;
  const MINT = 'https://m.test';
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let mint = null;
  const calls = [];
  const phone = nativePhone({ words: PHONE_WORDS });
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const K = loadReal({
    bridge: (w, m) => {
      if (m.action === 'mintRequest') { calls.push(String(m.url).replace(MINT, '')); return reply(w, m.id, mint.handle(m)); }
      if (m.action === 'tillKeyMake') return reply(w, m.id, 'nprofile1' + 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.repeat(2));
      if (/^till/.test(m.action)) return reply(w, m.id, 'ok');
      if (m.action === 'nostrSend') return reply(w, m.id, '2');
      if (m.action === 'cashuIdInboxOpen' || m.action === 'cashuIdCopiesOpen') return reply(w, m.id, '1');
      if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    // a mint whose keyset ids are long (NUT-02 v2, 01…)
    before: (w) => { phone.attach(w); if (!mint) mint = fakeMint(w, { p2pk: true, versionByte: 1 }); },
  });
  K.W._nodeProbeDelay = [86400000, 86400000];
  K.W._cashuIdAheadMs = 3600000;
  await K.W.connect(MINT, { remember: true });
  await K.W.primeLocks();
  const mine = await K.W.cashuIdMine();
  K.storage.setItem('foxy.cid.shown', String(Date.now()));
  const longId = String(mint.keysetId());
  const shortId = longId.slice(0, 16);
  const hex64 = () => crypto.randomBytes(32).toString('hex');
  const lt = Math.floor(Date.now() / 1000) + 60 * DAY;
  const point = String(mine.id).toLowerCase();
  const inbox = () => JSON.parse(K.storage.getItem('foxy.cid.inbox') || '[]');
  // blinded: a made-up piece, locked to G, with a one-time key and a DLEQ of the right shape
  const secret = JSON.stringify(['P2PK', { nonce: hex64(), data: '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', tags: [['locktime', String(lt)]] }]);
  const forged = JSON.stringify({ mint: MINT, unit: 'sat', memo: 'x', proofs: [{ id: shortId, amount: 8, secret, C: point, p2pk_e: point, dleq: { e: hex64(), s: hex64(), r: hex64() } }] });
  const got = await K.W._cashuIdArrived(forged);
  await wait(150);
  ok(longId.length > 16 && got === 'refused' && inbox().length === 0,
    'SHORT: a made-up Ecash ID delivery naming the 16-hex prefix of a long keyset id is refused, not kept, and holds no Seed Replace',
    got + ', inbox ' + JSON.stringify(inbox()));
  // paid to the ID key itself
  const bareSecret = JSON.stringify(['P2PK', { nonce: hex64(), data: point, tags: [['locktime', String(lt)]] }]);
  const bare = JSON.stringify({ mint: MINT, unit: 'sat', memo: 'x', proofs: [{ id: shortId, amount: 8, secret: bareSecret, C: point }] });
  const got2 = await K.W._cashuIdArrived(bare);
  await wait(150);
  ok(got2 === 'refused' && inbox().length === 0, 'SHORT: the same paid to the ID key itself is refused, and takes no place in the inbox', got2 + ', inbox ' + inbox().length);
  // a till delivery
  const made = await K.W.tillPassMake();
  const pass = K.W.tillDecode(made.text);
  const n = crypto.randomBytes(16).toString('hex');
  const sale = tillSaleKey(pass.lock, n);
  const tillSecret = JSON.stringify(['P2PK', { nonce: hex64(), data: sale, tags: [] }]);
  const body = JSON.stringify({ id: 'till:' + pass.id + ':1', mint: MINT, unit: 'sat', n, proofs: [{ id: shortId, amount: 8, secret: tillSecret, C: point, dleq: { e: hex64(), s: hex64(), r: hex64() } }] });
  const got3 = await K.W._tillArrived(pass.id, body);
  await storeSettled(K); await wait(50);
  const tillRows = JSON.parse(K.storage.getItem('foxy.till.inbox') || '[]');
  ok(got3 === 'refused' && tillRows.length === 0, 'SHORT: and a till delivery naming it is refused, not kept unchecked', got3 + ', inbox ' + tillRows.length);
});

/* ---- ANSWER: the mint's no only on what shows it (review round 2, R2-1; rv-rt2w/answer.js) ---------------------------------------- */
test('ANSWER', async () => {
  const T = liftAuto(wallet('02-dleq-lock-holds-imports.js'), ['keysFetchMissing', 'keysMintSaidNo', 'keysetFor'], {
    KEYS_MISSING_WAIT_MS: 20000, withTimeout: (p) => p, console: { log() {}, warn() {} } });
  const fails = (e) => ({ keyChain: { getKeyset: () => null }, ensureOperableKeysets: () => Promise.reject(e) });
  const err = (m, more) => Object.assign(new Error(m), more || {});
  const noAnswer = ['Could not connect to the server.', 'A server with the specified hostname could not be found.',
    'No se pudo conectar con el servidor.', 'Impossible de se connecter au serveur.', 'The answer from m.test was too large.',
    'An SSL error has occurred and a secure connection to the server cannot be made.', 'cancelled',
    'failed to connect to m.test/10.0.0.1 (port 443)', 'Unable to resolve host "m.test"', 'The request timed out.',
    'mintRequest did not answer.', 'The network connection was lost.', 'サーバに接続できませんでした。', ''];
  const got = [];
  for (const m of noAnswer) got.push(await T.keysFetchMissing(fails(err(m)), ['00aa']));
  for (const st of [408, 425, 429, 500, 502, 503]) got.push(await T.keysFetchMissing(fails(err('The mint answered ' + st + '.', { status: st })), ['00aa']));
  // (a 4xx that is no mint's error: a proxy's or CDN's page in front of the mint, review round 3, R3-1)
  for (const st of [400, 403, 404, 421]) got.push(await T.keysFetchMissing(fails(err('The mint answered ' + st + '.', { status: st, body: null })), ['00aa']));
  got.push(await T.keysFetchMissing(fails(err('Forbidden', { status: 403, body: { error: 'Attention Required! | Cloudflare' } })), ['00aa']));
  // (a front end's error with `detail` and no numeric `code`: not the mint's, review round 4, R4-1)
  got.push(await T.keysFetchMissing(fails(err('Forbidden', { status: 403, body: { detail: 'Forbidden' } })), ['00aa']));
  got.push(await T.keysFetchMissing(fails(err('Not found', { status: 404, body: { detail: 'keyset not found' } })), ['00aa']));
  ok(got.every((x) => x === 'unanswered'), 'ANSWER: a failed connection in any words, an answer too large, a cancel, 408/425/429/5xx: no answer, kept unchecked',
    JSON.stringify(got));
  const no = [];
  for (const e of [err('Keyset unknown', { status: 400, code: 12001, body: { code: 12001, detail: 'Keyset is unknown' } }),
    err('Not found', { status: 404, code: 12001, body: { code: 12001, detail: 'keyset not found' } }),
    err('Keyset \'00aa\' is not a keyset of this mint'), err('Keyset \'02aa\' is a v3 keyset; this build of cashu-ts supports up to v2. Upgrade to use this keyset.'),
    err('Mint returned no keys for keyset \'00aa\''), err('Keyset verification failed for ID 00aa'), err('Mismatched keyset ids: meta=a, keys=b'),
    err('Keyset \'00aa\' not found'), err('keys this phone will not use', { foxyMintAnswered: true })]) no.push(await T.keysFetchMissing(fails(e), ['00aa']));
  ok(no.every((x) => x === 'no'), 'ANSWER: the mint\'s no only on a mint\'s own 4xx error, keys refused as they came, or cashu-ts\'s own verdict on the keys sent', JSON.stringify(no));
  // a fetch that resolved with the keys still missing (cashu-ts threw them away on a key chain rebuilt meanwhile): asked once more,
  // then no answer, never the mint's no (review round 3, R3-2)
  let asks = 0;
  const race = await T.keysFetchMissing({ keyChain: { getKeyset: () => null }, ensureOperableKeysets: () => { asks += 1; return Promise.resolve(); } }, ['00aa']);
  let asks2 = 0, keys2 = false;
  const raceThenHad = await T.keysFetchMissing({ keyChain: { getKeyset: () => (keys2 ? { hasKeys: true } : null) },
    ensureOperableKeysets: () => { asks2 += 1; if (asks2 === 2) keys2 = true; return Promise.resolve(); } }, ['00aa']);
  ok(race === 'unanswered' && asks === 2 && raceThenHad === 'had', 'ANSWER: keys missing after a fetch that resolved are asked once more, then kept as no answer',
    JSON.stringify({ race, asks, raceThenHad }));
  const had = await T.keysFetchMissing({ keyChain: { getKeyset: () => ({ hasKeys: true }) }, ensureOperableKeysets: () => Promise.resolve() }, ['00aa']);
  ok(had === 'had', 'ANSWER: and keys that came are had', had);
});

/* ---- BARE: cidBare's reload, and its lock check before it is kept ------------------------------------------------------------- */
const cidBareDeps = (over) => {
  const dropped = [], kept = [];
  const deps = Object.assign({
    CID_HEX33: /^0[23][0-9a-f]{64}$/, CID_DAY_S: DAY, CID_BARE_KEEP_S: 30 * DAY, CID_KEYS_AGAIN_MS: 60000,
    cidKeysAsked: Object.create(null), cidBareWaiting: Object.create(null), cidBackoff: {}, CID_BARE_WAITING_MAX: 20,
    wallet: { w: 1 }, mintUrl: 'https://m.test', claimAway: null,
    canonicalMint: (m) => String(m || ''), hostOf: (m) => String(m).replace('https://', ''),
    cidLocktimeOf: () => 0, satsOf: (a) => Number(a) || 0, repeatedProof: () => false, piecesFingerprint: (ps) => ps.map((p) => p.secret).join(','),
    cidSeenAny: () => false, cidLeftHas: () => false, cidListedMint: () => true, routeOpen: () => true,
    cidInboxDrop: (k) => dropped.push(k), cidBareKeep: (k) => { kept.push(k); return ''; },
    keysetsOf: () => ({}), keysetUnit: () => '', keysMissingIds: () => [], keysFetchMissing: () => Promise.resolve(true),
    lockedTo: () => '02' + 'a'.repeat(64), onlyLockedTo: () => true, cidMintProblem: () => '',
    cidFromName: () => Promise.resolve(''), FoxyWallet: {},
    console: { log() {}, warn() {} },
  }, over || {});
  deps.dropped = dropped; deps.kept = kept;
  return deps;
};
const bareD = (deps, extra) => {
  const said = [];
  return Object.assign({ proofs: [{ secret: 's1', C: '02' + 'b'.repeat(64), id: '00aa', amount: 8 }], mint: 'https://m.test', unit: 'usd',
    refuse: (why) => { said.push(why); return 'refused'; }, opts: {}, kw: { k: 1 }, loaded: false, text: '{}', got: { ix: 0 }, said }, extra || {});
};
test('BARE', async () => {
  // the dollar wallet's reload fails: not a read
  {
    let again = 0;
    const deps = cidBareDeps({
      keysReadAgain: () => Promise.resolve(true),
      unitWalletNow: () => ({ loadMint: () => Promise.reject(new Error('Could not connect to the server.')) }),
      cidArriveOne: () => { again += 1; return Promise.resolve('refused'); },
    });
    const T = liftAuto(wallet('08e-cashu-id.js'), ['cidBare'], deps);
    const d = bareD(deps);
    const got = await T.cidBare(d);
    ok(got === 'kept' && again === 0 && deps.kept.length === 1 && !(deps.cidKeysAsked['https://m.test'] || {}).ok,
      'BARE: a dollar wallet\'s reload that failed is a read that did not come: kept, not read again as if it came', got + ', again ' + again);
  }
  // locked to more than the ID key: refused at once and let go, never kept to be asked about
  {
    const deps = cidBareDeps({ keysetsOf: () => ({ '00aa': { unit: 'usd' } }), keysetUnit: () => 'usd', onlyLockedTo: () => false });
    const T = liftAuto(wallet('08e-cashu-id.js'), ['cidBare'], deps);
    const d = bareD(deps);
    const got = await T.cidBare(d);
    ok(got === 'refused' && deps.kept.length === 0 && deps.dropped.length === 1,
      'BARE: a delivery locked to more than the ID key alone is refused at once and let go from the inbox', got + ', kept ' + deps.kept.length + ', dropped ' + deps.dropped.length);
  }
  // TAKE IT ANYWAY refused for its lock: let go too
  {
    const deps = cidBareDeps({ keysetsOf: () => ({ '00aa': { unit: 'usd' } }), keysetUnit: () => 'usd',
      onlyLockedTo: (x, l, o) => !(o && o.swapNow) });
    const T = liftAuto(wallet('08e-cashu-id.js'), ['cidBare'], deps);
    const d = bareD(deps, { opts: { bareOk: true } });
    const got = await T.cidBare(d);
    ok(got === 'refused' && deps.dropped.length === 1, 'BARE: TAKE IT ANYWAY refused for its lock lets the inbox row go', got + ', dropped ' + deps.dropped.length);
  }
});

/* ---- JS4: a checked till row holds Replace whatever its code's date ------------------------------------------------------------ */
test('JS4', () => {
  const now = Date.now();
  const ended = { id: 'p2', exp: Math.floor(now / 1000) - 8 * DAY };
  const rows = [{ pass: 'p2', body: '{"a":1}' }, { pass: 'p2', body: '{"a":2}', unchecked: true }];
  const T = liftAuto(wallet('08d-till.js'), ['tillInboxWaiting', 'tillInboxHolding', 'tillListening'], {
    TILL_LISTEN_AFTER_MS: 7 * DAY * 1000, TILL_INBOX_UNCHECKED_MAX: 10, tillInboxRows: () => rows, tillPassById: (id) => (id === 'p2' ? ended : null) });
  ok(T.tillInboxWaiting() === 1, 'JS4: a till row kept checked past its code\'s week still holds Seed Replace (the unchecked one does not)', String(T.tillInboxWaiting()));
});

/* ---- JS3: a blinded Ecash ID delivery kept unchecked ------------------------------------------------------------------------ */
test('JS3', () => {
  const now = Date.now();
  let store = {};
  const deps = {
    K: { cidInbox: 'inbox' }, CID_INBOX_MAX: 50, CID_INBOX_BYTES: 1 << 22, CID_BARE_INBOX_MAX: 10, CID_BARE_INBOX_BYTES: 1 << 20,
    CID_DAY_S: DAY, CID_UNCHECKED_KEEP_S: 30 * DAY, CID_INBOX_UNCHECKED_MAX: 5,
    load: (k, d) => (k in store ? JSON.parse(JSON.stringify(store[k])) : d), save: (k, v) => { store[k] = v; }, mustSave: (k, v) => { store[k] = v; },
    console: { log() {}, warn() {} },
  };
  const T = liftAuto(wallet('08e-cashu-id.js'), ['cidRowsOf', 'cidInboxRows', 'cidInboxWaiting', 'cidInboxKeep'], deps);
  const year2100 = 4102444800000;
  T.cidInboxKeep('k0', '{}', 'https://dead.test', year2100 - DAY * 1000, false, true);
  const r0 = (store.inbox || [])[0] || {};
  ok(r0.unchecked === true && r0.drop <= now + 30 * DAY * 1000 + 5000,
    'JS3: a blinded delivery kept before any check is marked unchecked and kept a month at most, whatever its locktime', JSON.stringify(r0 && { u: r0.unchecked, days: (r0.drop - now) / 864e5 }));
  for (let i = 1; i < 20; i++) T.cidInboxKeep('k' + i, '{}', 'https://dead.test', year2100 - DAY * 1000, false, true);
  ok(T.cidInboxWaiting() === 5, 'JS3: unchecked rows hold Seed Replace only up to the cap', String(T.cidInboxWaiting()));
  T.cidInboxKeep('c1', '{}', 'https://m.test', now + 20 * DAY * 1000);
  ok(T.cidInboxWaiting() === 6, 'JS3: a checked row counts beside them', String(T.cidInboxWaiting()));
  // read again later and checked: the row is no longer unchecked, and keeps its locktime's date
  T.cidInboxKeep('k0', '{}', 'https://dead.test', now + 40 * DAY * 1000);
  const r0b = (store.inbox || []).filter((r) => r.key === 'k0')[0] || {};
  ok(!r0b.unchecked && Math.abs(r0b.drop - (now + 40 * DAY * 1000)) < 5000, 'JS3: kept again once checked, it is a checked row with its own date', JSON.stringify(r0b && { u: r0b.unchecked }));
  // and cidArriveOne keeps a delivery whose keys could not be had as unchecked
  const src = fnSrc(wallet('08e-cashu-id.js'), 'cidArriveOne');
  ok(/keep\('the keys of ' \+ hostOf\(mint\) \+ ' can be had', true\)/.test(src) && /keep\('this phone can fetch the keys of ' \+ hostOf\(mint\), true\)/.test(src),
    'JS3: cidArriveOne keeps what no key has checked as unchecked');
});

/* ---- JS1 and JS5: drop-offs for a card -------------------------------------------------------------------------------------- */
const card = { key: '02' + 'c'.repeat(64), record: { mint: 'https://m.test', unit: 'sat', refundKey: '' }, info: { units: false } };
const dropMsg = (id, pieces, D) => JSON.stringify({ v: 1, type: 'foxy-card-handoff', W: 100, j: 0, id: id, D: D || 0, token: 'tok:' + id });
function handOffRig(tokens, mintSays) {
  const asked = [];
  const deps = {
    CARD_HANDOFF: true, CD_HANDOFF_TYPE: 'foxy-card-handoff', CD_ID: /^[0-9a-f]{32}$/, CD_PIECES_MOST: 12, CD_HANDOFF_PER_LOOK: 6,
    cdHandSpent: Object.create(null), cdHandSpentOrder: [], CD_HANDOFF_SPENT_MOST: 4096,
    cdHandRefused: Object.create(null), cdHandRefusedOrder: [], cdHandFound: {},
    FoxyWallet: { tokenInfo: (t) => tokens[t] },
    cdHandOffParts: (ps) => ({ D: 0, nonces: ps.map((p) => p.n), ids: ps.map((p) => p.n + '|' + p.C) }),
    cdPieceId: (n, C) => String(n) + '|' + String(C).toLowerCase(),
    satsOf: (a) => Number(a) || 0, cardDateMargin: () => 0, cdNow: () => 1e9, canonicalMint: (m) => m, unitOf: (u) => u, sumProofs: (ps) => ps.reduce((n, p) => n + p.amount, 0),
    cdHandOffHolderFits: () => true, wallet: { mint: 'https://m.test' }, mintOf: () => 'https://m.test',
    keysetsOf: () => ({}), keysetUnit: () => 'sat', mintSigned: () => true, cardSheetUp: () => false, cardShortId: (x) => x,
    cdHandLookedAt: {}, cardAfter: () => {}, cdId: () => 'x',
    cdStates: (w, k, ps) => { asked.push(ps.map((p) => p.secret)); return Promise.resolve(ps.map((p) => mintSays(p))); },
    console: { log() {}, warn() {} },
  };
  const T = liftAuto(wallet('08j-card-delivery.js'), ['cdHandOffCheck', 'cdHandOffPick', 'cdHandSpentAdd', 'cdHandRefusedAdd', 'cdHandOffMisfit'], deps);
  return { T, asked, deps };
}
const piece = (n, C, amount, secret) => ({ n, C, amount, secret: secret || ('sec-' + n), id: 'ks1' });
const hex32 = (i) => (i.toString(16).padStart(2, '0')).repeat(16);
const seenOf = () => ({ card, onCard: {}, sets: { ks1: true } });
test('JS1', async () => {
  // 1. a blind-signed twin: the same secret at 1 sat; the real piece (8 sat) is offered, the twin not
  {
    const tokens = {
      ['tok:' + hex32(1)]: { mint: 'https://m.test', unit: 'sat', proofs: [piece('n1', '02aa', 8), piece('n2', '02bb', 4)] },
      ['tok:' + hex32(2)]: { mint: 'https://m.test', unit: 'sat', proofs: [piece('n1', '02cc', 1)] },
    };
    const { T } = handOffRig(tokens, () => 'UNSPENT');
    const out = await T.cdHandOffCheck(seenOf(), [dropMsg(hex32(2)), dropMsg(hex32(1))], [100]);
    ok(out.length === 1 && out[0].id === hex32(1), 'JS1: a blind-signed twin at 1 sat does not keep the real drop-off from being offered', JSON.stringify(out.map((d) => d.id)));
  }
  // 2. repackaging: {P1, S (spent)} read before the real {P1, P2}: the real one is offered
  {
    const tokens = {
      ['tok:' + hex32(3)]: { mint: 'https://m.test', unit: 'sat', proofs: [piece('n1', '02aa', 8), piece('n9', '02ff', 1)] },
      ['tok:' + hex32(4)]: { mint: 'https://m.test', unit: 'sat', proofs: [piece('n1', '02aa', 8), piece('n2', '02bb', 4)] },
    };
    const { T } = handOffRig(tokens, (p) => (p.secret === 'sec-n9' ? 'SPENT' : 'UNSPENT'));
    const out = await T.cdHandOffCheck(seenOf(), [dropMsg(hex32(3)), dropMsg(hex32(4))], [100]);
    ok(out.length === 1 && out[0].id === hex32(4), 'JS1: a copy holding a spent piece read first does not hide the real drop-off', JSON.stringify(out.map((d) => d.id)));
  }
  // and {P1} alone beside the real {P1, P2}: the whole one is offered, not the part
  {
    const tokens = {
      ['tok:' + hex32(5)]: { mint: 'https://m.test', unit: 'sat', proofs: [piece('n1', '02aa', 8)] },
      ['tok:' + hex32(6)]: { mint: 'https://m.test', unit: 'sat', proofs: [piece('n1', '02aa', 8), piece('n2', '02bb', 4)] },
    };
    const { T } = handOffRig(tokens, () => 'UNSPENT');
    const out = await T.cdHandOffCheck(seenOf(), [dropMsg(hex32(5)), dropMsg(hex32(6))], [100]);
    ok(out.length === 1 && out[0].id === hex32(6), 'JS1: a part of a drop-off posted alone gives way to the whole', JSON.stringify(out.map((d) => d.id)));
  }
  // 3. six messages of spent pieces fill the mint's questions of one look; the next look does not ask of them again and finds the real one
  {
    const tokens = {};
    const bodies = [];
    for (let i = 0; i < 6; i++) { tokens['tok:' + hex32(10 + i)] = { mint: 'https://m.test', unit: 'sat', proofs: [piece('s' + i, '02e' + i, 1)] }; bodies.push(dropMsg(hex32(10 + i))); }
    tokens['tok:' + hex32(30)] = { mint: 'https://m.test', unit: 'sat', proofs: [piece('r1', '02a1', 16)] };
    bodies.push(dropMsg(hex32(30)));
    const rig = handOffRig(tokens, (p) => (/^sec-s/.test(p.secret) ? 'SPENT' : 'UNSPENT'));
    const first = await rig.T.cdHandOffCheck(seenOf(), bodies, [100]);
    const second = await rig.T.cdHandOffCheck(seenOf(), bodies, [100]);
    const askedSecond = rig.asked[rig.asked.length - 1] || [];
    ok(second.length === 1 && second[0].id === hex32(30) && askedSecond.every((s) => !/^sec-s/.test(s)),
      'JS1: spent pieces are not asked about again, so six spent messages do not keep the real one from the mint\'s questions for good',
      'first ' + first.length + ', second ' + JSON.stringify(second.map((d) => d.id)) + ', asked ' + JSON.stringify(askedSecond));
  }
});
/* ---- JS1b: a piece of another secret under the real piece's nonce (review of the RT-JS1 fix, finding 2; rv-rt2w/twin.js) ---------- */
test('JS1b', async () => {
  // the real drop-off: n1 (8 sat) + n2 (4 sat). Anybody's own: the same nonce n1, its OWN secret (its own lock), 16 sat, never spent.
  const tokens = {
    ['tok:' + hex32(1)]: { mint: 'https://m.test', unit: 'sat', proofs: [piece('n1', '02aa', 8, 'real-n1'), piece('n2', '02bb', 4, 'real-n2')] },
    ['tok:' + hex32(2)]: { mint: 'https://m.test', unit: 'sat', proofs: [piece('n1', '02dd', 16, 'attacker-own-lock-n1')] },
  };
  const offered = [];
  for (let look = 1; look <= 3; look++) {
    const { T } = handOffRig(tokens, () => 'UNSPENT');
    const out = await T.cdHandOffCheck(seenOf(), [dropMsg(hex32(1)), dropMsg(hex32(2))], [100]);
    offered.push(out.filter((d) => d.id === hex32(1)).map((d) => d.amount)[0] || 0);
  }
  ok(offered.every((x) => x === 12), 'JS1b: a piece of another secret under the real piece\'s nonce, signed for more, never keeps the real 12 sat from being offered', JSON.stringify(offered));
  // a copy of the real pieces with one of the sender's own added: the card refuses it at the tap, and after that the real one is offered
  const t2 = {
    ['tok:' + hex32(1)]: { mint: 'https://m.test', unit: 'sat', proofs: [piece('n1', '02aa', 8, 'real-n1'), piece('n2', '02bb', 4, 'real-n2')] },
    ['tok:' + hex32(3)]: { mint: 'https://m.test', unit: 'sat', proofs: [piece('n1', '02aa', 8, 'real-n1'), piece('n2', '02bb', 4, 'real-n2'), piece('n9', '02ee', 1, 'attacker-n9')] },
  };
  const rig = handOffRig(t2, () => 'UNSPENT');
  // (the card's keys: the sender's own piece is not locked to them; the rebuilt secret is not known on this phone)
  Object.assign(rig.deps, {
    cardSecretParts: (sx) => ({ nonce: 'x', date: 0, key: /^attacker/.test(sx) ? 'k-bad' : 'k-card' }),
    cardLockedHere: (c, parts) => parts.key === 'k-card',
  });
  const T = liftAuto(wallet('08j-card-delivery.js'), ['cdHandOffCheck', 'cdHandOffPick', 'cdHandSpentAdd', 'cdHandRefusedAdd', 'cdHandOffMisfit'],
    Object.assign(rig.deps, { cardSecretOf: (c, n, d) => { throw Object.assign(new Error('x'), { card: 'keys-unknown' }); } }));
  const first = await T.cdHandOffCheck(seenOf(), [dropMsg(hex32(1)), dropMsg(hex32(3))], [100]);
  T.cdHandOffMisfit(card, { token: 'tok:' + hex32(3), drop: hex32(3) });
  const second = await T.cdHandOffCheck(seenOf(), [dropMsg(hex32(1)), dropMsg(hex32(3))], [100]);
  ok(first.length === 1 && first[0].id === hex32(3) && second.length === 1 && second[0].id === hex32(1) && !!rig.deps.cdHandRefused['attacker-n9'] && !rig.deps.cdHandRefused['real-n1'],
    'JS1b: a copy the card refused at a tap loses its place for the session, only its own piece remembered, and the real one is offered',
    JSON.stringify({ first: first.map((d) => d.id.slice(0, 4)), second: second.map((d) => d.id.slice(0, 4)), refused: Object.keys(rig.deps.cdHandRefused) }));
  // a phone that is not the holder, once the card said its keys for the date: a piece locked to anything else is left before the mint is asked
  const H = liftAuto(wallet('08j-card-delivery.js'), ['cdHandOffHolderFits'], {
    cardHolderOf: () => false, cardKeysLearnt: { [card.key]: { 0: { key: 'k-card', refund: '' } } },
    cardSecretParts: (sx) => ({ key: /^attacker/.test(sx) ? 'k-bad' : 'k-card', refundKey: '' }) });
  ok(H.cdHandOffHolderFits(card, 0, [{ secret: 'real-n1' }]) === true && H.cdHandOffHolderFits(card, 0, [{ secret: 'attacker-own-lock-n1' }]) === false,
    'JS1b: on a phone that is not the holder, a piece not locked to the keys the card said for its date is left');
});

test('JS5', async () => {
  let rows = [{ id: 'r1', card: card.key, elsewhere: true, token: 'tok', freshAt: Date.now() - 1000 }];
  const deps = {
    CD_HEX33: /^0[23][0-9a-f]{64}$/, CD_HANDOFF_PART_MS: 6 * 3600 * 1000, CD_HANDOFF_FRESH_WAIT: 8000, CARD_OWED: 'owed',
    cardSheetUp: () => false, routeOpen: () => true, cdHandSeen: {}, cdHandOffDrops: () => [], cdHandFound: {},
    cardStore: () => rows.slice(), mustSave: (k, v) => { rows = v; },
    FoxyWallet: { tokenInfo: () => ({ mint: 'https://m.test', unit: 'sat', proofs: [{ secret: 'a' }, { secret: 'b' }] }) },
    canonicalMint: (m) => m, unitOf: (u) => u, wallet: {}, mintOf: () => 'https://m.test',
    withTimeout: (p) => p, cdStates: () => Promise.resolve(['UNSPENT', 'SPENT']), cdId: () => 'x', console: { log() {}, warn() {} },
  };
  const T = liftAuto(wallet('08j-card-delivery.js'), ['cdHandOffFresh'], deps);
  await T.cdHandOffFresh(card.key);
  const r = rows[0] || {};
  ok(r.partAt > 0 && !(Number(r.freshAt) > 0), 'JS5: a row the mint says is partly spent is marked and is no longer fresh to write', JSON.stringify(r));
});

/* ---- AWAY: putting Foxy away ends a card flow's PIN -------------------------------------------------------------------------- */
test('AWAY', () => {
  const putAway = methodOf('07-history-tokens-mints.js', 'putAway');
  const self = { _fcFlowGen: 3, fcPinsForget() {}, fcSuForget() {}, tidyChangeLater() {} };
  const keep = global.window;
  global.window = {};
  try { putAway.call(self, true); } finally { if (keep === undefined) delete global.window; else global.window = keep; clearTimeout(self._closingT); }
  ok(self._fcFlowGen === 4, 'AWAY: putting Foxy away moves the card flow on, so a flow\'s own timer holding its PIN does nothing after', String(self._fcFlowGen));
});

/* ---- LT: a locktime is a whole number ------------------------------------------------------------------------------------- */
test('LT', () => {
  const T = liftAuto(wallet('00-header-and-mint-errors.js'), ['locktimeOf'], {});
  const sec = (v) => ({ secret: JSON.stringify(['P2PK', { nonce: 'n', data: '02' + 'a'.repeat(64), tags: [['locktime', v]] }]) });
  ok(T.locktimeOf(sec(1800000000)) === 1800000000 && T.locktimeOf(sec('1800000000')) === 1800000000, 'LT: a whole number, as a number or as digits, is read');
  ok(T.locktimeOf(sec('1800000000.5')) === -1 && T.locktimeOf(sec(true)) === -1 && T.locktimeOf(sec('1e9')) === -1 && T.locktimeOf(sec(1.5)) === -1
    && T.locktimeOf(sec(' 1800000000')) === -1, 'LT: a fraction, true, an exponent or spaces are unreadable');
  const C = liftAuto(wallet('08e-cashu-id.js'), ['cidLocktimeOf'], { locktimeOf: T.locktimeOf });
  ok(C.cidLocktimeOf(sec(true)) === -1 && C.cidLocktimeOf(sec('1800000000')) === 1800000000, 'LT: the Ecash ID reads a locktime the same way');
});

/* ---- TWICE: a till payment whose lock names one key twice is refused by the cashier (from the Android review) ------------------ */
test('TWICE', () => {
  const T = liftAuto(wallet('00-header-and-mint-errors.js'), ['namesKeyTwice'], {});
  const K1 = '02' + 'a'.repeat(64), K1odd = '03' + 'a'.repeat(64), K2 = '02' + 'b'.repeat(64);
  const sec = (data, tags) => ({ secret: JSON.stringify(['P2PK', { nonce: 'n', data, tags: tags || [] }]) });
  ok(T.namesKeyTwice(sec(K1, [['pubkeys', K1]])) && T.namesKeyTwice(sec(K1, [['pubkeys', K1odd]])) && T.namesKeyTwice(sec(K1, [['refund', K2, K2]])),
    'TWICE: a lock naming one key twice (as data and in pubkeys, under either prefix, or twice among refund keys) is seen');
  ok(!T.namesKeyTwice(sec(K1)) && !T.namesKeyTwice(sec(K1, [['pubkeys', K2], ['refund', K1]])) && !T.namesKeyTwice({ secret: 'plain' }),
    'TWICE: and a lock naming each key once is not');
  const src = fnSrc(wallet('07-request-delivery.js'), 'readPayment');
  ok(/open\.purpose === 'till' && proofs\.some\(namesKeyTwice\)/.test(src), 'TWICE: the cashier refuses such a payment to a till, so its forward never sticks at the keeper');
});

/* ---- PICK: change a card is owed, in the unit of each opening's keyset ------------------------------------------------------- */
test('PICK', async () => {
  let saved = null;
  const taught = [];
  const deps = {
    cardPickupWallet: () => Promise.resolve({ w: 1 }),
    cardAskChange: () => Promise.resolve({ rows: [{ blind: [
      { B_: '02b1', id: 'satks', amount: 4, K: 'k1', dleq: { e: 'e', s: 's' } },
      { B_: '02b2', id: 'usdks', amount: 50, K: 'k2', dleq: { e: 'e', s: 's' } }] }], blocked: [], unmade: [] }),
    unitOf: (u) => u, cardPickupCovered: () => ({}), cardShortId: (x) => x,
    keysetUnit: (m, id) => (id === 'usdks' ? 'usd' : id === 'satks' ? 'sat' : ''),
    cardKeysetTeach: (w, short, unit) => { taught.push(short + ':' + unit); return (short === 'usdks') === (unit === 'usd') ? { ok: 1 } : null; },
    cardKeyPath: () => 'p', cardPickupSkip: () => {}, piecesFingerprint: (l) => l.map((x) => x.secret).join(','), canonicalMint: (m) => m,
    cardPickupAll: () => [], save: (k, v) => { saved = v; }, CARD_PICKUP: 'pickup', satsOf: (a) => Number(a) || 0, cardSaid: () => '',
    cardGot: () => ({}), cardPickupHeard: [], console: { log() {}, warn() {} },
    window: { CashuTS: { pointFromHex: (h) => ({ toHex: () => h }) } },
  };
  const T = liftAuto(wallet('08a-flashcard.js'), ['cardPickupAsk'], deps);
  await T.cardPickupAsk({ card: { key: 'c', record: { mint: 'https://m.test', unit: 'sat' } }, items: [] });
  const units = (saved || []).map((r) => r.unit + ':' + r.blind.map((b) => b.B_).join(',')).sort();
  ok(JSON.stringify(units) === JSON.stringify(['sat:02b1', 'usd:02b2']), 'PICK: a card of both units has each opening\'s change filed in its keyset\'s unit', JSON.stringify(units) + ' taught ' + JSON.stringify(taught));
  // what waits is said, and put on, one unit at a time
  const W = liftAuto(wallet('08a-flashcard.js'), ['cardPickupWaiting'], {
    cardPickupOf: () => saved, unitOf: (u) => u, satsOf: (a) => Number(a) || 0, cardGot: (u, n) => ({ unit: u, amount: n }) });
  const w = W.cardPickupWaiting('c');
  ok(w.unit === 'sat' && w.amount === 4 && w.count === 1 && (w.also || []).length === 1 && w.also[0].unit === 'usd' && w.also[0].amount === 50,
    'PICK: what waits is said unit by unit, never sats and cents added together, the other unit in `also`', JSON.stringify(w));
  // a tap puts on one unit's change, and the next tap the other's, whichever kept failing
  const tried = [];
  const P = liftAuto(wallet('08a-flashcard.js'), ['cardPickupWrite'], {
    cardPickupTurn: {}, cardPickupOf: () => saved, unitOf: (u) => u, satsOf: (a) => Number(a) || 0, cardOpeningB: () => '',
    cardGot: (u, n) => ({ unit: u, amount: n }), cardChangeProve: () => Promise.resolve([]), cardPickupAll: () => saved, save: () => {},
    cardSaid: () => '', window: { CashuTS: { pointFromHex: (h) => ({ toHex: () => h }) } }, console: { log() {}, warn() {} } });
  for (let i = 0; i < 3; i++) { const r = await P.cardPickupWrite({}, { key: 'c' }, []); tried.push(r && r.unit); }
  ok(JSON.stringify(tried) === JSON.stringify(['sat', 'usd', 'sat']), 'PICK: and each tap tries the unit the last one did not', JSON.stringify(tried));
});

/* ---- LOAD: a card's own change noted with its whole secret and keyset id ------------------------------------------------------ */
test('LOAD', () => {
  const T = liftAuto(wallet('08a-flashcard.js'), ['cardChangePinned'], {
    cardSecretOf: (c, n, d) => 'secret-of-' + n + '-' + d, cardLoadedHash: (s) => 'h(' + s + ')', cardShortId: (x) => String(x).slice(0, 16) });
  const p = T.cardChangePinned({}, { keyset: '00aabbccddeeff00', nonce: 'nn', date: 7, amount: 4, C: 'cc' }, { id: '00aabbccddeeff0011223344' });
  ok(p.sh === 'h(secret-of-nn-7)' && p.fid === '00aabbccddeeff0011223344', 'LOAD: a proved change piece carries its secret\'s hash and its whole keyset id', JSON.stringify(p));
  const q = T.cardChangePinned({}, { keyset: '0011111111111111', nonce: 'nn', date: 7 }, { id: '00aabbccddeeff0011223344' });
  ok(!q.fid, 'LOAD: and no whole id where the card put it in another keyset than the mint signed', JSON.stringify(q));
  const src = fnSrc(wallet('08a-flashcard.js'), 'cardLoadChange');
  ok((src.match(/cardChangePinned\(/g) || []).length >= 2, 'LOAD: cardLoadChange pins every piece it counts as written');
});

/* ---- PARTS: the excess over the row's amount off every part, never below its tip ------------------------------------------------ */
test('PARTS', () => {
  const P = (amount, n) => ({ amount, id: '00aa', secret: 'x'.repeat(n || 400) + Math.random(), C: '02' + 'b'.repeat(64) });
  const proofs = [];
  for (let i = 0; i < 30; i++) proofs.push(P(64, 200));
  const total = 30 * 64;
  const r = { proofs, amount: total - 300, tip: 600, base: total - 900, value: 0 };
  const T = liftAuto(wallet('08d-till.js'), ['tillParts', 'tillBodyOf'], {
    TILL_SEND_MAX: 4000, TILL_PROOFS_MAX: 10, TILL_NONCE: /^[0-9a-f]{32}$/, utf8Length: (s) => Buffer.byteLength(String(s)),
    sumProofs: (ps) => ps.reduce((n, p) => n + p.amount, 0), satsOf: (a) => Number(a) || 0, unitOf: (u) => u,
    canonicalMint: (m) => m });
  const parts = T.tillParts(r).map((b) => JSON.parse(b));
  const tips = parts.map((p) => p.tip || 0), bases = parts.map((p) => p.base || 0);
  const sumTip = tips.reduce((a, b) => a + b, 0), sumBase = bases.reduce((a, b) => a + b, 0);
  ok(parts.length > 1 && sumTip === 600 && sumBase + sumTip === r.amount && parts.every((p) => (p.base || 0) >= (p.tip || 0)),
    'PARTS: what the pieces hold over the row comes off every part\'s sale, none below its tip, and the parts add up', JSON.stringify({ tips, bases }));
});

/* ---- HIST: a dollar row at a mint of one currency ---------------------------------------------------------------------------- */
test('HIST', () => {
  // the books' loop of renderHistory, run as it is written there
  const text = read('build/app/26-render-history-and-contacts.js');
  const loop = /    books\.forEach\(\(b\) => \{\n      twoAt\.set[\s\S]*?\n    \}\);\n/.exec(text);
  const usdRow = { unit: 'usd' }, satRow = { unit: 'sat' };
  const balRow = new Map(), twoAt = new Map(), flagged = new Map();
  const books = [{ mint: 'm', two: false, unit: 'sat', A: { balOf: new Map([[usdRow, 500], [satRow, 700]]), flagged: new Map() } }];
  if (loop) new Function('books', 'balRow', 'twoAt', 'flagged', loop[0])(books, balRow, twoAt, flagged);
  ok(!!loop && !balRow.has(usdRow) && balRow.get(satRow) === 700, 'HIST: a dollar row at a mint of one currency gets no bitcoin balance', JSON.stringify([...balRow.values()]));
  const src = read('build/app/26-render-history-and-contacts.js');
  // (no row shows a BAL line any more: the keeper, 2026-11-27, put the mint's name in its place)
  ok(!/balText: [^\n]*'BAL '/.test(src), 'HIST: and its row shows no BAL line');
});

(async () => {
  const only = process.argv[2];
  for (const [name, fn] of cases) {
    if (only && only !== name) continue;
    try { await fn(); } catch (e) { ok(false, name + ' threw', (e && e.stack) || e); }
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();

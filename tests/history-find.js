'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* history-find.js: HISTORY across every mint: one list, a filter, and a search that finds a payment by its receipt.
 *
 *     node tests/history-find.js
 *
 * The keeper's words of 2026-11-12. HISTORY shows the activity of every mint in one list, newest first, titled HISTORY. Each
 * card shows its currency in the round tile ($ or ₿) and, when the wallet holds money at more than one mint, the mint's name.
 * A FILTER button at the foot on the right: mints, kind, currency, a date range and the network, each as many or as few as
 * wanted, with a way to clear them. A SEARCH button at the foot on the left: a receipt pasted (an invoice, a payment hash,
 * a proof of payment, a Cashu token, a transaction id) finds its payment, and words find a note or an address. "If I'm not
 * sure I got a payment, I can ask the receiver for the receipt hash ... copy and paste that in my history to see if I got
 * the payment."
 *
 *   A  the wallet's lookup (FoxyWallet.findPayment), on the real wallet:
 *      A1 a token paid from one phone to another found on both, end to end at a stand-in mint
 *      A2 every kind of receipt against rows of each kind, at more than one mint
 *      A3 nothing leaves the phone: no request, no bridge message, no write, no log line with the text in it
 *   B  the page, rendered in jsdom against a stand-in wallet with three mints:
 *      B1 every mint's rows in one list, newest first, titled HISTORY with no mint chevron
 *      B2 each card's tile says its currency
 *      B3 the mint's name on each card only while money is held at more than one mint
 *      B4 the filter: its button, each part, combined, said while on, cleared
 *      B5 the search: a receipt pasted opens its payment, several are listed, none is said; notes and addresses
 *      B6 the books across mints, and one mint's books as they were
 *      B7 a card's own history matches HISTORY: no tabs, the same entries, FILTER (no MINTS) and SEARCH, its books never hidden
 *      B8 a payment's detail names its own mint
 *      B10 the red team's findings of 2026-11-20: books for every balance, under any filter; one mint written two ways;
 *          two mints of one name; a receipt opened with no mint asked; the search forgotten on leaving; a gone mint filtered
 *   C  thousands of entries: the lookup and the list timed at 500 and 5,000 */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
const eq = (got, want, name) => ok(JSON.stringify(got) === JSON.stringify(want), name,
  'got ' + JSON.stringify(got) + ', wanted ' + JSON.stringify(want));
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 180000).unref();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (hex) => crypto.createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');
const rnd = () => crypto.randomBytes(32).toString('hex');
// what the three lists hash to, and three names they make: a change to either is a change to every name a person was shown

/* A BOLT11 invoice that carries `hash` as its payment hash, its bech32 checksum right. The signature is not one: the lookup
 * reads the payment hash and nothing that needs a signature. */
const BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function polymod(values) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= G[i];
  }
  return chk;
}
function invoiceWith(hash, hrp) {
  const h = hrp || 'lnbc10u';
  const words = [];
  for (let i = 0; i < 7; i++) words.push((i * 5 + 3) % 32);
  words.push(1, 1, 20);                       // p, 52 words
  let acc = 0, bits = 0;
  for (const byte of Buffer.from(hash, 'hex')) {
    acc = (acc << 8) | byte; bits += 8;
    while (bits >= 5) { bits -= 5; words.push((acc >> bits) & 31); }
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31);
  for (let i = 0; i < 104; i++) words.push((i * 7) % 32);
  const exp = [...h].map((c) => c.charCodeAt(0) >> 5).concat([0], [...h].map((c) => c.charCodeAt(0) & 31));
  const mod = polymod(exp.concat(words, [0, 0, 0, 0, 0, 0])) ^ 1;
  const chk = [];
  for (let i = 0; i < 6; i++) chk.push((mod >> (5 * (5 - i))) & 31);
  return h + '1' + words.concat(chk).map((v) => BECH[v]).join('');
}

// ==== A. the wallet's lookup =================================================================================================
const MINT = 'https://m.test';
const MINT2 = 'https://other.test';

function page(o) {
  const opts = o || {};
  const phone = nativePhone({ words: opts.words || PHONE_WORDS });
  let mint = opts.mint || null;
  const posts = [];
  const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      posts.push(m.action);
      if (m.action === 'mintRequest') return reply(w, m.id, mint.handle(m));
      if (m.action === 'inboxAnswer') return reply(w, m.id, 'ok');
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => { phone.attach(w); if (!mint && opts.mintToo !== false) mint = fakeMint(w, { p2pk: true }); },
    storage: opts.storage || undefined,
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.mint = mint;
  ctx.posts = posts;
  return ctx;
}

async function partA() {
  console.log('A1. a token paid from one phone to another, found on both');
  {
    const rx = page();
    const W = rx.W;
    if (typeof W.findPayment !== 'function') {
      ok(false, 'the wallet has a lookup for a pasted receipt (FoxyWallet.findPayment)', typeof W.findPayment);
      return false;
    }
    await W.connect(MINT, { remember: true });
    await W.claim((await W.invoice(500, '')).hash);
    const payer = page({ mint: rx.mint, words: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
    await payer.W.connect(MINT, { remember: true });
    await payer.W.claim((await payer.W.invoice(900, '')).hash);
    const sent = await payer.W.sendToken(120, { unit: 'sat' });
    const token = sent.token;
    const got = await W.receiveToken(token);
    const rows = await W.transactions(500);
    const mine = rows.filter((r) => r.hash === got.hash)[0];
    ok(!!mine && mine.dir === 'in', 'the receiver has the payment in its history', JSON.stringify(mine || null).slice(0, 200));
    ok(!!mine && typeof mine.fp === 'string' && mine.fp === W.piecesFingerprint(W.tokenInfo(token).proofs),
       'its entry keeps the fingerprint of the pieces it took (and nothing that spends)', JSON.stringify(mine && mine.fp));
    const found = W.findPayment(token);
    ok(found.kind === 'token' && found.hits.length === 1 && found.hits[0].hash === got.hash && found.hits[0].dir === 'in'
       && found.hits[0].mint === MINT, 'the receiver pastes the token and finds that payment', JSON.stringify(found));
    const theirs = payer.W.findPayment(token);
    const sentRow = (await payer.W.transactions(500)).filter((r) => r.dir === 'out' && r.sats === 120)[0];
    const info = W.tokenInfo(token);
    ok(theirs.hits.length === 1 && !!sentRow && theirs.hits[0].hash === sentRow.hash && theirs.hits[0].dir === 'out',
       'the payer pastes the same token and finds the payment they made', JSON.stringify(theirs));
    const one = rx.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat', proofs: [info.proofs[0]] });
    ok(payer.W.findPayment(one).hits.length === 1, 'a token holding part of what was sent still finds the payment that sent it');
    const wRx = W.paymentWords(mine);
    const wPay = payer.W.paymentWords(sentRow);
    ok(/^[a-z]+ [a-z]+ [a-z]+$/.test(wRx) && wRx === wPay, 'the receiver’s entry and the payer’s entry have the same three words', wRx + ' | ' + wPay);
    ok(wRx === W.paymentWordsOf('ecash:' + W.piecesFingerprint(info.proofs)), 'made from the fingerprint of the pieces paid');
    ok(payer.W.tagsFor(sentRow.hash).fp === W.piecesFingerprint(info.proofs),
       'the payer’s note on the token keeps that fingerprint, for when the token’s text is let go', JSON.stringify(payer.W.tagsFor(sentRow.hash).fp));
    ok(payer.W.paymentWords(sentRow, { to: 'ecash', fp: payer.W.tagsFor(sentRow.hash).fp }) === wPay, 'and its words read from it alone');
    const byWords = W.findPayment('  ' + wRx.toUpperCase().split(' ').join('   ') + ' ');
    ok(byWords.kind === 'words' && byWords.hits.length === 1 && byWords.hits[0].hash === got.hash, 'the three words, in capitals and with extra spaces, find it', JSON.stringify(byWords));
    ok(payer.W.findPayment(wPay).hits[0].hash === sentRow.hash, 'and the payer finds theirs by the same words');
    const stranger = page({ mint: rx.mint, words: 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above' });
    await stranger.W.connect(MINT, { remember: true });
    await stranger.W.claim((await stranger.W.invoice(300, '')).hash);
    const other = (await stranger.W.sendToken(50, { unit: 'sat' })).token;
    const none = W.findPayment(other);
    ok(none.kind === 'token' && none.hits.length === 0 && none.taken === null, 'a token this phone never took finds nothing', JSON.stringify(none));
  }

  console.log('\nA2. every kind of receipt');
  const P1 = rnd(), H1 = sha(P1);         // a receive: its payment hash kept
  const P2 = rnd(), H2 = sha(P2);         // a payment with its proof of payment kept
  const P3 = rnd(), H3 = sha(P3);         // a payment at another mint, no proof kept
  const INV1 = invoiceWith(H1), INV2 = invoiceWith(H2), INV3 = invoiceWith(H3, 'lnbc2500n');
  const TXID = rnd();
  const proof = (amount, secret) => ({ amount, secret, C: '02' + crypto.randomBytes(32).toString('hex'), id: '009a1f293253e41e' });
  const SECRET_B = rnd(), SECRET_D = rnd(), SECRET_E = rnd(), SECRET_F = rnd();
  const pre = page({ mintToo: false });
  const CT = pre.window.CashuTS;
  const enc = (proofs, mint) => CT.getEncodedToken({ mint: mint || MINT, unit: 'sat', proofs });
  const tokB = enc([proof(64, SECRET_B)]);
  const tokD = enc([proof(32, SECRET_D)]);
  const tokE = enc([proof(16, SECRET_E)]);
  const tokF = enc([proof(8, SECRET_F)], MINT2);
  const W0 = pre.W;
  const fpB = W0.piecesFingerprint([{ secret: SECRET_B }]);
  const fpE = W0.piecesFingerprint([{ secret: SECRET_E }]);
  const fpF = W0.piecesFingerprint([{ secret: SECRET_F }]);
  const Y = (secret) => CT.hashToCurve(new TextEncoder().encode(secret)).toHex(true);
  const now = Math.floor(Date.now() / 1000);
  const log = [
    { hash: 'q-in-ln', dir: 'in', sats: 500, payHash: H1, mint: MINT, settled: true, state: 'success', at: now - 10 },
    { hash: 'q-out-ln', dir: 'out', sats: 300, bolt11: INV2, preimage: P2, mint: MINT, settled: true, state: 'success', at: now - 20 },
    { hash: 'q-out-np', dir: 'out', sats: 250, bolt11: INV3, mint: MINT2, settled: true, state: 'success', at: now - 30 },
    { hash: 'onchain-plan1', dir: 'out', sats: 20000, network: 'ON-CHAIN', mint: MINT, settled: true, state: 'success', at: now - 40 },
    { hash: 'till-' + fpB, dir: 'in', sats: 64, mint: MINT, settled: true, state: 'success', at: now - 50 },
    { hash: 'token-out-ys', dir: 'out', sats: 32, mint: MINT, settled: true, state: 'success', at: now - 60 },
    { hash: 'token-1700000000', dir: 'in', sats: 16, mint: MINT, settled: true, state: 'success', at: now - 70 },
    { hash: 'req-abc', dir: 'in', sats: 8, fp: fpF, mint: MINT2, settled: true, state: 'success', at: now - 80 },
    { hash: 'tap-1234-xyz', dir: 'in', sats: 7, mint: MINT, settled: true, state: 'success', at: now - 90 },
  ];
  const storage = {
    'foxy.cashu.log': JSON.stringify(log),
    'foxy.txmeta': JSON.stringify({ 'onchain-plan1': { txid: TXID, to: 'bc1q…' } }),
    'foxy.cashu.audit': JSON.stringify([{ hash: 'token-out-ys', slim: true, kind: 'token', ys: [Y(SECRET_D)], at: now - 60, mint: MINT }]),
    'foxy.cashu.taken': JSON.stringify([{ f: fpE, at: Date.now() - 3600000, sats: 16 }]),
  };
  const ctx = page({ mintToo: false, storage });
  const W = ctx.W;
  const hashes = (r) => r.hits.map((h) => h.hash);
  eq(hashes(W.findPayment(INV1)), ['q-in-ln'], 'an invoice this phone was paid finds its receive, by the payment hash kept');
  eq(W.findPayment(INV1).kind, 'invoice', 'and says it read an invoice');
  eq(hashes(W.findPayment('lightning:' + INV1.toUpperCase())), ['q-in-ln'], 'with lightning: in front and in capitals as well');
  eq(hashes(W.findPayment(H1)), ['q-in-ln'], 'its payment hash finds it');
  eq(hashes(W.findPayment(P1)), ['q-in-ln'], 'the payer’s proof of payment (the preimage) finds it: it hashes to the payment hash');
  eq(hashes(W.findPayment(INV2)), ['q-out-ln'], 'an invoice this phone paid finds the payment');
  eq(hashes(W.findPayment(H2)), ['q-out-ln'], 'its payment hash finds the payment, read from the invoice kept');
  eq(hashes(W.findPayment(P2.toUpperCase())), ['q-out-ln'], 'its proof of payment finds it');
  eq(hashes(W.findPayment(P3)), ['q-out-np'], 'a proof of payment finds a payment that kept only its invoice, at another mint');
  eq(W.findPayment(P3).hits[0].mint, MINT2, 'and says which mint it was at');
  eq(hashes(W.findPayment(TXID)), ['onchain-plan1'], 'an on-chain transaction id finds the payment that made it');
  eq(hashes(W.findPayment(TXID + ':1')), ['onchain-plan1'], 'as txid:vout too');
  eq(hashes(W.findPayment(tokB)), ['till-' + fpB], 'a token finds the entry named by its pieces (a till’s)');
  eq(hashes(W.findPayment(tokF)), ['req-abc'], 'a token finds the entry that kept its fingerprint, at another mint');
  eq(hashes(W.findPayment(tokD)), ['token-out-ys'], 'a token finds the payment whose receipt kept its pieces’ public values');
  const e = W.findPayment(tokE);
  ok(e.hits.length === 0 && e.taken && e.taken.sats === 16 && Math.abs(e.taken.at - (Date.now() - 3600000)) < 60000,
     'ecash taken before entries kept a fingerprint: no entry, and the time it was taken', JSON.stringify(e));
  eq(hashes(W.findPayment('tap-1234-xyz')), ['tap-1234-xyz'], 'a payment’s own id finds it, exactly');
  eq(W.findPayment('tap-1234-xyz').kind, 'id', 'and is read as an id');
  eq(hashes(W.findPayment(invoiceWith(rnd()))), [], 'an invoice of nobody’s finds nothing');
  eq(hashes(W.findPayment(rnd())), [], 'a hash of nothing here finds nothing');
  eq(hashes(W.findPayment('tap-1234')), [], 'part of an id finds nothing');
  eq(W.findPayment('   ').kind, 'empty', 'nothing pasted is nothing');

  console.log('\nA2b. a payment’s QUICK CODE finds it (the code itself: tests/quick-code.js)');
  {
    const wIn = W.paymentWords(log[0]);
    const wChain = W.paymentWords(log[3]);
    ok(/^[a-z]+ [a-z]+ [a-z]+$/.test(wIn) && /^[a-z]+ [a-z]+ [a-z]+$/.test(wChain), 'two entries with a QUICK CODE', wIn + ' | ' + wChain);
    eq(hashes(W.findPayment(wIn)), ['q-in-ln'], 'its QUICK CODE finds the payment');
    eq(W.findPayment(wIn).kind, 'words', 'and is read as a QUICK CODE');
    eq(hashes(W.findPayment(wChain.replace(/ /g, '\t '))), ['onchain-plan1'], 'with tabs and spaces between the words');
    eq(hashes(W.findPayment(wIn.replace(/ /g, ''))), ['q-in-ln'], 'with no spaces at all');
    eq(hashes(W.findPayment(wIn.toUpperCase().replace(/ /g, ''))), ['q-in-ln'], 'in capitals, with no spaces');
    eq(hashes(W.findPayment(wIn.split(' ').map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(' '))), ['q-in-ln'], 'as Title Case');
    /* The keeper, 2026-11-27: "typing a quick code into the history search does not find the transaction". The box looks as
     * a person types, a letter at a time; only the whole code, with its last letter, was looked up as one, so every step on
     * the way said none matched, even on a card titled with that code. Part of a code, from its third letter, finds every
     * payment whose code holds it. */
    const firstTwo = wIn.split(' ').slice(0, 2).join(' ');
    ok(hashes(W.findPayment(firstTwo)).indexOf('q-in-ln') >= 0, 'part of a QUICK CODE, as it is typed (its first two words), finds the payment', JSON.stringify(W.findPayment(firstTwo)));
    ok(hashes(W.findPayment(wIn.slice(0, -2))).indexOf('q-in-ln') >= 0, 'and so does the code with its last letters still to come', wIn.slice(0, -2));
    ok(hashes(W.findPayment(wIn.split(' ').slice(1).join(' ').toUpperCase())).indexOf('q-in-ln') >= 0, 'and its last two words, in capitals');
    ok(hashes(W.findPayment(wChain.split(' ')[0].slice(0, 3))).indexOf('onchain-plan1') >= 0, 'from its third letter');
    eq(hashes(W.findPayment(wChain.slice(0, 2))), [], 'but two letters are no part of a code: they would name nearly every payment');
    ok(hashes(W.findPayment(firstTwo)).every((h) => W.paymentWords(log.filter((r) => r.hash === h)[0]).replace(/ /g, '').indexOf(firstTwo.replace(/ /g, '')) >= 0),
       'part of a code finds only payments whose code holds it');
    eq(hashes(W.findPayment('zzzq')), [], 'and letters in no code find nothing');
    const L = W.paymentWordLists();
    eq(W.findPayment(L.feelings[0] + ' ' + L.colors[0]).kind, 'id', 'two words are not a QUICK CODE');
    eq(W.findPayment(L.feelings[0] + ' ' + L.colors[0] + ' dragonzzz').kind, 'id', 'nor three that are not on the lists');
    eq(W.findPayment(L.colors[0] + ' ' + L.feelings[0] + ' ' + L.animals[0]).kind, 'id', 'nor the right words in the wrong order');
    eq(hashes(W.findPayment(L.feelings[0] + ' ' + L.colors[0] + ' ' + L.animals[0])).filter((h) => W.paymentWords(log.filter((r) => r.hash === h)[0]) !== [L.feelings[0], L.colors[0], L.animals[0]].join(' ')), [],
       'a QUICK CODE finds only payments whose code it is');
  }

  console.log('\nA3. nothing leaves the phone');
  {
    // (the page's own load first: it tells the native side the hosts it knows, `carryOverHosts`, which no search sends)
    await wait(60);
    const said = [];
    const was = { log: ctx.window.console.log, warn: ctx.window.console.warn, error: ctx.window.console.error, info: ctx.window.console.info };
    ['log', 'warn', 'error', 'info'].forEach((k) => { ctx.window.console[k] = (...a) => said.push(a.map(String).join(' ')); });
    let fetched = 0;
    const realFetch = ctx.window.fetch;
    ctx.window.fetch = () => { fetched += 1; return Promise.reject(new Error('no')); };
    const before = ctx.posts.length;
    const store = () => { const o = {}; for (let i = 0; i < ctx.window.localStorage.length; i++) { const k = ctx.window.localStorage.key(i); o[k] = ctx.window.localStorage.getItem(k); } return JSON.stringify(o); };
    const snap = store();
    const asked = [INV1, P1, H2, TXID, tokB, tokD, tokE, 'cashuBnotatokenatallbutlongenough', 'someone@example.com'];
    asked.forEach((t) => W.findPayment(t));
    log.forEach((r) => W.findPayment(W.paymentWords(r) || 'none'));
    await wait(30);
    ['log', 'warn', 'error', 'info'].forEach((k) => { ctx.window.console[k] = was[k]; });
    ctx.window.fetch = realFetch;
    ok(fetched === 0 && ctx.posts.length === before, 'no request and no message to the phone’s native side', fetched + ' fetches, ' + (ctx.posts.length - before) + ' posts');
    ok(store() === snap, 'nothing written to the store');
    const leaked = said.filter((l) => asked.some((t) => l.indexOf(t.slice(0, 20)) >= 0 || l.indexOf(t.slice(-20)) >= 0));
    ok(leaked.length === 0, 'no log line carries what was pasted', leaked.join(' | ').slice(0, 300));
    const named = log.map((r) => W.paymentWords(r)).filter(Boolean);
    ok(!said.some((l) => named.some((n) => l.indexOf(n) >= 0)), 'nor a payment’s words');
    const src = fs.readFileSync(path.join(ROOT, 'build', 'wallet', '20-helpers.js'), 'utf8');
    const body = src.slice(src.indexOf('findPayment: function'), src.indexOf('findPayment: function') + 6000);
    ok(/no mint, no relay and no network is asked/.test(src) && !/console\.|fetch\(|FoxyStore\.post|save\(|mustSave\(/.test(body.slice(0, body.indexOf('\n    },\n'))),
       'the lookup’s own code asks nothing, writes nothing and logs nothing, and says so');
  }
  return true;
}

// ==== B. the page ============================================================================================================
const shell = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'page.json'), 'utf8'));
const assets = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'manifest.json'), 'utf8'));
const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');
const RENDERER = fs.readFileSync(path.join(ROOT, 'build', 'foxy-render.js'), 'utf8');
const unpack = (uuid) => fs.readFileSync(path.join(ROOT, assets.find((a) => a.uuid === uuid).file), 'utf8');
const REACT = unpack('8d4aa6b2-16cb-4c42-a6f2-d85feb8c0047');
const REACT_DOM = unpack('93c76fbd-259d-463c-a60d-5ed97ad7e690');
const open = shell.open.replace(/data-props="([^"]*)"/, (m, v) => {
  const props = JSON.parse(v.replace(/&quot;/g, '"'));
  props.startStatic = { default: true };
  return 'data-props="' + JSON.stringify(props).replace(/"/g, '&quot;') + '"';
});
const pageHtml = markup
  .replace(/<script src="64b433ba-[^"]*"><\/script>/, '')
  .replace(shell.marker, () => open + app + '</script>');

function mount() {
  const errors = [];
  const logs = [];
  const vc = new VirtualConsole();
  vc.on('log', (...a) => logs.push(a.map(String).join(' ')));
  vc.on('warn', (...a) => logs.push(a.map(String).join(' ')));
  vc.on('error', (...a) => { errors.push(a.map(String).join(' ').slice(0, 300)); logs.push(a.map(String).join(' ')); });
  vc.on('jsdomError', (e) => errors.push('jsdom: ' + String(e && e.message).slice(0, 300)));
  const dom = new JSDOM(pageHtml, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://foxy.test/index.html', virtualConsole: vc });
  const w = dom.window;
  w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  w.ResizeObserver = w.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.IntersectionObserver = w.IntersectionObserver || class { observe() {} unobserve() {} disconnect() {} };
  w.HTMLCanvasElement.prototype.getContext = () => null;
  w.scrollTo = () => {};
  const run = (text) => { const s = w.document.createElement('script'); s.textContent = text; w.document.head.appendChild(s); };
  run('(function(){var n=Number.prototype.toLocaleString;Number.prototype.toLocaleString=function(l,o){return n.call(this,l===undefined?"en-US":l,o);};})();');
  run(REACT);
  run(REACT_DOM);
  const dc = w.document.querySelector('script[type="text/x-dc"]');
  run('window.__foxyComponentFactory = function (DCLogic, StreamableLogic, React) {\n' + dc.textContent
    + '\n;return (typeof Component!=="undefined"&&Component)||undefined;\n};');
  run('(function(){var f=window.__foxyComponentFactory;window.__foxyComponentFactory=function(a,b,R){'
    + 'var C=f(a,b,R);return class extends C{constructor(p){super(p);window.__logic=this;}};};})();');
  run(RENDERER);
  return { dom, w, errors, logs };
}

const FORGE = 'https://forge.flashapp.me';
const MB = 'https://mint.minibits.cash/Bitcoin';
const MAC = 'https://mint.macadamia.cash';
const PRICE = 75000;
const DAY = 86400;
const NOW = Math.floor(Date.now() / 1000);
/* The "today" rows sit 10, 20 and 30 minutes back. In the first half hour of the phone's day those minutes belong to
 * yesterday, and "FROM today" rightly leaves them out; so the steps shrink to fit inside today (the order is kept). */
const SOD = (() => { const d = new Date(NOW * 1000); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(); })();
const STEP = Math.max(1, Math.min(600, Math.floor((SOD - 1) / 3)));
const INV_SEEN = invoiceWith(rnd());
const row = (hash, mint, dir, sats, at, extra) => Object.assign({ hash, mint, dir, sats, settled: true, state: 'success', at, memo: '' }, extra || {});
function wallet(w, opts) {
  const o = opts || {};
  const bal = o.bal || { [FORGE]: { sat: 25066, usd: 1033 }, [MB]: { sat: 6149, usd: 0 }, [MAC]: { sat: 0, usd: 0 } };
  // newest first, as the wallet keeps them: the mints interleaved
  const txs = o.txs || [
    row('f-in-1', FORGE, 'in', 20000, NOW - STEP, { memo: 'Forge rent', payHash: rnd() }),
    row('m-in-1', MB, 'in', 6000, NOW - 2 * STEP, { memo: 'Minibits coffee', fp: 'aaaaaaaaaaaaaa' }),
    row('f-usd-1', FORGE, 'in', 0, NOW - 3 * STEP, { unit: 'usd', amount: 1033, memo: 'Forge dollars', fp: 'bbbbbbbbbbbbbb' }),
    row('m-in-2', MB, 'in', 149, NOW - 3 * DAY, { memo: 'Minibits tip', bolt11: INV_SEEN }),
    row('f-in-2', FORGE, 'in', 5066, NOW - 40 * DAY, { memo: 'Forge lunch', fp: 'cccccccccccccc' }),
  ];
  const strip = (u) => String(u || '').replace(/\/+$/, '');
  const at = (m) => bal[strip(m) || W.mintUrl] || { sat: 0, usd: 0 };
  const W = {
    bal, txs, finds: [], clipText: '',
    connected: true,
    mintUrl: FORGE,
    mintHost: () => String(W.mintUrl).replace(/^https?:\/\//, '').replace(/\/.*$/, ''),
    mints: () => Object.keys(bal),
    switches: 0,
    switchTo() { W.switches += 1; return Promise.resolve({}); },
    connect() { W.switches += 1; return Promise.resolve({}); },
    qr: (text) => 'data:image/svg+xml;stub,' + encodeURIComponent(String(text).slice(0, 24)),
    classify: () => 'unknown',
    tagsFor: (h) => (o.tags && o.tags[h]) || {},
    tag() {},
    backedUp: () => true,
    pinIsSet: () => false,
    reason: (e) => String((e && e.message) || e),
    formatAmount: (a, u) => (u === 'usd' ? '$' + (a / 100).toFixed(2) : a + ' ' + u),
    unitName: (u) => String(u).toUpperCase(),
    balances: () => [].concat(...Object.keys(bal).map((m) => [{ unit: 'sat', amount: bal[m].sat, mint: m }].concat(bal[m].usd ? [{ unit: 'usd', amount: bal[m].usd, mint: m }] : []))).filter((b) => b.amount > 0),
    balanceAt: (m) => at(m).sat,
    balanceSats: () => Promise.resolve(at().sat),
    balanceOf: (u, m) => (u === 'usd' ? at(m).usd : at(m).sat),
    rate: () => Promise.resolve(PRICE),
    agreedRate: () => Promise.resolve(PRICE),
    transactions: () => Promise.resolve(txs.slice()),
    // the wallet's own rule (12-reading-and-price.js `moneyRows`): an invoice's own row is not a payment
    moneyRows: (l) => l.filter((e) => !(e.invoice && /^inv-/.test(String(e.hash || '')))).length,
    book: () => [],
    remember() {},
    listen: () => () => {},
    privacy: () => ({ tor: 'up', progress: 100, everUp: true, unprotected: false, offline: false, network: 'wifi', orbot: 'none', vpn: false }),
    mintUnits: (m) => (strip(m || W.mintUrl) === FORGE ? ['sat', 'usd'] : ['sat']),
    twoUnits: (m) => strip(m || W.mintUrl) === FORGE,
    walletChoice: () => ({ hold: 'both', recv: '', send: '' }),
    setWalletChoice() {},
    heldSats: () => 0,
    heldIn: () => 0,
    recoveringIn: () => 0,
    recoveringSats: () => 0,
    topUpFeeSats: () => 0,
    meltingIn: () => 0,
    arriving: () => [],
    lastToken: () => ({}),
    clearLastToken() {},
    pendingMelts: () => [],
    splitPending: () => null,
    cardSession() {},
    cardOwed: () => [],
    auditTrail: () => [],
    // the lookup, as the wallet answers it (part A tests the real one): a map from text to hits
    findPayment(text) {
      W.finds.push(text);
      const r = (o.finds || {})[String(text).trim()];
      return r ? JSON.parse(JSON.stringify(r)) : { kind: 'id', hits: [], taken: null };
    },
    clipboard: () => Promise.resolve(W.clipText),
    paymentWords: (t) => (t && t.hash === 'm-in-1' ? 'brave amber otter' : t && t.hash === 'f-in-2' ? 'brave amber otter' : ''),
  };
  return W;
}

const tick = () => wait(15);
async function settle() { for (let i = 0; i < 8; i++) await tick(); }
const textOf = (w) => (w.document.getElementById('dc-root') || w.document.body).textContent.replace(/\s+/g, ' ');
const rowsOf = (v) => [].concat(...(v.historyGroups || []).map((g) => g.items));
const names = (v) => rowsOf(v).map((t) => t.name);

async function boot(opts) {
  const { w, errors, logs } = mount();
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(300);
  const A = w.__logic;
  if (!A) { console.log('FAIL  the app did not mount\n      ' + errors.join(' | ')); process.exit(1); }
  try { w.sessionStorage.setItem('foxyBallRolled', '1'); } catch (e) {}
  const W = wallet(w, opts);
  w.FoxyWallet = W;
  A.toast = (m) => { A._toasts = (A._toasts || []).concat([m]); };
  A.nextPaidScreen = () => {};
  A.setState({ walletLive: true, fresh: false, balSats: W.bal[FORGE].sat, balUsdCents: W.bal[FORGE].usd, livePrice: PRICE, satUsd: PRICE / 1e8, screen: 'home', stack: [] });
  await settle();
  A.go('history');
  A.loadHistory();
  await settle();
  return { w, A, W, logs, V: () => A.renderVals() };
}

async function partB() {
  const FIND = {
    'inv-forge': { kind: 'invoice', hits: [{ hash: 'f-in-1', mint: FORGE, dir: 'in' }], taken: null },
    'two-hits': { kind: 'token', hits: [{ hash: 'm-in-1', mint: MB, dir: 'in' }, { hash: 'f-in-2', mint: FORGE, dir: 'in' }], taken: null },
    'none-hex': { kind: 'hex', hits: [], taken: null },
    'old-token': { kind: 'token', hits: [], taken: { at: Date.UTC(2026, 9, 3, 14, 45), sats: 16 } },
    'Cheerful Teal Otter': { kind: 'words', hits: [{ hash: 'm-in-2', mint: MB, dir: 'in' }], taken: null },
    'Brave  AMBER otter': { kind: 'words', hits: [{ hash: 'm-in-1', mint: MB, dir: 'in' }, { hash: 'f-in-2', mint: FORGE, dir: 'in' }], taken: null },
  };
  const { w, A, W, logs, V } = await boot({ finds: FIND });

  console.log('\nB1. every mint in one list, newest first, titled HISTORY');
  {
    const v = V();
    /* (each card's title is its note, else its QUICK CODE, else its name: the keeper, 2026-11-27. The stand-in wallet gives two
     * rows a code, `paymentWords` above) */
    eq(names(v), ['Forge rent', 'brave amber otter', 'Forge dollars', 'Minibits tip', 'brave amber otter'], 'every mint’s rows, in one list, newest first');
    ok(v.histTitle === 'HISTORY' && v.histTitlePlain === true && v.histMintPick === false, 'the title is HISTORY, with no chevron to a mint', JSON.stringify([v.histTitle, v.histMintPick]));
    ok(!w.document.querySelector('[aria-label="Change mint"]'), 'no mint chevron is drawn');
    ok(!v.histTabsShown && !w.document.querySelector('[aria-label="DOLLARS"]'), 'no DOLLARS and BITCOIN tabs: the currency is a filter now');
    ok(A.histAudit().balNow === 25066 && A.state.history.every((g) => g.items.every((t) => !t.mint || t.mint === FORGE)),
       'the wallet’s own list and books (home’s ring) are still the connected mint’s');
  }

  console.log('\nB2. each card says its currency');
  {
    const rows = rowsOf(V());
    eq(rows.map((t) => t.initial), ['₿', '₿', '$', '₿', '₿'], 'the round tile says $ for dollars and ₿ for bitcoin');
  }

  console.log('\nB3. the mint’s name on each card, where its running balance was (the keeper, 2026-11-27)');
  {
    const rows = rowsOf(V());
    eq(rows.map((t) => t.mintText), ['Forge', 'Minibits', 'Forge', 'Minibits', 'Forge'], 'money at two mints: each card names its mint, on the right');
    ok(rows.every((t) => !/Forge|Minibits/.test(t.line2 + t.line3)), 'and not with its date or time', rows.map((t) => t.line2 + ' / ' + t.line3).join(' | '));
    ok(/Minibits/.test(textOf(w)), 'drawn');
    ok(V().histFMintsShown === true, 'and the filter offers the mints');
    W.bal[MB].sat = 0;
    A.setState({ balSats: W.bal[FORGE].sat });
    await settle();
    const one = rowsOf(V());
    eq(one.map((t) => t.mintText), ['Forge', 'Minibits', 'Forge', 'Minibits', 'Forge'], 'money at one mint only: each card still names its mint');
    W.bal[MB].sat = 6149;
    A.setState({ balSats: W.bal[FORGE].sat });
    await settle();
  }

  console.log('\nB4. the filter');
  {
    let v = V();
    ok(v.histFabs === true && typeof v.histFilterGo === 'function' && typeof v.histSearchGo === 'function', 'a FILTER and a SEARCH button float over the list');
    const fab = w.document.querySelector('[aria-label="Filter"]');
    const sfab = w.document.querySelector('[aria-label="Search"]');
    ok(!!fab && /right: ?20px/.test(fab.getAttribute('style')) && /bottom: ?24px/.test(fab.getAttribute('style')), 'FILTER at the foot on the right', fab ? fab.getAttribute('style').slice(0, 120) : 'none');
    ok(!!sfab && /left: ?20px/.test(sfab.getAttribute('style')) && /bottom: ?24px/.test(sfab.getAttribute('style')), 'SEARCH at the foot on the left', sfab ? sfab.getAttribute('style').slice(0, 120) : 'none');
    ok(v.histFilterCount === '' && v.histActiveShown === false, 'nothing filtered to begin with, and nothing said');
    v.histFilterGo();
    await settle();
    v = V();
    ok(v.histFilterOpen === true && /MINTS/.test(textOf(w)) && /NETWORK/.test(textOf(w)), 'FILTER opens its panel over the list');
    eq(v.histFMints.map((c) => [c.label, c.on]), [['FORGE', true], ['MINIBITS', true]], 'the mints in the history, every one ticked');
    eq(v.histFKinds.map((c) => c.label), ['RECEIVED', 'SENT'], 'kind: received and sent');
    ok(v.histFCurShown && v.histFCur.map((c) => c.label).join() === 'DOLLARS,BITCOIN', 'currency: dollars and bitcoin, where there are dollars');
    {
      const ins = w.document.querySelectorAll('input[type="date"]');
      ok(ins.length === 2 && ins[0].getAttribute('aria-label') === 'From date' && ins[1].getAttribute('aria-label') === 'To date', 'dates: a FROM and a TO, each the system date picker');
      ok(v.histFFrom === '' && v.histFTo === '' && !v.histFFromSet && !v.histFToSet, 'both empty to begin with: all time');
      ok(/FROM/.test(textOf(w)) && /TO/.test(textOf(w)) && !/7 DAYS|THIS YEAR|ALL TIME/.test(textOf(w)), 'the panel names FROM and TO and no presets');
    }
    eq(v.histFNets.map((c) => c.label), ['CASHU', 'LIGHTNING', 'ON CHAIN'], 'network: Cashu, Lightning and on chain');
    v.histFMints[0].tap();               // Forge off
    await settle();
    eq(names(V()), ['brave amber otter', 'Minibits tip'], 'Forge unticked: Minibits’ rows only');
    V().histFMints[1].tap();             // the last one cannot go
    await settle();
    ok(V().histFMints[1].on === true, 'the last mint ticked stays ticked: an empty list is never a choice');
    V().histFMints[0].tap();             // Forge back
    V().histFCur[1].tap();               // bitcoin off
    await settle();
    eq(names(V()), ['Forge dollars'], 'bitcoin unticked: the dollar rows');
    V().histFCur[1].tap();
    V().histFNets[0].tap();              // Cashu off
    await settle();
    eq(names(V()), ['Forge rent', 'Minibits tip'], 'Cashu unticked: the Lightning rows (an invoice’s payment hash, an invoice)');
    const D = (secAgo) => A.histDayKey((NOW - secAgo) * 1000);
    V().histFFromInput({ target: { value: D(7 * DAY) } });   // from a week ago
    await settle();
    eq(names(V()), ['Forge rent', 'Minibits tip'], 'combined with a FROM a week back');
    V().histFFromInput({ target: { value: D(3 * DAY) } });   // from the day of the tip
    V().histFToInput({ target: { value: D(3 * DAY) } });     // to the same day
    await settle();
    eq(names(V()), ['Minibits tip'], 'the same day in both: that day’s payments');
    ok(w.document.querySelector('input[type="date"]').value === D(3 * DAY), 'and the picker shows the day');
    V().histFFromInput({ target: { value: '' } });
    V().histFToInput({ target: { value: '' } });
    V().histFFromInput({ target: { value: D(0) } });         // from today
    await settle();
    eq(names(V()), ['Forge rent'], 'FROM today, no TO: today’s payments');
    V().histFKinds[0].tap();             // received off
    await settle();
    ok(names(V()).length === 0 && V().historyEmpty && /No transactions match this filter/.test(V().historyEmptySub), 'sent only: nothing, said as the filter’s doing');
    v = V();
    ok(v.histFilterCount === '3' && v.histActiveShown === true, 'three parts on (network, a date, kind): the button says 3, and the list says some are hidden', v.histFilterCount);
    ok(v.histFilterDone && typeof v.histFilterDone === 'function', 'DONE closes the panel');
    v.histFilterDone();
    await settle();
    ok(V().histFilterOpen === false && /hidden by your filters/.test(textOf(w)), 'the panel closed, the list says filters are on');
    ok(V().histAuditShown === false, 'the books are not shown over a list that is not all of it');
    V().histFFromInput({ target: { value: D(7 * DAY) } });
    V().histFToInput({ target: { value: D(0) } });
    await settle();
    V().histFilterClear();
    await settle();
    v = V();
    ok(names(v).length === 5 && v.histFilterCount === '' && v.histActiveShown === false && A.state.histFilter === 'all', 'CLEAR: everything again');
    ok(!A.state.histFrom && !A.state.histTo && !v.histFFromSet, 'CLEAR empties both dates');
    // both dates are one filter, not two
    V().histFFromInput({ target: { value: D(7 * DAY) } });
    V().histFToInput({ target: { value: D(0) } });
    await settle();
    ok(V().histFilterCount === '1' && V().histActiveShown === true && V().histFFromSet && V().histFToSet, 'FROM and TO set count as one filter, and the list says so');
    eq(names(V()), ['Forge rent', 'brave amber otter', 'Forge dollars', 'Minibits tip'], 'a week back to today: all but the older one');
    V().histFFromClear();
    await settle();
    ok(V().histFilterCount === '1' && names(V()).length === 5 && !V().histFFromSet && V().histFToSet, 'one date taken away, the other stays');
    V().histFToClear();
    await settle();
    ok(V().histFilterCount === '' && names(V()).length === 5, 'both taken away: all time');
    // FROM after TO: the two change places, and it is said
    V().histFilterGo();
    V().histFFromInput({ target: { value: D(0) } });
    V().histFToInput({ target: { value: D(7 * DAY) } });
    await settle();
    v = V();
    ok(v.histFFrom === D(7 * DAY) && v.histFTo === D(0) && v.histFDateNoteShown === true && /changed places/.test(textOf(w)), 'FROM after TO: swapped, and the panel says so', v.histFFrom + ' ' + v.histFTo + ' ' + v.histFDateNoteShown + ' ' + /changed places/.test(textOf(w)));
    eq(names(v), ['Forge rent', 'brave amber otter', 'Forge dollars', 'Minibits tip'], 'and the list is the span between');
    V().histFFromInput({ target: { value: D(7 * DAY) } });
    await settle();
    ok(V().histFDateNoteShown === false && !/changed places/.test(textOf(w)), 'the note goes at the next pick');
    // a stored value that is not a day is no filter
    A.setState({ histFrom: 'soon', histTo: '2026-02-30' });
    await settle();
    ok(V().histFilterCount === '' && names(V()).length === 5, 'a value that is not a day is no filter');
    V().histFilterClear();
    await settle();
    A.setState({ histFilter: 'out' });
    await settle();
    ok(V().histFilterCount === '1' && V().histFKinds[0].on === false, 'SENT on the row at the top is the same filter as the panel’s kind');
    A.setState({ histFilter: 'all' });
    await settle();
  }

  console.log('\nB4b. the date range, by the day in the phone own time');
  {
    const at = (iso) => ({ atMs: new Date(iso).getTime() });
    const cases = [
      ['America/Los_Angeles', '2026-10-05T06:59:00Z', '2026-10-04', '2026-10-04', true, 'late evening on the 4th in Los Angeles is the 4th'],
      ['America/Los_Angeles', '2026-10-05T07:01:00Z', '2026-10-04', '2026-10-04', false, 'just past midnight on the 5th there is not the 4th'],
      ['Pacific/Auckland', '2026-10-04T11:30:00Z', '2026-10-05', '2026-10-05', true, 'morning of the 5th at Auckland'],
      ['UTC', '2026-10-04T23:59:59Z', '', '2026-10-04', true, 'TO takes the whole of its day'],
      ['UTC', '2026-10-05T00:00:00Z', '', '2026-10-04', false, 'and not the next'],
      ['UTC', '2026-10-04T00:00:00Z', '2026-10-04', '', true, 'FROM takes the whole of its day'],
      ['UTC', '2026-10-03T23:59:59Z', '2026-10-04', '', false, 'and not the day before'],
      ['UTC', '2026-10-03T12:00:00Z', '', '', true, 'both empty: any day'],
      ['UTC', '2026-10-06T12:00:00Z', '2026-10-09', '2026-10-04', true, 'FROM after TO: read the other way round'],
    ];
    const was = process.env.TZ;
    for (const c of cases) {
      process.env.TZ = c[0];
      ok(A.histInRange(at(c[1]), c[2], c[3]) === c[4], 'range ' + c[0] + ': ' + c[5]);
    }
    process.env.TZ = was;
    ok(['2026-02-30', '2026-13-01', '2026-1-5', 'today', '', null, undefined, '2026-10-04x'].every((v) => A.histDayOf(v) === ''), 'a value that is not a day is no day');
    ok(A.histDayOf('2026-10-04') === '2026-10-04' && A.histDayOf('2028-02-29') === '2028-02-29', 'a real day, a leap day, kept');
  }

  console.log('\nB5. the search');
  {
    V().histSearchGo();
    await settle();
    let v = V();
    ok(v.histSearchOpen === true && v.histFabs === false, 'SEARCH opens the box at the top, and the buttons step aside');
    const box = w.document.querySelector('input[aria-label="Search history"]');
    ok(!!box && box.getAttribute('placeholder') === 'Paste a receipt or type a quick code', 'a box that says a receipt can be pasted into it, or a quick code typed', box ? box.getAttribute('placeholder') : 'none');
    ok(!!w.document.querySelector('[aria-label="Paste"]') && !w.document.querySelector('[data-foxy-paste="1"][aria-label="Paste"]'),
       'and PASTE beside it, which reads the clipboard through the phone as PASTE A CASHU ID does');
    W.clipText = '  inv-forge  ';
    v.histFindPaste();
    await settle();
    ok(W.finds.indexOf('inv-forge') >= 0, 'PASTE: the clipboard’s text goes to the wallet’s lookup', JSON.stringify(W.finds));
    ok(A.state.screen === 'txDetail' && A.state.tx && A.state.tx.hash === 'f-in-1', 'one payment found: its detail opens', A.state.screen);
    A.back();
    await settle();
    v = V();
    ok(A.state.screen === 'history' && names(v).join() === 'Forge rent' && v.histFindCount === '1 MATCH', 'back: the list shows that payment, 1 MATCH', names(v).join());
    v.histFindInput({ target: { value: 'two-hits' } });
    await settle();
    v = V();
    eq(rowsOf(v).map((t) => t.mintText), ['Minibits', 'Forge'], 'two found, at two mints: both listed, newest first');
    ok(v.histFindCount === '2 MATCHES' && A.state.screen === 'history', 'said as 2 MATCHES, and no detail opened');
    v.histFindInput({ target: { value: 'none-hex' } });
    await settle();
    v = V();
    ok(names(v).length === 0 && v.histFindLine === 'No payment in your history matches that.' && v.historyEmpty === false,
       'none found: said plainly, with no NOTHING TO SEE YET! under it', v.histFindLine);
    v.histFindInput({ target: { value: 'old-token' } });
    await settle();
    ok(/^You received this ecash on 10\/03\/?\d* 2:45 PM\.$/.test(V().histFindLine), 'ecash taken before entries kept its pieces: when it was taken', V().histFindLine);
    V().histFindInput({ target: { value: 'Brave  AMBER otter' } });
    await settle();
    v = V();
    ok(names(v).join() === 'brave amber otter,brave amber otter' && rowsOf(v).map((t) => t.mintText).join() === 'Minibits,Forge' && v.histFindCount === '2 MATCHES' && A.state.screen === 'history',
       'three words two payments share: both listed, their amounts and dates tell them apart', names(v).join());
    ok(rowsOf(v).every((t) => /^\+/.test(t.amtText) && !!t.metaTime), 'each with its amount and its date');
    V().histFindInput({ target: { value: 'Cheerful Teal Otter' } });
    await settle();
    v = V();
    ok(names(v).join() === 'Minibits tip' && v.histFindCount === '1 MATCH' && A.state.screen === 'history',
       'a QUICK CODE with one payment: listed, never opened on its own (a code names a payment and proves none)', names(v).join() + ' ' + A.state.screen);
    V().histFindInput({ target: { value: 'coffee' } });
    await settle();
    eq(rowsOf(V()).map((t) => t.name + ' at ' + t.mintText), ['brave amber otter at Minibits'], 'words find a note (here the wallet’s name for it, behind its QUICK CODE)');
    W.txs.push(row('to-addr', MB, 'out', 300, NOW - 4 * DAY, { memo: 'pay to satoshi@getfoxy.io' }));
    A.loadHistory();
    await settle();
    V().histFindInput({ target: { value: 'Satoshi@GetFoxy' } });
    await settle();
    eq(names(V()), ['satoshi@getfoxy.io'], 'and a Lightning address, in any case');
    ok(V().historyGroups.length > 0 && V().histAuditShown === false && V().histAuditTop === false && V().histAuditEnd === false,
       'the books are not shown over a search');
    const pasted = ['inv-forge', 'two-hits', 'none-hex', 'old-token', 'Satoshi@GetFoxy', 'brave amber otter', 'AMBER otter'];
    ok(!logs.some((l) => pasted.some((p) => l.indexOf(p) >= 0)), 'nothing typed or pasted is in the log', logs.filter((l) => pasted.some((p) => l.indexOf(p) >= 0)).join(' | '));
    const kept = [];
    for (let i = 0; i < w.localStorage.length; i++) kept.push(w.localStorage.getItem(w.localStorage.key(i)));
    ok(!kept.some((s) => pasted.some((p) => String(s).indexOf(p) >= 0)), 'nor in the store');
    V().histSearchClose();
    await settle();
    v = V();
    ok(v.histSearchOpen === false && names(v).length === 6 && A.state.histFindText === '', 'the arrow closes the search, forgets the text, and the list is whole');
    W.clipText = '';
    V().histSearchGo();
    await settle();
    V().histFindPaste();
    await settle();
    ok((A._toasts || []).indexOf('Nothing on the clipboard.') >= 0, 'an empty clipboard says so');
    V().histSearchClose();
    A.back();
    await settle();
    A.go('history');
    await settle();
    ok(A.state.histSearch === false && !A.state.histFindText, 'HISTORY opened again opens with no search');
    W.txs.pop();
    A.loadHistory();
    await settle();
  }

  console.log('\nB5b. a QUICK CODE typed into the box, a letter at a time, against the real wallet');
  {
    /* The page and the wallet's own lookup together (part A tests the lookup, B5 the page over a stand-in): each row's code
     * as its card shows it, typed in as a person types it, and the row in the list at every step from the third letter. */
    const P2 = rnd();
    const real = loadReal({ storage: {
      'foxy.cashu.log': JSON.stringify([
        row('r-ln-in', FORGE, 'in', 500, NOW - Math.min(10, STEP), { payHash: rnd() }),
        row('r-ln-out', FORGE, 'out', 300, NOW - Math.min(20, 2 * STEP), { bolt11: invoiceWith(sha(P2)), preimage: P2 }),
        row('r-ecash-in', MB, 'in', 64, NOW - Math.min(50, 3 * STEP), { fp: 'abcdefghijklmn' }),
      ]),
      'foxy.txmeta': JSON.stringify({ 'r-ecash-in': { note: 'Lunch' } }),
    } }).W;
    const rows = await real.transactions(50);
    const b = await boot({ txs: rows.map((x) => Object.assign({}, x)) });
    b.W.findPayment = (t) => real.findPayment(t);
    b.W.paymentWords = (t, m) => real.paymentWords(t, m);
    b.W.tagsFor = (h) => real.tagsFor(h);
    b.A.loadHistory();
    await settle();
    b.V().histSearchGo();
    await settle();
    for (const r of rows) {
      const code = real.paymentWords(r);
      // (a drawn row is known by its title: the note, else the code)
      const title = real.tagsFor(r.hash).note || code;
      const missed = [];
      for (let n = 3; n <= code.length; n++) {
        b.V().histFindInput({ target: { value: code.slice(0, n) } });
        await settle();
        if (names(b.V()).indexOf(title) < 0) missed.push(code.slice(0, n));
      }
      ok(code && missed.length === 0, r.hash + ': its code (' + code + ') finds it at every letter from the third', missed.slice(0, 3).join(' | '));
    }
    b.V().histSearchClose();
  }

  console.log('\nB6. the books, across mints and at one');
  {
    let v = V();
    ok(v.histAuditTitle === 'ADDS UP' && v.histAuditEnd === true, 'every mint adds up: ADDS UP, at the end', v.histAuditTitle + ' | ' + v.histAuditBody);
    ok(/Every balance is accounted for by the payments above\./.test(v.histAuditBody), 'said once for all of them', v.histAuditBody);
    W.bal[MB].sat = 6200;
    A.setState({ histFilter: 'all' });
    await settle();
    v = V();
    ok(v.histAuditTitle === 'DOES NOT ADD UP' && v.histAuditTop === true && /^At Minibits: /.test(v.histAuditBody) && /\$ ?0\.04 more/.test(v.histAuditBody) && !/Forge/.test(v.histAuditBody),
       'one mint off: at the top, naming that mint and only that mint', v.histAuditBody);
    v.histFilterGo();
    await settle();
    V().histFMints[0].tap();     // Forge off: Minibits alone
    V().histFilterDone();
    await settle();
    v = V();
    ok(v.histAuditShown === true && v.histAuditTop === true && /^At Minibits: Your balance is \$ ?4\.65\. The payments below account for/.test(v.histAuditBody),
       'one mint picked: the book that does not add up is still said, by its mint', v.histAuditBody);
    V().histFilterClear();
    W.bal[MB].sat = 6149;
    A.setState({ histFilter: 'all' });
    await settle();
  }

  console.log('\nB7. a card’s own history matches HISTORY (the keeper, 2026-11-22: BACKLOG 458, 459b)');
  {
    /* A card of both currencies: what was put on it in bitcoin, a till it paid, dollars taken off it, a Lightning payment from its own
     * screen; and the wallet's own rows beside them, which are not the card's. Its books (the rows at the top, `fcHistNotes`) stand in. */
    const base = A.state.history[0].items[0];
    const mainRows = [].concat(...A.state.history.map((g) => g.items));
    const day = (d) => Date.UTC(2026, 10, d, 12);
    const cardRow = (o) => Object.assign({}, base, { pending: false, failed: false, note: '', fp: '', payHash: '', bolt11: '', mint: FORGE, unit: undefined, amount: undefined }, o);
    const cardRows = [
      cardRow({ hash: 'c1', dir: 'out', sats: 5000, memo: 'to card', name: 'card', card: 'cardkey', atMs: day(20), net: 'cashu' }),
      cardRow({ hash: 'c2', dir: 'in', sats: 1200, memo: 'card', name: 'card payment', card: 'cardkey', atMs: day(18), net: 'cashu', note: 'Bakery' }),
      cardRow({ hash: 'c3', dir: 'in', sats: 0, unit: 'usd', amount: 250, memo: 'from card', name: 'card', card: 'cardkey', atMs: day(15), net: 'cashu' }),
      cardRow({ hash: 'c4', dir: 'out', sats: 300, memo: '', name: 'shop', fromCard: 'cardkey', payHash: rnd(), atMs: day(10), net: 'ln' }),
    ];
    const notesAre = [{ kind: 'limit', name: 'Limit on one tap', initial: '—', amtText: '$ 20.00', amtColor: 'var(--ink)', amtSub: '', line2: '', line3: '', balText: '',
      line2Weight: '500', line2Color: 'grey', cardEdge: '1.5px', cardSpin: 'none', cardBg: 'var(--surface)', tileBg: 'grey', stroke: 'grey', open: () => {} }];
    const keepNotes = A.fcHistNotes, keepLoad = A.loadHistory;
    A.fcHistNotes = () => notesAre;
    // HISTORY's own filter, on before the card's list is opened: the card's list must neither use it nor clear it
    A.setState({ histFilter: 'in', histOffCur: ['usd'], histOffNet: ['chain'], histFrom: '2020-01-01' });
    A.setState({ screen: 'flashcard', stack: ['home'], fc: { key: 'cardkey', unit: 'sat', v123: true, bal: { usd: 250, sat: 3500 }, units: ['usd', 'sat'] },
      histCardKind: 'out', histCardOffCur: ['sat'], histCardFrom: '2026-01-01' });
    A.loadHistory = () => {};
    A.fcHistory();
    A.loadHistory = keepLoad;
    A.setState({ history: [{ label: 'NOVEMBER', items: cardRows.concat(mainRows) }] });
    await settle();
    let v = V();
    ok(v.histTitle === 'CARD HISTORY' && A.state.histCard === 'cardkey', 'a card’s list opened from its screen: CARD HISTORY', v.histTitle);
    ok(A.state.histCardKind === 'all' && A.state.histCardOffCur.length === 0 && A.state.histCardFrom === '',
       'opening it clears the card’s own filter, left from before', JSON.stringify([A.state.histCardKind, A.state.histCardOffCur, A.state.histCardFrom]));
    ok(A.state.histFilter === 'in' && A.state.histOffCur.join() === 'usd' && A.state.histFrom === '2020-01-01', 'and leaves HISTORY’s filter as it was');
    // (a row's note titles it on a card's own list too: the keeper, 2026-11-27)
    eq(names(v), ['Added', 'Bakery', 'Withdrawn', 'Paid'], 'every row of the card’s, in both currencies, in one list, and none of the wallet’s');
    eq(rowsOf(v).map((t) => t.initial), ['₿', '₿', '$', '₿'], 'each tile says its currency, as HISTORY’s');
    ok(rowsOf(v)[2].amtText === '- $2.50' || /2\.50/.test(rowsOf(v)[2].amtText), 'a dollar row is said in dollars', rowsOf(v)[2].amtText);
    ok(!v.histTabsShown && !/\bALL\b/.test(textOf(w).replace(/ALL PAYMENTS/g, '')) && !w.document.querySelector('[aria-label="DOLLARS"]'),
       'no ALL / RECEIVED / SENT row and no DOLLARS / BITCOIN tabs');
    ok(v.histFabs === true && !!w.document.querySelector('[aria-label="Search"]') && !!w.document.querySelector('[aria-label="Filter"]'),
       'the SEARCH and FILTER buttons, as on HISTORY');
    ok(v.histFilterCount === '' && v.histActiveShown === false && v.histNotes.length === 1, 'nothing filtered to begin with; its books at the top');
    v.histFilterGo();
    await settle();
    v = V();
    ok(v.histFilterOpen && v.histFMintsShown === false && !/MINTS/.test(textOf(w)), 'its FILTER has no MINTS: a card has one mint');
    eq(v.histFKinds.map((c) => c.label), ['RECEIVED', 'SENT'], 'KIND: received and sent');
    ok(v.histFCurShown === true && v.histFCur.map((c) => c.label).join() === 'DOLLARS,BITCOIN', 'CURRENCY: the card holds both');
    ok(v.histFNetsShown === true && v.histFNets.map((c) => c.label).join() === 'CASHU,LIGHTNING' && !/ON CHAIN/.test(textOf(w)),
       'NETWORK: only the networks its rows moved on', v.histFNets.map((c) => c.label).join());
    ok(/DATE/.test(textOf(w)) && /FROM/.test(textOf(w)), 'DATE: from and to');
    v.histFKinds[0].tap();       // RECEIVED off: SENT alone
    await settle();
    v = V();
    ok(A.state.histCardKind === 'out' && A.state.histFilter === 'in', 'KIND is the card’s own, and HISTORY’s is untouched', JSON.stringify([A.state.histCardKind, A.state.histFilter]));
    v.histFilterDone();
    await settle();
    v = V();
    eq(names(v), ['Bakery', 'Withdrawn', 'Paid'], 'SENT: what left the card, as the card saw it');
    ok(v.histFilterCount === '1' && v.histActiveShown === true && v.histNotes.length === 1 && /Limit on one tap/.test(textOf(w)),
       'the filter is said, and the card’s books stay at the top, never hidden by it');
    v.histFilterClear();
    await settle();
    A.histFilterFlip('cur', 'sat', ['usd', 'sat']);
    await settle();
    v = V();
    eq(names(v), ['Withdrawn'], 'CURRENCY dollars alone: the dollar row');
    ok(v.histNotes.length === 1, 'and the books are still there');
    A.histFilterClear();
    A.histFilterFlip('net', 'cashu', ['cashu', 'ln']);
    await settle();
    eq(names(V()), ['Paid'], 'NETWORK Lightning alone: the payment from the card’s screen');
    A.histFilterClear();
    A.histDateSet('from', '2026-11-16');
    await settle();
    eq(names(V()), ['Added', 'Bakery'], 'DATE from the 16th: the two rows since');
    A.histFilterClear();
    A.histKindFlip('out');
    await settle();
    eq(names(V()), ['Added'], 'RECEIVED alone: what came onto the card');
    A.histFilterFlip('cur', 'sat', ['usd', 'sat']);
    await settle();
    v = V();
    eq(names(v), [], 'RECEIVED in dollars: nothing');
    ok(v.historyEmpty === false && v.histNotes.length === 1, 'the books keep the list from reading as empty');
    A.fcHistNotes = () => [];
    await settle();
    v = V();
    ok(v.historyEmpty === true && v.historyEmptySub === 'No transactions match this filter.', 'with no books and no row: the filter is said, not that nothing was done', v.historyEmptySub);
    A.fcHistNotes = () => notesAre;
    A.histFilterClear();
    ok(A.state.histFilter === 'in' && A.state.histOffCur.join() === 'usd', 'CLEAR on the card’s list clears the card’s filter alone');
    // the SEARCH (its rows put back: the stand-in wallet's own list came in again meanwhile)
    V().histSearchGo();
    A.setState({ history: [{ label: 'NOVEMBER', items: cardRows.concat(mainRows) }] });
    await settle();
    A.histFindSet('bakery');
    await settle();
    v = V();
    eq(names(v), ['Bakery'], 'SEARCH: a note on the card’s row is found, and titles it');
    ok(v.histFindCount === '1 MATCH' && v.histNotes.length === 1, 'counted, with the books still at the top');
    A.histFindSet('coffee');
    await settle();
    v = V();
    ok(names(v).length === 0 && v.histFindLine === 'Nothing in this card’s history matches that.', 'a note on the wallet’s own row is not the card’s', v.histFindLine);
    A.histFindSet('inv-forge');      // the wallet's receipt of a payment that is not the card's: listed nowhere, opened nowhere
    await settle();
    ok(A.state.screen === 'history' && names(V()).length === 0, 'a receipt of the wallet’s own payment opens nothing from the card’s list', A.state.screen);
    A.histSearchClose();
    await settle();
    // a card of one currency: no CURRENCY; a card whose rows moved on one network: no NETWORK
    A.setState({ fc: { key: 'cardkey', unit: 'sat' }, history: [{ label: 'NOVEMBER', items: cardRows.slice(0, 2).concat(mainRows) }] });
    await settle();
    v = V();
    ok(v.histFCurShown === false && v.histFNetsShown === false, 'a bitcoin card with Cashu rows only: no CURRENCY and no NETWORK in its filter', JSON.stringify([v.histFCurShown, v.histFNetsShown]));
    A.fcHistNotes = keepNotes;
    A.setState({ histCard: '', stack: ['home'], screen: 'history', histFilter: 'all', histOffCur: [], histOffNet: [], histFrom: '' });
    A.loadHistory();
    await settle();
    ok(!/\bALL\b/.test(textOf(w)) && !/RECEIVED/.test(textOf(w).replace(/Received/g, '')), 'HISTORY: no ALL / RECEIVED / SENT row at the top');
  }

  console.log('\nB8. a payment’s detail names its own mint');
  {
    const t = rowsOf(V()).filter((x) => x.name === 'brave amber otter' && x.mintText === 'Minibits')[0];
    t.open();
    await settle();
    ok(V().txMint === 'Minibits', 'a Minibits payment opened while the wallet is at Forge: Minibits', V().txMint);
    ok(V().txHasQuick === true && V().txQuick === 'brave amber otter' && /QUICK CODE/.test(textOf(w)) && /brave amber otter/.test(textOf(w)),
       'and its QUICK CODE, on the row main put it on', V().txQuick);
    A.back();
    await settle();
    rowsOf(V()).filter((x) => x.name === 'Forge rent')[0].open();
    await settle();
    ok(V().txHasQuick === false, 'a payment with no QUICK CODE has no such line');
    A.back();
    await settle();
  }


  console.log('\nB10. the red team’s findings of 2026-11-20 (M1, M2, M3, P1, P2, P7)');
  {
    // M1: a mint holding money with no row at all, and a currency with money and no row in it: neither is left out of the books
    {
      const b = await boot({ bal: { [FORGE]: { sat: 25066, usd: 1033 }, [MB]: { sat: 6149, usd: 0 }, [MAC]: { sat: 5000, usd: 0 } } });
      const v = b.V();
      ok(v.histAuditTitle === 'DOES NOT ADD UP' && v.histAuditTop === true && /At Macadamia[^:]*: Your balance is/.test(v.histAuditBody) && !/Every balance/.test(v.histAuditBody),
         'M1 5,000 sat at a mint with no row: DOES NOT ADD UP, naming it, never "Every balance"', v.histAuditTitle + ' | ' + v.histAuditBody);
      b.w.close();
    }
    {
      const txs = [
        row('f-in-1', FORGE, 'in', 20000, NOW - STEP, { memo: 'Forge rent', payHash: rnd() }),
        row('m-in-1', MB, 'in', 6000, NOW - 2 * STEP, { memo: 'Minibits coffee', fp: 'aaaaaaaaaaaaaa' }),
        row('m-in-2', MB, 'in', 149, NOW - 3 * DAY, { memo: 'Minibits tip', bolt11: INV_SEEN }),
        row('f-in-2', FORGE, 'in', 5066, NOW - 40 * DAY, { memo: 'Forge lunch', fp: 'cccccccccccccc' }),
      ];
      const b = await boot({ txs });
      const v = b.V();
      ok(v.histAuditTitle === 'DOES NOT ADD UP' && /in dollars: Your balance is \$ ?10\.33/.test(v.histAuditBody),
         'M1 $10.33 at Forge and no dollar row: its dollar book says it', v.histAuditTitle + ' | ' + v.histAuditBody);
      b.w.close();
    }
    // M2: a filter never hides a book that does not add up, and never says "Every balance" of what it left out
    {
      const b = await boot({ bal: { [FORGE]: { sat: 25066, usd: 9999 }, [MB]: { sat: 6149, usd: 0 }, [MAC]: { sat: 0, usd: 0 } } });
      b.A.setState({ histOffCur: ['usd'] });
      await settle();
      let v = b.V();
      ok(v.histAuditTitle === 'DOES NOT ADD UP' && v.histAuditTop === true && /dollars/.test(v.histAuditBody) && !/Every balance/.test(v.histAuditBody),
         'M2 dollars filtered out while Forge’s dollars are off: still DOES NOT ADD UP, at the top', v.histAuditTitle + ' | ' + v.histAuditBody);
      b.A.setState({ histOffCur: [], histOffMints: [FORGE] });
      await settle();
      v = b.V();
      ok(v.histAuditTitle === 'DOES NOT ADD UP' && /At Forge/.test(v.histAuditBody), 'M2 and with Forge itself filtered out', v.histAuditBody);
      b.A.setState({ histOffMints: [] });
      b.W.bal[FORGE].usd = 1033;
      b.A.setState({ histOffCur: ['usd'], balUsdCents: 1033 });
      await settle();
      v = b.V();
      ok(v.histAuditTitle === 'ADDS UP' && /^Every balance shown is accounted for by the payments above\./.test(v.histAuditBody),
         'M2 everything adds up with dollars filtered out: the claim is only of the balances shown', v.histAuditTitle + ' | ' + v.histAuditBody);
      b.A.setState({ histFilter: 'in' });
      await settle();
      ok(!b.V().histAuditShown, 'M2 under RECEIVED, whose rows are no whole book, nothing is claimed');
      b.A.setState({ histFilter: 'all' });
      b.A.setState({ histOffCur: [] });
      await settle();
      ok(b.V().histAuditTitle === 'ADDS UP', 'M2 the filter cleared: ADDS UP again');
      b.w.close();
    }
    // M3: one mint written two ways is one mint
    {
      const txs = [
        row('f-in-1', FORGE, 'in', 20000, NOW - STEP, { memo: 'Forge rent', payHash: rnd() }),
        row('f-usd-1', FORGE, 'in', 0, NOW - 3 * STEP, { unit: 'usd', amount: 1033, memo: 'Forge dollars', fp: 'bbbbbbbbbbbbbb' }),
        row('m-in-1', MB, 'in', 6000, NOW - 2 * STEP, { memo: 'Minibits coffee', fp: 'aaaaaaaaaaaaaa' }),
        row('m-in-2', 'https://MINT.minibits.cash:443/Bitcoin/', 'in', 149, NOW - 3 * DAY, { memo: 'Minibits tip', bolt11: INV_SEEN }),
        row('f-in-2', FORGE, 'in', 5066, NOW - 40 * DAY, { memo: 'Forge lunch', fp: 'cccccccccccccc' }),
      ];
      const b = await boot({ txs });
      const v = b.V();
      const books = b.A.histBooks(b.A.histRowsAll());
      ok(books.filter((x) => x.unit === 'sat' && /minibits/i.test(x.mint)).length === 1 && v.histAuditTitle === 'ADDS UP',
         'M3 a mint written in capitals, with :443 and a slash, is one book that adds up', books.map((x) => x.mint + '/' + x.unit).join(', ') + ' | ' + v.histAuditTitle);
      eq(v.histFMints.map((c) => c.label), ['FORGE', 'MINIBITS'], 'M3 and one button for it (Macadamia, no row and no money, has none)');
      const real = page({ mintToo: false });
      const ins = ['https://MINT.minibits.cash:443/Bitcoin/', 'HTTPS://Forge.FlashApp.me/', 'http://a.test:80', 'https://a.test.:8443/x'];
      eq(ins.map((u) => (b.A.histCanon ? b.A.histCanon(u) : '')), ins.map((u) => real.W.canonicalMint(u)), 'M3 the page’s own rule is the wallet’s canonicalMint');
      real.window.close();
      b.w.close();
    }
    // two mints of one name: told apart by their host
    {
      const A1 = 'https://a.test', B1 = 'https://b.test';
      const b = await boot({ bal: { [FORGE]: { sat: 0, usd: 0 }, [A1]: { sat: 100, usd: 0 }, [B1]: { sat: 7, usd: 0 } },
        txs: [row('a1', A1, 'in', 100, NOW - STEP, { memo: 'from a' }), row('b1', B1, 'in', 5, NOW - 900, { memo: 'from b' })] });
      b.A.mintKnownName = () => 'Twin';
      b.A.forceUpdate();
      await settle();
      const v = b.V();
      eq(v.histFMints.map((c) => c.label), ['TWIN (A.TEST)', 'TWIN (B.TEST)'], 'two mints named Twin: each button says its host');
      ok(/At Twin \(b\.test\): /.test(v.histAuditBody) && rowsOf(v).some((t) => t.mintText === 'Twin (a.test)'),
         'and so do the books and the cards', v.histAuditBody + ' | ' + rowsOf(v).map((t) => t.mintText).join());
      b.w.close();
    }
    // P1: a receipt found by SEARCH opens its payment without asking the mint
    {
      const txs = [
        row('o1', FORGE, 'out', 500, NOW - STEP, { memo: 'paid', payHash: rnd() }),
        row('f-in-1', FORGE, 'in', 25566, NOW - 900, { memo: 'Forge rent', payHash: rnd() }),
      ];
      const b = await boot({ txs, finds: { 'abc-receipt': { kind: 'hex', hits: [{ hash: 'o1', mint: FORGE, dir: 'out' }], taken: null } },
                            bal: { [FORGE]: { sat: 25066, usd: 0 } } });
      let asked = 0;
      b.W.auditTrail = (h) => (h === 'o1' ? [{ hash: 'o1', lockedTo: '02ab', inputs: [{ secret: 's', amount: 512 }] }] : []);
      b.W.lockedReceipt = () => { asked += 1; return Promise.resolve(null); };
      b.A.offlineNow = () => false;
      b.V().histSearchGo();
      await settle();
      b.A.histFindSet('abc-receipt');
      await settle();
      ok(b.A.state.screen === 'txDetail' && b.A.state.tx.hash === 'o1' && asked === 0, 'P1 a receipt pasted opens its payment and asks no mint', b.A.state.screen + ' asked ' + asked);
      b.A.back();
      await settle();
      rowsOf(b.V())[0].open();
      await settle();
      ok(asked === 1, 'P1 a tap on its card afterwards checks it with the mint, as a tap always has');
      // P2: HISTORY left by the stack forgets the search
      b.A.back();
      await settle();
      ok(b.A.state.screen === 'history' && b.A.state.histFindText === 'abc-receipt', '(back on HISTORY the search is still there)');
      b.A.back();
      await settle();
      ok(b.A.state.screen !== 'history' && b.A.state.histSearch === false && b.A.state.histFindText === '' && b.A.state.histFind === null,
         'P2 HISTORY left: what was pasted is forgotten', JSON.stringify([b.A.state.screen, b.A.state.histFindText]));
      b.w.close();
    }
    // P7: a mint filtered out that HISTORY no longer knows of is no part of the filter
    {
      const b = await boot({});
      b.A.setState({ histOffMints: ['https://gone.test'] });
      await settle();
      let v = b.V();
      ok(v.histFilterCount === '' && v.histActiveShown === false && v.histFilterAria === 'Filter', 'P7 a mint gone from the list: no count, no strip', v.histFilterCount);
      b.A.setState({ histOffMints: [MAC] });   // no row and no money at Macadamia
      await settle();
      v = b.V();
      ok(v.histFilterCount === '', 'P7 nor a mint with no row and no money');
      b.A.setState({ histOffMints: [MB] });
      await settle();
      v = b.V();
      ok(v.histFilterCount === '1' && v.histFilterAria === 'Filter, 1 on' && v.histFMints.some((c) => c.label === 'MINIBITS' && c.on === false),
         'a mint the list knows: counted, said to a screen reader, and its button there to turn it back on', v.histFilterAria);
      b.w.close();
    }
  }

  console.log('\nB9. one mint only');
  {
    const one = await boot({ bal: { [FORGE]: { sat: 25066, usd: 0 } }, txs: [
      row('o-1', FORGE, 'in', 20000, NOW - STEP, { memo: 'One rent' }),
      row('o-2', FORGE, 'in', 5066, NOW - 3 * DAY, { memo: 'One lunch' }),
    ] });
    one.W.twoUnits = () => false;
    one.W.mintUnits = () => ['sat'];
    one.A.setState({ balUsdCents: 0 });
    await settle();
    const v = one.V();
    ok(rowsOf(v).every((t) => t.mintText === 'Forge' && !/Forge/.test(t.metaTime)), 'each card names its mint on the right, as at several (the keeper, 2026-11-27)', rowsOf(v).map((t) => t.mintText).join(' | '));
    v.histFilterGo();
    await settle();
    const p = one.V();
    ok(p.histFMintsShown === false && !/MINTS/.test(textOf(one.w)), 'one mint in the history: the filter has no mints part');
    ok(p.histFCurShown === false, 'and no currency part where everything is bitcoin');
    p.histFilterDone();
    await settle();
    ok(one.V().histAuditTitle === 'ADDS UP' && /^Every sat of your/.test(one.V().histAuditBody), 'its books read as they always did', one.V().histAuditBody);
    /* (the review of 2026-11-27: with one balance the bitcoin pill kept HISTORY's filter; it opens with none, as with two) */
    one.A.setState({ histFilter: 'in', histFrom: '2020-01-01', histOffNet: ['chain'], screen: 'home', stack: [] });
    await settle();
    const pills = one.V().homePillRows || [];
    ok(pills.length === 1 && typeof pills[0].tap === 'function', '(set-up) one balance: one pill', String(pills.length));
    pills[0].tap();
    await settle();
    ok(one.A.state.screen === 'history' && one.V().histFilterCount === '' && one.A.state.histFilter === 'all' && !one.A.state.histFrom,
       'one balance: its pill opens HISTORY with no filter', JSON.stringify([one.A.state.screen, one.V().histFilterCount, one.A.state.histFilter]));
  }

  // (26-render-history-and-contacts.js `txProof`, run through each row's detail)
  console.log('\nB11. PROOF OF PAYMENT on every payment’s detail, and nothing in it that spends (the keeper, 2026-11-27)');
  {
    const PRE = rnd(), PH = sha(PRE), PH_IN = rnd(), TXID = rnd();
    const INV = invoiceWith(PH);
    const SECRET = 'piece-secret-' + rnd(), SECRET2 = 'piece-secret-' + rnd(), SIG = '02' + rnd(), SIG2 = '03' + rnd();
    const TOKEN = 'cashuBo2FteBZodHRwczovL21pbnQubWluaWJpdHMuY2FzaGF1Y3NhdA' + rnd();
    const yOf = (x) => '02' + sha(Buffer.from(x).toString('hex'));
    const rowsHere = [
      // (an invoice that expired, the newest row of all, first as the wallet lists it: HISTORY keeps it, home's recent list
      //  does not show it; board d22, B)
      row('inv-pf-gone', FORGE, 'in', 0, NOW - 50, { invoice: 'expired', asked: 1200, settled: false, state: 'failed' }),
      row('pf-ln-out', FORGE, 'out', 6000, NOW - 100, { bolt11: INV, preimage: PRE, feeSats: 2 }),
      row('pf-ln-in', FORGE, 'in', 2000, NOW - 200, { payHash: PH_IN }),
      row('pf-ec-in', MB, 'in', 512, NOW - 300, { fp: 'zxcvbnmlkjhgfd' }),
      row('pf-ec-out', MB, 'out', 400, NOW - 400, { settled: false, state: 'pending', memo: 'ecash' }),
      row('pf-card-in', FORGE, 'in', 1500, NOW - 500, { memo: 'card', card: 'card-key-1', fp: 'poiuytrewqlkjh' }),
      row('onchain-pf1', FORGE, 'out', 20000, NOW - STEP, { network: 'ON-CHAIN' }),
      row('pf-old-in', FORGE, 'in', 16, NOW - 700, {}),
      // (the review of 2026-11-27: a proof never proves a payment that did not happen)
      row('pf-ln-failed', FORGE, 'out', 300, NOW - 800, { bolt11: invoiceWith(sha(rnd())), state: 'failed', settled: false }),
      row('pf-ec-back', MB, 'out', 250, NOW - 900, { memo: 'ecash', fp: 'qazwsxedcrfvtg' }),
      row('reclaim-1700000000', MB, 'in', 250, NOW - 950, { memo: 'reclaimed', fp: 'qazwsxedcrfvtg' }),
      row('pf-ec-refused', MB, 'out', 260, NOW - 990, { memo: 'ecash', fp: 'plmoknijbuhvyg', takenBack: true }),
      /* (Build 33) a payment the mint refused or gave back (`noteDidNotGo`) and pieces somebody else spent (`noteSpentElsewhere`):
       * neither is a payment this phone made, so neither has a proof (`txProof`), and each says what it is */
      row('dng-pfq1', FORGE, 'out', 310, NOW - 995, { bolt11: invoiceWith(sha(rnd())), state: 'failed', failed: true, settled: false, didNotGo: true,
        quote: 'pfq1', why: 'The mint refused the payment. Your money stayed in Foxy.', whyCode: 'refused' }),
      row('spent-1700000001-1', MB, 'out', 128, NOW - 998, { spentElsewhere: true, ys: [yOf(SECRET + 's')] }),
      // (an invoice's own row, NOT PAID YET: money never received is no payment to prove; review of b33/receive-keys, L3)
      row('inv-pf-wait', FORGE, 'in', 0, NOW - 995, { payHash: rnd(), invoice: 'waiting', asked: 3000, settled: false, state: 'pending', quote: 'pfwait' }),
    ];
    const metaHere = {
      'pf-ec-out': { to: 'ecash', fp: 'mnbvcxzasdfghj', token: TOKEN },
      'onchain-pf1': { txid: TXID + ':1', address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh', to: 'bc1qxy2kgdyg…x0wlh' },
      'pf-ec-back': { to: 'ecash', fp: 'qazwsxedcrfvtg', takenBack: true },
    };
    // the record of what each consumed and produced, with its pieces' secrets and signatures in full, as the wallet keeps them
    const audits = {
      'pf-ec-in': [{ hash: 'pf-ec-in', mint: MB, inputs: [{ amount: 512, id: '00ad', secret: SECRET, C: SIG }], outputs: [{ amount: 512, id: '00ad', secret: SECRET2, C: SIG2 }], ys: [yOf(SECRET)] }],
      'pf-ec-out': [{ hash: 'pf-ec-out', mint: MB, inputs: [{ amount: 400, id: '00ad', secret: SECRET2, C: SIG2 }], outputs: [], ys: [yOf(SECRET2)] }],
      'pf-card-in': [{ hash: 'pf-card-in', mint: FORGE, inputs: [{ amount: 1024, id: '00ff', secret: SECRET + 'c', C: SIG }], outputs: [], ys: [yOf(SECRET + 'c')] }],
    };
    const real = loadReal({ storage: { 'foxy.cashu.log': JSON.stringify(rowsHere), 'foxy.txmeta': JSON.stringify(metaHere),
      'foxy.cashu.audit': JSON.stringify([].concat(...Object.values(audits))) } }).W;
    const b = await boot({ txs: rowsHere.map((x) => Object.assign({}, x)), tags: metaHere });
    b.W.paymentWords = (t, m) => real.paymentWords(t, m);
    b.W.invoiceHash = (i) => real.invoiceHash(i);
    b.W.auditTrail = (h) => (h ? (audits[h] || []) : []);
    const shared = [];
    b.W.share = (t) => { shared.push(t); return true; };
    b.A.receiptCheck = () => {};
    b.A.loadHistory();
    await settle();
    const proofOf = async (hash) => {
      const t = [].concat(...b.A.histRowsAll().map((g) => g.items)).find((x) => x.hash === hash);
      b.A.openTx(t);
      await settle();
      const v = b.V();
      const out = { shown: v.txProofShown, text: v.txProofText, drawn: textOf(b.w), v: v };
      b.A.back();
      await settle();
      return out;
    };
    const all = {};
    for (const r of rowsHere) all[r.hash] = await proofOf(r.hash);
    const json = (h) => { try { return JSON.parse(all[h].text); } catch (e) { return null; } };

    const lo = json('pf-ln-out');
    ok(!!lo && lo.network === 'ln' && lo.dir === 'out' && lo.invoice === INV && lo.paymentHash === PH && lo.preimage === PRE && sha(lo.preimage) === lo.paymentHash,
       'a Lightning payment: the invoice paid, its payment hash and the preimage that hashes to it', all['pf-ln-out'].text);
    ok(lo && lo.mint === FORGE && lo.amount === 6000 && lo.unit === 'sat' && /^\d{4}-\d\d-\d\dT/.test(lo.at), 'with its mint, amount, unit and time', all['pf-ln-out'].text);
    const li = json('pf-ln-in');
    ok(!!li && li.paymentHash === PH_IN && !('preimage' in li) && !('invoice' in li), 'a Lightning receive: its payment hash, which the payer’s preimage hashes to', all['pf-ln-in'].text);
    const ei = json('pf-ec-in');
    ok(!!ei && ei.network === 'cashu' && ei.fingerprint === 'zxcvbnmlkjhgfd' && JSON.stringify(ei.ys) === JSON.stringify([yOf(SECRET)]),
       'an ecash receive: the pieces’ fingerprint and the Y of each piece taken', all['pf-ec-in'].text);
    const eo = json('pf-ec-out');
    ok(!!eo && eo.fingerprint === 'mnbvcxzasdfghj' && JSON.stringify(eo.ys) === JSON.stringify([yOf(SECRET2)]), 'an ecash payment not yet claimed: the same, and never its token', all['pf-ec-out'].text);
    const ci = json('pf-card-in');
    ok(!!ci && ci.network === 'cashu' && ci.fingerprint === 'poiuytrewqlkjh' && ci.ys.length === 1 && !/card-key/.test(all['pf-card-in'].text), 'a card’s payment: its pieces, as ecash, and not the card', all['pf-card-in'].text);
    const oc = json('onchain-pf1');
    ok(!!oc && oc.network === 'chain' && oc.txid === TXID && oc.address === 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh', 'on chain: the transaction id and the address', all['onchain-pf1'].text);
    ok(all['pf-old-in'].shown === false && all['pf-old-in'].text === '', 'a payment that kept nothing that proves it: no section');
    const recent = (b.A.state.txs || []).map((t) => t.hash);
    ok(recent.indexOf('inv-pf-gone') < 0 && recent.indexOf('pf-ln-out') >= 0
      && [].concat(...b.A.histRowsAll().map((g) => g.items)).some((x) => x.hash === 'inv-pf-gone'),
      'an expired invoice\u2019s row is in HISTORY and not in home\u2019s recent list', JSON.stringify(recent));
    ['pf-ln-failed', 'pf-ec-back', 'reclaim-1700000000', 'pf-ec-refused', 'inv-pf-wait', 'inv-pf-gone'].forEach((h) => ok(all[h].shown === false && all[h].text === '' && !/SHARE PROOF/.test(all[h].drawn),
      h + ': failed, taken back, the taking back itself, or an invoice not paid yet: no PROOF OF PAYMENT and no SHARE PROOF', all[h].text));
    ok(all['dng-pfq1'].shown === false && /DID NOT GO/.test(all['dng-pfq1'].drawn) && !/SHARE PROOF/.test(all['dng-pfq1'].drawn),
       'a payment that did not go: DID NOT GO on its detail, and no proof', all['dng-pfq1'].drawn.slice(0, 300));
    ok(all['spent-1700000001-1'].shown === false && /SPENT ELSEWHERE/.test(all['spent-1700000001-1'].drawn) && !/SHARE PROOF/.test(all['spent-1700000001-1'].drawn),
       'pieces spent elsewhere: SPENT ELSEWHERE on its detail, and no proof (txProof)', all['spent-1700000001-1'].drawn.slice(0, 300));
    {
      const items = [].concat(...b.A.histRowsAll().map((g) => g.items));
      const d = items.find((x) => x.hash === 'dng-pfq1'), sp = items.find((x) => x.hash === 'spent-1700000001-1');
      ok(!!d && d.didNotGo && d.failed && !!sp && sp.spentElsewhere && !sp.failed, 'the list’s rows carry what they are (didNotGo, spentElsewhere)');
    }
    ok(lo && lo.status === 'paid' && ei && ei.status === 'paid', 'a settled payment’s proof says "status": "paid"', all['pf-ln-out'].text);
    ok(eo && eo.status === 'pending' && all['pf-ec-out'].v.txProofPending === true && /PROOF OF PAYMENT\s*PENDING/.test(all['pf-ec-out'].drawn),
       'a pending one says "status": "pending", and PENDING beside the heading', all['pf-ec-out'].text);
    /* PAYMENT ID (the review of 2026-11-27): a receive's id is the mint's quote id, which at a mint without signed quotes
     * is money to whoever reads it while the quote is paid and not yet minted. Not shown on a receive; a payment's (a
     * melt quote's id, a token's own name, `onchain-` and a melt quote's id) mints nothing and is shown. */
    ok(['pf-ln-in', 'pf-ec-in', 'pf-card-in'].every((h) => all[h].v.txHasPaymentId === false && all[h].drawn.indexOf('PAYMENT ID') < 0 && all[h].drawn.indexOf(h) < 0),
       'a receive’s detail shows no PAYMENT ID, and nowhere its quote id', ['pf-ln-in', 'pf-ec-in', 'pf-card-in'].map((h) => all[h].v.txHasPaymentId).join());
    ok(all['pf-ln-out'].v.txHasPaymentId === true && all['pf-ln-out'].v.txPaymentId === 'pf-ln-out' && /PAYMENT ID/.test(all['pf-ln-out'].drawn), 'a payment’s still does');
    ok(all['pf-ln-out'].v.txProofPending === false && !/PROOF OF PAYMENT\s*PENDING/.test(all['pf-ln-out'].drawn), 'and a settled one has no PENDING by it');
    // the HARD RULE: nothing that spends
    const texts = Object.values(all).map((x) => x.text).join('\n');
    const never = [SECRET, SECRET2, SECRET + 'c', SIG, SIG2, TOKEN, 'cashuB', 'cashuA', '"secret"', '"C"', 'witness', 'pf-ln-out', 'pf-ln-in', 'pf-ec-in', 'pf-ec-out', 'pf-card-in', 'onchain-pf1', 'card-key-1'];
    eq(never.filter((x) => texts.indexOf(x) >= 0), [], 'no proof holds a secret, a signature, a token, a card or the payment’s id (a mint’s quote id)');
    ok(Object.values(all).every((p) => !p.text || Object.keys(JSON.parse(p.text)).every((k) => ['mint', 'network', 'dir', 'amount', 'unit', 'at', 'status', 'invoice', 'paymentHash', 'preimage', 'fingerprint', 'ys', 'txid', 'address'].indexOf(k) >= 0)),
       'and holds only the fields it names');
    // drawn, and shared
    ok(/PROOF OF PAYMENT/.test(all['pf-ln-in'].drawn) && /SHARE PROOF/.test(all['pf-ln-in'].drawn) && all['pf-ln-in'].drawn.indexOf(PH_IN) >= 0, 'drawn on the detail: PROOF OF PAYMENT, the record, and SHARE PROOF');
    {
      const t = [].concat(...b.A.histRowsAll().map((g) => g.items)).find((x) => x.hash === 'pf-ec-in');
      b.A.openTx(t);
      await settle();
      b.V().txShareProof();
      ok(shared.length === 1 && shared[0] === b.V().txProofText, 'SHARE PROOF hands the record to the phone’s share sheet');
      b.W.share = () => false;
      const copied = [];
      b.A.copyText = (x) => { copied.push(x); return true; };
      b.A._toasts = [];
      b.V().txShareProof();
      ok(copied[0] === b.V().txProofText && b.A._toasts.indexOf('Proof of payment copied') >= 0, 'and where there is no share sheet, copies it and says so');
      b.A.back();
      await settle();
    }
    // the other side: the proof pasted into its own HISTORY's search finds its row of the same payment
    const other = loadReal({ storage: {
      'foxy.cashu.log': JSON.stringify([
        row('their-ln-in', FORGE, 'in', 6000, NOW - 90, { payHash: PH }),
        row('their-ec-out', MB, 'out', 512, NOW - 290, { fp: 'zxcvbnmlkjhgfd' }),
        row('their-ec-in', MB, 'in', 400, NOW - 390, {}),
        row('their-other', FORGE, 'in', 1, NOW - 900, { payHash: rnd() }),
      ]),
      'foxy.cashu.audit': JSON.stringify([{ hash: 'their-ec-in', mint: MB, slim: true, ys: [yOf(SECRET2)] }]),
    } }).W;
    const found = (t) => other.findPayment(t);
    ok(found(all['pf-ln-out'].text).kind === 'proof' && found(all['pf-ln-out'].text).hits.map((h) => h.hash).join() === 'their-ln-in',
       'the payer’s Lightning proof, pasted at the receiver: its receive', JSON.stringify(found(all['pf-ln-out'].text)));
    eq(found(all['pf-ec-in'].text).hits.map((h) => h.hash), ['their-ec-out'], 'the receiver’s ecash proof, pasted at the payer: its payment, by the fingerprint');
    eq(found(all['pf-ec-out'].text).hits.map((h) => h.hash), ['their-ec-in'], 'and by the pieces’ Ys where the entry kept no fingerprint');
    eq(found(all['onchain-pf1'].text).hits, [], 'a proof of nothing here finds nothing');
    eq(found('{"note":"hello"}').kind, 'id', 'JSON that is no proof is read as anything else is');
  }
}


// ==== C. thousands of entries ================================================================================================
/* The wallet keeps 500 entries (`saveMoney(K.log, list.slice(0, 500))`); a store written by another build, a restore or a card's
 * lists can hold more. The lookup and the list are timed at 500 and at 5,000 entries of every kind, at three mints: each
 * figure is printed, and held to a bound some ten times what a laptop takes, so a slow phone and a busy machine pass and a
 * change that makes either one walk the list many times over does not. */
const PERF = [];
const timed = (fn, n) => {
  const k = n || 5;
  fn();                                                     // once to warm
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < k; i++) fn();
  return Number(process.hrtime.bigint() - t0) / 1e6 / k;
};
function bigLog(n) {
  const log = [], meta = {};
  const now = Math.floor(Date.now() / 1000);
  const mints = [MINT, MINT2, 'https://third.test'];
  for (let i = 0; i < n; i++) {
    const m = mints[i % 3], at = now - i * 600;
    const k = i % 5;
    const h = crypto.createHash('sha256').update('big' + i).digest('hex');
    if (k === 0) log.push({ hash: 'q-' + i, dir: 'in', sats: 100 + i, payHash: h, mint: m, settled: true, state: 'success', at });
    else if (k === 1) log.push({ hash: 'q-' + i, dir: 'out', sats: 200 + i, bolt11: invoiceWith(h), mint: m, settled: true, state: 'success', at });
    else if (k === 2) log.push({ hash: 'token-' + i, dir: 'in', sats: 50 + i, fp: h.slice(0, 14).replace(/[0-9]/g, (d) => 'abcdefghij'[d]), mint: m, settled: true, state: 'success', at });
    else if (k === 3) { log.push({ hash: 'onchain-' + i, dir: 'out', sats: 30000, network: 'ON-CHAIN', mint: m, settled: true, state: 'success', at }); meta['onchain-' + i] = { txid: h, to: 'bc1q…' }; }
    else { log.push({ hash: 'x-' + i, dir: i % 2 ? 'in' : 'out', sats: 7, memo: 'note ' + i, mint: m, settled: true, state: 'success', at }); meta['x-' + i] = { note: 'Lunch ' + i }; }
  }
  return { log, meta };
}

async function partC() {
  console.log('\nC1. the lookup over a big history, on the real wallet');
  for (const n of [500, 5000]) {
    const { log, meta } = bigLog(n);
    const ctx = page({ mintToo: false, storage: { 'foxy.cashu.log': JSON.stringify(log), 'foxy.txmeta': JSON.stringify(meta) } });
    const W = ctx.W;
    const code = W.paymentWords(log[n - 5]);          // the oldest Lightning receive's code: the whole list is read for it
    const inv = log[n - 4].bolt11;
    const hex = meta['onchain-' + (n - 2)].txid;
    const tok = ctx.window.CashuTS.getEncodedToken({ mint: MINT, unit: 'sat', proofs: [{ amount: 1, secret: rnd(), C: '02' + rnd(), id: '009a1f293253e41e' }] });
    ok(W.findPayment(code).hits.some((h) => h.hash === log[n - 5].hash), n + ' entries: the oldest payment found by its QUICK CODE');
    ok(W.findPayment(inv).hits[0].hash === log[n - 4].hash && W.findPayment(hex).hits[0].hash === 'onchain-' + (n - 2), n + ' entries: and by its invoice, and by its transaction id');
    const tw = timed(() => W.findPayment(code)), ti = timed(() => W.findPayment(inv)), th = timed(() => W.findPayment(hex));
    const tt = timed(() => W.findPayment(tok)), tn = timed(() => W.findPayment('lunch 42'));
    PERF.push(n + ' entries, the lookup (ms): QUICK CODE ' + tw.toFixed(1) + ', invoice ' + ti.toFixed(1) + ', hash ' + th.toFixed(1)
      + ', token ' + tt.toFixed(1) + ', a note’s words ' + tn.toFixed(1));
    const bound = n <= 500 ? 300 : 3000;
    ok(Math.max(tw, ti, th, tt, tn) < bound, n + ' entries: every lookup under ' + bound + ' ms', PERF[PERF.length - 1]);
    ctx.window.close();
  }

  console.log('\nC2. the list over a big history: loading, filtering and searching it');
  for (const n of [500, 5000]) {
    const mints = [FORGE, MB, MAC];
    const txs = [];
    for (let i = 0; i < n; i++) {
      const m = mints[i % 3];
      txs.push(row('p-' + i, m, i % 2 ? 'in' : 'out', 100 + (i % 900), NOW - i * 900,
        Object.assign({ memo: (i % 7 ? 'Coffee ' : 'Rent ') + i }, i % 4 === 0 ? { unit: 'usd', amount: 100 + i, sats: 0 } : {}, i % 3 === 0 ? { payHash: rnd() } : { fp: 'abcdefghijklmn' })));
    }
    const { w, A, V } = await boot({ txs, bal: { [FORGE]: { sat: 25066, usd: 1033 }, [MB]: { sat: 6149, usd: 0 }, [MAC]: { sat: 10, usd: 0 } } });
    const t0 = process.hrtime.bigint();
    await A.loadHistory();
    const tl = Number(process.hrtime.bigint() - t0) / 1e6;
    ok(rowsOf(V()).length === n, n + ' entries: every one listed', String(rowsOf(V()).length));
    const tAll = timed(() => V(), 3);
    // off HISTORY no card is made: every screen's values are worked out on every render (`renderVals`)
    A.setState({ screen: 'home' });
    const tHome = timed(() => V(), 3);
    ok(rowsOf(V()).length === 0, n + ' entries: on home, no HISTORY card is made (' + tHome.toFixed(1) + ' ms to draw home’s values)');
    A.setState({ screen: 'history' });
    A.setState({ histOffMints: [MB], histOffCur: ['usd'], histFilter: 'in', histFrom: '2020-01-01', histTo: '2099-12-31' });
    const tF = timed(() => V(), 3);
    const fl = rowsOf(V());
    ok(fl.length > 0 && fl.length < n, n + ' entries: a filter of every part leaves some', String(fl.length));
    A.setState({ histOffMints: [], histOffCur: [], histFilter: 'all', histFrom: '', histTo: '' });
    A.histSearchOpen();
    const tS = timed(() => { A.histFindSet('rent 7'); V(); }, 3);
    ok(rowsOf(V()).length > 0 && rowsOf(V()).every((t) => /rent 7/i.test(t.name)), n + ' entries: a note found by its words');
    A.histSearchClose();
    PERF.push(n + ' entries, the list (ms): loaded ' + tl.toFixed(0) + ', drawn ' + tAll.toFixed(1) + ', drawn filtered ' + tF.toFixed(1) + ', a search typed and drawn ' + tS.toFixed(1));
    const bound = n <= 500 ? 500 : 5000;
    ok(Math.max(tAll, tF, tS) < bound, n + ' entries: drawing the list, filtered or searched, under ' + bound + ' ms', PERF[PERF.length - 1]);
    w.close();
  }

  console.log('\nC3. part of a QUICK CODE typed over 500 entries from older builds, each keeping only its token (the review of 2026-11-27)');
  {
    /* Such an entry's code is made from its token's pieces (`fpOfText`): read once and remembered. The memory let go at 300
     * while the list keeps 500, so every keystroke read every token again (190 to 890 ms each on a Mac). */
    const n = 500;
    const log = [], meta = {};
    const mk = (CT, i) => CT.getEncodedToken({ mint: MINT, unit: 'sat', proofs: [{ amount: 1, secret: 'old-' + i + '-' + rnd(), C: '02' + rnd(), id: '009a1f293253e41e' }] });
    const ctx0 = page({ mintToo: false });
    for (let i = 0; i < n; i++) {
      log.push({ hash: 'old-' + i, dir: 'out', sats: 10 + i, mint: MINT, settled: true, state: 'success', at: NOW - i * 600, memo: 'ecash' });
      meta['old-' + i] = { to: 'ecash', token: mk(ctx0.window.CashuTS, i) };
    }
    ctx0.window.close();
    const ctx = page({ mintToo: false, storage: { 'foxy.cashu.log': JSON.stringify(log), 'foxy.txmeta': JSON.stringify(meta) } });
    const W = ctx.W;
    const code = W.paymentWords(log[n - 1], meta['old-' + (n - 1)]);
    ok(/^[a-z]+ [a-z]+ [a-z]+$/.test(code), '(set-up) the oldest entry has a code, from its token', code);
    W.findPayment(code.slice(0, 3));                  // the box opened and the first letters typed: each token read once
    const each = [];
    for (let k = 4; k <= code.length; k++) each.push(timed(() => W.findPayment(code.slice(0, k)), 1));
    const worst = Math.max(...each);
    PERF.push(n + ' entries keeping only a token, part of a code typed (ms a keystroke): worst ' + worst.toFixed(1) + ', mean ' + (each.reduce((a, b) => a + b, 0) / each.length).toFixed(1));
    ok(W.findPayment(code).hits.some((h) => h.hash === 'old-' + (n - 1)), n + ' entries keeping only a token: the oldest found by its code');
    ok(worst < 60, n + ' entries keeping only a token: every keystroke under 60 ms', PERF[PERF.length - 1]);
    ctx.window.close();
  }
  PERF.forEach((l) => console.log('      ' + l));
}

/* Build 33 (review of b33/receive-keys round 2, N1): 499 payments and 40 invoice rows are every payment there is, so the
 * books read complete; 500 payments are not. */
async function partD() {
  console.log('\nD1. the books read complete with 499 payments beside 40 invoice rows');
  const invs = Array.from({ length: 40 }, (_, i) => row('inv-' + String(i).padStart(32, '0'), FORGE, 'in', 0, NOW - i, { invoice: 'waiting', settled: false, state: 'pending' }));
  for (const n of [499, 500]) {
    const pays = Array.from({ length: n }, (_, i) => row('p-' + i, FORGE, 'in', 1, NOW - 100 - i));
    const { w, A } = await boot({ txs: invs.concat(pays) });
    ok(A.state.historyComplete === (n < 500), n + ' payments and 40 invoice rows: complete is ' + (n < 500), String(A.state.historyComplete));
    w.close();
  }
}

(async () => {
  await partA();
  await partB();
  await partC();
  await partD();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });

'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* history-mint.js: HISTORY's books, mint by mint, in the one list of every mint.
 *
 * The keeper's words of 2026-11-12: HISTORY shows every mint's activity in one list, titled HISTORY, with a FILTER whose
 * mints part shows one mint's or several (tests/history-find.js tests the list, the filter and the search). The books stay
 * each mint's own, as the keeper's words of 2026-11-06 set them: "if audit adds up put it at the end of the history screen.
 * If it doesn't then it's above."
 *
 *   1  HISTORY: every mint's rows, titled HISTORY, no chevron, no tabs; the wallet's own list and books the connected mint's
 *   2  the filter's mints: the mints in the list, and picking among them moves nothing in the wallet
 *   3  one mint picked: its rows only, its own books, its running balances; the log follows the connected mint's
 *   4  the books: at the end when they add up, at the top when they do not, per mint and per currency
 *   4b change not collected and change to hand over: at the top, red, with their button, at the connected mint and another
 *   5  a mint with no history is not one of the filter's mints
 *   6  Forge by currency: each currency's books in their place
 *   7  HISTORY opened again keeps its filter; a card's own HISTORY is untouched
 *   8  the wallet's figures set aside, at a mint named and, with none named, at the mint the real wallet is on
 *
 * The real page, rendered in jsdom by build/foxy-render.js as tests/render-snapshots.js renders it, against a stand-in
 * wallet with three mints. */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
const eq = (got, want, name) => ok(JSON.stringify(got) === JSON.stringify(want), name,
  'got ' + JSON.stringify(got) + ', wanted ' + JSON.stringify(want));

// ---- the page, as render-snapshots.js builds it -------------------------------------------------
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
const page = markup
  .replace(/<script src="64b433ba-[^"]*"><\/script>/, '')
  .replace(shell.marker, () => open + app + '</script>');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function mount() {
  const errors = [];
  const logs = [];
  const vc = new VirtualConsole();
  vc.on('log', (...a) => logs.push(a.map(String).join(' ')));
  vc.on('error', (...a) => errors.push(a.map(String).join(' ').slice(0, 300)));
  vc.on('jsdomError', (e) => errors.push('jsdom: ' + String(e && e.message).slice(0, 300)));
  const dom = new JSDOM(page, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://foxy.test/index.html', virtualConsole: vc });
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


// ---- the stand-in wallet: three mints; Forge (on) with both balances, Minibits with sats, macadamia with nothing ----------
const FORGE = 'https://forge.flashapp.me';
const MB = 'https://mint.minibits.cash/Bitcoin';
const MAC = 'https://mint.macadamia.cash';
const PRICE = 75000;
const DAY = 86400;
const NOW = Math.floor(Date.now() / 1000);
const row = (hash, mint, dir, sats, extra) => Object.assign({ hash, mint, dir, sats, settled: true, state: 'paid', at: NOW - 3600, memo: '' }, extra || {});
function wallet(w) {
  const bal = { [FORGE]: { sat: 25066, usd: 1033 }, [MB]: { sat: 6149, usd: 0 }, [MAC]: { sat: 0, usd: 0 } };
  for (const u of Object.keys(bal)) w.localStorage.setItem('foxy.cashu.proofs.' + u, JSON.stringify(bal[u].sat ? [{ amount: bal[u].sat }] : []));
  const txs = [
    row('f-in-1', FORGE, 'in', 20000, { memo: 'Forge rent' }),
    row('f-in-2', FORGE, 'in', 5066, { memo: 'Forge lunch', at: NOW - 2 * DAY }),
    row('f-usd-1', FORGE, 'in', 0, { unit: 'usd', amount: 1033, memo: 'Forge dollars' }),
    row('m-in-1', MB, 'in', 6000, { memo: 'Minibits coffee' }),
    row('m-in-2', MB, 'in', 149, { memo: 'Minibits tip', at: NOW - 2 * DAY }),
  ];
  const strip = (u) => String(u || '').replace(/\/+$/, '');
  const at = (m) => bal[strip(m) || W.mintUrl] || { sat: 0, usd: 0 };
  const W = {
    bal, txs,
    connected: true,
    mintUrl: FORGE,
    mintHost: () => String(W.mintUrl).replace(/^https?:\/\//, '').replace(/\/.*$/, ''),
    mints: () => [FORGE, MB, MAC],
    switches: 0,
    switchTo() { W.switches += 1; return Promise.resolve({}); },
    connect() { W.switches += 1; return Promise.resolve({}); },
    qr: (text) => 'data:image/svg+xml;stub,' + encodeURIComponent(String(text).slice(0, 24)),
    classify: () => 'unknown',
    tagsFor: () => ({}),
    tag() {},
    backedUp: () => true,
    pinIsSet: () => false,
    reason: (e) => String((e && e.message) || e),
    formatAmount: (a, u) => (u === 'usd' ? '$' + (a / 100).toFixed(2) : a + ' ' + u),
    unitName: (u) => String(u).toUpperCase(),
    balances: () => [].concat(...Object.keys(bal).map((m) => [{ unit: 'sat', amount: bal[m].sat, mint: m }].concat(bal[m].usd ? [{ unit: 'usd', amount: bal[m].usd, mint: m }] : []))),
    balanceAt: (m) => at(m).sat,
    balanceSats: () => Promise.resolve(at().sat),
    balanceOf: (u, m) => (u === 'usd' ? at(m).usd : at(m).sat),
    rate: () => Promise.resolve(PRICE),
    agreedRate: () => Promise.resolve(PRICE),
    transactions: () => Promise.resolve(txs.slice()),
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
  };
  return W;
}

const tick = () => wait(15);
async function settle() { for (let i = 0; i < 8; i++) await tick(); }
const textOf = (w) => (w.document.getElementById('dc-root') || w.document.body).textContent.replace(/\s+/g, ' ');
const names = (v) => [].concat(...(v.historyGroups || []).map((g) => g.items.map((t) => t.name)));

(async () => {
  const { w, errors, logs } = mount();
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(400);
  const A = w.__logic;
  if (!A) { console.log('FAIL  the app did not mount\n      ' + errors.join(' | ')); process.exit(1); }
  try { w.sessionStorage.setItem('foxyBallRolled', '1'); } catch (e) {}
  const W = wallet(w);
  w.FoxyWallet = W;
  A.toast = () => {};
  A.nextPaidScreen = () => {};
  const V = () => A.renderVals();
  A.setState({ walletLive: true, fresh: false, balSats: 25066, balUsdCents: 1033, livePrice: PRICE, satUsd: PRICE / 1e8, screen: 'home', stack: [] });
  await settle();
  const click = (label) => {
    const el = w.document.querySelector('[aria-label="' + label + '"]');
    if (el) el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    return !!el;
  };
  // where in the drawn page a text first is, -1 for nowhere
  const pos = (s) => textOf(w).indexOf(s);

  const only = async (...mints) => { A.setState({ histOffMints: [FORGE, MB, MAC].filter((m) => mints.indexOf(m) < 0) }); await settle(); };

  // ---- 1. HISTORY: every mint's rows, titled HISTORY ------------------------------------------------------------------
  {
    A.go('history');
    A.loadHistory();
    await settle();
    const v = V();
    ok(v.histTitle === 'HISTORY' && v.histMintPick === false && v.histTitlePlain === true, 'titled HISTORY, with no chevron', v.histTitle);
    ok(!w.document.querySelector('[aria-label="Change mint"]'), 'no mint chevron is drawn');
    eq(names(v).sort(), ['Forge dollars', 'Forge lunch', 'Forge rent', 'Minibits coffee', 'Minibits tip'], 'every mint’s rows, in one list');
    ok(!v.histTabsShown && !w.document.querySelector('[aria-label="DOLLARS"]'), 'no tabs: the currency is a part of the filter');
    eq(names({ historyGroups: A.state.history }).sort(), ['Forge dollars', 'Forge lunch', 'Forge rent'], 'the wallet’s own list still holds Forge’s rows only');
  }

  // ---- 2. the filter's mints: picking among them moves nothing ------------------------------------------------------
  {
    V().histFilterGo();
    await settle();
    let v = V();
    eq(v.histFMints.map((c) => c.label), ['FORGE', 'MINIBITS'], 'the mints in the list, named as the mint list names them');
    v.histFMints[0].tap();
    v = V();
    v.histFilterDone();
    await settle();
    eq(names(V()).sort(), ['Minibits coffee', 'Minibits tip'], 'Forge unticked: Minibits’ rows');
    ok(W.mintUrl === FORGE && W.switches === 0 && A.state.balSats === 25066, 'the wallet is still at Forge: nothing was switched', JSON.stringify([W.mintUrl, W.switches]));
  }

  // ---- 3. Minibits alone: its rows, its books ------------------------------------------------------------------------
  {
    await only(MB);
    const v = V();
    eq(names(v).sort(), ['Minibits coffee', 'Minibits tip'], 'its rows, and no other mint’s');
    ok(A.histAudit().balNow === 25066 && A.histAudit().off === 0, 'the wallet’s books (none named) are still Forge’s', JSON.stringify([A.histAudit().balNow, A.histAudit().off]));
    ok(!logs.some((l) => /\[foxy\] audit: balance 6149\b/.test(l)) && logs.some((l) => /\[foxy\] audit: balance 25066\b/.test(l)),
       'the audit line in the log is written for Forge, never for a mint only shown', logs.filter((l) => /\[foxy\] audit:/.test(l)).join(' | '));
    ok(v.histAuditShown && v.histAuditTitle === 'ADDS UP' && /\$ ?4\.61/.test(v.histAuditBody),
       'its own books: every sat of its 6,149 ($4.61) accounted for', v.histAuditTitle + ' | ' + v.histAuditBody);
    ok(v.histAuditEnd === true && v.histAuditTop === false && /payments above\./.test(v.histAuditBody), 'adding up, the books are at the end, and name the payments above them', v.histAuditBody);
    ok(pos('ADDS UP') > pos('Minibits tip') && pos('Minibits tip') > 0, 'drawn after the last row', String([pos('ADDS UP'), pos('Minibits tip')]));
    const rows = [].concat(...v.historyGroups.map((g) => g.items));
    // (no running balance on a row now: its mint's name in that place, the keeper, 2026-11-27)
    ok(rows.every((r) => r.mintText === 'Minibits' && !r.balText), 'each row names that mint, where its running balance was', rows.map((r) => r.mintText).join(' | '));
  }

  // ---- 4. Minibits off by 51: the books at the top, red, with the figure ------------------------------------------
  {
    W.bal[MB].sat = 6200;
    A.setState({ histFilter: 'all' });
    await settle();
    const v = V();
    ok(v.histAuditTitle === 'DOES NOT ADD UP' && /\$ ?4\.65/.test(v.histAuditBody) && /\$ ?0\.04 more/.test(v.histAuditBody),
       'not adding up, with its balance and what it is off by (51 sats, $0.04)', v.histAuditBody);
    ok(v.histAuditTop === true && v.histAuditEnd === false && v.histAuditInk === 'var(--bad)' && /payments below account/.test(v.histAuditBody), 'at the top, in the warning look, naming the payments below', v.histAuditBody);
    ok(pos('DOES NOT ADD UP') >= 0 && pos('DOES NOT ADD UP') < pos('Minibits coffee'), 'drawn above the first row', String([pos('DOES NOT ADD UP'), pos('Minibits coffee')]));
    // 51 sats held back for a swap at Minibits (and none at Forge): out of its balance, named, and the books add up again
    W.bal[MB].sat = 6098;
    const asked = [];
    W.heldSats = (m) => { asked.push(m); return String(m || '').replace(/\/+$/, '') === MB ? 51 : 0; };
    A.setState({ histFilter: 'all' });
    await settle();
    const h = V();
    ok(h.histAuditTitle === 'ADDS UP' && h.histAuditEnd && /held back/.test(h.histAuditBody) && asked.indexOf(MB) >= 0,
       'held back at that mint: named, and it adds up', h.histAuditTitle + ' | ' + h.histAuditBody);
    // and with every mint shown, Minibits off is said by its name, Forge's fine books in one line
    W.heldSats = () => 0;
    W.bal[MB].sat = 6200;
    await only(FORGE, MB);
    const all = V();
    ok(all.histAuditTitle === 'DOES NOT ADD UP' && /^At Minibits: Your balance is/.test(all.histAuditBody) && !/Forge/.test(all.histAuditBody),
       'every mint shown: the one that does not add up, by its name', all.histAuditBody);
    W.bal[MB].sat = 6149;
    await only(MB);
  }

  // ---- 4b. change to collect or to hand over: the books at the top, red, with their button; at another mint and at the connected one ----
  {
    const first = (v) => Math.min(...names(v).map((n) => pos(n)).filter((n) => n >= 0));
    const changeCase = async (where, mint, bal, setBal) => {
      // a payment out of 100 sats whose 20 sats of change never came: CHANGE NOT COLLECTED, SCAN CHANGE
      W.txs.push(row('c-out', mint, 'out', 100, { memo: where + ' shop', changeState: 'owed', changeSats: 20 }));
      setBal(bal - 120);
      A.loadHistory();
      await settle();
      let v = V();
      ok(v.histAuditTitle === 'CHANGE NOT COLLECTED' && v.histAuditTop === true && v.histAuditEnd === false && v.histAuditAction === true
         && v.histAuditCta === 'SCAN CHANGE' && v.histAuditInk === 'var(--bad)',
         where + ': change not collected, at the top in red with SCAN CHANGE', JSON.stringify([v.histAuditTitle, v.histAuditTop, v.histAuditEnd, v.histAuditAction, v.histAuditCta]));
      ok(pos('CHANGE NOT COLLECTED') >= 0 && pos('SCAN CHANGE') > pos('CHANGE NOT COLLECTED') && pos('SCAN CHANGE') < first(v),
         where + ': drawn with its button above the first row', String([pos('CHANGE NOT COLLECTED'), pos('SCAN CHANGE'), first(v)]));
      W.txs.pop();
      // a payment in of 500 sats whose 30 sats of change for the payer is still here as a code: CHANGE TO HAND OVER, SHOW QR CODE
      W.txs.push(row('c-in', mint, 'in', 500, { memo: where + ' sale', changeState: 'not handed', changeSats: 30 }));
      const tags = W.tagsFor;
      W.tagsFor = (h) => (h === 'c-in' ? { token: 'cashuBstub' } : {});
      setBal(bal + 500);
      A.loadHistory();
      await settle();
      v = V();
      ok(v.histAuditTitle === 'CHANGE TO HAND OVER' && v.histAuditTop === true && v.histAuditEnd === false && v.histAuditAction === true
         && v.histAuditCta === 'SHOW QR CODE' && v.histAuditInk === 'var(--bad)',
         where + ': change to hand over, at the top in red with SHOW QR CODE', JSON.stringify([v.histAuditTitle, v.histAuditTop, v.histAuditEnd, v.histAuditAction, v.histAuditCta]));
      ok(pos('CHANGE TO HAND OVER') >= 0 && pos('SHOW QR CODE') > pos('CHANGE TO HAND OVER') && pos('SHOW QR CODE') < first(v),
         where + ': drawn with its button above the first row', String([pos('CHANGE TO HAND OVER'), pos('SHOW QR CODE'), first(v)]));
      W.txs.pop();
      W.tagsFor = tags;
      setBal(bal);
      A.loadHistory();
      await settle();
    };
    await changeCase('Minibits', MB, 6149, (n) => { W.bal[MB].sat = n; });
    ok(W.mintUrl === FORGE && W.switches === 0, 'and the wallet never left Forge');
    // Forge, the mint the wallet is on, its bitcoin
    await only(FORGE);
    A.setState({ histOffCur: ['usd'] });
    await settle();
    await changeCase('Forge', FORGE, 25066, (n) => { W.bal[FORGE].sat = n; A.setState({ balSats: n }); });
    ok(V().histAuditTitle === 'ADDS UP' && V().histAuditEnd, 'with the change gone, Forge’s books are at the end again', V().histAuditTitle);
    A.setState({ histOffCur: [] });
  }

  // ---- 5. macadamia: no history there, so it is not one of the filter's mints --------------------------------------
  {
    eq(V().histFMints.map((c) => c.label), ['FORGE', 'MINIBITS'], 'a mint with no rows is not offered');
  }

  // ---- 6. Forge by currency: each currency's books in its place -----------------------------------------------------
  {
    await only(FORGE);
    A.setState({ histOffCur: ['usd'] });
    await settle();
    let v = V();
    eq(names(v).sort(), ['Forge lunch', 'Forge rent'], 'BITCOIN: its sat rows');
    ok(v.histAuditTitle === 'ADDS UP' && v.histAuditEnd && !v.histAuditTop, 'BITCOIN adds up: at the end', v.histAuditTitle);
    W.bal[FORGE].usd = 933;
    A.setState({ balUsdCents: 933, histOffCur: ['sat'] });
    await settle();
    v = V();
    eq(names(v), ['Forge dollars'], 'DOLLARS: its dollar row');
    ok(v.histAuditTitle === 'DOES NOT ADD UP' && v.histAuditTop && !v.histAuditEnd && /\$ ?1\.00 less/.test(v.histAuditBody), 'DOLLARS does not add up: at the top, with $1.00', v.histAuditBody);
    A.setState({ histOffCur: ['usd'] });
    await settle();
    /* BITCOIN shown, its own book adding up; but the dollar book that does not is said whatever the filter leaves out (red team
     * 2026-11-20 M2): at the top, by its currency */
    ok(V().histAuditTop && /in dollars: .*\$ ?1\.00 less/.test(V().histAuditBody), 'and with BITCOIN shown, the dollars that do not add up are still said, at the top', V().histAuditBody);
    A.setState({ histOffCur: [] });
    await settle();
    v = V();
    ok(v.histAuditTitle === 'DOES NOT ADD UP' && /^At Forge, in dollars: /.test(v.histAuditBody), 'both currencies of one mint: the one off, by its mint and currency', v.histAuditBody);
    W.bal[FORGE].usd = 1033;
    A.setState({ balUsdCents: 1033 });
  }

  // ---- 7. HISTORY opened again keeps its filter; a card's own HISTORY is untouched ----------------------------------
  {
    A.setState({ screen: 'home', stack: [] });
    A.go('history');
    await settle();
    let v = V();
    ok(v.histTitle === 'HISTORY' && v.histFilterCount === '1' && v.histActiveShown, 'opened again: HISTORY, its filter as it was left, and said', v.histFilterCount);
    v.histFilterClear();
    await settle();
    ok(names(V()).length === 5, 'cleared: every mint’s rows');
    A.setState({ screen: 'history', stack: ['home', 'flashcard'], histCard: 'K1', fc: { key: 'K1', unit: 'sat' }, histFilter: 'all' });
    await settle();
    v = V();
    ok(v.histTitle === 'CARD HISTORY' && v.histMintPick === false && !w.document.querySelector('[aria-label="Change mint"]') && v.histFabs === true && v.histFMintsShown === false,
       'a card’s own HISTORY: CARD HISTORY, no chevron; HISTORY’s FILTER and SEARCH, with no MINTS (BACKLOG 458)', JSON.stringify([v.histTitle, v.histMintPick, v.histFabs, v.histFMintsShown]));
    ok(!v.histAuditShown, 'and no books there, as before');
    A.setState({ screen: 'home', stack: [], histCard: '', fc: null });
  }

  // ---- 8. the wallet's figures set aside, read at a mint named: held, fees, melting, recovering (the real wallet, on X) ----------
  {
    const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks } = require('./harness');
    const X = 'https://a.test', Y = 'https://b.test';
    const phone = nativePhone({ words: PHONE_WORDS });
    let mint = null;
    const reply = (pw, id, t, e) => setTimeout(() => pw.FoxyWallet._scanResult(id, t, e), 0);
    const c = loadReal({
      bridge: (pw, m) => {
        if (m.action === 'mintRequest') return reply(pw, m.id, mint.handle(m));
        const got = phone.answer(pw, m);
        if (!got) return reply(pw, m.id, null, 'not in this test');
        return Promise.resolve(got).then((r) => reply(pw, m.id, r[0], r[1]));
      },
      before: (pw) => { phone.attach(pw); mint = fakeMint(pw); },
      // the held pieces stay held: no sweep asks the mint about them while this is read
      sweepPause: [86400000, 86400000],
      storage: {
        'foxy.cashu.held': JSON.stringify({ h1: { mint: X, proofs: [{ amount: 8, secret: 's1' }] }, h2: { mint: Y, proofs: [{ amount: 16, secret: 's2' }] },
          h3: { mint: Y, unit: 'usd', proofs: [{ amount: 32, secret: 's3' }] } }),
        'foxy.cashu.topupfees': JSON.stringify({ [X]: 3, [Y]: 5 }),
        'foxy.cashu.melting': JSON.stringify([{ mint: Y, quote: 'q1', proofs: [{ amount: 4, secret: 's4' }] },
          { mint: Y, unit: 'usd', quote: 'q2', proofs: [{ amount: 64, secret: 's5' }] }]),
        // a swap at Y the mint took after Foxy was put away: its input on its way back, in each unit
        'foxy.cashu.swaps': JSON.stringify([{ id: 'r1', kind: 'swap', mint: Y, at: 1, freeInputs: true, inputs: [{ amount: 2, secret: 's6' }] },
          { id: 'r2', kind: 'swap', mint: Y, unit: 'usd', at: 1, freeInputs: true, inputs: [{ amount: 128, secret: 's7' }] }]),
      },
    });
    noBooks(c, 'figures set aside written into storage by hand');
    c.W._nodeProbeDelay = [86400000, 86400000];
    const R = c.W;
    await R.connect(X, { remember: true });
    ok(String(R.mintUrl).replace(/\/+$/, '') === X, 'the real wallet is on X', R.mintUrl);
    eq([R.heldSats(X), R.heldSats(Y), R.heldIn('sat', Y), R.heldIn('usd', Y)], [8, 16, 16, 32], 'held back, at the mint named, in each unit');
    eq([R.topUpFeeSats(X), R.topUpFeeSats(Y)], [3, 5], 'the top-ups’ fees, at the mint named');
    eq([R.meltingIn('sat', Y), R.meltingIn('usd', Y), R.meltingIn('sat', X)], [4, 64, 0], 'a melt with the mint, at the mint named');
    const back = [R.recoveringSats(Y), R.recoveringIn('usd', Y), R.recoveringSats(X)];
    ok(back[0] > 0 && back[1] > 0 && back[2] === 0, 'recovering, at the mint named, in each unit; none at X', JSON.stringify(back));
    // none named: the connected mint's, X's, which are not zero
    eq([R.heldSats(), R.heldSats(X)], [8, 8], 'held back, none named: X’s');
    eq([R.topUpFeeSats(), R.topUpFeeSats(X)], [3, 3], 'the top-ups’ fees, none named: X’s');
    eq([R.meltingIn('sat'), R.recoveringSats(), R.recoveringIn('usd')], [0, 0, 0], 'melting and recovering, none named: X’s, where there are none (Y’s are not counted)');
  }

  const real = errors.filter((e) => !/Not implemented|navigation/i.test(e));
  ok(real.length === 0, 'no errors in the page', real.slice(0, 3).join(' | '));
  console.log('\n' + (failed ? passed + ' passed, ' + failed + ' failed' : 'all ' + passed + ' history mint checks pass'));
  process.exit(failed ? 1 : 0);
})();

'use strict';
// the page object with no store under it, as render-snapshots.js has it
require('./page-store').setMode(0);
/* home-connecting.js — home's price area while an opening connects, and MONEY FOUND (Build 34, the keeper's design of
 * 2026-12-11; build/app/26zd-home-connecting.js, the wallet's `moneyFound` and `foundHold`).
 *
 *     node tests/home-connecting.js
 *
 *   1  the rule (`hcStep`), walked: not connected → SECURING YOUR CONNECTION…, connected with nothing → home; connected with
 *      money → MONEY FOUND → it lands → (its RECEIVED) → home; money that never lands → home after HC_FOUND_MAX_MS, never
 *      the wheel again that opening; connected within HC_FLASH_MS → never the triangle; offline by choice or no route coming
 *      → home; the route lost after it was up ends the opening
 *   2  the page: what home draws in each (the real template and app in jsdom), the balance and RECEIVE and SEND still there;
 *      sats, dollars, both, an amount not known, HIDE BALANCE; a price folded away is left as it is
 *   3  the whole walk on the page, timers and all: connecting → found → the RECEIVED screen → DONE → the price; and the wheel
 *      that gives up; and no flash when connected at once
 *   4  right to left (Arabic): the keeper's words in the language, the amount kept left to right
 *   5  the wallet: an invoice the sweep finds PAID is said as found until its claim finishes, either way; a till's and a
 *      swap's leg are not; `moneyFound` adds what is arriving
 *
 * What runs: the page's hcStep, hcArm, hcWaiting, hcCidSaid, hcCidLanded, hcLater, renderHomeConnecting (from renderHome: hcConnecting,
 * hcFound, hcTitle, hcMaybe, hcTopPad, hcCircuitRef, hcSats, hcDollars) and the HC_*_MS times; the wallet's moneyFound,
 * foundHold, foundLetGo and foundNow (07-request-delivery.js) from the sweep (15-receiving.js); the connecting screen's
 * circuitLoop (Web/foxy-tor-gate.js). Where the block sits on the screen is FoxyTests/HomeConnectingPlacementTests.swift's.
 *
 * Run `python3 tools/join-sources.py && python3 tools/pack-index.py` first: this reads build/foxy-app.js and Web/. */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 120000).unref();

const shell = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'page.json'), 'utf8'));
const assets = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'manifest.json'), 'utf8'));
const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');
const RENDERER = fs.readFileSync(path.join(ROOT, 'build', 'foxy-render.js'), 'utf8');
const I18N = fs.readFileSync(path.join(ROOT, 'Web', 'foxy-i18n.js'), 'utf8');
const I18N_AR = fs.readFileSync(path.join(ROOT, 'Web', 'foxy-i18n-ar.js'), 'utf8');
const GATE = fs.readFileSync(path.join(ROOT, 'Web', 'foxy-tor-gate.js'), 'utf8');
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
  const vc = new VirtualConsole();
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
  run(I18N);
  run(I18N_AR);
  run(GATE);
  run(REACT);
  run(REACT_DOM);
  const dc = w.document.querySelector('script[type="text/x-dc"]');
  run('window.__foxyComponentFactory = function (DCLogic, StreamableLogic, React) {\n' + dc.textContent
    + '\n;return (typeof Component!=="undefined"&&Component)||undefined;\n};');
  run('(function(){var f=window.__foxyComponentFactory;window.__foxyComponentFactory=function(a,b,R){'
    + 'var C=f(a,b,R);return class extends C{constructor(p){super(p);window.__logic=this;}};};})();');
  run(RENDERER);
  return { dom, w, errors };
}

// the stand-in wallet: a route that is coming, open or neither, and money found as the test says
function standIn(net) {
  return {
    connected: true,
    mintUrl: 'https://mint.minibits.cash/Bitcoin',
    mintHost: () => 'mint.minibits.cash/Bitcoin',
    mints: () => ['https://mint.minibits.cash/Bitcoin'],
    balanceSats: () => Promise.resolve(250000),
    balanceOf: () => 250000,
    backedUp: () => true,
    pinIsSet: () => false,
    tagsFor: () => ({}),
    reason: (e) => String((e && e.message) || e),
    routeComing: () => net.coming,
    routeOpen: () => net.open,
    privacy: () => ({ tor: net.open ? 'up' : 'connecting', progress: net.open ? 100 : 40, everUp: true, unprotected: false,
      offline: !net.open, network: 'wifi', orbot: 'none', vpn: false, orbotKey: false }),
    lastToken: () => null,
    moneyFound: () => Object.assign({ sat: 0, usd: 0, unknown: 0, landed: net.landed || 0, landedSat: net.landedSat || 0, landedUsd: net.landedUsd || 0 }, net.found || {}),
  };
}

/* The real wallet over a stand-in phone and mint (as tests/attack-2026-11-01-round7.js): an invoice made, paid at the mint,
 * and the sweep a return runs. What `moneyFound` said is read every time the wallet tells the page (`_onArriving`). */
async function walletFound() {
  const { loadReal, fakeMint, nativePhone, PHONE_WORDS } = require('./harness');
  const HOME = 'https://home.test';
  const phone = () => {
    const reply = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
    const ph = nativePhone({ words: PHONE_WORDS });
    const mints = {};
    const ctx = loadReal({
      bridge: (w, m) => {
        if (m.action === 'mintRequest') {
          const mint = mints[new URL(m.url).origin];
          if (!mint) return reply(w, m.id, null, 'no such mint in this test');
          return reply(w, m.id, mint.handle(m));
        }
        const got = ph.answer(w, m);
        if (!got) return reply(w, m.id, null, 'not in this test');
        return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
      },
      before: (w) => { ph.attach(w); mints[HOME] = fakeMint(w, { fill: 7, quotesUnpaid: true }); },
    });
    ctx.W._nodeProbeDelay = [86400000, 86400000];
    return { ctx, W: ctx.W, mints };
  };
  const said = (W) => { const seen = []; W._onArriving = () => seen.push(JSON.stringify(W.moneyFound())); return seen; };
  {
    const p = phone();
    await p.W.connect(HOME, null, null, { remember: true });
    await wait(300);
    const inv = await p.W.invoice(1000, '');
    p.mints[HOME].payQuote(inv.hash);
    const seen = said(p.W);
    const landed0 = p.W.moneyFound().landed;
    try { await p.W.sweepQuotes(); } catch (e) {}
    await wait(50);
    ok(p.W.moneyFound().landed === landed0 + 1, '5g  and counted as landed, once (home holds MONEY FOUND for its RECEIVED only then)',
      landed0 + ' then ' + p.W.moneyFound().landed);
    ok(seen.some((t) => JSON.parse(t).sat === 1000), '5a  an invoice the sweep finds PAID: said as found, 1,000 sats, while it is claimed', seen.join(' '));
    const after = p.W.moneyFound();
    ok(after.sat === 0 && after.usd === 0 && after.unknown === 0 && p.W.balanceAt(HOME) === 1000,
      '5b  claimed: nothing found any more, and the 1,000 sats are in the balance', JSON.stringify(after) + ' ' + p.W.balanceAt(HOME));
  }
  {
    // two paid: the first is still found while the walk asks about the second, so MONEY FOUND does not drop to the price
    // between them, nor before the walk's RECEIVED is told to the page
    const p = phone();
    await p.W.connect(HOME, null, null, { remember: true });
    await wait(300);
    const one = await p.W.invoice(1000, '');
    const two = await p.W.invoice(500, '');
    p.mints[HOME].payQuote(one.hash);
    p.mints[HOME].payQuote(two.hash);
    const seen = said(p.W);
    /* (Build 34) each claim is told the moment it lands (`walkLanded`), and its MONEY FOUND let go just after: at each telling
     * what it brought is still found, so home never drops it before its RECEIVED */
    const tells = [];
    p.W._onSwept = (l) => { tells.push({ n: l.reduce((t, x) => t + Number(x.amount || 0), 0), found: p.W.moneyFound().sat }); };
    try { await p.W.sweepQuotes(); } catch (e) {}
    await wait(50);
    ok(seen.some((t) => JSON.parse(t).sat === 1500) && !seen.slice(0, -1).some((t) => JSON.parse(t).sat === 0),
      '5e  two invoices paid: found together (1,500), and never nothing between them', seen.join(' '));
    ok(tells.length === 2 && tells.every((t) => t.found >= t.n) && tells.reduce((t, x) => t + x.n, 0) === 1500
      && p.W.moneyFound().sat === 0 && p.W.balanceAt(HOME) === 1500,
      '5f  each told as it lands, while it is still found, and let go just after; both in the balance', JSON.stringify(tells) + ' ' + p.W.balanceAt(HOME));
  }
  {
    const p = phone();
    await p.W.connect(HOME, null, null, { remember: true });
    await wait(300);
    const inv = await p.W.invoice(700, '');
    p.mints[HOME].payQuote(inv.hash);
    const seen = said(p.W);
    const landedBefore = p.W.moneyFound().landed;
    const claimWas = p.W.claim;
    p.W.claim = () => Promise.reject(new Error('the mint is not answering'));
    try { await p.W.sweepQuotes(); } catch (e) {}
    p.W.claim = claimWas;
    await wait(50);
    ok(p.W.moneyFound().landed === landedBefore, '5h  a claim that fails is not counted as landed (home goes to the price at once)',
      landedBefore + ' then ' + p.W.moneyFound().landed);
    const after = p.W.moneyFound();
    ok(seen.some((t) => JSON.parse(t).sat === 700) && after.sat === 0 && after.unknown === 0,
      '5c  a claim that fails: found while it was tried, and let go after (home goes back to its price)', seen.join(' ') + ' then ' + JSON.stringify(after));
  }
  {
    const p = phone();
    await p.W.connect(HOME, null, null, { remember: true });
    await wait(300);
    const inv = await p.W.invoice(500, '');
    // a leg of a swap between balances: its own screen says it
    const recs = JSON.parse(p.ctx.storage.getItem('foxy.cashu.quotes') || '[]').map((r) => (r.quote === inv.hash ? Object.assign({}, r, { swap: 'uswap-1' }) : r));
    p.ctx.storage.setItem('foxy.cashu.quotes', JSON.stringify(recs));
    p.mints[HOME].payQuote(inv.hash);
    const seen = said(p.W);
    try { await p.W.sweepQuotes(); } catch (e) {}
    await wait(50);
    ok(!seen.some((t) => JSON.parse(t).sat === 500), '5d  a swap\u2019s leg is not MONEY FOUND', seen.join(' '));
  }
}

(async () => {
  const { w, errors } = mount();
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(300);
  const a = w.__logic;
  if (!a) { console.log('FAIL  the app did not mount\n      ' + errors.join(' | ')); process.exit(1); }

  // ---- 1  the rule ----------------------------------------------------------------------------------------------------------
  {
    const T0 = 1e12;
    const step = (m, i) => a.hcStep(m, Object.assign({ now: T0, coming: false, open: false, waiting: false, paidSeen: false }, i));
    let r = step({ armedAt: T0 }, { now: T0 + 100, coming: true });
    ok(r.phase === 'home' && r.nextAt === T0 + a.HC_FLASH_MS, '1a  not connected, inside the first 300 ms: nothing yet, and a look again at 300 ms', JSON.stringify(r));
    r = step({ armedAt: T0 }, { now: T0 + 400, coming: true });
    ok(r.phase === 'connecting', '1b  not connected past 300 ms, a connection on its way: SECURING YOUR CONNECTION…', r.phase);
    r = step({ armedAt: T0 }, { now: T0 + 400, coming: false });
    ok(r.phase === 'home' && !r.m.end, '1c  offline by choice / no network / Tor cannot connect (nothing coming): the price as ever', r.phase);
    r = step({ armedAt: T0 }, { now: T0 + 200, open: true });
    ok(r.phase === 'home' && r.m.openAt === T0 + 200, '1d  connected within 300 ms: never the triangle, straight home', JSON.stringify(r.m));
    let m = r.m;
    r = step(m, { now: T0 + 400, open: true });
    ok(r.phase === 'home', '1e  connected, nothing waiting: home', r.phase);
    r = step(m, { now: T0 + 1400, open: true, waiting: true });
    ok(r.phase === 'found' && r.m.foundAt === T0 + 1400 && r.nextAt === T0 + 1400 + a.HC_FOUND_MAX_MS,
      '1f  connected, money found by the sweep a second later: MONEY FOUND, its longest turn set', JSON.stringify(r));
    m = r.m;
    r = step(m, { now: T0 + 3000, open: true, waiting: false, landed: 1, landedSat: 2500 });
    ok(r.phase === 'found' && r.m.landAt === T0 + 3000, '1g  it lands: MONEY FOUND held a moment for its RECEIVED to come up over it', JSON.stringify(r.m));
    const failed = step(m, { now: T0 + 3000, open: true, waiting: false, landed: 0 });
    ok(failed.phase === 'home' && failed.m.end, '1p  it came to nothing (a claim that failed): home at once, no hold (review M1)', JSON.stringify(failed.m));
    // N2: 1,000 and 700 found; the 1,000 lands and the 700's claim fails: the hold says ₿ 1,000, never the 700
    const both = step({ armedAt: T0, openAt: T0 + 200 }, { now: T0 + 900, open: true, waiting: true, landed: 4, landedSat: 9000 });
    const half = step(both.m, { now: T0 + 1500, open: true, waiting: false, landed: 5, landedSat: 10000 });
    ok(half.phase === 'found' && half.m.held && half.m.held.sat === 1000 && half.m.held.usd === 0,
      '1q  the hold says only what landed since MONEY FOUND began (₿ 1,000 of 1,700), never an amount that failed (review N2)', JSON.stringify(half.m));
    const none = step(both.m, { now: T0 + 1500, open: true, waiting: false, landed: 5, landedSat: 9000 });
    ok(none.phase === 'home', '1s  landed with no amount known: home at once, no hold with nothing to say', none.phase);
    const conn = step({ armedAt: T0 }, { now: T0 + 400, coming: true });
    ok(conn.phase === 'connecting' && conn.nextAt === T0 + a.HC_ARM_MAX_MS + 1, '1r  connecting schedules its own end (review L2)', JSON.stringify(conn));
    r = step(r.m, { now: T0 + 3100, open: true, paidSeen: true });
    ok(r.phase === 'home' && r.m.end, '1h  its RECEIVED came up: the opening is over, DONE goes to the price', JSON.stringify(r.m));
    r = step(Object.assign({}, m, { landAt: T0 + 3000 }), { now: T0 + 3000 + a.HC_LAND_MS + 1, open: true });
    ok(r.phase === 'home' && r.m.end, '1i  landed with no RECEIVED of its own (a kept payment said before): home after the moment', JSON.stringify(r.m));
    r = step(m, { now: T0 + 1400 + a.HC_FOUND_MAX_MS, open: true, waiting: true });
    ok(r.phase === 'home' && r.m.end, '1j  money that never lands: home after HC_FOUND_MAX_MS, never stuck on the wheel', JSON.stringify(r.m));
    r = step(r.m, { now: T0 + 1500 + a.HC_FOUND_MAX_MS, open: true, waiting: true });
    ok(r.phase === 'home', '1k  and not the wheel again that opening', r.phase);
    r = step({ armedAt: T0, openAt: T0 + 200 }, { now: T0 + 200 + a.HC_LOOK_MS + 1, open: true, waiting: true });
    ok(r.phase === 'home' && r.m.end, '1l  money that turns up long after the opening is not MONEY FOUND (its RECEIVED says it)', JSON.stringify(r.m));
    r = step({ armedAt: T0, openAt: T0 + 200 }, { now: T0 + 900, open: false, coming: true });
    ok(r.phase === 'home' && r.m.end, '1m  the route lost after it was up: the opening is over, no triangle (the pill says it)', JSON.stringify(r.m));
    r = step({ armedAt: T0 }, { now: T0 + a.HC_ARM_MAX_MS + 1, coming: true });
    ok(r.phase === 'home' && r.m.end, '1n  an opening that never connects stops after HC_ARM_MAX_MS', JSON.stringify(r.m));
    r = step(null, { now: T0 + 900, coming: true });
    ok(r.phase === 'home', '1o  never armed (a static frame): the price', r.phase);
  }

  // ---- 2  the page --------------------------------------------------------------------------------------------------------
  const net = { coming: true, open: false, found: null };
  w.FoxyWallet = standIn(net);
  const draw = async (state) => { a.setState(Object.assign({ screen: 'home', stack: [], priceCollapsed: false, hidden: false }, state || {})); await wait(40); };
  const area = () => {
    const d = w.document;
    const c = d.querySelector('[data-home-conn="connecting"]'), f = d.querySelector('[data-home-conn="found"]');
    const out = { conn: !!c, found: !!f, text: ((c || f || {}).textContent || '').replace(/\s+/g, ' ').trim(), price: !!d.querySelector('[data-rider="streaks"]'),
      pills: !!d.querySelector('[aria-label="Bitcoin"]'), recv: /RECEIVE/.test(d.body.textContent) && /SEND/.test(d.body.textContent) };
    Object.defineProperty(out, 'el', { value: c || f, enumerable: false });
    return out;
  };
  {
    a.hcArm(Date.now() - 1000);
    await draw();
    let s = area();
    ok(s.conn && /SECURING YOUR CONNECTION…/.test(s.text) && !s.price && s.pills && s.recv,
      '2a  connecting: SECURING YOUR CONNECTION… where the price was; the balance, RECEIVE and SEND still there', JSON.stringify(s));
    ok(!!(s.el && s.el.querySelector('.ftg-loop polygon')), '2b  the connecting screen’s triangle, on its own loop (FoxyGate.circuitLoop)');
    const circ = s.el && s.el.querySelector('[data-hc-circ]');
    ok(!!circ && circ.getAttribute('aria-hidden') === 'true' && !circ.getAttribute('aria-label') && !s.el.querySelector('[aria-label]'),
      '2k  the words are read once: the triangle is hidden from screen readers, with no label of its own (review L3)');
    net.coming = false; net.open = true; net.found = { sat: 2500 };
    await draw();
    s = area();
    ok(s.found && /MONEY FOUND/.test(s.text) && /₿ 2,500/.test(s.text) && !!s.el.querySelector('[data-hc-wheel]') && s.pills,
      '2c  connected, 2,500 sats found: MONEY FOUND, ₿ 2,500 and the wheel; the balance still there', s.text);
    const live = s.el.querySelector('[role="status"]');
    ok(!!live && live.getAttribute('aria-live') === 'polite' && /MONEY FOUND/.test(live.textContent) && /₿ 2,500/.test(live.textContent)
      && s.el.querySelectorAll('[role="status"],[aria-live]').length === 1,
      '2l  MONEY FOUND and its amount announced through one polite live region (review L3)');
    net.found = { usd: 160 };
    await draw();
    s = area();
    ok(s.found && /\$ 1\.60/.test(s.text), '2d  dollars found: said in dollars, as the dollar balance says them', s.text);
    net.found = { sat: 2500, usd: 160 };
    await draw();
    s = area();
    ok(s.found && /₿ 2,500/.test(s.text) && /\+ \$ 1\.60/.test(s.text), '2e  both: the sats, and the dollars under them', s.text);
    net.found = { unknown: 1 };
    await draw();
    s = area();
    ok(s.found && /Money may be waiting\./.test(s.text) && !/₿/.test(s.text), '2f  an amount not proved yet: "Money may be waiting." and no figure', s.text);
    net.found = { sat: 2500 };
    await draw({ hidden: true });
    s = area();
    ok(s.found && !/2,500/.test(s.text) && /••••••/.test(s.text), '2g  HIDE BALANCE: MONEY FOUND with no figure', s.text);
    // an Ecash ID payment said as arriving (26o-cashu-id.js `cidArrivingSaid` → `hcCidSaid`), until it is paid (`hcCidLanded`)
    net.found = null;
    a.hcArm(Date.now() - 1000);
    a.hcCidSaid('sat', 2100);
    await draw();
    s = area();
    ok(s.found && /₿ 2,100/.test(s.text), '2i  an Ecash ID payment said as arriving: MONEY FOUND, ₿ 2,100', s.text);
    a.hcCidLanded();
    ok(a.hcWaiting().sat === 0, '2j  and once it is paid, nothing waits for it', JSON.stringify(a.hcWaiting()));
    net.found = { sat: 2500 };
    a.hcArm(Date.now() - 1000);
    await draw({ priceCollapsed: true });
    s = area();
    ok(!s.found && !s.conn, '2h  the price folded away: left as it was (its pill says the state)', JSON.stringify(s));
    await draw();
  }

  // ---- 3  the whole walk on the page -------------------------------------------------------------------------------------
  {
    // a return: Tor coming back
    net.coming = true; net.open = false; net.found = null;
    a.hcArm();
    await draw();
    let s = area();
    ok(!s.conn && s.price, '3a  just reopened: the first frame is the price, nothing flashes up');
    await wait(a.HC_FLASH_MS + 80);
    s = area();
    ok(s.conn, '3b  still connecting past 300 ms: the triangle comes by itself (no render needed from anyone)', JSON.stringify(s));
    net.coming = false; net.open = true; net.found = { sat: 2500 };
    await draw();
    ok(area().found, '3c  connected with money found: MONEY FOUND');
    // it lands, and its RECEIVED comes up as ever
    net.found = null; net.landed = (net.landed || 0) + 1; net.landedSat = (net.landedSat || 0) + 2500;
    await draw();
    s = area();
    ok(s.found && /₿ 2,500/.test(s.text) && !/may be waiting/i.test(s.text),
      '3d  landed: MONEY FOUND held while its RECEIVED comes, still saying ₿ 2,500 (never "Money may be waiting.", review M1)', s.text);
    await draw({ screen: 'paid', stack: ['home'] });
    await draw({ screen: 'home', stack: [] });
    s = area();
    ok(!s.found && !s.conn && s.price, '3e  DONE on RECEIVED: home with the price and chart', JSON.stringify(s));

    // the wheel that gives up
    net.found = { sat: 2500 };
    const maxWas = a.HC_FOUND_MAX_MS;
    a.HC_FOUND_MAX_MS = 400;
    a.hcArm(Date.now() - 1000);
    await draw();
    ok(area().found, '3f  money that will not land: MONEY FOUND');
    await wait(520);
    s = area();
    ok(!s.found && s.price, '3g  after the longest turn: home by itself, never stuck on the wheel', JSON.stringify(s));
    a.HC_FOUND_MAX_MS = maxWas;

    // a claim that came to nothing: home at once, never "Money may be waiting." for the hold (review M1)
    net.found = { sat: 700 };
    a.hcArm(Date.now() - 1000);
    await draw();
    ok(area().found, '3i  a found payment: MONEY FOUND');
    net.found = null;
    await draw();
    s = area();
    ok(!s.found && s.price, '3j  its claim failed (nothing landed): the price at once, no hold', JSON.stringify(s));

    // an Ecash ID payment whose swap does not go through (review L1)
    net.found = null;
    a.hcArm(Date.now() - 1000);
    a.cidArrivingSaid({ unit: 'sat', amount: 2100, name: '' });
    await draw();
    ok(/₿ 2,100/.test(area().text), '3k  an Ecash ID payment said as arriving: MONEY FOUND ₿ 2,100', area().text);
    a.cidArrivingSaid({ unit: 'sat', amount: 0, notLanded: true });
    await draw();
    s = area();
    ok(!s.found && s.price && a.hcWaiting().sat === 0, '3l  its swap did not land: let go at once, the price, no hold', JSON.stringify(s));
    a.hcCidSaid('sat', 900);
    a.hcArm(Date.now() - 1000);
    ok(a.hcWaiting().sat === 0, '3m  and one said in the last opening is not carried into the next (hcArm)', JSON.stringify(a.hcWaiting()));

    // N1: two Ecash ID deliveries at once are two entries: 3,000 in all; one failing leaves the other (review N1)
    net.found = null;
    a.hcArm(Date.now() - 1000);
    a.cidArrivingSaid({ unit: 'sat', amount: 1500, name: '', key: 'wrap-a' });
    a.cidArrivingSaid({ unit: 'sat', amount: 1500, name: '', key: 'wrap-b' });
    await draw();
    ok(/₿ 3,000/.test(area().text), '3p  two Ecash ID payments arriving at once: MONEY FOUND ₿ 3,000 (review N1)', area().text);
    a.cidArrivingSaid({ unit: 'sat', amount: 0, notLanded: true, key: 'wrap-a' });
    await draw();
    s = area();
    ok(s.found && /₿ 1,500/.test(s.text) && !/3,000/.test(s.text), '3q  one of them fails: the other is still said, ₿ 1,500', s.text);
    // the other lands (paid, with its key): the hold says what landed, ₿ 1,500, never the one that failed (review N2)
    a.hcCidLanded(true, 'wrap-b');
    await draw();
    s = area();
    ok(s.found && /₿ 1,500/.test(s.text) && !/may be waiting/i.test(s.text), '3r  it lands: the hold says ₿ 1,500, what landed (review N2)', s.text);

    // the triangle ends by itself at HC_ARM_MAX_MS, with nothing else drawing the screen (review L2)
    const armWas = a.HC_ARM_MAX_MS;
    a.HC_ARM_MAX_MS = 700;
    net.coming = true; net.open = false; net.found = null;
    a.hcArm(Date.now() - 400);
    await draw();
    ok(area().conn, '3n  connecting');
    await wait(500);
    s = area();
    ok(!s.conn && s.price, '3o  past HC_ARM_MAX_MS: the price by itself, the pill there again', JSON.stringify(s));
    a.HC_ARM_MAX_MS = armWas;
    net.coming = false; net.open = true;

    // connected at once
    net.found = null; net.open = true; net.coming = false;
    a.hcArm();
    await draw();
    await wait(a.HC_FLASH_MS + 80);
    s = area();
    ok(!s.conn && !s.found && s.price, '3h  connected at once: no flash of the triangle, the price throughout', JSON.stringify(s));
  }

  // ---- 4  right to left ---------------------------------------------------------------------------------------------------
  {
    w.FoxyI18n.setMode('ar');
    await wait(50);
    net.coming = true; net.open = false; net.found = null;
    a.hcArm(Date.now() - 1000);
    await draw();
    let s = area();
    const ar = w.FoxyI18n.tx('SECURING YOUR CONNECTION');
    ok(s.conn && ar !== 'SECURING YOUR CONNECTION' && s.text.indexOf(ar + '…') >= 0, '4a  Arabic: the keeper’s words in Arabic, the dots after them', s.text);
    net.coming = false; net.open = true; net.found = { sat: 2500 };
    await draw();
    s = area();
    const amt = s.el && [...s.el.querySelectorAll('[data-ltr="1"]')].map((e) => e.textContent);
    ok(s.found && s.text.indexOf(w.FoxyI18n.tx('MONEY FOUND')) >= 0 && w.FoxyI18n.tx('MONEY FOUND') !== 'MONEY FOUND'
      && amt.indexOf('₿ 2,500') >= 0, '4b  Arabic: MONEY FOUND in Arabic, the amount kept left to right', JSON.stringify({ t: s.text, amt }));
    w.FoxyI18n.setMode('en');
    await wait(50);
  }

  // ---- 5  the wallet ------------------------------------------------------------------------------------------------------
  await walletFound();

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + (e && e.stack || e)); process.exit(1); });

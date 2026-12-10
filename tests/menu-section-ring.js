'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* menu-section-ring.js — HISTORY's ring is seen as soon as the menu opens.
 *
 *     node tests/menu-section-ring.js
 *
 * Money that needs attention turns a ring on HISTORY: red for ecash another phone has seen and refused, a payment taken on
 * trust, books that do not add up or change still to be shown; amber for money out there and not finished (21-render-values.js,
 * `histRing`). The MENU button carries the same ring so it is seen from home. Every menu section starts shut (as decided
 * 2026-11-15). HISTORY was a row inside WALLET (gone since 2026-12-04), whose shut heading carried its ring; since 2026-12-04 (the keeper) HISTORY is the
 * first of the six buttons above the sections (`menuTiles`), always in sight, and carries the ring itself, red before amber, in
 * the rows' ring style: MENU, then the button. These check that the button rings with history's colours, that no heading takes
 * the ring (a shut heading still carries the ring of a ringing row inside it, `ringOf`, and no row inside one rings for history
 * now), that opening WALLET changes nothing, that no section opens by itself, and that a menu with nothing to say rings nowhere.
 *
 * The real page, rendered in jsdom by build/foxy-render.js as tests/render-snapshots.js renders it, against a stand-in wallet. */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const { openMenuSection } = require('./harness');
const ROOT = path.join(__dirname, '..');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || !detail ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};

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

// ---- the stand-in wallet: backed up, one balance, and what rings set by each check ---------------
const MINT = 'https://mint.minibits.cash/Bitcoin';
const ROUTE = { tor: 'up', progress: 100, everUp: true, unprotected: false, offline: false, network: 'wifi', orbot: 'none', vpn: false, orbotKey: false };
const wallet = (o) => Object.assign({
  connected: true, mintUrl: MINT, mintHost: () => 'mint.minibits.cash/Bitcoin', mints: () => [MINT],
  qr: (t) => 'data:image/svg+xml;stub,' + encodeURIComponent(String(t).slice(0, 24)),
  backedUp: () => true, pinIsSet: () => false, reason: (e) => String((e && e.message) || e),
  formatAmount: (a, u) => (u === 'usd' ? '$' + (a / 100).toFixed(2) : a + ' ' + u), unitName: (u) => String(u).toUpperCase(),
  balances: () => [{ unit: 'sat', amount: 250000, mint: MINT }], privacy: () => ROUTE,
  torRebuilding: () => false, torRestarting: () => false,
  lastToken: () => null, clearLastToken() {}, tagsFor: () => ({}), tag() {},
  mintDown: () => null, quarantinedSats: () => 0, quarantinedUnknown: () => 0,
  tokensNotClaimed: () => Promise.resolve([]), amountOf: () => null, classify: () => 'unknown',
  cardSession: () => Promise.resolve(), cardOwed: () => [], cardsList: () => [],
}, o || {});

const RED = '#FF5C5C';
const AMBER = '#F7931A';
const ringing = (m) => !!m.ring && m.ring !== 'none';

(async () => {
  const { w, errors } = mount();
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(400);
  const A = w.__logic;
  if (!A) { console.log('could not mount: ' + errors.join(' | ')); process.exit(1); }

  // the menu opened from home with every section shut, as it is first seen
  const opened = async (o) => {
    w.FoxyWallet = wallet(o);
    A.setState({ screen: 'home', stack: [], fc: null, open0: false, menuShut: {}, walletLive: true, routeAt: Date.now(), menuTick: 1 });
    await wait(80);
    A.setState({ open0: true, menuTick: 2 });
    await wait(120);
    return A.renderVals();
  };
  const tile = (v) => v.menuTiles.find((m) => m.label === 'HISTORY');

  // ---- red: ecash another phone has seen and refused ----
  {
    const v = await opened({ atRisk: () => [{ hash: 'r1', sats: 5000, mint: MINT }] });
    const labels = v.menuItems.map((m) => m.label);
    ok(/FF5C5C/i.test(String(v.menuRingInk)) && ringing({ ring: v.menuRing }), 'money at risk: the MENU button rings red', v.menuRingInk);
    ok(JSON.stringify(labels) === JSON.stringify(['MINTS', 'SECURITY', 'HELP', 'SETTINGS']),
       'every section is still shut when the menu opens: no section opened by itself', labels.join(', '));
    const hb = tile(v);
    ok(ringing(hb) && String(hb.ringInk).toUpperCase() === RED && hb.ring === v.histRing && hb.ringInk2 === v.histRingInk2,
       'the HISTORY button carries history’s red ring, in the same style', JSON.stringify({ ringInk: hb.ringInk, ring: hb.ring }));
    ok(!v.menuItems.some(ringing) && v.menuTiles.filter(ringing).map((m) => m.label).join(',') === 'HISTORY',
       'and nothing else rings: no heading, no other button', v.menuItems.concat(v.menuTiles).filter(ringing).map((m) => m.label).join(','));
    // the ring is drawn round the HISTORY button's clock in the screen itself
    await wait(60);
    const btn = [...w.document.querySelectorAll('[data-menu-tile]')].find((d) => d.textContent.trim() === 'HISTORY');
    const ringEl = btn && btn.querySelector('div[style*="foxyRing"]');
    ok(!!ringEl && /rgb\(255,\s*92,\s*92\)/.test(ringEl.getAttribute('style')) && !!ringEl.parentElement.querySelector('svg'),
       'the red ring is drawn round the HISTORY button’s clock on screen', ringEl ? ringEl.getAttribute('style') : 'none');
    // SECURITY tapped open (HIDE BALANCE is there now, with no ring to take): the button keeps the ring and nothing else has one
    const h = await openMenuSection(A, 'SECURITY', 120);
    const v2 = A.renderVals();
    ok(!ringing(h) && ringing(tile(v2)) && String(tile(v2).ringInk).toUpperCase() === RED && !v2.menuItems.some(ringing)
       && v2.menuItems.some((m) => m.label === 'HIDE BALANCE') && !v2.menuItems.some((m) => m.label === 'WALLET'),
       'SECURITY tapped open: HIDE BALANCE is its row, the HISTORY button still rings red, and no row or heading does', JSON.stringify({ head: h.ring }));
    h.tap();
    await wait(120);
  }

  // ---- red: a payment taken on trust while both phones were offline ----
  {
    const v = await opened({ trustedWaiting: () => [{ hash: 't1', sats: 900 }] });
    const hb = tile(v);
    ok(ringing(hb) && String(hb.ringInk).toUpperCase() === RED && !v.menuItems.some(ringing), 'a payment taken on trust: the HISTORY button rings red', hb.ringInk);
  }

  // ---- amber: money out there and not finished ----
  for (const [name, o] of [
    ['an on-chain send going out', { onchainSending: () => [{ id: 'o1' }] }],
    ['ecash sent and not yet redeemed at this mint', { watchedTokens: () => [{ token: 'x', mint: MINT }] }],
    ['an open split bill', { splitPending: () => ({ done: false }) }],
    ['a card payment kept offline', { cardKeptWaiting: () => [{ id: 'k1' }] }],
  ]) {
    const v = await opened(o);
    const hb = tile(v);
    ok(ringing(hb) && String(hb.ringInk).toUpperCase() === AMBER && /F7931A/i.test(String(v.menuRingInk)) && !v.menuItems.some(ringing),
       name + ': the HISTORY button rings amber, as the MENU button does', JSON.stringify({ button: hb.ringInk, menu: v.menuRingInk }));
  }

  // ---- red and amber at once: red wins on the heading, as on the row ----
  {
    const v = await opened({ atRisk: () => [{ hash: 'r2', sats: 10, mint: MINT }], onchainSending: () => [{ id: 'o2' }] });
    ok(String(tile(v).ringInk).toUpperCase() === RED, 'red and amber at once: the HISTORY button rings red');
  }

  // ---- nothing to say: no ring anywhere ----
  {
    const v = await opened({});
    ok(!v.menuItems.some(ringing) && !v.menuTiles.some(ringing) && !ringing({ ring: v.menuRing }), 'nothing waiting: no heading, no button and no MENU button rings');
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });

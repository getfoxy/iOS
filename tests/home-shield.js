'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* home-shield.js — the connection on home (the price pill), the ?, the one card for every mint, and the card's own screen.
 *
 * Since 2026-11-24 (the keeper, ASK FOXY) home's shield is the ? that opens the help chat (since 2026-12-11 at the money card's
 * top left in the menu button's dark chip, the card button across from it), and the connection's state is said by the pill under BITCOIN PRICE (26x-help-chat.js `routePillVals`):
 * CONNECTING, MINT NOT ANSWERING, OFFLINE or IP ADDRESS EXPOSED, the day's change while connected, and the shield's old tap
 * behind it. The card's own screen keeps its shield. What follows is the shield's original note: `shieldVals` still
 * decides every state by name, and these check its values as before.
 *
 *     node tests/home-shield.js
 *
 * The Tor banner left the bottom of the home screen and became a round shield in the money card's top right
 * corner (23-render-home-and-amount.js, `shieldVals`). The shield draws the banner's states and decides none of
 * its own: each is `torBannerVals`' state by name, and its tap is the banner's tap. These check that each state
 * is drawn with its colour, its mark and its words; that the tap is the banner's; that a turn to IP EXPOSED says
 * so once and pulses for a few seconds and no longer; that a mint with one balance has the same card as a mint
 * with two, with the bitcoin pill and the backup's ! on it; and that the card's own screen is headed by the
 * card's mint, with SWAP only for a card that holds two balances, which no card does yet. And that the pill and
 * the shield the card's screen copies are home's, letter for letter, and that a long mint name stops short of the
 * shield.
 *
 * The real page, rendered in jsdom by build/foxy-render.js as tests/render-snapshots.js renders it, against a
 * stand-in wallet whose route each check sets. tests/tor-banner.js pins the states themselves. */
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

// ---- the stand-in wallet: a route each check sets, and one balance or two -------------------------
const MINT = 'https://mint.minibits.cash/Bitcoin';
let route = {};
// the wallet's `torRebuilding`: Tor asked for new circuits after askings unanswered since a return
let rebuilding = false;
// and its `torRestarting`: after those, no host answering anything, Tor's network switched off and on
let restarting = false;
const ROUTE = (over) => Object.assign({ tor: 'up', progress: 100, everUp: true, unprotected: false, offline: false,
  network: 'wifi', orbot: 'none', vpn: false, orbotKey: false }, over || {});
function wallet(two) {
  return {
    connected: true,
    mintUrl: MINT,
    mintHost: () => 'mint.minibits.cash/Bitcoin',
    mints: () => [MINT],
    qr: (t) => 'data:image/svg+xml;stub,' + encodeURIComponent(String(t).slice(0, 24)),
    backedUp: () => true,
    pinIsSet: () => false,
    reason: (e) => String((e && e.message) || e),
    formatAmount: (a, u) => (u === 'usd' ? '$' + (a / 100).toFixed(2) : a + ' ' + u),
    unitName: (u) => String(u).toUpperCase(),
    balances: () => [{ unit: 'sat', amount: 250000, mint: MINT }],
    privacy: () => route,
    torRebuilding: () => rebuilding,
    torRestarting: () => restarting,
    lastToken: () => null, clearLastToken() {}, tagsFor: () => ({}), tag() {},
    mintDown: () => null, quarantinedSats: () => 0, quarantinedUnknown: () => 0,
    tokensNotClaimed: () => Promise.resolve([]), amountOf: () => null, classify: () => 'unknown',
    cardSession: () => Promise.resolve(), cardOwed: () => [], cardsList: () => [],
    ...(two ? {
      mintUnits: () => ['sat', 'usd'], twoUnits: () => true,
      walletChoice: () => ({ hold: 'both', recv: '', send: '' }), setWalletChoice() {},
      balanceOf: (u) => (u === 'usd' ? 4205 : 250000), heldIn: () => 0, recoveringIn: () => 0,
    } : {}),
  };
}

// each state as the route makes it, and what the shield draws for it
const STATES = [
  { name: 'TOR', route: ROUTE(), state: 'secure', bg: '#BFE3EC', ink: '#123642', mark: 'M8.6 12.3l2.3 2.3 4.5-4.9', label: 'Connected Over Tor' },
  { name: 'SECURING, Tor connecting at launch', route: ROUTE({ tor: 'connecting', progress: 40, everUp: false }), state: 'securing',
    bg: 'var(--frost-chip)', ink: '#BFE3EC', mark: '', label: 'SECURING YOUR CONNECTION' },
  { name: 'SECURING, working offline while Tor is at it', route: ROUTE({ tor: 'connecting', progress: 0, offline: true }), state: 'securing',
    bg: 'var(--frost-chip)', ink: '#BFE3EC', mark: '', label: 'SECURING YOUR CONNECTION' },
  // Tor up and carrying nothing since the return, and asked for new circuits: the ring turns, and says why
  { name: 'SECURING, Tor up and building new circuits', route: ROUTE(), rebuilding: true, state: 'securing',
    bg: 'var(--frost-chip)', ink: '#BFE3EC', mark: '', label: 'BUILDING NEW TOR CIRCUITS' },
  // new circuits were not enough and no host answered: Tor's connections started again, and the words say that
  { name: 'SECURING, Tor up and restarting its connections', route: ROUTE(), rebuilding: true, restarting: true, state: 'securing',
    bg: 'var(--frost-chip)', ink: '#BFE3EC', mark: '', label: 'RESTARTING TOR CIRCUITS' },
  // the wallet's flag says nothing over a route that is not up: Tor's own state first
  { name: 'SECURING, Tor connecting, the restart flag left over', route: ROUTE({ tor: 'connecting', progress: 40, everUp: false }), rebuilding: true,
    restarting: true, state: 'securing', bg: 'var(--frost-chip)', ink: '#BFE3EC', mark: '', label: 'SECURING YOUR CONNECTION' },
  { name: 'SECURING, Tor connecting, the flag left over', route: ROUTE({ tor: 'connecting', progress: 40, everUp: false }), rebuilding: true,
    state: 'securing', bg: 'var(--frost-chip)', ink: '#BFE3EC', mark: '', label: 'SECURING YOUR CONNECTION' },
  { name: 'OFFLINE, no network', route: ROUTE({ tor: 'connecting', progress: 0, offline: true, network: 'none' }), state: 'offline',
    bg: '#E6D8A8', ink: '#3A2F0B', mark: 'M6 18.5 18 5.5', label: 'OFFLINE - NO CONNECTION' },
  { name: 'CANNOT CONNECT', route: ROUTE({ tor: 'failed', progress: 0, offline: true }), state: 'cannot',
    bg: '#E6D8A8', ink: '#3A2F0B', mark: 'M12 8v4.6M12 15.8h.01', label: 'CANNOT CONNECT — TAP TO RETRY' },
  // the banner was blank in these and said nothing; the shield does not turn its ring where nothing is under way
  { name: 'OFFLINE, Tor up over no network, not chosen', route: ROUTE({ network: 'none' }), state: 'offline',
    bg: '#E6D8A8', ink: '#3A2F0B', mark: 'M6 18.5 18 5.5', label: 'OFFLINE - NO CONNECTION' },
  { name: 'CANNOT CONNECT, Tor failed, not chosen', route: ROUTE({ tor: 'failed', progress: 0, everUp: false }), state: 'cannot',
    bg: '#E6D8A8', ink: '#3A2F0B', mark: 'M12 8v4.6M12 15.8h.01', label: 'CANNOT CONNECT' },
  { name: 'CANNOT CONNECT, Tor stopped, not chosen', route: ROUTE({ tor: 'stopped', progress: 0 }), state: 'cannot',
    bg: '#E6D8A8', ink: '#3A2F0B', mark: 'M12 8v4.6M12 15.8h.01', label: 'CANNOT CONNECT' },
  { name: 'VIA VPN', route: ROUTE({ tor: 'connecting', progress: 0, unprotected: true, vpn: true }), state: 'tunnel',
    bg: '#E6D8A8', ink: '#3A2F0B', mark: /^M10\.2 11\.2h3\.6/, label: 'Connected To Your VPN' },
  { name: 'VIA ORBOT', route: ROUTE({ tor: 'connecting', progress: 0, unprotected: true, orbot: 'running' }), state: 'tunnel',
    bg: '#E6D8A8', ink: '#3A2F0B', mark: /^M10\.2 11\.2h3\.6/, label: 'Connected Via Orbot' },
  { name: 'IP EXPOSED', route: ROUTE({ tor: 'connecting', progress: 0, unprotected: true }), state: 'exposed',
    bg: '#FF5C5C', ink: '#3A0B0B', mark: 'M12 8v4.6M12 15.8h.01', label: 'IP Address Exposed' },
];

(async () => {
  const { w, errors } = mount();
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(400);
  const A = w.__logic;
  if (!A) { console.log('FAIL  the app did not mount\n      ' + errors.join(' | ')); process.exit(1); }
  const settle = () => wait(60);
  const V = () => A.renderVals();
  const shieldEl = () => w.document.querySelector('[data-shield]');
  // home's connection: the price pill (`routePillVals`), and the ? in the shield's corner
  const pillEl = () => w.document.querySelector('[data-foxy-delta-pill]');
  const helpEl = () => w.document.querySelector('[data-help-button]');
  const PILL_WORD = { securing: 'CONNECTING', mint: 'CONNECTING', mintDown: 'MINT NOT ANSWERING', offline: 'OFFLINE', cannot: 'OFFLINE',
    exposed: 'IP ADDRESS EXPOSED' };
  const text = () => (w.document.getElementById('dc-root') || w.document.body).textContent;
  const toasts = [];
  const toast = A.toast.bind(A);
  A.toast = (m, amber) => { toasts.push(m); return toast(m, amber); };
  const home = async (two, state) => {
    w.FoxyWallet = wallet(two);
    A.setState(Object.assign({ screen: 'home', stack: [], walletLive: true, balSats: 250000, balUsd: 0, livePrice: 64000,
      balUsdCents: two ? 4205 : null, shieldPulse: false }, state || {}));
    await settle();
  };

  // ---- 1. each state: its class, its mark, its words, on home at one balance and two ----------------
  for (const two of [false, true]) {
    for (const s of STATES) {
      route = s.route;
      rebuilding = !!s.rebuilding;
      restarting = !!s.restarting;
      await home(two);
      const v = V();
      const at = s.name + (two ? ', two balances' : ', one balance');
      const markOk = s.mark instanceof RegExp ? s.mark.test(v.shieldMark) : v.shieldMark === s.mark;
      ok(v.shieldState === s.state && v.shieldBg === s.bg && v.shieldInk === s.ink && markOk,
        at + ': drawn as ' + s.state, JSON.stringify([v.shieldState, v.shieldBg, v.shieldInk, v.shieldMark]));
      ok(v.shieldLabel === s.label, at + ': its words, for the connection card, "' + s.label + '"', v.shieldLabel);
      ok(!shieldEl(), at + ': no shield on home');
      const q = helpEl();
      const qBox = q && q.firstElementChild;
      // (the keeper, 2026-12-11: the menu button's dark chip with the ink's icon, at the money card's top left, whatever the connection)
      ok(!!qBox && qBox.style.background === 'var(--frost-chip)' && !qBox.querySelector('div') && q.getAttribute('aria-label') === 'Ask Foxy' && q.style.left === '18px',
        at + ': the ? in its place, at the top left, always the menu button’s dark chip, with no ring', qBox ? qBox.outerHTML.slice(0, 200) : 'no ?');
      const pill = pillEl();
      const want = PILL_WORD[s.state];
      if (want) ok(!!pill && pill.getAttribute('data-route') === s.state && pill.textContent.trim() === want,
        at + ': the price pill says ' + want, pill ? pill.textContent : 'no pill');
      else ok(!pill || (pill.getAttribute('data-route') === s.state && Object.values(PILL_WORD).indexOf(pill.textContent.trim()) < 0),
        at + ': connected, the pill keeps the price’s own words', pill ? pill.textContent : 'no pill');
      ok(!/SECURING YOUR CONNECTION|OFFLINE - NO CONNECTION|IP Address Exposed|Connected To Your VPN|Connected Via Orbot/.test(text()),
        at + ': no banner at the bottom of the screen saying it in words');
    }
  }
  rebuilding = false;
  restarting = false;
  // the banner made no claim while Tor connected; the shield is there all the same, so the corner never jumps
  route = ROUTE({ tor: 'connecting', progress: 40, everUp: false });
  await home(false);
  ok(V().torBannerShown === false && !!pillEl() && pillEl().textContent.trim() === 'CONNECTING', 'Tor connecting: the banner would have been absent, and the pill says CONNECTING');
  // money pending with the mint is never hidden by the state: both share the pill, in heldPill's words
  route = ROUTE({ tor: 'connecting', progress: 0, offline: true, network: 'none' });
  await home(false);
  w.FoxyWallet.heldSats = () => 5000;
  A.setState({ routeAt: Date.now() });
  await settle();
  ok(!!pillEl() && /^OFFLINE \u00b7 \$\s?3\.20 PENDING$/.test(pillEl().textContent.trim()),
    'offline with money pending: the pill says both, OFFLINE · $3.20 PENDING', pillEl() ? pillEl().textContent : 'no pill');
  delete w.FoxyWallet;
  A.setState({ routeAt: Date.now() });
  await settle();
  ok(V().shieldState === 'securing', 'before the wallet is up: SECURING, never a claim', V().shieldState);

  // (the app's `captiveNow()` decides it, from `FoxyWallet.privacy().captive` over a state with no route; `captiveCard()` is the tap's card)
  // ---- 2b. Wi-Fi that wants a sign-in (`captive`, which only Android sends): the same pill, one more word ------------------
  {
    for (const [name, r, word] of [
      ['connecting', ROUTE({ tor: 'connecting', progress: 0, everUp: false, offline: true, captive: true }), 'SIGN IN TO WI-FI'],
      ['Tor given up', ROUTE({ tor: 'failed', progress: 0, offline: true, captive: true }), 'SIGN IN TO WI-FI'],
      // connected: a Wi-Fi that has let Tor through needs no words, however the flag stands
      ['Tor up', ROUTE({ captive: true }), ''],
      // Tor up while its circuits are rebuilt (a stale flag, Android has not cleared it yet): never the sign-in words
      ['Tor up, circuits rebuilding', ROUTE({ captive: true, offline: false }), ''],
      ['Tor up, kept offline', ROUTE({ captive: true, offline: true }), ''],
      // a field that is absent, or false, changes nothing
      ['absent, connecting', ROUTE({ tor: 'connecting', progress: 0, everUp: false, offline: true }), 'CONNECTING'],
      ['false, connecting', ROUTE({ tor: 'connecting', progress: 0, everUp: false, offline: true, captive: false }), 'CONNECTING'],
    ]) {
      route = r;
      rebuilding = /rebuilding/.test(name);
      await home(false);
      const pill = pillEl();
      const got = pill ? pill.textContent.trim() : '';
      if (word === '') ok(got.indexOf('SIGN IN') < 0, 'captive, ' + name + ': the price pill does not say it', got);
      else ok(got === word, 'captive, ' + name + ': the price pill says ' + word, got);
    }
    rebuilding = false;
    route = ROUTE({ tor: 'connecting', progress: 0, everUp: false, offline: true, captive: true });
    await home(false);
    ok(V().deltaInk === '#E6D8A8', 'captive: the same amber as OFFLINE', JSON.stringify(V().deltaInk));
    let left = 0;
    w.FoxyGate = { leaveOffline: () => { left += 1; } };
    pillEl().dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    const t = A._blockedEl ? A._blockedEl.textContent : '';
    ok(A._blockedKind === 'torConnection' && /This Wi-Fi may need you to sign in\. Open your browser\./.test(t) && left === 0,
      'captive: the tap opens the connection card with the sign-in line, and does not try Tor again', A._blockedKind + ' / ' + t.slice(0, 120) + ' / ' + left);
    if (A._blockedEl) { A._blockedEl.remove(); A._blockedEl = null; A._blockedKind = null; }
    delete w.FoxyGate;
    ok(A.captiveNow() === true, 'captive: captiveNow() is true while no route is open');
    route = ROUTE({ captive: true });
    ok(A.captiveNow() === false, 'captive: captiveNow() is false once Tor is up');
    A.captiveCard();
    ok(A._blockedKind === 'torConnection' && /sign in/.test(A._blockedEl ? A._blockedEl.textContent : ''), 'captive: captiveCard() draws the connection card');
    if (A._blockedEl) { A._blockedEl.remove(); A._blockedEl = null; A._blockedKind = null; }
    // and the wallet's record keeps the field, and says false where the native side never sent it (iOS)
    const real = fs.readFileSync(path.join(ROOT, 'build', 'wallet', '11-routing.js'), 'utf8');
    ok(/captive: !!next\.captive,/.test(real) && /captive: !!privacy\.captive,/.test(real),
      '`captive` is on both lists in 11-routing.js (the whitelist and the copy), as a boolean');
  }

  // ---- 2. the tap is the banner's ----------------------------------------------------------------
  ok(/data-foxy-delta-pill data-route="\{\{ routeState \}\}" sc-camel-on-click="\{\{ deltaTap \}\}"/.test(markup)
    && /sc-camel-on-click="\{\{ helpOpen \}\}" role="button" aria-label="Ask Foxy" data-help-button/.test(markup),
    'home: the pill’s tap is its own (`deltaTap`, the banner’s handler while it shows a state), and the ? opens the chat');
  ok(markup.indexOf('{{ torBannerText }}') < 0 && markup.indexOf('{{ torBannerShown }}') < 0,
    'and the banner itself is gone from the markup, from home and from the card’s screen');
  {
    route = ROUTE({ tor: 'connecting', progress: 0, unprotected: true });
    await home(false);
    pillEl().dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    const t = w.document.body.textContent;
    ok(A._blockedKind === 'torConnection' && /TOR CONNECTION/.test(t) && /IP Address Exposed/.test(t),
      'a tap opens the connection card, and the card says the state in words', A._blockedKind);
    if (A._blockedEl) { A._blockedEl.remove(); A._blockedEl = null; A._blockedKind = null; }
  }
  {
    let left = 0;
    w.FoxyGate = { leaveOffline: () => { left += 1; } };
    route = ROUTE({ tor: 'failed', progress: 0, offline: true });
    await home(false);
    const before = toasts.length;
    pillEl().dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    ok(left === 1 && toasts.slice(before).indexOf('Looking for Tor again…') >= 0 && !A._blockedEl,
      'CANNOT CONNECT: the tap is the way back, as the banner’s was: it asks for Tor again and says so', left + ' / ' + toasts.slice(before));
    delete w.FoxyGate;
  }
  {
    // Tor given up, but not by a choice to work offline: there is no way back to offer, so the tap explains
    let left = 0;
    w.FoxyGate = { leaveOffline: () => { left += 1; } };
    route = ROUTE({ tor: 'failed', progress: 0, everUp: false });
    await home(false);
    ok(V().torBannerShown === false && V().shieldState === 'cannot', 'Tor failed, not chosen offline: the banner was blank, the shield says CANNOT CONNECT');
    pillEl().dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    const t = A._blockedEl ? A._blockedEl.textContent : '';
    ok(left === 0 && A._blockedKind === 'torConnection' && /CANNOT CONNECT/.test(t) && !/TAP TO RETRY/.test(t),
      'and its tap opens the connection card, which says CANNOT CONNECT and promises no retry', left + ' / ' + A._blockedKind + ' / ' + t);
    if (A._blockedEl) { A._blockedEl.remove(); A._blockedEl = null; A._blockedKind = null; }
    delete w.FoxyGate;
  }

  // ---- 3. IP EXPOSED: said once per change, and the pulse stops by itself ----------------------------
  {
    /* (the onPrivacy handler's whole body, by its braces, not its first characters: other route-up work may come before the watch.
     * The watch is a statement of the handler's own, never under a condition, and nothing before it returns) */
    const privacyBody = (() => {
      const at = app.indexOf('onPrivacy(() => {');
      if (at < 0) return '';
      const open = app.indexOf('{', at);
      let depth = 0;
      for (let i = open; i < app.length; i++) {
        if (app[i] === '{') depth += 1;
        else if (app[i] === '}' && --depth === 0) return app.slice(open + 1, i);
      }
      return '';
    })();
    const watchAt = privacyBody.search(/^\s*this\.shieldWatch\(\);\s*$/m);
    const codeBefore = privacyBody.slice(0, watchAt).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    ok(watchAt >= 0 && !/\breturn\b/.test(codeBefore), 'every push of the route goes past the shield’s watch', privacyBody);
    ok(/\['_toastT',[^\]]*'_shieldT'[^\]]*\]\.forEach\(k => \{ clearTimeout/.test(app.slice(app.indexOf('componentWillUnmount() {'))), 'and the pulse’s timer is cleared with the app’s others when it goes away');
    A.SHIELD_PULSE_MS = 120;
    route = ROUTE();
    await home(false);
    A.shieldWatch();
    const said = () => toasts.filter((m) => m === 'IP address exposed').length;
    const was = said();
    route = ROUTE({ tor: 'connecting', progress: 0, unprotected: true });
    A.shieldWatch();
    A.shieldWatch();
    A.setState({ routeAt: Date.now() });
    A.shieldWatch();
    await settle();
    eq(said() - was, 1, 'the turn to exposed is said once, however many times the route is pushed while it stays exposed');
    ok(A.state.shieldPulse === true && /shieldPulse 1s ease-out 3/.test(V().shieldPulse),
      'and the shield (the card screen’s) pulses, in an animation of three beats that ends by itself', V().shieldPulse);
    ok(!!A._shieldT, 'with one timer to end the pulse');
    await wait(260);
    ok(A.state.shieldPulse === false && A._shieldT === null && /none/.test(V().shieldPulse),
      'the timer ran once and stopped: no pulse, and no timer left', String(A.state.shieldPulse) + ' / ' + A._shieldT);
    route = ROUTE();
    A.shieldWatch();
    route = ROUTE({ tor: 'connecting', progress: 0, unprotected: true });
    A.shieldWatch();
    eq(said() - was, 2, 'a second turn to exposed, after the route was secure again, is said again');
    // a third turn inside the pulse replaces its timer rather than starting a second beside it
    const first = A._shieldT;
    route = ROUTE();
    A.shieldWatch();
    route = ROUTE({ tor: 'connecting', progress: 0, unprotected: true });
    A.shieldWatch();
    ok(A._shieldT && A._shieldT !== first, 'a turn inside the pulse starts the pulse again with one timer, not two');
    let ends = 0;
    const set = A.setState.bind(A);
    A.setState = (p, cb) => { if (p && p.shieldPulse === false) ends += 1; return set(p, cb); };
    await wait(300);
    A.setState = set;
    ok(ends === 1 && A._shieldT === null, 'and the pulse is ended once, by the one timer', String(ends));
    // the amber states are not loud
    const before = said();
    for (const r of [ROUTE({ tor: 'connecting', progress: 0, offline: true, network: 'none' }), ROUTE({ tor: 'failed', progress: 0, offline: true }),
      ROUTE({ tor: 'connecting', progress: 0, unprotected: true, vpn: true })]) { route = r; A.shieldWatch(); }
    ok(said() === before && A._shieldT === null && A.state.shieldPulse === false, 'offline, cannot connect and a VPN neither pulse nor say anything');
    route = ROUTE({ tor: 'connecting', progress: 0, unprotected: true });
    await home(false, { shieldPulse: true });
    route = ROUTE();
    A.setState({ routeAt: Date.now() });
    await settle();
    ok(/none/.test(V().shieldPulse), 'a pulse still running when the route turns secure stops showing at once');
    A.SHIELD_PULSE_MS = 3000;
  }

  // ---- 4. one balance: the two-balance card, with one bitcoin pill -----------------------------------
  {
    route = ROUTE();
    await home(false);
    const v = V();
    eq(v.homePillRows.length, 1, 'one balance: one pill');
    const p = v.homePillRows[0];
    ok(p.sym === '₿' && p.big === '250,000' && p.small === '$160.00 USD',
      'it is the bitcoin pill: the sats big, their worth in dollars small under them', JSON.stringify([p.sym, p.big, p.small]));
    ok(/foxy-fur\.webp/.test(p.bg) && p.ink === '#FFFFFF', 'in the fox fur, with white ink, exactly as at a mint with two');
    const t = text();
    const head = w.document.querySelector('[aria-label="Switch mint"]');
    ok(!/YOUR MONEY/.test(t) && !!head && head.children.length === 1 && head.textContent === 'MINIBITS',
      'YOUR MONEY is gone: the card is headed MINIBITS, the name alone', head ? head.textContent : 'no heading');
    ok(!!head && !/\bMINT\b/.test(head.textContent) && !head.querySelector('svg') && !/M3 3l8 8-8 8/.test(markup),
      'with no MINT under the name and no chevron after it', head ? head.innerHTML : 'no heading');
    ok(!!head && head.getAttribute('role') === 'button' && head.getAttribute('aria-label') === 'Switch mint'
      && /goSwitchMint/.test(String(V().goMintHeading)),
      'the name is still a labeled button that switches mints');
    {
      /* jsdom lays nothing out, so the height is read from the styles: the heading is one 26px line (it was that
       * line, 5px, and a 13px MINT line under it), and with the price line open the money card is as tall as
       * what it holds while the price line, its sibling in the same column, takes the rest, so every pixel the
       * heading gave up goes to the price line and nothing under the card moves. */
      const line = head.firstElementChild;
      const card = [...w.document.querySelectorAll('div')].find((d) => d.contains(head) && /^34px 34px 0/.test(d.style.borderRadius));
      const price = card && [...card.parentElement.children].find((d) => d !== card && d.style.flex === V().priceFlex && /isolation/.test(d.getAttribute('style')));
      ok(!!line && line.style.fontSize === '26px' && line.style.lineHeight === '1' && line.children.length === 1
        && !head.querySelector('[style*="margin-top"]') && head.style.marginBottom === '4px',
        'the heading is one 26px line, 4px above the rule: 26px tall where it was 26 + 5 + a MINT line', head.innerHTML);
      ok(!!card && !!price && V().moneyFlex === '0 0 auto' && card.style.flex === '0 0 auto' && price.style.flex === '1 1 0%'
        && card.parentElement === price.parentElement,
        'and with the price line open the card takes only its height, so the price line gets what the heading gave up',
        card ? card.style.flex + ' / ' + (price ? price.style.flex : 'no price line') : 'no card');
    }
    ok(v.homeMintName === String(A.mintName()).toUpperCase(), 'by the mint’s short name', v.homeMintName);
    ok(markup.indexOf('{{ pillLetter }}') < 0 && markup.indexOf('YOUR MONEY') < 0, 'and the mint-letter pill is no longer in the markup');
    eq(v.homeButtonsTwo, [], 'the row under it is still the one-balance row: no SWAP');
    ok(p.badge === false && !w.document.querySelector('[data-shield] ~ * [aria-label="Bitcoin"] div[style*="rgba(11, 11, 11"]'),
      'with no backup to ask about, no ! on the pill');
    A.BK_BADGE = true;
    A.setState({ routeAt: Date.now() });
    await settle();
    const pillEl = w.document.querySelector('[aria-label="Bitcoin"]');
    const bang = pillEl && [...pillEl.querySelectorAll('div')].find((d) => d.textContent === '!');
    ok(V().homePillRows[0].badge === true && !!bang && bang.style.right === '22px' && bang.style.top === '50%',
      'the backup’s ! is drawn on the bitcoin pill, where it sat on the old one', bang ? bang.getAttribute('style') : 'no !');
    A.BK_BADGE = false;
    await home(true);
    ok(V().homePillRows.every((r) => r.badge === false), 'and at a mint with two balances it is not drawn, as before');
    await home(false);
    w.document.querySelector('[aria-label="Switch mint"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    eq(A.state.screen, 'switchMint', 'a tap on the mint’s name switches mints, as at a mint with two');
    await home(false);
    w.document.querySelector('[aria-label="Bitcoin"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    eq(A.state.screen, 'history', 'and a tap on the pill opens history, as the right half of the old pill did');
  }

  // ---- 5. the card's screen: the card's mint, the bitcoin pill, the shield, SWAP only for two balances ----
  {
    const FC = (over) => Object.assign({ key: '02' + 'a1'.repeat(32), balance: 2048, count: 12, room: 52, pin: 'set', locked: false,
      hasRecord: true, setUp: true, pinSet: true, limit: 0, day: null, owner: true, ownedHere: true, resetKnown: true,
      mint: 'https://forge.example/Bitcoin', recoverable: true, mine: true, first: 4102444800, last: 4102444800, check: 'ok',
      checkedAt: 4102358400000 }, over || {});
    route = ROUTE();
    w.FoxyWallet = wallet(false);
    A.setState({ screen: 'flashcard', stack: ['home'], fc: FC(), livePrice: 64000 });
    await settle();
    let v = V();
    ok(v.fcMintShown && v.fcMintName === 'FORGE' && /FORGE/.test(text()) && !/CARD BALANCE/.test(text()),
      'the card’s screen is headed by the card’s own mint, FORGE, not the phone’s MINIBITS', v.fcMintName);
    const q = v.fcPillRows[0];
    ok(v.fcPillRows.length === 1 && q.sym === '₿' && q.big === '2,048' && /^\$\d+\.\d\d USD$/.test(q.small),
      'its pill is home’s bitcoin pill, the card’s sats big and their dollar worth under', JSON.stringify([q.big, q.small]));
    ok(!!shieldEl() && shieldEl().getAttribute('data-shield') === 'secure', 'the shield sits on the card’s money card too');
    eq(v.fcMenuItems.map((b) => b.label), ['HISTORY', 'LIMITS', 'CHANGE PIN', 'TRANSFER', 'RESET'], 'a card of today: HISTORY, LIMITS, CHANGE PIN, TRANSFER, RESET in its menu, and no RESTORE (home’s MENU has it)');
    eq(v.fcButtons, undefined, 'and no row under DEPOSIT and WITHDRAW');
    ok([undefined, null, [], ['sat']].every((u) => A.fcTwoUnits({ units: u }) === false) && A.fcTwoUnits(null) === false,
      'no card that reports one unit, or none, holds two balances');
    ok(A.fcTwoUnits({ units: ['sat', 'usd'] }) === true, 'one that reports two does');
    A.setState({ fc: FC({ units: ['sat', 'usd'] }) });
    await settle();
    v = V();
    eq(v.fcMenuItems.map((b) => b.label), ['HISTORY', 'LIMITS', 'CHANGE PIN', 'TRANSFER', 'SWAP', 'RESET'], 'a (pretend) card reporting two units: SWAP in its menu, after TRANSFER');
    ok(v.fcButtons === undefined && !w.document.querySelector('[aria-label="SWAP"]'), 'and no SWAP button on its screen');
    A.setState({ fc: FC({ hasRecord: false, mint: '' }) });
    await settle();
    ok(/CARD BALANCE/.test(text()) && !V().fcMintShown, 'a card with no mint yet keeps CARD BALANCE');
    A.setState({ fc: null });
    await settle();
    ok(/CARD BALANCE/.test(text()), 'and so does the screen before a card is tapped');
    // a card before software 1.23 reports no units, and fcShow keeps none; one of 1.23 the units the wallet sorted its pieces into (`cardUnits`)
    const src = app.slice(app.indexOf('  fcShow(card, open) {'));
    // (less any its own mint does not issue, `fcUnitsAt`: tests/flashcard-screens.js pins that)
    const at = app.slice(app.indexOf('  fcUnitsAt(card) {'));
    ok(/units: this\.fcUnitsAt\(card\),/.test(src)
       && /const list = \(W && W\.cardUnits && W\.cardUnits\(card\)\) \? W\.cardUnits\(card\)\.map\(\(x\) => x\.unit\) : null;\s*if \(!list\) return null;/.test(at),
      'a card is read with the units its software reports, and none where it reports none');
  }

  // ---- 6. one markup, drawn twice: the pill and the shield on home and on the card's screen ----------------
  {
    /* The template has no shared part, so the card's screen carries its own copy of home's pill (as `q`) and of
     * the shield. A change to one that is not made to the other is caught here. */
    const forBlock = (list) => {
      const at = markup.indexOf('<sc-for list="{{ ' + list + ' }}"');
      return at < 0 ? '' : markup.slice(at, markup.indexOf('</sc-for>', at) + 9);
    };
    const homePill = forBlock('homePillRows');
    const card = forBlock('fcPillRows').replace(/fcPillRows/, 'homePillRows').replace(/as="q"/, 'as="p"')
      .replace(/\{\{ q\./g, '{{ p.').replace(/hint-placeholder-count="\d+"/, '');
    ok(!!homePill && card === homePill.replace(/hint-placeholder-count="\d+"/, ''),
      'the card screen’s pill is home’s pill, letter for letter, but for its name');
    const shields = markup.split('data-shield="{{ shieldState }}"').length - 1;
    const one = (from) => { const a = markup.lastIndexOf('<div', markup.indexOf('data-shield=', from)); return markup.slice(a, markup.indexOf('</svg></div></div>', a)); };
    const first = markup.indexOf('data-shield=');
    ok(shields === 1 && one(0).indexOf('data-help-button') < 0 && first > markup.indexOf('data-help-button'),
      'the shield is drawn once, on the card’s screen; home has the ? in its place', String(shields));
  }

  // ---- 7. a long mint name stops short of the shield ------------------------------------------------
  {
    route = ROUTE();
    w.FoxyWallet = Object.assign(wallet(false), { mintHost: () => 'cashu-mint-of-the-northern-valley.example/Bitcoin' });
    A.setState({ screen: 'home', stack: [], walletLive: true, routeAt: Date.now() });
    await settle();
    const head = w.document.querySelector('[aria-label="Switch mint"]');
    const name = head && head.querySelector('[data-mint-name]');
    ok(!!name && name.textContent === 'CASHU-MINT-OF-THE-NORTHERN-VALLEY' && name.style.textOverflow === 'ellipsis'
      && name.style.whiteSpace === 'nowrap' && name.style.overflow === 'hidden' && head.style.padding === '0px 40px'
      && head.firstElementChild.style.maxWidth === '100%',
      'home: the name runs to an ellipsis inside a heading kept 40px clear of the shield on both sides', head ? head.getAttribute('style') : 'no heading');
    ok(!head.querySelector('svg') && head.children.length === 1 && head.firstElementChild.children.length === 1,
      'and nothing but the name shares its line');
    const fcHead = markup.slice(markup.indexOf('<sc-if value="{{ fcMintShown }}">'), markup.indexOf('{{ fcMintName }}'));
    ok(/padding:0 40px/.test(fcHead) && /data-mint-name style="max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap/.test(fcHead),
      'the card’s screen: its mint’s name does the same');
    const fcBlock = markup.slice(markup.indexOf('<sc-if value="{{ fcMintShown }}">'), markup.indexOf('</sc-if>', markup.indexOf('{{ fcMintName }}')));
    ok(!/>MINT</.test(fcBlock) && !/<svg/.test(fcBlock) && (fcBlock.match(/<div/g) || []).length === 2,
      'and is headed by the name alone, with no MINT under it and no chevron', fcBlock);
  }

  // ---- 8. CHAT at the top left of home (CARD was there), HOME at the top left of the card's screen, CARD in home's row of buttons, HISTORY in home's MENU; no pill, no snow ----
  {
    route = ROUTE();
    w.FoxyWallet = wallet(false);
    A.setState({ screen: 'home', stack: [], fc: null, open0: false, walletLive: true, routeAt: Date.now() });
    await settle();
    const q = (sel) => w.document.querySelector(sel);
    const click = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    const CARD_ICON = 'M4.6 5.5h14.8a2.1 2.1 0 0 1 2.1 2.1v8.8a2.1 2.1 0 0 1-2.1 2.1H4.6a2.1 2.1 0 0 1-2.1-2.1V7.6a2.1 2.1 0 0 1 2.1-2.1ZM2.5 10h19M6 15h4';
    const CLOCK = 'M12 7v5l3.5 2M12 3.5a8.5 8.5 0 1 0 8.5 8.5A8.5 8.5 0 0 0 12 3.5Z';
    const idBtn = q('[data-cashu-id-button]');
    ok(!!idBtn && idBtn.style.left === '22px' && idBtn.style.top === '56px' && !q('[data-chat-button]') && !q('[aria-label="History"]'),
      'home: the round button at the top left is MY ECASH ID (26o-cashu-id.js), and there is no CHAT or HISTORY button there', idBtn ? idBtn.innerHTML : 'none');
    const went = [];
    const realGo = A.goFlashcard;
    A.goFlashcard = function () { went.push([...arguments]); };
    const v = V();
    // HISTORY is the first of the menu's six buttons (the keeper, 2026-12-04), not a row
    const histRow = v.menuTiles.find((m) => m.label === 'HISTORY');
    /* The keeper, 2026-12-11: home's third button is CONTACT, which opens CONTACTS; CARD is the menu's, where CONTACTS was, and a
     * round card button sits on the money card's right, across from the ? on its left. Both open the card's screen. */
    const ctBtn = v.homeButtons.find((b) => b.label === 'CONTACT');
    const cardTile = v.menuTiles.find((m) => m.label === 'CARD');
    ok(v.homeButtons.map((b) => b.label).join() === 'SCAN,PASTE,CONTACT' && !v.menuTiles.some((m) => m.label === 'CONTACTS')
       && v.menuTiles.map((m) => m.label).indexOf('CARD') === 2 && !!cardTile && cardTile.path === CARD_ICON && cardTile.side === 'L',
      'home: SCAN, PASTE, CONTACT; the menu: CARD with the card drawing where CONTACTS was', v.homeButtons.map((b) => b.label).join() + ' / ' + v.menuTiles.map((m) => m.label).join());
    ctBtn.tap();
    await settle();
    ok(A.state.screen === 'contacts' && went.length === 0 && !A.state.menuReturn, 'CONTACT opens CONTACTS, with nothing armed to open the menu after', A.state.screen);
    A.setState({ screen: 'home', stack: [], open0: true }); await settle();
    V().menuTiles.find((m) => m.label === 'CARD').tap();
    await settle();
    ok(went.length === 1 && went[0].length === 0 && !A.state.open0, 'the menu’s CARD opens the card’s screen as home’s CARD did (`goFlashcard`, which asks for the tap), the drawer shut', JSON.stringify(went));
    A.setState({ screen: 'home', stack: [], open0: false, menuReturn: null }); await settle();
    const cardBtn = q('[data-home-card-button]'), helpBtn = q('[data-help-button]');
    ok(!!cardBtn && cardBtn.getAttribute('aria-label') === 'Card' && cardBtn.getAttribute('role') === 'button' && cardBtn.style.right === '18px' && cardBtn.style.top === '3px'
       && !!helpBtn && helpBtn.style.left === '18px' && helpBtn.style.top === '3px' && cardBtn.style.width === helpBtn.style.width && cardBtn.style.height === helpBtn.style.height
       && !!cardBtn.querySelector('path') && cardBtn.querySelector('path').getAttribute('d') === CARD_ICON,
      'the money card: the ? at its top left, the card button (aria-label Card, the card drawing) at its top right, the same size', cardBtn ? cardBtn.outerHTML.slice(0, 200) : 'none');
    // both in the menu button's and the Ecash ID button's own dark chip, their icons in the ink
    const chipOf = (b) => b && b.firstElementChild;
    const menuBtn = q('[aria-label="Menu"]');
    ok([chipOf(cardBtn), chipOf(helpBtn)].every((c) => c && c.style.background === menuBtn.style.background && c.style.border === menuBtn.style.border
         && c.style.boxShadow === menuBtn.style.boxShadow && idBtn.style.background === menuBtn.style.background)
       && [cardBtn, helpBtn].every((b) => b.querySelector('svg').getAttribute('stroke') === 'var(--ink)'),
      'the ? and the card button wear the menu and Ecash ID buttons’ dark chip, with the ink’s icon', chipOf(helpBtn) ? chipOf(helpBtn).getAttribute('style') : 'none');
    /* A home button's word (`homeButtonPx`): 20px for SCAN and PASTE, and for CONTACT on a wide phone; smaller with the width where
     * it would not fit a third of the row, so it is never cut, and the longest language's word smaller again. */
    {
      const at = (wide, label) => { Object.defineProperty(w, 'innerWidth', { value: wide, configurable: true }); return A.homeButtonPx(label); };
      const was = w.innerWidth;
      const px = (wide, label) => parseInt(at(wide, label), 10);
      const fits = (wide, n, size) => 0.78 * n * size <= (wide - 64) / 3 - 8;
      ok(at(375, 'SCAN') === '20px' && at(320, 'PASTE') === '20px' && px(402, 'CONTACT') >= 19 && px(375, 'CONTACT') < 20 && px(375, 'CONTACT') >= 16
         && fits(375, 7, px(375, 'CONTACT')) && fits(320, 7, px(320, 'CONTACT')) && px(320, 'CONTACT') <= px(375, 'CONTACT'),
        'home’s words: SCAN and PASTE 20px; CONTACT as large as fits a third of the row (402, 375 and 320 wide)',
        JSON.stringify([at(402, 'CONTACT'), at(375, 'CONTACT'), at(320, 'CONTACT')]));
      // (the words as a language says them, from a stand-in translator: only `tx` is read)
      const realI18n = w.FoxyI18n;
      w.FoxyI18n = { tx: (t) => (t === 'CONTACT' ? 'UMFOWUNELWA' : t === 'SCAN' ? 'ผู้ติดต่อ' : t) };
      ok(px(375, 'CONTACT') < px(375, 'PASTE') && fits(375, 11, px(375, 'CONTACT')) && px(375, 'SCAN') === 20,
        'a longer word (Xhosa’s UMFOWUNELWA) smaller again, and marks over letters (Thai) take no room', JSON.stringify([at(375, 'CONTACT'), at(375, 'SCAN')]));
      w.FoxyI18n = realI18n;
      Object.defineProperty(w, 'innerWidth', { value: was, configurable: true });
    }
    cardBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    ok(went.length === 2 && went[1].length === 0 && !A.state.menuReturn, 'the card button opens the card’s screen as the menu’s CARD does, nothing armed', JSON.stringify(went));
    A.goFlashcard = realGo;
    A.setState({ screen: 'home', stack: [], open0: false, menuReturn: null }); await settle();
    ok(!!histRow && histRow.path === CLOCK && !v.menuItems.some((m) => m.label === 'FOXY CARD' || m.label === 'HISTORY'),
      'HISTORY, a button with the clock, and no FOXY CARD row', v.menuItems.map((m) => m.label).join());
    ok(histRow.ringInk === v.histRingInk && histRow.ringInk2 === v.histRingInk2 && histRow.ring === v.histRing && (v.menuRing === v.histRing || v.menuRing === 'foxyRing 1.15s linear infinite'),
      'and HISTORY carries the ring the history button had, as does the menu button where the backup’s ring is not on it');
    /* The ring points at history, and history shows one mint's rows: a token waiting to be redeemed at another mint is not
     * in the list it points at, so it does not turn the ring. */
    const realWatched = w.FoxyWallet.watchedTokens;
    w.FoxyWallet.watchedTokens = () => [{ hash: 'a', mint: 'https://other.example.com', sats: 21, unit: 'sat', amount: 21 }];
    A.setState({ menuTick: Date.now() }); await settle();
    ok(V().histRingInk === 'transparent' && V().histRing === 'none', 'a token watched at another mint leaves the history ring still', V().histRingInk);
    w.FoxyWallet.watchedTokens = () => [{ hash: 'b', mint: MINT + '/', sats: 21, unit: 'sat', amount: 21 }];
    A.setState({ menuTick: Date.now() + 1 }); await settle();
    ok(V().histRingInk === '#F7931A', 'and one watched at this mint (written with a trailing slash) turns it amber', V().histRingInk);
    w.FoxyWallet.watchedTokens = realWatched;
    A.setState({ menuTick: Date.now() + 2 }); await settle();
    A.setState({ open0: true });
    await settle();
    const drawnTiles = [...w.document.querySelectorAll('[data-menu-drawer] [data-menu-tile]')];
    const firstRow = drawnTiles.find((d) => d.textContent.trim() === 'HISTORY');
    ok(!!firstRow && drawnTiles.indexOf(firstRow) === 0 && firstRow.getAttribute('data-menu-tile') === 'L',
      'drawn in the drawer, the first of the six buttons, on the left', firstRow ? firstRow.textContent : 'none');
    click(firstRow);
    await settle();
    ok(A.state.screen === 'history' && !A.state.open0, 'and it opens history, and closes the menu', A.state.screen);
    /* RESTORE LOST CARD, after HISTORY, in the menu's own row with a drawing of its own: the money of a card this phone loaded, taken back
     * if the card is lost (`fcRestoreLost`). With no card on file it says so; with cards, RESTORE CARD (the design). */
    A.setState({ screen: 'home', stack: [], open0: false });
    await settle();
    // (under SECURITY, tapped open)
    await openMenuSection(A, 'SECURITY');
    const labels = V().menuItems.map((m) => m.label);
    const rv = V().menuItems.find((m) => m.label === 'RESTORE LOST CARD');
    ok(!!rv && labels.indexOf('RESTORE LOST CARD') > labels.indexOf('SECURITY') && labels.indexOf('RESTORE LOST CARD') === labels.indexOf('RESTORE') + 1
       && /^M/.test(rv.path) && rv.path !== CARD_ICON && rv.path !== CLOCK && rv.indent === '10px'
       && V().menuItems.filter((m) => /RESTORE LOST CARD/.test(m.label)).length === 1,
      'home’s MENU has RESTORE LOST CARD under SECURITY, after RESTORE, with a drawing of its own', labels.join());
    const said = [];
    const realBlocked = A.blockedCard;
    A.blockedCard = function (kind, spec) { said.push([kind, spec]); };
    A.setState({ open0: true });
    await settle();
    const restoreRow = () => [...w.document.querySelectorAll('div')].find((d) => d.style.height === '60px' && d.style.borderRadius === '18px'
      && /RESTORE LOST CARD/.test(d.textContent));
    ok(!!restoreRow(), 'drawn as a row of the drawer, in the menu’s row style');
    click(restoreRow());
    await settle();
    ok(said.length === 1 && said[0][1].title === 'RESTORE LOST CARD' && /^This phone has set up no card whose money it can take back\./.test(said[0][1].reason)
       && A.state.screen === 'home' && !A.state.open0,
      'on a phone with no card on file: the menu closes and a card says this phone has set up no card whose money it can take back', JSON.stringify(said));
    const cardsWas = w.FoxyWallet.cardsList;
    const backWas = w.FoxyWallet.cardTakeBack;
    const nowS = Math.floor(Date.now() / 1000);
    // a card locked for two days, one unlocked and empty, and one unlocked with money (listed last: ready rows come first)
    const K = (end) => '02' + 'ab'.repeat(30) + end;
    w.FoxyWallet.cardsList = () => [
      { key: K('c2c9'), unit: 'sat', amount: 0, sats: 0, date: nowS + 2 * 86400 - 60, first: nowS + 2 * 86400 - 60, due: false, takenBack: 0 },
      { key: K('f909'), unit: 'sat', amount: 0, sats: 0, date: 0, first: 0, due: false, takenBack: 0 },
      { key: K('35d8'), unit: 'usd', amount: 75, sats: 0, date: nowS - 60, first: nowS - 60, due: true, takenBack: 0 },
    ];
    let takenBack = '';
    // (the stand-in wallet has no balance or history to read again after the take-back: those reads are stood in for here)
    const reads = [A.refreshBalance, A.loadHistory, A.settleAnimate];
    A.refreshBalance = () => Promise.resolve();
    A.loadHistory = () => Promise.resolve();
    A.settleAnimate = () => {};
    w.FoxyWallet.cardTakeBack = (key) => { takenBack = key; return Promise.resolve({ unit: 'usd', amount: 75, sats: 0, hash: '', later: 0 }); };
    A.setState({ open0: true });
    await settle();
    click(restoreRow());
    await settle();
    const screenEl = q('[data-template="restore"]');
    const text = screenEl ? screenEl.textContent : '';
    ok(said.length === 1 && A.state.screen === 'fcRestore' && !A.state.fc && A.state.stack.join() === 'home' && !A.state.open0 && !!screenEl
       && /RESTORE CARD/.test(text) && /You can reclaim the money on a card once it is unlocked\./.test(text) && /CARDS TIED TO YOUR PHONE/.test(text),
      'with a card on file: RESTORE CARD opens over home, with its title, its line and CARDS TIED TO YOUR PHONE', JSON.stringify([A.state.screen, A.state.stack]));
    const rowEls = [...w.document.querySelectorAll('[data-restore-row]')];
    eq(rowEls.map((d) => d.getAttribute('data-restore-row') + ': ' + d.textContent),
      ['ready: CARD ··35D8$ 0.75 when last seenReadyTo Restore', 'still: CARD ··C2C9Empty when last seenUnlocks in2 Days', 'still: CARD ··F909Empty when last seenNothingTo Restore'],
      'its rows: the ready one first on the fur with a chevron, then the locked one, then the empty one');
    ok(rowEls[0].className.indexOf('fxShine') >= 0 && !!rowEls[0].querySelector('svg') && !rowEls[1].querySelector('svg') && !rowEls[2].querySelector('svg')
       && rowEls[1].getAttribute('role') === null && rowEls[2].getAttribute('role') === null,
      'only the ready row is a button, on the fur, with a chevron');
    const note = q('[data-restore-note]');
    ok(!!note && note.textContent === 'You can only restore money your card had the last time you connected it to this phone.'
       && note.style.textAlign === 'center' && note.style.fontSize === '17px' && note.previousElementSibling === rowEls[2],
      'under the list, centred and grey: what can be restored', note ? note.textContent : 'none');
    click(rowEls[1]);
    click(rowEls[2]);
    await settle();
    ok(A.state.screen === 'fcRestore' && !takenBack && said.length === 1, 'a locked row and an empty one do nothing when pressed', A.state.screen);
    click(rowEls[0]);
    await settle();
    ok(takenBack === K('35d8') && A.state.screen === 'paid' && A.state.paidSays === 'RESTORED' && A.state.paidUnit === 'usd' && A.state.paidAmount === 75,
      'the ready row takes its card back and ends on the success screen: RESTORED', JSON.stringify([A.state.screen, A.state.paidSays, takenBack.slice(-4)]));
    const paidText = (q('#dc-root') || w.document.body).textContent;
    ok(/RESTORED/.test(paidText) && /ADDED TO/.test(paidText) && /DOLLARS/.test(paidText), 'drawn as the app’s success screen: RESTORED, ADDED TO DOLLARS');
    V().dismissPaid();
    await wait(600);
    await settle();
    ok(A.state.screen === 'home' && A.state.stack.length === 0, 'and dismissed, it is home', JSON.stringify([A.state.screen, A.state.stack]));
    w.FoxyWallet.cardsList = cardsWas;
    w.FoxyWallet.cardTakeBack = backWas;
    [A.refreshBalance, A.loadHistory, A.settleAnimate] = reads;
    A.blockedCard = realBlocked;
    A.setState({ screen: 'home', stack: [], fc: null, open0: false });
    await settle();
    // the card's screen: HOME at the top left goes home
    A.setState({ screen: 'flashcard', stack: ['home'], fc: null, open0: false });
    await settle();
    const homeBtn = q('[aria-label="Home"]');
    ok(!!homeBtn && homeBtn.style.left === '22px' && homeBtn.style.top === '56px' && homeBtn.style.visibility !== 'hidden' && !q('[aria-label="This card’s history"]'),
      'the card’s screen: the round button at the top left is HOME, shown before any card is read', homeBtn ? homeBtn.getAttribute('style') : 'none');
    click(homeBtn);
    await settle();
    ok(A.state.screen === 'home' && !A.state.fc && A.state.stack.length === 0, 'and HOME is home', A.state.screen);
    ok(markup.indexOf('pageTabs') < 0 && markup.indexOf('data-page-tab') < 0 && markup.indexOf('fcMemo') < 0 && markup.indexOf('fcCardTap') < 0,
      'the HOME | CARD pill, the “As read” line and the pressable card picture are gone from the markup');
    ok(markup.indexOf('swipeDot') < 0 && markup.indexOf('Swipe left for your card') < 0, 'the dots and the swipe hint are gone from both screens');
    ok(markup.indexOf('data-snow-cap') < 0 && !/foxySnow(Drape|Pile|Clump)/.test(markup + app),
      'no snow settles on the money card or on the card’s picture any more');
  }

  // ---- 9. a mint switched to at once: CONNECTING TO it until it answers, NOT ANSWERING if it will not --------------
  {
    const said = () => (pillEl() ? pillEl().textContent.trim() : '');
    let pend = { url: 'https://forge.flashapp.me', host: 'forge.flashapp.me', since: Date.now(), noKeys: false, failed: '' };
    const withPending = async (r) => {
      route = r;
      await home(false);
      w.FoxyWallet.connectPending = () => pend;
      A.setState({ routeAt: Date.now() });
      await settle();
    };
    await withPending(ROUTE());
    let v = V();
    ok(v.shieldState === 'mint' && v.shieldLabel === 'CONNECTING TO FORGE.FLASHAPP.ME' && v.shieldBg === 'var(--frost-chip)' && v.shieldMark === '',
      'Tor up and a mint not answered yet: CONNECTING TO it, in the securing look', JSON.stringify([v.shieldState, v.shieldLabel, v.shieldBg]));
    ok(pillEl().getAttribute('data-route') === 'mint' && said() === 'CONNECTING', 'and the pill says CONNECTING', said());
    pillEl().dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    const card = A._blockedEl ? A._blockedEl.textContent : '';
    ok(/CONNECTING TO FORGE\.FLASHAPP\.ME/.test(card) && /waits until it answers/.test(card) && /locked to this phone/.test(card),
      'its tap says what is on screen and what waits for the mint', card.slice(0, 200));
    if (A._blockedEl) { A._blockedEl.remove(); A._blockedEl = null; A._blockedKind = null; }
    // with no keys on file there is nothing to check a tap's ecash by, and the card does not promise it
    pend = Object.assign({}, pend, { noKeys: true });
    await withPending(ROUTE());
    pillEl().dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    const cardNoKeys = A._blockedEl ? A._blockedEl.textContent : '';
    ok(/waits until it answers/.test(cardNoKeys) && !/locked to this phone/.test(cardNoKeys),
      'at a mint with no keys on file the card does not say a tap can still be taken', cardNoKeys.slice(0, 240));
    if (A._blockedEl) { A._blockedEl.remove(); A._blockedEl = null; A._blockedKind = null; }
    pend = Object.assign({}, pend, { noKeys: false });
    // over a VPN the same; over no network, or with IP EXPOSED, the route's own state comes first
    await withPending(ROUTE({ tor: 'connecting', progress: 0, unprotected: true, vpn: true }));
    ok(V().shieldState === 'mint', 'through a tunnel as well', V().shieldState);
    await withPending(ROUTE({ tor: 'connecting', progress: 0, unprotected: true }));
    ok(V().shieldState === 'exposed', 'IP EXPOSED is never quietened by it', V().shieldState);
    await withPending(ROUTE({ network: 'none' }));
    ok(V().shieldState === 'offline', 'and with no network the shield says OFFLINE, not the mint', V().shieldState);
    await withPending(ROUTE({ tor: 'connecting', progress: 40, everUp: false }));
    ok(V().shieldState === 'securing', 'nor while Tor is still on its way', V().shieldState);
    // one that will not answer
    pend = Object.assign({}, pend, { failed: 'forge.flashapp.me did not answer within 30s.' });
    await withPending(ROUTE());
    v = V();
    ok(v.shieldState === 'mintDown' && v.shieldLabel === 'FORGE.FLASHAPP.ME IS NOT ANSWERING' && v.shieldBg === '#E6D8A8'
      && v.shieldMark === 'M12 8v4.6M12 15.8h.01' && said() === 'MINT NOT ANSWERING',
      'a mint that did not answer: NOT ANSWERING, and the pill says MINT NOT ANSWERING', JSON.stringify([v.shieldState, v.shieldLabel, said()]));
    pillEl().dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    const card2 = A._blockedEl ? A._blockedEl.textContent : '';
    ok(/IS NOT ANSWERING/.test(card2) && /keeps asking/.test(card2) && /did not answer within 30s/.test(card2), 'and its tap says why', card2.slice(0, 240));
    if (A._blockedEl) { A._blockedEl.remove(); A._blockedEl = null; A._blockedKind = null; }
    // answered: the shield is Tor's again
    pend = null;
    A.setState({ routeAt: Date.now() });
    await settle();
    ok(V().shieldState === 'secure' && Object.values(PILL_WORD).indexOf(said()) < 0, 'once it answers the pill clears to the price', said());
    delete w.FoxyWallet.connectPending;
  }

  // ---- 10. SWITCH MINT's row, as drawn, switches at once: the row's own tap reaches the wallet's `switchTo` ------------
  {
    route = ROUTE();
    await home(false);
    const W = w.FoxyWallet;
    const asked = [];
    W.switchTo = (url) => { asked.push(['switchTo', url]); W.mintUrl = url; return Promise.resolve({ name: 'mint.macadamia.cash', pending: true, gen: 7 }); };
    W.connect = (url, a, b, opts) => { asked.push(['connect', url, opts]); return new Promise(() => {}); };
    W.mintUsedBefore = () => true;
    const reads = [A.refreshBalance, A.loadHistory];
    A.refreshBalance = () => {}; A.loadHistory = () => {};
    A.setState({ screen: 'switchMint', stack: ['home'], trStep: '', tillPick: false, fcPick: false, mintReturn: '' });
    await settle();
    const row = (V().mintRows || []).find((r) => /macadamia/.test(r.host));
    ok(!!row && !row.here, 'SWITCH MINT draws a row for another mint', JSON.stringify((V().mintRows || []).map((r) => r.host)));
    if (row) row.tap();
    await wait(0); await wait(0);
    ok(asked.length === 1 && asked[0][0] === 'switchTo' && /macadamia/.test(asked[0][1]),
      'its tap asks the wallet to switch at once (`switchTo`), never a connect that waits', JSON.stringify(asked));
    await settle();
    ok(A.state.screen === 'home' && !A.state.switchBusy && !A.state.mintBusy, 'and the list closes at once, home drawn',
      JSON.stringify([A.state.screen, A.state.switchBusy, A.state.mintBusy]));
    [A.refreshBalance, A.loadHistory] = reads;
    delete W.switchTo; delete W.connect; W.mintUrl = MINT;
  }

  const real = errors.filter((e) => !/Not implemented|navigation/i.test(e));
  ok(real.length === 0, 'no errors in the page', real.slice(0, 3).join(' | '));
  console.log('\n' + (failed ? passed + ' passed, ' + failed + ' failed' : 'all ' + passed + ' home shield checks pass'));
  process.exit(failed ? 1 : 0);
})();

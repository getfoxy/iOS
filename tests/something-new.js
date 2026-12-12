'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* something-new.js — SOMETHING NEW (build/wallet/08s-something-new.js, build/app/26x-something-new.js, Foxy/Notify).
 *
 *     node tests/something-new.js
 *
 *   1  the switch: the first home screen's one ask ('first'), asked once whatever comes of it; on, refused, off; a turn-off
 *      owed is sent again; the page follows the phone's word
 *   2  the background run (the phone never starts one while off): nothing outstanding, no mint is asked and nothing is found (no
 *      notification); an invoice paid and not collected is found; one still unpaid is not; a deposit on chain is found; a
 *      mint that answers 429 is not asked again in the run (no retry storm), and the other mint still is; only mint
 *      questions and the reply lookup leave the page; it only looks, never collects (M4); a route change is not taken in
 *      while it looks (M4); a hanging reply lookup keeps the mints' findings (M2); one invoice, one key (L6)
 *   3  SETTINGS: SOMETHING NEW with its line under it, off by default; on refused by iOS says how to allow it; off turns off
 *   4  the first home screen: the ask once, never over a card, the menu, the lock or a till, and never twice; the screen checked
 *      again right before iOS's sheet (L3)
 *   5  the next day's listen named to the phone for the look at the Ecash ID's inbox: the IDs and days the inbox really asks
 *      then (M1), and tests/fixtures/something-new-next.json, which FoxyTests/CashuIDPeekTests.swift builds the REQs from
 *
 * What runs, through the calls above: the wallet's newLoad and newSave (every switch), newOutstanding (with _newOutstanding, its
 * suite door), newLook and newLooking (_newLooking; every run), cidIdsNext (_cidIdsNext; every listen while on),
 * NEW_KEY, NEW_ASK_MS and NEW_ASKS_PER_MINT; the page's newRow,
 * newToggle and newPaint (the SETTINGS row and its taps).
 *
 * The real wallet over a stand-in phone, and the real page over a stand-in wallet (as tests/remind.js). Run
 * `python3 tools/pack-index.py` first: this reads build/foxy-app.js. */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { loadReal, openMenuSection } = require('./harness');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 120000).unref();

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

// ---- the stand-in wallet ------------------------------------------------------------------------
const MINT = 'https://forge.example.com';
const PRICE = 80000;
const REAL = loadReal().W;
// two signed IDs (version 2), each from the words of a phone of harness.js's; and Alice's as version 1, unsigned
const seedOfWords = (words) => require('crypto').pbkdf2Sync(Buffer.from(words, 'utf8'), Buffer.from('mnemonic', 'utf8'), 2048, 64, 'sha512');
const KEYS_ALICE = require('./harness').cashuIdKeys(seedOfWords('legal winner thank year wave sausage worth useful legal winner thank yellow'));
const KEYS_MINE = require('./harness').cashuIdKeys(seedOfWords(require('./harness').PHONE_WORDS));
const ID_ALICE = REAL._cashuIdEncode(KEYS_ALICE.id, KEYS_ALICE.nostr, KEYS_ALICE.sig);
const ID_MINE = REAL._cashuIdEncode(KEYS_MINE.id, KEYS_MINE.nostr, KEYS_MINE.sig);
const ID_ALICE_V1 = REAL._cashuIdEncode(KEYS_ALICE.id, KEYS_ALICE.nostr);

function stubWallet() {
  const calls = { shares: [], shown: 0, adds: [], pays: [], listens: 0 };
  const book = [];
  const W = {
    connected: true, mintUrl: MINT,
    mintHost() { return String(W.mintUrl).replace(/^https?:\/\//, ''); },
    mints: () => [MINT],
    qr: (text) => 'data:image/svg+xml;stub,' + encodeURIComponent(String(text).slice(0, 24)),
    classify: (t) => REAL.classify(t),
    tagsFor: () => ({}), tag() {}, backedUp: () => true,
    pinIsSet: () => false, faceLock: () => false, screenLocked: () => false, secureChoice: () => 'none',
    reason: (e) => String((e && e.message) || e),
    unitName: (u) => String(u).toUpperCase(),
    balances: () => [{ unit: 'sat', amount: 50000, mint: MINT }],
    balanceAt: () => 50000, balanceSats: () => Promise.resolve(50000), balanceOf: (u) => (u === 'usd' ? 0 : 50000),
    rate: () => Promise.resolve(PRICE), agreedRate: () => Promise.resolve(PRICE),
    transactions: () => Promise.resolve([]),
    book: () => book.slice(), remember() {},
    listen() { return () => {}; },
    privacy: () => ({ tor: 'up', progress: 100, everUp: true, unprotected: false, offline: false, network: 'wifi', orbot: 'none', vpn: false }),
    mintUnits: () => ['sat'], twoUnits: () => false, walletChoice: () => ({ hold: '' }), heldIn: () => 0, recoveringIn: () => 0,
    primeLocks: () => Promise.resolve(1), openInbox: () => Promise.reject(new Error('no inbox here')), closeInbox() {},
    watch: () => () => {}, warm: () => Promise.resolve(true), defaultRail: () => 'LIGHTNING',
    lastToken: () => ({}), clearLastToken() {}, pendingMelts: () => [], splitPending: () => null,
    stopPreview() {}, notify() {},
    share(text) { calls.shares.push(String(text)); return true; },
    // ---- the Ecash ID's contract (build/wallet/21c-cashu-id.js) ----
    cashuIdMine: () => Promise.resolve({ text: ID_MINE, id: REAL.cashuIdDecode(ID_MINE).id, nostr: REAL.cashuIdDecode(ID_MINE).nostr }),
    cashuIdShown() { calls.shown += 1; return Promise.resolve(1); },
    cashuIdListen() { calls.listens += 1; return Promise.resolve(1); },
    cashuIdDeliver: () => Promise.resolve(0),
    cashuIdLockSeconds: () => 30 * 86400,
    cashuIdCheck(text) {
      const r = REAL.cashuIdDecode(text);
      if (!r) return Promise.reject(new Error(REAL.cashuIdProblem(text)));
      const known = book.find((c) => c.cid && c.cid.id === r.id);
      return Promise.resolve({ id: r.id, nostr: r.nostr, text, own: text === ID_MINE, name: known ? known.name : '' });
    },
    cashuIdAdd(text, name) {
      calls.adds.push([text, name]);
      const r = REAL.cashuIdDecode(text);
      const at = book.findIndex((c) => c.cid && c.cid.id === r.id);
      const row = { handle: text, name, at: Date.now(), cid: r };
      if (at >= 0) book[at] = row; else book.unshift(row);
      return Promise.resolve(row);
    },
    cashuIdPay(who, amount, opts) { calls.pays.push({ who, amount, opts }); return Promise.resolve({ hash: 'cid-h1', token: 'cashuB', sent: true, name: opts && opts.name }); },
  };
  W.calls = calls;
  return W;
}

async function settle() { for (let i = 0; i < 8; i++) await wait(15); }

// ---- the wallet over a stand-in phone -------------------------------------------------------------------------------
const MINT_A = 'https://mint-a.example.com';
const MINT_B = 'https://mint-b.example.com';
function realWith(o) {
  const asked = [];
  const ctx = loadReal({
    storage: o.storage || {},
    bridge: (w, m) => {
      const said = (text, err) => setTimeout(() => w.FoxyWallet._scanResult(m.id, text, err || null), 0);
      if (m.action === 'somethingNew') {
        asked.push({ action: m.action, op: m.op });
        const a = typeof o.phone === 'function' ? o.phone(m) : o.phone;
        return said(a === null ? '' : a, a === null ? 'the bridge was busy' : null);
      }
      if (m.action === 'mintRequest') {
        asked.push({ action: m.action, url: m.url, method: m.method });
        const r = o.mint ? o.mint(m) : { status: 200, body: {} };
        if (r === 'hang') return;
        return setTimeout(() => said(r.status + '\n' + JSON.stringify(r.body || {})), r.wait || 0);
      }
      if (m.action === 'problemReport') {
        asked.push({ action: m.action, op: m.op });
        if (o.reply === 'hang') return;
        // (the merge) a stand-in for the phone's answer: what HelpTeam.swift hands the page (a checked team message as `team`)
        if (typeof o.reply === 'function') return said(o.reply(m));
        return said('', 'none');
      }
      // every other message is the page's own business (the store, the log), not something that leaves the phone
      if (o.other) o.other(m, said);
    },
  });
  if (o.state) ctx.storage.setItem('foxy.new', JSON.stringify(o.state));
  return { W: ctx.W, asked, ctx, store: () => JSON.parse(ctx.storage.getItem('foxy.new') || 'null') };
}
const quote = (id, mint, extra) => Object.assign({ quote: id, mint, amount: 100, at: Date.now() - 60000, expiry: Math.floor(Date.now() / 1000) + 3600 }, extra || {});

// ---- the page over a stand-in wallet ----------------------------------------------------------------------------------
function newStub(o) {
  const W = stubWallet();
  const said = { first: 0, on: 0, off: 0, settle: 0, settings: 0 };
  let on = !!o.on;
  W.calls.said = said;
  W.openSettings = () => { said.settings += 1; };
  W.newView = () => ({ on, phone: o.phone !== false });
  W.newFirstAsk = () => { said.first += 1; on = o.grant !== false; return Promise.resolve(on ? 'on' : 'off'); };
  W.newSettle = () => { said.settle += 1; return Promise.resolve(on); };
  W.newTurnOn = () => { said.on += 1; on = o.grant !== false; return Promise.resolve(on ? 'on' : 'refused'); };
  W.newTurnOff = () => { said.off += 1; on = false; return Promise.resolve('off'); };
  return W;
}

(async () => {
  // ---- 1: the switch ----
  {
    let r = realWith({ phone: 'ok' });
    ok(JSON.stringify(r.W.newView()) === '{"on":false,"phone":true}', 'off by default', JSON.stringify(r.W.newView()));
    ok((await r.W.newFirstAsk()) === 'on' && r.asked.length === 1 && r.asked[0].op === 'first', 'the first home screen: the phone asked once ("first"), a yes turns it on');
    ok(JSON.stringify(r.store()) === '{"on":true,"asked":true,"owed":false}', 'kept on and asked', JSON.stringify(r.store()));
    ok((await r.W.newFirstAsk()) === 'done' && r.asked.length === 1, 'never asked by itself again');

    r = realWith({ phone: 'refused' });
    ok((await r.W.newFirstAsk()) === 'off' && r.W.newView().on === false, 'a no: off');
    ok((await r.W.newFirstAsk()) === 'done' && r.asked.length === 1, 'and never asked by itself again');

    r = realWith({ phone: 'skip' });
    ok((await r.W.newFirstAsk()) === 'off' && r.W.newView().on === false && r.store().asked === true, 'notifications already allowed (the reminder): left off, asked', JSON.stringify(r.store()));

    r = realWith({ phone: null });
    ok((await r.W.newFirstAsk()) === 'off' && r.store().asked === true, 'the phone not answering: off, and still never asked again');

    r = realWith({ phone: (m) => (m.op === 'on' ? 'refused' : 'ok') });
    ok((await r.W.newTurnOn()) === 'refused' && r.W.newView().on === false, 'the switch on, refused in iOS\'s Settings: refused, off');
    r = realWith({ phone: 'ok' });
    ok((await r.W.newTurnOn()) === 'on' && r.W.newView().on === true && r.asked[0].op === 'on', 'the switch on: on');
    ok((await r.W.newTurnOff()) === 'off' && r.W.newView().on === false && r.asked[1].op === 'off', 'the switch off: off, and the phone told');

    let fail = true;
    r = realWith({ phone: (m) => (m.op === 'off' && fail ? null : m.op === 'status' ? 'off' : 'ok') });
    await r.W.newTurnOn();
    await r.W.newTurnOff();
    ok(r.store().on === false && r.store().owed === true, 'a turn-off the phone did not hear is owed', JSON.stringify(r.store()));
    fail = false;
    const n = r.asked.length;
    await r.W.newSettle();
    ok(r.asked.length === n + 1 && r.asked[n].op === 'off' && r.store().owed === false, 'the next home screen sends it again, once', JSON.stringify(r.asked.slice(n)));

    r = realWith({ phone: (m) => (m.op === 'status' ? 'on' : 'ok'), state: { on: false, asked: true, owed: false } });
    ok((await r.W.newSettle()) === true && r.W.newView().on === true, 'the page\'s switch follows the phone\'s word');
  }

  // ---- 2: the background run ----
  {
    // (off, the phone never starts a run: SomethingNewTests `testOffByDefaultAndNeverRunsWhenOff`)
    const on = { on: true, asked: true, owed: false };
    let r = realWith({ phone: 'ok', state: on });
    let out = await r.W.newBackground({ ms: 20000 });
    ok(out.found.length === 0 && !r.asked.some((a) => a.action === 'mintRequest'), 'nothing outstanding: no mint is asked, nothing is found (no notification)', JSON.stringify(r.asked));

    r = realWith({
      phone: 'ok', state: on,
      storage: { 'foxy.cashu.quotes': JSON.stringify([quote('q-paid', MINT_A), quote('q-unpaid', MINT_A), quote('q-old', MINT_A, { expiry: Math.floor(Date.now() / 1000) - 7200 }),
        quote('q-till', MINT_A, { lockPub: '02' + 'ab'.repeat(32) })]) },
      mint: (m) => ({ status: 200, body: { quote: m.url.split('/').pop(), state: /q-paid/.test(m.url) ? 'PAID' : 'UNPAID', request: 'lnbc1', amount: 100, unit: 'sat' } }),
    });
    out = await r.W.newBackground({ ms: 20000 });
    const urls = r.asked.filter((a) => a.action === 'mintRequest').map((a) => a.url);
    ok(out.found.indexOf('q:q-paid') >= 0 && out.found.length === 1, 'an invoice paid and not collected is found, and only it', JSON.stringify(out));
    ok(urls.length === 2 && urls.every((u) => u.indexOf(MINT_A + '/v1/mint/quote/bolt11/') === 0 && r.asked.find((a) => a.url === u).method === 'GET'), 'only what is outstanding is asked: no expired invoice, no till\'s', JSON.stringify(urls));
    // (Build 34, wake-collect: the one thing it collects is an invoice made ready with it; none here, so none collected)
    ok(out.collected === 0 && out.quotes === 1 && Object.keys(out).sort().join() === 'checks,collected,cut,found,quotes',
      'it answers what it found, the paid invoices it saw, and nothing collected with nothing made ready', JSON.stringify(out));

    // a mint that answers 429: not asked again in the run; the other mint still is
    r = realWith({
      phone: 'ok', state: on,
      storage: { 'foxy.cashu.quotes': JSON.stringify([quote('a1', MINT_A), quote('a2', MINT_A), quote('a3', MINT_A), quote('b1', MINT_B)]) },
      mint: (m) => (m.url.indexOf(MINT_A) === 0 ? { status: 429, body: { detail: 'Rate limit exceeded.' } }
        : { status: 200, body: { quote: 'b1', state: 'PAID', request: 'lnbc1', amount: 100, unit: 'sat' } }),
    });
    r.W._busyPauseMs = 0;
    out = await r.W.newBackground({ ms: 20000 });
    const toA = r.asked.filter((a) => a.action === 'mintRequest' && a.url.indexOf(MINT_A) === 0).length;
    ok(toA === 1, 'a 429: that mint is asked nothing more this run, not even once more on another circuit', String(toA));
    ok(out.found.indexOf('q:b1') >= 0, 'and the other mint is still asked', JSON.stringify(out.found));

    // a mint that does not answer: the run still answers within its time, cut
    r = realWith({ phone: 'ok', state: on, storage: { 'foxy.cashu.quotes': JSON.stringify([quote('h1', MINT_A)]) }, mint: () => 'hang' });
    const t0 = Date.now();
    out = await r.W.newBackground({ ms: 2500 });
    ok(Date.now() - t0 < 4000 && out.found.length === 0, 'a mint that never answers: the run answers in its time', (Date.now() - t0) + ' ms');

    // on chain: a deposit confirmed and not taken
    r = realWith({
      phone: 'ok', state: on,
      storage: { 'foxy.cashu.onchain': JSON.stringify([{ quote: 'oc1', mint: MINT_A, address: 'bc1qxyz', at: Date.now() - 3600000 }]) },
      mint: () => ({ status: 200, body: { quote: 'oc1', request: 'bc1qxyz', unit: 'sat', amount_paid: 5000, amount_issued: 0 } }),
    });
    out = await r.W.newBackground({ ms: 20000 });
    ok(out.found.indexOf('o:oc1:5000') >= 0, 'a deposit on chain confirmed and not taken is found', JSON.stringify(out) + ' ' + JSON.stringify(r.asked));

    // it only looks (review M4): asked to collect, it still collects nothing, and none of the open-time steps run
    r = realWith({ phone: 'ok', state: on, storage: { 'foxy.cashu.quotes': JSON.stringify([quote('q-paid', MINT_A)]) },
      mint: () => ({ status: 200, body: { quote: 'q-paid', state: 'PAID', request: 'lnbc1', amount: 100, unit: 'sat' } }) });
    const steps = [];
    r.W.sweepQuotes = () => { steps.push('invoices'); return Promise.resolve([]); };
    r.W.onchainClaim = () => { steps.push('on chain'); return Promise.resolve(null); };
    r.W.onchainClaimAway = () => { steps.push('on chain away'); return Promise.resolve(null); };
    r.W.sweepMelts = () => { steps.push('own payments'); return Promise.resolve([]); };
    r.W.claimUnclaimed = () => { steps.push('kept payments'); return Promise.resolve([]); };
    r.W.cashuIdListen = () => { steps.push('ecash id'); return Promise.resolve(0); };
    out = await r.W.newBackground({ ms: 20000, collect: true });
    ok(steps.length === 0 && out.collected === 0 && !r.asked.some((a) => a.action === 'cashuIdInboxOpen'),
      'nothing else is collected, claimed or swept, even asked to (review M4; only an invoice made ready is, tests/wake-collect.js)', steps.join(',') + ' ' + JSON.stringify(out));
    ok(r.asked.filter((a) => a.action === 'mintRequest').every((a) => a.method === 'GET'), 'every question to a mint is a GET');

    // the background look: a route change the phone reports is not taken in while it runs, and is after (review M4)
    r = realWith({ phone: 'ok', state: on, storage: { 'foxy.cashu.quotes': JSON.stringify([quote('q-slow', MINT_A)]) },
      mint: () => ({ status: 200, wait: 300, body: { quote: 'q-slow', state: 'UNPAID', request: 'lnbc1', amount: 100, unit: 'sat' } }) });
    const heard = [];
    r.W.onPrivacy((p) => heard.push(p.tor));
    const torBefore = r.W.privacy().tor;
    const running = r.W.newBackground({ ms: 20000 });
    await wait(50);
    ok(r.W._newLooking() === true, 'while it looks, the page is in its background look');
    r.W._privacy({ tor: 'up', progress: 100, everUp: true, network: 'wifi' });
    ok(r.W.privacy().tor === torBefore && heard.length === 0, 'a route change during the look is not taken in: nothing of the page\'s own starts behind it', r.W.privacy().tor + ' ' + heard.join(','));
    await running;
    ok(r.W._newLooking() === false, 'and the look ends with the run');
    r.W._privacy({ tor: 'up', progress: 100, everUp: true, network: 'wifi' });
    ok(r.W.privacy().tor === 'up' && heard.length === 1, 'after the run, the route the phone tells is taken in as always', r.W.privacy().tor);

    // a slow reply lookup never takes away what the mints said (review M2; the reviewer's probe, rv-notify/probe/reply-hang.js)
    {
      const nowS = Math.floor(Date.now() / 1000);
      r = realWith({
        phone: 'ok', state: on,
        storage: {
          'foxy.cashu.quotes': JSON.stringify([quote('q-paid', MINT_A)]),
          'foxy.problems': JSON.stringify([{ c: 'FX-7K3M9Q', t: nowS - 3600, k: 'ab'.repeat(32) }]),
        },
        mint: () => ({ status: 200, wait: 50, body: { quote: 'q-paid', state: 'PAID', request: 'lnbc1', amount: 100, unit: 'sat' } }),
        reply: 'hang',
      });
      const t2 = Date.now();
      out = await r.W.newBackground({ ms: 8000 });
      const took = Date.now() - t2;
      ok(r.asked.some((a) => a.action === 'problemReport') && took <= 8000 && out.found.indexOf('q:q-paid') >= 0 && out.cut === true,
        'a reply lookup left hanging: the run answers within its 8 s with the paid invoice still found, and says cut', took + ' ms ' + JSON.stringify(out));
    }

    // (the merge) a team message found in a case's thread (b34/chat-help) is told once by its number: a second message is a
    // second finding, the same one again none
    {
      const nowS = Math.floor(Date.now() / 1000);
      let n = 1;
      const CODE = 'FX-7K3M9Q';
      r = realWith({
        phone: 'ok', state: on,
        storage: { 'foxy.problems': JSON.stringify([{ c: CODE, t: nowS - 3600, k: 'ab'.repeat(32) }]) },
        reply: () => JSON.stringify({ r: '', d: '', team: JSON.stringify({ v: 1, case: CODE, n, text: 'Hi, this is the Foxy team.' }) }),
      });
      const f1 = (await r.W.newBackground({ ms: 20000 })).found;
      r.ctx.storage.removeItem('foxy.problems.asked');
      n = 2;
      const f2 = (await r.W.newBackground({ ms: 20000 })).found;
      ok(JSON.stringify(f1) === JSON.stringify(['c:' + CODE + ':0:n1']) && JSON.stringify(f2) === JSON.stringify(['c:' + CODE + ':0:n2']),
        'a team message is a finding by its number: the second message is told too', JSON.stringify([f1, f2]));
    }

    // one invoice is one finding, run after run (review L6): the same key each time, and no second kind of key for it
    r = realWith({ phone: 'ok', state: on, storage: { 'foxy.cashu.quotes': JSON.stringify([quote('q-twice', MINT_A)]) },
      mint: () => ({ status: 200, body: { quote: 'q-twice', state: 'PAID', request: 'lnbc1', amount: 100, unit: 'sat' } }) });
    const first = (await r.W.newBackground({ ms: 20000 })).found;
    const second = (await r.W.newBackground({ ms: 20000, collect: true })).found;
    ok(JSON.stringify(first) === '["q:q-twice"]' && JSON.stringify(second) === '["q:q-twice"]', 'one invoice: the same one key in every run (the phone tells a key once)', JSON.stringify([first, second]));

    // nothing leaves the page but mint questions and the reply lookup
    const leaving = r.asked.map((a) => a.action).filter((a) => a !== 'mintRequest' && a !== 'problemReport');
    ok(leaving.length === 0, 'nothing else leaves the page in a run', leaving.join(','));
  }

  // ---- 5: the next day's listen, for the look at the Ecash ID's inbox (review M1) ----
  {
    const DAY_MS = 86400000;
    const today = Math.floor(Date.now() / DAY_MS);
    const opened = [];
    const ctx = loadReal({
      storage: {
        'foxy.new': JSON.stringify({ on: true, asked: true, owed: false }),
        'foxy.cid.shown': String(Date.now() - 40 * DAY_MS),
        'foxy.cid.heard': JSON.stringify(today - 5),
        'foxy.cid.ids': JSON.stringify({ v: 1, next: 3, rd: 0, rows: { 1: { h: today - 1, s: Date.now() - 2 * DAY_MS }, 2: { h: today - 3 } } }),
      },
      bridge: (w, m) => {
        const said = (text, err) => setTimeout(() => w.FoxyWallet._scanResult(m.id, text, err || null), 0);
        if (m.action === 'cashuIdInboxOpen') { opened.push(m); return said('1'); }
        if (m.action === 'cashuIdInboxClose') return said('ok');
        return said('', 'not in this test');
      },
    });
    const W = ctx.W;
    await W.cashuIdListen();
    const body = opened[0] || {};
    const heardNow = JSON.parse(ctx.storage.getItem('foxy.cid.heard') || '0');
    const real = W._cashuIdListenPlan(Date.now() + DAY_MS).ids;
    ok(Array.isArray(body.next) && body.next.length > 0, 'with SOMETHING NEW on, the listen names the next day\'s IDs to the phone (`next`)', JSON.stringify(body));
    ok(heardNow === today && JSON.stringify(body.next) === JSON.stringify(real),
      'and they are the very IDs and days the inbox asks the next day, by its own rules (cidIdsPlan, cidIdsOldest), once this listen is heard',
      JSON.stringify({ heardNow, today, next: body.next, real }));
    ok((body.next || []).every((x) => x[1] === today + 1), 'every ID heard today is asked from the next day on, one day each (h + 1)', JSON.stringify(body.next));
    // the fixture the Swift side builds the inbox's REQs from (FoxyTests/CashuIDPeekTests.swift): this code's output, by day offset
    const rel = (l) => (l || []).map((x) => [x[0], x[1] - today]);
    const fx = { ids: rel(body.ids), next: rel(body.next) };
    const fxPath = path.join(ROOT, 'tests', 'fixtures', 'something-new-next.json');
    if (process.env.UPDATE_FIXTURES) fs.writeFileSync(fxPath, JSON.stringify(fx) + '\n');
    const kept = fs.existsSync(fxPath) ? JSON.parse(fs.readFileSync(fxPath, 'utf8')) : null;
    ok(!!kept && JSON.stringify(kept) === JSON.stringify(fx), 'tests/fixtures/something-new-next.json is what this code sends (UPDATE_FIXTURES=1 to write it)', JSON.stringify(fx));
    // off: no `next`, nothing made for a look
    const opened2 = [];
    const off = loadReal({
      storage: { 'foxy.cid.shown': String(Date.now()), 'foxy.new': JSON.stringify({ on: false, asked: true, owed: false }) },
      bridge: (w, m) => {
        const said = (text, err) => setTimeout(() => w.FoxyWallet._scanResult(m.id, text, err || null), 0);
        if (m.action === 'cashuIdInboxOpen') { opened2.push(m); return said('1'); }
        return said('', 'not in this test');
      },
    });
    await off.W.cashuIdListen();
    ok(opened2.length === 1 && opened2[0].next === undefined, 'off: the listen names no next day');
  }

  // ---- 3 and 4: the page ----
  const { w, errors } = mount();
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(400);
  const A = w.__logic;
  if (!A) { console.log('FAIL  the app did not mount\n      ' + errors.join(' | ')); process.exit(1); }
  try { w.sessionStorage.setItem('foxyBallRolled', '1'); } catch (e) {}
  const initial = Object.assign({}, A.state);
  const V = () => A.renderVals();
  const card = () => (A._blockedEl && A._blockedEl.parentNode ? A._blockedEl.textContent : '');
  const shutCard = () => { if (A._blockedEl) A._blockedEl.remove(); A._blockedEl = null; A._blockedKind = null; A._cardQueue = []; };
  const press = (root, label) => {
    const el = root && Array.prototype.slice.call(root.querySelectorAll('div')).filter((d) => d.textContent === label).pop();
    if (!el) return false;
    el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    return true;
  };
  const fresh = async (W, state) => {
    w.FoxyWallet = W;
    shutCard();
    A.hideStage();
    // held asked while the state is laid, so the update's own call does not ask first (`newMaybeAsk`, componentDidUpdate)
    A._newAsked = true; A._newBusy = false;
    A.setState(Object.assign({}, initial, { walletLive: true, balSats: 50000, balUsdCents: null, livePrice: PRICE,
      satUsd: PRICE / 1e8, screen: 'home', stack: [], open0: true, till: null, history: [], contacts: W.book() }, state || {}));
    await settle();
  };
  const row = () => V().menuItems.find((m) => m.label === 'SOMETHING NEW');
  const LINE = 'Foxy checks your mints every 6 hours and tells you if something arrived. Apple and our server only learn that this is on.';
  {
    let W = newStub({});
    await fresh(W);
    await openMenuSection(A, 'SETTINGS');
    const L = V().menuItems.map((m) => m.label);
    const j = L.indexOf('SETTINGS');
    ok(!!row() && L[j + 1] === 'BLUETOOTH TAP' && L[j + 2] === 'SOMETHING NEW', 'SETTINGS: SOMETHING NEW, after BLUETOOTH TAP', L.slice(j, j + 4).join(', '));
    ok(row().note === LINE && row().hasSwitch && row().swX === '0px', 'its line under it, and its switch off by default', JSON.stringify(row()));
    const drawn = w.document.querySelector('[data-menu-note]');
    ok(!!drawn && drawn.textContent === LINE, 'the line is drawn under the row', drawn ? drawn.textContent : 'none');
    row().tap();
    await settle();
    ok(W.calls.said.on === 1 && row().swX === '18px' && card() === '', 'turned on: on, no card');
    row().tap();
    await settle();
    ok(W.calls.said.off === 1 && row().swX === '0px', 'turned off: off');
    // (the keeper, 2026-12-12) Android tells neither Apple nor a push server: its line says only what Foxy does
    w.FoxyPlatform = 'android';
    await fresh(W);
    await openMenuSection(A, 'SETTINGS');
    ok(row().note === 'Foxy checks your mints every 6 hours and tells you if something arrived.', 'on Android: no Apple, no server, in its line', row().note);
    delete w.FoxyPlatform;
    await fresh(W);
    await openMenuSection(A, 'SETTINGS');
    ok(row().note === LINE, 'and iOS as before', row().note);

    W = newStub({ grant: false });
    await fresh(W);
    await openMenuSection(A, 'SETTINGS');
    row().tap();
    await settle();
    ok(/NOTIFICATIONS ARE OFF/.test(card()) && /OPEN SETTINGS/.test(card()) && row().swX === '0px', 'refused in iOS\'s Settings: NOTIFICATIONS ARE OFF, with OPEN SETTINGS', card());
    press(A._blockedEl, 'OPEN SETTINGS');
    await settle();
    ok(W.calls.said.settings === 1, 'OPEN SETTINGS opens iOS\'s Settings');

    W = newStub({ phone: false });
    await fresh(W);
    await openMenuSection(A, 'SETTINGS');
    ok(!row(), 'no phone (a browser): no row');
  }
  {
    // the first home screen: the ask once, never over a card, the menu, the lock or a till
    let W = newStub({});
    await fresh(W, { open0: true });
    A._newAsked = false; A.newMaybeAsk(); await settle();
    ok(W.calls.said.first === 0, 'not with the menu open');
    await fresh(W, { open0: false, screen: 'history' });
    A._newAsked = false; A.newMaybeAsk(); await settle();
    ok(W.calls.said.first === 0, 'not on another screen');
    await fresh(W, { open0: false });
    A.blockedCard('remindRefused', { tone: 'warn', title: 'A CARD', reason: 'x', shut: { label: 'NOT NOW' } });
    A._newAsked = false; A.newMaybeAsk(); await settle();
    ok(W.calls.said.first === 0, 'not over a card');
    await fresh(W, { open0: false });
    A._pinLocked = true;
    A._newAsked = false; A.newMaybeAsk(); await settle();
    A._pinLocked = false;
    ok(W.calls.said.first === 0, 'not over the lock');
    await fresh(W, { open0: false, till: { open: true } });
    A._newAsked = false; A.newMaybeAsk(); await settle();
    ok(W.calls.said.first === 0, 'not in a till');
    await fresh(W, { open0: false });
    A.moneyBusy = () => true;
    A._newAsked = false; A.newMaybeAsk(); await settle();
    delete A.moneyBusy;
    ok(W.calls.said.first === 0, 'not while money moves');
    await fresh(W, { open0: false });
    A._newAsked = false; A.newMaybeAsk(); await settle();
    ok(W.calls.said.settle === 1 && W.calls.said.first === 1, 'home, free: the phone settled, then the one ask');
    A.setState({ screen: 'history' }); await settle();
    A.setState({ screen: 'home' }); await settle();
    ok(W.calls.said.first === 1, 'and not again in this page\'s life (the wallet keeps it asked for good)');
    ok(card() === '', 'with no card of Foxy\'s: only iOS\'s own sheet');

    // a tap or money step begun while the phone settled: no sheet over it, and the ask waits for the next free home (review L3)
    W = newStub({});
    let busyNow = false;
    W.newSettle = () => { W.calls.said.settle += 1; busyNow = true; return Promise.resolve(false); };
    W.newFirstAsk = (o) => (o && o.still && !o.still() ? Promise.resolve('later') : (W.calls.said.first += 1, Promise.resolve('on')));
    await fresh(W, { open0: false });
    A.moneyBusy = () => busyNow;
    A._newAsked = false; A.newMaybeAsk(); await settle();
    ok(W.calls.said.settle === 1 && W.calls.said.first === 0, 'money moving by the time iOS would ask: the screen is checked again and nothing is asked', JSON.stringify(W.calls.said));
    busyNow = false;
    W.newSettle = () => { W.calls.said.settle += 1; return Promise.resolve(false); };
    A.setState({ screen: 'history' }); await settle();
    A.setState({ screen: 'home' }); await settle();
    delete A.moneyBusy;
    ok(W.calls.said.first === 1, 'and it is asked at the next free home screen', JSON.stringify(W.calls.said));
  }

  console.log('');
  console.log(failed ? failed + ' failed, ' + passed + ' passed' : passed + ' passed, 0 failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + (e && e.stack || e)); process.exit(1); });

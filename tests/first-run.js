'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* first-run.js — the first launch's opening screen, the Terms and Privacy texts behind it, and the Bluetooth screen
 * shown once right after Terms and Privacy on first open (Build 35), with askBluetooth kept as fallback.
 *
 *     node tests/first-run.js
 *
 *   1  the opening screen (Web/foxy-tor-gate.js, `showWarning`), as the phone says which build this is
 *      (`window.__foxyLaunch`, FoxyWebView.swift): on a beta build its three paragraphs, the middle one what beta reports
 *      send; anywhere else (an App Store build, or a phone that did not say) the first and the last only. Its words are
 *      the keeper's, exactly
 *   2  Terms and Privacy Policy open the texts kept in the app (Web/foxy-legal.js) over it, with no connection and
 *      nothing sent; back is the opening screen with PROCEED; without that file the addresses are said instead
 *   3  the notice and the reports: PROCEED on a beta build, and only there, tells the phone the notice was seen (through
 *      the wallet, or straight to the phone before the wallet is loaded); nothing is told before PROCEED. A beta whose
 *      opening screen was passed on an earlier build without the notice is shown it once more; nobody else is
 *   4  Bluetooth screen right after PROCEED on first open (terms → privacy → Bluetooth → home, once): titled TAP TO PAY,
 *      local demo video (no http/https source), Reduce Motion shows poster still, existing install that already answered
 *      never sees it again, and nothing starts Bluetooth until APPROVE
 *   5  the Bluetooth question fallback (`FoxyGate.askBluetooth`): asked only when not answered — by this question on any
 *      build, or by iOS before it (`__foxyLaunch.bluetooth`); REJECT and APPROVE each write it down and go on; and the
 *      wallet refuses to start Bluetooth (`tapReceive`, `tapPay`) until it is answered
 *   6  the app (build/foxy-app.js): home starts no Bluetooth before the answer and asks nothing; the first RECEIVE and
 *      the first SEND ask, and go on whichever the answer; any other screen that would start Bluetooth asks there; TAP
 *      asks first; answered on an older build, or by iOS, nothing is asked; TERMS and PRIVACY POLICY in SETTINGS
 *   7  REJECT holds (the keeper, 2026-11-20; red team 2026-11-20, C-2): after REJECT nothing starts Bluetooth by itself —
 *      not RECEIVE's screens, not home or SEND listening, not a till, not a retry clock, not a shake, not after a
 *      relaunch — until the person presses TAP, which starts it and stands as their yes from then on; the wallet holds
 *      the same line under `tapReceive` and `tapPay`; APPROVE is as it was. iOS showing Bluetooth allowed after an
 *      earlier REJECT is a yes; a REJECT given over iOS's allow (a debug launch showing the question again) holds
 *
 * Run `python3 tools/pack-index.py` first: this reads build/foxy-app.js and Web/foxy-wallet.js. */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const { boot, sleep, ROOT } = require('./gate-kit');
const { openMenuSection } = require('./harness');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 120000).unref();
const LEGAL = fs.readFileSync(path.join(ROOT, 'Web', 'foxy-legal.js'), 'utf8');

const WORDS = {
  title: 'Treat Foxy like cash.',
  young: 'Only keep small amounts in it.',
  // the keeper's words (2026-12-12): every build, TestFlight and the App Store alike, names them diagnostics
  reports: 'To help us fix problems, Foxy sends us diagnostics: how long things take, what failed, and which screens you used. Never your amounts, balance, addresses, contacts or words. It goes over Tor, with nothing that identifies you. Turn it off anytime: Menu \u2192 Settings \u2192 Share diagnostics.',
  agree: 'By continuing, you agree to our Terms and Privacy Policy.',
};

/* A first launch's gate over the wallet (tests/gate-kit.js), told what the phone says at load, with the Terms and
 * Privacy texts loaded before the screen is built, as the app's loader does. */
function opening(o) {
  const t = boot({ launch: o.launch, store: o.store, betaPhone: o.betaPhone });
  const w = t.w;
  if (o.legal !== false) {
    const s = w.document.createElement('script');
    s.textContent = LEGAL;
    w.document.body.appendChild(s);
  }
  if (o.noWalletBeta) delete w.FoxyWallet.diagReports;
  t.G.holdVerify(true);
  t.G.showLaunch();
  const warn = () => w.document.getElementById('ftg-warn');
  const paras = () => (warn() ? Array.prototype.map.call(warn().querySelectorAll('p'), (p) => p.textContent) : []);
  const titleOf = () => { const d = warn() && warn().querySelector('div[style*="font-size:34px"]'); return d ? d.textContent : ''; };
  const click = (id) => { const e = w.document.getElementById(id); if (e) e.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); return !!e; };
  const seenTold = () => t.sent.filter((m) => m.action === 'betaReports' && m.op === 'seen').length;
  const radio = () => t.sent.filter((m) => /^(bluetoothAsk|tapReceiveStart|tapPayStart)$/.test(m.action)).map((m) => m.action);
  return Object.assign(t, { warn, paras, titleOf, click, seenTold, radio });
}

(async () => {
  // ---- 1, 3, 4: a beta build's first launch ----
  {
    const t = opening({ launch: { beta: true, betaSeen: false, bluetooth: 'notDetermined' }, betaPhone: {} });
    await sleep(60);
    ok(!!t.warn() && t.titleOf() === WORDS.title, 'a first launch: the opening screen, titled "' + WORDS.title + '"', t.titleOf());
    ok(/text-transform:uppercase/.test(t.warn().innerHTML) && t.w.document.getElementById('ftg-warn-go').textContent === 'Proceed',
      'shown in capitals as before, with PROCEED');
    ok(JSON.stringify(t.paras()) === JSON.stringify([WORDS.young, WORDS.reports, WORDS.agree]),
      'a beta build: the three paragraphs, word for word, the middle one what beta reports send', JSON.stringify(t.paras()));
    ok(!/turn this off|in the menu/i.test(t.warn().textContent) && !/risky|experimental/i.test(t.warn().textContent),
      'nothing of the old warning, and no promise about the menu');
    await sleep(40);
    ok(t.seenTold() === 0, 'nothing tells the phone the notice was seen while it is only on screen');

    // ---- 2: the texts behind it ----
    ok(t.click('ftg-warn-terms') && t.w.FoxyLegal.showing() === 'terms', '"Terms" opens the Terms');
    const legal = t.w.document.getElementById('foxy-legal');
    ok(!!legal && /THE SOFTWARE IS PROVIDED “AS IS”/.test(legal.textContent) && /The latest version is at getfoxy\.io\/terms/.test(legal.textContent),
      'the whole text, kept in the app, ending with where the latest version is');
    ok(Number(legal.style.zIndex) > Number(t.warn().style.zIndex), 'over the opening screen');
    t.click('foxy-legal-back');
    ok(!t.w.document.getElementById('foxy-legal') && !!t.warn() && !!t.w.document.getElementById('ftg-warn-go'),
      'back is the opening screen, PROCEED still there');
    ok(t.click('ftg-warn-privacy') && t.w.FoxyLegal.showing() === 'privacy'
      && /You can opt out at any time/.test(t.w.document.getElementById('foxy-legal').textContent), '"Privacy Policy" opens the Privacy page');
    t.click('foxy-legal-back');
    await sleep(30);
    ok(!t.sent.some((m) => /^(openCompany|openSettings|mintRequest|nativeRequest|price)$/.test(m.action) && m.which),
      'reading them asks the phone for nothing: no browser, no request');
    ok(!t.sent.some((m) => m.action === 'openCompany'), 'and no outside page is opened', t.sent.map((m) => m.action).join(' '));

    // ---- 3 and 4: PROCEED → Bluetooth screen on first open ----
    ok(t.click('ftg-warn-go'), 'PROCEED');
    await sleep(500);
    ok(!t.warn(), 'the opening screen goes');
    ok(t.seenTold() === 1, 'a beta build: PROCEED tells the phone the notice was seen, once', String(t.seenTold()));
    ok(!!t.w.localStorage.getItem('foxy.warned') && !!t.w.localStorage.getItem('foxy.beta.told'), 'and, the phone having answered it is seen, it is written down');
    const bt = t.w.document.getElementById('ftg-bt');
    ok(!!bt, 'first open: the Bluetooth screen appears right after Terms and Privacy, before home');
    const vid = bt && bt.querySelector('video');
    const stillImg = bt && bt.querySelector('img.ftg-bt-still');
    const src = vid ? (vid.getAttribute('src') || '') : '';
    const poster = vid ? (vid.getAttribute('poster') || '') : '';
    ok(!!bt && bt.querySelector('.ftg-bt-title').textContent === 'TAP TO PAY'
      && /Foxy uses Bluetooth for tap to pay\./.test(bt.textContent)
      && /Please allow Foxy to access your Bluetooth\./.test(bt.textContent),
      'Bluetooth screen titled TAP TO PAY with the two lines');
    ok(!!vid && src === 'img/foxy-tap-demo.mp4' && poster === 'img/foxy-tap-demo-poster.jpg'
      && !/^https?:/i.test(src) && !/^https?:/i.test(poster)
      && vid.muted === true && vid.loop === true && vid.hasAttribute('playsinline') && vid.autoplay === true,
      'local demo video with poster, muted/loop/playsinline/autoplay, and no http/https source', src + ' | ' + poster);
    ok(!!stillImg && (stillImg.getAttribute('src') || '') === 'img/foxy-tap-demo-poster.jpg', 'poster still element bundled locally');
    ok(t.radio().length === 0, 'nothing that starts Bluetooth is asked of the phone before APPROVE', t.radio().join(' '));
    ok(t.G.bluetoothAnswered() === false && t.G.visible() === true, 'unanswered while on the Bluetooth screen, and gate counts as visible');
    // answer APPROVE on first open: asks iOS and moves on whatever iOS says
    t.click('ftg-bt-go');
    await sleep(40);
    ok(t.radio().join(' ') === 'bluetoothAsk', 'APPROVE asks iOS');
    t.w.__foxyBluetoothAnswer('allowed');
    await sleep(450);
    ok(!t.w.document.getElementById('ftg-bt') && t.G.bluetoothAnswered() === true, 'answered: Bluetooth screen leaves and never returns');
    t.G.holdVerify(false);
  }
  // ---- 4b: Reduce Motion shows the poster still, never autoplays the video ----
  {
    const t = opening({ launch: { beta: false, bluetooth: 'notDetermined' } });
    t.w.matchMedia = (q) => ({ matches: /prefers-reduced-motion:\s*reduce/.test(String(q)), addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    let played = 0;
    const origPlay = t.w.HTMLMediaElement.prototype.play;
    t.w.HTMLMediaElement.prototype.play = function () { played += 1; return Promise.resolve(); };
    await sleep(40);
    t.click('ftg-warn-go');
    await sleep(80);
    const bt = t.w.document.getElementById('ftg-bt');
    const vid = bt && bt.querySelector('video');
    const img = bt && bt.querySelector('img.ftg-bt-still');
    ok(!!bt && !!vid && !!img && vid.style.display === 'none' && img.style.display === 'block'
      && vid.autoplay === false && played === 0,
      'Reduce Motion: shows poster still, hides video, and does not autoplay',
      'vid=' + (vid && vid.style.display) + ' img=' + (img && img.style.display) + ' autoplay=' + (vid && vid.autoplay) + ' played=' + played);
    t.w.HTMLMediaElement.prototype.play = origPlay;
    t.click('ftg-bt-no');
    await sleep(450);
    t.G.holdVerify(false);
  }
  // ---- 4c: existing install that already answered never sees the Bluetooth screen again (even after beta notice re-show) ----
  for (const [what, launch, store] of [
    ['answered on an older build (foxy.bt.asked)', { beta: true, betaSeen: false, bluetooth: 'notDetermined' }, { 'foxy.warned': '1', 'foxy.bt.asked': 'approved, iOS said allowed' }],
    ['iOS already allowed Bluetooth', { beta: true, betaSeen: false, bluetooth: 'allowed' }, { 'foxy.warned': '1' }],
    ['iOS already denied Bluetooth', { beta: true, betaSeen: false, bluetooth: 'denied' }, { 'foxy.warned': '1' }],
  ]) {
    const t = opening({ launch, store, betaPhone: {} });
    await sleep(40);
    ok(!!t.warn(), what + ': beta notice shown');
    t.click('ftg-warn-go');
    await sleep(120);
    ok(!t.w.document.getElementById('ftg-bt'), what + ': PROCEED does not show the Bluetooth screen again');
    t.G.holdVerify(false);
  }
  // the wallet not loaded yet when PROCEED is pressed: straight to the phone
  {
    const t = opening({ launch: { beta: true, betaSeen: false, bluetooth: 'notDetermined' }, betaPhone: {} });
    const keep = t.w.FoxyWallet.diagReports;
    delete t.w.FoxyWallet.diagReports;
    await sleep(40);
    t.click('ftg-warn-go');
    await sleep(80);
    ok(t.seenTold() === 1, 'with no wallet to ask, PROCEED posts the same word straight to the phone', JSON.stringify(t.sent.filter((m) => m.action === 'betaReports')));
    ok(!t.w.localStorage.getItem('foxy.beta.told'), 'with no answer to that post, nothing is written down yet');
    t.w.FoxyWallet.diagReports = keep;
    await sleep(700);
    const asked = t.sent.filter((m) => m.action === 'betaReports').map((m) => m.op);
    ok(JSON.stringify(asked) === '["seen","state"]' && !!t.w.localStorage.getItem('foxy.beta.told'),
      'once the wallet is there, the phone is asked, says the notice is seen, and only then is it written down', JSON.stringify(asked));
    t.G.holdVerify(false);
  }

  // A "seen" that fails (red team 2026-11-20, A-2): nothing written down, no unhandled error, and the notice again next launch
  {
    const lost = [];
    const onLost = (e) => { lost.push(String(e && e.message || e)); };
    process.on('unhandledRejection', onLost);
    for (const [what, how] of [
      ['the wallet\'s ask rejects', (t) => { t.w.FoxyWallet.diagReports = () => Promise.reject(new Error('betaReports did not answer.')); }],
      ['the wallet\'s ask throws', (t) => { t.w.FoxyWallet.diagReports = () => { throw new Error('no'); }; }],
      ['the phone answers with an error', () => {}],
      ['the phone answers but not seen', null],
    ]) {
      const phone = how === null ? {} : { refuse: true };
      const t = opening({ launch: { beta: true, betaSeen: false }, betaPhone: phone });
      if (how) how(t);
      if (how === null) t.w.FoxyWallet.diagReports = () => Promise.resolve({ beta: true, on: true, seen: false });
      await sleep(40);
      t.click('ftg-warn-go');
      await sleep(120);
      const store = { 'foxy.warned': t.w.localStorage.getItem('foxy.warned') };
      const told = t.w.localStorage.getItem('foxy.beta.told');
      if (told) store['foxy.beta.told'] = told;
      t.G.holdVerify(false);
      ok(!!store['foxy.warned'] && !told, what + ': PROCEED goes on, and nothing says the notice was told', String(told));
      const t2 = opening({ launch: { beta: true, betaSeen: false }, store, betaPhone: {} });
      await sleep(40);
      ok(!!t2.warn() && t2.paras()[1] === WORDS.reports, what + ': the next launch shows the notice again');
      t2.click('ftg-warn-go');
      await sleep(120);
      ok(t2.seenTold() === 1 && !!t2.w.localStorage.getItem('foxy.beta.told'), what + ': and this time the phone hears it, and it is written down');
      t2.G.holdVerify(false);
    }
    await sleep(30);
    process.removeListener('unhandledRejection', onLost);
    ok(lost.length === 0, 'no "seen" that failed is left as an unhandled error', JSON.stringify(lost));
  }

  /* (Build 33, review M3) A tester who saw an older notice (Build 32's words, its "told" a time) is shown the new one once: the phone
   * says betaSeen false until this build's notice is seen (Diagnostics.swift `noticeVersion`). Once told, not again. */
  {
    const older = { 'foxy.warned': String(Date.now() - 9e8), 'foxy.beta.told': String(Date.now() - 9e8) };
    const t = opening({ launch: { beta: true, betaSeen: false }, store: older, betaPhone: {} });
    await sleep(40);
    ok(!!t.warn() && t.paras()[1] === WORDS.reports, 'an older notice told: the new one is shown once', String(!!t.warn()));
    t.click('ftg-warn-go');
    await sleep(120);
    ok(t.seenTold() === 1 && t.w.localStorage.getItem('foxy.beta.told') === 'notice-33', 'PROCEED tells the phone, and this notice is written down',
      String(t.w.localStorage.getItem('foxy.beta.told')));
    const store = { 'foxy.warned': t.w.localStorage.getItem('foxy.warned'), 'foxy.beta.told': t.w.localStorage.getItem('foxy.beta.told') };
    t.G.holdVerify(false);
    const t2 = opening({ launch: { beta: true, betaSeen: true }, store, betaPhone: {} });
    await sleep(40);
    ok(!t2.warn(), 'the next launch: not again');
    t2.G.holdVerify(false);
    // the phone holding the older notice but this one told (its "seen" lost on the way back): not shown again on the page's word
    const t3 = opening({ launch: { beta: true, betaSeen: false }, store, betaPhone: {} });
    await sleep(40);
    ok(!t3.warn(), 'this notice already told: not shown again');
    t3.G.holdVerify(false);
    // an App Store build: nothing about reports, whatever is stored
    const t4 = opening({ launch: { beta: false, betaSeen: false }, store: older, betaPhone: {} });
    await sleep(40);
    ok(!t4.warn(), 'an App Store build: no notice again');
    t4.G.holdVerify(false);
  }

  // window.__foxyLaunch as the phone sets it (FoxyWebView.swift `launchFacts`, red team 2026-11-20, A-4): fixed and frozen
  {
    const swift = fs.readFileSync(path.join(ROOT, 'Foxy', 'FoxyWebView.swift'), 'utf8');
    const fn = swift.slice(swift.indexOf('static func launchFacts('));
    const body = fn.slice(fn.indexOf('return "'), fn.indexOf('\n    }\n'));
    // the Swift string literal(s), joined, with the interpolations filled in as an App Store build with iOS unasked
    const js = (body.match(/"((?:[^"\\]|\\.)*)"/g) || []).map((q) => q.slice(1, -1)).join('')
      .replace(/\\\(beta && betaSeen\)/g, 'false').replace(/\\\(beta\)/g, 'false').replace(/\\\(said\)/g, 'notDetermined');
    const d = new JSDOM('<body></body>', { runScripts: 'dangerously' });
    const lw = d.window;
    const run = (code) => { const sc = lw.document.createElement('script'); sc.textContent = code; lw.document.body.appendChild(sc); };
    run(js);
    ok(lw.__foxyLaunch && lw.__foxyLaunch.beta === false && lw.__foxyLaunch.bluetooth === 'notDetermined', 'the launch facts as the phone writes them', js);
    run('try { window.__foxyLaunch = { beta: true, betaSeen: false, bluetooth: "allowed" }; } catch (e) {}'
      + 'try { window.__foxyLaunch.bluetooth = "allowed"; window.__foxyLaunch.beta = true; } catch (e) {}'
      + 'try { delete window.__foxyLaunch; } catch (e) {}'
      + 'try { Object.defineProperty(window, "__foxyLaunch", { value: { beta: true, bluetooth: "allowed" } }); } catch (e) {}');
    run('"use strict"; try { window.__foxyLaunch.bluetooth = "allowed"; } catch (e) { window.__strictThrew = true; }');
    const desc = Object.getOwnPropertyDescriptor(lw, '__foxyLaunch');
    ok(!!desc && desc.writable === false && desc.configurable === false && lw.Object.isFrozen(lw.__foxyLaunch)
      && lw.__foxyLaunch.beta === false && lw.__foxyLaunch.bluetooth === 'notDetermined' && lw.__strictThrew === true,
      'a page script cannot replace, change, delete or redefine them', JSON.stringify(lw.__foxyLaunch));
  }

  // ---- 1 and 3: not a beta build ----
  for (const [what, launch] of [['an App Store build', { beta: false, betaSeen: false, bluetooth: 'notDetermined' }],
    ['a phone that does not say which build it is', undefined]]) {
    const t = opening({ launch });
    await sleep(40);
    ok(JSON.stringify(t.paras()) === JSON.stringify([WORDS.young, WORDS.agree]),
      what + ': the first and the last paragraphs only, nothing about reports', JSON.stringify(t.paras()));
    t.click('ftg-warn-go');
    await sleep(80);
    ok(t.seenTold() === 0 && !t.w.localStorage.getItem('foxy.beta.told'), what + ': PROCEED tells the phone nothing about reports');
    ok(!!t.w.localStorage.getItem('foxy.warned') && !!t.w.document.getElementById('ftg-bt'), what + ': and the Bluetooth screen follows on first open');
    t.click('ftg-bt-no');
    await sleep(450);
    t.G.holdVerify(false);
  }

  // ---- 2: without the texts' file ----
  {
    const t = opening({ launch: { beta: false }, legal: false });
    await sleep(40);
    const p = t.paras();
    ok(p.length === 3 && p[1] === WORDS.agree && p[2] === 'getfoxy.io/terms and getfoxy.io/privacy' && !t.w.document.getElementById('ftg-warn-terms'),
      'no texts in the app: the sentence as words and the two addresses under it, no links', JSON.stringify(p));
    t.G.holdVerify(false);
  }

  // ---- 3: who sees it again ----
  for (const [what, launch, store, due] of [
    ['a beta passed the opening screen on an earlier build and never saw the notice', { beta: true, betaSeen: false }, { 'foxy.warned': '1' }, true],
    ['the same, once the new screen was passed', { beta: true, betaSeen: false }, { 'foxy.warned': '1', 'foxy.beta.told': 'notice-33' }, false],
    // (Build 33, review M3) an older build's notice told (its told a time): the new notice once more
    ['the same, told an older notice', { beta: true, betaSeen: false }, { 'foxy.warned': '1', 'foxy.beta.told': '1' }, true],
    ['a beta that saw the notice on an earlier build (its card)', { beta: true, betaSeen: true }, { 'foxy.warned': '1' }, false],
    ['an App Store build past the opening screen', { beta: false, betaSeen: false }, { 'foxy.warned': '1' }, false],
  ]) {
    const t = opening({ launch, store });
    await sleep(40);
    ok(!!t.warn() === due, what + (due ? ': shown once more' : ': not shown'));
    if (due) {
      ok(t.paras()[1] === WORDS.reports, 'with the notice in it');
      t.click('ftg-warn-go');
      await sleep(80);
      ok(t.seenTold() === 1, 'and PROCEED tells the phone');
    }
    t.G.holdVerify(false);
  }

  // a beta upgraded with a wallet on file opens on home, where no connecting screen is built: the screen comes at load
  {
    const t = boot({ launch: { beta: true, betaSeen: false }, store: { 'foxy.warned': '1' } });
    await sleep(30);
    const warn = t.w.document.getElementById('ftg-warn');
    ok(!!warn && warn.textContent.indexOf(WORDS.reports) >= 0, 'that beta sees it at load, with no connecting screen built');
    const t2 = boot({ launch: { beta: false }, store: { 'foxy.warned': '1' } });
    const t3 = boot({ launch: { beta: true, betaSeen: false } });
    await sleep(30);
    ok(!t2.w.document.getElementById('ftg-warn'), 'an App Store build past it does not');
    ok(!t3.w.document.getElementById('ftg-warn'), 'and a first launch keeps it where it was, built with the connecting screen under the fox');
  }

  // ---- 5: the Bluetooth question ----
  {
    const t = opening({ launch: { beta: false, bluetooth: 'notDetermined' }, store: { 'foxy.warned': '1' } });
    t.G.holdVerify(false);
    await sleep(30);
    const G = t.G;
    ok(G.bluetoothAnswered() === false, 'never asked, and iOS never asked: not answered');
    let went = 0;
    ok(G.askBluetooth(() => { went += 1; }) === true && !!t.w.document.getElementById('ftg-bt'), 'askBluetooth puts the question up');
    const bt = t.w.document.getElementById('ftg-bt');
    ok(/TAP TO PAY/.test(bt.textContent) && /Foxy uses Bluetooth for tap to pay\./.test(bt.textContent)
      && /Please allow Foxy to access your Bluetooth\./.test(bt.textContent), 'titled TAP TO PAY with the two lines');
    ok(went === 0 && G.visible() === true, 'nothing goes on until it is answered, and it counts as the gate being up');
    // the wallet will not start Bluetooth while it is unanswered
    const r1 = await t.W.tapReceive('').then(() => 'started', (e) => e.message);
    const r2 = await t.W.tapPay().then(() => 'started', (e) => e.message);
    ok(r1 === 'Foxy has not asked about Bluetooth yet.' && r2 === r1 && t.radio().length === 0,
      'the wallet refuses tapReceive and tapPay before the answer, and asks the phone nothing', r1 + ' | ' + r2 + ' | ' + t.radio().join(' '));
    t.click('ftg-bt-no');
    await sleep(450);
    ok(went === 1 && !t.w.document.getElementById('ftg-bt') && /^rejected/.test(t.w.localStorage.getItem('foxy.bt.asked') || ''),
      'REJECT: written down, and on to where the person was going', t.w.localStorage.getItem('foxy.bt.asked'));
    ok(t.radio().length === 0, 'REJECT asks iOS nothing');
    ok(G.bluetoothAnswered() === true && G.askBluetooth(() => { went += 1; }) === false && went === 2 && !t.w.document.getElementById('ftg-bt'),
      'answered: never asked again, and the way on is at once');
    // 7: REJECT holds in the wallet too, until TAP is pressed
    ok(!!G.bluetoothRejected && G.bluetoothRejected() === true, 'REJECT is read back as REJECT');
    const r3 = await Promise.race([t.W.tapReceive('').then(() => 'started', (e) => e.message), sleep(100).then(() => 'waiting')]);
    const r4 = await Promise.race([t.W.tapPay().then(() => 'started', (e) => e.message), sleep(100).then(() => 'waiting')]);
    ok(r3 === 'Bluetooth stays off until you press TAP.' && r4 === r3 && t.radio().length === 0,
      'after REJECT the wallet refuses tapReceive and tapPay, and asks the phone nothing', r3 + ' | ' + r4 + ' | ' + t.radio().join(' '));
    ok(!!G.bluetoothPressed && G.bluetoothPressed() === true && G.bluetoothRejected() === false && G.bluetoothAnswered() === true
      && /^approved by pressing TAP/.test(t.w.localStorage.getItem('foxy.bt.asked') || ''),
      'TAP pressed: written down over the REJECT', t.w.localStorage.getItem('foxy.bt.asked'));
    const r5 = await Promise.race([t.W.tapReceive('').then(() => 'started', (e) => e.message), sleep(100).then(() => 'waiting')]);
    ok(t.radio().indexOf('tapReceiveStart') >= 0, 'and now the wallet asks the phone to start', r5);
    ok(!!G.bluetoothPressed && G.bluetoothPressed() === false, 'a press with no REJECT standing writes nothing');
  }
  {
    // 7 (red team 2026-11-20, L2): APPROVE, then REJECT before iOS's own alert answers: iOS was asked, and its answer
    // is the one kept
    const t = opening({ launch: { beta: false, bluetooth: 'notDetermined' }, store: { 'foxy.warned': '1' } });
    t.G.holdVerify(false);
    await sleep(30);
    let went = '';
    t.G.askBluetooth((why) => { went = String(why); });
    t.click('ftg-bt-go');
    await sleep(5);
    t.click('ftg-bt-no');
    await sleep(20);
    ok(went === '' && !!t.w.document.getElementById('ftg-bt'), 'REJECT while iOS is being asked: ignored, the question waits for iOS');
    if (t.w.__foxyBluetoothAnswer) t.w.__foxyBluetoothAnswer('allowed');
    await sleep(450);
    ok(/^approved, iOS said allowed/.test(t.w.localStorage.getItem('foxy.bt.asked') || '') && t.G.bluetoothRejected() === false,
      'and iOS\'s answer is what is written down', t.w.localStorage.getItem('foxy.bt.asked'));
  }
  // 7: REJECT on an earlier launch, read on this one: nothing asked, and the wallet starts nothing, while iOS has not
  // allowed Bluetooth
  for (const [what, ios] of [['iOS never asked', 'notDetermined'], ['iOS refused it since', 'denied'], ['iOS restricts it', 'restricted']]) {
    const t = opening({ launch: { beta: false, bluetooth: ios },
      store: { 'foxy.warned': '1', 'foxy.bt.asked': 'rejected; iOS asks when Bluetooth is first needed' } });
    t.G.holdVerify(false);
    await sleep(20);
    let went = 0;
    const asked = t.G.askBluetooth(() => { went += 1; });
    const r1 = await Promise.race([t.W.tapReceive('').then(() => 'started', (e) => e.message), sleep(100).then(() => 'waiting')]);
    const r2 = await Promise.race([t.W.tapPay().then(() => 'started', (e) => e.message), sleep(100).then(() => 'waiting')]);
    ok(asked === false && went === 1 && !!t.G.bluetoothRejected && t.G.bluetoothRejected() === true && !t.w.document.getElementById('ftg-bt')
      && r1 === 'Bluetooth stays off until you press TAP.' && r2 === r1 && t.radio().length === 0,
      'relaunched after REJECT (' + what + '): not asked again, and the wallet starts no Bluetooth', r1 + ' | ' + r2 + ' | ' + t.radio().join(' '));
  }
  // 7: an earlier REJECT, and iOS shows Bluetooth allowed since (the keeper, 2026-11-20): the allow is the later yes,
  // written over the REJECT once
  for (const [what, said] of [['an older build\'s REJECT', 'rejected; iOS asks when Bluetooth is first needed'],
    ['a REJECT given while iOS had not been asked', 'rejected; iOS asks when TAP is pressed; iOS said notDetermined']]) {
    const t = opening({ launch: { beta: false, bluetooth: 'allowed' }, store: { 'foxy.warned': '1', 'foxy.bt.asked': said } });
    t.G.holdVerify(false);
    await sleep(20);
    const r1 = await Promise.race([t.W.tapReceive('').then(() => 'started', (e) => e.message), sleep(100).then(() => 'waiting')]);
    ok(!!t.G.bluetoothRejected && t.G.bluetoothRejected() === false && t.radio().indexOf('tapReceiveStart') >= 0
      && t.w.localStorage.getItem('foxy.bt.asked') === 'approved: iOS shows Bluetooth allowed',
      what + ', then iOS allowed: a yes, written down as one, and the wallet starts', r1 + ' | ' + t.w.localStorage.getItem('foxy.bt.asked'));
  }
  {
    // REJECT given with iOS already allowed (the question shown again on a debug launch): the later word, and it holds
    const t = opening({ launch: { beta: false, bluetooth: 'allowed' }, store: { 'foxy.warned': '1' } });
    t.G.holdVerify(false);
    await sleep(20);
    ok(t.G.askBluetooth(() => {}) === false && !t.w.document.getElementById('ftg-bt'), 'iOS already allowed: the question is not put');
    t.w.FOXY_SHOW_WARNING = true;
    ok(t.G.askBluetooth(() => {}) === true && !!t.w.document.getElementById('ftg-bt'), 'except on a debug launch that shows it again');
    t.click('ftg-bt-no');
    await sleep(450);
    const said = t.w.localStorage.getItem('foxy.bt.asked') || '';
    const r1 = await Promise.race([t.W.tapReceive('').then(() => 'started', (e) => e.message), sleep(100).then(() => 'waiting')]);
    ok(/^rejected; iOS asks when TAP is pressed; iOS said allowed$/.test(said) && !!t.G.bluetoothRejected && t.G.bluetoothRejected() === true
      && r1 === 'Bluetooth stays off until you press TAP.' && t.radio().length === 0,
      'REJECT there records what iOS said, and holds over it', said + ' | ' + r1);
  }
  {
    // APPROVE is not REJECT: nothing held
    const t = opening({ launch: { beta: false, bluetooth: 'allowed' }, store: { 'foxy.warned': '1', 'foxy.bt.asked': 'approved, iOS said allowed' } });
    t.G.holdVerify(false);
    await sleep(20);
    const r1 = await Promise.race([t.W.tapReceive('').then(() => 'started', (e) => e.message), sleep(100).then(() => 'waiting')]);
    ok(!!t.G.bluetoothRejected && t.G.bluetoothRejected() === false && t.radio().indexOf('tapReceiveStart') >= 0, 'after APPROVE the wallet starts as before', r1);
  }
  {
    const t = opening({ launch: { beta: false, bluetooth: 'notDetermined' }, store: { 'foxy.warned': '1' } });
    t.G.holdVerify(false);
    await sleep(30);
    let went = '';
    t.G.askBluetooth((why) => { went = String(why); });
    t.click('ftg-bt-go');
    await sleep(40);
    ok(t.radio().join(' ') === 'bluetoothAsk' && went === '', 'APPROVE asks iOS, and waits for its answer');
    t.w.__foxyBluetoothAnswer('allowed');
    await sleep(450);
    ok(/^approved, iOS said allowed/.test(went) && /^approved/.test(t.w.localStorage.getItem('foxy.bt.asked') || ''),
      'iOS answered: written down, and on', went);
  }
  // answered before: on an older build, or by iOS itself before Foxy ever asked
  for (const [what, launch, store, answered] of [
    ['answered on an older build (REJECT)', { bluetooth: 'notDetermined' }, { 'foxy.bt.asked': 'rejected; iOS asks when Bluetooth is first needed' }, true],
    ['iOS already allowed it (a build from before the question)', { bluetooth: 'allowed' }, {}, true],
    ['iOS already refused it', { bluetooth: 'denied' }, {}, true],
    ['iOS restricts it', { bluetooth: 'restricted' }, {}, true],
    ['iOS says something new', { bluetooth: 'unknown' }, {}, false],
  ]) {
    const t = opening({ launch: Object.assign({ beta: false }, launch), store: Object.assign({ 'foxy.warned': '1' }, store) });
    t.G.holdVerify(false);
    await sleep(20);
    ok(t.G.bluetoothAnswered() === answered, what + (answered ? ': not asked' : ': asked'));
  }

  // ---- 6: the app ----
  const { w, errors } = mount(buildPage());
  for (let i = 0; i < 100 && !w.__logic; i++) await sleep(100);
  await sleep(400);
  const A = w.__logic;
  if (!A) { console.log('FAIL  the app did not mount\n      ' + errors.join(' | ')); process.exit(1); }
  try { w.sessionStorage.setItem('foxyBallRolled', '1'); } catch (e) {}
  const initial = Object.assign({}, A.state);
  A.toast = () => {};
  const V = () => A.renderVals();
  const settle = async () => { for (let i = 0; i < 8; i++) await sleep(15); };
  // the gate, standing in: whether the question is answered, and the question itself
  // (REJECT and the press after it are written down where the real gate writes them, `foxy.bt.asked`)
  const gate = { answered: false, asks: 0, pending: null };
  const btSaid = () => String(w.localStorage.getItem('foxy.bt.asked') || '');
  w.FoxyGate = {
    visible: () => !!gate.pending,
    bluetoothAnswered: () => gate.answered,
    bluetoothRejected: () => /^rejected/.test(btSaid()),
    bluetoothPressed: () => { if (!/^rejected/.test(btSaid())) return false; w.localStorage.setItem('foxy.bt.asked', 'approved by pressing TAP after a reject'); return true; },
    askBluetooth: (then) => { gate.asks += 1; gate.pending = then; return true; },
  };
  const APPROVE = 'approved, iOS said allowed';
  const REJECT = 'rejected; iOS asks when Bluetooth is first needed';
  const answer = async (why) => {
    why = why || APPROVE;
    gate.answered = true;
    w.localStorage.setItem('foxy.bt.asked', why);
    const go = gate.pending; gate.pending = null; if (go) go(why); await settle();
  };
  const shown = [];
  w.FoxyLegal = { show: (which, done) => { shown.push(which); if (done) done(); return true; } };
  const fresh = async (answered, state, said) => {
    const W = stubWallet();
    W.radio = [];
    W.tapReceive = (offer, early) => { W.radio.push('tapReceive' + (early ? ' (early)' : '')); return Promise.resolve('ok'); };
    W.tapReceiveStop = () => Promise.resolve();
    W.tapPay = () => { W.radio.push('tapPay'); return new Promise(() => {}); };
    W.tapPayStop = () => Promise.resolve();
    W.classify = () => 'unknown';
    w.FoxyWallet = W;
    gate.answered = answered; gate.asks = 0; gate.pending = null;
    w.localStorage.removeItem('foxy.bt.asked');
    if (said) w.localStorage.setItem('foxy.bt.asked', said);
    A._btYesAt = 0;
    A._tapPaying = null; A._tapOffer = null; A._tapGot = false; A._tapQuietUntil = 0; A._tapPaused = false;
    A.setState(Object.assign({}, initial, { walletLive: true, balSats: 50000, balUsdCents: null, livePrice: 80000,
      satUsd: 80000 / 1e8, screen: 'home', stack: [], open0: false, till: null, history: [], tapArmed: false }, state || {}));
    await settle();
    return W;
  };

  {
    const W = await fresh(false);
    A.syncTap();
    await settle();
    ok(W.radio.length === 0 && gate.asks === 0, 'home before the answer: no Bluetooth, and nothing asked', W.radio.join(' '));
    V().goReceive();
    await settle();
    ok(gate.asks === 1 && A.state.screen === 'home' && W.radio.length === 0, 'the first RECEIVE asks first, and starts nothing yet', A.state.screen);
    await answer();
    ok(A.state.screen === 'amount' && A.state.flow === 'receive', 'APPROVE: on into the receive', A.state.screen + ' ' + A.state.flow);
    await settle();
    ok(W.radio.indexOf('tapReceive (early)') >= 0, 'and only now does the receive screen go on the air', W.radio.join(' '));
  }
  {
    const W = await fresh(false);
    V().goSend();
    await settle();
    ok(gate.asks === 1 && A.state.screen === 'home' && W.radio.length === 0, 'the first SEND asks first, before its screen listens');
    await answer();
    await settle();
    ok(A.state.screen === 'sendHow' && W.radio.indexOf('tapPay') >= 0, 'answered: SEND opens and listens for a phone to pay', A.state.screen + ' ' + W.radio.join(' '));
  }
  {
    // reached without RECEIVE or SEND: asked where it is, with the screen left as it is
    const W = await fresh(false, { screen: 'amount', flow: 'receive', stack: ['home'] });
    A.syncTap();
    await settle();
    ok(gate.asks === 1 && W.radio.length === 0 && A.state.screen === 'amount', 'a receive screen reached another way asks there, and is not on the air before', W.radio.join(' '));
    await answer();
    await settle();
    ok(W.radio.indexOf('tapReceive (early)') >= 0, 'and goes on the air once answered', W.radio.join(' '));
    const W2 = await fresh(false, { screen: 'sendHow', flow: 'send', stack: ['home'] });
    A.syncTap();
    await settle();
    ok(gate.asks === 1 && W2.radio.length === 0, 'SEND reached another way asks there, and is not listening before');
  }
  {
    // TAP pressed on a screen that does not arm itself (BLUETOOTH TAP off): the question, then the press
    w.localStorage.setItem('foxy.tap.auto', 'off');
    const W = await fresh(false, { screen: 'confirm', flow: 'receive', stack: ['home', 'amount'], invoice: 'lnbc10n1foxytest',
      recvRail: 'LIGHTNING', network: 'LIGHTNING', recvAmount: 1000 });
    W.classify = (t) => (/^lnbc/.test(String(t)) ? 'invoice' : 'unknown');
    W.amountOf = () => 1000;
    A.syncTap();
    await settle();
    ok(gate.asks === 0 && W.radio.length === 0 && !!A.tapOffering(), 'BLUETOOTH TAP off: the invoice screen asks nothing by itself', JSON.stringify(A.tapOffering()));
    A.tapArm();
    await settle();
    ok(gate.asks === 1 && !A.state.tapArmed && W.radio.length === 0, 'TAP asks first');
    await answer();
    await settle();
    ok(A.state.tapArmed === true && W.radio.indexOf('tapReceive') >= 0, 'and then is the press', W.radio.join(' '));
    w.localStorage.removeItem('foxy.tap.auto');
  }
  {
    // answered already (an older build, or iOS): nothing asked, as before
    const W = await fresh(true);
    A.syncTap();
    await settle();
    ok(W.radio.indexOf('tapPay') >= 0 && gate.asks === 0, 'answered already: home listens as it always did, nothing asked');
    V().goReceive();
    await settle();
    ok(gate.asks === 0 && A.state.screen === 'amount', 'and RECEIVE goes straight in');
  }
  {
    // the rule the app keeps when there is no gate to ask (foxy-tor-gate.js did not load)
    const keep = w.FoxyGate;
    w.FoxyGate = undefined;
    w.webkit = { messageHandlers: { foxy: { postMessage() {} } } };
    w.__foxyLaunch = { bluetooth: 'notDetermined' };
    ok(A.bluetoothAnswered() === false, 'no gate, a phone, iOS never asked, never answered here: not answered');
    w.__foxyLaunch = { bluetooth: 'allowed' };
    ok(A.bluetoothAnswered() === true, 'no gate, iOS allowed it: answered');
    w.__foxyLaunch = { bluetooth: 'notDetermined' };
    w.localStorage.setItem('foxy.bt.asked', 'rejected');
    ok(A.bluetoothAnswered() === true, 'no gate, answered on an older build: answered');
    w.localStorage.removeItem('foxy.bt.asked');
    let went = 0;
    A.bluetoothAsk(() => { went += 1; });
    ok(went === 1 && A.bluetoothAnswered() === false, 'no gate to ask with: the way on goes on, and Bluetooth stays off');
    delete w.webkit; delete w.__foxyLaunch;
    w.FoxyGate = keep;
  }
  {
    // somebody else's card held to the phone opens SET AMOUNT: a card payment, which needs no Bluetooth, so the question
    // is not put over it (red team 2026-11-20, C-3); out of it, the first RECEIVE asks as ever
    const W = await fresh(false);
    A.cardTapAct({ kind: 'other', key: '' });
    await settle();
    A.syncTap();
    await settle();
    ok(A.state.screen === 'amount' && A.state.flow === 'receive' && gate.asks === 0 && W.radio.length === 0,
      'a card payment\'s SET AMOUNT: no Bluetooth question over it, and no Bluetooth', A.state.screen + ' asks=' + gate.asks + ' ' + W.radio.join(' '));
    A.setState({ recvAmount: 1000, amount: '10' });
    await settle();
    A.syncTap();
    await settle();
    ok(gate.asks === 0, 'nor while that receive lasts');
    A.setState({ screen: 'home', stack: [], flow: '' });
    await settle();
    V().goReceive();
    await settle();
    ok(gate.asks === 1 && A.state.screen === 'home', 'back on home, the first RECEIVE asks as before');
    await answer();
    await settle();
  }
  {
    // never over the PIN lock (red team 2026-11-20, C-4): held, and asked once it is unlocked
    A._pinLocked = true;
    const W = await fresh(false, { screen: 'amount', flow: 'receive', stack: ['home'] });
    A.syncTap();
    await settle();
    ok(gate.asks === 0 && W.radio.length === 0, 'a receive screen behind the PIN lock: no Bluetooth question over the lock', 'asks=' + gate.asks);
    A._pinLocked = false;
    A.syncTap();
    await settle();
    ok(gate.asks === 1, 'unlocked: asked there');
    await answer();
  }
  // ---- 7: REJECT holds (the keeper, 2026-11-20; red team 2026-11-20, C-2) ----
  const invoiceScreen = { screen: 'confirm', flow: 'receive', stack: ['home', 'amount'], invoice: 'lnbc10n1foxytest',
    recvRail: 'LIGHTNING', network: 'LIGHTNING', recvAmount: 1000 };
  const payable = (W) => { W.classify = (t) => (/^lnbc/.test(String(t)) ? 'invoice' : 'unknown'); W.amountOf = () => 1000; };
  {
    // REJECT at the first RECEIVE: on into SET AMOUNT, with Bluetooth off, and still off after the retry clocks
    const W = await fresh(false);
    V().goReceive();
    await settle();
    await answer(REJECT);
    await settle();
    for (let i = 0; i < 3; i++) { A.syncTap(); await settle(); }
    ok(A.state.screen === 'amount' && A.state.flow === 'receive' && W.radio.length === 0 && !A.state.tapArmed,
      'REJECT at the first RECEIVE: on into SET AMOUNT, and Bluetooth is not started', A.state.screen + ' ' + W.radio.join(' '));
    await sleep(1600);
    A.syncTap();
    await settle();
    ok(W.radio.length === 0 && gate.asks === 1, 'nor by any clock after, and the question is not put again', W.radio.join(' ') + ' asks=' + gate.asks);
    // on to the invoice screen, which arms itself after APPROVE: not after REJECT
    payable(W);
    A.setState(invoiceScreen);
    await settle();
    A.syncTap();
    await settle();
    ok(W.radio.length === 0 && !A.state.tapArmed && !!A.tapOffering(), 'the invoice screen does not arm itself after REJECT', W.radio.join(' '));
    // a shake is not a press
    A.tapHeard({ side: 'receive', stage: 'shake' });
    await settle();
    ok(W.radio.length === 0 && !A.state.tapArmed && /^rejected/.test(btSaid()), 'a shake starts nothing after REJECT', W.radio.join(' '));
    // the person presses TAP: Bluetooth starts, and the press is their yes from then on
    V().tapArm();
    await settle();
    ok(A.state.tapArmed === true && W.radio.indexOf('tapReceive') >= 0 && gate.asks === 1,
      'REJECT, then TAP pressed: on the air, with no question put again', W.radio.join(' ') + ' asks=' + gate.asks);
    ok(/^approved by pressing TAP/.test(btSaid()), 'and the press is written down over the REJECT', btSaid());
    A.setState({ screen: 'home', stack: [], flow: '', tapArmed: false });
    await settle();
    A.syncTap();
    await settle();
    ok(W.radio.indexOf('tapPay') >= 0, 'home listens from then on, as after APPROVE', W.radio.join(' '));
  }
  {
    // REJECT at the first SEND: SEND opens, and neither it nor home listens
    const W = await fresh(false);
    V().goSend();
    await settle();
    await answer(REJECT);
    await settle();
    ok(A.state.screen === 'sendHow' && W.radio.length === 0, 'REJECT at the first SEND: SEND opens, and does not listen', A.state.screen + ' ' + W.radio.join(' '));
    A.setState({ screen: 'home', stack: [], flow: '' });
    await settle();
    for (let i = 0; i < 3; i++) { A.syncTap(); await settle(); }
    ok(W.radio.length === 0 && gate.asks === 1, 'nor does home, and nothing asks again', W.radio.join(' '));
  }
  {
    // REJECT on an earlier launch: this launch reads it (the gate says answered, and REJECT), and holds it everywhere
    const W = await fresh(true, null, REJECT);
    A.syncTap();
    await settle();
    ok(W.radio.length === 0 && gate.asks === 0, 'relaunched after REJECT: home does not listen, and nothing is asked', W.radio.join(' '));
    V().goReceive();
    await settle();
    for (let i = 0; i < 3; i++) { A.syncTap(); await settle(); }
    ok(A.state.screen === 'amount' && gate.asks === 0 && W.radio.length === 0,
      'relaunched after REJECT: RECEIVE opens straight in, and starts no Bluetooth', A.state.screen + ' ' + W.radio.join(' '));
    A.setState({ screen: 'home', stack: [], flow: '' });
    await settle();
    V().goSend();
    await settle();
    ok(A.state.screen === 'sendHow' && W.radio.length === 0, 'and SEND opens and does not listen', A.state.screen + ' ' + W.radio.join(' '));
    // back from the background: the page wakes and updates; still nothing
    A.setState({ screen: 'home', stack: [], flow: '' });
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    await settle();
    A.syncTap();
    await settle();
    ok(W.radio.length === 0, 'and back in front, still nothing', W.radio.join(' '));
  }
  {
    // the till's SET AMOUNT, its home, after REJECT: does not arm itself
    const W = await fresh(true, { screen: 'amount', flow: 'receive', stack: [], till: { role: 'keeper', since: 0 } }, REJECT);
    for (let i = 0; i < 3; i++) { A.syncTap(); await settle(); }
    ok(W.radio.length === 0 && !A.state.tapArmed, 'a till after REJECT: its SET AMOUNT starts no Bluetooth', W.radio.join(' '));
    A.setState({ till: null, screen: 'home', stack: [], flow: '' });
    await settle();
  }
  {
    // with BLUETOOTH TAP off as well, REJECT then TAP: on the air
    w.localStorage.setItem('foxy.tap.auto', 'off');
    const W = await fresh(true, invoiceScreen, REJECT);
    payable(W);
    A.syncTap();
    await settle();
    ok(W.radio.length === 0, 'BLUETOOTH TAP off, after REJECT: nothing by itself');
    A.tapArm();
    await settle();
    ok(A.state.tapArmed === true && W.radio.indexOf('tapReceive') >= 0, 'and TAP starts it', W.radio.join(' '));
    w.localStorage.removeItem('foxy.tap.auto');
  }
  {
    // TAP pressed before the question was answered, then REJECT: REJECT is the later word, and the next TAP starts it
    w.localStorage.setItem('foxy.tap.auto', 'off');
    const W = await fresh(false, invoiceScreen);
    payable(W);
    A.tapArm();
    await settle();
    ok(gate.asks === 1 && W.radio.length === 0, 'TAP before the answer: the question first');
    await answer(REJECT);
    await settle();
    ok(!A.state.tapArmed && W.radio.length === 0, 'REJECT on it: the press is not carried out', W.radio.join(' '));
    A.tapArm();
    await settle();
    ok(A.state.tapArmed === true && W.radio.indexOf('tapReceive') >= 0 && gate.asks === 1, 'the next TAP starts it, with no question', W.radio.join(' '));
    w.localStorage.removeItem('foxy.tap.auto');
  }
  {
    // the store refuses the yes (red team 2026-11-20, M2): the REJECT stands, nothing is armed, and the store says why
    const W = await fresh(true, invoiceScreen, REJECT);
    payable(W);
    const toasts = [];
    const keepToast = A.toast, keepPressed = w.FoxyGate.bluetoothPressed;
    A.toast = (m) => { toasts.push(String(m)); };
    w.FoxyGate.bluetoothPressed = () => { throw new Error('The store is full.'); };
    A.tapArm();
    await settle();
    A.syncTap();
    await settle();
    ok(!A.state.tapArmed && !V().tapArmedShown && W.radio.length === 0 && /^rejected/.test(btSaid()) && toasts.join(' | ') === 'The store is full.',
      'TAP after REJECT with the store full: no TAP HERE card, no radio, and the store\'s words', toasts.join(' | ') + ' armed=' + A.state.tapArmed);
    A.toast = keepToast; w.FoxyGate.bluetoothPressed = keepPressed;
  }
  {
    // one gate (red team 2026-11-20, L3): syncTap asks bluetoothMayStart and nothing else
    const keep = A.bluetoothMayStart;
    A.bluetoothMayStart = () => false;
    const W = await fresh(true);
    A.syncTap();
    await settle();
    const off = W.radio.length === 0;
    A.bluetoothMayStart = keep;
    A.syncTap();
    await settle();
    ok(off && W.radio.indexOf('tapPay') >= 0, 'syncTap starts Bluetooth only on bluetoothMayStart', W.radio.join(' '));
  }
  // TAP pressed after REJECT, for each thing iOS can say (the owner, 2026-11-20)
  for (const ios of ['denied', 'restricted']) {
    // iOS refused or restricts it at launch. The press is the yes and the phone is asked, which reads iOS as it is now
    // (round 2, L-C); still refused, it says `denied`: BLUETOOTH NOT ALLOWED with OPEN SETTINGS, and no TAP HERE card
    // over the refused radio (L-B). The person allows it in Settings and comes back with no relaunch: TAP asks the
    // phone again, and this time it is on the air.
    const W = await fresh(true, invoiceScreen, REJECT);
    payable(W);
    w.__foxyLaunch = { bluetooth: ios };
    const cards = [];
    const keepCard = A.blockedCard;
    A.blockedCard = (id, o) => { cards.push(id + ': ' + o.title + ' / ' + o.reason + ' / ' + o.retry); };
    A.tapArm();
    await settle();
    ok(W.radio.indexOf('tapReceive') >= 0 && /^approved by pressing TAP/.test(btSaid()) && cards.length === 0,
      'REJECT, iOS said ' + ios + ' at launch, TAP pressed: the yes is written and the phone is asked', W.radio.join(' ') + ' ' + btSaid());
    A.tapHeard({ side: 'receive', stage: 'denied' });
    await settle();
    ok(cards.join(' | ') === 'bluetoothDenied: BLUETOOTH NOT ALLOWED / Tap to pay needs Bluetooth, and Foxy was not allowed to use it. Turn it on for Foxy in Settings. / OPEN SETTINGS'
      && !V().tapArmedShown,
      'the phone says iOS refuses: BLUETOOTH NOT ALLOWED with OPEN SETTINGS, and no HOLD A PHONE HERE', cards.join(' | ') + ' card=' + V().tapArmedShown);
    const before = W.radio.length;
    A.tapArm();
    await settle();
    ok(W.radio.length > before && cards.length === 1 && A.state.tapArmed === true && V().tapArmedShown === true,
      'back from Settings, no relaunch: TAP asks the phone again, and with no refusal it is on the air', W.radio.join(' ') + ' cards=' + cards.length);
    A.blockedCard = keepCard;
    delete w.__foxyLaunch;
  }
  {
    // iOS never asked: the press is the yes and the radio starts (iOS's own prompt, once, is the phone's: not seen here)
    const W = await fresh(true, invoiceScreen, REJECT);
    payable(W);
    w.__foxyLaunch = { bluetooth: 'notDetermined' };
    A.tapArm();
    await settle();
    ok(A.state.tapArmed === true && W.radio.indexOf('tapReceive') >= 0 && /^approved by pressing TAP/.test(btSaid()),
      'REJECT, iOS never asked, TAP pressed: on the air (where iOS asks its own question)', W.radio.join(' '));
    delete w.__foxyLaunch;
  }
  {
    // iOS allowed: a yes already, so the invoice screen arms itself with no press, and nothing is asked
    const keep = w.FoxyGate;
    const W = await fresh(true, null, REJECT);
    w.FoxyGate = undefined;
    w.__foxyLaunch = { bluetooth: 'allowed' };
    payable(W);
    A.setState(invoiceScreen);
    await settle();
    A.syncTap();
    await settle();
    ok(A.state.tapArmed === true && W.radio.indexOf('tapReceive') >= 0 && gate.asks === 0,
      'an older REJECT, iOS allowed: the invoice screen arms itself, nothing asked', W.radio.join(' '));
    delete w.__foxyLaunch;
    w.FoxyGate = keep;
  }
  {
    // a payer has no TAP (red team 2026-11-20, M1): SETTINGS > BLUETOOTH TAP reads OFF while REJECT stands, and switching
    // it on is the yes; home then listens (where iOS asks its own question, if it never has)
    const W = await fresh(true, { open0: true }, REJECT);
    await openMenuSection(A, 'SETTINGS');
    const row = () => V().menuItems.find((x) => x.label === 'BLUETOOTH TAP');
    ok(row() && row().swX === '0px' && W.radio.length === 0, 'after REJECT, BLUETOOTH TAP reads OFF', row() && row().swX);
    row().tap();
    await settle();
    ok(row().swX === '18px' && /^approved by pressing TAP/.test(btSaid()), 'switched on: ON, and the yes is written down', row().swX + ' ' + btSaid());
    A.setState({ open0: false, screen: 'home', stack: [], flow: '' });
    await settle();
    A.syncTap();
    await settle();
    ok(W.radio.indexOf('tapPay') >= 0, 'and home listens for a phone to pay', W.radio.join(' '));
    // with no REJECT the switch is what it was: ON, and switched off it is off
    await fresh(true, { open0: true });
    await openMenuSection(A, 'SETTINGS');
    ok(row().swX === '18px', 'with no REJECT it reads ON as before');
    row().tap();
    await settle();
    ok(row().swX === '0px' && w.localStorage.getItem('foxy.tap.auto') === 'off', 'and switches off as before');
    w.localStorage.removeItem('foxy.tap.auto');
  }
  {
    // the switch after REJECT with iOS refusing Bluetooth at launch: the yes goes through to the phone, and BLUETOOTH NOT
    // ALLOWED comes only when the phone says iOS still refuses
    const W = await fresh(true, { open0: true }, REJECT);
    w.__foxyLaunch = { bluetooth: 'denied' };
    const cards = [];
    const keepCard = A.blockedCard;
    A.blockedCard = (id) => { cards.push(id); };
    await openMenuSection(A, 'SETTINGS');
    const row = () => V().menuItems.find((x) => x.label === 'BLUETOOTH TAP');
    row().tap();
    await settle();
    A.setState({ open0: false, screen: 'home', stack: [], flow: '' });
    await settle();
    A.syncTap();
    await settle();
    ok(row().swX === '18px' && W.radio.indexOf('tapPay') >= 0 && cards.length === 0 && /^approved by pressing TAP/.test(btSaid()),
      'REJECT, iOS refused at launch, switch on: ON, the yes written, and the phone asked', row().swX + ' ' + W.radio.join(' '));
    A.tapHeard({ side: 'pay', stage: 'denied' });
    await settle();
    ok(cards.join(' ') === 'bluetoothDenied', 'and the phone saying iOS refuses brings BLUETOOTH NOT ALLOWED', cards.join(' '));
    A.blockedCard = keepCard;
    delete w.__foxyLaunch;
  }
  // ---- BLUETOOTH TAP off is tap to pay off everywhere (the keeper, 2026-11-20; round 2, L-A) ----
  {
    const W = await fresh(true, { open0: true });
    const stops = [];
    W.tapPayStop = () => { stops.push('tapPayStop'); return Promise.resolve(); };
    ok(W.radio.indexOf('tapPay') >= 0, 'switch on (APPROVE): home listens');
    await openMenuSection(A, 'SETTINGS');
    const row = () => V().menuItems.find((x) => x.label === 'BLUETOOTH TAP');
    row().tap();
    await settle();
    A.setState({ open0: false, screen: 'home', stack: [], flow: '' });
    await settle();
    const heard = W.radio.length;
    for (let i = 0; i < 3; i++) { A.syncTap(); await settle(); }
    ok(row().swX === '0px' && stops.length >= 1 && W.radio.length === heard, 'switched OFF: the listen on home stops, and none starts', 'stops=' + stops.length + ' ' + W.radio.join(' '));
    V().goSend();
    await settle();
    A.syncTap();
    await settle();
    ok(A.state.screen === 'sendHow' && W.radio.length === heard, 'SEND does not listen with it off', W.radio.join(' '));
    A.setState({ screen: 'home', stack: [], flow: '' });
    await settle();
    V().goReceive();
    await settle();
    A.syncTap();
    await settle();
    ok(A.state.screen === 'amount' && W.radio.length === heard, 'RECEIVE\'s SET AMOUNT is not on the air with it off', W.radio.join(' '));
    payable(W);
    A.setState(invoiceScreen);
    await settle();
    A.syncTap();
    await settle();
    ok(!A.state.tapArmed && W.radio.length === heard, 'the invoice screen does not arm itself with it off', W.radio.join(' '));
    A.tapArm();
    await settle();
    ok(A.state.tapArmed === true && W.radio.indexOf('tapReceive') >= 0 && w.localStorage.getItem('foxy.tap.auto') === 'off',
      'TAP pressed there: that screen goes on the air, and the switch stays OFF', W.radio.join(' '));
    A.setState({ screen: 'home', stack: [], flow: '', tapArmed: false });
    await settle();
    A.syncTap();
    await settle();
    ok(W.radio.filter((x) => x === 'tapPay').length === 1, 'and back on home it still does not listen', W.radio.join(' '));
    w.localStorage.removeItem('foxy.tap.auto');
    A.syncTap();
    await settle();
    ok(W.radio.filter((x) => x === 'tapPay').length === 2, 'switched on again: home listens', W.radio.join(' '));
  }
  {
    // a till with the switch off: its SET AMOUNT (its home) is not on the air
    w.localStorage.setItem('foxy.tap.auto', 'off');
    const W = await fresh(true, { screen: 'amount', flow: 'receive', stack: [], till: { role: 'keeper', since: 0 } });
    for (let i = 0; i < 3; i++) { A.syncTap(); await settle(); }
    ok(W.radio.length === 0 && !A.state.tapArmed, 'a till with BLUETOOTH TAP off: its SET AMOUNT starts no Bluetooth', W.radio.join(' '));
    A.setState({ till: null, screen: 'home', stack: [], flow: '' });
    await settle();
    w.localStorage.removeItem('foxy.tap.auto');
  }
  {
    // REJECT, switched ON (the yes), then OFF again: home stops listening (round 2, Q1)
    const W = await fresh(true, { open0: true }, REJECT);
    const stops = [];
    W.tapPayStop = () => { stops.push('tapPayStop'); return Promise.resolve(); };
    await openMenuSection(A, 'SETTINGS');
    const row = () => V().menuItems.find((x) => x.label === 'BLUETOOTH TAP');
    row().tap();
    await settle();
    const on = W.radio.filter((x) => x === 'tapPay').length;
    row().tap();
    await settle();
    A.setState({ open0: false, screen: 'home', stack: [], flow: '' });
    await settle();
    A.syncTap();
    await settle();
    ok(on === 1 && row().swX === '0px' && stops.length >= 1 && W.radio.filter((x) => x === 'tapPay').length === 1,
      'REJECT, switched ON (home listens) then OFF: the listen stops, and none starts', row().swX + ' stops=' + stops.length + ' ' + W.radio.join(' '));
    w.localStorage.removeItem('foxy.tap.auto');
  }
  {
    // a tap being talked about when the switch goes off is left alone (the price talk, a payment crossing)
    const W = await fresh(true);
    const stops = [];
    W.tapPayStop = () => { stops.push('tapPayStop'); return Promise.resolve(); };
    A._tapTalking = true;
    w.localStorage.setItem('foxy.tap.auto', 'off');
    A.syncTap();
    await settle();
    ok(stops.length === 0, 'switched off while a tap is being talked about: its link is not let go', 'stops=' + stops.length);
    A._tapTalking = false;
    w.localStorage.removeItem('foxy.tap.auto');
  }
  {
    // APPROVE, then iOS refuses (round 2, L-B): TAP pressed, the phone says denied: no HOLD A PHONE HERE over it
    w.localStorage.setItem('foxy.tap.auto', 'off');
    const W = await fresh(true, invoiceScreen);
    payable(W);
    const cards = [];
    const keepCard = A.blockedCard;
    A.blockedCard = (id) => { cards.push(id); };
    A.tapArm();
    await settle();
    ok(V().tapArmedShown === true, 'TAP pressed: TAP HERE over the code');
    A.tapHeard({ side: 'receive', stage: 'denied' });
    await settle();
    ok(!V().tapArmedShown && cards.join(' ') === 'bluetoothDenied', 'the phone says iOS refuses: the TAP HERE card goes, and BLUETOOTH NOT ALLOWED says why', 'card=' + V().tapArmedShown + ' ' + cards.join(' '));
    A.setState({ tapRecvStage: 'off', tapCardOff: false, tapArmed: true });
    await settle();
    ok(!V().tapArmedShown, 'nor over a radio that is switched off');
    A.blockedCard = keepCard;
    w.localStorage.removeItem('foxy.tap.auto');
    A.setState({ screen: 'home', stack: [], flow: '', tapArmed: false, tapRecvStage: '' });
    await settle();
  }
  {
    /* The TAP HERE card's X (the keeper, 2026-11-27, as CONNECT TO PAY's): the card goes and the QR is back, the phone still on the
     * air; the waves bring the card back */
    w.localStorage.setItem('foxy.tap.auto', 'off');
    const W = await fresh(true, invoiceScreen);
    payable(W);
    A.tapArm();
    await settle();
    const xEl = () => w.document.querySelector('[data-tap-card-x]');
    ok(V().tapArmedShown === true && !!xEl(), 'TAP pressed: TAP HERE over the code, with an X on it');
    xEl().dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    ok(!V().tapArmedShown && !xEl() && A.state.tapArmed === true && !!w.document.querySelector('[data-req-qr]'),
      'its X: the card goes, the QR is back, the phone still on the air', JSON.stringify({ card: V().tapArmedShown, armed: A.state.tapArmed }));
    V().tapArm();
    await settle();
    ok(V().tapArmedShown === true && !!xEl(), 'the waves again: TAP HERE is back, with its X');
    w.localStorage.removeItem('foxy.tap.auto');
    A.setState({ screen: 'home', stack: [], flow: '', tapArmed: false, tapRecvStage: '' });
    await settle();
  }
  {
    // round 3, R3: iOS refusing, TAP pressed twice on one screen. The stand-in phone is the real one's shape: a receiver
    // reports iOS's answer once, when it is built; one already armed says nothing on a second start
    // (FoxyBridge+Tap.swift `handleTapReceiveStart`, TapLink.swift `arm`); a stop retires it. Each listen is a new payer
    // and reports afresh (`handleTapPayStart` ends the last one first).
    w.localStorage.setItem('foxy.tap.auto', 'off');
    const W = await fresh(true, invoiceScreen);
    payable(W);
    let rx = false;
    W.tapReceive = (offer, early) => {
      W.radio.push('tapReceive' + (early ? ' (early)' : ''));
      if (!rx) { rx = true; setTimeout(() => A.tapHeard({ side: 'receive', stage: 'denied' }), 5); }
      return Promise.resolve('ok');
    };
    W.tapReceiveStop = () => { W.radio.push('tapReceiveStop'); rx = false; return Promise.resolve(); };
    const cards = [];
    const keepCard = A.blockedCard;
    A.blockedCard = (id) => { cards.push(id); };
    A.tapArm();
    await settle();
    ok(cards.length === 1 && !V().tapArmedShown, 'iOS refuses, TAP: BLUETOOTH NOT ALLOWED, no TAP HERE', cards.join(' ') + ' card=' + V().tapArmedShown);
    A.tapArm();
    await settle();
    await settle();
    ok(cards.length === 2 && !V().tapArmedShown && W.radio.indexOf('tapReceiveStop') >= 0,
      'TAP again on the same screen: a fresh receiver, iOS read again, BLUETOOTH NOT ALLOWED again, and still no TAP HERE',
      'cards=' + cards.length + ' card=' + V().tapArmedShown + ' ' + W.radio.join(' '));
    A.blockedCard = keepCard;
    A.setState({ screen: 'home', stack: [], flow: '', tapArmed: false, tapRecvStage: '' });
    await settle();
    w.localStorage.removeItem('foxy.tap.auto');
  }
  {
    // the pay side: iOS refusing, BLUETOOTH TAP switched off and on again: a new listen, read afresh, and the card
    const W = await fresh(true, { open0: true });
    W.tapPay = () => { W.radio.push('tapPay'); setTimeout(() => A.tapHeard({ side: 'pay', stage: 'denied' }), 5); return new Promise(() => {}); };
    W.tapPayStop = () => { W.radio.push('tapPayStop'); return Promise.resolve(); };
    const cards = [];
    const keepCard = A.blockedCard;
    A.blockedCard = (id) => { cards.push(id); };
    await openMenuSection(A, 'SETTINGS');
    const row = () => V().menuItems.find((x) => x.label === 'BLUETOOTH TAP');
    row().tap();
    await settle();
    row().tap();
    await settle();
    A.setState({ open0: false, screen: 'home', stack: [], flow: '' });
    await settle();
    A.syncTap();
    await settle();
    ok(row().swX === '18px' && cards.join(' ') === 'bluetoothDenied' && W.radio.filter((x) => x === 'tapPay').length >= 1,
      'APPROVE, iOS refuses, switched off and on: a new listen, and BLUETOOTH NOT ALLOWED', cards.join(' ') + ' ' + W.radio.join(' '));
    A.blockedCard = keepCard;
  }
  {
    // APPROVE is as it was: the first RECEIVE goes on the air, and home listens, with no press
    const W = await fresh(false);
    V().goReceive();
    await settle();
    await answer(APPROVE);
    await settle();
    ok(W.radio.indexOf('tapReceive (early)') >= 0, 'APPROVE: the receive screen goes on the air by itself, as before', W.radio.join(' '));
    A.setState({ screen: 'home', stack: [], flow: '', tapArmed: false });
    await settle();
    A.syncTap();
    await settle();
    ok(W.radio.indexOf('tapPay') >= 0, 'and home listens', W.radio.join(' '));
  }
  {
    // the app's own line, with no gate loaded: REJECT read from the store
    const keep = w.FoxyGate;
    w.FoxyGate = undefined;
    w.localStorage.setItem('foxy.bt.asked', REJECT);
    ok(!!A.bluetoothRejected && A.bluetoothRejected() === true && A.bluetoothMayStart() === false, 'no gate, REJECT written down: Bluetooth may not start');
    w.localStorage.setItem('foxy.bt.asked', APPROVE);
    ok(!!A.bluetoothRejected && A.bluetoothRejected() === false && A.bluetoothMayStart() === true, 'no gate, APPROVE written down: it may');
    // an older REJECT, and iOS shows Bluetooth allowed: a yes, and home listens as after APPROVE
    const W = await fresh(true, null, 'rejected; iOS asks when Bluetooth is first needed');
    w.FoxyGate = undefined;
    w.__foxyLaunch = { bluetooth: 'allowed' };
    A.syncTap();
    await settle();
    ok(W.radio.indexOf('tapPay') >= 0 && btSaid() === 'approved: iOS shows Bluetooth allowed',
      'no gate, an older REJECT and iOS allowed since: home listens, and the yes is written down', W.radio.join(' ') + ' | ' + btSaid());
    const W2 = await fresh(true, null, 'rejected; iOS asks when TAP is pressed; iOS said allowed');
    w.FoxyGate = undefined;
    A.syncTap();
    await settle();
    ok(W2.radio.length === 0 && /^rejected/.test(btSaid()), 'no gate, a REJECT given over iOS\'s allow: it holds', W2.radio.join(' '));
    delete w.__foxyLaunch;
    w.localStorage.removeItem('foxy.bt.asked');
    w.FoxyGate = keep;
  }
  {
    // SHARE DIAGNOSTICS reads ON only once the phone holds the notice as seen (red team 2026-11-20, A-2)
    await fresh(true, { open0: true });
    const row = (label) => V().menuItems.find((x) => x.label === label);
    A._diag = { beta: true, on: true, seen: false, count: 0, addressed: false, envelope: '', waiting: [] };
    await openMenuSection(A, 'SETTINGS');
    ok(row('SHARE DIAGNOSTICS') && row('SHARE DIAGNOSTICS').swX === '0px' && !row('DIAGNOSTICS'),
      'a beta whose notice the phone never heard of: SHARE DIAGNOSTICS reads off, and no DIAGNOSTICS row', row('SHARE DIAGNOSTICS') && row('SHARE DIAGNOSTICS').swX);
    A._diag = Object.assign({}, A._diag, { seen: true });
    A.setState({ menuTick: (A.state.menuTick || 0) + 1 });
    await settle();
    ok(row('SHARE DIAGNOSTICS').swX === '18px' && !!row('DIAGNOSTICS'), 'seen and on: it reads on, with DIAGNOSTICS under it');
    A._diag = null;
  }
  {
    // TERMS and PRIVACY POLICY, in SETTINGS
    await fresh(true, { open0: true });
    await openMenuSection(A, 'SETTINGS');
    const labels = V().menuItems.map((x) => x.label);
    ok(labels.indexOf('TERMS') >= 0 && labels.indexOf('PRIVACY POLICY') === labels.indexOf('TERMS') + 1, 'SETTINGS has TERMS and PRIVACY POLICY', labels.join(', '));
    V().menuItems.find((x) => x.label === 'TERMS').tap();
    await settle();
    await fresh(true, { open0: true });
    await openMenuSection(A, 'SETTINGS');
    V().menuItems.find((x) => x.label === 'PRIVACY POLICY').tap();
    await settle();
    ok(shown.join(' ') === 'terms privacy', 'each opens its text', shown.join(' '));
  }

  console.log('');
  console.log(failed ? failed + ' failed, ' + passed + ' passed' : passed + ' passed, 0 failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + (e && e.stack || e)); process.exit(1); });

// ---- the page, as render-snapshots.js builds it -------------------------------------------------
function buildPage() {
  const shell = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'page.json'), 'utf8'));
  const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'build', 'foxy-app.js'), 'utf8');
  const open = shell.open.replace(/data-props="([^"]*)"/, (m, v) => {
    const props = JSON.parse(v.replace(/&quot;/g, '"'));
    props.startStatic = { default: true };
    return 'data-props="' + JSON.stringify(props).replace(/"/g, '&quot;') + '"';
  });
  return markup.replace(/<script src="64b433ba-[^"]*"><\/script>/, '').replace(shell.marker, () => open + app + '</script>');
}

function mount(page) {
  const assets = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shell', 'manifest.json'), 'utf8'));
  const unpack = (uuid) => fs.readFileSync(path.join(ROOT, assets.find((a) => a.uuid === uuid).file), 'utf8');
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
  run(unpack('8d4aa6b2-16cb-4c42-a6f2-d85feb8c0047'));
  run(unpack('93c76fbd-259d-463c-a60d-5ed97ad7e690'));
  const dc = w.document.querySelector('script[type="text/x-dc"]');
  run('window.__foxyComponentFactory = function (DCLogic, StreamableLogic, React) {\n' + dc.textContent
    + '\n;return (typeof Component!=="undefined"&&Component)||undefined;\n};');
  run('(function(){var f=window.__foxyComponentFactory;window.__foxyComponentFactory=function(a,b,R){'
    + 'var C=f(a,b,R);return class extends C{constructor(p){super(p);window.__logic=this;}};};})();');
  run(fs.readFileSync(path.join(ROOT, 'build', 'foxy-render.js'), 'utf8'));
  return { dom, w, errors };
}

// ---- a stand-in wallet with what the home screen and the menu read (as tests/remind.js) -------------------------------
function stubWallet() {
  const MINT = 'https://forge.example.com';
  const W = {
    connected: true, mintUrl: MINT,
    mintHost() { return String(W.mintUrl).replace(/^https?:\/\//, ''); },
    mints: () => [MINT],
    qr: (text) => 'data:image/svg+xml;stub,' + encodeURIComponent(String(text).slice(0, 24)),
    tagsFor: () => ({}), tag() {}, backedUp: () => true,
    pinIsSet: () => false, faceLock: () => false, screenLocked: () => false, secureChoice: () => 'none',
    reason: (e) => String((e && e.message) || e),
    unitName: (u) => String(u).toUpperCase(),
    balances: () => [{ unit: 'sat', amount: 50000, mint: MINT }],
    balanceAt: () => 50000, balanceSats: () => Promise.resolve(50000), balanceOf: (u) => (u === 'usd' ? 0 : 50000),
    rate: () => Promise.resolve(80000), agreedRate: () => Promise.resolve(80000),
    transactions: () => Promise.resolve([]),
    book: () => [], remember() {},
    listen() { return () => {}; },
    privacy: () => ({ tor: 'up', progress: 100, everUp: true, unprotected: false, offline: false, network: 'wifi', orbot: 'none', vpn: false }),
    mintUnits: () => ['sat'], twoUnits: () => false, walletChoice: () => ({ hold: '' }), heldIn: () => 0, recoveringIn: () => 0,
    primeLocks: () => Promise.resolve(1), openInbox: () => Promise.reject(new Error('no inbox here')), closeInbox() {},
    watch: () => () => {}, warm: () => Promise.resolve(true), defaultRail: () => 'LIGHTNING',
    lastToken: () => ({}), clearLastToken() {}, pendingMelts: () => [], splitPending: () => null,
    stopPreview() {}, notify() {},
    share() { return true; },
    fieldLog: () => Promise.resolve([{ at: Date.now(), text: '[foxy] a line', bad: false }]),
  };
  return W;
}

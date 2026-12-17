'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* diagnostics-reports.js — beta reports, the page's half (build/wallet/08j-diagnostics.js, build/app/26v-diagnostics.js) and the lists the
 * phone holds (Foxy/Debug/Diagnostics.swift, whose own rules FoxyTests/DiagnosticsTests.swift holds on a Mac).
 *
 *     node tests/diagnostics-reports.js
 *
 *   1  the wallet hands the phone only step, ms, outcome, code, counts, mint and card: anything else it was given stays
 *      behind, a mint goes as a shipped name or "other", counts only as numbers, and the time is measured from when the
 *      step began, never a number of the caller's; with no phone, or a phone that said it is not a beta, nothing at all
 *   2  every call in the page's sources names a step, an outcome and a code on the phone's lists, gives only those
 *      fields, and passes when its step began; the address the phone sends to is empty; the shipped mints agree
 *   3  docs/DIAGNOSTICS.md, the server's contract, lists exactly the phone's steps, codes and other lists
 *   4  the page: off a beta build no rows; no card of its own for a beta not yet told (the opening screen is the notice,
 *      tests/first-run.js) and the app never marks it seen; SETTINGS has the switch, which works before the notice was
 *      seen, and BETA REPORTS; off says so; the screen shows every waiting step word for word and DELETE asks
 *
 * Run `python3 tools/pack-index.py` first: this reads build/foxy-app.js and Web/foxy-wallet.js. */
process.env.TZ = 'UTC';
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { loadReal, openMenuSection, fakeMint, nativePhone } = require('./harness');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 120000).unref();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (e) { return ''; } };

// ---- the phone's lists, read from the Swift ---------------------------------------------------------------------------
const SWIFT = read('Foxy/Debug/Diagnostics.swift');
const setOf = (name) => {
  const m = new RegExp('static let ' + name + ': Set<String> = \\[([\\s\\S]*?)\\]').exec(SWIFT);
  return new Set(m ? [...m[1].replace(/\/\/[^\n]*/g, '').matchAll(/"([^"]*)"/g)].map((x) => x[1]) : []);
};
const STEPS = setOf('steps');
const OUTCOMES = setOf('outcomes');
const CODES = setOf('codes');
const MINTS = setOf('mints');
const CARDS = setOf('cards');
const NETS = setOf('nets');
const COUNTS = setOf('countNames');
const FIELDS = setOf('eventFields');
// (Build 33)
const SCREENS = setOf('screens');
const PATHS = setOf('findPaths');
const ANSWERS = setOf('findAnswers');
const HEATS = setOf('heats');
const GENS = setOf('gens');
const SHIPPED = (() => {
  const m = /static let shippedMintHosts: \[String: String\] = \[([\s\S]*?)\]/.exec(SWIFT);
  return m ? Object.fromEntries([...m[1].matchAll(/"([^"]+)": "([^"]+)"/g)].map((x) => [x[1], x[2]])) : {};
})();

(async () => {
  // ---- 1: the wallet over a stand-in phone ----
  {
    const sent = [];
    let answer = { beta: true, on: true, seen: true, count: 0, addressed: false, envelope: '', waiting: [] };
    const ctx = loadReal({
      bridge: (w, m) => {
        if (m.action !== 'betaStep' && m.action !== 'betaReports') return;
        sent.push(JSON.parse(JSON.stringify(m)));
        setTimeout(() => w.FoxyWallet._scanResult(m.id, m.action === 'betaStep' ? 'kept' : JSON.stringify(answer), null), 0);
      },
    });
    const W = ctx.W;
    ok(typeof W.diagStep === 'function' && typeof W.diagReports === 'function', 'the wallet has betaStep and betaReports');
    const began = Date.now() - 5635;
    W.diagStep('mint.swap', began, 'ok', {
      code: 'http.200', mint: 'https://mint.minibits.cash/Bitcoin', card: '2.3',
      counts: { pieces: 21, outputs: 3, amount: 'twenty-one hundred sats', note: { a: 1 } },
      amount: 2100, host: 'mint.minibits.cash', token: 'cashuBo2Ftd', invoice: 'lnbc21u1p', name: 'Bob', error: 'reset by 203.0.113.9',
    });
    await wait(30);
    const m = sent.find((x) => x.action === 'betaStep') || {};
    const keys = Object.keys(m).filter((k) => ['action', 'id', 'w', 'wg', 'dl'].indexOf(k) < 0).sort();
    ok(JSON.stringify(keys) === JSON.stringify(['card', 'code', 'counts', 'mint', 'ms', 'outcome', 'step']),
      'only the listed fields reach the phone', JSON.stringify(m));
    ok(m.mint === 'minibits', 'a shipped mint goes by its name, never its address', m.mint);
    ok(JSON.stringify(m.counts) === '{"pieces":21,"outputs":3}', 'counts go only as numbers', JSON.stringify(m.counts));
    ok(m.ms >= 5635 && m.ms < 5635 + 2000, 'the time is measured from when the step began', String(m.ms));
    const text = JSON.stringify(m);
    ok(['2100', 'cashuB', 'lnbc', 'Bob', '203.0.113', 'mint.minibits.cash', 'twenty'].every((s) => text.indexOf(s) < 0),
      'nothing private rides along', text);

    // (Build 32) a race's saved time goes as whole ms, for the phone to band; anything else is left behind
    sent.length = 0;
    W.diagStep('mint.race', began, 'ok', { code: 'race.twin', mint: 'https://forge.flashapp.me', saved: 1234.6 });
    W.diagStep('mint.race', began, 'ok', { code: 'race.first', saved: 'a lot' });
    W.diagStep('mint.race', began, 'ok', { code: 'race.first', saved: -5 });
    await wait(30);
    ok(sent.length === 3 && sent[0].saved === 1235 && !('saved' in sent[1]) && !('saved' in sent[2]) && sent[0].mint === 'forge',
      'saved goes only as a whole number of ms', JSON.stringify(sent));
    ok(typeof W.cardTapCount === 'function' && JSON.stringify(Object.keys(W.cardTapCount()).sort()) === '["sheets","taps"]',
      'the wallet counts card sheets and taps, and only counts');
    ok(W.diagCardOutcome({ card: 'gone' }) === 'cut' && W.diagCardOutcome({ card: 'refused' }) === 'refused' && W.diagCardOutcome(new Error('x')) === 'failed',
      'a card flow\'s outcome from its error');

    sent.length = 0;
    W.diagStep('mint.info', began, 'ok', { mint: 'https://my-own-mint.example/' });
    W.diagStep('mint.info', 'not a time', 'ok');
    W.diagStep('mint.info', Date.now() + 60000, 'ok');
    await wait(30);
    ok(sent.length === 1 && sent[0].mint === 'other', 'a mint the person added is "other"; a step with no real start is not sent',
      JSON.stringify(sent));

    // a phone that says it is not a beta: nothing more is sent
    answer = { beta: false, on: false, seen: false, count: 0, addressed: false, envelope: '', waiting: [] };
    const v = await W.diagReports('state');
    ok(v.beta === false, 'betaReports reads the phone\'s answer');
    sent.length = 0;
    W.diagStep('mint.info', began, 'ok');
    await wait(30);
    ok(sent.length === 0, 'off a beta build the page sends nothing more', JSON.stringify(sent));

    // switched off: nothing either
    answer = { beta: true, on: false, seen: true, count: 0, addressed: false, envelope: '', waiting: [] };
    await W.diagReports('off');
    ok(sent.length === 1 && sent[0].op === 'off', 'the switch goes to the phone as op "off"', JSON.stringify(sent));
    // onBeta replays current state and notifies on later betaReports calls (e.g. 'seen' from PROCEED)
    const heard = [];
    if (typeof W.onDiag === 'function') W.onDiag((st) => heard.push(st));
    answer = { beta: true, on: true, seen: true, count: 0, addressed: false, envelope: '', waiting: [] };
    await W.diagReports('seen');
    ok(typeof W.onDiag === 'function' && heard.length === 2 && heard[0].on === false && heard[1].on === true && heard[1].seen === true,
      'wallet onBeta replays current view and pushes updates when betaReports resolves', JSON.stringify(heard));
    W._onDiag({ beta: true, on: true, seen: true, count: 1 });
    ok(heard.length === 3 && heard[2].count === 1, 'wallet _onDiag hook forwards a state view to the onDiag listener', JSON.stringify(heard));
    // restore switched-off state for the next check
    answer = { beta: true, on: false, seen: true, count: 0, addressed: false, envelope: '', waiting: [] };
    await W.diagReports('off');
    sent.length = 0;
    W.diagStep('mint.info', began, 'ok');
    await wait(30);
    ok(sent.length === 0, 'switched off, the page sends nothing', JSON.stringify(sent));

    // no phone at all
    const bare = loadReal({}).W;
    let threw = false;
    try { bare.diagStep('mint.info', began, 'ok'); } catch (e) { threw = true; }
    const none = await bare.diagReports('state');
    ok(!threw && none.beta === false, 'with no phone: nothing, no error, not a beta');
    ok(W.diagMintName('https://forge.flashapp.me') === 'forge' && W.diagMintName('https://FORGE.flashapp.me/') === 'forge'
      && W.diagMintName('https://forge.flashapp.me.evil.example') === 'other' && W.diagMintName('') === 'other',
    'diagMintName: shipped names only');

    // (Build 33) the helpers other branches call: FIND LOST MONEY's outcome, REPORT A PROBLEM's, a screen's name, a long wait
    const sent2 = [];
    const c2 = loadReal({
      bridge: (w2, m) => {
        if (m.action !== 'betaStep' && m.action !== 'betaReports') return;
        sent2.push(JSON.parse(JSON.stringify(m)));
        setTimeout(() => w2.FoxyWallet._scanResult(m.id, m.action === 'betaStep' ? 'queued'
          : JSON.stringify({ beta: true, on: true, seen: true, count: 0, waiting: [], tester: 'T7K3QR', pair: 'P4M9XC', testerDays: 7 }), null), 0);
      },
    });
    const W2 = c2.W;
    ok(['diagFindLost', 'diagReportProblem', 'diagScreenName'].every((f) => typeof W2[f] === 'function'), 'the wallet has the Build 33 helpers');
    const opened = Date.now() - 61000;
    W2.diagFindLost('receive.ln', 'fixable', opened);
    W2.diagFindLost('history', 'left', opened);
    W2.diagFindLost('sent by pigeon', 'fixed', opened);
    W2.diagFindLost('low', 'the mint ate it', opened);
    W2.diagReportProblem('ok', opened);
    W2.diagReportProblem('failed', opened, 'timeout');
    W2.diagReportProblem('weird', opened);
    await wait(30);
    const st = (n) => sent2.filter((x) => x.action === 'betaStep')[n] || {};
    ok(sent2.length === 5, 'a path or answer off the lists is not sent at all', JSON.stringify(sent2));
    ok(st(0).step === 'help.find' && st(0).outcome === 'ok' && st(0).path === 'receive.ln' && st(0).answer === 'fixable' && st(0).ms >= 61000,
      'FIND LOST MONEY: its path, its answer and its time, nothing else', JSON.stringify(st(0)));
    ok(st(1).outcome === 'cut' && st(1).answer === 'left', 'left before an answer is cut');
    ok(st(2).step === 'help.report' && st(2).outcome === 'ok' && st(3).outcome === 'failed' && st(3).code === 'timeout'
      && st(4).outcome === 'failed' && !('code' in st(4)), 'REPORT A PROBLEM: sent, or not and why', JSON.stringify([st(2), st(3), st(4)]));
    ok(W2.diagScreenName('sendConfirm') === 'sendConfirm' && W2.diagScreenName('Send 2,100 sats to Bob') === 'other'
      && W2.diagScreenName(undefined) === 'other' && W2.diagScreenName('toString') === 'other', 'a screen goes by a listed name or "other"');
    // betaLong (DIAG_HOUR_MS): a step past the hour goes as the hour, with its whole days; DIAG_GIVEN passes only listed fields
    sent2.length = 0;
    W2._diagLong('pay.offline', Date.now() - 3 * 86400000 - 5000, 'ok', { code: 'offline.locked', amount: 2100 });
    W2._diagLong('pay.offline', Date.now() - 125000, 'ok', { code: 'offline.trusted' });
    await wait(30);
    ok(sent2.length === 2 && sent2[0].ms >= 3600000 && sent2[0].ms < 3602000 && sent2[0].counts.days === 3 && !('amount' in sent2[0])
      && sent2[1].ms >= 125000 && sent2[1].ms < 127000 && !sent2[1].counts, 'pay.offline past the hour: the hour and the days; under it, its time',
      JSON.stringify(sent2));
    // (the keeper, 2026-12-12) TESTER CODE and PAIR CODE are gone: no code goes to the phone, and none an older phone answers is kept
    sent2.length = 0;
    const v2 = await W2.diagReports('tester', 'T7K3QR');
    await W2.diagReports('state', '9999');
    ok(sent2.every((m) => !('code' in m)) && !('tester' in v2) && !('pair' in v2) && !('testerDays' in v2),
      'no code is ever passed on, either way', JSON.stringify({ sent2, v2 }));
  }

  // ---- 2: every call in the sources, against the phone's lists ----
  {
    ok(STEPS.size > 10 && CODES.size > 30 && OUTCOMES.size === 4 && FIELDS.size === 11 && SCREENS.size > 40, 'the phone\'s lists were read',
      [STEPS.size, CODES.size, OUTCOMES.size, FIELDS.size].join(' '));
    const files = ['build/app', 'build/wallet'].flatMap((d) => fs.readdirSync(path.join(ROOT, d))
      .filter((f) => f.endsWith('.js')).map((f) => path.join(d, f)));
    const calls = [];
    for (const f of files) {
      const src = read(f);
      // the calls, not the definition: diagStep( or .diagStep( followed by a quoted step
      // (Build 33) and betaLong, the same call for a step that may run past the hour
      for (const c of src.matchAll(/diag(?:Step|Long)\(\s*'([^']*)',\s*([^,]+),\s*([^,)]+)(?:,\s*(\{[^;]*?\}))?\s*\)/g)) {
        calls.push({ file: f, step: c[1], began: c[2].trim(), outcome: c[3].trim(), more: c[4] || '' });
      }
    }
    ok(calls.length >= 6, 'the page measures steps in ' + calls.length + ' places', calls.map((c) => c.step).join(' '));
    for (const c of calls) {
      const where = c.file + ' ' + c.step;
      ok(STEPS.has(c.step), where + ': the step is on the phone\'s list');
      const outs = [...c.outcome.matchAll(/'([^']*)'/g)].map((x) => x[1]);
      ok(outs.every((o) => OUTCOMES.has(o)) && (outs.length > 0 || /^(W\.)?diagCardOutcome\(/.test(c.outcome)),
        where + ': its outcome is ' + (outs.join('/') || c.outcome));
      // (Build 32: a step's own start may be named for it, `bleBegan`, `lnBegan`)
      ok(/^(began|[a-z][a-zA-Z]*Began|performance\.timeOrigin)$/.test(c.began), where + ': timed from when it began (' + c.began + ')');
      const given = [...c.more.matchAll(/(?:^\{|,)\s*([a-zA-Z]+):/g)].map((x) => x[1]);
      ok(given.every((k) => ['code', 'counts', 'mint', 'card', 'saved', 'screen', 'path', 'answer'].indexOf(k) >= 0 || COUNTS.has(k)),
        where + ': gives only code, counts, mint, card, saved, screen, path and answer', given.join(' '));
      for (const lit of [...c.more.matchAll(/code:\s*'([^']*)'/g)].map((x) => x[1])) ok(CODES.has(lit), where + ': code ' + lit);
      for (const k of [...c.more.matchAll(/counts:\s*\{([^}]*)\}/g)].flatMap((x) => [...x[1].matchAll(/([a-zA-Z]+):/g)].map((y) => y[1]))) {
        ok(COUNTS.has(k), where + ': count ' + k);
      }
    }
    // the native measurements, the same way
    // (Build 34) and SOMETHING NEW's run (Foxy/Notify)
    const native = ['Foxy/Bridge/FoxyBridge.swift', 'Foxy/Tor/TorService.swift', 'Foxy/Notify/SomethingNewWake.swift', 'Foxy/Notify/SomethingNewRules.swift'].map(read).join('\n');
    for (const c of native.matchAll(/Diagnostics\.note\(\s*([^,]+),/g)) {
      const lits = [...c[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
      ok(lits.every((s) => STEPS.has(s)) && (lits.length > 0 || /DiagnosticsSchema\.mintStep\(/.test(c[1])),
        'native step ' + c[1].trim() + ' is on the list');
    }
    // (Build 32) every step on the phone's list is measured somewhere: none listed and never said (the four that never reported)
    const said = new Set(calls.map((c) => c.step));
    for (const c of native.matchAll(/"((?:tor|app|mint|clock|price|card|tap|pay|receive|deliver|store|notify)\.[a-z.]+)"/g)) said.add(c[1]);
    // (Build 33) FIND LOST MONEY's and REPORT A PROBLEM's steps are said by the functions those screens call (diagFindLost, diagReportProblem)
    const unsaid = [...STEPS].filter((st) => !said.has(st) && !/^mint\./.test(st));
    ok(unsaid.length === 0, 'every listed step is measured somewhere (the mint.* steps by the phone, from the request\'s path)', unsaid.join(' '));
    for (const st of ['pay.tap', 'receive.ln', 'card.pay', 'card.pickup', 'deliver.id', 'deliver.qr', 'mint.race', 'store.write', 'tap.ble.deliver',
      'clock.header', 'price.fetch', 'app.page.reload']) ok(said.has(st), 'Build 32: ' + st + ' is measured');
    ok(['race.first', 'race.twin', 'race.second'].every((c) => CODES.has(c)), 'the race\'s winners are codes');
    ok(['3.0', '3.1', '3.2', '3.3'].every((c) => CARDS.has(c)), 'cards 3.0 to 3.3 are named');
    ok(['checks', 'sheets', 'relays', 'writes', 'nudges'].every((c) => COUNTS.has(c)) && FIELDS.has('saved'), 'the new counts and `saved`');
    // a mint's request that is no mint's question is said so, and the phone leaves it out of mint.*
    const lock = read('build/wallet/22-screen-lock.js');
    ok(/if \(o\.foxyText \|\| o\.foxyNoPace\) msg\.notMint = true;/.test(lock) && /if !warm, !notMint \{/.test(read('Foxy/Bridge/FoxyBridge.swift')),
      'a request to a block explorer, an address\'s server or the chat is not counted as mint.other');
    // the phone keeps a step off the main thread, and answers at once
    ok(/resolve\(id: id, text: "queued", error: nil\)\s*\n\s*Diagnostics\.flushQueue\.async \{ Diagnostics\.shared\.record\(body\) \}/.test(read('Foxy/Bridge/FoxyBridge.swift'))
      && /flushQueue\.async \{ shared\.record\(given\) \}/.test(read('Foxy/Debug/DiagnosticsApp.swift')),
      'a step is answered at once and kept on the reports\' own queue, never on the measured step\'s thread');
    ok(SWIFT.indexOf('static let destination = "http://x27dyh5ij5keg2vyp4nom7e3k4rxn62ne7tscxvw2qbsb7rikxbcjiid.onion/r"\n') >= 0,
      'the address beta reports go to is the collector\u2019s onion, set once the keeper said yes (FoxyBeta RUNBOOK.md)');
    ok(/static let capacity = 2000\n/.test(SWIFT), '(Build 33) the queue holds at most 2,000 steps');
    for (const st of ['screen.view', 'pay.offline', 'restore.scan', 'help.find', 'help.report', 'pin.wrong']) ok(said.has(st), 'Build 33: ' + st + ' is measured');
    // the page's screens are the phone's
    const bwSrc = read('build/wallet/08j-diagnostics.js');
    const jsScreens = new Set([...(/DIAG_SCREENS = \[([\s\S]*?)\];/.exec(bwSrc) || ['', ''])[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
    ok(jsScreens.size === SCREENS.size && [...SCREENS].every((x) => jsScreens.has(x)), 'the page and the phone name the same screens');
    const jsPaths = new Set([...(/DIAG_FIND_PATHS = \[([\s\S]*?)\];/.exec(bwSrc) || ['', ''])[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
    const jsAnswers = new Set([...(/DIAG_FIND_ANSWERS = \[([\s\S]*?)\];/.exec(bwSrc) || ['', ''])[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
    ok(jsPaths.size === PATHS.size && [...PATHS].every((x) => jsPaths.has(x)) && jsAnswers.size === ANSWERS.size
      && [...ANSWERS].every((x) => jsAnswers.has(x)), 'and the same FIND LOST MONEY paths and answers');
    // every screen the app sets by name is on the list (any other would go as "other")
    const appSrc = ['build/app'].flatMap((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.js')).map((f) => read(path.join(d, f)))).join('\n');
    const setScreens = new Set([...appSrc.matchAll(/screen: ?'([a-zA-Z0-9]+)'/g)].map((x) => x[1]));
    const offList = [...setScreens].filter((x) => !SCREENS.has(x));
    ok(offList.length === 0, 'every screen the app opens by name is on the list', offList.join(' '));
    ok(!/URLSession|https:\/\//.test(SWIFT.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')),
      'Diagnostics.swift has no way out but the transport it is given');
    const app = read('Foxy/Debug/DiagnosticsApp.swift');
    ok(/OnionPost\.send\(/.test(app) && !/URLSession|Route\.start|httpsPost/.test(app), 'the app sends a batch only with OnionPost, which is Tor alone');
    /* Build 29 (a phone's log, 2026-11-28): a batch is not started as Foxy is put away, nor in a return's first seconds, and
     * its failure line says "batch", not "payment" */
    const onion = read('Foxy/Network/OnionPost.swift');
    ok(!/willResignActiveNotification/.test(app) && /didBecomeActiveNotification, NostrInbox\.routeOpened/.test(app)
       && /static let afterWake: TimeInterval = 20\n/.test(app) && /applicationState == \.active/.test(app),
       'a batch is tried twenty seconds after Foxy comes to the front or the route opens, with Foxy still in front');
    /* Build 32 (the keeper, 2026-12-04): and as Foxy is put away, inside a background task that every way out ends
     * (DiagnosticsPutAway, its ways out tested in DiagnosticsTests), within Tor's own put-away hold, holding neither the seed nor
     * the door (review M1: no Route.hold); at most once in five minutes; the front's try not while busy */
    ok(/didEnterBackgroundNotification/.test(app) && !/Route\.hold\(\)/.test(app) && !/Route\.hold\(\)/.test(SWIFT)
       && /beginBackgroundTask\(withName: "Foxy's diagnostics"\) \{ expired\(\) \}/.test(app)
       && /putAway\.putAway\(\)/.test(app) && /DiagnosticsPutAway\.frontStep\(active: UIApplication\.shared\.applicationState == \.active, busy: busy\(\)/.test(app)
       && /hooks\.after\(max\(0, budget\) \+ 1\) \{ end\(\) \}/.test(SWIFT) && /task = hooks\.beginTask \{ end\(\) \}/.test(SWIFT)
       && /static let backgroundGiveUp: TimeInterval = 23\n/.test(SWIFT) && /static let spacing: TimeInterval = 300\n/.test(SWIFT)
       && !/unreachedMost/.test(SWIFT),
       'and as it is put away, in a background task ended on every path, holding neither seed nor door; five minutes apart; not while busy');
    ok(/what: "batch"/.test(app) && /nothing of the \\\(what\) went/.test(onion) && !/nothing of the payment went/.test(onion),
       'and a batch that failed is said to be a batch in the log, not a payment');
    // the shipped mints: the phone's, the wallet's and the app's list agree
    const wallet = read('build/wallet/08j-diagnostics.js');
    const js = Object.fromEntries([...(/DIAG_MINTS = \{([^}]*)\}/.exec(wallet) || ['', ''])[1].matchAll(/'([^']+)': '([^']+)'/g)].map((x) => [x[1], x[2]]));
    ok(JSON.stringify(js) === JSON.stringify(SHIPPED) && Object.keys(SHIPPED).length === 3, 'the page and the phone name the same shipped mints',
      JSON.stringify(js) + ' ' + JSON.stringify(SHIPPED));
    const defaults = [...read('build/app/06-wallet-boot-and-restore.js').matchAll(/host: '([^']+)', tint/g)].map((x) => x[1]).sort();
    ok(JSON.stringify(defaults) === JSON.stringify(Object.keys(SHIPPED).sort()), 'and they are the mints the app ships with', defaults.join(' '));
    ok([...Object.values(SHIPPED), 'other'].every((n) => MINTS.has(n)), 'each named mint is on the list');
  }

  // ---- 3: the server's contract says the same ----
  {
    const doc = read('docs/DIAGNOSTICS.md');
    const listIn = (heading) => {
      const at = doc.indexOf(heading);
      if (at < 0) return new Set();
      const end = doc.indexOf('\n\n', at);
      return new Set([...doc.slice(at, end < 0 ? undefined : end).matchAll(/`([^`]+)`/g)].map((x) => x[1]));
    };
    const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
    ok(doc.length > 0, 'docs/DIAGNOSTICS.md exists');
    ok(same(listIn('Steps:'), STEPS), 'its steps are the phone\'s');
    ok(same(listIn('Codes:'), CODES), 'its codes are the phone\'s');
    ok(same(listIn('Outcomes:'), OUTCOMES), 'its outcomes are the phone\'s');
    ok(same(listIn('Mints:'), MINTS), 'its mints are the phone\'s');
    ok(same(listIn('Cards:'), CARDS), 'its card software is the phone\'s');
    ok(same(listIn('Networks:'), NETS), 'its networks are the phone\'s');
    ok(same(listIn('Counts:'), COUNTS), 'its counts are the phone\'s');
    ok(same(listIn('Screens:'), SCREENS), '(Build 33) its screens are the phone\'s');
    ok(same(listIn('Paths:'), PATHS), 'its FIND LOST MONEY paths are the phone\'s');
    ok(same(listIn('Answers:'), ANSWERS), 'its FIND LOST MONEY answers are the phone\'s');
    ok(same(listIn('Heat:'), HEATS), 'its heats are the phone\'s');
    ok(same(listIn('Generations:'), GENS), 'its generations are the phone\'s');
  }

  // ---- 3b (Build 32 review): receive.ln is said once, at the end, and store.write only with reports on ----
  {
    const run = async (on) => {
      const phone = nativePhone({ words: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about' });
      let mint = null, posts = 0, puts = 0;
      const steps = [];
      const answer = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
      const ctx = loadReal({
        bridge: (w, m) => {
          if (m.action === 'betaStep') { steps.push(m); return answer(w, m.id, 'queued'); }
          if (m.action === 'betaReports') return answer(w, m.id, JSON.stringify({ beta: on, on, seen: on, count: 0, addressed: true, envelope: '', waiting: [] }));
          if (m.action === 'storePut') puts += 1;
          if (m.action === 'mintRequest') {
            const p = new URL(m.url).pathname;
            // the first four claims fail (a Tor blip): the watch's retries take the money
            if (p === '/v1/mint/bolt11' && posts++ < 4) return answer(w, m.id, null, 'failed: connection lost');
            return answer(w, m.id, mint.handle(m));
          }
          if (m.action === 'mintQuoteSubscribe') return answer(w, m.id, null, 'no');
          const got = phone.answer(w, m);
          if (!got) return answer(w, m.id, null, 'not in this test');
          return Promise.resolve(got).then((r) => answer(w, m.id, r[0], r[1]));
        },
        before: (w) => {
          phone.attach(w);
          mint = fakeMint(w, { quotesUnpaid: true });
          // the watch's waits (12 s, 36 s, a minute) made short
          const set = w.setTimeout.bind(w);
          /* (the merge) cut to a second at most, not 30 ms: the cut shortens the wallet's own time limits too, and under load a
           * claim restore given 30 ms for its 30 s ran out, leaving the money to a later sweep the test never runs */
          w.setTimeout = (fn, ms, ...a) => set(fn, Math.min(Number(ms) || 0, 1000), ...a);
        },
      });
      const W = ctx.window.FoxyWallet;
      await W.diagReports('state');
      await W.seedReady(); await W.connect('https://m.test');
      const inv = await W.invoice(100, '');
      const paid = [];
      W.watch(inv.hash, (x) => paid.push(x), { early: true });
      await wait(100);
      mint.payQuote(inv.hash);
      // (the merge) until the condition, with a cap, not a fixed time: paid within 15 s; then, with reports on, receive.ln
      // within 5 s and 200 ms more for any second one; with reports off, the whole 5 s, and still nothing may be sent
      for (let i = 0; i < 750 && !paid.length; i++) await wait(20);
      if (on) { for (let i = 0; i < 250 && !steps.some((x) => x.step === 'receive.ln'); i++) await wait(20); await wait(200); }
      else await wait(5000);
      return { paid: paid.length, posts, steps };
    };
    const r = await run(true);
    const ln = r.steps.filter((x) => x.step === 'receive.ln');
    ok(r.paid === 1 && r.posts >= 5, 'a receive whose first claims failed is paid by a retry', JSON.stringify({ paid: r.paid, posts: r.posts }));
    /* (the merge) Under load the claim that took the money can have its answer lost too (the wallet gave up waiting on it), and
     * the money comes back from its counters: then the step says recovered, and that claim counts among the failed ones. */
    ok(ln.length === 1 && ln[0].outcome === 'ok' && ln[0].counts && ln[0].counts.checks >= 1
      && ((!ln[0].code && ln[0].counts.retries === 4) || (ln[0].code === 'recovered' && ln[0].counts.retries >= 4)),
      'receive.ln is said once, ok, with the claims that failed first (review M1)', JSON.stringify(ln));
    const off = await run(false);
    ok(off.paid === 1 && off.steps.length === 0, 'with reports off nothing is sent, store.write and receive.ln included (review L1)',
      JSON.stringify(off.steps.map((x) => x.step)));
    // the sources: only the giving-up places say failed; the store's timing waits on reports being on; a rescued race has no saved
    const recv = read('build/wallet/15-receiving.js');
    // (the merge: said through the once-a-quote guard, 08j-diagnostics.js diagLnSay)
    ok((recv.match(/diagLnSay\(quoteId, 'failed'\)/g) || []).length === 2
      && /if \(badSignatures\(e\)\) \{\s*\n\s*diagLnSay\(quoteId, 'failed'\)/.test(recv),
      'receive.ln says failed only where the watch gives up');
    const bw = read('build/wallet/08j-diagnostics.js');
    ok(/function diagStoreMark\(\) \{\s*\n\s*if \(!diagOn\(\)\) return null;/.test(bw), 'the store\'s timing only with reports on');
    ok(/if \(firstMs === null\) \{[\s\S]*?\{ code: 'race\.twin', mint: endpoint \}\);[\s\S]*?\{ code: 'race\.second', mint: endpoint \}\);/.test(bw),
      'a race the first copy failed carries no saved (review L4)');
    const fc = read('build/app/26f-flashcard.js');
    ok(/fcDiagBegin\(kind, began, at\) \{\s*\n\s*try \{/.test(fc) && /fcDiagEnd\(kind, e\) \{\s*\n\s*try \{/.test(fc)
      && /if \(!\(Date\.now\(\) - b\.began <= this\.FC_DIAG_MOST_MS\)\) return;/.test(fc),
      'a card flow\'s report cannot throw, and one over ten minutes says nothing either way (review L7, L8)');
  }

  // ---- 3c (Build 33 merge): receive.ln once a quote, whichever path takes the money ----
  // The claim's answer lost (the mint signed, the phone heard nothing): the money comes back through `recoverIssued`, from the
  // watch's own check or the sweep beside it. That said nothing before (under load, beta-reports' 3b saw no receive.ln).
  {
    const lostRun = async (on, o) => {
      const phone = nativePhone({ words: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about' });
      let mint = null, claims = 0;
      const steps = [];
      const answer = (w, id, text, err) => setTimeout(() => w.FoxyWallet._scanResult(id, text, err), 0);
      const ctx = loadReal({
        bridge: (w, m) => {
          if (m.action === 'betaStep') { steps.push(m); return answer(w, m.id, 'queued'); }
          if (m.action === 'betaReports') return answer(w, m.id, JSON.stringify({ beta: on, on, seen: on, count: 0, addressed: true, envelope: '', waiting: [] }));
          if (m.action === 'mintRequest') {
            const p = new URL(m.url).pathname;
            // the first claim: the mint signs it, and its answer is lost on the way back
            if (p === '/v1/mint/bolt11' && claims++ === 0) { mint.handle(m); return answer(w, m.id, null, 'failed: connection lost'); }
            return answer(w, m.id, mint.handle(m));
          }
          if (m.action === 'mintQuoteSubscribe') return answer(w, m.id, null, 'no');
          const got = phone.answer(w, m);
          if (!got) return answer(w, m.id, null, 'not in this test');
          return Promise.resolve(got).then((r) => answer(w, m.id, r[0], r[1]));
        },
        before: (w) => {
          phone.attach(w);
          mint = fakeMint(w, { quotesUnpaid: true });
          const set = w.setTimeout.bind(w);
          /* (the merge) cut to a second at most, not 30 ms: the cut shortens the wallet's own time limits too, and under load a
           * claim restore given 30 ms for its 30 s ran out, leaving the money to a later sweep the test never runs */
          w.setTimeout = (fn, ms, ...a) => set(fn, Math.min(Number(ms) || 0, 1000), ...a);
        },
      });
      const W = ctx.window.FoxyWallet;
      await W.diagReports('state');
      await W.seedReady(); await W.connect('https://m.test');
      const inv = await W.invoice(100, '');
      const paid = [];
      W.watch(inv.hash, (x) => paid.push(x), { early: true });
      await wait(100);
      mint.payQuote(inv.hash);
      // the sweep beside the watch, as a launch or a return to the app runs it, once the lost claim is in
      if (o && o.sweep) { for (let i = 0; i < 500 && claims < 1; i++) await wait(10); await Promise.all([W.sweepQuotes(), W.sweepQuotes()]); }
      for (let i = 0; i < 750 && W.balanceOf('sat') < 100; i++) await wait(20);
      // then long enough for any second step to show (the claim's retries are cut to a second here)
      await wait(1500);
      return { got: W.balanceOf('sat'), paid: paid.length, claims, steps };
    };
    const one = await lostRun(true);
    const lnOne = one.steps.filter((x) => x.step === 'receive.ln');
    ok(one.got === 100 && one.claims >= 1, 'a claim whose answer was lost: the money comes back', JSON.stringify({ got: one.got, claims: one.claims }));
    ok(lnOne.length === 1 && lnOne[0].outcome === 'ok' && lnOne[0].code === 'recovered' && lnOne[0].counts && lnOne[0].counts.checks >= 1,
      'and receive.ln is said once, ok, recovered', JSON.stringify(lnOne));
    const race = await lostRun(true, { sweep: true });
    const lnRace = race.steps.filter((x) => x.step === 'receive.ln');
    ok(race.got === 100 && lnRace.length === 1 && lnRace[0].outcome === 'ok',
      'the watch and two sweeps racing for it: the money once, receive.ln once', JSON.stringify({ got: race.got, steps: lnRace }));
    const offLost = await lostRun(false, { sweep: true });
    ok(offLost.got === 100 && offLost.steps.length === 0, 'with reports off, the same: nothing is sent', JSON.stringify(offLost.steps.map((x) => x.step)));
    // the sources: the lost answer's path says it, through the one guard the watch's claim uses
    const recv = read('build/wallet/15-receiving.js');
    ok(/was issued but its answer was lost[\s\S]{0,400}diagLnSay\(quoteId, 'ok', 'recovered'\)/.test(recv)
      && !/diagStep\('receive\.ln'/.test(recv), 'receive.ln is said only through diagLnSay, the lost answer\u2019s path included');
  }

  // ---- 4: the page ----
  const page = buildPage();
  const { w, errors } = mount(page);
  for (let t = 0; t < 100 && !w.__logic; t++) await wait(100);
  await wait(400);
  const A = w.__logic;
  if (!A) { console.log('FAIL  the app did not mount\n      ' + errors.join(' | ')); process.exit(1); }
  try { w.sessionStorage.setItem('foxyBallRolled', '1'); } catch (e) {}
  const initial = Object.assign({}, A.state);
  let toasts = [];
  A.toast = (msg) => { toasts.push(String(msg)); };
  A.copySecret = (t) => { A._copied = String(t); return true; };
  const V = () => A.renderVals();
  const card = () => (A._blockedEl && A._blockedEl.parentNode ? A._blockedEl.textContent : '');
  const shutCard = () => { if (A._blockedEl) A._blockedEl.remove(); A._blockedEl = null; A._blockedKind = null; A._cardQueue = []; };
  const press = (root, label) => {
    const el = root && Array.prototype.slice.call(root.querySelectorAll('div')).filter((d) => d.textContent === label).pop();
    if (!el) return false;
    el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    return true;
  };
  const settle = async () => { for (let i = 0; i < 8; i++) await wait(15); };
  const STEP_TEXT = '{"code":"http.200","hour":"2026-11-14T16:00Z","mint":"minibits","ms":5600,"net":"wifi","outcome":"ok","step":"mint.swap"}';
  const ENVELOPE = '{"build":"27","ios":"26","phone":"iPhone17,1","tag":"0123456789abcdef","v":1}';
  const stub = (view) => {
    const W = stubWallet();
    let v = Object.assign({ beta: true, on: true, seen: true, count: 1, addressed: false, envelope: ENVELOPE,
      waiting: [{ hour: '2026-11-14T16:00Z', text: STEP_TEXT }] }, view);
    W.ops = [];
    W.diagStep = () => {};
    W.diagReports = (op) => {
      W.ops.push(op);
      if (op === 'off') v = Object.assign({}, v, { on: false, seen: true, count: 0, waiting: [] });
      if (op === 'on') v = Object.assign({}, v, { on: true, seen: true });
      if (op === 'seen') v = Object.assign({}, v, { seen: true });
      if (op === 'clear') v = Object.assign({}, v, { count: 0, waiting: [] });
      return Promise.resolve(v);
    };
    return W;
  };
  const fresh = async (W, state) => {
    w.FoxyWallet = W;
    shutCard();
    A.hideStage();
    toasts = [];
    A._diagAsked = false; A._diag = null;
    A.setState(Object.assign({}, initial, { walletLive: true, balSats: 50000, balUsdCents: null, livePrice: 80000,
      satUsd: 80000 / 1e8, screen: 'home', stack: [], open0: false, menuSettingsOpen: false, till: null, history: [] }, state || {}));
    await settle();
  };
  const labels = () => V().menuItems.map((x) => x.label);

  {
    // an App Store build: nothing
    const W = stub({ beta: false, on: false, seen: false, count: 0, envelope: '', waiting: [] });
    await fresh(W);
    A.diagNoticeMaybe();
    await settle();
    ok(card() === '', 'off a beta build: no card', card());
    await fresh(W, { open0: true }); A._diagAsked = false; A.diagNoticeMaybe(); await settle();
    await openMenuSection(A, 'SETTINGS');
    ok(labels().indexOf('SHARE DIAGNOSTICS') < 0 && labels().indexOf('DIAGNOSTICS') < 0, 'and no rows in SETTINGS', labels().join(', '));
    ok(W.ops.every((op) => op === 'state'), 'and nothing is set on the phone', W.ops.join(' '));
  }
  {
    /* A beta never told: no card any more. The notice is the opening screen's middle paragraph (foxy-tor-gate.js,
     * `showWarning`; tests/first-run.js), and only its PROCEED tells the phone it was seen. The app asks the state for
     * its menu and never marks the notice seen itself, so nothing is kept or sent on the app's word. */
    const W = stub({ seen: false });
    await fresh(W);
    A.diagNoticeMaybe();
    await settle();
    ok(card() === '', 'a beta not yet told: no card of its own (the opening screen is the notice)', card());
    ok(W.ops.length === 1 && W.ops[0] === 'state', 'and the app tells the phone nothing: it only asks', W.ops.join(' '));
    ok(A.BETA_NOTICE === undefined && typeof A.betaNoticeCard !== 'function', 'the card and its words are gone from the app');
    ok(A._diag && A._diag.beta === true && A._diag.seen === false, 'the menu has the phone\'s answer', JSON.stringify(A._diag));
  }
  {
    /* The switch is there and works on a first run, before the notice has been seen (a beta build, not yet told). It
     * reads off there whatever the phone's switch says, since nothing is kept or sent before the notice is seen (red team
     * 2026-11-20, A-2); pressing it turns reports on, which counts as seen, and pressing it again turns them off, says so
     * and deletes what is waiting, as it always did. */
    const W = stub({ seen: false, on: true });
    await fresh(W, { open0: true });
    A.diagNoticeMaybe();
    await settle();
    await openMenuSection(A, 'SETTINGS');
    const row = () => V().menuItems.find((x) => x.label === 'SHARE DIAGNOSTICS');
    ok(!!row() && row().hasSwitch, 'SHARE DIAGNOSTICS is in SETTINGS on a first run, before the notice was seen');
    ok(row().swX === '0px' && labels().indexOf('DIAGNOSTICS') < 0, 'and it reads off there, with no DIAGNOSTICS row', row().swX);
    row().tap();
    await settle();
    ok(W.ops.indexOf('on') >= 0 && toasts.some((t) => /^Diagnostics are on\./.test(t)) && row().swX === '18px',
      'pressing it turns them on (seen from then on)', W.ops.join(' ') + ' | ' + toasts.join('|'));
    row().tap();
    await settle();
    ok(W.ops.indexOf('off') >= 0 && toasts.some((t) => /^Diagnostics are off\./.test(t)) && row().swX === '0px',
      'and turning it off works there', W.ops.join(' ') + ' | ' + toasts.join('|'));
  }
  {
    /* H1: new install, diagNoticeMaybe reads state before PROCEED, then PROCEED marks seen (as foxy-tor-gate.js does).
     * Opening MENU > SETTINGS in the same launch must show SHARE DIAGNOSTICS ON and the DIAGNOSTICS row, never OFF while sending. */
    const W = stub({ seen: false, on: true });
    let betaCb = null;
    W.onDiag = (fn) => { betaCb = typeof fn === 'function' ? fn : null; };
    const origBr = W.diagReports;
    W.diagReports = (op) => origBr(op).then((res) => { if (betaCb) betaCb(res); return res; });
    await fresh(W, { open0: true });
    A.diagNoticeMaybe();
    await settle();
    ok(A.diagSharing() === false, 'before PROCEED, diagSharing is false');
    await W.diagReports('seen');
    await settle();
    ok(A.diagSharing() === true, 'after PROCEED marks seen, diagSharing flips true via onBeta without relaunch', JSON.stringify(A._diag));
    await openMenuSection(A, 'SETTINGS');
    const row = V().menuItems.find((x) => x.label === 'SHARE DIAGNOSTICS');
    ok(!!row && row.swX === '18px' && labels().indexOf('DIAGNOSTICS') >= 0,
      'SHARE DIAGNOSTICS reads ON and DIAGNOSTICS row is shown in SETTINGS on the first launch', JSON.stringify(row && row.swX));
  }
  {
    /* Even if seen changed out-of-band (e.g. posted directly before wallet loaded), opening SETTINGS refreshes state. */
    const W = stub({ seen: false, on: true });
    await fresh(W, { open0: true, menuShut: {} });
    A.diagNoticeMaybe();
    await settle();
    ok(A.diagSharing() === false, 'before out-of-band seen, diagSharing is false');
    await W.diagReports('seen'); // no onBeta registered on this stub
    await openMenuSection(A, 'SETTINGS');
    await settle();
    const row = V().menuItems.find((x) => x.label === 'SHARE DIAGNOSTICS');
    ok(A.diagSharing() === true && !!row && row.swX === '18px' && labels().indexOf('DIAGNOSTICS') >= 0,
      'opening SETTINGS refreshes diagnostics state so SHARE DIAGNOSTICS never stays stale OFF', JSON.stringify({ sharing: A.diagSharing(), swX: row && row.swX }));
  }
  {
    // SETTINGS: the switch, and the screen
    const W = stub({});
    await fresh(W, { open0: true });
    A.diagNoticeMaybe();
    await settle();
    ok(card() === '', 'told already: no notice');
    await openMenuSection(A, 'SETTINGS');
    let row = V().menuItems.find((x) => x.label === 'SHARE DIAGNOSTICS');
    ok(!!row && row.hasSwitch && row.swX === '18px', 'SHARE DIAGNOSTICS, a switch, on', JSON.stringify(row && { s: row.hasSwitch, x: row.swX }));
    ok(labels().indexOf('DIAGNOSTICS') > labels().indexOf('SHARE DIAGNOSTICS'), 'and DIAGNOSTICS under it');
    V().menuItems.find((x) => x.label === 'DIAGNOSTICS').tap();
    await settle(); await settle();
    const s = V();
    ok(A.state.screen === 'fieldLog' && s.flTitle === 'DIAGNOSTICS', 'DIAGNOSTICS opens the logs screen as DIAGNOSTICS', s.flTitle);
    ok(s.flPills === false, 'with no ALL / CONNECTION / ERRORS row');
    ok(s.flRows.length === 2 && s.flRows[0].text === STEP_TEXT && s.flRows[0].time === '16:00' && s.flRows[1].text === ENVELOPE,
      'each waiting step word for word, under its hour, and the batch line', JSON.stringify(s.flRows));
    ok(s.flSub === '1 waiting, newest first', 'the count', s.flSub);
    ok(/Nothing has been sent yet/.test(s.flNote) && /over Tor only/.test(s.flNote), 'the note says nothing is sent yet, and Tor only', s.flNote);
    ok(s.flClearLabel === 'DELETE', 'DELETE, not CLEAR');
    s.flCopy();
    ok((A._copied || '').indexOf(STEP_TEXT) >= 0 && (A._copied || '').indexOf(ENVELOPE) >= 0, 'COPY copies what is shown');
    s.flClear();
    await settle();
    ok(/DELETE DIAGNOSTICS\?/.test(card()), 'DELETE asks first', card());
    press(A._blockedEl, 'DELETE');
    await settle(); await settle();
    ok(W.ops.indexOf('clear') >= 0 && V().flSub === 'Nothing waiting.', 'and deletes', V().flSub);
    // the log's own screen is as it was
    A.goFieldLog(false);
    await settle();
    ok(V().flTitle === 'LOGS' && V().flPills === true && V().flClearLabel === 'CLEAR', 'the LOGS screen keeps its views and CLEAR');

    await fresh(W, { open0: true });
    A._diag = { beta: true, on: true, seen: true };
    await openMenuSection(A, 'SETTINGS');
    row = V().menuItems.find((x) => x.label === 'SHARE DIAGNOSTICS');
    row.tap();
    await settle();
    ok(W.ops[W.ops.length - 1] === 'off' && toasts.some((t) => t === 'Diagnostics are off. Everything waiting was deleted.'),
      'the switch turns it off, and says what went', toasts.join('|'));
    row = V().menuItems.find((x) => x.label === 'SHARE DIAGNOSTICS');
    ok(row && row.swX === '0px' && labels().indexOf('DIAGNOSTICS') < 0, 'off: the switch shows off and DIAGNOSTICS is gone');
    row.tap();
    await settle();
    ok(W.ops[W.ops.length - 1] === 'on', 'and back on');
  }

  {
    // (Build 33) screen.view: each screen left, by its name, and whether by turning back; nothing it showed
    const W = stub({});
    const steps = [];
    W.diagStep = (step, began, outcome, more) => steps.push({ step, began, outcome, more });
    W.diagScreenName = (n) => (['home', 'amount', 'history', 'txDetail'].indexOf(n) >= 0 ? n : 'other');
    await fresh(W);
    A._screenAt = Date.now() - 4000;
    A.setState((p) => ({ screen: 'history', stack: p.stack.concat(['home']) }));
    await settle();
    A.setState((p) => ({ screen: 'txDetail', stack: p.stack.concat(['history']) }));
    await settle();
    A.back();
    await settle();
    A.setState({ screen: 'secretPlace', stack: [] });
    await settle();
    const views = steps.filter((x) => x.step === 'screen.view');
    ok(views.length === 4 && views[0].more.screen === 'home' && views[0].more.code === 'nav.on' && Date.now() - views[0].began >= 4000,
      'leaving home for HISTORY: home, its time, gone on', JSON.stringify(views[0]));
    ok(views[2].more.screen === 'txDetail' && views[2].more.code === 'nav.back', 'back off a payment: turned back', JSON.stringify(views[2]));
    ok(views[3].more.screen === 'history' && views[3].more.code === 'nav.on', 'home by HOME is not a turn back', JSON.stringify(views[3]));
    ok(views.every((x) => Object.keys(x.more).sort().join() === 'code,screen'), 'only the name and how it was left');

    // (the views above come from diagScreenLeft, called by noteScreen)
    // restore.scan (diagRestoreSaid): every mint whole, some, none; never amounts or which mints
    steps.length = 0;
    const rsBegan = Date.now() - 9000;
    A.setState({ rsRows: [{ url: 'a', state: 'done', sats: 500 }, { url: 'b', state: 'done', sats: 7 }] });
    await settle();
    A.diagRestoreSaid(rsBegan, true);
    A.setState({ rsRows: [{ url: 'a', state: 'done', sats: 500 }, { url: 'b', state: 'done', partial: true }] });
    await settle();
    A.diagRestoreSaid(rsBegan, true);
    A.setState({ rsRows: [{ url: 'a', state: 'failed' }] });
    await settle();
    A.diagRestoreSaid(rsBegan, true);
    A.diagRestoreSaid(rsBegan, false);
    const rs = steps.filter((x) => x.step === 'restore.scan');
    ok(rs.length === 4 && rs.map((x) => x.outcome + ':' + x.more.code).join(' ') === 'ok:restore.all ok:restore.part ok:restore.none failed:restore.none'
      && rs.every((x) => x.began === rsBegan && Object.keys(x.more).join() === 'code'), 'restore.scan: all, part, none, and only that',
      JSON.stringify(rs));
    // pin.wrong (diagPinWrong): wrong PINs counted, said once when the run ends; a right PIN first time says nothing
    steps.length = 0;
    let tries = [false, false, true];
    W.pinAttempt = () => ({ ok: tries.shift(), waitMs: 0 });
    A.pinTry('0000'); A.pinTry('1111'); A.pinTry('1234');
    W.pinAttempt = () => ({ ok: true, waitMs: 0 });
    A.pinTry('1234');
    let pins = steps.filter((x) => x.step === 'pin.wrong');
    ok(pins.length === 1 && pins[0].outcome === 'ok' && pins[0].more.counts.tries === 2 && Object.keys(pins[0].more).join() === 'counts',
      'two wrong, then right: one step, the count only', JSON.stringify(pins));
    steps.length = 0;
    tries = [false, false, false, false];
    W.pinAttempt = () => (tries.length ? { ok: tries.shift(), waitMs: 0 } : { ok: false, locked: true, waitMs: 60000 });
    for (let i = 0; i < 7; i++) A.pinTry('0000');
    W.pinAttempt = () => ({ ok: true, waitMs: 0 });
    A.pinTry('1234');
    pins = steps.filter((x) => x.step === 'pin.wrong');
    ok(pins.length === 1 && pins[0].outcome === 'refused' && pins[0].more.counts.tries === 5,
      'too many: said once as the wait begins, not again while it runs or when it opens', JSON.stringify(pins));

    /* (the keeper, 2026-12-12) TESTER CODE and PAIR CODE are gone: no row in SETTINGS with diagnostics on, no screen, no MAKE A CODE,
     * and a phone that still answers with codes changes nothing on the page */
    const W3 = stub({ tester: 'T7K3QR', pair: 'P4M9XC', testerDays: 7, pairDays: 7, keepDays: 7 });
    await fresh(W3, { open0: true });
    A._diag = { beta: true, on: true, seen: true, tester: 'T7K3QR', pair: 'P4M9XC' };
    await openMenuSection(A, 'SETTINGS');
    ok(labels().indexOf('SHARE DIAGNOSTICS') >= 0 && labels().indexOf('TESTER CODE') < 0 && labels().indexOf('PAIR CODE') < 0,
      'no TESTER CODE or PAIR CODE row, with diagnostics on', labels().join(', '));
    ok(typeof A.betaCodeOpen !== 'function' && typeof A.betaPairMake !== 'function' && typeof A.renderBetaCode !== 'function',
      'and no code screen or MAKE A CODE on the page');
    const markupNow = read('build/markup.html');
    ok(!/isBetaCode|bcTitle|bcMake/.test(markupNow), 'nor in the markup');
    ok(W3.ops.every((op) => op === 'state' || op === 'on' || op === 'off' || op === 'clear' || op === 'seen'), 'the page asks the phone for no code', W3.ops.join(' '));

    // ---- 5 (Build 35): persisted storage & wire keys survive rename from beta to diagnostics ----
    const appSwift = read('Foxy/Debug/DiagnosticsApp.swift');
    const gateJs = read('Web/foxy-tor-gate.js');
    const walletDiag = read('build/wallet/08j-diagnostics.js');
    ok(appSwift.indexOf('appendingPathComponent("foxy-beta", isDirectory: true)') >= 0,
      'upgrade survival: on-disk directory remains Application Support/foxy-beta');
    ok(SWIFT.indexOf('"foxy-beta-1:\\(batchId):\\(n)"') >= 0,
      'upgrade survival: collector proof-of-work prefix remains foxy-beta-1');
    ok(gateJs.indexOf("DIAG_TOLD = 'foxy.beta.told'") >= 0 && gateJs.indexOf("DIAG_NOTICE_TOLD = 'notice-33'") >= 0,
      'upgrade survival: WebView notice key remains foxy.beta.told = notice-33');
    ok(walletDiag.indexOf("bridgeAsk('betaStep'") >= 0 && walletDiag.indexOf("bridgeAsk('betaReports'") >= 0,
      'upgrade survival: bridge action wire names remain betaStep and betaReports');

    // ---- 6 (Build 35): rename completeness (old beta* helpers replaced by diag* helpers) ----
    const appAll = read('build/foxy-app.js');
    const walletAll = read('Web/foxy-wallet.js');
    const oldAppGone = ['betaRestoreSaid', 'betaPinWrong', 'betaScreenLeft', 'FC_BETA_MOST_MS', 'fcBetaBegin', 'fcBetaEnd',
      'flBeta', 'flBetaPath', 'flBetaAnswer'];
    ok(oldAppGone.every((name) => typeof A[name] === 'undefined'),
      'old app beta* methods are removed', oldAppGone.filter((n) => typeof A[n] !== 'undefined').join(', '));
    const newAppPresent = ['diagDeleteAsk', 'diagKeep', 'diagLoad', 'diagNote', 'diagRefresh', 'diagSet', 'diagShow',
      'diagToggle', 'goDiagnostics', 'fcDpOwnerRun'];
    ok(newAppPresent.every((name) => typeof A[name] === 'function'),
      'new app diag* methods are present', newAppPresent.filter((n) => typeof A[n] !== 'function').join(', '));
    const oldWalletGone = ['_betaLong', 'betaCardOutcome', 'betaFindLost', 'betaMintName', 'betaReportProblem',
      'betaScreenName', '_onBeta'];
    ok(oldWalletGone.every((name) => typeof W[name] === 'undefined'),
      'old wallet beta* exports are removed', oldWalletGone.filter((n) => typeof W[n] !== 'undefined').join(', '));
    const oldInternalGone = ['cidBetaDone', 'qrpBetaDone', 'PROBLEM_BETA_HTTP', 'problemBeta', 'helpBetaEvents'];
    ok(oldInternalGone.every((name) => !new RegExp('\\b' + name + '\\b').test(walletAll)),
      'old internal wallet beta* helpers are removed', oldInternalGone.filter((n) => new RegExp('\\b' + n + '\\b').test(walletAll)).join(', '));
    const newWalletInternal = ['DIAG_LN_KEEP_MS', 'DIAG_RACE_WAIT_MS', 'diagCardSoftware', 'diagLnBegin', 'diagLnDrop',
      'diagLnOpen', 'diagLnSaid', 'diagLong', 'diagNative', 'diagRace', 'diagStoreOn', 'diagStoreTell', 'diagView',
      'cidDiagDone', 'qrpDiagDone', 'PROBLEM_DIAG_HTTP', 'problemDiag', 'cardFirstSetUp', 'qrpPostOn'];
    ok(newWalletInternal.every((name) => new RegExp('\\b' + name + '\\b').test(walletAll)),
      'new internal wallet diag* helpers are present', newWalletInternal.filter((n) => !new RegExp('\\b' + n + '\\b').test(walletAll)).join(', '));
    ok(read('build/wallet/16-sending.js').indexOf('diagStoreOn(') >= 0 && appAll.indexOf('goDiagnostics(') >= 0,
      '16-sending.js uses diagStoreOn and app uses goDiagnostics');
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

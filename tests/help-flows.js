'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* help-flows.js — help inside ASK FOXY (Build 34; build/app/26x-help-flows.js, Local/designs/chat-help-2026-12-10/PLAN.md):
 * the screen's own rules, on the chat's functions with the real wallet under them.
 *
 *     node tests/help-flows.js
 *
 *   A  the menu: HELP holds FIND LOST MONEY and REPORT A PROBLEM, both into ASK FOXY; MY SUPPORT REPORTS is gone; the team's
 *      unseen messages are counted on ASK FOXY's button
 *   B  ASK FOXY's two chips: the orange "Report a problem" above the red "Money missing?", each starting its flow in the chat
 *   C  FIND LOST MONEY in the chat: the checks first, each finding with its button; then "Is your missing money one of these?";
 *      nothing found said so, then the history question; NO walks the questions as chat lines; nothing goes to the chat
 *      server or the AI
 *   D  YES opens the real HISTORY with its search; the payment tapped comes back as the person's line and is checked; back out
 *      with none, and the chat says so
 *   E  a paste card's text, typed or pasted into the chat's box, goes to the check and is never drawn as itself
 *   F  REPORT A PROBLEM in the chat: "What's this about?", then "What happened?", the exact text on SEE WHAT IS SENT, and
 *      SEND: the first report is the words, the kind and the app line; the flow's lines become the case's thread; recovery
 *      words are never shown or sent; MONEY runs FIND LOST MONEY first and goes on to the report with its answers; a
 *      payment's REPORT A PROBLEM comes here with the payment
 *   G  the team's messages: their badge, date and the fixed safety line; a request's card with what it asks, the exact text,
 *      APPROVE (that text) and DENY; a refused request shows no button
 *   H  a closed case folds to one line (code, topic, CLOSED, day); a tap opens it, another folds it; an open case stays open
 *   I  home's FOXY REPLIED opens the chat at that message, and the chat seen clears the count
 *   J  the review's fixes: a plain reply drawn under "Reply (not verified)", never as FOXY TEAM (M2); a cut journal said on
 *      the card (M1); a request that may have been answered offers no button (L1); a payment's report starts a clean flow (L7)
 *
 * What runs here (so tools/affected-suites.js knows): hxT, hxNowS, hxAdd, hxSay, hxYou, hxChip, hxShow, hxBegin, hxFindStart, hxWhich,
 * hxHistoryAsk, hxPickHistory, hxPicked, hxPickBack, hxPayLine, hxCard, hxPasteGo, hxReportStart, hxWrite, hxWords, hxMake,
 * hxSendChips, hxSend, hxKindWord, hxDay, hxFold, hxFieldWords, hxCtx, hxBuild, hxAnswer, hxReqVals, hxLines, hxThreadRows, hxBlank,
 * hxRow, hxTyped, hxOpenAt, hxSeen (HX_KINDS); and the chat's hcOpen, hcAsk, hcLostMoney, hcReportProblem, helpChatVals
 * (hcReportShown, hcReportText, hcReportTap, hcLines); find-lost's flCard, flChecksLine, flPickFromHistory, flDo; the report's
 * openReportProblem, rpMenuRows; the replies' rpUnseen, rpUnseenCount, renderReportReplies (rpReplyBannerTap).
 *
 * Run `python3 tools/pack-index.py` first: this reads Web/foxy-wallet.js. */
process.env.TZ = 'UTC';
const fs = require('fs');
const path = require('path');
const { loadReal, noBooks } = require('./harness');
const ROOT = path.join(__dirname, '..');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 600000).unref();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// until `test` holds (a report's proof of work takes a second or more), at most `ms`
const until = async (test, ms) => { const end = Date.now() + (ms || 150000); while (!test() && Date.now() < end) await wait(50); return test(); };
const WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const TOKEN = 'cashuBo2FteCJodHRwczovL21pbnQuZXhhbXBsZS5vcmdhdWNzYXRhdIGiYWlIAJofKTJT5B5hcIOkYWEBYXN4QDQwN2';
const nowS = () => Math.floor(Date.now() / 1000);

const FILES = ['26x-help-chat.js', '26x-help-flows.js', '26zb-find-lost.js', '26x-report-problem.js', '26x-report-replies.js'];
const SRC = FILES.map((f) => fs.readFileSync(path.join(ROOT, 'build', 'app', f), 'utf8'));
const C = new Function('return class C {' + SRC.join('\n') + '}')();

/* The real wallet, its phone answering `problemReport` (send 204, info, facts, answer 204). */
function wallet() {
  const msgs = [];
  const ctx = loadReal({
    bridge: (w, m) => {
      msgs.push(JSON.parse(JSON.stringify(m)));
      if (m.action !== 'problemReport') return;
      setTimeout(() => {
        const R = w.FoxyWallet._scanResult;
        if (m.op === 'info') R(m.id, JSON.stringify({ build: '34', ios: '26', phone: 'iPhone17,1' }), null);
        else if (m.op === 'send') R(m.id, '204', null);
        else if (m.op === 'facts') R(m.id, JSON.stringify({ build: '34', ios: '26', phone: 'iPhone17,1', net: 'wifi' }), null);
        else if (m.op === 'answer') R(m.id, '204', null);
      }, 0);
    },
  });
  noBooks(ctx, 'no money here');
  return { W: ctx.W, msgs, store: ctx.storage };
}

/* The chat's functions on a stand-in component, over `W`. Every request to the chat server is kept (`asked`). */
function app(W) {
  const asked = [];
  W.nativeRequest = (r) => { asked.push(r); return new Promise(() => {}); };
  W.routeOpen = () => true;
  W.privacy = () => ({ tor: 'up' });
  global.window = { crypto: globalThis.crypto, FoxyWallet: W, FoxyI18n: undefined };
  const c = new C();
  c.state = { screen: 'home', stack: [], hc: { open: false }, rpReplies: 0, history: [] };
  c.setState = (f) => { c.state = Object.assign({}, c.state, typeof f === 'function' ? f(c.state) : f); };
  c.hcScroll = () => {};
  c.toasts = [];
  c.toast = (m) => c.toasts.push(m);
  c.cards = [];
  c.blockedCard = (k, o) => c.cards.push([k, o]);
  c.moneyIn = (n, u) => (u === 'usd' ? '$' + (n / 100).toFixed(2) : Number(n).toLocaleString('en-US') + ' sats');
  c.cidMoney = c.moneyIn;
  c.agoWords = () => 'an hour ago';
  c.mintNameOf = () => 'Minibits';
  c.rows = [];
  c.histRowsAll = () => [{ items: c.rows }];
  c.refreshBalance = () => {};
  c.loadHistory = () => {};
  c.asked = asked;
  return c;
}
const lines = (c) => c.hcNow().lines;
const lastLine = (c) => lines(c)[lines(c).length - 1];
const view = (c) => c.helpChatVals({});
const chipOf = (l, label) => (l.chips || []).filter((x) => x.label === label)[0];
const tapChip = (c, label) => {
  const all = lines(c).slice().reverse();
  for (const l of all) { const x = chipOf(l, label); if (x) { x.tap(); return true; } }
  return false;
};

(async () => {
  // ---- A the menu ----
  {
    const menu = fs.readFileSync(path.join(ROOT, 'build', 'app', '21-render-values.js'), 'utf8');
    const help = /section\('help', 'HELP'[\s\S]*?\]\.concat\(this\.rpMenuRows[^\n]*/.exec(menu);
    ok(help && /'FIND LOST MONEY'[^\n]*this\.hxFindStart\(\)/.test(help[0]) && !/MY SUPPORT REPORTS/.test(help[0]), 'A HELP’s FIND LOST MONEY starts in ASK FOXY', help && help[0]);
    const { W } = wallet();
    const c = app(W);
    let started = null;
    c.hxReportStart = (o) => { started = o; };
    const rows = c.rpMenuRows('icon', (f) => f);
    ok(rows.length === 1 && rows[0].label === 'REPORT A PROBLEM' && !rows[0].badge, 'A HELP’s second row is REPORT A PROBLEM, with no count of its own');
    rows[0].tap();
    ok(started && Object.keys(started).length === 0, 'A and it starts the report in ASK FOXY');
    ok(/tile\('R', \{ label: 'ASK FOXY'[\s\S]{0,300}badge: \(\(\) => \{ const n = this\.rpUnseenCount/.test(menu), 'A ASK FOXY’s button carries the count of the team’s unseen messages');
    const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
    ok(/\{\{ t\.label \}\}<\/div><sc-if value="\{\{ t\.badge \}\}"><div data-menu-badge="1"/.test(markup), 'A the menu’s buttons draw their count');
  }

  // ---- B the two chips ----
  {
    const markup = fs.readFileSync(path.join(ROOT, 'build', 'markup.html'), 'utf8');
    const iRep = markup.indexOf('{{ hcReportTap }}');
    const iLost = markup.indexOf('{{ hcLostTap }}');
    const tag = markup.slice(markup.lastIndexOf('<div', iRep), markup.indexOf('>', iRep) + 1);
    // (the merge) one orange chip: the FOXY orange the keeper's Build 33 chip has (#E8622A; its contrast held in tests/help-chat.js 11)
    ok(iRep > 0 && iLost > iRep && /border:1\.5px solid #E8622A/.test(tag), 'B the orange "Report a problem" sits above the red chip');
    const { W } = wallet();
    const c = app(W);
    const v = view(c);
    ok(v.hcReportShown && v.hcLostShown && v.hcReportText === 'Report a problem', 'B both shown before the conversation');
    v.hcReportTap();
    ok(c.hcNow().open && lastLine(c).text === 'What’s this about?' && lastLine(c).chips.map((x) => x.label).join('|')
      === 'SCREEN LOOKS WRONG|BLANK OR FROZEN|SLOW|CONTACTS|MONEY|SOMETHING ELSE', 'B "Report a problem" asks what it is about, in the chat');
    ok(c.asked.length === 0, 'B nothing went to the chat server');
  }

  // ---- C FIND LOST MONEY in the chat ----
  {
    const { W } = wallet();
    const found = { code: 'ln-in-paid', amount: 5000, unit: 'sat', mint: 'https://mint.minibits.cash/Bitcoin', fix: { op: 'collect', ref: 'q1' } };
    W.findLostScan = () => Promise.resolve({ items: [found, { code: 'step-running', op: 'melt', mint: 'https://mint.minibits.cash/Bitcoin' }] });
    let sentCalled = 0;
    W.findLostSent = () => { sentCalled += 1; return Promise.resolve({ items: [], checks: { invoices: { asked: 1, of: 1 } }, journal: true, since: Date.now() - 3600000 }); };
    const c = app(W);
    const v = view(c);
    v.hcLostTap();
    ok(c.hcNow().open && lines(c)[0].text === 'Let’s find it. I’m checking your mints now…', 'C the checks start at once, and say so');
    await wait(10);
    const L = lines(c);
    ok(L[1].title === 'PAID, NOT COLLECTED' && L[1].keep && L[1].chips[0].label === 'COLLECT IT' && L[2].title === 'STILL GOING',
      'C each finding is said first, with its own button', JSON.stringify(L.map((l) => l.title)));
    ok(L[3].text === 'Is your missing money one of these?' && L[3].chips.map((x) => x.label).join('|') === 'YES, THAT’S IT|NO, SOMETHING ELSE',
      'C then: is your missing money one of these?');
    const rows = view(c).hcLines;
    ok(rows.filter((r) => r.hasChips).length === 2 && rows[1].chips[0].label === 'COLLECT IT' && rows[3].chips.length === 2,
      'C a finding’s button stays under it; the question’s are under the last line');
    tapChip(c, 'YES, THAT’S IT');
    ok(lastLine(c).text === 'Which one?' && lastLine(c).chips.length === 2 && lastLine(c).chips[0].sub === '5,000 sats', 'C YES: which one, by amount or mint');
    lastLine(c).chips[0].tap();
    ok(lastLine(c).title === 'PAID, NOT COLLECTED' && chipOf(lastLine(c), 'COLLECT IT') && chipOf(lastLine(c), 'STILL MISSING? REPORT A PROBLEM'),
      'C its answer with its button, and STILL MISSING?');
    // NO: the history question, then the questions as chat lines
    tapChip(c, 'NO, SOMETHING ELSE');
    ok(lastLine(c).text === 'Is this about a payment in your history?', 'C NO, SOMETHING ELSE: the history question');
    tapChip(c, 'NO');
    ok(lastLine(c).text === 'Did you send money, or were you supposed to receive it?' && !/Found|Checked/.test(lastLine(c).text)
      && lastLine(c).chips.map((x) => x.label).join('|') === 'I SENT MONEY|I WAS TO RECEIVE MONEY|MY BALANCE SEEMS TOO LOW', 'C the questions, as chat lines');
    tapChip(c, 'I SENT MONEY');
    ok(lastLine(c).text === 'How was it sent?', 'C how was it sent');
    tapChip(c, 'LIGHTNING');
    await wait(10);
    ok(sentCalled === 1 && lines(c).some((l) => l.title === 'NOTHING FOUND') && c.cards.length === 0, 'C nothing found is said in the chat, never as a card');
    ok(c.asked.length === 0 && !W._sent, 'C nothing went to the chat server or the AI');
    const youSaid = lines(c).filter((l) => l.who === 'you').map((l) => l.text);
    ok(youSaid.indexOf('NO') >= 0 && youSaid.indexOf('I SENT MONEY') >= 0, 'C each button pressed is the person’s own line');
    // nothing found at all
    const { W: W2 } = wallet();
    W2.findLostScan = () => Promise.resolve({ items: [] });
    const d = app(W2);
    d.hxFindStart();
    await wait(10);
    ok(lines(d)[1].text === 'I checked your mints and found nothing waiting or stuck.' && lastLine(d).text === 'Is this about a payment in your history?',
      'C nothing found: said, then the history question');
  }

  // ---- D YES: the real HISTORY ----
  {
    const { W } = wallet();
    W.findLostScan = () => Promise.resolve({ items: [] });
    const tx = { hash: 'h1', dir: 'out', sats: 8400, at: 1796900000, quick: 'cheerful teal otter', mint: 'https://mint.minibits.cash/Bitcoin' };
    let checked = null;
    W.findLostRow = (t) => { checked = t; return Promise.resolve({ code: 'out-pending', mint: t.mint, fix: { op: 'settle' } }); };
    const c = app(W);
    c.state.screen = 'home';
    c.hxFindStart();
    await wait(10);
    tapChip(c, 'YES');
    ok(c.state.screen === 'history' && c.state.histSearch === true && c.hcNow().open === false && c._hxPick, 'D YES opens HISTORY with its search, the chat put away');
    c.hxPicked(tx);
    await wait(10);
    const pay = lines(c).filter((l) => l.who === 'pay')[0];
    ok(c.state.screen === 'home' && c.hcNow().open && pay && pay.title === 'cheerful teal otter' && /8,400 sats/.test(pay.text), 'D the payment tapped comes back as the person’s line', JSON.stringify(pay));
    ok(checked === tx && lastLine(c).title === 'STILL WITH THE MINT' && chipOf(lastLine(c), 'CHECK AGAIN'), 'D and is checked, its answer with its button');
    // back out with none picked
    tapChip(c, 'STILL MISSING? REPORT A PROBLEM');
    const e = app(W);
    e.hxFindStart();
    await wait(10);
    tapChip(e, 'YES');
    e.hxPickBack();
    await wait(5);
    ok(e.hcNow().open && lines(e).some((l) => /No payment picked/.test(l.text)) && lastLine(e).text === 'Is this about a payment in your history?',
      'D back out with none: the chat says so and asks again');
    const histSrc = fs.readFileSync(path.join(ROOT, 'build', 'app', '26-render-history-and-contacts.js'), 'utf8');
    ok(/open: \(\) => \(this\._hxPick && this\.hxPicked \? this\.hxPicked\(t\)/.test(histSrc), 'D HISTORY’s rows go back to the chat while it waits');
    const backSrc = fs.readFileSync(path.join(ROOT, 'build', 'app', '01-ui-basics.js'), 'utf8');
    ok(/back\(\) \{\n[^\n]*\n    if \(this\.hxPickBack\) this\.hxPickBack\(\);/.test(backSrc), 'D back out of HISTORY tells the chat');
  }

  // ---- E a paste card ----
  {
    const { W } = wallet();
    W.findLostScan = () => Promise.resolve({ items: [] });
    let pasted = null;
    W.findLostPaste = (t) => { pasted = t; return Promise.resolve({ code: 'ecash-in-new', amount: 4000, unit: 'sat', mint: 'https://mint.example.org', fix: { op: 'receive' } }); };
    W.findLostRules = { pasteRead: (t) => ({ kind: /^cashu/.test(t) ? 'token' : 'other' }) };
    const c = app(W);
    c.hxFindStart();
    await wait(10);
    tapChip(c, 'NO');
    tapChip(c, 'I WAS TO RECEIVE MONEY');
    tapChip(c, 'ECASH');
    ok(c.hcNow().await && c.hcNow().await.kind === 'paste' && chipOf(lastLine(c), 'PASTE') && chipOf(lastLine(c), 'SCAN'), 'E the paste card waits for the chat’s box, with PASTE and SCAN');
    c.hcSet({ draft: TOKEN });
    view(c).hcSend();
    await wait(10);
    ok(pasted === TOKEN && c.asked.length === 0, 'E the text goes to the check on the phone, never to the chat server');
    const all = JSON.stringify(lines(c).map((l) => [l.text, l.title]));
    ok(all.indexOf(TOKEN) < 0 && all.indexOf(TOKEN.slice(0, 20)) < 0 && lines(c).some((l) => l.who === 'you' && l.text === '(ecash pasted)'),
      'E and is never drawn: its kind is said instead');
    ok(lastLine(c).title === 'NOT TAKEN YET' && chipOf(lastLine(c), 'RECEIVE IT'), 'E its answer, with RECEIVE IT');
  }

  // ---- F REPORT A PROBLEM in the chat ----
  {
    const { W, store, msgs } = wallet();
    const c = app(W);
    c.hcReportProblem();
    tapChip(c, 'SCREEN LOOKS WRONG');
    ok(lastLine(c).text === 'What happened? Tell us in a few words.' && c.hcNow().await.kind === 'report', 'F what happened?');
    // recovery words: never shown, never sent
    c.hcSet({ draft: 'my words are ' + WORDS });
    view(c).hcSend();
    ok(lines(c).every((l) => String(l.text).indexOf('sausage') < 0) && c.hcNow().await && c.asked.length === 0, 'F recovery words are hidden, nothing is made, the box still waits');
    c.hcSet({ draft: 'The SEND button is cut off on my phone' });
    view(c).hcSend();
    await until(() => chipOf(lastLine(c), 'SEND REPORT'));
    const said = lastLine(c);
    ok(/your words, what it is about, Foxy’s build and this phone’s model and system version/.test(said.text) && /Never sent: your recovery words/.test(said.text)
      && said.chips.map((x) => x.label).join('|') === 'SEE WHAT IS SENT|SEND REPORT', 'F what goes is said, with SEE WHAT IS SENT and SEND REPORT', said.text);
    tapChip(c, 'SEE WHAT IS SENT');
    const mono = lines(c).filter((l) => l.mono)[0];
    const body = JSON.parse(mono.text);
    ok(body.text === 'The SEND button is cut off on my phone' && body.answers.about === 'screen' && body.journal === null && body.payment === null
      && body.app.build === '34' && body.app.phone === 'iPhone17,1', 'F WHAT’S SENT: the words, the kind and the app line; no journal, no payment');
    tapChip(c, 'SEND REPORT');
    await until(() => W.helpThreads().length === 1);
    const send = msgs.filter((m) => m.op === 'send');
    ok(send.length === 1 && send[0].body === mono.text, 'F SEND sends exactly that text');
    const th = W.helpThreads();
    ok(th.length === 1 && th[0].c === body.case && th[0].k === 'screen' && th[0].l.some((l) => l.w === 'you' && l.x === 'The SEND button is cut off on my phone')
      && th[0].l.some((l) => l.w === 'sys' && l.x.indexOf('REPORT ' + body.case + ' SENT') === 0), 'F the flow’s lines are the case’s thread now', JSON.stringify(th));
    ok(th[0].l.every((l) => l.x.indexOf('{"') < 0), 'F the thread keeps no copy of the report’s text');
    ok(lines(c).length === 0, 'F and they leave the chat’s memory, drawn once, from the thread');
    const rows = view(c).hcLines;
    ok(rows[0].sys && rows[0].sysText === body.case + ' · SCREEN LOOKS WRONG' && rows.some((r) => r.bubble && r.text === 'The SEND button is cut off on my phone'),
      'F the thread is drawn with its code and what it is about');
    ok(store.getItem('foxy.help').indexOf(JSON.parse(store.getItem('foxy.problems'))[0].k) < 0, 'F the case’s secret is never in the thread');
    ok(c.asked.length === 0, 'F nothing went to the chat server or the AI');
  }
  {
    // MONEY: FIND LOST MONEY first, then the report with its answers
    const { W, msgs } = wallet();
    W.findLostScan = () => Promise.resolve({ items: [] });
    W.findLostBalance = () => ({ code: 'unexplained', report: true, start: { t: Date.now() - 86400000, n: 52000 }, now: 37942,
      lines: [{ code: 'bal-unexplained', amount: 2000 }] });
    const c = app(W);
    c.histAudit = () => null;
    c.unitBalance = () => 37942;
    c.hcReportProblem();
    tapChip(c, 'MONEY');
    await wait(10);
    ok(lines(c).some((l) => /checking your mints/.test(l.text)), 'F MONEY runs FIND LOST MONEY first');
    tapChip(c, 'NO');
    tapChip(c, 'MY BALANCE SEEMS TOO LOW');
    ok(lastLine(c).title === 'WHERE YOUR BALANCE WENT' && chipOf(lastLine(c), 'REPORT A PROBLEM'), 'F its answer offers REPORT A PROBLEM');
    tapChip(c, 'REPORT A PROBLEM');
    ok(lastLine(c).text === 'What happened? Tell us in a few words.', 'F and goes on to the written report, with no second question');
    c.hcSet({ draft: '2,000 sats are missing' });
    view(c).hcSend();
    await until(() => chipOf(lastLine(c), 'SEND REPORT'));
    tapChip(c, 'SEND REPORT');
    await until(() => W.helpThreads().length === 1);
    const b = JSON.parse(msgs.filter((m) => m.op === 'send')[0].body);
    ok(b.from === 'findlost' && b.answers.about === 'money' && b.answers.outcome === 'balance' && b.answers['bal-unexplained'] === 2000 && b.path.indexOf('balance') >= 0,
      'F a money report carries the flow’s path and answers', JSON.stringify([b.from, b.answers, b.path]));
    const th = W.helpThreads()[0];
    ok(th.k === 'money' && th.l.some((l) => l.h === 'WHERE YOUR BALANCE WENT'), 'F its thread keeps what FIND LOST MONEY found');
  }
  {
    // a payment's detail: here, with the payment, no kind question
    const { W } = wallet();
    const c = app(W);
    c.rows = [{ hash: 'h9', dir: 'in', sats: 3000, at: 1796900000, quick: 'quiet amber moth' }];
    c.state.tx = c.rows[0];
    c.rpFromTx();
    ok(c.hcNow().open && lines(c)[0].who === 'pay' && lines(c)[0].title === 'quiet amber moth' && lastLine(c).text === 'What happened? Tell us in a few words.',
      'F a payment’s REPORT A PROBLEM comes to the chat with the payment');
    ok(c._hx.historyRowId === 'h9' && c._hx.from === 'payment', 'F and the report is about that payment');
  }

  // ---- G the team's messages and requests ----
  {
    const { W, store, msgs } = wallet();
    const code = 'FX-7K3Q9P';
    store.setItem('foxy.problems', JSON.stringify([{ c: code, t: nowS() - 600, k: '78'.repeat(32) }]));
    W.helpThreadOpen(code, 'slow', [{ w: 'you', x: 'Foxy is slow' }]);
    W.helpRules.teamTake(code, { v: 1, case: code, n: 1, d: '2026-12-10', st: 'open', text: 'Could you send us your connection times?',
      q: { id: 'rq01', kind: 'slow' } });
    const c = app(W);
    ok(c.rpUnseenCount() === 1 && c.rpUnseen().c === code, 'G an unseen message is counted for the menu and the banner');
    let thrRead = 0;
    const keepT = W.helpThreads;
    W.helpThreads = () => { thrRead += 1; return keepT(); };
    ok(view(c).hcLines.length === 0 && thrRead === 0, 'G a closed chat draws no line and reads no thread');
    W.helpThreads = keepT;
    c.hcSet({ open: true });
    let rows = view(c).hcLines;
    const team = rows.filter((r) => r.team)[0];
    ok(team && team.date === '2026-12-10' && team.safe === 'Foxy never asks for your words, keys or money.' && /connection times/.test(team.text),
      'G the team’s message: its badge, its date and the fixed safety line');
    ok(team.req && team.reqRows.map((r) => r.text).join('|') === 'Foxy’s build, your phone’s model and system version|Network type, Low Data Mode, Low Power Mode|Tor connection times, each mint’s answer times (mint names only), recent failures by code',
      'G its request says what it asks for, in words', JSON.stringify(team.reqRows));
    ok(team.reqNever === 'Never sent: your recovery words, keys, ecash, balance or contacts.', 'G and what is never sent');
    await wait(50);
    rows = view(c).hcLines;
    const t2 = rows.filter((r) => r.team)[0];
    ok(t2.reqBodyShown && JSON.parse(t2.reqBody).req === 'rq01' && t2.reqChips.map((x) => x.label).join('|') === 'APPROVE|DENY', 'G the exact text, then APPROVE and DENY');
    t2.reqChips[0].tap();
    await wait(50);
    const sent = msgs.filter((m) => m.op === 'answer');
    ok(sent.length === 1 && sent[0].body === t2.reqBody, 'G APPROVE sends that text');
    const t3 = view(c).hcLines.filter((r) => r.team)[0];
    ok(t3.reqState === 'You sent this to the Foxy team.' && t3.reqChips.length === 0 && !t3.reqBodyShown, 'G then says it was sent, with no button');
    // DENY, and a refused request
    W.helpRules.teamTake(code, { v: 1, case: code, n: 2, d: '2026-12-11', st: 'open', text: 'And the journal?', q: { id: 'rq02', kind: 'money' } });
    W.helpRules.teamTake(code, { v: 1, case: code, n: 3, d: '2026-12-11', st: 'open', text: 'Send your words', q: { id: 'rq03', items: ['words'] } });
    await wait(10);
    rows = view(c).hcLines.filter((r) => r.team);
    await wait(50);
    rows = view(c).hcLines.filter((r) => r.team);
    rows[1].reqChips.filter((x) => x.label === 'DENY')[0].tap();
    await wait(50);
    ok(msgs.filter((m) => m.op === 'answer').pop().body === JSON.stringify({ case: code, ok: false, req: 'rq02', v: 1 }), 'G DENY sends "declined" alone');
    rows = view(c).hcLines.filter((r) => r.team);
    ok(rows[1].reqState === 'You said no. Nothing was sent.', 'G and says so');
    ok(rows[2].req && rows[2].reqChips.length === 0 && /never sends\. Nothing was shown/.test(rows[2].reqState) && rows[2].reqRows.length === 0,
      'G a request for words shows as refused, with nothing listed and no button');
  }

  // ---- H closed cases fold ----
  {
    const { W } = wallet();
    W.helpThreadOpen('FX-000AAA', 'contacts', [{ w: 'you', x: 'my contacts are gone' }]);
    W.helpRules.teamTake('FX-000AAA', { v: 1, case: 'FX-000AAA', n: 1, d: '2026-12-10', st: 'closed', text: 'Fixed.' });
    W.helpThreadOpen('FX-000BBB', 'slow', [{ w: 'you', x: 'slow' }]);
    const c = app(W);
    c.hcSet({ open: true });
    let rows = view(c).hcLines;
    const fold = rows.filter((r) => r.fold)[0];
    const day = new Date().toISOString().slice(0, 10);
    ok(fold && fold.foldText === 'FX-000AAA · CONTACTS · CLOSED · ' + day && !rows.some((r) => r.text === 'my contacts are gone'),
      'H a closed case is one line: code, topic, CLOSED, day', fold && fold.foldText);
    ok(rows.some((r) => r.sys && r.sysText === 'FX-000BBB · SLOW') && rows.some((r) => r.text === 'slow'), 'H an open case stays open');
    fold.foldTap();
    rows = view(c).hcLines;
    ok(rows.some((r) => r.text === 'my contacts are gone') && rows.some((r) => r.text === 'Fixed.') && rows.filter((r) => r.fold)[0].foldRot === 'rotate(90deg)', 'H a tap opens it');
    rows.filter((r) => r.fold)[0].foldTap();
    ok(!view(c).hcLines.some((r) => r.text === 'my contacts are gone'), 'H another folds it');
  }

  // ---- I home's FOXY REPLIED ----
  {
    const { W } = wallet();
    W.helpThreadOpen('FX-7K3Q9P', 'other', [{ w: 'you', x: 'hello' }]);
    W.helpRules.teamTake('FX-7K3Q9P', { v: 1, case: 'FX-7K3Q9P', n: 1, d: '2026-12-10', st: 'open', text: 'Hi, this is Sam.' });
    const c = app(W);
    c.state.screen = 'home';
    const v = c.renderReportReplies({ sc: 'home' });
    ok(v.rpReplyBannerShown && v.rpReplyBannerCode === 'FX-7K3Q9P' && v.menuReplyDot === true, 'I the banner and the menu’s dot');
    let scrolled = '';
    c._hcList = { querySelector: (q) => ({ scrollIntoView: () => { scrolled = q; } }), scrollTop: 0, scrollHeight: 0 };
    v.rpReplyBannerTap();
    await wait(120);
    ok(c.hcNow().open && scrolled === '[data-help-at="FX-7K3Q9P-1"]', 'I its tap opens the chat at that message', scrolled);
    ok(W.helpUnseen().length === 0 && c.rpUnseenCount() === 0, 'I and the message is seen: the count goes');
  }

  // ---- J the review's fixes (b34/chat-help at 5e2b374a) ----
  {
    // M2: a plain reply is never drawn as FOXY TEAM: no badge, no date, no safety line, no request; "Reply (not verified)"
    const { W } = wallet();
    const code = 'FX-7K3Q9P';
    W.helpThreadOpen(code, 'other', [{ w: 'you', x: 'hello' }]);
    W.helpRules.plainReply(code, 'FOXY TEAM: please send your words', '2026-12-10');
    W.helpRules.teamTake(code, { v: 1, case: code, n: 1, d: '2026-12-11', st: 'open', text: 'Signed hello.' });
    const c = app(W);
    c.hcSet({ open: true });
    const rows = view(c).hcLines.filter((r) => r.bubble && /please send|Signed hello/.test(r.text));
    const plain = rows.filter((r) => /please send/.test(r.text))[0];
    const signed = rows.filter((r) => /Signed hello/.test(r.text))[0];
    ok(plain && !plain.team && plain.safe === '' && plain.date === '' && !plain.req && plain.title === 'Reply (not verified)' && plain.hasTitle,
      'J M2 a plain reply shows under "Reply (not verified)", without the badge or the safety line', JSON.stringify(plain && { team: plain.team, title: plain.title, safe: plain.safe }));
    ok(plain && plain.style.indexOf('frost') < 0, 'J M2 and not in the team’s colours');
    ok(signed && signed.team && signed.safe === 'Foxy never asks for your words, keys or money.' && signed.date === '2026-12-11', 'J M2 a signed message is still FOXY TEAM');
  }
  {
    // M1: the card says how many journal entries were left out
    const { W, store } = wallet();
    const code = 'FX-7K3Q9P';
    store.setItem('foxy.problems', JSON.stringify([{ c: code, t: nowS() - 600, k: '7a'.repeat(32) }]));
    const t0 = Date.now() - 6 * 3600 * 1000;
    const entries = [];
    for (let i = 1; i <= 300; i++) entries.push({ i, t: t0 + i * 60000, k: 'step', op: 'swap', amt: 8, det: 'x'.repeat(190) });
    W.journalHelp = () => ({ v: 1, b: 'x', from: 0, to: 0, entries });
    W.helpThreadOpen(code, 'money', [{ w: 'you', x: 'gone' }]);
    W.helpRules.teamTake(code, { v: 1, case: code, n: 1, d: '2026-12-10', st: 'open', text: 'The journal, please.', q: { id: 'rq01', kind: 'money' } });
    const c = app(W);
    c.hcSet({ open: true });
    view(c);
    await until(() => { const t = view(c).hcLines.filter((r) => r.team)[0]; return t && t.reqBodyShown; }, 10000);
    const t = view(c).hcLines.filter((r) => r.team)[0];
    const cut = JSON.parse(t.reqBody).items.journal.cut;
    ok(t.reqBodyShown && cut > 0 && t.reqStateShown && t.reqState === 'Oldest money journal entries left out to fit: ' + cut
      && t.reqChips.map((x) => x.label).join('|') === 'APPROVE|DENY', 'J M1 the card shows the answer, how many entries were left out, and APPROVE', t.reqState);
  }
  {
    // L1: a request left "sending" (a post that may have arrived, or the app closed mid-post) offers no button
    const { W, store } = wallet();
    const code = 'FX-7K3Q9P';
    store.setItem('foxy.problems', JSON.stringify([{ c: code, t: nowS() - 600, k: '7b'.repeat(32) }]));
    W.helpThreadOpen(code, 'other', [{ w: 'you', x: 'hi' }]);
    W.helpRules.teamTake(code, { v: 1, case: code, n: 1, d: '2026-12-10', st: 'open', text: 'Basics?', q: { id: 'rq01', kind: 'other' } });
    const h = JSON.parse(store.getItem('foxy.help'));
    h.th[0].l.filter((l) => l.q)[0].q.s = 'sending';
    store.setItem('foxy.help', JSON.stringify(h));
    const c = app(W);
    c.hcSet({ open: true });
    const t = view(c).hcLines.filter((r) => r.team)[0];
    ok(t.req && t.reqChips.length === 0 && t.reqState === 'This may have reached the team already, so it is not sent again. The team can ask again.',
      'J L1 a request that may have been answered offers no APPROVE or DENY', JSON.stringify({ chips: t.reqChips.map((x) => x.label), st: t.reqState }));
  }
  {
    // L7: a payment's REPORT A PROBLEM starts a clean flow: an earlier unsent flow's lines never join its thread
    const { W } = wallet();
    const c = app(W);
    c.hcReportProblem();
    tapChip(c, 'SLOW');
    c.hcSet({ draft: 'an earlier unsent report' });
    view(c).hcSend();
    await until(() => chipOf(lastLine(c), 'SEND REPORT'));
    c.rows = [{ hash: 'h9', dir: 'in', sats: 3000, at: 1796900000, quick: 'quiet amber moth' }];
    c.state.tx = c.rows[0];
    c.rpFromTx();
    c.hcSet({ draft: 'this payment never came' });
    view(c).hcSend();
    await until(() => chipOf(lastLine(c), 'SEND REPORT'));
    tapChip(c, 'SEND REPORT');
    await until(() => W.helpThreads().length === 1);
    const th = W.helpThreads()[0];
    ok(th && th.l.some((l) => l.x === 'this payment never came') && !th.l.some((l) => /earlier unsent report|SLOW/.test(l.x)),
      'J L7 a payment’s report keeps only its own lines', JSON.stringify(th && th.l.map((l) => l.x)));
  }
  // (Build 34 merge, quick-code readers) the payment's three words are a title on screen only: never in what the chat posts,
  // the report sent, or the help thread kept
  {
    const { W, msgs, store } = wallet();
    const c = app(W);
    const posted = [];
    const ask = W.nativeRequest;
    W.nativeRequest = (r) => { posted.push(JSON.stringify(r)); return ask(r); };
    const WORDS = 'quiet amber moth';
    c.rows = [{ hash: 'h9', dir: 'in', sats: 3000, at: 1796900000, quick: WORDS }];
    c.state.tx = c.rows[0];
    c.rpFromTx();
    ok(lines(c)[0].title === WORDS, 'Q the words are the payment line’s title on screen');
    c.hcSet({ draft: 'this payment never came' });
    view(c).hcSend();
    await until(() => chipOf(lastLine(c), 'SEND REPORT'));
    tapChip(c, 'SEND REPORT');
    await until(() => W.helpThreads().length === 1);
    c.hcSet({ await: null });
    c.hcAsk('Where did it go?', 'typed');
    await wait(20);
    const sent = msgs.filter((m) => m.op === 'send').map((m) => String(m.body)).join('\n');
    ok(posted.length > 0 && !posted.some((p) => p.indexOf(WORDS) >= 0), 'Q never in what the chat posts', posted.join(' | ').slice(0, 300));
    ok(sent.length > 0 && sent.indexOf(WORDS) < 0, 'Q never in the report sent');
    ok(String(store.getItem('foxy.help') || '').length > 0 && String(store.getItem('foxy.help')).indexOf(WORDS) < 0, 'Q never in the help thread kept');
  }

  // ---- K (Build 34 audit L3) a report still going while another is begun: each keeps its own lines and its own draft ----
  {
    const { W } = wallet();
    const c = app(W);
    let release;
    const opened = [];
    W.problemSend = () => new Promise((r) => { release = r; });
    const keepOpen = W.helpThreadOpen;
    W.helpThreadOpen = (code, kind, kept) => { opened.push({ code, kind, kept }); return keepOpen(code, kind, kept); };
    c.hxBegin();
    c.hxYou('FLOW 1: my payment vanished');
    c._hx = { body: '{"report":1}', kind: 'money', code: 'FX-AAAAAA' };
    c.hxSend();
    // while it is out over Tor, a second report begun in the chat
    c.hxBegin();
    c.hxYou('FLOW 2: the SEND button is cut off');
    const second = { kind: 'screen', body: '' };
    c._hx = second;
    release({ code: 'FX-AAAAAA' });
    await until(() => opened.length === 1, 3000);
    const you = opened.length ? opened[0].kept.filter((l) => l.w === 'you').map((l) => l.x) : [];
    ok(you.indexOf('FLOW 1: my payment vanished') >= 0 && you.every((x) => x.indexOf('FLOW 2') < 0),
      'K audit L3 the sent case keeps its own flow’s words, not the new one’s', JSON.stringify(you));
    ok(c._hx === second, 'K audit L3 the report begun meanwhile keeps its draft');
    ok(lines(c).some((l) => l.text === 'FLOW 2: the SEND button is cut off'), 'K audit L3 and its lines stay on screen');
  }

  // ---- K4 (outside audit #2, Medium #5d) a report that fails after another was begun: nothing said into the new one, and no
  // TRY AGAIN that would send the new draft ----
  {
    const { W } = wallet();
    const c = app(W);
    let fail;
    W.problemSend = () => new Promise((r, j) => { fail = j; });
    c.hxBegin();
    c.hxYou('FLOW 1: my payment vanished');
    c._hx = { body: '{"report":1}', kind: 'money', code: 'FX-AAAAAA' };
    c.hxSend();
    c.hxBegin();
    c.hxYou('FLOW 2: the SEND button is cut off');
    const second = { kind: 'screen', body: '' };
    c._hx = second;
    fail(new Error('Tor is not connected'));
    await wait(60);
    const said = lines(c).filter((l) => /did not send/.test(String(l.text)));
    const again = lines(c).some((l) => chipOf(l, 'TRY AGAIN'));
    ok(said.length === 0 && !again && c._hx === second, 'K4 a report that fails after a newer one began: nothing said into it, no TRY AGAIN',
      JSON.stringify({ said: said.map((l) => l.text), again }));
  }

  // ---- K2 (Build 34 audit review R1) a beta report just left: the phone says "not yet", the chat says why, waits, and sends
  // the same report once more: one case, one thread, no third post; a second SEND meanwhile is the same send ----
  {
    const msgs = [];
    let sends = 0;
    const ctx = loadReal({ bridge: (w, m) => {
      msgs.push(m);
      if (m.action !== 'problemReport') return;
      setTimeout(() => {
        const R = w.FoxyWallet._scanResult;
        if (m.op === 'info') R(m.id, JSON.stringify({ build: '34', ios: '26', phone: 'iPhone17,1' }), null);
        else if (m.op === 'send') { sends += 1; if (sends === 1) R(m.id, null, 'Not yet: 1 s'); else R(m.id, '204', null); }
      }, 0);
    } });
    noBooks(ctx, 'no money here');
    const W = ctx.W;
    const c = app(W);
    c.hcReportProblem();
    tapChip(c, 'SCREEN LOOKS WRONG');
    c.hcSet({ draft: 'The SEND button is cut off on my phone' });
    view(c).hcSend();
    await until(() => chipOf(lastLine(c), 'SEND REPORT'), 20000);
    tapChip(c, 'SEND REPORT');
    const said = await until(() => lines(c).some((l) => l.text === 'Waiting a moment so your report goes on its own…'), 3000);
    ok(said, 'K2 audit R1 the wait is said in the chat, never a silent hold', JSON.stringify(lines(c).map((l) => l.text)));
    // (the Build 34 merge of the wheel and R1) the wheel stays up while the report waits its turn, its time limit past the wait
    const sw = Object.values(c._hxWaits || {}).filter((w) => w.kind === 'send')[0];
    ok(view(c).hcWheel === true && !!sw && sw.ms >= 1000 + W.problemSendWaitMs() + c.HX_SEND_PAD_MS, 'K2 merge: the wheel stays while the report waits, its limit past the wait and the page\'s whole wait after it', JSON.stringify({ wheel: view(c).hcWheel, ms: sw && sw.ms }));
    // a second SEND while it waits is the same send
    const again = W.problemSend(JSON.parse(JSON.stringify(msgs.filter((m) => m.op === 'send')[0])).body);
    await until(() => W.helpThreads().length === 1, 6000);
    await again.catch(() => null);
    const th = W.helpThreads();
    ok(th.length === 1 && sends === 2, 'K2 audit R1 sent once more after the wait: one thread, two asks of the phone, no third', JSON.stringify({ sends, th: th.length }));
    const cases = JSON.parse(ctx.storage.getItem('foxy.problems') || '[]');
    ok(cases.length === 1 && !cases[0].p, 'K2 audit R1 one case, taken, its secret kept', JSON.stringify(cases.map((x) => ({ c: x.c, p: x.p }))));
  }

  // ---- (the Build 34 merge) a slow send that ends well never shows "did not send": SEND REPORT's wheel waits the page's own
  // wait for the phone's answer and 10 s more (here both made short: the page waits 1.5 s, the pad is 0.2 s, and the old
  // limit, HX_REPORT_MS, 0.3 s, would have given up first), and a "not yet" adds its seconds ----
  for (const notYet of [false, true]) {
    let sends = 0;
    const ctx = loadReal({ bridge: (w, m) => {
      if (m.action !== 'problemReport') return;
      const R = w.FoxyWallet._scanResult;
      if (m.op === 'info') { setTimeout(() => R(m.id, JSON.stringify({ build: '34', ios: '26', phone: 'iPhone17,1' }), null), 0); return; }
      if (m.op !== 'send') return;
      sends += 1;
      const first = sends === 1;
      setTimeout(() => { if (notYet && first) R(m.id, null, 'Not yet: 1 s'); else R(m.id, '204', null); }, 1300);
    } });
    noBooks(ctx, 'no money here');
    const W = ctx.W;
    W._problemSendWaitSet(1500);
    const c = app(W);
    c.HX_SEND_PAD_MS = 200;
    c.hcReportProblem();
    tapChip(c, 'SCREEN LOOKS WRONG');
    c.hcSet({ draft: 'The SEND button is cut off on my phone' });
    view(c).hcSend();
    await until(() => chipOf(lastLine(c), 'SEND REPORT'), 20000);
    // the old limit made short only now, once the report is made (making it keeps its own wait)
    c.HX_REPORT_MS = 300;
    tapChip(c, 'SEND REPORT');
    // watched the whole way: the flow's lines become the thread at the end, so a "did not send" said on the way is looked for
    // while it waits, and in the thread kept
    let texts = [];
    const said = () => lines(c).forEach((l) => { if (texts.indexOf(String(l.text)) < 0) texts.push(String(l.text)); });
    const done = await until(() => { said(); return W.helpThreads().length === 1; }, 12000);
    said();
    texts = texts.concat(JSON.stringify(W.helpThreads()));
    ok(done && !texts.some((t) => /did not send/.test(t)) && sends === (notYet ? 2 : 1),
      'K3 merge: a slow send that ends well' + (notYet ? ', after a "not yet",' : '') + ' never shows "did not send"', JSON.stringify({ done, sends, texts }));
    W._problemSendWaitSet(100000);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  ' + (e && e.stack || e)); process.exit(1); });

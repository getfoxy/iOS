'use strict';
/* send-all-ui.js — SEND ALL's screens (build/app/26zc-send-all.js), lifted out of build/foxy-app.js and run against a stand-in
 * wallet.
 *
 *     node tests/send-all-ui.js
 *
 *   1. the pick list: every pile ticked at first, a tap unticks and ticks, NEXT only with one ticked, NOT INCLUDED with why;
 *   2. what the SEND screen reads in SEND ALL's mode becomes a destination, never an amount: an address, an invoice, an
 *      Ecash ID (asked EACH AS IT IS or GATHER FIRST), a bitcoin address; anything else is said no to;
 *   3. CONTACTS and BANK ACCOUNT lead to the same destinations, the exchange named;
 *   4. the confirmation: what they get, the full destination, the fees; an invoice too large says the most to ask for, with COPY;
 *   5. SEND ALL asks Face ID first, and a no sends nothing;
 *   6. the mode ends when its screens are left;
 *   7. the doors into it (acceptTarget, ctPayOne, bankAmount, the SEND screen) are where they should be. */
const fs = require('fs');
const path = require('path');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'foxy-app.js'), 'utf8');
function member(sig) {
  const at = src.indexOf('\n  ' + sig);
  if (at < 0) throw new Error('missing ' + sig);
  if (/ = $/.test(sig)) {   // a class field: up to its closing `};` or `];`
    const end = src.indexOf(';\n', at);
    return sig.replace(/ = $/, ': ') + src.slice(at + 3 + sig.length, end);
  }
  let i = src.indexOf('{', at + 3 + sig.length - 1), depth = 0;
  for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (depth === 0) break; } }
  return src.slice(at + 3, i + 1);
}
const A = 'https://a.test', B = 'https://b.test';
const METHODS = ['SA_SCREENS = ', 'SA_WHY = ', 'SA_ST = ', 'saMode() {', 'syncSendAll() {', 'saKey(m, u) {', 'saOpen() {', 'saFig(n, u) {', 'saWhy(w) {',
  'saListVals() {', 'saToggle(k) {', 'saPicks() {', 'saNext() {', 'saStepTo(step, extra) {', 'saBack() {', 'saStepVals() {', 'saMoveFees(plan) {', 'saLnOpen() {', 'saEcashOpen() {', 'saScan(kind) {', 'saGoContacts(kind) {', 'saCidTo(to, name) {', 'saClose() {', 'saTokDone() {', 'saTokTake() {', 'renderSendAll(c) {', 'saAccept(t, kind) {', 'saBankOf(to) {', 'saContact(c, typed) {', 'saBank(ex, addr) {',
  'saHowAsk(kind, to, name) {', 'saShowToken(i) {', 'saSavedAsk(then) {', 'saDest(dest) {', 'saToText(d) {', 'saFigs(by) {', 'saConversion(legs) {', 'SA_TOP = ', 'saLook(sp) {', 'saSpec() {', 'saSpecRaw() {', 'saGo() {', 'saRun(plan) {', 'saDoneSpec() {', 'saDoneSpecRaw() {'];

function make(over) {
  const o = over || {};
  const calls = { plan: [], run: [], bio: 0, toasts: [], cards: [], copied: [] };
  global.window = { FoxyWallet: Object.assign({
    mintUrl: A, homeMint: () => A,
    sendAllSources: () => ({ piles: [{ m: A, u: 'sat', amt: 5000 }, { m: A, u: 'usd', amt: 900 }, { m: B, u: 'sat', amt: 700 }],
      out: [{ m: B, u: 'sat', amt: 64, why: 'locked' }] }),
    sendAllState: () => null, sendAllRunning: () => false,
    sendAllPlan: (d, picks) => { calls.plan.push({ d, picks }); return Promise.resolve(o.plan || { dest: d, legs: [{ op: 'move', m: B, u: 'sat', to: A, get: 650, amt: 700, fee: 50 }, { op: 'ln', m: A, u: 'sat', get: 4900, amt: 4950, fee: 50 }], left: [], sum: { sat: { out: 4950, fee: 50 } }, get: { sat: 4900 } }); },
    sendAllRun: (p) => { calls.run.push(p); return Promise.resolve({ state: 'done', legs: [], left: [], sent: {}, fees: {}, got: {} }); },
    classify: (t) => (/^lnbc/.test(t) ? 'invoice' : /^ecashid1/.test(t) ? 'cashuid' : /^bc1/.test(t) ? 'address' : /@/.test(t) ? 'lnurl' : /^cashuB/.test(t) ? 'token' : null),
    biometric: () => { calls.bio += 1; return Promise.resolve(o.bio || 'yes'); },
    reason: (e) => String((e && e.message) || e),
  }, o.wallet || {}) };
  const a = new Function('return {' + METHODS.map(member).join(',\n') + '}')();
  Object.assign(a, {
    calls,
    state: Object.assign({ screen: 'home', stack: [] }, o.state || {}),
    setState(x) { Object.assign(this.state, typeof x === 'function' ? x(this.state) : x); },
    toast(m) { calls.toasts.push(m); },
    blockedCard(kind, spec) { calls.cards.push({ kind, spec }); },
    goSwitchMint(extra) { this.setState(Object.assign({ screen: 'switchMint', stack: this.state.stack.concat([this.state.screen]) }, extra)); },
    offlineNow: () => false, offlineNo: () => {},
    showMelt: () => {}, hideMelt: () => {},
    mintNameOf: (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\.test$/, ''),
    unitWord: (u) => (u === 'usd' ? 'DOLLARS' : 'BITCOIN'),
    unitFigure: (n, u) => (u === 'usd' ? '$ ' + (n / 100).toFixed(2) : '₿ ' + n),
    cfRow: (label, value) => ({ label, value }),
    px: () => 100000, copyText: (t) => { calls.copied.push(t); return true; },
    back() { const s = this.state; this.setState({ screen: s.stack[s.stack.length - 1] || 'home', stack: s.stack.slice(0, -1) }); },
  });
  return a;
}
const tick = () => new Promise((r) => setTimeout(r, 0));
global.CTA_INK = () => '#000';

async function run() {
  console.log('1. the pick list');
  {
    const a = make();
    a.saOpen();
    ok(a.state.screen === 'switchMint' && a.state.tillList === 'sendall' && a.state.saOn, 'SEND ALL opens the mint list as its pick list', JSON.stringify({ sc: a.state.screen, l: a.state.tillList }));
    ok(a.state.saTick.length === 3, 'every pile ticked at first', JSON.stringify(a.state.saTick));
    let L = a.saListVals();
    ok(L.rows.length === 3 && L.rows.every((r) => r.here) && L.rows[1].name === 'a · DOLLARS' && L.rows[1].host === '$ 9.00', 'a row for each mint and currency, its balance, ticked', JSON.stringify(L.rows.map((r) => [r.name, r.host, r.here])));
    ok(L.past.length === 1 && L.pastLabel === 'NOT INCLUDED' && /Locked/.test(L.past[0].host), 'NOT INCLUDED, with why', JSON.stringify(L.past));
    L.rows[2].tap();
    L = a.saListVals();
    ok(!L.rows[2].here && a.state.saTick.length === 2, 'a tap unticks', JSON.stringify(a.state.saTick));
    a.state.hidden = true;
    ok(a.saListVals().rows.every((r) => r.host === '••••'), 'balances hidden under HIDE BALANCE', '');
    a.state.hidden = false;
    a.state.saTick = [];
    ok(!a.saListVals().next.on, 'NEXT is off with nothing ticked', '');
    a.saNext();
    ok(a.state.screen === 'switchMint', 'and does nothing', a.state.screen);
    a.state.saTick = [A + '|sat'];
    a.saListVals().next.tap();
    const how = a.saListVals();
    ok(a.state.screen === 'switchMint' && how.title === 'HOW DO YOU WANT TO SEND IT?' && how.rows.map((r) => r.name).join() === 'LIGHTNING,ECASH,ON-CHAIN',
       'NEXT: HOW DO YOU WANT TO SEND IT? LIGHTNING, ECASH, ON-CHAIN (no contacts at the top)', JSON.stringify(how.rows.map((r) => r.name)));
    ok(!how.next.shown, 'no button under it: a row is the choice', '');
    how.rows[1].tap();
    ok(a.saListVals().title === 'ECASH' && a.saListVals().rows.map((r) => r.name).join() === 'KEEP THEM AT EACH MINT,GATHER THEM AT ONE MINT', 'ECASH: keep at each mint, or gather', '');
    await tick();
    ok(/Fee about ₿ 50/.test(a.saListVals().rows[1].host), 'the gathering\u2019s fee beside it', a.saListVals().rows[1].host);
    ok(a.saBack() && a.state.saStep === 'how' && a.saBack() && a.state.saStep === 'pick' && !a.saBack(), 'back is a step at a time, to the pick list', a.state.saStep);
  }

  console.log('\n1b. LIGHTNING, ECASH and ON-CHAIN');
  {
    const a = make({ plan: { refuse: 'no-amount', askMost: 4321, legs: [{ op: 'move', m: B, u: 'sat', fee: 12 }], left: [], sum: {}, get: {} },
      state: { saOn: true, saTick: [A + '|sat', B + '|sat'], screen: 'switchMint', tillList: 'sendall', saStep: 'how', saSteps: ['pick'], stack: ['home'] } });
    a.saListVals().rows[0].tap();
    ok(a.state.saStep === 'ln' && /Working out/.test(a.saListVals().rows[0].host), 'LIGHTNING: the exact amount is worked out at once', a.saListVals().rows[0].host);
    await tick();
    const ln = a.saListVals();
    ok(a.calls.plan[0].d.kind === 'invoice' && ln.rows[0].name === 'INVOICE FOR EXACTLY ₿ 4321', 'INVOICE FOR EXACTLY ₿ 4321', ln.rows[0].name);
    ok(/Gathered at one mint first\. Fee about ₿ 12/.test(ln.rows[0].host), 'the invoice gathers at one mint first, its fee said', ln.rows[0].host);
    ok(ln.rows.map((r) => r.name).slice(1).join() === 'LIGHTNING ADDRESS,CONTACTS,BANK ACCOUNT', 'then LIGHTNING ADDRESS, CONTACTS and BANK ACCOUNT', '');
    ln.rows[0].tap();
    ok(a.calls.copied[0] === '4321' && a.state.screen === 'sendHow' && a.state.saKind === 'ln', 'a tap copies the amount and opens the camera for the invoice', JSON.stringify({ c: a.calls.copied, sc: a.state.screen }));
    ok(a.saAccept('bc1qx', 'address') === false && /Lightning/.test(a.calls.toasts.pop()), 'a bitcoin address is not read there', '');
    a.saAccept('lnbc1x', 'invoice'); await tick();
    ok(a.calls.plan[1].d.kind === 'invoice' && a.calls.plan[1].d.to === 'lnbc1x', 'the invoice: its plan', JSON.stringify(a.calls.plan[1].d));
    // CONTACTS inside LIGHTNING: those with an address; an Ecash ID contact is not one
    a.state.screen = 'switchMint';
    ln.rows[2].tap();
    ok(a.state.screen === 'contacts' && a.state.saKind === 'ln', 'LIGHTNING > CONTACTS', a.state.saKind);
    const n0 = a.calls.plan.length;
    a.saContact({ handle: 'ecashid1z', name: 'Z', cid: { id: '02' } });
    ok(a.calls.plan.length === n0 && /Lightning address/.test(a.calls.toasts.pop()), 'an Ecash ID contact is not paid by Lightning', '');
    a.saContact({ handle: 'zed@x.test', name: 'Zed' }); await tick();
    ok(a.calls.plan[n0].d.kind === 'ln' && a.calls.plan[n0].d.to === 'zed@x.test', 'a contact\u2019s address is', JSON.stringify(a.calls.plan[n0].d));
    const b = make({ state: { saOn: true, saTick: [A + '|sat', B + '|sat'], screen: 'switchMint', tillList: 'sendall', saStep: 'ecash', saSteps: ['pick', 'how'], stack: ['home'] } });
    b.saListVals().rows[1].tap();
    const at = b.saListVals();
    ok(at.title === 'GATHER AT WHICH MINT?' && at.rows.length === 2, 'GATHER THEM AT ONE MINT: which mint', JSON.stringify(at.rows.map((r) => r.name)));
    at.rows[1].tap();
    ok(b.state.saGatherAt === B, 'the mint picked', b.state.saGatherAt);
    const to = b.saListVals();
    ok(to.rows.map((r) => r.name).join() === 'SEND TO AN ECASH ID,MAKE ECASH', 'then SEND TO AN ECASH ID or MAKE ECASH', '');
    to.rows[1].tap(); await tick();
    ok(b.calls.plan[0].d.kind === 'token' && b.calls.plan[0].d.gather === true, 'MAKE ECASH, gathered', JSON.stringify(b.calls.plan[0].d));
    b.state.screen = 'switchMint';
    to.rows[0].tap();
    ok(b.state.screen === 'contacts' && b.state.saKind === 'cid', 'SEND TO AN ECASH ID: the contacts', b.state.screen);
    b.saContact({ handle: 'ecashid1q', name: 'Q', cid: { id: '02' } }); await tick();
    ok(b.calls.plan[1].d.kind === 'cid' && b.calls.plan[1].d.gather === true && b.calls.cards.length === 0, 'a contact\u2019s Ecash ID, gathered as chosen, with no second question', JSON.stringify(b.calls.plan[1].d));
    const c = make({ state: { saOn: true, saTick: [A + '|sat'], screen: 'switchMint', tillList: 'sendall', saStep: 'how', saSteps: ['pick'], stack: ['home'] } });
    c.saListVals().rows[2].tap();
    ok(c.state.screen === 'sendHow' && c.state.saKind === 'onchain', 'ON-CHAIN: the camera for a bitcoin address', c.state.saKind);
  }

  console.log('\n2. what is read is a destination');
  {
    const a = make({ state: { saOn: true, saTick: [A + '|sat', B + '|sat'], screen: 'sendHow', stack: ['home', 'switchMint'] } });
    a.saAccept('bob@pay.test', 'lnurl');
    await tick();
    ok(a.calls.plan.length === 1 && a.calls.plan[0].d.kind === 'ln' && a.calls.plan[0].d.to === 'bob@pay.test', 'an address: a plan to it', JSON.stringify(a.calls.plan[0] && a.calls.plan[0].d));
    ok(JSON.stringify(a.calls.plan[0].picks) === JSON.stringify([{ m: A, u: 'sat' }, { m: B, u: 'sat' }]), 'of what is ticked, and only that', JSON.stringify(a.calls.plan[0].picks));
    ok(a.state.screen === 'saConfirm' && !!a.state.saPlan, 'then the confirmation', a.state.screen);
    a.state.screen = 'sendHow';
    a.saAccept('lnbc1x', 'invoice'); await tick();
    ok(a.calls.plan[1].d.kind === 'invoice', 'an invoice', JSON.stringify(a.calls.plan[1].d));
    a.state.screen = 'sendHow';
    a.saAccept('bc1qxyz', 'address'); await tick();
    ok(a.calls.plan[2].d.kind === 'onchain', 'a bitcoin address: on chain', JSON.stringify(a.calls.plan[2].d));
    a.saAccept('ecashid1abc', 'cashuid');
    const card = a.calls.cards.pop();
    ok(card && card.kind === 'saHow' && card.spec.retry === 'EACH AS IT IS' && card.spec.shut.label === 'GATHER FIRST', 'an Ecash ID asks EACH AS IT IS or GATHER FIRST', JSON.stringify(card && card.spec.title));
    card.spec.shut.tap(); await tick();
    ok(a.calls.plan[3].d.kind === 'cid' && a.calls.plan[3].d.gather === true && a.calls.plan[3].d.to === 'ecashid1abc', 'GATHER FIRST', JSON.stringify(a.calls.plan[3].d));
    const n = a.calls.plan.length;
    ok(a.saAccept('cashuBxyz', 'token') === false && a.calls.plan.length === n && /SEND ALL pays/.test(a.calls.toasts.pop()), 'a token is said no to, nothing planned', '');
  }

  console.log('\n3. CONTACTS and BANK ACCOUNT');
  {
    const a = make({ state: { saOn: true, saTick: [A + '|sat'], screen: 'contacts', stack: ['home'] } });
    a.saContact({ handle: 'carol@x.test', name: 'Carol' }); await tick();
    ok(a.calls.plan[0].d.kind === 'ln' && a.calls.plan[0].d.to === 'carol@x.test', 'a contact’s address', JSON.stringify(a.calls.plan[0].d));
    a.saContact({ handle: 'ecashid1zz', name: 'Dan', cid: { id: '02' } });
    const card = a.calls.cards.pop();
    card.spec.go(); await tick();
    ok(a.calls.plan[1].d.kind === 'cid' && a.calls.plan[1].d.gather === false && a.calls.plan[1].d.name === 'Dan', 'a contact’s Ecash ID, each balance as it is', JSON.stringify(a.calls.plan[1].d));
    a.state.screen = 'bankAsk';
    a.saBank('strike', 'me@strike.me'); await tick();
    ok(a.calls.plan[2].d.kind === 'ln' && a.calls.plan[2].d.ex === 'strike' && a.calls.plan[2].d.to === 'me@strike.me', 'an exchange’s address, the exchange named', JSON.stringify(a.calls.plan[2].d));
    a.state.screen = 'sendHow';
    a.state.bank = { ex: 'strike', to: 'me@strike.me' };
    a.saAccept('me@strike.me', 'lnurl'); await tick();
    ok(a.calls.plan[3].d.ex === 'strike', 'and read again, still that exchange', JSON.stringify(a.calls.plan[3].d));
  }

  console.log('\n4. the confirmation');
  {
    const a = make({ state: { saOn: true, screen: 'saConfirm', stack: ['home', 'switchMint', 'sendHow'],
      saPlan: { dest: { kind: 'ln', to: 'bob@pay.test' }, legs: [{ op: 'ln', m: A, u: 'sat', get: 4900, amt: 4950, fee: 50 }, { op: 'ln', m: A, u: 'usd', get: 8000, pay: 820, amt: 840, fee: 20 }],
        left: [{ m: B, u: 'sat', amt: 64, why: 'locked' }], sum: { sat: { out: 4950, fee: 50 }, usd: { out: 840, fee: 20 } }, get: { sat: 12900 } } } });
    const sp = a.saSpec();
    const row = (l) => (sp.stack.filter((r) => r.label === l)[0] || {}).value;
    const last = sp.stack[sp.stack.length - 1];
    ok(last.big && last.value === '₿ 12900' && last.label === 'THEY GET', 'what they get, large, last of the stack', JSON.stringify(last));
    ok(row('TO') === 'bob@pay.test', 'the full destination', row('TO'));
    ok(row('TOTAL') === '₿ 4950 + $ 8.40' && row('NETWORK FEES') === '₿ 50 + $ 0.20', 'what leaves and the fees, each in its unit', row('TOTAL') + ' / ' + row('NETWORK FEES'));
    ok(row('CONVERSION FEE') === '$ 0.20', 'the conversion fee of the dollars: $8.20 for 8,000 sats at $100,000', row('CONVERSION FEE'));
    ok(sp.details.some((r) => /Locked/.test(r.value)) && sp.details.some((r) => /^A · BITCOIN$/.test(r.label)), 'each mint\u2019s part and what stays, with why, under MORE DETAILS', JSON.stringify(sp.details));
    ok(!!sp.go && !!sp.secondary, 'the main button at the foot, CANCEL beside it (the confirmation shell)', '');
    ok(sp.cta === 'SEND ALL', 'SEND ALL', sp.cta);
    a.state.saPlan = { dest: { kind: 'invoice', to: 'lnbc1big' }, refuse: 'too-big', askMost: 4900, legs: [], left: [], sum: {}, get: {} };
    const big = a.saSpec();
    const bl = big.stack[big.stack.length - 1];
    ok(bl.label === 'ASK FOR AT MOST' && bl.value === '₿ 4900' && big.cta === 'COPY AMOUNT', 'an invoice too large: the most to ask for', JSON.stringify(bl));
    big.go();
    ok(a.calls.copied[0] === '4900', 'copied', JSON.stringify(a.calls.copied));
  }

  console.log('\n5. Face ID first');
  {
    const plan = { dest: { kind: 'ln', to: 'x@y.test' }, legs: [], left: [] };
    const no = make({ bio: 'no', state: { saPlan: plan, screen: 'saConfirm', stack: [] } });
    no.saGo(); await tick(); await tick();
    ok(no.calls.bio === 1 && no.calls.run.length === 0, 'a no sends nothing', JSON.stringify({ bio: no.calls.bio, run: no.calls.run.length }));
    const yes = make({ state: { saPlan: plan, screen: 'saConfirm', stack: [] } });
    yes.saGo(); await tick(); await tick();
    ok(yes.calls.bio === 1 && yes.calls.run.length === 1 && yes.state.screen === 'saDone', 'a yes: the run, and its screen', JSON.stringify({ bio: yes.calls.bio, run: yes.calls.run.length, sc: yes.state.screen }));
  }

  console.log('\n6. the mode ends with its screens');
  {
    const a = make({ state: { saOn: true, screen: 'sendHow', saPlan: {} } });
    a.syncSendAll();
    ok(a.state.saOn, 'on the SEND screen it stays', '');
    a.state.screen = 'home';
    a.syncSendAll();
    ok(!a.state.saOn && !a.state.saPlan, 'at home it is gone', '');
    const b = make({ state: { saOn: true, screen: 'switchMint', tillList: false, bankPick: false } });
    b.syncSendAll();
    ok(b.state.tillList === 'sendall', 'back from BANK ACCOUNT’s list: the pick list again, not switching', String(b.state.tillList));
  }

  console.log('\n6b. tokens: shown one by one, and DONE asks whether they were saved');
  {
    const a = make({ wallet: { tagsFor: (h) => ({ token: 'cashuBtok-' + h }) },
      state: { saOn: true, screen: 'saDone', stack: [], saRun: { state: 'done', legs: [{ op: 'token', u: 'sat', get: 500, h: 't1', st: 'paid' }], left: [], tokens: ['t1'], got: { sat: 500 }, fees: {} } } });
    const sp = a.saDoneSpec();
    ok(sp.cta === 'SHOW TOKEN 1 OF 1', 'SHOW TOKEN 1 OF 1', sp.cta);
    sp.go();
    ok(a.state.screen === 'tokenOut' && a.state.tokenOut === 'cashuBtok-t1' && a.state.tokenOutSats === 500, 'the token screen, with that token', JSON.stringify({ sc: a.state.screen, t: a.state.tokenOut }));
    // three tokens, paged on the token screen
    const p3 = make({ wallet: { tagsFor: (h) => ({ token: 'cashuBtok-' + h }), takeBackToken: (t) => { p3.calls.taken = t; return Promise.resolve({ sats: 1 }); } },
      state: { saOn: true, screen: 'saDone', stack: [], saRun: { state: 'done', left: [], tokens: ['a', 'b', 'c'], got: {}, fees: {},
        legs: ['a', 'b', 'c'].map((h) => ({ op: 'token', u: 'sat', get: 100, h, st: 'paid' })) } } });
    p3.saShowToken(0);
    let v = p3.renderSendAll({ s: p3.state, sc: p3.state.screen });
    ok(v.saTokShown && v.saTokPage === 'TOKEN 1 OF 3' && v.saTokCta === 'NEXT TOKEN' && v.saTokTakeLabel === 'TAKE IT BACK', 'TOKEN 1 OF 3, TAKE IT BACK, NEXT TOKEN at the foot', JSON.stringify(v));
    v.saTokTake(); await tick(); await tick();
    v = p3.renderSendAll({ s: p3.state, sc: p3.state.screen });
    ok(p3.calls.taken === 'cashuBtok-a' && v.saTokTakeLabel === 'TAKEN BACK', 'TAKE IT BACK takes that token back', v.saTokTakeLabel);
    v.saTokGo(); v = p3.renderSendAll({ s: p3.state, sc: p3.state.screen });
    ok(p3.state.tokenOut === 'cashuBtok-b' && v.saTokPage === 'TOKEN 2 OF 3' && v.saTokTakeLabel === 'TAKE IT BACK', 'NEXT TOKEN: the second', v.saTokPage);
    v.saTokGo(); v = p3.renderSendAll({ s: p3.state, sc: p3.state.screen });
    ok(v.saTokCta === 'DONE', 'DONE on the last', v.saTokCta);
    v.saTokGo();
    const ask = p3.calls.cards.pop();
    ok(ask && ask.kind === 'saSaved', 'DONE asks whether every one was saved', JSON.stringify(ask && ask.kind));
    ask.spec.go();
    ok(p3.state.screen === 'home' && !p3.state.saOn, 'and then home', p3.state.screen);
    let closed = false;
    a.saSavedAsk(() => { closed = true; });
    const card = a.calls.cards.pop();
    ok(card.kind === 'saSaved' && card.spec.retry === 'YES, SAVED', 'DID YOU SAVE EVERY TOKEN?', card.spec.title);
    card.spec.shut.tap();
    ok(!closed, 'NOT YET keeps it open', '');
    card.spec.go();
    ok(closed, 'YES, SAVED closes', '');
  }

  console.log('\n7. the doors into it');
  {
    const at = (sig) => member(sig);
    ok(/this\.state\.saOn && this\.saAccept/.test(at('acceptTarget(text) {')), 'acceptTarget hands SEND ALL’s reads to saAccept', '');
    ok(/this\.state\.saOn && this\.saContact/.test(at('ctPayOne(c, typed) {')), 'ctPayOne to saContact', '');
    ok(/this\.state\.saOn && this\.saBank/.test(at('bankAmount(ex, addr, short) {')), 'bankAmount to saBank', '');
    const send = at('renderSend(c) {');
    ok(/clCardOn: !cardOut && !sa/.test(send) && /clEcashOn: !cardOut && !sa/.test(send) && /clBankOn: !cardOut && !sa/.test(send)
       && /clContactsOn: !sa/.test(send) && /emailOk && sa\) \{ this\.saAccept/.test(send),
       'the SEND screen in SEND ALL\u2019s mode only reads (camera, PASTE, TYPE): the choices were made on its rows', '');
    ok(/sendHowTitle: sa \? 'SEND ALL TO'/.test(send) && /sendHowLine: !sa \?/.test(send), 'the SEND screen\u2019s title and line say SEND ALL TO in its mode (sendHowTitle, sendHowLine)', '');
    ok(/mode === 'sendall'\) return this\.saListVals/.test(at('tillListVals(row0) {')), 'tillListVals hands the pick list to saListVals', '');
    ok(/tillPastLabel: \(L && L\.pastLabel\) \|\| 'PAST'/.test(at('renderMints(c) {')), 'the list\u2019s second heading is its own (tillPastLabel: NOT INCLUDED)', '');
    ok(/label: 'SEND ALL'/.test(src), 'the menu row is in', '');
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exitCode = 1;
}
run().catch((e) => { console.error(e); process.exitCode = 1; });

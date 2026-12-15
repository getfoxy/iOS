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
 *   5b. with a Foxy PIN or FACE ID LOCK on, the lock asks (`lockAsk`, audit 2026-12-11 H3): 'unavailable' never passes a PIN,
 *      the pad is shown, and an answer that comes while Foxy is locked waits for it to be unlocked;
 *   6. the mode ends when its screens are left;
 *   7. the doors into it (acceptTarget, ctPayOne, bankAmount, the SEND screen) are where they should be;
 *   8. the review's fixes on screen: "no fees" only where every mint charges none (L4); an invoice made for the figure shown
 *      goes on though the quotes moved a sat (M3); the too-large screen's words match the flow (L3); the new reasons said
 *      (M2, L1, L2, L5); DELETE ALL DATA warns while a SEND ALL token may be unclaimed (L6);
 *   9. audit 2026-12-11 H4: a SEND ALL between its legs is money moving (`moneyBusy`, `moneyMoving`), and DELETE ALL DATA is
 *      refused while it runs, at the first prompt and at the wipe;
 *  10. the keeper's two-phone test (2026-12-11): SENDING shows what is being sent, never $0.00; what stayed is on the report at
 *      once, with why; a crossing's landing or the run's own payment raises no RECEIVED or SENT, while another's payment in
 *      still does; the run's rows are marked said before OK lets its record go; an Ecash ID's fee where the mint charges
 *      none is NONE, never a figure. */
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
  'saListVals() {', 'saToggle(k) {', 'saPicks() {', 'saNext() {', 'saStepTo(step, extra) {', 'saBack() {', 'saStepVals() {', 'saMoveFees(plan) {', 'saEcashOpen() {', 'saExactSpec() {', 'saClose() {', 'saTokDone() {', 'saTokTake() {', 'renderSendAll(c) {', 'saAccept(t, kind) {', 'saBankOf(to) {', 'saContact(c, typed) {', 'saCidCheck(t, name, go) {', 'saBank(ex, addr) {',
  'saKeepFee() {', 'saHowAsk(kind, to, name) {', 'sendAllTokensWords() {', 'cidUnsentWords() {', 'saShowToken(i) {', 'saSavedAsk(then) {', 'saDest(dest) {', 'saToText(d) {', 'saFigs(by) {', 'saConversion(legs) {', 'SA_TOP = ', 'saLook(sp) {', 'saSpec() {', 'saSpecRaw() {', 'saGo() {', 'lockAsk(go, why, cancelled) {', 'saRun(plan) {', 'saCidUnsent(l) {', 'saDoneSpec() {', 'saDoneSpecRaw() {', 'saGotSoFar(r) {', 'saOwnsEv(ev) {', 'saTokensCard(run) {', 'saHoldsScreen() {', 'sendAllGoing() {'];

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
    setState(x, cb) { Object.assign(this.state, typeof x === 'function' ? x(this.state) : x); if (typeof cb === 'function') cb(); },
    toast(m) { calls.toasts.push(m); },
    blockedCard(kind, spec) { calls.cards.push({ kind, spec }); },
    goSwitchMint(extra) { this.setState(Object.assign({ screen: 'switchMint', stack: this.state.stack.concat([this.state.screen]) }, extra)); },
    offlineNow: () => false, offlineNo: () => {},
    cidBadCard(e) { calls.cards.push({ kind: 'cidBad', spec: { reason: String((e && e.message) || e) } }); },
    cidOwnCard() { calls.cards.push({ kind: 'cidOwn', spec: {} }); },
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
    ok(a.state.screen === 'sendHow' && a.state.saOn && !a.state.saKind, 'NEXT: the SEND screen, in SEND ALL’s mode (no choice screen first)', a.state.screen);
  }

  console.log('\n1b. MAKE ECASH, and an invoice not for exactly everything');
  {
    const b = make({ state: { saOn: true, saTick: [A + '|sat', B + '|sat'], screen: 'sendHow', stack: ['home', 'switchMint'] } });
    b.saEcashOpen();
    const ec = b.saListVals();
    ok(b.state.screen === 'switchMint' && ec.title === 'MAKE ECASH' && ec.rows.map((r) => r.name).join() === 'KEEP THEM AT EACH MINT,GATHER THEM AT ONE MINT',
       'MAKE ECASH: keep at each mint, or gather', JSON.stringify(ec.rows.map((r) => r.name)));
    ok(/Working out the fee/.test(ec.rows[1].host), 'the gathering’s fee is worked out at once', ec.rows[1].host);
    await tick();
    ok(/Fee about ₿ 50/.test(b.saListVals().rows[1].host), 'and said beside it', b.saListVals().rows[1].host);
    b.saListVals().rows[1].tap();
    const at = b.saListVals();
    ok(at.title === 'GATHER AT WHICH MINT?' && at.rows.length === 2, 'GATHER THEM AT ONE MINT: which mint', JSON.stringify(at.rows.map((r) => r.name)));
    ok(b.saBack() && b.state.saStep === 'ecash' && !b.saBack(), 'back is a step at a time, then off the list (the SEND screen)', b.state.saStep);
    b.saListVals().rows[1].tap();
    b.saListVals().rows[1].tap(); await tick();
    ok(b.state.saGatherAt === B && b.calls.plan[1].d.kind === 'token' && b.calls.plan[1].d.gather === true, 'MAKE ECASH gathered at the mint picked', JSON.stringify(b.calls.plan[1].d));
    const k = make({ state: { saOn: true, saTick: [A + '|sat'], screen: 'sendHow', stack: ['home', 'switchMint'] } });
    k.saEcashOpen(); k.saListVals().rows[0].tap(); await tick();
    ok(k.calls.plan[1].d.kind === 'token' && k.calls.plan[1].d.gather === false, 'KEEP THEM AT EACH MINT: a token a mint', JSON.stringify(k.calls.plan[1].d));
    // an invoice: for exactly everything it goes on; for anything else, PASTE AN INVOICE FOR EXACTLY
    const mk = (asked, refuse) => make({ plan: { dest: { kind: 'invoice', to: 'lnbc1x' }, refuse, asked, askMost: 4321,
      legs: [{ op: 'move', m: B, u: 'sat', fee: 12 }, { op: 'invoice', m: A, u: 'sat', get: asked, amt: asked, fee: 0 }], left: [], sum: {}, get: {} },
      state: { saOn: true, saTick: [A + '|sat', B + '|sat'], screen: 'sendHow', stack: ['home', 'switchMint'] } });
    for (const [asked, refuse, said] of [[0, 'no-amount', 'none'], [9000, 'too-big', 'too much'], [1000, undefined, 'too little']]) {
      const a = mk(asked, refuse);
      a.saAccept('lnbc1x', 'invoice'); await tick();
      ok(a.state.screen === 'saExact', 'an invoice for ' + said + ': PASTE AN INVOICE', a.state.screen);
      const sp = a.saExactSpec();
      const big = sp.stack[sp.stack.length - 1];
      ok(big.label === 'ASK FOR EXACTLY' && big.value === '₿ 4321' && sp.stack[0].value === '₿ 12' && sp.cta === 'PASTE' && sp.secondary.label === 'SCAN',
         '  ASK FOR EXACTLY ₿ 4321, the gathering’s fee, PASTE and SCAN at the foot', JSON.stringify(sp.stack));
      sp.from.go();
      ok(a.calls.copied.pop() === '4321', '  COPY AMOUNT', '');
    }
    const right = mk(4321, undefined);
    right.saAccept('lnbc1x', 'invoice'); await tick();
    ok(right.state.screen === 'saConfirm', 'an invoice for exactly everything goes straight on', right.state.screen);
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

  // (outside audit 2, low) an ID read whole before HOW SHOULD IT GO? (`saCidCheck`): a corrupt one never reaches GATHER FIRST
  {
    const a = make({ state: { saOn: true, saTick: [A + '|sat', B + '|sat'], screen: 'sendHow', stack: ['home'] },
      wallet: { cashuIdCheck: (t) => (t === 'ecashid1good' ? Promise.resolve({ id: '02', own: false }) : Promise.reject(new Error('That is not an Ecash ID.'))) } });
    a.saAccept('ecashid1bad', 'cashuid'); await tick();
    let c = a.calls.cards.pop();
    ok(c && c.kind === 'cidBad' && !a.calls.cards.some((x) => x.kind === 'saHow') && a.calls.plan.length === 0, 'a corrupt Ecash ID: refused before HOW SHOULD IT GO?, nothing planned', JSON.stringify(c));
    a.saContact({ handle: 'ecashid1bad', name: 'Mal', cid: { id: '03' } }); await tick();
    c = a.calls.cards.pop();
    ok(c && c.kind === 'cidBad', 'a contact’s corrupt Ecash ID too', JSON.stringify(c));
    a.saAccept('ecashid1good', 'cashuid'); await tick();
    c = a.calls.cards.pop();
    ok(c && c.kind === 'saHow', 'a whole one: HOW SHOULD IT GO? as before', JSON.stringify(c && c.kind));
    a.saAccept('ecashid1good', 'cashuid'); a.state.screen = 'home'; await tick();
    ok(!a.calls.cards.length, 'the screen moved on while it was read: nothing opens');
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
    ok(bl.label === 'ASK FOR EXACTLY' && bl.value === '₿ 4900' && big.cta === 'COPY AMOUNT', 'an invoice too large: the figure to ask for', JSON.stringify(bl));
    ok(!/smaller invoice is paid/i.test(big.subtitle) && /exactly this amount/.test(big.subtitle), 'and its words say what the flow does: an invoice for exactly this (review L3)', big.subtitle);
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

  console.log('\n5b. the lock asks, where there is one (audit H3)');
  {
    const plan = { dest: { kind: 'ln', to: 'x@y.test' }, legs: [], left: [] };
    const locked = (o) => {
      const a = make({ bio: o.bio, wallet: { pinIsSet: () => !!o.pin, faceLock: () => !!o.face }, state: { saPlan: plan, screen: 'saConfirm', stack: [] } });
      a.pads = [];
      let open = null;
      a.unlockedP = o.lockedUntil ? new Promise((r) => { open = r; }) : Promise.resolve();
      a.unlock = () => open && open();
      Object.assign(a, { pinOverlay(p) { a.pads.push(p); }, pinTry: (pin) => ({ ok: pin === '1234', message: 'Wrong PIN.' }), pinDismiss() {}, pinUnlocked: () => a.unlockedP });
      return a;
    };
    const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
    for (const bio of ['unavailable', 'yes']) {
      const a = locked({ pin: true, face: false, bio });
      a.saGo(); await settle();
      ok(a.calls.run.length === 0 && a.pads.length === 1 && a.calls.bio === 0, 'PIN set, FACE ID LOCK off, the phone saying ' + bio + ': the PIN pad, nothing sent',
        JSON.stringify({ run: a.calls.run.length, pads: a.pads.length, bio: a.calls.bio }));
      const warned = [];
      a.pads[0].onSubmit('0000', (m) => warned.push(m)); await settle();
      ok(a.calls.run.length === 0 && warned.length === 1, 'a wrong PIN sends nothing', JSON.stringify({ run: a.calls.run.length, warned }));
      a.pads[0].onSubmit('1234', () => {}); await settle();
      ok(a.calls.run.length === 1 && a.state.screen === 'saDone', 'the right PIN: the run, once', String(a.calls.run.length));
    }
    {
      const a = locked({ pin: true, face: true, bio: 'unavailable' });
      a.saGo(); await settle();
      ok(a.calls.run.length === 0 && a.pads.length === 1, 'PIN and FACE ID LOCK, a phone with no passcode: \'unavailable\' falls to the PIN pad', JSON.stringify({ run: a.calls.run.length, pads: a.pads.length }));
    }
    {
      const a = locked({ pin: true, face: true, bio: 'yes', lockedUntil: true });
      a.saGo(); await settle();
      ok(a.calls.run.length === 0, 'the face\'s yes while Foxy is locked waits for the unlock', String(a.calls.run.length));
      a.unlock(); await settle();
      ok(a.calls.run.length === 1 && a.pads.length === 0, 'and then runs, once', JSON.stringify({ run: a.calls.run.length, pads: a.pads.length }));
    }
    {
      const a = locked({ pin: false, face: false, bio: 'unavailable' });
      a.saGo(); await settle();
      ok(a.calls.run.length === 1 && a.calls.bio === 1, 'no PIN and no FACE ID LOCK, a phone with no passcode: as before, the person chose none', JSON.stringify({ run: a.calls.run.length, bio: a.calls.bio }));
    }
    {
      const a = locked({ pin: false, face: true, bio: 'yes' });
      a.saGo(); a.saGo(); await settle();
      ok(a.calls.run.length === 1, 'FACE ID LOCK with no PIN: a yes runs it, once for two taps', String(a.calls.run.length));
    }
  }

  console.log('\n9. DELETE ALL DATA while SEND ALL runs (audit H4)');
  {
    const lifted = new Function('return {' + ['moneyBusy() {', 'moneyMoving() {', 'sendAllGoing() {', 'deleteAllRefused() {', 'askDeleteAll(overlay) {', 'wipeAndRestart(overlay) {'].map(member).join(',\n') + '}')();
    const mk = (screenRun, walletRun) => {
      const a = make({ wallet: { proofLockDepth: () => 0, sendAllRunning: () => walletRun, wipeDevice: () => { a.wiped += 1; return Promise.resolve({}); } },
        state: { saBusy: screenRun } });
      Object.assign(a, lifted, { wiped: 0, wipedAndRestarting() { a.restarted = true; } });
      return a;
    };
    for (const [screenRun, walletRun, name] of [[true, false, 'its screen\'s run'], [false, true, 'the wallet\'s run (resumed at the open)']]) {
      const a = mk(screenRun, walletRun);
      ok(a.moneyBusy() && a.moneyMoving(), 'SEND ALL between legs, ' + name + ': money is moving (moneyBusy and moneyMoving)', JSON.stringify([a.moneyBusy(), a.moneyMoving()]));
      let threw = null;
      try { a.askDeleteAll(null); } catch (e) { threw = e; }
      ok(!threw && a.calls.toasts.length === 1 && /moving money/.test(a.calls.toasts[0]), 'DELETE ALL DATA is refused at its first prompt, with words', JSON.stringify({ threw: threw && threw.message, toasts: a.calls.toasts }));
      await a.wipeAndRestart(null);
      ok(a.wiped === 0 && !a.restarted, 'and at the wipe itself: nothing erased', String(a.wiped));
    }
    const idle = mk(false, false);
    ok(!idle.moneyBusy() && !idle.moneyMoving(), 'nothing running: not busy', '');
    await idle.wipeAndRestart(null);
    ok(idle.wiped === 1 && idle.restarted, 'nothing running: the wipe goes on', String(idle.wiped));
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
    ok(/clCardOn: !cardOut && !sa/.test(send) && /clEcashOn: !cardOut,/.test(send) && /clBankOn: !cardOut,/.test(send)
       && /clContactsOn: true/.test(send) && /sa \? this\.saEcashOpen\(\)/.test(send) && /emailOk && sa\) \{ this\.saAccept/.test(send),
       'the SEND screen in SEND ALL\u2019s mode: everything but FOXY CARD; MAKE ECASH asks keep or gather; TYPE reads a destination', '');
    ok(/sendHowTitle: sa \? 'SEND ALL TO'/.test(send) && /sendHowLine: sa \?/.test(send), 'the SEND screen\u2019s title and line say SEND ALL TO in its mode (sendHowTitle, sendHowLine)', '');
    ok(/mode === 'sendall'\) return this\.saListVals/.test(at('tillListVals(row0) {')), 'tillListVals hands the pick list to saListVals', '');
    ok(/tillPastLabel: \(L && L\.pastLabel\) \|\| 'PAST'/.test(at('renderMints(c) {')), 'the list\u2019s second heading is its own (tillPastLabel: NOT INCLUDED)', '');
    ok(/label: 'SEND ALL'/.test(src), 'the menu row is in', '');
    ok(/this\.state\.saOn && this\.saTokDone/.test(at('renderTokenBase(c) {')), 'the token screen\u2019s X (tokenOutDone, in renderTokenBase) is NEXT TOKEN or DONE in SEND ALL', '');
    ok(/cfFromLabel: \(from && from\.label\) \|\| 'PAYING FROM'/.test(at('renderConfirmShell(c) {')), 'the pill\u2019s line is the spec\u2019s own (cfFromLabel: THE AMOUNT)', '');
    const v = make({ state: { saOn: true, saTokIx: 0, saTaken: [true], saRun: { tokens: ['a'] } } }).renderSendAll({ s: { saOn: true, saTokIx: 0, saTaken: [true], saRun: { tokens: ['a'] } }, sc: 'tokenOut' });
    ok(v.saTokInk === '#000' && v.saTokTakeDim === '0.45', 'the foot\u2019s button ink (saTokInk) and a token taken back dimmed (saTokTakeDim)', JSON.stringify(v));
  }

  console.log('\n8. the review’s fixes on screen');
  {
    const fees = { [A]: { sat: 3, usd: 0, known: true }, [B]: { sat: 0, usd: 0, known: true } };
    const keepFee = (picks) => picks.reduce((o, p) => {
      const f = fees[p.m] || { sat: 0, usd: 0, known: false };
      return { sat: o.sat + f.sat, usd: o.usd + f.usd, known: o.known && f.known };
    }, { sat: 0, usd: 0, known: true });
    const at = (ticks) => {
      const a = make({ wallet: { sendAllKeepFee: keepFee }, state: { saOn: true, saTick: ticks, screen: 'sendHow', stack: ['home', 'switchMint'] } });
      a.saEcashOpen();
      return a;
    };
    const free = at([B + '|sat']).saListVals().rows[0].host;
    ok(/No fees/.test(free), 'every mint ticked charges nothing: "No fees"', free);
    const paid = at([A + '|sat', B + '|sat']).saListVals().rows[0].host;
    ok(!/No fees/.test(paid) && /Fee about ₿ 3/.test(paid), 'a mint that charges for its pieces: its fee, never "No fees" (review L4)', paid);
    const unk = at(['https://c.test|sat']).saListVals().rows[0].host;
    ok(!/No fees/.test(unk) && /less any fee/.test(unk), 'a mint whose fee is not on file: no promise', unk);
    const h1 = at([A + '|sat']); h1.saHowAsk('cid', 'ecashid1x');
    const h2 = at([B + '|sat']); h2.saHowAsk('cid', 'ecashid1x');
    ok(!/no fees/.test(h1.calls.cards[0].spec.reason) && /no fees/.test(h2.calls.cards[0].spec.reason), 'EACH AS IT IS says "no fees" only where none is charged', h1.calls.cards[0].spec.reason);
    const t1 = at([A + '|sat']); t1.saHowAsk('token', '');
    ok(!/no fees/.test(t1.calls.cards[0].spec.reason), 'and MAKE ECASH’s the same', t1.calls.cards[0].spec.reason);

    // an invoice made for the figure PASTE AN INVOICE showed goes on, though the gathering's quotes moved a sat since (M3)
    let n = 0;
    const plans = [{ dest: { kind: 'invoice', to: 'lnbc1a' }, refuse: undefined, asked: 10, askMost: 7890, legs: [], left: [], sum: {}, get: {} },
      { dest: { kind: 'invoice', to: 'lnbc1b' }, asked: 7890, askMost: 7891, legs: [], left: [], sum: {}, get: {} }];
    const e = make({ wallet: { sendAllPlan: () => Promise.resolve(plans[n++]) }, state: { saOn: true, saTick: [A + '|sat', B + '|sat'], screen: 'sendHow', stack: ['home'] } });
    e.saAccept('lnbc1a', 'invoice'); await tick();
    ok(e.state.screen === 'saExact' && e.state.saAsk === 7890, 'a small invoice: PASTE AN INVOICE, ASK FOR EXACTLY ₿ 7890', e.state.screen + ' ' + e.state.saAsk);
    e.saAccept('lnbc1b', 'invoice'); await tick();
    ok(e.state.screen === 'saConfirm', 'the invoice for ₿ 7890 goes on to the confirmation, the new figure a sat more', e.state.screen);

    const why = make();
    ok(['elsewhere', 'reserve', 'usd-here', 'onchain-no'].every((w) => why.saWhy(w) !== 'Not sent.'), 'each new reason has its words', '');
    ok(!/invoice was for less/.test(why.saWhy('reserve')), 'the fee reserve is never said as "the invoice was for less" (L1)', why.saWhy('reserve'));
    why.state.saPlan = { dest: { kind: 'onchain', to: 'bitcoin:bc1q?amount=1' }, refuse: 'onchain-amount', legs: [], left: [], sum: {}, get: {} };
    ok(/set amount/.test(why.saSpec().warn || ''), 'an on-chain address with an amount is refused, said (L5)', why.saSpec().warn);

    // DELETE ALL DATA's first prompt, while a token SEND ALL made may be unclaimed (L6)
    const tags = { h1: { token: 'cashuBx', sendAll: 'sa-1' }, h2: { token: 'cashuBy' } };
    const d1 = make({ wallet: { _sentTokens: () => [{ hash: 'h1', token: 'cashuBx' }, { hash: 'h2', token: 'cashuBy' }], tagsFor: (h) => tags[h] || {} } });
    ok(/SEND ALL/.test(d1.sendAllTokensWords()), 'a SEND ALL token on this phone: said on DELETE ALL DATA', d1.sendAllTokensWords());
    const d2 = make({ wallet: { _sentTokens: () => [{ hash: 'h2', token: 'cashuBy' }], tagsFor: (h) => tags[h] || {} } });
    ok(d2.sendAllTokensWords() === '', 'none: nothing added', d2.sendAllTokensWords());
    ok(/\+ this\.sendAllTokensWords\(\)/.test(member('askDeleteAll(overlay) {')), 'the first prompt says it', '');

    // DELETE ALL DATA's first prompt while an Ecash ID payment has not reached a relay yet
    const u1 = make({ wallet: { cashuIdOutbox: () => [{ id: 'o1', hash: 'h1', state: 'out', sentAt: null }] } });
    ok(typeof u1.cidUnsentWords === 'function' && /Ecash ID/.test(u1.cidUnsentWords()),
      'an unsent Ecash ID payment in outbox: warned on DELETE ALL DATA', typeof u1.cidUnsentWords === 'function' ? u1.cidUnsentWords() : 'missing');
    const u2 = make({ wallet: { cashuIdOutbox: () => [{ id: 'o2', hash: 'h2', state: 'out', sentAt: Date.now() }] } });
    ok(typeof u2.cidUnsentWords === 'function' && u2.cidUnsentWords() === '',
      'a relay-sent Ecash ID payment: no unsent warning', typeof u2.cidUnsentWords === 'function' ? u2.cidUnsentWords() : 'missing');
    ok(/\+ this\.cidUnsentWords\(\)/.test(member('askDeleteAll(overlay) {')), 'askDeleteAll includes cidUnsentWords', '');

    // SEND ALL's last screen says STILL GOING (not SENT) for an Ecash ID leg that no relay took yet
    const cidUnsentApp = make({
      wallet: { cashuIdOutbox: () => [{ id: 'o1', hash: 'cunsent', state: 'out', sentAt: null }] },
      state: { saOn: true, screen: 'saDone', stack: [], saRun: {
        state: 'done', legs: [{ op: 'cid', m: A, u: 'sat', amt: 400, get: 400, st: 'paid', h: 'cunsent', cidUnsent: true }],
        left: [], got: { sat: 400 }, fees: { sat: 0 },
      } },
    });
    const cuSp = cidUnsentApp.saDoneSpec();
    ok(cuSp.stack.slice(-1)[0].label === 'STILL GOING', 'SEND ALL header says STILL GOING for an unsent Ecash ID leg', JSON.stringify(cuSp.stack.slice(-1)));
    ok((cuSp.details || []).some((r) => /STILL GOING/.test(r.label) && !/SENT/.test(r.label)),
      'the unsent Ecash ID leg row says STILL GOING, not SENT', JSON.stringify(cuSp.details));
    ok(/Ecash ID/.test(cuSp.warn || ''), 'SEND ALL report warns the payment has not left this phone yet', cuSp.warn);
  }

  console.log('\n9. the keeper’s two-phone test (2026-12-11)');
  {
    // SENDING: the plan's figure while it goes (it read $0.00: nothing had arrived yet)
    const plan = { dest: { kind: 'invoice', to: 'lnbc1x' }, legs: [{ op: 'move', m: B, u: 'sat', to: A, get: 10620, amt: 10726, fee: 106 }, { op: 'invoice', m: A, u: 'sat', get: 31768, amt: 32089, fee: 0, est: true, last: true }],
      left: [{ m: A, u: 'usd', amt: 200, why: 'usd-here' }], sum: { sat: { out: 32089, fee: 106 } }, get: { sat: 31768 } };
    const a = make({ state: { saOn: true, screen: 'saDone', stack: [], saPlan: plan, saRun: { state: 'running', legs: [{ op: 'move', m: B, u: 'sat', to: A, amt: 10726, st: 'going' }], left: [], got: {} } } });
    const run = a.saDoneSpec();
    const big = run.stack[run.stack.length - 1];
    ok(big.label === 'SENDING' && big.value === '₿ 31768', 'SENDING says what is being sent, never $0.00', JSON.stringify(big));
    const usdOnly = make({ state: { saOn: true, screen: 'saDone', stack: [], saPlan: { legs: [], left: [], get: { usd: 450 } }, saRun: { state: 'running', legs: [], left: [], got: {} } } });
    const ub = usdOnly.saDoneSpec().stack.slice(-1)[0];
    ok(ub.value === '$ 4.50', 'dollars when dollars are sent', JSON.stringify(ub));
    // what stayed is shown at once on the report, with why (it was only under MORE DETAILS, and its reason was wrong)
    a.state.saRun = { state: 'done', legs: [{ op: 'move', m: B, u: 'sat', to: A, amt: 10726, get: 10620, st: 'paid' }, { op: 'invoice', m: A, u: 'sat', amt: 31768, get: 31768, st: 'paid' }],
      left: [{ m: A, u: 'sat', amt: 321, why: 'reserve' }, { m: A, u: 'usd', amt: 200, why: 'usd-here' }, { m: B, u: 'sat', amt: 100, why: 'move-change' }], got: { sat: 31768 }, fees: { sat: 8 } };
    const done = a.saDoneSpec();
    const stayed = done.stack.filter((r) => /^STAYED · /.test(r.label));
    ok(stayed.length === 3, 'every balance that stayed is on the report at once, not only under MORE DETAILS', JSON.stringify(done.stack.map((r) => r.label)));
    ok(stayed.some((r) => /₿ 100/.test(r.value) && /Change from moving it/.test(r.value)), 'the change of a move, said as that', JSON.stringify(stayed));
    ok(stayed.some((r) => /₿ 321/.test(r.value) && /network fees that were not needed/.test(r.value)), 'what was kept back for fees, said as that', JSON.stringify(stayed));
    ok(stayed.some((r) => /\$ 2\.00/.test(r.value) && /Swap them to bitcoin first/.test(r.value)), 'the dollars at the mint it gathered at, said', JSON.stringify(stayed));
    ok(done.stack.slice(-1)[0].label === 'SENT' && done.stack.slice(-1)[0].value === '₿ 31768', 'SENT: what went', JSON.stringify(done.stack.slice(-1)));
    ok(a.saWhy('move-change') !== 'Not sent.', 'the new reason has its words', a.saWhy('move-change'));

    // a crossing's landing and the run's own payments raise nothing; someone else's payment in still does
    const owned = { 'q-land': true, 'q-melt': true, 'token-cid1': true };
    const b = make({ wallet: { sendAllOwns: (h) => !!owned[h], sendAllRunning: () => true }, state: { saOn: true, screen: 'saDone', stack: [] } });
    ok(b.saOwnsEv({ dir: 'in', hash: 'q-land' }) && b.saOwnsEv({ dir: 'out', hash: 'q-melt' }) && b.saOwnsEv({ dir: 'out', hash: 'token-cid1' }), 'the landing, the melt and the Ecash ID payment are the run’s own', '');
    ok(!b.saOwnsEv({ dir: 'in', hash: 'someone-else' }), 'a payment in from someone else is not', '');
    // a SEND ALL token claimed later says SENT, though the wallet were to match its hash (review M1)
    const greedy = make({ wallet: { sendAllOwns: () => true, sendAllRunning: () => false }, state: { saOn: true, screen: 'tokenOut', stack: ['saDone'] } });
    ok(!greedy.saOwnsEv({ dir: 'out', hash: 'tokenclaim-t1', tokenHash: 't1' }) && !greedy.saOwnsEv({ dir: 'out', hash: 'request-t1' }), 'a token claimed, or a request paid, is never the run’s own', '');
    ok(b.saOwnsEv({ dir: 'out', hash: 'unknown-out' }), 'while it goes, any payment out is the run’s (its hold keeps others waiting)', '');
    const c = make({ wallet: { sendAllOwns: () => false, sendAllRunning: () => false }, state: { saOn: false, screen: 'home', stack: [] } });
    ok(!c.saOwnsEv({ dir: 'out', hash: 'x' }), 'after SEND ALL, a payment out is said as always', '');
    const rc = member('announcePayment(ev) {');
    ok(/this\.saOwnsEv && this\.saOwnsEv\(ev\)/.test(rc) && rc.indexOf('saOwnsEv') < rc.indexOf('paidJoinable'), 'announcePayment asks saOwnsEv before it raises or joins anything', '');
    // OK marks the run's rows said, before its record goes
    // (every row it made, whether history has read it yet or not: review L2)
    let forgot = false;
    const d = make({ wallet: { sendAllOwns: (h) => !forgot && !!owned[h], sendAllOwnIds: () => (forgot ? [] : Object.keys(owned)), sendAllForget: () => { forgot = true; return true; } },
      state: { saOn: true, screen: 'saDone', stack: [], history: [{ hash: 'other' }] } });
    d._paidQueue = [{ hash: 'q-land' }, { hash: 'other-in' }];
    d.saClose();
    ok(d._seenTx && d._seenTx['q-melt'] && d._seenTx['q-land'] && d._seenTx['token-cid1'] && !d._seenTx.other, 'OK: every row the run made marked said, read yet or not, and no other', JSON.stringify(d._seenTx));
    ok(d._paidQueue.length === 1 && d._paidQueue[0].hash === 'other-in', 'and taken out of the queue of confirmations', JSON.stringify(d._paidQueue));

    // an Ecash ID each as it is, at a mint that charges nothing: FEES NONE, not a figure
    const e = make({ state: { saPlan: { dest: { kind: 'cid', to: 'ecashid1x' }, legs: [{ op: 'cid', m: A, u: 'sat', get: 419, amt: 419, fee: 0 }, { op: 'cid', m: A, u: 'usd', get: 200, amt: 200, fee: 0 }], left: [], sum: { sat: { out: 419, fee: 0 }, usd: { out: 200, fee: 0 } }, get: { sat: 419, usd: 200 } } } });
    const fe = e.saSpec().stack.filter((r) => /FEES/.test(r.label));
    ok(fe.length === 1 && fe[0].label === 'FEES' && fe[0].value === 'NONE', 'an Ecash ID at a mint with no fee: FEES NONE', JSON.stringify(fe));
    const f = make({ state: { saPlan: { dest: { kind: 'cid', to: 'ecashid1x' }, legs: [{ op: 'cid', m: A, u: 'sat', get: 417, amt: 419, fee: 2 }], left: [], sum: { sat: { out: 419, fee: 2 } }, get: { sat: 417 } } } });
    const ff = f.saSpec().stack.filter((r) => /FEES/.test(r.label));
    ok(ff.length === 1 && ff[0].value === '₿ 2', 'one that charges for its pieces: its fee', JSON.stringify(ff));
    const ln = a.saSpec().stack.filter((r) => /FEES/.test(r.label));
    ok(ln.length === 1 && ln[0].label === 'NETWORK FEES', 'Lightning: NETWORK FEES as before', JSON.stringify(ln));
  }

  console.log('\n11. outside audit #2 (2026-12-12): M7, medium #6, NEW-H7, the lows');
  {
    // M7: BACK and the edge swipe leave SEND ALL's report alone while it runs
    const realBack = new Function('return {' + member('back() {') + '}')().back;
    const a = make({ wallet: { sendAllRunning: () => true }, state: { saOn: true, screen: 'saDone', stack: ['home'], saBusy: true } });
    realBack.call(a);
    ok(a.state.screen === 'saDone', 'BACK on the report while SEND ALL runs: the report stays', a.state.screen);
    a.state.saBusy = false; a.calls.toasts.length = 0;
    window.FoxyWallet.sendAllRunning = () => false;
    realBack.call(a);
    ok(a.state.screen === 'home', 'once it has ended, BACK leaves it', a.state.screen);
    const swipe = member('watchEdgeSwipe() {');
    ok(/saHoldsScreen\(\)\) return;\s*if \(this\.state\.screen === 'home'\) return;/.test(swipe) && swipe.indexOf('saHoldsScreen') < swipe.indexOf('this.back()'),
       'the edge swipe asks the same before it goes back', '');
    // M7: a run that made tokens and ended with the person elsewhere: TOKENS MADE, and SHOW TOKEN 1 OF n opens them
    const tokRun = { state: 'done', legs: [{ op: 'token', m: A, u: 'sat', st: 'paid', h: 't1', get: 900 }], left: [], sent: { sat: 900 }, fees: {}, got: { sat: 900 }, tokens: ['t1'] };
    const b = make({ wallet: { sendAllRun: () => Promise.resolve(tokRun), sendAllState: () => tokRun, tagsFor: (h) => (h === 't1' ? { token: 'cashuBxyz' } : {}) } });
    b.saRun({ dest: { kind: 'token' }, legs: [] });
    b.state.screen = 'history';   // the person went elsewhere while it ran
    await tick(); await tick();
    const card = b.calls.cards.filter((c) => c.kind === 'saTokens')[0];
    ok(card && card.spec.title === 'TOKENS MADE' && card.spec.retry === 'SHOW TOKEN 1 OF 1', 'ended off its report: a card says the tokens are made', JSON.stringify(b.calls.cards.map((c) => c.kind)));
    if (card) card.spec.go();
    ok(b.state.screen === 'tokenOut' && b.state.tokenOut === 'cashuBxyz' && b.state.stack.indexOf('saDone') >= 0, 'and its button shows the first token, the report behind it', b.state.screen + ' ' + JSON.stringify(b.state.stack));
    const c2 = make({ wallet: { sendAllRun: () => Promise.resolve(tokRun), sendAllState: () => tokRun, tagsFor: () => ({ token: 'cashuBxyz' }) } });
    c2.saRun({ dest: { kind: 'token' }, legs: [] });
    await tick(); await tick();
    ok(c2.state.screen === 'tokenOut' && !c2.calls.cards.some((c) => c.kind === 'saTokens'), 'on its report, the token is shown at once as before, no card', c2.state.screen);
    // (outside audit #3, iOS LOW) the phone locked as the run ended: the token waits behind the lock, and shows once it is down
    const c3 = make({ wallet: { sendAllRun: () => Promise.resolve(tokRun), sendAllState: () => tokRun, tagsFor: () => ({ token: 'cashuBxyz' }) } });
    let unlock = null;
    c3._pinLocked = true;
    c3._unlockWait = new Promise((r) => { unlock = r; });
    c3.pinUnlocked = function () { return this._pinLocked && this._unlockWait ? this._unlockWait : Promise.resolve(); };
    c3.saRun({ dest: { kind: 'token' }, legs: [] });
    await tick(); await tick();
    ok(c3.state.screen === 'saDone' && !c3.calls.cards.some((c) => c.kind === 'saTokens'), 'locked as it ended: no token shown over the lock', c3.state.screen);
    c3._pinLocked = false; unlock();
    await tick(); await tick();
    ok(c3.state.screen === 'tokenOut', 'and once the lock is down, the token shows', c3.state.screen);
    // low: with the report up after the run, another payment out is said; while it runs, every payment out is the run's
    const d = make({ wallet: { sendAllOwns: () => false, sendAllRunning: () => false }, state: { saOn: true, screen: 'saDone', stack: [] } });
    ok(!d.saOwnsEv({ dir: 'out', hash: 'pay-xyz' }), 'the report up, the run over: someone else’s payment out is not the run’s', '');
    const e = make({ wallet: { sendAllOwns: (h) => h === 'mine', sendAllRunning: () => false }, state: { saOn: true, screen: 'saDone', stack: [] } });
    ok(e.saOwnsEv({ dir: 'out', hash: 'mine' }), 'the run’s own row still is', '');
    // medium #6: SEND ALL and a request's swap are not a background sweep; busyWhy names a request's swap
    const lifted = new Function('return {' + ['moneyBusy() {', 'busyWhy() {', 'sweepHoldsLock() {', 'deleteAllRefused() {'].map(member).join(',\n') + '}')();
    const f = Object.assign(make({ wallet: { proofLockDepth: () => 1, proofLockHolder: () => ({ what: 'claimQuote', ms: 1200 }), sendAllRunning: () => true } , state: { saBusy: true } }), lifted);
    ok(f.sweepHoldsLock() === false, 'SEND ALL running with a claim holding the lock: not a sweep to wait out', '');
    const g = Object.assign(make({ wallet: { proofLockDepth: () => 1, proofLockHolder: () => ({ what: '_sweepMeltsOnce', ms: 500 }), sendAllRunning: () => false }, state: { reqSwapping: true } }), lifted);
    ok(g.sweepHoldsLock() === false, 'a request being swapped, a sweep holding the lock: not a sweep to wait out', '');
    const h = Object.assign(make({ wallet: { proofLockDepth: () => 0, proofLockHolder: () => null, sendAllRunning: () => false }, state: { reqSwapping: true } }), lifted);
    ok(h.moneyBusy() && /swapped/.test(h.busyWhy()), 'only a request’s swap: busy, and busyWhy names it', h.busyWhy());
    const i = Object.assign(make({ wallet: { proofLockDepth: () => 1, proofLockHolder: () => ({ what: '_sweepMeltsOnce', ms: 500 }), sendAllRunning: () => false } }), lifted);
    ok(i.sweepHoldsLock() === true, 'a sweep alone is still waited out', '');
    // NEW-H7: DELETE ALL DATA is refused while a trip home is owed
    const j = Object.assign(make({ wallet: { proofLockDepth: () => 0, sendAllRunning: () => false, homeOwedTo: () => 'https://m.test' } }), lifted, { moneyMoving: () => false });
    ok(j.deleteAllRefused() === true && /moving money/.test(j.calls.toasts[0] || ''), 'DELETE ALL DATA with a trip home owed: refused, with words', JSON.stringify(j.calls.toasts));
    const k = Object.assign(make({ wallet: { proofLockDepth: () => 0, sendAllRunning: () => false, homeOwedTo: () => '' } }), lifted, { moneyMoving: () => false });
    ok(k.deleteAllRefused() === false, 'none owed: it goes on', '');
    // NEW-H6 part 1: the trip home waits for SEND ALL
    const hw = new Function('return {' + member('homeWaitsFor() {') + '}')().homeWaitsFor;
    const l = make({ wallet: { sendAllRunning: () => true, canonicalMint: (u) => u }, state: { saBusy: false } });
    ok(/SEND ALL/.test(hw.call(l) || ''), 'the trip home waits while SEND ALL runs', String(hw.call(l)));
    const m = make({ wallet: { sendAllRunning: () => false, canonicalMint: (u) => u } });
    ok(!hw.call(m), 'and not once it has ended', String(hw.call(m)));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exitCode = 1;
}
run().catch((e) => { console.error(e); process.exitCode = 1; });

'use strict';
/* i18n-names.js — the translator's matcher keeps sentences whole and names as they are (English to Spanish, real pack).
 *
 *   1. a blank of a joined line does not run across a sentence end its template has not got: "Up to {0} leaves {1}."
 *      does not take the next sentence as {1} (trConfirm, a mint being removed); a blank that stands where its template
 *      has a sentence end may still hold sentences ("They said: {0}. Its entry ...")
 *   2. a name, a mint or a host in a blank is put in as it is, also when it reads as one of Foxy's words (Swap, Cancel,
 *      Filter, Send): the toast after naming an Ecash ID, "Up to $ 1.34 leaves Swap.", NOW AT, Tip to, Tips to; and the
 *      word the code falls back on where there is no name ('the other mint') is still translated
 *   3. the work is bounded: a long text of many sentences takes a few milliseconds at most
 *   4. RECEIVED/SENT: the line under a payment out names the recipient as typed; Foxy's own words there are translated
 *
 *   FOXY_I18N_SRC=<file> FOXY_APP_SRC=<file> node tests/i18n-names.js    (to run it against an older engine or app) */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const I18N = fs.readFileSync(process.env.FOXY_I18N_SRC || path.join(ROOT, 'Web/foxy-i18n.js'), 'utf8');
const APP = fs.readFileSync(process.env.FOXY_APP_SRC || path.join(ROOT, 'build/foxy-app.js'), 'utf8');

let passed = 0, failed = 0;
const ok = (cond, what, detail) => {
  if (cond) { passed++; console.log('ok    ' + what); } else { failed++; process.exitCode = 1; console.log('FAIL  ' + what + (detail ? ' — ' + detail : '')); }
};

function engine(code) {
  const store = { 'foxy.lang': code };
  const win = {
    navigator: { language: code, languages: [code] },
    document: { documentElement: { setAttribute() {}, removeAttribute() {}, getAttribute() { return null; } }, getElementById() { return null; }, createElement() { return {}; }, head: { appendChild() {} }, readyState: 'complete' },
    FoxyStore: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(I18N, win);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'Web/foxy-i18n-' + code + '.js'), 'utf8'), win);
  return win.FoxyI18n;
}
const I = engine('es');
const tx = (s) => I.tx(s);

/* ---------- 1. a blank does not run across a sentence end ---------- */
{
  const one = 'Up to $ 1.34 leaves Strange.';
  const two = 'All of it moves, then Strange leaves your list.';
  const three = 'Change the fee hands back stays at Strange until you add it again.';
  const whole = tx(one + ' ' + two + ' ' + three);
  const each = [one, two, three].map(tx);
  ok(each.every((t, i) => t !== [one, two, three][i]), '1: each of the three sentences is in the Spanish pack', JSON.stringify(each));
  ok(whole === each.join(' '), '1: the removal wording of trConfirm comes out whole, a sentence at a time', whole);
  ok(!/All of it moves|leaves your list/.test(whole), '1: no English sentence is left inside the blank {1}', whole);
  // a blank where its template has a sentence end may hold sentences (a mint's own words after "They said:")
  const said = tx('They said no, and your ecash has been redeemed all the same: Token spent. Try later. Its entry in your history says paid.');
  ok(/^Dijeron que no/.test(said) && said.includes('Token spent. Try later.'), '1: "...the same: {0}. Its entry..." still takes a mint’s two sentences as {0}', said);
}

/* ---------- 2. names stay names ---------- */
{
  // names that are words of the catalog (Swap and Filter, and CANCEL and SEND in capitals, are in the Spanish pack)
  const WORDS = ['Swap', 'Cancel', 'Filter', 'Send', 'CANCEL', 'SEND'];
  ok(['Swap', 'Filter', 'CANCEL', 'SEND'].every((w) => tx(w) !== w), '2: Swap, Filter, CANCEL and SEND are words of the Spanish pack (so the tests below mean something)', WORDS.map(tx).join(', '));
  for (const name of WORDS) {
    const named = tx('Named ' + name);
    ok(named !== 'Named ' + name && named.endsWith(' ' + name), '2: the toast after naming an Ecash ID "' + name + '" keeps the name (26o-cashu-id.js)', named);
    const leaves = tx('Up to $ 1.34 leaves ' + name + '.');
    ok(/^Hasta \$ 1\.34 /.test(leaves) && leaves.endsWith(' ' + name + '.'), '2: a mint named "' + name + '" in "Up to {0} leaves {1}." (26a-transfer.js)', leaves);
    const now = tx('NOW AT ' + name);
    ok(now !== 'NOW AT ' + name && now.endsWith(' ' + name), '2: NOW AT a mint named "' + name + '"', now);
    const tip = tx('Tip to ' + name), tips = tx('Tips to ' + name);
    ok(tip !== 'Tip to ' + name && tip.endsWith(' ' + name), '2: Tip to "' + name + '" (26m-till.js)', tip);
    ok(tips !== 'Tips to ' + name && tips.endsWith(' ' + name), '2: Tips to "' + name + '" (26p-till-tips.js)', tips);
  }
  // the fallback word is translated where the code writes it ('the other mint', translated where the code writes it), and goes through as it is
  const other = tx('the other mint');
  ok(other !== 'the other mint', '2: "the other mint" is in the Spanish pack', other);
  const leavesOther = tx('Up to $ 1.34 leaves ' + other + '.');
  ok(leavesOther.endsWith(' ' + other + '.') && /^Hasta /.test(leavesOther), '2: with no name, the translated fallback stands in the sentence', leavesOther);
  ok(/window\.FoxyI18n\.tx\(t\) : t\)\)\('the other mint'\)\) \+ '\.'/.test(APP), '2: 26a-transfer.js translates its fallback where it is written');
}

/* ---------- 3. bounded work ---------- */
{
  const time = (s) => { const t0 = process.hrtime.bigint(); const out = tx(s); return [Number(process.hrtime.bigint() - t0) / 1e6, out]; };
  tx('Warm up.');
  const crafted = 'Paid. '.repeat(140).trim();
  const [ms1, out1] = time(crafted + ' 1');
  ok(ms1 < 25 && out1 === crafted + ' 1', '3: 840 crafted characters ("Paid. " x 140) are left as they are, quickly', ms1.toFixed(2) + ' ms');
  const para = Array.from({ length: 22 }, (_, i) => 'Sentence ' + (i + 1) + ' of a long note says nothing Foxy knows.').join(' ').slice(0, 899);
  const [ms2] = time(para);
  ok(ms2 < 25, '3: a 900-character paragraph of unknown sentences', ms2.toFixed(2) + ' ms');
  const eleven = Array.from({ length: 11 }, (_, i) => 'Line ' + (i + 1) + ' here says nothing Foxy knows.').join(' ');
  const [ms3] = time(eleven);
  ok(ms3 < 25, '3: eleven unknown sentences, just under the limit', ms3.toFixed(2) + ' ms');
  // a known sentence inside a short paragraph is still found
  const mixed = tx('Nothing was taken. The river is high.');
  ok(mixed !== 'Nothing was taken. The river is high.' && mixed.endsWith('The river is high.'), '3: a known sentence in a short paragraph is still translated', mixed);
}

/* ---------- 4. a payment out names its recipient as typed ---------- */
{
  function method(sig) {
    const at = APP.indexOf('\n  ' + sig);
    if (at < 0) throw new Error('missing ' + sig);
    let i = APP.indexOf('{', at + sig.length - 1), depth = 0;
    for (; i < APP.length; i++) {
      if (APP[i] === '{') depth++;
      else if (APP[i] === '}') { depth--; if (depth === 0) break; }
    }
    return APP.slice(at + 3, i + 1);
  }
  const group = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  // what goes through the translator comes back marked, so a name put in as it is can be told from a word that went through
  global.window = { FoxyI18n: { tx: (t) => '\u00ab' + t + '\u00bb' } };
  const paid = (s, to) => {
    const a = new Function('CTA_INK', 'return {' + ['renderPaid(c) {', 'renderPaidBase(c) {', 'renderPaidRest(c, v) {'].map(method).join(',\n') + '}')(() => '#fff');
    Object.assign(a, {
      money: (sats) => ({ main: '$' + (sats / 1000).toFixed(2), sub: '\u20bf ' + group(sats) }),
      unitFigure: (n, u) => (u === 'usd' ? '$ ' + (n / 100).toFixed(2) : '\u20bf ' + group(n)),
      fitStack: () => '', satsStack: () => '', boltField: () => '', paidTargetLabel: () => to,
      twoUnitsOn: () => false, priceAgeWords: () => '', group, _lastFee: 0,
    });
    a.state = Object.assign({ recv: { live: 'in' }, recvResolved: true, paidUnit: 'sat', paidAmount: 2100, payOut: true, paidPlace: null, paidSays: '' }, s);
    const v = a.renderPaid({ s: a.state, sc: 'paid', sats: 2100 });
    return v.paidRestLines.map((l) => l.text).join(' / ');
  };
  for (const who of ['Swap', 'Cancel', 'Filter', 'Send', 'DOLLARS', 'FOXY CARD', 'bob@example.com']) {
    const line = paid({ paidTo: who }, who);
    ok(line.endsWith(' / \u00abSENT TO\u00bb ' + who), '4: a payment out to a recipient typed as "' + who + '": SENT TO is translated, the recipient is as typed', line);
  }
  const card = paid({ paidSays: 'ON THE CARD', paidTo: 'FOXY CARD' }, 'FOXY CARD');
  ok(card.endsWith(' / \u00abSENT TO\u00bb \u00abFOXY CARD\u00bb'), '4: money put on a Foxy Card: FOXY CARD is Foxy\u2019s word, translated', card);
  const added = paid({ payOut: false }, '');
  ok(added.endsWith(' / \u00abADDED TO\u00bb \u00abCash Balance\u00bb'), '4: a receive: ADDED TO and the balance\u2019s name are translated', added);
  const place = paid({ payOut: false, paidPlace: { label: 'NOW AT', to: 'Swap' } }, '');
  ok(place.endsWith(' / \u00abNOW AT\u00bb Swap'), '4: NOW AT a mint named Swap: the mint as it is', place);
  delete global.window;
}

/* ---------- 5. the delta review of 2026-11-26 ---------- */
{
  function method(sig) {
    const at = APP.indexOf('\n  ' + sig);
    if (at < 0) throw new Error('missing ' + sig);
    let i = APP.indexOf('{', at + sig.length - 1), depth = 0;
    for (; i < APP.length; i++) {
      if (APP[i] === '{') depth++;
      else if (APP[i] === '}') { depth--; if (depth === 0) break; }
    }
    return APP.slice(at + 3, i + 1);
  }
  const lift = (sigs, extra) => Object.assign(new Function('return {' + sigs.map(method).join(',\n') + '}')(), extra || {});
  global.window = { FoxyI18n: I };
  // 5a. a card with no name of its own is CARD ··9F0E, Foxy's word: translated in "{0} is waiting to go onto {1}"
  const a = lift(['fcName(key) {', 'fcOwedWords(fc) {'], {
    fcNameKept: (k) => (k === 'named' ? 'Swap' : ''), fcSats: (n) => '₿' + n,
    fcOwed: () => [{ key: 'abcd9f0e', amount: 255, unit: 'sat' }, { key: 'named', amount: 7, unit: 'sat' }],
  });
  const rows = a.fcOwedWords({ key: 'other' }).map((r) => tx(r.text));
  ok(/TARJETA ··9F0E$/.test(rows[0]), '5a: a card with no name: "… a TARJETA ··9F0E" (26f-flashcard.js fcOwedWords)', rows[0]);
  ok(/ Swap$/.test(rows[1]), '5a: a card named Swap keeps its name', rows[1]);
  // 5b. "Named on this card before: {0}": an order with no name says "pedido 1042"
  const b = lift(['shopLeftCard(v) {'], { blockedCard: function (k, o) { this.said = o.reason; } });
  global.window.FoxyWallet = { shopLeftTold() {} };
  b.shopLeftCard({ shops: [], owed: [], left: [], before: [{ order: 1042 }, { name: 'Swap', order: 7 }] });
  const named = tx(String(b.said).split('\n').pop());
  ok(/pedido 1042, Swap\./.test(named), '5b: "Named on this card before": the order without a name in Spanish, the name as it is (26t-shop-left.js)', named);
  // 5c. a mint's name with an abbreviation in a blank in the middle of a template
  for (const name of ['St. John', 'Dr. Ama', 'U.S. Mint', 'A. B. Coffee']) {
    const t = tx('This card is at ' + name + '. Other mints cost a Lightning fee.');
    ok(/^Esta tarjeta /.test(t) && t.includes(' ' + name + '.') && !/Other mints/.test(t), '5c: a mint named "' + name + '" in "This card is at {0}. …"', t);
  }
  delete global.window;
  // 5d. the books line of three mints: each mint's paragraph is translated before they are joined
  ok(/window\.FoxyI18n\.tx\(t\) : t\)\)\(label\(x\.b\) \+ x\.w\.body\)\)\.join\(' '\)/.test(APP), '5d: history’s books line translates each mint’s paragraph before joining (26-render-history-and-contacts.js)');
  // 5e. a text over 2,000 characters is not remembered; the index has no inherited names
  ok(/TX_MEMO_LONGEST = 2000/.test(I18N) && /if \(str\.length > TX_MEMO_LONGEST\) return txCore/.test(I18N), '5e: tx does not remember a text over 2,000 characters');
  ok(tx('constructor of the card') === 'constructor of the card' && tx('toString it') === 'toString it', '5e: a text opening with "constructor" or "toString" goes through the first-word index unharmed');
  // 5f. outside audit B4-H03: "A. a " repeated made the sentence pattern try every split of the text (1.6 s at 125
  // characters, 27 s at 145, four times more per ten characters). A mint's error text of that shape must be answered at
  // once, in each place a value sits: alone before a label, in a blank that ends a sentence, in a blank mid-template.
  for (const [where, f] of [['before a label', (r) => r + 'FEE x'], ['in "From {0}."', (r) => 'From ' + r + 'x.'],
    ['in "This card is at {0}. …"', (r) => 'This card is at ' + r + 'x. Other mints cost a Lightning fee. Z'], ['alone', (r) => r]]) {
    // processor time, not the clock: a busy machine can stall a 1 ms answer for half a second, and the old pattern
    // burnt seconds of processor on these
    const s = f('A. a '.repeat(22));
    const c0 = process.cpuUsage(); const out = tx(s); const c = process.cpuUsage(c0); const ms = Math.round((c.user + c.system) / 1000);
    ok(typeof out === 'string' && ms < 300, '5f: "A. a " 22 times ' + where + ' (' + s.length + ' characters) is answered at once', ms + ' ms of processor');
  }
  ok(/\\\\s\+\(\?=\[A-Z\\\\u00C0-\\\\u00DE\]\)\|/.test(I18N), '5f: the abbreviation branch of IN_SENTENCE counts only before a capital');
}

console.log(passed + ' passed, ' + failed + ' failed');

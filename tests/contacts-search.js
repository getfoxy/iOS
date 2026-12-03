'use strict';
/* contacts-search.js — CONTACTS' search: each row pays the contact it shows (build/app/26-render-history-and-contacts.js
 * `renderContacts`, build/markup.html).
 *
 *     node tests/contacts-search.js
 *
 *   1  search "al" with Alex and Alice saved (both Ecash IDs): tapping Alice's row opens the payment to Alice, Alex's to Alex
 *   2  a saved address among the rows: its row pays that address
 *   3  the stranger row "bob@pay.com" with "bob@pay.com.br" saved pays "bob@pay.com", never the saved one
 *   4  the markup binds each row to its own tap and the stranger row to its own handler (no shared handler)
 *
 * Red team 2026-11-22, DEP-T3: every row and the stranger row were bound to one handler that paid the first match. */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};

const src = (f) => fs.readFileSync(path.join(ROOT, 'build/app', f), 'utf8');
// CTA_INK as build/app/01-ui-basics.js defines it (the search box's PASTE uses it)
const CTA_INK = new Function('return ' + /const CTA_INK = ([^;\n]+);/.exec(src('01-ui-basics.js'))[1])();
const A = new Function('window', 'CTA_INK', 'return class A {' + src('16-history-lists.js').split('  // on launch, offer')[0]
  + src('26-render-history-and-contacts.js') + '}')({}, CTA_INK);

function app(contacts, query) {
  const a = new A();
  a.state = { ctQuery: query, ctSearch: true, stack: [], screen: 'contacts', contacts };
  a.setState = function (x) { const p = this.state; this.state = Object.assign({}, p, typeof x === 'function' ? x(p) : x); };
  a.legacyName = (n) => n;
  a.paidCid = null;
  a.cidPayStart = (c) => { a.paidCid = c.name; };
  return a;
}
const view = (a) => a.renderContacts({ s: a.state, sc: 'contacts' });

// 1
{
  const a = app([{ name: 'Alex', handle: 'x1', cid: { id: '1' } }, { name: 'Alice', handle: 'y1', cid: { id: '2' } }], 'al');
  const v = view(a);
  ok(v.ctResults.map((r) => r.name).join(',') === 'Alex,Alice', '1 search "al" shows Alex and Alice', v.ctResults.map((r) => r.name).join(','));
  ok(v.ctResults.every((r) => typeof r.tap === 'function'), '1 every row has its own tap');
  if (v.ctResults[1] && v.ctResults[1].tap) v.ctResults[1].tap();
  ok(a.paidCid === 'Alice', '1 tapping Alice opens the payment to Alice', 'paid ' + a.paidCid);
  a.paidCid = null;
  if (v.ctResults[0] && v.ctResults[0].tap) v.ctResults[0].tap();
  ok(a.paidCid === 'Alex', '1 tapping Alex opens the payment to Alex', 'paid ' + a.paidCid);
}
// 2
{
  const a = app([{ name: 'Alex', handle: 'x1', cid: { id: '1' } }, { name: 'Alan', handle: 'alan@pay.com' }], 'al');
  const v = view(a);
  const row = v.ctResults.filter((r) => r.name === 'Alan')[0];
  if (row && row.tap) row.tap();
  ok(a.paidCid === null && a.state.screen === 'amount' && a.state.flow === 'send' && a.state.recipient === 'alan@pay.com',
    '2 a saved address row pays that address', JSON.stringify({ cid: a.paidCid, screen: a.state.screen, to: a.state.recipient }));
}
// 3
{
  const a = app([{ name: 'Bob BR', handle: 'bob@pay.com.br' }], 'bob@pay.com');
  const v = view(a);
  ok(v.ctStrangerShown === true && v.ctStrangerHandle === 'bob@pay.com', '3 the stranger row shows bob@pay.com');
  ok(typeof v.payStranger === 'function', '3 the stranger row has its own handler');
  if (v.payStranger) v.payStranger();
  ok(a.state.screen === 'amount' && a.state.recipient === 'bob@pay.com', '3 tapping the stranger row pays bob@pay.com',
    'recipient ' + a.state.recipient);
}
// 4
{
  const html = fs.readFileSync(path.join(ROOT, 'build/markup.html'), 'utf8');
  ok(!/payContact/.test(html), '4 no shared payContact handler in the markup');
  ok(/<sc-for list="\{\{ ctResults \}\}" as="c"[^>]*>\s*<div sc-camel-on-click="\{\{ c\.tap \}\}"/.test(html), '4 each search row binds c.tap');
  ok(/FOUND ON FOXY<\/div>\s*<div sc-camel-on-click="\{\{ payStranger \}\}"/.test(html), '4 the stranger row binds payStranger');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

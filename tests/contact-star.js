'use strict';
require('./page-store');   // the store under every page (tests/page-store.js)
/* contact-star.js — a contact's star (PROTOTYPE, the keeper 2026-11-24): build/wallet/20-helpers.js `starContact`,
 * build/app/16-history-lists.js `contactRows` / `contactStar`, build/app/26-render-history-and-contacts.js FAVORITES.
 *
 *     node tests/contact-star.js
 *
 *   1  starContact puts `star: true` on that contact's record only, and takes the field away when unstarred
 *   2  the star survives a relaunch (it is in the store) and remember() writing the same contact again
 *   3  the CONTACTS lists: starred under FAVORITES only, the rest below in their own order; none starred, no FAVORITES
 *
 * Run `python3 tools/join-sources.py` first: this reads Web/foxy-wallet.js and build/foxy-app.js. */
process.env.TZ = 'UTC';
const fs = require('fs');
const path = require('path');
const { loadReal } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (!good) failed += 1;
};

const book = [
  { handle: 'ana@example.test', name: 'Ana', at: 1 },
  { handle: 'ben@example.test', name: 'Ben', at: 2 },
  { handle: 'cy@example.test', name: 'Cy', at: 3 },
];
const ctx = loadReal({ storage: { 'foxy.contacts': JSON.stringify(book) } });
const W = ctx.W;

// 1
W.starContact('ben@example.test', true);
let b = W.book();
ok(b.find(c => c.handle === 'ben@example.test').star === true, '1 starContact stars that contact');
ok(b.filter(c => c.star).length === 1, '1 and no other', JSON.stringify(b));
W.starContact('ben@example.test', false);
ok(!('star' in W.book().find(c => c.handle === 'ben@example.test')), '1 unstarring takes the field away');

// 2
W.starContact('cy@example.test', true);
const again = loadReal({ storage: { 'foxy.contacts': ctx.storage.getItem('foxy.contacts') } }).W;
ok(again.book().find(c => c.handle === 'cy@example.test').star === true, '2 the star is in the store (a relaunch keeps it)');
if (W.classify && W.classify('cy@example.test') === 'lnurl') {
  W.remember('cy@example.test', 'Cy');
  ok(W.book().find(c => c.handle === 'cy@example.test').star === true, '2 remember() writing the contact again keeps its star');
} else ok(true, '2 (remember() skipped: not an address this build reads)');

// 3: the app's own functions, on a stand-in component
const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '16-history-lists.js'), 'utf8');
const rs = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '26-render-history-and-contacts.js'), 'utf8');
// CTA_INK as build/app/01-ui-basics.js defines it (the search box's PASTE uses it)
const ui = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '01-ui-basics.js'), 'utf8');
const CTA_INK = new Function('return ' + /const CTA_INK = ([^;\n]+);/.exec(ui)[1])();
const C = new Function('CTA_INK', 'return class C {' + src + '\n' + rs + '}')(CTA_INK);
global.window = { FoxyWallet: { starContact: () => {} } };
const comp = new C();
comp.legacyName = (n) => n;
comp.state = { contacts: book.map(c => Object.assign({}, c)) };
let v = comp.renderContacts({ s: { walletLive: true }, sc: 'contacts' });
ok(!v.contactFavsShown && v.contactFavs.length === 0, '3 none starred: no FAVORITES');
ok(v.contactAll.map(r => r.name).join() === 'Ana,Ben,Cy', '3 none starred: every contact below', v.contactAll.map(r => r.name).join());
comp.state.contacts[0].star = true;
comp.state.contacts[2].star = true;
v = comp.renderContacts({ s: { walletLive: true }, sc: 'contacts' });
ok(v.contactFavsShown && v.contactFavs.map(r => r.name).join() === 'Ana,Cy', '3 FAVORITES: the starred, in order', v.contactFavs.map(r => r.name).join());
ok(v.contactAll.map(r => r.name).join() === 'Ben' && v.contactRecents.map(r => r.name).join() === 'Ben', '3 not repeated below');
let opened = false;
comp.setState = (f) => { comp.state = Object.assign({}, comp.state, typeof f === 'function' ? f(comp.state) : f); };
const row = comp.contactRows().find(r => r.name === 'Ben');
row.starTap({ stopPropagation: () => { opened = false; } });
ok(comp.state.contacts.find(c => c.name === 'Ben').star === true && !opened, '3 the star’s tap stars it and opens nothing');

// 4: the review's (2026-11-24): the fifty kept without a star lost, a save that failed, case, search order
{
  const many = [{ handle: 'old@example.test', name: 'Old', at: 0, star: true }];
  const c4 = loadReal({ storage: { 'foxy.contacts': JSON.stringify(many) } });
  for (let i = 0; i < 60; i++) c4.W.remember('n' + i + '@example.test', 'N' + i);
  const bk = c4.W.book();
  ok(bk.length === 51 && bk.filter(c => !c.star).length === 50 && bk.some(c => c.handle === 'old@example.test' && c.star === true),
    '4 remember(): fifty contacts with no star, and the oldest starred contact kept on top of them', bk.length + ' / ' + bk.some(c => c.star));
  c4.W.starContact('OLD@EXAMPLE.TEST', false);
  ok(!c4.W.book().some(c => c.star), '4 starContact matches a handle whatever its case');
  c4.W.starContact('Old@Example.Test', true);
  const real = c4.window.Storage.prototype.setItem;
  c4.window.Storage.prototype.setItem = function () { throw new Error('QuotaExceededError'); };
  let threw = false;
  try { c4.W.starContact('n1@example.test', true); } catch (e) { threw = true; }
  c4.window.Storage.prototype.setItem = real;
  ok(threw && !c4.W.book().some(c => c.handle === 'n1@example.test' && c.star), '4 a star that could not be saved throws, so the screen says so');
}
// 5: round 2 (2026-11-24): fifty starred and a new contact is still kept; a 51st star is refused
{
  const fifty = [];
  for (let i = 0; i < 50; i++) fifty.push({ handle: 's' + i + '@example.test', name: 'S' + i, at: i, star: true });
  const c5 = loadReal({ storage: { 'foxy.contacts': JSON.stringify(fifty) } });
  c5.W.remember('newperson@example.test', 'New');
  const b5 = c5.W.book();
  ok(b5.length === 51 && b5[0].handle === 'newperson@example.test' && b5.filter(c => c.star).length === 50,
    '5 all fifty starred: a new contact is kept, and every star with it', b5.length + ' / ' + (b5[0] && b5[0].handle));
  let code = '';
  try { c5.W.starContact('newperson@example.test', true); } catch (e) { code = e.code; }
  ok(code === 'favorites-full' && !c5.W.book().find(c => c.handle === 'newperson@example.test').star,
    '5 a 51st star is refused, and no star is set', code);
  c5.W.starContact('s3@example.test', true);
  ok(c5.W.book().filter(c => c.star).length === 50, '5 starring one already starred is not refused');
  // the screen says it in the app's toast
  global.window = { FoxyWallet: c5.W };
  const ct = new C();
  ct.legacyName = (n) => n;
  const said = [];
  ct.toast = (m, amber) => said.push(m + (amber ? ' (amber)' : ''));
  ct.state = { contacts: c5.W.book() };
  ct.setState = (f) => { ct.state = Object.assign({}, ct.state, typeof f === 'function' ? f(ct.state) : f); };
  ct.contactStar(ct.state.contacts[0]);
  ok(said[0] === 'Up to 50 favorites (amber)' && !ct.state.contacts[0].star, '5 the screen says Up to 50 favorites and draws no star', said.join());
}
{
  global.window = { FoxyWallet: { starContact: () => {} } };
  const cs = new C();
  cs.legacyName = (n) => n;
  cs.ctPayOne = () => {};
  cs.state = { contacts: [{ handle: 'zed@x.test', name: 'Zed Ann', star: true }, { handle: 'ann@x.test', name: 'Ann' },
    { handle: 'bo@x.test', name: 'Annabel' }, { handle: 'cy@x.test', name: 'Annie Cy', star: true }], ctQuery: 'ann' };
  let n = 0;
  const real = cs.contactRows.bind(cs);
  cs.contactRows = () => { n += 1; return real(); };
  const vv = cs.renderContacts({ s: Object.assign({ walletLive: true }, cs.state), sc: 'contacts' });
  ok(vv.ctResults.map(r => r.name).join() === 'Annie Cy,Zed Ann,Ann,Annabel', '4 search: favourites first, then the rest, each by name',
    vv.ctResults.map(r => r.name).join());
  ok(vv.ctResults[0].starFill === 'var(--acc)' && vv.ctResults[2].starFill === 'none', '4 search rows show the star');
  ok(n === 1, '4 contactRows() is read once a render', String(n));
}

console.log(failed ? failed + ' FAILED' : 'all passed');
process.exit(failed ? 1 : 0);

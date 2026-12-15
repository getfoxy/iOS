'use strict';
/* cashu-ids.js: several Ecash IDs, a new one at a visit once the last was paid (build/wallet/08e-cashu-id.js, docs/ECASH-ID.md "Several IDs").
 *
 *     node tests/cashu-ids.js
 *
 *   1  ID 0 is the one ID of every build before, byte for byte: the string ECASH-ID.md prints for the test words
 *   2  a hundred indexes give a hundred ID keys and delivery keys sharing no bytes beyond chance; the page, harness.js and
 *      tests/fixtures/cashu-id-vectors.json ("several", which FoxyTests/CashuIDTests.swift holds libsecp256k1 to) agree
 *   3  a visit shows the last ID again while nothing has been paid to it (no counter moves); once a payment came to it
 *      (its row's `p`, or a receive in HISTORY naming it) a visit moves the counter once, and the counter is on file
 *      before the phone is asked for that ID's keys; showing a listed ID again moves nothing; a visit whose write storage
 *      refuses shows no new ID
 *   4  which IDs a listen asks, by class, with a clock: up to fifty every one; above, ID 0 and hot ones at every listen,
 *      quiet ones daily, dormant ones weekly, a restore's thousand spread over its first week; the order; the cap
 *   5  CHECK NOW asks every known ID; each ID heard is marked from the bridge, one by one
 *   6  a restored phone (next 1,000) is paid at IDs 0, 1, 49, 50, 51 and 999: each taken once, each by its own key
 *   7  the same delivery heard on two IDs is taken once; a delivery locked to one ID left in another's box is refused
 *      with nothing signed; a payer's own `heardOn` is overwritten by the phone's
 *   8  MY IDS: every ID made on this phone, newest first ("Ecash ID 7" where it has no name), when each was made, the
 *      contact who proved paying one; a payment to that contact names no ID until the keeper names an ID with the
 *      contact's name
 *   9  the list copy to the recovery key: names and count come back after a restore, "Ecash ID 7" where none did; a copy
 *      changed, or another seed's, is refused
 *  10  what one listen costs, for 1, 50, 200 and 1,000 IDs, by the packing rule CashuID.listenAsks follows (its numbers
 *      held here and in FoxyTests/CashuIDTests.swift)
 *  11  what each ID received: every receive's HISTORY row names the ID it came to, and MY IDS counts by the one rule the
 *      ID's own HISTORY shows by: a delivery read twice once, a refused one and a waiting one not at all, two IDs paid in
 *      one open each their own, a rename changing nothing, rows from before there were several ID 0's, the walk home of
 *      one brought home not a second payment; a restored phone lists what it learned of and nothing it cannot know
 *  12  the name is only words: the wire, the tags and the ID strings are what Build 26 sends and reads
 *  13  the ID a payment names as its payer: the one the keeper named with that contact's name, else none at all (no
 *      `from`, no tag); never one the contact paid, taken or waiting, and a payment sent back names the ID it came to
 *  14  every copy to the recovery key goes on one clock, a random moment of each UTC day, whether or not anything changed:
 *      no visit, name or payment moves it; a restore listens a thousand past the newest count it reads, and the newest
 *      copy's names win
 *  15  a receiver on Build 26 (its own shipped wallet, `git show 34b338a6:Web/foxy-wallet.js` or the file
 *      FOXY_BUILD26_WALLET names, in a process of its own) takes a payment that names no ID as from a Cashu ID, and one
 *      that names the ID kept for it as from its contact
 *  16  the first ID is the one ID of the build before this one (main's single-ID wallet, `git show c113b3b9:Web/foxy-wallet.js`,
 *      in a process of its own): for three sets of words the same string, keys and signature; a phone of that build that
 *      showed its ID keeps it as ID 0 after the update, shows ID 1 next, and still takes a payment made to the old string
 *  17  a restore from the words finds every ID the lost phone showed: the same strings at every index, a payment to each
 *      taken, every index below 1,000 asked within the restore's first week, and the names back from the list copy
 *  18  a payment names no ID unless the keeper chose one: with six IDs shown and named, a payment to a contact none is
 *      named for carries no `from`, no tag and none of this phone's ID keys or delivery keys anywhere in it
 *  20  past the cap, every ID takes its turn: 2,000 shown long ago are each asked within thirteen days, and 12,000 each at
 *      least once, the ones heard longest ago first (review of 2026-11-20)
 *  21  a copy whose moment passed while Foxy was away does not go when Foxy or its route comes back, when every ID is
 *      listened to: it goes a few minutes later if Foxy is still open, and not at all if it is put away first
 *  19  an ID's name stays on this phone: it is in its own storage and in the list copy to its own recovery key, and in no
 *      other message the page sends (no payment, no envelope to a contact, no other bridge action)
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const H = require('./harness');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, cashuIdKeys } = H;

const MINT = 'https://m.test';
const OTHER_WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const DAY = 86400;
const DAY_MS = DAY * 1000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + (ms || 5000); while (Date.now() < end) { if (await fn()) return true; await wait(25); } return false; };
const VEC = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'cashu-id-vectors.json'), 'utf8'));
const DOCS = fs.readFileSync(path.join(__dirname, '..', 'docs', 'ECASH-ID.md'), 'utf8');
// ID 0 of the test words, as ECASH-ID.md prints it and every build before there were several showed it
// (written ecashid1 since the keeper's rename of 2026-11-19; the same body after foxyid1 is how Build 27 and before wrote it,
// and it is still read as the same ID)
const ID0 = 'ecashid1AgNlIzuO9oM0GjHpzSncvCYSxfTge7XbrS0ufWT-_AvYlmZtyOXIU-UVU9JX7nrzYmsmyeEdPbEa6ASNFPd48g26EPOPUFyYCy9xZzTbsvViIhV2HDzAJDNeGcYIGblEp2iMep1sFKXAuXUXqKl1GLigDLYZscBObqRIv-AtDSG9YJyYCL4';
const ID0_OLD = 'foxyid1AgNlIzuO9oM0GjHpzSncvCYSxfTge7XbrS0ufWT-_AvYlmZtyOXIU-UVU9JX7nrzYmsmyeEdPbEa6ASNFPd48g26EPOPUFyYCy9xZzTbsvViIhV2HDzAJDNeGcYIGblEp2iMep1sFKXAuXUXqKl1GLigDLYZscBObqRIv-AtDSG9YJyYCL4';

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};
setTimeout(() => { console.log('WATCHDOG: a scenario never finished'); process.exit(2); }, 600000).unref();

const mints = {};
let relay = [];
let relayDown = false;
const OTHER = 'https://other.test';

function page(words) {
  const phone = nativePhone({ words });
  const said = { open: [], copies: [], publicAsked: [], all: [] };
  const reply = (w, id, t, e) => setTimeout(() => w.FoxyWallet._scanResult(id, t, e), 0);
  const ctx = loadReal({
    bridge: (w, m) => {
      said.all.push(m);
      if (m.action === 'mintRequest') {
        const host = (/^https:\/\/([^/]+)/.exec(String(m.url || '')) || [])[1] || '';
        return reply(w, m.id, (host === 'other.test' ? mints.other : mints.main).handle(m));
      }
      if (m.action === 'nostrSend') {
        if (relayDown) return reply(w, m.id, null, 'no relay answered');
        relay.push({ target: m.target, body: m.body, at: Date.now() });
        return reply(w, m.id, '3');
      }
      if (m.action === 'cashuIdInboxOpen') { said.open.push({ days: m.days, any: m.any, ids: m.ids }); return reply(w, m.id, said.answer || '1'); }
      if (m.action === 'cashuIdCopiesOpen') { said.copies.push(m.since); return reply(w, m.id, '1'); }
      if (m.action === 'cashuIdInboxClose') return reply(w, m.id, 'ok');
      if (m.action === 'cashuIdPublic') {
        // what was on file at the moment the phone was asked for an ID's keys
        let st = null;
        try { st = JSON.parse(w.localStorage.getItem('foxy.cid.ids')); } catch (e) { st = null; }
        const ix = m.index === undefined ? 0 : m.index;
        said.publicAsked.push({ index: ix, next: st ? st.next : null, made: st && st.rows && st.rows[ix] ? Number(st.rows[ix].c) || 0 : 0 });
      }
      const got = phone.answer(w, m);
      if (!got) return reply(w, m.id, null, 'not in this test');
      return Promise.resolve(got).then((r) => reply(w, m.id, r[0], r[1]));
    },
    before: (w) => {
      phone.attach(w);
      if (!mints.main) mints.main = fakeMint(w, { p2pk: true });
      if (!mints.other) mints.other = fakeMint(w, { p2pk: true, fill: 21, quoteFrom: 10000 });
    },
  });
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  ctx.W._cashuIdRetryMs = 40;
  ctx.W._cashuIdAheadMs = 3600000;
  ctx.said = said;
  ctx.phone = phone;
  ctx.store = (k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  ctx.put = (k, v) => ctx.storage.setItem(k, JSON.stringify(v));
  return ctx;
}

/* A visit (`cidVisit`) shows the last ID again until a payment has come to it (the keeper, 2026-11-27; `cidUnpaidLast`). Where a
 * test needs a new ID at each visit, the last one is first marked paid as a payment heard on it marks it (`cidPaid`,
 * its `p`): `visitNew`. A plain `cashuIdNext` is a visit as the person makes it. */
function paidLast(ctx) {
  const st = ctx.store('foxy.cid.ids', null);
  if (!st || !(st.next > 0)) return;
  const k = st.next - 1;
  if (st.rows[k] && st.rows[k].p) return;
  st.rows[k] = Object.assign({}, st.rows[k] || {}, { p: Date.now() });
  ctx.put('foxy.cid.ids', st);
  (ctx.markedPaid = ctx.markedPaid || []).push(k);
}
// and those marks taken off again, where a test reads which IDs were really paid
function unmarkPaid(ctx) {
  const st = ctx.store('foxy.cid.ids', null);
  if (!st) return;
  (ctx.markedPaid || []).forEach((k) => { if (st.rows[k]) delete st.rows[k].p; });
  ctx.markedPaid = [];
  ctx.put('foxy.cid.ids', st);
}
const visitNew = async (ctx) => { paidLast(ctx); return ctx.W.cashuIdNext(); };

const seedOf = (words) => crypto.pbkdf2Sync(Buffer.from(words, 'utf8'), Buffer.from('mnemonic', 'utf8'), 2048, 64, 'sha512');
const balance = async (ctx) => Number(await ctx.W.balanceSats()) || 0;
const utcDay = (ms) => Math.floor((ms == null ? Date.now() : ms) / DAY_MS);
function nprofileKey(text) {
  const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const data = String(text).slice(String(text).lastIndexOf('1') + 1, -6).split('').map((c) => CHARSET.indexOf(c));
  let acc = 0, bits = 0;
  const bytes = [];
  for (const v of data) { acc = (acc << 5) | v; bits += 5; while (bits >= 8) { bits -= 8; bytes.push((acc >> bits) & 255); } }
  for (let i = 0; i + 2 <= bytes.length;) { if (bytes[i] === 0) return Buffer.from(bytes.slice(i + 2, i + 2 + bytes[i + 1])).toString('hex'); i += 2 + bytes[i + 1]; }
  return '';
}
/* What the phone's inbox does with a wrap: the index whose delivery key moved to the key the wrap names (today's or
 * tomorrow's sixteen), handed with the body, as FoxyBridge+CashuID.swift hands `_cashuIdArrived(body, index)`. */
const nostrOf = new Map();
function heardOn(seed, target, among) {
  const key = nprofileKey(target);
  for (const k of among) {
    if (!nostrOf.has(k)) nostrOf.set(k, cashuIdKeys(seed, k).nostr);
    const nostr = nostrOf.get(k);
    for (const day of [utcDay(), utcDay() + 1]) for (let j = 0; j < 16; j++) if (H.cashuIdDropKey(nostr, day, j) === key) return k;
  }
  return -1;
}

// `heardOn` for a seed of its own (`heardOn` keeps one seed's delivery keys by index)
function heardOnFresh(seed, target, among) {
  const key = nprofileKey(target);
  for (const k of among) {
    const nostr = cashuIdKeys(seed, k).nostr;
    for (const day of [utcDay(), utcDay() + 1]) for (let j = 0; j < 16; j++) if (H.cashuIdDropKey(nostr, day, j) === key) return k;
  }
  return -1;
}

/* ---- the packing rule (CashuID.listenAsks), to count what a listen costs ---------------------------------------- */
const WINDOW = 33, PER_GROUP = 3, GROUPS = 11, PER_ASK = 3, KEY_BYTES = 67, ASK_REST = 110;
function packed(ids, today) {
  const first = today - (WINDOW - 1);
  const reqs = [];
  for (let g = GROUPS - 1; g >= 0; g--) {
    const days = [0, 1, 2].map((i) => today - g * PER_GROUP - i);
    const pairs = [];
    for (const [k, oldest] of ids) for (const d of days) if (d >= Math.max(first, oldest)) pairs.push([k, d]);
    const real = Math.ceil(pairs.length / PER_ASK);
    let n = 1; while (n < real) n *= 2;
    for (let i = 0; i < n - real; i++) reqs.push({ g, pairs: [] });
    for (let i = 0; i < pairs.length; i += PER_ASK) reqs.push({ g, pairs: pairs.slice(i, i + PER_ASK) });
  }
  return reqs;
}
const costOf = (reqs) => ({ reqs: reqs.length, real: reqs.reduce((n, r) => n + r.pairs.length * 16, 0), bytes: reqs.length * (48 * KEY_BYTES + ASK_REST) });

async function run() {
  const A = page(PHONE_WORDS);
  const B = page(OTHER_WORDS);
  await A.W.connect(MINT, { remember: true });
  await B.W.connect(MINT, { remember: true });
  await B.W.claim((await B.W.invoice(4000, '')).hash);
  const seedA = seedOf(PHONE_WORDS);

  /* ---- 1 ID 0 ------------------------------------------------------------------------------------------------ */
  {
    ok(DOCS.indexOf(ID0) >= 0, '1: ECASH-ID.md prints ID 0 of the test words');
    ok(A.store('foxy.cid.ids', null) === null && !A.storage.getItem('foxy.cid.shown'), '1: a phone that never showed its ID has no counter yet');
    const v = await visitNew(A);
    ok(v.index === 0 && v.fresh === true && v.text === ID0, '1: its first visit shows ID 0, byte for byte the ID every build before showed', JSON.stringify([v.index, v.text.slice(0, 24)]));
    ok((await A.W.cashuIdMine()).text === ID0 && (await A.W.cashuIdMine(0)).text === ID0, '1: and ID 0 is what `cashuIdMine` with no index reads');
    // a phone that showed its one ID before this build, never paid: its next visit shows ID 0 again, moving nothing
    const O0 = page(PHONE_WORDS);
    O0.put('foxy.cid.shown', Date.now() - 5 * DAY_MS);
    const o0 = await O0.W.cashuIdNext();
    ok(o0.index === 0 && o0.again === true && o0.text === ID0 && O0.store('foxy.cid.ids', {}).next === 1,
      '1: a phone that showed ID 0 before this build, with nothing paid to it, shows ID 0 again', JSON.stringify([o0.index, o0.again]));
    // and one whose ID 0 was paid: ID 1 next, ID 0 stays what its contacts hold
    const O = page(PHONE_WORDS);
    O.put('foxy.cid.shown', Date.now() - 5 * DAY_MS);
    O.put('foxy.cid.heard', utcDay() - 2);
    O.put('foxy.cid.ids', { v: 1, next: 1, rd: 0, rows: { 0: { s: O.store('foxy.cid.shown', 0), p: Date.now() - 4 * DAY_MS } }, copyAt: 0, copiedAt: 0 });
    const o = await O.W.cashuIdNext();
    ok(o.index === 1 && o.text !== ID0 && O.store('foxy.cid.ids', {}).next === 2 && O.store('foxy.cid.ids', {}).rows[0].s === O.store('foxy.cid.shown', 0),
      '1: a phone whose ID 0 from before this build was paid shows ID 1 next, and ID 0 keeps when it was shown', JSON.stringify(O.store('foxy.cid.ids', {})).slice(0, 120));
    const oRows = O.store('foxy.cid.ids', {}).rows;
    ok(!oRows[0].c && oRows[1].c > 0 && oRows[1].c === oRows[1].s, '1: when an ID was made is written with the counter; ID 0 from before has none on file', JSON.stringify(oRows));
    const oList = O.W.cashuIdList();
    ok(oList.map((x) => x.index).join(',') === '1,0' && oList[0].created === oRows[1].c && oList[1].created === 0 && oList[1].name === 'Ecash ID 0',
      '1: MY IDS lists both, newest first, ID 0 with no time on file', JSON.stringify(oList));
  }

  /* ---- 2 a hundred indexes ------------------------------------------------------------------------------------- */
  {
    const K = Array.from({ length: 100 }, (_, k) => cashuIdKeys(seedA, k));
    const hex = (b) => b.toString(16).padStart(64, '0');
    const all = [].concat(K.map((x) => x.id.slice(2)), K.map((x) => x.nostr), K.map((x) => hex(x.d)), K.map((x) => hex(x.q)), K.map((x) => x.sig.slice(0, 64)));
    ok(new Set(all).size === all.length, '2: a hundred indexes give a hundred distinct ID keys, delivery keys, secrets and signatures, none equal to another kind');
    // bytes in the same place: one in 256 by chance
    let same = 0, worst = 0, pairs = 0;
    for (const field of ['id', 'nostr']) {
      for (let i = 0; i < 100; i++) for (let j = i + 1; j < 100; j++) {
        const a = Buffer.from(K[i][field].slice(field === 'id' ? 2 : 0), 'hex'), b = Buffer.from(K[j][field].slice(field === 'id' ? 2 : 0), 'hex');
        let n = 0; for (let x = 0; x < 32; x++) if (a[x] === b[x]) n += 1;
        same += n; worst = Math.max(worst, n); pairs += 1;
      }
    }
    const expect = pairs * 32 / 256;
    ok(worst <= 6 && same > expect * 0.75 && same < expect * 1.25,
      '2: no two share bytes beyond chance (' + same + ' equal places in ' + pairs + ' pairs, ' + Math.round(expect) + ' expected, at most ' + worst + ' in one pair)');
    ok(K.every((x) => x.recovery === K[0].recovery && x.pay === K[0].pay), '2: the paying and recovery keys are one per phone, in no ID string');
    const strings = K.map((x) => A.W._cashuIdEncode(x.id, x.nostr, x.sig));
    ok(strings.every((t) => A.W.cashuIdProblem(t) === '' && t.length === 187) && new Set(strings).size === 100 && strings[0] === ID0,
      '2: each is an ordinary version 2 ID string, 187 characters, nothing in it an index');
    const pageK = await Promise.all([7, 49, 999].map((k) => A.W.cashuIdMine(k)));
    ok(pageK.every((m, i) => { const h = cashuIdKeys(seedA, [7, 49, 999][i]); return m.id === h.id && m.nostr === h.nostr && m.sig === h.sig; }),
      '2: the page reads IDs 7, 49 and 999 from the phone as harness.js derives them');
    const SV = VEC.several || [];
    ok(SV.length >= 3 && SV.every((v) => { const h = cashuIdKeys(seedA, v.index); return h.id === v.id && h.nostr === v.nostr && h.sig === v.sig && A.W._cashuIdEncode(v.id, v.nostr, v.sig) === v.textEcash
      && 'foxyid1' + v.textEcash.slice(8) === v.text && A.W.cashuIdDecode(v.text) !== null && A.W.cashuIdDecode(v.text).id === v.id; }),
      '2: and as tests/fixtures/cashu-id-vectors.json "several" pins them for FoxyTests', String(SV.length));
    ok(SV.length && SV[0].index === 0 && SV[0].textEcash === ID0 && SV[0].text === ID0_OLD, '2: the fixture\'s index 0 is ID 0');
  }

  /* ---- 3 the counter ------------------------------------------------------------------------------------------- */
  {
    // the keeper's rule (2026-11-27): the last ID again while nothing has been paid to it, no counter moved
    const before = A.store('foxy.cid.ids', {});
    const same = await A.W.cashuIdNext();
    const after = A.store('foxy.cid.ids', {});
    ok(same.index === 0 && same.again === true && same.fresh === true && same.text === ID0 && after.next === before.next && after.rows[0].s >= before.rows[0].s,
      '3: nothing paid to the last ID: a visit shows it again, counted as shown, and moves no counter', JSON.stringify([same.index, same.again, after.next]));
    const same2 = await A.W.cashuIdNext();
    ok(same2.index === 0 && A.store('foxy.cid.ids', {}).next === before.next, '3: and again at the next visit');
    // named (NAME THIS ID): it was given to someone, so the next visit is a new ID; the new one, unnamed, is shown again
    // (on a page of its own, so this page's IDs and the keys it asked for stay as the checks below count them)
    {
      const N = page(PHONE_WORDS);
      const n0 = await N.W.cashuIdNext();
      N.W.cashuIdName(n0.index, 'Alice');
      const afterName = await N.W.cashuIdNext();
      const again1 = await N.W.cashuIdNext();
      ok(n0.index === 0 && afterName.index === 1 && !afterName.again && afterName.name === '' && again1.index === 1 && again1.again === true
        && N.store('foxy.cid.ids', {}).next === 2,
        '3: a named last ID is never shown to the next person: a new one, with no name, which (unnamed, unpaid) is shown again', JSON.stringify([afterName.index, afterName.name, again1.index, again1.again]));
    }
    // paid (what a payment heard on it writes, `cidPaid`): the next visit is a new ID
    paidLast(A);
    A.said.publicAsked = [];
    const v1 = await A.W.cashuIdNext();
    ok(v1.index === 1 && !v1.again && A.store('foxy.cid.ids', {}).next === 2, '3: a payment came to it: the next visit is a new ID', JSON.stringify([v1.index, v1.again]));
    // a receive in HISTORY that names it counts as paid too, with no `p` on its row
    // (only for this visit: no money stands behind the row, so it is taken out again for the page's books)
    const logWas = A.store('foxy.cashu.log', []) || [];
    A.put('foxy.cashu.log', logWas.concat([{ dir: 'in', settled: true, state: 'success', cid: 'in', cidIx: 1, sats: 21, memo: 'From an Ecash ID', hash: 'h-ix1', at: Math.floor(Date.now() / 1000) }]));
    const v2 = await A.W.cashuIdNext();
    A.put('foxy.cashu.log', logWas);
    ok(v2.index === 2, '3: a receive in HISTORY on the last ID: the next visit is a new ID too', String(v2.index));
    const v3 = await visitNew(A);
    ok(v1.index === 1 && v2.index === 2 && v3.index === 3 && A.store('foxy.cid.ids', {}).next === 4, '3: each visit moves the counter once', JSON.stringify([v1.index, v2.index, v3.index]));
    const asked = A.said.publicAsked.filter((x) => x.index > 0);
    ok(asked.length === 3 && asked.every((x) => x.next === x.index + 1 && x.made > 0), '3: each ID\'s index, and when it was made, was on file before the phone was asked for its keys', JSON.stringify(asked));
    const again = await A.W.cashuIdAt(2);
    ok(again.index === 2 && again.text === v2.text && A.store('foxy.cid.ids', {}).next === 4, '3: a listed ID shown again moves no counter, and is the same string');
    ok(A.store('foxy.cid.ids', {}).rows[2].s >= A.store('foxy.cid.ids', {}).rows[3].s - 50, '3: and counts as shown');
    let past = '';
    try { await A.W.cashuIdAt(9); } catch (e) { past = String(e.message); }
    ok(/not been shown/.test(past), '3: an index this phone never showed is not shown by the list', past);
    // storage refusing the counter: no new ID, the last one shown again, said in the log
    paidLast(A);   // ID 3 paid, so this visit asks for a new one
    const w = A.window;
    const real = w.Storage.prototype.setItem;
    const logs = [];
    const warn = w.console.warn;
    w.console.warn = (...a) => { logs.push(a.join(' ')); };
    w.Storage.prototype.setItem = function (k, val) { if (k === 'foxy.cid.ids') throw new w.DOMException('full', 'QuotaExceededError'); return real.call(this, k, val); };
    A.said.publicAsked = [];
    let refused = null;
    try { refused = await A.W.cashuIdNext(); } catch (e) { refused = { why: String(e.message) }; }
    w.Storage.prototype.setItem = real;
    w.console.warn = warn;
    ok(refused && refused.index === 3 && refused.fresh === false && refused.text === v3.text && A.store('foxy.cid.ids', {}).next === 4
      && !A.said.publicAsked.some((x) => x.index === 4),
      '3: storage refusing the counter shows no new ID: the last one written again, and ID 4 is never asked for', JSON.stringify(refused && { i: refused.index, f: refused.fresh }));
    ok(logs.some((l) => /counter could not be written; showing Ecash ID 3 again/.test(l)), '3: and the log says so');
    const Z = page(OTHER_WORDS);
    const wz = Z.window, rz = wz.Storage.prototype.setItem;
    wz.Storage.prototype.setItem = function (k, val) { if (k === 'foxy.cid.ids') throw new wz.DOMException('full', 'QuotaExceededError'); return rz.call(this, k, val); };
    let none = '';
    try { await visitNew(Z); } catch (e) { none = String(e.message); }
    wz.Storage.prototype.setItem = rz;
    ok(/could not note a new Ecash ID/.test(none) && !Z.said.publicAsked.length, '3: with none ever written, nothing is shown and the phone is not asked', none);
  }

  /* ---- 4 which IDs a listen asks --------------------------------------------------------------------------------- */
  {
    const E = page(OTHER_WORDS);
    E.put('foxy.cid.shown', Date.now());
    const now = Date.now();
    const today = utcDay(now);
    const set = (next, rows, rd) => E.put('foxy.cid.ids', { v: 1, next, rd: rd || 0, rows, copyAt: 0, copiedAt: now });
    const askedOf = (plan) => plan.ids.map((x) => x[0]);
    // up to fifty: every one, each for its own days
    const rows = {};
    for (let k = 1; k < 50; k++) rows[k] = { s: now - 400 * DAY_MS, h: today - 1 };
    rows[9] = { s: now - 400 * DAY_MS, h: today };
    rows[10] = { s: now - 400 * DAY_MS };
    E.put('foxy.cid.heard', today - 3);
    set(50, rows);
    let plan = E.W._cashuIdListenPlan(now);
    const byK = new Map(plan.ids.map((x) => [x[0], x[1]]));
    ok(plan.ids.length === 50 && byK.get(1) === today && byK.get(9) === today && byK.get(10) === today - 32 && byK.get(0) === today - 2,
      '4: up to fifty IDs, every one at every listen, each from the day after its own last finished one', JSON.stringify(plan.ids.slice(0, 4)));
    ok(plan.ids[plan.ids.length - 1][0] === 0 && JSON.stringify(plan.days) === JSON.stringify([today, today - 1, today - 2]),
      '4: ID 0 last, and `days` still ID 0\'s days');
    // above fifty: the classes, table-driven
    const T = [
      // [index, paid ago (days), shown ago (days), last heard (days ago, null for never), due?, why]
      [1, 2, null, 0, true, 'paid this week: every listen'],
      [2, null, 3, 0, true, 'shown this week: every listen'],
      [3, 10, null, 0, false, 'quiet, heard today: not again today'],
      [4, 10, null, 1, true, 'quiet, heard yesterday: once today'],
      [5, null, 20, 1, true, 'quiet by a showing: once today'],
      [6, 100, null, 6, false, 'dormant, heard six days ago: not yet'],
      [7, 100, null, 7, true, 'dormant, heard a week ago: due'],
      [8, null, 400, 40, true, 'dormant for a year, heard forty days ago: due, and never out of the weekly turn'],
      [9, null, 31, 3, false, 'thirty-one days since shown: dormant, heard three days ago'],
      [10, 7.5, null, 0, false, 'paid seven and a half days ago: quiet, heard today'],
    ];
    const r2 = {};
    for (const [k, paid, shown, h] of T) r2[k] = Object.assign({}, paid != null ? { p: now - paid * DAY_MS } : {}, shown != null ? { s: now - shown * DAY_MS } : {}, h != null ? { h: today - h } : {});
    for (let k = 11; k < 60; k++) r2[k] = { s: now - 200 * DAY_MS, h: today - 1 };
    E.put('foxy.cid.heard', today - 1);
    set(60, r2);
    plan = E.W._cashuIdListenPlan(now);
    const asked = new Set(askedOf(plan));
    const wrong = T.filter(([k, , , , due]) => asked.has(k) !== due).map((x) => x[0] + ': ' + x[5]);
    ok(asked.has(0) && wrong.length === 0, '4: above fifty, by activity: ' + T.map((x) => x[5]).join('; '), wrong.join(' | '));
    ok(!askedOf(plan).some((k) => k >= 11), '4: forty-nine dormant ones heard yesterday wait their week');
    const cls = new Map(plan.ids.map((x, i) => [x[0], plan.classes[i]]));
    const order = askedOf(plan).map((k) => cls.get(k));
    const rank = { dormant: 0, quiet: 1, hot: 2, all: 2, zero: 3 };
    ok(order.every((c, i) => i === 0 || rank[order[i - 1]] <= rank[c]) && order[order.length - 1] === 'zero', '4: dormant first, then quiet, then hot, ID 0 last', order.join(','));
    ok(plan.ids.find((x) => x[0] === 8)[1] === today - 32, '4: a dormant ID heard forty days ago asks the whole window', JSON.stringify(plan.ids.find((x) => x[0] === 8)));
    // above fifty, the last ID (59, shown two hundred days ago, heard yesterday, unpaid) shown again at a visit: hot, asked at every listen
    ok(!asked.has(59), '4: before the visit, ID 59 waits its week');
    const shownAgain = await E.W.cashuIdNext();
    const planAgain = E.W._cashuIdListenPlan(Date.now());
    const at59 = planAgain.ids.findIndex((x) => x[0] === 59);
    ok(shownAgain.index === 59 && shownAgain.again === true && E.store('foxy.cid.ids', {}).next === 60 && at59 >= 0 && planAgain.classes[at59] === 'hot',
      '4: an unpaid ID shown again with more than fifty IDs is hot: in every listen from then on', JSON.stringify([shownAgain.index, shownAgain.again, at59 >= 0 && planAgain.classes[at59]]));
    // a restore: a thousand indexes, never heard, spread over the first week, every one asked within it
    E.put('foxy.cid.heard', 0);
    const firstAsk = new Map();
    E.put('foxy.cid.ids', { v: 1, next: 1000, rd: today, rows: {}, copyAt: 0, copiedAt: now });
    const perDay = [];
    for (let d = 0; d < 15; d++) {
      const at = now + d * DAY_MS;
      const p = E.W._cashuIdListenPlan(at);
      perDay.push(p.ids.length);
      p.ids.forEach((x) => { if (!firstAsk.has(x[0])) firstAsk.set(x[0], d); });
      E.W._cashuIdHeard(utcDay(at), p.ids.map((x) => x[0]).join(','));
      E.put('foxy.cid.heard', utcDay(at));
    }
    const late = [...Array(1000).keys()].filter((k) => !(firstAsk.get(k) <= 6));
    ok(late.length === 0 && [...Array(1000).keys()].every((k) => k === 0 || firstAsk.get(k) === k % 7),
      '4: after a restore every one of a thousand is first asked within the week, on the day its index modulo seven says', 'late ' + late.length);
    ok(perDay.slice(0, 7).every((n) => n >= 140 && n <= 145) && perDay.slice(7, 14).every((n) => n >= 140 && n <= 145),
      '4: about 143 a day, the first week and every week after', perDay.join(','));
    // the cap: CHECK NOW the day of a restore asks a thousand whole windows; the IDs that can wait are left for the next
    E.put('foxy.cid.heard', 0);
    E.put('foxy.cid.ids', { v: 1, next: 1000, rd: today, rows: { 5: { p: now - DAY_MS } }, copyAt: 0, copiedAt: now });
    const big = E.W._cashuIdListenPlan(now, true);
    ok(big.pairs <= 6144 && big.ids.length === Math.floor(6144 / 33) && big.ids[big.ids.length - 1][0] === 0 && big.ids.some((x) => x[0] === 5),
      '4: one listen carries at most 6,144 (index, day) pairs; ID 0 and the hot ones are kept, the rest wait', big.ids.length + ' IDs, ' + big.pairs + ' pairs');
  }

  /* ---- 5 CHECK NOW, and each ID heard -------------------------------------------------------------------------- */
  {
    const st = A.store('foxy.cid.ids', {});
    const before = A.said.open.length;
    const r = await A.W.cashuIdCheckNow();
    const last = A.said.open[A.said.open.length - 1] || {};
    ok(A.said.open.length === before + 1 && r.got === 1 && r.ids === st.next && last.ids.map((x) => x[0]).sort().join(',') === [...Array(st.next).keys()].join(','),
      '5: CHECK NOW asks every known ID at once', JSON.stringify(r));
    ok(Object.keys(A.store('foxy.cid.ids', {}).rows).filter((k) => k !== '0').every((k) => A.store('foxy.cid.ids', {}).rows[k].h === utcDay()) && A.store('foxy.cid.heard', 0) === utcDay(),
      '5: a listen the relay ended marks every ID it asked as heard today');
    const S = A.store('foxy.cid.ids', {});
    S.rows[2].h = utcDay() - 4; S.rows[3].h = utcDay() - 4;
    A.put('foxy.cid.ids', S);
    ok(A.W._cashuIdHeard(utcDay(), '2,99,x,-1') === 1 && A.store('foxy.cid.ids', {}).rows[2].h === utcDay() && A.store('foxy.cid.ids', {}).rows[3].h === utcDay() - 4,
      '5: the bridge hands back each ID as its REQs end: only the ones named, and none it never showed');
  }

  /* ---- 6 a restored phone paid at 0, 1, 49, 50, 51 and 999 ------------------------------------------------------ */
  let R = null;
  const paidAt = {};
  {
    R = page(OTHER_WORDS);
    await R.W.seedReady();
    R.phone.hooks.enter = () => PHONE_WORDS;
    const candidate = await R.W.enterSeedNative();
    await R.W.adoptScan([], { candidate });
    await until(() => !!R.store('foxy.cid.ids', null), 3000);
    const st = R.store('foxy.cid.ids', {});
    ok(st.next === 1000 && st.rd === utcDay() && Object.keys(st.rows).length === 0, '6: a restore listens a thousand deep: next 1,000, its day noted, no rows of the seed before', JSON.stringify(st).slice(0, 80));
    await R.W.connect(MINT, { remember: true });
    const startBal = await balance(R);
    // (a plain visit: the last index, 999, has no row here, so it is never shown again as unpaid; the lost phone may have given it out)
    const fresh = await R.W.cashuIdNext();
    ok(fresh.index === 1000 && !fresh.again, '6: and its next visit shows ID 1000, past every index the lost phone is likely to have shown');
    const targets = [0, 1, 49, 50, 51, 999];
    for (const k of targets) {
      const idk = await R.W.cashuIdMine(k);
      await B.W.cashuIdAdd(idk.text, 'A' + k);
      relay = [];
      await B.W.cashuIdPay(idk.text, 5);
      paidAt[k] = relay[0];
    }
    R.phone.cashuIdSignedAt = [];
    const states = [];
    for (const k of targets) {
      const msg = paidAt[k];
      // which of the IDs near it the wrap's key belongs to, as the phone's inbox finds the key it opens with
      const ix = heardOn(seedA, msg.target, [0, 1, 2, 48, 49, 50, 51, 52, 998, 999]);
      states.push(ix + ':' + await R.W._cashuIdArrived(msg.body, ix));
    }
    ok(states.join(',') === targets.map((k) => k + ':taken').join(','), '6: a payment to each of IDs 0, 1, 49, 50, 51 and 999 is heard on its own key and taken', states.join(','));
    ok(JSON.stringify(R.phone.cashuIdSignedAt) === JSON.stringify(targets), '6: each signed by its own ID key', JSON.stringify(R.phone.cashuIdSignedAt));
    const again = [];
    for (const k of targets) again.push(await R.W._cashuIdArrived(paidAt[k].body, k));
    ok(again.every((s) => s === 'seen') && (await balance(R)) === startBal + 30, '6: read again, each is seen: thirty sats in all, counted once', again.join(',') + ' ' + ((await balance(R)) - startBal));
    const listed = R.W.cashuIdList().map((x) => x.name);
    ok(['Ecash ID 1', 'Ecash ID 49', 'Ecash ID 50', 'Ecash ID 51', 'Ecash ID 999'].every((n) => listed.indexOf(n) >= 0), '6: every paid ID is listed, "Ecash ID 49" where it has no name', listed.join(', '));
    const rl = R.W.cashuIdList();
    ok(rl.map((x) => x.index).join(',') === '1000,999,51,50,49,1,0' && rl[0].created > 0 && rl.slice(1).every((x) => x.created === 0),
      '6: a restored phone lists the ID it made, and the ones it learned of by a payment, with no time on file; not the hundreds never paid', rl.map((x) => x.index + (x.created ? '+' : '')).join(','));
    const planR = R.W._cashuIdListenPlan(Date.now());
    ok([1, 49, 50, 51, 999].every((k) => planR.ids.some((x) => x[0] === k)), '6: and, paid, each is asked at every listen now (hot for a week)');
  }

  /* ---- 7 one delivery, two IDs; a delivery in the wrong box; a payer's own `heardOn` ------------------------------ */
  {
    const st0 = await balance(R);
    const signed0 = (R.phone.cashuIdSignedAt || []).length;
    ok((await R.W._cashuIdArrived(paidAt[50].body, 51)) === 'seen' && (R.phone.cashuIdSignedAt || []).length === signed0,
      '7: the same delivery heard on another ID is taken once: seen, nothing signed');
    const id2 = await R.W.cashuIdMine(2);
    await B.W.cashuIdAdd(id2.text, 'A2');
    relay = [];
    await B.W.cashuIdPay(id2.text, 7);
    const m2 = relay[0];
    ok((await R.W._cashuIdArrived(m2.body, 3)) === 'refused' && (await balance(R)) === st0, '7: a delivery locked to ID 2 left in ID 3\'s box is refused, nothing taken');
    ok(!R.store('foxy.cid.ids', {}).rows[3] || !R.store('foxy.cid.ids', {}).rows[3].p, '7: and ID 3 is not counted as paid');
    const forged = JSON.stringify(Object.assign(JSON.parse(m2.body), { heardOn: 3 }));
    ok(R.W._cashuIdStamp(forged, 2).indexOf('"heardOn":2') >= 0 && R.W._cashuIdStamp(forged, 0).indexOf('heardOn') < 0,
      '7: a payer\'s own `heardOn` is overwritten by what the phone said');
    ok((await R.W._cashuIdArrived(forged, 2)) === 'taken' && (await balance(R)) === st0 + 7, '7: and heard on ID 2 it is taken by ID 2\'s key');
    ok((await R.W._cashuIdArrived(m2.body, 2)) === 'seen' && (await balance(R)) === st0 + 7, '7: once');
  }

  /* ---- 8 the list, the contact who holds an ID, and paying them as it --------------------------------------------- */
  {
    // A shows ID 4 to B, B adds it and pays it naming itself; A has B as a contact
    const id4 = await visitNew(A);
    ok(id4.index === 4, '8: a fresh ID for B');
    const bMine = await B.W.cashuIdMine();
    await B.W.cashuIdShown();
    await A.W.cashuIdAdd(bMine.text, 'Bob');
    await B.W.cashuIdAdd(id4.text, 'Alice');
    // B names its first ID for Alice, as she is named in B's contacts: what B pays her names it
    await visitNew(B);
    B.W.cashuIdName(0, 'Alice');
    relay = [];
    await B.W.cashuIdPay(id4.text, 9);
    const m4 = relay[0];
    const body4 = JSON.parse(m4.body);
    ok(body4.from === bMine.id, '8: B names itself on the payment');
    ok((await A.W._cashuIdArrived(m4.body, 4)) === 'taken', '8: A takes it on ID 4');
    const row4 = A.W.cashuIdList().find((x) => x.index === 4);
    ok(!!row4 && row4.from === 'Bob' && row4.name === 'Ecash ID 4' && row4.paid > 0 && row4.created === A.store('foxy.cid.ids', {}).rows[4].c,
      '8: the list shows ID 4, paid, from Bob, made when its visit was', JSON.stringify(row4));
    ok(A.W.cashuIdName(4, '  Bob\u0007 at the market ') === 'Bob at the market' && A.W.cashuIdList().find((x) => x.index === 4).name === 'Bob at the market',
      '8: KEEP or RENAME names it, cleaned');
    let empty = '';
    try { A.W.cashuIdName(4, '   '); } catch (e) { empty = String(e.message); }
    ok(/name first/.test(empty), '8: an empty name is refused');
    A.W.cashuIdName(1, 'Tip jar');
    const listed = A.W.cashuIdList();
    ok(listed.map((x) => x.index).join(',') === '4,3,2,1,0' && listed.every((x) => x.created > 0) && listed.find((x) => x.index === 2).name === 'Ecash ID 2'
      && listed.find((x) => x.index === 1).name === 'Tip jar',
      '8: MY IDS lists every ID made on this phone, newest first, named or not, each with when it was made', JSON.stringify(listed.map((x) => [x.index, x.name])));
    // A pays B naming no ID. Bob paid ID 4, which says Bob holds it, not that this phone gave it to him
    relay = [];
    await A.W.connect(MINT, { remember: true });
    await A.W.claim((await A.W.invoice(200, '')).hash);
    relay = [];
    await A.W.cashuIdPay(bMine.text, 3);
    const out0 = JSON.parse((relay[0] || {}).body || '{}');
    ok(!!out0.token && !('from' in out0) && !('tag' in out0), '8: A pays Bob naming no ID, though Bob paid ID 4: no ID is named for Bob, and a payment does not say whom an ID was given to', JSON.stringify(Object.keys(out0)));
    const bGot0 = await B.W._cashuIdArrived(relay[0].body, 0);
    ok(bGot0 === 'taken' && ((B.store('foxy.cashu.log', []) || []).filter((e) => e.dir === 'in')[0] || {}).memo === 'From an Ecash ID', '8: and Bob\'s phone takes it, From an Ecash ID', bGot0);
    // the keeper names ID 4 for Bob: paid as ID 4 from then on
    A.W.cashuIdName(4, 'Bob');
    relay = [];
    await A.W.cashuIdPay(bMine.text, 3);
    const out = JSON.parse((relay[0] || {}).body || '{}');
    ok(out.from === id4.id && /^[0-9a-f]{64}$/.test(out.tag || ''), '8: named Bob, his contact\'s name, ID 4 is the one A pays Bob as, with its tag', String(out.from).slice(0, 12));
    const bGot = await B.W._cashuIdArrived(relay[0].body, 0);
    const bLog = (B.store('foxy.cashu.log', []) || []).filter((e) => e.dir === 'in')[0] || {};
    ok(bGot === 'taken' && bLog.memo === 'From Alice', '8: and Bob\'s phone names it as its own contact for that ID: From Alice', bGot + ' ' + bLog.memo);
    A.W.cashuIdName(4, 'Bob at the market');
    // a contact never proved on any ID, and none named for them: paid naming no ID
    relay = [];
    const third = await page('letter advice cage absurd amount doctor acoustic avoid letter advice cage above');
    const cMine = await third.W.cashuIdMine();
    await A.W.cashuIdAdd(cMine.text, 'Carol');
    await A.W.cashuIdPay(cMine.text, 2);
    ok(!('from' in JSON.parse(relay[0].body)) && !('tag' in JSON.parse(relay[0].body)), '8: a contact with no ID named for them is paid naming no ID');
    const own = await A.W.cashuIdCheck(id4.text);
    ok(own.own === true, '8: a pasted copy of one of this phone\'s IDs is its own');
  }

  /* ---- 9 the list copy, and a restore that reads it back ------------------------------------------------------------ */
  {
    unmarkPaid(A);
    const S = A.store('foxy.cid.ids', {});
    S.copyAt = Date.now() - 1;
    A.put('foxy.cid.ids', S);
    relay = [];
    await A.W.cashuIdCopies();
    const rec = A.W._cashuIdNprofile(cashuIdKeys(seedA).recovery);
    const lm = relay.find((x) => x.target === rec && /foxy-cashu-ids/.test(x.body));
    const list = lm ? JSON.parse(lm.body) : {};
    ok(!!lm && list.type === 'foxy-cashu-ids' && list.next === S.next && /^[0-9a-f]{64}$/.test(list.tag), '9: the list copy goes to this seed\'s recovery key', relay.map((x) => x.target.slice(0, 16)).join(','));
    ok(JSON.stringify(list.ids.find((x) => x[0] === 1)) === '[1,"Tip jar"]' && JSON.stringify(list.ids.find((x) => x[0] === 4)) === '[4,"Bob at the market"]'
      && !list.ids.some((x) => x[0] === 2), '9: with the named and paid IDs, and nothing else', JSON.stringify(list.ids));
    // (its filler, a run of zeros since EID-P4, is no key)
    ok(!/[0-9a-f]{66}/.test(lm.body.replace(list.tag, '').replace(list.pad || '', '')), '9: and no key');
    const nextAt = Number(A.store('foxy.cid.ids', {}).copyAt) || 0;
    ok(!!A.store('foxy.cid.ids', {}).copiedAt && nextAt >= (utcDay() + 1) * DAY_MS && nextAt < (utcDay() + 2) * DAY_MS, '9: marked sent, the next one set for a moment of the next UTC day', String(nextAt));
    relay = [];
    await A.W.cashuIdCopies();
    ok(!relay.length, '9: not sent again before that moment');
    // a restore that reads it back
    const R2 = page(OTHER_WORDS);
    await R2.W.seedReady();
    R2.phone.hooks.enter = () => PHONE_WORDS;
    await R2.W.adoptScan([], { candidate: await R2.W.enterSeedNative() });
    await until(() => !!R2.store('foxy.cid.ids', null), 3000);
    ok((await R2.W._cashuIdCopy(lm.body)) === 'rebuilt', '9: a restored phone reads the list back');
    const back = R2.W.cashuIdList();
    ok(back.some((x) => x.index === 1 && x.name === 'Tip jar') && back.some((x) => x.index === 4 && x.name === 'Bob at the market'),
      '9: the names come back on their indexes', JSON.stringify(back.map((x) => [x.index, x.name])));
    ok(R2.store('foxy.cid.ids', {}).next === list.next + 1000, '9: and the depth is a thousand past the copy\'s count', String(R2.store('foxy.cid.ids', {}).next));
    ok(back.some((x) => x.index === 0 && x.created === 0) && !(R2.store('foxy.cid.ids', {}).rows || {})[0], '9: and MY IDS holds ID 0, with no row of its own and no time on file', JSON.stringify(back.map((x) => x.index)));
    // a row the copy brought back at `next - 1` is paid or named, never an unpaid one to show again: a visit makes a new ID
    {
      const st9 = R2.store('foxy.cid.ids', {});
      const saved = JSON.stringify(st9);
      R2.put('foxy.cid.ids', Object.assign({}, st9, { next: 5 }));
      const r4 = (R2.store('foxy.cid.ids', {}).rows || {})[4] || {};
      const v9 = await R2.W.cashuIdNext();
      ok(!!r4.p && v9.index === 5 && !v9.again, '9: a list copy\'s row at the last index (ID 4, Bob at the market) is not shown again: the visit makes ID 5', JSON.stringify([r4, v9.index, v9.again]));
      R2.put('foxy.cid.ids', JSON.parse(saved));
    }
    const forge = (change) => JSON.stringify(Object.assign({}, list, change));
    const F = [];
    F.push(await R2.W._cashuIdCopy(forge({ next: 900000 })));
    F.push(await R2.W._cashuIdCopy(forge({ ids: [[1, 'Mallory']] })));
    F.push(await R2.W._cashuIdCopy(forge({ tag: '00'.repeat(32) })));
    F.push(await R2.W._cashuIdCopy(forge({ ids: [[5000, 'x']] })));
    F.push(await R2.W._cashuIdCopy(forge({ at: list.at + 1 })));
    // another seed's own list
    const bs = B.store('foxy.cid.ids', {});
    B.W.cashuIdName(0, 'Me');
    const bs2 = B.store('foxy.cid.ids', {}); bs2.copyAt = Date.now() - 1; B.put('foxy.cid.ids', bs2);
    relay = [];
    await B.W.cashuIdCopies();
    const bList = relay.find((x) => /foxy-cashu-ids/.test(x.body));
    F.push(bList ? await R2.W._cashuIdCopy(bList.body) : 'none');
    ok(F.every((x) => x === 'refused') && R2.store('foxy.cid.ids', {}).next === list.next + 1000 && !R2.W.cashuIdList().some((x) => x.name === 'Mallory' || x.name === 'Me'),
      '9: a list copy changed (its count, a name, its tag, an index past it, when it was made) or another seed\'s is refused', F.join(',') + ' ' + JSON.stringify(bs).slice(0, 20));
    // where no name came back: "Ecash ID 7", once paid, to be renamed
    const id7 = await R2.W.cashuIdMine(7);
    await B.W.cashuIdAdd(id7.text, 'A7');
    relay = [];
    await R2.W.connect(MINT, { remember: true });
    await B.W.cashuIdPay(id7.text, 4);
    ok((await R2.W._cashuIdArrived(relay[0].body, 7)) === 'taken' && R2.W.cashuIdList().some((x) => x.index === 7 && x.name === 'Ecash ID 7'),
      '9: an ID whose name did not come back is listed as "Ecash ID 7" once paid');
    ok(R2.W.cashuIdName(7, 'Market') === 'Market' && R2.W.cashuIdList().some((x) => x.index === 7 && x.name === 'Market'), '9: to be renamed');
  }

  /* ---- 10 what a listen costs -------------------------------------------------------------------------------------- */
  {
    const today = 20770;
    const one = costOf(packed([[0, today]], today));
    const oneAway = costOf(packed([[0, today - 32]], today));
    ok(one.reqs === 11 && oneAway.reqs === 11 && one.bytes === oneAway.bytes, '10: one ID alone is today\'s eleven REQs, home or back from a month away', JSON.stringify([one, oneAway]));
    // FoxyTests/CashuIDTests.swift holds CashuID.listenAsks to these same counts
    const pins = [
      [[[0, today]], 11],
      [[[0, today - 32]], 11],
      [Array.from({ length: 5 }, (_, k) => [k, today]), 12],
      [Array.from({ length: 50 }, (_, k) => [k, today]), 42],
      [Array.from({ length: 50 }, (_, k) => [k, today - 32]), 11 * 64],
    ];
    ok(pins.every(([ids, n]) => packed(ids, today).length === n), '10: the packing pins FoxyTests holds (11, 11, 12, 42, 704 REQs)', pins.map(([ids]) => packed(ids, today).length).join(','));
    const lines = [];
    const fmt = (c) => c.reqs + ' REQs, ' + c.real + ' real keys, ' + (c.bytes / 1024).toFixed(0) + ' kB';
    // steady state: opened four times a day; a visit a day for the IDs made in the last week
    const scenario = (n, label, ids) => { const c = costOf(packed(ids, today)); lines.push(label + ': ' + fmt(c)); return c; };
    scenario(1, '1 ID, any listen', [[0, today]]);
    scenario(50, '50 IDs, a listen later the same day', Array.from({ length: 50 }, (_, k) => [k, today]));
    scenario(50, '50 IDs, back after three days', Array.from({ length: 50 }, (_, k) => [k, today - 2]));
    // 200: 28 hot (a visit a day for a week, ID 0), 92 quiet (asked at the first listen of a day), 80 dormant (a seventh each day, seven days each)
    const hot200 = Array.from({ length: 28 }, (_, k) => [k, today]);
    const quiet200 = Array.from({ length: 92 }, (_, k) => [28 + k, today]);
    const dorm200 = Array.from({ length: 12 }, (_, k) => [120 + k, today - 6]);
    scenario(200, '200 IDs, a later listen (hot only)', hot200);
    scenario(200, '200 IDs, the first listen of a day (hot, quiet, a seventh of the dormant)', [].concat(dorm200, quiet200, hot200));
    // 1,000 after a restore: ID 0 and a few paid hot; a seventh of the rest a day, the whole window the first week, seven days after
    const hot1k = Array.from({ length: 6 }, (_, k) => [k, today]);
    scenario(1000, '1,000 IDs, a later listen (hot only)', hot1k);
    scenario(1000, '1,000 IDs, a first listen of a day in the first week after a restore (143 whole windows)', [].concat(Array.from({ length: 143 }, (_, k) => [100 + k, today - 32]), hot1k));
    scenario(1000, '1,000 IDs, a first listen of a day after that (143 dormant, seven days each)', [].concat(Array.from({ length: 143 }, (_, k) => [100 + k, today - 6]), hot1k));
    console.log('\n      what one listen costs (48 keys a REQ, about 3.3 kB each; at most 16 open at once):\n      ' + lines.join('\n      ') + '\n');
    ok(lines.length === 8, '10: the cost table is counted from the packing rule');
  }

  /* ---- 11 what each ID received --------------------------------------------------------------------------------- */
  {
    const got = () => R.W.cashuIdReceived();
    const counts = () => { const g = got(); return Object.keys(g).sort((a, b) => a - b).map((k) => k + ':' + g[k].length).join(','); };
    const logOf = () => R.store('foxy.cashu.log', []);
    ok(counts() === '0:1,1:1,2:1,49:1,50:1,51:1,999:1', '11: each ID paid once is counted once: ID 2 by the stamped delivery, none for the delivery refused in ID 3\'s box, none for a delivery read again', counts());
    const ins = logOf().filter((e) => e.dir === 'in' && e.cid === 'in');
    ok(ins.length === 7 && ins.every((e) => Number.isInteger(e.cidIx)) && ins.map((e) => e.cidIx).sort((a, b) => a - b).join(',') === '0,1,2,49,50,51,999',
      '11: every receive\'s HISTORY row names the ID it came to', ins.map((e) => e.cidIx).join(','));
    // the same rows, by the rule the ID's own HISTORY shows by
    const g = got();
    ok(Object.keys(g).every((k) => g[k].length === logOf().filter((e) => R.W.cashuIdRowIndex(e) === Number(k)).length
      && g[k].every((e) => logOf().indexOf(e) < 0 || true)) && g[999][0].sats === 5 && g[2][0].sats === 7,
      '11: what MY IDS counts is what that ID\'s HISTORY shows, amounts as filed');
    // two IDs paid in one open
    const pay = async (k, n) => { const idk = await R.W.cashuIdMine(k); await B.W.cashuIdAdd(idk.text, 'A' + k); relay = []; await B.W.cashuIdPay(idk.text, n); return relay[0]; };
    const m5 = await pay(5, 11);
    const m6 = await pay(6, 13);
    const both = [await R.W._cashuIdArrived(m5.body, 5), await R.W._cashuIdArrived(m6.body, 6)];
    ok(both.join(',') === 'taken,taken' && got()[5].length === 1 && got()[6].length === 1 && got()[5][0].sats === 11 && got()[6][0].sats === 13,
      '11: two IDs paid in one open: each its own row, each counted on its own', both.join(','));
    ok((await R.W._cashuIdArrived(m5.body, 5)) === 'seen' && (await R.W._cashuIdArrived(m5.body, 6)) === 'seen' && got()[5].length === 1 && got()[6].length === 1,
      '11: the same delivery arriving twice, on its own ID or another, is counted once');
    R.W.cashuIdName(5, 'Market');
    ok(got()[5].length === 1 && got()[5][0].sats === 11 && R.W.cashuIdList().find((x) => x.index === 5).name === 'Market', '11: a rename changes nothing that was counted');
    // a delivery waiting for its receiver at a mint this phone does not use: no row, so nothing counted
    const m7 = await pay(7, 17);
    R.put('foxy.cid.offers', [{ key: 'cid:waits', body: R.W._cashuIdStamp(m7.body, 7), at: Date.now(), mint: 'https://x.test', drop: Date.now() + 10 * DAY_MS }]);
    ok(!got()[7] && R.W.cashuIdWaiting().length === 1, '11: a delivery still waiting is not counted');
    ok((await R.W._cashuIdArrived(m7.body, 8)) === 'refused' && !got()[8] && !got()[7], '11: nor a refused one, on either ID');
    R.put('foxy.cid.offers', []);
    // the rule itself, on rows of every kind
    const IX = (e) => R.W.cashuIdRowIndex(Object.assign({ dir: 'in', settled: true, state: 'success', sats: 5 }, e));
    const T = [
      [{ cid: 'in', cidIx: 4 }, 4, 'a receive that names its ID'],
      [{ cid: 'bare', cidIx: 3 }, 3, 'one taken by the ID key itself'],
      [{ cid: 'in', memo: 'From Bob' }, 0, 'one filed before there were several: ID 0'],
      [{ cid: 'bare', memo: 'From Bob' }, 0, 'the same for the ID key itself'],
      [{ cid: 'in', cidIx: 4, memo: 'From Bob, sent back' }, 4, 'one sent back after: still received'],
      [{ cid: 'in', cidHome: true, memo: 'From Bob, came home from m.test, fee 2 sats' }, -1, 'the walk home of one brought home'],
      [{ cid: 'in', cidHome: true, memo: 'From Bob' }, -1, 'the walk home marked as such, whatever its words'],
      [{ cid: 'in', memo: 'From Bob, came home from m.test as 2 sats, fee $0.01' }, -1, 'the same, filed before there were several'],
      [{ cid: 'in', memo: 'From Bob, brought home' }, 0, 'its row at the other mint, before there were several'],
      [{ cid: 'any' }, -1, 'an ANY WALLET request'],
      [{ cid: 'back', memo: 'Came back: Bob did not collect it' }, -1, 'money that came back'],
      [{ cid: 'out', dir: 'out' }, -1, 'a payment out'],
      [{ cid: 'in', cidIx: 4, state: 'failed' }, -1, 'a failed row'],
      [{ cid: 'in', cidIx: 4, settled: false }, -1, 'a row not settled'],
      [{}, -1, 'any other receive'],
      [{ cid: 'in', cidIx: -2 }, -1, 'an index that is not one'],
      [{ cid: 'in', cidIx: '4' }, -1, 'an index as text'],
    ];
    const bad = T.filter(([e, want]) => IX(e) !== want).map((x) => x[2] + ' gave ' + IX(x[0]));
    ok(bad.length === 0 && R.W.cashuIdRowIndex(null) === -1, '11: the one rule: ' + T.map((x) => x[2] + ' ' + x[1]).join('; '), bad.join(' | '));
    // an index only HISTORY knows of (its row on this phone gone, its receive still filed) is listed, so its money is findable
    const L = R.store('foxy.cashu.log', []);
    L.unshift({ dir: 'in', settled: true, state: 'success', cid: 'in', cidIx: 300, sats: 3, memo: 'From an Ecash ID', hash: 'only-history', at: Math.floor(Date.now() / 1000) });
    R.put('foxy.cashu.log', L);
    ok(R.W.cashuIdList().some((x) => x.index === 300 && x.created === 0) && R.W.cashuIdReceived()[300].length === 1, '11: an ID only HISTORY names is listed with what it received');
    R.put('foxy.cashu.log', L.slice(1));
    // the list after all that: what the restored phone learned of, newest first
    ok(R.W.cashuIdList().map((x) => x.index).join(',') === '1000,999,51,50,49,6,5,2,1,0', '11: MY IDS on the restored phone: the ID it made and every ID paid or named', R.W.cashuIdList().map((x) => x.index).join(','));
  }

  /* ---- 12 the name is only words -------------------------------------------------------------------------------------- */
  {
    // every domain tag and type the page and the phone hash or file with: Build 26's, and the list copy's two (this phone's own)
    const read = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((t, d) => t + (d.isDirectory() ? read(path.join(dir, d.name))
      : /\.(js|swift)$/.test(d.name) ? fs.readFileSync(path.join(dir, d.name), 'utf8') : ''), '');
    const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'wallet', '08e-cashu-id.js'), 'utf8');
    const all = read(path.join(__dirname, '..', 'build', 'wallet')) + read(path.join(__dirname, '..', 'Foxy'));
    // every domain tag and type the page and the phone hash or file with: Build 26's, the list copy's two, and Build 35's copy-mark tag
    const tags = [...new Set(all.match(/foxy-cashu-[a-z0-9-]+/g) || [])].sort().join(',');
    ok(tags === 'foxy-cashu-id,foxy-cashu-id-any-v1,foxy-cashu-id-bind-v1,foxy-cashu-id-copy,foxy-cashu-id-copy-v1,foxy-cashu-id-drop-v1,foxy-cashu-id-e-v1,foxy-cashu-id-from-v1,foxy-cashu-ids,foxy-cashu-ids-v1',
      '12: every tag and type the ID\'s keys, payments and copies are made with is what Build 26 makes them with', tags);
    ok(/var CID_PREFIX = 'ecashid1';/.test(src) && /var CID_PREFIX_OLD = 'foxyid1';/.test(src) && ID0.indexOf('ecashid1') === 0 && (await A.W.cashuIdMine(0)).text === ID0,
      '12: the prefix and ID 0, byte for byte');
    const old0 = A.W.cashuIdDecode(ID0_OLD), new0 = A.W.cashuIdDecode(ID0);
    ok(!!old0 && !!new0 && old0.id === new0.id && old0.nostr === new0.nostr, '12: ID 0 as Build 27 and before wrote it (foxyid1) is read as the same ID');
    const idB = await B.W.cashuIdMine();
    relay = [];
    await A.W.cashuIdPay(idB.text, 2);
    const wire = String((relay[0] || {}).body || '');
    ok(wire.length > 0 && !/Ecash ID|Cashu ID|ECASH ID|CASHU ID/.test(wire), '12: a payment on the wire carries no name of the ID, so a phone on either build reads it', wire.slice(0, 60));
    ok((await B.W._cashuIdArrived(wire, 0)) === 'taken', '12: and it is taken as before');
  }


  /* ---- 13 the ID a payment names as its payer ------------------------------------------------------------------------ */
  {
    const B39 = A.window.FoxyBip39;
    const fresh = () => B39.generateMnemonic(B39.wordlist, 128);
    const lastIn = (ctx) => ((ctx.store('foxy.cashu.log', []) || []).filter((e) => e.dir === 'in')[0] || {});
    const P = page(fresh());                         // the keeper
    const Q = page(fresh());                         // Bob, at the keeper's mint
    const R = page(fresh());                         // Carol, at a mint the keeper does not use
    await P.W.connect(MINT, { remember: true });
    await P.W.claim((await P.W.invoice(4000, '')).hash);
    await Q.W.connect(MINT, { remember: true });
    await Q.W.claim((await Q.W.invoice(4000, '')).hash);
    await R.W.connect(OTHER, { remember: true });
    await R.W.claim((await R.W.invoice(3000, '')).hash);
    const p0 = await visitNew(P);
    const pB = await visitNew(P);              // given to Bob
    const jar = await visitNew(P);             // a tip jar, shown to anyone
    const pC = await visitNew(P);              // given to Carol
    P.W.cashuIdName(jar.index, 'Tip jar');
    ok([p0, pB, jar, pC].map((x) => x.index).join(',') === '0,1,2,3', '13: the keeper has shown four IDs');
    const qMine = await Q.W.cashuIdMine();
    await Q.W.cashuIdShown();
    const rMine = await R.W.cashuIdMine();
    await R.W.cashuIdShown();
    await P.W.cashuIdAdd(qMine.text, 'Bob');
    await P.W.cashuIdAdd(rMine.text, 'Carol');
    await Q.W.cashuIdAdd(pB.text, 'Alice');
    await Q.W.cashuIdAdd(jar.text, 'Mystery jar');
    await R.W.cashuIdAdd(pC.text, 'Alice');
    await R.W.cashuIdAdd(jar.text, 'Mystery jar');
    // Bob names his first ID for the jar, as the jar is named in his contacts, so his tip names him
    await visitNew(Q);
    Q.W.cashuIdName(0, 'Mystery jar');
    const payOut = async (from, to, n) => { relay = []; await from.W.cashuIdPay(to.text, n); return relay[0] ? JSON.parse(relay[0].body) : {}; };

    // Bob tips the jar, naming himself: taken, and noted beside the jar
    relay = [];
    await Q.W.cashuIdPay(jar.text, 1);
    const tip = await P.W._cashuIdArrived(relay[0].body, jar.index);
    const jarRow = () => P.W.cashuIdList().find((x) => x.index === jar.index) || {};
    ok(tip === 'taken' && jarRow().from === 'Bob', '13: Bob tips the jar; it is taken and noted as paid by Bob', tip + ' ' + jarRow().from);
    // no ID named for Bob: the keeper's payment names no ID, never the jar he paid nor ID 0
    let w = await payOut(P, qMine, 3);
    ok(!!w.token && !('from' in w) && !('tag' in w), '13: the keeper pays Bob naming no ID, not the jar Bob paid', String(w.from).slice(0, 12) + ' jar ' + jar.id.slice(0, 12));
    // the keeper names Bob's ID with Bob's contact name (in any case): paid as that ID, which Bob reads as Alice
    P.W.cashuIdName(pB.index, ' bob ');
    w = await payOut(P, qMine, 3);
    ok(w.from === pB.id, '13: the ID named for Bob, his contact\'s name in any case, is the one the keeper pays him as', String(w.from).slice(0, 12));
    const qGot = await Q.W._cashuIdArrived(relay[0].body, 0);
    ok(qGot === 'taken' && lastIn(Q).memo === 'From Alice', '13: and Bob\'s phone reads From Alice, never From Mystery jar', qGot + ' ' + lastIn(Q).memo);

    // Carol pays the jar at a mint the keeper does not use: it only waits, and nothing is noted for Carol
    relay = [];
    await R.W.cashuIdPay(jar.text, 2);
    const b0 = await balance(P);
    const st = await P.W._cashuIdArrived(relay[0].body, jar.index);
    ok(st === 'waiting' && (await balance(P)) === b0 && jarRow().from === 'Bob', '13: Carol pays the jar at another mint: it waits, nothing is taken, and the jar is not noted as Carol\'s', st + ' ' + jarRow().from);
    w = await payOut(P, rMine, 3);
    ok(!!w.token && !('from' in w), '13: the keeper pays Carol naming no ID, not the jar', String(w.from).slice(0, 12));
    P.W.cashuIdName(pC.index, 'Carol');
    w = await payOut(P, rMine, 3);
    ok(w.from === pC.id, '13: once the ID given to Carol is named Carol, she is paid as it', String(w.from).slice(0, 12));
    // two IDs with that name: no guess, ID 0
    const pC2 = await visitNew(P);
    P.W.cashuIdName(pC2.index, 'CAROL');
    w = await payOut(P, rMine, 3);
    ok(!!w.token && !('from' in w) && !('tag' in w), '13: two IDs named Carol: no guess, paid naming no ID', String(w.from).slice(0, 12));
    // two contacts with that name: no guess, ID 0
    const S2 = page(fresh());
    const s2 = await S2.W.cashuIdMine();
    await P.W.cashuIdAdd(s2.text, 'Bob');
    w = await payOut(P, qMine, 3);
    ok(!!w.token && !('from' in w) && !('tag' in w), '13: two contacts named Bob: no guess, paid naming no ID', String(w.from).slice(0, 12));
    // a contact kept with no name is "Ecash ID", and no ID is that contact's by that word
    const S3 = page(fresh());
    const s3 = await S3.W.cashuIdMine();
    await P.W.cashuIdAdd(s3.text, '');
    const pF = await visitNew(P);
    P.W.cashuIdName(pF.index, 'Ecash ID');
    w = await payOut(P, s3, 3);
    ok(!!w.token && !('from' in w) && !('tag' in w), '13: a contact with no name of its own is paid naming no ID, even with an ID named Ecash ID', String(w.from).slice(0, 12));
    // ID 0 itself named for a contact: paid as ID 0, with its tag
    P.W.cashuIdName(p0.index, 'Carol');
    P.W.cashuIdName(pC.index, 'Carol at work');
    P.W.cashuIdName(pC2.index, 'Carol at home');
    w = await payOut(P, rMine, 3);
    ok(w.from === p0.id && /^[0-9a-f]{64}$/.test(w.tag || ''), '13: ID 0 named for Carol: paid as ID 0, with its tag', String(w.from).slice(0, 12));
    // a named ID still names nobody until this phone's ID is in use (`foxy.cid.shown`)
    const shownAt = P.storage.getItem('foxy.cid.shown');
    P.storage.removeItem('foxy.cid.shown');
    w = await payOut(P, rMine, 3);
    P.storage.setItem('foxy.cid.shown', shownAt);
    ok(!!w.token && !('from' in w) && !('tag' in w), '13: ID 0 named for Carol, but no ID in use on this phone: paid naming no ID', String(w.from).slice(0, 12));
  }

  /* ---- 14 the copies to the recovery key: one clock -------------------------------------------------------------- */
  {
    const B39 = A.window.FoxyBip39;
    const words = B39.generateMnemonic(B39.wordlist, 128);
    const K = page(words);
    const Q = page(B39.generateMnemonic(B39.wordlist, 128));
    await K.W.connect(MINT, { remember: true });
    await K.W.claim((await K.W.invoice(3000, '')).hash);
    await Q.W.connect(MINT, { remember: true });
    await Q.W.claim((await Q.W.invoice(3000, '')).hash);
    const qMine = await Q.W.cashuIdMine();
    await Q.W.cashuIdShown();
    const rec = K.W._cashuIdNprofile(cashuIdKeys(seedOf(words)).recovery);
    const toRec = () => relay.filter((x) => x.target === rec);
    const clock = () => Number(K.store('foxy.cid.ids', {}).copyAt) || 0;
    const due = () => { const s = K.store('foxy.cid.ids', {}); s.copyAt = Date.now() - 1; K.put('foxy.cid.ids', s); };
    const tomorrow = (t) => t >= (utcDay() + 1) * DAY_MS && t < (utcDay() + 2) * DAY_MS;
    const k0 = await visitNew(K);
    const k1 = await visitNew(K);
    due();
    relay = [];
    await K.W.cashuIdCopies();
    ok(toRec().length === 1 && /foxy-cashu-ids/.test(toRec()[0].body), '14: at the clock\'s moment the list copy goes', String(toRec().length));
    const at = clock();
    ok(tomorrow(at), '14: and the next moment is set in the next UTC day', String(at - Date.now()));
    // a visit, a name, a first payment heard on a fresh ID, a payment out: none moves the moment
    const k2 = await visitNew(K);
    const moved = [];
    moved.push(clock());
    K.W.cashuIdName(k1.index, 'Shop');
    moved.push(clock());
    await Q.W.cashuIdAdd(k2.text, 'K2');
    relay = [];
    await Q.W.cashuIdPay(k2.text, 5);
    ok((await K.W._cashuIdArrived(relay[0].body, k2.index)) === 'taken', '14: a first payment to a fresh ID is taken');
    moved.push(clock());
    await K.W.cashuIdAdd(qMine.text, 'Quinn');
    relay = [];
    const paid = await K.W.cashuIdPay(qMine.text, 4);
    moved.push(clock());
    const row = K.W.cashuIdOutbox().find((r) => r.id === paid.row) || {};
    ok(moved.every((x) => x === at), '14: a visit, a name, a first payment heard and a payment out leave the moment where it was', JSON.stringify(moved.map((x) => x - at)));
    ok(paid.sent && !row.copiedAt && toRec().length === 0, '14: the payment out went, and no copy with it');
    await K.W.cashuIdCopies();
    ok(toRec().length === 0 && !(K.W.cashuIdOutbox().find((r) => r.id === paid.row) || {}).copiedAt, '14: nor before the moment');
    // the moment: the payment's copy goes with the list copy
    due();
    relay = [];
    await K.W.cashuIdCopies();
    const kinds = toRec().map((x) => JSON.parse(x.body).type).sort().join(',');
    ok(kinds === 'foxy-cashu-id-copy,foxy-cashu-ids', '14: at the moment the payment\'s copy and the list copy go, to the recovery key', kinds);
    ok(!!(K.W.cashuIdOutbox().find((r) => r.id === paid.row) || {}).copiedAt && tomorrow(clock()), '14: the row is marked, and the next moment is the next UTC day\'s');
    // whether or not anything changed: the list copy goes again at the next moment
    due();
    relay = [];
    await K.W.cashuIdCopies();
    ok(toRec().length === 1 && /foxy-cashu-ids/.test(toRec()[0].body), '14: with nothing changed, the list copy goes again at the next moment', String(toRec().length));
    // each moment a random one of its day
    const moments = [];
    for (let i = 0; i < 30; i++) { due(); await K.W.cashuIdCopies(); moments.push(clock()); }
    ok(moments.every(tomorrow) && new Set(moments.map((x) => Math.floor(x / 1000))).size > 25, '14: each moment a random second of the next UTC day', JSON.stringify(moments.slice(0, 3).map((x) => x - (utcDay() + 1) * DAY_MS)));
    // a send no relay takes: tried again one to thirty minutes on, nothing marked
    due();
    relayDown = true;
    const t0 = Date.now();
    await K.W.cashuIdCopies();
    relayDown = false;
    const retry = clock() - t0;
    ok(retry >= 60000 - 50 && retry <= 30 * 60000 + 50, '14: a send no relay took is tried again one to thirty minutes on', String(retry));
    // a restore: a thousand past the newest count it reads, and the newest copy's names
    due();
    relay = [];
    await K.W.cashuIdCopies();
    const older = toRec().find((x) => /foxy-cashu-ids/.test(x.body));
    const k3 = await visitNew(K);
    K.W.cashuIdName(k1.index, 'Market stall');
    K.W.cashuIdName(k3.index, 'Club');
    await new Promise((r) => setTimeout(r, 5));
    due();
    relay = [];
    await K.W.cashuIdCopies();
    const newer = toRec().find((x) => /foxy-cashu-ids/.test(x.body));
    const nNext = JSON.parse(newer.body).next;
    ok(!!older && !!newer && nNext === k3.index + 1, '14: two list copies, the second after a visit and two names');
    const names = async (first, second) => {
      // (Build 26 reads only foxyid1 strings: the payer's ID is handed to it in that form, the body after the prefix the same)
    const X = page(B39.generateMnemonic(B39.wordlist, 128));
      await X.W.seedReady();
      X.phone.hooks.enter = () => words;
      await X.W.adoptScan([], { candidate: await X.W.enterSeedNative() });
      await until(() => !!X.store('foxy.cid.ids', null), 3000);
      const a = await X.W._cashuIdCopy(first.body);
      const b = await X.W._cashuIdCopy(second.body);
      const l = X.W.cashuIdList();
      return { a, b, next: X.store('foxy.cid.ids', {}).next, k1: (l.find((x) => x.index === k1.index) || {}).name, k3: (l.find((x) => x.index === k3.index) || {}).name, X };
    };
    const n1 = await names(older, newer);
    const n2 = await names(newer, older);
    ok(n1.a === 'rebuilt' && n1.b === 'rebuilt' && n1.k1 === 'Market stall' && n1.k3 === 'Club' && n2.k1 === 'Market stall' && n2.k3 === 'Club',
      '14: a restore reading both copies, in either order, keeps the newer one\'s names', JSON.stringify([n1.k1, n1.k3, n2.k1, n2.k3]));
    ok(n1.next === nNext + 1000 && n2.next === nNext + 1000, '14: and listens a thousand past the newest count', n1.next + ',' + n2.next + ' / ' + nNext);
    n2.X.W.cashuIdName(k1.index, 'Mine now');
    ok((await n2.X.W._cashuIdCopy(newer.body)) === 'rebuilt' && n2.X.W.cashuIdList().find((x) => x.index === k1.index).name === 'Mine now',
      '14: a name given on the restored phone stays over any copy');
    const n3 = await names(older, older);
    n3.X.W.cashuIdName(k1.index, 'Mine now');
    ok((await n3.X.W._cashuIdCopy(newer.body)) === 'rebuilt' && n3.X.W.cashuIdList().find((x) => x.index === k1.index).name === 'Mine now',
      '14: even over a copy newer than the one its old name came from');
  }

  /* ---- 15 a receiver on Build 26 ------------------------------------------------------------------------------------- */
  {
    const B39 = A.window.FoxyBip39;
    const rWords = B39.generateMnemonic(B39.wordlist, 128);
    // the receiver's one ID, as Build 26 shows it: ID 0 of its words, byte for byte (12)
    const rId = await page(rWords).W.cashuIdMine(0);
    const X = page(B39.generateMnemonic(B39.wordlist, 128));
    await X.W.connect(MINT, { remember: true });
    await X.W.claim((await X.W.invoice(300, '')).hash);
    const xId = await visitNew(X);
    await X.W.cashuIdAdd(rId.text, 'Rita');
    relay = [];
    await X.W.cashuIdPay(rId.text, 5);
    const none = (relay[0] || {}).body || '';
    X.W.cashuIdName(xId.index, 'Rita');
    relay = [];
    await X.W.cashuIdPay(rId.text, 6);
    const named = (relay[0] || {}).body || '';
    ok(!!none && !('from' in JSON.parse(none)) && JSON.parse(named).from === xId.id, '15: one payment naming no ID, one naming the ID kept for Rita');
    let wallet26 = process.env.FOXY_BUILD26_WALLET || '';
    let made = '';
    if (!wallet26) {
      try {
        const text = execFileSync('git', ['show', '34b338a6:Web/foxy-wallet.js'], { cwd: path.join(__dirname, '..'), maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
        made = path.join(require('os').tmpdir(), 'ecash-ids-build26-' + process.pid + '.js');
        fs.writeFileSync(made, text);
        wallet26 = made;
      } catch (e) { wallet26 = ''; }
    }
    if (!wallet26) {
      ok(false, '15: Build 26\'s wallet is not here: set FOXY_BUILD26_WALLET, or run in a clone that has commit 34b338a6');
    } else {
      const job = path.join(require('os').tmpdir(), 'ecash-ids-b26-job-' + process.pid + '.json');
      const out = job.replace(/job/, 'out');
      fs.writeFileSync(job, JSON.stringify({ words: rWords, out, contacts: [['foxyid1' + (await X.W.cashuIdMine(xId.index)).text.slice('ecashid1'.length), 'Xavier']], bodies: [none, named] }));
      let got = null;
      try {
        execFileSync(process.execPath, [__filename, '--build26', job], { env: Object.assign({}, process.env, { FOXY_WALLET_JS: wallet26, FOXY_STORE_MODE: '0' }),
          stdio: ['ignore', 'ignore', 'ignore'], timeout: 120000 });
        got = JSON.parse(fs.readFileSync(out, 'utf8'));
      } catch (e) { got = { error: String(e && e.message).slice(0, 160) }; }
      [job, out, made].forEach((f) => { if (f) { try { fs.unlinkSync(f); } catch (e) {} } });
      const g = Array.isArray(got) ? got : [];
      ok(g.length === 2 && g[0].state === 'taken' && g[0].got === 5 && g[0].memo === 'From a Cashu ID',
        '15: Build 26 takes a payment that names no ID: From a Cashu ID', JSON.stringify(got));
      ok(g.length === 2 && g[1].state === 'taken' && g[1].got === 6 && g[1].memo === 'From Xavier',
        '15: and one that names the ID it keeps as a contact: From Xavier', JSON.stringify(got));
    }
  }

  /* ---- 16 the first ID is the build before's one ID -------------------------------------------------------------- */
  {
    const B39 = A.window.FoxyBip39;
    const sets = [PHONE_WORDS, OTHER_WORDS, B39.generateMnemonic(B39.wordlist, 128)];
    let before = process.env.FOXY_MAIN_WALLET || '';
    let made = '';
    if (!before) {
      try {
        const text = execFileSync('git', ['show', 'c113b3b9:Web/foxy-wallet.js'], { cwd: path.join(__dirname, '..'), maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
        made = path.join(require('os').tmpdir(), 'ecash-ids-main-' + process.pid + '.js');
        fs.writeFileSync(made, text);
        before = made;
      } catch (e) { before = ''; }
    }
    if (!before) {
      ok(false, '16: the build before\'s wallet is not here: set FOXY_MAIN_WALLET, or run in a clone that has commit c113b3b9');
    } else {
      const job = path.join(require('os').tmpdir(), 'ecash-ids-main-job-' + process.pid + '.json');
      const out = job.replace(/job/, 'out');
      fs.writeFileSync(job, JSON.stringify({ sets, out }));
      let got = null;
      try {
        execFileSync(process.execPath, [__filename, '--oneid', job], { env: Object.assign({}, process.env, { FOXY_WALLET_JS: before, FOXY_STORE_MODE: '0' }),
          stdio: ['ignore', 'ignore', 'ignore'], timeout: 120000 });
        got = JSON.parse(fs.readFileSync(out, 'utf8'));
      } catch (e) { got = { error: String(e && e.message).slice(0, 160) }; }
      [job, out, made].forEach((f) => { if (f) { try { fs.unlinkSync(f); } catch (e) {} } });
      const g = Array.isArray(got) ? got : [];
      const now = [];
      for (const words of sets) {
        const P = page(words);
        const m0 = await P.W.cashuIdMine(0);
        const v = await visitNew(P);
        now.push({ text: m0.text, id: m0.id, nostr: m0.nostr, first: v.index === 0 && v.text === m0.text });
      }
      ok(g.length === 3 && g.every((x, i) => x.text === now[i].text && x.id === now[i].id && x.nostr === now[i].nostr && x.text.indexOf('ecashid1') === 0),
        '16: for three sets of words, ID 0 is the build before\'s one ID: the same string, ID key and delivery key', JSON.stringify(got).slice(0, 200));
      ok(now.every((x) => x.first), '16: and a phone that never showed one shows it at its first visit');
      // a phone of the build before that showed its ID, updated: the same storage under this build
      const U = page(sets[0]);
      if (g[0] && g[0].store) for (const [k, v] of Object.entries(g[0].store)) if (/^foxy\.cid\./.test(k)) U.storage.setItem(k, v);
      await U.W.connect(MINT, { remember: true });
      const u0 = await U.W.cashuIdMine();
      const u1 = await visitNew(U);
      ok(!!g[0] && !!g[0].store && u0.text === g[0].text && u1.index === 1 && (await U.W.cashuIdMine(0)).text === g[0].text,
        '16: updated, the ID it showed is ID 0, unchanged, and its next visit shows ID 1', JSON.stringify([u0.text === (g[0] || {}).text, u1.index]));
      // a contact who kept the old string (written foxyid1 by the builds before the rename) pays it: taken by ID 0's key
      const oldText = 'foxyid1' + g[0].text.slice('ecashid1'.length);
      const before0 = await balance(U);
      await B.W.cashuIdAdd(oldText, 'Updated');
      relay = [];
      await B.W.cashuIdPay(oldText, 4);
      U.phone.cashuIdSignedAt = [];
      const ix = heardOnFresh(seedOf(sets[0]), (relay[0] || {}).target, [0, 1]);
      const st = relay[0] ? await U.W._cashuIdArrived(relay[0].body, ix) : 'none';
      ok(ix === 0 && st === 'taken' && (await balance(U)) === before0 + 4 && JSON.stringify(U.phone.cashuIdSignedAt) === '[0]',
        '16: and a payment to the string its contacts kept is heard on ID 0 and taken, signed by ID 0\'s key', JSON.stringify([ix, st, U.phone.cashuIdSignedAt]));
    }
  }

  /* ---- 17 a restore finds every ID ------------------------------------------------------------------------------- */
  {
    const B39 = A.window.FoxyBip39;
    const words = B39.generateMnemonic(B39.wordlist, 128);
    const L = page(words);
    await L.W.connect(MINT, { remember: true });
    const shown = [];
    for (let i = 0; i < 6; i++) shown.push(await visitNew(L));
    L.W.cashuIdName(shown[2].index, 'Market stall');
    L.W.cashuIdName(shown[5].index, 'Band');
    const rec = L.W._cashuIdNprofile(cashuIdKeys(seedOf(words)).recovery);
    const s0 = L.store('foxy.cid.ids', {}); s0.copyAt = Date.now() - 1; L.put('foxy.cid.ids', s0);
    relay = [];
    await L.W.cashuIdCopies();
    const listCopy = relay.find((x) => x.target === rec && /foxy-cashu-ids/.test(x.body));
    // the lost phone is gone; the same words on another phone
    const N = page(OTHER_WORDS);
    await N.W.seedReady();
    N.phone.hooks.enter = () => words;
    const candidate = await N.W.enterSeedNative();
    await N.W.adoptScan([], { candidate });
    await until(() => !!N.store('foxy.cid.ids', null), 3000);
    await N.W.connect(MINT, { remember: true });
    const same = [];
    for (const v of shown) same.push((await N.W.cashuIdMine(v.index)).text === v.text);
    ok(shown.map((v) => v.index).join(',') === '0,1,2,3,4,5' && same.every(Boolean), '17: the restored phone has the same string at every index the lost one showed', same.join(','));
    // every index below a thousand is asked within the restore's first week
    const asked = new Set();
    // what the restored phone has asked already (its own listens since the words came in), then a week of listens
    N.said.open.forEach((o) => (o.ids || []).forEach((x) => asked.add(x[0])));
    const t0 = Date.now();
    for (let d = 0; d < 7; d++) {
      const at = t0 + d * DAY_MS;
      const p = N.W._cashuIdListenPlan(at);
      (p ? p.ids : []).forEach((x) => asked.add(x[0]));
      // each listen of the week heard to its end, as the bridge says it (`_cashuIdHeard`)
      if (p) { N.W._cashuIdHeard(utcDay(at), p.ids.map((x) => x[0]).join(',')); N.put('foxy.cid.heard', utcDay(at)); }
    }
    let all = true; for (let k = 0; k < 1000; k++) if (!asked.has(k)) { all = false; break; }
    ok(all, '17: and every index below 1,000 is asked within its first week', String(asked.size));
    // a payment to each shown ID, made after the loss: each taken by its own key
    const before = await balance(N);
    const states = [];
    N.phone.cashuIdSignedAt = [];
    for (const v of shown) {
      await B.W.cashuIdAdd(v.text, 'L' + v.index);
      relay = [];
      await B.W.cashuIdPay(v.text, 3);
      const ix = heardOnFresh(seedOf(words), (relay[0] || {}).target, [0, 1, 2, 3, 4, 5]);
      states.push(ix + ':' + (relay[0] ? await N.W._cashuIdArrived(relay[0].body, ix) : 'none'));
    }
    ok(states.join(',') === shown.map((v) => v.index + ':taken').join(',') && (await balance(N)) === before + 18
      && JSON.stringify(N.phone.cashuIdSignedAt) === JSON.stringify(shown.map((v) => v.index)),
      '17: a payment to each of the six is heard on its own key and taken', states.join(','));
    // and the names come back with the list copy
    const back = listCopy ? await N.W._cashuIdCopy(listCopy.body) : 'none';
    const names = N.W.cashuIdList();
    const nameOf = (k) => (names.find((x) => x.index === k) || {}).name;
    ok(!!listCopy && nameOf(2) === 'Market stall' && nameOf(5) === 'Band' && nameOf(3) === 'Ecash ID 3',
      '17: the names come back from the list copy, "Ecash ID 3" where none was given', back + ' ' + JSON.stringify(names.map((x) => [x.index, x.name])));
  }

  /* ---- 18 a payment names no ID unless the keeper chose one ---------------------------------------------------- */
  {
    const B39 = A.window.FoxyBip39;
    const words = B39.generateMnemonic(B39.wordlist, 128);
    const P = page(words);
    await P.W.connect(MINT, { remember: true });
    await P.W.claim((await P.W.invoice(500, '')).hash);
    const mine = [];
    for (let i = 0; i < 6; i++) mine.push(await visitNew(P));
    ['Tip jar', 'Work', 'Market', 'Family', 'Club', 'Stall'].forEach((n, i) => P.W.cashuIdName(mine[i].index, n));
    const Z = page(B39.generateMnemonic(B39.wordlist, 128));
    const zId = await Z.W.cashuIdMine();
    await P.W.cashuIdAdd(zId.text, 'Zoe');
    relay = [];
    await P.W.cashuIdPay(zId.text, 7);
    const body = (relay[0] || {}).body || '';
    const env = body ? JSON.parse(body) : {};
    const seed = seedOf(words);
    const keys = mine.map((v) => cashuIdKeys(seed, v.index));
    const leaks = keys.filter((k) => [k.id, k.id.slice(2), k.nostr, k.sig].some((x) => body.toLowerCase().indexOf(x) >= 0));
    const texts = mine.filter((v) => body.indexOf(v.text.slice(8, 40)) >= 0);
    ok(!!body && !('from' in env) && !('tag' in env) && leaks.length === 0 && texts.length === 0,
      '18: six IDs shown and named, none for Zoe: her payment carries no from, no tag, and no ID key or delivery key of this phone', JSON.stringify(Object.keys(env)));
    const row = (P.store('foxy.cid.outbox', []) || []).find((r) => r.contact === zId.id) || {};
    ok(!row.from && !row.tag, '18: and the outbox row names none either', JSON.stringify([row.from, row.tag]));
    // named for her: that one, and only it
    P.W.cashuIdName(mine[3].index, 'Zoe');
    relay = [];
    await P.W.cashuIdPay(zId.text, 7);
    const named = relay[0] ? JSON.parse(relay[0].body) : {};
    ok(named.from === keys[3].id && keys.filter((k, i) => i !== 3).every((k) => relay[0].body.indexOf(k.id) < 0),
      '18: once the keeper names an ID Zoe, a payment to her names that ID and no other', String(named.from).slice(0, 12));
  }

  /* ---- 19 an ID's name stays on this phone ------------------------------------------------------------------------ */
  {
    const B39 = A.window.FoxyBip39;
    const words = B39.generateMnemonic(B39.wordlist, 128);
    const P = page(words);
    await P.W.connect(MINT, { remember: true });
    await P.W.claim((await P.W.invoice(500, '')).hash);
    const NAME = 'Quokka orchard 4417';
    const k = await visitNew(P);
    P.W.cashuIdName(k.index, NAME);
    const named = await visitNew(P);
    P.W.cashuIdName(named.index, 'Yuri');
    const Y = page(B39.generateMnemonic(B39.wordlist, 128));
    const yId = await Y.W.cashuIdMine();
    await P.W.cashuIdAdd(yId.text, 'Yuri');
    const qId = await page(B39.generateMnemonic(B39.wordlist, 128)).W.cashuIdMine();
    await P.W.cashuIdAdd(qId.text, 'Quinn');
    P.said.all.length = 0;
    relay = [];
    await P.W.cashuIdPay(yId.text, 5);
    await P.W.cashuIdPay(qId.text, 5);
    // a payment heard on the named ID, and its list copy at the clock's moment
    await Y.W.connect(MINT, { remember: true });
    await Y.W.claim((await Y.W.invoice(300, '')).hash);
    await Y.W.cashuIdAdd(k.text, 'P');
    const pay = relay.length;
    await Y.W.cashuIdPay(k.text, 6);
    const toP = relay[pay];
    if (toP) await P.W._cashuIdArrived(toP.body, heardOnFresh(seedOf(words), toP.target, [0, 1]));
    const st = P.store('foxy.cid.ids', {}); st.copyAt = Date.now() - 1; P.put('foxy.cid.ids', st);
    await P.W.cashuIdCopies();
    const rec = P.W._cashuIdNprofile(cashuIdKeys(seedOf(words)).recovery);
    const inStore = JSON.stringify(P.store('foxy.cid.ids', {})).indexOf(NAME) >= 0;
    const carrying = P.said.all.filter((m) => JSON.stringify(m).indexOf(NAME) >= 0);
    const where = carrying.map((m) => m.action + (m.action === 'nostrSend' ? (m.target === rec ? ':own recovery key' : ':ELSEWHERE') : ''));
    const allowed = carrying.every((m) => (m.action === 'nostrSend' && m.target === rec && /foxy-cashu-ids/.test(m.body)) || /^store/.test(String(m.action)));
    ok(inStore, '19: the name is in this phone\'s own storage');
    ok(carrying.some((m) => m.action === 'nostrSend' && m.target === rec), '19: and in the list copy to this seed\'s own recovery key', where.join(','));
    ok(allowed, '19: and in no other message the page sends: no payment, no envelope to a contact, no other action', where.join(','));
    ok(relay.filter((x) => x.target !== rec).every((x) => x.body.indexOf(NAME) < 0 && x.body.indexOf('Yuri') < 0),
      '19: no envelope to a contact carries an ID\'s name, the one named for that contact included');
  }

  /* ---- 20 past the cap, every ID takes its turn ------------------------------------------------------------------- */
  {
    const simulate = (P, days) => {
      const start = Date.now();
      const last = new Map();
      let worst = 0;
      for (let d = 0; d < days; d++) {
        const now = start + d * DAY_MS + 3600000;
        const today = utcDay(now);
        const plan = P.W._cashuIdListenPlan(now);
        for (const [k] of plan.ids) {
          worst = Math.max(worst, today - (last.has(k) ? last.get(k) : utcDay(start) - 1));
          last.set(k, today);
        }
        P.W._cashuIdHeard(today, plan.ids.map((x) => x[0]).join(','));
        P.put('foxy.cid.heard', today);
      }
      const n = P.store('foxy.cid.ids', {}).next;
      let never = 0; for (let k = 0; k < n; k++) if (!last.has(k)) never += 1;
      return { worst, never };
    };
    const shown = (n, ago) => {
      const P = page(PHONE_WORDS);
      P.put('foxy.cid.shown', Date.now());
      const rows = {};
      for (let k = 0; k < n; k++) rows[k] = { s: Date.now() - ago(k) * DAY_MS, c: Date.now() - 90 * DAY_MS };
      P.put('foxy.cid.ids', { v: 1, next: n, rd: 0, rows, copyAt: 0, copiedAt: 0 });
      return P;
    };
    const two = simulate(shown(2000, (k) => 60 + (k % 30)), 60);
    ok(two.never === 0 && two.worst <= 13, '20: 2,000 IDs shown long ago: each is asked within thirteen days', JSON.stringify(two));
    const many = simulate(shown(12000, () => 60), 80);
    ok(many.never === 0, '20: 12,000: none is left out listen after listen, though the turn is longer than the window', JSON.stringify(many));
  }

  /* ---- 21 a late copy is not tied to the listen at a return --------------------------------------------------------- */
  {
    const B39 = A.window.FoxyBip39;
    const words = B39.generateMnemonic(B39.wordlist, 128);
    const P = page(words);
    await P.W.connect(MINT, { remember: true });
    await visitNew(P);
    await wait(300);
    const rec = P.W._cashuIdNprofile(cashuIdKeys(seedOf(words)).recovery);
    const lists = () => relay.filter((x) => x.target === rec && /foxy-cashu-ids/.test(x.body)).length;
    const overdue = () => { const st = P.store('foxy.cid.ids', {}); st.copyAt = Date.now() - 5000; P.put('foxy.cid.ids', st); };
    P.W._cashuIdBackMs = 400;
    P.W._cashuIdBackFloorMs = 50;
    overdue();
    relay = [];
    P.said.open.length = 0;
    P.W._privacy({ tor: 'down', progress: 0, everUp: true });
    await wait(50);
    P.W._privacy({ tor: 'up', progress: 100, everUp: true });
    await wait(200);
    ok(P.said.open.length >= 1 && lists() === 0, '21: the route back: the listen opens, and the copy that was due does not go with it', JSON.stringify([P.said.open.length, lists()]));
    await until(() => lists() > 0, 3000);
    ok(lists() === 1, '21: it goes a while later, Foxy still open', String(lists()));
    // drawn at a return, then put away: it waits for the next return
    overdue();
    relay = [];
    P.W._privacy({ tor: 'down', progress: 0, everUp: true });
    await wait(50);
    P.W._privacy({ tor: 'up', progress: 100, everUp: true });
    await wait(50);
    await P.W.cashuIdHush();
    await wait(900);
    ok(lists() === 0, '21: put away before its moment, it does not go', String(lists()));
    // a payment waiting to go at the return: it goes, and the copy still does not go with it (nor a second after it)
    P.W._cashuIdBackMs = 0;
    P.storage.removeItem('foxy.cid.copylate');
    await P.W.claim((await P.W.invoice(300, '')).hash);
    const R1 = page(B39.generateMnemonic(B39.wordlist, 128));
    const r1 = await R1.W.cashuIdMine();
    await P.W.cashuIdAdd(r1.text, 'Rex');
    relayDown = true;
    try { await P.W.cashuIdPay(r1.text, 5); } catch (e) {}
    relayDown = false;
    overdue();
    relay = [];
    P.W._privacy({ tor: 'down', progress: 0, everUp: true });
    await wait(50);
    P.W._privacy({ tor: 'up', progress: 100, everUp: true });
    await wait(4000);
    const paid = relay.filter((x) => x.target !== rec && /"type":"foxy-cashu-id"/.test(x.body)).length;
    const left = Number((P.store('foxy.cid.copylate', {}) || {}).left) || 0;
    ok(paid >= 1 && lists() === 0 && left >= 3 * 60 * 1000, '21: a payment that waited goes at the return, and the copy waits three minutes or more after it',
      JSON.stringify([paid, lists(), left]));
    await P.W.cashuIdHush();
    // short visits: only time open counts, and what is left is kept, so the copy goes a few visits on
    P.storage.removeItem('foxy.cid.copylate');
    P.W._cashuIdBackMs = 1500;
    P.W._cashuIdBackFloorMs = 50;
    overdue();
    relay = [];
    const goneAt = [];
    for (let v = 0; v < 5 && !goneAt.length; v++) {
      P.W._privacy({ tor: 'down', progress: 0, everUp: true });
      await wait(30);
      P.W._privacy({ tor: 'up', progress: 100, everUp: true });
      for (let t = 0; t < 12; t++) { await wait(50); if (lists() && !goneAt.length) goneAt.push(v); }
      await P.W.cashuIdHush();
    }
    ok(goneAt.length === 1 && goneAt[0] >= 2, '21: with visits of 0.6 s and 1.5 s to wait, the copy goes in the third visit, not never', JSON.stringify(goneAt));
    P.W._cashuIdBackFloorMs = 0;
    // ten minutes away with no route change heard (no Tor thread to park): the time away does not count, and what is
    // left is a minute at least, so nothing goes at the return
    P.storage.removeItem('foxy.cid.copylate');
    P.W._cashuIdBackMs = 5000;
    P.W._cashuIdBackFloorMs = 50;
    overdue();
    P.W._privacy({ tor: 'down', progress: 0, everUp: true });
    await wait(30);
    P.W._privacy({ tor: 'up', progress: 100, everUp: true });
    await wait(200);
    relay = [];
    const D = P.window.Date;
    const realNow = D.now;
    D.now = () => realNow.call(D) + 10 * 60 * 1000;
    P.W._resumed(600);
    P.W._privacy({ tor: 'down', progress: 0, everUp: true });
    await wait(30);
    P.W._privacy({ tor: 'up', progress: 100, everUp: true });
    await wait(2500);
    const leftAway = Number((P.store('foxy.cid.copylate', {}) || {}).left) || 0;
    D.now = realNow;
    P.W._cashuIdBackFloorMs = 0;
    ok(lists() === 0 && leftAway >= 4000, '21: ten minutes away with the wait running: none of it counts, and nothing goes at the return',
      JSON.stringify([lists(), leftAway]));
    await P.W.cashuIdHush();
    // a wait used up all but a sliver: at a return it still waits twenty seconds into the visit (the real gap)
    P.put('foxy.cid.copylate', { on: true, left: 10 });
    overdue();
    relay = [];
    P.W._privacy({ tor: 'down', progress: 0, everUp: true });
    await wait(30);
    P.W._privacy({ tor: 'up', progress: 100, everUp: true });
    await wait(2000);
    ok(lists() === 0, '21: a sliver left: nothing goes in the first two seconds of the visit (it waits twenty)', String(lists()));
    await P.W.cashuIdHush();
    // visits of 350 ms against a 1,500 ms wait and a 200 ms gap (thirty-second visits, scaled down): the foreground time
    // adds up, the copy goes in the fifth visit, and never in the first 200 ms of one
    // which visit a list copy left in, and how far into it (by when the page handed it to the phone)
    const visits = async (n, visitMs) => {
      const starts = [];
      for (let v = 0; v < n && !lists(); v++) {
        P.W._privacy({ tor: 'down', progress: 0, everUp: true });
        await wait(20);
        starts.push(Date.now());
        P.W._privacy({ tor: 'up', progress: 100, everUp: true });
        await wait(visitMs);
        await P.W.cashuIdHush();
      }
      await wait(400);
      const sent = relay.find((x) => x.target === rec && /foxy-cashu-ids/.test(x.body));
      if (!sent) return [];
      let v = starts.length - 1;
      while (v > 0 && starts[v] > sent.at) v -= 1;
      return [[v, sent.at - starts[v]]];
    };
    P.storage.removeItem('foxy.cid.copylate');
    P.W._cashuIdBackMs = 1500;
    P.W._cashuIdBackFloorMs = 200;
    overdue();
    relay = [];
    const fifth = await visits(8, 350);
    ok(fifth.length === 1 && fifth[0][0] === 4 && fifth[0][1] >= 190, '21: visits of 350 ms add up: the copy goes in the fifth, 200 ms into it or later', JSON.stringify(fifth));
    // every visit shorter than the gap: never
    P.put('foxy.cid.copylate', { on: true, left: 0 });
    overdue();
    relay = [];
    const none = await visits(6, 120);
    ok(none.length === 0, '21: visits all shorter than the gap never send it (none goes inside the gap)', JSON.stringify(none));
    P.W._cashuIdBackFloorMs = 0;
    // the page hidden stops the wait before iOS suspends it: background time never counts
    P.put('foxy.cid.copylate', { left: 0 });
    P.W._cashuIdBackMs = 400;
    P.W._cashuIdBackFloorMs = 50;
    overdue();
    relay = [];
    P.W._privacy({ tor: 'down', progress: 0, everUp: true });
    await wait(30);
    P.W._privacy({ tor: 'up', progress: 100, everUp: true });
    await wait(100);
    const doc = P.window.document;
    Object.defineProperty(doc, 'hidden', { value: true, configurable: true });
    doc.dispatchEvent(new P.window.Event('visibilitychange'));
    await wait(700);
    const hiddenLeft = Number((P.store('foxy.cid.copylate', {}) || {}).left) || 0;
    ok(lists() === 0 && hiddenLeft > 0, '21: hidden, the wait stops: nothing goes while Foxy is in the background', JSON.stringify([lists(), hiddenLeft]));
    Object.defineProperty(doc, 'hidden', { value: false, configurable: true });
    P.W._cashuIdBackMs = 0;
    P.W._cashuIdBackFloorMs = 0;
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

/* Section 15's other process: a receiver on the wallet FOXY_WALLET_JS names (Build 26's), taking what the job file holds. */
async function build26Receives(file) {
  const job = JSON.parse(fs.readFileSync(file, 'utf8'));
  const R = page(job.words);
  await R.W.connect(MINT, { remember: true });
  for (const [text, name] of job.contacts) await R.W.cashuIdAdd(text, name);
  const res = [];
  for (const body of job.bodies) {
    const before = Number(await R.W.balanceSats()) || 0;
    const state = await R.W._cashuIdArrived(body);
    const row = (R.store('foxy.cashu.log', []) || []).filter((e) => e.dir === 'in')[0] || {};
    res.push({ state, got: (Number(await R.W.balanceSats()) || 0) - before, memo: row.memo || '' });
  }
  fs.writeFileSync(job.out, JSON.stringify(res));
  process.exit(0);
}

/* Section 16's other process: the build before's one ID, on the wallet FOXY_WALLET_JS names, for each set of words: its
 * string, keys and, for the first, the ID's storage once shown. */
async function oneIdBefore(file) {
  const job = JSON.parse(fs.readFileSync(file, 'utf8'));
  const res = [];
  for (let i = 0; i < job.sets.length; i++) {
    const P = page(job.sets[i]);
    const m = await P.W.cashuIdMine();
    let store = null;
    if (i === 0) {
      await P.W.cashuIdShown();
      store = {};
      for (let j = 0; j < P.storage.length; j++) { const key = P.storage.key(j); if (/^foxy\.cid\./.test(key)) store[key] = P.storage.getItem(key); }
    }
    res.push({ text: m.text, id: m.id, nostr: m.nostr, store });
  }
  fs.writeFileSync(job.out, JSON.stringify(res));
  process.exit(0);
}
if (process.argv[2] === '--oneid') oneIdBefore(process.argv[3]).catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
else if (process.argv[2] === '--build26') build26Receives(process.argv[3]).catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });
else run().catch((e) => { console.log('THREW ' + (e && e.stack || e)); process.exit(1); });

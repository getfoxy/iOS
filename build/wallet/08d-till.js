  /* ---- the till: point of sale, for a keeper and a cashier -----------------
   *
   * A phone in the till can only receive and show what it took. Two roles. The
   * keeper is the phone whose money it is: it takes payments into its own
   * wallet as ever. A cashier is another Foxy, handed a CASHIER CODE by the
   * keeper: every payment it takes is locked (NUT-11) to a key of the keeper's
   * and sent to the keeper over Nostr (NIP-17), so the cashier's phone holds
   * the money only as something it cannot spend, and only until it is sent.
   *
   * The code (a "pass") is a URL, https://getfoxy.io/till#<base64url(JSON)>,
   * with { v, id, mint, mints, unit, lock, to, exp }: `lock` is a key from the
   * keeper's seed-derived pool (`takeLockKey`, under 'till-<id>'), `to` the
   * Nostr key the keeper's phone made for this code and keeps in its Keychain,
   * `exp` when it ends, 72 hours after it was made. `mints` are the mints the
   * till takes payments at, the default first; `mint` is that default, where
   * a cashier is connected and its invoices are made, and is all a code from
   * before a till took several mints carries (read as `[mint]`). `unit` is
   * what the till takes: 'sat', 'usd', or 'both', where each payment is in
   * either and says which (its token, its request, its delivery). A code in
   * dollars or both needs its default to issue dollars; the rest of its mints
   * may issue sats alone, and a dollar request leaves those out.
   *
   * A payment at a mint of the till's other than the one the phone is on is
   * taken there by a wallet made for that mint (`awayWallet`), without the
   * phone moving: the money stays at the mint it was paid at.
   *
   * What a cashier takes is never in its pile, never in its balance, and is
   * not its money on any row: its history rows say `forKeeper`. The outbox
   * (K.tillOutbox) is the keeper's money until it is sent, and is written as
   * money is (`mustSave`). */

  var TILL_URL = 'https://getfoxy.io/till#';
  var TILL_TEXT_MAX = 2048;
  var TILL_PASS_MS = 72 * 60 * 60 * 1000;
  /* A pass from a phone whose clock runs a little ahead is still a pass; one
   * that says it lasts a week was not made by Foxy, and a cashier would be
   * sending a stranger's way for that long. */
  var TILL_PASS_SLACK_S = 10 * 60;
  /* How long a keeper keeps listening for a code, and keeps its key, after it
   * has ended; and how long a cashier keeps trying to send what it took by
   * one. The same week on both sides. A cashier sends at once when it can,
   * but a payment taken in the last minute of a code, or by a phone that then
   * spent the weekend in a drawer, is sent after the code has ended. At three
   * days a cashier went on sending to a key the keeper had already thrown
   * away, marked it sent when a relay took it, and nobody could read it
   * (review w2). The relays are asked from the oldest such code's start
   * (`tillListenNow`), so the whole week is inside what they are asked for. */
  var TILL_LISTEN_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
  var TILL_SEND_UNTIL_MS = TILL_LISTEN_AFTER_MS;
  /* Eight codes live at once at most (not run out, not ENDed): a keeper may
   * have several cashiers at once, each by a code of their own (CASHIER CODE's
   * list, 26m-till.js). And forty kept at most, live or ended within the week a
   * payment by one may still arrive in, every one listened on, in one inbox of
   * one REQ per relay (TillInboxes.most in FoxyBridge+Till.swift says the
   * same). A code ending or running out frees a live place; its week then
   * runs in the forty. Eight in all made a keeper with three cashiers on
   * three-day codes wait days for a ninth (review of 9a4478a1, M3). */
  var TILL_LIVE_MAX = 8;
  var TILL_PASSES_MAX = 40;
  // the most a cashier code's label holds, and the list of codes kept to show under PAST
  var TILL_LABEL_MAX = 24;
  var TILL_LOG_MAX = 40;
  var TILL_SEEN_MAX = 2000;
  /* What the keeper keeps of a delivery it cannot take yet (at another mint,
   * or with no route): fifty, and a megabyte in all. Only ecash the mint
   * signed, locked to the code's key, gets this far, so filling it costs
   * real money; a delivery past the cap is refused, not written over an
   * older one, and the relays still hold it for the next listen. At two
   * hundred unsigned bodies, anybody who had seen the QR code could push a
   * real payment out of it, and fill the store (review w3). */
  var TILL_INBOX_MAX = 50;
  /* Of those, kept before the mint's keys could check them (`unverified`): at most this many by one code. Anybody who has
   * seen a code can write to it, and a body in keysets nobody has read is kept unchecked; a flood of them by one code filled
   * the inbox for every code (red team 2026-11-22, POS-H8). */
  var TILL_INBOX_UNCHECKED_MAX = 10;
  // and a mint's keys asked for again by a delivery no sooner than this after the last time (POS-H8)
  var TILL_KEYS_AGAIN_MS = 60000;
  var TILL_INBOX_BYTES = 1024 * 1024;
  // the most one delivery may be, in text and in pieces, before anything is read out of it
  var TILL_BODY_MAX = 64 * 1024;
  var TILL_PROOFS_MAX = 100;
  /* The most one delivery over Nostr may be: what the phone sends (DeliveryRules.swift `nostrLargest`, half of NIP-44's
   * longest message). A cashier takes a payment of up to 500 pieces (`readPayment`), so a sale larger than this, or of more
   * pieces than the keeper reads in one (`TILL_PROOFS_MAX`), goes in parts (`tillParts`): sent whole it was refused by
   * the phone or the keeper on every try, and sat on the cashier's phone, locked to the keeper (POS-H16). */
  var TILL_SEND_MAX = 32767;
  /* The relays are asked for wraps from the oldest listened code's start,
   * less NIP-59's two days of backdating; and never more than twelve days
   * back, which is what the phone takes (FoxyBridge+Till.swift `tillSince`):
   * a code's three days, a week after, and the two. */
  var TILL_BACKDATE_S = 2 * 24 * 60 * 60;
  var TILL_SINCE_MOST_S = 12 * 24 * 60 * 60;
  // a row sent is kept this long past its code's end, then goes with its proofs
  var TILL_SENT_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
  var TILL_RETRY_MS = 60000;
  /* Unconfirmed deliveries (a relay took it, but the keeper has not confirmed yet):
   * resent once after 30 minutes, then every 6 hours while the code's key still listens (TILL_LISTEN_AFTER_MS). */
  var TILL_RESEND_FIRST_MS = 30 * 60 * 1000;
  var TILL_RESEND_EVERY_MS = 6 * 60 * 60 * 1000;
  /* After this many tries a row is tried every quarter of an hour: a relay
   * that has refused thirty times in a row is not going to answer the next
   * minute, and a minute's cadence for a week is ten thousand circuits. */
  var TILL_TRIES_FAST = 30;
  var TILL_RETRY_SLOW = 15;

  // the most mints one till takes payments at: a code carries them all, and a QR code has only so much room
  var TILL_MINTS_MAX = 8;

  var TILL_LOCK = /^0[23][0-9a-f]{64}$/;
  var TILL_TO = /^nprofile1[02-9ac-hj-np-z]{20,1200}$/;
  var TILL_ID = /^[0-9a-f]{16}$/;

  /* ---- a key for each sale ----
   *
   * A code carries the keeper's key L, but nothing is ever locked to L itself.
   * Each request and invoice a cashier makes picks a nonce n of its own (16
   * random bytes) and is locked to
   *
   *     K = L + t·G,  t = SHA-256("foxy-till-lock-v1" ‖ L (33 bytes) ‖ n),
   *
   * once more with 0xFF appended where t is 0 or not below the group order, as
   * the Ecash ID's drop boxes are moved (08e-cashu-id.js `cidDropKey`). The
   * delivery names n, and the keeper spends with l + t, l the private half of
   * L. L keeps its own parity (a compressed key), so the move needs no
   * negation. A payment to one request's K is nobody else's: another request,
   * on this till or another, has another K, and a till takes only ecash
   * locked to the K of the request it is paid at. Two tills sharing one code
   * once both took one locked payment as two sales, the payer having made the
   * pieces and kept a copy; and every cashier was handed that one code. */
  var TILL_CODE_V = 2;
  var TILL_LOCK_TAG = 'foxy-till-lock-v1';
  var TILL_NONCE = /^[0-9a-f]{32}$/;
  var TILL_SALES_MAX = 500;

  function tillSaleTweak(lockHex, nonceHex) {
    var L = String(lockHex || '').toLowerCase(), n = String(nonceHex || '').toLowerCase();
    if (!TILL_LOCK.test(L) || !TILL_NONCE.test(n)) throw new Error('That is not a till sale’s key.');
    var head = Array.prototype.slice.call(new TextEncoder().encode(TILL_LOCK_TAG))
      .concat(Array.prototype.slice.call(bytesOfHex(L)), Array.prototype.slice.call(bytesOfHex(n)));
    var order = cidOrder();
    var t = BigInt('0x' + hexOf(sha256(head)));
    if (t === BigInt(0) || t >= order) t = BigInt('0x' + hexOf(sha256(head.concat([255]))));
    if (t === BigInt(0) || t >= order) throw new Error('No key could be made for that sale.');
    return t;
  }

  function tillHex32(v) {
    var h = v.toString(16);
    while (h.length < 64) h = '0' + h;
    return h;
  }

  /* The key a sale with nonce `n` at a code of key `L` is locked to:
   * { pub, t }, both hex, `pub` compressed. Throws on anything else. */
  function tillSaleKey(lockHex, nonceHex) {
    var t = tillSaleTweak(lockHex, nonceHex);
    var CT = window.CashuTS;
    var G = CT.pointFromHex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
    var P = CT.pointFromHex(String(lockHex).toLowerCase()).add(G.multiply(t));
    var pub = P.toHex(true);
    if (!TILL_LOCK.test(pub)) throw new Error('No key could be made for that sale.');
    return { pub: pub, t: tillHex32(t) };
  }

  // the private half of a sale's key: l + t, mod the group order; '' where that is nothing
  function tillSalePriv(privHex, tHex) {
    if (!/^[0-9a-f]{64}$/i.test(String(privHex || '')) || !/^[0-9a-f]{64}$/i.test(String(tHex || ''))) return '';
    var k = (BigInt('0x' + privHex) + BigInt('0x' + tHex)) % cidOrder();
    return k === BigInt(0) ? '' : tillHex32(k);
  }

  // a fresh nonce for a sale, 16 random bytes in hex
  function tillSaleNonce() {
    var raw = new Uint8Array(16);
    (window.crypto || window.msCrypto).getRandomValues(raw);
    return hexOf(raw);
  }

  /* The keeper's note of a sale's key, before its ecash is spent: `K` the
   * moved key, `L` the code's, `t` the move. Kept by K's x, newest last,
   * until its swap lands (`tillSaleDrop`), five hundred at most: a key whose
   * note has gone is found again by the next delivery that names its nonce.
   * `mustSave`, since the spend that follows needs it. */
  function tillSalesNow() {
    var m = load(K.tillSales, {});
    return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
  }

  // a note's key: the moved key's x alone, so either prefix a payer wrote finds it (`sameLockKey`)
  function tillSaleX(pub) { var k = String(pub || '').toLowerCase(); return k.length === 66 ? k.slice(2) : k; }

  /* Its swap landed (or the mint has it spent): the note goes, so the list holds only what is still to be spent. A
   * delivery read again writes it again. */
  function tillSaleDrop(pub) {
    var all = tillSalesNow(), k = tillSaleX(pub);
    if (!(k in all)) return;
    delete all[k];
    save(K.tillSales, all);
  }

  function tillSaleKeep(pub, lockHex, tHex) {
    var all = tillSalesNow();
    var k = tillSaleX(pub);
    if (all[k] && all[k].L === lockHex && all[k].t === tHex) return;
    all[k] = { L: String(lockHex).toLowerCase(), t: String(tHex).toLowerCase(), at: Date.now() };
    var keys = Object.keys(all);
    if (keys.length > TILL_SALES_MAX) {
      keys.sort(function (a, b) { return Number(all[a].at) - Number(all[b].at); })
        .slice(0, keys.length - TILL_SALES_MAX).forEach(function (x) { delete all[x]; });
    }
    mustSave(K.tillSales, all);
  }

  // the note for a moved key, or null: { L, t }, both checked again against it
  function tillSaleFor(pub) {
    var full = String(pub || '').toLowerCase();
    if (!TILL_LOCK.test(full)) return null;
    var one = tillSalesNow()[tillSaleX(full)];
    if (!one || !TILL_LOCK.test(String(one.L)) || !/^[0-9a-f]{64}$/.test(String(one.t))) return null;
    return { L: one.L, t: one.t };
  }

  /* ---- the pass, as text ---- */

  function tillB64(text) {
    var bytes = new TextEncoder().encode(String(text));
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function tillUnB64(s) {
    var t = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
    while (t.length % 4) t += '=';
    var bin = atob(t);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }

  /* Whether this is a cashier code's address at all, before anything is read
   * out of it: what `classify` says 'till' to, so an expired or damaged one is
   * named as a cashier code and refused as one rather than "not a payment". */
  function tillUrlShape(text) {
    var t = String(text || '').trim();
    return t.length <= TILL_TEXT_MAX && t.indexOf(TILL_URL) === 0 && /^[A-Za-z0-9_-]{8,}$/.test(t.slice(TILL_URL.length));
  }

  /* The pass in `text`, checked, or why not: { pass } or { why }. Nothing here
   * throws, whatever it is given. */
  function tillRead(text) {
    var bad = { why: 'That is not a cashier code Foxy can read.' };
    if (typeof text !== 'string' || !tillUrlShape(text)) return bad;
    var j = null;
    try { j = JSON.parse(tillUnB64(text.trim().slice(TILL_URL.length))); } catch (e) { return bad; }
    return tillCheck(j);
  }

  function tillCheck(j) {
    var bad = { why: 'That is not a cashier code Foxy can read.' };
    if (!j || typeof j !== 'object' || Array.isArray(j)) return bad;
    /* Version 2 locks every sale to a key of its own (`tillSaleKey`). A code
     * of version 1 is refused here, and a cashier still on a build that reads
     * only version 1 refuses this one with "from a newer Foxy". */
    if (j.v === 1) return { why: 'That cashier code is from an older Foxy. Ask the keeper for a new one.' };
    if (j.v !== TILL_CODE_V) return { why: 'That cashier code is from a newer Foxy. Update Foxy and scan it again.' };
    if (typeof j.id !== 'string' || !TILL_ID.test(j.id)) return bad;
    if (typeof j.mint !== 'string' || j.mint.length > 512 || mintUrlProblem(j.mint)) return bad;
    /* The mints it takes payments at: none named is the one mint a code from
     * before carried. Named, the default is among them, each a mint address
     * Foxy would use itself, and eight at most. */
    if (j.mints !== undefined && (!Array.isArray(j.mints) || !j.mints.length || j.mints.length > TILL_MINTS_MAX)) return bad;
    var mints = tillMintList(j.mints === undefined ? [j.mint] : j.mints, j.mint);
    if (!mints.length || (j.mints !== undefined && mints.length !== j.mints.length)) return bad;
    if (j.unit !== 'sat' && j.unit !== 'usd' && j.unit !== 'both') return bad;
    /* A till in both says which is its main: the one its QR invoice is made in, and the one a payment from a mint it does not
     * take lands in. A code from before it said nothing is in sats; a till in one currency has that one, whatever it says. */
    if (j.main !== undefined && j.main !== 'sat' && j.main !== 'usd') return bad;
    var main = j.unit === 'both' ? (j.main === 'usd' ? 'usd' : 'sat') : j.unit;
    if (typeof j.lock !== 'string' || !TILL_LOCK.test(j.lock)) return bad;
    if (typeof j.to !== 'string' || !TILL_TO.test(j.to)) return bad;
    if (typeof j.exp !== 'number' || !isFinite(j.exp) || Math.floor(j.exp) !== j.exp) return bad;
    var nowS = Math.floor(Date.now() / 1000);
    if (j.exp <= nowS) return { why: 'That cashier code has expired. Ask for a new one.' };
    if (j.exp > nowS + TILL_PASS_MS / 1000 + TILL_PASS_SLACK_S) return bad;
    /* Whether the cashier's till offers tips: true or nothing. Who they go to is
     * not in the code (the keeper's phone keeps that, on its row of the code),
     * so a code at a counter names nobody's Ecash ID. */
    if (j.tips !== undefined && typeof j.tips !== 'boolean') return bad;
    var out = { v: TILL_CODE_V, id: j.id, mint: mints[0], mints: mints, unit: j.unit, main: main, lock: j.lock, to: j.to, exp: j.exp };
    if (j.tips === true) out.tips = true;
    return { pass: out };
  }

  /* A till's mints as a list Foxy can hold it to: each a mint address Foxy
   * would use (`mintUrlProblem`), canonical, once, eight at most, and the
   * default first. [] where any of that fails, or the default is not among
   * them. The default is the first when none is named. */
  function tillMintList(list, def) {
    var raw = Array.isArray(list) ? list : [];
    if (!raw.length || raw.length > TILL_MINTS_MAX) return [];
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      if (typeof raw[i] !== 'string' || raw[i].length > 512 || mintUrlProblem(raw[i])) return [];
      var m = canonicalMint(raw[i]);
      if (out.indexOf(m) < 0) out.push(m);
    }
    var d = typeof def === 'string' && def ? canonicalMint(def) : out[0];
    if (out.indexOf(d) < 0) return [];
    return [d].concat(out.filter(function (m) { return m !== d; }));
  }

  // the mints a pass or a pass row takes payments at, the default first: `[mint]` for one from before there were several
  function tillMintsOf(p) {
    if (!p) return [];
    var list = tillMintList(Array.isArray(p.mints) && p.mints.length ? p.mints : [p.mint], p.mint);
    return list.length ? list : [canonicalMint(String(p.mint || ''))].filter(Boolean);
  }

  function tillHasMint(p, mint) {
    return tillMintsOf(p).indexOf(canonicalMint(String(mint || ''))) >= 0;
  }

  // two lists of mints the same till would take: the same default, and the same mints whatever their order
  function tillSameMints(a, b) {
    if (!a.length || a.length !== b.length || a[0] !== b[0]) return false;
    return a.every(function (m) { return b.indexOf(m) >= 0; });
  }

  /* `mint` is the default, so a Foxy from before, which reads no `mints`,
   * still works the till at the mint it is connected to. */
  /* `main` only on a code for both, so a code in one currency reads as it always did. */
  function tillPassText(p) {
    var mints = tillMintsOf(p);
    var body = { v: TILL_CODE_V, id: p.id, mint: mints[0] || p.mint, mints: mints, unit: p.unit };
    if (p.unit === 'both') body.main = p.main === 'usd' ? 'usd' : 'sat';
    body.lock = p.lock; body.to = p.to; body.exp = p.exp;
    // `tips` only on a code whose till offers them (`tillTipsOn`): a code without reads as it always did
    if (tillTipsOn(p)) body.tips = true;
    return TILL_URL + tillB64(JSON.stringify(body));
  }

  // a code's main currency: its own on a code for both (sats on one from before it said), else the one it takes
  function tillMainOf(p) {
    if (!p) return 'sat';
    if (p.unit === 'both') return p.main === 'usd' ? 'usd' : 'sat';
    return p.unit === 'usd' ? 'usd' : 'sat';
  }

  /* A question to the phone about one code, whose id is the message's own.
   *
   * `bridgeAsk` copies what it is given over the message, so `{ id }` there
   * would overwrite the id the phone answers to, and the answer would go to
   * nobody: the phone reads the code's id from the message's `id`
   * (FoxyBridge+Till.swift), and it answers that same id. So that id is the
   * code's, and the page waits under it. Two questions about one code at
   * once would share it; nothing asks them that way (`tillPassMake` asks
   * once for a fresh id, `tillForget` once as a code goes). */
  function tillAsk(action, passId, ms) {
    var mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy;
    if (!mh) return Promise.reject(new Error('This needs the app.'));
    var id = String(passId);
    return new Promise(function (ok, no) {
      var settled = false;
      FoxyWallet._scans[id] = {
        ok: function (t) { if (!settled) { settled = true; ok(String(t)); } },
        no: function (e) { if (!settled) { settled = true; no(bridgeError(e)); } }
      };
      FoxyStore.post({ action: action, id: id }, { timeoutMs: ms || 20000 });
      setTimeout(function () {
        if (!settled) {
          settled = true;
          if (FoxyWallet._scans[id]) delete FoxyWallet._scans[id];
          no(new Error(action + ' did not answer.'));
        }
      }, ms || 20000);
    });
  }

  /* ---- the keeper's codes ---- */

  function tillPassRows() {
    var all = load(K.tillPasses, []);
    return (Array.isArray(all) ? all : []).filter(function (r) {
      return r && typeof r === 'object' && TILL_ID.test(String(r.id)) && TILL_LOCK.test(String(r.lock))
        && TILL_TO.test(String(r.to)) && Number(r.exp) > 0 && typeof r.mint === 'string';
    });
  }

  /* A code's Nostr key, gone from the Keychain, and its lock row. Only once nothing sent by it can still be read: a week
   * after it ended (`tillPrune`), or a code never handed out. Since every sale has a key of its own (`tillSaleKey`), a late
   * token cannot be found by walking the seed: only the cashier knows its sale's nonce, and the keeper reads it from the
   * delivery, under this code's key. */
  function tillForget(row) {
    tillAsk('tillKeyDrop', row.id, 10000).then(null, function (e) {
      console.warn('[foxy] till: the phone did not drop a cashier code’s key:', (e && e.message) || e);
    });
    dropLockKey('till-' + row.id);
  }

  /* Codes past the time anything sent by them can still be read, dropped with
   * their keys. Answers what is left. */
  /* Not a code whose deliveries the inbox still keeps (no route, or no keys, when they came): they came inside its week and
   * are taken by it (`tillArriveOne`). Dropped with it, they waited in the inbox for good (red team 2026-11-22, POS-H13). */
  function tillPrune() {
    var rows = tillPassRows(), now = Date.now();
    var waiting = {};
    tillInboxRows().forEach(function (r) { waiting[r.pass] = true; });
    var keep = rows.filter(function (r) { return tillListening(r, now) || waiting[r.id] === true; });
    if (keep.length === rows.length) return rows;
    if (!save(K.tillPasses, keep)) return rows;
    rows.forEach(function (r) { if (keep.indexOf(r) < 0) tillForget(r); });
    console.log('[foxy] till: ' + (rows.length - keep.length) + ' ended cashier code(s) dropped');
    return keep;
  }

  function tillPassById(id) {
    var rows = tillPassRows();
    for (var i = 0; i < rows.length; i++) if (rows[i].id === id) return rows[i];
    return null;
  }

  /* What a new code takes payments in, where the screen names nothing: what
   * this phone holds, as chosen at set-up, of what its mint issues. Dollars
   * for 'dollars' and both for 'both' where the mint issues dollars; sats
   * otherwise. The screen names the till's own (26m-till.js, `tillUnitAt`). */
  function tillUnitNow(at) {
    var hold = '';
    // the choice at the till's mint (`walletChoice`, each mint's own)
    try { hold = String(FoxyWallet.walletChoice(at).hold || ''); } catch (e) { hold = ''; }
    var units = [];
    try { units = unitsOf(at); } catch (e) { units = []; }
    if (units.indexOf('usd') < 0) return 'sat';
    return hold === 'dollars' ? 'usd' : hold === 'both' ? 'both' : 'sat';
  }

  // whether a code (or the till it is for) takes payments in `unit`: its one, or either of sats and dollars for 'both'
  function tillTakesUnit(pass, unit) {
    var u = unitOf(unit) || 'sat';
    var p = pass && pass.unit;
    return p === 'both' ? (u === 'sat' || u === 'usd') : u === p;
  }

  // what a code takes, said: 'bitcoin', 'dollars', or 'dollars or bitcoin'
  function tillTakesWords(pass) {
    return pass && pass.unit === 'both' ? 'dollars or bitcoin' : balanceWord(pass && pass.unit);
  }

  /* Whether a mint honours a lock (NUT-11), read from what it said, sending
   * nothing: the connected mint where none is named, and another by what is
   * kept on file for it (`mintCacheFor`). A mint nothing is known of does not. */
  function tillMintLocks(mint) {
    var m = mint ? canonicalMint(String(mint)) : '';
    try {
      var info = (!m || (wallet && canonicalMint(mintUrl || '') === m)) ? needLocal().getMintInfo()
        : ((mintCacheFor(m) || {}).info || null);
      var nuts = (info || {}).nuts || {};
      var n11 = nuts['11'] || nuts[11];
      return !!n11 && (n11.supported === undefined || n11.supported === true);
    } catch (e) { return false; }
  }

  /* A mint of the till's keys on file, so its payments can be checked with
   * no route and without the phone going there: kept already, or asked for
   * once (its info and keys, which it tells anybody) and kept. A mint this
   * phone has never seen cannot be asked with no route, and is refused in
   * words that say so. Resolves the mint. */
  /* `fresh`: asked again even though keys are on file, for a payment in a
   * keyset those keys do not name (the mint has made a new one since). What is
   * on file stays until the new answer is kept over it, so a mint that does
   * not answer leaves the phone no worse off. */
  function tillMintLoad(mint, fresh) {
    var m = canonicalMint(String(mint || ''));
    if (!m) return Promise.reject(new Error('No mint was named for the till.'));
    if (wallet && canonicalMint(mintUrl || '') === m) return Promise.resolve(m);
    if (!fresh && mintCacheFor(m)) return Promise.resolve(m);
    if (!routeOpen()) {
      return Promise.reject(new Error(hostOf(m) + ' has not been seen on this phone yet, so the till cannot take payments there'
        + ' until there is a connection to ask it once.'));
    }
    var w;
    try { w = newWallet(m, {}); } catch (e) { return Promise.reject(e); }
    tillLoadPin(m, 1);
    return withTimeout(w.loadMint(), 25000, hostOf(m)).then(function () {
      tillLoadPin(m, -1);
      mintCacheSave(m, w);
      if (!mintCacheFor(m)) throw new Error('The keys of ' + hostOf(m) + ' could not be kept on this phone.');
      console.log('[foxy] till: the keys of ' + hostOf(m) + ' are on file');
      return m;
    }, function (e) {
      tillLoadPin(m, -1);
      throw new Error(hostOf(m) + ' did not answer, so the till cannot take payments there. ('
        + String((e && e.message) || e).slice(0, 80) + ')');
    });
  }

  /* Each of a till's mints loaded in turn (`tillMintLoad`); the first that
   * cannot be is the refusal. The whole list is pinned in the mint cache while
   * it loads: the till's record is written only once it has, so without this
   * the fifth mint asked for pushed out the first (review, cache-evict). */
  function tillMintsLoad(list) {
    list.forEach(function (m) { tillLoadPin(m, 1); });
    var unpin = function () { list.forEach(function (m) { tillLoadPin(m, -1); }); };
    return list.reduce(function (chain, m) {
      return chain.then(function () { return tillMintLoad(m); });
    }, Promise.resolve()).then(function () { unpin(); return list; }, function (e) { unpin(); throw e; });
  }

  // the mints being loaded right now, each with how many loads want it
  var tillLoading = Object.create(null);

  function tillLoadPin(mint, by) {
    var m = canonicalMint(String(mint || ''));
    if (!m) return;
    var n = (tillLoading[m] || 0) + by;
    if (n > 0) tillLoading[m] = n; else delete tillLoading[m];
  }

  /* The mints whose keys the mint cache keeps however full it is
   * (`mintCacheSave`): a payment at any of them is checked by those keys, with
   * no route and with the phone elsewhere. The open till's; every code the
   * keeper still listens on; the code a cashier works by; and any being loaded
   * now. Never throws: a cache write must not fail over this. */
  function tillPinnedMints() {
    var out = [];
    var add = function (m) {
      var c = canonicalMint(String(m || ''));
      if (c && out.indexOf(c) < 0) out.push(c);
    };
    try { Object.keys(tillLoading).forEach(add); } catch (e) {}
    try { var k = tillKeeperNow(); if (k) k.mints.forEach(add); } catch (e) {}
    try {
      var now = Date.now();
      tillPassRows().forEach(function (r) {
        if (tillListening(r, now)) tillMintsOf(r).forEach(add);
      });
    } catch (e) {}
    try { var c = tillCashierRaw(); if (c && c.pass) tillMintsOf(c.pass).forEach(add); } catch (e) {}
    return out;
  }

  /* None at launch (called as the page opens, 99-proof-lock-and-export.js).
   * The app never brings a keeper's till back (it does not keep its screens'
   * state), and the phone starts at the mint it calls home: a record left by
   * an app killed in its till outlived it, and handed the next session's
   * one-mint till a code that took the old till's mints too, and the next
   * close a way home to where that session had started (review,
   * stale-keeper). */
  function tillKeeperForget() {
    tillClear(K.tillKeeper);
    tillClear(K.tillKeeperHome);
    tillClear(K.tillTips);
  }

  /* The keeper's till while it is open (`tillKeeperOpen`): { mints, def }, the
   * default first, or null. */
  function tillKeeperNow() {
    var r = load(K.tillKeeper, null);
    if (!r || typeof r !== 'object') return null;
    var list = tillMintList(r.mints, r.def);
    return list.length ? { mints: list, def: list[0] } : null;
  }

  /* The mints a new code or request of the keeper's names: the open till's,
   * where it is open at the mint the phone is on, and that mint alone
   * otherwise. */
  function tillKeeperMints(at) {
    var k = tillKeeperNow();
    return k && k.def === canonicalMint(at || '') ? k.mints : [canonicalMint(at || '')];
  }

  /* '' where every mint of a till honours a lock, or the sentence that names
   * the first that does not. Not what each issues: a mint of the set that
   * issues no dollars is left off a dollar request (`paymentRequest`), and
   * its payer crosses into the default. */
  function tillMintsProblem(list) {
    for (var i = 0; i < list.length; i++) {
      if (!tillMintLocks(list[i])) {
        return hostOf(list[i]) + ' cannot lock a payment to this phone, so it cannot run a till with a cashier.';
      }
    }
    return '';
  }

  // the nprofile the phone answered `tillKeyMake` with, as a bare string or in JSON
  function tillProfileOf(text) {
    var t = String(text || '').trim();
    if (t.charAt(0) === '{') {
      try { var j = JSON.parse(t); t = String((j && (j.nprofile || j.to || j.nostr)) || ''); } catch (e) { t = ''; }
    }
    return TILL_TO.test(t) ? t : '';
  }

  /* A code for a cashier: a new one every time, with an id, a lock key and a
   * Nostr key of its own, so no two cashiers ever work by one code. Asking
   * again used to answer the code already live, to every cashier who asked,
   * and two tills on one code took one locked payment as two sales (the
   * payer, who made the pieces, kept a copy and paid the second till with
   * it). A code is never dropped while it is live, nor in the week after it
   * ends: eight in use and forty kept at most (`tillPassMakeNew`). The list of codes
   * (CASHIER CODES, 26p-till-tips.js) shows a code again to the cashier it was
   * made for. */
  /* The mints a new code takes payments at: those the screen names
   * (`opts.mints`, the till it opened), the mint the phone is on first, or the
   * open till's (`tillKeeperMints`). [] where the named ones are not mints
   * Foxy can hold a till to, or leave out the mint the phone is on. */
  function tillPassMints(opts, at) {
    var here = canonicalMint(at || '');
    if (!here) return [];
    if (opts && Array.isArray(opts.mints) && opts.mints.length) return tillMintList(opts.mints, here);
    return tillKeeperMints(here);
  }

  function tillPassMake(opts) {
    var named = mintUrl ? tillPassMints(opts, mintUrl) : null;
    if (named && !named.length) {
      return Promise.reject(new Error('A cashier code takes payments at the mint this phone is on, and at mints Foxy can use.'));
    }
    return tillPassMakeNew(opts);
  }

  // a code in use: not run out, and not ENDed (`tillPassEnd`)
  function tillLive(r, now) { return Number(r.exp) * 1000 > now && !r.endedAt; }

  /* A code a cashier's payment can still come by: in use, or ended or run out and inside the week after its end
   * (`TILL_LISTEN_AFTER_MS`; END does not shorten it, `tillPassEnd`). What `tillPrune`, `tillArriveOne` and
   * `tillInboxHolding` go by. */
  function tillListening(r, now) { return Number(r.exp) * 1000 + TILL_LISTEN_AFTER_MS > now; }

  /* This phone's codes that can still be paid by, or null: Seed Replace waits for them (03-seed-counters-logs.js
   * `refuseWhileSettling`). A payment by one is locked to the words its code was made under, which a Replace takes away
   * while the code goes on listening (review 2 of b32/replace-override, P1). `until`: when the last one stops. */
  function tillCodesListening() {
    var now = Date.now();
    var rows = tillPassRows().filter(function (r) { return tillListening(r, now); });
    if (!rows.length) return null;
    return { count: rows.length, live: rows.filter(function (r) { return tillLive(r, now); }).length,
             until: Math.max.apply(null, rows.map(function (r) { return Number(r.exp) * 1000 + TILL_LISTEN_AFTER_MS; })) };
  }

  /* Seed Replace's refusal while a code can still be paid by (`tillCodesListening`): what to do, where, and when it can.
   * Written by FOXY. */
  function replaceCodesWhy(codes) {
    var when = tillWhenWords(codes.until, Date.now());
    return codes.live > 0
      ? 'Cashier codes can still take payments, and those only open with your current words. Replace works ' + when + '. See POINT OF SALE > CASHIER CODES.'
      : 'An ended cashier code can still take late payments, and those only open with your current words. Replace works ' + when + '.';
  }

  /* Whose words a code's lock is (review 2 of b32/replace-override, N1 and P1). A code's payments are locked to its
   * lock row `till-<id>` ({ i, pub }, `takeLockKey`), derived from the words in use the day it was made. A Seed Replace
   * leaves the code and its row as they are, so a payment by it can be another set of words' money: these words cannot
   * take it, and holding Replace for it holds the only way back to the words that can. Asked of the phone
   * (`p2pkPubkeys` at the row's index, which moves nothing): the key it gives is the row's, or the row is other words'.
   * Kept for this page's seed (`secretEpoch`) only. A row with no index (none, or a key from before the derived ones) is
   * not known, and is treated as before: it holds, it is taken as ever, and it is never offered for a write-off. */
  var tillWordsSeen = { epoch: -1, by: /** @type {Object<string, boolean>} */ ({}) };

  // a code's lock row as an index and its public key, or null; `locks`: a written-off record's copy, where a prune let it go
  /** @param {string} passId @param {Object<string, any>=} locks */
  function tillLockAt(passId, locks) {
    var id = 'till-' + String(passId || '');
    var row = (locks && locks[id]) || lockKeys()[id] || null;
    if (!row || !Number.isInteger(row.i) || row.i < 0) return null;
    var pub = lockPubOf(row);
    return pub ? { i: row.i, pub: pub } : null;
  }

  // what the phone said of a code's lock at this seed: true (these words), false (other words), undefined (not asked, or no index)
  function tillWordsKnown(passId) {
    return tillWordsSeen.epoch === secretEpoch ? tillWordsSeen.by[String(passId || '')] : undefined;
  }

  /* The phone asked about each code not known yet at this seed. Answers what is known for them; a phone that does not
   * answer leaves a code not known. */
  /** @param {string[]} passIds @param {Object<string, any>=} locks */
  function tillWordsLook(passIds, locks) {
    var epoch = secretEpoch;
    if (tillWordsSeen.epoch !== epoch) tillWordsSeen = { epoch: epoch, by: {} };
    var ids = (passIds || []).map(String).filter(function (id, i, a) { return !!id && a.indexOf(id) === i; });
    var answer = function () {
      var out = /** @type {Object<string, boolean|undefined>} */ ({});
      ids.forEach(function (id) { out[id] = tillWordsKnown(id); });
      return out;
    };
    return ids.reduce(function (chain, id) {
      if (tillWordsSeen.by[id] !== undefined) return chain;
      var at = tillLockAt(id, locks);
      if (!at) return chain;
      var index = at.i, want = at.pub;
      return chain.then(function () {
        return nativeJson('p2pkPubkeys', { start: index, count: 1 }, 20000).then(function (j) {
          var pub = String(((j && j.pubkeys) || [])[0] || '').toLowerCase();
          if (epoch !== secretEpoch || !/^0[23][0-9a-f]{64}$/.test(pub)) return;
          tillWordsSeen.by[id] = pub === want;
        }, function (e) {
          console.warn('[foxy] till: the phone did not say whose words a cashier code is locked to:', (e && e.message) || e);
        });
      });
    }, Promise.resolve()).then(answer);
  }

  // every code a kept payment or an unanswered take of one names, asked about (before Seed Replace counts what holds it)
  function tillWordsLookHeld() {
    var ids = tillInboxRows().map(function (r) { return String(r.pass); })
      .concat(loadSwaps().filter(tillTakeSwap).map(function (s) { return String(s.till.pass || ''); }));
    return tillWordsLook(ids);
  }

  // kept payments that wait on this phone for the words their code was made under (the Replace screen says so)
  function tillOtherWordsRows() {
    return tillInboxRows().filter(function (r) { return tillWordsKnown(r.pass) === false; });
  }

  /* Why no new code is made, or '': eight in use (one ENDed or run out frees a place), or forty kept within their week
   * (one a week past its end frees a place). Each says when the first place frees. */
  // when a time comes, said: 'in 5 hours', 'in 3 days'
  function tillWhenWords(at, now) {
    var hours = Math.max(1, Math.ceil((at - now) / 3600000));
    return hours < 48 ? 'in ' + hours + ' hour' + (hours === 1 ? '' : 's') : 'in ' + Math.ceil(hours / 24) + ' days';
  }

  function tillFullWhy(rows) {
    var now = Date.now();
    var live = rows.filter(function (r) { return tillLive(r, now); });
    var when = function (at) { return tillWhenWords(at, now); };
    if (live.length >= TILL_LIVE_MAX) {
      var runs = Math.min.apply(null, live.map(function (r) { return Number(r.exp) * 1000; }));
      return 'You have ' + TILL_LIVE_MAX + ' cashier codes in use. END one you no longer need, or wait for one to run out '
        + when(runs) + '.';
    }
    if (rows.length >= TILL_PASSES_MAX) {
      var frees = Math.min.apply(null, rows.map(function (r) { return Number(r.exp) * 1000 + TILL_LISTEN_AFTER_MS; }));
      return 'You have ' + TILL_PASSES_MAX + ' cashier codes. That counts the ones in use and the ones ended or run out in the last'
        + ' week. Their cashiers may still send sales with them. You can make a new one ' + when(frees) + '.';
    }
    return '';
  }

  function tillFullError(rows) {
    var e = new Error(tillFullWhy(rows));
    /** @type {any} */ (e).tillFull = true;
    return e;
  }

  function tillPassMakeNew(opts) {
    var o = opts || {};
    if (!wallet || !mintUrl) return Promise.reject(new Error('No mint connected yet. Call FoxyWallet.connect() first.'));
    var at = canonicalMint(mintUrl);
    // the till's mints, this one first: every one of them honours a lock
    var mints = tillPassMints(o, at);
    if (!mints.length) {
      return Promise.reject(new Error('A cashier code takes payments at the mint this phone is on, and at mints Foxy can use.'));
    }
    if (!tillMintLocks()) {
      return Promise.reject(new Error(hostOf(at) + ' cannot lock a payment to this phone, so it cannot run a till with a cashier.'));
    }
    var unit = o.unit ? unitOf(o.unit) : tillUnitNow(at);
    if (unit !== 'sat' && unit !== 'usd' && unit !== 'both') return Promise.reject(new Error('A till takes sats, dollars or both.'));
    // dollars at the default, where a cashier is connected and its dollar invoices are made; the others may issue sats alone
    if (unit !== 'sat' && unitsOf(at).indexOf('usd') < 0) return Promise.reject(new Error(hostOf(at) + ' does not issue dollars.'));
    var mintsNo = tillMintsProblem(mints);
    if (mintsNo) return Promise.reject(new Error(mintsNo));
    /* Its tips: asked of this code (`o.tips`), or the open till's (`tillTipsNow`). Who they go to stays on
     * this phone's row; the code carries only whether there are any. */
    var tips;
    try { tips = o.tips !== undefined ? tipsCheck(o.tips) : tillTipsNow(); } catch (eT) { return Promise.reject(eT); }
    var label = tillLabelClean(o.label);
    /* Eight in use at most, and forty kept, live or ended within the week a payment by one may still arrive in; none
     * of them is dropped for a new one. The oldest ended one was, with its keys: its cashier's late sales were then read
     * by nobody, and deleted from the cashier's phone a week on (red team 2026-11-12, till M3). A ninth in use waits for
     * one to be ENDed or run out; a forty-first kept, for one to be a week past its end (`tillPrune`). */
    var kept = tillPrune();
    if (tillFullWhy(kept)) return Promise.reject(tillFullError(kept));
    var raw = new Uint8Array(8);
    (window.crypto || window.msCrypto).getRandomValues(raw);
    var id = hexOf(raw);
    return primeLockPool().then(function () {
      var lock = takeLockKey('till-' + id, { unit: unit });
      if (!TILL_LOCK.test(String(lock || ''))) throw new Error('This phone could not make a key for the cashier code. Try again.');
      return tillAsk('tillKeyMake', id, 20000).then(function (text) {
        var to = tillProfileOf(text);
        if (!to) throw new Error('The phone did not make an address for the cashier code. Try again.');
        var now = Date.now();
        var row = { id: id, lock: lock, lockId: 'till-' + id, to: to, unit: unit, mint: at, mints: mints,
                    exp: Math.floor((now + TILL_PASS_MS) / 1000), made: now };
        // a till in both: the main its screen chose (`opts.main`), sats where none was
        if (unit === 'both') row.main = o.main === 'usd' ? 'usd' : 'sat';
        row.tips = tips;
        // a code of version 2: whatever is sent by it names the nonce its sale's key was moved by (`tillSaleKey`)
        row.v = TILL_CODE_V;
        if (label) row.label = label;
        // a code no phone could read back (its mints' addresses too long between them) is not handed out
        if (tillPassText(row).length > TILL_TEXT_MAX) {
          tillForget(row);
          throw new Error('The till’s mints’ addresses are too long for one cashier code. Take fewer mints.');
        }
        /* Eight in use and forty kept at most, none dropped for this one (above). Made by two screens at once, the
         * second over either is not handed out: never another code's row, which is a week of a cashier's late sales. */
        var rows = tillPrune();
        if (tillFullWhy(rows)) { tillForget(row); throw tillFullError(rows); }
        rows = rows.concat([row]);
        try { mustSave(K.tillPasses, rows); }
        catch (e) { tillForget(row); throw e; }
        // and on the list of codes, which outlives the rows and their keys (PAST, `tillPassList`)
        tillLogAdd(row);
        console.log('[foxy] till: a cashier code was made, ' + unit + ' at ' + hostOf(at)
          + (mints.length > 1 ? ' and ' + (mints.length - 1) + ' other mint(s)' : '') + ', for 72 hours');
        // and the phone listens for it from now on
        Promise.resolve().then(function () { return FoxyWallet.tillListen(); }).then(null, function () {});
        return { text: tillPassText(row), id: id, exp: row.exp, mints: mints, main: tillMainOf(row), tips: tillTipsOn(row), label: label };
      }, function (e) {
        dropLockKey('till-' + id);
        throw e;
      });
    });
  }

  /* ---- the keeper hears a payment ---- */

  function tillSeenList() {
    var l = load(K.tillSeen, []);
    return Array.isArray(l) ? l : [];
  }

  function tillSeenAdd(proofs) {
    var have = tillSeenList();
    (proofs || []).forEach(function (p) {
      var s = p && typeof p.secret === 'string' ? p.secret : '';
      if (s && have.indexOf(s) < 0) have.push(s);
    });
    save(K.tillSeen, have.slice(-TILL_SEEN_MAX));
  }

  function tillInboxRows() {
    var l = load(K.tillInbox, []);
    return Array.isArray(l) ? l.filter(function (r) { return r && typeof r.pass === 'string' && typeof r.body === 'string'; }) : [];
  }

  /* Kept rows still to be taken: of a cashier code of this phone's whose window is open (`tillArriveOne` takes nothing
   * after it). Locked to this seed's keys, so a seed replacement waits for them (`settling`). */
  function tillInboxWaiting() {
    return tillInboxHolding().length;
  }

  // the rows themselves (`tillInboxWaiting`), for a Replace that writes them off (98a-replace-write-off.js)
  function tillInboxHolding() {
    var now = Date.now();
    /* A row kept unchecked counts too: it is kept only after its sale key's lock check (`tillArriveOne`), so it is money locked to a key
     * this seed derives, kept because the mint's keys could not be read then; left out, words replaced meanwhile lost it (review of the
     * audit fixes, 2). Anybody who has seen a cashier code can post such rows, so no more of them a code count than the inbox keeps
     * (TILL_INBOX_UNCHECKED_MAX), and none once the code's listen has ended: a flood holds Replace no longer than that. */
    var unchecked = /** @type {Object<string, number>} */ ({});
    return tillInboxRows().filter(function (r) {
      var pass = tillPassById(String(r.pass || ''));
      /* Not a row of another set of words' (`tillWordsKnown`): these words cannot take it, and held for it, Replace back to
       * the words that can was refused too (review 2 of b32/replace-override, P1). It stays, and is taken when they are back. */
      if (pass && tillWordsKnown(pass.id) === false) return false;
      /* A row kept checked holds Replace whatever its code's date: `tillArriveOne` takes a kept row after the code's week as well, and
       * `tillPrune` keeps its code; let go at the week, a mint down for ten days then lost it to new words (outside red team 2, RT-JS4). */
      if (!r.unchecked) return !!pass;
      if (!pass || !tillListening(pass, now)) return false;
      var id = String(r.pass);
      unchecked[id] = (unchecked[id] || 0) + 1;
      return unchecked[id] <= TILL_INBOX_UNCHECKED_MAX;
    });
  }

  function tillInboxKey(passId, j) {
    return passId + ':' + piecesFingerprint(j.proofs || []);
  }

  // the secrets a kept body names, read again from its text
  function tillBodySecrets(body) {
    var j = null;
    try { j = JSON.parse(String(body || '')); } catch (e) { j = null; }
    var list = j && Array.isArray(j.proofs) ? j.proofs : [];
    return list.map(function (p) { return p && typeof p.secret === 'string' ? p.secret : ''; }).filter(Boolean);
  }

  /* Kept for later: the phone is at another mint, or has no route. `mustSave`,
   * because this body is the only copy of the money the phone has read: the
   * relay will send it again only while it is inside the inbox's window.
   * Kept once by its pieces, whatever id it came under; and past the cap
   * refused (a throw), never written over a row kept before it. */
  /* `unchecked`: kept before the mint's keys could check it (no keys on file, or keysets they do not name), held to
   * TILL_INBOX_UNCHECKED_MAX by its code. */
  /* `otherWords`: kept because its code is locked to other words than the phone's (`tillWordsKnown`), marked so; what
   * decides is always the phone's answer at the time, never the mark. */
  /** @param {string} passId @param {any} j @param {string} body @param {boolean=} unchecked @param {boolean=} otherWords */
  function tillInboxKeep(passId, j, body, unchecked, otherWords) {
    var key = tillInboxKey(passId, j);
    var rows = tillInboxRows();
    var had = rows.filter(function (r) { return r.key === key; })[0];
    if (had) {
      if (otherWords && !had.otherWords) { had.otherWords = true; save(K.tillInbox, rows); }
      return;
    }
    var mine = Object.create(null);
    (j.proofs || []).forEach(function (p) { if (p && typeof p.secret === 'string') mine[p.secret] = true; });
    if (rows.some(function (r) { return tillBodySecrets(r.body).some(function (s) { return mine[s]; }); })) return;
    if (rows.length >= TILL_INBOX_MAX) throw new Error('the till’s inbox holds ' + TILL_INBOX_MAX + ' already; the relays still hold this one');
    if (unchecked && rows.filter(function (r) { return r.pass === passId && r.unchecked; }).length >= TILL_INBOX_UNCHECKED_MAX) {
      throw new Error('the till’s inbox holds ' + TILL_INBOX_UNCHECKED_MAX + ' unchecked payments by this code already; the relays still hold this one');
    }
    var bytes = rows.reduce(function (n, r) { return n + r.body.length; }, 0);
    if (bytes + String(body).length > TILL_INBOX_BYTES) throw new Error('the till’s inbox is full; the relays still hold this one');
    var row = /** @type {any} */ ({ key: key, pass: passId, body: body, at: Date.now() });
    if (unchecked) row.unchecked = true;
    if (otherWords) row.otherWords = true;
    rows.push(row);
    mustSave(K.tillInbox, rows);
  }

  function tillInboxDrop(key) {
    var rows = tillInboxRows();
    var left = rows.filter(function (r) { return r.key !== key; });
    if (left.length !== rows.length) save(K.tillInbox, left);
  }

  /* A wallet holding `mint`'s keys, to check signatures by, asking the mint
   * nothing: the connected one at that mint (whose key chain holds every
   * unit's keysets), or one built from the keys kept on file for it
   * (`mintCacheFor`), which a keeper has for the mint it made the code at.
   * Null when neither is here. */
  var tillCheckers = {};

  function tillKeysAt(mint, unit) {
    var m = canonicalMint(mint || '');
    if (!m) return null;
    if (wallet && canonicalMint(mintUrl || '') === m) {
      var u = unitOf(unit) || 'sat';
      return u === 'sat' ? wallet : (unitWalletNow(u) || wallet);
    }
    var c = mintCacheFor(m);
    var CT = window.CashuTS;
    if (!c || !CT || !CT.Wallet || typeof CT.Wallet.prototype.loadMintFromCache !== 'function') return null;
    var hit = Object.prototype.hasOwnProperty.call(tillCheckers, m) ? tillCheckers[m] : null;
    if (hit && hit.at === c.at) return hit.w;
    try {
      var w = newWallet(m, {});
      w.loadMintFromCache(c.info, c.keys);
      tillCheckers[m] = { at: c.at, w: w };
      return w;
    } catch (e) {
      console.warn('[foxy] till: the keys kept for ' + hostOf(m) + ' would not load:', (e && e.message) || e);
      return null;
    }
  }

  /* The mint whose keys a payment to an open request needs, and does not
   * have on file: { mint, fresh } or null. Only for a mint the request lists
   * (a till's, `open.mints`) other than the one the phone is on, whose keys
   * are not here at all, or name none of the keysets its pieces are in
   * (`fresh`: asked again over what is on file). Read from the body as it
   * came, before anything is checked; `readPayment` checks it all after. */
  function tillKeysWanted(body, here) {
    var j = null;
    try { j = parseBody(String(body || '')); } catch (e) { j = null; }
    if (!j || typeof j !== 'object' || typeof j.id !== 'string' || typeof j.mint !== 'string') return null;
    var open = Object.prototype.hasOwnProperty.call(openRequests, j.id) ? openRequests[j.id] : null;
    if (!open) { var again = paidAgainFor(j.id, j.proofs); if (again) open = again.open; }
    if (!open || !Array.isArray(open.mints)) return null;
    var mint = canonicalMint(j.mint);
    if (!mint || mint === canonicalMint(String(here || ''))) return null;
    if (!open.mints.some(function (m) { return canonicalMint(String(m || '')) === mint; })) return null;
    var kw = tillKeysAt(mint, recordUnit(open));
    if (!kw) return { mint: mint, fresh: false };
    var sets = keysetsOf(mint, kw);
    var proofs = Array.isArray(j.proofs) ? j.proofs : [];
    var unknown = !sets || proofs.some(function (pr) { return pr && typeof pr === 'object' && !keysetUnit(mint, pr.id, kw, sets); });
    return unknown ? { mint: mint, fresh: true } : null;
  }

  /* Whether the mint itself turned a delivery down: a refusal it gave (a 4xx in its own JSON, a coded error, signatures
   * that do not verify), and not a mint too busy for its own lock, which Nutshell says as a 400 and means "again in a
   * moment", nor a proxy's page (an HTML 403 or 408 is not the mint's word), nor "too many" or "too soon" (408, 425,
   * 429). Anything else (no answer, a 5xx, no route) is worth another go.
   *
   * NOT AN ENDING (review 2026-11-20, M1). Every delivery this phone has checked by the mint's own keys is real ecash
   * the payer can no longer take back, and one answer never drops it: a refusal is written on its row and counted
   * (`refusedNote`), and only a row the mint has refused so over days is set aside (`tillSetAside`, `cidTakeIn` keeps
   * one until a day before its locktime). What drops a delivery is the mint's NUT-07 saying every piece of it is spent
   * (`spentAtMint`). */
  function tillMintSaidNo(e) {
    var why = String((e && e.message) || e || '');
    if (lockBusy(why) || /database lock|no route|connection|timed? ?out|did not answer|not answering|offline|\bTor\b/i.test(why)) return false;
    var status = (e && typeof e === 'object') ? Number(e.status || (e.response && e.response.status)) || 0 : 0;
    if (status === 408 || status === 425 || status === 429) return false;
    if (status && !mintCodeOf(e) && !(e.body && typeof e.body === 'object')) return false;
    if (mintRefused(e)) return true;
    // a coded answer that is not final (pieces pending, a code in neither NUT table) is not one, whatever its words
    if (mintCodeOf(e)) return false;
    return /verif|invalid|signature|unknown keyset|witness|not allowed|unbalanced|outputs? .*(signed|already)/i.test(why);
  }

  /* Whether the mint says, by NUT-07, that every one of these pieces is spent: the one answer a delivery is dropped on as
   * taken already. A refusal that says "spent" is a word to check (gonuts says "proof is pending" with the same 11001, a
   * proxy may say anything); asked of a wallet at the pieces' mint. Resolves false where it cannot be asked. */
  function spentAtMint(mint, unit, proofs) {
    var w = null;
    try { w = tillKeysAt(mint, unit); } catch (x) { w = null; }
    if (!w || !proofs.length) return Promise.resolve(false);
    return statesOf(w, proofs).then(function (states) {
      return !!states && states.length === proofs.length && states.every(function (st) { return st === 'SPENT'; });
    }, function () { return false; });
  }

  /* A delivery kept in the till's inbox that the mint refused (`tillMintSaidNo`): the refusal written on its row. Refused
   * so over days (`refusedLongEnough`), its pieces are set aside where the person can see them, out of the balance
   * (`setAsideKeep`, said by `_onSetAside`), its row goes and its pieces are marked seen, so a relay's copy of it is not
   * asked about again; the sale's key stays, since the pieces kept apart are locked to it. Answers 'refused' when set
   * aside, else 'kept'. */
  function tillRefusedKeep(at, e, mint, unit, proofs) {
    var rows = tillInboxRows();
    var row = rows.filter(function (r) { return r.key === at; })[0];
    if (!row) return 'kept';
    var due = refusedNote(row, e);
    save(K.tillInbox, rows);
    if (!due) return 'kept';
    var got = setAsideKeep(mint, unit, proofs);
    if (!(got.added > 0) && got.left > 0) return 'kept';
    tillSeenAdd(proofs);
    tillInboxDrop(at);
    console.warn('[foxy] till: a payment from a cashier the mint has refused ' + row.nv.n + ' times since '
      + new Date(Number(row.nv.first) || Date.now()).toISOString() + ' is set aside, out of the balance, where it can be seen');
    if (got.added > 0 && typeof FoxyWallet._onSetAside === 'function') {
      try { FoxyWallet._onSetAside([{ host: hostOf(mint), mint: canonicalMint(String(mint || '')), unit: unitOf(unit) || 'sat', amount: got.added, left: got.left }]); } catch (x) {}
    }
    return 'refused';
  }

  /* One payment at a time: two deliveries of the same money read in the same
   * second would otherwise both be past the seen check before either landed. */
  var tillArriving = Promise.resolve();

  function tillArrived(passId, body) {
    var run = tillArriving.then(function () {
      var text = typeof body === 'string' ? body : (body && typeof body === 'object' ? JSON.stringify(body) : '');
      if (text && text.length <= 1024) {
        var j = null;
        try { j = JSON.parse(text); } catch (e) { j = null; }
        if (j && typeof j === 'object' && !Array.isArray(j) && j.tillAck === 1 && typeof j.id === 'string' && typeof j.tok === 'string') {
          return tillAckArrived(passId, j);
        }
      }
      return tillArriveOne(passId, body);
    });
    tillArriving = run.then(function () {}, function () {});
    return run;
  }

  /* Keeper -> guest confirmation: sent only after the keeper's phone has taken (or already seen) the payment.
   * Never throws or blocks the keeper's take. Older Build 34 keepers ignore `j.ack` and send none. */
  function tillSendAck(j) {
    try {
      if (!j || typeof j.ack !== 'string' || !/^nprofile1[0-9a-z]{20,}$/i.test(j.ack)) return;
      if (typeof j.ackTok !== 'string' || !/^[0-9a-f]{64}$/.test(j.ackTok)) return;
      if (typeof j.id !== 'string' || !j.id || j.id.length > 128) return;
      if (!routeOpen()) return;
      deliverOverNostr(j.ack, JSON.stringify({ tillAck: 1, id: j.id, tok: j.ackTok })).then(null, function () {});
    } catch (e) {}
  }

  /* Guest receives keeper confirmation: erase the hidden outbox copy ONLY when `ackId`, `id`, and the 256-bit `tok`
   * match an unconfirmed outbox row (and all parts of a multi-part delivery are confirmed). */
  function tillAckArrived(ackId, j) {
    var id = String(ackId || '');
    if (!TILL_ID.test(id) || typeof j.tok !== 'string' || !/^[0-9a-f]{64}$/.test(j.tok)) return 'refused';
    var msgId = String(j.id || '');
    var rows = tillOutboxRows();
    var idx = -1;
    var partIdx = -1;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r || r.ackId !== id || r.ackTok !== j.tok) continue;
      var baseId = 'till:' + r.passId + ':' + r.n;
      if (msgId === baseId) { idx = i; partIdx = -1; break; }
      if (msgId.indexOf(baseId + '.') === 0) {
        var k = Number(msgId.slice(baseId.length + 1));
        if (Number.isInteger(k) && k >= 0) { idx = i; partIdx = k; break; }
      }
    }
    if (idx < 0) return 'refused';
    var row = rows[idx];
    var totalParts = Math.max(Number(row.partsCount) || 0, tillParts(row).length, 1);
    var allDone = false;
    if (totalParts > 1) {
      if (partIdx < 0 || partIdx >= totalParts) return 'refused';
      var acked = Array.isArray(row.partsAcked) ? row.partsAcked.slice() : [];
      if (acked.indexOf(partIdx) < 0) acked.push(partIdx);
      row.partsAcked = acked;
      row.partsCount = totalParts;
      allDone = acked.length >= totalParts;
    } else {
      if (partIdx >= 0 && partIdx !== 0) return 'refused';
      allDone = true;
    }
    if (allDone) {
      var kept = rows.filter(function (_, k) { return k !== idx; });
      mustSave(K.tillOutbox, kept);
      if (row.hash) tillSessionAmend(row.hash, { tillSent: true, tillConfirmed: true });
      // drop the ack key once no remaining outbox row needs it
      if (!kept.some(function (x) { return x && x.ackId === id; })) {
        tillAsk('tillKeyDrop', id, 5000).then(null, function () {});
      }
      tillRetryArm();
      tillHistoryChanged();
    } else {
      mustSave(K.tillOutbox, rows);
    }
    return 'ack';
  }

  /* What a cashier sent, checked and taken: 'taken', 'kept' (for later),
   * 'seen' (taken already) or 'refused'. Never rejects: the phone calls this
   * and has nobody to tell.
   *
   * A CASHIER CODE is a QR code at a counter, so anybody who has seen one
   * can write to this function: its key and its Nostr address are in it.
   * So nothing is kept, and nothing is sent to the mint, until it is shown
   * to be the mint's own ecash: of one of the code's mints, in its unit by
   * its keysets, every piece carrying a DLEQ that verifies against that
   * mint's keys, no
   * piece named twice, none seen before, and small. Only the lock was
   * checked, which anybody can write: unsigned bodies were kept, swapped
   * again on every listen, pushed real ones out of the inbox and filled the
   * store (review w3). */
  // when each mint's keys were last asked for by a delivery (`TILL_KEYS_AGAIN_MS`)
  var tillKeysAsked = /** @type {Object<string, number>} */ ({});
  // a delivery the keys asked for were good for (taken, or taken already): the next may ask at once
  function tillKeysAnswered(mint) {
    return function (got) {
      if (got === 'taken' || got === 'seen') delete tillKeysAsked[mint];
      return got;
    };
  }

  /* `loaded`: the mint's keys were asked for once already on this reading. `looked`: the phone asked whose words its code's
   * lock is (`tillWordsLook`). */
  /** @param {string} passId @param {any} body @param {any=} loaded @param {boolean=} looked */
  function tillArriveOne(passId, body, loaded, looked) {
    /* A refusal drops a kept copy only once the mint itself has said no
     * (`key`, below), or the mint's own keys have: a check that fails here for
     * want of something on this phone (the mint's keys, say) leaves money kept
     * before where it is. */
    var key = '';
    var refuse = function (why) {
      console.warn('[foxy] till: a payment from a cashier was not taken: ' + why);
      if (key) tillInboxDrop(key);
      return 'refused';
    };
    var id = String(passId || '');
    var pass = TILL_ID.test(id) ? tillPassById(id) : null;
    if (!pass) return refuse('no cashier code of this phone’s has that id');
    var text = typeof body === 'string' ? body : (body && typeof body === 'object' ? JSON.stringify(body) : '');
    // (a delivery kept in the inbox came inside the code's week, and is taken whenever it can be: `tillPrune` keeps its code)
    if (!tillListening(pass, Date.now())
      && !tillInboxRows().some(function (r) { return r.pass === id && r.body === text; })) return refuse('that cashier code ended too long ago');
    if (text.length > TILL_BODY_MAX) return refuse('it is larger than any payment (' + text.length + ' characters)');
    var j = null;
    try { j = JSON.parse(text); } catch (e) { j = null; }
    if (!j || typeof j !== 'object' || Array.isArray(j)) return refuse('it is not a payment');
    var mint = typeof j.mint === 'string' ? canonicalMint(j.mint) : '';
    if (!mint || !tillHasMint(pass, mint)) return refuse('it is not at a mint the code takes');
    // in what the code takes: its one unit, or for 'both' the sats or dollars the delivery says it is in
    var unit = unitOf(j.unit) || 'sat';
    if (!tillTakesUnit(pass, unit)) return refuse('it is not in the code’s unit');
    var proofs = Array.isArray(j.proofs) ? j.proofs.filter(function (p) { return p && typeof p === 'object'; }) : [];
    if (!proofs.length || proofs.length > TILL_PROOFS_MAX || proofs.length !== j.proofs.length) return refuse('it holds no usable proofs');
    if (repeatedProof(proofs)) return refuse('it names the same ecash more than once');
    if (!proofs.every(function (pr) {
      return typeof pr.secret === 'string' && typeof pr.C === 'string' && typeof pr.id === 'string' && satsOf(pr.amount) > 0;
    })) return refuse('it holds a proof Foxy cannot read');
    /* Locked to the key of the sale it names (`n`, `tillSaleKey`), never to
     * the code's own: a payment locked to the code's key L is what one payer
     * could hand to two tills. Only a code made before every sale had its own
     * key (no `v` on its row) still takes ecash locked to L, from a cashier
     * still sending what it took by it. */
    var sale = null;
    if (j.n !== undefined) {
      if (typeof j.n !== 'string' || !TILL_NONCE.test(j.n)) return refuse('it names no sale Foxy can read');
      try { sale = tillSaleKey(pass.lock, j.n); } catch (eS) { return refuse('it names no sale Foxy can read'); }
    } else if (Number(pass.v) >= TILL_CODE_V) {
      return refuse('it names no sale, and every sale by this code has a key of its own');
    }
    var lockNow = sale ? sale.pub : pass.lock;
    if (!proofs.every(function (pr) { return onlyLockedTo(pr, lockNow); })) {
      return refuse(sale ? 'it is not locked to the key of the sale it names' : 'it is not locked to the code’s key');
    }
    var kw = tillKeysAt(mint, unit);
    var sets = kw ? keysetsOf(mint, kw) : null;
    var known = !!sets && proofs.every(function (pr) { return !!keysetUnit(mint, pr.id, kw, sets); });
    /* No keys on file for its mint, or a keyset they do not name (the mint has
     * made a new one since): with a route, asked for once and read again; with
     * none, kept as it is, to be read when there is one (`tillDrain`). It was
     * refused, and nothing asked for the keys again: a cashier's payment at a
     * mint whose keys had gone was refused on every listen for good, with the
     * cashier's outbox saying it was sent (review, cache-evict). Nothing here
     * is checked yet, so it is kept only within the inbox's own cap. */
    if (!kw || !known) {
      var here = !!wallet && canonicalMint(mintUrl || '') === mint;
      /* Asked of the mint no more than once a minute (`TILL_KEYS_AGAIN_MS`): each delivery in keysets nobody has read asked it
       * again, a flood of them a flood of requests (POS-H8). Asked lately, it is kept unchecked, and read on a later listen. */
      var askedLately = Number(tillKeysAsked[mint]) > 0 && Date.now() - tillKeysAsked[mint] < TILL_KEYS_AGAIN_MS;
      if (!loaded && !here && wallet && routeOpen() && !claimAway && !askedLately) {
        tillKeysAsked[mint] = Date.now();
        return tillMintLoad(mint, !!kw).then(function () {
          return Promise.resolve(tillArriveOne(passId, body, true)).then(tillKeysAnswered(mint));
        }, function (e) {
          try { tillInboxKeep(id, j, text, true); }
          catch (eK) { return refuse('the keys of ' + hostOf(mint) + ' could not be had, and it could not be written down ('
            + ((eK && eK.message) || eK) + ')'); }
          console.warn('[foxy] till: a payment from a cashier is kept until the keys of ' + hostOf(mint) + ' can be had:',
            (e && e.message) || e);
          return 'kept';
        });
      }
      /* At the mint the phone is on: its keys read again, once, and the payment read again. A mint that made a new
       * keyset since the phone last read them had every cashier's payment refused here (red team 2026-11-22, P2-M11). */
      if (here && !loaded && routeOpen() && !claimAway && !askedLately) {
        tillKeysAsked[mint] = Date.now();
        var uw = (unitOf(unit) || 'sat') !== 'sat' ? unitWalletNow(unit) : null;
        /* Read again only when the read came: one that did not (no answer, the mint down), the wallet's or the unit wallet's, keeps the
         * payment unchecked, as `cidBare` does. Read as if it came, its keyset still unknown, the payment was refused and a row kept in
         * the inbox dropped, for good once the code's listen window had closed (external audit 2026-11-23, B3-H3). */
        var keepIt = function (why) {
          try { tillInboxKeep(id, j, text, true); }
          catch (eK) { return refuse(why + ', and it could not be written down (' + ((eK && eK.message) || eK) + ')'); }
          console.warn('[foxy] till: a payment from a cashier is kept until ' + why + ' can be read again');
          return 'kept';
        };
        return keysReadAgain(mint).then(function (fresh) {
          if (!fresh) return false;
          return uw && typeof uw.loadMint === 'function' ? Promise.resolve(uw.loadMint(true)).then(function () { return true; }, function () { return false; }) : true;
        }).then(function (read) {
          if (!read) return keepIt('the keys of ' + hostOf(mint));
          return Promise.resolve(tillArriveOne(passId, body, true)).then(tillKeysAnswered(mint));
        });
      }
      if (!kw || !loaded) {
        if (here && loaded) return refuse('its pieces are not of ' + hostOf(mint) + '’s keysets');
        try { tillInboxKeep(id, j, text, true); }
        catch (e) { return refuse('this phone has no keys for it on file, and it could not be written down (' + ((e && e.message) || e) + ')'); }
        console.log('[foxy] till: a payment from a cashier is kept until the keys of ' + hostOf(mint) + ' can be had');
        return 'kept';
      }
    }
    /* From here every check is against the mint's own keys, as it gave them:
     * one that fails is the mint's no, and a copy kept before goes with it. */
    key = tillInboxKey(id, j);
    if (!sets || !proofs.every(function (pr) { return keysetUnit(mint, pr.id, kw, sets) === unit; })) {
      return refuse('its pieces are not of ' + hostOf(mint) + '’s ' + unit + ' keysets');
    }
    /* A keyset the mint lists with no keys here (one it has retired: `/v1/keys` gives the active ones alone, so a page made after the
     * retirement has none of it): its keys asked for by id, paced as above, and the payment read again; not had, kept unchecked. It was
     * refused as a signature that does not check out and a kept copy dropped, for good: the pieces are locked to this phone's sale key
     * and nobody else can spend them (outside red team 2, RT-JS2). `loaded` 'keyset': asked for on this reading already.
     * Only an id the mint lists exactly, in this unit (`keysetsExact`): a prefix of a long id, or another unit's, never brings keys, and
     * kept for them a made-up payment held Seed Replace; it is the mint's no, as it was. And only no answer keeps it: a mint that
     * answered with no keys, or keys that do not make the id, said no (review of the RT-JS2 fix, finding 1). */
    var noKeys = keysMissingIds(kw, proofs);
    if (noKeys.length) {
      if (!keysetsExact(sets, proofs.filter(function (pr) { return noKeys.indexOf(pr.id) >= 0; }), unit)) {
        return refuse('its pieces do not name a keyset of ' + hostOf(mint) + '’s by its whole id');
      }
      var keyNo = key;
      // (nothing is the mint's no yet: a kept copy stays)
      key = '';
      var keepNoKeys = function (why) {
        try { tillInboxKeep(id, j, text, true); }
        catch (eK) { return refuse(why + ', and it could not be written down (' + ((eK && eK.message) || eK) + ')'); }
        console.warn('[foxy] till: a payment from a cashier is kept until ' + why + ' can be had');
        return 'kept';
      };
      var keysLately = Number(tillKeysAsked[mint]) > 0 && Date.now() - tillKeysAsked[mint] < TILL_KEYS_AGAIN_MS;
      if (loaded !== 'keyset' && (loaded || !keysLately) && routeOpen() && !claimAway) {
        tillKeysAsked[mint] = Date.now();
        return keysFetchMissing(kw, noKeys).then(function (had) {
          if (had === 'no') { key = keyNo; return refuse(hostOf(mint) + ' gave no keys for the keyset it names'); }
          if (had !== 'had') return keepNoKeys('the keys of a keyset of ' + hostOf(mint) + ' it is in');
          return Promise.resolve(tillArriveOne(passId, body, 'keyset')).then(tillKeysAnswered(mint));
        });
      }
      return keepNoKeys('the keys of a keyset of ' + hostOf(mint) + ' it is in');
    }
    var kAudit = dleqAudit(kw, proofs);
    if (kAudit.invalid || !mintSigned(kw, proofs, kAudit)) return refuse('the mint’s signature on it does not check out');
    key = '';
    var seen = tillSeenList();
    if (proofs.some(function (pr) { return seen.indexOf(pr.secret) >= 0; })) {
      console.log('[foxy] till: a payment from a cashier that was taken already, read again; nothing more taken');
      tillInboxDrop(tillInboxKey(id, j));
      tillSendAck(j);
      return 'seen';
    }
    /* Locked to other words than the phone's (a code made before a Seed Replace, still listening after it): kept, marked,
     * and not tried, since these words cannot take it. It is taken once its words are this phone's again (review 2 of
     * b32/replace-override, P1). Not asked of the phone yet: asked, and read again. */
    var words = tillWordsKnown(id);
    if (words === undefined && !looked) {
      return tillWordsLook([id]).then(function () { return tillArriveOne(passId, body, loaded, true); });
    }
    if (words === false) {
      try { tillInboxKeep(id, j, text, false, true); }
      catch (e) { return refuse('it could not be written down (' + ((e && e.message) || e) + ')'); }
      console.warn('[foxy] till: a payment from a cashier is locked to the words this phone had when its code was made; it is kept until those words are this phone’s again');
      return 'kept';
    }
    /* With a route, and no late claim visiting elsewhere: otherwise kept for
     * later. At the mint the phone is on, or at another of the code's, taken
     * there by a wallet made for it (`away`), the phone staying where it is. */
    if (!wallet || !routeOpen() || claimAway) {
      try { tillInboxKeep(id, j, text); }
      catch (e) { return refuse('it could not be written down (' + ((e && e.message) || e) + ')'); }
      console.log('[foxy] till: a payment from a cashier is kept until this phone is online, to be taken at ' + hostOf(mint));
      return 'kept';
    }
    var token;
    try { token = encodeToken(mint, proofs, unit); }
    catch (e) { return refuse('it would not make a token'); }
    /* The sale's key noted before anything spends it: `lockKeyMatching` finds
     * l + t by it, here and on any later try of this ecash. */
    if (sale) {
      try { tillSaleKeep(sale.pub, pass.lock, sale.t); }
      catch (e) {
        try { tillInboxKeep(id, j, text); } catch (eK) {}
        return 'kept';
      }
    }
    var at = tillInboxKey(id, j);
    var away = canonicalMint(mintUrl || '') !== mint;
    /* Its QUICK CODE (09a-payment-words.js), as the payer and the cashier show it: a sale paid by Lightning by the invoice's
     * payment hash (`payHash`), one paid with the payer's own pieces by their fingerprint (`codeOf`), and a body that says
     * neither (a cashier before this) none: its pieces may be minted for an invoice, and their fingerprint is nobody's code. */
    var codeHow = (typeof j.payHash === 'string' && /^[0-9a-f]{64}$/.test(j.payHash)) ? { payHash: j.payHash }
      : j.codeOf === 'pieces' ? {} : { noCode: true };
    /* What the cashier says of its sale goes on the swap's record as well (`tillRec`, swapGuard's `till`): a phone that
     * dies after the swap and before the row is marked has its recovery mark it and pass its tip on (`tillSaleFiled`,
     * 15-receiving.js `recoverSwaps`). They were lost (red team 2026-11-22, POS-C8). */
    var tillRec = tillSaleRec(id, j, unit, proofs);
    /* and when this phone first read it, by its own clock: the copy kept in the inbox says when it came, else now. An ended
     * code's tips go by this, never by the cashier's word of when it sold (`tillSaleFiled`, neon CRIT-03). */
    var keptRow = tillInboxRows().filter(function (x) { return x.key === at; })[0];
    tillRec.arrived = keptRow && Number(keptRow.at) > 0 ? Math.min(Number(keptRow.at), Date.now()) : Date.now();
    // (held to the request rule: a cashier's delivery replayed after it was taken is refused, and burns, `requestTurned`)
    return requestTurned(mint, unit, away, function () {
      return FoxyWallet.receiveToken(token, Object.assign({ till: true, memo: 'till', away: away, tillRec: tillRec, runKind: 'till' }, codeHow));
    }).then(function (r) {
      tillSeenAdd(proofs);
      if (sale) tillSaleDrop(sale.pub);
      tillInboxDrop(at);
      console.log('[foxy] till: a payment from a cashier was taken in');
      if (r && r.hash) tillSaleFiled(tillRec, r.hash, r, unit, mint);
      tillSendAck(j);
      return 'taken';
    }, function (e) {
      var why = String((e && e.message) || e);
      /* Never dropped on one answer (review 2026-11-20, M1): kept in the inbox, and taken on a later listen. */
      var later = function () {
        try { tillInboxKeep(id, j, text); } catch (eK) {}
        console.warn('[foxy] till: a payment from a cashier could not be taken yet, kept to try again:', why);
        // the mint could not verify it: its keysets read again for the next listen
        var reread = notIssued(e) ? keysReadAgain(mint) : Promise.resolve(false);
        return reread.then(function () { return tillMintSaidNo(e) ? tillRefusedKeep(at, e, mint, unit, proofs) : 'kept'; });
      };
      // spent, as the mint's NUT-07 says of every piece: taken already, and dropped
      if (takenAlready(e, /already|spent/i)) {
        return spentAtMint(mint, unit, proofs).then(function (gone) {
          if (!gone) return later();
          tillSeenAdd(proofs);
          if (sale) tillSaleDrop(sale.pub);
          key = at;
          return refuse('the mint has it as spent already');
        });
      }
      return later();
    });
  }

  /* What a cashier's delivery says of its sale, as a swap's record keeps it (`swapGuard`'s `till`): the code, whether it
   * is no sale, the other unit it was counted in, and its tip, sale and pieces' sum (`tillTipOfBody`). Nothing spendable. */
  function tillSaleRec(passId, j, unit, proofs) {
    var whole = function (x) { var n = Number(x); return Math.floor(n) === n && n >= 0 ? n : null; };
    return { pass: String(passId || ''), notSale: j.notSale === true,
      across: (j.forUnit === 'usd' || j.forUnit === 'sat') && j.forUnit !== unit ? { unit: j.forUnit, value: Number(j.value) || 0, rate: Number(j.rate) || 0 } : null,
      tip: whole(j.tip), base: whole(j.base), sum: Math.floor(sumProofs(proofs)) || 0, at: whole(j.at),
      // the sale it names: its deliveries share one tip (`tipNonceTake`)
      n: typeof j.n === 'string' && TILL_NONCE.test(j.n) ? j.n : '' };
  }

  /* A cashier's payment, filed under `hash` (taken at once, or found by a recovery after a kill): what the cashier says
   * of its sale goes on the row, and its tip is passed on where the code offers tips. `r` is what landed ({ amount } or
   * receiveToken's answer). Both are kept from doing anything twice: the marks are the same each time, and a sale's tip
   * is passed on once (`tipForward`, by its hash). */
  function tillSaleFiled(t, hash, r, unit, mint) {
    if (!t || typeof t !== 'object' || !hash) return;
    /* What the cashier says of its sale, on this phone's row: no sale (short, or not one it could count toward, or a
     * sale paid already), the keeper's to give back; or paid in the other unit, counted as so much of the sale's at
     * a price. Words for the books only: the money is what came, in its own unit. */
    var marks = tillSaleMarks({ notSale: t.notSale === true, across: t.across || null });
    if (Object.keys(marks).length) {
      try { amendTx(hash, marks); } catch (eM) { console.warn('[foxy] till: a payment’s row could not be marked:', (eM && eM.message) || eM); }
    }
    /* Its tip, where the code offers tips: the cashier says how much of it was the tip (`tip`, in
     * its unit), and this phone's own row of the code says who it goes to (08f-till-tips.js). Never
     * more than what came in, and none on a payment that is no sale. */
    var pass = tillPassById(t.pass);
    if (marks.tillNotSale || !pass) return;
    /* Not for a sale made after the keeper ended the code (END THIS CODE): what still comes by it is taken, and its tip
     * stays with the keeper (red team 2026-11-22, DEP-T2). A sale made before, whose payment arrives late, passes its tip
     * on as any other: the time is the cashier's (`at`, in seconds, never later than now); a cashier's payment that does
     * not say it is taken as made after. */
    var soldAt = Number(t.at) > 0 ? Number(t.at) * 1000 : 0;
    /* The cashier's time is its own word, and `at: 1` passed for any sale (neon CRIT-03): an ended code's tip goes only for
     * a delivery this phone itself first read within the code's listen after the end (TILL_LISTEN_AFTER_MS, `arrived`, its
     * own clock; a record from before this has none, and passes none), and never for a sale said to be made before the code
     * was. Not fifteen minutes: Foxy reads deliveries only while it is open, and a sale sent before END, or by a cashier
     * back online after it, kept its honest tip from the staff (review of b32/wallet, F1). After END a cashier can deliver
     * only real money, and each delivery's tip is held to its share of the sale as before. */
    var arrived = Number(t.arrived) || 0;
    if (pass.endedAt && !(soldAt > 0 && soldAt <= Number(pass.endedAt) && soldAt <= Date.now()
      && arrived > 0 && arrived <= Number(pass.endedAt) + TILL_LISTEN_AFTER_MS)) {
      if (Number(t.tip) > 0) console.log('[foxy] till: a payment for a sale after its code was ended; its tip is not passed on, it stays here');
      return;
    }
    if (soldAt > 0 && Number(pass.made) > 0 && soldAt < Number(pass.made) - TILL_CLOCK_SKEW_MS) {
      if (Number(t.tip) > 0) console.warn('[foxy] till: a payment says its sale was made before its code was; its tip is not passed on, it stays here');
      return;
    }
    var parts = tillTipParts({ tip: t.tip, base: t.base == null ? undefined : t.base, proofs: [{ amount: t.sum }] }, r, unit);
    var tip = parts.tip > 0 && tillTipsOn(pass) ? tipNonceTake(t.pass, t.n, hash, parts.base, parts.tip) : 0;
    if (tip > 0 && tillTipsOn(pass)) {
      try { tipForward({ tips: pass.tips, amount: tip, unit: unit, mint: mint, hash: hash, from: 'cashier' }); }
      catch (eTip) { console.warn('[foxy] till: a cashier’s tip could not be passed on; it stays here:', (eTip && eTip.message) || eTip); }
    }
  }

  /* What was kept for later, taken now that there is a route: at whichever
   * of its code's mints it was paid, the phone staying where it is. */
  /* A Seed Replace's written-off records looked at first (98a-replace-write-off.js `writeOffReconcile`): the words they were
   * written under back on this phone put their rows back here, to be taken now. */
  function tillDrain() {
    if (!writeOffPending()) return tillDrainNow();
    return writeOffReconcile().then(tillDrainNow, tillDrainNow);
  }

  function tillDrainNow() {
    var rows = tillInboxRows();
    if (!rows.length || !wallet || !routeOpen()) return Promise.resolve(0);
    var took = 0;
    // nor one locked to other words than the phone's (`tillWordsKnown`): not tried, so no take is begun for it
    return tillWordsLook(rows.map(function (r) { return String(r.pass); })).then(function () {
      return rows.reduce(function (chain, r) {
        var pass = tillPassById(r.pass);
        if (!pass || tillWordsKnown(pass.id) === false) return chain;
        return chain.then(function () {
          /* nor a row of a write-off no look could settle, or of the Replace in flight: it may be locked to words the phone
           * no longer holds. Read at the row's turn, as a record made while earlier rows were taken holds it (B4-H08) */
          if (writeOffUnsettled()[String(r.key)]) return;
          return tillArrived(r.pass, r.body).then(function (got) { if (got === 'taken') took += 1; });
        });
      }, Promise.resolve());
    }).then(function () { return took; });
  }

  /* ---- the cashier ---- */

  function tillCashierRaw() {
    var row = load(K.tillCashier, null);
    if (!row || typeof row !== 'object' || !row.pass) return null;
    var c = tillCheck(row.pass);
    return c.pass ? { pass: c.pass, since: Number(row.since) || 0 } : { pass: null, since: 0, ended: true };
  }

  function tillClear(key) {
    try { FoxyStore.removeItem(key); } catch (e) {}
  }

  /* The till this phone works as a cashier, or null. A code that has ended
   * clears itself here and the phone goes home (`tillLeave`). */
  function tillCashierNow() {
    var row = tillCashierRaw();
    if (!row) return null;
    if (!row.pass) {
      /* The row goes; the trip back to this phone's own mint does not start
       * here. It did, and this is asked in the middle of taking a payment
       * (`tillTermsFor`, as the receive screen renews its invoice), so the
       * mint changed under a payment being paid. The screen asks `tillLeave`
       * itself, once nothing is on screen (26m-till.js `tillTick`). */
      console.log('[foxy] till: the cashier code has ended');
      tillClear(K.tillCashier);
      tillSessionClear();
      return null;
    }
    return row;
  }

  /* The key a till request or invoice is locked to, for the code this phone
   * works by, in a unit it takes, at its mint: or a throw that says what is
   * wrong. A code for both takes a request or invoice in either. */
  function tillTermsFor(lockPub, unit, at) {
    var row = tillCashierNow();
    if (!row || !row.pass) throw new Error('This phone is not working a till.');
    var pass = row.pass;
    if (String(lockPub || '').toLowerCase() !== pass.lock) throw new Error('That key is not the till’s.');
    if (!tillTakesUnit(pass, unit)) throw new Error('This till takes ' + tillTakesWords(pass) + ' only.');
    if (canonicalMint(at || '') !== pass.mint) throw new Error('This till takes payments at ' + hostOf(pass.mint) + ' only.');
    if (!tillMintLocks()) throw new Error(hostOf(pass.mint) + ' cannot lock a payment to the keeper, so this till cannot take it.');
    return pass;
  }

  /* A sale's own key on the code this phone works by: { lock, nonce }, the
   * key a request or invoice is locked to and the nonce that moved the code's
   * key to it (`tillSaleKey`). A new one for every request and invoice. */
  function tillSaleNew(pass) {
    var nonce = tillSaleNonce();
    return { lock: tillSaleKey(pass.lock, nonce).pub, nonce: nonce };
  }

  /* ---- the cashier's own note of every sale key it asked to be paid to ----
   *
   * Only this till knows a request's nonce, and a request is open an hour. A
   * payer's wallet locks its pieces to K before it posts them: a post refused,
   * an answer lost, or a request let go, and those pieces open only with l + t,
   * which nobody can work out without n. So every key a request carried is
   * kept here, with its nonce, for its code's life and the week after
   * (`TILL_SEND_UNTIL_MS`), and a token locked to it is taken at this till
   * (`tillTake`) once, whenever it is shown, as a token locked to the code's
   * key was while the code lived. No other till ever issued that key, so this
   * opens no second sale. `mustSave`, before the request is shown. */
  /* Past this many, keys go to make room: first those paid (a later token to one is only extra money), then those whose
   * code has ended (oldest first). An unpaid key of a code still live is never let go, whatever the count: a late token
   * locked to it would be nobody's. */
  var TILL_ISSUED_MAX = 5000;

  function tillIssuedRows() {
    var l = load(K.tillIssued, []);
    return Array.isArray(l) ? l.filter(function (r) {
      return r && typeof r === 'object' && TILL_LOCK.test(String(r.k)) && TILL_NONCE.test(String(r.n)) && TILL_ID.test(String(r.pass));
    }) : [];
  }

  function tillIssuedKeep(pass, sale, o) {
    var now = Date.now();
    var rows = tillIssuedRows().filter(function (r) { return !(Number(r.exp) > 0 && Number(r.exp) * 1000 + TILL_SEND_UNTIL_MS <= now); });
    /* `to`, the keeper's address the key was issued for: a late token to it goes there, whatever code is worked when it is
     * shown (a copy of the code's id with another address joined after leaving it, say). */
    var row = { k: sale.lock, n: sale.nonce, pass: pass.id, to: pass.to, exp: Number(pass.exp) || 0, at: now,
                amount: Math.round(Number(o && o.amount) || 0), unit: unitOf(o && o.unit) || 'sat', tip: Math.round(Number(o && o.tip) || 0) };
    // and what the code takes (`tillLateFor`: a late token is held to it, not to either unit, red team 2026-11-22, POS-M10)
    if (pass.unit === 'sat' || pass.unit === 'usd' || pass.unit === 'both') row.pu = pass.unit;
    /* The mints the request named, where they are not the code's own (a dollar request leaves off a mint of sats alone):
     * a token to the key is held to them as a post to the request is (`tillTake`). A row with none takes the code's. */
    var named = Array.isArray(o && o.mints) ? o.mints.map(function (m) { return canonicalMint(String(m || '')); }).filter(Boolean) : [];
    var own = tillMintsOf(pass);
    if (named.length && !(named.length === own.length && named.every(function (m) { return own.indexOf(m) >= 0; }))) row.mints = named;
    // and the code's own mints, so a token to the key is held to them after the code has gone from this phone (`tillLateFor`)
    row.cm = own;
    // asked with no route, in sats at this phone's last price: the dollars and that price (`tillPricedOf`)
    var pr = o && o.priced;
    if (pr && Number(pr.usd) > 0 && Number(pr.rate) > 0) { row.askUsd = Math.round(Number(pr.usd)); row.askRate = Math.round(Number(pr.rate)); }
    rows.push(row);
    while (rows.length > TILL_ISSUED_MAX) {
      var paid = rows.filter(function (r) { return r.paidAt; })[0];
      var ended = paid ? null : rows.filter(function (r) { return Number(r.exp) * 1000 <= now; })[0];
      if (!paid && !ended) break;
      rows.splice(rows.indexOf(paid || ended), 1);
    }
    mustSave(K.tillIssued, rows);
  }

  /* What a sale asks to be paid in: its unit, and the mints it named. The open request's own (`readPayment` holds a post to
   * the same), or the key's note once the request has closed. */
  function tillSaleTerms(pass, open, issued) {
    if (open) {
      return { unit: recordUnit(open), mints: (Array.isArray(open.mints) && open.mints.length ? open.mints : [open.mint])
        .map(function (m) { return canonicalMint(String(m || '')); }) };
    }
    return { unit: recordUnit(issued), mints: Array.isArray(issued && issued.mints) && issued.mints.length
      ? issued.mints.map(function (m) { return canonicalMint(String(m || '')); }) : tillMintsOf(pass) };
  }

  /* `n` of `from` in `to` at `rate` (dollars a bitcoin), rounded down to the whole sat or cent, so a payment is never
   * counted for more than it is worth: sats to cents is sats × rate ÷ 1,000,000, as `centsFor` works it out, and cents
   * to sats the reverse, as `quoteFor` does. The same unit is its face. */
  function tillAtRate(n, from, to, rate) {
    var amt = Math.max(0, Math.floor(Number(n) || 0));
    var f = unitOf(from) || 'sat', t = unitOf(to) || 'sat';
    if (f === t) return amt;
    var r = Number(rate);
    if (!(r > 0) || !isFinite(r)) return 0;
    if (f === 'sat' && t === 'usd') return Math.floor(amt * r / 1e6);
    if (f === 'usd' && t === 'sat') return Math.floor(amt * 1e6 / r);
    return 0;
  }

  /* What `n` of `from` is worth in `to` at this phone's bitcoin price: { value, rate }, or null with no price, or one
   * too old to work an amount out from (`priceTooOld`: a day, the price the till's own offer in the other currency is
   * made at, 12-receive.js `tillTwinRequest`). The same unit is its face, and asks no price. */
  function tillWorth(n, from, to) {
    if ((unitOf(from) || 'sat') === (unitOf(to) || 'sat')) return { value: Math.max(0, Math.floor(Number(n) || 0)), rate: 0 };
    var mine = FoxyWallet.lastPrice();
    var rate = Number(mine && mine.rate);
    if (!(rate > 0) || !isFinite(rate) || FoxyWallet.priceTooOld(mine.at)) return null;
    return { value: tillAtRate(n, from, to, rate), rate: rate };
  }

  /* Whether a till's request may be paid in `paidIn`, the other unit than its own: a request of the code this phone
   * works by, with an amount, on a code that takes that unit. It then counts at its worth (`tillWorth`), by scan,
   * post or tap alike. */
  function tillPaysAcross(open, paidIn) {
    if (!open || open.purpose !== 'till' || !(amountOfRecord(open) > 0)) return false;
    var row = tillCashierNow();
    return !!(row && row.pass && row.pass.id === open.tillPass && tillTakesUnit(row.pass, paidIn));
  }

  /* Whether one payment worth `value` pays a sale of `asked`, both in the sale's unit. In its own unit, in full. In the
   * other unit (`across`) its worth was worked out at a price and rounded down (`tillAtRate`), so the price paid exactly
   * in the other currency can come out a cent or a sat under: up to one cent under a dollar sale, or one sat under a sat
   * sale, still pays it. Never more, and a payment worth nothing never does. Scan, post and tap all ask this. */
  var TILL_ROUNDING = 1;
  function tillValuePays(value, asked, across) {
    var v = Math.floor(Number(value) || 0), a = Math.floor(Number(asked) || 0);
    if (v >= a) return true;
    return !!across && v >= 1 && v >= a - TILL_ROUNDING;
  }

  /* ---- a sale asked for with no route ----
   *
   * A cashier with no route who types dollars asks in sats at the last bitcoin price it saw, and says that price
   * beside the dollars (20-helpers.js `paymentRequest`): { usd, rate, sats }, rate in dollars a bitcoin and the sats
   * rounded up, or null where this phone has never seen a price (it then asks in sats only). Its age is not asked:
   * offline, the last price is the only one there is, and the payer weighs it against its own. */
  function tillPriceFor(cents) {
    var usd = Math.round(Number(cents) || 0);
    var seen = FoxyWallet.lastPrice();
    var rate = Math.round(Number(seen && seen.rate) || 0);
    if (!(usd > 0) || !(rate > 0) || !isFinite(rate)) return null;
    var sats = Math.ceil(usd * 1e6 / rate);
    return sats > 0 ? { usd: usd, rate: rate, sats: sats } : null;
  }

  /* An open request's (`tillUsd`, `tillRate`) or an issued key's (`askUsd`, `askRate`) price of that kind: { usd, rate },
   * or null for a sale asked at its own figure. */
  function tillPricedOf(r) {
    if (!r || typeof r !== 'object') return null;
    var usd = Number(r.tillUsd != null ? r.tillUsd : r.askUsd), rate = Number(r.tillRate != null ? r.tillRate : r.askRate);
    return usd > 0 && rate > 0 && isFinite(usd) && isFinite(rate) ? { usd: Math.round(usd), rate: Math.round(rate) } : null;
  }

  /* The keeper's rule for a sale asked at a price that may be old (2026-11-19, "if more different than 2%, ask"): a
   * payment in the other unit, worth within 2% under it at the till's price now, pays it, as one at or over it does.
   * In the sale's own unit its figure is exact (`readPayment`, `tillTake`). One further under is put to the cashier. */
  var TILL_PRICE_SLACK = 0.02;
  function tillNearPrice(value, asked) {
    var v = Math.floor(Number(value) || 0), a = Math.floor(Number(asked) || 0);
    return a > 0 && v >= 1 && v >= a * (1 - TILL_PRICE_SLACK);
  }

  /* A payment short of a sale asked with no route, put to the cashier by post (`tillShortAsk`): every listener of
   * `onRequestPaid` hears stage 'ask' with its `id` and `decide(yes)`. Resolves true for TAKE AS PAID, false for NOT
   * PAID, or false once twelve seconds have gone with no answer (`_tillAskMs`). The payer's post waits on it, and the
   * payer's phone waits 105 seconds for its onion's answer once the payment went (07-request-delivery.js
   * `ONION_ANSWER_MS`; thirty, before REL-CONN-29): twelve leaves the mint's check before it, and the write after, well inside that. A minute ran past it,
   * and the payer gave up while the cashier was still asked (review of 9a4478a1, M2). The answer is the payer's in that
   * same post: 200 paid, or 422 with the words that it does not cover the sale, so NOT PAID never reads as paid there.
   * Over a tap nobody is asked (`tillRequestPaid`): the tap's own check refuses a short payment before the payer makes
   * it (`answerIntent`), and the receiver's 25-second clock has no room for a person. While one payment to a sale is
   * being taken, this question included, a second to the same sale waits for it (`tillAskWait`). */
  var TILL_ASK_MS = 12000;
  var tillAskWait = Object.create(null);
  function tillShortAsk(ev) {
    var ms = Number(FoxyWallet._tillAskMs) > 0 ? Number(FoxyWallet._tillAskMs) : TILL_ASK_MS;
    return new Promise(function (done) {
      var said = false;
      var decide = function (yes) { if (said) return; said = true; clearTimeout(t); done(yes === true); };
      var t = setTimeout(function () {
        if (!said) console.log('[foxy] till: the cashier did not answer about a short payment; it is not taken as paid');
        decide(false);
      }, ms);
      var heard = 0;
      FoxyWallet._requestPaidListeners.forEach(function (fn) {
        try { fn(Object.assign({ stage: 'ask', till: true, decide: decide }, ev)); heard += 1; }
        catch (e) { console.warn('[foxy] request paid listener:', e && e.message); }
      });
      if (!heard) decide(false);
    });
  }

  /* A short payment's words for the cashier: in dollars first where the sale was asked in dollars with no route
   * ("$ 1.00 of the $ 5.00 this sale asks"), what came in sats at the till's own price for it; and the sats beside. */
  function tillShortWords(kept, unit, value, forUnit, asked, priced) {
    // read in a moment at a counter: two short lines (review 2 of b19/till)
    var price = priced ? '\nPriced offline at $ ' + Number(priced.rate).toLocaleString('en-US') + ' a bitcoin.' : '';
    if (priced && unit === 'usd') {
      return 'Paid ' + moneyWords(kept, 'usd') + ' of ' + moneyWords(priced.usd, 'usd') + '. The sale is ' + moneyWords(asked, forUnit) + '.' + price;
    }
    if (priced && unit === 'sat') {
      return 'Paid ' + moneyWords(tillAtRate(kept, 'sat', 'usd', priced.rate), 'usd') + ' of ' + moneyWords(priced.usd, 'usd')
        + ' (' + moneyWords(kept, 'sat') + ' of ' + moneyWords(asked, 'sat') + ').' + price;
    }
    return 'That payment is ' + moneyWords(kept, unit)
      + (forUnit !== unit ? ', worth ' + moneyWords(value, forUnit) + ' at this till’s bitcoin price. This sale asks '
        : ', and this sale asks ') + moneyWords(asked, forUnit) + '.';
  }

  // why a payment in `paidIn` cannot count toward a sale in `unit` with no fresh price
  function tillNoPriceWords(paidIn, unit) {
    return 'This till has no fresh bitcoin price, so it can\u2019t count ' + (paidIn === 'sat' ? 'sats' : balanceWord(paidIn))
      + ' toward a sale in ' + (unit === 'sat' ? 'sats' : balanceWord(unit)) + '.';
  }

  // the note of a key this till issued on `pass`, by the key (either prefix: the mint reads a lock by its x alone), or null
  function tillIssuedFor(pass, pub) {
    var hit = /** @type {any} */ (null);
    tillIssuedRows().forEach(function (r) { if (!hit && r.pass === pass.id && sameLockKey(r.k, pub)) hit = r; });
    return hit;
  }

  /* A key's sale paid: a later token locked to it is extra money, not a sale. `by`, the one payment that paid it: what it
   * was worth in the sale's unit (`got`, after fees), and where it came in the other unit, that unit, its amount and the
   * price it was counted at (`gotUnit`, `gotAmount`, `rate`), for the books. */
  function tillIssuedPaid(pub, by) {
    var rows = tillIssuedRows(), hit = false;
    rows.forEach(function (r) {
      if (r.paidAt || !sameLockKey(r.k, pub)) return;
      r.paidAt = Date.now();
      hit = true;
      if (by && Number(by.value) >= 0) r.got = Math.floor(Number(by.value));
      if (by && Number(by.rate) > 0) { r.gotUnit = unitOf(by.unit) || 'sat'; r.gotAmount = Math.floor(satsOf(by.amount) || 0); r.rate = Number(by.rate); }
    });
    if (hit) save(K.tillIssued, rows);
  }

  // the open request's lock, for a till request: what `lockPubFor` answers when no row of this phone's names one
  function tillRequestLock(id) {
    var open = id && Object.prototype.hasOwnProperty.call(openRequests, id) ? openRequests[id] : null;
    var k = open && typeof open.tillLock === 'string' ? open.tillLock.toLowerCase() : '';
    return TILL_LOCK.test(k) ? k : '';
  }

  /* ---- the cashier's outbox ---- */

  function tillOutboxRows() {
    var l = load(K.tillOutbox, []);
    return Array.isArray(l) ? l.filter(function (r) { return r && typeof r === 'object' && Array.isArray(r.proofs); }) : [];
  }

  function tillOutboxHolds(proofs) {
    var have = {};
    tillOutboxRows().forEach(function (r) { r.proofs.forEach(function (p) { if (p && p.secret) have[p.secret] = true; }); });
    return (proofs || []).some(function (p) { return p && have[p.secret]; });
  }
  /* The pieces of `proofs` the outbox does not hold yet: a group only partly filed has the rest filed, never dropped (review of
   * b32/cashier-card, L2). */
  function tillOutboxLacks(proofs) {
    var have = {};
    tillOutboxRows().forEach(function (r) { r.proofs.forEach(function (p) { if (p && p.secret) have[p.secret] = true; }); });
    return (proofs || []).filter(function (p) { return p && !have[p.secret]; });
  }
  /* The outbox row filed under `hash` (a card's payment at this till: the card row's name), or null. */
  function tillOutboxRowOf(hash) {
    var h = String(hash || '');
    if (!h) return null;
    return tillOutboxRows().filter(function (r) { return r.hash === h; })[0] || null;
  }

  /* ---- guest (cashier) session-only sales & fingerprint dedup ---- */

  function tillAckHex(bytes) {
    var raw = new Uint8Array(bytes);
    (window.crypto || window.msCrypto).getRandomValues(raw);
    return hexOf(raw);
  }

  function tillSessionRows() {
    var l = load(K.tillSession, []);
    return Array.isArray(l) ? l.filter(function (r) { return r && typeof r === 'object'; }) : [];
  }

  function tillSessionClear() {
    tillClear(K.tillSession);
  }

  function tillSessionAmend(hash, fields) {
    var h = String(hash || '');
    if (!h || !fields) return false;
    var rows = tillSessionRows();
    var hit = false;
    rows.forEach(function (r) {
      if (r && r.hash === h) { Object.assign(r, fields); hit = true; }
    });
    if (hit) save(K.tillSession, rows);
    return hit;
  }

  function tillFpRows() {
    var now = Date.now();
    var l = load(K.tillSeenFp, []);
    return Array.isArray(l) ? l.filter(function (r) {
      return r && typeof r === 'object' && typeof r.fp === 'string' && r.fp && (!(Number(r.exp) > 0) || Number(r.exp) * 1000 > now);
    }) : [];
  }

  function tillFpAdd(fp, passId, exp) {
    var f = String(fp || '');
    if (!f) return;
    var rows = tillFpRows();
    if (rows.some(function (r) { return r.fp === f; })) return;
    rows.push({ fp: f, passId: String(passId || ''), exp: Number(exp) || 0 });
    save(K.tillSeenFp, rows.slice(-500));
  }

  function tillFpSeen(fp) {
    var f = String(fp || '');
    if (!f) return false;
    return tillFpRows().some(function (r) { return r.fp === f; });
  }

  /* One-time cleanup on update: remove legacy guest-sale rows (`forKeeper: true`) from the phone's own history (`K.log`).
   * Unsent payments stay in `K.tillOutbox`; tips sent to the guest's Ecash ID have no `forKeeper` and stay. */
  function tillLegacyLogPrune() {
    try {
      var list = load(K.log, []);
      if (!Array.isArray(list) || !list.some(function (e) { return e && e.forKeeper === true; })) return;
      save(K.log, list.filter(function (e) { return !(e && e.forKeeper === true); }));
    } catch (e) {}
  }

  /* Hidden outbox copies are erased ONLY when the keeper's phone confirms (`tillAckArrived`).
   * A relay accepting it (`sentAt`) is never enough, and an older keeper (Build 34) that sends no confirmation
   * keeps its copy indefinitely — even after the code ends. */
  function tillOutboxTidy(rows) {
    return rows.filter(function (r) {
      return r && !r.confirmedAt;
    });
  }

  function tillOutboxAdd(o) {
    var rows = tillOutboxTidy(tillOutboxRows());
    var n = 1;
    var ackId = '', ackTo = '';
    rows.forEach(function (r) {
      if (r.passId === o.passId) {
        if (Number(r.n) >= n) n = Number(r.n) + 1;
        if (!ackId && r.ackId) { ackId = r.ackId; ackTo = r.ackTo || ''; }
      }
    });
    if (!ackId) ackId = tillAckHex(8);
    var row = { n: n, passId: String(o.passId || ''), to: String(o.to || ''), mint: canonicalMint(o.mint || ''),
                unit: unitOf(o.unit) || 'sat', amount: Math.round(satsOf(o.amount)), proofs: o.proofs,
                hash: String(o.hash || ''), exp: Number(o.exp) || 0, at: Date.now(), sentAt: null, tries: 0,
                ackId: ackId, ackTo: ackTo, ackTok: tillAckHex(32) };
    // the part of it that was a tip, said to the keeper with the payment (`tip`): never more than the payment
    var tip = Math.round(Number(o.tip) || 0);
    if (tip > 0) row.tip = Math.min(tip, row.amount);
    /* and the rest, the sale itself (`base`), said beside it: the keeper's row shows the two, and a sale and tip said
     * beyond what arrived pass on no tip (`tillTipOfBody`, 08f-till-tips.js) */
    if (row.tip > 0) row.base = Math.max(0, row.amount - row.tip);
    // the nonce the sale's key was moved by (`tillSaleKey`), which the keeper needs to spend it
    if (typeof o.nonce === 'string' && TILL_NONCE.test(o.nonce)) row.nonce = o.nonce;
    /* How the sale was paid, for the keeper's QUICK CODE (09a-payment-words.js): a Lightning invoice's payment hash
     * (`payHash`), the payer and this phone know the sale by; or the payer's own pieces, sent on as they came (`ecash`). */
    if (typeof o.payHash === 'string' && /^[0-9a-f]{64}$/.test(o.payHash)) row.payHash = o.payHash;
    else if (o.ecash === true) row.ecash = true;
    /* Paid in the other unit than its sale's: the sale's unit, what it was counted as there, and the price it was
     * counted at, said to the keeper for the books. The money itself stays in its own unit. */
    if (o.across && Number(o.across.rate) > 0) {
      row.forUnit = unitOf(o.across.unit) || 'sat';
      row.value = Math.max(0, Math.floor(Number(o.across.value) || 0));
      row.rate = Number(o.across.rate);
    }
    // not a sale: short of its price, or not one it could count toward, or a sale paid already; the keeper's to give back
    if (o.notSale) { row.notSale = true; delete row.tip; delete row.base; }
    rows.push(row);
    mustSave(K.tillOutbox, rows);
    return row;
  }

  // the cashier's row: session-only (stored in K.tillSession, NEVER in K.log), erased on exit or code end
  /* `more`: what the row says of its sale (`tillSaleMarks`): not a sale, or the other unit it paid one in. */
  function tillLogIn(hash, amount, unit, mint, passId, more) {
    var cur = tillCashierNow();
    var exp = cur && cur.pass && cur.pass.id === passId ? Number(cur.pass.exp) || 0 : 0;
    if (more && typeof more.fp === 'string' && more.fp) tillFpAdd(more.fp, passId, exp);
    if (!cur || !cur.pass || cur.pass.id !== passId) return;
    var rows = tillSessionRows();
    if (rows.some(function (r) { return r && r.hash === hash; })) return;
    var entry = unitRow(unit, Object.assign({
      at: Math.floor(Date.now() / 1000), atMs: Date.now(),
      dir: 'in', sats: Math.round(Number(amount) || 0), feeSats: 0, settled: true, state: 'success',
      memo: 'till', hash: hash, mint: canonicalMint(mint || ''),
      till: true, who: 'cashier', tillSent: false, tillConfirmed: false, tillPass: passId,
      forKeeper: true,
    }, tillSaleMarks(more), tillCodeMarks(more)));
    rows.unshift(entry);
    save(K.tillSession, rows.slice(0, 200));
    tillHistoryChanged();
  }

  /* What the row's QUICK CODE is made from (09a-payment-words.js), from `more`: the fingerprint of the pieces taken (`fp`),
   * or a Lightning invoice's payment hash (`payHash`). The payer's entry holds the same. */
  function tillCodeMarks(o) {
    var out = /** @type {any} */ ({});
    if (o && typeof o.fp === 'string' && o.fp) out.fp = o.fp;
    if (o && typeof o.payHash === 'string' && /^[0-9a-f]{64}$/.test(o.payHash)) out.payHash = o.payHash;
    return out;
  }

  /* The history row's word of its sale, from a payment's `notSale` and `across` ({ unit, value, rate }): not a sale, for
   * the keeper to give back (`tillNotSale`); or paid in the other unit, the sale's unit, what it was counted as and the
   * price (`tillFor`, `tillValue`, `tillRate`). Read back by 26m-till.js `tillSaleRowText`. */
  function tillSaleMarks(o) {
    var out = /** @type {any} */ ({});
    if (!o || typeof o !== 'object') return out;
    if (o.notSale) out.tillNotSale = true;
    var a = o.across;
    if (a && Number(a.rate) > 0 && isFinite(Number(a.rate)) && (a.unit === 'usd' || a.unit === 'sat')) {
      out.tillFor = a.unit;
      out.tillValue = Math.max(0, Math.floor(Number(a.value) || 0));
      out.tillRate = Number(a.rate);
    }
    return out;
  }

  function tillHistoryChanged() {
    if (typeof FoxyWallet._onHistoryChanged === 'function') {
      try { FoxyWallet._onHistoryChanged(); } catch (x) {}
    }
  }

  /* When an unconfirmed row is next due to be sent: 0 if never sent yet,
   * `sentAt + 30 min` for the first resend, then `lastSentAt + 6 h` after that;
   * Infinity once confirmed or stranded. */
  function tillNextResendAt(r) {
    if (!r || r.confirmedAt || r.stranded) return Infinity;
    if (!r.sentAt) return 0;
    var firstMs = Number(FoxyWallet._tillResendFirstMs) > 0 ? Number(FoxyWallet._tillResendFirstMs) : TILL_RESEND_FIRST_MS;
    var everyMs = Number(FoxyWallet._tillResendEveryMs) > 0 ? Number(FoxyWallet._tillResendEveryMs) : TILL_RESEND_EVERY_MS;
    var last = Number(r.lastSentAt) || Number(r.sentAt) || 0;
    var wait = (Number(r.resends) || 0) > 0 ? everyMs : firstMs;
    return last + wait;
  }

  /* Whether a row is due to be sent now (or marked stranded once past TILL_SEND_UNTIL_MS):
   * never sent yet, OR sent-but-unconfirmed and its resend wait (or code listen window) has elapsed. */
  function tillUnsent(r) {
    if (!r || r.confirmedAt || r.stranded) return false;
    if (!r.sentAt) return true;
    if (tillOverdue(r)) return true;
    return tillNextResendAt(r) <= Date.now();
  }

  /* Whether any outbox row is still waiting for the keeper's confirmation on a valid ack key. */
  function tillHasAckWait() {
    return tillOutboxRows().some(function (r) { return !!(r && !r.confirmedAt && r.ackId && r.ackTo && TILL_ID.test(r.ackId)); });
  }

  /* Past the week after its code ended the keeper has thrown the code's key
   * away (`TILL_LISTEN_AFTER_MS`), and what is sent to it is read by nobody.
   * Such a row is not sent, and not marked sent either: it stays, with its
   * proofs, as `stranded`. They are locked to the keeper's key, so they are
   * still the keeper's money, handed over another way. */
  function tillOverdue(r) {
    return Number(r.exp) > 0 && Number(r.exp) * 1000 + TILL_SEND_UNTIL_MS <= Date.now();
  }

  function tillTried(r) {
    var rows = tillOutboxRows();
    rows.forEach(function (x) { if (x.passId === r.passId && x.n === r.n) x.tries = (Number(x.tries) || 0) + 1; });
    save(K.tillOutbox, rows);
  }

  /* Every unsent row sent, one at a time. Shared while it runs. A row is
   * marked sent only when a relay took it; a failure counts a try and stays,
   * and so does a row with no route to send it by. While rows are left, once
   * more a minute, route or no route (one timer, gone when nothing is left
   * to send: no poller outlives its work); and at once when the route comes
   * back (`tillOnRoute`). A row with no route was skipped with no try
   * counted and no timer armed, and nothing sent it when Tor came back in
   * the same session: the keeper's money waited for the cashier's next
   * launch (review w6). */
  var tillSending = null;
  var tillRetryTimer = null;

  function tillDeliverAll() {
    if (tillSending) return tillSending;
    var sent = 0;
    var batchIds = {};
    var run = Promise.resolve().then(function () {
      var unsent = tillOutboxRows().filter(tillUnsent).sort(function (a, b) {
        return (a.sentAt ? 1 : 0) - (b.sentAt ? 1 : 0);
      });
      unsent.forEach(function (r) { batchIds[r.passId + ':' + r.n] = true; });
      return unsent.reduce(function (chain, r) {
        return chain.then(function () {
          // re-check resend eligibility (e.g., if confirmed or clock changed while earlier rows in this batch were sending)
          if (r.sentAt && !tillUnsent(r)) return null;
          if (tillOverdue(r)) {
            var all = tillOutboxRows();
            all.forEach(function (x) { if (x.passId === r.passId && x.n === r.n) x.stranded = true; });
            save(K.tillOutbox, all);
            if (r.hash) tillSessionAmend(r.hash, { tillStranded: true });
            tillHistoryChanged();
            console.warn(r.sentAt
              ? '[foxy] till: a payment for the keeper was not confirmed within a week of its code ending; stopped resending, kept locked to the keeper'
              : '[foxy] till: a payment for the keeper was not sent within a week of its code ending; kept, locked to the keeper');
            return null;
          }
          if (!routeOpen()) { tillTried(r); return null; }
          var ensureAck = (!r.ackTo && r.ackId && TILL_ID.test(r.ackId))
            ? tillAsk('tillKeyMake', r.ackId, 10000).then(function (np) {
                var p = String(np || '').trim();
                if (!/^nprofile1[0-9a-z]{20,}$/i.test(p)) return;
                r.ackTo = p;
                var all = tillOutboxRows();
                all.forEach(function (x) { if (x && x.ackId === r.ackId) x.ackTo = p; });
                save(K.tillOutbox, all);
              }, function () {})
            : Promise.resolve();
          return ensureAck.then(function () {
            var parts = tillParts(r);
            // persist partsCount before Part 0 leaves so a fast ack for Part 0 can never erase a multi-part row
            if (parts.length > 1 && Number(r.partsCount) !== parts.length) {
              r.partsCount = parts.length;
              var preRows = tillOutboxRows();
              preRows.forEach(function (x) { if (x.passId === r.passId && x.n === r.n) x.partsCount = parts.length; });
              mustSave(K.tillOutbox, preRows);
            }
            var isResend = !!r.sentAt;
            var acked = Array.isArray(r.partsAcked) ? r.partsAcked : [];
            var toSend = [];
            if (isResend) {
              for (var pi = 0; pi < parts.length; pi++) {
                if (acked.indexOf(pi) < 0) toSend.push(pi);
              }
            } else {
              var from = Math.max(0, Math.min(parts.length, Math.floor(Number(r.partsSent) || 0)));
              for (var si = from; si < parts.length; si++) toSend.push(si);
            }
            // one part after another, each marked once a relay took it: a try that fails part way sends only what is left;
            // on a resend, every unconfirmed part goes again with the same id and ackTok so the keeper confirms without double-taking
            return toSend.reduce(function (c, idx) {
              return c.then(function () {
                return deliverOverNostr(r.to, parts[idx]).then(function () {
                  if (isResend || parts.length < 2) return;
                  var rows = tillOutboxRows();
                  rows.forEach(function (x) { if (x.passId === r.passId && x.n === r.n) x.partsSent = idx + 1; });
                  mustSave(K.tillOutbox, rows);
                });
              });
            }, Promise.resolve()).then(function () {
              var now = Date.now();
              var rows = tillOutboxRows();
              rows.forEach(function (x) {
                if (x.passId === r.passId && x.n === r.n) {
                  if (!x.sentAt) x.sentAt = now;
                  else x.resends = (Number(x.resends) || 0) + 1;
                  x.lastSentAt = now;
                  x.partsCount = parts.length;
                }
              });
              mustSave(K.tillOutbox, tillOutboxTidy(rows));
              if (r.hash) tillSessionAmend(r.hash, { tillSent: true });
              sent += 1;
              tillHistoryChanged();
            }, function (e) {
              tillTried(r);
              console.warn('[foxy] till: a payment for the keeper was not sent yet:', (e && e.message) || e);
            });
          });
        });
      }, Promise.resolve());
    }).then(function () {
      if (sent > 0 && tillHasAckWait() && tillGateOpen()) tillListenNow().then(null, function () {});
      tillRetryArm();
      return sent;
    });
    tillSending = run;
    var done = function () {
      if (tillSending === run) tillSending = null;
      // if a brand-new unsent sale arrived while this batch was running (not one already tried in this batch),
      // send it at once instead of waiting for tillRetryTimer
      if (routeOpen() && tillOutboxRows().some(function (x) {
        return x && !x.sentAt && !x.stranded && !x.confirmedAt && !tillOverdue(x) && !batchIds[x.passId + ':' + x.n];
      })) {
        tillDeliverSoon();
      }
    };
    run.then(done, done);
    return run;
  }

  /* What a row says to the keeper, with `proofs` and the figures of its part: `part` is { proofs, tip, base, value }, or
   * null for the whole row. */
  function tillBodyOf(r, part) {
    var sends = /** @type {any} */ ({ id: 'till:' + r.passId + ':' + r.n, mint: r.mint, unit: r.unit, proofs: part ? part.proofs : r.proofs, memo: 'till' });
    // a part of a row sent in parts: its own id, the same sale (`n`)
    if (part) sends.id += '.' + part.k;
    // and how much of it was a tip, for the keeper to pass on (`tillTipOfBody`)
    if (part) {
      if (part.tip > 0) { sends.tip = part.tip; sends.base = part.base; }
    } else if (Number(r.tip) > 0) { sends.tip = Math.round(Number(r.tip)); sends.base = Math.max(0, Math.round(Number(r.base != null ? r.base : r.amount - r.tip) || 0)); }
    // when the sale was taken, in seconds: a tip earned before the keeper ended the code still goes once it arrives (`tillSaleFiled`)
    if (Number(r.at) > 0) sends.at = Math.floor(Number(r.at) / 1000);
    // the sale's nonce: the keeper moves the code's key by it to find the key this ecash is locked to
    if (typeof r.nonce === 'string' && TILL_NONCE.test(r.nonce)) sends.n = r.nonce;
    // and, for the keeper's books, a payment that is no sale, or the sale's unit it was counted toward and at what price
    if (r.notSale) sends.notSale = true;
    /* and how it was paid, for the keeper's QUICK CODE: the invoice's payment hash, or `codeOf: 'pieces'` for the
     * payer's own pieces. A keeper that reads neither (a body from a cashier before this) shows no code. Fields an
     * older keeper does not read are passed over by it (`tillArriveOne` reads each field by name). */
    if (typeof r.payHash === 'string' && /^[0-9a-f]{64}$/.test(r.payHash)) sends.payHash = r.payHash;
    else if (r.ecash === true) sends.codeOf = 'pieces';
    if (Number(r.rate) > 0 && (r.forUnit === 'usd' || r.forUnit === 'sat')) {
      sends.forUnit = r.forUnit;
      sends.value = part ? part.value : Math.floor(Number(r.value) || 0);
      sends.rate = Number(r.rate);
    }
    // return address + per-delivery secret for keeper confirmation (ignored by older Build 34 keepers)
    if (typeof r.ackTo === 'string' && r.ackTo && typeof r.ackTok === 'string' && r.ackTok) {
      sends.ack = r.ackTo;
      sends.ackTok = r.ackTok;
    }
    return JSON.stringify(sends);
  }

  /* The bodies a row is sent in: one, as it always was, where it fits (`TILL_SEND_MAX`, `TILL_PROOFS_MAX`); else parts in
   * the row's own order, each within both, so the keeper takes each as it takes any delivery. The figures said beside the
   * pieces are shared out so the parts add up to the row's: the tip goes on the first parts, each keeping some of the sale
   * (the keeper passes on no tip from a part that says it is all tip), and what the sale was counted as across units in
   * proportion. The same row always gives the same parts, so a try that stopped part way sends the rest (`partsSent`). */
  function tillParts(r) {
    /* (sizes in UTF-8 bytes, as the relays and the phone's own send count them (TILL_SEND_MAX): `.length` counts UTF-16 units, under a
     * body with any character past ASCII; external audit 2026-11-23) */
    var whole = tillBodyOf(r, null);
    var all = r.proofs || [];
    if (utf8Length(whole) <= TILL_SEND_MAX && all.length <= TILL_PROOFS_MAX) return [whole];
    // what a body holds besides its pieces, with the row's own figures, which no part's exceed
    var room = TILL_SEND_MAX - utf8Length(tillBodyOf(r, { k: 9999, proofs: [], tip: Math.round(Number(r.tip) || 0),
      base: Math.round(satsOf(r.amount) || 0), value: Math.floor(Number(r.value) || 0) }));
    var groups = [], cur = [], used = 0;
    all.forEach(function (p) {
      var size = utf8Length(JSON.stringify(p)) + 1;
      if (cur.length && (cur.length >= TILL_PROOFS_MAX || used + size > room)) { groups.push(cur); cur = []; used = 0; }
      cur.push(p);
      used += size;
    });
    if (cur.length) groups.push(cur);
    var total = sumProofs(all);
    /* The tip across the parts in proportion to each part's amount, as `value` is: all of it on the first part left that part's sale
     * about 1, and the keeper's tip cap for it (`tillTipOfBody`, the sale or TIP_CAP_FLOOR) short-tipped the worker on a large sale
     * (external audit 2026-11-23). What rounding or a part's room leaves goes to the first parts with room, so the whole tip is sent. */
    var tipAll = Math.max(0, Math.round(Number(r.tip) || 0));
    var sums = groups.map(sumProofs);
    var tips = sums.map(function (sum) { return total > 0 ? Math.min(Math.max(0, sum - 1), Math.floor(tipAll * sum / total)) : 0; });
    var tipLeft = tipAll - tips.reduce(function (n, t) { return n + t; }, 0);
    for (var ti = 0; ti < tips.length && tipLeft > 0; ti++) {
      var more = Math.min(tipLeft, Math.max(0, sums[ti] - 1) - tips[ti]);
      if (more > 0) { tips[ti] += more; tipLeft -= more; }
    }
    /* What the pieces hold beyond the row's amount (`amount` is what was kept), taken off the parts' sale in proportion to it, and
     * never below the part's tip where it can be helped: taken off the first part's sale first, a large sale's first part said a
     * sale below its tip, the keeper's cap for it (`tillTipOfBody`, the sale or TIP_CAP_FLOOR) kept back the rest of its tip, and the
     * worker was short-tipped (outside red team 2). Only what no part has room for above its tip comes off below it, down to 1. */
    var over = Math.max(0, total - Math.round(satsOf(r.amount) || 0));
    var bases = sums.map(function (sum, k) { return sum - tips[k]; });
    var floorOf = function (k, deep) { return tips[k] > 0 ? (deep ? 1 : Math.max(1, Math.min(tips[k], bases[k]))) : 0; };
    var offs = bases.map(function () { return 0; });
    var baseAll = bases.reduce(function (n, b) { return n + b; }, 0);
    if (over > 0 && baseAll > 0) {
      bases.forEach(function (b, k) { offs[k] = Math.min(Math.max(0, b - floorOf(k, false)), Math.floor(over * b / baseAll)); });
    }
    var overLeft = over - offs.reduce(function (n, x) { return n + x; }, 0);
    [false, true].forEach(function (deep) {
      for (var oi = 0; oi < bases.length && overLeft > 0; oi++) {
        var room = Math.max(0, bases[oi] - offs[oi] - floorOf(oi, deep));
        var take = Math.min(room, overLeft);
        offs[oi] += take;
        overLeft -= take;
      }
    });
    var value = Math.floor(Number(r.value) || 0), valueLeft = value;
    return groups.map(function (g, k) {
      var sum = sums[k];
      var tip = tips[k];
      var base = bases[k] - offs[k];
      var v = k === groups.length - 1 ? valueLeft : (total > 0 ? Math.floor(value * sum / total) : 0);
      valueLeft -= v;
      return tillBodyOf(r, { k: k, proofs: g, tip: tip, base: base, value: Math.max(0, v) });
    });
  }

  function tillRetryArm() {
    if (tillRetryTimer) { clearTimeout(tillRetryTimer); tillRetryTimer = null; }
    var rows = tillOutboxRows();
    var unsent = rows.filter(function (r) { return r && !r.sentAt && !r.stranded && !r.confirmedAt; });
    var waiting = rows.filter(function (r) { return r && !!r.sentAt && !r.stranded && !r.confirmedAt; });
    if (!unsent.length && !waiting.length) return;
    var ms = Infinity;
    if (unsent.length) {
      ms = Number(FoxyWallet._tillRetryMs) > 0 ? Number(FoxyWallet._tillRetryMs) : TILL_RETRY_MS;
      if (unsent.every(function (r) { return Number(r.tries) >= TILL_TRIES_FAST; })) ms *= TILL_RETRY_SLOW;
    }
    if (waiting.length) {
      var now = Date.now();
      waiting.forEach(function (r) {
        var dueAt = tillNextResendAt(r);
        var expAt = Number(r.exp) > 0 ? Number(r.exp) * 1000 + TILL_SEND_UNTIL_MS : Infinity;
        var next = Math.min(dueAt, expAt);
        var wait = Math.max(10, next - now);
        if (wait < ms) ms = wait;
      });
    }
    if (!isFinite(ms)) return;
    var delay = Math.min(ms, 24 * 60 * 60 * 1000);
    tillRetryTimer = setTimeout(function () {
      tillRetryTimer = null;
      tillDeliverAll().then(null, function () {});
    }, delay);
  }

  function tillDeliverSoon() {
    setTimeout(function () { tillDeliverAll().then(null, function () {}); }, 0);
  }

  // the route has come back (`_privacy`, 11-routing.js): what is waiting goes now, and guest ack keys listen again
  function tillOnRoute() {
    try {
      if (tillOutboxRows().some(tillUnsent)) tillDeliverSoon();
      else tillRetryArm();
      if (tillHasAckWait() && tillGateOpen()) Promise.resolve().then(function () { return FoxyWallet.tillListen(); }).then(null, function () {});
    }
    catch (e) { console.warn('[foxy] till: sending on the route’s return:', (e && e.message) || e); }
  }

  /* ---- the same ecash by two doors at once ---- */

  /* The secrets of what is being taken right now, by a request, a scan or a
   * claim, until it is in the outbox or refused. The outbox is looked at
   * before the mint is asked whether the ecash is unspent, and nothing else
   * stood between that look and the outbox write: one payment posted to two
   * open requests at the same moment passed both, was PAID on both screens
   * and written twice, and the keeper got it once (review w1). Answers the
   * release, or null when any of them is being taken already. */
  var tillInFlight = Object.create(null);

  function tillHold(proofs) {
    var secrets = (Array.isArray(proofs) ? proofs : [])
      .map(function (p) { return p && typeof p.secret === 'string' ? p.secret : ''; }).filter(Boolean);
    if (secrets.some(function (s) { return tillInFlight[s]; })) return null;
    secrets.forEach(function (s) { tillInFlight[s] = true; });
    var let_go = false;
    return function () {
      if (let_go) return;
      let_go = true;
      secrets.forEach(function (s) { delete tillInFlight[s]; });
    };
  }

  var TILL_IN_FLIGHT = 'That ecash is being taken already.';

  /* ---- what a cashier takes: locked to the keeper, signed, unspent ---- */

  /* '' where every piece is locked to `lock` (the sale's key) and to nobody else, or the sentence that says why not.
   * Asked before anything is held (`tillHold`), so ecash locked to one request's key, posted to another at the same
   * moment, cannot hold up the payment at the request it is for. */
  function tillLockWhy(list, lock) {
    if (list.every(function (pr) { return onlyLockedTo(pr, lock); })) return '';
    // locked, and to some other key: another request's (on this till or another), the code's own, or a stranger's
    if (list.every(function (pr) { return !!lockedTo(pr); })) {
      return 'That ecash is locked to another payment, not this one, so this till cannot take it. Pay the request on screen.';
    }
    return 'That ecash is not locked to the keeper, so this till cannot take it. Pay the request on screen.';
  }

  /* '' when these proofs may be taken for the keeper, or the sentence that
   * says why not. The mint is asked whether they are unspent, so with no
   * route nothing is taken: a cashier cannot tell a copy already spent from
   * a good one, and the keeper would be the one short. */
  function tillAccept(dw, proofs, lock) {
    var list = Array.isArray(proofs) ? proofs : [];
    if (!list.length) return Promise.resolve('That payment holds no usable proofs.');
    if (repeatedProof(list)) return Promise.resolve('That payment names the same ecash more than once.');
    var notOurs = tillLockWhy(list, lock);
    if (notOurs) return Promise.resolve(notOurs);
    var audit = dleqAudit(dw, list);
    if (audit.invalid) {
      return Promise.resolve('That ecash’s signatures do not match the keys this mint publishes, so it was not taken.');
    }
    if (!mintSigned(dw, list, audit)) return Promise.resolve('That ecash carries no signature this phone can check, so this till cannot take it.');
    if (tillOutboxHolds(list)) return Promise.resolve('This till has taken that ecash already.');
    if (!routeOpen()) return Promise.resolve('This till needs a connection to take that.');
    var cw = dw;
    /* On a circuit of this payment's own, named by its pieces: one label for every customer's check ('till:check') put every
     * customer's check on one circuit, and with a job's connection kept a few seconds (Route.startPooled) on one connection. */
    try { cw = onCircuit(dw, 'till:check:' + FoxyWallet.piecesFingerprint(list)) || dw; } catch (e) { cw = dw; }
    return statesOf(cw, list).then(function (states) {
      if (allUnspent(states)) return '';
      if (states.indexOf('PENDING') >= 0) return 'That ecash is being spent right now, so it was not taken.';
      return 'That ecash has been spent already, so it was not taken.';
    }, function () {
      return 'This till could not ask the mint about that ecash, so it was not taken. Try again.';
    });
  }

  /* A payment to a till request (`_requestPaid`, purpose 'till'): read by
   * `readPayment` already, so it is for this request, at its mint, in its
   * unit and not short. Exact, or over on purpose (`overpaid`): a till makes
   * no change. Accepted, it goes to the outbox, never the pile.
   *
   * A refusal over a tap whose ecash is still the payer's goes back to it
   * as the main path's does (`refundRefused`, given `body` and `over`):
   * which takes plain ecash only, so what is locked to the keeper is never
   * swapped here. */
  /* `loaded`: the keys of the mint it was paid at were asked for once already. */
  /* `closed`: this payment's own request as it was when the payment came, kept while it waited on another payment to the
   * same sale (`tillAskWait`); given, that sale was paid in the meantime, and this one is taken for the keeper as extra,
   * no sale, to give back. */
  /* A sale and its other half in the other currency (`pairRequests`), as one name: a payment to either waits on a payment
   * to the other being taken, as it does on one to the same request (review 2 of b19/till, R6). */
  function tillSaleGroup(id) {
    var open = Object.prototype.hasOwnProperty.call(openRequests, id) ? openRequests[id] : null;
    var twin = open && typeof open.twin === 'string' ? open.twin : '';
    return twin ? [id, twin].sort().join('|') : id;
  }

  /* The words a till sends a payer with a payment it took for its keeper as no sale start with this mark, so the
   * payer's Foxy knows the keeper has the money (`deliverToOnion`, `tapSend` strip it): it then says so, and never shows
   * the token or watches it as a payment on its way. One word the payer's Foxy reads; an older Foxy shows it. */
  var TILL_KEPT_MARK = '[keeper] ';
  /* What the payer's phone says of that mark, in its own words: the till's text is only ever shown after "They said:"
   * (red team 2026-11-22, TAP-M12). */
  var TILL_KEPT_SAY = 'Their till did not take this as a sale. The money went to the till\u2019s keeper, who can give it back.';

  function tillRequestPaid(p, answer, body, over, loaded, closed) {
    /* One payment to a sale at a time, from its mint check to its answer, a cashier's question included: a second that
     * comes meanwhile waits for the first, then is read again against the sale as it then stands, whole or not. It was
     * answered 409 at once, and its ecash, locked to the keeper, was held by nobody (review of 9a4478a1, L3). */
    var gk = tillSaleGroup(p.id);
    var first = tillAskWait[gk];
    if (first) {
      /* A short one while the cashier is already asked about another: taken as no sale at once, and the payer told so.
       * Waiting for that answer and then asking about this one ran past the payer's thirty seconds (review 2, R7). */
      if (!closed && first.asking && p.short) {
        console.log('[foxy] till: a short payment came while the cashier is asked about another; not paid, at once');
        return tillRequestPaidRun(p, answer, body, over, loaded, null, true);
      }
      console.log('[foxy] till: a payment came while another to the same sale is being taken; it waits for that one');
      /* Its own request as it is now: the one it is read against if the sale is paid meanwhile. The first payment's was
       * used, and a payment to the other half was refused against the other half's key, stranded (review 2, round 2,
       * T1). */
      var mine = closed || Object.assign({}, openRequests[p.id] || {});
      return first.done.then(function () {
        var still = !closed && Object.prototype.hasOwnProperty.call(openRequests, p.id) && !openRequests[p.id].twinPaid;
        return tillRequestPaid(p, answer, body, over, loaded, still ? null : mine);
      });
    }
    var entry = { done: null, asking: false };
    tillAskWait[gk] = entry;
    var run = tillRequestPaidRun(p, answer, body, over, loaded, closed || null);
    entry.done = run.then(function () {}, function () {});
    var clear = function () { if (tillAskWait[gk] === entry) delete tillAskWait[gk]; };
    run.then(clear, clear);
    return run;
  }

  /* `side`: taken beside another payment to the same sale that the cashier is being asked about: no question, no sale,
   * and the mark that the sale is being paid is that one's, left alone. */
  function tillRequestPaidRun(p, answer, body, over, loaded, closed, side) {
    var pu = unitOf(p.unit) || 'sat';
    // the keys of the mint it was paid at: another of the code's is checked by what is on file for it (`tillKeysAt`)
    var dw = tillKeysAt(p.mint, pu);
    /* None on file for it: with a route, asked for once and read again, as
     * `_requestPaid` does before it reads the payment. The ecash is locked to
     * the keeper, so a refusal for want of keys is money the payer cannot take
     * back. */
    if (!dw && !loaded && routeOpen() && canonicalMint(String(p.mint || '')) !== canonicalMint(mintUrl || '')) {
      var again = function () { return tillRequestPaidRun(p, answer, body, over, true, closed, side); };
      return tillMintLoad(p.mint).then(again, again);
    }
    var said = function (n) { return pu === 'sat' ? n + ' sats' : moneyWords(n, pu); };
    var kept = Math.max(0, Math.round(satsOf(p.amount) - (Number(p.inFee) || 0)));
    /* Paid in the other unit than the request's (`readPayment`, `tillPaysAcross`): counted at what it was worth there at
     * the price `readPayment` read it by (`rate`), and the over-payment, the tip and the books in those terms. */
    var su = unitOf(p.forUnit) || pu;
    var across = su !== pu && Number(p.rate) > 0 ? { unit: su, value: tillAtRate(kept, pu, su, p.rate), rate: Number(p.rate) } : null;
    var worth = across ? across.value : kept;
    var tell = function (stage, more) {
      FoxyWallet._requestPaidListeners.forEach(function (fn) {
        try {
          fn(Object.assign({ stage: stage, unit: pu, amount: kept, sats: pu === 'sat' ? kept : 0, id: p.id, purpose: 'till',
                             asked: p.asked, forUnit: su, value: worth, till: true, convert: false }, more || {}));
        } catch (e) { console.warn('[foxy] request paid listener:', e && e.message); }
      });
    };
    var busyKey = closed ? p.id + '-' + piecesFingerprint(p.proofs) : p.id;
    if (!side && FoxyWallet._requestsBeingPaid[busyKey]) { answer(409, 'That request is being paid already.'); return Promise.resolve(false); }
    if (!side) FoxyWallet._requestsBeingPaid[busyKey] = true;
    var release = null;
    /* `back`: the ecash is still the payer's (422, and not for want of a
     * route or of room here), so a tap's goes back to it. */
    var no = function (status, why, back) {
      if (release) release();
      if (!side) delete FoxyWallet._requestsBeingPaid[busyKey];
      console.warn('[foxy] till: a payment was refused: ' + why);
      tell('failed', { amount: 0, sats: 0, refused: why });
      answer(status, why);
      if (back && over === 'tap') refundRefused(body, refundable(new Error(why)));
      return false;
    };
    var open = closed || openRequests[p.id] || {};
    var lock = closed ? (TILL_LOCK.test(String(closed.tillLock || '').toLowerCase()) ? String(closed.tillLock).toLowerCase() : '')
      : tillRequestLock(p.id);
    if (!lock || !open.tillPass || !TILL_TO.test(String(open.tillTo || ''))) {
      return Promise.resolve(no(422, 'This till has nothing on file for that request. Ask for a new one.', true));
    }
    if (!dw) return Promise.resolve(no(422, 'This till has no keys on file for ' + hostOf(p.mint) + ', so it cannot check that ecash.', true));
    /* Over what was asked, and not marked: a till makes no change. Plain, it
     * is refused, and the payer can still spend it. Locked to the keeper, a
     * refusal strands it (the payer cannot spend it back, and nobody sends it
     * on), so it is taken whole, as the keeper's own till takes one at another
     * mint (`_requestPaid`), and its row says what came; `tillAccept` still
     * checks it is signed and unspent. */
    if (su !== pu && !across) return Promise.resolve(no(422, tillNoPriceWords(pu, su), true));
    if (Number(p.asked) > 0 && worth > Number(p.asked) && !p.overpaid) {
      if (!(Array.isArray(p.proofs) && p.proofs.length && p.proofs.every(function (pr) { return onlyLockedTo(pr, lock); }))) {
        return Promise.resolve(no(422, 'This till cannot give change. Send exactly ' + (across ? moneyWords(Number(p.asked), su) : said(Number(p.asked))) + '.', true));
      }
      console.log('[foxy] till: a payment over the amount asked by ' + (across ? moneyWords(worth - Number(p.asked), su) : said(kept - Number(p.asked)))
        + ', locked to the keeper; taken whole, no change made');
    }
    // not locked to this request's key: refused before anything is held, so it holds up no other request
    var lockNo = Array.isArray(p.proofs) && p.proofs.length ? tillLockWhy(p.proofs, lock) : '';
    if (lockNo) return Promise.resolve(no(422, lockNo, true));
    // the same ecash at another request, or scanned, at this moment: one of them takes it
    release = tillHold(p.proofs);
    if (!release) return Promise.resolve(no(409, TILL_IN_FLIGHT));
    tell('arrived');
    var checking;
    try { checking = tillAccept(dw, p.proofs, lock); } catch (e) { checking = Promise.reject(e); }
    return checking.then(function (why) {
      /* 409 where the ecash is gone or taken already: the payer reads it as
       * not confirmed and watches its token, as for any payment the mint has
       * as spent (`_requestPaid`). 422 is "not taken, still yours". */
      if (why) {
        var gone = /spent|taken that ecash already/.test(why);
        return no(gone ? 409 : 422, why, !gone && !/needs a connection|could not ask/.test(why));
      }
      // its sale paid while it waited: extra, no sale
      if (closed) return take(false, true);
      /* Short of a sale asked with no route (`readPayment`'s `short`): the cashier says whether it pays it, the payer's
       * post waiting on the answer (`tillShortAsk`). It is locked to this sale's key, so a no cannot hand it back: it goes
       * to the keeper as no sale, to give back, and the sale stays open asking its whole price. Over a tap nobody is
       * asked: it is no sale at once. */
      if (!p.short) return take(true);
      if (over === 'tap' || side) return take(false);
      var words = tillShortWords(kept, pu, worth, su, Number(p.asked), p.priced);
      // while asked, another short payment to this sale is not asked about too (`tillRequestPaid`)
      var group = tillAskWait[tillSaleGroup(p.id)];
      if (group) group.asking = true;
      var asked = function (yes) { if (group) group.asking = false; return take(yes); };
      return tillShortAsk({ id: p.id, purpose: 'till', unit: pu, amount: kept, forUnit: su, value: worth, asked: Number(p.asked),
                            priced: p.priced, words: words }).then(asked);
    }, function (e) {
      return no(422, 'This till could not check that ecash, so it was not taken. Try again. (' + String((e && e.message) || e).slice(0, 80) + ')');
    });
    /* `paidBefore`: its sale was paid while it waited on another payment's question. A payment that is no sale has a
     * row of its own, by its pieces, so the sale's paying row ('till-' and the request's id) is never written over or
     * marked with it (review of 9a4478a1, H1b). */
    function take(sale, paidBefore) {
      var hash = sale ? 'till-' + p.id : 'till-' + piecesFingerprint(p.proofs);
      var notPaid = paidBefore ? 'This sale was already paid. That payment went to the till’s keeper, who can give it back.'
        : 'That payment doesn’t cover this sale. It went to the till’s keeper, who can give it back.';
      try {
        // the tip in what came, at the price it was counted at (none on one that is no sale)
        var tipIn = !sale ? 0 : across ? tillAtRate(Number(open.tillTip) || 0, su, pu, across.rate) : Number(open.tillTip) || 0;
        tillOutboxAdd({ proofs: p.proofs, mint: p.mint, unit: pu, amount: kept, to: open.tillTo, passId: open.tillPass,
                        exp: open.tillExp, hash: hash, tip: tipIn, nonce: open.tillNonce, across: sale ? across : null, notSale: !sale,
                        // the payer's own pieces, sent on as they came: the keeper's QUICK CODE is theirs
                        ecash: true });
      } catch (e) {
        console.error('[foxy] till: a payment could not be written down; refusing it:', (e && e.message) || e);
        return no(422, 'This phone could not write the payment down, so it was not taken. Try again.');
      }
      release();
      if (!sale) {
        if (paidBefore) paidAgainCount(p.id);
        try { tillLogIn(hash, kept, pu, p.mint, open.tillPass, { notSale: true, fp: piecesFingerprint(p.proofs) }); }
        catch (e) { console.warn('[foxy] till: the history row for a payment could not be written:', (e && e.message) || e); }
        if (!side) delete FoxyWallet._requestsBeingPaid[busyKey];
        console.log('[foxy] till: a payment short of its sale was taken for the keeper as no sale; the sale stays open');
        tell('failed', { amount: 0, sats: 0, refused: notPaid, tillNotSale: true });
        /* 422 with the words: a refusal on the payer's phone, never "sent" (a 409 read as delivered and unconfirmed, and
         * the token's watch then showed it paid once the keeper took it). Nothing goes back: it is locked to the keeper. */
        answer(422, TILL_KEPT_MARK + notPaid);
        tillDeliverSoon();
        return false;
      }
      // and its key takes nothing more, by scan or post (`tillIssuedFor`)
      tillIssuedPaid(lock, { value: worth, unit: pu, amount: kept, rate: across ? across.rate : 0 });
      try { tillLogIn(hash, kept, pu, p.mint, open.tillPass, { across: across, fp: piecesFingerprint(p.proofs) }); }
      catch (e) { console.warn('[foxy] till: the history row for a payment could not be written:', (e && e.message) || e); }
      delete FoxyWallet._requestsBeingPaid[busyKey];
      dropOpenRequest(p.id);
      answer(200, '');
      console.log('[foxy] till: a payment was taken for the keeper, locked to the keeper; sending');
      tell('paid', { result: { till: true, hash: hash } });
      tillDeliverSoon();
      return true;
    }
  }

  /* ---- a cashier's invoice ---- */

  // the outputs a till claim is about to ask for, on its quote's record before the request leaves
  // (`field`: 'tillRelocked' for the outputs of a swap that locks a claim's unlocked ecash to the keeper, `tillRelock`)
  function tillQuoteNote(quoteId, rows, field) {
    var name = field || 'tillLocked';
    [K.quotes, K.quotesOld].forEach(function (key) {
      var list = load(key, []);
      var hit = false;
      list.forEach(function (e) { if (e && e.quote === quoteId) { e[name] = rows; hit = true; } });
      if (hit) mustSave(key, list);
    });
  }

  /* Before a claim or a locking swap is asked again, the outputs the last one wrote are put by (`<field>Earlier`, the
   * newest last), not written over: its request may still reach the mint after this one is made, and be the one the
   * mint signs, its outputs then on record nowhere (review 2026-11-23, M2). `<field>` keeps the newest, so whatever
   * asks whether a record holds outputs reads it as before. At most TILL_SETS_KEEP are kept, the oldest going first. */
  var TILL_SETS_KEEP = 16;
  function tillSetKey(rows) { return rows.map(function (r) { return String((r && r.B_) || ''); }).join(','); }
  function tillQuotePutBy(quoteId, field) {
    var more = field + 'Earlier';
    [K.quotes, K.quotesOld].forEach(function (key) {
      var list = load(key, []);
      var hit = false;
      list.forEach(function (e) {
        if (!e || e.quote !== quoteId || !Array.isArray(e[field]) || !e[field].length) return;
        var put = Array.isArray(e[more]) ? e[more].filter(function (s) { return Array.isArray(s) && s.length; }) : [];
        var k = tillSetKey(e[field]);
        if (put.some(function (s) { return tillSetKey(s) === k; })) return;
        put.push(e[field]);
        e[more] = put.slice(-TILL_SETS_KEEP);
        hit = true;
      });
      if (hit) mustSave(key, list);
    });
  }
  // every set of outputs a record holds for `field`, the newest first, each once
  function tillQuoteSets(entry, field) {
    var out = [], seen = /** @type {Object<string, boolean>} */ ({});
    var add = function (rows) {
      if (!Array.isArray(rows) || !rows.length) return;
      var k = tillSetKey(rows);
      if (seen[k]) return;
      seen[k] = true;
      out.push(rows);
    };
    add(entry && entry[field]);
    (entry && Array.isArray(entry[field + 'Earlier']) ? entry[field + 'Earlier'] : []).slice().reverse().forEach(add);
    return out;
  }
  // the first of `sets` the mint signed whole (`good`), asked one at a time; null when none
  function tillRestoreAny(w, sets, good) {
    var i = 0;
    var next = function () {
      if (i >= sets.length) return Promise.resolve(null);
      return restoreLocked(w, { locked: sets[i++] }).then(function (back) { return good(back) ? back : next(); });
    };
    return next();
  }

  /* The claim, with outputs locked to the keeper (cashu-ts: the fourth
   * argument of mintProofsBolt11 is the output type, and a P2PK one names the
   * key; the third carries only the NUT-20 private key). Its outputs are
   * random, not from this seed, so they are written on the quote's record
   * before the request leaves (`watchLockedOutputs`), and a lost answer is
   * rebuilt from them (`restoreLocked`). */
  function tillMintLocked(w, entry, quoteId) {
    tillQuotePutBy(quoteId, 'tillLocked');
    var stop = watchLockedOutputs(function (made) {
      var rows = made.map(lockedRow);
      if (rows.some(function (r) { return !r; })) throw new Error('a till output could not be written down');
      tillQuoteNote(quoteId, rows);
    }, w);
    var asked;
    try {
      asked = Promise.resolve(w.mintProofsBolt11(mintAmountOf(entry, entry.amount),
        entry.pubkey ? { quote: quoteId, pubkey: entry.pubkey } : { quote: quoteId },
        entry.privkey ? { privkey: entry.privkey } : undefined,
        { type: 'p2pk', options: { pubkey: String(entry.lockPub).toLowerCase() } }));
    } catch (e) { asked = Promise.reject(e); }
    asked.then(stop, stop);
    return asked;
  }

  /* Landed: to the outbox, the quote's record gone, a row, and sent. Nothing
   * in the pile. `drop` takes the record off. Proofs the outbox already holds
   * (a landing whose record could not be dropped, found again) are not added
   * twice. */
  function tillQuoteLanded(w, entry, quoteId, unit, fresh, drop) {
    var got = sumProofs(fresh);
    var at = mintOf(w);
    /* Not all locked to the keeper: ecash that came back unlocked. Sent, the keeper refuses it and the sale is lost; kept
     * as it was, it was asked about on every connection for good (red team 2026-11-22, POS-H1 part 3). This phone holds
     * its secrets, so it is swapped at the mint into ecash locked to the sale's key (`tillRelock`) and goes as any other. */
    if (!fresh.every(function (pr) { return onlyLockedTo(pr, entry.lockPub); })) {
      console.error('[foxy] till: the mint signed an invoice’s ecash that is not all locked to the keeper; locking it now');
      return tillRelock(w, entry, quoteId, fresh, unit).then(function (locked) {
        return tillQuoteLanded(w, entry, quoteId, unit, locked, drop);
      });
    }
    /* Held while it is written, as a request's and a scan's are (`tillHold`).
     * Held elsewhere, the record is kept and the claim asked about again,
     * when the outbox has it and this adds nothing. */
    var free = tillHold(fresh);
    if (!free) throw new Error(TILL_IN_FLIGHT + ' The invoice is asked about again on the next connection.');
    var already;
    try {
      already = tillOutboxHolds(fresh);
      if (!already) {
        /* (`tillShut`: the sale was paid by a card first, `tillSaleShut`: this goes to the keeper as no sale, to give back) */
        tillOutboxAdd({ proofs: fresh, mint: at, unit: unit, amount: got, to: entry.tillTo, passId: entry.tillPass,
                        exp: entry.tillExp, hash: quoteId, tip: entry.tillShut ? 0 : Number(entry.tillTip) || 0, nonce: entry.tillNonce,
                        payHash: entry.payHash, notSale: !!entry.tillShut });
      }
    } finally { free(); }
    drop();
    noteClaimed(quoteId, got);
    if (!already) {
      try { tillLogIn(quoteId, got, unit, at, entry.tillPass, entry.tillShut ? { payHash: entry.payHash, notSale: true } : { payHash: entry.payHash }); }
      catch (e) { console.warn('[foxy] till: the history row for an invoice could not be written:', (e && e.message) || e); }
      console.log('[foxy] till: an invoice was paid, locked to the keeper; sending');
    }
    tillDeliverSoon();
    return got;
  }

  /* An invoice's ecash that came back unlocked (`tillQuoteLanded`), swapped at the mint into ecash locked to the sale's
   * key, less the mint's fee for the swap. Its outputs are random, so they are written on the quote's record before the
   * request leaves (`tillRelocked`), as a claim's are (`tillMintLocked`), and a lost answer is rebuilt from them. A swap
   * that went before and cannot be rebuilt is made again only while the unlocked pieces are still unspent. Ecash locked
   * to some other key or way cannot be swapped by this phone: refused, its record kept. Resolves the locked proofs. */
  function tillRelock(w, entry, quoteId, fresh, unit) {
    var pub = String(entry.lockPub || '').toLowerCase();
    var lockedAll = function (ps) {
      return Array.isArray(ps) && ps.length > 0 && ps.every(function (pr) { return onlyLockedTo(pr, pub); });
    };
    var plain = fresh.length > 0 && fresh.every(function (pr) {
      return pr && typeof pr.secret === 'string' && pr.secret.replace(/^\s+/, '').charAt(0) !== '[';
    });
    if (!plain) {
      return Promise.reject(new Error('The mint did not lock this payment to the keeper, and this phone cannot lock it again. Its record is kept on this phone.'));
    }
    var found = quoteRecord(quoteId);
    var earlier = found ? tillQuoteSets(found.entry, 'tillRelocked') : [];
    var swap = function () {
      var want = sumProofs(fresh) - (Number(swapFeeFor(w, fresh)) || 0);
      if (!(want > 0)) return Promise.reject(new Error('This payment is too small to lock to the keeper. Its record is kept on this phone.'));
      tillQuotePutBy(quoteId, 'tillRelocked');
      var stop = watchLockedOutputs(function (made) {
        var rows = made.map(lockedRow);
        if (rows.some(function (r) { return !r; })) throw new Error('a till output could not be written down');
        tillQuoteNote(quoteId, rows, 'tillRelocked');
      }, w);
      var asked;
      try {
        asked = Promise.resolve(w.send(want, fresh, { includeFees: false }, { send: { type: 'p2pk', options: { pubkey: pub } } }));
      } catch (e) { asked = Promise.reject(e); }
      asked.then(stop, stop);
      return asked.then(function (split) {
        /* Over, unlocked (the mint's fee less than was set aside): this phone's own ecash, into its pile as any swap's
         * change, never dropped (review 2026-11-23, L1). A pile that cannot be written does not stop the sale. */
        var keep = (split && split.keep) || [];
        if (keep.length) {
          try { addProofs(keep, mintOf(w), w, unit || 'sat'); }
          catch (eKeep) { console.error('[foxy] till: what was over from locking an invoice’s ecash could not be written:', (eKeep && eKeep.message) || eKeep); }
          console.warn('[foxy] till: locking an invoice’s ecash left ' + sumProofs(keep) + ' over, kept in this phone’s balance');
        }
        if (!lockedAll(split && split.send)) throw new Error('The mint did not lock this payment to the keeper. Its record is kept on this phone.');
        console.log('[foxy] till: an invoice’s unlocked ecash was locked to the keeper');
        return split.send;
      });
    };
    var first = earlier.length ? tillRestoreAny(w, earlier, lockedAll) : Promise.resolve(null);
    return first.then(function (back) {
      if (lockedAll(back)) {
        console.log('[foxy] till: an invoice’s earlier lock was signed and its answer lost; rebuilt');
        return back;
      }
      if (!earlier.length) return swap();
      return statesOf(w, fresh).then(function (states) {
        if (!states || states.length !== fresh.length || !states.every(function (st) { return st === 'UNSPENT'; })) {
          throw new Error('This payment was being locked to the keeper and the answer was lost; it is asked about again on the next connection.');
        }
        return swap();
      });
    });
  }

  // `_claimOnce` for a till invoice (`entry.lockPub`), inside the proof lock as every claim is
  function tillClaimQuote(w, entry, quoteId, archived, unit) {
    if (!TILL_LOCK.test(String(entry.lockPub || '').toLowerCase()) || !TILL_TO.test(String(entry.tillTo || ''))) {
      return Promise.reject(new Error('This till invoice has no keeper on file, so it was not claimed.'));
    }
    var drop = function () {
      save(K.quotes, load(K.quotes, []).filter(function (q) { return q.quote !== quoteId; }));
      if (archived) save(K.quotesOld, load(K.quotesOld, []).filter(function (q) { return q.quote !== quoteId; }));
    };
    var earlier = tillQuoteSets(entry, 'tillLocked');
    var first = earlier.length ? tillRestoreAny(w, earlier, function (b) { return !!(b && b.length); }) : Promise.resolve(null);
    return first.then(function (back) {
      if (back && back.length) {
        console.log('[foxy] till: an invoice’s earlier claim was signed and its answer lost; rebuilt');
        return back;
      }
      if (!earlier.length) return tillMintLocked(w, entry, quoteId);
      /* A claim went before and nothing could be rebuilt. Asked again only
       * if the mint still says PAID: an ISSUED quote whose outputs could not
       * be read back is asked about on the next connection, not claimed
       * afresh over the top of them. */
      return quoteStillPaid(w, quoteId)().then(function (paid) {
        if (!paid) throw new Error('This till invoice was claimed and the answer was lost; it is asked about again on the next connection.');
        return tillMintLocked(w, entry, quoteId);
      });
    }).then(function (fresh) {
      return tillQuoteLanded(w, entry, quoteId, unit, fresh, drop);
    });
  }

  // `recoverIssued` for a till invoice: rebuilt from the outputs on its record, or left for the next connection
  function tillRecoverQuote(w, found, quoteId, unit) {
    var entry = found.entry;
    var sets = tillQuoteSets(entry, 'tillLocked');
    if (!sets.length) {
      console.log('[foxy] till: an invoice is ISSUED with no outputs on record; dropped');
      dropQuoteRecord(found);
      return Promise.resolve(0);
    }
    return tillRestoreAny(w, sets, function (b) { return !!(b && b.length); }).then(function (back) {
      if (!back || !back.length) {
        console.warn('[foxy] till: an issued invoice’s outputs could not be rebuilt yet; asked again on the next connection');
        return 0;
      }
      return tillQuoteLanded(w, entry, quoteId, unit, back, function () { dropQuoteRecord(found); });
    });
  }

  /* ---- a token scanned or pasted at the till ---- */

  /* The note of a key this phone issued on any code, by the key, or null: a token for a sale of a code this phone has
   * left, or that has ended, or that is not the one worked now (`tillLateFor`). */
  function tillIssuedAny(pub) {
    var hit = /** @type {any} */ (null);
    tillIssuedRows().forEach(function (r) { if (!hit && sameLockKey(r.k, pub)) hit = r; });
    return hit;
  }

  /* Where a sale's late ecash goes: the keeper's address the key was issued for (`to`, on every key noted after
   * Build 27). A key from Build 27 has none. It goes to an address this phone sent that code's sales to before (its
   * outbox), or to the code worked now where it is the same code: the same id, its key moving to the sale's
   * (`tillSaleKey`), and worked without a break since before the key was issued (`since`). Anything else is ''
   * (nowhere known): a copy of the code's id with another address, joined after leaving, had those tokens sent to it
   * (red team 2026-11-19, main-night F6). */
  function tillSaleAddress(issued, pass, since) {
    if (TILL_TO.test(String(issued.to || ''))) return issued.to;
    var sent = tillOutboxRows().filter(function (r) { return r.passId === issued.pass && TILL_TO.test(String(r.to || '')); });
    if (sent.length) return sent[sent.length - 1].to;
    if (!pass || pass.id !== issued.pass || !(Number(since) > 0) || Number(since) > Number(issued.at)) return '';
    var same = false;
    try { same = sameLockKey(tillSaleKey(pass.lock, issued.n).pub, issued.k); } catch (e) { same = false; }
    return same ? pass.to : '';
  }

  /* A token for a sale of a code other than the one worked now (none, left, ended, or another): the code as its key's
   * note tells it, to take the token by. Its mints are the note's (the request's, or the code's own); a note from
   * before it kept the code's takes the token's own mint, which the keeper holds to its code anyway. Null where the
   * note names no address this phone knows (`tillSaleAddress`). The keeper listens a week after a code ends; a token
   * later than that is kept on this phone, locked to the keeper (`stranded`). It was refused ("This phone is not working
   * a till"), and the payer, whose ecash is locked to the keeper, could do nothing with it (hub red team F4 a). */
  function tillLateFor(issued, at, pass, since) {
    var to = tillSaleAddress(issued, pass, since);
    if (!to) return null;
    var mints = Array.isArray(issued.mints) && issued.mints.length ? issued.mints
      : Array.isArray(issued.cm) && issued.cm.length ? issued.cm : [at];
    var list = tillMintList(mints, mints[0]);
    if (!list.length) return null;
    // in what the code took, where its note says (a note from before says nothing, and either is taken as before)
    var pu = issued.pu === 'sat' || issued.pu === 'usd' ? issued.pu : 'both';
    return { id: issued.pass, to: to, exp: Number(issued.exp) || 0, mint: list[0], mints: list, unit: pu, late: true };
  }

  /* `o.short`: the cashier's answer about a payment more than 2% under a sale asked with no route, 'paid' or 'not'
   * (`tillShortAsk` on the screen). Asked nothing, such a payment answers { ask: true, ... } and nothing is taken. */
  function tillTake(text, o) {
    var opts = o || {};
    var row = tillCashierNow();
    var tok = null;
    try { tok = FoxyWallet.tokenInfo(text); } catch (e) { tok = null; }
    if (!tok) return Promise.reject(new Error(row && row.pass ? 'That is not a Cashu token.' : 'This phone is not working a till.'));
    var proofs = tok.proofs || [];
    var first0 = null;
    for (var f0 = 0; f0 < proofs.length && !first0; f0++) { if (lockedTo(proofs[f0])) first0 = proofs[f0]; }
    var want = String((first0 && lockedTo(first0)) || '').toLowerCase();
    var unit = unitOf(tok.unit);
    var at = canonicalMint(tok.mint || '');
    // a key this phone issued on a code it is not working now: taken for that code's keeper, at that code's terms
    var any = want ? tillIssuedAny(want) : null;
    var late = any && !(row && row.pass && row.pass.id === any.pass) ? tillLateFor(any, at, row && row.pass, row && row.since) : null;
    if (any && !late && !(row && row.pass && row.pass.id === any.pass)) {
      return Promise.reject(new Error('That ecash is for a sale at a till you worked before. This phone has no address for that till’s keeper, so it wasn’t taken. Ask the keeper what to do with it.'));
    }
    if (!late && (!row || !row.pass)) return Promise.reject(new Error('This phone is not working a till.'));
    // (row is there whenever late is not: the line above)
    var pass = /** @type {any} */ (late || (row && row.pass));
    // at any mint the code takes, checked by that mint's keys (`tillKeysAt`)
    if (!tillHasMint(pass, at)) {
      var names = tillMintsOf(pass).map(hostOf);
      return Promise.reject(new Error('That ecash is from ' + hostOf(tok.mint || '') + '; this till takes ecash at '
        + (names.length > 1 ? names.slice(0, -1).join(', ') + ' or ' + names[names.length - 1] : names[0]) + '.'));
    }
    // in what the code takes: for 'both', the token's own unit, sats or dollars
    if (!tillTakesUnit(pass, unit)) return Promise.reject(new Error('This till takes ' + tillTakesWords(pass) + ' only.'));
    if (!late && (!wallet || canonicalMint(mintUrl || '') !== pass.mint)) {
      return Promise.reject(new Error('This phone is not at the till’s mint yet. Try again in a moment.'));
    }
    var dw = tillKeysAt(at, unit);
    if (!dw) return Promise.reject(new Error('This till has no keys on file for ' + hostOf(at) + ', so it cannot check that ecash.'));
    if (wrongUnitPieces(proofs, at, unit, dw).length) {
      return Promise.reject(new Error('That token says ' + balanceWord(unit) + ' but holds another unit’s ecash, so it was not taken.'));
    }
    var fp = piecesFingerprint(proofs);
    var hash = 'till-' + fp;
    if (tillOutboxHolds(proofs) || tillFpSeen(fp) || txSeen(hash)) return Promise.reject(new Error('This till has taken that ecash already.'));
    /* Locked to the key of one of this till's requests (`tillSaleKey`): one still open, or one it issued and was not
     * paid on (`tillIssuedFor`), however long ago, while the code lives and the week after. A payer who could not
     * deliver shows the token instead. Ecash locked to the code's own key is no request's, and is the one thing a
     * payer could hand to two tills; it is refused. */
    var reqId = '', shut = false;
    Object.keys(openRequests).forEach(function (rid) {
      var o2 = openRequests[rid];
      if (!reqId && o2 && o2.purpose === 'till' && o2.tillPass === pass.id && TILL_NONCE.test(String(o2.tillNonce || ''))
          && want && sameLockKey(String(o2.tillLock || ''), want)) {
        /* (never a request its twin's payment closed, or one closed by another road: a token for it is the payer paying
         * twice, taken as extra, with no sale and no tip, neon MED-02) */
        if (o2.twinPaid || o2.closed) shut = true;
        else reqId = rid;
      }
    });
    var open = reqId ? openRequests[reqId] : null;
    var issued = late ? any : want ? tillIssuedFor(pass, want) : null;
    /* A key already paid: a second, different token locked to it is the payer paying twice. It is the keeper's money
     * and nobody else can deliver it, so it is taken whole, as extra, with no tip and no sale (the same token twice is
     * refused above, by its pieces). */
    var extra = !open && !!issued && (!!issued.paidAt || shut);
    if (!late && !open && !issued && want && sameLockKey(want, pass.lock)) {
      return Promise.reject(new Error('That ecash is locked to the till’s code, not to a payment asked for here, so it was not taken. Pay the request on screen.'));
    }
    // what is asked of this sale: the open request's, or the key's own note
    var sale = open ? { lock: String(open.tillLock).toLowerCase(), nonce: open.tillNonce, tip: Number(open.tillTip) || 0,
                        asked: Math.round(satsOf(open.amount)), priced: tillPricedOf(open) }
      : issued ? { lock: String(issued.k).toLowerCase(), nonce: issued.n, tip: extra ? 0 : Number(issued.tip) || 0,
                   asked: extra ? 0 : Math.round(satsOf(issued.amount)), priced: extra ? null : tillPricedOf(issued) }
      : null;
    var lockNow = sale ? sale.lock : '';
    // to the address the sale's key was issued for (`tillSaleAddress`), never to whatever code is worked now by default
    var saleTo = late ? late.to : issued ? tillSaleAddress(issued, pass, row && row.since) : pass.to;
    if (issued && !saleTo) {
      return Promise.reject(new Error('That ecash is for a sale at a till you worked before. This phone has no address for that till’s keeper, so it wasn’t taken. Ask the keeper what to do with it.'));
    }
    var lockNo = proofs.length ? tillLockWhy(proofs, lockNow) : '';
    if (lockNo || !sale) return Promise.reject(new Error(lockNo || 'That ecash is not locked to the keeper, so this till cannot take it. Pay the request on screen.'));
    var asked = sale;
    /* At a mint the sale named, as a post to it is held (`readPayment`). In its own unit it counts at face; in the other
     * unit its code takes, at what it is worth at this till's fresh bitcoin price (`tillWorth`, below). One payment
     * pays a sale, or nothing does: payments are never added up. A payment that does not pay it (short of the price,
     * at another mint, with no fresh price, or the other unit toward a sale with no amount) is still locked to the
     * keeper, and nobody else can ever spend it, so it is taken for the keeper as it is (a refusal would strand it); but
     * it counts nothing, no tip rides on it, the sale stays open asking its whole price, and the keeper is told it is no
     * sale, to give back (`notFor`, said to the cashier). A key paid already takes any, as extra, and is no sale either. */
    var notFor = '';
    var terms = extra ? null : tillSaleTerms(pass, open, issued);
    if (terms && terms.mints.indexOf(at) < 0) notFor = 'That payment is not at the mint the request named.';
    else if (terms && unit !== terms.unit && !(asked.asked > 0)) {
      notFor = 'That payment is not in ' + (terms.unit === 'sat' ? 'sats' : balanceWord(terms.unit)) + '.';
    }
    if (open && FoxyWallet._requestsBeingPaid[reqId]) return Promise.reject(new Error('That request is being paid already.'));
    // the same ecash posted to a request at this moment: one of them takes it (`tillHold`)
    var held = tillHold(proofs);
    if (!held) return Promise.reject(new Error(TILL_IN_FLIGHT));
    var free = held;
    var checking;
    try { checking = tillAccept(dw, proofs, lockNow); } catch (e) { checking = Promise.reject(e); }
    return checking.then(function (why) {
      if (why) throw new Error(why);
      var fee = 0;
      try { fee = swapFeeFor(dw, proofs); } catch (e) { fee = 0; }
      var kept = Math.max(0, Math.round(sumProofs(proofs) - fee));
      // what it is worth toward the sale, in the sale's unit, and the price it was counted at where that is another unit
      var value = kept, across = null, valued = !notFor;
      if (!notFor && terms && unit !== terms.unit) {
        var w = tillWorth(kept, unit, terms.unit);
        if (!w) { notFor = tillNoPriceWords(unit, terms.unit); valued = false; }
        else { value = w.value; across = { unit: terms.unit, value: w.value, rate: w.rate }; }
      }
      /* A sale asked with no route, in sats at a price that may be old: in the other unit, within 2% under it pays it
       * (`tillNearPrice`); in its own unit its figure is exact. Further under is the cashier's to say (`opts.short`). Asked nothing yet, nothing is taken: the screen asks, and
       * scans it again with the answer. A sale with no amount at all is one the cashier asked any amount for. */
      var whole = !notFor && (extra || !(asked.asked > 0) || tillValuePays(value, asked.asked, !!across)
        || (!!asked.priced && !!across && tillNearPrice(value, asked.asked)));
      if (!whole && !extra && !notFor && asked.priced) {
        if (opts.short === 'paid') whole = true;
        else if (opts.short !== 'not') {
          free();
          console.log('[foxy] till: a token more than 2% under a sale asked with no route; the cashier is asked');
          return { ask: true, till: true, id: hash, unit: unit, amount: kept, mint: at, value: value, forUnit: terms ? terms.unit : unit,
                   asked: asked.asked, priced: asked.priced,
                   words: tillShortWords(kept, unit, value, terms ? terms.unit : unit, asked.asked, asked.priced) };
        }
      }
      /* Short of the price: said in the sale's unit, and what the other unit was worth. A short post is refused by the
       * request's own check (`readPayment`), and its payer can show the token here; it is taken then, and pays nothing. */
      if (!whole && !extra && !notFor) {
        notFor = 'That payment is ' + moneyWords(kept, unit)
          + (across ? ', worth ' + moneyWords(value, across.unit) + ' at this till\u2019s bitcoin price' : '')
          + ', and this sale is ' + moneyWords(asked.asked, terms ? terms.unit : unit) + '.';
      }
      // the tip rides on the one payment that pays the sale, in that payment's unit, at the price it was counted at
      var tip = whole && !extra ? (across ? tillAtRate(asked.tip, across.unit, unit, across.rate) : asked.tip) : 0;
      try {
        tillOutboxAdd({ proofs: proofs, mint: at, unit: unit, amount: kept, to: saleTo, passId: pass.id, exp: pass.exp, hash: hash,
                        nonce: asked.nonce, tip: tip, across: whole && !extra ? across : null, notSale: !whole || extra,
                        // the payer's own pieces, sent on as they came: the keeper's QUICK CODE is theirs
                        ecash: true });
      } finally { free(); }
      // paid: the request it was for is closed, and its key's later tokens are extra money
      if (extra) {
        console.log('[foxy] till: a second token to a request already paid was taken for the keeper, as extra');
      } else if (!whole) {
        console.log('[foxy] till: a token that does not pay its request was taken for the keeper; the request stays open, asking its whole price');
      } else {
        if (reqId) dropOpenRequest(reqId);
        tillIssuedPaid(asked.lock, { value: value, unit: unit, amount: kept, rate: across ? across.rate : 0 });
      }
      try { tillLogIn(hash, kept, unit, at, pass.id, { notSale: !whole || extra, across: whole && !extra ? across : null,
                                                  fp: piecesFingerprint(proofs) }); }
      catch (e) { console.warn('[foxy] till: the history row for a token could not be written:', (e && e.message) || e); }
      console.log('[foxy] till: a token was taken for the keeper; sending');
      tillDeliverSoon();
      return { sats: unit === 'sat' ? kept : 0, unit: unit, amount: kept, mint: at, host: hostOf(at),
               hash: hash, switched: false, till: true, short: !whole, extra: extra, notFor: notFor, late: !!late,
               value: extra || !valued ? 0 : value, forUnit: terms ? terms.unit : unit, rate: across ? across.rate : 0,
               asked: extra ? 0 : asked.asked };
    }).then(null, function (e) { free(); throw e; });
  }

  /* ---- a card's payment at a cashier's till (the keeper, 2026-12-04) ----
   *
   * A card pays a cashier's till as it pays a keeper's, with one difference: the swap of the card's pieces at the mint makes
   * this phone's outputs locked to the sale's key (`tillSaleKey`: the key of the request on screen), never this phone's own.
   * They are made from random secrets, written on the swap's row before the card is asked to sign (08a-flashcard.js
   * `cardKeeperPrepare`), and whatever road brings them back (the answer, a lost answer found, a restore) files them here:
   * into the outbox and sent to the keeper, as a token locked to that key would be (`tillTake`). Nothing of them reaches the
   * pile (`tillDivertLocked`, which every write of a pile asks), so nothing a card pays at a cashier's till is ever the
   * cashier's to spend. The card's own change is the card's, as at a keeper's till; a payment whose change this phone would
   * have to make from its own outputs is not set out at a cashier's till (`cardSwapPlan`'s `keeper`). */

  /* The sale a card pays at this till: the open request `reqId` the receive screen shows, or its other half in the card's unit
   * at a till that takes both (`pairRequests`), so a card pays in what it holds. { lock, nonce, reqId, unit, pass }, or null
   * where this phone works no till as a cashier, or `reqId` is none of its code's open requests. */
  /* `unit` null: the request itself, whatever its unit (asked before the card is read). With a unit, the request in that unit, the
   * request or its paired other half, and none where neither is in it; with `want`, none where that request is not for exactly
   * `want` in its unit: a card is asked the sale's price, and a figure that is not it is never set out (review of b32/cashier-card, M1:
   * such a payment was filed as no sale, and the screen said PAID). */
  function tillCardSale(reqId, unit, want) {
    var row = tillCashierNow();
    if (!row || !row.pass) return null;
    var pass = row.pass;
    var mine = function (id) {
      var o = id && Object.prototype.hasOwnProperty.call(openRequests, id) ? openRequests[id] : null;
      if (!o || o.purpose !== 'till' || o.tillPass !== pass.id || o.closed || o.twinPaid) return null;
      return TILL_LOCK.test(String(o.tillLock || '').toLowerCase()) && TILL_NONCE.test(String(o.tillNonce || '')) ? o : null;
    };
    var main = mine(String(reqId || ''));
    if (!main) return null;
    var twinId = typeof main.twin === 'string' ? main.twin : '';
    var twin = twinId ? mine(twinId) : null;
    if (unit === null || unit === undefined) {
      return { lock: String(main.tillLock).toLowerCase(), nonce: String(main.tillNonce), reqId: String(reqId), unit: recordUnit(main), pass: pass };
    }
    var u = unitOf(unit) || 'sat';
    var pick = (twin && recordUnit(main) !== u && recordUnit(twin) === u) ? twin : main;
    if (recordUnit(pick) !== u) {
      console.warn('[foxy] till: a card in ' + u + ' at a cashier’s till whose sale asks nothing in it; not set out');
      return null;
    }
    var n = Math.round(satsOf(pick.amount) || 0);
    if (want !== undefined && want !== null && (!(n > 0) || n !== Math.round(Number(want) || 0))) {
      console.warn('[foxy] till: a card asked ' + Math.round(Number(want) || 0) + ' at a cashier’s till for a sale of ' + n + '; not set out');
      return null;
    }
    return { lock: String(pick.tillLock).toLowerCase(), nonce: String(pick.tillNonce), reqId: pick === main ? String(reqId) : twinId,
             unit: recordUnit(pick), pass: pass };
  }

  /* The card swap's row whose keeper's lock is `pub` (08a-flashcard.js `cardSwapRowOf`'s `keeper`), or null: it keeps the sale's note
   * (`sale`, this phone's `foxy.till.issued` row as it was), the sale's other requests (`sib`) and its invoice (`quote`). */
  /* (and the row just landed, kept in memory as its answer came, `tillSwapLanded`: the swap's row goes as its answer is taken, before
   * what it made is filed, 19-bill-split.js `receiveToken`) */
  var tillSwapsLanded = /** @type {any[]} */ ([]);
  function tillSwapLanded(spec) {
    if (!spec || !spec.keeper || !spec.keeper.lock) return;
    tillSwapsLanded = tillSwapsLanded.filter(function (r) { return r.id !== spec.id; }).concat([{ id: spec.id, keeper: spec.keeper }]).slice(-8);
  }
  function tillSwapSale(pub) {
    var mine = function (r) { return r && r.keeper && sameLockKey(String(r.keeper.lock || ''), pub); };
    return cardStore(CARD_SWAPS).filter(mine)[0] || tillSwapsLanded.filter(mine).slice(-1)[0] || null;
  }

  /* A sale paid whole by a card: its other requests (`ids`) closed as its other half is (`closeTwin`), so a payment to one is refused
   * as already paid and nothing is taken, and its invoices (`quotes`) marked, so one paid later goes to the keeper as no sale
   * (`tillQuoteLanded`). Only this code's (`passId`). */
  function tillSaleShut(ids, quotes, by, passId) {
    var hit = false;
    (Array.isArray(ids) ? ids : []).forEach(function (id) {
      var o = typeof id === 'string' && Object.prototype.hasOwnProperty.call(openRequests, id) ? openRequests[id] : null;
      if (!o || o.purpose !== 'till' || o.tillPass !== passId || o.closed || o.twinPaid) return;
      o.twinPaid = String(by || 'card');
      hit = true;
      try { if (lockKeys()[id]) markLockTaken(id, 'twin:' + String(by || 'card')); } catch (e) { /* the open request's mark refuses it all the same */ }
    });
    if (hit) { saveOpenRequests(); console.log('[foxy] till: a sale paid by card; its other requests are closed'); }
    var qs = (Array.isArray(quotes) ? quotes : []).filter(function (q) { return typeof q === 'string' && q; });
    if (!qs.length) return;
    [K.quotes, K.quotesOld].forEach(function (key) {
      var list = load(key, []), h = false;
      (Array.isArray(list) ? list : []).forEach(function (e) {
        if (e && e.till === true && e.tillPass === passId && qs.indexOf(e.quote) >= 0 && !e.tillShut) { e.tillShut = String(by || 'card'); h = true; }
      });
      if (h) mustSave(key, list);
    });
  }

  /* Whether a card payment at this cashier's till may be held for the till's own invoice, from the card's mint (`opts`, the wallet's
   * `cardPay`; 26f-flashcard.js `fcXmBegin`): this phone on a visit to that mint (`cardAway`), which the code lists and which is not
   * its default; the card the confirmation was for (`only`), the fee it showed (`feeMost`), and never kept by this phone (`holdKeep`)
   * nor all of a card, a lift, a tap held for a write or a payment kept with no route. */
  function tillCrossOk(opts) {
    var o = opts || {};
    var row = tillCashierNow();
    if (!row || !row.pass || !cardAway || !o.holdFor || o.holdKeep || o.all || o.lift || o.hold || o.offline || o.trusted || o.swapLater) return false;
    if (!o.only || o.feeMost === undefined || o.feeMost === null) return false;
    var at = canonicalMint(String(mintUrl || ''));
    if (at !== canonicalMint(String(cardAway.mint || '')) || at === canonicalMint(String(row.pass.mint || ''))) return false;
    return tillHasMint(row.pass, at);
  }

  /* Whether `bolt11` is an invoice this cashier made for the till by the code it works now: a card's pieces held at another mint are
   * melted for it alone (16-sending.js `pay`, `held`). */
  function tillInvoiceOurs(bolt11) {
    var row = tillCashierNow();
    var inv = String(bolt11 || '').trim().replace(/^lightning:/i, '');
    var h = invoicePaymentHash(inv);
    var passId = (row && row.pass) ? String(row.pass.id) : '';
    if (!passId || !inv) return false;
    return load(K.quotes, []).some(function (e) {
      // (and not a sale already paid and shut, `tillSaleShut`: review of Build 32, L2)
      return e && e.till === true && !e.tillShut && e.tillPass === passId && !!e.lockPub && ((!!h && e.payHash === h) || e.tillBolt11 === inv);
    });
  }

  /* Pieces locked to a sale key this phone issued (`tillIssuedRows`), as a card's payment here makes them: filed for the keeper,
   * with the sale they pay, as `tillTake` files a token. No question to the mint: the mint has just signed them for this phone,
   * and nobody else holds their secrets. `o.hash`: the payment's name (the card's row, `card-…`), the history row's and the
   * outbox row's, so the card's own steps find it (`txSeen`). Returns the outbox row, or null where the outbox holds them
   * already; throws where they are not all locked to one such key, or the outbox cannot be written (`mustSave`), and the
   * caller then keeps what it has (its swap's record). */
  function tillKeeperFile(proofs, at, unit, o) {
    var opts = o || {};
    var list = (Array.isArray(proofs) ? proofs : []).filter(function (p) { return p && typeof p.secret === 'string'; });
    // (the card's change made in the same swap: the card's, owed to it, never the keeper's, `tillCardBackSplit`)
    list = tillCardBackSplit(list, at, unit);
    if (!list.length) return null;
    var want = String(lockedTo(list[0]) || '').toLowerCase();
    // (and the sale a card swap's row keeps, where this phone's note of it has been pruned since: `tillSwapSale`, review L1)
    var swapRow = want ? tillSwapSale(want) : null;
    var issued = want ? (tillIssuedAny(want) || (swapRow && swapRow.keeper.sale) || null) : null;
    if (!issued || !list.every(function (p) { return onlyLockedTo(p, want); })) {
      throw new Error('That ecash is not locked to the keeper, so this till cannot take it. Pay the request on screen.');
    }
    list = tillOutboxLacks(list);
    if (!list.length) return null;
    var row = tillCashierNow();
    var pass = (row && row.pass && row.pass.id === issued.pass) ? row.pass : null;
    var late = pass ? null : tillLateFor(issued, canonicalMint(at || ''), row && row.pass, row && row.since);
    var to = pass ? tillSaleAddress(issued, pass, row && row.since) : late ? late.to : '';
    var exp = pass ? pass.exp : late ? late.exp : Number(issued.exp) || 0;
    var u = unitOf(unit) || 'sat';
    var kept = Math.max(0, Math.round(sumProofs(list)));
    // the request it pays, still open, or none
    var reqId = '', shut = false;
    Object.keys(openRequests).forEach(function (rid) {
      var o2 = openRequests[rid];
      if (!reqId && o2 && o2.purpose === 'till' && o2.tillPass === issued.pass && sameLockKey(String(o2.tillLock || ''), want)) {
        if (o2.twinPaid || o2.closed) shut = true; else reqId = rid;
      }
    });
    var open = reqId ? openRequests[reqId] : null;
    var extra = !open && (!!issued.paidAt || shut);
    var asked = extra ? 0 : open ? Math.round(satsOf(open.amount)) : Math.round(satsOf(issued.amount));
    var tipAsked = extra ? 0 : Number(open ? open.tillTip : issued.tip) || 0;
    var terms = extra ? null : tillSaleTerms(pass || { id: issued.pass, mint: at, mints: issued.cm || [at] }, open, issued);
    var notFor = '', value = kept, across = null;
    if (terms && terms.mints.indexOf(canonicalMint(at || '')) < 0) notFor = 'mint';
    else if (terms && u !== terms.unit) {
      var w = asked > 0 ? tillWorth(kept, u, terms.unit) : null;
      if (!w) notFor = 'unit';
      else { value = w.value; across = { unit: terms.unit, value: w.value, rate: w.rate }; }
    }
    var whole = !extra && !notFor && (!(asked > 0) || tillValuePays(value, asked, !!across));
    var tip = whole ? (across ? tillAtRate(tipAsked, across.unit, u, across.rate) : tipAsked) : 0;
    var hash = String(opts.hash || ('till-' + piecesFingerprint(list)));
    var out = tillOutboxAdd({ proofs: list, mint: canonicalMint(at || ''), unit: u, amount: kept, to: to, passId: issued.pass,
                              exp: exp, hash: hash, nonce: issued.n, tip: tip, across: whole ? across : null, notSale: !whole,
                              ecash: true });
    if (!to) {
      // (a key this phone knows no keeper's address for: kept here, locked to the keeper, as a late token is, `tillOverdue`)
      console.warn('[foxy] till: a card payment for a sale whose keeper this phone has no address for is kept here, locked to the keeper');
    }
    if (whole) {
      if (reqId) dropOpenRequest(reqId);
      tillIssuedPaid(want, { value: value, unit: u, amount: kept, rate: across ? across.rate : 0 });
      /* and the sale's other requests and its invoice, which the screen showed beside the card's (its QR, its other half, the tap's):
       * paid now, so a payer of any of them later is told it was paid and nothing is taken, or for an invoice the keeper has it as no
       * sale (review of b32/cashier-card, M2) */
      if (swapRow) tillSaleShut(swapRow.keeper.sib, swapRow.keeper.quote, hash, issued.pass);
    }
    try {
      var kfp = piecesFingerprint(list);
      if (!tillFpSeen(kfp)) tillLogIn(hash, kept, u, at, issued.pass, { notSale: !whole, across: whole ? across : null, fp: kfp });
    } catch (e) { console.warn('[foxy] till: the history row for a card payment could not be written:', (e && e.message) || e); }
    console.log('[foxy] till: a card payment was taken for the keeper' + (whole ? '' : ', as no sale') + '; sending');
    tillDeliverSoon();
    return out;
  }

  /* The change a card's payment at this cashier's till made for the card, in the same swap as the keeper's price (08a-flashcard.js
   * `cardSwapPlan`'s `keeper`, the keeper 2026-12-04: "a cashier till should work like a regular till"): the swap's last `back.n`
   * outputs, locked to the card. Wherever the swap's outputs come back (its answer, `cardSwapFixedOn`; a lost answer found,
   * `recoverSwaps`; a restore by blinded message; any write of a pile, `tillDivertLocked`), those are found by their secrets on the
   * swap's row (`free`) and filed as the card's change, owed to it as a keeper's till files the change it makes (`cardOweBack`: a
   * CARD_OWED row of kind 'change' for the payment, `forHash`), so its change tap, the next tap or the drop-off puts them on. Never in
   * the pile and never the keeper's. Filed once: the row's `tillBack` id, and the swap's row marked `backFiled`. Returns the list
   * without them; throws where the row cannot be written (`mustSave`), and the caller then keeps what it has (its swap's record). */
  function tillSecretHex(s) {
    var b = [];
    var t = String(s || '');
    for (var i = 0; i < t.length; i++) { var c = t.charCodeAt(i); if (c > 127) return ''; b.push(c); }
    return hexOf(b);
  }
  function tillBackSecrets(r) {
    var n = (r && r.keeper && r.keeper.back) ? Math.round(Number(r.keeper.back.n) || 0) : 0;
    if (!(n > 0) || !Array.isArray(r.free) || r.free.length < n) return [];
    return r.free.slice(r.free.length - n).map(function (x) { return String((x && x.secret) || '').toLowerCase(); }).filter(Boolean);
  }
  /* The card swap's row as a swap's record names it (04-lost-answers.js `swapGuard`'s `keeperBack`, its outputs' `free`): what
   * `tillCardBackSplit` finds the card's change by where the row itself is gone (killed between its drop and the keeper's filing,
   * or let go by a later settle). The row, where it is still here. Null where the record names no such change. */
  function tillBackSpecOf(rec) {
    var kb = rec && rec.keeperBack;
    if (!kb || !kb.id || !(Number(kb.n) > 0)) return null;
    var row = cardSwapRow(String(kb.id));
    if (row && row.keeper && row.keeper.back) return row;
    var free = (Array.isArray(rec.outputs) ? rec.outputs : []).reduce(function (all, o) { return all.concat((o && Array.isArray(o.free)) ? o.free : []); }, []);
    if (free.length < Number(kb.n)) return null;
    return { id: String(kb.id), free: free,
             keeper: { back: { key: kb.key, card: kb.card, n: kb.n, amount: kb.amount }, backFiled: !!kb.backFiled } };
  }
  function tillCardBackSplit(list, at, unit, spec) {
    if (!Array.isArray(list) || !list.length) return list;
    if (spec === null) return list;
    var rows = spec ? [spec] : cardStore(CARD_SWAPS).filter(function (r) { return r && r.keeper && r.keeper.back; });
    var by = /** @type {Object<string, any>} */ ({});
    rows.forEach(function (r) { tillBackSecrets(r).forEach(function (h) { by[h] = r; }); });
    if (!Object.keys(by).length) return list;
    var out = [], groups = /** @type {Object<string, any[]>} */ ({}), rowOf = /** @type {Object<string, any>} */ ({});
    list.forEach(function (p) {
      var r = (p && typeof p.secret === 'string') ? by[tillSecretHex(p.secret)] : null;
      if (!r) { out.push(p); return; }
      (groups[r.id] = groups[r.id] || []).push(p);
      rowOf[r.id] = r;
    });
    Object.keys(groups).forEach(function (id) { tillCardBackFile(rowOf[id], groups[id], at, unit); });
    return out;
  }
  function tillCardBackFile(r, proofs, at, unit) {
    var back = r.keeper.back;
    /* (under the payment's own name: a claim kept under an id of its own, `claim-<digest>`, names its pieces' fingerprint as `fp`,
     * which its payment's row is called by, 08a-flashcard.js `cardClaimKeep`; re-review of b32/cashier-card, L1) */
    var own = String(r.fp || r.id);
    var id = 'tb-' + own;
    var now = cardSwapRow(String(r.id));
    if ((now && now.keeper && now.keeper.backFiled) || r.keeper.backFiled || cardStore(CARD_OWED).some(function (x) { return x && x.id === id; })
        || swapsSayBackFiled(String(r.id))) return;
    var u = unitOf(unit) || 'sat';
    var sum = Math.max(0, Math.round(sumProofs(proofs)));
    var row = Object.assign({ id: id, card: String(back.card || ''), token: encodeToken(canonicalMint(at || mintUrl || ''), proofs, u), kind: 'change',
                              forHash: 'card-' + own, at: Date.now(), tillBack: true }, cardFig(u, sum));
    mustSave(CARD_OWED, cardStore(CARD_OWED).concat([row]));
    // (and the swap's records say so, for a recovery that finds the card swap's row gone, `tillBackSpecOf`)
    try { swapsBackFiled(String(r.id)); } catch (eS) { console.warn('[foxy] till: a card’s change was filed, and its swap’s record could not say so:', (eS && eS.message) || eS); }
    try {
      mustSave(CARD_SWAPS, cardStore(CARD_SWAPS).map(function (x) {
        return (x && x.id === r.id && x.keeper) ? Object.assign({}, x, { keeper: Object.assign({}, x.keeper, { backFiled: true }) }) : x;
      }));
    } catch (e) { console.warn('[foxy] till: a card’s change was filed, and its swap’s row could not say so:', (e && e.message) || e); }
    console.log('[foxy] till: ' + formatAmount(sum, u) + ' of change made in a card payment’s swap at a cashier’s till, owed to the card');
  }

  /* Every write of a pile asks this first (01-storage-and-piles.js `setProofs`): pieces locked to a sale key this phone issued
   * as a cashier never go into it. They are a card payment's outputs, brought back by some road that files into the pile (a
   * lost answer found, `recoverSwaps`; a restore by blinded message, `restoreRanges`), and are filed for the keeper instead
   * (`tillKeeperFile`), each key's apart. Returns the list without them. A filing that fails throws, and the pile is not
   * written: the record that brought them stays for the next try. */
  function tillDivertLocked(list, url, unit) {
    if (!Array.isArray(list) || !list.length) return list;
    // (and the change a card payment's swap at this till made for the card: owed to it, `tillCardBackSplit`)
    if (list.some(function (p) { return p && typeof p.secret === 'string' && p.secret.replace(/^\s+/, '').charAt(0) === '['; })) list = tillCardBackSplit(list, url, unit);
    var keys = null;
    var out = [], groups = /** @type {Object<string, any[]>} */ ({});
    list.forEach(function (p) {
      var to = (p && typeof p.secret === 'string' && p.secret.replace(/^\s+/, '').charAt(0) === '[') ? String(lockedTo(p) || '').toLowerCase() : '';
      if (to) {
        if (keys === null) keys = tillIssuedRows().concat(cardStore(CARD_SWAPS).filter(function (r) { return r && r.keeper && r.keeper.sale; })
          .map(function (r) { return { k: String(r.keeper.lock) }; }));
        if (keys.some(function (r) { return sameLockKey(r.k, to); })) {
          var x = to.length === 66 ? to.slice(2) : to;
          (groups[x] = groups[x] || []).push(p);
          return;
        }
      }
      out.push(p);
    });
    Object.keys(groups).forEach(function (k) {
      // (filed already by the road that brought them, `recoverSwaps`: only kept out of the pile; a part not filed is filed, review L2)
      if (!tillOutboxLacks(groups[k]).length) return;
      console.error('[foxy] till: ' + groups[k].length + ' piece(s) locked to the keeper were on their way into this phone’s pile; filed for the keeper instead');
      tillKeeperFile(groups[k], url, unit, {});
    });
    return out;
  }

  /* After a connect, and on the way back from the background: what the
   * cashier still has to send goes, and the keeper listens and takes what
   * was kept for this mint. Neither waits on the other, nor is waited on. */
  // the app's gate for the till's inbox (`_tillGate`): open where the app says nothing
  function tillGateOpen() {
    var g = FoxyWallet._tillGate;
    if (typeof g !== 'function') return true;
    try { return g() !== false; } catch (e) { return true; }
  }
  function tillCatchUp() {
    try {
      tillLegacyLogPrune();
      if (tillOutboxRows().some(tillUnsent)) tillDeliverAll().then(null, function () {});
      else tillRetryArm();
      var hasAckWait = tillHasAckWait();
      // and where a Seed Replace wrote payments off: the words they were written under back on this phone bring them home
      /* Not while the app holds the till's inbox back (`FoxyWallet._tillGate`: a return's 5 to 60 second wait for it, which
       * listens when it ends, 12-receive.js `inboxWakeArm`): opened now, it opened with the Ecash ID's (outside review of
       * Build 31, M1). */
      if ((tillPassRows().length || tillInboxRows().length || writeOffPending() || hasAckWait) && tillGateOpen()) {
        Promise.resolve().then(function () { return FoxyWallet.tillListen(); }).then(null, function () {});
      }
    } catch (e) {
      console.warn('[foxy] till: catching up failed:', (e && e.message) || e);
    }
  }

  /* ---- listening, joining, leaving ---- */

  /* The keeper's phone told to listen on every code whose payments can still
   * arrive, forty at most (`TILL_PASSES_MAX`, one inbox on the phone), then what was kept for this
   * mint taken. Shared while it runs; called again, it asks the phone again,
   * which closes the set it had and opens this one: so a call after the phone
   * closed them for the background opens them again. */
  var tillListenRun = null;

  /* The oldest wrap the relays are asked for, in unix seconds: the start of
   * the oldest code listened on, less NIP-59's two days of backdating, and
   * never further back than the phone takes. The phone asked for five days
   * back from whenever it opened, so a keeper first back four days after a
   * code was made missed its first day's sales, though the page still
   * listened for them (review w4). */
  function tillSinceFor(rows, outboxRows) {
    var nowS = Math.floor(Date.now() / 1000);
    var oldest = nowS;
    (rows || []).forEach(function (r) {
      var made = Number(r.made) > 0 ? Math.floor(Number(r.made) / 1000) : Number(r.exp) - TILL_PASS_MS / 1000;
      if (made > 0 && made < oldest) oldest = made;
    });
    (outboxRows || []).forEach(function (r) {
      if (!r || r.confirmedAt) return;
      var atMs = Number(r.at) > 0 ? Number(r.at) : Number(r.sentAt) > 0 ? Number(r.sentAt) : 0;
      var atS = atMs > 0 ? Math.floor(atMs / 1000) : 0;
      if (atS > 0 && atS < oldest) oldest = atS;
    });
    // a few minutes inside the phone's bound, so a clock a second on does not throw the whole answer out
    return Math.min(nowS, Math.max(oldest - TILL_BACKDATE_S, nowS - TILL_SINCE_MOST_S + 300));
  }

  function tillListenNow() {
    if (tillListenRun) return tillListenRun;
    var rows = tillPrune().slice().sort(function (a, b) { return Number(a.made) - Number(b.made); });
    var on = rows.slice(-TILL_PASSES_MAX);
    var ids = on.map(function (r) { return r.id; });
    // also listen on any guest ack keys waiting for keeper confirmation
    var waitAck = [];
    tillOutboxRows().forEach(function (r) {
      if (r && !r.confirmedAt && r.ackId && r.ackTo && TILL_ID.test(r.ackId)) {
        waitAck.push(r);
        if (ids.indexOf(r.ackId) < 0 && ids.length < TILL_PASSES_MAX) ids.push(r.ackId);
      }
    });
    var opened = ids.length
      ? bridgeAsk('tillInboxOpen', { ids: ids, since: tillSinceFor(on, waitAck) }, 20000).then(function (n) {
          var got = Number(String(n).trim()) || 0;
          console.log('[foxy] till: listening for ' + got + ' of ' + ids.length + ' cashier code(s)');
          return got;
        }, function (e) {
          console.warn('[foxy] till: the phone did not listen for the cashier codes:', (e && e.message) || e);
          return 0;
        })
      : Promise.resolve(0);
    var run = opened.then(function (n) {
      return tillDrain().then(function () { return n; }, function () { return n; });
    });
    tillListenRun = run;
    var done = function () { if (tillListenRun === run) tillListenRun = null; };
    run.then(done, done);
    return run;
  }

  /* A cashier starts: the code checked, the mint it banks at kept (once: a
   * second code, or the same one again after a relaunch, leaves it as it
   * was), the till written, and the phone at the code's mint. Not added to
   * the person's mints: the phone goes home when the till ends. A connect
   * that fails takes it all back, so a phone is never left in a till at a
   * mint it cannot reach. */
  function tillJoinNow(given) {
    var c = typeof given === 'string' ? tillRead(given) : tillCheck(given);
    if (!c.pass) return Promise.reject(new Error(c.why || 'That is not a cashier code Foxy can read.'));
    var pass = c.pass;
    var held = tillOtherHeld(pass);
    if (held) return Promise.reject(held);
    /* The keys of every other mint the till takes, on file before anything is
     * written: a payment at one of them is checked by them, and with none the
     * till could only refuse it. A mint that cannot be asked refuses the join,
     * by name. (The default's come with the connect below.) */
    var others = tillMintsOf(pass).slice(1);
    return tillMintsLoad(others).then(function () { return tillJoinAt(pass); });
  }

  /* One till at a time. While the code this phone works has not ended, another is refused, and the till worked stays
   * as it was: a token shown later for one of its sales is taken only at its own till (`tillTake`). The error says so
   * (`tillOther`), so the screen keeps the till it has. The same code again is joined as before. Null where the join
   * may go ahead. */
  /* The same code is the same code word for word: the same id, key, address and mints, and the same end, currency and
   * tips. One that copies the id of the code worked and names another key, address or mints is another till (a sticker
   * over the keeper's code), not the same one renewed; so is one that changes only when it ends, what it takes or its
   * tips, which joined as the code worked and changed it (red team 2026-11-19, sweep LOW). A keeper's code is never
   * renewed: a new one has an id of its own. */
  function tillSameCode(a, b) {
    return !!a && !!b && a.id === b.id && String(a.lock || '').toLowerCase() === String(b.lock || '').toLowerCase()
      && a.to === b.to && tillSameMints(tillMintsOf(a), tillMintsOf(b))
      && Number(a.exp) === Number(b.exp) && a.unit === b.unit && tillMainOf(a) === tillMainOf(b) && !!a.tips === !!b.tips;
  }

  function tillOtherHeld(pass) {
    var row = tillCashierRaw();
    if (!row || !row.pass || tillSameCode(row.pass, pass)) return null;
    var e = new Error('This phone is working another till. Leave that till first.');
    /** @type {any} */ (e).tillOther = true;
    return e;
  }

  function tillJoinAt(pass) {
    var held = tillOtherHeld(pass);
    if (held) return Promise.reject(held);
    var before = tillCashierRaw();
    /* The mint to go back to is the one written as this till began, only while its row is still there: a code that ended
     * clears its row and not always this, and a later till went "home" to that stale mint and saved the phone there
     * (red team 2026-11-22, POS-H15). */
    var homeBefore = before ? load(K.tillHome, null) : null;
    var home = homeBefore && typeof homeBefore === 'object' && typeof homeBefore.mint === 'string' ? homeBefore
      : { mint: canonicalMint(mintUrl || '') };
    var sameSession = !!(before && before.pass && before.pass.id === pass.id && before.since > 0);
    var since = sameSession && before ? before.since : Date.now();
    if (!sameSession) tillSessionClear();
    var row = { pass: pass, since: since };
    try {
      mustSave(K.tillHome, home);
      mustSave(K.tillCashier, row);
    } catch (e) { return Promise.reject(e); }
    var there = !!wallet && canonicalMint(mintUrl || '') === pass.mint;
    // at once where the keys are on file, the mint asked behind it (`connect`'s `lazy`); waited for where they are not
    var going = there ? Promise.resolve(null) : FoxyWallet.connect(pass.mint, null, null, { remember: false, lazy: true });
    return going.then(function () {
      console.log('[foxy] till: working the till for a keeper at ' + hostOf(pass.mint) + ', in ' + pass.unit
        + (tillMintsOf(pass).length > 1 ? ', taking ' + (tillMintsOf(pass).length - 1) + ' other mint(s) too' : ''));
      return { pass: pass, since: since };
    }, function (e) {
      if (before && before.pass) save(K.tillCashier, { pass: before.pass, since: before.since });
      else tillClear(K.tillCashier);
      if (!homeBefore) tillClear(K.tillHome);
      throw e;
    });
  }

  /* The cashier leaves: the till goes, and the phone goes back to the mint it
   * banks at. What it took and has not sent stays in the outbox and still
   * goes. Never rejects: leaving cannot be refused, and a failed trip home
   * leaves the phone where it is, which the next launch corrects (the mint on
   * file was never changed). */
  /* Once at a time: a second leave while the first is on its way home
   * shares it, and one after it finds nothing left to do and says so in the
   * same words (`{ left, mint, home }`). */
  var tillLeaving = null;

  function tillLeaveNow() {
    if (tillLeaving) return tillLeaving;
    var run = tillLeaveOnce();
    tillLeaving = run;
    var done = function () { if (tillLeaving === run) tillLeaving = null; };
    run.then(done, done);
    return run;
  }

  /* The keeper's till opens at a set of its mints (`mints`), one of them the
   * default (`def`, the first where none is named): payments at any of them
   * are taken where they are paid, and a payer at any other mint crosses into
   * the default, paying the crossing itself. One mint, named alone, is the
   * till as it was: `tillKeeperOpen(mint)`.
   *
   * Every mint's keys are on file first (`tillMintLoad`), so its payments can
   * be checked with no route; a mint never seen is asked once, and with no
   * route refused. Several mints must each honour a lock (NUT-11): a payment
   * at a mint the phone is not on is only taken with no route when it is
   * locked to this phone. The phone visits the default for the till (the mint
   * on file is not changed, as a cashier's visit does not change it) and
   * comes home when the till ends (`tillKeeperClose`). Opened at the mint it
   * is on: no visit, and no way home kept. Resolves { mint, moved, mints, def }. */
  function tillKeeperOpen(mints, def) {
    var named = Array.isArray(mints) ? mints : (mints ? [mints] : []);
    var list = named.length ? tillMintList(named, def || '') : [];
    if (!named.length) return Promise.reject(new Error('No mint was named for the till.'));
    if (!list.length) {
      return Promise.reject(new Error(named.length > TILL_MINTS_MAX ? 'A till takes payments at ' + TILL_MINTS_MAX + ' mints at most.'
        : def && tillMintList(named).indexOf(canonicalMint(String(def))) < 0 ? 'The default mint has to be one of the till’s mints.'
        : 'One of the till’s mints is not a mint address Foxy can use.'));
    }
    var to = list[0];
    var here = canonicalMint(mintUrl || '');
    if (!wallet || !here) return Promise.reject(new Error('No mint connected yet. Call FoxyWallet.connect() first.'));
    return tillMintsLoad(list).then(function () {
      /* Every mint's keys on file at the end, not only as each was asked: a
       * till checks its payments by them, and a refusal over a lock was what
       * a till of eight said when a mint's keys had been pushed out a moment
       * before, of a mint that honours one (review, cache-evict). */
      var missing = list.filter(function (m) { return !(m === here && m === to) && !mintCacheFor(m); })[0];
      if (missing) {
        throw new Error('The keys of ' + hostOf(missing) + ' could not be kept on this phone, so the till cannot take payments there.');
      }
      if (list.length > 1) {
        var noLock = list.filter(function (m) { return !tillMintLocks(m); })[0];
        if (noLock) throw new Error(hostOf(noLock) + ' cannot lock a payment to this phone, so the till cannot take payments there.');
      }
      var rec = { mints: list, def: to };
      var answer = { mints: list, def: to };
      if (to === here) {
        mustSave(K.tillKeeper, rec);
        return Object.assign({ mint: here, moved: false }, answer);
      }
      /* The way home is kept as the till first opened it: a till open now,
       * opened again at another default, still goes home and not to the mint
       * it ran at. A row left from a till that is not open is written over. */
      var wrote = !(tillKeeperNow() && load(K.tillKeeperHome, null));
      if (wrote) mustSave(K.tillKeeperHome, { mint: here });
      try { mustSave(K.tillKeeper, rec); } catch (e) { if (wrote) tillClear(K.tillKeeperHome); throw e; }
      // at once: every mint's keys are on file by now, so the till is open before its mint has answered (`lazy`)
      return FoxyWallet.connect(to, null, null, { remember: false, lazy: true }).then(function () {
        console.log('[foxy] till: opened at ' + hostOf(to) + ', away from ' + hostOf(here)
          + (list.length > 1 ? ', taking ' + (list.length - 1) + ' other mint(s) too' : ''));
        return Object.assign({ mint: to, moved: true }, answer);
      }, function (e) {
        if (wrote) tillClear(K.tillKeeperHome);
        tillClear(K.tillKeeper);
        throw e;
      });
    });
  }

  // the keeper's till closed: home to its own mint where the till ran elsewhere; never refused
  function tillKeeperClose() {
    var home = load(K.tillKeeperHome, null);
    tillClear(K.tillKeeperHome);
    tillClear(K.tillKeeper);
    tillClear(K.tillTips);
    var to = home && typeof home.mint === 'string' ? canonicalMint(home.mint) : '';
    if (!to || to === canonicalMint(mintUrl || '')) return Promise.resolve({ mint: canonicalMint(mintUrl || ''), moved: false });
    // home at once from the keys on file, and its mint asked behind it (`lazy`)
    // saved as the phone's own again only where the person chose it (`mintsChosen`): the home is the mint the phone was on
    return FoxyWallet.connect(to, null, null, FoxyWallet.mintChosen(to) ? { lazy: true } : { lazy: true, remember: false }).then(function () {
      console.log('[foxy] till: closed; back at ' + hostOf(to));
      return { mint: to, moved: true };
    }, function (e) {
      console.warn('[foxy] till: closed, and could not get back to ' + hostOf(to) + ':', (e && e.message) || e);
      return { mint: canonicalMint(mintUrl || ''), moved: false, failed: true };
    });
  }

  function tillLeaveOnce() {
    var home = load(K.tillHome, null);
    tillClear(K.tillCashier);
    tillClear(K.tillHome);
    tillSessionClear();
    if (tillOutboxRows().some(tillUnsent)) tillDeliverAll().then(null, function () {});
    else tillRetryArm();
    if (tillHasAckWait() && tillGateOpen()) Promise.resolve().then(function () { return FoxyWallet.tillListen(); }).then(null, function () {});
    var to = home && typeof home.mint === 'string' ? canonicalMint(home.mint) : '';
    if (!to || to === canonicalMint(mintUrl || '')) return Promise.resolve({ left: true, mint: canonicalMint(mintUrl || ''), home: true });
    // saved as the phone's own again only where the person chose it (`mintsChosen`): the home is the mint the phone was on
    return FoxyWallet.connect(to, null, null, FoxyWallet.mintChosen(to) ? { lazy: true } : { lazy: true, remember: false }).then(function () {
      console.log('[foxy] till: left the till; back at ' + hostOf(to));
      return { left: true, mint: to, home: true };
    }, function (e) {
      console.warn('[foxy] till: left the till, and could not get back to ' + hostOf(to) + ':', (e && e.message) || e);
      return { left: true, mint: canonicalMint(mintUrl || ''), home: false };
    });
  }

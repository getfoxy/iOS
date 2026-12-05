  /* ---- money sent to a card's printed code: looking, sorting, the claim and its pieces (Cashu Card 3.3) ---------------------------
   *
   * The phone's side of the printed-QR claim (card33-qr SPEC.md section 6, KEEPER-DECISIONS.md, FIXES-FINAL.md), on the bytes of
   * 08m-qr-claim.js. In order:
   *
   *   1. The viewing key (6.1). At a PIN tap on the card's own phone (the one whose refund key its record names), v is read once
   *      (QR_KEYS P1 = 1, sealed to the refund key exactly as c is, under "CashuCard/qr-seal"), opened, held to V (v·G = V) and kept in
   *      the keychain beside c (`cardViewKey`); never in the page's store. A reset or a hand-over from this phone, and taking the card
   *      off this phone, wipe it (`qrWipe`): the card's next holder's deposits are not this phone's to read.
   *   2. Looking (6.2). The day's box from V (2.6), one box a request, each on its own Tor circuit (`qrBoxAsk`, the phone's relays), with
   *      random waits between them; the first look of a card the last 31 days, the latest 16 first, newest first in blocks of 7 in random
   *      order; a routine look from the last look's day less one to tomorrow. Paging inside a flooded day with a cursor that only moves
   *      down, `since` from the phone's own clock, events dated more than 15 minutes ahead ignored, an overfull second marked "a delivery
   *      may be hidden". 512 KiB a box and 2 MiB a look; at a till 128 KiB a box.
   *   3. Sorting (6.3) with no card: a viewer (v here) opens every note; a till without v keeps, for each card, a queue of the E's it
   *      has seen in first-seen order (ties by H(the till's secret ‖ the first event id)), drops notes under 20 bits of work, and opens
   *      the next ones under the PIN (QR_KEYS P1 = 2, at most 8 a tap). Every piece rebuilt in the exact deposit form, its DLEQ checked
   *      offline, then the mint asked about one deposit at a time, each on its own circuit, at random gaps of 2 to 20 s.
   *   4. The claim (5.3, 6.4, 6.5): at most 16 inputs (14 for a dated claim on a phone measured as slow as a 14 Pro), at most 8 outputs,
   *      the card builds every output; the signature checked under K_p before any use; the claim kept on file (with SIGN's wall and
   *      monotonic times and this page's boot) before the swap goes; the swap sent once, from this reader only, started within 3
   *      minutes of SIGN, with a whole-request timeout of 60 s, never after 5 minutes and never from a queue or on a resume; restore by
   *      B_ otherwise. The pieces go on by LOAD_CHANGE P1 = 08 to 0F (no PIN). A refused claim is dropped in a held tap and forgotten
   *      only after a fresh restore and a check of its inputs made at least 10 minutes after the drop by this phone's clock.
   *   5. The convert (5.4): a quote PAID and not issued, at most 2 a tap and never ahead of a claim, of 10 outputs or fewer in an
   *      ordinary tap; minted with no card held, and its pieces claimed in the same visit.
   *   6. What is shown (MONEY FOUND): verified money with its amount, pending money said as pending, and "Money may be waiting." for a
   *      quote; late money (6.3, F-H1) after L + 14 days; a give-away warns while a deposit may still be on its way (6.6).
   *
   * The mint is never asked while a card is held (`cardWhenFree`), as for every other card flow. */

  var QR_STORE = 'foxy.card.qr';
  // this page's boot: a claim signed under another (an app launched again, a page reloaded) is restored, never sent (F-M2)
  var QR_BOOT = (function () { try { return newCircuitLabel(); } catch (e) { return String(Math.random()).slice(2); } }());
  var QR_SEND_MOST_MS = 5 * 60000, QR_START_MOST_MS = 3 * 60000, QR_SWAP_WAIT_MS = 60000, QR_FORGET_AFTER_MS = 10 * 60000;
  // (card 3.3 candidate 4: the claim's rows at LOAD_CHANGE and KEYSET_KEYS P1 = 10 to 2F, after its sixteen change openings)
  var QR_ROW_AT = 16;
  var QR_INPUTS_MOST = 16, QR_INPUTS_SLOW = 14, QR_OUTPUTS_MOST = 16, QR_CONVERT_OUTS = 10, QR_CONVERT_LONG = 16, QR_OPENS_TAP = 8;
  var QR_KA_TAP = 16, QR_CHANGE_FREE = 8, QR_LOADS_TAP = 6;
  /* PICKUP MONEY with the PIN (the keeper, 2026-12-03; card 3.3, D267): the claim's outputs made by the till (CLAIM_OUTPUT P1 = 01, under
   * the PIN given to read), up to 45 to fill the drawer as GET CHANGE does, and put on by the fast PIN load (LOAD_PROOF with the mint's
   * proof, `cardWriteOwed`), split across "Tap to load" taps by GET CHANGE's rule (`cardFillTapCap`). The same trust as GET CHANGE: the
   * till holds the pieces' secrets until they are on the card. A tap with no PIN keeps the card's own outputs. */
  var QR_TILL_OUTS_MOST = 45;
  var QR_FIRST_DAYS = 31, QR_FIRST_SOON = 16, QR_TILL_DAYS = 14, QR_TILL_LATE = [29, 30, 31];
  var QR_BOX_MOST = 512 * 1024, QR_LOOK_MOST = 2 * 1024 * 1024, QR_TILL_BOX_MOST = 128 * 1024, QR_PAGE = 500;
  var QR_QUOTES_LOOK = 32;
  // the waits between requests (ms): a routine or first look 1 to 8 s, a tap-time ask 0.5 to 2 s; a deposit's check 2 to 20 s
  var QR_GAP = { look: [1000, 8000], tap: [500, 2000], check: [2000, 20000], swap: [2000, 30000] };

  function qrNowS() { return Math.floor(Date.now() / 1000); }
  function qrMono() { try { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0; } catch (e) { return 0; } }
  function qrRand(lo, hi) {
    // (four random bytes as one 32-bit number; a Uint8Array, as the rest of the wallet uses)
    var b = new Uint8Array(4);
    (window.crypto || window.msCrypto).getRandomValues(b);
    var n = b[0] * 16777216 + b[1] * 65536 + b[2] * 256 + b[3];
    return lo + Math.floor((n / 4294967296) * (hi - lo + 1));
  }
  // (tests: the waits made 0, `FoxyWallet._qrGaps`)
  function qrGapMs(kind) { return (QR_TESTS && FoxyWallet._qrNoGaps) ? 0 : qrRand(QR_GAP[kind][0], QR_GAP[kind][1]); }
  function qrSleep(ms) { return new Promise(function (r) { setTimeout(r, Math.max(0, ms)); }); }
  function qrShuffle(list) {
    var a = list.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = qrRand(0, i); var x = a[i]; a[i] = a[j]; a[j] = x; }
    return a;
  }

  /* ---- what this phone keeps, by card ---------------------------------------------------------------------------------------------- */

  function qrAll() {
    var all = load(QR_STORE, null);
    if (!all || typeof all !== 'object' || !all.cards || typeof all.cards !== 'object') all = { v: 1, cards: {}, secret: '' };
    if (!/^[0-9a-f]{64}$/.test(String(all.secret || ''))) { all.secret = newCircuitLabel() + newCircuitLabel(); save(QR_STORE, all); }
    return all;
  }
  function qrRowOf(all, key) {
    var r = all.cards[key];
    if (!r || typeof r !== 'object') r = all.cards[key] = {};
    ['days', 'deposits', 'quotes', 'loads'].forEach(function (k) { if (!r[k] || typeof r[k] !== 'object') r[k] = {}; });
    ['queue', 'claims', 'junk', 'converts', 'seen', 'tried', 'ly'].forEach(function (k) { if (!Array.isArray(r[k])) r[k] = []; });
    // (kept by an earlier build: no note's body, and no E of a note that was never filed, stays in the store)
    delete r.outer; delete r.opened;
    return r;
  }
  /* A card's row kept bounded at every write (review H3): the seen ids, the junk quote ids and the queue by count, the quotes by count,
   * the days of the window, the claims settled long ago. Money is never let go here: deposits are only what passed the mint's proof. */
  function qrPrune(r) {
    r.seen = r.seen.slice(-QR_SEEN_MOST);
    r.junk = r.junk.slice(-QR_JUNK_MOST);
    r.tried = r.tried.slice(-QR_TRIED_MOST);
    r.queue = qrQueueCap(r.queue);
    var oldest = qrToday() - QR_FIRST_DAYS - 9;
    Object.keys(r.days).forEach(function (d) { if (Number(d) < oldest) delete r.days[d]; });
    var held = qrHeldKept(r.claims);
    var settled = r.claims.filter(function (c) { return (c.state === 'done' || c.state === 'forgotten') && held.indexOf(c) < 0; });
    if (settled.length > 32) { var drop = settled.slice(0, settled.length - 32); qrHeldDropped(r, drop); r.claims = r.claims.filter(function (c) { return drop.indexOf(c) < 0; }); }
    r.converts = r.converts.slice(-32);
    /* (outside review of Build 31, H10: deposits whose every piece the mint says is spent, named by no claim not settled and no convert not
     * minted, let go: nothing of them is money any more; a deposit with a piece not known spent is never let go here, `QR_DEPOSITS_MOST`) */
    Object.keys(r.deposits).forEach(function (E) {
      var d = r.deposits[E];
      if (!d || !Array.isArray(d.pieces) || !d.pieces.length || !d.pieces.every(function (p) { return p.state === 'SPENT'; })) return;
      if (r.claims.some(function (c) { return c.E === E && c.state !== 'done' && c.state !== 'forgotten'; })) return;
      if (r.converts.some(function (cv) { return cv.E === E && cv.state === 'signed'; })) return;
      delete r.deposits[E];
    });
    /* (review 2 H2: the L notes' entries bounded by count, those filed or emptied first (a few bytes each), then the oldest seen; the Ys
     * of the pieces they gave kept by a short hash, bounded, so the same piece in another note is never counted twice) */
    /* (outside review of Build 32, H5: an entry not filed that still holds pieces is never let go here, whatever comes after it: a note
     * that finds no room is 'capped' before anything of it is written, `qrFileLeft`, and read again at a later look) */
    r.ly = r.ly.slice(-QR_LY_MOST);
    qrLoadsRoom(r, 0);
  }
  // an L entry that holds nothing more to file: filed, or emptied
  function qrLoadSpent(x) { return !!x && (!!x.filed || !(x.pieces || []).length); }
  /* The L entries let go to leave room for `more` new ones within QR_LOADS_MOST: only those that hold nothing more to file, waiting ones
   * (not yet held to the card's keys) before checked ones, then the oldest seen. True where the room is there. */
  function qrLoadsRoom(r, more) {
    var all = Object.keys(r.loads);
    var over = all.length + more - QR_LOADS_MOST;
    if (over <= 0) return true;
    var go = all.filter(function (E) { return qrLoadSpent(r.loads[E]); }).sort(function (a, b) {
      var x = r.loads[a], y = r.loads[b];
      return ((x.ok ? 1 : 0) - (y.ok ? 1 : 0)) || (Number(x.seenAt || 0) - Number(y.seenAt || 0));
    });
    go.slice(0, over).forEach(function (E) { delete r.loads[E]; });
    return go.length >= over;
  }
  function qrRow(key) { return qrRowOf(qrAll(), key); }
  // a change to one card's row, written back; `must`: a write money rests on (a claim before its swap), refused loudly
  function qrEdit(key, fn, must) {
    var all = qrAll();
    var row = qrRowOf(all, key);
    var out = fn(row);
    qrPrune(row);
    if (must) mustSave(QR_STORE, all, true); else save(QR_STORE, all);
    return out;
  }

  /* ---- the card, as a read sees it ------------------------------------------------------------------------------------------------- */

  // a card of 3.3 or later that keeps the printed-QR profile (GET_INFO byte 56 bit 3)
  function qrCardHas(info) {
    if (!info) return false;
    var v = String(info.version || '').split('.');
    var major = Number(v[0]) || 0, minor = Number(v[1]) || 0;
    var p = info.profiles || [0, 0];
    return (major > 3 || (major === 3 && minor >= 3)) && (Number(p[1]) & 0x08) !== 0;
  }
  // QR_KEYS P1 = 0, no PIN: the printed fragment's bytes, put on the read (`card.qrKeys`); a card that answers anything else has none
  function qrReadKeys(t, card) {
    return t.ask(cardCommand(QR_INS.keys, 0, '', 0x41)).then(function (r) {
      var k = r.sw === '9000' ? qrKeysOf(r.data) : null;
      if (k) card.qrKeys = k;
      return null;
    }, function (e) { if (e && e.card === 'gone') throw e; return null; });
  }
  // a set-up's tap, its PIN given: the printed code's keys read and kept (nothing where the PIN was not given in it, or for a card of 3.2)
  function qrSetUpKeys(t, card) {
    if (!card || !qrCardHas(card.info) || !t.pinShown) return Promise.resolve(null);
    return qrReadKeys(t, card).then(function () {
      if (card.qrKeys) qrKeysNote(card.key, card.qrKeys, (card.record && card.record.mint) || '', card.info && card.info.format);
      return null;
    });
  }
  // the keys a read gave, kept with the card's row (`lastCardRead`)
  /* (`fmt`: the card's secret form as its read said it (GET_INFO's format), kept so the L notes' pieces are held to the card's keys at a
   * look with no PIN tap, outside review of Build 32, H5) */
  function qrKeysNote(cardKey, keys, mint, fmt) {
    if (!cardKey || !keys) return;
    var row = qrRow(cardKey);
    var newFmt = fmt !== undefined && fmt !== null && row.fmt !== fmt;
    if (row.W === keys.W && row.V === keys.V && (!mint || row.mint === mint) && !newFmt) return;
    qrEdit(cardKey, function (r) {
      // (other printed keys under the same card key: what was filed for the old ones is let go, claims not settled kept)
      if (r.V && r.V !== keys.V) {
        r.deposits = {}; r.quotes = {}; r.queue = []; r.seen = []; r.tried = []; r.days = {}; r.firstDone = false; r.viewer = false; qrMemDropAll(cardKey);
        r.loads = {}; r.ly = []; r.mbJunk = [];
        var held = qrHeldKept(r.claims);
        qrHeldDropped(r, r.claims.filter(function (c) { return (c.state === 'done' || c.state === 'forgotten') && held.indexOf(c) < 0; }));
        r.claims = r.claims.filter(function (c) { return (c.state !== 'done' && c.state !== 'forgotten') || held.indexOf(c) >= 0; });
      }
      r.W = keys.W; r.V = keys.V;
      if (mint) r.mint = mint;
      if (fmt !== undefined && fmt !== null) r.fmt = fmt;
    });
  }
  var QR_INS = { keys: '1f', begin: '28', input: '29', output: '2a', sign: '2b', read: '2c' };

  /* GET_INFO P1 = 5's five bytes past P1 = 4's: claim pieces owed, ring entries in use, dropped, key agreements left today */
  function qrInfo5(t) {
    return t.want(cardCommand(CARD_INS.info, 5, '', 0), 'to say what it holds for a pickup').then(function (d) {
      var h = String(d || '').toLowerCase();
      if (!/^[0-9a-f]*$/.test(h) || h.length < 128) throw cardError('refused', 'The card did not say what it is.');
      var b = function (i) { return parseInt(h.substr(i * 2, 2), 16); };
      return { owed: b(59), ring: b(60), dropped: b(61), kaLeft: b(62) * 256 + b(63) };
    });
  }

  /* ---- the viewing key (6.1) -------------------------------------------------------------------------------------------------------- */

  var qrVHeld = /** @type {Object<string, string>} */ ({});
  // v for a card, from the keychain (this session's copy first): '' for none
  function qrV(cardKey) {
    if (qrVHeld[cardKey]) return Promise.resolve(qrVHeld[cardKey]);
    return nativeJson('cardViewKey', { op: 'read', key: cardKey }, 5000).then(function (j) {
      var v = String((j && j.v) || '').toLowerCase();
      var row = qrRow(cardKey);
      if (!/^[0-9a-f]{64}$/.test(v) || !row.V || qrX(qrMulG(BigInt('0x' + v))) !== row.V) return '';
      qrVHeld[cardKey] = v;
      return v;
    }, function () { return ''; });
  }
  // v wiped from this phone: the keychain's and this session's (a reset, a hand-over, the card taken off this phone)
  function qrWipe(cardKey) {
    delete qrVHeld[cardKey];
    qrEdit(cardKey, function (r) { r.viewer = false; });
    return nativeJson('cardViewKey', { op: 'wipe', key: cardKey }, 5000).then(function () { return true; }, function () { return false; });
  }
  /* QR_KEYS P1 = 1 at a tap with the holder's say, on the phone whose refund key the record names: v sealed to it (GET_NONCE P1 = 1's
   * sixteen bytes, then K (65) ‖ v under a block of SHA-256("CashuCard/qr-seal" ‖ 01 ‖ x(r·K) ‖ K ‖ the sixteen ‖ 1F)), opened, held to
   * V and kept. Resolves true where v is now on this phone. (The byte at the end is the command's own, 1F; the block with GET_CARD's 16
   * is tried too, as "sealed exactly as c is" may mean either until the applet settles it: the wrong one never holds to V.) */
  function qrTakeV(t, card) {
    var row = cardsOnFile()[card.key];
    var R = String((card.record && card.record.refundKey) || '').toLowerCase();
    var mine = qrRow(card.key);
    if (!mine.V || !row || !/^0[23][0-9a-f]{64}$/.test(R) || String(row.refundKey || '').toLowerCase() !== R || !(Number(row.refundIndex) >= 0)) return Promise.resolve(false);
    var sealed = null;
    // (an owned card gives v to its owner's grant in this tap, as it gives c)
    var say = (card.info && card.info.owner && !card.granted) ? cardGrant(t, card.key).then(function (yes) { if (yes) card.granted = true; return yes; }) : Promise.resolve(true);
    return say.then(function (yes) {
      return yes ? cardSealKey(t, card) : null;
    }).then(function (key) {
      if (!key) return false;
      return t.ask(cardCommand(QR_INS.keys, 1, '', 0x61)).then(function (r) {
        var h = String(r.data || '').toLowerCase();
        if (r.sw !== '9000' || !/^04[0-9a-f]{192}$/.test(h)) return false;
        sealed = { K: h.substr(0, 130), v: h.substr(130, 64), nonce: key.nonce };
        return p2pkKeyAt(Number(row.refundIndex), 60000);
      });
    }).then(function (j) {
      if (!sealed || !j) return false;
      var r = String(j.privkey || '').toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(r) || String(j.pubkey || '').toLowerCase() !== R) return false;
      var shared = qrBytes(qrHex(qrPt(sealed.K).multiply(BigInt('0x' + r)).toBytes(false)).substr(2, 64));
      var v = '';
      [0x1f, 0x16].some(function (ins) {
        var block = sha256(qrText(QR_L.seal).concat([1], shared, qrBytes(sealed.K), qrBytes(sealed.nonce), [ins]));
        var cand = qrHex(qrBytes(sealed.v).map(function (x, i) { return x ^ block[i]; }));
        var k = BigInt('0x' + cand);
        if (k > BigInt(0) && k < qrN && qrX(qrMulG(k)) === mine.V) { v = cand; return true; }
        return false;
      });
      if (!v) { console.warn('[foxy] card: its viewing key did not open to the key printed on it; not kept'); return false; }
      return nativeJson('cardViewKey', { op: 'keep', key: card.key, V: mine.V, v: v }, 8000).then(function (k) {
        if (!(k && k.kept === true)) return false;
        qrVHeld[card.key] = v;
        qrEdit(card.key, function (x) { x.viewer = true; });
        return true;
      });
    }, function (e) { if (e && e.card === 'gone') throw e; console.warn('[foxy] card: its viewing key was not read: ' + ((e && e.message) || e)); return false; });
  }

  /* ---- looking (6.2) -------------------------------------------------------------------------------------------------------------- */

  /* One box asked on its own circuit, at every relay the phone holds for these notes (FoxyBridge+QrBox.swift): { relays: [{ ok, events,
   * full }] } in the phone's order, each relay's `until` the caller's (its cursor). `most`: bytes this ask may bring. */
  function qrBoxAsk(box, since, untils, most) {
    // (the phone asks its relays all at once on the box's one circuit, each up to 20 s: 30 s for the whole ask)
    return bridgeAsk('qrBoxAsk', { box: box, since: since, untils: untils, limit: QR_PAGE, most: most }, 30000).then(function (t) {
      var j = null;
      try { j = JSON.parse(String(t)); } catch (e) { j = null; }
      if (!j || !Array.isArray(j.relays)) return { relays: [] };
      return { relays: j.relays.map(function (r) { return { ok: !!(r && r.ok), events: (r && Array.isArray(r.events)) ? r.events : [], full: !!(r && r.full) }; }) };
    }, function () { return { relays: [] }; });
  }
  function qrToday() { return Math.floor(qrNowS() / QR_DAY); }
  /* The days a look asks, in order: `first` the last 31, the latest 16 first, newest first in blocks of 7, shuffled inside each block; a
   * routine look from the last look's day less one to tomorrow; a till's ask the last 14 and the three 29 to 31 back. */
  function qrDays(row, kind) {
    var today = qrToday(), out = [], i;
    if (kind === 'till') {
      for (i = 0; i < QR_TILL_DAYS; i++) out.push(today - i);
      QR_TILL_LATE.forEach(function (b) { out.push(today - b); });
      return out;
    }
    if (kind === 'first') {
      var soon = [], late = [];
      for (i = -1; i < QR_FIRST_DAYS; i++) (i < QR_FIRST_SOON ? soon : late).push(today - i);
      [soon, late].forEach(function (list) { for (var b = 0; b < list.length; b += 7) out = out.concat(qrShuffle(list.slice(b, b + 7))); });
      return out;
    }
    var from = Number(row.lookDay) > 0 ? Number(row.lookDay) - 1 : today - 1;
    for (var d = Math.min(today + 1, from + QR_FIRST_DAYS); d >= Math.max(from, today - QR_FIRST_DAYS); d--) out.push(d);
    // (days of earlier looks left part read: their cursors carry on, in the same order)
    Object.keys(row.days || {}).forEach(function (k) { var dd = Number(k); if (row.days[k] && !row.days[k].done && out.indexOf(dd) < 0 && dd >= today - QR_FIRST_DAYS) out.push(dd); });
    return out;
  }

  /* One day's box read as far as its caps allow, every relay's cursor moved only down (toward `since`): the events kept, by id. A full
   * page all at one second marks the day "a delivery may be hidden" and asks that second alone at later looks. Resolves { events,
   * bytes, done }. `day` is the box's (the AAD's) day; `cap` its bytes. */
  /* What a look may cost and keep (review of qr/phone, H3 and H4: a stranger holding V can post as much as relays take):
   *   - an event whose content is longer than any real note's is counted and skipped, never opened or hashed;
   *   - a note's plaintext longer than a 32-piece P note is junk;
   *   - at most QR_DLEQ_LOOK pieces' DLEQ checks a look, four at a time with the page let breathe between, a note dropped at its first
   *     piece that fails; what the budget did not reach stays unread (its day open) for the next look;
   *   - every event id handled is remembered as 12 hex of its hash, at most QR_SEEN_MOST a card, so the overlapping hour of the next look
   *     costs nothing; nothing else of a note that fails is kept;
   *   - a till keeps no note's body in the store: the sealed inner layers wait in this page's memory (QR_OUTER_MEM bytes in all) for the
   *     PIN tap that opens them, and a page loaded again reads them from the relays again. */
  var QR_CONTENT_MOST = 24 * 1024, QR_PLAIN_MOST = 16 * 1024, QR_DLEQ_LOOK = 256, QR_DLEQ_CHUNK = 4;
  var QR_DEPOSITS_MOST = 256;
  var QR_SEEN_MOST = 1024, QR_QUEUE_MOST = 256, QR_QUOTES_MOST = 32, QR_JUNK_MOST = 512, QR_OUTER_MEM = 2 * 1024 * 1024;
  /* The E's a till's card has answered s for whose notes filed nothing yet (red team F2, 2026-12-03): kept with s, so a later note under
   * the E is filed with no new key agreement. Never an E marked junk: junk is marked by note (its own id), never by E. */
  var QR_TRIED_MOST = 64;
  /* (review 2 H1/H2: the L notes a card's row keeps (`loads`), the short hashes of the pieces they gave (`ly`), and the rows of them filed
   * as owed to a card on this phone, by count and by bytes, with the ids of rows refused kept as ids alone) */
  var QR_LOADS_MOST = 32, QR_LY_MOST = 1024, QR_MB_ROWS_MOST = 8, QR_MB_BYTES_MOST = 48 * 1024, QR_MB_JUNK_MOST = 32, QR_LEFT_DATES_TAP = 4;
  var qrOuterMem = /** @type {Object<string, Object<string, Array<any>>>} */ ({});
  var qrOuterBytes = 0;
  function qrSeenHash(id) { return qrHex(sha256(qrText(String(id)))).slice(0, 10); }
  // (tests: the work a till asks of a note, `_qrPowBits`: a flood in a test cannot grind 20 bits for every note)
  function qrPowBits() { return (QR_TESTS && FoxyWallet._qrPowBits !== undefined) ? Number(FoxyWallet._qrPowBits) : QR_POW_BITS; }
  // (tests: a smaller queue, `_qrQueueMost`)
  function qrQueueMost() { return (QR_TESTS && Number(FoxyWallet._qrQueueMost) > 0) ? Number(FoxyWallet._qrQueueMost) : QR_QUEUE_MOST; }

  /* (review 3, H4b: each event's id is a hash of its whole text in this page's own sha256, about 2 ms an event of 10 KB, and a page of a
   * relay's events was hashed in one turn, about 90 ms. Worked out here first, as the walk below would, a turn of the page's own given
   * whenever one has run QR_ID_TURN_MS; one copy's text hashed once however many relays bring it. Nothing is decided here: the walk
   * below checks every id as before.) */
  var QR_ID_TURN_MS = 15;
  function qrEventIds(got, nowS) {
    var idOf = new Map(), byText = /** @type {Object<string, string>} */ ({});
    var all = [];
    ((got && got.relays) || []).forEach(function (r) {
      ((r && r.events) || []).forEach(function (ev) {
        if (!ev || !Number.isInteger(ev.created_at) || ev.created_at > nowS + 900) return;
        if (typeof ev.content === 'string' && ev.content.length > QR_CONTENT_MOST) return;
        // (no gift wrap of well-formed text is a note: never hashed, M2)
        if (!qrNoteShape(ev)) return;
        all.push(ev);
      });
    });
    var at = 0;
    var run = function () {
      var t0 = Date.now();
      while (at < all.length) {
        var ev = all[at++];
        var text = '';
        try { text = JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]); } catch (e) { text = ''; }
        var id = (text && Object.prototype.hasOwnProperty.call(byText, text)) ? byText[text] : qrEventId(ev);
        if (text) byText[text] = id;
        idOf.set(ev, id);
        if (Date.now() - t0 >= QR_ID_TURN_MS && at < all.length) return qrSleep(0).then(run);
      }
      return Promise.resolve(idOf);
    };
    return run();
  }
  function qrReadDay(key, day, cap, kind) {
    var row = qrRow(key);
    var V = row.V;
    var bx = qrBoxOf(V, day);
    var start = day * QR_DAY, nowS = qrNowS();
    var st = (row.days[day] && typeof row.days[day] === 'object') ? row.days[day] : { done: false, hidden: false, at: 0, cur: [] };
    // `since` for new notes from this phone's own clock: its last look at this box less an hour, never an event's time
    var since = Math.max(start - 3600, st.done && st.at ? st.at - 3600 : start - 3600);
    var top = Math.min(start + QR_DAY + 3600, nowS + 900);
    var events = {}, good = {}, from = {}, bytes = 0, rounds = 0, big = {}, stepped = false, overfull = false;
    // (a day read to its end before is read again from `since`, every relay's cursor begun again: only what came since is new)
    var cur = (!st.done && Array.isArray(st.cur)) ? st.cur.slice() : [];
    st.done = false;
    var step = function () {
      rounds += 1;
      var untils = cur.map(function (c) { return (c && Number(c.until) > 0) ? Number(c.until) : null; });
      return qrBoxAsk(bx.box, since, untils.length ? untils : [null], Math.max(1, cap - bytes)).then(function (got) {
        return qrEventIds(got, nowS).then(function (ids) { return { got: got, ids: ids }; });
      }).then(function (gi) {
        var got = gi.got, idOf = gi.ids;
        var more = false;
        got.relays.forEach(function (r, i) {
          var was = cur[i] && Number(cur[i].until) > 0 ? Number(cur[i].until) : top;
          var oldest = Infinity, oneSecond = r.events.length > 0, first = r.events.length ? r.events[0].created_at : 0, moved = true;
          r.events.forEach(function (ev) {
            if (!ev || !Number.isInteger(ev.created_at)) return;
            // an event dated more than 15 minutes ahead of this phone's clock is ignored: kept for nothing, moving no cursor
            if (ev.created_at > nowS + 900) return;
            if (ev.created_at > was) { moved = false; return; }
            if (ev.created_at !== first) oneSecond = false;
            oldest = Math.min(oldest, ev.created_at);
            var size = typeof ev.content === 'string' ? ev.content.length : 0;
            // (longer than any note: counted, and never hashed or opened)
            if (size > QR_CONTENT_MOST) { var bk = String(ev.id || '') + ':' + ev.created_at; if (!big[bk]) { big[bk] = 1; bytes += size; } return; }
            /* (another kind, or content with a lone surrogate: no note, counted as one in the look's bytes, and never hashed, kept or
             * opened, outside review of Build 32, M2) */
            if (!qrNoteShape(ev)) { var nk = 'n:' + String(ev.id || '') + ':' + ev.created_at; if (!big[nk]) { big[nk] = 1; bytes += size + 400; } return; }
            /* (keyed by the id worked out here, never the id a relay gave, red team F1: a copy whose own id is not the id it came with is
             * dropped, nothing marked. Under one id every field is fixed but the signature: each relay's first copy of an id is weighed once,
             * and a copy whose signature checks always takes the place of one that does not (F1-bis), so no relay's copies can crowd out
             * another relay's good one; a check at most once a relay an id) */
            var id = idOf.has(ev) ? idOf.get(ev) : qrEventId(ev);
            if (!id || String(ev.id || '') !== id) return;
            if (from[i + ':' + id]) return;
            from[i + ':' + id] = 1;
            if (events[id]) {
              if (events[id].sig === ev.sig) return;
              if (good[id] === undefined) good[id] = qrEventSigOk(events[id], id);
              if (!good[id] && qrEventSigOk(ev, id)) { events[id] = ev; good[id] = true; }
              return;
            }
            size += 400;
            if (bytes + size > cap) return;
            bytes += size;
            events[id] = ev;
          });
          if (!r.ok || !moved) { cur[i] = cur[i] || null; return; }
          if (r.full && r.events.length) {
            if (oneSecond && r.events.length >= QR_PAGE) {
              // an overfull second (a page full by count, all at one second): marked, not stepped over; asked alone again at later looks
              st.hidden = true;
              overfull = true;
              cur[i] = { until: oldest };
              return;
            }
            // the cursor only moves forward (down): never back up
            var next = oldest;
            /* (a page that ends at the second it began at, a relay's share smaller than that second's notes: stepped one second down, the
             * day marked "a delivery may be hidden", so the notes before it are still read, review H2) */
            if (!(next < was)) { if (was - 1 > since) { cur[i] = { until: was - 1 }; st.hidden = true; stepped = true; more = true; } return; }
            cur[i] = { until: next };
            more = true;
          } else cur[i] = { until: since, done: true };
        });
        var allDone = got.relays.length > 0 && cur.length >= got.relays.length && cur.every(function (c) { return c && c.done; });
        if (more && bytes < cap && rounds < 64) return qrSleep(kind === 'till' ? 0 : qrGapMs('tap')).then(step);
        st.cur = allDone ? [] : cur;
        st.done = allDone;
        // (a day read to its end with no second stepped over and none overfull: nothing hidden in it any more)
        if (allDone && !stepped && !overfull) st.hidden = false;
        st.at = nowS;
        return null;
      });
    };
    return step().then(function () {
      qrEdit(key, function (r) { r.days[day] = st; });
      return { events: events, good: good, bytes: bytes, done: st.done, box: bx };
    });
  }

  /* A look in a card's boxes: `kind` 'first', 'routine' or 'till'. Every note found is sorted (a viewer: opened with v; a till: its E
   * queued), then each deposit checked at the mint (`qrCheck`). Resolves what waits (`qrWaiting`), and tells the app once
   * (`_onCardQrWaiting`). One look a card at a time. */
  var qrLooking = /** @type {Object<string, Promise<any>|undefined>} */ ({});
  function qrLook(key, kind, opts) {
    var o = opts || {};
    if (qrLooking[key]) return /** @type {Promise<any>} */ (qrLooking[key]);
    var row = qrRow(key);
    if (!row.V) return Promise.resolve(qrWaiting(key));
    var k = kind || (row.firstDone ? 'routine' : 'first');
    var budget = /** @type {any} */ ({ dleq: QR_DLEQ_LOOK, held: [], heldNow: false });
    // (the card's mint's keysets made ready first where the phone is at another mint, H8; nothing asked where it is that mint)
    /* (and the card's secrets from this phone's keychain, read once a session, before any note is read: an L note of a stranger's is then
     * dropped as it is opened on the card's own phone, never left waiting where it could crowd out the card's own, outside review of
     * Build 32, H5; no request, and nothing on a phone that is not the card's own) */
    var run = qrWalletLoad(row.mint).then(function () { return cardSecretsLoad(key).then(null, function () { return null; }); }).then(function () { return qrV(key); }).then(function (v) {
      if (k !== 'till' && !v && !row.firstDone) k = 'till';
      return (v ? qrFileQueued(key, v, budget) : Promise.resolve(0)).then(function () { return v; });
    }).then(function (v) {
      var days = qrDays(row, k);
      var total = 0;
      var readAll = function () {
        total = 0;
        var boxCap = k === 'till' ? QR_TILL_BOX_MOST : QR_BOX_MOST;
        var one = function (day) {
          if (total >= QR_LOOK_MOST) return Promise.resolve(null);
          return qrReadDay(key, day, Math.min(boxCap, QR_LOOK_MOST - total), k).then(function (got) {
            total += got.bytes;
            return qrIngest(key, day, got, v, budget);
          });
        };
        var all;
        // (a till's ask: every box at once, each on its own circuit; their notes sorted one box after another, never two at once)
        if (k === 'till') {
          var sorting = Promise.resolve(null);
          all = Promise.all(days.map(function (day) {
            if (total >= QR_LOOK_MOST) return Promise.resolve(null);
            return qrReadDay(key, day, Math.min(boxCap, QR_LOOK_MOST - total), k).then(function (got) {
              total += got.bytes;
              sorting = sorting.then(function () { return qrIngest(key, day, got, v, budget); });
              return sorting;
            });
          }));
        } else all = days.reduce(function (chain, d, i) {
          return chain.then(function () { return i ? qrSleep(qrGapMs(o.tap ? 'tap' : 'look')) : null; }).then(function () { return one(d); });
        }, Promise.resolve(null));
        return all;
      };
      /* (notes in a keyset of the card's mint not known here: asked of the mint by id once the boxes are read, and where any was settled,
       * the days read again in this same look, so a deposit is found or let go now, review of b32/ext-qrnotes M1, M2) */
      /* (a round: the mint asked of the ids wanted, and the notes held back for them filed again from memory, never the relays asked again;
       * at most QR_KEYS_ROUNDS a look; what is still held at the end leaves its day open, read again at a later look) */
      var round = function (left) {
        if (!budget.held.length || left < 1) return Promise.resolve(null);
        return qrKeysFetch(row.mint, budget).then(function (n) { return n > 0 ? qrHeldRefile(key, budget).then(function () { return round(left - 1); }) : null; });
      };
      var looked = readAll().then(function () { return round(QR_KEYS_ROUNDS); }).then(function () { return qrDepositFees(key, row.mint, budget); }).then(function () {
        var still = budget.held.splice(0);
        if (still.length) qrEdit(key, function (r) { still.forEach(function (h) { if (r.days[h.day]) r.days[h.day].done = false; }); });
      });
      return looked.then(function () {
        qrEdit(key, function (r) { r.lookDay = qrToday(); r.lookAt = Date.now(); if (k === 'first' || k === 'till') r.firstDone = r.firstDone || k === 'first'; });
        return o.noCheck ? null : qrCheck(key);
      });
    }).then(function () {
      var w = qrWaiting(key);
      qrTell(key, w);
      return w;
    });
    qrLooking[key] = run;
    var done = function () { delete qrLooking[key]; };
    run.then(done, done);
    return run;
  }
  // what waits, told to the app once for what it is (`_onCardQrWaiting`)
  var qrTold = /** @type {Object<string, string>} */ ({});
  function qrTell(key, w) {
    var sig = JSON.stringify([w.verified, w.pending, w.late, w.may]);
    if (qrTold[key] === sig) return;
    qrTold[key] = sig;
    if (!w.any || typeof FoxyWallet._onCardQrWaiting !== 'function') return;
    try { FoxyWallet._onCardQrWaiting(Object.assign({ card: key }, w)); } catch (e) {}
  }

  /* ---- sorting (6.3) -------------------------------------------------------------------------------------------------------------- */

  /* The card's mint's keysets, never the connected wallet's where the phone is at another mint (outside review of Build 31, H8: a deposit
   * looked at while the phone was on another mint was junk, and its note marked seen for good). The connected wallet where it is the card's
   * mint; else one built for that mint alone, with no seed, loaded with no card held (`qrWalletLoad`, kept for the session). `mint`
   * omitted: the connected wallet, as before. */
  var qrMintWallets = /** @type {Object<string, any>} */ ({});
  function qrWalletOf(mint) {
    if (mint === undefined) return wallet || null;
    var m = '';
    try { m = canonicalMint(String(mint || '')); } catch (e) { m = ''; }
    if (!m) return null;
    try { if (wallet && canonicalMint(mintOf(wallet)) === m) return wallet; } catch (e2) {}
    return qrMintWallets[m] || null;
  }
  /* A wallet for the card's mint made ready, never while a card is held (none is then: its keys are 'not here', and nothing is let go).
   * Built here, with no seed, on a circuit of its own; each of its requests waits for every card to be let go, so a tap that starts while it
   * loads is never joined by a mint request (review of b32/ext-qrnotes L2). One load a mint at a time. */
  var qrWalletLoading = /** @type {Object<string, Promise<any>|undefined>} */ ({});
  function qrWalletLoad(mint) {
    if (!mint || qrWalletOf(mint) || (QR_TESTS && FoxyWallet._qrMintKeys)) return Promise.resolve(null);
    if (cardHolding.length) return Promise.resolve(null);
    var m = canonicalMint(String(mint));
    if (qrWalletLoading[m]) return /** @type {Promise<any>} */ (qrWalletLoading[m]);
    var p = Promise.resolve().then(function () {
      var label = 'qrkeys:' + newCircuitLabel();
      var ow = newWallet(m, {});
      var m0 = ow.mint;
      if (m0 && typeof m0._request === 'function') {
        var orig = m0._request;
        m0._request = function (o) {
          return cardWhenFree(function () {
            return orig === FoxyWallet.nativeRequest ? FoxyWallet.nativeRequest(Object.assign({}, o, { foxyCircuit: label })) : orig.call(m0, o);
          });
        };
      }
      return withTimeout(Promise.resolve().then(function () { return ow.loadMint(); }), 60000, hostOf(m)).then(function () { qrMintWallets[m] = ow; return null; });
    }).then(null, function () { return null; });
    qrWalletLoading[m] = p;
    var done = function () { delete qrWalletLoading[m]; };
    p.then(done, done);
    return p;
  }
  /* Keysets of the card's mint the wallet here does not hold the keys of (review of b32/ext-qrnotes M1, M2): one made after the wallet was
   * loaded (rotated while Foxy stays open), or one the mint has retired (listed by /v1/keysets, given no keys by /v1/keys). A note in one
   * is 'capped' and the id wanted; the look asks the mint for it by its id (`qrKeysFetch`, /v1/keys/{id}, no card held, a few a look), and
   * judges the note on that answer: its keys, or junk where the mint says it has no such keyset. Kept by mint for the session, bounded. */
  var qrKeysExtra = /** @type {Object<string, Object<string, any>>} */ ({});
  var qrKeysWant = /** @type {Object<string, Object<string, boolean>>} */ ({});
  var QR_KEYS_WANT_MOST = 32, QR_KEYS_FETCH_LOOK = 4, QR_KEYS_EXTRA_MOST = 256, QR_KEYS_ROUNDS = 4;
  function qrMintOfWallet(w, mint) {
    try { return canonicalMint(String(mint !== undefined ? mint : mintOf(w))); } catch (e) { return ''; }
  }
  /* the mint's key for an amount in a keyset of the card's mint, of `unit`: '' for none, null where this phone cannot say now (no wallet
   * for that mint here, or a keyset whose keys it has not asked the mint for yet): never junk for that, 'capped' (`_qrMintKeys`: a test's
   * mint) */
  function qrKeyOf(unit, mint) {
    return function (id, amount) {
      var hook = QR_TESTS && FoxyWallet._qrMintKeys;
      if (hook) { var k0 = hook[String(id).toLowerCase()]; return k0 && (!k0.unit || k0.unit === unit) ? String(k0.keys[String(amount)] || '') : ''; }
      var w = qrWalletOf(mint);
      if (!w) return null;
      try {
        var ks = keysetFor(w, String(id));
        if (ks && ks.keys) {
          if (String(ks.unit || 'sat').toLowerCase() !== unit) return '';
          return String(ks.keys[String(amount)] || '').toLowerCase();
        }
        var m = qrMintOfWallet(w, mint), lid = String(id).toLowerCase();
        var x = (qrKeysExtra[m] || {})[lid];
        if (x === 'none') return '';
        if (x && typeof x === 'object') return x.unit !== unit ? '' : String(x.keys[String(amount)] || '').toLowerCase();
        var want = qrKeysWant[m] = qrKeysWant[m] || {};
        /* (a flood of made-up ids: past the bound, an id not wanted yet is held back too, 'capped', never junk; the mint's list settles
         * the wanted ones a round at a time, and a later round of the same look reads it again, review of b32/ext-qrnotes N1) */
        if (!want[lid] && Object.keys(want).length >= QR_KEYS_WANT_MOST) return null;
        want[lid] = true;
        return null;
      } catch (e) { return ''; }
    };
  }
  /* The keysets wanted for a mint asked of it, no card held (`qrAsk`): its list, /v1/keysets (kept a minute: a look's rounds ask it once),
   * which names every keyset it has, retired ones too, so an id it does not list is settled at once as 'none' (junk from then on), however
   * many are wanted (review of b32/ext-qrnotes N1); then /v1/keys/{id} for at most QR_KEYS_FETCH_LOOK of the listed ones. An id answered
   * with its keys is kept; one the mint says it does not know (400 or 404, or a keyset code, 12001 or 12002) is 'none'; one with no answer,
   * or any other (429, 5xx, another code), stays wanted. With no list, the ids are asked by id alone. Resolves how many were settled. */
  var qrKeysList = /** @type {Object<string, any>} */ ({});
  var QR_KEYS_LIST_MS = 60000;
  function qrKeysFetch(mint, look) {
    var lk = look || {};
    var m = '';
    try { m = canonicalMint(String(mint || '')); } catch (e) { m = ''; }
    if (!m || !Object.keys(qrKeysWant[m] || {}).length) return Promise.resolve(0);
    var settled = 0;
    var put = function (id, v) {
      var x = qrKeysExtra[m] = qrKeysExtra[m] || {};
      if (Object.keys(x).length >= QR_KEYS_EXTRA_MOST) delete x[Object.keys(x)[0]];
      x[id] = v;
      if (qrKeysWant[m]) delete qrKeysWant[m][id];
      settled += 1;
    };
    /* (the mint's own no, a 4xx with its error code (`keysMintSaidNo`) or a keyset code: a bare 400 or 404, a proxy's or a page's, is no
     * answer, and the id stays wanted, outside review of Build 32, M4) */
    var refused = function (e) {
      var code = Number(e && e.code);
      return !!e && (keysMintSaidNo(e) || code === 12001 || code === 12002);
    };
    var ask = function () {
      lk.listAsked = true;
      return qrAsk(m + '/v1/keysets', 'GET', null).then(function (j) {
        if (!j || !Array.isArray(j.keysets)) return null;
        var meta = {};
        j.keysets.forEach(function (k) { if (k && k.id) meta[String(k.id).toLowerCase()] = k; });
        qrKeysList[m] = { at: Date.now(), meta: meta };
        return meta;
      }, function () { return null; });
    };
    var cached = qrKeysList[m];
    /* (a kept list that does not name a wanted id is asked for again before that id is called unknown, a keyset may be newer; the list is
     * asked at most once a look, `look.listAsked`) */
    var fresh = cached && Date.now() - cached.at < QR_KEYS_LIST_MS;
    var list = lk.listAsked ? Promise.resolve(cached ? cached.meta : null)
      : fresh ? Promise.resolve(cached.meta).then(function (meta) { return Object.keys(qrKeysWant[m] || {}).every(function (id) { return !!meta[id]; }) ? meta : ask(); })
      : ask();
    return list.then(function (meta) {
      var ids = Object.keys(qrKeysWant[m] || {});
      if (meta) ids = ids.filter(function (id) { if (meta[id]) return true; put(id, 'none'); return false; });
      return ids.slice(0, QR_KEYS_FETCH_LOOK).reduce(function (c, id) {
        return c.then(function () {
          return qrAsk(m + '/v1/keys/' + encodeURIComponent(id), 'GET', null).then(function (j) {
            var k = ((j && j.keysets) || []).filter(function (x) { return x && String(x.id).toLowerCase() === id; })[0];
            var keys = {};
            if (k && k.keys && typeof k.keys === 'object') Object.keys(k.keys).forEach(function (a) { var h = String(k.keys[a]).toLowerCase(); if (/^0[23][0-9a-f]{64}$/.test(h)) keys[a] = h; });
            if (!k || !Object.keys(keys).length) { put(id, 'none'); return; }
            var mt = (meta && meta[id]) || {};
            // (the fee as the keys' own answer gives it (NUT-02 puts it there), else as the mint's list does: the list may not have come)
            var fee = k.input_fee_ppk !== undefined && k.input_fee_ppk !== null ? k.input_fee_ppk : mt.input_fee_ppk;
            var unit = String(k.unit || mt.unit || 'sat').toLowerCase(), ppk = satsOf(fee || 0);
            /* (keys that do not make the id they are given for (NUT-02) are not the keyset's: none of a note's pieces is judged by them. Junk
             * only where the mint's list came, so the fee and expiry the id is made of were known; with no list the id stays wanted, asked
             * again at a later look, never an honest keyset judged on a fee this phone did not have, review of b32/ext2-qrnotes F1) */
            if (!qrKeysetIdOk(id, keys, unit, ppk, k.final_expiry || mt.final_expiry)) { if (meta && meta[id]) put(id, 'none'); return; }
            put(id, { unit: unit, keys: keys, ppk: ppk });
          }, function (e) { if (refused(e)) put(id, 'none'); });
        });
      }, Promise.resolve(null));
    }).then(function () { return settled; });
  }
  /* A keyset's id worked out again from its keys (NUT-02): version 00, the first 7 bytes of SHA-256 of the keys in amount order; version 01,
   * of "amount:key,…|unit:…" with its fee and expiry where set. An id of another form (an old base64 id) cannot be held to its keys here
   * and is taken as given, as the wallet takes it. */
  function qrKeysetIdOk(id, keys, unit, ppk, expiry) {
    var lid = String(id).toLowerCase();
    var CT = window.CashuTS || {};
    if (!/^(00[0-9a-f]{14}|01[0-9a-f]{14}|01[0-9a-f]{64})$/.test(lid) || typeof CT.deriveKeysetId !== 'function') return true;
    try {
      var v = parseInt(lid.slice(0, 2), 16);
      var made = String(CT.deriveKeysetId(keys, v === 0 ? { versionByte: 0 } : { versionByte: 1, unit: unit, input_fee_ppk: ppk || undefined, expiry: expiry || undefined })).toLowerCase();
      return made === lid || (lid.length === 16 && made.slice(0, 16) === lid);
    } catch (e) { return false; }
  }
  function qrMintKey(id, amount, unit, mint) { return qrKeyOf(unit === 'usd' ? 'usd' : 'sat', mint)(id, amount) || qrKeyOf(unit === 'usd' ? 'sat' : 'usd', mint)(id, amount) || ''; }
  // the card's mint, as its record names it (kept from a read), and the notes' mint held to it
  function qrMintOk(row, mint) { return !!row.mint && canonicalMint(String(mint)) === canonicalMint(String(row.mint)); }

  // the ids a card's looks have handled (hashed, bounded), as a set
  function qrSeenSet(row) { var o = {}; (row.seen || []).forEach(function (h) { o[h] = 1; }); return o; }
  function qrSeenAdd(key, hashes) {
    if (!hashes.length) return;
    qrEdit(key, function (r) { r.seen = (r.seen || []).concat(hashes).slice(-QR_SEEN_MOST); });
  }
  function qrMemAdd(key, E, x) {
    var size = String(x.c).length + 200;
    if (qrOuterBytes + size > QR_OUTER_MEM) return false;
    var m = qrOuterMem[key] = qrOuterMem[key] || {};
    var list = m[E] = m[E] || [];
    if (list.some(function (y) { return y.id === x.id; })) return true;
    if (list.length >= 8) return false;
    list.push(x);
    qrOuterBytes += size;
    return true;
  }
  // bodies let go from memory, the bytes they held given back (H10: `delete` alone kept them counted, and a full count refused every note)
  function qrMemDrop(key, E) { qrMemTake(key, E); }
  function qrMemDropAll(key) { Object.keys(qrOuterMem[key] || {}).forEach(function (E) { qrMemTake(key, E); }); delete qrOuterMem[key]; }
  function qrMemTake(key, E) {
    var m = qrOuterMem[key] || {};
    var list = m[E] || [];
    delete m[E];
    list.forEach(function (x) { qrOuterBytes -= String(x.c).length + 200; });
    return list;
  }

  /* Events of one day's box into the card's row, the page let breathe between notes: a viewer opens each with v and files the deposit;
   * a till queues each E it has not seen (first-seen order, ties by its keyed hash) and keeps the sealed inner layers in memory for the
   * PIN tap that opens them (an E already opened is filed with the s it gave). Resolves when done. */
  function qrIngest(key, day, got, v, budget) {
    var ids = Object.keys(got.events);
    if (!ids.length) return Promise.resolve(null);
    var row0 = qrRow(key);
    var seen = qrSeenSet(row0);
    var secret = qrAll().secret;
    var handled = [];
    var capped = false;
    var fresh = [];
    var each = ids.filter(function (id) { return !seen[qrSeenHash(id)]; });
    var step = function (i) {
      if (i >= each.length) return Promise.resolve(null);
      var id = each[i];
      /* the work counted first, before any key agreement, signature or opening (red team F3): under 20 bits, seen and never opened; on the
       * card's own phone too (review 2 H2: an L note of a stranger's, made by anyone who holds the printed code, costs its 20 bits) */
      if (qrWorkBits(got.events[id]) < qrPowBits()) { handled.push(qrSeenHash(id)); return step(i + 1); }
      // the copy kept, its BIP-340 signature checked (F1); not good: nothing marked, a good copy may still come from another relay
      var ev = got.events[id];
      if (!((got.good || {})[id] === true || ((got.good || {})[id] === undefined && qrEventSigOk(ev, id)))) return qrSleep(0).then(function () { return step(i + 1); });
      if (QR_TESTS) FoxyWallet._qrOpens = (Number(FoxyWallet._qrOpens) || 0) + 1;
      var outer = /** @type {any} */ (qrOuterOpen(ev, got.box.box, got.box.b));
      if (!outer) { handled.push(qrSeenHash(id)); return qrSleep(0).then(function () { return step(i + 1); }); }
      if (v) {
        var sv = qrSOf(v, outer.E);
        budget.heldNow = false;
        return qrFileAsync(key, outer, sv, day, budget).then(function (r) {
          if (qrHeld(budget, r, { id: id, outer: outer, s: sv, day: day })) return step(i + 1);
          if (r === 'capped') capped = true; else handled.push(qrSeenHash(id));
          return qrSleep(0).then(function () { return step(i + 1); });
        });
      }
      // a till: no card key agreement is ever spent on a note under 20 bits of work; all work of 20 bits or more counts as equal
      if (outer.bits < qrPowBits()) { handled.push(qrSeenHash(id)); return step(i + 1); }
      var row = qrRow(key);
      var q = row.queue.filter(function (x) { return x.E === outer.E; })[0] || (row.tried || []).filter(function (x) { return x.E === outer.E; })[0];
      if (q && q.s) {
        budget.heldNow = false;
        return qrFileAsync(key, outer, q.s, day, budget).then(function (r) {
          if (qrHeld(budget, r, { id: id, outer: outer, s: q.s, day: day })) return step(i + 1);
          if (r === 'capped') capped = true; else handled.push(qrSeenHash(id));
          return qrSleep(0).then(function () { return step(i + 1); });
        });
      }
      if ((q && q.junk) || (row.junk || []).indexOf(qrSeenHash('E:' + outer.E)) >= 0) { handled.push(qrSeenHash(id)); return step(i + 1); }
      // (kept in memory until its E is opened; not marked handled, so a page loaded again reads it again; a body refused for room keeps
      // the day open, so the next look reads it again, F2)
      if (!qrMemAdd(key, outer.E, { id: outer.id, n: outer.n, c: outer.c, day: day })) capped = true;
      if (!q && !fresh.some(function (x) { return x.E === outer.E; })) fresh.push({ E: outer.E, rank: qrHex(qrH(qrBytes(secret), qrBytes(outer.id))) });
      return step(i + 1);
    };
    return step(0).then(function () {
      fresh.sort(function (a, b) { return a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0; });
      qrEdit(key, function (r) {
        r.seen = (r.seen || []).concat(handled).slice(-QR_SEEN_MOST);
        r.queue = qrQueueCap(r.queue.concat(fresh.map(function (x) { return { E: x.E, at: Date.now() }; })));
        // (the bodies of E's the queue's bound let go: let go from memory too, H10)
        var kept = {};
        r.queue.forEach(function (x) { kept[x.E] = true; });
        Object.keys(qrOuterMem[key] || {}).forEach(function (E) { if (!kept[E]) qrMemDrop(key, E); });
        // (what the work budget did not reach: the day stays open, and the next look reads it again)
        if (capped && r.days[day]) r.days[day].done = false;
      });
      return null;
    });
  }
  /* A note held back only for its keyset's keys (`budget.heldNow`, set by `qrFileAsync` / `qrFileLeft`), kept in memory for the look's
   * settling rounds (`budget.held`), which file it again once the mint has been asked of the keyset, with no relay asked again (the keeper's
   * speed: one made-up note costs no more requests than none). True where it was kept so. */
  function qrHeld(budget, r, h) {
    var held = r === 'capped' && budget.heldNow && Array.isArray(budget.held);
    budget.heldNow = false;
    if (held) budget.held.push(h);
    return held;
  }
  /* The look's held notes filed again from memory: those filed or junk now marked seen; one still waiting for its keyset kept for the next
   * round; one capped for another reason (the look's budget) leaves its day open, as a look does. */
  function qrHeldRefile(key, budget) {
    var list = budget.held.splice(0);
    var seen = [], open = [];
    return list.reduce(function (c, h) {
      return c.then(function () {
        budget.heldNow = false;
        return qrFileAsync(key, h.outer, h.s, h.day, budget).then(function (r) {
          if (qrHeld(budget, r, h)) return null;
          if (r === 'capped') open.push(h.day); else seen.push(qrSeenHash(h.id));
          return qrSleep(0);
        });
      });
    }, Promise.resolve(null)).then(function () {
      if (!seen.length && !open.length) return null;
      qrEdit(key, function (r) {
        r.seen = (r.seen || []).concat(seen).slice(-QR_SEEN_MOST);
        open.forEach(function (d) { if (r.days[d]) r.days[d].done = false; });
      });
      return null;
    });
  }
  /* The till's queue bounded (review M2): junk (opened, filed nothing) goes first, then the newest seen, so a flood that arrives after a
   * note was seen never pushes it out; what was opened and filed stays first. */
  function qrQueueCap(list) {
    var q = list.filter(function (x) { return !x.junk; });
    if (q.length > qrQueueMost()) q = q.slice(0, qrQueueMost());
    return q;
  }

  /* Notes a look queued before this phone had v (a till's look, or the look right after a set-up), opened with v now: no card needed. */
  function qrFileQueued(key, v, budget) {
    if (!v) return Promise.resolve(0);
    var m = qrOuterMem[key] || {};
    var Es = Object.keys(m);
    var n = 0;
    return Es.reduce(function (chain, E) {
      return chain.then(function () {
        var s = qrSOf(v, E);
        var list = qrMemTake(key, E);
        return list.reduce(function (c2, x) {
          return c2.then(function () { return qrFileAsync(key, { E: E, n: x.n, c: x.c }, s, x.day, budget || { dleq: QR_DLEQ_LOOK }).then(function (r) { if (r === 'filed') n += 1; }); });
        }, Promise.resolve(null));
      });
    }, Promise.resolve(null)).then(function () {
      qrEdit(key, function (r) { r.queue = []; });
      return n;
    });
  }
  /* A till's E's opened under the PIN, filed with the s each gave, from the bodies this page holds; an E that files nothing keeps its s. */
  function qrFileOpened(key) {
    var row = qrRow(key);
    var budget = { dleq: QR_DLEQ_LOOK };
    return row.queue.filter(function (x) { return x.s && !x.filed && !x.junk; }).reduce(function (chain, q) {
      return chain.then(function () {
        var list = qrMemTake(key, q.E);
        var filed = false, doneIds = [];
        return list.reduce(function (c2, x) {
          return c2.then(function () { return qrFileAsync(key, { E: q.E, n: x.n, c: x.c }, q.s, x.day, budget).then(function (r) { if (r === 'filed') filed = true; if (r !== 'capped') doneIds.push(x.id); }); });
        }, Promise.resolve(null)).then(function () {
          if (!list.length) return null;
          qrEdit(key, function (r) {
            // (an E that filed nothing leaves the queue but keeps its s, never marked junk: its notes are junk by their own ids, F2)
            r.queue.forEach(function (y) { if (y.E === q.E) { if (filed) y.filed = true; else y.junk = true; } });
            if (!filed) r.tried = r.tried.filter(function (y) { return y.E !== q.E; }).concat([{ E: q.E, s: q.s, at: Date.now() }]).slice(-QR_TRIED_MOST);
            r.queue = qrQueueCap(r.queue);
            // (marked by note: the bodies filed or found junk; one the look's budget did not reach is read again and filed with the E's s)
            r.seen = (r.seen || []).concat(list.filter(function (x) { return doneIds.indexOf(x.id) >= 0; }).map(function (x) { return qrSeenHash(x.id); })).slice(-QR_SEEN_MOST);
            list.forEach(function (x) { if (doneIds.indexOf(x.id) < 0 && r.days[x.day]) r.days[x.day].done = false; });
          });
          return null;
        });
      });
    }, Promise.resolve(null));
  }

  /* A note opened with s into the card's row: a Q note's quote kept to be asked of the mint (at most QR_QUOTES_MOST, the newest seen);
   * a P note's pieces checked cheaply first (its mint, unit, keysets, amounts, size), then rebuilt and their DLEQ checked offline four at
   * a time, stopping at the first that fails. Resolves 'filed', 'junk' or 'capped' (the look's budget is spent: try again later). */
  function qrFileAsync(key, outer, s, day, budget) {
    var opened = qrInnerOpen(outer, s, day);
    if (opened && opened.text.length > QR_PLAIN_MOST) return Promise.resolve('junk');
    var note = /** @type {any} */ (qrNoteOf(opened));
    var row = qrRow(key);
    if (!note || !qrMintOk(row, note.mint)) return Promise.resolve('junk');
    if (note.kind === 'q') {
      if ((row.junk || []).indexOf(qrSeenHash(note.quote)) >= 0) return Promise.resolve('junk');
      /* (outside review of Build 31, H2: at QR_QUOTES_MOST the note just added was the one let go, and its note marked seen: 32 free unpaid
       * quotes hid every later Lightning deposit. Room is made first, never by the new note: junk, then issued or covered, then the oldest
       * the mint said is UNPAID. A quote the mint has said nothing of yet, or PAID and not issued, is never let go; where nothing may go,
       * the note is 'capped': not marked seen, read again once the mint has been asked of the others.) */
      return Promise.resolve(qrEdit(key, function (r) {
        if (r.quotes[note.quote]) return 'filed';
        var ids = Object.keys(r.quotes);
        var need = ids.length + 1 - QR_QUOTES_MOST;
        if (need > 0) {
          var rank = function (x) { return x.junk ? 0 : (x.covered || x.state === 'ISSUED' || x.state === 'EXPIRED') ? 1 : x.state === 'UNPAID' ? 2 : 9; };
          var go = ids.filter(function (q) { return rank(r.quotes[q]) < 9; }).sort(function (a, b) {
            var x = r.quotes[a], y = r.quotes[b];
            return (rank(x) - rank(y)) || (Number(x.seenAt || 0) - Number(y.seenAt || 0));
          });
          // (never one a convert signed and has not minted: its pieces are still to come from the mint)
          go = go.filter(function (q) { return !r.converts.some(function (cv) { return cv.quote === q && cv.state === 'signed'; }); });
          if (go.length < need) return 'capped';
          go.slice(0, need).forEach(function (q) { delete r.quotes[q]; });
        }
        r.quotes[note.quote] = { E: outer.E, s: s, unit: note.unit, L: note.L, amount: note.amount, state: '', at: 0, seenAt: Date.now() };
        return 'filed';
      }));
    }
    // (an L note filed after a turn of the page's own: a look that opens many holds it for one note's proofs at a time, review 3 LOW 3)
    if (note.kind === 'l') return qrSleep(0).then(function () { return qrFileLeft(key, outer.E, note, budget); });
    var keyOf = qrKeyOf(note.unit, row.mint);
    if (!note.proofs.every(function (p) { return p.a <= 1048576; })) return Promise.resolve('junk');
    // (the card's mint's keys not here now: read again at a later look, never marked seen, H8)
    var Ks = note.proofs.map(function (p) { return keyOf(p.id, p.a); });
    if (Ks.some(function (k) { return k === null; })) { budget.heldNow = true; return Promise.resolve('capped'); }
    if (!Ks.every(function (k) { return !!k; })) return Promise.resolve('junk');
    if (budget.dleq < 1) return Promise.resolve('capped');
    var keys = qrFromS(s, row.W);
    var pieces = [];
    var chunk = function (at) {
      if (at >= note.proofs.length) return Promise.resolve(true);
      for (var i = at; i < Math.min(note.proofs.length, at + QR_DLEQ_CHUNK); i++) {
        var p = note.proofs[i];
        var nonce = qrNonceJ(s, p.j);
        var secret = qrDepSecret(nonce, keys.Kp, note.L, note.R);
        var Y = qrY(secret);
        if (pieces.some(function (x) { return x.Y === Y; })) continue;
        // (the look's budget counts each check made: a note the budget cannot finish is left for the next look, unhandled)
        if (budget.dleq < 1) return Promise.resolve('capped');
        budget.dleq -= 1;
        if (!qrDleqOk(Y, p.C, keyOf(p.id, p.a), qrRhoJ(s, p.j), p.e, p.s)) return Promise.resolve(false);
        var ppk = qrPpkOf(p.id, row.mint);
        pieces.push({ j: p.j, id: String(p.id).toLowerCase(), a: p.a, C: p.C, Y: Y, secret: secret, nonce: nonce, state: '', ppk: ppk === null ? undefined : ppk });
      }
      return qrSleep(0).then(function () { return chunk(at + QR_DLEQ_CHUNK); });
    };
    return chunk(0).then(function (good) {
      if (good === 'capped') return 'capped';
      if (!good || !pieces.length) return 'junk';
      var ok = qrEdit(key, function (r) {
        // (at the most deposits kept, a new one waits for a later look, not marked seen: none of those kept is let go for it, H10)
        if (!r.deposits[outer.E] && Object.keys(r.deposits).length >= QR_DEPOSITS_MOST) return 'capped';
        var d = r.deposits[outer.E] = r.deposits[outer.E] || { E: outer.E, s: s, Kp: keys.Kp, unit: note.unit, L: note.L, R: note.R, quote: note.quote || '', pieces: [], seenAt: Date.now() };
        if (d.L !== note.L || d.R !== note.R || d.unit !== note.unit) return false;
        pieces.forEach(function (p) { if (!d.pieces.some(function (x) { return x.Y === p.Y; })) d.pieces.push(p); });
        if (note.quote && r.quotes[note.quote]) r.quotes[note.quote].covered = true;
        return true;
      });
      return ok === 'capped' ? 'capped' : ok ? 'filed' : 'junk';
    });
  }

  /* A deposit filed before its pieces kept their keyset's fee (`ppk`, M4), in a keyset this phone does not know now (a retired one, after a
   * relaunch): the keyset asked of the mint by its id with the look's other ids (`qrKeysFetch`), and the fee kept on the pieces. Nothing is
   * asked where every piece has its fee, or its keyset is known here: the usual case. */
  function qrDepositFees(key, mint, budget) {
    var fill = function () {
      var want = false;
      qrEdit(key, function (r) {
        Object.keys(r.deposits).forEach(function (E) {
          var d = r.deposits[E];
          (d.pieces || []).forEach(function (p) {
            if (p.ppk !== undefined || p.state === 'SPENT') return;
            var f = qrPpkOf(p.id, mint);
            if (f !== null) { p.ppk = f; return; }
            // (named wanted for the mint, `qrKeyOf`, so the fetch asks for it)
            qrKeyOf(d.unit === 'usd' ? 'usd' : 'sat', mint)(p.id, p.a);
            want = true;
          });
        });
      });
      return want;
    };
    if (!mint || !fill()) return Promise.resolve(null);
    return qrKeysFetch(mint, budget).then(function () { fill(); return null; }, function () { return null; });
  }

  /* Each deposit asked of the mint on its own (NUT-07), on a circuit of its own, in random order, at random gaps of 2 to 20 s; then up to
   * 32 quotes, newest first, the same way. Never while a card is held. */
  function qrCheck(key) {
    var row = qrRow(key);
    var mint = String(row.mint || '');
    if (!mint) return Promise.resolve(null);
    var deps = qrShuffle(Object.keys(row.deposits).filter(function (E) {
      var d = row.deposits[E];
      return d.pieces.some(function (p) { return p.state !== 'SPENT'; });
    }));
    var quotes = Object.keys(row.quotes).filter(function (q) { var x = row.quotes[q]; return !x.covered && x.state !== 'ISSUED' && !x.junk; })
      // (newest first by this phone's own clock: never by the L a note names, which its sender writes, review M3)
      .sort(function (a, b) { return Number(row.quotes[b].seenAt || 0) - Number(row.quotes[a].seenAt || 0); }).slice(0, QR_QUOTES_LOOK);
    var n = 0;
    var gap = function () { return (n++ ? qrSleep(qrGapMs('check')) : Promise.resolve(null)); };
    var chain = deps.reduce(function (c, E) {
      return c.then(gap).then(function () {
        var d = qrRow(key).deposits[E];
        if (!d) return null;
        return qrAsk(mint + '/v1/checkstate', 'POST', { Ys: d.pieces.map(function (p) { return p.Y; }) }).then(function (j) {
          var by = {};
          ((j && j.states) || []).forEach(function (x) { if (x && x.Y) by[String(x.Y).toLowerCase()] = String(x.state || '').toUpperCase(); });
          qrEdit(key, function (r) {
            var dd = r.deposits[E];
            if (!dd) return;
            dd.pieces.forEach(function (p) { if (by[p.Y]) p.state = by[p.Y]; });
            dd.checkedAt = Date.now();
          });
        }, function () { return null; });
      });
    }, Promise.resolve(null));
    // (and L notes opened: their pieces asked of the mint and filed for "Tap to load", `qrLoadsFile`)
    chain = chain.then(function () { return Object.keys(qrRow(key).loads).length ? qrLoadsFile(key) : null; });
    return quotes.reduce(function (c, id) {
      return c.then(gap).then(function () {
        return qrAsk(mint + '/v1/mint/quote/bolt11/' + encodeURIComponent(id), 'GET', null).then(function (j) {
          qrEdit(key, function (r) {
            var x = r.quotes[id];
            if (!x || !j) return;
            x.state = String(j.state || '').toUpperCase();
            if (Number.isInteger(j.amount)) x.amount = j.amount;
            x.pubkey = String(j.pubkey || '').toLowerCase();
            x.at = Date.now();
            /* (issued or expired: nothing more to come of it, let go and remembered as its hash so its note is not filed again, H2; kept
             * while a convert this phone signed for it has not minted, whose pieces it still names) */
            if ((x.state === 'ISSUED' || x.state === 'EXPIRED') && !r.converts.some(function (cv) { return cv.quote === id && cv.state === 'signed'; })) {
              delete r.quotes[id];
              r.junk = r.junk.concat([qrSeenHash(id)]);
            }
          });
        }, function (e) {
          // (a quote the mint says it does not know: junk after that one clear answer, remembered as its hash, asked no more)
          var unknown = !!e && (e.code === 20007 || e.status === 404 || /not found|unknown quote/i.test(String(e.message || '')));
          if (unknown) qrEdit(key, function (r) { delete r.quotes[id]; r.junk = r.junk.concat([qrSeenHash(id)]); });
          return null;
        });
      });
    }, chain);
  }
  // one request to the mint, on a circuit of its own, once no card is held
  function qrAsk(url, method, body, ms) {
    return cardWhenFree(function () {
      return withTimeout(FoxyWallet.nativeRequest(Object.assign({ endpoint: url, method: method, foxyCircuit: newCircuitLabel() },
        body ? { headers: { 'Content-Type': 'application/json' }, requestBody: body } : {})), ms || 30000, 'a printed-code request');
    });
  }

  /* ---- what waits (6.3) ----------------------------------------------------------------------------------------------------------- */

  /* For the screens: { verified: { usd, sat }, pending, late (each by unit, never added), may (a quote PAID and not issued, or a day that
   * may hide a delivery), hidden, units (every unit that waits), any }. */
  function qrWaiting(key) {
    var row = qrRow(key);
    var now = qrNowS();
    var out = { verified: { usd: 0, sat: 0 }, pending: { usd: 0, sat: 0 }, late: { usd: 0, sat: 0 }, may: false, hidden: false, units: /** @type {Array<string>} */ ([]), any: false, notes: 0,
                owed: { usd: 0, sat: 0 } };
    var held = qrHeldYs(row);
    Object.keys(row.deposits).forEach(function (E) {
      var d = row.deposits[E];
      var cls = qrClassOf(d.L, now);
      if (cls === 'window') return;
      var sum = 0;
      d.pieces.forEach(function (p) { if (p.state === 'UNSPENT' && !held[p.Y]) sum += p.a; });
      if (!sum) return;
      out[cls][d.unit] += sum;
      if (out.units.indexOf(d.unit) < 0) out.units.push(d.unit);
    });
    Object.keys(row.quotes).forEach(function (id) {
      var x = row.quotes[id];
      if (!x.covered && !x.junk && x.state === 'PAID' && qrClassOf(x.L, now) !== 'window') out.may = true;
    });
    // (pieces a till left for the card, opened from the mailbox and not filed yet: the card's already, its proofs checked)
    Object.keys(row.loads).forEach(function (E) {
      var d = row.loads[E];
      // (counted only once every piece is held to the card's keys for its date, review 2 H1; one not held yet is a note that may wait)
      if (d.filed) return;
      if (!d.ok) { if ((d.pieces || []).length) out.may = true; return; }
      var n = d.pieces.reduce(function (a, p) { return a + p.a; }, 0);
      if (!n) return;
      out.verified[d.unit] += n;
      if (out.units.indexOf(d.unit) < 0) out.units.push(d.unit);
    });
    /* (outside review of Build 31, H11: pieces from the card's mailbox already filed here as owed rows, checked unspent at the mint and held
     * to the card's keys: verified money, so MONEY FOUND shows on the card's own phone too, and `owed` says what of it "Tap to load" with
     * the PIN puts on with no claim) */
    var mbE = {};
    cardStore(CARD_OWED).forEach(function (r) {
      if (!r || r.card !== key || !r.fromMailbox || r.stuck || r.mb) return;
      var u = cardRowUnit(r) === 'usd' ? 'usd' : 'sat', n = cardRowAmt(r);
      if (!(n > 0)) return;
      out.verified[u] += n; out.owed[u] += n;
      if (out.units.indexOf(u) < 0) out.units.push(u);
      mbE['m:' + String(r.qr || r.id)] = true;
    });
    Object.keys(row.days).forEach(function (d) { if (row.days[d] && row.days[d].hidden) out.hidden = true; });
    if (out.hidden) out.may = true;
    // (a till's queue not opened yet: notes seen, nothing known of them)
    if (row.queue.some(function (q) { return !q.filed && !q.junk; })) out.may = true;
    /* (how many payments may wait, for "Tap to search"'s screen, which says no amount: a till's notes seen and not opened, one an E;
     * deposits with a piece not spent and not taken; quotes paid and not issued) */
    var Es = {};
    row.queue.forEach(function (q) { if (!q.filed && !q.junk) Es[q.E] = true; });
    Object.keys(row.deposits).forEach(function (E) {
      var d = row.deposits[E];
      if (qrClassOf(d.L, now) !== 'window' && d.pieces.some(function (p) { return p.state !== 'SPENT' && !held[p.Y]; })) Es[E] = true;
    });
    Object.keys(row.quotes).forEach(function (id) { var x = row.quotes[id]; if (!x.covered && !x.junk && x.state === 'PAID' && qrClassOf(x.L, now) !== 'window') Es['q:' + id] = true; });
    Object.keys(row.loads).forEach(function (E) { if (!row.loads[E].filed && row.loads[E].pieces.length) Es['l:' + E] = true; });
    Object.keys(mbE).forEach(function (k) { Es[k] = true; });
    out.notes = Object.keys(Es).length;
    // (a day of the window a look could not read to its end: a relay cut, or the work budget: a later look reads it, and meanwhile it
    // may hide a deposit, review H2)
    var from = qrToday() - QR_FIRST_DAYS;
    if (Object.keys(row.days).some(function (d) { return Number(d) >= from && row.days[d] && row.days[d].done === false && row.days[d].at; })) out.may = true;
    out.any = out.may || ['verified', 'pending', 'late'].some(function (c) { return out[c].usd > 0 || out[c].sat > 0; });
    return out;
  }
  // the Ys of pieces a claim of this phone's has taken and that are not settled yet: not offered again
  function qrHeldYs(row) {
    var out = {};
    row.claims.forEach(function (c) { if (c.state !== 'done' && c.state !== 'forgotten') (c.inputs || []).forEach(function (p) { out[p.Y] = true; }); });
    return out;
  }
  /* Before a give-away (6.6): whether a deposit may still be on its way to this card (a note seen and not claimable yet, a quote PAID
   * and not issued, a day that may hide one, a look that could not reach every relay, or a claim not settled). */
  function qrOnWay(key) {
    var row = qrRow(key);
    if (!row.V) return false;
    var w = qrWaiting(key);
    if (w.any) return true;
    if (row.claims.some(function (c) { return c.state !== 'done' && c.state !== 'forgotten'; })) return true;
    return Object.keys(row.days).some(function (d) { var x = row.days[d]; return x && !x.done; });
  }

  /* ---- planning a claim (6.4) ----------------------------------------------------------------------------------------------------- */

  // the most inputs a claim tap takes on this phone: 16; 14 for a dated claim where the phone is measured as slow as a 14 Pro
  function qrInputsMost(dated) {
    var slow = false;
    try { slow = Number(cardProvedMs()) >= 120; } catch (e) { slow = false; }
    return dated && slow ? QR_INPUTS_SLOW : QR_INPUTS_MOST;
  }
  /* Whether the till's share of a mixed claim (D271) would pass what is left of the card's day as the card said it in this tap, counted as the
   * card counts it (D270, D272): in the card's unit at the larger of its two readings, as the card's unit and as the other unit turned at
   * the rate, rounded up; on a card with a limit and no rate, a share in the other unit is over (the card answers 6A99). */
  function qrTillOverLimit(card, plan) {
    var day = cardDayOf(card.info || {});
    var sum = (plan.tillOutputs || []).reduce(function (a, b) { return a + b; }, 0);
    if (!sum || !day.limited || day.left === null) return false;
    return qrTillLarger(card, plan.unit, sum) > day.left;
  }
  function qrTillLarger(card, unit, sum) {
    var cu = (card.record && card.record.unit) === 'usd' ? 'usd' : 'sat';
    var rate = Number(card.info && card.info.rate) || 0;
    if (!rate) return unit === cu ? sum : Infinity;
    var turned = cu === 'usd' ? Math.ceil(sum * 100 / rate) : Math.ceil(sum * rate / 100);
    return Math.max(sum, turned);
  }
  // whether this tap's claim is mixed with the till's outputs (D271): "Tap to sign" (PICKUP MONEY) with the PIN on a card 3.3
  function qrTillOuts(card, opts) { return !!(opts && opts.add && opts.pin && cardFast33(card) && card.pinGiven); }
  /* The next claim for a card as read: { E, deposit, inputs, outputs (amounts, largest first), unit, keyset (the mint's active one of
   * that unit, full id), fee } or null. Verified, pending and late deposits only (never the payer's window), the earliest L first;
   * pieces UNSPENT and not taken by a claim of this phone's. Every output at most the day's limit (in the deposit's unit, at the card's
   * rate), as many outputs as the free places less 8 for change and the loads left today allow, and at most 8. */
  function qrPlan(card, row, opts) {
    var o = opts || {};
    var now = qrNowS();
    var held = qrHeldYs(row);
    var info = card.info || {};
    var freeRoom = Math.max(0, (Number(info.empty) || 0) - QR_CHANGE_FREE);
    var loadsLeft = Number(info.loadsLeft) > 0 ? Number(info.loadsLeft) : 300;
    var nMost = Math.min(QR_OUTPUTS_MOST, freeRoom, loadsLeft);
    // (the till's small change of a mixed claim: as many as the room and the day's loads leave past the card's outputs, at most 45)
    var allMost = Math.min(QR_OUTPUTS_MOST + QR_TILL_OUTS_MOST, freeRoom, loadsLeft);
    if (nMost < 1) return null;
    // (a piece the mint said is unspent; in "Tap to add" also one checked offline and not asked of the mint yet, never one said spent)
    var usable = function (p) { return p.state === 'UNSPENT' || (!!o.offline && p.state === ''); };
    var list = Object.keys(row.deposits).map(function (E) { return row.deposits[E]; }).filter(function (d) {
      return qrClassOf(d.L, now) !== 'window' && d.pieces.some(function (p) { return usable(p) && !held[p.Y]; });
    }).sort(function (a, b) { return a.L - b.L; });
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      if (o.unit && d.unit !== o.unit) continue;
      var ks = qrOutputKeyset(d.unit, row.mint);
      if (!ks) continue;
      var cap = qrOutputCap(card, d.unit);
      var dated = !!(card.record && /^0[23]/.test(String(card.record.refundKey || '')));
      var most = qrInputsMost(dated);
      var avail = d.pieces.filter(function (p) { return usable(p) && !held[p.Y]; }).sort(function (a, b) { return b.a - a.a; });
      // a piece above 8 times the day's limit cannot be claimed on this card (it returns to its payer, or waits as late money)
      avail = avail.filter(function (p) { return p.a <= 8 * cap; });
      var take = avail.slice(0, most);
      while (take.length) {
        var sum = take.reduce(function (s, p) { return s + p.a; }, 0);
        var fee = qrFeeOf(take, row.mint);
        // (shaped as small change where its pieces go on by the fast load under the PIN, "Tap to sign" then "Tap to load"; elsewhere as
        // few as the amount needs, each a slower load with no PIN, six a tap)
        /* (PICKUP MONEY with the PIN, D271: a mixed claim, the card's few big outputs and the till's small change, at most a tenth of the
         * value, within the card's day; where no share fits, the card's outputs alone. Never the till's alone, D272) */
        if (o.till && sum > fee) {
          var mix = qrMixShape(sum - fee, cap, card, Math.min(QR_OUTPUTS_MOST, nMost), allMost, d.unit);
          if (mix) return { E: d.E, deposit: d, inputs: take, outputs: mix.card, tillOutputs: mix.till, unit: d.unit, keyset: ks.id, fee: fee, cls: qrClassOf(d.L, now), till: mix.till.length > 0 };
        }
        /* (`few`: the card's own outputs after the till's share was refused, as few as the amount needs, not shaped as small change: a
         * claim of 16 card-built outputs is about 8 s of the card's time, review 3 M2) */
        var outs = o.offline && !o.few ? qrShapeOuts(sum - fee, cap, nMost, card) : qrSplit(sum - fee, cap);
        if (sum > fee && outs.length <= nMost) return { E: d.E, deposit: d, inputs: take, outputs: outs, tillOutputs: [], unit: d.unit, keyset: ks.id, fee: fee, cls: qrClassOf(d.L, now), till: false };
        take = take.slice(0, take.length - 1);
      }
    }
    return null;
  }
  /* A claim's outputs (the keeper, 2026-12-03: up to 16, shaped for exact payments): the change pool's small tiers the card is short of,
   * smallest first (05-paying-this-mint.js `shortOf`, as `shapeOutputs` shapes a swap's), each at most the day's limit, then the rest as
   * powers of two at most the limit (`qrSplit`); as many shaped as leave the whole at `most` or fewer, none where even one is too many.
   * What the card holds is counted where this phone read it (its pieces' amounts); otherwise the card is taken as holding none. */
  function qrShapeOuts(amount, cap, most, card) {
    var a = Math.max(0, Math.floor(Number(amount) || 0));
    if (a <= 0) return [];
    var have = [];
    try { have = ((card && (card.slots || card.pieces)) || []).filter(function (x) { return x && satsOf(x.amount) > 0; }).map(function (x) { return { amount: satsOf(x.amount) }; }); } catch (e) { have = []; }
    var tiers = [];
    try { tiers = shortOf(have, true).slice().sort(function (x, y) { return x - y; }); } catch (e2) { tiers = []; }
    var best = qrSplit(a, cap);
    for (var m = Math.max(0, most - 1); m >= 1; m--) {
      var left = a, shape = [];
      for (var i = 0; i < tiers.length && shape.length < m; i++) if (tiers[i] <= left && tiers[i] <= cap) { shape.push(tiers[i]); left -= tiers[i]; }
      var outs = shape.concat(qrSplit(left, cap)).sort(function (x, y) { return y - x; });
      if (outs.length <= most) return outs;
    }
    return best;
  }
  /* A mixed claim's outputs (D271, the keeper 2026-12-03): the till's small change, the drawer's tiers the card is short of (`shortOf`),
   * smallest first, each at most the day's limit, their sum at most a tenth of the value (nine times it no more than the card's share) and,
   * counted as the card counts it (`qrTillLarger`), within what the card's day has left and its limit on one payment; then the card's share
   * as few powers of two as it takes (`qrSplit`), at most `cardMost`. { card, till } (amounts, largest first), the till's possibly none;
   * null where the card's share needs more outputs than it may build. */
  function qrMixShape(value, cap, card, cardMost, allMost, unit) {
    var v = Math.max(0, Math.floor(Number(value) || 0));
    if (v <= 0) return null;
    var room = Math.floor(v / 10);
    var day = cardDayOf((card && card.info) || {});
    // (the limit on one payment as the card said it in this tap, `card.info`; unknown on an owned card, whose PIN is not told it: review 3 M2)
    var tapMost = Number(card && card.info && card.info.tapLimit) || 0;
    var have = [];
    try { have = ((card && (card.slots || card.pieces)) || []).filter(function (x) { return x && satsOf(x.amount) > 0; }).map(function (x) { return { amount: satsOf(x.amount) }; }); } catch (e) { have = []; }
    var tiers = [];
    try { tiers = shortOf(have, true).slice().sort(function (x, y) { return x - y; }); } catch (e2) { tiers = []; }
    var till = [], tsum = 0;
    for (var i = 0; i < tiers.length && till.length < QR_TILL_OUTS_MOST; i++) {
      var a = tiers[i];
      if (!(a > 0) || a > cap || tsum + a > room) continue;
      var larger = qrTillLarger(card, unit, tsum + a);
      if (day.limited && day.left !== null && larger > day.left) continue;
      if (tapMost && larger > tapMost) continue;
      till.push(a); tsum += a;
    }
    var cardOuts = qrSplit(v - tsum, cap);
    // (the room: the card's share first, then as much of the till's as the free places and the day's loads leave)
    while (till.length && cardOuts.length + till.length > allMost) { tsum -= till.pop(); cardOuts = qrSplit(v - tsum, cap); }
    if (!cardOuts.length || cardOuts.length > cardMost) return null;
    if (9 * tsum > v - tsum) return null;
    return { card: cardOuts.sort(function (x, y) { return y - x; }), till: till.sort(function (x, y) { return y - x; }) };
  }
  // the swap's input fee by the inputs' own keysets (NUT-02: ceil(sum of each input's ppk / 1000)), review LOW
  /* (outside review of Build 32, M4: a deposit's piece keeps its keyset's fee from when it was filed, `ppk`: a retired keyset's fee is known
   * only from the mint's list, kept in memory (`qrKeysExtra`), and a swap planned after a relaunch with fee 0 is refused every time) */
  function qrFeeOf(inputs, mint) {
    var w0 = qrWalletOf(mint);
    var ppk = inputs.reduce(function (n, p) {
      var f = qrPpkOf(p.id, mint, w0);
      if (f === null) f = Number(p.ppk) >= 0 ? Number(p.ppk) : 0;
      return n + f;
    }, 0);
    return Math.ceil(ppk / 1000);
  }
  // a keyset's input fee per thousand as this phone knows it now (the card's mint's wallet, or the mint's list by id), null where it cannot say
  function qrPpkOf(id, mint, w) {
    var hook = QR_TESTS && FoxyWallet._qrMintKeys;
    var lid = String(id).toLowerCase();
    if (hook) return hook[lid] ? Number(hook[lid].ppk) || 0 : 0;
    var w0 = w === undefined ? qrWalletOf(mint) : w;
    if (!w0) return null;
    try {
      var k = keysetFor(w0, lid);
      if (k) { var meta = typeof k.toMintKeys === 'function' ? k.toMintKeys() : null; return Number((meta && meta.input_fee_ppk) || k.fee || 0) || 0; }
    } catch (e) {}
    var x = (qrKeysExtra[qrMintOfWallet(w0, mint)] || {})[lid];
    return x && typeof x === 'object' ? Number(x.ppk) || 0 : null;
  }
  // the card's day's limit in `unit`, rounded down to a power of two; the unit's piece cap where the card names none
  function qrOutputCap(card, unit) {
    var rec = card.record || {}, info = card.info || {};
    var limit = Number(rec.limit) || Number(info.limit) || 0;
    if (!limit) return QR_PIECE_CAP[unit] || 1024;
    var cardUnit = rec.unit === 'usd' ? 'usd' : 'sat';
    var inUnit = limit;
    if (cardUnit !== unit) {
      var rate = Number(info.rate) || 0;
      if (!rate) return QR_PIECE_CAP[unit] || 1024;
      inUnit = cardUnit === 'usd' ? Math.floor(limit * rate / 100) : Math.floor(limit * 100 / rate);
    }
    return qrFloor2(Math.max(1, inUnit));
  }
  // the card's mint's active keyset of `unit` this phone has keys for: { id (full), short, ppk, keys } or null (`_qrMintKeys` in tests)
  function qrOutputKeyset(unit, mint) {
    var hook = QR_TESTS && FoxyWallet._qrMintKeys;
    var w = qrWalletOf(mint);
    if (hook) {
      var id0 = Object.keys(hook).filter(function (k) { return hook[k].unit === unit && hook[k].active !== false; })[0];
      return id0 ? { id: id0, short: cardShortId(id0), ppk: Number(hook[id0].ppk) || 0, keys: hook[id0].keys } : null;
    }
    if (!w) return null;
    try {
      var ids = keysetIdsFor(w).filter(function (id) {
        var ks = keysetFor(w, id);
        return !!ks && ks.isActive !== false && String(ks.unit || 'sat').toLowerCase() === unit;
      });
      if (!ids.length) return null;
      var ks = keysetFor(w, ids[0]);
      var meta = (typeof ks.toMintKeys === 'function' ? ks.toMintKeys() : null) || {};
      return { id: String(ids[0]).toLowerCase(), short: cardShortId(ids[0]), ppk: satsOf(meta.input_fee_ppk || ks.fee || 0), keys: ks.keys };
    } catch (e) { return null; }
  }

  /* ---- the PIN tap (6.5) ---------------------------------------------------------------------------------------------------------- */

  /* One tap with the card's PIN that does, in order, what is due for its printed code: v to the card's own phone (once); a till's notes
   * opened (up to 8 E's, QR_KEYS P1 = 2); a claim owed handed to restore, or dropped where the mint signed none of it, and a dropped
   * claim forgotten after its 10-minute check (or reopened where it was signed); then one claim (`qrPlan`), and up to 2 converts of
   * quotes PAID and not issued. `o.only`: the card the PIN was typed for. `o.unitOk`: the holder said yes to a currency the card has
   * never held (asked first: `qr-unit` where it is needed and not given). `o.till`: the swap goes at once. Resolves what was done:
   * { opened, claimed: { amount, unit } | null, converted, dropped, forgotten, reopened, viewer, owed }. */
  function qrTap(self, link, o) {
    var opts = o || {};
    var t = cardTalk(link);
    var out = /** @type {any} */ ({ opened: 0, claimed: null, converted: 0, dropped: 0, forgotten: 0, reopened: 0, viewer: false, owed: false, loaded: 0 });
    var card = /** @type {any} */ (null), row = /** @type {any} */ (null), info5 = /** @type {any} */ (null);
    var pinHex = opts.pin ? cardPinHex(opts.pin) : '';
    var ka = 0;
    // (card 3.3: its places are its holder's, so the PIN is given to read before they are read, `cardLook`'s `pinFirst`)
    return cardLook(link, { pinFirst: pinHex, only: opts.only || '' }).then(function (c) {
      card = c;
      if (opts.only && card.key !== opts.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was done to it.');
      if (!qrCardHas(card.info) && !opts.search) throw cardError('qr-none', 'That money can’t go on this card. Nothing was put on it.');
      /* (the till's outputs of an earlier claim whose proofs did not hold: asked of the mint again once this tap has let the card go, however
       * the tap ends, review 3 LOW 2) */
      if (qrRow(card.key).claims.some(function (x) { return x.tillOuts && !x.filed && qrTillAsks(x) > 0; })) {
        var kT = card.key;
        qrWork(cardWhenFree(function () { return qrTillRetry(kT); }).then(null, function () { return 0; }));
      }
      // (the PIN first: the card gives its printed code's keys and its pickup's counts to the PIN given in this tap alone)
      return cardVerify(t, card, pinHex);
    }).then(function () {
      card.pinGiven = !!pinHex;
      /* ("Tap to search", card 3.3: change the card is owed, from an earlier payment, put on first by the fast load under this PIN, the
       * keeper 2026-12-03: no tap with no PIN puts it on; then the printed code's keys, on a card that has one) */
      if (!opts.search) return null;
      /* (card 3.3 candidate 4: the openings are read here, under the PIN, and noted for the mint, asked once the card is let go,
       * `cardPickupSoon`; what the mint signs goes on at "Tap to load". What it signed already goes on now.) */
      return cardPickupTap(t, card).then(function (got) {
        if (got && got.amount > 0) out.change = cardGot(got.unit || 'sat', got.amount);
        out.changeNoted = Math.max(0, Number(card.openingsN) || 0);
        if (out.changeNoted > 0) qrWork(cardWhenFree(function () { cardPickupSoon(); return null; }).then(null, function () { return null; }));
      });
    }).then(function () {
      if (opts.search && !qrCardHas(card.info)) { out.search = true; out.noCode = true; throw { qrSearchDone: true }; }
      return qrReadKeys(t, card);
    }).then(function () {
      if (!card.qrKeys) throw cardError('qr-none', 'That money can’t go on this card. Nothing was put on it.');
      qrKeysNote(card.key, card.qrKeys, undefined, card.info && card.info.format);
      qrEdit(card.key, function (r) { r.mint = (card.record && card.record.mint) || r.mint || ''; });
      return qrInfo5(t);
    }).then(function (i5) {
      info5 = i5;
      ka = Math.min(QR_KA_TAP, i5.kaLeft);
      /* ("Tap to search", the keeper 2026-12-03: the printed code's keys and the pickup's counts under the PIN, and the card goes; the
       * relays are asked once it has, with no card held) */
      if (opts.search) { out.search = true; out.owed = info5.owed > 0; out.droppedOnCard = info5.dropped; throw { qrSearchDone: true }; }
      row = qrRow(card.key);
      // 1. v, once, on the card's own phone
      if (row.viewer) return qrV(card.key).then(function (v) { return v ? true : qrTakeV(t, card); });
      return qrTakeV(t, card);
    }).then(function (viewer) {
      out.viewer = !!viewer;
      // (notes queued before v came: filed with it once the card is let go, never in the tap)
      if (viewer) out.filed = Object.keys(qrOuterMem[card.key] || {}).length;
      // 2. a claim owed: this phone's, or another reader's (restore only)
      if (info5.owed > 0) return qrOwedTap(t, card, out);
      return null;
    }).then(function () {
      // 3. dropped entries: forgotten after the check, or reopened where signed
      return qrDroppedTap(t, card, info5, out);
    }).then(function () {
      // 4. a till's notes, opened under the PIN (one key agreement for each distinct E)
      if (out.viewer || out.owed) return null;
      return qrOpenTap(t, card, Math.max(0, ka - 2 - 4), out).then(function (n) { ka -= n; });
    }).then(function () {
      /* ("Tap to add", the keeper 2026-12-03: what was opened is filed in this tap and checked offline only, each piece's DLEQ under its
       * keyset's key, its amount and keyset, the note's work; nothing is asked of the mint before the card signs: the swap itself refuses
       * a piece already spent, and a refused swap is dropped and forgotten by the rules every claim keeps) */
      if (!opts.add || out.owed) return null;
      var k1 = card.key;
      return (out.viewer ? qrV(k1).then(function (v) { return qrFileQueued(k1, v); }) : qrFileOpened(k1)).then(function () { out.filedHere = true; });
    }).then(function () {
      // (L notes' pieces held to the card's own keys for their dates, asked of it under this PIN where they are not known here, review 2 H1)
      return qrLeftKeysTap(t, card);
    }).then(function () {
      if (out.owed) return null;
      // 5. one claim
      row = qrRow(card.key);
      /* ("Tap to sign" at a till, with the PIN, on a card 3.3: a mixed claim, D271, the card's few big outputs and the till's small change
       * at most a tenth; the till's share counted against the card's day and its limit on one payment as the card counts it, D272. Where no
       * share fits, the card's outputs alone. The set-up + sign tap, `opts.tillOnly`, signs the same) */
      var plan = qrPlan(card, row, opts.add ? { offline: true, till: qrTillOuts(card, opts) } : undefined);
      if (plan && plan.till && qrTillOverLimit(card, plan)) plan = qrPlan(card, row, { offline: true, few: true });
      if (!plan || ka < 2) return null;
      ka -= 2;
      var tillPlan = !!plan.till;
      return qrClaimRun(t, card, plan, opts, out).then(null, function (e) {
        // (refused for the till's share, 6A8F, the claim given up by the card: the card's own outputs in this same tap)
        if (!(tillPlan && e && e.card === 'limit' && ka >= 2)) throw e;
        console.log('[foxy] card: the till\u2019s share is over the card\u2019s limit; claimed with the card\u2019s own outputs instead');
        var plan2 = qrPlan(card, qrRow(card.key), { offline: true, few: true });
        if (!plan2) return null;
        ka -= 2;
        return qrClaimRun(t, card, plan2, opts, out);
      });
    }).then(function () {
      // 6. converts, after any claim: at most 2 a tap, of 10 outputs or fewer in an ordinary tap (none in "Tap to add", kept short)
      if (opts.add) return null;
      return qrConvertTap(t, card, Math.min(2, Math.floor(ka / 2)), opts, out);
    }).then(function () {
      // (PICKUP MONEY in one tap, the keeper 2026-12-03: the swap in this hold on the warm circuit, and the load where it answers in time)
      if (!out.oneTapCid) return null;
      var cid1 = out.oneTapCid;
      out.oneTapCid = '';
      return qrOneTap(t, card, cid1, opts, out);
    }).then(function () {
      // (notes a till opened in this tap: asked of the mint once the card is let go, so the next tap can claim them)
      if ((out.opened > 0 || out.filed > 0) && !out.filedHere) {
        var k0 = card.key;
        var p = cardWhenFree(function () {
          return (out.viewer ? qrV(k0).then(function (v) { return qrFileQueued(k0, v); }) : qrFileOpened(k0)).then(function () { return qrCheck(k0); });
        }).then(function () { qrTell(k0, qrWaiting(k0)); }, function () { return null; });
        qrWork(p);
      } else if (opts.add && out.claimed) {
        var k2 = card.key;
        qrWork(cardWhenFree(function () { qrTell(k2, qrWaiting(k2)); return null; }).then(null, function () { return null; }));
      }
      /* (pieces a till left for the card, opened in this tap from L notes: the mint asked once the card is let go, then on at "Tap to
       * load" with no claim and no swap; `loadsFound` what they hold, by unit) */
      var lr = qrRow(card.key).loads;
      var lE = Object.keys(lr).filter(function (E) { return !lr[E].filed && lr[E].ok && lr[E].pieces.length; });
      if (lE.length) {
        var lf = { sat: 0, usd: 0 };
        lE.forEach(function (E) { lf[lr[E].unit === 'usd' ? 'usd' : 'sat'] += lr[E].pieces.reduce(function (a, p) { return a + p.a; }, 0); });
        out.loadsFound = lf.usd > 0 && !lf.sat ? { amount: lf.usd, unit: 'usd' } : { amount: lf.sat, unit: 'sat', also: lf.usd };
        if (opts.add) {
          var k3 = card.key;
          qrWork(cardWhenFree(function () { return qrLoadsFile(k3); }).then(null, function () { return null; }));
        }
      }
      return out;
    }).then(null, function (e) {
      // (a claim signed for one tap whose tap ended before its swap went: the swap as ever, once the card is let go)
      if (out.oneTapCid && card) { qrSwapSoon(card.key, out.oneTapCid); out.oneTapCid = ''; }
      if (e && e.qrSearchDone) return out;
      throw e;
    });
  }

  /* PICKUP MONEY in one tap (the keeper, 2026-12-03): a claim just signed over the till's outputs is swapped in the same hold, on the circuit
   * kept warm since the search found money. Where the mint answers within QR_ONE_TAP_MS, the pieces are filed and put on by the fast PIN
   * load in this same tap, as many loads as fit what is left of the most a card is held (CARD_HOLD_MOST_MS at CARD_FAST_PIECE_MS a piece);
   * the rest, if any, at "Tap to load". Past the budget the card is let go and nothing more is done in this tap: the swap goes on by itself
   * and its pieces wait for "Tap to load" (an answer just after the budget is never loaded here, so nothing goes on twice). Sets on `out`:
   * `oneTap` ('loaded', 'late' or 'full'), `loadedNow` { amount, unit } and `left` (still owed by this till). */
  var QR_ONE_TAP_MS = 2000;
  function qrOneTapMs() { return (QR_TESTS && Number(FoxyWallet._qrOneTapMs) > 0) ? Number(FoxyWallet._qrOneTapMs) : QR_ONE_TAP_MS; }
  function qrOneTap(t, card, cid, opts, out) {
    var key = card.key;
    var swap = qrSwap(key, cid).then(null, function () { return qrRestore(key, cid); });
    qrWork(swap);
    var late = false, timer = null;
    var budget = new Promise(function (go) { timer = setTimeout(function () { late = true; go('late'); }, qrOneTapMs()); });
    // (what this till still owes, in each unit, `leftBy`; `left` the two added, for whether anything is)
    var owedNow = function () { var c0 = qrClaimOf(key, cid); out.leftBy = qrOwedBy(key, c0 && c0.state === 'swapped' ? [c0] : []); return out.leftBy.sat + out.leftBy.usd; };
    return Promise.race([swap, budget]).then(function (r) {
      clearTimeout(timer);
      if (late || r !== 'swapped') { out.oneTap = 'late'; out.left = owedNow(); return null; }
      var fit = Math.floor((CARD_HOLD_MOST_MS - (Date.now() - (Number(opts.t0) || Date.now()))) / CARD_FAST_PIECE_MS);
      var got = { sat: 0, usd: 0 };
      var c = qrClaimOf(key, cid);
      // (the card's rows first, D271: by the fast form with the tag under this PIN, `qrFastLoad`; then the till's pieces by LOAD_PROOF)
      var nCard = c ? c.outs.filter(function (x) { return !x.till && !x.loaded; }).length : 0;
      var first = (c && nCard > 0 && nCard <= fit) ? (function () {
        var before = qrCardLoaded(c);
        return qrFastLoad(t, card, c, out).then(function () {
          var y = qrClaimOf(key, cid);
          if (y) got[y.unit === 'usd' ? 'usd' : 'sat'] += qrCardLoaded(y) - before;
          fit -= nCard;
        });
      }()) : Promise.resolve(null);
      return first.then(function () {
        var rows = qrTillRows(key).filter(function (x) { return x.qr === cid; });
        var ids = [], n = 0;
        rows.forEach(function (x, i) {
          var k = 0;
          try { k = ((FoxyWallet.tokenInfo(x.token) || {}).proofs || []).length; } catch (e) { k = 1; }
          if (ids.length === i && n + k <= fit) { ids.push(x.id); n += k; }
        });
        if (!ids.length) return null;
        card.fastPlain = true;
        return cardWriteOwed(t, card, opts.progress, ids).then(function (w) {
          qrWriteLeft(card, ids, w);
          [{ unit: w.unit, amount: w.amount }].concat(w.also || []).forEach(function (x) { if (x && x.amount > 0) got[x.unit === 'usd' ? 'usd' : 'sat'] += x.amount; });
          out.loaded += Number(w.written) || 0;
        });
      }).then(function () {
        out.left = owedNow();
        if (!got.sat && !got.usd) { out.oneTap = 'full'; return; }
        out.oneTap = 'loaded';
        out.loadedNow = got.usd > 0 && !got.sat ? { amount: got.usd, unit: 'usd' } : { amount: got.sat, unit: 'sat' };
      });
    });
  }
  // what of a claim's own (card-built) outputs is on the card
  function qrCardLoaded(c) { return c.outs.filter(function (y) { return !y.till && y.loaded; }).reduce(function (a, y) { return a + y.amount; }, 0); }
  // what a claim still owes the card of its own outputs (the till's are owed as rows, `qrTillRows`)
  /* What is owed to the card here, in each unit: the swapped claims' own outputs (`only`: the claims counted, all swapped ones where not
   * given) and the till's rows. Cents and sats were added into one figure and shown as sats (outside review of Build 32, M5). */
  function qrOwedBy(key, only) {
    var o = { sat: 0, usd: 0 };
    (only || qrRow(key).claims.filter(function (c) { return c.state === 'swapped'; })).forEach(function (c) { o[c.unit === 'usd' ? 'usd' : 'sat'] += qrCardOwedOf(c); });
    qrTillRows(key).forEach(function (r) { o[cardRowUnit(r) === 'usd' ? 'usd' : 'sat'] += cardRowAmt(r); });
    return o;
  }
  function qrCardOwedOf(c) { return c.outs.filter(function (y) { return !y.till && !y.loaded; }).reduce(function (a, y) { return a + y.amount; }, 0); }
  // whether every output of the card's own is on it (a mixed claim's till outputs are filed as rows, D271)
  function qrCardDone(c) { return c.outs.every(function (z) { return z.till || z.loaded; }); }
  /* A claim is done once the card's own outputs are on it and the till's are filed, or asked of the mint QR_TILL_TRIES times (outside
   * review of Build 32, M6): it was done with a till output still unproved, and a done claim is pruned (the newest 32 kept) or let go at
   * a give-away, its secret and r with it. One that still holds them is never let go (`qrClaimHolds`). */
  function qrClaimSettle(c) {
    // (a till claim of an older build, all its outputs the till's and none marked so, is the card's already: review of b32/ext2-qrpay R7)
    if (c.state === 'forgotten' || !((c.tillOuts && !c.mixed) || qrCardDone(c))) return;
    if (c.tillOuts && qrTillLeft(c).length && !qrTillSpent(c)) return;
    c.state = 'done';
  }
  // a claim holding a till output's secret and r not yet filed, with value in it (M6)
  function qrClaimHolds(c) { return !!(c && c.tillOuts && qrTillLeft(c).some(function (x) { return satsOf(x.amount) > 0; })); }
  /* The settled claims still holding one, kept through every prune and give-away: the newest QR_HOLD_MOST of them, so a mint that never
   * proves cannot grow the store without end (review of b32/ext2-qrpay R6). Asked again once a day (`qrTillRetry`). */
  var QR_HOLD_MOST = 16;
  /* A claim let go past that limit while it still holds a till output's secret and r: never silent (re-review of b32/ext2-qrpay N2). The
   * amount goes to the log and into history as a written-off payment (no new wording: the write-off's own line, `qrHeldDropped` marks
   * it), once a claim. */
  function qrHeldDropped(r, gone) {
    (gone || []).forEach(function (c) {
      if (!qrClaimHolds(c)) return;
      var amt = qrTillLeft(c).reduce(function (a, x) { return a + satsOf(x.amount); }, 0);
      var unit = c.unit === 'usd' ? 'usd' : 'sat', hash = 'qr-held-' + String(c.cid || '').slice(0, 48);
      console.warn('[foxy] card: a pickup let go with ' + amt + ' ' + unit + ' of the till’s change the mint never proved (its secret and r gone)');
      if (!(amt > 0) || txSeen(hash)) return;
      try {
        logTx(unitRow(unit, { dir: 'in', sats: amt, feeSats: 0, settled: true, state: 'failed', failed: true, writtenOff: true, qrHeldDropped: true,
          memo: 'Written off', hash: hash, mint: String(r.mint || '') }));
      } catch (e) { console.error('[foxy] card: a let-go pickup could not go into history:', e && e.message); }
    });
  }
  function qrHeldKept(claims) { return claims.filter(function (c) { return (c.state === 'done' || c.state === 'forgotten') && qrClaimHolds(c); }).slice(-QR_HOLD_MOST); }
  /* Where the card's row `ri` is among a claim's outputs (and the mint's signatures, in the same order): the card numbers its rows by its
   * own outputs alone, 0 up (D271), and a mixed claim sends the till's first (review 3 M2). `row` on an output made since; before that the
   * card's came first (its place, or `i` on one read back from the card), so the place is the row. -1 where none is. */
  function qrRowNo(o, k) { return o.row !== undefined ? Number(o.row) : o.i !== undefined ? Number(o.i) : k; }
  function qrOutOfRow(c, ri) {
    for (var k = 0; k < c.outs.length; k++) { var o = c.outs[k]; if (o && !o.till && qrRowNo(o, k) === ri) return k; }
    return -1;
  }
  /* (card 3.3 candidate 6, D268) Which of a claim's outputs a card row holds: the card puts each row in the first row free when it is made,
   * so a row's number i is not its claim's output j (another claim owed, a reopen that skips loaded outputs, another reader's claim). The
   * row's B_ names it: the card made it from c, the claim's cid and j, and so did this phone. -1 where none of this claim's is. */
  function qrOutOfB(c, B) {
    var b = String(B || '').toLowerCase();
    for (var k = 0; k < c.outs.length; k++) { var o = c.outs[k]; if (o && !o.till && String(o.B_ || '').toLowerCase() === b) return k; }
    return -1;
  }
  /* A row's state byte (candidate 6): its status in the top two bits (40 drafted, 80 owed), its claim's record in bits 4 and 5, the
   * claim's output j in bits 0 to 3. */
  function qrRowState(st) { return { owed: (st & 0xc0) === 0x80, draft: (st & 0xc0) === 0x40, rec: (st >> 4) & 3, j: st & 0x0f }; }

  // the keyset in the card's table and taught, with the holder's say for a currency the card has never held (KEEPER-DECISIONS 3)
  function qrTeach(t, card, keysetId, unit, opts) {
    return t.want(cardCommand(CARD_INS.card, 2, '', 0), 'to give its table of keysets').then(function (d) {
      card.keysets = cardTableOf(d).list;
      var short = cardShortId(keysetId);
      var have = card.keysets.filter(function (e) { return e.keyset === short; })[0];
      if (have && have.keys) return true;
      var tw = qrWalletOf(qrRow(card.key).mint || (card.record && card.record.mint) || undefined);
      var set = /** @type {any} */ (QR_TESTS && FoxyWallet._qrMintKeys ? qrTestSet(keysetId) : (tw ? cardKeysetTeach(tw, short, unit) : null));
      if (!set) throw cardError('qr-keys', 'That money can’t go on this card. Nothing was put on it.');
      var holder = function () {
        if (!opts.unitOk) throw cardError('qr-unit', 'In a currency this card has never held.', { unit: unit });
        if (card.info && card.info.owner) return cardGrant(t, card.key).then(function (yes) { if (!yes) throw cardError('owner-unit', 'Only the card’s owner can add a new currency to it.'); });
        return cardHoldOn(t, cardCommand(CARD_INS.log, 0, '', 0), opts.onHold, 'its history').then(function () { return null; });
      };
      /* (a currency the card has never held, neither its record's nor in its table: the holder says yes first, in the app, whatever the
       * card's own rule (an owner's grant given in this tap for v would let the card take it with nobody asked: KEEPER-DECISIONS 3) */
      var cardUnit = (card.record && card.record.unit) === 'usd' ? 'usd' : 'sat';
      if (unit !== cardUnit && !card.keysets.some(function (e) { return e.unit === unit; }) && !opts.unitOk) {
        throw cardError('qr-unit', 'In a currency this card has never held.', { unit: unit });
      }
      // (the card's own rule decides a new currency, 6A9D: asked of it, and the holder's say given in this tap only where it is needed)
      return t.ask(cardCommand(CARD_INS.keysetKeys, 0, set.keyset + set.tail)).then(function (r) {
        return r.sw === '6a9d' ? holder() : null;
      }).then(function () { return cardTeachOne(t, set); }).then(function (good) {
        if (good) return true;
        throw cardError('qr-keys', 'That money can’t go on this card. Nothing was put on it.');
      });
    });
  }
  // (tests: a keyset of `_qrMintKeys` as the card is taught it)
  function qrTestSet(id) {
    var k = FoxyWallet._qrMintKeys[id];
    var keys = Object.keys(k.keys).map(function (a) { return { amount: String(a), K: String(k.keys[a]).toLowerCase() }; })
      .sort(function (a, b) { return satsOf(a.amount) - satsOf(b.amount); });
    var tail = String(id).slice(0, 2) === '01' ? '|unit:' + k.unit + (Number(k.ppk) ? '|input_fee_ppk:' + k.ppk : '') : '';
    var wire = keys.map(function (x) { return cardKeyAmountHex(x.amount) + x.K; });
    return { id: id, keyset: cardShortId(id), version: parseInt(String(id).slice(0, 2), 16), tail: qrHex(qrText(tail)), unit: k.unit, keys: keys, wire: wire,
             leaves: wire.map(function (x) { return sha256([0].concat(cardBytesOf(x))); }) };
  }

  /* The claim: BEGIN (x(K_p) held to the note's), every input, every output the card builds, SIGN; the signature checked under K_p;
   * the record read (cid) and the claim kept on file before anything else; the swap then goes after the tap (`qrSwapSoon`). */
  function qrClaimRun(t, card, plan, opts, out) {
    var d = plan.deposit;
    var D = 0;
    var R = String((card.record && card.record.refundKey) || '');
    if (/^0[23][0-9a-f]{64}$/.test(R)) D = cardDateFor(card);
    var ks = /** @type {any} */ (qrOutputKeyset(plan.unit, qrRow(card.key).mint));
    if (!ks) return Promise.reject(cardError('qr-keys', 'That money can’t go on this card. Nothing was put on it.'));
    var outs = [];
    var lock = /** @type {any} */ (null);
    return qrTeach(t, card, ks.id, plan.unit, opts).then(function () {
      // (the till's outputs: locked to the card's keys for the claim's date, given by the card under this PIN, as a load's are)
      return plan.till ? cardGroupKeys(t, card, D, true).then(function (k) { lock = k; }) : null;
    }).then(function () {
      var data = qrE65(d.E) + qrHex(qrU32(d.L)) + d.R + qrHex(qrU32(D));
      return t.want(cardCommand(QR_INS.begin, 1, data, 0x21), 'to begin a pickup');
    }).then(function (Kp) {
      if (String(Kp).toLowerCase() !== d.Kp) throw cardError('qr-not-this-card', 'That money can’t go on this card. Nothing was put on it.');
      return plan.inputs.reduce(function (c, p) {
        return c.then(function () { return t.want(cardCommand(QR_INS.input, 0, p.nonce + p.C), 'to take a piece'); });
      }, Promise.resolve(null));
    }).then(function () {
      /* (the till's outputs first, then the card's, D271: in any order under one SIG_ALL, APDU.md CLAIM_OUTPUT. A till's output is about
       * 2,500 bytecodes and a card's about 85,000, so a refusal of the till's share, 6A8F at the output whose sum passes the card's limit
       * on one payment or its day, comes before the card has built any of its own: review 3 M2. The card's rows are numbered by its own
       * outputs alone, 0 up: `row` on each, `qrOutOfRow`.) */
      var tillOuts = (plan.tillOutputs || []).reduce(function (c, a) {
        return c.then(function () {
          var K = String(ks.keys[String(a)] || '').toLowerCase();
          var o1 = qrTillOutput(card, lock, D, a);
          outs.push({ amount: a, id: ks.id, B_: o1.B_, K: K, secret: o1.secret, r: o1.r, till: true });
          return t.want(cardCommand(QR_INS.output, 1, qrHex(qrU32(a)) + o1.B_, undefined, plan.unit === 'usd' ? 1 : 0), 'to take a piece');
        });
      }, Promise.resolve(null));
      var row = 0;
      return plan.outputs.reduce(function (c, a) {
        return c.then(function () {
          var K = String(ks.keys[String(a)] || '').toLowerCase();
          return t.want(cardCommand(QR_INS.output, 0, qrHex(qrU32(a)) + K + ks.short, 0x21), 'to make a piece').then(function (B) {
            var b = String(B).toLowerCase();
            if (!qrPoint33(b)) throw cardError('refused', 'That money can’t go on this card. Nothing was put on it.');
            outs.push({ amount: a, id: ks.id, B_: b, K: K, row: row });
            row += 1;
          });
        });
      }, tillOuts);
    }).then(function () {
      return t.want(cardCommand(QR_INS.sign, 0, '', 0x40), 'to sign the pickup');
    }).then(function (sig) {
      var signWall = Date.now(), signMono = qrMono();
      var msg = qrText(qrClaimMessage(plan.inputs, outs));
      if (!qrSigOk(sig, msg, d.Kp)) throw cardError('refused', 'That money can’t go on this card. Nothing was put on it.');
      /* (a mixed claim, D271, has the card's record as any claim of its own outputs: its rows are the card's outputs alone; each of the
       * till's outputs keeps its secret and r, the pieces being made here) */
      return t.want(cardCommand(QR_INS.read, 0, '', 0), 'to say its pickup').then(function (rec) {
        var h = String(rec || '').toLowerCase();
        var cid = h.length >= 270 ? h.substr(68, 64) : '';
        var claim = { cid: cid, E: d.E, mode: 'P', D: D, unit: plan.unit, inputs: plan.inputs.map(function (p) { return { id: p.id, amount: p.a, secret: p.secret, C: p.C, Y: p.Y }; }),
                      outs: outs.map(function (x, i) { return x.till ? { i: i, amount: x.amount, id: x.id, B_: x.B_, K: x.K, secret: x.secret, r: x.r, till: true } : { i: i, row: x.row, amount: x.amount, id: x.id, B_: x.B_, K: x.K }; }),
                      sig: String(sig).toLowerCase(), signWall: signWall, signMono: signMono, boot: QR_BOOT, sender: true, state: 'signed', till: !!opts.till, warm: !!opts.add, at: signWall };
        if (plan.till) { claim.tillOuts = true; claim.mixed = true; claim.tillCap = cardFillTapCap(card); }
        /* (PICKUP MONEY in one tap, `opts.oneTap`: the pieces filed in loads that fit what is left of this hold after the swap's budget, so
         * the first of them goes on in this same tap; the rest at "Tap to load", `qrOneTap`) */
        if (plan.till && opts.oneTap) claim.tillCap = Math.max(1, Math.min(claim.tillCap, Math.floor((CARD_HOLD_MOST_MS - (Date.now() - (Number(opts.t0) || Date.now())) - qrOneTapMs()) / CARD_FAST_PIECE_MS) - plan.outputs.length));
        // (kept before the swap can go: F-M1, F-M2)
        qrEdit(card.key, function (r) { r.claims = r.claims.filter(function (c) { return c.cid !== cid; }).concat([claim]); }, true);
        out.claimed = { amount: outs.reduce(function (s, x) { return s + x.amount; }, 0), unit: plan.unit, cls: plan.cls };
        out.cid = cid;
        out.mixed = { card: outs.filter(function (x) { return !x.till; }).length, till: outs.filter(function (x) { return x.till; }).length };
        // (in one tap: the swap goes in this hold, `qrOneTap`, and never twice)
        if (opts.oneTap && opts.pin && card.pinGiven) out.oneTapCid = cid; else qrSwapSoon(card.key, cid);
        return null;
      });
    });
  }

  /* One output the till makes for a claim (D267): a fresh nonce, the card's secret for it under the claim's date (`cardSecret`, the form
   * the card rebuilds at LOAD_PROOF), a fresh blinding factor r, and B_ = Y + r·G. */
  function qrTillOutput(card, lock, D, amount) {
    var nb = new Uint8Array(32), rb = new Uint8Array(32);
    window.crypto.getRandomValues(nb); window.crypto.getRandomValues(rb);
    var nonce = qrHex(Array.prototype.slice.call(nb));
    var secret = cardSecret(nonce, lock.key, D, lock.refund, card.info && card.info.format);
    var r = qrScalar(Array.prototype.slice.call(rb));
    return { secret: secret, r: qr64(r), B_: qrC(qrPt(qrY(secret)).add(qrMulG(r))), amount: amount };
  }
  /* A claim of the till's outputs the mint signed (its swap, or a restore): each piece unblinded here (C = C_ − r·K) and held to the mint's
   * proof, then filed for the card as GET CHANGE's pieces are (CARD_OWED, `cardChangeFill`'s rows: as many pieces a row as one "Tap to load"
   * holds, `tillCap`), each with its proof (e, s, r) so the card keeps it. Filed before the claim is marked done; each output filed once.
   * (Review 3 LOW 2) One whose signature did not come with a proof that holds keeps its secret and r, and the claim is not marked filed
   * while any does: its signature is asked of the mint again by its B_ (NUT-09, `qrTillRestore`), at once and at later taps, at most
   * QR_TILL_TRIES times; filed then as the rest were. */
  var QR_TILL_TRIES = 4;
  function qrTillLeft(c) { return c.outs.filter(function (x) { return (x.till || !c.mixed) && !x.filed && x.secret && x.r; }); }
  function qrTillFile(key, cid) {
    var c = qrClaimOf(key, cid);
    if (!c || !c.tillOuts || c.filed) return 0;
    var sigs = c.sigs || [];
    var proofs = [];
    var filedAt = [];
    c.outs.forEach(function (x, i) {
      var sg = sigs[i];
      if (!x.till && c.mixed) return;
      if (x.filed) return;
      if (!sg || !sg.dleq || !x.secret || !x.r) return;
      try {
        var r = BigInt('0x' + x.r) % qrN, K = String(x.K || qrMintKey(x.id, x.amount, c.unit, qrRow(key).mint)).toLowerCase(), Y = qrY(x.secret);
        var C = qrC(qrPt(String(sg.C_).toLowerCase()).subtract(qrPt(K).multiply(r)));
        if (!qrDleqOk(Y, C, K, r, sg.dleq.e, sg.dleq.s)) { console.warn('[foxy] card: a piece of a pickup came back without a proof that holds; not filed'); return; }
        proofs.push({ id: x.id, amount: x.amount, secret: x.secret, C: C, dleq: { e: String(sg.dleq.e).toLowerCase(), s: String(sg.dleq.s).toLowerCase(), r: x.r } });
        filedAt.push(i);
      } catch (e) { console.warn('[foxy] card: a piece of a pickup could not be made: ' + ((e && e.message) || e)); }
    });
    var mint = String(qrRow(key).mint || '');
    var cap = Math.max(1, Number(c.tillCap) || QR_TILL_OUTS_MOST);
    var rows = [];
    for (var at = 0; at < proofs.length; at += cap) {
      var some = proofs.slice(at, at + cap);
      var n = some.reduce(function (a, p) { return a + p.amount; }, 0);
      // (a row named by its first output's place: a later filing of outputs restored since adds rows of its own, never one of these again)
      rows.push(Object.assign({ id: cid.slice(0, 48) + ':' + filedAt[at], card: key, token: encodeToken(mint, some, c.unit), kind: 'load', forHash: cid, qr: cid, at: Date.now() }, cardFig(c.unit, n)));
    }
    var ids = rows.map(function (r) { return r.id; });
    if (rows.length) mustSave(CARD_OWED, cardStore(CARD_OWED).filter(function (r) { return !(r && ids.indexOf(r.id) >= 0); }).concat(rows));
    /* (only the outputs filed let go of their secret and r: one the mint's answer did not prove keeps them, for a restore later, review 2
     * LOW 2; the claim done once the card's own outputs are on it too, D271) */
    var unproved = 0;
    qrSetClaim(key, cid, function (x) {
      x.outs.forEach(function (y, i) { if (filedAt.indexOf(i) >= 0) { y.filed = true; delete y.secret; delete y.r; } });
      unproved = qrTillLeft(x).length;
      if (!unproved) x.filed = true;
      qrClaimSettle(x);
    }, true);
    // (outputs left with no proof that holds: asked again of the mint, once at once, the rest at later taps, `qrTillRetry`)
    if (unproved && !(qrTillAsks(c) > 0)) qrWork(qrTillRestore(key, cid));
    console.log('[foxy] card: a pickup of ' + proofs.length + ' piece(s) made for the card, in ' + rows.length + ' load(s); on at "Tap to load"');
    // (not put on within QR_LEFT_AFTER_MS: to the card's mailbox as they are, the keeper 2026-12-03)
    if (rows.length) qrLeftSoon(key);
    return proofs.length;
  }
  /* (Review 3 LOW 2) The till's outputs of a claim left unfiled with their secret and r: their signatures asked of the mint again by B_
   * (NUT-09 restore, on a new circuit, the card let go), put in the claim's signatures at their places, and filed as the rest were. At most
   * QR_TILL_TRIES askings a claim; past them the secret and r stay on the claim, and nothing is let go. */
  /* (review of b32/ext2-qrpay R6: a try counts only where the mint answered; an asking the network or Tor lost counts as an asking, at
   * most QR_TILL_ASKS of them, each at a later tap. Past either, `slow`: once a day, for a claim still holding one.) */
  var QR_TILL_ASKS = 24, QR_TILL_SLOW_MS = 24 * 3600000;
  function qrTillAsks(c) { return Math.max(Number(c.tillAsks) || 0, Number(c.tillTries) || 0); }
  function qrTillSpent(c) { return Number(c.tillTries) >= QR_TILL_TRIES || qrTillAsks(c) >= QR_TILL_ASKS; }
  function qrTillRestore(key, cid, slow) {
    var c = qrClaimOf(key, cid);
    if (!c || c.filed || qrSending[cid] || (qrTillSpent(c) && !slow)) return Promise.resolve(0);
    var left = qrTillLeft(c).filter(function (x) { return /^0[23][0-9a-f]{64}$/.test(String(x.B_)); });
    if (!left.length) return Promise.resolve(0);
    qrSetClaim(key, cid, function (x) { x.tillAsks = qrTillAsks(x) + 1; x.tillAt = Date.now(); }, true);
    var mint = String(qrRow(key).mint || '');
    return qrAsk(mint + '/v1/restore', 'POST', { outputs: left.map(function (x) { return { amount: x.amount, id: x.id, B_: x.B_ }; }) }).then(function (j) {
      qrSetClaim(key, cid, function (x) { x.tillTries = (Number(x.tillTries) || 0) + 1; }, true);
      var got = (j && j.outputs) || [], sigs = (j && (j.signatures || j.promises)) || [];
      var by = {};
      got.forEach(function (o, i) { if (o && sigs[i] && satsOf(o.amount) > 0 && satsOf(o.amount) === satsOf(sigs[i].amount)) by[String(o.B_).toLowerCase()] = sigs[i]; });
      var any = false;
      qrSetClaim(key, cid, function (x) {
        var all = Array.isArray(x.sigs) ? x.sigs.slice() : [];
        x.outs.forEach(function (y, i) { if (!y.filed && by[y.B_] && satsOf(by[y.B_].amount) === y.amount) { all[i] = by[y.B_]; any = true; } });
        x.sigs = all;
      }, true);
      if (any) return qrTillFile(key, cid);
      // (nothing proved this time: the claim done if this was the last asking and the card's own outputs are on, its secrets kept, M6)
      qrSetClaim(key, cid, qrClaimSettle, true);
      return 0;
    }, function () { qrSetClaim(key, cid, qrClaimSettle, true); return 0; });
  }
  // every claim of this card's with the till's outputs left unfiled, asked again (after a tap, the card let go)
  function qrTillRetry(key) {
    var now = Date.now();
    var cs = qrRow(key).claims.filter(function (c) { return c.tillOuts && !c.filed && qrTillAsks(c) > 0 && qrTillLeft(c).length && (!qrTillSpent(c) || (qrClaimHolds(c) && now - (Number(c.tillAt) || 0) >= QR_TILL_SLOW_MS)); });
    return cs.reduce(function (p, c) { return p.then(function () { return qrTillRestore(key, c.cid, qrTillSpent(c)); }); }, Promise.resolve(0));
  }
  // the rows of the till's pickups this phone holds for a card, not yet on it, in the order they were made (none on its way to the mailbox)
  function qrTillRows(key) { return cardStore(CARD_OWED).filter(function (r) { return r && r.card === key && r.qr && !r.stuck && !r.mb; }); }

  /* ---- leftovers to the mailbox (the keeper, 2026-12-03) --------------------------------------------------------------------------
   *
   * A holder who leaves after "Tap to sign" (a pickup) or GET CHANGE's first tap, before "Tap to load", leaves the till holding pieces
   * already locked to the card's keys for their date. They are not swapped: after QR_LEFT_AFTER_MS, or when the screen is left, they go
   * as they are (secret, C, the mint's proof and r) in L notes sealed as a deposit's note is (08o-qr-pay.js `qrpKeys`, `qrpSeal`: a fresh
   * e, the card's W and V), to the card's mailbox for the day. In order, each a write that a kill leaves safe:
   *   1. the notes sealed and kept on the row (`mb`): the row is from then on no longer loaded here, and every retry posts the same notes;
   *   2. each note posted until two relays have taken it;
   *   3. only then the row let go.
   * The next pickup opens such a note (one key agreement under the PIN, or v on the owner's phone), checks each piece's proof offline
   * (`qrFileLeft`), asks the mint once the card is let go which are unspent (`qrLoadsFile`), and files those as the card's owed pieces,
   * which "Tap to load" puts on by LOAD_PROOF: no claim and no swap. A piece the card already holds or has spent it refuses (6A94). */
  var QR_LEFT_AFTER_MS = 2 * 60000, QR_LEFT_NOTE_MOST = 12, QR_LEFT_TAKEN = 2;
  var qrLeftTimers = /** @type {Object<string, any>} */ ({});
  var qrLeftGoing = /** @type {Object<string, Promise<any>|undefined>} */ ({});
  // a card's rows left on this till: a pickup's (`qr`) or GET CHANGE's marked as left (`left`), or already on their way (`mb`)
  function qrLeftRows(key, due) {
    var now = Date.now();
    // (the card's own phone, which reads its mailbox with v, keeps what it holds for the card: only what was already on its way goes)
    var viewer = !!qrRow(key).viewer;
    return cardStore(CARD_OWED).filter(function (r) {
      if (!r || r.card !== key || r.stuck || r.blind || !r.token) return false;
      if (r.mb) return true;
      // (a row from the card's mailbox is never posted again by this phone, review 2 H1: its note is still there, and it is not this phone's)
      if (r.fromMailbox) return false;
      if (viewer) return false;
      var since = r.qr ? Number(r.at) || 0 : Number(r.left) || 0;
      return !!(r.qr || r.left) && (!due || now - since >= QR_LEFT_AFTER_MS);
    });
  }
  // GET CHANGE's rows the holder left (`ids`), or a pickup's, marked and posted after QR_LEFT_AFTER_MS; `now` posts them at once
  function qrLeftSoon(key, ids, now) {
    if (Array.isArray(ids) && ids.length) {
      var at = Date.now();
      mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (r) { return (r && r.card === key && ids.indexOf(r.id) >= 0 && !r.left) ? Object.assign({}, r, { left: at }) : r; }));
    }
    clearTimeout(qrLeftTimers[key]);
    if (now) return qrLeftPost(key, true);
    qrLeftTimers[key] = setTimeout(function () { delete qrLeftTimers[key]; qrLeftPost(key, false).then(null, function () { return null; }); }, QR_LEFT_AFTER_MS + 1000);
    return Promise.resolve(0);
  }
  // the L note's plaintext, keys in this order, compact
  function qrLeftPlain(mint, unit, L, proofs) {
    return JSON.stringify({ k: 'l', mint: mint, unit: unit, L: L, proofs: proofs.map(function (p) { return { id: p.id, a: p.a, x: p.x, C: p.C, e: p.e, s: p.s, r: p.r }; }) });
  }
  // a row's pieces as an L note lists them, or null where any lacks the mint's proof with its r (kept here, never posted)
  function qrLeftPieces(r) {
    var tok = null;
    try { tok = FoxyWallet.tokenInfo(r.token); } catch (e) { tok = null; }
    var list = (tok && tok.proofs) || [];
    if (!list.length) return null;
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i], d = p && p.dleq;
      var hx = function (v) { var h = String(v || '').toLowerCase(); return /^[0-9a-f]{64}$/.test(h) ? h : ''; };
      if (!d || !hx(d.e) || !hx(d.s) || !hx(d.r)) return null;
      out.push({ id: String(p.id).toLowerCase(), a: satsOf(p.amount), x: String(p.secret), C: String(p.C).toLowerCase(), e: hx(d.e), s: hx(d.s), r: hx(d.r) });
    }
    return out;
  }
  /* The rows left on this till for a card posted: sealed (write 1), posted until two relays took each note, then let go (write 2). `all`:
   * every left row, else only those QR_LEFT_AFTER_MS old. Resolves how many rows were let go. One at a time for a card. */
  function qrLeftPost(key, all) {
    if (qrLeftGoing[key]) return qrLeftGoing[key].then(function () { return qrLeftPost(key, all); });
    var p = qrLeftPostNow(key, all);
    var gone = function () { delete qrLeftGoing[key]; };
    qrLeftGoing[key] = p;
    p.then(gone, gone);
    return p;
  }
  /* A note's day is read only for notes stamped within it, an hour either side (`qrReadDay`), and a relay stamps a note when it is posted:
   * a note sealed for a day that has passed, or that comes back taken only after its day's window, is read by no one (outside review of
   * Build 32, L4). Such a note, not yet taken by two relays in its window, is sealed again for today, a fresh E, today's box and L (its
   * pieces are the same, so a reader that finds both counts them once, by Y). A note sealed before this build names no day: its box says
   * whether it is today's. */
  var QR_LEFT_SLACK_S = 600;
  function qrLeftDayOver(n, today, V) {
    if (Number.isInteger(n.day)) return n.day !== today;
    return String(n.box || '') !== qrBoxOf(V, today).box;
  }
  // the latest time (unix seconds) a note of `day` may be stamped and still be read, less a margin for the post's own time
  function qrLeftDayEnd(day) { return (Number(day) + 1) * QR_DAY + 3600 - QR_LEFT_SLACK_S; }
  function qrLeftSeal(row, unit, pieces, day) {
    var notes = [];
    for (var at = 0; at < pieces.length; at += QR_LEFT_NOTE_MOST) notes.push(qrLeftSealOne(row, unit, pieces.slice(at, at + QR_LEFT_NOTE_MOST), day));
    return notes;
  }
  function qrLeftSealOne(row, unit, some, day) {
    var k = qrpKeys(qrpDrawE(), row.W, row.V);
    var plain = qrLeftPlain(String(row.mint), unit, qrpLOf(day), some);
    return { box: qrBoxOf(row.V, day).box, inner: qrpSeal(k.kEnc, k.E, day, plain), took: 0, day: day, n: some.length };
  }
  function qrLeftPostNow(key, all) {
    var row = qrRow(key);
    if (!row.V || !row.W || !row.mint) return Promise.resolve(0);
    /* (nothing sealed while there is no road: a note's day and box are fixed only when it can go at once, outside review of Build 32, L4;
     * the rows stay on this till meanwhile, loaded here as before) */
    if (!routeOpen()) return Promise.resolve(0);
    var rows = qrLeftRows(key, !all);
    if (!rows.length) return Promise.resolve(0);
    var ids = rows.map(function (x) { return x.id; });
    var today = qrpDayOf();
    // 1. sealed and kept, before anything is sent; a note of a day gone by, not held by two relays, sealed again for today
    var sealed = cardStore(CARD_OWED).map(function (r) {
      if (!r || ids.indexOf(r.id) < 0) return r;
      var unit = r.unit === 'usd' ? 'usd' : 'sat';
      if (Array.isArray(r.mb)) {
        var stale = function (n) { return Number(n.took) < QR_LEFT_TAKEN && qrLeftDayOver(n, today, row.V); };
        if (!r.mb.some(stale)) return r;
        var pieces0 = qrLeftPieces(r);
        if (!pieces0) return r;
        var all0 = pieces0;
        // (note i holds the row's pieces i·12 to i·12 + 11, as they were sealed: only the notes of a day gone by are sealed again)
        console.log('[foxy] card: a note of pieces left for a card was sealed for a day gone by; sealed again for today');
        return Object.assign({}, r, { mb: r.mb.map(function (n, i) {
          var some = all0.slice(i * QR_LEFT_NOTE_MOST, (i + 1) * QR_LEFT_NOTE_MOST);
          return stale(n) && some.length ? qrLeftSealOne(row, unit, some, today) : n;
        }) });
      }
      var pieces = qrLeftPieces(r);
      if (!pieces) return r;
      return Object.assign({}, r, { mb: qrLeftSeal(row, unit, pieces, today) });
    });
    mustSave(CARD_OWED, sealed);
    var going = cardStore(CARD_OWED).filter(function (r) { return r && r.card === key && Array.isArray(r.mb); });
    var freed = 0;
    return going.reduce(function (chain, r) {
      return chain.then(function () {
        // 2. each note until two relays have it
        return r.mb.reduce(function (c2, n, i) {
          return c2.then(function () {
            if (Number(n.took) >= QR_LEFT_TAKEN) return null;
            // (a note whose day has turned since it was sealed waits for the next round, which seals it again for today, L4)
            if (qrLeftDayOver(n, qrpDayOf(), row.V)) return null;
            return nativeJson('qrNotePost', { box: n.box, inner: n.inner }, 90000).then(function (j) {
              var took = Math.max(0, Math.round(Number(j && j.took) || 0));
              /* (taken only after its day's window, less a margin: stamped where no reader looks, so not counted; the row is never let go
               * on it, and the next round seals the note again for today, L4) */
              if (Number.isInteger(n.day) && qrNowS() > qrLeftDayEnd(n.day)) {
                console.warn('[foxy] card: a note of pieces left for a card was taken after its day; it goes again, sealed for today');
                return;
              }
              mustSave(CARD_OWED, cardStore(CARD_OWED).map(function (x) {
                if (!x || x.id !== r.id || !Array.isArray(x.mb) || !x.mb[i]) return x;
                var mb = x.mb.slice();
                mb[i] = Object.assign({}, mb[i], { took: Math.max(Number(mb[i].took) || 0, took) });
                return Object.assign({}, x, { mb: mb });
              }));
            }, function (e) { console.warn('[foxy] card: a note of pieces left for a card was not posted: ' + ((e && e.message) || e)); });
          });
        }, Promise.resolve(null)).then(function () {
          // 3. let go only once every note of the row is held by two relays
          var now = cardStore(CARD_OWED).filter(function (x) { return x && x.id === r.id; })[0];
          if (!now || !now.mb.every(function (n) { return Number(n.took) >= QR_LEFT_TAKEN; })) return null;
          mustSave(CARD_OWED, cardStore(CARD_OWED).filter(function (x) { return !(x && x.id === r.id); }));
          freed += 1;
          console.log('[foxy] card: pieces left for a card went to its mailbox (' + now.mb.length + ' note(s)); none kept here');
          return null;
        });
      });
    }, Promise.resolve(null)).then(function () { return freed; });
  }
  // every card's left rows that are due, posted (on connect and at catch-up)
  function qrLeftAll() {
    var keys = {};
    cardStore(CARD_OWED).forEach(function (r) { if (r && r.card && (r.mb || r.qr || r.left)) keys[r.card] = true; });
    return Object.keys(keys).reduce(function (c, k) { return c.then(function () { return qrLeftPost(k, false).then(null, function () { return 0; }); }); }, Promise.resolve(0));
  }
  /* An L note opened (by s): each piece's proof checked offline with its r, under its keyset's key, and its secret held to the exact form
   * of a piece locked to this card (review 2 H1: a P2PK secret naming a key, a date and a refund key, in the card's own bytes, `cardSecret`).
   * A piece another note or a row of this phone already gave (the same Y) is left out. Kept by E, `ok` false, until the card's keys for
   * each piece's date are known here (`qrLeftCheck`): only then is any of it counted, asked of the mint or filed. Resolves 'filed',
   * 'junk' or 'capped'. */
  function qrFileLeft(key, E, note, budget) {
    if (budget.dleq < note.proofs.length) return 'capped';
    var row = qrRow(key);
    /* (at the entries' bound with none that may go: 'capped' before any proof is checked or anything written, the note not marked seen
     * and read again at a later look, never one waiting for the card's keys let go for it, outside review of Build 32, H5) */
    var lE = Object.keys(row.loads);
    if (!row.loads[E] && lE.length >= QR_LOADS_MOST && !lE.some(function (x) { return qrLoadSpent(row.loads[x]); })) return 'capped';
    var keyOf = qrKeyOf(note.unit, row.mint);
    if (note.proofs.some(function (p) { return keyOf(p.id, p.a) === null; })) { budget.heldNow = true; return 'capped'; }
    var had = qrLeftYsHeld(key, row);
    var good = [];
    for (var i = 0; i < note.proofs.length; i++) {
      var p = note.proofs[i];
      var K = keyOf(p.id, p.a);
      if (!K || p.a > 1048576) return 'junk';
      var parts = qrLeftParts(p.x);
      if (!parts) return 'junk';
      budget.dleq -= 1;
      var Y = qrY(p.x);
      // (r a canonical scalar, 0 < r < n, as e and s are in `qrDleqOk`: never kept as it came where it is r + n, M15)
      var rv = BigInt('0x' + p.r);
      if (rv === BigInt(0) || rv >= qrN) return 'junk';
      if (!qrDleqOk(Y, p.C, K, rv, p.e, p.s)) return 'junk';
      if (had[qrLyOf(Y)] || good.some(function (x) { return x.Y === Y; })) continue;
      good.push({ id: String(p.id).toLowerCase(), a: p.a, x: p.x, C: p.C, e: p.e, s: p.s, r: p.r, Y: Y, date: parts.date });
    }
    if (!good.length) return 'junk';
    // (the pieces' short hashes go to `ly` only once the entry is filed, `qrLoadsFile`: until then the entry itself names them, H5)
    var put = qrEdit(key, function (r) {
      if (r.loads[E]) return true;
      if (!qrLoadsRoom(r, 1)) return false;
      r.loads[E] = { E: E, unit: note.unit, pieces: good, seenAt: Date.now(), filed: false, ok: false };
      return true;
    });
    if (!put) return 'capped';
    qrLeftCheck(key, null);
    return 'filed';
  }
  // a piece's Y by a short hash (`ly`)
  function qrLyOf(Y) { return String(Y).slice(2, 18); }
  // an L entry filed: its pieces' short hashes kept in `ly` (never counted again from another note), the pieces let go
  function qrLoadFiled(r, E) {
    var d = r.loads[E];
    if (!d) return;
    r.ly = r.ly.concat((d.pieces || []).map(function (p) { return qrLyOf(p.Y); })).slice(-QR_LY_MOST);
    d.filed = true; d.pieces = [];
  }
  /* The Ys this phone already holds for a card from L notes (every entry's pieces, and the short hashes of every piece ever taken in), and
   * of the rows it keeps for the card: a pickup's, or one on its way to the mailbox. */
  /* (review 3 LOW 3: each owed row's token decoded and its secrets hashed to the curve once, not once a note and once an entry: by the
   * token's own text, `qrTokLy`, kept only for the tokens the store still holds) */
  var qrTokLy = /** @type {Object<string, Array<string>>} */ ({});
  function qrLeftYsHeld(key, row) {
    var o = /** @type {Object<string, boolean>} */ ({});
    (row.ly || []).forEach(function (h) { o[h] = true; });
    Object.keys(row.loads).forEach(function (E) { (row.loads[E].pieces || []).forEach(function (p) { o[qrLyOf(p.Y)] = true; }); });
    var kept = /** @type {Object<string, Array<string>>} */ ({});
    cardStore(CARD_OWED).forEach(function (r) {
      if (!r || !r.token || !(r.qr || r.mb)) return;
      var t = String(r.token);
      // (another card's rows: what is known of them kept, nothing worked out for them here)
      if (r.card !== key) { if (qrTokLy[t]) kept[t] = qrTokLy[t]; return; }
      var ls = qrTokLy[t] || kept[t];
      if (!ls) {
        ls = [];
        var tok = null;
        try { tok = FoxyWallet.tokenInfo(t); } catch (e) { tok = null; }
        ((tok && tok.proofs) || []).forEach(function (pr) { try { ls.push(qrLyOf(qrY(String(pr.secret)))); } catch (e2) {} });
      }
      kept[t] = ls;
      ls.forEach(function (h) { o[h] = true; });
    });
    qrTokLy = kept;
    return o;
  }
  /* The fields of a secret in the exact form a card's locked piece has (P2PK, a nonce, a key, a date with its refund key, SIG_ALL or not, in
   * the card's own bytes, `cardSecret`), or null for anything else: a plain piece, another form, the same fields written another way. A cash
   * card's piece (no refund key in its record) has no date and no refund key: date 0 and refund '' (outside review of Build 31, C3: a till's
   * leftovers for a cash card were junk, and its money lost). A date with no refund key, or a refund key with no date, is neither form. */
  function qrLeftParts(x) {
    var parts = null;
    try { parts = cardSecretParts(String(x)); } catch (e) { parts = null; }
    if (!parts || !/^[0-9a-f]{64}$/.test(parts.nonce) || !/^0[23][0-9a-f]{64}$/.test(parts.key)) return null;
    if (parts.date ? !/^0[23][0-9a-f]{64}$/.test(String(parts.refundKey || '')) : String(parts.refundKey || '') !== '') return null;
    var again = '';
    try { again = cardSecret(parts.nonce, parts.key, parts.date, parts.refundKey, parts.all ? CARD_FORMAT_ALL : 0); } catch (e2) { again = ''; }
    return again === String(x) ? parts : null;
  }
  /* L notes' pieces held to the card's own keys for their date (review 2 H1): the key P + t·G and the refund key of that date as this phone
   * knows them (from c on the card's own phone, or as the card said them in a tap, `cardKeysOf`), the form the card's (SIG_ALL where it signs
   * once, `fmt`). A piece of another key is dropped; a piece whose date's keys are not known here waits for a PIN tap (`qrLeftKeysTap`).
   * An entry with every piece held is `ok`; one with none left is let go. `card`: the card in this tap, else its row. Resolves nothing. */
  function qrLeftCheck(key, card) {
    var fmt = card && card.info ? card.info.format : qrRow(key).fmt;
    qrEdit(key, function (r) {
      Object.keys(r.loads).forEach(function (E) {
        var d = r.loads[E];
        if (d.filed || d.ok) return;
        var keep = [], wait = false;
        (d.pieces || []).forEach(function (p) {
          var parts = qrLeftParts(p.x);
          var k = parts ? cardKeysOf(key, parts.date, undefined) : null;
          if (!parts) return;
          if (!k || fmt === undefined || fmt === null) { keep.push(p); wait = true; return; }
          var mine = '';
          try { mine = cardSecret(parts.nonce, k.key, parts.date, k.refund, fmt); } catch (e) { mine = ''; }
          if (mine && mine === String(p.x)) keep.push(p);
        });
        // (an entry none of whose pieces is the card's: a stranger's, noted so a till's next PIN tap asks more dates, F2)
        if (!keep.length) { delete r.loads[E]; r.leftStrangers = Date.now(); return; }
        d.pieces = keep;
        d.ok = !wait;
      });
    });
  }
  /* In a tap with the PIN: the card asked its keys (GROUP_KEYS) for the dates of L pieces this phone cannot hold to it yet, at most
   * QR_LEFT_DATES_TAP dates a tap, then every L entry checked (`qrLeftCheck`). */
  function qrLeftKeysTap(t, card) {
    var row = qrRow(card.key);
    if (row.fmt !== (card.info && card.info.format)) qrEdit(card.key, function (r) { r.fmt = card.info && card.info.format; });
    var dates = [];
    /* (the dates of the entries waiting longest asked first, and where a stranger's entries were let go here in the last day, twice as many
     * a tap: a flood that fills a till's entries after each tap cannot keep a real leftover waiting behind it, review of b32/ext2-qrnotes F2) */
    var most = Date.now() - Number(row.leftStrangers || 0) < 86400000 ? QR_LEFT_DATES_TAP * 2 : QR_LEFT_DATES_TAP;
    Object.keys(row.loads).sort(function (a, b) { return Number(row.loads[a].seenAt || 0) - Number(row.loads[b].seenAt || 0); }).forEach(function (E) {
      var d = row.loads[E];
      if (d.filed || d.ok) return;
      (d.pieces || []).forEach(function (p) {
        var parts = qrLeftParts(p.x);
        if (parts && !cardKeysOf(card.key, parts.date, undefined) && dates.indexOf(parts.date) < 0) dates.push(parts.date);
      });
    });
    return dates.slice(0, most).reduce(function (c, D) {
      return c.then(function () {
        return cardGroupKeys(t, card, D, true).then(null, function (e) { if (e && e.card === 'gone') throw e; return null; });
      });
    }, Promise.resolve(null)).then(function () { qrLeftCheck(card.key, card); return null; });
  }
  /* L notes held to the card's keys and not filed yet: the mint asked (no card held) which pieces are unspent, and those filed as the card's
   * owed pieces (CARD_OWED, as a pickup's, `qr` 'mb:' + E, `fromMailbox`), for "Tap to load", within this card's bounds of rows and bytes
   * (`QR_MB_ROWS_MOST`, `QR_MB_BYTES_MOST`; what does not fit waits in its entry). A piece spent already is let go; an answer that does not
   * come leaves the note for the next look. Resolves the amount filed by unit. */
  function qrLoadsFile(key) {
    var out = { sat: 0, usd: 0 };
    return cardSecretsLoad(key).then(null, function () { return null; }).then(function () {
      qrLeftCheck(key, null);
      var row = qrRow(key);
      var mint = String(row.mint || '');
      var Es = Object.keys(row.loads).filter(function (E) { return !row.loads[E].filed && row.loads[E].ok; });
      if (!mint || !Es.length) return out;
      return Es.reduce(function (c, E) {
        return c.then(function () {
          var d = qrRow(key).loads[E];
          if (!d || d.filed || !d.ok) return null;
          var qr = 'mb:' + E;
          if (cardStore(CARD_OWED).some(function (r) { return r && r.qr === qr; })) { qrEdit(key, function (r) { qrLoadFiled(r, E); }, true); return null; }
          // (this card's rows from the mailbox at their bound: the note waits in its entry for a later look, after "Tap to load")
          var mbRows = cardStore(CARD_OWED).filter(function (r) { return r && r.card === key && r.fromMailbox && !r.stuck; });
          var mbBytes = mbRows.reduce(function (n, r) { return n + String(r.token || '').length; }, 0);
          if (mbRows.length >= QR_MB_ROWS_MOST || mbBytes >= QR_MB_BYTES_MOST) return null;
          return qrAsk(mint + '/v1/checkstate', 'POST', { Ys: d.pieces.map(function (p) { return p.Y; }) }).then(function (j) {
            var by = {};
            ((j && j.states) || []).forEach(function (x) { if (x && x.Y) by[String(x.Y).toLowerCase()] = String(x.state || '').toUpperCase(); });
            var held = qrLeftYsHeld(key, { ly: [], loads: {} });
            var fresh = d.pieces.filter(function (p) { return by[p.Y] === 'UNSPENT' && !held[qrLyOf(p.Y)]; });
            if (fresh.length) {
              var proofs = fresh.map(function (p) { return { id: p.id, amount: p.a, secret: p.x, C: p.C, dleq: { e: p.e, s: p.s, r: p.r } }; });
              var n = proofs.reduce(function (a, p) { return a + p.amount; }, 0);
              var r0 = Object.assign({ id: 'mb' + E.slice(2, 42), card: key, token: encodeToken(mint, proofs, d.unit), kind: 'load', forHash: qr, qr: qr, at: Date.now(), fromMailbox: true }, cardFig(d.unit, n));
              if (mbBytes + String(r0.token).length > QR_MB_BYTES_MOST) return null;
              mustSave(CARD_OWED, cardStore(CARD_OWED).concat([r0]));
              out[d.unit === 'usd' ? 'usd' : 'sat'] += n;
            }
            qrEdit(key, function (r) { qrLoadFiled(r, E); }, true);
            return null;
          }, function () { return null; });
        });
      }, Promise.resolve(null)).then(function () { return out; });
    });
  }
  /* After a write of a card's pickup rows (`ids`) in a tap that ended with the card still held: the rows it left are rows the card would
   * not take (review 2 H1), never asked again (`qrLeftStuck`). A card lifted part way, or a row left only for want of the PIN, keeps them. */
  /* (the reasons a write leaves a row that a later tap may put on: the card lifted, the PIN, the mint not asked lately, the card's keys not
   * said; and the card's refusals that pass, review 3 M1: full for now (6A84), its limit or its loads for the day (6A8F), and a row the
   * write never reached once it had stopped. Each row is decided by what stopped that row itself (`whyOf`), not the write's first `why`.) */
  var QR_WRITE_AGAIN = ['gone', 'pin-needed', 'unchecked', 'keys-unsaid', 'keys-needed', 'no-route', 'keys-changed',
                        'full', 'limit', 'loads-today', 'untried'];
  function qrWriteLeft(card, ids, w) {
    if (!w || !Array.isArray(w.left)) return;
    var key = card.key;
    var whyOf = (w.whyOf && typeof w.whyOf === 'object') ? w.whyOf : {};
    var stuck = w.left.filter(function (id) {
      return ids.indexOf(id) >= 0 && QR_WRITE_AGAIN.indexOf(String(whyOf[id] || w.why || '')) < 0;
    });
    /* (a row kept that the write began on is in doubt, `cardOwedDoubted`: it goes on at a later tap only once the mint has been asked of it,
     * so it is asked here once the card is let go, never while it is held; else a till that keeps it would never put it on) */
    var kept = w.left.filter(function (id) { return ids.indexOf(id) >= 0 && stuck.indexOf(id) < 0; });
    if (kept.length && cardStore(CARD_OWED).some(function (r) { return r && kept.indexOf(r.id) >= 0 && cardOwedDoubted(r); })) {
      qrWork(cardWhenFree(function () { return cardOwedPrune(card); }).then(null, function () { return 0; }));
    }
    if (!stuck.length) return;
    console.log('[foxy] card: a pickup row it would not take (' + (whyOf[stuck[0]] || w.why || 'refused') + ')');
    qrLeftStuck(key, stuck);
  }
  /* Rows of a card's owed pieces that a tap with the card held and its PIN given could not put on (review 2 H1: FINISH never asks for them
   * again). One from the mailbox: let go here, its id kept on the card's row (`mbJunk`, bounded); its note is still in the mailbox for the
   * card's own phone, which holds the refund key. One this phone made (a pickup's): posted to the card's mailbox as it is, as a holder who
   * left would leave it, or on the card's own phone (which keeps what it holds for the card) marked stuck. */
  function qrLeftStuck(key, ids) {
    if (!ids || !ids.length) return;
    var viewer = !!qrRow(key).viewer;
    var mine = [], junk = [];
    var at = Date.now();
    var all = cardStore(CARD_OWED).map(function (r) {
      if (!r || r.card !== key || ids.indexOf(r.id) < 0) return r;
      if (r.fromMailbox) { junk.push(r.id); return null; }
      if (r.qr && !viewer) { mine.push(r.id); return Object.assign({}, r, { left: at }); }
      return Object.assign({}, r, { stuck: true, stuckAt: at, why: r.why || 'refused' });
    }).filter(function (r) { return r !== null; });
    mustSave(CARD_OWED, all);
    if (junk.length) qrEdit(key, function (r) { r.mbJunk = (Array.isArray(r.mbJunk) ? r.mbJunk : []).concat(junk).slice(-QR_MB_JUNK_MOST); });
    console.log('[foxy] card: ' + ids.length + ' row(s) the card would not take in a tap with its PIN are no longer asked for here');
    if (mine.length) qrLeftPost(key, true).then(null, function () { return null; });
  }
  /* A claim owed on the card. This phone's, swapped: its rows go on now (no PIN needed, this tap has it anyway). This phone's, refused
   * and restored with nothing signed: dropped (a held tap, or the owner's proof). Anyone else's: its record and rows read (the PIN shows
   * them all), kept for restore only (never sent: F-M2). */
  function qrOwedTap(t, card, out) {
    out.owed = true;
    /* (card 3.3 candidate 6, D268: up to four claims owed at once, each in its own record, CLAIM_READ P1 = 0 with P2 the record; each owed
     * one dealt with as its own. b32 review LOW-4, the hold no longer than it needs: the rows read once (P1 = 1, three a page) and shared
     * by every record; each owed row's state byte names its record, so only those records are read, once each, not all four) */
    var rows = /** @type {any[]} */ ([]);
    var recs = [];
    return qrRowPages(t).then(function (all) {
      rows = all;
      var need = [];
      all.forEach(function (x) { if (x.owed && need.indexOf(x.rec) < 0) need.push(x.rec); });
      need.sort(function (a, b) { return a - b; });
      return need.reduce(function (chain, r) {
        return chain.then(function () {
          return t.want(cardCommand(QR_INS.read, 0, '', 0, r), 'to say its pickup').then(function (d) {
            var h = String(d || '').toLowerCase();
            if (h.slice(0, 2) === '01' && h.length >= 270) recs.push({ rec: r, h: h });
          });
        });
      }, Promise.resolve(null));
    }).then(function () {
      return recs.reduce(function (chain, x) { return chain.then(function () { return qrOwedRec(t, card, out, x.rec, x.h, rows); }); }, Promise.resolve(null));
    });
  }
  // one owed record (`r`, its 135 bytes `h`): this phone's swapped, loaded; refused, dropped; another reader's, its rows kept for restore
  // (`rowsRead`: every row of the card as this tap read it once, `qrRowPages`, shared by the records)
  function qrOwedRec(t, card, out, r, h, rowsRead) {
    var cid = h.substr(68, 64);
    var mine = qrRow(card.key).claims.filter(function (c) { return c.cid === cid; })[0];
    if (mine && mine.state === 'swapped') return qrLoadRows(t, card, mine, out, rowsRead);
    if (mine && mine.state === 'refused') return qrDrop(t, card, mine, out);
    if (mine) return null;
    // another reader's: its rows (those of its record, each its output j), for restore only
    return Promise.resolve(rowsRead).then(function (all) {
      var rows = all.filter(function (x) { return x.rec === r && (x.owed || x.draft); });
      {
        // (the card's mint's keysets, never the connected wallet's where this phone is at another mint, and the card's unit, outside review of Build 32, H7)
        var cw = qrWalletOf(qrRow(card.key).mint) || wallet;
        var claim = { cid: cid, E: h.substr(2, 66), mode: 'P', D: parseInt(h.substr(132, 8), 16) || 0, inputs: [],
                      unit: (card.record && card.record.unit) === 'usd' ? 'usd' : 'sat',
                      outs: rows.map(function (x) { return { i: x.j, row: x.j, amount: x.amount, id: cardFullId(cw, x.keyset) || x.keyset, B_: x.B_, K: x.K }; }),
                      sig: '', sender: false, state: 'restore', at: Date.now() };
        qrEdit(card.key, function (r) { r.claims = r.claims.filter(function (c) { return c.cid !== cid; }).concat([claim]); }, true);
        // (asked of the mint by its outputs once the card is let go: what it signed goes on, else the claim is dropped at the next tap)
        var k0 = card.key;
        var p = cardWhenFree(function () { return qrRestore(k0, cid); }).then(null, function () { return null; });
        qrWork(p);
        return null;
      }
    });
  }
  // CLAIM_READ P1 = 01 from row P2, three rows a page, until a page holds fewer (owed rows; every row in use with the PIN given)
  function qrRowPages(t) {
    var rows = [];
    var page = function (from) {
      if (from > 31) return Promise.resolve(rows);
      return t.want(cardCommand(QR_INS.read, 1, '', 0, from), 'to give its pickup’s pieces').then(function (d) {
        var h = String(d || '').toLowerCase(), got = 0, last = from;
        for (var at = 0; at + 162 <= h.length; at += 162) {
          var i = parseInt(h.substr(at, 2), 16), st = parseInt(h.substr(at + 2, 2), 16), rs = qrRowState(st);
          // (the state byte, D268: owed or drafted, its record, its claim's output j; `i` the card's row, for LOAD_CHANGE P1 = 10 + i)
          rows.push({ i: i, status: st, owed: rs.owed, draft: rs.draft, rec: rs.rec, j: rs.j, amount: parseInt(h.substr(at + 4, 8), 16), keyset: h.substr(at + 12, 16),
                      B_: h.substr(at + 28, 66), K: h.substr(at + 94, 66), shown: h.substr(at + 160, 2) === '01' });
          got += 1; last = i;
        }
        return got === 3 ? page(last + 1) : rows;
      });
    };
    return page(0);
  }
  // every row (the PIN given), [{ i, status, amount, keyset (short), B_, K, shown }]
  function qrReadRows(t) { return qrRowPages(t); }
  // the drop: RESET_CARD P1 = 02 with the cid, the holder's say (a held tap on a card with no owner; the owner's proof on an owned one)
  /* Whether this phone may give a claim up or forget it on this card: a card with no owner (its PIN in a held tap), or an owned card on
   * its owner's phone, tried at most once a day (review M4: a till that is not the owner's skips it quietly, and leaves it for the owner's
   * phone, so a refusal does not come back at every PIN tap). */
  var QR_SAY_AGAIN_MS = 24 * 3600000;
  function qrMaySay(card, c) {
    if (!(card.info && card.info.owner)) return true;
    if (!cardsOnFile()[card.key]) return false;
    return !(Number(c.sayTried) > 0 && Date.now() - Number(c.sayTried) < QR_SAY_AGAIN_MS);
  }
  function qrSayTried(key, cid) { qrSetClaim(key, cid, function (x) { x.sayTried = Date.now(); }); }
  function qrDrop(t, card, claim, out) {
    if (!qrMaySay(card, claim)) return Promise.resolve(null);
    if (card.info && card.info.owner) qrSayTried(card.key, claim.cid);
    var send = function (data) { return t.ask(cardCommand(CARD_INS.reset, 2, data, undefined, CARD_RESET_CONFIRM)); };
    var go = card.info && card.info.owner
      ? cardOwned(t, card.key, 'reset', claim.cid).then(function (data) { return send(data); })
      : cardHoldOn(t, cardCommand(CARD_INS.log, 0, '', 0), null, 'its history').then(function () { return send(claim.cid); });
    return go.then(function (r) {
      if (r.sw !== '9000') { console.warn('[foxy] card: a pickup the mint did not sign could not be given up (' + r.sw + ')'); return null; }
      out.dropped += 1;
      qrEdit(card.key, function (x) { x.claims.forEach(function (c) { if (c.cid === claim.cid) { c.state = 'dropped'; c.droppedAt = Date.now(); } }); }, true);
      return null;
    }, function (e) { if (e && e.card === 'gone') throw e; console.warn('[foxy] card: a pickup could not be given up: ' + ((e && e.message) || e)); return null; });
  }
  /* Dropped entries (GET_INFO P1 = 5 byte 61): each this phone checked at least 10 minutes after its drop (a fresh restore of its rows and
   * its inputs' states, `qrForgetCheck`) and found unsigned is forgotten; one found signed is reopened, and goes on. */
  function qrDroppedTap(t, card, info5, out) {
    var row = qrRow(card.key);
    // (a forgotten claim the mint was found to have signed is reopened too, while c and the record are unchanged: 5.7)
    // (a claim of the till's outputs left nothing on the card: settled here alone, `qrRestore`)
    var due = row.claims.filter(function (c) { return !(c.tillOuts && !c.mixed) && ((c.state === 'dropped' && (c.checked === 'unsigned' || c.checked === 'signed')) || (c.state === 'forgotten' && c.checked === 'signed')); });
    var known = row.claims.filter(function (c) { return c.state === 'dropped' && !(c.tillOuts && !c.mixed); }).length;
    // (dropped by another reader, review M4: its rows read with the PIN, and forgotten here once a check 10 minutes on finds nothing)
    var others = (info5.dropped > known && card.pinGiven) ? qrForeignDrops(t, card) : Promise.resolve(null);
    if (!info5.dropped && !due.length) return Promise.resolve(null);
    return others.then(function () { return due.reduce(function (chain, c) {
      return chain.then(function () {
        if (c.checked === 'signed') return qrReopen(t, card, c, out);
        if (!qrMaySay(card, c)) return null;
        if (card.info && card.info.owner) qrSayTried(card.key, c.cid);
        var send = function (data) { return t.ask(cardCommand(CARD_INS.reset, 3, data, undefined, CARD_RESET_CONFIRM)); };
        var go = card.info && card.info.owner
          ? cardOwned(t, card.key, 'forget', c.cid).then(send)
          : cardHoldOn(t, cardCommand(CARD_INS.log, 0, '', 0), null, 'its history').then(function () { return send(c.cid); });
        return go.then(function (r) {
          if (r.sw !== '9000') return null;
          out.forgotten += 1;
          qrEdit(card.key, function (x) { x.claims.forEach(function (y) { if (y.cid === c.cid) y.state = 'forgotten'; }); });
          return null;
        }, function (e) { if (e && e.card === 'gone') throw e; return null; });
      });
    }, Promise.resolve(null)); });
  }
  /* The card's ring (CLAIM_READ P1 = 10, from place 0: each entry its place, cid, D, n, state, loaded bits and three more), and for
   * each entry dropped that this phone has no claim of, its rows not loaded (P1 = 11 and 12, P2 its place: i ‖ B_). Kept as a claim of
   * another reader's, dropped, first seen now: restore only, never sent; forgotten after the 10-minute check. */
  function qrForeignDrops(t, card) {
    /* (the ring answers at most five entries a page, from place P2: paged on from the last place + 1 while five came back, so an entry at
     * places 5 to 7 is seen, review C4.4) */
    var list = [];
    var page = function (from) {
      if (from > 7) return Promise.resolve(true);
      return t.ask(cardCommand(QR_INS.read, 0x10, '', 0, from)).then(function (r) {
        var h = String(r.data || '').toLowerCase();
        if (r.sw !== '9000' || h.length < 2) return list.length > 0;
        var got = 0, last = from;
        for (var at = 2; at + 86 <= h.length; at += 86) {
          var e = { place: parseInt(h.substr(at, 2), 16), cid: h.substr(at + 2, 64), D: parseInt(h.substr(at + 66, 8), 16), n: parseInt(h.substr(at + 74, 2), 16),
                    state: parseInt(h.substr(at + 76, 2), 16) };
          list.push(e); got += 1; last = e.place;
        }
        return got >= 5 ? page(last + 1) : true;
      });
    };
    return page(0).then(function (any) {
      if (!any) return null;
      var mine = qrRow(card.key).claims.map(function (c) { return c.cid; });
      var unit = (card.record && card.record.unit) === 'usd' ? 'usd' : 'sat';
      // (the card's mint's keyset, H7)
      var ks = qrOutputKeyset(unit, qrRow(card.key).mint);
      return list.filter(function (e) { return e.state === 3 && mine.indexOf(e.cid) < 0; }).reduce(function (chain, e) {
        return chain.then(function () {
          var rows = [];
          // (four rows a page, P1 = 11 to 18: as many pages as the entry's n asks for)
          var pages = [];
          for (var p = 0; p < Math.min(8, Math.ceil(Math.max(1, e.n) / 4)); p++) pages.push(0x11 + p);
          return pages.reduce(function (c2, p1) {
            return c2.then(function () {
              return t.ask(cardCommand(QR_INS.read, p1, '', 0, e.place)).then(function (x) {
                var d = String(x.data || '').toLowerCase();
                if (x.sw !== '9000') return null;
                for (var i = 0; i + 68 <= d.length; i += 68) rows.push({ i: parseInt(d.substr(i, 2), 16), amount: 1, id: ks ? ks.id : '', B_: d.substr(i + 2, 66), K: '' });
                return null;
              });
            });
          }, Promise.resolve(null)).then(function () {
            if (!rows.length) return null;
            qrEdit(card.key, function (r) {
              r.claims.push({ cid: e.cid, E: '', mode: 'P', D: e.D, unit: unit, inputs: [], outs: rows, sig: '', sender: false, foreign: true,
                              state: 'dropped', droppedAt: Date.now(), at: Date.now() });
            }, true);
            return null;
          });
        });
      }, Promise.resolve(null));
    }, function (e) { if (e && e.card === 'gone') throw e; return null; });
  }
  // a dropped or forgotten claim the mint signed: reopened (CLAIM_BEGIN P1 = 03), its rows not loaded made again, and loaded at once
  function qrReopen(t, card, c, out) {
    return t.want(cardCommand(QR_INS.begin, 3, c.cid), 'to reopen a pickup').then(function () {
      // (the card's own outputs alone, in the order of its rows: the till's, in a mixed claim, have no row to make again, D271)
      var left = c.outs.map(function (x, k) { return { x: x, n: qrRowNo(x, k) }; }).filter(function (y) { return !y.x.till && !y.x.loaded; })
        .sort(function (a, b) { return a.n - b.n; }).map(function (y) { return y.x; });
      return left.reduce(function (chain, x) {
        return chain.then(function () { return t.want(cardCommand(QR_INS.output, 0, qrHex(qrU32(x.amount)) + x.K + cardShortId(x.id), 0x21), 'to make a piece again'); });
      }, Promise.resolve(null));
    }).then(function () {
      return t.want(cardCommand(QR_INS.sign, 0, '', 0), 'to reopen a pickup');
    }).then(function () {
      out.reopened += 1;
      qrEdit(card.key, function (x) { x.claims.forEach(function (y) { if (y.cid === c.cid) { y.state = 'swapped'; } }); }, true);
      var mine = qrRow(card.key).claims.filter(function (y) { return y.cid === c.cid; })[0];
      return mine ? qrLoadRows(t, card, mine, out) : null;
    });
  }
  /* A till without v: the next distinct E's in this card's queue opened under the PIN (QR_KEYS P1 = 2, one key agreement each), every
   * note kept under that E tried with the s it answers; s kept with the deposit it opens. At most 8 a tap, within `most` agreements. */
  function qrOpenTap(t, card, most, out) {
    var row = qrRow(card.key);
    var next = row.queue.filter(function (q) { return !q.s && !q.junk; }).slice(0, Math.min(QR_OPENS_TAP, most));
    var used = 0;
    return next.reduce(function (chain, q) {
      return chain.then(function () {
        return t.ask(cardCommand(QR_INS.keys, 2, qrE65(q.E), 0x20)).then(function (r) {
          used += 1;
          if (r.sw !== '9000') { if (r.sw === '6a80') qrEdit(card.key, function (x) { x.queue.forEach(function (y) { if (y.E === q.E) y.junk = true; }); x.junk = x.junk.concat([qrSeenHash('E:' + q.E)]); }); return null; }
          var s = String(r.data || '').toLowerCase();
          out.opened += 1;
          // (s alone in the tap: the notes are opened with it and checked once the card is let go, `qrFileOpened`)
          qrEdit(card.key, function (x) { x.queue.forEach(function (y) { if (y.E === q.E) y.s = s; }); });
          return null;
        });
      });
    }, Promise.resolve(null)).then(function () { return used; });
  }

  /* Converts (5.4): quotes PAID and not issued, the mint's own amount larger first, outside the payer's window; x(K_q) held to the
   * quote's pubkey (a mismatch is junk, remembered); outputs the quote's split, of 10 or fewer in an ordinary tap (16 in a long contact,
   * `o.long`); the v1 signature checked under K_q and kept before the mint is asked. Only where the card also says R_pay (the phone
   * needs it to claim the pieces: without it a convert would mint pieces no phone can claim, so none is made). */
  function qrConvertTap(t, card, most, opts, out) {
    if (most < 1) return Promise.resolve(null);
    var row = qrRow(card.key);
    var now = qrNowS();
    var list = Object.keys(row.quotes).map(function (id) { return Object.assign({ id: id }, row.quotes[id]); }).filter(function (x) {
      return x.state === 'PAID' && !x.covered && !x.junk && x.s && qrClassOf(x.L, now) !== 'window' && /^0[23][0-9a-f]{64}$/.test(String(x.pubkey || ''));
    }).sort(function (a, b) { return b.amount - a.amount; }).slice(0, most);
    return list.reduce(function (chain, x) {
      return chain.then(function () {
        var ks = /** @type {any} */ (qrOutputKeyset(x.unit, row.mint));
        if (!ks) return null;
        var outsWanted = qrSplit(x.amount, QR_PIECE_CAP[x.unit]);
        if (outsWanted.length > (opts.long ? QR_CONVERT_LONG : QR_CONVERT_OUTS)) return null;
        var qb = qrText(x.id);
        var data = qrE65(x.E) + qrHex(qrU32(x.L)) + (x.unit === 'usd' ? '01' : '00') + qrHex(qrU32(x.amount)) + cardByte(qb.length) + qrHex(qb);
        // (Le 42: the card says R_pay after x(K_q) only where 66 bytes are asked for, CashuApplet.java processClaimBegin)
        return t.want(cardCommand(QR_INS.begin, 2, data, 0x42), 'to check a payment waiting').then(function (ans) {
          var a = String(ans).toLowerCase();
          if (a.substr(0, 66) !== x.pubkey) { qrEdit(card.key, function (r) { if (r.quotes[x.id]) r.quotes[x.id].junk = true; r.junk.push(qrSeenHash(x.id)); }); return null; }
          var R = a.length >= 132 ? a.substr(66, 66) : '';
          if (!qrPoint33(R)) { console.log('[foxy] card: a quote waiting for it is the card’s, but the card did not say its refund key; not converted'); return null; }
          var Bs = [];
          return outsWanted.reduce(function (c, amt) {
            return c.then(function () { return t.want(cardCommand(QR_INS.output, 0, qrHex(qrU32(amt))), 'to make a piece').then(function (B) { Bs.push({ amount: amt, id: ks.id, B_: String(B).toLowerCase() }); }); });
          }, Promise.resolve(null)).then(function () {
            return t.want(cardCommand(QR_INS.sign, 0, '', 0x40), 'to sign for a payment waiting');
          }).then(function (sig) {
            if (!qrSigOk(sig, qrConvertMessage(x.id, Bs), a.substr(0, 66))) throw cardError('refused', 'That money can’t go on this card. Nothing was put on it.');
            out.converted += 1;
            qrEdit(card.key, function (r) { r.converts = r.converts.filter(function (cv) { return cv.quote !== x.id; }).concat([{ quote: x.id, E: x.E, unit: x.unit, L: x.L, R: R, outs: Bs, sig: String(sig).toLowerCase(), state: 'signed', at: Date.now() }]); }, true);
            qrMintSoon(card.key, x.id);
          });
        });
      });
    }, Promise.resolve(null));
  }

  /* ---- the swap, after the tap (5.3, F-M2) --------------------------------------------------------------------------------------- */

  // whether a claim's swap may still go from here: this reader got SIGN's answer, in this boot, within the minutes, with both clocks
  function qrMaySend(c, limitMs) {
    if (!c || !c.sender || c.boot !== QR_BOOT || !(Number(c.signWall) > 0) || !(Number(c.signMono) > 0)) return false;
    var wall = Date.now() - Number(c.signWall), mono = qrMono() - Number(c.signMono);
    return wall >= 0 && wall <= limitMs && mono >= 0 && mono <= limitMs;
  }
  function qrClaimOf(key, cid) { return qrRow(key).claims.filter(function (c) { return c.cid === cid; })[0] || null; }
  function qrSetClaim(key, cid, fn, must) { qrEdit(key, function (r) { r.claims.forEach(function (c) { if (c.cid === cid) fn(c); }); }, must); }
  /* The swap of a claim just signed: after a random 2 to 30 s (at a till, at once), never later than 3 minutes after SIGN to start, with
   * a 60 s timeout for the whole request, once: on its own circuit. Its answer kept; a lost answer or a refusal restored by B_. */
  var qrSending = /** @type {Object<string, boolean>} */ ({});
  function qrSwapSoon(key, cid) {
    var c = qrClaimOf(key, cid);
    if (!c) return Promise.resolve(null);
    var wait = c.till ? 0 : qrGapMs('swap');
    var p = qrSleep(wait).then(function () { return cardWhenFree(function () { return qrSwap(key, cid); }, QR_START_MOST_MS); }).then(null, function () { return qrRestore(key, cid); });
    qrWork(p);
    return p;
  }
  var qrPendingWork = /** @type {Array<Promise<any>>} */ ([]);
  // work a tap left to run once the card is let go, kept until it settles (`cardQrSettle` waits on what is left)
  function qrWork(p) {
    qrPendingWork.push(p);
    var gone = function () { var i = qrPendingWork.indexOf(p); if (i >= 0) qrPendingWork.splice(i, 1); };
    p.then(gone, gone);
    return p;
  }
  function qrSwap(key, cid) {
    var c = qrClaimOf(key, cid);
    if (!c || c.state !== 'signed' || qrSending[cid]) return Promise.resolve(null);
    // past 3 minutes no attempt starts; a claim of another boot, read back, or of another reader is never sent
    if (!qrMaySend(c, QR_START_MOST_MS)) return qrRestore(key, cid);
    var row = qrRow(key);
    var lower = function (h) { return /^0[23][0-9a-f]{64}$/.test(String(h)); };
    if (!c.outs.every(function (x) { return lower(x.B_); }) || !c.inputs.every(function (p) { return lower(p.C); })) return qrRestore(key, cid);
    var inputs = c.inputs.map(function (p, i) {
      var x = { id: p.id, amount: p.amount, secret: p.secret, C: p.C };
      if (i === 0) x.witness = JSON.stringify({ signatures: [c.sig] });
      return x;
    });
    var body = { inputs: inputs, outputs: c.outs.map(function (x) { return { amount: x.amount, id: x.id, B_: x.B_ }; }) };
    qrSending[cid] = true;
    qrSetClaim(key, cid, function (x) { x.sentAt = Date.now(); x.state = 'sent'; }, true);
    return withTimeout(FoxyWallet.nativeRequest({ endpoint: row.mint + '/v1/swap', method: 'POST', headers: { 'Content-Type': 'application/json' },
                                                   requestBody: body, foxyCircuit: qrSwapRoad(row.mint, c) }), qrSwapWaitMs(), 'a pickup’s swap').then(function (j) {
      var sigs = (j && (j.signatures || j.promises)) || [];
      delete qrSending[cid];
      if (!qrSigsOk(c, sigs)) return qrRestore(key, cid);
      /* (review H1: an answer that comes after the claim was dropped, or forgotten, is a signed restore: the claim is reopened at the next
       * PIN tap and its pieces go on, never left marked swapped over a dropped entry) */
      qrSetClaim(key, cid, function (x) {
        x.sigs = sigs;
        if (x.state === 'dropped' || x.state === 'forgotten') x.checked = 'signed'; else x.state = 'swapped';
      }, true);
      qrDepositTaken(key, c);
      if (c.tillOuts) qrTillFile(key, cid);
      return 'swapped';
    }, function (e) {
      delete qrSending[cid];
      console.warn('[foxy] card: a pickup’s swap did not answer as it should: ' + ((e && e.message) || e) + '; asked by its outputs instead');
      return qrRestore(key, cid);
    }).then(function (r) { delete qrSending[cid]; return r; }, function (e) { delete qrSending[cid]; throw e; });
  }
  /* The circuit a swap goes on: for "Tap to add" the one kept warm at the card's mint since "Tap to search" found money (`cardQrWarm`,
   * 03-seed-counters-logs.js `quoteRoad`: the spare at the connected mint, a road opened at another), so the swap pays for no circuit; a
   * new one of its own otherwise, as ever. */
  function qrSwapRoad(mint, c) {
    var label = '';
    if (c && c.warm) { try { label = quoteRoad(mint); } catch (e) { label = ''; } }
    return label || newCircuitLabel();
  }
  function qrSwapWaitMs() { return (QR_TESTS && FoxyWallet._qrSwapWaitMs) ? FoxyWallet._qrSwapWaitMs : QR_SWAP_WAIT_MS; }
  // the mint's signatures held to the claim's outputs, one each, with the DLEQ the card checks
  function qrSigsOk(c, sigs) {
    if (!Array.isArray(sigs) || sigs.length !== c.outs.length) return false;
    return sigs.every(function (s, i) {
      return s && /^0[23][0-9a-f]{64}$/.test(String(s.C_)) && s.dleq && /^[0-9a-f]{64}$/.test(String(s.dleq.e)) && /^[0-9a-f]{64}$/.test(String(s.dleq.s))
        && satsOf(s.amount) === c.outs[i].amount;
    });
  }
  /* A blind signature's own shape (outside review of Build 32, H6): C_ a point, its DLEQ's e and s 64 hex. One without (a mint that lost
   * its DLEQ, CDK's restore falls back to none) is no signature here: its output is asked of the mint again later, never loaded on it. */
  function qrSigShape(sg) {
    try {
      if (!sg || typeof sg !== 'object' || !/^0[23][0-9a-f]{64}$/.test(String(sg.C_).toLowerCase())) return false;
      if (!sg.dleq || !/^[0-9a-f]{64}$/.test(String(sg.dleq.e).toLowerCase()) || !/^[0-9a-f]{64}$/.test(String(sg.dleq.s).toLowerCase())) return false;
      qrPt(String(sg.C_).toLowerCase());
      return true;
    } catch (e) { return false; }
  }
  // the mint's DLEQ of a blind signature (NUT-12): R1 = s·G − e·K, R2 = s·B_ − e·C_, e = H(R1, R2, K, C_)
  function qrBlindDleqOk(B_, C_, K, e, s) {
    try {
      var Kp = qrPt(String(K).toLowerCase()), Bp = qrPt(String(B_).toLowerCase()), Cp = qrPt(String(C_).toLowerCase());
      var ev = BigInt('0x' + e), sv = BigInt('0x' + s);
      if (ev === BigInt(0) || ev >= qrN || sv === BigInt(0) || sv >= qrN) return false;
      var R1 = qrMulG(sv).subtract(Kp.multiply(ev)), R2 = Bp.multiply(sv).subtract(Cp.multiply(ev));
      var text = [R1, R2, Kp, Cp].map(function (q) { return String(q.toHex(false)).toLowerCase(); }).join('');
      return qrHex(sha256(qrText(text))) === String(e).toLowerCase();
    } catch (err) { return false; }
  }
  // a keyset id of the card's mint: its wallet here, an id the mint gave by its id (`qrKeysExtra`), or `own` (the output's own keyset)
  function qrMintHasId(id, mint, own) {
    var lid = String(id || '').toLowerCase();
    if (!/^[0-9a-f]{12,66}$/.test(lid)) return false;
    var same = function (x) { x = String(x || '').toLowerCase(); return !!x && (x === lid || (Math.min(x.length, lid.length) >= 16 && x.slice(0, 16) === lid.slice(0, 16) && (x.length === 16 || lid.length === 16))); };
    if (own && same(own)) return true;
    var hook = QR_TESTS && FoxyWallet._qrMintKeys;
    if (hook) return Object.keys(hook).some(same);
    var w = qrWalletOf(mint);
    if (w && keysetIdsFor(w).some(same)) return true;
    var x = qrKeysExtra[qrMintOfWallet(w, mint)] || {};
    return Object.keys(x).some(function (k) { return typeof x[k] === 'object' && same(k); });
  }
  /* A restore's signature for output `y` held to it (H6): its shape, a keyset of the card's mint, the amount the output was made for, and
   * where the mint's key for it is known here, its DLEQ for the output's B_. Never the answer's echo of the outputs: the mint echoes what it
   * was sent. A row read from another reader's claim (`foreign`, a placeholder amount) takes its amount and keyset from the signature once
   * its DLEQ holds under that key. Resolves { sig (kept as this phone writes it), amount, id, K } or null. */
  function qrSigFor(y, sg, c, mint) {
    if (!qrSigShape(sg)) return null;
    var e = String(sg.dleq.e).toLowerCase(), s = String(sg.dleq.s).toLowerCase(), C_ = String(sg.C_).toLowerCase();
    var sid = sg.id ? String(sg.id).toLowerCase() : '';
    var amt = satsOf(sg.amount);
    if (c.foreign) {
      if (!sid || !(amt > 0) || !qrMintHasId(sid, mint, '')) return null;
      var Kf = qrMintKey(sid, amt, c.unit, mint);
      if (!Kf || !qrBlindDleqOk(y.B_, C_, Kf, e, s)) return null;
      return { sig: { id: sid, amount: amt, C_: C_, dleq: { e: e, s: s } }, amount: amt, id: sid, K: Kf };
    }
    if (amt !== y.amount) return null;
    if (sid && !qrMintHasId(sid, mint, y.id)) return null;
    var K = String(y.K || qrMintKey(y.id, y.amount, c.unit, mint) || '').toLowerCase();
    if (K && !qrBlindDleqOk(y.B_, C_, K, e, s)) return null;
    return { sig: { id: sid || y.id, amount: y.amount, C_: C_, dleq: { e: e, s: s } }, amount: y.amount, id: y.id, K: K };
  }
  /* NUT-09 restore by the claim's B_ (lowercase), on a new circuit: what the mint signed is kept and the claim goes on at the next tap;
   * where nothing is signed the claim is refused (dropped at the next PIN tap). An empty answer is trusted only for lowercase B_. A signature
   * that does not hold (`qrSigFor`) is neither: the claim is left to be restored again, never refused or forgotten on it (H6). */
  function qrRestore(key, cid) {
    var c = qrClaimOf(key, cid);
    // (never while its swap is in flight: the mint may not have done it yet, and an empty answer would mark it refused, review H1)
    if (!c || qrSending[cid]) return Promise.resolve(null);
    var row = qrRow(key);
    var mint = String(row.mint || '');
    var outs = c.outs.filter(function (x) { return !x.loaded && !x.filed; });
    if (!outs.every(function (x) { return /^0[23][0-9a-f]{64}$/.test(String(x.B_)); })) return Promise.resolve(null);
    /* (rows of another reader's drop read in a tap where this phone had no wallet for the card's mint: named by its keyset once one is
     * loaded, with no card held, never by another mint's, H7; only on that road, so no request is added to the usual one) */
    if (outs.some(function (x) { return !x.id; })) {
      return qrWalletLoad(mint).then(function () {
        var ks = qrOutputKeyset(c.unit === 'usd' ? 'usd' : 'sat', mint);
        if (!ks) return null;
        var kid = ks.id;
        qrSetClaim(key, cid, function (x) { x.outs.forEach(function (y) { if (!y.id) y.id = kid; }); }, true);
        var c2 = qrClaimOf(key, cid);
        return !c2 || c2.outs.some(function (x) { return !x.loaded && !x.filed && !x.id; }) ? null : qrRestore(key, cid);
      });
    }
    var by = /** @type {Object<string, any>} */ ({});
    return qrAsk(mint + '/v1/restore', 'POST', { outputs: outs.map(function (x) { return { amount: x.amount, id: x.id, B_: x.B_ }; }) }).then(function (j) {
      var got = (j && j.outputs) || [], sigs = (j && (j.signatures || j.promises)) || [];
      // (the answer's outputs name which B_ each signature is for, nothing more: their amount and keyset are the mint's echo of this request)
      got.forEach(function (o, i) { if (o && sigs[i]) by[String(o.B_).toLowerCase()] = sigs[i]; });
      /* (another reader's drop: a signature in a keyset this phone has not the keys of (retired, or new since its wallet loaded) has that
       * keyset asked of the mint by its id first, then judged, review of b32/ext2-qrnotes F3; nothing asked where every key is here) */
      if (!c.foreign) return null;
      var want = false;
      Object.keys(by).forEach(function (B) {
        var sg = by[B];
        if (!sg || !sg.id || !(satsOf(sg.amount) > 0)) return;
        if (qrKeyOf(c.unit === 'usd' ? 'usd' : 'sat', mint)(String(sg.id).toLowerCase(), satsOf(sg.amount)) === null) want = true;
      });
      return want ? qrKeysFetch(mint, {}).then(null, function () { return 0; }) : null;
    }).then(function () {
      var held = c.outs.map(function (x) { return (!x.loaded && !x.filed && by[x.B_]) ? qrSigFor(x, by[x.B_], c, mint) : null; });
      var bad = c.outs.filter(function (x, k) { return !x.loaded && !x.filed && by[x.B_] && !held[k]; }).length;
      if (bad) console.warn('[foxy] card: ' + bad + ' signature(s) of a pickup’s restore did not hold; not used, asked again later');
      var any = held.some(Boolean);
      qrSetClaim(key, cid, function (x) {
        var was = Array.isArray(x.sigs) ? x.sigs : [];
        // (a signature kept before that holds stays; one that came now and holds takes its place; none is taken from the echo)
        x.sigs = x.outs.map(function (y, k) { return held[k] ? held[k].sig : (qrSigShape(was[k]) ? was[k] : null); });
        x.outs.forEach(function (y, k) { var h = held[k]; if (!h) return; y.amount = h.amount; y.id = h.id; if (!y.K && h.K) y.K = h.K; });
        if (c.foreign && !x.unit) x.unit = c.unit;
        x.restoredAt = Date.now();
        x.unproved = bad > 0 ? Date.now() : 0;
        /* (a restore answers for the state the claim was in when it was asked: one dropped or forgotten meanwhile by a tap is not put back
         * to refused; a signed answer for any of them is kept and the claim goes on, reopened where the card dropped it) */
        if (any) { x.checked = 'signed'; if (x.state !== 'dropped' && x.state !== 'forgotten') x.state = 'swapped'; }
        // (signatures that did not hold: the mint signed something, so nothing is refused or forgotten; restored again later)
        else if (bad) { if (x.state === 'dropped') x.checked = 'unproved'; else if (x.state === 'signed' || x.state === 'sent') x.state = 'restore'; }
        else if (x.state === 'dropped') x.checked = (Date.now() - Number(x.droppedAt || 0) >= QR_FORGET_AFTER_MS) ? (x.inputsPending ? 'pending' : 'unsigned') : 'early';
        else if (x.state === 'signed' || x.state === 'sent' || x.state === 'restore') x.state = 'refused';
        /* (a claim of the till's outputs: nothing of it is on the card to drop or forget there. Refused, it is dropped here at once and
         * checked as any drop is, 10 minutes on (`qrForgetCheck`): forgotten here where the mint signed none of it) */
        if (x.tillOuts && !x.mixed && !any && !bad) {
          if (x.state === 'refused') { x.state = 'dropped'; x.droppedAt = Date.now(); }
          else if (x.state === 'dropped' && x.checked === 'unsigned') x.state = 'forgotten';
        }
      }, true);
      if (any) { qrDepositTaken(key, c); if (c.tillOuts) qrTillFile(key, cid); }
      else if (!bad) qrRefusedCheck(key, c);
      return any ? 'signed' : bad ? 'unproved' : 'unsigned';
    }, function () { return null; });
  }
  // a claim's inputs, marked taken in its deposit (the look then shows the money as on its way to the card)
  function qrDepositTaken(key, c) {
    qrEdit(key, function (r) {
      var d = r.deposits[c.E];
      if (!d) return;
      var ys = {};
      (c.inputs || []).forEach(function (p) { ys[p.Y] = true; });
      d.pieces.forEach(function (p) { if (ys[p.Y]) p.state = 'SPENT'; });
    });
  }
  /* The 10-minute check of every dropped claim (5.7, F-M1): a fresh restore of its rows on a new circuit, and its inputs' states on
   * another, made at least 10 minutes after the drop by this phone's clock. Never forgotten while an input is PENDING. Run with no card
   * held; its verdict is used at the next PIN tap. */
  function qrForgetCheck(key) {
    var row = qrRow(key);
    var due = row.claims.filter(function (c) { return c.state === 'dropped' && Date.now() - Number(c.droppedAt || 0) >= QR_FORGET_AFTER_MS; });
    return due.reduce(function (chain, c) {
      return chain.then(function () {
        var ys = (c.inputs || []).map(function (p) { return p.Y; });
        var inputs = ys.length ? qrAsk(row.mint + '/v1/checkstate', 'POST', { Ys: ys }).then(function (j) {
          // (what the mint says of the inputs is kept on their deposit too: a piece spent is never signed for again, `qrPlan`)
          qrStatesKept(key, c.E, j);
          return ((j && j.states) || []).some(function (x) { return String(x && x.state).toUpperCase() === 'PENDING'; });
        }, function () { return true; }) : Promise.resolve(qrAnyPending(row));
        return inputs.then(function (pending) {
          qrSetClaim(key, c.cid, function (x) { x.inputsPending = !!pending; });
          return qrRestore(key, c.cid);
        });
      });
    }, Promise.resolve(null));
  }
  // the mint's NUT-07 answer written onto a deposit's pieces
  function qrStatesKept(key, E, j) {
    var by = {};
    ((j && j.states) || []).forEach(function (x) { if (x && x.Y) by[String(x.Y).toLowerCase()] = String(x.state || '').toUpperCase(); });
    qrEdit(key, function (r) {
      var d = r.deposits[E];
      if (!d) return;
      d.pieces.forEach(function (p) { if (by[p.Y]) p.state = by[p.Y]; });
      d.checkedAt = Date.now();
    });
  }
  /* A claim the mint refused (nothing signed for its outputs): its inputs asked of the mint once the card is let go, so a piece already
   * spent (another reader took it, or its payer's double) is marked so and never signed for again by "Tap to sign", which asks the mint
   * nothing before the card signs (the keeper, 2026-12-03); a piece the mint never took stays to be claimed again. */
  function qrRefusedCheck(key, c) {
    var row = qrRow(key);
    var ys = (c.inputs || []).map(function (p) { return p.Y; });
    if (!ys.length || !row.mint) return Promise.resolve(null);
    var p = qrAsk(row.mint + '/v1/checkstate', 'POST', { Ys: ys }).then(function (j) { qrStatesKept(key, c.E, j); return null; }, function () { return null; });
    qrWork(p);
    return p;
  }
  // a phone that cannot name a dropped claim's inputs: any PENDING piece of any deposit it sees for the card blocks every forget
  function qrAnyPending(row) {
    return Object.keys(row.deposits).some(function (E) { return row.deposits[E].pieces.some(function (p) { return p.state === 'PENDING'; }); });
  }

  /* ---- the pieces onto the card (5.5): any tap, no PIN ------------------------------------------------------------------------ */

  /* The owed rows of a claim swapped (or restored) here go on: largest first, KEYSET_KEYS P1 = 3 where a row's key is not shown, then
   * LOAD_CHANGE P1 = 08 + i with the mint's C_, K, e and s; as many as a tap holds (6), the rest at the next tap. */
  /* `rowsRead`: the card's rows as this tap has read them already (an array, or a promise of one), shared by every claim loaded in the tap
   * (b32 review LOW-4: the pages read once a tap, not once a claim). Rows a claim loads stay listed for the next claim, which matches none
   * of them: each claim's rows are its own by B_, and what it has loaded is marked on the claim. */
  function qrLoadRows(t, card, c, out, rowsRead) {
    var sigs = c.sigs || [];
    /* (card 3.3 candidate 13: the rows are read under the PIN alone, CLAIM_READ P1 = 1, HIGH-4; the owed rows, ROW_OWED in the state byte,
     * each this claim's by its B_, whatever row of the card holds it: D268) */
    return Promise.resolve(rowsRead || qrRowPages(t)).then(function (all) { return all.filter(function (r) { return r.owed; }); }).then(function (rows) {
      // (a signature kept without a DLEQ that can be used is no signature: its row is left, and the claim restored again once the card is let go, H6)
      qrUnprovedSoon(card.key, c);
      rows = rows.filter(function (r) { var k = qrOutOfB(c, r.B_), o = c.outs[k]; return o && !o.loaded && qrSigShape(sigs[k]); }).sort(function (a, b) { return b.amount - a.amount; }).slice(0, QR_LOADS_TAP);
      return rows.reduce(function (chain, r) {
        return chain.then(function () {
          var at = qrOutOfB(c, r.B_);
          var sig = sigs[at];
          var K = String(r.K).toLowerCase();
          var show = r.shown ? Promise.resolve(true) : (function () {
            // (the card's mint's keys, never the connected wallet's where this phone is at another mint, H7)
            var set = /** @type {any} */ (QR_TESTS && FoxyWallet._qrMintKeys ? qrTestSet(c.outs[at].id) : cardKeysetTeach(qrWalletOf(qrRow(card.key).mint) || wallet, r.keyset, c.unit));
            var path = set ? cardKeyPath(set, r.amount, K) : '';
            if (!path) return Promise.resolve(false);
            return t.ask(cardCommand(CARD_INS.keysetKeys, 3, cardByte(QR_ROW_AT + r.i) + path)).then(function (x) { return x.sw === '9000'; });
          }());
          return show.then(function (ok) {
            if (!ok) return null;
            var data = qrE65(String(sig.C_).toLowerCase()) + qrE65(K) + String(sig.dleq.e).toLowerCase() + String(sig.dleq.s).toLowerCase();
            return t.ask(cardCommand(CARD_INS.loadChange, QR_ROW_AT + r.i, data, 83, CARD_LOAD_KEYED)).then(function (x) {
              if (x.sw === '9000' || x.sw === '6a94' || x.sw === '6a88') {
                if (x.sw === '9000') out.loaded += 1;
                qrSetClaim(card.key, c.cid, function (y) { var k = qrOutOfB(y, r.B_); if (y.outs[k]) y.outs[k].loaded = true; qrClaimSettle(y); });
              }
              return null;
            });
          });
        });
      }, Promise.resolve(null));
    });
  }
  /* A swapped claim with an output of the card's own, not on it, whose kept signature cannot be used (none, or none with a DLEQ, H6):
   * restored once the card is let go, once a tap at most; nothing where every output has one that can (the usual case: no request). */
  var qrUnprovedAsked = /** @type {Object<string, boolean>} */ ({});
  function qrUnprovedSoon(key, c) {
    var sigs = c.sigs || [];
    // (a claim of the till's outputs alone has its own road for those, `qrTillRetry`)
    if (c.tillOuts && !c.mixed) return;
    if (qrUnprovedAsked[c.cid] || !c.outs.some(function (o, k) { return o && !o.till && !o.loaded && !o.filed && !qrSigShape(sigs[k]); })) return;
    qrUnprovedAsked[c.cid] = true;
    var cid = c.cid;
    qrWork(cardWhenFree(function () { return qrRestore(key, cid); }).then(null, function () { return null; }).then(function (r) { delete qrUnprovedAsked[cid]; return r; }));
  }
  /* "Tap to load" (the keeper, 2026-12-03), with the PIN given in this tap: the fast load (D262, card 3.3) of each swapped claim's rows.
   * Each owed row's nonce_i and r_i (CLAIM_READ P1 = 04, three a page from row P2), the card's keys for the claim's date (GROUP_KEYS), the
   * row's secret rebuilt and held to its B_ (B_ = hash_to_curve(secret) + r·G), the mint's DLEQ proof checked for that B_ and K, C = C_ − r·K
   * worked out here, and LOAD_CHANGE P2 = 12 with C ‖ e ‖ s ‖ tag (D267, `cardFastTag`): no curve arithmetic on the card. A card that does not answer P1 = 04 (or a row
   * that does not hold) is loaded as "Finish adding" loads it (`qrLoadRows`). Resolves { loaded, left, added (by unit), fast }. */
  function qrLoadFastTap(self, link, o) {
    var opts = o || {};
    var t = cardTalk(link);
    var out = /** @type {any} */ ({ loaded: 0, left: 0, added: { sat: 0, usd: 0 }, fast: 0 });
    var card = /** @type {any} */ (null);
    var pinHex = opts.pin ? cardPinHex(opts.pin) : '';
    var sumLoaded = qrCardLoaded;
    return cardLook(link, { pinFirst: pinHex, only: opts.only || '' }).then(function (c) {
      card = c;
      if (opts.only && card.key !== opts.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was done to it.');
      return cardVerify(t, card, pinHex);
    }).then(function () {
      card.pinGiven = !!pinHex;
      // (change the card is owed, signed by the mint since "Tap to search" noted its openings: on first, by the fast load)
      return cardPickupTap(t, card).then(function (got) {
        if (got && got.amount > 0) { out.change = cardGot(got.unit || 'sat', got.amount); out.added[got.unit === 'usd' ? 'usd' : 'sat'] += got.amount; out.loaded += (got.pieces || []).length; }
      });
    }).then(function () {
      var mine = qrRow(card.key).claims.filter(function (x) { return x.state === 'swapped'; });
      /* (b32 review LOW-4: the card's pages read once in the tap and shared by every claim, the fast load's P1 = 04 and the slow load's
       * P1 = 01 alike: two swapped claims no longer page the card twice) */
      var shared = { fast: null, slow: null };
      return mine.reduce(function (chain, x) {
        return chain.then(function () {
          var before = sumLoaded(x);
          return qrFastLoad(t, card, x, out, shared).then(function () {
            var y = qrClaimOf(card.key, x.cid);
            if (y && y.state === 'swapped' && !qrCardDone(y)) return qrLoadRows(t, card, y, out, shared.slow || (shared.slow = qrRowPages(t)));
            return null;
          }).then(function () {
            var z = qrClaimOf(card.key, x.cid);
            if (z) out.added[z.unit === 'usd' ? 'usd' : 'sat'] += sumLoaded(z) - before;
          });
        });
      }, Promise.resolve(null));
    }).then(function () {
      /* (the till's pickups, D267: its pieces with their proofs by the fast PIN load, as GET CHANGE's "Tap to load" puts them on, as many
       * rows as one tap holds by GET CHANGE's rule (`cardFillTapCap`), the rest at the next "Tap to load") */
      var mine = qrTillRows(card.key);
      if (!mine.length) return null;
      var cap = cardFillTapCap(card), ids = [], n = 0;
      mine.forEach(function (r) {
        var k = 0;
        try { k = ((FoxyWallet.tokenInfo(r.token) || {}).proofs || []).length; } catch (e) { k = 1; }
        if (!ids.length || (ids.length === mine.indexOf(r) && n + k <= cap)) { ids.push(r.id); n += k; }
      });
      card.fastPlain = true;
      return cardWriteOwed(t, card, opts.progress, ids).then(function (w) {
        qrWriteLeft(card, ids, w);
        out.loaded += Number(w.written) || 0;
        out.proved = (out.proved || 0) + (Number(w.written) || 0);
        [{ unit: w.unit, amount: w.amount }].concat(w.also || []).forEach(function (x) { if (x && x.amount > 0) out.added[x.unit === 'usd' ? 'usd' : 'sat'] += x.amount; });
      });
    }).then(function () {
      // (in each unit, `leftBy`, for FINISH's figure; `left` the two added, for whether anything is, M5)
      out.leftBy = qrOwedBy(card.key);
      out.left = out.leftBy.sat + out.leftBy.usd;
      return out;
    });
  }
  // (`shared`: { fast } the tap's one read of the pages, kept for the next claim of the tap, b32 review LOW-4)
  function qrFastLoad(t, card, c, out, shared) {
    var sigs = c.sigs || [];
    var rows = [];
    var page = function (from) {
      if (from > 31) return Promise.resolve(null);
      return t.ask(cardCommand(QR_INS.read, 4, '', 0, from)).then(function (r) {
        if (r.sw !== '9000') return null;
        var h = String(r.data || '').toLowerCase(), got = 0, last = from;
        for (var at = 0; at + 130 <= h.length; at += 130) { var i = parseInt(h.substr(at, 2), 16); rows.push({ i: i, nonce: h.substr(at + 2, 64), r: h.substr(at + 66, 64) }); got += 1; last = i; }
        return got === 3 ? page(last + 1) : null;
      });
    };
    var read = shared && shared.fast ? shared.fast : page(0).then(function () { return rows; });
    if (shared && !shared.fast) shared.fast = read;
    return read.then(function (got) {
      rows = got.map(function (x) { return { i: x.i, nonce: x.nonce, r: x.r }; });
      /* (D268: a row's number is not its claim's output j, and P1 = 04 names no j: each row's B_ is rebuilt from the card's own nonce and
       * r, and names the output it is, or none of this claim's) */
      qrUnprovedSoon(card.key, c);
      if (!rows.length || !c.outs.some(function (o, k) { return o && !o.till && !o.loaded && qrSigShape(sigs[k]); })) return null;
      var D = Number(c.D) || 0;
      return cardGroupKeys(t, card, D, true).then(function (keys) {
        // (each row's C worked out here, then put on two a command: the fast load of several, `cardFastMany`, candidate 5)
        var ins = [], of = [];
        rows.forEach(function (row) {
          var C = '', o = null, sg = null;
          try {
            var secret = cardSecret(row.nonce, keys.key, D, keys.refund, card.info && card.info.format);
            var Y = qrY(secret);
            var rr = BigInt('0x' + row.r) % qrN;
            var k = qrOutOfB(c, qrC(qrPt(Y).add(qrMulG(rr))));
            o = c.outs[k]; sg = sigs[k];
            if (!o || o.loaded || !qrSigShape(sg)) return;
            row.B_ = o.B_;
            var K = String(o.K || qrMintKey(o.id, o.amount, c.unit, qrRow(card.key).mint)).toLowerCase();
            C = qrC(qrPt(String(sg.C_).toLowerCase()).subtract(qrPt(K).multiply(rr)));
            if (!sg.dleq || !qrDleqOk(Y, C, K, rr, sg.dleq.e, sg.dleq.s)) return;
          } catch (e) { return; }
          var e1 = String(sg.dleq.e).toLowerCase(), s1 = String(sg.dleq.s).toLowerCase();
          // (D267: the entry's tag, `cardFastTag`, of the row's own r as the card gave it)
          ins.push({ n: QR_ROW_AT + row.i, data: C + e1 + s1 + cardFastTag(row.r, C, e1, s1), piece: null });
          of.push(row);
        });
        if (!ins.length) return null;
        // (each row marked as its command comes back: a card lifted part way leaves the rows before it loaded)
        return cardFastMany(t, ins, function (j, x) {
          if (!x) return;
          if (!x.gone) { out.loaded += 1; out.fast += 1; }
          var row = of[j];
          qrSetClaim(card.key, c.cid, function (y) {
            var k = qrOutOfB(y, row.B_);
            if (y.outs[k]) y.outs[k].loaded = true;
            qrClaimSettle(y);
          });
        }).then(function () { return null; });
      });
    });
  }

  /* ---- a convert's mint, after the tap (5.4) -------------------------------------------------------------------------------------- */

  /* The NUT-20 mint of a convert just signed, with no card held: its signatures unblinded with ρ_j (from the deposit's s) and held to
   * DLEQ; the pieces filed as a P deposit of the quote's E, claimed at the next tap with the PIN (the same visit). 11003 or 20002: restored
   * by B_ (with the same B_ the restore gives the pieces). */
  function qrMintSoon(key, quote) {
    var p = cardWhenFree(function () { return qrMint(key, quote); }).then(null, function () { return null; });
    qrWork(p);
    return p;
  }
  function qrMint(key, quote) {
    var row = qrRow(key);
    var cv = row.converts.filter(function (x) { return x.quote === quote; })[0];
    var q = row.quotes[quote];
    if (!cv || !q || cv.state !== 'signed') return Promise.resolve(null);
    // (the card's mint's keys made ready first where the phone is at another, H8: never while a card is held)
    return qrWalletLoad(row.mint).then(function () { return qrMintNow(key, quote, row, cv, q); });
  }
  function qrMintNow(key, quote, row, cv, q) {
    var outputs = cv.outs.map(function (x) { return { amount: x.amount, id: x.id, B_: x.B_ }; });
    var file = function (sigs) {
      var keys = qrFromS(q.s, row.W);
      var keyOf = qrKeyOf(cv.unit, row.mint);
      var pieces = [];
      sigs.forEach(function (sg, j) {
        if (!sg || !cv.outs[j]) return;
        var K = keyOf(cv.outs[j].id, cv.outs[j].amount);
        if (!K) return;
        var rho = qrRhoJ(q.s, j);
        var C = qrC(qrPt(sg.C_).subtract(qrPt(K).multiply(rho)));
        var nonce = qrNonceJ(q.s, j);
        var secret = qrDepSecret(nonce, keys.Kp, cv.L, cv.R);
        var Y = qrY(secret);
        if (!sg.dleq || !qrDleqOk(Y, C, K, rho, sg.dleq.e, sg.dleq.s)) return;
        pieces.push({ j: j, id: cv.outs[j].id, a: cv.outs[j].amount, C: C, Y: Y, secret: secret, nonce: nonce, state: 'UNSPENT' });
      });
      // (nothing signed in hand: the convert stays signed, and is asked again after the card's next read, review M1)
      if (!pieces.length) { qrEdit(key, function (r) { r.converts.forEach(function (x) { if (x.quote === quote) { x.tried = Date.now(); x.tries = (Number(x.tries) || 0) + 1; } }); }); return 0; }
      qrEdit(key, function (r) {
        r.deposits[cv.E] = r.deposits[cv.E] || { E: cv.E, s: q.s, Kp: keys.Kp, unit: cv.unit, L: cv.L, R: cv.R, quote: quote, pieces: [], seenAt: Date.now(), converted: true };
        var d = r.deposits[cv.E];
        pieces.forEach(function (p) { if (!d.pieces.some(function (x) { return x.Y === p.Y; })) d.pieces.push(p); });
        /* (minted only once every output is held to its proof: one the mint's answer did not prove is asked again by its B_ at the next read,
         * its convert kept signed; the quote is the mint's issued either way, so no second convert is made for it, M6) */
        var whole = cv.outs.every(function (o, j) { var n = qrNonceJ(q.s, j); return d.pieces.some(function (x) { return x.j === j && x.nonce === n; }); });
        r.converts.forEach(function (x) { if (x.quote === quote) { if (whole) x.state = 'minted'; else { x.tried = Date.now(); x.tries = (Number(x.tries) || 0) + 1; } } });
        if (r.quotes[quote]) { r.quotes[quote].state = 'ISSUED'; r.quotes[quote].covered = true; }
      }, true);
      return pieces.length;
    };
    return withTimeout(FoxyWallet.nativeRequest({ endpoint: row.mint + '/v1/mint/bolt11', method: 'POST', headers: { 'Content-Type': 'application/json' },
                                                   requestBody: { quote: quote, outputs: outputs, signature: cv.sig }, foxyCircuit: newCircuitLabel() }), QR_SWAP_WAIT_MS, 'a payment waiting, minted')
      .then(function (j) { return file((j && (j.signatures || j.promises)) || []); }, function () {
        return qrAsk(row.mint + '/v1/restore', 'POST', { outputs: outputs }).then(function (j) {
          var got = (j && j.outputs) || [], sigs = (j && (j.signatures || j.promises)) || [], by = {};
          got.forEach(function (o, i) { if (o && sigs[i]) by[String(o.B_).toLowerCase()] = sigs[i]; });
          return file(outputs.map(function (o) { return by[o.B_] || null; }));
        }, function () { return 0; });
      });
  }

  /* ---- after a set-up (KEEPER-DECISIONS 7), and the give-away -------------------------------------------------------------------- */

  /* Right after SET_CARD succeeds on a card of 3.3: its mailbox looked in at once (this phone's first look of it), and the app told what
   * waits (`_onCardQrWaiting`, `setUp: true`) so MONEY FOUND comes up: ADD NOW is one held tap with the new PIN, which also gives the
   * holder's yes to a currency the card has never held. Resolves what waits. */
  /* A brand-new card's first set-up tap read its printed keys with no PIN (`cardLook`): its mailbox is looked in now, once the card is let
   * go, while the holder types the PIN, and kept for `qrAfterSetUp`, which then has MONEY FOUND at once (the keeper, 2026-12-03). Started
   * once a card; a set-up given up leaves it to be dropped at the next. */
  var qrEarly = /** @type {Object<string, Promise<any>|undefined>} */ ({});
  // (the early look over: the set-up + sign tap signs in the same tap only then, `qrSetUpSign`)
  var qrEarlyDone = /** @type {Object<string, boolean>} */ ({});
  function qrEarlyLook(key, mint) {
    var row = qrRow(key);
    if (!row.V || qrEarly[key]) return;
    if (mint && !row.mint) qrEdit(key, function (r) { r.mint = mint; });
    var p = cardWhenFree(function () { return qrLook(key, row.firstDone ? 'routine' : 'first', { tap: true }); }).then(null, function () { return null; })
      .then(function (w) { qrEarlyDone[key] = true; return w; });
    qrEarly[key] = p;
    qrWork(p);
  }
  /* The simple card's first visit (the keeper, 2026-12-03): tap 1 read V with no PIN and started the search (`qrEarlyLook`); tap 2, this,
   * finishes the set-up and, in the same hold, gives the PIN it was set up with, opens what the search found and signs the claim over
   * the till's outputs (`qrTap` with `tillOnly`); the swap goes with no card held, never waited on in this tap; tap 3 is "Tap to load".
   * Only where the search is over and found something: otherwise, or for a deposit that needs the card's own outputs, the set-up alone,
   * and `needSign` asks for a normal "Tap to sign" after. Resolves { signed, claimed, loadsFound, needSign, held }. */
  function qrSetUpSign(self, link, card, pin, t0) {
    var key = card && card.key;
    var res = /** @type {any} */ ({ signed: false, needSign: false });
    if (!key || !pin) return Promise.resolve(res);
    var row = qrRow(key);
    if (!row.V || !qrCardHas(card.info)) return Promise.resolve(res);
    if (!qrEarlyDone[key]) { res.needSign = !!qrEarly[key]; res.why = 'search'; return Promise.resolve(res); }
    var w = qrWaiting(key);
    if (!w.any) return Promise.resolve(res);
    return qrTap(self, link, { pin: pin, only: key, add: true, till: true, tillOnly: true }).then(function (r) {
      res.claimed = r.claimed || null; res.cid = r.cid || ''; res.loadsFound = r.loadsFound || null;
      res.signed = !!(r.claimed || (r.loadsFound && r.loadsFound.amount > 0));
      res.needSign = !!r.needSign || (!res.signed && qrWaiting(key).any);
      res.held = Date.now() - t0;
      return res;
    }, function (e) {
      if (e && e.card === 'gone') throw e;
      console.warn('[foxy] card: set up; the sign in the same tap did not go: ' + ((e && e.message) || e) + '; a "Tap to sign" after');
      res.needSign = true; res.held = Date.now() - t0;
      return res;
    });
  }
  function qrAfterSetUp(key, mint) {
    var row = qrRow(key);
    if (!row.V) return Promise.resolve(qrWaiting(key));
    if (mint) qrEdit(key, function (r) { r.mint = mint; });
    delete qrTold[key];
    var early = qrEarly[key];
    delete qrEarly[key];
    var look = early ? early.then(function (w) { return w || qrWaiting(key); }) : qrLook(key, row.firstDone ? 'routine' : 'first', { tap: true });
    return look.then(function (w) {
      if (w.any && typeof FoxyWallet._onCardQrWaiting === 'function') {
        try { FoxyWallet._onCardQrWaiting(Object.assign({ card: key, setUp: true }, w)); } catch (e) {}
      }
      return w;
    });
  }
  /* A card given away from this phone (a reset, a hand-over): its viewing key wiped, and everything filed for it let go but the claims
   * not settled (their pieces may still come back). */
  function qrGivenAway(key) {
    return qrWipe(key).then(function () {
      qrEdit(key, function (r) {
        r.deposits = {}; r.quotes = {}; r.queue = []; r.seen = []; r.tried = []; r.days = {}; r.firstDone = false;
        /* (outside review of Build 31, H10: the L notes' entries, their pieces' hashes and the mailbox rows let go are the last holder's
         * too; `converts` kept: one the card signed is a mint request still to be sent, money on its way) */
        r.loads = {}; r.ly = []; r.mbJunk = [];
        qrMemDropAll(key);
        var held = qrHeldKept(r.claims);
        qrHeldDropped(r, r.claims.filter(function (c) { return (c.state === 'done' || c.state === 'forgotten') && held.indexOf(c) < 0; }));
        r.claims = r.claims.filter(function (c) { return (c.state !== 'done' && c.state !== 'forgotten') || held.indexOf(c) >= 0; });
      });
      delete qrTold[key]; delete qrEarly[key]; delete qrEarlyDone[key];
      return true;
    });
  }

  /* After a read (the card let go, its payment over): the card's pickups settled with the mint (a swap whose answer was lost or that
   * was never sent, restored; a dropped claim's 10-minute check), then, on the card's own phone (v here) alone, its mailbox looked in
   * where the last look is an hour old. A till (no v) never looks on its own: only when the holder asks, PICKUP MONEY (the keeper,
   * 2026-12-03), and right after a set-up (decision 7). Never while a card is held. */
  var QR_READ_LOOK_MS = { viewer: 3600000 };
  /* A convert asked again after a read: the first time at once, then after a minute doubling to a day, so a mint that never proves an
   * output is not asked at every read (review of b32/ext2-qrpay R6) */
  function qrConvertDue(cv) {
    var n = Number(cv.tries) || 0;
    if (n <= 1 || !cv.tried) return true;
    return Date.now() - Number(cv.tried) >= Math.min(QR_TILL_SLOW_MS, 60000 * Math.pow(2, Math.min(12, n - 2)));
  }
  function qrAfterRead(key) {
    var row = qrRow(key);
    if (!row.V || !row.mint) return;
    var settle = row.claims.filter(function (c) { return !qrSending[c.cid] && ((c.state === 'signed' && !qrMaySend(c, QR_START_MOST_MS)) || c.state === 'sent' || c.state === 'restore'); })
      .reduce(function (chain, c) { return chain.then(function () { return qrRestore(key, c.cid); }); }, Promise.resolve(null));
    // (and a convert whose mint answer was lost and whose restore failed: asked again, review M1)
    var settled = settle.then(function () {
      return qrRow(key).converts.filter(function (cv) { return cv.state === 'signed' && qrConvertDue(cv); }).reduce(function (chain, cv) {
        // (by `cardWhenFree`, as `qrMintSoon`: never while a newer tap holds a card, M6)
        return chain.then(function () { return cardWhenFree(function () { return qrMint(key, cv.quote); }).then(null, function () { return null; }); });
      }, Promise.resolve(null));
    });
    var p = settled.then(function () { return qrForgetCheck(key); }).then(function () {
      if (!row.viewer || Date.now() - Number(row.lookAt || 0) < QR_READ_LOOK_MS.viewer) return null;
      return qrLook(key, '', {});
    }).then(null, function () { return null; });
    qrWork(p);
  }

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
  var QR_INPUTS_MOST = 16, QR_INPUTS_SLOW = 14, QR_OUTPUTS_MOST = 8, QR_CONVERT_OUTS = 10, QR_CONVERT_LONG = 16, QR_OPENS_TAP = 8;
  var QR_KA_TAP = 16, QR_CHANGE_FREE = 8, QR_LOADS_TAP = 6;
  var QR_FIRST_DAYS = 31, QR_FIRST_SOON = 16, QR_TILL_DAYS = 14, QR_TILL_LATE = [29, 30, 31];
  var QR_BOX_MOST = 512 * 1024, QR_LOOK_MOST = 2 * 1024 * 1024, QR_TILL_BOX_MOST = 128 * 1024, QR_PAGE = 500;
  var QR_QUOTES_LOOK = 32;
  // the waits between requests (ms): a routine or first look 1 to 8 s, a tap-time ask 0.5 to 2 s; a deposit's check 2 to 20 s
  var QR_GAP = { look: [1000, 8000], tap: [500, 2000], check: [2000, 20000], swap: [2000, 30000] };

  function qrNowS() { return Math.floor(Date.now() / 1000); }
  function qrMono() { try { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0; } catch (e) { return 0; } }
  function qrRand(lo, hi) {
    var b = new Uint32Array(1);
    (window.crypto || window.msCrypto).getRandomValues(b);
    return lo + Math.floor((b[0] / 4294967296) * (hi - lo + 1));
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
    ['days', 'deposits', 'quotes', 'opened', 'outer'].forEach(function (k) { if (!r[k] || typeof r[k] !== 'object') r[k] = {}; });
    ['queue', 'claims', 'junk', 'converts'].forEach(function (k) { if (!Array.isArray(r[k])) r[k] = []; });
    return r;
  }
  function qrRow(key) { return qrRowOf(qrAll(), key); }
  // a change to one card's row, written back; `must`: a write money rests on (a claim before its swap), refused loudly
  function qrEdit(key, fn, must) {
    var all = qrAll();
    var row = qrRowOf(all, key);
    var out = fn(row);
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
      if (card.qrKeys) qrKeysNote(card.key, card.qrKeys, (card.record && card.record.mint) || '');
      return null;
    });
  }
  // the keys a read gave, kept with the card's row (`lastCardRead`)
  function qrKeysNote(cardKey, keys, mint) {
    if (!cardKey || !keys) return;
    var row = qrRow(cardKey);
    if (row.W === keys.W && row.V === keys.V && (!mint || row.mint === mint)) return;
    qrEdit(cardKey, function (r) {
      // (other printed keys under the same card key: what was filed for the old ones is let go, claims not settled kept)
      if (r.V && r.V !== keys.V) {
        r.deposits = {}; r.quotes = {}; r.queue = []; r.opened = {}; r.outer = {}; r.days = {}; r.firstDone = false; r.viewer = false;
        r.claims = r.claims.filter(function (c) { return c.state !== 'done' && c.state !== 'forgotten'; });
      }
      r.W = keys.W; r.V = keys.V;
      if (mint) r.mint = mint;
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
    // (the phone asks its relays one after another on the box's one circuit, each up to 20 s: four of them and a margin, 130 s for the whole ask)
    return bridgeAsk('qrBoxAsk', { box: box, since: since, untils: untils, limit: QR_PAGE, most: most }, 130000).then(function (t) {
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
  function qrReadDay(key, day, cap, kind) {
    var row = qrRow(key);
    var V = row.V;
    var bx = qrBoxOf(V, day);
    var start = day * QR_DAY, nowS = qrNowS();
    var st = (row.days[day] && typeof row.days[day] === 'object') ? row.days[day] : { done: false, hidden: false, at: 0, cur: [] };
    // `since` for new notes from this phone's own clock: its last look at this box less an hour, never an event's time
    var since = Math.max(start - 3600, st.done && st.at ? st.at - 3600 : start - 3600);
    var top = Math.min(start + QR_DAY + 3600, nowS + 900);
    var events = {}, bytes = 0, rounds = 0;
    // (a day read to its end before is read again from `since`, every relay's cursor begun again: only what came since is new)
    var cur = (!st.done && Array.isArray(st.cur)) ? st.cur.slice() : [];
    st.done = false;
    var step = function () {
      rounds += 1;
      var untils = cur.map(function (c) { return (c && Number(c.until) > 0) ? Number(c.until) : null; });
      return qrBoxAsk(bx.box, since, untils.length ? untils : [null], Math.max(1, cap - bytes)).then(function (got) {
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
            var size = 0;
            try { size = JSON.stringify(ev).length; } catch (e) { size = 0; }
            var id = qrEventId(ev);
            if (!id || events[id]) return;
            if (bytes + size > cap) return;
            bytes += size;
            events[id] = ev;
          });
          if (!r.ok || !moved) { cur[i] = cur[i] || null; return; }
          if (r.full && r.events.length) {
            if (oneSecond) {
              // an overfull second: marked, not stepped over; asked alone again at later looks
              st.hidden = true;
              cur[i] = { until: oldest };
              return;
            }
            // the cursor only moves forward (down): never back up
            var next = oldest;
            if (!(next < was)) return;
            cur[i] = { until: next };
            more = true;
          } else cur[i] = { until: since, done: true };
        });
        var allDone = got.relays.length > 0 && cur.length >= got.relays.length && cur.every(function (c) { return c && c.done; });
        if (more && bytes < cap && rounds < 64) return qrSleep(kind === 'till' ? 0 : qrGapMs('tap')).then(step);
        st.cur = allDone ? [] : cur;
        st.done = allDone;
        st.at = nowS;
        return null;
      });
    };
    return step().then(function () {
      qrEdit(key, function (r) { r.days[day] = st; });
      return { events: events, bytes: bytes, done: st.done, box: bx };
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
    var run = qrV(key).then(function (v) {
      if (k !== 'till' && !v && !row.firstDone) k = 'till';
      if (v) qrFileQueued(key, v);
      var days = qrDays(row, k);
      var total = 0;
      var boxCap = k === 'till' ? QR_TILL_BOX_MOST : QR_BOX_MOST;
      var one = function (day) {
        if (total >= QR_LOOK_MOST) return Promise.resolve(null);
        return qrReadDay(key, day, Math.min(boxCap, QR_LOOK_MOST - total), k).then(function (got) {
          total += got.bytes;
          qrIngest(key, day, got, v);
          return null;
        });
      };
      var all;
      if (k === 'till') all = Promise.all(days.map(one));
      else all = days.reduce(function (chain, d, i) {
        return chain.then(function () { return i ? qrSleep(qrGapMs(o.tap ? 'tap' : 'look')) : null; }).then(function () { return one(d); });
      }, Promise.resolve(null));
      return all.then(function () {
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

  // the mint's key for an amount in a keyset of the card's mint, of `unit`: '' for none (`_qrMintKeys`: a test's mint)
  function qrKeyOf(unit) {
    return function (id, amount) {
      var hook = QR_TESTS && FoxyWallet._qrMintKeys;
      if (hook) { var k0 = hook[String(id).toLowerCase()]; return k0 && (!k0.unit || k0.unit === unit) ? String(k0.keys[String(amount)] || '') : ''; }
      try {
        var ks = keysetFor(wallet, String(id));
        if (!ks || !ks.keys || String(ks.unit || 'sat').toLowerCase() !== unit) return '';
        return String(ks.keys[String(amount)] || '').toLowerCase();
      } catch (e) { return ''; }
    };
  }
  // the card's mint, as its record names it (kept from a read), and the notes' mint held to it
  function qrMintOk(row, mint) { return !!row.mint && canonicalMint(String(mint)) === canonicalMint(String(row.mint)); }

  /* Events of one day's box into the card's row: a viewer opens each with v and files the deposit; a till queues each E it has not seen
   * (first-seen order, ties by its keyed hash) and keeps the sealed inner layers for the PIN tap that opens them. */
  function qrIngest(key, day, got, v) {
    var ids = Object.keys(got.events);
    if (!ids.length) return;
    qrEdit(key, function (row) {
      var secret = qrAll().secret;
      var fresh = [];
      ids.forEach(function (id) {
        var ev = got.events[id];
        var outer = /** @type {any} */ (qrOuterOpen(ev, got.box.box, got.box.b));
        if (!outer) return;
        if (v) {
          var s = qrSOf(v, outer.E);
          qrFile(row, outer, s, day);
          row.opened[outer.E] = 1;
          return;
        }
        // a till: no card key agreement is ever spent on a note under 20 bits of work; all work of 20 bits or more counts as equal
        if (outer.bits < QR_POW_BITS) return;
        var list = row.outer[outer.E] = row.outer[outer.E] || [];
        if (list.some(function (x) { return x.id === outer.id; })) return;
        if (list.length < 16) list.push({ id: outer.id, n: outer.n, c: outer.c, day: day });
        if (row.opened[outer.E] || row.queue.some(function (q) { return q.E === outer.E; }) || fresh.some(function (q) { return q.E === outer.E; })) return;
        fresh.push({ E: outer.E, first: outer.id, rank: qrHex(qrH(qrBytes(secret), qrBytes(outer.id))) });
      });
      fresh.sort(function (a, b) { return a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0; });
      row.queue = row.queue.concat(fresh.map(function (q) { return { E: q.E, first: q.first, at: Date.now() }; })).slice(-512);
    });
  }

  /* Notes a look queued before this phone had v (a till's look, or the look right after a set-up), opened with v now: no card needed.
   * Resolves how many deposits or quotes were filed. */
  function qrFileQueued(key, v) {
    if (!v) return 0;
    return qrEdit(key, function (row) {
      var n = 0;
      Object.keys(row.outer).forEach(function (E) {
        var s = qrSOf(v, E);
        (row.outer[E] || []).forEach(function (x) { if (qrFile(row, { E: E, n: x.n, c: x.c }, s, x.day)) n += 1; });
        row.opened[E] = 1;
      });
      row.outer = {};
      row.queue = [];
      return n;
    });
  }

  /* A note opened with s into the card's row: a P note's pieces rebuilt and checked offline (`qrPiecesOf`), kept by E with its L, R and
   * unit; a Q note's quote kept to be asked of the mint. Junk (a wrong mint, pieces that fail, an L too large) is dropped. */
  function qrFile(row, outer, s, day) {
    var opened = qrInnerOpen(outer, s, day);
    var note = qrNoteOf(opened);
    if (!note || !qrMintOk(row, note.mint)) return false;
    if (note.kind === 'q') {
      if (row.junk.indexOf(note.quote) >= 0) return false;
      if (!row.quotes[note.quote]) row.quotes[note.quote] = { E: outer.E, s: s, unit: note.unit, L: note.L, amount: note.amount, state: '', at: 0 };
      return true;
    }
    var keys = qrFromS(s, row.W);
    var pieces = qrPiecesOf(note, s, keys.Kp, qrKeyOf(note.unit));
    if (!pieces.length) return false;
    var d = row.deposits[outer.E] = row.deposits[outer.E] || { E: outer.E, s: s, Kp: keys.Kp, unit: note.unit, L: note.L, R: note.R, quote: note.quote || '', pieces: [], seenAt: Date.now() };
    if (d.L !== note.L || d.R !== note.R || d.unit !== note.unit) return false;
    pieces.forEach(function (p) {
      if (d.pieces.some(function (x) { return x.Y === p.Y; })) return;
      d.pieces.push({ j: p.j, id: p.id, a: p.a, C: p.C, Y: p.Y, secret: p.secret, nonce: p.nonce, state: '' });
    });
    if (note.quote && row.quotes[note.quote]) row.quotes[note.quote].covered = true;
    return true;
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
      .sort(function (a, b) { return Number(row.quotes[b].L) - Number(row.quotes[a].L); }).slice(0, QR_QUOTES_LOOK);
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
          });
        }, function () { return null; });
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
    var out = { verified: { usd: 0, sat: 0 }, pending: { usd: 0, sat: 0 }, late: { usd: 0, sat: 0 }, may: false, hidden: false, units: /** @type {Array<string>} */ ([]), any: false };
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
    Object.keys(row.days).forEach(function (d) { if (row.days[d] && row.days[d].hidden) out.hidden = true; });
    if (out.hidden) out.may = true;
    // (a till's queue not opened yet: notes seen, nothing known of them)
    if (row.queue.some(function (q) { return !row.opened[q.E]; })) out.may = true;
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
    if (nMost < 1) return null;
    var list = Object.keys(row.deposits).map(function (E) { return row.deposits[E]; }).filter(function (d) {
      return qrClassOf(d.L, now) !== 'window' && d.pieces.some(function (p) { return p.state === 'UNSPENT' && !held[p.Y]; });
    }).sort(function (a, b) { return a.L - b.L; });
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      if (o.unit && d.unit !== o.unit) continue;
      var ks = qrOutputKeyset(d.unit);
      if (!ks) continue;
      var cap = qrOutputCap(card, d.unit);
      var dated = !!(card.record && /^0[23]/.test(String(card.record.refundKey || '')));
      var most = qrInputsMost(dated);
      var avail = d.pieces.filter(function (p) { return p.state === 'UNSPENT' && !held[p.Y]; }).sort(function (a, b) { return b.a - a.a; });
      // a piece above 8 times the day's limit cannot be claimed on this card (it returns to its payer, or waits as late money)
      avail = avail.filter(function (p) { return p.a <= 8 * cap; });
      var take = avail.slice(0, most);
      while (take.length) {
        var sum = take.reduce(function (s, p) { return s + p.a; }, 0);
        var fee = qrFee(take.length, ks.ppk);
        var outs = qrSplit(sum - fee, cap);
        if (sum > fee && outs.length <= nMost) return { E: d.E, deposit: d, inputs: take, outputs: outs, unit: d.unit, keyset: ks.id, fee: fee, cls: qrClassOf(d.L, now) };
        take = take.slice(0, take.length - 1);
      }
    }
    return null;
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
  function qrOutputKeyset(unit) {
    var hook = QR_TESTS && FoxyWallet._qrMintKeys;
    if (hook) {
      var id0 = Object.keys(hook).filter(function (k) { return hook[k].unit === unit && hook[k].active !== false; })[0];
      return id0 ? { id: id0, short: cardShortId(id0), ppk: Number(hook[id0].ppk) || 0, keys: hook[id0].keys } : null;
    }
    try {
      var ids = keysetIdsFor(wallet).filter(function (id) {
        var ks = keysetFor(wallet, id);
        return !!ks && ks.isActive !== false && String(ks.unit || 'sat').toLowerCase() === unit;
      });
      if (!ids.length) return null;
      var ks = keysetFor(wallet, ids[0]);
      var meta = (typeof ks.toMintKeys === 'function' ? ks.toMintKeys() : null) || {};
      return { id: String(ids[0]).toLowerCase(), short: cardShortId(ids[0]), ppk: Number(meta.input_fee_ppk || ks.fee || 0) || 0, keys: ks.keys };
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
    return cardLook(link, {}).then(function (c) {
      card = c;
      if (opts.only && card.key !== opts.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was done to it.');
      if (!qrCardHas(card.info)) throw cardError('qr-none', 'That money can’t go on this card. Nothing was put on it.');
      // (the PIN first: the card gives its printed code's keys and its pickup's counts to the PIN given in this tap alone)
      return cardVerify(t, card, pinHex);
    }).then(function () {
      card.pinGiven = !!pinHex;
      return qrReadKeys(t, card);
    }).then(function () {
      if (!card.qrKeys) throw cardError('qr-none', 'That money can’t go on this card. Nothing was put on it.');
      qrKeysNote(card.key, card.qrKeys);
      qrEdit(card.key, function (r) { r.mint = (card.record && card.record.mint) || r.mint || ''; });
      return qrInfo5(t);
    }).then(function (i5) {
      info5 = i5;
      ka = Math.min(QR_KA_TAP, i5.kaLeft);
      row = qrRow(card.key);
      // 1. v, once, on the card's own phone
      if (row.viewer) return qrV(card.key).then(function (v) { return v ? true : qrTakeV(t, card); });
      return qrTakeV(t, card);
    }).then(function (viewer) {
      out.viewer = !!viewer;
      // (notes queued before v came: filed with it now, and checked once the card is let go)
      if (viewer) out.filed = qrFileQueued(card.key, qrVHeld[card.key]);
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
      if (out.owed) return null;
      // 5. one claim
      row = qrRow(card.key);
      var plan = qrPlan(card, row);
      if (!plan || ka < 2) return null;
      ka -= 2;
      return qrClaimRun(t, card, plan, opts, out);
    }).then(function () {
      // 6. converts, after any claim: at most 2 a tap, of 10 outputs or fewer in an ordinary tap
      return qrConvertTap(t, card, Math.min(2, Math.floor(ka / 2)), opts, out);
    }).then(function () {
      // (notes a till opened in this tap: asked of the mint once the card is let go, so the next tap can claim them)
      if (out.opened > 0 || out.filed > 0) { var k0 = card.key; var p = cardWhenFree(function () { return qrCheck(k0); }).then(function () { qrTell(k0, qrWaiting(k0)); }, function () { return null; }); qrWork(p); }
      return out;
    });
  }

  // the keyset in the card's table and taught, with the holder's say for a currency the card has never held (KEEPER-DECISIONS 3)
  function qrTeach(t, card, keysetId, unit, opts) {
    return t.want(cardCommand(CARD_INS.card, 2, '', 0), 'to give its table of keysets').then(function (d) {
      card.keysets = cardTableOf(d).list;
      var short = cardShortId(keysetId);
      var have = card.keysets.filter(function (e) { return e.keyset === short; })[0];
      if (have && have.keys) return true;
      var set = /** @type {any} */ (QR_TESTS && FoxyWallet._qrMintKeys ? qrTestSet(keysetId) : cardKeysetTeach(wallet, short, unit));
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
      .sort(function (a, b) { return Number(a.amount) - Number(b.amount); });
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
    var ks = /** @type {any} */ (qrOutputKeyset(plan.unit));
    if (!ks) return Promise.reject(cardError('qr-keys', 'That money can’t go on this card. Nothing was put on it.'));
    var outs = [];
    return qrTeach(t, card, ks.id, plan.unit, opts).then(function () {
      var data = qrE65(d.E) + qrHex(qrU32(d.L)) + d.R + qrHex(qrU32(D));
      return t.want(cardCommand(QR_INS.begin, 1, data, 0x21), 'to begin a pickup');
    }).then(function (Kp) {
      if (String(Kp).toLowerCase() !== d.Kp) throw cardError('qr-not-this-card', 'That money can’t go on this card. Nothing was put on it.');
      return plan.inputs.reduce(function (c, p) {
        return c.then(function () { return t.want(cardCommand(QR_INS.input, 0, p.nonce + p.C), 'to take a piece'); });
      }, Promise.resolve(null));
    }).then(function () {
      return plan.outputs.reduce(function (c, a) {
        return c.then(function () {
          var K = String(ks.keys[String(a)] || '').toLowerCase();
          return t.want(cardCommand(QR_INS.output, 0, qrHex(qrU32(a)) + K + ks.short, 0x21), 'to make a piece').then(function (B) {
            var b = String(B).toLowerCase();
            if (!qrPoint33(b)) throw cardError('refused', 'That money can’t go on this card. Nothing was put on it.');
            outs.push({ amount: a, id: ks.id, B_: b, K: K });
          });
        });
      }, Promise.resolve(null));
    }).then(function () {
      return t.want(cardCommand(QR_INS.sign, 0, '', 0x40), 'to sign the pickup');
    }).then(function (sig) {
      var signWall = Date.now(), signMono = qrMono();
      var msg = qrText(qrClaimMessage(plan.inputs, outs));
      if (!qrSigOk(sig, msg, d.Kp)) throw cardError('refused', 'That money can’t go on this card. Nothing was put on it.');
      return t.want(cardCommand(QR_INS.read, 0, '', 0), 'to say its pickup').then(function (rec) {
        var h = String(rec || '').toLowerCase();
        var cid = h.length >= 270 ? h.substr(68, 64) : '';
        var claim = { cid: cid, E: d.E, mode: 'P', D: D, unit: plan.unit, inputs: plan.inputs.map(function (p) { return { id: p.id, amount: p.a, secret: p.secret, C: p.C, Y: p.Y }; }),
                      outs: outs.map(function (x, i) { return { i: i, amount: x.amount, id: x.id, B_: x.B_, K: x.K }; }), sig: String(sig).toLowerCase(),
                      signWall: signWall, signMono: signMono, boot: QR_BOOT, sender: true, state: 'signed', till: !!opts.till, at: signWall };
        // (kept before the swap can go: F-M1, F-M2)
        qrEdit(card.key, function (r) { r.claims = r.claims.filter(function (c) { return c.cid !== cid; }).concat([claim]); }, true);
        out.claimed = { amount: outs.reduce(function (s, x) { return s + x.amount; }, 0), unit: plan.unit, cls: plan.cls };
        out.cid = cid;
        qrSwapSoon(card.key, cid);
        return null;
      });
    });
  }

  /* A claim owed on the card. This phone's, swapped: its rows go on now (no PIN needed, this tap has it anyway). This phone's, refused
   * and restored with nothing signed: dropped (a held tap, or the owner's proof). Anyone else's: its record and rows read (the PIN shows
   * them all), kept for restore only (never sent: F-M2). */
  function qrOwedTap(t, card, out) {
    out.owed = true;
    return t.want(cardCommand(QR_INS.read, 0, '', 0), 'to say its pickup').then(function (rec) {
      var h = String(rec || '').toLowerCase();
      var cid = h.substr(68, 64);
      var mine = qrRow(card.key).claims.filter(function (c) { return c.cid === cid; })[0];
      if (mine && mine.state === 'swapped') return qrLoadRows(t, card, mine, out);
      if (mine && mine.state === 'refused') return qrDrop(t, card, mine, out);
      if (mine) return null;
      // another reader's: its rows, for restore only
      return qrReadRows(t).then(function (rows) {
        var claim = { cid: cid, E: h.substr(2, 66), mode: 'P', D: parseInt(h.substr(132, 8), 16) || 0, inputs: [],
                      outs: rows.map(function (x) { return { i: x.i, amount: x.amount, id: cardFullId(wallet, x.keyset) || x.keyset, B_: x.B_, K: x.K }; }),
                      sig: '', sender: false, state: 'restore', at: Date.now() };
        qrEdit(card.key, function (r) { r.claims = r.claims.filter(function (c) { return c.cid !== cid; }).concat([claim]); }, true);
        // (asked of the mint by its outputs once the card is let go: what it signed goes on, else the claim is dropped at the next tap)
        var k0 = card.key;
        var p = cardWhenFree(function () { return qrRestore(k0, cid); }).then(null, function () { return null; });
        qrWork(p);
        return null;
      });
    });
  }
  // CLAIM_READ P1 = 01 to 03: every row (the PIN given), [{ i, amount, id (short), B_, K, shown }]
  function qrReadRows(t) {
    var rows = [];
    return [1, 2, 3].reduce(function (c, p) {
      return c.then(function () {
        return t.want(cardCommand(QR_INS.read, p, '', 0), 'to give its pickup’s pieces').then(function (d) {
          var h = String(d || '').toLowerCase();
          for (var at = 0; at + 162 <= h.length; at += 162) {
            rows.push({ i: parseInt(h.substr(at, 2), 16), status: parseInt(h.substr(at + 2, 2), 16), amount: parseInt(h.substr(at + 4, 8), 16), keyset: h.substr(at + 12, 16),
                        B_: h.substr(at + 28, 66), K: h.substr(at + 94, 66), shown: h.substr(at + 160, 2) === '01' });
          }
        });
      });
    }, Promise.resolve(null)).then(function () { return rows; });
  }
  // the drop: RESET_CARD P1 = 02 with the cid, the holder's say (a held tap on a card with no owner; the owner's proof on an owned one)
  function qrDrop(t, card, claim, out) {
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
    var due = row.claims.filter(function (c) { return (c.state === 'dropped' && (c.checked === 'unsigned' || c.checked === 'signed')) || (c.state === 'forgotten' && c.checked === 'signed'); });
    if (!info5.dropped && !due.length) return Promise.resolve(null);
    return due.reduce(function (chain, c) {
      return chain.then(function () {
        if (c.checked === 'signed') return qrReopen(t, card, c, out);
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
    }, Promise.resolve(null));
  }
  // a dropped or forgotten claim the mint signed: reopened (CLAIM_BEGIN P1 = 03), its rows not loaded made again, and loaded at once
  function qrReopen(t, card, c, out) {
    return t.want(cardCommand(QR_INS.begin, 3, c.cid), 'to reopen a pickup').then(function () {
      var left = c.outs.filter(function (x) { return !x.loaded; });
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
    var next = row.queue.filter(function (q) { return !row.opened[q.E]; }).slice(0, Math.min(QR_OPENS_TAP, most));
    var used = 0;
    return next.reduce(function (chain, q) {
      return chain.then(function () {
        return t.ask(cardCommand(QR_INS.keys, 2, qrE65(q.E), 0x20)).then(function (r) {
          used += 1;
          if (r.sw !== '9000') { if (r.sw === '6a80') qrEdit(card.key, function (x) { x.opened[q.E] = 'junk'; }); return null; }
          var s = String(r.data || '').toLowerCase();
          out.opened += 1;
          qrEdit(card.key, function (x) {
            x.opened[q.E] = 1;
            (x.outer[q.E] || []).forEach(function (n) { qrFile(x, { E: q.E, n: n.n, c: n.c }, s, n.day); });
            delete x.outer[q.E];
          });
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
        var ks = /** @type {any} */ (qrOutputKeyset(x.unit));
        if (!ks) return null;
        var outsWanted = qrSplit(x.amount, QR_PIECE_CAP[x.unit]);
        if (outsWanted.length > (opts.long ? QR_CONVERT_LONG : QR_CONVERT_OUTS)) return null;
        var qb = qrText(x.id);
        var data = qrE65(x.E) + qrHex(qrU32(x.L)) + (x.unit === 'usd' ? '01' : '00') + qrHex(qrU32(x.amount)) + cardByte(qb.length) + qrHex(qb);
        return t.want(cardCommand(QR_INS.begin, 2, data, 0x21), 'to check a payment waiting').then(function (ans) {
          var a = String(ans).toLowerCase();
          if (a.substr(0, 66) !== x.pubkey) { qrEdit(card.key, function (r) { if (r.quotes[x.id]) r.quotes[x.id].junk = true; r.junk.push(x.id); }); return null; }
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
                                                   requestBody: body, foxyCircuit: newCircuitLabel() }), QR_SWAP_WAIT_MS, 'a pickup’s swap').then(function (j) {
      var sigs = (j && (j.signatures || j.promises)) || [];
      if (!qrSigsOk(c, sigs)) return qrRestore(key, cid);
      qrSetClaim(key, cid, function (x) { x.state = 'swapped'; x.sigs = sigs; }, true);
      qrDepositTaken(key, c);
      return 'swapped';
    }, function (e) {
      console.warn('[foxy] card: a pickup’s swap did not answer as it should: ' + ((e && e.message) || e) + '; asked by its outputs instead');
      return qrRestore(key, cid);
    }).then(function (r) { delete qrSending[cid]; return r; }, function (e) { delete qrSending[cid]; throw e; });
  }
  // the mint's signatures held to the claim's outputs, one each, with the DLEQ the card checks
  function qrSigsOk(c, sigs) {
    if (!Array.isArray(sigs) || sigs.length !== c.outs.length) return false;
    return sigs.every(function (s, i) {
      return s && /^0[23][0-9a-f]{64}$/.test(String(s.C_)) && s.dleq && /^[0-9a-f]{64}$/.test(String(s.dleq.e)) && /^[0-9a-f]{64}$/.test(String(s.dleq.s))
        && Number(s.amount) === c.outs[i].amount;
    });
  }
  /* NUT-09 restore by the claim's B_ (lowercase), on a new circuit: what the mint signed is kept and the claim goes on at the next tap;
   * where nothing is signed the claim is refused (dropped at the next PIN tap). An empty answer is trusted only for lowercase B_. */
  function qrRestore(key, cid) {
    var c = qrClaimOf(key, cid);
    if (!c) return Promise.resolve(null);
    var row = qrRow(key);
    var outs = c.outs.filter(function (x) { return !x.loaded; });
    if (!outs.every(function (x) { return /^0[23][0-9a-f]{64}$/.test(String(x.B_)); })) return Promise.resolve(null);
    return qrAsk(row.mint + '/v1/restore', 'POST', { outputs: outs.map(function (x) { return { amount: x.amount, id: x.id, B_: x.B_ }; }) }).then(function (j) {
      var got = (j && j.outputs) || [], sigs = (j && (j.signatures || j.promises)) || [];
      var by = {};
      got.forEach(function (o, i) { if (o && sigs[i]) by[String(o.B_).toLowerCase()] = sigs[i]; });
      var signed = c.outs.map(function (x) { return by[x.B_] || null; });
      qrSetClaim(key, cid, function (x) {
        x.restoredAt = Date.now();
        /* (a restore answers for the state the claim was in when it was asked: one dropped or forgotten meanwhile by a tap is not put back
         * to refused; a signed answer for any of them is kept and the claim goes on, reopened where the card dropped it) */
        if (signed.some(Boolean)) { x.sigs = signed; x.checked = 'signed'; if (x.state !== 'dropped' && x.state !== 'forgotten') x.state = 'swapped'; }
        else if (x.state === 'dropped') x.checked = (Date.now() - Number(x.droppedAt || 0) >= QR_FORGET_AFTER_MS) ? (x.inputsPending ? 'pending' : 'unsigned') : 'early';
        else if (x.state === 'signed' || x.state === 'sent' || x.state === 'restore') x.state = 'refused';
      }, true);
      if (signed.some(Boolean)) qrDepositTaken(key, c);
      return signed.some(Boolean) ? 'signed' : 'unsigned';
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
          return ((j && j.states) || []).some(function (x) { return String(x && x.state).toUpperCase() === 'PENDING'; });
        }, function () { return true; }) : Promise.resolve(qrAnyPending(row));
        return inputs.then(function (pending) {
          qrSetClaim(key, c.cid, function (x) { x.inputsPending = !!pending; });
          return qrRestore(key, c.cid);
        });
      });
    }, Promise.resolve(null));
  }
  // a phone that cannot name a dropped claim's inputs: any PENDING piece of any deposit it sees for the card blocks every forget
  function qrAnyPending(row) {
    return Object.keys(row.deposits).some(function (E) { return row.deposits[E].pieces.some(function (p) { return p.state === 'PENDING'; }); });
  }

  /* ---- the pieces onto the card (5.5): any tap, no PIN ------------------------------------------------------------------------ */

  /* The owed rows of a claim swapped (or restored) here go on: largest first, KEYSET_KEYS P1 = 3 where a row's key is not shown, then
   * LOAD_CHANGE P1 = 08 + i with the mint's C_, K, e and s; as many as a tap holds (6), the rest at the next tap. */
  function qrLoadRows(t, card, c, out) {
    var sigs = c.sigs || [];
    return t.want(cardCommand(QR_INS.read, 0, '', 0), 'to say its pickup').then(function (rec) {
      var h = String(rec || '').toLowerCase();
      // (no PIN: state and n; with it the whole record) the record must be this claim's, where the PIN shows it
      if (h.length >= 270 && h.substr(68, 64) !== c.cid) return [];
      return [1, 2, 3].reduce(function (chain, p) {
        return chain.then(function (rows) {
          return t.want(cardCommand(QR_INS.read, p, '', 0), 'to give its pickup’s pieces').then(function (d) {
            var x = String(d || '').toLowerCase();
            for (var at = 0; at + 162 <= x.length; at += 162) {
              var st = parseInt(x.substr(at + 2, 2), 16);
              if (st === 2) rows.push({ i: parseInt(x.substr(at, 2), 16), amount: parseInt(x.substr(at + 4, 8), 16), keyset: x.substr(at + 12, 16), B_: x.substr(at + 28, 66), K: x.substr(at + 94, 66), shown: x.substr(at + 160, 2) === '01' });
            }
            return rows;
          });
        });
      }, Promise.resolve(/** @type {Array<any>} */ ([])));
    }).then(function (rows) {
      rows = rows.filter(function (r) { var o = c.outs[r.i]; return o && o.B_ === r.B_ && sigs[r.i]; }).sort(function (a, b) { return b.amount - a.amount; }).slice(0, QR_LOADS_TAP);
      return rows.reduce(function (chain, r) {
        return chain.then(function () {
          var sig = sigs[r.i];
          var K = String(r.K).toLowerCase();
          var show = r.shown ? Promise.resolve(true) : (function () {
            var set = /** @type {any} */ (QR_TESTS && FoxyWallet._qrMintKeys ? qrTestSet(c.outs[r.i].id) : cardKeysetTeach(wallet, r.keyset, c.unit));
            var path = set ? cardKeyPath(set, r.amount, K) : '';
            if (!path) return Promise.resolve(false);
            return t.ask(cardCommand(CARD_INS.keysetKeys, 3, cardByte(8 + r.i) + path)).then(function (x) { return x.sw === '9000'; });
          }());
          return show.then(function (ok) {
            if (!ok) return null;
            var data = qrE65(String(sig.C_).toLowerCase()) + qrE65(K) + String(sig.dleq.e).toLowerCase() + String(sig.dleq.s).toLowerCase();
            return t.ask(cardCommand(CARD_INS.loadChange, 8 + r.i, data, 83, CARD_LOAD_KEYED)).then(function (x) {
              if (x.sw === '9000' || x.sw === '6a94' || x.sw === '6a88') {
                if (x.sw === '9000') out.loaded += 1;
                qrSetClaim(card.key, c.cid, function (y) { if (y.outs[r.i]) y.outs[r.i].loaded = true; if (y.outs.every(function (z) { return z.loaded; })) y.state = 'done'; });
              }
              return null;
            });
          });
        });
      }, Promise.resolve(null));
    });
  }
  /* A tap with no PIN that puts on what a claim of this phone's owes the card ("Finish adding"), as many rows as a tap holds. */
  function qrLoadTap(self, link, o) {
    var opts = o || {};
    var t = cardTalk(link);
    var out = /** @type {any} */ ({ loaded: 0, left: 0 });
    var card = /** @type {any} */ (null);
    return cardLook(link, {}).then(function (c) {
      card = c;
      if (opts.only && card.key !== opts.only) throw cardError('wrong-card', 'That is not the card on the screen. Nothing was done to it.');
      var mine = qrRow(card.key).claims.filter(function (x) { return x.state === 'swapped'; });
      return mine.reduce(function (chain, x) { return chain.then(function () { return qrLoadRows(t, card, x, out); }); }, Promise.resolve(null));
    }).then(function () {
      out.left = qrRow(card.key).claims.filter(function (x) { return x.state === 'swapped'; }).reduce(function (s, x) {
        return s + x.outs.filter(function (y) { return !y.loaded; }).reduce(function (a, y) { return a + y.amount; }, 0);
      }, 0);
      return out;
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
    var outputs = cv.outs.map(function (x) { return { amount: x.amount, id: x.id, B_: x.B_ }; });
    var file = function (sigs) {
      var keys = qrFromS(q.s, row.W);
      var keyOf = qrKeyOf(cv.unit);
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
      qrEdit(key, function (r) {
        r.deposits[cv.E] = r.deposits[cv.E] || { E: cv.E, s: q.s, Kp: keys.Kp, unit: cv.unit, L: cv.L, R: cv.R, quote: quote, pieces: [], seenAt: Date.now(), converted: true };
        var d = r.deposits[cv.E];
        pieces.forEach(function (p) { if (!d.pieces.some(function (x) { return x.Y === p.Y; })) d.pieces.push(p); });
        r.converts.forEach(function (x) { if (x.quote === quote) x.state = 'minted'; });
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
  function qrAfterSetUp(key, mint) {
    var row = qrRow(key);
    if (!row.V) return Promise.resolve(qrWaiting(key));
    if (mint) qrEdit(key, function (r) { r.mint = mint; });
    delete qrTold[key];
    return qrLook(key, row.firstDone ? 'routine' : 'first', { tap: true }).then(function (w) {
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
        r.deposits = {}; r.quotes = {}; r.queue = []; r.opened = {}; r.outer = {}; r.days = {}; r.firstDone = false;
        r.claims = r.claims.filter(function (c) { return c.state !== 'done' && c.state !== 'forgotten'; });
      });
      return true;
    });
  }

  /* After a read (the card let go, its payment over): the card's pickups settled with the mint (a swap whose answer was lost or that
   * was never sent, restored; a dropped claim's 10-minute check), then, on the card's own phone (v here) alone, its mailbox looked in
   * where the last look is an hour old. A till (no v) never looks on its own: only when the holder asks, PICKUP MONEY (the keeper,
   * 2026-12-03), and right after a set-up (decision 7). Never while a card is held. */
  var QR_READ_LOOK_MS = { viewer: 3600000 };
  function qrAfterRead(key) {
    var row = qrRow(key);
    if (!row.V || !row.mint) return;
    var settle = row.claims.filter(function (c) { return (c.state === 'signed' && !qrMaySend(c, QR_START_MOST_MS)) || c.state === 'sent' || c.state === 'restore'; })
      .reduce(function (chain, c) { return chain.then(function () { return qrRestore(key, c.cid); }); }, Promise.resolve(null));
    var p = settle.then(function () { return qrForgetCheck(key); }).then(function () {
      if (!row.viewer || Date.now() - Number(row.lookAt || 0) < QR_READ_LOOK_MS.viewer) return null;
      return qrLook(key, '', {});
    }).then(null, function () { return null; });
    qrWork(p);
  }

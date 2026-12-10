  /* ---- money another version of Foxy left in the old store, brought in ----------------------------------
   *
   * The file is the wallet. Where a phone's native side finds money an older version of Foxy left in the web view's own
   * store, it puts what that store holds and the file does not hold alike in the file by itself, before the page
   * loads, under `foxy.store.bringin`: { rounds: [{ fp, at, items: [[key, value], ...] }] } (docs/STORAGE.md, "Bringing
   * an old store in"). The old store itself is left as it is. This brings it into this wallet, all of it in one batch,
   * and only once all of it can be:
   *
   *   - the piles: a piece joins only when this wallet holds it nowhere already (by its secret) and its mint has said it
   *     is unspent (NUT-07). A spent piece from this seed is left out and said on the entry; a spent piece a restore
   *     cannot rebuild goes to the quarantine, as a reconcile files it. A mint that does not answer, or a piece it calls
   *     pending, leaves the whole for later with nothing written;
   *   - every other row (unclaimed tokens, locked ecash, held and pending records, mints, contacts, cards): what this
   *     wallet lacks joins as the same kind of row, so the paths that read it take it. A list gains the entries it
   *     lacks, a map the names it lacks. Where both hold their own value under one name, or a record holds a piece this
   *     wallet holds already, this wallet's stays and the other is kept aside, whole, in `foxy.store.broughtleft`;
   *   - history: every entry this wallet lacks, marked `brought` and left out of the books, and one entry for each mint
   *     and unit the pieces joined at, which carries the sum.
   *
   * The same batch removes the record and writes `foxy.store.broughtin` { fp }, so a kill anywhere leaves it whole, to
   * do again, or done. Only on the native store: with none (a browser) nothing here reads or writes anything. */
  var BRING_KEY = 'foxy.store.bringin';
  var BROUGHT_KEY = 'foxy.store.broughtin';
  var BROUGHT_LEFT_KEY = 'foxy.store.broughtleft';
  /* Never brought: the schema, the keys that say nothing of money, words, and the lock on this
   * phone's own screen, which stays as this wallet has it. The store's own keys (`foxy.store.`) are left out by name. */
  var BRING_SKIP = {
    'foxy.schema': 1, 'foxy.price.last': 1, 'foxy.price.line': 1, 'foxy.intro.seen': 1, 'foxy.intro.day': 1,
    'foxy.mint.health': 1, 'foxy.seed.v1': 1, 'foxy.seed.v1.toPhone': 1, 'foxy.pin.v1': 1, 'foxy.pin.tries': 1,
    'foxy.pin.bio': 1,
    /* keys made ahead for requests, from this seed: an older store's were another seed's, and a request made from one could
     * never be paid to this wallet (the pool's first entry alone is checked, once a launch; neon HIGH-05). Made again here. */
    'foxy.req.lockpool': 1,
    // and the NUT-20 quote keys made ahead, for the same reason (03-seed-counters-logs.js `primeQuoteKeys`)
    'foxy.quote.keypool': 1,
  };
  var BRING_EMPTY = { '': 1, '[]': 1, '{}': 1, 'null': 1, '""': 1, '0': 1 };
  var BRING_MEMO = 'Brought in from another version of Foxy';
  // a card's own rows (08a-flashcard.js CARDS and CARD_LOADED), joined card by card and piece by piece (`mergeCards`)
  var BRING_BY_CARD = { 'foxy.flashcard.cards': 1, 'foxy.flashcard.loaded': 1 };
  // stores that are one record, joined whole or not at all (STR-M3)
  var BRING_WHOLE = { 'foxy.cashu.outtoken': 1 };

  function bringSkipped(k) {
    /* (nor the lists of pieces whose DLEQ was checked, `dleqOkKey`: what this wallet checks it marks itself, and a store brought in
     * could otherwise mark pieces as checked that never were; review 2 of b30/speed5-fix, F5) */
    return typeof k !== 'string' || k.indexOf('foxy.') !== 0 || k.indexOf('foxy.store.') === 0 || BRING_SKIP[k] === 1
      || k === 'foxy.cashu.dleqok' || k.indexOf('foxy.cashu.dleqok.') === 0;
  }

  /// The record the launch left in the file, or null. Only while the file is the truth.
  function bringRecord() {
    if (!(window.FoxyStore && FoxyStore.MODE >= 2)) return null;
    var raw = null;
    try { raw = FoxyStore.getItem(BRING_KEY); } catch (e) { raw = null; }
    if (!raw) return null;
    try {
      var r = JSON.parse(raw);
      return r && Array.isArray(r.rounds) && r.rounds.length ? r : null;
    } catch (e) { return null; }
  }

  /// A stored value as the wallet reads it: its JSON, or the text itself when it is not JSON.
  function bringParse(text) {
    if (typeof text !== 'string') return undefined;
    try { return JSON.parse(text); } catch (e) { return text; }
  }
  function bringIsMap(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function bringBlank(v) {
    if (v === undefined || v === null || v === '' || v === 0) return true;
    if (Array.isArray(v)) return v.length === 0;
    if (bringIsMap(v)) return Object.keys(v).length === 0;
    return false;
  }
  function bringSame(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  /* The secret of every piece a value holds: a proof anywhere in it ({ secret, C }), and the pieces of every token in
   * it, as text or inside text that is itself JSON. Into `into`, which it answers. */
  function bringPieces(v, into, depth) {
    var d = depth || 0;
    if (v === null || v === undefined || d > 14) return into;
    if (typeof v === 'string') {
      if (/^cashu[AB]/.test(v)) {
        var info = null;
        try { info = FoxyWallet.tokenInfo(v); } catch (e) { info = null; }
        ((info && info.proofs) || []).forEach(function (p) { if (p && typeof p.secret === 'string') into[p.secret] = true; });
      } else if (v.length > 1 && (v.charAt(0) === '{' || v.charAt(0) === '[')) {
        var inner;
        try { inner = JSON.parse(v); } catch (e) { inner = undefined; }
        if (inner !== undefined && typeof inner === 'object') bringPieces(inner, into, d + 1);
      }
      return into;
    }
    if (Array.isArray(v)) {
      for (var i = 0; i < v.length; i++) bringPieces(v[i], into, d + 1);
      return into;
    }
    if (typeof v === 'object') {
      if (typeof v.secret === 'string' && typeof v.C === 'string') into[v.secret] = true;
      Object.keys(v).forEach(function (k) { bringPieces(v[k], into, d + 1); });
    }
    return into;
  }

  /// Every piece this wallet holds anywhere: every row of the file but the record.
  function bringHeldNow() {
    var out = {};
    var keys = [];
    try { for (var i = 0; i < FoxyStore.length; i++) keys.push(FoxyStore.key(i)); } catch (e) {}
    keys.forEach(function (k) {
      if (!k || k === BRING_KEY) return;
      var t = null;
      try { t = FoxyStore.getItem(k); } catch (e) { t = null; }
      if (t) bringPieces(bringParse(t), out, 0);
    });
    return out;
  }

  /// A pile's key read as { mint, unit } (`piles`), or null for the oldest pile, kept under no mint.
  function bringPileOf(key) {
    var pre = K.proofs + '.';
    if (key.indexOf(pre) !== 0) return null;
    var rest = key.slice(pre.length);
    var m = /^(https?:\/\/[^/@]+.*)@([a-z0-9]{1,16})$/.exec(rest);
    if (m && m[2] !== 'sat') return { mint: m[1], unit: m[2] };
    return { mint: rest, unit: 'sat' };
  }
  function bringIsPile(key) { return key === K.proofs || key.indexOf(K.proofs + '.') === 0; }

  /* What bringing the record in writes now, worked out from the file as it is and the mints' answers so far (`states`,
   * secret: 'UNSPENT' | 'SPENT' | 'PENDING'). Reads only. Answers one of:
   *   { ask: { mint: [proofs] } }   pieces no mint has been asked about yet
   *   { wait: why }                 it cannot be done now
   *   { writes: [[key, text or null]], added: [{ mint, unit, amount }], spent, kept, fp }
   */
  function bringPlan(rec, states) {
    var held = bringHeldNow();
    var cur = {};                // key: the value as it will be written
    var touched = [];            // keys written, in order
    var left = {};               // key: what was kept aside under it
    var ask = {}, asking = 0, wait = '';
    var added = {}, spent = {}, decided = {};
    var fileText = function (k) { try { return FoxyStore.getItem(k); } catch (e) { return null; } };
    var now = function (k) {
      if (!Object.prototype.hasOwnProperty.call(cur, k)) cur[k] = bringParse(fileText(k));
      return cur[k];
    };
    /* `text`: the old store's own text for a value carried whole, written as it was (a value stored as plain text, not
     * JSON, stays plain text); any later change to that row is written as JSON, as the wallet writes it. */
    var asText = {};
    var put = function (k, v, text) {
      cur[k] = v;
      if (typeof text === 'string') asText[k] = text; else delete asText[k];
      if (touched.indexOf(k) < 0) touched.push(k);
    };
    var keepAside = function (k, v) { (left[k] = left[k] || []).push(v); };
    // a part of a row: whether it holds a piece this wallet holds already
    var hits = function (v) {
      var p = bringPieces(v, {}, 0);
      return Object.keys(p).some(function (s) { return held[s] === true; });
    };
    var rounds = rec.rounds;
    // the imported secrets of both, so a spent piece a restore cannot rebuild is never taken as one it can
    var imported = importedSet();
    rounds.forEach(function (r) {
      (r.items || []).forEach(function (it) {
        if (it && it[0] === K.imported) {
          var l = bringParse(it[1]);
          if (Array.isArray(l)) l.forEach(function (s) { if (typeof s === 'string') imported[s] = true; });
        }
      });
    });
    var oldMint = '';
    rounds.forEach(function (r) {
      (r.items || []).forEach(function (it) {
        if (it && it[0] === K.mint) { var m = bringParse(it[1]); if (typeof m === 'string') oldMint = m; }
      });
    });

    /* One entry of a list: left out when this wallet has it alike, or one of the same name (`id`, `quote`, `hash`)
     * already; kept aside when it holds a piece this wallet holds; otherwise added. `brought` marks history. */
    var nameOf = function (e, key) {
      if (!bringIsMap(e)) return '';
      var n = e.id !== undefined ? e.id : e.quote !== undefined ? e.quote : e.hash !== undefined ? e.hash : '';
      // a sale key a cashier issued is named by its key (`foxy.till.issued`, STR-H12): the file's row of it stays, an older one is kept aside
      if (n === '' && key === K.tillIssued && typeof e.k === 'string') n = e.k;
      return typeof n === 'string' || typeof n === 'number' ? String(n) : '';
    };
    var plain = function (e) {
      if (!bringIsMap(e) || !e.brought) return e;
      var c = Object.assign({}, e);
      delete c.brought;
      return c;
    };
    var joinList = function (key, path, have, more, history) {
      var out = have.slice();
      var alike = {}, named = {};
      have.forEach(function (e) { alike[JSON.stringify(plain(e))] = true; var n = nameOf(e, key); if (n) named[n] = true; });
      var grew = false;
      more.forEach(function (e) {
        var text = JSON.stringify(plain(e));
        if (alike[text]) return;
        var n = nameOf(e, key);
        if (n && named[n]) { if (!history) keepAside(path, e); return; }
        if (hits(e)) { keepAside(path, e); return; }
        alike[text] = true;
        if (n) named[n] = true;
        out.push(history && bringIsMap(e) ? Object.assign({}, e, { brought: true }) : e);
        grew = true;
      });
      return grew ? out : null;
    };

    var mergeRow = function (key, more, text) {
      var have = now(key);
      if (bringBlank(have) || (typeof have === 'string' && BRING_EMPTY[have] === 1)) {
        /* One record (BRING_WHOLE): put whole, or kept aside whole when it holds a piece this wallet holds; split field
         * by field, its token went aside and its sats, mint and hash stood in the file as a record of nothing (STR-M3). */
        if (BRING_WHOLE[key] === 1 && bringIsMap(more)) {
          if (hits(more)) keepAside(key, more); else put(key, more, text);
          return;
        }
        if (Array.isArray(more)) {
          var l = joinList(key, key, [], more, key === K.log);
          if (l) put(key, l, key !== K.log && l.length === more.length ? text : undefined);
        } else if (bringIsMap(more)) {
          var m = {}, any = false, all = true;
          Object.keys(more).forEach(function (n) {
            if (hits(more[n])) { keepAside(key + '/' + n, more[n]); all = false; return; }
            m[n] = more[n]; any = true;
          });
          if (any) put(key, m, all ? text : undefined);
        } else if (hits(more)) {
          keepAside(key, more);
        } else {
          put(key, more, text);
        }
        return;
      }
      if (bringSame(have, more)) return;
      if (BRING_BY_CARD[key] === 1 && bringIsMap(have) && bringIsMap(more)) { mergeCards(key, have, more); return; }
      if (Array.isArray(have) && Array.isArray(more)) {
        var joined = joinList(key, key, have, more, key === K.log);
        if (joined) put(key, joined);
        return;
      }
      /* One record, not a map of rows (`foxy.cashu.outtoken`: a token, its sats, mint and hash; BRING_WHOLE). Joined
       * field by field it became a third record, one piece's token beside another's mint; the file's stays whole, and the
       * other is kept aside whole (red team 2026-11-22, STR-M3). */
      if (BRING_WHOLE[key] === 1 && bringIsMap(have) && bringIsMap(more)) { keepAside(key, more); return; }
      if (bringIsMap(have) && bringIsMap(more)) {
        var next = null;
        Object.keys(more).forEach(function (n) {
          var mine = (next || have)[n], theirs = more[n];
          if (!Object.prototype.hasOwnProperty.call(have, n)) {
            if (hits(theirs)) { keepAside(key + '/' + n, theirs); return; }
            next = next || Object.assign({}, have);
            next[n] = theirs;
            return;
          }
          if (bringSame(mine, theirs)) return;
          if (Array.isArray(mine) && Array.isArray(theirs)) {
            var j = joinList(key, key + '/' + n, mine, theirs, false);
            if (j) { next = next || Object.assign({}, have); next[n] = j; }
            return;
          }
          keepAside(key + '/' + n, theirs);
        });
        if (next) put(key, next);
        return;
      }
      keepAside(key, more);
    };

    /* A card's own rows (`foxy.flashcard.cards`, `.loaded`), joined card by card and piece by piece (red team 2026-11-22,
     * STR-C4): a card this wallet lacks joins whole; for a card it has, the pieces it lacks join by nonce, and every field
     * and piece it has stays its own (the file's is the newer record). In `cards` only where both rows name the same refund
     * key (one set-up): a card set up again here keeps its own row, and the old one is kept aside. In `loaded`, a nonce
     * joined goes before the file's own in `order` (it is older), within CARD_LOADED_MOST. */
    var mergeCards = function (key, have, more) {
      var next = null;
      Object.keys(more).forEach(function (card) {
        var mine = have[card], theirs = more[card];
        if (!Object.prototype.hasOwnProperty.call(have, card)) {
          if (hits(theirs)) { keepAside(key + '/' + card, theirs); return; }
          next = next || Object.assign({}, have);
          next[card] = theirs;
          return;
        }
        if (bringSame(mine, theirs)) return;
        if (!bringIsMap(mine) || !bringIsMap(theirs) || hits(theirs)
            || (key === CARDS && String(mine.refundKey || '') !== String(theirs.refundKey || ''))) { keepAside(key + '/' + card, theirs); return; }
        var minePieces = bringIsMap(mine.pieces) ? mine.pieces : {}, theirPieces = bringIsMap(theirs.pieces) ? theirs.pieces : {};
        var row = Object.assign({}, theirs, mine);
        var pieces = Object.assign({}, minePieces);
        var added = [];
        Object.keys(theirPieces).forEach(function (n) {
          if (Object.prototype.hasOwnProperty.call(pieces, n)) return;
          pieces[n] = theirPieces[n];
          added.push(n);
        });
        row.pieces = pieces;
        if (key === CARD_LOADED) {
          var own = Array.isArray(mine.order) ? mine.order.map(String) : [];
          var older = (Array.isArray(theirs.order) ? theirs.order.map(String) : []).filter(function (n) { return added.indexOf(n) >= 0 && own.indexOf(n) < 0; });
          added.forEach(function (n) { if (older.indexOf(n) < 0 && own.indexOf(n) < 0) older.push(n); });
          var order = older.concat(own);
          while (order.length > CARD_LOADED_MOST) delete pieces[order.shift()];
          row.order = order;
          row.at = Math.max(Number(mine.at) || 0, Number(theirs.at) || 0);
        }
        if (bringSame(row, mine)) return;
        next = next || Object.assign({}, have);
        next[card] = row;
      });
      if (next) put(key, next);
    };

    var mergePile = function (key, more) {
      if (!Array.isArray(more)) { keepAside(key, more); return; }
      var named = bringPileOf(key);
      var to = key;
      if (!named) {
        // the oldest pile, under no mint, is the mint the old store was on
        var m = oldMint || mintUrl;
        if (!m) { if (more.length) wait = 'the oldest pile names no mint'; return; }
        named = { mint: canonicalMint(m), unit: 'sat' };
        to = K.proofs + '.' + named.mint;
      }
      var at = named;
      var list = now(to);
      if (!Array.isArray(list)) list = [];
      var inPile = {};
      list.forEach(function (p) { if (p && p.secret) inPile[p.secret] = true; });
      var grew = false, next = list.slice();
      more.forEach(function (p) {
        if (!p || typeof p.secret !== 'string' || typeof p.C !== 'string') { keepAside(key, p); return; }
        var s = p.secret;
        if (held[s] === true || inPile[s] || decided[s]) return;
        var st = states[s];
        if (!st) {
          (ask[at.mint] = ask[at.mint] || []).push(p);
          asking += 1;
          return;
        }
        decided[s] = true;
        var g = at.mint + '|' + at.unit;
        if (st === 'UNSPENT') {
          next.push(p);
          inPile[s] = true;
          grew = true;
          added[g] = (added[g] || 0) + satsOf(p.amount);
          return;
        }
        if (st === 'SPENT') {
          spent[g] = (spent[g] || 0) + satsOf(p.amount);
          if (!seedDerived(p, imported)) {
            var pen = now(K.quarantine);
            if (!Array.isArray(pen)) pen = [];
            pen = pen.concat([at.unit === 'sat' ? { mint: at.mint, proof: p } : { mint: at.mint, unit: at.unit, proof: p }]);
            put(K.quarantine, pen);
          }
          return;
        }
        wait = 'a piece is still being spent at ' + hostOf(at.mint);
      });
      if (grew) put(to, next);
    };

    rounds.forEach(function (r) {
      (r.items || []).forEach(function (it) {
        if (!Array.isArray(it) || it.length !== 2 || bringSkipped(it[0]) || typeof it[1] !== 'string') return;
        if (BRING_EMPTY[it[1]] === 1) return;
        var key = it[0], more = bringParse(it[1]);
        if (bringIsPile(key)) mergePile(key, more);
        else mergeRow(key, more, it[1]);
      });
    });
    if (asking) return { ask: ask };
    if (wait) return { wait: wait };

    // history: one entry for each mint and unit the pieces joined at, newest first, then the cap a new entry keeps to
    var fp = String(rounds[rounds.length - 1].fp || '');
    var at = Math.floor(Date.now() / 1000);
    var rows = [];
    var groups = Object.keys(added).concat(Object.keys(spent).filter(function (g) { return !added[g]; }));
    groups.forEach(function (g, i) {
      var cut = g.lastIndexOf('|');
      var mint = g.slice(0, cut), unit = g.slice(cut + 1);
      var n = Math.round(added[g] || 0), gone = Math.round(spent[g] || 0);
      if (!n && !gone) return;
      var memo = BRING_MEMO + (gone ? '. ' + formatAmount(gone, unit) + ' of it was spent already, so it was left out.' : '');
      var row = { at: at, mint: mint, dir: 'in', feeSats: 0, settled: true, state: n ? 'success' : 'failed',
                  hash: 'bring-in-' + fp.slice(0, 16) + '-' + i, memo: memo };
      if (rateNow()) row.rate = rateNow();
      rows.push(unit === 'sat' ? Object.assign(row, { sats: n }) : Object.assign(row, { unit: unit, amount: n, sats: 0 }));
    });
    if (rows.length) {
      var log = now(K.log);
      if (!Array.isArray(log)) log = [];
      put(K.log, rows.concat(log));
    }
    if (touched.indexOf(K.log) >= 0) {
      var sorted = cur[K.log].map(function (e, k) { return { e: e, k: k }; });
      sorted.sort(function (a, b) {
        var x = Number(a.e && a.e.at) || 0, y = Number(b.e && b.e.at) || 0;
        return x !== y ? y - x : a.k - b.k;
      });
      // held the way every write of history is: 500 payments, and invoice rows apart from them (`logCapped`, N1)
      cur[K.log] = logCapped(sorted.map(function (o) { return o.e; }));
    }

    // the record goes first (room for what follows), and the done mark and what was kept aside last
    var writes = [[BRING_KEY, null]];
    touched.forEach(function (k) { writes.push([k, asText[k] !== undefined ? asText[k] : JSON.stringify(cur[k])]); });
    if (Object.keys(left).length) {
      var had = bringParse(fileText(BROUGHT_LEFT_KEY));
      var all = bringIsMap(had) ? had : {};
      all[fp || String(at)] = { at: at, rows: left };
      writes.push([BROUGHT_LEFT_KEY, JSON.stringify(all)]);
    }
    writes.push([BROUGHT_KEY, JSON.stringify({ fp: fp, at: at })]);
    var said = Object.keys(added).map(function (g) { return { mint: g.slice(0, g.lastIndexOf('|')), unit: g.slice(g.lastIndexOf('|') + 1), amount: added[g] }; });
    var gone = Object.keys(spent).reduce(function (n, g) { return n + spent[g]; }, 0);
    var joined = bringJoined(touched, cur, fileText);
    return { writes: writes, added: said, spent: gone, kept: Object.keys(left).length, fp: fp, tokens: joined.tokens, invoices: joined.invoices,
             oldInvoices: joined.oldInvoices };
  }

  /* What joined that a person would look for: sent tokens this wallet did not have (the last token made and the tokens on
   * notes, each text once), and invoices it did not have (by their id). For the words said once it is in. A load put
   * onto a card keeps its token on its note too (`to: 'card'`, for a lost card's take-back): it was never handed to
   * anyone, so it is not a sent token nobody claimed, and is not counted as one. */
  function bringJoined(touched, cur, fileText) {
    var had = function (k) { return bringParse(fileText(k)); };
    var tokens = {}, haveTokens = {};
    var tokenOf = function (o) {
      return o && typeof o === 'object' && o.to !== 'card' && typeof o.token === 'string' && o.token ? o.token : '';
    };
    var notesHad = had('foxy.txmeta');
    if (bringIsMap(notesHad)) Object.keys(notesHad).forEach(function (h) { var t = tokenOf(notesHad[h]); if (t) haveTokens[t] = true; });
    // the last token made, when it is a card's load, is on that load's note: not counted either
    [notesHad, cur['foxy.txmeta']].forEach(function (n) {
      if (!bringIsMap(n)) return;
      Object.keys(n).forEach(function (h) {
        var m = n[h];
        if (m && typeof m === 'object' && m.to === 'card' && typeof m.token === 'string' && m.token) haveTokens[m.token] = true;
      });
    });
    var lastHad = tokenOf(had(K.outtok));
    if (lastHad) haveTokens[lastHad] = true;
    if (touched.indexOf(K.outtok) >= 0) { var t0 = tokenOf(cur[K.outtok]); if (t0 && !haveTokens[t0]) tokens[t0] = true; }
    if (touched.indexOf('foxy.txmeta') >= 0 && bringIsMap(cur['foxy.txmeta'])) {
      var notes = cur['foxy.txmeta'];
      Object.keys(notes).forEach(function (h) { var t = tokenOf(notes[h]); if (t && !haveTokens[t]) tokens[t] = true; });
    }
    /* An invoice whose own record says it ran out (five minutes past its expiry) can no longer be paid: it came because
     * its mint said it was paid, or because its mint has not answered for a week, so it may have been. Counted apart
     * (`oldInvoices`), for words that say no more than that. */
    var invoices = 0, oldInvoices = 0;
    var nowS = Date.now() / 1000;
    [K.quotes, K.quotesOld].forEach(function (k) {
      if (touched.indexOf(k) < 0 || !Array.isArray(cur[k])) return;
      var before = had(k);
      var ids = {};
      (Array.isArray(before) ? before : []).forEach(function (e) { if (e && e.quote) ids[e.quote] = true; });
      cur[k].forEach(function (e) {
        if (!e || !e.quote || ids[e.quote]) return;
        ids[e.quote] = true;
        var x = Number(e.expiry) || 0;
        if (x > 0 && x + 300 < nowS) oldInvoices += 1; else invoices += 1;
      });
    });
    return { tokens: Object.keys(tokens).length, invoices: invoices, oldInvoices: oldInvoices };
  }

  /* The writes of one plan, in one run of script, so one batch and one transaction. A write refused part way takes back
   * every write made before it, in this same run, so the batch holds the store as it was. */
  function bringWrite(writes) {
    var was = [];
    try {
      writes.forEach(function (w) {
        var before = FoxyStore.getItem(w[0]);
        was.push([w[0], before]);
        if (w[1] === null) FoxyStore.removeItem(w[0]);
        else FoxyStore.setItem(w[0], w[1]);
      });
    } catch (e) {
      for (var i = was.length - 1; i >= 0; i--) {
        try {
          if (was[i][1] === null) FoxyStore.removeItem(was[i][0]);
          else FoxyStore.setItem(was[i][0], was[i][1]);
        } catch (x) {}
      }
      throw e;
    }
  }

  /* Each mint asked which of these pieces are spent (NUT-07), a hundred at a time, into `states`. Rejects when a mint
   * does not answer: nothing is written then. */
  function bringAsk(ask, states) {
    return Object.keys(ask).reduce(function (chain, at) {
      return chain.then(function () {
        var here = wallet && mintOf(wallet) === canonicalMint(at);
        return Promise.resolve(here ? onCircuit(wallet) : awayWallet(at)).then(function (w) {
          var list = ask[at];
          var parts = [];
          for (var i = 0; i < list.length; i += 100) parts.push(list.slice(i, i + 100));
          return parts.reduce(function (c, part) {
            return c.then(function () {
              return statesOf(w, part).then(function (st) {
                part.forEach(function (p, k) { if (st[k]) states[p.secret] = st[k]; });
                if (part.some(function (p) { return !states[p.secret]; })) throw new Error(hostOf(at) + ' did not say what became of every piece');
              });
            });
          }, Promise.resolve());
        });
      });
    }, Promise.resolve());
  }

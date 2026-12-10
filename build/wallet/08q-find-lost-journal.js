  /* ---- FIND LOST MONEY's door to the money journal (08r-find-lost.js) -------------------------------------------------
   *
   * The one place FIND LOST MONEY and PROVE THIS PAYMENT read the money journal (b33/journal: 08p-journal.js and
   * 21k-journal.js, its calls on FoxyWallet as Local/reports/build33/JOURNAL-API.md lists them). Everything else here
   * asks this adapter, never the journal itself, so the journal can change shape in one place.
   *
   * A wallet with no journal (a build before it, or a journal whose read threw) answers as a journal with nothing in it,
   * and says so (`available: false`): the answers then say what the journal would have known is not known, never that
   * nothing happened. Read only: nothing here writes to the journal or the store. */
  var flJournal = {
    /// Whether this wallet keeps a money journal at all.
    available: function () {
      return typeof FoxyWallet === 'object' && !!FoxyWallet && typeof FoxyWallet.journalRead === 'function';
    },
    _call: function (name, args, empty) {
      try {
        var f = FoxyWallet && FoxyWallet[name];
        if (typeof f !== 'function') return empty;
        var got = f.apply(FoxyWallet, args || []);
        return got == null ? empty : got;
      } catch (e) {
        console.warn('[foxy] find lost money: the journal could not be read (' + name + ')');
        return empty;
      }
    },
    /// Entries, oldest first: `{ from, to, mint, unit, kinds, limit }` as `journalRead` takes them.
    read: function (o) { var r = flJournal._call('journalRead', [o || {}], []); return Array.isArray(r) ? r : []; },
    /// Every entry about one payment: a history hash, a melt quote id or a claim's quote id.
    forRef: function (ref, around) {
      if (!ref) return [];
      var r = flJournal._call('journalFor', [String(ref), { around: Number(around) || 0 }], []);
      return Array.isArray(r) ? r : [];
    },
    /* `[{ t, m, u, n, why, rate }]`: the balances the journal saw. `journalSnapshots` gives no rate; the `snap` and `step`
     * entries it is read from carry one (`rate`, the dollar price then) when the price was known, so it is put back here
     * from them. With no rate there, none: never a guess. */
    snapshots: function (o) {
      var r = flJournal._call('journalSnapshots', [o || {}], []);
      if (!Array.isArray(r)) return [];
      if (!r.length) return r;
      var q = Object.assign({}, o || {}, { kinds: ['snap', 'step'] });
      delete q.unit;
      var rates = {};
      flJournal.read(q).forEach(function (e) { if (e && Number(e.rate) > 0) rates[e.t + '|' + e.m] = Number(e.rate); });
      return r.map(function (s) { return s && rates[s.t + '|' + s.m] ? Object.assign({}, s, { rate: rates[s.t + '|' + s.m] }) : s; });
    },
    /// The steps under way right now (written, not answered yet): never "interrupted", only "still going".
    running: function () { var r = flJournal._call('journalOpen', [], []); return Array.isArray(r) ? r : []; },
    /* The steps Foxy was killed in the middle of: the `killed` entries each launch writes for a step still open, since
     * `from`, each with its step (`step`) when the journal still has it, and none that was followed by its recovery: the
     * same request sent again and answered (its retry group, `g`), or a restore at that mint (NUT-09) after it, or its
     * payment settled since: a melt whose row (`h` its quote) now says paid or failed, whose "did not go" row was written, or
     * whose quote has left the held melts (`K.melting`: a melt is never sent without its hold, and the relaunch's sweep
     * drops the hold once the mint answers); a claim whose row (`qh`) has settled. */
    killed: function (from) {
      var kills = flJournal.read({ from: Number(from) || 0, kinds: ['killed'] });
      if (!kills.length) return [];
      var after = flJournal.read({ from: kills[0].t - 7 * 86400000, kinds: ['step', 'done', 'restore'] });
      var steps = {};
      after.forEach(function (e) { if (e && e.k === 'step') steps[e.i] = e; });
      var okDone = {};
      after.forEach(function (e) { if (e && e.k === 'done' && e.ok) okDone[e.of] = true; });
      var rowState = flJournal._rowStates(kills[0].t - 7 * 86400000);
      var melting = null;
      var heldMelt = function (q) {
        if (!melting) { try { melting = load(K.melting, []) || []; } catch (e) { melting = []; } }
        return !Array.isArray(melting) || melting.some(function (h) { return h && h.quote === q; });
      };
      var settled = function (s) {
        if (!s) return false;
        if (s.op === 'melt' && typeof s.q === 'string' && s.q) {
          var r = rowState['h:' + s.q];
          if (r && (r.st === 'success' || r.st === 'failed')) return true;
          if (rowState['h:dng-' + s.q] || rowState['dng:' + s.q]) return true;
          return !heldMelt(s.q);
        }
        if (s.op === 'mint' && typeof s.qh === 'string' && s.qh) {
          return s.qh.split(',').every(function (qh) { var q = rowState['q:' + qh]; return !!q && (q.set === true || q.st === 'success'); });
        }
        return false;
      };
      return kills.filter(function (k) {
        if (!k) return false;
        var s = steps[k.of] || null;
        var mint = String(k.m || (s && s.m) || '');
        if (settled(s)) return false;
        return !after.some(function (e) {
          if (!e || e.t < k.t) return false;
          if (e.k === 'restore' && mint && e.m === mint && e.st === 200) return true;
          return e.k === 'step' && s && s.g && e.g === s.g && e.i !== s.i && okDone[e.i];
        });
      }).map(function (k) { return Object.assign({}, k, { step: steps[k.of] || null }); });
    },
    /* Each history row's newest `tx` entry since `from`, by `h:<hash>` or `q:<qh>`, and each "did not go" (`dng`) entry by
     * `dng:<quote>`: what `killed` asks of a payment's row. */
    _rowStates: function (from) {
      var out = {};
      flJournal.read({ from: Number(from) || 0, kinds: ['tx', 'dng'] }).forEach(function (e) {
        if (!e) return;
        if (e.k === 'dng') { if (e.q) out['dng:' + e.q] = e; return; }
        if (e.h) out['h:' + e.h] = e; else if (e.qh) out['q:' + e.qh] = e;
      });
      return out;
    },
    /// When the journal's record begins (ms), from its oldest entry; 0 with no journal or nothing in it.
    since: function () {
      var r = flJournal.read({ limit: 0 });
      return r.length && Number(r[0].t) > 0 ? Number(r[0].t) : 0;
    },
    /// `{ bytes, entries, chunks, first, last, faults, open }` (`first` and `last` are chunk numbers), or null with no journal.
    stats: function () { var r = flJournal._call('journalStats', [], null); return r && typeof r === 'object' ? r : null; },
    /// The `qh` a claim's quote id is kept under (its id itself never is).
    quoteRef: function (id) { var r = flJournal._call('quoteRef', [String(id || '')], ''); return typeof r === 'string' ? r : ''; },
    /// Archive rows (history rows past the 500-row cap or CLEAR HISTORY) whose hash, payment hash, quote or quick code match.
    archived: function (ref) {
      if (!ref) return [];
      var r = flJournal._call('archiveFind', [String(ref)], []);
      return Array.isArray(r) ? r : [];
    },
    /* History rows as the journal wrote them, one per row (`h`, or `qh` for a row that came in), from its `tx` entries:
     * a row is written once and again at each change (`amendTx`, `amend: true`), so each is counted once, with its newest
     * state, at the time it was first written (`t`); a row first written before `from` (only its changes are here) is
     * left out, as its money moved before then. `fee`s are kept one per row the same way (`fee`, the newest), and in the order
     * they were written (`fees`: [{ t, amt, amend }]). Entries as `read` takes them. */
    rows: function (o) {
      var list = flJournal.read(Object.assign({}, o || {}, { kinds: ['tx', 'fee'] }));
      var by = {};
      var order = [];
      var fees = {};
      var feeLog = {};
      list.forEach(function (e) {
        if (!e) return;
        var key = e.h ? 'h:' + e.h : e.qh ? 'q:' + e.qh : '';
        if (!key) return;
        // a row's fee is written again whenever it is set or changes (an on-chain send's fee known at settle, a top-up fee
        // charged to it later): the newest entry is the row's fee, never their sum (the journal is read in write order)
        if (e.k === 'fee') {
          // (and each in turn, with when it was written: the worst case counts a fee in the gap it was charged in)
          (feeLog[key] = feeLog[key] || []).push({ t: Number(e.t) || 0, amt: Math.round(Number(e.amt) || 0), amend: !!e.amend });
          fees[key] = e;
          return;
        }
        if (!by[key]) {
          if (e.amend) { by[key] = { skip: true }; return; }
          by[key] = { t: e.t, e: e };
          order.push(key);
        } else if (!by[key].skip) by[key].e = e;
      });
      return order.map(function (key) {
        var r = by[key];
        return Object.assign({}, r.e, { t: r.t, newest: r.e.t, fee: fees[key] ? Number(fees[key].amt) || 0 : 0, fees: feeLog[key] || [] });
      });
    },
  };

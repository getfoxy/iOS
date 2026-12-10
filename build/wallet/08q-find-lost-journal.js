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
    /// `[{ t, m, u, n, why }]`: the balances the journal saw.
    snapshots: function (o) { var r = flJournal._call('journalSnapshots', [o || {}], []); return Array.isArray(r) ? r : []; },
    /// The steps written and not marked done right now.
    open: function () { var r = flJournal._call('journalOpen', [], []); return Array.isArray(r) ? r : []; },
    /// `{ bytes, entries, chunks, first, last, faults, open }`, or null with no journal.
    stats: function () { var r = flJournal._call('journalStats', [], null); return r && typeof r === 'object' ? r : null; },
    /// The `qh` a claim's quote id is kept under (its id itself never is).
    quoteRef: function (id) { var r = flJournal._call('quoteRef', [String(id || '')], ''); return typeof r === 'string' ? r : ''; },
  };

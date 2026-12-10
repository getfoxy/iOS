    /* ---- the money journal and the archive (08p-journal.js; JOURNAL-API.md in the Build 33 reports) ----
     *
     * Reads only, for FIND LOST MONEY and REPORT A PROBLEM, and the books check's result written by the app. `journalHelp` is
     * the one way out of the phone: what a help request may carry, never a balance, a key, a piece or an unclaimed quote. */
    journalRead: function (opts) { return journalRead(opts); },
    journalFor: function (ref, opts) { return journalFor(ref, opts); },
    journalSnapshots: function (opts) { return journalSnapshots(opts); },
    journalOpen: function () { return journalOpen(); },
    journalHelp: function (opts) { return journalHelp(opts); },
    journalStats: function () { return journalStats(); },
    quoteRef: function (id) { return quoteRef(id); },
    /* The books check (16-history-lists.js `histAudit`): written when its result changes, and once at launch. */
    journalBooks: function (r) {
      var o = r || {};
      var f = /** @type {any} */ ({ m: canonicalMint(String(o.mint || mintUrl || '')), off: Math.round(Number(o.off) || 0), whole: !!o.whole,
        bal: Math.round(Number(o.bal) || 0) });
      if (o.unit && o.unit !== 'sat') f.u = String(o.unit);
      return journal('books', f) > 0;
    },
    archiveRead: function (opts) { return archiveRead(opts); },
    archiveFind: function (ref) { return archiveFind(ref); },
    archiveHelp: function (row) { return archiveHelp(row); },

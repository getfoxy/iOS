  /* ---- REPORT A PROBLEM's one door to the money journal (Build 33; the journal is b33/journal, JOURNAL-API.md) ----------
   *
   * The only place 08q-problem.js reads the journal. It asks the journal's own help call (`journalHelp`, which already
   * keeps only the fields safe for a help request) for the entries around one payment, or for the last half hour, and
   * gives back `{ v, from, to, b, entries }`. Where the journal is not in this build (or answers nothing), null: the report
   * goes without it and says so. Every entry is held to the help list again in 08q-problem.js (`problemJournalEntry`), so
   * a field the journal let through by mistake still never leaves. */
  var PROBLEM_JOURNAL_AROUND_MS = 30 * 60 * 1000;

  // `ref`: a history row's hash (the journal matches a melt quote and a claim's quote by its hash, `qh`, itself)
  function problemJournalWindow(ref, now) {
    var W = typeof FoxyWallet !== 'undefined' ? FoxyWallet : null;
    if (!W || typeof W.journalHelp !== 'function') return Promise.resolve(null);
    var at = Number(now) || Date.now();
    var opts = ref ? { ref: String(ref), around: PROBLEM_JOURNAL_AROUND_MS }
      : { from: at - PROBLEM_JOURNAL_AROUND_MS, to: at };
    var got;
    try { got = W.journalHelp(opts); } catch (e) { return Promise.resolve(null); }
    return Promise.resolve(got).then(function (j) {
      if (!j || typeof j !== 'object' || !Array.isArray(j.entries)) return null;
      return { v: 1, from: Number(j.from) || 0, to: Number(j.to) || 0, b: String(j.b || ''), entries: j.entries };
    }, function () { return null; });
  }


    /* ---- REPORT A PROBLEM: replies (08r-problem-reply.js) ----
     *
     * `problemReplyCheck({ busy })` asks the collector over Tor whether the team replied to a case (at most once an hour,
     * never while `busy()` is true) and resolves { asked, found, skipped }; `problemReplySeen(code)` marks a reply read. */
    problemReplyCheck: function (opts) { return problemReplyCheck(opts); },
    /* (Build 34) the screen's quick lookup while it shows a case waiting on the team (`problemReplyWatch`), and which of
     * the cases it shows wait (`problemWaiting`) */
    problemReplyWatch: function (code, opts) { return problemReplyWatch(String(code), opts); },
    problemWaiting: function (codes) { return problemWaiting(codes); },
    problemReplyWatchEnd: function (watch) { return problemReplyWatchEnd(watch); },
    problemReplySeen: function (code) { return problemCaseUpdate(String(code), { n: false }); },
    // the team's words as the phone keeps them (the collector's own rule, tests/fixtures/reply-plain-vectors.json)
    problemReplyPlain: function (text) { return problemReplyPlain(text); },

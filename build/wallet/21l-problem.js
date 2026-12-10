
    /* ---- REPORT A PROBLEM (08q-problem.js, docs/PROBLEM-REPORTS.md) ----
     *
     * `problemBuild(opts)` makes the details bundle once, from its allowlists, and resolves { body, code, notes, bytes }:
     * `body` is the exact text WHAT'S SENT shows and the only text `problemSend(body)` will send (the case code is kept
     * with its date once the collector took it). `problemCases()` lists the codes kept; `problemCheck(body)` is the
     * collector's own check of a text ('' where it holds). */
    problemBuild: function (opts) {
      return problemInfo().then(function (info) { return problemBuild(opts, info); });
    },
    problemSend: function (body) { return problemSend(body); },
    // the case code and its proof of work, started as REPORT A PROBLEM opens (nothing is read or sent)
    problemPrepare: function () { problemPrepare(); },
    problemCases: function () { return problemCases(); },
    problemCheck: function (body) { return problemCheck(body); },
    // whether a text holds recovery words (08q-problem-words.js): the report screen's and the help chat's one rule
    wordsHeld: function (text) { return wordsHeld(text); },

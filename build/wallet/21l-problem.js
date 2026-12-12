
    /* ---- REPORT A PROBLEM (08q-problem.js, docs/PROBLEM-REPORTS.md) ----
     *
     * `problemBuild(opts)` makes the details bundle once, from its allowlists, and resolves { body, code, notes, bytes }:
     * `body` is the exact text WHAT'S SENT shows and the only text `problemSend(body)` will send (the case code is kept
     * with its date once the collector took it). `problemCases()` lists the codes kept; `problemCheck(body)` is the
     * collector's own check of a text ('' where it holds). */
    problemBuild: function (opts) {
      return problemInfo().then(function (info) { return problemBuild(opts, info); });
    },
    problemSend: function (body, opts) { return problemSend(body, opts); },
    // how long one send waits for the phone's answer (08q-problem.js PROBLEM_SEND_WAIT_MS): the chat's wheel waits longer
    problemSendWaitMs: function () { return PROBLEM_SEND_WAIT_MS; },
    // (tests) a shorter wait for the phone's answer, so a slow send can be played in seconds
    _problemSendWaitSet: function (ms) { PROBLEM_SEND_WAIT_MS = Number(ms) > 0 ? Number(ms) : 100000; },
    // the case code and its proof of work, started as REPORT A PROBLEM opens (nothing is read or sent)
    problemPrepare: function () { problemPrepare(); },
    // each with its reply once there is one (08r-problem-reply.js), never its secret; a case still pending (sent, no yes
    // heard) is not shown
    problemCases: function () { return problemCases().filter(function (c) { return !c.p; }).map(problemCaseShown); },
    problemCheck: function (body) { return problemCheck(body); },
    // whether a text holds recovery words (08q-problem-words.js): the report screen's and the help chat's one rule
    wordsHeld: function (text) { return wordsHeld(text); },

    /* ---- ASK FOXY's help threads (08s-help.js, docs/HELP-CHAT.md) ----
     *
     * `helpThreads()` the threads kept on this phone (never a secret); `helpThreadOpen(code, kind, lines)` a report's thread
     * once it is sent; `helpThreadAdd(code, line)` one line more; `helpUnseen()` / `helpSeen(code?)` the team's lines not
     * yet seen; `helpAnswerBuild(code, id, ctx)` the exact answer to a request, `helpAnswerSend(code, id, body | null)`
     * APPROVE with that text or DENY. */
    helpThreads: function () { return helpThreads(); },
    helpThreadOpen: function (code, kind, lines) { return helpThreadOpen(String(code), kind, lines); },
    helpThreadAdd: function (code, line) { return helpThreadAdd(String(code), line); },
    helpUnseen: function () { return helpUnseen(); },
    helpSeen: function (code) { return helpSeen(code == null ? '' : String(code)); },
    helpAnswerBuild: function (code, id, ctx) { return helpAnswerBuild(String(code), String(id), ctx); },
    helpAnswerSend: function (code, id, body) { return helpAnswerSend(String(code), String(id), body == null ? null : String(body)); },
    // the fixed lists, for the screen's words and the tests
    helpKinds: function () { return Object.keys(HELP_KINDS); },
    helpPresets: function () { return JSON.parse(JSON.stringify(HELP_PRESETS)); },
    helpSingle: function () { return Object.keys(HELP_SINGLE); },
    helpRules: { requestRead: helpRequestRead, answerCheck: helpAnswerCheck, teamTake: helpTeamTake, plainReply: helpPlainReply,
      tidy: helpTidy, keepS: HELP_KEEP_S, threadsMax: HELP_THREADS_MAX, linesMax: HELP_LINES_MAX, clear: helpClear },

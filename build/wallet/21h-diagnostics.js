    /* ---- beta reports (08j-diagnostics.js) ----
     *
     * `diagStep(step, began, outcome, { code, counts, mint, card })` hands one step to the phone, which keeps it only
     * when every field is on its lists; `diagReports(op)` reads or sets the switch ('state', 'seen', 'on', 'off',
     * 'clear'); `diagMintName(url)` is a shipped mint's name or "other". */
    diagStep: function (step, began, outcome, more) { diagStep(step, began, outcome, more); },
    diagReports: function (op) { return diagReports(op); },
    onDiag: function (fn) {
      FoxyWallet._onDiag = typeof fn === 'function' ? fn : null;
      if (FoxyWallet._onDiag && diagView) { try { FoxyWallet._onDiag(diagView); } catch (e) {} }
    },
    diagMintName: function (url) { return diagMintName(url); },
    // (Build 32) how a card's flow ended, from its error (`diagCardOutcome`): for the app's `card.pay` and `card.pickup`
    diagCardOutcome: function (e) { return diagCardOutcome(e); },
    // (Build 33) FIND LOST MONEY's outcome and REPORT A PROBLEM's (b33/find-lost and b33/report call these), a screen's name for the
    // beta reports, and a step that may run for days (an offline payment)
    diagFindLost: function (path, answer, began) { diagFindLost(path, answer, began); },
    diagReportProblem: function (outcome, began, code) { diagReportProblem(outcome, began, code); },
    diagScreenName: function (name) { return diagScreenName(name); },
    // (a test's way to `diagLong`, DIAG_HOUR_MS: tests/diagnostics-reports.js)
    _diagLong: function (step, began, outcome, more) { diagLong(step, began, outcome, more); },

    /* ---- beta reports (08j-beta.js) ----
     *
     * `betaStep(step, began, outcome, { code, counts, mint, card })` hands one step to the phone, which keeps it only
     * when every field is on its lists; `betaReports(op)` reads or sets the switch ('state', 'seen', 'on', 'off',
     * 'clear'); `betaMintName(url)` is a shipped mint's name or "other". */
    betaStep: function (step, began, outcome, more) { betaStep(step, began, outcome, more); },
    betaReports: function (op) { return betaReports(op); },
    onBeta: function (fn) {
      FoxyWallet._onBeta = typeof fn === 'function' ? fn : null;
      if (FoxyWallet._onBeta && betaView) { try { FoxyWallet._onBeta(betaView); } catch (e) {} }
    },
    betaMintName: function (url) { return betaMintName(url); },
    // (Build 32) how a card's flow ended, from its error (`betaCardOutcome`): for the app's `card.pay` and `card.pickup`
    betaCardOutcome: function (e) { return betaCardOutcome(e); },
    // (Build 33) FIND LOST MONEY's outcome and REPORT A PROBLEM's (b33/find-lost and b33/report call these), a screen's name for the
    // beta reports, and a step that may run for days (an offline payment)
    betaFindLost: function (path, answer, began) { betaFindLost(path, answer, began); },
    betaReportProblem: function (outcome, began, code) { betaReportProblem(outcome, began, code); },
    betaScreenName: function (name) { return betaScreenName(name); },
    // (a test's way to `betaLong`, BETA_HOUR_MS: tests/beta-reports.js)
    _betaLong: function (step, began, outcome, more) { betaLong(step, began, outcome, more); },

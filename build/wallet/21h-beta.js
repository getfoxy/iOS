    /* ---- beta reports (08j-beta.js) ----
     *
     * `betaStep(step, began, outcome, { code, counts, mint, card })` hands one step to the phone, which keeps it only
     * when every field is on its lists; `betaReports(op)` reads or sets the switch ('state', 'seen', 'on', 'off',
     * 'clear'); `betaMintName(url)` is a shipped mint's name or "other". */
    betaStep: function (step, began, outcome, more) { betaStep(step, began, outcome, more); },
    betaReports: function (op) { return betaReports(op); },
    betaMintName: function (url) { return betaMintName(url); },
    // (Build 32) how a card's flow ended, from its error (`betaCardOutcome`): for the app's `card.pay` and `card.pickup`
    betaCardOutcome: function (e) { return betaCardOutcome(e); },

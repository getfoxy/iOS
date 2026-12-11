    /* ---- SOMETHING NEW (08s-something-new.js) ----
     *
     * `newView` { on, phone } for the switch in SETTINGS; `newFirstAsk` the one ask by itself on the first home screen ('on',
     * 'off', 'done', or 'later' when `still()` says the screen is no longer free); `newTurnOn` ('on' or 'refused'), `newTurnOff`; `newSettle` at each home screen; `newBackground` the
     * wake's work, called by the phone (SomethingNewWake.swift). */
    newView: function () { return newView(); },
    newFirstAsk: function (o) { return newFirstAsk(o); },
    newTurnOn: function () { return newTurnOn(); },
    newTurnOff: function () { return newTurnOff(); },
    newSettle: function () { return newSettle(); },
    newBackground: function (o) { return newBackground(o); },
    _newOutstanding: function (nowMs) { return newOutstanding(nowMs); },
    // (the suites) whether the background look holds route changes back now, and the next day's listen as the page will ask it
    _newLooking: function () { return newLooking(); },
    _cidIdsNext: function (nowMs, ids, day) { return cidIdsNext(nowMs, ids, day); },

    // (the suites: tests/wake-collect.js) what was made ready for the wake, by quote, and the tidy
    _prepLoad: function (quoteId) { return prepLoad(quoteId); },
    _prepKeys: function () { return prepKeys(); },
    _prepTidy: function (nowMs) { return prepTidy(nowMs); },
    _prepLater: function (w, rec) { return prepLater(w, rec); },

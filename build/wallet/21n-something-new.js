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
    /* (outside audit #2 OPEN-H9 b) Foxy came to the front during the wake (SomethingNewWake.swift `cameToFrontDuringRun`): the
     * route is taken in again at once, so the person does not wait out the run's time; the look's own work goes on. */
    _newLookEnd: function () { newLookingUntil = 0; return true; },
    _cidIdsNext: function (nowMs, ids, day) { return cidIdsNext(nowMs, ids, day); },
    _cidCopySecret: function (markHex, day, kind) { return cidCopySecret(markHex, day, kind); },
    _cidCopyPub: function (markHex, day, kind) { return cidCopyPub(markHex, day, kind); },
    _cidMarksPump: function (today) { return cidMarksPump(today); },
    _newMarksLoad: function (today) { return newMarksLoad(today); },
    _newMarksAdd: function (entries, today) { return newMarksAdd(entries, today); },
    _newMarksSync: function (today) { return newMarksSync(today); },

    // (the suites: tests/wake-collect.js) what was made ready for the wake, by quote, and the tidy
    _prepLoad: function (quoteId) { return prepLoad(quoteId); },
    _prepKeys: function () { return prepKeys(); },
    _prepTidy: function (nowMs) { return prepTidy(nowMs); },
    _prepLater: function (w, rec) { return prepLater(w, rec); },

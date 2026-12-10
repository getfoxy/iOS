    /* ---- SOMETHING NEW (08s-something-new.js) ----
     *
     * `newView` { on, phone } for the switch in SETTINGS; `newFirstAsk` the one ask by itself on the first home screen ('on',
     * 'off' or 'done'); `newTurnOn` ('on' or 'refused'), `newTurnOff`; `newSettle` at each home screen; `newBackground` the
     * wake's work, called by the phone (SomethingNewWake.swift). */
    newView: function () { return newView(); },
    newFirstAsk: function () { return newFirstAsk(); },
    newTurnOn: function () { return newTurnOn(); },
    newTurnOff: function () { return newTurnOff(); },
    newSettle: function () { return newSettle(); },
    newBackground: function (o) { return newBackground(o); },
    _newOutstanding: function (nowMs) { return newOutstanding(nowMs); },


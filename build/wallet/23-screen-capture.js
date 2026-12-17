    /* ---- the screen being recorded, mirrored or photographed -------------
     *
     * Nothing here: the seed words are on the phone's own screens (SeedScreens.swift), which hide them while the screen is
     * recorded and say what a screenshot holds. The page's blur for `[data-foxy-secret]`, with no such element left in it,
     * its listeners, with nobody listening, and its question at start, whose answer nothing read, were taken out (red team
     * CAP-M3). The phone's pushes (`FoxyBridge.pushCapture`, `pushScreenshot`) ask for `_captured` and `_screenshot` first,
     * and find none. */

    /* 'sent' or 'received'. The native side turns it into fixed words; it no
     * longer takes text from the page, which let any script post anything. */
    notify: function (kind) {
      var mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy;
      if (!mh || (kind !== 'sent' && kind !== 'received')) return false;
      FoxyStore.post({ action: 'notify', id: 'n' + Date.now(), kind: kind });
      return true;
    },

    startPreview: function (el, onCode) {
      var mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy;
      if (!mh || !el) return false;
      var r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) return false;
      FoxyWallet._onLive = onCode || null;
      FoxyStore.post({
        action: 'previewStart', id: 'p' + Date.now(),
        x: Math.round(r.left), y: Math.round(r.top),
        w: Math.round(r.width), h: Math.round(r.height),
      });
      return true;
    },

    stopPreview: function () {
      var mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy;
      FoxyWallet._onLive = null;
      if (mh) FoxyStore.post({ action: 'previewStop', id: 'p' + Date.now() });
    },

    /** @type {?function(string): void} */
    _onPreviewRefused: null,
    /* The native side would not put the camera where it was asked to. */
    _previewRefused: function (why) {
      if (FoxyWallet._onPreviewRefused) FoxyWallet._onPreviewRefused(String(why || ''));
    },

    /** @type {?function(string): void} */
    _onLive: null,
    _liveScan: function (text) {
      /* Said when nobody is listening. The camera reading a code and the page
       * doing nothing with it looks, from the chair, exactly like the camera
       * reading nothing. */
      if (!FoxyWallet._onLive) {
        console.warn('[foxy] scan: the camera read a code and no screen was waiting for one');
        return;
      }
      FoxyWallet._onLive(String(text || ''));
    },

    /* PASTE has no control of the phone's own over it any more: every PASTE reads the clipboard through `clipboard` (the
     * phone's read, where iOS asks "Allow Paste" each time and a seed phrase never reaches the page). The keeper's choice,
     * 2026-11-24: no check run in the page could keep a near-invisible system button honest. */

    /* ---- NAME CARD's field, typed into with the phone's own keyboard ---------------------------------------------------------
     *
     * A web view raises its keyboard only for a field focused inside a person's touch, and NAME CARD comes up after one has ended
     * (the card's sheet, the welcome's SET UP CARD), so the page's field took the focus and no keyboard came. The phone lays a
     * field of its own over the page's, drawn the same, with its keyboard up (Foxy/Bridge/NameFieldHost.swift). The page stays
     * the field's owner: every change typed there comes back here (`_nameTyped`), RETURN is the screen's own NEXT (`_nameDone`),
     * and the phone says when it took its field away by itself, going to the background (`_nameGone`).
     *
     * `el` is the page's field (`data-foxy-name="1"`), inside its box (`data-foxy-name-box="1"`); `o.max`, how many characters it
     * takes, counted as the page counts them. False where there is no phone (a browser, the suites with none): the page focuses
     * its own field, as it always did. `o.onRefused` is told where the phone would not lay it there. */
    nameFieldAvailable: function () {
      return !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy);
    },

    startNameField: function (el, o) {
      var opts = o || {};
      if (!FoxyWallet.nameFieldAvailable() || !el || !el.closest) return false;
      var box = el.closest('[data-foxy-name-box="1"]');
      if (!box) return false;
      var r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
      if (r.width < 30 || r.height < 10 || b.width < r.width || b.height < r.height) return false;
      var turn = (FoxyWallet._nameTurn || 0) + 1;
      FoxyWallet._nameTurn = turn;
      FoxyWallet._onNameTyped = opts.onText || null;
      FoxyWallet._onNameDone = opts.onDone || null;
      FoxyWallet._onNameGone = opts.onGone || null;
      FoxyWallet._onNameAgain = opts.onAgain || null;
      bridgeAsk('nameFieldStart', {
        x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height),
        bx: Math.round(b.left), by: Math.round(b.top), bw: Math.round(b.width), bh: Math.round(b.height),
        max: Math.max(1, Math.min(256, Number(opts.max) || 24)),
      }, 5000).then(null, function (e) {
        // a later ask, or a stop, has the say
        if (FoxyWallet._nameTurn !== turn) return;
        if (opts.onRefused) opts.onRefused(String((e && e.message) || ''));
      });
      return true;
    },

    stopNameField: function () {
      FoxyWallet._nameTurn = (FoxyWallet._nameTurn || 0) + 1;
      FoxyWallet._onNameAgain = null;
      FoxyWallet._onNameTyped = null;
      FoxyWallet._onNameDone = null;
      FoxyWallet._onNameGone = null;
      if (FoxyWallet.nameFieldAvailable()) bridgeAsk('nameFieldStop', {}, 5000).then(null, function () {});
    },

    // which ask is the latest: a refusal of an older one is not this screen's
    _nameTurn: 0,
    /** @type {?function(): void} */
    _onNameAgain: null,
    // the phone: Foxy is in front again after NAME CARD's field was refused for not being so (REVIEW-b4-paste F3)
    _nameAgain: function () {
      if (FoxyWallet._onNameAgain) FoxyWallet._onNameAgain();
    },
    /** @type {?function(string): void} */
    _onNameTyped: null,
    /** @type {?function(): void} */
    _onNameDone: null,
    /** @type {?function(): void} */
    _onNameGone: null,
    _nameTyped: function (text) {
      if (FoxyWallet._onNameTyped) FoxyWallet._onNameTyped(String(text == null ? '' : text));
    },
    _nameDone: function () {
      if (FoxyWallet._onNameDone) FoxyWallet._onNameDone();
    },
    _nameGone: function () {
      var gone = FoxyWallet._onNameGone;
      FoxyWallet._nameTurn = (FoxyWallet._nameTurn || 0) + 1;
      FoxyWallet._onNameTyped = null;
      FoxyWallet._onNameDone = null;
      FoxyWallet._onNameGone = null;
      if (gone) gone();
    },

    onResume: function (fn) { FoxyWallet._onResume = fn || null; },
    /** @type {?function(number): void} */
    _onResume: null,

    /* Back from the background, with the seconds away the native side measured.
     *
     * The app is told first. It confirms the connection before anything asks a
     * mint, and runs resumeSweeps after. The sweeps used to run first: on a
     * connection that no longer worked each waited out its own timeout, and the
     * app heard nothing until they had. */
    _resumed: function (away) {
      // secrets from the phone that no operation used do not outlive a trip to the background
      clearNativeSecrets(false, false);
      // a payment out by tap waits from now: the time away does not count (review of b4/radio M1)
      FoxyWallet._tapSendResumed();
      /* Nor does the circuit kept ready: iOS closes what a suspended app had
       * open, so it is opened again now, as Foxy comes to the front, on the
       * guess that the person is about to pay or be paid. With Tor still
       * coming back this does nothing, and Tor coming up asks again.
       * Only after a real trip away (`away` over 0): a focus taken and given back (a card's sheet, Face ID) suspended
       * nothing, Tor and the phone's kept connection are as they were, and the one kept is still good. Let go there, it
       * was one circuit and one question to the mint thrown away for every card's sheet: 32 of the 96 opened in a
       * phone's session (2026-11-28). */
      var trip = (Number(away) || 0) > 0;
      if (trip) dropSpare();
      // the moment Foxy came to the front, for the Ecash ID's "landed N s after" log line (`cidLandedSaid`)
      if (trip) cidFrontNow();
      // a real trip opens one whatever the count of unused ones (`warmSpareSoon`'s `trip`), one a trip
      warmSpareSoon(trip);
      // (Build 31) and the road kept open for a card's tap, where one may come: stopped as Foxy was put away (`keepStop`)
      keepWake();
      // a late copy's wait still running (nothing stopped it as Foxy left): the time away does not count toward it
      cidCopyLaterStop((Number(away) || 0) * 1000);
      // the Ecash ID's inbox was closed with the rest as Foxy left: the next listen opens it, whatever the catch-up says
      cidListenGone();
      // and the newest block header for the cards, if the one kept has grown old while the app was away
      headerLater();
      if (FoxyWallet._onResume) {
        FoxyWallet._onResume(Number(away) || 0);
        return;
      }
      FoxyWallet.resumeSweeps();
    },

    /* Claim anything paid while the app was away, settle any melt still in
     * flight, restore any swap whose answer was lost, and give an interrupted
     * mint switch another go. */
    resumeSweeps: function () {
      var awayNow = function () { FoxyWallet._sweepAway().then(null, function () { return []; }); };
      /* The Ecash ID's catch-up first, apart from the sweeps and before them (Build 30): its inbox listens now (once Foxy
       * is unlocked: `cidListenIfOpen`) and its outbox goes, not behind two to three minutes of mints asked one by one. The
       * rest of it (a payment being made when Foxy closed, after the swaps are rebuilt) stays after them (`cidCatchUp`). */
      cidCatchUpFirst();
      // (each step paused after only when it asked a mint something: `sweepStep`)
      return sweepStep(function () { return FoxyWallet.sweepQuotes({ awayLater: true }); })()
        .then(sweepStep(function () { return FoxyWallet.sweepMelts(); }))
        .then(function (settled) { return (Array.isArray(settled) && settled.length > 0) ? sweepStep(function () { return FoxyWallet.sweepQuotes({ awayLater: true }); })() : null; })
        .then(function () { return FoxyWallet.recoverSwaps(); })
        // a store short of room: sent tokens the mint says are claimed let go from their notes (`tidySentTokens`)
        .then(function () { return tidySentTokens().then(null, function () { return 0; }); })
        // and a till's, waited for by nobody: a cashier's outbox sent, a keeper listening again (08d-till.js),
        // and any open 24-hour Cashu-code requests checked on relays (`reqListen`)
        .then(function () { tillCatchUp(); cidCatchUp(); tipOnRoute(); cdCatchUp(); FoxyWallet.reqListen().catch(function () {}); })
        .catch(function (e) { console.warn('[foxy] resume sweep:', e && e.message); })
        /* After the melts are settled, so a crossing whose melt was cut has
         * been paid or given back by the time its note is looked at. */
        .then(function () { return (mintUrl && FoxyWallet.crossingsWaiting()) ? FoxyWallet.catchUpCrossings() : null; })
        /* And then the invoices made at other mints (`_sweepAway`), waited for by nobody: a mint that does not answer
         * holds back none of the above, nor what the page does once it is done. Told to the page as it lands. */
        .then(function (r) { awayNow(); return r; }, function (e) { awayNow(); throw e; });
    },

    /* There is no wallet-wide event stream: a mint has no account to watch.
     * Kept so the app's listenWallet() call is harmless. */
    listen: function () { return function () {}; },

    expiry: { receive: 900, split: 900 },
  };


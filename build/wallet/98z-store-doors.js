  /* ---- the screen door: nothing reaches the screen before what was written before it is on disk ----
   *
   * Nothing another party can act on leaves the wallet until every write made before it is durable (docs/STORAGE.md,
   * "The one rule"). What leaves by the bridge is held by native (Foxy/WebStore/StoreGate.swift). What leaves by the
   * screen (something payable, something spendable, and the word that money has arrived) is held here, in one place:
   *
   *   - every public call that returns a promise resolves only after FoxyStore.settled(), so an invoice, an address, a
   *     token or a PAID is shown once the records it rests on are on disk. A rejection passes at once: nobody can act on
   *     a refusal, and while the store is stalled the person must see its words, not a wallet that hangs;
   *   - every hook the wallet tells the app things through (STORE_WAIT_HOOKS) is stored already wrapped, whoever sets
   *     it and however it is later called (read into a variable first, as well), and calls the app's function
   *     only after settled(). The hooks on STORE_FREE_HOOKS stay synchronous: each says something that stays in this
   *     phone and promises nothing (or, for `_onArm` and `_onOfflineOffer`, must be heard at the very step);
   *   - the callbacks given to onRequestPaid, watch and payRequest wait the same way.
   *
   * With no native store (a browser or a test, MODE 0) there is no door: settled() would resolve at once, and nothing
   * here is installed. */
  var STORE_WAIT_HOOKS = [
    '_onArriving', '_onAtRisk', '_onCardKeptLost', '_onCardPicked', '_onCardWaiting', '_onCarry', '_onCashuIdArriving', '_onCashuIdPaid',
    '_onCashuIdUnblinded', '_onCaughtUp', '_onChangeStuck', '_onChangeTaken', '_onClaimTrouble', '_onConvertDue',
    '_onHistoryChanged', '_onLateClaim', '_onMoveFinished', '_onSendRebuilt', '_onSetAside', '_onSpentElsewhere',
    '_onSwept', '_onTakenBack', '_onTapChange', '_onTapPaid', '_onTrustLost', '_onTrustSettled',
  ];
  /* Each with its reason (tests/store-doors.js holds the two lists to every `_on` hook the wallet calls). */
  var STORE_FREE_HOOKS = {
    _onArm: 'the moment the store-full suites shut the store: waiting would move it past the step it marks',
    _onOfflineOffer: 'the payer’s link is open with a clock on it; its answer is asked, not money reported',
    _onStorageFull: 'a refusal: nothing was sent',
    _onCard: 'what the card sheet says while the card is held; every card command is held natively',
    _onCashuIdOffer: 'a contact offered to this phone: nothing payable leaves',
    _onChangeMaking: 'progress words while change is made',
    _onLive: 'a code the camera read, for the screen that asked',
    _onMintConnected: 'a mint answered, or did not',
    _onMintDown: 'a mint is not answering',
    _onMintTrouble: 'a mint’s keys look wrong: a warning',
    _onNameAgain: 'Foxy back in front after a name field was refused for not being in front: the page measures again',
    _onNameDone: 'RETURN on NAME CARD’s field of the phone’s own: the screen’s NEXT, which a person presses',
    _onNameGone: 'NAME CARD’s field of the phone’s own was taken down as Foxy went',
    _onNameTyped: 'a card’s name being typed in the phone’s own field: kept on this phone only',
    _onPaste: 'text the paste button read',
    _onPasteAgain: 'Foxy back in front after the paste button was refused for not being in front: the page measures again',
    _onPreviewRefused: 'the camera could not be placed',
    _onPrivacy: 'the route changed',
    _onResume: 'the app came back',
    _onShaken: 'the phone was shaken',
    _onSpareFailed: 'a spare circuit could not be opened',
    _onTapQuote: 'a price asked by the phone at the other end of a tap: nothing leaves on it',
    _onTapTerms: 'terms asked by the phone at the other end of a tap: nothing leaves on it',
    _onTurned: 'the phone was turned over',
  };
  /* Public calls whose function argument is told about money (a payment's stages, PAID) and so waits as a hook does,
   * by argument position. The other callbacks (a fee asked of two mints, a restore's progress, a lightning address
   * looked up, the camera and paste controls, a card session's own steps) say nothing payable or paid. */
  var STORE_WAIT_CALLBACKS = {
    onRequestPaid: 0, watch: 1, payRequest: 1, pay: 1, payLnurl: 3, payAddress: 3, moveRun: 1, carryHome: 2,
    swapRun: 1, swapUnits: 4, convertOne: 0, onchainPay: 2, cardLoadAcross: 2,
  };

  /* Public calls that only read a figure on this phone: never anything payable or spendable, never the word that money
   * has arrived. While the store cannot save they answer at once, so the home screen still shows its balance beside
   * the CANNOT SAVE card (they waited for settled(), which waits through a stall, and so never answered at all). When
   * the store can save they wait as every call does. A list of names, never a guess from what a call does. */
  var STORE_READ_CALLS = {
    balanceSats: 'the balance at this mint, a figure',
    rate: 'the price, from the public feed',
  };
  var storeReadWaiting = [];
  var storeReadHooked = false;
  /* settled(), or the store stalling, whichever comes first (a read never waits through a stall). */
  function storeReadAfter() {
    var S = FoxyStore;
    if (S.status && S.status().stalled) return Promise.resolve();
    if (!storeReadHooked && S.onChange) {
      storeReadHooked = true;
      S.onChange(function (what) {
        if (!what || what.stalled !== true) return;
        var all = storeReadWaiting;
        storeReadWaiting = [];
        all.forEach(function (go) { go(); });
      });
    }
    return new Promise(function (ok) {
      var done = false;
      var go = function () {
        if (done) return;
        done = true;
        storeReadWaiting = storeReadWaiting.filter(function (f) { return f !== go; });
        ok(undefined);
      };
      storeReadWaiting.push(go);
      S.settled().then(go);
    });
  }

  function storeAfter(fn) {
    if (typeof fn !== 'function' || fn.__foxyStoreWaits) return fn;
    var waits = function () {
      var self = this, args = arguments;
      FoxyStore.settled().then(function () { return fn.apply(self, args); }).catch(function (e) {
        console.warn('[foxy] a watcher told after the store settled threw:', e && e.message);
      });
    };
    waits.__foxyStoreWaits = true;
    waits.__foxyStoreFn = fn;
    return waits;
  }

  var storeAfters = new WeakMap();
  function storeDoors(FW) {
    if (!(window.FoxyStore && FoxyStore.MODE === 3)) return false;
    // the hooks: an accessor each, so whatever is set is kept wrapped
    STORE_WAIT_HOOKS.forEach(function (name) {
      var held = storeAfter(FW[name] || null);
      Object.defineProperty(FW, name, {
        configurable: true, enumerable: true,
        get: function () { return held; },
        set: function (fn) { held = typeof fn === 'function' ? storeAfter(fn) : fn; },
      });
    });
    // the public calls
    Object.keys(FW).forEach(function (name) {
      if (name.charAt(0) === '_' || name === 'buildStamp') return;
      var desc = Object.getOwnPropertyDescriptor(FW, name);
      if (!desc || typeof desc.value !== 'function') return;
      var call = desc.value;
      var cb = Object.prototype.hasOwnProperty.call(STORE_WAIT_CALLBACKS, name) ? STORE_WAIT_CALLBACKS[name] : -1;
      var readOnly = Object.prototype.hasOwnProperty.call(STORE_READ_CALLS, name);
      FW[name] = function () {
        var args = arguments;
        if (cb >= 0 && typeof args[cb] === 'function') {
          args = Array.prototype.slice.call(arguments);
          args[cb] = storeAfter(args[cb]);
        }
        var r = call.apply(this, args);
        if (!r || typeof r.then !== 'function') return r;
        // one request shared by several callers (a price on its way) is still one promise to all of them
        var had = storeAfters.get(r);
        if (had) return had;
        var after = r.then(function (v) { return (readOnly ? storeReadAfter() : FoxyStore.settled()).then(function () { return v; }); });
        // a promise that carries more than its value (a cancel, an id) keeps it
        Object.keys(r).forEach(function (k) { try { after[k] = r[k]; } catch (e) {} });
        storeAfters.set(r, after);
        return after;
      };
      FW[name].__foxyStoreCall = call;
    });
    return true;
  }
  /* For the tests: the two hook lists and the callbacks that wait (tests/store-doors.js). */
  var storeDoorLists = { wait: STORE_WAIT_HOOKS, free: Object.keys(STORE_FREE_HOOKS), callbacks: Object.keys(STORE_WAIT_CALLBACKS),
    reads: Object.keys(STORE_READ_CALLS) };

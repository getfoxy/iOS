  /* ---- SOMETHING NEW (Build 34; docs/NOTIFICATIONS.md, Foxy/Notify) -----------------------------------------------------
   *
   * Off by default. On, the phone gives its push token to Foxy's relay over Tor; at 00, 06, 12 and 18 UTC the relay sends
   * every such phone the same empty silent push, the phone wakes, checks its own mints and inboxes, and says "You have
   * something new in Foxy" only if something came. The relay and Apple learn only that the phone turned it on.
   *
   * The page keeps (NEW_KEY): `on`, the switch SOMETHING NEW in SETTINGS; `asked`, that the one ask by itself was made (the
   * first home screen after install or after the update: iOS's own sheet, and nothing of Foxy's); `owed`, a turn-off the
   * phone has not heard yet. The phone keeps its own word too (SomethingNew.swift), and it is the one the wake reads.
   *
   * `newBackground` is the wake's work in the page (SomethingNewWake.swift calls it), within the time it is given:
   *   1. with `collect` (the seed to hand with no prompt), the app's own open-time steps, in the keeper's order, each started
   *      only with NEW_STEP_MS left: paid invoices claimed (`sweepQuotes`), deposits on chain claimed (`onchainClaim`), the
   *      Ecash ID's inbox read and its payments swapped in (`cidListenNow`), and this phone's own payments still out
   *      settled (`sweepMelts`). Each writes down what it does before it asks, as at open; a step the phone's suspension
   *      cuts is the kill the app already recovers from at the next open (the journal, `recoverIssued`, `recoverSwaps`).
   *   2. then a look at what is still waiting, asking each mint only about what is outstanding there (`newOutstanding`):
   *      an invoice not yet collected (PAID), an on-chain address due a question (a deposit confirmed and not taken). A
   *      mint that answers 429 or 5xx is not asked again in this run, and no question is asked twice (`foxyKeepCircuit`).
   *      A mint with nothing outstanding is not asked anything.
   *   3. and a reply to a problem report, by the screen's own once-an-hour lookup (`problemReplyCheck`).
   * It answers { found: [keys], checks, cut, collected }: each key names what was found ("q:<quote>", "o:<quote>:<paid>",
   * "c:<case>:<day>", "r:<history row>") and never an amount; the phone tells only keys it has not told before. */
  var NEW_KEY = 'foxy.new';
  // a collecting step is started only with this long left (the keeper: never start a step that cannot finish)
  var NEW_STEP_MS = 8000;
  // one question to a mint, at most
  var NEW_ASK_MS = 12000;
  // at most this many questions to one mint in one run
  var NEW_ASKS_PER_MINT = 8;

  function newLoad() {
    var s = load(NEW_KEY, null);
    if (!s || typeof s !== 'object' || Array.isArray(s)) s = {};
    return { on: s.on === true, asked: s.asked === true, owed: s.owed === true };
  }

  function newSave(s) { save(NEW_KEY, { on: s.on === true, asked: s.asked === true, owed: s.owed === true }); }

  // the switch's state: { on, phone } (phone: false in a browser, where there is no switch)
  function newView() { return { on: newLoad().on, phone: bridged() }; }

  /* The one ask by itself, on the first home screen (26x-something-new.js `newMaybeAsk`): marked asked before iOS is asked, so
   * whatever comes of it it is never asked again by itself. Resolves 'on', 'off' or 'done' (asked before, or no phone). */
  function newFirstAsk() {
    if (!bridged()) return Promise.resolve('done');
    var s = newLoad();
    if (s.asked) return Promise.resolve('done');
    newSave({ on: s.on, asked: true, owed: s.owed });
    return bridgeAsk('somethingNew', { op: 'first' }, 180000).then(function (t) {
      if (t !== 'ok') return 'off';
      newSave({ on: true, asked: true, owed: false });
      return 'on';
    }, function () { return 'off'; });
  }

  // the switch turned on: iOS's sheet if it was never shown. Resolves 'on', or 'refused' (refused in iOS's Settings)
  function newTurnOn() {
    if (!bridged()) return Promise.resolve('refused');
    return bridgeAsk('somethingNew', { op: 'on' }, 180000).then(function (t) {
      var on = t === 'ok';
      var s = newLoad();
      newSave({ on: on, asked: true, owed: on ? false : s.owed });
      return on ? 'on' : 'refused';
    });
  }

  // the switch turned off: off at once here, and owed to the phone until it hears it
  function newTurnOff() {
    newSave({ on: false, asked: true, owed: true });
    if (!bridged()) return Promise.resolve('off');
    return bridgeAsk('somethingNew', { op: 'off' }, 20000).then(function () {
      newSave({ on: false, asked: true, owed: false });
      return 'off';
    }, function () { return 'off'; });
  }

  /* At each home screen: a turn-off the phone did not hear is sent again, and the page's switch follows the phone's word
   * (the phone's is the one the wake reads). Resolves the switch, true or false. */
  function newSettle() {
    if (!bridged()) return Promise.resolve(false);
    var s = newLoad();
    if (s.owed && !s.on) return newTurnOff().then(function () { return false; });
    return bridgeAsk('somethingNew', { op: 'status' }, 20000).then(function (t) {
      var on = t === 'on';
      var now = newLoad();
      if (now.on !== on) newSave({ on: on, asked: now.asked || on, owed: false });
      return on;
    }, function () { return newLoad().on; });
  }

  // the hashes of the history's rows of money in
  function newInRows() {
    var seen = {};
    (load(K.log, []) || []).forEach(function (e) { if (e && e.dir === 'in' && e.hash) seen[e.hash] = true; });
    return seen;
  }

  /* What is outstanding at each mint, by mint: { mint: [{ kind, id, path }] }. Invoices of this phone's (not a till's, given up,
   * or past their expiry by an hour; one with no expiry for a week), and on-chain addresses due a question this pass
   * (`onchainDuePass`, which paces them by age). Nothing else is asked about. */
  function newOutstanding(nowMs) {
    var now = nowMs || Date.now();
    var nowS = Math.floor(now / 1000);
    var by = /** @type {Object<string, Array<{ kind: string, id: string, path: string }>>} */ ({});
    var add = function (mint, item) {
      var at = canonicalMint(String(mint || ''));
      if (!/^https?:\/\//.test(at) || mintUrlProblem(at)) return;
      (by[at] = by[at] || []).push(item);
    };
    (load(K.quotes, []) || []).forEach(function (e) {
      if (!e || !e.mint || typeof e.quote !== 'string' || !e.quote || e.lockPub || e.issuedUnmatched) return;
      if (e.unclaimed && (e.unclaimed.gaveUp || e.unclaimed.badSignatures || e.unclaimed.refused >= 3)) return;
      var exp = Number(e.expiry) || 0;
      if (exp && exp + 3600 < nowS) return;
      if (!exp && Number(e.at) > 0 && now - Number(e.at) > QUOTE_GONE_MS) return;
      add(e.mint, { kind: 'q', id: e.quote, path: '/v1/mint/quote/bolt11/' + encodeURIComponent(e.quote) });
    });
    var pass = /** @type {{ here: any[], away: any[] }} */ ({ here: [], away: [] });
    try { pass = FoxyWallet.onchainDuePass(); } catch (x) { pass = { here: [], away: [] }; }
    pass.here.concat(pass.away).forEach(function (r) {
      if (!r || !r.mint || !r.quote) return;
      add(r.mint, { kind: 'o', id: r.quote, path: '/v1/mint/quote/onchain/' + encodeURIComponent(r.quote) });
    });
    Object.keys(by).forEach(function (m) { by[m] = by[m].slice(0, NEW_ASKS_PER_MINT); });
    return by;
  }

  /* The look: each mint's outstanding questions one after another, the mints side by side. Never a second try: a 429 or a
   * 5xx, or no answer, ends that mint's questions for this run. Adds to `out` and calls `found` for each finding. */
  function newLook(left, out, found) {
    var by = newOutstanding();
    var mints = Object.keys(by);
    var asked = /** @type {string[]} */ ([]);
    var one = function (mint) {
      return by[mint].reduce(function (chain, item) {
        return chain.then(function (stop) {
          if (stop) return true;
          if (left() < 1500) { out.cut = true; return true; }
          out.checks += 1;
          if (item.kind === 'o') asked.push(item.id);
          var o = { endpoint: mint + item.path, method: 'GET', foxyCircuit: circuitFor('quote:' + item.id), foxyKeepCircuit: true };
          return withTimeout(FoxyWallet.nativeRequest(o), Math.max(1000, Math.min(NEW_ASK_MS, left() - 500)), 'the mint').then(function (q) {
            if (item.kind === 'q' && q && q.state === 'PAID') found('q:' + item.id);
            if (item.kind === 'o' && q) {
              var paid = satsOf(q.amount_paid) || 0, issued = satsOf(q.amount_issued) || 0;
              if (paid > issued) found('o:' + item.id + ':' + paid);
            }
            return false;
          }, function (e) {
            var st = Number(e && e.status) || 0;
            // busy, down or silent: nothing more of this mint in this run (no retry storm)
            if (st === 429 || st >= 500 || !st) {
              console.log('[foxy] something new: ' + hostOf(mint) + (st ? ' answered ' + st : ' did not answer') + '; not asked again in this run');
              return true;
            }
            return false;
          });
        });
      }, Promise.resolve(false));
    };
    return Promise.all(mints.map(one)).then(function () {
      // the pacing of on-chain questions counts these as asked (`onchainAsked`)
      if (asked.length) { try { FoxyWallet.onchainAsked(asked); } catch (x) {} }
      if (left() < 5000) return null;
      return problemReplyCheck({}).then(function (r) {
        if (r && r.asked) out.checks += 1;
        if (r && r.found && r.code) found('c:' + r.code + ':' + (r.day || 0));
      }, function () {});
    });
  }

  /* The wake's work (SomethingNewWake.swift): `o.ms`, the time it has; `o.collect`, whether it may collect. Never throws. */
  function newBackground(o) {
    var began = Date.now();
    var budget = Math.max(0, Number(o && o.ms) || 0);
    var left = function () { return budget - (Date.now() - began); };
    var out = /** @type {{ found: string[], checks: number, cut: boolean, collected: number }} */ ({ found: [], checks: 0, cut: false, collected: 0 });
    var found = function (k) { if (out.found.indexOf(k) < 0 && out.found.length < 64) out.found.push(k); };
    // (never called while the phone's switch is off: SomethingNewWake.swift `wake`, SomethingNewTests)
    var before = newInRows();
    var chain = /** @type {Promise<any>} */ (Promise.resolve());
    var step = function (name, fn) {
      chain = chain.then(function () {
        if (left() < NEW_STEP_MS) { out.cut = true; return null; }
        return withTimeout(Promise.resolve().then(fn), Math.max(1000, left() - 1000), 'something new: ' + name).then(null, function (e) {
          console.warn('[foxy] something new: ' + name + ':', (e && e.message) || e);
          if (/did not answer within/.test(String(e && e.message))) out.cut = true;
        });
      });
    };
    if (o && o.collect) {
      step('invoices', function () { return FoxyWallet.sweepQuotes(); });
      step('on chain', function () {
        var pass = FoxyWallet.onchainDuePass();
        var at = canonicalMint(String(mintUrl || ''));
        var all = pass.here.concat(pass.away);
        if (all.length) FoxyWallet.onchainAsked(all.map(function (r) { return r.quote; }));
        // one at a time: every claim reserves counters (26b-onchain.js `onchainWatch`)
        return all.reduce(function (c, r) {
          return c.then(function () {
            if (left() < NEW_STEP_MS) { out.cut = true; return null; }
            var away = canonicalMint(String(r.mint || '')) !== at;
            return (away ? FoxyWallet.onchainClaimAway(r.quote) : FoxyWallet.onchainClaim(r.quote)).then(null, function () {});
          });
        }, Promise.resolve());
      });
      step('ecash id', function () { return cidListenNow({ ifClosed: true }); });
      step('own payments', function () { return FoxyWallet.sweepMelts(); });
    }
    return chain.then(function () {
      var after = newInRows();
      Object.keys(after).forEach(function (h) { if (!before[h]) { out.collected += 1; found('r:' + h); } });
      if (left() < 1500) { out.cut = true; return null; }
      return newLook(left, out, found);
    }).then(function () { return out; }, function () { return out; });
  }

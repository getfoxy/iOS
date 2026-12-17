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
   * `newBackground` is the wake's work in the page (SomethingNewWake.swift calls it), within the time it is given. It ONLY
   * LOOKS (the keeper, 2026-12-10): nothing is collected, claimed, swapped or sent in the background; all of that happens
   * when Foxy is opened, as always. While it runs the page is in its background look (`newLooking`): a route change the
   * phone reports is not taken in (`_privacy`), so no sweep, claim, outbox, till, connect or warm circuit starts behind it.
   *   1. each mint is asked only about what is outstanding there (`newOutstanding`): an invoice not yet collected (PAID), an
   *      on-chain address due a question (a deposit confirmed and not taken). A mint that answers 429 or 5xx is not asked
   *      again in this run, and no question is asked twice (`foxyKeepCircuit`). A mint with nothing outstanding is not
   *      asked anything. Each question waits at most NEW_ASK_MS, and never past the time left.
   *   2. then a reply to a problem report, by the screen's own once-an-hour lookup (`problemReplyCheck`), waited for only
   *      while the run has time: a slow lookup never takes away what the mints already said.
   * It answers { found: [keys], checks, cut }: each key names what was found ("q:<quote>", "o:<quote>:<paid>",
   * "c:<case>:<day>") and never an amount; the phone keeps only salted hashes of keys it told (SomethingNew.swift). */
  var NEW_KEY = 'foxy.new';
  // copy marks for later copies of dealt-with Ecash ID payments: [[pubkeyHex, day], ...], kept even while off
  var NEW_MARKS_KEY = 'foxy.new.marks';
  var NEW_MARKS_MOST = 4096;
  var NEW_MARK_HEX = /^[0-9a-f]{64}$/;
  // one question to a mint, at most
  var NEW_ASK_MS = 12000;
  // at most this many questions to one mint in one run
  var NEW_ASKS_PER_MINT = 8;
  // the prepared invoices' phase starts no question after this (08t-prepared-collect.js `prepCollectAll`, review M2)
  var NEW_PREP_MS = 8000;

  function newLoad() {
    var s = load(NEW_KEY, null);
    if (!s || typeof s !== 'object' || Array.isArray(s)) s = {};
    return { on: s.on === true, asked: s.asked === true, owed: s.owed === true };
  }

  function newSave(s) { save(NEW_KEY, { on: s.on === true, asked: s.asked === true, owed: s.owed === true }); }

  function newMarksLoad(today) {
    var day = Number.isInteger(today) ? today : Math.floor(Date.now() / 86400000);
    var raw = load(NEW_MARKS_KEY, []);
    if (!Array.isArray(raw)) return [];
    var out = /** @type {Array<[string, number]>} */ ([]);
    var seen = /** @type {Object<string, number>} */ ({});
    raw.forEach(function (it) {
      if (!Array.isArray(it) || it.length < 2) return;
      var p = String(it[0] || '').toLowerCase();
      var d = Math.floor(Number(it[1]));
      if (!NEW_MARK_HEX.test(p) || !(d >= day)) return;
      if (Object.prototype.hasOwnProperty.call(seen, p)) {
        if (d > out[seen[p]][1]) out[seen[p]][1] = d;
      } else {
        seen[p] = out.length;
        out.push([p, d]);
      }
    });
    if (out.length > NEW_MARKS_MOST) out = out.slice(out.length - NEW_MARKS_MOST);
    return out;
  }

  // High-water tracking of copy marks already acknowledged by native this session (avoids re-sending full list on every listen)
  var newMarksSent = /** @type {Object<string, number>} */ ({});
  var newMarksFullDay = -1;

  /* Saves copy marks in the page's store (even while SOMETHING NEW is off) and forwards only new/extended marks when on. */
  function newMarksAdd(entries, today) {
    if (!Array.isArray(entries) || !entries.length) return [];
    var day = Number.isInteger(today) ? today : Math.floor(Date.now() / 86400000);
    var list = newMarksLoad(day);
    var seen = /** @type {Object<string, number>} */ ({});
    list.forEach(function (it, i) { seen[it[0]] = i; });
    var added = /** @type {Array<[string, number]>} */ ([]);
    entries.forEach(function (it) {
      if (!Array.isArray(it) || it.length < 2) return;
      var p = String(it[0] || '').toLowerCase();
      var d = Math.floor(Number(it[1]));
      if (!NEW_MARK_HEX.test(p) || !(d >= day) || d > day + 40) return;
      if (Object.prototype.hasOwnProperty.call(seen, p)) {
        if (d > list[seen[p]][1]) { list[seen[p]][1] = d; added.push([p, d]); }
      } else {
        seen[p] = list.length;
        list.push([p, d]);
        added.push([p, d]);
      }
    });
    if (list.length > NEW_MARKS_MOST) list = list.slice(list.length - NEW_MARKS_MOST);
    try { save(NEW_MARKS_KEY, list); } catch (e) {}
    if (added.length && bridged() && newLoad().on) {
      bridgeAsk('somethingNew', { op: 'marks', marks: added, today: day }, 20000).then(function () {
        added.forEach(function (it) {
          if (!(newMarksSent[it[0]] >= it[1])) newMarksSent[it[0]] = it[1];
        });
      }, function () {});
    }
    return list;
  }

  /* Hands active copy marks to the phone: full list when forced (turning on) or once per UTC day, and only unsent deltas on
   * repeated listens the same day (0 bytes when native already has them). */
  function newMarksSync(today, force) {
    if (!bridged() || !newLoad().on) return;
    var day = Number.isInteger(today) ? today : Math.floor(Date.now() / 86400000);
    var list = newMarksLoad(day);
    try { save(NEW_MARKS_KEY, list); } catch (e) {}
    if (!list.length) return;
    var send = (force || newMarksFullDay !== day)
      ? list
      : list.filter(function (it) { return !(newMarksSent[it[0]] >= it[1]); });
    if (!send.length) return;
    bridgeAsk('somethingNew', { op: 'marks', marks: send, today: day }, 20000).then(function () {
      if (force || newMarksFullDay !== day) newMarksFullDay = day;
      send.forEach(function (it) {
        if (!(newMarksSent[it[0]] >= it[1])) newMarksSent[it[0]] = it[1];
      });
    }, function () {});
  }

  // the switch's state: { on, phone } (phone: false in a browser, where there is no switch)
  function newView() { return { on: newLoad().on, phone: bridged() }; }

  /* The one ask by itself, on the first home screen (26x-something-new.js `newMaybeAsk`): marked asked before iOS is asked, so
   * whatever comes of it it is never asked again by itself. Resolves 'on', 'off' or 'done' (asked before, or no phone), or
   * 'later' when `o.still()`, asked right before iOS is, says the screen is no longer free (review L3): nothing is marked then. */
  function newFirstAsk(o) {
    if (!bridged()) return Promise.resolve('done');
    var s = newLoad();
    if (s.asked) return Promise.resolve('done');
    if (o && typeof o.still === 'function' && !o.still()) return Promise.resolve('later');
    newSave({ on: s.on, asked: true, owed: s.owed });
    return bridgeAsk('somethingNew', { op: 'first' }, 180000).then(function (t) {
      if (t !== 'ok') return 'off';
      newSave({ on: true, asked: true, owed: false });
      newMarksSync(undefined, true);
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
      if (on) newMarksSync(undefined, true);
      return on ? 'on' : 'refused';
    });
  }

  // the switch turned off: off at once here, and owed to the phone until it hears it
  function newTurnOff() {
    newMarksSent = {};
    newMarksFullDay = -1;
    newSave({ on: false, asked: true, owed: true });
    if (!bridged()) return Promise.resolve('off');
    return bridgeAsk('somethingNew', { op: 'off' }, 20000).then(function () {
      newSave({ on: false, asked: true, owed: false });
      return 'off';
    }, function () { return 'off'; });
  }

  /* (outside audit #2 H10) A new Ecash ID shown (`cidVisit`, `cidShownAgain`): the phone lets go of the next day's REQs its look
   * kept, made for the IDs before it; the next listen makes them again. Nothing while off or with no phone; never waited for. */
  function newLookDrop() {
    if (!bridged() || !newLoad().on) return;
    bridgeAsk('somethingNew', { op: 'lookDrop' }, 20000).then(null, function () {});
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

  /* What is outstanding at each mint, by mint: { mint: [{ kind, id, path }] }. Invoices of this phone's (not a till's, given up,
   * or past their expiry by an hour; one with no expiry for a week), and on-chain addresses due a question this pass
   * (`onchainDuePass`, which paces them by age). Nothing else is asked about. */
  function newOutstanding(nowMs, skip) {
    var now = nowMs || Date.now();
    var nowS = Math.floor(now / 1000);
    var by = /** @type {Object<string, Array<{ kind: string, id: string, path: string }>>} */ ({});
    var add = function (mint, item) {
      var at = canonicalMint(String(mint || ''));
      if (!/^https?:\/\//.test(at) || mintUrlProblem(at)) return;
      (by[at] = by[at] || []).push(item);
    };
    (load(K.quotes, []) || []).forEach(function (e) {
      if (!e || !e.mint || typeof e.quote !== 'string' || !e.quote || e.lockPub || e.issuedUnmatched || e.swap) return;
      // (asked already in this run, by the prepared collect: not again, and not taking another's place in the eight)
      if (skip && skip[e.quote]) return;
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
    /* An invoice with no prepared claim first (review M2): only the look can see it paid, where a prepared one is asked by the
     * collect at the next run. The rest keep their order. */
    Object.keys(by).forEach(function (m) {
      var mine = by[m].filter(function (it) { return it.kind !== 'q' || !prepLoad(it.id); });
      by[m] = mine.concat(by[m].filter(function (it) { return mine.indexOf(it) < 0; })).slice(0, NEW_ASKS_PER_MINT);
    });
    return by;
  }

  /* The look: each mint's outstanding questions one after another, the mints side by side. Never a second try: a 429 or a
   * 5xx, or no answer, ends that mint's questions for this run. Adds to `out` and calls `found` for each finding. */
  function newLook(left, out, found, asked0) {
    // (not again: an invoice the collect asked already, `prepCollectAll`)
    var by = newOutstanding(undefined, asked0);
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
            if (item.kind === 'q' && q && q.state === 'PAID') { found('q:' + item.id); newSeenPaid(item.id); out.quotes += 1; }
            if (item.kind === 'o' && q) {
              var paid = satsOf(q.amount_paid) || 0, issued = satsOf(q.amount_issued) || 0;
              if (paid > issued) { found('o:' + item.id + ':' + paid); newSeenDeposit(item.id, paid); out.quotes += 1; }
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
      /* Waited for only while the run has time (review M2): the lookup's own wait is 90 s, and a run that waited on it
       * answered too late and lost every finding above. Cut, the run answers what it has; the lookup ends on its own. */
      return withTimeout(problemReplyCheck({}), Math.max(1000, left() - 1000), 'something new: the reply lookup').then(function (r) {
        if (r && r.asked) out.checks += 1;
        if (r && r.found && r.code) found('c:' + r.code + ':' + (r.day || 0) + (r.msg ? ':n' + r.msg : ''));
      }, function (e) {
        if (/did not answer within/.test(String(e && e.message))) { out.checks += 1; out.cut = true; }
      });
    });
  }

  /* The background look's flag (review M4): set for the run's time and a little more, so a run the phone never ends cannot
   * leave the page deaf for long. `_privacy` (11-routing.js) takes in no route change while it is set. */
  var newLookingUntil = 0;
  function newLooking() { return Date.now() < newLookingUntil; }

  /* The wake's work (SomethingNewWake.swift): `o.ms`, the time it has. Only looks; never throws. */
  function newBackground(o) {
    var began = Date.now();
    var budget = Math.max(0, Number(o && o.ms) || 0);
    var left = function () { return budget - (Date.now() - began); };
    var out = /** @type {{ found: string[], checks: number, cut: boolean, collected: number, quotes: number }} */ ({ found: [], checks: 0, cut: false, collected: 0, quotes: 0 });
    var found = function (k) { if (out.found.indexOf(k) < 0 && out.found.length < 64) out.found.push(k); };
    // (never called while the phone's switch is off: SomethingNewWake.swift `wake`, SomethingNewTests)
    newLookingUntil = began + budget + 5000;
    // (the journal's lines waiting to be written go now: Foxy is put away again in a moment, 08p-journal.js `jFlush`)
    var end = function () { newLookingUntil = 0; try { jFlush(); } catch (eJ) {} return out; };
    if (left() < 1500) { out.cut = true; return Promise.resolve(end()); }
    /* First the invoices made ready to collect (08t-prepared-collect.js), the one thing the wake collects; then the look. */
    var asked = /** @type {Object<string, boolean>} */ ({});
    var seen = function (id) { asked[id] = true; };
    /* That phase asks nothing new after NEW_PREP_MS (or half the run, whichever is less, review M2): the look always has
     * its time. A claim already sent goes on beside the look, and the run waits for it within its own time. */
    var phaseEnd = began + Math.min(NEW_PREP_MS, Math.floor(budget / 2));
    var prep = prepCollectAll(left, out, found, seen, phaseEnd).then(null, function (e) {
      console.warn('[foxy] something new: the collect:', (e && e.message) || e);
    });
    var phase = Promise.race([prep, new Promise(function (go) { setTimeout(go, Math.max(0, phaseEnd - Date.now())); })]);
    return phase.then(function () { return Promise.all([prep, newLook(left, out, found, asked)]); }).then(end, end);
  }

  /* What the look found waiting, kept on its own record for the open (prefetch): a PAID invoice is asked first by the sweep
   * (`paidSeen`, 15-receiving.js `_sweepQuotesOnce`), a deposit seen paid is due at the open's first on-chain pass
   * (`seenPaid`). The record already holds the quote; nothing new about it is kept anywhere else. */
  function newSeenPaid(quoteId) {
    [K.quotes, K.quotesOld].forEach(function (key) {
      var all = load(key, []);
      var hit = false;
      all.forEach(function (e) { if (e && e.quote === quoteId && !e.paidSeen) { e.paidSeen = Date.now(); hit = true; } });
      if (hit) save(key, all);
    });
  }
  function newSeenDeposit(quoteId, paid) {
    var all = load(K.onchain, []);
    var hit = false;
    (Array.isArray(all) ? all : []).forEach(function (e) {
      // (`paid` and `seenAt` as the open's own question writes them, 00-header-and-mint-errors.js `onchainOwed`; `seenPaid` makes it due at once)
      if (e && e.quote === quoteId && Number(e.seenPaid) !== paid) { e.seenPaid = paid; e.paid = Math.max(Number(e.paid) || 0, paid); e.seenAt = Date.now(); hit = true; }
    });
    if (hit) save(K.onchain, all);
  }

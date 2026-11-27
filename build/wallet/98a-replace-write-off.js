  /* ---- Seed Replace past a cashier's payment at a mint gone for good ---------------------------------------------------
   *
   * A cashier's payment kept for later (`foxy.till.inbox`, 08d-till.js) is locked to keys this seed derives, so it holds Seed
   * Replace (`settling`) until it is taken. Taking it needs its mint. A mint that never comes back held Replace for good, with
   * no way out (keeper, 2026-11-26: "this money is lost; replace anyway"). So did a try to take it while the mint was silent:
   * its swap's record (`foxy.cashu.swaps`, a receive with the till's `till`, `tillTakeSwap`) waits for an answer that never
   * comes, and only this seed's counters find what the mint may have signed on it. Every drain with a route left one.
   *
   * So the Replace screen offers to write such payments off, and only when all of these hold:
   *   - nothing else holds the seed (`settlingHolds().other`): no melt, other swap, claim, on-chain record, payment waiting
   *     in `foxy.req.unclaimed` (in the balance, and a card's money is kept there) or Ecash ID delivery (those go back to
   *     their payer at their locktime by themselves);
   *   - every row's and every take's mint has been silent for WRITE_OFF_SILENT_MS: three counted failures at least, the
   *     first that long ago, and no answer since (98-mint-health.js clears the record on any answer, a refusal as well, and
   *     counts a failure only while Tor is shown carrying other traffic);
   *   - and asked again now, it still does not answer while Tor carries other traffic (`writeOffProbe`): asked afresh at
   *     the person's yes, never an answer from the offer reused (review R3), and there three times a few seconds apart,
   *     any answer meaning it answers (review 2, N3: the fortnight is a failure that long ago and none counted since);
   *   - every row's and take's code is locked to the words in use, as the phone says (08d-till.js `tillWordsKnown`). A
   *     code outlives a Seed Replace, so a payment by it can be locked to older words: those are not these words' money,
   *     never hold Replace and are never offered; they wait in the inbox for their words (review 2, N1 and P1);
   *   - and no cashier code of this phone's can still be paid by (`tillCodesListening`): Replace is refused until then.
   *
   * Two weeks, not one: a hold let go at the week is how a payment at a mint down for ten days was lost to new words
   * before (`tillInboxHolding`, outside red team 2, RT-JS4), and a mint's maintenance or a host's outage is days, not
   * weeks. A wait of a fortnight costs a rare person a fortnight; writing off money at a mint that comes back on day
   * eleven costs them the money.
   *
   * What is held is in one place at a time, and which place is decided by the words in use, never by how seedAdopt answered
   * (review R1: a page killed while the phone's Replace alert was up, or a seedAdopt outcome the page cannot read, left
   * rows out of the inbox and written off with the old words still the phone's, and nothing put them back):
   *   1. at the yes, a record goes into `foxy.replace.writtenoff` (`replacing`): every row and take whole, the cashier codes
   *      and their lock rows ({ i, pub }: which words open each row is asked of the phone by them, never kept as words).
   *      The rows and takes stay where they are while the phone asks;
   *   2. the phone's answer known to have replaced the words: the mints asked once more (R3, an answer noted on the record),
   *      then the rows leave the inbox and the takes the swaps' records, history has a FAILED row for each payment whose
   *      pieces the mint's keys checked (outside the sums, as any failed row is), and the record is `written off`;
   *   3. any other outcome, and at every boot, before every offer and before every drain of the inbox
   *      (`writeOffReconcile`): the phone asked whether its words open each row's and take's lock (`tillWordsLook`). They
   *      do (the words it was written under are the phone's): whatever of the record is not
   *      where it was goes back, with its code and lock row where a prune let them go, and the record goes. They do not:
   *      step 2. Not known (the phone not answering): nothing moves, and the inbox's drain leaves those rows alone. A
   *      record's rows are all of one set of words (only the words in use's are offered), so they agree; any that do not
   *      leave the record as it is.
   * Each step writes the inbox and the swaps before the record, so a kill between leaves a row in both places, never in
   * neither, and the next look settles it (`writeOffPutBack`, `writeOffFinish`). A row the till has taken (its pieces in
   * the till's seen list), or a take a recovery found (its entry in history), is in the balance: never put back, never
   * kept as written off.
   *
   * After a Replace, a written-off record waits for the words its rows are locked to. Those words put back on this phone (a
   * Replace back to them) bring it home: its rows to the inbox and its takes to the swaps' records, taken and recovered once
   * the mint answers. The record is on this phone only: ERASE deletes it with every other foxy.* key (10-connection.js).
   *
   * The store is held to WRITTEN_OFF_BYTES_MAX: an offer that would take it past is not made, and the screen says why (review
   * 2, N4); nothing kept is deleted for room. A row already kept there is not kept twice. */
  var WRITTEN_OFF_KEY = 'foxy.replace.writtenoff';
  var WRITE_OFF_SILENT_MS = 14 * 86400000;
  var WRITE_OFF_PROBE_MS = 20000;            // how long a fresh ask is given
  var WRITE_OFF_PROBED_FOR_MS = 5 * 60000;   // the offer's "still silent" is good this long, for the offer alone
  var WRITE_OFF_YES_ASKS = 3;                // at the yes, each mint asked this many times (N3)
  var writeOffAskGapMs = 4000;               // and this far apart (the suites shorten it: `_writeOffAskGap`)
  // the written-off store's limit, in characters of its JSON: twice the till inbox's (TILL_INBOX_BYTES)
  var WRITTEN_OFF_BYTES_MAX = 2 * 1024 * 1024;
  var writeOffProbed = /** @type {Object<string, number>} */ ({});
  // a Replace with a write-off in flight in this page: nothing reconciles under it
  var writeOffBusy = 0;
  var writeOffReconciling = /** @type {Promise<number>|null} */ (null);

  function writtenOffList() {
    var l = load(WRITTEN_OFF_KEY, []);
    return Array.isArray(l) ? l.filter(function (r) { return r && typeof r === 'object' && Array.isArray(r.rows); }) : [];
  }

  // a record's takes, whichever record (one from before takes were kept has none)
  function writeOffSwapsOf(rec) { return rec && Array.isArray(rec.swaps) ? rec.swaps : []; }

  /* A cashier's payment's take whose answer never came: a receive swap's record carrying what the cashier said of its sale
   * (15-receiving.js `swapGuard`'s `till`, 08d-till.js `tillSaleRec`). A locked send's is never one (`settlingHolds`). */
  function tillTakeSwap(r) {
    return !!r && !(r.locked && r.locked.length) && r.kind === 'receive' && !!r.till && typeof r.till === 'object';
  }

  // an unanswered take that holds Replace: not one of a code locked to other words than the phone's (08d-till.js `tillWordsKnown`)
  function writeOffTakeHolds(s) { return tillWordsKnown(String((s && s.till && s.till.pass) || '')) !== false; }

  // a record's row was taken by the till: its pieces are in the till's seen list (`tillArriveOne`)
  function writeOffTaken(x, seen) {
    return tillBodySecrets(x && x.row && x.row.body).some(function (s) { return seen.indexOf(s) >= 0; });
  }
  // a record's take was found by a recovery: its entry is in history (`recoverSwaps`)
  function writeOffSwapFound(s) { return !!s && txSeen(swapEntryHash(s)); }

  /* The codes a record's rows and takes are by: each one's lock row says which words open it. A record still `replacing`
   * names its codes by what the person agreed to as well (`keys`: a row's key starts with its code's id). */
  function writeOffPassesOf(rec) {
    var ids = /** @type {string[]} */ ([]);
    var add = function (id) { var v = String(id || ''); if (v && ids.indexOf(v) < 0) ids.push(v); };
    rec.rows.forEach(function (x) { add(x && x.row && x.row.pass); });
    writeOffSwapsOf(rec).forEach(function (s) { add(s && s.till && s.till.pass); });
    if (rec.state === 'replacing' && Array.isArray(rec.keys)) {
      rec.keys.forEach(function (k) { var t = String(k); if (t.indexOf('swap:') !== 0 && t.indexOf(':') > 0) add(t.slice(0, t.indexOf(':'))); });
    }
    return ids;
  }

  /* Whether the words in use open a record's rows and takes, by what the phone said of each code's lock (`by`): true,
   * false, or null where it did not say for one, or (never made so) its codes disagree. */
  function writeOffWordsOf(rec, by) {
    var said = writeOffPassesOf(rec).map(function (id) { return by[id]; });
    if (!said.length) return null;
    if (said.every(function (x) { return x === true; })) return true;
    if (said.every(function (x) { return x === false; })) return false;
    if (said.every(function (x) { return x === true || x === false; })) {
      console.error('[foxy] replace: a written-off record holds rows of two sets of words; it stays as it is');
    }
    return null;
  }

  /* What holds Replace that a write-off can take: the rows, each with its mint and money as its body says (`unchecked`:
   * kept before the mint's keys checked it), and the takes, each `counted` only where no row is the same sale (the same
   * money in flight). `keys`: what the person is shown and agrees to, a row by its key and a take as 'swap:' and its id. */
  function writeOffHeld() {
    var rows = tillInboxHolding().map(function (r) {
      var j = null;
      try { j = JSON.parse(String(r.body || '')); } catch (e) { j = null; }
      var proofs = j && Array.isArray(j.proofs) ? j.proofs : [];
      return {
        row: r,
        mint: j && typeof j.mint === 'string' ? canonicalMint(j.mint) : '',
        unit: unitOf(j && j.unit) || 'sat',
        amount: proofs.reduce(function (n, p) { return n + Math.round(Number(satsOf(p && p.amount)) || 0); }, 0),
        unchecked: !!r.unchecked,
        n: j && typeof j.n === 'string' ? j.n : '',
      };
    });
    var swaps = loadSwaps().filter(function (s) { return tillTakeSwap(s) && writeOffTakeHolds(s); }).map(function (s) {
      var mint = canonicalMint(String(s.mint || ''));
      var same = rows.some(function (x) { return x.mint === mint && String(x.row.pass) === String(s.till.pass) && !!x.n && x.n === s.till.n; });
      return { swap: s, mint: mint, unit: unitOf(s.unit) || 'sat',
               amount: Math.round(Number(satsOf(s.expect != null ? s.expect : s.amount)) || 0), counted: !same };
    });
    var keys = rows.map(function (x) { return String(x.row.key); }).concat(swaps.map(function (x) { return 'swap:' + String(x.swap.id); }));
    return { rows: rows, swaps: swaps, keys: keys };
  }

  // when the mint fell silent, if that was WRITE_OFF_SILENT_MS ago and it has not answered since; else 0
  function writeOffSilentSince(mint, now) {
    var rec = FoxyWallet.mintHealth(mint);
    if (!rec || !mintDownRecord(rec)) return 0;
    var since = Number(rec.firstFailAt) || 0;
    if (!(since > 0) || (Number(rec.lastOk) || 0) >= since || now - since < WRITE_OFF_SILENT_MS) return 0;
    return since;
  }

  /* The mint asked once more, now: true only for no answer while Tor carries other traffic. Any answer clears its record
   * (`noteMintAnswer`); Tor not up, or nothing else getting through, is no proof the mint is gone. `fresh`: asked whatever
   * was answered a moment ago (the person's yes, and after the phone's alert: R3). */
  /** @param {string} mint @param {boolean} fresh @param {number=} times */
  function writeOffProbe(mint, fresh, times) {
    var had = writeOffProbed[mint];
    if (!fresh && had && Date.now() - had < WRITE_OFF_PROBED_FOR_MS && writeOffSilentSince(mint, Date.now())) return Promise.resolve(true);
    // `times`: asked again a few seconds apart while it stays silent, any answer ending it (the yes: N3)
    var more = Math.max(1, Math.floor(Number(times) || 1)) - 1;
    return writeOffAskOnce(mint).then(function (silent) {
      if (!silent || !more) return silent;
      return new Promise(function (go) { setTimeout(go, writeOffAskGapMs); }).then(function () { return writeOffProbe(mint, true, more); });
    });
  }

  function writeOffAskOnce(mint) {
    var timer = /** @type {any} */ (null);
    var late = new Promise(function (go) { timer = setTimeout(function () { go('late'); }, WRITE_OFF_PROBE_MS); });
    var asked = Promise.resolve().then(function () {
      return FoxyWallet.nativeRequest({ endpoint: mint + '/v1/info', method: 'GET', foxyFresh: true });
    }).then(function () { return 'answered'; }, function () { return 'no answer'; });
    return Promise.race([asked, late]).then(function (how) {
      clearTimeout(timer);
      var now = Date.now();
      if (how === 'answered' || !writeOffSilentSince(mint, now) || !torCarrying(mint, now)) {
        delete writeOffProbed[mint];
        return false;
      }
      writeOffProbed[mint] = now;
      return true;
    });
  }

  // the store's size, and what a record of these would add to it (the rows' bodies, the takes, room for codes and the rest)
  function writeOffRoomFor(held) {
    var have = 0;
    try { have = String(FoxyStore.getItem(WRITTEN_OFF_KEY) || '').length; } catch (e) { have = 0; }
    var add = held.rows.reduce(function (n, x) { return n + String(x.row.body || '').length + 512; }, 2048)
      + held.swaps.reduce(function (n, x) { return n + JSON.stringify(x.swap).length; }, 0);
    return have + add <= WRITTEN_OFF_BYTES_MAX;
  }

  /* What a Replace would write off, or null where it offers nothing: { keys, mints: [{ mint, host, unit, amount, count,
   * unchecked, since }] }, by mint and unit. `amount` and `count` are the checked payments' only: a row kept before the
   * mint's keys could check it (`unchecked`) is counted apart, its amount whatever its sender wrote. A take is a payment of
   * its own only where no row is the same sale. `fresh`: every mint asked afresh (R3). The phone's words are looked at
   * first (`writeOffReconcile`). */
  function writeOffPlan(fresh) {
    return writeOffReconcile().then(tillWordsLookHeld).then(function () {
      // a record no look could settle yet (the phone not saying which words it has): nothing more until it is
      if (writtenOffList().some(function (r) { return r.state === 'replacing'; })) return null;
      // a cashier code that can still be paid by refuses Replace before anything is written off (`refuseWhileSettling`)
      if (tillCodesListening()) return null;
      var h = settlingHolds();
      if (h.other || !(h.till > 0 || h.tillSwaps > 0)) return null;
      var held = writeOffHeld();
      var now = Date.now();
      if (held.rows.length !== h.till || held.swaps.length !== h.tillSwaps) return null;
      if (held.rows.some(function (x) { return !x.mint || !(x.amount > 0) || !writeOffSilentSince(x.mint, now); })
        || held.swaps.some(function (x) { return !x.mint || !writeOffSilentSince(x.mint, now); })) {
        return null;
      }
      // each of them locked to the words in use, as the phone says (N1): none not known, none of other words (those hold nothing)
      if (held.rows.some(function (x) { return tillWordsKnown(x.row.pass) !== true; })
        || held.swaps.some(function (x) { return tillWordsKnown(String(x.swap.till.pass || '')) !== true; })) {
        return null;
      }
      var mints = held.rows.map(function (x) { return x.mint; }).concat(held.swaps.map(function (x) { return x.mint; }))
        .filter(function (m, i, a) { return a.indexOf(m) === i; });
      return Promise.all(mints.map(function (m) { return writeOffProbe(m, !!fresh, fresh ? WRITE_OFF_YES_ASKS : 1); })).then(function (silent) {
        if (silent.some(function (s) { return !s; })) return null;
        /* The store at its limit: nothing is offered, and the screen says why (N4). Nothing kept there is deleted for room:
         * each record is money its words can still bring home. */
        if (!writeOffRoomFor(held)) {
          console.warn('[foxy] replace: the written-off store is at its limit (' + WRITTEN_OFF_BYTES_MAX + ' characters); nothing more is offered');
          return { full: true, keys: [], mints: [] };
        }
        var by = /** @type {Object<string, any>} */ ({}), out = /** @type {any[]} */ ([]);
        var group = function (x) {
          var k = x.mint + '|' + x.unit;
          if (!by[k]) {
            by[k] = { mint: x.mint, host: hostOf(x.mint), unit: x.unit, amount: 0, count: 0, unchecked: 0, since: writeOffSilentSince(x.mint, now) };
            out.push(by[k]);
          }
          return by[k];
        };
        held.rows.forEach(function (x) {
          var g = group(x);
          if (x.unchecked) g.unchecked += 1;
          else { g.amount += x.amount; g.count += 1; }
        });
        held.swaps.forEach(function (x) {
          var g = group(x);
          if (x.counted && x.amount > 0) { g.amount += x.amount; g.count += 1; }
        });
        return { keys: held.keys, mints: out.filter(function (g) { return g.count > 0 || g.unchecked > 0; }) };
      });
    });
  }

  function writeOffRefusal() {
    var e = /** @type {any} */ (new Error(SETTLING));
    e.foxySettling = true;
    return e;
  }

  /* Before the phone is asked: the record of what the person saw (`keys`), and nothing else, with the plan made again and
   * every mint asked afresh (a mint that answered meanwhile, or something new, and nothing is written), and the words in
   * use. The rows and takes stay where they are. */
  function writeOffForReplace(keys) {
    var want = (Array.isArray(keys) ? keys : []).map(String).sort().join('\n');
    return writeOffPlan(true).then(function (plan) {
      if (!plan || plan.full || !want || plan.keys.slice().sort().join('\n') !== want) throw writeOffRefusal();
      return tillWordsLookHeld().then(function () {
        // made again after the phone answered: nothing new holds the seed, and it is what the person saw
        var held = writeOffHeld();
        if (settlingHolds().other || tillCodesListening() || held.keys.slice().sort().join('\n') !== want) throw writeOffRefusal();
        if (writtenOffList().some(function (r) { return r.state === 'replacing'; })) throw writeOffRefusal();
        var now = Date.now();
        var raw = new Uint8Array(4);
        (window.crypto || window.msCrypto).getRandomValues(raw);
        var kept = /** @type {Object<string, boolean>} */ ({});
        writtenOffList().forEach(function (r) {
          r.rows.forEach(function (x) { if (x && x.key) kept[String(x.key)] = true; });
          writeOffSwapsOf(r).forEach(function (s) { if (s && s.id) kept['swap:' + String(s.id)] = true; });
        });
        var passes = /** @type {any[]} */ ([]), locks = /** @type {Object<string, any>} */ ({}), all = lockKeys();
        held.rows.map(function (x) { return String(x.row.pass || ''); })
          .concat(held.swaps.map(function (x) { return String(x.swap.till.pass || ''); })).forEach(function (id) {
            // each code's lock row, by which the phone says whose words its rows are (`writeOffWordsOf`), even where the code is gone
            if (all['till-' + id]) locks['till-' + id] = all['till-' + id];
            var p = tillPassById(id);
            if (!p || passes.some(function (q) { return q.id === p.id; })) return;
            passes.push(p);
          });
        var rec = {
          id: 'wo-' + now + '-' + hexOf(raw), at: now, state: 'replacing', keys: held.keys,
          // what an earlier record keeps already is not kept twice (R7)
          rows: held.rows.filter(function (x) { return !kept[String(x.row.key)]; }).map(function (x) {
            return { kind: 'till', key: String(x.row.key), mint: x.mint, unit: x.unit, amount: x.amount, unchecked: x.unchecked,
                     silentSince: writeOffSilentSince(x.mint, now), row: x.row };
          }),
          swaps: held.swaps.filter(function (x) { return !kept['swap:' + String(x.swap.id)]; }).map(function (x) {
            return Object.assign({}, x.swap, { writeOffCounted: x.counted });
          }),
          passes: passes, locks: locks,
        };
        mustSave(WRITTEN_OFF_KEY, writtenOffList().concat([rec]));
        return rec;
      });
    });
  }

  function writeOffForget(id) {
    var list = writtenOffList();
    var left = list.filter(function (r) { return r.id !== id; });
    if (left.length !== list.length) mustSave(WRITTEN_OFF_KEY, left);
  }

  // a history row's hash for a written-off payment: one each, and only for pieces the mint's keys checked
  function writeOffHash(key) { return 'writeoff-' + key; }

  // a take as a swaps' record again, without what the write-off noted on it
  function writeOffSwapBack(s) {
    var out = Object.assign({}, s);
    delete out.writeOffCounted;
    return out;
  }

  /* The words were replaced: the rows out of the inbox and the takes out of the swaps' records, then history, then the
   * record `written off`. `back`: the mints that answered when asked after the phone's alert (R3), named on the record.
   * Safe to run again (a kill between steps). */
  function writeOffFinish(id, back) {
    var rec = /** @type {any} */ (writtenOffList().filter(function (r) { return r.id === id; })[0]);
    if (!rec || rec.state !== 'replacing') return;
    var gone = /** @type {Object<string, boolean>} */ ({});
    (Array.isArray(rec.keys) ? rec.keys : rec.rows.map(function (x) { return x.key; })).forEach(function (k) { gone[String(k)] = true; });
    // 1. out of the inbox and the swaps' records: everything the person agreed to write off (`keys`, what an earlier record keeps among it)
    var inbox = tillInboxRows();
    var left = inbox.filter(function (r) { return !gone[String(r.key)]; });
    if (left.length !== inbox.length) mustSave(K.tillInbox, left);
    var swaps = loadSwaps();
    var swapsLeft = swaps.filter(function (s) { return !gone['swap:' + String(s.id)]; });
    if (swapsLeft.length !== swaps.length) mustSave(K.swaps, swapsLeft);
    // what the till took meanwhile, or a recovery found, is in the balance, not written off
    var seen = tillSeenList();
    var rows = rec.rows.filter(function (x) { return !writeOffTaken(x, seen); });
    var takes = writeOffSwapsOf(rec).filter(function (s) { return !writeOffSwapFound(s); });
    // 2. history, each checked payment once
    var logged = /** @type {Object<string, boolean>} */ ({});
    load(K.log, []).forEach(function (e) { if (e && typeof e.hash === 'string') logged[e.hash] = true; });
    var note = function (key, unit, amount, mint) {
      if (logged[writeOffHash(key)] || !(amount > 0)) return;
      try {
        logTx(unitRow(unit, {
          dir: 'in', sats: amount, feeSats: 0, settled: true, state: 'failed', failed: true, writtenOff: true,
          memo: 'Written off', hash: writeOffHash(key), mint: mint,
        }));
      } catch (e) { console.error('[foxy] replace: a written-off payment could not go into history:', e && e.message); }
    };
    rows.forEach(function (x) { if (!x.unchecked) note(x.key, x.unit, x.amount, x.mint); });
    takes.forEach(function (s) {
      if (s.writeOffCounted) note('swap:' + s.id, unitOf(s.unit) || 'sat', Math.round(Number(satsOf(s.expect != null ? s.expect : s.amount)) || 0), canonicalMint(String(s.mint || '')));
    });
    // 3. the record
    var now = Date.now();
    mustSave(WRITTEN_OFF_KEY, writtenOffList().map(function (r) {
      if (r.id !== id) return r;
      var out = Object.assign({}, r, { state: 'written off', doneAt: now, rows: rows, swaps: takes });
      if (back && back.length) out.answeredAfter = { at: now, mints: back };
      return out;
    }));
    var unchecked = rows.filter(function (x) { return x.unchecked; }).length;
    console.warn('[foxy] replace: the seed was replaced; ' + rows.length + ' cashier payment(s)'
      + (takes.length ? ' and ' + takes.length + ' unanswered take(s)' : '') + ' written off'
      + (unchecked ? ' (' + unchecked + ' not checked by the mint’s keys, kept out of history)' : '')
      + ', kept in the written-off store for the replaced words');
    if (back && back.length) {
      console.warn('[foxy] replace: ' + back.map(hostOf).join(', ') + ' answered after the phone replaced the words; '
        + 'those payments are kept for the replaced words, which bring them home put back on this phone');
    }
  }

  /* The words the record was written under are the phone's: whatever of it is not where it was, and not taken or found,
   * goes back (rows to the inbox, takes to the swaps' records), with its cashier codes and lock rows where a prune let them
   * go (`tillPrune`, `tillForget`); then the record goes, and its history rows with it. Answers how many went back. */
  function writeOffPutBack(rec) {
    var seen = tillSeenList();
    var inbox = tillInboxRows();
    var have = /** @type {Object<string, boolean>} */ ({});
    inbox.forEach(function (r) { have[String(r.key)] = true; });
    var back = rec.rows.filter(function (x) { return x && x.row && !have[String(x.key)] && !writeOffTaken(x, seen); });
    var swaps = loadSwaps();
    var haveSwap = /** @type {Object<string, boolean>} */ ({});
    swaps.forEach(function (s) { haveSwap[String(s.id)] = true; });
    var takes = writeOffSwapsOf(rec).filter(function (s) { return s && s.id && !haveSwap[String(s.id)] && !writeOffSwapFound(s); });
    if (back.length || takes.length) {
      var passes = tillPassRows();
      var ids = /** @type {Object<string, boolean>} */ ({});
      passes.forEach(function (p) { ids[p.id] = true; });
      var wanted = back.map(function (x) { return String(x.row.pass); }).concat(takes.map(function (s) { return String(s.till.pass); }));
      var need = (Array.isArray(rec.passes) ? rec.passes : []).filter(function (p) { return p && !ids[p.id] && wanted.indexOf(p.id) >= 0; });
      if (need.length) mustSave(K.tillPasses, passes.concat(need));
      var locks = lockKeys();
      need.forEach(function (p) {
        var id = 'till-' + p.id;
        if (!locks[id] && rec.locks && rec.locks[id]) keepLockKey(id, rec.locks[id]);
      });
      if (back.length) mustSave(K.tillInbox, inbox.concat(back.map(function (x) { return x.row; })));
      if (takes.length) mustSave(K.swaps, swaps.concat(takes.map(writeOffSwapBack)));
    }
    /* then its history rows, refused aloud (`mustSave`), and only then off the written-off store: a kill (or a full store)
     * between any two leaves the record, which the next look settles here. History went last, with `save`, and a kill
     * before it left a "Written off" row for good beside the payment come home (review 2, N2). */
    var drop = /** @type {Object<string, boolean>} */ ({});
    rec.rows.forEach(function (x) { drop[writeOffHash(x.key)] = true; });
    writeOffSwapsOf(rec).forEach(function (s) { drop[writeOffHash('swap:' + s.id)] = true; });
    var log = load(K.log, []);
    if (Array.isArray(log)) {
      var kept = log.filter(function (e) { return !(e && drop[e.hash]); });
      if (kept.length !== log.length) mustSave(K.log, kept);
    }
    writeOffForget(rec.id);
    if (back.length || takes.length || rec.state === 'written off') {
      console.log('[foxy] replace: the words a write-off was made under are this phone’s; ' + back.length
        + ' cashier payment(s) back in the inbox' + (takes.length ? ' and ' + takes.length + ' take(s) back to be recovered' : '')
        + ', taken when the mint answers');
    }
    return back.length + takes.length;
  }

  // whether any record waits on the words in use (a look has something to do)
  function writeOffPending() {
    return writtenOffList().some(function (r) {
      return r.state === 'replacing' || (r.state === 'written off' && (r.rows.length > 0 || writeOffSwapsOf(r).length > 0));
    });
  }

  /* The seed epoch (03-seed-counters-logs.js `secretEpoch`) of the last look that found no written-off record of the words
   * in use: with nothing `replacing`, records written under other words stay so until this page's words change, so the
   * phone is not asked again at every drain. */
  var writeOffLookedAt = -1;

  /* Every record against the words in use (step 3 above). Never while this page's own write-off is in flight. Answers how
   * many records were settled; 0 when the phone does not say which words it has, and nothing moves. */
  function writeOffReconcile() {
    if (writeOffBusy || !writeOffPending()) return Promise.resolve(0);
    if (writeOffReconciling) return writeOffReconciling;
    var replacing = writtenOffList().some(function (r) { return r.state === 'replacing'; });
    if (!replacing && writeOffLookedAt === secretEpoch) return Promise.resolve(0);
    var epoch = secretEpoch;
    // every record's codes, their lock rows from the record where a prune let the code go
    var run = Promise.resolve().then(function () {
      var ids = /** @type {string[]} */ ([]), locks = /** @type {Object<string, any>} */ ({});
      writtenOffList().forEach(function (rec) {
        writeOffPassesOf(rec).forEach(function (id) {
          ids.push(id);
          if (rec.locks && rec.locks['till-' + id]) locks['till-' + id] = rec.locks['till-' + id];
        });
      });
      return tillWordsLook(ids, locks);
    }).then(function (by) {
      if (writeOffBusy) return 0;
      var n = 0, open = 0;
      writtenOffList().forEach(function (rec) {
        var pending = rec.state === 'replacing' || (rec.state === 'written off' && (rec.rows.length || writeOffSwapsOf(rec).length));
        if (!pending) return;
        var mine = writeOffWordsOf(rec, by);
        // the phone not saying (nothing moves), or a record kept for other words (it waits for them)
        if (mine === null) { open += 1; return; }
        try {
          if (rec.state === 'replacing') {
            if (mine) writeOffPutBack(rec); else writeOffFinish(rec.id, []);
            n += 1;
          } else if (mine) {
            writeOffPutBack(rec);
            n += 1;
          }
        } catch (e) {
          // a write refused (the store full): the record stays as it was, for the next look
          open += 1;
          console.error('[foxy] replace: a written-off record could not be settled now; it stays for the next look:', (e && e.message) || e);
        }
      });
      /* Looked at for this seed only when nothing was left for a later look: a write a full store refused, or a phone that
       * did not say, is tried at the next drain, not at the next launch (review 2, N5). */
      if (!open && epoch === secretEpoch && !writtenOffList().some(function (r) { return r.state === 'replacing'; })) writeOffLookedAt = epoch;
      return n;
    });
    writeOffReconciling = run;
    var clear = function () { if (writeOffReconciling === run) writeOffReconciling = null; };
    run.then(clear, clear);
    return run;
  }

  /* Rows the inbox's drain leaves alone (`tillDrain`): those of a record still `replacing` when no look could settle it
   * (the phone not saying which words it has). They may be locked to words the phone no longer holds. */
  function writeOffUnsettled() {
    var out = /** @type {Object<string, boolean>} */ ({});
    // held while the page's own Replace is in flight too: a take begun then is cut out of the record (B4-H08)
    writtenOffList().forEach(function (r) {
      if (r.state !== 'replacing') return;
      (Array.isArray(r.keys) ? r.keys : []).forEach(function (k) { out[String(k)] = true; });
    });
    return out;
  }

  /* adoptCandidate's settling refusal, with the person's yes: the record made first, and the words in use deciding where
   * what it holds goes. `go` is the adoption, answering true for words replaced. */
  /** @param {any} refused @param {any} writeOff @param {function(): any} go */
  function adoptPastSettling(refused, writeOff, go) {
    if (!writeOff || !(refused && refused.foxySettling)) return Promise.reject(refused);
    var busy = false;
    var free = function () { if (busy) { busy = false; writeOffBusy = Math.max(0, writeOffBusy - 1); } };
    // the record's next step, or left for the next look where a write is refused: never a throw over the Replace's outcome
    var step = function (what, fn) {
      try { fn(); }
      catch (e) { console.error('[foxy] replace: the written-off record could not be ' + what + ' now; the next look does it:', (e && e.message) || e); }
    };
    // every record looked at first, and only then this one made (a record left `replacing` refuses it)
    return writeOffReconcile().then(function () {
      writeOffBusy += 1;
      busy = true;
      return writeOffForReplace(writeOff);
    }).then(function (rec) {
      return Promise.resolve().then(go).then(function (replaced) {
        if (replaced !== true) {
          // "same": nothing was replaced, and nothing left where it was
          free();
          step('let go', function () { writeOffPutBack(rec); });
          return replaced;
        }
        // replaced: each mint asked once more before anything leaves (R3); an answer is noted, and it waits for these words
        var mints = rec.rows.map(function (x) { return x.mint; })
          .concat(writeOffSwapsOf(rec).map(function (s) { return canonicalMint(String(s.mint || '')); }))
          .filter(function (m, i, a) { return !!m && a.indexOf(m) === i; });
        return Promise.all(mints.map(function (m) { return writeOffProbe(m, true).then(null, function () { return true; }); })).then(function (silent) {
          free();
          step('finished', function () { writeOffFinish(rec.id, mints.filter(function (m, i) { return !silent[i]; })); });
          return replaced;
        });
      }, function (e) {
        free();
        // refused before the phone's write: nothing was replaced
        if (!(e && e.foxyMaybeSaved)) {
          step('let go', function () { writeOffPutBack(rec); });
          throw e;
        }
        // whether the words were saved is not known here: the phone's words decide, now and at every boot
        return writeOffReconcile().then(function () { throw e; }, function () { throw e; });
      });
    }).then(function (v) { free(); return v; }, function (e) { free(); throw e; });
  }

  /* For the Replace screen: what it would write off, or null (`writeOffPlan`). */
  FoxyWallet.replaceWriteOffPlan = function () {
    return writeOffPlan(false).then(null, function (e) {
      console.warn('[foxy] replace: whether anything can be written off is not known:', e && e.message);
      return null;
    });
  };
  /* How many cashier's payments wait on this phone for the words their code was made under (08d-till.js
   * `tillOtherWordsRows`): the Replace screen says so. */
  FoxyWallet.replaceOtherWords = function () {
    return tillWordsLookHeld().then(function () { return tillOtherWordsRows().length; }, function () { return 0; });
  };
  /* What was written off at Replaces before, newest last (kept until the words it was written under bring it home). */
  FoxyWallet.writtenOff = function () { return writtenOffList(); };
  // the look at every record against the words in use (step 3), for the suites and the boot
  FoxyWallet._writeOffReconcile = function () { return writeOffReconcile(); };
  // the gap between the yes's asks of a mint, for the suites (N3)
  FoxyWallet._writeOffAskGap = function (ms) { writeOffAskGapMs = Math.max(0, Number(ms) || 0); };

  /* ---- Seed Replace past a cashier's payment at a mint gone for good ---------------------------------------------------
   *
   * A cashier's payment kept for later (`foxy.till.inbox`, 08d-till.js) is locked to keys this seed derives, so it holds Seed
   * Replace (`settling`) until it is taken. Taking it needs its mint. A mint that never comes back held Replace for good, with
   * no way out (keeper, 2026-11-26: "this money is lost; replace anyway").
   *
   * So the Replace screen offers to write such payments off, and only when all of these hold:
   *   - nothing else holds the seed (`settlingHolds().other`): no melt, swap, claim, on-chain record, payment waiting in
   *     `foxy.req.unclaimed` (in the balance, and a card's money is kept there) or Ecash ID delivery (those go back to
   *     their payer at their locktime by themselves);
   *   - every row's mint has been silent for WRITE_OFF_SILENT_MS: three counted failures at least, the first that long ago,
   *     and no answer since (98-mint-health.js clears the record on any answer, a refusal as well, and counts a failure
   *     only while Tor is shown carrying other traffic);
   *   - and asked again now, it still does not answer while Tor carries other traffic (`writeOffProbe`).
   *
   * Two weeks, not one: a hold let go at the week is how a payment at a mint down for ten days was lost to new words
   * before (`tillInboxHolding`, outside red team 2, RT-JS4), and a mint's maintenance or a host's outage is days, not
   * weeks. A wait of a fortnight costs a rare person a fortnight; writing off money at a mint that comes back on day
   * eleven costs them the money.
   *
   * Written off is not deleted. Each row goes whole, with its cashier code, into `foxy.replace.writtenoff`, before the
   * inbox lets it go, and a FAILED row marked `writtenOff` goes into history, outside the sums as any failed row is. The
   * pieces stay locked to the seed being replaced: if the mint comes back, those words open them. The phone's Replace alert
   * answered No (or refused before its write) puts every row back where it was. */
  var WRITTEN_OFF_KEY = 'foxy.replace.writtenoff';
  var WRITE_OFF_SILENT_MS = 14 * 86400000;
  var WRITE_OFF_PROBE_MS = 20000;            // how long the fresh ask is given
  var WRITE_OFF_PROBED_FOR_MS = 5 * 60000;   // a fresh ask's "still silent" is good for this long
  var writeOffProbed = /** @type {Object<string, number>} */ ({});

  function writtenOffList() {
    var l = load(WRITTEN_OFF_KEY, []);
    return Array.isArray(l) ? l : [];
  }

  // the rows holding Replace, each with its mint and money as its body says
  function writeOffRows() {
    return tillInboxHolding().map(function (r) {
      var j = null;
      try { j = JSON.parse(String(r.body || '')); } catch (e) { j = null; }
      var proofs = j && Array.isArray(j.proofs) ? j.proofs : [];
      return {
        row: r,
        mint: j && typeof j.mint === 'string' ? canonicalMint(j.mint) : '',
        unit: unitOf(j && j.unit) || 'sat',
        amount: proofs.reduce(function (n, p) { return n + Math.round(Number(satsOf(p && p.amount)) || 0); }, 0),
      };
    });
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
   * (`noteMintAnswer`); Tor not up, or nothing else getting through, is no proof the mint is gone. */
  function writeOffProbe(mint) {
    var had = writeOffProbed[mint];
    if (had && Date.now() - had < WRITE_OFF_PROBED_FOR_MS && writeOffSilentSince(mint, Date.now())) return Promise.resolve(true);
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

  /* What a Replace would write off, or null where it offers nothing: { keys, mints: [{ mint, host, unit, amount, count,
   * since }] }, by mint and unit. */
  function writeOffPlan() {
    var h = settlingHolds();
    if (h.other || !(h.till > 0)) return Promise.resolve(null);
    var list = writeOffRows();
    var now = Date.now();
    if (list.length !== h.till || list.some(function (x) { return !x.mint || !(x.amount > 0) || !writeOffSilentSince(x.mint, now); })) {
      return Promise.resolve(null);
    }
    var mints = list.map(function (x) { return x.mint; }).filter(function (m, i, a) { return a.indexOf(m) === i; });
    return Promise.all(mints.map(writeOffProbe)).then(function (silent) {
      if (silent.some(function (s) { return !s; })) return null;
      var by = /** @type {Object<string, any>} */ ({}), out = /** @type {any[]} */ ([]);
      list.forEach(function (x) {
        var k = x.mint + '|' + x.unit;
        if (!by[k]) {
          by[k] = { mint: x.mint, host: hostOf(x.mint), unit: x.unit, amount: 0, count: 0, since: writeOffSilentSince(x.mint, now) };
          out.push(by[k]);
        }
        by[k].amount += x.amount;
        by[k].count += 1;
      });
      return { keys: list.map(function (x) { return String(x.row.key); }), mints: out };
    });
  }

  function writeOffRefusal() {
    var e = /** @type {any} */ (new Error(SETTLING));
    e.foxySettling = true;
    return e;
  }

  /* Before the phone is asked: the rows the person saw (`keys`), and no others, into the written-off store and out of the
   * inbox, with the plan made again (a mint that answered meanwhile, or a new row, and nothing is written). */
  function writeOffForReplace(keys) {
    var want = (Array.isArray(keys) ? keys : []).map(String).sort().join('\n');
    return writeOffPlan().then(function (plan) {
      if (!plan || !want || plan.keys.slice().sort().join('\n') !== want) throw writeOffRefusal();
      var now = Date.now();
      var list = writeOffRows();
      var rec = {
        id: 'wo-' + now, at: now, state: 'replacing',
        rows: list.map(function (x) {
          return { kind: 'till', key: String(x.row.key), mint: x.mint, unit: x.unit, amount: x.amount,
                   silentSince: writeOffSilentSince(x.mint, now), row: x.row, pass: tillPassById(String(x.row.pass || '')) || null };
        }),
      };
      mustSave(WRITTEN_OFF_KEY, writtenOffList().concat([rec]));
      var gone = /** @type {Object<string, boolean>} */ ({});
      rec.rows.forEach(function (x) { gone[x.key] = true; });
      try { mustSave(K.tillInbox, tillInboxRows().filter(function (r) { return !gone[String(r.key)]; })); }
      catch (e) { writeOffForget(rec.id); throw e; }
      if (settling()) { writeOffUndo(rec); throw writeOffRefusal(); }
      console.warn('[foxy] replace: ' + rec.rows.length + ' cashier payment(s) at ' + plan.mints.map(function (m) { return m.host; }).join(', ')
        + ' set aside as written off; the mint has not answered since ' + new Date(plan.mints[0].since).toISOString());
      return rec;
    });
  }

  function writeOffForget(id) {
    save(WRITTEN_OFF_KEY, writtenOffList().filter(function (r) { return !(r && r.id === id); }));
  }

  // nothing was replaced: every row back in the inbox, and the record let go
  function writeOffUndo(rec) {
    var rows = tillInboxRows();
    var have = /** @type {Object<string, boolean>} */ ({});
    rows.forEach(function (r) { have[String(r.key)] = true; });
    rec.rows.forEach(function (x) { if (!have[x.key]) rows.push(x.row); });
    try { mustSave(K.tillInbox, rows); }
    catch (e) {
      console.error('[foxy] replace: the cashier payments could not go back to the inbox; they stay in the written-off store');
      return;
    }
    writeOffForget(rec.id);
    console.log('[foxy] replace: nothing was replaced; ' + rec.rows.length + ' cashier payment(s) back in the inbox');
  }

  // replaced (or may be): the record kept for good, and each row in history
  function writeOffKept(rec) {
    save(WRITTEN_OFF_KEY, writtenOffList().map(function (r) {
      return r && r.id === rec.id ? Object.assign({}, r, { state: 'written off', doneAt: Date.now() }) : r;
    }));
    rec.rows.forEach(function (x) {
      try {
        logTx(unitRow(x.unit, {
          dir: 'in', sats: x.amount, feeSats: 0, settled: true, state: 'failed', failed: true, writtenOff: true,
          memo: 'Written off', hash: 'writeoff-' + x.key, mint: x.mint,
        }));
      } catch (e) { console.error('[foxy] replace: a written-off payment could not go into history:', e && e.message); }
    });
    console.warn('[foxy] replace: the seed was replaced; ' + rec.rows.length + ' cashier payment(s) written off, kept in the written-off store');
  }

  /* adoptCandidate's settling refusal, with the person's yes: the rows written off first, and the outcome of the adoption
   * deciding whether they stay so. `go` is the adoption, answering true for words replaced. */
  /** @param {any} refused @param {any} writeOff @param {function(): any} go */
  function adoptPastSettling(refused, writeOff, go) {
    if (!writeOff || !(refused && refused.foxySettling)) return Promise.reject(refused);
    return writeOffForReplace(writeOff).then(function (rec) {
      return Promise.resolve().then(go).then(function (replaced) {
        if (replaced === true) writeOffKept(rec); else writeOffUndo(rec);
        return replaced;
      }, function (e) {
        // words that may have been saved keep the record as written off; a refusal before the phone's write puts it back
        if (e && e.foxyMaybeSaved) writeOffKept(rec); else writeOffUndo(rec);
        throw e;
      });
    });
  }

  /* For the Replace screen: what it would write off, or null (`writeOffPlan`). */
  FoxyWallet.replaceWriteOffPlan = function () {
    return writeOffPlan().then(null, function (e) {
      console.warn('[foxy] replace: whether anything can be written off is not known:', e && e.message);
      return null;
    });
  };
  /* What was written off at Replaces before, newest last (kept for good). */
  FoxyWallet.writtenOff = function () { return writtenOffList(); };

  /* ---- beta reports (Foxy/Debug/BetaReports.swift, docs/BETA-REPORTS.md) -------------------------------------------
   *
   * While Foxy is in testing it sends home how long its own steps take and whether they worked: fixed step names, a
   * time, an outcome and a fixed code, and nothing else. The phone holds the lists and refuses anything off them; the
   * page only ever hands over those few fields, and a time it measured itself (`betaStep` takes when the step began,
   * never a number of its own). Off a beta build, before the notice, or with BETA REPORTS off, the phone keeps nothing.
   *
   * `betaView` is the phone's last answer, so a build that is not a beta stops asking after the first. */
  var BETA_MINTS = { 'forge.flashapp.me': 'forge', 'mint.minibits.cash': 'minibits', 'mint.macadamia.cash': 'macadamia' };
  // (Build 33) and a screen's name, FIND LOST MONEY's path and answer: words only, each checked by the phone against its list
  var BETA_GIVEN = { code: 1, counts: 1, mint: 1, card: 1, saved: 1, screen: 1, path: 1, answer: 1 };
  var betaView = null;

  // a shipped mint by name; any other mint, and anything that is not a mint's address, is "other"
  function betaMintName(url) {
    var host = String(url || '').toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
    return Object.prototype.hasOwnProperty.call(BETA_MINTS, host) ? BETA_MINTS[host] : 'other';
  }

  /* (Build 33) The screens the beta reports may name (BetaSchema.screens, the same list): any other is "other", so a screen added
   * later is never sent by its name until it is on both lists. Only the name: nothing a screen shows. */
  var BETA_SCREENS = ['home', 'amount', 'currency', 'confirm', 'paid', 'history', 'txDetail', 'contacts', 'change', 'walletPick',
    'payFrom', 'sendHow', 'sendType', 'sendScan', 'sendConfirm', 'sendDone', 'sendFail', 'feeTooLow', 'tokenOut', 'reqOffer',
    'depConfirm', 'trConfirm', 'ocConfirm', 'priceConfirm', 'crossConfirm', 'cidConfirm', 'qrpConfirm', 'swap', 'swapConfirm',
    'swapDone', 'switchMint', 'newMint', 'holdChoice', 'importSeed', 'rsConfirm', 'fieldLog', 'bankAsk', 'bkStart',
    'spAmount', 'spWays', 'spShares', 'spPayer', 'spAssign', 'spWaiting', 'spAllPaid', 'tillTips',
    'flashcard', 'fcWelcome', 'fcName', 'fcLimits', 'fcLimitConfirm', 'fcMoveConfirm', 'fcOuConfirm', 'fcXlConfirm',
    'fcXmConfirm', 'fcRestore', 'fcSpeed', '1a', '1b', '1d', '1e', '1f',
    'findLost', 'proofPay', 'reportProblem', 'betaCode',
    // (Build 34) the SEND ALL confirmation, PASTE AN INVOICE and the SEND ALL report
    'saConfirm', 'saExact', 'saDone', 'other'];
  function betaScreenName(name) {
    var n = String(name == null ? '' : name);
    return BETA_SCREENS.indexOf(n) >= 0 ? n : 'other';
  }

  /* (Build 33) A step that can run past the hour a step may say (an offline payment waiting days to clear): its time capped at the
   * hour, and the whole days past it as the count `days`. */
  var BETA_HOUR_MS = 3600000;
  function betaLong(step, began, outcome, more) {
    var b = Number(began);
    if (!isFinite(b)) return;
    var over = Date.now() - b;
    var m = Object.assign({}, more || {});
    if (over > BETA_HOUR_MS) {
      m.counts = Object.assign({}, m.counts || {}, { days: Math.floor(over / 86400000) });
      b = Date.now() - BETA_HOUR_MS;
    }
    betaStep(step, b, outcome, m);
  }

  /* (Build 33) FIND LOST MONEY's outcome, one step a case: `path` how the person came (history, sent.ln … receive.unknown, low), `answer`
   * how it ended (settled, fixed, fixable, waiting, spent_elsewhere, explained, report, left), `began` when FIND LOST MONEY opened
   * (Date.now() then). Both from BetaSchema's lists, or the phone drops the step. Called by the FIND LOST MONEY screens (b33/find-lost). */
  var BETA_FIND_PATHS = ['history', 'sent.ln', 'sent.ecash', 'sent.onchain', 'sent.unknown',
    'receive.ln', 'receive.ecash', 'receive.onchain', 'receive.unknown', 'low'];
  var BETA_FIND_ANSWERS = ['settled', 'fixed', 'fixable', 'waiting', 'spent_elsewhere', 'explained', 'report', 'left'];
  function betaFindLost(path, answer, began) {
    var p = String(path || ''), a = String(answer || '');
    if (BETA_FIND_PATHS.indexOf(p) < 0 || BETA_FIND_ANSWERS.indexOf(a) < 0) return;
    if (a === 'left') betaLong('help.find', began, 'cut', { path: p, answer: a });
    else betaLong('help.find', began, 'ok', { path: p, answer: a });
  }

  /* (Build 33) REPORT A PROBLEM sent (`ok`), not sent (`failed`, with a code from the list where one is known: `timeout`, `no_route`,
   * `http.400` …), or given up by the person (`cut`), from SEND pressed (`began`). Called by REPORT A PROBLEM (b33/report). Nothing of
   * the report itself. */
  function betaReportProblem(outcome, began, code) {
    if (outcome === 'ok') betaStep('help.report', began, 'ok');
    else if (outcome === 'cut') betaStep('help.report', began, 'cut');
    else if (code) betaStep('help.report', began, 'failed', { code: String(code) });
    else betaStep('help.report', began, 'failed');
  }

  /* (Build 33) `receive.ln` once a quote, whichever path takes the money. The receive screen's watch opens the quote's
   * record (`betaLnBegin`, with its start and a reader of its counts); the watch's claim says it (`ok`, or `failed` where it
   * gives up), and so does the claim's lost answer brought back (`recoverIssued`: `ok` with the code `recovered`), from the
   * watch itself or from the sweep beside it. Whichever says first says it; the other says nothing. A watch let go before
   * either drops its record, as before: only a receive a person waited on is said. */
  var betaLnOpen = {};
  var BETA_LN_KEEP_MS = 86400000;
  function betaLnBegin(quote, began, counts) {
    var q = String(quote || '');
    if (!q) return null;
    var now = Date.now();
    Object.keys(betaLnOpen).forEach(function (k) { if (now - betaLnOpen[k].began > BETA_LN_KEEP_MS) delete betaLnOpen[k]; });
    var r = betaLnOpen[q];
    if (r && r.said) return r;
    r = betaLnOpen[q] = { began: began, said: false, counts: counts };
    return r;
  }
  function betaLnSaid(quote) {
    var r = betaLnOpen[String(quote || '')];
    return !r || r.said;
  }
  function betaLnSay(quote, outcome, code) {
    var r = betaLnOpen[String(quote || '')];
    if (!r || r.said) return false;
    r.said = true;
    var lnBegan = r.began;
    var counts = {};
    try { counts = typeof r.counts === 'function' ? r.counts() : {}; } catch (e) { counts = {}; }
    if (outcome === 'ok') betaStep('receive.ln', lnBegan, 'ok', { counts: counts, code: code || null });
    else betaStep('receive.ln', lnBegan, 'failed', { counts: counts, code: code || null });
    return true;
  }
  function betaLnDrop(quote) {
    var q = String(quote || '');
    if (betaLnOpen[q] && !betaLnOpen[q].said) delete betaLnOpen[q];
  }

  // a card's software by family: 2.0 to 2.3 and (Build 32) 3.0 to 3.3 by name, any 1.x as "1.x", anything else "other"
  function betaCardSoftware(version) {
    var v = String(version == null ? '' : version);
    if (/^[23]\.[0-3]$/.test(v)) return v;
    if (/^1\.[0-9]+$/.test(v)) return '1.x';
    return 'other';
  }

  // how a card's step ended, from its error's kind (`cardError`): taken off, said no, or anything else
  function betaCardOutcome(e) {
    var kind = e && e.card;
    if (kind === 'gone' || kind === 'interrupted' || kind === 'partial') return 'cut';
    if (kind === 'refused' || kind === 'declined') return 'refused';
    return 'failed';
  }

  function betaNative() {
    return !!(typeof window !== 'undefined' && window.webkit && window.webkit.messageHandlers
      && window.webkit.messageHandlers.foxy);
  }

  /* (Build 32, review L1) Whether the phone has said beta reports are being kept: a beta build, the notice seen, the switch on. Work done
   * only for a report (the store's timing, a race's wait) is done only then; with no answer yet, not at all. */
  function betaOn() {
    return !!(betaNative() && betaView && betaView.beta && betaView.on && betaView.seen);
  }

  /* One step: its name, when it began (Date.now() then), how it ended, and at most a code, counts, a mint's URL (sent
   * as its shipped name or "other") and a card's software. Never throws and never waits: a report is never in the way
   * of a payment. */
  function betaStep(step, began, outcome, more) {
    try {
      if (!betaNative() || (betaView && (!betaView.beta || !betaView.on || !betaView.seen))) return;
      var ms = Date.now() - Number(began);
      if (!isFinite(ms) || ms < 0) return;
      var msg = { step: String(step), ms: Math.round(ms), outcome: String(outcome) };
      var m = more || {};
      for (var k in BETA_GIVEN) {
        if (m[k] == null) continue;
        if (k === 'mint') msg.mint = betaMintName(m.mint);
        // (Build 32) a race's saved time, in whole ms: the phone bands it
        else if (k === 'saved') { var sv = Math.round(Number(m.saved)); if (isFinite(sv) && sv >= 0) msg.saved = sv; }
        else if (k === 'counts') {
          var c = {};
          for (var n in m.counts) if (typeof m.counts[n] === 'number') c[n] = m.counts[n];
          msg.counts = c;
        } else msg[k] = String(m[k]);
      }
      bridgeAsk('betaStep', msg, 10000).catch(function () {});
    } catch (e) { /* a report is never worth an error */ }
  }

  /* (Build 32) The beta reports' `store.write`: one payment's writes to the native store (backlog 576). `betaStoreMark()` at the payment's
   * start; `betaStoreTell(mark)` at its end, which waits (never in the payment's way) for every write made so far to be durable, and says
   * how many batches became durable between the two and their waits summed (FoxyStore `measured.durableMs`). Background writes in the
   * same moments count too. No native store (the browser, a test): nothing. */
  function betaStoreMark() {
    if (!betaOn()) return null;
    try {
      var st = typeof FoxyStore !== 'undefined' && FoxyStore && FoxyStore.MODE && FoxyStore._state ? FoxyStore._state() : null;
      var m = st && st.measured;
      return m && typeof m.durableMs === 'number' ? { n: m.durableBatches, ms: m.durableMs } : null;
    } catch (e) { return null; }
  }
  function betaStoreTell(mark) {
    if (!mark) return;
    try {
      FoxyStore.settled().then(function () {
        var now = betaStoreMark();
        if (!now) return;
        var writes = Math.max(0, now.n - mark.n), ms = Math.max(0, now.ms - mark.ms);
        if (!writes) return;
        var began = Date.now() - ms;
        betaStep('store.write', began, 'ok', { counts: { writes: writes } });
      }, function () {});
    } catch (e) { /* a report is never worth an error */ }
  }

  // `p`, and once it has resolved, `betaStoreTell(mark)`; a rejection passes untouched
  function betaStoreOn(mark, p) {
    if (!mark) return p;
    return p.then(function (v) { betaStoreTell(mark); return v; });
  }

  /* (Build 32) The beta reports' `mint.race`: one request raced on two copies, which won (`race.first`, `race.twin`, `race.second`) and the
   * time racing saved: the first copy's answer less the winner's, both timed from the race's start (the first's own win saved none).
   * Where the first copy failed, or had not answered `BETA_RACE_WAIT_MS` on, there is no time to set against the winner's: no `saved` is
   * sent, so a band means time really saved (review L4), and a race step with none is one the race rescued. Said once the other copy has
   * ended or the wait is over, so nothing waits on it. `firstMs`: the first copy's time, null where it failed or never answered. */
  var BETA_RACE_WAIT_MS = 30000;
  function betaRace(began, endpoint, winner, winMs, firstMs) {
    var at = Date.now() - winMs;
    if (!(at > 0)) return;
    began = at;
    if (winner === 'first') { betaStep('mint.race', began, 'ok', { code: 'race.first', mint: endpoint, saved: 0 }); return; }
    var code = winner === 'twin' ? 'race.twin' : 'race.second';
    if (firstMs === null) {
      if (code === 'race.twin') betaStep('mint.race', began, 'ok', { code: 'race.twin', mint: endpoint });
      else betaStep('mint.race', began, 'ok', { code: 'race.second', mint: endpoint });
      return;
    }
    var saved = Math.max(0, firstMs - winMs);
    if (code === 'race.twin') betaStep('mint.race', began, 'ok', { code: 'race.twin', mint: endpoint, saved: saved });
    else betaStep('mint.race', began, 'ok', { code: 'race.second', mint: endpoint, saved: saved });
  }

  /* The switch, the notice and the BETA REPORTS screen: 'state', 'seen', 'on', 'off' or 'clear', and (Build 33) 'tester' or 'pair'
   * with a code, or 'pairMake' (the phone makes a pairing code). Resolves { beta, on, seen, count, addressed, envelope, waiting:
   * [{ hour, text }], tester, pair, testerDays, pairDays, keepDays }; with no phone, a build that is not a beta. */
  function betaReports(op, code) {
    var none = { beta: false, on: false, seen: false, count: 0, addressed: false, envelope: '', waiting: [], tester: '', pair: '',
      testerDays: 0, pairDays: 0, keepDays: 0 };
    if (!betaNative()) return Promise.resolve(none);
    var ask = { op: String(op || 'state') };
    // (Build 33) a tester's or pairing code, for 'tester' and 'pair' (the phone keeps only a code of its kind, never a PIN; '' forgets it)
    if ((ask.op === 'tester' || ask.op === 'pair') && code !== undefined) ask.code = String(code);
    return bridgeAsk('betaReports', ask, 10000).then(function (t) {
      var v;
      try { v = JSON.parse(t); } catch (e) { v = null; }
      if (!v || typeof v !== 'object') return none;
      betaView = {
        beta: v.beta === true, on: v.on === true, seen: v.seen === true, count: Number(v.count) || 0,
        addressed: v.addressed === true, envelope: String(v.envelope || ''),
        tester: typeof v.tester === 'string' ? v.tester : '', pair: typeof v.pair === 'string' ? v.pair : '',
        testerDays: Number(v.testerDays) || 0, pairDays: Number(v.pairDays) || 0, keepDays: Number(v.keepDays) || 0,
        waiting: Array.isArray(v.waiting) ? v.waiting.map(function (w) {
          return { hour: String((w && w.hour) || ''), text: String((w && w.text) || '') };
        }) : [],
      };
      return betaView;
    }, function () { return none; });
  }

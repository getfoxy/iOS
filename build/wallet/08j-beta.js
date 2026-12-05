  /* ---- beta reports (Foxy/Debug/BetaReports.swift, docs/BETA-REPORTS.md) -------------------------------------------
   *
   * While Foxy is in testing it sends home how long its own steps take and whether they worked: fixed step names, a
   * time, an outcome and a fixed code, and nothing else. The phone holds the lists and refuses anything off them; the
   * page only ever hands over those few fields, and a time it measured itself (`betaStep` takes when the step began,
   * never a number of its own). Off a beta build, before the notice, or with BETA REPORTS off, the phone keeps nothing.
   *
   * `betaView` is the phone's last answer, so a build that is not a beta stops asking after the first. */
  var BETA_MINTS = { 'forge.flashapp.me': 'forge', 'mint.minibits.cash': 'minibits', 'mint.macadamia.cash': 'macadamia' };
  var BETA_GIVEN = { code: 1, counts: 1, mint: 1, card: 1, saved: 1 };
  var betaView = null;

  // a shipped mint by name; any other mint, and anything that is not a mint's address, is "other"
  function betaMintName(url) {
    var host = String(url || '').toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
    return Object.prototype.hasOwnProperty.call(BETA_MINTS, host) ? BETA_MINTS[host] : 'other';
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

  /* The switch, the notice and the BETA REPORTS screen: 'state', 'seen', 'on', 'off' or 'clear'. Resolves
   * { beta, on, seen, count, addressed, envelope, waiting: [{ hour, text }] }; with no phone, a build that is not a beta. */
  function betaReports(op) {
    var none = { beta: false, on: false, seen: false, count: 0, addressed: false, envelope: '', waiting: [] };
    if (!betaNative()) return Promise.resolve(none);
    return bridgeAsk('betaReports', { op: String(op || 'state') }, 10000).then(function (t) {
      var v;
      try { v = JSON.parse(t); } catch (e) { v = null; }
      if (!v || typeof v !== 'object') return none;
      betaView = {
        beta: v.beta === true, on: v.on === true, seen: v.seen === true, count: Number(v.count) || 0,
        addressed: v.addressed === true, envelope: String(v.envelope || ''),
        waiting: Array.isArray(v.waiting) ? v.waiting.map(function (w) {
          return { hour: String((w && w.hour) || ''), text: String((w && w.text) || '') };
        }) : [],
      };
      return betaView;
    }, function () { return none; });
  }

    /* ---- SEND ALL (08s-send-all.js, build/app/26zc-send-all.js) ----
     *
     * `sendAllSources()` every pile and the money SEND ALL cannot include, with why; `sendAllPlan(dest, picks, opts)` the
     * plan the confirmation shows (quotes asked, nothing sent); `sendAllRun(plan, onStage)` sends it, leg by leg;
     * `sendAllState()` the last run as kept (a run killed part way is marked stopped here, its leg in flight `unknown`,
     * never sent again); `sendAllForget()` lets a finished run's record go. `sendAllPaidBefore(address)` whether this
     * phone has paid an on-chain address before. */
    sendAllSources: function () { return saSources(); },
    sendAllPlan: function (dest, picks, opts) { return saPlan(dest, picks, opts); },
    sendAllRun: function (plan, onStage) { return saRun(plan, onStage); },
    sendAllState: function () { return saRunning ? saStored(saRunning) : saRecover(); },
    sendAllRunning: function () { return !!saRunning; },
    /* Whether a history row is one SEND ALL's run (running, or the last kept) made: a leg's payment, a move's melt or its
     * landing at the far mint. The page raises no RECEIVED or SENT for it: the run's own screen is its report. */
    sendAllOwns: function (hash) {
      var h = String(hash || '');
      if (!h) return false;
      var run = saRunning || saLoad();
      if (!run) return false;
      return (run.legs || []).some(function (l) {
        return [l.h, l.qid, l.land].some(function (x) { return !!x && (h === String(x) || h.indexOf(String(x)) >= 0); });
      });
    },
    sendAllForget: function () {
      if (saRunning) return false;
      var r = saLoad();
      if (r && r.state === 'running') return false;
      try { FoxyStore.removeItem(SA_KEY); } catch (e) { return false; }
      return true;
    },
    sendAllPaidBefore: function (addr) { return saPaidBefore(addr); },
    /* What MAKE ECASH or an Ecash ID "each as it is" costs in the mints' fees for spending the ticked piles' pieces, from
     * their keysets on file: { sat, usd, known } (known false where a mint's fee is not on file). No request. */
    sendAllKeepFee: function (picks) {
      var out = { sat: 0, usd: 0, known: true };
      (picks || []).forEach(function (p) {
        var u = unitOf(p.u || p.unit) || 'sat';
        var f = saPiecesFee(p.m || p.mint, u);
        if (!f.known) out.known = false;
        out[u === 'usd' ? 'usd' : 'sat'] += f.fee || 0;
      });
      return out;
    },
    // what a Lightning address or LNURL takes in one payment, in sats: { min, max } (0: none said)
    lnurlLimits: function (addr) { return saLnLimits(addr); },

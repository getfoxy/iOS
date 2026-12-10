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
    sendAllForget: function () {
      if (saRunning) return false;
      var r = saLoad();
      if (r && r.state === 'running') return false;
      try { FoxyStore.removeItem(SA_KEY); } catch (e) { return false; }
      return true;
    },
    sendAllPaidBefore: function (addr) { return saPaidBefore(addr); },
    // what a Lightning address or LNURL takes in one payment, in sats: { min, max } (0: none said)
    lnurlLimits: function (addr) { return saLnLimits(addr); },

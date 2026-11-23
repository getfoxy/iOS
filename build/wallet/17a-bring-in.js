    /* ---- bringing an old store in (09-bring-in.js) ---------------------- */

    /* Whether the file holds money another version of Foxy left in the old store, waiting to be brought in. Asks no
     * one. Always false with no native store (a browser). */
    bringInWaiting: function () {
      return !!bringRecord();
    },

    /* Brings it in: each mint asked which of its pieces are unspent, then all of it written in one batch
     * (`bringPlan`). Resolves { done: true, added: [{ mint, unit, amount }], spent, kept, tokens, invoices, oldInvoices } once
     * it is in (`tokens`, `invoices`, `oldInvoices`: the sent tokens, the invoices that can still be paid, and those whose
     * time ran out that may have been paid, that joined, for the words said once), or
     * { done: false, why } with nothing written: no route, a mint that did not answer, a piece still being spent, a
     * store that would not take the writes. Asked again at the next route and the next launch. */
    bringIn: function () {
      if (!bringRecord()) return Promise.resolve({ done: false, why: 'there is nothing to bring in' });
      if (storageNewer) return Promise.resolve({ done: false, why: 'a newer Foxy wrote this store' });
      /* A route is needed only for pieces to ask a mint about: rows with nothing to ask (carried notes, on-chain records)
       * are written with no route, and wait for none (red team 2026-11-22, STR-M2). */
      var states = {};
      var step = function (tries) {
        var rec = bringRecord();
        if (!rec) return { done: false, why: 'there is nothing to bring in' };
        var plan = bringPlan(rec, states);
        if (plan.wait) return { done: false, why: plan.wait };
        if (plan.ask) {
          if (!routeOpen()) return { done: false, why: 'no route to the mints' };
          // a piece first seen after the mints answered (the file changed meanwhile) is asked about too, a few times
          if (tries <= 0) return { done: false, why: 'the wallet kept changing while the mints were asked' };
          return bringAsk(plan.ask, states).then(function () { return step(tries - 1); });
        }
        bringWrite(plan.writes);
        console.log('[foxy] brought in what another version of Foxy left: ' + (plan.added || []).map(function (a) {
          return formatAmount(a.amount, a.unit) + ' at ' + hostOf(a.mint);
        }).join(', ') + (plan.spent ? '; ' + plan.spent + ' spent already, left out' : '')
          + (plan.kept ? '; ' + plan.kept + ' row(s) kept aside' : '')
          + (plan.tokens ? '; ' + plan.tokens + ' sent token(s) nobody had claimed' : '')
          + (plan.invoices ? '; ' + plan.invoices + ' invoice(s)' : '')
          + (plan.oldInvoices ? '; ' + plan.oldInvoices + ' invoice(s) whose time ran out' : ''));
        if (typeof FoxyWallet._onHistoryChanged === 'function') {
          try { FoxyWallet._onHistoryChanged(); } catch (x) {}
        }
        return { done: true, added: plan.added || [], spent: plan.spent || 0, kept: plan.kept || 0,
                 tokens: plan.tokens || 0, invoices: plan.invoices || 0, oldInvoices: plan.oldInvoices || 0 };
      };
      return Promise.resolve().then(function () { return step(3); }).then(null, function (e) {
        console.warn('[foxy] what another version of Foxy left could not be brought in yet:', FoxyWallet.reason(e));
        return { done: false, why: FoxyWallet.reason(e) };
      });
    },


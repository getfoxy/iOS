
    /* ---- the till: point of sale (08d-till.js) --------------------------
     *
     * For the screens. A keeper makes CASHIER CODEs (`tillPassMake`) and
     * listens for what cashiers send (`tillListen`, the phone calling
     * `_tillArrived`); a cashier joins by one (`tillJoin`), takes payments
     * locked to the keeper into an outbox that is sent at once
     * (`tillDeliver`), and leaves (`tillLeave`). */

    /* A cashier code's text, checked: { v, id, mint, mints, unit, lock, to,
     * exp }, or null (malformed, ended, or not a till address). `mints` are
     * the mints the till takes payments at, the default (`mint`) first; a code
     * from before names one, and reads as `[mint]`. Never throws.
     * `tillProblem` says why in a sentence, '' for a good one. */
    tillDecode: function (text) {
      try { var c = tillRead(text); return c.pass || null; } catch (e) { return null; }
    },
    tillProblem: function (text) {
      try { var c = tillRead(text); return c.pass ? '' : String(c.why || 'That is not a cashier code Foxy can read.'); }
      catch (e) { return 'That is not a cashier code Foxy can read.'; }
    },

    /* Keeper: the code for cashiers, at the connected mint, for 72 hours.
     * Resolves { text, id, exp, mints } (`exp` in unix seconds); `text` is
     * what the QR shows, `mints` the mints it takes payments at: the open
     * till's (`tillKeeperOpen`), the connected mint first, or that mint alone.
     * Each must honour a lock and issue the code's unit, or this refuses
     * naming the first that does not. Every call makes a new code, with its
     * own id, lock key and Nostr key, for one cashier; none is handed out a
     * second time. `opts.unit` ('sat' or
     * 'usd') picks a new one's unit; without it, dollars where this phone
     * holds dollars at a mint that issues them. A live code is never
     * dropped, nor one in the week after it ends: eight in use and forty kept at most.
     * `opts.fresh`: the list's ADD (a new code, as every call makes);
     * `opts.tips` its own answer to ACCEPT TIPS? (the open till's
     * otherwise), and `opts.label` a name for its row. Resolves also { tips,
     * label }, `tips` whether the code offers them. */
    tillPassMake: function (opts) { return tillPassMake(opts); },

    /* Keeper: the codes still live, newest last: { id, unit, mint, mints,
     * exp, made, text }. Codes long past the time anything sent by them could still be
     * read are dropped on the way, with their keys. */
    tillPasses: function () {
      var now = Date.now();
      return tillPrune().filter(function (r) { return Number(r.exp) * 1000 > now; })
        .sort(function (a, b) { return Number(a.made) - Number(b.made); })
        .map(function (r) {
          return { id: r.id, unit: r.unit, main: tillMainOf(r), mint: r.mint, mints: tillMintsOf(r), exp: r.exp, made: r.made, text: tillPassText(r),
                   label: String(r.label || ''), tips: tillTipsOn(r), ended: !!r.endedAt };
        });
    },

    /* Keeper: the phone listens on the codes, and what was kept for this mint
     * is taken. Resolves how many the phone opened (0 when none). Safe to
     * call as often as anything likes. `tillHush` closes them. */
    tillListen: function () { return tillListenNow(); },
    tillHush: function () {
      return bridgeAsk('tillInboxClose', {}, 5000).then(function () { return true; }, function () { return false; });
    },

    /* Keeper: one delivery from a cashier, called by the phone with the code's
     * id and the payment as sent (NUT-18's { id, mint, unit, proofs, memo }).
     * Resolves 'taken', 'kept' (for when this phone is online at that mint),
     * 'seen' or 'refused'; never rejects. */
    _tillArrived: function (id, body) { return tillArrived(id, body); },
    /* (tests: pieces put to this phone's pile as any filing puts them, `addProofs`, for a suite to hold the pile's write to its rule that
     * pieces locked to a sale key this cashier issued never go in, 08d-till.js `tillDivertLocked`; nothing on a page without the hooks) */
    _tillPileAdd: function (list, mint, unit) {
      if (!cdTests()) return null;
      addProofs(list, mint || mintUrl, null, unit || 'sat');
      return true;
    },

    /* Cashier: work the till by this code (the decoded pass, or its text).
     * Resolves { pass, since } once the keys of every mint the code takes are
     * on file and the phone is at the code's default mint; refuses, naming
     * the mint, where one of them cannot be asked. */
    tillJoin: function (pass) { return tillJoinNow(pass); },

    /* Keeper: the till opens at `mints` (one to eight), `def` the default
     * among them (the first where none is named; a mint alone is a one-mint
     * till). Every mint's keys are put on file, asked for once where they are
     * not (refused with no route); several must each honour a lock. The phone
     * visits the default for the till where it is not there already. Resolves
     * { mint, moved, mints, def }. `tillKeeperClose` ends it and comes home;
     * `tillKeeper` is the open till, { mints, def }, or null. */
    tillKeeperOpen: function (mints, def) { return tillKeeperOpen(mints, def); },
    tillKeeperClose: function () { return tillKeeperClose(); },
    tillKeeper: function () { return tillKeeperNow(); },

    /* The mint this phone belongs on now: an open till's (the keeper's default, or the mint a cashier works at), else the
     * mint it is saved on, else the one it is on. A flow that visited another mint comes back here (the page's
     * `homeAgain`), and money moved home lands here (`sweepQuote`). */
    homeMint: function () {
      var k = tillKeeperNow();
      if (k && k.def) return canonicalMint(k.def);
      var c = tillCashierNow();
      if (c && c.pass && c.pass.mint) return canonicalMint(String(c.pass.mint));
      return canonicalMint(String(load(K.mint, '') || mintUrl || ''));
    },

    /* Cashier: the till this phone works, { pass, since }, or null. Null once
     * the code has ended, which clears it and takes the phone home. */
    tillCashier: function () {
      var row = tillCashierNow();
      return row && row.pass ? { pass: row.pass, since: row.since } : null;
    },

    /* Cashier: leave the till, and go back to the mint this phone banks at.
     * What was taken and not yet sent still goes. Never rejects; a second
     * call shares the first, or once it is over does nothing and answers
     * the same shape, { left, mint, home }. */
    tillLeave: function () { return tillLeaveNow(); },

    /* Cashier: send every payment not yet sent to its keeper. Resolves how
     * many went. While any are left, tried again once a minute (a quarter
     * of an hour after thirty tries), and at once when the route comes back. */
    tillDeliver: function () { return tillDeliverAll(); },

    /* Cashier: what was taken for the keeper, newest last, without the
     * proofs: { n, passId, mint, unit, amount, hash, at, sentAt, tries,
     * stranded }. `stranded`: not sent within a week of its code ending,
     * so no longer sent; kept, proofs and all, locked to the keeper. */
    tillOutbox: function () {
      return tillOutboxRows().map(function (r) {
        return { n: r.n, passId: r.passId, mint: r.mint, unit: r.unit, amount: r.amount, hash: r.hash,
                 at: r.at, sentAt: r.sentAt || null, lastSentAt: r.lastSentAt || null,
                 confirmedAt: r.confirmedAt || null, tries: Number(r.tries) || 0,
                 resends: Number(r.resends) || 0, stranded: !!r.stranded };
      });
    },

    /* Cashier: sales taken in the current active session only (erased on exit or code end; [] when not in a till). */
    tillSession: function () {
      return tillCashierNow() ? tillSessionRows() : [];
    },

    /* Cashier: count of unconfirmed payments still kept in the outbox (no amounts or details). */
    tillPendingCount: function () {
      return tillOutboxRows().filter(function (r) { return !r.confirmedAt; }).length;
    },

    /* Cashier: a token scanned or pasted at the till, taken for the keeper:
     * locked to the keeper's key, signed by the mint, unspent, at one of the
     * code's mints in its unit. Resolves as `receiveToken` does, with `till: true`;
     * nothing goes into this phone's pile. */
    /* `o.short`: the cashier's answer, 'paid' or 'not', where the first scan answered { ask: true } (a payment more
     * than 2% under a sale asked with no route). */
    tillTakeToken: function (text, o) { return tillTake(text, o); },

    /* Whether the history row `hash` is the till's: { till, forKeeper }, or null where there is no such row. A cashier's
     * till raises PAID for the till's money alone (26m-till.js `tillHoldsPaid`, red team 2026-11-22, POS-C4). */
    tillRowOf: function (hash) {
      var h = String(hash || '');
      if (!h) return null;
      var e = (load(K.log, []) || []).filter(function (x) { return x && x.hash === h; })[0];
      // (`cid`: a payment to this phone's Ecash ID, which a keeper's till holds while a sale's QR is up, 26m-till.js `tillHoldsPaid`)
      if (e) return { till: !!e.till, forKeeper: !!e.forKeeper, cid: !!e.cid };
      if (tillSessionRows().some(function (x) { return x && x.hash === h; }) || tillOutboxRows().some(function (x) { return x && x.hash === h; })) {
        return { till: true, forKeeper: true, cid: false };
      }
      return null;
    },

    /* Whether a token is locked to a sale this phone issued as a cashier (`tillIssuedAny`): shown after the till was
     * left, it is taken for that till's keeper (`tillTakeToken`), not as this phone's own. */
    tillLateToken: function (text) {
      var tok = null;
      try { tok = FoxyWallet.tokenInfo(text); } catch (e) { tok = null; }
      var pr = tok && (tok.proofs || []).filter(function (p) { return !!lockedTo(p); })[0];
      return !!(pr && tillIssuedAny(String(lockedTo(pr)).toLowerCase()));
    },

    /* The key a sale is locked to: a code's key `lock` moved by the sale's nonce `n` (32 hex), { pub, t } in hex
     * (`tillSaleKey`, 08d-till.js). For the suites and for anything that checks a sale's key from outside. */
    _tillSaleKey: function (lock, n) { return tillSaleKey(lock, n); },

    // for the suites: a row put in the outbox as a payment would put it, and the wait between tries (ms)
    _tillOutboxAdd: function (o) { return tillOutboxAdd(o); },
    _tillRetryMs: 0,

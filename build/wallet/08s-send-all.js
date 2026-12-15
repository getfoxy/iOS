  /* ---- SEND ALL (Build 34, the keeper's design of 2026-12-09) -----------------------------------------------------------
   *
   * Empty the mints and currencies the person ticked, completely, to one place: a Lightning address or LNURL (an exchange's
   * too, split to its cap per payment), an exact-amount invoice, an Ecash ID, an on-chain address, or ecash tokens. Each
   * payment out is a "leg": one melt, one Ecash ID payment, one token, one move to another mint, one on-chain payout.
   *
   * The rules this part keeps (the reviewer attacks them):
   *   1. No leg is ever paid twice. Before a leg's money leaves, the run's record (`foxy.sendall`) says the leg is going and
   *      the journal says so too (`sall`, written at once). A leg found "going" after a kill is never sent again: it is
   *      marked `unknown` and the run stops there and says so (`saRecover`). Its pieces are already out of the pile (with
   *      the mint, or held as a melt is), so a later run cannot spend them again; if the payment did not go they come back
   *      by the ordinary sweeps, and only then can a new run send them.
   *   2. The total never passes what was ticked. Each pile has a ceiling, the free balance it had when the plan was made
   *      (`start`); every leg is sized to what is left of that ceiling, measured by the pile itself before and after each
   *      leg (`out`). Money that arrives during the run is not taken.
   *   3. Fees shown are the fees charged: each leg's result carries the fee the mint charged, and the run's totals are made
   *      from them, not from the plan's estimate.
   *   4. A run that stops part way says what went and what stayed: `left`, by pile, with the reason.
   *   5. No change is left stranded: a melt's fee change comes back into the pile, and the next round sends it on, until
   *      what is left is too small to send (said, with why).
   *
   * Legs go one after another: every leg is a visit to its mint and the wallet holds one mint at a time, and the proof lock
   * runs money calls one at a time anyway. Each leg is a normal send (the same calls a SEND makes), so none is slower than
   * a normal send.
   *
   * Every money call is made through `FoxyWallet` (connect, lookupLnurl, quoteFeeAt, pay, cashuIdPay, sendToken,
   * transferQuote, moveRun, onchainQuote, onchainNeed, onchainPay, lnurlLimits), so a suite can stand in for the mints. */

  var SA_KEY = 'foxy.sendall';
  /* SEND ALL's hold on the visit (`visitTake('sendall')`), for its whole run: no late claim, carry or card visit sets out
   * meanwhile, and its own money calls, named by the run (`sendAll`), do not wait for it (99-proof-lock-and-export.js). */
  var saHold = /** @type {any} */ (null);
  var SA_ROUNDS_MOST = 8;           // rounds at one pile beyond the splits an address's cap needs (fee change sent on)
  var SA_QUOTE_KEEP_MS = 4 * 60000; // a plan's quotes are used as they are for this long ("held a few minutes")

  function saKey(m, u) { return canonicalMint(String(m || '')) + '|' + (unitOf(u) || 'sat'); }
  function saNow() { return Date.now(); }

  /* What one pile can send: its pieces less any locked to a condition (they cannot be spent as they are). */
  function saFree(m, u) {
    var list = proofs(canonicalMint(String(m || '')), unitOf(u) || 'sat') || [];
    var locked = lockedProofs(list);
    return Math.max(0, sumProofs(list) - sumProofs(locked));
  }
  function saLocked(m, u) {
    return sumProofs(lockedProofs(proofs(canonicalMint(String(m || '')), unitOf(u) || 'sat') || []));
  }

  /* Sats per unit at a mint: 1 for sats; for dollars, from the mint's last quoted price, or the one given. */
  function saPerUnit(m, u, usdPerBtc) {
    if ((unitOf(u) || 'sat') === 'sat') return 1;
    var r = FoxyWallet.mintRate ? FoxyWallet.mintRate(m) : null;
    var px = Number((r && r.usdPerBtc) || usdPerBtc) || 0;
    return px > 0 ? 1e6 / px : 0;   // sats in one cent
  }

  /* Every pile on the phone, and the money near it that SEND ALL cannot include, with the reason. */
  function saSources() {
    var piles = [], out = [];
    var seen = {};
    (FoxyWallet.balances() || []).forEach(function (b) {
      var m = canonicalMint(b.mint), u = unitOf(b.unit) || 'sat';
      seen[saKey(m, u)] = true;
      var free = saFree(m, u), locked = saLocked(m, u);
      if (free > 0) piles.push({ m: m, u: u, amt: free });
      if (locked > 0) out.push({ m: m, u: u, amt: locked, why: 'locked' });
    });
    (FoxyWallet.mints() || []).forEach(function (raw) {
      var m = canonicalMint(String(raw || ''));
      ['sat', 'usd'].forEach(function (u) {
        var saSaid = function (fn, why) {
          var n = 0;
          try { n = Math.round(Number(fn(u, m)) || 0); } catch (e) { n = 0; }
          if (n > 0) out.push({ m: m, u: u, amt: n, why: why });
        };
        if (FoxyWallet.meltingIn) saSaid(FoxyWallet.meltingIn, 'sending');
        if (FoxyWallet.heldIn) saSaid(FoxyWallet.heldIn, 'held');
        if (FoxyWallet.keptIn) saSaid(FoxyWallet.keptIn, 'unclaimed');
        if (FoxyWallet.arrivingIn) saSaid(FoxyWallet.arrivingIn, 'arriving');
      });
    });
    return { piles: piles, out: out };
  }

  /* ---- the run's record ---- */
  function saLoad() {
    var r = load(SA_KEY, null);
    return (r && r.v === 1 && Array.isArray(r.legs)) ? r : null;
  }
  /* Written before a leg's money leaves: a refused write stops the leg (nothing has gone), as a must-write before a request does. */
  function saSave(run) { mustSave(SA_KEY, saStored(run), true); }
  function saSaveSoft(run) { save(SA_KEY, saStored(run)); }
  // the record as kept: no quote objects (big, and a seedless wallet's), no invoice of a claim; the run's own tokens are kept
  // on their history notes by `sendToken` (the record holds their hashes only)
  function saStored(run) {
    var c = Object.assign({}, run);
    c.legs = (run.legs || []).map(function (l) {
      var k = Object.assign({}, l);
      delete k.q; delete k.plan; delete k.oq;
      return k;
    });
    delete c.quotes;
    return c;
  }
  function saJournal(run, leg, st, extra) {
    try {
      var f = /** @type {any} */ (Object.assign({ sa: run.id, n: leg.n, op: leg.op, m: leg.m, amt: leg.amt || 0, st: st }, extra || {}));
      if (leg.u && leg.u !== 'sat') f.u = leg.u;
      if (leg.qid) f.q = leg.qid;
      journal('sall', f);
    } catch (e) {}
  }

  /* After a kill: a leg the record says was going is never sent again. It is marked `unknown` (what became of it is the
   * mint's to say: the ordinary sweeps settle it or bring its pieces back) and the run is stopped, said on its record. */
  function saRecover() {
    var run = saLoad();
    if (!run || run.state !== 'running') return run;
    var any = false;
    var got = {};
    run.legs.forEach(function (l) {
      if (l.st === 'going') { l.st = 'unknown'; any = true; saJournal(run, l, 'unknown'); }
      if (l.st === 'paid' && l.op !== 'move') {
        var u = (l.op === 'cid' || l.op === 'token') ? (l.u || 'sat') : 'sat';
        got[u] = (got[u] || 0) + (Number(l.get) || 0);
      }
    });
    if (Object.keys(got).length) run.got = got;
    run.state = 'stopped';
    run.stopped = any ? 'killed' : 'killed-between';
    run.ended = saNow();
    saSaveSoft(run);
    return run;
  }

  /* ---- the destination ---- */
  /* The address's limits, in sats: { min, max } (0 = none said). */
  function saLnLimits(addr) {
    var a = String(addr || '').trim().replace(/^lightning:/i, '');
    var well;
    var mm = /^([a-z0-9._%+-]+)@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(a);
    if (mm) well = 'https://' + mm[2] + '/.well-known/lnurlp/' + mm[1];
    else if (/^lnurl1/i.test(a)) { try { well = FoxyWallet.decodeLnurl(a); } catch (e) { return Promise.reject(e); } }
    else if (/^https:\/\//i.test(a)) well = a;
    else return Promise.reject(new Error('That is not a lightning address or LNURL.'));
    return bankGet(well).then(function (meta) {
      if (!meta || meta.tag !== 'payRequest' || !meta.callback) throw new Error('That address is not set up to receive payments.');
      return { min: Number(meta.minSendable) > 0 ? Math.ceil(Number(meta.minSendable) / 1000) : 1,
               max: Number(meta.maxSendable) > 0 ? Math.floor(Number(meta.maxSendable) / 1000) : 0 };
    });
  }

  /* A first guess at what a pile can send by Lightning, in sats: its value less 1% (at least 2 sats) for the route's
   * reserve and the mint's fee. The quote then says how far off it is, and the guess is cut by that. */
  /* With `m`, the mint that pays (an invoice's ASK FOR EXACTLY): less its fee for spending the pile there and for the pieces
   * the melt is cut into (`meltNeed`'s, priced from its keysets on file, `saFeeWallet`), so the figure offered is one that mint
   * can pay (outside audit #2, review R2: 1,013 was offered from one 1,024-sat piece at 1,000 ppk, and refused). */
  function saLnGuess(allowed, spc, m) {
    var sats = Math.floor(allowed * spc);
    var guess = sats - Math.max(2, Math.ceil(sats / 100));
    var fw = m ? saFeeWallet(m, 'sat') : null;
    if (fw && guess > 0) {
      var bits = String(guess.toString(2)).split('1').length - 1;
      guess -= swapFeeFor(fw, proofs(canonicalMint(m), 'sat')) + feeForInputs(fw, bits + 4);
    }
    return guess;
  }

  /* One Lightning leg from a pile to an address: the largest amount (to the address's cap) whose cost fits in `allowed`
   * (the pile's unit). Resolves a leg, or { left: why }. */
  function saLnLeg(dest, m, u, allowed, ctx) {
    var spc = saPerUnit(m, u, ctx.usdPerBtc);
    if (!(spc > 0)) return Promise.resolve({ left: 'no-price' });
    var lim = ctx.limits || { min: 1, max: 0 };
    var cap = Number(dest.cap) > 0 ? Number(dest.cap) : 0;
    var most = lim.max > 0 ? (cap > 0 ? Math.min(lim.max, cap) : lim.max) : cap;
    var A = saLnGuess(allowed, spc);
    if (most > 0 && A > most) A = most;
    var pass = 0;
    var saTryLn = function () {
      if (!(A >= Math.max(1, lim.min))) return Promise.resolve({ left: A > 0 ? 'below-min' : 'fees' });
      pass += 1;
      return FoxyWallet.lookupLnurl(dest.to, A, '').then(function (found) {
        return FoxyWallet.quoteFeeAt(m, found.pr, u).then(function (q) {
          if (q.need <= allowed && q.ok !== false) {
            return { op: 'ln', m: m, u: u, get: A, amt: q.need, fee: q.need - (u === 'sat' ? A : q.amount),
                     pay: q.amount, pr: found.pr, q: q, found: found, at: saNow() };
          }
          if (pass >= 5) return { left: 'fees' };
          var short = Math.max(1, q.need - allowed);
          A -= Math.ceil(short * spc) + 1;
          return saTryLn();
        });
      });
    };
    return saTryLn();
  }

  /* An Ecash ID or a token from a pile: the largest amount the pile makes, at the connected mint (a visit there first). The
   * fee is the mint's fee for the pieces; at a mint that charges none the pile ends at exactly zero. */
  function saEcashAmount(u, allowed, locked) {
    var A = allowed;
    for (var i = 0; i < 6 && A > 0; i++) {
      var s = FoxyWallet.sendShortfall(A, { unit: u, locked: !!locked });
      if (!s) return 0;
      if (!s.short && s.need <= allowed) return A;
      A -= Math.max(1, s.need - allowed);
    }
    return 0;
  }

  /* The largest move from a pile to mint `to`, as a plan of `transferQuote`. Resolves the plan or { left: why }. */
  function saMoveLeg(m, u, to, allowed, ctx) {
    var spc = saPerUnit(m, u, ctx.usdPerBtc);
    if (!(spc > 0)) return Promise.resolve({ left: 'no-price' });
    var A = saLnGuess(allowed, spc);
    var pass = 0;
    var saAsk = function () {
      if (!(A > 0)) return Promise.resolve({ left: 'fees' });
      pass += 1;
      return FoxyWallet.transferQuote(m, A, Object.assign({ to: to }, u !== 'sat' ? { unit: u } : {})).then(function (plan) {
        var gross = Number(plan.gross) || 0;
        if (gross > allowed) {
          if (pass >= 5) return { left: 'fees' };
          A -= Math.ceil((gross - allowed) * spc) + 1;
          return saAsk();
        }
        return { op: 'move', m: m, u: u, to: to, get: Number(plan.net) || A, amt: gross, fee: Math.max(0, gross - (u === 'sat' ? (Number(plan.net) || A) : (Number(plan.amountUnit) || 0))),
                 plan: plan, at: saNow() };
      }, function (e) {
        if (pass >= 5) throw e;
        var fits = Number(e && e.foxyFits) || 0;
        if (u === 'sat' && fits > 0 && fits < A) { A = fits; return saAsk(); }
        var need = Number(e && e.foxyNeed) || 0, have = Number(e && e.foxyHave) || 0;
        if (need > 0 && need > have) { A -= Math.ceil((need - Math.min(have, allowed)) * spc) + 1; return saAsk(); }
        throw e;
      });
    };
    return saAsk();
  }

  /* ---- the plan ---- */
  /* dest: { kind: 'ln', to, cap?, ex? } | { kind: 'invoice', to } | { kind: 'cid', to, gather? } | { kind: 'token', gather? }
   *       | { kind: 'onchain', to }
   * picks: [{ m, u }] the piles ticked. Resolves the plan the confirmation shows: { id, dest, piles: [{ m, u, start }], legs
   * (the first round: what is quoted now), target (a gathering's mint), left: [{ m, u, amt, why }], sum: { <unit>: { out, fee } },
   * get: { <unit>: n } (what arrives), refuse (a reason nothing can go), at }. */
  function saPlan(dest, picks, opts) {
    var o = opts || {};
    var d = Object.assign({}, dest || {});
    var ctx = /** @type {any} */ ({ usdPerBtc: Number(o.usdPerBtc) || 0, limits: null });
    var piles = [], left = [];
    var seen = {};
    (picks || []).forEach(function (p) {
      var m = canonicalMint(String(p.m || p.mint || '')), u = unitOf(p.u || p.unit) || 'sat';
      var k = saKey(m, u);
      if (!m || seen[k]) return;
      seen[k] = true;
      var start = saFree(m, u);
      if (start > 0) piles.push({ m: m, u: u, start: start });
      var locked = saLocked(m, u);
      if (locked > 0) left.push({ m: m, u: u, amt: locked, why: 'locked' });
    });
    var plan = /** @type {any} */ ({ v: 1, id: 'sa-' + saNow().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36), dest: d, piles: piles,
                 legs: [], left: left, at: saNow(), usdPerBtc: ctx.usdPerBtc });
    if (!piles.length) { plan.refuse = 'nothing'; return Promise.resolve(saSum(plan)); }
    try { assertRoute(); } catch (e) { return Promise.reject(e); }

    var saEach = function (fn) {
      var i = 0;
      var saNextOne = function () {
        if (i >= piles.length) return Promise.resolve();
        var p = piles[i++];
        return Promise.resolve(fn(p)).then(saNextOne);
      };
      return saNextOne();
    };
    var leftOf = function (p, why, amt) { left.push({ m: p.m, u: p.u, amt: amt === undefined ? p.start : amt, why: why }); };

    if (d.kind === 'ln') {
      return FoxyWallet.lnurlLimits(d.to).then(function (lim) {
        ctx.limits = lim;
        plan.limits = lim;
        return saEach(function (p) {
          return saLnLeg(d, p.m, p.u, p.start, ctx).then(function (leg) {
            if (leg.left) { leftOf(p, leg.left); return; }
            plan.legs.push(leg);
            /* When the address caps each payment (`lim.max`), the run loops (`lnPile`) until the whole pile is sent.
             * Estimate the remaining capped legs here so the confirmation shows the full amount that will go. */
            if (lim && lim.max > 0 && leg.amt > 0 && leg.amt < p.start) {
              var rem = p.start - leg.amt;
              var perAmt = leg.amt;
              var perFee = leg.fee || 0;
              var perGet = leg.get || 0;
              var ratio = perAmt > 0 ? (perGet / perAmt) : 0;
              var feeRatio = perAmt > 0 ? (perFee / perAmt) : 0;
              var guard = 0;
              while (rem > 0 && guard < 100) {
                guard += 1;
                var take = Math.min(rem, perAmt);
                var estGet = take === perAmt ? perGet : Math.floor(take * ratio);
                var estFee = take === perAmt ? perFee : Math.ceil(take * feeRatio);
                if (estGet < (lim.min || 1)) break;
                plan.legs.push({ op: 'ln', m: p.m, u: p.u, get: estGet, amt: take, fee: estFee, est: true, at: saNow() });
                rem -= take;
              }
            }
          }, function (e) { leftOf(p, 'mint', p.start); p.err = reasonOf(e); });
        });
      }).then(function () { return saSum(plan); });
    }
    if ((d.kind === 'cid' || d.kind === 'token') && !d.gather) {
      piles.forEach(function (p) {
        if (d.kind === 'cid' && !tillMintLocks(p.m)) { leftOf(p, 'no-locks'); return; }
        // the mint's fee for spending the pile's pieces, where its keysets say one (never "no fees" at a mint that charges)
        var f = saPiecesFee(p.m, p.u);
        plan.legs.push({ op: d.kind, m: p.m, u: p.u, get: Math.max(0, p.start - (f.fee || 0)), amt: p.start, fee: f.fee || 0, est: !f.known, at: saNow() });
      });
      plan.left = left;
      return Promise.resolve(saSum(plan));
    }
    // on chain to an address that names an amount (BIP21): SEND ALL sends everything, so it is refused, said
    if (d.kind === 'onchain' && /[?&]amount=/i.test(String(d.to || ''))) { plan.refuse = 'onchain-amount'; return Promise.resolve(saSum(plan)); }
    // a gathering: everything moves to one mint (in sats), then one payment from there. On chain, only a mint that says it sends
    // on chain (its /v1/info, asked of each ticked mint) can be where it gathers.
    var sends = {};
    var asked = d.kind !== 'onchain' ? Promise.resolve() : Promise.all(piles.filter(function (p) { return p.u === 'sat'; }).map(function (p) {
      return Promise.resolve(FoxyWallet._onchainLimitsAt(p.m)).then(function (l) { if (l && l.send) sends[p.m] = l.send; }, function () {});
    }));
    var landing = 0, target = '';
    return asked.then(function () {
      target = saTarget(d, piles, o, sends);
      if (!target) { plan.refuse = d.kind === 'onchain' ? 'no-onchain-mint' : 'no-target'; return null; }
      plan.target = target;
      return saGather();
    }).then(function () { return saSum(plan); });
    /* An invoice smaller than everything that the gathering's own mint can pay alone: nothing moves (a move costs fees, and
     * the rest stays anyway). Decided after the whole gathering is worked out, never before it (review M3). */
    function payAlone() {
      if (d.kind !== 'invoice') return false;
      var asked = Number(FoxyWallet.amountOf(d.to)) || 0;
      var tp = piles.filter(function (p) { return p.m === target && p.u === 'sat'; })[0];
      return asked > 0 && !!tp && saLnGuess(tp.start, 1, target) >= asked;
    }
    function saGather() { return saEach(function (p) {
      if (p.m === target && p.u === 'sat') { landing += p.start; return null; }
      // dollars at the gathering's own mint cannot be moved to it (a move is between two mints): said, with that reason
      if (p.m === target) { leftOf(p, 'usd-here'); return null; }
      return saMoveLeg(p.m, p.u, target, p.start, ctx).then(function (leg) {
        if (leg.left) leftOf(p, leg.left); else { plan.legs.push(leg); landing += leg.get; }
      }, function (e) { leftOf(p, 'mint'); p.err = reasonOf(e); });
    }).then(function () {
      plan.landing = landing;
      var fin = { op: d.kind === 'onchain' ? 'onchain' : d.kind === 'invoice' ? 'invoice' : d.kind, m: target, u: 'sat', get: landing,
                  amt: landing, fee: 0, est: true, last: true };
      if (d.kind === 'invoice') {
        var asked = Number(FoxyWallet.amountOf(d.to)) || 0;
        fin.get = asked;
        plan.asked = asked;
        /* What the whole gathering can pay at most, less a route reserve guess: the figure the person may ask for (ASK FOR
         * EXACTLY). Always from everything ticked, whatever invoice was pasted first (review M3). */
        plan.askMost = Math.max(0, saLnGuess(landing, 1, target));
        if (!(asked > 0)) plan.refuse = 'no-amount';
        else if (asked > plan.askMost) plan.refuse = 'too-big';
        else if (asked < plan.askMost && payAlone()) {
          // smaller than everything, and the gathering's mint pays it alone: nothing moves, the rest stays, said
          plan.noMoves = true;
          plan.legs.filter(function (l) { return l.op === 'move'; }).forEach(function (l) {
            var p = piles.filter(function (x) { return x.m === l.m && x.u === l.u; })[0];
            if (p) leftOf(p, 'invoice-smaller');
          });
          plan.legs = plan.legs.filter(function (l) { return l.op !== 'move'; });
          var own = piles.filter(function (p) { return p.m === target && p.u === 'sat'; })[0];
          fin.amt = own ? own.start : 0;
        }
      }
      if (d.kind === 'onchain') {
        var send = sends[target] || null;
        plan.onchainMin = send && Number(send.min) > 0 ? Number(send.min) : 0;
        if (plan.onchainMin && landing < plan.onchainMin) {
          plan.refuse = 'below-onchain-min';
          // nothing goes: each balance is listed as not included, with why (the keeper, 10 Dec)
          piles.forEach(function (p) { if (!left.some(function (l) { return l.m === p.m && l.u === p.u; })) leftOf(p, 'below-onchain-min'); });
          plan.legs = plan.legs.filter(function (l) { return l.op !== 'move'; });
        }
        plan.paidBefore = saPaidBefore(d.to);
      }
      plan.legs.push(fin);
      return null;
    }); }
  }

  function reasonOf(e) { try { return String(FoxyWallet.reason(e) || ''); } catch (x) { return String((e && e.message) || e || ''); } }

  /* Where a gathering lands: for on chain, the on-chain mint holding the most sats among those ticked; otherwise the mint
   * holding the most sats (so the least has to move). `opts.target` names one. */
  function saTarget(d, piles, o, sends) {
    if (o && o.target) return canonicalMint(String(o.target));
    var cands = piles.filter(function (p) { return p.u === 'sat'; });
    if (d.kind === 'onchain') cands = cands.filter(function (p) { return !!(sends && sends[p.m]); });
    if (!cands.length) {
      if (d.kind === 'onchain') return '';
      cands = piles.filter(function (p) { return p.u === 'sat'; });
      if (!cands.length) cands = piles.slice();
    }
    cands.sort(function (a, b) { return (b.start || 0) - (a.start || 0); });
    return cands.length ? cands[0].m : '';
  }

  /* Whether this phone has paid this on-chain address before: its history notes, confirmed payouts included, by the full
   * address (`address`: `onchainPay` keeps `to` short, "bc1qar0srr…wf5mdq", review M4), and the payouts still going. */
  function saAddrOf(x) { return String(x || '').trim().replace(/^bitcoin:/i, '').split('?')[0].toLowerCase(); }
  function saPaidBefore(addr) {
    var a = saAddrOf(addr);
    if (!a) return false;
    var notes = load('foxy.txmeta', {}) || {};
    var hit = false;
    Object.keys(notes).forEach(function (h) {
      var n = notes[h] || {};
      if (saAddrOf(n.address) === a || saAddrOf(n.to) === a) hit = true;
    });
    var out = load(K.onchainOut, null);
    (Array.isArray(out) ? out : out ? Object.keys(out).map(function (k) { return out[k]; }) : []).forEach(function (r) {
      if (r && (saAddrOf(r.address) === a || saAddrOf(r.to) === a)) hit = true;
    });
    return hit;
  }

  /* The fee a mint charges for spending a whole pile's pieces (NUT-02), from its keysets on file: { fee, known }. Unknown
   * (nothing on file) is 0 and not known: the confirmation then marks its fees as estimated. */
  /* Each piece is charged by its own keyset's `input_fee_ppk` (NUT-02: the sum over the pieces, rounded up), never the
   * largest fee of any keyset the mint has: an old keyset with a fee made a mint that charges nothing show a fee on the
   * confirmation (the keeper's test, 2026-12-11). A piece whose keyset is not on file is charged the largest. */
  function saPiecesFee(m, u) {
    var ppk = null;
    try { ppk = FoxyWallet.pieceFeePpkAt(m, u); } catch (e) { ppk = null; }
    if (ppk === null || ppk === undefined) return { fee: 0, known: false };
    var c = canonicalMint(String(m || ''));
    var list = proofs(c, unitOf(u) || 'sat') || [];
    var lockedIds = {};
    lockedProofs(list).forEach(function (p) { lockedIds[p.secret] = true; });
    var byId = {};
    try {
      var got = mintCacheFor(c);
      ((got && got.keys && got.keys.keysets) || []).forEach(function (k) {
        var f = k && (k.input_fee_ppk === undefined || k.input_fee_ppk === null) ? 0 : parseInt(String(k && k.input_fee_ppk), 10);
        if (k && k.id) byId[k.id] = isFinite(f) ? f : Number(ppk) || 0;
      });
    } catch (e2) { byId = {}; }
    var sum = 0;
    list.forEach(function (p) {
      if (lockedIds[p.secret]) return;
      sum += Object.prototype.hasOwnProperty.call(byId, p.id) ? byId[p.id] : (Number(ppk) || 0);
    });
    return { fee: Math.ceil(sum / 1000), known: true };
  }

  /* A stand-in wallet that prices pieces at mint `m` from its keysets on file, for `meltNeed` with the phone elsewhere:
   * `getFeesForProofs` only (NUT-02: each piece its keyset's `input_fee_ppk`, summed, rounded up; a keyset not on file
   * charged the largest). No request. And `getFeesForKeyset`, the largest fee, for the pieces the melt is cut into
   * (`meltNeed`'s fee on them, which a stand-in with only the first left out: outside audit #2 NEW-H6). With no keysets of
   * that unit on file it is null, and the mint itself is asked (`quoteFeeAt`): nothing known is never no fee. */
  function saFeeWallet(m, u) {
    var c = canonicalMint(String(m || ''));
    var unit = unitOf(u) || 'sat';
    var top = 0, byId = {}, known = 0;
    try {
      var got = mintCacheFor(c);
      ((got && got.keys && got.keys.keysets) || []).forEach(function (k) {
        if (!k || String(k.unit || 'sat').toLowerCase() !== unit) return;
        var f = k.input_fee_ppk === undefined || k.input_fee_ppk === null ? 0 : parseInt(String(k.input_fee_ppk), 10);
        if (!isFinite(f)) f = 0;
        if (k.id) byId[k.id] = f;
        if (f > top) top = f;
        known += 1;
      });
    } catch (e) { byId = {}; known = 0; }
    if (!known) return null;
    return {
      getFeesForProofs: function (list) {
        var sum = 0;
        (list || []).forEach(function (p) { sum += Object.prototype.hasOwnProperty.call(byId, p && p.id) ? byId[p.id] : top; });
        return Math.ceil(sum / 1000);
      },
      getFeesForKeyset: function (count) { return Math.ceil((Math.max(0, Number(count) || 0) * top) / 1000); },
    };
  }

  /* The plan's sums, by unit: what leaves the piles (`out`), the fees in that (`fee`), and what arrives (`get`, sats for a
   * Lightning or on-chain payment, the unit for ecash). */
  function saSum(plan) {
    var sum = {}, get = {};
    plan.legs.forEach(function (l) {
      if (l.op === 'move') return;   // a gathering's moves are counted by its last leg
      var s = sum[l.u] = sum[l.u] || { out: 0, fee: 0 };
      s.out += l.amt; s.fee += l.fee;
    });
    plan.legs.forEach(function (l) {
      if (l.op !== 'move') return;
      var s = sum[l.u] = sum[l.u] || { out: 0, fee: 0 };
      s.out += l.amt; s.fee += l.fee;
      // the sats it lands are counted again in the last leg's `amt`: out of the sat sum
      if (sum.sat) sum.sat.out = Math.max(0, sum.sat.out - l.get);
    });
    plan.legs.forEach(function (l) {
      if (l.op === 'move') return;
      var gu = (l.op === 'cid' || l.op === 'token') ? l.u : 'sat';
      get[gu] = (get[gu] || 0) + (l.get || 0);
    });
    plan.sum = sum;
    plan.get = get;
    return plan;
  }

  /* ---- the run ---- */
  var saRunning = /** @type {any} */ (null);

  function saVisit(m) {
    if (canonicalMint(String(mintUrl || '')) === canonicalMint(m)) return Promise.resolve();
    return FoxyWallet.connect(m, null, null, { remember: false, sessionInfo: true });
  }

  /* Runs a plan to the end. onStage(what, detail) for the screen: 'leg' { n, of, leg }, 'done' { run }. Resolves the run as
   * kept: { id, state ('done'|'stopped'), legs: [{ n, op, m, u, amt, get, fee, st ('paid'|'failed'|'pending'|'unknown'),
   * err }], left, sent: { <unit>: n }, fees: { <unit>: n }, got: { <unit>: n }, tokens: [hash] }. */
  function saRun(plan, onStage) {
    if (saRunning) return Promise.reject(new Error('SEND ALL is already running.'));
    var saStage = typeof onStage === 'function' ? onStage : function () {};
    var prior = saLoad();
    if (prior && prior.state === 'running') saRecover();
    if (!plan || plan.refuse || !Array.isArray(plan.legs)) return Promise.reject(new Error('There is nothing to send.'));
    /* A trip home still owed (`homeOwed`, an earlier run's that did not come off): refused before anything is held, with
     * the reason. It sat on SENDING with switching and DELETE ALL DATA refused until that mint answered (outside audit #2
     * NEW-H6). */
    if (homeOwed && canonicalMint(String(mintUrl || '')) !== homeOwed.home) return Promise.reject(homeOwedRefusal());
    var d = plan.dest;
    var run = /** @type {any} */ ({ v: 1, id: plan.id, dest: { kind: d.kind, to: d.kind === 'token' ? '' : String(d.to || ''), ex: d.ex || '', gather: !!d.gather },
      state: 'running', began: saNow(), piles: plan.piles.map(function (p) { return { m: p.m, u: p.u, start: p.start, out: 0 }; }),
      target: plan.target || '', legs: [], left: (plan.left || []).filter(function (l) { return l.why === 'locked'; }), tokens: [] });
    var pileOf = function (m, u) { return run.piles.filter(function (p) { return p.m === m && p.u === u; })[0] || null; };
    var allowedAt = function (p) { return Math.max(0, Math.min(saFree(p.m, p.u), p.start - p.out)); };
    var ctx = /** @type {any} */ ({ usdPerBtc: plan.usdPerBtc, limits: plan.limits || null });
    var quoted = {};
    (plan.legs || []).forEach(function (l) { if (l.op !== 'move' && !l.last && !l.est) quoted[saKey(l.m, l.u)] = l; else if (l.op === 'move') quoted['mv|' + saKey(l.m, l.u)] = l; });
    try { saSave(run); } catch (e) { return Promise.reject(e); }
    journal('sall', { sa: run.id, n: 0, op: 'begin', st: 'begin', dk: d.kind, np: run.piles.length });
    saRunning = run;
    // each money call: from the leg's mint or not at all, and not held up by this run's own visit (99-proof-lock-and-export.js)
    var at = function (m) { return { atMint: canonicalMint(String(m || '')), sendAll: run.id }; };
    var hold = /** @type {any} */ (null);

    /* One leg: written going, then sent, then written with how it ended. */
    var legGo = function (leg, send) {
      var p = pileOf(leg.m, leg.u);
      leg.n = run.legs.length + 1;
      leg.st = 'going';
      leg.t = saNow();
      var stored = { n: leg.n, op: leg.op, m: leg.m, u: leg.u, amt: leg.amt, get: leg.get, fee: leg.fee, st: 'going', t: leg.t };
      if (leg.to) stored.to = leg.to;
      if (leg.q && leg.q.quote && leg.q.quote.quote && leg.q.quote.quote.quote) stored.qid = leg.q.quote.quote.quote;
      /* A move's own two quotes, written before it goes: the melt here (its SENT row) and the invoice at the far mint (its
       * landing row). The page says neither as a payment of its own (`sendAllOwns`): SEND ALL's screen is the one report. */
      if (leg.op === 'move' && leg.plan) {
        if (leg.plan.meltQuote && leg.plan.meltQuote.quote) stored.qid = String(leg.plan.meltQuote.quote);
        if (leg.plan.mintQuote && leg.plan.mintQuote.quote) stored.land = String(leg.plan.mintQuote.quote);
      }
      run.legs.push(stored);
      try { saSave(run); } catch (e) { run.legs.pop(); throw e; }
      saJournal(run, stored, 'go');
      saStage('leg', { n: stored.n, leg: stored });
      var before = p ? saFree(p.m, p.u) : 0;
      var saSettle = function (st, r, err) {
        var after = p ? saFree(p.m, p.u) : 0;
        /* What the leg cost the pile: measured, unless money arrived meanwhile and hid part of it; then what the mint said it
         * took, or (said nothing, or still with the mint) the most the leg could take. Counted against the pile's ceiling. */
        var took = Math.max(0, before - after);
        var saSaid = saCostSaid(leg, r);
        if (st === 'pending' || st === 'failed' && !(err && err.unsent)) saSaid = Math.max(saSaid, leg.amt || 0);
        if (saSaid > took) took = saSaid;
        if (st === 'failed' && err && err.unsent) took = Math.max(0, before - after);
        /* A move that went is counted by its own melt (what left the pile less that melt's change), never by the pile before
         * and after: money arriving there meanwhile hid part of the cost, and the next round then carried it too (review M1).
         * A melt that says nothing is counted at the most the plan let it take. */
        if (leg.op === 'move' && st === 'paid') took = saSaid > 0 ? saSaid : (leg.amt || 0);
        if (p) p.out += took;
        stored.st = st;
        stored.took = took;
        if (r) {
          if (r.hash) stored.h = r.hash;
          // an on-chain payout's history row is 'onchain-' and its quote (16a-onchain.js), the run's own (`sendAllOwns`)
          if (leg.op === 'onchain' && r.quote && !r.hash) stored.h = 'onchain-' + r.quote;
          // a move's melt, where `moveRun` asked a new quote of its own: its row is the run's too (review L2)
          if (leg.op === 'move' && r.meltQuote && r.meltQuote !== stored.qid) stored.qid2 = String(r.meltQuote);
          if (leg.op === 'move' && r.sats !== undefined) stored.get = Math.round(satsOf(r.sats) || 0);
          if (leg.op === 'token' && r.hash) run.tokens.push(r.hash);
          if (leg.op === 'cid') {
            stored.get = Math.round(satsOf(leg.get) || 0);
            if (r.sent === false) stored.cidUnsent = true;
          }
          if (leg.op === 'token') stored.get = Math.round(satsOf(leg.u === 'sat' ? r.sats : (r.amount !== undefined ? r.amount : leg.get)) || 0);
          /* The fee charged: what left the pile (measured, change already back) less what it bought, in the pile's unit. A
           * Lightning payment in dollars bought the invoice's amount in cents; anything else what arrived. On chain, the
           * change of a payout comes back when it confirms, and its history row then says the fee as charged. */
          var bought = (leg.u !== 'sat' && (leg.op === 'ln' || leg.op === 'invoice' || leg.op === 'move'))
            ? Math.round(satsOf(r.amount !== undefined && leg.op !== 'move' ? r.amount : (leg.pay || leg.amt - leg.fee)) || 0)
            : stored.get;
          if (st === 'paid') stored.fee = Math.max(0, took - bought);
        }
        if (err) { stored.err = reasonOf(err).slice(0, 200); if (err.unsent) stored.unsent = true; if (err.elsewhere) stored.elsewhere = true; if (err.short) stored.short = true; }
        saSaveSoft(run);
        saJournal(run, stored, st, { fee: stored.fee || 0, took: took });
        return stored;
      };
      return saVisit(leg.m).then(send).then(function (r) {
        return saSettle(r && r.pending ? 'pending' : 'paid', r, null);
      }, function (e) {
        /* Nothing left the phone, or the mint said no for good: the leg failed and its pieces are back. Anything else may
         * still be paid by the mint: pending, never sent again, and that pile stops here (the others go on). */
        var st = (e && (e.unsent || e.definite) && !e.pending && !e.movePaid) ? 'failed' : 'pending';
        if (!run.firstErr) run.firstErr = reasonOf(e);
        return saSettle(st, null, e);
      });
    };

    // what stays at a pile, said once (its latest reason); locked pieces are said apart, from the plan
    var leftAdd = function (m, u, why) {
      var p = pileOf(m, u);
      var amt = p ? allowedAt(p) : 0;
      run.left = run.left.filter(function (l) { return l.why === 'locked' || l.m !== m || l.u !== u; });
      if (amt > 0) run.left.push({ m: m, u: u, amt: amt, why: why });
    };

    /* Lightning to an address: each pile, round after round, until what is left cannot be sent. */
    var lnPile = function (p) {
      var saRounds = 0;
      var lim = ctx.limits || { max: 0 };
      var most = SA_ROUNDS_MOST + (lim.max > 0 ? Math.ceil(p.start * saPerUnit(p.m, p.u, ctx.usdPerBtc) / lim.max) : 0);
      var saRound = function () {
        var allowed = allowedAt(p);
        if (!(allowed > 0)) return Promise.resolve();
        if (saRounds >= most) { leftAdd(p.m, p.u, 'fees'); return Promise.resolve(); }
        saRounds += 1;
        var saKept = quoted[saKey(p.m, p.u)];
        delete quoted[saKey(p.m, p.u)];
        var saFresh = saKept && saNow() - saKept.at < SA_QUOTE_KEEP_MS && saKept.amt <= allowed ? Promise.resolve(saKept) : saLnLeg(d, p.m, p.u, allowed, ctx);
        return saFresh.then(function (leg) {
          if (leg.left) { leftAdd(p.m, p.u, leg.left); return null; }
          return legGo(leg, function () {
            /* `most`: never more than is left of what was ticked here, so money that arrived after the plan is not spent as
             * the fee (outside audit #2 NEW-H6); over it, refused before anything moves. */
            return FoxyWallet.pay(leg.pr, function () {}, Object.assign({ quote: leg.q.quote, unit: leg.u, payee: String(d.to || '').toLowerCase(), confirmed: true, most: allowed }, at(leg.m)));
          }).then(function (s) { if (s.st === 'paid') return saRound(); leftAdd(p.m, p.u, s.elsewhere ? 'elsewhere' : s.short ? 'fees' : s.st === 'failed' ? 'mint' : 'waiting'); return null; });
        }, function (e) {
          leftAdd(p.m, p.u, 'mint');
          if (!run.firstErr) run.firstErr = reasonOf(e);
          return null;
        });
      };
      return saRound();
    };

    /* An Ecash ID or a token: one leg a pile, at its mint. */
    var ecashPile = function (p, op, to) {
      var allowed = allowedAt(p);
      if (!(allowed > 0)) return Promise.resolve();
      if (op === 'cid' && !tillMintLocks(p.m)) { leftAdd(p.m, p.u, 'no-locks'); return Promise.resolve(); }
      return saVisit(p.m).then(function () {
        var A = saEcashAmount(p.u, allowedAt(p), op === 'cid');
        if (!(A > 0)) { leftAdd(p.m, p.u, 'fees'); return null; }
        var leg = { op: op, m: p.m, u: p.u, amt: A, get: A, fee: 0, to: op === 'cid' ? to : '' };
        return legGo(leg, function () {
          return op === 'cid' ? FoxyWallet.cashuIdPay(to, A, Object.assign({ unit: p.u }, at(p.m)))
            : FoxyWallet.sendToken(A, Object.assign(p.u === 'sat' ? {} : { unit: p.u }, at(p.m)));
        }).then(function (s) {
          if (s.st !== 'paid') { leftAdd(p.m, p.u, s.elsewhere ? 'elsewhere' : s.st === 'failed' ? 'mint' : 'waiting'); return null; }
          // a token SEND ALL made: its note says so, for the warning before DELETE ALL DATA while it may be unclaimed
          if (op === 'token' && s.h) { try { FoxyWallet.tag(s.h, { sendAll: run.id }); } catch (eT) {} }
          // what the pieces' fee left behind, if anything: said
          var rest = allowedAt(p);
          if (rest > 0) leftAdd(p.m, p.u, 'fees');
          return null;
        });
      }, function (e) { leftAdd(p.m, p.u, 'mint'); if (!run.firstErr) run.firstErr = reasonOf(e); return null; });
    };

    /* A move to the gathering's mint. */
    /* What a move leaves behind (the fee reserve's change, a margin) is moved again, up to three rounds, until too little is left
     * to move: then it is said, with why. */
    var movePile = function (p, saRound) {
      var to = run.target;
      var n = saRound || 1;
      var allowed = allowedAt(p);
      if (!(allowed > 0)) return Promise.resolve();
      var saKept = n === 1 ? quoted['mv|' + saKey(p.m, p.u)] : null;
      var saFresh = saKept && saNow() - saKept.at < 50000 && saKept.amt <= allowed ? Promise.resolve(saKept) : saMoveLeg(p.m, p.u, to, allowed, ctx);
      return saFresh.then(function (leg) {
        if (leg.left) { leftAdd(p.m, p.u, leg.left); return null; }
        leg.to = to;
        /* `warm`: the far mint's keysets and the claim's circuit made ready while the melt runs, as TRANSFER's crossing
         * does (14-moving-between-mints.js): the connect and the claim then leave at once (2.8 s of the keeper's run). */
        return legGo(leg, function () { return FoxyWallet.moveRun(leg.plan, function () {}, Object.assign({ visit: true, warm: true }, at(p.m))); }).then(function (s) {
          if (s.st !== 'paid') leftAdd(p.m, p.u, s.elsewhere ? 'elsewhere' : s.st === 'failed' ? 'mint' : 'waiting');
          else {
            var tp = pileOf(to, 'sat');
            if (!tp) { tp = { m: to, u: 'sat', start: 0, out: 0 }; run.piles.push(tp); }
            tp.start += s.get || 0;   // what landed may go on, and nothing more
            /* An invoice is for a set amount, made before the run: the move's fee change cannot be part of it, so it is
             * never moved again on its own (a second crossing for 100 sats took 17 s of the keeper's 33, 2026-12-11).
             * It stays where it is, said. */
            if (allowedAt(p) > 0 && d.kind === 'invoice') { leftAdd(p.m, p.u, 'move-change'); return null; }
            if (allowedAt(p) > 0) return n < 3 ? movePile(p, n + 1) : leftAdd(p.m, p.u, 'fees');
          }
          return null;
        });
      }, function (e) {
        // a later round refused is what is left being too small to move; the first, the mint
        leftAdd(p.m, p.u, n > 1 ? 'fees' : 'mint');
        if (n === 1 && !run.firstErr) run.firstErr = reasonOf(e);
        return null;
      });
    };

    /* The last leg of a gathering, from the mint it gathered at. */
    var finalLeg = function () {
      var tp = pileOf(run.target, 'sat');
      if (!tp || !(allowedAt(tp) > 0)) return Promise.resolve();
      var allowed = allowedAt(tp);
      if (d.kind === 'cid' || d.kind === 'token') return ecashPile(tp, d.kind, d.to);
      if (d.kind === 'invoice') {
        /* The quote asked as the run began (`finalAsk`), side by side with the moves, while it is young and fits; else asked
         * now. A melt quote commits to nothing and spends nothing, so asking it early changes no money rule. */
        /* Its `need` was worked out from the pile before the moves landed (review L1): worked out again here, from the
         * pile as it is now, with no request (`meltNeed`); the quote itself (its id, amount and reserve) is kept. */
        var early = finalAsk ? finalAsk.then(function (q) {
          if (!q || !(saNow() - finalAt < SA_QUOTE_KEEP_MS)) return null;
          /* With the phone on another mint (review N1) there is no wallet of the paying mint here to price its pieces: a
           * stand-in from its keysets on file charges each piece its keyset's fee (`saFeeWallet`): the amount, the reserve
           * and the fee for spending the whole pile, never less than the melt can take. */
          var here = wallet && canonicalMint(mintOf(wallet)) === canonicalMint(tp.m) ? wallet : null;
          var by = here || saFeeWallet(tp.m, 'sat');
          if (!by) return null;   // the mint's fees not on file: the quote is asked again there, and it prices the pieces
          var mn = meltNeed(by, proofs(canonicalMint(tp.m), 'sat'), (satsOf(q.amount) || 0) + (satsOf(q.feeReserve) || 0));
          var now = Object.assign({}, q, { need: mn.need, have: mn.have, ok: !!mn.ok });
          return now.need <= allowed ? now : null;
        }, function () { return null; }) : Promise.resolve(null);
        return early.then(function (q) { return q || FoxyWallet.quoteFeeAt(tp.m, d.to, 'sat'); }).then(function (q) {
          if (!(q.need <= allowed)) { leftAdd(tp.m, 'sat', 'too-big'); return null; }
          var asked = Number(FoxyWallet.amountOf(d.to)) || q.amount;
          var leg = { op: 'invoice', m: tp.m, u: 'sat', amt: q.need, get: asked, fee: q.need - asked, q: q };
          return legGo(leg, function () { return FoxyWallet.pay(d.to, function () {}, Object.assign({ quote: q.quote, unit: 'sat', confirmed: true, most: allowed }, at(tp.m))); })
            .then(function (s) {
              /* Paid: what stays is the route's fee reserve the mint gave back (the invoice took only its amount, and nothing
               * more can be sent to it), or, for an invoice smaller than everything, that too (review L1). Refused as more
               * than was ticked (`most`), or more than the pile holds: not enough for that invoice, nothing sent. */
              var why = s.elsewhere ? 'elsewhere' : s.short ? 'too-big' : s.st === 'failed' ? 'mint' : s.st === 'pending' ? 'waiting'
                : asked >= (Number(plan.askMost) || 0) - Math.max(2, Math.ceil((Number(plan.askMost) || 0) / 100)) ? 'reserve' : 'invoice-smaller';
              leftAdd(tp.m, 'sat', why);
              return null;
            });
        });
      }
      if (d.kind === 'onchain') {
        return saVisit(tp.m).then(function () {
          var A = allowed - Math.max(2, Math.ceil(allowed / 100));
          var pass = 0;
          var saAsk = function () {
            if (plan.onchainMin && A < plan.onchainMin) { leftAdd(tp.m, 'sat', 'below-onchain-min'); return null; }
            if (!(A > 0)) { leftAdd(tp.m, 'sat', 'fees'); return null; }
            pass += 1;
            // asked only at the mint it is paid from (`atMint`, outside audit #2 NEW-H6): elsewhere, refused, nothing asked
            return FoxyWallet.onchainQuote(d.to, A, at(tp.m)).then(function (oq) {
              // the cheapest fee the mint offers: one transaction, no hurry asked for
              var opt = ((oq && oq.options) || []).slice().sort(function (a, b) { return a.fee - b.fee; })[0];
              // none offered: nothing is paid, and what was gathered stays, said (review L5)
              if (!opt) { leftAdd(tp.m, 'sat', 'onchain-no'); return null; }
              var need = FoxyWallet.onchainNeed(A, opt.fee) || { need: A + opt.fee, ok: true };
              var cost = Number(need.need) || (A + opt.fee);
              if (cost > allowed || need.ok === false) {
                if (pass >= 5) { leftAdd(tp.m, 'sat', 'fees'); return null; }
                A -= Math.max(1, cost - allowed);
                return saAsk();
              }
              var leg = { op: 'onchain', m: tp.m, u: 'sat', amt: cost, get: A, fee: cost - A, oq: oq };
              // `most`: never more than is left of what was ticked here (outside audit #3 IOS-M3, as the Lightning legs)
              return legGo(leg, function () { return FoxyWallet.onchainPay(oq, opt.index, function () {}, Object.assign({ most: allowed }, at(tp.m))); }).then(function (s) {
                if (s.st !== 'paid' && s.st !== 'pending') leftAdd(tp.m, 'sat', s.elsewhere ? 'elsewhere' : s.short ? 'fees' : 'mint');
                else if (allowedAt(tp) > 0) leftAdd(tp.m, 'sat', 'fees');
                return null;
              });
            }, function (e) {
              // the mint would not quote it after all (or the phone was not on it): nothing paid, what was gathered stays, said
              leftAdd(tp.m, 'sat', e && e.elsewhere ? 'elsewhere' : 'onchain-no');
              if (!run.firstErr) run.firstErr = reasonOf(e);
              return null;
            });
          };
          return saAsk();
        });
      }
      return Promise.resolve();
    };

    /* On chain: before anything moves, the gathering's mint is asked for a quote to this address. A mint that offers no fee
     * for it (or will not quote it) stops SEND ALL there, every balance listed with why, nothing moved (review L5). */
    var onchainFirst = function () {
      if (d.kind !== 'onchain') return Promise.resolve(true);
      var tp = pileOf(run.target, 'sat');
      var land = Math.max(Number(plan.landing) || 0, tp ? tp.start : 0);
      var probe = Math.max(Number(plan.onchainMin) || 0, land - Math.max(2, Math.ceil(land / 100)));
      var refused = function (e) {
        if (e && !run.firstErr) run.firstErr = reasonOf(e);
        run.piles.forEach(function (p) { leftAdd(p.m, p.u, e && e.elsewhere ? 'elsewhere' : 'onchain-no'); });
        return false;
      };
      if (!(probe > 0)) return Promise.resolve(refused(null));
      return saVisit(run.target).then(function () { return FoxyWallet.onchainQuote(d.to, probe, at(run.target)); }).then(function (oq) {
        return ((oq && oq.options) || []).length ? true : refused(null);
      }, refused);
    };

    var saSeq = function (list, fn) {
      var i = 0;
      var saNextOne = function () {
        if (i >= list.length) return Promise.resolve();
        var x = list[i++];
        return Promise.resolve(fn(x)).then(saNextOne);
      };
      return saNextOne();
    };

    var piles = run.piles.slice();
    /* An invoice: its quote at the mint it is paid from is asked at once, beside the moves (it was asked after them, 4 s
     * of the keeper's run). Its answer is used only if it still fits when the moves are over. */
    var finalAsk = /** @type {any} */ (null), finalAt = 0;
    var saBody = function () {
      if (d.kind === 'invoice' && run.target) {
        finalAt = saNow();
        finalAsk = Promise.resolve().then(function () { return FoxyWallet.quoteFeeAt(run.target, d.to, 'sat'); });
        finalAsk.catch(function () {});
      }
      if (d.kind === 'ln') return saSeq(piles, lnPile);
      if ((d.kind === 'cid' || d.kind === 'token') && !d.gather) return saSeq(piles, function (p) { return ecashPile(p, d.kind, d.to); });
      return onchainFirst().then(function (go) {
        if (!go) return null;
        return saSeq(piles.filter(function (p) { return !(p.m === run.target && p.u === 'sat'); }), function (p) {
          if (plan.noMoves) { leftAdd(p.m, p.u, 'invoice-smaller'); return null; }   // an invoice one mint pays alone: the rest stays
          if (p.m === run.target) { leftAdd(p.m, p.u, 'usd-here'); return null; }   // dollars at the gathering's own mint
          return movePile(p, 1);
        }).then(finalLeg);
      });
    };
    /* The visit is held for the whole run (review M2): taken once every other visit is home, given back at the end. */
    var home = '';
    var body = visitTake('sendall').then(function (v) {
      hold = v;
      saHold = { id: run.id, v: v };
      // home: where the phone belongs once the run is over (the page's `crossComeHome` names the same)
      home = canonicalMint(String((FoxyWallet.homeMint && FoxyWallet.homeMint()) || mintUrl || ''));
      return saBody();
    });

    /* Home again inside the hold, before it is let go (review N1): whatever waited through the run (a payment, a token,
     * RECEIVE, a till's or a card's tap, a late claim) then runs at home, where it used to run at the last mint visited.
     * A way home that does not come off leaves what is owed (`homeOwed`): what waited, and what is started after, is
     * refused with the reason, nothing done, until the phone is home or the person switches mint. */
    var saHomeAgain = function () {
      if (!hold || !home || canonicalMint(String(mintUrl || '')) === home) return Promise.resolve(true);
      var c;
      try { c = FoxyWallet.connect(home, null, null, { remember: false }); } catch (e0) { c = Promise.reject(e0); }
      return Promise.resolve(c).then(function () { return canonicalMint(String(mintUrl || '')) === home; }, function (e) {
        console.warn('[foxy] SEND ALL: could not get back to ' + hostOf(home) + ' (' + ((e && e.message) || e) + ')');
        return false;
      });
    };

    var end = function (stopped) {
      return saHomeAgain().then(function (back) { return endHere(stopped, back); });
    };
    var endHere = function (stopped, back) {
      if (hold) {
        if (saHold && saHold.v === hold) saHold = null;
        // owed before the hold goes, so nothing that waited on it runs in between
        if (!back) { run.notHome = home; homeOwedBegin(home); }
        visitEnd(hold);
        hold = null;
      }
      run.state = stopped ? 'stopped' : 'done';
      if (stopped) run.stopped = stopped;
      run.ended = saNow();
      saTotals(run);
      saSaveSoft(run);
      journal('sall', { sa: run.id, n: run.legs.length, op: 'end', st: run.state });
      saRunning = null;
      saStage('done', { run: run });
      return run;
    };
    return body.then(function () { return end(''); }, function (e) {
      if (!run.firstErr) run.firstErr = reasonOf(e);
      // stopped by something no leg caught (a record that could not be written before a leg): what stays is said as it stands
      run.piles.forEach(function (p) {
        var have = allowedAt(p);
        var named = run.left.some(function (l) { return l.m === p.m && l.u === p.u; });
        if (have > 0 && !named) run.left.push({ m: p.m, u: p.u, amt: have, why: 'stopped' });
      });
      return end('error');
    });
  }

  /* The history rows a run made: each leg's payment, a move's melt (and a new melt quote `moveRun` asked of its own) and
   * its landing. A leg cut short by a kill (`unknown`) or still with the mint (`pending`) is not counted: its crossing,
   * finished later by `finishMove`, is said RECEIVED once like any other (review L2). */
  function saOwnIds(run) {
    var ids = [];
    ((run && run.legs) || []).forEach(function (l) {
      if (!l || l.st === 'unknown' || l.st === 'pending') return;
      [l.h, l.qid, l.qid2, l.land].forEach(function (x) { if (x && ids.indexOf(String(x)) < 0) ids.push(String(x)); });
    });
    return ids;
  }

  /* What a leg's answer says it took from the pile, in the pile's unit (0: it does not say). */
  function saCostSaid(leg, r) {
    if (!r) return 0;
    var n = function (v) { return Math.max(0, Math.round(satsOf(v) || 0)); };
    if (leg.op === 'ln' || leg.op === 'invoice') {
      if (r.amount === undefined) return 0;
      return n(r.amount) + n(leg.u === 'sat' ? (r.feeSats !== undefined ? r.feeSats : r.fee) : r.fee);
    }
    if (leg.op === 'onchain') return r.sats !== undefined ? n(r.sats) + n(r.feeSats) : 0;
    // a move: its melt, as `moveRun` says it (the invoice and the fee charged, in the pile's unit, its change already back)
    if (leg.op === 'move') return r.melt ? n(r.melt.amount) + n(r.melt.fee) : 0;
    if (leg.op === 'token') return n(leg.u === 'sat' ? r.sats : r.amount) + n(r.fee);
    if (leg.op === 'cid') return n(leg.amt);
    return 0;
  }

  /* Totals made from the legs as they ended: what went (by the unit it left in), the fees charged, what arrived. */
  function saTotals(run) {
    var sent = {}, fees = {}, got = {};
    (run.legs || []).forEach(function (l) {
      if (l.st !== 'paid' && l.st !== 'pending') return;
      if (l.op === 'move') { fees[l.u] = (fees[l.u] || 0) + (l.fee || 0); return; }
      sent[l.u] = (sent[l.u] || 0) + (l.took || l.amt || 0);
      fees[l.u] = (fees[l.u] || 0) + (l.fee || 0);
      var gu = (l.op === 'cid' || l.op === 'token') ? l.u : 'sat';
      got[gu] = (got[gu] || 0) + (l.get || 0);
    });
    run.sent = sent; run.fees = fees; run.got = got;
    return run;
  }

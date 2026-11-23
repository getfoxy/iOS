  /* ---- what a build that collected shop sales left behind ----------------------------------------------------------
   *
   * Build 26 and earlier collected a shop's sales on the keeper's phone. This build does not: a shop now pays an Ecash ID
   * as any phone does (ECASH-ID.md). Three things such a build may have left are dealt with here, and only here:
   *
   *   foxy.shops       the shops this phone collected for. Kept as it is, read only for the card below, so a return to
   *                    Build 26 still finds its shops and can take what their old engine still holds.
   *   foxy.shop.runs   a collection left part done: a sale it was minting when it stopped (`pend[order]`, `s: 'm'`, with
   *                    the counters it had reserved, `o`) and what each collaborator was still owed (`gs[…].owed`).
   *   foxy.cashu.log   collection rows (`cid: 'shop'`) with their order lists and collaborators (`shop.list`,
   *                    `shop.ids`), which that build trimmed after ninety days.
   *
   * `shopLeftover` trims those rows, takes back each sale left mid-mint from its counters once, as a lost claim answer is
   * taken back (`restoreRanges`, `liveUnheld`), and says what a card shown once should tell the keeper: the shops linked,
   * who is still owed, with any whose payout already waits in the outbox under its payout name (`shopPay`) marked as
   * sent, so nobody pays it twice by hand, and each sale taken back whole (`back`): that build wrote a sale's
   * collaborators down only after its mint, so their shares are in what came back and are paid by hand from the old
   * orders page. A sale whose take-back could not reach the mint comes back on a later start; the card is then due
   * again for it, as each sale taken back is marked when the card that names it is shown (`told`). Shown again, the card
   * names with an amount only the sales it has not named before; who was owed and the sales named before are listed by
   * name alone as said before (`before`), so the keeper does not pay them twice. */
  var SHOP_LIST = 'foxy.shops';
  var SHOP_RUNS = 'foxy.shop.runs';
  var SHOP_TOLD = 'foxy.shop.told';
  var SHOP_DETAIL_MS = 90 * 24 * 60 * 60 * 1000;

  function shopRunsLeft() {
    var r = load(SHOP_RUNS, null);
    return r && typeof r === 'object' && !Array.isArray(r) ? r : {};
  }

  // the order lists and collaborators of collection rows more than ninety days old, trimmed to their totals
  function shopLeftTrim() {
    var list = load(K.log, []);
    if (!Array.isArray(list)) return;
    var old = Date.now() - SHOP_DETAIL_MS;
    var changed = false;
    list.forEach(function (e) {
      if (!e || !e.shop || typeof e.shop !== 'object' || !(Number(e.shop.at) < old)) return;
      if ('list' in e.shop || 'ids' in e.shop) { delete e.shop.list; delete e.shop.ids; changed = true; }
    });
    if (changed) saveMoney(K.log, list);
  }

  // each sale a collection was minting when it stopped, taken back from the counters it reserved, once
  function shopLeftRestore() {
    var jobs = [];
    var runs = shopRunsLeft();
    Object.keys(runs).forEach(function (sid) {
      var pend = (runs[sid] && runs[sid].pend) || {};
      Object.keys(pend).forEach(function (order) {
        var p = pend[order];
        if (p && p.s === 'm' && !p.done && Array.isArray(p.o) && p.o.length && typeof p.g === 'string' && p.g.indexOf('|') > 0) {
          jobs.push({ sid: sid, order: order, g: p.g, o: p.o });
        }
      });
    });
    if (!jobs.length) return Promise.resolve();
    /* A visit (`visitTake`), as bringing a payment home is: the walk to each sale's mint and back no longer ran beside
     * another visit, and each sale's pieces go into the pile under the proof lock, only at the mint they were restored
     * from (red team 2026-11-22 FSU-H1). Only for the sales at another mint: a sale at the home mint needs no walk, and
     * holding the visit for it kept mint switches and every other visit waiting for the whole of it, some 30 s a sale over
     * Tor (review of lows-b, 3). Those are taken where the phone is, and only if it is at their mint. */
    var home = canonicalMint(load(K.mint, ''));
    var atHome = jobs.filter(function (j) { return !!home && canonicalMint(j.g.slice(0, j.g.lastIndexOf('|'))) === home; });
    var away = jobs.filter(function (j) { return atHome.indexOf(j) < 0; });
    var here = atHome.length ? shopLeftWalk(atHome, true) : Promise.resolve();
    return here.then(function () {
      if (!away.length) return;
      return visitTake('carry').then(function (v) {
        var walked = shopLeftWalk(away);
        walked.then(function () { visitEnd(v); }, function () { visitEnd(v); });
        return walked;
      });
    });
  }

  /* `stay`: the sales at the home mint, taken with no visit: the phone is not moved, there or back. */
  function shopLeftWalk(jobs, stay) {
    var home = load(K.mint, '');
    return jobs.reduce(function (chain, j) {
      var mint = j.g.slice(0, j.g.lastIndexOf('|'));
      var unit = unitOf(j.g.slice(j.g.lastIndexOf('|') + 1)) || 'sat';
      return chain.then(function () {
        return (stay ? Promise.resolve() : carryVisit(mint)).then(function () { return unit === 'sat' ? needLocal() : unitWalletLocal(unit); }).then(function (w) {
          /* Taken with no visit (`stay`), the phone may be wherever another visit took it: the sale's counters are asked
           * only of the mint they were reserved at, never of another, which would see this seed's blinded messages for
           * nothing (review of the lows-b fixes, 3). Asked again next time. */
          if (stay && canonicalMint(mintOf(w)) !== canonicalMint(mint)) throw new Error('the phone was on another mint');
          return restoreRanges(w, j.o, 'a shop sale left part done').then(function (rows) {
            // the phone moved to another mint under the walk: nothing is filed, and the sale is asked about again next time
            if (canonicalMint(mintOf(w)) !== canonicalMint(mint)) throw new Error('the phone was on another mint');
            var found = [];
            rows.forEach(function (r) { found = found.concat(r.proofs || []); });
            // what is already held is read, and the rest filed, inside the proof lock
            return withProofs('shopLeft', function () {
              return liveUnheld(w, found).then(function (live) {
                var n = sumProofs(live);
                if (n > 0) {
                  addProofs(live, mintOf(w), w, unit === 'sat' ? undefined : unit);
                  logTx(Object.assign({ dir: 'in', feeSats: 0, settled: true, state: 'success', hash: 'shop-left-' + j.sid + '-' + j.order,
                    mint: mintOf(w), memo: 'Shop order ' + String(j.order).slice(0, 40) + ' back whole: its collaborators’ shares are in it' },
                  unit === 'sat' ? { sats: n } : { unit: unit, amount: n, sats: 0 }));
                  console.log('[foxy] a shop sale left part done: restored', n, unit, 'from its counters');
                }
                var now = shopRunsLeft();
                var q = now[j.sid] && now[j.sid].pend && now[j.sid].pend[j.order];
                if (q) { q.done = true; q.back = n; save(SHOP_RUNS, now); }
              });
            });
          });
        }).then(null, function (e) {
          console.warn('[foxy] a shop sale left part done could not be restored yet:', (e && e.message) || e);
        });
      });
    }, Promise.resolve()).then(function () { return stay ? undefined : carryGoHome(home); });
  }

  /* What the card says: { shops: [names], owed: [{ shop, name, amount, unit, sent }], left: [{ shop, order, amount, unit }],
   * before: [{ shop, name } or { shop, order }], due } (due: there is something to say and it has not been said). Once
   * the card has been answered OK, `owed` and the sales already named move to `before`, with no amount. */
  function shopLeftView() {
    var sent = {};
    cidOutboxRows().forEach(function (r) { if (r && r.shopPay) sent[r.shopPay] = true; });
    var again = !!load(SHOP_TOLD, false);
    var owed = [], left = [], before = [], fresh = false;
    var runs = shopRunsLeft();
    Object.keys(runs).forEach(function (sid) {
      var run = runs[sid] || {};
      var pend = run.pend && typeof run.pend === 'object' ? run.pend : {};
      Object.keys(pend).forEach(function (order) {
        var p = pend[order] || {};
        var g = String(p.g || '');
        if (!(p.done && satsOf(p.back) > 0)) return;
        if (again && p.told) return before.push({ shop: sid, order: order.slice(0, 40) });
        left.push({ shop: sid, order: order.slice(0, 40), amount: satsOf(p.back), unit: unitOf(g.slice(g.lastIndexOf('|') + 1)) || 'sat' });
        if (!p.told) fresh = true;
      });
      var gs = run.gs && typeof run.gs === 'object' ? run.gs : {};
      Object.keys(gs).forEach(function (gk) {
        var g = gs[gk] || {};
        var o = g.owed && typeof g.owed === 'object' ? g.owed : {};
        Object.keys(o).forEach(function (id) {
          var x = o[id] || {};
          if (x.paid) return;
          if (again) return before.push({ shop: sid, name: String(x.name || '').slice(0, 60) });
          owed.push({ shop: sid, name: String(x.name || '').slice(0, 60), amount: satsOf(x.amount), unit: unitOf(g.unit) || 'sat',
            sent: !!sent[sid + '|' + run.id + '|' + gk + '|' + id + '|' + (Number(x.round) || 0)] });
        });
      });
    });
    var list = load(SHOP_LIST, []);
    var shops = (Array.isArray(list) ? list : []).map(function (s) { return String((s && (s.name || s.host)) || '').slice(0, 60); })
      .filter(Boolean);
    return { shops: shops, owed: owed, left: left, before: before, due: fresh || (!again && (shops.length > 0 || owed.length > 0)) };
  }

  function shopLeftover() {
    if (storageNewer) return Promise.resolve({ shops: [], owed: [], left: [], before: [], due: false });
    try { shopLeftTrim(); } catch (e) { /* a log that cannot be read is left as it is */ }
    return shopLeftRestore().then(null, function () {}).then(shopLeftView);
  }

  // the card shown: said once, and each sale it named taken back marked so
  function shopLeftTold() {
    var runs = shopRunsLeft();
    var marked = false;
    Object.keys(runs).forEach(function (sid) {
      var pend = (runs[sid] && runs[sid].pend) || {};
      Object.keys(pend).forEach(function (order) {
        var p = pend[order];
        if (p && p.done && !p.told) { p.told = true; marked = true; }
      });
    });
    if (marked) save(SHOP_RUNS, runs);
    save(SHOP_TOLD, true);
  }

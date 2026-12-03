    /* ---- looking for balances under a seed ----------------------------- */

    /* Ask a list of mints what they have signed for this seed.
     *
     * Reads only. Nothing is written to storage and no connection changes, so
     * this is safe to run on a device that already holds money. Use adoptScan
     * to keep what it finds.
     *
     * Two things it cannot do. It only looks where it is told — there is no
     * discovery, so a mint you used that is not on the list stays invisible.
     * And it only finds proofs whose secrets came from this seed; anything
     * received as a token and never swapped is not derivable from the words.
     */
    scanSeed: function (phrase, urls, onEach) {
      assertRoute();
      /* No words reach the page and none are turned into a seed here. A scan is
       * of this wallet's own seed (no words given) or of words typed on the
       * phone ({ candidate }), and the phone sends the secrets for each batch
       * (restoreFrom). Words passed in are refused. */
      var target;
      try { target = nativeScanTarget(phrase); } catch (e) { return Promise.reject(e); }
      if (!bridged()) {
        return Promise.reject(new Error('Foxy keeps this wallet’s seed on the phone, and this page is not running in the app, so it cannot look for balances.'));
      }
      if (!window.CashuTS) {
        return Promise.reject(new Error('cashu-ts.js did not load.'));
      }
      var list = (urls && urls.length) ? urls.slice() : [FoxyWallet.defaultMint];
      var seed = placeholderSeed();
      var out = [];
      /* The phone's refusals that asking again never changes: a range outside
       * its window, a candidate it no longer holds (restoreFrom has already
       * tried this wallet's own seed where the words are it), a keyset id it
       * does not derive for, and a request it calls malformed. */
      var NO_RETRY = /outside the restore window|unknown candidate|derives secrets only for 00 and 01 keysets|bad request/;
      /* A candidate is kept on the phone for as long as a scan asks with it:
       * forgetSeedCandidate waits for this scan to end (review M6). */
      var release = target.candidate ? holdCandidate(target.candidate) : function () {};

      function say(r) { if (typeof onEach === 'function') { try { onEach(r); } catch (e) {} } }

      /* Every mint's wallet made and its keysets asked for at once; the walks then go three mints at a time
       * (`SCAN_AT_ONCE`), so a mint that keeps a walk going to the phone's 20,000 holds up no other (review T3). */
      var made = list.map(function (u) {
        /* The one name the mint is filed under (`canonicalMint`: case, the default port, a dot at the end, punycode), as `connect`
         * reads it: a pile written under another spelling is one no screen reads. An address that is no mint's is refused. */
        var url = canonicalMint(String(u));
        var bad = mintUrlProblem(url);
        var scanOpts = {
          bip39seed: seed,
          secretsPolicy: 'deterministic',
          counterInit: {},
          counterSource: undefined,
        };
        if (target.candidate) scanOpts.foxyCandidate = target.candidate;
        var m = /** @type {any} */ ({ url: url, opts: scanOpts, w: null, loaded: null });
        if (bad) { m.loaded = Promise.reject(new Error(bad)); m.loaded.then(null, function () {}); return m; }
        try { var mw = newWallet(url, scanOpts); m.w = mw; m.loaded = withTimeout(mw.loadMint(), 25000, hostOf(url)); }
        catch (e) { m.loaded = Promise.reject(e); }
        m.loaded.then(null, function () {});
        return m;
      });
      // (tests that need one mint after another set FoxyWallet._scanAtOnce = 1)
      var SCAN_AT_ONCE = Number(FoxyWallet._scanAtOnce) > 0 ? Math.floor(Number(FoxyWallet._scanAtOnce)) : 3;
      var rowsAt = /** @type {Array<any>} */ ([]);
      function runOne(i) {
        var m = made[i];
        var url = m.url;
        var host = hostOf(url);
        /* The secrets of the pieces whose DLEQ was checked in the walk and does not verify: the one check each piece gets,
         * which the row's `dleqInvalid` reads (PERF-APP-11; it was checked a second time there). */
        var dleqWrong = {};
        say({ url: url, host: host, state: 'looking' });
        var w = m.w;
        var scanOpts = m.opts;

        /* This wallet's own seed on the phone is restored only up to 1000
         * counters past the phone's next one. The walk stops there (walkKeyset),
         * so the phone's counters are read first, per mint, as they are now. */
        var limits = null, reaches = {};
        var ready = target.own
          ? nativeSnapshot().then(function (c) { limits = c; reaches = Object.assign({}, snapshotReach); return m.loaded; })
          : m.loaded;

        return ready
          .then(function () {
            // EVERY keyset, not just the active one. restore takes a keysetId
            // and defaults to the current one,
            // so a mint that has rotated its keys hides everything minted
            // under the old ones — which is most of a wallet's history.
            var ids = [];
            try {
              ids = w._keyChain.getKeysets().map(function (k) { return k.id; });
            } catch (e) {}
            if (!ids.length && w.keysetId) ids = [w.keysetId];
            console.log('[foxy]', host, 'has', ids.length, 'keysets:', ids.join(' '));

            /* A keyset whose counters belong to another mint is not walked here (`keysetHomesKnown`,
             * 03-seed-counters-logs.js): its id is public, and a mint listing another mint's keyset (or a 00 id
             * on the same derivation index) was handed every output this wallet had signed at that mint and
             * the next thousand, and its answers moved that mint's counter (red team 2026-11-12, hostile mint
             * M1, M3). Said in the log and on the row (`elsewhere`). */
            var homes = keysetHomesKnown(), elsewhere = [];
            /* Only the home mint's word counts for another address of it (its NUT-06 `urls`, kept from its info): the
             * scanned mint's word about itself is anyone's to write, and a mint naming the victim's address was walked
             * on its keyset (review T1). */
            var ownHere = function (id) {
              if (keysetWalkedAt(id, url, homes)) return true;
              var home = homes[counterSlot(id)].mints[0];
              elsewhere.push({ id: id, mint: home });
              console.warn('[foxy]', host, 'lists keyset', id, 'whose counters are', hostOf(home) + '\u2019s; not walked here');
              return false;
            };
            ids = ids.filter(ownHere);
            /* Whether this mint says it proves its signatures (NUT-12). Where it does, a restored piece without a
             * proof that checks against its published keys is not this wallet's money: made-up answers filed
             * 32,768,000 sats (hostile mint M6, the keeper's decision A of 2026-11-13). A mint that does not say
             * so keeps today's rule (`checkIssued`). Either way only proved signatures move a counter (M1). */
            var proves = false;
            try { proves = !!w.getMintInfo().isSupported(12).supported; } catch (e) {}
            var unproved = { count: 0, sats: 0 };
            // how far a signature not proved moves a counter past the last proved one, and how far a walk goes on such answers
            var UNPROVED_COUNTERS = 900;

            /* And every other unit the mint offers, from its keyset list
             * (/v1/keysets, already loaded). The wallet above sees only sat
             * keysets; a usd balance another wallet made with the same words
             * sits under the usd ones. Blind-auth keysets are not money and
             * are not walked. Nor is a unit Foxy cannot hold (msat, eur): ten
             * empty batches on each of its keysets is twenty or more requests
             * over Tor for nothing the wallet could keep or show. */
            var unitIds = {};
            try {
              var listed = w.keyChain && w.keyChain.keysets;
              (Array.isArray(listed) ? listed : Object.values(listed || {})).forEach(function (k) {
                var u = k && unitOf(k.unit);
                if (!u || u === 'sat' || u === 'auth' || !HANDLED_UNITS[u] || !k.id) return;
                (unitIds[u] = unitIds[u] || []).push(k.id);
              });
            } catch (e) {}
            Object.keys(unitIds).forEach(function (u) {
              unitIds[u] = unitIds[u].filter(ownHere);
              if (!unitIds[u].length) { delete unitIds[u]; return; }
              console.log('[foxy]', host, 'also has', unitIds[u].length, u, 'keysets:', unitIds[u].join(' '));
            });

            var all = [], marks = {}, ends = {}, seen = {}, failures = 0, failedIds = [], asideAll = [];

            function take(found, label) {
              var got = (found && found.proofs) || [];
              var added = 0;
              got.forEach(function (p) {
                var key = String(p.secret || '') + '|' + String(p.C || '');
                if (seen[key]) return;
                seen[key] = 1; all.push(p); added++;
              });
              if (added) console.log('[foxy]', host, label, '->', added, 'proofs');
              return found;
            }

            /* One walk per keyset. The active keyset used to be walked twice —
             * once with no keyset named, then again in this loop — which
             * doubled a restore's time over Tor for nothing. A keyset that
             * does not answer now marks the whole row partial instead of
             * vanishing from it. */
            /* One keyset, walked in batches of 100.
             *
             * Each batch has its own deadline and three tries. Over Tor one
             * slow answer used to cost the whole keyset, which got a single
             * limit for everything. Three empty batches in a row end the walk,
             * as NUT-13 says. A batch that fails all three tries ends it too
             * and marks the keyset failed, but what was found before it stays.
             */
            function walkKeyset(id, by) {
              var ww = by || w;
              /* A keyset id from before NUT-02's versioned ids (base64). cashu-ts
               * could derive its secrets; the phone derives only 00 and 01
               * keysets, so since the seed moved to the phone nothing restores
               * it. Marked partial at once, and named, rather than asked three
               * times over Tor for a refusal that never changes (review L11). */
              if (!NATIVE_KEYSET.test(String(id).toLowerCase())) {
                return Promise.resolve({ proofs: [], last: null, failed: true,
                  why: 'keyset ' + id + ' is a legacy (base64) keyset, and the phone derives secrets only for 00 and 01 keysets, so it cannot be restored' });
              }
              /* Never more than the mint will take in one array. 100 is the
               * batch NUT-13 suggests and what Foxy has always walked; a mint
               * advertising a smaller max_array_length (NUT-06) would refuse
               * the batch, and a refused batch ends the walk — which for a
               * restore means ecash that is there and not found. */
              /* 500 a batch where the mint takes that many (Forge says 1,000), not 100: the same counters walked and the same
               * gap (RESTORE_GAP, counted in counters) in a fifth of the requests, each a round trip over Tor and a hit on the
               * mint's per-address limit. An onion mint too: a restore is a POST, and only GETs to an onion go through OnionPost
               * (FoxyBridge.swift `sendMintRequest`); a POST's answer is read up to Route.largestAnswer (4 MB), and 500
               * signatures are about 150 KB. A mint that takes fewer says so (NUT-06, `mintArrayCap`). */
              var size = Math.min(FoxyWallet.RESTORE_BATCH || 500, mintArrayCap(ww));
              var start = 0, empty = 0, last = null, found = [], aside = [], loose = null, looseSeen = false;
              /* This mint's own keyset, as far as anything shows: this phone has used it here (`keysetHomesKnown`). A
               * proved signature in the walk shows it as well (`finish`). */
              var homeHere = !!(homes[counterSlot(id)] && keysetWalkedAt(id, url, homes));
              /* The phone's window for this wallet's own seed; none otherwise.
               * A batch that would reach past it is cut to end there. */
              /* (or past how far typed words were read when adopted, where that is further: review W2) */
              var limit = limits ? Math.max(Number(limits[String(id).toLowerCase()]) || 0, Number(reaches[counterSlot(id)]) || 0)
                + NATIVE_RESTORE_WINDOW : Infinity;
              var step = size;
              function wait(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
              function batch(from, count, tries) {
                return withTimeout(restoreFrom(ww, from, count, id),
                                   FoxyWallet.RESTORE_BATCH_MS || 45000,
                                   host + ' restore ' + id + ' from ' + from)
                  .catch(function (e) {
                    // the phone's refusals of a range are its answer, and asking again changes nothing
                    if (tries >= 2 || NO_RETRY.test(String(e && e.message))) throw e;
                    /* Too many (429): the rest of this walk asks one batch at a time (`askAhead`), as it always did. */
                    if (Number(e && e.status) === 429 || mintBusy(url)) wide = 1;
                    console.warn('[foxy]', host, 'restore batch from', from, 'failed, trying again:',
                                 (e && e.message) || e);
                    return wait((tries + 1) * (FoxyWallet.RESTORE_RETRY_MS || 2000))
                      .then(function () { return batch(from, count, tries + 1); });
                  });
              }
              /* Batches asked ahead of the one being read (PERF-APP-11): up to RESTORE_AHEAD at once on this scan's circuit,
               * each read strictly in counter order below, so what is found, the counters and where the walk ends are
               * those of one batch after another. Never past the last batch a walk of one batch after another is sure
               * to ask (the empty batches it still needs before it ends, `horizon`), so the mint is asked for the
               * same batches as before; only a batch that fails can leave ones after it asked and not read. The
               * first batch of a keyset goes alone (a range the phone refuses is asked once), and the walk goes
               * one batch at a time again while the mint is turning requests away (`mintBusy`, a 429). */
              var wide = Math.max(1, Math.floor(Number(FoxyWallet.RESTORE_AHEAD) || 3));
              var gapBatches = Math.ceil(RESTORE_GAP / size);
              var asked = {}, askedTo = 0, answered = false;
              function askAhead() {
                var most = (mintBusy(url) || !answered) ? 1 : wide;
                var horizon = start + Math.max(1, gapBatches - empty) * size;
                if (askedTo < start) askedTo = start;
                while (askedTo < limit && askedTo < horizon && Object.keys(asked).length < most) {
                  var k = Math.min(size, limit - askedTo);
                  var got = batch(askedTo, k, 0);
                  got.then(null, function () {});
                  asked[askedTo] = { count: k, got: got };
                  askedTo += k;
                }
              }
              function more() {
                askAhead();
                var mine = asked[start];
                delete asked[start];
                step = mine.count;
                return mine.got.then(function (r) {
                  answered = true;
                  /* Only pieces of the keyset walked: a mint that answered with another keyset's (another unit's) had them
                   * filed in this unit's pile with no unit check (neon HIGH-02). They are left at the mint. */
                  var got = ((r && r.proofs) || []).filter(function (p) {
                    var pid = p ? String(p.id || '').toLowerCase() : '', wid = String(id).toLowerCase();
                    // (a short id, NUT-02 v2, as the start of the full one)
                    var mine = !!pid && (pid === wid || (pid.length >= 16 && wid.indexOf(pid) === 0) || (wid.length >= 16 && pid.indexOf(wid) === 0));
                    if (!mine && p) console.warn('[foxy]', host, 'restore of keyset', id, ': a piece of keyset', String(p.id || '?').slice(0, 20), 'in its answer is left out');
                    return mine;
                  });
                  /* Proved: a DLEQ that checks against the keys this mint publishes (`dleqAudit`). Only those move
                   * the counter, by the counter each one's secret is (`restoreFrom`'s counterOf); the mint's own
                   * "last counter with a signature" is not taken on its word. */
                  var counterOf = (r && r.counterOf) || {};
                  /* Proved, wrong (a proof that does not check), or with no proof to check (none sent, or no keys
                   * loaded for it). An honest mint that says NUT-12 now can still hold signatures it made before it
                   * kept proofs, so a piece with none is not called false: it is set aside (red team review R1). */
                  var proved = [], wrong = [], bare = [];
                  got.forEach(function (p) {
                    var a = dleqAudit(ww, [p]);
                    if (a.valid === 1) proved.push(p); else if (a.invalid === 1) { wrong.push(p); dleqWrong[p.secret] = 1; } else bare.push(p);
                  });
                  proved.forEach(function (p) {
                    var c = counterOf[p.secret];
                    if (typeof c === 'number' && (last == null || c > last)) last = c;
                  });
                  // every signature of the batch proved: its last one is too
                  var lastSaid = r && r.lastCounterWithSignature;
                  if (got.length && proved.length === got.length && typeof lastSaid === 'number' && (last == null || lastSaid > last)) last = lastSaid;
                  /* The furthest counter of a signature with no proof, which moves a counter only so far (below). One
                   * whose proof is wrong moves none. */
                  if (wrong.length || bare.length) looseSeen = true;
                  bare.forEach(function (p) {
                    var c = counterOf[p.secret];
                    if (typeof c === 'number' && (loose == null || c > loose)) loose = c;
                  });
                  var keep = proves ? proved : got;
                  if (proves && wrong.length) {
                    unproved.count += wrong.length;
                    unproved.sats += sumProofs(wrong);
                    console.warn('[foxy]', host, 'restore of keyset', id, 'from', start, ':', wrong.length,
                                 'signature(s) whose proof does not check against the keys the mint publishes; not kept');
                  }
                  if (proves && bare.length) {
                    aside = aside.concat(bare);
                    console.warn('[foxy]', host, 'restore of keyset', id, 'from', start, ':', bare.length,
                                 'signature(s) with no proof from a mint that says it proves them; set aside, not in the balance');
                  }
                  if (keep.length || (proves && bare.length)) { found = found.concat(keep); empty = 0; } else { empty++; }
                  start += step;
                  // the gap NUT-13 scans across: ten empty batches of 100, the phone's window (RESTORE_GAP)
                  if (empty * size >= RESTORE_GAP) return finish(false);
                  /* At the end of the phone's window without ten empty
                   * batches: the mint signed on counters the phone's next one
                   * is behind, and there may be more past it. Kept, and marked
                   * partial; adopting this moves the counter, and a scan after
                   * that looks further. */
                  if (start >= limit) {
                    return finish(true, 'the phone restores this seed only to ' + NATIVE_RESTORE_WINDOW
                      + ' counters past its next one, ' + (limit - NATIVE_RESTORE_WINDOW));
                  }
                  return more();
                }, function (e) {
                  return finish(true, (e && e.message) || String(e));
                });
              }
              /* The walk goes as far as the phone serves (review N1); the counter goes past every signature only where
               * something shows the keyset is this mint's (a proved signature, or this phone's own use of it here), and
               * otherwise at most UNPROVED_COUNTERS past the last proved one: a mint copying another's keyset, alone in
               * the scan, pushed that mint's counter to 20,000 (review T2). Where the walk went further, its real end
               * (`end`) is kept for the mint, and the first "already signed" there jumps to it (`walkEndJump`). */
              function finish(failed, why) {
                var to = last;
                var owned = last != null || homeHere;
                if (loose != null && owned && (to == null || loose > to)) to = loose;
                if (loose != null && !owned) {
                  var most = (last == null ? -1 : last) + UNPROVED_COUNTERS;
                  var lo = Math.min(loose, most);
                  if (to == null || lo > to) to = lo;
                }
                var end = last;
                if (loose != null && (end == null || loose > end)) end = loose;
                var res = /** @type {any} */ ({ proofs: found, aside: aside, last: to, end: end, proved: last != null, failed: failed });
                if (why) res.why = why;
                return res;
              }
              return more();
            }

            function nextKeyset(k) {
              if (k >= ids.length) {
                console.log('[foxy]', host, 'walked', ids.length, 'keysets,',
                            failures, 'did not finish,', all.length, 'proofs total');
                return { proofs: all, aside: asideAll, counters: marks, ends: ends, failed: failedIds, elsewhere: elsewhere, unproved: unproved };
              }
              var id = ids[k];
              return walkKeyset(id).then(function (res) {
                take({ proofs: res.proofs }, 'keyset ' + id);
                (res.aside || []).forEach(function (p) {
                  var key = String(p.secret || '') + '|' + String(p.C || '');
                  if (seen[key]) return;
                  seen[key] = 1; asideAll.push(p);
                });
                if (res.last != null) marks[id] = res.last + 1;
                if (res.end != null && res.proved) ends[id] = res.end + 1;
                if (res.failed) {
                  failures++;
                  failedIds.push(id);
                  console.warn('[foxy]', host, 'keyset', id, 'restore did not finish:', res.why);
                }
                return nextKeyset(k + 1);
              });
            }

            /* Then each other unit, with a wallet of that unit: cashu-ts will
             * only restore a keyset in its wallet's unit. Counters go into the
             * same record, keyed by keyset id, which is unique across units.
             * A unit whose keysets do not answer marks the row partial, as a
             * sat keyset does. Nothing here touches the sat proofs. */
            function walkUnits(found) {
              found.units = {};
              return Object.keys(unitIds).sort().reduce(function (chain, u) {
                return chain.then(function () {
                  var got = [], failedU = [], asideU = [];
                  found.units[u] = { proofs: got, failed: failedU, aside: asideU };
                  return unitWallet(w, u, scanOpts).then(function (uw) {
                    return unitIds[u].reduce(function (c2, id) {
                      return c2.then(function () {
                        return walkKeyset(id, uw).then(function (res) {
                          (res.proofs || []).forEach(function (p) {
                            var key = String(p.secret || '') + '|' + String(p.C || '');
                            if (seen[key]) return;
                            seen[key] = 1; got.push(p);
                          });
                          (res.aside || []).forEach(function (p) {
                            var key = String(p.secret || '') + '|' + String(p.C || '');
                            if (seen[key]) return;
                            seen[key] = 1; asideU.push(p);
                          });
                          if (res.last != null) marks[id] = res.last + 1;
                          if (res.end != null && res.proved) ends[id] = res.end + 1;
                          if (res.failed) {
                            failures++;
                            failedU.push(id);
                            failedIds.push(id);
                            console.warn('[foxy]', host, u, 'keyset', id, 'restore did not finish:', res.why);
                          }
                        });
                      });
                    }, Promise.resolve());
                  }, function (e) {
                    unitIds[u].forEach(function (id) { failedU.push(id); failedIds.push(id); });
                    console.warn('[foxy]', host, 'could not walk', u, 'keysets:', (e && e.message) || e);
                  }).then(function () {
                    if (got.length) console.log('[foxy]', host, u, '->', got.length, 'proofs');
                  });
                });
              }, Promise.resolve()).then(function () { return found; });
            }
            return Promise.resolve(nextKeyset(0)).then(walkUnits);
          })
          .then(function (found) {
            /* One state check for every list: the sat pieces, each other unit's, and those set aside in each unit.
             * A state is asked by secret, whatever the unit. UNSPENT only: a PENDING proof is held by a payment still
             * routing, and a scan filed it as balance. */
            var names = Object.keys(found.units || {});
            var lists = [{ key: 'sat', list: found.proofs || [] }, { key: 'aside:sat', list: found.aside || [] }];
            names.forEach(function (u) {
              lists.push({ key: 'unit:' + u, list: found.units[u].proofs || [] });
              lists.push({ key: 'aside:' + u, list: found.units[u].aside || [] });
            });
            var asked = [];
            lists.forEach(function (g) { g.from = asked.length; asked = asked.concat(g.list); });
            function shaped(states) {
              var live = {};
              lists.forEach(function (g) {
                live[g.key] = states ? g.list.filter(function (p, k) {
                  var st = states[g.from + k];
                  return (st && (st.state || st.State)) === 'UNSPENT';
                }) : [];
              });
              var units = {}, aside = {};
              if (live['aside:sat'].length) aside.sat = live['aside:sat'];
              names.forEach(function (u) {
                units[u] = { proofs: live['unit:' + u], failed: found.units[u].failed };
                if (live['aside:' + u].length) aside[u] = live['aside:' + u];
              });
              return { proofs: live.sat, counters: found.counters, ends: found.ends, failed: found.failed, units: units, aside: aside,
                       elsewhere: found.elsewhere, unproved: found.unproved };
            }
            // no proofs left is not no counters: spent proofs used them too
            if (!asked.length) return shaped(null);
            /* Asked in pieces no larger than the mint takes in one array (NUT-06), each with its own time: one 45 s wait over
             * every proof a large history holds ran out at a mint with a small limit, and the row failed whole (red team
             * 2026-11-22, STR-H4). One after another, on the scan's own circuit. */
            return inChunks(asked, mintArrayCap(w), function (part) {
              return withTimeout(w.checkProofsStates(part), 45000, host + ' state check');
            }).then(shaped);
          })
          .then(function (r) {
            var row = {
              url: url, host: host, state: 'done',
              sats: sumProofs(r.proofs), count: r.proofs.length,
              proofs: r.proofs, counters: r.counters,
              // where each keyset's walk really ended, past signatures that moved no counter (`walkEndKeep`)
              walkEnds: r.ends || {},
              // a keyset that did not answer: what is here may not be all there is
              partial: !!(r.failed && r.failed.length), missing: r.failed || [],
              /* Other units, each in its own: { usd: { amount, count, proofs,
               * partial, missing } }. `sats` above never includes them. */
              units: {},
              /* Secrets of the proofs here whose DLEQ does not verify against
               * the keys this mint published (NUT-12), for adoptScan to report
               * as it stores them. A keyset without loaded keys is not named. */
              dleqInvalid: /** @type {Array<string>} */ ([]),
              // keysets listed here whose counters are another mint's, not walked: [{ id, mint }]
              elsewhere: r.elsewhere || [],
              // signatures whose proof does not check, from a mint that says it proves them: not kept, { count, sats }
              unproved: r.unproved || { count: 0, sats: 0 },
              /* Pieces with no proof, from a mint that says it proves them: out of the balance, and kept aside by
               * adoptScan for the person to act on later (`unprovedAside`): { unit: [proofs] }, and their sats. */
              aside: r.aside || {},
              asideSats: sumProofs((r.aside || {}).sat || []),
            };
            /* Not all there is: a keyset whose counters are another mint's was not walked here, or pieces were set
             * aside. Said on the row, and the RESTORE screen says it is not finished. */
            if (row.elsewhere.length) {
              row.partial = true;
              row.elsewhere.forEach(function (e) { if (row.missing.indexOf(e.id) < 0) row.missing.push(e.id); });
            }
            /* Pieces set aside that are not kept aside already: a restore asked again of the same mint is finished
             * when what it sets aside is what it set aside before (review N6). */
            var keptAside = {};
            setAsideRows().forEach(function (a) { a.proofs.forEach(function (p) { if (p && p.secret) keptAside[p.secret] = 1; }); });
            if (Object.keys(row.aside).some(function (u) { return row.aside[u].some(function (p) { return !keptAside[p.secret]; }); })) row.partial = true;
            var wrongOf = function (list) {
              (list || []).forEach(function (p) { if (p && p.secret && dleqWrong[p.secret]) row.dleqInvalid.push(p.secret); });
            };
            wrongOf(r.proofs);
            Object.keys(r.units || {}).forEach(function (u) {
              var ur = r.units[u];
              wrongOf(ur.proofs);
              row.units[u] = { amount: sumProofs(ur.proofs), count: ur.proofs.length, proofs: ur.proofs,
                               partial: !!ur.failed.length, missing: ur.failed.slice() };
              if (ur.proofs.length) {
                console.log('[foxy] scan', host, '->', formatAmount(row.units[u].amount, u), 'in', ur.proofs.length, u, 'proofs');
              }
            });
            console.log('[foxy] scan', host, '->', row.sats, 'sats in', row.count, 'proofs');
            scanSeenNote(target.candidate, row);
            rowsAt[i] = row; say(row);
          })
          .catch(function (e) {
            var row = { url: url, host: host, state: 'failed',
                        sats: 0, count: 0, why: (e && e.message) || String(e) };
            console.warn('[foxy] scan', host, 'failed:', row.why);
            rowsAt[i] = row; say(row);
          });
      }

      var nextAt = 0;
      function worker() {
        if (nextAt >= made.length) return Promise.resolve();
        var i = nextAt++;
        return runOne(i).then(worker);
      }
      var workers = [];
      for (var wk = 0; wk < Math.min(SCAN_AT_ONCE, made.length); wk++) workers.push(worker());
      return Promise.all(workers).then(function () {
        rowsAt.forEach(function (r) { if (r) out.push(r); });
        return out;
      }).then(function (r) { release(); return r; }, function (e) { release(); throw e; });
    },

    /* Keep what a scan found.
     *
     * Writes each mint's proofs under that mint's own key and sets only the
     * counters for the keysets it actually rebuilt — a blanket counter reset
     * would leave every OTHER mint free to re-derive secrets it has already
     * used. Refuses to overwrite a pile that already has something in it
     * unless told to.
     */
    adoptScan: function (rows, opts) {
      var o = opts || {};
      var kept = [], skipped = [];
      /* There are no words here. Words typed on the phone come as their
       * candidate, which goes to the phone first (seedAdopt): it asks for the
       * replace and sets the old seed's counters aside — as cashu.me does,
       * rather than carrying them into the new seed, where a counter of 900 put
       * the new seed's first proofs past the gap any restore looks across — and
       * only then does anything here change. A No on the phone's Replace alert
       * rejects with nothing changed (audit W3). A candidate the
       * phone calls "same" is this wallet's own seed, adopted as a scan with no
       * words is. Every write after that is the phone's counters, then the
       * piles, in a promise. */
      var newSeed = false;
      if (o.words) return Promise.reject(new Error(WORDS_STAY + ' Enter the words on the phone to restore them.'));
      /* The counters the rows found, each past the last signature its scan proved (13-restore.js `finish`), and never
       * one whose slot belongs to another mint (`keysetHomesKnown`): a row that names one, from a mint listing another
       * mint's keyset, would move that mint's counter past what a restore from the words looks across (red team
       * 2026-11-12, hostile mint M1). `scanSeed` does not walk them; this is for any other row. Words typed on the
       * phone are adopted with these and no others: the phone raised every counter to the end the walk was served,
       * which a mint answering made-up signatures pushed to 19,000 (review R6). */
      var counted = /** @type {Object<string, number>} */ ({});
      var homes = keysetHomesKnown();
      /* With every row the scan saw, kept or not (`scanSeenRows`): a mint with nothing left there still used its
       * counters, and its next receive was refused (review N2). */
      /* (each row under the one name its mint is filed under, as `scanSeed` now names it; a row from before, or made elsewhere, in another
       * spelling would have written its pile where no screen reads it; one whose address is no mint's is not adopted) */
      rows = (rows || []).map(function (r) {
        if (!r || !r.url) return r;
        var cu = canonicalMint(String(r.url));
        if (mintUrlProblem(cu)) return Object.assign({}, r, { state: 'failed' });
        return cu === r.url ? r : Object.assign({}, r, { url: cu });
      });
      var given = (rows || []).map(function (r) { return r && r.url ? canonicalMint(String(r.url)) : ''; });
      var seenRows = scanSeenRows(o.candidate ? String(o.candidate) : null)
        .filter(function (r) { return given.indexOf(canonicalMint(String(r.url))) < 0; });
      (rows || []).concat(seenRows).forEach(function (r) {
        if (!r || r.state !== 'done') return;
        Object.keys(r.counters || {}).forEach(function (id) {
          var n = Number(r.counters[id]) || 0;
          if (!(n > 0) || !keysetWalkedAt(id, r.url, homes)) return;
          counted[id] = Math.max(Number(counted[id]) || 0, n);
        });
      });
      /* How far the walks proved each keyset is the mint's own (rows' `walkEnds`, kept only for proved walks): the only
       * reach the phone raises, so a mint's made-up answers never widen what the saved seed hands out (review X1). */
      var proven = /** @type {Object<string, number>} */ ({});
      (rows || []).concat(seenRows).forEach(function (r) {
        if (!r || r.state !== 'done' || !r.walkEnds) return;
        Object.keys(r.walkEnds).forEach(function (id) {
          var n = Number(r.walkEnds[id]) || 0;
          if (n > 0 && keysetWalkedAt(id, r.url, homes)) proven[id] = Math.max(Number(proven[id]) || 0, n);
        });
      });
      if (o.candidate) {
        return adoptCandidate(String(o.candidate), counted, proven, o.writeOff).then(function (replaced) {
          newSeed = replaced;
          return adopt();
        });
      }
      return Promise.resolve().then(adopt);

      function adopt() {
        // a seedAdopt whose answer was never seen: the old seed's proofs marked before any pile is overwritten
        settleReplacing();
        // the phone set the old counters aside; what is remembered is which seed this is
        if (newSeed) seedReplaced = 'phone:' + secretEpoch;
        /* The seed this restore put in place, still the seed: every later
         * adoption keeps everything already in a pile, as the one that replaced
         * it did. A mint that answered after the words were adopted was adopted
         * with overwrite and no words — the words were no longer different, so
         * its pile's proofs from the replaced seed read as rebuildable and were
         * dropped, recoverable only with the old words (MONEY.md §6, now fixed).
         * Kept in memory for the session, which is as long as a
         * scan can still be answering, and a rescan of failed mints is covered
         * too. What it may keep by mistake is a spent proof, which the next
         * reconcile removes. */
        /* The seed is named by secretEpoch, which moves whenever the seed
         * changes (an adopt, a wipe). The phone's counters are not read: it
         * keeps the higher of its own and what is sent. */
        var replacedHere = !!seedReplaced && seedReplaced === 'phone:' + secretEpoch;
        var c = {};
        var imported = importedSet();
        var spoken = spokenForSecrets();
        var keptUnits = [], skippedUnits = [];
        function sig(p) { return String(p.secret || '') + '|' + String(p.C || ''); }

        /* The stored-proof DLEQ check, which every other write of a pile runs
         * (checkIssued) and this one skipped (audit W7). scanSeed
         * checks what it found against the keys of the mint that restored it and
         * names the proofs that fail (dleqInvalid); those are reported, as a
         * stored proof's are, and kept. A row with no such list, not made by
         * scanSeed, is checked against the connected wallet when it is that
         * mint's; otherwise, as for any keyset not loaded, it is skipped. */
        function auditRestored(r, list) {
          if (!list.length) return;
          if (Array.isArray(r.dleqInvalid)) {
            var bad = {};
            r.dleqInvalid.forEach(function (s) { bad[s] = 1; });
            var failing = list.filter(function (p) { return bad[p.secret] && dleqSeen[String(p.secret)] !== '!' + String(p.C); });
            failing.forEach(function (p) { dleqSeen[String(p.secret)] = '!' + String(p.C); });
            if (failing.length) reportInvalidDleq(r.host || hostOf(r.url), failing.length, 'restore');
            return;
          }
          if (wallet && canonicalMint(r.url) === mintOf(wallet)) checkIssued(list, 'restore', wallet);
        }

        /* One pile: the sat pile, or one unit's. The same rules for each.
         * Returns what was written and the part of it that is new, or null when
         * the pile was left alone. */
        function adoptPile(key, found, partial, r, unit) {
          var existing = load(key, []);
          /* Only pieces of this pile's unit: a mint that answered a walk with another unit's pieces had them written
           * straight into this pile, with no unit check (neon HIGH-02). They are left at the mint, and said. Only a keyset
           * the mint's list names as another unit: one the list here does not name yet is kept, as the walk found it. */
          var setsU = r && r.url ? keysetsOf(r.url, null) : null;
          var wantU = unitOf(unit) || 'sat';
          var wrongU = setsU ? found.filter(function (p) {
            var their = p ? keysetUnit(r.url, p.id, null, setsU) : '';
            return !!their && their !== wantU;
          }) : [];
          if (wrongU.length) {
            var wrongS = Object.create(null);
            wrongU.forEach(function (p) { if (p && p.secret) wrongS[p.secret] = 1; });
            found = found.filter(function (p) { return p && !wrongS[p.secret]; });
            console.warn('[foxy] restore: ' + wrongU.length + ' piece(s) of another unit left out of the ' + (unit || 'sat') + ' pile at ' + hostOf(r.url));
          }
          if (existing.length && !o.overwrite && !o.merge) return null;
          /* What an overwrite may drop: only proofs these words can rebuild.
           * A partial scan may be missing some of those, and none of a replaced
           * seed's proofs can come back from new words — so in both cases
           * everything already here stays. Proofs are bearer money; a spent one
           * kept by mistake is removed by the next reconcile. */
          var keepAll = o.merge || newSeed || replacedHere || partial;
          var seen = {}, had = {};
          existing.forEach(function (p) { had[sig(p)] = 1; });
          // never what a payment, the quarantine or a sent token already holds
          var keep = found.filter(function (p) { return p && !spoken[p.secret]; });
          var fresh = keep.filter(function (p) { return !had[sig(p)]; });
          var added = sumProofs(fresh);
          keep.forEach(function (p) { seen[sig(p)] = 1; });
          existing.forEach(function (p) {
            if (seen[sig(p)]) return;
            if (keepAll || !seedDerived(p, imported)) { keep.push(p); seen[sig(p)] = 1; }
          });
          // a pile that does not land throws (W6); the scan can be adopted again
          mustSave(key, keep);
          auditRestored(r, fresh);
          return { list: keep, added: added };
        }

        /* Counters only move forward, and move for every keyset the scan saw
         * signed — even where each of those proofs has since been spent. They
         * were used; setting one lower (it used to be a plain assignment) made
         * the mint refuse the next swap, "outputs have already been signed".
         *
         * Written before any pile, and a write that fails throws with no pile
         * changed. They were written last, with the failure ignored: a pile
         * adopted over counters that never moved handed the next swap outputs
         * the mint had already signed (W6). */
        /* And never a counter whose slot belongs to another mint (`keysetHomesKnown`): a row that names one, from a
         * mint listing another mint's keyset, would move that mint's counter past what a restore from the words looks
         * across (red team 2026-11-12, hostile mint M1). `scanSeed` does not walk them; this is for any other row. */
        Object.keys(counted).forEach(function (id) { c[id] = counted[id]; });
        /* Where each walk really ended, kept per mint for the first "already signed" there (`walkEndJump`). */
        (rows || []).concat(seenRows).forEach(function (r) {
          if (!r || r.state !== 'done' || !r.walkEnds) return;
          Object.keys(r.walkEnds).forEach(function (id) {
            // (a row's walk ends are only the walks that proved their keyset: `ends`, above)
            if (keysetWalkedAt(id, r.url, homes)) walkEndKeep(r.url, id, Number(r.walkEnds[id]) || 0, Number(counted[id]) || 0, true);
          });
        });
        // the phone's counters move before any pile is written
        /* A take-back or a card payment the mint said was spent before it gave its outputs back (`unrestored`) whose money this
         * restore has just put in the pile: its record asked about now (`unrestoredAgain`), which finds the outputs held and writes
         * the entry the money is on, and finishes the card's row. Without it the money was in the balance on no entry. */
        /* (after this call, not in it: it holds the proofs' lock, which the recovery waits for) */
        return nativeAdvanceAll(c).then(writePiles).then(function (done) {
          setTimeout(function () { unrestoredAgain(); }, 0);
          return done;
        });

        function writePiles() {
          (rows || []).forEach(function (r) {
            if (r.state !== 'done') return;
            if (r.proofs && r.proofs.length) {
              var keep = adoptPile(K.proofs + '.' + r.url, r.proofs, r.partial, r, 'sat');
              if (keep) kept.push({ host: r.host, sats: sumProofs(keep.list), added: keep.added, partial: !!r.partial });
              else skipped.push(r.host);
            }
            // each other unit into its own pile, never the sat pile
            Object.keys(r.units || {}).sort().forEach(function (name) {
              var u = unitOf(name);
              var ur = r.units[name];
              if (!u || u === 'sat' || !r.url || !ur || !ur.proofs || !ur.proofs.length) return;
              var part = !!(r.partial || ur.partial);
              var keepU = adoptPile(proofKey(r.url, u), ur.proofs, part, r, u);
              if (keepU) keptUnits.push({ host: r.host, unit: u, amount: sumProofs(keepU.list), added: keepU.added, partial: part });
              else skippedUnits.push({ host: r.host, unit: u });
            });
          });
          /* Pieces with no proof, from a mint that says it proves its signatures: kept aside, out of the balance, and
           * said once, with what they come to (`_onSetAside`). */
          /* From every row the scan saw, as the counters are: a mint whose pieces all came with no proof shows 0 and
           * was not kept, and its pieces were lost (review N3). */
          var aside = [];
          (rows || []).concat(seenRows).forEach(function (r) {
            if (!r || r.state !== 'done' || !r.aside) return;
            Object.keys(r.aside).sort().forEach(function (name) {
              var u = unitOf(name) || 'sat';
              var got = setAsideKeep(r.url, u, r.aside[name]);
              if (got.added > 0 || got.left > 0) {
                aside.push({ host: r.host || hostOf(r.url), mint: canonicalMint(String(r.url || '')), unit: u, amount: got.added, left: got.left });
              }
            });
          });
          if (aside.length) {
            console.warn('[foxy] restore: set aside, out of the balance, pieces with no proof: '
              + aside.map(function (a) { return formatAmount(a.amount, a.unit) + ' at ' + a.host
                + (a.left ? ' (' + formatAmount(a.left, a.unit) + ' more did not fit, left at the mint)' : ''); }).join(', '));
            var told = aside.filter(function (a) { return a.amount > 0; });
            if (told.length && typeof FoxyWallet._onSetAside === 'function') {
              try { FoxyWallet._onSetAside(told); } catch (x) {}
            }
          }
          return { kept: kept, skipped: skipped, units: keptUnits, skippedUnits: skippedUnits, setAside: aside };
        }
      }
    },


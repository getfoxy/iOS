  /* ---- one price for every Foxy (Build 34) -----------------------------------------------------------------------
   *
   * Every Foxy, at every mint, sees Flash's price, so all Foxy users have one bitcoin price (the keeper's decisions of
   * 2026-12-11: first at Forge, the price Forge really uses, then everywhere). Flash's public GraphQL answers with no login,
   * over Tor like every other price source (FoxyBridge `price` with `source`).
   *
   *   MINT_PRICES     a mint (as `canonicalMint` writes it) whose price comes from somewhere else: none today. Every mint
   *                   with no entry takes Flash's (`EVERY_MINT`); an entry with source null would keep the market price.
   *   the round       Flash's price and the two it is checked against (mempool's onion and Kraken), asked together beside
   *                   the market walk (`rate`), never in front of it: at most once a minute, only while Foxy is open, and
   *                   from the moment a launch's balance is in (`flashAfterBalance`).
   *   the verdict     'ok': Flash is within 2% of the middle of the two (when they agree with each other within 2%) or of
   *                   either (when they do not, or only one answered); with neither, of the walk's market figure under 2
   *                   minutes old. 'off': further than that; the market price is shown with a warning line naming Flash
   *                   and a payment typed in dollars waits. 'unchecked': nothing to check against; Flash's price is used for
   *                   at most 10 minutes from its last 'ok' (after an 'off', not at all until an 'ok').
   *   a payment       typed in dollars (`agreedRate`): never waits for Flash. The last round's figure, under 75 s old, and one
   *                   market source asked fresh within 2% of it; no figure that young, the walk's two agreeing, as before.
   *   the swap guard  the market's young figure (`guardMarket`), never Flash's.
   *
   * Flash's answer is refused when it is not a sane figure (5,000 to 1,000,000 dollars a bitcoin, PriceRules natively and
   * `flashFigure` here) or its time is more than 10 minutes old, or 5 ahead, by this phone's clock.
   * docs/THREAT-MODEL.md §9, item 11. */
  // a mint whose price comes from elsewhere, and the name the warning line gives it (`priceWarning`): none today
  var MINT_PRICES = {};
  // every other mint, and a phone with none yet: Flash's price, named Flash in the warning line
  var EVERY_MINT = { source: 'flash', name: 'Flash' };
  var ONE_PRICE = {
    spread: 0.02,                // the two-source rule's 2%
    unchecked: 10 * 60000,       // Flash's price with no check, at most this long from its last check
    stale: 10 * 60000,           // Flash's own time, at most this old
    ahead: 5 * 60000,            // and at most this far ahead of this phone's clock
    every: 55000,                // a round at most once a minute (the market's own cache is a minute)
    held: 75000,                 // a payment: the last round's Flash figure, used with no wait while this young (a round a minute)
    market: 2 * 60000,           // the walk's market figure counts as a check while this young (M2), and is the swap guard's (M3)
    launch: 20000,               // the first round waits for the balance, or this long at most (L1)
    guardAge: 10 * 60000,        // the swap guard, while the market's price is shown: its figure at most this old (review 2, L1)
    guardMargin: 30000,          // a conversion asks a fresh price when the guard runs out within this (Flash's shown; L5)
    guardMarginMarket: 60000,    // and within this while the market's is shown
  };

  /** Where `url`'s price comes from ('flash'), or null for the market price. */
  function mintPriceSource(url) {
    var e = mintPriceEntry(url);
    return e && e.source ? e.source : null;
  }
  function mintPriceEntry(url) {
    var c = canonicalMint(String(url || ''));
    return Object.prototype.hasOwnProperty.call(MINT_PRICES, c) ? MINT_PRICES[c] : EVERY_MINT;
  }
  // the market's figure, while young enough to stand as a check (`ONE_PRICE.market`), or null
  function marketFresh(now) {
    var m = FoxyWallet._market;
    return m && saneUsd(m.n) && now - m.at < ONE_PRICE.market ? m.n : null;
  }
  // the phone's mint: the one connected, or before the connection is made the one it will connect to
  function priceMint() { return mintUrl || load(K.mint, '') || ''; }

  function near(a, b) { return a > 0 && b > 0 && Math.abs(a - b) / Math.min(a, b) <= ONE_PRICE.spread; }

  /* Flash's price against the check sources answered (each a number, or null where it did not answer). */
  function judgeFlash(flash, checks) {
    var got = (checks || []).filter(function (n) { return n > 0; });
    if (!got.length) return 'unchecked';
    if (got.length >= 2 && near(got[0], got[1])) return near(flash, (got[0] + got[1]) / 2) ? 'ok' : 'off';
    return got.some(function (n) { return near(flash, n); }) ? 'ok' : 'off';
  }

  function saneUsd(n) { return typeof n === 'number' && isFinite(n) && n >= 5000 && n <= 1000000; }
  // Flash's time (ms): not too old, not too far ahead
  function flashTimeOk(atMs, now) { return atMs > 0 && now - atMs <= ONE_PRICE.stale && atMs - now <= ONE_PRICE.ahead; }

  /* Flash's GraphQL answer as { usd, at (ms) }, or null: the browser's path, and the rules PriceRules.flash keeps natively.
   * btcSatPrice is US cents a sat, base / 10^offset; dollars a bitcoin are that x 10^6. */
  function flashFigure(j, now) {
    try {
      if (!j || typeof j !== 'object' || j.errors) return null;
      var rp = j.data && j.data.realtimePrice;
      var sp = rp && rp.btcSatPrice;
      if (!sp || rp.denominatorCurrency !== 'USD') return null;
      var base = sp.base, off = sp.offset, ts = rp.timestamp;
      if (typeof base !== 'number' || typeof off !== 'number' || typeof ts !== 'number') return null;
      if (!isFinite(base) || base <= 0 || Math.floor(base) !== base) return null;
      if (Math.floor(off) !== off || off < 0 || off > 20) return null;
      if (!isFinite(ts) || ts <= 0 || Math.floor(ts) !== ts) return null;
      return flashChecked(base / Math.pow(10, off) * 1e6, ts * 1000, now);
    } catch (e) { return null; }
  }
  // a figure and its time, as the phone hands them over ("<usd> <seconds>") or as read above, held to the same rules
  function flashChecked(usd, atMs, now) {
    var t = now || Date.now();
    if (!saneUsd(usd)) return null;
    if (!flashTimeOk(atMs, t)) return null;
    return { usd: usd, at: atMs };
  }
  function flashText(text, now) {
    // (review L3) plain decimals only: no hex, no exponent, no sign, no Infinity
    var parts = String(text == null ? '' : text).trim().split(/\s+/);
    if (parts.length !== 2 || !/^\d+(\.\d+)?$/.test(parts[0]) || !/^\d+$/.test(parts[1])) return null;
    var usd = Number(parts[0]), sec = Number(parts[1]);
    if (!isFinite(sec) || Math.floor(sec) !== sec) return null;
    return flashChecked(usd, sec * 1000, now);
  }

  /* One source asked on its own: resolves its figure (a number, or { usd, at } for Flash), or null when it did not
   * answer or its answer was refused. Never rejects. */
  function askPriceSource(source) {
    var mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy;
    var via = FoxyWallet.privacy ? FoxyWallet.privacy() : null;
    var bridged = !!(via && via.tor === 'up' && via.transport && via.transport !== 'direct');
    var read = function (text) {
      if (source === 'flash') return flashText(text);
      var n = Number(text);
      return saneUsd(n) ? n : null;
    };
    if (mh) {
      // a little past the native side's own limits (FoxyBridge `priceOne`): 10 s direct, 25 through a bridge
      var limit = bridged ? 28000 : 13000;
      return new Promise(function (done) {
        var id = 'p1' + Date.now() + Math.random().toString(36).slice(2, 7);
        var settled = false;
        var end = function (v) { if (settled) return; settled = true; delete FoxyWallet._scans[id]; done(v); };
        FoxyWallet._scans[id] = {
          ok: function (text) { var v = read(text); if (v == null) console.warn('[foxy] price: ' + source + '’s answer refused'); end(v); },
          no: function () { end(null); }
        };
        try { FoxyStore.post({ action: 'price', id: id, source: source }, { timeoutMs: limit }); } catch (e) { end(null); return; }
        setTimeout(function () { end(null); }, limit);
      });
    }
    // the browser: Flash and Kraken directly (where CORS lets them); an onion cannot be reached from here
    if (typeof fetch !== 'function') return Promise.resolve(null);
    if (source === 'flash') {
      return fetch('https://api.flashapp.me/graphql', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'query{realtimePrice{btcSatPrice{base offset} denominatorCurrency timestamp}}' }) })
        .then(function (r) { return r.json(); }).then(function (j) { return flashFigure(j); }, function () { return null; });
    }
    if (source === 'kraken') {
      return fetch('https://api.kraken.com/0/public/Ticker?pair=XBTUSD', { credentials: 'omit' }).then(function (r) { return r.json(); })
        .then(function (j) {
          var r = j && j.result, k = r && Object.keys(r)[0];
          var n = Number(k && r[k].c && r[k].c[0]);
          return saneUsd(n) ? n : null;
        }, function () { return null; });
    }
    return Promise.resolve(null);
  }

  /* What is known of Flash's price: { usd, at (Flash's time), got (asked), verdict, from (its last check, or the first
   * round with none) }, or null. Kept with the last price (K.rate's `flash`), so a launch has it before its first round. */
  FoxyWallet._flash = null;
  // the market price, as the walk last found it: { n, at }
  FoxyWallet._market = null;
  // where `_rate` came from: 'flash', or 'market'
  FoxyWallet._rateSrc = 'market';
  FoxyWallet._flashRun = null;
  FoxyWallet._flashRoundAt = 0;
  FoxyWallet._priceSources = MINT_PRICES;

  /** Where the phone's mint's price comes from: 'flash', or null for the market price. */
  FoxyWallet.priceSource = function (url) { return mintPriceSource(arguments.length ? url : priceMint()); };

  /* Flash's price, when it is the one to show now: checked within the last round, or unchecked for no more than 10
   * minutes from its last check. Null otherwise. */
  function flashToShow(now) {
    var f = FoxyWallet._flash;
    if (!f || !saneUsd(f.usd) || !(now - f.got < ONE_PRICE.unchecked) || !flashTimeOk(f.at, now)) return null;
    if (f.verdict === 'ok') return f.usd;
    if (f.verdict === 'unchecked' && f.from > 0 && now - f.from < ONE_PRICE.unchecked) {
      /* (review M2) the walk's own figure, young, is a check too: Flash more than 2% from it is not shown, and the
       * warning says so (`flashOffMarket`) */
      var m = marketFresh(now);
      return m != null && !near(f.usd, m) ? null : f.usd;
    }
    return null;
  }

  /* The price to show given the market's `m` (a number, or null): Flash's where the phone's mint takes it and it may be
   * shown, the market's otherwise. Says which in `_rateSrc`. A mint with no entry: `m`, exactly as before. */
  FoxyWallet._headline = function (m) {
    /* (review 2, M1) The source changes only with a figure to show: with none, the price shown stays as it was, and so
     * does its label, so Flash's figure is never left in `_rate` under the market's name. */
    if (!mintPriceSource(priceMint())) { if (m != null) FoxyWallet._rateSrc = 'market'; return m; }
    var f = flashToShow(Date.now());
    if (f != null) { FoxyWallet._rateSrc = 'flash'; return f; }
    if (m != null) FoxyWallet._rateSrc = 'market';
    return m;
  };

  /* The price as it now stands, put where every screen reads it and written down, with Flash's state beside it. */
  function settleHeadline() {
    var now = Date.now();
    var m = FoxyWallet._market && now - FoxyWallet._market.at < ONE_PRICE.unchecked ? FoxyWallet._market.n : null;
    var shown = FoxyWallet._headline(m);
    if (!saneUsd(shown)) { saveFlashState(); return; }
    if (shown !== FoxyWallet._rate) console.log('[foxy] price: ' + Math.round(shown) + ' (' + FoxyWallet._rateSrc + ')');
    FoxyWallet._rate = shown;
    FoxyWallet._rateAt = FoxyWallet._rateSrc === 'flash' ? Math.max(FoxyWallet._flash.got, FoxyWallet._rateAt || 0) : (FoxyWallet._market ? FoxyWallet._market.at : now);
    saveFlashState();
  }
  function saveFlashState() {
    try {
      if (!(Number(FoxyWallet._rate) > 0) || !(FoxyWallet._rateAt > 0)) return;
      // a mint with no entry, and nothing of Flash's held: as before
      if (!mintPriceSource(priceMint()) && !FoxyWallet._flash) { save(K.rate, { rate: FoxyWallet._rate, at: FoxyWallet._rateAt }); return; }
      save(K.rate, { rate: FoxyWallet._rate, at: FoxyWallet._rateAt, src: FoxyWallet._rateSrc, flash: FoxyWallet._flash || undefined });
    } catch (e) {}
  }
  FoxyWallet._saveRate = saveFlashState;

  /* A verdict on a Flash figure, written into `_flash`. `from` moves on a check either way: 'ok' starts the ten minutes an
   * unchecked price may stand, 'off' ends them; an unchecked round keeps the last check's, or starts them. */
  function noteFlash(fig, verdict, now) {
    var before = FoxyWallet._flash;
    /* (review M1) Only an 'ok' reopens the ten minutes. After 'off', an unchecked round keeps them shut; an unchecked round
     * keeps the last check's; only a phone that has never judged Flash starts them at its first unchecked round. */
    var from = verdict === 'ok' ? now
      : verdict === 'off' ? 0
      : (before ? (before.verdict === 'off' ? 0 : before.from) : now);
    FoxyWallet._flash = { usd: fig.usd, at: fig.at, got: now, verdict: verdict, from: from };
    if (verdict === 'off') console.warn('[foxy] price: Flash’s ' + Math.round(fig.usd) + ' is more than 2% from the market; the market’s is shown');
  }

  /* The round: Flash and its two checks, asked together, beside the market walk. Resolves `_flash` when done. One at a
   * time; at most once a minute unless `fresh`. Nothing for a mint with no entry. */
  FoxyWallet._flashRound = function (opts) {
    if (!mintPriceSource(priceMint())) return Promise.resolve(null);
    if (FoxyWallet._flashRun) return FoxyWallet._flashRun;
    /* (review L1) Not beside a launch's first mint requests: the first round waits until the balance is in
     * (`flashAfterBalance`, the app's refreshBalance), or `ONE_PRICE.launch` at most. */
    if (!FoxyWallet._flashOpen) {
      if (!FoxyWallet._flashOpenT) FoxyWallet._flashOpenT = setTimeout(function () { FoxyWallet.flashAfterBalance(); }, ONE_PRICE.launch);
      return Promise.resolve(FoxyWallet._flash);
    }
    var now = Date.now();
    if (!(opts && opts.fresh) && now - FoxyWallet._flashRoundAt < ONE_PRICE.every) return Promise.resolve(FoxyWallet._flash);
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return Promise.resolve(FoxyWallet._flash);
    try { assertRoute(); } catch (e) { return Promise.resolve(FoxyWallet._flash); }
    FoxyWallet._flashRoundAt = now;
    var run = Promise.all([askPriceSource('flash'), askPriceSource('mempool'), askPriceSource('kraken')]).then(function (got) {
      var fig = got[0];
      var at = Date.now();
      if (!fig) { console.warn('[foxy] price: Flash’s did not come; the last stands as it was'); settleHeadline(); return FoxyWallet._flash; }
      // a market figure from this round where the walk has none this minute (shown when Flash is off)
      var checks = [got[1], got[2]].filter(function (n) { return n > 0; });
      /* (audit 2026-12-11 M9) Not where the two checks disagree: one lying source would set the figure a swap rate is judged
       * by (`guardMarket`). The walk's own rule, two that agree, decides it then; with none, a conversion waits. */
      var split = checks.length === 2 && !near(checks[0], checks[1]);
      if (checks.length && !split && !(FoxyWallet._market && at - FoxyWallet._market.at < 60000)) {
        FoxyWallet._market = { n: checks.length === 2 && near(checks[0], checks[1]) ? (checks[0] + checks[1]) / 2 : checks[0], at: at };
      }
      // (review M2) with neither of its own checks, the walk's young market figure is the check
      var against = checks.length ? [got[1], got[2]] : [marketFresh(at)];
      noteFlash(fig, judgeFlash(fig.usd, against), at);
      settleHeadline();
      return FoxyWallet._flash;
    });
    FoxyWallet._flashRun = run;
    var clear = function () { if (FoxyWallet._flashRun === run) FoxyWallet._flashRun = null; };
    run.then(clear, clear);
    return run;
  };

  /** The warning line's case: 'off' while Flash's latest price is more than 2% from the market's at a mint that takes it
   * (its round's checks said so, or, unchecked, the walk's young figure does), '' otherwise. */
  FoxyWallet.priceWarning = function () {
    if (!mintPriceSource(priceMint())) return '';
    var f = FoxyWallet._flash, now = Date.now();
    if (!f || !(now - f.got < ONE_PRICE.unchecked)) return '';
    if (f.verdict === 'off') return 'off';
    var m = marketFresh(now);
    return f.verdict === 'unchecked' && m != null && !near(f.usd, m) ? 'off' : '';
  };

  /** (review M3) The market price a mint's swap rate is judged by, never Flash's. While the price shown is Flash's (every
   * mint takes it now), the walk's young market figure (`ONE_PRICE.market`), or null (no spread known, so an automatic
   * conversion waits). While the price shown is the market's (Flash's not had yet, or off), the market's figure up to
   * `ONE_PRICE.guardAge` old (review 2, L1): the price shown, which is the market's under that label (review 2, M1), else
   * the walk's own figure; older, a saved launch price included, none, and a conversion waits. */
  FoxyWallet.guardMarket = function () { return guardAt(Date.now(), 0); };
  /* The guard as it will stand `margin` ms from `now`: a figure that runs out within that margin is none. */
  function guardAt(now, margin) {
    var later = now + margin;
    if (FoxyWallet._rateSrc === 'flash') return marketFresh(later);
    var r = Number(FoxyWallet._rate), at = Number(FoxyWallet._rateAt) || 0;
    if (saneUsd(r) && at > 0 && later - at < ONE_PRICE.guardAge && at - now < ONE_PRICE.ahead) return r;
    var m = FoxyWallet._market;
    return m && saneUsd(m.n) && later - m.at < ONE_PRICE.guardAge ? m.n : null;
  }
  /** (third look, L5) Whether the guard will still stand once a quote is back: a conversion asks a fresh price first when
   * its guard figure would run out within `ONE_PRICE.guardMargin` (Flash's shown: over 90 s old of its 2 minutes; the
   * market's shown: over 9 of its 10 minutes), so the guard read at the quote is not gone and no try is spent on it. */
  FoxyWallet.guardHolds = function () {
    var margin = FoxyWallet._rateSrc === 'flash' ? ONE_PRICE.guardMargin : ONE_PRICE.guardMarginMarket;
    return guardAt(Date.now(), margin) != null;
  };

  /** The name of whose price is shown in place of the market's, for the warning line ('Flash'); '' at a mint the table
   * gives the market price. */
  FoxyWallet.priceMintName = function () {
    var e = mintPriceEntry(priceMint());
    return e ? e.name : '';
  };

  /** (review L1) The balance is in: Flash's first round may go now (and from here on beside each market walk). */
  FoxyWallet.flashAfterBalance = function () {
    clearTimeout(FoxyWallet._flashOpenT);
    FoxyWallet._flashOpenT = null;
    if (FoxyWallet._flashOpen) return;
    FoxyWallet._flashOpen = true;
    FoxyWallet._flashRound();
  };
  FoxyWallet._flashOpen = false;
  FoxyWallet._flashOpenT = null;

  /* A payment typed in dollars at a mint that takes Flash's price (`agreedRate`), never waiting for Flash (review M4).
   *
   * The last round's Flash figure, while it is under `ONE_PRICE.held` old, checked against mempool and Kraken asked
   * fresh: Flash's price as soon as one of them is within 2% of it; refused (the payment waits) when those that answered
   * are all further. Neither answering: the walk's two agreeing sources, which Flash must be within 2% of.
   * No figure that young: the two-market rule as before (the walk's agreed price), and a round beside it for next time.
   * So a payment here waits for the first market source that agrees, where another mint waits for two. */
  FoxyWallet._agreedOnePrice = function () {
    try { assertRoute(); } catch (e) { return Promise.reject(e); }
    var now = Date.now();
    var f = FoxyWallet._flash;
    var held = f && saneUsd(f.usd) && now - f.got < ONE_PRICE.held && flashTimeOk(f.at, now) ? { usd: f.usd, at: f.at } : null;
    var walkAgreed = function () {
      return FoxyWallet._rateFetch(true).then(function () { return FoxyWallet._market ? FoxyWallet._market.n : null; });
    };
    if (!held) {
      console.log('[foxy] price: no Flash figure from the last minute; the market\u2019s two agreeing, as before');
      if (FoxyWallet._flashOpen) FoxyWallet._flashRound();
      return walkAgreed();
    }
    // held, from here on (a name the closures below keep as it is)
    var hf = /** @type {{ usd: number, at: number }} */ (held);
    var checked = function (verdict) {
      var g = FoxyWallet._flash;
      if (verdict === 'ok') {
        if (g && g.usd === hf.usd) { g.verdict = 'ok'; g.from = Date.now(); } else noteFlash(hf, 'ok', Date.now());
      } else noteFlash(hf, 'off', Date.now());
      settleHeadline();
    };
    return new Promise(function (ok, no) {
      var done = false, left = 2;
      /** @type {Array<number>} */
      var seen = [];
      var finish = function (fn, v) { if (!done) { done = true; fn(v); } };
      ['mempool', 'kraken'].forEach(function (s) {
        askPriceSource(s).then(function (n) {
          left -= 1;
          if (done) return;
          var v = Number(n) || 0;
          if (v > 0) seen.push(v);
          if (v > 0 && near(hf.usd, v)) {
            checked('ok');
            console.log('[foxy] price: Flash\u2019s (' + Math.round((Date.now() - f.got) / 1000) + ' s old) and ' + s + '\u2019s agree');
            return finish(ok, hf.usd);
          }
          if (left > 0) return;
          if (seen.length) { checked('off'); return finish(no, offError()); }
          walkAgreed().then(function (m) {
            if (near(hf.usd, Number(m))) { checked('ok'); return finish(ok, hf.usd); }
            checked('off');
            finish(no, offError());
          }, function (e) { finish(no, e); });
        });
      });
    });
  };
  function offError() {
    var e = /** @type {any} */ (new Error(FoxyWallet.priceMintName() + '\u2019s price is over 2% from the market. Try again in a minute.'));
    e.priceOff = true;
    return e;
  }

  // (tests) the rules alone
  FoxyWallet._onePrice = { judge: judgeFlash, figure: flashFigure, text: flashText, source: mintPriceSource, rules: ONE_PRICE };

  /* Flash's state back off the disk with the last price (99-proof-lock-and-export.js `lastPriceBack` restores the price
   * itself). A record that does not read as one is dropped. */
  function flashBack() {
    try {
      var kept = load(K.rate, null);
      /* (re-review R3) a price saved as Flash's keeps that label even when its Flash part does not read: never the market's
       * name on Flash's figure, so never the swap guard */
      if (kept && kept.src === 'flash') FoxyWallet._rateSrc = 'flash';
      var f = kept && kept.flash;
      if (!f || typeof f !== 'object' || !saneUsd(Number(f.usd))) return;
      if (['ok', 'off', 'unchecked'].indexOf(f.verdict) < 0) return;
      FoxyWallet._flash = { usd: Number(f.usd), at: Number(f.at) || 0, got: Number(f.got) || 0, verdict: f.verdict, from: Number(f.from) || 0 };
      if (kept.src === 'flash') FoxyWallet._rateSrc = 'flash';
    } catch (e) {}
  }
  flashBack();

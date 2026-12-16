  /* ---- Bitcoin block headers: the clock of a Foxy card (software 1.15 and on) --------------
   *
   * A card has no clock of its own, and since software 1.15 nobody tells it the time under a
   * signature. Its time is the time written in the newest Bitcoin block header it has been shown
   * (SET_HEADER), and it believes a header for what the header would have cost to make, not for who
   * brings it: it hashes the 80 bytes twice and the hash, read as a number, must be at or under the
   * target the header's own `bits` name, which is the work of ten minutes of the whole network; the
   * target must be no easier than the floor built into the card, nor easier than four times the
   * target of the hardest header it has taken. Nobody can show it a block from tomorrow, because
   * nobody has tomorrow's work, so a phone, a till and a stranger's reader all carry its clock
   * forward the same way and none of them is trusted for it (docs/CARD.md, "The time").
   *
   * This phone's part is to bring the card the newest header it can get. It asks four block explorers at once: mempool.space
   * and Blockstream each at its onion address (no exit can turn an onion away, and neither learns where this phone is) and
   * each by its ordinary name through a Tor exit, every one on a circuit of its own, and takes the first answer that passes what
   * is checked below. A source gets eight seconds in all, and one that answers 429 (too many) is left alone for five minutes.
   * A header fetched in the last ten minutes is kept and reused. A tap uses what is kept and never waits for the fetch
   * (`cardClock`, 08a-flashcard.js): the fetch happens when Tor comes up, when the app comes back to the front, when a card is
   * tapped, when a DEPOSIT's invoice goes up and its money comes in (`headerWarm`), and every ten minutes while a card or the
   * till is on screen (26u-header-warm.js), if the one kept is older than ten minutes and the phone is online, and never more
   * than once a minute after a failure. There is no timer here: nothing runs that has to be stopped.
   *
   * What is checked before a header is believed:
   *   - it is 80 bytes of hex, and it is the block the source named as its tip (the hash of the
   *     header is the hash it was asked for: a source cannot hand over another block);
   *   - its hash is at or under its own target: the work is real, whoever sent it;
   *   - its target is no easier than the card's own floor (`HEADER_FLOOR_BITS`, the card's FLOOR_BITS): a header any card
   *     would refuse is never kept, so one source cannot hand over a cheap header dated ahead that every honest one after it
   *     is then "older" than;
   *   - its time is at most two hours ahead of this phone's clock (a reader MUST NOT give a card a header more than two hours
   *     ahead, the network's own rule) and at most three hours behind it, so a source that is stale, or a phone whose clock
   *     is wrong, is not taken for the network's time;
   *   - the first source to pass these is taken; the log names the others that gave nothing, and why.
   * Whatever else the card thinks of it is the card's to say: its floor rises with the network, in the card's software, and
   * a card that refuses the header kept here (6A93, 6A80) has it dropped (`headerDrop`), so the next fetch starts clean.
   *
   * The phone's clock is the middle of the three hours above, and it is the time the card is told
   * as a note (TELL_TIME), which the card writes into its receipts and its log and trusts for
   * nothing. Foxy's native side gives the page no view of the network's time to check that clock
   * against (Tor will not use a consensus that is not current by its own clock, so a clock hours out
   * tends not to get a route at all, and that is all it says), so the device clock stands alone. */
  var CARD_HEADER = 'foxy.flashcard.header';
  /* The two sources, by their onion addresses, which the explorers publish as their Onion-Location. Both speak the
   * explorer API of Esplora, the one that answers `/api/blocks/tip/hash` with the tip's hash and
   * `/api/block/<hash>/header` with the 80 bytes of its header as hex. */
  var HEADER_SOURCES = [
    { name: 'mempool.space', url: 'http://mempoolhqx4isw62xs7abwphsq7ldayuidyx2v2oethdhhj6mlo2r6ad.onion' },
    { name: 'blockstream.info', url: 'http://explorerzydxu5ecjrkwceayqybizmpjjznk5izmitf2modhcusuqlid.onion' },
  ];
  /* The same two by their ordinary addresses, asked through a Tor exit only when neither onion answered: a fresh
   * Tor can take longer to reach an onion service than the ask allows, and the price feed's walk found the same
   * (its onion first, then the clearnet). The header is public and the card checks its work itself, so where it
   * came from changes nothing about trust; an exit learns that this phone asked for the newest block, as it does
   * for the price. */
  // how long the onions have before the exits are asked too (`headerFetch`, ONC-M1)
  var HEADER_EXIT_AFTER_MS = 4000;
  var HEADER_SOURCES_EXIT = [
    { name: 'mempool.space (exit)', url: 'https://mempool.space' },
    { name: 'blockstream.info (exit)', url: 'https://blockstream.info' },
  ];
  // a kept header is refreshed when it is older than this (when it was fetched, not when its block was made)
  var HEADER_FRESH_MS = 10 * 60 * 1000;   // a block comes about every ten minutes: one kept this long is reused
  // and not asked for again sooner than this after a try that kept nothing
  var HEADER_RETRY_MS = 60 * 1000;
  // how far a header's time may be behind this phone's clock, and ahead of it, in seconds
  var HEADER_SKEW = 3 * 3600;
  var HEADER_AHEAD = 2 * 3600;
  /* The least work a header must show: the card's own floor (FLOOR_BITS, a quarter of a block's work at height 971,100), the same on
   * every card of 1.15 and on. The suites mine their headers at a cheap difficulty and set their own floor (`_headerFloorBits`), which a
   * page in the app never reads. */
  var HEADER_FLOOR_BITS = 0x17087BC0;
  function headerFloor() {
    var test = (typeof window !== 'undefined' && window.__foxyTestHooks === true) ? Number(FoxyWallet._headerFloorBits) >>> 0 : 0;
    return headerTarget(test || HEADER_FLOOR_BITS);
  }
  // one source, all its requests together: it is an onion, so a cold circuit is seconds of work, and no more than this is waited for
  var HEADER_ASK_MS = 8000;
  // a source that answered 429 (too many requests) is not asked again for this long
  var HEADER_SKIP_MS = 5 * 60 * 1000;
  var headerSkipped = {};

  /* The target a header's `bits` name (the card's `targetOf`), as 64 hex digits: the three-byte mantissa placed
   * `exponent` bytes up from the bottom of 32. `bits` is the header's four bytes read little-endian, so the exponent
   * is the top byte. null for a difficulty no header could carry: a size of 0 or past 32, or a mantissa with its top
   * bit set (a negative target). */
  function headerTarget(bits) {
    var b = Number(bits) >>> 0, exp = b >>> 24, man = b & 0xffffff;
    if (exp < 1 || exp > 32 || (man & 0x800000)) return null;
    var out = [];
    for (var i = 0; i < 32; i++) out.push(0);
    var parts = [(man >>> 16) & 255, (man >>> 8) & 255, man & 255];
    for (var k = 0; k < 3; k++) {
      var at = 32 - exp + k;
      if (at < 32) out[at] = parts[k];
    }
    return hexOf(out);
  }

  /* An 80-byte header, read. Throws when it is not one. `hash` is the block's hash as Bitcoin shows it (the double
   * SHA-256 of the 80 bytes, turned round); `worked`: that hash is at or under the target its own bits name, which is
   * all the work there is to see. `bitsHex` is the four bytes as the header carries them. */
  function headerParse(hex) {
    var h = String(hex === undefined || hex === null ? '' : hex).trim().toLowerCase();
    if (!/^[0-9a-f]{160}$/.test(h)) throw new Error('That is not a block header: it is not 80 bytes.');
    var bytes = Array.prototype.slice.call(bytesOfHex(h));
    var u32 = function (at) { return (bytes[at] + bytes[at + 1] * 256 + bytes[at + 2] * 65536 + bytes[at + 3] * 16777216); };
    var shown = sha256(sha256(bytes)).reverse();
    var hash = hexOf(shown);
    var bits = u32(72);
    var target = headerTarget(bits);
    return { hex: h, version: u32(0), time: u32(68), bits: bits, bitsHex: h.substr(144, 8), nonce: u32(76), hash: hash,
             prev: hexOf(bytes.slice(4, 36).reverse()), target: target || '', worked: !!target && hash <= target };
  }

  /* A block hash for a line of text: as Bitcoin shows it, it begins with as many zeros as the network's work asks for
   * (eighteen or more of them, now) so the first eight digits of every hash are the same. The eight after the zeros are
   * what tells one block from another. '' where there is no hash. */
  function headerShort(hash) {
    var h = String(hash || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(h) || /^0+$/.test(h)) return '';
    return h.replace(/^0+/, '').slice(0, 8);
  }

  /* The last few blocks this phone has fetched, by hash: their heights and times, for a card whose clock is at a block
   * this phone fetched before the one it keeps now ("Block #…" on its screen). Twenty are kept; nothing is decided by them. */
  var CARD_HEIGHTS = 'foxy.flashcard.heights';
  function headerRemember(hash, height, time) {
    if (!(height > 0)) return;
    var list = load(CARD_HEIGHTS, []);
    if (!Array.isArray(list)) list = [];
    list = list.filter(function (x) { return x && x.hash !== hash; });
    list.unshift({ hash: hash, height: height, time: time });
    save(CARD_HEIGHTS, list.slice(0, 20));
  }
  /* The height of a block this phone has fetched, by its hash: 0 for one it has not. */
  function headerHeightOf(hash) {
    var kept = headerKept();
    if (kept && kept.hash === hash && kept.height > 0) return kept.height;
    var list = load(CARD_HEIGHTS, []);
    var found = Array.isArray(list) ? list.filter(function (x) { return x && x.hash === hash; })[0] : null;
    return (found && found.height > 0) ? found.height : 0;
  }

  /* What this phone has kept: { hex, time, hash, bits, at, height } (`at`: when it was fetched, in ms; `height` as the source
   * said it, 0 when none did), or null. It is read again
   * from its 80 bytes, and what is stored beside them is not believed. */
  function headerKept() {
    var rec = load(CARD_HEADER, null);
    if (!rec || typeof rec !== 'object' || typeof rec.hex !== 'string') return null;
    var at = Number(rec.at) || 0;
    try {
      var h = headerParse(rec.hex);
      // (one kept before the floor was checked, by a Foxy of before: as none)
      if (!h.worked || h.target > headerFloor()) return null;
      return { hex: h.hex, time: h.time, hash: h.hash, bits: h.bits, at: at, height: Number(rec.height) || 0 };
    } catch (e) { return null; }
  }

  /* Whether a header read off the wire is one to believe at `nowSec` (this phone's clock, in seconds): '' if so,
   * and otherwise what is wrong with it, in words for the log. */
  function headerProblem(h, nowSec) {
    if (!h.target) return 'its difficulty is one no block carries';
    if (!h.worked) return 'its hash is over the target its own difficulty names';
    if (h.target > headerFloor()) return 'its difficulty is under the least work a card takes';
    if (h.time - nowSec > HEADER_AHEAD) return 'its time is more than two hours ahead of this phone’s clock';
    if (nowSec - h.time > HEADER_SKEW) return 'its time is more than three hours behind this phone’s clock';
    return '';
  }

  /* The kept header let go, where it is still the one `hash` names: a card refused it (6A93: under its floor, or under a quarter of
   * the hardest it has taken; 6A80: a difficulty no block carries). The next fetch starts with nothing kept, so a newer header is
   * not "older than the one kept", and is not held back by the minute's rest. */
  function headerDrop(hash, why) {
    var rec = load(CARD_HEADER, null);
    if (!rec || typeof rec !== 'object') return false;
    var keptHash = '';
    try { keptHash = headerParse(rec.hex).hash; } catch (e) { keptHash = ''; }
    // (a newer header fetched since the card was asked: that one stands)
    if (hash && keptHash && keptHash !== hash) return false;
    try { FoxyStore.removeItem(CARD_HEADER); } catch (e2) { return false; }
    headerTried = 0;
    console.warn('[foxy] card clock: the block ' + headerShort(hash || keptHash) + ' is let go, ' + (why || 'a card refused it') + '; the next fetch starts clean');
    return true;
  }

  // a promise that gives up, and lets go of its timer whichever way it ends
  function headerWithin(promise, ms, label, whole) {
    return new Promise(function (ok, no) {
      var timer = setTimeout(function () { no(new Error(label + ' did not answer within ' + Math.round((whole || ms) / 1000) + 's.')); }, ms);
      Promise.resolve(promise).then(function (v) { clearTimeout(timer); ok(v); }, function (e) { clearTimeout(timer); no(e); });
    });
  }

  // an answer's text as a bare string: trimmed, and out of the quotes a source that answers JSON puts round it
  function headerText(body) {
    return String(body === undefined || body === null ? '' : body).trim().replace(/^"([^"]*)"$/, '$1').trim();
  }

  /* One source's tip and its header, on the circuit `label` (all its requests ride it). Rejects with why not.
   * Two rounds over Tor, not three: the tip's hash, then its header and its height together. Each round to an onion is seconds
   * (a phone's log, 2026-11-06: three in series took 10.3 s), and the height waited on the header for nothing. */
  /* `tipped`: told once this source has named its tip, so the fetch can hold the exits back while the header comes
   * (`headerFetch`).
   *
   * Never asked again on a 429 (`foxyKeepCircuit`): the lower layer's one more asking, on another circuit 300 to 500 ms on,
   * went out after the tip was already known, and was turned away again (a phone's log, 2026-11-28: the onion that says
   * 429 said it to every second asking). A 429 here is the answer: the source is left alone five minutes. And bounded:
   * past its time, what it still has out is stopped (`headerStop`), not left to the phone's minute or a trip away. */
  function headerAsk(source, label, live, tipped) {
    var ask = Number(FoxyWallet._headerAskMs) || HEADER_ASK_MS;
    var until = Date.now() + ask;
    var get = function (path) {
      return headerWithin(FoxyWallet.nativeRequest({ endpoint: source.url + path, method: 'GET', foxyText: true, foxyCircuit: label,
                                                     foxyKeepCircuit: true }),
                          Math.max(1, until - Date.now()), source.name, ask).then(null, function (e) {
        if (/did not answer within/.test(String((e && e.message) || ''))) headerStop(label);
        throw e;
      });
    };
    return Promise.resolve().then(function () { return get('/api/blocks/tip/hash'); }).then(function (text) {
      var tip = headerText(text).toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(tip)) throw new Error('what it called the tip is not a block hash');
      // another source has answered already: no second round is made
      if (live && !live()) throw new Error('another source answered first');
      if (tipped) tipped();
      /* Its height, for the screen alone ("Block #…"): a header does not carry it, the source says it, and nothing is
       * decided by it. A source that will not say it leaves it 0. Asked beside the header, and its failure fails nothing. */
      var height = get('/api/blocks/tip/height').then(function (h) {
        var n = parseInt(headerText(h), 10);
        return (n > 0 && n < 100000000) ? n : 0;
      }, function () { return 0; });
      return get('/api/block/' + tip + '/header').then(function (body) {
        var header = headerParse(headerText(body));
        if (header.hash !== tip) throw new Error('the header it gave is not the block it named');
        return height.then(function (n) { return { source: source.name, tip: tip, header: header, height: n }; });
      });
    });
  }

  /* What a source still has out on circuit `label`, stopped at the phone (`mintStop`): a source beaten by another, or past
   * its time. Its answer would be read by nobody, and a clearnet one left out was seen to sit 150 s, and 40 minutes across
   * a trip away (a phone's log, 2026-11-28). Only questions (GETs) are ever stopped there. Silent, and nothing waits on it. */
  function headerStop(label) {
    if (!label || !bridged()) return;
    try { bridgeAsk('mintStop', { circuit: String(label) }, 5000).then(null, function () {}); } catch (e) {}
  }

  var headerFlight = null;    // the fetch in hand, shared by whoever asks while it runs
  var headerTried = 0;        // when the last one began

  /* Ask both sources and decide. Resolves { kept, fetched, why }: `kept` what this phone has now, `fetched` whether
   * it changed (a header newer than the one before, or the same one seen again), `why` in words. Never rejects. */
  function headerFetch() {
    var began = Date.now();
    var nowSec = function () { return Math.floor(Date.now() / 1000); };
    var notes = [];
    var say = function (words) { console.log('[foxy] card clock: ' + words + ' (' + (Date.now() - began) + ' ms)'); };
    var sources = HEADER_SOURCES.concat(HEADER_SOURCES_EXIT).filter(function (src) {
      var until = headerSkipped[src.name] || 0;
      if (until > Date.now()) { notes.push(src.name + ': left alone, it said too many requests a moment ago'); return false; }
      return true;
    });
    /* The onions at once, each on a circuit of its own: the first that gives a header this phone can use is the answer. The
     * ordinary addresses through a Tor exit only when no onion has answered in HEADER_EXIT_AFTER_MS, as their own note says:
     * asked with the onions, every fetch told two clearnet sites this phone wanted the newest block (red team 2026-11-22,
     * ONC-M1). All onions out of the running ask the exits at once. */
    var exitAfter = (typeof window !== 'undefined' && window.__foxyTestHooks === true && FoxyWallet._headerExitAfterMs != null)
      ? Number(FoxyWallet._headerExitAfterMs) || 0 : HEADER_EXIT_AFTER_MS;
    var first = new Promise(function (done) {
      var open = sources.length, over = false;
      var live = function () { return !over; };
      if (!open) { done(null); return; }
      var exits = sources.filter(function (src) { return HEADER_SOURCES_EXIT.indexOf(src) >= 0; });
      var onions = sources.filter(function (src) { return exits.indexOf(src) < 0; });
      var exitsAsked = false, onionsOpen = onions.length, exitT = null;
      /* The circuit each source asked on, by name, so the ones beaten are stopped (`headerStop`); and the onions that have
       * named their tip and are fetching its header (`tipping`): while one is, the exits are not asked, since the header is
       * one round away. They were, at four seconds, on every wake whose onion was a little slower than that (2026-11-28). */
      var labels = {}, tippedBy = {}, tipping = 0, exitDue = Date.now() + exitAfter;
      var askExits = function () {
        if (exitsAsked || over) return;
        exitsAsked = true;
        if (exitT) { clearTimeout(exitT); exitT = null; }
        exits.forEach(ask);
      };
      // the exits at their time, unless an onion is fetching its header then; at once when none is left that could
      var exitsLater = function () {
        if (exitsAsked || over || !exits.length || tipping > 0) return;
        if (exitT) clearTimeout(exitT);
        exitT = setTimeout(function () { exitT = null; if (!tipping) askExits(); }, Math.max(0, exitDue - Date.now()));
      };
      var out = function (src) {
        open -= 1;
        if (HEADER_SOURCES_EXIT.indexOf(src) < 0) {
          onionsOpen -= 1;
          if (tippedBy[src.name]) { tippedBy[src.name] = false; tipping -= 1; }
          if (!onionsOpen) askExits(); else exitsLater();
        }
        if (!open && !over) { over = true; if (exitT) clearTimeout(exitT); done(null); }
      };
      var ask = function (src) {
        var label = newCircuitLabel();
        labels[src.name] = label;
        var isOnion = onions.indexOf(src) >= 0;
        var tipped = function () {
          if (!isOnion || over || tippedBy[src.name]) return;
          tippedBy[src.name] = true;
          tipping += 1;
          if (exitT) { clearTimeout(exitT); exitT = null; }
        };
        headerAsk(src, label, live, tipped).then(function (got) {
          var problem = headerProblem(got.header, nowSec());
          if (problem) { notes.push(src.name + ': ' + problem); out(src); return; }
          if (over) return;
          over = true;
          if (exitT) { clearTimeout(exitT); exitT = null; }
          // the others are let go: whatever they still have out, at the phone too
          Object.keys(labels).forEach(function (name) { if (name !== src.name) headerStop(labels[name]); });
          done(got);
        }, function (e) {
          var why = String((e && e.message) || e);
          if (/another source answered first/.test(why)) { out(src); return; }
          if (Number(e && e.status) === 429 || /\b429\b|turning requests away/.test(why)) headerSkipped[src.name] = Date.now() + HEADER_SKIP_MS;
          notes.push(src.name + ': ' + why);
          out(src);
        });
      };
      onions.forEach(ask);
      if (!onions.length || exitAfter <= 0) askExits();
      else exitsLater();
    });
    return first.then(function (got) {
      // (Build 32) the beta reports' `clock.header`: from the first source asked to a header in hand, or none from any
      diagStep('clock.header', began, got ? 'ok' : 'failed');
      var before = headerKept();
      if (!got) {
        say('no block header could be used: ' + notes.join('; '));
        return { kept: before, fetched: false, why: 'none' };
      }
      var chosen = got.header;
      if (before && before.time > chosen.time) {
        say('the block ' + headerShort(chosen.hash) + ' is older than the one kept, ' + headerShort(before.hash) + '; the one kept stands');
        return { kept: before, fetched: false, why: 'older' };
      }
      var rec = { hex: chosen.hex, time: chosen.time, hash: chosen.hash, at: Date.now(), height: got.height };
      save(CARD_HEADER, rec);
      headerRemember(chosen.hash, got.height, chosen.time);
      say('block ' + headerShort(chosen.hash) + ' (time ' + chosen.time + ') is the tip, first from ' + got.source + (notes.length ? ' (' + notes.join('; ') + ')' : ''));
      return { kept: headerKept(), fetched: true, why: 'first' };
    });
  }

  /* The newest header, fetched when the one kept is older than ten minutes and the phone has a route; the one in
   * flight is shared. `opts.force` asks regardless of age and of the minute's rest. Resolves { kept, fetched, why }
   * and never rejects. */
  function headerRefresh(opts) {
    var o = opts || {};
    var kept = headerKept();
    var now = Date.now();
    var age = kept ? now - kept.at : Infinity;
    if (!o.force && kept && age >= 0 && age < HEADER_FRESH_MS) return Promise.resolve({ kept: kept, fetched: false, why: 'fresh' });
    if (headerFlight) return headerFlight;
    if (!o.force && now - headerTried >= 0 && now - headerTried < HEADER_RETRY_MS) return Promise.resolve({ kept: kept, fetched: false, why: 'tried lately' });
    if (!bridged() || !routeOpen()) return Promise.resolve({ kept: kept, fetched: false, why: 'offline' });
    headerTried = now;
    var run = headerFetch().then(null, function (e) {
      console.warn('[foxy] card clock: the fetch failed:', (e && e.message) || e);
      return { kept: headerKept(), fetched: false, why: 'failed' };
    });
    headerFlight = run;
    var free = function () { if (headerFlight === run) headerFlight = null; };
    run.then(free, free);
    return run;
  }

  /* Ask in the background, for a moment when a header is wanted soon (Tor has come up, the app is back, a card is
   * being tapped). Silent, and off where a test says so. */
  function headerSoon() {
    if (FoxyWallet._headersOff) return;
    headerRefresh().then(null, function () {});
  }

  /* The same a few seconds on, for Tor coming up and the app coming back, so that it does not ride on the heels of the
   * circuit being made ready (`warmSpareSoon`) or of the mint being reached: those come first. One timer that runs
   * once and is gone. */
  function headerLater() {
    if (FoxyWallet._headersOff) return;
    setTimeout(headerSoon, FoxyWallet._headerAfterMs === undefined ? 4000 : FoxyWallet._headerAfterMs);
  }

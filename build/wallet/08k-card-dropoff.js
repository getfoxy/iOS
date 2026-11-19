  /* ---- Drop Off IDs: people the owner chose send money to its Cashu Card 2.3 ------------------------------------------------------
   *
   * The owner of a card gives a person a Drop Off ID: a code the person pastes into their own Foxy, which lets them drop off money for
   * that card and nothing more (docs/CARD-DELIVERY.md, "Drop Off IDs"). The rules chosen for it: one code per person, each
   * with its own box (1 to 8) and its own date each day, one date a day, up to eight people a card, the code holding the whole first
   * four weeks of keys, the person sees only "sent", a code nobody has used keeps renewing until the owner deletes it, and a phone
   * restored without its list finds each person again by their box.
   *
   * What the code holds, signed by the owner's grant key O: the card's keys for the person's dates (P + t·G and R + u·G, never t, u, c
   * or r), the addresses and signing keys of the person's own box for the weeks those dates touch (never the inbox name), and the
   * card's mint, unit and largest piece. A person can lock money to the card and file it in their box; they cannot spend it, read
   * another box, or learn the card's name for a week. Unpicked money goes back to the owner after its date, as every send does.
   *
   * Keys (all from the card's secret c, which comes from the owner's words):
   *   o      = SHA-256("foxy-dropoff-grant-v1" ‖ c ‖ j ‖ gen) mod n     the grant's key, O = x(o·G)
   *   g      = SHA-256("foxy-dropoff-code-v1" ‖ o)                     the code's secret (in the code)
   *   tag    = SHA-256("foxy-dropoff-tag-v1" ‖ g)[0..15]               names the grant in every drop-off
   *   p(W)   = SHA-256("foxy-dropoff-to-sender-v1" ‖ g ‖ W) mod n      the week's key the renewals are wrapped to
   *   D(day) = day·86400 + the hold + (SHA-256("foxy-dropoff-date-v1" ‖ o ‖ day) mod 86400)   the person's date of that day
   *
   * Renewal: whenever Foxy is open, at most once a week a grant's newest batch is replaced with one covering four weeks from now, posted
   * to p(W) of this week and the next. Deleting posts an "ended" batch and renews no more: the person's last batch works until its
   * dates run out, four weeks at most. A box rests until the last week in its last batch has passed before it goes to anyone else. */
  var DO_GRANTS = 'foxy.card.dropoff';
  var DO_IDS = 'foxy.dropids';
  var DO_SENT = 'foxy.dropsent';
  var DO_PREFIX = 'foxydrop1';
  var DO_PEOPLE = 8;
  var DO_GENS = 16;
  var DO_DAYS = 28;
  var DO_RENEW_MS = 7 * 24 * 3600 * 1000;
  var DO_BATCH = 'foxy-dropoff-batch';
  var DO_NAME_MAX = 40;

  function doHash(label, hexParts) {
    var bytes = cardAscii(label);
    hexParts.forEach(function (h) { bytes = bytes.concat(cardBytesOf(h)); });
    return sha256(bytes);
  }
  function doScalar(label, hexParts) {
    var parts = hexParts.slice();
    for (var i = 0; i < 4; i++) {
      var k = BigInt('0x' + hexOf(doHash(label, parts))) % CURVE_N;
      if (k !== BigInt(0)) return k;
      parts = parts.concat(['ff']);
    }
    throw new Error('No key could be made.');
  }
  function doByte(n) { return ('0' + (Number(n) & 255).toString(16)).slice(-2); }
  function doGrantKey(cHex, j, gen) { return cdHex64(doScalar('foxy-dropoff-grant-v1', [cHex, doByte(j), cdU32(gen)])); }
  function doCodeSecret(oHex) { return hexOf(doHash('foxy-dropoff-code-v1', [oHex])); }
  function doTag(gHex) { return hexOf(doHash('foxy-dropoff-tag-v1', [gHex]).slice(0, 16)); }
  function doChan(gHex, W) { return cdHex64(doScalar('foxy-dropoff-to-sender-v1', [gHex, cdU32(W)])); }
  function doDate(oHex, day) {
    var sec = Number(BigInt('0x' + hexOf(doHash('foxy-dropoff-date-v1', [oHex, cdU32(day)]))) % BigInt(86400));
    return day * 86400 + cardHoldSecs() + sec;
  }
  function doBatchDigest(b) {
    var copy = Object.assign({}, b);
    delete copy.sig;
    return sha256(cdUtf8(JSON.stringify(copy)));
  }
  function doB64(text) {
    var bytes = cdUtf8(text), bin = '';
    bytes.forEach(function (x) { bin += String.fromCharCode(x); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function doUnB64(s) {
    var b = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    var bin = atob(b), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: true }).decode(out);
  }

  /* ---- the owner's grants ------------------------------------------------------------------------------------------------------
   * { id (the tag), card, j, gen, name, at, state: 'active' | 'deleted', seq, batchAt, lastWeek, deletedAt, restored } */
  function doGrants() {
    var l = load(DO_GRANTS, []);
    return Array.isArray(l) ? l.filter(function (r) { return r && typeof r.id === 'string' && typeof r.card === 'string' && r.j >= 1 && r.j <= DO_PEOPLE; }) : [];
  }
  function doGrantPut(row) {
    var rows = doGrants().filter(function (r) { return r.id !== row.id; });
    rows.push(row);
    mustSave(DO_GRANTS, rows);
    // (the card's list copied to this seed's recovery key a while after every change: `doCopyGrants`)
    doCopySoon(row.card);
  }

  /* ---- the list's copy to the recovery key -----------------------------------------------------------------------------------------
   * After every change to a card's list, 1 to 30 minutes later (`cidCopyDelay`, as Cashu ID's outbox), the whole list for that card,
   * deleted rows and all, goes to this seed's recovery key: { v, type: 'foxy-dropoff-grants', card, refundKey, index, ownerC, at,
   * grants: [{ id, j, gen, name, state, seq, lastWeek, deletedAt, at }] }. A phone restored from the words reads it back
   * (`doGrantsCopyOne`): every grant comes back as it was, a deleted one deleted, and a new code takes a generation above all of them. */
  var DO_COPY_DUE = 'foxy.card.dropoff.copy';
  var DO_COPY_TYPE = 'foxy-dropoff-grants';
  function doCopySoon(cardKey) {
    var m = load(DO_COPY_DUE, {});
    var out = (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
    if (!(Number(out[cardKey]) > 0)) out[cardKey] = Date.now() + cidCopyDelay();
    save(DO_COPY_DUE, out);
  }
  function doCopyGrants() {
    if (!CARD_DELIVERY) return Promise.resolve(0);
    var m = load(DO_COPY_DUE, {});
    var due = Object.keys((m && typeof m === 'object' && !Array.isArray(m)) ? m : {}).filter(function (k) { return Number(m[k]) > 0 && Number(m[k]) <= Date.now(); });
    if (!due.length || !routeOpen()) return Promise.resolve(0);
    var sent = 0;
    return cidMine().then(function () {
      if (!CD_HEX32.test(String(cidRecoveryKey || ''))) throw new Error('the phone gave no recovery key');
      var to = cidNprofile(cidRecoveryKey);
      return due.reduce(function (chain, k) {
        return chain.then(function () {
          var file = cardsOnFile()[k];
          var list = doGrants().filter(function (g) { return g.card === k; });
          var done = function () { var n = load(DO_COPY_DUE, {}); if (n && Number(n[k]) === Number(m[k])) { delete n[k]; save(DO_COPY_DUE, n); } };
          if (!file || !CD_HEX33.test(String(file.refundKey || ''))) { done(); return null; }
          var body = JSON.stringify({ v: 1, type: DO_COPY_TYPE, card: k, refundKey: file.refundKey, index: Number(file.refundIndex), ownerC: Number(file.ownerC) || 0,
                                      at: Date.now(), grants: list.map(function (g) { return { id: g.id, j: g.j, gen: g.gen, name: g.name || '', state: g.state, seq: Number(g.seq) || 0,
                                        lastWeek: Number(g.lastWeek) || 0, deletedAt: Number(g.deletedAt) || 0, at: Number(g.at) || 0 }; }) });
          return deliverOverNostr(to, body).then(function () { done(); sent += 1; }, function () {
            var n = load(DO_COPY_DUE, {}); if (n) { n[k] = Date.now() + cidCopyDelay(); save(DO_COPY_DUE, n); }
          });
        });
      }, Promise.resolve());
    }).then(function () { return sent; }, function () { return sent; });
  }

  /* A copy of a card's list read back after a restore (Cashu ID's recovery inbox, `cidCopyOne`): believed only where this seed's words
   * give its refund key at its index, and only the grants whose tag the card secret worked out again from the words gives for their box
   * and generation. Each comes back as the copy has it, or stays as this phone has it where this phone's is newer (a higher `seq`; on
   * the same, deleted stands). Resolves 'merged', 'seen' or 'refused'. */
  function doGrantsCopyOne(j) {
    var no = function (why) { console.warn('[foxy] card: a copy of its Drop Off IDs was dropped: ' + why); return 'refused'; };
    // (switched off: no list is kept, so none is put back; 08j-card-delivery.js `CARD_DELIVERY`)
    if (!CARD_DELIVERY) return Promise.resolve('seen');
    if (!j || j.v !== 1 || j.type !== DO_COPY_TYPE || !CD_HEX33.test(String(j.card || '')) || !CD_HEX33.test(String(j.refundKey || ''))
        || !Number.isInteger(j.index) || j.index < 0 || !Number.isInteger(j.ownerC) || j.ownerC <= 0 || !Array.isArray(j.grants) || j.grants.length > DO_PEOPLE * DO_GENS) {
      return Promise.resolve(no('it is not shaped like one'));
    }
    return nativeJson('p2pkPubkeys', { start: j.index, count: 1 }, 60000).then(function (k) {
      var pub = String(((k && k.pubkeys) || [])[0] || '').toLowerCase();
      if (pub !== String(j.refundKey).toLowerCase()) return no('its refund key is not this seed’s');
      return cardOwnerCDerive(j.card, j.ownerC).then(function (c) {
        if (!c) return no('the words give no secret for that card');
        var have = {};
        doGrants().forEach(function (g) { have[g.id] = g; });
        var took = 0;
        j.grants.forEach(function (g) {
          if (!g || !(g.j >= 1 && g.j <= DO_PEOPLE) || !(Number.isInteger(g.gen) && g.gen >= 0 && g.gen < DO_GENS) || ['active', 'deleted'].indexOf(g.state) < 0) return;
          if (doTag(doCodeSecret(doGrantKey(c, g.j, g.gen))) !== String(g.id)) return;
          var mine = have[g.id];
          var seq = Number(g.seq) || 0;
          if (mine && (Number(mine.seq) > seq || (Number(mine.seq) === seq && (mine.state === 'deleted' || g.state !== 'deleted')))) return;
          var row = { id: String(g.id), card: j.card, j: g.j, gen: g.gen, name: String(g.name || '').slice(0, DO_NAME_MAX), at: Number(g.at) || Date.now(),
                      state: g.state, seq: seq, batchAt: mine ? Number(mine.batchAt) || 0 : 0, lastWeek: Number(g.lastWeek) || 0, restored: true };
          if (g.state === 'deleted') row.deletedAt = Number(g.deletedAt) || Date.now();
          var rows = doGrants().filter(function (r) { return r.id !== row.id; });
          rows.push(row);
          mustSave(DO_GRANTS, rows);
          took += 1;
        });
        return took ? 'merged' : 'seen';
      });
    });
  }

  /* The generations of box j this phone's own batches were signed under in the weeks a look reaches (`doChan` of each generation's g,
   * this week and the three before): what a phone restored with no copy of its list knows of the codes it gave out. Resolves
   * { gen: 'active' | 'ended' } for each generation heard, the newest batch's state. */
  function doGensHeard(cHex, j) {
    if (!routeOpen()) return Promise.resolve(/** @type {Object<number, string>} */ ({}));
    var W0 = cdWeekOf(cdNow());
    var keys = [], by = {};
    for (var gen = 0; gen < DO_GENS; gen++) {
      var o = doGrantKey(cHex, j, gen), g = doCodeSecret(o);
      by[gen] = { O: cdXOnly(BigInt('0x' + o)), g: g, seq: 0, state: '' };
      for (var W = W0 - CD_OWNER_WEEKS + 1; W <= W0 + 1; W++) keys.push(doChan(g, W));
    }
    var since = Math.max(0, (W0 - CD_OWNER_WEEKS + 1) * CD_WEEK - 2 * 86400, cdNow() - CD_LOOK_MOST_SECS);
    var heard = [];
    var looks = [];
    for (var i = 0; i < keys.length; i += CD_LOOK_KEYS) looks.push(keys.slice(i, i + CD_LOOK_KEYS));
    return looks.reduce(function (chain, some) {
      return chain.then(function () { return cdLook(some, since); }).then(function (b) { heard = heard.concat(b || []); });
    }, Promise.resolve()).then(function () {
      heard.forEach(function (body) {
        var b = null;
        try { b = JSON.parse(body); } catch (e) { b = null; }
        if (!b || b.j !== j) return;
        Object.keys(by).forEach(function (gen) {
          var x = by[gen];
          if (b.tag === doTag(x.g) && doBatchOk(b, x.O, x.g) && Number(b.seq) > x.seq) { x.seq = Number(b.seq); x.state = b.state; }
        });
      });
      var out = /** @type {Object<number, string>} */ ({});
      Object.keys(by).forEach(function (gen) { if (by[gen].seq > 0) out[Number(gen)] = by[gen].state; });
      return out;
    });
  }
  // a box is in use while a grant in it is active, or deleted and its last batch's last week has not passed
  function doBoxBusy(r, week) { return r.state === 'active' || (r.state === 'deleted' && Number(r.lastWeek) >= week); }

  // the owner's c for a card, trusted, and its refund key: or a refusal
  function doOwnerKeys(cardKey) {
    var row = cardsOnFile()[cardKey];
    if (!row || !CD_HEX33.test(String(row.refundKey || '')) || !(Number(row.refundIndex) >= 0)) {
      return Promise.reject(cardError('not-yours', 'Only the phone that owns a card can share a Drop Off ID for it.'));
    }
    var seen = cardSeenAll()[cardKey];
    if (seen && seen.handed) return Promise.reject(cardError('handed', 'This card belongs to another phone now.'));
    return cardSecretsLoad(cardKey).then(function () {
      if (!cardSecretTrusted(cardKey)) throw cardError('keys-needed', CARD_KEYS_CHECK_WORDS);
      var held = cardSecretsHeld[cardKey];
      return { c: held[held.length - 1].c, R: String(row.refundKey).toLowerCase(), row: row };
    });
  }

  /* A batch for a grant: four weeks of the person's dates from now, the weeks of their box those dates touch, and the card's mint,
   * unit and largest piece, signed by o. `state` 'ended' carries no keys. */
  function doBatchFor(g, k, state, seq) {
    var o = doGrantKey(k.c, g.j, g.gen);
    var now = cdNow();
    var b = /** @type {any} */ ({ v: 1, type: DO_BATCH, tag: g.id, seq: seq, issued: now, state: state, j: g.j,
                                  mint: canonicalMint(k.row.mint), unit: unitOf(k.row.unit) || 'sat', maxPiece: cdMostPiece(g.card, unitOf(k.row.unit) || 'sat'),
                                  dates: [], weeks: [] });
    if (state === 'active') {
      var used = cardDatesAll()[g.card] || {};
      var day0 = Math.floor(now / 86400);
      var lastD = 0;
      for (var d = day0; d <= day0 + DO_DAYS; d++) {
        var D = doDate(o, d);
        while (Object.prototype.hasOwnProperty.call(used, String(D))) D += 1;
        var keys = cardKeysFrom(g.card, k.c, k.R, D);
        b.dates.push([D, keys.key, keys.refund]);
        lastD = D;
      }
      for (var W = cdWeekOf(now); W <= cdWeekOf(lastD - cardDateMargin()); W++) {
        var box = cdBox(cdInboxName(k.c, W), g.j);
        b.weeks.push([W, box.Q, box.s]);
      }
    }
    b.sig = String(window.CashuTS.schnorrSignDigest(new Uint8Array(doBatchDigest(b)), o)).toLowerCase();
    return { batch: b, o: o, g: doCodeSecret(o) };
  }

  // a batch posted to the person's renewals key for this week and the next
  function doBatchPost(gSecret, batch) {
    if (!routeOpen()) return Promise.resolve(0);
    var W0 = cdWeekOf(cdNow());
    var body = JSON.stringify(batch);
    return [W0, W0 + 1].reduce(function (chain, W) {
      return chain.then(function (n) {
        return deliverOverNostr(cidNprofile(cdXOnly(BigInt('0x' + doChan(gSecret, W)))), body).then(function () { return n + 1; }, function () { return n; });
      });
    }, Promise.resolve(0));
  }

  /* SHARE DROP OFF ID: a grant for `name` in the first free box, and its code. Resolves { code, name, j }. Refuses a ninth person. */
  function doShare(cardKey, name, label) {
    if (!CARD_DELIVERY) return Promise.reject(cdOffError('Drop Off IDs are not in this version of Foxy.'));
    var who = String(name || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, DO_NAME_MAX);
    if (!who) return Promise.reject(cardError('no-name', 'Give the person a name first.'));
    return doOwnerKeys(cardKey).then(function (k) {
      var week = cdWeekOf(cdNow());
      var mine = doGrants().filter(function (r) { return r.card === cardKey; });
      var busy = {};
      mine.forEach(function (r) { if (doBoxBusy(r, week)) busy[r.j] = true; });
      var j = 0;
      for (var b = 1; b <= DO_PEOPLE; b++) if (!busy[b]) { j = b; break; }
      if (!j) {
        throw cardError('full', 'Eight people have a Drop Off ID for this card. Delete one to share another.');
      }
      /* (a generation above every one this box has had: those on the list, and, for a phone restored with no copy of its list, those
       * its own batches were heard under; so a new code is never the twin of an old one, whose holder would read its renewals) */
      var listed = mine.filter(function (r) { return r.j === j; }).reduce(function (m, r) { return Math.max(m, Number(r.gen) + 1); }, 0);
      return doGensHeard(k.c, j).then(function (heard) {
        var gen = Object.keys(heard).reduce(function (m, x) { return Math.max(m, Number(x) + 1); }, listed);
        return doShareAt(cardKey, k, who, label, j, gen, week);
      });
    });
  }

  // a grant for `who` in box j at generation `gen`, kept on the list, and its code
  function doShareAt(cardKey, k, who, label, j, gen, week) {
    if (gen >= DO_GENS) throw cardError('full', 'This card has given out too many Drop Off IDs. Reset it to start again.');
    var o = doGrantKey(k.c, j, gen);
    var g = doCodeSecret(o);
    var grant = { id: doTag(g), card: cardKey, j: j, gen: gen, name: who, at: Date.now(), state: 'active', seq: 1, batchAt: Date.now(), lastWeek: 0 };
    var made = doBatchFor(grant, k, 'active', 1);
    grant.lastWeek = made.batch.weeks.length ? made.batch.weeks[made.batch.weeks.length - 1][0] : week;
    doGrantPut(grant);
    var code = DO_PREFIX + doB64(JSON.stringify({ v: 1, g: g, O: cdXOnly(BigInt('0x' + o)), label: String(label || cardNameOf(cardKey) || '').slice(0, 24), batch: made.batch }));
    setTimeout(function () { doBatchPost(g, made.batch).then(null, function () {}); }, 0);
    return { code: code, name: who, j: j };
  }

  // a card's grants as the menu lists them
  function doList(cardKey) {
    var week = cdWeekOf(cdNow());
    return doGrants().filter(function (r) { return r.card === cardKey && doBoxBusy(r, week); }).map(function (r) {
      return { id: r.id, name: r.name || ('Drop Off ID ' + r.j), state: r.state, j: r.j, freesAt: r.state === 'deleted' ? (Number(r.lastWeek) + 1) * CD_WEEK : 0, restored: !!r.restored };
    });
  }

  /* Delete: an "ended" batch posted, and no more renewals. The box rests until its last batch's weeks have passed. */
  function doDelete(cardKey, id) {
    if (!CARD_DELIVERY) return Promise.resolve(false);
    var g0 = doGrants().filter(function (r) { return r.card === cardKey && r.id === id && r.state === 'active'; })[0];
    if (!g0) return Promise.resolve(false);
    var grant = Object.assign({}, g0, { state: 'deleted', deletedAt: Date.now(), seq: Number(g0.seq) + 1 });
    doGrantPut(grant);
    return doOwnerKeys(cardKey).then(function (k) {
      var made = doBatchFor(grant, k, 'ended', grant.seq);
      return doBatchPost(made.g, made.batch);
    }).then(function () { return true; }, function () { return true; });
  }

  // whenever Foxy is open and has a route: a grant whose batch is a week old gets a new one (an unused code keeps renewing)
  function doRenewAll() {
    if (!CARD_DELIVERY) return Promise.resolve(0);
    var due = doGrants().filter(function (r) { return r.state === 'active' && Date.now() - (Number(r.batchAt) || 0) >= DO_RENEW_MS; });
    if (!due.length || !routeOpen()) return Promise.resolve(0);
    return due.reduce(function (chain, g0) {
      return chain.then(function (n) {
        return doOwnerKeys(g0.card).then(function (k) {
          var seq = Number(g0.seq) + 1;
          var made = doBatchFor(g0, k, 'active', seq);
          var lastWeek = made.batch.weeks.length ? made.batch.weeks[made.batch.weeks.length - 1][0] : g0.lastWeek;
          doGrantPut(Object.assign({}, g0, { seq: seq, batchAt: Date.now(), lastWeek: Math.max(Number(g0.lastWeek) || 0, lastWeek) }));
          return doBatchPost(made.g, made.batch).then(function () { return n + 1; });
        }, function () { return n; });
      });
    }, Promise.resolve(0));
  }

  /* A drop-off heard in box j of a card's week (the owner's look, `cdOwnerLook`), filed as money for the card from that person only after
   * every check a reader makes but the date's (`cdCheckPieces`: the card's mint and unit, a keyset of that mint, the mint's proof under its
   * key, UNSPENT), with every secret rebuilt from the owner's c for its date, its date one of that person's and not far off, its pieces as
   * Foxy makes them (`cdDropShape`), and no more than DO_PER_DATE of theirs for one date going on the card. A drop-off that is money but breaks a rule of
   * the card's (not their date, dust, too many) is filed 'kept': never written to the card, taken back after its date. One the mint
   * could not be asked about is filed unchecked and waits for its check (`cdRecheck`): nothing unchecked is ever written to a card or
   * shown. One the mint refuses is not filed. A box with no grant here (a phone restored without its list) finds the grant by the
   * drop-off's tag, and it resumes at once. Resolves whether it was filed. */
  var DO_PER_DATE = 2;
  function doIncoming(cardKey, j, m) {
    var file = cardsOnFile()[cardKey];
    var held = cardSecretsHeld[cardKey];
    if (!file || !Array.isArray(held) || !held.length || !(j >= 1 && j <= DO_PEOPLE)) return Promise.resolve(false);
    var c = held[held.length - 1].c, R = String(file.refundKey).toLowerCase();
    var D = Number(m.D);
    // (a date further off than any a person is given is no drop-off of Foxy's)
    if (!Number.isSafeInteger(D) || D > cdNow() + cardHoldSecs() + 2 * 86400) return Promise.resolve(false);
    var info = null;
    try { info = FoxyWallet.tokenInfo(m.token); } catch (e) { info = null; }
    var ps = (info && info.proofs) || [];
    if (!ps.length || ps.length > CD_PIECES_MOST) return Promise.resolve(false);
    var keys = cardKeysFrom(cardKey, c, R, D);
    var nonces = [];
    for (var i = 0; i < ps.length; i++) {
      var parts = cardSecretParts(ps[i].secret);
      var built = '';
      try { built = parts ? cardSecret(parts.nonce, keys.key, D, keys.refund, CARD_FORMAT_ALL) : ''; } catch (e2) { built = ''; }
      if (!built || built !== String(ps[i].secret)) return Promise.resolve(false);
      nonces.push(parts ? parts.nonce : '');
    }
    var tag = String(m.tag || '');
    // (filed already, by its id or by any of its pieces: a drop-off heard again, or re-posted under a new id, is filed once)
    var have = {};
    cdRows().forEach(function (r) { (r.nonces || []).forEach(function (n) { have[n] = true; }); if (r.id === m.id) have['id:' + r.id] = true; });
    if (have['id:' + m.id] || nonces.some(function (n) { return have[n]; })) return Promise.resolve(false);
    var grant = doGrants().filter(function (r) { return r.card === cardKey && r.j === j && r.id === tag; })[0];
    return (grant ? Promise.resolve(grant) : doFoundAgain(cardKey, c, j, tag, D)).then(function (g) {
      return doFile(cardKey, c, j, m, D, info, ps, nonces, keys, g || null);
    });
  }

  /* A phone restored without its list (or with a copy older than the grant) hears a drop-off under a tag it does not have: the grant is
   * found again by the generation whose tag it is, and resumes at once (as chosen) only where the drop-off is fresh (made in the last
   * eight days, by its date) and the newest of this phone's own batches for it heard on the relays is not "ended": an old drop-off
   * posted again, or the last one of a person deleted before the restore, brings nobody back. A deleted one is put back on the list as
   * deleted. Resolves the grant, or null. */
  function doFoundAgain(cardKey, c, j, tag, D) {
    if (!/^[0-9a-f]{32}$/.test(tag)) return Promise.resolve(null);
    var gen = -1;
    for (var x = 0; x < DO_GENS && gen < 0; x++) if (doTag(doCodeSecret(doGrantKey(c, j, x))) === tag) gen = x;
    if (gen < 0) return Promise.resolve(null);
    var fresh = D - cardHoldSecs() >= cdNow() - 8 * 86400;
    return doGensHeard(c, j).then(function (heard) {
      // (heard while that look was out)
      var had = doGrants().filter(function (r) { return r.id === tag; })[0];
      if (had) return had;
      if (heard[gen] === 'ended') {
        var gone = { id: tag, card: cardKey, j: j, gen: gen, name: '', at: Date.now(), state: 'deleted', seq: 1, batchAt: 0, deletedAt: Date.now(), lastWeek: cdWeekOf(cdNow()) + 5, restored: true };
        doGrantPut(gone);
        console.log('[foxy] card: a Drop Off ID heard again after a restore was ended before it: it stays ended');
        return gone;
      }
      if (!fresh) { console.log('[foxy] card: an old drop-off was heard again after a restore: its Drop Off ID is not brought back by it'); return null; }
      var grant = { id: tag, card: cardKey, j: j, gen: gen, name: '', at: Date.now(), state: 'active', seq: 1, batchAt: 0, lastWeek: cdWeekOf(cdNow()) + 5, restored: true };
      doGrantPut(grant);
      console.log('[foxy] card: a Drop Off ID found again by its box after a restore; it resumes');
      return grant;
    });
  }

  /* What a Drop Off ID holder can make this phone keep, whatever they post (each holder's own Foxy keeps to the first of them itself, `doSend`):
   *   DO_PER_DATE_MOST   rows not finished a date for one person (DO_PER_DATE of them go on the card, the rest come back to the owner after
   *                      the date);
   *   DO_ROWS_PER_ID     rows not finished for one person, and DO_ROWS_MOST for all of them together (finished rows are emptied of their
   *                      token and removed a month on: 08j-card-delivery.js `cdTidy`);
   *   DO_WAIT_PER_ID     rows waiting for the mint's word (the mint did not answer) for one person, DO_WAIT_MOST in all;
   *   CD_STORE_MOST      bytes of the whole list of sends and drop-offs.
   * Beyond any of them a drop-off is not filed now and nothing is written: an honest one is still on the relays (its sender posts it again
   * daily, then weekly) and is filed at a later look. One whose pieces this phone cannot check itself (it is not at the card's mint, or
   * holds no wallet for the unit) is never filed: it is left on the relays for a look from the card's mint. So made-up pieces are never
   * kept, and nothing here can grow the wallet's store toward the room payments need. */
  var DO_PER_DATE_MOST = 5;
  var DO_ROWS_PER_ID = 96;
  var DO_ROWS_MOST = 256;
  var DO_WAIT_PER_ID = 4;
  var DO_WAIT_MOST = 16;
  function doRoom(grant, D) {
    var from = grant ? grant.id : '';
    var live = cdRows().filter(function (r) { return r.incoming && (r.state === 'out' || r.state === 'kept'); });
    if (live.filter(function (r) { return r.from === from && Number(r.D) === D; }).length >= DO_PER_DATE_MOST) return 'more than ' + DO_PER_DATE_MOST + ' for one date';
    if (live.filter(function (r) { return r.from === from; }).length >= DO_ROWS_PER_ID) return 'too many from one Drop Off ID';
    if (live.length >= DO_ROWS_MOST) return 'too many drop-offs waiting';
    if (cdStoreBytes() >= CD_STORE_MOST) return 'the list of sends is full';
    return '';
  }
  function doWaitRoom(grant) {
    var from = grant ? grant.id : '';
    var waiting = cdRows().filter(function (r) { return r.incoming && r.checked !== true && (r.state === 'out' || r.state === 'kept'); });
    if (waiting.filter(function (r) { return r.from === from; }).length >= DO_WAIT_PER_ID || waiting.length >= DO_WAIT_MOST) return 'too many waiting for the mint';
    return '';
  }

  function doFile(cardKey, c, j, m, D, info, ps, nonces, keys, grant) {
    // (bounded before anything is asked of the mint)
    var full = doRoom(grant, D);
    if (full) { console.log('[foxy] card: a drop-off was not filed now: ' + full); return Promise.resolve(false); }
    // what keeps it off the card, though it may be money: not one of that person's dates, dust, or one too many for the date
    var keep = '';
    if (!grant) keep = 'no Drop Off ID of this card';
    else if (!doIsDateOf(c, grant, D)) keep = 'not a date of theirs';
    if (!keep) keep = cdDropShape(m.token, cdMostPiece(cardKey, unitOf(info && info.unit) || 'sat'));
    if (!keep && grant && cdRows().filter(function (r) { return r.incoming && (r.state === 'out' || r.state === 'oncard') && r.from === grant.id && Number(r.D) === D; }).length >= DO_PER_DATE) keep = 'too many for one date';
    var mint = canonicalMint(String((info && info.mint) || ''));
    var unit = unitOf(info && info.unit) || 'sat';
    return cdCheckPieces(cardKey, doCardLike(cardKey), { mint: mint, unit: unit, token: m.token }).then(function (why) {
      var unasked = CD_UNANSWERED.indexOf(why) >= 0;
      if (why && !unasked) { console.log('[foxy] card: a drop-off was refused: ' + why); return false; }
      // (its pieces not checked here at all: left on the relays for a look from the card's mint)
      if (unasked && why !== 'the mint did not answer') { console.log('[foxy] card: a drop-off was left for a later look: ' + why); return false; }
      var wait = unasked ? doWaitRoom(grant) : '';
      if (wait || doRoom(grant, D)) { console.log('[foxy] card: a drop-off was not filed now: ' + (wait || doRoom(grant, D))); return false; }
      // (heard again while this check was out)
      if (cdRows().some(function (r) { return r.id === m.id || (r.nonces || []).some(function (n) { return nonces.indexOf(n) >= 0; }); })) return false;
      if (keep) console.log('[foxy] card: a drop-off is kept off the card and comes back after its date: ' + keep);
      // (written as any other list is, never from the store's reserve kept for money steps: refused, it is filed at a later look)
      return cdPutSoft({ id: m.id, card: cardKey, mint: mint, unit: unit, amount: sumProofs(ps), D: D,
              // (checked and going on the card: posted to box 0, with the owner's mark, for readers: 08j-card-delivery.js `cdPostAll`)
              at: cdNow(), weeks: (!keep && !unasked) ? cdWeeksFor(cdNow(), D) : [], token: m.token, nonces: nonces, key: keys.key, refund: keys.refund, state: keep ? 'kept' : 'out', why: keep || undefined,
              posted: {}, tries: 0, incoming: true, checked: !unasked, checkedAt: unasked ? 0 : Date.now(), from: grant ? grant.id : '',
              // (not answered for: asked again after a pause, 08j-card-delivery.js `cdRecheck`)
              checks: 0, nextCheck: unasked ? cdRecheckLater(0) : 0,
              copyAt: Date.now() + cidCopyDelay() });
    });
  }

  // whether D is one of that grant's dates: the date `doDate` gives its day, moved on by a second or two where it met one of the owner's
  function doIsDateOf(cHex, grant, D) {
    var o = doGrantKey(cHex, grant.j, grant.gen);
    var day = Math.floor((D - cardHoldSecs()) / 86400);
    for (var d = day - 1; d <= day; d++) { var base = doDate(o, d); if (D >= base && D <= base + 16) return true; }
    return false;
  }

  // a card on file as the checks of its pieces need it: its mint and unit, and whether it takes both units (as last read)
  function doCardLike(cardKey) {
    var file = cardsOnFile()[cardKey] || {};
    var seen = cardSeenAll()[cardKey] || {};
    return { key: cardKey, record: { mint: file.mint, unit: unitOf(file.unit) || 'sat' }, info: { units: Array.isArray(seen.units) && seen.units.length > 1 } };
  }

  /* A card with no Drop Off ID on the list is looked for in all eight boxes at most once a day: { card key: ms }. */
  var DO_SEEK = 'foxy.card.dropoff.seek';
  function doSeekDue(cardKey) {
    var row = cardsOnFile()[cardKey];
    if (!row || !CD_HEX33.test(String(row.refundKey || ''))) return false;
    var m = load(DO_SEEK, {});
    return !(m && Date.now() - (Number(m[cardKey]) || 0) < 24 * 3600 * 1000);
  }
  function doSeekMark(cardKey) {
    var m = load(DO_SEEK, {});
    var out = (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
    out[cardKey] = Date.now();
    save(DO_SEEK, out);
  }

  /* ---- the person's side ------------------------------------------------------------------------------------------------------ */

  // a batch checked: its shape, the tag of the code's g, and the signature of O
  function doBatchOk(b, O, g) {
    if (!b || typeof b !== 'object' || b.v !== 1 || b.type !== DO_BATCH || b.tag !== doTag(g) || !CD_SIG.test(String(b.sig || ''))) return false;
    if (['active', 'ended', 'paused'].indexOf(b.state) < 0 || !(b.j >= 1 && b.j <= DO_PEOPLE) || !Array.isArray(b.dates) || !Array.isArray(b.weeks)) return false;
    if (b.dates.length > DO_DAYS + 2 || b.weeks.length > 8) return false;
    if (!b.dates.every(function (d) { return Array.isArray(d) && Number.isSafeInteger(d[0]) && CD_HEX33.test(String(d[1])) && CD_HEX33.test(String(d[2])); })) return false;
    if (!b.weeks.every(function (w) { return Array.isArray(w) && Number.isInteger(w[0]) && CD_HEX32.test(String(w[1])) && CD_HEX32.test(String(w[2])); })) return false;
    try { return window.CashuTS.schnorrVerifyDigest(b.sig, new Uint8Array(doBatchDigest(b)), O) === true; } catch (e) { return false; }
  }

  /* A code read: { tag, g, O, label, batch }. Throws with the words for one that is not a Drop Off ID or was changed. */
  function doRead(text) {
    var t = String(text || '').trim();
    if (t.indexOf(DO_PREFIX) !== 0) throw cardError('not-dropoff', 'That is not a Drop Off ID.');
    var j = null;
    try { j = JSON.parse(doUnB64(t.slice(DO_PREFIX.length))); } catch (e) { j = null; }
    if (!j || j.v !== 1 || !CD_HEX32.test(String(j.g || '')) || !CD_HEX32.test(String(j.O || ''))) throw cardError('not-dropoff', 'That is not a Drop Off ID.');
    if (!doBatchOk(j.batch, j.O, j.g)) throw cardError('changed', 'That Drop Off ID was changed after it was shared. Ask for it again.');
    return { tag: doTag(j.g), g: j.g, O: j.O, label: String(j.label || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 24), batch: j.batch };
  }

  function doIds() {
    var l = load(DO_IDS, []);
    return Array.isArray(l) ? l.filter(function (r) { return r && typeof r.tag === 'string' && r.batch; }) : [];
  }
  function doIdPut(row) {
    var rows = doIds().filter(function (r) { return r.tag !== row.tag; });
    rows.push(row);
    mustSave(DO_IDS, rows);
  }
  // saved under `name` (the label offered); a code saved before keeps the newer of the two batches
  function doKeep(text, name) {
    if (!CARD_DELIVERY) throw cdOffError('Drop Off IDs are not in this version of Foxy.');
    var r = doRead(text);
    var had = doIds().filter(function (x) { return x.tag === r.tag; })[0];
    var batch = (had && Number(had.batch.seq) > Number(r.batch.seq)) ? had.batch : r.batch;
    var row = { tag: r.tag, g: r.g, O: r.O, label: r.label, name: String(name || r.label || '').trim().slice(0, DO_NAME_MAX) || r.label, batch: batch, at: (had && had.at) || Date.now() };
    doIdPut(row);
    return { tag: row.tag, name: row.name, label: row.label, state: batch.state };
  }

  /* The newest batch for a saved code, from the relays: this week's renewals key and last week's. Resolves its state. */
  function doRefresh(tag) {
    if (!CARD_DELIVERY) return Promise.reject(cdOffError('Drop Off IDs are not in this version of Foxy. Nothing was sent.'));
    var row = doIds().filter(function (x) { return x.tag === tag; })[0];
    if (!row) return Promise.reject(cardError('unknown', 'That Drop Off ID is not saved here.'));
    if (!routeOpen()) return Promise.resolve(row.batch.state);
    var W0 = cdWeekOf(cdNow());
    return cdLook([doChan(row.g, W0 - 1), doChan(row.g, W0)], Math.max(0, (W0 - 1) * CD_WEEK - 2 * 86400)).then(function (bodies) {
      var best = row.batch;
      (bodies || []).forEach(function (b) {
        var j = null;
        try { j = JSON.parse(b); } catch (e) { j = null; }
        if (j && doBatchOk(j, row.O, row.g) && Number(j.seq) > Number(best.seq)) best = j;
      });
      if (best !== row.batch) doIdPut(Object.assign({}, row, { batch: best }));
      return best.state;
    });
  }

  // the person's date for a drop-off now: the earliest in the batch at least the hold away, with every week of its window in the batch
  function doDateNow(b) {
    var now = cdNow();
    var D = 0;
    b.dates.forEach(function (d) { if (d[0] >= now + cardHoldSecs() && (!D || d[0] < D[0])) D = d; });
    if (!D) return null;
    var weeks = {};
    b.weeks.forEach(function (w) { weeks[w[0]] = w; });
    var need = cdWeeksFor(now, D[0]);
    if (!need.every(function (W) { return weeks[W]; })) return null;
    // (and the batch's later weeks, for the weekly post after pickup closes: `doSentPostAll`)
    var lastNeed = need[need.length - 1];
    var later = b.weeks.filter(function (w) { return w[0] > lastNeed; });
    return { D: D[0], key: D[1], refund: D[2], weeks: need.map(function (W) { return weeks[W]; }), later: later };
  }

  /* A drop-off: `amount` in the card's unit, from this phone's money at the card's mint, locked to the card's keys for the person's
   * date and filed in their box for every week its pickup window touches. Resolves { amount, unit, sent: true }. */
  function doSend(tag, amount) {
    if (!CARD_DELIVERY) return Promise.reject(cdOffError('Drop Off IDs are not in this version of Foxy. Nothing was sent.'));
    var row = doIds().filter(function (x) { return x.tag === tag; })[0];
    if (!row) return Promise.reject(cardError('unknown', 'That Drop Off ID is not saved here.'));
    var b = row.batch;
    if (b.state === 'ended') return Promise.reject(cardError('ended', 'The card’s owner ended this Drop Off ID. Nothing was sent.'));
    if (b.state !== 'active') return Promise.reject(cardError('paused', 'This Drop Off ID is paused. Ask the card’s owner to open Foxy. Nothing was sent.'));
    var pick = /** @type {any} */ (doDateNow(b));
    if (!pick) return Promise.reject(cardError('expired', 'This Drop Off ID needs renewing. Ask the card’s owner to open Foxy. Nothing was sent.'));
    // (as many a day as the card's owner keeps for one person, `doRoom`: more would not be filed)
    if (doSentRows().filter(function (r) { return r.tag === tag && Number(r.D) === pick.D; }).length >= DO_PER_DATE_MOST) {
      return Promise.reject(cardError('today-full', 'That is ' + DO_PER_DATE_MOST + ' drop-offs for this card today. Try again tomorrow. Nothing was sent.'));
    }
    var w0;
    try { w0 = need(); } catch (e) { return Promise.reject(e); }
    if (canonicalMint(b.mint) !== mintOf(w0)) return Promise.reject(cardError('other-mint', 'That card’s money is at ' + hostOf(b.mint) + '. Switch to it first.', { mint: canonicalMint(b.mint) }));
    if (!routeOpen()) return Promise.reject(cardError('no-route', 'There is no connection to the mint. Nothing was sent.'));
    var unit = unitOf(b.unit) || 'sat';
    var denominations;
    try { denominations = cdSplit(amount, Number(b.maxPiece) || 0); } catch (e2) { return Promise.reject(e2); }
    var want = denominations.reduce(function (a, x) { return a + x; }, 0);
    return (unit === 'sat' ? Promise.resolve(w0) : cardWalletFor(unit, w0, false)).then(function (w) {
      return FoxyWallet.sendToken(want, { unit: unit, lockTo: pick.key, lockUntil: pick.D, refundTo: pick.refund, sigAll: true,
                                          denominations: denominations, purpose: 'card' }).then(function (made) { return { w: w, made: made }; });
    }).then(function (x) {
      var made = x.made;
      var out = { id: cdId(), tag: tag, D: pick.D, at: cdNow(), weeks: pick.weeks, later: pick.later, j: b.j, token: made.token, amount: cardMade(made), unit: unit,
                  posted: {}, state: 'sent' };
      var rows = doSentRows().concat([out]);
      mustSave(DO_SENT, rows);
      try { amendTx(made.hash, { memo: 'drop off for ' + (row.name || row.label || 'a card') }); } catch (e3) {}
      // as the card writes it, with the mint's proof: otherwise kept here, never filed (it goes to the card's owner after its date)
      if (cdMadeProblem(x.w, made.token, { key: pick.key, refund: pick.refund }, pick.D)) {
        mustSave(DO_SENT, doSentRows().map(function (r) { return r.id === out.id ? Object.assign({}, r, { state: 'kept' }) : r; }));
        throw cardError('misfit-kept', 'That money was made but not as the card writes it, so it was not sent.');
      }
      setTimeout(function () { doSentPostAll().then(null, function () {}); }, 0);
      return { amount: out.amount, unit: unit, sent: true };
    });
  }

  function doSentRows() {
    var l = load(DO_SENT, []);
    return Array.isArray(l) ? l.filter(function (r) { return r && typeof r.id === 'string' && typeof r.token === 'string'; }) : [];
  }
  /* Each drop-off posted to the person's box of every week it touches, again once a day, until its pickup closes; and then once a week
   * to that week's box, while the batch it was made under gave that week's box, until three weeks after the day following its date
   * (`DO_POST_AFTER`). Readers refuse it by then; the owner's Foxy, which looks back over this week and the three before it
   * (08j-card-delivery.js `cdOwnerLook`), finds it even when it was shut through the whole pickup, and takes the money back. */
  var DO_POST_AFTER = 3 * 604800;
  function doSentPostAll() {
    if (!CARD_DELIVERY) return Promise.resolve(0);
    var now = Date.now();
    var secs = now / 1000;
    var thisWeek = cdWeekOf(secs);
    // (a drop-off a week past its last post is of no more use here: removed)
    var all = doSentRows();
    var keepRows = all.filter(function (r) { return Number(r.D) + cardTakeBackAfter() + DO_POST_AFTER + 7 * 86400 > secs; });
    if (keepRows.length !== all.length) save(DO_SENT, keepRows);
    var due = keepRows.filter(function (r) { return r.state === 'sent' && Number(r.D) + cardTakeBackAfter() + DO_POST_AFTER > secs; });
    if (!due.length || !routeOpen()) return Promise.resolve(0);
    var sent = 0;
    return due.reduce(function (chain, r) {
      return chain.then(function () {
        var open = Number(r.D) - cardDateMargin() > secs;
        var weeks = open
          ? (r.weeks || []).filter(function (w) { return w[0] >= thisWeek - 1 && now - (Number((r.posted || {})[w[0]]) || 0) >= CD_RESEND_MS; })
          : (r.weeks || []).concat(r.later || []).filter(function (w) { return w[0] === thisWeek && !(Number((r.posted || {})[w[0]]) > 0); });
        return weeks.reduce(function (ch, w) {
          return ch.then(function () {
            var m = /** @type {any} */ ({ v: 1, type: CD_TYPE, W: w[0], j: r.j, id: r.id, D: Number(r.D), token: r.token, tag: r.tag });
            m.sig = cdSign(m, w[2]);
            m.pad = cdPad(String(r.token).length);
            return deliverOverNostr(cidNprofile(w[1]), JSON.stringify(m)).then(function () {
              var rows = doSentRows();
              rows.forEach(function (x) { if (x.id === r.id) { x.posted = Object.assign({}, x.posted || {}); x.posted[w[0]] = Date.now(); } });
              save(DO_SENT, rows);
              sent += 1;
            }, function () {});
          });
        }, Promise.resolve());
      });
    }, Promise.resolve()).then(function () { return sent; });
  }

  function doOnConnect() {
    return doRenewAll().then(function () { return doSentPostAll(); }).then(function () { return doCopyGrants(); }).then(null, function () { return 0; });
  }

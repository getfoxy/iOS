  /* ---- Drop Off IDs: people the owner chose send money to its Cashu Card 2.3 ------------------------------------------------------
   *
   * The owner of a card gives a person a Drop Off ID: a code the person pastes into their own Foxy, which lets them drop off money for
   * that card and nothing more (docs/CARD-DELIVERY.md, "Drop Off IDs"). The rules chosen for it: one code per person, each
   * with its own box (1 to 8) and its own date each day, one date a day, up to eight people a card, the code holding the whole first
   * four weeks of keys, the person sees only "sent", a code nobody has used keeps renewing until the owner deletes it (while its card is
   * read at least every four weeks, `doUnread`), and a phone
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
  /* The most a copy read back may say of a grant's renewals (`seq`) and of the last week its box is in use (`lastWeek`, at most this many
   * weeks past now, which is past where any batch reaches, `DO_DAYS`): a copy saying more is not believed (red team P2-H12). */
  var DO_SEQ_MOST = 1000000;
  var DO_WEEKS_AHEAD = 6;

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
  /* Two more keys a code's g gives for any week W, so the person and the owner can reach each other in any week, not only the weeks of a
   * batch: the person posts a drop-off again to a(W) once a week after its pickup closes, signed by a(W), until the owner's phone says it
   * holds it (`doSentPostAll`); the owner's phone says so to k(W), signed by o (`doAckAll`). Nobody without g can post to either.
   *   a(W) = SHA-256("foxy-dropoff-again-v1" ‖ g ‖ W) mod n      k(W) = SHA-256("foxy-dropoff-got-v1" ‖ g ‖ W) mod n */
  function doAgainKey(gHex, W) { return cdHex64(doScalar('foxy-dropoff-again-v1', [gHex, cdU32(W)])); }
  /* The person's own mark on what they post in their box (box 1 to 8): a second signature, by q = SHA-256("foxy-dropoff-sign-v1" ‖ g) mod n,
   * over the message's digest (`cdDigest`) with that label before it. The box's own key s(W,j) comes from the week's name INBOX gives anybody
   * who taps the card; q only from the code. The owner's look keeps a message in a person's box only where both hold (08j-card-delivery.js
   * `cdOwnerLook`): nobody but that person (and the owner) can post there, or crowd them out, or post under their id. */
  var DO_SIGN_LABEL = 'foxy-dropoff-sign-v1';
  function doSignKey(gHex) { return cdHex64(doScalar(DO_SIGN_LABEL, [gHex])); }
  function doMarkDigest(m) { return sha256(cardAscii(DO_SIGN_LABEL).concat(cdDigest(m))); }
  function doMark(m, gHex) { return String(window.CashuTS.schnorrSignDigest(new Uint8Array(doMarkDigest(m)), doSignKey(gHex))).toLowerCase(); }
  /* A person's drop-offs in one box and week the owner's look keeps (`cdMail`'s cap for one tag there): their own Foxy posts at most
   * DO_PER_DATE_MOST a date, each to the weeks its pickup touches. */
  var DO_BOX_TAG_MOST = 40;
  /* Whether a grant's mark still counts for a drop-off of date D: always for a code in use; for a deleted one whose "ended" is out, for a
   * date it could have been given before the delete (sent then, read now for its take-back), and for any date of that person's (`doIsDateOf`,
   * with `cHex` the card secret it was made under) no later than the last date its batches ever gave (`doLastDate`). The person's Foxy may
   * not have heard the "ended" (a relay lost it, the owner's phone was offline after the delete or the reset) and sends from its last batch:
   * that money is locked to the card and comes back only to the owner, so it is filed, kept off the card, taken back after its date, and the
   * sender told it is safe (red team 2026-11-27, H1: it was dropped here, never filed, and its sender's Foxy posted it again for good). */
  function doMarkStill(grant, D, cHex) {
    if (!grant || grant.state !== 'deleted' || !(Number(grant.endedAt) > 0)) return true;
    // (a date is the first of the person's at least the hold away, at its own second of its day: up to two days past the hold)
    if (Number(D) <= Math.floor((Number(grant.deletedAt) || 0) / 1000) + cardHoldSecs() + 2 * 86400 + 60) return true;
    if (!cHex || !Number.isSafeInteger(Number(D)) || Number(D) > doLastDate(grant)) return false;
    try { return doIsDateOf(cHex, grant, Number(D)); } catch (e) { return false; }
  }
  /* The last date a grant's batches ever gave (`lastD`, kept at every share and renewal); for a row kept before it was (or one rebuilt from a
   * copy of the list, or heard again after a restore), the last a batch whose last week is `lastWeek` can give: a batch's weeks reach the week
   * of its last date less the margin (`doBatchFor`). */
  function doLastDate(grant) {
    var d = Number(grant && grant.lastD) || 0;
    if (d > 0) return d;
    return (Number(grant && grant.lastWeek) + 1) * CD_WEEK + cardDateMargin();
  }
  function doMarkOk(m, P) {
    if (!CD_SIG.test(String(m.mark || ''))) return false;
    try { return window.CashuTS.schnorrVerifyDigest(String(m.mark), new Uint8Array(doMarkDigest(m)), P) === true; } catch (e) { return false; }
  }
  function doAckKey(gHex, W) { return cdHex64(doScalar('foxy-dropoff-got-v1', [gHex, cdU32(W)])); }
  var DO_AGAIN_TYPE = 'foxy-dropoff-again';
  var DO_ACK_TYPE = 'foxy-dropoff-got';
  /* the most drop-offs posted again one person's look keeps for one week (`cdMail`), and the most the person's Foxy posts again in one week
   * (the soonest dates first: the rest the next week, once those are answered, `doSentPostAll`): a few, so that one person's posts cost a
   * look little whatever they hold */
  var DO_AGAIN_MOST = 8;
  // a card with no Drop Off ID on the list is sought at a(W) of the first this many codes of each box (08j-card-delivery.js `cdOwnerLook`)
  var DO_SEEK_GENS = 2;
  /* { v: 1, type: 'foxy-dropoff-again', C, id, tag, drop, sig, pad }: `drop` the drop-off as it went into the person's box, `C` the week of
   * a(C), the signature over [v, type, C, id, tag, SHA-256 of the drop-off's own signed fields] */
  function doAgainDigest(m) {
    var d = m.drop || {};
    return sha256(cdUtf8(JSON.stringify([Number(m.v), String(m.type), Number(m.C), String(m.id), String(m.tag), hexOf(cdDigest(d))])));
  }
  function doAgainOk(m, X) {
    if (!m || m.v !== 1 || m.type !== DO_AGAIN_TYPE || !Number.isInteger(m.C) || !CD_ID.test(String(m.id || '')) || !/^[0-9a-f]{32}$/.test(String(m.tag || ''))
        || !m.drop || typeof m.drop !== 'object' || !CD_SIG.test(String(m.sig || ''))) return false;
    try { return window.CashuTS.schnorrVerifyDigest(String(m.sig), new Uint8Array(doAgainDigest(m)), X) === true; } catch (e) { return false; }
  }
  /* { v: 1, type: 'foxy-dropoff-got', C, tag, ids, hs, sig }: the drop-offs of that person this phone holds safe, each by its id and the name
   * of its token (`hs`, `cdTh`: the person's Foxy lets one go only where that is its own token's), signed by o */
  function doAckDigest(m) { return sha256(cdUtf8(JSON.stringify([Number(m.v), String(m.type), Number(m.C), String(m.tag), (m.ids || []).map(String), (m.hs || []).map(String)]))); }
  function doAckOk(m, O) {
    if (!m || m.v !== 1 || m.type !== DO_ACK_TYPE || !Number.isInteger(m.C) || !Array.isArray(m.ids) || m.ids.length > DO_ACK_IDS
        || !Array.isArray(m.hs) || m.hs.length !== m.ids.length || !CD_SIG.test(String(m.sig || ''))) return false;
    try { return window.CashuTS.schnorrVerifyDigest(String(m.sig), new Uint8Array(doAckDigest(m)), O) === true; } catch (e) { return false; }
  }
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
   * After every change to a card's list, 1 to 30 minutes later (`cidCopyDelay`; not the Ecash ID's daily clock, 08e-cashu-id.js
   * `cidClockAt`, so a relay can tie the change to the recovery key by time: ECASH-ID.md, What the relays see), the whole list for that card,
   * deleted rows and all, goes to this seed's recovery key: { v, type: 'foxy-dropoff-grants', card, refundKey, index, ownerC, at,
   * grants: [{ id, j, gen, name, state, seq, lastWeek, deletedAt, at }] }. A phone restored from the words reads it back
   * (`doGrantsCopyOne`): every grant comes back as it was, a deleted one deleted, and a new code takes a generation above all of them. */
  var DO_COPY_DUE = 'foxy.card.dropoff.copy';
  var DO_COPY_TYPE = 'foxy-dropoff-grants';
  // (`now`: at once, as after a delete, so that a phone lost minutes later is not restored from a copy that still lists the person)
  function doCopySoon(cardKey, now) {
    var m = load(DO_COPY_DUE, {});
    var out = (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
    if (now) out[cardKey] = Date.now();
    else if (!(Number(out[cardKey]) > 0)) out[cardKey] = Date.now() + cidCopyDelay();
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
          // (nor without the refund key's index, which the reader needs and the phone's rule asks: not sent, and not due again)
          if (!file || !CD_HEX33.test(String(file.refundKey || '')) || !(Number.isInteger(file.refundIndex) && file.refundIndex >= 0)) { done(); return null; }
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

  /* A copy of a card's list read back after a restore (the Ecash ID's recovery inbox, `cidCopyOne`): believed only where this seed's words
   * give its refund key at its index, and only the grants whose tag the card secret worked out again from the words gives for their box
   * and generation. Each comes back as the copy has it, or stays as this phone has it where this phone's is newer (a higher `seq`; on
   * the same, deleted stands). An active one comes back held (`held`): not renewed until a look at this phone's own batches for it has
   * answered and heard no "ended" (`doRenewAll`), since a copy may be an older one than the last (a relay that kept back the newest, or a
   * delete made in the minutes before the phone was lost). Resolves 'merged', 'seen' or 'refused'. */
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
          // (a renewal count no grant reaches: not believed, P2-H12)
          if (!Number.isSafeInteger(seq) || seq < 0 || seq > DO_SEQ_MOST) return;
          if (mine && (Number(mine.seq) > seq || (Number(mine.seq) === seq && (mine.state === 'deleted' || g.state !== 'deleted')))) return;
          var row = /** @type {any} */ ({ id: String(g.id), card: j.card, j: g.j, gen: g.gen, name: String(g.name || '').slice(0, DO_NAME_MAX), at: Number(g.at) || Date.now(),
                      state: g.state, seq: seq, batchAt: mine ? Number(mine.batchAt) || 0 : 0,
                      // (no later than any batch reaches from now: a copy saying later would keep the box busy for good, P2-H12)
                      lastWeek: Math.max(0, Math.min(Number(g.lastWeek) || 0, cdWeekOf(cdNow()) + DO_WEEKS_AHEAD)), restored: true });
          if (g.state === 'active') row.held = true;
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
   * { gens: { gen: 'active' | 'ended' } for each generation heard (the newest batch's state; "ended" once any batch says so), seqs: { gen:
   * newest seq }, answered }: `answered` false where no relay answered the whole look, or a bound cut it short, so that nothing heard can be
   * taken to mean "never ended". Only batches signed by that generation's O are kept (`cdMail`), so nobody's junk crowds them out. */
  function doGensHeard(cHex, j, relays) {
    var none = { gens: /** @type {Object<number, string>} */ ({}), seqs: /** @type {Object<number, number>} */ ({}), answered: false };
    if (!routeOpen()) return Promise.resolve(none);
    var by = {}, tags = {};
    for (var gen = 0; gen < DO_GENS; gen++) {
      var o = doGrantKey(cHex, j, gen), g = doCodeSecret(o);
      by[gen] = { O: cdXOnly(BigInt('0x' + o)), g: g, seq: 0, state: '' };
      tags[doTag(g)] = gen;
    }
    return doBatchesHeard(Object.keys(by).map(function (gen) { return { tag: doTag(by[gen].g), O: by[gen].O, g: by[gen].g }; }), relays).then(function (h) {
      // (`cut`: the generations whose look was cut short, by a flood at their key: what they hold is not known, so none is taken as free)
      var out = { gens: /** @type {Object<number, string>} */ ({}), seqs: /** @type {Object<number, number>} */ ({}), answered: h.answered, cut: /** @type {Array<number>} */ ([]) };
      Object.keys(h.cut).forEach(function (tag) { if (tags[tag] !== undefined) out.cut.push(tags[tag]); });
      Object.keys(h.of).forEach(function (tag) {
        var gen = tags[tag];
        if (gen === undefined) return;
        out.gens[gen] = h.of[tag].state;
        out.seqs[gen] = h.of[tag].seq;
      });
      return out;
    });
  }

  /* This phone's own batches for some codes (`codes`: [{ tag, O, g }]), heard on their renewals keys this week, the three before and the
   * next (what a renewal or a delete posts to, `doBatchPost`, and what is posted again weekly): { of: { tag: { seq, state } }, answered, cut }.
   * `state` is "ended" where any batch heard says so (a code once ended never comes back), else the newest's. Kept only where O signed it.
   * Each code is asked in a REQ of its own, so a flood at one code's keys (its holder knows them) cuts that code alone (`cut`: { tag: true },
   * a REQ a relay cut short or a bound here cut): `answered` says only that enough relays answered (`relays`: two, to let go of a code held
   * after a restore). A code that is cut is not known: its caller never takes it as never ended. */
  function doBatchesHeard(codes, relays) {
    var none = { of: /** @type {Object<string, {seq: number, state: string}>} */ ({}), answered: false, cut: /** @type {Object<string, boolean>} */ ({}) };
    if (!routeOpen() || !codes.length) return Promise.resolve(none);
    var W0 = cdWeekOf(cdNow());
    var reqs = [], byTag = {};
    codes.forEach(function (x) {
      byTag[x.tag] = x;
      var keys = [];
      for (var W = W0 - CD_OWNER_WEEKS + 1; W <= W0 + 1; W++) keys.push(doChan(x.g, W));
      reqs.push({ tag: x.tag, keys: keys });
    });
    var since = Math.max(0, (W0 - CD_OWNER_WEEKS + 1) * CD_WEEK - 2 * 86400, cdNow() - CD_LOOK_MOST_SECS);
    var check = function (b) {
      var x = byTag[String(b.tag)];
      return { key: 'batch|' + String(b.tag), ok: function () { return x && doBatchOk(b, x.O, x.g) ? x.O : ''; } };
    };
    // (one REQ a code, four REQs a look)
    var looks = [];
    for (var i = 0; i < reqs.length; i += 4) looks.push(reqs.slice(i, i + 4));
    var out = { of: /** @type {Object<string, {seq: number, state: string}>} */ ({}), answered: true, cut: /** @type {Object<string, boolean>} */ ({}) };
    return looks.reduce(function (chain, some) {
      return chain.then(function () {
        return cdLook([], since, null, null, check, { relays: relays || 1, lanes: some.length, asks: some.map(function (q) { return q.keys; }) });
      }).then(function (bodies) {
        if (!bodies || !(bodies.relays >= (relays || 1))) out.answered = false;
        var cutAsks = (bodies && bodies.cutAsks) || [];
        some.forEach(function (q, at) {
          if (!bodies || bodies.whole || cutAsks === 'all' || cutAsks.indexOf(at) >= 0 || (bodies.cut && bodies.cut['batch|' + q.tag])) out.cut[q.tag] = true;
        });
        (bodies || []).forEach(function (body) {
          var b = null;
          try { b = JSON.parse(body); } catch (e) { b = null; }
          if (!b || !byTag[b.tag]) return;
          var had = out.of[b.tag] || { seq: 0, state: '' };
          var seq = Number(b.seq) || 0;
          var state = had.state === 'ended' || b.state === 'ended' ? 'ended' : (seq > had.seq ? b.state : had.state);
          out.of[b.tag] = { seq: Math.max(had.seq, seq), state: state };
        });
      });
    }, Promise.resolve()).then(function () { return out; });
  }
  // a box is in use while a grant in it is active, or deleted and its last batch's last week has not passed
  function doBoxBusy(r, week) { return r.state === 'active' || (r.state === 'deleted' && Number(r.lastWeek) >= week); }
  /* a person whose drop-offs may still be posted again to a(W) (`doSentPostAll`): their code in use, or ended within DO_ENDED_MS (their Foxy
   * goes on posting what it sent until this phone says it holds it) */
  function doAgainLooked(r, week) { return doBoxBusy(r, week) || (r.state === 'deleted' && Date.now() - (Number(r.deletedAt) || 0) < DO_ENDED_MS); }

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

  // the last of a batch's dates (0 for one with none)
  function doBatchLastD(b) { return (b && Array.isArray(b.dates) ? b.dates : []).reduce(function (m, d) { return Math.max(m, Number(d && d[0]) || 0); }, 0); }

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

  /* SHARE DROP OFF ID: a grant for `name` in the first free box, and its code. Resolves { code, name, j }. Refuses a ninth person.
   *
   * Before a box is given out, this phone's own batches for it are looked for on the relays (`doGensHeard`): the new code takes a
   * generation above every one heard as well as every one on the list, so a phone restored with no copy of its list never gives out the
   * twin of an old code (whose holder would read the new one's renewals). A code of this card's heard in that box that is not on the list
   * (given out by another phone on the same words, or before a restore) is put on the list, active or ended as heard, and the next box is
   * tried. Where that look does not answer, nothing is shared (`not-checked`). */
  function doShare(cardKey, name, label) {
    if (!CARD_DELIVERY) return Promise.reject(cdOffError('Drop Off IDs are not in this version of Foxy.'));
    var who = String(name || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, DO_NAME_MAX);
    if (!who) return Promise.reject(cardError('no-name', 'Give the person a name first.'));
    return doOwnerKeys(cardKey).then(function (k) {
      var week = cdWeekOf(cdNow());
      var tried = {};
      var cutBoxes = 0;
      var next = function () {
        var mine = doGrants().filter(function (r) { return r.card === cardKey; });
        var busy = {};
        mine.forEach(function (r) { if (doBoxBusy(r, week)) busy[r.j] = true; });
        var j = 0;
        for (var b = 1; b <= DO_PEOPLE; b++) if (!busy[b] && !tried[b]) { j = b; break; }
        // (every free box tried, and one or more of them flooded at a code's keys: that is not a full card, it is one not checked)
        if (!j && cutBoxes) throw cardError('not-checked', DO_NOT_CHECKED);
        if (!j) throw cardError('full', 'Eight people have a Drop Off ID for this card. Delete one to share another.');
        tried[j] = true;
        var listed = mine.filter(function (r) { return r.j === j; }).reduce(function (m, r) { return Math.max(m, Number(r.gen) + 1); }, 0);
        return doGensHeard(k.c, j).then(function (heard) {
          if (!heard.answered) throw cardError('not-checked', DO_NOT_CHECKED);
          // (a code of that box whose look was cut short, as by a flood at its keys, which its holder knows: what it holds is not known, so the next box)
          if (heard.cut.length) {
            cutBoxes += 1;
            console.log('[foxy] card: box ' + j + '’s old codes could not all be looked for; the next box is tried');
            return next();
          }
          // (codes of this card's in that box that this phone does not list: listed now, as heard; the box is not free if one is in use)
          var found = 0;
          Object.keys(heard.gens).forEach(function (x) {
            var gen = Number(x);
            var tag = doTag(doCodeSecret(doGrantKey(k.c, j, gen)));
            if (doGrants().some(function (r) { return r.id === tag; })) return;
            var row = /** @type {any} */ ({ id: tag, card: cardKey, j: j, gen: gen, name: '', at: Date.now(), state: heard.gens[gen] === 'ended' ? 'deleted' : 'active',
                                            seq: Number(heard.seqs[gen]) || 1, batchAt: 0, lastWeek: week + 5, restored: true });
            if (row.state === 'deleted') row.deletedAt = Date.now();
            doGrantPut(row);
            found += 1;
          });
          if (found) {
            console.log('[foxy] card: ' + found + ' Drop Off ID(s) of this card heard in box ' + j + ' that this phone did not list: listed now');
            return next();
          }
          var gen = Object.keys(heard.gens).reduce(function (m, x) { return Math.max(m, Number(x) + 1); }, listed);
          return doShareAt(cardKey, k, who, label, j, gen, week);
        });
      };
      return next();
    });
  }
  var DO_NOT_CHECKED = 'Foxy couldn’t check this card’s Drop Off IDs. Try again later. Nothing was shared.';

  // a grant for `who` in box j at generation `gen`, kept on the list, and its code
  function doShareAt(cardKey, k, who, label, j, gen, week) {
    if (gen >= DO_GENS) throw cardError('full', 'This card has given out too many Drop Off IDs. Reset it to start again.');
    var o = doGrantKey(k.c, j, gen);
    var g = doCodeSecret(o);
    var grant = /** @type {any} */ ({ id: doTag(g), card: cardKey, j: j, gen: gen, name: who, at: Date.now(), state: 'active', seq: 1, batchAt: Date.now(), lastWeek: 0 });
    var made = doBatchFor(grant, k, 'active', 1);
    grant.lastWeek = made.batch.weeks.length ? made.batch.weeks[made.batch.weeks.length - 1][0] : week;
    grant.lastD = doBatchLastD(made.batch);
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

  /* Delete: an "ended" batch posted, and no more renewals. The box rests until its last batch's weeks have passed. The "ended" batch is
   * posted again once a week (`doRenewAll`), so that a second phone on the same words, or this one restored from an older copy of its list,
   * hears it before it would renew the code. */
  function doDelete(cardKey, id) {
    if (!CARD_DELIVERY) return Promise.resolve(false);
    var g0 = doGrants().filter(function (r) { return r.card === cardKey && r.id === id && r.state === 'active'; })[0];
    if (!g0) return Promise.resolve(false);
    var grant = Object.assign({}, g0, { state: 'deleted', deletedAt: Date.now(), seq: Number(g0.seq) + 1, held: false, endedAt: 0 });
    doGrantPut(grant);
    // (the list's copy at once, not a while later: a phone lost in the minutes after a delete is never restored from a copy that lists the person)
    doCopySoon(cardKey, true);
    return doEndPost(grant).then(function () { return doCopyGrants(); }).then(function () { return true; }, function () { return true; });
  }

  // an "ended" batch for a deleted grant, posted (signed with the c it was made under: no trust in the card's present c is needed to end it)
  function doEndPost(grant, seq) {
    return doEndKeys(grant.card).then(function (k) {
      var made = doBatchFor(grant, k, 'ended', Number(seq) || Number(grant.seq) || 1);
      return doBatchPost(made.g, made.batch).then(function (n) {
        if (n > 0) {
          var cur = doGrants().filter(function (r) { return r.id === grant.id; })[0];
          if (cur) doGrantPutQuiet(Object.assign({}, cur, { endedAt: Date.now(), seq: Math.max(Number(cur.seq) || 0, Number(made.batch.seq) || 0) }));
        }
        return n;
      });
    });
  }
  // a grant's row written with no copy of the list set (what only this phone needs to know: when it last posted)
  function doGrantPutQuiet(row) {
    var rows = doGrants().filter(function (r) { return r.id !== row.id; });
    rows.push(row);
    mustSave(DO_GRANTS, rows);
  }
  // the c a card's grants were made under and its refund key, for an "ended" batch: held on this phone, trusted now or not
  function doEndKeys(cardKey) {
    var row = cardsOnFile()[cardKey];
    if (!row || !CD_HEX33.test(String(row.refundKey || ''))) return Promise.reject(cardError('not-yours', 'Only the phone that owns a card can end its Drop Off IDs.'));
    return cardSecretsLoad(cardKey).then(function () {
      var held = cardSecretsHeld[cardKey];
      if (!Array.isArray(held) || !held.length) throw cardError('keys-needed', CARD_KEYS_CHECK_WORDS);
      return { c: held[held.length - 1].c, R: String(row.refundKey).toLowerCase(), row: row };
    });
  }

  /* Whenever Foxy is open and has a route: a grant whose batch is a week old gets a new one (an unused code keeps renewing), a grant held
   * after a restore (`held`) is looked into, and a deleted one's "ended" is posted again once a week for DO_ENDED_MS.
   *
   * Nothing is renewed, and nothing held is let go, before a look at this phone's own batches for that code has answered (`doBatchesHeard`):
   * one that says "ended" (a delete made on another phone on the same words, or before a restore from an older copy of the list) ends the
   * code here too, for good; one with a newer renewal than this phone's (another phone's) is renewed above it. A look that does not answer
   * leaves everything as it was, to be tried at the next connect. Resolves how many codes were renewed. */
  var DO_ENDED_MS = 52 * 7 * 24 * 3600 * 1000;
  /* A grant whose card this phone has not read for DO_UNREAD_MS (its last read, `cardSeenNote`, or the grant's own making where there is no
   * read since): not renewed until the card is read again, so a card reset or claimed at another phone, whose key no card holds any more,
   * stops taking drop-offs within the four weeks of the person's last batch (red team 2026-11-27, M1). A pickup proof the card's own key
   * signed (`heardAt`, 08j-card-delivery.js `cdProofArrived`) says a card holds that key as well as a read does. Nothing is ended: the next
   * read of the card renews it at once (its batch is old by then). */
  var DO_UNREAD_MS = 28 * 24 * 3600 * 1000;
  function doUnread(r) {
    var seen = cardSeenAll()[r.card];
    var last = Math.max(Number(seen && seen.at) || 0, Number(r.at) || 0);
    cdRows().forEach(function (x) { if (x.card === r.card) last = Math.max(last, Number(x.heardAt) || 0); });
    return Date.now() - last >= DO_UNREAD_MS;
  }
  function doRenewAll() {
    if (!CARD_DELIVERY) return Promise.resolve(0);
    var nowMs = Date.now();
    var due = doGrants().filter(function (r) {
      if (r.state === 'active') return !!r.held || nowMs - (Number(r.batchAt) || 0) >= DO_RENEW_MS;
      return r.state === 'deleted' && nowMs - (Number(r.endedAt) || 0) >= DO_RENEW_MS && nowMs - (Number(r.deletedAt) || 0) < DO_ENDED_MS;
    });
    if (!due.length || !routeOpen()) return Promise.resolve(0);
    return due.reduce(function (chain, g0) {
      return chain.then(function (n) {
        return doEndKeys(g0.card).then(function (k) {
          var o = doGrantKey(k.c, g0.j, g0.gen), g = doCodeSecret(o);
          // (a code held after a restore is let go only on the word of two relays that answered the whole look: one may have lost the "ended")
          return doBatchesHeard([{ tag: g0.id, O: cdXOnly(BigInt('0x' + o)), g: g }], g0.held ? 2 : 1).then(function (h) {
            var heard = h.of[g0.id] || { seq: 0, state: '' };
            // (an "ended" heard stands whatever else; anything less from a look not answered whole, or cut short at that code, changes nothing)
            if (heard.state !== 'ended' && (!h.answered || h.cut[g0.id])) { console.log('[foxy] card: a Drop Off ID was not renewed: its own batches could not be looked for'); return n; }
            var cur = doGrants().filter(function (r) { return r.id === g0.id; })[0];
            if (!cur) return n;
            var seq = Math.max(Number(cur.seq) || 0, heard.seq);
            if (cur.state === 'deleted' || heard.state === 'ended') {
              if (cur.state !== 'deleted') {
                console.log('[foxy] card: a Drop Off ID was ended on another phone or before a restore: it stays ended');
                cur = Object.assign({}, cur, { state: 'deleted', deletedAt: Date.now(), seq: seq, held: false, endedAt: 0,
                                              lastWeek: Math.max(Number(cur.lastWeek) || 0, cdWeekOf(cdNow()) + 5) });
                doGrantPut(cur);
              }
              // (above a renewal heard from another phone, so that the person's Foxy reads "ended" whichever it heard)
              return doEndPost(cur, heard.state === 'ended' ? seq : seq + 1).then(function () { return n; }, function () { return n; });
            }
            // (its card not read for four weeks: looked into as ever, for an "ended", but not renewed until it is read, `doUnread`)
            if (doUnread(cur)) { console.log('[foxy] card: a Drop Off ID is not renewed: its card has not been read for four weeks'); return n; }
            // (only the phone whose words own the card renews it: the c must be trusted now, `doOwnerKeys`)
            return doOwnerKeys(g0.card).then(function (k2) {
              var made = doBatchFor(cur, k2, 'active', seq + 1);
              var lastWeek = made.batch.weeks.length ? made.batch.weeks[made.batch.weeks.length - 1][0] : cur.lastWeek;
              doGrantPut(Object.assign({}, cur, { seq: seq + 1, batchAt: Date.now(), held: false, lastWeek: Math.max(Number(cur.lastWeek) || 0, lastWeek),
                                                  lastD: Math.max(Number(cur.lastD) || 0, doBatchLastD(made.batch)) }));
              return doBatchPost(made.g, made.batch).then(function () { return n + 1; });
            });
          });
        }).then(null, function () { return n; });
      });
    }, Promise.resolve(0));
  }

  /* RESET of a card (08a-flashcard.js `cardForget`): its Drop Off IDs end with its old key. Each is deleted here at once and for good (no
   * renewal, after a restart too), and its "ended" posted (and again weekly, `doRenewAll`): the people's Foxys say so, and nothing more is
   * sent to a key no card holds. Answers how many were ended. */
  function doCardReset(cardKey) {
    var live = doGrants().filter(function (r) { return r.card === cardKey && r.state === 'active'; });
    live.forEach(function (g0) {
      var grant = Object.assign({}, g0, { state: 'deleted', deletedAt: Date.now(), seq: Number(g0.seq) + 1, held: false, endedAt: 0,
                                          lastWeek: Math.max(Number(g0.lastWeek) || 0, cdWeekOf(cdNow())) });
      doGrantPut(grant);
      if (CARD_DELIVERY) setTimeout(function () { doEndPost(grant).then(null, function () {}); }, 0);
    });
    if (live.length) console.log('[foxy] card: ' + live.length + ' Drop Off ID(s) of a card that was reset are ended');
    return live.length;
  }

  /* A drop-off heard in box j of a card's week (the owner's look, `cdOwnerLook`), filed as money for the card from that person only after
   * every check a reader makes but the date's (`cdCheckPieces`: the card's mint and unit, a keyset of that mint, the mint's proof under its
   * key, UNSPENT), with every secret rebuilt from the owner's c for its date, its date one of that person's and not far off, its pieces as
   * Foxy makes them (`cdDropShape`), and no more than DO_PER_DATE of theirs for one date going on the card. A drop-off that is money but breaks a rule of
   * the card's (not their date, dust, too many) is filed 'kept': never written to the card, taken back after its date. One the mint
   * could not be asked about is filed unchecked and waits for its check (`cdRecheck`): nothing unchecked is ever written to a card or
   * shown. One the mint refuses is not filed. A box with no grant here (a phone restored without its list) finds the grant by the
   * drop-off's tag, and it resumes at once. Resolves what became of it: 'filed', 'had' (filed already), 'spent' (the mint says every
   * piece is spent: safe whatever becomes of any copy), 'refused' (not filed: pieces that cannot be the card's, or the mint's proof does not
   * hold) or '' (not now, for a reason that may pass: a clock ahead, the mint not answering, a keyset not known yet, a bound: heard again
   * at a later look). Only 'spent', and a filed row whose copy is made, ever tell its sender's Foxy to let go (`doAckAll`). */
  /* Tokens refused this session for what they are (the mint's proof not holding, a keyset the mint does not list): the same token posted
   * again under other ids is passed over before any work is done on it. Kept by the token's whole name (`cdTh`), never by its pieces' nonces:
   * somebody else's token with a person's nonces and spoiled signatures poisons nothing of theirs. { name: true }, at most DO_REFUSED_MOST. */
  var DO_REFUSED_MOST = 4096;
  var doRefused = /** @type {Object<string, boolean>} */ ({});
  var doRefusedCount = 0;
  function doRefuse(th) {
    if (doRefusedCount > DO_REFUSED_MOST) { doRefused = {}; doRefusedCount = 0; }
    if (th && !doRefused[th]) { doRefused[th] = true; doRefusedCount += 1; }
  }
  // whether two lists of nonces hold the same ones
  function doSameNonces(a, b) {
    var x = (a || []).slice().sort(), y = (b || []).slice().sort();
    return x.length === y.length && x.every(function (n, i) { return n === y[i]; });
  }
  var DO_PER_DATE = 2;
  var DO_NO_PROOF = 'it came without the mint’s proof';
  function doIncoming(cardKey, j, m) {
    var file = cardsOnFile()[cardKey];
    var held = cardSecretsHeld[cardKey];
    if (!file || !Array.isArray(held) || !held.length || !(j >= 1 && j <= DO_PEOPLE)) return Promise.resolve('');
    var c = held[held.length - 1].c, R = String(file.refundKey).toLowerCase();
    var D = Number(m.D);
    // (a date further off than any a person is given is no drop-off of Foxy's now: a clock ahead may say so; heard again later)
    if (!Number.isSafeInteger(D)) return Promise.resolve('refused');
    if (D > cdNow() + cardHoldSecs() + 2 * 86400) return Promise.resolve('');
    var info = null;
    try { info = FoxyWallet.tokenInfo(m.token); } catch (e) { info = null; }
    var ps = (info && info.proofs) || [];
    if (!ps.length || ps.length > CD_PIECES_MOST) return Promise.resolve('refused');
    // (a token refused already this session for what it is: passed over before any work)
    var th = cdTh(m.token);
    if (doRefused[th]) return Promise.resolve('refused');
    var keys = cardKeysFrom(cardKey, c, R, D);
    var nonces = [];
    for (var i = 0; i < ps.length; i++) {
      var parts = cardSecretParts(ps[i].secret);
      var built = '';
      try { built = parts ? cardSecret(parts.nonce, keys.key, D, keys.refund, CARD_FORMAT_ALL) : ''; } catch (e2) { built = ''; }
      if (!built || built !== String(ps[i].secret)) return Promise.resolve('refused');
      nonces.push(parts ? parts.nonce : '');
    }
    var tag = String(m.tag || '');
    /* (filed already: 'had' only where a row holds exactly these pieces, from this very tag. One sharing pieces with another row (a twin a
     * holder had the mint sign for a secret it read, or its own pieces again) is filed all the same, from its own tag, kept off the card:
     * whatever of it the mint says is unspent comes back to the owner after its date. Another token under an id already filed is another
     * drop-off: filed under an id of its own) */
    var rows = cdRows();
    if (rows.some(function (r) { return r.stag === tag && (r.th === th || doSameNonces(r.nonces, nonces)); })) return Promise.resolve('had');
    var grant = doGrants().filter(function (r) { return r.card === cardKey && r.j === j && r.id === tag; })[0];
    return (grant ? Promise.resolve(grant) : doFoundAgain(cardKey, c, j, tag, D)).then(function (g) {
      return doFile(cardKey, c, j, m, D, info, ps, nonces, keys, g || null, th);
    });
  }

  /* A phone restored without its list (or with a copy older than the grant) hears a drop-off under a tag it does not have: the grant is
   * found again by the generation whose tag it is, and resumes at once (as chosen) only where the drop-off is fresh (made in the last
   * eight days, by its date) and a look at this phone's own batches for it on the relays answered and heard no "ended": an old drop-off
   * posted again, or the last one of a person deleted before the restore, brings nobody back. Where that look did not answer, it is put
   * on the list held (`held`): not renewed until a look answers (`doRenewAll`). A deleted one is put back on the list as deleted.
   * Resolves the grant, or null. */
  function doFoundAgain(cardKey, c, j, tag, D) {
    if (!/^[0-9a-f]{32}$/.test(tag)) return Promise.resolve(null);
    var gen = -1;
    for (var x = 0; x < DO_GENS && gen < 0; x++) if (doTag(doCodeSecret(doGrantKey(c, j, x))) === tag) gen = x;
    if (gen < 0) return Promise.resolve(null);
    var fresh = D - cardHoldSecs() >= cdNow() - 8 * 86400;
    return doGensHeard(c, j, 2).then(function (heard) {
      // (heard while that look was out)
      var had = doGrants().filter(function (r) { return r.id === tag; })[0];
      if (had) return had;
      if (heard.gens[gen] === 'ended') {
        var gone = { id: tag, card: cardKey, j: j, gen: gen, name: '', at: Date.now(), state: 'deleted', seq: 1, batchAt: 0, deletedAt: Date.now(), lastWeek: cdWeekOf(cdNow()) + 5, restored: true };
        doGrantPut(gone);
        console.log('[foxy] card: a Drop Off ID heard again after a restore was ended before it: it stays ended');
        return gone;
      }
      if (!fresh) { console.log('[foxy] card: an old drop-off was heard again after a restore: its Drop Off ID is not brought back by it'); return null; }
      var grant = /** @type {any} */ ({ id: tag, card: cardKey, j: j, gen: gen, name: '', at: Date.now(), state: 'active', seq: Number(heard.seqs[gen]) || 1, batchAt: 0,
                                        lastWeek: cdWeekOf(cdNow()) + 5, restored: true });
      if (!heard.answered || heard.cut.indexOf(gen) >= 0) grant.held = true;
      doGrantPut(grant);
      console.log('[foxy] card: a Drop Off ID found again by its box after a restore; ' + (grant.held ? 'held until its own batches can be looked for' : 'it resumes'));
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

  /* A drop-off filed. Where some of its pieces are held by another row too (a twin another holder had the mint sign for a secret it read,
   * or pieces filed before), it is filed in two: the rest, from its own tag, as any drop-off (going on the card where nothing else keeps it
   * off); and the shared pieces alone, kept off the card, so whatever of them the mint says is unspent comes back to the owner after its
   * date. Where every piece is shared, the whole is kept. */
  function doFile(cardKey, c, j, m, D, info, ps, nonces, keys, grant, th) {
    // (bounded before anything is asked of the mint)
    var full = doRoom(grant, D);
    if (full) { console.log('[foxy] card: a drop-off was not filed now: ' + full); return Promise.resolve(''); }
    var mint = canonicalMint(String((info && info.mint) || ''));
    var unit = unitOf(info && info.unit) || 'sat';
    var SHARED = 'pieces another drop-off holds too';
    // which of its pieces another row holds
    var heldBy = function (rows) { var h = {}; rows.forEach(function (r) { (r.nonces || []).forEach(function (n) { h[n] = true; }); }); return h; };
    var split = function (h) {
      var mine = [], shared = [];
      nonces.forEach(function (n, i) { (h[n] ? shared : mine).push(i); });
      return { mine: mine, shared: shared };
    };
    var parts = split(heldBy(cdRows()));
    var tokenOf = function (idx) { return encodeToken(mint, idx.map(function (i) { return ps[i]; }), unit); };
    /* what keeps it off the card, though it may be money: no Drop Off ID or a deleted one, not one of that person's dates, every piece held
     * by another row, dust, or one too many for the date */
    var keep = '';
    if (!grant) keep = 'no Drop Off ID of this card';
    else if (grant.state === 'deleted') keep = 'its Drop Off ID was deleted';
    else if (!doIsDateOf(c, grant, D)) keep = 'not a date of theirs';
    else if (!parts.mine.length) keep = SHARED;
    var own = parts.shared.length && parts.mine.length ? tokenOf(parts.mine) : m.token;
    if (!keep) keep = cdDropShape(own, cdMostPiece(cardKey, unit));
    if (!keep && grant && cdRows().filter(function (r) { return r.incoming && (r.state === 'out' || r.state === 'oncard') && r.from === grant.id && Number(r.D) === D; }).length >= DO_PER_DATE) keep = 'too many for one date';
    // (worth no more than the mint charges to take it back: refused, never filed, since it could never come back, `cdCheckLocal`)
    return cdCheckPieces(cardKey, doCardLike(cardKey), { mint: mint, unit: unit, token: m.token }, true).then(function (why) {
      // (some of it spent: where that is all in the shared pieces, the rest is asked about on its own)
      if (why === 'the mint says some of it is spent' && !keep && parts.shared.length && parts.mine.length) {
        return cdCheckPieces(cardKey, doCardLike(cardKey), { mint: mint, unit: unit, token: own }, true).then(function (w2) { return w2 ? why : ''; });
      }
      return why;
    }).then(function (why) {
      var unasked = CD_UNANSWERED.indexOf(why) >= 0;
      /* (pieces the card's for that date, by every secret, that came without the mint's proof (a sender's Foxy posts what it made that way
       * all the same, marked `misfit`, red team 2026-11-27, L3): never on the card, never shown as money, but filed 'kept' so the mint
       * itself judges them at the take-back after their date, a few tries at the most, `cdTakeBack`. As few as wait for the mint's word) */
      var noProof = why === 'the mint’s proof does not hold' && m.misfit === 1 && !doWaitRoom(grant);
      if (noProof) { keep = DO_NO_PROOF; why = ''; }
      if (why && !unasked) {
        console.log('[foxy] card: a drop-off was refused: ' + why);
        if (why === CD_SPENT_ALL) return 'spent';
        // (what the pieces are, not what the moment is: never checked again this session)
        if (why === 'the mint’s proof does not hold' || why === 'a keyset not of that mint and unit') { doRefuse(th); return 'refused'; }
        // (some of it spent, the rest not: filed, kept off the card, so the rest comes back to the owner after its date)
        if (why !== 'the mint says some of it is spent') return '';
        keep = keep || 'some of it is spent';
        why = '';
      }
      // (its pieces not checked here at all: left on the relays for a look from the card's mint)
      if (unasked && why !== 'the mint did not answer') { console.log('[foxy] card: a drop-off was left for a later look: ' + why); return ''; }
      var wait = unasked ? doWaitRoom(grant) : '';
      if (wait || doRoom(grant, D)) { console.log('[foxy] card: a drop-off was not filed now: ' + (wait || doRoom(grant, D))); return ''; }
      // (heard again while this check was out)
      var tag2 = String(m.tag || '');
      var now2 = cdRows();
      if (now2.some(function (r) { return r.stag === tag2 && (r.th === th || doSameNonces(r.nonces, nonces)); })) return 'had';
      // (shared since: as it is now)
      var p2 = split(heldBy(now2));
      if (!p2.mine.length && !keep) keep = SHARED;
      var two = !keep && p2.shared.length > 0 && p2.mine.length > 0;
      // (the row's own id: the one it was posted under, or, where another drop-off was filed under that one, one made from both)
      var rowId = now2.some(function (r) { return r.id === m.id; }) ? hexOf(sha256(cdUtf8(String(m.id) + '|' + th)).slice(0, 16)) : String(m.id);
      if (keep) console.log('[foxy] card: a drop-off is kept off the card and comes back after its date: ' + keep);
      if (two) console.log('[foxy] card: ' + p2.shared.length + ' piece(s) of a drop-off another drop-off holds too are kept off the card; the rest goes on it');
      var mainIdx = two ? p2.mine : nonces.map(function (n, i) { return i; });
      var row = function (id, idx, token, state, why2, rowTh, weeks) {
        // (`sid`, `stag`, `th`: the id, tag and token it was heard under, what its sender's Foxy is told it by, `doAckAll`)
        return { id: id, sid: String(m.id), stag: tag2, th: rowTh, card: cardKey, mint: mint, unit: unit, amount: sumProofs(idx.map(function (i) { return ps[i]; })), D: D,
                 // (checked and going on the card: posted to box 0, with the owner's mark, for readers: 08j-card-delivery.js `cdPostAll`)
                 at: cdNow(), weeks: weeks, token: token, nonces: idx.map(function (i) { return nonces[i]; }), key: keys.key, refund: keys.refund,
                 state: state, why: why2 || undefined, posted: {}, tries: 0, incoming: true, checked: !unasked, checkedAt: unasked ? 0 : Date.now(),
                 from: grant ? grant.id : '', noProof: noProof || undefined,
                 // (not answered for: asked again after a pause, 08j-card-delivery.js `cdRecheck`)
                 checks: 0, nextCheck: unasked ? cdRecheckLater(0) : 0, copyAt: Date.now() + cidCopyDelay() };
      };
      // (written as any other list is, never from the store's reserve kept for money steps: refused, it is filed at a later look)
      var put = cdPutSoft(row(rowId, mainIdx, two ? tokenOf(p2.mine) : m.token, keep ? 'kept' : 'out', keep, th, (!keep && !unasked) ? cdWeeksFor(cdNow(), D) : []));
      if (put && two) {
        var sharedToken = tokenOf(p2.shared);
        put = cdPutSoft(row(hexOf(sha256(cdUtf8(rowId + '|shared')).slice(0, 16)), p2.shared, sharedToken, 'kept', SHARED, cdTh(sharedToken), []));
      }
      return put ? 'filed' : '';
    });
  }

  /* The owner's word to each person whose drop-offs it heard in a look (08j-card-delivery.js `cdOwnerLook`): the ids of those this phone holds
   * safe, posted to k(W) of this week signed by o, so that the person's Foxy stops posting them (`doSentPostAll`). Safe: filed here and its
   * copy at the recovery key already (`cdCopyAll`, so a restore from the words brings it back), or finished (on the card, back, spent), or
   * every piece of it spent by the mint's word. Never one refused, whatever the reason (a refusal may pass: a keyset not known yet, a clock):
   * its person's Foxy keeps it and posts it again. Only ids this phone filed under that very id are named, never one heard only. One that is
   * not safe yet is said at a later look, as its person goes on posting it. At most once in DO_ACK_MS for one person unless there is
   * something new to say. Answers how many were posted. */
  var DO_ACK_AT = 'foxy.card.dropoff.acked';
  var DO_ACK_IDS = 128;
  var DO_ACK_MS = 20 * 3600 * 1000;
  function doAckAll(drops) {
    var tags = Object.keys(drops || {});
    if (!CARD_DELIVERY || !tags.length || !routeOpen()) return Promise.resolve(0);
    var rows = cdRows();
    // (a row of exactly that token, heard from that very tag, its copy made or its money finished)
    var safe = function (tag, th) {
      var r = rows.filter(function (x) { return x.th === th && x.stag === tag; })[0];
      if (!r) return false;
      return Number(r.copiedAt) > 0 || ['oncard', 'back', 'spent', 'dust'].indexOf(r.state) >= 0;
    };
    var m0 = load(DO_ACK_AT, {});
    var said = (m0 && typeof m0 === 'object' && !Array.isArray(m0)) ? m0 : {};
    var W0 = cdWeekOf(cdNow());
    var sent = 0;
    return tags.reduce(function (chain, tag) {
      return chain.then(function () {
        var x = drops[tag];
        // (a code sought with no list, as after a restore, is named by its box and generation: `cdOwnerLook`)
        var grant = doGrants().filter(function (r) { return r.id === tag && r.card === x.card; })[0]
          || ((x.j >= 1 && x.gen >= 0) ? { id: tag, card: x.card, j: x.j, gen: x.gen } : null);
        if (!grant) return null;
        // (each heard drop-off by its id and its token's name; 'spent' only for the very token heard, which its person's Foxy holds to its own)
        var entries = Object.keys(x.ids).map(function (k) { return x.ids[k]; }).filter(function (e) {
          return CD_ID.test(e.id) && /^[0-9a-f]{32}$/.test(String(e.th)) && (e.said === 'spent' || safe(tag, e.th));
        }).sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : (a.th < b.th ? -1 : 1); });
        if (!entries.length) return null;
        var ids = entries.map(function (e) { return e.id; });
        var hsAll = entries.map(function (e) { return e.th; });
        var last = said[tag] || {};
        var before = {};
        (Array.isArray(last.ids) ? last.ids : []).forEach(function (id) { before[id] = true; });
        if (Date.now() - (Number(last.at) || 0) < DO_ACK_MS && ids.every(function (id, i) { return before[id + '|' + hsAll[i]]; })) return null;
        return cardSecretsLoad(x.card).then(function () {
          var held = cardSecretsHeld[x.card];
          if (!Array.isArray(held) || !held.length) return null;
          var o = doGrantKey(held[held.length - 1].c, grant.j, grant.gen);
          var g = doCodeSecret(o);
          if (doTag(g) !== tag) return null;
          var to = cidNprofile(cdXOnly(BigInt('0x' + doAckKey(g, W0))));
          var chunks = [];
          for (var i = 0; i < ids.length && chunks.length < 4; i += DO_ACK_IDS) chunks.push({ ids: ids.slice(i, i + DO_ACK_IDS), hs: hsAll.slice(i, i + DO_ACK_IDS) });
          return chunks.reduce(function (ch, some) {
            return ch.then(function () {
              var m = /** @type {any} */ ({ v: 1, type: DO_ACK_TYPE, C: W0, tag: tag, ids: some.ids, hs: some.hs });
              m.sig = String(window.CashuTS.schnorrSignDigest(new Uint8Array(doAckDigest(m)), o)).toLowerCase();
              return deliverOverNostr(to, JSON.stringify(m)).then(function () { sent += 1; });
            });
          }, Promise.resolve()).then(function () {
            var n = load(DO_ACK_AT, {});
            var out = (n && typeof n === 'object' && !Array.isArray(n)) ? n : {};
            out[tag] = { at: Date.now(), ids: ids.slice(0, 4 * DO_ACK_IDS).map(function (id, i) { return id + '|' + hsAll[i]; }) };
            save(DO_ACK_AT, out);
          });
        }).then(null, function (e) { console.warn('[foxy] card: a person was not told their drop-offs are safe yet:', (e && e.message) || e); });
      });
    }, Promise.resolve()).then(function () { return sent; });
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
    // (an "ended" one stays ended: a code once ended never comes back, whatever renewal a phone posts after it)
    var batch = (had && (had.batch.state === 'ended' || Number(had.batch.seq) > Number(r.batch.seq))) ? had.batch : r.batch;
    var row = { tag: r.tag, g: r.g, O: r.O, label: r.label, name: String(name || r.label || '').trim().slice(0, DO_NAME_MAX) || r.label, batch: batch, at: (had && had.at) || Date.now() };
    doIdPut(row);
    return { tag: row.tag, name: row.name, label: row.label, state: batch.state };
  }

  /* The newest batch for a saved code, from the relays: this week's renewals key and last week's, only those its O signed (`cdMail`), so
   * nobody's junk crowds them out. An "ended" one, heard once, stands for good: no renewal after it (from a second phone on the same words
   * that had not heard of the delete, or one restored from an older list) brings the code back. Resolves its state. */
  function doRefresh(tag) {
    if (!CARD_DELIVERY) return Promise.reject(cdOffError('Drop Off IDs are not in this version of Foxy. Nothing was sent.'));
    var row = doIds().filter(function (x) { return x.tag === tag; })[0];
    if (!row) return Promise.reject(cardError('unknown', 'That Drop Off ID is not saved here.'));
    if (!routeOpen()) return Promise.resolve(row.batch.state);
    var W0 = cdWeekOf(cdNow());
    var check = function (b) { return { key: 'batch', ok: function () { return b.tag === row.tag && doBatchOk(b, row.O, row.g) ? row.O : ''; } }; };
    return cdLook([doChan(row.g, W0 - 1), doChan(row.g, W0)], Math.max(0, (W0 - 1) * CD_WEEK - 2 * 86400), null, null, check).then(function (bodies) {
      var best = row.batch;
      (bodies || []).forEach(function (b) {
        var j = null;
        try { j = JSON.parse(b); } catch (e) { j = null; }
        if (!j || best.state === 'ended' || !doBatchOk(j, row.O, row.g)) return;
        if (j.state === 'ended' || Number(j.seq) > Number(best.seq)) best = j;
      });
      // (`heardAt`: when a look last answered whole, what `doSend` asks of a batch some days old)
      var answered = !!(bodies && bodies.answered);
      var cur = doIds().filter(function (x) { return x.tag === tag; })[0] || row;
      if (best !== row.batch || answered) doIdPut(Object.assign({}, cur, best !== row.batch ? { batch: best } : {}, answered ? { heardAt: Date.now() } : {}));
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
  /* (a batch more than a few days old is sent from only where a look for a newer one, or an "ended", answered just now (`doRefresh`, asked
   * here where the app has not just asked it): otherwise the code may have been deleted, or the card reset, without this phone hearing it,
   * red team 2026-11-27, H1) */
  function doStale(row) { return cdNow() - (Number(row.batch && row.batch.issued) || 0) > DO_STALE_SECS && !(Date.now() - (Number(row.heardAt) || 0) < DO_HEARD_FRESH_MS); }
  function doSend(tag, amount) {
    if (!CARD_DELIVERY) return Promise.reject(cdOffError('Drop Off IDs are not in this version of Foxy. Nothing was sent.'));
    var row0 = doIds().filter(function (x) { return x.tag === tag; })[0];
    if (!row0) return Promise.reject(cardError('unknown', 'That Drop Off ID is not saved here.'));
    return (doStale(row0) && routeOpen() ? doRefresh(tag).then(null, function () { return null; }) : Promise.resolve(null)).then(function () { return doSendNow(tag, amount); });
  }
  function doSendNow(tag, amount) {
    var row = doIds().filter(function (x) { return x.tag === tag; })[0];
    if (!row) return Promise.reject(cardError('unknown', 'That Drop Off ID is not saved here.'));
    var b = row.batch;
    if (b.state === 'ended') return Promise.reject(cardError('ended', 'The card’s owner ended this Drop Off ID. Nothing was sent.'));
    if (b.state !== 'active') return Promise.reject(cardError('paused', 'This Drop Off ID is paused. Ask the card’s owner to tap the card on their phone. Nothing was sent.'));
    var pick = /** @type {any} */ (doDateNow(b));
    if (!pick) return Promise.reject(cardError('expired', 'This Drop Off ID needs renewing. Ask the card’s owner to tap the card on their phone. Nothing was sent.'));
    if (doStale(row)) return Promise.reject(cardError('not-checked', 'Foxy couldn’t check this Drop Off ID is still in use. Try again when you’re online, or ask them to share it again. Nothing was sent.'));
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
      // (worth no more than the mint charges to take it in: the card's owner would refuse it, and it could never come back to anyone)
      if (!(want - feeForInputs(w, denominations.length) > 0)) throw cardError('too-small', DO_TOO_SMALL);
      return FoxyWallet.sendToken(want, { unit: unit, lockTo: pick.key, lockUntil: pick.D, refundTo: pick.refund, sigAll: true,
                                          denominations: denominations, purpose: 'card' }).then(function (made) { return { w: w, made: made }; });
    }).then(function (x) {
      var made = x.made;
      // (with what posting it again needs whatever becomes of the saved code: its g and O, and the card's mint)
      var out = { id: cdId(), tag: tag, D: pick.D, at: cdNow(), weeks: pick.weeks, later: pick.later, j: b.j, token: made.token, amount: cardMade(made), unit: unit,
                  posted: {}, state: 'sent', g: row.g, O: row.O, mint: canonicalMint(b.mint) };
      var rows = doSentRows().concat([out]);
      mustSave(DO_SENT, rows);
      try { amendTx(made.hash, { memo: 'drop off for ' + (row.name || row.label || 'a card') }); } catch (e3) {}
      /* (made without the mint's proof on its pieces: posted all the same, marked `misfit`, so that the card's owner files it, keeps it off
       * the card and takes it back after its date; kept here unposted, the owner never heard of it, red team 2026-11-27, L3. Locked not as
       * the card's keys for that date say (a secret not the card's, too many pieces): no owner's look could ever file it, nor anyone take
       * it back, so it is kept here, never posted, and said so plainly, N1 recheck) */
      var problem = cdMadeProblem(x.w, made.token, { key: pick.key, refund: pick.refund }, pick.D);
      if (problem && problem !== 'proof') {
        doSentAmend(out.id, { state: 'kept', misfit: true });
        throw cardError('misfit-kept', 'That money was made, but it isn’t locked the way the card takes it. It can’t go on the card, and it can’t come back to you or the card’s owner.');
      }
      setTimeout(function () { doSentPostAll().then(null, function () {}); }, 0);
      if (problem) {
        doSentAmend(out.id, { misfit: true });
        throw cardError('misfit-kept', 'That money was made, but not the way the card takes it, so it can’t go on the card. It is locked to the card, so it doesn’t come back to you. Foxy sent it to the card’s owner.');
      }
      return { amount: out.amount, unit: unit, sent: true };
    });
  }

  // (a batch older than this is sent from only after a look that answered within DO_HEARD_FRESH_MS, `doSend`)
  var DO_STALE_SECS = 3 * 86400;
  var DO_HEARD_FRESH_MS = 15 * 60 * 1000;
  var DO_TOO_SMALL = 'That’s too small to send to this card. The mint’s fee would take all of it. Nothing was sent. Try a larger amount.';
  function doSentRows() {
    var l = load(DO_SENT, []);
    return Array.isArray(l) ? l.filter(function (r) { return r && typeof r.id === 'string' && typeof r.token === 'string'; }) : [];
  }
  /* Each drop-off posted to the person's box of every week it touches, again once a day, until its pickup closes; and then once a week
   * to that week's box, while the batch it was made under gave that week's box, until three weeks after the day following its date
   * (`DO_POST_AFTER`), and to a(W) of that week (`doAgainKey`), which the person's g gives for any week and the owner's Foxy looks in
   * for as long as the code is in use or ended within a year (08j-card-delivery.js `cdOwnerLook`).
   *
   * The money is locked to the card and comes back only to the card's owner, so this phone's copy is how it reaches the owner: it is kept,
   * and posted again weekly, until the owner's phone says it holds it safe (its word at k(W), signed by O: `doAckAll`), or the mint says
   * every piece of it is spent (asked at most once a week, at the card's mint). Only then is it let go, a week on. */
  var DO_POST_AFTER = 3 * 604800;
  var DO_POST_MOST_SECS = 52 * 604800;
  var DO_SENT_DONE_MS = 7 * 24 * 3600 * 1000;
  var DO_SPENT_ASK_MS = 7 * 24 * 3600 * 1000;
  function doSentKeys(r) {
    var saved = doIds().filter(function (x) { return x.tag === r.tag; })[0];
    var g = CD_HEX32.test(String(r.g || '')) ? r.g : (saved && saved.g);
    var O = CD_HEX32.test(String(r.O || '')) ? r.O : (saved && saved.O);
    var mint = r.mint || (saved && saved.batch && saved.batch.mint) || '';
    return (CD_HEX32.test(String(g || '')) && CD_HEX32.test(String(O || '')) && doTag(g) === r.tag) ? { g: g, O: O, mint: canonicalMint(mint) } : null;
  }
  function doSentAmend(id, fields) {
    var rows = doSentRows();
    rows.forEach(function (x) { if (x.id === id) Object.assign(x, fields); });
    save(DO_SENT, rows);
  }
  function doSentPostAll() {
    if (!CARD_DELIVERY) return Promise.resolve(0);
    var now = Date.now();
    var secs = now / 1000;
    var thisWeek = cdWeekOf(secs);
    /* (one the owner holds safe, or whose money is spent, is let go a week on; one 'kept' here, never posted, as before; one 'sent' is kept
     * whatever its age) */
    var all = doSentRows();
    var keepRows = all.filter(function (r) {
      if (r.state === 'got' || r.state === 'spent') return now - (Number(r.doneAt) || 0) < DO_SENT_DONE_MS;
      // (one posted no more, `DO_POST_MOST_SECS`, is kept with its token: it is the only copy this phone has of that money)
      if (r.state === 'sent' || r.state === 'unheard') return true;
      return Number(r.D) + cardTakeBackAfter() + DO_POST_AFTER + 7 * 86400 > secs;
    });
    /* (nothing is posted for good: a drop-off the owner's phone has not said it holds by DO_POST_MOST_SECS past its date is posted no more,
     * 'unheard', red team 2026-11-27, H1. The owner's look reaches a(W) for that long after a delete, `doAgainLooked`) */
    var stale = false;
    keepRows.forEach(function (r) { if (r.state === 'sent' && Number(r.D) + DO_POST_MOST_SECS < secs) { r.state = 'unheard'; r.doneAt = now; stale = true; } });
    if (stale) console.log('[foxy] card: a drop-off the card’s owner never said it holds is posted no more');
    if (keepRows.length !== all.length || stale) save(DO_SENT, keepRows);
    var due = keepRows.filter(function (r) { return r.state === 'sent'; });
    if (!due.length || !routeOpen()) return Promise.resolve(0);
    // (the closed ones not yet posted again this week: first the owner's word is looked for, then the mint's)
    var weekly = due.filter(function (r) { return !(Number(r.D) - cardDateMargin() > secs) && !(Number((r.posted || {})['a' + thisWeek]) > 0); });
    var sent = 0;
    return doSentHeard(weekly).then(function () { return doSentSpent(weekly); }).then(function () {
      // (at most DO_AGAIN_MOST posted again a week for one code, the soonest dates first)
      var live = doSentRows().filter(function (r) { return r.state === 'sent'; }).sort(function (a, b) { return Number(a.D) - Number(b.D); });
      var againLeft = /** @type {Object<string, number>} */ ({});
      live.forEach(function (r) {
        if (!(r.tag in againLeft)) againLeft[r.tag] = DO_AGAIN_MOST;
        if (Number((r.posted || {})['a' + thisWeek]) > 0) againLeft[r.tag] -= 1;
      });
      return live.reduce(function (chain, r) {
        return chain.then(function () {
          var open = Number(r.D) - cardDateMargin() > secs;
          var weeks = open
            ? (r.weeks || []).filter(function (w) { return w[0] >= thisWeek - 1 && now - (Number((r.posted || {})[w[0]]) || 0) >= CD_RESEND_MS; })
            : (r.weeks || []).concat(r.later || []).filter(function (w) { return w[0] === thisWeek && Number(r.D) + cardTakeBackAfter() + DO_POST_AFTER > secs && !(Number((r.posted || {})[w[0]]) > 0); });
          var mark = function (key) {
            var rows = doSentRows();
            rows.forEach(function (x) { if (x.id === r.id) { x.posted = Object.assign({}, x.posted || {}); x.posted[key] = Date.now(); } });
            save(DO_SENT, rows);
            sent += 1;
          };
          return weeks.reduce(function (ch, w) {
            return ch.then(function () {
              var m = /** @type {any} */ ({ v: 1, type: CD_TYPE, W: w[0], j: r.j, id: r.id, D: Number(r.D), token: r.token, tag: r.tag });
              // (made not as the card writes it: the owner files it kept off the card, `doFile`)
              if (r.misfit) m.misfit = 1;
              m.sig = cdSign(m, w[2]);
              // (and the person's own mark, from their code: the owner keeps nothing in their box without it, `doMark`)
              var kk = doSentKeys(r);
              if (!kk) return null;
              m.mark = doMark(m, kk.g);
              // (twice, each wrap at a second of its own: `cdPostTwice`)
              return cdPostTwice(cidNprofile(w[1]), function () { m.pad = cdPad(String(r.token).length); return JSON.stringify(m); }).then(function () { mark(w[0]); }, function () {});
            });
          }, Promise.resolve()).then(function () {
            // (closed: to a(W) of this week as well, once a week, for as long as the row is kept)
            if (open || Number((r.posted || {})['a' + thisWeek]) > 0 || !(againLeft[r.tag] > 0)) return null;
            againLeft[r.tag] -= 1;
            var k = doSentKeys(r);
            var box = (r.weeks || []).concat(r.later || [])[0];
            if (!k || !box) return null;
            var d = /** @type {any} */ ({ v: 1, type: CD_TYPE, W: box[0], j: r.j, id: r.id, D: Number(r.D), token: r.token, tag: r.tag });
            if (r.misfit) d.misfit = 1;
            d.sig = cdSign(d, box[2]);
            d.mark = doMark(d, k.g);
            var a = doAgainKey(k.g, thisWeek);
            var m2 = /** @type {any} */ ({ v: 1, type: DO_AGAIN_TYPE, C: thisWeek, id: r.id, tag: r.tag, drop: d });
            m2.sig = String(window.CashuTS.schnorrSignDigest(new Uint8Array(doAgainDigest(m2)), a)).toLowerCase();
            return cdPostTwice(cidNprofile(cdXOnly(BigInt('0x' + a))), function () { m2.pad = cdPad(String(r.token).length); return JSON.stringify(m2); })
              .then(function () { mark('a' + thisWeek); }, function () {});
          });
        });
      }, Promise.resolve());
    }).then(function () { return sent; });
  }

  /* The owner's word on drop-offs this phone posts again (`doAckAll`): k(W) of this week and last for each person, held to O as it arrives
   * (`cdMail`). Those it names are 'got', let go a week on. */
  // (looked for at most once in DO_SENT_HEARD_MS for one code: { tag: ms })
  var DO_SENT_HEARD = 'foxy.dropsent.heard';
  var DO_SENT_HEARD_MS = 20 * 3600 * 1000;
  function doSentHeard(rows) {
    var codes = {};
    var m0 = load(DO_SENT_HEARD, {});
    var when = (m0 && typeof m0 === 'object' && !Array.isArray(m0)) ? m0 : {};
    rows.forEach(function (r) { var k = doSentKeys(r); if (k && Date.now() - (Number(when[r.tag]) || 0) >= DO_SENT_HEARD_MS) codes[r.tag] = k; });
    var tags = Object.keys(codes);
    if (!tags.length) return Promise.resolve(0);
    var W0 = cdWeekOf(cdNow());
    var keys = [];
    tags.forEach(function (t) { keys.push(doAckKey(codes[t].g, W0 - 1), doAckKey(codes[t].g, W0)); });
    var check = function (m) {
      var x = codes[String(m.tag)];
      return { key: 'got|' + String(m.tag), ok: function () { return x && m.type === DO_ACK_TYPE && doAckOk(m, x.O) ? x.O : ''; } };
    };
    var since = Math.max(0, (W0 - 1) * CD_WEEK - 2 * 86400);
    var got = {};
    var asked = {};
    var looks = [];
    for (var i = 0; i < keys.length; i += CD_LOOK_KEYS) looks.push(keys.slice(i, i + CD_LOOK_KEYS));
    return looks.reduce(function (chain, some) {
      return chain.then(function () { return cdLook(some, since, null, null, check); }).then(function (bodies) {
        if (bodies && bodies.answered) tags.forEach(function (t) { asked[t] = true; });
        (bodies || []).forEach(function (b) {
          var m = null;
          try { m = JSON.parse(b); } catch (e) { m = null; }
          // (each id with the name of the token the owner holds under it: only this phone's own token is let go, `cdTh`)
          if (m && Array.isArray(m.ids) && Array.isArray(m.hs)) m.ids.forEach(function (id, i) { got[m.tag + '|' + id + '|' + String(m.hs[i])] = true; });
        });
      });
    }, Promise.resolve()).then(function () {
      var m1 = load(DO_SENT_HEARD, {});
      var w1 = (m1 && typeof m1 === 'object' && !Array.isArray(m1)) ? m1 : {};
      Object.keys(asked).forEach(function (t) { w1[t] = Date.now(); });
      Object.keys(w1).forEach(function (t) { if (!doSentRows().some(function (r) { return r.tag === t; })) delete w1[t]; });
      save(DO_SENT_HEARD, w1);
      var n = 0;
      rows.forEach(function (r) {
        if (!got[r.tag + '|' + r.id + '|' + cdTh(r.token)]) return;
        doSentAmend(r.id, { state: 'got', doneAt: Date.now() });
        n += 1;
      });
      if (n) console.log('[foxy] card: the card’s owner holds ' + n + ' drop-off(s) of this phone’s safe: they are not posted again');
      return n;
    });
  }

  // the mint's word on drop-offs still posted again, at most once a week each, where this phone is at the card's mint: every piece spent, 'spent'
  function doSentSpent(rows) {
    var w0 = wallet;
    var nowMs = Date.now();
    var ask = doSentRows().filter(function (r) {
      var k = doSentKeys(r);
      return r.state === 'sent' && rows.some(function (x) { return x.id === r.id; }) && k && w0 && mintOf(w0) === k.mint && nowMs - (Number(r.spentAskedAt) || 0) >= DO_SPENT_ASK_MS;
    });
    return ask.reduce(function (chain, r) {
      return chain.then(function () {
        var unit = unitOf(r.unit) || 'sat';
        return (unit === 'sat' ? Promise.resolve(w0) : cardWalletFor(unit, w0, false)).then(function (w) {
          var ps = ((FoxyWallet.tokenInfo(r.token) || {}).proofs) || [];
          if (!ps.length) return null;
          return cdStates(w, 'dropsent:' + String(r.tag).slice(-16), ps).then(function (states) {
            var fields = /** @type {any} */ ({ spentAskedAt: Date.now() });
            if (states.length === ps.length && states.every(function (x) { return x === 'SPENT'; })) { fields.state = 'spent'; fields.doneAt = Date.now(); }
            doSentAmend(r.id, fields);
          });
        }).then(null, function () { return null; });
      });
    }, Promise.resolve());
  }

  function doOnConnect() {
    return doRenewAll().then(function () { return doSentPostAll(); }).then(function () { return doCopyGrants(); }).then(null, function () { return 0; });
  }

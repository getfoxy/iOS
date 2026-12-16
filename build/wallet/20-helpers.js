    /* ---- helpers, unchanged from the LNbits build ---------------------- */

    /* Tokens arrive wrapped in whatever the sending wallet uses: a cashu: URI,
     * the registered web+cashu:// scheme, or sitting in the query string of a
     * web wallet link. Unwrap first, then everything downstream sees a plain
     * token. */
    /* A name for a set of pieces, and whether history has seen that name.
     * Both for ecash taken with no route, where the mint cannot be asked
     * whether these proofs have been through here before (19-bill-split.js). */
    piecesFingerprint: function (list) { return piecesFingerprint(list); },

    /* What `sendToken` is told to make a request's lock with: the key, and
     * where the request asked for them (`decodeRequest` `lock`) its date, its
     * refund key and its one-signature flag. `base` is the rest of the send's
     * options. Used by `payRequest` and by the screen that makes a token for
     * a request, so both make the same lock. */
    requestLockOpts: function (lockTo, lock, base) {
      var o = Object.assign({}, base || {}, { lockTo: lockTo });
      if (lock && lock.key === lockTo) {
        if (lock.until > 0) {
          o.lockUntil = lock.until;
          if (lock.refund) o.refundTo = lock.refund;
        }
        if (lock.sigAll) o.sigAll = true;
      }
      return o;
    },
    txSeen: function (hash) { return txSeen(hash); },

    unwrap: function (text) {
      var t = String(text || '').trim();
      /* A bitcoin: or lightning: URI is a payment to make, and is read as one, whatever else it carries: a `token=` field in
       * it once paid that token in place of the address and its amount (ONC-M3, QR-M3). */
      if (/^(bitcoin|lightning):/i.test(t)) return t;
      // a link's token= field, where it holds a token or a request
      // (and a request either way: creqA, or creqB in one case or the other, a code drawn in QR's alphanumeric mode reading
      // back as CREQB1…, S3; only these spellings, since bech32 text of one case holds "creqa" or "CREQA" by chance)
      var m = /[?&]token=((?:cashu[AB]|creq[AB]|CREQB1|creqb1)[A-Za-z0-9\-_=+/]+)/.exec(t);
      if (m) return m[1];
      t = t.replace(/^web\+cashu:\/\//i, '').replace(/^cashu:\/\//i, '').replace(/^cashu:/i, '');

      // Wallets share tokens inside a sentence, behind an emoji, or with a
      // line break after them. Anchoring on the start of the paste rejected
      // all of those, so take the token out of whatever it arrived in.
      var found = /cashu[AB][A-Za-z0-9\-_=+/]{20,}/.exec(t);
      if (found) return found[0];

      var req = /(?:creq[AB]|CREQB1|creqb1)[A-Za-z0-9\-_=+/]{20,}/.exec(t);
      if (req) return req[0];

      return t.trim();
    },

    classify: function (text) {
      // a cashier code (08d-till.js), by its address alone: one that has ended is still named, and refused as one
      if (tillUrlShape(text)) return 'till';
      /* an Ecash ID (08e-cashu-id.js), by its prefix: one mistyped or cut short is still named, and refused as one
       * ("That is not an Ecash ID.") rather than as not a payment */
      if (/^(?:ecash|foxy)id1[A-Za-z0-9_-]{8,200}$/i.test(String(text || '').trim())) return 'cashuid';
      // a Foxy Card's printed code: the mint's page with the card's keys after the # (08o-qr-pay.js)
      if (qrpShape(text)) return 'qrcard';
      var t = FoxyWallet.unwrap(text).replace(/^lightning:/i, '');
      if (/^ln(bc|tb|bcrt)\w{20,}$/i.test(t)) return 'invoice';
      if (/^lnurl1[02-9ac-hj-np-z]{10,}$/i.test(t)) return 'lnurl';
      if (/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(t)) return 'lnurl';
      if (/^https:\/\/\S+\/\.well-known\/lnurlp\/\S+$/i.test(t)) return 'lnurl';
      if (/^cashu[AB][A-Za-z0-9\-_=+/]{20,}$/.test(t)) return 'token';
      if (/^(?:creq[AB]|CREQB1|creqb1)[A-Za-z0-9\-_=+/]{20,}$/.test(t)) return 'request';
      // not ours, but people paste them — naming them beats "not a token"
      if (/^fed1[a-z0-9]{20,}$/i.test(t)) return 'fedimint';
      if (/^lno1[a-z0-9]{20,}$/i.test(t)) return 'bolt12';
      // a Bitcoin address, by its own checksum (08-bitcoin-address.js)
      if (readBitcoinAddress(t)) return 'address';
      if (/^(npub|nprofile)1[a-z0-9]{20,}$/i.test(t)) return 'nostr';
      return null;
    },

    decodeLnurl: function (code) {
      var CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
      var t = String(code || '').trim().toLowerCase().replace(/^lightning:/i, '');
      var pos = t.lastIndexOf('1');
      if (pos < 1) throw new Error('That is not a valid LNURL.');
      var hrp = t.slice(0, pos);
      var data = t.slice(pos + 1);
      if (data.length < 6) throw new Error('That is not a valid LNURL.');

      var values = [];
      for (var i = 0; i < data.length; i++) {
        var d = CHARSET.indexOf(data.charAt(i));
        if (d === -1) throw new Error('That is not a valid LNURL.');
        values.push(d);
      }

      /* The last six characters are a checksum, and this used to skip them.
       *
       * bech32 exists to catch the transcription errors QR scans and retyping
       * produce. Without the check, a damaged LNURL decodes to whatever the
       * damaged bits say — a different host, silently — and the wallet asks
       * that host for an invoice. */
      function polymod(vals) {
        var GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
        var chk = 1;
        for (var p = 0; p < vals.length; p++) {
          var top = chk >> 25;
          chk = ((chk & 0x1ffffff) << 5) ^ vals[p];
          for (var g = 0; g < 5; g++) if ((top >> g) & 1) chk ^= GEN[g];
        }
        return chk;
      }
      var expanded = [];
      for (var j = 0; j < hrp.length; j++) expanded.push(hrp.charCodeAt(j) >> 5);
      expanded.push(0);
      for (var j2 = 0; j2 < hrp.length; j2++) expanded.push(hrp.charCodeAt(j2) & 31);
      if (polymod(expanded.concat(values)) !== 1) {
        throw new Error('That LNURL is damaged \u2014 its checksum does not match. '
          + 'Scan or paste it again.');
      }

      var bits = 0, value = 0, out = [];
      for (var k = 0; k < values.length - 6; k++) {
        value = (value << 5) | values[k];
        bits += 5;
        while (bits >= 8) { bits -= 8; out.push((value >> bits) & 0xff); }
      }
      var url = out.map(function (b) { return String.fromCharCode(b); }).join('');
      if (!/^https?:\/\//i.test(url)) throw new Error('That LNURL did not decode to an address.');
      // the same transport rule mint URLs follow, read by a URL parser as they
      // are: an .onion is fine over http, nothing else is, because the callback
      // is asked for an invoice to pay
      var parsed;
      try { parsed = new URL(url); } catch (e) { throw new Error('That LNURL did not decode to an address.'); }
      if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && /\.onion$/i.test(parsed.hostname))) {
        throw new Error('That LNURL points at an insecure address (' + parsed.hostname + ').');
      }
      return url;
    },

    /* What that mint holds on this device, for deciding where to pay from. */
    balanceAt: function (url) {
      // as the balance reads it: less what is kept out in memory (`pileAt`), which a request is never paid from
      return sumProofs(pileAt(K.proofs + '.' + url));
    },

    /* Whether a mint charges nothing for spending its pieces in `unit` (sats where none is named), read from its keysets
     * on file (`mintCacheFor`) with no request: true where no keyset of that unit there names a fee, false where one
     * does, null where nothing of it is on file. A payment made there on a visit is judged before the visit by this: a
     * mint that charges nothing is said to charge nothing, and one that does, or one not on file, is said to be told
     * only there. */
    piecesFreeAt: function (url, unit) {
      var u = unitOf(unit || 'sat') || 'sat';
      var c = canonicalMint(String(url || ''));
      if (!c) return null;
      var got = mintCacheFor(c) || mintCacheFor(String(url || '').replace(/\/+$/, ''));
      var sets = (got && got.keys && Array.isArray(got.keys.keysets)) ? got.keys.keysets : [];
      var mine = sets.filter(function (k) { return k && String(k.unit || 'sat').toLowerCase() === u; });
      if (!mine.length) return null;
      // (read as written: a fee of 0, or none, is the only free one; never coerced, as an amount from the library may not be)
      return mine.every(function (k) { var f = k.input_fee_ppk; return f === undefined || f === null || String(f).trim() === '0'; });
    },

    /* The most a keyset of `unit` at that mint charges for one piece, in parts per thousand, from its keysets on file
     * (`mintCacheFor`): 0 where none charges, null where nothing of it is on file. For sizing what a balance there must
     * hold over an amount before it is counted as covering it on a visit (the app's `reqHeldAt`). */
    pieceFeePpkAt: function (url, unit) {
      var u = unitOf(unit || 'sat') || 'sat';
      var c = canonicalMint(String(url || ''));
      if (!c) return null;
      var got = mintCacheFor(c) || mintCacheFor(String(url || '').replace(/\/+$/, ''));
      var sets = (got && got.keys && Array.isArray(got.keys.keysets)) ? got.keys.keysets : [];
      var mine = sets.filter(function (k) { return k && String(k.unit || 'sat').toLowerCase() === u; });
      if (!mine.length) return null;
      var most = 0;
      mine.forEach(function (k) {
        var f = k.input_fee_ppk === undefined || k.input_fee_ppk === null ? 0 : parseInt(String(k.input_fee_ppk), 10);
        if (isFinite(f) && f > most) most = f;
      });
      return most;
    },

    /* A mint as this wallet files it (`canonicalMint`), for the screens to
     * compare a request's mint with the ones held: a mint written with
     * capitals or :443 is the same mint, and `balanceAt` reads it only in
     * this spelling. */
    canonicalMint: function (url) { return canonicalMint(url); },

    /* Why this mint URL is unacceptable, or null if it is fine. */
    mintProblem: function (u) { return mintUrlProblem(u); },

    amountOf: function (bolt11) {
      var m = /^ln(?:bc|tb|bcrt)(\d+)([munp])1/i.exec(
        String(bolt11 || '').trim().replace(/^lightning:/i, ''));
      if (!m) return null;
      var n = Number(m[1]);
      var u = m[2].toLowerCase();
      var btc = u === 'm' ? n / 1e3 : u === 'u' ? n / 1e6 : u === 'n' ? n / 1e9 : n / 1e12;
      // an amount too large to count exactly is no amount: a crafted invoice with
      // a few hundred digits read as Infinity (tests/fuzz-parsers.js)
      var sats = Math.round(btc * 1e8);
      return Number.isSafeInteger(sats) ? sats : null;
    },

    /* An invoice's amount in millisats, exactly, or null.
     *
     * amountOf rounds to whole sats, which is right for showing an amount and
     * wrong for deciding whether to pay one: 10.4 sats reads as 10. Worked in
     * integers from the invoice's own digits. A pico amount must be a multiple
     * of 10 (BOLT11); one that is not, or one too large to count exactly, is
     * null. An invoice with no multiplier (whole bitcoin) is null too, as in
     * amountOf. */
    msatOf: function (bolt11) {
      var m = /^ln(?:bc|tb|bcrt)(\d+)([munp])1/i.exec(
        String(bolt11 || '').trim().replace(/^lightning:/i, ''));
      if (!m) return null;
      var n = Number(m[1]);
      if (!Number.isSafeInteger(n)) return null;
      var u = m[2].toLowerCase();
      if (u === 'p') return n % 10 === 0 ? n / 10 : null;
      var msat = n * (u === 'm' ? 1e8 : u === 'u' ? 1e5 : 100);
      return Number.isSafeInteger(msat) ? msat : null;
    },

    /* An invoice's description hash (its h field), as hex, or null when it has
     * none. Read from the bech32 data part: a 35-bit timestamp, then tagged
     * fields (a 5-bit type, a 10-bit length, the data) up to the 520-bit
     * signature. The checksum is the mint's to check; it refuses a damaged
     * invoice before paying anything. */
    descriptionHashOf: function (bolt11) {
      var CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
      var t = String(bolt11 || '').trim().toLowerCase().replace(/^lightning:/, '');
      var sep = t.lastIndexOf('1');
      if (sep < 1 || t.length - sep < 7) return null;
      var words = [];
      for (var i = sep + 1; i < t.length - 6; i++) {
        var v = CHARSET.indexOf(t.charAt(i));
        if (v < 0) return null;
        words.push(v);
      }
      var end = words.length - 104;
      var at = 7;
      while (at + 3 <= end) {
        var type = words[at], len = words[at + 1] * 32 + words[at + 2];
        var start = at + 3;
        if (start + len > end) return null;
        if (type === 23) {                         // h: 52 words, 256 bits and 4 of padding
          if (len !== 52) return null;
          var value = 0, bits = 0, out = [];
          for (var k = start; k < start + len; k++) {
            value = (value << 5) | words[k];
            bits += 5;
            while (bits >= 8) { bits -= 8; out.push((value >> bits) & 0xff); }
            value &= (1 << bits) - 1;
          }
          return out.slice(0, 32).map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
        }
        at = start + len;
      }
      return null;
    },

    /* Returns '' when the text will not fit.
     *
     * A locked token carries a whole spend condition in every proof secret —
     * pubkey, refund key, locktime — so it can run past what the largest QR
     * version holds. Better to return nothing and let the screen offer copy
     * and share than to throw from a render. Dropping the correction level
     * buys roughly a third more room before giving up. */
    qr: function (text, opts) {
      var o = opts || {};
      var raw = String(text || '');
      if (!raw) return '';
      /* The last few codes drawn, by their text and drawing (PERF-APP-08): a screen with a code on it drew the code
       * again on every render, a keypress or a second's tick, and `qrTooDense` drew it once more to count it. */
      var memoKey = raw + '\u0000' + [o.ecc || '', o.quiet == null ? '' : o.quiet, o.bg === null ? 'none' : (o.bg || ''), o.fill || ''].join('|');
      var hit = qrMemo.get(memoKey);
      if (hit !== undefined) { qrMemo.delete(memoKey); qrMemo.set(memoKey, hit); return hit; }
      var drawn = qrDraw(raw, o);
      qrMemo.set(memoKey, drawn);
      if (qrMemo.size > QR_MEMO_MOST) qrMemo.delete(qrMemo.keys().next().value);
      return drawn;
    },

    /* Every code drawn and kept is let go (a wipe, Foxy put away): a token's code is the token. */
    qrForget: function () { qrMemo.clear(); },

    myAddress: function (set) {
      if (set !== undefined) {
        try { FoxyStore.setItem('foxy.myaddr', String(set || '')); } catch (e) {}
        return String(set || '');
      }
      try { return FoxyStore.getItem('foxy.myaddr') || ''; } catch (e) { return ''; }
    },

    /* `must`: the note holds a sent token's only lasting copy (`keepSentToken`): written with mustSave, and a refusal
     * throws rather than being let pass. 'before' is a write made before anything moves (`noteLastToken`), refused as
     * never sent; `true` one made after, which the store's reserve answers first (`mustSave`). */
    tag: function (hash, meta, must) {
      if (!hash) return;
      var all = load('foxy.txmeta', {});
      var hadFp = all[hash] && typeof all[hash].fp === 'string' ? all[hash].fp : '';
      all[hash] = Object.assign({}, all[hash] || {}, meta || {});
      /* A token's note keeps the fingerprint of its pieces (`fp`, `piecesFingerprint`): the payment's QUICK CODE reads it
       * after the token's text is let go (`trimKeptTokens`, `forgetClaimedToken`), 09a-payment-words.js. Given by the
       * caller that made the token from its pieces, never worked out here from the token's text: that read the whole token
       * again on every send (825 ms at 10,000 pieces, review p12), and a note given another token later (change made for
       * a payment taken) is not the payment's pieces. The first one kept stays. Nothing that spends. */
      if (hadFp) all[hash].fp = hadFp;
      else if (!(typeof all[hash].fp === 'string' && /^[0-9a-z]{14}$/.test(all[hash].fp))) delete all[hash].fp;
      trimKeptTokens(all);
      var keys = Object.keys(all);
      if (keys.length > 300) {
        /* The oldest note with no token in it. A sent token's text can be its
         * only copy until it is claimed (forgetClaimedToken clears it then);
         * the oldest note used to go, whatever it held. */
        /* And a note somebody wrote goes last of all: it is the card's
         * title now, and the oldest entry with neither goes before any
         * entry with one. */
        var spare = -1;
        for (var i = 0; i < keys.length; i++) {
          var m0 = all[keys[i]];
          if (m0 && m0.token) continue;
          if (spare < 0) spare = i;
          if (!(m0 && m0.note)) { spare = i; break; }
        }
        if (spare >= 0) delete all[keys[spare]];
      }
      if (must) mustSave('foxy.txmeta', all, must === 'before');
      else save('foxy.txmeta', all);
    },

    tagsFor: function (hash) { return load('foxy.txmeta', {})[hash] || {}; },
    /* Every entry's tags at once, by hash: one read of the store for a list of entries (SPD-09). */
    allTags: function () { var all = load('foxy.txmeta', {}); return all && typeof all === 'object' ? all : {}; },

    book: function () { return load('foxy.contacts', []); },

    /* What a payment consumed and produced, most recent first.
     *
     * For working out where money went when something looks wrong. The
     * outputs of a recent payment are live change and also in the proof list;
     * the inputs are spent. */
    auditTrail: function (hash) {
      var list = load(K.audit, []);
      if (!hash) return list;
      return list.filter(function (e) { return e && e.hash === hash; });
    },

    clearAudit: function () { save(K.audit, []); return true; },

    /* The proof that a locked payment was taken by the key it was locked to.
     *
     * A piece locked to a key can be spent by that key's holder and by nobody
     * else, and a mint that has taken one keeps the signature it was spent
     * with and says it to anybody who asks about the piece (NUT-07). So for a
     * payment that was locked to the phone that asked for it, "spent" is not
     * only spent: it is spent by them, and the signature shows it to a third
     * person. Kept beside the pieces on the payment's record, checked here
     * against each piece before it is believed.
     *
     * Asks the mint, on the circuit that payment's own checks use. Resolves
     * { at, witness } once every piece is spent and signed for, and null
     * while any is not, or when this is not a locked payment still on record
     * in full, or there is no route. Never rejects. */
    lockedReceipt: function (hash) {
      var rec = load(K.audit, []).filter(function (a) {
        return a && a.hash === hash && a.kind === 'token' && a.lockedTo && !a.slim;
      })[0];
      if (!rec) return Promise.resolve(null);
      if (rec.spent) return Promise.resolve(rec.spent);
      var pieces = (rec.inputs || []).filter(function (p) { return p && p.secret; });
      var CT = window.CashuTS;
      if (!pieces.length || !wallet || !routeOpen() || !CT || !CT.isP2PKSpendAuthorised) return Promise.resolve(null);
      if (canonicalMint(String(rec.mint || '')) !== mintOf(wallet)) return Promise.resolve(null);
      var w = onCircuit(wallet, 'token:' + hash);
      return withTimeout(Promise.resolve().then(function () { return w.checkProofsStates(pieces); }),
                         20000, 'the mint\u2019s word on a locked payment').then(function (states) {
        if (!Array.isArray(states) || states.length !== pieces.length) return null;
        var signed = [];
        for (var i = 0; i < pieces.length; i++) {
          var st = states[i] || {};
          if (String(st.state || st.State || '').toUpperCase() !== 'SPENT') return null;
          var said = st.witness;
          if (typeof said !== 'string' || !said) return null;
          // a signature by the key the piece names, or it proves nothing about who took it
          try { if (!CT.isP2PKSpendAuthorised(Object.assign({}, pieces[i], { witness: said }))) return null; }
          catch (e) { return null; }
          signed.push(said);
        }
        var spent = { at: Math.floor(Date.now() / 1000), witness: signed };
        save(K.audit, load(K.audit, []).map(function (a) {
          return (a && a.hash === hash && a.kind === 'token' && a.lockedTo && !a.slim)
            ? Object.assign({}, a, { spent: spent }) : a;
        }));
        console.log('[foxy] a locked payment was spent by the key it was locked to; the signature is kept with it');
        return spent;
      }).catch(function () { return null; });
    },

    /* Let a locked payment's receipt go: its pieces, the signature, and the
     * token's own text. What is left is what every send keeps, the public
     * values and the figures. The person's choice, and not undone: the mint
     * may or may not still say the signature if it is asked again. */
    forgetReceipt: function (hash) {
      var hit = false;
      save(K.audit, load(K.audit, []).map(function (a) {
        if (!a || a.hash !== hash || a.kind !== 'token' || !a.lockedTo || a.slim) return a;
        hit = true;
        var kept = Object.assign({}, a, { inputs: [] });
        delete kept.spent;
        return kept;
      }));
      if (hit) {
        var meta = load('foxy.txmeta', {});
        if (meta[hash] && meta[hash].kept) { delete meta[hash].kept; save('foxy.txmeta', meta); }
      }
      return hit;
    },

    /* Clear the local history. The mint keeps none, so this only removes what
     * this phone recorded — it does not touch any money. */
    /* Clear the history, and everything that only existed to go with it.
     *
     * The notes went on living after the history did: each ecash send's note
     * holds the token itself, so "clear history" left sent tokens readable on
     * the phone with nothing showing they were there. The notes go too now.
     * The last token made (outtoken) stays unless forgetToken is set — the app
     * asks first when a sent token is still unclaimed (tokensNotClaimed). */
    /* What clearing history would leave, worked out and not written (`clearHistory` writes it; `storageReport` measures
     * it, so the storage card's figure for what clearing frees is what clearing frees): { log, notes }. */
    _historyAfterClear: function () {
      /* The notes go, but never one that still holds a sent token nobody is known to have claimed (`token`): that text
       * can be the only copy of the money, and for a token locked to somebody else, change locked to a payer or a card's
       * load, the twelve words cannot bring it back. Such a note keeps its token and what says what it is; its shown
       * copies (`kept`, `changeToken`) go with the rest. It was every note, which made "clear your history" a way to
       * lose money, and the store-full words point here (`STORE_FULL_WAY`). */
      var notes = load('foxy.txmeta', {});
      var keep = {};
      Object.keys(notes || {}).forEach(function (h) {
        var m = notes[h];
        if (!m || typeof m.token !== 'string' || !m.token) return;
        var left = Object.assign({}, m);
        delete left.kept;
        delete left.changeToken;
        keep[h] = left;
      });
      /* And the entries of those notes, and of the last token's: the screens reach a token only through its entry (the
       * history list, the token's own screen, RECLAIM), so a token kept with no entry was kept where nobody could act on
       * it. Everything else in history goes. */
      var last = load(K.outtok, null);
      var kept = {};
      Object.keys(keep).forEach(function (h) { kept[h] = true; });
      if (last && last.hash) kept[last.hash] = true;
      /* And a payment taken with no route and not yet swapped in (`unclaimed`): its row is finished when it is, and the
       * books count it as arriving by that row. Gone, the books were off by it (red team 2026-11-22, POS-M8). So is a sale
       * whose tip is still to be sent: the tip's job marks that row when it is sent or given up. */
      /* (and of those, the ones the balance counts as waiting, as `unclaimedIn` does: their settled entries say money the pile does
       * not hold yet, so the opening row is not cut by them. It was, and the history said DOES NOT ADD UP for good, neon MED-16) */
      var waitingIn = /** @type {Object<string, boolean>} */ (Object.create(null));
      try {
        var waiting = unclaimed() || {};
        Object.keys(waiting).forEach(function (id) {
          kept['req-' + id] = true;
          if (waiting[id] && typeof waiting[id].hash === 'string' && waiting[id].hash) kept[waiting[id].hash] = true;
          var wr = waiting[id];
          if (!wr || wr.aside || wr.unproved || (arrivingNow && arrivingNow[id]) || rowSwappedIn(wr) || !(amountOfRecord(wr) > 0)) return;
          waitingIn['req-' + id] = true;
          if (typeof wr.hash === 'string' && wr.hash) waitingIn[wr.hash] = true;
        });
      } catch (eU) {}
      try {
        (load(K.tillTipJobs, []) || []).forEach(function (j) { if (j && (j.state === 'due' || j.state === 'sending') && j.sale) kept[String(j.sale)] = true; });
      } catch (eJ) {}
      /* And the entries an unpaid share of the bill being collected is ticked by: its invoice's, or the card payment's
       * noted on it (`splitNoteCard`). The reconcile ticks a share by its settled entry, and with the entry folded into
       * the opening row a share already paid stayed owed for good (red team 2026-11-22, SPL-M3). */
      var bill = load(K.split, null);
      ((bill && Array.isArray(bill.rows)) ? bill.rows : []).forEach(function (r) {
        if (!r || r.paid) return;
        if (r.hash) kept[r.hash] = true;
        if (r.card) kept[r.card] = true;
      });
      var rows = (load(K.log, []) || []).filter(function (e) { return e && e.hash && kept[e.hash]; });
      /* What is left beside them is one row per mint and unit: the balance carried forward. The history screen audits
       * the balance back to nothing (`histAudit`), and a list that starts after the money arrived would say DOES NOT ADD
       * UP for ever. So the row is what is held there (the pile and what is held back for a swap the mint has not
       * answered), with what the kept entries took out added back and what they brought in taken off, and the top-up
       * fees no entry carries added back: the kept entries and the opening row then come to what is held, as before.
       * Written as an ordinary settled receive with the memo `opening`, which the screen names and never announces. */
      var at = Math.floor(Date.now() / 1000);
      var plain = function (m) { return String(m || '').replace(/\/+$/, ''); };
      var sums = {};
      var add = function (mint, unit, n) {
        var k = plain(mint) + '|' + (unitOf(unit) || 'sat');
        sums[k] = (sums[k] || 0) + n;
      };
      piles().forEach(function (p) { add(p.mint, p.unit, sumProofs(proofs(p.mint, p.unit))); });
      var held = load(K.held, {}) || {};
      Object.keys(held).forEach(function (id) { var h = held[id]; if (h && h.mint) add(h.mint, h.unit, sumProofs(h.proofs || [])); });
      /* And what a melt the mint has not settled holds (K.melting): the audit counts it as on its way (`meltingIn`), and its
       * row, written when it lands, takes it out again. Left out, a history cleared while a payment was PENDING said DOES
       * NOT ADD UP by that melt from the moment it landed, for good. A hold that names no mint is the connected one's. */
      (load(K.melting, []) || []).forEach(function (e) {
        var at = (e && e.mint) || mintUrl;
        if (e && at) add(at, recordUnit(e), sumProofs(e.proofs || []));
      });
      rows.forEach(function (e) {
        if (e.state === 'failed' || e.failed || e.atRisk) return;
        if (e.dir === 'in' && (e.changeRow || /^(tap|req)-change-/.test(String(e.hash || '')))) return;
        var u = unitOf(e.unit) || 'sat';
        // (`satsOf`: an amount from a row may be the library's own Amount, which Number() would coerce)
        var amt = satsOf(u === 'sat' ? e.sats : e.amount) || 0;
        if (e.dir === 'in') { if (!(e.state === 'pending' && !e.settled) && !waitingIn[e.hash]) add(e.mint, u, -amt); return; }
        var fee = Math.max(0, satsOf(u === 'sat' ? e.feeSats : e.feeAmount) || 0);
        var owed = e.changeState === 'owed' ? (satsOf(u === 'sat' ? e.changeSats : e.changeAmount) || 0) : 0;
        add(e.mint, u, amt + fee + owed);
      });
      var fees = load(K.topUpFees, {}) || {};
      Object.keys(fees).forEach(function (mint) { add(mint, 'sat', Math.max(0, Math.round(Number(fees[mint]) || 0))); });
      var opening = [];
      Object.keys(sums).forEach(function (k) {
        var n = Math.round(sums[k]);
        if (!(n > 0)) return;
        var cut = k.lastIndexOf('|'), mint = k.slice(0, cut), u = k.slice(cut + 1);
        var row = /** @type {any} */ (u === 'sat'
          ? { at: at, mint: mint, dir: 'in', sats: n, feeSats: 0, settled: true, state: 'success', memo: 'opening' }
          : { at: at, mint: mint, dir: 'in', unit: u, amount: n, feeAmount: 0, sats: 0, feeSats: 0, settled: true, state: 'success', memo: 'opening' });
        row.hash = 'opening-' + at + '-' + opening.length;
        if (rateNow()) row.rate = rateNow();
        opening.push(row);
      });
      return { log: rows.concat(opening), notes: keep };
    },

    clearHistory: function (opts) {
      var after = FoxyWallet._historyAfterClear();
      /* (Build 33) What goes from the list goes into the archive first, with the Ys the audit trail holds for it, and the
       * archive is never cleared (08p-journal.js `archiveAdd`): help and FIND LOST MONEY can still find a cleared payment. */
      try {
        archiveAdd(clearArchived(load(K.log, []), after), 'clear', auditYs());
        journal('clear', { n: (load(K.log, []) || []).length });
      } catch (eA) {}
      // false where a write was refused: the history is then not cleared, whatever was said before (BKP-L2)
      var wrote = save(K.log, after.log) !== false;
      // the audit trail is the same record in more detail; it goes too
      save(K.audit, []);
      lnurlPaidClear();
      wrote = save('foxy.txmeta', after.notes) !== false && wrote;
      /* `forgetToken`: the last-token slot goes, its token on its note first (`noteLastToken`); where that note cannot be
       * written, the slot stays. */
      if (opts && opts.forgetToken) {
        try { noteLastToken(); FoxyStore.removeItem(K.outtok); }
        catch (e) { console.warn('[foxy] the last token is kept: it could not be put on its note first'); }
      }
      return wrote;
    },

    /* Sent tokens whose text is still on this phone: the notes and the last token. */
    _sentTokens: function () {
      var seen = {};
      var out = [];
      var meta = load('foxy.txmeta', {});
      Object.keys(meta).forEach(function (hash) {
        var t = meta[hash] && meta[hash].token;
        // `card`: a load put onto a card (`to: 'card'`), kept for a lost card's take-back, not a token handed to anyone
        if (typeof t === 'string' && t && !seen[t]) { seen[t] = true; out.push({ hash: hash, token: t, card: meta[hash].to === 'card' }); }
      });
      var last = load(K.outtok, null);
      if (last && last.token && !seen[last.token]) out.push({ hash: last.hash || null, token: last.token });
      return out;
    },

    /* Sent tokens the mint does not report as claimed — or that cannot be asked
     * about from here (another mint, no connection). Resolves
     * [{ hash, sats, unit, amount, mint }]. Used to warn before forgetting them. */
    tokensNotClaimed: function () {
      var list = FoxyWallet._sentTokens();
      if (!list.length) return Promise.resolve([]);
      var here = String(mintUrl || '').replace(/\/+$/, '');
      var w = wallet;
      return list.reduce(function (chain, e) {
        return chain.then(function (acc) {
          var info = FoxyWallet.tokenInfo(e.token);
          if (!info || !info.proofs.length) return acc;
          // in the token's own unit as well: a dollar token's sats are null, and its cents are money all the same
          var row = { hash: e.hash, sats: info.sats, unit: unitOf(info.unit) || 'sat', amount: satsOf(info.amount) || 0, mint: info.mint };
          if (!w || !routeOpen() || String(info.mint || '').replace(/\/+$/, '') !== here) return acc.concat([row]);
          // each token on its own circuit, as the token screen asks
          return statesOf(onCircuit(w, e.hash ? 'token:' + e.hash : null), info.proofs).then(function (states) {
            return states.every(function (st) { return st === 'SPENT'; }) ? acc : acc.concat([row]);
          }, function () { return acc.concat([row]); });
        });
      }, Promise.resolve(/** @type {Array<{hash: *, sats: ?number, unit: string, amount: number, mint: string}>} */ ([])));
    },

    /* A sent token the mint has reported claimed: its text goes.
     *
     * A token is bearer money until someone claims it, and a readable record of
     * what was sent afterwards. Once claimed, the token's text is dropped from
     * its note, its proofs from its audit record, and the last-token record if
     * it is that one. Amount, time and mint stay in the history.
     *
     * Asks the mint nothing: the token screen's watch has just heard it claimed.
     * Every connect used to ask about each sent token still on file, from the
     * sender's own exit, which told the mint who paid whom once the receiver
     * redeemed it. Resolves true when there was text to forget. */
    forgetClaimedToken: function (token) {
      var text = String(token || '');
      // a history entry's hash names its token
      if (text && !/^cashu/i.test(text)) text = tokenTextFor(text);
      if (!text) return false;
      var info = FoxyWallet.tokenInfo(text);
      var found = false;
      var meta = load('foxy.txmeta', {});
      /* The text is kept, under another name.
       *
       * `token` means "not claimed yet": it is what makes a payment read as
       * not yet taken and offers RECLAIM. That goes. But somebody who says
       * they never got their money can still be shown the very token: they
       * scan it with any Cashu wallet and are told it has already been
       * claimed. A claimed token is spent — nobody can do anything with it —
       * so keeping it costs nothing but room, and room is what
       * `trimKeptTokens` looks after. */
      Object.keys(meta).forEach(function (h) {
        if (meta[h] && meta[h].token === text) {
          meta[h].kept = text;
          delete meta[h].token;
          found = true;
        }
      });
      if (found) { trimKeptTokens(meta); save('foxy.txmeta', meta); }
      var secrets = {};
      ((info && info.proofs) || []).forEach(function (p) { if (p && p.secret) secrets[p.secret] = true; });
      if (Object.keys(secrets).length) {
        save(K.audit, load(K.audit, []).map(function (a) {
          if (!a || a.kind !== 'token') return a;
          var mine = (a.inputs || []).some(function (p) { return p && secrets[p.secret]; });
          if (mine) found = true;
          // a locked payment's pieces stay: nobody here can spend them, and they are half of its receipt
          return (mine && !a.lockedTo) ? Object.assign({}, a, { inputs: [] }) : a;
        }));
      }
      var last = load(K.outtok, null);
      if (last && last.token === text) {
        try { FoxyStore.removeItem(K.outtok); } catch (x) {}
        found = true;
      }
      if (found) console.log('[foxy] forgot the text of a claimed token');
      return found;
    },

    /* Refund locktime (ms) of a locked token that carries a refund key (e.g. an
     * Ecash ID payment), read directly from its P2PK proofs, or 0 if none. */
    tokenRefundUntil: function (text) {
      var info = FoxyWallet.tokenInfo(text);
      if (!info || !Array.isArray(info.proofs) || !info.proofs.length) return 0;
      var until = 0;
      for (var i = 0; i < info.proofs.length; i++) {
        var pr = info.proofs[i];
        var t = locktimeOf(pr);
        if (!(t > 0)) return 0;
        var hasRefund = false;
        try {
          var j = JSON.parse(String((pr && pr.secret) || ''));
          var tags = j && j[1] && j[1].tags;
          hasRefund = Array.isArray(tags) && tags.some(function (tg) {
            return Array.isArray(tg) && tg[0] === 'refund' && typeof tg[1] === 'string' && !!tg[1];
          });
        } catch (e) { hasRefund = false; }
        if (!hasRefund) return 0;
        if (t > until) until = t;
      }
      return until > 0 ? until * 1000 : 0;
    },

    /* Does this token get an animated QR code? More than two proofs, as
     * cashu.me decides, or a string long enough to make a dense code. */
    /* Which tokens animate, as cashu.me decides: more than two proofs, or a
     * long one. A compatibility rule, and left alone — `qrTooDense` below asks
     * a different question, about what a camera can resolve, and the receive
     * screen is where that one is asked. */
    tokenQrAnimates: function (token) {
      var info = FoxyWallet.tokenInfo(token);
      return !!(info && ((info.proofs || []).length > 2 || String(token).length > 400));
    },

    /* Would one code be too fine to read on a small phone?
     *
     * Asked in modules, not characters, because modules are what a camera has
     * to resolve. A count is the QR's own answer to how much it was given, and
     * the box it goes in is a fixed size: the receive screen on an iPhone XS is
     * 240 points across, so 93 modules is 2.6 points each and 65 is 3.7. Most
     * phone cameras want about three, and more at an angle or in poor light.
     *
     * This is what made a request carrying both an onion address and a Nostr
     * profile unreadable while a token beside it scanned fine — 461 characters
     * against 209, and the difference lands entirely in the module count.
     *
     * 80 modules is the line: 3 points each in that box, with the smallest
     * phone Foxy supports taken as the case to satisfy. Above it the code is
     * animated instead, which is several sparse frames rather than one dense
     * one, and Foxy has had that for long tokens all along. */
    qrTooDense: function (text) {
      var src = FoxyWallet.qr(String(text || ''));
      if (!src) return true;               // it would not fit in one code at all
      /* The svg is a percent-encoded data url, so the viewBox is read back out
       * of it decoded rather than matched through the encoding. */
      var svg = '';
      try { svg = decodeURIComponent(String(src).replace(/^data:image\/svg\+xml;utf8,/, '')); }
      catch (e) { return true; }
      var m = /viewBox="0 0 (\d+)/.exec(svg);
      var modules = m ? Number(m[1]) : 0;
      return !(modules > 0) || modules > 80;
    },

    /* S3 (the keeper's 2026-11-26): the request `text` (creqA, as made) as one still code a camera reads at once, or null.
     *
     * Its creqB form (NUT-26: bech32m, upper case, so QR's alphanumeric mode packs it), drawn at level M, where that is
     * one code of at most 80 modules, quiet zone counted (`qrTooDense`'s line: 3 points each in the 240-point box), and
     * only where creqB reads back to the very same request (`decodeRequest` of both, field by field). Measured each time:
     * mints, a note or a long path make it longer. Only what is drawn for a camera: the text copied, shared or handed over
     * a tap stays creqA, which more wallets read. A Foxy older than this build does not read an upper-case creqB. */
    reqStillCode: function (text) {
      var t = String(text || '');
      var CT = window.CashuTS;
      if (!/^creqA/.test(t) || !CT || typeof CT.decodePaymentRequest !== 'function') return null;
      var b = '';
      try { b = String(CT.decodePaymentRequest(t).toEncodedCreqB() || '').toUpperCase(); } catch (e) { return null; }
      if (!/^CREQB1[0-9A-Z]+$/.test(b)) return null;
      var was = FoxyWallet.decodeRequest(t), now = FoxyWallet.decodeRequest(b);
      if (!was || !now || JSON.stringify(was) !== JSON.stringify(now)) return null;
      var src = FoxyWallet.qr(b, { ecc: 'M' });
      if (!src) return null;
      var m = null;
      try { m = /viewBox="0 0 (\d+)/.exec(decodeURIComponent(String(src).replace(/^data:image\/svg\+xml;utf8,/, ''))); } catch (e) { m = null; }
      var modules = m ? Number(m[1]) : 0;
      if (!(modules > 0) || modules > 80) return null;
      return { text: b, src: src, modules: modules };
    },

    /* Frames of an animated QR code for `text` (06-animated-qr.js):
     * { count, next() }, each next() the following frame's text. */
    animatedQr: function (text, maxFragment) { return urEncoder(text, maxFragment); },

    /* The node that signed an invoice (invoicePayee), for the tests. */
    invoiceSigner: function (bolt11) { return invoicePayee(bolt11); },
    /* The invoice's payment hash, or ''. */
    invoiceHash: function (bolt11) { return invoicePaymentHash(bolt11); },

    /* A payment's QUICK CODE (09a-payment-words.js), from its entry and the note kept with it; '' where neither holds what
     * it is made from. Worked out here, never kept, never sent, never logged. */
    paymentWords: function (entry, meta) {
      try { return wordsOf(wordsInputOf(entry, meta || (entry && entry.hash ? (load('foxy.txmeta', {}) || {})[entry.hash] : null))); } catch (e) { return ''; }
    },
    /* The three lists, in their fixed order, and the code one input makes: for the tests that pin them. */
    paymentWordLists: function () {
      return { feelings: WORDS_FEELINGS.slice(), colors: WORDS_COLORS.slice(), animals: WORDS_ANIMALS.slice() };
    },
    paymentWordsOf: function (input) { try { return wordsOf(input); } catch (e) { return ''; } },

    /* The payments in this phone's history that a receipt names (HISTORY's search, 16-history-lists.js `histFindSet`).
     *
     * A receipt is what one side of a payment can hand the other: a payment's three words, a Lightning invoice, its payment
     * hash, its preimage (the proof of payment), a Cashu token, an on-chain transaction id, or a payment's own id. Each is
     * held against what this phone kept of every payment, at every mint:
     *   three words   the name each entry's words make (`paymentWords`), in any case and with any spaces
     *   an invoice    by its payment hash: a receive's `payHash`, a payment's invoice (`bolt11`), a preimage that hashes to it
     *   64 hex digits as a payment hash, as a preimage (hashed, or kept as it is on a payment), or as a transaction id
     *   a token       by its pieces: the fingerprint a receive keeps (`fp`) or names its entry by (a till's, a scanned one),
     *                 a token this phone made and still keeps the text or fingerprint of, and the public value of each
     *                 piece a payment kept (`ys`, the audit trail); ecash taken before entries kept a fingerprint is told
     *                 by `taken`, the record of ecash this phone swapped in
     *   anything else as a payment's own id, exactly; and letters, from the third, as part of a payment's three words
     *   a proof     a PROOF OF PAYMENT another Foxy shared (JSON): by each part it holds, as above, and its ecash pieces' Ys
     * { kind, hits: [{ hash, mint, dir }], taken: { at, sats } | null }, newest first. `kind` is 'empty', 'proof', 'words',
     * 'invoice', 'hex', 'token' or 'id'.
     *
     * Read from this phone's own records and nothing else: no mint, no relay and no network is asked, and nothing is
     * written. The text is not kept and not logged. */
    findPayment: function (text) {
      var raw = String(text == null ? '' : text).trim();
      var out = /** @type {any} */ ({ kind: 'empty', hits: [], taken: null });
      if (!raw) return out;
      var rows = load(K.log, []);
      if (!Array.isArray(rows)) rows = [];
      var tags = load('foxy.txmeta', {}) || {};
      var seen = {};
      var hit = function (r) {
        if (!r || typeof r.hash !== 'string' || !r.hash || seen[r.hash]) return;
        seen[r.hash] = true;
        out.hits.push({ hash: r.hash, mint: String(r.mint || '').replace(/\/+$/, ''), dir: r.dir === 'in' ? 'in' : 'out' });
      };
      var lc = function (v) { return typeof v === 'string' ? v.trim().toLowerCase() : ''; };
      var hashed = function (hex) {
        try { return /^[0-9a-f]{64}$/.test(hex) ? hexOf(sha256(Array.prototype.slice.call(bytesOfHex(hex)))) : ''; } catch (e) { return ''; }
      };
      var billHash = function (r) { return (r && typeof r.bolt11 === 'string' && r.bolt11) ? invoicePaymentHash(r.bolt11) : ''; };
      /* A PROOF OF PAYMENT another Foxy shared (the detail's SHARE PROOF, 26-render-history-and-contacts.js `txProof`): a JSON
       * record of what proves the payment. Each part is looked up as it would be pasted on its own (its preimage, payment
       * hash, invoice or transaction id), and its ecash by the fingerprint of the pieces and the value a mint knows each piece
       * by (`ys`). Nothing in it can spend, and nothing here spends or changes anything. */
      if (/^\{[\s\S]*\}$/.test(raw) && raw.length <= 20000) {
        var pr = null;
        try { pr = JSON.parse(raw); } catch (e) { pr = null; }
        var str = function (v) { return typeof v === 'string' ? v.trim() : ''; };
        if (pr && typeof pr === 'object' && !Array.isArray(pr)
            && (str(pr.preimage) || str(pr.paymentHash) || str(pr.invoice) || str(pr.txid) || str(pr.fingerprint) || Array.isArray(pr.ys))) {
          out.kind = 'proof';
          var byRow = {};
          rows.forEach(function (r) { if (r && typeof r.hash === 'string' && !byRow[r.hash]) byRow[r.hash] = r; });
          [str(pr.preimage), str(pr.paymentHash), str(pr.invoice), str(pr.txid)].forEach(function (part) {
            if (!part || part.charAt(0) === '{') return;
            FoxyWallet.findPayment(part).hits.forEach(function (h) { if (byRow[h.hash]) hit(byRow[h.hash]); });
          });
          var fpr = str(pr.fingerprint);
          if (/^[0-9a-z]{14}$/.test(fpr)) {
            rows.forEach(function (r) {
              if (!r || typeof r.hash !== 'string') return;
              var m = tags[r.hash] || {};
              if (r.fp === fpr || m.fp === fpr || (r.hash.length > fpr.length && r.hash.slice(-fpr.length) === fpr)) hit(r);
            });
          }
          var wantY = {};
          (Array.isArray(pr.ys) ? pr.ys : []).forEach(function (y) { if (typeof y === 'string' && /^0[23][0-9a-fA-F]{64}$/.test(y)) wantY[y.toLowerCase()] = true; });
          if (Object.keys(wantY).length) {
            (load(K.audit, []) || []).forEach(function (a) {
              if (!a || !byRow[a.hash]) return;
              if ((Array.isArray(a.ys) ? a.ys : []).some(function (y) { return !!wantY[String(y || '').toLowerCase()]; })) hit(byRow[a.hash]);
            });
          }
          // newest first, as the log is
          var at = {};
          rows.forEach(function (r, i) { if (r && typeof r.hash === 'string' && at[r.hash] === undefined) at[r.hash] = i; });
          out.hits.sort(function (a, b) { return at[a.hash] - at[b.hash]; });
          return out;
        }
      }
      var named = wordsAsked(raw);
      if (named) {
        out.kind = 'words';
        // every payment whose QUICK CODE it is: codes collide, so all of them, for the person to tell apart
        rows.forEach(function (r) {
          var w = '';
          try { w = wordsOf(wordsInputOf(r, r && tags[r.hash])); } catch (e) { w = ''; }
          if (w && w.replace(/ /g, '') === named) hit(r);
        });
        return out;
      }
      var plain = raw.replace(/^lightning:/i, '');
      var kind = FoxyWallet.classify(raw);
      if (kind === 'invoice') {
        out.kind = 'invoice';
        var ph = invoicePaymentHash(plain);
        rows.forEach(function (r) {
          if (!r) return;
          if (lc(r.bolt11) && lc(r.bolt11) === plain.toLowerCase()) { hit(r); return; }
          if (!ph) return;
          // (and a till keeper's row of a sale its cashier says this invoice paid, `saleHash`: POS-M10)
          if (lc(r.payHash) === ph || billHash(r) === ph || (lc(r.preimage) && hashed(lc(r.preimage)) === ph) || lc(r.saleHash) === ph) hit(r);
        });
        return out;
      }
      var hex = plain.toLowerCase().replace(/:\d+$/, '');
      if (/^[0-9a-f]{64}$/.test(hex)) {
        out.kind = 'hex';
        var ofHex = hashed(hex);
        rows.forEach(function (r) {
          if (!r) return;
          var pay = lc(r.payHash), bill = billHash(r), pre = lc(r.preimage), sale = lc(r.saleHash);
          var m = tags[r.hash] || {};
          if ((pay && (pay === hex || pay === ofHex)) || (bill && (bill === hex || bill === ofHex)) || (sale && (sale === hex || sale === ofHex))
              || (pre && (pre === hex || hashed(pre) === hex)) || lc(m.txid).replace(/:\d+$/, '') === hex || lc(r.hash) === hex) hit(r);
        });
        return out;
      }
      if (kind === 'token') {
        out.kind = 'token';
        // read from the text alone, as the wallet's own notes are: no wallet and no mint is asked (`piecesOfText`)
        var proofs = piecesOfText(raw);
        if (!proofs.length) return out;
        var f = piecesFingerprint(proofs);
        var secrets = {};
        proofs.forEach(function (p) { if (p && typeof p.secret === 'string') secrets[p.secret] = true; });
        var ys = {};
        proofs.forEach(function (p) { var y = lookupOf(p); if (y) ys[y] = true; });
        var shares = function (list) {
          return (Array.isArray(list) ? list : []).some(function (p) { return !!(p && typeof p.secret === 'string' && secrets[p.secret]); });
        };
        var byHash = {};
        rows.forEach(function (r) { if (r && typeof r.hash === 'string' && !byHash[r.hash]) byHash[r.hash] = r; });
        rows.forEach(function (r) {
          if (!r || typeof r.hash !== 'string') return;
          var m = tags[r.hash] || {};
          if (r.fp === f || m.fp === f || (r.hash.length > f.length && r.hash.slice(-f.length) === f)) { hit(r); return; }
          var held = [m.token, m.kept, m.changeToken].filter(function (x) { return typeof x === 'string' && x; });
          for (var i = 0; i < held.length; i++) {
            if (shares(piecesOfText(held[i]))) { hit(r); return; }
          }
        });
        var trail = load(K.audit, []);
        (Array.isArray(trail) ? trail : []).forEach(function (a) {
          if (!a || !byHash[a.hash]) return;
          var listed = (Array.isArray(a.ys) ? a.ys : []).some(function (y) { return !!ys[String(y || '').toLowerCase()]; });
          if (listed || shares(a.inputs)) hit(byHash[a.hash]);
        });
        if (!out.hits.length) {
          var was = takenBefore(proofs);
          if (was) out.taken = { at: Number(was.at) || 0, sats: Math.max(0, Math.round(Number(was.sats) || 0)) };
        }
        // newest first, as the log is: hits from the trail came after the rows' own
        var order = {};
        rows.forEach(function (r, i) { if (r && typeof r.hash === 'string' && order[r.hash] === undefined) order[r.hash] = i; });
        out.hits.sort(function (a, b) { return order[a.hash] - order[b.hash]; });
        return out;
      }
      out.kind = 'id';
      rows.forEach(function (r) { if (r && r.hash === raw) hit(r); });
      /* And part of a QUICK CODE, as it is being typed (the keeper, 2026-11-27: "typing a quick code into the history search
       * does not find the transaction"): the box looks at every letter, and only a whole code was ever looked up, so each step
       * on the way said nothing matched, even beside a card titled with that code. Letters alone, from the third, in any case
       * and with or without spaces: every payment whose code holds them, for the person to tell apart. Still the person's own
       * search and nothing more (09a-payment-words.js): 'id', so the page goes on finding notes and addresses too. */
      var part = String(raw).toLowerCase().replace(/\s+/g, '');
      if (part.length >= 3 && part.length <= 60 && /^[a-z]+$/.test(part)) {
        rows.forEach(function (r) {
          var w = '';
          try { w = wordsOf(wordsInputOf(r, r && tags[r.hash])); } catch (e) { w = ''; }
          if (w && w.replace(/ /g, '').indexOf(part) >= 0) hit(r);
        });
      }
      return out;
    },

    /* Was this invoice made by the mint this wallet pays from? True only when
     * its signing node is that mint's known node (05-paying-this-mint.js), the
     * signature checked against the node it names, and only for a bitcoin
     * invoice that has not expired (QR-C1): a testnet or regtest invoice, or
     * one past its time, is not a payment to make with a token. */
    invoiceFromThisMint: function (bolt11) {
      var node = mintUrl ? mintNodeOf(mintUrl) : null;
      return !!(node && mainnetInvoice(bolt11) && invoiceUnexpired(bolt11) && invoicePayee(bolt11) === node);
    },

    /* Back in the foreground: the seed read now, while the person is looking,
     * so nothing later in the visit asks for Face ID. The phone forgets the seed
     * as Foxy leaves (SeedVault.forgetNativeSeed); the next action that needed
     * it asked at that moment, and a REDEEM after pasting a token from another
     * app stopped for Face ID. seedStatus reads it
     * through SeedVault.seedForSecrets and keeps it until Foxy leaves again.
     * Resolves true when the seed is there. */
    openSeedForVisit: function (opts) {
      if (!bridged() || !nativeSeedKnown) return Promise.resolve(false);
      var arriving = !!(opts && opts.arriving);
      /* Not on an empty wallet. Face ID once per visit is what the design calls
       * for, but a wallet with nothing in it has nothing to unlock, and asking
       * anyway is friction in front of somebody who has not started yet. The first money arriving makes it worth asking. */
      /* Unless they have asked for it.
       *
       * The empty-wallet exemption is for somebody who has not chosen yet —
       * friction in front of a wallet with nothing in it. Once they pick Face
       * ID on the SECURE FOXY card that is no longer who they are: they asked
       * for Face ID on every return to the foreground, so they get it, with a
       * balance or without one. */
      var chose = FoxyWallet.secureChoice && FoxyWallet.secureChoice() === 'device';
      if (!arriving && !chose && !sumProofs(proofs())) return Promise.resolve(false);
      /* Money arriving is that moment, and it is the exception to the line
       * above: taking a token derives its secrets from the seed, so the seed
       * is read whatever this decides. On a wallet that was still empty the
       * test above had declined to open it on the way in, so the ask landed
       * in the middle of the claim instead — a first receive put
       * Face ID up four and a half seconds after the paste, over the
       * confirmation that was arriving behind it.
       * Asked here, it belongs to the tap that started the receive.
       *
       * Never while Foxy is hidden: iOS puts up no prompt then, and a claim a
       * watcher makes in the background has its own read on the way out. */
      if (arriving && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return Promise.resolve(false);
      }
      return nativeJson('seedStatus', {}, PERSON_MS).then(function (j) { return j.exists === true; },
        function () { return false; });
    },

    /* The terms a sat request of this phone's was agreed for, once a price
     * was talked over: { usd, rate, ageMs, seenAt, from, convert }. Kept on
     * the open request, read back with the payment that answers it, and
     * written into that payment's history row (07-request-delivery.js,
     * `noteRequestTerms`). True when kept; false when no sat request of that
     * id is open here. */
    noteRequestTerms: function (id, terms) { return noteRequestTerms(id, terms); },

    /* A Cashu payment request (NUT-18) for `sats` at the mint this wallet is
     * on, for a payer to answer with ecash instead of Lightning. No
     * description, and single use, so it says only the amount, the mint and,
     * given `deliverTo` (an onion address from openInbox), where the payer's
     * wallet posts the payment. Without one, the payer's wallet shows a token
     * and it is scanned here. With no amount the payer chooses it. `purpose`
     * is told back when it is paid ('receive', or a split's 'split:<bill>:<n>').
     * '' when it cannot be made. */
    /* `opts.unit`: 'sat' (as it always was) or 'usd', and `amount` is then
     * in that unit (sats, or cents). '' when the mint does not issue the
     * unit, read from what this phone knows of it, so it answers the same
     * with no route. A dollar request carries no dollar marker: its amount
     * is the dollars, and no price is asked for anywhere. */
    paymentRequest: function (sats, opts) {
      try {
        var CT = window.CashuTS;
        if (!CT || !CT.PaymentRequest || !mintUrl) return '';
        var unit = unitOf((opts && opts.unit) || 'sat');
        if (!unit || (unit !== 'sat' && unit !== 'usd')) {
          console.warn('[foxy] a payment request in ' + String((opts && opts.unit) || '').slice(0, 16) + ' was not made: Foxy asks only in sats or dollars');
          return '';
        }
        var unitNo = unitRefusal(unit);
        if (unitNo) { console.warn('[foxy] a payment request was not made: ' + unitNo.message); return ''; }
        if (unit !== 'sat' && unitsOf(mintUrl).indexOf(unit) < 0) {
          console.warn('[foxy] a payment request in ' + unit + ' was not made: nothing here says ' + hostOf(mintUrl) + ' issues it');
          return '';
        }
        // one amount per request: the dollar marker is for a sat request priced in dollars, never for a dollar one
        if (unit !== 'sat' && opts && Number(opts.usd) > 0) {
          console.warn('[foxy] a dollar request with a dollar marker as well was not made: one amount per request');
          return '';
        }
        /* None while a late claim has the wallet at another mint: it would
         * name that mint, and ask to be paid there (`claimAway`). This cannot
         * wait, being called in the middle of a render, so it answers as it
         * does when a request cannot be made yet, and the next render after
         * the phone is home makes one. */
        if (claimAway) return '';
        var o = opts || {};
        var id = new Uint8Array(4);
        (window.crypto || window.msCrypto).getRandomValues(id);
        var n = Math.round(Number(sats));
        var mint = String(mintUrl).replace(/\/+$/, '');
        /* Nostr FIRST, then the onion.
         *
         * Order is not decoration here: cashu.me pays the first transport in
         * the list it recognises, and it recognises both. Put the onion first
         * and a browser takes it, cannot resolve it, and — having already
         * swapped the ecash at the mint — loses the money
         * (tools/live/production.md). Put Nostr first and the same wallet takes
         * the one it can actually reach.
         *
         * Foxy is unaffected by the order: deliveryFor
         * (07-request-delivery.js) looks for an onion before it looks for a
         * Nostr target, whatever position they are in, so a payment between
         * two Foxys still goes phone to phone and leaves nothing on a relay. */
        var to = o.deliverTo && typeof o.deliverTo === 'object' ? o.deliverTo : {};
        var transport = [];
        if (/^nprofile1[02-9ac-hj-np-z]{20,}$/.test(to.nostr)) {
          transport.push({ type: CT.PaymentRequestTransportType.NOSTR, target: to.nostr,
                           tags: [['n', '17']] });
        }
        if (/^http:\/\/[a-z2-7]{55}d\.onion\/[0-9a-f]{16,64}$/.test(to.onion)) {
          transport.push({ type: CT.PaymentRequestTransportType.POST, target: to.onion, tags: [] });
        }
        /* A key to lock the ecash to (NUT-11 through NUT-18's nut10). The
         * payer's wallet then mints proofs only this phone can spend, so a
         * token taken off the air — or off a relay — is worthless to whoever
         * took it. `o.lock` false turns it off — for a payer with no network,
         * who cannot mint locked proofs at all. */
        /* Taken from the primed pool, never made here.
         *
         * It was a fresh random key, made in this function. That is a key the
         * twelve words cannot rebuild, so ecash locked to it on a phone that is
         * lost is money nobody can ever move. The keys are derived from the seed
         * now, at NUT-13's path, by the phone (Foxy/Keychain/P2PK.swift) — and
         * this function is synchronous, called in the middle of a render, so
         * what it can do is take one the phone derived earlier. `primeLocks`
         * fills the pool and `railRequest` waits on it.
         *
         * An empty pool sends the request UNLOCKED. Not a random key: a random
         * key is the whole bug, and falling back to one here would put it back
         * on the one path nobody would think to look at again. */
        /* Only where the mint will honour it (NUT-11).
         *
         * Decided here, before the request goes out, rather than by letting a
         * payer try and fail: a lock a mint does not understand would have the
         * payer's swap refused with the money half moved. A mint without it
         * gets an unlocked request, which is what every request was until now.
         */
        /* `needLocal()`, not `need()`: reading what the mint said sends nothing,
         * and `need()` asserts the route, so an offline phone got canLock
         * false and asked to be paid unlocked — which is the one payment an
         * offline phone then refuses to take. */
        var canLock = false;
        try {
          var nuts = (needLocal().getMintInfo() || {}).nuts || {};
          var n11 = nuts['11'] || nuts[11];
          canLock = !!n11 && (n11.supported === undefined || n11.supported === true);
        } catch (e) { canLock = false; }
        /* The index is taken and the row is filed before the lock goes into the
         * request.
         *
         * It was the other way round, and the write threw its refusal away, so
         * a full store sent out a request naming a key this phone could not
         * open — and the payer's money is destroyed by paying it, because their
         * wallet swaps into proofs locked to that key before it delivers
         * anything (keepLockKey). Written first, the request can
         * only ever carry a lock this phone kept.
         *
         * A refusal drops the lock, not the request. Unlocked is what every
         * request was before requests were locked: worth less — a token taken
         * off the air is worth something to whoever took it, and the swap can no
         * longer be held back from the mint — and worth everything beside a request
         * nobody can answer. Caught here rather than left to the catch below,
         * which returns '' — and '' is a receive screen whose QR never
         * appears. */
        /* The mints it names: the one the phone is on first, where it is paid
         * as it stands and its invoice is made, then a till's others
         * (`o.mints`, 08d-till.js; a cashier's are its code's), at any of
         * which a payer's own ecash pays it as it stands and stays there. A
         * payer at none of them crosses into the first. One that does not
         * issue the request's unit is left off (a till in both, at a mint of
         * sats alone, asked in dollars): its payer crosses into the first as
         * any other mint's does. The mint the phone is on was held to the unit
         * above, and refuses the request. Each honours the lock where there is
         * one: a payer told it may pay at a mint that cannot keep the lock
         * would be paying in the open. */
        /* Before any key is taken for it, so a request refused here takes
         * nothing from the pool. */
        var tillAt = null;
        if (o.lockPub) { try { tillAt = tillTermsFor(o.lockPub, unit, mint); } catch (eAt) { tillAt = null; } }
        var willLock = !!o.lockPub || (o.lock !== false && canLock);
        var named = tillAt ? tillMintsOf(tillAt) : (Array.isArray(o.mints) && o.mints.length ? o.mints : null);
        var mints = [mint];
        if (named) {
          var listed = tillMintList(named, canonicalMint(mint));
          if (!listed.length) {
            console.warn('[foxy] a request at several mints was not made: they are not mint addresses, or do not include ' + hostOf(mint));
            return '';
          }
          var issuing = [];
          for (var mi = 1; mi < listed.length; mi++) {
            // (a mint nothing is known of here says no units, and is left off a dollar request: its payer crosses in)
            var has = unitsOf(listed[mi]);
            if (unit === 'sat' ? (has.length > 0 && has.indexOf('sat') < 0) : has.indexOf(unit) < 0) {
              console.log('[foxy] a request in ' + unit + ' leaves ' + hostOf(listed[mi]) + ' off its mints: it does not issue ' + unitName(unit));
              continue;
            }
            if (willLock && !tillMintLocks(listed[mi])) {
              console.warn('[foxy] a request at several mints was not made: ' + hostOf(listed[mi]) + ' does not honour a lock');
              return '';
            }
            issuing.push(listed[mi]);
          }
          mints = [mint].concat(issuing);
        }
        var lock;
        /* A till's request (`o.lockPub`, 08d-till.js): locked to the keeper's
         * key on the code this phone works by, never to one of this phone's,
         * and nothing taken from the pool. Made only where the lock holds:
         * without one, what was paid would be the cashier's to spend. */
        var tillPass = null, tillSale = null, tillPriced = null;
        if (o.lockPub) {
          try { tillPass = tillTermsFor(o.lockPub, unit, mint); }
          catch (eTill) { console.warn('[foxy] a till request was not made: ' + eTill.message); return ''; }
          if (!canLock) { console.warn('[foxy] a till request was not made: the mint does not honour a lock'); return ''; }
          /* Dollars typed with no route (`o.usd`, no sats): asked in sats at this phone's last bitcoin price, and that
           * price said beside the dollars, so the request has a price. It went out for no amount, and any payment closed
           * the sale, one sat a five-dollar one (red team 2026-11-12, till M1). The payer weighs that price against its
           * own and is asked where they are more than 2% apart; the till asks the cashier about a payment more than 2%
           * short of it (08d-till.js `tillPricedOf`). A phone that has never seen a price asks in sats only. */
          if (unit === 'sat' && Number(o.usd) > 0 && !(n > 0)) {
            tillPriced = tillPriceFor(o.usd);
            if (!tillPriced) {
              console.warn('[foxy] a till request was not made: this phone has never seen a bitcoin price, so it cannot ask in dollars');
              return '';
            }
            n = tillPriced.sats;
            /* Its tip, typed in dollars as the sale was (`o.tillTipCents`): the same part of the sats asked. It was
             * dropped, and the whole tip stayed with the keeper (red team 2026-11-22, POS-H9). */
            var tipCents = Math.round(Number(o.tillTipCents) || 0);
            if (tipCents > 0 && !(Number(o.tillTip) > 0)) o = Object.assign({}, o, { tillTip: Math.floor(n * Math.min(tipCents, Number(o.usd)) / Number(o.usd)) });
          }
          /* Locked to a key of this request's own, the code's key moved by a nonce (08d-till.js `tillSaleKey`), never to
           * the code's key itself: a payment to it is good at this request alone, on this till alone. */
          try {
            tillSale = tillSaleNew(tillPass);
            // kept for the code's life, before the request is shown: its key may be paid long after it closes (08d-till.js)
            var tipKeep = Math.round(Number(o.tillTip) || 0);
            tillIssuedKeep(tillPass, tillSale, { amount: n > 0 ? n : 0, unit: unit, mints: mints, priced: tillPriced,
                                                 tip: tipKeep > 0 && tillPass.tips === true ? (n > 0 ? Math.min(tipKeep, n) : 0) : 0 });
          }
          catch (eSale) { console.warn('[foxy] a till request was not made: ' + eSale.message); return ''; }
          lock = { kind: 'P2PK', data: tillSale.lock, tags: [] };
        } else if (o.lock !== false && canLock) {
          try {
            var pub = takeLockKey(hexOf(id), { unit: unit, amount: n > 0 ? n : 0 });
            if (/^0[23][0-9a-f]{64}$/i.test(pub)) lock = { kind: 'P2PK', data: pub, tags: [] };
            else console.warn('[foxy] no lock key was primed for this request, so it goes out unlocked');
          } catch (e) {
            console.warn('[foxy] the key for this request could not be kept, so it goes out unlocked:',
                         (e && e.message) || e);
            lock = undefined;
          }
          // and fill the pool behind it, so the next request has one
          primeLockPool();
        }
        /* A request that names dollars and no sats, for a phone with no route.
         *
         * Its bitcoin price may be hours old, so it does not do the conversion:
         * it says what it wants in dollars and what its own price was, and the
         * phone that has a current one works out the sats and offers them back
         * (`tapQuote`). Nothing has left anybody at that point, which is why the
         * order is this way round.
         *
         * It rides in the description, which is where NUT-18 puts words for a
         * person, and it is written to be both: another wallet shows "$5.00" and
         * lets the payer choose an amount, which is honest, and Foxy reads the
         * rest. A request with a sat amount carries none of this. */
        var says = '';
        /* A till's (above): the sats it asks, and the dollars and the price that made them. No `at`: when this phone
         * last saw a price tells a stranger when it was last online, and the payer weighs only the price. */
        if (tillPriced) says = '$' + (tillPriced.usd / 100).toFixed(2) + ' · foxy1 usd=' + tillPriced.usd + ' rate=' + tillPriced.rate;
        else if (unit === 'sat' && Number(o.usd) > 0 && !(n > 0)) {
          says = '$' + (Number(o.usd) / 100).toFixed(2)
            + ' \u00b7 foxy1 usd=' + Math.round(Number(o.usd));
          /* The asking phone's own price goes only if the caller offers it, and
           * the offline receive does not offer it. It is no use to the payer —
           * the comparison happens on this phone, against what this phone last
           * saw — and "I last saw $83,481, two hours ago" tells a stranger when
           * this phone was last online. The marker itself has to ride either
           * way, because it is what carries the dollar amount. */
          if (Number(o.rate) > 0 && Number(o.rateAt) > 0) {
            says += ' rate=' + Math.round(Number(o.rate)) + ' at=' + Math.round(Number(o.rateAt) / 1000);
          }
        }
        var text = new CT.PaymentRequest(transport, hexOf(id), n > 0 ? n : undefined, unit,
          mints, says || undefined, true, lock).toEncodedRequest();
        /* The list on the open request whenever one was named, one mint
         * included: a till's request is paid where it listed, even after the
         * till has closed and the phone gone home (`readPayment`). */
        noteOpenRequest(hexOf(id), n > 0 ? n : 0, mint, tillPass ? 'till' : o.purpose, unit, o.kept === true,
                        named ? [canonicalMint(mint)].concat(mints.slice(1)) : null);
        // keep this shown Cashu code's Nostr inbox key in the phone's Keychain for 24 hours (RequestKeys)
        if (/^nprofile1[02-9ac-hj-np-z]{20,}$/.test(to.nostr)) {
          var keepBody = { reqId: hexOf(id) };
          var keepPub = nprofilePubkey(to.nostr);
          if (keepPub) keepBody.pub = keepPub;
          try { bridgeAsk('reqKeyKeep', keepBody, 5000).catch(function () {}); } catch (eKeep) {}
        }
        /* The other half of a pair (`o.twin`: the text, or the id, of a request made a moment before for the same price in the
         * other currency, a till in both's: 12-receive.js `tillTwinRequest`). Either answers it, and the first paid closes the
         * other (`closeTwin`), so one price is never paid twice. */
        if (o.twin) pairRequests(hexOf(id), o.twin);
        // the keeper's key and where to send what is paid, on the open request (`tillRequestLock`, `tillRequestPaid`)
        if (tillPass && tillSale) {
          var openTill = openRequests[hexOf(id)];
          openTill.tillLock = tillSale.lock;
          openTill.tillNonce = tillSale.nonce;
          openTill.tillPass = tillPass.id;
          openTill.tillTo = tillPass.to;
          openTill.tillExp = tillPass.exp;
          // asked offline: the dollars and the price its sats were worked out at (`tillPricedOf`)
          if (tillPriced) { openTill.tillUsd = tillPriced.usd; openTill.tillRate = tillPriced.rate; }
          /* The part of it that is a tip (`o.tillTip`, in its unit), on a code that offers tips: said to the
           * keeper with the payment (08d-till.js `tillOutboxAdd`), never more than the request. */
          var tipAsk = Math.round(Number(o.tillTip) || 0);
          if (tipAsk > 0 && tillPass.tips === true) openTill.tillTip = n > 0 ? Math.min(tipAsk, n) : 0;
          saveOpenRequests();
        }
        return text;
      } catch (e) {
        return '';
      }
    },

    /* ---- the price leg, before any money ---------------------------------
     *
     * A receiver with no route asks in dollars, because its own bitcoin price
     * may be hours old and a wrong conversion is a wrong amount of money. The
     * payer, who has a current one, says what its price is and what that makes
     * of the amount; the receiver compares it with what it last saw and agrees
     * or does not. Only then does a request with a sat amount go back, and only
     * then is anything paid — so the sats never leave the payer until the
     * receiver has agreed to the number.
     *
     * The receiver does not have to trust the payer's price. It is told the
     * difference and shown the sats, and it agrees to the sats. A payer who lies
     * about the price is lying about how many sats they are offering, which is
     * the number on the screen. */

    /* Is this a request that asks in dollars and leaves the conversion open? */
    asksInDollars: function (req) {
      return !!(req && Number(req.usd) > 0 && !(Number(req.sats) > 0));
    },

    /* How long a price is believed (`PRICE_TOO_OLD_MS`, a day). */
    PRICE_TOO_OLD_MS: PRICE_TOO_OLD_MS,

    /* Whether a bitcoin price is too old to work an amount out from.
     *
     * Two ways to ask, because two phones' prices are known differently. This
     * phone's own is known by when it was seen (`at`, its own clock), and one
     * more than five minutes in the future is too old as well: the clock and
     * the price disagree, and neither can be believed. The other phone's is
     * known only by how old it said it was (`ageMs`, with `at` null), which
     * needs neither clock to be right. An age that is missing, not a number or
     * below nothing is too old: a figure nobody will date is a guess. */
    priceTooOld: function (at, ageMs) {
      var now = Date.now();
      if (at !== null && at !== undefined) {
        var t = Number(at);
        if (!(t > 0) || !isFinite(t)) return true;
        return t > now + 300000 || now - t > PRICE_TOO_OLD_MS;
      }
      if (typeof ageMs !== 'number' || !isFinite(ageMs) || ageMs < 0) return true;
      return ageMs > PRICE_TOO_OLD_MS;
    },

    /* The payer's answer to one: this phone's price, when it saw it, and the
     * sats that makes. Null when there is no price to answer with — a payer
     * without one has nothing to offer and should not pretend.
     *
     * Two kinds of request are answered. One that asks in dollars and leaves
     * the conversion open (`asksInDollars`), as before; and a request in
     * dollar ecash (unit usd, its amount in cents) from a wallet that said it
     * will take sats for it and swap them into dollars itself. The second is
     * marked `forUnit: 'usd'`, so the receiver knows which question its
     * answer is for.
     *
     * Null as well when this phone's own price is more than a day old. The
     * screen refuses before it gets here; this is so nothing that calls it
     * can work an amount out from a figure that old. */
    quoteFor: function (req) {
      if (!req) return null;
      var cents = 0, forUnit = '';
      if (FoxyWallet.asksInDollars(req)) {
        cents = Number(req.usd);
      } else if (unitOf(req.unit) === 'usd') {
        cents = Math.round(satsOf(req.amount));
        forUnit = 'usd';
      } else {
        return null;
      }
      if (!(cents > 0) || !isFinite(cents)) return null;
      var mine = FoxyWallet.lastPrice();
      if (!mine.rate) return null;
      if (FoxyWallet.priceTooOld(mine.at)) return null;
      var sats = Math.round((cents / 100) / mine.rate * 1e8);
      if (!(sats > 0)) return null;
      var quote = /** @type {any} */ ({ id: String(req.id || ''), usd: cents, rate: mine.rate,
                                        at: mine.at, ageMs: mine.ageMs, sats: sats });
      if (forUnit) quote.forUnit = forUnit;
      return quote;
    },

    /* The other way round, for a till: what a dollar card is to pay, in cents,
     * for `sats` asked, at this phone's own price. `typed` is the cents the
     * person typed where they typed dollars, which the card then pays exactly,
     * not a figure turned into sats and back. Rounded up to the whole cent: a
     * cent is a thousand sats and more, and to the nearest would leave the
     * receiver short of what it asked by up to half of one, where up costs the
     * holder a cent at most, and the holder sees the figure before tapping.
     * Resolves nothing: { sats, cents, rate, at, ageMs }, or null with no
     * price, or one over a day old (or ahead of this phone's clock), or no
     * amount. */
    centsFor: function (sats, typed) {
      var mine = FoxyWallet.lastPrice();
      if (!mine.rate) return null;
      if (FoxyWallet.priceTooOld(mine.at)) return null;
      var n = Math.round(Number(sats) || 0);
      if (!(n > 0)) return null;
      var cents = Number(typed) > 0 ? Math.round(Number(typed)) : Math.ceil(n * mine.rate / 1e6);
      if (!(cents > 0)) return null;
      return { sats: n, cents: cents, rate: mine.rate, at: mine.at, ageMs: mine.ageMs };
    },

    /* The payer's other answer: "I have no route, and my sats are at this mint."
     *
     * Ecash is only ever worth what its own mint will honour, so a phone with
     * no route and no balance at the mint a request names cannot answer it at
     * all: it cannot melt, it cannot move, it cannot even swap. What it can do
     * is say so — and the phone that *does* have a route can work out what it
     * costs to bring that money home and ask for it.
     *
     * Null when there is nothing to say: a route makes this the payer's own
     * problem to solve (`transferQuote`), the same mint makes it no problem,
     * and no balance there makes it unanswerable. */
    stuckAtMint: function (req) {
      if (!req || !FoxyWallet.privacy || !FoxyWallet.privacy().offline) return null;
      var theirs = String((req.mints || [])[0] || '').replace(/\/+$/, '');
      var mine = String(mintUrl || '').replace(/\/+$/, '');
      if (!theirs || !mine || theirs === mine) return null;
      // and any other mint it names (a till's): ecash there pays it as it stands
      if ((req.mints || []).some(function (m) { return canonicalMint(String(m || '')) === canonicalMint(mine); })) return null;
      var held = FoxyWallet.balanceAt(mine);
      if (!(held > 0)) return null;
      /* What it can hand over, which is less than what it holds at a mint
       * that charges: the receiver's fee for taking the pieces is the
       * payer's, and is added to whatever is asked. Saying the whole pile
       * had the receiver's check pass an amount this phone's own send then
       * refused — asked 516 of a payer holding 516, "that needs 517"
       * (tools/live/offline-cross-scenarios.js `edge-carry`). */
      var have = held;
      try { if (wallet) have = Math.max(0, held - swapFeeFor(wallet, proofs(mintOf(wallet)))); } catch (e) { have = held; }
      if (!(have > 0)) return null;
      return { id: String(req.id || ''), mint: mine, have: have,
               sats: Math.round(Number(req.sats) || 0) };
    },

    /* The receiver's answer to that: what the payer must send, at their mint,
     * for `sats` to end up here.
     *
     * Every cost is on the payer — the route home, and both mints' fees for
     * spending pieces neither has issued yet — because the receiver named an
     * amount and the amount is what they get. Nothing is promised until the
     * quote comes back from two real mints, and nothing has moved when it does.
     *
     * The plan comes back with it: the receiver runs it once the payer's ecash
     * is swapped in, which is the moment there is no longer any risk in this at
     * all. */
    crossTerms: function (stuck, sats) {
      var want = Math.round(Number(sats) || 0);
      var from = String((stuck && stuck.mint) || '').replace(/\/+$/, '');
      var to = String(mintUrl || '').replace(/\/+$/, '');
      if (!from) return Promise.reject(new Error('They did not say which mint they are at.'));
      if (!to) return Promise.reject(new Error('No mint is connected.'));
      if (from === to) return Promise.reject(new Error('That is the mint this phone is on.'));
      if (!(want > 0)) return Promise.reject(new Error('Ask for an amount above zero.'));
      return FoxyWallet.transferQuote(from, want, { to: to, quoteOnly: true }).then(function (plan) {
        var extra = Math.max(0, Number(plan.feeSats) || 0) + Math.max(0, Number(plan.inPadSats) || 0);
        var ask = want + extra;
        if (stuck && Number(stuck.have) > 0 && ask > Number(stuck.have)) {
          var short = /** @type {any} */ (new Error(
            'Bringing ' + want + ' sats here from ' + from.replace(/^https?:\/\//, '')
            + ' costs ' + extra + ' on top, and they hold ' + stuck.have + ' there.'));
          short.foxyAsk = ask;
          short.foxyHave = Number(stuck.have);
          throw short;
        }
        console.log('[foxy] cross-mint: asking ' + ask + ' at ' + from.replace(/^https?:\/\//, '')
                    + ' so ' + want + ' lands here (' + extra + ' of fees, all theirs)');
        return { from: from, to: to, net: want, ask: ask, feeSats: extra, plan: plan };
      });
    },

    /* What the receiver makes of that quote: the sats offered, and how the
     * payer's price compares with the last one this phone saw. `theirs` is the
     * quote as it arrived; everything else is worked out here, from what this
     * phone knows, so a payer cannot dress up the comparison.
     *
     * `differsPct` is signed: positive means their price is higher than the one
     * this phone last saw, which is the direction that makes the amount fewer
     * sats. Null when this phone has never seen a price, or saw it more than
     * a day ago, and the person is then agreeing to a number with nothing to
     * weigh it against — which the screen has to say. */
    /* The payment reader, for the tests: what `_requestPaid` does first. */
    readPayment: function (body) { return readPayment(body, mintUrl); },

    /* Close the open requests for one share of a bill, or for a whole bill ('split:<bill>:'), 07-request-delivery.js. */
    closeRequests: function (purpose) { return closeRequests(purpose); },

    readQuote: function (text) {
      var got = null;
      try { got = JSON.parse(String(text || '')); } catch (e) { return null; }
      if (!got || typeof got !== 'object') return null;
      var sats = Math.round(Number(got.sats));
      var rate = Number(got.rate);
      if (!(sats > 0) || !(rate > 0)) return null;
      /* The sats have to be the dollars at the price it names, worked out as
       * `quoteFor` works them out. The price is what this phone weighs and
       * what can agree by itself; a quote naming this phone's own price and
       * any number of sats would be agreed to without anyone being asked. */
      var cents = Number(got.usd);
      if (!(cents > 0) || !isFinite(cents) || sats !== Math.round((cents / 100) / rate * 1e8)) return null;
      var mine = FoxyWallet.lastPrice();
      /* How old their price is, as they said it: an age and not a time, so
       * neither phone's clock has to be right. Missing or not a number is
       * null, and null is too old (`priceTooOld`). Their `at` is never read. */
      var theirAgeMs = typeof got.ageMs === 'number' && isFinite(got.ageMs) && got.ageMs >= 0 ? got.ageMs : null;
      /* This phone's own price more than a day old is no yardstick: there is
       * no fair comparison, so none is made, and with none the screen asks
       * the person rather than agreeing by itself. It does not refuse. The
       * payer's price sets the amount, and a receiver offline for days with
       * a payer online is the case this has to work for. */
      var myTooOld = mine.rate ? FoxyWallet.priceTooOld(mine.at) : false;
      var differsPct = mine.rate && !myTooOld ? ((rate - mine.rate) / mine.rate) * 100 : null;
      return {
        id: String(got.id || ''), usd: Math.round(Number(got.usd)) || 0,
        sats: sats, theirRate: rate,
        myRate: mine.rate, myRateAgeMs: mine.rate ? mine.ageMs : 0,
        differsPct: differsPct,
        theirAgeMs: theirAgeMs,
        // when they saw it, on this phone's clock
        theirSeenAt: theirAgeMs === null ? null : Date.now() - theirAgeMs,
        tooOld: FoxyWallet.priceTooOld(null, theirAgeMs),
        myTooOld: myTooOld,
        // which question this answers: '' a request asking in dollars, 'usd' a request in dollar ecash
        forUnit: got.forUnit === 'usd' ? 'usd' : '',
      };
    },

    /* The ways this phone can be paid a request, open until closeInbox:
     * { onion: 'http://<56>.onion/<path>', nostr: 'nprofile1...' }. Either may
     * be missing. Rejects when neither could be made — without Tor (Orbot, or
     * not connected yet) — and the request then goes without any, which means
     * the payer shows a token and it is scanned back. */
    openInbox: function () {
      return bridgeAsk('inboxOpen', {}, 25000).then(function (text) {
        var got = null;
        try { got = JSON.parse(String(text)); } catch (e) {}
        if (!got || typeof got !== 'object') throw new Error('No address.');
        var out = {};
        if (/^http:\/\/[a-z2-7]{55}d\.onion\/[0-9a-f]{16,64}$/.test(got.onion)) out.onion = got.onion;
        if (/^nprofile1[02-9ac-hj-np-z]{20,}$/.test(got.nostr)) out.nostr = got.nostr;
        if (!out.onion && !out.nostr) throw new Error('No address.');
        return out;
      });
    },

    /* Done with the address. `holdSecs` keeps it answering after the screen
     * has gone, because a payment can be on the wire towards it — the tap that
     * falls back to the onion is exactly that case. The screen does not wait:
     * the phone hands out a fresh warm address at once. */
    closeInbox: function (holdSecs) {
      var hold = Math.min(Math.max(Number(holdSecs) || 0, 0), 180);
      return bridgeAsk('inboxClose', { hold: hold }, 5000).catch(function () {});
    },

    /* Listen on saved 24-hour Cashu-code Nostr inbox keys (RequestKeys) for any
     * open requests that may have been paid while Foxy was closed or away.
     * No-op with zero bridge traffic when no open requests remain. */
    reqListen: function () {
      pruneOpenRequests();
      if (!routeOpen()) return Promise.resolve(0);
      var now = Date.now(), ids = [], oldest = now;
      Object.keys(openRequests).forEach(function (id) {
        var r = openRequests[id];
        if (!r || r.twinPaid || r.closed) return;
        var at = Number(r.at) || 0;
        if (!(at > 0) || now - at > OPEN_REQUEST_MS) return;
        ids.push(id);
        if (at < oldest) oldest = at;
      });
      if (!ids.length) return Promise.resolve(0);
      var since = Math.floor(oldest / 1000) - 2 * 86400;
      return bridgeAsk('reqInboxOpen', { ids: ids, since: since }, 25000).then(function (n) {
        return Number(n) || 0;
      }, function () { return 0; });
    },

    reqHush: function () {
      return bridgeAsk('reqInboxClose', {}, 5000).catch(function () {});
    },

    /* Keys for the next few payment requests, derived by the phone and kept
     * ready (07-request-delivery.js).
     *
     * `paymentRequest` is synchronous and cannot wait for the phone, so whoever
     * is about to show a request waits here first — `railRequest` does it
     * alongside `openInbox`. Resolves with how many are ready, and never
     * rejects: no keys means the request goes out unlocked, which is what every
     * request was before requests were locked and is money that still arrives.
     *
     * It reads the seed on the phone, which the first time may be Face ID. That
     * is the right place for it: the screen this is called from is a screen
     * money is about to arrive on, and taking that money reads the seed anyway.
     *
     * And it gives up waiting after LOCK_PRIME_WAIT. What is behind this call is
     * the QR code on the receive screen, which shows nothing until it resolves —
     * so a phone whose keychain is slow to answer would leave somebody looking
     * at an empty square for as long as the bridge's own timeout, which is
     * minutes. The refill carries on in the background and the next request
     * takes what it brought; this one goes out unlocked. A code somebody can
     * scan beats a lock they never see. */
    primeLocks: function () {
      var filling = primeLockPool();
      /* and the NUT-20 quote keys an invoice takes (03-seed-counters-logs.js `primeQuoteKeys`), after the lock keys, so the code
       * on screen never waits for them */
      filling.then(function () { primeQuoteKeys(); }, function () { primeQuoteKeys(); });
      return new Promise(function (ok) {
        var done = false;
        var timer = setTimeout(function () {
          if (done) return;
          done = true;
          console.warn('[foxy] the phone has not derived lock keys yet; this request goes out unlocked');
          ok(lockPool().length);
        }, LOCK_PRIME_WAIT);
        var end = function (n) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          ok(n);
        };
        filling.then(end, function () { end(lockPool().length); });
      });
    },

    /* Told { stage, sats, id, purpose } as a payment for a request this page
     * made arrives ('arrived'), is redeemed ('paid') or is not ('failed'). */
    onRequestPaid: function (fn) {
      if (typeof fn === 'function') FoxyWallet._requestPaidListeners.push(fn);
    },
    /** @type {Array<function(any): void>} */
    _requestPaidListeners: [],
    /** @type {Object<string, boolean>} */
    _requestsBeingPaid: {},

    /* A payment posted to this phone's onion address (FoxyBridge+Delivery.swift):
     * checked against the request, redeemed at the mint, and the payer told
     * how that went. The request is single use: once paid, it is closed. */
    /* Ecash that arrived and was never claimed, tried again.
     *
     * Run on every connect, after the other sweeps. A payment written down by
     * `_requestPaid` and not claimed — the app closed, the mint was not there,
     * anything — is still money, and this is what goes and gets it. The lock
     * key is found by the lock itself, so it does not matter that the request
     * it belonged to is long forgotten. */
    /* `opts.now`: the walk a return starts. Its first claim at this mint is
     * swapped on the circuit kept ready (`receiveToken` `now`), which the
     * return opened as the route came back; the rest go as they did, each on
     * one of its own. */
    claimUnclaimed: function (opts) {
      /* One walk at a time, shared. A connect starts one and so does every
       * screen money can leave from; the second, waiting its turn behind the
       * first, was then refused by the mint for ecash the first had just
       * taken. */
      if (claimingLate) return claimingLate;
      /* Not while a card's visit has this phone at the card's mint (08a-flashcard.js, `cardVisit`): the walk would set out from
       * there, and come back to it. Once the phone is home. */
      if (cardAway) return cardAway.finished.then(function () { return FoxyWallet.claimUnclaimed(opts); });
      /* Nor while another visit has it somewhere (`visitTake`: a payment being brought home, a tap at a payer's
       * mint): the walk set out from the payer's mint, and came home to it. */
      var away = visitBusy();
      if (away) return Promise.resolve(away).then(null, function () { return null; }).then(function () { return FoxyWallet.claimUnclaimed(opts); });
      // a card's payments kept with no route, put right first where a write between two of their steps did not land (08a-flashcard.js)
      try { cardKeptTidy(); } catch (eTidy) { console.warn('[foxy] card: kept payments could not be looked over:', (eTidy && eTidy.message) || eTidy); }
      var all = unclaimed(), ids = Object.keys(all);
      if (!ids.length) { claimHeldSaid = -1; return Promise.resolve(0); }
      /* With no route there is nobody to ask, so nobody is asked.
       *
       * Every screen money can leave from starts this walk, and each row then
       * went as far as `receiveToken` to be refused there, in a warning of its
       * own: four payments waiting was eight lines for every tap on an
       * offline phone, about a tenth of everything the log keeps, and the
       * lines that said what happened were pushed out by the ones that said
       * nothing had. Said once for each number waiting. The rows are not
       * touched: they are locked to this phone, and the next connect walks
       * them. */
      if (!routeOpen()) {
        if (claimHeldSaid !== ids.length) {
          claimHeldSaid = ids.length;
          console.log('[foxy] ' + ids.length + ' payment(s) for a request wait to be swapped in; with no route, none is asked for');
        }
        return Promise.resolve(0);
      }
      claimHeldSaid = -1;
      console.log('[foxy] a payment for a request was never claimed:', ids.length, 'waiting');
      var took = 0;
      var spareFree = !!(opts && opts.now);
      /* Where the phone is, to come back to. Ecash from another mint is
       * claimed at that mint, and the claim used to leave the wallet there:
       * a receiver that took a payment to carry home, and claimed it late,
       * opened on the payer's mint from then on
       * (tools/live/offline-cross-scenarios.js `one-side-b`). A visit, now. */
      var startedAt = canonicalMint(mintUrl || '');
      /* A switch made after the walk began (a person's, or a till's visit: `mintPendingGen`) is where the phone is to be:
       * the walk claims nothing more and does not come home over it. Its rows stay, for the next walk. A walk that went
       * home over a till's visit left the till taking requests at the mint it had come from (review, till-at-default). */
      var walkGen = mintPendingGen;
      var walkOvertaken = function () { return mintPendingGen !== walkGen; };
      var carried = false;
      // payments in the pile now that are to be swapped into dollars, told once the walk is over
      var convertDueIds = [];
      /* Away from the first claim that is somewhere else until the phone is
       * home again, and for all of that nothing a person starts is done at
       * the mint being visited (`claimAway`, `homeFirst`). Settled whichever
       * way the walk ends: a phone that could not get home is no reason to
       * hold every payment after it. */
      var back = null;
      var leave = function () {
        if (claimAway) return;
        claimAway = new Promise(function (res) { back = res; });
        console.log('[foxy] a late claim is at another mint; what is started now waits until the phone is back on',
                    hostOf(startedAt));
      };
      var arrive = function () {
        if (!back) return;
        var done = back;
        back = null;
        claimAway = null;
        done();
      };
      /* The ones taken on trust go first. They are the only rows somebody
       * else can still spend, so they do not wait behind ecash that is locked
       * to this phone and safe where it is. */
      /* And a row whose claim was cut off CLAIM_TRIES_MOST times goes after every other, so it holds up none of them (review R1). */
      var cutOff = function (r) { return r && r.tries && Number(r.tries.open) >= CLAIM_TRIES_MOST ? 1 : 0; };
      ids.sort(function (a, b) {
        return cutOff(all[a]) - cutOff(all[b])
          || (all[b] && all[b].trusted ? 1 : 0) - (all[a] && all[a].trusted ? 1 : 0) || cardKeptOrder(all[a], all[b]);
      });
      var walk = ids.reduce(function (chain, id) {
        return chain.then(function () {
          if (walkOvertaken()) return null;
          var one = all[id];
          if (!one || typeof one.token !== 'string') { dropUnclaimed(id); return null; }
          // set aside: asked again only once a day (`claimAsideDue`, neon CRIT-02, review R1)
          if (!claimAsideDue(one)) return null;
          /* Refused as not verified and kept (`unclaimedNotVerified`): asked again only CLAIM_NV_AGAIN_MS after the last refusal,
           * not at every walk. Each asking of a forged payment cut off from its swap (a kill) burnt its counters again, at every
           * connect, listen and settle (red team of b5/request-burn-29, HIGH). */
          // (unless the mint's signature on every piece is proved here: no forgery, honest money, asked at the next walk, `claimNvProved`)
          if (!claimNvDue(one) && !claimNvProved(one)) return null;
          /* Less anything already signed away from it. A row that gave pieces
           * up offline holds only the rest; one that could not be rewritten
           * when they went is put right here, before the mint is asked. */
          var claimText = withoutHandedOn(one.token);
          if (!claimText) { dropUnclaimed(id); dropLockKey(id); return null; }
          /* What is left of it is worth no more than this mint charges to
           * swap it in. A payment paid out of piece by piece can leave a
           * single sat behind, and at a mint that charges a sat for a swap
           * the claim asks for nothing out of one in: the mint refuses, the
           * row stays, and the sat is counted in the balance and asked about
           * on every connection for ever (`soak-payer`). It
           * cannot be claimed by itself, now or later, so it is let go. No
           * entry changes for it: a payment waiting to be claimed is written
           * down net of the fee for claiming it, and this is that fee. */
          // (never a card's payment kept with no route: it is signed, and its swap never comes to nothing)
          if (!one.cardKept) try {
            var rest = FoxyWallet.tokenInfo(claimText);
            if (rest && wallet && canonicalMint(String(rest.mint || '')) === mintOf(wallet)) {
              var worth = sumProofs(rest.proofs || []);
              var cost = swapFeeFor(wallet, rest.proofs || []);
              if (isFinite(cost) && cost > 0 && worth > 0 && worth - cost <= 0) {
                /* Unless pieces of it were handed on first. The entry was
                 * written net of the fee for claiming every piece, and the
                 * ones that went never paid it: what the payment was worth
                 * here is what was handed on, which is everything but this
                 * (`whole`, as the claim below reckons it). A payment of 3 in
                 * two pieces, written as 1, with its 2 handed on and its 1
                 * let go, left the books a sat out for good. */
                if (one.whole > 0) {
                  try { amendTx('req-' + id, amountFields(recordUnit(one), Math.max(0, one.whole - worth))); } catch (xD) {}
                }
                dropUnclaimed(id);
                dropLockKey(id);
                console.log('[foxy] ' + worth + ' sat(s) left of a payment are too little to claim at this mint (its fee is '
                  + cost + '); let go as that fee');
                return null;
              }
            }
          } catch (eDust) {}
          /* No key named: `receiveToken` finds it. It looks through the rows
           * this phone kept and, failing those, walks the seed for the lock the
           * token carries — which is how a payment that arrived on a phone that
           * is now gone is still claimable from the twelve words. */
          var where = '';
          try { where = canonicalMint(String((FoxyWallet.tokenInfo(claimText) || {}).mint || '')); } catch (eWhere) {}
          /* A row taken at another of a till's mints (`away`, `_requestPaid`) is claimed there by a wallet made for it,
           * and the phone does not go: it stays where the till is. */
          var awayRow = !!one.away && !!where && where !== startedAt;
          if (startedAt && where && where !== startedAt && !awayRow) leave();
          // the same entry the arrival wrote, finished rather than doubled
          var claim;
          /* Arriving while it is swapped in: counted in the balance as that,
           * not as kept, until the swap lands or fails (`arrivingHold`). */
          var ru = recordUnit(one);
          // a card's payment kept with no route: its record is told it is being posted, or the row goes if it is over
          // (posted anyway, the mint would call it spent and the walk would find that this phone's own: this spares the asking)
          if (one.cardKept && cardKeptPost(id) === 'drop') { dropUnclaimed(id); return null; }
          // (one set aside is shown as that, not as arriving, while it is asked again; nor one unproved, which is not in the balance)
          if (!one.aside && !one.unproved) arrivingHold(id, { amount: amountOfRecord(one), unit: ru, mint: unclaimedMint(one) || where, hash: 'req-' + id });
          // counted before it is begun, so a claim that never comes back still counts (`claimTryBegin`)
          if (!claimTryBegin(id)) { arrivingLetGo(id); return null; }
          walkCalling = true;
          var now = spareFree && !!startedAt && (!where || where === startedAt);
          if (now) spareFree = false;
          /* (a card's kept payment whose change has a tail, owed back to the card: that part of what comes in is not this phone's, and the
           * entry and what is claimed say the price alone, 08a2-offline-tail.js `cardTailOf`) */
          var tailOff = one.cardKept ? cardTailOf(id) : 0;
          var tailOpts = tailOff > 0 ? (ru === 'sat' ? { changeSats: tailOff } : { changeAmount: tailOff }) : {};
          /* (and the card's own change in it, signed by the mint in this swap for the card: the card's, never the mint's fee; its entry
           * says it apart, `cardChange`. Without it the history said a fee of all of it, Build 28) */
          var ownCC = 0;
          if (one.cardKept) { try { ownCC = Math.max(0, Math.round(Number((cardKeptRow(id) || {}).cardChange) || 0)); } catch (eCC) { ownCC = 0; } }
          if (ownCC > 0) tailOpts = Object.assign({ cardOwn: ownCC }, tailOpts);
          var claimCall = function () { return FoxyWallet.receiveToken(claimText, Object.assign({ hash: 'req-' + id, plain: !!one.plain, visit: true, now: now, away: awayRow }, tailOpts)); };
          /* A row that could be refused takes the request rule's turn (07-request-delivery.js `requestTurn`, `requestSwapOut`): a
           * heal before a swap that could take the run past REQUEST_RUN_MOST, and with nothing to heal with, the stop. Not a row
           * that cannot be refused (locked to this phone alone with no locktime, the mint's signature proved), a card's kept
           * payment, or one taken on trust offline (`claimCanRefuse`). It went straight to `receiveToken`, so a forged request
           * payment cut off by a kill burnt counters at every walk with no heal and no stop (red team of b5/request-burn-29). */
          var runAt = where || unclaimedMint(one);
          var turned = claimCanRefuse(one, claimText, runAt, ru);
          try {
            if (!turned) claim = claimCall();
            else {
              var healHere = runAt === canonicalMint(mintUrl || '') && !awayRow;
              claim = requestTurn(runAt, ru, function () { return healHere ? FoxyWallet._requestHeal(ru) : null; }).then(function (ready) {
                if (ready === 'stop') {
                  var stopped = /** @type {any} */ (new Error('the run of counters refused payments left unsigned at ' + hostOf(runAt) + ' is stopped; not asked now'));
                  stopped.foxyRunStop = true;
                  throw stopped;
                }
                return requestSwapOut(runAt, ru, function () {
                  walkCalling = true;
                  try { return claimCall(); } finally { walkCalling = false; }
                }, true);
              });
            }
          }
          catch (eSync) { arrivingLetGo(id); claimTryEnd(id, eSync); throw eSync; }
          finally { walkCalling = false; }
          claim = claim.then(function (r) { arrivingLetGo(id); return r; }, function (e) { arrivingLetGo(id); claimTryEnd(id, e); throw e; });
          /* The row's unit, and its token's: a dollar row is claimed by the
           * dollar wallet into the dollar pile (`receiveToken` goes by the
           * token's unit), and every figure said of it is in cents. */
          var inUnit = function (n) { return { sats: ru === 'sat' ? n : 0, unit: ru, amount: n }; };
          var said = function (n) { return ru === 'sat' ? n + ' sats' : moneyWords(n, ru); };
          return claim
            .then(function (r) {
              var got = Math.max(0, Math.round(satsOf(r && (r.amount != null ? r.amount : r.sats))) - tailOff);
              if (ru === 'sat') took += Math.max(0, ((r && r.sats) || 0) - tailOff);
              // one taken to be carried home is this phone's now, at their mint: its job says so
              if (carryPaid(id, ru === 'sat' ? ((r && r.sats) || 0) : 0)) carried = true;
              /* A payment that was spent from before it was claimed is still
               * the payment that arrived: its entry says what it was worth
               * whole, less only what the swap itself cost. The pieces that
               * went are payments of their own in the list. */
              if (one.whole > 0 && got > 0) {
                var cost = Math.max(0, amountOfRecord(one) - got);
                try { amendTx('req-' + id, amountFields(ru, Math.max(got, one.whole - cost))); } catch (x) {}
              }
              if (one.aside) unclaimedAsideBack(one);
              dropUnclaimed(id);
              dropLockKey(id);
              /* Sats owed to be swapped into dollars are in the pile now. Only
               * one already owed moves (`convertClaimed`): this walk never
               * decides that anything should be converted, it only says what
               * landed. The app is told once the walk is over and the phone
               * is home (`freeWalk`). */
              /* With what it was agreed for, kept on the record: a payment
               * whose own claim was cut off was written by this claim, with
               * none of it. */
              // in either unit: dollars owed a swap into bitcoin move the same way (and a claim moves only a record of its own unit)
              if ((ru === 'sat' || ru === 'usd') && convertClaimed(id, got, where || unclaimedMint(one), null, ru)) {
                amendTx('req-' + id, Object.assign({}, (convertRec(id) || {}).ask || {}, { convert: 'claimed' }));
                convertDueIds.push(id);
              }
              console.log('[foxy] a payment for a request was claimed late: ' + said(got));
              /* (Build 33) A payment taken with no route, cleared: the beta reports' `pay.offline`, its wait from taken to cleared (past an
               * hour, the hour and the whole days, `betaLong`), and whether it was locked to this phone or taken on trust. No amount. */
              if (one.offlineAt > 0) {
                var offBegan = Number(one.offlineAt);
                if (one.trusted) betaLong('pay.offline', offBegan, 'ok', { code: 'offline.trusted' });
                else betaLong('pay.offline', offBegan, 'ok', { code: 'offline.locked' });
              }
              /* Every one of them is said, so the screen can add them up:
               * what was waiting is now this phone's and nobody else's. */
              // (a card's payment kept with no route: its record and entry say settled first, 08a-flashcard.js)
              if (one.cardKept) cardKeptSettled(id, got);
              if (typeof FoxyWallet._onLateClaim === 'function') {
                try { FoxyWallet._onLateClaim(Object.assign(inUnit(got), { trusted: !!one.trusted, id: id })); }
                catch (x) { console.warn('[foxy] late-claim watcher:', x && x.message); }
              }
              /* One taken on trust has stopped being at risk, and the person
               * who took that risk is told so: it was the one payment they
               * were left wondering about. */
              if (one.trusted) {
                console.log('[foxy] a payment taken on trust is settled: ' + said(got));
                if (typeof FoxyWallet._onTrustSettled === 'function') {
                  try { FoxyWallet._onTrustSettled(Object.assign(inUnit(got || amountOfRecord(one)), { id: id, hash: 'req-' + id })); }
                  catch (x) { console.warn('[foxy] trust-settled watcher:', x && x.message); }
                }
              }
            }, function (e) {
              // stopped by the run (`requestTurn`): nothing was asked of the mint, and the row waits for the run to end
              if (e && e.foxyRunStop) { console.warn('[foxy] a payment for a request waits: ' + e.message); return null; }
              // (what its swap left unsigned is in the ledger of counters reserved from the moment it was reserved: `counterOutBegin`)
              // a card's payment kept with no route is its record's to settle, whatever the mint said (08a-flashcard.js)
              if (one.cardKept) return cardKeptFailed(id, one, e, claimText);
              var why = String((e && e.message) || '');
              /* Gone: the mint says it is spent (11001, unless its words say pending), or this phone's own words say so.
               * Never "could not be verified": one answer, and the row and its lock key stay, marked, to be asked again,
               * and set aside once refused so over days (`unclaimedNotVerified`, review 2026-11-20 H1). */
              var gone = takenAlready(e, /already spent|nothing to take/i);
              if (!gone && notIssued(e)) return unclaimedNotVerified(id, claimText, e);
              /* A row taken on trust while both phones were offline, and the
               * mint says the proofs are gone: the payer spent their copy back.
               *
               * This is the one failure here that somebody has to be told about,
               * and it is the whole reason `trusted` is written down. Every other
               * row is either locked to this phone or already swapped, so a
               * "spent" answer means this phone's own earlier claim got there
               * first — bookkeeping. For a trusted row it means the money the
               * person was shown, and counted, was taken back.
               *
               * The history entry is turned from PENDING to failed rather than
               * disappearing: an entry that vanishes leaves somebody sure they
               * were paid and unable to find it. */
              /* Unless it was this phone that spent it. "Gone" is what the
               * mint says of pieces this phone itself swapped in earlier, and
               * what it took in is written down by its pieces (`noteTaken`).
               * Read as the payer's doing, a payment that had settled was
               * marked failed and its payer accused. */
              var mineBefore = null;
              try { mineBefore = takenBefore((FoxyWallet.tokenInfo(claimText) || {}).proofs || []); }
              catch (eMine) { mineBefore = null; }
              if (gone && one.trusted && mineBefore) {
                console.log('[foxy] a payment taken on trust was already swapped in by this phone; nothing was taken back');
              }
              // (Build 33) an offline payment that will never clear: spent by someone else first (`pay.offline`, failed)
              if (gone && !mineBefore && one.offlineAt > 0) {
                var lostBegan = Number(one.offlineAt);
                if (one.trusted) betaLong('pay.offline', lostBegan, 'failed', { code: 'offline.trusted' });
                else betaLong('pay.offline', lostBegan, 'failed', { code: 'offline.locked' });
              }
              if (gone && one.trusted && !mineBefore) {
                console.warn('[foxy] a payment taken on trust while offline was spent by the payer: ' + said(amountOfRecord(one)));
                logTx(unitRow(ru, { dir: 'in', sats: amountOfRecord(one), feeSats: 0, settled: false, state: 'failed',
                        memo: 'ecash, offline \u2014 taken back', hash: 'req-' + id }), 'req-' + id);
                if (typeof FoxyWallet._onTrustLost === 'function') {
                  try { FoxyWallet._onTrustLost(Object.assign(inUnit(amountOfRecord(one)), { id: id })); }
                  catch (x) { console.warn('[foxy] trust-lost watcher:', x && x.message); }
                }
              }
              /* Owed a swap into dollars and gone: in the pile already if this
               * phone took it (and the page went before it said so), nowhere
               * here if anyone else did (`convertGone`). */
              if (gone && (ru === 'sat' || ru === 'usd')) {
                var goneOf = [];
                try { goneOf = (FoxyWallet.tokenInfo(claimText) || {}).proofs || []; } catch (eGone) { goneOf = []; }
                if (convertGone(id, goneOf, where || unclaimedMint(one))) convertDueIds.push(id);
              }
              /* Its pieces are spent, so one set aside is no longer shown as that (review of b32/lows-sweep, LOW 5). Here and not in
               * `dropUnclaimed`, which `unclaimedNotVerified` calls on purpose as it moves a row to the set-aside pile. */
              if (gone && one.aside) unclaimedAsideBack(one);
              if (gone) { dropUnclaimed(id); dropLockKey(id); carryGone(id, true); return null; }
              /* Locked to a key no seed on this phone derives: written down, and
               * no longer counted as money in flight.
               *
               * `settling()` refuses new words while anything here is waiting,
               * because the seed is what opens it. An entry that this seed
               * cannot open is not waiting for anything — it is stranded — and
               * left counted it would refuse every restore until the app was
               * reinstalled. That is the trap the locked-send carve-out was
               * written for, reached by another road.
               *
               * The entry itself stays. The token is still on disk, and if the
               * seed that opens it ever comes back this claim runs again and
               * takes it. What goes is only its hold on the wallet. Marked, not
               * dropped, and only for a hard "not ours": a phone that could not
               * answer rejects with its own words now, not with this one. */
              if (/locked to/i.test(why)) strandUnclaimed(id);
              console.warn('[foxy] a payment for a request is still unclaimed:', e && e.message);
              return null;
            });
        });
      }, Promise.resolve()).then(function () {
        // home again, if a claim took the wallet to another mint (and nobody has switched it since)
        if (startedAt && canonicalMint(mintUrl || '') !== startedAt && !walkOvertaken()) {
          return FoxyWallet.connect(startedAt, null, null, { remember: false }).then(null, function (e) {
            console.warn('[foxy] could not get back to', hostOf(startedAt), 'after a late claim:', e && e.message);
          });
        }
        return null;
      }).then(function () {
        // and what was claimed to be carried home is carried, after this walk is over
        if (carried) setTimeout(function () { FoxyWallet.carryResume().catch(function () {}); }, 0);
        return took;
      });
      claimingLate = walk;
      var freeWalk = function () {
        claimingLate = null;
        arrive();
        // and now that nothing holds the wallet, what is due to be swapped into dollars is said
        convertDueIds.splice(0).forEach(convertTell);
      };
      walk.then(freeWalk, freeWalk);
      return walk;
    },

    /* `over` says which wire this arrived on: 'tap' for Bluetooth, '' for an onion
     * or a relay. Both used to come through here indistinguishable, and change can
     * only go back over a link that is still open — so the one thing this function
     * has to know before it can hand any back is which it was. */
    _requestPaid: function (body, answerId, over, waited, keysAsked) {
      /* What arrives is judged by the route: plain ecash is swapped or
       * refused by it, and an over-payment has its change made or is kept by
       * it. A phone opened a moment ago has a route two seconds off, so the
       * judging waits for it, a few seconds at most (`routeSoon`); the payer's
       * phone is holding its link for the answer far longer than that. */
      // and a mint switched to a moment ago is waited for the same way (`mintComing`)
      if (!waited && FoxyWallet._routeWaitMs > 0 && (routeComing() || mintComing())) {
        var self = this;
        return routeSoon(FoxyWallet._routeWaitMs).then(function () {
          return FoxyWallet._requestPaid.call(self, body, answerId, over, true);
        });
      }
      /* Paid at another of the mints a request lists (a till's), whose keys
       * this phone does not have on file, or not for the keyset it came in:
       * asked for once, with a route, and the payment read again. It was
       * refused for want of them, and a payment locked to this phone that is
       * refused is money the payer can no longer take back and this phone
       * never took (review, cache-evict). */
      if (!keysAsked && routeOpen()) {
        var wantKeys = null;
        try { wantKeys = tillKeysWanted(body, mintUrl); } catch (eW) { wantKeys = null; }
        if (wantKeys) {
          var me = this;
          var readAgain = function () { return FoxyWallet._requestPaid.call(me, body, answerId, over, true, true); };
          return tillMintLoad(wantKeys.mint, wantKeys.fresh).then(readAgain, readAgain);
        }
      }
      var answer = function (status, text) {
        return bridgeAsk('inboxAnswer', { answer: String(answerId), status: status, text: text || '' }, 5000)
          .catch(function () {});
      };
      var p;
      try { p = readPayment(body, mintUrl, over); } catch (e) {
        console.warn('[foxy] a payment for a request was refused:', e.message);
        answer(e.foxyStatus || 422, e.message);
        /* And the screen is told, as it is for every other ending. This one
         * returned before there was anybody to tell, so the receive screen went
         * on believing a tap was under way: the hold on the link ran its full
         * ninety seconds, and the next three presses of TAP were read as
         * dismissing a card. */
        FoxyWallet._requestPaidListeners.forEach(function (fn) {
          try { fn({ stage: 'failed', sats: 0, amount: 0, unit: '', id: '', purpose: '', refused: e.message }); }
          catch (x) { console.warn('[foxy] request paid listener:', x && x.message); }
        });
        // and where the ecash is good and there is a route, it goes back locked to the payer
        if (over === 'tap') refundRefused(body, e);
        return;
      }
      /* A till's request (08d-till.js): locked to the keeper, checked at the
       * mint, and sent to the keeper; never into this phone's pile, and no
       * change made. Nothing below is for it. */
      if (p.purpose === 'till') return tillRequestPaid(p, answer, body, over, !!keysAsked, p.paidBefore);
      /* The payment's unit, which `readPayment` has held to the request's:
       * every figure below is in it (sats, or cents), and `sats` is said only
       * of a sat payment. A dollar payment is 0 sats. */
      var pu = unitOf(p.unit) || 'sat';
      var said = function (n) { return pu === 'sat' ? n + ' sats' : moneyWords(n, pu); };
      /* Paid at another of the mints the request named (a till's, `readPayment`): taken there by a wallet made for
       * that mint, the phone staying where it is, and the money staying at the mint it was paid at (`receiveToken`
       * with `opts.away`). */
      var away = canonicalMint(String(p.mint || '')) !== canonicalMint(String(mintUrl || ''));
      // the wallet whose key chain checks this unit's signatures: the unit's own when it has been built; another mint's on file
      var dw = away ? tillKeysAt(p.mint, pu) : pu === 'sat' ? wallet : (unitWalletNow(pu) || wallet);
      if (FoxyWallet._requestsBeingPaid[p.id]) { answer(409, 'That request is being paid already.'); return; }
      FoxyWallet._requestsBeingPaid[p.id] = true;
      // on any refusal before the payment is taken, drop the in-flight flag and roll back any `paidAgainOpen` row
      var releasePaid = function () {
        delete FoxyWallet._requestsBeingPaid[p.id];
        paidAgainUndo(p.id);
      };
      var token;
      try {
        token = encodeToken(p.mint, p.proofs, pu);
      } catch (e) {
        releasePaid();
        answer(422, 'That payment would not make a token.');
        return;
      }
      /* The same payment by a second door.
       *
       * A token scanned as a code is checked against what this phone already
       * holds, against the request's lock having been taken, and against
       * history (`receiveToken`). The same token arriving over the link was
       * checked against none of them, and a scan leaves its request open: so
       * ecash scanned by an offline phone and then sent again over a tap was
       * kept a second time, PAYMENT RECEIVED was raised a second time, the
       * balance counted it twice, and after the next connection history held
       * two settled entries for one payment for good. A payer has only to
       * skip its own asking first to do it on purpose; and a payer whose tap
       * stalled, who showed the code, and whose phone then delivered over the
       * link does it by accident.
       *
       * This phone already has those very pieces: said as 409, which the
       * payer reads as not yet confirmed and watches its token, because "not
       * taken, your sats are still yours" would be false. A request already
       * paid by other ecash is a plain no: the payer keeps what it sent. */
      var heldAs = '';
      try { heldAs = heldAlready(token); } catch (eHeld) { heldAs = ''; }
      var takenAs = heldAs ? false : takenAnyBefore(p.proofs || []);
      var paidBy = (heldAs || takenAs) ? '' : lockTaken(p.id);
      if (heldAs || takenAs || paidBy) {
        releasePaid();
        var twice = (heldAs || takenAs) ? 'This phone already has that ecash. Nothing more was taken.'
          : 'That request has already been paid on this phone. Nothing was taken.';
        console.warn('[foxy] a payment for a request was refused: '
          + ((heldAs || takenAs) ? 'this phone already holds that ecash' : 'that request has already been paid here'));
        if (takenAs) dropOpenRequest(p.id);
        answer((heldAs || takenAs) ? 409 : 422, twice);
        FoxyWallet._requestPaidListeners.forEach(function (fn) {
          try { fn({ stage: 'failed', sats: 0, amount: 0, unit: pu, id: p.id, purpose: p.purpose, refused: twice }); }
          catch (x) { console.warn('[foxy] request paid listener:', x && x.message); }
        });
        return;
      }
      /* Which wire, because it said "over Tor" whatever the answer was — and a
       * payment that arrived over Bluetooth read in the diary as one that came
       * over an onion, which is the opposite of what the next decision turns
       * on. */
      console.log('[foxy] a request was paid over ' + (over === 'tap' ? 'bluetooth' : 'Tor')
        + ': ' + said(p.amount) + '; redeeming');
      /* What this phone is actually keeping. An over-payment whose change goes
       * straight back is not money kept, and showing the gross told the person
       * they had been paid 4 sats for a 3-sat sale — on both phones, and then a
       * second screen for the 1 sat going back. */
      /* None at another mint: change is made out of this phone's pile, which is not there. So a payment there is
       * exact, or over on purpose (`overpaid`), or locked to this phone: refused, ecash locked to this phone is money
       * the payer can no longer spend and this phone never took. So that is kept whole, as an over-payment no change
       * can be made for is at the mint the phone is on (`changeOwed` answering 0), and its entry says what stayed. */
      var giveBack = away ? 0 : changeOwed(p, over);
      var awayLock = away ? lockPubFor(p.id) : '';
      var awayLocked = !!awayLock && p.proofs.every(function (pr) { return onlyLockedTo(pr, awayLock); });
      if (away && Number(p.asked) > 0 && satsOf(p.amount) - (Number(p.inFee) || 0) > Number(p.asked) && !p.overpaid
          && awayLocked) {
        console.log('[foxy] a payment at ' + hostOf(p.mint) + ' is over by '
          + said(satsOf(p.amount) - (Number(p.inFee) || 0) - Number(p.asked)) + ' and locked to this phone; kept whole, no change made there');
      }
      if (away && Number(p.asked) > 0 && satsOf(p.amount) - (Number(p.inFee) || 0) > Number(p.asked) && !p.overpaid
          && !awayLocked) {
        releasePaid();
        var exactly = 'This phone cannot give change at ' + hostOf(p.mint) + '. Send exactly ' + said(Number(p.asked)) + '.';
        console.warn('[foxy] a payment at ' + hostOf(p.mint) + ' was refused: it is over, and no change can be made there');
        answer(422, exactly);
        FoxyWallet._requestPaidListeners.forEach(function (fn) {
          try { fn({ stage: 'failed', sats: 0, amount: 0, unit: pu, id: p.id, purpose: p.purpose, refused: exactly }); }
          catch (x) { console.warn('[foxy] request paid listener:', x && x.message); }
        });
        return;
      }
      /* Less the mint's fee on the pieces that came, when change goes back:
       * what stays is what arrived after the fee, less the change. Without it
       * a 2,048 sat piece with 851 of change and a 1 sat fee was written as
       * 1,197 kept when 1,196 stayed, and the audit was a sat out for every
       * such payment. */
      /* And with no change at all: a paying Foxy adds this fee on purpose,
       * so a request for 8 sats arrives as 9, and the confirmation said 9
       * under the dollars for the seconds before the swap wrote 8.
       * What stays is what is said, from the start. */
      var kept = Math.max(0, satsOf(p.amount) - giveBack - (Number(p.inFee) || 0));
      if (giveBack > 0) {
        console.log('[foxy] of ' + said(p.amount) + ', ' + said(kept) + ' is the payment and '
          + said(giveBack) + ' goes back as change');
      }
      /* Sats paid to a dollars wallet, to be swapped into dollars once they
       * are in the pile (08c-units.js, `convertDue`). Decided here, before
       * anything is told, so the screen knows from the first word that this
       * is a dollars wallet being paid in sats and not a person who chose
       * bitcoin. Taken on trust, it is never converted (below). Sats only:
       * no payment between phones pays dollars to a bitcoin wallet's request
       * (it asks in dollars only where its person picked dollars), so the
       * mirror is not asked here (`convertDue` would answer it for dollars). */
      // (not at another mint: the swap into dollars is made where the phone is, and this money stays where it was paid)
      var convertable = pu === 'sat' && !away && convertDue(p);
      /* Told in the payment's unit: `amount` and `unit`, and `sats` as it
       * always was for a sat payment (0 for a dollar one). */
      var tell = function (stage, r) {
        var n = pu === 'sat' ? ((r && r.sats) || kept) : ((r && r.amount) || kept);
        FoxyWallet._requestPaidListeners.forEach(function (fn) {
          try { fn({ stage: stage, unit: pu, amount: n, sats: pu === 'sat' ? n : 0, id: p.id, purpose: p.purpose, asked: p.asked, result: r,
                     convert: convertable }); }
          catch (e) { console.warn('[foxy] request paid listener:', e && e.message); }
        });
      };
      /* The key this phone put in the request, if it asked for a lock.
       *
       * Kept where it survives a force-quit, because the redeem below is the
       * step that can fail. What is left then is a token on the unclaimed list
       * and no way to open it: locked ecash is spendable only by the key it
       * names, so if that key dies with the page the money dies with it.
       *
       * Read out of the row without asking the phone for anything, because this
       * step needs no private key: what it decides is whether the ecash that
       * arrived really is locked to us, and a public key answers that. The
       * private half is asked for at the claim, where there is money in front
       * of it. */
      var lockPub = lockPubFor(p.id);
      /* It reads the proofs, not the request: `lockPub` only says what this
       * phone asked for. Hoisted above `keepUnclaimed` because the offline
       * refusal below has to happen before anything is written down. */
      var lockedToUs = !!lockPub && p.proofs.every(function (pr) { return onlyLockedTo(pr, lockPub); });
      /* Worked out before 'arrived' is told: a held payment that makes no change is kept whole, and 'arrived' and 'paid'
       * then say the same amount (review of the lows-b fixes, 2). The forged check below still comes first for anything
       * that is written down; `mintSigned` only reads. */
      /* Against the keys of the payment's own keyset: a dollar payment's
       * DLEQ is checked against the dollar keyset this phone keeps for the
       * mint, and a keyset it does not hold is a no, never a pass. */
      var held = lockedToUs && mintSigned(dw, p.proofs);
      /* Change for ecash locked to this phone goes back before the claim, and only for pieces whose lock is a key this
       * phone holds a row for, which is what the claim signs with (`lockRowFor`; red team 2026-11-23, tap finding 1).
       * Any other piece makes no change at all: the payment is kept whole, as one at another mint is. Waiting for the
       * claim to send it instead lost it to any other claim that landed first (`syncClaim`, `claimUnclaimed`): the
       * change was set aside for good and never made (review 2026-11-23). */
      var signable = held && p.proofs.every(function (pr) {
        var to = '';
        try { to = String(lockedTo(pr) || ''); } catch (eTo) { to = ''; }
        return !!lockRowFor(to);
      });
      if (held && !signable && giveBack > 0) {
        console.warn('[foxy] a payment locked to this phone is over by ' + said(giveBack)
          + ', and a piece of it is locked to a key this phone has no row for; kept whole, no change made');
        giveBack = 0;
        kept = Math.max(0, satsOf(p.amount) - (Number(p.inFee) || 0));
      }
      tell('arrived');
      /* And signed by the mint, or it is not money at all (mintSigned). The
       * lock alone used to decide this, and a payment nobody had signed was
       * answered 200 and shown as paid. */
      var forged = dleqAudit(dw, p.proofs).invalid;
      if (forged) {
        console.error('[foxy] a payment for a request carries ' + forged
          + ' piece(s) this mint did not sign; refusing it');
        releasePaid();
        tell('failed');
        answer(422, 'That ecash\u2019s signatures do not match the keys this mint publishes, so it was not taken.');
        return;
      }
      if (lockedToUs && !held) {
        console.warn('[foxy] a payment is locked to this phone but its signatures cannot be checked here;'
          + ' it is announced only once the mint has taken it');
        if (!routeOpen()) {
          releasePaid();
          tell('failed');
          answer(422, 'This phone is offline and cannot check that ecash\u2019s signatures.'
            + ' Try again when either phone is online.');
          return;
        }
      }
      /* What was asked and what came, side by side. Two payments locked to
       * this phone's own key were treated as unlocked because the request had
       * no row, and the only trace was the claim saying so three minutes later. */
      try {
        var lockedN = p.proofs.filter(function (pr) {
          return /^\s*\[\s*"P2PK"/.test(String((pr && pr.secret) || ''));
        }).length;
        console.log('[foxy] pay steps: arrived ' + p.proofs.length + ' piece(s), ' + lockedN
          + ' locked; this request ' + (lockPub ? 'has' : 'has NO') + ' lock key on file; '
          + (held ? 'all locked to it' : lockedN ? 'not all locked to a key this request knows' : 'unlocked')
          + '; route ' + (routeOpen() ? 'open' : 'shut') + ', wallet ' + (wallet ? 'connected' : 'NOT connected'));
      } catch (e) {}

      /* With no route, ecash that is not locked to this phone is not settled.
       *
       * Unlocked ecash is a race: anyone holding a copy can spend it, and the
       * only thing that settles it is this phone's own swap. Offline there is no
       * swap, so taking it means showing somebody money that may already be
       * gone, with no way to find out for as long as the phone stays offline.
       *
       * Locked ecash is the opposite and is taken without asking anybody: only
       * this phone can ever spend it, the payer had to swap at the mint to make
       * it — so it was already final before it arrived — and its DLEQ verifies
       * against the cached keyset without asking anyone anything.
       *
       * Which is also how this phone knows the payer's state without being told
       * it. A lock cannot be made without a swap, so "locked" is proof the payer
       * had a route, and "unlocked" is proof they did not. There is no flag to
       * set and nothing to lie about.
       *
       * Unlocked-and-offline used to be simply refused, which made an
       * offline payment between two Foxys impossible. It is now offered to the
       * person instead, because the risk is real, bounded, and theirs to take:
       * the payer can spend their copy back until this phone gets online, and
       * whether that particular payer would is a question about the payer.
       */
      /* Unlocked and no route: both phones are offline, and only the person can
       * say whether they trust this payer (offlineOffer). Two refusals come
       * first, neither of them a judgement about anybody:
       *
       *   - not over Bluetooth. A payer with no route reaches no onion and no
       *     relay, so unlocked ecash arriving on one of those is not an offline
       *     payer, and there is no link to hold open while a person reads a card.
       *   - not exact. This phone cannot make change with no route, and change
       *     out of its own pile would cost it the payment AND the change if the
       *     payer spends theirs again.
       *
       * Nothing is written down on any of these paths, so the payer keeps their
       * ecash and can offer it again to either phone with a route. */
      /* A mint switched to that has still not answered, after the wait above (`mintPending`): ecash locked to this
       * phone and checked by the keys on file is kept as it arrived and swapped in once the mint answers, as with no
       * route; anything else would have to be swapped now to be safe, and cannot be, so it is refused before anything
       * is written and the payer keeps it. */
      if (!held && !away && mintPendingNow()) {
        console.warn('[foxy] a payment arrived not locked to this phone while ' + hostOf(mintUrl) + ' has not answered yet; refusing it');
        releasePaid();
        tell('failed');
        answer(422, 'This phone is still connecting to its mint, so it can only take ecash locked to it.'
          + ' Try again in a moment.');
        return;
      }
      var bothOffline = !held && !routeOpen();
      /* At another mint with no route, only ecash locked to this phone and signed by that mint, checked by its keys on
       * file: it is kept, and taken there when the route returns (`claimUnclaimed`). Nothing else is weighed. */
      if (away && bothOffline) {
        console.warn('[foxy] a payment at ' + hostOf(p.mint) + ' arrived not locked to this phone, with no route; refusing it');
        releasePaid();
        tell('failed');
        answer(422, 'This phone is offline, so at ' + hostOf(p.mint) + ' it can only take ecash locked to it.'
          + ' Try again when either phone is online.');
        return;
      }
      /* Locked to a key that is not this phone's (a stranger's, a bare x-only one no mint takes whole, more than one, a
       * date): not unlocked ecash, and not this phone's either. Only the person is asked about ecash nobody has locked; a
       * piece with any condition on it is taken offline only when it is locked to this phone alone (`onlyLockedTo`), by the
       * request's key or another this phone holds a row for (`lockRowFor`). Refused before anything is asked or written,
       * so the payer keeps it (review 2026-11-23). */
      var lockedElsewhere = bothOffline && p.proofs.some(function (pr) {
        if (!/^\s*\[/.test(String((pr && pr.secret) || ''))) return false;
        if (lockPub && onlyLockedTo(pr, lockPub)) return false;
        /* Signed for already (SIG_INPUTS): an offline payer's own locked ecash handed on (`exactWithLocked`,
         * `forwardLocked`), bearer ecash as a plain piece is, and taken on the card as one (the claim's `signedAlready`,
         * with its P2PK-only check: an HTLC's key signature says nothing of its preimage). Refused, the stall that pays
         * out of the morning's takings failed whenever the other phone was offline too (review of the lows-b fixes, 1). */
        if (signedForAlready(pr)) return false;
        var to = '';
        try { to = String(lockedTo(pr) || ''); } catch (eTo) { to = ''; }
        return !(to && lockRowFor(to) && onlyLockedTo(pr, to));
      });
      if (lockedElsewhere) {
        console.warn('[foxy] a payment arrived with a piece locked to a key that is not this phone\u2019s, and this phone has no route;'
          + ' refusing it before anyone is asked');
        releasePaid();
        tell('failed');
        answer(422, 'This phone is offline, so it can only take ecash locked to it.'
          + ' Try again when either phone is online.');
        return;
      }
      /* Not supported for now, so the payer is told plainly rather than being
       * asked a question whose answer cannot be acted on. */
      if (bothOffline && !offlineToOffline()) {
        console.warn('[foxy] a payment arrived unlocked and this phone has no route;'
          + ' refusing it \u2014 nothing here can settle it until one of us is online');
        releasePaid();
        tell('failed');
        answer(422, 'This phone is offline, so it can only take ecash locked to it.'
          + ' Try again when either phone is online.');
        return;
      }
      /* Pieces this phone already took (and swapped) are refused before the trusted path weighs them, as a scan's are
       * (`takenAnyBefore`): dormant while OFFLINE_TO_OFFLINE is off, and ready before it is ever turned on (red team
       * 2026-11-23, finding 7b). */
      if (bothOffline && takenAnyBefore(p.proofs || [])) {
        console.warn('[foxy] a payment arrived with no route holding ecash this phone has already taken; refusing it');
        releasePaid();
        tell('failed');
        answer(409, 'This phone already has that ecash. Nothing more was taken.');
        return;
      }
      if (bothOffline && over !== 'tap') {
        console.warn('[foxy] a payment arrived unlocked over ' + (over || 'a relay or an onion')
          + ' and this phone has no route; refusing it');
        releasePaid();
        tell('failed');
        answer(422, 'This phone is offline, so it can only take ecash locked to it.'
          + ' Try again when either phone is online.');
        return;
      }
      /* An over-payment the payer meant.
       *
       * Refusing every over-payment while both are offline is right when the
       * payer is expecting change back, because this phone cannot make any. It
       * is wrong when the payer has been shown the figures and said send it
       * anyway: then the extra is a gift, there is no change to make, and
       * refusing only sends them away with a payment they had agreed to.
       *
       * `overpaid` is the payer's own word, and it is safe for it to be: the
       * worst a false one can do is make this phone keep money it was sent. The
       * card the payer answered is the protection, and it is on their side
       * because they are the one giving something up. */
      if (bothOffline && p.overpaid && Number(p.asked) > 0 && satsOf(p.amount) > Number(p.asked)) {
        console.log('[foxy] both phones are offline and they over-paid by '
          + said(satsOf(p.amount) - Number(p.asked)) + ' on purpose; no change is owed');
      } else if (bothOffline && Number(p.asked) > 0 && satsOf(p.amount) > Number(p.asked)) {
        console.warn('[foxy] both phones are offline and they overpaid by '
          + said(satsOf(p.amount) - Number(p.asked)) + '; refusing it — no change can be made offline');
        releasePaid();
        tell('failed');
        answer(422, 'You are both offline, so this phone cannot give change. Send exactly '
          + said(Number(p.asked)) + ', or one of you get online.');
        return;
      }

      /* The tail, as a step, because one of the ways in is a person reading a
       * card. `trusted` is true only for the one arrival this phone has not
       * settled and cannot settle: unlocked ecash taken offline on somebody's
       * word. Everything else reaches it exactly as it always did. */
      var takeIt = function (trusted) {
        /* Written down before it is touched. Everything after this can fail and
         * the money is still findable; before it, nothing could.
         *
         * So a write that does not land ends the payment here. `keepUnclaimed`
         * used to swallow its refusal, and a full store then took the
         * same path as a successful one: the payer answered 200, a settled entry
         * in history, the sats in the balance, and the only copy of the token
         * handed to a setTimeout no relaunch could find.
         *
         * Refused here and not further down. Redeeming it anyway, without writing
         * it down, only moves the refusal to `setProofs` — which is `mustSave`
         * too — with the mint having already taken the proofs, and that is the
         * W6 bug exactly. Nothing has been written or announced yet: `logTx`,
         * `tell('paid')`, the 200 and `dropOpenRequest(p.id)` are all below,
         * and only `tell('arrived')` has fired, which is a spinner. The request
         * stays open and the in-flight flag comes off, so the payer's next
         * attempt is read as a payment rather than answered 409.
         *
         * 422 because the bridge allows nothing else — `handleInboxAnswer`
         * coerces everything but 200, 409 and 422 — and 409 means "already
         * spent", which would tell the payer to stop rather than try again. Its
         * own words, not `mustSave`'s: that message says nothing is lost and it
         * is on record, and the record is the thing that failed. */
        try {
          /* With no route, who paid (`payer`: their `from`, '' when they named
           * none), so the till caps can count it until it settles (`payerHeld`). */
          /* And at another mint, `away`: its claim is made there by a wallet made for it, the phone not moving. */
          // (and while the mint switched to has not answered, so the payer is counted as it is offline: review p4)
          // (Build 33) and when, for the beta reports' `pay.offline`: from taken here to cleared at the mint (`claimUnclaimed`)
          var keepExtra = /** @type {any} */ ((routeOpen() && !mintPendingNow()) ? null : { payer: p.from || '', offlineAt: Date.now() });
          if (away) keepExtra = Object.assign(keepExtra || {}, { away: true });
          /* Two marks, for a payment not taken on trust (red team of b5/request-burn-29, MEDIUM, and its recheck):
           *   - `unproved`: no mint's signature proved here, however it is locked. Nothing says it is money until the mint signs its
           *     swap: a forged post cut off by a kill showed its whole amount, the sender's to choose, in the balance for days, and
           *     one locked to the request's own key did so too. Out of the balance (`unclaimedIn`, and so the two balances) and said
           *     as waiting to be checked, with no figure (`unprovedWaiting`); claimed as any row.
           *   - `noHold`: not both locked to this phone and proved. Only such a payment is money only this seed can open, so only
           *     that holds a restore of other words (`unclaimedWaiting`, `settling`); a forged one held it for three days. */
          var provedHere = mintSigned(dw, p.proofs);
          if (!trusted && !provedHere) keepExtra = Object.assign(keepExtra || {}, { unproved: true });
          if (!trusted && !(lockedToUs && provedHere)) keepExtra = Object.assign(keepExtra || {}, { noHold: true });
          keepUnclaimed(p.id, token, p.amount, trusted, /^carry:/.test(String(p.purpose || '')), pu, keepExtra);
        } catch (e) {
          console.error('[foxy] a payment arrived and could not be written down; refusing it:',
                        (e && e.message) || e);
          releasePaid();
          tell('failed');
          answer(422, 'This phone could not write the payment down, so it was not taken. Try again.');
          return;
        }
        /* And what will go back as change is set aside in the same breath, so
         * the balance never shows the piece the payment came in (`holdChange`).
         * `giveBack` is only ever more than nothing with a route and a key to
         * lock the change to: when change is going to be made. */
        if (giveBack > 0) holdChange('req-' + p.id, giveBack, p.mint, pu);
        /* And the request's lock is marked taken, as a scan marks it: other
         * ecash scanned for the same request is then told it has been paid.
         * A refusal to write is only logged; the payment itself is down. */
        // (what was on the row before, so a claim refused with nothing taken can take both marks off again: `reopenTaken`)
        var wasTaken = lockTaken(p.id);
        try { markLockTaken(p.id, p.id); } catch (eMark) { console.warn('[foxy] could not mark a request\u2019s lock taken:', eMark && eMark.message); }
        /* And its other half in the other currency closed, now this one is written down: a claim that waits for a route is
         * still this payment, and the twin must not be paid beside it in the meantime (`closeTwin`). */
        var twinClosed = closeTwin(p.id);
        // a payment to be brought home: its job learns which request it answered, and the payer's key
        carryArrived(p);

        /* Every payment is swapped in the moment it lands. Nothing waits.
         *
         * Locked ecash used to be held back between thirty seconds and three
         * minutes, so the mint would not see the payer's swap and this redeem
         * seconds apart for the same amount. It was paid for in ways that kept
         * turning up: the only copy of the token sat in a setTimeout, and a
         * timer is not a place to keep somebody's money — background the app and
         * it dies; the receiving screen went back to the
         * invoice with nothing on it while the payer's phone said done; and the
         * wait was a window in which the proofs had not been taken yet, so a
         * payer who sent unlocked ecash to a request that asked for a lock could
         * spend it back, face to face, while the goods changed hands.
         *
         * Each of those was fixed in turn — written down first, told on screen
         * first, and the branch chosen by what actually arrived rather than by
         * what was asked for. The delay was removed anyway: what it
         * bought was one correlation at the mint, against a path where the sats
         * are only as safe as the next thing that goes wrong on it.
         *
         * `held` stays, and now decides the order of the telling rather than the
         * timing of the swap. Ecash locked to this phone alone is already ours —
         * the payer cannot take it back and no one else can spend it — so the
         * payer is answered and the person is shown their money without waiting
         * on a round trip to the mint, and the swap follows. Unlocked ecash is a
         * race: anyone with a copy can spend it, so nothing is announced until
         * the mint has taken it.
         *
         * It reads the proofs, not the request. `lockPub` only says what this
         * phone asked for, and nothing else here looks at the secret — that is
         * how the spend-it-back window above got in. */
        // `held` is computed above, before the write, for the offline refusal
        if (lockPub && !held) {
          console.warn('[foxy] a request asked for a lock and the payment arrived without one;'
            + ' announcing it only once the mint has taken it');
        }
        console.log('[foxy] pay steps: a request was paid; redeeming now'
          + (held ? ' (locked to this phone, so it is told first)' : ''));

        /* One entry, written when the money lands and finished when it is
         * swapped in. Named after the request so both halves find it. */
        /* No key named: `receiveToken` looks it up by the lock itself. The row
         * for this request is right there, so it is one question to the phone;
         * and if the row has gone, the seed still knows the key. */
        var into = 'req-' + p.id;
        /* Arriving from the moment it is taken until its swap lands: counted in
         * the balance as that, and set aside by the audit with its entry
         * (`arrivingHold`, 07-request-delivery.js). What the balance counts is
         * what the swap will bring, the payment less the mint's fee on its
         * pieces, with the change going back still in it as on a kept row. */
        /* With a route only: with none there is no swap to wait for, and the
         * payment is kept, counted as kept, until the next connect takes it. */
        var arriving = false;
        var arrive = function () {
          if (!routeOpen()) return;
          arriving = true;
          arrivingHold(p.id, { amount: Math.max(0, satsOf(p.amount) - (Number(p.inFee) || 0)), unit: pu, mint: p.mint, hash: into });
        };
        var claim = function () {
          // `keptSats`: an over-payment's change goes straight back, so the
          // entry records the payment, not the piece that carried it
          return FoxyWallet.receiveToken(token, pu === 'sat'
            ? { hash: into, keptSats: kept,
                grossSats: p.sats, changeSats: giveBack,
                // only passing through this mint: not cut into small change
                plain: /^carry:/.test(String(p.purpose || '')), away: away }
            // in another unit, the same in that unit's names
            : { hash: into, keptAmount: kept, grossAmount: p.amount, changeAmount: giveBack,
                plain: /^carry:/.test(String(p.purpose || '')), away: away })
            .then(function (r) {
              delete FoxyWallet._requestsBeingPaid[p.id];
              dropOpenRequest(p.id);
              dropUnclaimed(p.id);
              dropLockKey(p.id);
              // (signed outputs at last: the run ends there as far as they go, read from the mint's answer, `counterOutSigned`)
              if (arriving) { arriving = false; arrivingLetGo(p.id); }
              console.log('[foxy] pay steps: a request was paid and is now swapped in');
              // this phone's, at their mint: written on its job before anybody is told
              if (pu === 'sat') carryPaid(p.id, kept);
              /* What it was agreed for, on the row the swap just wrote. One
               * that was held was written with it already. */
              if (pu === 'sat' && !held && p.terms) {
                var asked = termsFields(p.terms);
                if (Object.keys(asked).length) amendTx(into, asked);
              }
              /* In the pile now, so it may be swapped into dollars: only this,
               * a claim that landed, ever says so. */
              if (pu === 'sat' && convertable && convertClaimed(p.id, kept, p.mint, p)) {
                amendTx(into, { convert: 'claimed' });
                convertTell(p.id);
              }
              return r;
            }, function (e) {
              // not landed: kept again, as before (the callers below decide what else)
              if (arriving) { arriving = false; arrivingLetGo(p.id); }
              throw e;
            });
        };

        /* Taken on trust, with no route to settle it.
         *
         * There is no swap to do and nothing to wait for, so the payer is
         * answered and the person is shown what they were paid. The row stays on
         * the unclaimed list marked `trusted`, and the next connect claims it
         * (claimUnclaimed) — which is also where this phone finds out whether the
         * payer kept their word.
         *
         * History says PENDING, because that is true: this is money that has
         * arrived and has not settled. The claim finishes the same entry rather
         * than adding a second one, exactly as the locked path does.
         *
         * No `changeBack`: an over-payment was refused above, so there is none,
         * and making change offline is the thing that would double the loss. */
        if (trusted) {
          /* Not this phone's to swap: anyone holding a copy can still spend
           * it, and the claim that settles it is a question, not a sure thing. */
          convertable = false;
          delete FoxyWallet._requestsBeingPaid[p.id];
          dropOpenRequest(p.id);
          answer(200, '');
          console.log('[foxy] both phones are offline and the person accepted the risk: '
            + said(p.amount) + ' taken on trust, to be swapped when there is a route');
          logTx(unitRow(pu, {
            dir: 'in', sats: kept, feeSats: 0, settled: false, state: 'pending',
            grossSats: p.amount, changeSats: giveBack,
            /* `trusted` is on the history entry as well as on the unclaimed row,
             * because the two answer different questions. The row is what the
             * claim reads; this is what the person reads. A pending row that is
             * merely slow and one that a stranger can still take back must not
             * look the same in a list. */
            trusted: true, memo: 'ecash, offline', hash: into,
            // the mint the request named and the payment is at (`readPayment`), wherever the phone is by now
            mint: p.mint,
            // the fingerprint of the pieces paid, which the payer's entry keeps too: its QUICK CODE (09a-payment-words.js)
            fp: piecesFingerprint(p.proofs),
          }));
          tell('paid', { sats: pu === 'sat' ? kept : 0, unit: pu, amount: kept, trusted: true });
          return;
        }

        if (held) {
          // ours already: told now, swapped in the same breath, and arriving until it lands
          arrive();
          delete FoxyWallet._requestsBeingPaid[p.id];
          dropOpenRequest(p.id);
          answer(200, '');
          /* The change goes back before the claim, as ever, so the payer still on the link gets it: what could make the
           * pieces ones this phone cannot sign for (a witness the payer filled in, a blinded lock's key) is taken off or
           * refused in `readPayment` (`plainProof`, red team 2026-11-22, TAP-H7). Waiting for the claim instead left the
           * change made after the payer had let the link go (tests/change-leg.js 9). */
          /* Only for pieces whose lock is a key this phone holds a row for (`signable`, above): any other payment was
           * kept whole, with no change to make. */
          if (!away && signable) changeBack(p, over);
          // to be swapped into dollars once it is in the pile: owed until a claim lands
          var owes = pu === 'sat' && convertable && convertOwe(p, kept);
          /* In history at once, at the moment it arrived.
           *
           * Everything the receiving phone shows hangs off this entry: the
           * confirmation screen is raised by the history pass finding a new one
           * (16-history-lists.js), and the list is the log itself. Written only
           * by the swap, it appeared only once the mint answered — the payer's
           * phone said done and the receiver's went back to home with nothing on
           * it. The money is this phone's the
           * moment it lands: it is locked to a key only this phone holds, the
           * payer cannot take it back, and balanceSats already counts it. The
           * swap is bookkeeping and finishes this entry rather than adding
           * another. */
          /* With what it was agreed for, when a price was talked over first
           * (`termsFields`): the dollars asked, and the payer's price as the
           * row's own, so its dollars are the dollars asked. */
          logTx(unitRow(pu, Object.assign({
            dir: 'in', sats: kept, feeSats: 0, settled: true, state: 'success',
            /* One entry, with the breakdown inside it. An over-payment and the
             * change going back are two halves of one sale, and filing them as
             * two transactions showed a payment for 4 and then a
             * withdrawal of 2 for a 2-sat sale. The list shows the
             * net; the detail screen shows all three figures, and keeps them, so
             * a report about a payment has the numbers in it. */
            grossSats: p.amount, changeSats: giveBack,
            changeState: giveBack > 0 ? 'making' : '',
            memo: 'ecash', hash: into,
            // the mint the request named and the payment is at (`readPayment`), wherever the phone is by now
            mint: p.mint,
            // the fingerprint of the pieces paid, which the payer's entry keeps too: its QUICK CODE (09a-payment-words.js)
            fp: piecesFingerprint(p.proofs),
            // and their Ys (T7, 08c-units.js `rowYs`), worked out once the payer has had its answer: the money is in
            ys: rowYs(p.proofs, ECASH_ROW_YS_MOST),
          }, pu === 'sat' ? termsFields(p.terms) : {}, owes ? { convert: 'owed' } : {})));
          tell('paid', { sats: pu === 'sat' ? kept : 0, unit: pu, amount: kept });
          claim().then(null, function (e) {
            /* Beaten to it, which is not an error.
             *
             * Any screen the money could leave from claims what is waiting first
             * (syncClaim), because a balance that counts unswapped sats has to be
             * able to spend them. That claim can land before this one and leave
             * this one looking at a token the mint has already taken — which
             * used to be reported as money still unclaimed while it sat safely
             * in the wallet. Gone means
             * taken; the list is cleared in case the claim that took it could
             * not write. */
            var gone = takenAlready(e, /already spent|nothing to take/i);
            // owed a swap into dollars: taken by this phone's other claim, or by nobody here (`convertGone`)
            if (gone && pu === 'sat' && convertGone(p.id, p.proofs, p.mint)) convertTell(p.id);
            if (gone) { dropUnclaimed(p.id); dropLockKey(p.id); return; }
            /* "Could not be verified", after the payer was told it was paid: one answer. Kept, marked, asked again at the
             * next walk with the mint's keysets read again (`unclaimedNotVerified`, review 2026-11-20 H1). */
            if (notIssued(e)) return unclaimedNotVerified(p.id, null, e);
            console.warn('[foxy] a payment for a request is still unclaimed:', e && e.message);
          });
          return;
        }

        arrive();
        /* Owed from now, as a held one is: a claim cut off on the way and
         * landed on a later connection (`claimUnclaimed`) is still a payment
         * to be swapped into dollars. Only a claim that lands moves it on. */
        if (pu === 'sat' && convertable) convertOwe(p, kept);
        return claim().then(function (r) {
          answer(200, '');
          if (!away) changeBack(p, over);
          /* `r.sats` is what the swap took in, which is the gross. What the
           * person was paid is what stays after the change goes back. */
          tell('paid', { sats: pu === 'sat' ? kept : 0, unit: pu, amount: kept, result: r });
        }, function (e) {
          delete FoxyWallet._requestsBeingPaid[p.id];
          // nothing was taken, so no change is going back for it
          changeHoldOver('req-' + p.id);
          tell('failed');
          var spent = takenAlready(e, /spent|already|nothing to take/i);
          /* Proofs the mint has already taken are not money waiting to be
           * swapped, and leaving them on the unclaimed list counted them in the
           * balance — sats that were refused, shown as held. Gone
           * means gone; anything else is worth trying again on the next connect,
           * so it stays, and so does the key that opens it. */
          // and ecash the mint never issued is not waiting for anything either
          /* "Could not be verified" is one answer (review 2026-11-20, H1): of ecash whose signatures this phone has
           * checked against the mint's keys (NUT-12, `mintSigned`), never a reason to let the copy go. The row and its
           * lock key stay, marked, for the next walk to ask again (`unclaimedNotVerified`), and the payer is told 409,
           * UNCONFIRMED: it keeps its token, watches it, and is not told it is free to spend. Ecash with no proof of the
           * mint's signature is what the mint says it is as far as this phone can tell: refused, 422, nothing kept and
           * nothing counted, as a forgery must be (tests/offline-accept.js). Nobody was told it was paid. */
          var proved = false;
          try { proved = mintSigned(dw, p.proofs); } catch (xP) { proved = false; }
          var unverified = !spent && notIssued(e) && proved;
          /* Spent, and not by this phone (`takenAnyBefore`): a stranger's spent secret under a made-up signature, which
           * took nothing here. Its request and twin are open again, as for any refusal with nothing taken; left closed,
           * a real payment to the twin was told it was paid in the other currency (review of b31/crit-fixes, round 1). */
          /* Nor when this phone's own swap may be what spent them: its record is still on file, the mint applied it and the
           * answer was lost, and the restore that would say so could not be made (review of b32/lows-sweep, LOW 4). The
           * request and its twin stay closed, as for any answer not known yet (`unsure`): reopened, the customer was asked to
           * pay again while the first payment was on its way here through `recoverSwaps`. */
          var ownSwap = spent && loadSwaps().some(function (r) { return r && r.into === into; });
          var spentElsewhere = false;
          try { spentElsewhere = spent && !ownSwap && !(e && e.foxyMine) && !takenAnyBefore(p.proofs); } catch (xS) { spentElsewhere = false; }
          if (spent) dropUnclaimed(p.id);
          if (spent && !spentElsewhere && !ownSwap) dropLockKey(p.id);
          // counted on the request too: from REQUEST_SPENT_MOST on it takes no more (`readPayment`, review MEDIUM 2)
          if (spentElsewhere) reopenTaken(p.id, wasTaken, twinClosed, false, true);
          /* What the payer is told has to be what this phone then does.
           *
           * Plain ecash that could not be swapped in was answered 422 — "they
           * did not take it, your sats are still yours" on the payer's screen
           * — and kept on the unclaimed list all the same, to be claimed on the
           * next connection. So the payer was told no and paid anyway, and its
           * RECLAIM was refused as already spent (tools/live/tap-scenarios.js
           * F10). Somebody told a payment failed pays again.
           *
           * Two different things were being called a refusal. If the swap may
           * have reached the mint — its record is still on file, to be asked
           * about — nobody knows yet whether it was taken: this phone keeps
           * what it wrote down and says 409, which the payer reads as
           * UNCONFIRMED (21-native-bridges.js `tapSend`): it keeps its token,
           * watches it, and is not told it is free to spend. If the swap never
           * left, or the mint refused it, nothing was taken and nothing will
           * be: the copy goes, so the 422 is true.
           *
           * 409 and not 504, which is what the payer's own word for "no
           * answer" is: the phone passes on only 200, 409 and 422 from the
           * page and turns anything else into 422
           * (FoxyBridge+Delivery.swift `handleInboxAnswer`), so a 504 said
           * here arrived as the very refusal this is meant to stop. */
          var unsure = unverified || ownSwap || (!spent
            && loadSwaps().some(function (r) { return r && r.into === into; }));
          // (what its swap reserved and the mint signed none of stays in the ledger of counters reserved: `counterOutRun`)
          if (unverified) unclaimedNotVerified(p.id, null, e);
          // nothing taken and nothing kept: the request and its twin are open again, as they were (neon HIGH-03)
          // (and counted, where the mint or this wallet said no for good: `reopenTaken`, review R2)
          if (!spent && !unsure) { dropUnclaimed(p.id); reopenTaken(p.id, wasTaken, twinClosed, mintRefusedIt(e) || !!(e && e.foxyNotEcash)); paidAgainUndo(p.id); }
          /* And its record: gone is for `convertGone` to read, nothing taken
           * leaves nothing to swap, and unsure stays owed for the claim that
           * finds out. */
          if (pu === 'sat' && spent) { if (convertGone(p.id, p.proofs, p.mint)) convertTell(p.id); }
          else if (pu === 'sat' && !unsure) convertForget(p.id);
          // and the job it was for: open again when nothing was taken, gone when the ecash was
          // (open again where the pieces were someone else's spent ones: the request is open again too, review C B4-H09)
          if (!unsure) carryGone(p.id, spent && !spentElsewhere);
          /* Said here, not only sent. This is the one refusal that reached the
           * payer without a word in this phone's own diary — so a payment that
           * failed looked, from the log, exactly like one that worked, and the
           * only trace was the payer's screen. */
          var code = (spent || unsure) ? 409 : 422;
          console.warn('[foxy] the claim failed, so the payer is being told ' + code
            + (unsure ? ' (it may still go through: kept, and asked about on the next connection)'
               : code === 422 ? ' (nothing was taken, and nothing is kept)' : '') + ':', (e && e.message) || e);
          answer(code, FoxyWallet.reason ? FoxyWallet.reason(e) : String((e && e.message) || e));
        });
      };

      /* Both offline: ask, and let the answer decide. Nothing above this line
       * wrote anything down, so a refusal here leaves the payer holding their
       * own ecash, which is the whole point of asking before taking it. */
      /* Over what this phone takes before it settles (`tillRefusal`): said as
       * the refusals above are, with nothing written down, so the payer keeps
       * their ecash. Only for ecash nobody has locked: ecash locked to this
       * phone is already this phone's, and refusing it would only strand it
       * (a Foxy payer was told no before it made anything, `answerIntent`). */
      if (bothOffline) {
        var capNo = tillRefusal(p.amount, pu, p.from, false);
        if (capNo) {
          releasePaid();
          tell('failed');
          answer(422, capNo);
          return;
        }
      } else if ((!routeOpen() || mintPendingNow()) && tillRefusal(p.amount, pu, p.from, false)) {
        console.warn('[foxy] till cap: a payment locked to this phone is over a cap; it is taken, since refusing it would only strand it');
      }
      if (bothOffline) {
        offlineOffer(p).then(function (yes) {
          if (yes) { takeIt(true); return; }
          console.log('[foxy] both phones are offline and this payment was rejected here');
          releasePaid();
          tell('rejected');
          answer(422, 'They did not accept this payment. You are both offline, so nothing here'
            + ' could settle it. Your ecash is still yours.');
        });
        return;
      }
      /* Ecash already locked to this phone and proved is this phone's and is not refused; anything else may be, and each refusal
       * leaves counters the mint never signed (07-request-delivery.js, the run). A tap goes as it always did, counted as out
       * while it is. A payment by message waits for its turn (`requestTurn`): at once while the run and the swaps out fit
       * under REQUEST_RUN_MOST; else after one out settles, or after the run is ended with a swap of one of this phone's own
       * pieces; with nothing to end it with, past REQUEST_RUN_HARD it is answered 422, nothing reserved and nothing written
       * (backlog 498). */
      if (held) return takeIt(false);
      // only at the mint the phone is on, with a piece of its own in the payment's unit
      var heal = function () { return away ? null : FoxyWallet._requestHeal(pu); };
      /* A tap takes the turn too, with its own line (REQUEST_TAP_MOST): it needs its payer there, so it is let go past the stop of
       * payments by message, but never so far that the run with a session's counter skips could reach the restore gap (red team of
       * b5/request-burn-29, LOW). */
      var tapped = over === 'tap';
      return requestTurn(p.mint, pu, heal, tapped ? REQUEST_TAP_MOST : undefined).then(function (ready) {
        if (ready === 'stop' && tapped) {
          console.warn('[foxy] a payment by tap was not swapped: ' + requestRunOf(p.mint, pu).n + ' counters in a row at '
            + hostOf(p.mint) + ' were left unsigned by refused payments, and no swap of this phone\u2019s own has ended that run');
          releasePaid();
          tell('failed');
          answer(422, 'This phone cannot take this payment by tap for now. Nothing was taken.');
          return;
        }
        if (ready === 'stop') {
          console.warn('[foxy] a payment for a request was not swapped: ' + requestRunOf(p.mint, pu).n + ' counters in a row at '
            + hostOf(p.mint) + ' were left unsigned by refused payments, and no swap of this phone\u2019s own has ended that run');
          releasePaid();
          tell('failed');
          answer(422, 'This phone cannot take payments by message for now. Nothing was taken.');
          return;
        }
        return requestSwapOut(p.mint, pu, function () { return takeIt(false); }, true);
      });
    },

    /* The run of empty counters ended before a request swap that could take it past REQUEST_RUN_MOST (07-request-delivery.js):
     * one of this phone's own pieces at the mint it is on, in `unit`, swapped for fresh pieces of the same worth, as a top-up
     * swap is (`tidyChange`). The mint's signature on those outputs, after every counter the run counts, ends it. Only a piece
     * whose fee is at most 1 sat (none for dollars), the smallest there is. Resolves { healed } or { skipped }; never rejects. */
    /* Whether payments by message that could be refused are stopped now at the connected mint in `unit` (`requestTurn`'s stop):
     * the run there is past what one more swap may take under REQUEST_RUN_HARD, and this phone holds no piece a heal could swap
     * (`requestHealPiece`), or none whose fee today's heals may still pay. The receive screen says so under a Cashu request (red team of b5/request-burn-29, MEDIUM). */
    requestRunStopped: function (unit) {
      var u = unitOf(unit) || 'sat';
      var w = null;
      try { w = wallet ? (u === 'sat' ? wallet : unitWalletNow(u)) : null; } catch (e) { w = null; }
      var at = canonicalMint(String(mintUrl || ''));
      if (!at) return false;
      if (requestRunOf(at, u).n + REQUEST_SWAP_MOST <= REQUEST_RUN_HARD) return false;
      // (nor one a heal may still pay for today: `requestHealFeesLeft`)
      var hp = w ? requestHealPiece(w, at, u) : null;
      return !(hp && (hp.fee <= 0 || requestHealFeesLeft(at, u) >= hp.fee));
    },

    /* The run of counters reserved and not yet signed at the connected mint in `unit`, as the ledger computes it
     * (03-seed-counters-logs.js `counterOutRun`, a retired keyset's ranges left out): what the budgets read, for the tests. */
    _runOf: function (unit) {
      var at = canonicalMint(String(mintUrl || ''));
      return at ? requestRunOf(at, unitOf(unit) || 'sat').n : 0;
    },

    /* Pieces at the connected mint in `unit` made from outputs with no counter (a card's payments taken with no route, 08a-flashcard.js
     * `cardFreePrepare`), swapped into the seed's own, CARD_SWAP_MOST at a time, so that the words bring them back. A swap of this
     * phone's own pieces, as a heal is: held to the heal's cap (`counterOutOfKind`), and it takes room in the one budget before its
     * counters are reserved (`cardRunClaim`, a tap's line REQUEST_TAP_MOST), so that refusals of it never carry the run past the gap
     * (review of b30/card-money-fix3, M1: 975 became 1,039). Its landing ends any run there. Resolves { reseeded } or { skipped };
     * never rejects. When to call it again is 08a-flashcard.js `cardReseedAfter`'s. */
    _cardReseed: function (unit) {
      var u = unitOf(unit) || 'sat';
      var w = null;
      try { w = u === 'sat' ? need() : unitWalletNow(u); } catch (e) { w = null; }
      if (!w || !routeOpen()) return Promise.resolve({ skipped: 'no route' });
      var at = mintOf(w);
      var free = {};
      cardFreeHeld().forEach(function (s) { free[s] = true; });
      var tidy = function () {
        var held = {};
        everyHeldProof().forEach(function (p) { if (p && p.secret) held[p.secret] = true; });
        var left = cardFreeHeld().filter(function (s) { return held[s]; });
        if (left.length !== cardFreeHeld().length) save(CARD_FREE, left);
      };
      /* Not while anything else may be spending from this pile on its own road: a payment out (a melt's hold), a conversion between
       * units running or owed, which takes the sats a payment landed as (`cardReseedBusy`). Asked again after a back-off, and as soon as
       * that ends (`cardReseedWake`). Pieces another job has spoken for are never taken. */
      if (cardReseedBusy()) return Promise.resolve({ skipped: 'busy' });
      // (nor while a card payment's swap is being set out on this wallet: it would see this swap's counters as its own, `cardSwapPlan`)
      if (cardPlanOpenOn(w)) return Promise.resolve({ skipped: 'busy' });
      var spoken = spokenForSecrets();
      var pieces = proofs(at, u).filter(function (p) { return p && free[p.secret] && !spoken[p.secret]; }).slice(0, CARD_SWAP_MOST);
      if (!pieces.length) { tidy(); return Promise.resolve({ skipped: 'none' }); }
      if (counterOutOfKind(at, u, 'heal') >= REQUEST_HEAL_BURN_MOST) return Promise.resolve({ skipped: 'heals refused' });
      var feeOf = function (list) { try { return swapFeeFor(w, list); } catch (eF) { return 0; } };
      var fee = feeOf(pieces);
      /* A fee the pieces do not pay (a lone 1-sat piece at a mint that charges input fees): swapped with the smallest of this phone's own
       * pieces that pays it, rather than left out of the seed for good (review of b30/card-money-fix3, L2) */
      if (!(sumProofs(pieces) - fee > 0)) {
        var own = proofs(at, u).filter(function (p) { return p && p.secret && !free[p.secret] && !spoken[p.secret]; })
          .sort(function (a, b) { return (satsOf(a.amount) || 0) - (satsOf(b.amount) || 0); });
        var add = null;
        for (var i = 0; i < own.length && !add; i++) {
          var tryWith = pieces.concat([own[i]]);
          if (sumProofs(tryWith) - feeOf(tryWith) > 0) add = own[i];
        }
        if (!add) return Promise.resolve({ skipped: 'fee' });
        pieces = pieces.concat([add]);
        fee = feeOf(pieces);
      }
      var sum = sumProofs(pieces);
      try { roomFor('swap'); } catch (eRoom) { return Promise.resolve({ skipped: 'storage full' }); }
      // room in the one budget for its outputs, every power of two in what it is worth and one more, taken before it reserves them
      var outs = 1, v = Math.max(0, Math.floor(sum - fee));
      while (v > 0) { outs += 1; v = Math.floor(v / 2); }
      var room = cardRunClaim(w, u, 'heal', outs, REQUEST_TAP_MOST);
      if (!room) return Promise.resolve({ skipped: 'no room' });
      var roomEnd = function () { runClaimEnd(room); room = null; };
      var guard = swapGuard(w, 'split', { inputs: pieces, unit: u, runKind: 'heal' });
      /* A card payment's plan set out meanwhile on this wallet waits until this swap has reserved its counters (`cardSwapPlan`): it
       * watches the wallet's reservations from then on, so it sees only its own. That is before the swap goes to the mint, so the plan
       * never waits on the mint's answer. (Or until the swap ends, whichever is first: one refused before it reserved.) */
      var running = /** @type {any} */ ({ w: w, done: null, end: null });
      running.done = new Promise(function (res) { running.end = res; });
      cardReseedRunning = running;
      var unwatch = /** @type {any} */ (null);
      var ran = function (r) {
        if (cardReseedRunning === running) cardReseedRunning = null;
        if (typeof unwatch === 'function') { try { unwatch(); } catch (eOff) {} }
        unwatch = null;
        running.end();
        return r;
      };
      try {
        if (w.on && typeof w.on.countersReserved === 'function') unwatch = w.on.countersReserved(function () { ran(null); });
      } catch (eOn) { unwatch = null; }
      var go = function () { return guard.run('reseed', function () {
        return w.send(sum - fee, pieces, { includeFees: false }, {
          send: { type: 'deterministic', counter: 0 },
          keep: { type: 'deterministic', counter: 0 },
        });
      }).then(function (split) {
        roomEnd();
        var gone = {};
        pieces.forEach(function (p) { gone[p.secret] = true; });
        var now = proofs(at, u).filter(function (x) { return !gone[x.secret]; }).concat((split && split.send) || [], (split && split.keep) || []);
        setProofs(now, at, w, u);
        if (fee > 0) chargeTopUpFee(at, fee);
        guard.done();
        tidy();
        console.log('[foxy] card: ' + pieces.length + ' piece(s) taken with no route swapped into this phone\u2019s seed');
        return { reseeded: pieces.length };
      }, function (e) {
        roomEnd();
        console.warn('[foxy] card: pieces taken with no route were not swapped into the seed yet:', (e && e.message) || e);
        return retryWithoutSpent(w, e).then(null, function () { return { skipped: 'refused' }; }).then(function () { return { skipped: 'refused' }; });
      }); };
      // (tests only: `_testCardReseedHold` runs before this swap reserves its counters, and a promise it answers is waited for first)
      var held = null;
      if (typeof FoxyWallet._testCardReseedHold === 'function') { try { held = FoxyWallet._testCardReseedHold(); } catch (eHook) { held = null; } }
      var going;
      try {
        going = held && typeof held.then === 'function' ? Promise.resolve(held).then(null, function () { return null; }).then(go) : go();
      } catch (eRun) { going = Promise.reject(eRun); }
      return going.then(ran, function (e) { ran(null); throw e; });
    },

    _requestHeal: function (unit) {
      var u = unitOf(unit) || 'sat';
      var w = null;
      try { w = u === 'sat' ? need() : unitWalletNow(u); } catch (e) { w = null; }
      if (!w) return Promise.resolve({ skipped: 'no wallet' });
      var at = mintOf(w);
      var picked = requestHealPiece(w, at, u);
      var pick = picked ? picked.piece : null, pickFee = picked ? picked.fee : 0;
      if (!pick) return Promise.resolve({ skipped: 'no piece to swap' });
      // at most REQUEST_HEAL_FEES_DAY in fees a UTC day at a mint and unit: past it the stop's rule holds (`requestHealFeesLeft`)
      if (pickFee > 0 && requestHealFeesLeft(at, u) < pickFee) {
        console.warn('[foxy] a run of counters refused payments left unsigned at ' + hostOf(at) + ' is not healed: today\u2019s fees for that are spent');
        return Promise.resolve({ skipped: 'daily cap' });
      }
      try { roomFor('swap'); } catch (eRoom) { return Promise.resolve({ skipped: 'storage full' }); }
      // heals the mint turned down since the last landing there, no more than REQUEST_HEAL_BURN_MOST of their counters (`counterOutOfKind`)
      if (counterOutOfKind(at, u, 'heal') >= REQUEST_HEAL_BURN_MOST) {
        console.warn('[foxy] a run of counters at ' + hostOf(at) + ' is not healed: the mint has turned down the heals since its last signed swap there');
        return Promise.resolve({ skipped: 'heals refused' });
      }
      var piece = pick, fee = pickFee;
      var guard = swapGuard(w, 'split', { inputs: [piece], unit: u, runKind: 'heal' });
      return guard.run('heal', function () {
        return w.send(satsOf(piece.amount) - fee, [piece], { includeFees: false }, {
          send: { type: 'deterministic', counter: 0 },
          keep: { type: 'deterministic', counter: 0 },
        });
      }).then(function (split) {
        var now = proofs(at, u).filter(function (x) { return x.secret !== piece.secret; })
          .concat((split && split.send) || [], (split && split.keep) || []);
        setProofs(now, at, w, u);
        if (fee > 0) { chargeTopUpFee(at, fee); requestHealFeesNote(at, u, fee); }
        guard.done();
        console.log('[foxy] a ' + formatAmount(satsOf(piece.amount), u) + ' piece swapped at ' + hostOf(at)
          + ' to end a run of counters refused payments left unsigned');
        return { healed: true };
      }, function (e) {
        return retryWithoutSpent(w, e).then(null, function () { return { skipped: 'refused' }; });
      });
    },

    /* Pay a request straight to whoever made it (req from decodeRequest, with
     * a delivery). The token is made first, as GENERATE ECASH TOKEN makes it,
     * so the money is in this wallet's history whatever happens next; then its
     * proofs are delivered. Resolves with sendToken's { token, sats, hash }
     * once the other side has them. A failed delivery rejects with that
     * result as e.foxyToken, for the token screen to show instead: the money
     * is never lost between the two. `onStep` hears 'making', 'delivering'. */
    /* `opts.overpayOk` is the person's answer to the over-pay card: without it a
     * payment that would have to over-pay is refused with the figures attached
     * (`foxyNeedsOverpay`) rather than made. */
    payRequest: function (req, onStep, opts) {
      /* The unit first: a request names its unit, and it is paid in that
       * unit or not at all. A usd request's amount is cents and its `sats`
       * is null (`decodeRequest`); everything below reads `want`, in the
       * request's unit. A request that names none is in sats. */
      var reqUnit = unitOf((req && req.unit) || 'sat') || String((req && req.unit) || '');
      if (reqUnit !== 'sat' && reqUnit !== 'usd') return Promise.reject(new Error('That request is not for sats or dollars.'));
      /* A lock Foxy cannot make exactly is refused, before anything (`decodeRequest` `lockRefused`, red team FSV-H1). */
      if (req && req.lockRefused) return Promise.reject(new Error(String(req.lockRefused)));
      var want = Math.round(Number(reqUnit === 'sat' ? (req.sats != null ? req.sats : req.amount) : req.amount) || 0);
      /* The name this payment's change key is kept under: the request's id and a fresh nonce of this phone's own. It was
       * the request's id alone, so every payment to a request id (a shop that shows the same one to everybody, or pays
       * of one request again) asked for change to the one key, which tied those payments together; and the rows were
       * never dropped (red team 2026-11-22, TAP-M6). The key is still from the seed's lock keys, so a restore finds what
       * is locked to it (`walkForLock`). */
      var changeRef = (req && req.id) ? String(req.id) + '.' + changeNonce() : '';
      /* Whether the lock the request asked for can be made is decided by the
       * route, once, a few lines down. A route two seconds off is waited for
       * rather than paid around: without it the payment goes unlocked from
       * pieces on hand, over by whatever the pieces come to, to a receiver
       * who may be offline and able to take only locked ecash. */
      if (FoxyWallet._routeWaitMs > 0 && (routeComing() || mintComing()) && !(opts && opts.waited)) {
        var self = this;
        var again = Object.assign({}, opts || {}, { waited: true });
        return routeSoon(FoxyWallet._routeWaitMs).then(function () {
          return FoxyWallet.payRequest.call(self, req, onStep, again);
        });
      }
      var step = typeof onStep === 'function' ? onStep : function () {};
      /* An open Bluetooth link counts as a way to deliver.
       *
       * `delivery` is built from the transports a request names, and an offline
       * receiver names none: it cannot publish an onion or reach a relay. This
       * refused before anything, so two offline phones standing together — with
       * a link up and the four digits on both screens — could not pay each
       * other at all, and the payer was sent to the token screen to show a QR.
       *
       * `viaTap` is only ever set for a request that arrived over the link it
       * would be paid back over, so this cannot pay a scanned request to
       * whichever phone happens to be connected. */
      var d = req && req.delivery;
      if (!d && req && req.viaTap) d = { kind: 'tap', target: '' };
      if (!d) return Promise.reject(new Error('That request names no way Foxy can deliver to.'));
      if (!(want > 0)) return Promise.reject(new Error('That request names no amount.'));
      /* Timed, in three parts, because "the ecash way feels slower than the
       * Lightning way" could be any of them and guessing which is how time
       * gets spent on the wrong one. Making is a swap at the mint over Tor;
       * delivering is a fresh onion rendezvous, or the Bluetooth link that is
       * already open when this was a tap. */
      var began = Date.now(), madeAt = 0;
      // (Build 32) the beta reports' `store.write`: this payment's store writes, said once it is delivered (`betaStoreTell`)
      var storeMark = betaStoreMark();
      /* Lock it to the receiver where the request asks and this phone can.
       *
       * A lock means a swap at the mint — the proofs have to be made afresh —
       * so the fast path where exact change goes straight over is given up for
       * it, and it needs the network. Worth it: the ecash is then spendable
       * only by the phone that asked, so a token taken off the air or off a
       * relay is worthless. Without a lock it is what it always was. */
      var lockTo = typeof req.lockTo === 'string' ? req.lockTo : '';
      // and the rest of the lock, made as asked: a date with its refund key, the one-signature flag (`decodeRequest` `lock`)
      var lockMore = (lockTo && req.lock && req.lock.key === lockTo) ? req.lock : null;
      var lockExtra = !!(lockMore && (lockMore.until > 0 || lockMore.refund || lockMore.sigAll));
      /* A lock this phone cannot make is dropped, not failed on.
       *
       * Locking means swapping at the mint, which needs a route. A request
       * almost always asks for one — the receiver asks whenever the mint
       * supports NUT-11, which says nothing about whether the receiver is
       * online — so an offline payer met a lock it could not make and the send
       * died on the spot, silently, with the two phones linked and the code on
       * both screens.
       *
       * Paying unlocked is the right answer and not a weakening, because the
       * receiver decides what happens to it and knows its own state, which this
       * phone does not. An online receiver swaps it in before it says a word, so
       * it is settled before anybody is shown anything. An offline receiver
       * cannot, and asks its owner (HIGH RISK) or refuses. Either way the rule
       * that one of the two must have a route is enforced where it can actually
       * be checked.
       *
       * The link itself is not the exposure a lock guards against: the tap is
       * sealed and the four digits are on both screens. */
      /* Only a plain lock, one key and nothing else. A lock with a date, a
       * refund key or the one-signature flag says more than who may spend it,
       * so it is made as asked or not at all. */
      if (lockExtra && !routeOpen()) {
        return Promise.reject(new Error('A locked payment needs the mint, and this phone is offline. Nothing was sent.'));
      }
      if (lockTo && !routeOpen()) {
        console.log('[foxy] this phone has no route, so the lock the request asked for'
          + ' is dropped and the exact amount is paid from pieces on hand');
        lockTo = '';
      }
      /* The two rules, checked once, before a proof is touched.
       *
       * Everything above has decided what this payment would actually be — the
       * mint it comes from, whether it can carry a lock, what the request says
       * about the receiver — so this is the first moment the question can be
       * asked honestly, and the last moment before the answer costs anything.
       * `handoverRefusal` is where the rules are written down and argued.
       *
       * It refused at the far end before this: the payer swapped, made a token,
       * handed it over and was told no. Nothing was lost, but counters were
       * spent, the pile was re-split, and the person was left holding ecash to
       * get rid of. */
      /* Whether the wallet the token will be made from is at a mint the request names: `mintUrl` is the connected
       * wallet's, which `sendToken` binds (`needLocal`). */
      var atTheirMintNow = function () {
        return !req.mints || !req.mints.length
          || req.mints.some(function (m) {
            return String(m).replace(/\/+$/, '') === String(mintUrl || '').replace(/\/+$/, '');
          });
      };
      var boundAt = String(mintUrl || '').replace(/\/+$/, '');
      var refusal = handoverRefusal({
        payerHasRoute: routeOpen(),
        /* What they said about themselves (`req.theirRoute`, from the tap
         * offer), or what the request lets this phone infer, or nothing. A
         * request naming somewhere to be paid was made by a phone with a route;
         * a request naming nowhere proves nothing at all, because Tor takes
         * half a minute to publish an address and an online receiver on the
         * ecash rail may name none. */
        receiverHasRoute: typeof req.theirRoute === 'boolean' ? req.theirRoute
          : (req.transports && req.transports.length ? true : null),
        locked: !!lockTo,
        atTheirMint: atTheirMintNow(),
      });
      if (refusal) {
        console.warn('[foxy] the payment was not made:', refusal);
        return Promise.reject(new Error(refusal));
      }
      /* With no route, the request is paid from what this phone holds in its
       * unit, or not at all: dollars from dollars, sats from sats. Paying
       * one from the other is a swap between units, and that needs the mint.
       * Before a proof is touched (`unitHeldRefusal`). */
      var noUnit = unitHeldRefusal(reqUnit, want);
      if (noUnit) {
        console.warn('[foxy] the payment was not made:', noUnit.message);
        return Promise.reject(noUnit);
      }
      /* Can this phone cover it, before anything is said to the other one?
       *
       * The question asked first (`askFirst`) is the promise: the receiver
       * answers go, and from there it is waiting on a payment. The amount and
       * this mint's fee for making it are the sum `sendToken` refuses on, and
       * the confirmation asked it before it offered the payment
       * (`sendShortfall`); a payer short by the fee alone says so here, in the
       * same words, before it has promised anything. The screen that asked for
       * the payment tells a receiver on the link that it was not made
       * (`makeTokenForRequest`), as it does whenever one is not. Nothing was
       * made, and nothing was asked of the receiver. */
      var lack = FoxyWallet.sendShortfall(want, { locked: !!lockTo, unit: reqUnit });
      if (lack && lack.short) {
        console.warn('[foxy] the payment was not made:', lack.why);
        return Promise.reject(new Error(lack.why));
      }
      /* The way to their phone's onion, opened now, beside the mint's work (`onionWarm`): PAY was pressed, and the token
       * is about to be made. Let go with nothing sent if the payment is not made (below). */
      onionWarm(req, 'PAY');
      var delivering = false;
      step('making');
      /* A key for the change, before anything is paid.
       *
       * Change comes back locked to a key only this phone holds, and that key
       * comes from the pool the phone derives from the seed. The pool is filled
       * by whoever is about to show a request — the receiver — and a payer never
       * shows one, so a payer's pool was always empty: every over-payment went
       * out with no key on it and the receiver, having nothing to lock change to,
       * kept it and recorded the payer as owed. In testing the change
       * never came back once, and the reason was never the link.
       *
       * Primed here, where there is time: `payRequest` is already asynchronous
       * and this is before a single proof has moved. It never rejects — no key
       * means the old behaviour, an over-payment that is owed rather than
       * returned — and `primeLocks` is cheap when the pool is already full. */
      /* The pool the change key comes from, filled before anything is paid.
       *
       * It is filled by whoever is about to SHOW a request, and a payer never
       * shows one — so a payer's pool was empty and every over-payment went out
       * with no key on it. Filled on every tap, not only offline: a payer with a
       * route can still be handed an over-payment's change. It never rejects,
       * and it is cheap when the pool is already full. */
      var primed = (req.viaTap && FoxyWallet.primeLocks)
        ? FoxyWallet.primeLocks().catch(function () { return 0; })
        : Promise.resolve(0);
      return primed.then(function () {
      /* `cover` only where the change can come back: a tap, which is a link that
       * is still open. Over an onion or a relay there is nothing to hand change
       * to, so an amount this phone cannot make exactly is refused rather than
       * over-paid into thin air. */
      // the key this payment's change is locked to, made before the token so the token can name it
      var changeKeyEarly = (req.viaTap && changeRef) ? (changeKeyFor(changeRef, reqUnit) || '') : '';
      /* Asked first, where the other phone says it can be (`req.asks`, from
       * its tap offer): what is about to be sent, before any of it is made.
       * A no costs nothing — no swap, no fee, no ecash another phone has
       * seen — and is the receiver's own reason, word for word. */
      var asked = (req.viaTap && req.asks === true)
        ? FoxyWallet.askFirst(req, { locked: !!lockTo }) : Promise.resolve({ go: true });
      return asked.then(function (a) {
        if (!a || a.go !== true) {
          var eNo = /** @type {any} */ (new Error((a && a.why) || 'They cannot take this payment. Nothing was sent.'));
          eNo.foxyAskedNo = true;
          eNo.foxySilent = !!(a && a.silent);
          console.warn('[foxy] pay steps: asked first, and ' + (eNo.foxySilent ? 'no answer came' : 'they said no') + ': ' + eNo.message);
          throw eNo;
        }
        /* Asked again, now that the token is about to be made: the wallet is
         * still the one every check above was made against. They were made
         * before the change key was primed and before the other phone
         * answered, and a connect can land between (a trip home: 11-routing.js
         * `connect` swaps the wallet the moment it does), so the token was made
         * from home's pile for a request that names the mint being visited.
         * Nothing is made. */
        if (String(mintUrl || '').replace(/\/+$/, '') !== boundAt) {
          console.warn('[foxy] the payment was not made: the wallet moved to ' + String(mintUrl || 'no mint')
            + ' while it was being made, from ' + (boundAt || 'no mint'));
          throw new Error('The phone moved to another mint while this payment was being made, so it was stopped. Nothing was sent.');
        }
        return FoxyWallet.sendToken(want, lockTo ? FoxyWallet.requestLockOpts(lockTo, lockMore, { unit: reqUnit, inflight: true })
                                                 : { unit: reqUnit, cover: !!req.viaTap,
                                                     inflight: true, changeKey: changeKeyEarly,
                                                     overpayOk: !!(opts && opts.overpayOk) });
      })
        .then(function (made) {
        madeAt = Date.now();
        var info = FoxyWallet.tokenInfo(made.token);
        if (!info || !info.proofs || !info.proofs.length) {
          throw carryToken(new Error('The payment could not be read back.'), made);
        }
        var payment = { mint: String(info.mint || '').replace(/\/+$/, ''), unit: reqUnit,
          proofs: info.proofs.map(function (pr) {
            var out = { id: pr.id, amount: pr.amount, secret: pr.secret, C: pr.C };
            if (pr.dleq) out.dleq = pr.dleq;
            if (pr.witness) out.witness = pr.witness;
            return out;
          }) };
        if (req.id) payment.id = req.id;
        /* What only another Foxy reads: a key for change, the payer's name for
         * an offline receiver, and the over-payment said out loud. Over a tap
         * or to an onion, never to a website. A website is somebody's server,
         * and it was sent `changeTo` whenever the lock pool had keys in it (any
         * tap or shown request fills it): a key derived from this phone's seed
         * and a mark that the payer is a Foxy, to a stranger, beyond NUT-18's
         * id, memo, mint, unit and proofs. */
        var toFoxy = d.kind !== 'https' && (!!req.viaTap || d.kind === 'onion');
        // who is paying, to a receiver that said it is offline, in the name for that receiver alone (`payerTag`)
        var fromName = (toFoxy && req.theirRoute === false) ? payerTag(req.theirTill) : '';
        if (fromName) payment.from = fromName;
        /* A key for change to be locked to, when this payment might overpay.
         *
         * A payer with no route cannot swap, so an amount its pieces cannot make
         * exactly is paid by handing over more — and the difference comes back.
         * Unlocked it would be a race the payer cannot watch, since they have no
         * mint to settle it at; locked to this key it is theirs alone, and can
         * wait in the unclaimed store until there is a route.
         *
         * Derived from the seed on the phone, so it costs no network and works
         * exactly when it is needed. Kept under the request's own id so the key
         * is found again by `lockKeyMatching` when the change arrives. */
        /* Asked for twice if the pool has run dry, because a take that finds it
         * empty simply returns nothing and there is no waiting at the delivery
         * step. A phone paid with `no key to lock change to` twenty
         * minutes after the same phone had taken change back fine, because by
         * then the pool had been used up. */
        // (the refusal and its refund find the key by the same name: `afterRefusal` reads `made.changeRef`)
        made.changeRef = changeRef;
        var changeKey = (changeRef && toFoxy) ? changeKeyFor(changeRef, reqUnit) : '';
        if (changeKey) {
          payment.changeTo = changeKey;
        } else if (req.id && toFoxy) {
          console.warn('[foxy] no key to lock change to, so any over-payment is owed'
            + ' rather than handed back');
        }
        /* Said out loud when the person agreed to over-pay knowing no change can
         * come back. A receiver with no route refuses an over-payment otherwise,
         * because it would have to swap to give the difference back — and this
         * is what tells it the difference was meant. */
        if (toFoxy && Number(made.over) > 0 && opts && opts.overpayOk) payment.overpaid = true;
        var body = serialiseBody(payment);
        delivering = true;
        step('delivering');
        /* Over Bluetooth when this request came over Bluetooth.
         *
         * The two phones are still connected — the offer crossed that link a
         * moment ago — and a fresh onion rendezvous is seconds spent reaching
         * a phone already within arm's reach. Only for a request that came
         * over that very link (`viaTap`): paying a scanned request to whatever
         * happens to be connected would be handing money to a stranger.
         *
         * A link that has gone falls back to the request's own transport, so
         * the worst a failed hand-over costs is the time it took to try. */
        var over = d.kind;
        /* Did anybody say they had written it down?
         *
         * Not "which transport did the request name", which is what decided it
         * before and is why a tap payment whose receiver refused had its token
         * deleted: a Foxy request always names an onion, whichever wire the
         * money actually went over. An onion 200 and a tap 200 are
         * the same promise; a relay taking a Nostr message and a tap left
         * unconfirmed are the same non-promise. */
        var confirmed = false;
        var byOwnTransport = function () {
          /* Nothing to fall back to when the request named no transport: the
           * link was the whole delivery. Its own failure is the answer. */
          if (d.kind === 'tap') {
            return Promise.reject(new Error('That phone is no longer connected,'
              + ' and it gave no other way to reach it.'));
          }
          // an onion's 200 and a web address's 200 are the same promise
          return d.kind === 'onion'
            ? deliverToOnion(d.target, body).then(function (r) { confirmed = true; return r; }, function (e) {
              /* Their onion gave no answer in its budget, and the request names a
               * Nostr inbox too: the same token goes there before anybody is shown
               * a QR. Only for an onion that could not be reached or did not answer:
               * a refusal, a closed request or a mint's word is an answer, and is
               * kept. A second copy of the pieces costs nothing: the first claim
               * wins and the other is refused by the mint. A relay taking it is no
               * promise, so `confirmed` stays false and the claim watch goes on. */
              var msg = String((e && e.message) || e);
              // (an address Tor says will never be reached, "cannot be reached", is not asked again but goes there at once: REL-CONN-29)
              var reach = /could not be reached|cannot be reached|did not answer in time|timed out|unreachable/i.test(msg);
              if (e && e.foxyMaybeSent) throw e;
              if (!reach || (e && e.foxyRefused) || !req.nostrFallback) throw e;
              console.log('[foxy] pay steps: their onion could not be reached (' + msg + '); the same payment goes to their Nostr inbox');
              over = 'onion, then nostr';
              return deliverOverNostr(req.nostrFallback, body);
            })
            : d.kind === 'https'
            ? deliverOverHttps(d.target, body).then(function (r) { confirmed = true; return r; })
            : deliverOverNostr(d.target, body);
        };
        var sent;
        if (req.viaTap && FoxyWallet.tapSend) {
          over = 'bluetooth';
          // (Build 32) the beta reports' `tap.ble.deliver`: from handing the payment to the link to the receiver's word
          var bleBegan = Date.now();
          sent = FoxyWallet.tapSend(body).then(function (how) {
            confirmed = how === 'settled';
            if (confirmed) betaStep('tap.ble.deliver', bleBegan, 'ok');
            else betaStep('tap.ble.deliver', bleBegan, 'failed', { code: 'timeout' });
            return true;
          }, function (e) {
            if (e && e.foxyRefused) betaStep('tap.ble.deliver', bleBegan, 'refused');
            else betaStep('tap.ble.deliver', bleBegan, 'failed', { code: 'ble.lost' });
            /* They heard it and said no. Every refusal the receiver can give is
             * the same refusal over their onion — the request is not open there
             * either, the mint is the same mint — so a fallback would cost
             * seconds and a second copy of the proofs on the wire for an answer
             * already known. The token goes to the token screen. */
            if (e && e.foxyRefused) throw e;
            console.log('[foxy] pay steps: bluetooth would not take it ('
              + (e && e.message) + '); falling back to ' + d.kind);
            over = d.kind;
            return byOwnTransport();
          });
        } else {
          sent = byOwnTransport();
        }
        return sent.then(function () {
          betaStoreTell(storeMark);
          /* Whether the pile could make the amount exactly, because that is the
           * difference between asking the mint nothing and handing it a swap to
           * tie a later question to (05-paying-this-mint.js).
           *
           * It was locked/not-locked alone, and how often a payer had
           * exact change was a question two diaries full of payments could not
           * answer. `tidyChange` exists to make exact
           * change the common case and nothing reported whether it was working.
           *
           * A locked send says so plainly rather than "swapped": pieces already
           * held carry no lock, so a lock is always a swap and the small-change
           * pool can never serve one. Reading that as tidyChange failing would
           * be reading it backwards. */
          console.log('[foxy] pay steps: made in ' + (madeAt - began) + ' ms'
            + (lockTo ? ' (locked to them, so swapped: a lock cannot use pieces on hand)'
              : made.swapped ? ' (not locked, swapped for change)'
              : ' (not locked, exact change: the mint was not asked)') + ', delivered over '
            + over + (confirmed ? '' : ' (nobody has confirmed it)')
            + ' in ' + (Date.now() - madeAt) + ' ms, ' + (Date.now() - began) + ' ms in all');
          /* Done, with no change owed: taken and settled, and nothing over. Its change key's row is marked done and goes a
           * week later (TAP-M6, `dropChangeKey`), for a refund from a receiver at another mint; one with change on its way
           * keeps it, for the change to be found by. */
          if (confirmed && !(Number(made.over) > 0)) { try { dropChangeKey(changeRef); } catch (x) {} }
          // a copy, so the type check is not asked about a field sendToken never had
          /* `website`: delivered to a web address, whose 2xx is no promise the
           * pieces were redeemed (the app keeps and watches the token). */
          return /** @type {any} */ (Object.assign({}, made, { confirmed: confirmed, website: over === 'https' }));
        }, function (e) {
          /* A refusal is not a delivery failure.
           *
           * The receiver's words came back over the link — "you are both offline,
           * so this phone cannot give change", "that payment answers no request
           * open here" — and this threw them away and put a QR on screen, which
           * says nothing about why and asks the person to solve it with a camera.
           * The token still goes with it, because the money was made and has to
           * be somewhere; what changes is that the reason travels too, and the
           * screen can say it. */
          if (e && e.foxyRefused) {
            console.warn('[foxy] pay steps: made in ' + (madeAt - began)
              + ' ms, and they refused it: ' + ((e && e.message) || ''));
            /* A no is only a word, and the pieces have been on their phone.
             * So this waits for them to come back locked to this phone, and
             * failing that puts them in the wallet again flagged as at risk
             * (`afterRefusal`). It always rejects. */
            return afterRefusal(req, made, e);
          } else {
            console.log('[foxy] pay steps: made in ' + (madeAt - began) + ' ms, then ' + over
              + ' delivery failed after ' + (Date.now() - madeAt) + ' ms');
          }
          throw carryToken(e, made);
        });
      });
      }).then(null, function (e) {
        // not made, or stopped before it went: the way opened to their phone carries nothing, and is let go
        if (!delivering) onionCool('the payment was not made');
        throw e;
      });
    },

    /* The way to a request's onion, opened the moment PAY is pressed where the payment starts with work at a mint first
     * (a crossing, a swap: 07-history-tokens-mints.js `makeTokenForRequest`), and let go, nothing sent, where that work
     * failed or was stopped (`onionWarm`, `onionCool`, 07-request-delivery.js). */
    onionWarm: function (req, why) { return !!onionWarm(req, why); },
    onionCool: function (why, name) { onionCool(why, name); },
    /* S4: the way opened when the pay screen comes up for a request it can pay (`onionEarly`, 07-request-delivery.js):
     * its name, or '' where nothing was opened (switched off, no onion, a tap, no route). */
    onionEarly: function (req, lifeMs) { return onionEarly(req, lifeMs); },

    /* One of this phone's own tokens, taken back, whatever it is made of.
     *
     * `reclaimToken` takes plain ecash and refuses anything with a lock on
     * it, as "not one of ours". But a phone that has taken change while it
     * had no route holds ecash locked to itself, and pays out of it by
     * signing those pieces into the token. Refused, that token could not be
     * taken back by anything: the automatic take-back skipped it and RECLAIM
     * said it was locked to someone else's key — 590 sats off the balance,
     * not in the words either, with only the token on the entry to show for
     * them (`soak-payer`). Such a token is taken in the way any
     * ecash locked to this phone is, which finds the key by the lock. Not in
     * the proof lock itself: it calls one of the two that are. */
    takeBackToken: function (text) {
      var info = FoxyWallet.tokenInfo(text);
      if (!info) return Promise.reject(new Error('That is not a Cashu token.'));
      if (!lockedProofs(info.proofs || []).length) return FoxyWallet.reclaimToken(text);
      var at = hostOf(String(info.mint || ''));
      var infoUnit = info.unit;
      return FoxyWallet.receiveToken(text, { hash: 'reclaim-' + Date.now(), memo: 'reclaimed' }).then(function (r) {
        // in the token's unit: a dollar token comes back into the dollar pile, `sats` 0
        var u = unitOf((r && r.unit) || infoUnit) || 'sat';
        var n = Math.round(satsOf(r && (r.amount != null ? r.amount : r.sats)));
        console.log('[foxy] took back ' + (u === 'sat' ? n + ' sats' : moneyWords(n, u)) + ', some of it ecash locked to this phone');
        return { sats: u === 'sat' ? n : 0, unit: u, amount: n, host: (r && r.host) || at };
      });
    },

    /* Ecash a receiver heard and refused, taken back.
     *
     * The receiver said no in words, so the payment is this phone's again —
     * but its pieces have been on another phone, and an honest one forgetting
     * them is not something this one can check. They sat on the payment's
     * entry behind a RECLAIM button, out of the balance, for as long as
     * nobody pressed it. Swapped here for pieces nobody has seen, on the
     * first connection after the refusal, by itself.
     *
     * Only at the mint the phone is on, and only plain ecash: a token locked
     * to the receiver is theirs alone to spend. If the mint says the pieces
     * are spent, the receiver took them after all, and the entry says paid.
     * Resolves the sats taken back. */
    takeBackRefused: function () {
      if (FoxyWallet._takingBack) return FoxyWallet._takingBack;
      if (!wallet || !routeOpen()) return Promise.resolve(0);
      var meta = load('foxy.txmeta', {});
      var here = canonicalMint(mintUrl || '');
      var hashes = Object.keys(meta).filter(function (h) {
        return meta[h] && meta[h].refused === true && typeof meta[h].token === 'string' && meta[h].token;
      });
      if (!hashes.length) return Promise.resolve(0);
      var back = 0;
      var walk = hashes.reduce(function (chain, h) {
        return chain.then(function () {
          // looked at again: RECLAIM pressed meanwhile has already dealt with it
          var now = FoxyWallet.tagsFor(h);
          if (!now || now.refused !== true || !now.token) return null;
          var text = String(now.token);
          var info = FoxyWallet.tokenInfo(text);
          if (!info || canonicalMint(String(info.mint || '')) !== here) return null;
          return FoxyWallet.takeBackToken(text).then(function (r) {
            back += (r && r.sats) || 0;
            var tu = unitOf(info && info.unit) || 'sat';
            var ta = Math.round(satsOf(r && (r.amount != null ? r.amount : r.sats)));
            FoxyWallet.tag(h, { refused: false, takenBack: true });
            /* And no longer at risk. The entry kept `highRisk`, which is all
             * the history reads, so a payment whose pieces were safely back
             * went on saying HIGH RISK, refused, not returned, with a button
             * to make it safe. `settleAtRisk` clears it for the same event. */
            try { amendTx(h, { highRisk: false, takenBack: true }); } catch (x) {}
            console.log('[foxy] a payment they did not take is back in the wallet: ' + (tu === 'sat' ? ta + ' sats' : moneyWords(ta, tu)));
            if (typeof FoxyWallet._onTakenBack === 'function') {
              try { FoxyWallet._onTakenBack({ sats: tu === 'sat' ? ta : 0, unit: tu, amount: ta, hash: h }); } catch (x) {}
            }
          }, function (e) {
            /* Locked to a key that is not this phone's: nothing here can take
             * it back, and asking again will not change that. */
            if (/locked to/i.test(String((e && e.message) || ''))) { FoxyWallet.tag(h, { refused: false }); return; }
            if (/already spent/i.test(String((e && e.message) || ''))) {
              // they took it after saying no: it is a payment, and it is made
              FoxyWallet.tag(h, { refused: false });
              try { FoxyWallet.settleTx(h); FoxyWallet.forgetClaimedToken(text); } catch (x) {}
              console.log('[foxy] a payment they said they had not taken was taken; its entry says paid');
              return;
            }
            console.warn('[foxy] a refused payment could not be taken back yet:', e && e.message);
          });
        });
      }, Promise.resolve()).then(function () { return back; });
      FoxyWallet._takingBack = walk;
      var freeBack = function () { FoxyWallet._takingBack = null; };
      walk.then(freeBack, freeBack);
      return walk;
    },
    /** @type {?Promise<number>} */
    _takingBack: null,

    /* Ecash at risk, settled: swapped for pieces nobody has seen, or found
     * spent.
     *
     * On the first connection after the refusal, and every one after while
     * any is left. The mint is asked about each refused payment's pieces. All
     * unspent, they are swapped and the flag goes. Spent, the phone that said
     * no redeemed them: they come out of the pile, the entry says paid, and
     * the person is told. Resolves [{ state, hash, sats }]. */
    /* Every mint's, each at its own: this mint's with the connected wallet,
     * any other's with a wallet made for it (`awayWallet`), as `recoverSwaps`
     * and `finishMove` ask about what is held elsewhere. Only the connected
     * mint was looked at, so pieces a website refused at a mint the phone had
     * visited stayed flagged and unspent there while it was home, and the
     * site could redeem them whenever it liked. */
    settleAtRisk: function () {
      if (FoxyWallet._settlingAtRisk) return FoxyWallet._settlingAtRisk;
      if (!wallet || !routeOpen() || !Object.keys(atRiskAll()).length) return Promise.resolve([]);
      var walk = FoxyWallet._settleAtRiskOnce().then(function (out) {
        if (!routeOpen()) return out || [];
        var here = mintOf(wallet);
        var away = {};
        atRiskGroups().forEach(function (g) {
          var at = canonicalMint(g.mint || '');
          if (at && at !== here) away[at] = true;
        });
        return Object.keys(away).reduce(function (chain, at) {
          return chain.then(function (all) {
            return awayWallet(at).then(function (ow) { return FoxyWallet._settleAtRiskOnce({ w: ow, here: at }); })
              .then(function (more) { return all.concat(more || []); }, function (e) {
                console.warn('[foxy] could not ask', hostOf(at), 'about ecash at risk there \u2014', FoxyWallet.reason(e));
                return all;
              });
          });
        }, Promise.resolve(out || []));
      }).then(function (out) {
        (out || []).forEach(function (r) {
          if (typeof FoxyWallet._onAtRisk === 'function') {
            try { FoxyWallet._onAtRisk(r); } catch (x) { console.warn('[foxy] at-risk watcher:', x && x.message); }
          }
        });
        return out || [];
      }, function (e) {
        console.warn('[foxy] ecash at risk could not be settled yet:', e && e.message);
        return [];
      });
      FoxyWallet._settlingAtRisk = walk;
      var freeIt = function () { FoxyWallet._settlingAtRisk = null; };
      walk.then(freeIt, freeIt);
      return walk;
    },
    /** @type {?Promise<any[]>} */
    _settlingAtRisk: null,

    /* `other`: { w, here } — a wallet for a mint the phone is not connected
     * to, and that mint's address. Only the groups there are looked at. */
    _settleAtRiskOnce: function (other) {
      var w = other ? other.w : wallet;
      if (!w || !routeOpen()) return Promise.resolve([]);
      var here = other ? canonicalMint(other.here) : mintOf(w);
      /** @type {any[]} */
      var out = [];
      // a group none of whose pieces is left was spent by this phone since: nothing to settle
      var all0 = atRiskAll(), live0 = {};
      atRiskGroups().forEach(function (g) { live0[g.hash] = true; });
      /* Not the ones kept as a note of pieces that were redeemed (`taken`,
       * below): a refund for those can still arrive, for thirty days. */
      var kept = function (g) { return !!(g && g.taken === true && Date.now() - (Number(g.at) || 0) < 30 * 86400000); };
      var stale = Object.keys(all0).filter(function (h) {
        return !live0[h] && !kept(all0[h]) && canonicalMint((all0[h] || {}).mint || '') === here;
      });
      if (stale.length) {
        stale.forEach(function (h) { delete all0[h]; try { FoxyWallet.tag(h, { atRisk: false }); amendTx(h, { highRisk: false }); } catch (x) {} });
        save(K.atRisk, all0);
      }
      var groups = atRiskGroups().filter(function (g) { return canonicalMint(g.mint) === here; });
      return groups.reduce(function (chain, g) {
        return chain.then(function () {
          var cw = onCircuit(w, 'atrisk:' + g.hash);
          /* In the group's unit: its pieces are in that unit's pile, the swap
           * is made by that unit's wallet, and what is said of it is in that
           * unit (`sats` 0 for any other). */
          var gu = g.unit || 'sat';
          var inUnit = function (n) { return { sats: gu === 'sat' ? n : 0, unit: gu, amount: n }; };
          return statesOf(cw, g.pieces).then(function (states) {
            var spent = g.pieces.filter(function (pr, i) { return states[i] === 'SPENT'; });
            var live = g.pieces.filter(function (pr, i) { return states[i] === 'UNSPENT'; });
            if (spent.length + live.length !== g.pieces.length) return null;      // something pending: next time
            var forget = function () {
              var all = atRiskAll();
              delete all[g.hash];
              save(K.atRisk, all);
              try { FoxyWallet.tag(g.hash, { atRisk: false }); } catch (x) {}
            };
            /* Redeemed is not always stolen. A receiver that means to send
             * the payment back swaps these very pieces to make the refund,
             * and if the link went first that refund is a code on its
             * screen. So the record is kept, emptied, as a note of which
             * request it was: a refund locked to that request's key is still
             * known for what it is when it comes (`atRiskRefundOf`), and the
             * entry stops saying the payment was taken. */
            var entomb = function (took) {
              var all = atRiskAll();
              var was = all[g.hash] || {};
              all[g.hash] = { taken: true, req: was.req || g.req || '', mint: here, at: Date.now(), unit: gu, amount: took,
                              sats: gu === 'sat' ? took : 0, secrets: [], why: was.why || '' };
              save(K.atRisk, all);
              try { FoxyWallet.tag(g.hash, { atRisk: false }); } catch (x) {}
            };
            /** @type {any} */
            var takenRow = null;
            if (spent.length) {
              /* Redeemed after the refusal. Out of the pile, and the entry is
               * the payment it turned out to be. */
              var gone = {};
              spent.forEach(function (pr) { gone[pr.secret] = true; });
              setProofs(proofs(here, gu).filter(function (pr) { return !(pr && gone[pr.secret]); }), here, w, gu);
              var took = sumProofs(spent);
              /* Less a short refund that came for these pieces (`atRiskRefunded`, `afterRefusal`): what the receiver kept
               * is what they took less what they sent back, and the refund is in the pile already. */
              var back = Math.min(took, Math.max(0, Number(g.refund) || 0));
              try {
                /* And change it was owed is not coming. The entry went on
                 * saying `owed`, which the history card counts as money still
                 * out: a payment of 320 for 300, taken whole, read as 340 and
                 * the card said DOES NOT ADD UP by the 20 (tests/crossings.js
                 * 6, by the books). */
                var owedOn = (load(K.log, []) || []).some(function (e) {
                  return e && e.hash === g.hash && e.changeState === 'owed' && changeOfRecord(e) > 0;
                });
                amendTx(g.hash, amountFields(gu, took - back, Object.assign({ state: 'success', settled: true, highRisk: false, taken: true,
                                                memo: back ? 'ecash, refused and partly returned' : 'ecash, taken after a refusal' },
                                              back ? { refunded: true, refundedPart: back } : {},
                                              owedOn ? { changeState: 'never came' } : {})));
              } catch (x) {}
              console.warn('[foxy] ecash a phone refused has since been redeemed: ' + (gu === 'sat' ? took + ' sats' : moneyWords(took, gu)) + '; its entry says paid');
              takenRow = Object.assign({ state: 'taken', hash: g.hash, recovered: 0 }, inUnit(took), back ? { refund: back } : {});
              out.push(takenRow);
              if (!live.length) { entomb(took); return null; }
            }
            /* Unspent: swapped for fresh pieces, as a split of this phone's
             * own pile is, so a lost answer is restored by the same record
             * and no entry is written for money that never left. */
            var token = encodeToken(here, live, gu);
            return unitWalletOn(cw, gu).then(function (uw) {
            // room for what the swap writes, as every money operation begins (`roomFor`); refused, the pieces stay at risk and are asked about again
            roomFor('small');
            var guard = swapGuard(uw, 'split', { inputs: live, unit: gu });
            return guard.run('receive', function () { return uw.receive(token); }).then(function (fresh) {
              var old = {};
              live.forEach(function (pr) { old[pr.secret] = true; });
              setProofs(proofs(here, gu).filter(function (pr) { return !(pr && old[pr.secret]); }).concat(fresh || []), here, uw, gu);
              guard.done();
              var fee = Math.max(0, sumProofs(live) - sumProofs(fresh || []));
              // a fee in sats where it always went; one in another unit on a row of its own (`meltBackFee`)
              if (fee > 0) meltBackFee(here, gu, fee);
              if (spent.length) entomb(sumProofs(spent)); else forget();
              if (takenRow) takenRow.recovered = sumProofs(fresh || []);
              try { amendTx(g.hash, { highRisk: false, takenBack: true }); } catch (x) {}
              console.log('[foxy] ecash at risk is safe again: ' + (gu === 'sat' ? sumProofs(fresh || []) + ' sats' : moneyWords(sumProofs(fresh || []), gu))
                + ' swapped for pieces nobody has seen');
              if (!spent.length) out.push(Object.assign({ state: 'safe', hash: g.hash }, inUnit(sumProofs(fresh || []))));
            });
            });
          }).catch(function (e) {
            console.warn('[foxy] ecash at risk could not be settled yet:', FoxyWallet.reason ? FoxyWallet.reason(e) : (e && e.message));
          });
        });
      }, Promise.resolve()).then(function () { return out; });
    },

    /* Is the connected mint's Lightning node known yet? */
    mintNodeKnown: function () { return !!(mintUrl && mintNodeOf(mintUrl)); },

    /* The connected mint's node, asked for now when it is not known. Resolves
     * the node, or null when the mint cannot be asked. */
    learnThisMintNode: function () {
      var u = mintUrl, w = wallet;
      if (!u || !w) return Promise.resolve(null);
      var known = mintNodeOf(u);
      if (known) return Promise.resolve(known);
      if (!routeOpen()) return Promise.resolve(null);
      return askMintNode(u, w).then(null, function () { return null; });
    },

    /* Watch the token logged under `hash` until it is redeemed. opts.persist:
     * keep watching after its screen closes. Resolves nothing; false when there
     * is no token to watch. */
    watchTokenClaim: function (hash, opts) {
      var text = tokenTextFor(hash);
      var ys = text ? tokenYsOf(text) : null;
      var info = text ? FoxyWallet.tokenInfo(text) : null;
      if (!ys || !info || !info.mint) return false;
      var list = tokenWatches().filter(function (r) { return r.hash !== hash; });
      // in the token's own unit: a usd token's sats are null, its amount cents
      list.push({ hash: hash, mint: canonicalMint(info.mint), ys: ys, sats: Number(info.sats) || 0,
                  unit: unitOf(info.unit) || 'sat', amount: satsOf(info.amount) || 0,
                  persist: !!(opts && opts.persist), quick: !!(opts && opts.quick),
                  since: Date.now(), until: Date.now() + TOKEN_WATCH_MS });
      save(K.tokenWatch, list.slice(-10));
      return true;
    },

    /* Payments taken on trust while both phones were offline and not yet swapped
     * in: [{ id, sats, at }], newest first.
     *
     * This is money that is counted in the balance and that the payer can still
     * take back. It is the only kind of pending money in Foxy that somebody else
     * can make disappear, so the home screen rings red for it and history says so
     * on the row. Empty is the normal state.
     *
     * Local and synchronous, like `watchedTokens`: a render reads it. */
    trustedWaiting: function () {
      var all = unclaimed();
      /** @type {Array<{ id: string, sats: number, unit: string, amount: number, at: number, mint: string }>} */
      var out = [];
      Object.keys(all).forEach(function (id) {
        var one = all[id] || {};
        if (!one.trusted) return;
        // in the row's unit: `sats` is 0 on a dollar row, which `trustedWaitingSats` then never counts
        var ru = recordUnit(one);
        out.push({ id: id, sats: ru === 'sat' ? amountOfRecord(one) : 0, unit: ru, amount: amountOfRecord(one), at: Number(one.at) || 0, mint: canonicalMint(String(one.mint || '')) });
      });
      return out.sort(function (a, b) { return b.at - a.at; });
    },

    /* Everything arrived and not yet swapped in, in sats. Local and instant; the
     * balance already counts it. The app asks before running a claim on a route
     * coming back, so an empty list costs nothing. */
    // change set aside for over-payments and not yet gone, at this mint (`holdChange`); for the suites
    _changeLeavingSats: function () { return changeLeavingSats(mintUrl || ''); },

    // sats only: kept dollars are `keptIn('usd')`
    unclaimedSats: function (at) {
      return unclaimedSats(at);
    },

    /* What has arrived in `unit` and waits to be swapped in, in that unit:
     * the kept rows (`foxy.req.unclaimed`), at one mint or (with none named)
     * at the connected one. Local and at once; the balance counts it. */
    keptIn: function (unit, mint) {
      var at = mint ? canonicalMint(String(mint)) : canonicalMint(String(mintUrl || ''));
      return unclaimedIn(unit, at);
    },

    /* Money arriving: payments taken (PAID shown) whose swap at the mint has
     * not landed yet, in `unit`, at one mint or (none named) the connected
     * one. Counted in the balance, not in `keptIn`; local and at once. The
     * audit sets it aside, with the entries it belongs to (`arriving`). */
    /* Home's MONEY FOUND (Build 34): { sat, usd, unknown } this open will collect, at every mint, not yet landed
     * (`moneyFound`, 07-request-delivery.js). Local and at once. */
    moneyFound: function () { return moneyFound(); },
    arrivingIn: function (unit, mint) {
      var at = mint ? canonicalMint(String(mint)) : canonicalMint(String(mintUrl || ''));
      return arrivingIn(unit || 'sat', at);
    },
    /* How many payments wait whose pieces nothing here has proved (`unproved`), at one mint or (none named) the connected one: not
     * in the balance, and said on home as waiting to be checked, with no figure (the sender chose it). */
    unprovedWaiting: function (mint) {
      var at = mint ? canonicalMint(String(mint)) : canonicalMint(String(mintUrl || ''));
      return unprovedCount(at);
    },
    // the same, one row per payment: [{ id, hash, amount, unit, mint }]
    arriving: function (unit, mint) {
      var at = mint ? canonicalMint(String(mint)) : canonicalMint(String(mintUrl || ''));
      return arrivingList(unit || 'sat', at);
    },

    trustedWaitingSats: function () {
      return FoxyWallet.trustedWaiting().reduce(function (n, r) { return n + r.sats; }, 0);
    },

    watchedTokens: function () {
      return tokenWatches().map(function (r) {
        return { hash: r.hash, mint: r.mint, sats: r.sats, unit: recordUnit(r), amount: satsOf(r.amount != null ? r.amount : r.sats) || 0,
                 persist: !!r.persist, quick: !!r.quick, since: r.since || 0 };
      });
    },

    dropTokenWatch: function (hash) {
      var list = tokenWatches();
      var left = list.filter(function (r) { return r.hash !== hash; });
      if (left.length !== list.length) save(K.tokenWatch, left);
    },

    /* Has the watched token been redeemed? 'claimed', 'waiting', 'offline' when
     * it could not be asked because Tor is not up, or null when nothing watches
     * it. Its Ys only, on the token's own circuit, at whatever mint issued it;
     * no answer is 'waiting'. */
    tokenClaimState: function (hash) {
      var rec = tokenWatches().filter(function (r) { return r.hash === hash; })[0];
      if (!rec) return Promise.resolve(null);
      // 'offline': not asked, Tor is not up (just back from the background, say)
      if (!bridged() || !routeOpen()) return Promise.resolve('offline');
      /* In pieces the mint will take. This POSTs one Y per proof in the
       * token, and a big token has plenty — a mint advertising a small
       * max_array_length (NUT-06, which CDK 0.18 and Nutshell 0.21 began
       * sending) would refuse the whole request, and the watch would read
       * 'waiting' for ever on a token that had in fact been redeemed. Every
       * chunk rides the token's own circuit, as the single request did. */
      var cap = mintArrayCap(wallet);
      return inChunks(rec.ys, cap, function (part) {
        return FoxyWallet.nativeRequest({
          endpoint: rec.mint + '/v1/checkstate', method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          requestBody: { Ys: part }, foxyCircuit: circuitFor('token:' + hash),
        }).then(function (j) { return (j && j.states) || []; });
      }).then(function (states) {
        var spent = states.filter(function (st) { return st && String(st.state).toUpperCase() === 'SPENT'; }).length;
        return states.length === rec.ys.length && spent === rec.ys.length ? 'claimed' : 'waiting';
      }, function () { return 'waiting'; });
    },

    /* Clear the contact book. Contacts are just names this phone saved against
     * handles; nothing about the wallet changes. */
    clearContacts: function () {
      save('foxy.contacts', []);
      return true;
    },

    remember: function (handle, name) {
      var h = String(handle || '').trim().replace(/^lightning:/i, '');
      if (!h || FoxyWallet.classify(h) !== 'lnurl') return FoxyWallet.book();
      // a star given on this phone stays with the contact when it is written again (`starContact`)
      var starred = FoxyWallet.book().some(function (c) { return c && c.star === true && String(c.handle).toLowerCase() === h.toLowerCase(); });
      var list = FoxyWallet.book().filter(function (c) {
        return String(c.handle).toLowerCase() !== h.toLowerCase();
      });
      var row = /** @type {any} */ ({
        handle: h,
        name: name || (h.indexOf('@') > 0 ? h.split('@')[0] : 'LNURL'),
        at: Date.now(),
      });
      if (starred) row.star = true;
      list.unshift(row);
      list = capContacts(list);
      save('foxy.contacts', list);
      return list;
    },

    /* A contact starred or not (the keeper, 2026-11-24, PROTOTYPE): `star: true` on its record in this phone's
     * contact book, and nothing at all when it is not. Kept on this phone only; nothing that leaves the phone reads it.
     * Handles are matched without regard to case, as `remember` and `forgetContact` match them. Returns the book; throws
     * when the book could not be written. */
    starContact: function (handle, on) {
      var h = String(handle || '').toLowerCase();
      var book = FoxyWallet.book();
      /* Fifty favourites at most: they are kept over the book's fifty (`capContacts`), so a limit of their own. */
      var already = book.some(function (c) { return c && c.star === true && String(c.handle).toLowerCase() === h; });
      if (on && !already && book.filter(function (c) { return c && c.star === true; }).length >= 50) {
        var full = new Error('Up to 50 favorites');
        /** @type {any} */ (full).code = 'favorites-full';
        throw full;
      }
      var list = book.map(function (c) {
        if (!c || String(c.handle).toLowerCase() !== h) return c;
        var n = Object.assign({}, c);
        if (on) n.star = true; else delete n.star;
        return n;
      });
      // not written (the store full, or a newer one on disk): said, so the screen does not draw a star it did not keep
      if (save('foxy.contacts', list) === false) throw new Error('The contact could not be saved.');
      return list;
    },

    forgetContact: function (handle) {
      var h = String(handle || '').toLowerCase();
      var list = FoxyWallet.book().filter(function (c) {
        return String(c.handle).toLowerCase() !== h;
      });
      save('foxy.contacts', list);
      return list;
    },

    /* True only when a failure is known to have asked the mint nothing, so a
     * caller can tell "the mint said no" from "the request never left". The
     * counters have always needed this (00-header-and-mint-errors.js); the
     * receive screen needs it too, to stop spending its three tries on a
     * network that is still closed. */
    neverSent: function (err) {
      return neverSent(err);
    },

    reason: function (err) {
      /* A locked send the mint called spent, which could not be asked whether this send made it (04-lost-answers.js
       * `lockedUnasked`): it waits with its record, and may have gone. Not "Already claimed": a second try could pay twice. */
      if (err && err.foxyLockedUnasked) {
        return 'This payment may have gone through, and Foxy is checking with the mint. Check your history before trying again.';
      }
      var m = (err && (err.message || err.detail)) || 'Something went wrong.';
      if (/failed to fetch|networkerror|load failed/i.test(m)) {
        return 'Could not reach the mint. Check the address and your connection.';
      }
      /* cashu-ts's own refusal ("Not enough funds available to send: 5 available, 5 required plus up to 1 input
       * fee", and "... for swap"): its figures carry no unit, and in a dollar wallet they are cents, so they are not
       * shown. Foxy's own sentence for a short balance (`notEnoughWords`), without figures it cannot vouch for. */
      if (/not enough funds/i.test(m)) {
        console.warn('[foxy] cashu-ts refused for funds:', m);
        return 'Your balance isn\'t enough to cover the payment and its fee.';
      }
      if (/not enough ecash|insufficient|balance/i.test(m)) return m;
      if (/route|no path/i.test(m)) return "The mint couldn't find a path to that wallet.";
      if (/bolt ?11 from backend|could not fetch bolt/i.test(m)) {
        return 'That mint answers, but its lightning node will not issue an invoice ' +
               'right now, so there is nothing to pay. Nothing was spent. Try another ' +
               'mint, or switch without moving the balance.';
      }
      if (/dleq verification failed|dleq proof invalid/i.test(m)) {
        return 'The mint sent signatures that do not match the keys it publishes, so Foxy did not accept them.';
      }
      if (/p2pk|spend conditions/i.test(m)) {
        return 'That ecash is locked to somebody else\u2019s key, so this wallet cannot spend it.';
      }
      if (/already spent|token already/i.test(m)) {
        return 'Already claimed \u2014 somebody took this token.';
      }
      /* A quote the mint says has expired. Not anything else that has (a cashier code, an invoice): those keep their own
       * words, which say what ran out. */
      if (/quote.{0,12}expired|expired.{0,12}quote/i.test(m)) return 'That quote expired. Create a new one.';
      if (/quote is not on this device/i.test(m)) {
        return 'This payment was requested on another device, so only that one can claim it.';
      }
      // A routing failure comes back as the node's whole attempt log — the same
      // channel error repeated once per try. It is worth keeping, in the
      // console; it is not worth pouring down the screen.
      if (/temporary_channel_failure|no route|route not found|timed out after \d+ attempt|payment failed/i.test(m)) {
        console.warn('[foxy] routing failure in full:', m);
        return 'The two nodes could not find a lightning route between them. ' +
               'Nothing was spent \u2014 your balance is still at this mint. Try another mint.';
      }
      if (m.length > 220) {
        console.warn('[foxy] full error:', m);
        return m.slice(0, 200).replace(/\s+\S*$/, '') + '\u2026';
      }
      return m;
    },


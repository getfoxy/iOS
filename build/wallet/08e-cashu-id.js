  /* ---- the Ecash ID: a name another wallet pays, with no server ---------------
   *
   * docs/ECASH-ID.md is the whole of it. In short: the phone derives the ID key
   * and the delivery key from the seed at their own paths (Foxy/Keychain/CashuID.swift),
   * and MY ECASH ID shows their public halves, with the ID key's signature binding
   * them, as one string, `ecashid1…` (a string starting `foxyid1` is still taken). Another Foxy pastes or scans it and keeps it
   * in its contacts. To pay it, that Foxy locks the ecash to the ID by NUT-28
   * (pay-to-blinded-key), exactly as cashu-ts does with `blindKeys`: for each
   * piece a throwaway key e, E = e·G on the proof (`p2pk_e`), and every key of
   * the lock blinded by its slot,
   *
   *     rᵢ = SHA-256("Cashu_P2BK_v1" ‖ x(e·P) ‖ i),   P′ = P + rᵢ·G
   *
   * the ID at slot 0 and the payer's refund key at slot 1, with a locktime about
   * thirty days out. It gift-wraps the token over Nostr (NIP-17) to keys the
   * delivery key moves to each day (the drop boxes, below). The mint sees keys nobody has seen before, never the ID and never
   * the refund key, and nothing but this phone's seed opens them (d·E has the
   * same x as e·ID).
   *
   * The phone never answers a one-time key. With an e of its own a page could
   * take the ID key out of it (d = k − r₀), so the phone signs instead:
   * `cashuIdSign` gives NUT-11's signature for each piece whose lock key is the
   * ID blinded by that piece's E. The sender keeps the token, locked, in an
   * outbox until the mint says it is spent (collected) or the locktime has
   * passed, when the sender's own refund key brings it home. */

  var CID_PREFIX = 'ecashid1';
  /* The prefix of the strings made before the rename (TestFlight): still read, never made. The delivery message carries no ID string, only keys, so nothing on the wire changed. */
  var CID_PREFIX_OLD = 'foxyid1';
  /* Version 2: 1 + 33 + 32 bytes, the ID key's BIP-340 signature over
   * SHA-256("foxy-cashu-id-bind-v1" ‖ ID ‖ delivery key) (64), and four of
   * checksum: 179 characters of base64url. Version 1 (no signature) is refused
   * like any string that is not an ID: nothing in it said the delivery key was
   * the ID's own. */
  var CID_VERSION = 2;
  var CID_BYTES_V2 = 134;
  var CID_TEXT = /^(?:ecashid1|foxyid1)[A-Za-z0-9_-]{179}$/;
  var CID_BIND = 'foxy-cashu-id-bind-v1';
  var CID_HEX33 = /^0[23][0-9a-f]{64}$/;
  var CID_HEX32 = /^[0-9a-f]{64}$/;
  var CID_SIG = /^[0-9a-f]{128}$/;
  /* The suites' switches (`_cashuIdLockS`, `_cashuIdRetryMs` and the arithmetic
   * with a fixed key) are honoured only on a page a test loaded and marked as
   * it did (tests/harness.js, `__foxyTestHooks`), read once as the wallet loads.
   * A page in the app never has it, so nothing set later can shorten a lock. */
  var CID_TESTS = !!(typeof window !== 'undefined' && window.__foxyTestHooks === true);
  /* How long a payment waits for its contact: past it, the payer's refund key can
   * take it back, and does (`cidWatch`). The locktime is the day thirty days on,
   * at a random second of it (`cidLocktime`), so it does not say to the second
   * when the payment was made. The receiver takes nothing that falls within a
   * day (`LOCKTIME_MARGIN_S`). */
  var CID_LOCK_S = 30 * 24 * 60 * 60;
  var CID_DAY_S = 24 * 60 * 60;
  // the most one delivery may be, in text and in pieces, before anything is read out of it
  var CID_BODY_MAX = 64 * 1024;
  var CID_PROOFS_MAX = 100;
  var CID_NOTE_MAX = 140;
  var CID_NAME_MAX = 40;
  var CID_SEEN_MAX = 4000;
  /* What is kept of deliveries at a mint this phone uses that cannot be taken yet
   * (no route, the mint's keys to fetch), and only while their locktime is more
   * than a day out: a kept row goes a day before it, when its payer could take
   * the money back. */
  var CID_INBOX_MAX = 50;
  var CID_INBOX_BYTES = 1024 * 1024;
  // of those, the rows paid to the ID key itself (`cidInboxKeep`'s `bare`)
  var CID_BARE_INBOX_MAX = 10;
  /* And ANY WALLET payments kept to be read again (`cidPoolTake`): ten at most, so forged ones posted to its published key cannot
   * fill the inbox blinded deliveries wait in (review C, B4-H10). */
  var CID_POOL_INBOX_MAX = 10;
  var CID_BARE_INBOX_BYTES = 256 * 1024;
  /* A delivery kept before any check by the mint's keys (`unchecked`: they could not be had): anybody who knows the ID can post one
   * shaped like money, with a locktime of their choosing, at a listed mint that does not answer. Kept a month at most, as a payment
   * to the ID key itself is, and no more than CID_INBOX_UNCHECKED_MAX of them hold Seed Replace (outside red team 2, RT-JS3). */
  var CID_UNCHECKED_KEEP_S = 30 * CID_DAY_S;
  var CID_INBOX_UNCHECKED_MAX = 5;
  /* Deliveries at a mint this phone does not use are the receiver's to decide
   * (`cidForeign`): brought home, kept there, or sent back. At most five such
   * deliveries an hour make this phone ask a mint it does not use anything, the
   * count kept in storage so a restart does not reset it (`K.cidForeign`). What
   * waits for an answer, or is smaller than its crossing's fee, waits
   * (`K.cidOffers`), unasked again: at most ten, the oldest dropped, a quarter
   * of a megabyte in all. Of those, one written down as it came, unchecked by
   * any mint (`unchecked`: no answer given or remembered for its mint), is one
   * of at most three, with five such an hour of their own
   * (`CID_FOREIGN_UNCHECKED`): past either a new one is refused (the relays
   * still hold it), and it never pushes a checked one off the list nor counts
   * against the five that ask a mint. */
  var CID_OFFERS_MAX = 10;
  var CID_OFFERS_UNCHECKED = 3;
  var CID_OFFERS_BYTES = 256 * 1024;
  var CID_OFFER_RATE = 5;
  var CID_OFFER_RATE_MS = 60 * 60 * 1000;
  var CID_FOREIGN_UNCHECKED = 'foxy.cid.foreign.unchecked';
  /* A copy of each payment to a contact goes to this phone's own recovery key
   * (m/129373'/20'/3'/0'/0') once a relay has taken the payment, between one and
   * thirty minutes later at a random second (`cidCopyDelay`), so the relays do not
   * see the two in the same second. A restore from the words listens on that key
   * for a week (`CID_RECOVER_MS`), back the same thirty-two days, and rebuilds the
   * outbox from the copies (`cidCopyArrived`). */
  var CID_COPY_MIN_MS = 60 * 1000;
  var CID_COPY_MAX_MS = 30 * 60 * 1000;
  var CID_RECOVER = 'foxy.cid.recover';
  var CID_RECOVER_MS = 7 * 24 * 60 * 60 * 1000;
  /* A mint of this phone's whose keys could not be fetched is asked again no
   * sooner than a minute after, then two, four… and never more than once an hour. */
  var CID_BACKOFF_MIN_MS = 60 * 1000;
  var CID_BACKOFF_MAX_MS = 60 * 60 * 1000;
  /* A delivery the relays took is sent again once a day until the mint says it
   * is spent or its locktime has passed: a relay that drops it costs a day. */
  var CID_RESEND_MS = 24 * 60 * 60 * 1000;
  var CID_RETRY_MS = 60000;
  var CID_TRIES_FAST = 30;
  var CID_RETRY_SLOW = 15;
  /* The relays are asked for wraps from thirty-two days back: a payment waits
   * thirty for its receiver, and NIP-59 backdates a wrap up to two. The phone
   * reads them page by page (FoxyBridge+CashuID.swift). */
  var CID_SINCE_S = 32 * 24 * 60 * 60;
  /* A listen this recent is not opened again by a connect's catch-up or by the route coming up (`cidListenNow`,
   * `ifClosed`): what was kept is taken from the inbox that is open. Every open closes the one before and asks the
   * relays for the whole window again, which left a phone deaf for two seconds on every return and read each of the
   * month's payments once more. A return from the background always opens it again: the phone closed it. */
  var CID_FRESH_MS = 60 * 1000;
  /* Deliveries read while the wallet is still the one built from storage, held in memory until the mint is connected
   * for real (`cidHoldEarly`): at most this many, and this much. The relays hold every one of them. */
  var CID_EARLY_MAX = 20;
  var CID_EARLY_BYTES = 512 * 1024;
  /* The most pieces one payment's throwaway keys are made for: more than any
   * split of an amount, with a retried swap's second set. */
  var CID_PIECES_MAX = 256;
  /* The drop boxes (CashuID.swift `dropTweak`, docs/ECASH-ID.md "The drop boxes"). A payment is wrapped to one of
   * the sixteen keys the ID's delivery key moves to on the UTC day it is posted, picked at random, and once more, a
   * few seconds later (`cidAheadDelay`), to one of the next day's: so the receiver asks only for the day's keys and
   * for the days it was away, never the same key on two days, and never the delivery key itself. The phone keeps the
   * last UTC day a listen finished (`CID_HEARD`), and each ANY WALLET request it showed (`CID_ANY_KEYS`: the id, when
   * it was made and the day it was last asked for), each listened for a year: at every listen in its first day, once
   * a UTC day in its first month, once a week after. Day numbers and ids, no key. */
  var CID_DROP_TAG = 'foxy-cashu-id-drop-v1';
  var CID_ANY_TAG = 'foxy-cashu-id-any-v1';
  var CID_SLOTS = 16;
  var CID_DAY_MS = 24 * 60 * 60 * 1000;
  var CID_HEARD = 'foxy.cid.heard';
  var CID_ANY_KEYS = 'foxy.cid.any';
  var CID_WINDOW_DAYS = 32;
  var CID_ANY_KEEP_MS = 365 * CID_DAY_MS;
  var CID_ANY_FRESH_MS = CID_DAY_MS;
  var CID_ANY_DAILY_MS = 30 * CID_DAY_MS;
  var CID_ANY_WEEK_DAYS = 7;
  // the most codes kept (FoxyBridge+CashuID.swift `cashuIdMostAny`): one more drops the oldest
  var CID_ANY_MOST = 960;
  /* A wrap's envelope carries a random run of filler (`pad`) a NIP-44 bucket or more long, fresh for every wrap: a
   * payment's two wraps and its daily resends do not always land in the same size bucket (docs/ECASH-ID.md, Posting). */
  var CID_PAD_MIN = 256;
  // the most a Nostr send may carry (FoxyBridge+Delivery.swift: half of NIP-44's longest message), filler included
  var CID_SEND_MAX = 32767;

  /* ---- the string ---- */

  function cidB64(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function cidUnB64(text) {
    var t = String(text || '').replace(/-/g, '+').replace(/_/g, '/');
    while (t.length % 4) t += '=';
    var bin = atob(t);
    var out = [];
    for (var i = 0; i < bin.length; i++) out.push(bin.charCodeAt(i));
    return out;
  }

  function cidHexBytes(hex) { return Array.prototype.slice.call(bytesOfHex(hex)); }
  function cidUtf8(text) { return Array.prototype.slice.call(new TextEncoder().encode(String(text))); }

  /* What the ID key signs once to bind its delivery key: SHA-256(prefix ‖ ID ‖ delivery key), hex. */
  function cidBindDigest(idHex, nostrHex) {
    return hexOf(sha256(cidUtf8(CID_BIND).concat(cidHexBytes(idHex), cidHexBytes(nostrHex))));
  }

  function cidBound(idHex, nostrHex, sigHex) {
    try { return window.CashuTS.schnorrVerifyDigest(String(sigHex), cidBindDigest(idHex, nostrHex), String(idHex)) === true; }
    catch (e) { return false; }
  }

  /* The ID string for an ID key, a delivery key and the ID key's signature
   * binding them, all lowercase hex: version 2. With no signature the suites'
   * version 1, which `cidRead` refuses. */
  function cidEncode(idHex, nostrHex, sigHex) {
    var sig = sigHex && CID_SIG.test(String(sigHex)) ? cidHexBytes(sigHex) : null;
    var body = [sig ? 2 : 1].concat(cidHexBytes(idHex), cidHexBytes(nostrHex), sig || []);
    return CID_PREFIX + cidB64(body.concat(sha256(body).slice(0, 4)));
  }

  /* (outside audit 2, M1) An Ecash ID's fingerprint, as a person compares two: 12 base64url characters (72 bits) of
   * SHA-256 over a tag and the ID key, said in three groups of four ("k3Xq 9aB2 Lm0p"). It was the string's last six
   * characters, of which 34 bits could be chosen: a forged ID with the same six took minutes on rented hardware. 72 bits
   * of a hash cannot be ground. From the ID key, not the whole string, so a contact's fingerprint stays the same when its
   * delivery key is signed anew. `textOrId`: an ID string (checksum read, its signature not: that is `cidRead`'s), or
   * the ID key's hex. '' for neither. */
  var CID_PRINT_TAG = 'foxy-ecash-id-print-v1';
  var cidPrintCache = /** @type {Object<string, string>} */ ({});
  var cidPrintCount = 0;
  function cidPrintOf(textOrId) {
    var t = String(textOrId || '').replace(/\s+/g, '');
    if (Object.prototype.hasOwnProperty.call(cidPrintCache, t)) return cidPrintCache[t];
    var id = '';
    if (CID_HEX33.test(t.toLowerCase())) id = t.toLowerCase();
    else if (CID_TEXT.test(t)) {
      try {
        var bytes = cidUnB64(t.slice(t.indexOf('1') + 1));
        if (bytes.length === CID_BYTES_V2) {
          var body = bytes.slice(0, bytes.length - 4);
          var sum = sha256(body).slice(0, 4);
          var same = true;
          for (var i = 0; i < 4; i++) if (sum[i] !== bytes[bytes.length - 4 + i]) same = false;
          if (same) id = hexOf(body.slice(1, 34));
        }
      } catch (e) { id = ''; }
    }
    if (!CID_HEX33.test(id)) return '';
    var p = cidB64(sha256(cidUtf8(CID_PRINT_TAG).concat(cidHexBytes(id))).slice(0, 9));
    var shown = p.slice(0, 4) + ' ' + p.slice(4, 8) + ' ' + p.slice(8, 12);
    // a contacts list is drawn often: each worked out once a page load (at most a few hundred)
    if (cidPrintCount < 500) { cidPrintCache[t] = shown; cidPrintCount += 1; }
    return shown;
  }

  /* Whether `text` is shaped like an ID string at all, before its checksum is
   * read: what `classify` calls 'cashuid', so a mistyped one is refused as an
   * ID and not as "not a payment". */
  function cidShape(text) {
    return CID_TEXT.test(String(text || '').trim());
  }

  /* { id, nostr, sig, version } from an ID string, or { why } in words. Never throws. */
  function cidRead(text) {
    var bad = { why: 'That is not an Ecash ID.' };
    var t = String(text || '').trim();
    if (!CID_TEXT.test(t)) return bad;
    var bytes;
    try { bytes = cidUnB64(t.slice(t.indexOf('1') + 1)); } catch (e) { return bad; }
    if (bytes.length !== CID_BYTES_V2) return bad;
    var body = bytes.slice(0, bytes.length - 4);
    var sum = sha256(body).slice(0, 4);
    for (var i = 0; i < 4; i++) if (sum[i] !== bytes[bytes.length - 4 + i]) return bad;
    if (body[0] > CID_VERSION) return { why: 'That Ecash ID is from a newer Foxy. Update Foxy and try again.' };
    if (body[0] !== 2) return bad;
    var id = hexOf(body.slice(1, 34));
    var nostr = hexOf(body.slice(34, 66));
    var sig = hexOf(body.slice(66, 130));
    // both keys points on the curve: a payment to one that is not could never be opened
    try {
      var CT = window.CashuTS;
      CT.pointFromHex(id);
      CT.pointFromHex('02' + nostr);
    } catch (e) { return bad; }
    if (!CID_HEX33.test(id) || !CID_HEX32.test(nostr)) return bad;
    // the ID key itself said this delivery key is its own
    if (!cidBound(id, nostr, sig)) return bad;
    return { id: id, nostr: nostr, sig: sig, version: body[0] };
  }

  /* ---- this phone's own ---- */

  // each ID's public keys from the phone, by index, once a page load and again after the seed changes (`clearNativeSecrets`)
  var cidMineCache = /** @type {Object<string, any>} */ ({});
  // the recovery key's x-only public half, from the same answer: the copies go to it and it is said nowhere else
  var cidRecoveryKey = '';

  function cidForget() { cidMineCache = {}; cidRecoveryKey = ''; }

  /* ID `index`'s keys (0 when none is named: the one ID of every build before there were several): { id, nostr, sig,
   * text, index }. The phone answers the public keys of any index; the private halves never leave it. */
  function cidMine(index) {
    var k = cidIndexOf(index);
    if (cidMineCache[k]) return cidMineCache[k];
    var ask = k ? { index: k } : {};
    var run = nativeJson('cashuIdPublic', ask, 60000).then(function (j) {
      var id = String((j && j.id) || '').toLowerCase();
      var nostr = String((j && j.nostr) || '').toLowerCase();
      var sig = String((j && j.sig) || '').toLowerCase();
      var recovery = String((j && j.recovery) || '').toLowerCase();
      if (!CID_HEX33.test(id) || !CID_HEX32.test(nostr)) throw new Error('the phone’s Ecash ID was not a pair of keys');
      if (!CID_SIG.test(sig) || !cidBound(id, nostr, sig)) throw new Error('the phone’s Ecash ID did not come with its own signature');
      // the recovery key goes nowhere but the copies' address (`cidCopyAll`): not on what the screens are given
      cidRecoveryKey = CID_HEX32.test(recovery) && recovery !== nostr ? recovery : '';
      return { id: id, nostr: nostr, sig: sig, text: cidEncode(id, nostr, sig), index: k };
    });
    cidMineCache[k] = run;
    run.then(null, function () { if (cidMineCache[k] === run) delete cidMineCache[k]; });
    return run;
  }

  // an index as the phone takes one: a whole number from 0 below 2^31, and 0 for anything else
  function cidIndexOf(v) {
    var n = Number(v);
    return Number.isInteger(n) && n >= 0 && n < CID_INDEX_LIMIT ? n : 0;
  }

  /* Whether this phone's ID is in use: MY ECASH ID was shown on it, or its
   * words were restored (`cidRestored`). Until then it does not listen, and it
   * names itself to nobody it pays (`cidBody`). */
  var CID_SHOWN = 'foxy.cid.shown';

  function cidInUse() {
    try { return !!FoxyStore.getItem(CID_SHOWN); } catch (e) { return false; }
  }

  function cidMarkInUse() {
    try { if (!FoxyStore.getItem(CID_SHOWN)) FoxyStore.setItem(CID_SHOWN, String(Date.now())); } catch (e) {}
  }

  /* Words restored (`adoptCandidate`): the ID they give may be in somebody's
   * contacts, with money on its way, so this phone listens for it from now on
   * without MY ECASH ID being opened, and derives it at once. */
  function cidRestored() {
    cidForget();
    cidMarkInUse();
    /* And what this phone heard under the seed it had: the last day a listen finished, and the ANY WALLET codes it
     * showed. Kept, the restored words' ID was asked only from that day on, and the old seed's codes were listened for
     * under the new one's keys (red team 2026-11-22, EID-S1). These two alone: nothing about money is touched. */
    cidHeardOwed = [];
    try { FoxyStore.removeItem(CID_HEARD); FoxyStore.removeItem(CID_ANY_KEYS); }
    catch (e) { console.warn('[foxy] ecash id: what the last seed heard could not be let go:', (e && e.message) || e); }
    /* The IDs the words give, a thousand deep: this phone's rows may be another seed's, so they go, and the names come
     * back from the list copy (`cidIdsCopyOne`) while a relay holds one. The next visit shows ID 1000 or later. */
    try {
      var was = cidIdsLoad();
      cidIdsSave({ v: 1, next: Math.max(was.next, CID_RESTORE_DEPTH), rd: cidDay(), rows: {}, copyAt: 0, copiedAt: 0 });
    } catch (e) { console.warn('[foxy] ecash id: the restored IDs could not be noted:', (e && e.message) || e); }
    // and for a week it reads back the copies of what this seed paid and nobody has collected (`cidCopyArrived`)
    try { mustSave(CID_RECOVER, Date.now()); } catch (e) { console.warn('[foxy] ecash id: the restore could not be noted for the copies:', (e && e.message) || e); }
    cidMine().then(function () { return cidListenNow(); }).then(null, function (e) {
      console.warn('[foxy] ecash id: the restored seed’s ID was not read yet:', (e && e.message) || e);
    });
  }

  /* ---- several IDs: the counter, the rows, the list ----------------------------------------------------------------
   *
   * Every visit to MY ECASH ID shows the next fresh ID from the same words (docs/ECASH-ID.md, "Several IDs"). The phone
   * keeps, in `foxy.cid.ids`:
   *
   *   next    the index the next visit shows; every index below it is listened to for as long as the words last
   *   rd      the UTC day of a restore from the words (0 when none), from which a thousand dormant IDs are spread
   *   rows    by index: n the name the keeper gave, c when this phone made it (the visit that first showed it), s when it
   *           was last shown, p when it was last paid, w the ID of the contact who proved paying it in a payment taken,
   *           h the last UTC day a listen on it finished, i its ID key (public, 66 hex), nt when the list copy its name
   *           came from was made (a name read back after a restore)
   *   copyAt, copiedAt   the clock of every copy to the recovery key (`cidClockAt`): its next moment, and when copies
   *           last went
   *
   * Index 0 is the one ID of every build before there were several. A phone that showed it starts at next = 1. */
  var CID_IDS = 'foxy.cid.ids';
  var CID_INDEX_LIMIT = 2147483648;
  // up to this many IDs, every one is asked at every listen
  var CID_ALL_UPTO = 50;
  var CID_HOT_MS = 7 * 24 * 60 * 60 * 1000;
  var CID_QUIET_MS = 30 * 24 * 60 * 60 * 1000;
  var CID_DORMANT_DAYS = 7;
  // a restored phone listens on the first thousand indexes, and its next visit shows the thousandth
  var CID_RESTORE_DEPTH = 1000;
  // the most (index, day) pairs one listen carries (CashuID.swift `mostPairs`); the IDs that can wait are left for the next
  var CID_PAIRS_MOST = 6144;
  // the list copy: at most this many IDs named in it, the newest first
  var CID_LIST_MOST = 200;
  var CID_LIST_TYPE = 'foxy-cashu-ids';

  function cidIdsLoad() {
    var raw = load(CID_IDS, null);
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && Number.isInteger(raw.next) && raw.next >= 0) {
      var rows = raw.rows && typeof raw.rows === 'object' && !Array.isArray(raw.rows) ? raw.rows : {};
      return { v: 1, next: Math.min(raw.next, CID_INDEX_LIMIT), rd: Math.floor(Number(raw.rd)) || 0, rows: rows,
               copyAt: Number(raw.copyAt) || 0, copiedAt: Number(raw.copiedAt) || 0, copyTries: Number(raw.copyTries) || 0 };
    }
    // before there were several: ID 0, shown or not, and its last finished day
    var shown = 0;
    try { shown = Number(FoxyStore.getItem(CID_SHOWN)) || 0; } catch (e) { shown = 0; }
    var st = { v: 1, next: shown ? 1 : 0, rd: 0, rows: /** @type {Object<string, any>} */ ({}), copyAt: 0, copiedAt: 0, copyTries: 0 };
    if (shown) st.rows[0] = { s: shown };
    return st;
  }

  // written with `mustSave`: it throws when storage will not take it, and the caller decides what that means
  function cidIdsSave(st) { mustSave(CID_IDS, st); }

  function cidRow(st, k) { var r = st.rows[k]; return r && typeof r === 'object' ? r : {}; }

  /* The ID a visit shows again: the last one this phone made (`next - 1`, with a row saying it was made or shown here),
   * while nothing has been paid to it (no `p`, and no receive in HISTORY names it) and it has no name. The keeper,
   * 2026-11-27: "Don't generate a new one until a payment has been received." A named one (`n`) was given to someone:
   * shown to the next person, their payments would be filed under that name, the two could link themselves, and the name
   * would be on MY ECASH ID outside the lock (review of b5/ui-ecash-id, MEDIUM). -1, and only -1, when a new one is due
   * (the caller asks `>= 0`): none made yet, the last one paid or named, or a restore that left no row for it (an index
   * the lost phone may have given out is never shown again here). */
  function cidUnpaidLast(st) {
    var k = st.next - 1;
    if (k < 0) return -1;
    var r = cidRow(st, k);
    if (!(r.c || r.s) || r.p || r.n) return -1;
    var got = {};
    try { got = cidReceived(); } catch (e) { got = {}; }
    return (got[k] && got[k].length) ? -1 : k;
  }

  /* A visit (MY ECASH ID opened from home or the menu): the last ID again while nothing has been paid to it
   * (`cidUnpaidLast`: it is shown again, hot for a week, no counter moves), else the next index, written down before it
   * is shown, so an ID on a screen is never one this phone forgot. { index, fresh, again }. Storage refusing it, no new
   * ID: the last one written is shown again, and the log says so; with none, it throws. */
  function cidVisit() {
    var st = cidIdsLoad();
    var same = cidUnpaidLast(st);
    if (same >= 0) {
      cidShownAgain(same, '');
      cidMarkInUse();
      console.log('[foxy] ecash id: Ecash ID ' + same + ' shown again, nothing paid to it yet');
      return { index: same, fresh: true, again: true };
    }
    var k = st.next;
    if (k >= CID_INDEX_LIMIT) throw new Error('This phone has shown every Ecash ID its words give.');
    var nx = JSON.parse(JSON.stringify(st));
    nx.next = k + 1;
    // when it was made goes in the same write as the counter, before the ID is drawn (MY IDS lists it by that)
    var made = Date.now();
    nx.rows[k] = Object.assign({}, cidRow(st, k), { s: made, c: made });
    try { cidIdsSave(nx); } catch (e) {
      var last = -1;
      Object.keys(st.rows).forEach(function (x) { var n = Number(x); if (n < st.next && cidRow(st, n).s && n > last) last = n; });
      if (last < 0 && st.next > 0) last = st.next - 1;
      if (last < 0) throw new Error('This phone could not note a new Ecash ID: its storage would not take it.');
      console.warn('[foxy] ecash id: the counter could not be written; showing Ecash ID ' + last + ' again');
      return { index: last, fresh: false };
    }
    // shown: in use from now on (listened for, and named to the contacts it pays)
    cidMarkInUse();
    newLookDrop();
    console.log('[foxy] ecash id: Ecash ID ' + k + ' shown, a new one');
    return { index: k, fresh: true };
  }

  /* An ID shown again (a listed one reopened): it is hot for a week, and no counter moves. Its ID key is noted, so a
   * pasted copy of it is known as this phone's own. */
  function cidShownAgain(k, idHex) {
    try {
      var st = cidIdsLoad();
      if (k >= st.next) return;
      var r = Object.assign({}, cidRow(st, k), { s: Date.now() });
      if (CID_HEX33.test(String(idHex || ''))) r.i = String(idHex);
      st.rows[k] = r;
      save(CID_IDS, st);
    } catch (e) {}
    // (outside audit #2 H10) SOMETHING NEW's look lets go of the next day's REQs, made for the IDs before this showing
    newLookDrop();
  }

  // the ID key of a shown ID, noted beside its row (`cashuIdCheck` knows a pasted one as this phone's own)
  function cidNoteKey(k, idHex) {
    try {
      var st = cidIdsLoad();
      if (k >= st.next || !CID_HEX33.test(String(idHex || '')) || cidRow(st, k).i === idHex) return;
      st.rows[k] = Object.assign({}, cidRow(st, k), { i: String(idHex) });
      save(CID_IDS, st);
    } catch (e) {}
  }

  /* Whether an ID key is one of this phone's: ID 0, one it showed here, or, after a restore from the words, one of the
   * thousand the words may have shown on another phone. Those have no row with a key until one is heard, and an own ID
   * read as somebody else's (red team 2026-11-22, M9.2). Each is asked of the phone in turn, a batch at a time, until one
   * matches; a match is noted on its row (`cidNoteKey`), so it is asked once, and the answers stay in memory for the
   * launch (`cidMine`), so the walk is paid once. */
  var CID_OWN_BATCH = 25;
  function cidIsOwn(idHex) {
    var id = String(idHex || '').toLowerCase();
    if (!CID_HEX33.test(id)) return Promise.resolve(false);
    var st = cidIdsLoad();
    if (Object.keys(st.rows).some(function (x) { return cidRow(st, x).i === id; })) return Promise.resolve(true);
    return cidMine(0).then(function (m) { return m.id === id; }, function () { return false; }).then(function (zero) {
      if (zero) return true;
      if (!(st.rd > 0)) return false;
      var upto = Math.min(st.next, CID_RESTORE_DEPTH);
      var from = 1;
      var step = function () {
        if (from >= upto) return false;
        var batch = [];
        for (var k = from; k < Math.min(upto, from + CID_OWN_BATCH); k++) {
          (function (k) {
            batch.push(cidMine(k).then(function (m) { return m && m.id === id ? k : -1; }, function () { return -1; }));
          }(k));
        }
        from += CID_OWN_BATCH;
        return Promise.all(batch).then(function (hits) {
          var hit = hits.filter(function (k) { return k > 0; })[0];
          if (hit) { cidNoteKey(hit, id); return true; }
          return step();
        });
      };
      return step();
    });
  }

  /* The name the keeper gave ID k (KEEP, RENAME): at most forty characters. Named, it is in the list. */
  function cidName(k, name) {
    var clean = cidCleanName(name);
    if (!clean) throw new Error('Give it a name first.');
    var st = cidIdsLoad();
    var i = cidIndexOf(k);
    if (i >= st.next) throw new Error('That Ecash ID has not been shown on this phone.');
    var named = Object.assign({}, cidRow(st, i), { n: clean });
    // given on this phone: no list copy read back replaces it
    delete named.nt;
    st.rows[i] = named;
    cidIdsSave(st);
    return clean;
  }

  /* A delivery heard on ID k that was money shaped (taken, kept for later, or waiting for the keeper's answer): ID k is
   * paid now (hot for a week, and in the list). Only one this phone took in (`taken`, `there`, `away`) notes the
   * contact who proved paying it (`w`), for MY IDS; nothing this phone sends is chosen by it. */
  function cidPaid(k, fromId, taken) {
    try {
      var st = cidIdsLoad();
      var i = cidIndexOf(k);
      if (i >= st.next && i !== 0) return;
      if (i >= st.next) st.next = i + 1;
      var r = Object.assign({}, cidRow(st, i), { p: Date.now() });
      if (taken && CID_HEX33.test(String(fromId || ''))) r.w = String(fromId);
      st.rows[i] = r;
      save(CID_IDS, st);
    } catch (e) {}
  }

  // a name as two names are compared: no case, single spaces; '' for none and for the words a row with no name says
  function cidNameKey(name) {
    var n = cidCleanName(name).toLowerCase();
    return /^(an? )?(ecash|foxy|cashu) id( \d+)?$/.test(n) ? '' : n;
  }

  /* Which of this phone's IDs a payment to a contact names, or -1 for none. The same ID named to several people would let
   * them compare notes and tie together whom this phone pays, so a payment names an ID only where the keeper named one
   * for that contact: the ID given that contact's name (NAME THIS ID), compared with no case, one ID of that name and one
   * contact. Anything else names no ID: no `from` and no tag, and its receiver reads it as from an Ecash ID. */
  function cidPayAs(contactId) {
    var c = cidContactOf(contactId);
    var want = c ? cidNameKey(c.name) : '';
    if (!want) return -1;
    if (cidContactsNow().filter(function (x) { return cidNameKey(x.name) === want; }).length !== 1) return -1;
    var st = cidIdsLoad();
    var hits = Object.keys(st.rows).map(Number).filter(function (n) {
      return Number.isInteger(n) && n < st.next && cidNameKey(cidRow(st, n).n) === want;
    });
    return hits.length === 1 ? hits[0] : -1;
  }

  /* MY IDS: every ID made on this phone, newest first. { index, name, named, created, paid, shown, from }: `name` the
   * keeper's or "Ecash ID 7", `created` when the visit that first showed it wrote it down (0 where that is not on file:
   * ID 0 shown before there were several, and every index a restore learned of), `from` the contact who proved paying it.
   * Listed: ID 0 once this phone has one, every index with a row (made, shown, named or paid here, or named by the list
   * copy a restore read back), and every index a receive in HISTORY names (`cidRowIx`). A restored phone cannot list
   * an ID of the lost phone's that was never paid and never named: nothing on file says it was ever shown. */
  function cidListed() {
    var st = cidIdsLoad();
    var seen = Object.create(null);
    var take = function (n) { if (Number.isInteger(n) && n >= 0 && n < st.next) seen[n] = true; };
    if (st.next > 0) take(0);
    Object.keys(st.rows).forEach(function (x) {
      var r = cidRow(st, x);
      if (r.c || r.s || r.n || r.p) take(Number(x));
    });
    Object.keys(cidReceived()).forEach(function (x) { take(Number(x)); });
    return Object.keys(seen).map(Number).sort(function (a, b) { return b - a; }).map(function (n) {
      var r = cidRow(st, n);
      var c = r.w ? cidContactOf(r.w) : null;
      return { index: n, name: r.n || 'Ecash ID ' + n, named: !!r.n, created: Number(r.c) || 0, paid: Number(r.p) || 0,
               shown: Number(r.s) || 0, from: c ? String(c.name || '') : '' };
    });
  }

  /* The ID a HISTORY row was received on, or -1 for a row that is not a receive to one of this phone's IDs. The one rule
   * MY IDS counts by and an ID's own HISTORY shows by, so the two never disagree. A receive taken in by an ID (`cidTakeIn`,
   * `cidBare`) names its index (`cidIx`); one filed before there were several names none and was ID 0's, the only one
   * there was. Not counted: anything not settled or failed, a payment out, the ANY WALLET requests (`cid: 'any'`), money
   * that came back (`'back'`), and the leg of a payment brought home that landed at home (`cidHome`; before this build
   * its words "came home from" are what mark it), since its row at the other mint is the one that came to the ID. */
  function cidRowIx(e) {
    if (!e || typeof e !== 'object' || e.dir !== 'in' || e.settled !== true || e.state === 'failed') return -1;
    if (e.cid !== 'in' && e.cid !== 'bare') return -1;
    if (e.cidHome) return -1;
    if (Object.prototype.hasOwnProperty.call(e, 'cidIx')) {
      var k = e.cidIx;
      return Number.isInteger(k) && k >= 0 && k < CID_INDEX_LIMIT ? k : -1;
    }
    if (/, came home from /.test(String(e.memo || ''))) return -1;
    return 0;
  }

  // HISTORY's receives by the ID they came to: { index: [entry, …] }, newest first, as HISTORY keeps them
  function cidReceived() {
    var out = /** @type {Object<string, Array<any>>} */ ({});
    var list = load(K.log, []);
    (Array.isArray(list) ? list : []).forEach(function (e) {
      var k = cidRowIx(e);
      if (k < 0) return;
      (out[k] = out[k] || []).push(e);
    });
    return out;
  }

  /* ---- several IDs: which are asked at a listen ----
   *
   * Up to fifty IDs, every one at every listen. Above that, ID 0 and every hot one (paid or shown in the last week) at
   * every listen, a quiet one (in the last thirty days) once a UTC day, a dormant one once a week; one never heard,
   * after a restore, from the restore's day plus its index modulo seven, so a thousand spread over the first week.
   * Each ID is asked for its own days: from the day after its last finished listen (`h`) to today, the whole window
   * when it has none. Nothing ever takes an ID out of the weekly turn. */
  function cidIdsClass(st, k, now) {
    if (k === 0) return 'zero';
    if (st.next <= CID_ALL_UPTO) return 'all';
    var r = cidRow(st, k);
    var act = Math.max(Number(r.p) || 0, Number(r.s) || 0);
    if (act && now - act < CID_HOT_MS) return 'hot';
    if (act && now - act < CID_QUIET_MS) return 'quiet';
    return 'dormant';
  }

  function cidIdsDue(st, k, cls, today, all) {
    if (all || cls === 'zero' || cls === 'all' || cls === 'hot') return true;
    var h = cidIdsH(st, k);
    if (cls === 'quiet') return h < today;
    if (!h) return today >= (st.rd || 0) + (k % CID_DORMANT_DAYS);
    return today - h >= CID_DORMANT_DAYS;
  }

  // ID k's last finished day: ID 0's is `foxy.cid.heard`, as it always was; every other's its row's `h`
  function cidIdsH(st, k) {
    // (`st.h0`: ID 0's day as `cidIdsNext` supposes it, in a state of its own; never written)
    if (k === 0) return Math.floor(Number(st && st.h0 != null ? st.h0 : load(CID_HEARD, 0)) || 0);
    return Math.floor(Number(cidRow(st, k).h)) || 0;
  }

  // the oldest day ID k is asked for: the day after its last finished listen, never past the window; today at the latest
  function cidIdsOldest(st, k, today) {
    var h = cidIdsH(st, k);
    var first = today - CID_WINDOW_DAYS;
    if (!(h > 0)) return first;
    if (h >= today) return today;
    return Math.max(h + 1, first);
  }

  /* The IDs one listen asks: [[index, oldest day], …], the ones that can wait first (dormant, quiet, hot, the rest by
   * index) and ID 0 last, so the REQs sent last, which stay open, are the ones that matter most; at most
   * `CID_PAIRS_MOST` (index, day) pairs, the front left for the next listen. `all`: every known ID (CHECK NOW). */
  var CID_CLASS_ORDER = { dormant: 0, quiet: 1, all: 2, hot: 2, zero: 3 };
  function cidIdsPlan(nowMs, all, given) {
    var now = nowMs == null ? Date.now() : nowMs;
    var today = cidDay(now);
    var st = given || cidIdsLoad();
    var known = Math.max(1, st.next);
    var picked = [];
    for (var k = 0; k < known; k++) {
      var cls = cidIdsClass(st, k, now);
      if (!cidIdsDue(st, k, cls, today, !!all)) continue;
      var r = cidRow(st, k);
      picked.push({ k: k, cls: cls, act: Math.max(Number(r.p) || 0, Number(r.s) || 0), oldest: cidIdsOldest(st, k, today), h: cidIdsH(st, k) });
    }
    /* Within the classes that can wait (dormant, quiet), the one heard longest ago goes nearer the end, which is kept: past the
     * cap the IDs left for the next listen are the ones heard most recently, so every ID takes its turn and none is left out
     * listen after listen (review of 2026-11-20). Then the one shown or paid most recently, then the higher index. */
    picked.sort(function (a, b) {
      var waits = (a.cls === 'dormant' || a.cls === 'quiet') && a.cls === b.cls;
      return (CID_CLASS_ORDER[a.cls] - CID_CLASS_ORDER[b.cls]) || (waits ? b.h - a.h : 0) || (a.act - b.act) || (b.k - a.k);
    });
    var pairs = 0, keep = [];
    for (var i = picked.length - 1; i >= 0; i--) {
      var cost = today - picked[i].oldest + 1;
      if (pairs + cost > CID_PAIRS_MOST && keep.length) break;
      pairs += cost;
      keep.unshift(picked[i]);
    }
    return { ids: keep.map(function (x) { return [x.k, x.oldest]; }), today: today, pairs: pairs, known: known,
             classes: keep.map(function (x) { return x.cls; }) };
  }

  /* (Build 34) The IDs the next day's listen will ask, [[index, oldest day], …], supposing this listen hears every ID in
   * `ids` on `day` (as a "1" marks them, `cidIdsHeard`): the plan `cidIdsPlan` makes a day after `nowMs`, by the same rules
   * (`cidIdsOldest`), from a copy of the state with those days marked; nothing is written. The phone keeps that day's REQs,
   * made now while it holds the seed, for SOMETHING NEW's look with no seed (CashuIDPeek.swift): so the look sends only REQs
   * the inbox sends itself, fillers and all (review M1). */
  function cidIdsNext(nowMs, ids, day) {
    var d = Math.floor(Number(day)) || 0;
    var st = cidIdsLoad();
    st.rows = Object.assign({}, st.rows);
    st.h0 = cidIdsH(st, 0);
    (ids || []).forEach(function (x) {
      var k = cidIndexOf(x[0]);
      if (String(k) !== String(x[0])) return;
      if (k === 0) { st.h0 = Math.max(d, st.h0); return; }
      if (k >= st.next) return;
      var r = cidRow(st, k);
      if ((Math.floor(Number(r.h)) || 0) < d) st.rows[k] = Object.assign({}, r, { h: d });
    });
    return cidIdsPlan(nowMs + 86400000, false, st).ids;
  }

  /* Each ID whose REQs a relay has ended, heard on `day` (from the bridge, `_cashuIdHeard`, or every one asked once the
   * whole listen has ended): asked from the day after next time. ID 0's is also `foxy.cid.heard`, as Build 26 reads it. */
  function cidIdsHeard(list, day) {
    var d = Math.floor(Number(day)) || 0;
    if (!(d > 0) || !list.length) return 0;
    /* Deliveries read while the wallet is still the one built from storage are held in memory (`cidEarly`), not taken.
     * Marked heard now, a day held there and lost (the app shut, the connect failing, the hold full) was never asked for
     * again: ID-locked money stranded (outside review of Build 31, H13). So the day waits in memory too, and is marked
     * only once `cidOnConnect` has taken every held delivery with none missed. */
    if (cidHeardHeld()) { if (cidHeardOwed.length < 64) cidHeardOwed.push({ list: list.slice(), day: d }); return 0; }
    var st = cidIdsLoad();
    var n = 0;
    list.forEach(function (x) {
      var k = cidIndexOf(x);
      if (String(k) !== String(x) || k === 0 || k >= st.next) return;
      var r = cidRow(st, k);
      if ((Math.floor(Number(r.h)) || 0) >= d) return;
      st.rows[k] = Object.assign({}, r, { h: d });
      n += 1;
    });
    if (list.some(function (x) { return String(x) === '0'; })) save(CID_HEARD, Math.max(d, Math.floor(Number(load(CID_HEARD, 0)) || 0)));
    if (n) save(CID_IDS, st);
    return n;
  }

  /* ---- the index a delivery was heard on ----
   *
   * The phone says which ID's key each delivery opened with; the page writes it into the delivery's text as `heardOn`
   * (any `heardOn` its payer wrote is overwritten), so a delivery kept for later, or waiting for its receiver, is signed
   * by the right ID when it is taken. A text with none, or from before there were several, is ID 0's. */
  function cidStamp(body, index) {
    var k = cidIndexOf(index);
    var text = typeof body === 'string' ? body : (body && typeof body === 'object' ? JSON.stringify(body) : '');
    var j = null;
    try { j = JSON.parse(text); } catch (e) { j = null; }
    if (!j || typeof j !== 'object' || Array.isArray(j)) return text;
    if (!k && !Object.prototype.hasOwnProperty.call(j, 'heardOn')) return text;
    if (k) j.heardOn = k; else delete j.heardOn;
    return JSON.stringify(j);
  }

  // an Ecash ID action's request naming ID k (none for ID 0, as every request was before there were several)
  function cidIndexed(body, k) { var i = cidIndexOf(k); if (i) body.index = i; return body; }
  function cidTagAsk(peer, e, k) { return cidIndexed({ peer: peer, e: e }, k); }

  function cidHeardOn(text) {
    var j = null;
    try { j = JSON.parse(String(text || '')); } catch (e) { j = null; }
    return j && typeof j === 'object' && !Array.isArray(j) ? cidIndexOf(j.heardOn) : 0;
  }

  /* ---- NUT-28's arithmetic, the payer's half ---- */

  var CID_N = null;
  function cidOrder() {
    if (CID_N === null) CID_N = window.CashuTS.pointFromHex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798').constructor.Fn.ORDER;
    return CID_N;
  }

  /* Piece j's throwaway key from a payment's base (CashuID.payBase):
   * SHA-256(base ‖ j as two bytes), once more with 0xFF appended when that is 0
   * or not below n. 64 hex. */
  function cidPieceKey(baseHex, j) {
    var head = cidHexBytes(baseHex).concat([(j >> 8) & 255, j & 255]);
    var n = cidOrder();
    var e = hexOf(sha256(head));
    var v = BigInt('0x' + e);
    if (v === BigInt(0) || v >= n) { e = hexOf(sha256(head.concat([255]))); v = BigInt('0x' + e); }
    if (v === BigInt(0) || v >= n) throw new Error('No throwaway key could be made for that payment.');
    return e;
  }

  /* ---- the drop boxes: the payer's half ----
   *
   * key(day, j) = x(lift_x(Q) + t·G), t = SHA-256("foxy-cashu-id-drop-v1" ‖ Q ‖ day (4, big-endian) ‖ j), once more
   * with 0xFF appended when that is 0 or not below n; Q the ID's delivery key (x-only), `day` the unix time over
   * 86,400. An ANY WALLET request's key: the same with SHA-256("foxy-cashu-id-any-v1" ‖ Q ‖ its 4-byte id). The
   * phone holds the matching secrets (CashuID.swift); the page never does. 64 hex. */
  function cidDay(ms) { return Math.floor((ms == null ? Date.now() : Number(ms)) / CID_DAY_MS); }

  function cidMoveBy(bytes) {
    var n = cidOrder();
    var t = BigInt('0x' + hexOf(sha256(bytes)));
    if (t === BigInt(0) || t >= n) t = BigInt('0x' + hexOf(sha256(bytes.concat([255]))));
    if (t === BigInt(0) || t >= n) throw new Error('No key for that Ecash ID could be made.');
    return t;
  }

  function cidMoved(nostrHex, t) {
    var CT = window.CashuTS;
    var P = CT.pointFromHex('02' + nostrHex);
    var G = CT.pointFromHex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
    return P.add(G.multiply(t)).toHex(true).slice(2);
  }

  function cidDropKey(nostrHex, day, j) {
    var d = Math.floor(Number(day));
    var slot = Math.floor(Number(j));
    if (!CID_HEX32.test(String(nostrHex)) || !(d >= 0 && d < 4294967296) || !(slot >= 0 && slot < CID_SLOTS)) throw new Error('That is not an Ecash ID.');
    var bytes = cidUtf8(CID_DROP_TAG).concat(cidHexBytes(nostrHex), [(d >>> 24) & 255, (d >>> 16) & 255, (d >>> 8) & 255, d & 255], [slot]);
    return cidMoved(String(nostrHex), cidMoveBy(bytes));
  }

  function cidAnyKey(nostrHex, idHex) {
    if (!CID_HEX32.test(String(nostrHex)) || !/^[0-9a-f]{8}$/.test(String(idHex))) throw new Error('That is not an Ecash ID.');
    return cidMoved(String(nostrHex), cidMoveBy(cidUtf8(CID_ANY_TAG).concat(cidHexBytes(nostrHex), cidHexBytes(idHex))));
  }

  // a slot picked at random, for one wrap
  function cidSlot() { return window.CashuTS.createRandomSecretKey()[0] % CID_SLOTS; }

  // where a payment to the delivery key `nostrHex` goes when it is posted on `day`: an nprofile of one of that day's keys.
  // When `wrapKeyHex` is given (a marked later copy), the slot is derived from it so retries on the same day use the same day key.
  function cidDropTarget(nostrHex, day, wrapKeyHex) {
    var wk = String(wrapKeyHex || '').toLowerCase();
    var slot = CID_HEX32.test(wk) ? (parseInt(wk.slice(0, 2), 16) % CID_SLOTS) : cidSlot();
    return cidNprofile(cidDropKey(nostrHex, day, slot));
  }

  /* ---- copy marks for later copies of an Ecash ID payment (Build 35) ----
   *
   * SHA-256("foxy-cashu-id-copy-v1" ‖ S ‖ day (4, big-endian) ‖ kind), retried once with 0xFF if 0 or >= n;
   * kind 0 a daily re-send, 1 a next-day copy. Signs only the outer wrap; the seal inside keeps a fresh random key.
   * Two tries of the same copy on one day share a key and also go to the same one of the 16 day keys (`cidDropTarget`). */
  var CID_COPY_TAG = 'foxy-cashu-id-copy-v1';
  function cidCopySecret(markHex, day, kind) {
    var s = String(markHex || '').toLowerCase();
    var d = Math.floor(Number(day));
    var k = Math.floor(Number(kind));
    if (!CID_HEX32.test(s) || !(d >= 0 && d < 4294967296) || (k !== 0 && k !== 1)) return '';
    var bytes = cidUtf8(CID_COPY_TAG).concat(cidHexBytes(s), [(d >>> 24) & 255, (d >>> 16) & 255, (d >>> 8) & 255, d & 255], [k]);
    var n = cidOrder();
    var e = hexOf(sha256(bytes));
    var v = BigInt('0x' + e);
    if (v === BigInt(0) || v >= n) { e = hexOf(sha256(bytes.concat([255]))); v = BigInt('0x' + e); }
    if (v === BigInt(0) || v >= n) return '';
    return e;
  }
  function cidCopyPub(markHex, day, kind) {
    var e = cidCopySecret(markHex, day, kind);
    if (!e) return '';
    var CT = window.CashuTS;
    var G = CT.pointFromHex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
    return G.multiply(BigInt('0x' + e)).toHex(true).slice(2);
  }
  function cidRawMark(text) {
    try {
      var j = JSON.parse(String(text || ''));
      if (j && typeof j === 'object' && j.v === 2 && j.type === 'foxy-cashu-id' && typeof j.mk === 'string') {
        var mk = j.mk.toLowerCase();
        if (CID_HEX32.test(mk)) return mk;
      }
    } catch (e) {}
    return '';
  }
  var CID_MARK_DONE = { taken: 1, seen: 1, there: 1, back: 1, refused: 1 };
  var CID_MARK_SEEDS_KEY = 'foxy.cid.markSeeds';
  var cidMarksPumpTimer = null;
  function cidMarkSeedsLoad(today) {
    var raw = load(CID_MARK_SEEDS_KEY, []);
    if (!Array.isArray(raw)) return [];
    var out = /** @type {Array<{ mk: string, next: number, end: number }>} */ ([]);
    var seen = /** @type {Object<string, { mk: string, next: number, end: number }>} */ (Object.create(null));
    raw.forEach(function (it) {
      if (!it || !CID_HEX32.test(String(it.mk || ''))) return;
      var next = Math.floor(Number(it.next));
      var end = Math.floor(Number(it.end));
      if (!(end >= today) || !(next <= end)) return;
      if (next < today) next = today;
      var mk = String(it.mk).toLowerCase();
      if (seen[mk]) {
        if (end > seen[mk].end) seen[mk].end = end;
        if (next < seen[mk].next) seen[mk].next = next;
      } else {
        var row = { mk: mk, next: next, end: end };
        seen[mk] = row;
        out.push(row);
      }
    });
    if (out.length > 200) out = out.slice(out.length - 200);
    return out;
  }
  function cidMarksPump(todayArg) {
    if (cidMarksPumpTimer) { clearTimeout(cidMarksPumpTimer); cidMarksPumpTimer = null; }
    var today = Number.isInteger(todayArg) ? todayArg : cidDay();
    var seeds = cidMarkSeedsLoad(today);
    if (!seeds.length) { try { FoxyStore.removeItem(CID_MARK_SEEDS_KEY); } catch (e) {} return 0; }
    // At most 4 days (8 point multiplications) per tick so the page's single thread never stalls
    var budget = 4;
    var entries = /** @type {Array<[string, number]>} */ ([]);
    var left = /** @type {Array<{ mk: string, next: number, end: number }>} */ ([]);
    for (var i = 0; i < seeds.length; i++) {
      var s = seeds[i];
      while (budget > 0 && s.next <= s.end) {
        var p0 = cidCopyPub(s.mk, s.next, 0);
        var p1 = cidCopyPub(s.mk, s.next, 1);
        if (p0) entries.push([p0, s.next]);
        if (p1) entries.push([p1, s.next]);
        s.next += 1;
        budget -= 1;
      }
      if (s.next <= s.end) left.push(s);
    }
    if (entries.length) newMarksAdd(entries, today);
    try {
      if (left.length) save(CID_MARK_SEEDS_KEY, left);
      else FoxyStore.removeItem(CID_MARK_SEEDS_KEY);
    } catch (e) {}
    if (left.length) {
      cidMarksPumpTimer = setTimeout(function () { cidMarksPumpTimer = null; try { cidMarksPump(); } catch (e) {} }, 250);
    }
    return entries.length;
  }
  function cidMarksSave(markHex, lockUntilS) {
    var s = String(markHex || '').toLowerCase();
    if (!CID_HEX32.test(s)) return;
    var today = cidDay();
    var end = Number(lockUntilS) > 0 ? Math.floor(Number(lockUntilS) / CID_DAY_S) + 1 : today + 31;
    if (end < today) end = today;
    if (end > today + 35) end = today + 35;
    // Work out only today and tomorrow (at most 4 point multiplications) right away
    var immediateEnd = Math.min(end, today + 1);
    var entries = /** @type {Array<[string, number]>} */ ([]);
    for (var d = today; d <= immediateEnd; d++) {
      var p0 = cidCopyPub(s, d, 0);
      var p1 = cidCopyPub(s, d, 1);
      if (p0) entries.push([p0, d]);
      if (p1) entries.push([p1, d]);
    }
    if (entries.length) newMarksAdd(entries, today);
    if (end > immediateEnd) {
      var seeds = cidMarkSeedsLoad(today);
      seeds.push({ mk: s, next: immediateEnd + 1, end: end });
      try { save(CID_MARK_SEEDS_KEY, seeds.slice(-200)); } catch (e) {}
      if (!cidMarksPumpTimer) {
        cidMarksPumpTimer = setTimeout(function () { cidMarksPumpTimer = null; try { cidMarksPump(); } catch (e) {} }, 1000);
      }
    }
  }

  /* The keys of a payment to `idHex` with `refundHex` as cashu-ts makes them,
   * for a piece's throwaway key `eHex`: { E, L, R } (the ID blinded at slot 0,
   * the refund key at slot 1). */
  function cidBlind(idHex, eHex, refundHex) {
    var keys = refundHex ? [String(idHex).toLowerCase(), String(refundHex).toLowerCase()] : [String(idHex).toLowerCase()];
    var got = window.CashuTS.deriveP2BKBlindedPubkeys(keys, bytesOfHex(eHex));
    return { E: got.Ehex, L: got.blinded[0], R: got.blinded[1] || '' };
  }

  /* NIP-19's nprofile for a delivery key, naming no relays: the phone then
   * sends to its own three (NostrDelivery.fallbackRelays), which are the three
   * the receiver's inbox listens on. */
  /* `relays` (ANY WALLET's request, `cidAnyRequest`): each as NIP-19's TLV 1, so a wallet that is not Foxy knows where
   * to send. The ID's own nprofile names none. */
  function cidNprofile(xonlyHex, relays) {
    var CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
    var data = [0, 32].concat(cidHexBytes(xonlyHex));
    (Array.isArray(relays) ? relays : []).forEach(function (r) {
      var b = cidUtf8(String(r));
      if (b.length > 0 && b.length < 256) data = data.concat([1, b.length], b);
    });
    var five = [], acc = 0, bits = 0;
    for (var i = 0; i < data.length; i++) {
      acc = (acc << 8) | data[i]; bits += 8;
      while (bits >= 5) { bits -= 5; five.push((acc >> bits) & 31); }
    }
    if (bits) five.push((acc << (5 - bits)) & 31);
    var hrp = 'nprofile';
    var mod = b32Polymod(b32Expand(hrp).concat(five, [0, 0, 0, 0, 0, 0])) ^ 1;
    var sum = [];
    for (var k = 0; k < 6; k++) sum.push((mod >>> (5 * (5 - k))) & 31);
    return hrp + '1' + five.concat(sum).map(function (v) { return CHARSET.charAt(v); }).join('');
  }

  /* ---- contacts ---- */

  function cidContactsNow() {
    return (FoxyWallet.book() || []).filter(function (c) { return c && c.cid && CID_HEX33.test(String(c.cid.id || '')); });
  }

  function cidContactOf(idHex) {
    var want = String(idHex || '').toLowerCase();
    var hit = cidContactsNow().filter(function (c) { return c.cid.id === want; })[0];
    return hit || null;
  }

  /* What a stored name or memo is SHOWN as. Builds before the rename wrote 'Cashu ID' / 'Foxy ID' as a contact's default name and
   * 'a Cashu ID' / 'a Foxy ID' where a payment had no name ('From a Cashu ID', 'Came back: a Cashu ID did not collect it').
   * Those become today's wording; every other text comes back as it is. Stored data is never rewritten by this. */
  function legacyName(text) {
    var t = String(text == null ? '' : text);
    return t.replace(/\ba (?:Cashu|Foxy) ID\b/g, 'an Ecash ID').replace(/^(?:Cashu|Foxy) ID$/, 'Ecash ID');
  }

  /* The contact book's fifty: fifty contacts with no star, the oldest of them dropped first, and the starred ones on top
   * of those, never dropped (a star is a contact picked on purpose; `starContact` allows fifty). The row at the front,
   * the one just written, is never the one dropped. Shared by `cidKeep` and `remember` (20-helpers.js). */
  function capContacts(list) {
    var out = (list || []).slice();
    var plain = function () { return out.filter(function (c) { return !(c && c.star === true); }).length; };
    while (plain() > 50) {
      var at = -1;
      for (var i = out.length - 1; i >= 1; i--) { if (!(out[i] && out[i].star === true)) { at = i; break; } }
      if (at < 0) break;
      out.splice(at, 1);
    }
    return out;
  }

  /* (outside audit 2, M2) A name as typed, made plain: compatibility forms folded (NFKC), control characters turned to
   * spaces, and the invisible format characters (\p{Cf}: zero-width spaces and joiners, the right-to-left and other
   * direction marks and overrides, the byte-order mark) taken out, so "Ecash ID" with a zero-width space after it is
   * "Ecash ID", and no name can turn the words around it backwards. */
  function cidCleanName(name) {
    var t = String(name || '');
    try { t = t.normalize('NFKC'); } catch (e) {}
    return t.replace(/\p{Cf}/gu, '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CID_NAME_MAX);
  }

  /* The contact for an ID string, written: a contact with the same ID is
   * updated where it is in the list, never written twice. Its delivery key
   * changes only on the ID's own signature, which every string `cidRead` takes
   * carries. */
  function cidKeep(read, name) {
    if (!read || !read.sig || !cidBound(read.id, read.nostr, read.sig)) throw new Error('That is not an Ecash ID.');
    var list = FoxyWallet.book() || [];
    var text = cidEncode(read.id, read.nostr, read.sig);
    var clean = cidCleanName(name) || 'Ecash ID';
    var cid = /** @type {any} */ ({ id: read.id, nostr: read.nostr, sig: read.sig });
    var row = { handle: text, name: clean, at: Date.now(), cid: cid };
    var at = -1;
    list.forEach(function (c, i) { if (at < 0 && c && c.cid && c.cid.id === read.id) at = i; });
    if (at >= 0) list[at] = Object.assign({}, list[at], row);
    else list.unshift(row);
    // the same ID under a handle written before, once more, goes: one contact per ID
    var seen = false;
    list = list.filter(function (c) {
      if (!(c && c.cid && c.cid.id === read.id)) return true;
      if (seen) return false;
      seen = true;
      return true;
    });
    mustSave('foxy.contacts', capContacts(list));
    return row;
  }

  /* ---- what arrived ---- */

  // what came in by the Ecash ID, by the first 16 bytes of each secret's SHA-256, so a delivery read twice is taken once
  function cidSeenKey(secret) { return hexOf(sha256(cidUtf8(secret)).slice(0, 16)); }

  function cidSeenList() {
    var l = load(K.cidSeen, []);
    return Array.isArray(l) ? l : [];
  }

  function cidSeenAdd(proofs) {
    var have = cidSeenList();
    (proofs || []).forEach(function (p) {
      var s = p && typeof p.secret === 'string' ? cidSeenKey(p.secret) : '';
      if (s && have.indexOf(s) < 0) have.push(s);
    });
    save(K.cidSeen, have.slice(-CID_SEEN_MAX));
  }

  function cidSeenAny(proofs) {
    var have = cidSeenList();
    return proofs.some(function (pr) { return have.indexOf(cidSeenKey(pr.secret)) >= 0; });
  }

  function cidRowsOf(key) {
    var l = load(key, []);
    return Array.isArray(l) ? l.filter(function (r) { return r && typeof r.key === 'string' && typeof r.body === 'string'; }) : [];
  }

  /* An ANY WALLET payment kept to be read again (`cidPoolTake`'s `later`) is locked to this phone's key, and the relays are not
   * asked for it again once kept: it lives as long as the request's lock row does (`r.any`), whatever its date says. Let go at
   * its date, as built first, an honest payment with no DLEQ waiting out an attack was lost to both sides (review of
   * b5/request-burn, fix 1). A row kept before it named its request goes by its date. */
  function cidPoolLives(r, keys) {
    return !!r && r.pool === true && typeof r.any === 'string' && r.any.indexOf(CID_ANY) === 0 && !!(keys || lockKeys())[r.any];
  }
  function cidInboxRows() {
    var now = Date.now();
    var rows = cidRowsOf(K.cidInbox);
    var keys = rows.some(function (r) { return r.pool === true; }) ? lockKeys() : {};
    // a kept row goes a day before its locktime: its payer may have it back then
    var left = rows.filter(function (r) { return Number(r.drop) > now || cidPoolLives(r, keys); });
    if (left.length !== rows.length) {
      save(K.cidInbox, left);
      console.log('[foxy] ecash id: ' + (rows.length - left.length) + ' kept deliveries let go, a day before their locktime');
    }
    return left;
  }

  /* Kept deliveries not yet let go, read without letting any go: locked to this seed's keys (`settling`). Not one paid to the ID key
   * itself (`bare`): it is not the person's money until TAKE IT ANYWAY, and LEAVE IT is the default. Counted, anybody holding the ID key
   * could hold the seed with ten such payments, refusing Replace until their locktime, years on where its card was never raised again
   * (a mint the phone no longer uses, keys that never load) (external audit 2026-11-23, B3-H9). */
  /* One kept unchecked (`cidInboxKeep`'s `unchecked`) counts too, as the till's do: it may be money locked to this seed's keys. But
   * only CID_INBOX_UNCHECKED_MAX of them: forged ones held Replace until the date their sender picked (RT-JS3). */
  function cidInboxWaiting() {
    var now = Date.now(), unchecked = 0;
    var keys = lockKeys();
    return cidRowsOf(K.cidInbox).filter(function (r) {
      if (r.bare === true || !(Number(r.drop) > now || cidPoolLives(r, keys))) return false;
      if (r.unchecked !== true) return true;
      unchecked += 1;
      return unchecked <= CID_INBOX_UNCHECKED_MAX;
    }).length;
  }

  /* Kept for later, as the till keeps a delivery (`tillInboxKeep`): once by its
   * pieces, within a cap, refused past it (the relays still hold it, and the
   * payer sends it again). `mustSave`: this may be the only copy read. */
  /* `bare`: a delivery paid to the ID key itself (`cidBareKeep`), which anybody holding the ID key can send. Such rows have a share of
   * their own, CID_BARE_INBOX_MAX rows and CID_BARE_INBOX_BYTES, below the inbox's, so a month of them never leaves a blinded
   * delivery no room to wait (review of the lows-a fixes, L3). */
  /* `unchecked`: kept before the mint's keys have checked it (RT-JS3): its drop date a month out at the most, whatever its locktime
   * says. The same delivery kept again once checked is a checked row, with its own date. */
  /* `pool`: an ANY WALLET payment (`cidPoolTake`), given as its request's lock row (`cid-any-<id>`), which the row keeps as `any`:
   * it lives while that row does (`cidPoolLives`). */
  function cidInboxKeep(key, body, mint, drop, bare, unchecked, pool) {
    var rows = cidInboxRows();
    var had = rows.filter(function (r) { return r.key === key; })[0];
    if (had) {
      if (had.unchecked === true && !unchecked && !bare) {
        mustSave(K.cidInbox, rows.map(function (r) {
          if (r.key !== key) return r;
          var y = Object.assign({}, r, { drop: drop });
          delete y.unchecked;
          return y;
        }));
      }
      return;
    }
    if (bare) {
      var theirs = rows.filter(function (r) { return r.bare === true; });
      if (theirs.length >= CID_BARE_INBOX_MAX) throw new Error('the Ecash ID’s inbox holds ' + CID_BARE_INBOX_MAX + ' paid to the ID key itself already');
      var bareBytes = theirs.reduce(function (n, r) { return n + r.body.length; }, 0);
      if (bareBytes + String(body).length > CID_BARE_INBOX_BYTES) throw new Error('the Ecash ID’s inbox holds as much paid to the ID key itself as it keeps');
    }
    if (pool && rows.filter(function (r) { return r.pool === true; }).length >= CID_POOL_INBOX_MAX) {
      throw new Error('the Ecash ID’s inbox holds ' + CID_POOL_INBOX_MAX + ' payments from other wallets waiting already');
    }
    if (rows.length >= CID_INBOX_MAX) throw new Error('the Ecash ID’s inbox holds ' + CID_INBOX_MAX + ' already; the relays still hold this one');
    var bytes = rows.reduce(function (n, r) { return n + r.body.length; }, 0);
    if (bytes + String(body).length > CID_INBOX_BYTES) throw new Error('the Ecash ID’s inbox is full; the relays still hold this one');
    var row = /** @type {any} */ ({ key: key, body: String(body), at: Date.now(), mint: mint, drop: drop });
    if (bare) row.bare = true;
    if (pool) row.pool = true;
    if (pool && typeof pool === 'string') row.any = pool;
    if (unchecked && !bare) {
      row.unchecked = true;
      row.drop = Math.min(Number(drop) || 0, Date.now() + CID_UNCHECKED_KEEP_S * 1000);
    }
    rows.push(row);
    mustSave(K.cidInbox, rows);
  }

  function cidInboxDrop(key) {
    var rows = cidRowsOf(K.cidInbox);
    var left = rows.filter(function (r) { return r.key !== key; });
    if (left.length !== rows.length) save(K.cidInbox, left);
  }

  /* ---- a mint this phone does not use: the receiver's choice ---- */

  /* What came at a mint this phone does not use and waits for its receiver: a
   * card asks (BRING IT HOME, KEEP IT THERE, SEND IT BACK), and until it is
   * answered the delivery waits here, unasked again, listed in HISTORY, until a
   * day before its locktime, when its payer may have it back. One smaller than
   * the fee of crossing it home waits the same way. Each row keeps what the way
   * home was quoted at (`q`: what would land, in which unit, the fee, or why it
   * cannot), and the payer's ID where it was proved and this phone knows where
   * to send it back (`from`). */
  function cidOfferRows() {
    var now = Date.now();
    var rows = cidRowsOf(K.cidOffers);
    var left = rows.filter(function (r) { return Number(r.drop) > now; });
    if (left.length !== rows.length) save(K.cidOffers, left);
    return left;
  }

  /* A waiting row written, or one already there given its newer quote: the
   * newest last, the oldest dropped past ten or a quarter of a megabyte.
   * One written down unchecked (`row.unchecked`) is refused where three such
   * wait already or where only a checked one could make room for it; a checked
   * one makes room by letting the oldest unchecked one go first. A row checked
   * since it was written down is unchecked no more. `mustSave`: it may be the
   * only copy read. */
  function cidOfferKeep(row) {
    var rows = cidOfferRows();
    var had = rows.filter(function (r) { return r.key === row.key; })[0];
    if (had) {
      Object.assign(had, { q: row.q || had.q, from: row.from || had.from || '', name: row.name || had.name || '' });
      if (!row.unchecked) delete had.unchecked;
      mustSave(K.cidOffers, rows);
      return true;
    }
    var size = function () { return rows.reduce(function (n, r) { return n + r.body.length; }, 0); };
    if (row.unchecked) {
      if (rows.filter(function (r) { return r.unchecked; }).length >= CID_OFFERS_UNCHECKED) return false;
      if (rows.length >= CID_OFFERS_MAX || size() + row.body.length > CID_OFFERS_BYTES) return false;
      rows.push(row);
      mustSave(K.cidOffers, rows);
      return true;
    }
    rows.push(row);
    // the oldest unchecked first, then the oldest checked; never the one just written
    var shed = function () {
      var i = -1;
      for (var j = 0; j < rows.length - 1; j++) { if (rows[j].unchecked) { i = j; break; } }
      if (i < 0) i = rows.length > 1 ? 0 : -1;
      if (i < 0) return false;
      rows.splice(i, 1);
      return true;
    };
    while (rows.length > CID_OFFERS_MAX && shed()) {}
    while (size() > CID_OFFERS_BYTES && shed()) {}
    if (size() > CID_OFFERS_BYTES) return false;
    mustSave(K.cidOffers, rows);
    return true;
  }

  function cidOfferDrop(key) {
    var rows = cidRowsOf(K.cidOffers);
    var left = rows.filter(function (r) { return r.key !== key; });
    if (left.length !== rows.length) save(K.cidOffers, left);
  }

  /* The way home, quoted for the whole of what waits at one mint in one unit, written on each of those rows; one not
   * quoted yet but for `key`'s stays so (`unquoted`): its own card has not shown the fee, and its BRING IT HOME asks it
   * first. */
  function cidOfferQuoteAll(mint, unit, q, key) {
    var rows = cidRowsOf(K.cidOffers);
    var hit = false;
    rows.forEach(function (r) {
      if (r.mint !== mint || (unitOf(r.unit) || 'sat') !== unit) return;
      r.q = r.key !== key && r.q && r.q.unquoted ? Object.assign({}, q, { unquoted: true }) : q;
      hit = true;
    });
    if (hit) save(K.cidOffers, rows);
  }

  /* What HISTORY and the card show of one: no token. `back`: SEND IT BACK can
   * be offered (its payer proved who it is, and this phone knows where to send
   * it). `lands`, `toUnit`, `fee` (in the delivery's unit): the way home as it
   * was quoted for everything waiting at that mint in that unit (`total`, of
   * `others` more); `why`: why BRING IT HOME cannot be done now. */
  function cidOfferView(r) {
    var unit = unitOf(r.unit) || 'sat';
    var q = (r.q && typeof r.q === 'object') ? r.q : {};
    var same = cidOfferRows().filter(function (x) { return x.mint === r.mint && (unitOf(x.unit) || 'sat') === unit; });
    var total = same.reduce(function (n, x) { return n + (satsOf(x.amount) || 0); }, 0) || satsOf(r.amount) || 0;
    return { key: r.key, name: String(r.name || ''), mint: r.mint, host: hostOf(r.mint), unit: unit, amount: satsOf(r.amount) || 0,
             at: r.at, drop: Number(r.drop) || 0, back: !!(r.from && cidBackTo(r.from)),
             lands: Math.max(0, Math.round(Number(q.lands) || 0)), toUnit: unitOf(q.toUnit) || unit, fee: Math.max(0, Math.round(Number(q.fee) || 0)),
             why: String(q.why || (q.lands > 0 || q.unquoted ? '' : 'The way home has not been quoted yet.')), small: !!q.small,
             unquoted: !!q.unquoted,
             others: Math.max(0, same.length - 1), total: total, choice: cidChoiceOf(r.mint) };
  }

  /* What the receiver chose for a mint, remembered by the card's tick ("Always
   * do this for <mint>"): 'home' (brought home by itself, as every one was
   * before there was a card), 'keep' or 'back'. By host, one key each. Cleared
   * from SETTINGS > OTHER MINTS (26o-cashu-id.js). */
  var CID_CHOICE = 'foxy.cid.choice.';
  var CID_CHOICES = { home: 1, keep: 1, back: 1 };
  function cidChoiceKey(mint) { return CID_CHOICE + hostOf(canonicalMint(String(mint || ''))); }
  function cidChoiceOf(mint) {
    var v = load(cidChoiceKey(mint), '');
    return Object.prototype.hasOwnProperty.call(CID_CHOICES, v) ? v : '';
  }
  function cidChoiceSet(mint, choice) {
    if (!Object.prototype.hasOwnProperty.call(CID_CHOICES, choice) || !canonicalMint(String(mint || ''))) return;
    save(cidChoiceKey(mint), choice);
  }
  function cidChoiceList() {
    var out = [];
    try {
      for (var i = 0; i < FoxyStore.length; i++) {
        var k = FoxyStore.key(i) || '';
        if (k.indexOf(CID_CHOICE) !== 0) continue;
        var v = load(k, '');
        if (Object.prototype.hasOwnProperty.call(CID_CHOICES, v)) out.push({ host: k.slice(CID_CHOICE.length), choice: v });
      }
    } catch (e) {}
    return out.sort(function (a, b) { return a.host < b.host ? -1 : a.host > b.host ? 1 : 0; });
  }
  // one host's, or every one with none named
  function cidChoiceClear(host) {
    var h = String(host || '');
    cidChoiceList().forEach(function (c) {
      if (!h || c.host === h) { try { FoxyStore.removeItem(CID_CHOICE + c.host); } catch (e) {} }
    });
  }

  /* Where a payment can be sent back to: its payer's ID, with the delivery key
   * to wrap it for, from the contacts or from what this phone has paid that ID
   * before. null when this phone does not know where. */
  function cidBackTo(idHex) {
    var id = String(idHex || '').toLowerCase();
    if (!CID_HEX33.test(id)) return null;
    var c = cidContactOf(id);
    if (c && CID_HEX32.test(String(c.cid.nostr || ''))) return { id: id, nostr: c.cid.nostr, name: c.name || '' };
    var out = cidOutboxRows().filter(function (r) { return r.contact === id && CID_HEX32.test(String(r.to || '')); }).pop();
    // a row kept by a build that named the ID differently says 'a Cashu ID' or 'a Foxy ID' (or 'an Ecash ID' now); none is a name
    var nm = cidCleanName(out && out.name);
    return out ? { id: id, nostr: out.to, name: legacyName(nm) === 'an Ecash ID' ? '' : nm } : null;
  }

  /* Who sent a delivery, as far as it can be proved: `name` a contact's (the
   * authenticated-from rule, `cidFromName`), and `back` where its payer proved
   * its ID by the tag and this phone knows where to send it (`cidBackTo`).
   * Never rejects. */
  function cidWho(got) {
    var none = { name: '', back: null };
    if (!got.from || !got.tag || !CID_HEX33.test(got.E)) return Promise.resolve(none);
    if (!got.proofs.some(function (pr) { return String(pr.p2pk_e || '').toLowerCase() === got.E; })) return Promise.resolve(none);
    var to = cidBackTo(got.from);
    if (!to) return Promise.resolve(none);
    return nativeJson('cashuIdTag', cidTagAsk(got.from, got.E, got.ix), 60000).then(function (j) {
      var tag = String((j && j.tag) || '').toLowerCase();
      if (!tag || tag !== got.tag) { console.warn('[foxy] ecash id: a delivery named a payer without proving it'); return none; }
      if (got.out && cidContactOf(got.from)) got.out.provedFrom = got.from;
      var c = cidContactOf(got.from);
      return { name: c ? c.name : '', back: to };
    }, function () { return none; });
  }

  /* Whether this phone may ask one more mint it does not use about a delivery
   * this hour, and if so, counted. Five an hour, kept in storage so that
   * starting Foxy again does not start the count again. `key`: another count
   * of five an hour, for deliveries written down unchecked (`cidForeign`). */
  function cidForeignSpend(key) {
    var at = key || K.cidForeign;
    var now = Date.now();
    var l = load(at, []);
    var times = (Array.isArray(l) ? l : []).map(Number).filter(function (t) { return t > now - CID_OFFER_RATE_MS && t <= now + 60000; });
    if (times.length >= CID_OFFER_RATE) return false;
    times.push(now);
    save(at, times);
    return true;
  }

  /* ---- the mints this phone uses ---- */

  /* Whether `mint` is one this phone uses: the one it is on, the one it calls
   * home, every mint it has connected to or used, and the till's. A delivery
   * at any other is the receiver's to decide (`cidForeign`). */
  function cidListedMint(mint) {
    var m = canonicalMint(String(mint || ''));
    if (!m) return false;
    var mine = [mintUrl || '', load(K.mint, '')];
    try { mine = mine.concat(tillPinnedMints()); } catch (e) {}
    if (mine.some(function (u) { return canonicalMint(String(u || '')) === m; })) return true;
    /* A mint this phone first met by bringing a payment home from it (`cidBringHome`) is in its lists from that visit,
     * and is still not one it uses: what comes there later is brought home too. */
    if (cidBroughtFrom(m)) return false;
    var list = [];
    var a = load(K.mints, []), b = load(K.mintsUsed, []);
    if (Array.isArray(a)) list = list.concat(a);
    if (Array.isArray(b)) list = list.concat(b);
    return list.some(function (u) { return canonicalMint(String(u || '')) === m; });
  }

  // the mints this phone visited only to bring an Ecash ID payment home, by `cidBringHome`, at most fifty
  var CID_BROUGHT = 'foxy.cid.brought';
  function cidBroughtFrom(m) {
    var l = load(CID_BROUGHT, []);
    return Array.isArray(l) && l.indexOf(m) >= 0;
  }
  function cidBroughtNote(m) {
    if (cidBroughtFrom(m)) return;
    var l = load(CID_BROUGHT, []);
    save(CID_BROUGHT, (Array.isArray(l) ? l : []).concat([m]).slice(-50));
  }

  /* KEEP IT THERE, or money that could not be sent back: from now on a mint
   * this phone uses, in its lists like any other (SWITCH MINT), no longer one
   * it only brought money home from, and what arrives there is taken as at any
   * of its mints. */
  function cidUseMint(m) {
    var c = canonicalMint(String(m || ''));
    if (!c) return;
    var l = load(CID_BROUGHT, []);
    if (Array.isArray(l) && l.indexOf(c) >= 0) save(CID_BROUGHT, l.filter(function (x) { return x !== c; }));
    rememberMint(c);
    console.log('[foxy] ecash id: ' + hostOf(c) + ' is a mint this phone uses now');
  }

  // a mint of this phone's whose keys would not come: { next, wait } by host, for this page load
  var cidBackoff = Object.create(null);

  function cidBackedOff(mint) {
    var b = cidBackoff[canonicalMint(mint)];
    return !!b && b.next > Date.now();
  }

  function cidBackOff(mint) {
    var m = canonicalMint(mint);
    var b = cidBackoff[m];
    var wait = b ? Math.min(b.wait * 2, CID_BACKOFF_MAX_MS) : CID_BACKOFF_MIN_MS;
    cidBackoff[m] = { next: Date.now() + wait, wait: wait };
    console.warn('[foxy] ecash id: the keys of ' + hostOf(m) + ' did not come; asked again in ' + Math.round(wait / 60000) + ' min at the soonest');
  }

  /* ---- reading a delivery ---- */

  // the same ecash by two doors at once (the relays send one wrap from each of three): one is taken, the other waits for it
  var cidInFlight = Object.create(null);

  function cidHold(proofs) {
    var secrets = proofs.map(function (p) { return String(p.secret); });
    if (secrets.some(function (s) { return cidInFlight[s]; })) return null;
    secrets.forEach(function (s) { cidInFlight[s] = true; });
    return function () { secrets.forEach(function (s) { delete cidInFlight[s]; }); };
  }

  // the locktime a proof's secret names, in seconds, 0 for none, -1 for one that is not a number
  /* (read as the rest of the wallet reads it, `locktimeOf`: one tag named exactly `locktime`, a whole number; the two disagreed) */
  function cidLocktimeOf(pr) {
    return locktimeOf(pr);
  }

  /* Why a proof is not one a delivery may carry, or ''. Only shape: what the
   * mint and the phone say comes after. Its E must be a point (NUT-28's
   * `p2pk_e`) and its DLEQ there (NUT-12), so a forged piece is dropped before
   * anything is written. */
  function cidProofProblem(pr) {
    if (!pr || typeof pr !== 'object') return 'it holds something that is not a proof';
    if (typeof pr.secret !== 'string' || pr.secret.length > 1024 || typeof pr.C !== 'string' || !CID_HEX33.test(pr.C.toLowerCase())
        || !(satsOf(pr.amount) > 0)) return 'it holds a proof that is not ecash Foxy can read';
    var lock = String(lockedTo(pr) || '').toLowerCase();
    if (!CID_HEX33.test(lock)) return 'it holds a proof that is not locked to a key';
    var e = typeof pr.p2pk_e === 'string' ? pr.p2pk_e.toLowerCase() : '';
    if (!CID_HEX33.test(e)) return 'it holds a proof that carries no one-time key';
    try { window.CashuTS.pointFromHex(e); } catch (x) { return 'it holds a proof whose one-time key is not a point'; }
    var d = pr.dleq;
    if (!d || typeof d !== 'object' || ![d.e, d.s, d.r].every(function (v) { return typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v); })) {
      return 'it holds a proof without the mint’s proof (DLEQ)';
    }
    if (cidLocktimeOf(pr) < 0) return 'it holds a proof whose locktime is not a time';
    return '';
  }

  /* A delivery, read: a Foxy's envelope { v: 2, type, token, E, from, tag, note }
   * or another wallet's NUT-18 PaymentRequestPayload { mint, unit, proofs, memo }
   * (E on each proof, none on the envelope). { mint, unit, proofs, from, tag, E,
   * note, token } or { why }. Never throws. */
  function cidReadDelivery(text, kw) {
    var j = null;
    try { j = JSON.parse(text); } catch (e) { j = null; }
    if (!j || typeof j !== 'object' || Array.isArray(j)) return { why: 'it is not a payment' };
    // `ix`: the ID it was heard on, as the page wrote it from what the phone said (`cidStamp`); 0 for none
    var out = /** @type {any} */ ({ from: '', tag: '', E: '', note: '', mk: '', ix: cidIndexOf(j.heardOn) });
    if (j.type === 'foxy-cashu-id' || j.v !== undefined) {
      if (j.v === 1) return { why: 'it is from an earlier test build of Foxy' };
      if (j.v !== 2 || j.type !== 'foxy-cashu-id' || typeof j.token !== 'string') return { why: 'it is from a newer Foxy' };
      var d = null;
      try {
        var t = FoxyWallet.unwrap(j.token);
        d = window.CashuTS.getDecodedToken(t, keysetIdsFor(kw || wallet));
      } catch (e1) { d = null; }
      if (!d) {
        var info = null;
        try { info = FoxyWallet.tokenInfo(j.token); } catch (e2) { info = null; }
        if (!info) return { why: 'it holds no token' };
        d = { mint: info.mint, unit: info.unit, proofs: info.proofs };
      }
      out.mint = d.mint; out.unit = d.unit; out.proofs = d.proofs; out.token = j.token;
      out.E = typeof j.E === 'string' ? j.E.toLowerCase() : '';
      out.from = typeof j.from === 'string' && CID_HEX33.test(j.from.toLowerCase()) ? j.from.toLowerCase() : '';
      out.tag = typeof j.tag === 'string' && CID_HEX32.test(j.tag.toLowerCase()) ? j.tag.toLowerCase() : '';
      out.note = typeof j.note === 'string' ? j.note : '';
      out.mk = typeof j.mk === 'string' && CID_HEX32.test(j.mk.toLowerCase()) ? j.mk.toLowerCase() : '';
    } else if (typeof j.mint === 'string' && Array.isArray(j.proofs)) {
      out.mint = j.mint; out.unit = typeof j.unit === 'string' ? j.unit : 'sat'; out.proofs = j.proofs;
      out.note = typeof j.memo === 'string' ? j.memo : '';
    } else {
      return { why: 'it is not a payment' };
    }
    out.proofs = (Array.isArray(out.proofs) ? out.proofs : []).map(function (pr) {
      if (!pr || typeof pr !== 'object') return pr;
      var c = Object.assign({}, pr);
      if (c.amount !== undefined && typeof c.amount !== 'number') c.amount = satsOf(c.amount);
      return c;
    });
    return out;
  }

  /* The proofs as the mint is to see them: no E (NUT-28 strips it before a
   * spend), and the witness the phone signed for. */
  function cidForMint(proofs, sigs) {
    return proofs.map(function (pr, i) {
      var c = Object.assign({}, pr);
      delete c.p2pk_e;
      if (sigs) c.witness = JSON.stringify({ signatures: [String(sigs[i])] });
      return c;
    });
  }

  var cidArriving = Promise.resolve();

  /* One at a time, as the till takes them: two copies of one delivery read in
   * the same second are otherwise both past the seen check. */
  function cidArrived(body, opts) {
    var o = opts || {};
    var ix = cidHeardOn(body);
    // the ID it was heard on, to know a delivery paid to it unblinded (`cidBare`); '' when it cannot be read
    var run = cidArriving.then(function () {
      return cidMine(ix).then(function (m) { return String((m && m.id) || ''); }, function () { return ''; });
    }).then(function (me) { o.me = me; return cidArriveOne(body, o); }).then(function (state) {
      // money shaped, heard on ID ix: it is paid now (hot for a week, and in the list); taken in, the contact who proved paying it is noted
      if (CID_PAID_STATES[state]) cidPaid(ix, o.provedFrom || '', !!CID_TAKEN_STATES[state]);
      return state;
    });
    cidArriving = run.then(function () {}, function () {});
    return run;
  }
  var CID_PAID_STATES = { taken: 1, kept: 1, waiting: 1, there: 1, away: 1, back: 1 };
  // what this phone took in: here, kept at the other mint, or on its way home from there
  var CID_TAKEN_STATES = { taken: 1, there: 1, away: 1 };

  /* The name a delivery's payer gave, proved (H1): `from` and `tag` are only
   * believed when the tag is SHA-256("foxy-cashu-id-from-v1" ‖ x(d·from) ‖ E),
   * worked out by this phone from its own ID key, with E one of the proofs'.
   * The contact's name, or '' for anyone else. Never rejects. */
  function cidFromName(got) {
    if (!got.from || !got.tag || !CID_HEX33.test(got.E)) return Promise.resolve('');
    if (!got.proofs.some(function (pr) { return String(pr.p2pk_e || '').toLowerCase() === got.E; })) return Promise.resolve('');
    var who = cidContactOf(got.from);
    if (!who) return Promise.resolve('');
    return nativeJson('cashuIdTag', cidTagAsk(got.from, got.E, got.ix), 60000).then(function (j) {
      var tag = String((j && j.tag) || '').toLowerCase();
      if (tag && tag === got.tag) { if (got.out) got.out.provedFrom = got.from; return who.name; }
      console.warn('[foxy] ecash id: a delivery named a contact as its payer without proving it');
      return '';
    }, function () { return ''; });
  }

  /* What a payer sent, checked and taken: 'taken', 'kept' (for when this phone
   * can take it), 'waiting' (at a mint this phone does not use: for its
   * receiver to decide, or smaller than the fee to bring it home), 'away'
   * (taken at a mint this phone does not use, on its way home: `carryResume`
   * finishes it), 'there' (taken and kept at that mint, now one this phone
   * uses), 'back' (taken there and paid back to its payer), 'seen' (taken
   * already), 'again' (an ANY WALLET payment there was no room to keep: its
   * request is asked of the relays again, `cidAnyOwe`) or 'refused'. Never rejects. `opts.choice`: the receiver's answer
   * on the card ('home', 'keep', 'back', `cidDecide`).
   *
   * Anyone holding this phone's ID can write to it, so nothing is kept, nothing
   * is asked of any mint and the phone signs nothing until the delivery is
   * shown to be shaped like money (an E and a DLEQ on every piece); and nothing
   * is taken until it is the mint's own ecash: of a keyset of its unit, every
   * DLEQ verifying, no piece twice, and small. Then the phone signs only for
   * pieces whose lock is the ID blinded by their own E. At a mint this phone
   * does not use, the mint is asked only within the hourly cap and outside its
   * backoff, and the money is taken only once the way home has been quoted
   * (`cidForeign`). */
  function cidArriveOne(body, opts, loaded) {
    var text = typeof body === 'string' ? body : (body && typeof body === 'object' ? JSON.stringify(body) : '');
    var rawMk = cidRawMark(text);
    var lockEnd = 0;
    var noteMark = function (state) {
      if (rawMk && CID_MARK_DONE[state]) {
        setTimeout(function () { try { cidMarksSave(rawMk, lockEnd); } catch (eMk) {} }, 0);
      }
      return state;
    };
    return cidArriveInner(text, opts, loaded, function (endS) { if (endS > lockEnd) lockEnd = endS; }).then(noteMark);

    function cidArriveInner(text, opts, loaded, noteLock) {
    var o = opts || {};
    var key = '';
    var refuse = function (why) {
      console.warn('[foxy] ecash id: a delivery was not taken: ' + why);
      if (key) cidInboxDrop(key);
      // for a card's answer (`cidDecide`): what to say
      o.said = String(why || '');
      return 'refused';
    };
    if (!text || text.length > CID_BODY_MAX) return Promise.resolve(refuse('it is larger than any payment'));
    var first = cidReadDelivery(text, null);
    if (first.why) return Promise.resolve(refuse(first.why));
    var mint = canonicalMint(String(first.mint || ''));
    if (!mint || mintUrlProblem(mint)) return Promise.resolve(refuse('its mint is not one Foxy would use'));
    var unit = unitOf(first.unit);
    if (unit !== 'sat' && unit !== 'usd') return Promise.resolve(refuse('it is in a unit Foxy does not take'));
    var kw0 = tillKeysAt(mint, unit);
    var got = kw0 ? cidReadDelivery(text, kw0) : first;
    if (got.why) return Promise.resolve(refuse(got.why));
    // where a proved payer is noted for the ID it was heard on (`cidArrived`, `cidPaid`)
    got.out = o;
    var proofs = got.proofs;
    if (!proofs.length || proofs.length > CID_PROOFS_MAX) return Promise.resolve(refuse('it holds no usable proofs'));
    /* Every piece an amount its mint signs, by the keys on file where they are (`amountsIssued`), before anything is kept,
     * signed or asked of a mint; refused for good, by its pieces, so it is not read again (neon CRIT-01). */
    if (!amountsIssued(kw0, proofs)) {
      try { cidSeenAdd(proofs); key = 'cid:' + piecesFingerprint(proofs); } catch (eSeen) {}
      return Promise.resolve(refuse('it holds an amount ' + hostOf(mint) + ' does not issue'));
    }
    /* Paid to the ID key itself, unblinded: never signed for by itself. The receiver is asked (`cidBare`). */
    var me = String(o.me || '').toLowerCase();
    var bare = CID_HEX33.test(me) ? proofs.filter(function (pr) { return cidIsBare(pr, me); }).length : 0;
    if (bare && bare < proofs.length) return Promise.resolve(refuse('it mixes pieces locked to the ID key itself with others'));
    if (bare) return cidBare({ text: text, got: got, proofs: proofs, mint: mint, unit: unit, refuse: refuse, opts: o, kw: kw0, loaded: loaded || false });
    /* ANY WALLET's request answered (`cidAnyRequest`): no E anywhere, every piece locked to one of this seed's lock
     * keys, taken as any locked ecash is (`cidPoolTake`). */
    if (cidPoolShaped(got, proofs)) return cidPoolTake({ got: got, text: text, proofs: proofs, mint: mint, unit: unit, refuse: refuse, kw: kw0, pass: o.pass === true });
    for (var i = 0; i < proofs.length; i++) {
      var no = cidProofProblem(proofs[i]);
      if (no) return Promise.resolve(refuse(no));
    }
    if (repeatedProof(proofs)) return Promise.resolve(refuse('it names the same ecash more than once'));
    var at = 'cid:' + piecesFingerprint(proofs);
    if (cidSeenAny(proofs)) {
      cidInboxDrop(at);
      cidOfferDrop(at);
      console.log('[foxy] ecash id: a delivery taken already, read again; nothing more taken');
      return Promise.resolve('seen');
    }
    var amount = proofs.reduce(function (n, pr) { return n + satsOf(pr.amount); }, 0);
    var locktimes = proofs.map(cidLocktimeOf);
    var soonest = locktimes.some(function (t) { return t === 0; }) ? 0 : Math.min.apply(null, locktimes);
    if (typeof noteLock === 'function') {
      var latest = locktimes.reduce(function (m, t) { return t > m ? t : m; }, 0);
      if (latest > 0) noteLock(latest);
    }
    /* At a mint this phone does not use: brought home, or, smaller than the fee
     * of that, waiting for more there. */
    if (!cidListedMint(mint)) {
      return cidForeign({ text: text, got: got, mint: mint, unit: unit, proofs: proofs, at: at, amount: amount, soonest: soonest,
                          kw: kw0, loaded: loaded || false, refuse: refuse, opts: o });
    }
    /* Kept (H2) only while its payer cannot have it back: every piece with a
     * locktime more than a day out. The row goes a day before the soonest. */
    /* `unchecked`: kept before the mint's keys have checked it, so a month at the most (RT-JS3) */
    var keep = function (why, unchecked) {
      if (!(soonest > 0) || soonest * 1000 - CID_DAY_S * 1000 <= Date.now()) {
        return refuse('it cannot be taken now and has no locktime far enough out to keep it for (' + why + ')');
      }
      try { cidInboxKeep(at, text, mint, soonest * 1000 - CID_DAY_S * 1000, false, !!unchecked); }
      catch (e) { return refuse('it could not be written down (' + ((e && e.message) || e) + ')'); }
      console.log('[foxy] ecash id: a delivery is kept until ' + why);
      return 'kept';
    };
    var kw = kw0;
    var sets = kw ? keysetsOf(mint, kw) : null;
    var known = !!sets && proofs.every(function (pr) { return typeof pr.id === 'string' && !!keysetUnit(mint, pr.id, kw, sets); });
    if (!kw || !known) {
      var here = !!wallet && canonicalMint(mintUrl || '') === mint;
      // a mint's keys are fetched for a delivery at a mint this phone uses, and never in a backoff
      if (!loaded && !here && wallet && routeOpen() && !cidBackedOff(mint)) {
        return tillMintLoad(mint, !!kw).then(function () {
          delete cidBackoff[mint];
          return cidArriveOne(text, o, true);
        }, function () {
          cidBackOff(mint);
          return keep('the keys of ' + hostOf(mint) + ' can be had', true);
        });
      }
      /* At the mint this phone is on: its keysets read again first, as `cidBare` does, once a minute at most; a mint that made a
       * new keyset since the phone last read them had a blinded delivery refused for good, and its payer waited a month for it
       * to come back (neon MED-14). A read that does not come keeps it; only one that came and still does not name it refuses. */
      if (here && !loaded) {
        var asked = cidKeysAsked[mint];
        var lately = !!asked && Date.now() - asked.at < CID_KEYS_AGAIN_MS;
        if (lately && asked.ok) return Promise.resolve(refuse('its pieces are not of ' + hostOf(mint) + '’s keysets'));
        if (lately || !routeOpen() || claimAway) return Promise.resolve(keep('this phone can read the keysets of ' + hostOf(mint) + ' again', true));
        cidKeysAsked[mint] = { at: Date.now(), ok: false };
        var uwA = unit !== 'sat' ? unitWalletNow(unit) : null;
        return keysReadAgain(mint).then(function (fresh) {
          if (!fresh) return keep('this phone can read the keysets of ' + hostOf(mint) + ' again', true);
          var unitRead = uwA && typeof uwA.loadMint === 'function'
            ? Promise.resolve().then(function () { return uwA.loadMint(true); }).then(function () { return true; }, function () { return false; }) : Promise.resolve(true);
          return unitRead.then(function (came) {
            if (!came) return keep('this phone can read the keysets of ' + hostOf(mint) + ' again', true);
            cidKeysAsked[mint] = { at: Date.now(), ok: true };
            return cidArriveOne(text, o, true);
          });
        });
      }
      if (here || loaded) return Promise.resolve(refuse('its pieces are not of ' + hostOf(mint) + '’s keysets'));
      return Promise.resolve(keep('this phone can fetch the keys of ' + hostOf(mint), true));
    }
    /* A keyset the mint lists with no keys here (retired: a page made since has none of it): its keys asked for by id, outside the
     * mint's backoff, and the delivery read again; not had, kept unchecked. It was refused as a signature that does not check out and
     * a kept copy dropped (RT-JS2). `loaded` 'keyset': asked for on this reading already. */
    var noKeys = keysMissingIds(kw, proofs);
    if (noKeys.length) {
      // (only an id the mint lists whole, in this unit; and only no answer keeps it: the mint's no is a no, review finding 1)
      if (!cidKeysetsFetchable(mint, unit, kw, sets, proofs, noKeys)) { key = at; return Promise.resolve(refuse('its pieces are not of ' + hostOf(mint) + '’s ' + unit + ' keysets')); }
      if (loaded === 'keyset' || !routeOpen() || cidBackedOff(mint)) return Promise.resolve(keep('the keys of a keyset of ' + hostOf(mint) + ' can be had', true));
      return keysFetchMissing(kw, noKeys).then(function (had) {
        if (had === 'no') { key = at; return refuse(hostOf(mint) + ' gave no keys for the keyset it names'); }
        if (had !== 'had') { cidBackOff(mint); return keep('the keys of a keyset of ' + hostOf(mint) + ' can be had', true); }
        delete cidBackoff[mint];
        return cidArriveOne(text, o, 'keyset');
      });
    }
    // from here every check is the mint's own keys': one that fails drops a kept copy
    key = at;
    var bad = cidMintProblem(mint, unit, kw, sets, proofs);
    if (bad) return Promise.resolve(refuse(bad));
    key = '';
    if (!wallet || !routeOpen() || claimAway) return Promise.resolve(keep('this phone is online'));
    return cidTakeIn({ got: got, proofs: proofs, mint: mint, unit: unit, at: at }).then(function (t) {
      if (t.taken) return 'taken';
      if (t.later) return keep(t.later);
      key = t.drop ? at : '';
      return t.seen ? 'seen' : refuse(t.why);
    });
    }
  }

  /* The pieces whose keys are not here name keysets the mint lists by that whole id, in the delivery's unit (`keysetsExact`), and every
   * piece is of the unit: asked before any keys are fetched. A prefix of a long id or another unit's keyset never brings keys, and kept
   * for them a made-up delivery held Seed Replace at a healthy mint (review of the RT-JS2 fix, finding 1). */
  function cidKeysetsFetchable(mint, unit, kw, sets, proofs, noKeys) {
    if (!proofs.every(function (pr) { return keysetUnit(mint, pr.id, kw, sets) === unit; })) return false;
    return keysetsExact(sets, proofs.filter(function (pr) { return noKeys.indexOf(pr.id) >= 0; }), unit);
  }

  /* The checks by the mint's own keys, in hand: every piece of a keyset of the
   * delivery's unit, and every DLEQ verifying. Why not, or ''. */
  function cidMintProblem(mint, unit, kw, sets, proofs) {
    if (!proofs.every(function (pr) { return keysetUnit(mint, pr.id, kw, sets) === unit; })) {
      return 'its pieces are not of ' + hostOf(mint) + '’s ' + unit + ' keysets';
    }
    if (!amountsIssued(kw, proofs)) return 'it holds an amount ' + hostOf(mint) + ' does not issue';
    var audit = dleqAudit(kw, proofs);
    if (audit.invalid || !mintSigned(kw, proofs, audit)) return 'the mint’s signature on it does not check out';
    return '';
  }

  /* One delivery whose every check by the mint's keys has passed, signed for by
   * the phone and swapped in at its mint (`receiveToken`, away from the mint the
   * phone is on where it is another). Resolves { taken, r, name }, or { later }
   * (it may be taken later: the words why), or { why, drop, seen } (never). */
  var cidShowSeq = 0;
  function cidTakeIn(d) {
    var proofs = d.proofs, mint = d.mint, unit = d.unit, at = d.at, got = d.got;
    // which delivery home's MONEY FOUND says, from arriving to paid or not landed (review of b34/home-connecting N1)
    // one per call, never from the pieces (a payer could make two of his own deliveries share a fingerprint)
    var cidShowKey = 'take-' + (++cidShowSeq);
    var held = cidHold(proofs);
    if (!held) return Promise.resolve({ seen: true, why: 'it is being taken already' });
    var free = held;
    /* Locked to its own blinded key alone, its locktime far enough out to take it now, and nothing else asked of it:
     * before the phone is asked to sign, not after, so nothing is signed for a delivery that is then refused (red team
     * 2026-11-22, EID-S5). */
    if (!proofs.every(function (pr) { return onlyLockedTo(pr, lockedTo(pr), { swapNow: true }); })) {
      free();
      return Promise.resolve({ why: 'it is not locked to one key alone, or its time lock is too near', drop: true });
    }
    var pieces = proofs.map(function (pr) { return { secret: pr.secret, e: String(pr.p2pk_e).toLowerCase() }; });
    return nativeJson('cashuIdSign', cidIndexed({ pieces: pieces }, got.ix), 60000).then(function (signedBy) {
      var sigs = Array.isArray(signedBy && signedBy.sigs) ? signedBy.sigs : [];
      if (sigs.length !== proofs.length) throw new Error('the phone’s signatures were not for what was asked');
      var CT = window.CashuTS;
      var signed = cidForMint(proofs, sigs);
      if (!signed.every(function (pr) { try { return CT.isP2PKSpendAuthorised(pr) === true; } catch (e) { return false; } })) {
        throw new Error('the phone’s signatures did not check out');
      }
      return cidFromName(got).then(function (name) {
        var token = encodeToken(mint, signed, unit);
        var memo = name ? 'From ' + name : 'From an Ecash ID';
        var away = canonicalMint(mintUrl || '') !== mint;
        /* Said at once as arriving: every check this phone can make has passed (the mint's keys and DLEQs, the lock, its
         * own signatures), and the mint's swap is what is left. Not counted anywhere until that lands, and never said as
         * received before it (`_onCashuIdPaid`). Not for one being brought home, which is said once it is home. */
        if (!d.quiet) {
          var coming = proofs.reduce(function (n, pr) { return n + satsOf(pr.amount); }, 0);
          console.log('[foxy] ecash id: a payment checked on this phone; the mint is swapping it');
          if (typeof FoxyWallet._onCashuIdArriving === 'function') {
            try { FoxyWallet._onCashuIdArriving({ unit: unit, amount: coming, name: name, mint: mint, key: cidShowKey }); } catch (x) {}
          }
        }
        /* On the circuit kept ready (`now`): somebody is waiting for this payment, and it is the first thing a return does.
         * Never `noPrecheck`: the mint's spent check stays, or ecash already spent, sent in a flood, would burn counters
         * whose gaps a restore has to walk. A drained one (`quiet`) is nobody's wait, and leaves the circuit to one that is. */
        // (held to the request rule: a replay of one taken already is refused, and burns, `requestTurned`)
        return requestTurned(mint, unit, away, function () { return FoxyWallet.receiveToken(token, { memo: memo, away: away, now: !d.quiet, runKind: 'ecash-id' }); }).then(function (r) {
          cidSeenAdd(proofs);
          cidInboxDrop(at);
          cidOfferDrop(at);
          if (r && r.hash) {
            // the ID it came to, for MY IDS and that ID's own HISTORY (`cidRowIx`)
            try { amendTx(r.hash, { memo: memo, cid: 'in', cidIx: cidIndexOf(got.ix) }); } catch (x) {}
            var note = got.note ? cidCleanName(String(got.note).slice(0, CID_NOTE_MAX)) : '';
            if (note) { try { FoxyWallet.tag(r.hash, { note: note }); } catch (x) {} }
          }
          console.log('[foxy] ecash id: a payment was taken in at ' + hostOf(mint));
          cidLandedSaid('a payment landed');
          return { taken: true, r: r, name: name };
        }, function (e) {
          var why = String((e && e.message) || e);
          /* Said as arriving and not landed now (whatever comes of it later): home's MONEY FOUND lets it go (26zd-home-connecting.js,
           * review of b34/home-connecting L1). Through the same door, marked. */
          if (!d.quiet && typeof FoxyWallet._onCashuIdArriving === 'function') {
            try { FoxyWallet._onCashuIdArriving({ unit: unit, amount: 0, name: name, mint: mint, notLanded: true, key: cidShowKey }); } catch (x) {}
          }
          /* Never dropped on one answer (review 2026-11-20, M1): only the mint's NUT-07 saying every piece is spent drops
           * it. Any other refusal keeps it (`later`), for the next listen, until a day before its locktime, when its
           * payer may have it back (`cidInboxRows`, `cidOfferRows`); one the mint could not verify is asked again with
           * the mint's keysets read again. */
          var later = function () {
            var reread = notIssued(e) ? keysReadAgain(mint) : Promise.resolve(false);
            return reread.then(function () { return { later: 'it can be taken (' + why.slice(0, 80) + ')' }; });
          };
          if (takenAlready(e, /already|spent/i)) {
            return spentAtMint(mint, unit, proofs).then(/** @returns {any} */ function (gone) {
              if (!gone) return later();
              cidSeenAdd(proofs);
              cidOfferDrop(at);
              return { why: 'the mint has it as spent already', drop: true };
            });
          }
          return later();
        });
      });
    }, function (e) {
      var why = String((e && e.message) || e);
      // the phone's own no: not locked to the key this seed derives for that E, which nothing will change
      if (/not locked to this Ecash ID|not a payment to this Ecash ID|bad request/i.test(why)) {
        cidOfferDrop(at);
        return { why: 'it is not locked to the key this phone works out from it (' + why.slice(0, 80) + ')', drop: true };
      }
      return { later: 'the phone can sign for it (' + why.slice(0, 80) + ')' };
    }).then(function (r) {
      free();
      // a payment being brought home is said once it is home (`cidCameHome`)
      if (r && r.taken && !d.quiet && typeof FoxyWallet._onCashuIdPaid === 'function') {
        try { FoxyWallet._onCashuIdPaid({ unit: unit, amount: r.r && r.r.amount, sats: r.r && r.r.sats, hash: r.r && r.r.hash, name: r.name, mint: mint, key: cidShowKey }); } catch (x) {}
      }
      return r;
    }, function (e) { free(); throw e; });
  }

  /* ---- a mint this phone does not use: the receiver's choice ----
   *
   * The money there is this phone's to take, and where it goes is its
   * receiver's to say. Before anything is signed or swapped the way home is
   * quoted (`cidHomeQuote`), and a card asks (26o-cashu-id.js):
   *
   *   BRING IT HOME   taken there and crossed to the default mint by the road a
   *                   payment taken at a payer's mint takes (`bringHome`,
   *                   `carryHome`, 04-lost-answers.js): sats as sats, dollars as
   *                   dollars at a default mint that issues them and as sats at
   *                   one that does not;
   *   KEEP IT THERE   taken there, and that mint is one this phone uses from now
   *                   on (`cidUseMint`);
   *   SEND IT BACK    taken there and paid straight back to its payer's ID, at the
   *                   same mint, as any payment to a contact (`cidSendBack`), where
   *                   the payer proved who it is and this phone knows where to send.
   *
   * Until it is answered it waits (`K.cidOffers`), listed in HISTORY. The card's
   * tick remembers the answer for that mint (`cidChoiceOf`), and a remembered one
   * runs without a card: "home" is what every one did before there was a card. A
   * mint whose way home cannot be quoted (a fake one, one that does not answer)
   * is backed off; a remembered "home" then takes nothing, and a card says BRING
   * IT HOME cannot be done and why. One smaller than its crossing's fee waits
   * until a later one at the same mint, in the same unit, makes the whole worth
   * crossing; its card still offers the other two. */
  function cidForeign(d) {
    var refuse = d.refuse, mint = d.mint, unit = d.unit;
    var o = d.opts || {};
    // the receiver's own answer, from the card: not counted against the hour's five, nor stopped by a backoff
    var decided = Object.prototype.hasOwnProperty.call(CID_CHOICES, o.choice) ? o.choice : '';
    if (!decided && cidOfferRows().some(function (r) { return r.key === d.at; })) return Promise.resolve('waiting');
    var drop = d.soonest > 0 ? d.soonest * 1000 - CID_DAY_S * 1000 : Date.now() + CID_LOCK_S * 1000;
    if (!(drop > Date.now())) return Promise.resolve(refuse('its payer can have it back within the day'));
    var home = canonicalMint(String(load(K.mint, '') || mintUrl || ''));
    if (!home || home === mint) return Promise.resolve(refuse('this phone has no mint of its own to bring it to'));
    /* Nothing is asked of that mint, or of this phone's own, until its receiver answers (red team EID-P2): with no
     * answer given and none remembered for that mint, it is written down as it came, unquoted, and the card asks.
     * A delivery that reached a mint it named at once told whoever runs that mint that this phone had opened Foxy,
     * and its invoice for the way home named this phone's default mint — for anyone who knows an ID, with no tap. */
    /* A remembered SEND IT BACK for a payer that did not prove who it is, or that this phone cannot send to, is no answer:
     * learnt first, on the phone (`cidWho`), so it is written down unquoted as one with none, and no mint is asked. */
    if (!decided && !d.who && cidChoiceOf(mint) === 'back') {
      return cidWho(d.got).then(function (who) { d.who = who; return cidForeign(d); });
    }
    var remembered = decided ? '' : cidChoiceOf(mint);
    if (remembered === 'back' && d.who && !d.who.back) remembered = '';
    if (!decided && !remembered) {
      /* Outside the same backoff as asking that mint, within a cap of five an hour of its own, and in at most three of the
       * ten places, never taking a checked one's (`cidOfferKeep`): nothing has checked it is money, and a stranger who knows
       * the ID, with no mint at all, could otherwise push every real payment waiting off the list, or use up the five an
       * hour a payment at a mint with a remembered answer asks it by. */
      if (cidBackedOff(mint)) return Promise.resolve(refuse(hostOf(mint) + ' failed a moment ago and is not asked again yet'));
      if (!cidForeignSpend(CID_FOREIGN_UNCHECKED)) return Promise.resolve(refuse('too many payments at mints this phone does not use have come in the last hour'));
      return (d.who ? Promise.resolve(d.who) : cidWho(d.got)).then(function (who) {
        /* (its drop date a month out at the most, whatever its locktime says: nothing has checked it, and the locktime is the
         * payer's word, neon HIGH-11) */
        var row = { key: d.at, body: d.text, at: Date.now(), mint: mint, unit: unit, amount: d.amount, name: who.name,
                    from: who.back ? who.back.id : '', drop: Math.min(drop, Date.now() + CID_UNCHECKED_KEEP_S * 1000), unchecked: true,
                    q: { lands: 0, toUnit: '', fee: 0, why: '', unquoted: true, at: Date.now() } };
        var kept = false;
        try { kept = cidOfferKeep(row); } catch (e) { kept = false; }
        if (!kept) return refuse('it could not be written down to wait for its receiver');
        console.log('[foxy] ecash id: a payment at ' + hostOf(mint) + ', a mint this phone does not use, waits for its receiver;'
          + ' nothing is asked of that mint until they answer');
        cidHistoryChanged();
        if (typeof FoxyWallet._onCashuIdOffer === 'function') {
          var mine = cidOfferRows().filter(function (r) { return r.key === d.at; })[0];
          if (mine) { try { FoxyWallet._onCashuIdOffer(cidOfferView(mine)); } catch (x) {} }
        }
        return 'waiting';
      });
    }
    /* BRING IT HOME on one never quoted asks the way home first, and the card shows its fee before anything is taken: as
     * its row says, or as the card pressed said (`o.unquoted`, the view the app showed), whatever another's quote wrote. */
    var unquoted = decided === 'home' && (o.unquoted === true
      || cidOfferRows().some(function (r) { return r.key === d.at && r.q && r.q.unquoted; }));
    if (!wallet || !routeOpen() || claimAway) return Promise.resolve(refuse('it is at a mint this phone does not use, and cannot be looked at now (the relays still hold it)'));
    if (!decided && cidBackedOff(mint)) return Promise.resolve(refuse(hostOf(mint) + ' failed a moment ago and is not asked again yet'));
    if (!d.loaded) {
      if (!decided && !cidForeignSpend()) return Promise.resolve(refuse('too many payments at mints this phone does not use have come in the last hour'));
      return tillMintLoad(mint, true).then(function () {
        delete cidBackoff[mint];
        return cidArriveOne(d.text, o, true);
      }, function (e) {
        cidBackOff(mint);
        return refuse('the keys of ' + hostOf(mint) + ' did not come (' + String((e && e.message) || e).slice(0, 80) + ')');
      });
    }
    var kw = d.kw;
    var sets = kw ? keysetsOf(mint, kw) : null;
    // one written down unchecked (above) that its mint's own keys now refuse is let go: it was never money
    if (!kw || !sets || !d.proofs.every(function (pr) { return typeof pr.id === 'string' && !!keysetUnit(mint, pr.id, kw, sets); })) {
      cidBackOff(mint);
      cidOfferDrop(d.at);
      return Promise.resolve(refuse('its pieces are not of ' + hostOf(mint) + '’s keysets'));
    }
    /* A keyset of it the mint lists with no keys here (retired): its keys asked for by id first; not had, nothing is let go and the
     * relays and the offer row still hold it (RT-JS2). */
    var noKeysF = keysMissingIds(kw, d.proofs);
    if (noKeysF.length && !cidKeysetsFetchable(mint, unit, kw, sets, d.proofs, noKeysF)) {
      cidBackOff(mint);
      cidOfferDrop(d.at);
      return Promise.resolve(refuse('its pieces are not of ' + hostOf(mint) + '’s ' + unit + ' keysets'));
    }
    return keysFetchMissing(kw, noKeysF).then(function (had) {
      if (had === 'no') { cidBackOff(mint); cidOfferDrop(d.at); return refuse(hostOf(mint) + ' gave no keys for the keyset it names'); }
      if (had !== 'had') { cidBackOff(mint); return refuse('the keys of a keyset of ' + hostOf(mint) + ' it is in did not come'); }
      var bad = cidMintProblem(mint, unit, kw, sets, d.proofs);
      if (bad) { cidBackOff(mint); cidOfferDrop(d.at); return refuse(bad); }
      var item = { text: d.text, got: d.got, proofs: d.proofs, at: d.at, amount: d.amount, opts: o };
      return cidWho(d.got).then(function (who) {
        var choice = decided || cidChoiceOf(mint);
        // a remembered SEND IT BACK for a payer this phone cannot send to: the card asks instead
        if (choice === 'back' && !who.back) {
          if (decided) return refuse('its payer did not prove who it is, so it cannot be sent back');
          choice = '';
        }
        if (choice === 'keep') return cidKeepThere(item, mint, unit);
        if (choice === 'back') return cidSendBack(item, mint, unit, home, who);
        // what waits at the same mint in the same unit, read again by its keys: the whole is what the way home is quoted for
        var items = /** @type {any[]} */ ([item]);
        cidOfferRows().forEach(function (r) {
          if (r.mint !== mint || r.key === d.at || (unitOf(r.unit) || 'sat') !== unit) return;
          var g = cidReadDelivery(r.body, kw);
          var ps = g.why ? [] : g.proofs;
          // (one in a keyset whose keys are not here, retired: left waiting as it is, neither let go nor counted, RT-JS2)
          if (ps.length && keysMissingIds(kw, ps).length) return;
          if (!ps.length || ps.some(function (pr) { return !!cidProofProblem(pr); }) || cidMintProblem(mint, unit, kw, sets, ps)) {
            cidOfferDrop(r.key);
            console.warn('[foxy] ecash id: a payment waiting at ' + hostOf(mint) + ' no longer checks out; let go');
            return;
          }
          items.push({ text: r.body, got: g, proofs: ps, at: r.key, amount: ps.reduce(function (n, pr) { return n + satsOf(pr.amount); }, 0) });
        });
        var total = items.reduce(function (n, it) { return n + it.amount; }, 0);
        var pieces = items.reduce(function (n, it) { return n + it.proofs.length; }, 0);
        // it waits, with what the way home was quoted at, and the card is raised where nobody has chosen yet
        var wait = function (q) {
          var row = { key: d.at, body: d.text, at: Date.now(), mint: mint, unit: unit, amount: d.amount, name: who.name,
                      from: who.back ? who.back.id : '', drop: drop, q: q };
          var kept = false;
          try { kept = cidOfferKeep(row); } catch (e) { kept = false; }
          if (!kept) return refuse('it could not be written down to wait for its receiver');
          cidOfferQuoteAll(mint, unit, q, d.at);
          console.log('[foxy] ecash id: a payment at ' + hostOf(mint) + ', a mint this phone does not use, waits'
            + (q.lands > 0 ? ' for its receiver to choose' : ' (' + q.why + ')'));
          cidHistoryChanged();
          if (!choice && typeof FoxyWallet._onCashuIdOffer === 'function') {
            var mine = cidOfferRows().filter(function (r) { return r.key === d.at; })[0];
            if (mine) { try { FoxyWallet._onCashuIdOffer(cidOfferView(mine)); } catch (x) {} }
          }
          o.said = q.why || '';
          return 'waiting';
        };
        return cidHomeQuote(mint, home, unit, total, pieces, kw).then(function (q) {
          if (choice === 'home' && q.lands > 0 && !unquoted) return cidBringHome(mint, home, items, unit, q);
          return wait(q);
        }, function (e) {
          cidBackOff(mint);
          var why = 'The way home from ' + hostOf(mint) + ' could not be quoted: ' + String((e && e.message) || e).slice(0, 100);
          // remembered, or asked for: nothing is taken (the relays still hold it); otherwise the card says why
          if (choice === 'home' && !decided) return refuse(why + ', so nothing was taken');
          return wait({ lands: 0, toUnit: '', fee: 0, why: why, at: Date.now() });
        });
      });
    });
  }

  /* The unit a payment in `unit` lands in at `home`: sats as sats, and dollars
   * as dollars where home issues them on an active keyset, else as sats. */
  function cidHomeUnit(home, unit) {
    if ((unitOf(unit) || 'sat') === 'sat') return 'sat';
    var here = wallet && canonicalMint(mintUrl || '') === canonicalMint(home) ? wallet : undefined;
    return unitsOf(canonicalMint(home), here).indexOf('usd') >= 0 ? 'usd' : 'sat';
  }

  var CID_TOO_SMALL = 'Too small to bring home: the fee would take all of it.';

  /* The way home for `total` (in `unit`) taken at `from`, quoted before
   * anything is signed: what would land at `home` (`lands`, in `toUnit`) after
   * the crossing's whole cost, which is the invoice's reserve, both mints' fees
   * for spending the pieces, and the swap that takes them in; and that cost
   * less what lands is worth, in `unit` (`fee`). Asked of both mints with
   * nothing in hand (`transferQuote`'s `quoteOnly`), stepped down as
   * `carryPlan` steps until the cost fits inside the total: by what it is over
   * in one unit, and in proportion across two, from a first figure in the
   * landing unit that a quote for 10,000 sats prices. `lands` 0, with `why`,
   * where it does not fit. Rejects where a mint cannot quote it. */
  function cidHomeQuote(from, home, unit, total, pieces, kw) {
    var toUnit = cidHomeUnit(home, unit);
    var takeFee = 0;
    try { takeFee = Number(feeForInputs(kw, Math.max(1, pieces))) || 0; } catch (e) { takeFee = 0; }
    var how = /** @type {any} */ ({ to: home, quoteOnly: true });
    if (unit !== 'sat') how.unit = unit;
    if (toUnit !== 'sat') how.toUnit = toUnit;
    var small = { lands: 0, toUnit: toUnit, fee: 0, why: CID_TOO_SMALL, small: true, at: Date.now() };
    var step = function (want, n) {
      if (!(want > 0)) return Promise.resolve(small);
      return FoxyWallet.transferQuote(from, want, how).then(function (plan) {
        var cost = Number(plan.gross) + (Number(plan.inPadSats) || 0) + takeFee;
        var over = cost - total;
        if (over > 0 && n < 4) return step(unit === toUnit ? want - over : Math.min(want - 1, Math.floor(want * total / cost)), n + 1);
        if (over > 0) return small;
        var worth = unit === toUnit ? want : Math.round(Number(plan.amountUnit) || 0);
        return { lands: want, toUnit: toUnit, fee: Math.max(0, cost - worth), why: '', small: false, at: Date.now() };
      });
    };
    if (!(total - takeFee > 0)) return Promise.resolve(small);
    if (unit === toUnit) return step(total - takeFee, 0);
    // dollars to sats: a first figure from what 10,000 sats cost at that mint, in its cents
    var PROBE = 10000;
    return FoxyWallet.transferQuote(from, PROBE, how).then(function (plan) {
      var each = Number(plan.amountUnit) || 0;
      if (!(each > 0)) throw new Error(hostOf(from) + ' gave no price for the way home');
      return step(Math.floor((total - takeFee) * PROBE / each), 0);
    });
  }

  /* Every item taken at `mint` (signed for, swapped in there, in `unit`), and the
   * sum carried home as one payment (`bringHome`), whose history row at home says
   * who sent it, from where, what it landed as, and the fee (`cidCameHome`).
   * Resolves 'taken' once it is home, 'away' when it is this phone's at that
   * mint and the walk home is left to `carryResume`, 'refused' when nothing
   * could be taken. */
  function cidBringHome(mint, home, items, unit, q) {
    var before = sumProofs(proofs(mint, unit));
    // its visit puts it in this phone's lists; it is still not a mint this phone uses (`cidListedMint`)
    cidBroughtNote(mint);
    var kept = 0, hash = '', name = '';
    return items.reduce(function (chain, it) {
      return chain.then(function () {
        return cidTakeIn({ got: it.got, proofs: it.proofs, mint: mint, unit: unit, at: it.at, quiet: true }).then(function (t) {
          if (t.taken) {
            kept += Math.round(satsOf(t.r && (t.r.amount != null ? t.r.amount : t.r.sats))) || 0;
            if (!hash && t.r && t.r.hash) hash = t.r.hash;
            if (!name && t.name) name = t.name;
            return;
          }
          /* a waiting one that cannot be taken any more (its payer took it back, or the mint says no) goes; one that may be taken
           * later (a passing failure) stays: dropped, its receiver missed it and its payer had it back only at its locktime (neon MED-13) */
          if (it.at !== items[0].at && t.drop) cidOfferDrop(it.at);
          console.warn('[foxy] ecash id: a payment at ' + hostOf(mint) + ' was not taken: ' + (t.why || t.later || 'it is being taken'));
        });
      });
    }, Promise.resolve()).then(function () {
      if (!(kept > 0)) return 'refused';
      return cidCarry({ mint: mint, home: home, unit: unit, toUnit: q && q.toUnit, amount: kept, guess: q && q.lands,
                        before: before, name: name, hash: hash });
    });
  }

  /* `bringHome`: money this phone holds at a mint it does not use, `amount` in
   * `unit`, carried home to the default mint as one payment, by the carry-home
   * job (04-lost-answers.js), so a crossing that dies after the melt is finished
   * on the next launch, connection or return (`carryResume`, `finishMove`). It
   * lands in `toUnit`: by default dollars as dollars where home issues them, and
   * everything else as sats. Its row at home is written by `cidCameHome`, with
   * `name` ("an Ecash ID" without one). Resolves 'taken' once it is home, or
   * 'away' when it is still at that mint, this phone's, for the walk home to
   * finish. Never rejects. */
  function cidCarry(dl) {
    var mint = canonicalMint(String(dl.mint || ''));
    var unit = unitOf(dl.unit) || 'sat';
    var home = canonicalMint(String(dl.home || load(K.mint, '') || mintUrl || ''));
    var kept = Math.round(satsOf(dl.amount) || 0);
    if (!mint || !home || mint === home || !(kept > 0)) return Promise.resolve('refused');
    var toUnit = unitOf(dl.toUnit) || cidHomeUnit(home, unit);
    var job = /** @type {any} */ ({ id: 'cid' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36),
                home: home, from: mint, net: 0, ask: kept, kept: kept, state: 'paid', paidAt: Date.now(), at: Date.now(),
                unit: unit, hash: String(dl.hash || ''),
                cid: { name: String(dl.name || ''), before: Number(dl.before) || 0 } });
    if (toUnit !== 'sat') job.toUnit = toUnit;
    // across units, the first figure is in the landing unit (`carryPlan`)
    if (toUnit !== unit && Number(dl.guess) > 0) job.guess = Math.round(Number(dl.guess));
    var said = function (n, u) { return u === 'usd' ? cidSaid(n, 'usd') : n + ' sats'; };
    try { putCarryJob(job, true); }
    catch (e) {
      console.warn('[foxy] ecash id: ' + said(kept, unit) + ' taken at ' + hostOf(mint) + ' could not be written down to bring home; they stay there');
      return Promise.resolve('away');
    }
    console.log('[foxy] ecash id: ' + said(kept, unit) + ' taken at ' + hostOf(mint) + ', a mint this phone does not use; bringing them home'
      + (toUnit !== unit ? ' as ' + (toUnit === 'usd' ? 'dollars' : 'sats') : ''));
    return FoxyWallet.carryHome(job.id, null, function () {}, {}).then(function (r) {
      var state = String((r && r.state) || '');
      if (state === 'home') return 'taken';
      console.warn('[foxy] ecash id: the payment from ' + hostOf(mint) + ' is not home yet (' + state + (r && r.why ? ': ' + String(r.why).slice(0, 80) : '') + ')');
      return 'away';
    }, function () { return 'away'; });
  }

  // an amount in words for a history row: "3,901 sats", "1 sat", "$2.94"
  function cidSaid(n, unit) {
    var v = Math.round(Number(n) || 0);
    if ((unitOf(unit) || 'sat') === 'usd') {
      return (v < 0 ? '-$' : '$') + (Math.abs(v) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    return v.toLocaleString('en-US') + (v === 1 ? ' sat' : ' sats');
  }

  /* A payment taken at another mint has landed at home (`carryGo`, or late by
   * `moveLanded`): its row at home says who sent it, where it came from, and
   * what bringing it cost, in the unit it left in: what it was, less any change
   * the route's reserve left at that mint, less what landed was worth there (the
   * same figure in one unit; across two, what the invoice cost at that mint).
   * Sats that land as sats keep the row they always had ("…, fee 2 sats"); a
   * crossing from dollars says what it landed as ("…, as 3,901 sats, fee $0.06"). */
  function cidCameHome(job, quote, sats, done) {
    var c = job && job.cid;
    if (!c) return;
    var ju = unitOf(job.unit) || 'sat', tu = unitOf(job.toUnit) || 'sat';
    var kept = Math.round(Number(job.kept) || 0);
    var landed = Math.round(Number(sats) || 0);
    var left = done ? sumProofs(proofs(canonicalMint(job.from), ju)) : 0;
    var base = done ? Math.round(Number(c.before) || 0) : 0;
    var worth = ju === tu ? landed : Math.round(Number(job.priceUnit) || 0);
    var fee = Math.max(0, base + kept - (done ? left : 0) - worth);
    var who = c.name || 'an Ecash ID';
    var memo = ju === 'sat' && tu === 'sat'
      ? 'From ' + who + ', came home from ' + hostOf(job.from) + ', fee ' + fee + (fee === 1 ? ' sat' : ' sats')
      : 'From ' + who + ', came home from ' + hostOf(job.from) + ' as ' + cidSaid(landed, tu) + ', fee ' + cidSaid(fee, ju);
    /* The leg that landed at home: the payment is counted once, on the row where it was taken in (`cidRowIx`), so this
     * one is marked as the walk home. */
    try { amendTx(quote, { memo: memo, cid: 'in', cidHome: true }); } catch (x) {}
    if (job.hash) { try { amendTx(job.hash, { memo: 'From ' + who + ', brought home', cid: 'in' }); } catch (x) {} }
    console.log('[foxy] ecash id: a payment from ' + hostOf(job.from) + ' came home, ' + cidSaid(landed, tu) + ', fee ' + cidSaid(fee, ju));
    cidHistoryChanged();
    if (typeof FoxyWallet._onCashuIdPaid === 'function') {
      try {
        FoxyWallet._onCashuIdPaid({ unit: tu, amount: landed, sats: tu === 'sat' ? landed : 0, hash: quote, name: c.name || '',
                                    mint: canonicalMint(job.home), fee: fee, feeUnit: ju });
      } catch (x) {}
    }
  }

  /* KEEP IT THERE: the mint becomes one this phone uses (`cidUseMint`), and this
   * delivery is taken as one at any of its mints is, swapped in there where the
   * phone is not; so is every other one waiting there. 'there' once taken. */
  function cidKeepThere(item, mint, unit) {
    cidUseMint(mint);
    var took = function (body, at) {
      return cidArriveOne(body, {}, true).then(function (r) {
        // taken, kept for when it can be, or refused: no longer for its receiver to decide either way
        cidOfferDrop(at);
        return r;
      });
    };
    return took(item.text, item.at).then(function (r) {
      var others = cidOfferRows().filter(function (x) { return x.mint === mint; });
      return others.reduce(function (chain, x) { return chain.then(function () { return took(x.body, x.key); }); }, Promise.resolve()).then(function () {
        cidHistoryChanged();
        console.log('[foxy] ecash id: a payment at ' + hostOf(mint) + ' is kept there (' + r + ')');
        return r === 'taken' ? 'there' : r;
      });
    });
  }

  /* SEND IT BACK: taken at that mint, and at once paid back to its payer's ID at
   * the same mint, as a payment to a contact is (`cidPay`: a one-time key, a
   * locktime, a refund key, its copy to this seed's recovery key), for what was
   * taken less what that mint charges to make it (`changeFromPile`). No
   * crossing, and no fee but the mint's own. A pay-back that fails after the
   * take leaves the money at that mint, this phone's, and the mint is one it
   * uses from then on; the row says so. 'back' once it is on its way to them,
   * 'there' when it stayed. */
  function cidSendBack(item, mint, unit, home, who) {
    var o = item.opts || {};
    var to = who.back;
    var name = cidCleanName(who.name || to.name) || 'an Ecash ID';
    return cidTakeIn({ got: item.got, proofs: item.proofs, mint: mint, unit: unit, at: item.at, quiet: true }).then(function (t) {
      if (!t.taken) {
        if (t.later) return 'waiting';
        return t.seen ? 'seen' : 'refused';
      }
      cidOfferDrop(item.at);
      var kept = Math.round(satsOf(t.r && (t.r.amount != null ? t.r.amount : t.r.sats))) || 0;
      var hash = (t.r && t.r.hash) || '';
      var from = 'From ' + (t.name || name);
      // the visit puts it in this phone's lists; it is still not a mint this phone uses, unless the money stays there
      if (!cidListedMint(mint)) cidBroughtNote(mint);
      var stayed = function (e) {
        var why = String(FoxyWallet.reason ? FoxyWallet.reason(e) : ((e && e.message) || e)).slice(0, 120);
        cidUseMint(mint);
        if (hash) { try { amendTx(hash, { memo: from + ', kept at ' + hostOf(mint) + ': it could not be sent back', cid: 'in' }); } catch (x) {} }
        console.warn('[foxy] ecash id: a payment could not be sent back; it stays at ' + hostOf(mint) + ': ' + why);
        o.said = why;
        return 'there';
      };
      return carryVisit(mint).then(function () {
        return unit === 'sat' ? wallet : unitWalletLocal(unit);
      }).then(function (w) {
        var back = changeFromPile(w, kept, unit);
        if (!(back > 0)) throw new Error('What came is too small to send back after ' + hostOf(mint) + '’s fee.');
        // named as the ID the payment came to: its payer holds that one, so the payment back tells them nothing new
        return cidPay(to.id, back, { unit: unit, name: name, memo: 'Sent back to ' + name, read: { id: to.id, nostr: to.nostr }, as: cidIndexOf(item.got && item.got.ix) });
      }).then(function () {
        if (hash) { try { amendTx(hash, { memo: from + ', sent back', cid: 'in' }); } catch (x) {} }
        console.log('[foxy] ecash id: a payment at ' + hostOf(mint) + ' was sent back to its payer');
        return 'back';
      }, stayed).then(function (r) {
        return carryGoHome(home).then(function () { cidHistoryChanged(); return r; });
      });
    });
  }

  /* The receiver's answer on the card: 'home', 'keep' or 'back' for the waiting
   * delivery `key`, remembered for its mint with `always`. One at a time, with
   * the deliveries (`cidArrived`). Resolves { state, why }: the states of
   * `cidArriveOne`, and 'gone' for one no longer waiting. Never rejects. */
  function cidDecide(key, choice, always, how) {
    var run = cidArriving.then(function () {
      var row = cidOfferRows().filter(function (r) { return r.key === key; })[0];
      if (!row) return { state: 'gone', why: 'That payment is no longer waiting.' };
      if (!Object.prototype.hasOwnProperty.call(CID_CHOICES, choice)) return { state: 'refused', why: 'Foxy does not know that answer.' };
      if (choice === 'back' && !(row.from && cidBackTo(row.from))) {
        return { state: 'refused', why: 'Its payer did not say who it is, so it cannot be sent back.' };
      }
      if (!wallet || !routeOpen()) return { state: 'later', why: 'This needs a connection. It waits until there is one.' };
      var o = /** @type {any} */ ({ choice: choice });
      // the card pressed showed no fee: BRING IT HOME asks it first, whatever the row says now
      if (choice === 'home' && how && how.unquoted === true) o.unquoted = true;
      return cidArriveOne(row.body, o).then(function (state) {
        /* "always" for the mint saved only once this payment went that way (its quote and checks held): saved first, a choice that then
         * failed was made for every later payment from that mint (external audit 2026-11-23). Each choice by its own success: BRING IT
         * HOME 'taken', KEEP IT THERE 'there', SEND IT BACK 'back' ('there' for it is a pay-back that failed); never 'kept', which is a
         * payment put off (review of the audit fixes, 3) */
        var went = { home: 'taken', keep: 'there', back: 'back' };
        if (always && state === went[choice]) cidChoiceSet(row.mint, choice);
        cidHistoryChanged();
        var still = cidOfferRows().filter(function (r) { return r.key === key; })[0];
        return { state: state, why: String(o.said || (still && still.q && still.q.why) || ''), view: still ? cidOfferView(still) : null };
      });
    }).then(null, function (e) {
      return { state: 'refused', why: String((e && e.message) || e) };
    });
    cidArriving = run.then(function () {}, function () {});
    return run;
  }

  /* What was kept for later, taken now that there is a route: not a row whose
   * mint is in its backoff, which would only be kept again. */
  /* A row read CID_TRIES_MOST times without coming to an answer (the page killed or reloaded inside it, the mint slow) is
   * read after every other row, so it holds up none of them; it is never set aside for that, since a cut-off reading is no
   * answer and a real payment was let go so at its payer's locktime (review R1). A delivery refused for good goes by its
   * refusal (`cidArriveOne`). Counted before each reading; an answer clears it. */
  var CID_TRIES_MOST = 3;
  function cidInboxTry(key, open) {
    var rows = cidRowsOf(K.cidInbox), row = rows.filter(function (x) { return x.key === key; })[0];
    if (!row) return false;
    row.tries = open ? (Number(row.tries) || 0) + 1 : 0;
    save(K.cidInbox, rows);
    return true;
  }
  /* ANY WALLET payments kept to be read again (`pool`) are read in a random order among themselves, and one of them, at random, is
   * given the hour's pass (`cidPoolPassDue`): forged ones kept first were read first, and three refusals shut the request's gate
   * again at every reading, so an honest payment with no DLEQ never reached the swap (review of b5/request-burn, fix 1). */
  function cidDrain() {
    var rows = cidInboxRows();
    if (!rows.length || !wallet || !routeOpen()) return Promise.resolve(0);
    var took = 0;
    var cutOff = function (r) { return (Number(r.tries) || 0) >= CID_TRIES_MOST ? 1 : 0; };
    var order = {};
    var pool = rows.filter(function (r) { return r.pool === true; });
    pool.forEach(function (r) { order[r.key] = cidRandomBelow(1e9); });
    var pass = pool.length && cidPoolPassDue() ? pool[cidRandomBelow(pool.length)].key : '';
    var sorted = rows.slice().sort(function (a, b) {
      return (cutOff(a) - cutOff(b)) || ((order[a.key] || 0) - (order[b.key] || 0));
    });
    return sorted.reduce(function (chain, r) {
      return chain.then(function () {
        if (r.mint && cidBackedOff(r.mint)) return null;
        if (!cidInboxTry(r.key, true)) return null;
        return cidArrived(r.body, r.key === pass ? { pass: true } : undefined).then(function (got) { cidInboxTry(r.key, false); if (got === 'taken') took += 1; },
          function () { cidInboxTry(r.key, false); });
      });
    }, Promise.resolve()).then(function () { return took; });
  }

  /* ---- ANY WALLET: a standard payment request, for a wallet that cannot blind ----
   *
   * MY ECASH ID's second button. A NUT-18 request (`creqA…`) any Cashu wallet pays today: no amount, the unit the
   * phone is in, this phone's mints that honour a lock (the default first), locked (NUT-11 through `nut10`) to a fresh
   * key from the seed-derived lock pool (`takeLockKey`, the key a receive request takes, filed as `cid-any-<id>`), and
   * a Nostr transport to a key of the request's own (`cidAnyKey`: the delivery key moved by the request's id, listened
   * for a year), its nprofile naming the three relays its inbox listens on. Every
   * opening takes a new key, so no two payers lock to the same one and the mint sees a key once; a key handed out
   * twice (a code shown again, a payer that pays twice) still opens what is locked to it, once per delivery. The
   * payment arrives on the ID's inbox as a NUT-18 payload with no E, and is taken as any ecash locked to this seed
   * (`cidPoolTake`, `receiveToken`) by its row; a key no ANY WALLET row names is refused, never walked for (`cidWalkSpend`). */
  // NostrDelivery.fallbackRelays, the three the ANY WALLET inbox listens on, all at once (the ID's day inbox, one relay at a
  // time, skips relay.damus.io: NostrInbox.notListened, Build 30); tests/cashu-id-any.js holds the two the same
  var CID_RELAYS = ['wss://relay.damus.io', 'wss://relay.primal.net', 'wss://relay.minibits.cash'];
  var CID_ANY = 'cid-any-';
  var CID_ANY_MINTS = 5;
  var CID_WALKS = 'foxy.cid.walks';
  var CID_WALKS_MAX = 5;

  /* The mints a request names: the default first, then the one the phone is on and the others it has connected to,
   * each one this phone uses, that issues the unit and that honours a lock; at most five. */
  function cidAnyMints(unit) {
    var home = canonicalMint(String(load(K.mint, '') || mintUrl || ''));
    var here = canonicalMint(String(mintUrl || ''));
    var all = [home, here];
    var known = load(K.mints, []);
    if (Array.isArray(known)) all = all.concat(known);
    var out = [];
    all.forEach(function (u) {
      var m = canonicalMint(String(u || ''));
      if (!m || out.indexOf(m) >= 0 || out.length >= CID_ANY_MINTS || mintUrlProblem(m) || !cidListedMint(m)) return;
      var has = unitsOf(m);
      if (unit === 'sat' ? (has.length > 0 && has.indexOf('sat') < 0) : has.indexOf(unit) < 0) return;
      if (!tillMintLocks(m)) return;
      out.push(m);
    });
    return out;
  }

  /* The request: { text, id, pub, unit, mints, target }. Rejects with the sentence to show. */
  function cidAnyRequest(opts) {
    var o = opts || {};
    var CT = window.CashuTS;
    var unit = unitOf(o.unit || 'sat');
    if (unit !== 'sat' && unit !== 'usd') return Promise.reject(new Error('Foxy asks only in sats or dollars.'));
    if (!CT || !CT.PaymentRequest || !wallet || !mintUrl) return Promise.reject(new Error('Connect to a mint first.'));
    if (claimAway) return Promise.reject(new Error('Foxy is finishing a payment at another mint. Try again in a moment.'));
    return cidMine().then(function (mine) {
      var mints = cidAnyMints(unit);
      if (!mints.length) {
        throw new Error(unit === 'usd' ? 'None of your mints takes dollars locked to a key.' : 'None of your mints honours a payment locked to a key.');
      }
      return primeLockPool().then(function () {
        var idBytes = new Uint8Array(4);
        (window.crypto || window.msCrypto).getRandomValues(idBytes);
        var id = hexOf(idBytes);
        var pub = String(takeLockKey(CID_ANY + id, { unit: unit, amount: 0 }) || '').toLowerCase();
        // and the pool filled behind it, so the next opening has one
        primeLockPool();
        if (!CID_HEX33.test(pub)) throw new Error('No key to lock it to could be made. Try again in a moment.');
        // a key of this request's own, which the phone listens on for a year (`cidAnyKeep`): never the delivery key
        var target = cidNprofile(cidAnyKey(mine.nostr, id), CID_RELAYS);
        cidAnyKeep(id);
        var transport = [{ type: CT.PaymentRequestTransportType.NOSTR, target: target, tags: [['n', '17']] }];
        var text = new CT.PaymentRequest(transport, id, undefined, unit, mints, undefined, true,
                                         { kind: 'P2PK', data: pub, tags: [] }).toEncodedRequest();
        // a payment to it comes to the ID's inbox: the phone listens from now on
        cidMarkInUse();
        Promise.resolve(cidListenNow()).then(null, function () {});
        console.log('[foxy] ecash id: ANY WALLET: a request at ' + mints.length + ' mint(s) in ' + unit + ', locked to a fresh key of the pool');
        return { text: text, id: id, pub: pub, unit: unit, mints: mints, target: target };
      });
    });
  }

  // a proof with no E, P2PK-locked to one key that is not this phone's ID: what a wallet paying ANY WALLET sends
  function cidPoolShaped(got, proofs) {
    if (got.E) return false;
    return proofs.every(function (pr) {
      return pr && typeof pr === 'object' && !pr.p2pk_e && CID_HEX33.test(String(lockedTo(pr) || '').toLowerCase());
    });
  }

  // whether a lock row of this phone's names `pub`
  /* (an ANY WALLET request's row alone, `cid-any-`: any row matched, so a sat locked to a card's refund key or an old request's
   * key, sent to an ID, was swapped with no limit, and the mint's word on it told the sender the two were one wallet's. Any
   * other key of this seed is found by the walk, five an hour, neon HIGH-04) */
  function cidPoolNamed(pub) {
    var all = lockKeys();
    return Object.keys(all).some(function (k) { return k.indexOf(CID_ANY) === 0 && lockPubOf(all[k]) === pub; });
  }

  /* The ANY WALLET row that names `pub` (its key in `foxy.req.lockkeys`), or ''. */
  function cidPoolRow(pub) {
    var all = lockKeys();
    return Object.keys(all).filter(function (k) { return k.indexOf(CID_ANY) === 0 && lockPubOf(all[k]) === pub; })[0] || '';
  }

  /* ANY WALLET's request takes the request rule (07-request-delivery.js, review of the outside audit C, B4-H10). Its key is
   * published and listened on for a year, and anyone holding the code can deliver forged pieces locked to it (a real keyset,
   * an amount it issues, a C on the curve): each went to the swap, was refused, and left its counters unsigned, 65 a delivery
   * and past the restore gap after about sixteen. Now:
   *   - its swaps take a turn as a request's do (`requestTurn`, `requestSwapOut`), their refusals add to the run of that mint
   *     and unit (the ledger of counters reserved, `counterOutRun`), a landing ends it, and a heal or the stop come as they do for a request;
   *   - refusals are counted by the request (`foxy.cid.poolrefused`, by its row): from REQUEST_REFUSED_MOST in the day after
   *     the last, as a request after its third, only pieces whose mint's signature is proved here (`mintSigned`) go to the swap.
   * A delivery not swapped for either reason is kept in the inbox (`cidInboxKeep`) while its request's lock row lives
   * (`cidPoolLives`), and read again at each listen in a random order, never dropped by its date: it is locked to this phone,
   * and the relays are not asked for it again. With no room to keep it, its request is asked of the relays again instead
   * (`cidAnyOwe`). The day's end, a landing at the request, a heal, or the hour's pass (`cidPoolPassDue`, one kept row chosen
   * at random) lets it through; one the mint refuses as unverified over days is let go (`cidPoolKeptRefused`; review of
   * b5/request-burn, fix 1). One that cannot be refused (locked to its key alone with no locktime, its signature proved)
   * skips the gate and the turn, so it lands while the run is stopped, and ends the run (fix 3). */
  var CID_POOL_REFUSED = 'foxy.cid.poolrefused';
  var CID_POOL_REST_MS = 24 * 60 * 60 * 1000;
  function cidPoolRefusals(row) {
    var all = load(CID_POOL_REFUSED, {});
    var r = all && typeof all === 'object' ? all[row] : null;
    var n = Number(r && r.n), at = Number(r && r.at);
    if (!(n > 0) || !(at > 0)) return 0;
    var since = Date.now() - at;
    return since >= 0 && since < CID_POOL_REST_MS ? n : 0;
  }
  function cidPoolRefusedNote(row, clear) {
    var all = load(CID_POOL_REFUSED, {});
    if (!all || typeof all !== 'object' || Array.isArray(all)) all = {};
    if (clear) { if (!all[row]) return; delete all[row]; }
    else all[row] = { n: cidPoolRefusals(row) + 1, at: Date.now() };
    Object.keys(all).forEach(function (k) { if (!lockKeys()[k]) delete all[k]; });
    if (!save(CID_POOL_REFUSED, all)) console.warn('[foxy] ecash id: an ANY WALLET refusal could not be counted; the run of counters still is');
  }

  /* No walk of the seed for a pool delivery whose key no ANY WALLET row names (neon HIGH-04, review of b32/wallet F6): its main
   * user was a sender probing whether a card's refund key or an old request's key is this ID's (the mint's word on the swap
   * told them), and after a restore from the words the requests' own listen keys are gone, so their payments are not heard to
   * walk for. ANY WALLET rows are spared from eviction while their listen lives (`keepLockKey`). Always no; `foxy.cid.walks`
   * is no longer written. */
  function cidWalkSpend() {
    return false;
  }

  /* A payment to ANY WALLET's request: at a mint this phone uses, locked to a key of this seed, taken as any locked
   * ecash (`receiveToken`, away from the mint the phone is on where it is another), once. History: "From another
   * wallet". Resolves the states of `cidArriveOne`. */
  function cidPoolTake(d) {
    var proofs = d.proofs, mint = d.mint, unit = d.unit, refuse = d.refuse;
    for (var i = 0; i < proofs.length; i++) {
      var pr = proofs[i];
      if (typeof pr.secret !== 'string' || pr.secret.length > 1024 || typeof pr.C !== 'string' || !CID_HEX33.test(pr.C.toLowerCase())
          || typeof pr.id !== 'string' || !(satsOf(pr.amount) > 0)) return Promise.resolve(refuse('it holds a proof that is not ecash Foxy can read'));
    }
    if (repeatedProof(proofs)) return Promise.resolve(refuse('it names the same ecash more than once'));
    if (cidSeenAny(proofs)) { console.log('[foxy] ecash id: a payment from another wallet, taken already, read again'); return Promise.resolve('seen'); }
    if (!cidListedMint(mint)) return Promise.resolve(refuse('it is at ' + hostOf(mint) + ', a mint this phone does not use, which no request of this phone names'));
    var lock = String(lockedTo(proofs[0]) || '').toLowerCase();
    if (!proofs.every(function (x) { return String(lockedTo(x) || '').toLowerCase() === lock; })) return Promise.resolve(refuse('its pieces are locked to more than one key'));
    if (!wallet || !routeOpen() || claimAway) return Promise.resolve(refuse('this phone cannot reach the mint now (the relays still hold it)'));
    // and by the keys of the mint itself, where the phone is on it: before the swap, so no counter is reserved for it
    var kwHere = d.kw || (canonicalMint(mintUrl || '') === mint ? wallet : null);
    if (!amountsIssued(kwHere, proofs)) {
      cidSeenAdd(proofs);
      return Promise.resolve(refuse('it holds an amount ' + hostOf(mint) + ' does not issue'));
    }
    if (!cidPoolNamed(lock) && !cidWalkSpend()) return Promise.resolve(refuse('no request of this phone’s names its key'));
    var row = cidPoolRow(lock);
    var poolKey = 'cid:' + piecesFingerprint(proofs);
    /* Kept to be read again, not swapped now (`cidPoolRefusals`, the run's stop): it is locked to this phone. With no room to keep
     * it, never refused (refused, it was not asked of the relays again, and lost to both sides): its request is left unmarked as
     * heard, so the relays are asked for it again at the next listen ('again', `cidAnyOwe`; review of b5/request-burn, fix 1). */
    var later = function (why) {
      try { cidInboxKeep(poolKey, d.text, mint, Date.now() + CID_BARE_KEEP_S * 1000, false, true, row || true); }
      catch (eK) {
        cidAnyOwe(row);
        console.warn('[foxy] ecash id: a payment from another wallet could not be kept to be read again (' + ((eK && eK.message) || eK)
          + '); its request is asked of the relays again: ' + why);
        return 'again';
      }
      console.log('[foxy] ecash id: a payment from another wallet is kept to be read again: ' + why);
      return 'kept';
    };
    var kwSign = kwHere || d.kw;
    /* One that cannot be refused, as a request's `held` (20-helpers.js `_requestPaid`): every piece locked to this request's key
     * alone with no locktime (`onlyLockedTo`), and the mint's signature on it proved here (`mintSigned`). Nobody else can spend
     * it, so its swap is signed: it neither waits for a turn nor stops, and it ends the run (review of b5/request-burn, fix 3). */
    var sure = proofs.every(function (x) { return onlyLockedTo(x, lock); }) && mintSigned(kwSign, proofs);
    if (sure) return cidPoolSwap(d, proofs, row, poolKey);
    if (row && cidPoolRefusals(row) >= REQUEST_REFUSED_MOST && !mintSigned(kwSign, proofs)) {
      if (!d.pass) {
        return Promise.resolve(later('its request was paid ' + cidPoolRefusals(row) + ' times today with ecash its mint refused, and this one\u2019s signatures cannot be checked here'));
      }
      save(CID_POOL_PASS, Date.now());
      console.log('[foxy] ecash id: a kept payment from another wallet is let through its request\u2019s gate, the hour\u2019s one chosen at random');
    }
    var away = canonicalMint(mintUrl || '') !== mint;
    // only at the mint the phone is on, with a piece of its own in this unit (`_requestHeal`)
    var heal = function () { return away ? null : FoxyWallet._requestHeal(unit); };
    return requestTurn(mint, unit, heal).then(function (ready) {
      if (ready === 'stop') return later('refused payments left ' + requestRunOf(mint, unit).n + ' counters in a row unsigned at ' + hostOf(mint) + ', and no swap of this phone\u2019s own has ended that run');
      return requestSwapOut(mint, unit, function () { return cidPoolSwap(d, proofs, row, poolKey); }, true);
    });
  }

  /* A kept ANY WALLET payment (`cidPoolLives`: no date ends it) whose swap the mint refused as unverified (`notIssued`, `keyUnparsed`):
   * one answer is never an ending, so it is noted on its row (`refusedNote`), and let go, its pieces marked seen so the relays' copy
   * is not kept again, only once refused so over days (`refusedLongEnough`). Forged ones so leave the room honest ones wait in. */
  function cidPoolKeptRefused(poolKey, proofs, e) {
    if (!notIssued(e) && !keyUnparsed(e)) return;
    var rows = cidRowsOf(K.cidInbox), r = rows.filter(function (x) { return x.key === poolKey && x.pool === true; })[0];
    if (!r) return;
    if (!refusedNote(r, e)) { save(K.cidInbox, rows); return; }
    try { cidSeenAdd(proofs); } catch (x) {}
    cidInboxDrop(poolKey);
    console.warn('[foxy] ecash id: a kept payment from another wallet its mint has refused over days is let go');
  }

  // the swap of an ANY WALLET payment, once its turn has come (`cidPoolTake`)
  function cidPoolSwap(d, proofs, row, poolKey) {
    var mint = d.mint, unit = d.unit, refuse = d.refuse;
    var hold = cidHold(proofs);
    if (!hold) return Promise.resolve('seen');
    var held = hold;
    var memo = 'From another wallet';
    var away = canonicalMint(mintUrl || '') !== mint;
    var token;
    try { token = encodeToken(mint, cidForMint(proofs, null), unit); }
    catch (e) { held(); return Promise.resolve(refuse('it would not make a token')); }
    var swaps0 = loadSwaps().length;
    // (its counters are in the ledger of counters reserved as they are reserved, named so, and its landing ends the run as far as they go)
    return FoxyWallet.receiveToken(token, { memo: memo, away: away, runKind: 'ecash-id' }).then(function (r) {
      // signed outputs: the request's count of refusals ends
      if (row) cidPoolRefusedNote(row, true);
      cidInboxDrop(poolKey);
      cidSeenAdd(proofs);
      if (r && r.hash) {
        try { amendTx(r.hash, { memo: memo, cid: 'any' }); } catch (x) {}
        var note = d.got.note ? cidCleanName(String(d.got.note).slice(0, CID_NOTE_MAX)) : '';
        if (note) { try { FoxyWallet.tag(r.hash, { note: note }); } catch (x) {} }
      }
      console.log('[foxy] ecash id: a payment from another wallet (ANY WALLET) was taken in at ' + hostOf(mint));
      if (typeof FoxyWallet._onCashuIdPaid === 'function') {
        try { FoxyWallet._onCashuIdPaid({ unit: unit, amount: r && r.amount, sats: r && r.sats, hash: r && r.hash, name: '', mint: mint }); } catch (x) {}
      }
      return 'taken';
    }, function (e) {
      var why = String((e && e.message) || e);
      /* What its swap reserved and the mint signed none of stays in the ledger of counters reserved (`counterOutRun`); unless a record
       * of it is kept to be asked about (an answer lost), the refusal is counted on its request (`cidPoolRefusals`). */
      var burnt = Number(e && e.foxyReserved) || 0;
      if (loadSwaps().length <= swaps0) {
        if (row && burnt > 0) cidPoolRefusedNote(row, false);
        cidPoolKeptRefused(poolKey, proofs, e);
      }
      // marked taken (never asked again) only where the mint's NUT-07 says every piece is spent (`spentAtMint`)
      if (!takenAlready(e, /already|spent/i)) return refuse('it was not taken (' + why.slice(0, 120) + ')');
      return spentAtMint(mint, unit, proofs).then(function (gone) {
        if (!gone) return refuse('it was not taken (' + why.slice(0, 120) + ')');
        cidSeenAdd(proofs);
        return refuse('the mint has it as spent already');
      });
    }).then(function (st) { held(); return st; }, function (e) { held(); throw e; });
  }

  /* ---- paid to the ID key itself, unblinded ----
   *
   * A payer that locks to the ID as it is (a wallet handed the ID's key with no word to blind it) shows the mint the
   * ID at the claim: every such payment linked there, to this ID. The phone signs nothing for it by itself. The
   * receiver is asked, once a page load for each delivery until answered (`_onCashuIdUnblinded`, the card PAID TO YOUR ID KEY):
   * LEAVE IT, the default, drops it (`foxy.cid.left`) and, where it carried a locktime and a refund key, its payer
   * has it back then; TAKE IT ANYWAY has the ID key itself sign for this delivery alone (`cashuIdSignUnblinded`,
   * logged on the phone) and takes it as any receipt, "From <name>, unblinded". Only at a mint this phone uses. */
  var CID_LEFT = 'foxy.cid.left';
  var CID_LEFT_MAX = 500;
  var cidBareWaiting = Object.create(null);
  // the most such deliveries waiting for the receiver's answer at once: past it, one more is read again later, unasked
  var CID_BARE_WAITING_MAX = 20;

  function cidIsBare(pr, me) {
    var l = String(lockedTo(pr) || '').toLowerCase();
    return CID_HEX33.test(l) && l.slice(2) === me.slice(2);
  }

  function cidLeftHas(key) { var l = load(CID_LEFT, []); return Array.isArray(l) && l.indexOf(key) >= 0; }
  function cidLeftAdd(key) {
    var l = load(CID_LEFT, []);
    l = Array.isArray(l) ? l.filter(function (k) { return k !== key; }) : [];
    save(CID_LEFT, l.concat([key]).slice(-CID_LEFT_MAX));
  }

  /* Kept in the Ecash ID's inbox (`cidInboxKeep`, `foxy.cid.inbox`) to be read again at the next listen (`cidDrain`): until a
   * day before the soonest locktime of its pieces, when its payer may have it back, or for a month where none has one.
   * At most ten at once (`CID_BARE_INBOX_MAX`): past them, one is asked about now (within the twenty asked about at once) but not
   * kept, as before such deliveries were kept: if the page goes before its receiver answers, it is not asked about again, and
   * its payer has it back at its locktime. The inbox's room for blinded deliveries is never theirs (L3). Why it cannot be, or '' once it is. */
  var CID_BARE_KEEP_S = 30 * CID_DAY_S;
  function cidBareKeep(key, text, mint, proofs) {
    var times = proofs.map(cidLocktimeOf).filter(function (t) { return t > 0; });
    // (a month at most whatever its locktime says: a locktime years away kept the row, and its card, that long; B3-H9)
    var most = Date.now() + CID_BARE_KEEP_S * 1000;
    var drop = times.length ? Math.min(most, Math.min.apply(null, times) * 1000 - CID_DAY_S * 1000) : most;
    if (drop <= Date.now()) return 'its payer can have it back within a day';
    try { cidInboxKeep(key, text, mint, drop, true); } catch (e) { return String((e && e.message) || e); }
    return '';
  }

  // the phone's own mint's keysets read again for such a delivery: { at, ok } by mint, for this page load; at most once a minute
  var cidKeysAsked = Object.create(null);
  var CID_KEYS_AGAIN_MS = 60 * 1000;

  function cidBareView(w) {
    return { key: w.key, name: w.name, mint: w.mint, host: hostOf(w.mint), unit: w.unit, amount: w.amount, at: w.at, refund: w.refund };
  }

  function cidBare(d) {
    var proofs = d.proofs, mint = d.mint, unit = d.unit, refuse = d.refuse, o = d.opts || {};
    for (var i = 0; i < proofs.length; i++) {
      var pr = proofs[i];
      if (typeof pr.secret !== 'string' || pr.secret.length > 1024 || typeof pr.C !== 'string' || !CID_HEX33.test(pr.C.toLowerCase())
          || typeof pr.id !== 'string' || !(satsOf(pr.amount) > 0)) return Promise.resolve(refuse('it holds a proof that is not ecash Foxy can read'));
      if (cidLocktimeOf(pr) < 0) return Promise.resolve(refuse('it holds a proof whose locktime is not a time'));
    }
    if (repeatedProof(proofs)) return Promise.resolve(refuse('it names the same ecash more than once'));
    var key = 'cid:' + piecesFingerprint(proofs);
    if (cidSeenAny(proofs)) { cidInboxDrop(key); return Promise.resolve('seen'); }
    if (cidLeftHas(key)) {
      cidInboxDrop(key);
      console.log('[foxy] ecash id: a delivery paid to the ID key itself, left before, read again');
      return Promise.resolve('left');
    }
    if (!cidListedMint(mint)) return Promise.resolve(refuse('it is paid to the ID key itself, unblinded, at ' + hostOf(mint) + ', a mint this phone does not use'));
    /* The mint's own ecash before anybody is asked about it: every piece of a keyset of its unit, every DLEQ verifying,
     * as a blinded delivery is held to (`cidMintProblem`). The card used to be raised for pieces no mint had signed
     * (red team 2026-11-22, EID-S5). */
    var kw = d.kw;
    var sets = kw ? keysetsOf(mint, kw) : null;
    var known = !!sets && proofs.every(function (x) { return typeof x.id === 'string' && !!keysetUnit(mint, x.id, kw, sets); });
    /* No keys to check it by yet (a mint whose keys this phone has not fetched, a keyset newer than its copy): fetched, as a
     * blinded delivery's are, or kept to be read again once they can be (`cidBareKeep`, `cidDrain`). It used to be refused
     * for good, and the phone, told it was read, did not hand it over again. */
    if (!kw || !known) {
      var here = !!wallet && canonicalMint(mintUrl || '') === mint;
      var later = function (why) {
        var no = cidBareKeep(key, d.text, mint, proofs);
        if (no) return refuse('this phone does not have the keys of ' + hostOf(mint) + ' to check it by, and it cannot be kept for later (' + no + ')');
        console.log('[foxy] ecash id: a delivery paid to the ID key itself is kept until ' + why);
        return 'kept';
      };
      // a mint's keys are fetched for a delivery at a mint this phone uses, and never in a backoff
      if (!d.loaded && !here && wallet && routeOpen() && !cidBackedOff(mint)) {
        return tillMintLoad(mint, !!kw).then(function () {
          delete cidBackoff[mint];
          return cidArriveOne(d.text, o, true);
        }, function () {
          cidBackOff(mint);
          return later('the keys of ' + hostOf(mint) + ' can be had');
        });
      }
      /* At the mint this phone is on: its keysets read again (`keysReadAgain`), once a minute at most, and the delivery read again; a
       * mint that made a new keyset since the phone last read them had such a payment refused for good, with nothing asked (review of
       * the lows-a fixes, L2). A read that does not come (no route, the mint down) keeps it to be read again; only a read that came and
       * still does not name its keyset refuses it. */
      if (here && !d.loaded) {
        var asked = cidKeysAsked[mint];
        var lately = !!asked && Date.now() - asked.at < CID_KEYS_AGAIN_MS;
        if (lately && asked.ok) { cidInboxDrop(key); return Promise.resolve(refuse('its pieces are not of ' + hostOf(mint) + '’s keysets')); }
        if (lately || !routeOpen() || claimAway) return Promise.resolve(later('this phone can read the keysets of ' + hostOf(mint) + ' again'));
        cidKeysAsked[mint] = { at: Date.now(), ok: false };
        var uw = unit !== 'sat' ? unitWalletNow(unit) : null;
        return keysReadAgain(mint).then(function (fresh) {
          if (!fresh) return later('this phone can read the keysets of ' + hostOf(mint) + ' again');
          /* (the unit wallet's read too: one that failed is a read that did not come, kept, as the till keeps it; taken as one that came,
           * the delivery was read against the stale unit wallet and dropped, outside red team 2) */
          var unitRead = uw && typeof uw.loadMint === 'function'
            ? Promise.resolve().then(function () { return uw.loadMint(true); }).then(function () { return true; }, function () { return false; }) : Promise.resolve(true);
          return unitRead.then(function (came) {
            if (!came) return later('this phone can read the keysets of ' + hostOf(mint) + ' again');
            cidKeysAsked[mint] = { at: Date.now(), ok: true };
            return cidArriveOne(d.text, o, true);
          });
        });
      }
      if (here || d.loaded) { cidInboxDrop(key); return Promise.resolve(refuse('its pieces are not of ' + hostOf(mint) + '’s keysets')); }
      return Promise.resolve(later('this phone can fetch the keys of ' + hostOf(mint)));
    }
    /* A keyset the mint lists with no keys here (retired: a page made since has none of it): its keys asked for by id, outside the
     * mint's backoff, and the delivery read again; not had, kept to be read again (RT-JS2). It was refused and dropped as a signature
     * that does not check out. */
    var noKeys = keysMissingIds(kw, proofs);
    if (noKeys.length) {
      var keepBare = function () {
        var no = cidBareKeep(key, d.text, mint, proofs);
        if (no) return refuse('this phone does not have the keys of a keyset of ' + hostOf(mint) + ' to check it by, and it cannot be kept for later (' + no + ')');
        console.log('[foxy] ecash id: a delivery paid to the ID key itself is kept until the keys of a keyset of ' + hostOf(mint) + ' can be had');
        return 'kept';
      };
      // (only an id the mint lists whole, in this unit; and only no answer keeps it: the mint's no is a no, review finding 1)
      if (!cidKeysetsFetchable(mint, unit, kw, sets, proofs, noKeys)) { cidInboxDrop(key); return Promise.resolve(refuse('its pieces are not of ' + hostOf(mint) + '’s ' + unit + ' keysets')); }
      if (d.loaded === 'keyset' || !routeOpen() || cidBackedOff(mint)) return Promise.resolve(keepBare());
      return keysFetchMissing(kw, noKeys).then(function (had) {
        if (had === 'no') { cidInboxDrop(key); return refuse(hostOf(mint) + ' gave no keys for the keyset it names'); }
        if (had !== 'had') { cidBackOff(mint); return keepBare(); }
        delete cidBackoff[mint];
        return cidArriveOne(d.text, o, 'keyset');
      });
    }
    var badMint = cidMintProblem(mint, unit, kw, sets, proofs);
    if (badMint) { cidInboxDrop(key); return Promise.resolve(refuse(badMint)); }
    /* Locked to the ID key alone, as TAKE IT ANYWAY will want it (another signer, SIG_ALL, a time lock too near): refused now and let go.
     * It was kept a month and its card raised at every listen, only for TAKE IT ANYWAY to refuse it (outside red team 2). */
    if (!proofs.every(function (x) { return onlyLockedTo(x, lockedTo(x), { swapNow: true }); })) {
      cidInboxDrop(key);
      return Promise.resolve(refuse('it is not locked to the ID key alone, or its time lock is too near'));
    }
    var amount = proofs.reduce(function (n, x) { return n + satsOf(x.amount); }, 0);
    if (!o.bareOk) {
      /* Kept until its receiver answers, to be read again at the next listen (`cidBareKeep`, `cidDrain`): the relays' copy is
       * not read again once the phone has handed it over, and what waits here in memory goes with the page. So one past
       * the twenty, one whose card was shut with neither button (`cidBareRelease`) and one whose page closed first are
       * all asked about again. */
      var notKept = cidBareKeep(key, d.text, mint, proofs);
      if (notKept) console.warn('[foxy] ecash id: a delivery paid to the ID key itself is not kept to be asked about again: ' + notKept);
      if (cidBareWaiting[key]) return Promise.resolve('unblinded');
      // a bounded number asked about at once: a flood of them is not a flood of cards (EID-S5)
      if (Object.keys(cidBareWaiting).length >= CID_BARE_WAITING_MAX) {
        console.warn('[foxy] ecash id: a delivery paid to the ID key itself was not asked about yet: ' + CID_BARE_WAITING_MAX + ' are waiting already'
          + (notKept ? '' : '; asked about at a later listen'));
        return Promise.resolve('unblinded');
      }
      console.warn('[foxy] ecash id: a delivery is locked to the ID key itself, unblinded: nothing signed; its receiver is asked');
      return cidFromName(d.got).then(function (name) {
        var refund = proofs.some(function (x) { return cidLocktimeOf(x) > 0; });
        var w = { key: key, text: d.text, name: name, mint: mint, unit: unit, amount: amount, at: Date.now(), refund: refund };
        /* Waiting here only once somebody is asked: with no page to ask (`_onCashuIdUnblinded` not set yet, a cold start's first listen),
         * a row taken here was never asked about on this page load, and the next listen found it waiting and asked nothing either. Left
         * kept (`cidBareKeep`) for the next listen to ask (neon audit REL-CONN-32). */
        if (typeof FoxyWallet._onCashuIdUnblinded !== 'function') {
          console.log('[foxy] ecash id: a delivery paid to the ID key itself waits for a listen with a screen to ask on');
          return 'unblinded';
        }
        cidBareWaiting[key] = w;
        try { FoxyWallet._onCashuIdUnblinded(cidBareView(w)); } catch (x) {}
        return 'unblinded';
      });
    }
    // TAKE IT ANYWAY, for this delivery alone
    if (!wallet || !routeOpen() || claimAway) return Promise.resolve(refuse('this phone cannot reach the mint now'));
    if (!proofs.every(function (x) { return onlyLockedTo(x, lockedTo(x), { swapNow: true }); })) {
      cidInboxDrop(key);
      return Promise.resolve(refuse('it is not locked to the ID key alone, or its time lock is too near'));
    }
    var hold = cidHold(proofs);
    if (!hold) return Promise.resolve('seen');
    var held = hold;
    console.warn('[foxy] ecash id: TAKE IT ANYWAY: the ID key itself is asked to sign ' + proofs.length + ' piece(s) of one delivery');
    return nativeJson('cashuIdSignUnblinded', cidIndexed({ secrets: proofs.map(function (x) { return x.secret; }) }, d.got.ix), 60000).then(function (j) {
      var sigs = Array.isArray(j && j.sigs) ? j.sigs : [];
      if (sigs.length !== proofs.length) throw new Error('the phone’s signatures were not for what was asked');
      var signed = cidForMint(proofs, sigs);
      var CT = window.CashuTS;
      if (!signed.every(function (x) { try { return CT.isP2PKSpendAuthorised(x) === true; } catch (e) { return false; } })) {
        throw new Error('the phone’s signatures did not check out');
      }
      return cidFromName(d.got).then(function (name) {
        var memo = 'From ' + (name || 'someone') + ', unblinded';
        var away = canonicalMint(mintUrl || '') !== mint;
        return requestTurned(mint, unit, away, function () { return FoxyWallet.receiveToken(encodeToken(mint, signed, unit), { memo: memo, away: away, runKind: 'ecash-id' }); }).then(function (r) {
          cidSeenAdd(proofs);
          delete cidBareWaiting[key];
          cidInboxDrop(key);
          if (r && r.hash) {
            try { amendTx(r.hash, { memo: memo, cid: 'bare', cidIx: cidIndexOf(d.got.ix) }); } catch (x) {}
            var note = d.got.note ? cidCleanName(String(d.got.note).slice(0, CID_NOTE_MAX)) : '';
            if (note) { try { FoxyWallet.tag(r.hash, { note: note }); } catch (x) {} }
          }
          console.log('[foxy] ecash id: a payment to the ID key itself was taken, on its receiver’s word');
          if (typeof FoxyWallet._onCashuIdPaid === 'function') {
            try { FoxyWallet._onCashuIdPaid({ unit: unit, amount: r && r.amount, sats: r && r.sats, hash: r && r.hash, name: name, mint: mint }); } catch (x) {}
          }
          return 'taken';
        }, function (e) {
          var why = String((e && e.message) || e);
          // marked taken (never asked again) only where the mint's NUT-07 says every piece is spent (`spentAtMint`)
          if (!takenAlready(e, /already|spent/i)) return refuse('it was not taken (' + why.slice(0, 120) + ')');
          return spentAtMint(mint, unit, proofs).then(function (gone) {
            if (!gone) return refuse('it was not taken (' + why.slice(0, 120) + ')');
            cidSeenAdd(proofs);
            delete cidBareWaiting[key];
            cidInboxDrop(key);
            return refuse('the mint has it as spent already');
          });
        });
      });
    }, function (e) {
      return refuse('the phone did not sign for it (' + String((e && e.message) || e).slice(0, 80) + ')');
    }).then(function (st) { held(); return st; }, function (e) { held(); return refuse(String((e && e.message) || e)); });
  }

  /* The card's answer for delivery `key`: `take` true is TAKE IT ANYWAY, false LEAVE IT. Resolves { state, why }:
   * 'taken', 'left', 'gone' (asked no longer), or a state of `cidArriveOne`. Never rejects. */
  function cidBareDecide(key, take) {
    var w = cidBareWaiting[key];
    if (!w) return Promise.resolve({ state: 'gone', why: 'That payment is no longer waiting.' });
    if (!take) {
      delete cidBareWaiting[key];
      cidLeftAdd(key);
      cidInboxDrop(key);
      var bareMk = cidRawMark(w.text);
      if (bareMk) { setTimeout(function () { try { cidMarksSave(bareMk, 0); } catch (eMk) {} }, 0); }
      console.log('[foxy] ecash id: a delivery paid to the ID key itself was left' + (w.refund ? '; its payer has it back after its locktime' : ''));
      return Promise.resolve({ state: 'left', why: '' });
    }
    var o = /** @type {any} */ ({ bareOk: true });
    /* A TAKE that did not take (refused, kept for want of a route, or failed) is no longer waiting in memory: left there, its card was not
     * raised again in this page load, and it held one of the places asked about at once. Kept in the inbox, it is asked about again at
     * the next listen (external audit 2026-11-23). */
    return cidArrived(w.text, o).then(function (state) {
      if (state !== 'taken') delete cidBareWaiting[key];
      return { state: state, why: String(o.said || '') };
    }, function (e) {
      delete cidBareWaiting[key];
      return { state: 'refused', why: String((e && e.message) || e) };
    });
  }

  /* PAID TO YOUR ID KEY shut with neither button: no longer waiting in memory, and asked about again the next time it is
   * read (it is in the inbox, `cidBareKeep`). Neither left nor taken. Resolves { state: 'later' } or { state: 'gone' }. */
  function cidBareRelease(key) {
    if (!cidBareWaiting[key]) return Promise.resolve({ state: 'gone', why: '' });
    delete cidBareWaiting[key];
    console.log('[foxy] ecash id: a delivery paid to the ID key itself was not answered; asked about again at a later listen');
    return Promise.resolve({ state: 'later', why: '' });
  }

  /* ---- listening ---- */

  /* ---- read before the mint was connected for real ----
   *
   * A launch builds the wallet from what is on file and speaks to the mint behind it (`connectForRealOnceOnline`). A
   * delivery the inbox reads before that is held here, in memory and unread: nothing is signed, nothing asked of the
   * mint, nothing counted, and it is taken by every check as ever once the connect lands (`cidOnConnect`). The keysets
   * on file may be older than the mint's, which would refuse a payment in a new one. Past the cap one is not held:
   * the relays still have it, and the inbox is opened again after the connect. */
  var cidEarly = /** @type {string[]} */ ([]);
  var cidEarlyMissed = false;
  /* How many `cidOnConnect` drains are taking what was held, until each has ended: a count, not a flag. A second connect
   * while the first drain ran (a mint switch at launch) ended its own empty drain first, and as a flag that said no drain
   * was running, so the days were marked while the first was still taking its deliveries (outside review of b32, LOW-4).
   * `cidDrainSpoilt`: one of them ended not clean, so the days heard meanwhile are forgotten once the last one ends. */
  var cidEarlyDraining = 0;
  var cidDrainSpoilt = false;
  // the days heard while deliveries may be held here (`cidIdsHeard`): [{ list, day }], marked after a clean drain
  var cidHeardOwed = /** @type {{ list: string[], day: number }[]} */ ([]);
  // the ANY WALLET requests heard meanwhile (`cidAnyAsked`): [{ ids, day }], held and marked the same way (outside review of b32, L1)
  var cidAnyOwed = /** @type {{ ids: string[], day: number }[]} */ ([]);

  // whether a day heard now must wait: a delivery may be held in memory, or is being taken, or one was let go
  function cidHeardHeld() {
    return !!((wallet && wallet.foxyFromCache) || cidEarly.length || cidEarlyMissed || cidEarlyDraining > 0);
  }

  function cidHoldEarly(body) {
    if (!wallet || !wallet.foxyFromCache || !routeOpen()) return false;
    var text = typeof body === 'string' ? body : '';
    if (!text || text.length > CID_BODY_MAX) return false;
    if (cidEarly.indexOf(text) < 0) {
      var bytes = cidEarly.reduce(function (n, t) { return n + t.length; }, 0);
      if (cidEarly.length >= CID_EARLY_MAX || bytes + text.length > CID_EARLY_BYTES) cidEarlyMissed = true;
      else cidEarly.push(text);
    }
    console.log('[foxy] ecash id: a delivery read before the mint was connected; taken once it is');
    return true;
  }

  /* A connect has landed for real (11-routing.js): what was held is taken now, one at a time, and the inbox, open
   * since the route came up, is kept, or opened if it is not, which also takes what was kept. Behind the connect's
   * answer, not inside it. */
  function cidOnConnect() {
    setTimeout(function () {
      var held = cidEarly;
      var missed = cidEarlyMissed;
      cidEarly = [];
      cidEarlyMissed = false;
      cidEarlyDraining += 1;
      var clean = !missed, ended = false;
      // this drain over: the count down once, whichever way it ended; a drain not clean spoils the days heard meanwhile
      var end = function (good) {
        if (ended) return;
        ended = true;
        cidEarlyDraining = Math.max(0, cidEarlyDraining - 1);
        if (!good) cidDrainSpoilt = true;
      };
      held.reduce(function (chain, text) {
        return chain.then(function () {
          // (held again, or failed: not taken, so the days it came on are asked again)
          return cidArrived(text).then(function (st) { if (st === 'held') clean = false; return st; }, function () { clean = false; return 'refused'; });
        });
      }, Promise.resolve()).then(function () {
        end(clean);
        /* The days heard meanwhile (H13): marked only when every drain in flight has ended (LOW-4), each having taken in
         * every held delivery and let none go; otherwise forgotten, so the next listen asks those days again. Still from
         * storage (no connect yet): kept for the next one. */
        if (!cidEarlyDraining && !(wallet && wallet.foxyFromCache)) {
          var owed = cidHeardOwed, anyOwed = cidAnyOwed, spoilt = cidDrainSpoilt;
          cidHeardOwed = [];
          cidAnyOwed = [];
          cidDrainSpoilt = false;
          if (!spoilt && !cidHeardHeld()) {
            owed.forEach(function (x) { cidIdsHeard(x.list, x.day); });
            anyOwed.forEach(function (x) { cidAnyAsked(x.ids, x.day); });
          }
        }
        // (a listen too full to hold what it read is opened afresh; and only once Foxy is unlocked: `cidListenIfOpen`)
        if (missed) cidOpenedAt = 0;
        cidListenIfOpen();
      }).then(null, function (e) {
        end(false);
        console.warn('[foxy] ecash id: after the connect:', (e && e.message) || e);
      });
    }, 0);
  }

  /* Whether this phone's words were restored in the last week (`cidRestored`):
   * then, and only then, it reads back the copies on its recovery key. */
  function cidRecovering() {
    var at = Number(load(CID_RECOVER, 0)) || 0;
    if (!at) return false;
    if (Date.now() - at < CID_RECOVER_MS) return true;
    try { FoxyStore.removeItem(CID_RECOVER); } catch (e) {}
    return false;
  }

  /* Only once the ID is in use on this phone (`cidInUse`): an ID nobody was
   * given has nothing to listen for, and a phone that never showed one tells
   * no relay it is there. */
  var cidListenRun = null;
  // when the phone last said a relay was listening; 0 once it may not be (a return, the route gone, a hush)
  var cidOpenedAt = 0;

  /* The listen's run: moved on when it may no longer be listening (`cidListenGone`), so an open or a day's close still on its
   * way from before marks nothing and arms nothing, and the wake starts a run of its own (red team 2026-11-23). */
  var cidListenGen = 0;

  function cidListenGone() {
    cidOpenedAt = 0;
    cidListenGen += 1;
    cidListenRun = null;
    // put away or offline: a late copy drawn at the return waits for the next one (`cidCopyLater`)
    cidCopyLaterStop();
    if (cidDayTimer) { clearTimeout(cidDayTimer); cidDayTimer = null; }
    // and a copies read waiting to be asked again: the next listen asks it (REL-CONN-56)
    cidCopiesStop();
  }

  /* What one listen asks the phone for (`cashuIdInboxOpen`): { days, any }. `days`: today (UTC) and every day since
   * the last listen that finished, at most the window's thirty-two back, newest first; the whole window when this
   * phone has never finished one (a first listen, or storage restored from nothing). `any`: the ANY WALLET requests
   * due (`cidAnyDue`). The delivery key itself is never asked for: it is all a relay needs to work out every day. */
  /* `ids` (several IDs, `cidIdsPlan`): every ID asked, [index, oldest day], the ones that can wait first; `days` stays ID 0's
   * days, newest first, as the bridge read them before there were several. `all`: every known ID (CHECK NOW). */
  function cidListenPlan(nowMs, all) {
    var now = nowMs == null ? Date.now() : nowMs;
    var today = cidDay(now);
    var plan = cidIdsPlan(now, all);
    var zero = plan.ids.filter(function (x) { return x[0] === 0; })[0];
    var from = zero ? zero[1] : today;
    var days = [];
    for (var d = today; d >= from; d--) days.push(d);
    if (!days.length) days.push(today);
    var any = cidAnyKeys(now).filter(function (r) { return cidAnyDue(r, now); }).map(function (r) { return r.id; });
    return { days: days, any: any, today: today, ids: plan.ids, pairs: plan.pairs, known: plan.known, classes: plan.classes };
  }

  /* Whether an ANY WALLET request is asked for at a listen at `now`: always in its first day; in its first month,
   * when it was not asked today; after that, when it was not asked in the last week. */
  function cidAnyDue(r, now) {
    var age = now - Number(r.at);
    var today = cidDay(now);
    var asked = Math.floor(Number(r.asked)) || 0;
    if (age < CID_ANY_FRESH_MS) return true;
    if (age < CID_ANY_DAILY_MS) return asked !== today;
    return today - asked >= CID_ANY_WEEK_DAYS;
  }

  // the ANY WALLET requests still listened for: [{ id, at, asked }], each for a year from when it was made
  function cidAnyKeys(nowMs) {
    var now = nowMs == null ? Date.now() : nowMs;
    var l = load(CID_ANY_KEYS, []);
    var rows = (Array.isArray(l) ? l : []).filter(function (r) {
      return r && /^[0-9a-f]{8}$/.test(String(r.id)) && Number(r.at) > 0 && Number(r.at) + CID_ANY_KEEP_MS > now;
    });
    if (rows.length !== (Array.isArray(l) ? l.length : 0)) save(CID_ANY_KEYS, rows);
    return rows;
  }

  function cidAnyKeep(id) {
    var rows = cidAnyKeys().filter(function (r) { return r.id !== id; });
    rows.push({ id: id, at: Date.now(), asked: 0 });
    while (rows.length > CID_ANY_MOST) rows.shift();
    save(CID_ANY_KEYS, rows);
  }

  // the requests the relays have answered to the end of every REQ (`_cashuIdAnyHeard`, from the bridge), marked asked today
  /* Not one that owes a reading (`owe`, `cidAnyOwe`): a payment to it came that there was no room to keep, so it is left unasked
   * and asked of the relays again at the next listen, whichever of the two came first; that listen's end marks it as any other. */
  /* While deliveries may be held in memory (`cidHeardHeld`), the requests wait in memory too, and are marked only after a
   * clean drain, as the IDs' days are (H13): marked now, a payment read and then lost from the hold was not asked for again
   * until the request was next due, a day or up to a week later (outside review of b32, L1). */
  function cidAnyAsked(ids, today) {
    if (!ids.length) return;
    if (cidHeardHeld()) { if (cidAnyOwed.length < 64) cidAnyOwed.push({ ids: ids.slice(), day: today }); return; }
    var rows = cidAnyKeys();
    rows.forEach(function (r) {
      if (ids.indexOf(r.id) < 0) return;
      if (r.owe === true) { delete r.owe; r.asked = 0; return; }
      r.asked = today;
    });
    save(CID_ANY_KEYS, rows);
  }
  /* An ANY WALLET request (`row`, its lock row `cid-any-<id>`) a payment came to that could not be kept to be read again (the
   * inbox's room for them full): not marked as heard for the day, so the relays are asked for it, and that payment, again at the
   * next listen (`cidAnyDue`), and not refused: it is locked to this phone, and refused it was not asked for again (review of
   * b5/request-burn, fix 1). */
  function cidAnyOwe(row) {
    var id = String(row || '').indexOf(CID_ANY) === 0 ? String(row).slice(CID_ANY.length) : '';
    if (!id) return false;
    var rows = cidAnyKeys(), hit = false;
    rows.forEach(function (r) { if (r.id === id) { r.owe = true; r.asked = 0; hit = true; } });
    if (hit && !save(CID_ANY_KEYS, rows)) console.warn('[foxy] ecash id: an ANY WALLET request could not be marked to be asked again');
    return hit;
  }

  /* One kept ANY WALLET payment an hour may go to the swap past its request's gate (`cidPoolRefusals`): chosen at random in the
   * inbox's reading (`cidDrain`). Its swap still takes its turn, and the run bounds what a refusal of it burns (`requestTurn`).
   * A clock set back counts as an hour gone. */
  var CID_POOL_PASS = 'foxy.cid.poolpass';
  var CID_POOL_PASS_MS = 60 * 60 * 1000;
  function cidPoolPassDue() {
    var at = Number(load(CID_POOL_PASS, 0)) || 0;
    var since = Date.now() - at;
    return !(at > 0 && since >= 0 && since < CID_POOL_PASS_MS);
  }
  // a number in [0, n), from the random source the keys come from
  function cidRandomBelow(n) {
    var r = window.CashuTS.createRandomSecretKey();
    var v = ((r[0] << 24) >>> 0) + (r[1] << 16) + (r[2] << 8) + r[3];
    return n > 0 ? v % n : 0;
  }

  /* A listen open across midnight (UTC) asks for the day it opened on: at a random moment in the first hour of the
   * next day it is closed, and a random 0 to 60 seconds later opened again on the new day's keys, so the end of one
   * listen and the start of the next are not one instant. */
  var cidDayTimer = null;
  function cidDayArm() {
    if (cidDayTimer) { clearTimeout(cidDayTimer); cidDayTimer = null; }
    var next = (cidDay() + 1) * CID_DAY_MS;
    var r = window.CashuTS.createRandomSecretKey();
    var wait = next - Date.now() + (((r[0] << 16) | (r[1] << 8) | r[2]) % (60 * 60 * 1000));
    cidDayTimer = setTimeout(function () {
      cidDayTimer = null;
      if (!cidOpenedAt) return;
      cidOpenedAt = 0;
      var gen = cidListenGen;
      bridgeAsk('cashuIdInboxClose', {}, 5000).then(null, function () {}).then(function () {
        // put away or offline while it closed: the return opens it again, not this (`cidListenGone`)
        if (gen !== cidListenGen) return;
        var g = window.CashuTS.createRandomSecretKey();
        var gap = ((g[0] << 8) | g[1]) % 60001;
        cidDayTimer = setTimeout(function () {
          cidDayTimer = null;
          // opened meanwhile (the wake, MY ECASH ID shown): nothing to do
          if (!cidOpenedAt && gen === cidListenGen) cidListenNow().then(null, function () {});
        }, gap);
      });
    }, Math.max(1000, wait));
  }

  function cidFreshMs() { return CID_TESTS && Number(FoxyWallet._cashuIdFreshMs) > 0 ? Number(FoxyWallet._cashuIdFreshMs) : CID_FRESH_MS; }

  /* `opts.ifClosed`: an inbox opened less than `CID_FRESH_MS` ago is left open, and only what was kept is taken
   * (`cidDrain`). Without it (the wake, MY ECASH ID shown, a restore) it is always opened again. `opts.all`: every known
   * ID asked, each for its own days (CHECK NOW). A listen of many IDs can take minutes: the phone sends at most sixteen
   * REQs at a time, and hands back each ID as it is heard (`_cashuIdHeard`). */
  var CID_LISTEN_WAIT_MS = 15 * 60 * 1000;
  // what the last listen asked: how many IDs, and whether a relay ended every REQ
  var cidLastListen = { ids: 0, got: 0 };

  function cidListenNow(opts) {
    if (cidListenRun) return cidListenRun;
    if (!cidInUse()) return Promise.resolve(0);
    if (opts && opts.ifClosed && cidOpenedAt && Date.now() - cidOpenedAt < cidFreshMs()) {
      return cidDrain().then(function () { return 1; }, function () { return 1; });
    }
    var plan = cidListenPlan(null, !!(opts && opts.all));
    var gen = cidListenGen;
    /* `today` goes with it: the phone listens for this day, the one marked heard below, and answers no "1" for a day its own
     * clock does not share or an ID it could not ask (neon audit REL-CONN-33). Each worked the day out for itself, and a
     * clock stepping back across UTC midnight between the two marked IDs heard that the phone had not asked. */
    var asked = /** @type {any} */ ({ days: plan.days, any: plan.any, ids: plan.ids, today: plan.today });
    // (Build 34) and the next day's, while SOMETHING NEW is on: the phone makes that day's REQs now for its look (`cidIdsNext`)
    if (newLoad().on) {
      try { asked.next = cidIdsNext(Date.now(), plan.ids, plan.today); } catch (eNext) { /* the look waits for the next listen */ }
      try { newMarksSync(plan.today); } catch (eMk) {}
    }
    if (!cidMarksPumpTimer && cidMarkSeedsLoad(plan.today).length) {
      cidMarksPumpTimer = setTimeout(function () { cidMarksPumpTimer = null; try { cidMarksPump(plan.today); } catch (e) {} }, 250);
    }
    // `skip`: the wraps already taken, kept in memory (`cidWraps`): the phone does not open or hand them on again
    asked.skip = cidWraps.slice();
    var run = bridgeAsk('cashuIdInboxOpen', asked, CID_LISTEN_WAIT_MS).then(function (n) {
      // "1" only once the relay has answered every REQ to its end (EOSE): a listen cut short asks the same days again
      var got = Number(String(n).trim()) || 0;
      // gone meanwhile (put away, offline): the phone closed it, and this answer marks nothing open and arms no day (`cidListenGen`)
      if (gen !== cidListenGen) { console.log('[foxy] ecash id: a listen answered after the phone closed it; nothing marked'); return 0; }
      cidOpenedAt = got ? Date.now() : 0;
      if (got) {
        // the ANY WALLET codes are marked when their own REQs have ended (`_cashuIdAnyHeard`), not here; every ID asked is heard
        // (held, with ID 0's `foxy.cid.heard`, while deliveries wait in memory for the real connect: `cidHeardHeld`)
        cidIdsHeard(plan.ids.map(function (x) { return String(x[0]); }), plan.today);
        cidDayArm();
      }
      cidLastListen = { ids: plan.ids.length, got: got };
      console.log('[foxy] ecash id: ' + (got ? 'listening on ' + plan.ids.length + ' Ecash ID(s), ' + plan.pairs + ' day(s) of keys in all' : 'no relay is listening'));
      if (got) cidLandedSaid('every REQ of the listen answered');
      return got;
    }, function (e) {
      if (gen === cidListenGen) cidOpenedAt = 0;
      console.warn('[foxy] ecash id: the phone did not listen:', (e && e.message) || e);
      return 0;
    }).then(function (n) {
      // after a restore, and for a week: this seed's own copies of what it paid, read back (`cidCopyArrived`)
      if (!cidRecovering()) return n;
      cidCopiesTries = 0;
      return cidCopiesOpen().then(function () { return n; });
    }).then(function (n) {
      return cidDrain().then(function () { return n; }, function () { return n; });
    });
    cidListenRun = run;
    var done = function () { if (cidListenRun === run) cidListenRun = null; };
    run.then(done, done);
    return run;
  }

  /* This seed's copies read back (`cashuIdCopiesOpen`), after a restore. "1" was all the page heard, once a relay listened,
   * before any page was read: a read cut short mid-page, or that no relay ended, was taken for done, and one that failed
   * was not asked again until the next listen (neon audit REL-CONN-56). Now the phone says when every relay has ended the
   * read or failed, and how many of its REQs were cut (`_cashuIdCopiesHeard`); a read that fails, is cut, or does not end
   * within `CID_COPIES_END_MS` is asked again, a minute or two on at random and longer each time, at most
   * `CID_COPIES_TRIES` times a listen, while the week after the restore lasts. Put away, none waits (`cidListenGone`). */
  var CID_COPIES_END_MS = 3 * 60 * 1000;
  var CID_COPIES_TRIES = 5;
  var cidCopiesTries = 0;
  var cidCopiesTimer = null;
  var cidCopiesWait = null;
  var cidCopiesGen = 0;

  function cidCopiesStop() {
    if (cidCopiesTimer) { clearTimeout(cidCopiesTimer); cidCopiesTimer = null; }
    if (cidCopiesWait) { clearTimeout(cidCopiesWait); cidCopiesWait = null; }
    cidCopiesGen += 1;
  }

  function cidCopiesLater(why) {
    if (cidCopiesWait) { clearTimeout(cidCopiesWait); cidCopiesWait = null; }
    if (!cidRecovering() || cidCopiesTries >= CID_COPIES_TRIES || cidCopiesTimer) return;
    var b = new Uint8Array(1);
    try { (window.crypto || window.msCrypto).getRandomValues(b); } catch (e) { b[0] = 128; }
    var base = CID_TESTS && Number(FoxyWallet._cashuIdCopiesRetryMs) > 0 ? Number(FoxyWallet._cashuIdCopiesRetryMs) : 60000;
    var wait = Math.round((base + (b[0] / 255) * base) * Math.pow(2, Math.max(0, cidCopiesTries - 1)));
    console.log('[foxy] ecash id: this seed’s copies ' + why + '; read again in ' + Math.round(wait / 1000) + 's');
    var gen = cidCopiesGen;
    cidCopiesTimer = setTimeout(function () {
      cidCopiesTimer = null;
      if (gen === cidCopiesGen) cidCopiesOpen();
    }, wait);
  }

  function cidCopiesOpen() {
    if (!cidRecovering()) return Promise.resolve(0);
    cidCopiesTries += 1;
    var gen = cidCopiesGen;
    var since = Math.floor(Date.now() / 1000) - CID_SINCE_S + 300;
    return bridgeAsk('cashuIdCopiesOpen', { since: since }, 70000).then(function (c) {
      var ok = Number(String(c).trim()) || 0;
      console.log('[foxy] ecash id: ' + (ok ? 'reading back this seed’s copies' : 'no relay is holding this seed’s copies yet'));
      if (gen !== cidCopiesGen) return ok;
      if (!ok) { cidCopiesLater('were not read'); return 0; }
      if (cidCopiesWait) clearTimeout(cidCopiesWait);
      cidCopiesWait = setTimeout(function () {
        cidCopiesWait = null;
        if (gen === cidCopiesGen) cidCopiesLater('were not read to their end');
      }, CID_TESTS && Number(FoxyWallet._cashuIdCopiesEndMs) > 0 ? Number(FoxyWallet._cashuIdCopiesEndMs) : CID_COPIES_END_MS);
      return ok;
    }, function (e) {
      console.warn('[foxy] ecash id: the copies were not read back:', (e && e.message) || e);
      if (gen === cidCopiesGen) cidCopiesLater('were not read');
      return 0;
    });
  }

  /* From the bridge: every relay has ended this seed's copies read, or failed; `cut` of its REQs were cut short. */
  function cidCopiesHeard(cut) {
    if (cidCopiesWait) { clearTimeout(cidCopiesWait); cidCopiesWait = null; }
    var n = Math.max(0, Math.floor(Number(cut) || 0));
    if (n > 0) { cidCopiesLater('were cut short at a relay'); return n; }
    console.log('[foxy] ecash id: this seed’s copies are read to their end');
    return 0;
  }

  /* ---- the payer's outbox ---- */

  function cidOutboxRows() {
    var l = load(K.cidOutbox, []);
    return Array.isArray(l) ? l.filter(function (r) { return r && typeof r === 'object' && typeof r.id === 'string' && typeof r.token === 'string'; }) : [];
  }

  function cidOutboxPut(row) {
    var rows = cidOutboxRows().filter(function (r) { return r.id !== row.id; });
    rows.push(row);
    mustSave(K.cidOutbox, rows);
  }

  function cidOutboxAmend(id, fields) {
    var rows = cidOutboxRows();
    var hit = null;
    rows.forEach(function (r) { if (r.id === id) { Object.assign(r, fields); hit = r; } });
    if (hit) save(K.cidOutbox, rows);
    return hit;
  }

  // rows done with (collected or come back) go a week after, with their tokens
  var CID_DONE_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

  function cidOutboxTidy() {
    var rows = cidOutboxRows();
    var now = Date.now();
    var left = rows.filter(function (r) { return r.state === 'out' || !(Number(r.doneAt) > 0) || Number(r.doneAt) + CID_DONE_KEEP_MS > now; });
    if (left.length !== rows.length) save(K.cidOutbox, left);
  }

  function cidHistoryChanged() {
    if (typeof FoxyWallet._onHistoryChanged === 'function') {
      try { FoxyWallet._onHistoryChanged(); } catch (x) {}
    }
  }

  /* Filler for one wrap: a random length from none to half the token or `CID_PAD_MIN`, whichever is more, and never
   * more than `room` (what is left under `CID_SEND_MAX`, so a large payment still goes). NIP-44 pads
   * a message to a bucket (32 bytes up to 256, then an eighth of the next power of two), so this moves a wrap across
   * one bucket or two: what a relay sees of the size is the bucket, drawn afresh for every wrap. */
  function cidPad(tokenLength, room) {
    var r = window.CashuTS.createRandomSecretKey();
    var most = Math.min(Math.max(CID_PAD_MIN, Math.floor(Number(tokenLength) / 2) || 0), Math.max(0, Math.floor(Number(room)) || 0));
    return new Array(((r[0] << 16) | (r[1] << 8) | r[2]) % (most + 1) + 1).join('0');
  }

  /* The envelope: the token, the E its tag is bound to, and this phone's ID
   * with the tag that proves it (`cidFromName`), only where the keeper named an
   * ID for that contact (`cidPayAs`) or it is a payment sent back, this phone's
   * ID is in use and the tag was made; and filler of its own (`cidPad`). */

  function cidBody(row) {
    var j = /** @type {any} */ ({ v: 2, type: 'foxy-cashu-id', token: row.token, E: row.E });
    if (row.from && row.tag) { j.from = row.from; j.tag = row.tag; }
    if (row.note) j.note = String(row.note).slice(0, CID_NOTE_MAX);
    var mk = String(row.mark || '').toLowerCase();
    if (CID_HEX32.test(mk)) j.mk = mk;
    return cidPadded(j, String(row.token).length);
  }

  /* An envelope with its filler (`cidPad`), as text: `size` is what the filler is drawn against (a payment's token). */
  function cidPadded(j, size) {
    // the room left for filler: the send limit less the envelope with an empty `pad`, counted in UTF-8 bytes as the bridge does
    j.pad = '';
    var text = JSON.stringify(j), bare;
    // a lone surrogate cannot be encoded: counted at the most it could take
    try { bare = encodeURIComponent(text).replace(/%[0-9A-F]{2}/g, 'x').length; } catch (e) { bare = text.length * 3; }
    var pad = cidPad(size, CID_SEND_MAX - bare);
    // no filler fits: no `pad` at all, so an envelope within its nine bytes of the limit still goes, as before filler
    if (pad) j.pad = pad; else delete j.pad;
    return JSON.stringify(j);
  }

  // whether a row is due to go: never taken by a relay, or taken a day ago and not collected; and inside its locktime
  function cidDue(r, now) {
    if (r.state !== 'out') return false;
    if (Number(r.lockUntil) * 1000 <= now) return false;
    return !r.sentAt || now - (Number(r.lastSentAt) || Number(r.sentAt) || 0) >= CID_RESEND_MS;
  }

  // whether a row is one to ask its mint about: out, and sent, or past its locktime whether a relay took it or not (M3)
  function cidWatched(r, now) {
    return r.state === 'out' && (!!r.sentAt || Number(r.lockUntil) * 1000 <= now);
  }

  var cidSending = null;
  var cidRetryTimer = null;

  function cidRetryMs() { return CID_TESTS && Number(FoxyWallet._cashuIdRetryMs) > 0 ? Number(FoxyWallet._cashuIdRetryMs) : CID_RETRY_MS; }

  /* Every row due, sent, one at a time. A row is marked sent only once a
   * relay took it; a failure counts a try. While a row has never been taken by
   * a relay, once more a minute (a quarter of an hour after thirty tries), and
   * at once when the route comes back: the till's outbox rules. */
  function cidDeliverAll() {
    if (cidSending) return cidSending;
    var sent = 0;
    var now = Date.now();
    var due = cidOutboxRows().filter(function (r) { return cidDue(r, now); });
    var run = due.reduce(function (chain, r) {
      return chain.then(function () {
        /* No route: not a try. Each counted as one, and a phone offline for half an hour spent the thirty quick ones and
         * waited a quarter of an hour once it was back; the route's return sends it (`cidOnRoute`, neon audit REL-CONN-36). */
        if (!routeOpen()) return null;
        // Fix B: before a daily re-send (never a first send), ask the mint if it was already collected; send only if not, or if the mint does not answer
        var checkCollected = function () {
          if (!r.sentAt || !wallet) return Promise.resolve(false);
          var info = null;
          try { info = FoxyWallet.tokenInfo(r.token); } catch (e) { info = null; }
          if (!info || !info.proofs || !info.proofs.length) return Promise.resolve(false);
          var here = canonicalMint(mintUrl || '') === canonicalMint(String(info.mint || ''));
          var asking = here ? Promise.resolve(wallet) : awayWallet(canonicalMint(String(info.mint)));
          return asking.then(function (w) { return statesOf(w, info.proofs); }).then(function (states) {
            if (!Array.isArray(states) || states.length !== info.proofs.length) return false;
            if (!states.every(function (st) { return String(st) === 'SPENT'; })) return false;
            // Past the locktime, all-SPENT may be a reclaim from another device with the same words: never mark collected
            var lockUntil = Number(r.lockUntil) || cidLocktimeOf(info.proofs) || 0;
            if (lockUntil > 0 && Math.floor(Date.now() / 1000) >= lockUntil) {
              cidOutboxAmend(r.id, { state: 'spent', doneAt: Date.now() });
              if (r.hash) { try { amendTx(r.hash, { cidSpent: true }); FoxyWallet.settleTx(r.hash); FoxyWallet.forgetClaimedToken(r.token); } catch (x) {} }
              console.log('[foxy] ecash id: payment proofs spent past locktime (taken back or collected); marked spent, not collected');
              cidHistoryChanged();
              return true;
            }
            cidOutboxAmend(r.id, { state: 'collected', doneAt: Date.now() });
            cidBetaDone(r, 'ok');
            if (r.hash) { try { amendTx(r.hash, { cidCollected: true }); FoxyWallet.settleTx(r.hash); FoxyWallet.forgetClaimedToken(r.token); } catch (x) {} }
            console.log('[foxy] ecash id: a payment to a contact was collected; not re-sent');
            cidHistoryChanged();
            return true;
          }, function () { return false; });
        };
        return checkCollected().then(function (collected) {
          if (collected || !routeOpen()) return null;
          // to one of the sixteen keys of today (UTC), never to the delivery key itself
          var day = cidDay();
          var said = /** @type {{ relays?: number }} */ ({});
          // first copy keeps a random key and random slot; daily re-sends carry the copy mark (kind 0) and deterministic slot
          var wrapKey = r.sentAt && r.mark ? cidCopySecret(r.mark, day, 0) : '';
          return deliverOverNostr(cidDropTarget(r.to, day, wrapKey), cidBody(r), true, said, wrapKey || undefined).then(function () {
            var at = Date.now();
            // and once more, a while later, to one of tomorrow's: a receiver that listened today before it came asks only tomorrow's
            var fields = /** @type {any} */ ({ sentAt: r.sentAt || at, lastSentAt: at, aheadDay: day + 1, aheadAt: at + cidAheadDelay() });
            // (Build 32) the relays that took it, for the beta reports' `deliver.id` (`cidBetaDone`): a count only
            fields.relays = Math.max(Number(r.relays) || 0, Number(said.relays) || 0);
            // the first time a relay took it: its copy to this seed's recovery key goes at the clock's next moment (`cidCopyAll`)
            if (!r.copyAt && !r.copiedAt) fields.copyAt = at;
            cidOutboxAmend(r.id, fields);
            if (r.hash && !r.sentAt) { try { amendTx(r.hash, { cidSent: true }); } catch (x) {} }
            sent += 1;
            cidHistoryChanged();
          }, function (e) {
            cidOutboxAmend(r.id, { tries: (Number(r.tries) || 0) + 1 });
            console.warn('[foxy] ecash id: a payment was not sent yet:', (e && e.message) || e);
          });
        });
      });
    }, Promise.resolve()).then(function () {
      cidRetryArm();
      cidCopyArm();
      return sent;
    }, function (e) {
      console.warn('[foxy] ecash id: the outbox could not be sent:', (e && e.message) || e);
      cidRetryArm();
      cidCopyArm();
      return sent;
    });
    cidSending = run;
    var done = function () { if (cidSending === run) cidSending = null; };
    run.then(done, done);
    return run;
  }

  /* `ms` a quarter longer or shorter at random: every phone's outbox asked the relays on the minute (REL-CONN-36). */
  function cidJitter(ms) {
    var b = new Uint8Array(1);
    try { (window.crypto || window.msCrypto).getRandomValues(b); } catch (e) { b[0] = 128; }
    return Math.round(ms * (0.75 + (b[0] / 255) * 0.5));
  }

  function cidRetryArm() {
    if (cidRetryTimer) { clearTimeout(cidRetryTimer); cidRetryTimer = null; }
    // no route: nothing waits on a clock; the route's return sends what waits (`cidOnRoute`, REL-CONN-36)
    if (!routeOpen()) return;
    var left = cidOutboxRows().filter(function (r) { return r.state === 'out' && !r.sentAt && Number(r.lockUntil) * 1000 > Date.now(); });
    if (!left.length) return;
    var ms = cidRetryMs();
    if (left.every(function (r) { return Number(r.tries) >= CID_TRIES_FAST; })) ms *= CID_RETRY_SLOW;
    ms = cidJitter(ms);
    cidRetryTimer = setTimeout(function () {
      cidRetryTimer = null;
      cidDeliverAll().then(null, function () {});
    }, ms);
  }

  /* ---- the copy, to this seed's own recovery key ----
   *
   * The outbox is the only copy of an uncollected payment's token, and the
   * words do not bring storage back. So once a relay has taken a payment, a
   * copy of its row goes, gift-wrapped (NIP-17) as the payment went, to the
   * recovery key's own public half (m/129373'/20'/3'/0'/0', never the delivery
   * key, in no string, and the key of nothing else). A restore from the
   * words reads the copies back (`cidCopyArrived`) and the outbox's watch brings
   * home what nobody collected. A payment collected before its copy goes
   * sends none.
   *
   * Every copy of an Ecash ID payment, and the list copy, goes on one clock: a moment of each UTC day,
   * picked at random (`cidClockAt`), and then the list copy goes too, whether or
   * not anything changed. No payment, visit or name sets or moves that moment,
   * so a relay that pays two of this phone's IDs cannot tie them by a wrap to
   * the one recovery key coming after each. A page asleep at the moment sends a
   * few minutes after its next return (`cidCopyLater`). A card's drop-off copies
   * (08j-card-delivery.js `cdCopyAll`, 08k-card-dropoff.js `doCopyGrants`) go to
   * the same key on their own timing, not this clock: see ECASH-ID.md, What the
   * relays see. */
  var CID_COPY_V = 1;
  var cidCopyTimer = null;
  var cidCopying = null;

  // a random moment of UTC day `day`
  function cidClockMoment(day) {
    var r = window.CashuTS.createRandomSecretKey();
    return day * CID_DAY_MS + (((r[0] << 24) >>> 0) + (r[1] << 16) + (r[2] << 8) + r[3]) % CID_DAY_MS;
  }

  /* The clock's next moment, 0 for none. Set once the phone has anything to copy (its ID in use, or a payment whose copy
   * has not gone): a moment of the next UTC day. After that only a send moves it (`cidClockSet`). */
  function cidClockAt() {
    var st = cidIdsLoad();
    if (Number(st.copyAt) > 0) return Number(st.copyAt);
    var now = Date.now();
    if (!cidInUse() && !cidOutboxRows().some(function (r) { return cidCopyWanted(r, now); })) return 0;
    st.copyAt = cidClockMoment(cidDay() + 1);
    save(CID_IDS, st);
    return st.copyAt;
  }

  function cidClockDue(now) { var at = cidClockAt(); return at > 0 && at <= now; }

  // after a send: the next UTC day's moment; after a send a relay did not take, one to thirty minutes on
  function cidClockSet(missed) {
    var st = cidIdsLoad();
    if (missed) {
      st.copyAt = Date.now() + cidCopyDelay();
      st.copyTries = (Number(st.copyTries) || 0) + 1;
    } else {
      st.copyAt = cidClockMoment(cidDay() + 1);
      st.copiedAt = Date.now();
      st.copyTries = 0;
    }
    save(CID_IDS, st);
    cidCopyLaterDone();
  }

  /* A clock's moment that passed while Foxy was away or offline is not kept the moment Foxy comes back or the route does: that
   * is when every ID is listened to, and a copy to the one recovery key a fraction of a second after each day's listen
   * would tie the listen, and every ID in it, to that key (review of 2026-11-20). The rule, one line: it goes once Foxy has
   * been in the foreground a random three to thirty minutes in all since the moment passed (drawn once, only foreground
   * time counted, the rest kept across put-aways and launches in `foxy.cid.copylate`), and never sooner than twenty
   * seconds into a visit (`CID_COPY_LATE_GAP_MS`, from the return that started the wait running). So a person whose visits
   * last twenty seconds or more always has the copies go, a few visits on; visits all shorter than that never send them.
   * Every way a passed moment is met goes through here (`cidCatchUp`, `cidOnRoute`, `cidCopyArm`), never straight to
   * `cidCopyAll`. */
  var CID_COPY_BACK_MIN_MS = 3 * 60 * 1000;
  var CID_COPY_BACK_MAX_MS = 30 * 60 * 1000;
  var CID_COPY_LATE_GAP_MS = 20 * 1000;
  var CID_COPY_LATE = 'foxy.cid.copylate';
  var cidCopyLateTimer = null;
  var cidCopyLateFrom = 0;
  var cidCopyLateLeft = 0;
  function cidCopyLateDraw() {
    if (CID_TESTS && Number(FoxyWallet._cashuIdBackMs) > 0) return Number(FoxyWallet._cashuIdBackMs);
    var r = window.CashuTS.createRandomSecretKey();
    return CID_COPY_BACK_MIN_MS + ((r[0] << 16) | (r[1] << 8) | r[2]) % (CID_COPY_BACK_MAX_MS - CID_COPY_BACK_MIN_MS + 1);
  }
  function cidCopyLateGap() {
    return CID_TESTS && Number(FoxyWallet._cashuIdBackFloorMs) > 0 ? Number(FoxyWallet._cashuIdBackFloorMs) : CID_COPY_LATE_GAP_MS;
  }
  // what is kept: { on, left } (`on` while a wait is under way, `left` the foreground time it still needs, 0 once used up)
  function cidCopyLateKept() {
    var k = load(CID_COPY_LATE, {}) || {};
    // (written before `on` was kept: a positive `left` is a wait under way)
    var on = k.on === true || (k.on === undefined && Number(k.left) > 0);
    return { on: on, left: on ? Math.max(0, Number(k.left) || 0) : 0 };
  }
  function cidCopyLater() {
    if (cidCopyLateTimer) return;
    var kept = cidCopyLateKept();
    var left = kept.on ? kept.left : cidCopyLateDraw();
    if (!kept.on) save(CID_COPY_LATE, { on: true, left: left });
    cidCopyLateLeft = left;
    cidCopyLateFrom = Date.now();
    cidCopyLateTimer = setTimeout(function () {
      cidCopyLateTimer = null;
      save(CID_COPY_LATE, { on: false, left: 0 });
      cidCopyAll().then(null, function () {});
    }, Math.max(left, cidCopyLateGap()));
  }
  /* Put away or offline: the foreground time so far counts, and the rest waits for the next return. `awayMs`: time in the
   * background inside that span, which never counts (the native side's measure at `_resumed`, when nothing stopped the
   * wait as Foxy left: no route change heard, or one heard only after the return). What is left is stored as it is, down
   * to nothing: the twenty seconds are counted at each return (`cidCopyLater`), not added to what is left (review of
   * 2026-11-20, rounds 3 and 4). */
  function cidCopyLaterStop(awayMs) {
    if (!cidCopyLateTimer) return;
    clearTimeout(cidCopyLateTimer);
    cidCopyLateTimer = null;
    var open = Math.max(0, Date.now() - cidCopyLateFrom - Math.max(0, Number(awayMs) || 0));
    save(CID_COPY_LATE, { on: true, left: Math.max(0, cidCopyLateLeft - open) });
  }
  /* The page hidden (put away, the phone locked): the wait stops here, before iOS suspends its timers, so time in the
   * background is never counted as time open. */
  try {
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', function () { if (document.hidden) cidCopyLaterStop(0); });
      if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pagehide', function () { cidCopyLaterStop(0); });
    }
  } catch (e) {}
  // a copy gone (or a fresh moment set): nothing late is waiting any more
  function cidCopyLaterDone() {
    if (cidCopyLateTimer) { clearTimeout(cidCopyLateTimer); cidCopyLateTimer = null; }
    try { if (cidCopyLateKept().on) save(CID_COPY_LATE, { on: false, left: 0 }); } catch (e) {}
  }

  function cidCopyDelay() {
    if (CID_TESTS && Number(FoxyWallet._cashuIdCopyMs) > 0) return Number(FoxyWallet._cashuIdCopyMs);
    var r = window.CashuTS.createRandomSecretKey();
    var span = CID_COPY_MAX_MS - CID_COPY_MIN_MS;
    return CID_COPY_MIN_MS + (((r[0] << 16) | (r[1] << 8) | r[2]) % (span + 1));
  }

  // what goes to the recovery key: the row, everything a restore needs to watch it and bring it back
  /* With filler of its own, as a payment's envelope has (`cidPadded`): the copies' sizes told a relay watching the
   * recovery key what each payment was (red team 2026-11-22, EID-P4). The reader takes no notice of `pad`. */
  function cidCopyBody(r) {
    var body = /** @type {any} */ ({ v: CID_COPY_V, type: 'foxy-cashu-id-copy', token: r.token, E: r.E, contact: r.contact, to: r.to,
                       locktime: Number(r.lockUntil), index: Number(r.index), refund: r.refundPub, name: legacyName(r.name || ''),
                       mint: r.mint, unit: r.unit, amount: r.amount, at: r.at, sentAt: r.sentAt || null });
    var mk = String(r.mark || '').toLowerCase();
    if (CID_HEX32.test(mk)) body.mk = mk;
    return cidPadded(body, String(r.token || '').length);
  }

  // a row whose copy is still to go: out, taken by a relay (`copyAt` is when), not copied, its locktime ahead
  function cidCopyWanted(r, now) {
    return r.state === 'out' && !r.copiedAt && Number(r.copyAt) > 0 && Number(r.lockUntil) * 1000 > now;
  }

  /* At the clock's moment: every payment's copy still to go, then the list copy where this phone's ID is in use. Then
   * the clock moves to the next UTC day's moment; where a relay took one of them not, one to thirty minutes on, when
   * whatever did not go goes with the list copy again. */
  function cidCopyAll() {
    if (cidCopying) return cidCopying;
    var now = Date.now();
    if (!cidClockDue(now) || !routeOpen()) { cidCopyArm(); return Promise.resolve(0); }
    var due = cidOutboxRows().filter(function (r) { return cidCopyWanted(r, now); });
    var list = cidInUse();
    var sent = 0, missed = 0;
    var run = cidMine().then(function () {
      if (!CID_HEX32.test(cidRecoveryKey)) throw new Error('the phone gave no recovery key');
      var to = cidNprofile(cidRecoveryKey);
      return due.reduce(function (chain, r) {
        return chain.then(function () {
          return deliverOverNostr(to, cidCopyBody(r)).then(function () {
            cidOutboxAmend(r.id, { copiedAt: Date.now() });
            sent += 1;
          }, function (e) {
            missed += 1;
            cidOutboxAmend(r.id, { copyTries: (Number(r.copyTries) || 0) + 1 });
            console.warn('[foxy] ecash id: a payment’s copy was not sent yet:', (e && e.message) || e);
          });
        });
      }, Promise.resolve()).then(function () {
        if (list) return cidListSend(to).then(function (went) { if (!went) missed += 1; });
      });
    }).then(function () {
      cidClockSet(missed);
      if (sent) console.log('[foxy] ecash id: ' + sent + ' payment cop' + (sent === 1 ? 'y' : 'ies') + ' sent to this seed’s recovery key');
      return sent;
    }, function (e) {
      cidClockSet(1);
      console.warn('[foxy] ecash id: the copies could not be sent:', (e && e.message) || e);
      return sent;
    });
    cidCopying = run;
    var done = function () { if (cidCopying === run) cidCopying = null; cidCopyArm(); };
    run.then(done, done);
    return run;
  }

  /* ---- the next day's wrap ----
   *
   * Each time a relay takes a payment, the same envelope goes once more, one to five seconds later with filler of its
   * own (`cidPad`), wrapped to one of the next UTC day's keys (`aheadDay`): a receiver whose phone listened today
   * before the payment was posted does not ask today's keys again tomorrow, and finds it among tomorrow's. One whose
   * day has already gone by when it is finally sent (the page slept) goes to today's keys, and a new next-day wrap is
   * set behind it. */
  var cidAheadSending = null;

  // one to five seconds: the page is surely still awake, and the wrap goes to another day's key on its own circuit
  function cidAheadDelay() {
    if (CID_TESTS && Number(FoxyWallet._cashuIdAheadMs) > 0) return Number(FoxyWallet._cashuIdAheadMs);
    var r = window.CashuTS.createRandomSecretKey();
    return 1000 + (((r[0] << 8) | r[1]) % 4001);
  }

  function cidAheadDue(r, now) {
    return r.state === 'out' && Number(r.aheadAt) > 0 && Number(r.aheadAt) <= now && Number(r.lockUntil) * 1000 > now;
  }

  function cidAheadAll() {
    if (cidAheadSending) return cidAheadSending;
    var now = Date.now();
    var due = cidOutboxRows().filter(function (r) { return cidAheadDue(r, now); });
    if (!due.length || !routeOpen()) return Promise.resolve(0);
    var sent = 0;
    var run = due.reduce(function (chain, r) {
      return chain.then(function () {
        var day = Number(r.aheadDay) || 0;
        var today = cidDay();
        /* Anything but tomorrow is late (the page slept between the two, even into the wrap's own day, when the receiver
         * may have finished that day's listen already): it goes to today's keys instead, and a new next-day wrap is set
         * behind it. A day this phone's clock cannot have meant is today's too. */
        var late = day !== today + 1;
        var to = late ? today : day;
        var wrapKey = r.mark ? cidCopySecret(r.mark, to, 1) : '';
        return deliverOverNostr(cidDropTarget(r.to, to, wrapKey), cidBody(r), true, undefined, wrapKey || undefined).then(function () {
          cidOutboxAmend(r.id, late ? { aheadDay: today + 1, aheadAt: Date.now() + cidAheadDelay(), aheadSentAt: Date.now(), aheadTries: 0 }
                                    : { aheadAt: 0, aheadSentAt: Date.now(), aheadTries: 0 });
          sent += 1;
        }, function (e) {
          // tried again on the first wrap's schedule (`cidRetryArm`): once a minute, a quarter of an hour after thirty tries
          var tries = (Math.floor(Number(r.aheadTries)) || 0) + 1;
          cidOutboxAmend(r.id, { aheadAt: Date.now() + cidJitter(cidRetryMs() * (tries >= CID_TRIES_FAST ? CID_RETRY_SLOW : 1)), aheadTries: tries });
          console.warn('[foxy] ecash id: a payment’s second wrap was not sent yet:', (e && e.message) || e);
        });
      });
    }, Promise.resolve()).then(function () { return sent; }, function () { return sent; });
    cidAheadSending = run;
    var done = function () { if (cidAheadSending === run) cidAheadSending = null; cidCopyArm(); };
    run.then(done, done);
    return run;
  }

  // the clock's moment or the next-day wrap's, kept by one timer (and on every catch-up, for a page that slept through it)
  function cidCopyArm() {
    if (cidCopyTimer) { clearTimeout(cidCopyTimer); cidCopyTimer = null; }
    var next = /** @type {any} */ (cidOutboxRows().filter(function (r) { return r.state === 'out'; }).reduce(function (all, r) {
      // one already due while the route is down waits for the route's return (`cidOnRoute`), not for this timer
      if (Number(r.aheadAt) > 0 && (Number(r.aheadAt) > Date.now() || routeOpen())) all.push(Number(r.aheadAt));
      return all;
    }, /** @type {number[]} */ ([])));
    var clockAt = cidClockAt();
    var armedAt = Date.now();
    /* A moment still to come is this timer's; one already passed (met at a return, after a delivery or a look ahead) goes
     * the late way (`cidCopyLater`), never a second after whatever armed this, which was the listen's moment too. One
     * passed while the route is down waits for the route's return (`cidOnRoute`). */
    if (clockAt && clockAt > armedAt) next.push(clockAt);
    else if (clockAt && routeOpen()) cidCopyLater();
    next = next.sort(function (a, b) { return a - b; })[0];
    if (!next) return;
    cidCopyTimer = setTimeout(function () {
      cidCopyTimer = null;
      var now = Date.now();
      if (cidOutboxRows().some(function (r) { return cidAheadDue(r, now); })) cidAheadAll().then(null, function () {});
      // the moment came while Foxy was open: it goes now; one that had passed already when this was armed, the late way
      if (cidClockDue(now)) {
        if (cidClockAt() > armedAt) cidCopyAll().then(null, function () {});
        else cidCopyLater();
      } else cidCopyArm();
    }, Math.max(1000, next - Date.now()));
  }

  /* ---- the list copy: the IDs' names and count, to this seed's recovery key ----
   *
   * At each of the clock's moments, once a UTC day, whether or not anything changed (`cidCopyAll`), so that a relay
   * holds a recent one: { v: 1, type: 'foxy-cashu-ids', next, ids: [[index, name], …], at, tag }, every named ID and
   * every ID ever paid (its name '' with none), the most recently active 200, and when it was made. Wrapped to the
   * recovery key as a payment's copy is: a relay sees a wrap to that key and its size, never an index or a name. Read
   * back after a restore (`cidListCopyOne`), it is believed only with its tag, which only these words make: the paying
   * key's HMAC (`cashuIdEphemeral`) over the copy's digest times G as the "receiver", at locktime 0, which no payment
   * has. So nobody else can name this phone's IDs, push its count up to make it listen on a million, or make an old
   * copy look new. */
  var CID_LIST_TAG = 'foxy-cashu-ids-v1';

  function cidListBody(st) {
    var rows = Object.keys(st.rows).map(Number).filter(function (k) {
      var r = cidRow(st, k);
      return Number.isInteger(k) && k < st.next && !!(r.n || r.p);
    }).sort(function (a, b) {
      var ra = cidRow(st, a), rb = cidRow(st, b);
      return Math.max(Number(rb.p) || 0, Number(rb.s) || 0) - Math.max(Number(ra.p) || 0, Number(ra.s) || 0) || b - a;
    }).slice(0, CID_LIST_MOST);
    return { v: 1, type: CID_LIST_TYPE, next: st.next, ids: rows.map(function (k) { return [k, String(cidRow(st, k).n || '')]; }), at: Date.now() };
  }

  // the tag over a list copy without its tag (`at` in it where the copy has one): 64 hex, from the phone
  function cidListProof(j) {
    var plain = JSON.stringify({ v: j.v, type: j.type, next: j.next, ids: j.ids, at: j.at });
    var t = BigInt('0x' + hexOf(sha256(cidUtf8(CID_LIST_TAG + plain)))) % cidOrder();
    if (t === BigInt(0)) t = BigInt(1);
    var G = window.CashuTS.pointFromHex('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
    var to = G.multiply(t).toHex(true);
    return nativeJson('cashuIdEphemeral', { to: to, index: 0, locktime: 0 }, 60000).then(function (r) {
      var tag = String((r && r.base) || '').toLowerCase();
      if (!CID_HEX32.test(tag)) throw new Error('the phone gave no tag for the list');
      return tag;
    });
  }

  // the list copy, sent: 1 once a relay took it, 0 when none did (the clock tries again, `cidClockSet`)
  function cidListSend(to) {
    var st = cidIdsLoad();
    var j = /** @type {any} */ (cidListBody(st));
    return cidListProof(j).then(function (tag) {
      j.tag = tag;
      // with filler, as every copy to the recovery key has (EID-P4); the tag is over the list alone (`cidListProof`)
      return deliverOverNostr(to, cidPadded(j, JSON.stringify(j.ids).length));
    }).then(function () {
      console.log('[foxy] ecash id: the list of ' + j.ids.length + ' Ecash ID(s) sent to this seed’s recovery key');
      return 1;
    }, function (e) {
      console.warn('[foxy] ecash id: the list was not sent yet:', (e && e.message) || e);
      return 0;
    });
  }

  /* A list copy read back after a restore: believed only with this seed's tag, then every name put back on its index
   * (a name given on this phone since stays, and one read from an older copy gives way to a newer copy's), every ID it
   * lists kept in the list, and the count raised to its `next`. A copy made before the restore raises it a thousand
   * past that, for the IDs the lost phone showed after its last copy went (never past a million). 'rebuilt' or
   * 'refused'. */
  function cidListCopyOne(j, no) {
    var next = Number(j.next);
    if (j.v !== 1 || !Number.isInteger(next) || next < 0 || !Array.isArray(j.ids) || j.ids.length > CID_LIST_MOST || !CID_HEX32.test(String(j.tag || ''))
        || (j.at !== undefined && !(Number.isSafeInteger(j.at) && j.at > 0))) {
      return no('it is not shaped like a list of Ecash IDs');
    }
    var ids = [];
    for (var i = 0; i < j.ids.length; i++) {
      var e = j.ids[i];
      if (!Array.isArray(e) || e.length !== 2 || !Number.isInteger(e[0]) || e[0] < 0 || e[0] >= next || typeof e[1] !== 'string' || e[1].length > CID_NAME_MAX * 4) {
        return no('it lists an ID that is not one');
      }
      ids.push([e[0], e[1]]);
    }
    return cidListProof({ v: j.v, type: j.type, next: next, ids: j.ids, at: j.at }).then(function (tag) {
      if (tag !== String(j.tag).toLowerCase()) return no('it was not made by these words');
      var st = cidIdsLoad();
      var made = Number(j.at) || 0;
      var restored = Number(load(CID_RECOVER, 0)) || 0;
      var deep = made > 0 && restored > 0 && made < restored ? CID_RESTORE_DEPTH : 0;
      st.next = Math.max(st.next, Math.min(next + deep, 1000000));
      ids.forEach(function (x) {
        var r = cidRow(st, x[0]);
        var name = cidCleanName(x[1]);
        // a name given on this phone has no `nt`, and stays; one from a copy gives way to a newer copy's
        var put = name && (!r.n || (Number(r.nt) > 0 && made > Number(r.nt)));
        st.rows[x[0]] = Object.assign({}, r, put ? { n: name, nt: made || 1 } : {}, r.p ? {} : { p: 1 });
      });
      save(CID_IDS, st);
      console.log('[foxy] ecash id: the list of ' + ids.length + ' Ecash ID(s) read back');
      return 'rebuilt';
    }, function () { return no('the phone could not check it'); });
  }

  /* ---- a restore: the copies read back ---- */

  var cidCopyChain = Promise.resolve();

  /* A copy from the recovery key's inbox (`cashuIdCopiesOpen`), one at a time.
   * 'rebuilt', 'seen' (the outbox has it), 'collected' (the mint has it all as
   * spent: nothing to bring back), or 'refused'. Never rejects.
   *
   * Believed only where this seed made it: its refund key is this seed's lock
   * key at the index it names, and every piece's E is one of the throwaway keys
   * this seed's paying key gives for that contact, index and locktime, with the
   * contact's ID blinded by it at slot 0 and the refund key at slot 1. Nobody
   * without the words can make one of those, so a copy anyone else sends to the
   * recovery key (its public half is on every wrap a relay holds) is dropped. */
  function cidCopyArrived(body) {
    var run = cidCopyChain.then(function () { return cidCopyOne(body); }).then(null, function (e) {
      console.warn('[foxy] ecash id: a copy could not be read:', (e && e.message) || e);
      return 'refused';
    });
    cidCopyChain = run.then(function () {}, function () {});
    return run;
  }

  function cidTokenKey(token) { return hexOf(sha256(cidUtf8(String(token))).slice(0, 16)); }

  function cidCopyOne(body) {
    var no = function (why) { console.warn('[foxy] ecash id: a copy was dropped: ' + why); return 'refused'; };
    var text = typeof body === 'string' ? body : '';
    if (!text || text.length > CID_BODY_MAX) return no('it is larger than any payment');
    var j = null;
    try { j = JSON.parse(text); } catch (e) { j = null; }
    // (a copy of money sent to a card for pickup: 08j-card-delivery.js `cdCopyOne`)
    if (j && typeof j === 'object' && j.type === CD_COPY_TYPE) return cdCopyOne(j);
    // (a copy of a card's Drop Off IDs: 08k-card-dropoff.js `doGrantsCopyOne`)
    if (j && typeof j === 'object' && j.type === DO_COPY_TYPE) return doGrantsCopyOne(j);
    if (j && typeof j === 'object' && j.type === CID_LIST_TYPE) return cidListCopyOne(j, no);
    if (!j || typeof j !== 'object' || j.type !== 'foxy-cashu-id-copy' || j.v !== CID_COPY_V) return no('it is not a copy of a payment');
    var contact = String(j.contact || '').toLowerCase(), to = String(j.to || '').toLowerCase(), refund = String(j.refund || '').toLowerCase();
    var locktime = Number(j.locktime), index = Number(j.index);
    if (typeof j.token !== 'string' || !CID_HEX33.test(contact) || !CID_HEX32.test(to) || !CID_HEX33.test(refund)
        || !Number.isSafeInteger(locktime) || locktime <= 0 || !Number.isInteger(index) || index < 0 || index > 0x7fffffff) {
      return no('it is not shaped like one');
    }
    var tk = cidTokenKey(j.token);
    if (cidOutboxRows().some(function (r) { return (r.tokenKey || cidTokenKey(r.token)) === tk; })) return 'seen';
    var info = null;
    try { info = FoxyWallet.tokenInfo(j.token); } catch (e) { info = null; }
    var mint = info ? canonicalMint(String(info.mint || '')) : '';
    var unit = info ? unitOf(info.unit) : '';
    var ps = (info && info.proofs) || [];
    if (!mint || mintUrlProblem(mint) || (unit !== 'sat' && unit !== 'usd')) return no('its token is not one Foxy would hold');
    if (!ps.length || ps.length > CID_PIECES_MAX) return no('its token holds no pieces');
    var tagOf = function (pr, name) {
      try { var t = (JSON.parse(pr.secret)[1].tags || []).filter(function (x) { return Array.isArray(x) && x[0] === name; })[0]; return t ? String(t[1]) : ''; }
      catch (e) { return ''; }
    };
    if (!ps.every(function (pr) {
      return CID_HEX33.test(String(pr.p2pk_e || '').toLowerCase()) && CID_HEX33.test(String(lockedTo(pr) || '').toLowerCase())
        && Number(tagOf(pr, 'locktime')) === locktime && CID_HEX33.test(tagOf(pr, 'refund').toLowerCase());
    })) return no('its pieces are not a payment to a contact');
    // the refund key: this seed's lock key at that index
    return nativeJson('p2pkPubkeys', { start: index, count: 1 }, 60000).then(function (k) {
      var pub = String(((k && k.pubkeys) || [])[0] || '').toLowerCase();
      if (pub !== refund) return no('its refund key is not this seed’s');
      // and every E this seed's own, for that contact, index and locktime
      return nativeJson('cashuIdEphemeral', { to: contact, index: index, locktime: locktime }, 60000).then(function (e0) {
        var base = String((e0 && e0.base) || '').toLowerCase();
        if (!CID_HEX32.test(base)) return no('the phone gave no keys for it');
        var want = {};
        ps.forEach(function (pr) { want[String(pr.p2pk_e).toLowerCase()] = pr; });
        var left = ps.length;
        for (var jx = 0; jx < CID_PIECES_MAX && left > 0; jx++) {
          var b = cidBlind(contact, cidPieceKey(base, jx), refund);
          var pr = want[b.E];
          if (!pr) continue;
          if (String(lockedTo(pr) || '').toLowerCase() !== b.L || tagOf(pr, 'refund').toLowerCase() !== b.R) return no('a piece is not locked as this seed locks');
          delete want[b.E];
          left -= 1;
        }
        if (left > 0) return no('its pieces were not made by this seed');
        return cidCopyKeep(j, info, mint, unit, contact, to, refund, locktime, index, tk);
      });
    });
  }

  /* A copy that checks out: into the outbox as the row it was, unless the mint
   * has every piece as spent already (collected: nothing to bring back). The
   * watch then does the rest (`cidWatchAll`): resent daily while it waits,
   * collected, or brought back by the refund key after its locktime. */
  function cidCopyKeep(j, info, mint, unit, contact, to, refund, locktime, index, tk) {
    var here = !!wallet && canonicalMint(mintUrl || '') === mint;
    var asking = !wallet || !routeOpen() ? Promise.reject(new Error('no route'))
      : (here ? Promise.resolve(wallet) : awayWallet(mint));
    return asking.then(function (w) { return statesOf(w, info.proofs); }).then(function (states) {
      return (states || []).length === info.proofs.length && states.every(function (st) { return String(st) === 'SPENT'; });
    }, function () { return false; }).then(function (collected) {
      if (collected) { console.log('[foxy] ecash id: a copy of a payment its contact collected; nothing to bring back'); return 'collected'; }
      if (cidOutboxRows().some(function (r) { return (r.tokenKey || cidTokenKey(r.token)) === tk; })) return 'seen';
      var now = Date.now();
      var row = { id: 'cidr' + tk.slice(0, 16), to: to, contact: contact, name: cidCleanName(j.name) || 'an Ecash ID',
                  E: CID_HEX33.test(String(j.E || '').toLowerCase()) ? String(j.E).toLowerCase() : String(info.proofs[0].p2pk_e).toLowerCase(),
                  token: j.token, tokenKey: tk, mint: mint, unit: unit, amount: Math.round(satsOf(j.amount) || 0) || sumProofs(info.proofs),
                  hash: '', at: Number(j.at) || now, lockUntil: locktime, index: index, refundRow: '', refundPub: refund,
                  from: '', tag: '', note: '', mark: CID_HEX32.test(String(j.mk || '').toLowerCase()) ? String(j.mk).toLowerCase() : '',
                  sentAt: Number(j.sentAt) || now, lastSentAt: now, tries: 0, state: 'out',
                  copiedAt: now, restored: true };
      cidOutboxPut(row);
      console.log('[foxy] ecash id: a payment to ' + row.name + ' nobody has collected was found again from this seed’s copy');
      cidHistoryChanged();
      if (routeOpen()) cidWatchAll().then(null, function () {});
      return 'rebuilt';
    });
  }

  /* ---- collected, or come back ---- */

  var cidWatching = null;

  /* Every row still out that a relay took, or whose locktime has passed whether
   * or not one did, asked of its mint (with a route): all spent is collected;
   * past its locktime with pieces unspent, those come back with this phone's
   * refund key (`cidTakeBack`). Resolves { collected, back, rows }: `rows` names each row this watch found collected or
   * took back ({ id, hash, token, how: 'collected' | 'back', amount }), so a caller says only what happened to its own
   * (FIND LOST MONEY's TAKE IT BACK, 26x-help-flows.js `hxTakeBack`). */
  /* (Build 32) The beta reports' `deliver.id`: from the first relay taking the payment (`sentAt`) to the receiver taking it ('ok') or
   * it coming back ('cut'), with how many relays took it. A wait past an hour is said as the hour (the longest a step may be). */
  function cidBetaDone(r, how) {
    if (!(Number(r.sentAt) > 0)) return;
    var began = Math.max(Number(r.sentAt), Date.now() - 3600000);
    var relays = Number(r.relays) || 0;
    if (how === 'ok') betaStep('deliver.id', began, 'ok', { counts: { relays: relays } });
    else betaStep('deliver.id', began, 'cut', { counts: { relays: relays } });
  }

  function cidWatchAll() {
    if (cidWatching) return cidWatching;
    var out = { collected: 0, back: 0, rows: /** @type {Array<any>} */ ([]) };
    var now = Date.now();
    var rows = cidOutboxRows().filter(function (r) { return cidWatched(r, now); });
    if (!rows.length || !wallet || !routeOpen()) return Promise.resolve(out);
    var run = rows.reduce(function (chain, r) {
      return chain.then(function () {
        var info = null;
        try { info = FoxyWallet.tokenInfo(r.token); } catch (e) { info = null; }
        if (!info || !info.proofs || !info.proofs.length) return null;
        var due = Number(r.lockUntil) * 1000 <= Date.now();
        var here = canonicalMint(mintUrl || '') === canonicalMint(String(info.mint || ''));
        var asking = here ? Promise.resolve(wallet) : awayWallet(canonicalMint(String(info.mint)));
        return asking.then(function (w) {
          return statesOf(w, info.proofs).then(function (states) {
            var spent = states.filter(function (st) { return String(st) === 'SPENT'; }).length;
            if (spent === info.proofs.length) {
              cidOutboxAmend(r.id, { state: 'collected', doneAt: Date.now() });
              cidBetaDone(r, 'ok');
              if (r.hash) { try { amendTx(r.hash, { cidCollected: true }); FoxyWallet.settleTx(r.hash); FoxyWallet.forgetClaimedToken(r.token); } catch (x) {} }
              console.log('[foxy] ecash id: a payment to a contact was collected');
              out.collected += 1;
              out.rows.push({ id: r.id, hash: r.hash || '', token: r.token, how: 'collected', amount: 0 });
              cidHistoryChanged();
              return null;
            }
            if (!due) return null;
            return cidTakeBack(r, info, states).then(function (n) {
              if (n) { out.back += 1; out.rows.push({ id: r.id, hash: r.hash || '', token: r.token, how: 'back', amount: n, unit: unitOf(info.unit) || 'sat' }); cidBetaDone(r, 'cut'); }
            });
          });
        }).then(null, function (e) {
          console.warn('[foxy] ecash id: a payment out could not be looked at yet:', (e && e.message) || e);
        });
      });
    }, Promise.resolve()).then(function () { cidOutboxTidy(); return out; });
    cidWatching = run;
    var done = function () { if (cidWatching === run) cidWatching = null; };
    run.then(done, done);
    return run;
  }

  /* Past its locktime: the pieces still unspent are this phone's again, by its
   * refund key R (the lock-key index the row kept, or found again from the words
   * where the row has gone), whose blinding by each piece's E (slot 1) cashu-ts
   * works out as it signs (`signP2PKProofs`). Taken in as any locked ecash
   * signed for is. The mint refuses the refund key before the locktime
   * (NUT-11), so nothing here can take back money the contact can still
   * collect. Resolves the amount taken back. */
  function cidTakeBack(r, info, states) {
    var live = info.proofs.filter(function (pr, i) { return String(states[i]) === 'UNSPENT'; });
    if (!live.length) return Promise.resolve(0);
    return lockKeyMatching(String(r.refundPub || ''), FoxyWallet._lockPubOf).then(function (key) {
      if (!key) throw new Error('this phone’s seed does not give the key that payment comes back to');
      if (FoxyWallet._lockPubOf(key) !== String(r.refundPub || '').toLowerCase()) throw new Error('the key that payment comes back to is not this seed’s');
      var CT = window.CashuTS;
      var signed = CT.signP2PKProofs(live, key).map(function (pr) {
        var c = Object.assign({}, pr, { witness: typeof pr.witness === 'string' ? pr.witness : JSON.stringify(pr.witness) });
        delete c.p2pk_e;
        return c;
      });
      if (!signed.every(function (pr) { try { return CT.isP2PKSpendAuthorised(pr) === true; } catch (e) { return false; } })) {
        throw new Error('the refund key cannot take it back yet');
      }
      var memo = 'Came back: ' + legacyName(r.name) + ' did not collect it';
      var mint = canonicalMint(String(info.mint));
      var token = encodeToken(mint, signed, unitOf(info.unit) || 'sat');
      return FoxyWallet.receiveToken(token, { memo: memo, away: canonicalMint(mintUrl || '') !== mint }).then(function (got) {
        cidOutboxAmend(r.id, { state: 'back', doneAt: Date.now() });
        if (got && got.hash) { try { amendTx(got.hash, { memo: memo, cid: 'back' }); } catch (x) {} }
        if (r.hash) { try { amendTx(r.hash, { cidBack: true }); FoxyWallet.forgetClaimedToken(r.token); } catch (x) {} }
        dropLockKey(r.refundRow);
        var n = Math.round(satsOf(got && (got.amount != null ? got.amount : got.sats)));
        console.log('[foxy] ecash id: a payment its contact did not collect came back');
        cidHistoryChanged();
        if (typeof FoxyWallet._onTakenBack === 'function') {
          try { FoxyWallet._onTakenBack({ sats: unitOf(info.unit) === 'usd' ? 0 : n, unit: unitOf(info.unit) || 'sat', amount: n, hash: got && got.hash }); } catch (x) {}
        }
        return n;
      });
    });
  }

  /* ---- paying a contact ---- */

  /* The locktime of a payment made now: the day thirty days on, at a random
   * second of it, so the mint, which reads it at every claim, is not told when
   * the payment was made to the second (M4). In the suites, `_cashuIdLockS`
   * seconds on exactly. */
  function cidLocktime(nowMs) {
    var now = Math.floor((nowMs || Date.now()) / 1000);
    if (CID_TESTS && Number(FoxyWallet._cashuIdLockS) > 0) return now + Math.floor(Number(FoxyWallet._cashuIdLockS));
    var day = Math.floor((now + CID_LOCK_S) / CID_DAY_S) * CID_DAY_S;
    var r = window.CashuTS.createRandomSecretKey();
    var offset = ((r[0] << 16) | (r[1] << 8) | r[2]) % CID_DAY_S;
    return day + offset;
  }

  // one payment to a contact at a time: its throwaway keys are handed to the send by the contact's key (`p2bkSources`)
  var cidPaying = null;
  // the row of the payment being made in this page, which `cidMakingFinish` leaves to it
  var cidMakingNow = '';

  /* A making row with its token in: E checked against the pieces (blinded, each with its E, none locked to the ID or
   * the refund key as they are), the mint the token is at, and out. Its history entry says who it went to. */
  function cidMakingFill(row, token, hash) {
    var info = FoxyWallet.tokenInfo(token);
    var proofs = (info && info.proofs) || [];
    if (!proofs.length || !proofs.every(function (pr) {
      var lock = String(lockedTo(pr) || '').toLowerCase();
      return CID_HEX33.test(String(pr.p2pk_e || '').toLowerCase()) && lock !== row.contact && lock !== row.refundPub;
    })) {
      console.error('[foxy] ecash id: a payment was made whose pieces are not blinded; it is kept to come back after its locktime');
    }
    var E = proofs.some(function (pr) { return String(pr.p2pk_e || '').toLowerCase() === row.E; })
      ? row.E : String((proofs[0] && proofs[0].p2pk_e) || '').toLowerCase();
    // the tag was made for the first piece's E: a token without it goes unnamed rather than with a name that does not prove
    var named = E === row.E;
    var out = Object.assign({}, row, { token: token, E: E, hash: hash || row.hash, state: 'out',
      mint: canonicalMint(String((info && info.mint) || row.mint || mintUrl || '')),
      from: named ? row.from : '', tag: named ? row.tag : '' });
    delete out.memo;
    if (out.hash) {
      var marks = /** @type {any} */ ({ memo: row.memo || ('To ' + row.name), cid: 'out' });
      if (row.name) marks.to = row.name;
      if (row.tillTipTo) { marks.tillTipTo = row.tillTipTo; marks.tillTipSale = String(row.tillTipSale || ''); }
      try { amendTx(out.hash, marks); } catch (x) {}
    }
    return out;
  }

  /* A making row whose send made nothing: dropped, with its refund key's row, but never while a swap's record names its
   * entry (that record can still rebuild the payment, `finishLockedSend`) or its token is on file. `keepKey`: the send
   * kept its record to rebuild it, so the key stays. */
  function cidMakingDrop(row, keepKey) {
    try {
      if (loadSwaps().some(function (s) { return s && s.hash === row.hash; })) return false;
      if (cidMadeToken(row.hash)) return false;
      var left = load(K.cidOutbox, []);
      if (Array.isArray(left)) save(K.cidOutbox, left.filter(function (r) { return !(r && r.id === row.id); }));
      if (!keepKey) { try { dropLockKey(row.refundRow); } catch (x) {} }
      return true;
    } catch (e) {
      console.warn('[foxy] ecash id: a payment that was not made could not be let go yet:', (e && e.message) || e);
      return false;
    }
  }

  // the token a send filed under `hash`, from its note or the last-token slot (`keepSentToken`, `writeLockedSend`), or ''
  function cidMadeToken(hash) {
    if (!hash) return '';
    var note = (load('foxy.txmeta', {}) || {})[hash] || {};
    if (typeof note.token === 'string' && note.token) return note.token;
    var last = load(K.outtok, null);
    return last && last.hash === hash && typeof last.token === 'string' ? last.token : '';
  }

  /* On launch and every catch-up, after the swaps a kill left are rebuilt (`recoverSwaps`, `writeLockedSend` files the
   * token under the entry the row names): a row still making gets its token and goes out, to be delivered, copied and
   * taken back as any other; one whose send never happened (no token, no record) goes. Answers how many were finished. */
  function cidMakingFinish() {
    var n = 0;
    var rows = cidOutboxRows().filter(function (r) { return r.state === 'making' && r.id !== cidMakingNow; });
    rows.forEach(function (r) {
      try {
        var token = cidMadeToken(r.hash);
        if (token) {
          cidOutboxPut(cidMakingFill(r, token, r.hash));
          n += 1;
          console.log('[foxy] ecash id: a payment to a contact that was being made when Foxy closed is in the outbox again');
          return;
        }
        if (cidMakingDrop(r, false)) console.log('[foxy] ecash id: a payment to a contact that was never made is let go; nothing was spent');
      } catch (e) {
        console.warn('[foxy] ecash id: a payment being made when Foxy closed could not be finished yet:', (e && e.message) || e);
      }
    });
    if (n) cidHistoryChanged();
    return n;
  }

  /* `who`: a contact's ID string or its ID key. `amount`: sats, or cents for
   * dollars (`opts.unit`). Resolves { hash, token, sent, name, lockUntil, row }:
   * `sent` once a relay has taken it, otherwise it waits in the outbox and goes
   * as soon as one will. Nothing that unlocks the token is kept here, and its
   * throwaway keys are the seed's (CashuID.payBase over the contact's ID, the
   * refund key's index and the locktime), so this phone's words find its E and
   * its blinded refund key again. */
  function cidPay(who, amount, opts) {
    var o = opts || {};
    var read = /** @type {any} */ (null);
    var text = String(who || '').trim();
    // (a payment sent back, `cidSendBack`: the payer's ID and delivery key as this phone knows them, a contact or not)
    if (o.read && CID_HEX33.test(String(o.read.id || '')) && CID_HEX32.test(String(o.read.nostr || ''))) {
      read = { id: String(o.read.id), nostr: String(o.read.nostr) };
    } else if (CID_HEX33.test(text.toLowerCase())) {
      var c0 = cidContactOf(text);
      read = c0 ? { id: c0.cid.id, nostr: c0.cid.nostr } : null;
    } else {
      var r0 = /** @type {any} */ (cidRead(text));
      read = r0.id ? r0 : null;
    }
    if (!read) return Promise.reject(new Error('That is not an Ecash ID.'));
    var contact = cidContactOf(read.id);
    var name = cidCleanName(o.name || (contact && contact.name)) || 'an Ecash ID';
    var unit = unitOf(o.unit) || 'sat';
    var want = Math.round(Number(amount) || 0);
    if (!(want > 0)) return Promise.reject(new Error('Ask for an amount above zero.'));
    if (!routeOpen()) return Promise.reject(new Error('Paying an Ecash ID needs a connection. Nothing was sent.'));
    // from the mint named (`o.atMint`: SEND ALL's leg), or not at all; its send checks again as the money leaves
    if (o.atMint) { var away = notAtMint(o.atMint); if (away) return Promise.reject(away); }
    // as a till checks before it makes a code (08d-till.js): a mint that does not honour a lock would let anyone spend it
    if (!tillMintLocks(mintUrl)) {
      return Promise.reject(new Error((mintUrl ? hostOf(canonicalMint(mintUrl)) : fallbackWord('This mint')) + ' does not say it honours a lock (NUT-11), so a contact cannot be paid from it. Nothing was sent.'));
    }
    if (cidPaying) return Promise.reject(new Error('A payment to a contact is being made. Try again in a moment.'));
    var rowId = 'cid' + Date.now().toString(36) + hexOf(window.CashuTS.createRandomSecretKey()).slice(0, 8);
    var refundRow = 'cid-refund-' + rowId;
    /* Named as the ID the keeper named for this contact (`cidPayAs`), so their phone names this one as they know it; else
     * as no ID at all (-1). A payment sent back names the ID it came to (`as`), the one its payer already holds. */
    var payAs = Number.isInteger(o.as) && o.as >= 0 && o.as < CID_INDEX_LIMIT ? o.as : cidPayAs(read.id);
    var run = cidIsOwn(read.id).then(function (own) {
      if (own) throw new Error('That is your own Ecash ID.');
      return payAs >= 0 ? cidMine(payAs) : null;
    }).then(function (mine) {
      return primeLockPool().then(function () { return mine; });
    }).then(function (mine) {
      var refundPub = takeLockKey(refundRow, { unit: unit });
      if (!refundPub) throw new Error('This phone could not set a key for the money to come back to. Nothing was sent.');
      var index = Number((lockKeys()[refundRow] || {}).i);
      if (!Number.isInteger(index) || index < 0) throw new Error('This phone could not set a key for the money to come back to. Nothing was sent.');
      var lockUntil = cidLocktime();
      /* The outbox row first, then the money (red team 2026-11-22, EID-S2). The row used to be written only once the send
       * had come back: a kill or a full store between the two left the locked token on a history note alone, never
       * delivered, never copied to the recovery key and never taken back (a locked token is not reclaimed by hand). So E
       * and the tag are worked out from the throwaway keys before anything is spent (the first piece's key is known),
       * the row is written as "making" with the entry the send will write (`sendHashFor`), and only then is the send
       * made; it is marked out once the token is in it, and a relaunch finishes any row still making
       * (`cidMakingFinish`). A row that cannot be written spends nothing. */
      var sendHash = 'token-' + rowId;
      return nativeJson('cashuIdEphemeral', { to: read.id, index: index, locktime: lockUntil }, 60000).then(function (j) {
        var base = String((j && j.base) || '').toLowerCase();
        if (!CID_HEX32.test(base)) throw new Error('The phone did not give the keys for that payment. Nothing was sent.');
        var E0 = String(cidBlind(read.id, cidPieceKey(base, 0)).E || '').toLowerCase();
        // the payer's name, proved: only an ID named for this contact, and only where this phone's ID is in use
        var naming = mine && cidInUse() && CID_HEX33.test(E0)
          ? nativeJson('cashuIdTag', cidTagAsk(read.id, E0, payAs), 60000).then(function (t) {
              var tag = String((t && t.tag) || '').toLowerCase();
              return CID_HEX32.test(tag) ? { from: mine.id, tag: tag } : null;
            }, function () { return null; })
          : Promise.resolve(null);
        return naming.then(function (me) {
          var row = { id: rowId, to: read.nostr, contact: read.id, name: name, E: E0, token: '',
                      mint: canonicalMint(String(mintUrl || '')), unit: unit, amount: want,
                      hash: sendHash, at: Date.now(), lockUntil: lockUntil, index: index, refundRow: refundRow, refundPub: refundPub,
                      from: me ? me.from : '', tag: me ? me.tag : '',
                      mark: hexOf(window.CashuTS.createRandomSecretKey()),
                      note: o.note ? cidCleanName(String(o.note).slice(0, CID_NOTE_MAX)) : '',
                      memo: o.memo ? String(o.memo).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 80) : '',
                      /* a till's tip passed on (08f-till-tips.js `tipOne`): kept on the row, so `cidMakingFill` marks the history
                       * row before the screen hears of it and it raises no WITHDRAWAL SENT over the till (red team 2026-11-22, POS-H7) */
                      tillTipTo: (typeof o.tillTipTo === 'string' && o.tillTipTo) ? o.tillTipTo : '',
                      tillTipSale: (typeof o.tillTipTo === 'string' && o.tillTipTo) ? String(o.tillTipSale || '') : '',
                      sentAt: null, lastSentAt: null, tries: 0, state: 'making' };
          try {
            cidOutboxPut(row);
          } catch (e) {
            var no = /** @type {any} */ (new Error('This phone could not write the payment down, so nothing was sent. '
              + ((e && e.storageFull) ? storeFullWay() : 'Try again in a moment.')));
            throw no;
          }
          cidMakingNow = rowId;
          var j0 = 0;
          p2bkSources[read.id] = function () {
            if (j0 >= CID_PIECES_MAX) throw new Error('That payment needs more pieces than one payment to a contact may carry.');
            var e = cidPieceKey(base, j0);
            j0 += 1;
            return bytesOfHex(e);
          };
          var sending = FoxyWallet.sendToken(want, Object.assign({ unit: unit, lockTo: read.id, lockUntil: lockUntil, refundTo: refundPub, blindKeys: true, hash: sendHash },
            o.atMint ? { atMint: String(o.atMint), sendAll: o.sendAll || undefined } : {}));
          return sending.then(function (made) {
            delete p2bkSources[read.id];
            cidMakingNow = '';
            return { made: made, row: row };
          }, function (e) {
            delete p2bkSources[read.id];
            cidMakingNow = '';
            // nothing made, and no swap's record left that could still make it: the row goes too (`cidMakingDrop`)
            if (!(e && (e.storageFull || e.definite))) cidMakingDrop(row, false);
            throw e;
          });
        });
      }).then(function (sent) {
        var made = sent.made;
        var row = cidMakingFill(sent.row, made.token, made.hash || sent.row.hash);
        cidOutboxPut(row);
        cidHistoryChanged();
        return cidDeliverAll().then(function () {
          var now = cidOutboxRows().filter(function (x) { return x.id === rowId; })[0] || row;
          return { hash: row.hash, token: row.token, sent: !!now.sentAt, name: name, lockUntil: lockUntil, row: rowId };
        });
      }, function (e) {
        /* The send failed (L5): the refund key's row goes with it, unless the
         * swap's record was kept to rebuild a locked payment the mint may have
         * made and could not write down (`keepSentToken`: storage full), whose refund key must still be found. */
        /* And never while a row of it is still making: its swap's record can still rebuild it (`cidMakingDrop`). */
        if (!(e && (e.storageFull || e.definite)) && !cidOutboxRows().some(function (r) { return r.id === rowId; })) {
          try { dropLockKey(refundRow); } catch (x) {}
        }
        throw e;
      });
    }).then(function (r) { cidPaying = null; return r; }, function (e) {
      cidPaying = null;
      throw e;
    });
    cidPaying = run;
    return run;
  }

  /* After a connect, and on the way back from the background: the outbox
   * goes, rows out are looked at, and the inbox listens. None waits on another. */
  function cidCatchUp() {
    try {
      cidMakingFinish();
      var now = Date.now();
      if (cidOutboxRows().some(function (r) { return cidDue(r, now); })) cidDeliverAll().then(null, function () {});
      if (cidOutboxRows().some(function (r) { return cidWatched(r, now); })) cidWatchAll().then(null, function () {});
      if (cidOutboxRows().some(function (r) { return cidAheadDue(r, now); })) cidAheadAll().then(null, function () {});
      if (cidClockDue(now)) cidCopyLater();
      else cidCopyArm();
      cidListenIfOpen();
    } catch (e) {
      console.warn('[foxy] ecash id: catching up failed:', (e && e.message) || e);
    }
  }

  /* A return's first step, before its sweeps (`resumeSweeps`, Build 30): the inbox listens, and what is due to go goes.
   * Nothing here waits on a mint. Never throws. */
  function cidCatchUpFirst() {
    try {
      cidListenIfOpen();
      var now = Date.now();
      if (cidOutboxRows().some(function (r) { return cidDue(r, now); })) cidDeliverAll().then(null, function () {});
      if (cidOutboxRows().some(function (r) { return cidAheadDue(r, now); })) cidAheadAll().then(null, function () {});
    } catch (e) {
      console.warn('[foxy] ecash id: the first catch-up failed:', (e && e.message) || e);
    }
  }

  /* ---- the listen of a return, the moment it may go (Build 30) ----
   *
   * A payment to the Ecash ID that came while Foxy was in the background is read once the inbox listens again. That
   * listen waited behind a return's sweeps (two to three minutes of mints asked one after another), or for the wake's
   * own call. Now it goes the moment both are true: Foxy is unlocked, and the route is open; whichever comes second
   * starts it (`cidOnRoute` as the route opens, `cashuIdGateOpened` as the lock comes off). The app says what it holds
   * back by `FoxyWallet._cashuIdGate`: false while the lock is up, or while the wake's own wait is running (a till's
   * screen open, red team DEP-T5: 12-receive.js `inboxWake`). A listen held back is owed, and the opening gate pays it. */
  var cidListenOwed = false;
  function cidGateOpen() {
    var g = FoxyWallet._cashuIdGate;
    if (typeof g !== 'function') return true;
    try { return g() !== false; } catch (e) { return true; }
  }
  // the inbox listens now if Foxy is unlocked and the route open; otherwise it is owed (`cidGateOpened`)
  function cidListenIfOpen() {
    if (!cidGateOpen() || !routeOpen()) {
      if (cidInUse()) cidListenOwed = true;
      return false;
    }
    cidListenOwed = false;
    Promise.resolve().then(function () { return cidListenNow({ ifClosed: true }); }).then(null, function () {});
    return true;
  }
  // the app's gate opened (the lock came off, or the wake's wait ended): a listen held back goes now, if the route is open
  function cidGateOpened() {
    if (!cidListenOwed) return false;
    return cidListenIfOpen();
  }

  /* When Foxy last came to the front (a return from the background, or the launch), for the log line that says how long
   * a payment to the Ecash ID took to land after it (`cidLandedSaid`): the phone logs prove the speed of a return. */
  var cidFrontAt = Date.now();
  function cidFrontNow() { cidFrontAt = Date.now(); }
  function cidLandedSaid(what) {
    var s = Math.max(0, Math.round((Date.now() - cidFrontAt) / 100) / 10);
    console.log('[foxy] ecash id: ' + what + ' ' + s + ' s after Foxy came to the front');
  }

  /* ---- wraps already taken, in memory only (Build 30) ----
   *
   * The ids of the relays' wraps whose payment this phone took in, or found taken already ('taken', 'seen', and 'there'
   * and 'back', each ended for good), kept across returns so a listen does not read them again: the phone is told
   * them at each open and skips them (FoxyBridge+CashuID.swift), and one that reaches the page anyway is answered
   * 'seen' at once. In memory only, never stored; wiped when the lock goes up (`cashuIdForgetSeen`, 10-pin.js). A wrap
   * id is public (the relay's own name for the event), and a wrap is only added once its payment has been handled. */
  var CID_WRAPS_MOST = 512;
  var cidWraps = /** @type {string[]} */ ([]);
  var CID_WRAP_DONE = { taken: 1, seen: 1, there: 1, back: 1 };
  function cidWrapId(w) { var s = String(w || '').toLowerCase(); return /^[0-9a-f]{64}$/.test(s) ? s : ''; }
  function cidWrapSeen(w) { var id = cidWrapId(w); return !!id && cidWraps.indexOf(id) >= 0; }
  function cidWrapDone(w, state) {
    var id = cidWrapId(w);
    if (!id || !CID_WRAP_DONE[state] || cidWraps.indexOf(id) >= 0) return;
    cidWraps.push(id);
    if (cidWraps.length > CID_WRAPS_MOST) cidWraps.splice(0, cidWraps.length - CID_WRAPS_MOST);
  }
  function cidWrapsForget() { cidWraps = []; }

  /* The route has come back (`_privacy`, 11-routing.js): what waits to go, goes now, and the inbox listens at once.
   * It listened only at the end of a connect's catch-up, ten to eighteen seconds after Tor was up at a launch: a
   * payment read before the mint is connected for real is held until it is (`cidHoldEarly`). */
  function cidOnRoute() {
    try {
      // the listen only once Foxy is unlocked too (`cidListenIfOpen`): held back, it goes as the lock comes off
      cidListenIfOpen();
      if (cidOutboxRows().some(function (r) { return cidDue(r, Date.now()); })) setTimeout(function () { cidDeliverAll().then(null, function () {}); }, 0);
      if (cidClockDue(Date.now())) cidCopyLater();
      if (cidOutboxRows().some(function (r) { return cidAheadDue(r, Date.now()); })) setTimeout(function () { cidAheadAll().then(null, function () {}); }, 0);
    }
    catch (e) { console.warn('[foxy] ecash id: sending on the route’s return:', (e && e.message) || e); }
  }

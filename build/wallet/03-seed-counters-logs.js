  /* ---- the seed -------------------------------------------------------
   *
   * Proof secrets are derived from a seed and a counter rather than being
   * random. That means the mint's own records plus these twelve words are
   * enough to rebuild every proof this wallet has ever held — so the backup
   * is written once and never again, instead of after every payment.
   *
   * The seed is the phone's. The native side keeps it and its twelve words in
   * the keychain, keeps the counters, and hands this page only the secrets and
   * blinding factors of the counters an operation has just reserved, or a
   * restore has asked for. The page never has the words: they are shown and
   * typed on the phone's own screens. See SEED-HANDLING.md.
   *
   * It is the only path. The page could once also read the words
   * (seedRead), make new ones itself, write them (seedWrite) and keep the
   * counters in localStorage; that code is gone, and an install it left behind
   * is moved onto the phone once, at boot (migrateWordsOnce, importCountersOnce).
   *
   * With no native bridge — a desktop browser, or this page opened outside the
   * app — there is no phone to keep the seed or hand out secrets, and the wallet
   * refuses to connect (connectSeed) rather than build a wallet on random
   * secrets that no seed could rebuild.
   */
  /* The words a restore put in place of another seed this session, while they
   * are still the seed: 'phone:' and the secretEpoch they were adopted under.
   * adoptScan keeps everything already in a pile for as long as this matches
   * (MONEY.md §6). */
  var seedReplaced = null;
  var seedError = null;       // why the phone could not say it has a seed, while nothing is known

  /* Actions that carried or removed the words themselves, and stage 1's
   * seedSecrets. Native no longer has them, and nothing here asks: the page
   * refuses them itself, so a path that was missed fails here rather than
   * waiting on an answer that never comes. */
  var WORD_ACTIONS = { seedRead: 1, seedWrite: 1, seedDelete: 1, seedSecrets: 1 };
  /* An answer the phone refused, as an Error. The store's own refusal (a request held until what was written before it
   * was on disk, and refused when it could not be: Web/foxy-store.js) is tagged `unsent`, which it is: native never ran
   * it. */
  function bridgeError(e) {
    var err = new Error(String((e && e.message) || e));
    if (err.message === FoxyStore.REFUSED) { /** @type {*} */ (err).unsent = true; /** @type {*} */ (err).storeRefused = true; }
    return err;
  }
  function bridgeSeed(action, extra, ms) {
    var mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy;
    if (!mh) return Promise.reject(new Error('no bridge'));
    if (WORD_ACTIONS[action] === 1) {
      return Promise.reject(new Error('the words stay on the phone (' + action + ' is never asked)'));
    }
    return new Promise(function (ok, no) {
      var id = 's' + Date.now() + Math.random().toString(36).slice(2, 7);
      var settled = false;
      FoxyWallet._scans[id] = {
        ok: function (t) { if (!settled) { settled = true; ok(String(t)); } },
        no: function (e) { if (!settled) { settled = true; no(bridgeError(e)); } }
      };
      var msg = { action: action, id: id };
      if (extra) for (var k in extra) msg[k] = extra[k];
      FoxyStore.post(msg, { timeoutMs: ms || 120000 });
      setTimeout(function () {
        if (!settled) { settled = true; delete FoxyWallet._scans[id]; no(new Error('timed out')); }
      }, ms || 120000);   // Face ID or the passcode may be asking; a person takes longer than 8 seconds
    });
  }

  /* The seed a wallet is built with: the placeholder, once the phone has a
   * seed. With no bridge there is no phone, and this refuses: a wallet built
   * without the phone's secrets could only make random ones, and proofs made
   * with them cannot be rebuilt from the twelve words. A phone that could not
   * say it has a seed makes this refuse too, and the next connect asks again. */
  function connectSeed() {
    if (!bridged()) {
      return Promise.reject(new Error('Foxy keeps this wallet’s seed and its secrets on the phone, '
        + 'and this page is not running in the app, so it will not connect to a mint.'));
    }
    return nativeReady().then(function () { return placeholderSeed(); }, function (e) {
      seedError = (e && e.message) || String(e);
      throw new Error('Foxy could not use this wallet’s seed on this phone (' + seedError
        + '). Nothing has been created or changed — unlock the phone and try again.');
    });
  }

  /* ---- the seed on the phone: the contract ----------------------------
   *
   * Wallets are built with a placeholder seed, and the OutputDataCreator below
   * makes deterministic outputs from what the phone sent, never from a seed.
   * cashu-ts derives nothing anywhere else: every deterministic output goes
   * through its createOutputData or restore, and both ask the creator. NUT-13
   * itself (the HMAC-SHA256 of 01 keysets, BIP-32 for 00) is Swift's.
   *
   * The contract, through bridgeSeed. Answers are JSON; a refusal rejects
   * with native's message. An action native does not know gets no answer (the
   * request times out) or an error.
   *   seedStatus {}                              { exists }
   *   seedCreate {}                              { created: true } | "a seed already exists"
   *   seedMigrate { words }                      { migrated: true } | { migrated: false, same: true }
   *                                              | { migrated: false, different: true } | "bad request"
   *                                              | "no migration here": no seed is saved and the
   *                                              one-time window for writing words is closed. With
   *                                              a seed saved it always compares (same, different),
   *                                              window or not. An error never closes the window
   *   countersImport { counters: { id: n } }     { counters }, the higher per keyset; once per install,
   *                                              then "counters were already imported". No seed needed
   *   counterReserve { keysetId, count 0..1000 } { keysetId, start, secrets, blindingFactors }; a count
   *                                              of 0 is a peek, with no seed read
   *   counterReserveAt { keysetId, start, count 1..1000 }   the same | "range already issued"
   *                                              | "too far ahead": start more than 100 past next
   *   counterAdvance { keysetId, next }          { keysetId, next }, never lower | "too far ahead": past
   *                                              both next + 100 and the highest range end restoreSecrets
   *                                              served this app session for the saved seed
   *   counterSnapshot {}                         { counters }
   *   restoreSecrets { keysetId, start, count 1..1000, candidate? }   the same shape, no counter moves;
   *     this wallet's seed only up to next + 300 ("outside the restore window"),
   *     a candidate from 0 upwards, at most 300 past what it has been asked
   *     for, and 20,000 counters a keyset
   *   seedShow { verify }                        { verified }: the phone shows the words and the quiz
   *                                              | "a seed screen is already open" | "try again in a moment"
   *   seedEnter {}                               { candidate } | "cancelled": the words are typed there
   *                                              | "a seed screen is already open"
   *   seedAdopt { candidate }                    { adopted: true } | { adopted: false, same: true }
   *                                              | "Nothing was changed." | "unknown candidate"; adopted or
   *                                              same, each counter is raised to what the candidate was
   *                                              served, and the candidate is kept until forgotten
   *   seedCandidateForget { candidate }          { forgotten: true }
   *   seedWipe {}                                { wiped: true, created: true } | "Nothing was erased."
   * Secrets and blinding factors are 64 hex characters each, `count` of them,
   * for counters start to start + count - 1, on a 00 (16 characters) or 01
   * (66) keyset, the last counter below 2^31 on a 00 keyset. A 00 keyset's
   * counters are its derivation index's (id mod 2^31 - 1), whatever id names
   * it. At most 256 keysets ("too many keysets"). Native drops every candidate
   * when Foxy goes to the background or the page loads again. seedRead,
   * seedWrite, seedDelete and stage 1's seedSecrets no longer exist, and the
   * page refuses them itself (bridgeSeed).
   *
   * Every refusal fails closed: no outputs for that range, nothing sent. Native
   * drops its copy of the seed when the page goes to the background or away; the
   * cache here is emptied on seed changes and on coming back
   * (clearNativeSecrets).
   *
   * WHAT STILL TOUCHES THE WORDS in the page: one thing, once. An install from
   * before the keychain, or one whose keychain refused a new seed in an
   * earlier version, may still hold words under foxy.seed.v1; migrateWordsOnce reads
   * them and sends them to the phone (seedMigrate), and removes them once the
   * phone has them. Nothing else reads, makes or sends words. Boot and connect
   * ask seedStatus (and seedCreate on a fresh install), the counters are the
   * phone's, BACKUP and its quiz are the phone's screens (seedShow), RESTORE's
   * words are typed on the phone (seedEnter) and scanned and adopted by
   * candidate, the new-mint sweep scans this wallet's own seed with no words,
   * and a wipe is seedWipe.
   */
  var SECRETS_MAX = 2000;       // held at once: an operation takes a handful, a restore batch 100
  var SECRETS_CHUNK = 1000;     // the most native answers in one request
  // how far past its next counter the phone restores this wallet's seed: NUT-13's own gap,
  // ten empty batches of 100 (RestoreWindow.beyond); it was three, until a swap could burn sixty counters at a go
  var NATIVE_RESTORE_WINDOW = 1000;
  var RESTORE_GAP = 1000;            // and how many empty counters in a row end a restore walk
  var PERSON_MS = 30 * 60 * 1000;    // a screen the phone shows waits on a person, who may write twelve words down
  var NATIVE_KEYSET = /^(00[0-9a-f]{14}|01[0-9a-f]{64})$/;
  var WORDS_STAY = 'Foxy keeps the twelve words on the phone and never in this page.';
  var secretCache = new Map();  // 'ns|keysetId:counter' -> { ns, id, counter, s, r } in hex, oldest first
  var secretEpoch = 0;          // moves when this wallet's seed changes, so an answer for the old one is not kept
  var nativeSeedKnown = false;  // the phone has said a seed exists (seedStatus, seedCreate, an adopt or wipe)
  var phonePasscode = true;     // false once seedStatus says the phone has no passcode
  var nativeReadying = null;    // one boot at a time: boot and connect both ask
  var movedToPhone = false;     // this page load has run the one-time moves below
  var nativeCreators = new Map();

  /* 64 bytes that read as what they are. Every wallet is built with these only
   * because cashu-ts refuses deterministic outputs and restore without a seed;
   * nothing may derive from them (newWallet, the creator). */
  var PLACEHOLDER_TEXT = 'FOXY PLACEHOLDER, NOT A SEED. Every secret comes from the phone.';

  function placeholderSeed() {
    var out = new Uint8Array(64);
    for (var i = 0; i < 64; i++) out[i] = PLACEHOLDER_TEXT.charCodeAt(i);
    return out;
  }

  function isPlaceholderSeed(seed) {
    if (!seed || seed.length !== 64) return false;
    for (var i = 0; i < 64; i++) if (seed[i] !== PLACEHOLDER_TEXT.charCodeAt(i)) return false;
    return true;
  }

  /* A contract action, its answer parsed. Anything but a JSON object is a
   * refusal, never a guess at what the phone meant. */
  function nativeJson(action, extra, ms) {
    return bridgeSeed(action, extra || {}, ms).then(function (text) {
      var j = null;
      try { j = JSON.parse(String(text)); } catch (e) {}
      if (!j || typeof j !== 'object' || Array.isArray(j)) {
        throw new Error('the phone’s answer to ' + action + ' was not understood');
      }
      return j;
    });
  }

  /* p2pkKey for one index, walking that one index first when the phone says it is outside the lock-key window: a key
   * found by a scan before a relaunch is outside it again after one, until a walk reaches it (STR-H5). The walk is
   * the same one-index p2pkPubkeys a scan makes; the key that comes back is checked against its row by the caller. */
  function p2pkKeyAt(index, ms) {
    return nativeJson('p2pkKey', { index: index }, ms).catch(function (e) {
      if (!/outside the lock-key window/.test(String((e && e.message) || e))) throw e;
      return nativeJson('p2pkPubkeys', { start: index, count: 1 }, ms).then(function () {
        return nativeJson('p2pkKey', { index: index }, ms);
      });
    });
  }

  /* A keyset id as the phone takes it, lowercase, or a throw: it derives only
   * for 00 and 01 keysets. */
  function nativeKeyset(keysetId) {
    var id = String(keysetId || '').toLowerCase();
    if (!NATIVE_KEYSET.test(id)) throw new Error('the phone derives secrets only for 00 and 01 keysets, not ' + keysetId);
    return id;
  }

  /* The phone has a seed, and has everything an older install left in this
   * page: asked once per page load, before anything reserves, restores or
   * connects.
   *
   * In this order, because each step needs the one before:
   *   1. words this page still holds go to the phone (migrateWordsOnce). This
   *      is first so that a phone with no seed takes those words, rather than
   *      making a new seed and leaving the wallet's proofs on words it lacks;
   *   2. seedStatus, and seedCreate when there is no seed. None is a fresh
   *      install; "a seed already exists" from seedCreate means one was made
   *      meanwhile, which is all this wanted. Words that did not reach the
   *      phone, with no seed there, stop it here: nothing is made, connect
   *      refuses, and the next launch sends them again;
   *   3. the page's old counters go to the phone (importCountersOnce), when
   *      they are the phone's seed's: there were no words here, or the phone
   *      took them or holds the same seed.
   * Any refusal rejects, so connect refuses rather than building a wallet the
   * seed cannot recover, and the next call asks again. Nothing here ever makes
   * words. */
  /* Whether the phone made this wallet's seed in this launch: a first run, whose set-up asks which currencies to use
   * (the app's `firstRunAfterSeed`). */
  var seedMadeNow = false;
  function nativeReady() {
    if (nativeSeedKnown && movedToPhone) return Promise.resolve();
    if (nativeReadying) return nativeReadying;
    var createdHere = false, migration = null;
    var run = migrateWordsOnce().then(function (m) {
      migration = m;
      var wordsLeft = m.why;
      if (nativeSeedKnown) return;
      /* Quietly: does this phone hold a seed at all? Reading it is Face ID,
       * and the launch has no need of the secret — only of the answer. A fresh
       * install was made to unlock before it had anything to protect. openSeedForVisit still reads, once per visit. */
      return nativeJson('seedStatus', { quiet: true }).then(function (j) {
        phonePasscode = j.passcode !== false;
        if (j.exists === true) return;
        if (j.exists !== false) throw new Error('the phone’s seed status was not understood');
        if (wordsLeft) {
          throw new Error('this page still holds the seed of an older Foxy, and the phone has not taken it yet: ' + wordsLeft);
        }
        return nativeJson('seedCreate').then(function (c) {
          if (c.created !== true) throw new Error('the phone did not say it made a seed');
          createdHere = true;
          seedMadeNow = true;
          console.log('[foxy] the phone made this wallet’s seed');
        }, function (e) {
          if (String(e && e.message) === 'a seed already exists') return;
          throw e;
        });
      });
    }).then(function () {
      nativeSeedKnown = true;
      seedError = null;
      return importCountersOnce(createdHere, migration);
    }).then(function () {
      movedToPhone = true;
    });
    nativeReadying = run;
    function done() { if (nativeReadying === run) nativeReadying = null; }
    run.then(done, done);
    return run;
  }

  /* ---- an older install, moved onto the phone once ----------------------
   *
   * What the words path left in this page's storage, and what happens to it.
   * Each move is idempotent and leaves a stamp, so a launch that dies halfway
   * runs the rest next time and a finished one is not asked again.
   *
   * (a) Words: foxy.seed.v1 (flash.seed.v1 before the keys were renamed). A
   *     seed from before the keychain, or, in an earlier version, the copy kept here
   *     whenever the keychain refused a new seed. Sent to the phone with
   *     seedMigrate:
   *       migrated, or the same seed already saved: this copy is removed;
   *       a different seed saved: this copy is left exactly as it is, for a
   *         person to decide about, the phone's seed is the wallet's, and
   *         they are not sent again;
   *       "bad request": they are not a valid seed; kept, and not sent again;
   *       "no migration here": no seed is saved, and the phone's one-time
   *         window for writing words is closed; kept, and the phone makes a
   *         seed. Sent again at the next launch, when the phone compares them
   *         with that seed (and answers different);
   *       any other error (a cancelled Face ID, a keychain that did not
   *         answer): kept, not stamped, and sent again at the next launch.
   *     The phone compares with a saved seed whether its window is open or not
   *     (native seed review, M4). Before, a cancelled Face ID left the window
   *     to be closed by seedStatus, the next launch heard "no migration here",
   *     and that was stamped as final: the words stayed in this page for good.
   * (b) Counters: foxy.counter.v1 goes to the phone once (countersImport, the
   *     higher per keyset), and only when they are the phone's seed's
   *     counters: this boot's seedMigrate answered migrated or same, or there
   *     were no words here at all (review M5). Different words, words that are
   *     not a seed, or a phone that took none: the counters were those words',
   *     and are stamped as skipped, with why, and never sent. An error: not
   *     sent and not stamped, and asked again at the next launch. The phone
   *     takes an import once per install; "counters were already imported" is
   *     stamped as done. The copy here is kept and never written again, so an
   *     older build installed over this one finds counters that are behind what
   *     the phone has since handed out, but never zero: the mint refuses the
   *     outputs it has signed and the used-output skip moves past them.
   * (c) Nothing else needs moving. foxy.counter.v1.replaced.<time> holds the
   *     counters of a seed a restore replaced; nothing ever read them back, and
   *     they stay for manual recovery. The keychain's status (seedLoaded,
   *     seedError) and seedReplaced were kept in memory only. */
  var LEGACY_SEED_KEY = 'foxy.seed.v1';
  var SEED_MOVED_KEY = 'foxy.seed.v1.toPhone';          // { at, answer }: what seedMigrate said
  var COUNTER_KEY = 'foxy.counter.v1';
  var COUNTERS_SENT_KEY = 'foxy.counter.v1.sentToPhone'; // { at, sent }: the foxy.counter.v1 text the phone has

  function legacySeed() {
    try { return FoxyStore.getItem(LEGACY_SEED_KEY) || null; } catch (e) { return null; }
  }

  function readStamp(key) {
    try { return JSON.parse(FoxyStore.getItem(key) || 'null'); } catch (e) { return null; }
  }

  function writeStamp(key, value) {
    try { FoxyStore.setItem(key, JSON.stringify(Object.assign({ at: Math.floor(Date.now() / 1000) }, value))); } catch (e) {}
  }

  /* (a). Resolves { answer, why }. `answer` is what this boot knows of the
   * words here: 'none' (there are none), 'migrated', 'same', 'different',
   * 'invalid', 'closed' ("no migration here"), or 'error', when `why` says why
   * they did not reach the phone. This is the one place the page still reads
   * words, and it only passes them on. */
  function migrateWordsOnce() {
    var words = legacySeed();
    if (!words) return Promise.resolve({ answer: 'none', why: null });
    var had = readStamp(SEED_MOVED_KEY);
    /* Final answers, already said: a different seed saved, or words that are
     * not a seed. "closed" is not final: it was said with no seed saved, and a
     * stamp of it from before the phone compared with its window closed may
     * stand for words the phone holds (M4). */
    if (had && (had.answer === 'different' || had.answer === 'invalid')) return Promise.resolve({ answer: had.answer, why: null });
    return nativeJson('seedMigrate', { words: words }).then(function (j) {
      if (j.migrated === true || (j.migrated === false && j.same === true)) {
        var answer = j.migrated === true ? 'migrated' : 'same';
        writeStamp(SEED_MOVED_KEY, { answer: answer });
        try { FoxyStore.removeItem(LEGACY_SEED_KEY); } catch (e) {}
        console.log('[foxy] the seed this page held is on the phone now (' + (j.migrated === true ? 'written' : 'already there') + '); its copy here is removed');
        return { answer: answer, why: null };
      }
      if (j.migrated === false && j.different === true) {
        writeStamp(SEED_MOVED_KEY, { answer: 'different' });
        console.warn('[foxy] this page holds the words of an older Foxy that are not the seed on the phone. '
          + 'They are left in ' + LEGACY_SEED_KEY + ' for a person to look at; the phone’s seed is this wallet’s.');
        return { answer: 'different', why: null };
      }
      throw new Error('the phone’s answer to seedMigrate was not understood');
    }).then(null, function (e) {
      var why = (e && e.message) || String(e);
      if (why === 'bad request') {
        writeStamp(SEED_MOVED_KEY, { answer: 'invalid' });
        console.warn('[foxy] the words this page holds are not a valid seed; they are left in ' + LEGACY_SEED_KEY + ' and not sent again');
        return { answer: 'invalid', why: null };
      }
      /* No seed is saved, and the phone takes words from the page only once, on
       * an install that had page storage before this launch, and never after it
       * has answered a seedMigrate or made a seed: otherwise a script in a fresh
       * page could plant words it knows before the wallet makes its own. The
       * words stay, the phone makes this wallet's seed now, and the next launch
       * sends them again, to be compared with it. */
      if (why === 'no migration here') {
        writeStamp(SEED_MOVED_KEY, { answer: 'closed' });
        console.warn('[foxy] the phone has no seed and no longer takes words from this page; the words of an older Foxy are left in '
          + LEGACY_SEED_KEY + ', and compared with the phone’s seed at the next launch');
        return { answer: 'closed', why: null };
      }
      console.warn('[foxy] the seed this page holds did not reach the phone; it is kept, and sent again at the next launch:', why);
      return { answer: 'error', why: why };
    });
  }

  /* The counters this page kept before the phone had them: { keysetId: next },
   * read only, for (b). */
  function counters() {
    try { return JSON.parse(FoxyStore.getItem(COUNTER_KEY) || '{}') || {}; }
    catch (e) { return {}; }
  }

  /* (b). The stamp records the text that was sent, or skipped, so a copy that
   * changed since (written by an older build installed in between) is asked
   * about again; a stage 2 stamp, which was only a time, is asked again once.
   * The phone takes the higher of its own and these, per keyset, and only once
   * per install. Keysets the phone cannot derive for (not 00 or 01) are left
   * out: no output is ever made on them.
   *
   * Whose counters these are decides whether they go (review M5). The words
   * this page held are the seed the page ran on, so its counters are theirs:
   * they go only when this boot's seedMigrate answered migrated or same, or
   * when there were no words here (the seed was the keychain's all along). A
   * seed the phone made during this boot is a new seed, whose outputs start at
   * 0, where other wallets look. Different words, invalid words, or a phone
   * that took none ("no migration here"): stamped as skipped, and never put on
   * the phone's seed, where a counter of 2,400 would put new ecash past a gap
   * no restore of the phone's words crosses. An error: nothing sent and
   * nothing stamped, and the next launch asks again. */
  var COUNTERS_SKIPPED = {
    different: 'the words this page held are not the phone’s seed, and these counters were theirs',
    invalid: 'the words this page held are not a valid seed, so these counters are no seed’s the phone has',
    closed: 'the phone took no words from this page and had no seed, so these counters are no seed’s it has',
  };

  function importCountersOnce(createdHere, migration) {
    var raw = null;
    try { raw = FoxyStore.getItem(COUNTER_KEY); } catch (e) {}
    if (raw === null) return Promise.resolve();
    var had = readStamp(COUNTERS_SENT_KEY);
    if (had && typeof had === 'object' && had.sent === raw) return Promise.resolve();
    if (createdHere) {
      writeStamp(COUNTERS_SENT_KEY, { sent: raw, skipped: 'the phone made a new seed' });
      console.warn('[foxy] counters found with no seed on the phone were not sent: they belonged to a seed that is gone');
      return Promise.resolve();
    }
    var answer = (migration && migration.answer) || 'none';
    if (answer === 'error') {
      console.warn('[foxy] the counters this page kept are not sent yet: they belong to the words it holds, which did not reach the phone; asked again at the next launch');
      return Promise.resolve();
    }
    if (answer !== 'none' && answer !== 'migrated' && answer !== 'same') {
      var why = COUNTERS_SKIPPED[answer] || ('the phone answered ' + answer + ' about the words this page held');
      writeStamp(COUNTERS_SENT_KEY, { sent: raw, skipped: why });
      console.warn('[foxy] the counters this page kept were not sent to the phone: ' + why);
      return Promise.resolve();
    }
    var c = counters(), out = {}, any = false;
    Object.keys(c).forEach(function (key) {
      var id = String(key).toLowerCase(), n = Number(c[key]);
      if (!NATIVE_KEYSET.test(id) || !(Number.isInteger(n) && n > 0)) return;
      out[id] = Math.max(out[id] || 0, n);
      any = true;
    });
    var ask = any ? nativeJson('countersImport', { counters: out }) : Promise.resolve(null);
    return ask.then(function (j) {
      if (j && (!j.counters || typeof j.counters !== 'object')) throw new Error('the phone’s answer to countersImport was not understood');
      writeStamp(COUNTERS_SENT_KEY, { sent: raw });
      if (any) console.log('[foxy] counters sent to the phone for', Object.keys(out).length, 'keysets');
    }, function (e) {
      // the phone's one import on this install has been made: nothing is left to send
      if (String(e && e.message) !== 'counters were already imported') throw e;
      writeStamp(COUNTERS_SENT_KEY, { sent: raw, already: true });
      console.log('[foxy] the phone had already taken this install’s counters; nothing sent');
    });
  }

  /* The phone's answer for a range, checked against the request before any of
   * it is used. `start` is null for a reservation, whose start the phone
   * chooses. Returns the entries for the cache. */
  function readSecrets(j, id, start, count, ns) {
    var hex = /^[0-9a-f]{64}$/i;
    function good(list) {
      return Array.isArray(list) && list.length === count
        && list.every(function (x) { return typeof x === 'string' && hex.test(x); });
    }
    // native echoes the keyset id as it was sent, so its case is not compared
    if (!j || typeof j.keysetId !== 'string' || j.keysetId.toLowerCase() !== id ||
        !(Number.isInteger(j.start) && j.start >= 0) || (start != null && j.start !== start) ||
        !good(j.secrets) || !good(j.blindingFactors)) {
      throw new Error('the phone’s secrets were not for what was asked');
    }
    var out = [];
    for (var i = 0; i < count; i++) {
      out.push({ ns: ns, id: id, counter: j.start + i, s: j.secrets[i].toLowerCase(), r: j.blindingFactors[i].toLowerCase() });
    }
    return { start: j.start, list: out };
  }

  /* The secrets for counters start to start + count - 1 for a restore, in
   * requests of at most 1000, into the cache: this wallet's seed with no
   * candidate, or the words typed on the phone under `candidate`. A chunk the
   * cache already holds is not asked again. Rejects when native refuses, when
   * its answer is not for what was asked, or when this wallet's seed changed
   * meanwhile. No counter moves. */
  function fetchSecrets(keysetId, start, count, candidate) {
    var id;
    try { id = nativeKeyset(keysetId); } catch (e) { return Promise.reject(e); }
    var from = Number(start), n = Number(count);
    // the last counter, as native checks it: below 2^31 on a 00 keyset, at most 2^53 - 1 on an 01
    var last = id.slice(0, 2) === '00' ? 2147483647 : Number.MAX_SAFE_INTEGER;
    if (!(Number.isInteger(from) && from >= 0 && Number.isInteger(n) && n >= 0 && (n === 0 || from + n - 1 <= last))) {
      return Promise.reject(new Error('the phone derives no secrets for counters ' + start + ' + ' + count + ' on keyset ' + id));
    }
    var ns = candidate ? 'c:' + candidate : '';
    var epoch = secretEpoch;
    var chain = Promise.resolve();
    for (var at = from; at < from + n; at += SECRETS_CHUNK) {
      (function (s, k) {
        chain = chain.then(function () {
          if (haveSecrets(ns, id, s, k)) return;
          var ask = { keysetId: id, start: s, count: k };
          if (candidate) ask.candidate = candidate;
          return nativeJson('restoreSecrets', ask).then(function (j) {
            var got = readSecrets(j, id, s, k, ns);
            // a candidate's secrets do not depend on this wallet's seed
            if (!candidate && epoch !== secretEpoch) throw new Error('the seed changed while its secrets were on their way');
            if (candidate && !candidateKeysets[candidate]) candidateKeysets[candidate] = id;
            keepSecrets(got.list, ns, id, from, n);
          });
        });
      })(at, Math.min(SECRETS_CHUNK, from + n - at));
    }
    return chain;
  }

  function haveSecrets(ns, id, start, count) {
    for (var i = 0; i < count; i++) if (!secretCache.has(ns + '|' + id + ':' + (start + i))) return false;
    return true;
  }

  /* Into the cache, newest last; past SECRETS_MAX the oldest go, except those
   * of the range being fetched. Entries leave when an output is made from
   * them, so what stays is only what a failed operation reserved and never
   * used, until the next clear. */
  function keepSecrets(list, ns, id, from, n) {
    list.forEach(function (e) {
      var key = e.ns + '|' + e.id + ':' + e.counter;
      secretCache.delete(key);
      secretCache.set(key, e);
    });
    if (secretCache.size <= SECRETS_MAX) return;
    var drop = [];
    secretCache.forEach(function (e, key) {
      if (secretCache.size - drop.length <= SECRETS_MAX) return;
      if (e.ns === ns && e.id === id && e.counter >= from && e.counter < from + n) return;
      drop.push(key);
    });
    drop.forEach(function (key) { secretCache.delete(key); });
  }

  /* Taken for outputs, and gone from the cache. All or none: a counter that is
   * missing throws before any entry is used. */
  function takeSecrets(ns, id, counter, count) {
    var low = String(id).toLowerCase();
    var out = [];
    for (var i = 0; i < count; i++) {
      var e = secretCache.get(ns + '|' + low + ':' + (counter + i));
      if (!e) {
        throw new Error('Foxy has no secret from the phone for counter ' + (counter + i) + ' on keyset ' + id
          + ', and will not make one from the placeholder seed. Nothing was sent.');
      }
      out.push(e);
    }
    out.forEach(function (x) { secretCache.delete(x.ns + '|' + x.id + ':' + x.counter); });
    return out;
  }

  /* Emptied when the app comes back from the background and whenever the seed
   * changes or goes; `seedChanged` also drops any answer still on its way,
   * and `seedGone` forgets that native had one. */
  /* And the primed lock keys go with a seed change, which is not optional.
   *
   * They are public keys derived from the seed that has just been replaced. The
   * phone sets `foxy-p2pk.json` aside at the same moment, so its index restarts
   * at 0 under the new seed and no index will ever derive those keys again — but
   * the pool is in this page, and nothing here was clearing it. The next eight
   * payment requests would have gone out locked to keys the wallet could not
   * open, and the payer's wallet swaps into proofs locked to the key *before* it
   * delivers anything, so each of those payments is destroyed by being made.
   * Found in review of the derived keys.
   *
   * `foxy.req.lockkeys` is deliberately NOT cleared beside it. Rows from before
   * the derived keys hold a random private key and real money, and they open
   * what they open whatever the seed is; a derived row that no longer matches is
   * caught by `lockPrivkey`'s comparison of the public key the phone answers
   * with against the one the row kept. A pool entry has no such check in front
   * of it — it goes straight into a request — which is why it is the one that
   * has to go. */
  function clearNativeSecrets(seedChanged, seedGone) {
    secretCache.clear();
    clearPaidRequests();
    // (and the seed is no longer taken to be in hand for this visit: 08t-prepared-collect.js `prepSeedQuiet`)
    prepSeedWarm = false;
    if (seedChanged) prepProtection = '';
    if (seedChanged) {
      secretEpoch++;
      dropLockPool();
      // and the quote keys made ahead from it (`dropQuoteKeyPool`)
      dropQuoteKeyPool();
      // and the Ecash ID shown for the seed that went (08e-cashu-id.js)
      cidForget();
      // and remembered paid Lightning addresses from the seed that went
      lnurlPaidClear();
      // and every card viewing key read under it (08n-qr-taps.js): the next wallet reads no notes about its cards (H14)
      qrVHeld = {};
      /* and the wake's prepared claims and its untold collections, made from the seed that went (08t-prepared-collect.js; audit
       * 2026-12-11 H5): the new words could never restore what they would bring */
      try { prepKeys().forEach(function (k) { FoxyStore.removeItem(k); }); } catch (e) {}
      try { FoxyStore.removeItem(PREP_TOLD_KEY); } catch (e) {}
      try { FoxyStore.removeItem(NEW_MARKS_KEY); } catch (e) {}
      try { FoxyStore.removeItem(CID_MARK_SEEDS_KEY); } catch (e) {}
      if (cidMarksPumpTimer) { clearTimeout(cidMarksPumpTimer); cidMarksPumpTimer = null; }
      /* and the prepared ranges still on the records, never sent (review of b34/audit-money, M-1): the old seed's, they would
       * match the new seed's first claim of the same invoice range for range, and hide it from Replace Seed */
      prepUnsentDrop();
      // and open payment requests (foxy.req.open) in both memory and store, plus any saved-request inbox
      dropAllOpenRequests();
      try { bridgeAsk('reqInboxClose', {}, 5000).catch(function () {}); } catch (e) {}
    }
    if (seedGone) nativeSeedKnown = false;
  }

  /* cashu-ts's createSingleDeterministicDataFromBytes (model/OutputData.ts),
   * from what cashu-ts exports: the secret is the 64 hex characters as bytes,
   * the blinding factor the 32 bytes as a number. */
  function outputFromSecret(amount, id, e) {
    var C = window.CashuTS;
    var secret = new Uint8Array(64);
    for (var i = 0; i < 64; i++) secret[i] = e.s.charCodeAt(i);
    var b = C.blindMessage(secret, BigInt('0x' + e.r));
    return new C.OutputData({ amount: C.Amount.from(amount), B_: b.B_.toHex(true), id: id }, b.r, secret);
  }

  /* The OutputDataCreator for wallets built on the placeholder: one for this
   * wallet's seed (ns ''), and one for each candidate a restore scans.
   *
   * Deterministic outputs come from the cache and nowhere else: the seed
   * cashu-ts passes is ignored, a missing counter throws, and there is no code
   * here that derives. It refuses any seed but the placeholder, so it is never
   * mixed into a wallet whose seed is real. Random and P2PK outputs are
   * cashu-ts's own, as its default creator makes them. A candidate's creator
   * takes only that candidate's secrets, so a restore never makes outputs from
   * this wallet's reserved ones, or the other way round. */
  /* Outputs no seed can rebuild, handed to whoever is watching for them.
   *
   * A P2PK output's secret is the spending condition, not a NUT-13 secret, so
   * cashu-ts reserves no counter for it (`countersNeeded` answers 0 for
   * anything that is not deterministic) and a restore walk can never find it.
   * That costs nothing while the mint answers. When a locked send's answer is
   * lost it costs everything: the inputs are spent, the outputs existed only
   * in memory, and the payment is destroyed with no copy anywhere — a seed
   * restore does not bring it back. Reproduced in testing: 21 sats gone, the
   * change stranded behind a record that could never be matched, and
   * `settling()` true for ever after.
   *
   * So a locked send watches what it is about to ask for and writes it down
   * before the request leaves (`swapGuard`). Four fields per output are enough
   * to finish afterwards: NUT-09's restore takes blinded messages, not only
   * counter ranges, so the mint can be asked for the signature it made and the
   * proof rebuilt from it. */
  var lockedWatcher = null;

  /* `w`: the wallet (or its view) the locked send goes by. The watch opens that wallet's money calls alone while it is up (`recordIsOpen`;
   * re-review R3, 2026-11-24). (One slot for one locked send at a time: two at once is R4 of that review, on the keeper's backlog.) */
  var lockedFor = null;
  function watchLockedOutputs(fn, w) {
    lockedWatcher = typeof fn === 'function' ? fn : null;
    lockedFor = lockedWatcher ? (w || null) : null;
    return function () { lockedWatcher = null; lockedFor = null; };
  }

  /* No request that makes money at a mint leaves without its record (the rule tests/money-record-first.js reads in the source,
   * held here at run time since 2026-11-24, re-review N6, R1, R3, R5). A record is open on the wallet object it was set up for, the
   * job's own view of it or the wallet itself, while a watch on its reserved outputs is (`watchReserved`: a melt's hold, and every
   * `outputsRecorder` attempt, which every `swapGuard` run is), or while a locked send's outputs are watched on it
   * (`watchLockedOutputs`). A record left open longer than RECORD_HOLD_MOST_MS (a melt that never answers) opens nothing after that.
   * Every wallet `newWallet` makes has its money calls held to it (`moneyGuarded`): one called with no record open on the object it
   * is called on is refused before anything is sent (`unsent`, `noRecord`); and its Mint's own requests (swap, melt, mint,
   * mintBatch) with none open on any view of that wallet. */
  var MONEY_CALLS = /^(send|receive|swap|meltProofs\w*|mintProofs\w*|completeSwap|completeMelt|completeMint|completeBatchMint|mintBatch\w*)$/;
  var MINT_CALLS = ['swap', 'melt', 'mint', 'mintBatch'];
  var RECORD_HOLD_MOST_MS = 10 * 60 * 1000;
  var recordsOn = (typeof WeakMap === 'function') ? new WeakMap() : null;
  var baseOf = function (w) { try { return (w && w.foxyBase) || w; } catch (e) { return w; } };
  var openList = function (k) {
    if (!recordsOn || !k || (typeof k !== 'object' && typeof k !== 'function')) return null;
    var l = recordsOn.get(k);
    if (!l) { l = []; recordsOn.set(k, l); }
    return l;
  };
  function recordOpen(w) {
    var entry = { at: Date.now() };
    var lists = [openList(w), baseOf(w) !== w ? openList(baseOf(w)) : null].filter(Boolean);
    // (the wallet itself counts every record of its views as well, for its Mint's requests: `mintOpen`)
    lists.forEach(function (l, i) { l.push(i === 0 ? entry : { at: entry.at, view: true }); });
    var mine = lists.map(function (l) { return l[l.length - 1]; });
    var done = false;
    return function () {
      if (done) return;
      done = true;
      lists.forEach(function (l, i) { var at = l.indexOf(mine[i]); if (at >= 0) l.splice(at, 1); });
    };
  }
  var live = function (l, viewsToo) {
    var now = Date.now();
    return !!l && l.some(function (e) { return (viewsToo || !e.view) && now - e.at < RECORD_HOLD_MOST_MS; });
  };
  function recordIsOpen(w) {
    if (lockedWatcher && lockedFor && (lockedFor === w || baseOf(lockedFor) === baseOf(w))) return true;
    return !!recordsOn && live(recordsOn.get(w), false);
  }
  function mintOpen(base) {
    if (lockedWatcher && lockedFor && baseOf(lockedFor) === base) return true;
    return !!recordsOn && live(recordsOn.get(base), true);
  }
  function noRecord(name) {
    var e = /** @type {any} */ (new Error('A request to the mint was stopped before it left: what it would make was not written down first. Nothing was sent.'));
    e.unsent = true; e.noRecord = true; e.definite = true; e.call = name;
    console.error('[foxy] money call with no record open, refused:', name);
    return Promise.reject(e);
  }
  function moneyGuarded(w) {
    var seen = {};
    for (var p = w; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
      Object.getOwnPropertyNames(p).forEach(function (name) {
        if (seen[name] || !MONEY_CALLS.test(name) || typeof w[name] !== 'function') return;
        seen[name] = true;
        var orig = w[name];
        try {
          w[name] = function () {
            if (!recordIsOpen(this)) return noRecord(name);
            // the method as it is now, not as it was when the wallet was made (a test's patch of the class reaches it: re-review R1)
            var impl = Object.getPrototypeOf(w)[name];
            return (typeof impl === 'function' ? impl : orig).apply(this, arguments);
          };
        } catch (x) {}
      });
    }
    // and its Mint's own requests, which any view of this wallet makes through it (re-review R5)
    var m = null;
    try { m = w.mint; } catch (e) { m = null; }
    if (m && typeof m === 'object') {
      MINT_CALLS.forEach(function (name) {
        if (typeof m[name] !== 'function') return;
        var origM = m[name];
        try {
          m[name] = function () {
            if (!mintOpen(w)) return noRecord('mint.' + name);
            var implM = Object.getPrototypeOf(m)[name];
            var args = arguments;
            // (the mint's signatures on this phone's own outputs: a landing in the ledger of counters reserved, `counterOutSigned`)
            return Promise.resolve((typeof implM === 'function' ? implM : origM).apply(this, args)).then(function (res) {
              try { counterOutSigned(mintOf(w), name, args, res); } catch (eL) { console.warn('[foxy] a landing could not be read for the ledger of counters:', (eL && eL.message) || eL); }
              return res;
            }, function (e) {
              /* (refused, or no answer: its outputs are no landing, and they stay known by blinded message, for another copy of the
               * request whose answer may still come, `counterOutSigned`) */
              throw e;
            });
          };
        } catch (x) {}
      });
      // and its restores (NUT-09), which say which of this phone's outputs the mint has signed: no record is needed to ask
      if (typeof m.restore === 'function') {
        var origR = m.restore;
        try {
          m.restore = function () {
            var implR = Object.getPrototypeOf(m).restore;
            var argsR = arguments;
            return Promise.resolve((typeof implR === 'function' ? implR : origR).apply(this, argsR)).then(function (res) {
              try { counterOutSigned(mintOf(w), 'restore', argsR, res); } catch (eL) {}
              return res;
            });
          };
        } catch (x) {}
      }
    }
    return w;
  }

  /* A watcher that could not write them down throws, and so does this: the
   * outputs are made inside cashu-ts as it builds the request, so the throw
   * stops the request before it is sent. It was caught here and logged, and
   * the swap went to the mint with its locked outputs written nowhere: when
   * the token's own write was then refused, a phone lost a payment. */
  function sawLockedOutputs(made) {
    if (lockedWatcher) {
      try { lockedWatcher([].concat(made)); }
      catch (e) {
        console.error('[foxy] a locked output could not be written down, so the request that would carry it is not sent:', e && e.message);
        throw e;
      }
    }
    return made;
  }

  /* One output, as little of it as a restore needs. */
  function lockedRow(o) {
    try {
      var b = o && o.blindedMessage;
      if (!b || !o.secret || !o.secret.length || typeof o.blindingFactor !== 'bigint') return null;
      var amount = Number(String(b.amount));
      if (!(amount > 0) || !isFinite(amount)) return null;
      var row = /** @type {any} */ ({ amount: amount, id: String(b.id || ''), B_: String(b.B_ || ''),
               secret: hexOf(o.secret), r: o.blindingFactor.toString(16) });
      // NUT-28: the throwaway key's public half the proof must carry, or the receiver cannot open it
      if (typeof o.ephemeralE === 'string' && /^0[23][0-9a-f]{64}$/i.test(o.ephemeralE)) row.pe = o.ephemeralE.toLowerCase();
      return row;
    } catch (e) { return null; }
  }

  /* And back. The secret has to be made with the page's own Uint8Array: the
   * constructor checks it with `instanceof`, and bytes from another realm are
   * refused — which is what a test running the bundle in jsdom will hit. */
  function lockedOutput(row) {
    var C = window.CashuTS;
    var hex = String((row && row.secret) || '');
    var bytes = new window.Uint8Array(hex.length / 2);
    for (var i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
    return new C.OutputData({ amount: C.Amount.from(row.amount), B_: row.B_, id: row.id },
                            BigInt('0x' + String(row.r)), bytes, row.pe ? String(row.pe) : undefined);
  }

  /* NUT-28's throwaway keys for a payment whose lock is blinded (`blindKeys`), by
   * the lock key they are for: a payment to an Ecash ID makes them from its own
   * seed (08e-cashu-id.js, `cidPieceKeys`), so that the same words find them
   * again. Without one, cashu-ts makes each at random, as for any other wallet. */
  var p2bkSources = Object.create(null);

  function p2bkKeyFor(p2pk) {
    if (!p2pk || !p2pk.blindKeys || p2pk.sigFlag === 'SIG_ALL') return undefined;
    var key = String(Array.isArray(p2pk.pubkey) ? p2pk.pubkey[0] : p2pk.pubkey || '').toLowerCase();
    var next = p2bkSources[key];
    return typeof next === 'function' ? next() : undefined;
  }

  function p2bkOutputs(C, p2pk, amount, keyset, customSplit) {
    // a deposit to a card's printed code: each piece in the deposit form, blinded as the card's viewer rebuilds it (08o-qr-pay.js)
    var deposit = qrpOutputsFor(C, p2pk, amount, keyset, customSplit);
    if (deposit) return deposit;
    if (!p2pk || !p2pk.blindKeys || p2pk.sigFlag === 'SIG_ALL'
        || typeof p2bkSources[String(Array.isArray(p2pk.pubkey) ? p2pk.pubkey[0] : p2pk.pubkey || '').toLowerCase()] !== 'function') {
      return C.OutputData.createP2PKData(p2pk, amount, keyset, customSplit);
    }
    return C.splitAmount(amount, keyset.keys, customSplit).map(function (a) {
      return C.OutputData.createSingleP2PKData(p2pk, a, keyset.id, p2bkKeyFor(p2pk));
    });
  }

  function nativeOutputCreator(ns) {
    var have = nativeCreators.get(ns);
    if (have) return have;
    var C = window.CashuTS;
    function placeholderOnly(seed) {
      if (!isPlaceholderSeed(seed)) {
        throw new Error('The phone’s secrets are only for wallets built on the placeholder seed.');
      }
    }
    var made = {
      createDeterministicData: function (amount, seed, counter, keyset, customSplit) {
        placeholderOnly(seed);
        var amounts = C.splitAmount(amount, keyset.keys, customSplit);
        var got = takeSecrets(ns, keyset.id, counter, amounts.length);
        var outs = amounts.map(function (a, i) { return outputFromSecret(a, keyset.id, got[i]); });
        // (this wallet's own seed's, kept by blinded message for the mint's answer: a landing, `counterOutSigned`)
        if (ns === '') counterOutSeen(outs, keyset.id, counter);
        return outs;
      },
      createSingleDeterministicData: function (amount, seed, counter, keysetId) {
        placeholderOnly(seed);
        var one = outputFromSecret(amount, keysetId, takeSecrets(ns, keysetId, counter, 1)[0]);
        if (ns === '') counterOutSeen([one], keysetId, counter);
        return one;
      },
      createRandomData: function (amount, keyset, customSplit) {
        return C.OutputData.createRandomData(amount, keyset, customSplit);
      },
      createSingleRandomData: function (amount, keysetId) {
        return C.OutputData.createSingleRandomData(amount, keysetId);
      },
      createP2PKData: function (p2pk, amount, keyset, customSplit) {
        return sawLockedOutputs(p2bkOutputs(C, p2pk, amount, keyset, customSplit));
      },
      createSingleP2PKData: function (p2pk, amount, keysetId, eBytes) {
        return sawLockedOutputs(C.OutputData.createSingleP2PKData(p2pk, amount, keysetId, eBytes || p2bkKeyFor(p2pk)));
      },
    };
    nativeCreators.set(ns, made);
    return made;
  }

  /* The same six, for a wallet whose secrets are not the phone's — a browser,
   * or a connect before the seed is ready. Only the P2PK pair does anything
   * of its own, and only so that a locked send is written down there too. */
  var plainCreator = null;

  function plainOutputCreator() {
    if (plainCreator) return plainCreator;
    var C = window.CashuTS;
    plainCreator = {
      createDeterministicData: function (amount, seed, counter, keyset, customSplit) {
        var outs = C.OutputData.createDeterministicData(amount, seed, counter, keyset, customSplit);
        counterOutSeen(outs, keyset.id, counter);
        return outs;
      },
      createSingleDeterministicData: function (amount, seed, counter, keysetId) {
        var one = C.OutputData.createSingleDeterministicData(amount, seed, counter, keysetId);
        counterOutSeen([one], keysetId, counter);
        return one;
      },
      createRandomData: function (amount, keyset, customSplit) {
        return C.OutputData.createRandomData(amount, keyset, customSplit);
      },
      createSingleRandomData: function (amount, keysetId) {
        return C.OutputData.createSingleRandomData(amount, keysetId);
      },
      createP2PKData: function (p2pk, amount, keyset, customSplit) {
        return sawLockedOutputs(p2bkOutputs(C, p2pk, amount, keyset, customSplit));
      },
      createSingleP2PKData: function (p2pk, amount, keysetId, eBytes) {
        return sawLockedOutputs(C.OutputData.createSingleP2PKData(p2pk, amount, keysetId, eBytes || p2bkKeyFor(p2pk)));
      },
    };
    return plainCreator;
  }

  /* A refusal from the phone while reserving, as the error an operation
   * stops on. `unsent`: nothing went to the mint, as with a counter that could
   * not be stored (mustSave). */
  function unsentFromPhone(e) {
    var err = /** @type {any} */ (new Error('Foxy could not get the secrets for this from the phone ('
      + ((e && e.message) || e) + '), so nothing was sent to the mint.'));
    err.unsent = true;
    // a write the phone's full store refused (the ledger of counters reserved, `counterOut`, mustSave) stays one: the screens
    // and the interleavings tell a full store by this mark
    if (e && e.storageFull) err.storageFull = true;
    return err;
  }

  /* A reservation on the phone: counterReserve (start null, the phone picks
   * next) or counterReserveAt. The phone reserves the range and sends its
   * secrets in the same answer, so the secrets are in the cache before this
   * resolves and cashu-ts makes the outputs straight after. One round trip.
   *
   * A refusal rejects it, so cashu-ts makes no outputs and sends nothing. The
   * counters the phone reserved are kept, never given back: giving them back
   * means writing a counter lower, which nothing here does. Nothing was signed
   * on them, and a restore walks 1000 counters past the last one used. */
  function nativeReserve(keysetId, start, count) {
    var id;
    try { id = nativeKeyset(keysetId); } catch (e) { return Promise.reject(unsentFromPhone(e)); }
    var at = start != null;
    if (!(Number.isInteger(count) && count >= 0 && count <= SECRETS_CHUNK) ||
        (at && !(Number.isInteger(start) && start >= 0))) {
      return Promise.reject(unsentFromPhone(new Error('the phone reserves 0 to 1000 counters at a time, not ' + count)));
    }
    return nativeReady().then(function () {
      var epoch = secretEpoch;
      if (at && count === 0) {
        /* Nothing to derive, only a counter to move to `start`: a peek says
         * whether that is backwards, which is refused as it always was. */
        return nativeJson('counterReserve', { keysetId: id, count: 0 }).then(function (j) {
          var next = readSecrets(j, id, null, 0, '').start;
          if (start < next) throw alreadyIssued(keysetId, start, next);
          return nativeJson('counterAdvance', { keysetId: id, next: start }).then(function () {
            return { start: start, count: 0 };
          });
        });
      }
      var ask = at ? { keysetId: id, start: start, count: count } : { keysetId: id, count: count };
      return nativeJson(at ? 'counterReserveAt' : 'counterReserve', ask).then(function (j) {
        var got = readSecrets(j, id, at ? start : null, count, '');
        if (epoch !== secretEpoch) throw new Error('the seed changed while its secrets were on their way');
        keepSecrets(got.list, '', id, got.start, count);
        // the seed answered with no one asked this visit (08t-prepared-collect.js `prepSeedQuiet`)
        prepSeedWarm = true;
        // (Build 33) for the journal's step: which counters these outputs are (`jTakeRanges`)
        jNoteRange(keysetId, got.start, count);
        return { start: got.start, count: count };
      }, function (e) {
        if (at && String(e && e.message) === 'range already issued') throw alreadyIssued(keysetId, start, null);
        throw e;
      });
    }).then(null, function (e) {
      if (e && e.alreadyIssued) throw e;
      throw unsentFromPhone(e);
    });
  }

  function alreadyIssued(keysetId, start, next) {
    var e = /** @type {any} */ (new Error('Counter ' + start + ' for keyset ' + keysetId + ' was already issued ('
      + (next == null ? 'the phone says so' : 'next is ' + next) + ')'));
    e.alreadyIssued = true;
    return e;
  }

  /* How far typed words were read when they were adopted, per slot, as the phone last said with its counters
   * (`counterSnapshot`'s `reach`, CounterStore.reach): the saved seed is restored that far and 1000 past, though the
   * counter is behind it (review W2). Empty from a phone that does not say. */
  var snapshotReach = /** @type {Object<string, number>} */ ({});

  /* The phone's counters, { keysetId: next }. */
  function nativeSnapshot() {
    return nativeReady().then(function () { return nativeJson('counterSnapshot'); }).then(function (j) {
      if (!j.counters || typeof j.counters !== 'object') throw new Error('the phone’s counters were not understood');
      var reach = /** @type {Object<string, number>} */ ({});
      if (j.reach && typeof j.reach === 'object' && !Array.isArray(j.reach)) {
        Object.keys(j.reach).forEach(function (slot) {
          var n = Number(j.reach[slot]);
          if (Number.isSafeInteger(n) && n > 0) reach[String(slot)] = n;
        });
      }
      snapshotReach = reach;
      var out = {};
      Object.keys(j.counters).forEach(function (k) {
        var n = Number(j.counters[k]);
        if (Number.isInteger(n) && n >= 0) out[String(k).toLowerCase()] = n;
      });
      return out;
    });
  }

  /* Move a counter on the phone to at least `next`; resolves the phone's
   * next, which is never lower than it was. */
  function nativeAdvance(keysetId, next) {
    var id;
    try { id = nativeKeyset(keysetId); } catch (e) { return Promise.reject(e); }
    var to = Number(next);
    if (!(Number.isInteger(to) && to >= 0)) return Promise.reject(new Error('a counter moves to a whole number, not ' + next));
    return nativeReady().then(function () {
      return nativeJson('counterAdvance', { keysetId: id, next: to });
    }).then(function (j) {
      if (!(Number.isInteger(j.next) && j.next >= to)) throw new Error('the phone’s counter was not understood');
      return j.next;
    });
  }

  /* Every counter in `c` moved on the phone to at least its value, one after
   * another. A keyset the phone does not derive for has no counter there and is
   * left out. Rejects on the first refusal: adoptScan writes no pile then.
   *
   * Each value is one past a counter a mint signed, which a scan found. The
   * phone moves a counter at most 100 past its next one, or as far as a
   * restore of this wallet's seed has been served this session ("too far
   * ahead" otherwise). A scan of this wallet's own seed was served that far,
   * and an adopted candidate's counters are raised as it is adopted. A mint
   * that answers after words were adopted, still walked with their candidate,
   * can be further on: its counter is then moved in steps, each to the end of a
   * restore range of this wallet's seed (which the candidate now is) that the
   * phone serves inside its window first. The keyset's next counter is peeked
   * first, so the page never asks for a move the phone refuses. */
  var NATIVE_ADVANCE_MAX = 100;      // how far past its next counter the phone moves one without a served restore range

  function nativeAdvanceAll(c) {
    return Object.keys(c || {}).sort().reduce(function (chain, key) {
      var n = Number(c[key]);
      if (!NATIVE_KEYSET.test(String(key).toLowerCase()) || !(Number.isInteger(n) && n > 0)) return chain;
      return chain.then(function () { return nativeAdvanceServed(key, n); });
    }, Promise.resolve());
  }

  function nativeAdvanceServed(keysetId, to) {
    var id;
    try { id = nativeKeyset(keysetId); } catch (e) { return Promise.reject(e); }
    function step(k) {
      // a peek: the keyset's next counter, by the id asked for (a 00 keyset's counters are its index's)
      return nativeJson('counterReserve', { keysetId: id, count: 0 }).then(function (j) {
        var next = readSecrets(j, id, null, 0, '').start;
        if (to <= next) return next;
        if (to <= next + NATIVE_ADVANCE_MAX) return nativeAdvance(id, to);
        if (k >= 100) throw new Error('the counter for keyset ' + id + ' is too far behind ' + to + ' to move there');
        var end = Math.min(to, next + NATIVE_RESTORE_WINDOW);
        return fetchSecrets(id, end - 1, 1, null)
          .then(function () { return nativeAdvance(id, end); })
          .then(function () { return step(k + 1); });
      });
    }
    return nativeReady().then(function () { return step(0); });
  }

  /* Words typed on the phone become this wallet's seed: seedAdopt, where the
   * phone shows its Replace alert and sets the old seed's counters aside.
   * Resolves true when the seed was replaced, false when the candidate is this
   * wallet's own seed already ("same"). A No, or an unknown candidate, rejects
   * as a refused keychain write always has, and nothing here has changed. */
  /* `counters`: { keysetId: next } the page's scans found, which the phone raises to (no further than it served the
   * words for each); without them an older phone raises each to what it served, less 1,000. */
  var ADOPT_COUNTERS_MOST = 256;      // NativeSeedBridge.mostImportedKeysets
  // how every refusal of seedAdopt after its keychain write begins (SeedActions.adopt)
  var SEED_REPLACED_BUT = 'the seed was replaced, but';
  /* How one begins where the keychain, asked again after a write that reported a problem, would not say what it holds
   * (SeedActions.replacedUnchecked): the words may be saved or not. */
  var SEED_REPLACED_UNCHECKED = 'the seed was replaced, but the keychain could not say so';
  /* seedAdopt's refusals that are known to come before its keychain write, word for word (SeedActions
   * .adoptRefusedBeforeWrite, tests/fixtures/native-rules.json `adoptBeforeWrite`), and the keychain's own refusal to
   * write blind. Only these, "same" and a request the store never sent mark nothing; every other outcome may have
   * saved the words (review 2026-11-20 round 3, H1-bis). */
  var ADOPT_BEFORE_WRITE = ['bad request', 'unknown candidate', 'the seed could not be read', 'Nothing was changed.',
    'Another change to the seed is still waiting. Nothing was changed.', 'the counters could not be read',
    'the counters could not be saved', 'too many keysets'];
  var KEYCHAIN_DID_NOT_ANSWER = /^The keychain did not answer \([^)]*\), so nothing was written\.$/;
  function adoptRefusedBeforeWrite(e, why) {
    if (e && /** @type {any} */ (e).unsent === true) return true;   // the store refused it unsent: the phone never ran it
    return ADOPT_BEFORE_WRITE.indexOf(why) >= 0 || KEYCHAIN_DID_NOT_ANSWER.test(why);
  }

  /* A seed replaced leaves its proofs in the piles, and only its own words can bring them back: from then on they are
   * proofs from elsewhere, and are marked as imported (K.imported), so no restore's overwrite drops them as ones the
   * words can rebuild, and a spent one is set aside rather than deleted (MONEY.md §6). seedReplaced did this for the
   * session only, and only on success: a refusal after the phone's write, then the retry its message asks for ("same"),
   * dropped them, and so did a relaunch, then the same words restored again (review 2026-11-20 round 2, H1).
   *
   * `foxy.seed.replacing` is written before seedAdopt is asked. Adopted, or refused after the write ("the seed was
   * replaced, but"): every proof held is marked, then the flag goes. Same, or a refusal known to come before the write
   * (`adoptRefusedBeforeWrite`, a list, word for word): nothing was replaced, nothing is marked, and the flag goes. Every
   * other outcome may have saved the words, and is taken as if it had (review 2026-11-20 round 3, H1-bis): a refusal
   * this page does not know, one where the keychain could not say, this page's own timer ("timed out"), an answer not
   * understood, the page killed. Every proof held is marked at once and the flag stays, so the next restore marks again
   * first (`settleReplacing`): a phone that writes after this page stopped waiting is covered too. That is the safe
   * side: a proof of the seed still saved marked by mistake is kept by an overwrite and set aside when spent, never
   * lost. */
  var REPLACING_KEY = 'foxy.seed.replacing';
  var adoptAsking = 0;
  function keepReplacedProofs() {
    var have = load(K.imported, []);
    if (!Array.isArray(have)) have = [];
    var seen = /** @type {Object<string, boolean>} */ ({}), alive = /** @type {Object<string, boolean>} */ ({});
    have.forEach(function (s) { seen[s] = true; });
    everyHeldProof().forEach(function (p) {
      if (!p || typeof p.secret !== 'string') return;
      alive[p.secret] = true;
      if (!seen[p.secret]) { seen[p.secret] = true; have.push(p.secret); }
    });
    // a write that does not land throws, and the flag stays for the next restore to try again
    mustSave(K.imported, have.filter(function (s) { return alive[s]; }));
  }
  function replacingDone() {
    try { FoxyStore.removeItem(REPLACING_KEY); } catch (e) {}
  }
  /* A seedAdopt whose answer this page never saw: the seed may have been replaced. Throws when the proofs cannot be
   * marked, so nothing is overwritten meanwhile. */
  function settleReplacing() {
    if (adoptAsking) return;
    var flag = null;
    try { flag = FoxyStore.getItem(REPLACING_KEY); } catch (e) { flag = null; }
    if (flag === null || flag === undefined) return;
    console.warn('[foxy] a restore\u2019s words may have replaced the seed with no answer seen; every proof held is kept');
    keepReplacedProofs();
    replacingDone();
  }

  /* `writeOff`: the keys of the cashier's payments the person agreed to write off at a mint gone for good
   * (98a-replace-write-off.js): a settling refusal of only those is passed, and they are written off. */
  function adoptCandidate(candidate, counters, reach, writeOff) {
    /* Boot's one-time moves first (nativeReady): counters this page kept are
     * the seed's before the adoption, and sent afterwards they would be put on
     * the adopted seed. A phone that cannot finish them adopts nothing. */
    return nativeReady().then(function () {
      return refuseWhileSettling(candidate).then(adoptNow, function (refused) {
        return adoptPastSettling(refused, writeOff, adoptNow);
      });
    });
    function adoptNow() {
      settleReplacing();
      var ask = /** @type {any} */ ({ candidate: candidate });
      if (counters && typeof counters === 'object') {
        /* One per slot (the phone keeps one counter for each), the highest, and the 256 highest at most: the phone
         * refuses more keysets than that in one request, and a refusal adopted nothing (review N8). */
        var bySlot = /** @type {Object<string, {id: string, n: number}>} */ ({});
        Object.keys(counters).forEach(function (id) {
          var low = String(id).toLowerCase(), n = Number(counters[id]), slot = counterSlot(low);
          if (!slot || !Number.isSafeInteger(n) || n <= 0) return;
          if (!bySlot[slot] || n > bySlot[slot].n) bySlot[slot] = { id: low, n: n };
        });
        ask.counters = {};
        Object.keys(bySlot).map(function (k) { return bySlot[k]; })
          .sort(function (a, b) { return b.n - a.n; }).slice(0, ADOPT_COUNTERS_MOST)
          .forEach(function (e) { ask.counters[e.id] = e.n; });
        // and how far proved walks reached, for the phone's reach (review X1): only these
        ask.reach = {};
        Object.keys(reach || {}).forEach(function (id) {
          var low = String(id).toLowerCase(), n = Number(reach[id]);
          if (counterSlot(low) && Number.isSafeInteger(n) && n > 0 && Object.keys(ask.reach).length < ADOPT_COUNTERS_MOST) ask.reach[low] = n;
        });
      }
      // written before the question, so a page killed before its answer still keeps the old seed's proofs
      mustSave(REPLACING_KEY, { at: Date.now() }, true);
      adoptAsking++;
      return nativeJson('seedAdopt', ask, PERSON_MS).then(function (j) {
        adoptAsking--;
        if (j.adopted === true) {
          try {
            keepReplacedProofs();
            replacingDone();
          } catch (x) {
            console.error('[foxy] the old seed\u2019s proofs could not be marked; the next restore marks them first');
          }
          clearNativeSecrets(true, false);   // anything held was for the seed before
          nativeSeedKnown = true;
          adoptedCandidates[candidate] = secretEpoch;
          console.log('[foxy] the phone adopted the restored seed');
          // the Ecash ID the words give may be in somebody's contacts: listened for at once (08e-cashu-id.js)
          try { cidRestored(); } catch (x) {}
          return true;
        }
        if (j.adopted === false && j.same === true) {
          replacingDone();
          adoptedCandidates[candidate] = secretEpoch;
          return false;
        }
        // an answer not understood: whether the words were saved is not known
        return mayBeSaved('the phone\u2019s answer to seedAdopt was not understood');
      }, function (e) {
        adoptAsking--;
        var why = String((e && e.message) || e);
        if (adoptRefusedBeforeWrite(e, why)) {
          // refused before the phone's write: nothing was replaced
          replacingDone();
          console.error('[foxy] the phone kept the old seed:', why);
          throw new Error('Those words were not saved, so nothing was restored. (' + why + ')');
        }
        return mayBeSaved(why);
      });
    }
  }

  /* Any outcome of seedAdopt but adopted, "same" and a refusal known to come before the write: the phone may hold the
   * new words. What this page holds may be the old seed's, and is kept as on success: every proof held marked, held
   * secrets dropped, and for this session the retry keeps every pile (13-restore.js). Known saved ("the seed was
   * replaced, but", not the keychain's "could not say"): told as saved, the flag goes once marked, and adopting the same
   * words again finishes it ("same"). Otherwise the flag stays, and the person is told the words may have been saved.
   * Either sentence asks for the same words again, which loses nothing either way. */
  // (marked, for a write-off that must stay written off when the words may be the phone's: 98a-replace-write-off.js)
  function maybeSaved(e) { /** @type {any} */ (e).foxyMaybeSaved = true; return e; }
  function mayBeSaved(why) {
    var known = why.indexOf(SEED_REPLACED_BUT) === 0 && why.indexOf(SEED_REPLACED_UNCHECKED) !== 0;
    var marked = true;
    try { keepReplacedProofs(); } catch (x) { marked = false; }
    if (known && marked) replacingDone();
    clearNativeSecrets(true, false);
    if (known) nativeSeedKnown = true;
    seedReplaced = 'phone:' + secretEpoch;
    if (!marked) console.error('[foxy] the old seed\u2019s proofs could not be marked; the next restore marks them first');
    if (known) {
      console.error('[foxy] the phone saved the restored words but did not finish:', why);
      try { cidRestored(); } catch (x) {}
      throw maybeSaved(new Error('Those words were saved, but nothing was restored. Restore them again to finish. (' + why + ')'));
    }
    console.error('[foxy] whether the phone saved the restored words is not known:', why);
    throw maybeSaved(new Error('Those words may have been saved, but nothing was restored. Restore them again to finish. (' + why + ')'));
  }

  /* Candidates this page has seen adopted, or found to be this wallet's seed
   * already: candidate -> the secretEpoch then. While that epoch stands, the
   * candidate's words are this wallet's seed, so its secrets are this wallet's
   * own (restoreFrom). */
  var adoptedCandidates = {};
  /* A keyset each candidate was served on, for refuseWhileSettling to compare. */
  var candidateKeysets = {};

  function candidateIsSeed(candidate) {
    return nativeSeedKnown && Object.prototype.hasOwnProperty.call(adoptedCandidates, candidate)
      && adoptedCandidates[candidate] === secretEpoch;
  }

  /* New words are not adopted while a melt is held (foxy.cashu.melting) or a
   * swap's answer is still being recovered (foxy.cashu.swaps). Neither record
   * names its seed: after a Replace, a held melt's change and a lost swap's
   * recorded ranges would be restored under the new seed, and found nowhere
   * (review L10). Words that are this wallet's seed already ("same") change
   * nothing and are let through: the phone's secret for counter 0 of a keyset
   * the candidate was scanned on is compared with this wallet's own, which the
   * phone serves with no alert. A candidate never scanned cannot be compared,
   * and waits like new words. */
  var SETTLING = 'A payment or swap is still settling. Wait for it to finish before replacing the seed.';

  function settlingHolds() {
    var melting = load(K.melting, []);
    /* A locked send's record does not count as settling.
     *
     * `restoreSwap` can never match one — the expectation is the whole swap and
     * only the change is restorable by counter — so a record kept for a later
     * connect stays for ever, and "a payment or swap is still settling" then
     * refuses a restore of different words until the app is reinstalled. It is
     * stranded, not in flight, and it must not hold the wallet hostage. */
    var swaps = loadSwaps().filter(function (r) { return !(r && r.locked && r.locked.length); });
    /* Ecash that has arrived and is not swapped in yet counts too
     * (foxy.req.unclaimed, 07-request-delivery.js).
     *
     * It is locked to a key this wallet's seed derives, and replacing the seed
     * takes that seed away — with it the only key that opens those proofs.
     * `foxy-p2pk.json` goes aside with the counters on a Replace, so the new
     * seed derives a different key at every index and the waiting payment is
     * money nobody can move. It is in the balance and the person can see it;
     * the wait is until the swap finishes, which is minutes at the outside.
     *
     * This is the same class of mistake the melt and swap records above are
     * here for, and it was missed when the delayed claim was built: the money
     * had left the payer, was counted as ours, and nothing stood between it and
     * a restore of different words.
     *
     * An entry this seed cannot open at all does not count (`stranded`), for
     * the reason the locked-send carve-out above gives: it is not in flight, it
     * will never finish, and it must not hold the wallet hostage. */
    var waiting = unclaimedWaiting();
    /* On chain the same two: an address's claim whose ecash is found again only by its counters (`onchainClaimOpen`), and
     * a payout the mint has not called PAID whose change comes back on counters of this seed. */
    var chainClaims = load(K.onchain, []);
    var chainOuts = load(K.onchainOut, []);
    var onchain = (Array.isArray(chainClaims) && chainClaims.some(onchainClaimOpen))
      || (Array.isArray(chainOuts) && chainOuts.some(function (r) {
        return !!r && String(r.state || '').toUpperCase() !== 'PAID' && Array.isArray(r.outputs) && r.outputs.length > 0;
      }));
    /* An invoice whose claim answer was lost: its record keeps the outputs the claim asked the mint to sign, and only this
     * seed's counters find what the mint signed (`recoverIssued`), in the invoice lists or a crossing's note alike (SPL-M4). */
    /* (Not one ISSUED whose outputs did not add up, kept and marked for the person (`markIssuedUnmatched`, T6): nothing more
     * is asked of it or found by these counters, so it is in flight no longer, and it held Replace for good. Build 33, H1.) */
    /* (Nor an invoice's ranges made ready for the wake and not sent by it (08t-prepared-collect.js `prepUnsent`): an unpaid
     * invoice held Replace until its end with SOMETHING NEW on, and with it off held nothing. Audit 2026-12-11, H5.) */
    var claimOut = function (r) {
      return !!r && !r.issuedUnmatched && Array.isArray(r.outputs) && r.outputs.some(function (o) { return !prepUnsent(r, o); });
    };
    var claims = [load(K.quotes, []), load(K.quotesOld, [])].some(function (l) { return Array.isArray(l) && l.some(claimOut); })
      || moveNotes().some(claimOut);
    /* Ecash a cashier sent, or an Ecash ID delivery, read and kept for later: locked to keys this seed derives, and taken
     * only while its window is open (POS-H13 part 3, STR-H6). Past it the row is never taken, so it holds nothing. */
    /* The cashier's rows apart (`settlingHolds`), and a take of one whose answer never came (a receive swap with the till's
     * `till`, `tillTakeSwap`): only they can be written off at a mint gone for good (98a-replace-write-off.js). Every try to
     * take a kept row while its mint was silent left such a record, and with it counted among the rest nothing was ever
     * offered on a phone that had a route meanwhile. */
    var takes = swaps.filter(tillTakeSwap);
    /* and a SEND ALL under way, between its legs too, where no leg's own record stands (08s-send-all.js `saRunning`; audit
     * 2026-12-11 M7): its next leg would be paid from the new words' wallet */
    var other = (Array.isArray(melting) && melting.length > 0) || swaps.length > takes.length || waiting > 0 || onchain || claims || cidInboxWaiting() > 0
      || !!saRunning;
    /* Not a take of a code locked to other words than the phone's (08d-till.js `tillWordsKnown`), as not its row: these
     * words cannot finish it, and only those words back on this phone can (review 2 of b32/replace-override, P1). */
    var tillSwaps = takes.filter(writeOffTakeHolds).length;
    return { other: other, till: tillInboxWaiting(), tillSwaps: tillSwaps };
  }

  function settling() {
    var h = settlingHolds();
    return h.other || h.till > 0 || h.tillSwaps > 0;
  }

  /* And while one of this phone's cashier codes can still be paid by (08d-till.js `tillCodesListening`): a payment by it
   * is locked to the words in use, and after a Replace it would come to words that cannot take it (review 2 of
   * b32/replace-override, P1). Refused as that, never as settling: nothing can be written off past it. Whose words each
   * kept payment is locked to is asked of the phone first (`tillWordsLookHeld`). */
  function refuseWhileSettling(candidate) {
    return tillWordsLookHeld().then(null, function () {}).then(function () { return refuseNowWhileSettling(candidate); });
  }

  function refuseNowWhileSettling(candidate) {
    var codes = tillCodesListening();
    if (!codes && !settling()) return Promise.resolve();
    var refused = /** @type {any} */ (new Error(codes ? replaceCodesWhy(codes) : SETTLING));
    if (codes) refused.foxyTillCodes = true; else refused.foxySettling = true;
    var id = candidateKeysets[candidate];
    if (!id) return Promise.reject(refused);
    return Promise.all([
      nativeJson('restoreSecrets', { keysetId: id, start: 0, count: 1, candidate: candidate }),
      nativeJson('restoreSecrets', { keysetId: id, start: 0, count: 1 }),
    ]).then(function (both) {
      var typed = readSecrets(both[0], id, 0, 1, '').list[0];
      var own = readSecrets(both[1], id, 0, 1, '').list[0];
      if (typed.s !== own.s || typed.r !== own.r) throw refused;
    }, function () { throw refused; });
  }

  /* w.restore, with the secrets for the range brought from the phone first:
   * this wallet's seed, or the candidate w scans. A wallet not built on the
   * placeholder has no secrets to restore with, and is refused rather than
   * left to cashu-ts's own derivation. */
  function restoreFrom(w, start, count, keysetId) {
    if (!(w && w.foxyNativeSecrets)) return Promise.reject(new Error('A restore needs a wallet whose secrets come from the phone.'));
    var candidate = w.foxyCandidate || null;
    return fetchSecrets(keysetId, start, count, candidate).then(null, function (e) {
      /* The phone keeps an adopted candidate until the page forgets it, once
       * its scans have ended, but drops every candidate when Foxy goes to the
       * background or the page loads again. A batch refused then, of words that
       * are this wallet's seed now, is restored with this wallet's own seed,
       * inside the phone's window, rather than marking the row partial and
       * leaving a restore that looks finished when it is not (review M6). */
      if (!candidate || String(e && e.message) !== 'unknown candidate' || !candidateIsSeed(candidate)) throw e;
      console.warn('[foxy] the phone no longer holds the adopted words; restoring counters', start, '+', count,
        'with this wallet’s own seed, which they are');
      var epoch = secretEpoch;
      return fetchSecrets(keysetId, start, count, null).then(function () {
        if (epoch !== secretEpoch || !candidateIsSeed(candidate)) throw e;
        shareOwnSecrets(keysetId, start, count, 'c:' + candidate);
      });
    }).then(function () {
      /* Which counter each secret is, read before the restore takes the secrets from the cache: a walk moves the
       * counters only on signatures it can prove were the mint's (`counterOf`, 13-restore.js). */
      var ns = candidate ? 'c:' + candidate : '', id = String(keysetId).toLowerCase();
      var counterOf = /** @type {Object<string, number>} */ ({});
      for (var i = 0; i < count; i++) {
        var e = secretCache.get(ns + '|' + id + ':' + (start + i));
        if (e) counterOf[e.s] = start + i;
      }
      return Promise.resolve(w.restore(start, count, { keysetId: keysetId })).then(function (r) {
        if (r && typeof r === 'object') { try { r.counterOf = counterOf; } catch (x) {} }
        return r;
      });
    });
  }

  /* This wallet's secrets for a range, copied for a candidate's creator: only
   * for a candidate whose words are this wallet's seed (candidateIsSeed). The
   * originals stay, in case an operation reserved any of them. */
  function shareOwnSecrets(keysetId, start, count, ns) {
    var id = String(keysetId).toLowerCase(), list = [];
    for (var i = 0; i < count; i++) {
      var e = secretCache.get('|' + id + ':' + (start + i));
      if (!e) throw new Error('Foxy has no secret from the phone for counter ' + (start + i) + ' on keyset ' + id);
      list.push({ ns: ns, id: id, counter: e.counter, s: e.s, r: e.r });
    }
    keepSecrets(list, ns, id, start, count);
  }

  /* Scans still asking with each candidate: candidate -> count, and what waits
   * for them to end (forgetSeedCandidate). */
  var candidateScans = {}, candidateWaiters = {};

  function holdCandidate(candidate) {
    candidateScans[candidate] = (candidateScans[candidate] || 0) + 1;
    var released = false;
    return function release() {
      if (released) return;
      released = true;
      if (--candidateScans[candidate] > 0) return;
      delete candidateScans[candidate];
      var waiting = candidateWaiters[candidate] || [];
      delete candidateWaiters[candidate];
      waiting.forEach(function (ok) { ok(); });
    };
  }

  /* Resolves once no scan is asking with the candidate. */
  function candidateFree(candidate) {
    if (!candidateScans[candidate]) return Promise.resolve();
    return new Promise(function (ok) { (candidateWaiters[candidate] = candidateWaiters[candidate] || []).push(ok); });
  }

  /* What a scan looks at: { own: true } for this wallet's
   * seed (no words given), { candidate } for words typed on the phone, or a
   * throw for words, which never reach the page. */
  function nativeScanTarget(phrase) {
    if (phrase == null || (typeof phrase === 'string' && !phrase.trim())) return { own: true, candidate: null };
    if (typeof phrase === 'object' && !Array.isArray(phrase) && typeof phrase.candidate === 'string' && phrase.candidate) {
      return { own: false, candidate: phrase.candidate };
    }
    throw new Error(WORDS_STAY + ' Enter the words on the phone to restore them.');
  }

  /* Ask the native side something and wait for the answer. */
  function bridgeAsk(action, extra, ms) {
    var mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy;
    if (!mh) return Promise.reject(new Error('This needs the app.'));
    // (Build 33) a delivery to relays or another Foxy: its time, in the journal (`journalRelay`)
    if (/^(nostr|onion)/.test(String(action))) {
      var relayBegan = Date.now();
      var asked = bridgeAskNow(mh, action, extra, ms);
      asked.then(function () { journalRelay(action, relayBegan, true); }, function (e) { journalRelay(action, relayBegan, false, e); });
      return asked;
    }
    return bridgeAskNow(mh, action, extra, ms);
  }
  function bridgeAskNow(mh, action, extra, ms) {
    return new Promise(function (ok, no) {
      var id = 'b' + Date.now() + Math.random().toString(36).slice(2, 7);
      var settled = false;
      FoxyWallet._scans[id] = {
        ok: function (t) { if (!settled) { settled = true; ok(String(t)); } },
        no: function (e) { if (!settled) { settled = true; no(bridgeError(e)); } }
      };
      var msg = { action: action, id: id };
      if (extra) for (var k in extra) msg[k] = extra[k];
      FoxyStore.post(msg, { timeoutMs: ms || 20000 });
      setTimeout(function () {
        if (!settled) {
          settled = true;
          delete FoxyWallet._scans[id];
          no(new Error(action + ' did not answer.'));
        }
      }, ms || 20000);
    });
  }

  /* The page's own clock on a payment handed over by tap (`tapSend`, 21-native-bridges.js): a backstop, never the one that
   * decides (review of b4/radio, M1). The phone always answers tapSend, with the receiver's word or with the link gone, and its
   * own clocks are the ones that know: the payment's 35 s and 1 s a 2 kB, the ask-again's room on a return (7 s) and its 6 s,
   * and 95 s while a person there is asked (M9). This one waits all of that and a margin, and:
   *   - Foxy away does not count. A clock overdue on the return (it fires before the phone's ask-again could ask) starts again
   *     from the return, as `_resumed` starts it again too; and while a person is asked it waits the person's time.
   *   - Run out, it is not "the link is gone" (which sends the same token over the request's own way): it is UNCONFIRMED, so the
   *     payer keeps its token and watches it, and nothing is sent a second time.
   *   - The phone's answer after it is still heard: said in the log and to the tap's listeners (`settledLate`). */
  var TAP_SEND_MARGIN_MS = 15000;
  var TAP_ASK_AGAIN_MS = 7000 + 6000;
  var TAP_PERSON_MS = 95000;
  /** @type {?{ arm: function(): void, asked: function(): void }} */
  var tapSendOut = null;
  var tapAwayCount = 0;
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', function () { if (document.hidden) tapAwayCount += 1; });
  }
  /* How long the page waits for a payment of `chars` characters when nobody is asked: the phone's send clock (35 s and a second
   * a 2,000 bytes, TapRadio.sendWait), the ask-again's room and its own six seconds, and a margin. */
  function tapSendBackstopMs(chars) {
    return 35000 + Math.ceil((Number(chars) || 0) / 2000) * 1000 + TAP_ASK_AGAIN_MS + TAP_SEND_MARGIN_MS;
  }
  /* The phone's answer to tapSend raced with the backstop: resolves the answer as `read` makes it, or 'unconfirmed' when the
   * backstop runs out first; rejects only as `asked` does (the link gone, a refusal). */
  function tapSendWithBackstop(asked, chars, read) {
    var done = false;
    var timer = null;
    var away = tapAwayCount;
    var asking = false;
    var out = {
      arm: function () {
        clearTimeout(timer);
        away = tapAwayCount;
        timer = setTimeout(fire, asking ? TAP_PERSON_MS + TAP_SEND_MARGIN_MS : tapSendBackstopMs(chars));
      },
      asked: function () { asking = true; out.arm(); }
    };
    var gaveUp = null;
    var backstop = new Promise(function (ok) { gaveUp = ok; });
    function fire() {
      if (done) return;
      // overdue because Foxy was away: the time away does not count, and the phone's own clocks go first
      if (tapAwayCount !== away) { console.log('[foxy] tap: Foxy was away while the payment waited; its wait starts again'); out.arm(); return; }
      gaveUp('unconfirmed');
    }
    tapSendOut = out;
    out.arm();
    var answered = asked.then(read, function (e) {
      // the bridge's own clock is no answer from the phone either: unconfirmed, never the link gone
      if (/tapSend did not answer/.test(String((e && e.message) || ''))) return 'unconfirmed';
      throw e;
    });
    var end = function () { done = true; clearTimeout(timer); if (tapSendOut === out) tapSendOut = null; };
    answered.then(end, end);
    return Promise.race([answered, backstop.then(function (how) {
      if (done) return how;
      done = true;
      if (tapSendOut === out) tapSendOut = null;
      console.log('[foxy] tap: no answer from the phone in time; the payment is kept as unconfirmed and watched, not sent again');
      answered.then(function (late) {
        console.log('[foxy] tap: the phone answered after the page stopped waiting: ' + late);
        FoxyWallet._tap({ side: 'pay', stage: late === 'settled' ? 'settledLate' : 'answeredLate', how: late });
      }, function () {});
      return how;
    })]);
  }

  /* Foxy's Bluetooth question (foxy-tor-gate.js, `askBluetooth`) answered. The app asks it before anything starts
   * Bluetooth (26d-tap.js, `bluetoothAnswered`); this is the second line, under `tapReceive` and `tapPay`, so nothing
   * that calls them can put iOS's own question up first. With no gate loaded there is nothing to ask with, and the
   * app's own line holds. */
  var BT_NOT_ASKED = 'Foxy has not asked about Bluetooth yet.';
  /* And not after REJECT, until the person presses TAP (the keeper, 2026-11-20): the press writes itself down in the
   * REJECT's place (26d-tap.js `tapArm`, foxy-tor-gate.js `bluetoothPressed`) before anything here is asked. */
  var BT_REJECTED = 'Bluetooth stays off until you press TAP.';
  function bluetoothAnswered() {
    var G = window.FoxyGate;
    return !(G && typeof G.bluetoothAnswered === 'function') || !!G.bluetoothAnswered();
  }
  function bluetoothRejected() {
    var G = window.FoxyGate;
    return !!(G && typeof G.bluetoothRejected === 'function' && G.bluetoothRejected());
  }

  /* Every cashu-ts Wallet, built one way: through the native side.
   *
   * The Mint gets customRequest, so every mint call goes over the bridge and
   * the native side decides the route — Tor, or the open connection if the
   * person chose that — per request. A wallet built before Tor came up is no
   * longer stale when it does: the route is chosen when the request is made,
   * not when the wallet was.
   *
   * customRequest goes on the Mint, not the Wallet. Passing it in Wallet's
   * options is silently ignored — Wallet.ts never reads it — and for two hours
   * mint calls used cashu-ts's own fetch while the opposite was reported.
   *
   * With no native side (a desktop browser, the tests) there is nothing to
   * route through, and cashu-ts uses its own fetch. */
  function newWallet(url, opts) {
    var o = opts ? Object.assign({}, opts) : {};
    /* A restore of words typed on the phone names their candidate; it is
     * Foxy's, not an option cashu-ts knows. */
    var candidate = o.foxyCandidate || null;
    delete o.foxyCandidate;
    /* The placeholder seed goes only into a wallet whose outputs come from the
     * phone (the creator, above): cashu-ts's own creator would derive from it.
     * With no bridge there is no phone to send them. */
    var native = isPlaceholderSeed(o.bip39seed);
    // the phone's counters, each slot's first mint written down as outputs are reserved (`countersAt`)
    if (o.counterSource === sharedCounters) o.counterSource = countersAt(url);
    if (native) {
      if (!bridged()) throw new Error('A wallet on the placeholder seed needs secrets from the phone, and this page has no bridge to it.');
      o.outputDataCreator = nativeOutputCreator(candidate ? 'c:' + candidate : '');
    } else if (candidate) {
      throw new Error('A restore candidate is scanned only on the placeholder seed.');
    } else {
      // so a locked send is written down whatever the secrets come from
      o.outputDataCreator = plainOutputCreator();
    }
    var target = url;
    if (bridged() && window.CashuTS && window.CashuTS.Mint) {
      target = new window.CashuTS.Mint(url, { customRequest: FoxyWallet.nativeRequest });
    }
    var made = Object.keys(o).length
      ? new window.CashuTS.Wallet(target, o)
      : new window.CashuTS.Wallet(target);
    /* Whether what this wallet makes comes from the seed. A connect before the
     * seed is ready has random secrets, and change from such a wallet cannot
     * be restored; addOwnProofs reads this. */
    try { made.foxySeeded = !!o.bip39seed; } catch (e) {}
    if (native) { try { made.foxyNativeSecrets = true; } catch (e) {} }   // restoreFrom reads this
    if (candidate) { try { made.foxyCandidate = candidate; } catch (e) {} }  // and this
    // its money calls leave only with a record open (`moneyGuarded`)
    return moneyGuarded(made);
  }

  /* Serialise and parse the way cashu-ts does.
   *
   * Its JSONInt is BigInt-safe; JSON is not. Falling back to JSON only if the
   * library does not expose it, which would be a version change worth noticing
   * rather than working around silently. */
  function serialiseBody(body) {
    var C = window.CashuTS;
    if (C && C.JSONInt && C.JSONInt.stringify) return C.JSONInt.stringify(body);
    if (C && C.bigIntStringify) return C.bigIntStringify(body);
    console.warn('[foxy] cashu-ts exposes no BigInt-safe stringify — falling back');
    return JSON.stringify(body);
  }

  /* Strict: a key said twice is refused, not read as whichever came last (a hostile mint's answer, or a delivery
   * `{"amount":1,"amount":999999}`; red team FSV-M3). */
  function parseBody(text) {
    var C = window.CashuTS;
    if (C && C.JSONInt && C.JSONInt.parse) return C.JSONInt.parse(text, undefined, { strict: true });
    return JSON.parse(text);
  }

  /* One counter store for every wallet object this page makes: the phone's.
   *
   * cashu-ts gives each wallet object its own copy of the counters unless it is
   * handed a source. Foxy made a new object on every connect, each starting
   * from a snapshot, and wrote back whatever its own copy said on each
   * reservation. Two objects on one keyset — a connect racing a claim — could
   * hand out the same counters, which the mint refuses with "outputs have
   * already been signed", and a late write-back could move a counter down.
   * cashu.me shares one source.
   *
   * Every call here goes to the phone. It reserves atomically, so two wallet
   * objects never get the same counters, and it never moves a counter down. A
   * reservation brings its counters' secrets in the same answer (nativeReserve).
   * A refusal rejects before cashu-ts builds any output, so the request is never
   * sent (`unsent`). */
  var sharedCounters = {
    reserve: function (id, n) {
      if (n < 0) return Promise.reject(new Error('reserve called with a negative count'));
      return nativeReserve(id, null, n);
    },
    reserveAt: function (id, start, n) {
      if (start < 0 || n < 0) return Promise.reject(new Error('reserveAt called with a negative start or count'));
      return nativeReserve(id, start, n);
    },
    advanceToAtLeast: function (id, to) {
      return nativeAdvance(id, to).then(function () {});
    },
    /* Never down. Nothing in Foxy calls this, but cashu-ts passes a wallet's
     * counters.setNext straight through, and this used to assign whatever it
     * was given: a lower counter hands out secrets the mint has already signed,
     * and a restore of an operation's recorded ranges would then find another
     * operation's proofs there. */
    setNext: function (id, next) {
      if (next < 0) return Promise.reject(new Error('setNext: negative next not allowed'));
      /* The phone only moves a counter up, and answers where it is: a next
       * below that was not applied, and is refused here as it always was. */
      return nativeAdvance(id, next).then(function (now) {
        if (now > Number(next)) {
          throw new Error('setNext: counter ' + next + ' for keyset ' + id +
            ' is below the next one (' + now + '); counters only move forward');
        }
      });
    },
    snapshot: function () {
      return nativeSnapshot();
    },
  };

  /* ---- which mint each counter was first used at ------------------------
   *
   * The phone keeps one counter per slot (CounterRules.slot): a 01 keyset's own id, and a 00 keyset's derivation index,
   * its id read as a number mod 2^31 - 1, which different ids can share. A keyset id is public, so any mint can list
   * another mint's keyset (its public keys copied, the same id) or one of its own whose 00 id lands on the same index.
   * A seed walk there (the first visit's sweep, RESTORE) then handed that mint every output this wallet ever had signed
   * at the honest one and the next thousand, and its made-up answers pushed the honest mint's counter past what a
   * restore from the words looks across (red team 2026-11-12 hostile mint M1 and M3). So each slot is written down
   * here with the first mint this phone reserved outputs on it at, and every walk skips a slot that belongs to
   * another mint (`keysetHomesKnown`, 13-restore.js). Not money and not secret: which mints were used, as K.mints
   * already says. */
  function counterSlot(keysetId) {
    var id = String(keysetId || '').toLowerCase();
    if (!NATIVE_KEYSET.test(id)) return '';
    if (id.slice(0, 2) === '01') return id;
    return '00:' + (BigInt('0x' + id) % BigInt(2147483647)).toString();
  }

  /* What `noteKeysetHome` wrote: { slot: { mint, id } }, each mint a URL and each id a keyset id the phone derives for.
   * Anything else in the record is not read (review: only string URLs). */
  function keysetHomesSaved() {
    var all = load(K.keysetHomes, {});
    var out = /** @type {Object<string, {mint: string, id: string}>} */ ({});
    if (!all || typeof all !== 'object' || Array.isArray(all)) return out;
    Object.keys(all).forEach(function (slot) {
      var h = all[slot];
      var mint = h && typeof h === 'object' && typeof h.mint === 'string' ? h.mint : '';
      var id = h && typeof h === 'object' && typeof h.id === 'string' ? h.id.toLowerCase() : '';
      if (!/^https?:\/\/[^\s]+$/.test(mint) || !NATIVE_KEYSET.test(id) || counterSlot(id) !== slot) return;
      out[slot] = { mint: canonicalMint(mint), id: id };
    });
    return out;
  }

  /* The slot's mint, written once, on the first reserve on it this phone makes, and never against what the phone already
   * holds: where its piles or its audit trail show the slot at another mint, that mint is written instead. A receive
   * asked at a second address (or a mint copying the keyset) claimed the slot before, and a RESTORE at the real mint then
   * skipped its own keyset: 0 of 300 found (review R4). */
  function noteKeysetHome(keysetId, url) {
    var slot = counterSlot(keysetId), at = canonicalMint(String(url || ''));
    if (!slot || !at) return;
    var all = keysetHomesSaved();
    if (all[slot]) return;
    var id = String(keysetId).toLowerCase();
    var known = keysetHomesKnown()[slot];
    var home = known
      ? { mint: known.mints.indexOf(at) >= 0 ? at : known.mints[0], id: known.id }
      : { mint: at, id: id };
    var raw = load(K.keysetHomes, {});
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};
    raw[slot] = home;
    save(K.keysetHomes, raw);
  }

  /* ---- the counters reserved and not yet signed: one ledger (build 30, card-money-fix3) ---------------------------------------------
   *
   * A restore from the words walks each keyset's counters in counter order and gives up after RESTORE_GAP (1,000) empty ones in a row,
   * so money signed past a longer run of counters the mint never signed is not found. Any swap or mint whose outputs the mint refuses
   * leaves its counters empty: a request payment of forged pieces, a lost card's planted pieces taken back, a card copy paying a till
   * with pieces already spent, an Ecash ID pool's refused piece. Each of those once counted the run at its own call site (the request
   * path's `foxy.req.run`, the take-back's `runCounted` rows and their floor, the in-memory sets out), and each round of review found a
   * call site that did not: the take-backs, the kills, and then the till (review of b30/card-money-fix2, H1), and counts that a landing
   * could no longer end (H2, M1, M3). So the run is no longer counted anywhere. It is computed from this ledger, written in the one place
   * every reservation passes (`countersAt`, the counter source of every wallet `newWallet` makes):
   *   - a reservation is written here (`counterOutBegin`) before the phone is asked to move the counter, in the same synchronous step; a
   *     write the store refuses refuses the reservation (`unsent`), so no counter moves that this ledger does not hold. Its start is
   *     filled in when the phone answers; a kill before that leaves it with no start, placed by the next answer for its keyset, whose
   *     start is after it (`lt`);
   *   - a landing, any swap, mint, melt's change or NUT-09 restore the mint answered with signatures on this phone's own outputs, takes
   *     off every range of that keyset that ends at or before the highest counter signed (`counterOutLanded`, read from the outputs the
   *     phone made, `counterOutSeen`, as the mint's answer comes back, `moneyGuarded`): what matters to a restore is the run after the
   *     last signed counter, in counter order, and a landing of OLDER counters is no end to newer ones;
   *   - the run at a mint and unit (`counterOutRun`) is what is left, per keyset, the longest: nothing else is kept that could drift, be
   *     pinned or be lost on a kill. A keyset the mint lists as no longer active signs nothing more, and its ranges are left out;
   *   - every reservation says its kind (request, take-back, till, ecash-id, heal, ordinary): cashu-ts asks for counters with no word of
   *     why, so the kind is named where the room is taken (`runClaim`, `swapGuard`'s `runKind`) and stamped on the ranges as the wallet
   *     reports them reserved (`counterOutLabel`);
   *   - the budgets (07-request-delivery.js `runAhead`, `runClaim`) read the run, with the room taken by what is about to reserve, and a
   *     reservation that would pass its budget is refused before any counter moves. */
  var COUNTER_OUT_KEY = 'foxy.counter.out';
  var COUNTER_KINDS = ['request', 'take-back', 'till', 'ecash-id', 'heal', 'ordinary'];
  // this page's session: a range with no start from another one lies before every counter the phone answers in this one
  var COUNTER_OUT_SESSION = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  // the ledger as this page last held it, where the store refused the write: counted for this session, written at the next write
  var counterOutHeld = /** @type {any} */ (null);
  var counterOutFolded = /** @type {string|null} */ (null);
  // the first counter the phone answered this session, per keyset: every range of an earlier session lies before it
  var counterOutFloor = /** @type {Object<string, number>} */ ({});
  // the counter each of this phone's own outputs was made at, by its blinded message, until the mint answers for it
  var counterOfOutput = new Map();
  var COUNTER_OF_OUTPUT_MOST = 2000;

  function counterOutGood(x) {
    if (!x || typeof x !== 'object' || typeof x.m !== 'string' || typeof x.k !== 'string') return false;
    if (!(Number.isSafeInteger(x.n) && x.n > 0)) return false;
    if (x.s !== null && !(Number.isSafeInteger(x.s) && x.s >= 0)) return false;
    if (x.lt !== undefined && x.lt !== null && !(Number.isSafeInteger(x.lt) && x.lt >= 0)) return false;
    return true;
  }
  /* The ledger: { v: 1, q, mig, e: [{ q, m, u, k, s, n, kind, ss, at, done?, lt? }] }: each range its mint, unit ('' unknown), keyset
   * ('' for a count carried from before, with no keyset), start (null not known yet), count, kind and session. Older counts are folded
   * in as they are found (`counterOutFromOld`, 08a-flashcard.js). */
  function counterOutRead() {
    var led = counterOutHeld;
    if (!led) {
      var v = null;
      try { v = JSON.parse(FoxyStore.getItem(COUNTER_OUT_KEY) || 'null'); } catch (e) { v = null; }
      var list = (v && typeof v === 'object' && Array.isArray(v.e)) ? v.e.filter(counterOutGood) : [];
      led = { v: 1, q: Math.max(0, Number(v && v.q) || 0), mig: !!(v && v.mig), e: list,
              land: (v && v.land && typeof v.land === 'object' && !Array.isArray(v.land)) ? v.land : {} };
      list.forEach(function (x) { if (Number(x.q) > led.q) led.q = Number(x.q); });
    }
    var old = null;
    try { old = FoxyStore.getItem('foxy.req.run'); } catch (eO) { old = null; }
    // (one the store would not let go of is carried once a session, not at every read)
    if (old !== null && old === counterOutFolded) old = null;
    if (!led.mig || old !== null) {
      if (old !== null) counterOutFolded = old;
      try { counterOutFromOld(led); } catch (eM) { console.warn('[foxy] counts from before the ledger could not be read:', (eM && eM.message) || eM); }
      led.mig = true;
      // (a fresh install carries nothing: nothing is written until its first reservation)
      if (!led.e.length && old === null) counterOutWrite(led, 'later');
      else if (counterOutWrite(led, false) && old !== null) { try { FoxyStore.removeItem('foxy.req.run'); } catch (eR) {} }
    }
    return led;
  }
  // `must`: a reservation's own write, which refuses the reservation where it does not land (thrown, `unsent`). Answers whether it landed.
  /* `must` 'later': kept for this session and written with the next write (a start the phone answered, a range's kind): what is on disk
   * meanwhile counts as much or more, never less, so a kill before it costs nothing but an over-count a landing ends. */
  function counterOutWrite(led, must) {
    if (must === 'later') { counterOutHeld = led; return true; }
    if (must) { mustSave(COUNTER_OUT_KEY, led, true); counterOutHeld = null; return true; }
    if (save(COUNTER_OUT_KEY, led)) { counterOutHeld = null; return true; }
    counterOutHeld = led;
    console.warn('[foxy] the ledger of counters reserved could not be written; it is kept for this session');
    return false;
  }
  function counterOutUnit(m, k) {
    try { return k ? (keysetUnit(m, k) || '') : ''; } catch (e) { return ''; }
  }
  /* Written before the phone is asked for `n` counters on `keysetId` at `mint` (from `start`, where the caller names it): the range's
   * number, or a throw (`unsent`) where the store refused it, and nothing is reserved. */
  function counterOutBegin(mint, keysetId, n, start) {
    var led = counterOutRead();
    var m = canonicalMint(String(mint || '')), k = String(keysetId || '').toLowerCase();
    led.q += 1;
    var e = /** @type {any} */ ({ q: led.q, m: m, u: counterOutUnit(m, k), k: k, s: start == null ? null : Number(start), n: Math.floor(n),
                                  kind: 'ordinary', ss: COUNTER_OUT_SESSION, at: Date.now() });
    led.e.push(e);
    counterOutWrite(led, true);
    return e.q;
  }
  /* The phone answered range `q` from `start`. Ranges of its keyset with no start that came before it (another session's, or one this
   * session whose asking failed) lie before `start`: they are placed (`lt`), and so is a count carried from before with no keyset, at
   * this mint and unit. */
  function counterOutAnswered(q, start) {
    var led = counterOutRead();
    var me = /** @type {any} */ (null);
    led.e.forEach(function (/** @type {any} */ x) { if (x.q === q) me = x; });
    if (!me) return;
    var s = Number(start);
    if (!Number.isSafeInteger(s) || s < 0) return;
    if (me.s === null) me.s = s;
    var k = me.k;
    if (counterOutFloor[k] === undefined || s < counterOutFloor[k]) counterOutFloor[k] = s;
    led.e.forEach(function (x) {
      if (x === me || x.s !== null || (x.lt !== undefined && x.lt !== null)) return;
      var before = x.ss !== COUNTER_OUT_SESSION || (x.done && x.q < q);
      if (!before) return;
      if (x.k === k) { x.lt = s; return; }
      if (x.k === '' && x.m === me.m && (!x.u || !me.u || x.u === me.u)) { x.k = k; x.lt = s; }
    });
    counterOutWrite(led, 'later');
  }
  // the phone did not answer range `q`: it may have moved the counter all the same, and the range stays until an answer after it
  function counterOutFailed(q) {
    var led = counterOutRead();
    led.e.forEach(function (x) { if (x.q === q) x.done = true; });
    counterOutWrite(led, 'later');
  }
  /* The ranges of `kind` the wallet reported reserved (`r`, { keysetId, start, count }): named so in the ledger. Answers the counters
   * named, for a claim's room (`runClaim`). */
  function counterOutLabel(r, kind) {
    if (!r || COUNTER_KINDS.indexOf(kind) < 0) return 0;
    var k = String(r.keysetId || '').toLowerCase(), s = Number(r.start), n = 0;
    var led = counterOutRead();
    /* A kind once named stays (a claim's watch sees every reservation on its wallet, a heal's among them), but a heal's own naming wins:
     * a heal named a till's would escape the heal cap (review of b30/card-money-fix3, L2). A heal's is written at once, so a kill does
     * not lose it (L3); the others with the next write. */
    led.e.forEach(function (x) {
      if (x.k !== k || x.s !== s || x.ss !== COUNTER_OUT_SESSION || x.kind === kind) return;
      if (x.kind !== 'ordinary' && kind !== 'heal') return;
      x.kind = kind;
      n += x.n;
    });
    if (n) counterOutWrite(led, kind === 'heal' ? false : 'later');
    return n;
  }
  /* Outputs this phone made from its own seed at `counter` on `keysetId`, kept by blinded message for the mint's answer. */
  function counterOutSeen(outs, keysetId, counter) {
    var k = String(keysetId || '').toLowerCase();
    (outs || []).forEach(function (o, i) {
      var b = '';
      try { b = String((o && o.blindedMessage && o.blindedMessage.B_) || '').toLowerCase(); } catch (e) { b = ''; }
      if (!b || !k) return;
      counterOfOutput.delete(b);
      counterOfOutput.set(b, { k: k, c: Number(counter) + i });
    });
    while (counterOfOutput.size > COUNTER_OF_OUTPUT_MOST) counterOfOutput.delete(counterOfOutput.keys().next().value);
  }
  /* The mint at `mint` answered `name` (swap, mint, mintBatch, melt, restore) with `res`, for the request `args`: the highest counter of
   * this phone's own it signed, per keyset, is a landing there (`counterOutLanded`). A melt signs the first of its blank outputs, as many
   * as its change; a restore names the outputs it holds signatures for. */
  function counterOutSigned(mint, name, args, res) {
    /* A refusal or a failure proves nothing about which counters the mint signed: the same outputs may be signed by another copy of the
     * request still out (a card swap's hedged second asking, `cardSwapHedged`, refused "pending" or "already signed" before the first
     * copy's answer lands). Forgotten here, that answer found no counter, and its range stayed reserved and not signed until a later
     * landing on the keyset. Only an answer with signatures, or a restore, clears an output (`counterOfOutput` keeps the newest
     * COUNTER_OF_OUTPUT_MOST). */
    if (!res) return;
    var signed = [];
    if (name === 'restore') {
      signed = (res && Array.isArray(res.outputs)) ? res.outputs : [];
    } else {
      var payload = name === 'swap' ? args[0] : args[1];
      var outs = (payload && Array.isArray(payload.outputs)) ? payload.outputs : [];
      var n = name === 'melt' ? ((res && Array.isArray(res.change)) ? res.change.length : 0)
                              : ((res && Array.isArray(res.signatures)) ? res.signatures.length : 0);
      signed = outs.slice(0, n);
      // (the rest of them, signed or refused, are no longer waited for)
      outs.slice(n).forEach(function (o) { var b = String((o && o.B_) || '').toLowerCase(); if (b) counterOfOutput.delete(b); });
    }
    var top = /** @type {Object<string, number>} */ ({});
    signed.forEach(function (o) {
      var b = String((o && o.B_) || '').toLowerCase();
      var at = b ? counterOfOutput.get(b) : null;
      if (!at) return;
      counterOfOutput.delete(b);
      if (top[at.k] === undefined || at.c > top[at.k]) top[at.k] = at.c;
    });
    if (Object.keys(top).length) counterOutLanded(top, mint);
  }
  /* Counters signed at last, the highest per keyset (`top`): every range of that keyset that ends at or before it is off the ledger, and
   * one it cuts keeps its part after. A range with no start goes where it is placed before it (`lt`), or where it is another session's
   * and the counter signed is one this session reserved (`counterOutFloor`). Only at the mint that signed: another mint listing the same
   * keyset id (it is public, and a phone's counters for it are one sequence) signing there says nothing of what this one holds. */
  /* (and the highest counter this mint has signed on each slot, `land`: ranges another mint reserved on the slot before it are no run
   * here, `counterOutRun`) */
  function counterOutLanded(top, mint) {
    var led = counterOutRead(), changed = false, at = canonicalMint(String(mint || ''));
    if (!led.land || typeof led.land !== 'object') led.land = {};
    Object.keys(top).forEach(function (k) {
      var sl = counterSlot(k), key = at + '|' + sl;
      if (sl && !(Number(led.land[key]) >= top[k])) { led.land[key] = top[k]; changed = true; }
    });
    led.e = led.e.filter(function (x) {
      var L = top[x.k];
      if (L === undefined || x.m !== at) return true;
      if (x.s !== null) {
        if (x.s + x.n - 1 <= L) { changed = true; return false; }
        if (x.s <= L) { x.n -= (L - x.s + 1); x.s = L + 1; changed = true; }
        return true;
      }
      if (x.lt !== undefined && x.lt !== null && x.lt <= L + 1) { changed = true; return false; }
      if (x.ss !== COUNTER_OUT_SESSION && counterOutFloor[x.k] !== undefined && L >= counterOutFloor[x.k]) { changed = true; return false; }
      return true;
    });
    if (changed) counterOutWrite(led, false);
  }
  // the counters of `kind` reserved at `mint` in `unit` and not signed since: what a heal the mint turned down left (`_requestHeal`)
  function counterOutOfKind(mint, unit, kind) {
    var m = canonicalMint(String(mint || '')), u = unitOf(unit) || 'sat', n = 0;
    counterOutRead().e.forEach(function (x) { if (x.m === m && x.kind === kind && (!x.u || x.u === u)) n += x.n; });
    return n;
  }
  /* The run at `mint` in `unit`: per counter slot (`counterSlot`: a 00 keyset's index, a 01 keyset's id, one sequence of the phone's
   * counters), the counters reserved after the last one this mint signed there, and the longest of them. A restore walks a slot's
   * counters at this mint, and counters reserved on it at another address, or for another mint listing the same keyset id or index,
   * are empty here too: they count, unless this mint has signed past them (`land`, review of b30/card-money-fix3, M3). Ranges of a
   * keyset this phone knows in another unit are not this unit's slots; one whose unit is not known is counted in every unit (high,
   * never low). A keyset the mint lists as no longer active signs nothing more there: left out while it is so listed, and counted
   * again should the mint list it active again (M1; L1). */
  function counterOutRun(mint, unit) {
    var m = canonicalMint(String(mint || '')), u = unitOf(unit) || 'sat';
    var led = counterOutRead();
    var setsOf = /** @type {Object<string, any>} */ ({});
    var sets = function (at) {
      if (!(at in setsOf)) { try { setsOf[at] = keysetsOf(at); } catch (e) { setsOf[at] = null; } }
      return setsOf[at];
    };
    var retired = function (at, k) { var ss = sets(at); return !!(ss && ss[k] && ss[k].active === false); };
    var slots = /** @type {Object<string, boolean>} */ ({});
    var here = sets(m);
    if (here) Object.keys(here).forEach(function (k) { if (here[k].unit === u && here[k].active !== false && counterSlot(k)) slots[counterSlot(k)] = true; });
    led.e.forEach(function (x) {
      if (x.m !== m || !x.k || !counterSlot(x.k)) return;
      var xu = x.u || counterOutUnit(m, x.k);
      if ((!xu || xu === u) && !retired(m, x.k)) slots[counterSlot(x.k)] = true;
    });
    var land = (led.land && typeof led.land === 'object') ? led.land : {};
    var per = /** @type {Object<string, number>} */ ({}), carried = 0;
    led.e.forEach(function (x) {
      if (!x.k) { if (x.m === m && (!x.u || x.u === u)) carried += x.n; return; }
      var sl = counterSlot(x.k);
      if (!sl || !slots[sl] || retired(x.m, x.k)) return;
      if (x.m === m) {
        var xu = x.u || counterOutUnit(m, x.k);
        if (xu && xu !== u) return;
      } else {
        var L = Number(land[m + '|' + sl]);
        if (x.s !== null && isFinite(L) && x.s + x.n - 1 <= L) return;
      }
      per[sl] = (per[sl] || 0) + x.n;
    });
    var most = 0;
    Object.keys(per).forEach(function (k) { if (per[k] > most) most = per[k]; });
    // (a count from before with no keyset yet lies on the slot that unit is signed in: added to the longest)
    return most + carried;
  }

  /* The phone's counters, as a wallet at `url` reserves them: the same store (`sharedCounters`), with each slot's first
   * mint written down as outputs are reserved on it. `newWallet` hands this to every wallet built on the shared one;
   * one per mint, so every wallet object at a mint shares the same source object, as they shared `sharedCounters`. */
  var countersByMint = /** @type {Object<string, any>} */ ({});
  function countersAt(url) {
    var at = canonicalMint(String(url || ''));
    if (countersByMint[at]) return countersByMint[at];
    return (countersByMint[at] = {
      /* Every reservation is written in the ledger of counters reserved and not yet signed before the phone is asked to move the
       * counter (`counterOutBegin`); a ledger the store will not take refuses it, and nothing moves. */
      reserve: function (id, n) {
        var q = 0;
        if (n > 0) { try { q = counterOutBegin(at, id, n, null); } catch (e) { return Promise.reject(unsentFromPhone(e)); } }
        return sharedCounters.reserve(id, n).then(function (r) {
          if (q) { try { counterOutAnswered(q, r && r.start); } catch (eA) {} }
          if (n > 0) noteKeysetHome(id, at);
          return r;
        }, function (e) { if (q) { try { counterOutFailed(q); } catch (eF) {} } throw e; });
      },
      reserveAt: function (id, start, n) {
        var q = 0;
        if (n > 0) { try { q = counterOutBegin(at, id, n, start); } catch (e) { return Promise.reject(unsentFromPhone(e)); } }
        return sharedCounters.reserveAt(id, start, n).then(function (r) {
          if (q) { try { counterOutAnswered(q, r && r.start); } catch (eA) {} }
          if (n > 0) noteKeysetHome(id, at);
          return r;
        }, function (e) { if (q) { try { counterOutFailed(q); } catch (eF) {} } throw e; });
      },
      advanceToAtLeast: function (id, to) { return sharedCounters.advanceToAtLeast(id, to); },
      setNext: function (id, next) { return sharedCounters.setNext(id, next); },
      snapshot: function () { return sharedCounters.snapshot(); },
    });
  }

  /* Every slot's home, as far as this phone can tell: { slot: { id, mints } }, the keyset (its id, which its public keys
   * make) and the mints it is walked at. What `noteKeysetHome` wrote comes first; then the mints whose piles hold pieces
   * of the slot, or whose audit trail shows outputs or inputs on it. The same keyset at two addresses the phone holds
   * pieces at is one home, walked at both (one mint under two addresses). Pieces of a different keyset on the slot are
   * not this home's. A slot with no record and pieces of two keysets on it is nobody's: skipping it anywhere could leave
   * money a restore does not find, so it is walked as before. */
  function keysetHomesKnown() {
    var saved = keysetHomesSaved();
    var seen = /** @type {Object<string, Object<string, Object<string, boolean>>>} */ ({});   // slot -> id -> mints
    var see = function (keysetId, url) {
      var id = String(keysetId || '').toLowerCase();
      var slot = counterSlot(id), at = canonicalMint(String(url || ''));
      if (!slot || !at) return;
      ((seen[slot] = seen[slot] || {})[id] = seen[slot][id] || {})[at] = true;
    };
    try {
      piles().forEach(function (p) {
        (load(p.key, []) || []).forEach(function (x) { if (x && x.id) see(x.id, p.mint); });
      });
    } catch (e) {}
    try {
      (load(K.audit, []) || []).forEach(function (a) {
        if (!a || typeof a.mint !== 'string') return;
        (a.inputs || []).concat(a.outputs || []).forEach(function (x) { if (x && x.id) see(x.id, a.mint); });
      });
    } catch (e) {}
    var out = /** @type {Object<string, {id: string, mints: Array<string>}>} */ ({});
    Object.keys(saved).forEach(function (slot) {
      var h = saved[slot];
      var mints = [h.mint];
      Object.keys((seen[slot] || {})[h.id] || {}).forEach(function (m) { if (mints.indexOf(m) < 0) mints.push(m); });
      out[slot] = { id: h.id, mints: mints };
    });
    Object.keys(seen).forEach(function (slot) {
      if (out[slot]) return;
      var ids = Object.keys(seen[slot]);
      if (ids.length !== 1) return;
      out[slot] = { id: ids[0], mints: Object.keys(seen[slot][ids[0]]) };
    });
    return out;
  }

  /* Whether a walk at `url` may ask for this keyset: its slot has no home, or `url` is one of the home's mints, or an
   * address the home's mint names as its own (NUT-06 `urls`) in the info this phone keeps of it (review N5: an honest
   * mint moved). Never the scanned mint's word about itself: anyone can write the victim's address there (review T1). */
  function keysetWalkedAt(keysetId, url, homes) {
    var slot = counterSlot(keysetId), home = slot ? homes[slot] : null;
    if (!home) return true;
    var here = canonicalMint(String(url || ''));
    if (home.mints.indexOf(here) >= 0) return true;
    return home.mints.some(function (m) {
      var kept = mintCacheFor(m);
      var urls = (kept && kept.info && Array.isArray(kept.info.urls)) ? kept.info.urls : [];
      return urls.some(function (u) { return typeof u === 'string' && canonicalMint(u) === here; });
    });
  }

  /* ---- pieces set aside by a restore --------------------------------------
   *
   * A mint that says it proves its signatures (NUT-12) answered a restore with pieces that carry no proof. Made up, or
   * an honest mint's older signatures from before it kept proofs: nobody can tell from here. So they are neither filed
   * as balance (a mint's made-up answers filed 32,768,000 sats: hostile mint M6, the keeper's decision A) nor dropped
   * (1,000 of an honest 1,300 were lost: review R1). Kept here, by mint and unit, each piece once, for the person to act
   * on later; nothing swaps them. */
  function setAsideRows() {
    var all = load(K.unprovedAside, []);
    return Array.isArray(all) ? all.filter(function (r) { return r && typeof r.mint === 'string' && Array.isArray(r.proofs); }) : [];
  }

  /* How much is kept aside: at most this many pieces at one mint in one unit, and this many characters at one mint, so
   * one mint's answers never take another's room (review T4). A mint answering every output of a restore with no proof
   * filled 2.82 MB from three keysets (review N4). The largest pieces are kept first; what does not fit is left at the
   * mint, where a later restore finds it again. */
  var ASIDE_PER_MINT = 200, ASIDE_MOST_CHARS = 100000;

  /* Keeps these pieces aside at `url` in `unit`: { added, left } in that unit, what was kept and what did not fit. A
   * piece already in a pile, or already aside, is not kept again. Written without the store's money reserve (`save`):
   * a refused write keeps nothing and says so, and never throws. */
  function setAsideKeep(url, unit, list) {
    var at = canonicalMint(String(url || '')), u = unitOf(unit) || 'sat';
    var none = { added: 0, left: 0 };
    if (!at || !Array.isArray(list) || !list.length) return none;
    var rows = setAsideRows();
    var had = {};
    rows.forEach(function (r) { r.proofs.forEach(function (p) { if (p && p.secret) had[p.secret] = 1; }); });
    everyHeldProof().forEach(function (p) { if (p && p.secret) had[p.secret] = 1; });
    var fresh = list.filter(function (p) { return p && p.secret && !had[p.secret] && (had[p.secret] = 1); });
    if (!fresh.length) return none;
    fresh.sort(function (a, b) { return satsOf(b.amount) - satsOf(a.amount); });
    var row = rows.filter(function (r) { return r.mint === at && (unitOf(r.unit) || 'sat') === u; })[0];
    if (!row) { row = { mint: at, unit: u, proofs: [], at: Date.now() }; rows.push(row); }
    var room = Math.max(0, ASIDE_PER_MINT - row.proofs.length);
    var size = rows.filter(function (r) { return r.mint === at; }).reduce(function (n, r) { return n + JSON.stringify(r).length; }, 0);
    var kept = [];
    fresh.forEach(function (p) {
      if (kept.length >= room) return;
      var more = JSON.stringify(p).length + 1;
      if (size + more > ASIDE_MOST_CHARS) return;
      size += more;
      kept.push(p);
    });
    var left = sumProofs(fresh) - sumProofs(kept);
    if (left > 0) console.warn('[foxy] set aside: ' + (fresh.length - kept.length) + ' piece(s) at ' + hostOf(at) + ' did not fit; left at the mint');
    if (!kept.length) return { added: 0, left: left };
    row.proofs = row.proofs.concat(kept);
    if (!save(K.unprovedAside, rows)) {
      console.warn('[foxy] set aside: the store refused the write; nothing was kept aside at ' + hostOf(at));
      return { added: 0, left: sumProofs(fresh) };
    }
    return { added: sumProofs(kept), left: left };
  }

  /* Let go of what is kept aside: at `mint`, or everything. The pieces stay at their mint, where a restore finds them
   * again. Answers how many pieces went. */
  function setAsideClear(mint) {
    var at = mint ? canonicalMint(String(mint)) : '';
    var rows = setAsideRows();
    var keep = at ? rows.filter(function (r) { return r.mint !== at; }) : [];
    var gone = 0;
    rows.forEach(function (r) { if (keep.indexOf(r) < 0) gone += r.proofs.length; });
    if (!gone) return 0;
    if (keep.length) save(K.unprovedAside, keep); else { try { FoxyStore.removeItem(K.unprovedAside); } catch (e) {} }
    return gone;
  }

  /* ---- where a restore's walk really ended -------------------------------
   *
   * A counter moves at most 900 past the last proved signature where nothing shows a keyset is the mint's own (13-restore
   * `finish`, review T2). An honest mint that proves nothing then signed past the counter, and its next request was
   * refused "already signed". So the walk's real end is kept, per mint and slot, and the first such refusal at that
   * same mint jumps the counter there (`walkEndJump`), once. Never where another mint this phone knows lists the slot:
   * a mint copying another's keyset would push the other's counter. At most WALK_ENDS_MOST, newest kept. */
  var WALK_ENDS_MOST = 200;
  function walkEndKeep(url, keysetId, end, counter, proved) {
    var at = canonicalMint(String(url || '')), slot = counterSlot(keysetId);
    // only a walk that proved the keyset is this mint's own (review W1)
    if (!at || !slot || !proved || !(end > counter)) return;
    var all = load(K.walkEnds, {});
    if (!all || typeof all !== 'object' || Array.isArray(all)) all = {};
    var key = at + '|' + slot;
    var had = all[key];
    if (had && Number(had.end) >= end) return;
    all[key] = { end: end, id: String(keysetId).toLowerCase(), at: Date.now(), proved: true };
    var keys = Object.keys(all);
    if (keys.length > WALK_ENDS_MOST) {
      keys.sort(function (a, b) { return (Number(all[a].at) || 0) - (Number(all[b].at) || 0); })
        .slice(0, keys.length - WALK_ENDS_MOST).forEach(function (k) { delete all[k]; });
    }
    save(K.walkEnds, all);
  }

  /* Another mint this phone knows lists this slot: in its homes, or in the keysets it keeps (K.mintCache). */
  function slotElsewhere(slot, at) {
    var home = keysetHomesKnown()[slot];
    if (home && home.mints.some(function (m) { return m !== at; })) return true;
    try {
      var cache = load(K.mintCache, {}) || {};
      return Object.keys(cache).some(function (m) {
        if (canonicalMint(m) === at) return false;
        var ks = (cache[m] && cache[m].keys && cache[m].keys.keysets) || [];
        return ks.some(function (k) { return k && counterSlot(k.id) === slot; });
      });
    } catch (e) { return false; }
  }

  /* On "already signed" at the mint `w` is on: the counter of its keyset moved toward where a restore's walk there
   * really ended, at most WALK_END_STEP at a time, one step a refusal, while the mint keeps refusing. Only walks that
   * proved the keyset is the mint's own are kept (`walkEndKeep`): a mint copying another's keyset answered made-up
   * signatures, then one free refusal pushed the other mint's counter to 20,003 (review W1). Resolves true when it
   * moved. The record goes once the counter is there. */
  var WALK_END_STEP = 900;
  function walkEndJump(w) {
    var at = '', id = '';
    try { at = canonicalMint(mintOf(w)); id = String(w.keysetId || '').toLowerCase(); } catch (e) { return Promise.resolve(false); }
    var slot = counterSlot(id);
    if (!at || !slot) return Promise.resolve(false);
    var all = load(K.walkEnds, {});
    var rec = all && typeof all === 'object' ? all[at + '|' + slot] : null;
    if (!rec || !(Number(rec.end) > 0) || !rec.proved) return Promise.resolve(false);
    if (slotElsewhere(slot, at)) { delete all[at + '|' + slot]; save(K.walkEnds, all); return Promise.resolve(false); }
    var end = Number(rec.end);
    return nativeSnapshot().then(function (now) {
      var here = Number(now[id]) || 0;
      if (here >= end) { delete all[at + '|' + slot]; save(K.walkEnds, all); return false; }
      var to = Math.min(end, here + WALK_END_STEP);
      console.warn('[foxy] ' + hostOf(at) + ' has signed these before: the counter for ' + id + ' steps to ' + to + ' toward where the restore found its last signature, ' + end);
      return nativeAdvanceServed(id, to).then(function () { return true; });
    }, function () { return false; });
  }

  /* What each scan saw, by the seed it scanned (a candidate's words, or this wallet's seed in this epoch): its done rows'
   * counters and set-aside pieces. A restore adopts the rows the person keeps; the counters and pieces of every row the
   * scan saw go with them, so a mint with nothing left keeps its counter and one with only pieces set aside keeps
   * them (review N2, N3). In memory, for as long as a scan's answer can still be adopted. */
  var scansSeen = /** @type {Object<string, Object<string, any>>} */ ({});
  function scanSeenKey(candidate) { return candidate ? 'c:' + candidate : 'own:' + secretEpoch; }
  function scanSeenNote(candidate, row) {
    if (!row || row.state !== 'done' || !row.url) return;
    var k = scanSeenKey(candidate);
    (scansSeen[k] = scansSeen[k] || {})[canonicalMint(String(row.url))] =
      { url: row.url, host: row.host, state: 'done', counters: row.counters || {}, aside: row.aside || {}, walkEnds: row.walkEnds || {} };
  }
  function scanSeenRows(candidate) {
    var k = scanSeenKey(candidate), all = scansSeen[k] || {};
    return Object.keys(all).map(function (u) { return all[u]; });
  }

  /* A pause before a background check at a mint.
   *
   * On a connect or a return the sweeps asked about every outstanding invoice,
   * held melt and lost swap one straight after another. Each now leaves on its
   * own circuit, but requests that arrive in the same second from different
   * exits still read as one wallet to a mint few people use. A random pause of
   * 1.5 to 5 seconds comes before each (MINT-PRIVACY.md N4). Only in the app:
   * without the phone there is no Tor to spread across, and the tests set
   * `FoxyWallet._sweepPause` to the range they want. Never inside the proof
   * lock, where it would hold up a payment. */
  function sweepPause() {
    var range = FoxyWallet._sweepPause || (bridged() ? [1500, 5000] : [0, 0]);
    var lo = Number(range[0]) || 0, hi = Math.max(lo, Number(range[1]) || 0);
    var ms = lo + Math.floor(Math.random() * (hi - lo + 1));
    return ms > 0 ? new Promise(function (r) { setTimeout(r, ms); }) : Promise.resolve();
  }

  /* Every request handed to the phone for a mint (`nativeRequest`), counted, so a sweep can tell whether it asked anything. */
  var mintAsksLeft = 0;
  /* An invoice's watch (`watch`, PERF-APP-06): asked every second for its first fifteen seconds, and a question that has
   * said nothing asked again beside it on another circuit after 4.5 seconds at least. */
  var POLL_EARLY_MS = 15000;
  var POLL_HEDGE_LEAST_MS = 4500;
  /* Its NUT-17 socket (`pushStart`): tried at most three times a watch, each try at least twenty seconds after the one
   * before, and only from a poll's pass (no clock of its own), so a socket that keeps failing or ending cannot loop. */
  var PUSH_TRIES = 3;
  var PUSH_GAP_MS = 20000;

  /* Whether a mint says it pushes a mint quote's state over NUT-17 (`watch`'s `pushStart`): bolt11 mint quotes, in its info. */
  /* `unit`, when given: listed for that unit (Forge lists its sat quotes, not its usd ones), or for no unit named. */
  function mintPushes(w, unit) {
    try {
      var n = w && w.getMintInfo ? w.getMintInfo().isSupported(17) : null;
      var list = n && n.supported && Array.isArray(n.params) ? n.params : [];
      return list.some(function (e) {
        return e && e.method === 'bolt11' && Array.isArray(e.commands) && e.commands.indexOf('bolt11_mint_quote') >= 0
          && (!unit || !e.unit || e.unit === unit);
      });
    } catch (e) { return false; }
  }

  /* Whether a mint says it pushes a melt quote's state over NUT-17 (`_meltPushWatch`, build 30): bolt11 melt quotes, in
   * its info, for `unit` or for no unit named. */
  function meltPushes(w, unit) {
    try {
      var n = w && w.getMintInfo ? w.getMintInfo().isSupported(17) : null;
      var list = n && n.supported && Array.isArray(n.params) ? n.params : [];
      return list.some(function (e) {
        return e && e.method === 'bolt11' && Array.isArray(e.commands) && e.commands.indexOf('bolt11_melt_quote') >= 0
          && (!unit || !e.unit || e.unit === unit);
      });
    } catch (e) { return false; }
  }

  /* `step`, then a pause only if a request to a mint left while it ran (PERF-APP-06).
   *
   * The pause is there so that requests to a mint from one wallet do not arrive in the same second (MINT-PRIVACY.md N4). A
   * sweep that found nothing to ask sent nothing, and the 1.5 to 5 seconds after it hid nothing: on a wallet with nothing
   * outstanding a connect waited up to fifteen seconds before what comes after the sweeps (`claimUnclaimed`, the till's and
   * the Ecash ID's catch-up). A step that asked anything is still followed by the pause, as before; a request from
   * anything else in the same moment counts as well, which keeps a pause rather than dropping one. */
  function sweepStep(step) {
    return function () {
      var at = mintAsksLeft;
      return Promise.resolve().then(step).then(function (v) {
        return mintAsksLeft === at ? v : sweepPause().then(function () { return v; });
      });
    };
  }

  /* `chain`, then a pause when there is one to take: no pause adds no step. */
  function afterPause(chain) {
    var range = FoxyWallet._sweepPause || (bridged() ? [1500, 5000] : [0, 0]);
    return (Number(range[1]) || 0) > 0 ? chain.then(sweepPause) : chain;
  }

  /* (Build 34) The invoice sweep's questions, side by side (`_sweepQuotesOnce`): the first leaves at once, and each after it a
   * random moment after the one before, never waiting for an answer, at most SWEEP_SIDE_BY_SIDE out at once. On the keeper's
   * phone (2026-12-11) a paid invoice found at a return waited 2.4 s for the pause before the walk's first question, and its
   * RECEIVED waited 9.2 s more for the walk's other questions, one after another with a pause before each. Each question still
   * leaves on its own circuit, and never two in the same instant: the first few (SWEEP_FIRST_FEW) 20 to 80 ms apart, so a paid
   * invoice behind three unpaid ones is asked within a quarter of a second, the rest 0.1 to 0.3 s apart (MINT-PRIVACY.md N4, the
   * keeper's decision of 2026-12-11). The suites' `_sweepApart` (and `_sweepApartFirst`), else their `_sweepPause`, else the
   * phone's ranges; nothing without the phone. */
  var SWEEP_APART = [100, 300];
  var SWEEP_APART_FIRST = [20, 80];
  var SWEEP_FIRST_FEW = 4;
  var SWEEP_SIDE_BY_SIDE = 4;
  function sweepApart(early) {
    var range = (early && FoxyWallet._sweepApartFirst) || FoxyWallet._sweepApart || FoxyWallet._sweepPause
      || (bridged() ? (early ? SWEEP_APART_FIRST : SWEEP_APART) : [0, 0]);
    var lo = Number(range[0]) || 0, hi = Math.max(lo, Number(range[1]) || 0);
    var ms = lo + Math.floor(Math.random() * (hi - lo + 1));
    return ms > 0 ? new Promise(function (r) { setTimeout(r, ms); }) : Promise.resolve();
  }
  /* `jobs` (functions, each one question and what follows it) run `SWEEP_SIDE_BY_SIDE` at a time, in their order, the first at once
   * and each start `sweepApart` after the one before. Resolves when all are done; a job that fails fails the run, as a chain did.
   *
   * `mint`, when given: while it says "too many" (a 429, `mintBusy`, review L2 of b34/receive-speed), no question starts beside
   * another: each waits for the one before to be answered and then the old pause (`sweepPause`, 1.5 to 5 s), as the walk went
   * before Build 34. Side by side again once the mint's minute of "too many" is over. */
  function sideBySide(jobs, mint) {
    var next = 0, starts = 0, gate = /** @type {!Promise<*>} */ (Promise.resolve()), busySaid = false;
    var out = /** @type {!Array<!Promise<*>>} */ ([]);
    var busyNow = function () { return !!mint && mintBusy(mint); };
    var noop = function () {};
    // every question out answered (or failed)
    var idle = function () { return Promise.all(out.map(function (p) { return p.then(noop, noop); })); };
    // while the mint says "too many": the questions out answered, then the old pause; looked at again after it
    var easy = function () {
      if (!busyNow()) return null;
      if (!busySaid) {
        busySaid = true;
        console.log('[foxy] the mint says too many: the rest of its invoices are asked one at a time, a pause apart');
      }
      return idle().then(sweepPause);
    };
    var sweepLane = function () {
      var go = gate.then(function () {
        if (next >= jobs.length) return false;
        var n = starts++;
        return Promise.resolve(n === 0 ? null : busyNow() ? null : sweepApart(n < SWEEP_FIRST_FEW))
          .then(function () { return n === 0 ? null : easy(); })
          .then(function () { return next < jobs.length; });
      });
      gate = go;
      var run = go.then(function (ok) {
        if (!ok) return false;
        var job = jobs[next++];
        var asked = Promise.resolve().then(job);
        out.push(asked);
        var gone = function () { var k = out.indexOf(asked); if (k >= 0) out.splice(k, 1); };
        asked.then(gone, gone);
        return asked.then(function () { return true; });
      });
      return run.then(function (more) { return more ? sweepLane() : null; });
    };
    var lanes = [];
    for (var i = 0; i < Math.min(SWEEP_SIDE_BY_SIDE, jobs.length); i++) lanes.push(sweepLane());
    return Promise.all(lanes);
  }

  /* Are the keys this wallet was given the ones everyone gets?
   *
   * A mint could publish a keyset to one visitor only and then recognise that
   * wallet's ecash wherever it turned up. The DLEQ check proves a signature
   * matches the keys the mint published to this wallet; it cannot say whether
   * anyone else was shown them. So, some time after a connect, the mint's
   * keyset list is asked for again on a circuit nothing else uses, a request
   * the mint cannot tie to this wallet. Keyset ids are derived from the keys
   * (cashu-ts drops keys that do not match their id), so an id the wallet holds
   * that is missing from that list is a keyset shown to this wallet alone. A
   * miss is asked once more, later, on another circuit, before it is reported
   * through onMintTrouble. Once a session per mint; only in the app
   * (MINT-PRIVACY.md C10). Tests set `FoxyWallet._keysetCheckDelay`. */
  var keysetsChecked = Object.create(null);

  /* A keyset list as { id, unit, active, fee } rows: the wallet's own (cashu-ts Keyset objects, every unit) or a
   * /v1/keysets answer. Blind-auth keysets are not money and are left out. */
  function keysetFacts(list) {
    var rows = Array.isArray(list) ? list : Object.values(list || {});
    return rows.map(function (k) {
      if (!k || !k.id) return null;
      var active = typeof k.isActive === 'boolean' ? k.isActive : !!k.active;
      var fee = k.fee !== undefined && typeof k.fee !== 'object' ? k.fee : k.input_fee_ppk;
      return { id: String(k.id), unit: unitOf(k.unit) || String(k.unit || ''), active: active, fee: Number(fee) || 0 };
    }).filter(function (k) { return k && k.unit !== 'auth'; });
  }

  /* What a second, independent keyset list says against the one this wallet was given: ids it does not show
   * (`unseen`), a unit whose active keyset is not the same, or a keyset whose fee is not (`differ`: red team
   * 2026-11-12 hostile mint M4, a mint listing every keyset to all and marking a different one active per visitor),
   * and a unit with more than one active keyset, in either list, which lets a mint hand each wallet its own (`many`). */
  function keysetsAgainst(mine, theirs) {
    var byId = {};
    theirs.forEach(function (k) { byId[k.id] = k; });
    var unseen = mine.filter(function (k) { return !byId[k.id]; }).map(function (k) { return k.id; });
    var differ = [], many = [];
    var units = {};
    mine.forEach(function (k) { units[k.unit] = true; });
    Object.keys(units).forEach(function (unit) {
      var a = mine.filter(function (k) { return k.unit === unit && k.active; }).map(function (k) { return k.id; }).sort();
      var b = theirs.filter(function (k) { return k.unit === unit && k.active; }).map(function (k) { return k.id; }).sort();
      if (a.join(' ') !== b.join(' ')) differ.push(unit + ': active ' + (a.join(',') || 'none') + ' here, ' + (b.join(',') || 'none') + ' elsewhere');
      if (a.length > 1 || b.length > 1) many.push(unit);
    });
    mine.forEach(function (k) {
      var t = byId[k.id];
      if (t && t.fee !== k.fee) differ.push(k.id + ': fee ' + k.fee + ' here, ' + t.fee + ' elsewhere');
    });
    return { unseen: unseen, differ: differ, many: many };
  }

  function checkKeysetsElsewhere(u, w, tries) {
    if (!bridged() || !w || keysetsChecked[u]) return;
    var mine = [];
    try { mine = keysetFacts(w.keyChain && w.keyChain.keysets); } catch (e) {}
    if (!mine.length) return;
    keysetsChecked[u] = true;
    var range = FoxyWallet._keysetCheckDelay || [30000, 120000];
    var lo = Number(range[0]) || 0, hi = Math.max(lo, Number(range[1]) || 0);
    /* Half a minute to two minutes is long enough for Tor to drop inside it —
     * a phone changing network — and the pass that found the gate shut used to
     * put the flag back and stop there, with nothing calling this again until
     * the next connect: the check that catches a mint handing this wallet a
     * keyset of its own quietly never ran for the session. It waits again
     * instead, up to eight times. The on-chain watcher stopped the same way. */
    askLater(0);

    function askLater(waits) {
      setTimeout(function () {
        if (!routeOpen()) {
          if (waits < 8) { askLater(waits + 1); return; }
          keysetsChecked[u] = false;
          return;
        }
        /* Asked of the mint itself, never of what Foxy remembers: the whole
         * point is a second, independent answer (nativeRequest, foxyFresh). */
        FoxyWallet.nativeRequest({ endpoint: String(u).replace(/\/+$/, '') + '/v1/keysets', method: 'GET',
                                   foxyCircuit: newCircuitLabel(), foxyFresh: true })
          .then(function (j) {
            var seen = keysetsAgainst(mine, keysetFacts((j && j.keysets) || []));
            if (!seen.unseen.length && !seen.differ.length && !seen.many.length) return;
            // a keyset rotated between the two asks is not a mark: asked once more, later, on another circuit, whatever was seen
            if (tries < 1) {
              keysetsChecked[u] = false;
              checkKeysetsElsewhere(u, w, tries + 1);
              return;
            }
            var said = { mint: hostOf(u) };
            if (seen.unseen.length) {
              console.warn('[foxy] ' + hostOf(u) + ' gave this wallet ' + seen.unseen.length +
                ' keyset(s) its list elsewhere does not show');
              said.keysetsUnseen = seen.unseen.length;
            } else if (seen.differ.length) {
              console.warn('[foxy] ' + hostOf(u) + ' told this wallet otherwise than its list elsewhere: ' + seen.differ.join('; '));
              said.keysetsDiffer = seen.differ.length;
            } else {
              console.warn('[foxy] ' + hostOf(u) + ' has more than one active keyset for ' + seen.many.join(', '));
              said.keysetsMany = seen.many.length;
            }
            if (typeof FoxyWallet._onMintTrouble === 'function') {
              try { FoxyWallet._onMintTrouble(said); } catch (x) {}
            }
          }, function () { keysetsChecked[u] = false; });
      }, lo + Math.floor(Math.random() * (hi - lo + 1)));
    }
  }

  /* The connected wallet for work that asks the mint nothing.
   *
   * `need()` below asserts the route and puts the wallet on a fresh Tor
   * circuit, because nearly every caller is about to make a request. A caller
   * that only reads what is already cached — the fee on a set of pieces,
   * whether the pile can make an amount exactly — needs neither, and asserting
   * there is what refused an exact-change send that never touches the network:
   * the whole reason a payer with no signal could not pay anybody.
   *
   * No circuit label either, because a view that never sends a request has
   * nothing to label. Anything that might send one must use `need()`, and a
   * caller that starts local and then decides to ask the mint must re-acquire
   * through it — `sendToken` does exactly that in its swap branch. */
  function needLocal() {
    // a mint switched to with no keysets on file: there is nothing to work with until they come (`mintPending`)
    var pend = mintPendingNow();
    if (pend && pend.noKeys) throw mintPendingRefusal(pend);
    if (!wallet) throw new Error('No mint connected yet. Call FoxyWallet.connect() first.');
    return wallet;
  }

  /* The connected wallet, on a Tor circuit of its own for the job asking. */
  /* Not while a mint switched to has still to answer (`mintPending`): the wallet in hand was built from keysets on
   * file, and what it would ask is refused in the words for that, as it would be offline in its own. */
  function need() {
    assertRoute();
    var pend = mintPendingNow();
    if (pend) throw mintPendingRefusal(pend);
    if (!wallet) throw new Error('No mint connected yet. Call FoxyWallet.connect() first.');
    return onCircuit(wallet);
  }

  /* One circuit kept ready for whatever the person does next.
   *
   * Every job leaves on a circuit of its own, and a circuit takes a second or
   * three to build after Foxy comes to the front. Now and then one goes
   * nowhere at all: the request sits on it until its clock runs out, while
   * the mint is answering the phone beside it. A swap sat on such a circuit
   * for 56 seconds in front of two people holding their phones together.
   *
   * So one circuit is opened ahead of time, by asking the mint something it
   * tells anybody (its keysets), and kept only once the mint has answered on
   * it. The next job a person is waiting for takes it: an invoice, a fee
   * quote, a payment, a token. That job starts on a road that has just been
   * shown to reach the mint, and another is opened behind it.
   *
   * It is still one circuit to a job. The spare is handed out once and is
   * then that job's alone; what the mint sees on it is a question about its
   * keysets followed by the job, which is what a job's first connect looks
   * like anyway. Work nobody is waiting on (sweeps, checks, top-ups) does not
   * take it. It is let go after five minutes, when Tor would be retiring the
   * circuit, when the mint changes, and when Foxy has been away.
   *
   * When the route comes back to a connected wallet it is opened at once,
   * not a moment later (11-routing.js), because the first thing a person
   * does then (a fee quote, a payment, a card's payment kept with no route)
   * used to leave on a circuit Tor had not begun: on a phone's cellular
   * return the route opened at 4.6 s and the fee quote, handed over a second
   * later on a circuit of its own, took five more. Now it takes the one
   * already under way, and the phone keeps the connection the spare made to
   * the mint for it. The rule is unchanged: one spare to one job, at the
   * mint it was opened for. */
  var spare = /** @type {?{ label: string, mint: string, at: number }} */ (null);
  var sparing = /** @type {?Promise<boolean>} */ (null);
  var SPARE_FOR_MS = 5 * 60 * 1000;
  // (a suite's shorter life for the circuits kept ready, `_spareForMs`; the phone's is SPARE_FOR_MS)
  function spareFor() { return Number(FoxyWallet._spareForMs) > 0 ? Number(FoxyWallet._spareForMs) : SPARE_FOR_MS; }
  /* The circuit being opened now, before the mint has answered on it: its
   * label, its mint, and whether a job has already taken it (`takeSpare`).
   * `gen` is `spareGen` when it began: one that began before a `dropSpare`
   * is nobody's spare when it lands. */
  var warming = /** @type {?{ label: string, mint: string, gen: number, taken: boolean }} */ (null);
  var spareGen = 0;
  /* The labels a job took from the spare, newest last, and whether the mint
   * had answered on it yet: for the connection diary's line on the first
   * request after the route opens (`noteRequestLeft`). Labels only. `failed`:
   * taken while it was being opened, and then not answered on (`warmSpare`). */
  var spareTaken = /** @type {Array<{ label: string, ready: boolean, failed?: boolean }>} */ ([]);

  function spareReady() {
    return !!(spare && wallet && spare.mint === mintOf(wallet) && Date.now() - spare.at < spareFor());
  }

  /* How many circuits kept ready in a row were let go with no job taking them (expired, dropped on a return or a switch),
   * and the most before the one opened behind a job or on a return waits for a screen to ask (`warmSpareSoon`). Each is a
   * circuit built and a question to the mint for nothing: a phone opened 96 in a session, 60 of them never used
   * (2026-11-28). A job taking one starts the count again. What a screen asks for (`warmRoad`, once a minute a mint), Tor
   * coming up and a card's load open one regardless. */
  var spareUnusedRun = 0, SPARE_UNUSED_MOST = 3, spareCapSaid = false;
  function spareWentUnused() {
    spareUnusedRun += 1;
    if (spareUnusedRun >= SPARE_UNUSED_MOST && !spareCapSaid) {
      spareCapSaid = true;
      console.log('[foxy] ' + spareUnusedRun + ' circuits kept ready in a row went unused; the next is opened when a screen asks for one');
    }
  }

  /* Let go of the one kept, and of the one being opened: what lands of it
   * afterwards is kept by nobody. */
  function dropSpare() {
    if (spare) spareWentUnused();
    spare = null;
    warming = null;
    sparing = null;
    // (and the twin beside it, Build 31: what lands of one being opened is nobody's, by `spareGen`)
    if (twin) spareWentUnused();
    twin = null;
    twinning = null;
    spareGen += 1;
  }

  /* Whether `label` came from the spare: '' when it did not, 'ready' when the
   * mint had answered on it when it was taken, 'opening' when it was still
   * being opened, 'failed' when it was taken being opened and then was not
   * answered on. */
  function spareRode(label) {
    var l = String(label || '');
    if (!l) return '';
    for (var i = spareTaken.length - 1; i >= 0; i--) {
      if (spareTaken[i].label === l) return spareTaken[i].failed ? 'failed' : spareTaken[i].ready ? 'ready' : 'opening';
    }
    return '';
  }

  /* The job that took `label` while it was being opened is told it failed: its entry says so (`spareRode`), the diary says so, and
   * whoever asked to hear (`FoxyWallet._onSpareFailed`, the label) is told. Its requests on that circuit are its own to wait on, as any
   * job's are; the next job is given a circuit of its own (`warmSpareSoon`). */
  function spareFailedForJob(label, why) {
    for (var i = spareTaken.length - 1; i >= 0; i--) {
      if (spareTaken[i].label === label) { spareTaken[i].failed = true; break; }
    }
    console.log('[foxy] the circuit a job took while it was being opened was not answered on (' + why + '); that job goes on on it, and the next is given another');
    if (typeof FoxyWallet._onSpareFailed === 'function') {
      try { FoxyWallet._onSpareFailed(label); } catch (e) { console.warn('[foxy] spare failed watcher:', e && e.message); }
    }
  }

  /* Open one, unless one is ready or on its way. Two tries at most, each on a
   * circuit of its own and given eight seconds: a road that will not carry
   * this is not one to keep. Resolves whether a spare is ready. Silent when
   * it fails; the job that would have used it asks on a fresh circuit, as it
   * always did.
   *
   * One a job has already taken while it was being opened is that job's, so
   * another is opened beside it rather than waited for. The request is
   * marked as the spare's (`foxyWarm`): the phone keeps the connection it
   * made to the mint for the job that takes this circuit (Route.keepWarm),
   * and its diary of a return says when the spare was warmed. */
  /* Not while a crossing has warmed the far mint's circuit for its claim
   * (14-moving-between-mints.js `moveRun`): the phone keeps one warmed
   * connection at a time, and a spare opened at the near mint in the middle of
   * the melt took it from the claim it was opened for. Until the claim is made,
   * a minute at most. */
  var spareHeldUntil = 0, spareHeldOff = false;
  /* Let go (0), one that was held off is opened now, for the job after the
   * claim: the payment made at the far mint. */
  function holdSpare(ms) {
    spareHeldUntil = ms > 0 ? Date.now() + ms : 0;
    if (!(ms > 0) && spareHeldOff) { spareHeldOff = false; warmSpareSoon(); }
  }

  function warmSpare() {
    if (FoxyWallet._spareOff || !wallet || !routeOpen() || !bridged()) return Promise.resolve(false);
    if (Date.now() < spareHeldUntil) { spareHeldOff = true; return Promise.resolve(false); }
    if (spareReady()) return Promise.resolve(true);
    if (sparing && !(warming && warming.taken)) return sparing;
    // one kept and grown old (five minutes) or at another mint: it went unused
    if (spare) spareWentUnused();
    spare = null;
    var at = mintOf(wallet), gen = spareGen;
    var mine = function () { return gen === spareGen && !!wallet && mintOf(wallet) === at && routeOpen(); };
    var tryOne = function (left) {
      var label = newCircuitLabel(), began = Date.now();
      var opening = { label: label, mint: at, gen: gen, taken: false };
      warming = opening;
      var asked = FoxyWallet.nativeRequest({ endpoint: at + '/v1/keysets', method: 'GET',
                                              foxyFresh: true, foxyWarm: true, foxyCircuit: label });
      var clock = new Promise(function (_, no) {
        setTimeout(function () { no(new Error('no answer')); }, FoxyWallet._spareWaitMs || 8000);
      });
      var over = function () { if (warming === opening) warming = null; };
      return Promise.race([asked, clock]).then(function () {
        over();
        // the mint changed, or the route went, or it was let go, while it was being opened
        if (!mine()) return false;
        console.log('[foxy] a circuit to ' + hostOf(at) + ' is ready for what comes next, in '
          + (Date.now() - began) + ' ms' + (opening.taken ? ', and already taken by the job that came while it opened' : ''));
        // taken while it opened: that job's alone, and no spare for the next one yet
        if (opening.taken) return false;
        spare = { label: label, mint: at, at: Date.now() };
        return true;
      }, function (e) {
        over();
        // one a job took is that job's to wait on, and not tried again for it; the job is told
        if (opening.taken) spareFailedForJob(label, (e && e.message) || 'no answer');
        if (left > 0 && mine() && !opening.taken) return tryOne(left - 1);
        if (gen === spareGen) console.log('[foxy] no circuit to ' + hostOf(at) + ' could be made ready ahead of time');
        return false;
      });
    };
    var run = tryOne(1);
    sparing = run;
    var free = function () { if (sparing === run) sparing = null; };
    run.then(free, free);
    return run;
  }

  /* A moment later, so it does not ride on the heels of the job that has just
   * taken the last one. */
  /* `trip`: a real return from the background (`_resumed`), which opens one whatever the count: at most one a trip, and a
   * till that slept between customers has its spare at the next tap (red team of b5/build29-log, M2: the card's swap rides
   * the spare). */
  /* (and never while a call of the wallet holds a card's link: its keysets question would be a mint request in the middle of a tap,
   * against the keeper's rule of 2026-11-21; it waits for the card to be let go, `cardWhenFree`, and is dropped if the card is held for
   * longer than a spare is worth keeping. The coordinator, 2026-12-03, from the printed-code pickup's three taps) */
  function warmSpareSoon(trip) {
    if (FoxyWallet._spareOff) return;
    setTimeout(function () {
      // the last few went unused: the next waits for a screen that will ask the mint something (`warmRoad`)
      if (!trip && spareCapped()) return;
      /* (Build 31) never opened while a card is held: the one taken by a card's payment is replaced once its card is let go
       * (`cardWhenFree`), not 1.5 s into a hold for its change, which asked the mint for its keysets with the card in the field */
      whenNoCard(function () {
        warmSpare();
        // (and the twin, where a card's tap may come, a moment apart: `warmTwinApart`)
        if (raceWanted()) warmTwinApart();
      }, SPARE_FOR_MS);
    }, FoxyWallet._spareAfterMs === undefined ? 1500 : FoxyWallet._spareAfterMs);
  }
  // `fn` now, or once no card is held (`cardWhenFree`); never waited on, and nothing if the card is held past its wait (`ms`,
  // cardWhenFree's own by default)
  function whenNoCard(fn, ms) {
    if (!cardHolding.length) { fn(); return; }
    cardWhenFree(function () { fn(); return null; }, ms).then(null, function () {});
  }
  /* Whether the count holds the next one back: not while a till is open (a keeper's or a cashier's), nor while a card's
   * screen or a receive's amount has asked for the road in the last five minutes (`warmRoad`'s `hold`): there the next
   * tap's swap goes on the spare, and one is always wanted. */
  var spareHoldUntil = 0;
  function spareCapped() {
    if (spareUnusedRun < SPARE_UNUSED_MOST) return false;
    if (Date.now() < spareHoldUntil) return false;
    try { if (tillKeeperNow() || tillCashierNow()) return false; } catch (e) { return false; }
    return true;
  }

  /* ---- (Build 31) the twin, and the road kept open where a card's tap may come ------------------------------------------------
   *
   * A card payment's swap is the mint's round trip the holder waits through, the card held for its change (`cardHoldSwap`): 1.5 to
   * 3 s over Tor, most of it on a circuit that happens to be slow. It goes on the spare (`takeSpare`), and was sent again on a
   * circuit built on the spot only after 1.2 s of silence (`cardSwapHedged`), a circuit that then took 3 to 6 s to build. So a
   * second circuit is kept ready beside the spare at the connected mint, the twin, for one thing only: the same swap sent on it at
   * the same moment, the first answer taken. Opened where a tap may come (`raceWanted`: a till open, or a card's screen or a
   * receive's amount in the last five minutes, `warmRoad`'s `hold`), never while a card is held, handed out once, and let go when
   * the spare would be (`dropSpare`). Its question is the spare's (the mint's keysets, which it tells anybody), and its request is
   * marked as the twin's (`foxyWarm: 'twin'`): the phone keeps that connection beside the spare's (Route's second warm slot). */
  var twin = /** @type {?{ label: string, mint: string, at: number }} */ (null);
  var twinning = /** @type {?Promise<boolean>} */ (null);
  function twinReady() {
    return !!(twin && wallet && twin.mint === mintOf(wallet) && Date.now() - twin.at < spareFor());
  }
  // where a card's tap may come: a till open (a keeper's or a cashier's), or a card's screen or a receive's amount lately (`spareHoldUntil`)
  function raceWanted() {
    if (Date.now() < spareHoldUntil) return true;
    try { return !!(tillKeeperNow() || tillCashierNow()); } catch (e) { return false; }
  }
  function warmTwin() {
    if (FoxyWallet._spareOff || FoxyWallet._raceOff || !wallet || !routeOpen() || !bridged()) return Promise.resolve(false);
    // (never while a card is held: the mint is asked nothing then but that payment's own swap, the keeper's rule of 2026-11-21)
    if (cardHolding.length) return Promise.resolve(false);
    if (Date.now() < spareHeldUntil) return Promise.resolve(false);
    if (twinReady()) return Promise.resolve(true);
    if (twinning) return twinning;
    if (twin) spareWentUnused();
    twin = null;
    var at = mintOf(wallet), gen = spareGen, label = newCircuitLabel(), began = Date.now();
    var asked = FoxyWallet.nativeRequest({ endpoint: at + '/v1/keysets', method: 'GET', foxyFresh: true, foxyWarm: 'twin', foxyCircuit: label });
    var clock = new Promise(function (_, no) { setTimeout(function () { no(new Error('no answer')); }, FoxyWallet._spareWaitMs || 8000); });
    var run = Promise.race([asked, clock]).then(function () {
      if (!(gen === spareGen && !!wallet && mintOf(wallet) === at && routeOpen())) return false;
      twin = { label: label, mint: at, at: Date.now() };
      console.log('[foxy] a second circuit to ' + hostOf(at) + ' is ready for a card payment’s swap, in ' + (Date.now() - began) + ' ms');
      return true;
    }, function () { return false; });
    twinning = run;
    var free = function () { if (twinning === run) twinning = null; };
    run.then(free, free);
    return run;
  }
  /* The twin opened a moment after the spare (300 to 1,500 ms; `_twinApartMs` for a suite), never in the same instant, so the mint
   * cannot pair the two circuits by their keysets questions' timing (review of 29d6c7e8, L1). */
  function warmTwinApart() {
    var ms = FoxyWallet._twinApartMs !== undefined ? Number(FoxyWallet._twinApartMs) || 0 : 300 + Math.floor(Math.random() * 1200);
    setTimeout(function () { whenNoCard(function () { if (raceWanted()) warmTwin(); }); }, ms);
  }
  /* (Build 31, second extension) A twin at another mint, opened as a crossing begins there (`quoteRoad`), for the landing's claim raced at
   * that mint: { label, at } by mint, handed out once, let go after `spareFor()`. Its question is the keysets', as the far road's. */
  var farTwins = /** @type {Object<string, { label: string, at: number }>} */ (Object.create(null));
  function warmFarTwin(at) {
    // (nothing opened ahead for a crossing where its roads are not, `_quoteWarmOff`, as `quoteRoad`)
    if (FoxyWallet._spareOff || FoxyWallet._raceOff || FoxyWallet._quoteWarmOff || !at || !bridged() || !routeOpen()) return;
    var ms = FoxyWallet._twinApartMs !== undefined ? Number(FoxyWallet._twinApartMs) || 0 : 300 + Math.floor(Math.random() * 1200);
    setTimeout(function () {
      var r = farTwins[at];
      if (r && Date.now() - r.at < spareFor()) return;
      var label = newCircuitLabel();
      openRoad(at, label).then(function (okd) { if (okd) farTwins[at] = { label: label, at: Date.now() }; });
    }, ms);
  }
  // the twin for a request to mint `at`: the connected mint's, or one opened there for a crossing
  function twinFor(at) {
    var here = wallet ? mintOf(wallet) : '';
    var t = at && at === here ? takeTwin() : '';
    if (t) return t;
    var r = farTwins[at];
    delete farTwins[at];
    return (r && Date.now() - r.at < spareFor()) ? r.label : '';
  }
  /* The twin's label for a card payment's swap, or '' where none is ready. Handed out once; another is opened behind it. */
  function takeTwin() {
    if (!twinReady()) return '';
    var label = /** @type {{ label: string }} */ (twin).label;
    twin = null;
    spareUnusedRun = 0;
    keepUsed = true;
    warmTwinApart();
    return label;
  }

  /* The keeper of the road: where a tap may come (`raceWanted`), the spare and the twin are opened again before they grow old
   * (KEEP_EVERY_MS, inside SPARE_FOR_MS), so the swap after a quiet spell at a till rides two circuits already built, never one
   * built while the card is held. Its lifetime is written down (timers-that-never-stop):
   *   - it runs only while a tap may come; it ends at the first tick that finds none, and a till's or a card screen's `warmRoad`,
   *     or a return, starts it again (`keepWake`);
   *   - idle, it backs off: every tick with no job having taken either circuit since the one before doubles the wait, up to
   *     KEEP_MOST_MS (past five minutes the next tap's road is built when it is asked for, as before); a job taking one starts it again
   *     at KEEP_EVERY_MS; after KEEP_IDLE_TICKS idle ticks in a row it stops until woken;
   *   - it stops when Foxy is put away (`keepStop`, `_stopAskingAgain`), and a return wakes it (`_resumed`);
   *   - never while a card is held: the tick waits for the card to be let go (`cardWhenFree`), and is planned again from there;
   *   - one timer at a time: a wake while one is armed changes nothing. */
  var KEEP_EVERY_MS = 4 * 60 * 1000, KEEP_MOST_MS = 32 * 60 * 1000, KEEP_IDLE_TICKS = 8;
  var keepT = /** @type {any} */ (null), keepWait = KEEP_EVERY_MS, keepIdle = 0, keepUsed = false, keepAway = false;
  function keepEvery() { return Number(FoxyWallet._keepEveryMs) > 0 ? Number(FoxyWallet._keepEveryMs) : KEEP_EVERY_MS; }
  function keepMost() { return Number(FoxyWallet._keepMostMs) > 0 ? Number(FoxyWallet._keepMostMs) : KEEP_MOST_MS; }
  function keepOn() { return !keepAway && !FoxyWallet._spareOff && !FoxyWallet._raceOff && !!wallet && routeOpen() && raceWanted(); }
  function keepArm(ms) {
    if (keepT) clearTimeout(keepT);
    keepT = setTimeout(keepTick, ms);
  }
  function keepStop() {
    if (keepT) clearTimeout(keepT);
    keepT = null;
  }
  function keepWake() {
    keepAway = false;
    // (one armed already keeps its back-off: only a wake that arms one starts it afresh; review of 29d6c7e8, L5)
    if (keepT || !keepOn()) return;
    keepIdle = 0;
    keepWait = keepEvery();
    keepArm(keepWait);
  }
  function keepTick() {
    keepT = null;
    if (!keepOn()) return;
    // (a card held: nothing is asked of the mint now; the tick waits for it to be let go, then is planned afresh)
    if (cardHolding.length) {
      cardWhenFree(function () { return null; }).then(function () { if (!keepT && keepOn()) keepArm(1000); }, function () { if (!keepT && keepOn()) keepArm(keepEvery()); });
      return;
    }
    if (keepUsed) { keepUsed = false; keepIdle = 0; keepWait = keepEvery(); }
    else { keepIdle += 1; keepWait = Math.min(keepWait * 2, keepMost()); }
    if (keepIdle >= KEEP_IDLE_TICKS) {
      console.log('[foxy] the road to the mint was kept open ' + keepIdle + ' times with no payment on it; it is opened again when a till or a card’s screen asks');
      return;
    }
    /* (no till open, and a screen's hold that ends before the next tick: nothing is renewed for it, and the keeper ends; a plain
     * receive's amount screen is not worth two more circuits at its fourth minute; review of 29d6c7e8, L2) */
    var tillOpen = false;
    try { tillOpen = !!(tillKeeperNow() || tillCashierNow()); } catch (eT) { tillOpen = false; }
    if (!tillOpen && spareHoldUntil < Date.now() + keepWait) return;
    // (each renewed when it would be gone before the next tick: one kept ready a moment ago is not opened again)
    var renew = function (kept) { return !kept || Date.now() - kept.at + keepWait >= spareFor(); };
    if (spareReady() && renew(spare)) { spareWentUnused(); spare = null; }
    if (twinReady() && renew(twin)) { spareWentUnused(); twin = null; }
    warmSpare();
    warmTwinApart();
    keepArm(keepWait);
  }

  /* The road to a mint, opened as a screen that will ask it something opens (`warm`; the screens are in
   * 19-update-keypad-balance.js, `warmRoad`).
   *
   * The circuit kept ready is let go after five minutes, so the first request after a quiet spell paid for a
   * whole circuit, three to six seconds of it, in front of the person waiting: "a circuit to ... is ready for
   * what comes next, in 6081 ms", logged after the invoice it was opened for had left on one of its own. A
   * receive's amount, the till's SET AMOUNT, SEND's keypad and a card's screen are each a few seconds ahead
   * of an invoice, a fee quote, a load or a claim, so they open the road as they open: at the connected mint,
   * the circuit kept ready (`warmSpare`), which the job then takes (`takeSpare`); at another mint, a circuit
   * kept for the next quote asked there (`quoteRoad`). What the mint sees is a question about its keysets and
   * then the job, on the same circuit, as the spare has always been.
   *
   * Once a minute a mint at most, however often the screens come and go; never with no route, nor before Tor
   * is up (it is building what everything else is waiting for), nor while a mint switched to has still to
   * answer (`connectPending`): what is asked of that mint then is the switch's own question, and nothing goes
   * in front of it. Resolves whether a road is ready or on its way. Never rejects. */
  var WARM_EVERY_MS = 60000;
  var warmedAt = /** @type {Object<string, number>} */ (Object.create(null));
  /* A circuit opened at a mint this phone is not on, and kept for the next quote there, as the spare is kept
   * at the mint it is on: { label, at }, by mint. Handed out once, and let go when the spare would be. */
  var farRoads = /** @type {Object<string, { label: string, at: number }>} */ (Object.create(null));

  function farRoadReady(at) {
    var r = farRoads[at];
    return !!(r && Date.now() - r.at < SPARE_FOR_MS);
  }

  function warmRoad(url, o) {
    // a card's screen or a receive's amount (`hold`): the cap on spares let go unused is off for five minutes (`spareCapped`)
    if (o && o.hold && (!url || (wallet && canonicalMint(String(url)) === mintOf(wallet)))) {
      spareHoldUntil = Date.now() + SPARE_FOR_MS;
    }
    try {
      if (FoxyWallet._spareOff || !bridged() || !routeOpen() || privacy.tor !== 'up' || privacy.offline) return Promise.resolve(false);
      if (typeof FoxyWallet.connectPending === 'function' && FoxyWallet.connectPending()) return Promise.resolve(false);
    } catch (e) { return Promise.resolve(false); }
    /* (Build 31) where a tap may come: the twin beside the spare, and the road kept open while it may (`keepWake`). Not paced once a
     * minute as the spare is (`warmedAt`): one ready is never opened again, and one being opened is waited for (`warmTwin`). */
    if (o && o.hold && raceWanted() && (!url || (wallet && canonicalMint(String(url)) === mintOf(wallet)))) {
      try { warmTwinApart(); keepWake(); } catch (eK) { /* the swap goes on the spare alone, as before */ }
    }
    var here = wallet ? mintOf(wallet) : '';
    var at = url ? canonicalMint(String(url)) : here;
    if (!at) return Promise.resolve(false);
    // one ready, or on its way, is the road: nothing more is asked for it
    if (at === here) {
      if (spareReady()) return Promise.resolve(true);
      if (sparing && !(warming && warming.taken)) return sparing;
    } else if (farRoadReady(at)) {
      return Promise.resolve(true);
    }
    if (Date.now() - (warmedAt[at] || 0) < WARM_EVERY_MS) return Promise.resolve(false);
    warmedAt[at] = Date.now();
    if (at === here) return warmSpare();
    var label = newCircuitLabel();
    farRoads[at] = { label: label, at: Date.now() };
    return openRoad(at, label).then(function (ok) {
      if (!ok && farRoads[at] && farRoads[at].label === label) delete farRoads[at];
      return ok;
    });
  }

  /* One question on circuit `label` at mint `at`, for the circuit's sake: its keysets, which it tells anybody,
   * asked afresh so that it really leaves. Not marked as the spare's (`foxyWarm`): the phone keeps one warmed
   * connection at a time, and that one is the spare's. Resolves whether the mint answered on it. */
  function openRoad(at, label) {
    var began = Date.now();
    return Promise.resolve().then(function () {
      return FoxyWallet.nativeRequest({ endpoint: at + '/v1/keysets', method: 'GET', foxyFresh: true, foxyCircuit: label });
    }).then(function () {
      console.log('[foxy] a circuit to ' + hostOf(at) + ' is open for the question that follows, in ' + (Date.now() - began) + ' ms');
      return true;
    }, function () { return false; });
  }

  /* The circuit a crossing's quote at `url` is asked on, chosen as the crossing begins (`transferQuote`,
   * `sweepQuote`, `moveQuote`, a card's crossings in 08a-flashcard.js).
   *
   * A crossing asks two mints in turn: the far one for an invoice, then the near one what paying it costs. The
   * second cannot be asked before the invoice exists, but its circuit can be built while the invoice is being
   * made, and that was most of its wait: each leg two seconds or so over Tor, nearly all of it the circuit. So
   * the leg that waits takes its road now: at the connected mint the circuit kept ready, ready or being opened
   * (`takeSpare`); at another, one `warm` opened there, or one opened now (`openRoad`). Its quote then goes the
   * moment the invoice lands, on a circuit that is already there.
   *
   * It is one job's circuit, as every quote's has been: the keysets question and the quote, nothing else. ''
   * where nothing is opened ahead (no route, or a test that opens nothing it was not asked to, `_spareOff`;
   * `_quoteWarmOff` for a test that measures what it saves): the quote asks as it always did, on one of its own. */
  function quoteRoad(url) {
    if (FoxyWallet._spareOff || FoxyWallet._quoteWarmOff || !bridged() || !routeOpen()) return '';
    var at = canonicalMint(String(url || ''));
    if (!at) return '';
    if (wallet && at === mintOf(wallet)) {
      var kept = takeSpare();
      if (kept) { warmSpareSoon(); return kept; }
    }
    var far = farRoadReady(at) ? farRoads[at].label : '';
    delete farRoads[at];
    if (far) return far;
    var label = newCircuitLabel();
    openRoad(at, label);
    return label;
  }

  // `w` on the road `quoteRoad` chose, or as it is where it chose none
  function onRoad(w, label) {
    return label && w ? onLabel(w, label) : w;
  }

  /* The spare's label for a job somebody is waiting on, or '' when there is
   * none. The one kept ready first; failing that, on the connected wallet's
   * mint, the one being opened right now, which is further along than any
   * circuit the job could ask for itself. That is the case of a return: the
   * spare is opened the moment the route opens (11-routing.js), and the
   * person's fee quote comes a second later, before the mint has answered on
   * it. Either way it is handed out once. */
  function takeSpare() {
    var label = '', ready = false;
    if (spareReady()) {
      label = /** @type {{ label: string }} */ (spare).label;
      ready = true;
    } else if (warming && !warming.taken && warming.gen === spareGen && wallet
               && warming.mint === mintOf(wallet) && routeOpen()) {
      warming.taken = true;
      label = warming.label;
    }
    spare = null;
    if (label) {
      spareUnusedRun = 0;
      spareCapSaid = false;
      keepUsed = true;
      spareTaken.push({ label: label, ready: ready });
      if (spareTaken.length > 8) spareTaken.shift();
    }
    return label;
  }

  /* The connected wallet for a job somebody is waiting on: on the spare
   * circuit when one is ready or being opened, and on a new one of its own
   * when not. */
  /* (Build 31: and raced, `race`: its swaps, spent checks and restores sent on the twin as well, where one is ready, `racedAsk`) */
  function viewNow(w) {
    var label = takeSpare();
    warmSpareSoon();
    return onLabel(w, label || newCircuitLabel(), { race: true });
  }

  function needNow() {
    assertRoute();
    var pend = mintPendingNow();
    if (pend) throw mintPendingRefusal(pend);
    if (!wallet) throw new Error('No mint connected yet. Call FoxyWallet.connect() first.');
    return viewNow(wallet);
  }

  /* Each job at a mint leaves from its own Tor exit.
   *
   * A mint sees the exit every request comes from. All of a mint's requests
   * used to share one circuit for ten minutes, so a launch's checks, a payment
   * and a receive made in that time arrived as one person. Now each job asks
   * through a wallet view whose mint requests carry a circuit label, and the
   * phone gives each label its own circuit (MintCircuit, TorService). A job is
   * what the mint could link anyway: one payment's quote, swap and melt; one
   * invoice's polls and claim; one sent token's checks.
   *
   * `key` names requests that belong together across calls ('quote:<id>',
   * 'token:<hash>'): the same key keeps its circuit while the page is open.
   * Without one, the view gets a circuit nothing else uses. A request made on
   * the connected wallet itself, unlabelled, gets its own circuit from the
   * phone.
   *
   * The view is a Proxy: reads of `mint` return a mint whose requests carry
   * the label; everything else, writes included, is the wallet's own, so
   * counters, keysets and repairs cashu-ts records stay on the one wallet.
   * Only wallets whose requests go to the phone are wrapped. */
  var circuitKeys = [];
  var circuitByKey = Object.create(null);

  function newCircuitLabel() {
    var b = new Uint8Array(16);
    (window.crypto || window.msCrypto).getRandomValues(b);
    return hexOf(b);
  }

  function circuitFor(key) {
    if (key == null || key === '') return newCircuitLabel();
    var k = String(key);
    if (!circuitByKey[k]) {
      circuitByKey[k] = newCircuitLabel();
      circuitKeys.push(k);
      if (circuitKeys.length > 500) delete circuitByKey[/** @type {string} */ (circuitKeys.shift())];
    }
    return circuitByKey[k];
  }

  /* `key` from now on on circuit `label`, the one its job began on: a quote's questions and claim on the circuit that
   * made the quote (08c-units.js `askQuote`), or a quote's questions on the circuit that answered when the one they were on
   * went quiet (15-receiving.js `watch`). A label made for that job alone, never another job's: what the mint could join
   * by the key itself, and nothing more. */
  function bindCircuit(key, label) {
    if (key == null || key === '' || !label) return;
    var k = String(key);
    if (!circuitByKey[k]) {
      circuitKeys.push(k);
      if (circuitKeys.length > 500) delete circuitByKey[/** @type {string} */ (circuitKeys.shift())];
    }
    circuitByKey[k] = String(label);
  }

  function onCircuit(w, key) {
    return w ? onLabel(w, circuitFor(key)) : w;
  }

  /* `w` on the circuit `from` is on: a unit wallet for a receive, say. */
  function sameCircuit(from, w) {
    var label = from && from.foxyCircuit;
    return label && w ? onLabel(w, label, { race: !!from.foxyRace }) : w;
  }

  /* ---- (Build 31) one request on two circuits, the first answer taken -------------------------------------------------------
   *
   * What may be raced: a request whose second copy can never do anything the first did not, because what it asks for is fixed in its
   * body. A swap (its outputs are the request's own blinded messages: the mint signs them once, and refuses the copy as spent, pending
   * or signed already), a spent check (NUT-07) and a restore (NUT-09), which only read. Never a melt (a Lightning payment is never sent
   * twice), a claim (`/v1/mint`), or a quote.
   *
   * When: on a view a person is waiting on (`viewNow`, the `race` mark) or with a card held (`cardHolding`: everything asked of the mint
   * then is the tap's own work), and only where the twin is ready (`takeTwin`). Never in background work: a settle, a sweep or a
   * recovery asks on its own circuit, once, as before.
   *
   * The race is under the library, at the request: cashu-ts, the swap's record (`swapGuard`) and the ledger of counters see one request
   * and one answer, whichever circuit it came on. The losing copy's answer goes nowhere, its refusal included, so it can never undo the
   * winner's landing. Both failed: a failure of the transport is preferred to a refusal the twin may have caused (spent, pending,
   * signed already), so that the record looks for the swap by its outputs (NUT-09) rather than reading a refusal of its own copy. */
  /* `w` on its own circuit (a new one where it has none), marked as a person's wait: a card's change asked for at the change tap, a
   * card's pickup asked for at its tap (08a-flashcard.js) */
  function raceView(w) {
    if (!w) return w;
    return onLabel(w, w.foxyCircuit || newCircuitLabel(), { race: true });
  }
  function raceable(o) {
    if (String((o && o.method) || '').toUpperCase() !== 'POST') return false;
    var path = String((o && o.endpoint) || '').split(/[?#]/)[0].replace(/\/+$/, '');
    /* (and, Build 31's second extension, a claim: NUT-04's mint with a paid quote, `/v1/mint/{method}`, its outputs the seed's and on the
     * invoice's record before it leaves; a second copy is refused as issued or signed already. Never a quote or its polls) */
    return /\/v1\/(swap|checkstate|restore)$/.test(path) || /\/v1\/mint\/[a-z0-9_]+$/.test(path);
  }
  /* Whether a copy's failure leaves its fate open: nothing heard (a transport's failure, a timeout), or a word that says nothing of the
   * swap (5xx, 429, 408, 425), or a refusal the other copy may have caused (spent, pending, signed already). Only a refusal of the
   * request itself (a 4xx that is none of those, a code-less 403 from a firewall included) says this copy was not made. */
  function fateOpen(e) {
    if (!e || typeof e !== 'object') return true;
    if (e.unsent) return false;
    var st = Number(e.status) || 0;
    if (!(st > 0)) return true;
    if (st >= 500 || st === 429 || st === 408 || st === 425) return true;
    var c = Number(e.code || (e.body && e.body.code)) || 0;
    // (and a claim's copy: the quote issued already, 20002, or pending, 20005)
    if (c === 11001 || c === 11002 || c === 10002 || c === 20002 || c === 20005) return true;
    return /spent|pending|already|issued/i.test(String(e.message || (e.body && e.body.detail) || ''));
  }
  /* The one error a race of copies of one request ends with, every copy having failed (`errs`, first copy first): the one whose fate is
   * the most open, so that the swap's or the claim's record goes looking for the copy the mint may have made (NUT-09), never reading a
   * refusal that copy caused as its own. From the most open down (`raceOpenness`), the first copy winning a tie:
   *   5  nothing heard (a transport's failure, a timeout): the mint may have done it, and said nothing (review of 29d6c7e8, H1);
   *   4  a proxy's 5xx: the mint may have done it behind the proxy (review of 163873e5: a 502 from the copy the mint did, beside the
   *      other's "signed already", sent a plain send again on new counters and lost 512 sats; a claim ended "issued", 600 lost);
   *   3  a refusal the other copy may have caused: spent, pending, signed already, issued;
   *   2  turned away before it was looked at: 429, 408, 425 (review of 45fd4c4f: a claim's own 408 beside the twin's 502 took the claim's
   *      ranges off its record, and the sweep dropped the quote ISSUED: 600 lost until a seed restore);
   *   1  a refusal of the request itself (any other 4xx, a code-less 403 from a firewall included): this copy was not made;
   *   0  never sent (`unsent`: refused at its door). */
  function raceOpenness(e) {
    if (!e || typeof e !== 'object') return 5;
    if (e.unsent) return 0;
    var st = Number(e.status) || 0;
    if (!(st > 0)) return 5;
    if (st >= 500) return 4;
    if (st === 429 || st === 408 || st === 425) return 2;
    return fateOpen(e) ? 3 : 1;
  }
  function raceVerdict(errs) {
    var list = (errs || []).filter(function (x) { return x !== null && x !== undefined; });
    var best = list[0], rank = list.length ? raceOpenness(list[0]) : -1;
    for (var i = 1; i < list.length; i++) {
      var r = raceOpenness(list[i]);
      if (r > rank) { best = list[i]; rank = r; }
    }
    /* A refusal the other copy may have caused (3) beside a copy turned away with 408, 425 or 429 (2): a front end that answers 408 after
     * passing the request on (Envoy's stream idle timeout) leaves the made copy's fate open, and the refusal may be of its making; neither
     * answer may decide. Said as no answer (no status), so the record looks for the payment first: NUT-09, `findLocked` (outside review
     * of Build 31, C1: a locked send lost 512 sats for good, a plain send stranded them, a claim made on the twin ended at 0 of 600). */
    if (rank === 3 && list.some(function (x) { return raceOpenness(x) === 2; })) {
      var unsure = /** @type {any} */ (new Error('The mint did not answer.'));
      unsure.foxyRaceUnsure = true;
      unsure.foxyRaceErrs = list;
      return unsure;
    }
    return best;
  }
  /* One request on two circuits, the first answer taken (the shared race of every raced call). Sent only once it has passed its door
   * (`roomFor`, as `nativeRequest` asks it), so that neither leaves where the first would be refused there. A copy's late answer goes
   * nowhere. */
  function racedAsk(o, label, twinLabel) {
    var began = Date.now();
    var money = moneyRequestKind(o);
    if (money) { try { roomFor(money, true); } catch (eRoom) { return Promise.reject(eRoom); } }
    return new Promise(function (ok, no) {
      var settled = false, errs = [null, null], left = 2;
      /* (Build 32) for the beta reports' `mint.race` (`betaRace`): each copy's time, the winner, and the report once the other copy has
       * ended or its wait is over. Nothing waits on it. */
      var times = /** @type {Array<?number>} */ ([null, null]), winner = -1, told = false, tellT = /** @type {any} */ (null);
      var tell = function () {
        if (told || winner < 0) return;
        told = true;
        if (tellT) { clearTimeout(tellT); tellT = null; }
        betaRace(began, o.endpoint, winner === 0 ? 'first' : 'twin', Number(times[winner]), times[0]);
      };
      [label, twinLabel].forEach(function (via, i) {
        Promise.resolve().then(function () { return FoxyWallet.nativeRequest(Object.assign({}, o, { foxyCircuit: via })); }).then(function (r) {
          times[i] = Date.now() - began;
          if (settled) { tell(); return; }
          settled = true;
          winner = i;
          if (i === 0) tell();
          // (the wait for the first copy's answer only where reports are kept, review L1)
          else if (betaOn()) tellT = setTimeout(tell, BETA_RACE_WAIT_MS);
          if (i === 1) console.log('[foxy] a raced request was answered first on the twin, in ' + (Date.now() - began) + ' ms');
          ok(r);
        }, function (e) {
          errs[i] = e;
          left -= 1;
          if (settled) { tell(); return; }
          if (left > 0) return;
          settled = true;
          no(raceVerdict(errs));
        });
      });
    });
  }

  /* A connect's first load of its new wallet (cashu-ts `loadMint`: the mint's
   * info, its keysets and its keys), on one circuit between the three.
   *
   * They are public, the same for anybody who asks, and carry nothing of this
   * phone's: no proof, no output, no quote. They went on three circuits, the
   * info on the connect's view and the key chain's two unlabelled, which the
   * phone gives one each. A launch with a payment pasted in its first seconds
   * then had Tor build them beside the payment's two fee quotes, six at once
   * on a guard that had just come up, and one quote's circuit went nowhere. So
   * the three share one label, made for this load and nothing else: the next
   * connect makes another, and every job after the connect has its own
   * circuit as before. They still go side by side.
   *
   * cashu-ts's key chain asks the wallet's own mint, not the view `onLabel`
   * makes, so the mint's own requests carry the label for the length of this
   * load, and go back to carrying none when it is over. The wallet is the
   * connect's new one, which nothing else holds yet.
   *
   * The keysets and keys are remembered where they were before, as answers
   * to a read with no circuit (`shareKeyBody`): a connect within five minutes
   * of the last one, a visit or a retry, takes them from there as it did and
   * asks only for the info, and so do the later reads of the mint's keys. */
  /* And the info too, kept the same way for ten minutes (`INFO_TTL_MS`), and
   * taken from there by a connect that asks for it (`sessionInfo`): the
   * connects in the middle of a crossing (the mint the sats leave, the mint
   * they land at) and a payment's visit to the mint it is paid from each asked
   * a mint this session had just heard from what it was, 1.2 to 2.2 s over Tor
   * apiece. Every other connect still asks, because asking is how a trip home
   * waits for a mint that has gone quiet; what it is told is kept for the
   * next. The wallet says how many of the three came from here
   * (`foxyLoadCached`). A connect that fails, and a mint that does not answer,
   * forget the info (11-routing.js `connect`, 98-mint-health.js). */
  /* And each of them asked again on another circuit when the one it went on
   * says nothing, at the pace a quote is asked again (`askedAgain`: five
   * seconds, three at a mint seen answering, longer at one whose answers are
   * slow), inside `within`, the connect's own allowance (thirty seconds). A
   * switch to a mint took 13.5 s on a phone where every other switch took
   * 2.2 s: one circuit that went nowhere, and nothing asked again elsewhere.
   * Whichever circuit answers first is the answer, and the only one used; the
   * keysets and keys are remembered from that circuit. A mint that answers
   * nothing still fails at the connect's deadline, and no asking is planned
   * past it. */
  var KEY_CHAIN_READ = /\/v1\/keys(ets)?(\/[A-Za-z0-9_%.-]+)?$/;
  var INFO_READ = /\/v1\/info$/;
  function loadMintOnOne(w, sessionInfo, within) {
    var mint = w && w.mint;
    if (!mint || mint._request !== FoxyWallet.nativeRequest) return w.loadMint();
    var label = newCircuitLabel();
    var began = Date.now();
    var allowed = Number(within) > 0 ? Number(within) : 30000;
    var at = String(mint.mintUrl || '');
    var fromHere = 0;
    try { w.foxyLoadCached = 0; } catch (e0) { /* a wallet that takes no field: nothing to say */ }
    mint._request = function (o) {
      var u = String((o && o.endpoint) || '');
      var path = u.split('?')[0];
      var info = INFO_READ.test(path);
      var shared = (info || KEY_CHAIN_READ.test(path)) ? cacheableKeyUrl(o.method, u, '') : '';
      if (shared && (!info || sessionInfo) && cachedKeyBody(shared) !== null) {
        fromHere += 1;
        try { w.foxyLoadCached = fromHere; } catch (e1) { /* as above */ }
        return FoxyWallet.nativeRequest(o);
      }
      var what = hostOf(at || u).split('/')[0] + '\u2019s ' + (info ? 'info' : /\/v1\/keysets/.test(path) ? 'keysets' : 'keys');
      var left = Math.max(1, allowed - (Date.now() - began));
      return askedAgain({ mintUrl: at, label: label }, what, function (via) {
        return FoxyWallet.nativeRequest(Object.assign({}, o, { foxyCircuit: via.label }));
      }, function () { return { mintUrl: at, label: newCircuitLabel() }; }, left).then(function (won) {
        if (shared) shareKeyBody(u, won.w.label);
        return won.got;
      });
    };
    var done = function () { mint._request = FoxyWallet.nativeRequest; };
    return Promise.resolve().then(function () { return w.loadMint(); })
      .then(function (r) { done(); return r; }, function (e) { done(); throw e; });
  }

  /** @param {Object=} how  { race }: a person is waiting on this view (`viewNow`): its raceable requests go on the twin too (`racedAsk`) */
  function onLabel(w, label, how) {
    var base = w.foxyBase || w;
    var mint = base.mint;
    if (!mint || mint._request !== FoxyWallet.nativeRequest || typeof Proxy !== 'function') return base;
    var race = !!(how && how.race);
    // the twin this view's job took, once: its other raceable requests go on the same two circuits
    var twinOf = '';
    /* A swap is raced only once its record's gate has passed on this view, for this request (`gated`, set as the swap leaves the
     * wrapper below): its record is on disk, its outputs (the seed's ranges, a card's, or a locked send's blinded messages, secrets and
     * blinding factors, `watchLockedOutputs`) written before either copy leaves, so a NUT-09 restore always finds a swap made with its
     * answer lost (review of 29d6c7e8, M1). A swap no record guards is never raced. Spent checks and restores only read. */
    var gated = false;
    var request = function (o) {
      var path = String((o && o.endpoint) || '').split(/[?#]/)[0].replace(/\/+$/, '');
      var moves = isSwapRequest(o && o.method, o && o.endpoint) || /\/v1\/mint\/[a-z0-9_]+$/.test(path);
      var passed = gated;
      if (moves) gated = false;
      /* (the twin of the mint asked: the connected mint's, or one opened at another mint as a crossing began, `twinFor`; a claim races
       * only on a view its caller marked, a person's wait with its outputs on the record first) */
      if (!FoxyWallet._raceOff && raceable(o) && (!moves || passed) && (race || cardHolding.length > 0) && !!wallet) {
        if (!twinOf) twinOf = twinFor(mintOfEndpoint(o.endpoint));
        if (twinOf && twinOf !== label) return racedAsk(o, label, twinOf);
      }
      return FoxyWallet.nativeRequest(Object.assign({}, o, { foxyCircuit: label }));
    };
    /* The inputs of the last swap or melt this view sent. A refusal that says
     * some were already spent is answered by asking about exactly these
     * (dropSpentInputs): the mint has just seen them, so that tells it nothing. */
    var sentInputs = null;
    /* Told the inputs of a swap as it goes out, before the request: swapGuard
     * records exactly what a send took, not the whole pile it was handed. */
    var onSwap = null;
    /* A write that the job on this view needed before its request, refused
     * (`foxyRefuse`): its record is not on disk. Set by whatever could not
     * write it, from inside cashu-ts's own callbacks too (`countersReserved`,
     * whose throws cashu-ts swallows), and read here, the last moment before
     * a swap or a melt leaves: such a request is never sent. */
    var refusal = /** @type {any} */ (null);
    var mintView = new Proxy(mint, {
      get: function (t, k) {
        if (k === '_request') return request;
        var v = Reflect.get(t, k);
        // (and a claim's mint, whose counter ranges go on its invoice's record before it leaves)
        if ((k === 'swap' || k === 'melt' || k === 'mint' || k === 'mintBatch') && typeof v === 'function') {
          return function () {
            var payload = k === 'swap' ? arguments[0] : arguments[1];
            var ins = (k !== 'mint' && k !== 'mintBatch' && payload && Array.isArray(payload.inputs)) ? payload.inputs : null;
            /* Nothing leaves without its record. The swap's guard is told it is
             * going (`onSwap`), and throws when what it must have on disk is not;
             * a refusal set before or by that is the answer instead of the mint's,
             * tagged as never sent, so every caller puts things back as they were. */
            try {
              if (refusal) throw refusal;
              if (k === 'swap' && onSwap && ins) onSwap(ins);
              if (refusal) throw refusal;
            } catch (e) {
              /* Said once, to the request it was for: a view kept for a quote can carry
               * the person's next try, which finds room made by then. */
              refusal = null;
              var why = /** @type {any} */ (e);
              if (why && typeof why === 'object' && !why.unsent) { try { why.unsent = true; } catch (x) {} }
              console.error('[foxy] a ' + k + ' was not sent: ' + ((why && why.message) || why));
              return Promise.reject(why);
            }
            if (k === 'swap' || k === 'melt') sentInputs = ins;
            // (the gate passed, for a swap its record guards: it may be raced, `gated`)
            /* (a claim, `mint`: its ranges are on its invoice's or move note's record before cashu-ts calls this, or `refusal` stopped it
             * above, `refuseOn`; raced only where the caller marked the view, `claim`'s and `claimQuote`'s `how.now`) */
            gated = (k === 'swap' && !!onSwap && !!ins) || ((k === 'mint' || k === 'mintBatch') && race);
            return v.apply(this, arguments);
          };
        }
        return v;
      },
      set: function (t, k, v) { t[k] = v; return true; },
    });
    return new Proxy(base, {
      get: function (t, k) {
        if (k === 'mint') return mintView;
        if (k === 'foxyCircuit') return label;
        if (k === 'foxyRace') return race;
        if (k === 'foxyTwin') return twinOf;
        if (k === 'foxySentInputs') return sentInputs;
        if (k === 'foxyOnSwap') return onSwap;
        if (k === 'foxyRefuse') return refusal;
        if (k === 'foxyBase') return t;
        return Reflect.get(t, k);
      },
      set: function (t, k, v) {
        if (k === 'foxyOnSwap') { onSwap = typeof v === 'function' ? v : null; return true; }
        /* the first refusal stands until the request it was for is refused with it; `false` clears it, as a new job on a
         * view that is used again begins (a refusal its last job set and never reached the gate with is not this one's) */
        if (k === 'foxyRefuse') { if (v === false) refusal = null; else if (v && !refusal) refusal = v; return true; }
        t[k] = v;
        return true;
      },
    });
  }

  /* A wallet object for another unit at the same mint as `w`.
   *
   * cashu-ts binds a wallet to one unit: its keyset list, its receive and its
   * restore all refuse any other. So usd ecash needs a usd wallet. It is built
   * like every other (newWallet, so it is routed the same way) and loaded from
   * what `w` already fetched — no second round of requests. `opts` are the
   * options to build it with; left out, they are the connected wallet's own:
   * this seed's deterministic secrets and the shared counter store, never
   * random secrets. Refuses a unit the mint has no keyset for. */
  function unitWallet(w, unit, opts) {
    var u = unitOf(unit);
    if (!u || u === 'sat') return Promise.reject(new Error('unitWallet is for units other than sats.'));
    var url = mintOf(w);
    var o;
    if (opts) {
      o = Object.assign({}, opts, { unit: u });
    } else {
      // the placeholder, once the phone has answered for a seed
      var seed = nativeSeedKnown ? placeholderSeed() : undefined;
      if (!seed) return Promise.reject(new Error('The seed is not ready yet, so ' + unitName(u) + ' ecash cannot be taken safely. Try again in a moment.'));
      o = { bip39seed: seed, secretsPolicy: 'deterministic', counterSource: sharedCounters, unit: u, requireSigDleq: true };
    }
    var uw = newWallet(url, o);
    var cached = null;
    try { cached = { info: w.getMintInfo().cache, keys: w.keyChain.cache }; } catch (e) {}
    var ready = (cached && cached.info && cached.keys && typeof uw.loadMintFromCache === 'function')
      ? Promise.resolve().then(function () { uw.loadMintFromCache(cached.info, cached.keys); })
      : withTimeout(uw.loadMint(), 30000, hostOf(url) + ' ' + u);
    return ready.then(function () {
      var sets = [];
      try { sets = (uw.keyChain && uw.keyChain.getKeysets) ? uw.keyChain.getKeysets() : []; } catch (e) {}
      if (!sets || !sets.length) throw new Error(hostOf(url) + ' does not issue ' + unitName(u) + ' ecash.');
      return uw;
    });
  }

  /* ---- what a mint told us last time ---------------------------------
   *
   * A wallet cannot exist without its mint's keysets: every proof names the
   * keyset that signed it, and verifying one (NUT-12) needs that keyset's
   * public keys. cashu-ts fetches them in loadMint(), which is a request, which
   * needs a route. So a phone launched with the radios off had no wallet at
   * all — no balance, no mint to select, nothing to spend — even though it was
   * holding ecash and the only thing missing was a list of public keys it had
   * already been given (seen on a phone in airplane mode).
   *
   * So they are written down. cashu-ts already has both halves of this for its
   * own reasons: `keyChain.cache` and `getMintInfo().cache` are plain JSON, and
   * `loadMintFromCache` rebuilds a wallet from them without a single request —
   * it is what unitWallet above uses to avoid a second round trip. This is the
   * same mechanism, kept across launches instead of across one.
   *
   * Nothing here is secret and nothing here is money: a keyset's public keys
   * are published by the mint to anybody who asks. What it does reveal, to
   * somebody already reading this phone's storage, is which mints it has used —
   * and the mint list (K.mints) says that already, in plainer words.
   *
   * Capped, oldest dropped first. Each mint's entry is a few tens of kilobytes
   * (one hex public key per amount per keyset), and localStorage is not
   * generous. Five was more mints than a phone switches between, and then a
   * till took eight (`TILL_MINTS_MAX`, 08d-till.js), each checked by the keys
   * on file here: a till of six lost one of its mints' keys to the next visit
   * anywhere else, and from then on made no request at all and refused what
   * its cashiers sent from that mint (review, cache-evict). So the cap is a
   * till's eight and four more, and the mints that must keep their keys are
   * never the ones dropped (`tillPinnedMints`): an open till's, a cashier
   * code's still listened for, the code a cashier works by, the mint the
   * phone is on and the one it calls home. The oldest of the rest goes. */
  var MINT_CACHE_MAX = 12;

  function mintCacheSave(u, w) {
    var key = String(u || '').replace(/\/+$/, '');
    if (!key || !w) return;
    var entry;
    try {
      entry = {
        info: w.getMintInfo().cache,
        keys: w.keyChain.cache,
        at: Math.floor(Date.now() / 1000),
      };
      if (!entry.info || !entry.keys || !entry.keys.keysets || !entry.keys.keysets.length) return;
      /* Written and read back before it is kept: a cache that cannot survive
       * JSON is worse than none, because it would be found and trusted on the
       * launch that has no way to fetch a replacement. */
      entry = JSON.parse(JSON.stringify(entry));
    } catch (e) {
      console.warn('[foxy] could not write down ' + hostOf(u) + "'s keysets:", e && e.message);
      return;
    }
    try {
      var all = load(K.mintCache, {});
      if (!all || typeof all !== 'object') all = {};
      all[key] = entry;
      var urls = Object.keys(all);
      if (urls.length > MINT_CACHE_MAX) {
        /* Pinned past the cap: a till's mints are at most eight, so the pins
         * alone fit, and where they ever do not the cache holds them all
         * rather than lose one a payment is checked by. */
        var pinned = [key, mintUrl || '', load(K.mint, '') || ''].concat(tillPinnedMints())
          .map(function (m) { return canonicalMint(String(m || '')); }).filter(Boolean);
        var loose = urls.filter(function (m) { return pinned.indexOf(canonicalMint(m)) < 0; });
        loose.sort(function (a, b) { return (all[a].at || 0) - (all[b].at || 0); });
        loose.slice(0, Math.min(loose.length, urls.length - MINT_CACHE_MAX)).forEach(function (old) { delete all[old]; });
      }
      /* `save` answers false when the store refused the write (full): that used to pass unseen, and the next switch
       * to this mint was built from an older entry, or found none and waited for the mint, with nothing on file to
       * say why (2026-11-03). Said, and remembered for the switch (`mintCacheUnkept`, `lazyWaitWhy`). */
      if (save(K.mintCache, all)) {
        delete mintCacheUnkept[canonicalMint(key)];
      } else {
        mintCacheUnkept[canonicalMint(key)] = true;
        console.warn('[foxy] could not keep ' + hostOf(u) + "'s keysets: the store is full");
      }
    } catch (e) {
      // a full store must not fail a connect that otherwise worked
      mintCacheUnkept[canonicalMint(key)] = true;
      console.warn('[foxy] could not keep ' + hostOf(u) + "'s keysets:", e && e.message);
    }
  }

  /* The mints whose keysets this launch answered and could not write down, by URL: what is on file for them, if
   * anything, is older than what the mint last said, so a switch to one does not land from it (`lazyWaitWhy`). */
  var mintCacheUnkept = /** @type {Record<string, boolean>} */ ({});

  /* Why a person's switch to this mint (`switchTo`, `connect` with `lazy`) waits for the mint rather than landing at
   * once from the keys on file, or '' when it lands at once. The lazy branch's every fall-through, in one place, so
   * the page can say which path a switch took (09-melt-paste-switch.js, `justSwitch`) and the wallet says the same. */
  function lazyWaitWhy(u) {
    var key = canonicalMint(String(u || ''));
    if (!key) return 'no mint';
    // as `connect` waits for it: a visit away that is not only a late claim's walk (a card's)
    if (claimAway && !(claimingLate && !cardAway)) return 'a visit to another mint is away, and the switch waits for it to come home';
    if (!routeOpen()) return 'no route';
    if (mintCacheUnkept[key]) return 'its keysets could not be kept: the store is full';
    var keys = mintCacheFor(key);
    if (!keys) return 'no keys on file';
    if (!window.CashuTS || !window.CashuTS.Wallet || typeof window.CashuTS.Wallet.prototype.loadMintFromCache !== 'function') {
      return 'the wallet library cannot build from keys on file';
    }
    return '';
  }

  /* The entry for this mint, or null. Only what loadMintFromCache needs counts:
   * an entry missing either half is no entry. */
  function mintCacheFor(u) {
    var key = String(u || '').replace(/\/+$/, '');
    if (!key) return null;
    try {
      var all = load(K.mintCache, {});
      var got = all && all[key];
      if (!got || !got.info || !got.keys) return null;
      if (!got.keys.keysets || !got.keys.keysets.length) return null;
      return got;
    } catch (e) { return null; }
  }

  /* Write a history entry. The mint deliberately keeps no record, so this file
   * is the only history that will ever exist. */
  /* What a payment consumed and produced.
   *
   * Kept so that when something goes wrong there is something to look at
   * rather than something to guess about. Inputs are spent and worthless;
   * outputs are live change, and also already in the proof list — this is a
   * duplicate of money the wallet holds, not a new copy of a secret.
   *
   * The last hundred in full, and four hundred more as receipts; cleared
   * whenever history is.
   *
   * In full is every piece, for working out where money went: about seven
   * kilobytes a payment and twenty for one that refills the small change, so
   * five hundred of those would be most of the page's whole store, and a
   * store that is full refuses the writes that money depends on. It is held
   * to a megabyte as well as to a hundred.
   *
   * A receipt is what proves something and nothing that spends: when, where,
   * how much, the payment's id, and the public value of each piece that left
   * (`ys`). A mint knows a piece by that value and by nothing else, so with
   * it anybody can ask whether the piece was spent, and nobody can spend it.
   * Every send keeps them from the start, because the pieces of a sent token
   * are dropped from here once it is claimed and these have to outlast them.
   *
   * And the whole trail to a budget of its own, oldest dropped past it. The
   * full rows were held to a million characters and the receipts to nothing,
   * and on the phone whose store filled the trail was 1.4 million characters in
   * 255 rows: a card top-up's receipt holds a value for each of its pieces.
   * Nothing that counts money reads this trail (the history's books are its
   * entries, `logTx`); the detail screen shows it, and a locked payment's
   * receipt (`lockedReceipt`) is read from a row still in full. So full rows
   * are held to 300,000 characters and the trail to 500,000 (half a megabyte), and
   * tighter when the store is short of room (`trimStore`). */
  var AUDIT_FULL = 100, AUDIT_ALL = 500, AUDIT_FULL_CHARS = 300000, AUDIT_ALL_CHARS = 500000;
  var AUDIT_TIGHT = { full: 10, fullChars: 50000, allChars: 150000 };

  /* The value a mint knows a piece by (NUT-00's Y), or ''. */
  function lookupOf(p) {
    try {
      var CT = window.CashuTS;
      if (!CT || !CT.hashToCurve || !p || typeof p.secret !== 'string') return '';
      return String(CT.hashToCurve(new TextEncoder().encode(p.secret)).toHex(true));
    } catch (e) { return ''; }
  }

  function slimAudit(a) {
    if (!a || a.slim) return a;
    var out = /** @type {any} */ ({ at: a.at, mint: a.mint, hash: a.hash, sats: a.sats, feeSats: a.feeSats,
                                    kind: a.kind, slim: true,
                                    ins: (a.inputs || []).length || (a.ys || []).length,
                                    outs: (a.outputs || []).length });
    if (a.ys && a.ys.length) out.ys = a.ys;
    if (a.lockedTo) out.lockedTo = a.lockedTo;
    return out;
  }

  /* Newest first: in full while there is room for it, receipts after that,
   * and none past the trail's budget. The newest row is kept whatever its
   * size. `tight`: the smaller budgets (`AUDIT_TIGHT`). */
  function shapeAudit(list, tight) {
    var fullMost = tight ? AUDIT_TIGHT.full : AUDIT_FULL;
    var fullChars = tight ? AUDIT_TIGHT.fullChars : AUDIT_FULL_CHARS;
    var allChars = tight ? AUDIT_TIGHT.allChars : AUDIT_ALL_CHARS;
    var chars = 0, full = 0, all = 0;
    var out = [];
    (list || []).slice(0, AUDIT_ALL).some(function (a) {
      var row = a;
      if (row && !row.slim) {
        var size = JSON.stringify(row).length;
        if (full >= fullMost || chars + size > fullChars) row = slimAudit(row);
        else { full += 1; chars += size; }
      }
      var n = row ? JSON.stringify(row).length + 1 : 5;
      if (out.length && all + n > allChars) return true;
      all += n;
      out.push(row);
      return false;
    });
    return out;
  }

  function logAudit(entry) {
    try {
      var list = load(K.audit, []);
      var rec = /** @type {any} */ (Object.assign({
        at: Math.floor(Date.now() / 1000),
        mint: String(mintUrl || '').replace(/\/+$/, ''),
      }, entry));
      // what left this wallet, by the values the mint knows it by
      if (!rec.ys) rec.ys = (rec.inputs || []).map(lookupOf).filter(Boolean);
      /* A token whose every piece is locked to one key: said on the record,
       * because those pieces are kept once it is claimed, where a plain
       * token's are dropped. Nobody but that key's holder could ever spend
       * them, and once the mint says they are spent, the signature they were
       * spent with is the proof of who took the payment (`lockedReceipt`). */
      if (rec.kind === 'token' && rec.inputs && rec.inputs.length) {
        var keys = rec.inputs.map(lockedTo);
        if (keys[0] && keys.every(function (k) { return k === keys[0]; })) rec.lockedTo = keys[0];
      }
      list.unshift(rec);
      save(K.audit, shapeAudit(list));
    } catch (e) {
      // an audit record is never worth failing a payment over
      console.warn('[foxy] could not record the audit trail:', e && e.message);
    }
  }

  /* `amendInto` is a hash that may already be in the log: an entry written
   * before the money moved, which this call finishes rather than duplicates.
   * Nothing there means this is the first word of it, and it is written. */
  /* The price of bitcoin, in dollars, as this phone last knew it — for an
   * entry to keep. 0 when it has never known one. */
  function rateNow() {
    var n = Number(FoxyWallet && FoxyWallet._rate) || 0;
    return n > 0 ? Math.round(n) : 0;
  }

  /* `dropHash`: a row this one takes the place of, let go in the same write (an invoice's own NOT PAID YET row, once its
   * claim writes the payment: 08c-units.js `invoiceRowHash`). One write, not two (review of b33/receive-keys, M3). */
  function logTx(entry, amendInto, dropHash) {
    if (amendInto && amendTx(amendInto, entry)) return;
    var list = load(K.log, []);
    if (dropHash) list = list.filter(function (e) { return !(e && e.hash === dropHash); });
    // which mint this happened at, so history can be read one mint at a time.
    // Entries written before this have no mint and are shown everywhere.
    /* The mint the phone is on, unless the entry names one, and an entry for
     * money that moved should: a transfer between mints has the phone on the
     * other mint for a while, and a payment that lands meanwhile was filed
     * there, at a mint it never touched. The history card then said DOES NOT
     * ADD UP at both mints for good, by that payment (tests/harness.js, "the
     * books", from tests/interleave.js). */
    /* And what bitcoin cost at the time. History shows dollars, and the
     * dollars of a payment are the dollars it was worth when it was made: a
     * figure worked out again from today's price makes last week's lunch
     * cheaper or dearer every time the list is opened.
     * Written once here, and once more when an entry that was waiting
     * settles (`amendTx`). */
    var first = { at: Math.floor(Date.now() / 1000),
                  mint: String(mintUrl || '').replace(/\/+$/, '') };
    if (rateNow()) first.rate = rateNow();
    list.unshift(Object.assign(first, entry));
    /* (Build 33) The rows past the cap (`logCapped`: 500 rows of money, an invoice's own rows apart) go to the archive
     * first (08p-journal.js `archiveAdd`), with the Ys the audit trail holds for them: a busy phone's older payments stay findable. */
    // five hundred, so the history screen's audit reaches the start; a new entry is part of a money step (`saveMoney`)
    var kept = logCapped(list);
    if (kept.length < list.length) archiveAdd(list.filter(function (e) { return kept.indexOf(e) < 0; }), 'cap', auditYs());
    saveMoney(K.log, kept);
    // and the journal's line for it, and its fee as a line of its own
    journalTx(list[0], false);
  }

  /* History held to five hundred rows of money, newest first. An invoice's own row (NOT PAID YET, EXPIRED: 08c-units.js
   * `invoiceRowOf`) is not one of them and does not count: an open dollar receive screen asks an invoice a minute, and
   * each of those pushed a real payment out of history (review of b33/receive-keys, M2). Those rows hold to their own
   * most where they are written (`invoiceRowsHold`). */
  var LOG_ROWS_MOST = 500;
  function logCapped(list) {
    if (!Array.isArray(list) || list.length <= LOG_ROWS_MOST) return Array.isArray(list) ? list.slice() : [];
    var notes = null;
    try { notes = load('foxy.txmeta', {}); } catch (e) { notes = {}; }
    var real = 0;
    return list.filter(function (e) {
      if (invoiceOwnRow(e)) return true;
      if (e && e.hash && notes && notes[e.hash] && typeof notes[e.hash].token === 'string' && notes[e.hash].token) return true;
      real += 1;
      return real <= LOG_ROWS_MOST;
    });
  }
  function invoiceOwnRow(e) { return !!(e && e.invoice && String(e.hash || '').indexOf('inv-') === 0); }

  /* Whether history already holds an entry under this hash.
   *
   * For ecash taken offline, where the mint cannot be asked whether it has seen
   * these proofs before and the only record is this phone's own
   * (`piecesFingerprint`). Cheap: one read of a list capped at 200. */
  function txSeen(hash) {
    if (!hash) return false;
    var list = load(K.log, []);
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].hash === hash) return true;
    }
    var sess = load(K.tillSession, []);
    for (var j = 0; j < sess.length; j++) {
      if (sess[j] && sess[j].hash === hash) return true;
    }
    var out = load(K.tillOutbox, []);
    for (var k = 0; k < out.length; k++) {
      if (out[k] && out[k].hash === hash) return true;
    }
    return false;
  }

  /* A name for a particular set of pieces, the same every time and different
   * for any other set.
   *
   * Not a secret and not security: the secrets themselves never leave this
   * function, and what comes out is a short fold of them used to tell one
   * bundle of ecash from another on a phone that cannot ask a mint. Sorted
   * first, so the same pieces in a different order are the same ecash. */
  function piecesFingerprint(list) {
    var parts = (Array.isArray(list) ? list : []).map(function (p) {
      return String((p && p.secret) || '');
    }).filter(Boolean).sort().join('|');
    /* No secret, no name: '' for an empty list or pieces without secrets, never the one fold every such list would share
     * (a QUICK CODE made from it would name every one of them, 09a-payment-words.js). */
    if (!parts) return '';
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < parts.length; i++) {
      var c = parts.charCodeAt(i);
      h1 = ((h1 ^ c) * 16777619) >>> 0;
      h2 = ((h2 + c) * 2654435761) >>> 0;
    }
    return ('0000000' + h1.toString(36)).slice(-7) + ('0000000' + h2.toString(36)).slice(-7);
  }

  /* Ecash this phone has swapped in, by fingerprint, for a while.
   *
   * A payment can land here while its "paid" never reaches the payer: both
   * phones put away for a moment, the answer sent to an app that iOS had
   * suspended. The payer then shows the same payment as a code, and scanned
   * here the mint says spent, which is true and says nothing of by whom. The
   * card read "claimed already, by someone else or by this wallet", to a
   * person holding the phone that had the money. This is how the phone knows
   * it was itself: the fingerprint of what it took, the amount and when.
   * No secret is kept (`piecesFingerprint`). Two hundred, thirty days. */
  var TAKEN_KEEP_MS = 30 * 24 * 3600 * 1000;
  /* The most pieces a payment to this phone may hold (`readPayment`, a refund's `checkRefund`): every piece of one is
   * noted. */
  var PAYMENT_PROOFS_MAX = 500;
  /* And the most piece fingerprints the whole list keeps, newest first (about 17 bytes each, so some 85 KB at most beside
   * the 200 whole-token rows): past it the oldest rows keep their whole fingerprint and lose their pieces'. */
  var TAKEN_PIECES_MAX = 5000;
  function takenList() {
    var l = load(K.taken, []);
    var now = Date.now();
    return (Array.isArray(l) ? l : []).filter(function (r) {
      return r && typeof r.f === 'string' && now - (Number(r.at) || 0) < TAKEN_KEEP_MS;
    });
  }
  function noteTaken(list, sats) {
    var f = piecesFingerprint(list);
    if (!f || !(Array.isArray(list) && list.length)) return;
    var l = takenList().filter(function (r) { return r.f !== f; });
    /* and each piece's own (`p`), so a part of what was taken is known as well (`takenAnyBefore`) */
    // (every piece, up to the most a payment may hold: a replay's pieces past the 64th were not known, red team 2026-11-22)
    var each = list.slice(0, PAYMENT_PROOFS_MAX).map(function (pr) { return piecesFingerprint([pr]); }).filter(Boolean);
    l.push({ f: f, at: Date.now(), sats: Math.max(0, Math.round(Number(sats) || 0)), p: each });
    l = l.slice(-200);
    var room = TAKEN_PIECES_MAX;
    for (var i = l.length - 1; i >= 0; i--) {
      var n = Array.isArray(l[i].p) ? l[i].p.length : 0;
      if (n > room) { l[i] = Object.assign({}, l[i], { p: [] }); n = 0; }
      room -= n;
    }
    // `save`, and a refusal ignored: the money is in the pile either way (the store full, only a replay with no route is not caught)
    save(K.taken, l);
  }
  function takenBefore(list) {
    if (!(Array.isArray(list) && list.length)) return null;
    var f = piecesFingerprint(list);
    return takenList().filter(function (r) { return r.f === f; })[0] || null;
  }
  /* Whether any of these pieces was swapped in here before, the whole list or a part of it: with no route a token made of
   * some of the pieces of one already taken was taken again, 36 sats of a spent 64 + 32 + 4 (red team 2026-11-22, TAP-C2).
   * The record it is in, or null. */
  function takenAnyBefore(list) {
    if (!(Array.isArray(list) && list.length)) return null;
    var whole = takenBefore(list);
    if (whole) return whole;
    var mine = {};
    list.forEach(function (pr) { var f = piecesFingerprint([pr]); if (f) mine[f] = true; });
    return takenList().filter(function (r) {
      return Array.isArray(r.p) && r.p.some(function (f) { return mine[f] === true; });
    })[0] || null;
  }

  /* The same refusal, marked as this phone's own doing when it is.
   *
   * Marked, not reworded: the claim on a reconnect and the request's own
   * claim both read "already spent" in the message to learn that a token is
   * gone and its row can go (`claimUnclaimed`, `_requestPaid`). The screen
   * reads the mark (`claimFailed`). */
  function mineIfTaken(e, list) {
    if (!e || typeof e !== 'object') return e;
    // spent as the mint's code says it (`mintSaid`: 11001, unless its words say pending), or in words with no code
    if (!takenAlready(e, /already spent|token already|already claimed/i)) return e;
    var rec = takenBefore(list);
    if (!rec) return e;
    try { e.foxyMine = true; e.foxyTakenAt = rec.at; e.foxyTakenSats = rec.sats; } catch (x) {}
    return e;
  }

  /* Change an entry already written, by hash. A payment that is logged before
   * it is sent — because the window where nothing is known is exactly the one
   * history must not be silent for — is finished here rather than logged twice
   * under the same hash. Returns whether it found one. */
  function amendTx(hash, fields) {
    var list = load(K.log, []);
    var found = false;
    list.forEach(function (e) {
      if (!e || e.hash !== hash) return;
      /* Settling is the moment its dollars are fixed: an entry that was
       * waiting takes the price of the moment it stopped waiting. One that
       * was already settled keeps the price it has. */
      var settling = fields && fields.settled === true && e.settled !== true;
      /* The fingerprint of the pieces an entry was written with (`fp`) is its QUICK CODE's (09a-payment-words.js), the
       * payer's pieces, and is never written over: a payment taken offline, part handed on and the rest claimed later, is
       * finished with the pieces that were left, and its code changed under it (review p7). */
      var hadFp = typeof e.fp === 'string' && e.fp ? e.fp : '';
      // (Build 33) the fee before, so a fee set or changed here gets the journal's line (`journalTx`)
      var feeWas = (unitOf(e.unit) || 'sat') === 'sat' ? e.feeSats : e.feeAmount;
      Object.assign(e, fields);
      if (hadFp) e.fp = hadFp;
      // and a payment set aside (`unclaimedAside`, `unclaimedNotVerified`) that settles is set aside no longer (backlog 494 d)
      if (settling && e.setAside && !(fields && fields.setAside)) delete e.setAside;
      if ((settling || !(Number(e.rate) > 0)) && rateNow()) e.rate = rateNow();
      found = true;
      // (Build 33) the journal's line for the change
      journalTx(e, true, feeWas);
    });
    if (found) save(K.log, list);
    return found;
  }

  /* Entries from before prices were kept, given the one this phone has now.
   * It is not the price they settled at and nothing can recover that; what it
   * does is stop them moving from here on. Answers how many it stamped. */
  function stampRates() {
    var rate = rateNow();
    if (!rate) return 0;
    var list = load(K.log, []);
    var n = 0;
    list.forEach(function (e) { if (e && !(Number(e.rate) > 0)) { e.rate = rate; n += 1; } });
    if (n) {
      save(K.log, list);
      console.log('[foxy] history: ' + n + ' older entr' + (n === 1 ? 'y' : 'ies')
        + ' given today\u2019s price, so their dollars stop moving');
    }
    return n;
  }

  /* Keyset ids the connected wallet has loaded. A token from this mint decodes
   * fully; one from anywhere else falls back to metadata. */
  function keysetIdsFor(w) {
    try {
      var ks = w && (w.keysets || (w.keyChain && w.keyChain.keysets));
      if (!ks) return [];
      return (Array.isArray(ks) ? ks : Object.values(ks))
        .map(function (k) { return k && (k.id || k); })
        .filter(function (x) { return typeof x === 'string'; });
    } catch (e) { return []; }
  }

  var SHA_K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];

  function sha256(bytes) {
    var h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var m = bytes.slice(), bits = bytes.length * 8, i, t;
    m.push(0x80);
    while (m.length % 64 !== 56) m.push(0);
    m.push(0, 0, 0, 0, (bits >>> 24) & 255, (bits >>> 16) & 255, (bits >>> 8) & 255, bits & 255);
    function rr(x, n) { return (x >>> n) | (x << (32 - n)); }
    for (i = 0; i < m.length; i += 64) {
      var w = new Array(64);
      for (t = 0; t < 16; t++) w[t] = (m[i+t*4] << 24) | (m[i+t*4+1] << 16) | (m[i+t*4+2] << 8) | m[i+t*4+3];
      for (t = 16; t < 64; t++) {
        var s0 = rr(w[t-15],7) ^ rr(w[t-15],18) ^ (w[t-15] >>> 3);
        var s1 = rr(w[t-2],17) ^ rr(w[t-2],19) ^ (w[t-2] >>> 10);
        w[t] = (w[t-16] + s0 + w[t-7] + s1) | 0;
      }
      var a=h[0],b=h[1],c=h[2],d=h[3],e=h[4],f=h[5],g=h[6],hh=h[7];
      for (t = 0; t < 64; t++) {
        var S1 = rr(e,6) ^ rr(e,11) ^ rr(e,25), ch = (e & f) ^ (~e & g);
        var t1 = (hh + S1 + ch + SHA_K[t] + w[t]) | 0;
        var S0 = rr(a,2) ^ rr(a,13) ^ rr(a,22), mj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + mj) | 0;
        hh=g; g=f; f=e; e=(d+t1)|0; d=c; c=b; b=a; a=(t1+t2)|0;
      }
      h = [h[0]+a|0, h[1]+b|0, h[2]+c|0, h[3]+d|0, h[4]+e|0, h[5]+f|0, h[6]+g|0, h[7]+hh|0];
    }
    var out = [];
    h.forEach(function (x) { out.push((x>>>24)&255, (x>>>16)&255, (x>>>8)&255, x&255); });
    return out;
  }


  /* ---- a mint quote's NUT-20 key, from the words (Build 33) ------------------------------------------------------------
   *
   * An invoice's or an on-chain address's NUT-20 key was random, kept in its record and nowhere else: a phone whose data
   * was lost lost every paid invoice not yet claimed, the twelve words included. It is derived from the seed now, on the
   * phone, at m/129373'/30'/0'/0'/{index} (Foxy/Keychain/P2PK.swift `Use.quote`), the index reserved from its own count in
   * the lock keys' index file ("quote", apart from the lock keys' "next": CounterStore.swift): so a restore from the words gives the key back, once the quote's id is known (the mint's answer about a
   * quote names its key, and a walk of the path finds which index made it: `quoteKeyFind`).
   *
   * `quoteLock` makes a key in the middle of asking for an invoice and cannot wait for the phone, so a few are derived ahead
   * of time (`primeQuoteKeys`), the private halves with them: the record keeps a quote's private key whichever way it was
   * made, as it always has, and a claim signs with it there. An empty pool, a phone that does not know quote keys (one built
   * before them answers a lock key and does not say "quote"), or a key the phone's own answer does not match: a random key,
   * as before. Never no key. A quote made either way claims as it always has. */
  var QUOTE_KEY_POOL = 'foxy.quote.keypool';
  var QUOTE_KEY_WANT = 4;
  // the derivation a record's `qkv` names: 1 is m/129373'/30'/0'/0'/{qk}
  var QUOTE_KEY_VERSION = 1;
  var quoteKeysPriming = /** @type {?Promise<number>} */ (null);
  // set in a launch whose phone answered a quote key as no quote key: not asked again until the next launch
  var quoteKeysUnknown = false;
  var quoteKeyPoolChecked = false;

  /* The pool's rows this build can use: an index, its key pair, and the derivation. */
  function quoteKeyPool() {
    var raw;
    try { raw = JSON.parse(FoxyStore.getItem(QUOTE_KEY_POOL) || '[]'); } catch (e) { return []; }
    if (!Array.isArray(raw)) return [];
    return raw.filter(function (x) {
      return x && typeof x === 'object' && Number.isInteger(x.i) && x.i >= 0 && x.v === QUOTE_KEY_VERSION
        && typeof x.pub === 'string' && /^0[23][0-9a-f]{64}$/.test(x.pub)
        && typeof x.priv === 'string' && /^[0-9a-f]{64}$/.test(x.priv);
    });
  }

  /* Thrown away with the seed they came from (`clearNativeSecrets`): a quote made with one would claim (its record keeps
   * the private key) but the words now held would never give it back. */
  function dropQuoteKeyPool() {
    quoteKeyPoolChecked = false;
    if (!quoteKeyPool().length) return;
    quoteKeysStale = !save(QUOTE_KEY_POOL, []);
    if (quoteKeysStale) console.warn('[foxy] the quote keys of the old seed could not be dropped; invoices get random keys until they are');
  }
  // set when that write was refused: `takeQuoteKey` hands out nothing while it stands
  var quoteKeysStale = false;

  /* One key off the front of the pool for a quote: { privkey, pubkey, qk, qkv }, or null (the pool empty, stale, or its
   * write refused: an index taken and not written off could be handed to a second quote). */
  function takeQuoteKey() {
    /* nor before this launch's check that the pool is this seed's (`quoteKeyPoolOfThisSeed`), as `takeLockKey` waits for
     * `lockPoolChecked`: a key of words since replaced would claim (the record keeps it) and the words would never give it
     * back (review of b33/receive-keys, L1) */
    if (quoteKeysStale || !quoteKeyPoolChecked) return null;
    var pool = quoteKeyPool();
    if (!pool.length) return null;
    var one = pool[0];
    if (!save(QUOTE_KEY_POOL, pool.slice(1))) return null;
    return { privkey: one.priv, pubkey: one.pub, qk: one.i, qkv: QUOTE_KEY_VERSION };
  }

  /* Whether the pool on disk is this seed's, asked of the phone once a launch, as the lock pool is (`lockPoolOfThisSeed`):
   * its first row's public key is asked again at its index. Another seed's goes. */
  /* Checked only once a key has been compared (outside audit #2, M10): an answer with no key to compare, or none, leaves the
   * pool unchecked, so nothing is taken from it this time (an invoice gets a random key, as before) and the next priming
   * asks again. It was marked checked first, and a malformed answer handed out the pool on file whatever seed it was. */
  function quoteKeyPoolOfThisSeed(pool) {
    if (quoteKeyPoolChecked || !pool.length) { quoteKeyPoolChecked = true; return Promise.resolve(true); }
    var first = pool[0];
    return nativeJson('p2pkPubkeys', { start: first.i, count: 1, use: 'quote' }, 60000).then(function (j) {
      var theirs = String(((j && j.pubkeys) || [])[0] || '').toLowerCase();
      if (!j || j.use !== 'quote' || !/^0[23][0-9a-f]{64}$/.test(theirs)) return true;
      quoteKeyPoolChecked = true;
      if (theirs === first.pub) return true;
      console.warn('[foxy] the quote keys made ahead are another seed’s; they go, and this seed’s are made');
      /* (outside audit #3, iOS LOW) a drop that could not be written leaves them on file: stale, so none is handed out and the
       * fill starts from none (`fillQuoteKeys`), until a write lands */
      if (!save(QUOTE_KEY_POOL, [])) quoteKeysStale = true;
      return false;
    }, function () { return true; });
  }

  /* The pool filled to QUOTE_KEY_WANT. Resolves how many it holds and never rejects: every caller's answer to "none" is a
   * random key, as before. Not on a page with no phone under it, nor while the seed is changing. */
  function primeQuoteKeys() {
    if (quoteKeysPriming) return quoteKeysPriming;
    if (quoteKeysUnknown || !bridged()) return Promise.resolve(quoteKeyPool().length);
    /* Asked first, once a launch, with a peek that moves nothing: a phone built before quote keys answers it as a lock-key
     * peek, without `use`, and is asked no more this launch. A reservation asked of it cost lock indices every launch
     * (review of b33/receive-keys, L2). */
    var peek = quoteKeysPeeked ? Promise.resolve(true) : nativeJson('p2pkReserve', { count: 0, use: 'quote' }, 60000).then(function (j) {
      if (!j || j.use !== 'quote') {
        quoteKeysUnknown = true;
        console.log('[foxy] this phone does not derive quote keys; invoices keep random keys');
        return false;
      }
      quoteKeysPeeked = true;
      return true;
    });
    var run = peek.then(function (knows) {
      if (!knows) return quoteKeyPool().length;
      return quoteKeyPoolOfThisSeed(quoteKeyPool()).then(function () { return fillQuoteKeys(); });
    }).then(function (n) { return n; }, function (e) {
      console.warn('[foxy] quote keys were not made ahead:', (e && e.message) || e);
      return quoteKeyPool().length;
    });
    quoteKeysPriming = run;
    run.then(function () { quoteKeysPriming = null; });
    return run;
  }
  // this launch's phone has said it derives quote keys (`primeQuoteKeys`' peek)
  var quoteKeysPeeked = false;

  /* The pool topped up to QUOTE_KEY_WANT, once the pool is known to be this seed's. */
  function fillQuoteKeys() {
    return Promise.resolve().then(function () {
      var have = quoteKeysStale ? [] : quoteKeyPool();
      if (have.length >= QUOTE_KEY_WANT) return have.length;
      var want = QUOTE_KEY_WANT - have.length;
      var epoch = secretEpoch;
      return nativeJson('p2pkReserve', { count: want, use: 'quote' }, 60000).then(function (j) {
        var start = j && j.start, pubs = (j && j.pubkeys) || [];
        if (!j || j.use !== 'quote') {
          // a phone that does not know quote keys answered lock keys: those indices are spent, and nothing is kept
          quoteKeysUnknown = true;
          console.log('[foxy] this phone does not derive quote keys; invoices keep random keys');
          return quoteKeyPool().length;
        }
        if (!Number.isInteger(start) || start < 0 || !Array.isArray(pubs) || pubs.length !== want) {
          throw new Error('primeQuoteKeys: the reservation was not for what was asked');
        }
        // each private half, one at a time, held to the public key the reservation answered
        var got = [];
        var chain = Promise.resolve();
        pubs.forEach(function (pub, k) {
          chain = chain.then(function () {
            return nativeJson('p2pkKey', { index: start + k, use: 'quote' }, 60000).then(function (kj) {
              var p = String((kj && kj.pubkey) || '').toLowerCase();
              var s = String((kj && kj.privkey) || '').toLowerCase();
              if (!kj || kj.use !== 'quote' || kj.index !== start + k || p !== String(pub).toLowerCase()
                  || !/^[0-9a-f]{64}$/.test(s)) {
                throw new Error('primeQuoteKeys: p2pkKey ' + (start + k) + ' was not the one reserved');
              }
              got.push({ i: start + k, v: QUOTE_KEY_VERSION, pub: p, priv: s });
            });
          });
        });
        return chain.then(function () {
          // the seed changed while the phone answered: these are the old one's
          if (epoch !== secretEpoch) return quoteKeyPool().length;
          // read again: a quote may have taken one meanwhile
          var pool = (quoteKeysStale ? [] : quoteKeyPool()).concat(got);
          if (!save(QUOTE_KEY_POOL, pool)) {
            console.warn('[foxy] the quote keys made ahead could not be kept; invoices get random keys until a write lands');
            return quoteKeyPool().length;
          }
          quoteKeysStale = false;
          return pool.length;
        });
      });
    });
  }

  /* The index and private key of the quote key `pubkey`, found by walking the quote path (a restore: the record that said
   * which index made it is gone). Quote keys have an index of their own on the phone, with no end short of 2^31 − 1 (review
   * of b33/receive-keys, H2), so the walk cannot cover it all; it goes where the key is likely to be:
   *
   *   1. the index a caller knows (`opts.index`: a history row's or a report's `qk`, never a private key), and its neighbours;
   *   2. back from the newest index this phone knows (the quote keys' `next`, which is the lock keys' `next` where no quote
   *      key was made yet: the first Build 33 candidates' quote keys came from the lock keys' own index, and are below it),
   *      QUOTE_WALK_SPAN of them;
   *   3. on from it, as far again (a new phone restored from the words knows a low index, and the old phone's keys are above).
   *
   * `opts.further` k (1, 2, …) walks the k-th span beyond those instead: the "search further" of FIND LOST MONEY, exactly
   * QUOTE_WALK_SPAN keys a tap (leftovers fix L3): half below what was walked and half above, and where the indexes below run
   * out at 0, the rest above.
   * Resolves { key: { index, privkey, pubkey } or null, more: whether a further span is left to walk }. A phone that does not
   * derive quote keys: { key: null, more: false }. 300 public keys a question, so a span is 334 questions at most. */
  var QUOTE_WALK_STEP = 300;
  var QUOTE_WALK_SPAN = 50000;
  // the last normal BIP-32 index, P2PK.lastIndex
  var QUOTE_INDEX_LAST = 0x7FFFFFFF;
  function quoteKeyFind(pubkey, opts) {
    var o = opts || {};
    var want = String(pubkey || '').toLowerCase();
    var none = { key: null, more: false };
    if (!/^0[23][0-9a-f]{64}$/.test(want) || !bridged()) return Promise.resolve(none);
    var span = Math.max(1, Math.min(QUOTE_WALK_SPAN, Math.round(Number(o.span) || QUOTE_WALK_SPAN)));
    var band = Math.max(0, Math.floor(Number(o.further) || 0));
    var notQuote = false;
    // one range [start, start + count): the key's index in it, or -1
    var look = function (start, count) {
      return nativeJson('p2pkPubkeys', { start: start, count: count, use: 'quote' }, 60000).then(function (j) {
        if (!j || j.use !== 'quote') { notQuote = true; return -1; }
        var at = (j.pubkeys || []).map(function (k) { return String(k).toLowerCase(); }).indexOf(want);
        return at < 0 ? -1 : start + at;
      });
    };
    // [lo, hi) walked downward (`down`) or upward, a question at a time; the index found, or -1
    var walk = function (lo, hi, down) {
      var step = function (edge) {
        if (notQuote || (down ? edge <= lo : edge >= hi)) return Promise.resolve(-1);
        var count = Math.min(QUOTE_WALK_STEP, down ? edge - lo : hi - edge);
        var start = down ? edge - count : edge;
        return look(start, count).then(function (i) { return i >= 0 ? i : step(down ? start : start + count); });
      };
      return step(down ? hi : lo);
    };
    var keyAt = function (index) {
      return nativeJson('p2pkKey', { index: index, use: 'quote' }, 60000).then(function (kj) {
        if (!kj || kj.use !== 'quote' || String(kj.pubkey || '').toLowerCase() !== want || !/^[0-9a-f]{64}$/i.test(String(kj.privkey || ''))) {
          return none;
        }
        return { key: { index: index, privkey: String(kj.privkey).toLowerCase(), pubkey: want }, more: false };
      });
    };
    return nativeJson('p2pkReserve', { count: 0, use: 'quote' }, 60000).then(function (j) {
      if (!j || j.use !== 'quote') return none;
      var top = Math.max(0, Math.round(Number(j.next) || 0));
      var hint = Number(o.index);
      // the index a caller knows first, with a question's worth around it
      var first = (band === 0 && Number.isInteger(hint) && hint >= 0 && hint <= QUOTE_INDEX_LAST)
        ? look(Math.max(0, Math.min(hint - 2, QUOTE_INDEX_LAST - 4)), 5) : Promise.resolve(-1);
      var downHi = Math.max(0, top), downLo = Math.max(0, top - span);
      var upLo = Math.min(QUOTE_INDEX_LAST + 1, top), upHi = Math.min(QUOTE_INDEX_LAST + 1, top + span);
      if (band > 0) {
        /* beyond the first walk ([top − span, top + span)), the keys below it and above it taken half a span each a tap until
         * the ones below run out: tap k walks the k-th span of that order, so exactly `span` keys */
        var below = Math.max(0, top - span), half = Math.floor(span / 2);
        var downBy = function (k) { return Math.min(below, k * half); };
        var upBy = function (k) { return k * span - downBy(k); };
        downHi = below - downBy(band - 1); downLo = below - downBy(band);
        upLo = Math.min(QUOTE_INDEX_LAST + 1, top + span + upBy(band - 1)); upHi = Math.min(QUOTE_INDEX_LAST + 1, top + span + upBy(band));
      }
      return first.then(function (i) {
        return i >= 0 ? i : walk(downLo, downHi, true);
      }).then(function (i) {
        return i >= 0 ? i : walk(upLo, upHi, false);
      }).then(function (i) {
        if (i >= 0) return keyAt(i);
        return { key: null, more: !notQuote && (downLo > 0 || upHi <= QUOTE_INDEX_LAST) };
      });
    }, function () { return none; });
  }

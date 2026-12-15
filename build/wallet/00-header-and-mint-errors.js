/* foxy-wallet.js — ecash edition
 *
 * Same public surface as the LNbits version, so the screens and the patcher
 * do not change: connect / balanceSats / invoice / watch / pay / payLnurl /
 * transactions / rate / classify / amountOf / qr / book / tag / share / scan.
 *
 * Load order:
 *   <script src="qrcode.js"></script>
 *   <script src="cashu-ts.js"></script>          defines window.CashuTS
 *   <script src="foxy-wallet.js"></script>      this file, renamed
 *
 * WHAT IS DIFFERENT, AND IT MATTERS
 *
 * There is no account. Your balance is a pile of ecash proofs in the page's store
 * on this device, and no server holds a copy. The backup is the seed, the
 * twelve words: with the mint's records they rebuild every proof derived from
 * them (imported proofs are not). exportProofs() is a copy of the proofs held
 * now, not a backup.
 *
 * Receiving takes two steps. The mint issues a quote and an invoice; once the
 * invoice is paid, this wallet has to claim the proofs. The mint cannot do it
 * alone — the blinding secrets live here — so an unclaimed quote sits at the
 * mint until the app comes back. sweepQuotes() handles that on connect, on
 * resume, and when a route comes up after a sweep was held for want of one;
 * but a quote that expires first may be lost.
 *
 * The mint is custodian. Keep the balance small.
 */
(function () {
  'use strict';

  /* Storage versions.
   *
   * `foxy.schema` is how many of the steps below this device's storage has
   * been through. They run in order, before anything else touches storage,
   * and the number moves past a step only once it has finished — so a launch
   * that dies halfway runs the rest next time. Each step is also idempotent.
   * A shipped step is never edited: a change to storage is a new step at the
   * end.
   *
   * Storage from a newer Foxy — a number higher than this build has steps —
   * is left as it is. Nothing is migrated, the wallet's writes are refused and
   * no mint is contacted (assertRoute), so an older build installed over a
   * newer one cannot rewrite data in a shape it does not understand.
   *
   * Three moves are not steps, because they need what storage alone does not
   * have at launch. All are idempotent:
   *   the single proof pile moves under the first mint that connects
   *     (migrateProofs, which needs that mint's address)
   *   words an older install kept in localStorage go to the phone once it
   *     answers (migrateWordsOnce), and so do its counters (importCountersOnce)
   */
  var SCHEMA_KEY = 'foxy.schema';
  var SCHEMA_STEPS = [
    /* 1. flash.* -> foxy.*
     *
     * Every key was named after the app this was forked from. Renaming them
     * without moving the values would hide the seed and the proofs rather than
     * delete them: the app would find nothing, start empty, and the money would
     * sit in localStorage under names nothing reads. A value already under the
     * new name is kept. */
    function renameFlashKeys() {
      var old = [];
      for (var i = 0; i < FoxyStore.length; i++) {
        var k = FoxyStore.key(i);
        if (k && k.indexOf('flash.') === 0) old.push(k);
      }
      old.forEach(function (k) {
        var to = 'foxy.' + k.slice(6);
        if (FoxyStore.getItem(to) === null) {
          FoxyStore.setItem(to, /** @type {string} */ (FoxyStore.getItem(k)));   // k was just listed
        }
        FoxyStore.removeItem(k);
      });
      if (old.length) console.log('[foxy] moved', old.length, 'keys from flash.* to foxy.*');
    },
    /* 2. The removed P2PK scheme's refund-key counter, left on older installs. */
    function dropP2pkRefundCounter() {
      FoxyStore.removeItem('foxy.p2pk.refundn');
    },
  ];
  var SCHEMA = SCHEMA_STEPS.length;
  var storageNewer = false;
  var STORAGE_NEWER = 'This wallet was last used by a newer version of Foxy. ' +
    'Update Foxy to use it; this version will not change it.';

  (function migrateStorage() {
    try {
      var at = parseInt(FoxyStore.getItem(SCHEMA_KEY) || '0', 10) || 0;
      if (at > SCHEMA) {
        storageNewer = true;
        console.warn('[foxy] storage is at version', at, 'and this build knows', SCHEMA,
                     '— leaving it untouched and refusing writes');
        return;
      }
      for (var v = at; v < SCHEMA; v++) {
        SCHEMA_STEPS[v]();
        FoxyStore.setItem(SCHEMA_KEY, String(v + 1));
      }
    } catch (e) {
      console.warn('[foxy] storage migration failed; the rest runs next launch:', e);
    }
  }());

  /* Stores an earlier build kept for features Foxy no longer has, read by nothing now: removed at every boot (a lookup
   * each, nothing once they are gone). Not a schema step, so a phone can still go back to a build that knows fewer steps.
   * The push wake's and the private LNURL's (the lock-key rows those codes were filed under stay: their keys are the
   * seed's), and the messages between Ecash IDs: the conversations, what waited to go, and the first messages read. The
   * list of shops a phone collected sales for (`foxy.shops`) is kept: a return to Build 26 needs it to take what a shop's
   * old engine still holds (08g-shop-left.js). */
  var RETIRED_STORES = ['foxy.wake', 'foxy.lnurl.codes', 'foxy.msg.threads', 'foxy.msg.outbox', 'foxy.msg.seen'];
  /* A shop's collection that an earlier build left part done (`foxy.shop.runs`) is the one record of what each collaborator
   * was still owed and of a sale it was minting when it stopped; 08g-shop-left.js takes that sale back and shows who is
   * owed, once. Kept until the wallet is erased; removed only when it records nothing, as a collection that finished
   * left it. */
  var RETIRED_UNLESS_FILLED = ['foxy.shop.runs'];
  (function dropRetiredStores() {
    if (storageNewer) return;
    RETIRED_STORES.forEach(function (k) { try { FoxyStore.removeItem(k); } catch (e) {} });
    RETIRED_UNLESS_FILLED.forEach(function (k) {
      try {
        var v = FoxyStore.getItem(k);
        if (v === null) return;
        var o = null;
        try { o = JSON.parse(v); } catch (e) { o = null; }
        if (o === null || typeof o !== 'object' || !Object.keys(o).length) FoxyStore.removeItem(k);
      } catch (e) {}
    });
  }());

  var K = {
    mint: 'foxy.cashu.mint',
    proofs: 'foxy.cashu.proofs',
    quotes: 'foxy.cashu.quotes',     // issued but not yet claimed
    log: 'foxy.cashu.log',           // local history; a mint keeps none
    move: 'foxy.cashu.move',         // transfers between mints, mid-flight: a list
    carry: 'foxy.cashu.carry',       // payments taken at a payer's mint, to be brought home
    atRisk: 'foxy.cashu.atrisk',     // ecash another phone has seen and refused: in the pile, flagged, until swapped
    taken: 'foxy.cashu.taken',       // fingerprints of ecash this phone has swapped in, to say so when it is offered again
    mints: 'foxy.cashu.mints',       // every mint this device has connected to
    mintsUsed: 'foxy.cashu.mints.used', // the same, never pruned: a switch back to one is not scanned
    mintsChosen: 'foxy.cashu.mints.chosen', // the mints the person chose (a switch, a pass of the lock), not a visit's
    /* The mints the keeper removed from the list (SWITCH MINT's bin, 27-render-mints-restore-backup.js): a shipped mint is
     * on every phone's list, so its removal is written here, and it stays off until it is chosen again (the gate) or money
     * at it is taken (a visit). Not money: the pieces of a mint removed with too little to move stay in their pile. */
    mintsHidden: 'foxy.cashu.mints.hidden',
    /* A removed mint that money came back to (a receive or a take-back landing in its pile): on the list again, as a mint
     * visited is, and not the phone's own until it is chosen through the gate, a shipped one too. */
    mintsReturned: 'foxy.cashu.mints.returned',
    mintNodes: 'foxy.cashu.mint.nodes', // each mint's Lightning node, from invoices it made
    tokenWatch: 'foxy.cashu.token.watch', // tokens being watched until redeemed: Ys, amount, mint
    outtok: 'foxy.cashu.outtoken',   // a token made but not yet handed over
    backed: 'foxy.backed.up',        // the seed has been written down and verified
    split: 'foxy.split.pending',     // a bill being collected, across launches
    melting: 'foxy.cashu.melting',   // proofs handed to a melt that is still routing
    quarantine: 'foxy.cashu.quarantine',  // proofs the mint called spent that cannot be re-derived
    quotesOld: 'foxy.cashu.quotes.old',   // unpaid invoices past the list's cap, still swept
    imported: 'foxy.cashu.imported',      // secrets that arrived from elsewhere, so a restore cannot rebuild them
    audit: 'foxy.cashu.audit',            // what each payment consumed and produced, for working out what went wrong
    swaps: 'foxy.cashu.swaps',            // output counter ranges of swaps whose answer has not arrived
    held: 'foxy.cashu.held',
    topUpFees: 'foxy.cashu.topupfees',    // per mint, the input fees its top-up swaps have cost              // the inputs of those swaps, out of the pile until the mint says
    onchain: 'foxy.cashu.onchain',        // addresses to be paid into this wallet (NUT-30), and what has been issued
    onchainOut: 'foxy.cashu.onchain.out', // payments handed to the mint to broadcast, until they confirm
    reserves: 'foxy.cashu.reserves',      // what each mint held back as a routing reserve last time
    meltShort: 'foxy.cashu.melt.short',   // mints that once kept part of a melt's change: paid only the need there
    mintCache: 'foxy.cashu.mint.cache',   // each mint's keysets and info, so a phone with no route can still hold a wallet
    keysetHomes: 'foxy.cashu.keyset.homes', // each counter slot's first mint, so a walk elsewhere skips it (`noteKeysetHome`)
    walkEnds: 'foxy.cashu.walk.ends',     // where a restore's walk at a mint really ended, for its first "already signed" (`walkEndJump`)
    /* Pieces a restore found with no proof from a mint that says it proves its signatures (NUT-12): kept here, out of the
     * balance, never swapped by Foxy on its own, for the person to act on later (`setAsideKeep`, 13-restore.js). Money,
     * perhaps: an honest mint's older signatures, made before it kept proofs. */
    unprovedAside: 'foxy.cashu.unproved.aside',
    rate: 'foxy.price.last',              // the last bitcoin price this phone was told, and when
    line: 'foxy.price.line',              // the last price line the chart drew, and when: so a launch with no route has one to draw
    /* Two balances at one mint (sat and usd). What the person said they want
     * to hold ('dollars', 'bitcoin', 'both'). A choice, not money: a wipe of
     * the seed removes it with every other foxy. key. `recv` and `send` are no
     * longer read or written (every receive and send asks which balance); they
     * are named so that a wipe still removes what an older build kept there.
     * The choice is each mint's: { all, at: { mint: hold }, kept: { mint: n } }
     * (16b-two-balances.js, `holdBook`); a bare string, what builds before
     * kept, is `all`, read for a mint never asked. */
    hold: 'foxy.wallet.hold',
    recv: 'foxy.wallet.recv',
    send: 'foxy.wallet.send',
    unitSwap: 'foxy.cashu.unitswap',      // swaps between the two units at one mint, until both legs have landed
    /* Sats paid to a dollars wallet, to be swapped into dollars once they are
     * in the pile: one record per payment, by request id (08c-units.js,
     * `convertOwe`). A choice carried out, not money: the sats are on their
     * own row and in the pile, and this only says what is still to be done
     * with them. */
    convert: 'foxy.cashu.convert',
    /* What this phone takes with no route before it settles (07-request-delivery.js, `tillCaps`): the
     * figures the person set, in sats. And the secret behind this phone's name as a payer, one name for each
     * receiver with no route to count (`payerTag`). */
    tillCaps: 'foxy.till.caps',
    payerTag: 'foxy.payer.tag',
    // this phone's own, as a receiver, on its offer while it has no route (`tillTag`)
    tillTag: 'foxy.till.tag',
    /* Point of sale (08d-till.js). A keeper's cashier codes, each with the public key payments to it are locked to and the
     * Nostr key they are sent to (whose private half the phone keeps in the Keychain, never here); the secrets of what
     * came in by them, so a delivery read twice is taken once; and what came while the phone was at another mint. */
    tillPasses: 'foxy.till.passes',
    tillSeen: 'foxy.till.seen',
    tillInbox: 'foxy.till.inbox',
    /* The keeper's per-sale keys: each request or invoice a cashier makes is locked to the code's key moved by a nonce
     * of its own (08d-till.js `tillSaleKey`); a delivery names the nonce, and the moved key and its move are kept here,
     * keyed by the moved key, so whatever spends that ecash later finds its private key (`lockKeyMatching`). */
    tillSales: 'foxy.till.sales',
    /* A cashier's: every sale key it put in a request, with its nonce, for its code's life and the week after, so a
     * payment locked to it is still taken however long after its request closed (08d-till.js `tillIssuedKeep`). */
    tillIssued: 'foxy.till.issued',
    /* A cashier's: the code it works the till by, the mint it banks at, to go back to, and what it took for the keeper,
     * locked to the keeper's key, until it is sent. The outbox is the keeper's money: written with mustSave. */
    tillCashier: 'foxy.till.cashier',
    tillHome: 'foxy.till.home',
    // the keeper's own mint while its till runs at another (`tillKeeperOpen`)
    tillKeeperHome: 'foxy.till.keeper.home',
    // the keeper's till while it runs: the mints it takes payments at, and the default among them (`tillKeeperOpen`)
    tillKeeper: 'foxy.till.keeper',
    tillOutbox: 'foxy.till.outbox',
    // the guest (cashier) phone's current session sales (shown only during the session; erased on exit or code end)
    tillSession: 'foxy.till.session',
    // fingerprint-only dedup for ecash taken at a guest till, kept until the code ends (no amounts or details)
    tillSeenFp: 'foxy.till.seen.fp',
    /* Tips at the till (08f-till-tips.js): the keeper's answer as its till opened (whether, and to whom); every code
     * made, kept to list under PAST after its row and keys are gone; the tips being passed on to Ecash IDs, each a
     * payment still to make from the keeper's balance; what is too small to send yet, per ID; and the sales whose tip
     * was passed on already, so a sale is never tipped twice. */
    tillTips: 'foxy.till.tips',
    tillPassLog: 'foxy.till.passes.log',
    tillTipJobs: 'foxy.till.tips.jobs',
    tillTipCarry: 'foxy.till.tips.carry',
    tillTipSales: 'foxy.till.tips.sales',
    /* and, per cashier code and sale nonce, what its deliveries said of the sale and how much tip was passed on for it, so a
     * sale sent in several deliveries is held to one tip (08f-till-tips.js `tipNonceTake`, neon CRIT-03) */
    tillTipNonces: 'foxy.till.tips.nonces',
    /* The Ecash ID (08e-cashu-id.js): what this phone sent to a contact, locked to a one-time key of theirs with a
     * refund key of its own, until the mint says it was collected or its locktime brings it back (money: mustSave);
     * the secrets of what came in (hashed), so a delivery read twice is taken once; and what came while it could not be taken. */
    cidOutbox: 'foxy.cid.outbox',
    cidSeen: 'foxy.cid.seen',
    cidInbox: 'foxy.cid.inbox',
    /* and what came at a mint this phone does not use too small to be worth crossing home, waiting for more there; and when
     * this phone last asked such a mint about a delivery, five an hour */
    cidOffers: 'foxy.cid.offers',
    cidForeign: 'foxy.cid.foreign',
    /* Last well-known LNURL-pay answer for Lightning addresses this wallet has paid: lets a repeat payment go straight
     * to the callback without asking /.well-known/lnurlp again. Cleared with history and on wipeDevice. */
    lnurlPaid: 'foxy.lnurl.paid',
  };

  /* A day. Bitcoin seldom moves more than a few percent in one; past that the
   * figure is a guess, and a payment worked out from it is a guess at the
   * amount (`priceTooOld`). */
  var PRICE_TOO_OLD_MS = 24 * 60 * 60 * 1000;

  /* The price line kept for a launch with no route (`_keepLine`, `keptLine`).
   *
   * Fewer rows than the first is not a line, and more than the second is not
   * what the price source answers (it sends 720 at most). Past either, nothing
   * is kept and nothing is read, rather than a line cut down to fit: the count
   * is the source's own. */
  var LINE_ROWS_MIN = 4;
  var LINE_ROWS_MAX = 1000;

  /* On chain (16a-onchain.js).
   *
   * The floor is Foxy's own as well as the mint's: below the mint's
   * `min_amount` a payment does not count towards the quote and cannot be got
   * back (NUT-30), and a mint that advertises a wrong figure — one advertising
   * 1 sat, under Bitcoin's own dust limit, has been seen in the wild — would
   * otherwise send someone's money nowhere.
   *
   * An address has no expiry at this mint and can be paid any number of times,
   * so every address on file is asked about for as long as it is on file, and
   * every record that holds a key stays on file. What its age changes is how
   * often it is asked about (`onchainEvery`): as often as ever for the first
   * week (ONCHAIN_WATCH_DAYS), about once a day up to a month
   * (ONCHAIN_DAILY_DAYS), about once a week after that. One pass asks about
   * ONCHAIN_ASK_MAX at most, and the rest wait for the passes after it.
   *
   * Every RECEIVE > ON-CHAIN makes a new address, and none is shown twice. The
   * list is bounded by making old quiet records small (`onchainSlim`), never by
   * dropping a key.
   */
  var ONCHAIN_OWN_FLOOR = 10000;
  var ONCHAIN_WATCH_DAYS = 7;
  var ONCHAIN_DAILY_DAYS = 30;
  var ONCHAIN_ASK_MAX = 8;
  // a payout's change restore answered 404 with no code at a mint that lists NUT-09: final only this long after the first (16a `onchainFollow`)
  var ONCHAIN_RESTORE_404_APART = 24 * 3600 * 1000;

  /* Claims in flight, by quote id: everything that asks about the same invoice
   * at the same moment shares one answer (FoxyWallet.claim). */
  var claiming = {};

  /* How many times a paid quote is claimed automatically before Foxy stops
   * and leaves it to the person (noteClaimTrouble, `gaveUp`). */
  var CLAIM_TRIES_MAX = 10;

  /* The refusals that mean nothing left the phone.
   *
   * Every one of these is thrown or returned before a request is sent:
   * Route.refusal (Foxy/Network/Route.swift) when the native side has no
   * route, and assertRoute's two when the page knows there is none. Smoke
   * check 30d holds the first in step with the Swift.
   *
   * They matter because CLAIM_TRIES_MAX counts failures, and it counts them to
   * bound the counter ranges a mint is asked to sign and never does — a long
   * enough run of those hides later ecash from a restore. A claim that was
   * never sent reserved nothing and bought none of that harm, and ten of them
   * across badly-timed wakes would file a PAID invoice as given up and stop
   * asking for money sitting at the mint.
   *
   * Listed rather than guessed at, and the default is to count: an
   * unrecognised failure spends a try exactly as it always has. Getting this
   * list wrong can only be as bad as the behaviour before it. */
  /* Working offline, in the person's words rather than Tor's.
   *
   * Every refusal in offline mode used to say "Foxy is still connecting to Tor",
   * which is both wrong and unhelpful: nothing is connecting, because they asked
   * it not to. Named once here so the list below and `assertRoute` cannot drift
   * apart — a refusal missing from this list spends a NUT-13 counter and one of
   * the receive screen's three tries on a request that never left. */
  var OFFLINE_REFUSAL = 'Foxy is working offline. This needs a connection \u2014 tap OFFLINE to reconnect.';
  /* And the same refusal while a connection is on its way. Foxy opens on the
   * home screen and works offline until Tor is up, with a banner that says
   * SECURING YOUR CONNECTION: there is no OFFLINE to tap, and nothing for the
   * person to do but wait the few seconds it takes. */
  var SECURING_REFUSAL = 'Foxy is securing its connection. Try again in a moment.';

  var NEVER_SENT = [
    'Foxy is not connected to Tor.',
    'Tor is reconnecting. Try again in a moment.',
    'Foxy is still connecting to Tor.',
    OFFLINE_REFUSAL,
    SECURING_REFUSAL,
    /* The store's own refusal: a request held because what was written before it is not yet on disk, and answered
     * refused when the store could not save it (Web/foxy-store.js, Foxy/WebStore/StoreGate.swift). It never left. */
    FoxyStore.REFUSED,
  ];

  /* True only when this failure is known to have asked the mint nothing. */
  /* `unsent` is tagged where a request was refused before it left, and only
   * there: a write its record needed was refused (`mustSave`'s third
   * argument, `roomFor`), the phone refused its counters (`unsentFromPhone`),
   * the last gate where a swap or a melt leaves found its record not on disk
   * (`onLabel`), or the wallet refused a payment before asking the mint
   * anything (a card's pieces gone or short, 16-sending.js and
   * 16a-onchain.js). Each was read where it is thrown. */
  function neverSent(e) {
    if (!e || typeof e !== 'object') return false;
    if (e.noCounters) return true;                // tagged where it was thrown
    if (e.unsent) return true;
    return NEVER_SENT.indexOf(String(e.message || '')) >= 0;
  }

  /* Quotes claimed a moment ago, by id, with when.
   *
   * A successful claim deletes its record, and the next thing to ask about that
   * quote then finds nothing on file and says "that invoice is not on this
   * device — restoring from your twelve words will find it". The money is
   * already in the balance; the sentence is frightening and wrong. `claim`
   * shares an answer between callers arriving at the same moment, but not
   * between one that has finished and one that starts just after — the split
   * reconcile asking about a row the screen's watcher has just collected, which
   * is what a phone showed twice in testing.
   *
   * Two minutes is long enough for any watcher or sweep still in flight, and
   * short enough that a quote genuinely gone reports itself honestly. */
  var CLAIMED_JUST_NOW_MS = 120000;
  var claimedJustNow = {};

  function noteClaimed(quoteId, sats) {
    claimedJustNow[quoteId] = { at: Date.now(), sats: Number(sats) || 0 };
    Object.keys(claimedJustNow).forEach(function (k) {
      if (Date.now() - claimedJustNow[k].at > CLAIMED_JUST_NOW_MS) delete claimedJustNow[k];
    });
  }

  function claimedMomentsAgo(quoteId) {
    var hit = claimedJustNow[quoteId];
    if (!hit) return null;
    if (Date.now() - hit.at > CLAIMED_JUST_NOW_MS) { delete claimedJustNow[quoteId]; return null; }
    return hit;
  }

  /* The most a mint will take in one array (NUT-06 `max_array_length`).
   *
   * CDK 0.18 and Nutshell 0.21 started advertising it; older mints do not, and
   * a mint may set it low. cashu-ts reads it and chunks its own checkstate and
   * batchRestore by it — but Foxy has two paths of its own that do not go
   * through cashu-ts: the restore walk, which batches by RESTORE_BATCH, and
   * the sent-token watch, which POSTs every one of a token's Ys to
   * /v1/checkstate itself. Either would be refused whole by a mint with a cap
   * below what Foxy sent, and a refused restore batch ends the walk.
   *
   * 500 is what cashu-ts falls back to for a mint that says nothing, so a mint
   * that has never advertised a cap behaves exactly as it did before. */
  function mintArrayCap(w) {
    var n = Number(w && w.maxArrayLength);
    return Number.isSafeInteger(n) && n > 0 ? n : 500;
  }

  /* `list` in pieces of at most `size`, each handed to `run` in turn, the
   * answers concatenated. One at a time: these go to a mint over Tor. */
  function inChunks(list, size, run) {
    var all = (Array.isArray(list) ? list : []).slice();
    var step = Math.max(1, Math.floor(size) || 1);
    if (all.length <= step) return Promise.resolve(run(all));
    var out = [];
    var chain = Promise.resolve();
    for (var i = 0; i < all.length; i += step) {
      (function (part) {
        chain = chain.then(function () {
          return Promise.resolve(run(part)).then(function (got) {
            out = out.concat(Array.isArray(got) ? got : []);
          });
        });
      }(all.slice(i, i + step)));
    }
    return chain.then(function () { return out; });
  }

  /* The bill reconcile in flight, if one is. splitReconcile asks the mint
   * about every unpaid row, and two callers reach it by different doors —
   * the history list (guarded) and resumeSplit (not) — so a screen opening
   * beside a resume ran the whole walk twice, a second or less apart. On a
   * phone in testing: three rows, two reconciles 0.745s apart, and
   * the same quote asked three times inside a second. Everyone asking now
   * shares the first walk, the way FoxyWallet.claim shares the first claim. */
  var reconciling = null;

  /* The melt sweep in flight, if one is.
   *
   * sweepMelts reads the held-melt list as it starts, so a second call that
   * arrives while the first is working finds the list already drained and
   * answers []. The proof lock does not help: it makes the second call WAIT
   * for the first and then run against an empty list, which is exactly the
   * wrong answer — the melts did settle, and its caller is told none did.
   * Everyone asking now shares the first walk and gets the same list back.
   *
   * This is why the lock wraps _sweepMeltsOnce and not sweepMelts: the
   * sharing has to happen before the waiting, or there is nothing left to
   * share by the time the second caller is let through. */
  var sweeping = null;
  /* Held melts the phone's NUT-17 socket was asked to follow (`_meltPushWatch`, build 30): the mint each was asked at, by
   * quote. Asked once a quote, never again, so a socket that fails or ends cannot loop. */
  var meltPushAt = {};

  /* The quote sweep in flight, if one is: { mint, run }.
   *
   * A connect and a route coming up can both start one in the same second,
   * and each asks the mint about every invoice on file. `claim` shares a claim
   * already on its way, but a second walk that starts just after the first has
   * claimed asks again and restores what it finds. A second call while one
   * walk is running at the same mint now gets that walk's answer instead. */
  var quoteSweep = null;
  /* A quote sweep was asked for while there was no route, so it asked nothing.
   *
   * A return from the background runs the sweep at once, and Tor is
   * usually still a few seconds from up: the sweep said it was held, and
   * nothing ran it again. Paid invoices then sat unclaimed until something
   * else connected the wallet, such as a mint switch. Set here, cleared when a
   * sweep really starts, and read when a route comes up (`_privacy`). */
  var quoteSweepHeld = false;
  var meltSweepHeld = false;
  var swapRecoverHeld = false;
  var swapRecovering = /** @type {?Promise<Array<any>>} */ (null);
  /* The walk of the other mints' invoices in flight, if one is (`_sweepAway`), and the mints it could not reach
   * lately: canonical address → when it may be asked again. */
  var awaySweep = /** @type {?Promise<Array<any>>} */ (null);
  var awayDown = /** @type {!Object<string, number>} */ ({});
  var AWAY_DOWN_MS = 5 * 60 * 1000;
  /* An unpaid invoice whose record has no expiry, the mint's or its own (`keepQuote`; records written before Build 29 at a mint
   * that gives none): past QUOTE_QUIET_MS old it is asked about once a launch, not on every sweep, and past QUOTE_GONE_MS
   * old and still unpaid it is dropped, as one past its expiry is. A phone's log (2026-11-28) had 24 such invoices of a day
   * before asked six to nine times each, about 190 questions to the mint a session. An hour: a BOLT11 invoice with no
   * expiry of its own lapses in one, and the phone's Lightning invoices nearly all lapse within a day. Seven days: no
   * Lightning node's own default is longer. `quoteQuietAsked`: the ones asked once already since this page loaded. */
  var QUOTE_QUIET_MS = 60 * 60 * 1000;
  var QUOTE_GONE_MS = 7 * 24 * 3600 * 1000;
  var quoteQuietAsked = /** @type {!Object<string, boolean>} */ ({});
  /* An invoice a card paid the screen of (`quoteSidelined`): when the sweep last heard it UNPAID, by quote. Asked at the first sweep
   * after the card paid, and then not again for QUOTE_SIDELINED_AGAIN_MS: someone may still pay the code that was on the screen,
   * and that payment is claimed in this launch, at the first return sweep after it, not only at the next launch (review of
   * b30/speed5, L5); and ten such invoices are not asked on every return. */
  var QUOTE_SIDELINED_AGAIN_MS = 10 * 60 * 1000;
  var quoteSideAsked = /** @type {!Object<string, number>} */ ({});
  /* An invoice record that is old, has no expiry known, and holds nothing: not paid and not collected, no outputs a claim
   * reserved (it may be ISSUED), not marked paid, no till's outputs, no share of a bill being collected, no swap's leg.
   * A record written with no time (`at`) is as old as any. */
  function quoteQuiet(e) {
    if (!e || Number(e.expiry) > 0) return false;
    if (e.unclaimed || e.paid || e.state === 'PAID' || e.state === 'ISSUED' || e.swap) return false;
    if ((e.outputs && e.outputs.length) || (e.tillLocked && e.tillLocked.length) || (e.tillRelocked && e.tillRelocked.length)) return false;
    if (splitHoldsQuote(e.quote)) return false;
    var at = Number(e.at) || 0;
    return !(at > 0) || Date.now() - at > QUOTE_QUIET_MS;
  }
  /* An invoice whose screen a card paid directly (`quoteByCard`, the card's own pieces swapped in): the code was shown and can
   * still be paid, so its record and key stay, but nobody is waiting on it. Asked once in QUOTE_SIDELINED_AGAIN_MS, not on every return (the XS log,
   * 2026-11-29: ten such invoices asked again on each return, each on its own old circuit), until five minutes past its expiry,
   * when the sweep asks it as any other and drops it unpaid. One that holds anything is asked as before. */
  function quoteSidelined(e) {
    if (!e || !(Number(e.byCard) > 0)) return false;
    if (e.unclaimed || e.paid || e.state === 'PAID' || e.state === 'ISSUED' || e.swap) return false;
    if ((e.outputs && e.outputs.length) || (e.tillLocked && e.tillLocked.length) || (e.tillRelocked && e.tillRelocked.length)) return false;
    if (splitHoldsQuote(e.quote)) return false;
    var exp = Number(e.expiry) || 0;
    return !(exp > 0) || exp + 300 >= Math.floor(Date.now() / 1000);
  }
  /* Claimed invoices told to the page (`onSwept`), when there are any. Each once: a claim told as it landed (Build 34,
   * `_sweepQuotesOnce`) is not told again when its walk ends, marked on the claim itself (`foxyTold`, not enumerable, so
   * nothing the page reads or keeps changes). */
  function toldSwept(claimed) {
    var fresh = (claimed || []).filter(function (c) { return c && !c.foxyTold; });
    fresh.forEach(function (c) {
      try { Object.defineProperty(c, 'foxyTold', { value: true, enumerable: false }); } catch (x) {}
    });
    if (fresh.length && typeof FoxyWallet._onSwept === 'function') {
      try { FoxyWallet._onSwept(fresh); } catch (x) {}
    }
  }
  /* (Build 34, review M1 of b34/receive-speed) Whether a receive screen's watch is on `quoteId` now (`watch`'s
   * `FoxyWallet._watches`): what the wake collected for it is left for that screen to say PAID, not told by the sweep first. */
  function quoteWatched(quoteId) {
    return !!(quoteId && FoxyWallet._watches && FoxyWallet._watches[quoteId]);
  }
  /* The invoices a watch has said PAID for from their own row (`settledInRow`), by quote: once a quote, whichever watch asks. */
  var paidRowSaid = /** @type {!Object<string, boolean>} */ ({});
  /* The settled row of money in for invoice `quoteId`, as { amount, unit }, or null. Its amount in its unit (sats, or cents). */
  function settledInRow(quoteId) {
    if (!quoteId) return null;
    var row = load(K.log, []).filter(function (e) {
      return e && e.hash === quoteId && e.dir === 'in' && e.settled && e.state === 'success';
    })[0];
    if (!row) return null;
    var unit = row.unit && row.unit !== 'sat' ? String(row.unit) : 'sat';
    var n = Math.round(Number(unit === 'sat' ? row.sats : row.amount) || 0);
    return n > 0 ? { amount: n, unit: unit } : null;
  }
  // the claim of payments that waited for a route, set when the route comes back in the same session (11-routing.js)
  var claimOnReturnT = /** @type {any} */ (null);

  /* The same for `finishMove`: the launch, the resume and the app each ask,
   * and two walks would each claim the same quote. */
  var finishing = null;
  /* And for the payments being brought home (`carryResume`), and the late
   * claims (`claimUnclaimed`): one walk each, shared. */
  var carrying = null;
  var claimingLate = null;
  // how many payments were waiting when it was last said that none can be asked for (`claimUnclaimed`)
  var claimHeldSaid = -1;
  /* While that walk has the wallet at another mint.
   *
   * Ecash from another mint is claimed at that mint, and for those seconds
   * `wallet` and `mintUrl` are the other mint's. Whatever a person started
   * then was done there: a bill made at one mint was filed against the mint
   * being visited, its quotes were asked of a mint that never issued them,
   * and the tap offer named the wrong mint (from a phone log: a split begun
   * five seconds after a route came back, with two payments to claim
   * elsewhere). `claimAway` is a promise that settles when the phone is home
   * again; what a person starts waits on it (`homeFirst`), and the walk's own
   * calls, marked by `walkCalling` for the length of the call, do not. */
  var claimAway = null;
  var walkCalling = false;
  function homeFirst(run) {
    // a way home still owed (`homeOwed`): refused, nothing done, rather than done at the mint the phone was left on
    if (homeOwed) {
      if (canonicalMint(String(mintUrl || '')) === homeOwed.home) homeOwedEnd();
      else return Promise.reject(homeOwedRefusal());
    }
    if (!claimAway) return run();
    return claimAway.then(function () { return homeFirst(run); });
  }
  /* A visit whose connect home did not come off (SEND ALL's, 08s-send-all.js): the phone is still at the last mint it
   * visited. What a person starts then (a payment, a token, RECEIVE, an invoice, a quote, and what waited through the
   * visit) is refused with the reason, nothing done, rather than done there from that mint's pile, which is how it was
   * (review of SEND ALL, N1). It stays a visit (`claimAway`), so the other visits and the late-claim walk wait for home.
   * The way home is tried again until it is made (`homeOwedTry`); a connect that lands home, or a person's own switch
   * (a connect that keeps its mint), ends it (`connect`). */
  var homeOwed = /** @type {any} */ (null);
  var HOME_OWED_RETRY_MS = [2000, 4000, 8000, 15000, 30000];
  function homeOwedBegin(home) {
    if (homeOwed) homeOwedEnd();
    var done = /** @type {any} */ (null);
    var finished = new Promise(function (res) { done = res; });
    var h = /** @type {any} */ ({ home: canonicalMint(String(home || '')), finished: finished, done: done, timer: null, tries: 0 });
    homeOwed = h;
    claimAway = finished;
    homeOwedTry(h);
    return h;
  }
  function homeOwedEnd() {
    var h = homeOwed;
    if (!h) return;
    homeOwed = null;
    if (h.timer) clearTimeout(h.timer);
    if (claimAway === h.finished) claimAway = null;
    h.done();
  }
  function homeOwedRefusal() {
    var e = /** @type {any} */ (new Error('Foxy is not back on ' + hostOf(homeOwed ? homeOwed.home : '') + ' yet, so nothing was done. Try again in a moment.'));
    e.unsent = true;
    e.notHome = true;
    return e;
  }
  function homeOwedTry(h) {
    // (a test sets its own waits, `_homeOwedRetryMs`)
    var waits = (Array.isArray(FoxyWallet._homeOwedRetryMs) && FoxyWallet._homeOwedRetryMs.length) ? FoxyWallet._homeOwedRetryMs : HOME_OWED_RETRY_MS;
    var wait = Number(waits[Math.min(h.tries, waits.length - 1)]) || 2000;
    h.timer = setTimeout(function () {
      h.timer = null;
      if (homeOwed !== h) return;
      if (canonicalMint(String(mintUrl || '')) === h.home) { homeOwedEnd(); return; }
      var c;
      try { c = FoxyWallet.connect(h.home, null, null, { remember: false }); } catch (e0) { c = Promise.reject(e0); }
      Promise.resolve(c).then(function () {
        if (homeOwed === h && canonicalMint(String(mintUrl || '')) === h.home) { console.log('[foxy] back on ' + hostOf(h.home)); homeOwedEnd(); }
      }, function (e) {
        if (homeOwed !== h) return;
        h.tries += 1;
        console.warn('[foxy] still not back on ' + hostOf(h.home) + ' (' + ((e && e.message) || e) + '); trying again');
        homeOwedTry(h);
      });
    }, wait);
  }
  /* The other visits take the same hold.
   *
   * Bringing a payment home (`carryResume`, `carryHome`, `carryRefund`) goes
   * to the payer's mint and back as the late claim does, and held nothing: an
   * invoice asked for while it was there was made there, and a catch-up that
   * set out while the late claim was away left from the mint the claim was
   * visiting, the two moving `wallet` and `mintUrl` under each other
   * (tests/away-claim.js). A visit now waits for any other to be over
   * (`visitBusy`: the late claim's walk, a card's visit, another of these) and
   * then holds what a person starts, as the walk does, until it ends
   * (`visitTake`, `visitEnd`). Its own calls say so as the walk's do
   * (`walkCalling`). It is still the one wallet moved about; a visit with a
   * wallet of its own, so the globals never move, is the proper fix and a
   * larger one.
   *
   * A cross-mint tap's visit (`carryBegin`) is a lease and not a hold: the
   * request it makes and the payment it takes are made at the payer's mint on
   * purpose, by the screen the person is looking at, so nothing they start is
   * held by it. The background visits queue behind it all the same, and it
   * behind them. It ends when its walk home takes over (`carryHome`), when it
   * is given up (`carryEnd`), when another tap's begins, when the phone is no
   * longer at that mint, or after TAP_VISIT_MS, whichever is first: a tap
   * whose payer walked away says nothing at all, and a lease that never ended
   * would hold every visit after it. */
  var visitAway = /** @type {any} */ (null);
  var TAP_VISIT_MS = 130000;
  function visitEnd(v) {
    if (!v || v.over) return;
    v.over = true;
    if (v.timer) clearTimeout(v.timer);
    if (visitAway === v) visitAway = null;
    if (claimAway === v.finished) claimAway = null;
    v.done();
  }
  // a promise to wait on before a visit sets out, or null when none is away
  function visitBusy() {
    var t = visitAway;
    if (t && t.lease && !t.going && canonicalMint(mintUrl || '') !== t.mint) visitEnd(t);
    if (claimAway) return claimAway;
    if (claimingLate) return claimingLate;
    if (cardAway) return cardAway.finished;
    if (!visitAway) return null;
    // a lease is looked at again each second, for a phone that has left that mint since
    if (visitAway.lease) return Promise.race([visitAway.finished, new Promise(function (r) { setTimeout(r, 1000); })]);
    return visitAway.finished;
  }
  /* Once every other visit is over: resolves the visit, ended by `visitEnd`.
   * `o.lease`: the tap's, at `o.mint`, for `o.job`. */
  function visitTake(what, o) {
    var busy = visitBusy();
    if (busy) return Promise.resolve(busy).then(null, function () { return null; }).then(function () { return visitTake(what, o); });
    var done = /** @type {any} */ (null);
    var finished = new Promise(function (res) { done = res; });
    var v = /** @type {any} */ ({ what: what, job: (o && o.job) || '', mint: canonicalMint((o && o.mint) || ''), lease: !!(o && o.lease),
                                   going: !!(o && o.lease), finished: finished, done: done, over: false, timer: null });
    visitAway = v;
    if (v.lease) v.timer = setTimeout(function () { visitEnd(v); }, TAP_VISIT_MS);
    else claimAway = finished;
    return Promise.resolve(v);
  }
  // the tap's lease for job `id`, handed over or given up
  function tapVisitEnd(id) {
    if (visitAway && visitAway.lease && (!id || visitAway.job === id)) visitEnd(visitAway);
  }
  /* Crossings this page is in the middle of, by quote, and payments being
   * brought home, by job. `finishMove` and `carryResume` leave them alone:
   * a connect in the middle of a move ran the catch-up, which claimed the
   * very quote the move was about to claim, and one of the two was refused
   * "quote already issued" (tests/interleave.js). In memory only, so a
   * relaunch finds none and finishes whatever was left. */
  var liveMove = {};
  var carryBusy = {};

  /* Proofs out of a mint's answer, as far as they can be used: a list, each
   * one with a keyset, a secret, a signature and a whole positive amount.
   * Anything else is dropped rather than stored. A mint's answer is untrusted
   * input like any other: `(answer.change || [])` let a bare string through
   * into the balance and threw inside sumProofs, in a success handler where
   * nothing could catch it (tests/onchain-faults.js). */
  /* Is any proof in the list there more than once?
   *
   * A payment is added up by its pieces, and a piece named twice was added
   * twice: 205 sats of real ecash, locked to an offline receiver and sent
   * with every proof repeated, read PAYMENT RECEIVED for a 400-sat request.
   * The lock was right and the mint's signature verified on every piece,
   * because every piece was the same piece. With a route the mint refuses
   * the whole swap for the repeat, so the receiver got nothing at all and
   * the 410 sat stayed on its screen as waiting, for ever
   * (tools/live/offline-cross-scenarios.js `dup-proof`, tests/offline-hostile.js).
   * The same repeat made 50 sats of change read as 100 to a
   * payer with no route. A mint refuses this in one line (NUT error 11007);
   * so does everything here that counts ecash without one to ask. */
  function repeatedProof(list) {
    var seen = Object.create(null);
    for (var i = 0; i < (list || []).length; i++) {
      var s = list[i] && list[i].secret;
      if (typeof s !== 'string') continue;
      if (seen[s]) return true;
      seen[s] = 1;
    }
    return false;
  }

  function usableProofs(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(function (p) {
      if (!p || typeof p !== 'object') return false;
      var amount = satsOf(p.amount);
      return isFinite(amount) && amount > 0 && Math.floor(amount) === amount
        && typeof p.secret === 'string' && !!p.secret
        && typeof p.C === 'string' && !!p.C
        && typeof p.id === 'string' && !!p.id;
    });
  }

  /* One on-chain payment out (K.onchainOut), changed in place or forgotten.
   * Kept here beside the other storage helpers: 16a-onchain.js is the body of
   * the wallet object and can hold no functions of its own. */
  /* `must`: written before the melt leaves (its change's counters), so a
   * refusal throws, `unsent`, and the melt is not sent (`onLabel`). */
  function noteOnchainOut(quoteId, fields, must) {
    var list = load(K.onchainOut, []);
    list.forEach(function (r) { if (r.quote === quoteId) Object.assign(r, fields); });
    if (must) mustSave(K.onchainOut, list, true, true);
    else save(K.onchainOut, list);
  }

  /* A P2PK piece whose own witness already authorises its spend, one input at a time (SIG_INPUTS), as the claim's
   * `signedAlready` reads it (19-bill-split.js): a P2PK lock and no other kind, and never a SIG_ALL signature, which is
   * good only for the outputs it was made over. */
  function signedForAlready(pr) {
    var CT = window.CashuTS;
    if (!pr || !pr.witness || !CT || !CT.isP2PKSpendAuthorised) return false;
    var kind = '';
    try { kind = CT.getSecretKind ? CT.getSecretKind(pr.secret) : JSON.parse(pr.secret)[0]; } catch (eK) { kind = ''; }
    if (kind !== 'P2PK') return false;
    try { if (CT.isP2PKSigAll && CT.isP2PKSigAll([pr])) return false; } catch (eA) { return false; }
    try { return CT.isP2PKSpendAuthorised(pr) === true; } catch (e) { return false; }
  }

  /* A confirmed payout whose change restore keeps failing (a wallet that cannot restore, a keyset it cannot load, a mint
   * that never answers): after this many follows, or this long after the first failure, its history line settles and
   * says the change is not collected, rather than reading PENDING for good. The record, its outputs and its proofs stay,
   * and every follow still tries the restore (review of lows-b, 2). */
  var ONCHAIN_CHANGE_TRIES = 10;
  var ONCHAIN_CHANGE_WAIT_MS = 86400000;
  // and once flagged, followed after a wait that doubles from four minutes to an hour (`changeNextAt`)
  var ONCHAIN_CHANGE_BACKOFF_FIRST_MS = 240000;
  var ONCHAIN_CHANGE_BACKOFF_MOST_MS = 3600000;

  /* A restore failure that says "not now", not "never": no route or never sent, an answer lost on the wire, a 5xx, or
   * 408, 425 or 429. These do not count toward the tries before the change is flagged as not collected. */
  function onchainChangeFailPasses(e) {
    if (!e) return false;
    var status = Number(e.status || (e.response && e.response.status)) || 0;
    if (status >= 500 || status === 408 || status === 425 || status === 429) return true;
    if (neverSent(e)) return true;
    return answerLost(e);
  }

  // whether a payout is due a follow now: one whose change was flagged waits its turn (`changeNextAt`)
  function onchainFollowDue(r) {
    return !(r && r.changeStuck && Number(r.changeNextAt) > Date.now());
  }

  function onchainForgetOut(quoteId) {
    save(K.onchainOut, load(K.onchainOut, []).filter(function (r) { return r.quote !== quoteId; }));
  }

  /* When an address's age is counted from: when it was made, or, on a record from a build that showed an address again
   * (`shown`), when that was, whichever is later. */
  function onchainSince(r) {
    return Math.max(Number(r && r.at) || 0, Number(r && r.shown) || 0);
  }

  /* How long an address waits between two questions to the mint, by its age. `checked` is when a pass last asked
   * and `seenAt` when the mint last answered: an ask with no answer (no route, a mint that is down, a quote it has
   * forgotten) is asked again within a day, not a week. */
  function onchainEvery(r, now) {
    var age = now - onchainSince(r);
    var day = 86400000;
    var every = age < 1800000 ? 0                        // the first half hour: every pass
      : age < day ? 900000                               // the first day: a quarter hour
      : age < ONCHAIN_WATCH_DAYS * day ? 3600000         // the first week: an hour
      : age < ONCHAIN_DAILY_DAYS * day ? day             // up to a month: a day
      : 7 * day;                                         // after that: a week
    if ((Number(r && r.checked) || 0) > (Number(r && r.seenAt) || 0)) every = Math.min(every, day);
    /* Money the mint holds for it and this wallet has not got (a deposit above the mint's ceiling, claimed a chunk at a
     * time, or a claim whose answer was lost): asked every quarter hour until it is in, whatever the address's age. An old
     * address took a day, then a week, a chunk (red team 2026-11-22 ONC-M5). */
    if (onchainOwed(r) || onchainClaimOpen(r)) every = Math.min(every, 900000);
    return every;
  }

  /* Whether the mint said, the last time it was asked, that this address has been paid more than has been issued:
   * money at the mint not yet in this wallet. What Foxy took since that answer counts as issued. */
  function onchainOwed(r) {
    if (!r) return false;
    return (Number(r.paid) || 0) > Math.max(Number(r.issued) || 0, Number(r.seenIssued) || 0);
  }

  /* An address whose claim has not landed (`claimTo`, written with its counters before it left), or whose ecash the
   * mint last said it issued and this wallet has not rebuilt yet: the counters on the record are the only way to it,
   * and only this seed's (`settling`). */
  function onchainClaimOpen(r) {
    if (!r || !Array.isArray(r.outputs) || !r.outputs.length) return false;
    var issued = Number(r.issued) || 0;
    return (Number(r.claimTo) || 0) > issued || (Number(r.seenIssued) || 0) > issued;
  }

  /* A record past its first week that the mint has answered about, with nothing owed on it and nothing the mint issued
   * that this wallet has not got: it keeps what a later payment needs (the quote, the mint, the key, the address, its
   * times and its amounts above nought) and drops the rest (the mint's first answer, the counter ranges of a finished
   * claim). About 310 bytes for an unpaid one at a real mint. */
  var ONCHAIN_SLIM = ['quote', 'mint', 'privkey', 'address', 'at', 'shown', 'checked', 'seenAt', 'paid', 'issued', 'seenIssued'];
  function onchainSlim(r, now) {
    if (!r || typeof r !== 'object' || !r.quote) return r;
    if (now - onchainSince(r) < ONCHAIN_WATCH_DAYS * 86400000) return r;
    if (!(Number(r.seenAt) > 0) || onchainOwed(r)) return r;
    if ((Number(r.seenIssued) || 0) > (Number(r.issued) || 0)) return r;
    var out = {};
    ONCHAIN_SLIM.forEach(function (k) { if (r[k] !== undefined) out[k] = r[k]; });
    // an amount of nought is what no amount reads as (every reader takes `Number(x) || 0`), so it is not written
    ['paid', 'issued', 'seenIssued'].forEach(function (k) { if (out[k] !== undefined && !(Number(out[k]) > 0)) delete out[k]; });
    return out;
  }

  /* Ecash an on-chain claim put in the pile of a mint that is not on the list: an address an older version made there,
   * its record carried into a new store whose list does not name that mint (docs/STORAGE.md, "What an older version
   * left"). The mint goes on the list as a visit puts it (`rememberMint`), shown and not chosen, so the money shows
   * there. A mint the keeper removed is shown again by the pile itself (`addProofs`). */
  function onchainListMint(url) {
    var c = canonicalMint(String(url || ''));
    if (!c || mintHidden(c)) return;
    var seen = load(K.mints, []);
    if (Array.isArray(seen) && seen.some(function (u) { return canonicalMint(String(u || '')) === c; })) return;
    rememberMint(c);
  }

  function onchainFloor(mintMin) {
    return Math.max(ONCHAIN_OWN_FLOOR, Math.round(Number(mintMin) || 0));
  }

  /* An amount from the mint as a number: cashu-ts hands some of them back as
   * Amount objects, and Number() on one of those is NaN. */
  /* A number from whatever cashu-ts calls an amount, without tripping over it.
   *
   * cashu-ts 4.13.1, as 4.11.0 did, backs amounts with `Amount`, a BigInt wrapper, and
   * `Number(amount)` goes through its `Symbol.toPrimitive` — which warns
   * "implicit numeric coercion is deprecated" and **throws in cashu-ts v5**.
   * The warning turned up once per payment in testing.
   * Every `satsOf(x.amount)` in the wallet now comes here.
   *
   * `toNumber()` first, because that is the method cashu-ts names as the
   * replacement and it is the one that will still exist. `toString()` next,
   * for an older Amount or anything else with a sensible text form: it asks
   * for the string hint, which is not deprecated. A plain number or bigint
   * falls through to `Number` as it always did. Anything unreadable is 0, not
   * NaN — a NaN loose in an amount is a silent wrong total. */
  function satsOf(value) {
    if (value == null) return 0;
    if (typeof value === 'object') {
      if (typeof value.toNumber === 'function') {
        try { var t = value.toNumber(); return isFinite(t) ? t : 0; } catch (e) {}
      }
      if (typeof value.toString === 'function') {
        var s = Number(value.toString());
        return isFinite(s) ? s : 0;
      }
      return 0;
    }
    var n = Number(value);
    return isFinite(n) ? n : 0;
  }

  var wallet = null;
  var mintUrl = '';

  function hostOf(u) { return String(u || '').replace(/^https?:\/\//, ''); }
  /* One of Foxy's own words that stands in a sentence where a mint's name would ('The mint' when it has none), in the
   * person's language where it is written: the screen keeps the sentence's name as it is. English is unchanged. */
  function fallbackWord(t) { return typeof window !== 'undefined' && window.FoxyI18n && window.FoxyI18n.tx ? window.FoxyI18n.tx(t) : t; }

  /* A mint that has just turned a request away as too many (429), and for
   * how long Foxy goes easy on it.
   *
   * forge.flashapp.me allows a handful of requests a minute from one place.
   * A receive screen there asked about its invoice every two seconds while a
   * first-contact restore was also walking the seed, thirty-three requests in
   * a minute, and was turned away eleven times in the next (two simulators
   * in testing). Every one of those was asked again on a fresh circuit and
   * answered, so nothing was lost, but the right answer to "too many" is
   * fewer: for a minute after any 429, the things that ask on a clock ask a
   * mint no more than once in five seconds (`watch`). */
  var busyMints = {};
  function busyKey(u) { return hostOf(u).split('/')[0].toLowerCase(); }
  function noteMintBusy(u) { var k = busyKey(u); if (k) busyMints[k] = Date.now() + 60000; }
  function mintBusy(u) { var k = busyKey(u); return !!k && (busyMints[k] || 0) > Date.now(); }

  /* How long a mint has lately taken to answer, and so how long to wait
   * before asking it again on another circuit (`askedAgain`, `statesOf`).
   *
   * A slow question used to be asked again every five seconds whatever the
   * mint. A mint answering in thirteen seconds because it is busy got a
   * second, third and fourth circuit asking the same thing, which is more
   * load on a mint that already had too much. So the wait stretches with the
   * mint's own recent answers: twice the middle one of the last eight, never
   * below five seconds nor above twenty.
   *
   * Only a mint's real answers count (any 2xx), timed from the moment the
   * request left (`nativeRequest`). A timeout or a broken circuit says
   * nothing about the mint, and one bad circuit must never slow the app
   * down; a refusal (a 429, a 400) comes back fast without the mint having
   * done the work, and must not hurry it. Kept in memory per mint host, like
   * `busyMints`, and empty at launch: an empty record is today's five
   * seconds.
   *
   * A mint is paced only once it has answered a few times (three). An answer
   * is timed from when the request left, so it holds the building of its
   * circuit too, and the first request after a route comes back can take
   * twenty seconds for that alone. Alone on the record, that one answer would
   * stretch the wait to twenty and switch off the very asking again that
   * saves a question from a dead circuit; among three it is not the middle.
   *
   * Nor is a melt timed (`waitsOnLightning`): the mint holds it open while
   * the Lightning payment finds its way, which is how long Lightning took,
   * not how busy the mint is. A few payments would otherwise pace a mint
   * that is not busy at all.
   *
   * Each answer is kept with when it came, so the record also says whether
   * the mint is up right now: a question that has said nothing for three
   * seconds, at a mint that answered another in under two and a half within
   * the last ten, is on a circuit that went nowhere, not waiting on the mint
   * (`askAgainWait`, `first`). A launch asked a payment's two fee quotes on
   * two fresh circuits; one answered in 2.3 seconds, and the other said
   * nothing until it was asked again at five. */
  var ANSWER_TIMES_KEPT = 8;
  var ANSWER_TIMES_LEAST = 3;
  var ASK_AGAIN_LEAST_MS = 5000;
  var ASK_AGAIN_MOST_MS = 20000;
  var QUICK_ANSWER_MS = 2500;
  var QUICK_WITHIN_MS = 10000;
  var QUICK_AGAIN_MS = 3000;
  var answerTimes = /** @type {Object<string, { ms: number, at: number }[]>} */ ({});
  function noteAnswerTime(u, ms) {
    var k = busyKey(u), t = Number(ms);
    if (!k || !isFinite(t) || t < 0) return;
    var list = answerTimes[k] || (answerTimes[k] = []);
    list.push({ ms: t, at: Date.now() });
    if (list.length > ANSWER_TIMES_KEPT) list.splice(0, list.length - ANSWER_TIMES_KEPT);
  }
  /* (Build 29) The circuits a mint has answered on, by label: when, and at which mint. Whether a card payment's job circuit has been answered on
   * yet (`cardSwapHedged`: where not, the swap goes on the spare kept ready): on a phone every slow swap went on a circuit just opened
   * whose own first question had not been answered. Labels and times only. */
  var circuitAnswers = /** @type {Object<string, { k: string, at: number }>} */ ({});
  function noteCircuitAnswered(label, u) {
    var l = String(label || ''), k = busyKey(u);
    if (!l || !k) return;
    delete circuitAnswers[l];
    circuitAnswers[l] = { k: k, at: Date.now() };
    var all = Object.keys(circuitAnswers);
    if (all.length > 32) all.slice(0, all.length - 32).forEach(function (x) { delete circuitAnswers[x]; });
  }
  function circuitAnswered(label) { var a = circuitAnswers[String(label || '')]; return a ? a.at : 0; }
  /* Whether `u`'s mint answered something in under two and a half seconds
   * within the last ten. */
  function answeredQuickly(u) {
    var now = Date.now();
    return (answerTimes[busyKey(u)] || []).some(function (a) {
      return a.ms < QUICK_ANSWER_MS && now - a.at <= QUICK_WITHIN_MS;
    });
  }
  /* The wait before asking `u`'s mint again: twice its middle answer time,
   * between `least` (five seconds unless said) and twenty seconds; `least`
   * itself until the mint has answered three times.
   *
   * `first`: the wait before the first asking again, which is three seconds
   * where the mint is known to be up (`answeredQuickly`) and the wait would
   * otherwise be the floor. Not at a mint whose own answers are slow, whose
   * longer wait stands, nor at one that has just turned requests away as too
   * many (`mintBusy`): asking it sooner is only more of what it refused. */
  function askAgainWait(u, least, first) {
    var floor = Number(least) > 0 ? Number(least) : ASK_AGAIN_LEAST_MS;
    var list = (answerTimes[busyKey(u)] || []).map(function (a) { return a.ms; }).sort(function (a, b) { return a - b; });
    var wait = floor;
    if (list.length >= ANSWER_TIMES_LEAST) {
      var n = list.length;
      var middle = n % 2 ? list[(n - 1) / 2] : (list[n / 2 - 1] + list[n / 2]) / 2;
      wait = Math.min(ASK_AGAIN_MOST_MS, Math.max(floor, Math.round(2 * middle)));
    }
    if (first && wait === floor && floor > QUICK_AGAIN_MS && !mintBusy(u) && answeredQuickly(u)) return QUICK_AGAIN_MS;
    return wait;
  }

  /* A test mint's request mark: sixteen random hex characters, new for every
   * request and saying nothing about the wallet, that the phone sends as
   * X-Request-Id so a line in the connection diary can be found in the mint's
   * own log (Foxy/Debug/NetDiary.swift).
   *
   * Only for a host on FoxyWallet.requestIdHosts, which is empty: tests set it,
   * and so does a debug build launched with `-FoxyRequestIdHosts`. Every other
   * request is sent exactly as before, with no mark made at all. The phone
   * keeps a list of its own and sends the header only when both name the host,
   * so this list alone cannot put it on a production mint's requests. */
  function requestMarkFor(endpoint) {
    var list = FoxyWallet.requestIdHosts;
    if (!list || !list.length) return '';
    var host = '', name = '';
    try { var u = new URL(String(endpoint || '')); host = u.host.toLowerCase(); name = u.hostname.toLowerCase(); }
    catch (e) { return ''; }
    var listed = false;
    for (var i = 0; i < list.length; i++) {
      var h = String(list[i] || '').toLowerCase();
      if (h && (h === host || h === name)) { listed = true; break; }
    }
    if (!listed) return '';
    var b = new Uint8Array(8);
    (window.crypto || window.msCrypto).getRandomValues(b);
    return hexOf(b);
  }

  /* A melt, the request that pays: its answer waits on the Lightning payment
   * (or the on-chain send), not on the mint alone. Not its quote, which the
   * mint answers by itself. */
  function waitsOnLightning(method, endpoint) {
    if (String(method || '').toUpperCase() !== 'POST') return false;
    var path = String(endpoint || '').split(/[?#]/)[0].replace(/\/+$/, '');
    return /\/v1\/melt\/(bolt11|bolt12|onchain)$/.test(path);
  }

  /* A mint too busy to take its own database lock.
   *
   * Under load a Nutshell mint refuses a swap with a 400 whose detail begins
   * "failed to acquire database lock" (Forge said it, and any Nutshell can),
   * and one on SQLite with "(sqlite3.OperationalError) database is locked".
   * Nothing was done: the mint gave up before it looked at the swap. So such
   * a refusal is read as busy, not as final, and the very same swap is sent
   * again on the same circuit after a short random pause, at most twice
   * (`nativeRequest`). Its outputs are the same outputs, so a second try can
   * never be counted twice: the mint signs them once or not at all. Any other
   * refusal, and a third of these, is final as it always was. */
  var LOCK_RETRIES = 2;
  function lockBusy(detail) {
    var s = String(detail || '');
    return /^\s*failed to acquire database lock/i.test(s)
      || /\(sqlite3\.OperationalError\)\s*database is locked/i.test(s);
  }
  // a swap request (POST /v1/swap), the only request that is asked again for this
  function isSwapRequest(method, endpoint) {
    if (String(method || '').toUpperCase() !== 'POST') return false;
    var path = String(endpoint || '').split(/[?#]/)[0].replace(/\/+$/, '');
    return /\/v1\/swap$/.test(path);
  }
  // 0.7 to 1.5 seconds, a different pause each time; the tests may shorten it (`_lockPause`)
  function lockPauseMs() {
    var span = /** @type {any} */ (FoxyWallet)._lockPause;
    var lo = 700, hi = 1500;
    if (Array.isArray(span) && span.length === 2 && span[0] >= 0 && span[1] >= span[0]) { lo = Number(span[0]); hi = Number(span[1]); }
    return Math.round(lo + Math.random() * (hi - lo));
  }

  /* One spelling per mint.
   *
   * Mint URLs are storage keys. MINT.example.com, mint.example.com:443 and
   * mint.example.com/ are the same mint and were three separate balance
   * piles, and a "move to self" between two spellings paid real routing fees
   * to end up where it started. The scheme and host are case-insensitive by
   * definition; the path is not, so it is left alone apart from a trailing
   * slash. */
  function canonicalMint(u) {
    var s = String(u || '').trim();
    if (!s) return '';
    var m = /^(https?):\/\/([^/?#]+)(.*)$/i.exec(s);
    if (!m) return s.replace(/\/+$/, '');
    var scheme = m[1].toLowerCase();
    var host = m[2].toLowerCase();
    /* A host written in another script ("mint.bücher.example") as the URL parser spells it, in punycode
     * ("mint.xn--bcher-kva.example"): the one name the mint has, whichever way it was typed (`mintUrlProblem`). */
    if (/[^\x00-\x7f]/.test(host)) {
      try { host = new URL(scheme + '://' + host).host.toLowerCase(); } catch (e) { /* left as it was: `mintUrlProblem` refuses what does not read */ }
    }
    var rest = (m[3] || '').replace(/\/+$/, '');
    var defaultPort = scheme === 'https' ? ':443' : ':80';
    if (host.slice(-defaultPort.length) === defaultPort) {
      host = host.slice(0, -defaultPort.length);
    }
    /* Nor a dot at the end of the name ("mint.example.com."), which a
     * resolver reads as the same host and the native side trims before it
     * asks: kept, it filed the same mint as a stranger, with a pile of its
     * own and a crossing to reach it. */
    host = host.replace(/\.+(?=(:\d+)?$)/, '');
    return scheme + '://' + host + rest;
  }

  /* What this mint charges to split a pile of proofs. Mints set an input fee
   * per thousand, and cashu-ts adds it on top of whatever you asked to send —
   * so a transfer sized to the last sat fails at the split with "not enough
   * funds available to send". The figure comes back wrapped; read it loosely. */
  /* Nothing in a transfer quote may hang. Over Tor a request can sit open for
   * minutes, and the screen it stalls has only a cancel button — so every step
   * gets a ceiling and says which one ran out. A quote left half-made at the
   * far mint is harmless: it is never paid, and it expires. */
  function withTimeout(promise, ms, label) {
    var started = Date.now();
    return Promise.race([
      Promise.resolve(promise).then(function (r) {
        console.log('[foxy] ' + label + ' took', Date.now() - started, 'ms');
        return r;
      }),
      new Promise(function (_, no) {
        setTimeout(function () {
          no(new Error(label + ' did not answer within ' + Math.round(ms / 1000) + 's.'));
        }, ms);
      })
    ]);
  }

  /* Like withTimeout, but pauses the clock while a native host-approval alert is on screen so reading the alert
   * never eats into the request's deadline. */
  function withPausableTimeout(promise, ms, label) {
    var started = Date.now();
    return new Promise(function (ok, no) {
      var settled = false, timer = null, remain = ms, endAt = 0;
      var unwatch = function () {};
      var finish = function () {
        if (settled) return false;
        settled = true;
        clearTimeout(timer);
        timer = null;
        unwatch();
        return true;
      };
      var arm = function () {
        if (settled || hostPromptUp) return;
        endAt = Date.now() + remain;
        timer = setTimeout(function () {
          if (!finish()) return;
          no(new Error(label + ' did not answer within ' + Math.round(ms / 1000) + 's.'));
        }, remain);
      };
      unwatch = watchHostPrompt(function (up) {
        if (settled) return;
        if (up) {
          if (timer !== null) {
            remain = Math.max(0, endAt - Date.now());
            clearTimeout(timer);
            timer = null;
          }
        } else if (timer === null) {
          arm();
        }
      });
      arm();
      Promise.resolve(promise).then(function (r) {
        if (!finish()) return;
        console.log('[foxy] ' + label + ' took', Date.now() - started, 'ms');
        ok(r);
      }, function (e) {
        if (!finish()) return;
        no(e);
      });
    });
  }

  /* ---- what a mint's refusal says: one reading, for every place that acts on it ----
   *
   * The NUT table of error codes was renumbered (late 2025), and the mints in the field send both:
   *   old (Nutshell up to 0.18, CDK up to 0.14): 10002 outputs already signed, 10003 proofs not verified, 11001 spent,
   *     11002 not balanced, 11003 secret too long (Nutshell), 11004 no secret in proofs (Nutshell), 11005 unit not
   *     supported, 11006 amount limit, 11012 proofs pending (CDK), 12001/12002 keyset, 20001... quotes; Nutshell said a
   *     pending piece, an unknown or inactive keyset and most quote states as 11000 with words;
   *   new (Nutshell 0.19 on, CDK 0.15 on; Nutshell 0.19 and 0.20 with "secret too long" and "witness too long" still
   *     defined on 11003 and 11004): 10001 proofs not verified, 11001 spent, 11002 proofs pending, 11003 outputs already
   *     signed, 11004 outputs pending, 11005 not balanced, 11006 limit, 11007-11010, 11011 amountless, 11012 amount does
   *     not equal the invoice, 11013 unit, 11014-11017, 12001-12003 keyset unknown / inactive / expired, 20001-20009.
   * Five numbers mean different things in the two: 11002, 11003, 11004, 11005 and 11012. For those the mint's words
   * decide; where the words say neither, the reading that keeps money safe is taken (11002 and 11012: pieces pending,
   * which is never a final answer). A code in neither table (CDK's 50000 for a database or internal error, 9999 and
   * 99999) is read by its words, and otherwise as unknown: never a definite refusal, so nothing is dropped, ended or
   * given back on it. A number in both tables with one meaning is read by its number.
   *
   * `mintSaid(e)`: { kind, code, definite }. kind is one of: 'spent', 'pending' (the pieces are held by another
   * operation at the mint), 'signed' (the outputs were signed before), 'outputs-pending', 'not-verified', 'malformed',
   * 'unbalanced', 'keyset-unknown', 'keyset-inactive', 'keyset-expired', 'unit', 'amountless', 'limit',
   * 'duplicate-inputs', 'quote-not-paid', 'quote-pending', 'quote-issued', 'quote-expired', 'invoice-paid',
   * 'minting-disabled', 'lightning-failed', 'witness', 'auth', 'busy', 'refused' (a refusal that says nothing more),
   * 'unknown' (a code nobody lists) or '' (not a mint's answer at all). definite: the mint read the request and
   * refused it, and nothing of it was done. */
  /** @type {Object<number, string>} */
  var MINT_CODE_KINDS = {
    10000: 'refused', 10002: 'signed',
    11000: 'refused', 11006: 'limit', 11007: 'duplicate-inputs', 11008: 'signed', 11009: 'unit',
    11010: 'unit', 11011: 'amountless', 11013: 'unit', 11014: 'limit', 11015: 'limit', 11016: 'refused', 11017: 'limit',
    12000: 'refused', 12001: 'keyset-unknown', 12002: 'keyset-inactive', 12003: 'keyset-expired',
    20000: 'lightning-failed', 20001: 'quote-not-paid', 20002: 'quote-issued', 20003: 'minting-disabled',
    20004: 'lightning-failed', 20005: 'quote-pending', 20006: 'invoice-paid', 20007: 'quote-expired', 20008: 'witness',
    30001: 'auth', 30002: 'auth', 31001: 'auth', 31002: 'auth', 31003: 'auth', 31004: 'auth',
    80001: 'auth', 80002: 'auth', 81001: 'auth', 81002: 'auth', 81003: 'auth', 81004: 'auth'
  };
  // the numbers that mean one thing in the old table and another in the new: [what the words may say, the safe reading]
  /** @type {Object<number, [Array<string>, string]>} */
  var MINT_CODE_TWO_WAYS = {
    11002: [['unbalanced', 'pending'], 'pending'],
    11003: [['malformed', 'signed'], 'signed'],
    11004: [['malformed', 'not-verified', 'outputs-pending'], 'outputs-pending'],
    11005: [['unit', 'unbalanced'], 'refused'],
    11012: [['pending', 'limit', 'refused'], 'pending']
  };
  // the words, first match wins: Nutshell's (old and new), CDK's (old and new), this wallet's own for the same things
  /** @type {Array<[string, RegExp]>} */
  var MINT_WORDS = [
    ['spent', /already spent/i],
    ['outputs-pending', /outputs? (are |is )?pending/i],
    ['pending', /\b(proofs?|tokens?|inputs?) (are |is )?pending\b/i],
    ['signed', /outputs? (have )?already (been )?signed|blinded messages? (is |are )?already signed|duplicate outputs|duplicate key|unique constraint failed: promises\.b_/i],
    ['malformed', /secret too long|witness too long|no secret|no proofs provided/i],
    ['not-verified', /proofs? could not be verified|token not verified|signatures do not match the keys/i],
    ['unbalanced', /not balanced|unbalanced|do not balance|inputs should equal outputs|inputs: \d+, outputs: \d+|insufficient funds|not enough inputs|input amounts( \(\d+\))? less than output/i],
    ['keyset-expired', /keyset (has )?expired|expired keyset/i],
    ['keyset-inactive', /keyset\b.{0,24}\binactive|inactive keyset|no active keyset/i],
    ['keyset-unknown', /keyset\b.{0,24}\b(unknown|not known|not found)|unknown keyset/i],
    ['amountless', /amount ?less invoice|amountless/i],
    ['unit', /unit.{0,24}(not supported|unsupported)|unsupported unit|not (of )?(one|the same|same) unit|different units|multiple units|unit must match/i],
    ['limit', /outside (of )?(the )?limit|must be between|exceeds? (the )?(limit|max)|max(imum)? (inputs|outputs|batch)/i],
    ['duplicate-inputs', /duplicate inputs/i],
    /* Nutshell's "melt quote is not unpaid: PAID" (or PENDING), and "mint quote is not unpaid" for an internal melt's
     * target: said of a quote that is past unpaid, never of one not paid yet */
    ['invoice-paid', /not unpaid:?\s*paid/i],
    ['quote-pending', /not unpaid:?\s*pending/i],
    ['refused', /not unpaid/i],
    ['quote-issued', /already issued/i],
    ['invoice-paid', /invoice (is )?already paid|quote is already paid|request already paid/i],
    ['quote-pending', /quote (is |already )?(paid or )?pending|payment pending/i],
    ['quote-expired', /quote.{0,12}expired|expired.{0,12}quote/i],
    ['quote-not-paid', /\bnot (yet )?paid\b|not been paid|\bunpaid\b/i],
    ['minting-disabled', /minting (is )?disabled/i],
    ['witness', /witness|signature for mint request|signatures? (are )?(required|missing|invalid)|p2pk|locktime|spending conditions?/i],
    ['lightning-failed', /lightning payment failed|payment failed/i],
    ['auth', /requires (clear|blind) auth|authentication failed/i],
    ['busy', /concurrent update|database is locked|failed to acquire database lock/i]
  ];
  /** @type {Object<number, number>} */
  var MINT_CODE_GENERIC = { 10000: 1, 11000: 1, 12000: 1 };
  /** @type {Object<string, number>} */
  var MINT_NOT_FINAL = { pending: 1, 'outputs-pending': 0, 'quote-pending': 1, busy: 1, unknown: 1, '': 1 };
  function mintCodeOf(e) {
    if (!e || typeof e !== 'object') return 0;
    var c = Number(e.code || (e.response && e.response.code) || (e.body && typeof e.body === 'object' && e.body.code));
    return isFinite(c) && c > 0 ? Math.round(c) : 0;
  }
  function mintWordsKind(e) {
    var text = (e && typeof e === 'object')
      ? String(e.message || '') + ' ' + String(e.detail || '') + ' ' + String((e.body && typeof e.body === 'object' && e.body.detail) || '')
        // CDK up to 0.8 put its words in `error`, with `detail` often null
        + ' ' + String((e.body && typeof e.body === 'object' && e.body.error) || '')
      : String(e || '');
    for (var i = 0; i < MINT_WORDS.length; i++) if (MINT_WORDS[i][1].test(text)) return MINT_WORDS[i][0];
    return '';
  }
  /* The words of a mint that could not verify the proofs themselves: Nutshell's "proofs could not be verified", CDK's "Token
   * not verified" and "Could not verify DLEQ proof", gonuts's "invalid proof", and "verification failed". Read only with
   * 10001 or 10003 (`mintSaid`). Agrees in meaning with what the card reads as "the mint never signed it": "no secret" and
   * "pending" are never this. */
  function notVerifiedWords(e) {
    var body = (e && typeof e === 'object' && e.body && typeof e.body === 'object') ? e.body : {};
    var text = (e && typeof e === 'object')
      ? [e.message, e.detail, body.detail, body.error].filter(function (t) { return typeof t === 'string'; }).join(' | ')
      : String(e || '');
    if (/no secret|pending/i.test(text)) return false;
    return /could not be verified|token not verified|verification failed|could not verify|invalid proof|signatures do not match the keys/i.test(text);
  }
  function mintSaid(e) {
    var code = mintCodeOf(e);
    var words = mintWordsKind(e);
    var kind;
    /* Read by their words, never by the number alone (review 2026-11-20, H1, M2, L6):
     *   10001 is "proofs could not be verified" in the NUT table now, and Nutshell 0.19 on also says "no secret in proofs"
     *     with it (a request made wrong, not the proofs): not verified only in words that say so, malformed or pending in
     *     theirs, and in any other words a plain refusal. 10003, which said the same before the renumbering, is not
     *     verified unless its words say malformed or pending (gonuts: "no proofs provided").
     *   11001 is "spent", but gonuts says "proof is pending" with it: pending in words of pending.
     *   20009 was CDK's duplicate signature, is "pubkey required" in the NUT table now, and gonuts says "quote does not
     *     exist" with it: never read as a witness by its number. */
    if (code === 10001 || code === 10003) {
      kind = (words === 'malformed' || words === 'pending') ? words
        : notVerifiedWords(e) ? 'not-verified' : (code === 10003 ? 'not-verified' : 'refused');
      return said(kind);
    }
    if (code === 11001) return said(words === 'pending' ? 'pending' : 'spent');
    if (code === 20009) return said(words || 'refused');
    /* Nutshell's catch-alls (11000 above all, for a pending piece, a keyset, a quote's state, not balanced): its words say
     * which. Words this reading does not know ("Mint quote not found.", "secrets do not match criteria.") leave a plain
     * refusal: Nutshell raises its TransactionError from its checks and guards, before anything is done (any other
     * exception goes out as code 0), so it is final as it always was here, on a 4xx. */
    if (code && MINT_CODE_GENERIC[code]) kind = words || MINT_CODE_KINDS[code];
    else if (code && MINT_CODE_KINDS[code]) kind = MINT_CODE_KINDS[code];
    else if (code && MINT_CODE_TWO_WAYS[code]) kind = MINT_CODE_TWO_WAYS[code][0].indexOf(words) >= 0 ? words : MINT_CODE_TWO_WAYS[code][1];
    else if (code) kind = words || 'unknown';
    else kind = words;
    return said(kind);
    function said(k) {
      // said with a 5xx (CDK up to 0.14 for some refusals, a proxy for anything), it is a word to check, never final
      var status = (e && typeof e === 'object') ? Number(e.status || (e.response && e.response.status)) || 0 : 0;
      return { kind: k, code: code, definite: !!k && !MINT_NOT_FINAL[k] && status < 500 };
    }
  }
  function mintKind(e) { return mintSaid(e).kind; }
  /* "Spent" said by the mint, or, for an error with no mint code (this wallet's own words: "This till has taken that
   * ecash already"), by `wide`. A coded refusal is read by `mintSaid` alone: "outputs already signed", "quote already
   * issued" and "Invoice already paid" all hold "already" and none of them is the ecash gone. */
  function takenAlready(e, wide) {
    if (mintCodeOf(e)) return mintKind(e) === 'spent';
    return wide.test(String((e && (e.message || e.detail)) || e || ''));
  }
  /* The mint answered, and its answer was no (spent above all): not "no answer", the one failure after which ecash locked
   * to this phone is kept to be taken later. Change or a refund the mint says is spent was kept as if it had come back
   * (red team 2026-11-22, TAP-C2). */
  function mintRefusedIt(e) {
    return takenAlready(e, /already spent|token already|already claimed/i) || mintSaid(e).definite;
  }

  /* "Outputs have already been signed" (NUT error 10002).
   *
   * The mint has signed outputs at these counters before — after a restore
   * that set a counter low, or two wallet objects on one keyset. It refused
   * the whole request, so nothing changed at the mint. The counters move past
   * the used range and the request is made once more, as cashu.me does. There
   * was no handling at all: every swap at that mint failed until something
   * else happened to move the counters. */
  /* Every mint's way of saying these outputs are already used.
   *
   * Nutshell before 0.19: 10002, "outputs have already been signed before".
   * Nutshell now: 11003 "outputs already signed", 11004 "outputs are pending".
   * CDK — which Minibits' mint moved to — answers a swap on used counters with
   * 11008 "Duplicate outputs": its database refuses a blinded message it has
   * stored, signed or pending, and that is the code it sends. Foxy knew only
   * the first wording, so every swap at such a mint failed with "duplicate
   * outputs" and nothing moved the counters on. Seen on a device.
   *
   * A genuine duplicate inside one request would also say 11008. Retrying that
   * is safe: the mint refuses the whole request before signing anything.
   *
   * Read by `mintSaid`: 10002, 11008, and 11003 / 11004 unless the words say
   * what those two numbers meant to Nutshell before the renumbering ("secret
   * too long", "no secret in proofs"), which no moving of counters mends. */
  function alreadySigned(e) {
    var k = mintKind(e);
    return k === 'signed' || k === 'outputs-pending';
  }

  /* CDK's answer to a mint (claim) request on used counters: its database
   * error surfaces as 20006, "Invoice already paid or pending". Only on a
   * claim, and only while the mint still says the quote is PAID — on a melt
   * the same words can mean the invoice really was paid. */
  function mintSaysPaidOrPending(e) {
    return mintKind(e) === 'invoice-paid';
  }

  /* How far counters may still be moved on, per keyset, this session.
   *
   * A restore stops after 300 unused counters in a row. One run of skips is
   * 160 at most, but a claim that kept failing on a PAID quote skipped again on
   * every try, past the 300, and ecash made after that gap could not be found
   * from the twelve words. Once a keyset's 160 are spent, the error stands. */
  var SKIP_BUDGET = 160;
  var skipsLeft = {};

  /* Resolves true once the counters have moved on; false when this session's
   * budget for the keyset is spent, and nothing moved. */
  function skipSignedCounters(w, by) {
    /* The keyset the outputs are made on. Every keyset the mint lists used to
     * move, pushing counters nothing was signed on past what a restore walks. */
    var ids = [];
    if (w.keysetId) {
      ids.push(w.keysetId);
    } else {
      try {
        var sets = (w.keyChain && w.keyChain.getKeysets) ? w.keyChain.getKeysets() : [];
        (sets || []).forEach(function (k) { if (k && k.id && ids.indexOf(k.id) < 0) ids.push(k.id); });
      } catch (e) {}
    }
    ids = ids.filter(function (id) {
      return (skipsLeft[id] === undefined ? SKIP_BUDGET : skipsLeft[id]) >= by;
    });
    if (!ids.length) {
      console.warn('[foxy] counters not moved on: this session has already moved them as far as a restore can follow');
      return Promise.resolve(false);
    }
    ids.forEach(function (id) {
      skipsLeft[id] = (skipsLeft[id] === undefined ? SKIP_BUDGET : skipsLeft[id]) - by;
    });
    /* The phone keeps the counters. Each moves on from where the phone has it,
     * and the phone never moves one down, so there is nothing to merge back
     * afterwards. */
    return sharedCounters.snapshot().then(function (now) {
      return ids.reduce(function (chain, id) {
        return chain.then(function () {
          return sharedCounters.advanceToAtLeast(id, (Number(now[String(id).toLowerCase()]) || 0) + by);
        });
      }, Promise.resolve());
    }).then(function () {
      console.warn('[foxy] counters moved on by', by, 'for', ids.length, 'keyset(s)');
      return true;
    });
  }

  /* Moved on 10, then 50, then 100, before giving up: 160 counters at most.
   * A single +10, as cashu.me and Minibits use, does not clear a longer run of
   * used counters, and the request failed again. 160 stays inside the 300
   * empty counters a restore walks past (three empty batches of 100), and
   * SKIP_BUDGET keeps it there across every attempt in a session, not only
   * within one. */
  var COUNTER_SKIPS = [10, 50, 100];
  // the most steps toward a restore's walk end one request takes (`walkEndJump`, 900 each)
  var WALK_END_STEPS = 30;

  /* The mint refusing the keyset a request's outputs were set out on: NUT error 12001 (not known), 12002 (inactive) or
   * 12003 (expired), cashu-ts's StaleKeysetError for any of them, or the words a mint gives them (Nutshell before the
   * renumbering said them as 11000). A mint that rotated its keys answers this to every request built on the keyset it
   * retired, until the wallet reads its keysets again. */
  function keysetRefused(e) {
    if (e && e.name === 'StaleKeysetError') return true;
    if (e && e.noCounters) return false;
    if (/^keyset-/.test(mintKind(e))) return true;
    var why = String((e && (e.message || e.detail)) || e || '');
    return /keyset/i.test(why) && /stale/i.test(why);
  }

  // quotePaid: for a claim, resolves true while the mint still calls the quote PAID
  /** @param {(function(): *)=} quotePaid */
  function onceMoreIfSigned(w, label, run, quotePaid) {
    var tries = 0;
    var jumps = 0;
    var keysetsRead = false;
    function attempt() {
      return run().catch(function (e) {
        /* A keyset the mint has retired: its keysets read once more from the mint itself (what this session remembers of
         * them dropped first, `forgetMintKeys`, or cashu-ts's own refresh is answered from it: its `repaired` is not a
         * read of the mint), and the request set out again, on whatever keyset is active now, once. A second refusal is
         * the answer, as before. Nothing was signed: the mint refuses the keyset before it looks further. */
        if (!keysetsRead && keysetRefused(e) && w && typeof w.loadMint === 'function') {
          keysetsRead = true;
          console.warn('[foxy] ' + label + ': the mint refused the keyset (' + String((e && e.message) || e).slice(0, 60)
            + '); reading its keysets again and setting the request out once more');
          var at = '';
          try { at = mintOf(w); forgetMintKeys(at); } catch (x) {}
          return Promise.resolve().then(function () { return w.loadMint(true); }).then(function () {
            try { if (at) mintCacheSave(at, w); } catch (x) {}
            return attempt();
          }, function () { throw e; });
        }
        /* (Not a send whose pieces the mint has taken, or may have (`foxyMadeHere`, 04-lost-answers.js `signedCheck`): a
         * second attempt would write new outputs over the ones the mint signed, and pay again.) */
        var used = (alreadySigned(e) && !(e && e.foxyMadeHere))
          ? Promise.resolve(true)
          : (quotePaid && mintSaysPaidOrPending(e))
            ? Promise.resolve().then(quotePaid).then(function (paid) { return !!paid; }, function () { return false; })
            : Promise.resolve(false);
        return used.then(function (yes) {
          if (!yes) throw e;
          /* First, a step toward where a restore's walk at this mint really ended, one step a refusal while the mint keeps
           * refusing (review T2, W2), and no more than WALK_END_STEPS of them for one request. */
          if (jumps < WALK_END_STEPS) {
            jumps++;
            return walkEndJump(w).then(function (moved) {
              if (moved) return attempt();
              jumps = WALK_END_STEPS;
              return skipOn();
            });
          }
          return skipOn();
        });
        function skipOn() {
          if (tries >= COUNTER_SKIPS.length) throw e;
          var by = COUNTER_SKIPS[tries++];
          console.warn('[foxy] ' + label + ': the mint has seen these outputs before (' +
            String((e && e.message) || e).slice(0, 60) + '); moving the counters on by ' + by + ' and trying again');
          return skipSignedCounters(w, by).then(function (moved) {
            if (!moved) throw e;
            return attempt();
          });
        }
      });
    }
    return attempt();
  }

  /* A mint's signatures that fail their DLEQ check (NUT-12).
   *
   * cashu-ts refuses them before anything is stored. Nothing should try again:
   * the same mint sends the same thing, and each attempt burns counters. The
   * person is told once per mint and operation, through onMintTrouble. */
  function badSignatures(e) {
    return /dleq verification failed|dleq proof invalid|signatures do not match the keys|sent invalid signatures/i
      .test(String((e && (e.message || e.detail)) || e || ''));
  }

  /* The mint saying it could not verify these proofs: NUT error 10001 (new table) or 10003 (old), in words that say so
   * (`mintSaid`: "no secret in proofs" with 10001 is a request made wrong, not this), or this wallet's own words for the
   * same. ONE ANSWER, NEVER AN ENDING: a mint that rotated its keys, came back with half its database, or sits behind a
   * proxy that mangled the request says it of its own money, and takes it an hour later (review 2026-11-20, H1). Every
   * place that reads this keeps what it holds, marks it (`refusedNote`), reads the mint's keysets again for the next
   * asking (`keysReadAgain`), and sets it aside where the person can see it only once it has been refused so over days
   * (`refusedLongEnough`). Not on a 5xx (CDK 0.14 says "Token not verified" with 500 and 9999): not even that. */
  function notIssued(e) {
    var said = mintSaid(e);
    return said.kind === 'not-verified' && said.definite;
  }

  /* The mint could not read a piece's point C at all, so it read the request and did nothing of it (red team 2026-11-26, F1): a
   * definite refusal of THAT request, never silence. Exactly two answers, and no other:
   *   Nutshell: HTTP 400, code 0, "The public key could not be parsed or is invalid." (`Proof.C` is a str, and `PublicKey(...)`
   *     throws before anything is done; its middleware answers any exception it did not name so);
   *   CDK: HTTP 422 from its JSON reader, in plain text, naming an input's C: "Failed to deserialize the JSON body into the target
   *     type: inputs[0].C: malformed public key ..." (`err.text`, 22-screen-lock.js, where the body was not JSON).
   * Not a 5xx, not code 0 in other words, not a 422 that names no input's C, and not no answer: those stay what they were. Read as a
   * refusal everywhere (`mintRefused`), and by a card's rows as "not verified" is (`cardRefusal`). */
  function keyUnparsed(e) {
    if (!e || typeof e !== 'object') return false;
    var status = Number(e.status || (e.response && e.response.status)) || 0;
    var body = (e.body && typeof e.body === 'object') ? e.body : null;
    if (status === 400 && (e.code === 0 || (body && body.code === 0))) {
      var said = [e.message, e.detail, body && body.detail, body && body.error].filter(function (t) { return typeof t === 'string'; }).join(' | ');
      return /\bThe public key could not be parsed or is invalid\b/i.test(said);
    }
    if (status === 422 && !body && typeof e.text === 'string') {
      return /^\s*Failed to deserialize the JSON body into the target type: inputs\[\d+\]\.C: (malformed public key|invalid public key)\b/i.test(e.text);
    }
    return false;
  }

  /* How long a mint's refusal of something this phone holds for somebody is asked again before it is set aside: refused
   * NOT_VERIFIED_ASKS times, the first at least NOT_VERIFIED_SPAN_MS before the last. Asked again at each walk that
   * would ask it anyway (a connection, a listen, a settle), never on a clock of its own; set aside by each place's own
   * means, where the person can see it, never deleted. */
  var NOT_VERIFIED_ASKS = 4;
  var NOT_VERIFIED_SPAN_MS = 3 * 24 * 60 * 60 * 1000;

  /* One more refusal written on `rec` (any record this phone keeps: an unclaimed payment, a card's TAKEN row, a kept
   * payment's record, a till's inbox row) as `nv`: { n, first, last, why }. The caller saves `rec`. Answers whether it
   * has now been refused long enough to be set aside (`refusedLongEnough`). A first time written by a clock that ran
   * fast is read as now. */
  function refusedNote(rec, e) {
    if (!rec || typeof rec !== 'object') return false;
    var now = Date.now();
    var nv = (rec.nv && typeof rec.nv === 'object') ? rec.nv : {};
    var first = Number(nv.first) || 0;
    if (!(first > 0) || first > now) first = now;
    rec.nv = { n: (Number(nv.n) || 0) + 1, first: first, last: now,
               why: String((e && typeof e === 'object' ? (e.message || e.detail) : e) || '').slice(0, 80) };
    return refusedLongEnough(rec);
  }
  function refusedLongEnough(rec) {
    var nv = rec && rec.nv;
    if (!nv || typeof nv !== 'object') return false;
    return (Number(nv.n) || 0) >= NOT_VERIFIED_ASKS && (Number(nv.last) || 0) - (Number(nv.first) || 0) >= NOT_VERIFIED_SPAN_MS;
  }

  /* The mint's keysets read again, for the next asking of something it would not verify: what this session remembers of
   * them dropped (`forgetMintKeys`), and the wallet at that mint, if the phone is there, loaded from the mint itself.
   * Resolves whether it was; never rejects. */
  function keysReadAgain(mint) {
    var at = String(mint || '').replace(/\/+$/, '');
    try { if (at) forgetMintKeys(at); } catch (x) {}
    var w = wallet;
    var here = '';
    try { here = w ? mintOf(w) : ''; } catch (x) { here = ''; }
    if (!w || !at || canonicalMint(here) !== canonicalMint(at) || typeof w.loadMint !== 'function' || !routeOpen()) return Promise.resolve(false);
    return Promise.resolve().then(function () { return w.loadMint(true); }).then(function () {
      try { mintCacheSave(here, w); } catch (x) {}
      return true;
    }, function () { return false; });
  }

  var badSigTold = {};
  function reportBadSignatures(host, where) {
    var key = host + '|' + where;
    if (badSigTold[key]) return;
    badSigTold[key] = true;
    console.error('[foxy] ' + host + ' sent signatures that do not verify (' + where + ')');
    if (typeof FoxyWallet._onMintTrouble === 'function') {
      try { FoxyWallet._onMintTrouble({ mint: host, badSignatures: true, where: where }); } catch (x) {}
    }
  }

  /* Paid, not collected: written on the invoice itself.
   *
   * A paid invoice whose claim fails used to leave only a log line while the
   * balance did not move. The reason, how many tries and since when go on the
   * invoice's record, so the app can show it, and a later launch still knows. */
  function noteClaimTrouble(quoteId, e) {
    // not trouble: the phone was on another mint, and nothing was asked (`_claimOnce`)
    if (e && e.foxyElsewhere) return;
    // nor: the mint this phone has just switched to has not answered yet, and nothing was asked (`mintPending`)
    if (e && e.foxyConnecting) return;
    var bad = badSignatures(e);
    var now = Date.now();
    var hit = /** @type {any} */ (null);          // set inside the loop below
    [K.quotes, K.quotesOld].forEach(function (key) {
      var list = load(key, []);
      var changed = false;
      list.forEach(function (q) {
        if (!q || q.quote !== quoteId) return;
        var prev = q.unclaimed || {};
        /* A failure that reserved no counter range is not one of the ten.
         *
         * outputsRecorder marks those: a claim that never left the phone (no
         * Tor yet, on a wake), or one whose ranges the mint refused and gave
         * straight back. The ten exist to bound counters the mint never
         * signs; these bought none. Counting them meant ten badly-timed wakes
         * could file a PAID invoice as given up and stop asking for money
         * that is sitting at the mint. */
        var free = neverSent(e);
        var tries = (prev.tries || 0) + (free ? 0 : 1);
        // the mint answered no (a 4xx or a coded error): nothing was signed
        var refused = (prev.refused || 0) + (mintRefused(e) ? 1 : 0);
        var badly = bad || !!prev.badSignatures;
        q.unclaimed = {
          since: prev.since || now,
          at: now,
          tries: tries,
          refused: refused,
          reason: FoxyWallet.reason(e),
          /* This failure asked the mint nothing (no route, or Tor still coming
           * up). Its reason is about the phone then, not the mint, and the
           * card leaves it out once a route is up (`showStuckInvoice`). */
          /* (Not a store too full for the claim's record: the money waits at the mint for room, and the card says why rather
           * than "retrying", which is what it says of a request that never left for want of a route.) */
          unsent: free && !(e && e.storageFull),
          badSignatures: badly,
          /* Why Foxy stopped asking on its own, or '' while it has not.
           *
           * Refusals were counted and silence was not, so a mint that took the
           * request and never answered was asked again on every connect and
           * every return, for ever. Each ask reserves a counter range the mint
           * never signs, and a long enough run of them hides later ecash from a
           * restore, which walks 300 counters before it gives up — the same
           * harm the refusal cap was added to prevent (audit W2),
           * arrived at by a path nothing was counting.
           *
           * CLAIM_TRIES_MAX is every attempt, however it failed. Ten claims
           * cost a few dozen counters at most, well inside what a restore
           * crosses, and ten automatic attempts across connects and resumes is
           * a long outage. The money stays at the mint and the card still
           * offers a try by hand. */
          gaveUp: badly ? 'signatures'
            : refused >= 3 ? 'refused'
            : tries >= CLAIM_TRIES_MAX ? 'silence'
            : '',
        };
        hit = { quote: q.quote, amount: q.amount, mint: q.mint, unclaimed: q.unclaimed };
        changed = true;
      });
      if (changed) save(key, list);
    });
    if (bad) reportBadSignatures(hostOf((hit && hit.mint) || mintUrl || ''), 'claim');
    if (hit && typeof FoxyWallet._onClaimTrouble === 'function') {
      try { FoxyWallet._onClaimTrouble(hit); } catch (x) {}
    }
    return hit;
  }

  function quoteStillPaid(w, quoteId) {
    return function () {
      return withTimeout(w.checkMintQuoteBolt11(quoteId), 20000, 'the invoice\u2019s state').then(function (q) {
        return String((q && q.state) || '').toUpperCase() === 'PAID';
      });
    };
  }

  /* Asked on `w`, and asked again on a fresh circuit each time it has gone
   * unanswered for a while, a few times, inside the thirty seconds a caller
   * allows. It used to ask again once, which was enough for a circuit that was
   * merely slow; two new circuits that never delivered, in one bad minute,
   * failed a payment that a third would have carried in two seconds.
   *
   * The while is paced to the mint (`askAgainWait`): five seconds at a mint
   * that answers quickly or has not answered yet, and up to twenty at one
   * whose recent answers have been slow, since a busy mint is only made
   * busier by more circuits asking the same thing. Fewer askings fit in a
   * longer wait, so the number of extra circuits shrinks with it, at least
   * one: four at five seconds, two at ten, one at twenty. `within` is the
   * caller's allowance (thirty seconds unless said), and no asking is planned
   * at or past it, so no timer of this outlives the question: the last one
   * goes when the answer comes, when every asking has failed, or by itself
   * before the caller gives up. `FoxyWallet._askAgainMs` and `_askAgainMost`
   * set the wait and the count outright, for the tests.
   *
   * The first asking again can come sooner, at three seconds, where the mint
   * is known to be up (`askAgainWait`, `first`). That is looked at when the
   * three seconds are over, not when the question leaves: in those seconds
   * an answer to another question, the other balance's fee quote say, is
   * what shows the mint answering while this circuit is not. Not up, and the
   * asking waits out the rest of the usual wait. The askings after it keep
   * their pace, and their number is what it was: the first only comes
   * sooner.
   *
   * An answer from any of them is the answer, and says which circuit gave it
   * (`w`), so what follows goes by the road that answered. A failure ends it
   * at once while only one has been asked, as it always did; once more have,
   * it takes every one asked so far failing, and the error is the last one's.
   * What is asked commits to nothing, so several cost nothing but a circuit.
   *
   * `w` is whatever `ask` is given the first time, and every later asking is
   * given what `another()` makes: `onCircuit(w)` unless a caller says
   * otherwise, a wallet view on a circuit of its own. A question that is not
   * a mint's, a Lightning address's lookup (`lookupLnurl`), has no wallet
   * view to put on a circuit, and no mint to pace it by: it passes a maker of
   * fresh circuit labels (`newCircuitLabel`) for the request to carry, and is
   * asked again every five seconds. An `another()` that gives nothing ends
   * the asking again there: a fee quote whose asker has stopped listening
   * (`quoteFee`, `opts.stop`). */
  /* The askings again still waiting on a timer, each as the function that lets go of its timer. iOS runs no page script
   * while Foxy is in the background, so a timer left over from a question asked just before would fire on the way back
   * and ask a mint again about something the person has left: Foxy being put away lets go of them all
   * (`_stopAskingAgain`, from the app's `putAway`). The question itself is not settled by this: it is still answered by
   * the askings already out, or by the caller's own deadline. */
  var askAgainStops = [];

  /* Tor up and carrying nothing, after a return from the background.
   *
   * A phone back after 44 seconds had Tor's circuit up, and every request to the mint went unanswered for about a
   * hundred seconds, through ten askings on other circuits, until Tor rebuilt on its own: every fresh circuit was
   * built through the same guards. So the askings again (`askedAgain`, `statesOf`) are counted here, in a row since
   * Foxy came back, and any answer from a mint puts the count back to none. Each one is told to the phone
   * (`torRebuild`), which decides: at its number (three) it asks Tor once for new circuits, never a restart, at most
   * once per return and not within a minute of the last. While Tor is at it, and until a mint answers or
   * `TOR_REBUILD_SHOWN_MS` passes, the shield on the money card turns its ring and says so (`torRebuilding`).
   *
   * New circuits are built through the guards Tor already holds, and a phone whose guards went down, up and down
   * again was not helped by them. So the count goes on past three, and the phone decides the second stage too: three
   * more unanswered within twenty seconds, with no host at all answering anything since the return, and it switches
   * Tor's network off and on, every connection closed and made again (at most once per return, never within five
   * minutes of the last, never with a swap out). It answers "restarting" then, and the shield says that instead
   * (`torRestarting`). A question out at that moment fails as it does when the route drops, and is asked again by
   * its own rules; what is asked again here (quotes, lookups, checks of pieces) commits to nothing.
   *
   * Counted from launch, not only after Foxy has been put away once (REL-CONN-23): a fresh launch, a return of a few
   * seconds and a walk from Wi-Fi onto cellular with Foxy in front all left stalled circuits as they were. The phone
   * keeps it to once a minute, and answers "no control link" while Tor is not up (a launch has its own screens for
   * that). Being put away (`_stopAskingAgain`) still starts the count over from none. */
  var TOR_REBUILD_SHOWN_MS = 30000;
  var torSilent = { armed: true, count: 0, until: 0, restarting: false, timer: /** @type {any} */ (null) };
  function torSilentAway() {
    torSilent.armed = true;
    torSilent.count = 0;
    torSilentShown(0);
  }
  function torSilentShown(ms) {
    var was = torSilent.until > Date.now();
    clearTimeout(torSilent.timer);
    torSilent.timer = null;
    torSilent.until = ms > 0 ? Date.now() + ms : 0;
    if (!(ms > 0)) torSilent.restarting = false;
    if (ms > 0) torSilent.timer = setTimeout(function () { torSilent.timer = null; torSilentShown(0); }, ms);
    var now = torSilent.until > Date.now();
    if (now !== was && FoxyWallet._onPrivacy) {
      try { FoxyWallet._onPrivacy(FoxyWallet.privacy()); } catch (e) { console.error('[foxy] privacy watcher:', e && e.message); }
    }
  }
  // a mint answered, whatever it said: Tor is carrying
  function torCarried() {
    torSilent.count = 0;
    if (torSilent.until) torSilentShown(0);
  }
  // one asking again on another circuit, the one before it unanswered
  function torSilentAsked() {
    if (!torSilent.armed || !bridged()) return;
    torSilent.count += 1;
    var n = torSilent.count;
    bridgeAsk('torRebuild', { silent: n }, 5000).then(function (said) {
      var what = String(said);
      if (what !== 'rebuilding' && what !== 'restarting') return;
      console.log('[foxy] ' + n + ' askings in a row unanswered since the return: '
        + (what === 'restarting' ? 'Tor\u2019s connections are started again' : 'Tor is asked for new circuits'));
      if (torSilent.count < n) return;
      // the words change while the ring is already turning: pushed as a change all the same
      var turn = what === 'restarting' && !torSilent.restarting && torSilent.until > Date.now();
      torSilent.restarting = what === 'restarting';
      torSilentShown(TOR_REBUILD_SHOWN_MS);
      if (turn && FoxyWallet._onPrivacy) {
        try { FoxyWallet._onPrivacy(FoxyWallet.privacy()); } catch (e) { console.error('[foxy] privacy watcher:', e && e.message); }
      }
    }, function () {});
  }

  /* Whether a native host-approval alert is on screen (`FoxyWallet._hostPrompt`, pushed by Swift's HostApprovals).
   * Retry timers in `askedAgain` and `withPausableTimeout` pause while it is up so time spent reading the alert
   * does not trigger extra circuits or eat into the deadline. */
  var hostPromptUp = false;
  var hostPromptWatchers = [];
  function watchHostPrompt(fn) {
    hostPromptWatchers.push(fn);
    return function () {
      var i = hostPromptWatchers.indexOf(fn);
      if (i >= 0) hostPromptWatchers.splice(i, 1);
    };
  }
  function setHostPrompt(on) {
    var next = !!on;
    if (next === hostPromptUp) return;
    hostPromptUp = next;
    hostPromptWatchers.slice().forEach(function (fn) { try { fn(next); } catch (e) {} });
  }

  /** @param {any=} another @param {number=} within @param {{ paceMs?: number }=} opts */
  function askedAgain(w, what, ask, another, within, opts) {
    return new Promise(function (ok, no) {
      var settled = false, asked = 0, failed = 0, again = null, quit = false;
      var nextAt = 0, pausedAt = 0, remain = 0, fullWait = 0, remainEarly = false;
      var unwatch = function () {};
      var letGo = function () { quit = true; clearTimeout(again); again = null; unwatch(); };
      askAgainStops.push(letGo);
      var began = Date.now();
      var allowed = Number(within) > 0 ? Number(within) : 30000;
      var at = w && ((w.mint && w.mint.mintUrl) || w.mintUrl);
      var set = Number(FoxyWallet._askAgainMs) > 0 ? Number(FoxyWallet._askAgainMs) : 0;
      var pace = opts && Number(opts.paceMs) > 0 ? Number(opts.paceMs) : 0;
      var ms = set || pace || askAgainWait(at || '');
      var most = Number(FoxyWallet._askAgainMost) > 0 ? Number(FoxyWallet._askAgainMost) : 4;
      most = Math.max(1, Math.min(most, Math.floor(allowed / ms) - 1));
      // the first asking may come sooner: at a mint, whose wait is the five-second floor, with no wait set outright
      var sooner = !set && !pace && !!at && ms === ASK_AGAIN_LEAST_MS;
      var next = typeof another === 'function' ? another : function () { return onCircuit(w); };
      var stop = function () {
        settled = true; clearTimeout(again); again = null; unwatch();
        var at = askAgainStops.indexOf(letGo);
        if (at >= 0) askAgainStops.splice(at, 1);
      };
      var yes = function (via) {
        return function (r) { if (settled) return; stop(); ok({ got: r, w: via }); };
      };
      var bad = function (e) {
        failed += 1;
        if (settled || failed < asked) return;
        stop(); no(e);
      };
      var send = function (via) {
        asked += 1;
        Promise.resolve().then(function () { return ask(via); }).then(yes(via), bad);
      };
      /* The next asking, `wait` from now. `early`, for the first only: looked
       * at three seconds in, and asked then if the mint is up, or at the end
       * of `wait` if not. `delayMs`, when resuming from a pause, is the exact
       * remaining delay while `wait` stays the full base wait. */
      var askAgainLater = function (wait, early, delayMs) {
        again = null;
        var look = (delayMs !== undefined && delayMs !== null) ? delayMs : (early ? QUICK_AGAIN_MS : wait);
        // every extra circuit asked, or the next would go when the caller has given up: no timer at all
        if (settled || quit || asked > most || Date.now() - began + look >= allowed) return;
        if (hostPromptUp) {
          pausedAt = pausedAt || Date.now();
          fullWait = wait;
          remain = look;
          remainEarly = !!early;
          return;
        }
        nextAt = Date.now() + look;
        fullWait = wait;
        remainEarly = !!early;
        again = setTimeout(function () {
          again = null;
          if (settled || quit) return;
          if (early && askAgainWait(at, 0, true) !== QUICK_AGAIN_MS) { askAgainLater(wait - QUICK_AGAIN_MS); return; }
          var other;
          try { other = next(); } catch (e) { other = null; }
          if (!other) return;
          console.log('[foxy] ' + what + ' has not answered in ' + Math.round((Date.now() - began) / 1000) + 's; asking again on another circuit');
          torSilentAsked();
          send(other);
          askAgainLater(ms);
        }, look);
      };
      unwatch = watchHostPrompt(function (up) {
        if (settled || quit) return;
        if (up) {
          if (again !== null) {
            pausedAt = Date.now();
            remain = Math.max(0, nextAt - pausedAt);
            clearTimeout(again);
            again = null;
          }
        } else if (pausedAt > 0) {
          began += Date.now() - pausedAt;
          pausedAt = 0;
          askAgainLater(fullWait, remainEarly, remain);
        }
      });
      send(w);
      askAgainLater(ms, sooner);
    });
  }

  /* ---- LNURL-pay speed-ups: retry pace & remembered paid addresses ----
   *
   * 1. Faster retry in `lookupLnurl`/`prefetchLnurl` only (mints keep their own pace above):
   *    - Well-known lookup (`/.well-known/lnurlp`): read-only, retried every 2.5 s.
   *    - Callback (`?amount=...`): creates an invoice on the server, retried every 4 s.
   * 2. Remembered paid addresses (`K.lnurlPaid`, stored in FoxyStore alongside contacts and history,
   *    never logged): keeps the last well-known answer (callback, limits, metadata, commentAllowed)
   *    for up to 30 days and 50 addresses, cleared with history and on wipeDevice. */
  var LNURL_WELL_AGAIN_MS = 2500;
  var LNURL_CB_AGAIN_MS = 4000;
  var LNURL_PAID_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
  var LNURL_PAID_CAP = 50;
  var LNURL_EARLY_MAX_AGE_MS = 5 * 60 * 1000;
  var lnurlLastMeta = /** @type {Object<string, { meta: any, at: number }>} */ ({});

  function lnurlAddrKey(a) {
    var s = String(a || '').trim().replace(/^lightning:/i, '');
    if (/^https:\/\//i.test(s)) {
      try {
        var u = new URL(s);
        return u.protocol.toLowerCase() + '//' + u.host.toLowerCase() + u.pathname + u.search;
      } catch (e) { return s; }
    }
    return s.toLowerCase();
  }

  function lnurlWellUrl(a) {
    var m = /^([a-z0-9._%+-]+)@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(a);
    if (m) return 'https://' + m[2] + '/.well-known/lnurlp/' + m[1];
    if (/^lnurl1/i.test(a)) return FoxyWallet.decodeLnurl(a);
    if (/^https:\/\//i.test(a)) return a;
    throw new Error('That is not a lightning address or LNURL.');
  }

  function lnurlMetaShape(meta) {
    if (!meta || typeof meta !== 'object') return null;
    if (meta.tag && meta.tag !== 'payRequest') return null;
    var cb = typeof meta.callback === 'string' ? meta.callback.trim() : '';
    if (!cb || cb.length > 2048 || !/^https?:\/\//i.test(cb)) return null;
    var desc = typeof meta.metadata === 'string' ? meta.metadata : '';
    if (!desc || desc.length > 16384) return null;
    var minS = Number(meta.minSendable);
    var maxS = Number(meta.maxSendable);
    var comA = Number(meta.commentAllowed);
    return {
      callback: cb,
      minSendable: (isFinite(minS) && minS > 0) ? minS : 0,
      maxSendable: (isFinite(maxS) && maxS > 0) ? maxS : 0,
      metadata: desc,
      commentAllowed: (isFinite(comA) && comA > 0) ? Math.floor(comA) : 0,
    };
  }

  function lnurlPaidMaxAge() {
    var v = Number(FoxyWallet._lnurlPaidMaxAgeMs);
    return (isFinite(v) && v > 0) ? v : LNURL_PAID_MAX_AGE_MS;
  }

  function lnurlPaidCap() {
    var v = Number(FoxyWallet._lnurlPaidCap);
    return (isFinite(v) && v > 0) ? Math.floor(v) : LNURL_PAID_CAP;
  }

  function lnurlNoteMeta(key, meta) {
    var shaped = lnurlMetaShape(meta);
    if (!key || !shaped) return;
    lnurlLastMeta[key] = { meta: shaped, at: Date.now() };
    var keys = Object.keys(lnurlLastMeta);
    if (keys.length > 20) {
      keys.sort(function (x, y) { return (lnurlLastMeta[x].at || 0) - (lnurlLastMeta[y].at || 0); });
      keys.slice(0, keys.length - 20).forEach(function (k) { delete lnurlLastMeta[k]; });
    }
  }

  function lnurlPaidGet(key) {
    if (!key) return null;
    var map = load(K.lnurlPaid, {});
    if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
    var entry = map[key];
    if (!entry || typeof entry !== 'object') return null;
    var at = Number(entry.at) || 0;
    var now = Date.now();
    if (!(at > 0) || now - at > lnurlPaidMaxAge() || at - now > 60000) return null;
    var shaped = lnurlMetaShape(entry);
    if (!shaped) return null;
    return Object.assign({ tag: 'payRequest', at: at }, shaped);
  }

  function lnurlPaidSave(key, meta) {
    var shaped = lnurlMetaShape(meta);
    if (!key || !shaped) return;
    var raw = load(K.lnurlPaid, {});
    var map = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
    var now = Date.now();
    var maxAge = lnurlPaidMaxAge();
    Object.keys(map).forEach(function (k) {
      var e = map[k];
      var t = Number(e && e.at) || 0;
      if (!e || !(t > 0) || now - t > maxAge || t - now > 60000 || !lnurlMetaShape(e)) delete map[k];
    });
    map[key] = Object.assign({ at: now }, shaped);
    var cap = lnurlPaidCap();
    var keys = Object.keys(map);
    if (keys.length > cap) {
      keys.sort(function (x, y) { return (Number(map[x].at) || 0) - (Number(map[y].at) || 0); });
      keys.slice(0, keys.length - cap).forEach(function (k) { delete map[k]; });
    }
    save(K.lnurlPaid, map);
  }

  function lnurlPaidForget(key) {
    if (!key) return;
    var raw = load(K.lnurlPaid, {});
    if (!raw || typeof raw !== 'object' || !raw[key]) return;
    delete raw[key];
    save(K.lnurlPaid, raw);
  }

  function lnurlPaidClear() {
    lnurlLastMeta = {};
    try { FoxyStore.removeItem(K.lnurlPaid); } catch (e) {}
  }

  function lnurlCommitPaid(addr) {
    var key = lnurlAddrKey(addr);
    var noted = key ? lnurlLastMeta[key] : null;
    if (noted && noted.meta) lnurlPaidSave(key, noted.meta);
  }


  /* Each proof's state at the mint, as 'UNSPENT' / 'PENDING' / 'SPENT'. */
  function statesOf(w, list) {
    /* Asked again, on a circuit of its own, when the first has said nothing
     * for six seconds, or longer at a mint whose recent answers have been
     * slow (`askAgainWait`, twenty at most): a second circuit asking a busy
     * mint the same thing is only more load on it. The check reads and
     * changes nothing, so two of them cost nothing — and the first request
     * after a route comes back is the one that waits on a circuit still being
     * built: 21.7 seconds, in front of money that was at risk until it
     * answered. Whichever answers first is the answer. */
    var wait = Number(FoxyWallet._checkAgainMs) > 0 ? Number(FoxyWallet._checkAgainMs)
      : askAgainWait((w && ((w.mint && w.mint.mintUrl) || w.mintUrl)) || '', 6000);
    var asked = new Promise(function (ok, no) {
      var settled = false, second = false, failed = 0;
      var letGo = function () { clearTimeout(again); };
      askAgainStops.push(letGo);
      var done = function () {
        settled = true; clearTimeout(again);
        var at = askAgainStops.indexOf(letGo);
        if (at >= 0) askAgainStops.splice(at, 1);
      };
      var yes = function (r) { if (settled) return; done(); ok(r); };
      var bad = function (e) {
        failed += 1;
        if (settled || (second && failed < 2)) return;
        done(); no(e);
      };
      var again = setTimeout(function () {
        if (settled) return;
        var gone = askAgainStops.indexOf(letGo);
        if (gone >= 0) askAgainStops.splice(gone, 1);
        second = true;
        console.log('[foxy] the mint\u2019s proof check has not answered in ' + Math.round(wait / 1000) + 's; asking again on another circuit');
        var other;
        try { other = onCircuit(w, 'check-again:' + Date.now()); } catch (e) { other = null; }
        if (!other || !other.checkProofsStates) { second = false; return; }
        torSilentAsked();
        Promise.resolve().then(function () { return other.checkProofsStates(list); }).then(yes, bad);
      }, wait);
      Promise.resolve().then(function () { return w.checkProofsStates(list); }).then(yes, bad);
    });
    return withTimeout(asked, 30000, 'the mint\u2019s proof check').then(function (states) {
      return (list || []).map(function (p, k) {
        return String((states[k] && (states[k].state || states[k].State)) || '').toUpperCase();
      });
    });
  }

  /* Before a token is swapped: is any of it spent, or being spent (NUT-07)?
   *
   * A swap reserves counters for its outputs before the mint is asked, and a
   * refusal signs none of them. A receive or a reclaim of a token that was
   * already spent used to swap straight away, and every try widened the run of
   * unsigned counters a restore has to look across (audit W5).
   * import already asked first. Resolves when the swap may go ahead; rejects
   * with `spentMessage` if any proof is SPENT, or says it is PENDING, having
   * reserved nothing.
   *
   * A check that fails — no answer, a timeout — is not a refusal. The swap goes
   * ahead as it did before and the mint decides: a receive should not fail
   * because a question about it did. An answer this cannot read is treated the
   * same way. */
  function refuseSpent(w, list, spentMessage) {
    var ask = (list || []).filter(function (p) { return p && p.secret; });
    if (!ask.length || !w || typeof w.checkProofsStates !== 'function') return Promise.resolve();
    return statesOf(w, ask).then(function (states) {
      if (states.indexOf('SPENT') >= 0) throw new Error(spentMessage);
      if (states.indexOf('PENDING') >= 0) {
        throw new Error('That token is being spent right now (the mint says it is pending), so it was not taken. ' +
          'Try again once it settles.');
      }
    }, function (e) {
      console.warn('[foxy] could not ask the mint whether that token is spent (' +
        String((e && e.message) || e).slice(0, 60) + '); swapping it anyway');
    });
  }

  function allUnspent(states) {
    return states.length > 0 && states.every(function (st) { return st === 'UNSPENT'; });
  }

  /* Proofs carrying a spending condition (NUT-10: P2PK, HTLC).
   *
   * Their secret is a JSON array naming the condition. Foxy holds no keys for
   * conditions — its own P2PK scheme was removed — so none of these can be
   * spent by this wallet, and asking the mint would only return its wording. */
  function lockedProofs(list) {
    return (list || []).filter(function (p) {
      var raw = p && p.secret;
      if (typeof raw !== 'string' || raw.replace(/^\s+/, '').charAt(0) !== '[') return false;
      try { var j = JSON.parse(raw); return Array.isArray(j) && typeof j[0] === 'string'; } catch (e) { return false; }
    });
  }

  var LOCKED = 'That token is locked to someone else\u2019s key, so this wallet cannot claim it.';

  /* A token locked to this phone that the sender can take back after a
   * time: why it was not taken, with the date. */
  function lockedUntilWords(proofs, online) {
    var at = 0;
    (proofs || []).forEach(function (pr) { var t = locktimeOf(pr); if (t > at) at = t; });
    var when = at > 0 ? new Date(at * 1000).toLocaleString() : 'a time this wallet could not read';
    if (at > 0 && at <= Math.floor(Date.now() / 1000)) {
      return 'The time lock on this ecash has passed, so the sender can take it back. It cannot be claimed here.';
    }
    return online
      ? 'This ecash can be taken back by the sender after ' + when
        + ', which is too soon to be safe. Ask them to send it without a time lock.'
      : 'This ecash can be taken back by the sender after ' + when
        + ', so it cannot be accepted offline. Take it when this phone is online.';
  }

  /* The key a P2PK-locked proof is locked to, or '' when it is not that kind.
   *
   * A locked proof's secret is ["P2PK", {nonce, data: <pubkey>, tags}]. Foxy
   * refuses locked proofs it has no key for, and always did; this is what tells
   * the two cases apart, so a token locked to a key this phone made for its own
   * payment request can be claimed while a stranger's is still turned away. */
  function lockedTo(proof) {
    var raw = proof && proof.secret;
    if (typeof raw !== 'string' || raw.replace(/^\s+/, '').charAt(0) !== '[') return '';
    try {
      var j = JSON.parse(raw);
      if (!Array.isArray(j) || j[0] !== 'P2PK') return '';
      var d = j[1] && j[1].data;
      return typeof d === 'string' ? d : '';
    } catch (e) { return ''; }
  }

  /* Who a proof can really be spent by, as NUT-11 counts it — not who its
   * `data` field names.
   *
   * `lockedTo` above reads `data` and stops there, which is the pubkey the
   * lock is written to and not the set of keys that can open it. NUT-11 puts
   * the rest in the tags, and every one of these passes a `data` test while
   * meaning something else entirely:
   *
   *   ["pubkeys", <payer>]          spendable by them as well as by us
   *   ["locktime", <past>]          no witness needed at all: anyone
   *   ["locktime", <past>], refund  theirs again once it passes
   *   ["n_sigs", 2] / SIG_ALL       not openable by our one signature
   *
   * cashu-ts works all of that out and ships the answer — this is its
   * `getP2PKExpectedWitnessPubkeys`, whose own documentation says "if no keys
   * are returned, the proof is unlocked or expired with no refund path". Foxy
   * had reimplemented the question and got it wrong, which is exactly what
   * CASHU-CONFORMANCE.md promises it does not do. Null means "cannot tell",
   * which is never treated as ours. */
  function spendableBy(proof) {
    var raw = proof && proof.secret;
    if (typeof raw !== 'string' || raw.replace(/^\s+/, '').charAt(0) !== '[') return null;
    /* P2PK and nothing else. This only looked at the leading bracket, and
     * `getP2PKExpectedWitnessPubkeys` reads a NUT-14 HTLC's `pubkeys` tag
     * happily — so an HTLC naming this phone was accepted as locked to us
     * alone, and spending it needs a preimage this wallet has not got.
     * The older `lockedTo` checked the kind; this lost it. */
    try {
      var j = JSON.parse(raw);
      if (!Array.isArray(j) || j[0] !== 'P2PK') return null;
      var keys = window.CashuTS.getP2PKExpectedWitnessPubkeys(raw);
      return Array.isArray(keys) ? keys : null;
    } catch (e) { return null; }
  }

  /* Whether a secret carries a locktime at all — in the future as much as the
   * past.
   *
   * `getP2PKExpectedWitnessPubkeys` answers a question about *now*: a locktime
   * an hour away is still active, so it names this phone alone and the lock
   * test passes. Every screen that shows the money as arrived hangs off that
   * test, and the mint has not necessarily taken the proofs yet — a payer sets
   * a locktime a minute out, taps, gets a settled confirmation and the sats
   * counted in the balance, and takes the money back when it expires. Face to
   * face, that is the window in which goods change hands.
   *
   * Foxy asks for no locktime and has no use for one. Any locktime is somebody
   * else's deadline on money this phone is being told is its own. */
  function hasLocktime(proof) {
    try {
      var j = JSON.parse(String((proof && proof.secret) || ''));
      var tags = j && j[1] && j[1].tags;
      return Array.isArray(tags) && tags.some(function (t) {
        return Array.isArray(t) && String(t[0]).toLowerCase() === 'locktime';
      });
    } catch (e) { return true; }
  }

  /* When a proof's locktime falls, in seconds since the epoch: 0 for none,
   * and -1 for one that cannot be read, which is treated as one that has. */
  function locktimeOf(proof) {
    try {
      var j = JSON.parse(String((proof && proof.secret) || ''));
      var tags = j && j[1] && j[1].tags;
      if (!Array.isArray(tags)) return 0;
      /* The mint reads the first tag named exactly `locktime` (cashu-ts, Nutshell; CDK the exact one). Read case-blind with the last one
       * winning, `[["locktime", now+60], ["LOCKTIME", far]]` passed the swap's margin here while the mint saw a minute: two, or one
       * written any other way, is a time this phone cannot trust, read as unreadable (external audit 2026-11-23). */
      var found = tags.filter(function (t) { return Array.isArray(t) && String(t[0]).toLowerCase() === 'locktime'; });
      if (!found.length) return 0;
      if (found.length > 1 || found[0][0] !== 'locktime') return -1;
      /* A whole number of seconds, given as a number or as digits: `Number` read "1800000000.5" as a time and `true` as 1 (outside red
       * team 2); a mint that reads the tag otherwise sees another time than this phone. */
      var v = found[0][1];
      var n = typeof v === 'number' ? v : (typeof v === 'string' && /^[0-9]{1,16}$/.test(v)) ? Number(v) : NaN;
      return (Number.isSafeInteger(n) && n > 0) ? n : -1;
    } catch (e) { return -1; }
  }

  /* How far out a locktime has to be for a token to be taken where the swap
   * follows at once. A day: the swap is seconds, and a phone whose clock is
   * wrong by hours still cannot be handed money that is about to be the
   * sender's again. Audit finding: cashu.me and Nutshell add a refund
   * locktime to a plain send, and every such token was refused whole. */
  var LOCKTIME_MARGIN_S = 86400;

  /* Whether a proof's locktime leaves room to swap it in now. */
  function locktimeFarEnough(proof, now) {
    var at = locktimeOf(proof);
    if (at === 0) return true;
    if (at < 0) return false;
    return at - Math.floor((now || Date.now()) / 1000) >= LOCKTIME_MARGIN_S;
  }

  /* NUT-11's own comparison: "keys are compared using their lowercase
   * x-coordinate (02 or 03 y-parity prefix ignored)". Exact string equality
   * refused a key of ours written the other way round. */
  function sameLockKey(a, b) {
    a = String(a || '').toLowerCase();
    b = String(b || '').toLowerCase();
    if (a.length === 66) a = a.slice(2);
    if (b.length === 66) b = b.slice(2);
    return !!a && a === b;
  }

  /* Locked to this key and to nobody else — the only shape worth calling ours.
   * Anything else is either a stranger's, or ours *and* somebody else's, and
   * the second is the dangerous one because it looks like the first.
   *
   * Being the only key that can sign is not enough to be able to spend it.
   * `["n_sigs","2"]` beside a single key wants two signatures from one key,
   * which NUT-11 says is malformed and the mint must refuse; `SIG_ALL` wants
   * the whole transaction signed, which Foxy has no path for. Both name us and
   * only us, so the key test passes and the money is unspendable — accepted as
   * settled and stuck for ever. cashu-ts already knows the rules, so it is
   * asked. */
  /* `opts.swapNow`: the swap follows at once, so a locktime still a day or
   * more away is no threat — the lock is gone with the swap. Anywhere the
   * proofs would be KEPT on the strength of the lock (offline, handed on, held
   * before the mint has answered) a locktime is refused as before. */
  /* A piece as the mint signed it, and nothing a payer added: { id, amount, secret, C } and its DLEQ (`dleq`: e, s, r) where
   * it has one. A witness on a piece locked to a key of this phone's is this phone's to write when it spends it, and is
   * dropped; on a piece locked to someone else it is theirs, signing it over (ecash handed on locked, `forwardLocked`),
   * and is kept. A blinded lock's key (`p2pk_e`) belongs to an Ecash ID's payment alone (TAP-H7). */
  function plainProof(pr) {
    var out = /** @type {any} */ ({ id: pr.id, amount: pr.amount, secret: pr.secret, C: pr.C });
    var d = pr.dleq;
    if (d && typeof d === 'object' && typeof d.e === 'string' && typeof d.s === 'string') {
      out.dleq = typeof d.r === 'string' ? { e: d.e, s: d.s, r: d.r } : { e: d.e, s: d.s };
    }
    if (pr.witness != null && !ownLockWitness(pr)) out.witness = pr.witness;
    return out;
  }
  // a witness on a piece locked to a key this phone holds a row for: one the payer wrote, never this phone
  function ownLockWitness(pr) {
    if (!pr || pr.witness == null) return false;
    var to = '';
    try { to = String(lockedTo(pr) || ''); } catch (e) { to = ''; }
    return !!to && !!lockRowFor(to);
  }
  /* Whether a piece carries what a payer should not have put on it: a blinded lock's key, or a witness on a piece locked
   * to this phone (`plainProof`). */
  function addedToProof(pr) {
    return !!pr && (pr.p2pk_e != null || ownLockWitness(pr));
  }

  /* Whether a P2PK secret names one key twice: among its spending keys (`data` and the `pubkeys` tag), or among its refund keys. A mint
   * may refuse to spend it (Nutshell wants each key once), so a till's payment written so was taken by the cashier and its forward to
   * the keeper never went in (from the Android review of the shared page). Read by the key's x, as `sameLockKey` reads it. */
  function namesKeyTwice(proof) {
    var j = null;
    try { j = JSON.parse(String((proof && proof.secret) || '')); } catch (e) { return false; }
    if (!Array.isArray(j) || j[0] !== 'P2PK' || !j[1] || typeof j[1] !== 'object') return false;
    var tags = Array.isArray(j[1].tags) ? j[1].tags : [];
    var named = function (name) {
      var out = [];
      tags.forEach(function (t) { if (Array.isArray(t) && t[0] === name) out = out.concat(t.slice(1)); });
      return out;
    };
    var twice = function (list) {
      var seen = {};
      return list.some(function (k) {
        var x = String(k || '').toLowerCase().replace(/^0[23](?=[0-9a-f]{64}$)/, '');
        if (seen[x]) return true;
        seen[x] = true;
        return false;
      });
    };
    return twice([j[1].data].concat(named('pubkeys'))) || twice(named('refund'));
  }

  function onlyLockedTo(proof, pub, opts) {
    var keys = spendableBy(proof);
    if (!keys || keys.length !== 1 || !sameLockKey(keys[0], pub)) return false;
    /* The lock written on the piece itself, as a whole compressed key. cashu-ts reads a bare 32-byte x as 02 and that x, so
     * the checks above say yes, while this phone's rows (`lockRowFor`, `lockKeyMatching`) and the mints read only the whole
     * key: a piece like that can never be claimed (red team 2026-11-23, tap finding 1). */
    var on = '';
    try { on = String(lockedTo(proof) || ''); } catch (e) { on = ''; }
    if (!/^0[23][0-9a-f]{64}$/i.test(on)) {
      console.warn('[foxy] a proof is locked to a key that is not written whole, so no mint will let it be spent');
      return false;
    }
    if (hasLocktime(proof)) {
      if (opts && opts.swapNow && locktimeFarEnough(proof)) {
        console.log('[foxy] a proof locked to this phone carries a locktime far enough out to swap it in now');
      } else {
        console.warn('[foxy] a proof locked to this phone carries a locktime, so it is not ours to keep');
        return false;
      }
    }
    try { window.CashuTS.verifyP2PKSpendingConditions({ secret: proof && proof.secret }); }
    catch (e) {
      console.warn('[foxy] a proof locked to this phone is one it could not spend:',
                   String((e && e.message) || e).slice(0, 90));
      return false;
    }
    return true;
  }

  /* Signed mint quotes (NUT-20).
   *
   * Without one, anyone who learns an invoice's quote id can claim the sats
   * once it is paid — the id is all the mint asks for. With a key on the quote
   * the mint also wants a signature over the outputs, and only this device
   * holds the key.
   *
   * A fresh key for every quote, as Nutshell and cashu.me do: nothing links one
   * invoice to another. Since Build 33 it is derived from the seed, one index
   * each, at a path of its own (03-seed-counters-logs.js `takeQuoteKey`), so the
   * twelve words give a paid quote's key back once its id is known; with none
   * made ahead it is random, as it always was. The key
   * is stored with the quote, in the same write, before the invoice is shown —
   * a quote whose key was lost is money the mint will not release. (Losing both
   * together loses nothing a signed quote adds: the quote id is gone too.)
   * A mint that does not advertise NUT-20 gets an unsigned quote, as before. */
  /* Hex back to bytes, for the library calls that take no other shape. */
  function bytesOfHex(hex) {
    var text = String(hex || '');
    if (text.length % 2 || /[^0-9a-f]/i.test(text)) throw new Error('not hex');
    var out = new Uint8Array(text.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(text.substr(i * 2, 2), 16);
    return out;
  }

  function hexOf(bytes) {
    return Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  /* The Lightning preimage in a mint's answer about a payment (NUT-05), or ''.
   *
   * It is the one receipt a payee cannot argue with: only somebody who was
   * paid that invoice can know it. The mint gives it once the payment has
   * settled, in the melt's own answer or when the quote is asked about
   * later. It was never kept. Thirty-two bytes of hex and nothing else is
   * taken for one; a mint that settles a payment between two of its own
   * users has none to give and says null. */
  function preimageOf(answer) {
    var p = answer && (answer.payment_preimage || (answer.quote && answer.quote.payment_preimage));
    return (typeof p === 'string' && /^[0-9a-f]{64}$/i.test(p)) ? p.toLowerCase() : '';
  }

  /* Whether a mint's answer about a quote is about the quote asked, at the
   * one door every request to a mint goes by (`nativeRequest`). '' when it
   * is, or what is wrong with it.
   *
   * Foxy keeps its invoices and its payments by quote id and asks about each
   * by that id, and what comes back decides whether an invoice is claimed or a
   * payment's held pieces are struck or given back. So an answer is used only
   * when it is about what was asked:
   *
   *   a quote's state (GET .../quote/{method}/{id}): the answer's `quote` is
   *   that id; and for an invoice of this phone's, its unit is the invoice's
   *   and its amount the one the mint named when the invoice was made (the
   *   record's `quoted`), where the answer says one;
   *   several quotes' states in one ask (POST .../quote/{method}/check): one
   *   answer for each quote asked, in the order asked, each as above, or the
   *   whole answer is refused;
   *   a new quote (POST .../quote/{method}): in the unit asked for.
   *
   * The library checks the ids and a batch's count and order itself; this
   * holds them whatever library is under it, and adds the unit and amount of
   * an invoice the phone already holds, which the library cannot know: a
   * check that called a 100 sat invoice paid at 150, or paid in dollars, was
   * claimed. */
  var QUOTE_PATH = /\/v1\/(mint|melt)\/quote\/([A-Za-z0-9_-]+)(?:\/([^\/?#]+))?\/?(?:[?#].*)?$/;
  function quoteAnswerProblem(method, endpoint, requestBody, parsed) {
    var m = QUOTE_PATH.exec(String(endpoint || ''));
    if (!m) return '';
    var side = m[1], how = m[2], last = '';
    try { last = m[3] ? decodeURIComponent(m[3]) : ''; } catch (e) { last = String(m[3]); }
    var verb = String(method || 'GET').toUpperCase();
    var short = function (q) { return String(q).slice(0, 12) + (String(q).length > 12 ? '…' : ''); };
    // an invoice of this phone's, by its id, from its record
    var mine = function (id) {
      if (side !== 'mint') return null;
      var lists = [load(K.quotes, []), load(K.quotesOld, [])];
      for (var i = 0; i < lists.length; i++) {
        for (var j = 0; j < (lists[i] || []).length; j++) if (lists[i][j] && lists[i][j].quote === id) return lists[i][j];
      }
      return null;
    };
    var one = function (asked, got) {
      if (!got || typeof got !== 'object') return 'no record for quote ' + short(asked);
      if (String(got.quote) !== String(asked)) return 'quote ' + short(asked) + ' asked, ' + short(got.quote) + ' answered';
      var rec = mine(asked);
      if (!rec) return '';
      if (rec.unit && typeof got.unit === 'string' && got.unit && got.unit.toLowerCase() !== String(rec.unit).toLowerCase()) {
        return 'quote ' + short(asked) + ' answered in ' + got.unit + ', not ' + rec.unit;
      }
      if (how === 'bolt11' && rec.quoted && got.amount != null && satsOf(got.amount) !== Number(rec.quoted)) {
        return 'quote ' + short(asked) + ' answered for ' + satsOf(got.amount) + ', not ' + rec.quoted;
      }
      return '';
    };
    if (verb === 'GET' && last && last !== 'check') return one(last, parsed);
    if (verb !== 'POST') return '';
    var b = requestBody || {};
    if (last === 'check') {
      var asked = Array.isArray(b.quotes) ? b.quotes.map(String) : [];
      if (!Array.isArray(parsed)) return 'a batch of ' + asked.length + ' asked, no list answered';
      if (parsed.length !== asked.length) return 'a batch of ' + asked.length + ' asked, ' + parsed.length + ' answered';
      for (var k = 0; k < asked.length; k++) {
        var why = one(asked[k], parsed[k]);
        if (why) return 'a batch of ' + asked.length + ': ' + why;
      }
      return '';
    }
    if (!last && parsed && typeof parsed === 'object' && typeof b.unit === 'string' && b.unit
        && typeof parsed.unit === 'string' && parsed.unit && parsed.unit.toLowerCase() !== b.unit.toLowerCase()) {
      return 'a ' + side + ' quote in ' + b.unit + ' asked, one in ' + parsed.unit + ' answered';
    }
    return '';
  }

  function quoteLock(w) {
    try {
      var CT = window.CashuTS;
      if (!w || typeof w.createLockedMintQuote !== 'function') return null;
      if (!CT || !CT.createRandomSecretKey || !CT.getPubKeyFromPrivKey) return null;
      if (!w.getMintInfo().isSupported(20).supported) return null;
      // from the words where one was made ahead (`qk` its index, `qkv` the derivation), and the pool refilled behind it
      var derived = takeQuoteKey();
      if (quoteKeyPool().length < QUOTE_KEY_WANT) setTimeout(function () { primeQuoteKeys(); }, 0);
      if (derived) return derived;
      var sk = CT.createRandomSecretKey();
      return { privkey: hexOf(sk), pubkey: hexOf(CT.getPubKeyFromPrivKey(sk)) };
    } catch (e) {
      return null;
    }
  }

  /* Asked again on another circuit when the first has said nothing for three seconds at a mint that is answering, five
   * otherwise (`askedAgain`), as a fee quote is: a mint quote commits to nothing, and the one nobody pays expires at the mint.
   * The invoice that answers first is the one used. A card's TRANSFER waited 17.5 s on one circuit for a Minibits invoice
   * (2026-11-03), where the fee quote beside it had been asked again at 3 s.
   *
   * Each asking after the first carries a NUT-20 key of its own, as an invoice's askings do (08c-units.js, `askQuote`): two
   * askings with one key are joined at the mint. The caller's `lock` is the object it will file with the quote, so where a later
   * asking is the one that answers, that object is given the answering asking's key, in place, before this resolves: the key on
   * file is always the key the quote was made with. `once`: the caller asks again itself (`askQuote`), and this asks once. */
  function createQuote(w, amount, memo, lock, once) {
    var host = '';
    try { host = hostOf(mintOf(w)); } catch (eH) { host = ''; }
    var ask = function (via, key) {
      return key
        ? via.createLockedMintQuote(amount, key.pubkey, memo || undefined)
        : via.createMintQuoteBolt11(amount, memo);
    };
    var asked;
    if (once || FoxyWallet._invoiceAgainOff) {
      asked = ask(w, lock).then(function (q) { return { q: q, key: lock }; });
    } else {
      var askings = 0;
      asked = askedAgain(w, 'the invoice at ' + (host || 'the mint'), function (via) {
        askings += 1;
        var key = lock;
        if (lock && askings > 1) key = quoteLock(via) || quoteLock(w) || lock;
        return ask(via, key).then(function (q) { return { q: q, key: key }; });
      }, undefined, 25000).then(function (won) { return won.got; });
    }
    return asked.then(function (made) {
      if (lock && made.key && made.key !== lock) {
        lock.privkey = made.key.privkey;
        lock.pubkey = made.key.pubkey;
        // and where it came from: an index of the words, or nothing (random)
        if (made.key.qk !== undefined) { lock.qk = made.key.qk; lock.qkv = made.key.qkv; }
        else { delete lock.qk; delete lock.qkv; }
      }
      return made.q;
    }).then(function (q) {
      /* The invoice is for what the quote says, and that is what is minted (`mintAmountOf`): one for another amount than
       * the one asked, past rounding, is refused before it is shown or paid. */
      var said = quoteAmountOf(q);
      if (said && Math.abs(said - Math.round(Number(amount) || 0)) > QUOTE_ROUNDING) {
        console.warn('[foxy] asked ' + (host || 'the mint') + ' for an invoice for ' + amount + ' and its quote is for ' + said);
        throw new Error((host || fallbackWord('The mint')) + ' made its invoice for ' + said + ', not the ' + amount + ' asked for. Nothing was paid.');
      }
      /* The invoice names the mint's node (05-paying-this-mint.js) — but only
       * a sat invoice. A mint with a dollar balance can have its dollar
       * invoices made by somebody else's node (Forge's come from Flash's node,
       * its sat invoices from its own), and a dollar invoice taken for the
       * mint's own would have the offline path pay a dollar invoice with sat
       * ecash. */
      var unit = 'sat';
      try { unit = unitOf(w && w.unit) || 'sat'; } catch (e) {}
      /* A sat invoice is for the sats asked, past a sat of rounding. The quote's own amount is checked above, but the
       * invoice is what a payer, or this phone's own transfer from another mint, pays: one made out for more than the
       * quote mints would take the difference from whoever pays it (SWP-H2). An invoice with no amount in it says
       * nothing here, and the paying mint's quote reads it. */
      if (unit === 'sat') {
        var msat = null;
        try { msat = FoxyWallet.msatOf(q && q.request); } catch (eM) { msat = null; }
        if (msat && Math.abs(msat - Math.round(Number(amount) || 0) * 1000) > 1000) {
          console.warn('[foxy] asked ' + (host || 'the mint') + ' for an invoice for ' + amount + ' sats and it is made out for ' + (msat / 1000));
          throw new Error((host || fallbackWord('The mint')) + ' made its invoice for ' + Math.round(msat / 1000) + ' sats, not the ' + amount
            + ' asked for. Nothing was paid.');
        }
      }
      try { learnMintNode(mintOf(w), q && q.request, unit); } catch (e) {}
      // the dollar price this mint is quoting, held in memory for the screens (`mintRate`)
      if (unit === 'usd') { try { noteMintRate(mintOf(w), q && q.request, amount); } catch (e) {} }
      return q;
    });
  }

  /* A mint quote's own amount (NUT-04 `amount`), or 0 where it names none. A quote further from the amount asked than
   * this is refused when it is made (`createQuote`): a unit of rounding, as a mint quoting cents may round. */
  var QUOTE_ROUNDING = 1;
  function quoteAmountOf(q) {
    var n = q && q.amount != null ? satsOf(q.amount) : NaN;
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  }

  /* What a claim mints: the quote's own amount where its record kept one (`quoted`, written with the quote, 08c-units.js
   * `keepQuote`; a move note's, 14-moving-between-mints.js), and the amount asked for otherwise. A mint signs for the
   * amount its quote is for, and a claim for another is refused. */
  function mintAmountOf(rec, asked) {
    var n = rec && Number(rec.quoted);
    return Number.isSafeInteger(n) && n > 0 ? n : asked;
  }

  /* How many restores of an ISSUED invoice's outputs in a row held nothing of it (`recoverIssued`), by quote id, and
   * when the last was counted; its record is let go at the third. A watch, a sweep on connect and one on the route
   * coming up can all ask within seconds, and three of those are one slow mint, not three: a miss counts once per
   * ISSUED_MISS_GAP_MS, so the record is let go no sooner than ten minutes after the first (red team 2026-11-22,
   * STR-H11). A restore that holds it clears the count. In memory: a relaunch asks three more times. */
  var issuedMisses = /** @type {Object<string, {n: number, at: number}>} */ ({});
  var ISSUED_MISSES_MAX = 3;
  var ISSUED_MISS_GAP_MS = 5 * 60 * 1000;

  // `lock` is anything carrying { pubkey, privkey } — a stored invoice, a move note — and maybe `quoted` (`mintAmountOf`)
  /* (Its outputs signed, the run of counters reserved and never signed ends there as far as they go: the mint's answer is read as it
   * comes back, 03-seed-counters-logs.js `counterOutSigned`.) */
  function mintQuoteProofs(w, amount, quoteId, lock) {
    var n = mintAmountOf(lock, amount);
    return Promise.resolve(lock && lock.privkey && lock.pubkey
      ? w.mintProofsBolt11(n, { quote: quoteId, pubkey: lock.pubkey }, { privkey: lock.privkey })
      : w.mintProofsBolt11(n, quoteId));
  }

  /* What a mint charges to spend `count` pieces, without holding any yet.
   *
   * `swapFeeFor` needs the proofs in hand. This is for the fee on money that
   * has not arrived — padding a cross-mint payment so the amount asked for is
   * the amount that lands, where the pieces being padded for are the ones the
   * far mint has not issued yet. Zero at a mint that charges nothing, which is
   * most of them, and a ceiling everywhere else: over-padding leaves a few sats
   * at the far mint, which are still the payer's, and under-padding leaves the
   * receiver short, which is the thing that must not happen.
   */
  /* How many pieces an amount is, as a mint issues it: one per bit.
   *
   * A pile claimed fresh from a mint quote comes back in binary denominations,
   * so 50 sats is 32 + 16 + 2 — three pieces, not fifty and not sixty-four. It
   * is what a payment of that amount has to spend, give or take the margin a
   * caller adds, and it is the honest input to a fee estimate. */
  function piecesFor(n) {
    var v = Math.max(0, Math.round(Number(n) || 0));
    var bits = 0;
    while (v) { bits += v & 1; v = Math.floor(v / 2); }
    return bits;
  }

  function feeForInputs(w, count) {
    var n = NaN;
    var id = '';
    try {
      var ks = w.keysets || (w.keys && [w.keys]) || [];
      var one = (w.keysetId) || (ks[0] && (ks[0].id || ks[0]));
      id = String(one || '');
    } catch (e) {}
    try {
      var g = w.getFeesForKeyset(Math.max(1, Math.round(count) || 1), id);
      n = Number(g && g.toString ? g.toString() : g);
    } catch (e2) {}
    if (!isFinite(n) || n < 0) n = 0;
    return Math.ceil(n);
  }

  /* What a send's swap cost, held to what the mint charges for the pieces that went in.
   *
   * It was worked out by subtraction: what went in, less the token, less what was kept. A piece of change that went
   * missing between the swap and the pile was booked as fee that way, and the books still added up, so a real loss
   * would have read as a dear swap and nothing would have said so. The fee is the mint's charge for those inputs
   * (`swapFeeFor`); when the sum says otherwise the mismatch is logged, and `off` and the two figures go on the entry
   * so it says what really went in and what came back. The payment is never refused over it: by now the token exists.
   *
   * `have`: the pile the swap was made from; `split`: { send, keep }, where `keep` holds the pieces of `have` that were
   * not used beside the change. Resolves { fee, wentIn, cameBack, off }, `off` the sats the sum is short (or over). */
  function swapCost(w, have, split) {
    var kept = {};
    ((split && split.keep) || []).forEach(function (p) { if (p && p.secret) kept[String(p.secret)] = true; });
    var inputs = (have || []).filter(function (p) { return p && p.secret && !kept[String(p.secret)]; });
    var untouched = (have || []).filter(function (p) { return p && p.secret && kept[String(p.secret)]; });
    var wentIn = sumProofs(inputs);
    var cameBack = sumProofs((split && split.send) || []) + sumProofs((split && split.keep) || []) - sumProofs(untouched);
    var fee = inputs.length ? swapFeeFor(w, inputs) : 0;
    var off = wentIn - cameBack - fee;
    if (off !== 0) {
      console.warn('[foxy] a send\u2019s swap does not add up: ' + wentIn + ' went in, ' + cameBack + ' came back, and the mint '
        + 'charges ' + fee + ' as its fee for those ' + inputs.length + ' piece(s); ' + Math.abs(off)
        + (off > 0 ? ' is missing' : ' more came back than was paid') + '. The fee is booked as charged.');
    }
    return { fee: fee, wentIn: wentIn, cameBack: cameBack, off: off };
  }

  function swapFeeFor(w, list) {
    var n = NaN;
    try {
      var f = w.getFeesForProofs(list);
      n = Number(f && f.toString ? f.toString() : f);
    } catch (e) {}
    if (!isFinite(n)) {
      // Second route to the same number, in case the first is not on this
      // build of cashu-ts: the per-keyset fee for this many inputs.
      try {
        var g = w.getFeesForKeyset(list.length, list[0] && list[0].id);
        n = Number(g && g.toString ? g.toString() : g);
      } catch (e2) {}
    }
    if (!isFinite(n) || n < 0) n = 0;
    return Math.ceil(n);
  }


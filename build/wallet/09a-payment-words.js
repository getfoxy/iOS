  /* ---- a payment's QUICK CODE: three words both sides show ---------------------------------------------------------------
   *
   * Every payment and receive gets a quick code of three everyday words, a feeling, a color and an animal ("cheerful teal
   * otter"), so two people can name one payment over the phone, and a shop's order can carry the same words. Both sides'
   * Foxys show the same three words because they are made from something both sides already hold, never at random:
   *
   *   Lightning  the payment hash ("ln:" and the hash in small hex): a receive's `payHash`, a payment's invoice (`bolt11`),
   *              or its preimage hashed
   *   ecash      the fingerprint of the pieces paid ("ecash:" and `piecesFingerprint`, a fold of their sorted secrets): the
   *              receiver's entry keeps it (`fp`), the payer's entry and its note on the token keep it (`fp`), and an
   *              entry named by its pieces (a till's, a scanned token's, an Ecash ID's) carries it in its name
   *   on chain   the transaction id ("chain:" and the id in small hex), which only the payer's side is told by its mint
   *
   * The code is SHA-256 of "foxy-words/1" and that text: the first byte picks the feeling (of 128), the second the color
   * (of 32), the third the animal (of 128), 524,288 codes in all. The lists are fixed: a word moved, added or taken out
   * changes every code already shown, and a shop's server and the Android app hold the same lists (tests/quick-code.js pins
   * them, with tests/fixtures/quick-code-vectors.json). Each word is a plain everyday word that is easy to say and to spell
   * after hearing it once.
   *
   * An entry made before entries kept what the code is made from has none, and shows none: never a made-up code.
   *
   * The fingerprint (`piecesFingerprint`, 03-seed-counters-logs.js) is floating-point JavaScript: its products are doubles,
   * rounded, before `>>> 0`. A native port must reproduce that bit for bit; one that multiplies as 32-bit integers gives
   * other words for nearly every payment (the vectors file's `fingerprintIntegerPort` catches it).
   *
   * A code NAMES a payment and never proves one: a payer can choose its pieces to make any code it likes, and 524,288
   * codes means two payments in one history share one often (about one history in five of 500 entries). Nothing is ever
   * keyed on a code: no lookup, match, refund or settlement reads one (tests/quick-code-cases.js pins it). The one search by
   * a code is the person's own, in HISTORY's SEARCH (`wordsAsked`, 20-helpers.js `findPayment`): it lists every payment
   * whose code it is, for the person to tell apart by amount and date, and opens, settles or changes none of them.
   *
   * Shown on the payment's detail (QUICK CODE) and as the HISTORY card's title where the person gave the payment nothing
   * of their own (16-history-lists.js). Worked out on this phone each time it is shown, from what the entry holds: never
   * kept, never sent anywhere, never written to the log. */
  var WORDS_FEELINGS = [
    'active', 'alert', 'amazed', 'awake', 'balanced', 'bashful', 'beaming', 'bold', 'bouncy', 'brainy', 'brave', 'breezy',
    'brilliant', 'bubbly', 'candid', 'carefree', 'careful', 'caring', 'chatty', 'cheerful', 'chirpy', 'classy', 'clever',
    'comfy', 'cool', 'cozy', 'crisp', 'cuddly', 'curious', 'dashing', 'devoted', 'dreamy', 'dynamic', 'eager', 'easy',
    'elegant', 'excited', 'faithful', 'fancy', 'fearless', 'festive', 'fine', 'fluffy', 'fond', 'fresh', 'friendly',
    'generous', 'gentle', 'gifted', 'giggly', 'glad', 'gleeful', 'glowing', 'good', 'grateful', 'handy', 'happy', 'hearty',
    'helpful', 'heroic', 'hopeful', 'humble', 'jolly', 'joyful', 'kind', 'lively', 'loving', 'loyal', 'lucky', 'magic',
    'mellow', 'mindful', 'modest', 'musical', 'neat', 'nice', 'nifty', 'nimble', 'noble', 'patient', 'peaceful', 'playful',
    'pleasant', 'pleased', 'polite', 'positive', 'proud', 'quick', 'quiet', 'quirky', 'radiant', 'relaxed', 'rested', 'shy',
    'silly', 'sincere', 'sleepy', 'smart', 'smiley', 'smooth', 'snug', 'social', 'soft', 'solid', 'sparkly', 'splendid',
    'sporty', 'steady', 'sunny', 'super', 'sweet', 'talented', 'thankful', 'thrilled', 'tidy', 'trusty', 'upbeat', 'useful',
    'vibrant', 'vivid', 'warm', 'willing', 'wise', 'witty', 'wonderful', 'youthful', 'zesty', 'zippy',
  ];
  var WORDS_COLORS = [
    'amber', 'apricot', 'bronze', 'cherry', 'clay', 'cobalt', 'copper', 'crimson', 'denim', 'emerald', 'gold', 'grape',
    'green', 'hazel', 'honey', 'indigo', 'ivory', 'lavender', 'lemon', 'lilac', 'magenta', 'mango', 'maple', 'mint', 'navy',
    'olive', 'orange', 'peach', 'pink', 'purple', 'ruby', 'silver',
  ];
  var WORDS_ANIMALS = [
    'alpaca', 'angelfish', 'anteater', 'antelope', 'armadillo', 'badger', 'beetle', 'bison', 'bluebird', 'bobcat',
    'buffalo', 'bulldog', 'bumblebee', 'bunny', 'butterfly', 'camel', 'canary', 'cardinal', 'caterpillar', 'chipmunk',
    'clam', 'clownfish', 'collie', 'condor', 'crane', 'cricket', 'crow', 'dingo', 'dolphin', 'dragonfly', 'duck',
    'duckling', 'eagle', 'elephant', 'elk', 'falcon', 'ferret', 'finch', 'firefly', 'flamingo', 'fox', 'frog', 'gazelle',
    'gecko', 'gerbil', 'giraffe', 'goat', 'goose', 'gopher', 'grasshopper', 'hamster', 'hawk', 'hedgehog', 'heron', 'hippo',
    'hummingbird', 'husky', 'jaguar', 'jellyfish', 'kangaroo', 'kingfisher', 'kitten', 'kiwi', 'koala', 'ladybug', 'lemur',
    'lion', 'lizard', 'lobster', 'magpie', 'manatee', 'meerkat', 'mink', 'mongoose', 'moth', 'mouse', 'newt', 'octopus',
    'ostrich', 'otter', 'owl', 'panda', 'parakeet', 'parrot', 'pelican', 'penguin', 'piglet', 'platypus', 'pony', 'poodle',
    'porcupine', 'possum', 'puffin', 'puppy', 'rabbit', 'raven', 'reindeer', 'robin', 'rooster', 'salamander', 'sardine',
    'seagull', 'seahorse', 'seal', 'sheep', 'sheepdog', 'skylark', 'snail', 'spaniel', 'sparrow', 'squid', 'squirrel',
    'starfish', 'starling', 'stork', 'sunfish', 'swan', 'tadpole', 'terrier', 'tiger', 'trout', 'tuna', 'turtle', 'wallaby',
    'walrus', 'wombat', 'yak', 'zebra',
  ];
  var WORDS_LABEL = 'foxy-words/1';
  var wordsMemo = {};
  var wordsMemoSize = 0;

  /* The three words for one input ("ln:…", "ecash:…", "chain:…"), or '' for none. */
  function wordsOf(input) {
    var s = String(input || '');
    if (!s) return '';
    if (wordsMemo[s]) return wordsMemo[s];
    var d = sha256(Array.prototype.slice.call(new TextEncoder().encode(WORDS_LABEL + s)));
    var w = WORDS_FEELINGS[d[0] & 127] + ' ' + WORDS_COLORS[d[1] & 31] + ' ' + WORDS_ANIMALS[d[2] & 127];
    // a few hundred at most, the length of the history the screen reads; let go wholesale past that
    if (wordsMemoSize >= 2000) { wordsMemo = {}; wordsMemoSize = 0; }
    wordsMemo[s] = w;
    wordsMemoSize += 1;
    return w;
  }

  /* The QUICK CODE a search names (HISTORY's SEARCH, `findPayment`), in any case and with or without spaces between its
   * words ("Cheerful Teal Otter", "cheerfultealotter"), as one run of small letters with no spaces; or '' when the text is
   * not a feeling, a color and an animal from the lists. Only for the person's own search: a code names a payment and
   * proves none, so whatever it finds is shown to the person, never acted on. */
  function wordsAsked(text) {
    var run = String(text || '').toLowerCase().replace(/\s+/g, '');
    if (!run || run.length > 60 || !/^[a-z]+$/.test(run)) return '';
    for (var i = 0; i < WORDS_FEELINGS.length; i++) {
      var f = WORDS_FEELINGS[i];
      if (run.indexOf(f) !== 0) continue;
      for (var j = 0; j < WORDS_COLORS.length; j++) {
        var c = WORDS_COLORS[j];
        if (run.indexOf(c, f.length) !== f.length) continue;
        if (WORDS_ANIMALS.indexOf(run.slice(f.length + c.length)) >= 0) return run;
      }
    }
    return '';
  }

  /* What an entry's code is made from, read from the entry and its note (`m`), or '' where this phone kept none of it:
   * a Lightning entry first (a payment from a card names its invoice), then on chain, then ecash. */
  function wordsInputOf(r, m) {
    if (!r || typeof r !== 'object') return '';
    /* Marked as having none (`receivedCodeMarks`): a keeper's till row from a cashier that did not say how its sale was paid,
     * whose pieces may be minted from a Lightning invoice the payer knows by its payment hash. None, never another. */
    if (r.noCode === true) return '';
    /* One leg of this phone's own money moving between mints (`payLeg`): its invoice is this phone's own, and its words
     * would name a payment nobody else holds. None, on its card and on its detail (round-2 review N2). */
    if (r.leg === true) return '';
    var meta = m && typeof m === 'object' ? m : {};
    var hex64 = /^[0-9a-f]{64}$/;
    var pay = typeof r.payHash === 'string' ? r.payHash.trim().toLowerCase() : '';
    // (a till keeper's row: the payment hash its cashier said the sale was paid by, `saleHash`, for the code alone)
    if (!/^[0-9a-f]{64}$/.test(pay) && typeof r.saleHash === 'string') pay = r.saleHash.trim().toLowerCase();
    if (!hex64.test(pay) && typeof r.bolt11 === 'string' && r.bolt11) pay = invoicePaymentHash(r.bolt11);
    if (!hex64.test(pay) && typeof r.preimage === 'string' && hex64.test(r.preimage.trim().toLowerCase())) {
      try { pay = hexOf(sha256(Array.prototype.slice.call(bytesOfHex(r.preimage.trim().toLowerCase())))); } catch (e) { pay = ''; }
    }
    if (hex64.test(pay)) return 'ln:' + pay;
    var txid = typeof meta.txid === 'string' ? meta.txid.trim().toLowerCase().replace(/:\d+$/, '') : '';
    if (hex64.test(txid)) return 'chain:' + txid;
    var fp = typeof r.fp === 'string' && r.fp ? r.fp : typeof meta.fp === 'string' && meta.fp ? meta.fp : '';
    if (!fp) {
      var named = /^(?:till-|req-scan-|cid:)([0-9a-z]{14})$/.exec(String(r.hash || ''));
      if (named) fp = named[1];
    }
    if (!fp) {
      var text = [meta.token, meta.kept].filter(function (x) { return typeof x === 'string' && x; })[0];
      if (text) fp = fpOfText(text);
    }
    return fp ? 'ecash:' + fp : '';
  }

  /* The pieces a token names, read from its text alone (`getTokenMetadata`): no wallet, no keysets, no mint asked. Each with
   * its secret, which is all a fingerprint is made of. [] for text that is not a token. */
  function piecesOfText(text) {
    try {
      var t = FoxyWallet.unwrap(text);
      if (!/^cashu[AB]/.test(t)) return [];
      var meta = window.CashuTS.getTokenMetadata(t);
      return (meta && Array.isArray(meta.incompleteProofs) ? meta.incompleteProofs : []).filter(function (p) {
        return !!(p && typeof p.secret === 'string' && p.secret);
      });
    } catch (e) { return []; }
  }

  /* the fingerprint of a token's pieces, read from its text (`piecesOfText`), or '': remembered, as the list reads it often.
   * The memory holds more than the list's 500 entries (`FP_TEXT_MOST`): let go at 300, it emptied on every keystroke of a
   * search over a history of older entries that keep only their token, and every token was read again, 190 to 890 ms a
   * keystroke on a Mac (the review of 2026-11-27; tests/history-find.js C3). */
  var FP_TEXT_MOST = 1000;
  var fpTextMemo = {};
  var fpTextMemoSize = 0;
  function fpOfText(text) {
    var s = String(text || '');
    if (!s) return '';
    if (Object.prototype.hasOwnProperty.call(fpTextMemo, s)) return fpTextMemo[s];
    var held = piecesOfText(s);
    var f = held.length ? piecesFingerprint(held) : '';
    if (fpTextMemoSize >= FP_TEXT_MOST) { fpTextMemo = {}; fpTextMemoSize = 0; }
    fpTextMemo[s] = f;
    fpTextMemoSize += 1;
    return f;
  }

  /* What a receive's entry keeps for its QUICK CODE (`receiveToken`), from the pieces taken and what the caller says of them:
   *   { saleHash } a till keeper's row of a sale the cashier says was paid by Lightning (`opts.payHash`): the pieces were
   *                minted for the cashier's invoice, and the payer and the cashier both know the sale by its payment hash
   *   { noCode }   a caller that says the pieces are not the payer's (`opts.noCode`): a cashier that did not say how its
   *                sale was paid; no code rather than one the payer does not have
   *   { fp }       every other receive: the fingerprint of the pieces taken, which the payer's entry keeps too
   *   {}           pieces with no secret to fingerprint */
  function receivedCodeMarks(proofs, opts) {
    var o = opts && typeof opts === 'object' ? opts : {};
    var pay = typeof o.payHash === 'string' ? o.payHash.trim().toLowerCase() : '';
    /* Kept as `saleHash`, never as the row's `payHash`: it is the cashier's word, which this phone cannot check, so it names the
     * sale for its QUICK CODE and is never shown as the payment's PAYMENT HASH (round-2 review N1) */
    if (/^[0-9a-f]{64}$/.test(pay)) return { saleHash: pay };
    if (o.noCode === true) return { noCode: true };
    var f = piecesFingerprint(proofs);
    return f ? { fp: f } : {};
  }

  /* Whether a payment out is one leg of this phone's own money moving between mints (`pay`'s `opts`): a move (`what:
   * 'transfer'`, 14-moving-between-mints.js `moveRun`: TRANSFER, a payment brought home, a crossing, PAY FROM, a card's
   * WITHDRAW TO), or a caller that says so (`leg`: a card loaded at another mint, a dollar card's own invoice paid from
   * this phone's bitcoin). Its entry is marked `leg`, and the HISTORY card keeps its own word for it, never a QUICK CODE. */
  function payLeg(opts) {
    return !!(opts && (opts.leg === true || opts.what === 'transfer'));
  }

  /* A payment taken at the payer's mint and brought home (`carryHome`): the row its landing wrote at home (`toHash`, the
   * far mint's quote) is given the fingerprint the payment's own row keeps (`fromHash`), so it shows the payer's words
   * where the person looks, at home. Nothing where the payment's row kept none. */
  function carryCodeHome(fromHash, toHash) {
    if (!fromHash || !toHash) return;
    var src = (load(K.log, []) || []).filter(function (e) { return e && e.hash === fromHash; })[0];
    if (src && typeof src.fp === 'string' && /^[0-9a-z]{14}$/.test(src.fp)) amendTx(toHash, { fp: src.fp });
  }

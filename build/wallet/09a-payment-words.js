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

  /* What an entry's code is made from, read from the entry and its note (`m`), or '' where this phone kept none of it:
   * a Lightning entry first (a payment from a card names its invoice), then on chain, then ecash. */
  function wordsInputOf(r, m) {
    if (!r || typeof r !== 'object') return '';
    var meta = m && typeof m === 'object' ? m : {};
    var hex64 = /^[0-9a-f]{64}$/;
    var pay = typeof r.payHash === 'string' ? r.payHash.trim().toLowerCase() : '';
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

  // the fingerprint of a token's pieces, read from its text (`piecesOfText`), or '': remembered, as the list reads it often
  var fpTextMemo = {};
  var fpTextMemoSize = 0;
  function fpOfText(text) {
    var s = String(text || '');
    if (!s) return '';
    if (Object.prototype.hasOwnProperty.call(fpTextMemo, s)) return fpTextMemo[s];
    var held = piecesOfText(s);
    var f = held.length ? piecesFingerprint(held) : '';
    if (fpTextMemoSize >= 300) { fpTextMemo = {}; fpTextMemoSize = 0; }
    fpTextMemo[s] = f;
    fpTextMemoSize += 1;
    return f;
  }

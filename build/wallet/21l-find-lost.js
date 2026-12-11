    /* ---- FIND LOST MONEY and PROVE THIS PAYMENT (08r-find-lost.js, build/app/26zb-find-lost.js) ----
     *
     * `findLostScan()` the background checks, `findLostRow(tx)` one history row, `findLostPaste(text, { askNew })` what the
     * other side sent (a token from a mint not on this phone is asked about only with `askNew`), `findLostSent(scan)` money
     * sent that is not in history, `findLostBalance({ mint, unit })` a balance that seems too low, `proveCheck(tx)` PROVE THIS PAYMENT's question to the mint. `findLostRules` the rules alone, for the
     * tests, and `findLostJournal` the one door to the money journal (08q-find-lost-journal.js). */
    // (Build 34) `onItem` told of each finding as it is known; `findLostSentWaiting` the sent tokens' part of it, each token
    // asked on its own circuit, four at once; `findLostTakeBackHow` whether this phone can take a sent token back
    findLostScan: function (onItem, onAnswer) { return flScan(onItem, onAnswer); },
    findLostSentWaiting: function (onItem, onAnswer) { return flSentWaiting(onItem, onAnswer); },
    findLostTakeBackHow: function (proofs, hash, token) { return flTakeBackHow(proofs, hash, token); },
    findLostRow: function (tx) { return flRowCheck(tx); },
    findLostPaste: function (text, opts) { return flPasteCheck(text, opts); },
    // a paid invoice's ID claimed with the words (`flFromWords`), and SEARCH FURTHER's next span (`further`)
    findLostFromWords: function (text, further) { return flFromWords(text, further); },
    findLostSent: function (scan) { return flSentCheck(scan); },
    findLostBalance: function (o) { return flBalanceCheck(o); },
    proveCheck: function (tx) { return flProveCheck(tx); },
    findLostRules: { pasteRead: function (t) { return flPasteRead(t); }, rowCase: function (t, f) { return flRowCase(t, f); },
      pasteCase: function (p, f) { return flPasteCase(p, f); }, sentCase: function (f) { return flSentCase(f); },
      balanceCase: function (f) { return flBalanceCase(f); }, proofPublic: function (p) { return flProofPublic(p); },
      shareProof: function (b, c) { return flShareProof(b, c); } },
    findLostJournal: flJournal,

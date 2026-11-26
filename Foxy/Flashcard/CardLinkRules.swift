import Foundation

/* The rules a card's link keeps while it talks to a card, with no NFC in them, so FoxyTests can hold the link to them on a
 * Mac (CardLinkRulesTests). CardLink.swift runs them against the phone's own reader; the reader itself needs a phone. */

/// Which look for a card a connect belongs to (FOXY-HIGH-22).
///
/// A look is the sheet looking for a card: a session begun, a card looked for again, a session ended. A connect that finished
/// for an older look, or while another connect was out, or once a card was already held, does not become the card: two looks
/// in flight with a second card in the field put card B under what the bridge knew of card A, its PIN included. Read and moved
/// from any queue: a batch on the card's own queue asks whether the look it began in is still the one.
final class CardLook {
    private let lock = NSLock()
    private var gen = 0
    private var connecting = false

    /// A new look: every connect and every batch of the one before it is now stale.
    func next() {
        lock.lock(); gen += 1; connecting = false; lock.unlock()
    }

    /// The look now, for a batch to ask about later (`still`).
    var now: Int { lock.lock(); defer { lock.unlock() }; return gen }

    /// Whether `token` is still the look now.
    func still(_ token: Int) -> Bool { now == token }

    /// A tag found: the token its connect carries, or nil where it may not connect (a card is held, or a connect is out).
    func mayConnect(holding: Bool) -> Int? {
        lock.lock(); defer { lock.unlock() }
        guard !holding, !connecting else { return nil }
        connecting = true
        return gen
    }

    /// The connect for `token` finished: whether its tag becomes the card. Only for the look it began in, and with no card held.
    func connected(_ token: Int, holding: Bool) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard token == gen else { return false }
        connecting = false
        return !holding
    }
}

/// One answer, said once: the card's own, or the watchdog's, or the session's end, whichever comes first (REL-CONN-42).
final class CardOnce<T> {
    private let lock = NSLock()
    private var tell: ((T) -> Void)?

    init(_ tell: @escaping (T) -> Void) { self.tell = tell }

    /// Says `value` where nothing has been said yet; true when it was this call that said it.
    @discardableResult
    func settle(_ value: T) -> Bool {
        lock.lock()
        let t = tell
        tell = nil
        lock.unlock()
        guard let t else { return false }
        t(value)
        return true
    }

    var settled: Bool { lock.lock(); defer { lock.unlock() }; return tell == nil }
}

/// One batch at a time on a link, and nothing else sent while it is out (review of b4/radio M2): a SELECT sent beside a
/// batch reached the card in the middle of it, the rest went to the applet chosen afresh, and answers from before the
/// choosing were read as the card's after it. What comes meanwhile waits and runs, in order, once the batch is answered,
/// as Android's single card thread runs it. Main queue.
final class CardBatchTurn {
    private(set) var out = false
    private var waiting: [() -> Void] = []

    /// Runs `run` now, or once the batch out is over.
    func whenIdle(_ run: @escaping () -> Void) {
        if out { waiting.append(run) } else { run() }
    }

    /// A batch goes out.
    func begin() { out = true }

    /// The batch is answered: what waited runs, in order, until one of them sends a batch of its own.
    func end() {
        out = false
        while !out, !waiting.isEmpty { waiting.removeFirst()() }
    }
}

enum CardLinkRules {
    /// How long one command may take before it is taken as lost: as long as Android's (NfcCardLink TRANSCEIVE_MS). The
    /// card's longest command, a set-up's, is under two seconds; iOS gave none, and a command the reader never answered held
    /// the page's tap for good (REL-CONN-42).
    static let commandWait: TimeInterval = 10

    /// A batch of commands sent back to back by `transmit`, with no trip to the main queue between them (PERF-CARD-08): each
    /// one asked of `allows` just before it goes, in order; stopped at the first answer that is not 9000 (which is the last),
    /// at a card that left (`lost`), and at a look that is no longer the one it began in (`still`), with nothing more sent.
    /// `done` once, with the answers in order and whether the card was lost or the look changed before the last was answered.
    static func runBatch(_ apdus: [Data], allows: @escaping (Data) -> Bool, still: @escaping () -> Bool,
                         transmit: @escaping (Data, @escaping (Data?) -> Void) -> Void,
                         done: @escaping ([Data], Bool) -> Void) {
        var answers = [Data]()
        func next(_ i: Int) {
            guard i < apdus.count else { done(answers, false); return }
            guard still(), allows(apdus[i]) else { done(answers, true); return }
            transmit(apdus[i]) { answer in
                guard let answer else { done(answers, true); return }
                answers.append(answer)
                guard CardGate.succeeded(answer) else { done(answers, false); return }
                next(i + 1)
            }
        }
        next(0)
    }
}

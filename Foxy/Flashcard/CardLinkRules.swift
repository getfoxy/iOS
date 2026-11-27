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

/// When a new card sheet may begin (phone logs 2026-11-26: every change sheet was refused by iOS as it opened). iOS refuses a
/// session begun while the last one is still going down: the last sheet's end is told about 2.66 to 2.70 s after Foxy closes
/// it (the tick), and a session begun 55 ms after that end was still refused, where ones begun 495 and 638 ms after it were
/// not. So a sheet asked for while the last is going down waits for that end, then `settle`; one asked for soon after an end
/// waits out what is left of `settle`; anything else begins at once. `cap`: an end that never comes is waited on no longer
/// than 3 s from the close, just past the 2.70 s the logs show. A refusal all the same is still opened again (`invalidated`).
/// Times in seconds on one clock; main queue.
struct SheetOpening {
    static let settle = 0.5
    static let cap = 3.0

    enum Wait: Equatable {
        case now
        /// The last end was heard: begin after this many seconds.
        case after(Double)
        /// The last sheet is going down: begin `settle` after its end, or at the latest in this many seconds.
        case untilGone(Double)
    }

    private var closing: (id: ObjectIdentifier, at: Double)?
    private var goneAt: Double?

    /// Foxy closed the session `id` at `at`. Not marked when Foxy was put away (`interrupted`): iOS often never says that
    /// sheet has gone, and a sheet begun soon after would wait the whole cap where it could open at once.
    mutating func closed(_ id: ObjectIdentifier, at: Double, interrupted: Bool = false) {
        guard !interrupted else { return }
        closing = (id, at)
    }

    /// When a sheet waiting on a close at `closedAt` opens: `settle` after the end where it was heard, whatever the cap (the
    /// end comes 2.65 to 2.70 s after the close, so the cap would cut the settle short); the cap only where it never came.
    static func opensAt(closedAt: Double, goneAt: Double?) -> Double {
        goneAt.map { $0 + settle } ?? closedAt + cap
    }

    /// iOS said the session `id` has gone, at `at`. True when it was the one closing: what waits on it may go.
    @discardableResult
    mutating func gone(_ id: ObjectIdentifier, at: Double) -> Bool {
        goneAt = at
        guard closing?.id == id else { return false }
        closing = nil
        return true
    }

    func wait(at now: Double) -> Wait {
        if let c = closing, now - c.at < Self.cap { return .untilGone(c.at + Self.cap - now) }
        if let g = goneAt, now - g < Self.settle { return .after(g + Self.settle - now) }
        return .now
    }
}

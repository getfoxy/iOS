import Foundation

/// The one rule, on the native side: nothing another party can act on leaves
/// the wallet until every write made before it is durable.
///
/// The page stamps every gated message with `w`, the number of the last batch
/// of writes it had made when it posted it, with `wg`, the `gen` of the page
/// that made those writes, and with `dl`, its own deadline for the answer
/// (milliseconds since 1970). A gated action of any page but
/// the one now loaded is refused as it arrives: its batches are no longer
/// taken, so nothing it wrote can become durable, and it must never run on the
/// next page's commits. A gated action of this page runs only once
/// `durable >= w`; until then it is held, first in first out:
/// while anything is held every later message waits behind it, free or gated,
/// except `storePut`, `log` and the haptics, so a free action never overtakes a
/// held one (`tapReceiveStop` past a held `tapReceiveStart`). A held action is
/// answered as refused before sending at its deadline less half a second, so the
/// page never takes an action for lost while native later carries it out.
///
/// Store down. Stalled (no room, an error that may pass, 10 s with no commit):
/// every held and every later gated action is refused before sending, free
/// ones run, and batches are still taken and retried. Broken (a batch out of
/// order, past a ceiling, a damaged file): the same refusals, and no batch of
/// this page is taken again.
///
/// Plain state and no clock or queue of its own: the bridge feeds it, on the
/// main thread, and tests/vectors/native-store.json drives it in FoxyTests and
/// drives the JavaScript stand-in the same way.
final class StoreGate {

    enum Down: Equatable {
        case stalled(String)
        case broken(String)
    }

    /// Actions whose effect stays inside this phone and promises nothing to
    /// anyone, so they need no write to be durable first. Every other action
    /// is gated. THREAT-MODEL.md §1 lists the same names with the same reasons
    /// (StoreGateTests holds the two equal, and the vectors file too).
    static let free: [String: String] = [
        "storePut": "the store's own batches",
        "log": "a line for the console and the LOGS screen",
        "covered": "a nudge that the page has the screen to itself",
        "fieldLog": "reads the LOGS screen's lines back",
        "fieldLogClear": "forgets the LOGS screen's lines",
        "scan": "opens the camera and reads a code into the page",
        "clipboard": "reads the pasteboard into the page",
        "biometric": "asks for the face or the passcode",
        "isDebug": "reads whether this is a Debug build",
        "seedStatus": "reads whether a seed is saved",
        "counterReserve": "advances a native counter, which is durable before it answers",
        "counterReserveAt": "advances a native counter, which is durable before it answers",
        "counterSnapshot": "reads the native counters",
        "p2pkReserve": "advances the native lock-key index, durable before it answers",
        "p2pkPubkeys": "reads public lock keys",
        "previewStart": "shows the camera inside the page",
        "previewStop": "takes the camera away",
        "nameFieldStart": "lays NAME CARD's field of the phone's own over the page's",
        "nameFieldStop": "takes NAME CARD's field away",
        "awake": "keeps the screen lit",
        "shakeStart": "arms a shake of the phone",
        "shakeStop": "disarms a shake of the phone",
    ]

    /// Never wait, even behind a held action: the store's own batches, the log
    /// line, and the haptics (which carry no action at all).
    static let neverWait: Set<String> = ["storePut", "log"]

    /// What a refused action is answered with. The page reads it as "never
    /// left" (`unsent`).
    static let refusal = "Foxy could not save to this phone, so nothing was sent."

    /// A held action is refused this long before the page's own deadline.
    static let deadlineMarginMs: Double = 500

    static func isFree(_ action: String) -> Bool { free[action] != nil }

    /// With no store on the bridge every action runs, as it always has, unless
    /// the session was stopped with its page still up (`shut`): from then until
    /// the next page is loaded a gated action is refused, never run with no gate.
    static func runsWithoutStore(_ action: String, shut: Bool) -> Bool { !shut || isFree(action) }

    struct Message {
        /// nil for a haptic, which has no action.
        var action: String?
        var id: String
        var w: Int?
        /// The `gen` of the page that posted it (the page whose batches `w` counts).
        var wg: Int? = nil
        var dl: Double?
    }

    private struct Held {
        var message: Message
        var arrived: Double
        var run: () -> Void
        var refuse: () -> Void
    }

    private(set) var gen = 0
    /// The last batch of this page taken, and the last made durable.
    private(set) var received = 0
    private(set) var durable = 0
    private(set) var down: Down?
    private var held: [Held] = []

    init() {}

    var heldCount: Int { held.count }
    var heldNames: [String] { held.map { $0.message.action ?? "haptic" } }

    /// A new page: a new `gen`. The old page's held actions are dropped, never
    /// run and never answered (there is nobody to answer): they are `unsent` to
    /// whatever record named them.
    @discardableResult
    func newPage() -> Int {
        gen += 1
        received = 0
        durable = 0
        held = []
        if case .broken = down { down = nil }
        return gen
    }

    /// The page is gone: what it had held is dropped, never run and never
    /// answered. Its `gen` stays until the next page is made.
    func pageGone() {
        held = []
    }

    enum Put: Equatable {
        case accept
        /// From an older page: ignored.
        case stale
        /// Not taken: the store is broken.
        case ignored
        /// Out of order: the store is now broken.
        case broken(String)
    }

    /// A batch arrives. Taken only as the next of the current page.
    func put(gen g: Int, seq: Int) -> Put {
        if g < gen { return .stale }
        if case .broken = down { return .ignored }
        guard g == gen else { return breakDown("a batch of a page this store never started (\(g), now \(gen))") }
        guard seq == received + 1 else { return breakDown("batch \(seq) arrived after \(received)") }
        received = seq
        return .accept
    }

    private func breakDown(_ why: String) -> Put {
        broke(why)
        return .broken(why)
    }

    /// A message arrives. `run` or `refuse` is called now or later, once.
    func arrive(_ m: Message, now: Double, run: @escaping () -> Void, refuse: @escaping () -> Void) {
        guard let action = m.action else { run(); return }           // a haptic
        if Self.neverWait.contains(action) { run(); return }
        let free = Self.isFree(action)
        if down != nil {
            if free { run() } else { refuse() }
            return
        }
        if !free && (m.w == nil || m.wg != gen) { refuse(); return }
        if !held.isEmpty || (!free && (m.w ?? 0) > durable) {
            held.append(Held(message: m, arrived: now, run: run, refuse: refuse))
            return
        }
        run()
    }

    /// A commit landed, whichever page its batches came from: the store can
    /// save again, so a stall ends here even when the commit carried only an
    /// earlier page's batches and the page now loaded has written nothing of
    /// its own yet. Nothing held runs on this alone: each still waits for its
    /// own `w` (`durable`).
    func landed() {
        guard case .stalled = down else { return }
        down = nil
        release()
    }

    /// Everything up to `seq` of page `g` is durable (cumulative).
    func durable(gen g: Int, seq: Int, now: Double = 0) {
        guard g == gen, seq > durable else { return }
        durable = seq
        if case .stalled = down { down = nil }
        release()
    }

    /// Runs the held actions from the front while each may run.
    private func release() {
        while let first = held.first {
            let m = first.message
            let free = m.action.map(Self.isFree) ?? true
            guard free || (m.w ?? Int.max) <= durable else { return }
            held.removeFirst()
            first.run()
        }
    }

    /// The clock: a held action whose page deadline is near is refused.
    func tick(now: Double) {
        guard !held.isEmpty else { return }
        var kept: [Held] = []
        var late: [Held] = []
        for h in held {
            if let dl = h.message.dl, now >= dl - Self.deadlineMarginMs { late.append(h) } else { kept.append(h) }
        }
        guard !late.isEmpty else { return }
        held = kept
        for h in late { h.refuse() }
        release()
    }

    /// A commit failed in a way that may pass, or none landed for 10 s.
    func stall(_ why: String) {
        if case .broken = down { return }
        down = .stalled(why)
        refuseAll()
    }

    /// Broken: no batch of this page is taken again.
    func broke(_ why: String) {
        down = .broken(why)
        refuseAll()
    }

    private func refuseAll() {
        let all = held
        held = []
        for h in all { h.refuse() }
    }
}

/// The store on the bridge: the gate, the writer, the page's callbacks and
/// the clock, on the main thread. The launch makes one for each session
/// (StoreLaunch); the page is never loaded without it.
final class StoreLink {

    let gate: StoreGate
    let writer: StoreWriter?
    /// Runs a line of script in the page.
    var evaluate: (String) -> Void
    var log: (String) -> Void
    /// The store went down broken; the host loads the page again from the file, or opens the store again
    /// (`afterBroken`).
    var onBroken: ((String) -> Void)?
    /// Whether it went down because SQLite said the file itself is damaged or not a database (CORRUPT, NOTADB): loading
    /// the page again against the same connection only meets it again (P2-M8).
    private(set) var brokenByDamage = false

    /// What the host does when the store goes down broken, `times` the times it already did something this app
    /// launch: load the page again from the file; for a damaged file, open the store again (a launch sees the damage
    /// and shows its stop); and past `mostAgain`, stop and say so rather than load forever (P2-M8).
    enum AfterBroken: Equatable { case reload, reopen, stop }
    static let mostAgain = 3
    static func afterBroken(damaged: Bool, times: Int) -> AfterBroken {
        guard times < mostAgain else { return .stop }
        return damaged ? .reopen : .reload
    }
    /// How long the store must stay up before its breaks start counting from none again: `mostAgain` counted every break
    /// of the app's launch, so a phone left open for days stopped at its fourth, however far apart they came.
    static let quietReset: TimeInterval = 600
    /// The times counted before a break at `now`, the last having come at `last`: none again after `quietReset` of quiet.
    static func timesBefore(_ times: Int, last: Date?, now: Date) -> Int {
        guard let last, now.timeIntervalSince(last) < quietReset, now >= last else { return 0 }
        return times
    }
    /// Milliseconds since 1970: the page's `dl` is on the same clock.
    var now: () -> Double = { Date().timeIntervalSince1970 * 1000 }

    /// A batch not durable after this long writes one log line.
    static let slowMs: Double = 2_000
    /// After this long with no commit the store is down, stalled.
    static let stalledMs: Double = 10_000

    /// When each batch of this page not yet durable was taken.
    private var outstanding: [(seq: Int, at: Double)] = []
    private var saidSlow = false
    private var timer: Timer?

    /// Main-thread time per message, for the report (count, longest, over 16 ms).
    private(set) var mainCount = 0
    private(set) var mainLongestMs: Double = 0
    private(set) var mainOver16 = 0

    init(writer: StoreWriter?, evaluate: @escaping (String) -> Void,
         log: @escaping (String) -> Void = { print("[foxy] store: " + $0) }) {
        self.gate = StoreGate()
        self.writer = writer
        self.evaluate = evaluate
        self.log = log
        writer?.committed = { [weak self] upTo in self?.committed(upTo) }
        writer?.failed = { [weak self] error, retrying in self?.failed(error, retrying: retrying) }
    }

    /// A page is about to load: its `gen`.
    func newPage() -> Int {
        outstanding = []
        saidSlow = false
        return gate.newPage()
    }

    func pageGone() {
        gate.pageGone()
        syncHolding()
    }

    /// The writer folds its log only while nothing is held at the door.
    private func syncHolding() {
        writer?.setHolding(gate.heldCount > 0)
    }

    /// The shape of a `storePut`, checked before anything is taken: whole
    /// numbers for gen and seq, and ops of [key, value or null] with string
    /// keys and values. Nothing is converted here (that is the writer's, off
    /// the main thread).
    static func storeBatch(_ body: [String: Any]) -> (gen: Int, seq: Int, ops: [[Any]])? {
        guard let g = body["gen"] as? NSNumber, let s = body["seq"] as? NSNumber,
              let gen = Int(exactly: g.doubleValue), let seq = Int(exactly: s.doubleValue),
              let ops = body["ops"] as? [[Any]] else { return nil }
        for op in ops {
            guard op.count == 2, op[0] is NSString, op[1] is NSString || op[1] is NSNull else { return nil }
        }
        return (gen, seq, ops)
    }

    /// `storePut` from the page.
    func storePut(_ body: [String: Any]) {
        let started = now()
        defer { noteMain(started) }
        guard let b = Self.storeBatch(body) else {
            // a batch that cannot be read cannot be numbered: the page and the file can no longer agree
            if case .broken = gate.down { return }
            told(broken: "a batch that could not be read")
            return
        }
        switch gate.put(gen: b.gen, seq: b.seq) {
        case .accept:
            for op in b.ops {
                if let k = op[0] as? String, k == "foxy.lang" {
                    StoreLangLink.onChange?(op[1] as? String)
                }
            }
            outstanding.append((b.seq, now()))
            writer?.put(StoreWriter.Batch(gen: b.gen, seq: b.seq, ops: b.ops))
            arm()
        case .stale, .ignored:
            return
        case .broken(let why):
            told(broken: why)
        }
    }

    /// Any other message: through the gate.
    func arrive(action: String?, id: String, body: [String: Any], run: @escaping () -> Void, refuse: @escaping () -> Void) {
        let started = now()
        defer { noteMain(started) }
        let w = (body["w"] as? NSNumber).flatMap { Int(exactly: $0.doubleValue) }
        let wg = (body["wg"] as? NSNumber).flatMap { Int(exactly: $0.doubleValue) }
        let dl = (body["dl"] as? NSNumber)?.doubleValue
        gate.arrive(StoreGate.Message(action: action, id: id, w: w, wg: wg, dl: dl), now: now(), run: run, refuse: refuse)
        syncHolding()
        if gate.heldCount > 0 { arm() }
    }

    private func noteMain(_ started: Double) {
        let ms = now() - started
        mainCount += 1
        mainLongestMs = max(mainLongestMs, ms)
        if ms > 16 { mainOver16 += 1 }
    }

    /// A commit landed. The stall it ends is the store's, not a page's: it is
    /// lifted and told to the page now loaded whether or not the commit
    /// carried any of that page's batches (a page loaded again while the
    /// store was stalled may have written nothing yet, and would otherwise be
    /// refused every send until it did).
    private func committed(_ upTo: [Int: Int]) {
        let wasStalled = isStalled
        gate.landed()
        if let seq = upTo[gate.gen] {
            gate.durable(gen: gate.gen, seq: seq, now: now())
            outstanding.removeAll { $0.seq <= seq }
            saidSlow = false
        }
        syncHolding()
        if wasStalled && !isStalled {
            setStalledNow(false)
            log("a commit landed: sending is allowed again")
            tellStalled(false)
        }
        if let seq = upTo[gate.gen] {
            evaluate("window.FoxyStore && FoxyStore._durable(\(gate.gen), \(seq))")
        }
    }

    private var isStalled: Bool { if case .stalled = gate.down { return true }; return false }

    /// Whether the store is stalled, for a page about to load (`.store.js` is made off the main thread).
    private let stalledLock = NSLock()
    private var stalledFlag = false
    var stalledNow: Bool { stalledLock.lock(); defer { stalledLock.unlock() }; return stalledFlag }
    private func setStalledNow(_ on: Bool) { stalledLock.lock(); stalledFlag = on; stalledLock.unlock() }

    /// The page hears a stall begin or end. The word is also left on the page's window, so a page whose store object
    /// has not run yet (loaded again while this is told) reads it as it starts (Web/foxy-store.js).
    private func tellStalled(_ on: Bool) {
        let g = gate.gen
        evaluate("window.__foxyStoreStall = [\(g), \(on)]; window.FoxyStore && FoxyStore._stalled(\(g), \(on))")
    }

    private func failed(_ error: NativeStore.PutError, retrying: Bool) {
        if retrying && !error.isBroken {
            told(stalled: error.description)
        } else {
            if error.isDamage { brokenByDamage = true }
            told(broken: error.description)
        }
    }

    private func told(stalled why: String) {
        let already = isStalled
        gate.stall(why)
        syncHolding()
        if !already && isStalled {
            setStalledNow(true)
            log("STALLED: \(why); nothing is sent until a commit lands")
            tellStalled(true)
        }
    }

    private func told(broken why: String) {
        gate.broke(why)
        setStalledNow(false)
        syncHolding()
        writer?.stop()
        log("BROKEN: \(why); nothing is sent, and the page is loaded again from the file")
        evaluate("window.FoxyStore && FoxyStore._down(\(gate.gen), \(StoreScript.jsonString(why as NSString)))")
        onBroken?(why)
    }

    /// The clock: deadlines, the slow line, and the stall at 10 s.
    func tick() {
        let t = now()
        gate.tick(now: t)
        defer { syncHolding() }
        if let oldest = outstanding.first {
            let waited = t - oldest.at
            if waited >= Self.slowMs && !saidSlow {
                saidSlow = true
                log("a batch has waited \(Int(waited)) ms for its commit")
            }
            if waited >= Self.stalledMs {
                told(stalled: "no commit for \(Int(waited / 1000)) s")
            }
        }
        if outstanding.isEmpty && gate.heldCount == 0 { timer?.invalidate(); timer = nil }
    }

    private func arm() {
        guard timer == nil, Thread.isMainThread else { return }
        let t = Timer(timeInterval: 0.25, repeats: true) { [weak self] _ in self?.tick() }
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }

    deinit { timer?.invalidate() }

    /// The report's line for this session's door, without names of anything
    /// but actions: the main thread's time per message.
    func measures() -> [String: Any] {
        ["main": ["n": mainCount, "longest": Int(mainLongestMs), "over16": mainOver16]]
    }
}

/// Passive bridge letting `NativeStore` and `StoreGate` notify the host's `FoxyLang`
/// when `foxy.lang` loads or changes without coupling `FoxyWebStore` to host code.
enum StoreLangLink {
    private static let lock = NSLock()
    private static var _onChange: ((String?) -> Void)?
    static var onChange: ((String?) -> Void)? {
        get { lock.lock(); defer { lock.unlock() }; return _onChange }
        set { lock.lock(); defer { lock.unlock() }; _onChange = newValue }
    }
}

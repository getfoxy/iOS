import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// What Foxy has been doing, kept on the phone so it can be handed over.
///
/// The device log (`DebugLog`) is the fuller record, but it only exists in a
/// Debug build and only comes off the phone through Xcode. Someone using Foxy
/// has neither. This is the same lines, held in memory, readable by the page,
/// so the ERRORS and LOGS screens can show them and the person can copy them
/// into a message (`build/app/28-field-log.js`).
///
/// It is in EVERY build, which the module's `print` is not. Release builds
/// stay silent where silence is checked — nothing here reaches NSLog or the
/// system log (tools/sim/release-silence.sh) — but a person on a shipped build
/// can still say what went wrong and be believed.
///
/// Nothing leaves the phone on its own. The buffer is memory, apart from the
/// connection diary below: the lines of a fixed list, redacted, saved in
/// Library/Caches/foxy-lastrun.log (at most 3,000, excluded from backups) in
/// every build, Release included, and deleted when the next launch reads them
/// back. The only way out is the person tapping COPY.
enum FieldLog {

    /// A line, with when it happened and whether it reads as trouble.
    struct Line {
        let at: Date
        let text: String
        let bad: Bool
    }

    /// Enough to cover a launch and a real session, not a few minutes.
    ///
    /// It was 600, which is a launch and about five minutes of quiet use — and
    /// tap to pay is not quiet: a payer scanning writes a `something at -NN
    /// dBm` line about twice a second, so ten minutes of it filled the ring
    /// twice over and pushed out everything that said what had gone wrong. On a
    /// Debug build that did not matter, because the file on disk had it all. A
    /// Release build has only this, and a tester's report is only as good as
    /// what survived.
    ///
    /// 2500 lines at roughly 150 bytes is under 400 KB, which is a fair price
    /// for being able to answer someone.
    ///
    /// 10,000 while Foxy is in testing: about 1.5 MB, and a
    /// day of taps instead of an hour of them.
    static let capacity = 10000

    private static let lock = NSLock()
    private static var ring: [Line] = []

    /// Words that mark a line as trouble, so the ERRORS screen can be the short
    /// list rather than the whole thing. Matched on the redacted text.
    private static let troubles = ["error", "failed", "refused", "could not", "cannot",
                                   "no answer", "timed out", "gave up", "stopped asking",
                                   "not connected", "unavailable", "invalid", "rejected"]

    /* ---- the connection lines, kept across one relaunch ---------------- */

    /* Twice a tester was stuck on a gate screen whose buttons did nothing,
     * and twice the only way off it was the app switcher — which threw the
     * buffer away, so both logs handed over afterwards were of the healthy
     * relaunch and said nothing about the session that failed. A record that dies with the app cannot describe the thing
     * that makes people kill the app.
     *
     * Only these lines, and deliberately only these: Tor's progress, the gate's
     * screens, Orbot and the tunnel check. No mint, no amount, no token, no
     * invoice, nothing about a payment's contents (how long its steps took is
     * kept, below): the tap and payment lines the page writes amounts and mints
     * into are kept, outside a Debug build, with those taken out
     * (LogRedaction.forLastRun, outside audit #3). Everything else stays in memory, and this much is a
     * connection diary.
     *
     * Read back once at the next launch and deleted on the spot, so it is one
     * run's worth and never accumulates. */
    /* Matched anywhere in the line, not at its start. The page's own logs reach
     * here wrapped — "[foxy-js] +195ms [log] [foxy] tor gate: connecting" — so
     * a prefix test silently kept only the native half, and the first diary off
     * a phone had every Tor line and not one gate line, which was the
     * half that said what the screen was doing. */
    private static let keepPrefixes = ["[foxy] tor:", "[foxy] tor gate:", "[foxy] orbot:",
                                       "[foxy] tunnel:", "[foxy] tor guards",
                                       /* what the phone was on, and when Foxy was put away: a
                                        * start that stalls reads differently on Low Data Mode, or
                                        * a moment after the app came back. No mint is in either. */
                                       "[foxy] network:", "[foxy] app:",
                                       // tap to pay: which phone, how close, and which way it paid
                                       "[tap] ", "[foxy] tap:",
                                       // where the seconds of a payment went,
                                       // and what became of money that arrived
                                       "[foxy] pay steps:", "[foxy] a request was paid",
                                       "[foxy] a payment for a request",
                                       /* Which screen was up. A dead button in the middle of the
                                        * split's NEXT was a native view parked on a screen that had
                                        * moved on, and the diary could not say so because it kept
                                        * no such line. */
                                       "[foxy] screen ",
                                       // and the banner: a report without a build number is a guess
                                       "[foxy] Foxy ",
                                       // and which page ran: every test build says the same build number
                                       "[foxy] page hash"]

    /* More, in a test build only (a Debug build or TestFlight; never the App Store's).
     * These say what a card held, which request went where and how long it took, and
     * why the seed could not be read: what a tester's report about money rests on, and
     * more of a person's payments than the diary above was meant to hold. */
    private static let keepInTesting = [
        /* The card's taps: what each step took, what it wrote, what a payment was made
         * of, and the one line for the whole tap. A card load or payment that went
         * wrong is usually followed by a restart, and the buffer that held its lines
         * went with it. Matches "card:" and "card clock". */
        "[foxy] card",
        // each request: where, on which circuit, how long, and the answer
        "[foxy] net:",
        // the seed and the keychain: a put-away that could not read the seed says so here
        "[foxy] keychain", "[foxy] seed:"]

    /// Which kind of build this is: "Debug", "TestFlight" or "App Store".
    static let channel: String = {
        #if DEBUG
        return "Debug"
        #else
        return Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt" ? "TestFlight" : "App Store"
        #endif
    }()

    private static func kept(_ text: String) -> Bool {
        if keepPrefixes.contains(where: { text.contains($0) }) { return true }
        return channel != "App Store" && keepInTesting.contains(where: { text.contains($0) })
    }

    /* ---- Tor's circuit lines, folded --------------------------------------
     *
     * A set-up writes a line for every circuit launched, extended and built:
     * a log of 4,158 lines handed over on 2026-11-18 was mostly these, and the
     * kept diary holds 3,000, so they pushed out the lines a report rests on.
     * Every one is kept until the route opens, which is the part a stalled
     * start is read from. After that the ordinary ones are counted, not kept,
     * and said as one line; a circuit that failed (a timeout, destroyed) is
     * still kept on its own line. */
    private static var torOpening = true
    private static var torFolded = 0
    private static var torFoldedBuilt = 0
    private static var torFoldedSince: Date?

    private static func torChatter(_ text: String) -> Bool {
        guard text.contains("[foxy] tor: set-up +") else { return false }
        if text.contains("relay connection") { return !text.contains("failed") }
        guard text.contains(" circuit ") else { return false }
        if text.contains("not built") || text.contains("(timeout)") || text.contains("(destroyed)") { return false }
        return text.hasSuffix(" launched") || text.contains(" extended, ") || text.contains(" built, ") || text.contains(" closed, ")
    }

    /// The folded count as one line, or nil with nothing folded; called with the lock held. It is stored by `write`,
    /// the one place a line is stored, and holds only counts (passed through the redaction all the same).
    private static func torFoldOut(_ now: Date) -> Line? {
        guard torFolded > 0 else { return nil }
        let secs = torFoldedSince.map { now.timeIntervalSince($0) } ?? 0
        let said = "[foxy] tor: \(torFolded) circuit lines folded after the route opened (\(torFoldedBuilt) built) over \(String(format: "%.1f", secs)) s"
        torFolded = 0; torFoldedBuilt = 0; torFoldedSince = nil
        return Line(at: now, text: redact(said), bad: false)
    }
    /* And more of the diary that survives a relaunch.
     *
     * This is the subset a bug report actually rests on, and 120 lines of it
     * was about ninety seconds once tap lines were being kept too. A person who
     * force-quits after a problem — which is what people do — hands over
     * whatever is here. */
    /* 3,000 while Foxy is in testing, and saved as it goes
     * (`saveSoon`), not only on the way to the background: a tester with a
     * stuck screen kills the app and opens it again, and a crash never passes
     * through the background at all. Still only the lines listed above. */
    private static let keepCapacity = 3000
    private static var saveDue = false
    /// Serializes copy+write (`saveForNextRun`) against `clear()`'s clear+delete so an older
    /// or cleared snapshot can never be written back on top of a newer state.
    private static let fileLock = NSLock()

    /// The kept lines written out a few seconds after one is added, at most
    /// once every five seconds, on the log's own queue so `drain()` waits for it.
    private static func saveSoon() {
        // called with the lock held
        guard !saveDue else { return }
        saveDue = true
        queue.asyncAfter(deadline: .now() + 5) {
            lock.lock(); saveDue = false; lock.unlock()
            saveForNextRun()
        }
    }
    private static var keep: [Line] = []

    /// Optional test override for the last-run file URL; nil in the app (uses `Library/Caches/foxy-lastrun.log`).
    static var keepURLOverride: URL?

    private static var keepURL: URL? {
        keepURLOverride ?? FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)
            .first?.appendingPathComponent("foxy-lastrun.log")
    }

    /// Write the connection diary out. Called as Foxy goes to the background,
    /// which is where a force-quit starts, so the run that gets killed is the
    /// run this saves.
    static func saveForNextRun() {
        fileLock.lock()
        defer { fileLock.unlock() }
        lock.lock(); let held = Array(keep.suffix(keepCapacity)); lock.unlock()
        guard let url = keepURL, !held.isEmpty else { return }
        let text = held.map { "\(Int($0.at.timeIntervalSince1970 * 1000))\t\($0.text)" }
            .joined(separator: "\n")
        guard let data = text.data(using: .utf8) else { return }
        #if os(iOS)
        try? data.write(to: url, options: [.atomic, .completeFileProtectionUnlessOpen])
        #else
        try? data.write(to: url, options: [.atomic])
        #endif
        var u = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? u.setResourceValues(values)
    }

    /// (outside audit #3) Whether the last-run record keeps its tap and payment lines whole: in a Debug build only.
    #if DEBUG
    static let lastRunWhole = true
    #else
    static let lastRunWhole = false
    #endif

    /// Read last run's diary into this run's buffer, then delete it. On the log's own queue, ahead of this run's first line
    /// (`begin` writes after it): never on the launch's main thread (outside audit #3: the read-back cleans every row).
    static func takeLastRun() {
        queue.async { readLastRun() }
    }

    private static func readLastRun() {
        guard let url = keepURL,
              let text = try? String(contentsOf: url, encoding: .utf8) else { return }
        try? FileManager.default.removeItem(at: url)
        let lines = text.split(separator: "\n").compactMap { row -> Line? in
            let parts = row.split(separator: "\t", maxSplits: 1)
            guard parts.count == 2, let ms = Double(parts[0]) else { return nil }
            /* (outside audit #3) a record an earlier build saved, amounts and all, comes back as this one keeps it: a row this
             * build does not keep is dropped, the rest cleaned (LogRedaction.lastRunRow) */
            guard let clean = LogRedaction.lastRunRow(String(parts[1]), kept: kept(String(parts[1])), debug: lastRunWhole) else { return nil }
            // said once, however many launches ago it was
            let was = clean
            let body = was.hasPrefix("last run · ") ? was : "last run · " + was
            return Line(at: Date(timeIntervalSince1970: ms / 1000), text: body,
                        bad: troubles.contains { body.lowercased().contains($0) })
        }
        guard !lines.isEmpty else { return }
        lock.lock()
        ring.insert(contentsOf: lines, at: 0)
        if ring.count > capacity { ring.removeFirst(ring.count - capacity) }
        /* And kept again, so they outlive this launch too. Somebody who kills
         * Foxy, opens it, sees the same thing and kills it again used to hand
         * over only the second, shorter run. */
        keep.insert(contentsOf: lines, at: 0)
        if keep.count > keepCapacity { keep.removeFirst(keep.count - keepCapacity) }
        lock.unlock()
    }

    /// The first line of any report: which build, on which phone.
    ///
    /// `DebugLog` has written this since the beginning, and `DebugLog` does not
    /// exist in a Release build — so the one log a TestFlight tester can hand
    /// over was the one that could not say what they were running. Every
    /// question worth asking about a report starts here.
    ///
    /// Nothing identifying: `UIDevice.model` is "iPhone", not the model name,
    /// and there is no identifier for vendor, no name, no locale.
    #if canImport(UIKit)
    static func begin() {
        let device = UIDevice.current
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?"
        let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "?"
        // the date too: a diary's times carry none, and a kept run read the next day said 13:28 after 19:13
        let day = DateFormatter()
        day.locale = Locale(identifier: "en_US_POSIX")
        day.dateFormat = "yyyy-MM-dd"
        write("[foxy] Foxy \(version) (\(build)) \(channel) on \(device.systemName) \(device.systemVersion), \(day.string(from: Date()))")
        // the app switcher opens on this, and a swipe from it may be the last thing a run does
        // Written off the main thread (PERF-APP-04, FOXY-MED-66): this observer is added before the page's, and iOS
        // runs them in order on the main thread, so a write here held the app-switcher cover back by its length.
        NotificationCenter.default.addObserver(forName: UIApplication.willResignActiveNotification,
                                               object: nil, queue: nil) { _ in saveInBackground() }
    }
    #endif

    /// Lines are redacted and stored here, one after another, never on the caller's thread (PERF-APP-04): a print
    /// on the main thread costs a copy of the line, not the fifteen expressions and the word list run over it.
    private static let queue = DispatchQueue(label: "foxy.fieldlog", qos: .utility)

    #if canImport(UIKit)
    /// The kept lines written out on the log's own queue, inside a background task so iOS gives it the time, after
    /// every line already printed has been stored.
    static func saveInBackground() {
        let app = UIApplication.shared
        var task = UIBackgroundTaskIdentifier.invalid
        task = app.beginBackgroundTask(withName: "foxy-field-log") {
            app.endBackgroundTask(task); task = .invalid
        }
        queue.async {
            saveForNextRun()
            DispatchQueue.main.async {
                guard task != .invalid else { return }
                app.endBackgroundTask(task); task = .invalid
            }
        }
    }
    #endif

    /// Wait for every line already written to be stored.
    static func drain() { queue.sync {} }

    /// The ring and the kept lines may run a quarter over before they are cut back to size: cutting the front of a
    /// 10,000-line array on every line moved every line each time (PERF-APP-04). Readers see `capacity` at most.
    private static func trimmed(_ lines: inout [Line], to most: Int) {
        if lines.count > most + most / 4 { lines.removeFirst(lines.count - most) }
    }

    static func write(_ raw: String) {
        let at = Date()
        queue.async { take(raw, at: at) }
    }

    /// One line, on the log's queue: redacted first, and only the redacted text is kept.
    private static func take(_ raw: String, at: Date) {
        let text = redact(raw)
        let low = text.lowercased()
        let line = Line(at: at, text: text, bad: troubles.contains { low.contains($0) })
        lock.lock()
        // what this call stores, in order: a folded count first where one is due, then the line unless it is folded
        var store: [Line] = []
        // a new set-up, or Foxy going away: what was folded is said first, and the next opening is kept whole
        if text.contains("tor: set-up +0 ms") || text.contains("app: in the background") || text.contains("tor: off the network") {
            if let folded = torFoldOut(line.at) { store.append(folded) }
            if text.contains("tor: set-up +0 ms") { torOpening = true }
        }
        if !torOpening && torChatter(text) {
            if torFolded == 0 { torFoldedSince = line.at }
            torFolded += 1
            if text.contains(" built, ") { torFoldedBuilt += 1 }
            if torFolded >= 500, let folded = torFoldOut(line.at) { store.append(folded) }
        } else {
            if text.contains("route is open") || text.contains("tor: circuit established") { torOpening = false }
            store.append(line)
        }
        for one in store {
            ring.append(one)
            trimmed(&ring, to: capacity)
            if kept(one.text) {
                // (outside audit #3) outside a Debug build without its amounts and mints (LogRedaction.forLastRun)
                keep.append(lastRunWhole ? one : Line(at: one.at, text: LogRedaction.forLastRun(one.text), bad: one.bad))
                trimmed(&keep, to: keepCapacity)
                saveSoon()
            }
        }
        lock.unlock()
    }

    /// Everything held, oldest first; `onlyBad` for the ERRORS screen.
    static func lines(onlyBad: Bool = false) -> [Line] {
        drain()
        lock.lock()
        let all = Array(ring.suffix(capacity))
        lock.unlock()
        return onlyBad ? all.filter { $0.bad } : all
    }

    static func clear() {
        drain()
        fileLock.lock()
        defer { fileLock.unlock() }
        lock.lock()
        ring.removeAll()
        keep.removeAll()
        lock.unlock()
        if let url = keepURL { try? FileManager.default.removeItem(at: url) }
    }

    /// The page's shape: [{ at, text, bad }], newest last, as JSON.
    static func json(onlyBad: Bool = false) -> String {
        let out = lines(onlyBad: onlyBad).map { line -> [String: Any] in
            ["at": Int(line.at.timeIntervalSince1970 * 1000), "text": line.text, "bad": line.bad]
        }
        guard let data = try? JSONSerialization.data(withJSONObject: out),
              let s = String(data: data, encoding: .utf8) else { return "[]" }
        return s
    }

    // MARK: Redaction
    //
    // These lines are meant to be copied into a message, which the system log
    // never was. What is removed, and why, is LogRedaction's (a file with no
    // UIKit, so tools/nativetests can hold the shapes to it on a Mac).

    static func redact(_ line: String) -> String { LogRedaction.redact(line) }
}

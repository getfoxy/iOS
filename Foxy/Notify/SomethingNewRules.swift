import Foundation
import CryptoKit

/// SOMETHING NEW's rules, with nothing of the app in them (Foundation only): the relay's two requests, what is owed to
/// it, which background run may do what in the time it has, and which findings are new since the last notification.
/// SomethingNew.swift does the work; these are the decisions it asks, so the tests can ask them too
/// (SomethingNewRulesTests, `swift test --package-path tools/nativetests`).
///
/// The design (the keeper, 2026-12-10, docs/NOTIFICATIONS.md): off by default. At 00, 06, 12 and 18 UTC the relay sends
/// the same empty silent push to every phone that turned it on. The phone wakes, asks its own mints and inboxes over
/// Tor, and shows "You have something new in Foxy" only if something came. The relay and Apple learn only that a phone
/// turned it on.
enum SomethingNewRules {

    /// The relay's onion, `http://<56 characters>.onion`, with no path. Empty until the relay is deployed (FoxyOps
    /// relay/RUNBOOK.md, "The onion address"): with it empty nothing is ever sent off the phone, the switch still works,
    /// and the phone still checks when iOS gives it background time on its own (`BGAppRefreshTask`).
    static let relayAddress = "http://gtr2zjl3evsgoahgyp5ascixofzyktkbvl3ybm2uv5qgjix2f6h735id.onion"

    /// The relay's URL for `path` ("/r" or "/u"), or nil while there is no relay address or it is not an onion.
    static func relayURL(_ path: String, address: String = relayAddress) -> URL? {
        guard path == "/r" || path == "/u" else { return nil }
        guard let base = URL(string: address), base.scheme == "http", let host = base.host?.lowercased(),
              host.hasSuffix(".onion"), host.count == 62, base.path.isEmpty || base.path == "/",
              base.query == nil, base.user == nil else { return nil }
        return URL(string: "http://\(host)\(path)")
    }

    /// A push token as the relay takes it: lowercase hex, 64 to 200 characters, even. Nil for anything else.
    static func tokenHex(_ token: Data) -> String? {
        guard token.count >= 32, token.count <= 100 else { return nil }
        return token.map { String(format: "%02x", $0) }.joined()
    }

    static func validHex(_ s: String) -> Bool {
        s.count >= 64 && s.count <= 200 && s.count % 2 == 0 && s.allSatisfy { ("0"..."9").contains($0) || ("a"..."f").contains($0) }
    }

    /// POST /r: `{"v":1,"t":"<hex>","e":"p"|"s"}` (e: Apple's production push service, or the sandbox a Debug build uses).
    /// Exactly these three keys, and nothing about the phone, its wallet or its person.
    static func registerBody(token: String, sandbox: Bool) -> Data? {
        guard validHex(token) else { return nil }
        return Data("{\"v\":1,\"t\":\"\(token)\",\"e\":\"\(sandbox ? "s" : "p")\"}".utf8)
    }

    /// POST /u: `{"v":1,"t":"<hex>"}`.
    static func unregisterBody(token: String) -> Data? {
        guard validHex(token) else { return nil }
        return Data("{\"v\":1,\"t\":\"\(token)\"}".utf8)
    }

    // MARK: What is owed to the relay

    /// What the phone holds about the relay: the token it last told the relay (`told`, empty if none), tokens whose
    /// removal it still owes (`owedOff`: turned off, or the token changed, while the relay could not be reached), and
    /// tokens whose registration was sent without an answer yet (`tried`: the relay may hold them, so turning off or
    /// moving to another token still owes their removal).
    struct Ledger: Equatable, Codable {
        var told: String = ""
        var toldSandbox = false
        var owedOff: [String] = []
        var tried: [String]? = nil
    }

    /// One request to make, in order: removals owed first, then the registration.
    enum Call: Equatable {
        case register(String)
        case unregister(String)
    }

    /// What must be sent so the relay holds exactly what the person chose. `on`: the switch; `token`: iOS's current
    /// token (nil until iOS gives one). Off: every token the relay may hold is removed. On: an old token is removed and
    /// the current one registered unless it is the one already told (a re-registration when the token changes).
    static func calls(on: Bool, token: String?, sandbox: Bool, ledger: Ledger) -> [Call] {
        var out: [Call] = []
        var gone = ledger.owedOff
        if !ledger.told.isEmpty, !on || (token != nil && token != ledger.told) || (token == ledger.told && sandbox != ledger.toldSandbox) {
            if !gone.contains(ledger.told), token != ledger.told { gone.append(ledger.told) }
        }
        for t in ledger.tried ?? [] where !on || (token != nil && token != t) {
            if !gone.contains(t) { gone.append(t) }
        }
        for t in gone where t != (on ? token : nil) { out.append(.unregister(t)) }
        if on, let token, validHex(token), token != ledger.told || sandbox != ledger.toldSandbox { out.append(.register(token)) }
        return out
    }

    /// The ledger as `call` is about to leave for the relay: a registration whose answer may be lost is noted in `tried`
    /// so turning off or changing tokens still sends a removal (`/u`).
    static func before(_ call: Call, ledger: Ledger) -> Ledger {
        guard case .register(let t) = call, validHex(t) else { return ledger }
        var l = ledger
        var list = l.tried ?? []
        if !list.contains(t) { list.append(t) }
        if list.count > 4 { list = Array(list.suffix(4)) }
        l.tried = list
        return l
    }

    /// The ledger after `call` was answered 204 by the relay.
    static func after(_ call: Call, sandbox: Bool, ledger: Ledger) -> Ledger {
        var l = ledger
        switch call {
        case .register(let t):
            l.told = t; l.toldSandbox = sandbox; l.owedOff.removeAll { $0 == t }
            if var tried = l.tried { tried.removeAll { $0 == t }; l.tried = tried.isEmpty ? nil : tried }
        case .unregister(let t):
            l.owedOff.removeAll { $0 == t }
            if l.told == t { l.told = "" }
            if var tried = l.tried { tried.removeAll { $0 == t }; l.tried = tried.isEmpty ? nil : tried }
        }
        return l
    }

    /// The ledger once the switch is turned off: whatever was told, or sent without an answer, is owed off until the relay answers.
    static func turnedOff(_ ledger: Ledger) -> Ledger {
        var l = ledger
        if !l.told.isEmpty, !l.owedOff.contains(l.told) { l.owedOff.append(l.told) }
        for t in l.tried ?? [] where !t.isEmpty && !l.owedOff.contains(t) { l.owedOff.append(t) }
        l.told = ""
        l.tried = nil
        // at most a few: a removal owed for long is a token Apple has long dropped
        if l.owedOff.count > 4 { l.owedOff = Array(l.owedOff.suffix(4)) }
        return l
    }

    /// Whether iOS's notification authorization status (`UNAuthorizationStatus.rawValue`) means notifications were
    /// turned off in iOS Settings (`.denied` == 1): the phone turns SOMETHING NEW off and tells the relay (`/u`).
    static func permissionRevoked(statusRaw: Int) -> Bool { statusRaw == 1 }

    /// The next 00, 06, 12 or 18 UTC after `now` (the relay's slots).
    static func nextSlot(after now: Date) -> Date {
        let s = Int(floor(now.timeIntervalSince1970))
        return Date(timeIntervalSince1970: TimeInterval((s / 21_600 + 1) * 21_600))
    }

    // MARK: The background run

    /// iOS gives a silent push about 30 seconds. The whole run, Tor parked again included, ends by `deadline` (review L1);
    /// the work (Tor's start, the page's look, the inbox's look, the beta batch) ends by `workEnds`, leaving `parkNeeds` for
    /// putting Tor away (up to 4 s, TorService.backgrounded) and telling iOS it is done.
    static let deadline: TimeInterval = 28
    /// (Outside audit #2, L BGAppRefreshTask) An early end waits this long at most for Tor to park before iOS hears the run
    /// is over (the deadline's 27.75 s and this stay inside iOS's 30).
    static let parkWaitMost: TimeInterval = 1.5
    static let parkNeeds: TimeInterval = 5
    static let workEnds: TimeInterval = deadline - parkNeeds
    /// What a step's own wait keeps back from the time left, to hand its answer on.
    static let margin: TimeInterval = 1
    /// Tor is waited for at most this long; with no Tor by then nothing is asked and the run ends (cut).
    static let torWait: TimeInterval = 15
    /// The beta batch is tried only with this long left of the work's time.
    static let diagNeeds: TimeInterval = 6

    /// (Build 34 audit H7) Whether the run's beta batch may go: a beta build, `diagNeeds` left, a batch waiting, and no
    /// reply lookup (the page's look asks the collector one) within `OnionSpacing.gap` before it (`spacingWait`, the
    /// seconds `OnionSpacing.diagWait` answers): a collector that logs arrival times could otherwise pair the case with
    /// the beta weekly tag. The batch then waits for the next time.
    static func wakeSendsDiagnostics(enabled: Bool, timeLeft: TimeInterval, wants: Bool, spacingWait: TimeInterval) -> Bool {
        enabled && timeLeft >= diagNeeds && wants && spacingWait <= 0
    }

    /// (Build 34 audit H9, review R3) A run that comes while Foxy's own putting-away still works (a payment, the change
    /// top-up or a request out, before Tor is held or parked) waits for it, and starts the moment it is over: it would
    /// open the door that putting-away is shutting, and park Tor under it. It does nothing this time only once less than
    /// `lookNeeds` of the work's time would be left (the putting-away waits 23 s at most, so most runs still look).
    static let lookNeeds: TimeInterval = 4
    static var putAwayWaitMost: TimeInterval { workEnds - lookNeeds }

    enum Start: Equatable { case go, wait, skip }

    static func start(putAwayWorking: Bool, waited: TimeInterval) -> Start {
        guard putAwayWorking else { return .go }
        return waited < putAwayWaitMost ? .wait : .skip
    }

    /// (Build 34 audit review R2) Whether the run, at its deadline, parks Tor and shuts the door itself: only in the
    /// background, never under money in flight, and never where a putting-away newer than the run (Foxy brought to the
    /// front and put away again meanwhile) now has Tor, or is still working: that one parks it when its work is over.
    static func deadlinePark(background: Bool, moneyOut: Bool, putAwayWorking: Bool, newerPutAway: Bool) -> Bool {
        background && !moneyOut && !putAwayWorking && !newerPutAway
    }

    /// The time a step started `elapsed` seconds into the run may wait (review L2): what is left of the work's time, less
    /// the margin; never below zero.
    static func stepWait(elapsed: TimeInterval) -> TimeInterval { max(0, workEnds - elapsed - margin) }

    /// (outside audit #2 OPEN-H9 d) How long a run ended early waits for Tor to leave the network before iOS hears it is over:
    /// what is left of the whole run's time; never below zero.
    static func parkWait(elapsed: TimeInterval) -> TimeInterval { max(0, deadline - elapsed) }

    /// Serializes Tor park calls within one background run (`SomethingNewWake`):
    /// if a park is already in flight (`putAway` parking when `endNow` fires, or two `putAway`
    /// calls in a row), later callers wait for the single active park rather than parking twice.
    final class ParkGate {
        private(set) var parking = false
        private var waiters: [() -> Void] = []

        /// Waits for an in-flight park; if no park is active, runs `then` immediately.
        func wait(_ then: @escaping () -> Void) {
            guard parking else { then(); return }
            waiters.append(then)
        }

        /// Starts a park via `run` if none is in flight, or joins the active park.
        /// `run` is invoked at most once while a park is active; every caller's `then`
        /// runs when that single park finishes.
        func park(_ run: (@escaping () -> Void) -> Void, then: @escaping () -> Void) {
            if parking {
                waiters.append(then)
                return
            }
            parking = true
            waiters.append(then)
            run { [weak self] in
                guard let self else { return }
                self.parking = false
                let pending = self.waiters
                self.waiters = []
                pending.forEach { $0() }
            }
        }
    }

    /// What the run does. It only looks, ever (the keeper, 2026-12-10, review M4): nothing is collected in the background.
    enum Plan: Equatable {
        /// Only what the phone itself holds outside the store: the Ecash ID's inbox, looked at (NewPeek).
        case peek
        /// The page asks the mints and the collector what is waiting, and the ID's inbox is looked at.
        case look
    }

    /// `storeOpen`: the wallet's store can be read (not while the phone is locked if iOS started Foxy afresh for the push).
    /// `page`: the wallet's page is loaded and answering.
    static func plan(storeOpen: Bool, page: Bool) -> Plan { storeOpen && page ? .look : .peek }

    /// (outside audit #3 IOS-M2) The page's background look (`FoxyWallet.newBackground`) starts only while the page is still
    /// kept quiet and Foxy still away, with time for it: once Foxy came to the front (`cameToFrontDuringRun`) the page was
    /// told the route and its look's flag let go, and a look begun then set the flag again, so the page took in no route
    /// for the run's time (about 20 s offline on screen).
    static func pageLooks(plan: Plan, quiet: Bool, background: Bool, wait: TimeInterval) -> Bool {
        plan == .look && quiet && background && wait >= 1.5
    }

    // MARK: New since the last notification

    /// The findings already told, newest last, at most `toldMost`: each kept only as a salted hash (`toldHash`), never as the
    /// key itself, which can be a quote id that alone collects a paid invoice (review M3).
    static let toldMost = 512

    /// SHA-256(salt ‖ key), hex: what the told list keeps of a finding.
    static func toldHash(_ key: String, salt: String) -> String {
        SHA256.hash(data: Data((salt + "\u{0}" + key).utf8)).map { String(format: "%02x", $0) }.joined()
    }

    /// Drops wrap findings (`w:<id>`) whose wrap id is already in `wraps` (read since the look started).
    static func unread(_ found: [String], wraps: [String]) -> [String] {
        guard !wraps.isEmpty else { return found }
        let read = Set(wraps)
        return found.filter { key in
            guard key.hasPrefix("w:") else { return true }
            return !read.contains(String(key.dropFirst(2)))
        }
    }

    /// The findings not told before, as their hashes, in the order found, each once.
    static func fresh(_ found: [String], told: [String], salt: String) -> [String] {
        var seen = Set(told)
        var out: [String] = []
        for k in found where !k.isEmpty && k.count <= 200 {
            let h = toldHash(k, salt: salt)
            if seen.insert(h).inserted { out.append(h) }
        }
        return out
    }

    /// The told list once `fresh` (hashes) has been told.
    static func remember(_ fresh: [String], told: [String]) -> [String] {
        let all = told + fresh
        return all.count > toldMost ? Array(all.suffix(toldMost)) : all
    }

    // MARK: What is kept for the look (a file kept out of backups, review M3)

    /// One REQ of the Ecash ID's inbox as the inbox sends it: its `since` and its 48 keys, x-only hex, in the order sent.
    struct Req: Codable, Equatable {
        var since: Int
        var keys: [String]
    }

    /// The inbox's REQs of today's group (`CashuID.listenAsks` group 0) from the last listen that heard every ID (`day`), as
    /// they were sent, and the next day's as the inbox will send them (made with the seed at that listen): the look resends
    /// only these (review M1).
    struct Look: Codable, Equatable {
        var day: Int
        var today: [Req]
        var tomorrow: [Req]
        /// (Build 34 audit H10) The hash of the IDs' plan of `day` the REQs were made for, and of the next day's
        /// (`planHash`). A look with none (an earlier Build 34's) is taken as made for another plan.
        var plan: String?
        var next: String?
    }

    /// (Build 34 audit H10) The hash of an IDs' plan, as the listen writes it out (`text`: its today's group, each REQ's
    /// since and its IDs' index and day, in order).
    static func planHash(_ text: String) -> String {
        SHA256.hash(data: Data(("foxy-look-plan-1\n" + text).utf8)).map { String(format: "%02x", $0) }.joined()
    }

    /// (Build 34 audit H10) Whether a listen on `day` with the plan hashed `plan` makes `look` stale: its REQs for that day
    /// were made for another plan. The look would then send REQs the inbox no longer sends, and the two side by side, at a
    /// relay, would show which keys are real (the fillers are made from the real keys). A look for a day the listen is not
    /// on is left alone.
    static func lookStale(_ look: Look, day: Int, plan: String) -> Bool {
        if day == look.day { return look.plan != plan }
        if day == look.day + 1 { return look.next != plan }
        return false
    }

    /// The REQs the look may send on UTC `day`: the inbox's own of that day, or none.
    static func lookReqs(_ look: Look?, day: Int) -> [Req] {
        guard let look else { return [] }
        if day == look.day { return look.today }
        if day == look.day + 1 { return look.tomorrow }
        return []
    }

    /// One outer-wrap public key that later copies of an already-dealt-with Ecash ID payment will carry on UTC day `d`.
    /// Dropped once `d < today` and dropped on any seed change.
    struct Mark: Codable, Equatable {
        var p: String
        var d: Int
    }

    /// What the phone keeps for SOMETHING NEW beside the switch, in one file out of backups (`KeptFile`): the salt of the
    /// told hashes, the told hashes, the ids of wraps the inbox has read, the look's REQs, and the copy marks.
    struct Kept: Codable, Equatable {
        var salt: String = ""
        var told: [String] = []
        var wraps: [String] = []
        var look: Look?
        /// (Build 34, wake-collect) Wraps the look was sent that the inbox never read, kept whole and sealed as they came
        /// (`heldEvent`), for the inbox to open first at the next open (`takeHeld`). Never opened in the background: each is
        /// a NIP-59 gift wrap, its content encrypted to one of the day's keys, signed by a key made for it alone.
        var held: [String]?
        /// (review L-c) How many opens each kept wrap was handed to the inbox and not taken, by wrap id: at `heldTriesMost` it goes.
        var heldTries: [String: Int]?
        /// (Build 35) Outer-wrap public keys of later copies of payments already dealt with (Fix A).
        var marks: [Mark]?
        /// (outside audit #2 OPEN-H5) The tag of the seed all this was kept under (StoreSeedTag): another seed, and it goes.
        var seed: String?
    }

    /// (outside audit #2 OPEN-H5) What is kept, for the seed whose tag is `tag` now: as it is when it was kept under that
    /// seed; under another seed (Replace Seed, a restore, a new wallet), only the salt is kept and the rest goes: the old
    /// seed's look (its IDs' REQs), the wraps read and kept, the copy marks, and the told hashes. With the seed not known
    /// now (`tag` nil), as it is: the look then sends nothing (`lookReqs(for:)`).
    static func underSeed(_ k: Kept, tag: String?) -> Kept {
        guard let tag, k.seed != tag else { return k }
        // nothing kept but the salt: nothing to let go, and nothing written for it
        if k.look == nil, k.told.isEmpty, k.wraps.isEmpty, k.held == nil, k.heldTries == nil, k.marks == nil { return k }
        /* (review R2) Kept by an earlier Build 34, which noted no seed: taken as kept under the seed known now, with only its look
         * dropped (the next full listen makes it again). The wraps read and the told hashes stay: dropped, the first wake after
         * the update would take every wrap of the last days as new and say "something new" for nothing. */
        if k.seed == nil {
            var out = k
            out.look = nil
            out.seed = tag
            return out
        }
        var out = Kept(salt: k.salt)
        out.seed = tag
        return out
    }

    static let marksMost = 4096

    /// `k` with `incoming` marks merged: expired marks (`d < today`) dropped, invalid keys or days past `today + 40`
    /// ignored, deduplicated by pubkey, and capped at `marksMost` (oldest dropped: at the cap, an alert too many, never one too few).
    static func addMarks(_ k: Kept, _ incoming: [Mark], today: Int) -> Kept {
        var out = k
        var list = (out.marks ?? []).filter { $0.d >= today }
        var index: [String: Int] = [:]
        for (i, m) in list.enumerated() { index[m.p] = i }
        for raw in incoming {
            let p = raw.p.lowercased()
            guard p.count == 64, p.allSatisfy({ ("0"..."9").contains($0) || ("a"..."f").contains($0) }),
                  raw.d >= today, raw.d <= today + 40 else { continue }
            if let at = index[p] {
                if raw.d > list[at].d { list[at].d = raw.d }
            } else {
                index[p] = list.count
                list.append(Mark(p: p, d: raw.d))
            }
        }
        if list.count > marksMost { list = Array(list.suffix(marksMost)) }
        out.marks = list.isEmpty ? nil : list
        return out
    }

    /// The copy-mark public keys active on UTC `today` (`d >= today`).
    static func activeMarks(_ k: Kept, today: Int) -> Set<String> {
        Set((k.marks ?? []).filter { $0.d >= today }.map(\.p))
    }

    /// `k` with marks whose day has passed (`d < today`) removed.
    static func pruneMarks(_ k: Kept, today: Int) -> Kept {
        guard let marks = k.marks else { return k }
        let kept = marks.filter { $0.d >= today }
        guard kept.count != marks.count else { return k }
        var out = k
        out.marks = kept.isEmpty ? nil : kept
        return out
    }

    /// The REQs the look may send on UTC `day` under the seed tagged `tag`: none where the seed is not known, or is not the
    /// one they were kept under.
    static func lookReqs(_ k: Kept, day: Int, tag: String?) -> [Req] {
        guard let tag, k.seed == tag else { return [] }
        return lookReqs(k.look, day: day)
    }

    /// (outside audit #2 H10) The look as a new Ecash ID is shown: the next day's REQs go, made for the IDs before it.
    static func lookNextDropped(_ k: Kept) -> Kept {
        guard var look = k.look, !(look.tomorrow.isEmpty && look.next == nil) else { return k }
        var out = k
        look.tomorrow = []
        look.next = nil
        out.look = look
        return out
    }

    static let wrapsMost = 2048

    // MARK: Wraps kept for the open (prefetch)

    /// At most this many wraps kept, this many bytes in all, and this many one: past them the oldest go (the inbox still
    /// reads them from the relays at the open, as it always did; keeping them only spares the wait).
    static let heldMost = 32
    static let heldBytesMost = 256 * 1024
    static let heldOneMost = 64 * 1024

    /// The wrap in one relay line (`["EVENT", sub, {…}]`), as it is kept: a kind 1059 event's seven fields and nothing
    /// else, written again with its keys sorted. nil for any other line, or a wrap too large to keep.
    static func heldEvent(line: String) -> (id: String, json: String)? {
        guard line.utf8.count <= 300_000, let data = line.data(using: .utf8),
              let parts = try? JSONSerialization.jsonObject(with: data) as? [Any], parts.count >= 3,
              (parts[0] as? String) == "EVENT", let ev = parts[2] as? [String: Any] else { return nil }
        return heldEvent(object: ev)
    }

    static func heldEvent(object ev: [String: Any]) -> (id: String, json: String)? {
        let hex64 = { (s: String) in s.count == 64 && s.allSatisfy { "0123456789abcdef".contains($0) } }
        guard (ev["kind"] as? NSNumber)?.intValue == 1059,
              let id = (ev["id"] as? String)?.lowercased(), hex64(id),
              let pub = (ev["pubkey"] as? String)?.lowercased(), hex64(pub),
              let sig = ev["sig"] as? String, sig.count == 128,
              let at = (ev["created_at"] as? NSNumber)?.intValue,
              let content = ev["content"] as? String,
              let tags = ev["tags"] as? [[Any]], tags.allSatisfy({ $0.allSatisfy { $0 is String } }) else { return nil }
        let kept: [String: Any] = ["id": id, "pubkey": pub, "sig": sig, "created_at": at, "kind": 1059, "content": content, "tags": tags]
        guard let out = try? JSONSerialization.data(withJSONObject: kept, options: [.sortedKeys, .withoutEscapingSlashes]),
              out.count <= heldOneMost, let json = String(data: out, encoding: .utf8) else { return nil }
        return (id, json)
    }

    /// `k` with these wraps kept: none the inbox read (`wraps`), none twice, the newest kept past the caps.
    static func hold(_ k: Kept, _ events: [(id: String, json: String)]) -> Kept {
        var out = k
        var list = out.held ?? []
        let ids = { (json: String) -> String in heldEvent(line: "[\"EVENT\",\"\",\(json)]")?.id ?? "" }
        var have = Set(list.map(ids))
        for e in events where !have.contains(e.id) && !out.wraps.contains(e.id) {
            list.append(e.json)
            have.insert(e.id)
        }
        if list.count > heldMost { list = Array(list.suffix(heldMost)) }
        while list.reduce(0, { $0 + $1.utf8.count }) > heldBytesMost, !list.isEmpty { list.removeFirst() }
        out.held = list.isEmpty ? nil : list
        return out
    }

    /// The wraps kept, taken: `k` without them. The inbox opens each at once (NostrInbox `takeKept`).
    static func takeHeld(_ k: inout Kept) -> [String] {
        let out = k.held ?? []
        k.held = nil
        return out
    }

    /// The wraps kept, read and left in place: the inbox is handed them, and only those it took go (`dropHeld`, review L2).
    static func heldNow(_ k: Kept) -> [String] { k.held ?? [] }

    /// A kept wrap handed to the inbox at this many opens and never taken (a key the inbox no longer holds) goes (review L-c).
    static let heldTriesMost = 3

    /// `k` without the wraps of these ids, nor any the inbox has read since (`wraps`), nor any `tried` at `heldTriesMost` opens
    /// without being taken.
    static func dropHeld(_ k: Kept, ids: Set<String>, tried: Set<String> = []) -> Kept {
        var out = k
        var tries = out.heldTries ?? [:]
        let left = (out.held ?? []).filter { json in
            guard let id = heldEvent(line: "[\"EVENT\",\"\",\(json)]")?.id else { return false }
            if ids.contains(id) || out.wraps.contains(id) { return false }
            if tried.contains(id) { tries[id, default: 0] += 1 }
            return (tries[id] ?? 0) < heldTriesMost
        }
        out.held = left.isEmpty ? nil : left
        let keep = Set(left.compactMap { heldEvent(line: "[\"EVENT\",\"\",\($0)]")?.id })
        tries = tries.filter { keep.contains($0.key) }
        out.heldTries = tries.isEmpty ? nil : tries
        return out
    }

    /// The file it lives in: written whole, atomically, excluded from iCloud and computer backups, and readable once the
    /// phone has been unlocked after it started (the background run needs it with the phone locked).
    struct KeptFile {
        let url: URL

        /// nil where the file is there and cannot be read (the phone not unlocked since it started): nothing may be written
        /// over it then. An empty `Kept` with a fresh salt where there is no file yet.
        func load() -> Kept? {
            let fm = FileManager.default
            guard fm.fileExists(atPath: url.path) else { return Kept(salt: Self.newSalt()) }
            // there and not readable (protected until the first unlock): nil, and nothing is written over it
            guard let d = try? Data(contentsOf: url) else { return nil }
            // read but not ours (broken): started again
            guard var k = try? JSONDecoder().decode(Kept.self, from: d) else { return Kept(salt: Self.newSalt()) }
            if k.salt.count != 64 { k.salt = Self.newSalt(); k.told = [] }
            return k
        }

        func save(_ k: Kept) {
            let fm = FileManager.default
            let folder = url.deletingLastPathComponent()
            try? fm.createDirectory(at: folder, withIntermediateDirectories: true)
            guard let d = try? JSONEncoder().encode(k) else { return }
            #if os(iOS)
            try? d.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            #else
            try? d.write(to: url, options: [.atomic])
            #endif
            var u = url
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? u.setResourceValues(values)
        }

        func remove() { try? FileManager.default.removeItem(at: url) }

        static func newSalt() -> String {
            var g = SystemRandomNumberGenerator()
            return (0..<32).map { _ in String(format: "%02x", UInt8.random(in: 0...255, using: &g)) }.joined()
        }
    }

    /// (outside audit #2 M12) iOS's push token and what the relay was told (`Ledger`), in a file of their own out of backups
    /// (`PushFile`), never in UserDefaults, which iOS backs up. Kept apart from `Kept`, which goes when the switch is turned
    /// off: a removal owed to the relay must outlive that.
    struct Push: Codable, Equatable {
        var token: String?
        var ledger = Ledger()
    }

    /// An earlier build's token and ledger (UserDefaults), moved into `p` once: never over what the file already holds, but
    /// every removal owed in the old copy kept (`owedOff`, review R3).
    static func pushMoved(_ p: Push, oldToken: String?, oldLedger: Data?) -> Push {
        var out = p
        if out.token == nil, let t = oldToken, validHex(t) { out.token = t }
        guard let d = oldLedger, let l = try? JSONDecoder().decode(Ledger.self, from: d) else { return out }
        if out.ledger == Ledger() { out.ledger = l; return out }
        // (review R3) the file has a ledger already: a removal owed in the old copy is still owed, once each
        for t in l.owedOff where !out.ledger.owedOff.contains(t) { out.ledger.owedOff.append(t) }
        return out
    }

    /// The file `Push` lives in: written whole, atomically, excluded from backups, readable once the phone has been unlocked
    /// after it started (as `KeptFile`).
    struct PushFile {
        let url: URL

        /// nil where the file is there and cannot be read (the phone not unlocked since it started): nothing may be written
        /// over it then. An empty `Push` where there is no file yet, or it is not ours.
        func load() -> Push? {
            guard FileManager.default.fileExists(atPath: url.path) else { return Push() }
            guard let d = try? Data(contentsOf: url) else { return nil }
            return (try? JSONDecoder().decode(Push.self, from: d)) ?? Push()
        }

        /// True once written and marked out of backups.
        @discardableResult
        func save(_ p: Push) -> Bool {
            let fm = FileManager.default
            try? fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            guard let d = try? JSONEncoder().encode(p) else { return false }
            do {
                #if os(iOS)
                try d.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
                #else
                try d.write(to: url, options: [.atomic])
                #endif
                var u = url
                var values = URLResourceValues()
                values.isExcludedFromBackup = true
                try u.setResourceValues(values)
                return true
            } catch { return false }
        }
    }

    /// The lists an earlier Build 34 kept in UserDefaults (backed up), moved into the file once and then wiped (review M3):
    /// the told keys hashed, the wraps read kept; the IDs' keys dropped (the look waits for the next full listen).
    static func migrated(_ k: Kept, oldTold: [String], oldWraps: [String]) -> Kept {
        var out = k
        let fresh = Self.fresh(oldTold, told: out.told, salt: out.salt)
        out.told = remember(fresh, told: out.told)
        for w in oldWraps where w.count == 64 && !out.wraps.contains(w) { out.wraps.append(w) }
        if out.wraps.count > wrapsMost { out.wraps = Array(out.wraps.suffix(wrapsMost)) }
        return out
    }

    // MARK: The beta step

    /// The one step a run records (Diagnostics `notify.check`): counts only. `found` and `cut` as the code, the asks in
    /// `checks`, the whole time in `ms`. Nothing names a mint, a payment or an amount.
    /// (Build 34, wake-collect) What the run did beyond looking: invoices collected from what was made ready with them
    /// (`collected`), and what it kept for the open: wraps (`wraps`), invoices and deposits seen paid (`quotes`). The code
    /// says the most of it: `new.collected.prepared`, else `new.prefetch.wraps`, else `new.prefetch.quotes`, else as before.
    static func diagStep(ms: Int, found: Bool, cut: Bool, checks: Int, plan: Plan,
                         collected: Int = 0, wraps: Int = 0, quotes: Int = 0)
        -> (step: String, ms: Int, outcome: String, code: String, counts: [String: Int]) {
        let code: String
        if collected > 0 { code = "new.collected.prepared" }
        else if wraps > 0 { code = "new.prefetch.wraps" }
        else if quotes > 0 { code = "new.prefetch.quotes" }
        else {
            switch plan {
            case .peek: code = found ? "new.peek.found" : "new.peek.none"
            case .look: code = found ? "new.found" : "new.none"
            }
        }
        var counts = ["checks": max(0, checks)]
        if collected > 0 { counts["collected"] = collected }
        if wraps > 0 { counts["wraps"] = wraps }
        if quotes > 0 { counts["quotes"] = quotes }
        return ("notify.check", max(0, ms), cut ? "cut" : "ok", code, counts)
    }
}

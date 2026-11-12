import Foundation
import CryptoKit

/// The three stages of the move from WebKit's localStorage to the native file,
/// behind one constant, and every launch decision as a pure function of what
/// was found (as `WebStore.decide` is for the WebKit check).
///
/// - **Build stage** (`build`): how far this build may move a phone forward.
///   0 only between the two build parts: nothing is wired and no phone moves.
/// - **Reached** (`meta.reached` in the file): the stage a phone has got to.
/// - **Mode** of a launch: 3 if reached is 3, 2 if reached is 2, else 1.
///
/// A phone never moves back. A build whose constant is lower than what the
/// phone has reached runs the phone's mode: all three modes are in every build.
enum StoreStages {

    /// The one line the later builds change.
    static let build = 1
    /// The last stage any build of this one knows. A file or a hint past it was written by a newer build.
    static let lastStage = 3

    // MARK: The old store's own keys

    /// "This store is not the truth any more." Build 26 reads it as a newer
    /// schema, refuses every write and goes to no mint. Written once, never removed.
    static let tombstoneKey = "foxy.schema"
    static let tombstone = "1000"
    /// The wallet's own schema number, moved aside when the tombstone is written.
    static let schemaKeptKey = "foxy.schema.kept"
    /// The wallet's reserve, moved under this name with the tombstone, so Build
    /// 26 finds none and refuses every money step before a card is asked anything.
    static let reserveKey = "foxy.store.reserve"
    static let reserveKeptKey = "foxy.store.reserve.kept"
    /// Whether the old store has followed every write since the hand-over.
    /// Five characters each, so one changes to another with no room needed.
    static let followKey = "foxy.follow"
    static let live = "live "
    static let stale = "stale"
    static let gone = "gone "
    /// The keys the page object hides from the wallet.
    static let ownKeys: Set<String> = [schemaKeptKey, reserveKeptKey, followKey]

    // MARK: What a launch found

    enum FileState: String {
        case missing, unreadable, bad, good
    }

    /// The old store, as the scan's copy or the check page's first read saw it.
    struct Old: Equatable {
        var tombstone = false
        var follow: String? = nil
        var schemaKept = false
        var reserveKept = false
        /// `foxy.seed.v1` is there: words an older install kept in the page. The record of a move
        /// (`foxy.seed.v1.toPhone`) is not words, and does not count.
        var legacyWords = false
        /// It holds money or history (a pile, the log, words) under the wallet's own keys.
        var money = false
        /// Nothing but the tombstone, the follow key and the check's mark is left.
        var cleared = false
        /// It holds money or history the file lacks: words, or a key of the wallet (`StoreStages.holdsMore`) whose
        /// value is not the file's. Read only of a good file.
        var holdsMore = false
    }

    struct Found: Equatable {
        var build: Int
        var file: FileState
        /// The file's `meta.reached`: when good, and when a bad file's could still be read.
        var reached: Int? = nil
        var old = Old()
        /// A launch of a new app process (never a reload of the page alone).
        var newProcess = true
        /// Unreadable launches in a row, this one included.
        var unreadableStreak = 0
        /// Recorded in the file: a new process once found the old store cleared (stage 3).
        var oldCleared = false
        /// L4's answer: the stores were equal before the correction. nil before it ran.
        var equal: Bool? = nil
        /// `FoxyStore/hint` beside the file (the stage once reached), nil when absent.
        var hint: Int? = nil
        /// The phone was unlocked before the open and still at its end.
        var unlocked = true
        /// The seed on the phone against the file's `meta.seedTag`: "same",
        /// "different", "unknown" (a seed item written that the keychain note did
        /// not see: one approved read of the seed decides), or "none" (no tag in
        /// the file, or no seed to make one, or nothing the keychain will say).
        var seedTag = "none"
        /// The file was made by the spare rule (`meta.fromSpare`): reached 1 on a phone whose hint is 2 is then expected.
        var fileFromSpare = false
        /// The file was made by START EMPTY (`meta.startedEmpty`): the old store holds the wallet left behind, never
        /// this file's spare.
        var startedEmpty = false
        /// The file carries a seed tag (`meta.seedTag`), so one read of the seed can say "same" or "different" of it.
        var fileTagged = false
        /// The file holds money or history: a pile with pieces in it, or the log (`StoreStages.holdsMoney`).
        var fileMoney = false
        /// The wallet was erased (ERASE) since the last comparison: a file left holding money is not kept.
        var erased = false
        /// What the file says of the old store as it is now (`StoreStages.oldPrint`): "none", "pending" (a launch put
        /// it in the file and the page has not finished bringing it in, `bringInKey`), or "done" (the page brought it
        /// in, `broughtInKey`).
        var bringIn = "none"
        /// This launch is the install's first (the install marker was written now).
        var firstLaunch = false
        /// The keychain holds a seed item or the seed's note. Anything but a definite "neither" counts as held.
        var seedKept = true
        /// No store of WebKit's holds anything, and every one could be read (the scan, from copies, never a page).
        var oldEmpty = false
        /// The file was made by a new wallet's launch (`meta.startedNew`, Plan.genesis): no old store was ever handed
        /// to it.
        var startedNew = false
    }

    // MARK: What it decides

    struct Plan: Equatable {
        /// "go", "wait" (back to the lock gate: nothing decided), "cannotOpen"
        /// (three unreadable in a row: the message, again next launch), or
        /// "stop" (`stop` says why).
        var open = "go"
        /// "damaged" (Restore with your words), "twoWallets" (another version
        /// used this phone after this one; both stores kept), "seedChanged" (the
        /// seed is not the file's), "seedUnknown" (one approved read of the
        /// seed decides between opening and "seedChanged"), or "newer" (a newer
        /// build wrote the file or its hint: no button, nothing changed).
        var stop: String? = nil
        /// L2: rename the bad file aside first.
        var setAside = false
        /// L2: start a new empty file (after the rename, never before).
        var newFile = false
        /// The new file's reached, committed with it: 1 under the spare rule.
        var newReached = 0
        /// A card for the person: "damagedSpare".
        var card: String? = nil
        var mode = 1
        /// L3: "today" (the WebKit check as Build 26), "spare" (the same check,
        /// about the spare: a failure never stops the launch, a copy marks it
        /// stale), "none" (the old store was seen cleared).
        var check = "today"
        /// L4: read the old store, compare, report and correct the file.
        var compare = false
        /// L5: "none", "offer", "confirm", "reoffer" (write the missing keys
        /// again; confirm waits for the launch after), "compareFirst" (ask
        /// again with `equal`).
        var handover = "none"
        /// L6: "none", "advance" (commit reached 3, then clear), "clear".
        var stage3 = "none"
        /// C15 with nothing in the old store: write the tombstone again.
        var rewriteTombstone = false
        /// Mark the spare as no longer following (`stale`).
        var spareStale = false
        /// A new process found the old store cleared: record it, stop the check.
        var noteCleared = false
        /// Go on without the file this session (it could not be read, and the
        /// old store is the truth): plain localStorage, no copy, the file untouched.
        var noFile = false
        /// The tombstone was missing but the seed is the file's: a rollback or
        /// a replaced WebKit store, not another wallet. A report line says so.
        var rollback = false
        /// The clearing was recorded, but the old store came back: forget the
        /// record so the next launch clears it again.
        var forgetCleared = false
        /// L2 at stage 1: a good file that holds money while the old store holds
        /// none (the old store lost) is set aside, kept and said, and a new file
        /// is filled from the old store. It is never corrected to empty.
        var keptMoney = false
        /// The old store back without its tombstone was brought into the file (the launch, then the page): its tombstone
        /// is written again, as on the rollback road. A report line says so.
        var broughtIn = false
        /// The old store back without its tombstone holds what the file lacks, under the same words, and the file does not
        /// hold it yet: before the page loads, the launch puts what it holds in the file (`bringInKey`, one transaction),
        /// and the file opens as while the page brings it in. The old store is left exactly as it is.
        var bringInNow = false
        /// A new wallet on a new phone at stage 2 or 3: the file is made at that stage (`newReached`) and runs its mode
        /// from this launch. No WebKit check runs, and nothing of WebKit's store is read through a page or written.
        var genesis = false
        /// A later launch of a file a new wallet started, while WebKit's stores still hold nothing: the file opens in its
        /// mode with no WebKit check, and nothing is read through a page or written to WebKit's store. A stage 2 file
        /// under a stage 3 build commits reached 3 (`stage3` "advance") with nothing to clear.
        var oldUntouched = false
    }

    static let unreadableBeforeMessage = 3

    static func mode(reached: Int) -> Int { reached >= 3 ? 3 : reached == 2 ? 2 : 1 }

    /// What the old store's keys say a phone had reached, when the file cannot say.
    static func reachedFromOld(_ old: Old) -> Int {
        guard old.tombstone, let follow = old.follow else { return 0 }
        return follow == gone ? 3 : 2
    }

    /// Keys whose value says nothing of money or history: a difference in them is never something the file lacks.
    static let neverMore: Set<String> = [reserveKey, "foxy.price.last", "foxy.price.line", "foxy.intro.seen", "foxy.intro.day",
                                         "foxy.mint.health"]

    /// Whether the old store holds money or history the file lacks: words, or a key of the wallet with a value
    /// (not empty) that is not the file's. `fileSums` are the file's sums by key (NativeStore.sums).
    static func holdsMore(old items: [(key: NSString, value: NSString)], legacyWords: Bool, fileSums: [Data: Data]) -> Bool {
        if legacyWords { return true }
        for (k, v) in items {
            let name = k as String
            guard WebStore.walletName(name) != nil, !neverMore.contains(name), !NativeStore.neverCopied.contains(name),
                  !WebStore.emptyValues.contains(v as String), let kb = NativeStore.keyBytes(k) else { continue }
            if fileSums[kb] != NativeStore.sum(key: kb, NativeStore.encode(v)) { return true }
        }
        return false
    }

    /// The file's rows for bringing an old store in: the old store's, waiting for the page (`{"rounds":[{"fp","at","items"}]}`), and the
    /// page's mark that it brought them in (`{"fp"}`).
    static let bringInKey = "foxy.store.bringin"
    static let broughtInKey = "foxy.store.broughtin"

    /// The old store's rows that say something of the wallet, as `holdsMore` reads them: the wallet's own keys (a
    /// `flash.` key under the `foxy.` name the page gives it), with a value, never words and never a key that says
    /// nothing of money. In key order.
    static func walletRows(_ items: [(key: NSString, value: NSString)]) -> [(key: NSString, value: NSString)] {
        var out: [(key: NSString, value: NSString)] = []
        for (k, v) in items {
            guard let name = WebStore.walletName(k as String), !neverMore.contains(name), !NativeStore.neverCopied.contains(name),
                  !name.hasPrefix("foxy.store."), !WebStore.emptyValues.contains(v as String) else { continue }
            out.append((name as NSString, v))
        }
        return out.sorted { ($0.key as String).utf8.lexicographicallyPrecedes(($1.key as String).utf8) }
    }

    /// A fingerprint of the old store as it is (its wallet rows, `walletRows`), never of the file: the same old store
    /// gives the same print at every launch, whatever the page has written since. 32 hex.
    static func oldPrint(_ items: [(key: NSString, value: NSString)]) -> String {
        var h = SHA256()
        for (k, v) in walletRows(items) {
            for s in [k, v] {
                let e = NativeStore.encode(s)
                var n = UInt64(e.bytes.count).bigEndian
                h.update(data: Data(bytes: &n, count: 8))
                h.update(data: Data([e.form]))
                h.update(data: e.bytes)
            }
        }
        return StoreReport.hex(Data(h.finalize()).prefix(16))
    }

    /// What the launch puts in the file to bring an old store in: the old store's wallet rows whose value is not the file's (a row both hold alike
    /// is in the file already).
    static func bringInRows(_ items: [(key: NSString, value: NSString)], fileSums: [Data: Data]) -> [(key: NSString, value: NSString)] {
        walletRows(items).filter { r in
            guard let kb = NativeStore.keyBytes(r.key) else { return false }
            return fileSums[kb] != NativeStore.sum(key: kb, NativeStore.encode(r.value))
        }
    }

    /// One round of an old store to bring in, added to the record already in the file (nil: none), as the page reads it: JSON text, every
    /// key and value escaped as `.store.js` escapes them, so each reaches the page as the code units it was.
    /// A record already there keeps its rounds as they were written, character for character (this is the only writer of
    /// the shape, so its ends are known); one of another shape is never written over (nil).
    static func bringInRecord(adding rows: [(key: NSString, value: NSString)], print: String, at: Date, to had: NSString?) -> NSString? {
        let head = "{\"rounds\":[", tail = "]}"
        var before = ""
        if let had {
            let text = had as String
            guard text.hasPrefix(head), text.hasSuffix(tail), text.count > head.count + tail.count else { return nil }
            before = String(text.dropFirst(head.count).dropLast(tail.count)) + ","
        }
        var out: [UInt8] = []
        out.append(contentsOf: "{\"fp\":\"\(print)\",\"at\":\(Int(at.timeIntervalSince1970)),\"items\":[".utf8)
        for (i, r) in rows.enumerated() {
            if i > 0 { out.append(0x2C) }
            out.append(0x5B)
            StoreScript.append(r.key, to: &out)
            out.append(0x2C)
            StoreScript.append(r.value, to: &out)
            out.append(0x5D)
        }
        out.append(contentsOf: "]}".utf8)
        return (head + before + String(decoding: out, as: UTF8.self) + tail) as NSString
    }

    /// The prints of the rounds a record holds (read off the text: every quote inside a key or a value is escaped, so
    /// a round's head is the only place `{"fp":"` stands), and the print a done mark names.
    static func bringInPrints(_ record: NSString?) -> [String] {
        guard let record else { return [] }
        let text = record as String
        guard let re = try? NSRegularExpression(pattern: "\\{\"fp\":\"([0-9a-f]{32})\",\"at\":") else { return [] }
        return re.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { m in
            Range(m.range(at: 1), in: text).map { String(text[$0]) }
        }
    }
    static func broughtInPrint(_ mark: NSString?) -> String? {
        guard let mark, let d = (mark as String).data(using: .utf8),
              let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return nil }
        return o["fp"] as? String
    }

    /// Whether rows hold money or history: a pile, the log, or words, with a value that is not empty.
    static func holdsMoney(_ rows: [(key: NSString, value: NSString)]) -> Bool {
        rows.contains { WebStore.isMoney($0.key as String) && !WebStore.emptyValues.contains($0.value as String) }
    }

    /// Every launch decision of L1 to L6.
    static func decide(_ found: Found) -> Plan {
        var f = found
        var p = Plan()
        if f.file == .unreadable {
            // the second time, unlocked, on a phone whose truth is still the old
            // store: Build 26 exactly, without the file, which is left as it is
            if f.unreadableStreak >= 2 && f.unlocked && !f.old.tombstone && (f.hint ?? 0) < 2 {
                p.noFile = true
                p.mode = 1
                p.check = "today"
                return p
            }
            // the message is for a phone whose truth is the file. Where the old store is still the
            // truth (no tombstone, no hint of 2 or more), a locked phone waits at the lock gate.
            let fileMayBeTheTruth = f.old.tombstone || (f.hint ?? 0) >= 2
            p.open = f.unreadableStreak >= unreadableBeforeMessage && fileMayBeTheTruth ? "cannotOpen" : "wait"
            return p
        }
        // a stage past the last this build knows: a newer build wrote it. Nothing is set aside or made, no button
        if (f.reached ?? 0) > lastStage || (f.hint ?? 0) > lastStage {
            p.open = "stop"
            p.stop = "newer"
            return p
        }
        /* A good file that says less than the phone has reached is not a new phone's: emptied, replaced, cut back by a
         * restore, or another app's file under the store's name. Its reached is 0 or 1 while the old store says the
         * file was handed the truth (the tombstone with a spare marked stale or cleared, which only reached 2 and 3
         * write), or the hint says 2 or more and the file was not made by the spare rule. It is taken as a bad file of
         * the stage the phone had reached: set aside, then the spare rule or the stop. */
        if f.file == .good && (f.reached ?? 0) <= 1 {
            let oldSaysMore = f.old.tombstone && (f.old.follow == stale || f.old.follow == gone)
            let hintSaysMore = (f.hint ?? 0) >= 2 && !f.fileFromSpare
            if oldSaysMore || hintSaysMore {
                f.file = .bad
                f.reached = max(f.hint ?? 0, reachedFromOld(f.old))
            }
        }
        /* A file that is missing, or bad with a stage that cannot be read: the stage is the most that anything still
         * on the phone says, the hint beside the file and the old store's keys. The hint alone (two faults at once:
         * the file, and the old store's tombstone) keeps a stage 2 or 3 phone from starting as a new one. A bad file
         * whose stage can be read says it itself (an offered phone's tombstone is at reached 1). */
        let reached: Int
        switch f.file {
        case .good:
            reached = f.reached ?? 0
        case .bad:
            p.setAside = true
            reached = f.reached ?? max(f.hint ?? 0, reachedFromOld(f.old))
        case .missing, .unreadable:
            reached = max(f.hint ?? 0, reachedFromOld(f.old))
        }

        if f.file != .good {
            switch reached {
            case 0 where f.file == .missing && f.hint == nil && (2...lastStage).contains(f.build) && f.oldEmpty
                    && !f.old.tombstone && !f.old.money && (f.firstLaunch || !f.seedKept):
                /* A new phone: no file, no hint, nothing in any of WebKit's stores, and either the install's first launch
                 * or no seed and no seed note in the keychain (a backup put on a new phone brings neither). Nothing here
                 * is a wallet to carry over, so the file is made at this build's stage and is the truth from now. */
                p.newFile = true
                p.newReached = f.build
                p.genesis = true
                p.mode = f.build
                p.check = "none"
                return p
            case ...1:
                // the old store is the truth: a new file, filled by L4's correction
                p.newFile = true
                p.mode = 1
                p.compare = true
                return p
            case 2 where f.old.tombstone && f.old.follow == live:
                // the spare rule: an earlier copy, a card, and the hand-over again from the offered state
                p.newFile = true
                p.newReached = 1
                p.card = "damagedSpare"
                p.mode = 1
                p.compare = true
                return p
            default:
                p.open = "stop"
                p.stop = "damaged"
                return p
            }
        }

        // a good file
        if reached >= 2 && (f.seedTag == "unknown" || (f.seedTag == "none" && f.fileTagged && !f.old.tombstone && f.old.money)) {
            /* The keychain cannot vouch for the seed (a seed item written that the note did not see, or nothing it will
             * say of a tagged file over an old store holding money without its tombstone): the file is not loaded until
             * one approved read of the seed says "same" or "different". Decided before the two-wallets stop, which
             * has no button: "same" is then the rollback road below, "different" two wallets (B22 in the fix notes). */
            p.open = "stop"
            p.stop = "seedUnknown"
            return p
        }
        if reached >= 2 && !f.old.tombstone && f.old.money && f.seedTag != "same" {
            // another wallet took money into the old store after this one handed over: stop, both kept
            p.open = "stop"
            p.stop = "twoWallets"
            return p
        }
        if reached >= 2 && f.seedTag == "different" {
            // the seed changed under a file that is the truth (with the tombstone or without it: an older build's ERASE
            // and a new wallet, not yet paid): the file is another seed's wallet, so it is not loaded; stop, both kept
            p.open = "stop"
            p.stop = "seedChanged"
            return p
        }
        if reached >= 2 && f.startedNew && f.oldEmpty && !f.old.tombstone && !f.old.money && !f.old.holdsMore {
            /* A file a new wallet started, and WebKit's stores still hold nothing: no old store was ever handed to it,
             * so there is no spare to follow, no tombstone to write and nothing to check, mark or clear. The file opens
             * in its mode. Anything in WebKit's stores (an older version used the phone since) takes the roads below. */
            p.oldUntouched = true
            p.check = "none"
            if f.build >= 3 && reached == 2 {
                p.stage3 = "advance"
                p.mode = 3
            } else {
                p.mode = mode(reached: reached)
            }
            return p
        }
        if reached >= 2 && !f.old.tombstone {
            /* An old store back without its tombstone that holds money or history the file lacks is never written
             * over: the tombstone written again would let the next launch make it the file's spare (removing the rest)
             * or clear it. The same seed does not make it a rollback: an older build's ERASE and the same words
             * restored there give the same seed, and the money that build took is in the old store alone. */
            var leaveOld = false
            if f.old.holdsMore || (f.old.money && f.seedTag != "same") {
                /* Under the same words the money there is this wallet's: the launch puts what the old store holds in the
                 * file (`bringInNow`), the page brings it in, and only then is the tombstone written again. Words an older
                 * install kept in the page never cross, so a store holding them keeps the stop. */
                guard f.seedTag == "same" && !f.old.legacyWords else {
                    p.open = "stop"
                    p.stop = "twoWallets"
                    return p
                }
                switch f.bringIn {
                case "pending":
                    // the page is bringing it in: the file opens, and the old store is left exactly as it is
                    leaveOld = true
                case "done":
                    p.broughtIn = true
                default:
                    // not in the file yet: the launch writes the record, then opens the file as while it waits
                    p.bringInNow = true
                    leaveOld = true
                }
            }
            if !leaveOld {
                // the same seed and nothing the file lacks (or all of it brought in): the file still the truth
                if f.seedTag == "same" && !p.broughtIn { p.rollback = f.old.money }
                p.rewriteTombstone = true
                if reached == 2 { p.spareStale = true }
                if reached >= 3 && f.oldCleared { p.forgetCleared = true }
            }
        }
        if f.startedEmpty && reached >= 2 && f.old.tombstone && f.old.follow == live {
            // the old store holds the wallet START EMPTY left behind: never this file's spare, so never one the spare
            // rule would make a file from, and never written by the empty wallet's page
            p.spareStale = true
        }
        if f.build >= 3 && reached == 2 && (f.old.tombstone || p.rewriteTombstone) && !p.spareStale {
            p.stage3 = "advance"
            p.mode = 3
            p.check = "spare"
            return p
        }
        p.mode = mode(reached: reached)
        switch p.mode {
        case 1:
            p.check = "today"
            p.compare = true
            if f.fileMoney && !f.old.money && !f.erased {
                /* The old store is the truth and holds no money or history, while the file does: the old store was
                 * lost (evicted, replaced). The file is the one copy left, so it is kept, set aside, and a new file
                 * follows the old store, as Build 26 runs on it. ERASE empties both, so after it nothing is kept. */
                p.setAside = true
                p.newFile = true
                p.keptMoney = true
                return p
            }
            p.handover = handover(f, reached: reached)
        case 2:
            p.check = "spare"
        default:
            if f.oldCleared && !p.forgetCleared {
                p.check = "none"
            } else {
                p.check = "spare"
                if f.old.tombstone && !f.old.cleared {
                    p.stage3 = "clear"
                } else if f.old.tombstone && f.old.cleared && f.newProcess {
                    p.noteCleared = true
                }
            }
        }
        return p
    }

    private static func handover(_ f: Found, reached: Int) -> String {
        guard f.build >= 2, reached == 1 else { return "none" }
        if !f.old.tombstone {
            if f.old.legacyWords { return "none" }
            guard let equal = f.equal else { return "compareFirst" }
            return equal ? "offer" : "none"
        }
        // the tombstone is there: all three keys at the first read of a new process
        guard f.old.schemaKept, f.old.follow != nil else { return "reoffer" }
        guard f.newProcess else { return "none" }
        guard let equal = f.equal else { return "compareFirst" }
        return equal ? "confirm" : "none"
    }
}

// MARK: - The report

/// What a launch writes in `meta` about the comparison, and never more: the
/// key's class from a fixed list, eight hex of a keyed hash of its full name
/// (the file's own salt, never exported), both lengths, four bytes of both
/// sums. Never a value, never a whole key name.
enum StoreReport {

    /// The wallet's key names and families. A key's class is the longest of
    /// these it starts with, else "other": never "the name up to the third
    /// dot", which falls inside a mint's host in a pile's key.
    static let keyClasses: [String] = [
        "foxy.", "foxy.backed.up", "foxy.backup.asked", "foxy.bank", "foxy.bt.asked",
        "foxy.cashu.atrisk", "foxy.cashu.audit", "foxy.cashu.carry", "foxy.cashu.convert", "foxy.cashu.held",
        "foxy.cashu.imported", "foxy.cashu.log", "foxy.cashu.melt.short", "foxy.cashu.melting", "foxy.cashu.mint",
        "foxy.cashu.mint.cache", "foxy.cashu.mint.nodes", "foxy.cashu.mints", "foxy.cashu.mints.chosen",
        "foxy.cashu.mints.hidden", "foxy.cashu.mints.returned", "foxy.cashu.mints.used", "foxy.cashu.move",
        "foxy.cashu.onchain", "foxy.cashu.onchain.out", "foxy.cashu.outtoken", "foxy.cashu.proofs", "foxy.cashu.proofs.",
        "foxy.cashu.quarantine", "foxy.cashu.quotes", "foxy.cashu.quotes.old", "foxy.cashu.reserves", "foxy.cashu.swaps",
        "foxy.cashu.taken", "foxy.cashu.token.watch", "foxy.cashu.topupfees", "foxy.cashu.unitswap", "foxy.change.seen",
        "foxy.cid.any", "foxy.cid.brought", "foxy.cid.choice.", "foxy.cid.foreign", "foxy.cid.heard", "foxy.cid.inbox",
        "foxy.cid.left", "foxy.cid.offers", "foxy.cid.outbox", "foxy.cid.recover", "foxy.cid.seen", "foxy.cid.shown",
        "foxy.cid.walks", "foxy.contacts", "foxy.counter.v1", "foxy.counter.v1.sentToPhone", "foxy.currencies.firstRun",
        "foxy.flashcard.", "foxy.flashcard.cards", "foxy.flashcard.checked", "foxy.flashcard.designs", "foxy.flashcard.due",
        "foxy.flashcard.explained", "foxy.flashcard.forholder", "foxy.flashcard.header", "foxy.flashcard.heights",
        "foxy.flashcard.kept", "foxy.flashcard.last", "foxy.flashcard.letgo", "foxy.flashcard.lifted",
        "foxy.flashcard.logseen", "foxy.flashcard.names", "foxy.flashcard.owed", "foxy.flashcard.pace",
        "foxy.flashcard.reads", "foxy.flashcard.real", "foxy.flashcard.receipts", "foxy.flashcard.swaps",
        "foxy.flashcard.taken", "foxy.flashcard.tied", "foxy.flashcard.transfer", "foxy.intro.day", "foxy.intro.seen",
        "foxy.lnurl.codes", "foxy.mint.health", "foxy.mint.spread", "foxy.msg.outbox", "foxy.msg.seen",
        "foxy.msg.threads", "foxy.myaddr", "foxy.nopasscode.off", "foxy.p2pk.refundn", "foxy.payer.tag", "foxy.pin.bio",
        "foxy.pin.tries", "foxy.pin.v1", "foxy.price.last", "foxy.price.line", "foxy.rail.default", "foxy.remind",
        "foxy.req.handedon", "foxy.req.lockkeys", "foxy.req.lockpool", "foxy.req.open", "foxy.req.unclaimed",
        "foxy.schema", "foxy.secure.asked", "foxy.secure.choice", "foxy.seed.v1", "foxy.seed.v1.toPhone",
        "foxy.shop.runs", "foxy.shops", "foxy.split.pending", "foxy.store.bringin", "foxy.store.broughtin",
        "foxy.store.broughtleft", "foxy.store.hold.", "foxy.store.reserve", "foxy.tap.auto",
        "foxy.tap.paid", "foxy.till.caps", "foxy.till.cashier", "foxy.till.home", "foxy.till.inbox", "foxy.till.issued",
        "foxy.till.keeper", "foxy.till.keeper.home", "foxy.till.outbox", "foxy.till.passes", "foxy.till.passes.log",
        "foxy.till.sales", "foxy.till.seen", "foxy.till.tag", "foxy.till.tips", "foxy.till.tips.carry",
        "foxy.till.tips.jobs", "foxy.till.tips.sales", "foxy.txmeta", "foxy.wake", "foxy.wallet.hold",
        "foxy.wallet.recv", "foxy.wallet.send", "foxy.warned",
    ]

    static func keyClass(_ key: String) -> String {
        var best = "other"
        for c in keyClasses where key.hasPrefix(c) && (best == "other" || c.count > best.count) { best = c }
        return best
    }

    static func hex(_ d: Data) -> String { d.map { String(format: "%02x", $0) }.joined() }

    /// Eight hex characters of HMAC-SHA-256 of a key's full name, keyed with
    /// the file's salt. Unkeyed, a pile's hash would be a lookup away from its
    /// name (`foxy.cashu.proofs.<mint URL>`, and people use a dozen mints).
    static func nameHash(_ key: Data, salt: Data) -> String {
        hex(Data(HMAC<SHA256>.authenticationCode(for: key, using: SymmetricKey(data: salt)).prefix(4)))
    }

    struct Difference: Equatable {
        enum Kind: String { case onlyOld, onlyFile, differ }
        var kind: Kind
        var keyClass: String
        var hash: String
        var oldLength: Int?
        var fileLength: Int?
        var oldSum: String?
        var fileSum: String?

        var json: [String: Any] {
            var o: [String: Any] = ["kind": kind.rawValue, "class": keyClass, "hash": hash]
            if let oldLength { o["oldLength"] = oldLength }
            if let fileLength { o["fileLength"] = fileLength }
            if let oldSum { o["oldSum"] = oldSum }
            if let fileSum { o["fileSum"] = fileSum }
            return o
        }
    }

    struct Comparison: Equatable {
        var onlyOld = 0
        var onlyFile = 0
        var differ = 0
        /// Up to `kept` of them.
        var differences: [Difference] = []
        var equal: Bool { onlyOld == 0 && onlyFile == 0 && differ == 0 }
    }

    static let differencesKept = 50

    /// The old store's items (the wallet's view: the store's own keys and the
    /// check's mark already taken out) against the file's rows, by sum.
    /// `fileLengths` are the stored values' lengths in bytes, for the report.
    static func compare(old: [(key: NSString, value: NSString)], file: [Data: Data], salt: Data,
                        fileLengths: [Data: Int] = [:]) -> Comparison {
        func nameHash(_ k: Data) -> String { StoreReport.nameHash(k, salt: salt) }
        var c = Comparison()
        var seen: Set<Data> = []
        func note(_ d: Difference) { if c.differences.count < differencesKept { c.differences.append(d) } }
        for (k, v) in old {
            if NativeStore.neverCopied.contains(k as String) { continue }
            guard let kb = NativeStore.keyBytes(k) else { continue }
            seen.insert(kb)
            let stored = NativeStore.encode(v)
            let s = NativeStore.sum(key: kb, stored)
            let cls = keyClass(k as String)
            if let fs = file[kb] {
                if fs != s {
                    c.differ += 1
                    note(Difference(kind: .differ, keyClass: cls, hash: nameHash(kb), oldLength: stored.bytes.count,
                                    fileLength: fileLengths[kb], oldSum: hex(s.prefix(4)), fileSum: hex(fs.prefix(4))))
                }
            } else {
                c.onlyOld += 1
                note(Difference(kind: .onlyOld, keyClass: cls, hash: nameHash(kb), oldLength: stored.bytes.count,
                                fileLength: nil, oldSum: hex(s.prefix(4)), fileSum: nil))
            }
        }
        for (kb, fs) in file.sorted(by: { $0.key.lexicographicallyPrecedes($1.key) }) where !seen.contains(kb) {
            c.onlyFile += 1
            let name = String(decoding: kb, as: UTF8.self)
            note(Difference(kind: .onlyFile, keyClass: keyClass(name), hash: nameHash(kb), oldLength: nil,
                            fileLength: fileLengths[kb], oldSum: nil, fileSum: hex(fs.prefix(4))))
        }
        return c
    }

    /// The changes that make the file equal to the old store: the rows that
    /// differ, the rows only in the old store, and removals of the rest.
    static func corrections(old: [(key: NSString, value: NSString)], file: [Data: Data]) -> [NativeStore.Change] {
        var out: [NativeStore.Change] = []
        var seen: Set<Data> = []
        for (k, v) in old {
            if NativeStore.neverCopied.contains(k as String) { continue }
            guard let kb = NativeStore.keyBytes(k) else { continue }
            seen.insert(kb)
            if file[kb] != NativeStore.sum(key: kb, NativeStore.encode(v)) { out.append(.init(key: k, value: v)) }
        }
        for kb in file.keys.sorted(by: { $0.lexicographicallyPrecedes($1) }) where !seen.contains(kb) {
            out.append(.init(key: String(decoding: kb, as: UTF8.self) as NSString, value: nil))
        }
        return out
    }

    /// One report row, as JSON text: time, build, how the last stop went, the
    /// counts, the milliseconds, and the differences (classes and hashes).
    static func line(at: Date, build: String, comparison c: Comparison, extra: [String: Any]) -> String {
        var o = extra
        o["at"] = Int(at.timeIntervalSince1970)
        o["build"] = build
        o["onlyOld"] = c.onlyOld
        o["onlyFile"] = c.onlyFile
        o["differ"] = c.differ
        o["differences"] = c.differences.map(\.json)
        guard let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]) else { return "{}" }
        return String(decoding: d, as: UTF8.self)
    }
}

// MARK: - What the page is given at launch

/// `foxy-app://wallet/.store.js`: `window.__foxyStore = {mode, gen, cap,
/// offered, report, data}`, pure ASCII with every other code unit escaped, so
/// a lone surrogate reaches the page as the code unit it was. Made in memory,
/// never a file.
enum StoreScript {

    /// A JSON string literal of these exact code units, in ASCII: `<`, `>` and
    /// `&` escaped too, so no part of it can close a tag.
    static func jsonString(_ s: NSString) -> String {
        var out: [UInt8] = []
        append(s, to: &out)
        return String(decoding: out, as: UTF8.self)
    }

    /// The same literal, written straight into bytes (a 32 MiB store is made
    /// at a launch, so nothing is built a character at a time through a String
    /// or a growing array: one pass over the code units into a buffer sized for
    /// the worst case, six bytes a unit).
    @_optimize(speed)
    static func append(_ s: NSString, to out: inout [UInt8]) {
        let n = s.length
        let units = UnsafeMutablePointer<UInt16>.allocate(capacity: max(n, 1))
        defer { units.deallocate() }
        if n > 0 { s.getCharacters(units, range: NSRange(location: 0, length: n)) }
        let o = UnsafeMutablePointer<UInt8>.allocate(capacity: n * 6 + 2)
        defer { o.deallocate() }
        let hex: StaticString = "0123456789abcdef"
        let h = hex.utf8Start
        var j = 0
        o[j] = 0x22; j += 1
        var i = 0
        while i < n {
            let c = units[i]
            i += 1
            if c >= 0x20 && c <= 0x7E && c != 0x22 && c != 0x5C && c != 0x3C && c != 0x3E && c != 0x26 {
                o[j] = UInt8(truncatingIfNeeded: c); j += 1
                continue
            }
            switch c {
            case 0x22: o[j] = 0x5C; o[j + 1] = 0x22; j += 2
            case 0x5C: o[j] = 0x5C; o[j + 1] = 0x5C; j += 2
            case 0x0A: o[j] = 0x5C; o[j + 1] = 0x6E; j += 2
            case 0x0D: o[j] = 0x5C; o[j + 1] = 0x72; j += 2
            case 0x09: o[j] = 0x5C; o[j + 1] = 0x74; j += 2
            default:
                o[j] = 0x5C; o[j + 1] = 0x75
                o[j + 2] = h[Int(c >> 12) & 0xF]; o[j + 3] = h[Int(c >> 8) & 0xF]
                o[j + 4] = h[Int(c >> 4) & 0xF]; o[j + 5] = h[Int(c) & 0xF]
                j += 6
            }
        }
        o[j] = 0x22; j += 1
        out.append(contentsOf: UnsafeBufferPointer(start: o, count: j))
    }

    /// The `cap` a mode answers (`storeCap`), in bytes as WebKit counts.
    static func cap(mode: Int) -> Int { mode >= 3 ? 32 * 1024 * 1024 : Int((4.5 * 1024 * 1024).rounded()) }

    /// `stalled`: the store could not save when the page asked for it (modes 2 and 3), so a page loaded during a stall
    /// starts knowing it (its CANNOT SAVE card), not only once a later stall is told.
    static func make(mode: Int, gen: Int, offered: Bool, report: [String], data: [(key: NSString, value: NSString)]?,
                     stalled: Bool = false) -> Data {
        var out: [UInt8] = []
        out.append(contentsOf: "window.__foxyStore={\"mode\":\(mode),\"gen\":\(gen),\"cap\":\(cap(mode: mode)),\"offered\":\(offered ? "true" : "false"),\"stalled\":\(stalled && mode >= 2 ? "true" : "false"),\"report\":[".utf8)
        for (i, line) in report.enumerated() {
            if i > 0 { out.append(0x2C) }
            append(line as NSString, to: &out)
        }
        out.append(0x5D)
        if let data {
            out.append(contentsOf: ",\"data\":[".utf8)
            for (i, (k, v)) in data.enumerated() {
                if i > 0 { out.append(0x2C) }
                out.append(0x5B)
                append(k, to: &out)
                out.append(0x2C)
                append(v, to: &out)
                out.append(0x5D)
            }
            out.append(0x5D)
        }
        out.append(contentsOf: "};\n".utf8)
        return Data(out)
    }

    /// The document-start user script: the mode and the page's `gen`, which do
    /// not depend on `.store.js` arriving.
    static func modeScript(mode: Int, gen: Int) -> String {
        "window.__foxyStoreMode={\"mode\":\(mode),\"gen\":\(gen)};"
    }
}

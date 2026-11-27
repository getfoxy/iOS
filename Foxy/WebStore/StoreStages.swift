import Foundation

/// The native store's launch decision, as a pure function of what was found (docs/STORAGE.md, "Launch").
///
/// The file is the wallet's only store, from the first launch: a new phone, or a phone whose old WebKit store holds
/// nothing money-like, starts on the file at stage 3 (`meta.reached`), and nothing is ever written to WebKit's store.
/// A phone whose old store still holds money, or anything that may be money, stops with nothing changed in either
/// store (`WebStore.Old`). One whose old store holds only leftovers a mint can say are done with goes as over history,
/// with their mints asked first (`Plan.check`). On-chain address records no file was given go into a new file with it, or
/// into the file that is the wallet as a bring-in round (`Found.onchainOwed`), and a file that has been the wallet keeps
/// its own stops.
enum StoreStages {

    /// The stage every file is made at and runs at: the file alone.
    static let stage = 3
    /// The last stage any build of this one knows. A file or a hint past it was written by a newer build.
    static let lastStage = 3

    enum FileState: String {
        case missing, unreadable, bad, good
    }

    struct Found: Equatable {
        var file: FileState
        /// The file's `meta.reached`: when good, and when a bad file's could still be read.
        var reached: Int? = nil
        /// `FoxyStore/hint` beside the file (the stage once reached), nil when absent.
        var hint: Int? = nil
        /// Unreadable launches in a row, this one included.
        var unreadableStreak = 0
        /// The seed on the phone against the file's `meta.seedTag`: "same", "different", "unknown" (a seed item written
        /// that the keychain note did not see: one approved read of the seed decides), or "none" (no tag in the file,
        /// or nothing the keychain will say).
        var seedTag = "none"
        /// What WebKit's old stores hold (`WebStore.Old.kind`): "empty", "history" (nothing money-like), "money"
        /// (something money-like), "leftovers" (only what a mint can say is done with: `Leftovers`), or "unread" (a
        /// store that could not be read, which may hold money).
        var old = "empty"
        /// A good file that names these same old stores' leftovers as asked about already (its meta `leftovers`).
        var leftoversDone = false
        /// Such a file, given the rows carried whole by an older carry (its meta `carried`, `Leftovers.carriedOwed`), whose
        /// old stores hold rows carried since: they come in as a round of their own, with nothing asked.
        var carriedOwed = false
        /// Every leftover is a row that is not money by the record (`WebStore.Old.leftoversLight`): kept for the file,
        /// never a reason to stop.
        var leftoversLight = false
        /// The old stores hold on-chain address records that may still be money, each of which can be carried whole
        /// (`WebStore.Old.onchainLive`). They come into a new file in the transaction that makes it the wallet.
        var onchainOwed = false
        /// A good file that names every on-chain record these old stores hold, each with its text, as given to it
        /// already (its meta `onchain`, `WebStore.onchainHas`).
        var onchainDone = false
    }

    struct Plan: Equatable {
        /// "go", "wait" (back to the lock gate: nothing decided), "cannotOpen" (three unreadable in a row: the
        /// message, again next launch), or "stop" (`stop` says why).
        var open = "go"
        /// "oldStore" (the previous version's store may hold money: nothing changed in either store, no button),
        /// "damaged" (Restore with your words, START EMPTY), "seedChanged" (the seed is not the file's, START EMPTY),
        /// "seedUnknown" (one approved read of the seed decides, CHECK), or "newer" (a newer build wrote the file or
        /// its hint: no button, nothing changed).
        var stop: String? = nil
        /// Rename the file there aside first (never deleted).
        var setAside = false
        /// Make a new file at `stage` (after the rename, never before), the wallet from this launch.
        var newFile = false
        /// A good file at stage 2: reached 3 is committed before the page loads.
        var advance = false
        /// The old stores' leftovers are asked about first (StoreLaunch, `LeftoverCheck`): what is live comes into the
        /// file in the transaction that names them asked; an answer that is not clear is the "oldStore" stop.
        var check = false
    }

    static let unreadableBeforeMessage = 3

    /// Whether what WebKit's old stores hold stops the launch: money, or a store that could not be read. Leftovers stop
    /// it only where their mints are not asked (`decide`) or do not answer clearly.
    static func oldStops(_ old: String) -> Bool { old != "empty" && old != "history" && old != "leftovers" }

    static func decide(_ f: Found) -> Plan {
        let wasWallet = (f.hint ?? 0) >= stage || (f.reached ?? 0) >= stage
        /* On-chain records that no file has been given: a new file takes them in the transaction that makes it the
         * wallet. A file that is the wallet already is given them as a bring-in round, with the leftovers' (`check`;
         * StoreLaunch adds the round): an address made on a trip back to the previous version comes in, never left behind
         * with its only key. A file that has been the wallet (stage 3 reached, or the hint says so) keeps every stop of
         * its own, with that stop's button: START EMPTY gives its new file the records. While no file has been the wallet,
         * every stop but a newer build's is the "oldStore" one. A wait or the file that cannot be opened stays as it is. */
        if f.onchainOwed && !f.onchainDone {
            var g = f
            g.onchainOwed = false
            var q = decide(g)
            if q.open == "go" && q.newFile { return q }
            if q.open == "go" { q.check = true; return q }
            if q.open == "stop" && (q.stop == "newer" || wasWallet) { return q }
            if q.open == "stop" { return Plan(open: "stop", stop: "oldStore") }
            return q
        }
        /* Leftovers alone: the launch goes as over a store of history, with their mints asked first, where it would open
         * the page. A file that has been the wallet keeps every stop of its own, with its button, as over history: the
         * leftovers wait in the old store, asked about at the launch that opens it. Rows that are not money by the record
         * (`leftoversLight`) stop nothing either. Anywhere else it does as over money: the lock gate and a newer build's
         * stop come first, and every other stop is the "oldStore" one. */
        if f.old == "leftovers" {
            var g = f
            g.old = "history"
            var q = decide(g)
            if q.open == "go" {
                q.check = !f.leftoversDone || f.carriedOwed
                return q
            }
            if q.open == "stop" && (q.stop == "newer" || wasWallet || f.leftoversLight) { return q }
            if q.open == "stop" { return Plan(open: "stop", stop: "oldStore") }
            return q
        }
        var p = Plan()
        if f.file == .unreadable {
            // the phone locked during the read, an I/O error: nothing is decided, and never an empty wallet in its place
            p.open = f.unreadableStreak >= unreadableBeforeMessage ? "cannotOpen" : "wait"
            return p
        }
        // a stage past the last this build knows: a newer build wrote it. Nothing is set aside or made, no button
        if (f.reached ?? 0) > lastStage || (f.hint ?? 0) > lastStage {
            p.open = "stop"
            p.stop = "newer"
            return p
        }
        /* The previous version's store holds money, or may (a store that could not be read): the wallet is there, not
         * here. Nothing is made, set aside or written in either store, so that version still finds all of it. */
        if oldStops(f.old) {
            p.open = "stop"
            p.stop = "oldStore"
            return p
        }
        var file = f.file
        var reached = f.reached
        /* A good file that says less than the hint is not a new phone's: emptied, replaced, cut back by a restore, or
         * another app's file under the store's name. It is taken as a damaged file of the stage the hint says. */
        if file == .good && (reached ?? 0) < 2 && (f.hint ?? 0) >= 2 {
            file = .bad
            reached = f.hint
        }
        switch file {
        case .missing:
            /* No file and no hint: a new phone, or a phone the previous version used whose store holds nothing
             * money-like. The file is made at stage 3 and is the wallet from now. A hint with no file: the file was
             * the wallet, and is gone; never a new phone's empty wallet in its place. */
            if f.hint == nil {
                p.newFile = true
                return p
            }
        case .bad:
            /* A damaged copy a build that moved the store made (stage 0 or 1, no hint): the old store was its truth and
             * holds nothing money-like, so it is kept aside and the file starts new. Anything else is the wallet's own. */
            if let r = reached, r <= 1, f.hint == nil {
                p.setAside = true
                p.newFile = true
                return p
            }
        case .good:
            if (reached ?? 0) <= 1 {
                // a good copy a build that moved the store made: kept aside, and the file starts new
                p.setAside = true
                p.newFile = true
                return p
            }
        case .unreadable:
            break
        }
        if file != .good {
            p.open = "stop"
            p.stop = "damaged"
            return p
        }
        if f.seedTag == "unknown" {
            // the keychain cannot vouch for the seed: one approved read of it decides
            p.open = "stop"
            p.stop = "seedUnknown"
            return p
        }
        if f.seedTag == "different" {
            // the seed changed under the file: the file is another seed's wallet, so it is not loaded; both kept
            p.open = "stop"
            p.stop = "seedChanged"
            return p
        }
        p.advance = (reached ?? 0) == 2
        return p
    }
}

// MARK: - What the page is given at launch

/// `foxy-app://wallet/.store.js`: `window.__foxyStore = {mode, gen, cap,
/// stalled, report, data}`, pure ASCII with every other code unit escaped, so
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
    /// or a growing array). Two passes over the code units: the first counts the
    /// bytes the literal takes, the second writes them in place at the end of
    /// `out`, so nothing is held beside the output but the string's own code
    /// units (PERF-APP-03: it was a scratch buffer of six bytes a unit for every
    /// string, the worst case, copied into `out` after).
    @_optimize(speed)
    static func append(_ s: NSString, to out: inout [UInt8]) {
        let n = s.length
        let units = UnsafeMutablePointer<UInt16>.allocate(capacity: max(n, 1))
        defer { units.deallocate() }
        if n > 0 { s.getCharacters(units, range: NSRange(location: 0, length: n)) }
        @inline(__always) func plain(_ c: UInt16) -> Bool {
            c >= 0x20 && c <= 0x7E && c != 0x22 && c != 0x5C && c != 0x3C && c != 0x3E && c != 0x26
        }
        var need = 2
        for i in 0..<n {
            let c = units[i]
            if plain(c) { need += 1 } else if c == 0x22 || c == 0x5C || c == 0x0A || c == 0x0D || c == 0x09 { need += 2 } else { need += 6 }
        }
        let start = out.count
        out.append(contentsOf: repeatElement(0, count: need))
        let hex: StaticString = "0123456789abcdef"
        let h = hex.utf8Start
        out.withUnsafeMutableBufferPointer { buf in
            let o = buf.baseAddress! + start
            var j = 0
            o[j] = 0x22; j += 1
            var i = 0
            while i < n {
                let c = units[i]
                i += 1
                if plain(c) {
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
            o[j] = 0x22
        }
    }

    /// The `cap` the page answers (`storeCap`), in bytes as WebKit counts.
    static let cap = 32 * 1024 * 1024

    /// `stalled`: the store could not save when the page asked for it, so a page loaded during a stall starts knowing
    /// it (its CANNOT SAVE card), not only once a later stall is told. `data` nil: the page is told it was not given
    /// its store, and refuses to start.
    static func make(gen: Int, report: [String], data: [(key: NSString, value: NSString)]?, stalled: Bool = false) -> Data {
        var out: [UInt8] = []
        // room for the whole script at once when it is mostly plain text, as a store is: no doubling copies of it
        var guess = 256
        for line in report { guess += (line as NSString).length + 3 }
        for (k, v) in data ?? [] { guess += k.length + v.length + 6 }
        out.reserveCapacity(guess + guess / 16)
        out.append(contentsOf: "window.__foxyStore={\"mode\":\(StoreStages.stage),\"gen\":\(gen),\"cap\":\(cap),\"stalled\":\(stalled ? "true" : "false"),\"report\":[".utf8)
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
    static func modeScript(gen: Int) -> String {
        "window.__foxyStoreMode={\"mode\":\(StoreStages.stage),\"gen\":\(gen)};"
    }
}

import Foundation
import SQLite3
import CryptoKit

/// The page's address, and what the previous version of Foxy left in WebKit's store.
///
/// THE ADDRESS. The page is served at `foxy-app://wallet/index.html` by WebSchemeHandler, not loaded from a file.
/// WebKit keys a page's localStorage by the page's origin, and `foxy-app://wallet` is a name written here.
///
/// THE OLD STORE. The wallet lives in the native file (NativeStore) from the first launch of this version and never
/// in WebKit's store. Versions before it kept the wallet in WebKit's localStorage. Before the file is opened, every
/// such store on the phone is read from a copy (`scan`, `look`), never through a page and never in place, and never
/// written: when one still holds money, or anything that may be money (`moneyLike`), the launch stops and the person
/// is told to move it out with the previous version (StoreStages.decide, "oldStore"). One that holds only history and
/// settings is left exactly as it is, and the file starts new beside it, with the store's on-chain address records
/// carried into it (`carryOnchain`): each holds the random key a claim on that address is signed with, and nothing
/// else holds it. Records that may still be money (an address in its first week, or paid more than issued) are carried
/// the same way, whole, into a new file only (`Old.onchainLive`). One whose only money-like keys are leftovers a mint
/// can say are done with (`Leftovers`: a sent token, an invoice) is left as it is too: their mints are asked first,
/// and what is live comes into the file.
enum WebStore {

    // MARK: The page's address

    static let scheme = "foxy-app"
    static let host = "wallet"
    static let origin = scheme + "://" + host
    static let indexURL = URL(string: "foxy-app://wallet/index.html")!
    /// A blank page, served from code, that takes the page's place when a session is stopped with its page up.
    static let blankPath = "/.blank"
    static let blankURL = URL(string: "foxy-app://wallet/.blank")!
    /// What the page is given at launch from the native store (StoreScript),
    /// served from memory once per load, never a staged file.
    static let storeScriptPath = "/.store.js"

    /// The fixed scheme and host, and nothing else in the authority.
    static func isOurs(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme?.lowercased() == scheme && url.host?.lowercased() == host
            && url.port == nil && url.user == nil && url.password == nil
    }

    static func isBlank(_ url: URL?) -> Bool { isOurs(url) && url?.path == blankPath }
    static func isIndex(_ url: URL?) -> Bool { isOurs(url) && url?.path == "/index.html" }

    // MARK: What an older version recorded (UserDefaults, read only)

    /// The stores an older version copied the wallet out of, once the copy was seen on disk: stale copies, never the
    /// wallet. Written by nothing in this version.
    static let takenKey = "foxy.webStore.taken"
    /// A store copied from whose copy was never seen on disk: it is looked at like any other.
    static let pendingKey = "foxy.webStore.pending"

    static func taken(_ defaults: UserDefaults) -> Set<String> {
        var out = Set(defaults.stringArray(forKey: takenKey) ?? [])
        if let pending = defaults.string(forKey: pendingKey) { out.remove(pending) }
        return out
    }

    // MARK: Which keys are the wallet

    /// Written on every launch, or records of a one-time move: not a wallet.
    static let notTheWallet: [String] = ["foxy.schema", "foxy.counter.v1.sentToPhone", "foxy.seed.v1.toPhone"]
    static let emptyValues: [String] = ["", "[]", "{}", "null", "\"\"", "0"]

    /// The key's name in the wallet, `flash.` read as the `foxy.` the page
    /// renames it to; nil for a key that is not the wallet's.
    static func walletName(_ key: String) -> String? {
        let name = key.hasPrefix("flash.") ? "foxy." + key.dropFirst(6) : key
        guard name.hasPrefix("foxy."), !notTheWallet.contains(name) else { return nil }
        return name
    }

    static func isPile(_ name: String) -> Bool {
        name == "foxy.cashu.proofs" || name.hasPrefix("foxy.cashu.proofs.")
    }

    /// What a store holds of the wallet, by its keys and its short values alone.
    struct Contents: Equatable {
        var items = 0
        /// The wallet's keys with something in them.
        var keys = 0
        var piles = 0
    }

    /// `short` is the value when it is short enough to be one of the empty
    /// ones, nil when it is longer (and so not empty).
    static func add(key: String, short: String?, to c: inout Contents) {
        c.items += 1
        guard let name = walletName(key) else { return }
        if let short, emptyValues.contains(short) { return }
        c.keys += 1
        if isPile(name) { c.piles += 1 }
    }

    // MARK: Money-like

    /* What counts as money, or as something that may be money, in a store the previous version kept. Every rule errs
     * towards it: a value that cannot be read as the wallet writes it is taken as money.
     *
     * Always, when it holds anything: the piles; words an older install kept in the page; the inputs of a swap whose
     * answer never came; a melt still routing; swaps whose answer has not arrived; a transfer between mints, an
     * on-chain payout, a swap between two balances, a conversion or a payment being brought home, mid-flight; the last
     * token made; ecash arrived and not swapped in; ecash owed to a card, signed by a card and not swapped, and a card's
     * swap rows; Ecash ID payments waiting to be taken; the till's inbox; a bring-in record and what one kept aside.
     *
     * Entry by entry, where finished entries are kept: an invoice not yet expired, not collected, or claimed part way;
     * an on-chain address in its first week, or one the mint said was paid more than it issued; a note that still holds
     * a sent token's text (nobody is known to have claimed it); a payment to an Ecash ID not collected and not come back;
     * a cashier's payment for the keeper not yet sent, or stranded.
     *
     * A bill being collected (`foxy.split.pending`) is not on the list: it holds the bill's rows and no money and no key.
     * The keys of its invoices are in `foxy.cashu.quotes`, judged entry by entry above, so an unpaid share with a live
     * invoice stops the launch there. On the list, a finished bill left on file stopped every launch for good.
     *
     * History is never money: the log, the audit trail and the pieces the mint called spent. Every other key of the
     * wallet is money when its value holds a piece (a secret with its signature) or a token, anywhere inside it. */
    private static let listedMoney: Set<String> = [
        "foxy.seed.v1", "foxy.cashu.held", "foxy.cashu.melting", "foxy.cashu.swaps", "foxy.cashu.move",
        "foxy.cashu.onchain.out", "foxy.cashu.unitswap", "foxy.cashu.convert", "foxy.cashu.carry", "foxy.cashu.outtoken",
        "foxy.req.unclaimed", "foxy.flashcard.owed", "foxy.flashcard.taken", "foxy.flashcard.swaps",
        "foxy.cid.inbox", "foxy.cid.offers", "foxy.till.outbox", "foxy.till.inbox", "foxy.till.sales",
        "foxy.store.bringin", "foxy.store.broughtleft",
    ]
    /* Keys the list above names that are judged entry by entry instead, or not at all, because Build 26 keeps their
     * finished rows (red team 2026-11-22): on the list, one finished row stopped every launch for good, the wallet
     * empty or not, and nothing the stop's own steps did in Build 26 cleared it.
     *
     *   foxy.cashu.onchain.out   an on-chain payout: money while a row still holds proofs, or the mint has not said PAID
     *                            (STR-C1). Build 26 keeps 30 settled `{state: PAID, proofs: [], outputs: []}`. A PAID row
     *                            that still names its change's outputs (a melt answered PAID with no change in hand) is
     *                            carried into the file instead (`Leftovers.carriedSince3`): any change the mint signed on
     *                            them is found by this seed's counters, which the wallet never follows on a PAID row.
     *   foxy.flashcard.kept      a card's payment kept offline: money while a row is `kept` or `posting` (STR-C3). A row
     *                            that is over keeps its signed inputs for 60 days, spent at the mint.
     *   foxy.flashcard.swaps     a card's swap rows: money while a row has `asked` (a signature awaited) (STR-H13). An
     *                            outputs-only row is made again from its counter. A row with `change` (the card's own
     *                            change, blinded by the card) and no `asked` is kept by Build 26 for 35 days and more: it
     *                            is carried into the file instead (`Leftovers.carriedSince3`), never left behind.
     *   foxy.cashu.convert       a conversion between the two balances: the record of a choice, never money (its sats are
     *                            in a pile, a melt or `foxy.req.unclaimed`); money only where it holds a piece (STR-C2).
     *   foxy.till.sales          the keeper's notes of sale keys: no piece and no private key; carried instead
     *                            (`Leftovers.carried`, STR-H13).
     *   foxy.till.outbox         a cashier's payments for the keeper: money while a row has no `sentAt` (not yet sent),
     *                            or is `stranded` (POS-H13). A sent row keeps its proofs, locked to the keeper, for 7
     *                            days past its code's end (`tillOutboxTidy`): they are the keeper's now, not this phone's. */
    static let byEntry: Set<String> = ["foxy.cashu.onchain.out", "foxy.flashcard.kept", "foxy.flashcard.swaps", "foxy.till.outbox"]
    static let offList: Set<String> = ["foxy.cashu.convert", "foxy.till.sales"]
    static let alwaysMoney: Set<String> = listedMoney.subtracting(byEntry).subtracting(offList)
    static let neverMoney: Set<String> = ["foxy.cashu.log", "foxy.cashu.audit", "foxy.cashu.quarantine"]
    /// An on-chain address is watched this long (the wallet's ONCHAIN_WATCH_DAYS).
    static let onchainWatch: TimeInterval = 7 * 86400

    /// Whether one key's value in an old store is money, or may be. `name` is the wallet's name for it (`walletName`).
    static func moneyLike(name: String, value: String, now: Date = Date()) -> Bool {
        if neverMoney.contains(name) { return false }
        let parsed: Any? = value.data(using: .utf8).flatMap { try? JSONSerialization.jsonObject(with: $0, options: [.fragmentsAllowed]) }
        if isPile(name) || alwaysMoney.contains(name) {
            if emptyValues.contains(value) { return false }
            guard let parsed else { return !value.trimmingCharacters(in: .whitespaces).isEmpty }
            return !blank(parsed)
        }
        let ms = now.timeIntervalSince1970 * 1000
        switch name {
        case "foxy.cashu.quotes", "foxy.cashu.quotes.old":
            guard let parsed else { return !emptyValues.contains(value) }
            guard let list = parsed as? [Any] else { return !blank(parsed) }
            return list.contains { quoteMayBeMoney($0, nowMs: ms) }
        case "foxy.cashu.onchain":
            guard let parsed else { return !emptyValues.contains(value) }
            guard let list = parsed as? [Any] else { return !blank(parsed) }
            return list.contains { e in
                guard let r = e as? [String: Any] else { return e is NSNull ? false : true }
                let since = max(number(r["at"]), number(r["shown"]))
                if since > ms - onchainWatch * 1000 { return true }
                let owed = number(r["paid"]) > max(number(r["issued"]), number(r["seenIssued"]))
                return r["privkey"] != nil && owed
            }
        case "foxy.txmeta":
            guard let parsed else { return !emptyValues.contains(value) }
            guard let notes = parsed as? [String: Any] else { return !blank(parsed) }
            return notes.values.contains { n in
                guard let m = n as? [String: Any] else { return false }
                return (m["token"] as? String).map { !$0.isEmpty } ?? false
            }
        case "foxy.cashu.onchain.out":
            guard let parsed else { return !emptyValues.contains(value) }
            guard let list = parsed as? [Any] else { return !blank(parsed) }
            return list.contains { e in
                guard let r = e as? [String: Any] else { return e is NSNull ? false : true }
                if holds(r["proofs"]) { return true }
                // (PAID with its change's outputs still on it: carried, `Leftovers.kept`)
                return (r["state"] as? String)?.uppercased() != "PAID"
            }
        case "foxy.flashcard.kept":
            guard let parsed else { return !emptyValues.contains(value) }
            guard let list = parsed as? [Any] else { return !blank(parsed) }
            return list.contains { e in
                guard let r = e as? [String: Any] else { return e is NSNull ? false : true }
                guard let state = r["state"] as? String else { return true }
                return state == "kept" || state == "posting"
            }
        case "foxy.flashcard.swaps":
            guard let parsed else { return !emptyValues.contains(value) }
            guard let list = parsed as? [Any] else { return !blank(parsed) }
            return list.contains { e in
                guard let r = e as? [String: Any] else { return e is NSNull ? false : true }
                // (a row with the card's own change and no signature awaited: carried, `Leftovers.kept`)
                return present(r["asked"])
            }
        case "foxy.till.outbox":
            guard let parsed else { return !emptyValues.contains(value) }
            guard let list = parsed as? [Any] else { return !blank(parsed) }
            return list.contains { e in
                guard let r = e as? [String: Any] else { return e is NSNull ? false : true }
                // money until the keeper's phone confirms (`confirmedAt`); a relay taking it (`sentAt`) is not enough
                let conf = r["confirmedAt"]
                if !present(conf) || (conf as? NSNumber)?.doubleValue == 0 || (conf as? String)?.isEmpty == true { return true }
                return present(r["stranded"]) && (r["stranded"] as? Bool) != false
            }
        case "foxy.cid.outbox":
            guard let parsed else { return !emptyValues.contains(value) }
            guard let rows = parsed as? [Any] else { return !blank(parsed) }
            return rows.contains { e in
                guard let r = e as? [String: Any] else { return e is NSNull ? false : true }
                let state = r["state"] as? String
                return state != "collected" && state != "back"
            }
        default:
            return holdsPiece(parsed ?? value, depth: 0)
        }
    }

    /// One invoice of `foxy.cashu.quotes` or `.quotes.old`: not yet expired, with no expiry, not collected (`unclaimed`)
    /// or claimed part way (`outputs`). Anything that is not an invoice's record but null is taken as one that may be.
    static func quoteMayBeMoney(_ e: Any, nowMs ms: Double) -> Bool {
        guard let q = e as? [String: Any] else { return e is NSNull ? false : true }
        // (a cashier's claim: its outputs, random and locked to the keeper, are on the record alone; red team 2026-11-22, STR-C5)
        if q["unclaimed"] != nil || q["outputs"] != nil || nonEmptyList(q["tillLocked"]) { return true }
        let expiry = number(q["expiry"])
        return !(expiry > 0) || expiry * 1000 > ms
    }

    /// Something in a record's field: anything but absent, null or an empty list. A field that is not a list holds
    /// something (a value the wallet would never write is taken as money).
    static func holds(_ v: Any?) -> Bool {
        guard let v, !(v is NSNull) else { return false }
        if let a = v as? [Any] { return !a.isEmpty }
        return true
    }

    /// A list with something in it.
    static func nonEmptyList(_ v: Any?) -> Bool { ((v as? [Any])?.isEmpty == false) }

    /// A field there at all: neither absent nor null.
    static func present(_ v: Any?) -> Bool { v != nil && !(v is NSNull) }

    static func number(_ v: Any?) -> Double {
        if let n = v as? NSNumber { return n.doubleValue }
        if let s = v as? String, let d = Double(s) { return d }
        return 0
    }

    /// Nothing in it: null, an empty text, zero, an empty list or map.
    static func blank(_ v: Any) -> Bool {
        if v is NSNull { return true }
        if let s = v as? String { return s.isEmpty }
        if let n = v as? NSNumber { return n.doubleValue == 0 }
        if let a = v as? [Any] { return a.isEmpty }
        if let o = v as? [String: Any] { return o.isEmpty }
        return false
    }

    /// A piece (a secret with its signature `C`) or a token anywhere inside a value, text that is itself JSON
    /// included.
    static func holdsPiece(_ v: Any, depth: Int) -> Bool {
        if depth > 14 { return false }
        if let s = v as? String {
            if s.hasPrefix("cashuA") || s.hasPrefix("cashuB") { return true }
            if s.count > 1, s.hasPrefix("{") || s.hasPrefix("["),
               let d = s.data(using: .utf8), let inner = try? JSONSerialization.jsonObject(with: d) {
                return holdsPiece(inner, depth: depth + 1)
            }
            return false
        }
        if let a = v as? [Any] { return a.contains { holdsPiece($0, depth: depth + 1) } }
        if let o = v as? [String: Any] {
            if o["secret"] is String && o["C"] is String { return true }
            return o.values.contains { holdsPiece($0, depth: depth + 1) }
        }
        return false
    }

    /// The name a money-like key is said by in the log: its family, never a mint's address.
    static func said(_ name: String) -> String {
        if isPile(name) { return "foxy.cashu.proofs.*" }
        if name.hasPrefix("foxy.cid.choice.") { return "foxy.cid.choice.*" }
        return name
    }

    /// What WebKit's old stores hold, read from copies.
    struct Old: Equatable {
        /// Stores that could not be read, and why.
        var unread: [String] = []
        /// The on-chain address records of every store read (`onchainKey`, or the `flash.` name before it), each value as
        /// the store holds it, in the order the stores were read. Never written to the log.
        var onchain: [String] = []
        /// The money-like keys found, by family (`said`), sorted: money now, which stops the launch.
        var money: [String] = []
        /// Some store's on-chain address records may still be money (`moneyLike`), and every such value can be carried
        /// whole (`onchainCarriable`, read exactly, no two different copies of one record): they come into a new file
        /// with the rest of `onchain`, and stop the launch anywhere else (StoreStages, `Found.onchainOwed`).
        var onchainLive = false
        /// The money-like keys a mint can say are done with (`Leftovers`), sorted, when nothing else money-like was found
        /// beside them in the same store; and the keys a new file is given that are not money by the record
        /// (`Leftovers.kept`: guard records, a keeper's open cashier codes, invoices whose time ran out).
        var leftovers: [String] = []
        /// Every leftover is one of those kept keys: nothing in them is money by the record, so they never stop a launch
        /// that would have gone over history (StoreStages, `Found.leftoversLight`).
        var leftoversLight = true
        /// Where every money-like key of the old stores is one a person may choose to leave there (`LetGo`): its print
        /// and what it is. nil where anything else may be money.
        var letGo: LetGo?
        /// Every on-chain value read is a list `carryOnchain` takes whole, from a store read exactly.
        var onchainCarriable = true
        /// Each store that holds such leftovers, its print and its rows (`Leftovers.Store`), in the order read.
        var leftoverStores: [Leftovers.Store] = []
        /// The stores looked at, and how many held something of the wallet.
        var stores = 0
        var withWallet = 0

        /// StoreStages.Found.old.
        var kind: String {
            if !unread.isEmpty { return "unread" }
            if !money.isEmpty { return "money" }
            if !leftovers.isEmpty { return "leftovers" }
            return withWallet > 0 ? "history" : "empty"
        }

        /// The prints of the stores holding leftovers, sorted and joined: what a file that has been given them keeps in
        /// its meta (`Leftovers.metaKey`), so a later launch over the same old stores asks nobody again.
        var leftoverPrint: String { leftoverStores.map(\.print).sorted().joined(separator: ",") }

        /// What a new file given the on-chain values keeps in its meta (`onchainMetaKey`, `WebStore.onchainGiven`): every
        /// record read, by its text, so a later launch over the same old stores knows the file has them.
        var onchainGiven: String { WebStore.onchainGiven(onchain) }
    }

    /// Every store the scan found but those an older version copied the wallet out of (`taken`): each one with
    /// something of the wallet in it read whole from a copy, and every money-like key named.
    static func look(_ scan: Scan, taken: Set<String>, scratch: URL, now: Date = Date()) -> Old {
        var out = Old()
        out.unread = scan.unread
        var found = Set<String>()
        var left = Set<String>()
        var letGo: [LetGo]? = []
        for b in scan.buckets where !taken.contains(b.path) {
            out.stores += 1
            guard b.contents.keys > 0 else { continue }
            out.withWallet += 1
            do {
                let (items, repaired) = try items(of: b.file, scratch: scratch)
                let sorted = sort(items, now: now)
                found.formUnion(sorted.money)
                if !sorted.money.isEmpty {
                    // what a person may leave there, by their own choice: only where every store holding money is such
                    if repaired == 0, let one = LetGo(items: items, money: sorted.money) { letGo?.append(one) } else { letGo = nil }
                }
                let here = sorted.leftovers
                for pair in items where pair.count == 2 && walletName(pair[0]) == onchainKey {
                    out.onchain.append(pair[1])
                    if repaired > 0 || !onchainCarriable(pair[1]) { out.onchainCarriable = false }
                    guard moneyLike(name: onchainKey, value: pair[1], now: now) else { continue }
                    /* Records that may be money come into a new file whole. A store whose text could not be read exactly
                     * cannot be carried as it is: they are money now. (`sort` names a value that cannot be carried.) */
                    if repaired > 0 { found.insert(said(onchainKey)) } else if onchainCarriable(pair[1]) { out.onchainLive = true }
                }
                guard !here.isEmpty else { continue }
                /* A store whose text could not be read exactly (a lone surrogate replaced) cannot be carried as it is: what
                 * it leaves is money now, as anything that cannot be checked is: a lock key from before the words among it. */
                if repaired > 0 { found.formUnion(here); continue }
                left.formUnion(here)
                if !here.isSubset(of: sorted.light) { out.leftoversLight = false }
                out.leftoverStores.append(Leftovers.Store(items: items))
            } catch {
                out.unread.append("\(short(b.path)): \(error)")
            }
        }
        /* Two different copies of one record, where either may be money: the carry keeps one of them, so the launch
         * stops as over money rather than choose. */
        if out.onchainLive && onchainConflict(out.onchain, now: now) { found.insert(said(onchainKey)) }
        out.money = found.sorted()
        out.leftovers = left.sorted()
        if !out.money.isEmpty, out.unread.isEmpty, let all = letGo, !all.isEmpty, Set(all.flatMap(\.families)) == Set(out.money) {
            out.letGo = LetGo.joined(all)
        }
        return out
    }

    /// One store's money-like keys, by family (`said`): money now, and leftovers a mint can be asked about (`Leftovers`),
    /// with the keys a new file is given though they are not money by the record (`Leftovers.kept`), which are `light`
    /// unless they are money-like too. On-chain records that can be carried whole are neither: `look` takes them
    /// (`Old.onchainLive`).
    static func sort(_ items: [[String]], now: Date) -> (money: Set<String>, leftovers: Set<String>, light: Set<String>) {
        var money = Set<String>(), left = Set<String>(), light = Set<String>()
        for pair in items where pair.count == 2 {
            guard let name = walletName(pair[0]) else { continue }
            guard moneyLike(name: name, value: pair[1], now: now) else {
                if Leftovers.kept(name: name, value: pair[1], now: now) { light.insert(said(name)) }
                continue
            }
            if name == onchainKey && onchainCarriable(pair[1]) { continue }
            if Leftovers.checkable(name: name, value: pair[1], now: now) { left.insert(said(name)) } else { money.insert(said(name)) }
        }
        light.subtract(left)
        return (money, left.union(light), light)
    }

    /* What a person may choose to leave in the previous version's store (the LEAVE IT THERE stop, StoreLaunch): what the
     * previous version itself cannot move out either, and only while it is small enough to name and let go. The
     * recovery words of an older wallet, which Build 26 kept beside the phone's own only where it found them another
     * wallet's or not a wallet's at all (`foxy.seed.v1.toPhone` "different" or "invalid"; where that move failed or never
     * ran, they may be this wallet's only words, and are never offered); and sats or cents too few to pay a mint's fee
     * with, in the piles and in what is owed to a card, `dustMost` in each unit over every store together. Each amount
     * is read whole from the pieces, or the store is not offered. Nothing here is ever let go unasked: the stop names
     * every amount, and only the person's tap, behind the system's confirmation, names the stores' print as left
     * (`StoreLaunch.letGoKey`). */
    struct LetGo: Equatable {
        static let families: Set<String> = ["foxy.seed.v1", "foxy.cashu.proofs.*", "foxy.flashcard.owed"]
        /// The most the piles and what is owed to a card may hold together, in each unit, over every store, to be left.
        static let dustMost = 5
        /// The answers of Build 26's move of the words that say they are not this wallet's.
        static let wordsNotThisWallets: Set<String> = ["different", "invalid"]

        /// The prints of the stores, sorted and joined: the same stores holding the same give the same print.
        var print: String
        var families: [String]
        /// Each unit's pieces in the piles ("sat", "usd"), summed.
        var dust: [String: Int] = [:]
        /// Each unit's money owed to a card, summed.
        var owed: [String: Int] = [:]
        /// What Build 26 said of the words it kept ("different": another wallet's; "invalid": not a wallet's words at all),
        /// nil where the store keeps none.
        var words: String?

        init?(items: [[String]], money: Set<String>) {
            guard !money.isEmpty, money.isSubset(of: Self.families) else { return nil }
            var dust: [String: Int] = [:], owed: [String: Int] = [:]
            var stamp: String?
            for pair in items where pair.count == 2 {
                guard let name = walletName(pair[0]) ?? (pair[0] == "foxy.seed.v1.toPhone" || pair[0] == "flash.seed.v1.toPhone" ? "foxy.seed.v1.toPhone" : nil) else { continue }
                if name == "foxy.seed.v1.toPhone" {
                    stamp = (Leftovers.json(pair[1]) as? [String: Any])?["answer"] as? String
                    continue
                }
                guard moneyLike(name: name, value: pair[1], now: Date()) else { continue }
                if isPile(name) {
                    let unit = name.range(of: "@", options: .backwards).map { String(name[$0.upperBound...]) }
                        .flatMap { $0.count <= 16 && $0.allSatisfy(\.isLetter) ? $0 : nil } ?? "sat"
                    guard let list = Leftovers.json(pair[1]) as? [Any] else { return nil }
                    for p in list {
                        guard let o = p as? [String: Any], let a = Self.whole(o["amount"]) else { return nil }
                        dust[unit, default: 0] += a
                        guard dust[unit]! <= Self.dustMost else { return nil }
                    }
                } else if name == "foxy.flashcard.owed" {
                    guard let parsed = Leftovers.json(pair[1]) else { return nil }
                    let entries: [Any]
                    if let list = parsed as? [Any] { entries = list }
                    else if let map = parsed as? [String: Any] { entries = map.keys.sorted().flatMap { (map[$0] as? [Any]) ?? [map[$0]!] } }
                    else { return nil }
                    for e in entries {
                        guard let (a, unit) = Self.owedAmount(e) else { return nil }
                        owed[unit, default: 0] += a
                        guard owed[unit]! + (dust[unit] ?? 0) <= Self.dustMost else { return nil }
                    }
                }
            }
            if money.contains("foxy.seed.v1") { guard let stamp, Self.wordsNotThisWallets.contains(stamp) else { return nil } }
            for (unit, a) in owed { guard a + (dust[unit] ?? 0) <= Self.dustMost else { return nil } }
            /* Every kind of money the store holds has a line the stop can show with what it is: words, or an amount over 0.
             * A pile or a card's row that comes to nothing readable is never offered. */
            if money.contains("foxy.cashu.proofs.*") { guard dust.values.contains(where: { $0 > 0 }) else { return nil } }
            if money.contains("foxy.flashcard.owed") { guard owed.values.contains(where: { $0 > 0 }) else { return nil } }
            words = money.contains("foxy.seed.v1") ? stamp : nil
            let rows = items.filter { $0.count == 2 }.sorted { Array($0[0].utf8).lexicographicallyPrecedes(Array($1[0].utf8)) }
            print = Leftovers.Store.print(rows)
            families = money.sorted()
            self.dust = dust.filter { $0.value > 0 }
            self.owed = owed.filter { $0.value > 0 }
        }

        private init(print: String, families: [String], dust: [String: Int], owed: [String: Int], words: String?) {
            self.print = print
            self.families = families
            self.dust = dust
            self.owed = owed
            self.words = words
        }

        /// A whole number from 0 to `most` written as a number (never text, never true or false), else nil.
        static func whole(_ v: Any?, most: Int = dustMost) -> Int? {
            guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
            let d = n.doubleValue
            guard d.isFinite, d >= 0, d <= Double(most), d == d.rounded() else { return nil }
            return Int(d)
        }

        /// One entry of what is owed to a card, and its unit: a piece (its `amount`), or a record naming its `sats`
        /// and its token (the larger of the two). nil for an entry whose amount cannot be read.
        static func owedAmount(_ e: Any) -> (Int, String)? {
            guard let o = e as? [String: Any] else { return nil }
            let most = 1 << 53
            if o["secret"] is String, o["C"] is String {
                guard let a = whole(o["amount"], most: most), a > 0 else { return nil }
                return (a, "sat")
            }
            /* A card's row, read as Build 26 reads it (`cardRowAmt`): its figure is `sats` in a sat row and `amount` in any
             * other unit (`cardFig`: a dollar row's `sats` is 0). Beside it, the pieces it carries: a token's, and a change
             * row's blinded outputs (`blind`). Every one of these the row has must be read whole, and the largest is the
             * row's amount; a row with none, or a figure that cannot be read, is no amount at all. */
            let raw = (o["unit"] as? String)?.trimmingCharacters(in: .whitespaces).lowercased() ?? ""
            if o["unit"] != nil && !(o["unit"] is String) { return nil }
            let unit = raw.isEmpty ? "sat" : raw
            var figures: [Int] = []
            let field = unit == "sat" ? "sats" : "amount"
            if o[field] != nil { guard let a = whole(o[field], most: most) else { return nil }; figures.append(a) }
            if let blind = o["blind"] {
                guard let list = blind as? [Any] else { return nil }
                var sum = 0
                for b in list {
                    guard let bo = b as? [String: Any], let a = whole(bo["amount"], most: most) else { return nil }
                    sum += a
                    guard sum <= most else { return nil }
                }
                figures.append(sum)
            }
            if let t = o["token"] {
                guard let text = t as? String else { return nil }
                if !text.isEmpty {
                    guard let a = Leftovers.tokenAmount(text) else { return nil }
                    figures.append(a.amount)
                }
            }
            guard let top = figures.max(), top > 0 else { return nil }
            return (top, unit)
        }

        /// Every store's together: the totals held to `dustMost` again over all of them; nil when they are not.
        static func joined(_ all: [LetGo]) -> LetGo? {
            var dust: [String: Int] = [:], owed: [String: Int] = [:]
            all.forEach { $0.dust.forEach { dust[$0.key, default: 0] += $0.value }; $0.owed.forEach { owed[$0.key, default: 0] += $0.value } }
            for unit in Set(dust.keys).union(owed.keys) where (dust[unit] ?? 0) + (owed[unit] ?? 0) > dustMost { return nil }
            // words another wallet's in any store are said as such; words that are no wallet's only where none are
            let words = all.contains { $0.words == "different" } ? "different" : all.compactMap(\.words).first
            return LetGo(print: all.map(\.print).sorted().joined(separator: ","), families: Array(Set(all.flatMap(\.families))).sorted(),
                         dust: dust, owed: owed, words: words)
        }
    }

    /// Where the host reads WebKit's stores from, and the copies it reads them in.
    struct Setup {
        var webKit: URL
        var scratch: URL
        var defaults: UserDefaults

        static func live() -> Setup? {
            guard let lib = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask).first else { return nil }
            return Setup(webKit: lib.appendingPathComponent("WebKit", isDirectory: true),
                         scratch: FileManager.default.temporaryDirectory.appendingPathComponent("foxy-webstore", isDirectory: true),
                         defaults: .standard)
        }
    }

    /// Off the main queue: what the old stores hold. Nothing is written beside them; the copies go when it is done.
    ///
    /// Each look reads in a folder of its own inside `setup.scratch`, and removes only that: two looks at once (a second
    /// CHECK while the first still reads) used to share one folder, and each emptied it under the other's copies
    /// (STR-H15). A folder a look left (the app killed mid-read) goes at a later look, once it is `scratchStale` old.
    static func look(_ setup: Setup, now: Date = Date()) -> Old {
        let mine = setup.scratch.appendingPathComponent(UUID().uuidString, isDirectory: true)
        sweepScratch(setup.scratch, now: now)
        defer { try? FileManager.default.removeItem(at: mine) }
        let found = scan(webKit: setup.webKit, scratch: mine)
        return look(found, taken: taken(setup.defaults), scratch: mine, now: now)
    }

    /// How old a look's folder is before another look takes it for one a killed app left: far longer than a look takes.
    static let scratchStale: TimeInterval = 600

    /// The folders in `scratch` older than `scratchStale`, removed; any other file there too (an older build's copies,
    /// made straight in it).
    static func sweepScratch(_ scratch: URL, now: Date = Date()) {
        let fm = FileManager.default
        guard let names = try? fm.contentsOfDirectory(at: scratch, includingPropertiesForKeys: [.contentModificationDateKey, .isDirectoryKey]) else { return }
        for url in names {
            let values = try? url.resourceValues(forKeys: [.contentModificationDateKey, .isDirectoryKey])
            let isLook = values?.isDirectory == true && UUID(uuidString: url.lastPathComponent) != nil
            if isLook, let at = values?.contentModificationDate, now.timeIntervalSince(at) < scratchStale { continue }
            try? fm.removeItem(at: url)
        }
    }

    // MARK: What a new file carries

    /// The wallet's on-chain address records (16a-onchain.js). Each holds the random NUT-20 key the mint wants a claim
    /// on that address signed with, in that record alone: the words do not bring it back, and an address can be paid
    /// at any time.
    static let onchainKey = "foxy.cashu.onchain"
    /// The new file's meta naming the old stores' on-chain records it was made with (`onchainGiven`).
    static let onchainMetaKey = "onchain"

    /// What a file is given of these on-chain values, for its meta: a short print of each record (`onchainRecordPrints`),
    /// once each and sorted, as a JSON list. The same records give the same meta however many stores hold them, in
    /// whatever order they are read, and whenever their addresses were last asked about.
    static func onchainGiven(_ values: [String]) -> String {
        let prints = Set(values.flatMap(onchainRecordPrints)).sorted()
        return "[" + prints.map { "\"" + $0 + "\"" }.joined(separator: ",") + "]"
    }

    /// Whether a file whose meta is `given` has every record these values hold, each saying the same. A record new in
    /// them, or one that says anything else than the one given, is not had. A meta that is not such a list is one print over
    /// every value read, in order, and has them only when it is that print.
    static func onchainHas(_ given: String?, _ values: [String]) -> Bool {
        guard let given, !given.isEmpty else { return false }
        guard let list = (try? JSONSerialization.jsonObject(with: Data(given.utf8))) as? [Any] else {
            return given == Leftovers.Store.print(values.map { [onchainKey, $0] })
        }
        let had = Set(list.compactMap { $0 as? String })
        return values.allSatisfy { onchainRecordPrints($0).allSatisfy(had.contains) }
    }

    /// The fields that say only when an address was last asked about. A version that watches the address writes them
    /// at every ask, and they say nothing of what was paid into it or issued for it.
    static let onchainAskedFields: Set<String> = ["checked", "seenAt"]

    /// The print of each record in one value: the first 16 bytes of the SHA-256 of the record with its asking times
    /// left out (`onchainAskedFields`), written with its keys sorted, in hex. Everything else it says is in the print:
    /// the key, the address, when it was made and shown, what was paid and issued, and its counters.
    static func onchainRecordPrints(_ value: String) -> [String] {
        (recordTexts(value) ?? []).compactMap { text in
            guard var r = (try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed])) as? [String: Any] else { return nil }
            for k in onchainAskedFields { r[k] = nil }
            guard let d = try? JSONSerialization.data(withJSONObject: r, options: [.sortedKeys, .withoutEscapingSlashes]) else { return nil }
            return SHA256.hash(data: d).prefix(16).map { String(format: "%02x", $0) }.joined()
        }
    }

    /// A claim's counter ranges in a record (16a-onchain.js, `outputs` and the mint they are at): the seed's counters a
    /// lost claim is rebuilt from.
    static let onchainRangeFields = ["outputs", "outputsMint"]

    /// The values with each record's counter ranges left out (`onchainRangeFields`), for a file whose seed may not be
    /// the one that reserved them. A record without them, and a value with none, is kept as written; a record with
    /// them is written again without them, every other field kept.
    static func onchainWithoutRanges(_ values: [String]) -> [String] {
        values.map { value in
            guard let texts = recordTexts(value) else { return value }
            var changed = false
            let out = texts.map { text -> String in
                guard var r = (try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed])) as? [String: Any],
                      onchainRangeFields.contains(where: { r[$0] != nil }) else { return text }
                onchainRangeFields.forEach { r[$0] = nil }
                guard let d = try? JSONSerialization.data(withJSONObject: r, options: [.sortedKeys, .withoutEscapingSlashes]) else { return text }
                changed = true
                return String(decoding: d, as: UTF8.self)
            }
            return changed ? "[" + out.joined(separator: ",") + "]" : value
        }
    }

    /// A value `carryOnchain` takes whole: a JSON list whose every entry is a record (a map) or null, each entry's text
    /// read as written. Anything else (a map, a number in the list, text that is not JSON) is not carried.
    static func onchainCarriable(_ value: String) -> Bool {
        guard let list = (try? JSONSerialization.jsonObject(with: Data(value.utf8), options: [.fragmentsAllowed])) as? [Any],
              list.allSatisfy({ $0 is [String: Any] || $0 is NSNull }),
              let texts = recordTexts(value), texts.count == list.count else { return false }
        return true
    }

    /// A record's place in the carry: its quote at its mint (no trailing slash) with its key; nil for one with no quote.
    static func onchainID(_ r: [String: Any]) -> String? {
        guard let quote = r["quote"] as? String, !quote.isEmpty else { return nil }
        let mint = String((r["mint"] as? String ?? "").reversed().drop { $0 == "/" }.reversed())
        return [quote, mint, (r["privkey"] as? String) ?? ""].joined(separator: "\n")
    }

    /// Whether the values hold two different texts of one record (`onchainID`), either of which may be money.
    static func onchainConflict(_ values: [String], now: Date) -> Bool {
        var seen: [String: (text: String, live: Bool)] = [:]
        for value in values {
            for text in recordTexts(value) ?? [] {
                guard let r = (try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed])) as? [String: Any],
                      let id = onchainID(r) else { continue }
                let live = moneyLike(name: onchainKey, value: "[" + text + "]", now: now)
                if let had = seen[id] {
                    if had.text != text && (had.live || live) { return true }
                    seen[id] = (had.text, had.live || live)
                } else {
                    seen[id] = (text, live)
                }
            }
        }
        return false
    }

    /* The records a new file is made with, from the old stores' values (`Old.onchain`): nil when they hold none. It runs
     * only where the launch makes a new file, so no store held anything else that may be money. A record that may be
     * money (`Old.onchainLive`) comes as a quiet one does, and the page watches and collects it as before. No money
     * moves here: a record is an address and its key.
     *
     * Each record is kept as its store wrote it, byte for byte. One store's list comes as it is. Lists from several
     * stores are joined in the order the stores were read, a record once for its quote at its mint: two copies of one
     * record (the same quote, mint and key) keep the one that says the most was issued, then the one asked about
     * last. Records with different keys are all kept, and so is a record with no quote, once for each text. */
    static func carryOnchain(_ values: [String]) -> (value: String, records: Int)? {
        struct Kept { var text: String; var id: String?; var rank: [Double] }
        var kept: [Kept] = []
        var lists = 0
        var only: String?
        var changed = false
        for value in values {
            guard let texts = recordTexts(value) else { continue }
            var held = false
            for text in texts {
                guard let r = (try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed])) as? [String: Any] else {
                    changed = true                                  // a null in the list: nothing of a record
                    continue
                }
                held = true
                let rank = [number(r["issued"]), number(r["seenIssued"]), number(r["seenAt"]), number(r["checked"])]
                let id = onchainID(r)
                if let i = kept.firstIndex(where: { id != nil ? $0.id == id : ($0.id == nil && $0.text == text) }) {
                    changed = true
                    if rank.lexicographicallyPrecedes(kept[i].rank) || rank == kept[i].rank { continue }
                    kept[i].text = text
                    kept[i].rank = rank
                    continue
                }
                kept.append(Kept(text: text, id: id, rank: rank))
            }
            if held { lists += 1; only = value }
        }
        guard !kept.isEmpty else { return nil }
        if lists == 1, !changed, let only { return (only, kept.count) }
        return ("[" + kept.map(\.text).joined(separator: ",") + "]", kept.count)
    }

    /// The text of each entry of a JSON list, as written; nil when the value is not a list. A list the reader below
    /// cannot split is written again entry by entry, every field kept.
    static func recordTexts(_ value: String) -> [String]? {
        if let texts = splitList(value), texts.allSatisfy({ (try? JSONSerialization.jsonObject(with: Data($0.utf8), options: [.fragmentsAllowed])) != nil }) {
            return texts
        }
        guard let list = (try? JSONSerialization.jsonObject(with: Data(value.utf8), options: [.fragmentsAllowed])) as? [Any] else { return nil }
        return list.map { e in
            guard JSONSerialization.isValidJSONObject(e),
                  let d = try? JSONSerialization.data(withJSONObject: e, options: [.sortedKeys, .withoutEscapingSlashes]) else { return "null" }
            return String(decoding: d, as: UTF8.self)
        }
    }

    /// A JSON list cut at its top-level commas, each entry's text as it stands; nil for anything that is not a list.
    static func splitList(_ value: String) -> [String]? {
        let u = Array(value.utf16)
        func space(_ c: UInt16) -> Bool { c == 0x20 || c == 0x0A || c == 0x0D || c == 0x09 }
        var i = 0
        func skip() { while i < u.count, space(u[i]) { i += 1 } }
        skip()
        guard i < u.count, u[i] == 0x5B else { return nil }
        i += 1
        skip()
        var out: [String] = []
        if i < u.count, u[i] == 0x5D {
            i += 1
            skip()
            return i == u.count ? out : nil
        }
        while true {
            skip()
            let start = i
            var depth = 0
            var quoted = false
            while i < u.count {
                let c = u[i]
                if quoted {
                    if c == 0x5C { i += 2; continue }
                    if c == 0x22 { quoted = false }
                } else if c == 0x22 {
                    quoted = true
                } else if c == 0x5B || c == 0x7B {
                    depth += 1
                } else if c == 0x5D || c == 0x7D {
                    if depth == 0 { break }
                    depth -= 1
                } else if c == 0x2C && depth == 0 {
                    break
                }
                i += 1
            }
            guard i < u.count, !quoted, depth == 0 else { return nil }
            var end = i
            while end > start, space(u[end - 1]) { end -= 1 }
            guard end > start else { return nil }
            out.append(String(decoding: u[start..<end], as: UTF16.self))
            if u[i] == 0x2C { i += 1; continue }
            guard u[i] == 0x5D else { return nil }
            i += 1
            skip()
            return i == u.count ? out : nil
        }
    }

    // MARK: The stores on the phone

    struct Bucket: Equatable {
        /// The store's folder under Library/WebKit, which a move of the app's
        /// folder does not change.
        var path: String
        var file: URL
        /// What WebKit's own `origin` file says, for the log only.
        var origin: String
        var modified: Date
        var bytes: Int
        var contents: Contents

    }

    struct Scan: Equatable {
        var buckets: [Bucket] = []
        /// Stores that could not be read, and why.
        var unread: [String] = []
    }

    /// Every localStorage store under Library/WebKit: WebKit's layout from
    /// iOS 17 (…/<hash>/<hash>/LocalStorage/localstorage.sqlite3, with an
    /// `origin` file beside LocalStorage) and the one before it
    /// (…/LocalStorage/<origin>.localstorage), whichever this phone has.
    /// Each is read from a copy in `scratch`, never in place.
    static func scan(webKit root: URL, scratch: URL) -> Scan {
        var out = Scan()
        let fm = FileManager.default
        let base = root.standardizedFileURL.resolvingSymlinksInPath()
        guard let walk = fm.enumerator(at: base, includingPropertiesForKeys: [.isRegularFileKey]) else { return out }
        var files: [(file: URL, folder: URL, legacy: Bool)] = []
        for case let url as URL in walk {
            let parent = url.deletingLastPathComponent()
            guard parent.lastPathComponent == "LocalStorage",
                  (try? url.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true else { continue }
            if url.lastPathComponent == "localstorage.sqlite3" {
                files.append((url, parent.deletingLastPathComponent(), false))
            } else if url.pathExtension == "localstorage" {
                files.append((url, url, true))
            }
        }
        for (file, folder, legacy) in files.sorted(by: { $0.file.path < $1.file.path }) {
            let path = relative(folder, to: base)
            do {
                let contents = try summary(of: file, scratch: scratch)
                out.buckets.append(Bucket(path: path, file: file,
                                          origin: legacy ? legacyOrigin(file) : originLabel(folder),
                                          modified: modified(file), bytes: bytes(file), contents: contents))
            } catch {
                out.unread.append("\(short(path)): \(error)")
            }
        }
        return out
    }

    static func relative(_ url: URL, to base: URL) -> String {
        let full = url.standardizedFileURL.resolvingSymlinksInPath().path
        let root = base.path.hasSuffix("/") ? base.path : base.path + "/"
        return full.hasPrefix(root) ? String(full.dropFirst(root.count)) : full
    }

    private static func sideFiles(_ file: URL) -> [URL] {
        [file, URL(fileURLWithPath: file.path + "-wal")]
    }

    private static func modified(_ file: URL) -> Date {
        sideFiles(file).compactMap { try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate }
            .max() ?? .distantPast
    }

    private static func bytes(_ file: URL) -> Int {
        sideFiles(file).compactMap { try? $0.resourceValues(forKeys: [.fileSizeKey]).fileSize }.reduce(0, +)
    }

    /// WebKit's `origin` file holds the scheme and host as length-prefixed
    /// strings, twice (the top frame's, then the store's). Read loosely, for
    /// the log: the first printable run is the scheme, the next different one
    /// the host.
    static func originLabel(_ folder: URL) -> String {
        guard let data = try? Data(contentsOf: folder.appendingPathComponent("origin")) else { return "?" }
        return originLabel(data)
    }

    static func originLabel(_ data: Data) -> String {
        var runs: [String] = []
        var run = ""
        for b in data {
            if b >= 0x21 && b < 0x7f { run.append(Character(UnicodeScalar(b))) } else {
                if run.count >= 3 { runs.append(run) }
                run = ""
            }
        }
        if run.count >= 3 { runs.append(run) }
        guard let scheme = runs.first else { return "?" }
        if runs.count > 1, runs[1] != scheme { return scheme + "://" + runs[1] }
        return scheme
    }

    /// `file__0.localstorage`, `foxy-app_wallet_0.localstorage`.
    static func legacyOrigin(_ file: URL) -> String {
        let parts = file.deletingPathExtension().lastPathComponent.components(separatedBy: "_")
        guard let scheme = parts.first, !scheme.isEmpty else { return "?" }
        return parts.count > 1 && !parts[1].isEmpty ? scheme + "://" + parts[1] : scheme
    }

    // MARK: Reading a store

    struct ReadError: Error, CustomStringConvertible {
        let description: String
    }

    /// Opens a copy of the database and its write-ahead log in `scratch`, so
    /// WebKit's own files are only ever read, never opened by SQLite (which
    /// would write beside them). APFS makes the copy a clone.
    static func withCopy<T>(of file: URL, scratch: URL, _ body: (OpaquePointer) throws -> T) throws -> T {
        let fm = FileManager.default
        let dir = scratch.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: dir) }
        let copy = dir.appendingPathComponent(file.lastPathComponent)
        try fm.copyItem(at: file, to: copy)
        for suffix in ["-wal", "-journal"] where fm.fileExists(atPath: file.path + suffix) {
            try fm.copyItem(at: URL(fileURLWithPath: file.path + suffix), to: URL(fileURLWithPath: copy.path + suffix))
        }
        var handle: OpaquePointer?
        guard sqlite3_open_v2(copy.path, &handle, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK, let db = handle else {
            let why = handle.map { String(cString: sqlite3_errmsg($0)) } ?? "no handle"
            sqlite3_close(handle)
            throw ReadError(description: "could not open: \(why)")
        }
        defer { sqlite3_close(db) }
        return try body(db)
    }

    private static func each(_ db: OpaquePointer, _ sql: String, bind: [String] = [],
                             _ row: (OpaquePointer) -> Void) throws {
        var st: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &st, nil) == SQLITE_OK, let st else {
            throw ReadError(description: "no ItemTable: \(String(cString: sqlite3_errmsg(db)))")
        }
        defer { sqlite3_finalize(st) }
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        for (i, text) in bind.enumerated() {
            sqlite3_bind_text(st, Int32(i + 1), text, -1, transient)
        }
        while true {
            let rc = sqlite3_step(st)
            if rc == SQLITE_DONE { return }
            guard rc == SQLITE_ROW else { throw ReadError(description: "read stopped: \(String(cString: sqlite3_errmsg(db)))") }
            row(st)
        }
    }

    /// A column as WebKit stored it: a blob of UTF-16 code units,
    /// little-endian, which is what it writes; or text. `repaired` says a
    /// lone surrogate in the blob could not be carried and was replaced.
    static func text(_ st: OpaquePointer, _ col: Int32) -> (value: String, repaired: Bool)? {
        let n = Int(sqlite3_column_bytes(st, col))
        switch sqlite3_column_type(st, col) {
        case SQLITE_NULL:
            return nil
        case SQLITE_BLOB:
            guard n > 0, let p = sqlite3_column_blob(st, col) else { return ("", false) }
            let raw = UnsafeRawBufferPointer(start: p, count: n)
            if n % 2 != 0 { return (String(decoding: raw, as: UTF8.self), false) }   // not UTF-16: read as UTF-8
            var units = [UInt16](repeating: 0, count: n / 2)
            for i in 0..<units.count { units[i] = UInt16(raw[2 * i]) | (UInt16(raw[2 * i + 1]) << 8) }
            let s = String(decoding: units, as: UTF16.self)
            return (s, !s.utf16.elementsEqual(units))
        default:
            guard n > 0, let p = sqlite3_column_text(st, col) else { return ("", false) }
            return (String(decoding: UnsafeRawBufferPointer(start: p, count: n), as: UTF8.self), false)
        }
    }

    /// Whether the database has WebKit's table at all. A database WebKit made
    /// and never wrote to has none, and holds nothing; a damaged one throws.
    private static func hasItemTable(_ db: OpaquePointer) throws -> Bool {
        var found = false
        try each(db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ItemTable'") { _ in found = true }
        return found
    }

    /// Counts what a store holds, reading only the values short enough to be empty ones.
    static func summary(of file: URL, scratch: URL) throws -> Contents {
        try withCopy(of: file, scratch: scratch) { db in
            var c = Contents()
            guard try hasItemTable(db) else { return c }
            try each(db, "SELECT key, CASE WHEN length(value) <= 16 THEN value END FROM ItemTable") { st in
                guard let key = text(st, 0)?.value else { return }
                add(key: key, short: text(st, 1)?.value, to: &c)
            }
            return c
        }
    }

    /// Every item in a store, as the page will be given them.
    static func items(of file: URL, scratch: URL) throws -> (items: [[String]], repaired: Int) {
        try withCopy(of: file, scratch: scratch) { db in
            var items: [[String]] = []
            var repaired = 0
            guard try hasItemTable(db) else { return (items, repaired) }
            try each(db, "SELECT key, value FROM ItemTable") { st in
                guard let key = text(st, 0), let value = text(st, 1) else { return }
                if key.repaired || value.repaired { repaired += 1 }
                items.append([key.value, value.value])
            }
            return (items, repaired)
        }
    }

    // MARK: The log

    static func short(_ path: String) -> String {
        path.split(separator: "/").map { $0.count > 16 ? String($0.prefix(8)) + "…" : String($0) }.joined(separator: "/")
    }

    static func describe(_ b: Bucket) -> String {
        let when = ISO8601DateFormatter().string(from: b.modified)
        let kb = max(1, (b.bytes + 1023) / 1024)
        return "\(short(b.path)) (origin \(b.origin), \(b.contents.items) items, \(b.contents.keys) keys of the wallet, "
            + "\(b.contents.piles) proof piles, \(kb) KB, modified \(when))"
    }
}

// MARK: - What an older version left that its mint can say is done with

/* Most people empty the previous version's wallet by sending a token. What that leaves is not money in the store: the
 * sent token's text (the last token made, and the token on its note), and the invoices the receive screen made. Each is
 * money only while its mint says so: a token nobody has claimed yet, an invoice that was paid and not collected. So these
 * four keys, and only when every part of them that may be money can be put to its mint as one question, are leftovers
 * (`checkable`), not money now:
 *
 *   foxy.cashu.outtoken          a token, NUT-07: the state of each of its pieces
 *   foxy.cashu.quotes, .old      each invoice that may be money, NUT-04: the invoice's state
 *   foxy.txmeta                  each note that holds a sent token (`token`), NUT-07 as above
 *
 * Everything else that may be money is money now, and stops the launch exactly as before: the piles, held pieces, melts
 * and swaps under way, a card's, the till's and the Ecash ID's records, on-chain addresses, words, and any value that
 * cannot be read as the wallet writes it. The launch asks each leftover's mint (StoreLaunch, `LeftoverCheck`): what is
 * live comes into the new file as a bring-in round (docs/STORAGE.md, "Bringing an old store in"), which the page brings in
 * whole; what is done with is left; an answer that is not clear keeps the stop. */
enum Leftovers {

    static let outtoken = "foxy.cashu.outtoken"
    static let quotes = "foxy.cashu.quotes"
    static let quotesOld = "foxy.cashu.quotes.old"
    static let txmeta = "foxy.txmeta"
    static let log = "foxy.cashu.log"
    static let keys: Set<String> = [outtoken, quotes, quotesOld, txmeta]
    /// The bring-in record a round is written into (build/wallet/09-bring-in.js), and the file's meta naming the old
    /// stores whose leftovers were asked about.
    static let recordKey = "foxy.store.bringin"
    static let metaKey = "leftovers"
    /// The file's meta naming the old stores whose rows carried whole (`carried`) it was given: given once, so a row the
    /// wallet has emptied since is never brought back while something else of those stores is still asked about.
    static let carriedMetaKey = "carried"
    /* The carry's version, in that meta (`carriedMark`): Build 27 wrote the stores' print alone, which is version 1, and
     * carried the rows less `carriedSince2`. A file whose mark is version 1 is given those rows once more, alone
     * (`carriedOwed`): never the rows it was given already, never a money key, and the leftovers are not asked again.
     * Version 3 (build 3) carries `carriedSince3` as well, and a file of version 2's mark is given those alone. A version 1
     * mark was also written by local builds from before the Ecash ID's rows were carried (`carriedCid`): it is given those
     * too, which a file that has them already keeps as they are (red team 2026-11-23 F2). */
    static let carriedVersion = 3
    static func carriedMark(_ print: String) -> String { "\(carriedVersion):" + print }
    /// The carried rows a file whose `carried` meta is `mark` still lacks of the old stores `print`: every one (no mark,
    /// or another stores' mark), those carried since version 2 (Build 27's mark, the print alone), or none.
    static func carriedOwed(mark: String?, print: String) -> Set<String> {
        guard !print.isEmpty else { return [] }
        if mark == carriedMark(print) { return [] }
        if mark == "2:" + print { return carriedSince3 }
        if mark == print { return carriedSince2.union(carriedSince3).union(carriedCid) }
        return carried
    }
    /// An invoice that ran out is still settled for a while by a mint: the wallet waits five minutes past it too.
    static let expiryGrace: TimeInterval = 300

    static func json(_ text: String) -> Any? {
        text.data(using: .utf8).flatMap { try? JSONSerialization.jsonObject(with: $0, options: [.fragmentsAllowed]) }
    }

    // MARK: What a new file is given that is not money by the record

    /* Rows that hold no piece, and that the wallet still needs: what a later payment is opened or listened for with, and
     * a card's guards. A sale sent to a keeper's open cashier code is only listened for while the code is in the wallet
     * (08d-till.js, `tillListenNow`), a payment locked to a key from before the words is only opened with its row in
     * `foxy.req.lockkeys`, and a card's lifted limit and change due are put right at its next tap. Each comes into the
     * file with the leftovers' round, whole, and the page joins it to what the file holds (09-bring-in.js): a name the
     * file has already keeps the file's. */
    static let tillPasses = "foxy.till.passes"
    /* And the Ecash ID's own rows: when this phone's ID came into use (`foxy.cid.shown`, without which it listens for no
     * payment to it), its several IDs (`foxy.cid.ids`, every index below `next` listened to, and their names) and the ANY
     * WALLET codes it showed (`foxy.cid.any`). A file started without them stopped listening for IDs a contact still pays
     * (red team 2026-11-22, EID-S7.2). */
    static let carried: Set<String> = Set<String>([tillPasses, "foxy.req.lockkeys", "foxy.flashcard.lifted", "foxy.flashcard.due", "foxy.cid.recover"])
        .union(carriedCid).union(carriedSince2).union(carriedSince3)
    static let carriedCid: Set<String> = ["foxy.cid.shown", "foxy.cid.ids", "foxy.cid.any"]
    /* Carried since the carry's second version (`carriedVersion`, red team 2026-11-22): the cards this phone set up
     * (`foxy.flashcard.cards`: each card's refund key and index and its pieces by nonce, the only record a lost card's
     * money is taken back by, and without which the phone no longer owns its cards), what it put on each
     * (`foxy.flashcard.loaded`) and each card as last read (`foxy.flashcard.seen`), STR-C4; and the keeper's notes of sale
     * keys (`foxy.till.sales`, STR-H13), which hold no piece and no private key but are what spends a sale delivered and
     * not yet swapped in; and the pieces set aside (`foxy.cashu.quarantine`, BKP-H3: dollars and sats the mint called
     * spent that a restore cannot rebuild, kept for PUT IT BACK against a mint that was wrong). That one stays never
     * money: every piece in it was called spent, and Build 26 keeps them for ever, so as money it would stop every launch
     * of a phone that ever set one aside. The page joins a card's rows card by card and piece by piece, the file's own
     * kept (09-bring-in.js). */
    static let carriedSince2: Set<String> = ["foxy.flashcard.cards", "foxy.flashcard.loaded", "foxy.flashcard.seen", "foxy.till.sales",
                                             "foxy.cashu.quarantine"]
    /* Carried since the carry's third version (build 3): the two kinds of row that stopped every launch for weeks while
     * they could still be money, and which no mint can be asked about: an on-chain payout the mint said PAID that still names
     * its change's outputs, and a card's swap row with the card's own change (blinded outputs the mint signs for the card)
     * and no signature awaited. Each is carried whole, while one of its rows is such a row (`kept`), and the page joins them
     * by their quote or id (09-bring-in.js): a row the file has already keeps the file's, and the old one is kept aside.
     * And (red team 2026-11-22, STR-H12, POS-H13) the shops this phone collected for and a collection left part done
     * (`foxy.shops`, `foxy.shop.runs`: the one record of what each collaborator was still owed); the sale keys a cashier
     * put in requests (`foxy.till.issued`, no private key: without it a payment locked to one after its request closed is
     * no longer taken at the till); and the tips still to pass on to Ecash IDs and the shares too small to send yet
     * (`foxy.till.tips.jobs`, `foxy.till.tips.carry`: the money is in the keeper's balance, these say who it is owed to).
     * None of these five holds a piece. */
    static let carriedSince3: Set<String> = ["foxy.cashu.onchain.out", "foxy.flashcard.swaps",
                                             "foxy.shops", "foxy.shop.runs", "foxy.till.issued", "foxy.till.tips.jobs",
                                             "foxy.till.tips.carry"]
    /// A cashier code's sales are listened for this long past its end (08d-till.js, TILL_LISTEN_AFTER_MS).
    static let tillListenAfter: TimeInterval = 7 * 86400

    /* Whether a value that is not money by the record is still kept for the new file (`WebStore.sort`'s `light`): one of
     * the `carried` rows with something in it (a cashier code only while its sales are still listened for); or an
     * invoice whose own record says it ran out, which its mint can be asked about. The wallet drops an invoice once its
     * mint says it was collected or ran out unpaid, so a record still there is one no mint has settled: it may have been
     * paid before it ran out and never collected. */
    static func kept(name: String, value: String, now: Date) -> Bool {
        guard let parsed = json(value) else { return false }
        switch name {
        case quotes, quotesOld:
            return ((parsed as? [Any]) ?? []).contains { quoteAsk($0) != nil }
        case tillPasses:
            let s = now.timeIntervalSince1970
            return ((parsed as? [Any]) ?? []).contains { e in
                guard let r = e as? [String: Any] else { return false }
                return WebStore.number(r["exp"]) + tillListenAfter > s
            }
        case "foxy.cashu.onchain.out":
            // a payout PAID whose change's outputs are still on it
            return ((parsed as? [Any]) ?? []).contains { e in
                guard let r = e as? [String: Any] else { return false }
                return (r["state"] as? String)?.uppercased() == "PAID" && WebStore.holds(r["outputs"])
            }
        case "foxy.flashcard.swaps":
            // a card's swap row with the card's own change
            return ((parsed as? [Any]) ?? []).contains { e in
                guard let r = e as? [String: Any] else { return false }
                return WebStore.present(r["change"])
            }
        default:
            return carried.contains(name) && !WebStore.blank(parsed)
        }
    }

    // MARK: Which can be asked

    /// Whether a money-like value of one of the four keys can be put to its mints in full.
    static func checkable(name: String, value: String, now: Date) -> Bool {
        guard keys.contains(name), let parsed = json(value) else { return false }
        switch name {
        case outtoken:
            guard var o = parsed as? [String: Any], let t = o["token"] as? String, tokens(t) != nil else { return false }
            o["token"] = nil
            return !WebStore.holdsPiece(o, depth: 0)
        case quotes, quotesOld:
            guard let list = parsed as? [Any] else { return false }
            let ms = now.timeIntervalSince1970 * 1000
            return list.allSatisfy { !WebStore.quoteMayBeMoney($0, nowMs: ms) || quoteAsk($0) != nil }
        case txmeta:
            guard let notes = parsed as? [String: Any] else { return false }
            return notes.values.allSatisfy { n in
                guard let m = n as? [String: Any], let t = m["token"] as? String, !t.isEmpty else { return true }
                return tokens(t) != nil
            }
        default:
            return false
        }
    }

    /// A question named with no amount, where none can be read: never offered to be left (StoreLaunch).
    static func plain(_ a: Ask) -> String {
        switch a {
        case .token: return "a token you sent, of an amount Foxy can't read"
        case .quote: return "an invoice, of an amount Foxy can't read"
        }
    }

    /// An amount as a person reads it: "1 sat", "8 sats", "1 cent", "25 cents", or the number and its unit.
    static func amountWords(_ n: Int, _ unit: String) -> String {
        let f = NumberFormatter()
        f.numberStyle = .decimal
        f.locale = Locale(identifier: "en_US")
        let num = f.string(from: NSNumber(value: n)) ?? String(n)
        switch unit {
        case "sat": return n == 1 ? "1 sat" : num + " sats"
        case "usd": return n == 1 ? "1 cent" : num + " cents"
        default: return num + " " + unit
        }
    }

    /// A mint's address as the wallet asks it: http or https with a host, and no trailing slash.
    static func mintAddress(_ v: Any?) -> String? {
        guard let s = v as? String, let u = URL(string: s), let scheme = u.scheme?.lowercased(),
              scheme == "https" || scheme == "http", let host = u.host, !host.isEmpty else { return nil }
        var out = s
        while out.hasSuffix("/") { out.removeLast() }
        return out
    }

    /// The question for one invoice: its mint and its id. nil for a record that names no mint or no id, or that holds a
    /// piece, which no invoice's record does.
    static func quoteAsk(_ e: Any) -> Ask? {
        guard let q = e as? [String: Any], let id = q["quote"] as? String, !id.isEmpty, id.count <= 256,
              let mint = mintAddress(q["mint"]), !WebStore.holdsPiece(q, depth: 0) else { return nil }
        return .quote(mint: mint, id: id)
    }

    // MARK: A token's pieces

    struct TokenPart: Equatable {
        var mint: String
        var secrets: [String]
    }

    /// The mint and the pieces' secrets of each part of a token (cashuA, cashuB), or nil for anything this cannot read
    /// whole: a token with no mint, no piece, or a piece with no secret.
    static func tokens(_ text: String) -> [TokenPart]? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.count <= 1_000_000 else { return nil }
        let parts: [TokenPart]
        if t.hasPrefix("cashuA") {
            guard let d = base64url(String(t.dropFirst(6))), let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any],
                  let list = o["token"] as? [Any], !list.isEmpty else { return nil }
            var out: [TokenPart] = []
            for e in list {
                guard let m = e as? [String: Any], let mint = mintAddress(m["mint"]), let proofs = m["proofs"] as? [Any], !proofs.isEmpty else { return nil }
                var secrets: [String] = []
                for p in proofs {
                    guard let po = p as? [String: Any], let s = po["secret"] as? String, !s.isEmpty else { return nil }
                    secrets.append(s)
                }
                out.append(TokenPart(mint: mint, secrets: secrets))
            }
            parts = out
        } else if t.hasPrefix("cashuB") {
            guard let d = base64url(String(t.dropFirst(6))) else { return nil }
            var r = CBOR(Array(d))
            guard let o = r.read() as? [String: Any], r.atEnd,
                  let mint = mintAddress(o["m"]), let list = o["t"] as? [Any], !list.isEmpty else { return nil }
            var secrets: [String] = []
            for e in list {
                guard let k = e as? [String: Any], let proofs = k["p"] as? [Any], !proofs.isEmpty else { return nil }
                for p in proofs {
                    guard let po = p as? [String: Any], let s = po["s"] as? String, !s.isEmpty else { return nil }
                    secrets.append(s)
                }
            }
            parts = [TokenPart(mint: mint, secrets: secrets)]
        } else {
            return nil
        }
        return parts
    }

    /// What a token is for and its unit ("sat" unless it names another): every piece's amount, each a whole number;
    /// nil for a token this cannot read whole, or one past 2^53.
    static func tokenAmount(_ text: String) -> (amount: Int, unit: String)? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.count <= 1_000_000, tokens(t) != nil else { return nil }
        let most = 1 << 53
        var sum = 0
        func add(_ v: Any?) -> Bool {
            guard let a = WebStore.LetGo.whole(v, most: most) else { return false }
            sum += a
            return sum <= most
        }
        if t.hasPrefix("cashuA") {
            guard let d = base64url(String(t.dropFirst(6))), let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any],
                  let list = o["token"] as? [[String: Any]] else { return nil }
            for e in list { for p in (e["proofs"] as? [[String: Any]]) ?? [] { guard add(p["amount"]) else { return nil } } }
            return (sum, (o["unit"] as? String) ?? "sat")
        }
        guard let d = base64url(String(t.dropFirst(6))) else { return nil }
        var r = CBOR(Array(d))
        guard let o = r.read() as? [String: Any], let list = o["t"] as? [[String: Any]] else { return nil }
        for k in list { for p in (k["p"] as? [[String: Any]]) ?? [] { guard add(p["a"]) else { return nil } } }
        return (sum, (o["u"] as? String) ?? "sat")
    }

    static func base64url(_ s: String) -> Data? {
        var b = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        b = b.replacingOccurrences(of: "=", with: "")
        guard b.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "+" || $0 == "/") }) else { return nil }
        while b.count % 4 != 0 { b.append("=") }
        return Data(base64Encoded: b)
    }

    /// Just enough CBOR (RFC 8949) for a cashuB token: whole numbers, byte and text strings, lists, maps with text keys,
    /// tags (read through), true, false, null and floats. Anything else, or anything cut short, reads as nil.
    struct CBOR {
        let b: [UInt8]
        var i = 0
        init(_ bytes: [UInt8]) { b = bytes }
        var atEnd: Bool { i == b.count }

        private mutating func byte() -> UInt8? {
            guard i < b.count else { return nil }
            defer { i += 1 }
            return b[i]
        }

        private mutating func argument(_ info: UInt8) -> UInt64? {
            switch info {
            case 0..<24: return UInt64(info)
            case 24, 25, 26, 27:
                let n = 1 << Int(info - 24)
                guard i + n <= b.count else { return nil }
                var v: UInt64 = 0
                for k in 0..<n { v = v << 8 | UInt64(b[i + k]) }
                i += n
                return v
            default: return nil
            }
        }

        mutating func read(depth: Int = 0) -> Any? {
            guard depth < 32, let first = byte() else { return nil }
            let major = first >> 5, info = first & 0x1f
            if major == 7 {
                switch info {
                case 20: return false
                case 21: return true
                case 22, 23: return NSNull()
                case 25, 26, 27:
                    let n = 1 << Int(info - 24)
                    guard i + n <= b.count else { return nil }
                    i += n
                    return 0.0
                default: return nil
                }
            }
            guard let arg = argument(info) else { return nil }
            switch major {
            case 0: return arg
            case 1: return -1 - Int64(clamping: arg)
            case 2, 3:
                guard arg <= UInt64(b.count - i) else { return nil }
                let bytes = Array(b[i..<(i + Int(arg))])
                i += Int(arg)
                if major == 2 { return Data(bytes) }
                return String(bytes: bytes, encoding: .utf8)
            case 4:
                guard arg <= UInt64(b.count - i) else { return nil }
                var out: [Any] = []
                for _ in 0..<arg { guard let v = read(depth: depth + 1) else { return nil }; out.append(v) }
                return out
            case 5:
                guard arg <= UInt64(b.count - i) else { return nil }
                var out: [String: Any] = [:]
                for _ in 0..<arg {
                    guard let k = read(depth: depth + 1) as? String, let v = read(depth: depth + 1) else { return nil }
                    out[k] = v
                }
                return out
            case 6:
                return read(depth: depth + 1)
            default:
                return nil
            }
        }
    }

    // MARK: The questions

    /// One question to a mint: whether a token's pieces are spent (by their secrets), or what became of an invoice.
    enum Ask: Hashable {
        case token(mint: String, secrets: [String])
        case quote(mint: String, id: String)

        var mint: String {
            switch self {
            case .token(let m, _), .quote(let m, _): return m
            }
        }
    }

    enum Verdict: Equatable {
        /// Spent, claimed, or an invoice that ran out unpaid: left where it is.
        case done
        /// Still money: brought into the file.
        case live
    }

    // MARK: What an answer says

    /// A token's pieces: every one must have a state the mint names (NUT-07). All spent: done with. Any unspent or
    /// pending: live. nil: not clear.
    static func tokenVerdict(ys: [String], states: [String: String]) -> Verdict? {
        guard !ys.isEmpty else { return nil }
        var allSpent = true
        for y in ys {
            switch states[y.lowercased()] {
            case "SPENT"?: continue
            case "UNSPENT"?, "PENDING"?: allSpent = false
            default: return nil
            }
        }
        return allSpent ? .done : .live
    }

    /// What the old stores' records of one invoice say: whether a claim of it was under way (`outputs`), and the latest
    /// expiry any of them names (seconds).
    struct QuoteFacts: Equatable {
        var outputs = false
        var expiry: Double = 0
    }

    static func quoteFacts(_ stores: [Store], _ a: Ask) -> QuoteFacts {
        var f = QuoteFacts()
        guard case .quote = a else { return f }
        for s in stores {
            for key in [quotes, quotesOld] {
                for e in (s.value(key).flatMap(json) as? [Any]) ?? [] where quoteAsk(e) == a {
                    guard let q = e as? [String: Any] else { continue }
                    if q["outputs"] != nil || WebStore.nonEmptyList(q["tillLocked"]) { f.outputs = true }
                    f.expiry = max(f.expiry, WebStore.number(q["expiry"]))
                }
            }
        }
        return f
    }

    /* An invoice's state (NUT-04, or `paid` and `issued` from a mint before it): ISSUED is done with, unless a claim of it
     * was under way, whose answer may never have come (the wallet then rebuilds what was issued from the record); PAID is
     * live; UNPAID is done with once it ran out, five minutes past its expiry (the mint's word now, or the record's), and
     * live while it can still be paid. nil: not clear. */
    static func quoteVerdict(_ o: [String: Any], facts: QuoteFacts, now: Date) -> Verdict? {
        var state = (o["state"] as? String)?.uppercased()
        if state == nil, let paid = o["paid"] as? Bool {
            state = paid ? ((o["issued"] as? Bool) == true ? "ISSUED" : "PAID") : "UNPAID"
        }
        switch state {
        case "ISSUED"?:
            return facts.outputs ? .live : .done
        case "PAID"?:
            return .live
        case "UNPAID"?:
            let said = WebStore.number(o["expiry"])
            let expiry = said > 0 ? said : facts.expiry
            return expiry > 0 && expiry + expiryGrace < now.timeIntervalSince1970 ? .done : .live
        default:
            return nil
        }
    }

    // MARK: One old store

    /// An old store holding leftovers: its rows as a bring-in round names them, and its print.
    struct Store: Equatable {
        /// Each row of the wallet's, under the wallet's name, sorted by the key's UTF-8 bytes (docs/STORAGE.md, "Bringing
        /// an old store in": no empty value, nothing of the store's own, no words, nothing that says nothing of money).
        var rows: [[String]]
        /// The first 16 bytes of SHA-256 over every row, as hex: the same old store gives the same print at every launch.
        var print: String

        static let skipped: Set<String> = [
            "foxy.schema", "foxy.seed.v1", "foxy.seed.v1.toPhone", "foxy.counter.v1.sentToPhone", "foxy.price.last",
            "foxy.price.line", "foxy.intro.seen", "foxy.intro.day", "foxy.mint.health",
        ]

        init(items: [[String]]) {
            var byName: [String: (value: String, ours: Bool)] = [:]
            for pair in items where pair.count == 2 {
                let ours = pair[0].hasPrefix("foxy.")
                guard let name = WebStore.walletName(pair[0]), !name.hasPrefix("foxy.store."), !Self.skipped.contains(name),
                      !WebStore.emptyValues.contains(pair[1]) else { continue }
                // a `foxy.` row over the `flash.` one an older build left under the same name
                if let had = byName[name], had.ours, !ours { continue }
                byName[name] = (pair[1], ours)
            }
            rows = byName.keys.sorted { Array($0.utf8).lexicographicallyPrecedes(Array($1.utf8)) }.map { [$0, byName[$0]!.value] }
            print = Self.print(rows)
        }

        static func print(_ rows: [[String]]) -> String {
            var h = SHA256()
            func add(_ s: String) {
                let bytes = Array(s.utf8)
                var len = UInt64(bytes.count).bigEndian
                withUnsafeBytes(of: &len) { h.update(bufferPointer: $0) }
                h.update(data: [0])
                h.update(data: bytes)
            }
            for r in rows { add(r[0]); add(r[1]) }
            return Data(h.finalize().prefix(16)).map { String(format: "%02x", $0) }.joined()
        }

        func value(_ name: String) -> String? { rows.first { $0[0] == name }?[1] }

        /// Whether a row of `names` here is one a round carries (`round`): something in it, and no money.
        func carries(_ names: Set<String>, now: Date) -> Bool {
            rows.contains { names.contains($0[0]) && carried.contains($0[0]) && !WebStore.moneyLike(name: $0[0], value: $0[1], now: now)
                && kept(name: $0[0], value: $0[1], now: now) }
        }

        /// What one question is about, in words for the stop: "a token you sent for 8 sats", "an invoice for 10 sats"
        /// (nil when this store holds nothing it asks about, or no amount can be read: `plain` names it then).
        func described(_ a: Ask) -> String? {
            switch a {
            case .token:
                var texts: [String] = []
                if let t = (value(outtoken).flatMap(json) as? [String: Any])?["token"] as? String { texts.append(t) }
                for (_, n) in (value(txmeta).flatMap(json) as? [String: Any]) ?? [:] {
                    if let t = (n as? [String: Any])?["token"] as? String { texts.append(t) }
                }
                for t in texts where (Leftovers.tokens(t) ?? []).contains(where: { Ask.token(mint: $0.mint, secrets: $0.secrets) == a }) {
                    guard let got = Leftovers.tokenAmount(t) else { return nil }
                    return "a token you sent for " + Leftovers.amountWords(got.amount, got.unit)
                }
                return nil
            case .quote:
                for key in [quotes, quotesOld] {
                    for e in (value(key).flatMap(json) as? [Any]) ?? [] where quoteAsk(e) == a {
                        let q = e as? [String: Any] ?? [:]
                        guard let n = WebStore.LetGo.whole(q["amount"], most: 1 << 53) else { return nil }
                        return "an invoice for " + Leftovers.amountWords(n, (q["unit"] as? String) ?? "sat")
                    }
                }
                return nil
            }
        }

        /* Every question this store's leftovers need, each once, in a fixed order (`needed`); and the invoices whose own
         * record says they ran out (`extra`). Those are not money by the record, so an answer that is not clear leaves
         * them as before; but an invoice paid before it ran out and never collected is still money at its mint, and its
         * mint is being asked about this store anyway. */
        func asks(now: Date) -> (needed: [Ask], extra: [Ask]) {
            var out: [Ask] = []
            var extra: [Ask] = []
            func add(_ a: Ask) { if !out.contains(a) { out.append(a) } }
            func addToken(_ t: String) { (Leftovers.tokens(t) ?? []).forEach { add(.token(mint: $0.mint, secrets: $0.secrets)) } }
            let ms = now.timeIntervalSince1970 * 1000
            for r in rows where WebStore.moneyLike(name: r[0], value: r[1], now: now) {
                guard let parsed = json(r[1]) else { continue }
                switch r[0] {
                case outtoken:
                    if let t = (parsed as? [String: Any])?["token"] as? String { addToken(t) }
                case quotes, quotesOld:
                    for e in (parsed as? [Any]) ?? [] where WebStore.quoteMayBeMoney(e, nowMs: ms) {
                        if let a = quoteAsk(e) { add(a) }
                    }
                case txmeta:
                    for n in ((parsed as? [String: Any]) ?? [:]).keys.sorted() {
                        if let t = ((parsed as? [String: Any])?[n] as? [String: Any])?["token"] as? String, !t.isEmpty { addToken(t) }
                    }
                default:
                    break
                }
            }
            for key in [quotes, quotesOld] {
                for e in (value(key).flatMap(json) as? [Any]) ?? [] where !WebStore.quoteMayBeMoney(e, nowMs: ms) {
                    if let a = quoteAsk(e), !out.contains(a), !extra.contains(a) { extra.append(a) }
                }
            }
            return (out, extra)
        }

        /* The round this store brings into the file, given what its mints said: only what is live, each record as the
         * store wrote it. The last token when its token is live; the invoices that are live; the notes
         * whose token is live; and the history entries of those tokens, so each is reached from its entry (RECLAIM).
         * nil when nothing is live. `at`: seconds. */
        func round(verdicts: [Ask: Verdict], now: Date, at: Int, carried withCarried: Set<String> = Leftovers.carried) -> String? {
            let ms = now.timeIntervalSince1970 * 1000
            func tokenLive(_ t: String) -> Bool {
                (Leftovers.tokens(t) ?? []).contains { verdicts[.token(mint: $0.mint, secrets: $0.secrets)] == .live }
            }
            var items: [[String]] = []
            var hashes = Set<String>()
            for r in rows {
                let name = r[0], value = r[1]
                switch name {
                case outtoken:
                    guard WebStore.moneyLike(name: name, value: value, now: now),
                          let o = json(value) as? [String: Any], let t = o["token"] as? String, tokenLive(t) else { continue }
                    items.append(r)
                    if let h = o["hash"] as? String, !h.isEmpty { hashes.insert(h) }
                case quotes, quotesOld:
                    guard let texts = WebStore.recordTexts(value) else { continue }
                    let kept = texts.filter { text in
                        guard let e = json(text), let a = quoteAsk(e) else { return false }
                        return verdicts[a] == .live
                    }
                    if !kept.isEmpty { items.append([name, kept.count == texts.count ? value : "[" + kept.joined(separator: ",") + "]"]) }
                case txmeta:
                    guard let entries = splitMap(value) else { continue }
                    let kept = entries.filter { e in
                        guard let m = json(e.value) as? [String: Any], let t = m["token"] as? String, !t.isEmpty else { return false }
                        return tokenLive(t)
                    }
                    kept.forEach { hashes.insert($0.key) }
                    if !kept.isEmpty {
                        items.append([name, kept.count == entries.count ? value : "{" + kept.map { $0.keyText + ":" + $0.value }.joined(separator: ",") + "}"])
                    }
                default:
                    // a row the file is given whole, whatever the mints said (`carried`), when nothing in it is money
                    if withCarried.contains(name), carried.contains(name), !WebStore.moneyLike(name: name, value: value, now: now), kept(name: name, value: value, now: now) {
                        items.append(r)
                    }
                }
            }
            guard !items.isEmpty else { return nil }
            if !hashes.isEmpty, let logText = value(log), let texts = WebStore.recordTexts(logText) {
                let kept = texts.filter { ((json($0) as? [String: Any])?["hash"] as? String).map(hashes.contains) ?? false }
                if !kept.isEmpty { items.append([log, "[" + kept.joined(separator: ",") + "]"]) }
            }
            items.sort { Array($0[0].utf8).lexicographicallyPrecedes(Array($1[0].utf8)) }
            let list = items.map { "[" + StoreScript.jsonString($0[0] as NSString) + "," + StoreScript.jsonString($0[1] as NSString) + "]" }
            return "{\"fp\":\"\(print)\",\"at\":\(at),\"items\":[" + list.joined(separator: ",") + "]}"
        }
    }

    /// A JSON map cut at its top-level commas: each entry's name (read), its name as written, and its value as written;
    /// nil for anything that is not a map this can cut.
    static func splitMap(_ value: String) -> [(key: String, keyText: String, value: String)]? {
        let t = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.hasPrefix("{"), t.hasSuffix("}") else { return nil }
        let inner = "[" + String(t.dropFirst().dropLast()) + "]"
        // a map's entries cut as a list's would be: `"name":value`, each split at its first top-level colon
        guard let parts = WebStore.splitList(inner) else { return nil }
        var out: [(String, String, String)] = []
        for p in parts {
            let u = Array(p.utf16)
            var i = 0, quoted = false
            guard u.first == 0x22 else { return nil }
            i = 1
            while i < u.count {
                if u[i] == 0x5C { i += 2; continue }
                if u[i] == 0x22 { quoted = true; break }
                i += 1
            }
            guard quoted else { return nil }
            let keyText = String(decoding: u[0...i], as: UTF16.self)
            var j = i + 1
            while j < u.count, [0x20, 0x0A, 0x0D, 0x09].contains(u[j]) { j += 1 }
            guard j < u.count, u[j] == 0x3A else { return nil }
            let rest = String(decoding: u[(j + 1)...], as: UTF16.self).trimmingCharacters(in: .whitespacesAndNewlines)
            guard let key = json(keyText) as? String, json(rest) != nil else { return nil }
            out.append((key, keyText, rest))
        }
        // the cut must give the map back whole
        guard let whole = json(t) as? [String: Any], whole.count == out.count else { return nil }
        return out
    }

    /// A round of the on-chain address records the old stores hold (`WebStore.carryOnchain`), for a file that is the
    /// wallet already and was not given them: an address made on a trip back to the previous version, whose key is in
    /// that record alone. The page joins each record by its quote, and a quote the file has already keeps the file's.
    static func onchainRound(_ values: [String], at: Int) -> String? {
        guard let c = WebStore.carryOnchain(values) else { return nil }
        let fp = Store.print([[WebStore.onchainKey, c.value]])
        return "{\"fp\":\"\(fp)\",\"at\":\(at),\"items\":[[" + StoreScript.jsonString(WebStore.onchainKey as NSString) + ","
            + StoreScript.jsonString(c.value as NSString) + "]]}"
    }

    /// The bring-in record with `rounds` after the rounds a record already in the file holds, as they were; nil when
    /// that record is not one this side wrote (it is then left, and nothing is added).
    static func record(adding rounds: [String], to existing: String?) -> String? {
        guard !rounds.isEmpty else { return existing }
        guard let existing, !existing.isEmpty else { return "{\"rounds\":[" + rounds.joined(separator: ",") + "]}" }
        let head = "{\"rounds\":[", tail = "]}"
        guard existing.hasPrefix(head), existing.hasSuffix(tail), json(existing) is [String: Any] else { return nil }
        let inner = String(existing.dropFirst(head.count).dropLast(tail.count))
        return head + (inner.isEmpty ? "" : inner + ",") + rounds.joined(separator: ",") + tail
    }
}

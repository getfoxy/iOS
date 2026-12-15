import UIKit

/* The seed out of the page (SEED-HANDLING.md). The words stay on the phone:
 * native makes them, shows them, takes typed ones for a restore and writes
 * them. Native also owns the NUT-13 counters, and hands the page secrets only
 * for ranges it has reserved, or for a restore inside NUT-13's scan window.
 *
 * Since stage 4 this is the only path, in Debug and Release builds alike: the
 * page's old word actions (seedRead, seedWrite, seedDelete) are gone from the
 * action table, and there is no switch. Replies are JSON text; errors are
 * plain strings. */

extension FoxyBridge {
    /// The seed actions. Every one answers in every build.
    static let nativeSeedActions: Set<String> = [
        "seedStatus", "seedCreate", "seedMigrate",
        "countersImport", "counterReserve", "counterReserveAt", "counterAdvance", "counterSnapshot",
        "restoreSecrets",
        "p2pkReserve", "p2pkPubkeys", "p2pkKey",
        "cardOwnerKey", "cardOwnerSign", "cardOwnerC",
        "cashuIdPublic", "cashuIdSign", "cashuIdTag", "cashuIdEphemeral", "cashuIdSignUnblinded",
        "seedShow", "seedEnter", "seedAdopt", "seedCandidateForget", "seedWipe",
        "seedProtection", "seedProtect",
    ]

    /// Keychain reads, the counter file and derivation, one request at a time.
    /// A seed replaced or wiped, and its counters set aside, is never interleaved
    /// with a reservation; and a second request waits for the first one's Face ID
    /// and then finds the seed it kept, rather than asking again.
    static let seedQueue = DispatchQueue(label: "io.getfoxi.foxy.nativeSeed", qos: .userInitiated)

    /// The most counters one request derives.
    static let largestSecretsBatch = 1000

    /// A JavaScript number that is a whole number JavaScript holds exactly. Not
    /// a boolean, which WebKit also hands over as an NSNumber, and not a string.
    static func exactInteger(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        let double = number.doubleValue
        guard double.isFinite, double.rounded(.towardZero) == double,
              abs(double) <= 9_007_199_254_740_991 else { return nil }
        return Int(exactly: double)
    }

    // MARK: Input checks, before anything is read (FoxyTests/NativeSeedTests.swift)

    enum NativeCheck<Value: Equatable>: Equatable {
        case ok(Value)
        case refuse(String)
    }

    // The request types, replies and errors live in SeedActions
    // (Foxy/Keychain/SeedActions.swift), where tools/nativetests reaches them.
    typealias CounterRequest = SeedActions.CounterRequest
    typealias RestoreRequest = SeedActions.RestoreRequest
    typealias AdvanceRequest = SeedActions.AdvanceRequest
    typealias P2PKRange = SeedActions.P2PKRange
    typealias Refusal = SeedActions.Refusal
    typealias MigrateOutcome = SeedMigrationWindow.Outcome

    /// The most keysets one countersImport carries: no more than the counter file holds.
    static let mostImportedKeysets = CounterRules.mostKeysets

    /// A hex keyset id, 00 and 16 characters or 01 and 66, lowercased.
    static func keyset(_ value: Any?) -> (id: String, version: UInt8)? {
        guard let id = value as? String, let version = NUT13.keysetVersion(id) else { return nil }
        return (id.lowercased(), version)
    }

    /// A counter from the page: a whole number from 0 to 2^53 − 1.
    static func counterValue(_ value: Any?) -> UInt64? {
        guard let n = exactInteger(value), n >= 0 else { return nil }
        return UInt64(n)
    }

    /// counterReserve {keysetId, count}: count 0 (a peek) to 1000.
    static func counterReserveCheck(_ body: [String: Any]) -> NativeCheck<CounterRequest> {
        guard let k = keyset(body["keysetId"]),
              let count = exactInteger(body["count"]), (0...largestSecretsBatch).contains(count) else {
            return .refuse("bad request")
        }
        return .ok(CounterRequest(keysetId: k.id, version: k.version, start: 0, count: count))
    }

    /// counterReserveAt and restoreSecrets' range {keysetId, start, count}: count
    /// 1 to 1000, and every counter in it one the keyset's version has, the last
    /// as well as the first. A 00 keyset's counter is a hardened index below
    /// 2^31; a 01 keyset's stops at 2^53 − 1, where cashu-ts stops.
    static func counterRangeCheck(_ body: [String: Any]) -> NativeCheck<CounterRequest> {
        guard let k = keyset(body["keysetId"]),
              let start = counterValue(body["start"]),
              let count = exactInteger(body["count"]), (1...largestSecretsBatch).contains(count),
              NUT13.countersFit(version: k.version, start: start, count: count) else {
            return .refuse("bad request")
        }
        return .ok(CounterRequest(keysetId: k.id, version: k.version, start: start, count: count))
    }

    static func counterReserveAtCheck(_ body: [String: Any]) -> NativeCheck<CounterRequest> {
        counterRangeCheck(body)
    }

    /// restoreSecrets {keysetId, start, count, candidate?}. A candidate of null
    /// is no candidate: the saved seed, under the stricter window.
    static func restoreSecretsCheck(_ body: [String: Any]) -> NativeCheck<RestoreRequest> {
        let range: CounterRequest
        switch counterRangeCheck(body) {
        case .refuse(let why): return .refuse(why)
        case .ok(let asked): range = asked
        }
        switch body["candidate"] {
        case nil, is NSNull:
            return .ok(RestoreRequest(range: range, candidate: nil))
        case let candidate as String where !candidate.isEmpty && candidate.utf8.count <= 64:
            return .ok(RestoreRequest(range: range, candidate: candidate))
        default:
            return .refuse("bad request")
        }
    }

    /// counterAdvance {keysetId, next}.
    static func counterAdvanceCheck(_ body: [String: Any]) -> NativeCheck<AdvanceRequest> {
        guard let k = keyset(body["keysetId"]), let next = counterValue(body["next"]) else { return .refuse("bad request") }
        return .ok(AdvanceRequest(keysetId: k.id, next: next))
    }

    /// p2pkReserve {count}: 0 (a peek) to 64 lock keys.
    static func p2pkReserveCheck(_ body: [String: Any]) -> NativeCheck<Int> {
        guard let count = exactInteger(body["count"]), (0...P2PK.mostReserved).contains(count) else {
            return .refuse("bad request")
        }
        return .ok(count)
    }

    /// p2pkPubkeys {start, count}: count 1 to 300, every index a normal BIP-32
    /// child, and none past 20,000 — the last one as well as the first.
    static func p2pkPubkeysCheck(_ body: [String: Any]) -> NativeCheck<P2PKRange> {
        guard let start = counterValue(body["start"]),
              let count = exactInteger(body["count"]), (1...P2PK.mostScanned).contains(count),
              P2PK.scanFits(start: start, count: count) else {
            return .refuse("bad request")
        }
        return .ok(P2PKRange(start: start, count: count))
    }

    /// p2pkPubkeys {start, count, use: "quote"}: count 1 to 300, every index a normal BIP-32 child. No 20,000: the quote
    /// keys' index has none (CounterStore.p2pkQuoteReserve), and the page walks back from the newest it knows.
    static func p2pkQuotePubkeysCheck(_ body: [String: Any]) -> NativeCheck<P2PKRange> {
        guard let start = counterValue(body["start"]),
              let count = exactInteger(body["count"]), (1...P2PK.mostScanned).contains(count),
              P2PK.quoteScanFits(start: start, count: count) else {
            return .refuse("bad request")
        }
        return .ok(P2PKRange(start: start, count: count))
    }

    /// The optional `use` of a p2pk action: absent or "lock" for a lock key (NUT-13's path), "quote" for a mint quote's
    /// NUT-20 key (P2PK.Use). Anything else is refused, never read as a lock.
    static func p2pkUseCheck(_ body: [String: Any]) -> NativeCheck<P2PK.Use> {
        guard let value = body["use"], !(value is NSNull) else { return .ok(.lock) }
        switch value as? String {
        case "lock": return .ok(.lock)
        case "quote": return .ok(.quote)
        default: return .refuse("bad request")
        }
    }

    /// p2pkKey {index}: an index a normal BIP-32 child has. Whether this phone
    /// will answer for it is the window's question (SeedActions.p2pkKey), not
    /// this one's.
    static func p2pkKeyCheck(_ body: [String: Any]) -> NativeCheck<UInt64> {
        guard let index = counterValue(body["index"]), index <= P2PK.lastIndex else { return .refuse("bad request") }
        return .ok(index)
    }

    /// A compressed point as the page hands one over: 66 hex characters (either
    /// case) for 33 bytes starting 02 or 03. Whether it is on the curve is the
    /// seed's question, asked after.
    static func pointText(_ value: Any?) -> [UInt8]? {
        guard let text = value as? String, text.utf8.count == 66,
              let bytes = try? NUT13.bytes(hex: text.lowercased()), CashuID.isPoint(bytes) else { return nil }
        return bytes
    }

    /// cashuIdSign {pieces: [{secret, e}]}: 1 to 100 pieces, each a NUT-10 P2PK
    /// secret of at most 1,024 characters that does not ask for SIG_ALL, with the
    /// E it carried (`p2pk_e`) as a point. Whether each is locked to this ID's
    /// blinding by its E is the seed's question (CashuID.sign), asked after.
    static func cashuIdSignCheck(_ body: [String: Any]) -> NativeCheck<SeedActions.CashuIdSignRequest> {
        guard let list = body["pieces"] as? [Any], !list.isEmpty, list.count <= CashuID.mostSecrets else {
            return .refuse("bad request")
        }
        var pieces = [CashuID.Piece]()
        for item in list {
            guard let piece = item as? [String: Any], let secret = piece["secret"] as? String,
                  CashuID.lockOf(secret) != nil, let e = pointText(piece["e"]) else { return .refuse("bad request") }
            pieces.append(CashuID.Piece(secret: secret, e: e))
        }
        guard let index = cashuIdIndex(body["index"]) else { return .refuse("bad request") }
        return .ok(SeedActions.CashuIdSignRequest(pieces: pieces, index: index))
    }

    /// Which of this phone's IDs an Ecash ID action is about: a whole number below 2^31, and 0 when the page names none
    /// (every request made before there were several IDs). nil for anything else.
    static func cashuIdIndex(_ value: Any?) -> UInt32? {
        guard let value, !(value is NSNull) else { return 0 }
        guard let n = exactInteger(value), n >= 0, n < Int(CashuID.indexLimit) else { return nil }
        return UInt32(n)
    }

    /// cashuIdSignUnblinded {secrets}: 1 to 100 NUT-10 P2PK secrets of at most 1,024 characters that do not ask
    /// for SIG_ALL. Whether each is locked to this ID as it is is the seed's question (CashuID.signUnblinded).
    static func cashuIdSignUnblindedCheck(_ body: [String: Any]) -> NativeCheck<SeedActions.CashuIdSignUnblindedRequest> {
        guard let list = body["secrets"] as? [Any], !list.isEmpty, list.count <= CashuID.mostSecrets else {
            return .refuse("bad request")
        }
        var secrets = [String]()
        for item in list {
            guard let secret = item as? String, CashuID.lockOf(secret) != nil else { return .refuse("bad request") }
            secrets.append(secret)
        }
        guard let index = cashuIdIndex(body["index"]) else { return .refuse("bad request") }
        return .ok(SeedActions.CashuIdSignUnblindedRequest(secrets: secrets, index: index))
    }

    /// cashuIdTag {peer, e}: two points, the other wallet's ID and the E the tag is bound to.
    static func cashuIdTagCheck(_ body: [String: Any]) -> NativeCheck<SeedActions.CashuIdTagRequest> {
        guard let peer = pointText(body["peer"]), let e = pointText(body["e"]),
              let index = cashuIdIndex(body["index"]) else { return .refuse("bad request") }
        return .ok(SeedActions.CashuIdTagRequest(peer: peer, e: e, index: index))
    }

    /// cashuIdEphemeral {to, index, locktime}: the receiver's ID as a point (not `id`,
    /// which names the request itself), the
    /// payment's index below 2^32 and its locktime, a whole number of seconds.
    static func cashuIdEphemeralCheck(_ body: [String: Any]) -> NativeCheck<SeedActions.CashuIdEphemeralRequest> {
        guard let id = pointText(body["to"]),
              let index = exactInteger(body["index"]), index >= 0, index <= Int(UInt32.max),
              let locktime = exactInteger(body["locktime"]), locktime >= 0 else { return .refuse("bad request") }
        return .ok(SeedActions.CashuIdEphemeralRequest(id: id, index: UInt32(index), locktime: UInt64(locktime)))
    }

    /// cardOwnerKey {key}: a card's compressed public key, 66 hex characters (either
    /// case) for 33 bytes that start 02 or 03. Answers the bytes. Which card it is
    /// is not this check's question, and nothing is read until it has passed.
    static func cardOwnerKeyCheck(_ body: [String: Any]) -> NativeCheck<[UInt8]> {
        guard let key = CardOwner.key(from: body["key"]) else { return .refuse("bad request") }
        return .ok(key)
    }

    /// cardOwnerSign {key, label, nonce, value}: the key as above; the label exactly
    /// one of change-pin, set-limit, set-owner, set-card, load and reset; the nonce 32 hex
    /// characters; the value hex of the shape that label takes (empty for load and reset).
    /// CardOwner.signRequest holds the rules, so the Mac's tests run them.
    static func cardOwnerSignCheck(_ body: [String: Any]) -> NativeCheck<CardOwner.SignRequest> {
        guard let request = CardOwner.signRequest(body) else { return .refuse("bad request") }
        return .ok(request)
    }

    /// countersImport {counters: {id: n}}: every id a 00 or 01 hex keyset id and
    /// every value a safe integer, or the whole import is refused. Ids that differ
    /// only in case are one keyset, at the larger value.
    static func countersImportCheck(_ body: [String: Any]) -> NativeCheck<[String: UInt64]> {
        guard let given = body["counters"] as? [String: Any], given.count <= mostImportedKeysets else {
            return .refuse("bad request")
        }
        var out: [String: UInt64] = [:]
        for (id, value) in given {
            guard let k = keyset(id), let n = counterValue(value) else { return .refuse("bad request") }
            out[k.id] = max(out[k.id] ?? 0, n)
        }
        return .ok(out)
    }

    /// seedAdopt's {counters: {id: n}}: every id a 00 or 01 hex keyset id and every
    /// value a safe integer, or it is refused; then one per slot and the 256
    /// highest, so more ids than that never refuse the adoption (review N8).
    static let mostAdoptCountersRead = 4096
    static func seedAdoptCountersCheck(_ body: [String: Any]) -> NativeCheck<[String: UInt64]> {
        guard let given = body["counters"] as? [String: Any], given.count <= mostAdoptCountersRead else {
            return .refuse("bad request")
        }
        var out: [String: UInt64] = [:]
        for (id, value) in given {
            guard let k = keyset(id), let n = counterValue(value) else { return .refuse("bad request") }
            out[k.id] = max(out[k.id] ?? 0, n)
        }
        return .ok(RestoreWindow.countersBySlot(out, most: mostImportedKeysets))
    }

    /// seedAdopt and seedCandidateForget {candidate}.
    static func candidateCheck(_ body: [String: Any]) -> NativeCheck<String> {
        guard let candidate = body["candidate"] as? String, !candidate.isEmpty, candidate.utf8.count <= 64 else {
            return .refuse("bad request")
        }
        return .ok(candidate)
    }

    /// The longest words text seedMigrate reads: 24 of the longest words (eight
    /// letters) with their spaces is 215 bytes. Anything longer is not a seed.
    static let mostMigrateBytes = 1000

    /// seedMigrate {words}: a BIP-39 phrase, 12 to 24 words from the English
    /// list with a right checksum, as one string separated by spaces (as the
    /// page's seedWrite sent it) or as an array of words. Answers the phrase
    /// joined with single spaces, which is how the page wrote and saved words.
    static func seedMigrateCheck(_ body: [String: Any], wordlist: [String]) -> NativeCheck<String> {
        let words: [String]
        switch body["words"] {
        case let text as String where text.utf8.count <= mostMigrateBytes:
            // as the page stored them: spaces trimmed and collapsed by the split, capitals folded
            words = text.split(whereSeparator: { $0.isWhitespace }).map { $0.lowercased() }
        case let list as [Any] where list.count <= 24:
            guard let strings = list as? [String] else { return .refuse("bad request") }
            words = strings.map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
        default:
            return .refuse("bad request")
        }
        guard BIP39.isValid(words, wordlist: wordlist) else { return .refuse("bad request") }
        return .ok(words.joined(separator: " "))
    }

    // MARK: Replies

    static func json(_ object: [String: Any]) -> String {
        SeedActions.json(object)
    }

    static func countersReply(_ counters: [String: UInt64]) -> String {
        SeedActions.countersReply(counters)
    }

    static func problem(_ error: Error) -> String {
        SeedActions.problem(error)
    }

    /// seedMigrate's decision, for FoxyTests (SeedActions.decideMigration).
    static func migrate(_ phrase: String, windowOpen: Bool, saved: SeedVault.SecretsSeed,
                        write: (String) -> String?) -> MigrateOutcome {
        SeedActions.decideMigration(phrase, windowOpen: windowOpen, saved: saved, write: write)
    }

    static func migrateReply(_ outcome: MigrateOutcome) -> SeedReply {
        SeedActions.migrateReply(outcome)
    }

    /// Runs an action on seedQueue with the app's environment, and answers.
    private func onSeedQueue(id: String, _ action: @escaping (SeedEnvironment) -> SeedReply) {
        Self.seedQueue.async {
            let reply = action(.live)
            self.resolve(id: id, text: reply.text, error: reply.error)
        }
    }

    // MARK: Seed status and creation

    /// { quiet } → {"exists": true|false}. Quiet asks the keychain whether an
    /// item is there and nothing more; without it the seed is read, which is
    /// Face ID or the passcode.
    func handleSeedStatus(id: String, body: [String: Any]) {
        let quiet = body["quiet"] as? Bool ?? false
        onSeedQueue(id: id) { SeedActions.status($0, quiet: quiet) }
    }

    /// {} → {"mode": "device"|"none", "passcode": true|false}. Asks nothing.
    func handleSeedProtection(id: String, body: [String: Any]) {
        onSeedQueue(id: id) { SeedActions.protection($0) }
    }

    /// { mode } → {"mode": …}. The SECURE FOXY card's answer: what the person
    /// wants standing in front of the seed. Taking Face ID off reads the seed
    /// from behind it first, so iOS asks before the guard comes off.
    func handleSeedProtect(id: String, body: [String: Any]) {
        let mode = body["mode"] as? String ?? ""
        onSeedQueue(id: id) { SeedActions.setProtection($0, mode: mode) }
    }

    /// {} → {"created": true}, or "a seed already exists".
    func handleSeedCreate(id: String, body: [String: Any]) {
        guard beginSeedChange(id: id) else { return }
        Self.seedQueue.async {
            let made = SeedActions.create(.live)
            self.endSeedChange(id: id, text: made.text, error: made.error)
        }
    }

    // MARK: Moving words the page still holds

    /// {words} → {"migrated": true} | {"migrated": false, "same": true} |
    /// {"migrated": false, "different": true}, or "bad request".
    ///
    /// For an install that still holds words in the page's storage from before
    /// the keychain, or a seed the page made and never saved. The words are
    /// checked first in every case, never answered back, and not kept: they live
    /// in this request only. They are written only inside the one-time window
    /// (SeedMigrationWindow) and only where no seed is saved; outside it a saved
    /// seed is still compared, and with none saved the answer is "no migration
    /// here". The counters are left alone: the page's own counters come across
    /// with countersImport, and setting them aside here would lose them.
    ///
    /// A write asks first, as seedAdopt does: the Save alert, then Face ID or the
    /// passcode, asked by iOS. Only a write: a compare asks nothing. A page
    /// script in the window, on a phone with no seed saved yet, could otherwise
    /// make words it knew the wallet's seed and receive everything sent to it.
    func handleSeedMigrate(id: String, body: [String: Any]) {
        guard let wordlist = BIP39.english else {
            return resolve(id: id, text: nil, error: "the wordlist could not be checked")
        }
        let phrase: String
        switch Self.seedMigrateCheck(body, wordlist: wordlist) {
        case .refuse(let why): return resolve(id: id, text: nil, error: why)
        case .ok(let asked): phrase = asked
        }
        // one seed change at a time: nothing replaces or wipes the seed between the read and the write
        guard beginSeedChange(id: id) else { return }
        Self.seedQueue.async {
            // the window is read here, on seedQueue, where the answer that closes it is given
            let reply = SeedActions.migrate(phrase, env: .live) {
                guard self.confirmSeedChangeAndWait(
                    title: Self.migrateSeedTitle, message: Self.noPasscodeNote(Self.migrateSeedMessage, "saved"),
                    action: "Save") else { return false }
                // the device owner too, as for a replace: a yes in an alert is one tap from a lure
                return SeedVault.deviceOwnerApproves(reason: Self.migrateSeedReason)
            }
            self.endSeedChange(id: id, text: reply.text, error: reply.error)
        }
    }

    // MARK: Counters

    /// {counters: {id: n}} → {"counters": {...}}, per keyset the larger value;
    /// once per install, then "counters were already imported".
    func handleCountersImport(id: String, body: [String: Any]) {
        switch Self.countersImportCheck(body) {
        case .refuse(let why): resolve(id: id, text: nil, error: why)
        case .ok(let incoming): onSeedQueue(id: id) { SeedActions.countersImport(incoming, env: $0) }
        }
    }

    /// {} → {"counters": {...}}.
    func handleCounterSnapshot(id: String, body: [String: Any]) {
        onSeedQueue(id: id) { SeedActions.counterSnapshot($0) }
    }

    /// {keysetId, next} → {"keysetId", "next"}: the value now stored, never
    /// lower; "too far ahead" past CounterRules.advance.
    func handleCounterAdvance(id: String, body: [String: Any]) {
        switch Self.counterAdvanceCheck(body) {
        case .refuse(let why): resolve(id: id, text: nil, error: why)
        case .ok(let request): onSeedQueue(id: id) { SeedActions.counterAdvance(request, env: $0) }
        }
    }

    /// {keysetId, count} → {"keysetId", "start", "secrets", "blindingFactors"}
    /// for `next ..< next + count`, which is reserved first. Count 0 is a peek.
    func handleCounterReserve(id: String, body: [String: Any]) {
        switch Self.counterReserveCheck(body) {
        case .refuse(let why): resolve(id: id, text: nil, error: why)
        case .ok(let request): onSeedQueue(id: id) { SeedActions.counterReserve(request, env: $0) }
        }
    }

    /// {keysetId, start, count} → as counterReserve, for exactly that range; the
    /// counters below it are burnt. A start below next is "range already issued",
    /// and one more than 100 past it "too far ahead".
    func handleCounterReserveAt(id: String, body: [String: Any]) {
        switch Self.counterReserveAtCheck(body) {
        case .refuse(let why): resolve(id: id, text: nil, error: why)
        case .ok(let request): onSeedQueue(id: id) { SeedActions.counterReserveAt(request, env: $0) }
        }
    }

    // MARK: Restore

    /// {keysetId, start, count, candidate?} → as counterReserve, counters unchanged.
    /// The saved seed only inside RestoreWindow; a candidate's words from 0,
    /// contiguously, up to 20,000 per keyset.
    func handleRestoreSecrets(id: String, body: [String: Any]) {
        switch Self.restoreSecretsCheck(body) {
        case .refuse(let why): resolve(id: id, text: nil, error: why)
        case .ok(let request): onSeedQueue(id: id) { SeedActions.restoreSecrets(request, env: $0) }
        }
    }

    // MARK: The keys a payment request locks ecash to (P2PK.swift)

    /// {count} → {"start", "next", "pubkeys"} for `next ..< next + count`, which
    /// is reserved first. Count 0 is a peek. Public halves only.
    func handleP2PKReserve(id: String, body: [String: Any]) {
        guard case .ok(let use) = Self.p2pkUseCheck(body) else { resolve(id: id, text: nil, error: "bad request"); return }
        switch Self.p2pkReserveCheck(body) {
        case .refuse(let why): resolve(id: id, text: nil, error: why)
        case .ok(let count): onSeedQueue(id: id) { SeedActions.p2pkReserve(count: count, env: $0, use: use) }
        }
    }

    /// {start, count} → the same shape for exactly that range, moving nothing.
    /// The scan a restore uses to find which index a token in hand is locked to.
    func handleP2PKPubkeys(id: String, body: [String: Any]) {
        guard case .ok(let use) = Self.p2pkUseCheck(body) else { resolve(id: id, text: nil, error: "bad request"); return }
        switch use == .quote ? Self.p2pkQuotePubkeysCheck(body) : Self.p2pkPubkeysCheck(body) {
        case .refuse(let why): resolve(id: id, text: nil, error: why)
        case .ok(let range): onSeedQueue(id: id) { SeedActions.p2pkPubkeys(range, env: $0, use: use) }
        }
    }

    /// {index} → {"index", "privkey", "pubkey"}: one lock key's private half,
    /// inside 300 of the last index reserved or inside a range this session's
    /// scan served. "outside the lock-key window" otherwise.
    func handleP2PKKey(id: String, body: [String: Any]) {
        guard case .ok(let use) = Self.p2pkUseCheck(body) else { resolve(id: id, text: nil, error: "bad request"); return }
        switch Self.p2pkKeyCheck(body) {
        case .refuse(let why): resolve(id: id, text: nil, error: why)
        case .ok(let index): onSeedQueue(id: id) { SeedActions.p2pkKey(index: index, env: $0, use: use) }
        }
    }

    // MARK: The Ecash ID (CashuID.swift)

    /// {index} → {"id", "nostr", "sig", "recovery"}: ID `index`'s public key, its delivery key's, and the ID key's
    /// signature binding them (index 0 when none is named).
    func handleCashuIdPublic(id: String, body: [String: Any]) {
        guard let index = Self.cashuIdIndex(body["index"]) else { resolve(id: id, text: nil, error: "bad request"); return }
        onSeedQueue(id: id) { SeedActions.cashuIdPublic($0, index: index) }
    }

    /// {pieces} → {"sigs"}: each piece's one-time key's signature, for secrets
    /// locked to this ID's blinding by that piece's E alone. No key is answered.
    func handleCashuIdSign(id: String, body: [String: Any]) {
        switch Self.cashuIdSignCheck(body) {
        case .refuse(let why): resolve(id: id, text: nil, error: why)
        case .ok(let request): onSeedQueue(id: id) { SeedActions.cashuIdSign(pieces: request.pieces, index: request.index, env: $0) }
        }
    }

    /// {secrets} → {"sigs"}: the ID key's own signatures, over secrets locked to the ID unblinded, for the one
    /// delivery the receiver said TAKE IT ANYWAY to (CashuID.signUnblinded). No key is answered.
    func handleCashuIdSignUnblinded(id: String, body: [String: Any]) {
        switch Self.cashuIdSignUnblindedCheck(body) {
        case .refuse(let why): resolve(id: id, text: nil, error: why)
        case .ok(let request): onSeedQueue(id: id) { SeedActions.cashuIdSignUnblinded(secrets: request.secrets, index: request.index, env: $0) }
        }
    }

    /// {peer, e} → {"tag"}: the payer's name on a delivery, proved (CashuID.tag).
    func handleCashuIdTag(id: String, body: [String: Any]) {
        switch Self.cashuIdTagCheck(body) {
        case .refuse(let why): resolve(id: id, text: nil, error: why)
        case .ok(let request): onSeedQueue(id: id) { SeedActions.cashuIdTag(peer: request.peer, e: request.e, index: request.index, env: $0) }
        }
    }

    /// {to, index, locktime} → {"base"}: what a payment's throwaway keys come from (CashuID.payBase).
    func handleCashuIdEphemeral(id: String, body: [String: Any]) {
        switch Self.cashuIdEphemeralCheck(body) {
        case .refuse(let why): resolve(id: id, text: nil, error: why)
        case .ok(let request):
            onSeedQueue(id: id) { SeedActions.cashuIdEphemeral(id: request.id, index: request.index, locktime: request.locktime, env: $0) }
        }
    }

    // MARK: A card's owner key (CardOwner, in NUT13.swift)

    /// {key} → {"pub"}: the owner public key for the card at `key`, 130 hex
    /// characters. The private half is derived from the seed and never leaves.
    /// The key answered is noted for the card (`cardOwnerKeys`) before the page hears it: a claim is this phone's only where it gives
    /// the card that key (CardOwner.claimIsOurs, B3-H7).
    func handleCardOwnerKey(id: String, body: [String: Any]) {
        switch Self.cardOwnerKeyCheck(body) {
        case .refuse(let why): resolve(id: id, text: nil, error: why)
        case .ok(let key):
            Self.seedQueue.async {
                let reply = SeedActions.cardOwnerKey(key: key, env: .live)
                DispatchQueue.main.async {
                    if let pub = CardOwner.ownerKeyAnswered(reply.text) { self.noteOwnerKey(card: key, pub) }
                    self.resolve(id: id, text: reply.text, error: reply.error)
                }
            }
        }
    }

    /// This phone's owner key for a card, as cardOwnerKey derived it, kept in memory (the newest `CardOwner.mostOwnerKeysNoted`).
    /// Main queue.
    func noteOwnerKey(card: [UInt8], _ pub: [UInt8]) {
        dispatchPrecondition(condition: .onQueue(.main))
        cardOwnerKeys[card] = pub
        cardOwnerKeysOrder.removeAll { $0 == card }
        cardOwnerKeysOrder.append(card)
        while cardOwnerKeysOrder.count > CardOwner.mostOwnerKeysNoted { cardOwnerKeys[cardOwnerKeysOrder.removeFirst()] = nil }
    }

    /// {key, pinKey, pinSig} → {"envelope", "check"}, or {key, c} → {"n"}: the card's c from the words (CardOwnerC.swift), only for
    /// the card held, as it gave its key in this tap (GET_KEY): s is sealed to that card's own PIN key, whose signature by the card key
    /// CardOwner.cRequest checks, so s is never sealed to a key the page chose. {key, n} → {"c"}: the c of an n, with no card (a phone
    /// restored from the words). s is never answered. Refused with "bad request" before the seed is read.
    func handleCardOwnerC(id: String, body: [String: Any]) {
        guard let request = CardOwner.cRequest(body) else { return resolve(id: id, text: nil, error: "bad request") }
        dispatchPrecondition(condition: .onQueue(.main))
        guard !request.needsCard || cardSeen.key == request.card else {
            print("[foxy] card: its c not worked out: it is not for the card held, as it gave its key in this tap")
            return resolve(id: id, text: nil, error: "bad request")
        }
        onSeedQueue(id: id) { SeedActions.cardOwnerC(request, env: $0) }
    }

    /// {key, label, nonce, value, refundIndex?} → {"sig"}: the owner key's
    /// signature for one of six labels and the shape of value it takes, which is
    /// all the page can have signed. Refused with "bad request", before the seed
    /// is read, otherwise.
    ///
    /// Load, which is every top-up, signs with no yes, but only for the card held
    /// in a session open now, as it gave its key in this tap (CardOwner.loadSigns). Every other label
    /// signs only against the keeper's yes, given before the card was held up
    /// (`cardOwnerApprove`), which it uses up: the same bytes for change-pin,
    /// reset and set-owner; the mint and unit chosen for set-card (a move written
    /// at a later tap uses the yes kept for that card); the figures chosen for
    /// set-limit at the numbers the keeper was shown, every other figure the card's
    /// own as it said it in this tap, or as it was before a lift it is seen under.
    /// A yes that named a lift (a withdrawal's, a reset's, a transfer's) signs
    /// lifts in its session: limits to 0 from what the card said, one at a time
    /// (CardOwner.isLift); what they were is kept on the phone (CardLifts) and the
    /// set-limit that puts exactly that back signs, in this tap or a later one.
    /// Two things sign with no yes because they change nothing the keeper chose
    /// (CardOwner.signsUnasked): a rate within 10% of the one the keeper last
    /// agreed to, with the card's own figures, and a record at the card's own mint
    /// and unit, whose refund key SeedActions checks is this phone's. Every rate a
    /// limit carries (a lift's, a put-back's, a yes's to figures, the card's own
    /// written again) is within 10% of the one agreed, or the one the keeper's yes
    /// named (CardOwner.rateHeld). These are looked at before any yes, so that none
    /// of them uses up a yes the keeper gave for something else; and
    /// a rate a yes named becomes the one agreed once its limit is signed (CardOwner.way).
    /// Nothing is asked during the tap. Anything else is CardOwner.declined.
    func handleCardOwnerSign(id: String, body: [String: Any]) {
        let request: CardOwner.SignRequest
        switch Self.cardOwnerSignCheck(body) {
        case .refuse(let why): return resolve(id: id, text: nil, error: why)
        case .ok(let asked): request = asked
        }
        guard request.label != .load else {
            /* a load is signed only for the card held, in a session open now, as it gave its key in this tap: never for a key and
             * nonce with no card in the field (red team 2026-11-22 M5) */
            guard CardOwner.loadSigns(request, seen: cardSeen, sessionOpen: cardSessionOpen) else {
                print("[foxy] card: load not signed: it is not for the card held in an open session")
                return resolve(id: id, text: nil, error: CardOwner.declined)
            }
            return onSeedQueue(id: id) { SeedActions.cardOwnerSign(request, env: $0) }
        }
        // a new owner key that is no key is refused before anything else
        guard request.label != .setOwner || CardOwner.isOwnerKey(request.value) else {
            return resolve(id: id, text: nil, error: "bad request")
        }
        guard cardOwnerAllows(request) else { return resolve(id: id, text: nil, error: CardOwner.declined) }
        onSeedQueue(id: id) { SeedActions.cardOwnerSign(request, env: $0) }
    }

    /// Whether the owner key signs `request` (any label but load), by the rules
    /// above; a yes it uses is used up, a lift it signs is kept, and what the card
    /// will hold after it is what the tap's next request is held to.
    func cardOwnerAllows(_ request: CardOwner.SignRequest) -> Bool {
        dispatchPrecondition(condition: .onQueue(.main))
        let now = Date().timeIntervalSince1970
        dropSpentCardApprovals(now: now)
        // the card held gave its key in this tap (GET_KEY), and what is signed is for it
        guard let key = cardSeen.key, key == request.key else {
            print("[foxy] card: \(request.label.rawValue) not signed: it is not for the card held, as it gave its key in this tap")
            return false
        }
        let inSession: ((approval: CardOwner.Approval, session: Int?)) -> Bool = { $0.session == self.cardSession && self.cardSessionOpen }
        // the lifts kept and the rates the keeper agreed to (every rate a limit carries is the card's own or within 10% of its, but
        // under a yes that named it), read from a keychain that answered: one that did not signs no limit (red team 2026-11-24)
        var lifts: [CardOwner.Lift] = [], pegs: [CardOwner.Peg] = []
        if request.label == .setLimit {
            guard let l = CardLifts.stored(), let p = CardPegs.stored() else {
                print("[foxy] card: set-limit not signed: what the phone kept for cards could not be read")
                return false
            }
            lifts = l
            pegs = p
        }
        // a record with nobody asked is held to the mint and unit kept for the card (FOXY-HIGH-16); none read, none held, and it asks
        if request.label == .setCard { pegs = CardPegs.stored() ?? [] }
        let open = cardApprovals.indices.filter { inSession(cardApprovals[$0]) }
        let way = CardOwner.way(request, seen: cardSeen, yeses: open.map { cardApprovals[$0].approval }, lifts: lifts, pegs: pegs)
        if way == .lift, let limits = cardSeen.limits {
            // kept for its session: a card of two currencies is lifted once for each, and put back between
            guard CardLifts.keep(CardOwner.Lift(card: request.key, from: limits)) else {
                // a lift with nothing kept to put it back from would leave the card with no limit
                print("[foxy] card: its limit not lifted: what it was could not be kept on the phone to put back")
                return false
            }
            print("[foxy] card: its limit lifted against the keeper's yes before the tap; what it was is kept until it is put back")
        } else if way == .unasked {
            // a card set up in this tap: its key is kept as one that has taken an owner, or nothing is signed for it
            if request.label == .setLimit, cardSeen.unowned, !CardsSetUp.keep(request.key) {
                print("[foxy] card: set-limit not signed: the card being set up could not be noted on the phone")
                return false
            }
            print("[foxy] card: \(request.label.rawValue) signed unasked: it changes nothing the keeper chose")
        } else if case .putBack = way {
            // kept until the card is seen holding it (cardSaw): one that never reached the card is asked again
            print("[foxy] card: its limit put back as it was before it was lifted")
        } else if case .yes(let n) = way {
            let i = open[n]
            /* limits the keeper has just chosen: a lift from before them is not put back over them, so one that stays kept signs nothing.
             * Every figure the keeper did not name was held to what it was before that lift (CardOwner.held), so letting it go leaves
             * none of them lifted. */
            if request.label == .setLimit, !CardLifts.drop(card: request.key) {
                print("[foxy] card: set-limit not signed: a lift kept for the card could not be let go")
                return false
            }
            /* the figures the keeper set, kept as theirs, in the card's own unit (`matches` holds cents to a dollar card): what a
             * limit written with nobody asked is held to (CardOwner.repegged), on a bitcoin card within a re-peg at a later price,
             * on a dollar card exactly (AND-H10) */
            if request.label == .setLimit, let numbers = cardApprovals[i].approval.numbers, !CardPegs.keep(card: request.key, numbers) {
                print("[foxy] card: set-limit not signed: the sats the keeper's figures were set at could not be kept on the phone")
                return false
            }
            // a rate the keeper's yes named, written: the rate agreed for the card, which every later rate is held within 10% of (CardOwner.rateHeld)
            if request.label == .setLimit, let shown = cardApprovals[i].approval.rate, CardOwner.rateOf(request.value) == shown,
               !CardPegs.keep(card: request.key, rate: shown) {
                print("[foxy] card: set-limit not signed: the rate the keeper agreed to could not be kept on the phone")
                return false
            }
            cardApprovals.remove(at: i)
            print("[foxy] card: \(request.label.rawValue) signed against the keeper's yes before the tap")
        } else if request.label == .setCard, CardMoves.matches(request, seen: cardSeen) {
            // kept until the card takes it (SET_CARD answered 9000, cardSaw): a record that never reached the card is signed again
            cardSeen.moveSigned = request.key
            print("[foxy] card: a move the keeper said yes to earlier is written now")
        } else {
            print("[foxy] card: \(request.label.rawValue) not signed: the keeper said yes to nothing like it")
            return false
        }
        // what the card holds once it takes this, for what is asked after it in the tap
        cardSeen = CardOwner.seen(after: request, cardSeen)
        // and what the peg keeps once the card answers 9000 to it (cardSaw, FOXY-HIGH-16)
        if request.label == .setCard { cardSeen.recordSigned = request.value }
        if request.label == .setLimit { cardSeen.limitSigned = request.value }
        // a reset signed: only now may a RESET_CARD answered 9000 let the phone forget this card (CardOwner.dropsAtReset)
        // (a whole reset only: a give-up with a value leaves the card set up, CRD-H1)
        if CardOwner.signsWholeReset(request) { cardSeen.resetSigned = request.key }
        return true
    }

    /// {label, …} → {"approved": true}, or CardOwner.declined: the keeper's yes to
    /// one owner's command, asked at the screen where it begins and before the card
    /// session (CardOwner.approval for what each label names). The phone's own
    /// alert, its words built from what the approval holds (CardOwner.question);
    /// then, for set-owner, set-card, change-pin and reset, Face ID or the
    /// passcode with a context of its own, so neither a seed already unlocked nor
    /// the seconds after an unlock stand in for the keeper. set-limit and a lift
    /// alone ask the alert alone. Every card question's yes takes no tap for a
    /// moment after it is up (`cardOwnerArm`), and none is asked for a while after
    /// any card question was answered no (`cardOwnerPause`): CardOwner.armAfter and
    /// pausedAfterNo. One question at a time, and no answer in 50 seconds is a no.
    /// A yes lasts for the next card session or 90 seconds, whichever ends first;
    /// a move (`keep`) is kept in the Keychain for its card until the card takes
    /// the record it signs. A yes that names a lift is asked in the same alert and kept as two
    /// (CardOwner.split): the command's own, and the lift's for its whole session.
    func handleCardOwnerApprove(id: String, body: [String: Any]) {
        guard let approval = CardOwner.approval(body, at: Date().timeIntervalSince1970),
              let question = CardOwner.question(for: approval) else {
            return resolve(id: id, text: nil, error: "bad request")
        }
        dispatchPrecondition(condition: .onQueue(.main))
        if let refused = cardOwnerRefusal(question, at: Date()) {
            print("[foxy] card: a question refused: \(refused)")
            return resolve(id: id, text: nil, error: refused)
        }
        cardOwnerAsking = true
        let finish: (Bool) -> Void = { yes in
            DispatchQueue.main.async {
                self.cardOwnerAsking = false
                guard yes else {
                    Self.cardOwnerPause.start(at: Date())
                    return self.resolve(id: id, text: nil, error: CardOwner.declined)
                }
                // the command's own yes, and its lift's where it named one (CardOwner.split)
                for one in CardOwner.split(approval) {
                    if one.keep {
                        CardMoves.keep(one)
                    } else {
                        // for the next card session: one already open is not it
                        self.cardApprovals.append((one, nil))
                        if self.cardApprovals.count > 4 { self.cardApprovals.removeFirst(self.cardApprovals.count - 4) }
                    }
                }
                self.resolve(id: id, text: Self.json(["approved": true]), error: nil)
            }
        }
        var answered = false
        let ticket = confirmSeedChange(title: question.title, message: question.message, action: question.yes,
                                       armAfter: Self.cardOwnerArmAfter(question)) { yes in
            answered = true
            print("[foxy] card: \"\(question.title)\" answered \(yes ? question.yes : "Cancel")")
            guard yes else { return finish(false) }
            guard question.askOwner else { return finish(true) }
            Self.cardOwnerQueue.async {
                // a fresh LAContext: the keeper, now, and not an unlock that is still warm
                finish(SeedVault.deviceOwnerApproves(reason: question.reason))
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.cardOwnerAnswerWait) {
            guard !answered else { return }
            print("[foxy] card: no answer in \(Int(Self.cardOwnerAnswerWait))s, taken as no")
            ticket.cancel()
        }
    }

    /// Yeses past their 90 seconds, or bound to a session that has ended. A lift's
    /// yes, once its session has begun, lasts that session: the money can take
    /// longer than that to come off, and the card may come back to the sheet.
    func dropSpentCardApprovals(now: TimeInterval) {
        cardApprovals.removeAll { (now - $0.approval.at > CardOwner.approvalLife && !($0.approval.lift == true && $0.session != nil))
            || ($0.session != nil && ($0.session != cardSession || !cardSessionOpen)) }
    }

    /// A card session begins: yeses given since the last one are for it, and what
    /// the last card said is forgotten.
    func cardSessionBegan() {
        cardSession += 1
        cardSessionOpen = true
        cardSeen = CardOwner.Seen()
        cardWrongPins = 0
        cardPinsPending = 0
        dropSpentCardApprovals(now: Date().timeIntervalSince1970)
        for i in cardApprovals.indices where cardApprovals[i].session == nil { cardApprovals[i].session = cardSession }
    }

    /// The session has ended, for any reason: its yeses go with it.
    func cardSessionEnded() {
        cardSessionOpen = false
        cardSeen = CardOwner.Seen()
        dropSpentCardApprovals(now: Date().timeIntervalSince1970)
    }

    /// An answer the card gave in this session, kept where it says the card's
    /// limits or its record (CardOwner.Seen). Only the card's own answers, as the
    /// phone carried them: the page cannot write these.
    func cardSaw(_ command: Data, _ answer: Data) {
        let c = [UInt8](command), a = [UInt8](answer)
        guard c.count >= 4, a.count >= 2 else { return }
        // a card of 2.3 answers its owner's grant 6200 (the grant given, nothing written); every other answer read here is 9000
        let grantGiven = c[1] == 0x45 && a.count == 2 && a[0] == 0x62 && a[1] == 0x00
        guard grantGiven || (a[a.count - 2] == 0x90 && a[a.count - 1] == 0x00) else { return }
        let body = Array(a.dropLast(2))
        switch c[1] {
        case 0x01:
            if let limits = CardOwner.limitsSeen(body, granted: cardSeen.granted) {
                cardSeen.limits = limits
                /* a lift kept for this card that this answer shows it holding again is done with: from this answer's own figures
                 * alone, never from what was signed since (`seen(after:)`), nor on any other answer */
                if let key = cardSeen.key { CardLifts.settle(card: key, limits: limits) }
            }
            // "no owner" and "an owner" never both held (CardOwner.seenAfterInfo)
            cardSeen = CardOwner.seenAfterInfo(cardSeen, body)
            // the figures it said, kept as the keeper's where none are kept yet (CardOwner.figuresAdopted, AND-H10)
            if let key = cardSeen.key { adoptFigures(key) }
            /* and its record, now that "has an owner" is known (CardOwner.recordAdopted needs it): a tap that read GET_KEY, AUTH, the grant,
             * GET_CARD and GET_INFO kept none, and a limit in sats was signed for a card that proved itself a dollar card (backlog 551, M04;
             * Android's RECORD_KEPT_AT_INFO) */
            if let key = cardSeen.key { adoptRecord(key) }
            // the rate the card said to its owner in this tap, which a rate written with nobody asked is held near
            if let rate = CardOwner.rateSeen(body, granted: cardSeen.granted) {
                cardSeen.rate = rate
                cardSeen.said = rate
                if let key = cardSeen.key { adoptRate(key) }
            }
        case 0x10:
            guard body.count == 33 else { break }
            // another key in the same tap is another card: nothing the first one said is this one's (AND-H10, GET_KEY mid-tap)
            if let held = cardSeen.key, held != body { cardSeen = CardOwner.Seen() }
            // whether this key has taken an owner before, as it stood when the card first gave it in this tap
            // (a keychain that would not say is read as "it has": nothing is signed unasked nor pegged as at a first set-up)
            if cardSeen.key != body { cardSeen.setUpBefore = CardsSetUp.stored().map { $0.contains(body) } ?? true }
            cardSeen.key = body
            // the rate the card said before its key, where a tap asked them in that order
            adoptRate(body)
            adoptFigures(body)
        // the card proved it holds the key it gave (AUTH), checked here: what a claim in this tap may peg (CardOwner.pegsAtClaim)
        // only over the sixteen bytes native handed out for this tap's AUTH (cardAuthNonce), used once (B3-H7)
        case 0x15:
            if let key = cardSeen.key, let nonce = cardSeen.authNonce {
                cardSeen.authNonce = nil
                if CardOwner.authProved(command: c, answer: body, key: key, nonce: nonce) {
                    cardSeen.proved = true
                    // what it said before its proof, kept now that it is proved (only a proved card's are, FOXY-HIGH-16)
                    adoptRate(key)
                    adoptFigures(key)
                    adoptRecord(key)
                }
            }
        /* the card took an owner (SET_OWNER P1 = 0, the claim): its key is kept as one that has, for good. Not the c seal sent
         * just before it as SET_OWNER P1 = 1: a card pulled away after that 9000 had no owner, and was listed as one that had
         * (red team 2026-11-22 NFC-M5) */
        case 0x43 where c[2] == 0x00:
            /* only a claim that gave the card this phone's own owner key for it (the one cardOwnerKey derived): a claim for any other key
             * made the card somebody else's, and it is neither noted as set up here nor pegged (external audit 2026-11-23, B3-H7) */
            if let key = cardSeen.key, !CardOwner.claimIsOurs(c, ours: cardOwnerKeys[key]) {
                print("[foxy] card: it took an owner key that is not this phone's for it: not noted as set up here, nothing pegged")
            } else if let key = cardSeen.key {
                if !CardsSetUp.keep(key) { print("[foxy] card: a card that took an owner could not be noted on the phone") }
                /* the holder's numbers held from this tap's SET_LIMIT_PIN, pegged now that the card took this phone as its owner, and only
                 * for a card that proved its key in this tap, over this tap's native nonce (red team 2026-11-23 H3, B3-H7) */
                let pegs = CardPegs.stored()
                if pegs == nil { print("[foxy] card: the holder's numbers not pegged: the pegs kept could not be read") }
                if let pegs, let value = CardOwner.pegsAtClaim(seen: cardSeen, pegs: pegs, proved: cardSeen.proved) {
                    if [4, 8, 12, 13, 17, 18].contains(value.count), !CardPegs.keep(card: key, CardOwner.figures(value)) {
                        print("[foxy] card: the holder's numbers could not be pegged on the phone")
                    }
                    // with the budget and switch they carry (FOXY-HIGH-16)
                    if CardOwner.budgetOf(value) != nil || CardOwner.windowOf(value) != nil,
                       !CardPegs.keep(card: key, record: nil, budget: CardOwner.budgetOf(value), window: CardOwner.windowOf(value)) {
                        print("[foxy] card: the budget written at its set-up could not be kept on the phone")
                    }
                    // and the rate written with them, the rate agreed at its set-up (CardOwner.rateHeld)
                    if let rate = CardOwner.rateOf(value), rate > 0, !CardPegs.keep(card: key, rate: rate) {
                        print("[foxy] card: the rate written at its set-up could not be kept on the phone")
                    }
                }
            }
            // it has an owner now: no longer one being set up (CardOwner.seenAfterClaim)
            cardSeen = CardOwner.seenAfterClaim(cardSeen)
        case 0x16:
            if let record = CardOwner.recordSeen(body) {
                cardSeen.unit = record.unit; cardSeen.mint = record.mint
                // its rollover budget (00 is the default, 7) and its no-PIN window's switch, which a limit written unasked carries as they are
                cardSeen.budget = body[77] == 0 ? 7 : body[77]
                cardSeen.window = body[87]
                // kept where none is, for a card that proved its key in this tap (FOXY-HIGH-16)
                if let key = cardSeen.key { adoptRecord(key) }
            }
        /* the holder's numbers written at a card's first set-up (SET_LIMIT_PIN, under the PIN, before this phone claims it): the figures
         * the keeper chose, pegged at those sats for the re-peg at a later price (CardOwner.repegged), once the card takes this phone as
         * its owner (0x43 P1 = 0, above) and only for a card that proved its key: held until then (red team 2026-11-23 H3) */
        case 0x33:
            /* only in the tap that sets the card up (it said no owner, and its key never took one here), and never over a peg kept for
             * its key: any other 9000 moves nothing */
            if cardSeen.key != nil, c.count >= 5, let pegs = CardPegs.stored(), CardOwner.pegsAtSetUp(seen: cardSeen, pegs: pegs) {
                cardSeen.heldPegs = Array(c.dropFirst(5).prefix(Int(c[4])))
            }
        // a reset this phone signed (RESET_CARD P1 = 0): the card is nobody's, and what this phone kept for its key goes (a card that keeps its key after a reset is set up again under it)
        case 0x51:
            if c[2] == 0x00, let key = cardSeen.key, CardOwner.dropsAtReset(seen: cardSeen, key: key) {
                if !CardsSetUp.drop(key) { print("[foxy] card: a card reset could not be let go on the phone") }
                _ = CardPegs.drop(card: key)
                cardSeen.resetSigned = nil
            }
        // the owner's grant (6200 on a card of 2.3; 9000 in the flows recorded before it): from here the card says its limit on one payment
        case 0x45: cardSeen.granted = true
        // a record the card took: a move kept for it is done with
        case 0x32:
            if let key = cardSeen.moveSigned {
                CardMoves.done(card: key)
                cardSeen.moveSigned = nil
            }
            /* the record this phone signed, taken: its mint and unit are the ones kept for the card (FOXY-HIGH-16), only from a card that
             * proved its key in this tap (a device's 9000 settles nothing, R3) */
            // (the signed record let go at this 9000 either way, as on Android: a later AUTH in the tap settles nothing of it, R6)
            let signedRecord = cardSeen.recordSigned
            cardSeen.recordSigned = nil
            if let key = cardSeen.key, cardSeen.proved, let value = signedRecord, let record = CardOwner.recordMint(value) {
                cardSeen.unit = record.unit; cardSeen.mint = record.mint
                if !CardPegs.keep(card: key, record: record, budget: nil, window: nil) {
                    print("[foxy] card: the record it took could not be kept on the phone")
                }
            }
        // a limit this phone signed, taken: the budget and switch it carries are the ones kept for the card (FOXY-HIGH-16), by a proved card (R3)
        case 0x34:
            let signedLimit = cardSeen.limitSigned
            cardSeen.limitSigned = nil
            if let key = cardSeen.key, cardSeen.proved, let value = signedLimit {
                let budget = CardOwner.budgetOf(value), window = CardOwner.windowOf(value)
                if budget != nil || window != nil, !CardPegs.keep(card: key, record: nil, budget: budget, window: window) {
                    print("[foxy] card: the budget it took could not be kept on the phone")
                }
            }
        default: break
        }
    }

    /// A card's figures said to its owner's grant in this tap, kept as the keeper's where none are kept for it (CardOwner.figuresAdopted):
    /// what a limit written with nobody asked is held to (CardOwner.repegged), never the figures said in the tap itself (AND-H10).
    func adoptFigures(_ key: [UInt8]) {
        // a keychain that would not answer adopts nothing: read as none, this card's figures were saved over every other card's pegs (B3-H6)
        guard let pegs = CardPegs.stored(), let lifts = CardLifts.stored() else { return }
        let lifted = lifts.contains { $0.card == key }
        guard let figures = CardOwner.figuresAdopted(card: key, seen: cardSeen, pegs: pegs, lifted: lifted) else { return }
        if !CardPegs.keep(card: key, holding: figures) { print("[foxy] card: the figures it holds could not be kept on the phone as the keeper's") }
    }

    /* A card this phone kept no agreed rate for (one set up before it was kept): the rate it said in this tap is taken as the one agreed,
     * at this first owner's read, whichever of its key and its rate the tap read first, so that every rate signed after it is held within
     * 10% of it (CardOwner.rateAgreed). Not once a rate was signed in the tap, and never once the pegs kept are full, when a card missing
     * from them may have been pushed out (CardOwner.seedsAgreed). */
    /// A card that proved its key in this tap: its record (unit and mint), budget and switch kept where none are (CardOwner.recordAdopted).
    func adoptRecord(_ key: [UInt8]) {
        guard let pegs = CardPegs.stored(), let peg = CardOwner.recordAdopted(card: key, seen: cardSeen, pegs: pegs) else { return }
        if !CardPegs.keep(peg) { print("[foxy] card: its record could not be kept on the phone as the keeper's") }
    }

    func adoptRate(_ key: [UInt8]) {
        guard let pegs = CardPegs.stored() else { return }
        guard let said = cardSeen.said, CardOwner.seedsAgreed(card: key, seen: cardSeen, pegs: pegs) else { return }
        if !CardPegs.keep(card: key, rate: said) { print("[foxy] card: the rate it holds could not be kept on the phone as the one agreed") }
    }

    /// The keeper's yes waits on its own queue, so Face ID holds up no counter
    /// a payment is reserving on seedQueue meanwhile.
    static let cardOwnerQueue = DispatchQueue(label: "foxy.card.owner")
    /// A card question with no answer by then is a no.
    static let cardOwnerAnswerWait: TimeInterval = 50
    static let cardOwnerBusy = "Another change to a card is still waiting for an answer. Nothing was changed."
    static let cardOwnerPaused = "A change to a card was just turned down. Try again in a moment. Nothing was changed."
    /// How long the yes of a card question takes no tap (CardOwner.armSeconds).
    static let cardOwnerArm: TimeInterval = CardOwner.armSeconds
    /// After a card question answered no (or not at all): every card question is refused for this long (CardOwner.pauseSeconds).
    static var cardOwnerPause = RetryPause(span: CardOwner.pauseSeconds)

    static func cardOwnerArmAfter(_ question: CardOwner.Question) -> TimeInterval {
        CardOwner.armAfter(question)
    }

    /// Why `question` is not asked now, or nil: another is waiting, or a card question was just answered no. Main queue.
    func cardOwnerRefusal(_ question: CardOwner.Question, at now: Date) -> String? {
        if cardOwnerAsking { return Self.cardOwnerBusy }
        if CardOwner.pausedAfterNo(question), Self.cardOwnerPause.refuses(at: now) { return Self.cardOwnerPaused }
        return nil
    }

    // MARK: Screens

    /// {verify} → {"verified": true|false} once the screen is closed. The words
    /// are read here, under the usual unlock, and go only to the screen.
    /// Refused while a seed screen is queued or open, and for ten seconds after
    /// a read that failed, so a script cannot line up Face ID prompts (L1).
    func handleSeedShow(id: String, body: [String: Any]) {
        let verify = (body["verify"] as? Bool) ?? false
        SeedScreens.watchSeedChanges()
        guard !SeedScreens.queue.busy else {
            return resolve(id: id, text: nil, error: SeedScreens.busyRefusal)
        }
        guard !SeedScreens.showPause.refuses(at: Date()) else {
            return resolve(id: id, text: nil, error: SeedScreens.pauseRefusal)
        }
        SeedScreens.queue.enqueue(onCancel: {
            self.resolve(id: id, text: Self.json(["verified": false]), error: nil)
        }) { finished in
            let turn = SeedScreens.queue.generation
            // On the queue every seed change runs on, so the read never races a
            // replace or a wipe (L4).
            Self.seedQueue.async {
                let saved = SeedVault.wordsForScreen()
                DispatchQueue.main.async {
                    // closed while it read (the background, the page, a seed change): no screen
                    guard SeedScreens.queue.generation == turn else {
                        self.resolve(id: id, text: Self.json(["verified": false]), error: nil)
                        return finished()
                    }
                    let text: String
                    switch saved {
                    case .absent:
                        self.resolve(id: id, text: nil, error: "no seed")
                        return finished()
                    case .failed:
                        SeedScreens.showPause.start(at: Date())
                        self.resolve(id: id, text: nil, error: "the seed could not be read")
                        return finished()
                    case .found(let found):
                        text = found
                    }
                    let list = text.split(separator: " ").map(String.init)
                    guard [12, 15, 18, 21, 24].contains(list.count) else {
                        self.resolve(id: id, text: nil, error: "the seed could not be read")
                        return finished()
                    }
                    guard let presenter = self.presenter else {
                        self.resolve(id: id, text: nil, error: "Nothing to present the screen from.")
                        return finished()
                    }
                    // `revealed`: whether TAP TO REVEAL was pressed, so the page's VERIFY WORDS waits for it
                    let screen = SeedShowController(words: list, startOnQuiz: verify) { verified, revealed in
                        self.resolve(id: id, text: Self.json(["verified": verified, "revealed": revealed]), error: nil)
                        finished()
                    }
                    SeedScreens.present(screen, on: presenter)
                }
            }
        }
    }

    /// {} → {"candidate": id} for a checked phrase, or "cancelled".
    func handleSeedEnter(id: String, body: [String: Any]) {
        SeedScreens.watchSeedChanges()
        guard !SeedScreens.queue.busy else {
            return resolve(id: id, text: nil, error: SeedScreens.busyRefusal)
        }
        // refused before the screen, rather than after the words are typed
        guard SeedCandidates.shared.count < SeedCandidates.most else {
            return resolve(id: id, text: nil, error: "too many candidates")
        }
        guard let wordlist = BIP39.english else {
            return resolve(id: id, text: nil, error: "the wordlist could not be checked")
        }
        SeedScreens.queue.enqueue(onCancel: {
            self.resolve(id: id, text: nil, error: "cancelled")
        }) { finished in
            guard let presenter = self.presenter else {
                self.resolve(id: id, text: nil, error: "Nothing to present the screen from.")
                return finished()
            }
            let screen = SeedEnterController(wordlist: wordlist) { phrase in
                defer { finished() }
                guard let phrase else {
                    return self.resolve(id: id, text: nil, error: "cancelled")
                }
                // checked on the screen; checked again before it is kept
                guard BIP39.isValid(phrase.split(separator: " ").map(String.init), wordlist: wordlist) else {
                    return self.resolve(id: id, text: nil, error: "the words could not be read")
                }
                do {
                    let candidate = try SeedCandidates.shared.add(phrase)
                    self.resolve(id: id, text: Self.json(["candidate": candidate]), error: nil)
                } catch {
                    self.resolve(id: id, text: nil, error: Self.problem(error))
                }
            }
            SeedScreens.present(screen, on: presenter)
        }
    }

    // MARK: Adopting typed words, and wiping

    /// {candidate} → {"adopted": false, "same": true} for the saved words;
    /// otherwise the Replace alert and then Face ID or the passcode, then
    /// {"adopted": true} or "Nothing was changed.". Either way the counters are
    /// raised to where the typed words were served, and the candidate is kept.
    func handleSeedAdopt(id: String, body: [String: Any]) {
        let candidate: String
        switch Self.candidateCheck(body) {
        case .refuse(let why): return resolve(id: id, text: nil, error: why)
        case .ok(let asked): candidate = asked
        }
        guard SeedCandidates.shared.contains(candidate) else {
            return resolve(id: id, text: nil, error: "unknown candidate")
        }
        // the counters the page's scans proved, where it sends them: what the phone raises to (review R6)
        var counters: [String: UInt64]? = nil
        if body["counters"] != nil {
            switch Self.seedAdoptCountersCheck(body) {
            case .refuse(let why): return resolve(id: id, text: nil, error: why)
            case .ok(let given): counters = given
            }
        }
        // how far the page's walks proved each keyset is the mint's own: what the reach is raised to (review X1)
        var reach: [String: UInt64]? = nil
        if let given = body["reach"] {
            switch Self.seedAdoptCountersCheck(["counters": given]) {
            case .refuse(let why): return resolve(id: id, text: nil, error: why)
            case .ok(let r): reach = r
            }
        }
        guard beginSeedChange(id: id) else { return }
        // On seedQueue for the whole change, alert and passcode included: no
        // counter is reserved against either seed between the yes and the
        // counters going aside.
        Self.seedQueue.async {
            let reply = SeedActions.adopt(candidate, counters: counters, reach: reach, env: .live) {
                guard self.confirmSeedChangeAndWait(
                    title: Self.replaceSeedTitle, message: Self.noPasscodeNote(Self.replaceSeedMessage, "replaced"),
                    action: "Replace") else { return false }
                // a yes a pasted lure led someone to is not enough: the device owner, asked by iOS (M8)
                return SeedVault.deviceOwnerApproves(reason: Self.replaceSeedReason)
            }
            if reply.error == nil, reply.text?.contains("\"adopted\":true") == true {
                DispatchQueue.main.async { self.closeRequestSavedInbox() }
            }
            self.endSeedChange(id: id, text: reply.text, error: reply.error)
        }
    }

    /// What iOS says when it asks for Face ID or the passcode to replace the seed.
    static let replaceSeedReason = "Replace this wallet's seed"

    /// What iOS says when it asks for Face ID or the passcode to save words an
    /// older Foxy kept in its page as this wallet's seed.
    static let migrateSeedReason = "Save this wallet's seed"

    /// A seed alert's message, and on a phone with no passcode a sentence saying
    /// nothing else will be asked: iOS has no Face ID or passcode to ask there, so
    /// the change goes ahead on this alert alone (a deliberate decision).
    static func noPasscodeNote(_ message: String, _ what: String) -> String {
        SeedVault.passcodeSet ? message
            : message + " This iPhone has no passcode, so nothing else will be asked before the seed is \(what)."
    }

    /// What iOS says when it asks for Face ID or the passcode to delete the seed.
    static let deleteSeedReason = "Delete this wallet's seed"

    /// {candidate} → {"forgotten": true}, known or not.
    func handleSeedCandidateForget(id: String, body: [String: Any]) {
        let candidate: String
        switch Self.candidateCheck(body) {
        case .refuse(let why): return resolve(id: id, text: nil, error: why)
        case .ok(let asked): candidate = asked
        }
        let reply = SeedActions.candidateForget(candidate, env: .live)
        resolve(id: id, text: reply.text, error: reply.error)
    }

    /// {} → the Delete alert and then Face ID or the passcode, then
    /// {"wiped": true, "created": true}: the seed
    /// deleted and checked gone ("the seed could not be deleted" otherwise, with
    /// nothing else changed), its counters set aside, every candidate dropped and
    /// a new seed made. No: "Nothing was erased.".
    ///
    /// The only delete the bridge has. The page's seedDelete, which left no seed,
    /// is gone: a delete with no new seed beside it let a script follow it with
    /// a seed of its own choosing.
    func handleSeedWipe(id: String, body: [String: Any]) {
        guard beginSeedChange(id: id) else { return }
        confirmSeedChange(title: Self.deleteSeedTitle, message: Self.noPasscodeNote(Self.deleteSeedMessage, "deleted"),
                          action: "Delete") { yes in
            guard yes else {
                return self.endSeedChange(id: id, text: nil, error: "Nothing was erased.")
            }
            Self.seedQueue.async {
                // The rule: deleting the seed asks for the
                // device owner too, as replacing it does. A yes in an alert is one
                // tap from anyone holding an unlocked phone with Foxy open; the
                // words are recoverable only from paper once they are gone.
                guard SeedVault.deviceOwnerApproves(reason: Self.deleteSeedReason) else {
                    return self.endSeedChange(id: id, text: nil, error: "Nothing was erased.")
                }
                let reply = SeedActions.wipe(.live)
                // (Build 34) SOMETHING NEW off with the wallet, and the relay told to forget the token (SomethingNew.walletDeleted)
                if reply.error == nil {
                    DispatchQueue.main.async {
                        self.closeRequestSavedInbox()
                        SomethingNew.walletDeleted()
                    }
                }
                self.endSeedChange(id: id, text: reply.text, error: reply.error)
            }
        }
    }
}

/// The moves to another mint the keeper said yes to, kept for the card each is
/// for until the card takes the record it signs (SET_CARD answered 9000), which can
/// be a later tap than the one that moved the money (CardOwner.useMove): a record
/// signed but never taken is signed again at the next tap. In the Keychain, this device only, as a
/// list; a reinstall removes it with everything else a previous installation
/// approved.
enum CardMoves {
    static let key = "foxy.card.moves"

    static func kept() -> [CardOwner.Approval] { stored() ?? [] }

    /// nil when the keychain would not answer: nothing is then saved over the other cards' moves (CRD-H4).
    static func stored() -> [CardOwner.Approval]? { SeedStore.readList(key: key, of: CardOwner.Approval.self) }

    private static func save(_ list: [CardOwner.Approval]) {
        guard !list.isEmpty else { SeedStore.deleteIfPresent(key: key); return }
        guard let data = try? JSONEncoder().encode(list), let text = String(data: data, encoding: .utf8) else { return }
        if !SeedStore.save(text, key: key) { print("[foxy] card: the move could not be kept on the phone") }
    }

    static func keep(_ move: CardOwner.Approval) {
        guard let list = stored() else { print("[foxy] card: the moves kept could not be read; the move was not kept"); return }
        save(CardOwner.keepMove(list, move))
    }

    /// Whether a move kept for this card is what `request` writes. It is not used up by the signature: only by the card taking
    /// the record (`done`), so that a tap that left before SET_CARD reached the card is signed again at the next one.
    static func matches(_ request: CardOwner.SignRequest, seen: CardOwner.Seen) -> Bool {
        CardOwner.useMove(kept(), for: request, seen: seen) != nil
    }

    /// The card took the record its kept move wrote: the move is done with.
    static func done(card: [UInt8]) {
        guard let list = stored() else { return }
        guard list.contains(where: { $0.card == card }) else { return }
        save(list.filter { $0.card != card })
        print("[foxy] card: the move kept for it is written")
    }
}

/// A card's limits as they were before a lift the keeper said yes to, kept in the
/// Keychain beside nothing else until the card is seen holding them again, or the
/// keeper sets a limit: the put-back signs, to a card seen lifted, in the same tap
/// or a later one (CardOwner.Lift, putsBack). Only those figures, for that card.
enum CardLifts {
    static let key = "foxy.card.lifts"

    static func kept() -> [CardOwner.Lift] { stored() ?? [] }

    /// nil when the keychain would not answer: nothing is then saved over the other cards' lifts (CRD-H4).
    static func stored() -> [CardOwner.Lift]? { SeedStore.readList(key: key, of: CardOwner.Lift.self) }

    /// Whether the list was written as given (none: the item gone).
    @discardableResult
    private static func save(_ list: [CardOwner.Lift]) -> Bool {
        guard !list.isEmpty else {
            SeedStore.deleteIfPresent(key: key)
            return SeedStore.load(key: key) == nil
        }
        guard let data = try? JSONEncoder().encode(list), let text = String(data: data, encoding: .utf8) else { return false }
        guard SeedStore.save(text, key: key) else {
            print("[foxy] card: what its limit was could not be kept on the phone")
            return false
        }
        return true
    }

    /// Whether the lift is kept: written, and read back.
    static func keep(_ lift: CardOwner.Lift) -> Bool {
        guard let list = stored() else { return false }
        return save(CardOwner.keepLift(list, lift)) && kept().contains(lift)
    }

    /// Whether no lift is kept for the card any more.
    static func drop(card: [UInt8]) -> Bool {
        guard let list = stored() else { return false }
        guard list.contains(where: { $0.card == card }) else { return true }
        return save(list.filter { $0.card != card }) && !kept().contains(where: { $0.card == card })
    }

    /// The card is seen holding these limits: a lift kept for it whose figures they are is done with.
    static func settle(card: [UInt8], limits: [CardOwner.Figure: UInt32]) {
        guard let list = stored() else { return }
        guard list.contains(where: { $0.card == card && CardOwner.holds($0, limits) }) else { return }
        save(list.filter { !($0.card == card && CardOwner.holds($0, limits)) })
        print("[foxy] card: its limit is seen put back")
    }
}

/// The cards this phone has seen take an owner (SET_OWNER answered 9000), by key, in the Keychain beside nothing else,
/// this device only. A card is set up once under a key: one that is given back to how it came takes a new key with it.
/// So a card that gives a key on this list and says it has no owner is not taken at its word (CardOwner.Seen.setUpBefore).
/// A bitcoin card's figures set in dollars, as sats at the moment they were chosen (CardOwner.Peg), and the rate the keeper last
/// agreed to for a card of either unit, by card, CardOwner.mostPegs at the most: what a re-peg at a later price, signed with nobody
/// asked, is held within half and twice of (CardOwner.repegged), and what every rate signed is held within 10% of (CardOwner.rateHeld).
enum CardPegs {
    static let key = "foxy.card.pegs"

    static func kept() -> [CardOwner.Peg] { stored() ?? [] }

    /// nil when the keychain would not answer: nothing is then saved over the other cards' pegs (CRD-H4).
    static func stored() -> [CardOwner.Peg]? { SeedStore.readList(key: key, of: CardOwner.Peg.self) }

    @discardableResult
    private static func save(_ list: [CardOwner.Peg]) -> Bool {
        guard !list.isEmpty else {
            SeedStore.deleteIfPresent(key: key)
            return SeedStore.load(key: key) == nil
        }
        guard let data = try? JSONEncoder().encode(list), let text = String(data: data, encoding: .utf8) else { return false }
        return SeedStore.save(text, key: key)
    }

    /// Whether the card's peg now holds `figures` over what it held: written, and read back.
    static func keep(card: [UInt8], _ figures: [CardOwner.Figure: UInt32]) -> Bool {
        guard let list = stored() else { return false }
        let peg = (list.first(where: { $0.card == card }) ?? CardOwner.Peg(card: card)).with(figures)
        return save(CardOwner.keepPeg(list, peg)) && kept().contains(peg)
    }

    /// Whether the card's peg now holds `figures` as the card held them at its first owner's read here (CardOwner.figuresAdopted).
    static func keep(card: [UInt8], holding figures: [CardOwner.Figure: UInt32]) -> Bool {
        guard let list = stored() else { return false }
        let peg = (list.first(where: { $0.card == card }) ?? CardOwner.Peg(card: card)).holding(figures)
        return save(CardOwner.keepPeg(list, peg)) && kept().contains(peg)
    }

    /// Whether the card's peg now holds `rate` as the rate the keeper agreed to (CardOwner.rateHeld): written, and read back. A rate
    /// of 0 keeps nothing.
    @discardableResult
    static func keep(card: [UInt8], rate: UInt32) -> Bool {
        guard rate > 0 else { return false }
        guard let list = stored() else { return false }
        let peg = (list.first(where: { $0.card == card }) ?? CardOwner.Peg(card: card)).with(rate: rate)
        return save(CardOwner.keepPeg(list, peg)) && kept().contains(peg)
    }

    /// Whether the card's peg now holds the record and the settings given (where given): written, and read back (FOXY-HIGH-16).
    static func keep(card: [UInt8], record: (unit: UInt8, mint: [UInt8])?, budget: UInt8?, window: UInt8?) -> Bool {
        guard let list = stored() else { return false }
        let peg = (list.first(where: { $0.card == card }) ?? CardOwner.Peg(card: card)).settled(record: record, budget: budget, window: window)
        return save(CardOwner.keepPeg(list, peg)) && kept().contains(peg)
    }

    /// Whether `peg` is now the card's peg: written, and read back.
    static func keep(_ peg: CardOwner.Peg) -> Bool {
        guard let list = stored() else { return false }
        return save(CardOwner.keepPeg(list, peg)) && kept().contains(peg)
    }

    /// The rate agreed for the card, 0 for none kept.
    static func rate(card: [UInt8]) -> UInt32 {
        kept().first(where: { $0.card == card })?.rate ?? 0
    }

    /// Whether no peg is kept for the card any more.
    static func drop(card: [UInt8]) -> Bool {
        guard let list = stored() else { return false }
        guard list.contains(where: { $0.card == card }) else { return true }
        return save(list.filter { $0.card != card }) && !kept().contains(where: { $0.card == card })
    }
}

enum CardsSetUp {
    static let key = "foxy.card.setup"

    /// Whether the card's key is no longer kept (a reset this phone signed: the card is nobody's, and may be set up again under its key).
    @discardableResult
    static func drop(_ card: [UInt8]) -> Bool {
        guard let list = stored() else { return false }
        guard list.contains(card) else { return true }
        let all = list.filter { $0 != card }.map { NUT13.hex($0) }
        guard let data = try? JSONEncoder().encode(all), let text = String(data: data, encoding: .utf8),
              SeedStore.save(text, key: key) else { return false }
        return !has(card)
    }

    static func kept() -> [[UInt8]] { stored() ?? [] }

    /// nil when the keychain would not answer: nothing is then saved over the other cards' keys (CRD-H4).
    static func stored() -> [[UInt8]]? {
        SeedStore.readList(key: key, of: String.self)?.compactMap { CardOwner.key(from: $0) }
    }

    static func has(_ card: [UInt8]) -> Bool { kept().contains(card) }

    /// Whether the card's key is kept: written, and read back.
    @discardableResult
    static func keep(_ card: [UInt8]) -> Bool {
        guard let list = stored() else { return false }
        if list.contains(card) { return true }
        let all = CardOwner.keepSetUp(list, card).map { NUT13.hex($0) }
        guard let data = try? JSONEncoder().encode(all), let text = String(data: data, encoding: .utf8),
              SeedStore.save(text, key: key) else { return false }
        return has(card)
    }
}

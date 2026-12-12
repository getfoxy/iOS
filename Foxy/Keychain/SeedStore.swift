import Foundation
import LocalAuthentication
import Security

/// The seed, in the keychain.
///
/// Not a file. `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` means it never
/// leaves this device — not to a backup, not to iCloud Keychain — and is
/// unreadable while the phone is locked.
///
/// Modelled on cashubtc/wallet's KeychainService, including the update-then-add
/// order, which avoids the duplicate-item error that a bare SecItemAdd gives on
/// a second save.
enum SeedStore {
    /// One entry per thing stored. Only the mnemonic today.
    static let mnemonicKey = "foxy.seed.v1"

    /// The keychain's calls as the writes, deletes and quiet reads below make them (the ones the native store's seed
    /// note is told through). The phone's own by default; a test stands in a keychain of its own, so the hooks are
    /// run through these very functions without the phone's or a Mac's keychain being touched.
    struct Calls {
        var update: (CFDictionary, CFDictionary) -> OSStatus
        var add: (CFDictionary) -> OSStatus
        var delete: (CFDictionary) -> OSStatus
        var copy: (CFDictionary, UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus
    }
    static let systemCalls = Calls(update: { SecItemUpdate($0, $1) }, add: { SecItemAdd($0, nil) },
                                   delete: { SecItemDelete($0) }, copy: { SecItemCopyMatching($0, $1) })
    static var calls = systemCalls { didSet { forgetLists() } }

    /* The card lists the owner key's rule reads at every answer a card gives (CardMoves, CardLifts, CardPegs, CardsSetUp in
     * NativeSeedBridge.swift): six to eight keychain reads on the main queue in the middle of a tap, each a trip to another
     * process. Kept in memory once read, by text, as the keychain answered (PERF-CARD-11). Never a seed item, and never a
     * read the keychain refused: that one is asked again, and fails closed as before. Every write and delete of one of them,
     * any delete by prefix or of an installation, a seed written or deleted and a new set of calls forget it first, so the
     * read-back after a write is the keychain's own. */
    static let cachedLists: Set<String> = ["foxy.card.moves", "foxy.card.lifts", "foxy.card.pegs", "foxy.card.setup"]
    private static let listLock = NSLock()
    /// By key: the text kept, or nil for an item that is not there.
    private static var lists: [String: String?] = [:]

    /// Every list kept in memory forgotten: read from the keychain again at its next read.
    static func forgetLists() {
        listLock.lock(); lists = [:]; listLock.unlock()
    }

    private static func forgetList(_ key: String) {
        guard cachedLists.contains(key) else { return }
        listLock.lock(); lists[key] = nil; listLock.unlock()
    }

    /// Whether `key` is kept in memory now (CardKeptCacheTests).
    static func listKept(_ key: String) -> Bool {
        listLock.lock(); defer { listLock.unlock() }
        return lists[key] != nil
    }

    /// The service every item of this app is kept under.
    static let service = "io.getfoxi.foxy"

    private static func query(_ key: String) -> [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: key,
        ]
    }

    static func save(_ value: String, key: String) -> Bool {
        guard let data = value.data(using: .utf8) else { return false }
        forgetList(key)
        if isSeedItem(key) { forgetLists() }

        var find = query(key)
        // The accessibility goes with every write, not only the first. An item
        // saved before it was set, or with another class, would otherwise keep
        // that class through every update.
        let update: [CFString: Any] = [
            kSecValueData: data,
            kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        ]
        var status = calls.update(find as CFDictionary, update as CFDictionary)

        if status == errSecItemNotFound {
            find[kSecValueData] = data
            find[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            status = calls.add(find as CFDictionary)
        }

        if status != errSecSuccess {
            print("[foxy] keychain save failed for \(key): \(status) (\(SeedVault.describe(status)))")
            return false
        }
        if isSeedItem(key) { seedItemWritten?(value) }
        return true
    }

    /* The native store keeps the tag of the seed its file was made under, and a note of it in the keychain
     * (StoreSeedTag): told here, in the same step, of every write and delete of a seed item, so the note never falls
     * behind a seed this build changed. A write by anything else (an older build) leaves the note behind, which is
     * how a launch tells that the seed was changed under the file. nil outside the app. */
    static var seedItemWritten: ((String) -> Void)?
    static var seedItemDeleted: (() -> Void)?
    static func isSeedItem(_ key: String) -> Bool { key == mnemonicKey || key == protectedKey }

    /// When a seed item was last written, asked without reading it and without asking the person: `nil` for no item,
    /// `.failure` when the keychain would not say (an item behind Face ID whose attributes it keeps back).
    static func modified(key: String) -> Result<Date?, Error> {
        var find = query(key)
        find[kSecReturnAttributes] = true
        find[kSecMatchLimit] = kSecMatchLimitOne
        let quiet = LAContext()
        quiet.interactionNotAllowed = true
        find[kSecUseAuthenticationContext] = quiet
        var out: CFTypeRef?
        let status = calls.copy(find as CFDictionary, &out)
        if status == errSecItemNotFound { return .success(nil) }
        guard status == errSecSuccess, let a = out as? [CFString: Any], let d = a[kSecAttrModificationDate] as? Date else {
            return .failure(NSError(domain: NSOSStatusErrorDomain, code: Int(status)))
        }
        return .success(d)
    }

    /// Three answers, not two. "Not there" and "the keychain did not answer"
    /// used to be the same nil — and a page told there was no seed made one,
    /// whose write then replaced the real seed.
    enum ReadResult: Equatable {
        case found(String)
        case absent
        case failed(OSStatus)
    }

    static func read(key: String) -> ReadResult {
        if cachedLists.contains(key) {
            listLock.lock()
            let hit = lists[key]
            listLock.unlock()
            if let hit { return hit.map { .found($0) } ?? .absent }
            let result = readKeychain(key: key)
            switch result {
            case .found(let text): listLock.lock(); lists[key] = .some(text); listLock.unlock()
            case .absent: listLock.lock(); lists[key] = .some(nil); listLock.unlock()
            case .failed: break
            }
            return result
        }
        return readKeychain(key: key)
    }

    private static func readKeychain(key: String) -> ReadResult {
        var find = query(key)
        find[kSecReturnData] = true
        find[kSecMatchLimit] = kSecMatchLimitOne

        var out: CFTypeRef?
        let status = calls.copy(find as CFDictionary, &out)
        if status == errSecItemNotFound { return .absent }
        guard status == errSecSuccess else {
            print("[foxy] keychain read failed for \(key): \(status) (\(SeedVault.describe(status)))")
            return .failed(status)
        }
        guard let data = out as? Data, let text = String(data: data, encoding: .utf8) else {
            return .failed(errSecDecode)
        }
        return .found(text)
    }

    /// The value, or nil for absent and failed alike. Only for callers where
    /// the two mean the same thing; the seed's own actions use read(key:).
    static func load(key: String) -> String? {
        if case .found(let value) = read(key: key) { return value }
        return nil
    }

    /// Keychain items survive app deletion. Without this, deleting Foxy and
    /// reinstalling it would find the old seed and collide with onboarding —
    /// a bug Minibits shipped a fix for.
    @discardableResult
    static func delete(key: String) -> Bool {
        forgetList(key)
        if isSeedItem(key) { forgetLists() }
        let status = calls.delete(query(key) as CFDictionary)
        if status == errSecSuccess && isSeedItem(key) { seedItemDeleted?() }
        return status == errSecSuccess || status == errSecItemNotFound
    }

    static func has(key: String) -> Bool { load(key: key) != nil }

    /// Whether an item is there, without reading its value and without asking
    /// the person: true for found, or for an item that would need Face ID or the
    /// passcode; false only for not found; nil when the keychain did not say.
    static func exists(key: String) -> Bool? {
        var find = query(key)
        find[kSecReturnAttributes] = true
        find[kSecMatchLimit] = kSecMatchLimitOne
        let quiet = LAContext()
        quiet.interactionNotAllowed = true
        find[kSecUseAuthenticationContext] = quiet
        var out: CFTypeRef?
        switch calls.copy(find as CFDictionary, &out) {
        case errSecSuccess, errSecInteractionNotAllowed, errSecAuthFailed: return true
        case errSecItemNotFound: return false
        default: return nil
        }
    }

    /// A list kept as JSON in one item: [] for no item, nil when the keychain would not answer. A list read as [] for a
    /// keychain that did not answer, then saved with one change, wrote over every other card's record (CRD-H4): a caller that
    /// changes the list refuses on nil.
    ///
    /// An item this build cannot decode as such a list (a damaged item, a downgrade, a later build's shape) is kept aside,
    /// whole, under `<key>.broken` (the first such copy is never written over), taken from its own name, and the list starts
    /// afresh as []: read as [] in place, a guarded write saved one entry over every other card's (external audit
    /// 2026-11-23); read as nil for good, no card could be set up on the phone again short of a reinstall (review of the audit
    /// fixes, 4). One that cannot be set aside stays where it is, and reads as nil.
    ///
    /// So a field added to a record kept this way (`CardOwner.Peg`, `.Lift`, `.Approval`, the card moves) must be optional,
    /// or decoded with a default: a new required field makes every older list unreadable, and set aside.
    static func readList<T: Decodable>(key: String, of: T.Type) -> [T]? {
        switch read(key: key) {
        case .failed: return nil
        case .absent: return []
        case .found(let text):
            if let list = try? JSONDecoder().decode([T].self, from: Data(text.utf8)) { return list }
            return setAside(key: key, text: text) ? [] : nil
        }
    }

    /// The suffix of the name an unreadable list is kept aside under (`readList`).
    static let brokenSuffix = ".broken"

    /// An unreadable list's item kept under `<key>.broken` and taken from its own name; true once both are done.
    private static func setAside(key: String, text: String) -> Bool {
        let aside = key + brokenSuffix
        let kept: Bool
        switch read(key: aside) {
        case .found: kept = true                  // the first copy kept aside stays
        case .absent: kept = save(text, key: aside)
        case .failed: kept = false
        }
        guard kept, delete(key: key) else {
            print("[foxy] keychain: \(key) cannot be read by this build and could not be set aside; left as it is")
            return false
        }
        print("[foxy] keychain: \(key) cannot be read by this build; kept aside as \(aside), and the list starts afresh")
        return true
    }

    /// Deleted, and true only if there was something to delete. Reads nothing,
    /// so an item behind Face ID asks for nothing.
    @discardableResult
    static func deleteIfPresent(key: String) -> Bool {
        forgetList(key)
        if isSeedItem(key) { forgetLists() }
        let gone = calls.delete(query(key) as CFDictionary) == errSecSuccess
        if gone && isSeedItem(key) { seedItemDeleted?() }
        return gone
    }

    /// Every item of Foxy's whose account begins with `prefix`, deleted, reading no value: attributes only, with nobody
    /// asked anything. Never a seed item. How many went. A reinstall's way to the items named one per card or per code
    /// (`CardSecrets.prefix`, a till code's key), which nothing names in advance (red team FSG-H5).
    @discardableResult
    static func deleteAll(prefix: String) -> Int {
        guard !prefix.isEmpty else { return 0 }
        let quiet = LAContext()
        quiet.interactionNotAllowed = true
        let find: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: "io.getfoxi.foxy",
            kSecReturnAttributes: true,
            kSecMatchLimit: kSecMatchLimitAll,
            kSecUseAuthenticationContext: quiet,
        ]
        var out: CFTypeRef?
        guard calls.copy(find as CFDictionary, &out) == errSecSuccess, let list = out as? [[String: Any]] else { return 0 }
        var gone = 0
        for one in list {
            guard let account = one[kSecAttrAccount as String] as? String, account.hasPrefix(prefix), !isSeedItem(account) else { continue }
            if deleteIfPresent(key: account) { gone += 1 }
        }
        return gone
    }

    /// Every item a deleted installation left in this app's keychain but a card's secret: `named` first, one by one (the
    /// names deleted come back, to be logged), then every other item of the app's service, each by its name, which reads
    /// no item's value and so asks for no Face ID: a till's Nostr key (`till.nostr.<code>`), the store's seed note, the
    /// card pegs, and anything a later build keeps there (P2-M5, STR-M7, POS-M6). A card's secret
    /// (`foxy.card.secret.v1.<card>`, `keptOnReinstall`) stays: pieces locked under a secret from before a reset are taken
    /// back with it (the keeper, 2026-11-23). Only for an installation that has never run: nothing in the keychain is this
    /// installation's yet. `swept`: false when the names could not be listed or a delete was refused.
    @discardableResult
    static func forgetInstallation(named keys: [String], createdBefore: Date? = nil) -> (named: [String], swept: Bool) {
        forgetLists()
        defer { forgetLists() }
        let gone = keys.filter { !keptOnReinstall($0) && deleteIfPresent(key: $0) }
        guard let items = accountItems() else {
            print("[foxy] keychain: what a previous installation left could not be listed, so it stays for now")
            return (gone, false)
        }
        var swept = true
        for item in items where !keptOnReinstall(item.account) {
            /* A sweep tried again at a later launch (`retrySweepIfPending`) takes only what was there before this
             * installation first ran: what this one made since (its own seed) is never touched, and an item whose age
             * is not known stays. Never a seed item or the held mark, whatever their age: an old seed that survived the
             * first launch's named deletes may be the wallet's seed by now, and words restored over it are updated in
             * place, keeping its creation date. And an old item changed since (a list saved over in place) is this
             * installation's too: both dates must be before it first ran (external audit 2026-11-23, B3-H1). */
            if let before = createdBefore {
                if isSeedItem(item.account) || item.account == heldKey { continue }
                guard let made = item.created, made < before, let changed = item.modified, changed < before else { continue }
            }
            let status = calls.delete(query(item.account) as CFDictionary)
            if status != errSecSuccess && status != errSecItemNotFound { swept = false }
        }
        if !swept { print("[foxy] keychain: what a previous installation left could not all be removed") }
        return (gone, swept)
    }

    /// What a new installation keeps of a deleted one's keychain: every card's secret.
    static func keptOnReinstall(_ account: String) -> Bool { account.hasPrefix(CardSecrets.prefix) }

    /// The name of every item of the app's service; nil when the keychain would not answer.
    static func accountNames() -> [String]? { accountItems()?.map { $0.account } }

    /// Every item of the app's service, by name and when it was made and last changed, its attributes alone (no value, so
    /// nothing asks for Face ID); nil when the keychain would not answer.
    static func accountItems() -> [(account: String, created: Date?, modified: Date?)]? {
        let quiet = LAContext()
        quiet.interactionNotAllowed = true
        let find: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: service,
                                     kSecReturnAttributes: true, kSecMatchLimit: kSecMatchLimitAll,
                                     kSecUseAuthenticationContext: quiet]
        var out: CFTypeRef?
        switch calls.copy(find as CFDictionary, &out) {
        case errSecSuccess:
            return ((out as? [[String: Any]]) ?? []).compactMap { a in
                (a[kSecAttrAccount as String] as? String).map {
                    ($0, a[kSecAttrCreationDate as String] as? Date, a[kSecAttrModificationDate as String] as? Date)
                }
            }
        case errSecItemNotFound: return []
        default: return nil
        }
    }

    /* A new installation's sweep the keychain would not list (a launch behind a locked phone): the marker is written
     * already, so without a note the next launch took it for an ordinary one and the leftovers (a till's Nostr keys)
     * stayed for good. The note, beside the marker, holds the moment this installation first ran; each later launch
     * tries the sweep again for what was made before it, and the note goes once a sweep is whole (review of lows-a, L7). */
    static let sweepPendingName = "foxy.install.sweep"

    /// Writes the note that the sweep is still owed, with `since`, the moment this installation first ran.
    static func noteSweepPending(in folder: URL, since: Date) {
        let note = folder.appendingPathComponent(sweepPendingName)
        do {
            try Data(String(since.timeIntervalSince1970).utf8).write(to: note, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            print("[foxy] keychain: the sweep of a previous installation is tried again at the next launch")
        } catch {
            print("[foxy] keychain: the note to sweep again could not be written (\(error))")
        }
    }

    /// At a launch that is not the first: the owed sweep tried again, if a note says one is owed. nil: none was owed;
    /// true: it is done and the note is gone; false: still owed.
    @discardableResult
    static func retrySweepIfPending(in folder: URL) -> Bool? {
        let note = folder.appendingPathComponent(sweepPendingName)
        guard let data = FileManager.default.contents(atPath: note.path) else { return nil }
        guard let text = String(data: data, encoding: .utf8), let at = Double(text), at.isFinite else {
            try? FileManager.default.removeItem(at: note)   // a note that says no moment cannot be swept by safely
            return nil
        }
        guard forgetInstallation(named: [], createdBefore: Date(timeIntervalSince1970: at)).swept else { return false }
        try? FileManager.default.removeItem(at: note)
        print("[foxy] keychain: what a previous installation left is removed now")
        return true
    }

    // MARK: The seed behind Face ID or the passcode

    /// The seed's item: readable only with the person's
    /// approval. `mnemonicKey` is the older item, read once to move it here.
    static let protectedKey = "foxy.seed.v2"

    /// A plain note, readable without Face ID, that a seed was put in
    /// `protectedKey`. Without a passcode that item cannot be read, and iOS may
    /// answer "not found" for it rather than fail; this note is how Foxy tells
    /// that from a phone that never had a seed there (audit I10).
    static let heldKey = "foxy.seed.v2.held"

    private static func personRequired() -> SecAccessControl? {
        // this device only, as before; and every read needs Face ID or the passcode
        SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .userPresence, nil)
    }

    /// Updated in place through `context`'s approval, or added with the access
    /// control. Nothing is deleted first: a write that fails leaves whatever
    /// was there.
    static func saveProtected(_ value: String, key: String, context: LAContext) -> Bool {
        guard let data = value.data(using: .utf8), let access = personRequired() else { return false }
        var find = query(key)
        find[kSecUseAuthenticationContext] = context
        var status = calls.update(find as CFDictionary, [kSecValueData: data] as CFDictionary)
        if status == errSecItemNotFound {
            /* Added without an authentication context.
             *
             * The access control is what makes every later read need Face ID or
             * the passcode; adding the item does not need the person's approval
             * and should not ask for it. Handing SecItemAdd a context alongside
             * a user-presence control makes iOS evaluate the policy there and
             * then — which is why a fresh install, with nothing yet to protect,
             * met a Face ID prompt as its seed was created.
             * The update above still carries the context: changing a protected
             * item that already exists genuinely does need approval. */
            var add = query(key)
            add[kSecValueData] = data
            add[kSecAttrAccessControl] = access
            status = calls.add(add as CFDictionary)
        }
        if status != errSecSuccess {
            print("[foxy] keychain protected save failed for \(key): \(status) (\(SeedVault.describe(status)))")
            return false
        }
        if isSeedItem(key) { seedItemWritten?(value) }
        return true
    }

    /// What a quiet read found: the words, when the context already carries the
    /// person's approval; `locked` when the item is there but reading it would
    /// ask them; `absent` when there is nothing there.
    enum QuietRead { case found(String), locked, absent, failed }

    /// A read that never puts up Face ID or the passcode. Used to confirm a
    /// write landed: it compares the words when it can, and otherwise settles
    /// for knowing the item is there behind the person's approval — which is
    /// all the keychain will say without asking them.
    static func readProtectedQuietly(key: String, context: LAContext) -> QuietRead {
        var find = query(key)
        find[kSecReturnData] = true
        find[kSecMatchLimit] = kSecMatchLimitOne
        context.interactionNotAllowed = true
        find[kSecUseAuthenticationContext] = context
        var out: AnyObject?
        let status = SecItemCopyMatching(find as CFDictionary, &out)
        context.interactionNotAllowed = false
        switch status {
        case errSecSuccess:
            guard let data = out as? Data, let words = String(data: data, encoding: .utf8) else { return .failed }
            return .found(words)
        case errSecInteractionNotAllowed, errSecAuthFailed:
            return .locked
        case errSecItemNotFound:
            return .absent
        default:
            print("[foxy] keychain quiet read failed for \(key): \(status) (\(SeedVault.describe(status)))")
            return .failed
        }
    }

    /// A read through `context`: its approval if it has one, otherwise iOS asks
    /// with its reason. An absent item answers without asking. Blocks while iOS
    /// asks, so never on the main queue.
    static func readProtected(key: String, context: LAContext) -> ReadResult {
        var find = query(key)
        find[kSecReturnData] = true
        find[kSecMatchLimit] = kSecMatchLimitOne
        find[kSecUseAuthenticationContext] = context

        var out: AnyObject?
        let status = SecItemCopyMatching(find as CFDictionary, &out)
        if status == errSecItemNotFound { return .absent }
        guard status == errSecSuccess else {
            print("[foxy] keychain protected read failed for \(key): \(status) (\(SeedVault.describe(status)))")
            return .failed(status)
        }
        guard let data = out as? Data, let text = String(data: data, encoding: .utf8) else {
            return .failed(errSecDecode)
        }
        return .found(text)
    }

    /// The write rules for the older item in one place, so the DEBUG keychain
    /// self-test exercises the same code a seed write on a phone with no passcode
    /// goes through (SeedVault.write). Nil when written and read back; otherwise
    /// why not.
    static func writeSeed(_ words: String, replace: Bool, key: String = mnemonicKey) -> String? {
        switch read(key: key) {
        case .failed(let status):
            return "The keychain did not answer (\(status)), so nothing was written."
        case .found(let existing) where existing != words && !replace:
            print("[foxy] seed write refused: a different seed is already saved")
            return "A different seed is already saved on this phone. Foxy did not replace it."
        default:
            break
        }
        guard save(words, key: key) else { return "the keychain refused the write" }
        // read it back: a write that appeared to work and did not is the same
        // loss as no write at all
        guard load(key: key) == words else { return "the seed did not persist" }
        return nil
    }
}

/// The seed: behind Face ID or the passcode, and read only by native code.
///
/// Tor runs inside this process, and a memory bug in it that a hostile relay or
/// bridge could reach is a way in. Code that got in could read any keychain item
/// Foxy may read, without a sound. The seed now lives in an item that needs the
/// person for every read, so a read nobody asked for shows a prompt nobody
/// expected. A Face ID unlock of Foxy hands its approval to the read after it,
/// so opening the app still asks once.
///
/// Since stage 4 of taking the seed out of the page the words never reach the
/// page: native makes, shows, takes and writes them (NativeSeedBridge.swift),
/// and keeps only the BIP-39 seed made from them, in native memory, while it is
/// needed. What this does not stop: code already running while Foxy is open and
/// unlocked can ask the bridge for the secrets of counters it reserves, or read
/// this process's memory. THREAT-MODEL.md §1 and §7.
enum SeedVault {
    enum Answer: Equatable {
        case found(String)
        case absent
        case failed(String)
    }

    /// How long a Face ID unlock of Foxy covers the seed read that follows it.
    static let unlockSeconds: TimeInterval = 30
    private static var unlock: (context: LAContext, at: Date)?
    private static let lock = NSLock()

    /// Posted on the main queue after the saved seed was written or deleted.
    /// Foxy's seed screens close on it, so none shows words that were replaced.
    static let seedChanged = Notification.Name("FoxySeedChanged")

    /// The BIP-39 seed the counter and restore actions derive from
    /// (NativeSeedBridge.swift).
    /// Native memory, this page load only: it goes wherever the unlock is
    /// forgotten, when the page goes, when Foxy goes to the background (but for
    /// the work of leaving: `leaving`), and when the saved seed is written or
    /// deleted. Words typed for a restore (SeedCandidates) go at each of those
    /// moments too.
    private static var nativeSeed: NUT13.Seed?
    /// Moves on every forget, so a read that was waiting on Face ID while the
    /// seed was forgotten answers its own request but keeps nothing.
    private static var nativeSeedEpoch = 0

    /// The same seed for the work Foxy does as it is put away, and no longer.
    ///
    /// The page tops up its small change when Foxy is put away, and making
    /// ecash needs the seed. It used to be forgotten the instant Foxy left and
    /// read again for the top-up, which worked only on a phone with no
    /// passcode: where the seed sits behind Face ID, iOS cannot ask for a face
    /// once the app is off the screen (errSecInteractionNotAllowed, -25308),
    /// so on every phone that protects its seed the top-up never ran (seen
    /// in a phone log, from the moment Face ID was turned on).
    ///
    /// So the seed already in memory serves that work: from `putAway` until
    /// the work is over (`endLeaving`: nothing with the mint, twenty seconds
    /// at most, FoxyWebView), and never past `leavingSeconds` by the clock,
    /// whoever forgot to end it. A return to Foxy ends it too, so coming
    /// back asks for the seed exactly as it did. Nothing is read from the
    /// keychain for it and nothing new is kept: a visit that never read the
    /// seed leaves with none.
    private static var leaving: (seed: NUT13.Seed, at: Date)?
    static let leavingSeconds: TimeInterval = 25

    /// Whether a seed kept at `keptAt` for the work of leaving still serves it.
    static func leavingCovers(keptAt: Date, now: Date) -> Bool {
        let age = now.timeIntervalSince(keptAt)
        return age >= 0 && age < leavingSeconds
    }

    /// A Face ID unlock of Foxy succeeded with this context. Its approval covers
    /// the one seed read after it, within 30 seconds, and never the words screen.
    static func noteUnlock(_ context: LAContext) {
        lock.lock(); defer { lock.unlock() }
        unlock = (context, Date())
    }

    /// The page's process ended. Its next load gets no approval from before: a
    /// script that crashed the page could otherwise have the seed read again
    /// without a prompt inside the 30 seconds (audit I2).
    static func forgetUnlock() {
        lock.lock(); defer { lock.unlock() }
        if nativeSeed != nil { print("[foxy] seed: dropped — the unlock was given up") }
        unlock = nil
        nativeSeed = nil
        leaving = nil
        nativeSeedEpoch += 1
        SeedCandidates.shared.forgetAll()
    }

    /// Foxy is loading its page: nothing kept for the page before it (the
    /// BIP-39 seed, words typed for a restore) carries over to the new one.
    /// Called for the loads the native side starts.
    static func pageWillLoad() {
        lock.lock(); defer { lock.unlock() }
        if nativeSeed != nil { print("[foxy] seed: dropped — the page is loading again") }
        nativeSeed = nil
        leaving = nil
        nativeSeedEpoch += 1
        SeedCandidates.shared.forgetAll()
    }

    /// The page went, Foxy went to the background, or the saved seed changed:
    /// the next counter or restore action reads the keychain again, through
    /// Face ID, words typed for a restore are dropped, and a Face ID unlock no
    /// longer covers a read (review L2).
    static func forgetNativeSeed() {
        forgetNativeSeed(keepingCandidate: nil)
    }

    /// As forgetNativeSeed, except the typed words a seed write has just adopted:
    /// scans still running with them can finish (review M6).
    static func forgetNativeSeed(keepingCandidate kept: String?) {
        lock.lock(); defer { lock.unlock() }
        if nativeSeed != nil {
            print("[foxy] seed: dropped — the page went, Foxy left, or the seed changed")
        }
        unlock = nil
        nativeSeed = nil
        leaving = nil
        nativeSeedEpoch += 1
        SeedCandidates.shared.forgetAll(except: kept)
    }

    /// Foxy went to the background. Everything `forgetNativeSeed` drops is
    /// dropped — the unlock, typed words, the seed a visit reads from — and
    /// the seed that was in memory stays only for the work of leaving
    /// (`leaving`).
    static func putAway(now: Date = Date()) {
        lock.lock(); defer { lock.unlock() }
        if let seed = nativeSeed {
            leaving = (seed, now)
            print("[foxy] seed: kept for the work of being put away, \(Int(leavingSeconds))s at most; a return asks again")
        } else {
            leaving = nil
        }
        unlock = nil
        nativeSeed = nil
        nativeSeedEpoch += 1
        SeedCandidates.shared.forgetAll()
        // and the card lists kept in memory: read from the keychain again on the return (review of b4/radio M3)
        SeedStore.forgetLists()
    }

    /// The work of leaving is over, or Foxy is back in front.
    static func endLeaving() {
        lock.lock(); defer { lock.unlock() }
        if leaving != nil { print("[foxy] seed: dropped — the work of being put away is over") }
        leaving = nil
    }

    /// A seed just read from the keychain, kept for the rest of the visit
    /// unless something forgot the seed while iOS was asking (`readAt` is the
    /// epoch the read began in).
    static func keep(_ seed: NUT13.Seed, readAt epoch: Int) {
        lock.lock(); defer { lock.unlock() }
        if epoch == nativeSeedEpoch { nativeSeed = seed }
    }

    /// The epoch a read beginning now belongs to.
    static var epochNow: Int {
        lock.lock(); defer { lock.unlock() }
        return nativeSeedEpoch
    }

    /// The seed in memory, if there is one to use: the visit's, or the one
    /// kept for the work of leaving while that still holds. One that is out
    /// of time is dropped here, not left for a clock to come back to.
    static func kept(now: Date = Date()) -> NUT13.Seed? {
        lock.lock(); defer { lock.unlock() }
        if let seed = nativeSeed { return seed }
        guard let last = leaving else { return nil }
        if leavingCovers(keptAt: last.at, now: now) { return last.seed }
        leaving = nil
        print("[foxy] seed: dropped — kept for being put away, and out of time")
        return nil
    }

    enum SecretsSeed {
        case found(NUT13.Seed)
        case absent
        case failed
    }

    /// The seed for the counter, restore and seed actions: kept from earlier in
    /// this page load, else read from the keychain under the unlock and its
    /// prompt. The words stay native; only the BIP-39 seed made from them is
    /// kept. Blocks while iOS asks; call it off the main queue.
    /* Whether this phone holds a seed at all, asking nothing of the person: the
     * keychain's own record that the item is there, which is not the secret.
     * true for either item — the seed behind Face ID, or the older one it is
     * moved from — false only when neither is there, nil when the keychain
     * would not say (a fresh install should not put up Face
     * ID before it has anything to protect). */
    static func seedIsThere() -> Bool? {
        let here = [SeedStore.protectedKey, SeedStore.mnemonicKey].map { SeedStore.exists(key: $0) }
        if here.contains(true) { return true }
        if here.contains(nil) { return nil }
        return false
    }

    static func seedForSecrets() -> SecretsSeed {
        if let seed = kept() { return .found(seed) }
        // A lock prompt in front of the person: its answer, not a second prompt.
        if awaitLockAnswer(forScreen: false), let seed = kept() { return .found(seed) }
        let epoch = epochNow
        /* About to ask iOS, which means a prompt in front of somebody.
         *
         * The seed is kept for the whole visit on purpose, so this should happen
         * once: at the start. It was seen twice, six seconds apart, with no
         * backgrounding in between — and from outside there is no way to tell
         * which of the four things that drop the cache did it. Each of them says
         * so now, and so does this. */
        print("[foxy] seed: asking the phone for the seed — nothing is kept (epoch \(epoch))")
        switch read(context("Open your wallet")) {
        case .absent:
            return .absent
        case .failed:
            return .failed
        case .found(let words):
            // saved words that are not a mnemonic cannot be read as a seed
            guard let seed = try? NUT13.seed(mnemonic: words) else { return .failed }
            keep(seed, readAt: epoch)
            return .found(seed)
        }
    }

    /// The saved words for Foxy's own seed screen (seedShow): read under the
    /// unlock and its prompt, and handed only to that native screen, never to the
    /// page. Blocks while iOS asks; call it off the main queue.
    ///
    /// Never through an earlier unlock: showing the words always asks (review
    /// L2).
    static func wordsForScreen() -> Answer {
        read(context("Show your wallet's seed", forScreen: true))
    }

    /// Without a device passcode an item that needs the person cannot be read at
    /// all, so on such a phone the seed stays in the older item.
    static var passcodeSet: Bool {
        var error: NSError?
        if LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) { return true }
        return error?.code != LAError.passcodeNotSet.rawValue
    }

    /// Host hook for translating Keychain/Face ID reasons without coupling FoxyKeychain to UI modules.
    private static let localizeLock = NSLock()
    private static var _localize: (String) -> String = { $0 }
    static var localize: (String) -> String {
        get { localizeLock.lock(); defer { localizeLock.unlock() }; return _localize }
        set { localizeLock.lock(); defer { localizeLock.unlock() }; _localize = newValue }
    }

    private static func context(_ reason: String, forScreen: Bool = false) -> LAContext {
        awaitLockAnswer(forScreen: forScreen)
        if let approved = takeUnlock(forScreen: forScreen) { return approved }
        let ctx = LAContext()
        ctx.localizedReason = localize(reason)
        return ctx
    }

    /// The unlock's context if it covers this read, and in any case the unlock
    /// is used up: its approval covers only the next read.
    static func takeUnlock(forScreen: Bool, now: Date = Date()) -> LAContext? {
        lock.lock(); defer { lock.unlock() }
        let noted = unlock
        unlock = nil
        guard let noted, unlockCovers(notedAt: noted.at, now: now, forScreen: forScreen) else { return nil }
        return noted.context
    }

    /// The rule: a read other than the words screen, within 30 seconds of the unlock.
    static func unlockCovers(notedAt: Date, now: Date, forScreen: Bool) -> Bool {
        let age = now.timeIntervalSince(notedAt)
        return !forScreen && age >= 0 && age < unlockSeconds
    }

    // MARK: The lock's own prompt

    /* Foxy's lock asks for a face as Foxy comes back (handleBiometric). The
     * page's wake work could ask for the seed in the same few milliseconds,
     * before the lock's approval was noted, and then the keychain put up its
     * own Face ID: that one was answered, the lock's lost the race, and the
     * lock screen stayed up for a second face (seen in a phone log). So while
     * the lock is asking, a read that an unlock may cover waits for its
     * answer — yes, no or cancel — and then reads with the approval if there
     * is one, else asks as it always did. Never longer than `lockWaitSeconds`,
     * never on the main queue, and never for the words screen, which always
     * asks. */
    static let lockWaitSeconds: TimeInterval = 60
    private static var lockAsking: (token: Int, since: Date)?
    private static var lockAskingCount = 0
    private static let lockGate = NSCondition()

    /// The lock's prompt is up. The token ends this prompt and no later one.
    @discardableResult
    static func lockPromptBegan(now: Date = Date()) -> Int {
        lockGate.lock(); defer { lockGate.unlock() }
        lockAskingCount += 1
        lockAsking = (lockAskingCount, now)
        return lockAskingCount
    }

    /// The lock's prompt was answered: yes (its approval already noted), no, or cancelled.
    static func lockPromptAnswered(_ token: Int) {
        lockGate.lock(); defer { lockGate.unlock() }
        if lockAsking?.token == token { lockAsking = nil }
        lockGate.broadcast()
    }

    /// The rule: a read other than the words screen waits while the lock has
    /// been asking for less than `lockWaitSeconds`.
    static func waitsForLock(askingSince: Date?, now: Date, forScreen: Bool) -> Bool {
        guard let since = askingSince, !forScreen else { return false }
        let age = now.timeIntervalSince(since)
        return age >= 0 && age < lockWaitSeconds
    }

    /// Blocks until the lock's prompt is answered or out of time. Whether it waited.
    @discardableResult
    static func awaitLockAnswer(forScreen: Bool) -> Bool {
        if Thread.isMainThread { return false }
        lockGate.lock(); defer { lockGate.unlock() }
        var waited = false
        while let asking = lockAsking,
              waitsForLock(askingSince: asking.since, now: Date(), forScreen: forScreen) {
            if !waited { print("[foxy] seed: waiting for the lock's answer") }
            waited = true
            _ = lockGate.wait(until: asking.since.addingTimeInterval(lockWaitSeconds))
        }
        return waited
    }

    // MARK: What stands in front of the seed

    /// How the person asked for the seed to be kept (the SECURE FOXY card).
    ///
    /// `device` is what an installation with no recorded choice is taken to
    /// be, and what every Foxy did before there was a choice. A NEW
    /// installation records `none` on its first run (FoxyWebView, the install
    /// marker), so it starts unguarded and its user turns the guard on: the seed lives behind `.userPresence`, so reading it is Face ID
    /// or the phone's passcode. `none` keeps it in the older item, which the
    /// phone's own lock screen protects and nothing else — anyone holding the
    /// phone unlocked can spend what is in Foxy. That is offered as a choice;
    /// it is never the default and never arrived at by accident.
    enum Protection: String {
        case device
        case none
    }

    private static let protectionKey = "foxy.seed.protection"

    static var protection: Protection {
        get {
            guard let raw = UserDefaults.standard.string(forKey: protectionKey),
                  let mode = Protection(rawValue: raw) else { return .device }
            return mode
        }
        set { UserDefaults.standard.set(newValue.rawValue, forKey: protectionKey) }
    }

    /// Move the saved seed to `mode`, or say why it did not.
    ///
    /// The order never leaves the phone without a seed: it is read first, then
    /// written where it is going, then read back from there, and only then is
    /// the copy it came from deleted. A step that fails stops the rest, and the
    /// seed is still wherever it was.
    ///
    /// Going to `.none` reads the seed from behind Face ID, so the person
    /// proves the phone is theirs before the guard comes off. Going to
    /// `.device` needs no proof: putting a lock on is not a thing to defend.
    static func setProtection(_ mode: Protection) -> String? {
        guard mode != protection || mode == .device else { return nil }
        guard passcodeSet || mode == .none else {
            return "This phone has no passcode, so there is no Face ID or passcode to ask for."
        }
        /* Taking the guard off never rides an earlier unlock (audit finding).
         * `seedProtect` has no native confirmation of its own — the page draws
         * the "are you sure" — so this read is the only thing a script in the
         * page cannot answer for the person. Through `context(...)` it took a
         * Face ID unlock's approval when one was still unused, and the guard
         * came off without a prompt. `forScreen` is the rule the words screen
         * already has: always ask. */
        let ctx = context(mode == .none
                          ? "Take Face ID off your wallet"
                          : "Put Face ID in front of your wallet", forScreen: mode == .none)
        let words: String
        switch read(ctx) {
        case .found(let saved): words = saved
        case .absent: 
            // nothing saved yet; the choice still stands for the seed to come
            protection = mode
            return nil
        case .failed(let why): return why
        }

        switch mode {
        case .device:
            /* Put back what it was, not `.none`.
             *
             * On a failure this recorded `.none` whatever it had been — and
             * for the KEEP FACE ID path it had been `.device`. The seed stays
             * in the protected item, so from then on write() uses the plain
             * item and read() still prefers the protected one: two seeds, and
             * a replace would report success while the wallet went on deriving
             * from the old one. */
            /* (outside audit #3, Android M4 parity) recorded only once the copy behind Face ID is in and read back: a failure,
             * or Foxy stopped mid-way, leaves the choice as it was (`protect` does not read it) */
            if let problem = protect(words, ctx) { return problem }
            protection = .device
        case .none:
            // written and read back before anything is deleted
            if let problem = SeedStore.writeSeed(words, replace: true) { return problem }
            guard case .found(let back) = SeedStore.read(key: SeedStore.mnemonicKey), back == words else {
                return "the seed did not read back, so nothing was changed"
            }
            protection = .none
            SeedStore.delete(key: SeedStore.protectedKey)
            SeedStore.delete(key: SeedStore.heldKey)
            if SeedStore.exists(key: SeedStore.protectedKey) != false {
                // the same words in both places: harmless until a replace, which removes it (write)
                print("[foxy] seed: the copy behind Face ID could not be removed; it holds the same words")
            }
        }
        forgetNativeSeed(keepingCandidate: nil)
        print("[foxy] seed: now kept with protection \(mode.rawValue)")
        return nil
    }

    /// From the protected item; else from the older one, moved across on the way.
    private static func read(_ ctx: LAContext) -> Answer {
        let protected = SeedStore.readProtected(key: SeedStore.protectedKey, context: ctx)
        if case .found = protected, case .absent = SeedStore.read(key: SeedStore.heldKey) {
            // moved before the note existed: write it now, while the passcode is set
            _ = SeedStore.save("yes", key: SeedStore.heldKey)
        }
        if let answer = protectedAnswer(protected) { return answer }
        // Only asked when it matters, and a note that cannot be read counts as
        // there: an unreadable keychain is never a phone with nothing hidden.
        let passcode = passcodeSet
        let hidden: Bool = {
            guard !passcode else { return false }
            if case .absent = SeedStore.read(key: SeedStore.heldKey) { return false }
            return true
        }()
        switch olderStep(SeedStore.read(key: SeedStore.mnemonicKey), passcodeSet: passcode, hidden: hidden) {
        case .answer(let answer):
            if case .failed = answer, hidden {
                print("[foxy] seed: behind a passcode this phone no longer has; nothing is made or written")
            }
            return answer
        case .keep(let words):
            print("[foxy] seed: this phone has no passcode, so the seed stays in the older keychain item")
            return .found(words)
        case .move(let words):
            /* Unless the person asked for nothing in front of it. Without this
             * the choice could not stick: the seed would be written to the
             * older item and the very next read would move it straight back
             * behind Face ID, which is what this branch is for. */
            if protection == .none {
                return .found(words)
            }
            if let problem = protect(words, ctx) {
                print("[foxy] seed: not moved behind Face ID (\(problem)); it is still where it was")
            } else {
                print("[foxy] seed: moved behind Face ID or the passcode")
            }
            return .found(words)
        }
    }

    // MARK: The rules, apart from the keychain (FoxyTests/SeedVaultTests.swift)

    /// What the protected item's answer settles: the seed, or a failure. Nil
    /// when it holds nothing, and the older item is asked next.
    static func protectedAnswer(_ result: SeedStore.ReadResult) -> Answer? {
        switch result {
        case .found(let words): return .found(words)
        case .failed(let status): return .failed(describe(status))
        case .absent: return nil
        }
    }

    enum OlderStep: Equatable {
        /// The read's answer, as it is.
        case answer(Answer)
        /// A seed on a phone with no passcode: it stays in the older item.
        case keep(String)
        /// A seed to move behind Face ID or the passcode.
        case move(String)
    }

    static let hiddenBehindPasscode =
        "the seed was saved behind this phone's passcode, which is no longer set. Set a passcode again to open this wallet"

    /// After the protected item held nothing. `hidden`: there is no passcode,
    /// and the note says a seed was put behind one. Then the protected item's
    /// "nothing" cannot be believed, and with nothing in the older item either
    /// the answer is a failure, never "no seed": "no seed" makes the page write
    /// a new one, over a seed the person cannot see (audit I10).
    static func olderStep(_ result: SeedStore.ReadResult, passcodeSet: Bool, hidden: Bool) -> OlderStep {
        switch result {
        case .absent:
            return .answer(hidden ? .failed(hiddenBehindPasscode) : .absent)
        case .failed(let status):
            return .answer(.failed(describe(status)))
        case .found(let words):
            return passcodeSet ? .move(words) : .keep(words)
        }
    }

    enum WriteStep: Equatable {
        case refuse(String)
        /// A different saved seed, with replace asked for: only with a yes.
        case askToReplace
        case write
    }

    /// The write rules against what the read found: a keychain that did not
    /// answer is never written blind, and a different saved seed is replaced
    /// only when the page asked and the person says yes.
    static func writeStep(current: Answer, words: String, replace: Bool) -> WriteStep {
        switch current {
        case .failed(let why):
            return .refuse("The keychain did not answer (\(why)), so nothing was written.")
        case .found(let existing) where existing != words && !replace:
            return .refuse("A different seed is already saved on this phone. Foxy did not replace it.")
        case .found(let existing) where existing != words:
            return .askToReplace
        default:
            return .write
        }
    }

    /// Written to the protected item, read back through the same approval, and
    /// only then the older copy deleted. Nil when done.
    ///
    /// The note that a seed is behind the passcode is written first, and never
    /// taken back here: a seed there with no note is the case the note exists
    /// to catch, while a note with no seed only makes a phone whose passcode is
    /// later removed refuse to make a new seed until it has one again.
    private static func protect(_ words: String, _ ctx: LAContext) -> String? {
        guard SeedStore.save("yes", key: SeedStore.heldKey) else {
            return "the keychain refused the note that the seed is behind the passcode"
        }
        guard SeedStore.saveProtected(words, key: SeedStore.protectedKey, context: ctx) else {
            return "the keychain refused the write"
        }
        /* The write is confirmed without asking the person anything.
         *
         * This used to read the seed straight back to compare it — and reading
         * an item behind Face ID *is* the prompt, so making a wallet put one up
         * on the very first launch, before there was anything to protect
         * ("I deleted app from phone and installed again,
         * asked at the first open"). The quiet read still compares the words
         * whenever the context already carries approval — a restore, where the
         * person has just unlocked — and otherwise settles for the keychain
         * saying the item is there behind them.
         *
         * What that gives up: a keychain that reports a successful write but
         * stored the wrong bytes would not be caught here. It is caught at the
         * first read instead — the words would not parse as a mnemonic, the
         * seed reads as failed, and connect refuses rather than building a
         * wallet on it. */
        switch SeedStore.readProtectedQuietly(key: SeedStore.protectedKey, context: ctx) {
        case .found(let back) where back == words: break
        case .locked: break
        case .found, .absent, .failed: return "it did not read back"
        }
        SeedStore.delete(key: SeedStore.mnemonicKey)
        return nil
    }

    /// A seed write: a new seed (seedCreate), words the page still held from
    /// before the keychain (seedMigrate), or typed words on a restore
    /// (seedAdopt). SeedStore's
    /// rules, against whichever item holds the seed: a different saved seed is
    /// never replaced unless asked, and a keychain that cannot be read is never
    /// written blind. Blocks while iOS asks; call it off the main queue.
    /// A different saved seed is replaced only if `confirmReplace` says yes;
    /// FoxyBridge asks the person in an alert iOS draws. Off the main queue.
    ///
    /// After any write attempt the kept seed is forgotten (all typed words but
    /// `keepCandidate` with it), whatever the keychain answered. A write that
    /// reports a problem is read again: if the keychain holds the new words after
    /// all (the phone locked between the write and its read-back), it is a
    /// success, and the caller finishes the change (review M7).
    static func write(_ words: String, replace: Bool, keepCandidate: String? = nil,
                      confirmReplace: () -> Bool = { false }) -> String? {
        let ctx = context("Save your wallet's seed")
        let current = read(ctx)
        switch writeStep(current: current, words: words, replace: replace) {
        case .refuse(let why):
            if why.hasPrefix("A different seed") { print("[foxy] seed write refused: a different seed is already saved") }
            return why
        case .askToReplace:
            guard confirmReplace() else {
                print("[foxy] seed replace declined")
                return "The saved seed was not replaced."
            }
        case .write:
            break
        }
        // the older item on a phone with no passcode, or where the person asked
        // for nothing in front of the seed; the rule above has already run against it
        let attempt = (passcodeSet && protection == .device)
            ? protect(words, ctx)
            : writePlain(words, inForce: { if case .found(let w) = current { return w } else { return nil } }())
        // secrets from the words replaced would be the old wallet's, and a write
        // that failed may still have landed
        forgetNativeSeed(keepingCandidate: keepCandidate)
        let problem = writeOutcome(problem: attempt, words: words) { read(ctx) }
        if let attempt, problem == nil {
            print("[foxy] seed write reported a problem (\(attempt)), but the keychain holds the new words")
        }
        if problem == nil { noteSeedChanged() }
        return problem
    }

    /// The older item, and nothing left behind Face ID.
    ///
    /// `read` asks the protected item first and believes it. A copy left there
    /// — a delete that failed when the guard came off, or on a reinstall —
    /// would go on answering with the OLD words after a replace wrote the new
    /// ones here: the replace reports success, the counters go aside, and the
    /// wallet derives from the seed it was told it had replaced (audit
    /// finding; the same two-seeds trap `setProtection` documents for its
    /// own failure path). So the copy goes with the write, and a copy that will
    /// not go is a write that did not happen.
    ///
    /// `inForce`: the words read before the write, the seed in force. A copy behind Face ID that will not go leaves
    /// them in force (`read` asks it first), and the new words just written here had already noted their tag as the
    /// seed's (StoreSeedTag): the next launch then found the store "different" and stopped the wallet. So the words
    /// in force are put back here, which notes their tag again; where even that is refused, their tag is noted alone
    /// (STR-H2). The copy is not deleted before the write: a write that then failed would leave no seed at all.
    static func writePlain(_ words: String, inForce: String?) -> String? {
        if let problem = SeedStore.writeSeed(words, replace: true) { return problem }
        guard SeedStore.exists(key: SeedStore.protectedKey) != false else { return nil }
        SeedStore.delete(key: SeedStore.protectedKey)
        guard SeedStore.exists(key: SeedStore.protectedKey) == false else {
            if let inForce, inForce != words, SeedStore.writeSeed(inForce, replace: true) != nil {
                SeedStore.seedItemWritten?(inForce)
            }
            return "an older copy of the seed behind Face ID could not be removed, so the saved seed was not changed"
        }
        SeedStore.delete(key: SeedStore.heldKey)
        return nil
    }

    /// Begins a write's problem when the keychain, read again, would not say what it holds (it failed, or found no seed
    /// at all): the words may be there. seedAdopt answers such a problem as a write that happened
    /// (SeedActions.replacedUnchecked); the page marks every proof it holds (review 2026-11-20 round 3, H1-bis).
    static let unknownOutcome = "the keychain could not say whether the words were written: "

    /// A write's answer: its problem, unless reading the keychain again finds the
    /// words it was writing. `readBack` runs only after a problem. Another seed found there: not written, the problem
    /// as it is. Nothing read (a failure, or no seed): not known, the problem after `unknownOutcome`.
    static func writeOutcome(problem: String?, words: String, readBack: () -> Answer) -> String? {
        guard let problem else { return nil }
        switch readBack() {
        case .found(let now) where now == words: return nil
        case .found: return problem
        case .absent, .failed: return unknownOutcome + problem
        }
    }

    /// The seed items deleted, and true only when no seed is left there: each
    /// delete is checked by asking, without reading, whether the item is still
    /// there (review L5). The note that a seed is behind the passcode
    /// goes only once the seed has.
    @discardableResult
    static func delete() -> Bool {
        forgetNativeSeed()
        let keys = [SeedStore.protectedKey, SeedStore.mnemonicKey]
        let deleted = keys.map { SeedStore.delete(key: $0) }
        let left = keys.map { SeedStore.exists(key: $0) }
        guard seedGone(deleted: deleted, stillThere: left) else {
            print("[foxy] seed delete: the seed is still there (deleted \(deleted), there \(left))")
            return false
        }
        if !SeedStore.delete(key: SeedStore.heldKey) {
            print("[foxy] seed delete: the note that a seed is behind the passcode was not deleted")
        }
        noteSeedChanged()
        return true
    }

    /// No seed item is left: every one answered "not found" after its delete.
    /// One still there, or one the keychain would not say about, is a seed not deleted.
    static func seedGone(deleted: [Bool], stillThere: [Bool?]) -> Bool {
        deleted.count == stillThere.count && stillThere.allSatisfy { $0 == false }
    }

    static func noteSeedChanged() {
        SeedStore.forgetLists()
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: seedChanged, object: nil)
        }
    }

    /// Replacing the seed, after the person's yes in the Replace alert: Face ID
    /// or the device passcode, asked by iOS (review M8). A pasted
    /// lure can lead someone to tap an alert; it cannot give their passcode. A
    /// phone with no passcode has nothing to ask, and the alert's yes stands.
    /// Blocks while iOS asks; never on the main queue. No answer in two minutes is no.
    static func deviceOwnerApproves(reason: String) -> Bool {
        let ctx = LAContext()
        var unavailable: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &unavailable) else {
            if unavailable?.code == LAError.passcodeNotSet.rawValue {
                print("[foxy] seed change: no passcode on this phone to ask for")
                return true
            }
            print("[foxy] seed change: Face ID or the passcode cannot be asked (\(unavailable?.code ?? 0)); nothing changed")
            return false
        }
        final class Answer: @unchecked Sendable {
            let lock = NSLock()
            var yes = false
        }
        let answer = Answer()
        let answered = DispatchSemaphore(value: 0)
        ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: localize(reason)) { ok, _ in
            answer.lock.lock()
            answer.yes = ok
            answer.lock.unlock()
            answered.signal()
        }
        if answered.wait(timeout: .now() + ownerAnswerWait) == .timedOut {
            ctx.invalidate()
            print("[foxy] seed change: no Face ID or passcode in \(Int(ownerAnswerWait))s, taken as no")
            return false
        }
        answer.lock.lock(); defer { answer.lock.unlock() }
        // the second half of a replace, beside the alert's answer, so a changed seed
        // in the log always shows both yeses that allowed it
        print("[foxy] seed change: Face ID or the passcode \(answer.yes ? "approved" : "declined")")
        return answer.yes
    }

    static let ownerAnswerWait: TimeInterval = 120

    static func describe(_ status: OSStatus) -> String {
        switch status {
        case errSecUserCanceled: return "Face ID or the passcode was cancelled"
        case errSecAuthFailed: return "Face ID or the passcode did not match"
        case errSecInteractionNotAllowed: return "the phone is locked"
        case errSecItemNotFound: return "nothing is kept under that name"
        case errSecNotAvailable: return "the keychain is not available"
        case errSecMissingEntitlement: return "this build may not use that keychain"
        default: return "status \(status)"
        }
    }
}

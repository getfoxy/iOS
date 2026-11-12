import XCTest
import LocalAuthentication
@testable import Foxy

/// The seed's tag as a cold launch knows it (Foxy/Keychain/StoreSeedTag.swift): from the keychain note written with
/// every seed item this build writes or deletes, checked against when the seed items were last written. A keychain
/// of the test's own stands in for the phone's (a Mac's login keychain is never touched). Runs in FoxyTests and in
/// tools/nativetests.
final class StoreSeedTagTests: XCTestCase {

    private let wordsA = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
    private let wordsB = "legal winner thank year wave sausage worth useful legal winner thank yellow"

    /// The phone's keychain as the note sees it: the seed items' dates, and the note.
    private final class Phone {
        var stamp: StoreSeedTag.Stamp = .noSeed
        var note: StoreSeedTag.Note?
        var clock = 1_000.0
        /// The keychain refuses the note's writes (B10 in the fix notes).
        var refuseNote = false
        /// A seed item written (by this build or another): a new date.
        func write() { clock += 1; stamp = .at("foxy.seed.v2@\(clock)") }
        func delete() { stamp = .noSeed }
    }
    private var phone = Phone()
    private var saved: StoreSeedTag.Keychain!

    override func setUp() {
        saved = StoreSeedTag.keychain
        phone = Phone()
        let p = phone
        StoreSeedTag.keychain = .init(stamp: { p.stamp }, read: { p.note }, write: { if p.refuseNote { return false }; p.note = $0; return true })
        StoreSeedTag.sink = nil
        StoreSeedTag.fill = nil
        coldLaunch()
    }

    override func tearDown() {
        StoreSeedTag.keychain = saved
        StoreSeedTag.forgetForTests()
    }

    /// A new app process: nothing in memory, only the keychain.
    private func coldLaunch() { StoreSeedTag.forgetForTests() }

    private func tag(_ words: String) throws -> String {
        try XCTUnwrap(StoreSeedTag.tag(try NUT13.seed(mnemonic: words)))
    }

    /// This build makes a seed (SeedStore's write hook, then seedChanged), as the app does.
    private func thisBuildWrites(_ words: String) throws {
        phone.write()
        SeedStore.seedItemWritten?(words)
        StoreSeedTag.changed(try NUT13.seed(mnemonic: words))
    }

    override func invokeTest() {
        StoreSeedTag.install()
        defer { SeedStore.seedItemWritten = nil; SeedStore.seedItemDeleted = nil }
        super.invokeTest()
    }

    /// A rollback of the old store with the same seed: a cold launch, before any page has read the seed, knows the
    /// seed is the file's. Before, the tag was known only after a seed action in the same process, so every cold
    /// launch said "none" and the rollback was stopped as two wallets for ever.
    func testAColdLaunchKnowsTheSeedIsTheFiles() throws {
        try thisBuildWrites(wordsA)
        let fileTag = try tag(wordsA)
        coldLaunch()
        XCTAssertEqual(StoreSeedTag.against(fileTag: fileTag), "same")
        XCTAssertEqual(StoreSeedTag.current(), fileTag)
    }

    /// The seed replaced by this build: the next cold launch knows it is not the file's.
    func testASeedThisBuildReplacedIsDifferentAtTheNextColdLaunch() throws {
        try thisBuildWrites(wordsA)
        let fileTag = try tag(wordsA)
        try thisBuildWrites(wordsB)
        coldLaunch()
        XCTAssertEqual(StoreSeedTag.against(fileTag: fileTag), "different")
    }

    /// An older build erases the wallet and makes a new seed (its writes do not tell the note): the seed items' date
    /// moves and the note's does not, so the seed is not the file's. Before, a cold launch said "none" and the erased
    /// wallet was loaded again.
    func testASeedAnOlderBuildWroteIsNeverTheSame() throws {
        try thisBuildWrites(wordsA)
        let fileTag = try tag(wordsA)
        phone.delete()                          // the older build's ERASE (no hook)
        coldLaunch()
        XCTAssertEqual(StoreSeedTag.against(fileTag: fileTag), "different", "erased under the file")
        phone.write()                           // and its new wallet
        coldLaunch()
        XCTAssertEqual(StoreSeedTag.against(fileTag: fileTag), "unknown", "a new seed under the file: never same")
        XCTAssertNil(StoreSeedTag.current(), "a tag the note cannot vouch for is never handed to a new file")
        // the launch's stop asks for one approved read: the seed there now decides
        StoreSeedTag.seen(try NUT13.seed(mnemonic: wordsB))
        XCTAssertEqual(StoreSeedTag.against(fileTag: fileTag), "different", "the read says another seed")
        coldLaunch()
        XCTAssertEqual(StoreSeedTag.against(fileTag: fileTag), "different", "and the mended note says so at every launch after")
    }

    /// B10 in the fix notes: the same words written again by this build, and the note misses that one write (Foxy
    /// killed between the keychain's write and the hook, or the note's write refused). Before, every cold launch said
    /// "different" for good and the holder's own wallet was stopped as another seed's. The date that moved is
    /// "unknown"; one read of the seed (the stop's CHECK) mends the note, and the launches after say "same".
    func testTheSameWordsWithANoteThatMissedAWriteAreUnknownAndOneReadMendsThem() throws {
        for how in ["killed before the hook", "the note's write refused"] {
            phone = Phone()
            let p = phone
            StoreSeedTag.keychain = .init(stamp: { p.stamp }, read: { p.note }, write: { if p.refuseNote { return false }; p.note = $0; return true })
            try thisBuildWrites(wordsA)
            let fileTag = try tag(wordsA)
            if how == "killed before the hook" {
                phone.write()                               // the item written again; the process dies before the hook
            } else {
                phone.refuseNote = true
                phone.write(); SeedStore.seedItemWritten?(wordsA)
                phone.refuseNote = false
            }
            for _ in 1...3 {
                coldLaunch()
                XCTAssertEqual(StoreSeedTag.against(fileTag: fileTag), "unknown", how)
            }
            StoreSeedTag.seen(try NUT13.seed(mnemonic: wordsA))   // CHECK: one approved read
            XCTAssertEqual(StoreSeedTag.against(fileTag: fileTag), "same", how)
            for _ in 1...2 {
                coldLaunch()
                XCTAssertEqual(StoreSeedTag.against(fileTag: fileTag), "same", how + ": the note is mended for the launches after")
            }
        }
    }

    /// What cannot be said is "none", never "same": no note yet (a phone coming from an older build), a keychain that
    /// will not give the items' dates, a file with no tag.
    func testWhatCannotBeSaidIsNone() throws {
        let fileTag = try tag(wordsA)
        phone.write()
        XCTAssertEqual(StoreSeedTag.against(fileTag: fileTag), "none", "never noted")
        try thisBuildWrites(wordsA)
        coldLaunch()
        phone.stamp = .unreadable
        XCTAssertEqual(StoreSeedTag.against(fileTag: fileTag), "none", "the dates kept back")
        XCTAssertEqual(StoreSeedTag.against(fileTag: ""), "none", "a file with no tag")
        XCTAssertEqual(StoreSeedTag.against(fileTag: nil), "none")
    }

    /// A seed read for something else mends a note that had fallen behind, so the next cold launch knows.
    func testASeedReadMendsTheNote() throws {
        phone.write()                           // an older build's seed, never noted
        let seed = try NUT13.seed(mnemonic: wordsA)
        var filled: [String] = []
        StoreSeedTag.fill = { filled.append($0) }
        StoreSeedTag.seen(seed)
        coldLaunch()
        XCTAssertEqual(StoreSeedTag.against(fileTag: try tag(wordsA)), "same")
        XCTAssertEqual(filled, [try tag(wordsA)])
    }

    /// The seed deleted by this build (ERASE): the note says no seed, and the file follows (sink nil).
    func testERASEIsNotedAndTheFileFollows() throws {
        try thisBuildWrites(wordsA)
        var sunk: [String?] = []
        StoreSeedTag.sink = { sunk.append($0) }
        phone.delete()
        SeedStore.seedItemDeleted?()
        StoreSeedTag.changed(nil)
        XCTAssertEqual(phone.note?.tag, nil)
        XCTAssertEqual(phone.note?.stamp, "-")
        XCTAssertEqual(sunk.count, 1)
        XCTAssertNil(sunk.first ?? "x")
    }

    /// A move between the two seed items by this build (the older item removed after the protected one is written):
    /// the tag stays and the date follows, so the next cold launch still says "same".
    func testAMoveBetweenTheSeedItemsKeepsTheTag() throws {
        try thisBuildWrites(wordsA)
        phone.write()
        SeedStore.seedItemWritten?(wordsA)       // written to the other item
        phone.write()
        SeedStore.seedItemDeleted?()             // the older one removed: one item left, its date
        coldLaunch()
        XCTAssertEqual(StoreSeedTag.against(fileTag: try tag(wordsA)), "same")
    }

    // MARK: The wires, through the real SeedStore on a keychain of the test's own (SeedStore.calls)

    /// A keychain in memory behind SeedStore's own calls: items by account, each with its date; a protected item's
    /// date can be kept back as the phone may keep it.
    private final class Memory {
        var items: [String: (data: Data, date: Date)] = [:]
        var clock = Date(timeIntervalSince1970: 2_000)
        var keepDatesBack = false
        func calls() -> SeedStore.Calls {
            func account(_ q: CFDictionary) -> String { ((q as NSDictionary)[kSecAttrAccount as String] as? String) ?? "" }
            return SeedStore.Calls(
                update: { q, change in
                    let k = account(q)
                    guard self.items[k] != nil, let d = (change as NSDictionary)[kSecValueData as String] as? Data else { return errSecItemNotFound }
                    self.clock += 1; self.items[k] = (d, self.clock); return errSecSuccess
                },
                add: { q in
                    let k = account(q)
                    guard self.items[k] == nil, let d = (q as NSDictionary)[kSecValueData as String] as? Data else { return errSecDuplicateItem }
                    self.clock += 1; self.items[k] = (d, self.clock); return errSecSuccess
                },
                delete: { q in self.items.removeValue(forKey: account(q)) == nil ? errSecItemNotFound : errSecSuccess },
                copy: { q, out in
                    let k = account(q)
                    guard let item = self.items[k] else { return errSecItemNotFound }
                    let d = q as NSDictionary
                    if (d[kSecReturnData as String] as? Bool) == true { out?.pointee = item.data as CFData; return errSecSuccess }
                    if self.keepDatesBack && SeedStore.isSeedItem(k) { return errSecInteractionNotAllowed }
                    out?.pointee = [kSecAttrModificationDate as String: item.date] as CFDictionary
                    return errSecSuccess
                })
        }
    }

    /// The app's own keychain path end to end: SeedStore's writes and deletes of either seed item tell the note
    /// (B17 in the fix notes: with any of these hooks taken out every test was green), the note is the app's own
    /// (liveStamp, liveRead, liveWrite), and a cold launch reads it as the launch does.
    func testEveryWriteAndDeleteOfASeedItemReachesTheNote() throws {
        let memory = Memory()
        let savedCalls = SeedStore.calls
        SeedStore.calls = memory.calls()
        StoreSeedTag.keychain = .init(stamp: StoreSeedTag.liveStamp, read: StoreSeedTag.liveRead, write: StoreSeedTag.liveWrite)
        defer { SeedStore.calls = savedCalls }
        let a = try tag(wordsA), b = try tag(wordsB)

        XCTAssertTrue(SeedStore.save(wordsA, key: SeedStore.mnemonicKey))
        coldLaunch()
        XCTAssertEqual(StoreSeedTag.against(fileTag: a), "same", "a plain write tells the note")

        XCTAssertTrue(SeedStore.saveProtected(wordsB, key: SeedStore.protectedKey, context: LAContext()))
        coldLaunch()
        XCTAssertEqual(StoreSeedTag.liveRead()?.tag, b, "a protected write tells the note")
        XCTAssertEqual(StoreSeedTag.against(fileTag: b), "same")

        XCTAssertTrue(SeedStore.delete(key: SeedStore.mnemonicKey))
        coldLaunch()
        XCTAssertEqual(StoreSeedTag.against(fileTag: b), "same", "a delete with one item left keeps the tag at the item's date")

        XCTAssertTrue(SeedStore.deleteIfPresent(key: SeedStore.protectedKey))
        coldLaunch()
        XCTAssertEqual(StoreSeedTag.liveRead(), StoreSeedTag.Note(tag: nil, stamp: "-"), "the last item deleted: the note says no seed")
        XCTAssertEqual(StoreSeedTag.against(fileTag: b), "different")

        // a write the note never hears of (an older build's) is never "same"
        XCTAssertTrue(SeedStore.save(wordsA, key: SeedStore.mnemonicKey))
        memory.items[SeedStore.mnemonicKey]?.date += 5
        coldLaunch()
        XCTAssertEqual(StoreSeedTag.against(fileTag: a), "unknown")
    }

    /// The phone may keep a protected item's date back (asked quietly): then the note cannot vouch, the launch says
    /// "none", and the first approved read of the seed in the session decides (StoreLaunch's fill; StoreSeedWireTests).
    func testADateKeptBackSaysNoneAndTheReadStillReachesTheFile() throws {
        let memory = Memory()
        memory.keepDatesBack = true
        let savedCalls = SeedStore.calls
        SeedStore.calls = memory.calls()
        StoreSeedTag.keychain = .init(stamp: StoreSeedTag.liveStamp, read: StoreSeedTag.liveRead, write: StoreSeedTag.liveWrite)
        defer { SeedStore.calls = savedCalls }
        XCTAssertTrue(SeedStore.saveProtected(wordsA, key: SeedStore.protectedKey, context: LAContext()))
        coldLaunch()
        XCTAssertEqual(StoreSeedTag.against(fileTag: try tag(wordsA)), "none")
        var filled: [String] = []
        StoreSeedTag.fill = { filled.append($0) }
        StoreSeedTag.seen(try NUT13.seed(mnemonic: wordsB))
        XCTAssertEqual(filled, [try tag(wordsB)], "the seed read reaches the file, which stops the session when it is not the file's")
    }

    #if os(iOS)
    /// The phone's keychain gives an item's date without reading it and without asking (a plain item here: the
    /// simulator has no passcode for an item behind Face ID, which is the phone run's to show).
    func testTheKeychainGivesAnItemsDateWithoutReadingIt() throws {
        let key = "foxy.test.seedtag." + UUID().uuidString
        defer { SeedStore.delete(key: key) }
        guard case .success(nil) = SeedStore.modified(key: key) else { return XCTFail("an item that is not there has a date") }
        XCTAssertTrue(SeedStore.save("x", key: key))
        guard case .success(let first?) = SeedStore.modified(key: key) else { return XCTFail("no date for a plain item") }
        Thread.sleep(forTimeInterval: 1.1)
        XCTAssertTrue(SeedStore.save("y", key: key))
        guard case .success(let second?) = SeedStore.modified(key: key) else { return XCTFail("no date after a write") }
        XCTAssertGreaterThan(second, first, "a write moves the date")
    }
    #endif

    /// A read that found no seed at all (the launch's CHECK stop): the file's tag is "different" from then on in this
    /// process, so the launch run again gives the stop for a seed that is not the file's; and no tag is known.
    func testNoSeedSeenMakesTheFilesTagDifferent() throws {
        try thisBuildWrites(wordsA)
        let fileTag = try tag(wordsA)
        phone.stamp = .unreadable                                 // the keychain keeps the date back
        coldLaunch()
        XCTAssertEqual(StoreSeedTag.against(fileTag: fileTag), "none")
        StoreSeedTag.seenNone()
        XCTAssertEqual(StoreSeedTag.against(fileTag: fileTag), "different")
        XCTAssertNil(StoreSeedTag.current())
        try thisBuildWrites(wordsA)                               // a seed made since: known again
        XCTAssertEqual(StoreSeedTag.against(fileTag: fileTag), "same")
    }

    /// A new wallet at stage 2 or 3 asks whether the keychain holds a seed item or this note: only a definite "no seed
    /// item" with no note says neither. After ERASE the note stays (no tag), so an erased phone is not a new one.
    func testTheKeychainSaysNeitherSeedNorNoteOnlyOnANewPhone() throws {
        XCTAssertFalse(StoreSeedTag.keptOnPhone(), "nothing at all")
        try thisBuildWrites(wordsA)
        XCTAssertTrue(StoreSeedTag.keptOnPhone(), "a seed and its note")
        phone.delete()
        SeedStore.seedItemDeleted?()
        XCTAssertNotNil(phone.note)
        XCTAssertTrue(StoreSeedTag.keptOnPhone(), "the seed gone, its note left")
        phone.note = nil
        phone.write()
        XCTAssertTrue(StoreSeedTag.keptOnPhone(), "a seed with no note (an older build's phone)")
        phone.stamp = .unreadable
        XCTAssertTrue(StoreSeedTag.keptOnPhone(), "a keychain that will not say")
    }
}

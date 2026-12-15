import XCTest
import UserNotifications
@testable import Foxy

/// SOMETHING NEW on the phone (Foxy/Notify/SomethingNew.swift, SomethingNewWake.swift), with stand-ins for iOS's notification
/// centre, its push registration and the relay: nothing leaves the phone but the registration and its removal; turned off,
/// the relay is told; a run never starts while it is off; no notification when nothing is new, one when something is, and
/// never twice for the same finding. Needs the app (FoxyTests on the simulator).
final class SomethingNewTests: XCTestCase {
    final class Center: SomethingNew.Center {
        var state: UNAuthorizationStatus = .notDetermined
        var grants = true
        var asked = 0
        var posted: [UNNotificationRequest] = []
        func status(_ done: @escaping (UNAuthorizationStatus) -> Void) { done(state) }
        func request(_ done: @escaping (Bool) -> Void) { asked += 1; state = grants ? .authorized : .denied; done(grants) }
        func post(_ request: UNNotificationRequest) { posted.append(request) }
        var removed: [[String]] = []
        func removeDelivered(identifiers: [String]) { removed.append(identifiers) }
    }

    private let suite = "foxy.something-new.tests"
    private var center = Center()
    private var sent: [(path: String, body: String)] = []
    private var pushOn = 0, pushOff = 0
    private var kept: (SomethingNew.Center, UserDefaults, (URL, Data, @escaping (Bool) -> Void) -> Void, () -> Bool, String, () -> Void, () -> Void,
                       SomethingNewRules.KeptFile)!
    private var keptPush: (SomethingNewRules.PushFile, () -> String?, () -> Bool)!
    private var folder: URL!
    private let tok = Data(repeating: 0xab, count: 32)
    private let onion = "http://" + String(repeating: "b", count: 56) + ".onion"

    override func setUp() {
        kept = (SomethingNew.center, SomethingNew.store, SomethingNew.send, SomethingNew.torUp, SomethingNew.relayAddress,
                SomethingNew.registerPush, SomethingNew.unregisterPush, SomethingNew.keptFile)
        UserDefaults().removePersistentDomain(forName: suite)
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("foxy-new-tests-\(UUID().uuidString)")
        keptPush = (SomethingNew.pushFile, SomethingNew.seedTag, SomethingNew.inFront)
        SomethingNew.keptFile = SomethingNewRules.KeptFile(url: folder.appendingPathComponent("kept.json"))
        // (outside audit #2) the push file in the test's folder, and a seed tag of the test's own: never the Keychain
        SomethingNew.pushFile = SomethingNewRules.PushFile(url: folder.appendingPathComponent("push.json"))
        SomethingNew.seedTag = { "test-seed" }
        SomethingNew.inFront = { false }
        center = Center()
        sent = []
        pushOn = 0; pushOff = 0
        SomethingNew.center = center
        SomethingNew.store = UserDefaults(suiteName: suite)!
        SomethingNew.relayAddress = onion
        SomethingNew.torUp = { true }
        SomethingNew.registerPush = { [unowned self] in pushOn += 1 }
        SomethingNew.unregisterPush = { [unowned self] in pushOff += 1 }
        SomethingNew.send = { [unowned self] url, body, done in
            sent.append((url.path, String(decoding: body, as: UTF8.self)))
            done(true)
        }
    }

    override func tearDown() {
        SomethingNew.center = kept.0; SomethingNew.store = kept.1; SomethingNew.send = kept.2; SomethingNew.torUp = kept.3
        SomethingNew.relayAddress = kept.4; SomethingNew.registerPush = kept.5; SomethingNew.unregisterPush = kept.6
        SomethingNew.keptFile = kept.7
        SomethingNew.pushFile = keptPush.0; SomethingNew.seedTag = keptPush.1; SomethingNew.inFront = keptPush.2
        try? FileManager.default.removeItem(at: folder)
        UserDefaults().removePersistentDomain(forName: suite)
    }

    private func drain() { for _ in 0..<20 { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) } }

    private func answer(_ op: String) -> String {
        var got = ""
        SomethingNew.handle(op: op) { got = $0 }
        drain()
        return got
    }

    func testOffByDefaultAndNeverRunsWhenOff() {
        XCTAssertFalse(SomethingNew.enabled)
        XCTAssertEqual(answer("status"), "off")
        var ran: Bool?
        SomethingNew.wake("test") { ran = $0 }
        XCTAssertEqual(ran, false, "off: the run ends at once, with nothing done")
        XCTAssertTrue(sent.isEmpty)
        XCTAssertTrue(center.posted.isEmpty)
    }

    func testFirstAskOnceThenOnlyTheRegistrationLeaves() {
        XCTAssertEqual(answer("first"), "ok")
        XCTAssertEqual(center.asked, 1, "iOS's sheet")
        XCTAssertTrue(SomethingNew.enabled)
        XCTAssertEqual(pushOn, 1)
        SomethingNew.tokenArrived(tok)
        drain()
        XCTAssertEqual(sent.map(\.path), ["/r"], "the token, once, to the relay's /r")
        XCTAssertEqual(sent.first?.body, "{\"v\":1,\"t\":\"" + String(repeating: "ab", count: 32) + "\",\"e\":\"s\"}", "the token and nothing else (a Debug build: the sandbox)")
        SomethingNew.tokenArrived(tok)
        drain()
        XCTAssertEqual(sent.count, 1, "the same token is not sent again")
        // a new token: the old one removed, the new one registered
        SomethingNew.tokenArrived(Data(repeating: 0xcd, count: 32))
        drain()
        XCTAssertEqual(sent.map(\.path), ["/r", "/u", "/r"])
    }

    func testAlreadyAllowedTheFirstAskLeavesItOff() {
        center.state = .authorized
        XCTAssertEqual(answer("first"), "skip")
        XCTAssertFalse(SomethingNew.enabled)
        XCTAssertEqual(pushOn, 0)
        XCTAssertEqual(answer("on"), "ok", "the switch turns it on")
        XCTAssertTrue(SomethingNew.enabled)
    }

    func testRefused() {
        center.grants = false
        XCTAssertEqual(answer("on"), "refused")
        XCTAssertFalse(SomethingNew.enabled)
        center.state = .denied
        XCTAssertEqual(answer("on"), "refused", "refused in Settings: the page says how to allow it")
        XCTAssertEqual(center.asked, 1)
        XCTAssertTrue(sent.isEmpty)
    }

    private let look = SomethingNewRules.Look(day: Int(Date().timeIntervalSince1970) / 86_400,
                                              today: [SomethingNewRules.Req(since: 1, keys: Array(repeating: String(repeating: "ab", count: 32), count: 48))],
                                              tomorrow: [])

    func testTurnedOffTheRelayIsToldAndWhatWasKeptGoes() {
        _ = answer("on")
        SomethingNew.tokenArrived(tok)
        SomethingNew.keepLook(look)
        SomethingNew.wrapRead(String(repeating: "e", count: 64))
        SomethingNew.flushWraps()
        drain()
        XCTAssertEqual(SomethingNew.lookAsks(day: look.day).count, 1)
        XCTAssertEqual(SomethingNew.wrapsRead, [String(repeating: "e", count: 64)])
        XCTAssertEqual(answer("off"), "ok")
        XCTAssertFalse(SomethingNew.enabled)
        XCTAssertEqual(pushOff, 1)
        XCTAssertEqual(sent.map(\.path), ["/r", "/u"], "unregistered")
        XCTAssertTrue(SomethingNew.lookAsks(day: look.day).isEmpty && SomethingNew.wrapsRead?.isEmpty == true, "the look's REQs and the wraps read go with it")
        XCTAssertFalse(FileManager.default.fileExists(atPath: SomethingNew.keptFile.url.path))
    }

    func testAnotherSeedsLookIsNeverSent() throws {
        // outside audit #2 OPEN-H5: Replace Seed, and the old seed's look, wraps and told hashes go; the salt stays
        _ = answer("on")
        SomethingNew.keepLook(look)
        XCTAssertTrue(SomethingNew.tell(["q:1"]))
        let salt = try XCTUnwrap(SomethingNew.keptFile.load()).salt
        XCTAssertEqual(SomethingNew.lookAsks(day: look.day).count, 1)
        SomethingNew.seedTag = { "another-seed" }
        SomethingNew.seedIs("another-seed")
        XCTAssertTrue(SomethingNew.lookAsks(day: look.day).isEmpty, "never the old seed's REQs")
        let k = try XCTUnwrap(SomethingNew.keptFile.load())
        XCTAssertEqual(k.salt, salt)
        XCTAssertTrue(k.told.isEmpty && k.look == nil)
        // and a wake with the seed known only then (no sink heard): the same
        SomethingNew.seedTag = { "test-seed" }
        SomethingNew.keepLook(look)
        SomethingNew.seedTag = { "third-seed" }
        XCTAssertTrue(SomethingNew.lookAsks(day: look.day).isEmpty)
    }

    func testNoLookIsSentWithNoSeedKnown() {
        // outside audit #3 IOS-H1: a wake that cannot read the seed's tag (StoreSeedTag nil) sends none of the look's REQs,
        // whichever seed they were kept under; the look stays, for a wake that knows the seed
        _ = answer("on")
        SomethingNew.keepLook(look)
        XCTAssertEqual(SomethingNew.lookAsks(day: look.day).count, 1)
        SomethingNew.seedTag = { nil }
        XCTAssertTrue(SomethingNew.lookAsks(day: look.day).isEmpty, "no seed known: nothing sent")
        // kept while no seed was known (no seed noted): still nothing while none is known
        SomethingNew.keepLook(look)
        XCTAssertTrue(SomethingNew.lookAsks(day: look.day).isEmpty)
        SomethingNew.seedTag = { "test-seed" }
        XCTAssertEqual(SomethingNew.lookAsks(day: look.day).count, 1, "the seed known again: its own look goes")
    }

    func testAnEarlierBuildsFileKeepsWhatWasReadAndTold() throws {
        // review R2: a kept.json of an earlier Build 34 (no seed noted) keeps its wraps read and told hashes at the first listen
        _ = answer("on")
        XCTAssertTrue(SomethingNew.tell(["q:1"]))
        SomethingNew.wrapRead(String(repeating: "e", count: 64))
        SomethingNew.flushWraps()
        var k = try XCTUnwrap(SomethingNew.keptFile.load())
        k.seed = nil
        k.look = look
        SomethingNew.keptFile.save(k)
        SomethingNew.keepLook(look)
        let after = try XCTUnwrap(SomethingNew.keptFile.load())
        XCTAssertEqual(after.seed, "test-seed")
        XCTAssertEqual(after.wraps, [String(repeating: "e", count: 64)])
        XCTAssertEqual(after.told, k.told)
        XCTAssertFalse(SomethingNew.tell(["q:1"]), "nothing told again")
        XCTAssertEqual(SomethingNew.lookAsks(day: look.day).count, 1)
    }

    func testTheTokenAndLedgerLeaveUserDefaults() throws {
        // outside audit #2 M12: an earlier build's copies move into the push file, out of backups, and leave UserDefaults
        let hex = String(repeating: "ab", count: 32)
        SomethingNew.store.set(hex, forKey: SomethingNew.tokenKey)
        SomethingNew.store.set(try JSONEncoder().encode(SomethingNewRules.Ledger(told: hex, toldSandbox: true, owedOff: [])), forKey: SomethingNew.ledgerKey)
        XCTAssertEqual(SomethingNew.ledger.told, hex)
        XCTAssertNil(SomethingNew.store.object(forKey: SomethingNew.tokenKey))
        XCTAssertNil(SomethingNew.store.object(forKey: SomethingNew.ledgerKey))
        XCTAssertEqual(SomethingNew.pushFile.load()?.token, hex)
        XCTAssertEqual(try SomethingNew.pushFile.url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        SomethingNew.tokenArrived(Data(repeating: 0xcd, count: 32))
        XCTAssertNil(SomethingNew.store.object(forKey: SomethingNew.tokenKey), "a new token never goes to UserDefaults")
    }

    func testNothingOfTheLookOrWhatWasToldIsInBackedUpStorage() throws {
        // review M3: UserDefaults goes into iCloud and computer backups; a quote id there could collect a paid invoice
        _ = answer("on")
        SomethingNew.keepLook(look)
        XCTAssertTrue(SomethingNew.tell(["q:the-quote-id"]))
        SomethingNew.wrapRead(String(repeating: "e", count: 64))
        SomethingNew.flushWraps()
        let all = SomethingNew.store.dictionaryRepresentation().filter { $0.key.hasPrefix("foxy.new") }
        // (outside audit #2 M12) the token and what the relay was told are in the push file now, out of backups
        XCTAssertTrue(Set(all.keys).isSubset(of: [SomethingNew.onKey]), "only the switch: \(all.keys.sorted())")
        let text = try String(contentsOf: SomethingNew.keptFile.url, encoding: .utf8)
        XCTAssertFalse(text.contains("the-quote-id"), "only a salted hash of what was told")
        XCTAssertEqual(try SomethingNew.keptFile.url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
    }

    func testAnEarlierBuildsListsMoveOutOfUserDefaultsAndAreWiped() {
        _ = answer("on")
        SomethingNew.store.set(["q:old-quote"], forKey: SomethingNew.oldKeys.told)
        SomethingNew.store.set([String(repeating: "f", count: 64)], forKey: SomethingNew.oldKeys.wraps)
        SomethingNew.store.set([["0", String(repeating: "03", count: 32)]], forKey: SomethingNew.oldKeys.ids)
        SomethingNew.tidyOld()
        XCTAssertNil(SomethingNew.store.object(forKey: SomethingNew.oldKeys.told))
        XCTAssertNil(SomethingNew.store.object(forKey: SomethingNew.oldKeys.wraps))
        XCTAssertNil(SomethingNew.store.object(forKey: SomethingNew.oldKeys.ids))
        XCTAssertFalse(SomethingNew.tell(["q:old-quote"]), "what was told before is still told")
        XCTAssertEqual(SomethingNew.wrapsRead, [String(repeating: "f", count: 64)])
        // off: wiped, nothing moved
        _ = answer("off")
        SomethingNew.store.set(["q:x"], forKey: SomethingNew.oldKeys.told)
        SomethingNew.tidyOld()
        XCTAssertNil(SomethingNew.store.object(forKey: SomethingNew.oldKeys.told))
        XCTAssertFalse(FileManager.default.fileExists(atPath: SomethingNew.keptFile.url.path))
    }

    func testARemovalOwedGoesWhenTorComesUp() {
        _ = answer("on")
        SomethingNew.tokenArrived(tok)
        drain()
        SomethingNew.torUp = { false }
        _ = answer("off")
        XCTAssertEqual(sent.map(\.path), ["/r"], "no Tor: nothing goes yet")
        SomethingNew.torUp = { true }
        SomethingNew.settle()
        drain()
        XCTAssertEqual(sent.map(\.path), ["/r", "/u"], "owed, and sent once Tor is up")
        SomethingNew.settle()
        drain()
        XCTAssertEqual(sent.count, 2, "and not again")
    }

    func testNoRelayAddressNothingLeaves() {
        SomethingNew.relayAddress = ""
        _ = answer("on")
        SomethingNew.tokenArrived(tok)
        drain()
        XCTAssertTrue(sent.isEmpty)
    }

    func testANotificationOnlyForWhatIsNew() {
        _ = answer("on")
        XCTAssertFalse(SomethingNew.tell([]), "nothing found: no notification")
        XCTAssertTrue(center.posted.isEmpty)
        XCTAssertTrue(SomethingNew.tell(["q:abc"]))
        XCTAssertEqual(center.posted.count, 1)
        XCTAssertEqual(center.posted.first?.content.body, FoxyLang.t("You have something new in Foxy"))
        XCTAssertTrue(center.posted.first?.content.userInfo.keys.contains("foxy") == true)
        XCTAssertFalse(SomethingNew.tell(["q:abc"]), "the same finding: not again")
        XCTAssertTrue(SomethingNew.tell(["q:abc", "w:" + String(repeating: "1", count: 64)]))
        XCTAssertEqual(center.posted.count, 2)
        _ = answer("off")
        XCTAssertFalse(SomethingNew.tell(["c:FX-1:3"]), "off: never")
    }

    func testTheNextSlotForBackgroundTime() {
        let d = SomethingNew.nextSlot(after: Date(timeIntervalSince1970: 1_765_350_000))
        XCTAssertEqual(Int(d.timeIntervalSince1970) % 21_600, 0)
        XCTAssertGreaterThan(d.timeIntervalSince1970, 1_765_350_000)
    }

    func testTellQuietWhenInFrontOrWrapReadSinceLookStarted() {
        _ = answer("on")
        let wrapId = String(repeating: "f", count: 64)
        SomethingNew.wrapRead(wrapId)
        XCTAssertFalse(SomethingNew.tell(["w:" + wrapId]), "wrap read since look started: quiet")
        XCTAssertTrue(center.posted.isEmpty)
        SomethingNew.inFront = { true }
        XCTAssertFalse(SomethingNew.tell(["q:new-invoice"]), "Foxy in front: no banner")
        XCTAssertTrue(center.posted.isEmpty)
        SomethingNew.clearDelivered()
        XCTAssertEqual(center.removed, [[SomethingNew.identifier]])
    }

    func testRevokedInSettingsTurnsOffAndSendsUnregister() {
        _ = answer("on")
        SomethingNew.tokenArrived(tok)
        drain()
        XCTAssertEqual(sent.map(\.path), ["/r"])
        center.state = .denied
        SomethingNew.syncPermission()
        drain()
        XCTAssertFalse(SomethingNew.enabled)
        XCTAssertEqual(sent.map(\.path), ["/r", "/u"])
    }

    func testLostRegisterAnswerStillSendsUnregisterWhenTurnedOff() {
        var failNext = true
        SomethingNew.send = { [unowned self] url, body, done in
            sent.append((url.path, String(decoding: body, as: UTF8.self)))
            let ok = !failNext
            failNext = false
            done(ok)
        }
        _ = answer("on")
        SomethingNew.tokenArrived(tok)
        drain()
        XCTAssertEqual(sent.map(\.path), ["/r"])
        _ = answer("off")
        drain()
        XCTAssertEqual(sent.map(\.path), ["/r", "/u"])
    }
}

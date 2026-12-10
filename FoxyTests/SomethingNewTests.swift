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
    }

    private let suite = "foxy.something-new.tests"
    private var center = Center()
    private var sent: [(path: String, body: String)] = []
    private var pushOn = 0, pushOff = 0
    private var kept: (SomethingNew.Center, UserDefaults, (URL, Data, @escaping (Bool) -> Void) -> Void, () -> Bool, String, () -> Void, () -> Void)!
    private let tok = Data(repeating: 0xab, count: 32)
    private let onion = "http://" + String(repeating: "b", count: 56) + ".onion"

    override func setUp() {
        kept = (SomethingNew.center, SomethingNew.store, SomethingNew.send, SomethingNew.torUp, SomethingNew.relayAddress,
                SomethingNew.registerPush, SomethingNew.unregisterPush)
        UserDefaults().removePersistentDomain(forName: suite)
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

    func testTurnedOffTheRelayIsToldAndWhatWasKeptGoes() {
        _ = answer("on")
        SomethingNew.tokenArrived(tok)
        SomethingNew.keepIDs([CashuIDPeek.ID(index: 0, nostr: [UInt8](repeating: 3, count: 32))])
        SomethingNew.wrapRead(String(repeating: "e", count: 64))
        drain()
        XCTAssertEqual(SomethingNew.ids.count, 1)
        XCTAssertEqual(answer("off"), "ok")
        XCTAssertFalse(SomethingNew.enabled)
        XCTAssertEqual(pushOff, 1)
        XCTAssertEqual(sent.map(\.path), ["/r", "/u"], "unregistered")
        XCTAssertTrue(SomethingNew.ids.isEmpty && SomethingNew.wrapsRead.isEmpty, "the IDs' keys and the wraps read go with it")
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
}

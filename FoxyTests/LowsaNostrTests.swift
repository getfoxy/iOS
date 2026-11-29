import XCTest
#if canImport(FoxyNostr)
@testable import FoxyNostr
#else
@testable import Foxy
#endif

/// The Ecash ID's inbox and the till's, against the red team's lows of 2026-11-22: a relay's page ceiling that hid a
/// cut answer (M9.1, EID-S4), one relay taken for all (EID-S3), fillers made fresh on every listen (EID-P3), and a
/// dropped till code whose key stayed in the open inbox (DEP-T8.2). Runs in tools/nativetests, where Foxy/Nostr is its
/// own module, FoxyNostr (no socket opens: the relays are stand-ins), and in FoxyTests.
final class LowsaNostrTests: XCTestCase {

    /// Every test starts with no relay skipped: `NostrInbox.RelayHealth.shared` lives for the run, and a test's
    /// deliberate refusals would otherwise skip a relay for the tests after it.
    override func setUp() {
        super.setUp()
        NostrInbox.RelayHealth.shared.clear()
    }

    /// A relay's socket that keeps what it was sent and answers nothing on its own.
    final class StandIn: NostrRelaySocket {
        var sent: [String] = []
        func sendText(_ text: String, _ done: @escaping (Error?) -> Void) { sent.append(text); done(nil) }
        func receiveText(_ done: @escaping (Swift.Result<String, Error>) -> Void) {}
        func end() {}
    }

    private func drain() {
        let drained = expectation(description: "drained")
        DispatchQueue.main.async { DispatchQueue.main.async { drained.fulfill() } }
        wait(for: [drained], timeout: 2)
    }

    /// A wrap that parses and opens for nobody, made at `at`.
    private func fake(_ n: Int, at: Int) -> String {
        "{\"id\":\"\(String(format: "%064x", n))\",\"pubkey\":\"\(String(repeating: "a", count: 64))\",\"created_at\":\(at),"
            + "\"kind\":1059,\"tags\":[],\"content\":\"x\",\"sig\":\"\(String(repeating: "b", count: 128))\"}"
    }

    /// `count` wraps for REQ `sub` at `relay`, one a second back from `top` (all in `top` where `oneSecond`), then its EOSE.
    private func page(_ inbox: NostrInbox, _ sub: String, relay: Int, top: Int, count: Int, oneSecond: Bool = false, salt: Int = 0) {
        for k in 0..<count { inbox.took("[\"EVENT\",\"\(sub)\",\(fake(salt * 100_000 + k + 1, at: oneSecond ? top : top - k))]", relay: relay) }
        inbox.took("[\"EOSE\",\"\(sub)\"]", relay: relay)
    }

    /// An Ecash ID's inbox of two REQs at one relay, read back `pages` pages, opened on stand-ins.
    private func idInbox(pages: Int, since: Int, wanted relays: Int = 1, heard: @escaping (Int) -> Void,
                         answer: @escaping (Bool) -> Void) throws -> (NostrInbox, () -> [StandIn]) {
        let wanted = try (0..<2).map { _ in NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: since) }
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test id inbox", pages: pages, onPayment: { _ in }))
        inbox.relaysWanted = relays
        inbox.onAskEnded = heard
        var made: [StandIn] = []
        inbox.connect = { _, _ in let s = StandIn(); made.append(s); return s }
        inbox.open(answer)
        drain()
        return (inbox, { made })
    }

    // MARK: M9.1, EID-S4: a cut REQ is not heard

    /// A REQ whose last page was full, with older wraps before it, was cut short by the relay's ceiling: its IDs are not
    /// heard (`onAskEnded`), and the inbox says so (`cutShort`), while the REQ that ended whole is heard.
    func testAREQCutAtTheCeilingIsNotHeard() throws {
        let since = 1_700_000_000
        var heard: [Int] = []
        var answer: Bool?
        let (inbox, _) = try idInbox(pages: 2, since: since, heard: { heard.append($0) }, answer: { answer = $0 })
        defer { inbox.close() }
        page(inbox, inbox.asks[0].subscription, relay: 0, top: since + 9000, count: 500)
        page(inbox, inbox.asks[0].subscription, relay: 0, top: since + 8000, count: 500, salt: 1)
        page(inbox, inbox.asks[1].subscription, relay: 0, top: since + 9000, count: 3, salt: 2)
        drain()
        XCTAssertEqual(heard, [1], "a REQ the relay's ceiling cut short was heard")
        XCTAssertEqual(answer, true, "the relay ended every REQ: the inbox listens")
        XCTAssertTrue(inbox.cutShort)
        XCTAssertEqual(inbox.cutAsks, [0])
    }

    /// A full page whose wraps all sit in one second is read past that second, and what else sat in it is not: cut.
    func testAFullPageInOneSecondIsACut() throws {
        let since = 1_700_000_000
        var heard: [Int] = []
        let (inbox, _) = try idInbox(pages: 4, since: since, heard: { heard.append($0) }, answer: { _ in })
        defer { inbox.close() }
        var asked: [String] = []
        inbox.sendAsk = { asked.append($1) }
        page(inbox, inbox.asks[0].subscription, relay: 0, top: since + 5000, count: 500, oneSecond: true)
        XCTAssertTrue(asked.last?.contains("\"until\":\(since + 4999),") == true, "still read past that second")
        page(inbox, inbox.asks[0].subscription, relay: 0, top: since + 4000, count: 7, salt: 1)
        page(inbox, inbox.asks[1].subscription, relay: 0, top: since + 4000, count: 0)
        drain()
        XCTAssertEqual(heard, [1], "a REQ with a second it could not read was heard")
        XCTAssertEqual(inbox.cutOldest[0], since + 5000, "the look is told the second to ask again until")
    }

    /// A full page that reaches the REQ's `since` itself is a cut too: more may sit in that second.
    func testAFullPageAtSinceIsACut() throws {
        let since = 1_700_000_000
        var heard: [Int] = []
        let (inbox, _) = try idInbox(pages: 4, since: since, heard: { heard.append($0) }, answer: { _ in })
        defer { inbox.close() }
        page(inbox, inbox.asks[0].subscription, relay: 0, top: since + 499, count: 500)
        page(inbox, inbox.asks[1].subscription, relay: 0, top: since + 10, count: 0)
        drain()
        XCTAssertEqual(heard, [1])
        XCTAssertEqual(inbox.cutAsks, [0])
    }

    /// One wrap too large to read and the ceiling less one of small ones: the page is still full, and the next is asked.
    /// It read as a page of 499, the end of the answer, and nothing past it was ever asked for.
    func testAWrapTooLargeToReadStillFillsItsPage() throws {
        let since = 1_700_000_000
        let inbox = try XCTUnwrap(NostrInbox(secret: try NostrCrypto.newKey(), since: since, label: "test", pages: 3, onPayment: { _ in }))
        defer { inbox.close() }
        var asks: [String] = []
        inbox.sendAsk = { asks.append($1) }
        let sub = inbox.subscription
        let huge = "[\"EVENT\",\"\(sub)\",{\"content\":\"" + String(repeating: "x", count: NostrInbox.largestPayment) + "\"}]"
        inbox.took(huge, relay: 2)
        // one too large for somebody else's REQ counts for nobody's
        inbox.took("[\"EVENT\",\"0123456789abcdef\",{\"content\":\"" + String(repeating: "x", count: NostrInbox.largestPayment) + "\"}]", relay: 2)
        page(inbox, sub, relay: 2, top: since + 5000, count: 499)
        XCTAssertEqual(asks.count, 1, "a page of the relay's limit, one too large to read, asked for no next page")
        XCTAssertTrue(asks.first?.contains("\"until\":\(since + 4502),") == true, asks.first ?? "")
        XCTAssertEqual(NostrInbox.eventSubscription(huge), sub)
        XCTAssertNil(NostrInbox.eventSubscription("[\"EOSE\",\"\(sub)\"]"))
    }

    /// A page every wrap of which was too large to read says no second to read back from: it is a cut, at `since`.
    func testAPageOfWrapsTooLargeToReadIsACut() throws {
        let since = 1_700_000_000
        var heard: [Int] = []
        let (inbox, _) = try idInbox(pages: 2, since: since, heard: { heard.append($0) }, answer: { _ in })
        defer { inbox.close() }
        // (a ceiling of 500 is what the relays answer: here, 500 frames each too large)
        let sub = inbox.asks[0].subscription
        let huge = "[\"EVENT\",\"\(sub)\",{\"content\":\"" + String(repeating: "x", count: NostrInbox.largestPayment) + "\"}]"
        for _ in 0..<500 { inbox.took(huge, relay: 0) }
        inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 0)
        page(inbox, inbox.asks[1].subscription, relay: 0, top: since + 10, count: 0)
        drain()
        XCTAssertEqual(heard, [1])
        XCTAssertEqual(inbox.cutOldest[0], since)
    }

    // MARK: B3 audit: a flood of wraps

    /// A relay streaming wraps faster than the cap gets the excess dropped, and the next second a fresh allowance.
    func testAFloodOfWrapsIsHandledOnlyToTheCapEachSecond() throws {
        let since = 1_700_000_000
        let (inbox, _) = try idInbox(pages: 1, since: since, heard: { _ in }, answer: { _ in })
        defer { inbox.close() }
        inbox.mostEventsPerSecond = 50
        var clock: TimeInterval = 1_800_000_000.2
        inbox.secondsNow = { clock }
        let sub = inbox.asks[0].subscription
        for k in 0..<200 { inbox.took("[\"EVENT\",\"\(sub)\",\(fake(k + 1, at: since + 10))]", relay: 0) }
        XCTAssertEqual(inbox.eventsBy[0], 50, "only the cap was handled in the second")
        // whitespace before the first element does not get past the cap
        for k in 0..<20 { inbox.took("[ \n\"EVENT\", \"\(sub)\",\(fake(500 + k, at: since + 10))]", relay: 0) }
        XCTAssertEqual(inbox.eventsBy[0], 50)
        clock += 1
        for k in 0..<30 { inbox.took("[\"EVENT\",\"\(sub)\",\(fake(1_000 + k, at: since + 10))]", relay: 0) }
        XCTAssertEqual(inbox.eventsBy[0], 80, "the next second starts afresh")
        inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 0)   // other lines are never dropped
    }

    /// The allowance is each relay's own, and a REQ a relay's lines were dropped from is never heard: with two relays
    /// wanted and one flooding, the honest relay's wraps are all read and the cut REQ is asked again (cut from `since`).
    func testADroppedLineCutsItsREQAndTheHonestRelayIsStillRead() throws {
        let since = 1_700_000_000
        var heard: [Int] = []
        let (inbox, _) = try idInbox(pages: 2, since: since, wanted: 2, heard: { heard.append($0) }, answer: { _ in })
        defer { inbox.close() }
        inbox.mostEventsPerSecond = 20
        inbox.secondsNow = { 1_800_000_000.5 }
        let sub0 = inbox.asks[0].subscription
        let sub1 = inbox.asks[1].subscription
        for k in 0..<60 { inbox.took("[\"EVENT\",\"\(sub0)\",\(fake(k + 1, at: since + 100 - k))]", relay: 0) }
        for k in 0..<15 { inbox.took("[\"EVENT\",\"\(sub0)\",\(fake(10_000 + k, at: since + 100 - k))]", relay: 1) }
        XCTAssertEqual(inbox.eventsBy[0], 20)
        XCTAssertEqual(inbox.eventsBy[1], 15, "the honest relay is not starved by the flooding one")
        for relay in 0...1 { for sub in [sub0, sub1] { inbox.took("[\"EOSE\",\"\(sub)\"]", relay: relay) } }
        drain()
        XCTAssertFalse(heard.contains(0), "a REQ a relay's lines were dropped from is not heard")
        XCTAssertEqual(inbox.cutOldest[0], since, "it is asked again from its start")
    }

    /// R2: an every-relay inbox's dropped REQ is told (`cutAsks`) for the ANY WALLET asks, and a drop's mark is its own set.
    func testAnEveryRelayInboxTellsADroppedREQAndKeepsItsOwnMark() throws {
        let since = 1_700_000_000
        let wanted = try (0..<2).map { _ in NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: since) }
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test any inbox", pages: 2, everyRelay: true, onPayment: { _ in }))
        inbox.connect = { _, _ in StandIn() }
        var ended: [[Int]] = []
        inbox.onEnded = { ended.append(inbox.cutAsks) }
        inbox.open { _ in }
        drain()
        defer { inbox.close() }
        inbox.mostEventsPerSecond = 20
        inbox.secondsNow = { 1_800_000_000.5 }
        let sub0 = inbox.asks[0].subscription, sub1 = inbox.asks[1].subscription
        for k in 0..<30 { inbox.took("[\"EVENT\",\"\(sub0)\",\(fake(k + 1, at: since + 100 - k))]", relay: 0) }
        for relay in 0..<NostrInbox.relays.count { for sub in [sub0, sub1] { inbox.took("[\"EOSE\",\"\(sub)\"]", relay: relay) } }
        drain()
        XCTAssertEqual(inbox.cutAsks, [0], "the REQ a relay's lines were dropped from is told as cut")
        XCTAssertEqual(inbox.cutOldest[0], since, "a drop asks the REQ again from its start")
        XCTAssertFalse(ended.isEmpty)
        XCTAssertEqual(ended.first ?? [], [0])
    }

    // MARK: red team 2026-11-24 RT-X2

    /// RT-X2a: an EVENT whose name is spelled with an escape (`"\u0045VENT"`) was not counted by the cap, then read as an EVENT
    /// and opened: a relay could stream wraps past the cap. Now such a line is dropped, and every REQ at that relay cut.
    func testAnEventSpelledWithAnEscapeIsDroppedAndCutsTheRelay() throws {
        let since = 1_700_000_000
        var heard: [Int] = []
        let (inbox, _) = try idInbox(pages: 2, since: since, heard: { heard.append($0) }, answer: { _ in })
        defer { inbox.close() }
        inbox.mostEventsPerSecond = 50
        inbox.secondsNow = { 1_800_000_000.5 }
        let sub0 = inbox.asks[0].subscription, sub1 = inbox.asks[1].subscription
        for k in 0..<200 { inbox.took("[\"\\u0045VENT\",\"\(sub0)\",\(fake(k + 1, at: since + 10))]", relay: 0) }
        XCTAssertEqual(inbox.eventsBy[0] ?? 0, 0, "none was handled")
        for sub in [sub0, sub1] { inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 0) }
        drain()
        XCTAssertTrue(heard.isEmpty, "no REQ at that relay is heard: \(heard)")
        XCTAssertEqual(inbox.cutOldest[0], since)
        XCTAssertEqual(inbox.cutOldest[1], since, "every REQ at the relay, as the line's REQ cannot be trusted")
        // a plain EVENT is still read
        inbox.took("[\"EVENT\",\"\(sub0)\",\(fake(9_999, at: since + 10))]", relay: 0)
        XCTAssertEqual(inbox.eventsBy[0], 1)
    }

    /// RT-X2b: a line too large to read that is not a plain `["EVENT"` (its name, or its REQ's, may be escaped) cuts every REQ
    /// at its relay: it may have filled a page nobody counted.
    func testALineTooLargeToReadThatIsNotAPlainEventCutsTheRelay() throws {
        let since = 1_700_000_000
        var heard: [Int] = []
        let (inbox, _) = try idInbox(pages: 2, since: since, heard: { heard.append($0) }, answer: { _ in })
        defer { inbox.close() }
        let sub0 = inbox.asks[0].subscription, sub1 = inbox.asks[1].subscription
        let huge = "[\"\\u0045VENT\",\"\(sub0)\",{\"content\":\"" + String(repeating: "x", count: NostrInbox.largestPayment) + "\"}]"
        inbox.took(huge, relay: 0)
        for sub in [sub0, sub1] { inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 0) }
        drain()
        XCTAssertTrue(heard.isEmpty, "\(heard)")
        XCTAssertEqual(inbox.cutAsks, [0, 1])
    }

    /// A socket whose reads are answered by the test, counting how often it was asked for the next line.
    final class ReadStandIn: NostrRelaySocket {
        var reads = 0
        var reader: ((Swift.Result<String, Error>) -> Void)?
        func sendText(_ text: String, _ done: @escaping (Error?) -> Void) { done(nil) }
        func receiveText(_ done: @escaping (Swift.Result<String, Error>) -> Void) { reads += 1; reader = done }
        func end() {}
    }

    /// RT-X2c: the next line is asked for only once the last is handled on the main queue, so a busy main queue holds at most
    /// one line per socket. It was asked for at once, and lines of up to 1 MiB could pile up behind a busy main queue.
    func testTheNextLineIsAskedForOnlyOnceTheLastIsHandled() throws {
        let wanted = [NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: 1_700_000_000)]
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test listen", pages: 1, onPayment: { _ in }))
        var made: [ReadStandIn] = []
        inbox.connect = { _, _ in let s = ReadStandIn(); made.append(s); return s }
        inbox.open { _ in }
        drain()
        defer { inbox.close() }
        let socket = try XCTUnwrap(made.first)
        XCTAssertEqual(socket.reads, 1)
        socket.reader?(.success("[\"NOTICE\",\"hello\"]"))
        XCTAssertEqual(socket.reads, 1, "not asked again before the line is handled")
        drain()
        XCTAssertEqual(socket.reads, 2, "asked again once it was")
    }

    // MARK: EID-S3: two relays, each to the end

    /// With two relays wanted, a REQ is heard once both have ended it whole: the first relay's ends are not enough.
    func testWithTwoRelaysWantedAREQIsHeardOnlyAtTheSecond() throws {
        let since = 1_700_000_000
        var heard: [Int] = []
        var answer: Bool?
        let (inbox, made) = try idInbox(pages: 2, since: since, wanted: 2, heard: { heard.append($0) }, answer: { answer = $0 })
        defer { inbox.close() }
        for ask in inbox.asks { inbox.took("[\"EOSE\",\"\(ask.subscription)\"]", relay: 0) }
        drain()
        XCTAssertEqual(heard, [], "heard at one relay of the two wanted")
        XCTAssertNil(answer)
        XCTAssertEqual(made().count, 2, "the second relay is asked")
        for ask in inbox.asks { inbox.took("[\"EOSE\",\"\(ask.subscription)\"]", relay: 1) }
        drain()
        XCTAssertEqual(heard.sorted(), [0, 1])
        XCTAssertEqual(answer, true)
        XCTAssertEqual(inbox.relaysEnded, 2)
    }

    // MARK: EID-P3: the same fillers all day, from a secret

    /// With a salt, a listen asked twice is the same REQs, fillers and all, a REQ with no real key among them; with
    /// another salt (the next day, another seed) they are others; and two REQs with no real key are not one another.
    func testSaltedStableFillersAreTheSameEachListenAndNobodyElses() throws {
        let real = try (0..<3).map { _ in try NostrCrypto.newKey() }
        let wanted = [NostrInbox.Wanted(secrets: real, since: 100), NostrInbox.Wanted(secrets: [], since: 200),
                      NostrInbox.Wanted(secrets: [], since: 300)]
        let salt = [UInt8](repeating: 7, count: 32)
        func keys(_ salt: [UInt8]?, stable: Bool = true) throws -> [[String]] {
            let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test", stablePads: stable, padSalt: salt, onPayment: { _ in }))
            defer { inbox.close() }
            return inbox.asks.map { $0.pubkeys.map { NostrEvent.hex($0) } }
        }
        let one = try keys(salt), two = try keys(salt)
        XCTAssertEqual(one, two, "the same listen asked again was another REQ: laid side by side, only the real keys are in both")
        XCTAssertTrue(one.allSatisfy { $0.count == NostrInbox.askKeys })
        XCTAssertNotEqual(one[1], one[2], "two REQs with no real key were the same REQ")
        let other = try keys([UInt8](repeating: 8, count: 32))
        XCTAssertTrue(Set(other[1]).isDisjoint(with: Set(one[1])), "another salt, the same fillers")
        XCTAssertEqual(Set(other[0]).intersection(Set(one[0])).count, 3, "only the real keys in both")
        // without a salt, a REQ with no real key is made fresh: from nothing secret, its fillers would be everybody's
        let bare1 = try keys(nil), bare2 = try keys(nil)
        XCTAssertEqual(bare1[0], bare2[0], "the till's REQs (real keys, no salt) stay as they were")
        XCTAssertTrue(Set(bare1[1]).isDisjoint(with: Set(bare2[1])), "fillers worked out from nothing secret")
    }

    /// A salted REQ's fillers are worked out with its own day (its `since`), not the day it is asked on: the REQ for an
    /// earlier day asked again the next day is the same REQ, so the two laid side by side show a relay nothing; and the
    /// Ecash ID's salt itself names no day (review of lows-a, EID-P3).
    func testASaltedREQsFillersFollowItsOwnDay() throws {
        let real = try (0..<3).map { _ in try NostrCrypto.newKey() }
        let salt = [UInt8](repeating: 7, count: 32)
        let dayD = 20_000 * 86_400
        func keys(_ asks: [NostrInbox.Wanted], _ at: Int) throws -> Set<String> {
            let inbox = try XCTUnwrap(NostrInbox(asks: asks, label: "test", stablePads: true, padSalt: salt, onPayment: { _ in }))
            defer { inbox.close() }
            return Set(inbox.asks[at].pubkeys.map { NostrEvent.hex($0) })
        }
        let other = try (0..<2).map { _ in try NostrCrypto.newKey() }
        // day D's REQ asked on day D, and again on day D + 1 beside that day's own REQ: the same keys
        let onD = try keys([NostrInbox.Wanted(secrets: real, since: dayD)], 0)
        let onNext = try keys([NostrInbox.Wanted(secrets: other, since: dayD + 86_400), NostrInbox.Wanted(secrets: real, since: dayD)], 1)
        XCTAssertEqual(onD, onNext, "the same REQ asked the next day took other fillers")
        // another second of the same day: the same; another day: other fillers
        XCTAssertEqual(onD, try keys([NostrInbox.Wanted(secrets: real, since: dayD + 3_600)], 0))
        let nextDay = try keys([NostrInbox.Wanted(secrets: real, since: dayD + 86_400)], 0)
        XCTAssertEqual(nextDay.intersection(onD).count, 3, "only the real keys in both")
        let text = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge+CashuID.swift"), encoding: .utf8)
        XCTAssertTrue(text.contains("let salt = Self.cashuIdPadSalt(base: keys[zero])"), "the ID's salt names the day it is asked on")
        XCTAssertFalse(text.contains("cashuIdPadSalt(base: keys[zero], today:"))
    }

    /// The till's stable fillers are worked out as before: from the REQ's own secrets in their keys' order.
    func testTheTillsStableFillersAreUnchanged() throws {
        let real = try (0..<2).map { _ in try NostrCrypto.newKey() }
        let inbox = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: real, since: 1)], label: "test",
                                             everyRelay: true, stablePads: true, onPayment: { _ in }))
        defer { inbox.close() }
        let pubs = try real.map { try NostrCrypto.publicKey(of: $0) }
        var material = [UInt8]()
        for i in pubs.indices.sorted(by: { NostrEvent.hex(pubs[$0]) < NostrEvent.hex(pubs[$1]) }) { material += real[i] }
        var expected = pubs
        var n = 0
        while expected.count < NostrInbox.askKeys {
            if let pad = NostrInbox.stablePad(material, n) { expected.append(try NostrCrypto.publicKey(of: pad)) }
            n += 1
        }
        XCTAssertEqual(Set(inbox.asks[0].pubkeys.map { NostrEvent.hex($0) }), Set(expected.map { NostrEvent.hex($0) }))
    }

    // MARK: DEP-T8.2: a key let go of in the open inbox

    /// `forget` lets go of one key's secret: a wrap to it no longer opens, and the other keys' still do.
    func testAForgottenKeyOpensNothingMore() throws {
        let a = try NostrCrypto.newKey(), b = try NostrCrypto.newKey()
        let ka = NostrEvent.hex(try NostrCrypto.publicKey(of: a)), kb = NostrEvent.hex(try NostrCrypto.publicKey(of: b))
        let inbox = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [a, b], since: 1)], label: "test till",
                                             everyRelay: true, stablePads: true, onPayment: { _ in }))
        defer { inbox.close() }
        var got: [String] = []
        inbox.onPaymentTo = { _, key in got.append(key) }
        XCTAssertTrue(inbox.forget(ka.uppercased()), "a key is named in either case")
        XCTAssertFalse(inbox.holds(ka))
        XCTAssertTrue(inbox.holds(kb))
        XCTAssertFalse(inbox.forget(ka), "only once")
        let sub = inbox.subscription
        for secret in [a, b] {
            let wrap = try NostrEvent.giftWrapped(payload: "{}", receiver: try NostrCrypto.publicKey(of: secret))
            inbox.took("[\"EVENT\",\"\(sub)\",\(NostrEvent.json(wrap))]")
        }
        XCTAssertEqual(got, [kb], "a wrap to a key let go of still opened")
    }

    // MARK: RT-AND5 on iOS: what keeps a relay's read open

    private func pause(_ t: TimeInterval) {
        let e = expectation(description: "pause")
        DispatchQueue.main.asyncAfter(deadline: .now() + t) { e.fulfill() }
        wait(for: [e], timeout: t + 2)
    }

    /// A wrap a stranger could send: kind 1059, its id its own, opening for nobody here.
    private func strangersWrap() throws -> String {
        NostrEvent.json(try NostrEvent.giftWrapped(payload: "{}", receiver: try NostrCrypto.publicKey(of: try NostrCrypto.newKey())))
    }

    /// Review of the Android round 2 (LOW 1, parity): the relay's deadline started again on any `["EVENT",sub,…]` line, so a
    /// relay sending junk EVENTs for ever held the Ecash ID's read open. Only a kind-1059 wrap whose id is its own moves it
    /// on now: a wrong id, another kind, or a line that is no event lets the relay go at the deadline.
    func testJunkEventsDoNotHoldARelaysReadOpen() throws {
        let since = 1_700_000_000
        var answer: Bool?
        let wanted = try (0..<2).map { _ in NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: since) }
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test id inbox", pages: 2, onPayment: { _ in }))
        defer { inbox.close() }
        inbox.relayDeadline = 0.3
        var made: [StandIn] = []
        inbox.connect = { _, _ in let s = StandIn(); made.append(s); return s }
        inbox.open { answer = $0 }
        drain()
        let sub = inbox.asks[0].subscription
        let otherKind = try strangersWrap().replacingOccurrences(of: "\"kind\":1059", with: "\"kind\":1")
        let junk = ["[\"EVENT\",\"\(sub)\",\(fake(1, at: since + 10))]",             // an id that is not its own
                    "[\"EVENT\",\"\(sub)\",\(otherKind)]",                              // another kind
                    "[\"EVENT\",\"\(sub)\",{}]", "[\"EVENT\",\"\(sub)\"]"]
        for k in 0..<12 {
            inbox.took(junk[k % junk.count], relay: 0)
            pause(0.1)
        }
        drain()
        // (the relays asked after it hear nothing and are let go in turn)
        XCTAssertGreaterThan(made.count, 1, "1.2 s of junk EVENTs held the read open past a 0.3 s deadline")
        XCTAssertNotEqual(answer, true)
    }

    /// And a stream of real wraps (anyone can make one) cannot hold it open for ever either: the relay has `relayOverall`
    /// from its socket opening, and again from each page it ends, to end its next one.
    func testRealWrapsForEverStillMeetTheOverallClock() throws {
        let since = 1_700_000_000
        var answer: Bool?
        let wanted = try (0..<2).map { _ in NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: since) }
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test id inbox", pages: 2, onPayment: { _ in }))
        defer { inbox.close() }
        inbox.relayDeadline = 0.3
        inbox.relayOverall = 0.8
        var made: [StandIn] = []
        inbox.connect = { _, _ in let s = StandIn(); made.append(s); return s }
        inbox.open { answer = $0 }
        drain()
        let sub = inbox.asks[0].subscription
        var sent = 0
        while made.count < 2, sent < 25 {
            inbox.took("[\"EVENT\",\"\(sub)\",\(try strangersWrap())]", relay: 0)
            sent += 1
            pause(0.1)
        }
        drain()
        XCTAssertEqual(made.count, 2, "a relay streaming real wraps with no end held the read open")
        XCTAssertGreaterThanOrEqual(sent, 6, "let go before the overall clock ran out")
        XCTAssertNil(answer)
    }

    /// The overall clock starts when the socket is open and its first REQ has gone, not before: a slow Tor connect is not
    /// the relay's time.
    func testTheOverallClockStartsWhenTheSocketIsOpen() throws {
        final class SlowStandIn: NostrRelaySocket {
            var sent: [String] = []
            func sendText(_ text: String, _ done: @escaping (Error?) -> Void) {
                sent.append(text)
                if sent.count == 1 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { done(nil) } } else { done(nil) }
            }
            func receiveText(_ done: @escaping (Swift.Result<String, Error>) -> Void) {}
            func end() {}
        }
        let since = 1_700_000_000
        var answer: Bool?
        let wanted = try (0..<2).map { _ in NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: since) }
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test id inbox", pages: 2, onPayment: { _ in }))
        defer { inbox.close() }
        inbox.relayDeadline = 5
        inbox.relayOverall = 0.5
        var made: [SlowStandIn] = []
        inbox.connect = { _, _ in let s = SlowStandIn(); made.append(s); return s }
        inbox.open { answer = $0 }
        pause(0.9)
        XCTAssertEqual(made.count, 1, "0.6 s to open counted against a 0.5 s overall clock")
        for ask in inbox.asks { inbox.took("[\"EOSE\",\"\(ask.subscription)\"]", relay: 0) }
        drain()
        XCTAssertEqual(answer, true)
    }

    /// An honest relay paging back through a large catch-up takes longer than the overall clock in all, and is not cut: each
    /// page it ends gives it the clock again, and each real wrap the deadline.
    func testAnHonestRelayPagingPastTheOverallClockCompletes() throws {
        let since = 1_700_000_000
        var answer: Bool?
        var heard: [Int] = []
        let wanted = try (0..<2).map { _ in NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: since) }
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test id inbox", pages: 3, onPayment: { _ in }))
        defer { inbox.close() }
        inbox.onAskEnded = { heard.append($0) }
        inbox.relayDeadline = 0.3
        inbox.relayOverall = 0.8
        var made: [StandIn] = []
        inbox.connect = { _, _ in let s = StandIn(); made.append(s); return s }
        inbox.open { answer = $0 }
        drain()
        let sub = inbox.asks[0].subscription
        for n in 0..<3 {
            // half a second of real wraps, 0.1 s apart, then (for the first two pages) the rest of a full page of 500, and its end
            for _ in 0..<5 {
                inbox.took("[\"EVENT\",\"\(sub)\",\(try strangersWrap())]", relay: 0)
                pause(0.1)
            }
            if n < 2 { for k in 0..<495 { inbox.took("[\"EVENT\",\"\(sub)\",\(fake(n * 1_000 + k + 1, at: since + 9_000 - n * 1_000 - k))]", relay: 0) } }
            inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 0)
            drain()
        }
        inbox.took("[\"EOSE\",\"\(inbox.asks[1].subscription)\"]", relay: 0)
        drain()
        XCTAssertEqual(made.count, 1, "an honest relay still paging was cut")
        XCTAssertEqual(made[0].sent.filter { $0.contains(sub) && $0.hasPrefix("[\"REQ\"") }.count, 3, "three pages asked")
        XCTAssertEqual(answer, true)
        XCTAssertEqual(heard.sorted(), [0, 1])
    }

    // MARK: round 3 review (MEDIUM): a flood of large real wraps over slow relays

    /// A real wrap (kind 1059, its id its own) to `to`, made at `at`, `size` bytes of content: one a stranger can post.
    private func bigWrap(to: [UInt8], at: Int, size: Int, by key: [UInt8]) throws -> NostrEvent.Event {
        try NostrEvent.signed(NostrEvent.Event(id: "", pubkey: NostrEvent.hex(try NostrCrypto.publicKey(of: key)), createdAt: at,
                                               kind: 1059, tags: [["p", NostrEvent.hex(to)]],
                                               content: String(repeating: "A", count: size), sig: ""), with: key)
    }

    /// The `until` of the last REQ `sub` sent on `socket`, or nil.
    private func lastUntil(_ socket: StandIn, _ sub: String) -> Int? {
        guard let text = socket.sent.last(where: { $0.hasPrefix("[\"REQ\"") && $0.contains(sub) }),
              let parts = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [Any], parts.count >= 3,
              let filter = parts[2] as? [String: Any] else { return nil }
        return (filter["until"] as? NSNumber)?.intValue
    }

    /// A stranger posts large real wraps, newer than a payment, to the Ecash ID's key, and every relay sends them slower than
    /// the overall clock lets a page take. Each relay is still let go mid-page, but the next time it is asked it is asked
    /// `until` the oldest second it had read (`progress`), so listen by listen it moves back past the flood: the payment
    /// under it is fetched within a few listens. Before, every listen began again at the newest wrap, and it never was.
    func testAFloodOfLargeRealWrapsOnSlowRelaysStillReachesAnOlderPayment() throws {
        let q = try NostrCrypto.newKey()
        let pub = try NostrCrypto.publicKey(of: q)
        let flooder = try NostrCrypto.newKey()
        let t0 = 1_750_000_000
        let payment = try NostrEvent.giftWrapped(payload: "{\"old\":1}", receiver: pub, now: t0)
        let flood = try (0..<12).map { try bigWrap(to: pub, at: t0 + 1_000 + $0, size: 20_000, by: flooder) }
        let held = (flood + [payment]).sorted { $0.createdAt > $1.createdAt }     // as a relay sends them: newest first
        let progress = NostrInbox.Progress()
        var got: [String] = []
        var listens = 0
        while got.isEmpty, listens < 12 {
            listens += 1
            let inbox = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [q], since: t0 - 200_000)], label: "test id inbox",
                                                 pages: 2, onPayment: { got.append($0) }))
            inbox.progress = progress
            inbox.relayDeadline = 5
            inbox.relayOverall = 0.4
            inbox.overallBytesPerSecond = 1e12          // slow relays: under the floor rate, the clock does not grow
            var made: [StandIn] = []
            var cursor: [Int: Int] = [:]
            inbox.connect = { _, _ in let s = StandIn(); made.append(s); return s }
            var answer: Bool?
            inbox.open { answer = $0 }
            drain()
            let sub = inbox.asks[0].subscription
            for _ in 0..<60 where answer == nil {
                let place = made.count - 1
                if place >= 0 {
                    let until = lastUntil(made[place], sub) ?? Int.max
                    let left = held.filter { $0.createdAt <= until }
                    let at = cursor[place, default: 0]
                    if at < left.count {
                        inbox.took("[\"EVENT\",\"\(sub)\",\(NostrEvent.json(left[at]))]", relay: place)
                    } else {
                        inbox.took("[\"EOSE\",\"\(sub)\"]", relay: place)
                    }
                    cursor[place] = at + 1
                }
                pause(0.1)
            }
            inbox.close()
        }
        XCTAssertEqual(got, ["{\"old\":1}"], "the payment under the flood was never fetched in \(listens) listens")
        XCTAssertLessThanOrEqual(listens, 6)
    }

    /// The overall clock grows with the bytes of real wraps read (`overallBytesPerSecond`): a relay steadily sending large
    /// real wraps past the plain clock is not let go, and ends its page.
    func testARelaySteadilySendingRealWrapsIsNotCut() throws {
        let q = try NostrCrypto.newKey()
        let pub = try NostrCrypto.publicKey(of: q)
        let flooder = try NostrCrypto.newKey()
        let inbox = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [q], since: 1_700_000_000)], label: "test id inbox",
                                             pages: 2, onPayment: { _ in }))
        defer { inbox.close() }
        inbox.progress = NostrInbox.Progress()
        inbox.relayDeadline = 5
        inbox.relayOverall = 0.4
        inbox.overallBytesPerSecond = 20_000            // each 20 KB wrap buys a second
        var made: [StandIn] = []
        inbox.connect = { _, _ in let s = StandIn(); made.append(s); return s }
        var answer: Bool?
        inbox.open { answer = $0 }
        drain()
        let sub = inbox.asks[0].subscription
        for k in 0..<15 {
            inbox.took("[\"EVENT\",\"\(sub)\",\(NostrEvent.json(try bigWrap(to: pub, at: 1_750_000_000 - k, size: 20_000, by: flooder)))]", relay: 0)
            pause(0.1)
        }
        inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 0)
        drain()
        XCTAssertEqual(made.count, 1, "a relay steadily sending real wraps was cut by the plain clock")
        XCTAssertEqual(answer, true)
    }

    /// How far a relay read is its own: a relay let go mid-page does not make the next relay skip anything (a hostile relay
    /// cannot send old wraps to make an honest one skip newer ones), and the same relay asked again starts where it was.
    func testProgressIsTheRelaysOwn() throws {
        let q = try NostrCrypto.newKey()
        let pub = try NostrCrypto.publicKey(of: q)
        let flooder = try NostrCrypto.newKey()
        let progress = NostrInbox.Progress()
        var addresses: [URL] = []
        func listen(_ feed: (NostrInbox, [StandIn]) throws -> Void) throws -> [StandIn] {
            let inbox = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [q], since: 1_700_000_000)], label: "test id inbox",
                                                 pages: 2, onPayment: { _ in }))
            defer { inbox.close() }
            inbox.progress = progress
            inbox.relayDeadline = 0.3
            var made: [StandIn] = []
            inbox.connect = { url, _ in addresses.append(url); let s = StandIn(); made.append(s); return s }
            inbox.open { _ in }
            drain()
            try feed(inbox, made)
            for _ in 0..<10 where made.count < 2 { pause(0.1) }
            drain()
            return made
        }
        var sub = ""
        let first = try listen { inbox, _ in
            sub = inbox.asks[0].subscription
            inbox.took("[\"EVENT\",\"\(sub)\",\(NostrEvent.json(try bigWrap(to: pub, at: 1_700_000_500, size: 10, by: flooder)))]", relay: 0)
        }
        XCTAssertEqual(first.count, 2)
        XCTAssertNil(lastUntil(first[1], sub), "another relay was asked past what the first one sent")
        let cutAt = addresses[0]
        // the same relay, asked again in a later listen, starts at the second it had read back to
        var later: [StandIn] = []
        var laterSub = ""
        for _ in 0..<12 {
            addresses = []
            later = try listen { inbox, _ in laterSub = inbox.asks[0].subscription }
            if addresses.first == cutAt { break }
        }
        XCTAssertEqual(addresses.first, cutAt, "the relay cut was never asked first again")
        XCTAssertEqual(lastUntil(later[0], laterSub), 1_700_000_500)
    }

    // MARK: round 4 review: what still bounds a hostile relay

    /// A relay whose page passes the REQ's limit without ending it is let go: an honest page ends at `limit` (500), and a
    /// relay can make wraps that pass the id check for nothing.
    func testAPageOverItsLimitLetsTheRelayGo() throws {
        let since = 1_700_000_000
        var answer: Bool?
        let wanted = try (0..<2).map { _ in NostrInbox.Wanted(secrets: [try NostrCrypto.newKey()], since: since) }
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test id inbox", pages: 2, onPayment: { _ in }))
        defer { inbox.close() }
        inbox.progress = NostrInbox.Progress()
        inbox.relayDeadline = 30
        var made: [StandIn] = []
        inbox.connect = { _, _ in let s = StandIn(); made.append(s); return s }
        inbox.open { answer = $0 }
        drain()
        let sub = inbox.asks[0].subscription
        for k in 0..<500 { inbox.took("[\"EVENT\",\"\(sub)\",\(fake(k + 1, at: since + 9_000 - k))]", relay: 0) }
        drain()
        XCTAssertEqual(made.count, 1, "a page of exactly its limit is an honest page")
        inbox.took("[\"EVENT\",\"\(sub)\",\(fake(501, at: since + 8_000))]", relay: 0)
        drain()
        XCTAssertEqual(made.count, 2, "a page past its limit held the read")
        XCTAssertNil(answer)
    }

    /// And the overall clock, however many bytes of real wraps it has been given, never passes `overallMostExtra` past
    /// `relayOverall`: wraps whose id is their own cost a relay nothing to make.
    func testTheOverallClockHasACeiling() throws {
        let q = try NostrCrypto.newKey()
        let pub = try NostrCrypto.publicKey(of: q)
        let flooder = try NostrCrypto.newKey()
        let inbox = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [q], since: 1_700_000_000)], label: "test id inbox",
                                             pages: 2, onPayment: { _ in }))
        defer { inbox.close() }
        inbox.progress = NostrInbox.Progress()
        inbox.relayDeadline = 5
        inbox.relayOverall = 0.3
        inbox.overallMostExtra = 0.4
        inbox.overallBytesPerSecond = 1                 // every byte a second: without a ceiling, never cut
        var made: [StandIn] = []
        inbox.connect = { _, _ in let s = StandIn(); made.append(s); return s }
        inbox.open { _ in }
        drain()
        let sub = inbox.asks[0].subscription
        var k = 0
        while made.count < 2, k < 25 {
            inbox.took("[\"EVENT\",\"\(sub)\",\(NostrEvent.json(try bigWrap(to: pub, at: 1_750_000_000 - k, size: 100, by: flooder)))]", relay: 0)
            k += 1
            pause(0.1)
        }
        XCTAssertEqual(made.count, 2, "a relay sending free wraps held the read past the ceiling")
        XCTAssertGreaterThanOrEqual(k, 6, "let go before the ceiling")
    }

    /// A REQ a relay dropped a line of (the per-second allowance) keeps no resume point when the relay is then let go, and
    /// one it had is cleared: it is asked again from its own start, so the dropped wrap is read again.
    func testADroppedREQKeepsNoResumePoint() throws {
        let q = try NostrCrypto.newKey()
        let pub = try NostrCrypto.publicKey(of: q)
        let flooder = try NostrCrypto.newKey()
        let progress = NostrInbox.Progress()
        var first: URL?
        func listen(drop: Bool) throws -> URL? {
            let inbox = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [q], since: 1_700_000_000)], label: "test id inbox",
                                                 pages: 2, onPayment: { _ in }))
            defer { inbox.close() }
            inbox.progress = progress
            inbox.relayDeadline = 0.3
            inbox.mostEventsPerSecond = drop ? 1 : 3_000
            inbox.secondsNow = { 1_800_000_000.5 }
            var made: [StandIn] = []
            var urls: [URL] = []
            inbox.connect = { url, _ in urls.append(url); let s = StandIn(); made.append(s); return s }
            inbox.open { _ in }
            drain()
            let sub = inbox.asks[0].subscription
            for k in 0..<3 {
                inbox.took("[\"EVENT\",\"\(sub)\",\(NostrEvent.json(try bigWrap(to: pub, at: 1_750_000_000 - k * 10, size: 10, by: flooder)))]", relay: 0)
            }
            for _ in 0..<10 where made.count < 2 { pause(0.1) }
            drain()
            return urls.first
        }
        first = try listen(drop: false)
        XCTAssertEqual(progress.count, 1, "a relay cut mid-page keeps where it was")
        var matched = false
        for _ in 0..<12 {
            if try listen(drop: true) == first { matched = true; break }
        }
        XCTAssertTrue(matched, "the relay cut was never asked first again")
        XCTAssertEqual(progress.count, 0, "a REQ with a dropped line kept a resume point past it")
    }

    // MARK: Android reviewer on 76c4c26f: ends that are not progress, and a resumed REQ

    private func oneRelayInbox(asks n: Int = 2, pages: Int = 3, since: Int = 1_700_000_000, secrets: [[UInt8]]? = nil,
                               onPayment: @escaping (String) -> Void = { _ in }) throws -> NostrInbox {
        let wanted = try (0..<n).map { i -> NostrInbox.Wanted in
            let key = try secrets.map { $0[i] } ?? NostrCrypto.newKey()
            return NostrInbox.Wanted(secrets: [key], since: since)
        }
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test id inbox", pages: pages, onPayment: onPayment))
        inbox.progress = NostrInbox.Progress()
        return inbox
    }

    /// An end for a REQ the relay has already ended moves no clock: a relay sending one every few seconds cannot hold the
    /// listen while it never ends the other REQs.
    func testARepeatedEndForAnEndedREQMovesNoClock() throws {
        let inbox = try oneRelayInbox()
        defer { inbox.close() }
        inbox.relayDeadline = 0.3
        var made: [StandIn] = []
        inbox.connect = { _, _ in let s = StandIn(); made.append(s); return s }
        var answer: Bool?
        inbox.open { answer = $0 }
        drain()
        let sub0 = inbox.asks[0].subscription
        inbox.took("[\"EOSE\",\"\(sub0)\"]", relay: 0)
        for _ in 0..<8 where made.count < 2 {
            pause(0.15)
            inbox.took("[\"EOSE\",\"\(sub0)\"]", relay: 0)
        }
        drain()
        XCTAssertGreaterThan(made.count, 1, "repeated ends for an ended REQ held the listen")
        XCTAssertNotEqual(answer, true)
    }

    /// A page that held only wraps this relay already sent in this listen is no progress: its end moves no clock.
    func testAPageOfWrapsSeenBeforeMovesNoClock() throws {
        let since = 1_700_000_000
        let inbox = try oneRelayInbox(since: since)
        defer { inbox.close() }
        inbox.relayDeadline = 0.3
        var made: [StandIn] = []
        inbox.connect = { _, _ in let s = StandIn(); made.append(s); return s }
        inbox.open { _ in }
        drain()
        let sub = inbox.asks[0].subscription
        pause(0.2)
        page(inbox, sub, relay: 0, top: since + 9_000, count: 500)          // new wraps: the clocks start again
        drain()
        pause(0.2)
        XCTAssertEqual(made.count, 1, "a page of new wraps did not move the deadline")
        page(inbox, sub, relay: 0, top: since + 9_000, count: 500)          // the same 500 again
        drain()
        pause(0.2)
        drain()
        XCTAssertEqual(made.count, 2, "a page of wraps seen before moved the deadline")
    }

    /// However it keeps its clocks moving, one relay has at most `relayMost` in one listen.
    func testOneRelayHasAtMostItsCeilingInAListen() throws {
        let q = try NostrCrypto.newKey()
        let pub = try NostrCrypto.publicKey(of: q)
        let flooder = try NostrCrypto.newKey()
        let inbox = try oneRelayInbox(asks: 1, secrets: [q])
        defer { inbox.close() }
        inbox.relayDeadline = 0.3
        inbox.relayOverall = 5
        inbox.relayMost = 0.6
        var made: [StandIn] = []
        inbox.connect = { _, _ in let s = StandIn(); made.append(s); return s }
        inbox.open { _ in }
        drain()
        let sub = inbox.asks[0].subscription
        var k = 0
        while made.count < 2, k < 20 {
            inbox.took("[\"EVENT\",\"\(sub)\",\(NostrEvent.json(try bigWrap(to: pub, at: 1_750_000_000 - k, size: 10, by: flooder)))]", relay: 0)
            k += 1
            pause(0.1)
        }
        XCTAssertEqual(made.count, 2, "a relay sending real wraps held the listen past its ceiling")
        XCTAssertGreaterThanOrEqual(k, 5)
    }

    /// A REQ asked from a resume point (`until` below the newest) is never heard whole when it ends: a payment wrapped since
    /// the first listen may sit above that point. It counts as cut, from its `since`, so the page asks the day again.
    func testAREQAskedFromAResumePointIsNotHeard() throws {
        let q = try NostrCrypto.newKey()
        let pub = try NostrCrypto.publicKey(of: q)
        let flooder = try NostrCrypto.newKey()
        let since = 1_700_000_000
        let progress = NostrInbox.Progress()
        var cutAt: URL?
        var heard: [Int] = []
        var cut: [Int: Int] = [:]
        var resumed = false
        for listen in 0..<14 {
            let inbox = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [q], since: since)], label: "test id inbox",
                                                 pages: 2, onPayment: { _ in }))
            inbox.progress = progress
            inbox.relayDeadline = 0.3
            inbox.onAskEnded = { heard.append($0) }
            var made: [StandIn] = []
            var urls: [URL] = []
            inbox.connect = { url, _ in urls.append(url); let s = StandIn(); made.append(s); return s }
            var answer: Bool?
            inbox.open { answer = $0 }
            drain()
            let sub = inbox.asks[0].subscription
            if listen == 0 {
                inbox.took("[\"EVENT\",\"\(sub)\",\(NostrEvent.json(try bigWrap(to: pub, at: since + 500, size: 10, by: flooder)))]", relay: 0)
                for _ in 0..<10 where made.count < 2 { pause(0.1) }
                cutAt = urls[0]
                XCTAssertEqual(progress.count, 1)
            } else if urls.first == cutAt {
                XCTAssertEqual(lastUntil(made[0], sub), since + 500, "asked from its resume point")
                inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 0)
                drain()
                XCTAssertEqual(answer, true)
                cut = inbox.cutOldest
                resumed = true
            }
            inbox.close()
            if resumed { break }
        }
        XCTAssertTrue(resumed, "the relay cut was never asked first again")
        XCTAssertEqual(heard, [], "a REQ asked from a resume point was heard whole")
        XCTAssertEqual(cut, [0: since], "and it is cut from its since, so the page asks again")
    }
}

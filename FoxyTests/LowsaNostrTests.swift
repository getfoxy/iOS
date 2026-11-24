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
}

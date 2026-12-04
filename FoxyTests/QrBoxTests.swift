import CryptoKit
import XCTest
@testable import Foxy

/// A Cashu Card 3.3's mailbox (FoxyBridge+QrBox.swift) and viewing key (CardViewKeys): what the page may ask, and how it is read.
final class QrBoxTests: XCTestCase {
    private let box = String(repeating: "ab", count: 32)
    private let now = 1_800_000_000

    override func setUp() {
        super.setUp()
        QrBox.cutLast = [:]
        QrBox.deadLast = []
    }

    func testAnAskNamesOneBoxInTheWindow() {
        let ask = QrBox.check(["box": box, "since": now - 86_400, "untils": [NSNull(), now - 3_600], "limit": 500, "most": 524_288], now: now)
        XCTAssertEqual(ask?.box, box)
        XCTAssertEqual(ask?.untils.count, QrBox.relays.count, "one until a relay, nil where the page named none")
        XCTAssertEqual(ask?.untils[1], now - 3_600)
        XCTAssertNil(ask?.untils[0])
        // never two boxes, nor a box that is not 32 lowercase hex bytes
        XCTAssertNil(QrBox.check(["box": box + box, "since": now, "limit": 1, "most": 1], now: now))
        XCTAssertNil(QrBox.check(["box": box.uppercased(), "since": now, "limit": 1, "most": 1], now: now))
        XCTAssertNil(QrBox.check(["box": [box, box], "since": now, "limit": 1, "most": 1], now: now))
        // since within the last 32 days and a day's margin; until after since; limit 1 to 500; most 1 byte to 2 MiB
        XCTAssertNil(QrBox.check(["box": box, "since": now - 40 * 86_400, "limit": 1, "most": 1], now: now))
        XCTAssertNil(QrBox.check(["box": box, "since": now, "untils": [now - 1], "limit": 1, "most": 1], now: now))
        XCTAssertNil(QrBox.check(["box": box, "since": now, "limit": 501, "most": 1], now: now))
        XCTAssertNil(QrBox.check(["box": box, "since": now, "limit": 1, "most": 3 * 1024 * 1024], now: now))
        XCTAssertNil(QrBox.check(["box": box, "since": true, "limit": 1, "most": 1], now: now))
        XCTAssertNil(QrBox.check(["box": box, "since": now, "untils": Array(repeating: NSNull(), count: QrBox.relays.count + 1), "limit": 1, "most": 1], now: now))
    }

    func testTheReqAndWhatARelaySays() {
        let ask = QrBox.check(["box": box, "since": now - 100, "limit": 500, "most": 10], now: now)!
        XCTAssertEqual(QrBox.req(subscription: "s1", ask: ask, until: now),
                       "[\"REQ\",\"s1\",{\"kinds\":[1059],\"#p\":[\"\(box)\"],\"since\":\(now - 100),\"until\":\(now),\"limit\":500}]")
        XCTAssertFalse(QrBox.req(subscription: "s1", ask: ask, until: nil).contains("until"))
        XCTAssertEqual(QrBox.heard("[\"EOSE\",\"s1\"]", subscription: "s1"), .end)
        XCTAssertEqual(QrBox.heard("[\"CLOSED\",\"s1\",\"x\"]", subscription: "s1"), .end)
        XCTAssertEqual(QrBox.heard("[\"EOSE\",\"s2\"]", subscription: "s1"), .other, "another subscription's end is not this one's")
        XCTAssertEqual(QrBox.heard("[\"EVENT\",\"s1\",{\"kind\":1,\"id\":\"x\"}]", subscription: "s1"), .other, "only kind 1059")
        if case .event(let json) = QrBox.heard("[\"EVENT\",\"s1\",{\"kind\":1059,\"id\":\"x\"}]", subscription: "s1") {
            XCTAssertTrue(json.contains("1059"))
        } else { XCTFail("an event of the box") }
        XCTAssertEqual(QrBox.answer([(true, ["{\"a\":1}"], false), (false, [], false)]),
                       "{\"relays\":[{\"ok\":true,\"full\":false,\"events\":[{\"a\":1}]},{\"ok\":false,\"full\":false,\"events\":[]}]}")
        XCTAssertEqual(QrBox.relays, ["wss://relay.minibits.cash", "wss://nostr.bitcoiner.social", "wss://relay.primal.net", "wss://purplerelay.com"],
                       "the page's four, in order")
        XCTAssertFalse(QrBox.relays.contains { $0.contains("wirednet") }, "relay.nostr.wirednet.jp refuses a nonce tag")
        XCTAssertFalse(QrBox.relays.contains { $0.contains("nos.lol") }, "nos.lol: Tor's exits cannot reach its host")
        XCTAssertFalse(QrBox.relays.contains { $0.contains("damus") }, "relay.damus.io is not among them (SPEC.md 4.1)")
        // every relay of a box at once on one circuit, each read to its end or `patience`: the page's 30 s wait covers the slowest
        XCTAssertLessThan(QrBox.patience, 30, "the page's wait for one box (30 s) covers every relay's, all running together")
    }

    func testAViewingKeyIsKeptReadAndWipedForOneCard() {
        let card = "02" + String(repeating: "11", count: 32)
        let V = String(repeating: "22", count: 32), v = String(repeating: "33", count: 32)
        XCTAssertEqual(try? CardViewKeys.check(["op": "keep", "key": card, "V": V, "v": v]).get(), .keep(card: card, V: V, v: v))
        XCTAssertEqual(try? CardViewKeys.check(["op": "read", "key": card]).get(), .read(card: card))
        XCTAssertEqual(try? CardViewKeys.check(["op": "wipe", "key": card]).get(), .wipe(card: card))
        XCTAssertNil(try? CardViewKeys.check(["op": "keep", "key": card, "V": V, "v": String(repeating: "0", count: 64)]).get(), "never a zero key")
        XCTAssertNil(try? CardViewKeys.check(["op": "keep", "key": card, "V": V]).get())
        XCTAssertNil(try? CardViewKeys.check(["op": "read", "key": "04" + String(repeating: "11", count: 32)]).get(), "a card's key is compressed")
        XCTAssertNil(try? CardViewKeys.check(["op": "list", "key": card]).get(), "no other op: nothing lists every card's key")
        let kept = CardViewKeys.encode(V: V, v: v)
        XCTAssertEqual(CardViewKeys.decode(kept)?.v, v)
        XCTAssertNil(CardViewKeys.decode("{\"V\":\"x\"}"))
        XCTAssertNotEqual(CardViewKeys.account(card), CardSecrets.account(card), "kept apart from the card's secret c")
    }

    /// A relay that answers one event and its end `after` seconds after the REQ, and notes the circuit it was asked on.
    private final class StandIn: NostrRelaySocket {
        let after: TimeInterval
        let events: Int
        var sub = ""
        var reads = 0
        init(after: TimeInterval, events: Int = 1) { self.after = after; self.events = events }
        func sendText(_ text: String, _ done: @escaping (Error?) -> Void) {
            if let data = text.data(using: .utf8), let list = try? JSONSerialization.jsonObject(with: data) as? [Any], let s = list[1] as? String { sub = s }
            done(nil)
        }
        func receiveText(_ done: @escaping (Swift.Result<String, Error>) -> Void) {
            reads += 1
            let n = reads
            let wait = n == 1 ? after : 0
            DispatchQueue.global().asyncAfter(deadline: .now() + wait) {
                if n <= self.events {
                    let pad = String(repeating: "a", count: 100)
                    done(.success("[\"EVENT\",\"\(self.sub)\",{\"kind\":1059,\"id\":\"\(n)-\(self.after)\",\"content\":\"\(pad)\"}]"))
                } else {
                    done(.success("[\"EOSE\",\"\(self.sub)\"]"))
                }
            }
        }
        func end() {}
    }

    /// The keeper, 2026-12-03: the relays of a box are asked at the same time, on the box's one circuit. Four relays each answering in
    /// 3 s give a box in about 3 s, not 12.
    func testTheRelaysOfABoxAreAskedTogetherOnItsOneCircuit() {
        let ask = QrBox.check(["box": box, "since": now - 100, "limit": 500, "most": 524_288], now: now)!
        var circuits: [String] = []
        let lock = NSLock()
        let relays = ["wss://a.example", "wss://b.example", "wss://c.example", "wss://d.example"]
        let done = expectation(description: "the box")
        let began = Date()
        var got: [(ok: Bool, events: [String], full: Bool)] = []
        QrBox.run(ask, relays: relays, circuit: "c1", patience: 20, connect: { _, circuit in
            lock.lock(); circuits.append(circuit); lock.unlock()
            return StandIn(after: 3)
        }) { r in got = r; done.fulfill() }
        wait(for: [done], timeout: 15)
        let took = Date().timeIntervalSince(began)
        XCTAssertLessThan(took, 4.5, "four relays of 3 s each, together: about 3 s (\(took))")
        XCTAssertGreaterThanOrEqual(took, 2.9)
        XCTAssertEqual(Set(circuits), ["c1"], "every relay on the box's one circuit")
        XCTAssertEqual(circuits.count, 4)
        XCTAssertEqual(got.count, 4)
        XCTAssertTrue(got.allSatisfy { $0.ok && $0.events.count == 1 }, "every relay's answer kept, in the relays' order")
    }

    /// Each relay brings at most its share of the box's bytes: one flooded relay cannot crowd out the others.
    func testEachRelayHasItsShareOfTheBytes() {
        // about 150 bytes an event; 1,200 bytes for the box: 300 a relay, two events each at most
        let ask = QrBox.check(["box": box, "since": now - 100, "limit": 500, "most": 1_200], now: now)!
        let relays = ["wss://a.example", "wss://b.example", "wss://c.example", "wss://d.example"]
        let done = expectation(description: "the box")
        var got: [(ok: Bool, events: [String], full: Bool)] = []
        var first = true
        QrBox.run(ask, relays: relays, circuit: "c2", patience: 20, connect: { _, _ in
            defer { first = false }
            return StandIn(after: 0.1, events: first ? 400 : 1)
        }) { r in got = r; done.fulfill() }
        wait(for: [done], timeout: 15)
        let total = got.flatMap { $0.events }.reduce(0) { $0 + $1.utf8.count }
        XCTAssertLessThanOrEqual(total, 1_200)
        XCTAssertLessThanOrEqual(got[0].events.reduce(0) { $0 + $1.utf8.count }, 300, "the flooded relay stops at its share")
        XCTAssertTrue(got[1...].allSatisfy { $0.events.count == 1 }, "and the others still bring theirs")
    }

    /// A relay that never answers is let go at `patience`, and the box is answered with the others.
    func testASilentRelayIsLetGoAtItsPatience() {
        let ask = QrBox.check(["box": box, "since": now - 100, "limit": 500, "most": 524_288], now: now)!
        let done = expectation(description: "the box")
        let began = Date()
        var got: [(ok: Bool, events: [String], full: Bool)] = []
        QrBox.run(ask, relays: ["wss://a.example", "wss://b.example"], circuit: "c3", patience: 1, connect: { url, _ in
            url.host == "a.example" ? StandIn(after: 0.1) : StandIn(after: 60)
        }) { r in got = r; done.fulfill() }
        wait(for: [done], timeout: 10)
        XCTAssertLessThan(Date().timeIntervalSince(began), 2)
        XCTAssertTrue(got[0].ok && !got[1].ok)
    }

    /// The keeper, 2026-12-03: one silent relay does not hold a till's look for 20 s. Three relays answering in 3 s and one silent: the
    /// box ends 3 s after the second relay's end, about 6 s in, the silent one answered not ok (a later look asks it again).
    func testASilentRelayIsCutThreeSecondsAfterTwoHaveEnded() {
        let ask = QrBox.check(["box": box, "since": now - 100, "limit": 500, "most": 524_288], now: now)!
        let done = expectation(description: "the box")
        let began = Date()
        var got: [(ok: Bool, events: [String], full: Bool)] = []
        QrBox.run(ask, relays: ["wss://a.example", "wss://b.example", "wss://c.example", "wss://silent.example"], circuit: "c4", patience: 20,
                  connect: { url, _ in url.host == "silent.example" ? StandIn(after: 60) : StandIn(after: 3) }) { r in got = r; done.fulfill() }
        wait(for: [done], timeout: 25)
        let took = Date().timeIntervalSince(began)
        XCTAssertLessThan(took, 7.5, "about 6 s, not 20 (\(took))")
        XCTAssertGreaterThanOrEqual(took, 5.5)
        XCTAssertTrue(got[0...2].allSatisfy { $0.ok && $0.events.count == 1 })
        XCTAssertFalse(got[3].ok, "the silent relay answered not ok: its cursor stays for a later look")
    }

    /// Review H2 (the reviewer's testRvAShareCutIsNotSaidAsAnEnd): a relay stopped at its share of the bytes is not answered as a relay
    /// read to its end: `full`, so the page keeps its cursor and asks on.
    func testAShareCutIsNotSaidAsAnEnd() {
        let ask = QrBox.check(["box": box, "since": now - 100, "limit": 500, "most": 1_200], now: now)!
        let done = expectation(description: "the box")
        var got: [(ok: Bool, events: [String], full: Bool)] = []
        var first = true
        QrBox.run(ask, relays: ["wss://a.example", "wss://b.example", "wss://c.example", "wss://d.example"], circuit: "c9", patience: 20, connect: { _, _ in
            defer { first = false }
            return StandIn(after: 0.1, events: first ? 400 : 1)
        }) { r in got = r; done.fulfill() }
        wait(for: [done], timeout: 15)
        XCTAssertFalse(got[0].ok && !got[0].full, "a relay cut by its share was answered ok and not full: the page takes the day as read to its end")
        XCTAssertTrue(got[0].full)
        XCTAssertFalse(got[1].full, "the others read to their end")
    }

    /// Review LOW: a relay always slower than the first two is still read: cut at one look's box, given its full patience at the next
    /// look's; a relay that does not answer in its full patience is not waited on again until it answers.
    func testASlowRelayCutOnceIsGivenItsPatienceNextLook() {
        QrBox.cutLast = [:]; QrBox.deadLast = []
        let was = QrBox.spareAfter
        QrBox.spareAfter = 0
        defer { QrBox.spareAfter = was; QrBox.cutLast = [:]; QrBox.deadLast = [] }
        let ask = QrBox.check(["box": box, "since": now - 100, "limit": 500, "most": 524_288], now: now)!
        let relays = ["wss://a.example", "wss://b.example", "wss://slow.example", "wss://dead.example"]
        let box = { () -> (results: [(ok: Bool, events: [String], full: Bool)], took: TimeInterval) in
            let done = self.expectation(description: "a box")
            let began = Date()
            var got: [(ok: Bool, events: [String], full: Bool)] = []
            QrBox.run(ask, relays: relays, circuit: "c10", patience: 3, grace: 0.5, connect: { url, _ in
                url.host == "slow.example" ? StandIn(after: 1.5) : url.host == "dead.example" ? StandIn(after: 60) : StandIn(after: 0.1)
            }) { r in got = r; done.fulfill() }
            self.wait(for: [done], timeout: 10)
            return (got, Date().timeIntervalSince(began))
        }
        let one = box()
        XCTAssertFalse(one.results[2].ok, "first look: the slow relay is cut after the grace")
        XCTAssertLessThan(one.took, 1.4)
        let two = box()
        XCTAssertTrue(two.results[2].ok && two.results[2].events.count == 1, "next look: the slow relay is given its patience and read")
        XCTAssertFalse(two.results[3].ok, "the dead relay, spared too, runs out its patience")
        let three = box()
        XCTAssertLessThan(three.took, 1.4, "a relay that did not answer in its full patience is not waited on again")
        XCTAssertFalse(three.results[3].ok)
    }

    // MARK: a note about money this phone sent to a card's printed code (QrNote)

    private func noteVector() throws -> [String: Any] {
        let url = repoRoot().appendingPathComponent("tests/fixtures/qr-claim/note.json")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    }

    func testANoteIsOnlyTheInnerLayerToOneBox() throws {
        let v = try noteVector()
        let inner = try XCTUnwrap((v["P"] as? [String: Any])?["inner"] as? String)
        let boxDay = try XCTUnwrap(v["box_day"] as? String)
        XCTAssertNotNil(QrNote.check(["box": boxDay, "inner": inner]))
        XCTAssertNil(QrNote.check(["box": boxDay.uppercased(), "inner": inner]), "a box is 32 lowercase hex bytes")
        XCTAssertNil(QrNote.check(["box": boxDay, "inner": "{\"v\":1,\"E\":\"02\",\"n\":\"00\",\"c\":\"x\"}"]))
        XCTAssertNil(QrNote.check(["box": boxDay, "inner": "hello"]), "nothing but the inner layer is posted")
        XCTAssertNil(QrNote.check(["box": boxDay, "inner": inner.replacingOccurrences(of: "{\"v\":1,", with: "{\"v\":1,\"x\":2,")]))
        XCTAssertNil(QrNote.check(["box": boxDay, "inner": String(repeating: "a", count: QrNote.mostInner + 1)]))
    }

    func testTheStampShowsTwentyBitsAndTheBoxOpensIt() throws {
        let v = try noteVector()
        let inner = try XCTUnwrap((v["P"] as? [String: Any])?["inner"] as? String)
        let box = NostrEvent.bytes(try XCTUnwrap(v["box_day"] as? String))
        let b = NostrEvent.bytes(try XCTUnwrap(v["b_day"] as? String))
        let ev = try QrNote.stamp(box: box, inner: inner, now: now)
        XCTAssertEqual(ev.kind, 1059)
        XCTAssertEqual(ev.createdAt, now)
        // exactly [["p", box], ["work", n as 16 lowercase hex]] (SPEC.md 4.1 of 2026-12-03): one stamp, one id
        XCTAssertEqual(ev.tags.count, 2)
        XCTAssertEqual(ev.tags[0], ["p", NostrEvent.hex(box)])
        XCTAssertEqual(ev.tags[1].count, 2)
        XCTAssertEqual(ev.tags[1].first, "work")
        let nHex = try XCTUnwrap(ev.tags[1].last)
        XCTAssertEqual(nHex.count, 16)
        XCTAssertTrue(nHex.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) })
        let n = try XCTUnwrap(UInt64(nHex, radix: 16))
        let c = QrNote.workCommit(pubkey: NostrEvent.bytes(ev.pubkey), box: box, createdAt: ev.createdAt, content: ev.content)
        XCTAssertGreaterThanOrEqual(QrNote.zeroBits(QrNote.workHash(c, n)), 20, "20 leading zero bits of SHA-256(c ‖ u64(n))")
        XCTAssertEqual(NostrEvent.withID(ev).id, ev.id, "the id is the event's own (NIP-01)")
        XCTAssertTrue(NostrCrypto.verify(NostrEvent.bytes(ev.sig), digest: NostrEvent.bytes(ev.id), pubkey: NostrEvent.bytes(ev.pubkey)))
        // the card's viewer opens it with the day's b, and finds the inner layer exactly
        let opened = NostrCrypto.decrypt(ev.content, conversationKey: try NostrCrypto.conversationKey(secret: b, peer: NostrEvent.bytes(ev.pubkey)))
        XCTAssertEqual(opened.map { String(decoding: $0, as: UTF8.self) }, inner)
        // and a second note of the same inner is another throwaway key
        XCTAssertNotEqual(try QrNote.stamp(box: box, inner: inner, now: now, bits: 8).pubkey, ev.pubkey)
    }

    /// The stamp's work loop (`QrNote.grind`): the same n as the plain loop over `workHash` finds, for many commitments, and allocation-free
    /// fast. 20 bits is about a million tries: well under the 0.8 to 5.4 s the allocating loop took in a Debug build.
    func testTheGrindFindsTheSameNAndIsFast() throws {
        for seed in 0..<24 {
            let c = [UInt8](SHA256.hash(data: Data("grind \(seed)".utf8)))
            var plain: UInt64 = 0
            while QrNote.zeroBits(QrNote.workHash(c, plain)) < 10 { plain += 1 }
            XCTAssertEqual(QrNote.grind(c, bits: 10), plain, "seed \(seed)")
        }
        // timed: eight 20-bit grinds, by the cost of one try (a grind's length is luck: about 0.69 × 2^20 tries at the median)
        var tries: UInt64 = 0
        var secs = 0.0
        for seed in 0..<8 {
            let c = [UInt8](SHA256.hash(data: Data("timed \(seed)".utf8)))
            let t0 = CFAbsoluteTimeGetCurrent()
            let n = QrNote.grind(c, bits: 20)
            secs += CFAbsoluteTimeGetCurrent() - t0
            tries += n + 1
            XCTAssertGreaterThanOrEqual(QrNote.zeroBits(QrNote.workHash(c, n)), 20)
        }
        let perTry = secs / Double(tries)
        let median = perTry * 0.693 * 1_048_576
        print("[foxy] qr stamp: \(Int(perTry * 1e9)) ns a try, a 20-bit stamp's median \(Int(median * 1000)) ms (\(tries) tries, this build)")
        // the allocating loop was about 4,000 ns a try in this Debug build on the simulator (2.9 s at the median)
        XCTAssertLessThan(perTry, 1.5e-6, "under 1.5 µs a try in a Debug build on the simulator")
    }

    /// The commitment and the work hash as the shared vectors have them (note Q's event, `work_commit`, `work_hash`: ref.py outer_event).
    func testTheWorkIsTheVectorsWork() throws {
        let q = try XCTUnwrap(try noteVector()["Q"] as? [String: Any])
        let ev = try XCTUnwrap(q["event"] as? [String: Any])
        let tags = try XCTUnwrap(ev["tags"] as? [[String]])
        let c = QrNote.workCommit(pubkey: NostrEvent.bytes(try XCTUnwrap(ev["pubkey"] as? String)), box: NostrEvent.bytes(tags[0][1]),
                                  createdAt: try XCTUnwrap((ev["created_at"] as? NSNumber)?.intValue), content: try XCTUnwrap(ev["content"] as? String))
        XCTAssertEqual(NostrEvent.hex(c), q["work_commit"] as? String)
        let n = try XCTUnwrap(UInt64(tags[1][1], radix: 16))
        XCTAssertEqual(NostrEvent.hex(QrNote.workHash(c, n)), q["work_hash"] as? String)
        XCTAssertEqual(QrNote.zeroBits(QrNote.workHash(c, n)), (q["work_bits"] as? NSNumber)?.intValue)
    }

    /// Answered once two relays have said OK (SPEC.md 3.2 step 4), and every relay is still posted to.
    func testANoteGoesToEveryRelayAndIsAnsweredAtTwo() {
        let saved = NostrDelivery.publishOne
        defer { NostrDelivery.publishOne = saved }
        var asked: [String] = []
        NostrDelivery.publishOne = { message, _, relay, done in
            asked.append(relay.absoluteString)
            XCTAssertTrue(message.hasPrefix("[\"EVENT\",{\"id\":"))
            done(relay.host == "purplerelay.com" ? "no" : nil)
        }
        let ev = NostrEvent.Event(id: String(repeating: "0", count: 64), pubkey: String(repeating: "1", count: 64), createdAt: now, kind: 1059,
                                  tags: [], content: "x", sig: String(repeating: "2", count: 128))
        let got = expectation(description: "answered")
        var answers = 0
        QrNote.post(ev) { took in
            answers += 1
            XCTAssertEqual(took, 2)
            got.fulfill()
        }
        wait(for: [got], timeout: 5)
        XCTAssertEqual(asked, QrBox.relays)
        XCTAssertEqual(answers, 1, "answered once")
    }

    /// A relay that never answers does not hold the payer: two OKs are the answer at once (review of qr/app-pay, finding 6).
    func testADeadRelayDoesNotHoldTheAnswer() {
        let saved = NostrDelivery.publishOne
        defer { NostrDelivery.publishOne = saved }
        var late: ((String?) -> Void)?
        NostrDelivery.publishOne = { _, _, relay, done in
            if relay.host == "relay.minibits.cash" { late = done; return }    // silent, as a dead relay is for 25 s
            done(relay.host == "purplerelay.com" ? "no" : nil)
        }
        let ev = NostrEvent.Event(id: String(repeating: "0", count: 64), pubkey: String(repeating: "1", count: 64), createdAt: now, kind: 1059,
                                  tags: [], content: "x", sig: String(repeating: "2", count: 128))
        let got = expectation(description: "answered with one relay still out")
        QrNote.post(ev) { took in
            XCTAssertEqual(took, 2)
            got.fulfill()
        }
        wait(for: [got], timeout: 2)
        late?(nil)    // its answer, after: nothing more is said
        let quiet = expectation(description: "nothing more")
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { quiet.fulfill() }
        wait(for: [quiet], timeout: 2)
    }

    /// Fewer than two relays took it: answered once every relay has answered, with how many did.
    func testFewerThanTwoIsSaidOnceAllHaveAnswered() {
        let saved = NostrDelivery.publishOne
        defer { NostrDelivery.publishOne = saved }
        NostrDelivery.publishOne = { _, _, relay, done in done(relay.host == "relay.primal.net" ? nil : "no") }
        let ev = NostrEvent.Event(id: String(repeating: "0", count: 64), pubkey: String(repeating: "1", count: 64), createdAt: now, kind: 1059,
                                  tags: [], content: "x", sig: String(repeating: "2", count: 128))
        let got = expectation(description: "answered")
        QrNote.post(ev) { took in
            XCTAssertEqual(took, 1)
            got.fulfill()
        }
        wait(for: [got], timeout: 5)
    }
}

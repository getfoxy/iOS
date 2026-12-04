import XCTest
import CryptoKit
import Network
@testable import Foxy

/// The receiving half of the Nostr transport: the `nprofile` a request names,
/// and the unwrapping of a payment sent to it.
///
/// Both halves are written here, so a mistake shared by both would pass
/// unnoticed. The defence is external vectors: the bech32 encoder is checked
/// against BIP-173's own test strings and against NIP-19's worked `nprofile`
/// example, neither of which Foxy produced.
final class NostrInboxTests: XCTestCase {

    /// Every test starts with no relay skipped: `NostrInbox.RelayHealth.shared` lives for the run, and a test's
    /// deliberate refusals would otherwise skip a relay for the tests after it.
    override func setUp() {
        super.setUp()
        NostrInbox.RelayHealth.shared.clear()
    }

    // MARK: bech32, written as well as read

    /// BIP-173's valid strings. If the encoder disagrees with these it is not
    /// bech32, whatever the decoder thinks.
    ///
    /// Only the vectors that carry data: Foxy's decoder wants at least one
    /// data byte (`values.count > 6`), which is right for an `nprofile` — one
    /// with no payload names nobody — but means the spec's empty-data strings
    /// ("a12uel5l", "?1ezyfcl") cannot be read back here to compare.
    func testEncodesBIP173Vectors() {
        let vectors = [
            "abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxw",
            "11qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqc8247j",
            "split1checkupstagehandshakeupstreamerranterredcaperred2y9e3w",
        ]
        for text in vectors {
            guard let (prefix, data) = Bech32.decode(text) else {
                XCTFail("could not read the vector \(text)"); continue
            }
            XCTAssertEqual(Bech32.encode(prefix: prefix, data: data), text,
                           "re-encoding \(text) did not give it back")
        }
    }

    /// NIP-19's own worked example. The key and relays are the spec's, and so
    /// is the string: nothing here was produced by this code.
    func testNIP19NprofileExample() {
        let pubkey = NostrEvent.bytes("3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d")
        let relays = ["wss://r.x.com", "wss://djbas.sadkb.com"]
        let expected = "nprofile1qqsrhuxx8l9ex335q7he0f09aej04zpazpl0ne2cgukyaw"
            + "d24mayt8gpp4mhxue69uhhytnc9e3k7mgpz4mhxue69uhkg6nzv9ejuumpv34kytnrdaksjlyr9p"
        XCTAssertEqual(Bech32.nprofile(pubkey: pubkey, relays: relays), expected)
    }

    /// And what Foxy writes, Foxy reads.
    func testNprofileRoundTrip() throws {
        let secret = try NostrCrypto.newKey()
        let pubkey = try NostrCrypto.publicKey(of: secret)
        let relays = NostrInbox.relays
        let text = try XCTUnwrap(Bech32.nprofile(pubkey: pubkey, relays: relays))
        XCTAssertTrue(text.hasPrefix("nprofile1"))
        let read = try XCTUnwrap(Bech32.nprofile(text))
        XCTAssertEqual(read.pubkey, pubkey)
        XCTAssertEqual(read.relays, relays)
    }

    func testNprofileRefusesAKeyOfTheWrongLength() {
        XCTAssertNil(Bech32.nprofile(pubkey: [1, 2, 3], relays: []))
    }

    // MARK: a payment, wrapped and unwrapped

    func testUnwrapsAPaymentSentToThisKey() throws {
        let secret = try NostrCrypto.newKey()
        let pubkey = try NostrCrypto.publicKey(of: secret)
        let payment = #"{"id":"74134073","mint":"https://mint.test","unit":"sat","proofs":[]}"#
        let wrap = try NostrEvent.giftWrapped(payload: payment, receiver: pubkey)

        let rumor = try XCTUnwrap(NostrEvent.unwrap(wrap, to: secret))
        XCTAssertEqual(rumor.content, payment)
        XCTAssertEqual(rumor.kind, 14)
    }

    func testAPaymentForSomebodyElseDoesNotOpen() throws {
        let mine = try NostrCrypto.newKey()
        let theirs = try NostrCrypto.publicKey(of: try NostrCrypto.newKey())
        let wrap = try NostrEvent.giftWrapped(payload: "{}", receiver: theirs)
        XCTAssertNil(NostrEvent.unwrap(wrap, to: mine))
    }

    /// A relay hands out whatever it likes. A wrap whose signature does not
    /// hold must not open, or a relay could put words in a payer's mouth.
    func testARewrittenWrapIsRefused() throws {
        let secret = try NostrCrypto.newKey()
        let pubkey = try NostrCrypto.publicKey(of: secret)
        var wrap = try NostrEvent.giftWrapped(payload: "{}", receiver: pubkey)
        XCTAssertNotNil(NostrEvent.unwrap(wrap, to: secret), "the untouched wrap should open")

        var broken = wrap
        broken.sig = String(repeating: "0", count: 128)
        XCTAssertNil(NostrEvent.unwrap(broken, to: secret), "a bad signature opened")

        broken = wrap
        broken.id = String(repeating: "0", count: 64)
        XCTAssertNil(NostrEvent.unwrap(broken, to: secret), "a wrong id opened")

        wrap.kind = 1
        XCTAssertNil(NostrEvent.unwrap(wrap, to: secret), "a wrap of the wrong kind opened")
    }

    /// The seal may only carry its own author's rumor. Without this check,
    /// anyone could take a rumor somebody else wrote and seal it as their own.
    func testASealCannotCarryAnotherAuthorsRumor() throws {
        let secret = try NostrCrypto.newKey()
        let pubkey = try NostrCrypto.publicKey(of: secret)

        // a rumor written by a key that is not the one sealing it
        let stranger = try NostrCrypto.newKey()
        let strangerPub = try NostrCrypto.publicKey(of: stranger)
        let rumor = NostrEvent.withID(NostrEvent.Event(
            id: "", pubkey: NostrEvent.hex(strangerPub), createdAt: 1, kind: 14,
            tags: [["p", NostrEvent.hex(pubkey)]], content: "{}", sig: ""))

        let sealKey = try NostrCrypto.newKey()
        let sealPub = try NostrCrypto.publicKey(of: sealKey)
        let toReceiver = try NostrCrypto.conversationKey(secret: sealKey, peer: pubkey)
        let seal = try NostrEvent.signed(NostrEvent.Event(
            id: "", pubkey: NostrEvent.hex(sealPub), createdAt: 1, kind: 13, tags: [],
            content: NostrCrypto.encrypt(Array(NostrEvent.json(rumor).utf8), conversationKey: toReceiver),
            sig: ""), with: sealKey)

        let wrapKey = try NostrCrypto.newKey()
        let wrapPub = try NostrCrypto.publicKey(of: wrapKey)
        let fromWrap = try NostrCrypto.conversationKey(secret: wrapKey, peer: pubkey)
        let wrap = try NostrEvent.signed(NostrEvent.Event(
            id: "", pubkey: NostrEvent.hex(wrapPub), createdAt: 1, kind: 1059,
            tags: [["p", NostrEvent.hex(pubkey)]],
            content: NostrCrypto.encrypt(Array(NostrEvent.json(seal).utf8), conversationKey: fromWrap),
            sig: ""), with: wrapKey)

        XCTAssertNil(NostrEvent.unwrap(wrap, to: secret),
                     "a seal carrying somebody else's rumor was accepted")
    }

    /// The subscription must cover NIP-59's backdating.
    ///
    /// A gift wrap's `created_at` is random up to two days in the past, on
    /// purpose, so that it says nothing about when the message was really
    /// sent. A `since` measured from when the inbox opened therefore filters
    /// out almost every real payment — about 0.03% of wraps would have landed
    /// inside the one minute this first asked for, and the first live payment
    /// from cashu.me duly never arrived.
    func testTheSubscriptionCoversTheWholeBackdatingWindow() throws {
        let source = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Nostr/NostrInbox.swift"),
                                encoding: .utf8)
        XCTAssertTrue(source.contains("- backdating - "),
                      "the subscription no longer measures `since` from the backdating window")

        // and the window really is as wide as what giftWrapped produces
        let now = 1_700_000_000
        var oldest = now
        for _ in 0..<4000 { oldest = min(oldest, NostrEvent.backdated(now: now)) }
        let since = now - 172_800 - 3600
        XCTAssertLessThanOrEqual(since, oldest,
                                 "a wrap backdated to \(now - oldest)s ago falls outside `since`")
    }

    // MARK: the inbox itself

    /// Two inboxes never share a key: it is made for one request and dies with
    /// it, which is the whole privacy cost of this transport being bounded.
    func testEveryInboxHasItsOwnKey() throws {
        let a = try XCTUnwrap(NostrInbox(onPayment: { _ in }))
        let b = try XCTUnwrap(NostrInbox(onPayment: { _ in }))
        let one = try XCTUnwrap(a.nprofile), two = try XCTUnwrap(b.nprofile)
        XCTAssertNotEqual(one, two)
        a.close(); b.close()
    }

    /// Build 30 (item 524(a)): a request names ONE relay, so its code is short enough for one still QR. The inbox itself still
    /// listens on every relay, so a payer holding an older request that names three (or a payer that picks any of the three) reaches it.
    func testARequestNamesOneRelayAndTheInboxStillListensOnAll() throws {
        var made: [StandIn] = []
        let inbox = try XCTUnwrap(NostrInbox(secret: try NostrCrypto.newKey(), since: 1000, label: "test inbox",
                                             pages: 3, onPayment: { _ in }))
        defer { inbox.close() }
        let named = try XCTUnwrap(Bech32.nprofile(try XCTUnwrap(inbox.nprofile))).relays
        XCTAssertEqual(named, [NostrInbox.relays[0]], "one relay, the first of the usual ones")
        inbox.connect = { url, _ in let s = StandIn(url, refuses: false); made.append(s); return s }
        let opened = expectation(description: "open answers")
        inbox.open { _ in opened.fulfill() }
        wait(for: [opened], timeout: 2)
        XCTAssertEqual(Set(made.map { $0.url.host ?? "" }), Set(NostrInbox.relays.compactMap { URL(string: $0)?.host }),
                       "every usual relay is listened on, whichever one the request names")
    }

    /// The relay named is the healthiest: the first one `RelayHealth` does not skip.
    func testTheRelayARequestNamesIsOneRelayHealthDoesNotSkip() throws {
        let inbox = try XCTUnwrap(NostrInbox(onPayment: { _ in }))
        defer { inbox.close() }
        let health = NostrInbox.RelayHealth()
        inbox.health = health
        let first = try XCTUnwrap(URL(string: NostrInbox.relays[0]))
        health.failed(first); health.failed(first)
        XCTAssertTrue(health.skips(first))
        let named = try XCTUnwrap(Bech32.nprofile(try XCTUnwrap(inbox.nprofile))).relays
        XCTAssertEqual(named, [NostrInbox.relays[1]], "the skipped relay is not the one named; the next is")
    }

    /// REVIEWER: the first relay refuses this listen (as relay.damus.io did every listen 2026-11-28); the request must not name it.
    func testReviewerNamedRelayIsOneThatListens() throws {
        let inbox = try XCTUnwrap(NostrInbox(onPayment: { _ in }))
        defer { inbox.close() }
        inbox.health = NostrInbox.RelayHealth()
        let dead = URL(string: NostrInbox.relays[0])!.host!
        inbox.connect = { url, _ in StandIn(url, refuses: url.host == dead) }
        let opened = expectation(description: "open answers")
        var answer: Bool?
        inbox.open { ok in answer = ok; opened.fulfill() }
        wait(for: [opened], timeout: 2)
        let drained = expectation(description: "drained")
        DispatchQueue.main.async { DispatchQueue.main.async { drained.fulfill() } }
        wait(for: [drained], timeout: 2)
        XCTAssertEqual(answer, true); XCTAssertTrue(inbox.isOpen)
        let named = try XCTUnwrap(Bech32.nprofile(try XCTUnwrap(inbox.nprofile))).relays
        XCTAssertNotEqual(named, [NostrInbox.relays[0]], "the request names the one relay that refused to listen")
    }

    /// A closed inbox names nothing, so a request cannot go out pointing at a
    /// key nobody is listening on.
    func testAClosedInboxNamesNothing() throws {
        let inbox = try XCTUnwrap(NostrInbox(onPayment: { _ in }))
        XCTAssertNotNil(inbox.nprofile)
        inbox.close()
        XCTAssertNil(inbox.nprofile)
    }

    /// Only EVENT lines for this subscription are read, and each wrap once —
    /// every relay sends the same one, because the payer published to them all.
    func testRelayChatterIsIgnoredAndWrapsAreDeduplicated() throws {
        var payments = [String]()
        let inbox = try XCTUnwrap(NostrInbox(onPayment: { payments.append($0) }))
        defer { inbox.close() }
        let pubkey = try XCTUnwrap(Bech32.nprofile(try XCTUnwrap(inbox.nprofile))).pubkey
        let wrap = try NostrEvent.giftWrapped(payload: #"{"id":"abc"}"#, receiver: pubkey)
        let event = NostrEvent.json(wrap)

        let sub = inbox.subscription

        inbox.took(#"["EOSE","\#(sub)"]"#)
        inbox.took(#"["NOTICE","hello"]"#)
        inbox.took(#"["EVENT","not-this-subscription",\#(event)]"#)
        XCTAssertEqual(payments.count, 0, "chatter was taken for a payment")

        inbox.took(#"["EVENT","\#(sub)",\#(event)]"#)
        inbox.took(#"["EVENT","\#(sub)",\#(event)]"#)   // the same wrap from a second relay
        XCTAssertEqual(payments, [#"{"id":"abc"}"#], "the same payment was announced twice")
    }

    // MARK: the till's one inbox for every code (review of 9a4478a1, M3)

    /// The keeper listens on all its cashier codes, up to forty, in one inbox of one REQ per relay, and
    /// hands each payment on under the code whose key opened it (`onPaymentTo`). Eight inboxes of one key
    /// each were four sockets apiece, so the phone took eight codes at most.
    func testOneInboxOfManyKeysSaysWhichKeyEachPaymentCameTo() throws {
        var secrets = [[UInt8]]()
        for _ in 0..<40 { secrets.append(try NostrCrypto.newKey()) }
        let keys = try secrets.map { NostrEvent.hex(try NostrCrypto.publicKey(of: $0)).lowercased() }
        var plain = [String]()
        var got = [(String, String)]()
        let inbox = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: secrets, since: 1_700_000_000)],
                                             label: "test till", everyRelay: true, onPayment: { plain.append($0) }))
        defer { inbox.close() }
        inbox.onPaymentTo = { body, key in got.append((body, key)) }
        XCTAssertEqual(inbox.asks.count, 1, "forty codes are one REQ")
        XCTAssertEqual(inbox.asks[0].pubkeys.count, NostrInbox.askKeys, "padded to the same size whatever the count")
        XCTAssertFalse(inbox.oneRelay, "at every relay, as each code's own inbox was")
        let sub = inbox.subscription
        for i in [0, 17, 39] {
            let wrap = try NostrEvent.giftWrapped(payload: #"{"n":\#(i)}"#, receiver: try NostrCrypto.publicKey(of: secrets[i]))
            inbox.took(#"["EVENT","\#(sub)",\#(NostrEvent.json(wrap))]"#)
        }
        // one to a key the inbox does not hold is not opened
        let stranger = try NostrEvent.giftWrapped(payload: "{}", receiver: try NostrCrypto.publicKey(of: try NostrCrypto.newKey()))
        inbox.took(#"["EVENT","\#(sub)",\#(NostrEvent.json(stranger))]"#)
        XCTAssertEqual(plain, [], "a payment went to the inbox's plain callback instead of saying its key")
        XCTAssertEqual(got.map(\.0), [#"{"n":0}"#, #"{"n":17}"#, #"{"n":39}"#])
        XCTAssertEqual(got.map(\.1), [keys[0], keys[17], keys[39]], "each payment named the key that opened it")
    }

    /// The bridge's side of that one inbox: a payment's key names its code, a code dropped (its key thrown away)
    /// is taken off so nothing more is handed on for it, and closing forgets them all.
    func testTheTillInboxNamesEachKeysCodeAndForgetsADroppedOne() throws {
        let a = try NostrCrypto.newKey(), b = try NostrCrypto.newKey()
        let ka = NostrEvent.hex(try NostrCrypto.publicKey(of: a)).lowercased()
        let kb = NostrEvent.hex(try NostrCrypto.publicKey(of: b)).lowercased()
        let inbox = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [a, b], since: 1_700_000_000)],
                                             label: "test till", everyRelay: true, onPayment: { _ in }))
        // no relay: the socket is a test's (nothing is opened over Tor or anywhere else)
        inbox.connect = { _, _ in nil }
        let boxes = FoxyBridge.TillInboxes()
        boxes.start([FoxyBridge.TillInboxes.combined: inbox], codes: [ka: "aaaaaaaaaaaaaaaa", kb: "bbbbbbbbbbbbbbbb"]) { _ in }
        XCTAssertEqual(boxes.code(for: ka), "aaaaaaaaaaaaaaaa")
        XCTAssertEqual(boxes.code(for: kb.uppercased()), "bbbbbbbbbbbbbbbb", "a key is read in either case")
        boxes.drop("aaaaaaaaaaaaaaaa")
        XCTAssertNil(boxes.code(for: ka), "a dropped code still had its payments handed on")
        XCTAssertEqual(boxes.code(for: kb), "bbbbbbbbbbbbbbbb", "dropping one code took another off")
        // the dropped code's secret goes from the one inbox now, not at the next open (red team DEP-T8.2)
        XCTAssertFalse(inbox.holds(ka), "a dropped code's key stayed in the open inbox")
        XCTAssertTrue(inbox.holds(kb))
        XCTAssertNotNil(boxes.open[FoxyBridge.TillInboxes.combined], "the other code stopped being listened on")
        // and with no code left, the inbox closes
        boxes.drop("bbbbbbbbbbbbbbbb")
        XCTAssertFalse(inbox.holds(kb))
        XCTAssertNil(boxes.open[FoxyBridge.TillInboxes.combined])
        boxes.close()
        XCTAssertNil(boxes.code(for: kb))
    }

    /// The till's REQs: eight codes each, read back page by page, and the same filler keys whenever the same codes are
    /// asked for (review 2 of b19/till, R2 and R3). A fresh filler set each wake let a relay compare two REQs and keep
    /// only the keys in both: the real ones.
    func testTheTillsREQsAreSmallPagedAndTheSameEachTime() throws {
        var secrets = [[UInt8]]()
        for _ in 0..<20 { secrets.append(try NostrCrypto.newKey()) }
        let groups = stride(from: 0, to: 20, by: 8).map { Array(secrets[$0..<min($0 + 8, 20)]) }
        let wanted = groups.map { NostrInbox.Wanted(secrets: $0, since: 1_700_000_000) }
        let one = try XCTUnwrap(NostrInbox(asks: wanted, label: "till", pages: 8, everyRelay: true, stablePads: true, onPayment: { _ in }))
        let two = try XCTUnwrap(NostrInbox(asks: wanted, label: "till", pages: 8, everyRelay: true, stablePads: true, onPayment: { _ in }))
        defer { one.close(); two.close() }
        XCTAssertEqual(one.asks.count, 3, "twenty codes are three REQs of eight at most")
        XCTAssertEqual(one.asks.map { $0.pubkeys.map { NostrEvent.hex($0) } }, two.asks.map { $0.pubkeys.map { NostrEvent.hex($0) } },
                       "the same codes were asked for with other filler keys")
        let fresh = try XCTUnwrap(NostrInbox(asks: wanted, label: "id", pages: 8, everyRelay: true, onPayment: { _ in }))
        defer { fresh.close() }
        XCTAssertNotEqual(fresh.asks[0].pubkeys.map { NostrEvent.hex($0) }.sorted(), one.asks[0].pubkeys.map { NostrEvent.hex($0) }.sorted(),
                          "an inbox not asked for stable fillers makes its own")
    }

    /// The fillers are worked out from the REQ's secrets, not its public keys: the same codes give the same REQ, but a
    /// relay that tries the public recipe on the keys it holds finds none of them (review 2, round 2, S1).
    func testTheTillsFillersComeFromSecretsNobodyElseHolds() throws {
        var secrets = [[UInt8]]()
        for _ in 0..<3 { secrets.append(try NostrCrypto.newKey()) }
        let a = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: secrets, since: 1_700_000_000)], label: "till",
                                         pages: 8, everyRelay: true, stablePads: true, onPayment: { _ in }))
        let b = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: secrets.reversed(), since: 1_700_000_000)], label: "till",
                                         pages: 8, everyRelay: true, stablePads: true, onPayment: { _ in }))
        defer { a.close(); b.close() }
        let sent = a.asks[0].pubkeys.map { NostrEvent.hex($0) }
        XCTAssertEqual(sent, b.asks[0].pubkeys.map { NostrEvent.hex($0) }, "the same codes in another order gave another REQ")
        // the public recipe of c057eadd, tried on the right three keys, finds no filler of the REQ
        let real = try secrets.map { NostrEvent.hex(try NostrCrypto.publicKey(of: $0)) }.sorted()
        for n in 0..<8 {
            var data = Data("foxy-inbox-pad-v1".utf8)
            for k in real { data.append(contentsOf: Array(k.utf8)) }
            withUnsafeBytes(of: UInt32(n).bigEndian) { data.append(contentsOf: $0) }
            let guess = [UInt8](SHA256.hash(data: data))
            if let p = try? NostrCrypto.publicKey(of: guess) { XCTAssertFalse(sent.contains(NostrEvent.hex(p)), "a filler came from the public keys") }
            var v2 = Data("foxy-inbox-pad-v2".utf8)
            for k in real { v2.append(contentsOf: Array(k.utf8)) }
            withUnsafeBytes(of: UInt32(n).bigEndian) { v2.append(contentsOf: $0) }
            if let p = try? NostrCrypto.publicKey(of: [UInt8](SHA256.hash(data: v2))) { XCTAssertFalse(sent.contains(NostrEvent.hex(p))) }
        }
    }

    /// A wake reads back only while pages bring wraps no earlier open saw, and no more than its budget from one relay
    /// (review 2, round 2, C1): a flood read once costs the next wake one page, not eight.
    func testTheTillsPagingStopsAtWhatItHasSeenAndAtItsBudget() throws {
        let secret = try NostrCrypto.newKey()
        let since = 1_700_000_000
        let remembered = NostrInbox.Remembered(cap: 20000)
        func page(_ inbox: NostrInbox, from top: Int) {
            let sub = inbox.subscription
            for k in 0..<500 {
                let fake = "{\"id\":\"\(String(format: "%064x", top - k))\",\"pubkey\":\"\(String(repeating: "a", count: 64))\",\"created_at\":\(top - k),"
                    + "\"kind\":1059,\"tags\":[],\"content\":\"x\",\"sig\":\"\(String(repeating: "b", count: 128))\"}"
                inbox.took("[\"EVENT\",\"\(sub)\",\(fake)]", relay: 1)
            }
            inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 1)
        }
        let first = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [secret], since: since)], label: "till", pages: 8,
                                             everyRelay: true, stablePads: true, onPayment: { _ in }))
        first.remembered = remembered
        var asks1 = 0
        first.sendAsk = { _, _ in asks1 += 1 }
        page(first, from: since + 9999)
        XCTAssertEqual(asks1, 1, "a page of wraps never seen asks for the next")
        first.close()
        let again = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [secret], since: since)], label: "till", pages: 8,
                                             everyRelay: true, stablePads: true, onPayment: { _ in }))
        again.remembered = remembered
        var asks2 = 0
        again.sendAsk = { _, _ in asks2 += 1 }
        page(again, from: since + 9999)
        XCTAssertEqual(asks2, 0, "the same page on the next wake asked for more")
        again.close()
        let capped = try XCTUnwrap(NostrInbox(asks: [NostrInbox.Wanted(secrets: [secret], since: since)], label: "till", pages: 8,
                                              everyRelay: true, stablePads: true, onPayment: { _ in }))
        capped.remembered = NostrInbox.Remembered(cap: 20000)
        capped.eventBudget = 900
        var asks3 = 0
        capped.sendAsk = { _, _ in asks3 += 1 }
        page(capped, from: since + 9999)
        page(capped, from: since + 9499)
        XCTAssertEqual(asks3, 1, "past its budget a relay was asked for another page")
        capped.close()
    }

    // MARK: paging back (the Ecash ID's inbox, M1)

    /// A relay answers at most `limit` wraps to one REQ. The Ecash ID's inbox
    /// reaches back thirty-two days, so a full page is followed by the next, up
    /// to before its oldest wrap (`until`), until a page is not full, `since` is
    /// reached, or eight pages have been asked.
    func testAFullPageAsksForTheNextBackToSince() throws {
        let secret = try NostrCrypto.newKey()
        let since = 1_700_000_000
        let inbox = try XCTUnwrap(NostrInbox(secret: secret, since: since, label: "test", pages: 3, onPayment: { _ in }))
        defer { inbox.close() }
        var asks: [(Int, String)] = []
        inbox.sendAsk = { asks.append(($0, $1)) }
        let sub = inbox.subscription
        // 500 wraps that parse but open for no one, the oldest at since + 5000
        func page(from top: Int) {
            for k in 0..<500 {
                let fake = "{\"id\":\"\(String(format: "%064x", top - k))\",\"pubkey\":\"\(String(repeating: "a", count: 64))\",\"created_at\":\(top - k),"
                    + "\"kind\":1059,\"tags\":[],\"content\":\"x\",\"sig\":\"\(String(repeating: "b", count: 128))\"}"
                inbox.took("[\"EVENT\",\"\(sub)\",\(fake)]", relay: 2)
            }
        }
        page(from: since + 5499)
        inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 2)
        XCTAssertEqual(asks.count, 1, "a full page asks for the next")
        XCTAssertEqual(asks.first?.0, 2, "of the same relay")
        XCTAssertTrue(asks.first?.1.contains("\"since\":\(since),\"until\":\(since + 5000),\"limit\":500") == true, asks.first?.1 ?? "")
        page(from: since + 4999)
        inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 2)
        XCTAssertEqual(asks.count, 2)
        XCTAssertTrue(asks.last?.1.contains("\"until\":\(since + 4500)") == true, asks.last?.1 ?? "")
        // the third page is the last this inbox may ask for
        page(from: since + 4499)
        inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 2)
        XCTAssertEqual(asks.count, 2, "no more than `pages` pages")
        // and a page that is not full ends it on another relay at once
        inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 0)
        XCTAssertEqual(asks.count, 2, "an empty page asks for nothing")
        // a request's own inbox (one page) never pages
        let one = try XCTUnwrap(NostrInbox(secret: secret, since: since, label: "one", onPayment: { _ in }))
        defer { one.close() }
        var oneAsks = 0
        one.sendAsk = { _, _ in oneAsks += 1 }
        XCTAssertNil(one.pageEnded(relay: 0))
        XCTAssertEqual(oneAsks, 0)
        // the REQ itself
        XCTAssertEqual(NostrInbox.ask(subscription: "s", pubkey: [UInt8](repeating: 1, count: 32), since: 5, until: 9, limit: 3),
                       "[\"REQ\",\"s\",{\"kinds\":[1059],\"#p\":[\"\(String(repeating: "01", count: 32))\"],\"since\":5,\"until\":9,\"limit\":3}]")
    }

    /// A full page with older wraps before it and no page left to ask for says the answer was cut short
    /// (`cutShort`, which a card box's look answers as " cut": FoxyBridge+CardMail.swift); a page that is not full does not.
    func testAFullLastPageSaysTheAnswerWasCutShort() throws {
        let secret = try NostrCrypto.newKey()
        let since = 1_700_000_000
        let inbox = try XCTUnwrap(NostrInbox(secret: secret, since: since, label: "test", pages: 2, onPayment: { _ in }))
        defer { inbox.close() }
        inbox.sendAsk = { _, _ in }
        let sub = inbox.subscription
        func page(from top: Int, count: Int) {
            for k in 0..<count {
                let fake = "{\"id\":\"\(String(format: "%064x", top - k))\",\"pubkey\":\"\(String(repeating: "a", count: 64))\",\"created_at\":\(top - k),"
                    + "\"kind\":1059,\"tags\":[],\"content\":\"x\",\"sig\":\"\(String(repeating: "b", count: 128))\"}"
                inbox.took("[\"EVENT\",\"\(sub)\",\(fake)]", relay: 1)
            }
        }
        page(from: since + 5499, count: 500)
        inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 1)
        XCTAssertFalse(inbox.cutShort, "a full first page asks for the next: nothing is cut yet")
        page(from: since + 4999, count: 500)
        inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 1)
        // (a cut counts only from a relay that answered every REQ to its end: this inbox opened none, so the cut is held by its place)
        XCTAssertFalse(inbox.cutShort, "a relay not counted cuts nothing")
        let two = try XCTUnwrap(NostrInbox(secret: secret, since: since, label: "two", pages: 2, onPayment: { _ in }))
        defer { two.close() }
        two.sendAsk = { _, _ in }
        let sub2 = two.subscription
        for k in 0..<10 {
            let fake = "{\"id\":\"\(String(format: "%064x", k + 1))\",\"pubkey\":\"\(String(repeating: "a", count: 64))\",\"created_at\":\(since + 10 + k),"
                + "\"kind\":1059,\"tags\":[],\"content\":\"x\",\"sig\":\"\(String(repeating: "b", count: 128))\"}"
            two.took("[\"EVENT\",\"\(sub2)\",\(fake)]", relay: 0)
        }
        two.took("[\"EOSE\",\"\(sub2)\"]", relay: 0)
        XCTAssertFalse(two.cutShort, "a page that is not full is the whole answer")
    }

    /// A page whose wraps all sit in one second is asked for past that second, or the same page would come back for ever.
    func testAPageInOneSecondMovesOn() throws {
        let secret = try NostrCrypto.newKey()
        let inbox = try XCTUnwrap(NostrInbox(secret: secret, since: 1000, label: "test", pages: 4, onPayment: { _ in }))
        defer { inbox.close() }
        var asks: [String] = []
        inbox.sendAsk = { asks.append($1) }
        let sub = inbox.subscription
        func sameSecond(_ at: Int, _ salt: Int) {
            for k in 0..<500 {
                let fake = "{\"id\":\"\(String(format: "%064x", salt * 1000 + k))\",\"pubkey\":\"\(String(repeating: "a", count: 64))\",\"created_at\":\(at),"
                    + "\"kind\":1059,\"tags\":[],\"content\":\"x\",\"sig\":\"\(String(repeating: "b", count: 128))\"}"
                inbox.took("[\"EVENT\",\"\(sub)\",\(fake)]", relay: 1)
            }
            inbox.took("[\"EOSE\",\"\(sub)\"]", relay: 1)
        }
        /* A first page all in one second is asked past that second at once (85017621, Drop Off review round 5, G): asked again `until`
         * it, the same page would come back, as a relay can be asked no finer than a second. It was asked `until` 5000 before. */
        sameSecond(5000, 1)
        XCTAssertTrue(asks.last?.contains("\"until\":4999,") == true, asks.last ?? "")
        // and a page all in the second it was asked until moves past that one too
        sameSecond(4999, 2)
        XCTAssertTrue(asks.last?.contains("\"until\":4998,") == true, asks.last ?? "")
    }

    // MARK: the inbox, fed what a relay would send

    private func relayMessage(_ event: NostrEvent.Event, for inbox: NostrInbox) -> String {
        "[\"EVENT\",\"" + inbox.subscription + "\"," + NostrEvent.json(event) + "]"
    }

    /// Relays send whatever they like, and every relay sends the same wrap.
    /// A wrap is remembered as seen only once it has opened and checked out:
    /// one relay sending a wrap that merely claims the genuine wrap's id must
    /// not make the genuine one, arriving from the others, drop as a copy.
    func testAWrapThatOnlyClaimsTheGenuineIdDoesNotShadowIt() throws {
        var got: [String] = []
        let inbox = try XCTUnwrap(NostrInbox(onPayment: { got.append($0) }))
        let payment = #"{"id":"8c0e1f22","mint":"https://mint.test","unit":"sat","proofs":[]}"#
        let wrap = try NostrEvent.giftWrapped(payload: payment, receiver: inbox.pubkey)
        var forged = wrap
        forged.content = "not what the id says"     // the id and the signature are the genuine wrap's
        XCTAssertNil(NostrEvent.unwrap(forged, to: [UInt8](repeating: 1, count: 32)), "it is not a wrap that opens")

        inbox.took(relayMessage(forged, for: inbox))
        XCTAssertEqual(got, [], "a wrap that does not check out pays nothing")
        inbox.took(relayMessage(wrap, for: inbox))
        XCTAssertEqual(got, [payment], "and the genuine wrap, from the next relay, is taken")
        inbox.took(relayMessage(wrap, for: inbox))
        XCTAssertEqual(got.count, 1, "the same wrap from a third relay is one payment, not two")
        inbox.close()
    }


    // MARK: the Ecash ID's drop boxes

    /// The keys of `days` for a delivery secret, as the bridge hands them (FoxyBridge+CashuID.swift): always
    /// `cashuIdAskCount` REQs covering the window that ends `today`.
    private func dayInbox(_ q: [UInt8], days: [Int], today: Int, got: @escaping (String) -> Void = { _ in }) throws -> NostrInbox {
        let wanted = try FoxyBridge.cashuIdAsks(days: days, today: today).map {
            NostrInbox.Wanted(secrets: try CashuID.dropSecrets(base: q, days: $0.days.map { UInt32($0) }), since: $0.since)
        }
        return try XCTUnwrap(NostrInbox(asks: wanted, label: "test id inbox", pages: 8, onPayment: got))
    }

    /// The `#p` keys and the rest of a REQ's filter.
    private func parts(of req: String) throws -> (sub: String, keys: [String], since: Int, shape: String) {
        let parsed = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(req.utf8)) as? [Any])
        var filter = try XCTUnwrap(parsed[2] as? [String: Any])
        let keys = try XCTUnwrap(filter["#p"] as? [String])
        let since = try XCTUnwrap(filter["since"] as? Int)
        filter["#p"] = nil
        filter["since"] = nil
        let shape = String(decoding: try JSONSerialization.data(withJSONObject: filter, options: .sortedKeys), as: UTF8.self)
        return (try XCTUnwrap(parsed[1] as? String), keys, since, "\(parsed[0])|\(shape)")
    }

    private func drain() {
        let drained = expectation(description: "drained")
        DispatchQueue.main.async { DispatchQueue.main.async { drained.fulfill() } }
        wait(for: [drained], timeout: 2)
    }

    /// Opens `inbox` on stand-ins and, unless `ends` is false, has the relay answer every REQ to its end.
    private func opened(_ inbox: NostrInbox, ends: Bool = true, made: inout [StandIn]) -> Bool? {
        var sockets: [StandIn] = []
        inbox.connect = { url, _ in let s = StandIn(url, refuses: false); sockets.append(s); return s }
        var answer: Bool?
        inbox.open { answer = $0 }
        drain()
        if ends { for (place, _) in sockets.enumerated() { for ask in inbox.asks { inbox.took("[\"EOSE\",\"\(ask.subscription)\"]", relay: place) } } }
        drain()
        made += sockets
        return answer
    }

    /// Opened one day and the next, on the stand-in relays: every listen sends the same number of REQs, every REQ
    /// names exactly `askKeys` keys, the day's sixteen among fresh ones, in one shape and with the same `since`s
    /// whatever it carries; and the two days' REQs share no key, so a relay cannot tie the two listens together by
    /// what they asked (before the drop boxes, both named the delivery key).
    func testTwoDaysOfTheIDsREQsShareNoKey() throws {
        let q = try NostrCrypto.newKey()
        let nostr = try NostrCrypto.publicKey(of: q)
        let day = 20_400
        var reqs: [[String]] = []
        for d in [day, day + 1] {
            var made: [StandIn] = []
            let inbox = try dayInbox(q, days: [d], today: d)
            XCTAssertEqual(opened(inbox, made: &made), true)
            XCTAssertEqual(made.count, 1, "one relay a listen")
            reqs.append(made.flatMap(\.sent))
            inbox.close()
        }
        XCTAssertEqual(reqs[0].count, FoxyBridge.cashuIdAskCount)
        XCTAssertEqual(reqs[1].count, FoxyBridge.cashuIdAskCount)
        let one = try reqs[0].map { try parts(of: $0) }, two = try reqs[1].map { try parts(of: $0) }
        XCTAssertTrue((one + two).allSatisfy { $0.keys.count == NostrInbox.askKeys && $0.shape == one[0].shape }, "one shape, 48 keys")
        XCTAssertEqual(one.map(\.since).map { $0 + 86_400 }, two.map(\.since), "the same window, a day on")
        let k1 = Set(one.flatMap(\.keys)), k2 = Set(two.flatMap(\.keys))
        XCTAssertTrue(k1.isDisjoint(with: k2), "no key asked on both days")
        XCTAssertFalse(k1.union(k2).contains(NostrEvent.hex(nostr)), "never the delivery key itself")
        for (d, asked) in [(day, k1), (day + 1, k2)] {
            let real = try (0..<UInt8(CashuID.dropSlots)).map { NUT13.hex(try CashuID.dropKey(nostr: nostr, day: UInt32(d), slot: $0)) }
            XCTAssertTrue(Set(real).isSubset(of: asked), "the day's sixteen are asked")
            XCTAssertTrue(asked.allSatisfy { k in (try? NUT13.withContext { ctx in NUT13.isPoint([2] + (try NUT13.bytes(hex: k)), ctx) }) == true })
        }
        // a phone away thirty-three days: the same eleven REQs of the same size, every key real, none sharing a key
        var made: [StandIn] = []
        let away = try dayInbox(q, days: Array((day - 32)...day).reversed(), today: day)
        XCTAssertEqual(opened(away, made: &made), true)
        let all = try made.flatMap(\.sent).map { try parts(of: $0) }
        XCTAssertEqual(all.count, FoxyBridge.cashuIdAskCount)
        XCTAssertEqual(all.map(\.since), one.map(\.since))
        XCTAssertTrue(all.allSatisfy { $0.keys.count == NostrInbox.askKeys && $0.shape == one[0].shape })
        XCTAssertEqual(Set(all.flatMap(\.keys)).count, FoxyBridge.cashuIdAskCount * NostrInbox.askKeys)
        away.close()
    }

    /// A listen is answered only once the relay listening has ended every REQ (EOSE); one ended early, or one whose
    /// relay drops it half-way and has no other to go to, is never answered "listening", so the page asks the same
    /// days again. One whose relay drops it half-way moves to the next relay, which is asked every REQ again.
    func testTheIDsListenIsAnsweredOnlyWhenEveryREQHasEnded() throws {
        let q = try NostrCrypto.newKey()
        let day = 20_400
        // ended before the relay answered every REQ
        var made: [StandIn] = []
        var answer: Bool?
        let early = try dayInbox(q, days: [day], today: day)
        early.connect = { url, _ in let s = StandIn(url, refuses: false); made.append(s); return s }
        early.open { answer = $0 }
        drain()
        for ask in early.asks.dropLast() { early.took("[\"EOSE\",\"\(ask.subscription)\"]", relay: 0) }
        drain()
        XCTAssertNil(answer, "ten of eleven ended: not yet listening")
        early.close()
        early.took("[\"EOSE\",\"\(early.asks.last!.subscription)\"]", relay: 0)
        drain()
        // (a close while the open waits answers it no, once: 9274f963, NostrInbox close)
        XCTAssertEqual(answer, false, "closed first: answered no, never listening (the bridge answers 0)")
        // the relay drops the socket after half: the next relay is asked all eleven, and its ends answer
        made = []
        answer = nil
        let cut = try dayInbox(q, days: [day], today: day)
        cut.connect = { url, _ in let s = StandIn(url, refuses: false); made.append(s); return s }
        cut.open { answer = $0 }
        drain()
        for ask in cut.asks.prefix(5) { cut.took("[\"EOSE\",\"\(ask.subscription)\"]", relay: 0) }
        cut.took("[\"CLOSED\",\"\(cut.asks[5].subscription)\",\"error: shutting down\"]", relay: 0)
        drain()
        XCTAssertNil(answer)
        XCTAssertEqual(made.count, 2)
        XCTAssertEqual(made[1].sent.count, FoxyBridge.cashuIdAskCount, "the next relay gets every REQ")
        for ask in cut.asks.prefix(10) { cut.took("[\"EOSE\",\"\(ask.subscription)\"]", relay: 1) }
        drain()
        XCTAssertNil(answer, "the first relay's five ends do not count at the second")
        cut.took("[\"EOSE\",\"\(cut.asks[10].subscription)\"]", relay: 1)
        drain()
        XCTAssertEqual(answer, true)
        cut.close()
    }

    /// A payment wrapped to a day's key, worked out from the delivery key alone as a payer does, opens; one to a
    /// filler key, or to the delivery key itself, opens nothing.
    func testAWrapToADaysKeyOpensAndNoOtherDoes() throws {
        let q = try NostrCrypto.newKey()
        let nostr = try NostrCrypto.publicKey(of: q)
        var got: [String] = []
        let inbox = try dayInbox(q, days: [20_400], today: 20_400) { got.append($0) }
        defer { inbox.close() }
        let to = try CashuID.dropKey(nostr: nostr, day: 20_400, slot: 9)
        let wrap = try NostrEvent.giftWrapped(payload: "{\"day\":1}", receiver: to)
        inbox.took(relayMessage(try NostrEvent.giftWrapped(payload: "{\"bare\":1}", receiver: nostr), for: inbox))
        let real = try (0..<UInt8(CashuID.dropSlots)).map { try CashuID.dropKey(nostr: nostr, day: 20_400, slot: $0) }
        let pad = try XCTUnwrap(inbox.asks[0].pubkeys.first { !real.contains($0) })
        inbox.took(relayMessage(try NostrEvent.giftWrapped(payload: "{\"pad\":1}", receiver: pad), for: inbox))
        XCTAssertEqual(got, [], "nothing but the day's keys opens")
        inbox.took(relayMessage(wrap, for: inbox))
        XCTAssertEqual(got, ["{\"day\":1}"])
    }

    /// Several IDs in one listen (`CashuID.listenAsks`, `mostOpenAsks`): at most sixteen REQs at once on the one socket;
    /// each that ends is closed for the next while any wait, and the last ones sent stay open; an end for a REQ not sent
    /// yet counts for nothing; each REQ's end is handed on (`onAskEnded`), and the listen is answered once every REQ ended.
    /// Every REQ names 48 keys, and a wrap to one ID's day key reaches `onPaymentFrom` with that ID's index.
    func testSeveralIDsAskSixteenAtATimeAndNameTheIDAPaymentCameTo() throws {
        let today = 20_400
        let qs = try (0..<50).map { _ in try NostrCrypto.newKey() }
        let plan = CashuID.listenAsks(ids: (0..<50).map { .init(index: UInt32(49 - $0), oldest: today) }, today: today)
        XCTAssertEqual(plan.count, 42)
        let wanted = try plan.map { ask -> NostrInbox.Wanted in
            var w = NostrInbox.Wanted(secrets: [], since: ask.since)
            for pair in ask.pairs {
                let made = try CashuID.dropSecrets(base: qs[Int(pair.index)], days: [UInt32(pair.day)])
                w.secrets += made
                w.whose += Array(repeating: Int(pair.index), count: made.count)
            }
            return w
        }
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test ids", pages: 8, mostOpen: NostrInbox.mostOpenAsks, onPayment: { _ in }))
        var from: [Int] = []
        inbox.onPaymentFrom = { _, index in from.append(index) }
        var ended: [Int] = []
        inbox.onAskEnded = { ended.append($0) }
        var made: [StandIn] = []
        var answer: Bool?
        inbox.connect = { url, _ in let s = StandIn(url, refuses: false); made.append(s); return s }
        inbox.open { answer = $0 }
        drain()
        XCTAssertEqual(made.count, 1, "one relay, one socket")
        XCTAssertEqual(made[0].sent.count, 16, "sixteen at once")
        XCTAssertTrue(try made[0].sent.allSatisfy { try parts(of: $0).keys.count == NostrInbox.askKeys })
        // an end for a REQ not sent yet is no end
        inbox.took("[\"EOSE\",\"\(inbox.asks[20].subscription)\"]", relay: 0)
        drain()
        XCTAssertEqual(ended, [])
        XCTAssertEqual(made[0].sent.count, 16)
        // the first ends: it is closed, and the seventeenth goes
        inbox.took("[\"EOSE\",\"\(inbox.asks[0].subscription)\"]", relay: 0)
        drain()
        XCTAssertEqual(ended, [0])
        XCTAssertEqual(made[0].sent.count, 18)
        XCTAssertEqual(made[0].sent[16], "[\"CLOSE\",\"\(inbox.asks[0].subscription)\"]")
        XCTAssertEqual(try parts(of: made[0].sent[17]).sub, inbox.asks[16].subscription)
        for i in 1..<inbox.asks.count {
            XCTAssertNil(answer, "not answered before every REQ ended")
            inbox.took("[\"EOSE\",\"\(inbox.asks[i].subscription)\"]", relay: 0)
            drain()
        }
        XCTAssertEqual(answer, true)
        XCTAssertEqual(ended, Array(0..<inbox.asks.count))
        let closes = made[0].sent.filter { $0.hasPrefix("[\"CLOSE\"") }
        XCTAssertEqual(closes.count, inbox.asks.count - 16, "each REQ that ended while others waited, and no more")
        for ask in inbox.asks.suffix(16) { XCTAssertFalse(closes.contains { $0.contains(ask.subscription) }, "the last sixteen stay open") }
        // a payment to ID 0's day key (in the last REQs, which stay open) names ID 0; one to ID 37's names 37
        for index in [0, 37] {
            let to = try CashuID.dropKey(nostr: try NostrCrypto.publicKey(of: qs[index]), day: UInt32(today), slot: 3)
            let wrap = try NostrEvent.giftWrapped(payload: "{\"to\":\(index)}", receiver: to)
            inbox.took(relayMessage(wrap, for: inbox), relay: 0)
        }
        XCTAssertEqual(from, [0, 37])
        inbox.close()
    }

    /// The ID's inbox asks one relay, picked at random; one that fails is let go and the next asked, on a circuit of
    /// its own; one that refuses a REQ (CLOSED) moves it on again.
    func testTheIDsInboxAsksOneRelayAtRandomAndMovesOnWhenItFails() throws {
        let q = try NostrCrypto.newKey()
        var firsts = Set<String>()
        for _ in 0..<24 {
            var made: [StandIn] = []
            var circuits: [String] = []
            let inbox = try dayInbox(q, days: [20_400], today: 20_400)
            // each round a listen of its own phone: the same relay refusing two rounds in a row would rightly skip it
            // (`RelayHealth`), which this test is not about
            inbox.health = NostrInbox.RelayHealth()
            inbox.connect = { url, circuit in circuits.append(circuit); let s = StandIn(url, refuses: made.isEmpty); made.append(s); return s }
            var answer: Bool?
            inbox.open { answer = $0 }
            drain()
            XCTAssertEqual(made.count, 2, "the first failed, the second was asked")
            guard made.count == 2 else { inbox.close(); return }
            XCTAssertTrue(made[0].ended && !made[1].ended)
            XCTAssertNotEqual(made[0].url, made[1].url)
            XCTAssertEqual(Set(circuits).count, 2, "each on a circuit of its own")
            XCTAssertEqual(inbox.relaysListening, 1)
            XCTAssertNil(answer)
            firsts.insert(made[0].url.host ?? "")
            inbox.took("[\"CLOSED\",\"\(inbox.subscription)\",\"error: too many keys\"]", relay: 1)
            drain()
            XCTAssertEqual(made.count, 3)
            guard made.count == 3 else { inbox.close(); return }
            XCTAssertTrue(made[1].ended)
            XCTAssertEqual(Set(made.map(\.url)).count, 3, "three different relays")
            inbox.close()
        }
        XCTAssertEqual(firsts.count, NostrInbox.relays.count, "every relay is sometimes the one picked first")
    }

    /// A relay that answers the ID's REQs with a NOTICE (over its limits) is let go and the next one asked; one that
    /// takes the REQs and then never ends them is let go at the deadline, which each EOSE moves on; one that ends
    /// every REQ answers the listen. Nothing is answered "listening" before that.
    func testTheIDsInboxMovesOnFromARelayThatSendsANoticeOrHangs() throws {
        let q = try NostrCrypto.newKey()
        var made: [StandIn] = []
        var answer: Bool?
        let inbox = try dayInbox(q, days: [20_400], today: 20_400)
        inbox.relayDeadline = 0.4
        inbox.connect = { url, _ in let s = StandIn(url, refuses: false); made.append(s); return s }
        inbox.open { answer = $0 }
        drain()
        XCTAssertEqual(made.count, 1)
        // the first relay sends a NOTICE before ending its REQs
        inbox.took("[\"NOTICE\",\"ERROR: too many concurrent REQs\"]", relay: 0)
        drain()
        XCTAssertEqual(made.count, 2, "a notice moves the listen to the next relay")
        XCTAssertTrue(made[0].ended)
        XCTAssertNil(answer)
        // the second ends some REQs, each EOSE moving the deadline on, then hangs
        for ask in inbox.asks.prefix(3) {
            inbox.took("[\"EOSE\",\"\(ask.subscription)\"]", relay: 1)
            let step = expectation(description: "under the deadline")
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { step.fulfill() }
            wait(for: [step], timeout: 2)
            XCTAssertEqual(made.count, 2, "each EOSE gives the relay the deadline again")
        }
        // waited for in small steps: the third relay's own deadline starts as soon as it is asked
        for _ in 0..<40 where made.count < 3 {
            let step = expectation(description: "a step")
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { step.fulfill() }
            wait(for: [step], timeout: 2)
        }
        drain()
        XCTAssertEqual(made.count, 3, "a relay that hangs is let go at the deadline and the third asked")
        XCTAssertTrue(made[1].ended)
        XCTAssertNil(answer)
        XCTAssertEqual(made[2].sent.count, FoxyBridge.cashuIdAskCount, "the third is asked every REQ")
        for ask in inbox.asks { inbox.took("[\"EOSE\",\"\(ask.subscription)\"]", relay: 2) }
        drain()
        XCTAssertEqual(answer, true)
        // listening now: a later NOTICE, or the deadline passing, lets nothing go
        inbox.took("[\"NOTICE\",\"slow down\"]", relay: 2)
        let later = expectation(description: "after")
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { later.fulfill() }
        wait(for: [later], timeout: 3)
        XCTAssertFalse(made[2].ended)
        inbox.close()
    }

    /// The ANY WALLET codes' inbox (`everyRelay`) listens at every relay at once, and says once, when a relay has
    /// ended every one of its REQs and every other relay it opened has too or has failed, that the codes were asked
    /// (the page marks them only then): another wallet may have posted to only one of the three.
    func testTheAnyWalletInboxListensAtEveryRelayAndSaysWhenItsREQsEnded() throws {
        let q = try NostrCrypto.newKey()
        let secrets = try CashuID.anySecrets(base: q, ids: (0..<50).map { [0, 0, 0, UInt8($0)] })
        let wanted = stride(from: 0, to: secrets.count, by: NostrInbox.askKeys).map {
            NostrInbox.Wanted(secrets: Array(secrets[$0..<min(secrets.count, $0 + NostrInbox.askKeys)]), since: 1000)
        }
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test any", pages: 8, everyRelay: true, onPayment: { _ in }))
        var ended = 0
        inbox.onEnded = { ended += 1 }
        var made: [StandIn] = []
        inbox.connect = { url, _ in let s = StandIn(url, refuses: false); made.append(s); return s }
        var answer: Bool?
        inbox.open { answer = $0 }
        drain()
        XCTAssertEqual(answer, true)
        XCTAssertEqual(made.count, NostrInbox.relays.count, "every relay")
        guard made.count == NostrInbox.relays.count else { inbox.close(); return }
        XCTAssertTrue(made.allSatisfy { $0.sent.count == 2 }, "two REQs of 48 for 50 codes")
        inbox.took("[\"EOSE\",\"\(inbox.asks[0].subscription)\"]", relay: 0)
        inbox.took("[\"EOSE\",\"\(inbox.asks[1].subscription)\"]", relay: 1)
        XCTAssertEqual(ended, 0, "no one relay has ended both")
        inbox.took("[\"EOSE\",\"\(inbox.asks[1].subscription)\"]", relay: 0)
        XCTAssertEqual(ended, 0, "one relay has ended both, the other two not yet")
        inbox.took("[\"EOSE\",\"\(inbox.asks[0].subscription)\"]", relay: 1)
        XCTAssertEqual(ended, 0, "two have, the third not yet")
        // the third fails: every relay opened has ended or failed
        inbox.took("[\"EOSE\",\"\(inbox.asks[0].subscription)\"]", relay: 2)
        XCTAssertEqual(ended, 0)
        let third = try XCTUnwrap(made.last)
        XCTAssertFalse(third.ended)
        inbox.close()
        XCTAssertEqual(ended, 0, "closed first: never said")
        // again, the third relay's socket dying after its first REQ: said once the other two have ended
        let again = try XCTUnwrap(NostrInbox(asks: wanted, label: "test any", pages: 8, everyRelay: true, onPayment: { _ in }))
        var said = 0
        again.onEnded = { said += 1 }
        var sockets: [DyingStandIn] = []
        again.connect = { url, _ in let s = DyingStandIn(url); sockets.append(s); return s }
        again.open { _ in }
        drain()
        for place in 0..<2 { for ask in again.asks { again.took("[\"EOSE\",\"\(ask.subscription)\"]", relay: place) } }
        XCTAssertEqual(said, 0, "the third has neither ended nor failed")
        guard sockets.count == 3 else { again.close(); return }
        sockets[2].die()
        drain()
        XCTAssertEqual(said, 1, "said once every relay opened has ended or failed")
        again.close()
    }

    /// The week after a restore, a phone's first listen of a day is 2,816 REQs (`CashuID.listenAsks`, a thousand IDs
    /// whole windows at a seventh each): made on the main queue, every REQ's 48 keys at once froze Foxy ten seconds on a
    /// Mac (review of 2026-11-20). Only the sixteen that go at once are built when the inbox is made; each other one when
    /// it goes, and a wrap to a key of one that went is opened as before.
    func testAListenOfThousandsOfREQsBuildsOnlyTheOnesThatGo() throws {
        let today = 20_400
        let qs = try (0..<143).map { _ in try NostrCrypto.newKey() }
        let plan = CashuID.listenAsks(ids: (0..<143).map { .init(index: UInt32($0), oldest: today - 32) }, today: today)
        XCTAssertGreaterThan(plan.count, 1_000)
        let wanted = try plan.map { ask -> NostrInbox.Wanted in
            var w = NostrInbox.Wanted(secrets: [], since: ask.since)
            for pair in ask.pairs {
                let made = try CashuID.dropSecrets(base: qs[Int(pair.index)], days: [UInt32(pair.day)])
                w.secrets += made
                w.whose += Array(repeating: Int(pair.index), count: made.count)
            }
            return w
        }
        let t0 = Date()
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test ids", pages: 8, mostOpen: NostrInbox.mostOpenAsks, onPayment: { _ in }))
        let took = Date().timeIntervalSince(t0)
        defer { inbox.close() }
        XCTAssertLessThan(took, 0.5, "making the inbox took \(took) s on the main queue")
        XCTAssertEqual(inbox.asks.count, plan.count)
        XCTAssertEqual(inbox.asks.filter { !$0.pubkeys.isEmpty }.count, NostrInbox.mostOpenAsks, "only the sixteen that go at once")
        var from: [Int] = []
        inbox.onPaymentFrom = { _, index in from.append(index) }
        var made: [StandIn] = []
        inbox.connect = { url, _ in let s = StandIn(url, refuses: false); made.append(s); return s }
        inbox.open { _ in }
        drain()
        XCTAssertEqual(made[0].sent.count, 16)
        inbox.took("[\"EOSE\",\"\(inbox.asks[0].subscription)\"]", relay: 0)
        drain()
        XCTAssertEqual(made[0].sent.count, 18)
        let next = try parts(of: made[0].sent[17])
        XCTAssertEqual(next.sub, inbox.asks[16].subscription)
        XCTAssertEqual(next.keys.count, NostrInbox.askKeys, "built as it went: 48 keys")
        XCTAssertEqual(inbox.asks.filter { !$0.pubkeys.isEmpty }.count, 17)
        // the first REQ with real keys (the oldest groups' filler goes first), reached by ends: each end sends one more,
        // built as it goes, and a wrap to one of its keys opens, naming its ID
        let j = try XCTUnwrap(plan.firstIndex { !$0.pairs.isEmpty })
        if j > 16 { for i in 1...(j - 16) { inbox.took("[\"EOSE\",\"\(inbox.asks[i].subscription)\"]", relay: 0) } }
        drain()
        XCTAssertEqual(inbox.asks.filter { !$0.pubkeys.isEmpty }.count, max(17, j + 1), "built only as far as sent")
        let pair = try XCTUnwrap(plan[j].pairs.first)
        let to = try CashuID.dropKey(nostr: try NostrCrypto.publicKey(of: qs[Int(pair.index)]), day: UInt32(pair.day), slot: 0)
        inbox.took(relayMessage(try NostrEvent.giftWrapped(payload: "{\"n\":1}", receiver: to), for: inbox), relay: 0)
        XCTAssertEqual(from, [Int(pair.index)])
    }

    /// A relay may answer this inbox's own CLOSE with CLOSED, or with a NOTICE (NIP-01): that is not a refusal, and the
    /// relay is kept (review of 2026-11-20: every phone with two IDs or more sends CLOSE, and the answer dropped the relay).
    /// A CLOSED for a REQ that is open is still a refusal, and the next relay is asked.
    func testTheRelaysAnswerToOurOwnCloseKeepsTheRelay() throws {
        let today = 20_400
        let qs = try (0..<50).map { _ in try NostrCrypto.newKey() }
        let plan = CashuID.listenAsks(ids: (0..<50).map { .init(index: UInt32(49 - $0), oldest: today) }, today: today)
        let wanted = try plan.map { ask -> NostrInbox.Wanted in
            var w = NostrInbox.Wanted(secrets: [], since: ask.since)
            for pair in ask.pairs { w.secrets += try CashuID.dropSecrets(base: qs[Int(pair.index)], days: [UInt32(pair.day)]) }
            return w
        }
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test ids", pages: 8, mostOpen: NostrInbox.mostOpenAsks, onPayment: { _ in }))
        defer { inbox.close() }
        var made: [StandIn] = []
        inbox.connect = { url, _ in let s = StandIn(url, refuses: false); made.append(s); return s }
        inbox.open { _ in }
        drain()
        for i in 0..<2 { inbox.took("[\"EOSE\",\"\(inbox.asks[i].subscription)\"]", relay: 0) }
        drain()
        XCTAssertEqual(made[0].sent.filter { $0.hasPrefix("[\"CLOSE\"") }.count, 2)
        inbox.took("[\"CLOSED\",\"\(inbox.asks[0].subscription)\",\"\"]", relay: 0)
        inbox.took("[\"NOTICE\",\"subscription \(inbox.asks[1].subscription) closed\"]", relay: 0)
        inbox.took("[\"NOTICE\",\"closed\"]", relay: 0)
        drain()
        XCTAssertEqual(made.count, 1, "the relay's answer to our CLOSE moved the listen to another relay")
        XCTAssertFalse(made[0].ended)
        // the relay closing a REQ that is still open: a refusal
        inbox.took("[\"CLOSED\",\"\(inbox.asks[5].subscription)\",\"error: too many\"]", relay: 0)
        drain()
        XCTAssertTrue(made[0].ended, "a CLOSED for an open REQ is a refusal")
        XCTAssertEqual(made.count, 2)
    }

    /// A REQ whose keys cannot be made when it goes (a secret that is not a key: never one of the seed's) goes as filler
    /// alone, and its end hears nobody: no `onAskEnded` for it, and the listen does not say every REQ was asked.
    func testAREQWhoseKeysCannotBeMadeHearsNobody() throws {
        var wanted = (0..<20).map { _ in NostrInbox.Wanted(secrets: [try! NostrCrypto.newKey()], since: 1_700_000_000, whose: [3]) }
        wanted[18] = NostrInbox.Wanted(secrets: [[UInt8](repeating: 0, count: 32)], since: 1_700_000_000, whose: [7])
        let inbox = try XCTUnwrap(NostrInbox(asks: wanted, label: "test ids", mostOpen: NostrInbox.mostOpenAsks, onPayment: { _ in }))
        defer { inbox.close() }
        var ended: [Int] = []
        inbox.onAskEnded = { ended.append($0) }
        var made: [StandIn] = []
        inbox.connect = { url, _ in let s = StandIn(url, refuses: false); made.append(s); return s }
        inbox.open { _ in }
        drain()
        for i in 0..<20 { inbox.took("[\"EOSE\",\"\(inbox.asks[i].subscription)\"]", relay: 0); drain() }
        XCTAssertEqual(try parts(of: made[0].sent.last { $0.contains(inbox.asks[18].subscription) && $0.hasPrefix("[\"REQ\"") }!).keys.count,
                       NostrInbox.askKeys, "sent all the same, as filler")
        XCTAssertFalse(ended.contains(18), "its end was taken for its ID heard")
        XCTAssertEqual(ended.count, 19)
        XCTAssertFalse(inbox.everyAskAsked)
    }

    /// A stand-in whose read can be made to fail, as a socket that dies does.
    final class DyingStandIn: NostrRelaySocket {
        let url: URL
        var sent: [String] = []
        private var reader: ((Swift.Result<String, Error>) -> Void)?
        init(_ url: URL) { self.url = url }
        func sendText(_ text: String, _ done: @escaping (Error?) -> Void) { sent.append(text); done(nil) }
        func receiveText(_ done: @escaping (Swift.Result<String, Error>) -> Void) { reader = done }
        func end() {}
        func die() { let r = reader; reader = nil; r?(.failure(URLError(.networkConnectionLost))) }
    }

    /// The deadline counts from the first REQ having gone, not from the socket being asked for (a slow circuit and
    /// handshake are not the relay's silence), and each real wrap streaming in starts it again as each EOSE does.
    func testTheIDsRelayDeadlineStartsWhenTheREQsHaveGoneAndEachWrapMovesItOn() throws {
        let q = try NostrCrypto.newKey()
        var made: [StandIn] = []
        var answer: Bool?
        let inbox = try dayInbox(q, days: [20_400], today: 20_400)
        inbox.relayDeadline = 0.4
        inbox.connect = { url, _ in let s = StandIn(url, refuses: false, sendDelay: made.isEmpty ? 0.6 : 0); made.append(s); return s }
        inbox.open { answer = $0 }
        func pause(_ t: TimeInterval) {
            let e = expectation(description: "pause")
            DispatchQueue.main.asyncAfter(deadline: .now() + t) { e.fulfill() }
            wait(for: [e], timeout: t + 2)
        }
        pause(0.8)
        XCTAssertEqual(made.count, 1, "0.6 s to send the first REQ is not counted against a 0.4 s deadline")
        // a backlog streaming in, a real wrap (kind 1059, its id its own) every 0.25 s for a second and more, before the first
        // EOSE; a junk EVENT line no longer moves the deadline (LowsaNostrTests.testJunkEventsDoNotHoldARelaysReadOpen)
        let stranger = try NostrCrypto.publicKey(of: try NostrCrypto.newKey())
        for _ in 0..<5 {
            inbox.took("[\"EVENT\",\"\(inbox.asks[0].subscription)\",\(NostrEvent.json(try NostrEvent.giftWrapped(payload: "{}", receiver: stranger)))]", relay: 0)
            pause(0.25)
        }
        XCTAssertEqual(made.count, 1, "each wrap starts the deadline again")
        XCTAssertNil(answer)
        // then nothing: let go at the deadline
        for _ in 0..<40 where made.count < 2 { pause(0.05) }
        drain()
        XCTAssertEqual(made.count, 2)
        XCTAssertTrue(made[0].ended)
        for ask in inbox.asks { inbox.took("[\"EOSE\",\"\(ask.subscription)\"]", relay: 1) }
        drain()
        XCTAssertEqual(answer, true)
        inbox.close()
    }

    // MARK: a relay Tor cannot reach

    /// A relay's socket for these tests: says what it was sent, fails every send
    /// when `refuses` (as a socket whose connection through Tor never opened
    /// does), and never answers a read.
    final class StandIn: NostrRelaySocket {
        let url: URL
        let refuses: Bool
        /// How long a send takes to go (a circuit and a handshake through Tor); none by default.
        let sendDelay: TimeInterval
        var sent: [String] = []
        var ended = false
        init(_ url: URL, refuses: Bool, sendDelay: TimeInterval = 0) { self.url = url; self.refuses = refuses; self.sendDelay = sendDelay }
        func sendText(_ text: String, _ done: @escaping (Error?) -> Void) {
            sent.append(text)
            let error: Error? = refuses ? URLError(.badURL) : nil
            if sendDelay > 0 { DispatchQueue.global().asyncAfter(deadline: .now() + sendDelay) { done(error) } } else { done(error) }
        }
        func receiveText(_ done: @escaping (Swift.Result<String, Error>) -> Void) {}
        func end() { ended = true }
    }

    /// A relay that fails the upgrade (its first send fails) is given up at
    /// once: one ask and no more, its socket let go, nothing later sent to it,
    /// while the others are listening with the ask in hand.
    func testARelayThatFailsIsGivenUpAtOnceAndTheOthersStillGetTheAsk() throws {
        var made: [StandIn] = []
        let inbox = try XCTUnwrap(NostrInbox(secret: try NostrCrypto.newKey(), since: 1000, label: "test inbox",
                                             pages: 3, onPayment: { _ in }))
        defer { inbox.close() }
        let dead = URL(string: NostrInbox.relays[1])!.host!
        inbox.connect = { url, _ in
            let s = StandIn(url, refuses: url.host == dead)
            made.append(s)
            return s
        }
        let opened = expectation(description: "open answers")
        var answer: Bool?
        inbox.open { ok in answer = ok; opened.fulfill() }
        wait(for: [opened], timeout: 2)
        // let every send's answer reach the main queue
        let drained = expectation(description: "main queue drained")
        DispatchQueue.main.async { DispatchQueue.main.async { drained.fulfill() } }
        wait(for: [drained], timeout: 2)

        XCTAssertEqual(answer, true, "the inbox listens on the relays that answered")
        XCTAssertEqual(made.count, NostrInbox.relays.count)
        for s in made {
            XCTAssertEqual(s.sent.count, 1, "\(s.url.host!) was asked once")
            XCTAssertTrue(s.sent.first?.hasPrefix("[\"REQ\"") ?? false)
            XCTAssertEqual(s.ended, s.url.host == dead, "only the relay that failed is let go: \(s.url.host!)")
        }
        XCTAssertEqual(inbox.relaysListening, NostrInbox.relays.count - 1)
        // nothing more goes to it: not the next page's ask
        inbox.sendAsk?(1, "[\"REQ\",\"later\"]")
        XCTAssertEqual(made.first { $0.url.host == dead }?.sent.count, 1, "no second ask to a relay given up")
    }

    /// Every relay failing: the inbox says so, and is not left claiming to be open.
    func testAnInboxWhoseRelaysAllFailIsNotOpen() throws {
        var made: [StandIn] = []
        let inbox = try XCTUnwrap(NostrInbox(secret: try NostrCrypto.newKey(), since: 1000, label: "test inbox",
                                             onPayment: { _ in }))
        defer { inbox.close() }
        inbox.connect = { url, _ in let s = StandIn(url, refuses: true); made.append(s); return s }
        let opened = expectation(description: "open answers")
        var answer: Bool?
        inbox.open { ok in answer = ok; opened.fulfill() }
        wait(for: [opened], timeout: 2)
        XCTAssertEqual(answer, false)
        XCTAssertFalse(inbox.isOpen, "no relay is listening")
        XCTAssertTrue(made.allSatisfy { $0.ended && $0.sent.count == 1 })
    }

    /// The cause of "bad URL": URLSession reports a SOCKS proxy that refuses the
    /// connection (Tor's answer when no exit could reach the relay) as
    /// NSURLErrorBadURL on the websocket's first send. A proxy on loopback that
    /// refuses every connection, with each of the refusals Tor gives.
    func testASocksRefusalReachesTheSendAsBadURL() throws {
        for code: UInt8 in [1, 4, 5, 6] {
            let proxy = try RefusingSocks(code: code)
            defer { proxy.stop() }
            let cfg = URLSessionConfiguration.ephemeral
            var config = ProxyConfiguration(socksv5Proxy: .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: proxy.port)!))
            config.allowFailover = false
            cfg.proxyConfigurations = [config]
            cfg.timeoutIntervalForRequest = 10
            let session = URLSession(configuration: cfg)
            defer { session.invalidateAndCancel() }
            let task = session.webSocketTask(with: URL(string: "wss://relay.example.com")!)
            task.resume()
            let sent = expectation(description: "send answers")
            var failure: Error?
            task.send(.string("[\"REQ\",\"x\",{}]")) { failure = $0; sent.fulfill() }
            wait(for: [sent], timeout: 15)
            let e = try XCTUnwrap(failure, "SOCKS code \(code): the send did not fail") as NSError
            XCTAssertEqual(e.domain, NSURLErrorDomain)
            XCTAssertEqual(e.code, NSURLErrorBadURL, "SOCKS code \(code)")
            XCTAssertTrue(NostrInbox.whyNot(e).hasPrefix("could not be reached through Tor"))
        }
    }

    /// A SOCKS5 proxy on loopback that takes the greeting and the login, then
    /// refuses every CONNECT with `code`.
    final class RefusingSocks {
        let port: UInt16
        private let fd: Int32
        private var stopped = false
        init(code: UInt8) throws {
            let fd = socket(AF_INET, SOCK_STREAM, 0)
            self.fd = fd
            var addr = sockaddr_in()
            addr.sin_family = sa_family_t(AF_INET)
            addr.sin_addr.s_addr = inet_addr("127.0.0.1")
            addr.sin_port = 0
            let bound = withUnsafePointer(to: &addr) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
            }
            guard bound == 0, listen(fd, 8) == 0 else { throw URLError(.cannotConnectToHost) }
            var len = socklen_t(MemoryLayout<sockaddr_in>.size)
            _ = withUnsafeMutablePointer(to: &addr) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &len) }
            }
            port = UInt16(bigEndian: addr.sin_port)
            let listening = fd
            Thread.detachNewThread {
                while true {
                    let c = accept(listening, nil, nil)
                    if c < 0 { return }
                    Thread.detachNewThread { RefusingSocks.refuse(c, code: code) }
                }
            }
        }
        private static func refuse(_ c: Int32, code: UInt8) {
            defer { close(c) }
            func read(_ n: Int) -> [UInt8]? {
                var out = [UInt8](repeating: 0, count: n)
                var got = 0
                while got < n {
                    let r = out.withUnsafeMutableBytes { recv(c, $0.baseAddress! + got, n - got, 0) }
                    if r <= 0 { return nil }
                    got += r
                }
                return out
            }
            func write(_ b: [UInt8]) { _ = b.withUnsafeBytes { send(c, $0.baseAddress!, b.count, 0) } }
            guard let hello = read(2), hello[0] == 5, let methods = read(Int(hello[1])) else { return }
            if methods.contains(2) {
                write([5, 2])
                guard let v = read(2), let _ = read(Int(v[1])), let pl = read(1), let _ = read(Int(pl[0])) else { return }
                write([1, 0])
            } else {
                write([5, 0])
            }
            guard let head = read(4) else { return }
            switch head[3] {
            case 1: _ = read(4 + 2)
            case 3: guard let l = read(1), let _ = read(Int(l[0]) + 2) else { return }
            case 4: _ = read(16 + 2)
            default: return
            }
            write([5, code, 0, 1, 0, 0, 0, 0, 0, 0])
            usleep(300_000)
        }
        func stop() {
            guard !stopped else { return }
            stopped = true
            shutdown(fd, SHUT_RDWR)
            close(fd)
        }
    }
}

/// A card's box-0 look is made at a relay other than the one its hand-off look was just made at, where there is another
/// (review of b30 mailbox-fix L-c): `NostrInbox.ordered` tries the relays to keep apart from last, and the bridge keeps
/// each kind of box's relays from the other kind's looks for `cardMailApartFor` (`cardMailAvoid`, `cardMailNoted`).
final class CardMailApartTests: XCTestCase {

    private let urls = ["wss://a.example", "wss://b.example", "wss://c.example", "wss://d.example"].map { URL(string: $0)! }

    func testOrderedTriesTheRelayToAvoidLast() {
        let avoid: Set<String> = ["b.example"]
        for _ in 0..<200 {
            let order = NostrInbox.ordered(urls, avoiding: avoid)
            XCTAssertEqual(order.count, 4)
            XCTAssertEqual(Set(order), Set(urls), "every relay is still in the order, the avoided one as a last resort")
            XCTAssertEqual(order.last?.host, "b.example")
            XCTAssertNotEqual(order.first?.host, "b.example")
        }
        // with nothing to avoid, any relay may come first (the order stays random)
        var firsts = Set<String>()
        for _ in 0..<400 { firsts.insert(NostrInbox.ordered(urls, avoiding: []).first?.host ?? "") }
        XCTAssertEqual(firsts.count, 4)
        // every relay avoided: all of them are still tried
        XCTAssertEqual(Set(NostrInbox.ordered(urls, avoiding: Set(urls.compactMap { $0.host }))), Set(urls))
    }

    func testBoxZeroKeepsApartFromTheHandOffLook() {
        let now = Date()
        var record: [String: CardMailHosts] = [:]
        record = FoxyBridge.cardMailNoted(box: "hand", hosts: ["a.example"], record: record, now: now)
        XCTAssertEqual(FoxyBridge.cardMailAvoid(box: "zero", record: record, now: now.addingTimeInterval(2)), ["a.example"])
        XCTAssertEqual(FoxyBridge.cardMailAvoid(box: "hand", record: record, now: now.addingTimeInterval(2)), [], "a kind is not kept from its own relays")
        XCTAssertEqual(FoxyBridge.cardMailAvoid(box: nil, record: record, now: now), [], "a look that names no box keeps from nothing")
        // a deeper round of the hand-off look at another relay: both kept from box 0
        record = FoxyBridge.cardMailNoted(box: "hand", hosts: ["c.example"], record: record, now: now.addingTimeInterval(5))
        XCTAssertEqual(FoxyBridge.cardMailAvoid(box: "zero", record: record, now: now.addingTimeInterval(6)), ["a.example", "c.example"])
        // and box 0's relays from the next hand-off look
        record = FoxyBridge.cardMailNoted(box: "zero", hosts: ["b.example"], record: record, now: now.addingTimeInterval(7))
        XCTAssertEqual(FoxyBridge.cardMailAvoid(box: "hand", record: record, now: now.addingTimeInterval(8)), ["b.example"])
        // long after, nothing is kept apart
        XCTAssertEqual(FoxyBridge.cardMailAvoid(box: "zero", record: record, now: now.addingTimeInterval(FoxyBridge.cardMailApartFor + 10)), [])
        // a look long after replaces the old relays of its kind rather than adding to them
        let later = now.addingTimeInterval(FoxyBridge.cardMailApartFor + 20)
        record = FoxyBridge.cardMailNoted(box: "hand", hosts: ["d.example"], record: record, now: later)
        XCTAssertEqual(FoxyBridge.cardMailAvoid(box: "zero", record: record, now: later), ["d.example"])
    }
}

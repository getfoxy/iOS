import XCTest
@testable import Foxy

/// Tap to pay without a radio: the code, the invoice check, the framing and
/// the proximity rule (TAP-TO-PAY.md). The simulator has no Bluetooth.
final class TapProtocolTests: XCTestCase {

    let invoice = "lnbc10n1pn9xyzpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpusp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygs9qrsgq"

    func testCodeIsFourDigitsAndFixed() {
        let nonce = Data(repeating: 7, count: 16)
        let a = TapProtocol.code(payload: invoice, nonce: nonce)
        XCTAssertEqual(a.count, 4)
        XCTAssertTrue(a.allSatisfy(\.isNumber))
        XCTAssertEqual(a, TapProtocol.code(payload: invoice, nonce: nonce))
    }

    /// Both inputs move the code: another offer, or another nonce.
    func testCodeDependsOnPayloadAndNonce() {
        var differ = 0
        for i in 0..<50 {
            let n1 = Data((0..<16).map { UInt8(($0 + i) & 0xff) })
            let n2 = Data((0..<16).map { UInt8(($0 + i + 1) & 0xff) })
            if TapProtocol.code(payload: invoice, nonce: n1) != TapProtocol.code(payload: invoice, nonce: n2) { differ += 1 }
            if TapProtocol.code(payload: invoice, nonce: n1) != TapProtocol.code(payload: invoice + "q", nonce: n1) { differ += 1 }
        }
        XCTAssertGreaterThan(differ, 95)
    }

    /// The published formula, so another implementation can be checked against it.
    func testCodeMatchesTheFormula() {
        let nonce = Data(0..<16)
        let code = TapProtocol.code(payload: "lnbc1test", nonce: nonce)
        var msg = Data("foxy tap v1".utf8); msg.append(0); msg.append(Data("lnbc1test".utf8)); msg.append(nonce)
        let d = Array(SHA256Hex.digest(msg))
        let n = (UInt32(d[0]) << 24) | (UInt32(d[1]) << 16) | (UInt32(d[2]) << 8) | UInt32(d[3])
        XCTAssertEqual(code, String(format: "%04u", n % 10000))
    }

    /// What the receiver offers, and what a payer must refuse before it has
    /// committed anything. Either half may be missing; neither may be junk.
    func testOnlyAWellFormedOfferPasses() {
        let req = "creqApGF0gaNhdGVub3N0cmFheDQ3YWJjZGVmMTIzNDU2Nzg5MGFiY2RlZjEyMzQ1Njc4OTBhYmNk"
        XCTAssertTrue(TapProtocol.isPayload("{\"v\":2,\"inv\":\"\(invoice)\"}"))
        XCTAssertTrue(TapProtocol.isPayload("{\"v\":2,\"req\":\"\(req)\"}"))
        XCTAssertTrue(TapProtocol.isPayload("{\"v\":2,\"inv\":\"\(invoice)\",\"req\":\"\(req)\"}"))
        // neither half
        XCTAssertFalse(TapProtocol.isPayload("{\"v\":2}"))
        // padded, which is what cashu-ts actually produces
        XCTAssertTrue(TapProtocol.isPayload("{\"v\":2,\"req\":\"\(req)=\"}"))
        XCTAssertTrue(TapProtocol.isPayload("{\"v\":2,\"req\":\"\(req)==\"}"))
        XCTAssertTrue(TapProtocol.isRequest(req + "="))
        // a half that is not what it claims
        XCTAssertFalse(TapProtocol.isPayload("{\"v\":2,\"inv\":\"bc1qxy2kgdygjrsqtzq2n0\"}"))
        XCTAssertFalse(TapProtocol.isPayload("{\"v\":2,\"req\":\"cashuBo2F0gaJhaUgA\"}"))
        // not this protocol, or not JSON at all
        XCTAssertFalse(TapProtocol.isPayload("{\"v\":3,\"inv\":\"\(invoice)\"}"))
        XCTAssertFalse(TapProtocol.isPayload(invoice))
        XCTAssertFalse(TapProtocol.isPayload("{"))
        XCTAssertFalse(TapProtocol.isPayload("{\"v\":2,\"inv\":\"lnbc10n1" + String(repeating: "q", count: 5000) + "\"}"))
    }

    /// The code covers the whole offer, not just the invoice in it: the mint
    /// and the delivery address live in the request half, and the four digits
    /// two people compare must stand for those too.
    func testCodeCoversTheRequestHalfAsWell() {
        let nonce = Data(repeating: 3, count: 16)
        let a = "{\"v\":2,\"inv\":\"\(invoice)\",\"req\":\"creqAaaaaaaaaaaaaaaaaaaa\"}"
        let b = "{\"v\":2,\"inv\":\"\(invoice)\",\"req\":\"creqAbbbbbbbbbbbbbbbbbbbb\"}"
        XCTAssertNotEqual(TapProtocol.code(payload: a, nonce: nonce),
                          TapProtocol.code(payload: b, nonce: nonce))
    }

    func testOnlyInvoicesPass() {
        XCTAssertTrue(TapProtocol.isInvoice(invoice))
        XCTAssertTrue(TapProtocol.isInvoice(invoice.uppercased()))
        XCTAssertFalse(TapProtocol.isInvoice("cashuBo2F0gaJhaUgA"))
        XCTAssertFalse(TapProtocol.isInvoice("bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh"))
        XCTAssertFalse(TapProtocol.isInvoice("lnbc10n1" + String(repeating: "q", count: 3000)))
        XCTAssertFalse(TapProtocol.isInvoice("lnbc10n1pn9<script>"))
        XCTAssertFalse(TapProtocol.isInvoice("lnbc10n1pN9xyz" + String(repeating: "q", count: 40)))
    }

    func testFramingRoundTripsInPieces() {
        let offer = "{\"v\":2,\"inv\":\"\(invoice)\"}"
        let frame = TapProtocol.frame(offer)
        for size in [1, 20, 182, 500] {
            var a = TapProtocol.Assembler()
            var got: TapProtocol.Assembler.Result = .more
            var i = 0
            while i < frame.count {
                got = a.add(frame.subdata(in: i..<min(i + size, frame.count)))
                i += size
            }
            XCTAssertEqual(got, .done(offer), "pieces of \(size)")
        }
    }

    func testFramingRefusesTooLongOrNotAnOffer() {
        let offer = "{\"v\":2,\"inv\":\"\(invoice)\"}"
        var a = TapProtocol.Assembler()
        XCTAssertEqual(a.add(Data([0x20, 0x00])), .bad)          // 8192 announced
        var b = TapProtocol.Assembler()
        XCTAssertEqual(b.add(TapProtocol.frame("cashuBo2F0gaJhaUgAAAAAAAAAAAAA")), .bad)
        var c = TapProtocol.Assembler()
        XCTAssertEqual(c.add(TapProtocol.frame(offer) + Data([1])), .bad)   // more than announced
    }

    /* ---- the payment coming back over the same link ---------------------- */

    /// A payment is proofs and can be long, so it crosses in many pieces. The
    /// assembler for it is the same one, with a bigger cap and no opinion about
    /// what the text means — the page parses it with a real parser.
    func testAPaymentRoundTripsInPieces() {
        let body = "{\"proofs\":[" + Array(repeating: "{\"amount\":1}", count: 400).joined(separator: ",") + "]}"
        let frame = TapProtocol.frame(body)
        XCTAssertGreaterThan(frame.count, 4096, "longer than an offer may be")
        for size in [20, 182, 512] {
            var a = TapProtocol.Assembler.forPayment()
            var got: TapProtocol.Assembler.Result = .more
            var i = 0
            while i < frame.count {
                got = a.add(frame.subdata(in: i..<min(i + size, frame.count)))
                i += size
            }
            XCTAssertEqual(got, .done(body), "pieces of \(size)")
        }
    }

    /// Anyone in Bluetooth range can write here, so it is bounded: a stranger
    /// cannot announce a payment larger than the cap and fill this phone.
    func testAPaymentLargerThanTheCapIsRefused() {
        var a = TapProtocol.Assembler.forPayment()
        XCTAssertEqual(a.add(Data([0xff, 0xff])), .bad, "65535 announced, past the cap")
        XCTAssertLessThan(TapProtocol.maxPayment, 0xffff,
                          "a cap the two-byte length cannot reach is not a cap")
        var b = TapProtocol.Assembler.forPayment()
        XCTAssertEqual(b.add(Data([0x00, 0x00])), .bad, "nothing announced")
    }

    /// The offer's assembler keeps its own, smaller rules: a payment-sized
    /// body must not sail through the door the offer comes in by.
    func testTheOfferDoorStaysNarrow() {
        var a = TapProtocol.Assembler()
        XCTAssertEqual(a.add(Data([0x20, 0x00])), .bad, "8192 announced at the offer door")
    }

    /* ---- proximity ------------------------------------------------------ */

    let a = UUID(), b = UUID()

    func feed(_ p: inout TapProximity, _ id: UUID, _ dbm: Int, from t0: TimeInterval, to t1: TimeInterval) {
        var t = t0
        while t <= t1 + 1e-9 { p.add(id, dbm: dbm, at: t); t += 0.05 }
    }

    func testNothingHeard() {
        var p = TapProximity()
        XCTAssertEqual(p.verdict(at: 10), .nothing)
    }

    func testCloseForLongEnoughIsNear() {
        var p = TapProximity()
        feed(&p, a, -30, from: 0, to: 0.1)
        XCTAssertEqual(p.verdict(at: 0.1), .far(-30), "not held long enough yet")
        feed(&p, a, -30, from: 0.15, to: 0.4)
        XCTAssertEqual(p.verdict(at: 0.4), .near(a, -30))
    }

    /// One strong reading among weak ones still cannot pick a phone, which is
    /// what the shorter hold has to keep true.
    func testAReflectionAmongWeakReadingsIsNotATap() {
        var p = TapProximity()
        feed(&p, a, -62, from: 0, to: 0.4)
        p.add(a, dbm: -30, at: 0.41)
        XCTAssertEqual(p.verdict(at: 0.41), .far(-62))
    }

    /* Measurements with the payer as central, on two phones. Two feet paired
     * at -54 and had to come down to four inches — and back out to -50 when
     * a third phone touching read -45 to -51. What is refused as "apart" is now -52 and beyond. */
    func testTwoFeetIsRefusedAndTouchingIsNot() {
        for (dbm, what) in [(-52, "apart"), (-54, "apart")] {
            var p = TapProximity()
            feed(&p, a, dbm, from: 0, to: 0.5)
            XCTAssertEqual(p.verdict(at: 0.5), .far(dbm), "\(what) at \(dbm) should be refused")
        }
        for dbm in [-26, -30] {
            var p = TapProximity()
            feed(&p, a, dbm, from: 0, to: 0.5)
            XCTAssertEqual(p.verdict(at: 0.5), .near(a, dbm), "touching at \(dbm) should connect")
        }
    }

    /* An open link read -37 at two feet while the advertisements either side of
     * it said -46 — a reflection, and it decided the tap because the
     * advertisement pool happened to be empty at that instant. The link may
     * confirm; it may not decide. */
    func testALinkReadingCannotOutvoteTheAdvertisement() {
        var p = TapProximity()
        // an advertisement clearly apart (-52 since the cut-off moved to -50), then let it age out of the pool
        p.add(a, dbm: -52, at: 0)
        p.addLinked(a, dbm: -37, at: 3.0)
        p.addLinked(a, dbm: -37, at: 3.6)
        if case .near = p.verdict(at: 3.7) {
            XCTFail("a link reading decided on its own against a -52 advertisement")
        }
        // and with the advertisement inside the threshold, the link may confirm
        var q = TapProximity()
        q.add(a, dbm: -30, at: 0)
        q.addLinked(a, dbm: -29, at: 3.0)
        q.addLinked(a, dbm: -29, at: 3.6)
        XCTAssertEqual(q.verdict(at: 3.7), .near(a, -29))
    }

    /* The gate has to let a phone through when the advertisements agree.
     *
     * Requiring the link to match the last advertisement is only safe while
     * advertisements keep arriving. They stopped being recorded the moment a
     * warm link opened, so the last one was always the far reading that
     * triggered the warming — and a phone held against another was refused
     * over and over ("almost touching and nothing
     * happens"). `didDiscover` keeps feeding the pool now; this is the shape
     * that must keep working. */
    func testAFreshAdvertisementLetsTheLinkConfirm() {
        var p = TapProximity()
        // the far reading that started the warming, then a close one as the
        // phones come together, then the link agreeing
        p.add(a, dbm: -58, at: 0)
        p.add(a, dbm: -30, at: 2.4)
        p.addLinked(a, dbm: -29, at: 2.5)
        p.addLinked(a, dbm: -29, at: 3.1)
        feed(&p, a, -30, from: 2.4, to: 3.1)
        XCTAssertEqual(p.verdict(at: 3.1), .near(a, -30))
    }

    func testAcrossTheRoomIsFar() {
        var p = TapProximity()
        feed(&p, a, -70, from: 0, to: 1)
        XCTAssertEqual(p.verdict(at: 1), .far(-70))
    }

    /// One lucky reading does not make a phone near: the median does.
    func testOneSpikeIsNotEnough() {
        var p = TapProximity()
        feed(&p, a, -65, from: 0, to: 0.8)
        p.add(a, dbm: -30, at: 0.81)
        XCTAssertEqual(p.verdict(at: 0.81), .far(-65))
    }

    /* Two phones as close: the closer wins, judged across a second. Before that it was a tie and the person was asked to hold
     * nearer one phone. */
    func testTwoPhonesAsCloseTheCloserWinsAfterASecond() {
        var p = TapProximity()
        feed(&p, a, -30, from: 0, to: 0.8)
        feed(&p, b, -34, from: 0, to: 0.8)
        if case .near = p.verdict(at: 0.8) { XCTFail("decided before a second had passed") }
        feed(&p, a, -30, from: 0.8, to: 1.1)
        feed(&p, b, -34, from: 0.8, to: 1.1)
        XCTAssertEqual(p.verdict(at: 1.1), .near(a, -30))
    }

    /* Two tills side by side. The quiet link is opened to the first receiver
     * heard, and it is the link "near" is said down, so that receiver shows
     * CONNECT TO PAY. A phone then held to the other till left the link, and
     * the card, where they were. The link moves when the other receiver has
     * plainly been the nearer one for a second. */
    func testAnotherReceiverPlainlyNearerIsARival() {
        var p = TapProximity()
        feed(&p, a, -57, from: 0, to: 1.2)       // the one the link is open to
        feed(&p, b, -40, from: 0, to: 0.6)       // the one the phone is now held to
        XCTAssertNil(p.rival(of: a, at: 0.6), "not before it has been heard for a second")
        feed(&p, b, -40, from: 0.6, to: 1.2)
        let found = p.rival(of: a, at: 1.2)
        XCTAssertEqual(found?.id, b)
        XCTAssertEqual(found?.median, -40)
        XCTAssertEqual(found?.theirs, -57)
        XCTAssertNil(p.rival(of: b, at: 1.2), "and the nearer one has no rival in the other")
    }

    func testTwoReceiversThatReadAlikeKeepTheLinkWhereItIs() {
        var p = TapProximity()
        feed(&p, a, -44, from: 0, to: 1.2)
        feed(&p, b, -40, from: 0, to: 1.2)       // four decibels is two phones side by side, not a nearer one
        XCTAssertNil(p.rival(of: a, at: 1.2))
    }

    func testAReceiverTooFarToBeToldAboutIsNoRival() {
        var p = TapProximity()
        feed(&p, a, -75, from: 0, to: 1.2)
        feed(&p, b, -60, from: 0, to: 1.2)       // stronger, but nowhere near
        XCTAssertNil(p.rival(of: a, at: 1.2))
    }

    /// The linked receiver's advertisements may stop arriving. Its last one
    /// stands for a few seconds, and after that the link's own readings do.
    func testALinkedReceiverNoLongerHeardIsMeasuredByWhatIsLeft() {
        var p = TapProximity()
        p.add(a, dbm: -42, at: 0)                 // heard once, near, and then no more
        feed(&p, b, -40, from: 2.5, to: 3.7)
        XCTAssertNil(p.rival(of: a, at: 3.7), "its last advertisement still stands, and they read alike")
        p.addLinked(a, dbm: -62, at: 9.0)
        p.addLinked(a, dbm: -62, at: 9.6)
        feed(&p, b, -40, from: 8.5, to: 9.7)
        XCTAssertEqual(p.rival(of: a, at: 9.7)?.id, b, "once that is old, the link's own reading says it is the far one")
    }

    func testAClearlyCloserPhoneWins() {
        var p = TapProximity()
        feed(&p, a, -30, from: 0, to: 0.8)
        feed(&p, b, -62, from: 0, to: 0.8)
        XCTAssertEqual(p.verdict(at: 0.8), .near(a, -30))
    }

    /// Across a room is not a tap, and never was. The threshold itself has
    /// moved twice — -48, then -38, then back — so what is pinned here is the
    /// shape, not the number: a reading far below it stays far.
    func testWellBeyondTheThresholdIsFar() {
        var p = TapProximity()
        feed(&p, a, -62, from: 0, to: 0.8)
        XCTAssertEqual(p.verdict(at: 0.8), .far(-62))
    }

    /* The bands two phones produce with the *receiver* advertising,
     * which is the arrangement now: pressed together reads -38 to
     * -41 and two feet reads -46 to -48. Seven decibels across two feet, which
     * is a far flatter curve than the other direction gave (-37 to -44
     * touching, -47 to -56 at a hand's width) — and why the
     * threshold that suited that one let two feet pair in this one.
     *
     * A hand's width has not been measured in this direction. It sits between
     * the two bands and the threshold is -44, so it should be a tap; when it
     * is measured this is the test to put the number in. */
    /* -46 and -48 were "two feet" on the XS/17 pair and refused. Later
     * an iPhone 15 Pro Max touching the 17 Pro read -45 to -51, so
     * the cut-off moved to -50 and those two readings are taps now; what a
     * wrong phone at two feet meets instead is the code and the amount on
     * the confirmation. Clearly apart, -52 and beyond, is still refused. */
    /* And back to -40: -50 paired too readily. A pair that
     * reads weaker than -40 when touching is told TAP TO PAY and held tighter. */
    /* And to -30, on trial: the readings in the tests below that
     * stand for "touching" moved up ten with it. */
    /* Which edges meet, by the pair (TapEdges): the matrix of an XS,
     * a 15 Pro Max and a 17 Pro, every ordered pair, and the assumed ones. */
    func testEdgesFollowTheMeasuredPairs() {
        let xs = "iPhone11,2", p15 = "iPhone16,2", p17 = "iPhone18,1"
        for (payer, receiver) in [(p17, xs), (p17, p15), (xs, p15), (p15, xs)] {
            let e = TapEdges.edges(payer: payer, receiver: receiver)
            XCTAssertEqual(e.payer, "left", "\(payer) paying \(receiver)")
            XCTAssertEqual(e.receiver, "right", "\(payer) paying \(receiver)")
        }
        for payer in [xs, p15] {
            let e = TapEdges.edges(payer: payer, receiver: p17)
            XCTAssertEqual(e.payer, "right", "\(payer) paying a 17 Pro")
            XCTAssertEqual(e.receiver, "left", "\(payer) paying a 17 Pro")
        }
        // assumed to match the 17 Pro: its Max, and the 18 Pro and Pro Max
        for receiver in ["iPhone18,2", "iPhone19,2", "iPhone19,3", "iPhone19,7"] {
            XCTAssertEqual(TapEdges.edges(payer: xs, receiver: receiver).receiver, "left", receiver)
        }
        // a model nobody has measured, or none read yet, is the default
        XCTAssertEqual(TapEdges.edges(payer: xs, receiver: "iPhone14,5").receiver, "right")
        XCTAssertEqual(TapEdges.edges(payer: xs, receiver: "").payer, "left")
    }

    func testWeakerThanTouchingIsNotATap() {
        for dbm in [-42, -46, -48] {
            var p = TapProximity()
            feed(&p, a, dbm, from: 0, to: 0.8)
            XCTAssertEqual(p.verdict(at: 0.8), .far(dbm), "weaker than touching at \(dbm)")
        }
    }

    func testClearlyApartOnAnyPairIsNot() {
        for dbm in [-52, -54] {
            var p = TapProximity()
            feed(&p, a, dbm, from: 0, to: 0.8)
            XCTAssertEqual(p.verdict(at: 0.8), .far(dbm), "apart at \(dbm)")
        }
    }

    func testPressedTogetherIsATap() {
        var p = TapProximity()
        feed(&p, a, -30, from: 0, to: 0.8)
        XCTAssertEqual(p.verdict(at: 0.8), .near(a, -30))
    }

    func testClearlyApartIsNot() {
        var p = TapProximity()
        feed(&p, a, -60, from: 0, to: 0.8)
        XCTAssertEqual(p.verdict(at: 0.8), .far(-60))
    }

    /* Warming: the link is opened before the verdict so that the verdict costs
     * one round trip instead of four. It must reach further than a tap and
     * still not reach across a room, and it must not need the hold — the hold
     * is what it exists to run underneath. */
    func testWarmingReachesFurtherThanATap() {
        var p = TapProximity()
        feed(&p, a, -60, from: 0, to: 0.1)
        XCTAssertEqual(p.verdict(at: 0.1), .far(-60), "not a tap")
        XCTAssertEqual(p.warmest(at: 0.1), a, "but worth opening a link to")
    }

    func testWarmingDoesNotReachAcrossARoom() {
        var p = TapProximity()
        feed(&p, a, -80, from: 0, to: 0.5)
        XCTAssertNil(p.warmest(at: 0.5))
    }

    /// One reading is a reflection, and a link is not opened on one.
    func testOneReadingDoesNotWarm() {
        var p = TapProximity()
        p.add(a, dbm: -30, at: 0)
        XCTAssertNil(p.warmest(at: 0))
        p.add(a, dbm: -30, at: 0.05)
        XCTAssertEqual(p.warmest(at: 0.05), a)
    }

    func testWarmingPicksTheStrongest() {
        var p = TapProximity()
        feed(&p, a, -62, from: 0, to: 0.2)
        feed(&p, b, -30, from: 0, to: 0.2)
        XCTAssertEqual(p.warmest(at: 0.2), b)
    }

    /// The verdict does not care where a reading came from — an advertisement
    /// or a question put to an open link — which is what lets the warm link
    /// keep feeding it after iOS stops reporting that phone's advertisements.
    func testReadingsFromAnySourceDecideTogether() {
        var p = TapProximity()
        feed(&p, a, -60, from: 0, to: 0.2)      // advertisements, far
        XCTAssertEqual(p.verdict(at: 0.2), .far(-60))
        feed(&p, a, -30, from: 0.25, to: 0.6)   // the link, close
        XCTAssertEqual(p.verdict(at: 0.6), .near(a, -30))
        XCTAssertEqual(p.lastHeard(a), -30)
    }

    /* A pair decides, because an open link answers about once a second and
     * three readings were never arriving. Safe only because the
     * pair is read at its weaker half — which is the point of the second case:
     * -40 beside -52 is two feet with one strong reflection in it, and it is
     * refused on the -52. */
    func testAPairOfCloseReadingsIsATap() {
        var p = TapProximity()
        p.add(a, dbm: -26, at: 0)
        p.add(a, dbm: -30, at: 1.0)
        XCTAssertEqual(p.verdict(at: 1.0), .near(a, -30), "the weaker of the two")

        var q = TapProximity()
        q.add(a, dbm: -30, at: 0)
        q.add(a, dbm: -52, at: 1.0)
        XCTAssertEqual(q.verdict(at: 1.0), .far(-52), "the weaker of the two, and it is apart")
    }

    func testAPairWithOneReflectionIsNot() {
        var p = TapProximity()
        p.add(a, dbm: -70, at: 0)
        p.add(a, dbm: -30, at: 1.0)
        XCTAssertEqual(p.verdict(at: 1.0), .far(-70), "one lucky reading cannot decide")
    }

    func testTheMedianIsUnchangedForOddCounts() {
        XCTAssertEqual(TapProximity.median([-70, -50, -30]), -50)
        XCTAssertEqual(TapProximity.median([-90, -70, -50, -30, -10]), -50)
    }

    func testOldReadingsAreForgotten() {
        var p = TapProximity()
        feed(&p, a, -30, from: 0, to: 0.8)
        XCTAssertEqual(p.verdict(at: 5), .nothing)
    }

    /* Readings from an open link cost a round trip each and arrive about twice
     * a second, where advertisements arrive ten times. The memory has to be
     * long enough that a slow source still fills the median — at one second it
     * did not, and a payer well inside the threshold was refused for twenty
     * seconds. */
    func testASlowSourceStillReachesAVerdict() {
        var p = TapProximity()
        var t = 0.0
        while t <= 1.8 { p.add(a, dbm: -30, at: t); t += 0.6 }   // under twice a second
        XCTAssertEqual(p.verdict(at: 1.8), .near(a, -30))
    }

    /// And when it is short, the log says which half of the rule it was short
    /// on — the median, or how often the phone is being heard.
    func testTheVerdictSaysWhatItWasShortOf() {
        var p = TapProximity()
        feed(&p, a, -70, from: 0, to: 0.8)
        _ = p.verdict(at: 0.8)
        XCTAssertEqual(p.why, "too far")
        var q = TapProximity()
        q.add(a, dbm: -30, at: 0)
        _ = q.verdict(at: 0)
        XCTAssertEqual(q.why, "only 1 reading(s)")
        var r = TapProximity()
        r.add(a, dbm: -30, at: 0)
        r.add(a, dbm: -30, at: 0.1)
        _ = r.verdict(at: 0.1)
        XCTAssertEqual(r.why, "heard for 0.10s")
    }

    func testASlowSourceIsStillForgotten() {
        var p = TapProximity()
        var t = 0.0
        while t <= 1.8 { p.add(a, dbm: -30, at: t); t += 0.6 }
        XCTAssertEqual(p.verdict(at: 6), .nothing)
    }

    func testNoReadingIsIgnored() {
        var p = TapProximity()
        feed(&p, a, 127, from: 0, to: 1)
        XCTAssertEqual(p.verdict(at: 1), .nothing)
    }
}

import CryptoKit
private enum SHA256Hex {
    static func digest(_ d: Data) -> SHA256.Digest { SHA256.hash(data: d) }
}

// MARK: change handed over, and progress (the radio's rules, without a radio)
// (These three sat inside the enum above for a while, where XCTest could not see them.)
extension TapProtocolTests {

    /// The page is answered once; a payer's word after that is "late", and
    /// anything else is nothing.
    func testChangeIsGivenBackOnlyOnThePayersWord() {
        let prompt = ChangeHandover()
        XCTAssertEqual(prompt.heard(kept: true), .kept, "the payer said so in time")
        XCTAssertNil(prompt.heard(kept: false), "a clock running out afterwards is nothing")
        XCTAssertEqual(prompt.heard(kept: true), .late, "and a second word is heard as late, never as a second answer")

        let slow = ChangeHandover()
        XCTAssertFalse(slow.answered)
        XCTAssertEqual(slow.heard(kept: false), .notHanded, "the wait ran out: the page shows the code")
        XCTAssertTrue(slow.answered)
        XCTAssertNil(slow.heard(kept: false), "the payer going afterwards changes nothing")
        XCTAssertEqual(slow.heard(kept: true), .late, "a suspended payer that kept it after all takes the code down")

        let gone = ChangeHandover()
        XCTAssertEqual(gone.heard(kept: false), .notHanded)
        XCTAssertNil(gone.heard(kept: false))
    }

    /// Every four points, never backwards, and 99 at most while the last byte
    /// is still to come.
    func testProgressIsSaidEveryFourPointsAndNoMoreOften() {
        var p = TapProgress()
        XCTAssertEqual(p.step(done: 0, of: 200), 0, "the first word is said at once")
        XCTAssertNil(p.step(done: 4, of: 200), "two points is not enough")
        XCTAssertEqual(p.step(done: 8, of: 200), 4)
        XCTAssertNil(p.step(done: 6, of: 200), "it does not go back")
        XCTAssertEqual(p.step(done: 200, of: 200), 100)
        XCTAssertNil(p.step(done: 200, of: 200), "and is not said twice")

        var r = TapProgress()
        XCTAssertEqual(r.step(done: 500, of: 500, cap: 99), 99, "the receiver never says 100 before the payment is whole")
        XCTAssertNil(r.step(done: 1, of: 0), "nothing to measure against says nothing")

        var said = 0
        var many = TapProgress()
        for i in 0...1000 where many.step(done: i, of: 1000) != nil { said += 1 }
        XCTAssertEqual(said, 26, "a thousand writes are twenty-six words to the page")
    }

    /// How far a message in hand has got: nothing until its length is known,
    /// then what has arrived against what it said, with its kind.
    func testAMessageInHandSaysHowFarItHasGot() {
        var b = TapProtocol.Bytes()
        XCTAssertNil(b.progress)
        XCTAssertEqual(b.add(Data([0x03])), .more)
        XCTAssertNil(b.progress, "one byte is not yet a length")
        XCTAssertEqual(b.add(Data([0xE8, 0x05, 0x01])), .more)   // 1000 bytes to come, kind 0x05
        let got = b.progress
        XCTAssertEqual(got?.have, 4)
        XCTAssertEqual(got?.want, 1002)
        XCTAssertEqual(got?.kind, 0x05)
        XCTAssertTrue(TapSession.carriesPayment(got?.kind))
        XCTAssertTrue(TapSession.carriesPayment(0x0D), "a part of a payment is payment too")
        XCTAssertFalse(TapSession.carriesPayment(0x06), "a result is not")
        XCTAssertFalse(TapSession.carriesPayment(nil))
    }
}


/// Who holds a receiver's one place, and what a paying phone does about a word
/// that would not go out. Both rules are pure so that they can be held here:
/// the code around them is CoreBluetooth's and runs only on phones.
final class TapPlaceTests: XCTestCase {
    private let a = UUID(), b = UUID()

    /// A subscribe took the place and the advertisement with it, so anything in
    /// range could hold a till off the air five seconds at a time by saying
    /// nothing. Only a first word takes it now.
    func testTheFirstWordTakesThePlaceAndASubscribeDoesNot() {
        XCTAssertTrue(TapPlace.taken(by: a, holder: nil, listening: true, linked: false, early: false),
                      "nobody holds it, and this phone is listening: its first word takes it")
        XCTAssertFalse(TapPlace.taken(by: a, holder: nil, listening: false, linked: false, early: false),
                       "a word from a phone that never subscribed takes nothing")
        XCTAssertFalse(TapPlace.taken(by: b, holder: a, listening: true, linked: false, early: false),
                       "one payer at a time: the place is held")
        XCTAssertFalse(TapPlace.taken(by: a, holder: a, listening: true, linked: false, early: false),
                       "the holder's later words are not a second taking")
        XCTAssertFalse(TapPlace.taken(by: a, holder: nil, listening: true, linked: true, early: false))
        XCTAssertFalse(TapPlace.taken(by: a, holder: nil, listening: true, linked: false, early: true),
                       "nobody while the amount is still being typed")
    }

    /// A stop after the link let the session go and put the receiver back on the air: a second payer's payment was then dropped
    /// while the first one's answer went to it. Only before the link does a stop give the place back.
    func testAStopGivesThePlaceBackOnlyBeforeTheLink() {
        XCTAssertTrue(TapPlace.givenBackByStop(linked: false, paymentHeard: false, resultSent: false, changeOwed: false))
        XCTAssertFalse(TapPlace.givenBackByStop(linked: true, paymentHeard: false, resultSent: false, changeOwed: false),
                       "a code on both screens: the link's session is kept")
        XCTAssertFalse(TapPlace.givenBackByStop(linked: true, paymentHeard: true, resultSent: false, changeOwed: false))
        XCTAssertFalse(TapPlace.givenBackByStop(linked: true, paymentHeard: true, resultSent: true, changeOwed: true))
        XCTAssertFalse(TapPlace.givenBackByStop(linked: false, paymentHeard: true, resultSent: false, changeOwed: false))
    }

    /// The answer to a payment goes to the session that heard it, and to that phone.
    func testAPaymentsAnswerGoesOnlyToTheSessionThatHeardIt() {
        final class S {}
        let one = S(), two = S()
        let first = ObjectIdentifier(one), second = ObjectIdentifier(two)
        XCTAssertTrue(TapPlace.answerGoesTo(heard: first, from: a, now: first, talkingTo: a))
        XCTAssertFalse(TapPlace.answerGoesTo(heard: first, from: a, now: second, talkingTo: b), "another session since")
        XCTAssertFalse(TapPlace.answerGoesTo(heard: first, from: a, now: first, talkingTo: b), "another phone")
        XCTAssertFalse(TapPlace.answerGoesTo(heard: first, from: a, now: nil, talkingTo: nil), "nobody left")
        withExtendedLifetime((one, two)) {}
    }

    func testTheRestOfTheHandshakeHasThreeSeconds() {
        XCTAssertEqual(TapReceiver.handshakeWait, 3, "a real handshake is a few hundred milliseconds")
    }

    /// A sealed word takes its place in the count whether or not it goes. One
    /// that did not go left the link a count ahead, and the next would not open.
    func testAWordThatDidNotGoLetsTheLinkGoUnlessItIsOneOfThree() {
        XCTAssertEqual(TapWriteFailure.after(question: false, payment: false, changeKept: false), .letLinkGo,
                       "a price, an asking first, a step of the handshake")
        XCTAssertEqual(TapWriteFailure.after(question: true, payment: true, changeKept: false), .waitForAnswer,
                       "the question about a payment already handed over: its answer can still come unasked")
        XCTAssertEqual(TapWriteFailure.after(question: false, payment: true, changeKept: false), .paymentLost,
                       "the payment is the page's to finish by another road")
        XCTAssertEqual(TapWriteFailure.after(question: false, payment: false, changeKept: true), .nothingMore,
                       "the word that change was kept is the last on its link anyway")
    }

    /// A phone in range subscribes, writes one byte and leaves. The byte took the
    /// place; then the clock, which asked for nothing half-written, never let go,
    /// and the leaving cleared the byte and kept the place, so the receiver
    /// stayed off the air and every payer after it was ignored. Each step of that
    /// gives the place back now.
    func testOneByteAndThenGoneGivesThePlaceBack() {
        XCTAssertTrue(TapPlace.taken(by: a, holder: nil, listening: true, linked: false, early: false), "the byte takes the place")
        var arriving = TapProtocol.Bytes()
        XCTAssertEqual(arriving.add(Data([0x01])), .more, "one byte is a message half-written")
        XCTAssertFalse(arriving.buffer.isEmpty)
        // the clock, with that byte in hand: let go
        XCTAssertTrue(TapPlace.givenBackByClock(linked: false), "the clock lets a half-written handshake go")
        XCTAssertFalse(TapPlace.givenBackByClock(linked: true), "a link that was made is not the handshake clock's")
        // the phone leaving with that byte in hand, nothing having reached the page: let go
        XCTAssertTrue(TapPlace.givenBackByLeaving(paymentHeard: false, resultSent: false, changeOwed: false))
        XCTAssertFalse(TapPlace.givenBackByLeaving(paymentHeard: true, resultSent: false, changeOwed: false),
                       "a payment the page has is the page's to finish")
        XCTAssertFalse(TapPlace.givenBackByLeaving(paymentHeard: true, resultSent: true, changeOwed: true))
        XCTAssertFalse(TapPlace.givenBackByLeaving(paymentHeard: false, resultSent: true, changeOwed: false))
        // bytes that will not read, before the link: let go as for a stop
        var junk = TapProtocol.Bytes()
        XCTAssertEqual(junk.add(Data([0xff, 0xff, 0x00])), .bad)
        XCTAssertTrue(TapPlace.givenBackByBadBytes(linked: false))
        XCTAssertFalse(TapPlace.givenBackByBadBytes(linked: true))
    }

    /// A batch of writes is answered once, so every one of them must be the
    /// holder's word on the input characteristic: a second phone's request
    /// behind the holder's first was let through on the first one's say.
    func testABatchIsRefusedIfAnyWriteIsNotTheHolders() throws {
        let holder = UUID(), other = UUID()
        XCTAssertTrue(TapPlace.allFromHolder([(holder, true), (holder, true)], holder: holder))
        XCTAssertFalse(TapPlace.allFromHolder([(holder, true), (other, true)], holder: holder), "another phone's word behind the holder's")
        XCTAssertFalse(TapPlace.allFromHolder([(holder, true), (holder, false)], holder: holder), "the holder's word on another characteristic")
        XCTAssertFalse(TapPlace.allFromHolder([(holder, true)], holder: nil), "nobody holds the place")
        XCTAssertFalse(TapPlace.allFromHolder([], holder: holder))
        let source = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bluetooth/TapLink.swift"), encoding: .utf8)
        XCTAssertTrue(source.contains("TapPlace.allFromHolder("), "didReceiveWrite no longer checks every request")
    }

    /// And the receiver asks these rules, not the buffer: the clock no longer
    /// waits for an empty one, and every way a handshake comes to nothing puts
    /// it back on the air.
    func testTheReceiverGivesThePlaceBackByTheseRules() throws {
        let source = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bluetooth/TapLink.swift"), encoding: .utf8)
        XCTAssertFalse(source.contains("self.arriving.buffer.isEmpty else { return }"), "the clock waits for an empty buffer again")
        for rule in ["TapPlace.givenBackByClock(", "TapPlace.givenBackByLeaving(", "TapPlace.givenBackByBadBytes("] {
            XCTAssertTrue(source.contains(rule), rule)
        }
    }

    /// Three handshakes may end with no code on the screen; the third is the
    /// last. One or two failed taps go on by themselves.
    func testThreeHandshakesWithNoCodeAreTheMost() {
        XCTAssertEqual(TapGuesses.most, 3)
        let service = TapCrypto.newService()
        func unseen() -> TapSession {
            let r = TapSession(role: .receiver, service: service)
            _ = r.received(Data([0x01, TapCrypto.version]) + Data(count: 32))
            return r
        }
        var g = TapGuesses()
        g.ended(nil)
        g.ended(TapSession(role: .receiver, service: service))     // never spoke
        XCTAssertEqual(g.unseen, 0)
        g.ended(unseen())
        XCTAssertFalse(g.spent, "one failed tap")
        g.ended(unseen())
        XCTAssertFalse(g.spent, "two failed taps")
        g.ended(unseen())
        XCTAssertTrue(g.spent, "the third is the last")
        XCTAssertEqual(TapStage.paused.rawValue, "paused", "the page reads this word")
    }

    /// Both sides of the radio count every session they let go and stop when
    /// the count is spent: the receiver before it takes a place or goes back
    /// on the air, the payer before it listens again or speaks. Only the
    /// teardown drops a session uncounted.
    func testBothSidesCountEverySessionTheyLetGo() throws {
        let source = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bluetooth/TapLink.swift"), encoding: .utf8)
        func body(_ from: String, _ to: String) throws -> String {
            let a = try XCTUnwrap(source.range(of: from), from)
            let b = try XCTUnwrap(source.range(of: to, range: a.upperBound..<source.endIndex), to)
            return String(source[a.lowerBound..<b.lowerBound])
        }
        func fn(_ name: String, in text: String) throws -> String {
            let a = try XCTUnwrap(text.range(of: "func \(name)"), name)
            let b = text.range(of: "\n    }\n", range: a.upperBound..<text.endIndex)?.upperBound ?? text.endIndex
            return String(text[a.lowerBound..<b])
        }
        let receiver = try body("final class TapReceiver:", "final class TapPayer:")
        let payer = try body("final class TapPayer:", "#if targetEnvironment(simulator)")
        for (side, text) in [("receiver", receiver), ("payer", payer)] {
            let drops = text.components(separatedBy: "session = nil").count - 1
            XCTAssertEqual(drops, side == "receiver" ? 2 : 3,
                           "\(side): a session dropped without being counted (letSessionGo, pause, stop)")
            let letGo = try fn("letSessionGo()", in: text)
            XCTAssertTrue(letGo.contains("guesses.ended(session)"), side)
            let pause = try fn("pause()", in: text)
            XCTAssertTrue(pause.contains("paused = true") && pause.contains(".paused"), side)
        }
        XCTAssertTrue(try fn("takePlace(", in: receiver).contains("if guesses.spent { pause(); return }"))
        XCTAssertTrue(try fn("advertise()", in: receiver).contains("if guesses.spent { pause(); return }"))
        XCTAssertTrue(try fn("reallyStop()", in: receiver).contains("session = nil"), "the teardown drops it")
        XCTAssertTrue(receiver.contains("var takenOne: Bool { offerSent || paused }"), "a paused receiver is not armed again")
        XCTAssertTrue(try fn("scan()", in: payer).contains("if guesses.spent { pause(); return }"))
        XCTAssertTrue(try fn("speak()", in: payer).contains("if guesses.spent { pause(); return }"))
        XCTAssertTrue(try fn("judge()", in: payer).contains("guard !finished, !paused"))
    }
}

/// The payer's outgoing pieces, each marked with whether it is the question
/// "what became of it" (M12).
final class TapOutboxTests: XCTestCase {
    /// Foxy comes back to the front with the last pieces of a payment still to
    /// go, and asks its question behind them. The pieces go, the question's does
    /// not: that failure is the question's, and the payment is not lost. It was
    /// judged the payment's, because the question was marked only when nothing
    /// was queued ahead of it.
    func testAQuestionBehindAPaymentFailsAsTheQuestion() {
        var out = TapOutbox()
        out.add(Data(repeating: 1, count: 50), size: 20)              // the payment's last 50 bytes: three pieces
        out.add(Data(repeating: 2, count: 30), size: 20, question: true)
        XCTAssertEqual(out.count, 5)
        XCTAssertTrue(out.questionWaiting)
        for _ in 0..<3 {
            XCTAssertNotNil(out.take())
            XCTAssertFalse(out.questionInFlight, "a payment piece is not the question")
            out.written()
        }
        XCTAssertNotNil(out.take())
        XCTAssertTrue(out.questionInFlight, "the question is out once one of its own pieces is")
        // that write fails: it is judged as the question's
        out.drop()
        XCTAssertEqual(TapWriteFailure.after(question: out.questionInFlight, payment: true, changeKept: false), .waitForAnswer,
                       "a question that did not go gave up a payment the receiver holds")
        XCTAssertTrue(out.isEmpty)
        XCTAssertFalse(out.questionWaiting)
    }

    func testAPaymentPieceThatFailsIsStillThePayments() {
        var out = TapOutbox()
        out.add(Data(repeating: 1, count: 25), size: 20)
        out.add(Data(repeating: 2, count: 10), size: 20, question: true)
        XCTAssertNotNil(out.take())
        XCTAssertFalse(out.questionInFlight)
        out.drop()
        XCTAssertEqual(TapWriteFailure.after(question: out.questionInFlight, payment: true, changeKept: false), .paymentLost)
    }

    func testPiecesComeOutInOrderAndWhole() {
        var out = TapOutbox()
        let frame = Data((0..<45).map { UInt8($0) })
        out.add(frame, size: 20)
        var back = Data()
        while let piece = out.take() { back.append(piece); out.written() }
        XCTAssertEqual(back, frame)
        XCTAssertNil(out.take())
    }

    // MARK: build 30, SPD-15: writes without response, all but each message's last piece

    /// A receiver that offers writes without response: a payment of many pieces goes all but its last that way, at the
    /// smaller of the two sizes, and the last piece of every message still goes with a response (the acknowledged write
    /// a refusal or a dropped link fails on). The pieces still make the same message at the far end.
    func testAPaymentGoesQuickButItsLastPieceIsAcknowledged() {
        let body = Data((0..<4096).map { UInt8($0 & 0xff) })
        let frame = Data([UInt8(body.count >> 8), UInt8(body.count & 0xff)]) + body
        let plan = TapOutbox.plan(frameBytes: frame.count, question: false, offersQuick: true, withResponse: 512, withoutResponse: 182)
        XCTAssertTrue(plan.quick)
        XCTAssertEqual(plan.size, 182, "no piece larger than a write without response takes")
        var out = TapOutbox()
        out.add(frame, size: plan.size, quick: plan.quick)
        out.add(Data([0, 1, 7]), size: plan.size, quick: true)      // a one-piece word behind it
        var kinds: [Bool] = []
        var bytes = TapProtocol.Bytes()
        bytes.limit = TapProtocol.maxPayment
        var done: [Data] = []
        while !out.isEmpty {
            kinds.append(out.nextIsQuick)
            let piece = out.take()!
            out.written()
            if case .done(let m) = bytes.add(piece) { done.append(m); bytes = TapProtocol.Bytes(); bytes.limit = TapProtocol.maxPayment }
        }
        let pieces = (frame.count + 181) / 182
        XCTAssertEqual(kinds.count, pieces + 1)
        XCTAssertEqual(Array(kinds.prefix(pieces - 1)), Array(repeating: true, count: pieces - 1), "every piece but the last quick")
        XCTAssertEqual(kinds[pieces - 1], false, "the payment's last piece goes with a response")
        XCTAssertEqual(kinds[pieces], false, "a one-piece word goes with a response")
        XCTAssertEqual(done, [body, Data([7])], "the far end reads the same messages")
    }

    /// The fallback: a receiver whose characteristic does not offer writes without response (a Foxy from before build 30,
    /// Android) gets every piece with a response, at the size used before.
    func testAReceiverThatDoesNotOfferItGetsEveryPieceWithAResponse() {
        let plan = TapOutbox.plan(frameBytes: 4098, question: false, offersQuick: false, withResponse: 512, withoutResponse: 182)
        XCTAssertFalse(plan.quick)
        XCTAssertEqual(plan.size, 512, "the size used before build 30")
        var out = TapOutbox()
        out.add(Data(repeating: 1, count: 4098), size: plan.size, quick: plan.quick)
        while !out.isEmpty {
            XCTAssertFalse(out.nextIsQuick)
            _ = out.take(); out.written()
        }
        // and an older receiver's small size floor is kept
        XCTAssertEqual(TapOutbox.plan(frameBytes: 100, question: false, offersQuick: false, withResponse: 0, withoutResponse: 0).size, 20)
    }

    /// The question "what became of it" is never quick (its failure is judged apart, `TapWriteFailure`), nor is a message
    /// of one piece, nor `add` without `quick`.
    func testTheQuestionAndOnePieceWordsAreNeverQuick() {
        XCTAssertFalse(TapOutbox.plan(frameBytes: 4098, question: true, offersQuick: true, withResponse: 512, withoutResponse: 182).quick)
        XCTAssertEqual(TapOutbox.plan(frameBytes: 4098, question: true, offersQuick: true, withResponse: 512, withoutResponse: 182).size, 512)
        XCTAssertFalse(TapOutbox.plan(frameBytes: 150, question: false, offersQuick: true, withResponse: 512, withoutResponse: 182).quick)
        var out = TapOutbox()
        out.add(Data(repeating: 2, count: 500), size: 100, question: true, quick: true)
        out.add(Data(repeating: 3, count: 500), size: 100)
        while !out.isEmpty {
            XCTAssertFalse(out.nextIsQuick)
            _ = out.take(); out.written()
        }
    }

    /// The radio side, read from TapLink.swift (the simulator has no Bluetooth): the receiving characteristic offers
    /// writes without response; a quick piece is written only while `canSendWriteWithoutResponse` says CoreBluetooth will
    /// keep it, and the pump resumes on `peripheralIsReady(toSendWriteWithoutResponse:)`; every other write is with a
    /// response; and a payment is still done only on the receiver's sealed answer.
    func testTheRadioPacesQuickWritesAndKeepsTheAcknowledgedOnes() throws {
        let text = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bluetooth/TapLink.swift"), encoding: .utf8)
        XCTAssertTrue(text.contains("CBMutableCharacteristic(type: inId, properties: [.write, .writeWithoutResponse]"))
        let quickWrites = text.components(separatedBy: "type: .withoutResponse)").count - 1
        XCTAssertEqual(quickWrites, 1, "one place writes without response")
        // the pacing is `TapWritePump`'s (pinned by the pump tests below); the sink asks CoreBluetooth, and the one quick write is its
        XCTAssertTrue(text.contains("var canSendQuick: Bool { p.canSendWriteWithoutResponse }"), "a quick write not paced by CoreBluetooth")
        XCTAssertTrue(text.contains("func writeQuick(_ piece: Data) { p.writeValue(piece, for: ch, type: .withoutResponse) }"))
        XCTAssertTrue(text.contains("let step = pump.pump(&outgoing, into: Sink(p, ch), wake: wake)"))
        XCTAssertTrue(text.contains("func peripheralIsReady(toSendWriteWithoutResponse p: CBPeripheral)"))
        XCTAssertTrue(text.contains("pumpWrites(to: p, wake: .ready)"))
        // a stall is looked at again on a clock, not only on a ready that may never come (review M1)
        let stalled = try XCTUnwrap(text.range(of: "case .stalled:"))
        let arm = String(text[stalled.upperBound...].prefix(500))
        XCTAssertTrue(arm.contains("Timer.scheduledTimer(withTimeInterval: TapWritePump.retryAfter, repeats: false)"))
        XCTAssertTrue(arm.contains("guard p === self.target else { return }"))
        XCTAssertTrue(arm.contains("self.pumpWrites(to: p, wake: .retry)"))
        XCTAssertTrue(text.contains("offersQuick: inCharacteristic(of: p)?.properties.contains(.writeWithoutResponse) == true"),
                      "quick only where the receiver's characteristic offers it")
        XCTAssertEqual(text.components(separatedBy: "p.writeValue(piece, for: ch, type: .withResponse)").count - 1, 1)
        XCTAssertTrue(text.contains("finishSend(.answered(what))"), "the payment is done on the receiver's own answer")
    }

    // MARK: build 30, review M1: a stall that no ready ends

    /// A stand-in for the receiver's characteristic: says whether CoreBluetooth will take a quick write, and keeps what
    /// was written and how. It never calls ready: the tests decide when the pump runs.
    private final class FakeLink: TapWriteSink {
        var canSendQuick: Bool
        var writes: [(data: Data, quick: Bool)] = []
        init(canSendQuick: Bool) { self.canSendQuick = canSendQuick }
        func writeQuick(_ piece: Data) { writes.append((piece, true)) }
        func writeAcknowledged(_ piece: Data) { writes.append((piece, false)) }
    }

    /// Runs the pump as `TapPayer` does: every acknowledged write is answered at once, every stall is woken by the retry
    /// clock (never by a ready), up to `wakes` times. Returns how many retries it took.
    private func drive(_ out: inout TapOutbox, _ pump: inout TapWritePump, _ link: FakeLink, wakes: Int = 50) -> Int {
        var retries = 0
        var wake = TapWritePump.Wake.go
        while true {
            switch pump.pump(&out, into: link, wake: wake) {
            case .idle: return retries
            case .acknowledged: out.written(); wake = .go
            case .stalled:
                if retries == wakes { return retries }
                retries += 1; wake = .retry
            }
        }
    }

    /// The finding: CoreBluetooth says it cannot take a quick write and the ready never comes. The payment no longer
    /// waits on SENDING until its clock gives up: after `missesBeforeSlow` retries that still find it unable, the rest of
    /// that message goes with a response, and the whole message reaches the far end in order.
    func testAStallWithNoReadyGoesOnWithResponses() {
        let frame = Data((0..<4098).map { UInt8($0 % 251) })
        var out = TapOutbox()
        out.add(frame, size: 182, quick: true)
        let pieces = out.count
        var pump = TapWritePump()
        let link = FakeLink(canSendQuick: false)
        let retries = drive(&out, &pump, link)
        XCTAssertTrue(out.isEmpty, "the pieces sat waiting for a ready that never came")
        XCTAssertEqual(retries, TapWritePump.missesBeforeSlow, "it went on after the misses, no later")
        XCTAssertEqual(link.writes.count, pieces)
        XCTAssertFalse(link.writes.contains { $0.quick }, "nothing was handed over quick while CoreBluetooth said no")
        XCTAssertEqual(link.writes.reduce(Data()) { $0 + $1.data }, frame, "the far end reads the same message")
        XCTAssertEqual(pump.stalls, 1)
        XCTAssertFalse(pump.readyCame)
        XCTAssertEqual(pump.wentSlow, 1)
        // and the retry clock is short: the whole wait is a fraction of a second, not the 35 s answer clock
        XCTAssertLessThanOrEqual(TapWritePump.retryAfter * Double(TapWritePump.missesBeforeSlow), 0.3)
    }

    /// A stall the retry clock finds over goes on quick, and the misses start again from nothing; only the message that
    /// stalled goes slow, the next one is quick again.
    func testARetryThatFindsItReadyStaysQuickAndOnlyTheStalledMessageGoesSlow() {
        var pump = TapWritePump()
        var out = TapOutbox()
        out.add(Data(repeating: 1, count: 1000), size: 100, quick: true)     // 10 pieces, 9 quick
        let link = FakeLink(canSendQuick: false)
        XCTAssertEqual(pump.pump(&out, into: link, wake: .go), .stalled)
        XCTAssertEqual(pump.pump(&out, into: link, wake: .retry), .stalled)
        XCTAssertEqual(pump.pump(&out, into: link, wake: .retry), .stalled)
        link.canSendQuick = true
        XCTAssertEqual(pump.pump(&out, into: link, wake: .retry), .acknowledged)
        XCTAssertEqual(link.writes.map(\.quick), Array(repeating: true, count: 9) + [false])
        out.written()
        // two misses then a quick write: the count started again, so three more are needed before slow
        link.canSendQuick = false
        out.add(Data(repeating: 2, count: 300), size: 100, quick: true)     // 3 pieces, 2 quick
        out.add(Data(repeating: 3, count: 300), size: 100, quick: true)
        link.writes = []
        XCTAssertEqual(pump.pump(&out, into: link, wake: .go), .stalled)
        XCTAssertEqual(pump.pump(&out, into: link, wake: .retry), .stalled)
        XCTAssertEqual(pump.pump(&out, into: link, wake: .retry), .stalled)
        XCTAssertEqual(pump.pump(&out, into: link, wake: .retry), .acknowledged, "slow after three misses")
        out.written()
        XCTAssertEqual(pump.pump(&out, into: link, wake: .go), .acknowledged)
        out.written()
        XCTAssertEqual(pump.pump(&out, into: link, wake: .go), .acknowledged)
        out.written()
        XCTAssertEqual(link.writes.map(\.quick), [false, false, false], "the stalled message went with responses")
        XCTAssertTrue(out.nextIsQuick, "the next message is quick again")
        // a ready that finds it still unable is not a miss
        XCTAssertEqual(pump.pump(&out, into: link, wake: .ready), .stalled)
        XCTAssertTrue(pump.readyCame)
        XCTAssertEqual(pump.stalls, 3)
        XCTAssertEqual(pump.wentSlow, 1)
    }
}

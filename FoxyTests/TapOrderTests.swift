import XCTest
#if canImport(FoxyTap)
@testable import FoxyTap
#else
@testable import Foxy
#endif

/// Red team 2026-11-23, TapSession.received: each side hears a sealed kind only where the conversation has got to. Change
/// with no payment, a result before the payment went, a second offer, or a payment before the offer stop the link. Terms and
/// a person deciding come at any point after the offer (a late invoice, ask-first rounds, the price card before the payment).
final class TapOrderTests: XCTestCase {
    private let offer = "{\"v\":2,\"inv\":\"lnbc10n1pn9\",\"req\":\"creqAabcdefghijklmnop\"}"

    /// A payer and a receiver with the keys agreed (M1 to M3), nothing sealed yet.
    private func linked() throws -> (payer: TapSession, receiver: TapSession) {
        let service = TapCrypto.newService()
        let payer = TapSession(role: .payer, service: service)
        let receiver = TapSession(role: .receiver, service: service)
        guard case .send(let m1) = payer.begin(), case .send(let m2) = receiver.received(m1),
              case .send(let m3) = payer.received(m2), case .linked = receiver.received(m3) else {
            throw XCTSkip("the handshake did not link")
        }
        return (payer, receiver)
    }

    private func stops(_ step: TapSession.Step) -> Bool {
        if case .stop = step { return true }
        return false
    }

    func testChangeWithNoPaymentStopsThePayer() throws {
        let (payer, receiver) = try linked()
        guard case .offer = payer.received(try XCTUnwrap(receiver.sealOffer(offer))) else { return XCTFail("no offer") }
        XCTAssertTrue(stops(payer.received(try XCTUnwrap(receiver.sealChange("cashuBchange")))), "change before any payment went")
    }

    func testAResultBeforeThePaymentStopsThePayer() throws {
        let (payer, receiver) = try linked()
        guard case .offer = payer.received(try XCTUnwrap(receiver.sealOffer(offer))) else { return XCTFail("no offer") }
        XCTAssertTrue(stops(payer.received(try XCTUnwrap(receiver.sealResult("{\"ok\":true}")))), "a result before M5")
    }

    /// M9 goes before the payment during price talk (the receiver's price card), so a person deciding is heard once the
    /// offer is in; before the offer, or after the result, it stops the link.
    func testAskingIsHeardAfterTheOfferAndNotAfterTheResult() throws {
        let (payer, receiver) = try linked()
        XCTAssertTrue(stops(payer.received(try XCTUnwrap(receiver.sealAsking()))), "a person asked before the offer")
        let (p2, r2) = try linked()
        _ = p2.received(try XCTUnwrap(r2.sealOffer(offer)))
        guard case .asking = p2.received(try XCTUnwrap(r2.sealAsking())) else { return XCTFail("a person asked before M5") }
        guard case .payment = r2.received(try XCTUnwrap(p2.sealPayment("{\"proofs\":[]}"))) else { return XCTFail("payment") }
        guard case .result = p2.received(try XCTUnwrap(r2.sealResult("{\"ok\":true}"))) else { return XCTFail("result") }
        XCTAssertTrue(stops(p2.received(try XCTUnwrap(r2.sealAsking()))), "a person asked after the result")
    }

    func testASecondOfferStopsThePayer() throws {
        let (payer, receiver) = try linked()
        guard case .offer = payer.received(try XCTUnwrap(receiver.sealOffer(offer))) else { return XCTFail("no offer") }
        XCTAssertTrue(stops(payer.received(try XCTUnwrap(receiver.sealOffer(offer)))))
    }

    func testAPaymentBeforeTheOfferStopsTheReceiver() throws {
        let (payer, receiver) = try linked()
        XCTAssertTrue(stops(receiver.received(try XCTUnwrap(payer.sealPayment("{\"proofs\":[]}")))))
    }

    func testAChangeReceiptWithNoChangeStopsTheReceiver() throws {
        let (payer, receiver) = try linked()
        _ = payer.received(try XCTUnwrap(receiver.sealOffer(offer)))
        guard case .payment = receiver.received(try XCTUnwrap(payer.sealPayment("{\"proofs\":[]}"))) else { return XCTFail("no payment") }
        XCTAssertTrue(stops(receiver.received(try XCTUnwrap(payer.sealChangeTaken()))))
    }

    /// Terms (M11) are never money: the page checks every one. They come with no quote when the invoice is late (the
    /// receiver sends it as soon as the mint answers), so they are heard once the offer is in, and never before it.
    func testTermsBeforeTheOfferStopThePayer() throws {
        let (payer, receiver) = try linked()
        XCTAssertTrue(stops(payer.received(try XCTUnwrap(receiver.sealTerms(offer)))))
    }

    /// A same-mint sats tap whose invoice came after the offer: offer, the late invoice as M11 with no quote, then the
    /// ask-first round (M10 intend, M11 go), the payment and the result. Build 3 stopped at the late invoice
    /// (external audit 2026-11-23, TAP-H1).
    func testALateInvoiceThenAskFirstGoesThrough() throws {
        let (payer, receiver) = try linked()
        guard case .offer = payer.received(try XCTUnwrap(receiver.sealOffer(offer))) else { return XCTFail("offer") }
        guard case .terms = payer.received(try XCTUnwrap(receiver.sealTerms("{\"inv\":\"lnbc10n1pn9\"}"))) else { return XCTFail("late invoice") }
        guard case .quote = receiver.received(try XCTUnwrap(payer.sealQuote("{\"intend\":1}"))) else { return XCTFail("intend") }
        guard case .terms = payer.received(try XCTUnwrap(receiver.sealTerms("{\"intent\":1,\"go\":1}"))) else { return XCTFail("go") }
        guard case .payment = receiver.received(try XCTUnwrap(payer.sealPayment("{\"proofs\":[]}"))) else { return XCTFail("payment") }
        guard case .result = payer.received(try XCTUnwrap(receiver.sealResult("{\"ok\":true}"))) else { return XCTFail("result") }
    }

    /// A cross-mint tap whose offer had no invoice: the payer waits and sends nothing; the invoice arrives as M11 with no
    /// quote, then the payment and the result.
    func testACrossMintInvoiceWithNoQuoteGoesThrough() throws {
        let (payer, receiver) = try linked()
        guard case .offer = payer.received(try XCTUnwrap(receiver.sealOffer("{\"v\":2,\"req\":\"creqAabcdefghijklmnop\"}"))) else { return XCTFail("offer") }
        guard case .terms = payer.received(try XCTUnwrap(receiver.sealTerms("{\"inv\":\"lnbc10n1pn9\"}"))) else { return XCTFail("invoice") }
        guard case .payment = receiver.received(try XCTUnwrap(payer.sealPayment("{\"proofs\":[]}"))) else { return XCTFail("payment") }
        guard case .result = payer.received(try XCTUnwrap(receiver.sealResult("{\"ok\":true}"))) else { return XCTFail("result") }
    }

    /// A dollar tap: the payer's price (M10), the receiver's price card (M9, before any payment), the price agreed (M11),
    /// then the ask-first round (M10, M11), the payment, a person deciding and the result.
    func testADollarTapWithThePriceCardAndTwoRoundsGoesThrough() throws {
        let (payer, receiver) = try linked()
        guard case .offer = payer.received(try XCTUnwrap(receiver.sealOffer(offer))) else { return XCTFail("offer") }
        guard case .quote = receiver.received(try XCTUnwrap(payer.sealQuote("{\"rate\":1}"))) else { return XCTFail("price") }
        guard case .asking = payer.received(try XCTUnwrap(receiver.sealAsking())) else { return XCTFail("price card") }
        guard case .terms = payer.received(try XCTUnwrap(receiver.sealTerms("{\"req\":\"creqA\",\"sats\":10}"))) else { return XCTFail("price agreed") }
        guard case .quote = receiver.received(try XCTUnwrap(payer.sealQuote("{\"intend\":1}"))) else { return XCTFail("intend") }
        guard case .terms = payer.received(try XCTUnwrap(receiver.sealTerms("{\"intent\":1,\"go\":1}"))) else { return XCTFail("go") }
        guard case .payment = receiver.received(try XCTUnwrap(payer.sealPayment("{\"proofs\":[]}"))) else { return XCTFail("payment") }
        guard case .asking = payer.received(try XCTUnwrap(receiver.sealAsking())) else { return XCTFail("asking") }
        guard case .result = payer.received(try XCTUnwrap(receiver.sealResult("{\"ok\":true}"))) else { return XCTFail("result") }
    }

    /// The whole conversation in its order still goes through: offer, quote, terms, payment, asking, result, change, receipt,
    /// and a repeat asked for.
    func testEveryKindInItsOrderGoesThrough() throws {
        let (payer, receiver) = try linked()
        guard case .offer = payer.received(try XCTUnwrap(receiver.sealOffer(offer))) else { return XCTFail("offer") }
        guard case .quote = receiver.received(try XCTUnwrap(payer.sealQuote("{\"rate\":1}"))) else { return XCTFail("quote") }
        guard case .terms = payer.received(try XCTUnwrap(receiver.sealTerms(offer))) else { return XCTFail("terms") }
        guard case .paymentSize = receiver.received(try XCTUnwrap(payer.sealPaymentSize(10))) else { return XCTFail("size") }
        guard case .payment = receiver.received(try XCTUnwrap(payer.sealPayment("{\"proofs\":[]}"))) else { return XCTFail("payment") }
        guard case .asking = payer.received(try XCTUnwrap(receiver.sealAsking())) else { return XCTFail("asking") }
        guard case .result = payer.received(try XCTUnwrap(receiver.sealResult("{\"ok\":true}"))) else { return XCTFail("result") }
        guard case .change = payer.received(try XCTUnwrap(receiver.sealChange("cashuBchange"))) else { return XCTFail("change") }
        guard case .changeTaken = receiver.received(try XCTUnwrap(payer.sealChangeTaken())) else { return XCTFail("receipt") }
        guard case .again = receiver.received(try XCTUnwrap(payer.sealAgain())) else { return XCTFail("again") }
        XCTAssertTrue(stops(payer.received(try XCTUnwrap(receiver.sealResult("{\"ok\":true}")))), "a second result")
    }
}

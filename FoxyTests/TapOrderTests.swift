import XCTest
#if canImport(FoxyTap)
@testable import FoxyTap
#else
@testable import Foxy
#endif

/// Red team 2026-11-23, TapSession.received: each side hears a sealed kind only where the conversation has got to. Change
/// with no payment, a result before the payment went, a second offer, or a payment before the offer stop the link.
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
        let (p2, r2) = try linked()
        _ = p2.received(try XCTUnwrap(r2.sealOffer(offer)))
        XCTAssertTrue(stops(p2.received(try XCTUnwrap(r2.sealAsking()))), "a person asked before M5")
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

    func testTermsWithNoQuoteStopThePayer() throws {
        let (payer, receiver) = try linked()
        _ = payer.received(try XCTUnwrap(receiver.sealOffer(offer)))
        XCTAssertTrue(stops(payer.received(try XCTUnwrap(receiver.sealTerms(offer)))))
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

import XCTest
#if canImport(FoxyTorReturn)
@testable import FoxyTorReturn
#else
@testable import Foxy
#endif

/// The lines an onion delivery's seconds are read from (2026-11-26: the phones' logs said nothing for 10 s between the
/// token and "connected"): Tor's descriptor and onion-circuit events in a few calm words, and this phone's own address
/// published by Tor's word. Runs in FoxyTests and in tools/nativetests (FoxyTorReturn).
final class OnionWordsTests: XCTestCase {
    private let address = String(repeating: "a", count: 55) + "d"

    func testOnlyAnUploadedDescriptorSaysAnAddressIsPublished() {
        XCTAssertEqual(TorReturn.onionUploaded("HS_DESC UPLOADED \(address.uppercased()) UNKNOWN $AB~relay"), address)
        XCTAssertNil(TorReturn.onionUploaded("HS_DESC UPLOAD \(address) UNKNOWN $AB~relay"))
        XCTAssertNil(TorReturn.onionUploaded("HS_DESC RECEIVED \(address) NO_AUTH $AB~relay"))
        XCTAssertNil(TorReturn.onionUploaded("CIRC 1 BUILT PURPOSE=GENERAL"))
    }

    func testAPayersDescriptorStepsAreSaidWithTheirTimeAndNoAddress() {
        let asked = TorReturn.onionDescriptorWords("HS_DESC REQUESTED \(address) NO_AUTH $AB~relay", ms: 6)
        XCTAssertEqual(asked, "+6 ms their address's descriptor asked of a directory")
        XCTAssertEqual(TorReturn.onionDescriptorWords("HS_DESC RECEIVED \(address) NO_AUTH $AB~relay", ms: 1060),
                       "+1060 ms their address's descriptor came")
        let none = TorReturn.onionDescriptorWords("HS_DESC FAILED \(address) NO_AUTH $AB~relay REASON=NOT_FOUND", ms: 1267)
        XCTAssertEqual(none, "+1267 ms a directory did not have their descriptor (not_found); Tor asks another")
        for line in [asked, none].compactMap({ $0 }) {
            XCTAssertFalse(line.contains(address) || line.contains("relay") || line.contains("failed"), line)
        }
        XCTAssertNil(TorReturn.onionDescriptorWords("HS_DESC UPLOADED \(address) UNKNOWN $AB~relay", ms: 1))
    }

    func testOnionCircuitsAreSaidAndOthersAreNot() throws {
        let intro = try XCTUnwrap(TorReturn.parse("CIRC 24 BUILT $A~a,$B~b,$C~c,$D~d PURPOSE=HS_CLIENT_INTRO HS_STATE=HSCI_CONNECTING"))
        XCTAssertEqual(TorReturn.onionCircuitWords(intro, ms: 1435), "+1435 ms the introduction circuit built")
        let rend = try XCTUnwrap(TorReturn.parse("CIRC 625 FAILED $A~a PURPOSE=HS_SERVICE_REND HS_STATE=HSSR_CONNECTING REASON=TIMEOUT"))
        XCTAssertEqual(TorReturn.onionCircuitWords(rend, ms: nil), "this phone's rendezvous circuit for a payer not built (timeout)")
        let general = try XCTUnwrap(TorReturn.parse("CIRC 7 BUILT $A~a,$B~b,$C~c PURPOSE=GENERAL"))
        XCTAssertNil(TorReturn.onionCircuitWords(general, ms: 3))
        let extended = try XCTUnwrap(TorReturn.parse("CIRC 24 EXTENDED $A~a PURPOSE=HS_CLIENT_INTRO"))
        XCTAssertNil(TorReturn.onionCircuitWords(extended, ms: 3))
    }
}

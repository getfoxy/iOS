import XCTest
#if canImport(FoxyTorReturn)
@testable import FoxyTorReturn
#else
@testable import Foxy
#endif

/// Build 4, connections that drop: the onion addresses' ledger (REL-CONN-31). Runs in tools/nativetests, where
/// Foxy/Tor/OnionLedger.swift is in the module FoxyTorReturn (no Tor), and in FoxyTests.
final class B4ConnTorTests: XCTestCase {
    private let s1 = String(repeating: "a", count: 55) + "d"
    private let s2 = String(repeating: "b", count: 55) + "d"
    private let s3 = String(repeating: "c", count: 55) + "d"

    /// An end that did not reach Tor (no link, or no answer) is sent again on the next link.
    func testAnEndNotTakenIsSentAgain() {
        var l = OnionLedger()
        l.addAsked()
        l.addAnswered(s1)
        l.ending(s1)
        l.endNotTaken(s1)
        XCTAssertEqual(l.toEnd(detached: nil), [s1])
        l.ended(s1)
        XCTAssertEqual(l.toEnd(detached: nil), [])
    }

    /// Tor's list of detached addresses, held up against the ones held: any other is ended (a late ADD_ONION's, an end
    /// lost), the held ones never.
    func testAnAddressTorListsThatNobodyHoldsIsEnded() {
        var l = OnionLedger()
        l.addAsked()
        l.addAnswered(s1)
        XCTAssertEqual(l.toEnd(detached: [s1, s2]), [s2])
        XCTAssertEqual(l.toEnd(detached: [s1]), [])
    }

    /// Tor's list is asked for only while no address is being made (TorService.tidyOnions reads `adding` first); one
    /// whose answer came too late, or never, is ended.
    func testAnAddressWhoseAnswerNeverCameIsEnded() throws {
        var l = OnionLedger()
        l.addAsked()
        XCTAssertEqual(l.adding, 1)
        l.addAnswered(nil)
        XCTAssertEqual(l.adding, 0)
        XCTAssertEqual(l.toEnd(detached: [s3]), [s3], "an address whose answer came too late, or never")
        let tor = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Tor/TorService.swift"), encoding: .utf8)
        XCTAssertTrue(tor.contains("guard onions.adding == 0 else {"), "Tor's list is read while an address is being made")
    }

    /// An address still held is never waiting to be ended, and Tor started again forgets everything.
    func testAHeldAddressIsNeverPendingAndAForgetClearsAll() {
        var l = OnionLedger()
        l.addAsked()
        l.addAnswered(s1)
        l.endNotTaken(s1)
        XCTAssertEqual(l.toEnd(detached: nil), [], "an end for an address still held")
        l.ending(s1)
        l.endNotTaken(s1)
        l.forget()
        XCTAssertEqual(l.toEnd(detached: [s2]), [s2])
        XCTAssertTrue(l.active.isEmpty)
        XCTAssertTrue(l.pending.isEmpty)
    }

    /// Tor's answer read: one id per line after the key, anything that is not an id left out.
    func testTorsListIsRead() {
        XCTAssertEqual(OnionLedger.detachedIDs(["onions/detached=\n\(s1)\n\(s2)", "OK"]), [s1, s2])
        XCTAssertEqual(OnionLedger.detachedIDs(["onions/detached=", "OK"]), [])
        XCTAssertEqual(OnionLedger.detachedIDs(["onions/detached=\(s1)", "OK"]), [s1])
        XCTAssertEqual(OnionLedger.detachedIDs(["onions/detached=\nnot-an-id\n\(s3.uppercased())", "OK"]), [])
    }

    /// TorService keeps the ledger: every ADD_ONION and DEL_ONION goes through it, and a new link tidies (source read).
    func testTorServiceKeepsTheLedger() throws {
        let tor = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Tor/TorService.swift"), encoding: .utf8)
        XCTAssertTrue(tor.contains("onions.addAsked()"))
        XCTAssertTrue(tor.contains("guard let ctrl = controller else { onions.endNotTaken(serviceID); return }"),
                      "an end with no link is dropped")
        XCTAssertTrue(tor.contains("if c.isEmpty { onions.endNotTaken(serviceID) } else { onions.ended(serviceID) }"))
        XCTAssertTrue(tor.contains("observe(ctrl)\n                    // the onion addresses' ends that did not reach Tor on the last link, and any it still lists unheld\n                    tidyOnions(ctrl)"))
        XCTAssertTrue(tor.contains("lateFor: 60"), "a late ADD_ONION is listened for only twenty seconds")
        let inbox = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Network/OnionInbox.swift"), encoding: .utf8)
        // (closed while still opening; one already open is left as it is, review L2)
        XCTAssertTrue(inbox.contains("if !reported {\n                        report(nil)\n                        self.close()"), "a listener left waiting is not closed")
    }
}

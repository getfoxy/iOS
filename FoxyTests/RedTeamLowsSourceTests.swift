import XCTest

/// Build 3's LOW fixes from the red team of 2026-11-22 that live in the app's native code, where the code needs a phone, a card
/// or the app to run (CoreNFC, the bridge's inboxes). Read from the sources, as BackgroundCloseTests reads them; what each does
/// is said in the comment beside it in the source.
final class RedTeamLowsSourceTests: XCTestCase {
    private func source(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    private func body(_ src: String, _ signature: String) -> String {
        guard let start = src.range(of: signature) else { return "" }
        let rest = src[start.lowerBound...]
        guard let end = rest.range(of: "\n    }\n") else { return String(rest) }
        return String(rest[..<end.upperBound])
    }

    /// NOSTR-L1: a page that is gone leaves no Receive QR inbox and no till inbox listening.
    func testAPageThatIsGoneLeavesNoNostrOrTillInboxOpen() throws {
        let gone = body(try source("Foxy/Bridge/FoxyBridge.swift"), "    func pageGone() {")
        XCTAssertFalse(gone.isEmpty)
        XCTAssertTrue(gone.contains("nostrInbox?.close()") && gone.contains("nostrInbox = nil"), "the Receive QR's inbox closed")
        XCTAssertTrue(gone.contains("closeTillInboxes()"), "the till's inboxes closed")
    }

    /// NFC-M1: a sheet cancelled or timed out ends the card session, as `onGone` would have.
    func testACancelledSheetEndsTheCardSession() throws {
        let src = try source("Foxy/Bridge/FoxyBridge+Flashcard.swift")
        for signature in ["    func handleCardBegin(", "    func handleCardAgain("] {
            let b = body(src, signature)
            XCTAssertTrue(b.contains("if let link, self.cardLink === link { self.cardLink = nil; self.cardSelected = false; self.cardSessionEnded() }"),
                          "\(signature) ends the session where it lets go of the link")
        }
    }

    /// NFC-M4: a link iOS never says the end of stops counting as the sheet that is up.
    func testALinkIOSNeverEndsStopsCountingAsUp() throws {
        let src = try source("Foxy/Flashcard/CardLink.swift")
        let end = body(src, "    func end(error: String?, text: String?, reason: CardLinkError) {")
        XCTAssertTrue(end.contains("self.kept = nil") && end.contains("if Self.openLink === self { Self.openLink = nil }"))
    }

    /// NFC-M5: only the claim (SET_OWNER P1 = 0) marks a card as owned, not the c seal sent before it (P1 = 1).
    func testOnlyTheClaimMarksACardOwned() throws {
        let src = try source("Foxy/Bridge/NativeSeedBridge.swift")
        XCTAssertTrue(src.contains("case 0x43 where c[2] == 0x00:"))
        XCTAssertFalse(src.contains("        case 0x43:\n"))
    }

    /// NET-H4: "Continue without Tor?" names Orbot's Tor only when Orbot carries more than onions.
    func testOrbotIsNamedOnlyWhenItCarriesMoreThanOnions() throws {
        let src = try source("Foxy/Bridge/FoxyBridge.swift")
        XCTAssertTrue(src.contains("if case .bypass(_, let onionOnly) = orbot, !onionOnly, keyStored {"))
    }

    /// QR-L1: an animated code's part number past 32 bits is refused, not cut to 0.
    func testAnAnimatedCodesPartNumberIsNeverCutShort() throws {
        let src = try source("Foxy/Scanner/AnimatedQR.swift")
        XCTAssertTrue(src.contains("n <= UInt64(UInt32.max)") && src.contains("return (UInt32(n), count)"))
        XCTAssertFalse(src.contains("UInt32(truncatingIfNeeded: n)"))
        XCTAssertTrue(src.contains("frame.seqNum >= 1"))
    }

    /// NOSTR-L2: a subscription's name never falls back to one fixed value.
    func testASubscriptionNameHasNoFixedFallback() throws {
        let src = try source("Foxy/Nostr/NostrInbox.swift")
        XCTAssertFalse(src.contains("?? [0, 1, 2, 3]"))
        XCTAssertTrue(src.contains("UInt8.random(in: 0...255)"))
    }
}

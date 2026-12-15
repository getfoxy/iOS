import XCTest
@testable import Foxy

/// The neon audit's fixes of 2026-11-25 in files that need the whole app (the bridge, TapLink's radio delegate, TorService,
/// OrbotLink, the web view), read as source: each rule the module tests run (NeonCardOwnerTests, NeonCardTapTests,
/// NeonNostrTests, NeonDeliveryTests) is where the app uses it, in the order it must be. In tools/nativetests and FoxyTests alike.
final class NeonSourceTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    /// From `marker` to the end of the declaration it starts at `indent` (the first line back at that indent that closes it).
    private func body(_ marker: String, in text: String, indent: String = "    ") throws -> String {
        let start = try XCTUnwrap(text.range(of: marker), "no \(marker)")
        let end = text.range(of: "\n" + indent + "}\n", range: start.upperBound..<text.endIndex)?.upperBound ?? text.endIndex
        return String(text[start.lowerBound..<end])
    }

    private func order(_ text: String, _ first: String, before second: String, _ why: String) throws {
        let a = try XCTUnwrap(text.range(of: first), "no \(first)")
        let b = try XCTUnwrap(text.range(of: second), "no \(second)")
        XCTAssertLessThan(a.lowerBound, b.lowerBound, why)
    }

    // FOXY-HIGH-18
    func testCardSendChecksTheClaimAndThePinTriesBeforeSending() throws {
        let send = try body("func handleCardSend(", in: try source("Foxy/Bridge/FoxyBridge+Flashcard.swift"))
        try order(send, "CardOwner.claimSendable([UInt8](apdu), key: self.cardSeen.key, ours: self.cardOwnerKeys)",
                  before: "link.send(apdu)", "the claim's key is checked before the claim is sent")
        try order(send, "CardGate.pinCheckAllowed(apdu, wrong: self.cardWrongPins, pending: self.cardPinsPending)", before: "link.send(apdu)",
                  "the PIN tries, and those still out, are counted before a PIN check is sent")
        // R2: a PIN check counts as out from when it is sent until its answer, in the session it was sent in
        try order(send, "if pinCheck { self.cardPinsPending += 1 }", before: "link.send(apdu)", "counted out before it is sent")
        // review R3: lowered only by an answer; a lost check stays counted for the session
        XCTAssertTrue(send.contains("if pinCheck, answer != nil, self.cardSession == session { self.cardPinsPending = max(0, self.cardPinsPending - 1) }"))
        XCTAssertTrue(send.contains("if pinCheck, self.cardSession == session, CardGate.wrongPin(answer) { self.cardWrongPins += 1 }"))
        let began = try body("func cardSessionBegan()", in: try source("Foxy/Bridge/NativeSeedBridge.swift"))
        XCTAssertTrue(began.contains("cardWrongPins = 0") && began.contains("cardPinsPending = 0"), "each session counts its own")
    }

    // review of b32/ios-native R2: cardOwnerNeedsProof is in the action table, read only, on the main queue, and the page asks it
    func testTheNeedsProofActionIsReadOnlyAndAsked() throws {
        XCTAssertTrue(try source("Foxy/Bridge/FoxyBridge.swift").contains(#""cardOwnerNeedsProof": FoxyBridge.handleCardOwnerNeedsProof,"#))
        let handler = try body("func handleCardOwnerNeedsProof(", in: try source("Foxy/Bridge/FoxyBridge+Flashcard.swift"))
        XCTAssertTrue(handler.contains("CardOwner.needsProof(card: key, seen: self.cardSeen, pegs: CardPegs.stored())"))
        XCTAssertFalse(handler.contains("CardPegs.keep") || handler.contains("cardSeen ="), "it changes nothing")
        let page = try source("build/wallet/08a-flashcard.js")
        XCTAssertTrue(page.contains("return Promise.resolve(link.needsProof(card.key)).then(function (needs) {"))
    }

    // FOXY-HIGH-16
    func testTheBridgeKeepsTheRecordOnlyFromAProvedCardOrWhatItSigned() throws {
        let text = try source("Foxy/Bridge/NativeSeedBridge.swift")
        let saw = try body("func cardSaw(", in: text)
        let auth = try XCTUnwrap(saw.range(of: "case 0x15:"))
        let afterAuth = String(saw[auth.lowerBound...].prefix(800))
        for call in ["adoptRate(key)", "adoptFigures(key)", "adoptRecord(key)"] {
            XCTAssertTrue(afterAuth.contains(call), "a proved card's answers are kept once it proves its key: \(call)")
        }
        XCTAssertTrue(saw.contains("if let key = cardSeen.key { adoptRecord(key) }"), "and at its record, where it proved first")
        XCTAssertTrue(saw.contains("let value = signedRecord, let record = CardOwner.recordMint(value)"),
                      "a record this phone signed, taken, is the one kept")
        XCTAssertTrue(saw.contains("case 0x34:") && saw.contains("let signedLimit = cardSeen.limitSigned"))
        // R3: only a card that proved its key in the tap settles the record or the settings it took
        XCTAssertTrue(saw.contains("if let key = cardSeen.key, cardSeen.proved, let value = signedRecord"))
        XCTAssertTrue(saw.contains("if let key = cardSeen.key, cardSeen.proved, let value = signedLimit"))
        // R6: let go at the 9000 either way, proved or not
        try order(saw, "cardSeen.recordSigned = nil", before: "if let key = cardSeen.key, cardSeen.proved, let value = signedRecord", "cleared first")
        try order(saw, "cardSeen.limitSigned = nil", before: "if let key = cardSeen.key, cardSeen.proved, let value = signedLimit", "cleared first")
        let allows = try body("func cardOwnerAllows(", in: text)
        XCTAssertTrue(allows.contains("if request.label == .setCard { pegs = CardPegs.stored() ?? [] }"),
                      "a record unasked is held to the pegs")
        XCTAssertTrue(allows.contains("if request.label == .setCard { cardSeen.recordSigned = request.value }"))
        XCTAssertTrue(allows.contains("if request.label == .setLimit { cardSeen.limitSigned = request.value }"))
    }

    // FOXY-HIGH-21, REL-CONN-26, REL-CONN-27, REL-CONN-35
    func testTheReceiveInboxesWaitAndRetireAndAPostIsMaybeSentOnlyWhenItLeft() throws {
        let text = try source("Foxy/Bridge/FoxyBridge+Delivery.swift")
        let open = try body("private func openNostrInbox(", in: text)
        try order(open, "opening.waiters.add(done)", before: "nostrInbox?.close()",
                  "a second open while one is opening waits for it, and closes nothing")
        XCTAssertTrue(open.contains("waiters.forEach { $0(nprofile) }"))
        // B4-H04: an inbox whose relays are all in their wait is asked again and its key handed out, never closed here
        try order(open, "if let waiting = nostrInbox, waiting.waitsForARelay, let nprofile = waiting.nprofile {", before: "nostrInbox?.close()",
                  "an inbox waiting for a relay is reused before anything is closed")
        XCTAssertTrue(open.contains("waiting.routeCameBack()"))
        XCTAssertTrue(open.contains("guard ok, made.isOpen, let nprofile = made.nprofile else {"))
        let close = try body("func handleInboxClose(", in: text)
        XCTAssertTrue(close.contains("if let going = nostrInbox, hold > 0 {"), "the Nostr key is held as the onion is")
        XCTAssertTrue(close.contains("NostrRetiring.adding(going, to: retiringNostrInboxes)"), "bounded")
        let away = try body("func closeInboxForBackground()", in: text)
        XCTAssertTrue(away.contains("retiringNostrInboxes.forEach { $0.close() }"), "live retiring sockets closed when Foxy is put away")
        XCTAssertTrue(away.contains("closeRequestSavedInbox()"), "saved-request sockets closed when Foxy is put away while Keychain keys stay for 24h")
        let keep = try body("func handleReqKeyKeep(", in: text)
        XCTAssertTrue(keep.contains("RequestKeys.keep("), "shown Cashu code keys kept in Keychain for 24h")
        let reopen = try body("func handleReqInboxOpen(", in: text)
        XCTAssertTrue(reopen.contains("RequestKeys.live("), "saved request keys listened on again on return")
        let gone = try source("Foxy/Bridge/FoxyBridge.swift")
        XCTAssertTrue(gone.contains("retiringNostrInboxes.forEach { $0.close() }"), "and when the page is gone")
        XCTAssertTrue(gone.contains("closeRequestSavedInbox()"), "saved-request sockets closed when page is gone")
        let post = try body("private func postPayment(", in: text)
        XCTAssertTrue(post.contains("DeliveryRules.postMaybeSent(domain: ns.domain, code: ns.code, bodyBytesSent: sending.value?.countOfBytesSent ?? 0)"))
        XCTAssertTrue(post.contains("sending.value = task"))
    }

    // REL-CONN-38, REL-CONN-37
    func testTheTapLinkHearsASubscribeFailureAndOnlyItsOwnPhone() throws {
        let text = try source("Foxy/Bluetooth/TapLink.swift")
        let state = try body("func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor", in: text)
        try order(state, "if let error { retry(", before: "guard ch.isNotifying",
                  "a failed subscribe is not notifying: its error is heard first")
        XCTAssertTrue(state.contains("guard p === target"))
        let value = try body("func peripheral(_ p: CBPeripheral, didUpdateValueFor", in: text)
        XCTAssertTrue(value.contains("guard p === target, let s = service, ch.uuid == CBUUID(nsuuid: TapCrypto.outCharacteristic(for: s)),"),
                      "a piece from any other phone is not this payment's")
    }

    // REL-CONN-18
    func testANudgeAsksForACircuitAgain() throws {
        let nudge = try body("private static func nudge()", in: try source("Foxy/Tor/TorService.swift"))
        for line in ["circuitUp = false", "dirInfo = false", "armDeadline(extending: true)", "askForCircuit(gen)",
                     "askDirInfo(ctrl)"] {
            XCTAssertTrue(nudge.contains(line), line)
        }
    }

    // REL-CONN-20
    func testOrbotIsAskedAgainSoonWhenNoVPNIsUp() throws {
        let refresh = try body("static func refresh(", in: try source("Foxy/Network/OrbotLink.swift"))
        XCTAssertTrue(refresh.contains("if !vpnActive() {\n                        DispatchQueue.main.asyncAfter(deadline: .now() + quickProbe) { refresh() }"))
        XCTAssertTrue(try source("Foxy/Network/OrbotLink.swift").contains("static let quickProbe: TimeInterval = 2"))
    }

    // PERF-APP-16
    func testTheNetworkBlockIsLookedUpBeforeItIsCompiled() throws {
        let load = try body("private func load()", in: try source("Foxy/FoxyWebView.swift"))
        try order(load, "lookUpContentRuleList(forIdentifier: name)", before: "compileContentRuleList(forIdentifier: name",
                  "the list kept is looked up first")
        XCTAssertTrue(try source("Foxy/FoxyWebView.swift").contains("static let noNetworkRulesName = \"foxy-no-network-\" + SHA256.hash("),
                      "kept under a name that carries the rules' hash")
    }
}

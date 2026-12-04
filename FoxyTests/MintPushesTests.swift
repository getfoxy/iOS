import XCTest
#if canImport(FoxyNostr)
@testable import FoxyNostr
#else
@testable import Foxy
#endif

/// PERF-APP-06, before the switch (review of b4/pay, M3): the quote sockets (Foxy/Network/MintPushes.swift) with stand-in
/// sockets. An end of any kind is told to the page as CLOSED; a mint that floods frames is let go; the sockets are keyed
/// by mint and quote; at most four; each state once; the real socket is the relay sockets' kind on their session.
/// Runs in tools/nativetests, where MintPushes is in the module FoxyNostr (no socket opens), and in FoxyTests.
final class MintPushesTests: XCTestCase {
    final class Wire: NostrRelaySocket {
        var sent: [String] = []
        var reader: ((Swift.Result<String, Error>) -> Void)?
        var ended = false
        func sendText(_ text: String, _ done: @escaping (Error?) -> Void) { sent.append(text); done(nil) }
        func receiveText(_ done: @escaping (Swift.Result<String, Error>) -> Void) { reader = done }
        func end() { ended = true }
        func say(_ line: String) { let r = reader; reader = nil; r?(.success(line)) }
        func die() { let r = reader; reader = nil; r?(.failure(URLError(.networkConnectionLost))) }
        var subId: String? {
            guard let first = sent.first, let data = first.data(using: .utf8),
                  let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  let params = o["params"] as? [String: Any] else { return nil }
            return params["subId"] as? String
        }
        func note(_ quote: String, _ state: String) -> String {
            "{\"jsonrpc\":\"2.0\",\"method\":\"subscribe\",\"params\":{\"subId\":\"\(subId ?? "")\",\"payload\":{\"quote\":\"\(quote)\",\"state\":\"\(state)\"}}}"
        }
    }

    private func drain(_ seconds: TimeInterval = 0.05) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }

    private let mintA = URL(string: "wss://mint-a.example/v1/ws")!
    private let mintB = URL(string: "wss://mint-b.example/v1/ws")!

    /// A MintPushes with stand-in sockets, switched on for the test only, and a clock the test moves.
    private func pushes(longest: TimeInterval = 60, clock: @escaping () -> TimeInterval = { 0 }) -> (MintPushes, () -> [String: [Wire]]) {
        var wires: [String: [Wire]] = [:]
        let p = MintPushes(opener: { url, _ in
            let w = Wire()
            wires[url.absoluteString, default: []].append(w)
            return w
        }, allowed: { true }, longest: longest, now: clock)
        return (p, { wires })
    }

    private func opened(_ p: MintPushes, _ url: URL, _ quote: String, kind: MintPush.Kind = .mint,
                        said: @escaping (String) -> Void) -> Bool? {
        var ok: Bool?
        p.open(url: url, quote: quote, kind: kind, circuit: "c", said: said) { ok = $0 }
        drain()
        return ok
    }

    /// The switch, on and off: off, nothing is dialled at all; on, the shared one opens only over Tor (none here).
    func testOffNothingOpensAndOnWithNoTorNothingOpens() {
        XCTAssertTrue(MintPush.enabled, "instant pay is on")
        var dialled = 0
        let off = MintPushes(opener: { _, _ in dialled += 1; return Wire() }, allowed: { false })
        var ok: Bool?
        off.open(url: mintA, quote: "q1", circuit: "c", said: { _ in }) { ok = $0 }
        drain()
        XCTAssertEqual(ok, false, "off: refused")
        XCTAssertEqual(dialled, 0, "off: nothing dialled")
        XCTAssertEqual(off.count, 0)
        ok = nil
        MintPushes.shared.open(url: mintA, quote: "q1", circuit: "c", said: { _ in }) { ok = $0 }
        drain()
        XCTAssertEqual(ok, false, "on, with Tor not running: nothing opens (never clearnet)")
        XCTAssertEqual(MintPushes.shared.count, 0)
    }

    /// Fix 1: any end of the socket is told to the page, so it polls at its own pace again.
    func testEveryEndIsToldAsClosed() throws {
        let (p, wires) = pushes()
        var said: [String] = []
        XCTAssertEqual(opened(p, mintA, "q1") { said.append($0) }, true)
        let w = try XCTUnwrap(wires()[mintA.absoluteString]?.first)
        w.say(w.note("q1", "UNPAID"))
        drain()
        w.die()
        drain()
        XCTAssertEqual(said, ["UNPAID", "CLOSED"], "an error is an end")
        XCTAssertTrue(w.ended)
        XCTAssertEqual(p.count, 0)
    }

    func testTheFifteenMinutesEndIsToldAsClosed() throws {
        let (p, _) = pushes(longest: 0.1)
        var said: [String] = []
        XCTAssertEqual(opened(p, mintA, "q1") { said.append($0) }, true)
        drain(0.3)
        XCTAssertEqual(said, ["CLOSED"])
        XCTAssertEqual(p.count, 0)
    }

    func testThePagesOwnUnsubscribeTellsNothing() throws {
        let (p, wires) = pushes()
        var said: [String] = []
        XCTAssertEqual(opened(p, mintA, "q1") { said.append($0) }, true)
        p.close(url: mintA, quote: "q1")
        drain()
        XCTAssertEqual(said, [])
        XCTAssertEqual(wires()[mintA.absoluteString]?.first?.ended, true)
    }

    func testPaidIsToldThenTheSocketsEnd() throws {
        let (p, wires) = pushes()
        var said: [String] = []
        XCTAssertEqual(opened(p, mintA, "q1") { said.append($0) }, true)
        let w = try XCTUnwrap(wires()[mintA.absoluteString]?.first)
        w.say(w.note("q1", "PAID"))
        drain()
        XCTAssertEqual(said, ["PAID", "CLOSED"])
        XCTAssertTrue(w.ended)
    }

    /// Fix 3: more than four frames in a second and the socket goes; each state reaches the page once.
    func testAFloodOfFramesLetsTheSocketGo() throws {
        let (p, wires) = pushes()
        var said: [String] = []
        XCTAssertEqual(opened(p, mintA, "q1") { said.append($0) }, true)
        let w = try XCTUnwrap(wires()[mintA.absoluteString]?.first)
        for _ in 0..<MintPush.mostFramesASecond {
            w.say(w.note("q1", "UNPAID"))
            drain(0.01)
        }
        XCTAssertEqual(said, ["UNPAID"], "the same state is told once")
        XCTAssertFalse(w.ended, "four in a second is allowed")
        w.say(w.note("q1", "UNPAID"))
        drain()
        XCTAssertTrue(w.ended, "the fifth in the same second ends it")
        XCTAssertEqual(said, ["UNPAID", "CLOSED"])
    }

    func testFramesSpreadOverSecondsAreKept() throws {
        var t: TimeInterval = 0
        let (p, wires) = pushes(clock: { t })
        XCTAssertEqual(opened(p, mintA, "q1") { _ in }, true)
        let w = try XCTUnwrap(wires()[mintA.absoluteString]?.first)
        for _ in 0..<20 {
            t += 0.35
            w.say("{\"jsonrpc\":\"2.0\",\"result\":{\"status\":\"OK\"},\"id\":0}")
            drain(0.01)
        }
        XCTAssertFalse(w.ended, "about three a second never reaches the cap")
    }

    func testAFrameOver16KBEndsTheSocket() throws {
        let (p, wires) = pushes()
        var said: [String] = []
        XCTAssertEqual(opened(p, mintA, "q1") { said.append($0) }, true)
        let w = try XCTUnwrap(wires()[mintA.absoluteString]?.first)
        w.say(String(repeating: "x", count: MintPush.largestFrame + 1))
        drain()
        XCTAssertTrue(w.ended)
        XCTAssertEqual(said, ["CLOSED"])
    }

    /// Review of instant pay, fix 4: a socket that has sent more than `MintPush.mostFrames` frames in its life, however slowly,
    /// is let go and told CLOSED (the poll goes on).
    func testMoreThanTheFramesInAllEndsTheSocket() throws {
        var t: TimeInterval = 0
        let (p, wires) = pushes(clock: { t })
        var said: [String] = []
        XCTAssertEqual(opened(p, mintA, "q1") { said.append($0) }, true)
        let w = try XCTUnwrap(wires()[mintA.absoluteString]?.first)
        for _ in 0..<MintPush.mostFrames {
            t += 2
            w.say("{\"jsonrpc\":\"2.0\",\"result\":{\"status\":\"OK\"},\"id\":0}")
            drain(0.01)
        }
        XCTAssertFalse(w.ended, "32 in all, one each two seconds, is allowed")
        t += 2
        w.say("{\"jsonrpc\":\"2.0\",\"result\":{\"status\":\"OK\"},\"id\":0}")
        drain()
        XCTAssertTrue(w.ended, "the 33rd ends it")
        XCTAssertEqual(said, ["CLOSED"])
        XCTAssertEqual(p.count, 0)
        XCTAssertEqual(p.clocks, 0)
        XCTAssertEqual(MintPush.mostFrames, 32)
        XCTAssertEqual(MintPush.mostBytes, 64 * 1024)
    }

    /// Review of instant pay, fix 4: and more than `MintPush.mostBytes` in all, in frames each under 16 KB.
    func testMoreThanTheBytesInAllEndsTheSocket() throws {
        var t: TimeInterval = 0
        let (p, wires) = pushes(clock: { t })
        var said: [String] = []
        XCTAssertEqual(opened(p, mintA, "q1") { said.append($0) }, true)
        let w = try XCTUnwrap(wires()[mintA.absoluteString]?.first)
        let big = String(repeating: "x", count: 15 * 1024)
        for _ in 0..<4 {
            t += 2
            w.say(big)
            drain(0.01)
        }
        XCTAssertFalse(w.ended, "60 KB in all is allowed")
        t += 2
        w.say(big)
        drain()
        XCTAssertTrue(w.ended, "75 KB in all ends it")
        XCTAssertEqual(said, ["CLOSED"])
    }

    /// Review of instant pay, fix 2: the page gone (its process ended, or it is loaded again) ends every socket, told
    /// nothing, with every clock; and every way the page goes reaches it (`FoxyBridge.pageGone`).
    func testThePageGoneEndsEverySocketSilently() throws {
        let (p, wires) = pushes()
        var said: [String] = []
        for i in 0..<MintPush.mostOpen { XCTAssertEqual(opened(p, mintA, "q\(i)") { said.append($0) }, true) }
        XCTAssertEqual(p.count, MintPush.mostOpen)
        p.endAllSilently()
        drain()
        XCTAssertEqual(p.count, 0, "the four places are free for the new page")
        XCTAssertEqual(p.clocks, 0)
        XCTAssertEqual(said, [], "told nothing: the page that opened them is gone")
        XCTAssertTrue(wires().values.flatMap { $0 }.allSatisfy { $0.ended })
        XCTAssertEqual(opened(p, mintA, "new") { _ in }, true, "the new page's invoice gets a socket")
        let bridge = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge.swift"), encoding: .utf8)
        let gone = try XCTUnwrap(bridge.range(of: "    func pageGone() {"))
        let body = bridge[gone.upperBound...]
        let end = try XCTUnwrap(body.range(of: "\n    }\n"))
        XCTAssertTrue(body[..<end.lowerBound].contains("MintPushes.shared.endAllSilently()"), "pageGone ends the sockets")
        let host = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/FoxyWebView.swift"), encoding: .utf8)
        let died = try XCTUnwrap(host.range(of: "func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {"))
        XCTAssertTrue(host[died.upperBound...].prefix(400).contains("bridge.pageGone()"), "the page's process ending reaches pageGone")
        let reload = try XCTUnwrap(host.range(of: "private func reloadFromFile() {"))
        XCTAssertTrue(host[reload.upperBound...].prefix(600).contains("self.bridge.pageGone()"), "the page loaded again reaches pageGone")
    }

    /// Fix 4: the same quote id at two mints is two sockets; one's end, or the page letting one go, leaves the other.
    func testSocketsAreKeyedByMintAndQuote() throws {
        let (p, wires) = pushes()
        var saidA: [String] = [], saidB: [String] = []
        XCTAssertEqual(opened(p, mintA, "same") { saidA.append($0) }, true)
        XCTAssertEqual(opened(p, mintB, "same") { saidB.append($0) }, true)
        XCTAssertEqual(p.count, 2, "the second mint's socket did not replace the first's")
        let a = try XCTUnwrap(wires()[mintA.absoluteString]?.first)
        let b = try XCTUnwrap(wires()[mintB.absoluteString]?.first)
        XCTAssertFalse(a.ended)
        b.say(b.note("same", "PAID"))
        drain()
        XCTAssertEqual(saidA, [], "mint B's word reaches only mint B's watch")
        XCTAssertEqual(saidB, ["PAID", "CLOSED"])
        XCTAssertFalse(a.ended)
        XCTAssertEqual(opened(p, mintB, "same") { _ in }, true)
        p.close(url: mintB, quote: "same")
        drain()
        XCTAssertFalse(a.ended, "letting mint B's go leaves mint A's")
        XCTAssertEqual(MintPushes.key(URL(string: "wss://MINT-A.example/v1/ws")!, "q"), MintPushes.key(mintA, "q"))
        XCTAssertNotEqual(MintPushes.key(mintA, "q"), MintPushes.key(mintB, "q"))
    }

    func testANewSocketForTheSameMintAndQuoteReplacesTheOldSilently() throws {
        let (p, wires) = pushes()
        var said: [String] = []
        XCTAssertEqual(opened(p, mintA, "q1") { said.append($0) }, true)
        XCTAssertEqual(opened(p, mintA, "q1") { said.append($0) }, true)
        XCTAssertEqual(p.count, 1)
        XCTAssertEqual(wires()[mintA.absoluteString]?.first?.ended, true)
        XCTAssertEqual(said, [], "the old one's end is not the new one's")
    }

    func testAtMostFourOpen() {
        let (p, _) = pushes()
        for i in 0..<MintPush.mostOpen { XCTAssertEqual(opened(p, mintA, "q\(i)") { _ in }, true) }
        XCTAssertEqual(opened(p, mintA, "q9") { _ in }, false)
        XCTAssertEqual(p.count, MintPush.mostOpen)
    }

    func testAnotherQuotesStateIsNotTold() throws {
        let (p, wires) = pushes()
        var said: [String] = []
        XCTAssertEqual(opened(p, mintA, "q1") { said.append($0) }, true)
        let w = try XCTUnwrap(wires()[mintA.absoluteString]?.first)
        w.say(w.note("q2", "PAID"))
        drain()
        XCTAssertEqual(said, [])
        XCTAssertFalse(w.ended)
    }

    /// Instant pay: the mint refusing the subscribe (a JSON-RPC error) ends the socket, told as CLOSED.
    func testARefusedSubscribeEndsTheSocket() throws {
        let (p, wires) = pushes()
        var said: [String] = []
        XCTAssertEqual(opened(p, mintA, "q1") { said.append($0) }, true)
        let w = try XCTUnwrap(wires()[mintA.absoluteString]?.first)
        w.say("{\"jsonrpc\":\"2.0\",\"error\":{\"code\":-32601,\"message\":\"unknown kind\"},\"id\":0}")
        drain()
        XCTAssertTrue(w.ended)
        XCTAssertEqual(said, ["CLOSED"])
        XCTAssertEqual(p.count, 0)
        XCTAssertFalse(MintPush.refused("{\"jsonrpc\":\"2.0\",\"result\":{\"status\":\"OK\"},\"id\":0}"))
        XCTAssertFalse(MintPush.refused("not json"))
        // outside review of Build 31, L10: an answer with "error": null is no refusal, and the socket is kept
        XCTAssertFalse(MintPush.refused("{\"jsonrpc\":\"2.0\",\"result\":{\"status\":\"OK\"},\"error\":null,\"id\":0}"))
        XCTAssertTrue(MintPush.refused("{\"jsonrpc\":\"2.0\",\"error\":\"no\",\"id\":0}"))
    }

    /// Instant pay: a socket that stays quiet is kept (its watch polls beside it at its own pace), with its one clock.
    func testAQuietSocketIsKeptWithOneClock() throws {
        let (p, wires) = pushes()
        var said: [String] = []
        XCTAssertEqual(opened(p, mintA, "q1") { said.append($0) }, true)
        let w = try XCTUnwrap(wires()[mintA.absoluteString]?.first)
        w.say("{\"jsonrpc\":\"2.0\",\"result\":{\"status\":\"OK\"},\"id\":0}")
        drain(0.2)
        XCTAssertFalse(w.ended)
        XCTAssertEqual(said, [])
        XCTAssertEqual(p.clocks, 1)
    }

    /// Instant pay (nothing left running): Foxy put away or locked ends every socket, each told as CLOSED, and every clock.
    func testPutAwayEndsEverySocketAndClock() throws {
        let (p, wires) = pushes()
        var said: [String] = []
        XCTAssertEqual(opened(p, mintA, "q1") { said.append("a:" + $0) }, true)
        XCTAssertEqual(opened(p, mintB, "q2") { said.append("b:" + $0) }, true)
        XCTAssertEqual(p.count, 2)
        XCTAssertEqual(p.clocks, 2)
        p.endAll()
        drain()
        XCTAssertEqual(p.count, 0)
        XCTAssertEqual(p.clocks, 0)
        XCTAssertEqual(Set(said), ["a:CLOSED", "b:CLOSED"])
        XCTAssertTrue(wires().values.flatMap { $0 }.allSatisfy { $0.ended })
        let host = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/FoxyWebView.swift"), encoding: .utf8)
        let away = try XCTUnwrap(host.range(of: "@objc private func appEnteredBackground()"))
        let body = host[away.upperBound...].prefix(4000)
        XCTAssertTrue(body.contains("MintPushes.shared.endAll()"), "the put-away (and the lock) ends them")
    }

    /// The instant-pay review, note 7: Tor's new circuits (NEWNYM taken) end every quote socket, each told CLOSED, so none
    /// stays on a circuit Tor has retired while the polls move on; the page opens it again on a new circuit by its rule.
    func testNewCircuitsEndEverySocket() throws {
        let tor = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Tor/TorService.swift"), encoding: .utf8)
        let newnym = try XCTUnwrap(tor.range(of: #"control(ctrl, "SIGNAL", ["NEWNYM"]"#))
        let body = tor[newnym.upperBound...].prefix(1200)
        XCTAssertTrue(body.contains("if c.first == 250 { MintPushes.shared.endAll() }"), String(body))
    }

    /// Instant pay (nothing left running): every way a socket ends cancels its clocks and ends the socket (its keepalive with it).
    func testEveryEndLeavesNothingArmed() throws {
        for how in ["paid", "error", "page", "replaced", "flood"] {
            let (p, wires) = pushes()
            XCTAssertEqual(opened(p, mintA, "q1") { _ in }, true)
            let w = try XCTUnwrap(wires()[mintA.absoluteString]?.first)
            switch how {
            case "paid": w.say(w.note("q1", "PAID"))
            case "error": w.die()
            case "page": p.close(url: mintA, quote: "q1")
            case "replaced": XCTAssertEqual(opened(p, mintA, "q1") { _ in }, true); p.close(quote: "q1")
            default: for _ in 0...MintPush.mostFramesASecond { w.say(w.note("q1", "UNPAID")); drain(0.005) }
            }
            drain()
            XCTAssertEqual(p.count, 0, how)
            XCTAssertEqual(p.clocks, 0, how)
            XCTAssertTrue(wires()[mintA.absoluteString]?.allSatisfy { $0.ended } ?? false, how)
        }
    }

    /// Fix 5: the real socket is Tor's or nothing, on the relay sockets' session, with their keepalive.
    func testTheRealSocketIsTheRelaySocketsKind() throws {
        let src = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Network/MintPushes.swift"), encoding: .utf8)
        XCTAssertTrue(src.contains("Route.startSocket(url, circuit: circuit)"))
        XCTAssertTrue(src.contains("URLSessionRelaySocket(task: socket.task, session: socket.session)"))
        XCTAssertTrue(src.contains("socket.task.maximumMessageSize = MintPush.largestFrame"))
        let route = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Network/Route.swift"), encoding: .utf8)
        XCTAssertTrue(route.contains("let session = TorService.webSocketSession(circuit: circuit)"),
                      "Route.startSocket takes REL-CONN-01's session")
        let bridge = try String(contentsOf: repoRoot().appendingPathComponent("Foxy/Bridge/FoxyBridge+MintPush.swift"), encoding: .utf8)
        XCTAssertFalse(bridge.contains("Route.startSocket("), "the bridge opens nothing itself")
        XCTAssertTrue(bridge.contains("guard MintPush.enabled else"))
    }

    /// Build 30, melt push: a held melt's socket subscribes to `bolt11_melt_quote`, tells PENDING and stays open through
    /// it, and tells PAID (or UNPAID) then ends, told CLOSED, as a mint quote's socket does after PAID.
    func testAMeltSocketWaitsThroughPendingAndEndsOnItsLastWord() throws {
        for last in ["PAID", "UNPAID"] {
            let (p, wires) = pushes()
            var said: [String] = []
            XCTAssertEqual(opened(p, mintA, "m1", kind: .melt) { said.append($0) }, true)
            let w = try XCTUnwrap(wires()[mintA.absoluteString]?.last)
            XCTAssertTrue(w.sent.first?.contains("\"bolt11_melt_quote\"") == true, w.sent.first ?? "")
            w.say(w.note("m1", "PENDING"))
            drain()
            XCTAssertEqual(said, ["PENDING"])
            XCTAssertFalse(w.ended, "PENDING is what a held melt waits through")
            XCTAssertEqual(p.clocks, 1)
            w.say(w.note("m1", "ISSUED"))
            drain()
            XCTAssertEqual(said, ["PENDING"], "a mint quote's state is not a melt's")
            w.say(w.note("m1", last))
            drain()
            XCTAssertEqual(said, ["PENDING", last, "CLOSED"])
            XCTAssertTrue(w.ended)
            XCTAssertEqual(p.count, 0)
            XCTAssertEqual(p.clocks, 0)
        }
    }

    /// A melt's socket is keyed apart from a mint quote's: the same id is two sockets, and a page letting the mint quote go
    /// (by mint, or by quote alone) leaves the melt's. At most one melt socket is open, so the four places stay the
    /// receive screen's.
    func testAMeltSocketIsKeyedApartAndOneAtATime() throws {
        let (p, wires) = pushes()
        var saidMelt: [String] = []
        XCTAssertEqual(opened(p, mintA, "same", kind: .melt) { saidMelt.append($0) }, true)
        XCTAssertEqual(opened(p, mintA, "same") { _ in }, true)
        XCTAssertEqual(p.count, 2)
        XCTAssertNotEqual(MintPushes.key(mintA, "same", kind: .melt), MintPushes.key(mintA, "same"))
        p.close(url: mintA, quote: "same")
        p.close(quote: "same")
        drain()
        XCTAssertEqual(p.count, 1, "the melt's socket is left")
        let melt = try XCTUnwrap(wires()[mintA.absoluteString]?.first)
        XCTAssertFalse(melt.ended)
        XCTAssertEqual(opened(p, mintB, "other", kind: .melt) { _ in }, false, "one melt socket at a time")
        XCTAssertEqual(opened(p, mintB, "q2") { _ in }, true, "a mint quote's still opens")
        p.close(url: mintA, quote: "same", kind: .melt)
        drain()
        XCTAssertTrue(melt.ended)
        XCTAssertEqual(saidMelt, [], "the page's own unsubscribe tells nothing")
        XCTAssertEqual(opened(p, mintB, "other", kind: .melt) { _ in }, true, "the place is free again")
    }

    #if !canImport(FoxyNostr)
    /// The bridge reads the page's `kind`: none or "mint" is a mint quote (every page before build 30), "melt" a melt
    /// quote, anything else refused. (FoxyTests only: tools/nativetests has no bridge.)
    func testTheBridgeReadsTheKind() {
        XCTAssertEqual(FoxyBridge.pushKind(nil), .mint)
        XCTAssertEqual(FoxyBridge.pushKind("mint"), .mint)
        XCTAssertEqual(FoxyBridge.pushKind("melt"), .melt)
        XCTAssertNil(FoxyBridge.pushKind("bolt11_melt_quote"))
        XCTAssertNil(FoxyBridge.pushKind(1))
    }
    #endif
}

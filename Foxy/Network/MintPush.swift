import Foundation

/// A mint quote's state pushed by its mint over NUT-17's websocket, read by the phone for the page (PERF-APP-06).
///
/// ON (`enabled`), with the page's own `MINT_PUSH` (instant pay, build 4): one commit turns both, so one revert turns both
/// off. The socket is on the relay sockets' own session and keepalive (REL-CONN-01/02, `MintPushes`), keyed by mint and
/// quote, capped in frames a second, and its end is told to the page, whose poll keeps its own pace beside it
/// (tests/instant-paid.js). Off, the bridge refuses `mintQuoteSubscribe` before anything opens, and the page does not ask.
///
/// What this file holds is the socket's words, with no socket in it: the one request it sends, what of the mint's answers
/// it reads, and the limits. What the socket says is only ever a reason for the page to ask the mint now, over HTTP
/// (`watch`'s `pushed`); nothing is claimed on its word.
enum MintPush {
    /// The switch, on with the page's `MINT_PUSH` (DEVICE-TESTS J2 step 3 checks it on a phone over Tor).
    static let enabled = true
    /// The largest frame read from a mint; anything larger ends the socket.
    static let largestFrame = 16 * 1024
    /// The most quote sockets open at once.
    static let mostOpen = 4
    /// How long one is kept at most: a quote's life on the receive screen.
    static let longest: TimeInterval = 15 * 60
    /// The most frames a mint may send on one socket in any one second; one more and the socket is let go. A quote's
    /// socket hears the subscribe's answer and a state or two: more is a mint making the phone call into the page.
    static let mostFramesASecond = 4
    /// The most frames one socket may send in its whole life, and the most bytes: an honest mint sends the subscribe's
    /// answer and two or three small states a quote. More, and the socket is let go (told CLOSED; the poll goes on), so a
    /// mint cannot keep four frames a second of 16 KB coming for fifteen minutes (about 57 MB a socket over Tor).
    static let mostFrames = 32
    static let mostBytes = 64 * 1024

    /// What a socket follows (NUT-17's kinds): a mint quote (an invoice being paid to this phone), or a melt quote (a
    /// payment this phone made that the mint answered PENDING, build 30). A melt's socket is a nudge in the same way: what
    /// it says only starts the page's sweep, which asks the mint over HTTP (`checkMeltQuoteBolt11`) and settles on that
    /// answer alone; nothing is settled, and no melt is sent again, on the socket's word.
    enum Kind: String {
        case mint, melt
        /// NUT-17's name for it.
        var nut17: String { self == .mint ? "bolt11_mint_quote" : "bolt11_melt_quote" }
        /// The states read from it: NUT-04's for a mint quote, NUT-05's for a melt quote.
        var states: Set<String> { self == .mint ? ["UNPAID", "PAID", "ISSUED"] : ["UNPAID", "PENDING", "PAID"] }
        /// The state it waits through; any other is its last, and the socket ends once it is told.
        var waiting: String { self == .mint ? "UNPAID" : "PENDING" }
    }
    /// The most melt sockets open at once, out of `mostOpen`: a held melt is rare, and the four places are the receive
    /// screen's first.
    static let mostMeltOpen = 1
    /// How long a melt's socket is kept at most: the pending screen sweeps at 30 s and 150 s and every resume sweeps, so a
    /// payment still routing after five minutes is left to those.
    static let longestMelt: TimeInterval = 5 * 60

    /// The socket's address for a mint's https address: wss, the same host and port, its path and `/v1/ws`. Nil for any
    /// other scheme, a user or password in it, a query or a fragment.
    static func socketURL(mint: String) -> URL? {
        guard var c = URLComponents(string: mint), c.scheme?.lowercased() == "https", let host = c.host, !host.isEmpty,
              c.user == nil, c.password == nil, c.query == nil, c.fragment == nil else { return nil }
        c.scheme = "wss"
        var path = c.path
        while path.hasSuffix("/") { path.removeLast() }
        c.path = path + "/v1/ws"
        return c.url
    }

    /// A quote id the page may name: what mints make (letters, digits, `-` and `_`), 1 to 128 of them.
    static func quoteOK(_ quote: String) -> Bool {
        !quote.isEmpty && quote.count <= 128 && quote.unicodeScalars.allSatisfy {
            ("a"..."z").contains($0) || ("A"..."Z").contains($0) || ("0"..."9").contains($0) || $0 == "-" || $0 == "_"
        }
    }

    /// NUT-17's subscribe for one bolt11 mint quote (or melt quote, `kind`), as JSON text.
    static func subscribe(quote: String, subId: String, kind: Kind = .mint) -> String? {
        guard quoteOK(quote) else { return nil }
        let request: [String: Any] = [
            "jsonrpc": "2.0", "id": 0, "method": "subscribe",
            "params": ["kind": kind.nut17, "subId": subId, "filters": [quote]],
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: request, options: [.sortedKeys]) else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    /// Whether a frame is the mint refusing: a JSON-RPC answer with an `error` (the subscribe refused, a kind it does not
    /// know, too many subscriptions). The socket is then of no use and is let go.
    static func refused(_ frame: String) -> Bool {
        guard frame.utf8.count <= largestFrame, let data = frame.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return false }
        // ("error": null is a JSON-RPC answer with no error: not a refusal, outside review of Build 31, L10)
        guard let error = o["error"], !(error is NSNull) else { return false }
        return o["method"] == nil
    }

    /// The state a frame from the mint says for `quote` on `subId`: a NUT-17 notification for that subscription whose
    /// payload is that quote, with a state of UNPAID, PAID or ISSUED (a melt quote's: UNPAID, PENDING or PAID). Nil for
    /// anything else (an answer to the subscribe, an error, another quote, a frame too large, another kind's state).
    static func state(in frame: String, subId: String, quote: String, kind: Kind = .mint) -> String? {
        guard frame.utf8.count <= largestFrame, let data = frame.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              (o["jsonrpc"] as? String) == "2.0", (o["method"] as? String) == "subscribe",
              let params = o["params"] as? [String: Any], (params["subId"] as? String) == subId,
              let payload = params["payload"] as? [String: Any], (payload["quote"] as? String) == quote,
              let state = payload["state"] as? String, kind.states.contains(state) else { return nil }
        return state
    }
}

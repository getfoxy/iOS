import Foundation

/// `mintQuoteSubscribe` and `mintQuoteUnsubscribe` (PERF-APP-06): a mint quote's state pushed by its mint over NUT-17,
/// on a websocket over Tor alone, on the quote's own circuit, and told to the page (`FoxyWallet._quotePushed(quote, state,
/// mint)`), which only asks the mint now; `CLOSED` when the socket ends. Refused while `MintPush.enabled` is off, before
/// anything opens. The sockets themselves, on the relay sockets' session and keepalive, are `MintPushes`.
extension FoxyBridge {
    func handleMintQuoteSubscribe(id: String, body: [String: Any]) {
        guard MintPush.enabled else {
            resolve(id: id, text: nil, error: "Foxy does not open a mint's socket yet.")
            return
        }
        // Tor, or the open connection if the person chose it, or refused; the socket itself goes over Tor alone (`MintPushes.overTor`)
        guard Route.available else {
            resolve(id: id, text: nil, error: Route.refusal)
            return
        }
        guard let mint = body["url"] as? String, let url = MintPush.socketURL(mint: mint),
              let quote = body["quote"] as? String, MintPush.quoteOK(quote),
              let host = url.host, HostApprovals.mayHoldMintSocket(host) else {
            resolve(id: id, text: nil, error: "That is not a quote of a mint Foxy uses.")
            return
        }
        // a mint quote (the default), or a melt quote the mint answered PENDING (`kind: "melt"`, told to `_meltPushed`)
        guard let kind = Self.pushKind(body["kind"]) else {
            resolve(id: id, text: nil, error: "That is not a quote of a mint Foxy uses.")
            return
        }
        let circuit = MintCircuit.label(body["circuit"])
        let told = kind == .melt ? "_meltPushed" : "_quotePushed"
        MintPushes.shared.open(url: url, quote: quote, kind: kind, circuit: circuit) { [weak self] state in
            self?.evaluate("window.FoxyWallet && window.FoxyWallet.\(told)(\(Self.literalStatic(quote)), \(Self.literalStatic(state)), \(Self.literalStatic(mint)))")
        } done: { [weak self] opened in
            self?.resolve(id: id, text: opened ? "ok" : nil, error: opened ? nil : "The mint's socket could not be opened.")
        }
    }

    func handleMintQuoteUnsubscribe(id: String, body: [String: Any]) {
        // by mint and quote; a page that names no mint lets every socket for the quote go
        if let quote = body["quote"] as? String, let kind = Self.pushKind(body["kind"]) {
            if let mint = body["url"] as? String, let url = MintPush.socketURL(mint: mint) {
                MintPushes.shared.close(url: url, quote: quote, kind: kind)
            } else if kind == .melt {
                // a melt's socket is let go by its mint only
            } else {
                MintPushes.shared.close(quote: quote)
            }
        }
        resolve(id: id, text: "ok", error: nil)
    }

    /// The kind a page names: none (every page before build 30) or "mint" is a mint quote, "melt" a melt quote; anything
    /// else is refused.
    static func pushKind(_ value: Any?) -> MintPush.Kind? {
        guard let value else { return .mint }
        guard let name = value as? String else { return nil }
        return MintPush.Kind(rawValue: name)
    }
}

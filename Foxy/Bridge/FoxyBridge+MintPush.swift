import Foundation

/// `mintQuoteSubscribe` and `mintQuoteUnsubscribe` (PERF-APP-06): a mint quote's state pushed by its mint over NUT-17,
/// on a websocket over Tor alone, on the quote's own circuit, and told to the page (`FoxyWallet._quotePushed`), which only
/// asks the mint now. Refused while `MintPush.enabled` is off, before anything opens: it stays off until the relay
/// sockets' keepalives (REL-CONN-01/02) are merged, and its socket then takes their session (`webSocketSession`).
extension FoxyBridge {
    func handleMintQuoteSubscribe(id: String, body: [String: Any]) {
        guard MintPush.enabled else {
            resolve(id: id, text: nil, error: "Foxy does not open a mint's socket yet.")
            return
        }
        // Tor, or the open connection if the person chose it, or refused; the socket itself goes over Tor alone (`Route.startSocket`)
        guard Route.available else {
            resolve(id: id, text: nil, error: Route.refusal)
            return
        }
        guard let mint = body["url"] as? String, let url = MintPush.socketURL(mint: mint),
              let quote = body["quote"] as? String, MintPush.quoteOK(quote),
              let host = url.host, HostApprovals.isApproved(host) else {
            resolve(id: id, text: nil, error: "That is not a quote of a mint Foxy uses.")
            return
        }
        let circuit = MintCircuit.label(body["circuit"])
        MintPushes.shared.open(url: url, quote: quote, circuit: circuit) { [weak self] state in
            self?.evaluate("window.FoxyWallet && window.FoxyWallet._quotePushed(\(Self.literalStatic(quote)), \(Self.literalStatic(state)))")
        } done: { [weak self] opened in
            self?.resolve(id: id, text: opened ? "ok" : nil, error: opened ? nil : "The mint's socket could not be opened.")
        }
    }

    func handleMintQuoteUnsubscribe(id: String, body: [String: Any]) {
        if let quote = body["quote"] as? String { MintPushes.shared.close(quote) }
        resolve(id: id, text: "ok", error: nil)
    }
}

/// The quote sockets open, by quote: at most `MintPush.mostOpen`, each for `MintPush.longest` at most. On main.
final class MintPushes {
    static let shared = MintPushes()
    private var open: [String: (task: URLSessionWebSocketTask, session: URLSession)] = [:]

    func open(url: URL, quote: String, circuit: String, said: @escaping (String) -> Void, done: @escaping (Bool) -> Void) {
        DispatchQueue.main.async {
            self.close(quote)
            guard MintPush.enabled, self.open.count < MintPush.mostOpen,
                  let socket = Route.startSocket(url, circuit: circuit) else { return done(false) }
            socket.task.maximumMessageSize = MintPush.largestFrame
            self.open[quote] = socket
            let subId = UUID().uuidString.lowercased()
            guard let request = MintPush.subscribe(quote: quote, subId: subId) else { self.close(quote); return done(false) }
            socket.task.send(.string(request)) { error in
                DispatchQueue.main.async { if error != nil { self.close(quote) } }
            }
            self.read(socket.task, quote: quote, subId: subId, said: said)
            DispatchQueue.main.asyncAfter(deadline: .now() + MintPush.longest) { [weak task = socket.task] in
                if let task, self.open[quote]?.task === task { self.close(quote) }
            }
            done(true)
        }
    }

    private func read(_ task: URLSessionWebSocketTask, quote: String, subId: String, said: @escaping (String) -> Void) {
        task.receive { result in
            DispatchQueue.main.async {
                guard self.open[quote]?.task === task else { return }
                guard case .success(.string(let text)) = result else { return self.close(quote) }
                if let state = MintPush.state(in: text, subId: subId, quote: quote) {
                    said(state)
                    if state != "UNPAID" { return self.close(quote) }
                }
                self.read(task, quote: quote, subId: subId, said: said)
            }
        }
    }

    func close(_ quote: String) {
        guard let socket = open.removeValue(forKey: quote) else { return }
        socket.task.cancel(with: .goingAway, reason: nil)
        socket.session.invalidateAndCancel()
    }
}

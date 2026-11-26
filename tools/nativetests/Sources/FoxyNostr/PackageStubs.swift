import Foundation

// Only in tools/nativetests: the app's own Route, MintCircuit and LogRedaction need the rest of the app (Tor, UIKit), so
// the module FoxyNostr gets stand-ins with the same names. Nothing here goes anywhere: no socket opens, as no test
// here may reach a network (a test hands NostrInbox its own sockets through `connect`).
enum Route {
    static let refusal = "Foxy is not connected to Tor."
    static func startSocket(_ url: URL, circuit: String) -> (task: URLSessionWebSocketTask, session: URLSession)? { nil }
    /// What is out on the route (Route.swift `out`, `hold`), counted as the app counts it.
    static var out: Int { traffic.value }
    private static let traffic = Locked(0)
    static func hold() -> () -> Void {
        traffic.exchange { $0 + 1 }
        let once = Locked(false)
        return {
            if once.exchange({ _ in true }) { return }
            traffic.exchange { max(0, $0 - 1) }
        }
    }
}

enum MintCircuit {
    static func label(_ value: Any?) -> String {
        (0..<16).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
    }
}

enum LogRedaction {
    static func host(_ name: String?) -> String { "a relay" }
}

/// The one thing of NUT13.swift the Nostr files use (Foxy/Keychain/NUT13.swift needs the rest of the Keychain folder).
enum NUT13 {
    static func wipe(_ bytes: inout [UInt8]) {
        bytes.withUnsafeMutableBytes { buffer in
            guard let base = buffer.baseAddress else { return }
            _ = memset_s(base, buffer.count, 0, buffer.count)
        }
    }
}

import Foundation

// Only in tools/nativetests: the app's own Route and MintCircuit need the rest of the app (Tor, UIKit), so the module
// FoxyOnion gets stand-ins with the same names. Without Tor (`canImport(Tor)` is false here) nothing reaches a network.
enum Route {
    static let refusal = "Foxy is not connected to Tor."
}

enum MintCircuit {
    static func label(_ value: Any?) -> String {
        (0..<16).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
    }
}

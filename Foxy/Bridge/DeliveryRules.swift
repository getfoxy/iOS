import Foundation

/// What the three payment deliveries (FoxyBridge+Delivery.swift) let the page send, apart from the bridge so the rules can be
/// tested on a Mac (tools/nativetests, module FoxyDeliveryRules; in the app it is part of Foxy).
///
/// Red team 2026-11-22 NET-H2: a script that ran in the page could hand what the page holds to an address of its own through
/// `httpsPost`, `onionPost` or `nostrSend`, and nothing native asked. HostApprovals is the one native answer to "a script ran in
/// the page", and it now guards `httpsPost` as it guards `mintRequest`: the first payment to a website Foxy has not contacted asks
/// in an alert iOS draws. `onionPost` and `nostrSend` are every payment between two Foxys, so an alert per peer or relay would be
/// a new screen on most first payments: they get no alert, and what they carry is held to a payment's shape and size instead.
enum DeliveryRules {
    /// The largest payment one Foxy's onion inbox takes (OnionInbox.largestPayment, 256 KiB). A sender never refuses what a
    /// receiver would take; the receiver's own rule (build/wallet/07-request-delivery.js, at most 500 proofs) puts a real payment
    /// far below it.
    static let onionLargest = 256 * 1024
    /// The most proofs one payment over an onion may carry: the receiver's own rule (07-request-delivery.js `proofs.length > 500`).
    static let onionMostProofs = 500
    /// The largest Nostr payment or message: half of NIP-44's longest message (NostrCrypto.longestMessage / 2), which is also
    /// the page's own ceiling for a wrap, filler included (build/wallet/08e-cashu-id.js `CID_SEND_MAX`).
    static let nostrLargest = 65535 / 2

    /// Why a body is not one payment to another Foxy's onion, or nil when it is one: a JSON object of at most `onionLargest`
    /// bytes whose `proofs` is a list of 1 to `onionMostProofs` proofs, each an object with a string `id`, `secret` and `C`
    /// (NUT-00), as the page makes it (20-helpers.js `serialiseBody(payment)`) and the receiver reads it.
    static func onionPaymentProblem(_ body: Data) -> String? {
        guard !body.isEmpty, body.count <= onionLargest else { return "That payment is too large to send." }
        guard let object = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
              let proofs = object["proofs"] as? [Any], !proofs.isEmpty, proofs.count <= onionMostProofs,
              proofs.allSatisfy({ proof in
                  guard let p = proof as? [String: Any] else { return false }
                  return p["id"] is String && p["secret"] is String && p["C"] is String
              }) else {
            return "That is not a payment Foxy will send."
        }
        return nil
    }

    /// Why a Nostr body is not sent, or nil: anything up to `nostrLargest` bytes (a Foxy ID message is not a payment, so no shape
    /// is asked of it here; the page's own readers hold each kind to its shape).
    static func nostrProblem(_ body: String) -> String? {
        body.isEmpty || body.utf8.count > nostrLargest ? "That payment is too large to send over Nostr." : nil
    }

    /// The words when the person did not allow the website, as `mintRequest` says them.
    static func notAllowed(_ host: String) -> String {
        "You did not allow Foxy to contact \(host)."
    }

    /// A payment to a website, asked about first where Foxy has not contacted it (HostApprovals, exactly as `mintRequest`):
    /// `send` runs at once for a host already approved, after an Allow for a new one, and never after a Don't Allow, which is
    /// `refuse` with `notAllowed`. `shown` is the host as the alert names it (HostApprovals.normal).
    static func askBeforePosting(host: String, shown: String, isApproved: (String) -> Bool,
                                 ask: (String, @escaping (Bool) -> Void) -> Void,
                                 send: @escaping () -> Void, refuse: @escaping (String) -> Void) {
        guard isApproved(host) else {
            ask(host) { allowed in
                if allowed { send() } else { refuse(notAllowed(shown)) }
            }
            return
        }
        send()
    }
}

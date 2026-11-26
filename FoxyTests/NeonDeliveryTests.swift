import XCTest
#if canImport(FoxyDeliveryRules)
@testable import FoxyDeliveryRules
#else
@testable import Foxy
#endif

/// REL-CONN-35, native part: an https payment post is "maybe sent" only where its bytes left the phone, and an empty or
/// unreadable answer after they did is "maybe sent" too. In tools/nativetests (module FoxyDeliveryRules) and FoxyTests.
final class NeonDeliveryTests: XCTestCase {
    func testAPostIsMaybeSentOnlyWhereItsBytesLeft() {
        let maybe: [Int] = [NSURLErrorTimedOut, NSURLErrorNetworkConnectionLost, NSURLErrorZeroByteResource, NSURLErrorCannotParseResponse]
        for code in maybe {
            XCTAssertTrue(DeliveryRules.postMaybeSent(domain: NSURLErrorDomain, code: code, bodyBytesSent: 120), "\(code)")
            XCTAssertFalse(DeliveryRules.postMaybeSent(domain: NSURLErrorDomain, code: code, bodyBytesSent: 0),
                           "\(code) before the body went reached nobody")
        }
        // failures that come before anything is sent
        for code in [NSURLErrorCannotConnectToHost, NSURLErrorCannotFindHost, NSURLErrorSecureConnectionFailed, NSURLErrorBadURL] {
            XCTAssertFalse(DeliveryRules.postMaybeSent(domain: NSURLErrorDomain, code: code, bodyBytesSent: 120), "\(code)")
        }
        XCTAssertFalse(DeliveryRules.postMaybeSent(domain: "other", code: NSURLErrorTimedOut, bodyBytesSent: 120))
    }
}

import XCTest
#if canImport(FoxyNameField)
@testable import FoxyNameField
#else
@testable import Foxy
#endif

/// REVIEW-b4-paste F1, F3: the paste control and NAME CARD's field are laid only with Foxy in front, and a refusal in a moment
/// it was not (Face ID's answer before Foxy is active again, the card's sheet, Control Center) is asked for again once it is
/// (FrontAgain, Foxy/Bridge/NameFieldRules.swift). A name of the test's own stands for UIApplication.didBecomeActiveNotification.
final class FrontAgainTests: XCTestCase {
    private let active = Notification.Name("FrontAgainTests.active")

    /// A Face ID unlock: the page asks while Foxy is inactive, is refused, and Foxy comes to the front: asked again, once.
    func testARefusalWhileInactiveIsAskedAgainOnceFoxyIsActive() {
        let center = NotificationCenter()
        var asked = 0
        let again = FrontAgain(center: center, name: active) { asked += 1 }
        again.hold()
        XCTAssertTrue(again.held)
        XCTAssertEqual(asked, 0, "nothing while Foxy is not in front")
        center.post(name: active, object: nil)
        XCTAssertEqual(asked, 1, "asked again as Foxy comes to the front")
        XCTAssertFalse(again.held)
        center.post(name: active, object: nil)
        XCTAssertEqual(asked, 1, "once: the next time Foxy comes to the front asks nothing")
        // refused twice before coming to the front: asked once
        again.hold(); again.hold()
        center.post(name: active, object: nil)
        XCTAssertEqual(asked, 2)
    }

    /// A stop, or the page gone, before Foxy is in front: nothing is asked.
    func testADropBeforeFoxyIsInFrontAsksNothing() {
        let center = NotificationCenter()
        var asked = 0
        let again = FrontAgain(center: center, name: active) { asked += 1 }
        again.hold()
        again.drop()
        center.post(name: active, object: nil)
        XCTAssertEqual(asked, 0)
        XCTAssertFalse(again.held)
    }
}

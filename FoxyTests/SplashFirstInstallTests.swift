import XCTest
#if canImport(FoxyTorReturn)
@testable import FoxyTorReturn
#else
@testable import Foxy
#endif

/// The first install's screen flashes (the keeper's handoff, item 5): the launch screen's own ground is black rather
/// than the system's white in Light Mode, the page sits on black, and the native splash's backstop is longer on a first
/// install than on every other launch, while a page that never signals still shows after it.
final class SplashFirstInstallTests: XCTestCase {

    private func text(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    func testBackstopIsLongerOnAFirstInstallAndStillBounded() {
        XCTAssertEqual(WebHostController.splashBackstop, 8)
        XCTAssertGreaterThan(WebHostController.splashBackstopFirstRun, WebHostController.splashBackstop)
        // bounded: a page that never signals is shown, in well under a minute
        XCTAssertLessThanOrEqual(WebHostController.splashBackstopFirstRun, 30)
    }

    func testTheBackstopIsChosenByFirstRun() throws {
        let src = try text("Foxy/FoxyWebView.swift")
        XCTAssertTrue(src.contains("CardTapDelivery.shared.firstRun ? Self.splashBackstopFirstRun : Self.splashBackstop"),
                      "the splash's backstop is picked by whether this is a first install")
        XCTAssertTrue(src.contains(".now() + splashWait"), "and that is the delay it waits")
    }

    func testTheLaunchScreenIsBlack() throws {
        let yml = try text("project.yml")
        XCTAssertTrue(yml.contains("INFOPLIST_KEY_UILaunchScreen_UIColorName: LaunchBlack"),
                      "the launch screen names a ground colour, or iOS uses white in Light Mode")
        let json = try text("Foxy/Assets.xcassets/LaunchBlack.colorset/Contents.json")
        for channel in ["red", "green", "blue"] {
            XCTAssertTrue(json.contains("\"\(channel)\" : \"0x00\""), "LaunchBlack's \(channel) is zero")
        }
        XCTAssertTrue(json.contains("\"alpha\" : \"1.000\""))
        let view = try text("Foxy/FoxyWebView.swift")
        XCTAssertTrue(view.contains(".background(Color.black.ignoresSafeArea())"), "the page's host is black behind it")
    }
}

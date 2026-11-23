import XCTest

/// LOCK-H2: what Foxy presents over the page is a native view above FOXY IS LOCKED once the cover comes off on the way
/// back, so going to the background closes it. Read from the sources, since the app's views cannot run here; what the
/// prompt queue does is PromptQueueTests (the app's own tests).
final class BackgroundCloseTests: XCTestCase {
    private func source(_ path: String) throws -> String {
        try String(contentsOf: repoRoot().appendingPathComponent(path), encoding: .utf8)
    }

    private func body(_ src: String, _ signature: String) -> String {
        guard let start = src.range(of: signature) else { return "" }
        let rest = src[start.lowerBound...]
        guard let end = rest.range(of: "\n    }\n") else { return String(rest) }
        return String(rest[..<end.upperBound])
    }

    func testGoingToTheBackgroundClosesWhatIsOverThePage() throws {
        let host = try source("Foxy/FoxyWebView.swift")
        XCTAssertTrue(body(host, "@objc private func appEnteredBackground()").contains("bridge.closeForBackground()"),
                      "the bridge is told Foxy is going to the background")
        let bridge = try source("Foxy/Bridge/FoxyBridge.swift")
        let close = body(bridge, "func closeForBackground()")
        XCTAssertFalse(close.isEmpty, "closeForBackground is there")
        XCTAssertTrue(close.contains("NativePrompts.shared.cancelAll()"), "every alert answered no")
        XCTAssertTrue(close.contains("scannerOpen?.cancelForBackground()"), "the full-screen scanner cancelled")
        XCTAssertTrue(close.contains("TextExport.remove(open.file)"), "the export's file deleted")
        XCTAssertTrue(close.contains("\"cancelled\""), "and the export answered cancelled")
        XCTAssertTrue(close.contains("UIActivityViewController"), "the share and export sheets closed")
        XCTAssertTrue(close.contains("live?.stop()"), "the live camera stopped")
        XCTAssertTrue(bridge.contains("scannerOpen = scanner"), "the scanner is known while it is up")
        XCTAssertTrue(bridge.contains("self.exportOpen = (id: id, file: file)"), "so is the export sheet")
        XCTAssertTrue(bridge.contains("guard self.exportOpen?.id == id else { return }"), "and the export is answered once")
        let prompts = try source("Foxy/Bridge/NativePrompts.swift")
        XCTAssertFalse(body(prompts, "func cancelAll()").isEmpty, "the prompt queue can answer every prompt no")
    }
}

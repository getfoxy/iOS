import XCTest
import WebKit
import LocalAuthentication
#if canImport(FoxyWebStore)
@testable import FoxyWebStore
@testable import Foxy
#else
@testable import Foxy
#endif

/// The seed's side of the store's launch end to end, as the app wires it (WebHostController.wireStoreSeed): the
/// real SeedStore writing and deleting the seed items on a keychain of the test's own (SeedStore.calls, so neither
/// the phone's nor a Mac's keychain is touched), the real note (StoreSeedTag's live keychain functions), and a real
/// launch on a file in a temporary folder with a real web view on the check page. Each road ends at the file's tag,
/// the note and what the next cold launch does. Runs in FoxyTests and in tools/nativetests.
final class StoreSeedWireTests: XCTestCase {

    private let wordsA = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
    private let wordsB = "legal winner thank year wave sausage worth useful legal winner thank yellow"
    private let wordsC = "letter advice cage absurd amount doctor acoustic avoid letter advice cage above"

    /// A keychain in memory behind SeedStore's own calls; a protected item's date can be kept back.
    private final class Memory {
        var items: [String: (data: Data, date: Date)] = [:]
        var clock = Date(timeIntervalSince1970: 3_000)
        var keepDatesBack = false
        func calls() -> SeedStore.Calls {
            func account(_ q: CFDictionary) -> String { ((q as NSDictionary)[kSecAttrAccount as String] as? String) ?? "" }
            return SeedStore.Calls(
                update: { q, change in
                    let k = account(q)
                    guard self.items[k] != nil, let d = (change as NSDictionary)[kSecValueData as String] as? Data else { return errSecItemNotFound }
                    self.clock += 1; self.items[k] = (d, self.clock); return errSecSuccess
                },
                add: { q in
                    let k = account(q)
                    guard self.items[k] == nil, let d = (q as NSDictionary)[kSecValueData as String] as? Data else { return errSecDuplicateItem }
                    self.clock += 1; self.items[k] = (d, self.clock); return errSecSuccess
                },
                delete: { q in self.items.removeValue(forKey: account(q)) == nil ? errSecItemNotFound : errSecSuccess },
                copy: { q, out in
                    let k = account(q)
                    guard let item = self.items[k] else { return errSecItemNotFound }
                    if ((q as NSDictionary)[kSecReturnData as String] as? Bool) == true { out?.pointee = item.data as CFData; return errSecSuccess }
                    if self.keepDatesBack && SeedStore.isSeedItem(k) { return errSecInteractionNotAllowed }
                    out?.pointee = [kSecAttrModificationDate as String: item.date] as CFDictionary
                    return errSecSuccess
                })
        }
        /// A build that keeps no note writes a seed item: its words, a new date, no hook.
        func olderBuildWrites(_ words: String, key: String = SeedStore.protectedKey) {
            clock += 1
            items[key] = (Data(words.utf8), clock)
        }
    }

    private var memory = Memory()
    private var savedCalls = SeedStore.systemCalls
    private var savedKeychain: StoreSeedTag.Keychain!
    private var temp: URL!
    private var defaults: UserDefaults!
    private var suite = ""

    override func setUpWithError() throws {
        memory = Memory()
        savedCalls = SeedStore.calls
        savedKeychain = StoreSeedTag.keychain
        SeedStore.calls = memory.calls()
        StoreSeedTag.keychain = .init(stamp: StoreSeedTag.liveStamp, read: StoreSeedTag.liveRead, write: StoreSeedTag.liveWrite)
        StoreSeedTag.forgetForTests()
        // WebHostController.wireStoreSeed, line for line (it is the app's, which a Mac cannot build)
        StoreSeedTag.install()
        StoreSeedLink.against = { StoreSeedTag.against(fileTag: $0) }
        StoreSeedLink.known = { StoreSeedTag.current() }
        StoreSeedTag.sink = { StoreSeedLink.sink?($0) }
        StoreSeedTag.fill = { StoreSeedLink.fill?($0) }
        StoreSeedTag.truth = { StoreSeedLink.truthTag }
        temp = FileManager.default.temporaryDirectory.appendingPathComponent("storeseedwire-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        suite = "storeseedwire-" + UUID().uuidString
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDownWithError() throws {
        StoreLaunch.openQueue.sync {}
        try? FileManager.default.removeItem(at: temp)       // this test's own temporary folder
        UserDefaults().removePersistentDomain(forName: suite)
        SeedStore.calls = savedCalls
        StoreSeedTag.keychain = savedKeychain
        StoreSeedTag.sink = nil; StoreSeedTag.fill = nil; StoreSeedTag.truth = nil
        SeedEnvironment.seedRefused = nil
        StoreSeedLink.truthTag = nil
        SeedStore.seedItemWritten = nil; SeedStore.seedItemDeleted = nil
        SeedEnvironment.seedSeen = nil; SeedEnvironment.seedChanged = nil
        StoreSeedLink.against = { _ in "none" }
        StoreSeedLink.known = { nil }
        StoreSeedLink.sink = nil; StoreSeedLink.fill = nil
        StoreSeedTag.forgetForTests()
    }

    // MARK: The launch

    private final class Waiter: NSObject, WKNavigationDelegate {
        var finished: (() -> Void)?
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished?() }
    }

    private func webView() -> (WKWebView, Waiter, WebSchemeHandler) {
        let handler = WebSchemeHandler(root: { [temp] in temp! })
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(handler, forURLScheme: WebStore.scheme)
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 100, height: 100), configuration: config)
        let waiter = Waiter()
        view.navigationDelegate = waiter
        let done = expectation(description: "check page")
        waiter.finished = { waiter.finished = nil; done.fulfill() }
        view.load(URLRequest(url: WebStore.checkURL))
        wait(for: [done], timeout: 20)
        return (view, waiter, handler)
    }

    private var folder: URL { temp.appendingPathComponent("FoxyStore", isDirectory: true) }

    private func launch(_ view: WKWebView, _ handler: WebSchemeHandler) -> (StoreLaunch, StoreLaunch.Outcome) {
        let l = StoreLaunch(folder: folder, defaults: defaults)
        l.build = 2
        l.newProcess = true
        l.log = { _ in }
        let opened = expectation(description: "opened")
        l.begin()
        l.whenOpened { opened.fulfill() }
        wait(for: [opened], timeout: 20)
        var outcome: StoreLaunch.Outcome?
        let done = expectation(description: "decided")
        l.afterCheck(in: view) { outcome = $0; done.fulfill() }
        wait(for: [done], timeout: 30)
        if case .load? = outcome { l.preparePage(webView: view, server: handler) }
        drain(l)
        return (l, outcome ?? .wait)
    }

    private func drain(_ l: StoreLaunch) {
        guard let w = l.writer else { return }
        let done = expectation(description: "queue")
        w.onQueue { _ in DispatchQueue.main.async { DispatchQueue.main.async { done.fulfill() } } }
        wait(for: [done], timeout: 30)
    }

    /// Foxy closed and opened again: nothing of the seed in memory, only the keychain and the file.
    private func coldLaunch(_ view: WKWebView, _ handler: WebSchemeHandler) -> (StoreLaunch, StoreLaunch.Outcome) {
        StoreSeedTag.forgetForTests()
        return launch(view, handler)
    }

    private func fileTag() -> String? {
        StoreLaunch.openQueue.sync {}
        guard case .good(let s) = NativeStore.open(folder: folder) else { return nil }
        defer { s.close() }
        return s.seedTag
    }

    private func tag(_ words: String) throws -> String { try XCTUnwrap(StoreSeedTag.tag(try NUT13.seed(mnemonic: words))) }
    private func seed(_ words: String) throws -> NUT13.Seed { try NUT13.seed(mnemonic: words) }
    private func kind(_ o: StoreLaunch.Outcome) -> String {
        switch o { case .load: return "load"; case .wait: return "wait"; case .stop(let w): return w == StoreLaunch.stopWords("seedChanged") ? "seedChanged" : w == StoreLaunch.stopWords("seedUnknown") ? "seedUnknown" : "stop" }
    }

    /// A phone at stage 2 under words A, the seed written by this build behind the person's approval.
    private func stageTwo(_ view: WKWebView, _ handler: WebSchemeHandler) throws {
        XCTAssertTrue(SeedStore.saveProtected(wordsA, key: SeedStore.protectedKey, context: LAContext()))
        let wallet = ["foxy.schema": "2", "foxy.cashu.proofs.https://m.test": "[{\"amount\":8,\"secret\":\"s\",\"C\":\"02aa\",\"id\":\"00aa\"}]",
                      "foxy.store.reserve": String(repeating: "r", count: 200)]
        let done = expectation(description: "old store")
        view.callAsyncJavaScript("for (var k in items) localStorage.setItem(k, items[k]); return true;", arguments: ["items": wallet], in: nil, in: .page) { _ in done.fulfill() }
        wait(for: [done], timeout: 20)
        for _ in 0..<3 { coldLaunch(view, handler).0.abandon() }
        XCTAssertEqual(fileTag(), try tag(wordsA), "the file is tagged with the seed this build wrote")
        let (l, o) = coldLaunch(view, handler)
        XCTAssertEqual(kind(o), "load")
        XCTAssertEqual(l.mode, 2)
        l.abandon()
    }

    // MARK: The roads

    /// This build replaces the seed in a session: the file and the note follow, and the next cold launch loads.
    func testASeedThisBuildChangesIsFollowedByTheFileAndTheNote() throws {
        let (view, _, handler) = webView()
        try stageTwo(view, handler)
        let (l, _) = coldLaunch(view, handler)
        XCTAssertTrue(SeedStore.saveProtected(wordsB, key: SeedStore.protectedKey, context: LAContext()))
        SeedEnvironment.seedChanged?(try seed(wordsB))          // the action's own call (SeedActions.adopt)
        drain(l)
        l.abandon()
        XCTAssertEqual(fileTag(), try tag(wordsB))
        XCTAssertEqual(StoreSeedTag.liveRead()?.tag, try tag(wordsB))
        let (n, o) = coldLaunch(view, handler)
        XCTAssertEqual(kind(o), "load")
        n.abandon()
    }

    /// B10: the same words written again and the note misses the write (killed before the hook): CHECK, then load,
    /// and every launch after loads. Another seed written by an older build: CHECK, then the seedChanged stop.
    func testAWriteTheNoteMissedIsCheckedOnceAndDecidedByTheSeedRead() throws {
        let (view, _, handler) = webView()
        try stageTwo(view, handler)
        memory.olderBuildWrites(wordsA)                         // the same words; no hook ran
        let (a, oa) = coldLaunch(view, handler)
        XCTAssertEqual(kind(oa), "seedUnknown")
        XCTAssertNil(a.startEmptyStage)
        SeedEnvironment.seedSeen?(try seed(wordsA))             // CHECK: SeedActions.readSavedSeed's call
        let (b, ob) = launch(view, handler)
        XCTAssertEqual(kind(ob), "load")
        b.abandon()
        for _ in 0..<2 {
            let (c, oc) = coldLaunch(view, handler)
            XCTAssertEqual(kind(oc), "load", "the note is mended for good")
            c.abandon()
        }

        memory.olderBuildWrites(wordsC)                         // another seed, by an older build
        let (d, od) = coldLaunch(view, handler)
        XCTAssertEqual(kind(od), "seedUnknown")
        _ = d
        SeedEnvironment.seedSeen?(try seed(wordsC))
        let (e, oe) = launch(view, handler)
        XCTAssertEqual(kind(oe), "seedChanged")
        XCTAssertEqual(e.startEmptyStage, 2)
        let (_, of) = coldLaunch(view, handler)
        XCTAssertEqual(kind(of), "seedChanged", "and at every cold launch after")
        XCTAssertEqual(fileTag(), try tag(wordsA), "the file is never relabelled by a read")
    }

    /// B3 where the phone keeps the protected item's date back: the seed replaced by an older build loads at the
    /// cold launch (nothing can be said), the first read of the seed in the session stops the session, and the next
    /// cold launch stops.
    func testWithTheDatesKeptBackTheFirstSeedReadDecides() throws {
        let (view, _, handler) = webView()
        try stageTwo(view, handler)
        memory.keepDatesBack = true
        memory.olderBuildWrites(wordsC)
        let (l, o) = coldLaunch(view, handler)
        XCTAssertEqual(kind(o), "load", "nothing the keychain will say")
        var told: [String] = []
        l.sessionStopped = { told.append($0) }
        // SeedActions.readSavedSeed asks in the same step, before anything is derived: the file's own seed passes
        XCTAssertEqual(SeedEnvironment.seedRefused?(try seed(wordsA)), false)
        XCTAssertEqual(SeedEnvironment.seedRefused?(try seed(wordsC)), true, "another seed is refused before it is used")
        SeedEnvironment.seedSeen?(try seed(wordsC))             // the page's first seed action
        drain(l)
        XCTAssertEqual(told, [StoreLaunch.stopWords("seedChanged")])
        XCTAssertNil(l.link)
        let (_, o2) = coldLaunch(view, handler)
        XCTAssertEqual(kind(o2), "seedUnknown", "the stop kept by that read: CHECK (fix round 3, B20)")
        SeedEnvironment.seedSeen?(try seed(wordsC))             // CHECK reads the other seed
        let (_, o3) = launch(view, handler)
        XCTAssertEqual(kind(o3), "seedChanged")
    }

    /// B21 and B20 where the dates are kept back. After the session stop every seed read is refused until the next
    /// launch, the file's own seed too (a read already waiting when the stop landed is never handed over). And once
    /// the file's own words are back on the phone, one CHECK opens the file and every cold launch after opens.
    func testAfterTheSessionStopNothingIsHandedOverAndTheFilesOwnWordsComeBack() throws {
        let (view, _, handler) = webView()
        try stageTwo(view, handler)
        memory.keepDatesBack = true
        memory.olderBuildWrites(wordsC)
        let (l, o) = coldLaunch(view, handler)
        XCTAssertEqual(kind(o), "load")
        l.sessionStopped = { _ in }
        SeedEnvironment.seedSeen?(try seed(wordsC))
        XCTAssertEqual(SeedEnvironment.seedRefused?(try seed(wordsC)), true)
        drain(l)
        XCTAssertNil(l.link, "the session is stopped")
        XCTAssertEqual(SeedEnvironment.seedRefused?(try seed(wordsC)), true, "a read still in flight is refused")
        XCTAssertEqual(SeedEnvironment.seedRefused?(try seed(wordsA)), true, "every read, until the next launch")
        memory.olderBuildWrites(wordsA)                         // the file's own words put back
        let (_, o2) = coldLaunch(view, handler)
        XCTAssertEqual(kind(o2), "seedUnknown")
        XCTAssertEqual(SeedEnvironment.seedRefused?(try seed(wordsA)), false, "the next launch refuses nothing it has not decided")
        SeedEnvironment.seedSeen?(try seed(wordsA))             // CHECK
        let (m, o3) = launch(view, handler)
        XCTAssertEqual(kind(o3), "load")
        m.abandon()
        for _ in 0..<2 {
            let (c, oc) = coldLaunch(view, handler)
            XCTAssertEqual(kind(oc), "load", "the read kept is forgotten for good")
            c.abandon()
        }
    }
}

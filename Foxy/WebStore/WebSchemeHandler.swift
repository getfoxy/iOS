import Foundation
import WebKit

/// Serves the page at `foxy-app://wallet/…` (WebStore), from the app's own
/// Web folder (WebHostController.webDirectory) and nothing above it.
///
/// The page's origin is then a fixed name, so WebKit keeps its storage under
/// the same key whatever folder iOS gives the app. Everything else is as it
/// was with a file URL: the files are the ones the page hash covers,
/// nothing is fetched from anywhere, and the content rule list and the
/// dead-end proxy still stand between the page and the network (this scheme
/// is answered here, in the app, and never reaches either).
///
/// Refused, with no body: anything but GET, an address that is not
/// `foxy-app://wallet` exactly (no port, no user), a path that leaves the
/// folder (`..`, a link pointing out, an encoded slash), a name starting
/// with a dot, a folder, and a file that is not there.
final class WebSchemeHandler: NSObject, WKURLSchemeHandler {

    /// The page's folder, asked for at each request.
    private let root: () -> URL?

    init(root: @escaping () -> URL?) {
        self.root = root
    }

    /// `.store.js`, armed once per load of the main page with what makes it
    /// (`StoreWriter.storeScriptMaker`: from the durable rows and the batches
    /// received), answered once and refused until armed again. Main thread.
    typealias StoreScriptMaker = (@escaping (Data?) -> Void) -> Void
    private var storeScript: StoreScriptMaker?
    /// Tasks WebKit has stopped: never answered after that.
    private var stopped: Set<ObjectIdentifier> = []

    func armStoreScript(_ make: @escaping StoreScriptMaker) {
        storeScript = make
    }

    var storeScriptArmed: Bool { storeScript != nil }

    /// A load with no store: nothing an earlier launch armed is served.
    func disarmStoreScript() {
        storeScript = nil
    }

    static func storeScriptReply(_ body: Data) -> Reply {
        Reply(status: 200, headers: [
            "Content-Type": "text/javascript; charset=utf-8",
            "Content-Length": String(body.count),
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        ], body: body)
    }

    private func answer(_ task: WKURLSchemeTask, _ reply: Reply) {
        guard let url = task.request.url,
              let response = HTTPURLResponse(url: url, statusCode: reply.status, httpVersion: "HTTP/1.1",
                                             headerFields: reply.headers) else {
            task.didFailWithError(NSError(domain: NSURLErrorDomain, code: NSURLErrorCannotParseResponse))
            return
        }
        task.didReceive(response)
        if !reply.body.isEmpty { task.didReceive(reply.body) }
        task.didFinish()
    }

    /// The store's script, if this request is for it: true when handled.
    private func serveStoreScript(_ task: WKURLSchemeTask) -> Bool {
        let request = task.request
        guard WebStore.isOurs(request.url), request.url?.path == WebStore.storeScriptPath,
              (request.httpMethod ?? "GET").uppercased() == "GET" else { return false }
        guard let make = storeScript else {
            print("[foxy] web: refused the store's script: not armed for this load")
            task.didFailWithError(NSError(domain: NSURLErrorDomain, code: NSURLErrorNoPermissionsToReadFile))
            return true
        }
        storeScript = nil
        let id = ObjectIdentifier(task)
        make { [weak self] data in
            DispatchQueue.main.async {
                guard let self else { return }
                guard !self.stopped.contains(id) else { self.stopped.remove(id); return }
                guard let data else {
                    task.didFailWithError(NSError(domain: NSURLErrorDomain, code: NSURLErrorFileDoesNotExist))
                    return
                }
                self.answer(task, Self.storeScriptReply(data))
            }
        }
        return true
    }

    struct Reply: Equatable {
        var status: Int
        var headers: [String: String]
        var body: Data
    }

    enum Outcome: Equatable {
        case reply(Reply)
        case refused(String)
    }

    // MARK: WKURLSchemeHandler

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        if serveStoreScript(task) { return }
        guard let root = root() else {
            task.didFailWithError(NSError(domain: NSURLErrorDomain, code: NSURLErrorFileDoesNotExist))
            return
        }
        /* The file is found and read on `reads`, not here on the main thread (PERF-APP-01): the page's scripts are
         * megabytes, and every one of them was read while the launch screen waited. The task is answered back on the
         * main thread, whole, and never once WebKit has stopped it. */
        let request = task.request
        let id = ObjectIdentifier(task)
        reading.insert(id)
        Self.reads.async {
            let outcome = Self.outcome(for: request, root: root, read: { try Data(contentsOf: $0) })
            DispatchQueue.main.async { [weak self] in
                guard let self, self.reading.remove(id) != nil else { return }
                switch outcome {
                case .refused(let why):
                    print("[foxy] web: refused \(request.httpMethod ?? "GET") \(request.url?.path.prefix(80) ?? "?"): \(why)")
                    task.didFailWithError(NSError(domain: NSURLErrorDomain, code: NSURLErrorNoPermissionsToReadFile))
                case .reply(let reply):
                    self.answer(task, reply)
                }
            }
        }
    }

    /// Where the page's files are read, several at once.
    private static let reads = DispatchQueue(label: "foxy.web.io", qos: .userInitiated, attributes: .concurrent)
    /// Tasks being read for (main thread): one WebKit stops is dropped from here, and its answer is never given.
    private var reading: Set<ObjectIdentifier> = []

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        if task.request.url?.path == WebStore.storeScriptPath { stopped.insert(ObjectIdentifier(task)) }
        reading.remove(ObjectIdentifier(task))
    }

    // MARK: The rules, apart from WebKit (FoxyTests, tools/nativetests)

    static func outcome(for request: URLRequest, root: URL,
                        read: (URL) throws -> Data = { try Data(contentsOf: $0, options: .mappedIfSafe) }) -> Outcome {
        guard let url = request.url else { return .refused("no address") }
        let method = (request.httpMethod ?? "GET").uppercased()
        guard method == "GET" else { return .refused("only GET is served") }
        guard WebStore.isOurs(url) else { return .refused("not the page's address") }
        if url.path == WebStore.blankPath {
            return .reply(Reply(status: 200, headers: [
                "Content-Type": "text/html; charset=utf-8",
                "Content-Length": String(blankPage.count),
                // the blank page runs nothing of its own and loads nothing
                "Content-Security-Policy": "default-src 'none'",
                "Cache-Control": "no-store",
            ], body: blankPage))
        }
        // the store's script is never a file, and is answered only when armed (serveStoreScript)
        if url.path == WebStore.storeScriptPath { return .refused("the store's script is not a file") }
        guard let file = file(for: url, root: root) else { return .refused("not a file in the page's folder") }
        guard let data = try? read(file) else { return .refused("could not be read") }
        var headers = [
            "Content-Type": type(of: file),
            "Accept-Ranges": "bytes",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        ]
        switch range(request.value(forHTTPHeaderField: "Range"), size: data.count) {
        case .whole:
            headers["Content-Length"] = String(data.count)
            return .reply(Reply(status: 200, headers: headers, body: data))
        case .part(let first, let last):
            headers["Content-Range"] = "bytes \(first)-\(last)/\(data.count)"
            headers["Content-Length"] = String(last - first + 1)
            return .reply(Reply(status: 206, headers: headers, body: data.subdata(in: first..<(last + 1))))
        case .unsatisfiable:
            headers["Content-Range"] = "bytes */\(data.count)"
            headers["Content-Length"] = "0"
            return .reply(Reply(status: 416, headers: headers, body: Data()))
        }
    }

    /// The staged file a page address names, or nil. Both sides standardized
    /// and with links resolved, as the navigation check always was: a prefix
    /// of the real folder, never a substring test.
    static func file(for url: URL, root: URL) -> URL? {
        guard WebStore.isOurs(url) else { return nil }
        let path = url.path
        guard path.hasPrefix("/"), path.count > 1, !path.contains("\u{0}"), !path.contains("\\") else { return nil }
        let parts = path.dropFirst().split(separator: "/", omittingEmptySubsequences: false)
        // no "..", no ".", no hidden file (the page hash leaves those out), no empty part
        guard !parts.contains(where: { $0.isEmpty || $0.hasPrefix(".") }) else { return nil }
        let base = root.standardizedFileURL.resolvingSymlinksInPath()
        let target = base.appendingPathComponent(parts.joined(separator: "/")).standardizedFileURL.resolvingSymlinksInPath()
        let prefix = base.path.hasSuffix("/") ? base.path : base.path + "/"
        guard target.path.hasPrefix(prefix) else { return nil }
        var folder: ObjCBool = false
        guard FileManager.default.fileExists(atPath: target.path, isDirectory: &folder), !folder.boolValue else { return nil }
        return target
    }

    /// What the web view may navigate to: a staged .html file, and the blank
    /// page only once a session is stopped (`stopped`), so nothing can land a
    /// running page on a blank one.
    static func allowsNavigation(to url: URL, root: URL, stopped: Bool) -> Bool {
        if WebStore.isBlank(url) { return stopped }
        return url.pathExtension.lowercased() == "html" && file(for: url, root: root) != nil
    }

    enum ByteRange: Equatable {
        case whole
        case part(Int, Int)
        case unsatisfiable
    }

    /// One `bytes=` range, which is what the video player asks for; anything
    /// else that is not plainly unsatisfiable gets the whole file.
    static func range(_ header: String?, size: Int) -> ByteRange {
        guard let h = header?.trimmingCharacters(in: .whitespaces).lowercased(), h.hasPrefix("bytes=") else { return .whole }
        let spec = h.dropFirst(6)
        guard !spec.contains(",") else { return .whole }
        let ends = spec.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
            .map { $0.trimmingCharacters(in: .whitespaces) }
        guard ends.count == 2 else { return .whole }
        func number(_ s: String) -> Int? { s.isEmpty || !s.allSatisfy(\.isASCII) || !s.allSatisfy(\.isNumber) ? nil : Int(s) }
        if ends[0].isEmpty {
            guard let n = number(ends[1]) else { return .whole }
            guard n > 0, size > 0 else { return .unsatisfiable }
            return .part(max(0, size - n), size - 1)
        }
        guard let first = number(ends[0]) else { return .whole }
        guard first < size else { return .unsatisfiable }
        if ends[1].isEmpty { return .part(first, size - 1) }
        guard let last = number(ends[1]), last >= first else { return .whole }
        return .part(first, min(last, size - 1))
    }

    static func type(of file: URL) -> String {
        switch file.pathExtension.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "gif": return "image/gif"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "wasm": return "application/wasm"
        case "mp4": return "video/mp4"
        case "txt", "md": return "text/plain; charset=utf-8"
        default: return "application/octet-stream"
        }
    }

    /// Blank, and the colour of the app behind the splash.
    static let blankPage = Data("<!doctype html><html style=\"background:#050505\"><head><meta charset=\"utf-8\"><title>Foxy</title></head><body></body></html>".utf8)
}

/// Which navigations of its main frame the web view takes (FoxyWebView's decidePolicyFor).
///
/// A new page is loaded only by native, through `request`: each of those loads carries this run's own mark in a
/// header, which a page cannot put on a navigation it starts. Native ends the old page's state first and prepares
/// the new page's store and route (`pageGone`, `SeedVault.pageWillLoad`, `preparePage`). A navigation that stays in
/// the page (the same address with a fragment, as the Debug links make) loads nothing and is let through. Anything
/// else the page starts in its main frame (a reload, a refresh in its markup, another address) is refused, and the
/// page stays as it is.
enum PageNavigation {

    static let header = "X-Foxy-Load"
    /// This run's mark. Never shown to the page.
    static let mark = UUID().uuidString

    /// A load native starts: the address, with the mark.
    static func request(_ url: URL) -> URLRequest {
        var r = URLRequest(url: url)
        r.setValue(mark, forHTTPHeaderField: header)
        return r
    }

    static func startedByNative(_ request: URLRequest) -> Bool {
        request.value(forHTTPHeaderField: header) == mark
    }

    /// The same address with a fragment, and not a reload: WebKit moves within the page and loads nothing.
    static func staysInPage(to url: URL, from current: URL?, type: WKNavigationType) -> Bool {
        guard type != .reload, type != .formResubmitted, type != .formSubmitted, let current, url.fragment != nil else { return false }
        return withoutFragment(url) == withoutFragment(current)
    }

    /// Whether a navigation may go on by the frame it lands in: the main frame only. No child frame loads anything, the
    /// staged page's own files included, and a navigation into no frame (a new window) goes nowhere (the keeper,
    /// 2026-12-02, 6a: the page uses no frames; card pictures are images).
    static func framesAllowed(targetIsMainFrame: Bool?) -> Bool {
        targetIsMainFrame == true
    }

    /// Whether the main frame may take this navigation.
    static func allows(_ request: URLRequest, current: URL?, type: WKNavigationType) -> Bool {
        if startedByNative(request) { return true }
        guard let url = request.url, (request.httpMethod ?? "GET").uppercased() == "GET" else { return false }
        return staysInPage(to: url, from: current, type: type)
    }

    private static func withoutFragment(_ url: URL) -> String {
        let s = url.absoluteString
        guard let hash = s.firstIndex(of: "#") else { return s }
        return String(s[..<hash])
    }
}

/// Whether the page may be loaded now, for every load of it (WebHostController.loadPage; review L2, L3).
///
/// The store opens beside the page's hash and its network block (PERF-APP-01), so a load can be asked for before both
/// are in place: the first page, a page again after the store broke, a page again after its process died. Every one
/// comes here. Before `ready` the last one asked waits and goes then; once `refuse` (the block could not be built),
/// none goes, ever, and no store screen may cover the screen that says why.
struct PageLoadGate {
    private(set) var isReady = false
    private(set) var isRefused = false
    /// The load asked for before `ready`: only the last, which carries the latest preparation.
    private var waiting: (() -> Void)?

    /// A load asked for: run now, kept for `ready`, or dropped (refused). Answers what became of it.
    enum Asked: Equatable { case now, waits, refused }

    mutating func ask(_ load: @escaping () -> Void) -> Asked {
        if isRefused { return .refused }
        guard isReady else { waiting = load; return .waits }
        load()
        return .now
    }

    /// The hash is told and the block is on: the load that waited goes.
    mutating func ready() {
        guard !isRefused else { return }
        isReady = true
        let w = waiting
        waiting = nil
        w?()
    }

    /// The block could not be built: no page, now or later.
    mutating func refuse() {
        isRefused = true
        isReady = false
        waiting = nil
    }

    /// A store screen (CHECKING, a stop screen) may go up: never over the screen a refusal left.
    var storeScreensAllowed: Bool { !isRefused }
}

import Foundation
import os

/// A launch's steps, timed from the process's start (PERF-APP-01).
///
/// Each mark is a line in the log, `[foxy] launch: <step> +<ms> ms`, and a point of interest in Instruments
/// (os_signpost), so a cold launch can be read step by step from a simulator run or a phone's field log and compared
/// before and after a change. Nothing in it names the wallet: steps and milliseconds only.
enum Launch {
    /// When the process began, as the kernel recorded it; the first mark's time if that cannot be read.
    static let began: Date = {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var name: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        if sysctl(&name, UInt32(name.count), &info, &size, nil, 0) == 0 {
            let t = info.kp_proc.p_starttime
            return Date(timeIntervalSince1970: TimeInterval(t.tv_sec) + TimeInterval(t.tv_usec) / 1_000_000)
        }
        return Date()
    }()

    private static let log = OSLog(subsystem: "foxy.launch", category: .pointsOfInterest)

    /// A step reached, on any thread.
    static func mark(_ step: StaticString) {
        os_signpost(.event, log: log, name: "launch", "%{public}s", String(describing: step))
        print("[foxy] launch: \(step) +\(Int(Date().timeIntervalSince(began) * 1000)) ms")
    }

    private static let onceLock = NSLock()
    private static var said: Set<String> = []

    /// A step reached, said only the first time (a step that comes again after the launch, on the main thread).
    static func markOnce(_ step: StaticString) {
        onceLock.lock(); let first = said.insert(String(describing: step)).inserted; onceLock.unlock()
        if first { mark(step) }
    }

    /// A piece of work and how long it took, on any thread.
    static func note(_ work: StaticString, since start: Date) {
        os_signpost(.event, log: log, name: "launch", "%{public}s", String(describing: work))
        print("[foxy] launch: \(work) took \(Int(Date().timeIntervalSince(start) * 1000)) ms, done at +\(Int(Date().timeIntervalSince(began) * 1000)) ms")
    }
}

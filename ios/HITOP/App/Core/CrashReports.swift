import Foundation

/// Local crash reports (C9; owner: "local and redacted, shared by hand only"), as Android's
/// CrashReport.kt and the web app's crash-report.js. iOS hands the app a crash's diagnostic
/// (MetricKit, `App/Platform/CrashDiagnostics.swift`) at a later start; the app keeps one redacted
/// report in its library folder and offers it to look at, share or copy, or dismiss. Nothing is sent.
///
/// The report keeps the versions, the exception type, code and signal, and the crashed thread's
/// frames as binary name + offset. Never `terminationReason`, the Objective-C exception's reason or
/// composed message, or the memory region info: those are text that can hold addresses, variables
/// or response data.
enum CrashReportText {
    static let maxFrames = 60

    /// The report for one MXCrashDiagnostic's `jsonRepresentation()`; nil when it can't be read.
    static func from(diagnosticJSON data: Data, received: Date = Date()) -> String? {
        guard let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        let meta = root["diagnosticMetaData"] as? [String: Any] ?? root
        func field(_ key: String) -> String? {
            switch meta[key] {
            case let s as String: return clean(s)
            case let n as NSNumber: return n.stringValue
            default: return nil
            }
        }
        var lines: [String] = []
        let version = [field("appVersion"), field("appBuildVersion").map { "(\($0))" }].compactMap { $0 }.joined(separator: " ")
        lines.append("HITOP for iOS \(version)".trimmingCharacters(in: .whitespaces))
        let os = [field("osVersion"), field("deviceType"), field("platformArchitecture")].compactMap { $0 }.joined(separator: " · ")
        let day = ISO8601DateFormatter.string(from: received, timeZone: TimeZone(identifier: "UTC")!, formatOptions: [.withFullDate])
        lines.append([os, "received \(day)"].filter { !$0.isEmpty }.joined(separator: " · "))
        let crash = [("exception type", "exceptionType"), ("code", "exceptionCode"), ("signal", "signal")]
            .compactMap { label, key in field(key).map { "\(label) \($0)" } }
        lines.append(crash.isEmpty ? "Crash" : "Crash: " + crash.joined(separator: ", "))
        lines.append(contentsOf: frames(root["callStackTree"] as? [String: Any]))
        return lines.joined(separator: "\n")
    }

    /// The crashed thread's frames (its root frames and their sub-frames, in order): binary + offset.
    static func frames(_ tree: [String: Any]?) -> [String] {
        let stacks = tree?["callStacks"] as? [[String: Any]] ?? []
        guard let stack = stacks.first(where: { ($0["threadAttributed"] as? Bool) == true }) ?? stacks.first else { return [] }
        var out: [String] = []
        func walk(_ frames: [[String: Any]]) {
            for f in frames where out.count < maxFrames {
                let binary = (f["binaryName"] as? String).map(cleanBinary) ?? "?"
                let offset = (f["offsetIntoBinaryTextSegment"] as? NSNumber)?.stringValue ?? "?"
                out.append("  \(out.count): \(binary) + \(offset)")
                walk(f["subFrames"] as? [[String: Any]] ?? [])
            }
        }
        walk(stack["callStackRootFrames"] as? [[String: Any]] ?? [])
        return out
    }

    /// A binary's name (`HITOP`, `libsystem_kernel.dylib`): no spaces; anything else becomes "?".
    static func cleanBinary(_ s: String) -> String {
        let ok = !s.isEmpty && s.count <= 64 && s.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || "._-+".contains($0)) }
        return ok ? s : "?"
    }

    /// Short identifiers only (a version, a device): anything else becomes "?".
    static func clean(_ s: String) -> String {
        let ok = s.count <= 64 && s.allSatisfy { $0.isLetter || $0.isNumber || " ._-()+,".contains($0) }
        return ok ? s : "?"
    }
}

/// The one pending report, `crash-report.txt` in the library folder (nil root: memory, UI tests).
final class CrashReportStore: @unchecked Sendable {
    private let file: URL?
    private var memory: String?
    private let lock = NSLock()

    init(root: URL?) {
        file = root?.appendingPathComponent("crash-report.txt")
    }

    var pending: String? {
        lock.lock(); defer { lock.unlock() }
        let text = file.flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? memory
        return text?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false ? text : nil
    }

    /// Keeps `text` (the newest crash wins, as on Android).
    func keep(_ text: String) {
        lock.lock(); defer { lock.unlock() }
        if let file {
            try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? Data(text.utf8).write(to: file, options: [.atomic])
        } else {
            memory = text
        }
    }

    func dismiss() {
        lock.lock(); defer { lock.unlock() }
        if let file { try? FileManager.default.removeItem(at: file) }
        memory = nil
    }
}

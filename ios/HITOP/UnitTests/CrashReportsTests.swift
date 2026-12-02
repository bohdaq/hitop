import Foundation
import XCTest
@testable import HITOP

/// Local crash reports: only versions, the exception's type/code/signal and binary + offset reach
/// the report; never the text fields of a MetricKit crash diagnostic.
final class CrashReportsTests: XCTestCase {
    private let secrets = ["sk_live_secret", "api_key", "K9", "Bearer", "ada@example.com", "shop.test", "0x16f"]

    private func fixture() -> Data {
        let json: [String: Any] = [
            "version": "1.0.0",
            "callStackTree": [
                "callStackPerThread": true,
                "callStacks": [
                    ["threadAttributed": false, "callStackRootFrames": [["binaryName": "libsystem_kernel.dylib", "offsetIntoBinaryTextSegment": 1]]],
                    ["threadAttributed": true, "callStackRootFrames": [
                        ["binaryName": "HITOP", "offsetIntoBinaryTextSegment": 81234, "address": 4_311_000_000, "binaryUUID": "A1B2",
                         "subFrames": [["binaryName": "SwiftUI", "offsetIntoBinaryTextSegment": 4211,
                                        "subFrames": [["binaryName": "Bearer sk_live_secret", "offsetIntoBinaryTextSegment": 9]]]]],
                    ]],
                ],
            ],
            "diagnosticMetaData": [
                "appVersion": "2.0.0", "appBuildVersion": "42", "osVersion": "iPhone OS 26.1 (23B85)", "deviceType": "iPhone17,1",
                "platformArchitecture": "arm64e", "exceptionType": 1, "exceptionCode": 0, "signal": 11,
                "terminationReason": "Namespace SIGNAL, Code 11 https://api.shop.test/?api_key=K9 ada@example.com",
                "virtualMemoryRegionInfo": "0x16f is not in any region",
                "objectiveCexceptionReason": ["composedMessage": "Bearer sk_live_secret", "exceptionName": "NSInvalidArgumentException",
                                              "arguments": ["sk_live_secret"], "className": "X", "exceptionType": "Y"],
            ],
        ]
        return try! JSONSerialization.data(withJSONObject: json)
    }

    func testAReportKeepsWhereAndNeverTheText() throws {
        let when = ISO8601DateFormatter().date(from: "2026-12-03T10:00:00Z")!
        let text = try XCTUnwrap(CrashReportText.from(diagnosticJSON: fixture(), received: when))
        let lines = text.components(separatedBy: "\n")
        XCTAssertEqual(lines[0], "HITOP for iOS 2.0.0 (42)")
        XCTAssertEqual(lines[1], "iPhone OS 26.1 (23B85) · iPhone17,1 · arm64e · received 2026-12-03")
        XCTAssertEqual(lines[2], "Crash: exception type 1, code 0, signal 11")
        XCTAssertEqual(Array(lines[3...]), ["  0: HITOP + 81234", "  1: SwiftUI + 4211", "  2: ? + 9"], "the crashed thread only, in order")
        for s in secrets { XCTAssertFalse(text.contains(s), "\(s) in \(text)") }
    }

    func testWhatCantBeReadIsNoReport() {
        XCTAssertNil(CrashReportText.from(diagnosticJSON: Data("not json".utf8)))
        XCTAssertNotNil(CrashReportText.from(diagnosticJSON: Data("{}".utf8)), "an empty diagnostic still says a crash happened")
    }

    func testTheStoreKeepsOneReportUntilDismissed() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("crash-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let store = CrashReportStore(root: root)
        XCTAssertNil(store.pending)
        store.keep("first")
        store.keep("second")
        XCTAssertEqual(CrashReportStore(root: root).pending, "second", "the newest crash, kept across launches")
        store.dismiss()
        XCTAssertNil(CrashReportStore(root: root).pending)
        let memory = CrashReportStore(root: nil)
        memory.keep("x")
        XCTAssertEqual(memory.pending, "x")
    }
}

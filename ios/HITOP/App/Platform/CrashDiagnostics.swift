import Foundation
import MetricKit

/// MetricKit hands the app the diagnostics of earlier crashes (at a later start, at most once a day):
/// each is turned into a redacted report (`CrashReportText`) and kept for the person to look at.
/// The only MetricKit code; nothing is sent anywhere.
final class CrashDiagnostics: NSObject, MXMetricManagerSubscriber, @unchecked Sendable {
    private let store: CrashReportStore

    init(store: CrashReportStore) {
        self.store = store
        super.init()
    }

    func start() {
        MXMetricManager.shared.add(self)
        // Payloads iOS delivered before this subscriber was added (since iOS 14 they are kept).
        didReceive(MXMetricManager.shared.pastDiagnosticPayloads)
    }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        for payload in payloads {
            for crash in payload.crashDiagnostics ?? [] {
                if let text = CrashReportText.from(diagnosticJSON: crash.jsonRepresentation(), received: payload.timeStampEnd) {
                    store.keep(text)
                }
            }
        }
    }
}

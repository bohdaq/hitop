import SwiftUI
import UIKit

/// Offers the crash report a crash left (CrashReports.swift) when the app opens or comes back:
/// look at it, share or copy it by hand, or dismiss it. Nothing is sent.
struct CrashReportOffer: ViewModifier {
    let store: CrashReportStore
    @Environment(\.scenePhase) private var scenePhase
    @State private var report: CrashReportItem?
    /// Once per launch: "Later" keeps the report for the next one.
    @State private var offered = false

    func body(content: Content) -> some View {
        content
            .onAppear(perform: check)
            .onChange(of: scenePhase) { _, phase in if phase == .active { check() } }
            .sheet(item: $report) { item in
                CrashReportSheet(text: item.text) {
                    store.dismiss()
                    report = nil
                }
            }
    }

    private func check() {
        guard !offered, report == nil, let text = store.pending else { return }
        offered = true
        report = CrashReportItem(text: text)
    }
}

struct CrashReportItem: Identifiable {
    let id = UUID()
    let text: String
}

struct CrashReportSheet: View {
    let text: String
    let dismissReport: () -> Void
    @Environment(\.dismiss) private var close
    @State private var copied = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("HITOP stopped unexpectedly. iOS kept this report of where it happened: which version, and the code's addresses. No requests, collections, addresses or values. It stays on this device; share or copy it if you'd like to send it to the developer.")
                        .font(Typo.caption).foregroundStyle(Theme.textMuted)
                    Text(text)
                        .font(Typo.mono(12)).foregroundStyle(Theme.text)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(12)
                        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.surface))
                        .accessibilityIdentifier("crash-report-text")
                    HStack(spacing: 12) {
                        ShareLink(item: text, subject: Text("HITOP crash report")) {
                            Label("Share", systemImage: "square.and.arrow.up")
                        }
                        .accessibilityIdentifier("crash-report-share")
                        Button {
                            UIPasteboard.general.string = text
                            copied = true
                        } label: {
                            Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc")
                        }
                        .accessibilityIdentifier("crash-report-copy")
                    }
                    .buttonStyle(.bordered)
                }
                .padding()
            }
            .background(Theme.ground.ignoresSafeArea())
            .navigationTitle("Crash report")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Later") { close() }.accessibilityIdentifier("crash-report-later")
                }
                ToolbarItem(placement: .destructiveAction) {
                    Button("Dismiss", role: .destructive) { dismissReport() }.accessibilityIdentifier("crash-report-dismiss")
                }
            }
        }
    }
}

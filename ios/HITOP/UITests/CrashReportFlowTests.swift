import XCTest

/// Local crash reports: a report a crash left is offered at start, shown, and gone once dismissed.
/// (MetricKit delivers nothing in the Simulator: `-UITestCrashReport` seeds one.)
final class CrashReportFlowTests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    @MainActor
    func testAKeptReportIsOfferedAndDismissed() {
        let app = XCUIApplication.seeded()
        app.launchArguments += ["-UITestCrashReport"]
        app.launch()
        let text = app.el("crash-report-text")
        wait(text)
        XCTAssertTrue(text.label.contains("HITOP + 81234"), text.label)
        XCTAssertTrue(app.el("crash-report-share").exists && app.el("crash-report-copy").exists)
        shot(app, "60-crash-report")
        app.el("crash-report-dismiss").tap()
        XCTAssertTrue(text.waitForNonExistence(timeout: 10))
        wait(app.el("new-request"))
    }
}

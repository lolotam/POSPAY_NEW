import AVFoundation
import Foundation
import UIKit
import WebKit
import XCTest
@testable import App

@MainActor
final class HostTests: XCTestCase {
    private static let timeout: TimeInterval = 10.0
    fileprivate static let setupTitles: Set<String> = [
        "Setup required",
        "\u{064A}\u{0644}\u{0632}\u{0645} \u{0625}\u{0639}\u{062F}\u{0627}\u{062F} \u{0627}\u{0644}\u{062A}\u{0637}\u{0628}\u{064A}\u{0642}"
    ]
    private static let setupNotConfigured: [String] = [
        "This device is not connected to a PosPay service yet. Ask your administrator to set up the app, then open it again.",
        "\u{0644}\u{0645} \u{064A}\u{064F}\u{0636}\u{0628}\u{0637} \u{0627}\u{062A}\u{0635}\u{0627}\u{0644} \u{0647}\u{0630}\u{0627} \u{0627}\u{0644}\u{062C}\u{0647}\u{0627}\u{0632} \u{0628}\u{062E}\u{062F}\u{0645}\u{0629} PosPay \u{0628}\u{0639}\u{062F}. \u{0627}\u{0637}\u{0644}\u{0628} \u{0645}\u{0646} \u{0627}\u{0644}\u{0645}\u{0633}\u{0624}\u{0648}\u{0644} \u{0625}\u{0639}\u{062F}\u{0627}\u{062F} \u{0627}\u{0644}\u{062A}\u{0637}\u{0628}\u{064A}\u{0642}\u{060C} \u{062B}\u{0645} \u{0627}\u{0641}\u{062A}\u{062D}\u{0647} \u{0645}\u{0631}\u{0629} \u{0623}\u{062E}\u{0631}\u{0649}."
    ]
    private static let setupNotices: [String] = [
        "Signing in stays unavailable until setup is complete.",
        "\u{064A}\u{0628}\u{0642}\u{0649} \u{062A}\u{0633}\u{062C}\u{064A}\u{0644} \u{0627}\u{0644}\u{062F}\u{062E}\u{0648}\u{0644} \u{063A}\u{064A}\u{0631} \u{0645}\u{062A}\u{0627}\u{062D} \u{0625}\u{0644}\u{0649} \u{0623}\u{0646} \u{064A}\u{0643}\u{062A}\u{0645}\u{0644} \u{0627}\u{0644}\u{0625}\u{0639}\u{062F}\u{0627}\u{062F}."
    ]
    private static let privateUIMarkers: [String] = [
        "Sign in to PosPay",
        "\u{062A}\u{0633}\u{062C}\u{064A}\u{0644} \u{0627}\u{0644}\u{062F}\u{062E}\u{0648}\u{0644} \u{0625}\u{0644}\u{0649} PosPay",
        "You are signed in",
        "\u{0623}\u{0646}\u{062A} \u{0645}\u{0633}\u{062C}\u{0651}\u{0644} \u{0627}\u{0644}\u{062F}\u{062E}\u{0648}\u{0644}",
        "Verify branch access",
        "\u{0627}\u{0644}\u{062A}\u{062D}\u{0642}\u{0642} \u{0645}\u{0646} \u{0627}\u{0644}\u{0648}\u{0635}\u{0648}\u{0644} \u{0625}\u{0644}\u{0649} \u{0641}\u{0631}\u{0639}",
        "Sign out",
        "\u{062A}\u{0633}\u{062C}\u{064A}\u{0644} \u{0627}\u{0644}\u{062E}\u{0631}\u{0648}\u{062C}",
        "Enable camera",
        "\u{062A}\u{0641}\u{0639}\u{064A}\u{0644} \u{0627}\u{0644}\u{0643}\u{0627}\u{0645}\u{064A}\u{0631}\u{0627}",
        "Manual barcode entry",
        "\u{0625}\u{062F}\u{062E}\u{0627}\u{0644} \u{0627}\u{0644}\u{0628}\u{0627}\u{0631}\u{0643}\u{0648}\u{062F} \u{064A}\u{062F}\u{0648}\u{064A}\u{0627}\u{064B}"
    ]

    func testLaunchesPackagedSetupWithoutCredentialsOrPrivateUI() async throws {
        XCTAssertEqual(Bundle.main.bundleIdentifier, "systems.pospay.mobile")
        XCTAssertNil(MobileTransport(), "Default build must remain unconfigured with no MobileTransport")

        let (webView, state) = try await waitForHostedSetupWebView()

        XCTAssertTrue(MobilePolicy.isEntryPoint(webView.url), "Expected local Capacitor entry URL, got: \(String(describing: webView.url))")
        XCTAssertFalse(webView.configuration.websiteDataStore.isPersistent, "WebView must use a non-persistent websiteDataStore")
        XCTAssertFalse(webView.allowsLinkPreview, "Link previews must stay disabled")
        if #available(iOS 16.4, *) {
            XCTAssertFalse(webView.isInspectable, "WebView inspection must stay disabled")
        }

        XCTAssertEqual(state["origin"] as? String, "capacitor://localhost")
        XCTAssertEqual(state["protocol"] as? String, "capacitor:")

        let csp = try XCTUnwrap(state["csp"] as? String)
        XCTAssertTrue(csp.contains("connect-src 'none'"), "Expected runtime CSP connect-src 'none': \(csp)")
        XCTAssertTrue(csp.contains("frame-src 'none'"), "Expected runtime CSP frame-src 'none': \(csp)")

        let heading = try XCTUnwrap(state["heading"] as? String)
        XCTAssertTrue(Self.setupTitles.contains(heading), "Unexpected setup heading: \(heading)")

        let bodyText = try XCTUnwrap(state["bodyText"] as? String)
        XCTAssertTrue(
            Self.setupNotConfigured.contains { bodyText.contains($0) },
            "Expected setup.notConfigured copy proving bridge returned configured:false"
        )
        XCTAssertTrue(
            Self.setupNotices.contains { bodyText.contains($0) },
            "Expected setup notice stating sign-in stays unavailable"
        )

        XCTAssertEqual(state["formCount"] as? Int, 0, "No form may render on unconfigured launch")
        XCTAssertEqual(state["inputCount"] as? Int, 0, "No non-header-display-control inputs may render on unconfigured launch")
        XCTAssertEqual(state["mainInputCount"] as? Int, 0, "No inputs may render inside <main> on unconfigured launch")
        XCTAssertEqual(state["privateInputCount"] as? Int, 0, "No non-radio inputs/textareas/selects may render anywhere on unconfigured launch")
        XCTAssertEqual(state["emailInputCount"] as? Int, 0, "No email input may render on unconfigured launch")
        XCTAssertEqual(state["passwordInputCount"] as? Int, 0, "No password input may render on unconfigured launch")
        XCTAssertEqual(
            state["displayControlRadioCount"] as? Int,
            5,
            "Expected only the 5 accessibility-hidden header .display-controls radio mirrors"
        )

        for marker in Self.privateUIMarkers {
            XCTAssertFalse(bodyText.contains(marker), "Unexpected private UI marker on unconfigured launch: \(marker)")
        }

        XCTAssertEqual(state["cookie"] as? String, "")
        XCTAssertEqual(state["localStorageLength"] as? Int, 0)
        XCTAssertEqual(state["sessionStorageLength"] as? Int, 0)
        XCTAssertNil(try MobileKeychain.read(), "Unconfigured launch must hold no Keychain session credential")
    }

    func testEnforcesBridgeContractAndDeniedCapabilitiesOnUnconfiguredBuild() async throws {
        let (webView, _) = try await waitForHostedSetupWebView()
        let shouldTestCameraWithoutHardware = AVCaptureDevice.default(for: .video) == nil

        let auditScript = """
        const cap = window.Capacitor;
        const api = cap && cap.Plugins ? cap.Plugins.PosPayApi : null;
        const device = cap && cap.Plugins ? cap.Plugins.PosPayDevice : null;
        async function capture(fn) {
          try {
            const value = await fn();
            return { ok: true, value, keys: value && typeof value === 'object' ? Object.keys(value) : [] };
          } catch (err) {
            return { ok: false, code: err && err.code ? String(err.code) : '', message: err && err.message ? String(err.message) : '' };
          }
        }
        const headers = Array.isArray(cap && cap.PluginHeaders) ? cap.PluginHeaders.map((h) => h && h.name) : [];
        const nativeCfg = window.CapacitorNativeConfig || {};
        const out = {
          nativePlatform: Boolean(cap && cap.isNativePlatform && cap.isNativePlatform()),
          platform: cap && cap.getPlatform ? String(cap.getPlatform()) : '',
          httpPatchEnabled: Boolean(nativeCfg.httpEnabled),
          cookiesPatchEnabled: Boolean(nativeCfg.cookiesEnabled),
          apiHeaderPresent: headers.includes('PosPayApi'),
          deviceHeaderPresent: headers.includes('PosPayDevice'),
          httpHeaderPresent: headers.includes('CapacitorHttp'),
          cookiesHeaderPresent: headers.includes('CapacitorCookies'),
          apiAvailable: Boolean(cap && cap.isPluginAvailable && cap.isPluginAvailable('PosPayApi')),
          deviceAvailable: Boolean(cap && cap.isPluginAvailable && cap.isPluginAvailable('PosPayDevice')),
          httpAvailable: Boolean(cap && cap.isPluginAvailable && cap.isPluginAvailable('CapacitorHttp')),
          cookiesAvailable: Boolean(cap && cap.isPluginAvailable && cap.isPluginAvailable('CapacitorCookies')),
          configValid: await capture(() => api.configuration({ version: 1 })),
          configBadVersion: await capture(() => api.configuration({ version: 2 })),
          configExtraField: await capture(() => api.configuration({ version: 1, extra: 'denied' })),
          statusUnconfigured: await capture(() => api.status({ version: 1 })),
          branchUnconfigured: await capture(() => api.readBranch({
            version: 1,
            tenantId: '00000000-0000-4000-8000-000000000000',
            branchId: '00000000-0000-4000-8000-000000000001'
          })),
          cameraBadVersion: await capture(() => device.cameraPermission({ version: 2 })),
          cameraExtraField: await capture(() => device.cameraPermission({ version: 1, extra: 'denied' }))
        };
        if (checkNoCameraFallback) {
          out.cameraNoHardware = await capture(() => device.cameraPermission({ version: 1 }));
        }
        return JSON.stringify(out);
        """

        let result = try await callAsyncJSON(
            webView: webView,
            body: auditScript,
            arguments: ["checkNoCameraFallback": shouldTestCameraWithoutHardware]
        )

        XCTAssertEqual(result["nativePlatform"] as? Bool, true)
        XCTAssertEqual(result["platform"] as? String, "ios")
        XCTAssertEqual(result["httpPatchEnabled"] as? Bool, false)
        XCTAssertEqual(result["cookiesPatchEnabled"] as? Bool, false)
        XCTAssertEqual(result["apiHeaderPresent"] as? Bool, true)
        XCTAssertEqual(result["deviceHeaderPresent"] as? Bool, true)
        XCTAssertEqual(result["httpHeaderPresent"] as? Bool, false)
        XCTAssertEqual(result["cookiesHeaderPresent"] as? Bool, false)
        XCTAssertEqual(result["apiAvailable"] as? Bool, true)
        XCTAssertEqual(result["deviceAvailable"] as? Bool, true)
        XCTAssertEqual(result["httpAvailable"] as? Bool, false)
        XCTAssertEqual(result["cookiesAvailable"] as? Bool, false)

        let configValid = try XCTUnwrap(result["configValid"] as? [String: Any])
        XCTAssertEqual(configValid["ok"] as? Bool, true)
        let configValue = try XCTUnwrap(configValid["value"] as? [String: Any])
        XCTAssertEqual(configValue["configured"] as? Bool, false)
        XCTAssertEqual(configValid["keys"] as? [String], ["configured"])

        assertRejected(result["configBadVersion"], expectedCode: "MOBILE_VERSION_UNSUPPORTED")
        assertRejected(result["configExtraField"], expectedCode: "INVALID_REQUEST")
        assertRejected(result["statusUnconfigured"], expectedCode: "NOT_CONFIGURED")
        assertRejected(result["branchUnconfigured"], expectedCode: "NOT_CONFIGURED")
        assertRejected(result["cameraBadVersion"], expectedCode: "MOBILE_VERSION_UNSUPPORTED")
        assertRejected(result["cameraExtraField"], expectedCode: "INVALID_REQUEST")

        if shouldTestCameraWithoutHardware {
            let noCamera = try XCTUnwrap(result["cameraNoHardware"] as? [String: Any])
            XCTAssertEqual(noCamera["ok"] as? Bool, true)
            let payload = try XCTUnwrap(noCamera["value"] as? [String: Any])
            XCTAssertEqual(payload["granted"] as? Bool, false)
        }
    }

    func testBlocksRemoteNavigationProxyPathsAndRemoteFetchWithoutNetworking() async throws {
        let (webView, _) = try await waitForHostedSetupWebView()

        let schemeHandler = try XCTUnwrap(
            webView.configuration.urlSchemeHandler(forURLScheme: MobilePolicy.localScheme),
            "Expected BundledSchemeHandler registered for local capacitor scheme"
        )

        let blockedSchemeRequests: [(String, String)] = [
            ("GET", "capacitor://localhost/_capacitor_file_/etc/hosts"),
            ("GET", "capacitor://localhost/_capacitor_http_interceptor_?u=https://example.invalid/"),
            ("GET", "capacitor://localhost/../Info.plist"),
            ("GET", "capacitor://localhost/index.html?next=1"),
            ("POST", "capacitor://localhost/index.html")
        ]
        for (method, rawURL) in blockedSchemeRequests {
            var request = URLRequest(url: try XCTUnwrap(URL(string: rawURL)))
            request.httpMethod = method
            let task = TestURLSchemeTask(request: request)
            schemeHandler.webView(webView, start: task)
            XCTAssertNotNil(task.error, "Expected BundledSchemeHandler to reject \(method) \(rawURL)")
            XCTAssertFalse(task.finished, "Rejected scheme task must not finish: \(method) \(rawURL)")
        }

        let validEntryTask = TestURLSchemeTask(request: URLRequest(url: try XCTUnwrap(URL(string: "capacitor://localhost/index.html"))))
        schemeHandler.webView(webView, start: validEntryTask)
        XCTAssertNil(validEntryTask.error, "Expected packaged index.html to load locally")
        XCTAssertTrue(validEntryTask.finished, "Expected packaged index.html scheme task to finish")
        XCTAssertEqual((validEntryTask.response as? HTTPURLResponse)?.statusCode, 200)
        XCTAssertFalse(validEntryTask.receivedData.isEmpty)

        // Trigger a real remote top-level navigation request against the live WKWebView.
        // PosPayApiPlugin.shouldOverrideLoad cancels it in decidePolicyFor before any network or Safari open.
        let policyExpectation = XCTNSNotificationExpectation(
            name: Notification.Name("CapacitorDecidePolicyForNavigationActionNotification")
        )
        policyExpectation.handler = { notification in
            MainActor.assumeIsolated {
                guard let action = notification.object as? WKNavigationAction else { return false }
                return action.request.url?.host == "example.invalid"
            }
        }

        let remoteURL = try XCTUnwrap(URL(string: "https://example.invalid/"))
        _ = webView.load(URLRequest(url: remoteURL))
        await fulfillment(of: [policyExpectation], timeout: 5.0)

        let postNavigation = try await callAsyncJSON(
            webView: webView,
            body: """
            let fetchRejected = false;
            try {
              await fetch('https://example.invalid/probe');
            } catch (_err) {
              fetchRejected = true;
            }
            return JSON.stringify({
              fetchRejected,
              origin: window.location.origin,
              href: window.location.href,
              heading: (document.querySelector('main h1')?.textContent || '').trim()
            });
            """
        )

        XCTAssertTrue(MobilePolicy.isEntryPoint(webView.url), "WebView must remain at packaged local entry after blocked navigation")
        XCTAssertEqual(postNavigation["fetchRejected"] as? Bool, true)
        XCTAssertEqual(postNavigation["origin"] as? String, "capacitor://localhost")
        XCTAssertTrue(Self.setupTitles.contains(postNavigation["heading"] as? String ?? ""))
    }

    private func waitForHostedSetupWebView() async throws -> (WKWebView, [String: Any]) {
        let readyExpectation = expectation(description: "Packaged unconfigured setup screen rendered in hosted WKWebView")
        let probe = SetupProbe(expectation: readyExpectation)

        let timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { _ in
            Task { @MainActor [weak self, weak probe] in
                guard let self, let probe else { return }
                probe.poll(using: self.findHostedWebView())
            }
        }
        defer { timer.invalidate() }
        probe.poll(using: findHostedWebView())

        await fulfillment(of: [readyExpectation], timeout: Self.timeout)
        return (try XCTUnwrap(probe.matchedWebView), try XCTUnwrap(probe.matchedState))
    }

    private func callAsyncJSON(
        webView: WKWebView,
        body: String,
        arguments: [String: Any] = [:]
    ) async throws -> [String: Any] {
        let evalExpectation = expectation(description: "Bounded WKWebView async JavaScript evaluation")
        var evalResult: Result<Any, Error>?

        webView.callAsyncJavaScript(body, arguments: arguments, in: nil, contentWorld: .page) { result in
            evalResult = result
            evalExpectation.fulfill()
        }

        await fulfillment(of: [evalExpectation], timeout: Self.timeout)
        let rawValue = try XCTUnwrap(evalResult).get()
        let jsonString = try XCTUnwrap(rawValue as? String, "Expected JSON string from async JS evaluation")
        let data = Data(jsonString.utf8)
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func findHostedWebView() -> WKWebView? {
        for scene in UIApplication.shared.connectedScenes {
            guard let windowScene = scene as? UIWindowScene else { continue }
            for window in windowScene.windows {
                if let found = findWebView(in: window) {
                    return found
                }
            }
        }
        return nil
    }

    private func findWebView(in view: UIView) -> WKWebView? {
        if let webView = view as? WKWebView {
            return webView
        }
        for subview in view.subviews {
            if let found = findWebView(in: subview) {
                return found
            }
        }
        return nil
    }

    private func assertRejected(_ entry: Any?, expectedCode: String, file: StaticString = #filePath, line: UInt = #line) {
        guard let dict = entry as? [String: Any] else {
            XCTFail("Expected dictionary outcome for rejection \(expectedCode)", file: file, line: line)
            return
        }
        XCTAssertEqual(dict["ok"] as? Bool, false, "Expected rejection \(expectedCode)", file: file, line: line)
        XCTAssertEqual(dict["code"] as? String, expectedCode, file: file, line: line)
    }
}

private final class TestURLSchemeTask: NSObject, WKURLSchemeTask {
    let request: URLRequest
    private(set) var response: URLResponse?
    private(set) var receivedData = Data()
    private(set) var finished = false
    private(set) var error: Error?

    init(request: URLRequest) {
        self.request = request
        super.init()
    }

    func didReceive(_ response: URLResponse) {
        self.response = response
    }

    func didReceive(_ data: Data) {
        receivedData.append(data)
    }

    func didFinish() {
        finished = true
    }

    func didFailWithError(_ error: Error) {
        self.error = error
    }
}

@MainActor
private final class SetupProbe {
    private static let script = """
    (() => {
      try {
        const heading = (document.querySelector('main h1')?.textContent || '').trim();
        const bodyText = (document.body?.innerText || '').trim();
        const csp = document.querySelector('meta[http-equiv="Content-Security-Policy" i]')?.getAttribute('content') || '';
        const displayRadioSelector = 'header.app-header .display-controls [role="radiogroup"] input[type="radio"][aria-hidden="true"][tabindex="-1"]';
        const allInputs = Array.from(document.querySelectorAll('input'));
        const displayControlRadioCount = allInputs.filter((el) => el.matches(displayRadioSelector)).length;
        const inputCount = allInputs.filter((el) => !el.matches(displayRadioSelector)).length;
        return JSON.stringify({
          ready: document.readyState === 'complete' && heading.length > 0 && window.Capacitor !== undefined,
          origin: window.location.origin,
          protocol: window.location.protocol,
          href: window.location.href,
          csp,
          heading,
          bodyText,
          formCount: document.querySelectorAll('form').length,
          inputCount,
          displayControlRadioCount,
          mainInputCount: document.querySelectorAll('main input, main textarea, main select').length,
          privateInputCount: document.querySelectorAll('input:not([type="radio"]), textarea, select').length,
          emailInputCount: document.querySelectorAll('input[type="email"]').length,
          passwordInputCount: document.querySelectorAll('input[type="password"]').length,
          cookie: document.cookie,
          localStorageLength: window.localStorage.length,
          sessionStorageLength: window.sessionStorage.length
        });
      } catch (err) {
        return JSON.stringify({ ready: false, error: String(err) });
      }
    })()
    """

    private let expectation: XCTestExpectation
    private var evaluating = false
    private var fulfilled = false
    private(set) var matchedWebView: WKWebView?
    private(set) var matchedState: [String: Any]?

    init(expectation: XCTestExpectation) {
        self.expectation = expectation
    }

    func poll(using webView: WKWebView?) {
        guard !fulfilled, !evaluating, let webView else { return }
        evaluating = true
        webView.evaluateJavaScript(Self.script) { [weak self] value, _ in
            guard let self else { return }
            self.evaluating = false
            guard !self.fulfilled,
                  let text = value as? String,
                  let data = text.data(using: .utf8),
                  let parsed = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  parsed["ready"] as? Bool == true,
                  let heading = parsed["heading"] as? String,
                  HostTests.setupTitles.contains(heading) else { return }
            self.fulfilled = true
            self.matchedWebView = webView
            self.matchedState = parsed
            self.expectation.fulfill()
        }
    }
}

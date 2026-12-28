import SwiftUI
import Capacitor
import WebKit

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        PosPayBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

private final class PosPayBridgeViewController: CAPBridgeViewController {
    private let bundledAssets = Bundle.main.bundleURL.appendingPathComponent("public", isDirectory: true)

    override func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        descriptor.appLocation = bundledAssets
        descriptor.urlScheme = MobilePolicy.localScheme
        descriptor.urlHostname = MobilePolicy.localHost
        descriptor.serverURL = nil
        descriptor.errorPath = nil
        descriptor.appStartPath = nil
        descriptor.allowedNavigationHostnames = []
        descriptor.allowLinkPreviews = false
        descriptor.isWebDebuggable = false
        descriptor.loggingBehavior = .none
        descriptor.pluginConfigurations = [
            "CapacitorHttp": ["disabled": true, "enabled": false],
            "CapacitorCookies": ["disabled": true, "enabled": false]
        ]
        return descriptor
    }

    // Persisted Capacitor live-update paths are never used by a PosPay build.
    override func updateAppLocationIfNeeded() {}

    override func router() -> Router {
        BundledAssetRouter(root: bundledAssets)
    }

    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        let scheme = MobilePolicy.localScheme
        configuration.websiteDataStore = .nonPersistent()
        let handler = configuration.urlSchemeHandler(forURLScheme: scheme)
        configuration.setURLSchemeHandler(nil, forURLScheme: scheme)
        configuration.setURLSchemeHandler(BundledSchemeHandler(root: bundledAssets, handler: handler), forURLScheme: scheme)
        return super.webView(with: frame, configuration: configuration)
    }

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PosPayApiPlugin())
        bridge?.registerPluginInstance(PosPayDevicePlugin())
    }
}

private struct BundledAssetRouter: Router {
    let root: URL

    var basePath: String {
        get { root.path }
        // Capacitor's built-in WebView plugin can set a base path but cannot change the bundle.
        set {}
    }

    func route(for path: String) -> String {
        basePath + (path.isEmpty || path == "/" ? "/index.html" : path)
    }
}

private final class BundledSchemeHandler: NSObject, WKURLSchemeHandler {
    private let root: URL
    private let handler: (any WKURLSchemeHandler)?

    init(root: URL, handler: (any WKURLSchemeHandler)?) {
        self.root = root.resolvingSymlinksInPath()
        self.handler = handler
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard let handler, task.request.httpMethod == "GET",
              let path = MobilePolicy.localAssetPath(task.request.url), !CapacitorBridge.isInternalProxyPath(path),
              !path.split(separator: "/").contains(".."), !path.contains("\\") else {
            task.didFailWithError(URLError(.unsupportedURL))
            return
        }
        let file = root.appendingPathComponent(path == "/" ? "index.html" : String(path.dropFirst()))
            .resolvingSymlinksInPath()
        guard file.pathComponents.starts(with: root.pathComponents),
              (try? file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        handler.webView(webView, start: task)
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        handler?.webView(webView, stop: task)
    }
}

package systems.pospay.mobile;

import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.view.View;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.CapConfig;
import com.getcapacitor.JSObject;
import com.getcapacitor.MessageHandler;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.ServerPath;
import java.io.ByteArrayInputStream;
import java.util.Collections;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final String DOCUMENT = "_pospayNativeDocument";
    private long nextDocument;
    private volatile long document;
    private volatile boolean foreground;
    private boolean accountEnabled;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        AccountLink link = AccountLink.from(getIntent());
        setIntent(new Intent(Intent.ACTION_MAIN));
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        PosPayApi session = accountSession();
        if (session != null && link != null) session.receiveLink(link);
        if (accountEnabled && MobilePolicy.configured()) {
            getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    if (document == 0) {
                        moveTaskToBack(false);
                        return;
                    }
                    long current = document;
                    bridge.getWebView().evaluateJavascript(
                        "!document.dispatchEvent(new Event('pospay-back', { cancelable: true }))",
                        handled -> { if (!"true".equals(handled) && isCurrentDocument(current) && foreground) moveTaskToBack(false); }
                    );
                }
            });
        }
    }

    @Override
    protected void load() {
        config = new CapConfig.Builder(this)
            .setHostname("localhost")
            .setAndroidScheme("https")
            .setHTML5mode(false)
            .setAllowMixedContent(false)
            .setResolveServiceWorkerRequests(false)
            .setWebContentsDebuggingEnabled(false)
            .setLoggingEnabled(false)
            .setPluginsConfiguration(new JSObject()
                .put("CapacitorCookies", new JSObject().put("disabled", true))
                .put("CapacitorHttp", new JSObject().put("disabled", true))
                .put("SystemBars", new JSObject().put("disabled", true)))
            .create();
        bridgeBuilder.setServerPath(new ServerPath(ServerPath.PathType.ASSET_PATH, Bridge.DEFAULT_WEB_ASSET_DIR));
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            registerPlugin(PosPayApi.class);
            registerPlugin(PosPayDevice.class);
            registerPlugin(PosPayAccount.class);
            registerPlugin(PosPaySale.class);
            registerPlugin(PosPayDraft.class);
            registerPlugin(PosPayOperations.class);
            registerPlugin(PosPayRestaurant.class);
            registerPlugin(PosPayServices.class);
            registerPlugin(PosPayManagement.class);
            registerPlugin(PosPayPrint.class);
            accountEnabled = true;
        }
        super.load();
        WebView view = bridge.getWebView();
        // Capacitor falls back to an origin-blind interface if installing the message listener fails.
        view.removeJavascriptInterface("androidBridge");
        MessageHandler.Interceptor dispatch = bridge.getCallInterceptor("message");
        bridge.registerInterceptor("message", message -> {
            JSObject options = message.getJSObject("options");
            long current = document;
            if (current != 0 && allowedMethod(message) && options != null && !options.has(DOCUMENT)) {
                message.put("options", options.put(DOCUMENT, current));
                dispatch.intercept(message);
            }
        });
        bridge.registerInterceptor("js.error", message -> {});
        view.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        WebSettings settings = view.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setGeolocationEnabled(false);
        CookieManager.getInstance().setAcceptCookie(false);
        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) { request.deny(); }

            @Override
            public boolean onConsoleMessage(ConsoleMessage message) { return true; }
        });
        ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) { return blocked(); }
        });
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public boolean shouldOverrideUrlLoading(WebView webView, WebResourceRequest request) {
                return !request.isForMainFrame() || !localPage(request.getUrl());
            }

            @Override
            public void onPageStarted(WebView webView, String url, Bitmap favicon) {
                invalidateDraftRequests();
                invalidateOperationRequests();
                invalidatePrintRequests();
                if (!localPage(Uri.parse(url))) {
                    document = 0;
                    PosPayApi session = accountSession();
                    if (session != null) session.invalidateAccountRequests();
                    webView.stopLoading();
                    return;
                }
                document = ++nextDocument;
                PosPayApi session = accountSession();
                if (session != null) session.invalidateAccountRequests();
                super.onPageStarted(webView, url, favicon);
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView webView, WebResourceRequest request) {
                Uri url = request.getUrl();
                String path = url.getPath();
                List<String> segments = url.getPathSegments();
                if (!"GET".equals(request.getMethod()) || !localOrigin(url)
                    || (request.isForMainFrame() && !localPage(url)) || path == null
                    || path.startsWith(Bridge.CAPACITOR_FILE_START) || path.startsWith(Bridge.CAPACITOR_CONTENT_START)
                    || path.startsWith(Bridge.CAPACITOR_HTTP_INTERCEPTOR_START) || path.indexOf('\\') >= 0
                    || segments.contains(".") || segments.contains("..")) return blocked();
                WebResourceResponse asset = super.shouldInterceptRequest(webView, request);
                return asset == null ? blocked() : asset;
            }
        });
    }

    static long takeDocument(PluginCall call) {
        Object value = call.getData().remove(DOCUMENT);
        return value instanceof Long ? (Long) value : 0;
    }

    boolean isCurrentDocument(long value) {
        return value != 0 && value == document;
    }

    boolean isForeground() { return foreground; }

    private void invalidateDraftRequests() {
        PluginHandle handle = bridge == null ? null : bridge.getPlugin("PosPayDraft");
        if (handle != null) ((PosPayDraft) handle.getInstance()).invalidateRequests();
    }

    private void invalidateOperationRequests() {
        PluginHandle handle = bridge == null ? null : bridge.getPlugin("PosPayOperations");
        if (handle != null) ((PosPayOperations) handle.getInstance()).invalidateRequests();
    }

    private void invalidatePrintRequests() {
        PluginHandle handle = bridge == null ? null : bridge.getPlugin("PosPayPrint");
        if (handle != null) ((PosPayPrint) handle.getInstance()).invalidateRequests();
    }

    private PosPayApi accountSession() {
        if (bridge == null || !accountEnabled) return null;
        PluginHandle handle = bridge.getPlugin("PosPayApi");
        return handle == null ? null : (PosPayApi) handle.getInstance();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        AccountLink link = AccountLink.from(intent);
        super.onNewIntent(new Intent(Intent.ACTION_MAIN));
        if (link != null) {
            PosPayApi session = accountSession();
            if (session != null && MobilePolicy.configured()) {
                session.receiveLink(link);
                bridge.triggerDocumentJSEvent("pospay-link-change");
            }
        }
    }

    @Override
    public void onResume() {
        foreground = true;
        super.onResume();
        if (accountEnabled) bridge.triggerDocumentJSEvent("resume");
    }

    @Override
    public void onPause() {
        foreground = false;
        invalidateDraftRequests();
        invalidateOperationRequests();
        // Print is not invalidated here: the system print UI, the share sheet
        // and the OS permission prompt are handoffs, and a deliver that spans
        // them resolves on return (037-G).
        PosPayApi session = accountSession();
        if (session != null) {
            session.invalidateAccountRequests();
            bridge.triggerDocumentJSEvent("pause");
        }
        super.onPause();
    }

    private static boolean allowedMethod(JSObject message) {
        Object plugin = message.opt("pluginId");
        Object method = message.opt("methodName");
        if ("PosPayDevice".equals(plugin)) return "cameraPermission".equals(method) || "scan".equals(method);
        if ("PosPaySale".equals(plugin)) {
            return "state".equals(method) || "open".equals(method) || "sale".equals(method) || "close".equals(method)
                || "lookup".equals(method);
        }
        if ("PosPayDraft".equals(plugin) && method instanceof String) {
            switch ((String) method) {
                case "bind": case "list": case "save": case "reveal": case "quote":
                case "discard": case "lock": case "seal": case "supervisorLogin": case "supervisorList":
                case "reviewOpen": case "reviewCheck": case "reviewDiscard": case "reviewEnd": return true;
                default: return false;
            }
        }
        if ("PosPayOperations".equals(plugin) && method instanceof String) {
            switch ((String) method) {
                case "reserve": case "status": case "discover": case "close":
                case "externalStart": case "externalRecord": case "forget":
                case "confirm": case "pending":
                case "returnPrepare": case "returnPreview": case "returnConfirm": case "returnStatus": return true;
                default: return false;
            }
        }
        if ("PosPayRestaurant".equals(plugin) && method instanceof String) {
            switch ((String) method) {
                case "state": case "orderCreate": case "orderSend": case "orderStatus": case "splitOrder":
                case "kitchenState": case "kitchenAction": case "deliveryUpdate": return true;
                default: return false;
            }
        }
        if ("PosPayServices".equals(plugin) && method instanceof String) {
            switch ((String) method) {
                case "state": case "appointmentCreate": case "appointmentUpdate": case "appointmentStatus":
                case "serviceInvoice": case "productSale": case "workOrderCreate": case "workOrderUpdate":
                case "workOrderInvoice": case "vehicleCreate": case "vehicleUpdate": case "vehicleSale": return true;
                default: return false;
            }
        }
        if ("PosPayManagement".equals(plugin) && method instanceof String) {
            switch ((String) method) {
                case "state": case "teamUpdate": case "report": case "invoice": case "itemCreate":
                case "itemUpdate": case "stockCount": case "stockAdjust": case "stockTransfer":
                case "customerCreate": case "customerUpdate": case "statement": case "collect":
                case "outcome": return true;
                default: return false;
            }
        }
        if ("PosPayPrint".equals(plugin) && method instanceof String) {
            switch ((String) method) {
                case "list": case "deliver": return true;
                default: return false;
            }
        }
        if ("PosPayAccount".equals(plugin)) {
            return "context".equals(method) || "selectContext".equals(method) || "account".equals(method) || "pendingLink".equals(method);
        }
        if (!"PosPayApi".equals(plugin) || !(method instanceof String)) return false;
        switch ((String) method) {
            case "configuration": case "login": case "status": case "readBranch": case "logout": return true;
            default: return false;
        }
    }

    private static boolean localOrigin(Uri url) {
        return "https".equals(url.getScheme()) && "localhost".equals(url.getEncodedAuthority());
    }

    private static boolean localPage(Uri url) {
        String path = url.getEncodedPath();
        return localOrigin(url) && url.getEncodedQuery() == null
            && (path == null || path.isEmpty() || "/".equals(path) || "/index.html".equals(path));
    }

    private static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    @Override
    public void onDestroy() {
        document = 0;
        super.onDestroy();
    }
}

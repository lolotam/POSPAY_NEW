package systems.pospay.mobile;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import androidx.core.graphics.Insets;
import android.graphics.Typeface;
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
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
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
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
import okhttp3.MediaType;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.json.JSONException;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final String DOCUMENT = "_pospayNativeDocument";
    // A manifest is a small fixed-shape object; a larger answer is unavailable.
    private static final int MANIFEST_LIMIT = 4096;
    private long nextDocument;
    private volatile long document;
    private volatile boolean foreground;
    private boolean accountEnabled;
    private volatile boolean updateNoticeShown;
    private final Object updateCheckLock = new Object();
    private boolean updateCheckRunning;
    private boolean updateDismissed;
    private FrameLayout updateNoticeHost;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        AccountLink link = AccountLink.from(getIntent());
        setIntent(Intent.makeMainActivity(getComponentName()));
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
        checkForUpdate();
    }

    /**
     * Update check (037-H T048, FR-026): one quiet background read of the
     * first-party manifest; a higher approved version raises a localized
     * non-blocking notice, everything else stays silent and nothing here
     * touches the shift, drafts, operations or the page.
     */
    private void checkForUpdate() {
        if (!accountEnabled || !MobilePolicy.configured()) return;
        synchronized (updateCheckLock) {
            if (updateNoticeShown || updateDismissed || updateCheckRunning) return;
            updateCheckRunning = true;
        }
        Thread check = new Thread(this::loadUpdateNotice, "pospay-update-check");
        check.setDaemon(true);
        check.start();
    }

    private void loadUpdateNotice() {
        String url = null;
        String versionName = "";
        try {
            JSONObject manifest = readReleaseManifest();
            if (manifest != null) {
                url = Updates.approvedUrl(manifest,
                    Updates.installedCode(this), Updates.installerSha256(this));
                versionName = manifest.optString("versionName", "");
            }
        } catch (Exception unavailable) {
            // An unavailable, redirecting or malformed manifest never interrupts business use.
        } finally {
            synchronized (updateCheckLock) {
                updateCheckRunning = false;
            }
        }
        if (url == null) return;
        String approvedUrl = url;
        String approvedVersion = versionName;
        runOnUiThread(() -> showUpdateNotice(approvedUrl, approvedVersion));
    }

    /** The 200 manifest only; 204 answers "no approved update" and any other shape is unavailable. */
    private static JSONObject readReleaseManifest() throws IOException {
        try (Response response = MobileTransport.releaseManifestRequest().execute()) {
            int status = response.code();
            if (status != 200) return null;
            ResponseBody body = response.body();
            MediaType type = body == null ? null : body.contentType();
            if (type == null || !"application".equals(type.type()) || !"json".equals(type.subtype())
                || body.contentLength() > MANIFEST_LIMIT) return null;
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            try (InputStream input = body.byteStream()) {
                byte[] buffer = new byte[512];
                for (int count; (count = input.read(buffer)) != -1;) {
                    if (data.size() + count > MANIFEST_LIMIT) return null;
                    data.write(buffer, 0, count);
                }
            }
            return new JSONObject(new String(data.toByteArray(), StandardCharsets.UTF_8));
        } catch (JSONException malformed) {
            return null;
        }
    }

    /**
     * The notice reserves its measured height at the bottom of the page: the
     * WebView keeps the whole remaining area, so the page is never covered and
     * cannot be tapped through the notice. The host sits above the system bar
     * insets, consumes touches on its own strip, and dismissal removes the
     * host and restores the page to full height. Either choice leaves the
     * shift, drafts and pending operations untouched. There is no automatic
     * install and no browser unless the user taps the action.
     */
    void showUpdateNotice(String url, String versionName) {
        if (updateNoticeShown || updateDismissed || isFinishing() || isDestroyed()) return;
        FrameLayout content = findViewById(android.R.id.content);
        if (content == null) return;
        View contentRoot = content.getChildCount() > 0 ? content.getChildAt(0) : null;
        if (contentRoot == null || !(contentRoot.getLayoutParams() instanceof ViewGroup.MarginLayoutParams)) return;
        float density = getResources().getDisplayMetrics().density;
        int pad = Math.round(16 * density);
        int gap = Math.round(4 * density);

        LinearLayout notice = new LinearLayout(this);
        notice.setOrientation(LinearLayout.VERTICAL);
        notice.setPadding(pad, pad, pad, pad);
        notice.setBackgroundColor(0xFF222A35);
        notice.setElevation(8 * density);

        TextView title = new TextView(this);
        title.setText(R.string.update_notice_title);
        title.setTextColor(0xFFFFFFFF);
        title.setTextSize(16);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        notice.addView(title);

        TextView message = new TextView(this);
        message.setText(getString(R.string.update_notice_message, versionName));
        message.setTextColor(0xFFD9E0E8);
        message.setTextSize(14);
        message.setPadding(0, gap, 0, gap);
        notice.addView(message);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams row = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        Button update = new Button(this, null, android.R.attr.borderlessButtonStyle);
        update.setText(R.string.update_notice_action);
        update.setTextColor(0xFF8AB4F8);
        update.setOnClickListener(view -> openApprovedRelease(url));
        actions.addView(update, row);
        Button dismiss = new Button(this, null, android.R.attr.borderlessButtonStyle);
        dismiss.setText(R.string.update_notice_dismiss);
        dismiss.setTextColor(0xFFD9E0E8);
        dismiss.setOnClickListener(view -> dismissUpdateNotice());
        actions.addView(dismiss, new LinearLayout.LayoutParams(row));
        notice.addView(actions);

        FrameLayout host = new FrameLayout(this);
        host.setClickable(true);
        host.setFocusable(false);
        ViewCompat.setOnApplyWindowInsetsListener(host, (view, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(bars.left, 0, bars.right, bars.bottom);
            reserveNoticeSpace(host);
            return insets;
        });
        host.addView(notice, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));
        notice.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> reserveNoticeSpace(host));
        updateNoticeHost = host;
        updateNoticeShown = true;
        content.addView(host, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));
        host.requestApplyInsets();
        host.post(() -> reserveNoticeSpace(host));
    }

    private void reserveNoticeSpace(FrameLayout host) {
        if (updateNoticeHost != host || !(host.getParent() instanceof ViewGroup)) return;
        ViewGroup parent = (ViewGroup) host.getParent();
        View page = parent.getChildCount() > 0 && parent.getChildAt(0) != host ? parent.getChildAt(0) : null;
        View notice = host.getChildCount() == 0 ? null : host.getChildAt(0);
        if (page == null || notice == null || !(page.getLayoutParams() instanceof ViewGroup.MarginLayoutParams)) return;
        int height = notice.getHeight() > 0 ? notice.getHeight() : notice.getMeasuredHeight();
        if (height <= 0) return;
        int hostHeight = height + host.getPaddingTop() + host.getPaddingBottom();
        ViewGroup.MarginLayoutParams params = (ViewGroup.MarginLayoutParams) page.getLayoutParams();
        if (params.bottomMargin != hostHeight) {
            params.bottomMargin = hostHeight;
            page.setLayoutParams(params);
        }
    }

    private void dismissUpdateNotice() {
        updateDismissed = true;
        FrameLayout host = updateNoticeHost;
        updateNoticeHost = null;
        if (host == null || !(host.getParent() instanceof ViewGroup)) return;
        ViewGroup parent = (ViewGroup) host.getParent();
        parent.removeView(host);
        View page = parent.getChildCount() > 0 ? parent.getChildAt(0) : null;
        if (page != null && page.getLayoutParams() instanceof ViewGroup.MarginLayoutParams) {
            ViewGroup.MarginLayoutParams params = (ViewGroup.MarginLayoutParams) page.getLayoutParams();
            params.bottomMargin = 0;
            page.setLayoutParams(params);
        }
    }

    /**
     * Explicit user action only: hand the pinned link to an installed web
     * browser; the OS owns installation. The link is resolved to a browser
     * that handles all web data URIs (never an app-specific deep-link handler
     * with priority over https), and that browser's package is pinned on the
     * real URL. Without a browser nothing opens and the notice stays.
     */
    private void openApprovedRelease(String url) {
        Intent probe = new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.invalid/"));
        probe.addCategory(Intent.CATEGORY_BROWSABLE);
        String browser = browserPackage(getPackageManager()
            .queryIntentActivities(probe, PackageManager.MATCH_DEFAULT_ONLY | PackageManager.GET_RESOLVED_FILTER));
        if (browser == null) return;
        Intent intent = browserIntent(url, browser);
        try {
            if (getPackageManager().resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY) == null) return;
            startActivity(intent);
        } catch (ActivityNotFoundException | SecurityException noBrowser) {
            // Without a browser there is no handoff; the notice stays.
        }
    }

    /**
     * The first resolved activity whose filter handles all web data URIs
     * (http/https with no authority, path or scheme-specific restriction); a
     * deep-link handler for a specific host or path is never a browser.
     */
    static String browserPackage(List<ResolveInfo> candidates) {
        if (candidates == null) return null;
        for (ResolveInfo candidate : candidates) {
            if (candidate == null || candidate.activityInfo == null) continue;
            String packageName = candidate.activityInfo.packageName;
            if (packageName == null || packageName.isEmpty()) continue;
            if (handlesAllWebData(candidate.filter)) return packageName;
        }
        return null;
    }

    static boolean handlesAllWebData(android.content.IntentFilter filter) {
        if (filter == null || filter.countDataSchemes() == 0) return false;
        boolean web = false;
        for (int i = 0; i < filter.countDataSchemes(); i++) {
            String scheme = filter.getDataScheme(i);
            if ("http".equals(scheme) || "https".equals(scheme)) web = true;
        }
        return web && filter.countDataAuthorities() == 0 && filter.countDataPaths() == 0
            && filter.countDataSchemeSpecificParts() == 0;
    }

    static Intent browserIntent(String url, String browserPackage) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        intent.setPackage(browserPackage);
        return intent;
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
        // A check that could not reach the manifest (or was not offered yet)
        // retries on resume; a shown or dismissed notice is never replaced.
        checkForUpdate();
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

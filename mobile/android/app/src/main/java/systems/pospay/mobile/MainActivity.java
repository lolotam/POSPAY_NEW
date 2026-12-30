package systems.pospay.mobile;

import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import androidx.core.graphics.Insets;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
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
import java.util.Locale;
import okhttp3.MediaType;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.json.JSONException;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final String DOCUMENT = "_pospayNativeDocument";
    // A manifest is a small fixed-shape object; a larger answer is unavailable.
    private static final int MANIFEST_LIMIT = 4096;
    // How long a deferred version stays quiet before it is offered again on resume.
    static final long UPDATE_DEFER_COOLDOWN_MILLIS = 24L * 60 * 60 * 1000;
    private long nextDocument;
    private volatile long document;
    private volatile boolean foreground;
    private boolean accountEnabled;
    private volatile boolean updateNoticeShown;
    private final Object updateCheckLock = new Object();
    private boolean updateCheckRunning;
    private boolean updateOpenPending;
    private long dismissedUpdateCode;
    private long dismissedUpdateAt;
    private FrameLayout updateNoticeHost;
    private LinearLayout updateNoticeContent;
    private TextView updateNoticeTitle;
    private TextView updateNoticeMessageView;
    private Button updateNoticeAction;
    private Button updateNoticeDismissButton;
    private String updateNoticeVersionName = "";
    private long updateNoticeCode;
    private NoticePresentation noticePresentation;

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
     * touches the shift, drafts, operations or the page. Rechecked on resume
     * after a dismissal, where the offer decision is version-scoped.
     */
    private void checkForUpdate() {
        if (!accountEnabled || !MobilePolicy.configured()) return;
        synchronized (updateCheckLock) {
            if (updateOpenPending || updateCheckRunning) return;
            updateCheckRunning = true;
        }
        FrameLayout previous = updateNoticeHost;
        Thread check = new Thread(() -> loadUpdateNotice(previous), "pospay-update-check");
        check.setDaemon(true);
        check.start();
    }

    private void loadUpdateNotice(FrameLayout previous) {
        String url = null;
        String versionName = "";
        long versionCode = 0;
        try {
            JSONObject manifest = readReleaseManifest();
            if (manifest != null) {
                url = Updates.approvedUrl(manifest,
                    Updates.installedCode(this), Updates.installerSha256(this));
                versionName = manifest.optString("versionName", "");
                Object offered = manifest.opt("versionCode");
                if (offered instanceof Integer) versionCode = (Integer) offered;
                else if (offered instanceof Long) versionCode = (Long) offered;
            }
        } catch (Exception unavailable) {
            // An unavailable, redirecting or malformed manifest never interrupts business use.
        } finally {
            synchronized (updateCheckLock) {
                updateCheckRunning = false;
            }
        }
        if (url == null || versionCode <= 0) return;
        String approvedUrl = url;
        String approvedVersion = versionName;
        long approvedCode = versionCode;
        runOnUiThread(() -> {
            if (previous != updateNoticeHost || updateOpenPending || isDestroyed() || isFinishing()) return;
            if (previous != null) {
                if (approvedCode == updateNoticeCode && approvedVersion.equals(updateNoticeVersionName)) return;
                removeUpdateNotice();
            }
            offerUpdate(approvedUrl, approvedVersion, approvedCode, SystemClock.elapsedRealtime());
        });
    }

    /**
     * An approved higher version is offered unless the user deferred that same
     * version and its cooldown has not elapsed. A newer approved version is
     * never suppressed, and once the cooldown elapses the deferred offer comes
     * back so the user can choose again.
     */
    void offerUpdate(String url, String versionName, long versionCode, long now) {
        if (url == null || url.isEmpty() || versionCode <= 0) return;
        if (!deferralAllowsOffer(versionCode, now)) return;
        showUpdateNotice(url, versionName, versionCode, now);
    }

    private boolean deferralAllowsOffer(long offeredCode, long now) {
        if (dismissedUpdateCode == 0) return true;
        if (offeredCode > dismissedUpdateCode) return true;
        return now - dismissedUpdateAt >= UPDATE_DEFER_COOLDOWN_MILLIS;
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
     * insets, consumes touches on its own strip, hides and gives the space
     * back while the keyboard (IME) is visible, and dismissal removes the host
     * and restores the page to full height. Its language, direction and
     * resolved light/dark follow the live web page (mobile/src/i18n and
     * app.css), with the device as fallback. Either choice leaves the shift,
     * drafts and pending operations untouched. There is no automatic install
     * and no browser unless the user taps the action.
     */
    private void showUpdateNotice(String url, String versionName, long versionCode, long now) {
        if (updateNoticeShown || isFinishing() || isDestroyed()) return;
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
        notice.setElevation(8 * density);

        TextView title = new TextView(this);
        title.setText(R.string.update_notice_title);
        title.setTextSize(16);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        notice.addView(title);

        TextView message = new TextView(this);
        message.setText(getString(R.string.update_notice_message, versionName));
        message.setTextSize(14);
        message.setPadding(0, gap, 0, gap);
        notice.addView(message);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams row = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        Button update = new Button(this, null, android.R.attr.borderlessButtonStyle);
        update.setText(R.string.update_notice_action);
        update.setOnClickListener(view -> requestApprovedRelease(url));
        actions.addView(update, row);
        Button dismiss = new Button(this, null, android.R.attr.borderlessButtonStyle);
        dismiss.setText(R.string.update_notice_dismiss);
        dismiss.setOnClickListener(view -> dismissUpdateNotice());
        actions.addView(dismiss, new LinearLayout.LayoutParams(row));
        notice.addView(actions);

        FrameLayout host = new FrameLayout(this);
        host.setClickable(true);
        host.setFocusable(false);
        ViewCompat.setOnApplyWindowInsetsListener(host, (view, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            if (ime.bottom > 0) {
                // The keyboard owns the bottom of the screen: hide the host
                // and give the page its full height back.
                view.setPadding(0, 0, 0, 0);
                if (notice.getVisibility() != View.GONE) notice.setVisibility(View.GONE);
                if (view.getVisibility() != View.GONE) view.setVisibility(View.GONE);
                releaseNoticeSpace(host);
            } else {
                view.setPadding(bars.left, 0, bars.right, bars.bottom);
                if (notice.getVisibility() != View.VISIBLE) notice.setVisibility(View.VISIBLE);
                if (view.getVisibility() != View.VISIBLE) view.setVisibility(View.VISIBLE);
                reserveNoticeSpace(host);
            }
            return insets;
        });
        host.addView(notice, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));
        notice.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> reserveNoticeSpace(host));
        updateNoticeHost = host;
        updateNoticeContent = notice;
        updateNoticeTitle = title;
        updateNoticeMessageView = message;
        updateNoticeAction = update;
        updateNoticeDismissButton = dismiss;
        updateNoticeVersionName = versionName;
        updateNoticeCode = versionCode;
        updateNoticeShown = true;
        noticePresentation = null;
        applyNoticePresentation(devicePresentation());
        content.addView(host, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));
        host.requestApplyInsets();
        host.post(() -> reserveNoticeSpace(host));
        refreshNoticePresentation();
    }

    private void reserveNoticeSpace(FrameLayout host) {
        if (updateNoticeHost != host || !(host.getParent() instanceof ViewGroup)) return;
        ViewGroup parent = (ViewGroup) host.getParent();
        View page = parent.getChildCount() > 0 && parent.getChildAt(0) != host ? parent.getChildAt(0) : null;
        View notice = host.getChildCount() == 0 ? null : host.getChildAt(0);
        if (page == null || notice == null || !(page.getLayoutParams() instanceof ViewGroup.MarginLayoutParams)) return;
        if (notice.getVisibility() != View.VISIBLE) {
            setPageBottomMargin(page, 0);
            return;
        }
        int height = notice.getHeight() > 0 ? notice.getHeight() : notice.getMeasuredHeight();
        if (height <= 0) return;
        setPageBottomMargin(page, height + host.getPaddingTop() + host.getPaddingBottom());
    }

    private void releaseNoticeSpace(FrameLayout host) {
        if (updateNoticeHost != host || !(host.getParent() instanceof ViewGroup)) return;
        ViewGroup parent = (ViewGroup) host.getParent();
        View page = parent.getChildCount() > 0 && parent.getChildAt(0) != host ? parent.getChildAt(0) : null;
        if (page != null && page.getLayoutParams() instanceof ViewGroup.MarginLayoutParams) setPageBottomMargin(page, 0);
    }

    private static void setPageBottomMargin(View page, int bottom) {
        ViewGroup.MarginLayoutParams params = (ViewGroup.MarginLayoutParams) page.getLayoutParams();
        if (params.bottomMargin != bottom) {
            params.bottomMargin = bottom;
            page.setLayoutParams(params);
        }
    }

    private void dismissUpdateNotice() {
        dismissedUpdateCode = updateNoticeCode;
        dismissedUpdateAt = SystemClock.elapsedRealtime();
        removeUpdateNotice();
    }

    private void removeUpdateNotice() {
        FrameLayout host = updateNoticeHost;
        if (host != null) host.removeCallbacks(presentationRefresh);
        updateNoticeHost = null;
        updateNoticeShown = false;
        updateNoticeContent = null;
        updateNoticeTitle = null;
        updateNoticeMessageView = null;
        updateNoticeAction = null;
        updateNoticeDismissButton = null;
        updateNoticeVersionName = "";
        updateNoticeCode = 0;
        noticePresentation = null;
        if (host == null || !(host.getParent() instanceof ViewGroup)) return;
        ViewGroup parent = (ViewGroup) host.getParent();
        parent.removeView(host);
        View page = parent.getChildCount() > 0 ? parent.getChildAt(0) : null;
        if (page != null && page.getLayoutParams() instanceof ViewGroup.MarginLayoutParams) setPageBottomMargin(page, 0);
    }

    private static final class NoticePresentation {
        final boolean arabic;
        final boolean rtl;
        final boolean dark;

        NoticePresentation(boolean arabic, boolean rtl, boolean dark) {
            this.arabic = arabic;
            this.rtl = rtl;
            this.dark = dark;
        }
    }

    // Read-only probe of the web page's resolved presentation: the locale and
    // direction its i18n provider set on the root, and the resolved color
    // scheme from app.css (explicit data-theme, else the system preference).
    private static final String PRESENTATION_PROBE =
        "(function(){try{var r=document.documentElement;var t=r.getAttribute('data-theme')||'';"
        + "var s='';try{s=String(getComputedStyle(r).colorScheme||'')}catch(e){}"
        + "var d=t==='dark';if(t!=='dark'&&t!=='light'){d=s.indexOf('dark')>=0"
        + "||(s===''&&!!window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)}"
        + "return {lang:String(r.lang||''),dir:String(r.dir||''),dark:!!d}}catch(e){return null}})()";

    private NoticePresentation devicePresentation() {
        Configuration configuration = getResources().getConfiguration();
        String language = configuration.getLocales().isEmpty()
            ? "" : configuration.getLocales().get(0).getLanguage();
        boolean arabic = "ar".equals(language);
        boolean dark = (configuration.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        return new NoticePresentation(arabic, arabic, dark);
    }

    // In-page preference changes do not trigger Android focus or lifecycle events.
    private final Runnable presentationRefresh = this::refreshNoticePresentation;

    private void refreshNoticePresentation() {
        FrameLayout host = updateNoticeHost;
        if (host == null || !foreground || bridge == null || isDestroyed()) return;
        WebView view = bridge.getWebView();
        if (view == null) return;
        host.removeCallbacks(presentationRefresh);
        view.evaluateJavascript(PRESENTATION_PROBE, value -> {
            if (host != updateNoticeHost || !foreground || isDestroyed()) return;
            host.removeCallbacks(presentationRefresh);
            host.postDelayed(presentationRefresh, 250);
            if (value == null || "null".equals(value)) return;
            try {
                JSONObject state = new JSONObject(value);
                NoticePresentation current = noticePresentation != null ? noticePresentation : devicePresentation();
                String lang = state.optString("lang", "");
                String dir = state.optString("dir", "");
                boolean arabic = "ar".equals(lang) || "en".equals(lang) ? "ar".equals(lang) : current.arabic;
                boolean rtl = "rtl".equals(dir) || "ltr".equals(dir) ? "rtl".equals(dir) : arabic;
                boolean dark = state.optBoolean("dark", current.dark);
                if (arabic != current.arabic || rtl != current.rtl || dark != current.dark) {
                    applyNoticePresentation(new NoticePresentation(arabic, rtl, dark));
                }
            } catch (JSONException malformed) {
                // A malformed probe answer keeps the current presentation.
            }
        });
    }

    // Colors are the app.css tokens for each resolved scheme.
    private void applyNoticePresentation(NoticePresentation presentation) {
        noticePresentation = presentation;
        if (updateNoticeContent == null) return;
        Configuration configuration = new Configuration(getResources().getConfiguration());
        configuration.setLocale(presentation.arabic ? new Locale("ar") : Locale.ENGLISH);
        Context localized = createConfigurationContext(configuration);
        updateNoticeTitle.setText(localized.getString(R.string.update_notice_title));
        updateNoticeMessageView.setText(localized.getString(R.string.update_notice_message, updateNoticeVersionName));
        updateNoticeAction.setText(localized.getString(R.string.update_notice_action));
        updateNoticeDismissButton.setText(localized.getString(R.string.update_notice_dismiss));
        updateNoticeContent.setBackgroundColor(presentation.dark ? 0xFF142835 : 0xFFFFFFFF);
        updateNoticeTitle.setTextColor(presentation.dark ? 0xFFF0F7FA : 0xFF142E3E);
        updateNoticeMessageView.setTextColor(presentation.dark ? 0xFFC1D3DC : 0xFF415967);
        updateNoticeAction.setTextColor(presentation.dark ? 0xFF83E0D1 : 0xFF076F69);
        updateNoticeDismissButton.setTextColor(presentation.dark ? 0xFFF0F7FA : 0xFF142E3E);
        updateNoticeContent.setLayoutDirection(presentation.rtl ? View.LAYOUT_DIRECTION_RTL : View.LAYOUT_DIRECTION_LTR);
    }

    /**
     * Explicit user action only: before any handoff the same approved offer is
     * revalidated against a fresh manifest read, off the main thread, and the
     * browser opens only while the app is still in the foreground and only
     * when the fresh answer names the exact same approved link. A replacement
     * requires its own explicit tap.
     */
    private void requestApprovedRelease(String url) {
        FrameLayout requestedHost = updateNoticeHost;
        if (!foreground || requestedHost == null || url == null || url.isEmpty()) return;
        synchronized (updateCheckLock) {
            if (updateOpenPending) return;
            updateOpenPending = true;
        }
        new Thread(() -> {
            JSONObject response = null;
            try {
                response = readReleaseManifest();
            } catch (Exception unavailable) {
                // An unavailable manifest opens nothing.
            }
            JSONObject fresh = response;
            long installedCode = Updates.installedCode(this);
            String signer = Updates.installerSha256(this);
            runOnUiThread(() -> {
                synchronized (updateCheckLock) {
                    updateOpenPending = false;
                }
                if (requestedHost != updateNoticeHost || isFinishing() || isDestroyed()) return;
                String approved = reconcileOffer(fresh, installedCode, signer, url);
                if (foreground && approved != null) openApprovedRelease(approved);
            });
        }, "pospay-update-open").start();
    }

    String reconcileOffer(JSONObject fresh, long installedCode, String signer, String tappedUrl) {
        String approved = revalidatedOffer(fresh, installedCode, signer, tappedUrl);
        if (approved != null && fresh.optLong("versionCode") == updateNoticeCode) return approved;
        removeUpdateNotice();
        String replacement = Updates.approvedUrl(fresh, installedCode, signer);
        if (replacement != null) {
            offerUpdate(replacement, fresh.optString("versionName"), fresh.optLong("versionCode"), SystemClock.elapsedRealtime());
        }
        return null;
    }

    /** The fresh manifest must still approve the exact offer the user tapped. */
    static String revalidatedOffer(JSONObject manifest, long installedCode, String installedSignerSha256, String offeredUrl) {
        String approved = Updates.approvedUrl(manifest, installedCode, installedSignerSha256);
        return approved != null && approved.equals(offeredUrl) ? approved : null;
    }

    /**
     * Hand the revalidated pinned link to an installed web browser; the OS
     * owns installation. The link is resolved to a browser that handles all
     * web data URIs (never an app-specific deep-link handler with priority
     * over https), and that browser activity is pinned by exact component on
     * the real URL. Without a browser nothing opens and the notice stays.
     */
    private void openApprovedRelease(String url) {
        Intent probe = new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.invalid/"));
        probe.addCategory(Intent.CATEGORY_BROWSABLE);
        ResolveInfo browser = updateBrowser(getPackageManager()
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
    static ResolveInfo updateBrowser(List<ResolveInfo> candidates) {
        if (candidates == null) return null;
        for (ResolveInfo candidate : candidates) {
            if (candidate == null || candidate.activityInfo == null) continue;
            if (candidate.activityInfo.packageName == null || candidate.activityInfo.name == null) continue;
            if (handlesAllWebData(candidate.filter)) return candidate;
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

    static Intent browserIntent(String url, ResolveInfo browser) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        intent.setComponent(new ComponentName(browser.activityInfo.packageName, browser.activityInfo.name));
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
        // Revalidate on resume: a check that could not reach the manifest
        // retries, and a deferred offer returns once its cooldown elapsed.
        checkForUpdate();
        refreshNoticePresentation();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) refreshNoticePresentation();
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

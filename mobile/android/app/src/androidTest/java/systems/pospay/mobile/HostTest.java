package systems.pospay.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.test.ext.junit.rules.ActivityScenarioRule;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.CapConfig;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Runtime host tests against the actual MainActivity, Capacitor Bridge and WebView
 * on the default unconfigured build (no remote API origin, no network, no secrets).
 */
@RunWith(AndroidJUnit4.class)
public class HostTest {
    private static final long TIMEOUT_SECONDS = 10L;
    private static final long POLL_INTERVAL_MS = 100L;
    private static final List<String> SETUP_TITLES = Arrays.asList(
        "Setup required",
        "\u064a\u0644\u0632\u0645 \u0625\u0639\u062f\u0627\u062f \u0627\u0644\u062a\u0637\u0628\u064a\u0642"
    );
    private static final List<String> SETUP_NOT_CONFIGURED = Arrays.asList(
        "This device is not connected to a PosPay service yet. Ask your administrator to set up the app, then open it again.",
        "\u0644\u0645 \u064a\u064f\u0636\u0628\u0637 \u0627\u062a\u0635\u0627\u0644 \u0647\u0630\u0627 \u0627\u0644\u062c\u0647\u0627\u0632 \u0628\u062e\u062f\u0645\u0629 PosPay \u0628\u0639\u062f. \u0627\u0637\u0644\u0628 \u0645\u0646 \u0627\u0644\u0645\u0633\u0624\u0648\u0644 \u0625\u0639\u062f\u0627\u062f \u0627\u0644\u062a\u0637\u0628\u064a\u0642\u060c \u062b\u0645 \u0627\u0641\u062a\u062d\u0647 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649."
    );
    private static final List<String> SETUP_NOTICES = Arrays.asList(
        "Signing in stays unavailable until setup is complete.",
        "\u064a\u0628\u0642\u0649 \u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062f\u062e\u0648\u0644 \u063a\u064a\u0631 \u0645\u062a\u0627\u062d \u0625\u0644\u0649 \u0623\u0646 \u064a\u0643\u062a\u0645\u0644 \u0627\u0644\u0625\u0639\u062f\u0627\u062f."
    );
    private static final List<String> PRIVATE_UI_MARKERS = Arrays.asList(
        "Sign in to PosPay",
        "\u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062f\u062e\u0648\u0644 \u0625\u0644\u0649 PosPay",
        "You are signed in",
        "\u0623\u0646\u062a \u0645\u0633\u062c\u0651\u0644 \u0627\u0644\u062f\u062e\u0648\u0644",
        "Verify branch access",
        "\u0627\u0644\u062a\u062d\u0642\u0642 \u0645\u0646 \u0627\u0644\u0648\u0635\u0648\u0644 \u0625\u0644\u0649 \u0641\u0631\u0639",
        "Sign out",
        "\u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062e\u0631\u0648\u062c",
        "Enable camera",
        "\u062a\u0641\u0639\u064a\u0644 \u0627\u0644\u0643\u0627\u0645\u064a\u0631\u0627",
        "Manual barcode entry",
        "\u0625\u062f\u062e\u0627\u0644 \u0627\u0644\u0628\u0627\u0631\u0643\u0648\u062f \u064a\u062f\u0648\u064a\u0627\u064b"
    );

    @Rule
    public final ActivityScenarioRule<MainActivity> activityRule = new ActivityScenarioRule<>(MainActivity.class);

    @Test
    public void launchesPackagedSetupWithoutCredentialsOrPrivateUi() throws Exception {
        Context appContext = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("systems.pospay.mobile", appContext.getPackageName());
        assertEquals("", BuildConfig.POSPAY_MOBILE_API_ORIGIN);
        assertFalse(MobilePolicy.acceptsOrigin(BuildConfig.POSPAY_MOBILE_API_ORIGIN));

        JSONObject state = waitForSetupScreen();

        AtomicReference<String> nativeUrl = new AtomicReference<>();
        activityRule.getScenario().onActivity(activity -> {
            Bridge bridge = activity.getBridge();
            assertNotNull("Expected Capacitor Bridge on MainActivity", bridge);
            WebView webView = bridge.getWebView();
            assertNotNull("Expected WebView on Capacitor Bridge", webView);
            nativeUrl.set(webView.getUrl());
        });

        assertTrue("Expected packaged local WebView URL, got: " + nativeUrl.get(), isLocalEntryUrl(nativeUrl.get()));
        assertEquals("https://localhost", state.getString("origin"));
        assertEquals("https:", state.getString("protocol"));

        String csp = state.getString("csp");
        assertTrue("Expected runtime CSP connect-src 'none': " + csp, csp.contains("connect-src 'none'"));
        assertTrue("Expected runtime CSP frame-src 'none': " + csp, csp.contains("frame-src 'none'"));

        String heading = state.getString("heading");
        assertTrue("Expected localized setup heading, got: " + heading, SETUP_TITLES.contains(heading));

        String bodyText = state.getString("bodyText");
        boolean hasNotConfiguredCopy = false;
        for (String expectedCopy : SETUP_NOT_CONFIGURED) {
            if (bodyText.contains(expectedCopy)) {
                hasNotConfiguredCopy = true;
                break;
            }
        }
        assertTrue("Expected setup.notConfigured copy proving bridge returned configured:false", hasNotConfiguredCopy);

        boolean hasSetupNotice = false;
        for (String expectedNotice : SETUP_NOTICES) {
            if (bodyText.contains(expectedNotice)) {
                hasSetupNotice = true;
                break;
            }
        }
        assertTrue("Expected setup notice indicating sign-in is unavailable", hasSetupNotice);

        assertEquals("No form may render on unconfigured launch", 0, state.getInt("formCount"));
        assertEquals("No non-header-display-control inputs may render on unconfigured launch", 0, state.getInt("inputCount"));
        assertEquals("No inputs may render inside <main> on unconfigured launch", 0, state.getInt("mainInputCount"));
        assertEquals("No non-radio inputs/textareas/selects may render anywhere on unconfigured launch", 0, state.getInt("privateInputCount"));
        assertEquals("No email input may render on unconfigured launch", 0, state.getInt("emailInputCount"));
        assertEquals("No password input may render on unconfigured launch", 0, state.getInt("passwordInputCount"));
        assertEquals(
            "Expected only the 5 accessibility-hidden header .display-controls radio mirrors",
            5,
            state.getInt("displayControlRadioCount")
        );

        for (String marker : PRIVATE_UI_MARKERS) {
            assertFalse("Unexpected private UI marker on unconfigured launch: " + marker, bodyText.contains(marker));
        }

        assertEquals("", state.getString("cookie"));
        assertEquals(0, state.getInt("localStorageLength"));
        assertEquals(0, state.getInt("sessionStorageLength"));
        assertNull("Unconfigured launch must hold no native session credential", new SessionVault(appContext).read());
    }

    @Test
    public void enforcesHardenedBridgeAndDeniedCapabilitiesOnUnconfiguredBuild() throws Exception {
        waitForSetupScreen();

        AtomicBoolean webPermissionDenied = new AtomicBoolean(false);
        AtomicBoolean webPermissionGranted = new AtomicBoolean(false);

        activityRule.getScenario().onActivity(activity -> {
            Bridge bridge = activity.getBridge();
            assertNotNull(bridge);

            CapConfig config = bridge.getConfig();
            assertNull("Packaged build must not set serverUrl", config.getServerUrl());
            assertFalse("WebView debugging must stay disabled", config.isWebContentsDebuggingEnabled());
            assertFalse("Mixed content must stay disabled", config.isMixedContentAllowed());
            assertEquals(Collections.singleton("https://localhost"), bridge.getAllowedOriginRules());

            assertNotNull("PosPayApi plugin must be registered", bridge.getPlugin("PosPayApi"));
            assertNotNull("PosPayDevice plugin must be registered", bridge.getPlugin("PosPayDevice"));
            assertNull("CapacitorHttp must stay disabled", bridge.getPlugin("CapacitorHttp"));
            assertNull("CapacitorCookies must stay disabled", bridge.getPlugin("CapacitorCookies"));
            assertNull("SystemBars must stay disabled", bridge.getPlugin("SystemBars"));

            WebView webView = bridge.getWebView();
            WebSettings settings = webView.getSettings();
            assertFalse(settings.getAllowFileAccess());
            assertFalse(settings.getAllowContentAccess());
            assertEquals(WebSettings.MIXED_CONTENT_NEVER_ALLOW, settings.getMixedContentMode());
            assertFalse(settings.getJavaScriptCanOpenWindowsAutomatically());
            assertFalse(settings.supportMultipleWindows());
            assertFalse(CookieManager.getInstance().acceptCookie());

            WebChromeClient chromeClient = webView.getWebChromeClient();
            assertNotNull("Expected custom WebChromeClient", chromeClient);
            chromeClient.onPermissionRequest(new PermissionRequest() {
                @Override
                public Uri getOrigin() {
                    return Uri.parse("https://localhost/");
                }

                @Override
                public String[] getResources() {
                    return new String[] {
                        PermissionRequest.RESOURCE_VIDEO_CAPTURE,
                        PermissionRequest.RESOURCE_AUDIO_CAPTURE
                    };
                }

                @Override
                public void grant(String[] resources) {
                    webPermissionGranted.set(true);
                }

                @Override
                public void deny() {
                    webPermissionDenied.set(true);
                }
            });
        });

        assertTrue("WebChromeClient must deny WebView media permission requests", webPermissionDenied.get());
        assertFalse("WebChromeClient must never grant WebView media permission requests", webPermissionGranted.get());

        String bridgeAuditScript =
            "(async () => {"
                + "const cap = window.Capacitor;"
                + "const api = cap && cap.Plugins ? cap.Plugins.PosPayApi : null;"
                + "const device = cap && cap.Plugins ? cap.Plugins.PosPayDevice : null;"
                + "async function capture(fn) {"
                + "  try {"
                + "    const value = await fn();"
                + "    return { ok: true, value, keys: value && typeof value === 'object' ? Object.keys(value) : [] };"
                + "  } catch (err) {"
                + "    return { ok: false, code: err && err.code ? String(err.code) : '', message: err && err.message ? String(err.message) : '' };"
                + "  }"
                + "}"
                + "const headers = Array.isArray(cap && cap.PluginHeaders) ? cap.PluginHeaders.map((h) => h && h.name) : [];"
                + "const nativeCfg = window.CapacitorNativeConfig || {};"
                + "return {"
                + "  nativePlatform: Boolean(cap && cap.isNativePlatform && cap.isNativePlatform()),"
                + "  platform: cap && cap.getPlatform ? String(cap.getPlatform()) : '',"
                + "  httpPatchEnabled: Boolean(nativeCfg.httpEnabled),"
                + "  cookiesPatchEnabled: Boolean(nativeCfg.cookiesEnabled),"
                + "  apiHeaderPresent: headers.includes('PosPayApi'),"
                + "  deviceHeaderPresent: headers.includes('PosPayDevice'),"
                + "  httpHeaderPresent: headers.includes('CapacitorHttp'),"
                + "  cookiesHeaderPresent: headers.includes('CapacitorCookies'),"
                + "  apiAvailable: Boolean(cap && cap.isPluginAvailable && cap.isPluginAvailable('PosPayApi')),"
                + "  deviceAvailable: Boolean(cap && cap.isPluginAvailable && cap.isPluginAvailable('PosPayDevice')),"
                + "  httpAvailable: Boolean(cap && cap.isPluginAvailable && cap.isPluginAvailable('CapacitorHttp')),"
                + "  cookiesAvailable: Boolean(cap && cap.isPluginAvailable && cap.isPluginAvailable('CapacitorCookies')),"
                + "  configValid: await capture(() => api.configuration({ version: 1 })),"
                + "  configBadVersion: await capture(() => api.configuration({ version: 2 })),"
                + "  configExtraField: await capture(() => api.configuration({ version: 1, extra: 'denied' })),"
                + "  statusUnconfigured: await capture(() => api.status({ version: 1 })),"
                + "  branchUnconfigured: await capture(() => api.readBranch({ version: 1, tenantId: '00000000-0000-4000-8000-000000000000', branchId: '00000000-0000-4000-8000-000000000001' })),"
                + "  cameraBadVersion: await capture(() => device.cameraPermission({ version: 2 })),"
                + "  cameraExtraField: await capture(() => device.cameraPermission({ version: 1, extra: 'denied' }))"
                + "};"
                + "})()";

        JSONObject result = evaluateAsyncJson(bridgeAuditScript);
        assertTrue(result.getBoolean("nativePlatform"));
        assertEquals("android", result.getString("platform"));
        assertFalse(result.getBoolean("httpPatchEnabled"));
        assertFalse(result.getBoolean("cookiesPatchEnabled"));
        assertTrue(result.getBoolean("apiHeaderPresent"));
        assertTrue(result.getBoolean("deviceHeaderPresent"));
        assertFalse(result.getBoolean("httpHeaderPresent"));
        assertFalse(result.getBoolean("cookiesHeaderPresent"));
        assertTrue(result.getBoolean("apiAvailable"));
        assertTrue(result.getBoolean("deviceAvailable"));
        assertFalse(result.getBoolean("httpAvailable"));
        assertFalse(result.getBoolean("cookiesAvailable"));

        JSONObject configValid = result.getJSONObject("configValid");
        assertTrue(configValid.getBoolean("ok"));
        assertFalse(configValid.getJSONObject("value").getBoolean("configured"));
        JSONArray configKeys = configValid.getJSONArray("keys");
        assertEquals("configuration() must expose only the configured boolean", 1, configKeys.length());
        assertEquals("configured", configKeys.getString(0));

        assertRejectedWithCode(result.getJSONObject("configBadVersion"), "MOBILE_VERSION_UNSUPPORTED");
        assertRejectedWithCode(result.getJSONObject("configExtraField"), "INVALID_REQUEST");
        assertRejectedWithCode(result.getJSONObject("statusUnconfigured"), "VALIDATION_UNAVAILABLE");
        assertRejectedWithCode(result.getJSONObject("branchUnconfigured"), "VALIDATION_UNAVAILABLE");
        assertRejectedWithCode(result.getJSONObject("cameraBadVersion"), "MOBILE_VERSION_UNSUPPORTED");
        assertRejectedWithCode(result.getJSONObject("cameraExtraField"), "INVALID_REQUEST");
    }

    @Test
    public void blocksRemoteNavigationInternalProxyRoutesAndRemoteFetchWithoutNetworking() throws Exception {
        waitForSetupScreen();

        activityRule.getScenario().onActivity(activity -> {
            Bridge bridge = activity.getBridge();
            WebView webView = bridge.getWebView();
            BridgeWebViewClient client = bridge.getWebViewClient();
            assertNotNull(client);

            String[] blockedNavigations = {
                "https://example.invalid/",
                "https://api.pospay.test/api/mobile/session",
                "http://example.invalid/",
                "file:///etc/hosts",
                "https://localhost/?next=1",
                "https://localhost/_capacitor_file_/etc/hosts",
                "https://localhost/_capacitor_http_interceptor_?u=https://example.invalid/",
                "https://localhost/other"
            };
            for (String url : blockedNavigations) {
                assertTrue(
                    "Expected shouldOverrideUrlLoading to block " + url,
                    client.shouldOverrideUrlLoading(webView, request(url, "GET", true))
                );
            }
            assertTrue(
                "Expected subframe navigation to be blocked",
                client.shouldOverrideUrlLoading(webView, request("https://localhost/", "GET", false))
            );
            assertFalse(
                "Expected packaged root entry to be allowed",
                client.shouldOverrideUrlLoading(webView, request("https://localhost/", "GET", true))
            );
            assertFalse(
                "Expected packaged index.html entry to be allowed",
                client.shouldOverrideUrlLoading(webView, request("https://localhost/index.html", "GET", true))
            );

            WebResourceRequest[] blockedIntercepts = {
                request("https://example.invalid/app.js", "GET", false),
                request("http://example.invalid/", "GET", true),
                request("https://localhost/_capacitor_file_/etc/hosts", "GET", false),
                request("https://localhost/_capacitor_content_/provider/item", "GET", false),
                request("https://localhost/_capacitor_http_interceptor_?u=https://example.invalid/", "GET", false),
                request("https://localhost/../AndroidManifest.xml", "GET", false),
                request("https://localhost/assets/%5Cindex.html", "GET", false),
                request("https://localhost/index.html", "POST", true),
                request("https://localhost/?next=1", "GET", true)
            };
            for (WebResourceRequest blockedRequest : blockedIntercepts) {
                WebResourceResponse response = client.shouldInterceptRequest(webView, blockedRequest);
                assertNotNull("Blocked request must return synthetic 403 rather than falling through to network", response);
                try {
                    assertEquals(
                        "Expected 403 for " + blockedRequest.getMethod() + " " + blockedRequest.getUrl(),
                        403,
                        response.getStatusCode()
                    );
                } finally {
                    closeQuietly(response.getData());
                }
            }

            WebResourceResponse localEntry = client.shouldInterceptRequest(
                webView,
                request("https://localhost/index.html", "GET", true)
            );
            assertNotNull("Expected packaged index.html to be served locally", localEntry);
            try {
                assertEquals(200, localEntry.getStatusCode());
            } finally {
                closeQuietly(localEntry.getData());
            }
        });

        JSONObject runtimeResult = evaluateAsyncJson(
            "(async () => {"
                + "let fetchRejected = false;"
                + "try {"
                + "  await fetch('https://example.invalid/probe');"
                + "} catch (_err) {"
                + "  fetchRejected = true;"
                + "}"
                + "const link = document.createElement('a');"
                + "link.href = 'https://example.invalid/';"
                + "link.textContent = 'blocked';"
                + "document.body.appendChild(link);"
                + "link.click();"
                + "link.remove();"
                + "await new Promise((resolve) => { const ch = new MessageChannel(); ch.port1.onmessage = () => resolve(); ch.port2.postMessage(null); });"
                + "return {"
                + "  fetchRejected,"
                + "  origin: window.location.origin,"
                + "  href: window.location.href,"
                + "  heading: (document.querySelector('main h1')?.textContent || '').trim()"
                + "};"
                + "})()"
        );

        assertTrue("CSP and WebViewClient must block remote fetch without networking", runtimeResult.getBoolean("fetchRejected"));
        assertEquals("https://localhost", runtimeResult.getString("origin"));
        assertTrue(isLocalEntryUrl(runtimeResult.getString("href")));
        assertTrue(SETUP_TITLES.contains(runtimeResult.getString("heading")));
    }

    private JSONObject waitForSetupScreen() throws Exception {
        String probeScript =
            "(() => {"
                + "try {"
                + "  const heading = (document.querySelector('main h1')?.textContent || '').trim();"
                + "  const bodyText = (document.body?.innerText || '').trim();"
                + "  const csp = document.querySelector('meta[http-equiv=\"Content-Security-Policy\" i]')?.getAttribute('content') || '';"
                + "  const displayRadioSelector = 'header.app-header .display-controls [role=\"radiogroup\"] input[type=\"radio\"][aria-hidden=\"true\"][tabindex=\"-1\"]';"
                + "  const allInputs = Array.from(document.querySelectorAll('input'));"
                + "  const displayControlRadioCount = allInputs.filter((el) => el.matches(displayRadioSelector)).length;"
                + "  const inputCount = allInputs.filter((el) => !el.matches(displayRadioSelector)).length;"
                + "  return {"
                + "    ready: document.readyState === 'complete' && heading.length > 0 && window.Capacitor !== undefined,"
                + "    origin: window.location.origin,"
                + "    protocol: window.location.protocol,"
                + "    href: window.location.href,"
                + "    csp,"
                + "    heading,"
                + "    bodyText,"
                + "    formCount: document.querySelectorAll('form').length,"
                + "    inputCount,"
                + "    displayControlRadioCount,"
                + "    mainInputCount: document.querySelectorAll('main input, main textarea, main select').length,"
                + "    privateInputCount: document.querySelectorAll('input:not([type=\"radio\"]), textarea, select').length,"
                + "    emailInputCount: document.querySelectorAll('input[type=\"email\"]').length,"
                + "    passwordInputCount: document.querySelectorAll('input[type=\"password\"]').length,"
                + "    cookie: document.cookie,"
                + "    localStorageLength: window.localStorage.length,"
                + "    sessionStorageLength: window.sessionStorage.length"
                + "  };"
                + "} catch (err) {"
                + "  return { ready: false, error: String(err) };"
                + "}"
                + "})()";

        return awaitCondition(
            probeScript,
            json -> json.optBoolean("ready", false) && SETUP_TITLES.contains(json.optString("heading", "")),
            "Timed out waiting for packaged unconfigured setup screen to render"
        );
    }

    private JSONObject evaluateAsyncJson(String promiseExpression) throws Exception {
        String slot = "k" + UUID.randomUUID().toString().replace("-", "");
        String launchScript =
            "(() => {"
                + "window.__pospayHostTest = window.__pospayHostTest || {};"
                + "window.__pospayHostTest['" + slot + "'] = { done: false };"
                + "Promise.resolve().then(() => (" + promiseExpression + ")).then("
                + "  (value) => { window.__pospayHostTest['" + slot + "'] = { done: true, value }; },"
                + "  (err) => { window.__pospayHostTest['" + slot + "'] = { done: true, error: String(err) }; }"
                + ");"
                + "return { started: true };"
                + "})()";

        evaluateSyncJson(launchScript);
        try {
            String pollScript =
                "(() => {"
                    + "const entry = window.__pospayHostTest && window.__pospayHostTest['" + slot + "'];"
                    + "return entry ? entry : { done: false };"
                    + "})()";
            JSONObject envelope = awaitCondition(
                pollScript,
                json -> json.optBoolean("done", false),
                "Timed out waiting for WebView async JavaScript expectation"
            );
            if (envelope.has("error")) {
                fail("Async WebView JavaScript failed: " + envelope.optString("error"));
            }
            return envelope.getJSONObject("value");
        } finally {
            evaluateSyncJson(
                "(() => { if (window.__pospayHostTest) delete window.__pospayHostTest['" + slot + "']; return { cleaned: true }; })()"
            );
        }
    }

    private JSONObject evaluateSyncJson(String script) throws Exception {
        CountDownLatch latch = new CountDownLatch(1);
        AtomicReference<String> raw = new AtomicReference<>();
        activityRule.getScenario().onActivity(activity -> {
            WebView webView = activity.getBridge().getWebView();
            webView.evaluateJavascript(script, value -> {
                raw.set(value);
                latch.countDown();
            });
        });
        assertTrue("Timed out evaluating WebView JavaScript", latch.await(TIMEOUT_SECONDS, TimeUnit.SECONDS));
        String jsonText = raw.get();
        assertNotNull("WebView JavaScript returned null", jsonText);
        assertFalse("WebView JavaScript returned literal null", "null".equals(jsonText));
        return new JSONObject(jsonText);
    }

    private interface JsonPredicate {
        boolean test(JSONObject json);
    }

    private JSONObject awaitCondition(String probeScript, JsonPredicate predicate, String timeoutMessage) throws Exception {
        AtomicReference<WebView> webViewRef = new AtomicReference<>();
        activityRule.getScenario().onActivity(activity -> {
            Bridge bridge = activity.getBridge();
            assertNotNull("Expected Capacitor Bridge on MainActivity", bridge);
            WebView webView = bridge.getWebView();
            assertNotNull("Expected WebView on Capacitor Bridge", webView);
            webViewRef.set(webView);
        });
        WebView webView = webViewRef.get();

        Handler mainHandler = new Handler(Looper.getMainLooper());
        CountDownLatch latch = new CountDownLatch(1);
        AtomicBoolean cancelled = new AtomicBoolean(false);
        AtomicReference<JSONObject> matched = new AtomicReference<>();
        AtomicReference<String> lastSnapshot = new AtomicReference<>("<none>");

        final Runnable[] pollRef = new Runnable[1];
        pollRef[0] = () -> {
            if (cancelled.get()) return;
            webView.evaluateJavascript(probeScript, value -> {
                if (cancelled.get()) return;
                if (value != null && !"null".equals(value)) {
                    lastSnapshot.set(value);
                    try {
                        JSONObject parsed = new JSONObject(value);
                        if (predicate.test(parsed)) {
                            if (matched.compareAndSet(null, parsed)) {
                                cancelled.set(true);
                                latch.countDown();
                            }
                            return;
                        }
                    } catch (JSONException ignored) {
                        // Wait for the next bounded tick.
                    }
                }
                if (!cancelled.get()) mainHandler.postDelayed(pollRef[0], POLL_INTERVAL_MS);
            });
        };

        mainHandler.post(pollRef[0]);
        try {
            assertTrue(
                timeoutMessage + " (last snapshot: " + lastSnapshot.get() + ")",
                latch.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)
            );
            return matched.get();
        } finally {
            cancelled.set(true);
            mainHandler.removeCallbacks(pollRef[0]);
        }
    }

    private static void assertRejectedWithCode(JSONObject outcome, String expectedCode) throws JSONException {
        assertFalse("Expected rejection with " + expectedCode, outcome.getBoolean("ok"));
        assertEquals(expectedCode, outcome.getString("code"));
    }

    private static boolean isLocalEntryUrl(String url) {
        return "https://localhost".equals(url)
            || "https://localhost/".equals(url)
            || "https://localhost/index.html".equals(url);
    }

    private static WebResourceRequest request(String url, String method, boolean mainFrame) {
        Uri uri = Uri.parse(url);
        return new WebResourceRequest() {
            @Override
            public Uri getUrl() {
                return uri;
            }

            @Override
            public boolean isForMainFrame() {
                return mainFrame;
            }

            @Override
            public boolean isRedirect() {
                return false;
            }

            @Override
            public boolean hasGesture() {
                return false;
            }

            @Override
            public String getMethod() {
                return method;
            }

            @Override
            public Map<String, String> getRequestHeaders() {
                return Collections.emptyMap();
            }
        };
    }

    private static void closeQuietly(InputStream stream) {
        if (stream == null) return;
        try {
            stream.close();
        } catch (IOException ignored) {}
    }
}

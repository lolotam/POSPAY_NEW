package systems.pospay.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.AdaptiveIconDrawable;
import android.graphics.drawable.Drawable;
import android.content.pm.ActivityInfo;
import android.content.pm.ResolveInfo;
import android.content.IntentFilter;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.TextView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.lang.reflect.Field;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Release behavior checks (037-H T042/T048, FR-024/FR-026). Pure instrumented
 * checks: launcher artwork layers, declared permissions, the approved update
 * manifest gate and the draft/operation continuity across an offered update.
 * Synthetic fixture values only — no real keys, no published metadata, no
 * network.
 */
@RunWith(AndroidJUnit4.class)
public class ReleaseTest {
    private static final String PACKAGE = "systems.pospay.mobile";
    private static final String SHA_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private static final String SHA_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    private static final String TAG = "android-v1.0.0";
    private static final String APK_URL =
        "https://github.com/lolotam/POSPAY_NEW/releases/download/android-v1.0.0/PosPay.apk";
    private static final String LATEST_APK =
        "https://github.com/lolotam/POSPAY_NEW/releases/latest/download/PosPay.apk";
    private static final String INSTALLATION = "37000000-0000-4000-8000-00000000a001";
    private static final String TENANT = "37000000-0000-4000-8000-000000000021";
    private static final String BRANCH = "37000000-0000-4000-8000-000000000041";
    private static final String USER = "37000000-0000-4000-8000-000000000011";
    private static final String SHIFT = "37000000-0000-4000-8000-0000000000f1";
    private static final String DRAFT = "37000000-0000-4000-8000-0000000000d1";
    private static final String OPERATION = "37000000-0000-4000-8000-0000000000e1";
    private static final String ITEM = "37000000-0000-4000-8000-000000000051";

    private static Context target() {
        return InstrumentationRegistry.getInstrumentation().getTargetContext();
    }

    private static Context isolated() throws java.io.IOException {
        // Instrumentation runs under the target UID, not the test APK's UID.
        Context app = target();
        java.io.File directory = java.nio.file.Files.createTempDirectory(
            app.getCacheDir().toPath(), "release-test-").toFile();
        return new android.content.ContextWrapper(app) {
            @Override public java.io.File getNoBackupFilesDir() {
                return directory;
            }
        };
    }

    private static JSONObject approved(Object versionCode) throws Exception {
        return new JSONObject()
            .put("packageName", PACKAGE)
            .put("versionCode", versionCode)
            .put("versionName", "1.0.0")
            .put("tag", TAG)
            .put("apkUrl", APK_URL)
            .put("sha256", SHA_A)
            .put("signerSha256", SHA_B);
    }

    private static JSONObject with(JSONObject base, String key, Object value) throws Exception {
        JSONObject copy = new JSONObject(base.toString());
        if (value == null) copy.remove(key);
        else copy.put(key, value);
        return copy;
    }

    // ---- launcher icon (FR-024, T047) ----

    @Test
    public void launcherUsesAdaptiveLayersWithATransparentForegroundInsideTheSafeZone() throws Exception {
        Context context = target();
        Drawable icon = context.getDrawable(R.mipmap.ic_launcher);
        assertNotNull("ic_launcher must resolve", icon);
        assertTrue("ic_launcher must be an adaptive icon", icon instanceof AdaptiveIconDrawable);
        AdaptiveIconDrawable adaptive = (AdaptiveIconDrawable) icon;
        assertNotNull("adaptive icon must carry a foreground layer", adaptive.getForeground());
        assertNotNull("adaptive icon must carry a background layer", adaptive.getBackground());

        Drawable round = context.getDrawable(R.mipmap.ic_launcher_round);
        assertNotNull("ic_launcher_round must resolve", round);
        assertTrue("ic_launcher_round must be an adaptive icon", round instanceof AdaptiveIconDrawable);
        assertNotNull("monochrome layer must be packaged for themed icons",
            context.getDrawable(R.drawable.ic_pospay_monochrome));

        Bitmap foreground = BitmapFactory.decodeResource(context.getResources(), R.mipmap.ic_launcher_foreground);
        assertNotNull("foreground bitmap must decode", foreground);
        int width = foreground.getWidth();
        int height = foreground.getHeight();
        assertEquals("foreground must be square", width, height);

        // No baked tile or cream border: the four corners and the outer border stay transparent.
        int[] corners = {
            foreground.getPixel(0, 0), foreground.getPixel(width - 1, 0),
            foreground.getPixel(0, height - 1), foreground.getPixel(width - 1, height - 1),
        };
        for (int corner : corners) {
            assertEquals("foreground corner must be transparent", 0, (corner >>> 24) & 0xff);
        }
        for (int i = 0; i < width; i++) {
            assertEquals("foreground top border must be transparent", 0, (foreground.getPixel(i, 0) >>> 24) & 0xff);
            assertEquals("foreground bottom border must be transparent", 0, (foreground.getPixel(i, height - 1) >>> 24) & 0xff);
            assertEquals("foreground left border must be transparent", 0, (foreground.getPixel(0, i) >>> 24) & 0xff);
            assertEquals("foreground right border must be transparent", 0, (foreground.getPixel(width - 1, i) >>> 24) & 0xff);
        }

        // The retained mark stays opaque and inside the 66 dp of 108 dp adaptive safe zone.
        assertTrue("foreground centre must be opaque", ((foreground.getPixel(width / 2, height / 2) >>> 24) & 0xff) > 200);
        int minX = width, minY = height, maxX = -1, maxY = -1;
        for (int y = 0; y < height; y++) {
            for (int x = 0; x < width; x++) {
                if (((foreground.getPixel(x, y) >>> 24) & 0xff) == 0) continue;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
        assertTrue("foreground must contain the mark", maxX >= minX && maxY >= minY);
        double radius = width * 33.0 / 108.0;
        double cx = width / 2.0;
        double cy = height / 2.0;
        double[][] extremes = {{minX, minY}, {maxX, minY}, {minX, maxY}, {maxX, maxY}};
        for (double[] point : extremes) {
            double distance = Math.hypot(point[0] - cx, point[1] - cy);
            assertTrue("foreground mark leaves the 66 dp safe zone at " + point[0] + "," + point[1],
                distance <= radius);
        }
    }

    @Test
    public void applicationDeclaresThePosPayIdentityAndSafeInstallFlags() throws Exception {
        Context context = target();
        assertEquals(PACKAGE, context.getPackageName());
        ApplicationInfo info = context.getApplicationInfo();
        assertFalse("backups must stay disabled", (info.flags & ApplicationInfo.FLAG_ALLOW_BACKUP) != 0);
        assertFalse("cleartext traffic must stay disabled",
            (info.flags & ApplicationInfo.FLAG_USES_CLEARTEXT_TRAFFIC) != 0);
        assertNotNull("a network security config must be packaged",
            context.getResources().getXml(R.xml.network_security_config));
        assertNotNull("the launcher icon must be set", context.getPackageManager().getApplicationIcon(PACKAGE));
    }

    // ---- permissions ----

    @Test
    public void manifestRequestsOnlyTheApprovedPermissionsAndNeverInstallOrLocationAccess() throws Exception {
        Context context = target();
        PackageInfo info = context.getPackageManager()
            .getPackageInfo(PACKAGE, PackageManager.GET_PERMISSIONS);
        List<String> requested = Arrays.asList(info.requestedPermissions == null
            ? new String[0] : info.requestedPermissions);
        Set<String> declared = new HashSet<>(requested);

        assertTrue("INTERNET is required", declared.contains("android.permission.INTERNET"));
        assertTrue("CAMERA is required for the scan flow", declared.contains("android.permission.CAMERA"));
        assertTrue("BLUETOOTH_CONNECT is required for paired printing",
            declared.contains("android.permission.BLUETOOTH_CONNECT"));

        String[] forbidden = {
            "android.permission.ACCESS_FINE_LOCATION",
            "android.permission.ACCESS_COARSE_LOCATION",
            "android.permission.READ_CONTACTS",
            "android.permission.READ_EXTERNAL_STORAGE",
            "android.permission.WRITE_EXTERNAL_STORAGE",
            "android.permission.RECORD_AUDIO",
            "android.permission.READ_PHONE_STATE",
            "android.permission.REQUEST_INSTALL_PACKAGES",
            "android.permission.SYSTEM_ALERT_WINDOW",
        };
        for (String permission : forbidden) {
            assertFalse("unapproved permission declared: " + permission, declared.contains(permission));
        }
    }

    // ---- approved update gate (FR-026, T048) ----

    @Test
    public void offersThePinnedVersionSpecificLinkForAHigherApprovedVersion() throws Exception {
        String url = Updates.approvedUrl(approved(2), 1L, SHA_B);
        assertEquals(APK_URL, url);
        assertFalse("the notice must never point at the latest shortcut", url.contains("/releases/latest"));

        JSONObject later = new JSONObject(approved(5).toString())
            .put("versionName", "1.1.0")
            .put("tag", "android-v1.1.0")
            .put("apkUrl", "https://github.com/lolotam/POSPAY_NEW/releases/download/android-v1.1.0/PosPay.apk");
        assertEquals("https://github.com/lolotam/POSPAY_NEW/releases/download/android-v1.1.0/PosPay.apk",
            Updates.approvedUrl(later, 4L, SHA_B));
    }

    @Test
    public void staysQuietForTheCurrentOrAHigherInstalledVersion() throws Exception {
        assertNull("current version must not prompt", Updates.approvedUrl(approved(2), 2L, SHA_B));
        assertNull("a downgrade must not prompt", Updates.approvedUrl(approved(2), 3L, SHA_B));
    }

    @Test
    public void ignoresUnavailableUnrelatedAndStaleSources() throws Exception {
        assertNull("absent manifest is unavailable", Updates.approvedUrl(null, 1L, SHA_B));
        assertNull("an unrelated package is ignored",
            Updates.approvedUrl(with(approved(2), "packageName", "systems.pospay.other"), 1L, SHA_B));
        assertNull("an unrelated signing identity is ignored", Updates.approvedUrl(approved(2), 1L, SHA_A));
        assertNull("a missing installed signer is ignored", Updates.approvedUrl(approved(2), 1L, null));
        assertNull("a missing manifest signer is ignored",
            Updates.approvedUrl(with(approved(2), "signerSha256", null), 1L, SHA_B));
        assertNull("a release tagged with an unrelated version is ignored",
            Updates.approvedUrl(with(approved(2), "tag", "v2.3.1"), 1L, SHA_B));
        assertNull("a prerelease is ignored",
            Updates.approvedUrl(with(approved(2), "tag", "android-v1.0.0-beta.1"), 1L, SHA_B));
        assertNull("the latest shortcut is suppressed",
            Updates.approvedUrl(with(approved(2), "apkUrl", LATEST_APK), 1L, SHA_B));
        assertNull("an unrelated release asset is ignored", Updates.approvedUrl(with(approved(2), "apkUrl",
            "https://github.com/lolotam/POSPAY_NEW/releases/download/v2.3.1/PosPay.apk"), 1L, SHA_B));
        assertNull("a mismatched APK tag is ignored", Updates.approvedUrl(with(approved(2), "apkUrl",
            "https://github.com/lolotam/POSPAY_NEW/releases/download/android-v1.0.1/PosPay.apk"), 1L, SHA_B));
        assertNull("a non-integer versionCode is ignored",
            Updates.approvedUrl(with(approved(2), "versionCode", "2"), 1L, SHA_B));
        assertNull("a zero versionCode is ignored",
            Updates.approvedUrl(with(approved(2), "versionCode", 0), 1L, SHA_B));
        assertNull("uppercase hex digests are ignored",
            Updates.approvedUrl(with(approved(2), "sha256", SHA_A.toUpperCase()), 1L, SHA_B));
        assertNull("a malformed manifest is ignored",
            Updates.approvedUrl(new JSONObject().put("packageName", PACKAGE), 1L, SHA_B));
    }

    @Test
    public void ignoresAnUnknownInstalledVersion() throws Exception {
        assertNull("zero installed version code must not match any offer",
            Updates.approvedUrl(approved(2), 0L, SHA_B));
        assertNull("negative installed version code must not match any offer",
            Updates.approvedUrl(approved(2), -1L, SHA_B));
    }

    @Test
    public void stableVersionMatchesExactlyThreeNumericParts() throws Exception {
        assertEquals("https://github.com/lolotam/POSPAY_NEW/releases/download/android-v1.2.3/PosPay.apk", Updates.approvedUrl(
            new JSONObject(approved(2).toString())
                .put("versionName", "1.2.3").put("tag", "android-v1.2.3")
                .put("apkUrl", "https://github.com/lolotam/POSPAY_NEW/releases/download/android-v1.2.3/PosPay.apk"),
            1L, SHA_B));
        String[] rejected = {"1", "1.0", "1.0.0.0", "v1.0.0", "1.0.0-beta.1", "1..0", ".1.0.0", "1.0.0.", "1.0.a"};
        for (String version : rejected) {
            assertNull("version " + version + " must be rejected", Updates.approvedUrl(
                new JSONObject(approved(2).toString())
                    .put("versionName", version).put("tag", "android-v" + version)
                    .put("apkUrl", "https://github.com/lolotam/POSPAY_NEW/releases/download/android-v"
                        + version + "/PosPay.apk"),
                1L, SHA_B));
        }
    }

    @Test
    public void browserSelectionTargetsOnlyAWebBrowserAndPinsItsPackage() {
        ResolveInfo deepLink = resolveInfo("com.example.app", "com.example.app.DeepLink", false);
        ResolveInfo browser = resolveInfo("com.example.browser", "com.example.browser.Main", true);
        ResolveInfo chosen = MainActivity.updateBrowser(Arrays.asList(deepLink, browser));
        assertNotNull("a browser must be chosen", chosen);
        assertEquals("a deep-link handler must not be chosen",
            "com.example.browser.Main", chosen.activityInfo.name);
        assertNull("without a browser nothing opens",
            MainActivity.updateBrowser(Collections.singletonList(deepLink)));
        assertNull("no candidates means no browser", MainActivity.updateBrowser(null));

        Intent pinned = MainActivity.browserIntent(APK_URL, chosen);
        assertEquals(Intent.ACTION_VIEW, pinned.getAction());
        assertEquals(APK_URL, pinned.getDataString());
        assertTrue(pinned.hasCategory(Intent.CATEGORY_BROWSABLE));
        assertEquals("the exact browser activity is pinned on the real URL",
            new ComponentName("com.example.browser", "com.example.browser.Main"), pinned.getComponent());
    }

    @Test
    public void openingAnOfferRequiresTheFreshManifestToApproveTheExactSameLink() throws Exception {
        assertEquals(APK_URL, MainActivity.revalidatedOffer(approved(2), 1L, SHA_B, APK_URL));
        assertNull("a different approved link is not the same offer",
            MainActivity.revalidatedOffer(approved(2), 1L, SHA_B, LATEST_APK));
        assertNull("a withdrawn offer opens nothing",
            MainActivity.revalidatedOffer(approved(1), 1L, SHA_B, APK_URL));
        assertNull("an unrelated signer opens nothing",
            MainActivity.revalidatedOffer(approved(2), 1L, SHA_A, APK_URL));
        assertNull("an unavailable manifest opens nothing",
            MainActivity.revalidatedOffer(null, 1L, SHA_B, APK_URL));
    }

    private static ResolveInfo resolveInfo(String packageName, String activityName, boolean webBrowser) {
        ResolveInfo info = new ResolveInfo();
        info.activityInfo = new ActivityInfo();
        info.activityInfo.packageName = packageName;
        info.activityInfo.name = activityName;
        info.filter = new IntentFilter();
        info.filter.addAction(Intent.ACTION_VIEW);
        info.filter.addCategory(Intent.CATEGORY_BROWSABLE);
        info.filter.addCategory(Intent.CATEGORY_DEFAULT);
        if (webBrowser) {
            info.filter.addDataScheme("http");
            info.filter.addDataScheme("https");
        } else {
            info.filter.addDataScheme("https");
            info.filter.addDataAuthority("github.com", null);
            info.filter.addDataPath("/lolotam/POSPAY_NEW", android.os.PatternMatcher.PATTERN_PREFIX);
        }
        return info;
    }

    // ---- isolated-store launch of the real activity and its plugins ----

    private static Intent isolatedLaunch(File directory) {
        return Intent.makeMainActivity(new ComponentName(target(), IsolatedStoreMainActivity.class))
            .putExtra(IsolatedStoreMainActivity.EXTRA_STORE_DIR, directory.getAbsolutePath());
    }

    private static File freshIsolatedDirectory() throws Exception {
        return new File(java.nio.file.Files.createTempDirectory(
            target().getCacheDir().toPath(), "release-test-").toFile().getAbsolutePath());
    }

    private static void deleteTree(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteTree(child);
        file.delete();
    }

    private static Button findButtonByText(ViewGroup parent, String text) {
        for (int i = 0; i < parent.getChildCount(); i++) {
            View child = parent.getChildAt(i);
            if (child instanceof Button && text.contentEquals(((Button) child).getText())) return (Button) child;
            if (child instanceof ViewGroup) {
                Button found = findButtonByText((ViewGroup) child, text);
                if (found != null) return found;
            }
        }
        return null;
    }

    private static void measureRoot(ViewGroup root) {
        root.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(1920, View.MeasureSpec.EXACTLY));
        root.layout(0, 0, 1080, 1920);
    }

    private interface ActivityCheck {
        void run(IsolatedStoreMainActivity activity) throws Exception;
    }

    private static void onActivity(ActivityScenario<IsolatedStoreMainActivity> scenario, ActivityCheck check)
            throws Exception {
        AtomicReference<Throwable> failure = new AtomicReference<>();
        scenario.onActivity(activity -> {
            try {
                check.run(activity);
            } catch (Throwable error) {
                failure.set(error);
            }
        });
        if (failure.get() != null) throw new AssertionError(failure.get());
    }

    // ---- update deferral and continuity with an active shift and draft ----

    private static JSONObject binding() throws Exception {
        return new JSONObject()
            .put("installationId", INSTALLATION)
            .put("binding", "synthetic-binding-secret")
            .put("tenantId", TENANT)
            .put("branchId", BRANCH)
            .put("userId", USER);
    }

    private static JSONObject scope() throws Exception {
        return new JSONObject().put("tenantId", TENANT).put("branchId", BRANCH).put("userId", USER);
    }

    private static JSONArray lines() throws Exception {
        return new JSONArray().put(new JSONObject()
            .put("itemId", ITEM).put("quantity", 2).put("price", "1.500"));
    }

    private static JSONObject laterApproved(long versionCode, String versionName) throws Exception {
        return new JSONObject(approved(versionCode).toString())
            .put("versionName", versionName)
            .put("tag", "android-v" + versionName)
            .put("apkUrl", "https://github.com/lolotam/POSPAY_NEW/releases/download/android-v" + versionName + "/PosPay.apk");
    }

    private static DraftStore pluginDraftStore(IsolatedStoreMainActivity activity) {
        PosPayDraft draft = (PosPayDraft) activity.getBridge().getPlugin("PosPayDraft").getInstance();
        return draft.draftStore();
    }

    private static OperationStore pluginOperationStore(IsolatedStoreMainActivity activity) throws Exception {
        PosPayOperations operations =
            (PosPayOperations) activity.getBridge().getPlugin("PosPayOperations").getInstance();
        Field index = PosPayOperations.class.getDeclaredField("index");
        index.setAccessible(true);
        return (OperationStore) index.get(operations);
    }

    private static Button findDismissButton(ViewGroup container, String... labels) {
        for (int i = 0; i < container.getChildCount(); i++) {
            View child = container.getChildAt(i);
            if (child instanceof Button) {
                String text = String.valueOf(((Button) child).getText());
                for (String label : labels) if (label.contentEquals(text)) return (Button) child;
            }
            if (child instanceof ViewGroup) {
                Button found = findDismissButton((ViewGroup) child, labels);
                if (found != null) return found;
            }
        }
        return null;
    }

    private static final String DISMISS_EN = "Dismiss";
    private static final String DISMISS_AR = "\u062a\u062c\u0627\u0647\u0644";

    @Test
    public void offeredUpdateAndItsDeferralLeaveTheShiftDraftAndOperationIntact() throws Exception {
        File directory = freshIsolatedDirectory();
        File realStore = target().getNoBackupFilesDir();
        File realDrafts = new File(realStore, "mobile-drafts.v1");
        File realOperations = new File(realStore, "mobile-operations.v1");
        boolean realDraftsExisted = realDrafts.exists();
        boolean realOperationsExisted = realOperations.exists();
        try {
            String offered = Updates.approvedUrl(approved(2), 1L, SHA_B);
            assertEquals(APK_URL, offered);
            String laterUrl = "https://github.com/lolotam/POSPAY_NEW/releases/download/android-v1.1.0/PosPay.apk";
            String laterVersion = "1.1.0";
            assertEquals(laterUrl, Updates.approvedUrl(laterApproved(3, laterVersion), 1L, SHA_B));

            // The real activity, its bridge and its plugins run against the isolated directory.
            try (ActivityScenario<IsolatedStoreMainActivity> scenario =
                     ActivityScenario.launch(isolatedLaunch(directory))) {
                // Dismissal timestamps use the same monotonic clock the activity reads.
                final long t0 = SystemClock.elapsedRealtime();
                onActivity(scenario, activity -> {
                    assertEquals("the activity resolves the isolated store directory",
                        directory.getCanonicalFile(), activity.getNoBackupFilesDir().getCanonicalFile());
                    assertTrue("the draft plugin receives this activity as its context",
                        ((PosPayDraft) activity.getBridge().getPlugin("PosPayDraft").getInstance()).getContext() == activity);
                    assertTrue("the operations plugin receives this activity as its context",
                        activity.getBridge().getPlugin("PosPayOperations").getInstance().getContext() == activity);

                    DraftStore drafts = pluginDraftStore(activity);
                    OperationStore operations = pluginOperationStore(activity);
                    drafts.saveInstallation(INSTALLATION, binding());
                    assertNotNull("fixture draft must save into the plugin store",
                        drafts.save(DRAFT, SHIFT, null, lines(), 3));
                    assertTrue("fixture operation must propose",
                        operations.propose(OPERATION, DRAFT, 3, "synthetic-terms", scope()));
                    operations.canonicalize(OPERATION, OPERATION, OperationStore.STATE_RESERVED, 3, 1);
                    assertTrue("the plugin draft store lives in the isolated directory",
                        new File(directory, "mobile-drafts.v1").isFile());
                    assertTrue("the plugin operation store lives in the isolated directory",
                        new File(directory, "mobile-operations.v1").isFile());

                    JSONObject before = new JSONObject(drafts.draft(DRAFT).toString());
                    assertEquals(SHIFT, before.getString("shiftId"));
                    assertEquals(3, before.getInt("revision"));

                    // A higher approved version is offered.
                    activity.offerUpdate(offered, "1.0.0", 2, t0);
                    ViewGroup root = activity.findViewById(android.R.id.content);
                    assertEquals("the notice is added", 2, root.getChildCount());
                    measureRoot(root);
                    View page = root.getChildAt(0);
                    View hostView = root.getChildAt(1);
                    assertTrue("the notice host reserves real height", hostView.getHeight() > 0);
                    assertEquals("the page is reduced by the notice height",
                        hostView.getHeight(), ((ViewGroup.MarginLayoutParams) page.getLayoutParams()).bottomMargin);

                    // Dismiss with the real button: the host is removed and the page is restored.
                    Button dismiss = findDismissButton((ViewGroup) hostView, DISMISS_EN, DISMISS_AR,
                        activity.getString(R.string.update_notice_dismiss));
                    assertNotNull("the dismiss button must exist", dismiss);
                    dismiss.performClick();
                    assertEquals("the notice is removed", 1, root.getChildCount());
                    assertEquals("the page is restored to full height",
                        0, ((ViewGroup.MarginLayoutParams) page.getLayoutParams()).bottomMargin);

                    // Deferred: the same version stays quiet during the cooldown.
                    activity.offerUpdate(offered, "1.0.0", 2, t0 + 1000);
                    assertEquals("a deferred version is not offered again during its cooldown",
                        1, root.getChildCount());

                    // A newer approved version is never suppressed by an older deferral.
                    activity.offerUpdate(laterUrl, laterVersion, 3, t0 + 2000);
                    assertEquals("a newer approved version is offered", 2, root.getChildCount());
                    Button dismissLater = findDismissButton((ViewGroup) root.getChildAt(1),
                        DISMISS_EN, DISMISS_AR, activity.getString(R.string.update_notice_dismiss));
                    assertNotNull("the newer notice has its dismiss button", dismissLater);
                    dismissLater.performClick();
                    assertEquals("the newer notice is removed", 1, root.getChildCount());
                    activity.offerUpdate(offered, "1.0.0", 2, t0 + 3000);
                    assertEquals("deferring 3 must not forget the deferral of 2", 1, root.getChildCount());

                    // The shift, draft and unresolved operation are untouched by the notice lifecycle.
                    JSONObject after = drafts.draft(DRAFT);
                    assertNotNull("draft must survive the offered update", after);
                    assertEquals(before.getString("shiftId"), after.getString("shiftId"));
                    assertEquals(before.getInt("revision"), after.getInt("revision"));
                    assertEquals(before.getString("digest"), after.getString("digest"));
                    assertEquals(before.getJSONArray("lines").toString(), after.getJSONArray("lines").toString());
                    assertEquals(DraftStore.STATE_EDITABLE, after.getString("state"));
                    JSONArray pending = operations.pendingEntries(scope());
                    assertEquals("the unresolved operation must survive the offered update", 1, pending.length());
                    assertEquals(OPERATION, pending.getJSONObject(0).getString("operationId"));
                    assertEquals(DRAFT, pending.getJSONObject(0).getString("workRef"));
                    assertEquals(OperationStore.STATE_RESERVED, pending.getJSONObject(0).getString("state"));
                });

                // A deferral survives a pause/resume cycle of the same activity.
                scenario.moveToState(androidx.lifecycle.Lifecycle.State.STARTED);
                scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);
                onActivity(scenario, activity -> {
                    ViewGroup root = activity.findViewById(android.R.id.content);
                    long resumedAt = SystemClock.elapsedRealtime();
                    activity.offerUpdate(laterUrl, laterVersion, 3, resumedAt);
                    assertEquals("the cooldown survives resume and never nags", 1, root.getChildCount());
                    activity.offerUpdate(laterUrl, laterVersion, 3, resumedAt + MainActivity.UPDATE_DEFER_COOLDOWN_MILLIS);
                    assertEquals("the deferred offer returns after the cooldown", 2, root.getChildCount());
                });
            }

            // A fresh process reads the same isolated stores: continuity across the upgrade path.
            Context isolated = new android.content.ContextWrapper(target()) {
                @Override public File getNoBackupFilesDir() { return directory; }
            };
            DraftStore reopenedDrafts = new DraftStore(isolated);
            OperationStore reopenedOperations = new OperationStore(isolated);
            JSONObject reopened = reopenedDrafts.draft(DRAFT);
            assertNotNull("draft must survive a restart", reopened);
            assertEquals(SHIFT, reopened.getString("shiftId"));
            assertEquals(3, reopened.getInt("revision"));
            assertEquals(1, reopenedOperations.pendingEntries(scope()).length());

            assertFalse("the isolated run must not create the production draft store",
                !realDraftsExisted && realDrafts.exists());
            assertFalse("the isolated run must not create the production operation store",
                !realOperationsExisted && realOperations.exists());
        } finally {
            deleteTree(directory);
        }
    }

    @Test
    public void replacementRequiresItsOwnTapAndWithdrawalClearsTheNotice() throws Exception {
        File directory = freshIsolatedDirectory();
        try (ActivityScenario<IsolatedStoreMainActivity> scenario = ActivityScenario.launch(isolatedLaunch(directory))) {
            onActivity(scenario, activity -> {
                ViewGroup root = activity.findViewById(android.R.id.content);
                activity.offerUpdate(APK_URL, "1.0.0", 2, SystemClock.elapsedRealtime());
                View original = root.getChildAt(1);
                JSONObject fresh = laterApproved(3, "1.1.0");
                assertNull(activity.reconcileOffer(fresh, 1L, SHA_B, APK_URL));
                assertEquals(2, root.getChildCount());
                assertTrue(original != root.getChildAt(1));
                String next = fresh.getString("apkUrl");
                assertEquals(next, activity.reconcileOffer(fresh, 1L, SHA_B, next));
                assertNull(activity.reconcileOffer(null, 1L, SHA_B, next));
                assertEquals("network loss keeps retry available", 2, root.getChildCount());
                assertNull(activity.reconcileOffer(MainActivity.WITHDRAWN, 1L, SHA_B, null));
                assertEquals(1, root.getChildCount());
                activity.offerUpdate(next, "1.1.0", 3, SystemClock.elapsedRealtime());
                findDismissButton((ViewGroup) root.getChildAt(1), DISMISS_EN, DISMISS_AR,
                    activity.getString(R.string.update_notice_dismiss)).performClick();
                activity.offerUpdate(APK_URL, "1.0.0", 2, SystemClock.elapsedRealtime());
                assertEquals("a different approved build is not deferred", 2, root.getChildCount());
                assertEquals("session.instrumentation", SessionVault.storeAlias(activity, "session"));
                assertEquals("session", SessionVault.storeAlias(target(), "session"));
            });
        } finally {
            deleteTree(directory);
        }
    }

    @Test
    public void currentAndOlderManifestsClearOnlyAfterValidationAndChecksCannotOverlap() throws Exception {
        File directory = freshIsolatedDirectory();
        try (ActivityScenario<IsolatedStoreMainActivity> scenario = ActivityScenario.launch(isolatedLaunch(directory))) {
            onActivity(scenario, activity -> {
                ViewGroup root = activity.findViewById(android.R.id.content);
                for (int code : new int[]{2, 1}) {
                    activity.offerUpdate(laterApproved(3, "1.1.0").getString("apkUrl"), "1.1.0", 3, SystemClock.elapsedRealtime());
                    assertNull(activity.reconcileOffer(approved(code), 2L, SHA_A, null));
                    assertEquals("untrusted metadata must not change the offer", 2, root.getChildCount());
                    assertNull(activity.reconcileOffer(approved(code), 2L, SHA_B, null));
                    assertEquals("no upgrade remains", 1, root.getChildCount());
                }
                activity.offerUpdate(APK_URL, "1.0.0", 2, SystemClock.elapsedRealtime());
                assertTrue(activity.beginUpdateCheck());
                assertFalse("an action must not supersede the resume check", activity.beginUpdateCheck());
                assertNull(activity.reconcileOffer(MainActivity.WITHDRAWN, 1L, SHA_B, null));
                assertEquals(1, root.getChildCount());
            });
        } finally {
            deleteTree(directory);
        }
    }

    @Test
    public void systemKeyboardHidesAndRestoresOffer() throws Exception {
        File directory = freshIsolatedDirectory();
        try (ActivityScenario<IsolatedStoreMainActivity> scenario = ActivityScenario.launch(isolatedLaunch(directory))) {
            scenario.onActivity(activity -> {
                activity.offerUpdate(APK_URL, "1.0.0", 2, SystemClock.elapsedRealtime());
                android.widget.EditText editor = new android.widget.EditText(activity);
                ViewGroup root = activity.findViewById(android.R.id.content);
                root.addView(editor, 300, 140);
                editor.requestFocus();
                editor.post(() -> new androidx.core.view.WindowInsetsControllerCompat(activity.getWindow(), editor)
                    .show(WindowInsetsCompat.Type.ime()));
            });
            awaitKeyboard(scenario, true);
            scenario.onActivity(activity -> new androidx.core.view.WindowInsetsControllerCompat(
                activity.getWindow(), activity.findViewById(android.R.id.content)).hide(WindowInsetsCompat.Type.ime()));
            awaitKeyboard(scenario, false);
        } finally {
            deleteTree(directory);
        }
    }

    private static void awaitKeyboard(ActivityScenario<IsolatedStoreMainActivity> scenario, boolean visible) {
        long deadline = SystemClock.elapsedRealtime() + 8000;
        AtomicReference<Boolean> matched = new AtomicReference<>(false);
        while (SystemClock.elapsedRealtime() < deadline) {
            scenario.onActivity(activity -> {
                ViewGroup root = activity.findViewById(android.R.id.content);
                WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(root);
                matched.set(insets != null && insets.isVisible(WindowInsetsCompat.Type.ime()) == visible
                    && root.getChildAt(1).getVisibility() == (visible ? View.GONE : View.VISIBLE)
                    && (((ViewGroup.MarginLayoutParams) root.getChildAt(0).getLayoutParams()).bottomMargin == 0) == visible);
            });
            if (matched.get()) return;
            SystemClock.sleep(50);
        }
        throw new AssertionError("Expected system IME visible=" + visible + " and opposite notice visibility");
    }

    @Test
    public void noticeFollowsTheLiveWebLanguageDirectionAndResolvedTheme() throws Exception {
        File directory = freshIsolatedDirectory();
        try {
            try (ActivityScenario<IsolatedStoreMainActivity> scenario =
                     ActivityScenario.launch(isolatedLaunch(directory))) {
                AtomicReference<WebView> webViewRef = new AtomicReference<>();
                scenario.onActivity(activity -> webViewRef.set(activity.getBridge().getWebView()));
                WebView webView = webViewRef.get();
                assertNotNull("the packaged page renders in the WebView", webView);

                long deadline = System.currentTimeMillis() + 20000L;
                while (System.currentTimeMillis() < deadline) {
                    String ready = evaluate(webView, "document.readyState");
                    if (ready != null && ready.contains("complete")) break;
                    Thread.sleep(100);
                }

                final long now = 1_000_000L;
                scenario.onActivity(activity -> activity.offerUpdate(APK_URL, "1.0.0", 2, now));

                // The live page switches to English / LTR / explicit light, as its providers do.
                evaluate(webView, "document.documentElement.lang='en';document.documentElement.dir='ltr';"
                    + "document.documentElement.setAttribute('data-theme','light');'ok'");
                waitForNotice(scenario, "A new PosPay version is available");
                scenario.onActivity(activity -> {
                    assertEquals("the notice title follows the live English page",
                        "A new PosPay version is available", noticeTitle(activity));
                    ViewGroup root = activity.findViewById(android.R.id.content);
                    View noticeView = ((ViewGroup) root.getChildAt(1)).getChildAt(0);
                    assertEquals("the notice is LTR as the live page",
                        View.LAYOUT_DIRECTION_LTR, noticeView.getLayoutDirection());
                    assertEquals("the notice uses the app light token surface",
                        0xFFFFFFFF, noticeBackground(noticeView));
                });

                // The page switches to Arabic RTL and dark: the notice follows both.
                evaluate(webView, "document.documentElement.lang='ar';document.documentElement.dir='rtl';"
                    + "document.documentElement.setAttribute('data-theme','dark');'ok'");
                String arabicTitle = "\u064a\u062a\u0648\u0641\u0631 \u0625\u0635\u062f\u0627\u0631 \u062c\u062f\u064a\u062f \u0645\u0646 PosPay";
                waitForNotice(scenario, arabicTitle);
                scenario.onActivity(activity -> {
                    assertEquals("the notice title follows the live Arabic page", arabicTitle, noticeTitle(activity));
                    ViewGroup root = activity.findViewById(android.R.id.content);
                    View noticeView = ((ViewGroup) root.getChildAt(1)).getChildAt(0);
                    assertEquals("the notice is RTL as the live page",
                        View.LAYOUT_DIRECTION_RTL, noticeView.getLayoutDirection());
                    assertEquals("the notice uses the app dark token surface",
                        0xFF142835, noticeBackground(noticeView));
                });
            }
        } finally {
            deleteTree(directory);
        }
    }

    private static void waitForNotice(ActivityScenario<IsolatedStoreMainActivity> scenario, String title)
            throws Exception {
        long deadline = System.currentTimeMillis() + 10000L;
        while (System.currentTimeMillis() < deadline) {
            AtomicReference<String> current = new AtomicReference<>("");
            scenario.onActivity(activity -> current.set(noticeTitle(activity)));
            if (title.equals(current.get())) return;
            Thread.sleep(50);
        }
        AtomicReference<String> last = new AtomicReference<>("");
        scenario.onActivity(activity -> last.set(noticeTitle(activity)));
        assertEquals("the notice title did not follow the live page", title, last.get());
    }

    private static String noticeTitle(IsolatedStoreMainActivity activity) {
        ViewGroup root = activity.findViewById(android.R.id.content);
        if (root.getChildCount() < 2) return "";
        ViewGroup host = (ViewGroup) root.getChildAt(1);
        ViewGroup notice = (ViewGroup) host.getChildAt(0);
        View title = notice.getChildAt(0);
        return title instanceof TextView ? String.valueOf(((TextView) title).getText()) : "";
    }

    private static int noticeBackground(View notice) {
        android.graphics.drawable.Drawable background = notice.getBackground();
        if (background instanceof android.graphics.drawable.ColorDrawable) {
            return ((android.graphics.drawable.ColorDrawable) background).getColor();
        }
        return 0;
    }

    private static String evaluate(WebView webView, String script) throws Exception {
        CountDownLatch latch = new CountDownLatch(1);
        AtomicReference<String> raw = new AtomicReference<>();
        new Handler(Looper.getMainLooper()).post(() -> webView.evaluateJavascript(script, value -> {
            raw.set(value);
            latch.countDown();
        }));
        assertTrue("WebView evaluation timed out", latch.await(10, TimeUnit.SECONDS));
        return raw.get();
    }
}

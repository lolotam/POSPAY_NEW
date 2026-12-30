package systems.pospay.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.AdaptiveIconDrawable;
import android.graphics.drawable.Drawable;
import android.content.pm.ActivityInfo;
import android.content.pm.ResolveInfo;
import android.content.Intent;
import android.content.IntentFilter;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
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
        ResolveInfo deepLink = resolveInfo("com.example.app", false);
        ResolveInfo browser = resolveInfo("com.example.browser", true);
        assertEquals("a deep-link handler must not be chosen",
            "com.example.browser",
            MainActivity.browserPackage(Arrays.asList(deepLink, browser)));
        assertNull("without a browser nothing opens",
            MainActivity.browserPackage(Collections.singletonList(deepLink)));
        assertNull("no candidates means no browser", MainActivity.browserPackage(null));

        Intent pinned = MainActivity.browserIntent(APK_URL, "com.example.browser");
        assertEquals(Intent.ACTION_VIEW, pinned.getAction());
        assertEquals(APK_URL, pinned.getDataString());
        assertTrue(pinned.hasCategory(Intent.CATEGORY_BROWSABLE));
        assertEquals("the browser package is pinned on the real URL", "com.example.browser", pinned.getPackage());
    }

    private static ResolveInfo resolveInfo(String packageName, boolean webBrowser) {
        ResolveInfo info = new ResolveInfo();
        info.activityInfo = new ActivityInfo();
        info.activityInfo.packageName = packageName;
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

    private static void dismissNoticeAndCheckLayout(String offered) {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<View> noticeRef = new AtomicReference<>();
            scenario.onActivity(activity -> {
                activity.showUpdateNotice(offered, "1.0.0");
                ViewGroup root = activity.findViewById(android.R.id.content);
                View page = root.getChildAt(0);
                assertNotNull("the page stays under the notice", page);
                root.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(1920, View.MeasureSpec.EXACTLY));
                root.layout(0, 0, 1080, 1920);
                View host = root.getChildAt(root.getChildCount() - 1);
                assertNotNull("a notice host is added", host);
                assertTrue("the notice host reserves real height", host.getHeight() > 0);
                assertEquals("the page is reduced by the notice height",
                    host.getHeight(), ((ViewGroup.MarginLayoutParams) page.getLayoutParams()).bottomMargin);
                noticeRef.set(host);
            });
            // The notice is dismissed by its real button, not a test-only hook.
            scenario.onActivity(activity -> {
                View host = noticeRef.get();
                View notice = ((ViewGroup) host).getChildAt(0);
                Button dismiss = findButtonByText((ViewGroup) notice,
                    activity.getString(R.string.update_notice_dismiss));
                assertNotNull("the dismiss button must exist", dismiss);
                dismiss.performClick();
                ViewGroup root = activity.findViewById(android.R.id.content);
                assertEquals("the notice is removed", 1, root.getChildCount());
                View page = root.getChildAt(0);
                assertEquals("the page is restored to full height",
                    0, ((ViewGroup.MarginLayoutParams) page.getLayoutParams()).bottomMargin);
                activity.showUpdateNotice(offered, "1.0.0");
                assertEquals("a dismissed notice must not be shown again", 1, root.getChildCount());
            });
        }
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

    @Test
    public void offeredUpdateAndItsDeferralLeaveTheShiftDraftAndOperationIntact() throws Exception {
        Context context = isolated();
        DraftStore drafts = new DraftStore(context);
        OperationStore operations = new OperationStore(context);
        try {
            drafts.saveInstallation(INSTALLATION, binding());
            DraftStore.SaveResult saved = drafts.save(DRAFT, SHIFT, null, lines(), 3);
            assertNotNull("fixture draft must save", saved);
            assertTrue("fixture operation must propose",
                operations.propose(OPERATION, DRAFT, 3, "synthetic-terms", scope()));
            operations.canonicalize(OPERATION, OPERATION, OperationStore.STATE_RESERVED, 3, 1);

            JSONObject before = new JSONObject(drafts.draft(DRAFT).toString());
            assertEquals(SHIFT, before.getString("shiftId"));
            assertEquals(3, before.getInt("revision"));

            // A higher approved version offers a non-blocking notice...
            String offered = Updates.approvedUrl(approved(2), 1L, SHA_B);
            assertEquals(APK_URL, offered);
            dismissNoticeAndCheckLayout(offered);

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

            // A fresh process reads the same encrypted stores: continuity across the upgrade path.
            DraftStore reopenedDrafts = new DraftStore(context);
            OperationStore reopenedOperations = new OperationStore(context);
            JSONObject reopened = reopenedDrafts.draft(DRAFT);
            assertNotNull("draft must survive a restart", reopened);
            assertEquals(SHIFT, reopened.getString("shiftId"));
            assertEquals(3, reopened.getInt("revision"));
            assertEquals(1, reopenedOperations.pendingEntries(scope()).length());
        } finally {
            java.io.File directory = context.getNoBackupFilesDir();
            java.io.File[] files = directory.listFiles();
            if (files != null) for (java.io.File file : files) file.delete();
            directory.delete();
        }
    }
}

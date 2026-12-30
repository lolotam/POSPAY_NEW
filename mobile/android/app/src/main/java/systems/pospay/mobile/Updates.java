package systems.pospay.mobile;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import java.security.MessageDigest;
import org.json.JSONObject;

/**
 * Android update gate (037-H T048, FR-026). The first-party release manifest
 * is the only update source: approvedUrl validates its exact approved
 * metadata — matching package, expected installed signing identity, stable
 * numeric version, a tag pinned to that version, the version-specific HTTPS
 * asset of the approved repository and lowercase SHA-256 digests — and
 * returns the pinned link only for a strictly higher version. Every other
 * answer (absent, unrelated, prerelease, the latest shortcut, stale, current,
 * malformed) is null, and no failure here ever interrupts business use. The
 * current build shows no upgrade prompt, there is no automatic install and
 * the browser opens only on explicit user action.
 */
final class Updates {
    private static final String PACKAGE = "systems.pospay.mobile";
    private static final String APK_HOST = "https://github.com";
    private static final String REPO_PATH = "/lolotam/POSPAY_NEW/releases/download/";
    private static final String ASSET = "/PosPay.apk";
    private static final String TAG_PREFIX = "android-v";

    private Updates() {}

    /**
     * The pinned version-specific APK link when the manifest describes an
     * approved, stable, strictly higher release signed by the installed
     * identity, otherwise null. Never points at the latest repository
     * shortcut.
     */
    static String approvedUrl(JSONObject manifest, long installedCode, String installedSignerSha256) {
        String url = validatedReleaseUrl(manifest, installedSignerSha256);
        return url != null && installedCode > 0 && offeredCode(manifest.opt("versionCode")) > installedCode ? url : null;
    }

    static String validatedReleaseUrl(JSONObject manifest, String installedSignerSha256) {
        if (manifest == null) return null;
        try {
            if (!PACKAGE.equals(manifest.optString("packageName", null))) return null;
            if (offeredCode(manifest.opt("versionCode")) <= 0) return null;
            String versionName = manifest.optString("versionName", null);
            if (versionName == null || !stableVersion(versionName)) return null;
            String tag = manifest.optString("tag", null);
            if (tag == null || !tag.equals(TAG_PREFIX + versionName)) return null;
            String apkUrl = manifest.optString("apkUrl", null);
            if (apkUrl == null || !pinnedAsset(apkUrl, tag)) return null;
            if (!hexDigest(manifest.optString("sha256", null))) return null;
            String signerSha256 = manifest.optString("signerSha256", null);
            if (installedSignerSha256 == null || !hexDigest(signerSha256)
                || !signerSha256.equals(installedSignerSha256)) return null;
            return apkUrl;
        } catch (RuntimeException malformed) {
            return null;
        }
    }

    /**
     * The installed build's monotonic version code, or 0 when the package
     * identity cannot be read (an unreadable code then never matches an
     * offered update).
     */
    static long installedCode(Context context) {
        try {
            PackageInfo info = context.getPackageManager()
                .getPackageInfo(context.getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) return info.getLongVersionCode();
            return info.versionCode;
        } catch (Exception unavailable) {
            return 0;
        }
    }

    /**
     * The lowercase SHA-256 of the installed signer, or null when the signing
     * identity is unavailable, unexpected or unreadable.
     */
    static String installerSha256(Context context) {
        try {
            PackageManager manager = context.getPackageManager();
            Signature[] signatures;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                PackageInfo info = manager.getPackageInfo(
                    context.getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
                if (info == null || info.signingInfo == null) return null;
                signatures = info.signingInfo.hasMultipleSigners()
                    ? info.signingInfo.getApkContentsSigners()
                    : info.signingInfo.getSigningCertificateHistory();
            } else {
                PackageInfo info = manager.getPackageInfo(
                    context.getPackageName(), PackageManager.GET_SIGNATURES);
                signatures = info.signatures;
            }
            if (signatures == null || signatures.length != 1) return null;
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            StringBuilder hex = new StringBuilder();
            for (byte value : digest.digest(signatures[0].toByteArray())) {
                hex.append(Character.forDigit((value >> 4) & 0xf, 16))
                    .append(Character.forDigit(value & 0xf, 16));
            }
            return hex.toString();
        } catch (Exception unavailable) {
            return null;
        }
    }

    /** JSON numbers only: fractional, string and absent codes are ignored. */
    private static long offeredCode(Object value) {
        if (value instanceof Integer) return (Integer) value;
        if (value instanceof Long) return (Long) value;
        return 0;
    }

    /**
     * The server's exact stable shape: three dot-separated numeric parts
     * ([0-9]+.[0-9]+.[0-9]+), no prerelease suffix, no prefix, no short or
     * long forms.
     */
    private static boolean stableVersion(String versionName) {
        int length = versionName.length();
        if (length == 0 || length > 64) return false;
        int parts = 0;
        int digits = 0;
        for (int i = 0; i < length; i++) {
            char value = versionName.charAt(i);
            if (value >= '0' && value <= '9') {
                digits++;
            } else if (value == '.' && digits > 0 && parts < 2) {
                parts++;
                digits = 0;
            } else {
                return false;
            }
        }
        return parts == 2 && digits > 0;
    }

    /**
     * The approved repository's exact version-specific asset: HTTPS, the
     * pinned tag directory, the PosPay.apk asset and nothing else — so the
     * latest shortcut, foreign repositories, other tags, other assets and
     * queries all fail the pin.
     */
    private static boolean pinnedAsset(String apkUrl, String tag) {
        if (apkUrl.length() > 512 || apkUrl.indexOf('?') >= 0 || apkUrl.indexOf('#') >= 0) return false;
        return apkUrl.equals(APK_HOST + REPO_PATH + tag + ASSET);
    }

    private static boolean hexDigest(String value) {
        if (value == null || value.length() != 64) return false;
        for (int i = 0; i < value.length(); i++) {
            char hex = value.charAt(i);
            if (!((hex >= '0' && hex <= '9') || (hex >= 'a' && hex <= 'f'))) return false;
        }
        return true;
    }
}

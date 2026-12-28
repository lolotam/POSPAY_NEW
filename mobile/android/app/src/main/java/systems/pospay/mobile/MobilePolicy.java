package systems.pospay.mobile;

import com.getcapacitor.PluginCall;
import java.util.Locale;
import java.util.regex.Pattern;

final class MobilePolicy {
    static final int TOKEN_LENGTH = 80;
    private static final String UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
    private static final Pattern ID = Pattern.compile(UUID, Pattern.CASE_INSENSITIVE);
    private static final Pattern BEARER = Pattern.compile(UUID + "\\.[A-Za-z0-9_-]{43}");
    private static final Pattern EMAIL = Pattern.compile("(?:[A-Za-z0-9_'+-]+\\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\\.)+[A-Za-z]{2,}");

    private MobilePolicy() {}

    static boolean acceptsOrigin(String origin) {
        return "https://api.pospay.test".equals(origin);
    }

    static boolean configured() {
        String origin = BuildConfig.POSPAY_MOBILE_API_ORIGIN;
        return BuildConfig.DEBUG ? acceptsOrigin(origin) : "https://api.pospay.systems".equals(origin);
    }

    static String linkHost() {
        if (!configured()) return null;
        return BuildConfig.DEBUG ? "api.pospay.test" : "api.pospay.systems";
    }

    static boolean validVersion(Object version) {
        return Integer.valueOf(1).equals(version);
    }

    static boolean logoutConfirmed(boolean localCleared, boolean remoteRequired, boolean remoteAcknowledged) {
        return localCleared && (!remoteRequired || remoteAcknowledged);
    }

    static boolean validInput(PluginCall call, String... fields) {
        if (!validVersion(call.getData().opt("version"))) {
            call.reject("Unsupported mobile version", "MOBILE_VERSION_UNSUPPORTED");
            return false;
        }
        if (call.getData().length() == fields.length + 1) {
            boolean valid = true;
            for (String field : fields) valid &= call.getData().opt(field) instanceof String;
            if (valid) return true;
        }
        badInput(call);
        return false;
    }

    static void badInput(PluginCall call) {
        call.reject("Invalid request", "INVALID_REQUEST");
    }

    static boolean validEmail(String value) {
        return value.length() <= 254 && EMAIL.matcher(value).matches();
    }

    static String uuid(String value) {
        return value.length() == 36 && ID.matcher(value).matches() ? value.toLowerCase(Locale.ROOT) : null;
    }

    static boolean validToken(String value) {
        return value.length() == TOKEN_LENGTH && BEARER.matcher(value).matches();
    }

    static boolean validBranchName(String value) {
        return !value.trim().isEmpty() && value.length() <= 200 && value.chars().noneMatch(Character::isISOControl);
    }
}

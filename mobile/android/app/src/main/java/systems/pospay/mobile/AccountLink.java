package systems.pospay.mobile;

import android.content.Intent;
import android.net.Uri;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class AccountLink {
    private static final Pattern INVITE = Pattern.compile("/invite/([A-Za-z0-9_-]{43})");
    private static final Pattern STAFF = Pattern.compile("/c/([a-z0-9][a-z0-9-]{0,48}[a-z0-9]|[a-z0-9])/forgot-password");
    private static final Pattern RESET_QUERY = Pattern.compile("token=([A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+){2})");

    final String kind;
    final String token;
    final String tenantSlug;

    private AccountLink(String kind, String token, String tenantSlug) {
        this.kind = kind;
        this.token = token;
        this.tenantSlug = tenantSlug;
    }

    private static boolean approved(Uri uri) {
        String host = MobilePolicy.linkHost();
        return host != null && uri != null && "https".equals(uri.getScheme()) && host.equals(uri.getEncodedAuthority())
            && uri.getEncodedFragment() == null;
    }

    static boolean validInviteUrl(Object value) {
        if (!(value instanceof String) || ((String) value).length() > 320) return false;
        Uri uri = Uri.parse((String) value);
        String path = uri.getEncodedPath();
        return approved(uri) && uri.getEncodedQuery() == null && path != null && INVITE.matcher(path).matches();
    }

    static AccountLink from(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return null;
        Uri uri = intent.getData();
        if (!approved(uri)) return null;
        String path = uri.getEncodedPath();
        if (path == null || path.length() > 265) return null;
        String query = uri.getEncodedQuery();
        Matcher invite = INVITE.matcher(path);
        if (query == null && invite.matches()) return new AccountLink("invite", invite.group(1), null);
        if (query == null || query.length() > 1030) return null;
        Matcher reset = RESET_QUERY.matcher(query);
        if (!reset.matches()) return null;
        if ("/reset-password".equals(path)) return new AccountLink("reset", reset.group(1), null);
        Matcher staff = STAFF.matcher(path);
        return staff.matches() ? new AccountLink("reset", reset.group(1), staff.group(1)) : null;
    }
}

package systems.pospay.mobile;

import com.getcapacitor.JSObject;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import systems.pospay.mobile.MobileTransport.Action;

/**
 * Draft contract (037c-contract.txt lines 3-5): bounded inputs in, validated
 * projections out. The installation ID and binding secret stay inside this
 * class and the native store; the page receives business fields only and the
 * sealed cart contents never travel to the server. Amounts are KWD decimal
 * strings with exactly three fractional digits; revisions are positive
 * integers; digests are 64 lowercase hex characters.
 */
final class DraftProtocol {
    static final String ACTION_OPEN = "open";
    static final String ACTION_CHECK = "check";
    static final String ACTION_DISCARD = "discard";
    static final String ACTION_EXPIRE = "expire";
    static final int MAX_LINES = 200;
    static final int MAX_QUANTITY = 99999;
    private static final int MAX_META = 256;
    private static final Pattern MONEY = Pattern.compile("[0-9]{1,6}\\.[0-9]{3}");
    private static final Pattern DIGEST = Pattern.compile("[0-9a-f]{64}");

    private DraftProtocol() {}

    private interface Check { boolean test(Object value); }

    static boolean id(Object value) {
        return value instanceof String && MobilePolicy.uuid((String) value) != null;
    }

    /** Save input: {draftId?, shiftId, customerId?, lines}. Returns the cleaned field set or null. */
    static JSONObject saveInput(JSONObject in) {
        if (!fields(in, "?draftId", "shiftId", "?customerId", "lines")) return null;
        if (in.has("draftId") && !id(in.opt("draftId"))) return null;
        if (!id(in.opt("shiftId")) || !optional(in, "customerId", DraftProtocol::id) || !lines(in.optJSONArray("lines"), 1)) {
            return null;
        }
        return in;
    }

    /** Lines for a save: positive integer quantities, KWD prices, unique items, bounded count. */
    static boolean lines(JSONArray lines, int minQuantity) {
        if (lines == null || lines.length() == 0 || lines.length() > MAX_LINES) return false;
        Set<Object> itemIds = new HashSet<>();
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            if (line == null || !fields(line, "itemId", "quantity", "price") || !id(line.opt("itemId"))
                || !count(line.opt("quantity"), MAX_QUANTITY, minQuantity) || !money(line.opt("price"))
                || !itemIds.add(line.opt("itemId"))) return false;
        }
        return true;
    }

    /**
     * Quote body for the stored draft: the draft's own issuer binding (the
     * context it was last validated under), never a page-supplied scope.
     */
    static JSONObject quoteBody(String installationId, JSONObject draft) throws JSONException {
        JSONObject body = new JSONObject()
            .put("installationId", installationId)
            .put("binding", draft.optString("binding"))
            .put("revision", draft.optInt("revision", 0))
            .put("digest", draft.optString("digest"))
            .put("shiftId", draft.optString("shiftId"))
            .put("lines", draft.optJSONArray("lines"));
        if (draft.has("customerId")) body.put("customerId", draft.optString("customerId"));
        return body;
    }

    /** Review-access body: the sealed draft's issuer binding plus the enumerated action and, for grant actions, the grant. */
    static JSONObject reviewBody(String installationId, String binding, int revision, String digest,
                                 String action, String grant) throws JSONException {
        JSONObject body = new JSONObject()
            .put("installationId", installationId)
            .put("binding", binding)
            .put("revision", revision)
            .put("digest", digest)
            .put("action", action);
        if (grant != null) body.put("grant", grant);
        return body;
    }

    /** bind response: {installationId,binding,tenantId,branchId,userId}. */
    static boolean bindResponse(JSONObject data) {
        return fields(data, "installationId", "binding", "tenantId", "branchId", "userId")
            && id(data.opt("installationId")) && opaque(data.opt("binding"))
            && id(data.opt("tenantId")) && id(data.opt("branchId")) && id(data.opt("userId"));
    }

    /** quote response: {status,lines:[{itemId,quantity,price}],total}; zero quantities carry stock refusals. */
    static boolean quoteResponse(JSONObject data) {
        if (!fields(data, "status", "lines", "total") || !money(data.opt("total"))) return false;
        String status = data.optString("status", "");
        if (!"ready".equals(status) && !"changed".equals(status) && !"insufficient".equals(status)) return false;
        return lines(data.optJSONArray("lines"), 0);
    }

    static String quoteStatus(JSONObject data) {
        return data.optString("status", "");
    }

    /** review-access "open" response: {grant,expiresAt} with epoch milliseconds. */
    static boolean reviewOpenResponse(JSONObject data) {
        return fields(data, "grant", "expiresAt") && opaque(data.opt("grant")) && epoch(data.opt("expiresAt"));
    }

    static boolean successResponse(JSONObject data) {
        return fields(data, "success") && Boolean.TRUE.equals(data.opt("success"));
    }

    static long expiresAt(JSONObject data) {
        return data.optLong("expiresAt", 0);
    }

    private static boolean fields(JSONObject data, String... specification) {
        Set<String> remaining = new HashSet<>();
        for (String field : specification) {
            if (field.startsWith("?")) remaining.add(field.substring(1));
            else if (!data.has(field)) return false;
            else remaining.add(field);
        }
        for (Iterator<String> keys = data.keys(); keys.hasNext();) {
            if (!remaining.contains(keys.next())) return false;
        }
        return true;
    }

    private static boolean optional(JSONObject data, String key, Check check) {
        return !data.has(key) || check.test(data.opt(key));
    }

    /** Opaque server-issued strings (binding, grant): bounded, printable, no secrets logged. */
    private static boolean opaque(Object value) {
        if (!(value instanceof String)) return false;
        String candidate = (String) value;
        return !candidate.isEmpty() && candidate.length() <= MAX_META
            && candidate.chars().noneMatch(Character::isISOControl)
            && StandardCharsets.UTF_8.newEncoder().canEncode(candidate);
    }

    private static boolean money(Object value) {
        return value instanceof String && MONEY.matcher((String) value).matches();
    }

    /** Draft reader numbers arrive as Long; accept any integral Number in range. */
    private static boolean count(Object value, int max, int min) {
        return value instanceof Number && ((Number) value).longValue() == (long) ((Number) value).intValue()
            && ((Number) value).intValue() >= min && ((Number) value).intValue() <= max;
    }

    private static boolean epoch(Object value) {
        return value instanceof Number && ((Number) value).longValue() > 0;
    }

    /** Supervisor context: tenant/branch pairs this reviewer may act on, from the validated account context. */
    static JSONArray authorizedScopes(JSObject context) {
        JSONArray out = new JSONArray();
        JSONArray companies = context.optJSONArray("companies");
        if (companies == null) return out;
        for (int i = 0; i < companies.length(); i++) {
            JSONObject company = companies.optJSONObject(i);
            JSONArray branches = company == null ? null : company.optJSONArray("branches");
            if (branches == null) continue;
            for (int j = 0; j < branches.length(); j++) {
                JSONObject branch = branches.optJSONObject(j);
                if (branch == null) continue;
                out.put(new JSONArray().put(company.optString("id")).put(branch.optString("id")));
            }
        }
        return out;
    }

    static boolean scopeAuthorized(JSONArray scopes, JSONObject draftScope) {
        String tenant = draftScope.optString("tenantId");
        String branch = draftScope.optString("branchId");
        for (int i = 0; i < scopes.length(); i++) {
            JSONArray pair = scopes.optJSONArray(i);
            if (pair != null && pair.length() == 2 && tenant.equals(pair.optString(0)) && branch.equals(pair.optString(1))) {
                return true;
            }
        }
        return false;
    }

    static JSObject validatedResponse(Action action, JSONObject data) throws JSONException, MobileTransport.Failure {
        boolean valid;
        switch (action) {
            case DRAFT_BIND: valid = bindResponse(data); break;
            case DRAFT_QUOTE: valid = quoteResponse(data); break;
            case DRAFT_REVIEW: valid = reviewOpenResponse(data) || successResponse(data); break;
            default: valid = false;
        }
        if (!valid) throw new MobileTransport.Failure(0, "INVALID_RESPONSE");
        return JSObject.fromJSONObject(data);
    }
}

package systems.pospay.mobile;

import com.getcapacitor.JSObject;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Iterator;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import systems.pospay.mobile.MobileTransport.Action;

final class AccountProtocol {
    private static final List<String> ROLES = Arrays.asList("owner", "manager", "cashier", "technician", "chef", "waiter",
        "system_manager", "accounts_manager", "sales_manager", "purchase_manager", "hr_manager", "stock_manager",
        "pos_user", "report_user", "dealer_sales");
    private static final List<String> BUSINESS_TYPES = Arrays.asList("retail", "restaurant", "supermarket", "auto_service", "dealership", "salon");
    private static final List<String> CURRENCIES = Arrays.asList("KWD", "SAR", "AED", "QAR", "BHD", "OMR");

    private AccountProtocol() {}

    static JSONObject input(Action action, JSONObject in) {
        switch (action) {
            case SELECT_CONTEXT:
                if (!fields(in, "tenantId", "?branchId") || !id(in.opt("tenantId"))
                    || !optional(in, "branchId", AccountProtocol::id)) return null;
                break;
            case ELIGIBILITY:
                if (in.length() != 0) return null;
                break;
            case REGISTER:
                if (!fields(in, "fullName", "email", "password", "country", "tosAcceptedAt", "?phone")
                    || !nonblank(in.opt("fullName"), 255) || !email(in.opt("email")) || !strongPassword(in.opt("password"))
                    || !country(in.opt("country")) || !timestamp(in.opt("tosAcceptedAt"))
                    || !optional(in, "phone", AccountProtocol::phone)) return null;
                break;
            case FORGOT_PASSWORD:
                if (!fields(in, "email", "locale", "?tenantSlug") || !email(in.opt("email"))
                    || !oneOf(in.opt("locale"), "ar", "en") || !optional(in, "tenantSlug", AccountProtocol::tenantSlug)) return null;
                break;
            case RESET_PASSWORD:
                if (!fields(in, "newPassword") || !strongPassword(in.opt("newPassword"))) return null;
                break;
            case ACCEPT_INVITE:
                if (!fields(in, "password", "?fullName", "?confirmPassword") || !password(in.opt("password"))) return null;
                if (in.has("fullName") || in.has("confirmPassword")) {
                    if (!nonblank(in.opt("fullName"), 255) || !strongPassword(in.opt("password"))
                        || !in.opt("password").equals(in.opt("confirmPassword"))) return null;
                }
                break;
            case CREATE_COMPANY:
                if (!fields(in, "name", "slug", "businessType", "country", "dateFormat", "timeFormat",
                    "?email", "?phone", "?address", "?currency", "?aiEnabled")
                    || !nonblank(in.opt("name"), 255) || !nonblank(in.opt("slug"), 25)
                    || !((String) in.opt("slug")).matches("[a-z0-9][a-z0-9-]{1,23}[a-z0-9]")
                    || !known(in.opt("businessType"), BUSINESS_TYPES) || !country(in.opt("country"))
                    || !nonblank(in.opt("dateFormat"), 50) || !nonblank(in.opt("timeFormat"), 50)
                    || !optional(in, "email", AccountProtocol::email) || !optional(in, "phone", AccountProtocol::phone)
                    || !optional(in, "address", value -> text(value, 500))
                    || !optional(in, "currency", value -> known(value, CURRENCIES))
                    || !optional(in, "aiEnabled", value -> value instanceof Boolean)) return null;
                break;
            case ROLES:
                if (!fields(in, "tenantId") || !id(in.opt("tenantId"))) return null;
                break;
            case CONTACT:
                if (!fields(in, "tenantId", "userId", "phone") || !id(in.opt("tenantId")) || !id(in.opt("userId"))
                    || !(in.isNull("phone") || phone(in.opt("phone")))) return null;
                break;
            case INVITE:
                if (!fields(in, "tenantId", "email", "role", "branchIds", "?customRoleId")
                    || !id(in.opt("tenantId")) || !email(in.opt("email")) || !known(in.opt("role"), ROLES)
                    || !uniqueIds(in.optJSONArray("branchIds")) || !optional(in, "customRoleId", AccountProtocol::id)) return null;
                break;
            case PREFERENCES:
                if (!fields(in, "language") || !oneOf(in.opt("language"), "ar", "en")) return null;
                break;
            default:
                return null;
        }
        return in;
    }

    static JSObject response(Action action, JSONObject data) throws JSONException, MobileTransport.Failure {
        boolean valid;
        switch (action) {
            case CONTEXT: case SELECT_CONTEXT:
                valid = context(data);
                break;
            case ELIGIBILITY:
                valid = fields(data, "canCreateCompany", "reason", "nextCompanyFlow")
                    && data.opt("canCreateCompany") instanceof Boolean
                    && (data.isNull("reason") || nonblank(data.opt("reason"), 120))
                    && (data.isNull("nextCompanyFlow") || oneOf(data.opt("nextCompanyFlow"), "trial", "credit", "paid"));
                break;
            case ROLES:
                valid = roles(data);
                break;
            case INVITE:
                valid = fields(data, "success", "inviteUrl") && Boolean.TRUE.equals(data.opt("success"))
                    && AccountLink.validInviteUrl(data.opt("inviteUrl"));
                break;
            case CREATE_COMPANY:
                valid = fields(data, "success", "pending") && Boolean.TRUE.equals(data.opt("success"))
                    && data.opt("pending") instanceof Boolean;
                break;
            default:
                valid = fields(data, "success") && Boolean.TRUE.equals(data.opt("success"));
        }
        if (!valid) throw new MobileTransport.Failure(0, "INVALID_RESPONSE");
        return JSObject.fromJSONObject(data);
    }

    private static boolean context(JSONObject data) {
        if (!fields(data, "language", "companies", "tenantId", "branchId", "landing", "canManageUsers")
            || !(data.isNull("language") || oneOf(data.opt("language"), "ar", "en"))
            || !oneOf(data.opt("landing"), "account", "pos", "summary", "workspace")
            || !(data.opt("canManageUsers") instanceof Boolean)) return false;
        JSONArray companies = data.optJSONArray("companies");
        if (companies == null || companies.length() > 200) return false;
        Object tenant = data.opt("tenantId");
        Object branch = data.opt("branchId");
        if (tenant != JSONObject.NULL && !id(tenant) || branch != JSONObject.NULL && !id(branch)) return false;
        if (tenant == JSONObject.NULL && (branch != JSONObject.NULL || data.optBoolean("canManageUsers"))) return false;
        if (branch == JSONObject.NULL && !"account".equals(data.opt("landing"))) return false;
        Set<Object> ids = new HashSet<>();
        boolean tenantFound = tenant == JSONObject.NULL;
        boolean branchFound = branch == JSONObject.NULL;
        for (int i = 0; i < companies.length(); i++) {
            JSONObject company = companies.optJSONObject(i);
            if (company == null || !fields(company, "id", "name", "role", "branches")
                || !id(company.opt("id")) || !ids.add(company.opt("id")) || !nonblank(company.opt("name"), 255)
                || !known(company.opt("role"), ROLES)) return false;
            boolean selected = tenant.equals(company.opt("id"));
            tenantFound |= selected;
            JSONArray branches = company.optJSONArray("branches");
            if (branches == null || branches.length() > 500) return false;
            Set<Object> branchIds = new HashSet<>();
            for (int j = 0; j < branches.length(); j++) {
                JSONObject row = branches.optJSONObject(j);
                if (row == null || !fields(row, "id", "name") || !id(row.opt("id")) || !branchIds.add(row.opt("id"))
                    || !nonblank(row.opt("name"), 200)) return false;
                branchFound |= selected && branch.equals(row.opt("id"));
            }
        }
        return tenantFound && branchFound;
    }

    private static boolean roles(JSONObject data) {
        if (!fields(data, "roles", "staff")) return false;
        JSONArray roles = data.optJSONArray("roles");
        JSONArray staff = data.optJSONArray("staff");
        if (roles == null || roles.length() > 300 || staff == null || staff.length() > 500) return false;
        for (int i = 0; i < roles.length(); i++) {
            JSONObject role = roles.optJSONObject(i);
            if (role == null || !fields(role, "role", "permissions", "?customRoleId") || !known(role.opt("role"), ROLES)
                || !optional(role, "customRoleId", AccountProtocol::id)) return false;
            JSONArray permissions = role.optJSONArray("permissions");
            if (permissions == null || permissions.length() > 400) return false;
            for (int j = 0; j < permissions.length(); j++) {
                if (!nonblank(permissions.opt(j), 100)) return false;
            }
        }
        for (int i = 0; i < staff.length(); i++) {
            JSONObject person = staff.optJSONObject(i);
            if (person == null || !fields(person, "id", "fullName", "phone") || !id(person.opt("id"))
                || !nonblank(person.opt("fullName"), 255) || !(person.isNull("phone") || text(person.opt("phone"), 20))) return false;
        }
        return true;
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

    private interface Check { boolean test(Object value); }

    private static boolean optional(JSONObject data, String key, Check check) {
        return !data.has(key) || check.test(data.opt(key));
    }

    private static boolean uniqueIds(JSONArray values) {
        if (values == null || values.length() > 100) return false;
        Set<String> ids = new HashSet<>();
        for (int i = 0; i < values.length(); i++) {
            Object value = values.opt(i);
            if (!id(value) || !ids.add(MobilePolicy.uuid((String) value))) return false;
        }
        return true;
    }

    private static boolean id(Object value) { return value instanceof String && MobilePolicy.uuid((String) value) != null; }
    private static boolean email(Object value) { return value instanceof String && MobilePolicy.validEmail((String) value); }

    private static boolean text(Object value, int max) {
        return value instanceof String && ((String) value).length() <= max
            && ((String) value).chars().noneMatch(Character::isISOControl)
            && StandardCharsets.UTF_8.newEncoder().canEncode((String) value);
    }

    private static boolean nonblank(Object value, int max) { return text(value, max) && !((String) value).trim().isEmpty(); }
    private static boolean oneOf(Object value, String... choices) {
        for (String choice : choices) if (choice.equals(value)) return true;
        return false;
    }

    private static boolean known(Object value, List<String> choices) { return value instanceof String && choices.contains(value); }
    private static boolean country(Object value) { return nonblank(value, 10) && ((String) value).length() >= 2; }
    private static boolean tenantSlug(Object value) {
        return nonblank(value, 50) && ((String) value).matches("[a-z0-9](?:[a-z0-9-]*[a-z0-9])?");
    }

    private static boolean phone(Object value) {
        return nonblank(value, 20) && ((String) value).matches("[+0-9(). -]+")
            && ((String) value).replaceAll("[^0-9]", "").matches("[0-9]{7,15}");
    }

    private static boolean password(Object value) {
        return value instanceof String && !((String) value).isEmpty() && ((String) value).length() <= 128
            && StandardCharsets.UTF_8.newEncoder().canEncode((String) value);
    }

    private static boolean strongPassword(Object value) {
        if (!password(value) || ((String) value).length() < 8) return false;
        String candidate = (String) value;
        return candidate.getBytes(StandardCharsets.UTF_8).length <= 72
            && candidate.chars().anyMatch(c -> c >= 'a' && c <= 'z')
            && candidate.chars().anyMatch(c -> c >= 'A' && c <= 'Z')
            && candidate.chars().anyMatch(c -> c >= '0' && c <= '9');
    }

    private static boolean timestamp(Object value) {
        if (!nonblank(value, 35)) return false;
        try {
            Instant.parse((String) value);
            return true;
        } catch (DateTimeParseException badTimestamp) {
            return false;
        }
    }
}

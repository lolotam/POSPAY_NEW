package systems.pospay.mobile;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Iterator;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Draft persistence (037-C, T020). One encrypted JSON blob in app-private
 * no-backup storage, sealed with a dedicated Android Keystore AES/GCM key.
 *
 * Scope rule: every draft is bound to the server-issued installation plus the
 * membership/tenant/branch captured from the current binding at first save.
 * A draft is readable or quotable only while the stored binding scope still
 * matches, so context switches and account switches deny access without any
 * page-supplied context. Explicit sign-out and sign-in purge the active
 * (editable/locked) drafts; sealed drafts survive for supervisor review until
 * they are explicitly discarded or their 24-hour sealed interval expires.
 *
 * Expiry rule (PM storage default, data-model.md): an unconfirmed draft is
 * destroyed after 24 hours without a save; a sealed draft is destroyed 24
 * hours after sealing. Either destruction leaves a content-free disposal
 * record that PosPayDraft reports through the audited review-access "expire"
 * action on the next authorized connection. No payment, tender, receipt or
 * replay data ever enters this store; pending payment evidence stays in the
 * separate operation registry (T022+).
 */
final class DraftStore {
    static final long EXPIRY_MILLIS = 24L * 60 * 60 * 1000;
    static final int MAX_DRAFTS = 50;
    static final int MAX_DISPOSALS = 50;
    static final String STATE_EDITABLE = "editable";
    static final String STATE_LOCKED = "locked";
    static final String STATE_SEALED = "sealed";
    private static final String PROVIDER = "AndroidKeyStore";
    private final String alias;
    private static final int IV_BYTES = 12;
    private static final int TAG_BYTES = 16;
    private static final int DIGEST_CHARS = 64;
    private final AtomicFile file;
    private JSONObject root;

    DraftStore(Context context) {
        alias = SessionVault.storeAlias(context, "pospay.mobile.drafts.v1");
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), "mobile-drafts.v1"));
    }

    /** Canonical content digest: stable per cart, opaque to the server beyond equality checks. */
    static String digest(String shiftId, String customerId, JSONArray lines) throws JSONException, GeneralSecurityException {
        StringBuilder canonical = new StringBuilder().append(shiftId).append('\n')
            .append(customerId == null ? "-" : customerId).append('\n');
        String[][] sorted = new String[lines.length()][];
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.getJSONObject(i);
            sorted[i] = new String[] { line.getString("itemId"),
                line.getInt("quantity") + "|" + line.getString("price") };
        }
        Arrays.sort(sorted, (left, right) -> left[0].compareTo(right[0]));
        for (String[] row : sorted) canonical.append(row[0]).append('|').append(row[1]).append('\n');
        byte[] hash = MessageDigest.getInstance("SHA-256")
            .digest(canonical.toString().getBytes(StandardCharsets.UTF_8));
        StringBuilder hex = new StringBuilder(DIGEST_CHARS);
        for (byte value : hash) hex.append(Character.forDigit((value >> 4) & 0xf, 16)).append(Character.forDigit(value & 0xf, 16));
        return hex.toString();
    }

    private synchronized JSONObject store() {
        if (root == null) root = load();
        return root;
    }

    private JSONObject load() {
        try (DataInputStream input = new DataInputStream(file.openRead())) {
            byte[] iv = new byte[IV_BYTES];
            input.readFully(iv);
            byte[] sealed = new byte[input.available()];
            input.readFully(sealed);
            SecretKey key = key(false);
            if (key == null) return fresh();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BYTES * Byte.SIZE, iv));
            JSONObject loaded = new JSONObject(new String(cipher.doFinal(sealed), StandardCharsets.UTF_8));
            return loaded.has("installation") && loaded.has("binding") && loaded.has("drafts") && loaded.has("disposals")
                ? loaded : fresh();
        } catch (FileNotFoundException absent) {
            return fresh();
        } catch (IOException | GeneralSecurityException | JSONException | RuntimeException unreadable) {
            // A store that cannot be decrypted never falls back to plaintext drafts.
            return fresh();
        }
    }

    private static JSONObject fresh() {
        try {
            return new JSONObject().put("installation", JSONObject.NULL)
                .put("binding", JSONObject.NULL)
                .put("drafts", new JSONObject())
                .put("disposals", new JSONArray());
        } catch (JSONException impossible) {
            throw new AssertionError(impossible);
        }
    }

    private synchronized void persist() throws IOException, GeneralSecurityException {
        SecretKey key = key(true);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key);
        if (cipher.getIV().length != IV_BYTES) throw new GeneralSecurityException();
        byte[] sealed = cipher.doFinal(store().toString().getBytes(StandardCharsets.UTF_8));
        FileOutputStream output = file.startWrite();
        try {
            output.write(cipher.getIV());
            output.write(sealed);
            output.getFD().sync();
            file.finishWrite(output);
        } catch (IOException | RuntimeException error) {
            file.failWrite(output);
            throw error;
        }
        if (!file.getBaseFile().isFile()) throw new IOException();
    }

    private SecretKey key(boolean generate) throws IOException, GeneralSecurityException {
        KeyStore keys = keys();
        SecretKey key = (SecretKey) keys.getKey(alias, null);
        if (key != null || !generate) return key;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
        generator.init(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    private static KeyStore keys() throws IOException, GeneralSecurityException {
        KeyStore keys = KeyStore.getInstance(PROVIDER);
        keys.load(null);
        return keys;
    }

    // ---- installation and binding (native-only secrets) ----

    synchronized String installation() throws IOException, GeneralSecurityException {
        purgeExpired();
        Object value = store().opt("installation");
        return value instanceof String ? (String) value : null;
    }

    synchronized void saveInstallation(String installationId, JSONObject binding) throws IOException, GeneralSecurityException, JSONException {
        store().put("installation", installationId).put("binding", binding);
        persist();
    }

    synchronized JSONObject binding() throws IOException, GeneralSecurityException {
        purgeExpired();
        Object value = store().opt("binding");
        return value instanceof JSONObject ? (JSONObject) value : null;
    }

    synchronized void clearBinding() throws IOException, GeneralSecurityException {
        // Retain the installation and each draft's own issuer metadata.
        try {
            store().put("binding", JSONObject.NULL);
        } catch (JSONException impossible) {
            throw new AssertionError(impossible);
        }
        persist();
    }

    synchronized void purgeActive() throws IOException, GeneralSecurityException {
        JSONObject drafts = store().optJSONObject("drafts");
        if (drafts == null) return;
        Iterator<String> ids = drafts.keys();
        while (ids.hasNext()) {
            JSONObject draft = drafts.optJSONObject(ids.next());
            if (draft != null && !STATE_SEALED.equals(draft.optString("state", STATE_SEALED))) ids.remove();
        }
        persist();
    }

    // ---- expiry and disposal records ----

    private void purgeExpired() throws IOException, GeneralSecurityException {
        boolean changed = false;
        JSONObject drafts = store().optJSONObject("drafts");
        JSONArray disposals = store().optJSONArray("disposals");
        if (drafts == null || disposals == null) return;
        long now = System.currentTimeMillis();
        Iterator<String> ids = drafts.keys();
        while (ids.hasNext()) {
            String id = ids.next();
            JSONObject draft = drafts.optJSONObject(id);
            if (draft == null) continue;
            long anchor = STATE_SEALED.equals(draft.optString("state"))
                ? draft.optLong("sealedAt", 0) : draft.optLong("savedAt", 0);
            if (anchor > 0 && now - anchor < EXPIRY_MILLIS) continue;
            disposals.put(disposal(id, draft, now));
            changed = true;
            ids.remove();
        }
        while (disposals.length() > MAX_DISPOSALS) disposals.remove(0);
        if (changed) persist();
    }

    private static JSONObject disposal(String draftId, JSONObject draft, long now) {
        try {
            return new JSONObject()
                .put("draftId", draftId)
                .put("revision", draft.optInt("revision", 0))
                .put("digest", draft.optString("digest", ""))
                .put("binding", draft.optString("binding", ""))
                .put("scope", draft.optJSONObject("scope"))
                .put("disposedAt", now);
        } catch (JSONException impossible) {
            throw new AssertionError(impossible);
        }
    }

    synchronized JSONArray pendingDisposals() throws IOException, GeneralSecurityException {
        purgeExpired();
        return store().optJSONArray("disposals");
    }

    synchronized void disposeReported(String draftId) throws IOException, GeneralSecurityException {
        JSONArray disposals = store().optJSONArray("disposals");
        if (disposals == null) return;
        for (int i = 0; i < disposals.length(); i++) {
            if (draftId.equals(disposals.optJSONObject(i).optString("draftId"))) {
                disposals.remove(i);
                persist();
                return;
            }
        }
    }

    // ---- drafts ----

    private static boolean scopeMatches(JSONObject binding, JSONObject draft) {
        if (binding == null || draft == null) return false;
        JSONObject scope = draft.optJSONObject("scope");
        return scope != null && binding.optString("tenantId").equals(scope.optString("tenantId"))
            && binding.optString("branchId").equals(scope.optString("branchId"))
            && binding.optString("userId").equals(scope.optString("userId"));
    }

    /** Stores a new revision before the page may display it. The issuer binding is captured per draft. */
    synchronized SaveResult save(String draftId, String shiftId, String customerId, JSONArray lines, int nextRevision)
            throws IOException, GeneralSecurityException, JSONException {
        JSONObject binding = binding();
        if (binding == null) return null;
        JSONObject drafts = store().optJSONObject("drafts");
        if (drafts == null || (!drafts.has(draftId) && drafts.length() >= MAX_DRAFTS)) return null;
        JSONObject existing = drafts.optJSONObject(draftId);
        if (existing != null && (!scopeMatches(binding, existing) || !STATE_EDITABLE.equals(existing.optString("state")))) {
            return null;
        }
        String digest = digest(shiftId, customerId, lines);
        JSONObject scope = new JSONObject()
            .put("tenantId", binding.optString("tenantId"))
            .put("branchId", binding.optString("branchId"))
            .put("userId", binding.optString("userId"));
        JSONObject draft = new JSONObject()
            .put("state", STATE_EDITABLE)
            .put("revision", nextRevision)
            .put("digest", digest)
            .put("binding", binding.optString("binding"))
            .put("shiftId", shiftId)
            .put("lines", lines)
            .put("scope", scope)
            .put("savedAt", System.currentTimeMillis());
        if (customerId != null) draft.put("customerId", customerId);
        drafts.put(draftId, draft);
        persist();
        return new SaveResult(draftId, nextRevision, STATE_EDITABLE, draft.optLong("savedAt") + EXPIRY_MILLIS);
    }

    synchronized JSONObject draft(String draftId) throws IOException, GeneralSecurityException {
        purgeExpired();
        JSONObject binding = binding();
        JSONObject draft = store().optJSONObject("drafts").optJSONObject(draftId);
        return scopeMatches(binding, draft) ? draft : null;
    }

    synchronized void markState(String draftId, String state) throws IOException, GeneralSecurityException, JSONException {
        JSONObject draft = draft(draftId);
        if (draft == null || STATE_SEALED.equals(draft.optString("state"))) return;
        draft.put("state", state);
        if (STATE_SEALED.equals(state)) draft.put("sealedAt", System.currentTimeMillis());
        persist();
    }

    /** Cashier discard of an editable cart; locked and sealed carts leave only through revalidation or review. */
    synchronized void remove(String draftId) throws IOException, GeneralSecurityException {
        JSONObject draft = draft(draftId);
        if (draft == null || !STATE_EDITABLE.equals(draft.optString("state"))) return;
        store().optJSONObject("drafts").remove(draftId);
        persist();
    }

    /** Supervisor discard of an audited sealed cart; the server already validated the grant and recorded disposal. */
    synchronized boolean removeSealed(String draftId) throws IOException, GeneralSecurityException {
        JSONObject draft = draftForReview(draftId);
        if (draft == null) return false;
        store().optJSONObject("drafts").remove(draftId);
        persist();
        return true;
    }

    /** Handles for the page: no sealed draft ever appears here, and only current-scope records pass. */
    synchronized JSONArray handles() throws IOException, GeneralSecurityException {
        purgeExpired();
        JSONObject binding = binding();
        JSONArray out = new JSONArray();
        JSONObject drafts = store().optJSONObject("drafts");
        Iterator<String> ids = drafts.keys();
        while (ids.hasNext()) {
            String id = ids.next();
            JSONObject draft = drafts.optJSONObject(id);
            if (!scopeMatches(binding, draft) || STATE_SEALED.equals(draft.optString("state"))) continue;
            try {
                out.put(new JSONObject()
                    .put("draftId", id)
                    .put("revision", draft.optInt("revision", 0))
                    .put("state", draft.optString("state"))
                    .put("expiresAt", draft.optLong("savedAt") + EXPIRY_MILLIS));
            } catch (JSONException impossible) {
                throw new AssertionError(impossible);
            }
        }
        return out;
    }

    /**
     * Sealed candidates for a validated supervisor: internal metadata only —
     * nothing here crosses to the page until the audited review-access "open"
     * has granted that specific draft (PosPayDraft filters on the grant).
     */
    synchronized JSONArray sealedCandidates(JSONArray authorizedScopes) throws IOException, GeneralSecurityException {
        purgeExpired();
        JSONArray out = new JSONArray();
        JSONObject drafts = store().optJSONObject("drafts");
        Iterator<String> ids = drafts.keys();
        while (ids.hasNext()) {
            String id = ids.next();
            JSONObject draft = drafts.optJSONObject(id);
            if (!STATE_SEALED.equals(draft.optString("state"))) continue;
            if (!scopeAuthorized(authorizedScopes, draft.optJSONObject("scope"))) continue;
            try {
                out.put(new JSONObject()
                    .put("draftId", id)
                    .put("revision", draft.optInt("revision", 0))
                    .put("sealedAt", draft.optLong("sealedAt"))
                    .put("scope", draft.optJSONObject("scope")));
            } catch (JSONException impossible) {
                throw new AssertionError(impossible);
            }
        }
        return out;
    }

    /**
     * Sealed draft for the supervisor review path. Unlike {@link #draft} this
     * does not test the active cashier binding: the sealed cart keeps its own
     * issuer binding and scope, and authorization happens through the
     * supervisor's audited grant instead.
     */
    synchronized JSONObject draftForReview(String draftId) throws IOException, GeneralSecurityException {
        purgeExpired();
        JSONObject draft = store().optJSONObject("drafts").optJSONObject(draftId);
        return draft != null && STATE_SEALED.equals(draft.optString("state")) ? draft : null;
    }

    private static boolean scopeAuthorized(JSONArray scopes, JSONObject draftScope) {
        if (draftScope == null) return false;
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

    /**
     * State sweep for the whole binding scope: a bind refusal on 403 seals
     * every active draft (sell permission revoked), a 401 locks them pending
     * online identity revalidation.
     */
    synchronized void markScopeState(String state) throws IOException, GeneralSecurityException, JSONException {
        JSONObject binding = binding();
        if (binding == null) return;
        JSONObject drafts = store().optJSONObject("drafts");
        boolean changed = false;
        Iterator<String> ids = drafts.keys();
        while (ids.hasNext()) {
            JSONObject draft = drafts.optJSONObject(ids.next());
            if (draft == null || !scopeMatches(binding, draft) || STATE_SEALED.equals(draft.optString("state"))) continue;
            draft.put("state", state);
            if (STATE_SEALED.equals(state)) draft.put("sealedAt", System.currentTimeMillis());
            changed = true;
        }
        if (changed) persist();
    }

    static final class SaveResult {
        final String draftId;
        final int revision;
        final String state;
        final long expiresAt;

        SaveResult(String draftId, int revision, String state, long expiresAt) {
            this.draftId = draftId;
            this.revision = revision;
            this.state = state;
            this.expiresAt = expiresAt;
        }
    }
}

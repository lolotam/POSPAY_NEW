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
import java.util.Iterator;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Operation index persistence (037-D T026, data-model.md "Unresolved operation
 * index"). One encrypted JSON blob in app-private no-backup storage, sealed
 * with a dedicated Android Keystore AES/GCM key â€” the DraftStore recipe, so
 * the index never reaches ordinary backups, WebView storage or logs.
 *
 * The index holds minimal identity only: the proposed operation id, the
 * canonical server id once known, the scoped work reference (the draft id),
 * the reviewed revision and terms fingerprint, the server generation and the
 * mirrored authoritative state. No cart lines, prices, totals, tender or
 * receipt data ever enters this store; the only retained commercial hint is
 * the minimal external-exposure indication (outcome and supplied reference)
 * that must survive until authoritative reconciliation.
 *
 * Scope rule: every entry is partitioned by the membership/tenant/branch
 * scope captured from the live draft binding at reserve time. Entries are
 * readable only while the current binding still matches, so sign-out and
 * context switches make retained evidence inaccessible to any new session
 * without deleting it â€” the server keeps the authoritative record, and the
 * page recovers it through scoped live reads even after this file is lost.
 *
 * Survival rule: entries are never expired or dropped by a timer. Unresolved
 * references survive restart and draft expiration; only an explicitly
 * forgotten terminal marker (committed or closed_no_effect) leaves the store,
 * and the store never purges an unresolved entry to make room.
 */
final class OperationStore {
    static final int MAX_ENTRIES = 50;
    static final String STATE_PROPOSED = "proposed";
    static final String STATE_RESERVED = "reserved";
    static final String STATE_IN_PROGRESS = "in_progress";
    static final String STATE_REVIEW_REQUIRED = "review_required";
    static final String STATE_MANUAL_REVIEW = "manual_review";
    static final String STATE_COMMITTED = "committed";
    static final String STATE_CLOSED_NO_EFFECT = "closed_no_effect";
    private static final String PROVIDER = "AndroidKeyStore";
    private final String alias;
    private static final int IV_BYTES = 12;
    private static final int TAG_BYTES = 16;
    private final AtomicFile file;
    private JSONObject root;

    OperationStore(Context context) {
        alias = SessionVault.storeAlias(context, "pospay.mobile.operations.v1");
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), "mobile-operations.v1"));
    }

    static boolean terminal(String state) {
        return STATE_COMMITTED.equals(state) || STATE_CLOSED_NO_EFFECT.equals(state);
    }

    static boolean unresolved(String state) {
        return !terminal(state);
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
            return loaded.has("operations") ? loaded : fresh();
        } catch (FileNotFoundException absent) {
            return fresh();
        } catch (IOException | GeneralSecurityException | JSONException | RuntimeException unreadable) {
            // A store that cannot be decrypted never falls back to plaintext evidence.
            return fresh();
        }
    }

    private static JSONObject fresh() {
        try {
            return new JSONObject().put("operations", new JSONObject());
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

    private static boolean scopeMatches(JSONObject scope, JSONObject entry) {
        if (scope == null || entry == null) return false;
        JSONObject entryScope = entry.optJSONObject("scope");
        return entryScope != null
            && scope.optString("tenantId").equals(entryScope.optString("tenantId"))
            && scope.optString("branchId").equals(entryScope.optString("branchId"))
            && scope.optString("userId").equals(entryScope.optString("userId"));
    }

    /** The first unresolved SALE entry bound to this work reference inside the scope, for proposed-id reuse. */
    synchronized JSONObject unresolvedForWork(String workRef, JSONObject scope) throws JSONException {
        JSONObject operations = store().optJSONObject("operations");
        Iterator<String> ids = operations.keys();
        while (ids.hasNext()) {
            JSONObject entry = operations.optJSONObject(ids.next());
            if (entry == null || !scopeMatches(scope, entry) || !unresolved(entry.optString("state"))) continue;
            if (!"sale".equals(entry.optString("kind"))) continue;
            if (workRef.equals(entry.optString("workRef"))) return entry;
        }
        return null;
    }

    /** The first unresolved RETURN entry bound to this invoice inside the scope, for proposed-id reuse. */
    synchronized JSONObject unresolvedReturnForInvoice(String invoiceId, JSONObject scope) throws JSONException {
        JSONObject operations = store().optJSONObject("operations");
        Iterator<String> ids = operations.keys();
        while (ids.hasNext()) {
            JSONObject entry = operations.optJSONObject(ids.next());
            if (entry == null || !scopeMatches(scope, entry) || !unresolved(entry.optString("state"))) continue;
            if (!"return".equals(entry.optString("kind"))) continue;
            if (invoiceId.equals(entry.optString("workRef"))) return entry;
        }
        return null;
    }

    /** The entry addressed by its proposed or canonical operation id, inside the scope only. */
    synchronized JSONObject byAnyId(String operationId, JSONObject scope) throws JSONException {
        JSONObject operations = store().optJSONObject("operations");
        Iterator<String> ids = operations.keys();
        while (ids.hasNext()) {
            String id = ids.next();
            JSONObject entry = operations.optJSONObject(id);
            if (entry == null || !scopeMatches(scope, entry)) continue;
            if (id.equals(operationId) || operationId.equals(entry.optString("operationId", ""))) return entry;
        }
        return null;
    }

    /** Persists the proposed return identity before the first confirm request (037-D T030, FR-013). */
    synchronized boolean proposeReturn(String proposedOperationId, String invoiceId, JSONObject scope)
            throws IOException, GeneralSecurityException, JSONException {
        JSONObject operations = store().optJSONObject("operations");
        JSONObject existing = operations.optJSONObject(proposedOperationId);
        if (existing != null && (terminal(existing.optString("state"))
            || !"return".equals(existing.optString("kind")))) {
            return false;
        }
        if (existing == null && !hasRoom(operations)) return false;
        long now = System.currentTimeMillis();
        JSONObject entry = existing != null ? existing : new JSONObject();
        entry.put("proposedOperationId", proposedOperationId)
            .put("kind", "return")
            .put("workRef", invoiceId)
            .put("revision", 1)
            .put("termsFingerprint", "")
            .put("state", STATE_PROPOSED);
        if (!entry.has("createdAt")) entry.put("createdAt", now);
        entry.put("updatedAt", now);
        if (!entry.has("operationId")) entry.put("operationId", JSONObject.NULL);
        if (!entry.has("generation")) entry.put("generation", JSONObject.NULL);
        if (!entry.has("scope")) entry.put("scope", scope);
        operations.put(proposedOperationId, entry);
        persist();
        return true;
    }

    /**
     * Persists the proposed identity BEFORE the reserve request is sent. A
     * re-proposal of the same unresolved id refreshes the reviewed binding;
     * a terminal id is refused, so a dead generation can never be reused as
     * a fresh proposal.
     */
    synchronized boolean propose(String proposedOperationId, String workRef, int revision,
                                 String termsFingerprint, JSONObject scope) throws IOException, GeneralSecurityException, JSONException {
        JSONObject operations = store().optJSONObject("operations");
        JSONObject existing = operations.optJSONObject(proposedOperationId);
        if (existing != null && (terminal(existing.optString("state"))
            || !"sale".equals(existing.optString("kind")))) {
            return false;
        }
        if (existing == null && !hasRoom(operations)) return false;
        long now = System.currentTimeMillis();
        JSONObject entry = existing != null ? existing : new JSONObject();
        entry.put("proposedOperationId", proposedOperationId)
            .put("kind", "sale")
            .put("workRef", workRef)
            .put("revision", revision)
            .put("termsFingerprint", termsFingerprint)
            .put("state", STATE_PROPOSED);
        if (!entry.has("createdAt")) entry.put("createdAt", now);
        entry.put("updatedAt", now);
        if (!entry.has("operationId")) entry.put("operationId", JSONObject.NULL);
        if (!entry.has("generation")) entry.put("generation", JSONObject.NULL);
        if (!entry.has("scope")) entry.put("scope", scope);
        operations.put(proposedOperationId, entry);
        persist();
        return true;
    }

    /** Drops the oldest terminal markers until an entry slot is free; unresolved evidence is never dropped. */
    private static boolean hasRoom(JSONObject operations) {
        if (operations.length() < MAX_ENTRIES) return true;
        Iterator<String> ids = operations.keys();
        String oldest = null;
        long oldestAt = Long.MAX_VALUE;
        while (ids.hasNext()) {
            String id = ids.next();
            JSONObject entry = operations.optJSONObject(id);
            if (entry == null || !terminal(entry.optString("state"))) continue;
            long updatedAt = entry.optLong("updatedAt", 0);
            if (updatedAt < oldestAt) {
                oldestAt = updatedAt;
                oldest = id;
            }
        }
        if (oldest == null) return false;
        operations.remove(oldest);
        return true;
    }

    /** Mirrors one authoritative server answer (reserve/status/discovery/close) into the entry. */
    synchronized void canonicalize(String proposedOperationId, String canonicalOperationId, String state,
                                   Integer revision, Integer generation) throws IOException, GeneralSecurityException, JSONException {
        JSONObject entry = store().optJSONObject("operations").optJSONObject(proposedOperationId);
        if (entry == null) return;
        if (canonicalOperationId != null && entry.opt("operationId") == JSONObject.NULL) {
            entry.put("operationId", canonicalOperationId);
        }
        entry.put("state", state);
        if (revision != null) entry.put("revision", revision.intValue());
        if (generation != null) entry.put("generation", generation.intValue());
        entry.put("updatedAt", System.currentTimeMillis());
        persist();
    }

    /** Persists the external-collection attempt key before the start request, so a lost response replays it. */
    synchronized void recordAttemptKey(String proposedOperationId, String attemptKey)
            throws IOException, GeneralSecurityException, JSONException {
        JSONObject entry = store().optJSONObject("operations").optJSONObject(proposedOperationId);
        if (entry == null) return;
        entry.put("attemptKey", attemptKey);
        entry.put("updatedAt", System.currentTimeMillis());
        persist();
    }

    /** Records the attempt revision an authoritative external answer reported for the stored key. */
    synchronized void recordAttemptRevision(String proposedOperationId, int attemptRevision)
            throws IOException, GeneralSecurityException, JSONException {
        JSONObject entry = store().optJSONObject("operations").optJSONObject(proposedOperationId);
        if (entry == null) return;
        entry.put("attemptRevision", attemptRevision);
        entry.put("updatedAt", System.currentTimeMillis());
        persist();
    }

    /**
     * The minimal indication of possible external success (data-model.md):
     * outcome and the supplied reference only â€” no amounts â€” retained until
     * authoritative reconciliation.
     */
    synchronized void recordExposure(String proposedOperationId, String outcome, String reference)
            throws IOException, GeneralSecurityException, JSONException {
        JSONObject entry = store().optJSONObject("operations").optJSONObject(proposedOperationId);
        if (entry == null) return;
        entry.put("exposure", new JSONObject()
            .put("outcome", outcome)
            .put("reference", reference)
            .put("recordedAt", System.currentTimeMillis()));
        entry.put("updatedAt", System.currentTimeMillis());
        persist();
    }

    /** Local dismissal of one resolved outcome; an unresolved reference can never be forgotten from the page. */
    synchronized boolean forget(String operationId, JSONObject scope) throws IOException, GeneralSecurityException, JSONException {
        JSONObject entry = byAnyId(operationId, scope);
        if (entry == null || !terminal(entry.optString("state"))) return false;
        store().optJSONObject("operations").remove(entry.optString("proposedOperationId"));
        persist();
        return true;
    }

    /**
     * The unresolved identities of one scope, for the recovery flow's
     * one-by-one status reads. Identity only: state, work reference and the
     * last authoritative update — never cart contents or references.
     */
    synchronized JSONArray pendingEntries(JSONObject scope) throws IOException, GeneralSecurityException, JSONException {
        JSONArray out = new JSONArray();
        JSONObject operations = store().optJSONObject("operations");
        Iterator<String> ids = operations.keys();
        while (ids.hasNext()) {
            JSONObject entry = operations.optJSONObject(ids.next());
            if (entry == null || !scopeMatches(scope, entry) || !unresolved(entry.optString("state"))) continue;
            String canonical = entry.isNull("operationId")
                ? entry.optString("proposedOperationId") : entry.optString("operationId");
            out.put(new JSONObject()
                .put("operationId", canonical)
                .put("kind", entry.optString("kind"))
                .put("state", entry.optString("state"))
                .put("workRef", entry.optString("workRef"))
                .put("updatedAt", entry.optLong("updatedAt", 0)));
        }
        return out;
    }
}

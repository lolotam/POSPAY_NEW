package systems.pospay.mobile;

import android.util.Base64;
import com.getcapacitor.JSObject;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Print protocol (037-G T045, FR-020): strict validation of the bounded
 * print-jobs bridge. Inputs leave only the enumerated fields, and responses
 * are accepted only in the exact documented shape. The server-prepared output
 * (raster or PDF), the destination target and every byte stay native: the page
 * receives job identities, registration summaries and outcome states alone.
 */
final class PrintProtocol {
    static final String LAN = "lan";
    static final String BLUETOOTH = "bluetooth";
    static final String SYSTEM = "system";
    static final String PDF = "pdf";
    static final String NOT_SENT = "not_sent";
    static final String ACCEPTED = "accepted";
    static final String UNCERTAIN = "uncertain";
    /** Standard base64 claim output: at most 2 MiB decoded. */
    static final int MAX_PAYLOAD = 2 * 1024 * 1024;
    private static final int MAX_BASE64 = 4 * ((MAX_PAYLOAD + 2) / 3);
    private static final int MAX_HEIGHT = 8192;
    private static final int MAX_JOBS = 50;

    private PrintProtocol() {}

    /** Deliver input: the exact documented envelope, version already removed. */
    static final class Deliver {
        final String jobId;
        final String destinationId;
        final String transport;
        final Integer paperMm;
        final int capabilityRevision;
        final boolean copy;

        Deliver(String jobId, String destinationId, String transport,
                Integer paperMm, int capabilityRevision, boolean copy) {
            this.jobId = jobId;
            this.destinationId = destinationId;
            this.transport = transport;
            this.paperMm = paperMm;
            this.capabilityRevision = capabilityRevision;
            this.copy = copy;
        }

        boolean raster() { return LAN.equals(transport) || BLUETOOTH.equals(transport); }
    }

    /** A validated claim: the server answer plus its decoded bounded output. */
    static final class Claimed {
        final String jobId;
        final boolean copy;
        final String format;
        final byte[] data;
        final int width;
        final int height;
        final String targetRef;

        Claimed(String jobId, boolean copy, String format, byte[] data,
                int width, int height, String targetRef) {
            this.jobId = jobId;
            this.copy = copy;
            this.format = format;
            this.data = data;
            this.width = width;
            this.height = height;
            this.targetRef = targetRef;
        }
    }

    // ---- list ----

    /** list({documentKind, documentId}): strict two-string input. */
    static JSONObject listInput(JSObject data) {
        String kind = data.optString("documentKind", "");
        String documentId = MobilePolicy.uuid(data.optString("documentId", ""));
        if (!("receipt".equals(kind) || "kitchen".equals(kind)) || documentId == null) return null;
        try {
            return new JSONObject().put("documentKind", kind).put("documentId", documentId);
        } catch (JSONException impossible) {
            return null;
        }
    }

    /** {jobs:[{jobId,destinationId,name,mode,transport,paperMm,capabilityRevision,state}]} — no target, no document. */
    static JSObject listResponse(JSONObject data) throws JSONException {
        if (data.length() != 1) throw new JSONException("shape");
        JSONArray raw = data.optJSONArray("jobs");
        if (raw == null) throw new JSONException("shape");
        if (raw.length() > MAX_JOBS) throw new JSONException("shape");
        JSONArray jobs = new JSONArray();
        for (int i = 0; i < raw.length(); i++) {
            JSONObject job = raw.optJSONObject(i);
            if (job == null || job.length() != 8) throw new JSONException("shape");
            String jobId = requiredUuid(job, "jobId");
            String destinationId = requiredUuid(job, "destinationId");
            String name = job.optString("name", "");
            String mode = job.optString("mode", "");
            String transport = transport(job.optString("transport", ""));
            String state = job.optString("state", "");
            Object paper = job.opt("paperMm");
            Integer paperMm = paper == JSONObject.NULL || paper == null ? null : paperMm(paper);
            if (jobId == null || destinationId == null || !validName(name)
                || !("automatic".equals(mode) || "manual".equals(mode))
                || transport == null || !jobState(state)) throw new JSONException("shape");
            boolean raster = LAN.equals(transport) || BLUETOOTH.equals(transport);
            if (raster ? paperMm == null : paperMm != null) throw new JSONException("shape");
            Integer revision = integral(job.opt("capabilityRevision"));
            if (revision == null) throw new JSONException("shape");
            JSONObject out = new JSONObject();
            out.put("jobId", jobId).put("destinationId", destinationId).put("name", name)
                .put("mode", mode).put("transport", transport)
                .put("paperMm", paperMm == null ? JSONObject.NULL : paperMm)
                .put("capabilityRevision", revision).put("state", state);
            jobs.put(out);
        }
        return new JSObject().put("jobs", jobs);
    }

    // ---- deliver ----

    /** deliver({jobId,destinationId,transport,paperMm?,capabilityRevision,copy}): exact envelope. */
    static Deliver deliverInput(JSObject data) {
        for (java.util.Iterator<String> keys = data.keys(); keys.hasNext();) {
            String key = keys.next();
            if (!("jobId".equals(key) || "destinationId".equals(key) || "transport".equals(key)
                || "paperMm".equals(key) || "capabilityRevision".equals(key) || "copy".equals(key))) {
                return null;
            }
        }
        String jobId = MobilePolicy.uuid(data.optString("jobId", ""));
        String destinationId = MobilePolicy.uuid(data.optString("destinationId", ""));
        String transport = transport(data.optString("transport", ""));
        if (jobId == null || destinationId == null || transport == null) return null;
        Object copyRaw = data.opt("copy");
        if (!(copyRaw instanceof Boolean)) return null;
        Integer revision = integral(data.opt("capabilityRevision"));
        if (revision == null) return null;
        boolean raster = LAN.equals(transport) || BLUETOOTH.equals(transport);
        Integer paperMm;
        if (raster) {
            paperMm = paperMm(data.opt("paperMm"));
            if (paperMm == null) return null;
        } else {
            Object paper = data.opt("paperMm");
            if (paper != null && paper != JSONObject.NULL) return null;
            paperMm = null;
        }
        return new Deliver(jobId, destinationId, transport, paperMm, revision, (Boolean) copyRaw);
    }

    /** Strict claim body per the T041 contract; copy rides only when true. */
    static JSONObject claimBody(Deliver deliver) throws JSONException {
        JSONObject body = new JSONObject()
            .put("destinationId", deliver.destinationId)
            .put("transport", deliver.transport)
            .put("paperMm", deliver.paperMm == null ? JSONObject.NULL : deliver.paperMm.intValue())
            .put("capabilityRevision", deliver.capabilityRevision);
        if (deliver.copy) body.put("copy", true);
        return body;
    }

    /**
     * Claim answer shape: {jobId, copy, documentKind, documentId, destination,
     * document, output}. The destination must match the presented registration
     * exactly, and the output must match the transport, paper profile and the
     * bounded size rules; anything else fails closed before any send.
     */
    static Claimed claimResponse(JSONObject data, Deliver deliver) throws JSONException {
        if (data.length() != 7) throw new JSONException("shape");
        String jobId = requiredUuid(data, "jobId");
        Object copyRaw = data.opt("copy");
        if (jobId == null || !(copyRaw instanceof Boolean)) throw new JSONException("shape");
        boolean copy = (Boolean) copyRaw;
        if (copy != deliver.copy) throw new JSONException("shape");
        String kind = data.optString("documentKind", "");
        String documentId = requiredUuid(data, "documentId");
        if (!("receipt".equals(kind) || "kitchen".equals(kind)) || documentId == null) {
            throw new JSONException("shape");
        }
        JSONObject destination = data.optJSONObject("destination");
        if (destination == null || destination.length() != 6) throw new JSONException("shape");
        if (!deliver.destinationId.equals(MobilePolicy.uuid(destination.optString("id", "")))) {
            throw new JSONException("destination");
        }
        String name = destination.optString("name", "");
        if (!validName(name)) throw new JSONException("destination");
        String transport = transport(destination.optString("transport", ""));
        if (!deliver.transport.equals(transport)) throw new JSONException("destination");
        Integer dots;
        if (deliver.raster()) {
            Integer paperMm = paperMm(destination.opt("paperMm"));
            if (paperMm == null || !paperMm.equals(deliver.paperMm)) throw new JSONException("destination");
            dots = paperMm == 58 ? Integer.valueOf(384) : Integer.valueOf(576);
            if (!dots.equals(integral(destination.opt("printableDots")))) throw new JSONException("destination");
        } else {
            Object paper = destination.opt("paperMm");
            Object printable = destination.opt("printableDots");
            if ((paper != null && paper != JSONObject.NULL) || (printable != null && printable != JSONObject.NULL)) {
                throw new JSONException("destination");
            }
            dots = null;
        }
        String targetRef;
        Object targetRaw = destination.opt("targetRef");
        if (deliver.raster()) {
            // The registered target must name the presented transport: only a
            // lan: target reaches a socket and only a bt: target a paired device.
            targetRef = targetRaw instanceof String ? (String) targetRaw : null;
            String prefix = BLUETOOTH.equals(deliver.transport) ? "bt:" : "lan:";
            if (targetRef == null || !targetRef.startsWith(prefix)
                || !validTargetRef(targetRef)) throw new JSONException("destination");
        } else {
            if (targetRaw != null && targetRaw != JSONObject.NULL) throw new JSONException("destination");
            targetRef = null;
        }
        if (!(data.opt("document") instanceof JSONObject)) throw new JSONException("document");
        JSONObject output = data.optJSONObject("output");
        if (output == null || output.length() != 4) throw new JSONException("output");
        String format = output.optString("format", "");
        String encoded = output.optString("data", "");
        if (encoded.length() > MAX_BASE64) throw new JSONException("output");
        byte[] payload = decode(encoded);
        if (deliver.raster()) {
            if (!"raster".equals(format) || payload == null) throw new JSONException("output");
            Integer width = integral(output.opt("width"));
            Integer height = integral(output.opt("height"));
            if (width == null || !width.equals(dots) || height == null
                || height < 1 || height > MAX_HEIGHT) throw new JSONException("output");
            int rowBytes = width / 8;
            if (payload.length != rowBytes * height) throw new JSONException("output");
            return new Claimed(jobId, copy, format, payload, width, height, targetRef);
        }
        if (!"pdf".equals(format) || payload == null || payload.length < 1
            || payload.length > MAX_PAYLOAD || !pdfPrefix(payload)) throw new JSONException("output");
        // A PDF carries no printer geometry: width and height are exactly zero.
        if (!isZero(output.opt("width")) || !isZero(output.opt("height"))) {
            throw new JSONException("output");
        }
        return new Claimed(jobId, copy, format, payload, 0, 0, null);
    }

    /** {jobId, state} — the recorded outcome must echo the submitted state. */
    static boolean outcomeResponse(JSONObject data, String jobId, String state) {
        return data.length() == 2 && jobId.equals(MobilePolicy.uuid(data.optString("jobId", "")))
            && state.equals(data.optString("state", ""));
    }

    // ---- helpers ----

    static String transport(String value) {
        if (LAN.equals(value) || BLUETOOTH.equals(value) || SYSTEM.equals(value) || PDF.equals(value)) {
            return value;
        }
        return null;
    }

    private static boolean jobState(String value) {
        return "unclaimed".equals(value) || "claimed".equals(value) || NOT_SENT.equals(value)
            || ACCEPTED.equals(value) || UNCERTAIN.equals(value);
    }

    private static Integer paperMm(Object value) {
        Integer paper = integral(value);
        return paper != null && (paper == 58 || paper == 80) ? paper : null;
    }

    private static Integer integral(Object value) {
        if (!(value instanceof Number)) return null;
        double raw = ((Number) value).doubleValue();
        if (raw != Math.rint(raw) || raw < 1 || raw > Integer.MAX_VALUE) return null;
        return Integer.valueOf((int) raw);
    }

    private static boolean isZero(Object value) {
        return value instanceof Number && ((Number) value).doubleValue() == 0.0;
    }

    private static String requiredUuid(JSONObject object, String field) {
        return MobilePolicy.uuid(object.optString(field, ""));
    }

    static boolean validName(String name) {
        return !name.trim().isEmpty() && name.length() <= 100 && name.chars().noneMatch(Character::isISOControl);
    }

    static boolean validTargetRef(String ref) {
        return !ref.isEmpty() && ref.length() <= 200 && ref.chars().noneMatch(Character::isISOControl);
    }

    private static byte[] decode(String encoded) {
        try {
            return Base64.decode(encoded, Base64.DEFAULT);
        } catch (IllegalArgumentException malformed) {
            return null;
        }
    }

    private static boolean pdfPrefix(byte[] payload) {
        if (payload.length < 5) return false;
        String head = new String(payload, 0, 5, java.nio.charset.StandardCharsets.US_ASCII);
        return "%PDF-".equals(head);
    }
}

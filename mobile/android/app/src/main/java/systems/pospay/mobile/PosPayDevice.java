package systems.pospay.mobile;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Device capabilities (037-A, 037-G FR-019): cameraPermission({version}) asks
 * for camera access behind a native confirmation and scan({version}) runs one
 * explicit on-device barcode scan. Every scan is a user tap on the current
 * document; the result is a bounded barcode, a cancellation, an unsupported
 * capability or a permission denial — never a stored grant. No camera frame
 * leaves the device; decoding happens on-device.
 */
@CapacitorPlugin(name = "PosPayDevice", permissions = @Permission(alias = "camera", strings = Manifest.permission.CAMERA))
public final class PosPayDevice extends Plugin {
    private static final String SCANNED = "scanned";
    private static final String CANCELLED = "cancelled";
    private static final String DENIED = "denied";
    private static final String UNSUPPORTED = "unsupported";
    private static final String UNREADABLE = "unreadable";

    private long pendingDocument;
    private long pendingScanDocument;
    private Runnable scanOnResume;
    private AlertDialog confirmation;

    @PluginMethod
    public void cameraPermission(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (document == 0 || !MobilePolicy.validInput(call)) return;
        getBridge().executeOnMainThread(() -> {
            MainActivity activity = (MainActivity) getActivity();
            if (!activity.isCurrentDocument(document)) return;
            if (pendingDocument != 0 || pendingScanDocument != 0 || !getBridge().getApp().isActive() || !activity.hasWindowFocus()
                || !activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
                resolve(call, false);
            } else if (getPermissionState("camera") == PermissionState.GRANTED) {
                resolve(call, true);
            } else {
                requestWithConsent(call, document, false);
            }
        });
    }

    /**
     * One explicit scan (037-G FR-019): the capability is rechecked now — a
     * previously returned cameraPermission grant is never proof that scanning
     * still works. When access is missing it goes through the same native
     * confirmation and OS prompt as cameraPermission, so denial or cancellation
     * always leaves keyboard and manual entry to the page.
     */
    @PluginMethod
    public void scan(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (document == 0 || !MobilePolicy.validInput(call)) return;
        getBridge().executeOnMainThread(() -> {
            MainActivity activity = (MainActivity) getActivity();
            if (!activity.isCurrentDocument(document)) return;
            if (pendingDocument != 0 || pendingScanDocument != 0 || !getBridge().getApp().isActive() || !activity.hasWindowFocus()) {
                resolveScan(call, CANCELLED);
            } else if (!activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
                resolveScan(call, UNSUPPORTED);
            } else if (getPermissionState("camera") == PermissionState.GRANTED) {
                startScan(call, document);
            } else {
                requestWithConsent(call, document, true);
            }
        });
    }

    /** Shared native confirmation before the OS prompt; the bridge cannot attest to a JavaScript click. */
    private void requestWithConsent(PluginCall call, long document, boolean scan) {
        MainActivity activity = (MainActivity) getActivity();
        if (scan) pendingScanDocument = document;
        else pendingDocument = document;
        confirmation = new AlertDialog.Builder(activity)
            .setMessage(R.string.camera_permission_confirmation)
            .setPositiveButton(android.R.string.ok, (dialog, button) -> {
                if (activity.isCurrentDocument(document) && getBridge().getApp().isActive()) {
                    requestPermissionForAlias("camera", call, scan ? "scanPermission" : "cameraResult");
                } else if (scan) finishScan(call, CANCELLED);
                else finish(call, false);
            })
            .setNegativeButton(android.R.string.cancel, (dialog, button) -> {
                if (scan) finishScan(call, DENIED);
                else finish(call, false);
            })
            .setOnCancelListener(dialog -> {
                if (scan) finishScan(call, DENIED);
                else finish(call, false);
            })
            .show();
        confirmation.setOnDismissListener(dialog -> confirmation = null);
    }

    @PermissionCallback
    private void cameraResult(PluginCall call) {
        finish(call, getPermissionState("camera") == PermissionState.GRANTED);
    }

    @PermissionCallback
    private void scanPermission(PluginCall call) {
        MainActivity activity = (MainActivity) getActivity();
        long document = pendingScanDocument;
        pendingScanDocument = 0;
        if (call == null || !activity.isCurrentDocument(document)) return;
        if (getPermissionState("camera") == PermissionState.GRANTED) startScan(call, document);
        else resolveScan(call, DENIED);
    }

    private void startScan(PluginCall call, long document) {
        MainActivity activity = (MainActivity) getActivity();
        pendingScanDocument = document;
        startActivityForResult(call, new Intent(activity, ScanActivity.class), "scanFinished");
    }

    @ActivityCallback
    private void scanFinished(PluginCall call, ActivityResult result) {
        MainActivity activity = (MainActivity) getActivity();
        // Activity results can precede onResume. The POS lookup requires a foreground host.
        if (!activity.isForeground()) {
            scanOnResume = () -> deliverScan(call, result);
            return;
        }
        deliverScan(call, result);
    }

    @Override
    protected void handleOnResume() {
        Runnable pending = scanOnResume;
        scanOnResume = null;
        if (pending != null) pending.run();
    }

    private void deliverScan(PluginCall call, ActivityResult result) {
        MainActivity activity = (MainActivity) getActivity();
        long document = pendingScanDocument;
        pendingScanDocument = 0;
        if (call == null || result == null || !activity.isCurrentDocument(document)) return;
        Intent data = result.getData();
        String status = data == null ? null : data.getStringExtra(ScanActivity.RESULT_STATUS);
        if (result.getResultCode() == android.app.Activity.RESULT_OK && ScanActivity.STATUS_SCANNED.equals(status)) {
            String barcode = data.getStringExtra(ScanActivity.RESULT_BARCODE);
            if (barcode != null && !barcode.isEmpty()) {
                call.resolve(new JSObject().put("status", SCANNED).put("barcode", barcode));
                return;
            }
        }
        if (ScanActivity.STATUS_CANCELLED.equals(status)) resolveScan(call, CANCELLED);
        else resolveScan(call, UNREADABLE);
    }

    private void finishScan(PluginCall call, String status) {
        long document = pendingScanDocument;
        pendingScanDocument = 0;
        if (call != null && ((MainActivity) getActivity()).isCurrentDocument(document)) resolveScan(call, status);
    }

    private static void resolveScan(PluginCall call, String status) {
        call.resolve(new JSObject().put("status", status));
    }

    private void finish(PluginCall call, boolean granted) {
        long document = pendingDocument;
        pendingDocument = 0;
        if (call != null && ((MainActivity) getActivity()).isCurrentDocument(document)) resolve(call, granted);
    }

    private static void resolve(PluginCall call, boolean granted) {
        call.resolve(new JSObject().put("granted", granted));
    }

    @Override
    protected void handleOnDestroy() {
        scanOnResume = null;
        if (confirmation != null) confirmation.dismiss();
        pendingDocument = 0;
        pendingScanDocument = 0;
    }
}

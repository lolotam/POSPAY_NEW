package systems.pospay.mobile;

import android.Manifest;
import android.app.AlertDialog;
import android.content.pm.PackageManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "PosPayDevice", permissions = @Permission(alias = "camera", strings = Manifest.permission.CAMERA))
public final class PosPayDevice extends Plugin {
    private long pendingDocument;
    private AlertDialog confirmation;

    @PluginMethod
    public void cameraPermission(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (document == 0 || !MobilePolicy.validInput(call)) return;
        getBridge().executeOnMainThread(() -> {
            MainActivity activity = (MainActivity) getActivity();
            if (!activity.isCurrentDocument(document)) return;
            if (pendingDocument != 0 || !getBridge().getApp().isActive() || !activity.hasWindowFocus()
                || !activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
                resolve(call, false);
            } else if (getPermissionState("camera") == PermissionState.GRANTED) {
                resolve(call, true);
            } else {
                pendingDocument = document;
                // The bridge cannot attest to a JavaScript click; require native confirmation before an OS prompt.
                confirmation = new AlertDialog.Builder(activity)
                    .setMessage(R.string.camera_permission_confirmation)
                    .setPositiveButton(android.R.string.ok, (dialog, button) -> {
                        if (activity.isCurrentDocument(document) && getBridge().getApp().isActive()) {
                            requestPermissionForAlias("camera", call, "cameraResult");
                        } else finish(call, false);
                    })
                    .setNegativeButton(android.R.string.cancel, (dialog, button) -> finish(call, false))
                    .setOnCancelListener(dialog -> finish(call, false))
                    .show();
                confirmation.setOnDismissListener(dialog -> confirmation = null);
            }
        });
    }

    @PermissionCallback
    private void cameraResult(PluginCall call) {
        finish(call, getPermissionState("camera") == PermissionState.GRANTED);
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
        if (confirmation != null) confirmation.dismiss();
        pendingDocument = 0;
    }
}

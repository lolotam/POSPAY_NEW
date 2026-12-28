package systems.pospay.mobile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;
import systems.pospay.mobile.MobileTransport.Action;

/**
 * Fixed demo-sale bridge (T5): state({version}), open({version,openingCash}),
 * sale({version,idempotencyKey,shiftId,customerId?,lines,payment,total}) and
 * close({version,shiftId,countedCash}). Inputs are validated here, then the
 * shared PosPayApi executor performs the authorized transport. The idempotency
 * key maps to the Idempotency-Key header only; no token or URL ever reaches
 * the page.
 */
@CapacitorPlugin(name = "PosPaySale")
public final class PosPaySale extends Plugin {
    @PluginMethod
    public void state(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (MobilePolicy.validInput(call)) session().posCall(call, document, Action.POS_STATE, new JSONObject(), null);
    }

    @PluginMethod
    public void open(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (!MobilePolicy.validInput(call, "openingCash")) return;
        call.getData().remove("version");
        JSONObject input = SaleProtocol.input(Action.POS_OPEN, call.getData(), null);
        if (input == null) MobilePolicy.badInput(call);
        else session().posCall(call, document, Action.POS_OPEN, input, null);
    }

    @PluginMethod
    public void sale(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        JSObject data = call.getData();
        if (!MobilePolicy.validVersion(data.opt("version"))) {
            call.reject("Unsupported mobile version", "MOBILE_VERSION_UNSUPPORTED");
            return;
        }
        data.remove("version");
        Object key = data.remove("idempotencyKey");
        String idempotencyKey = key instanceof String ? MobilePolicy.uuid((String) key) : null;
        if (idempotencyKey == null) {
            MobilePolicy.badInput(call);
            return;
        }
        JSONObject input = SaleProtocol.input(Action.POS_SALE, data, idempotencyKey);
        if (input == null) MobilePolicy.badInput(call);
        else session().posCall(call, document, Action.POS_SALE, input, idempotencyKey);
    }

    @PluginMethod
    public void close(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (!MobilePolicy.validInput(call, "shiftId", "countedCash")) return;
        call.getData().remove("version");
        JSONObject input = SaleProtocol.input(Action.POS_CLOSE, call.getData(), null);
        if (input == null) MobilePolicy.badInput(call);
        else session().posCall(call, document, Action.POS_CLOSE, input, null);
    }

    private PosPayApi session() {
        PluginHandle handle = getBridge().getPlugin("PosPayApi");
        return (PosPayApi) handle.getInstance();
    }
}

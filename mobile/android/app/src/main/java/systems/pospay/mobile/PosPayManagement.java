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
 * Daily management bridge (037-F T038–T040): the fourteen versioned actions
 * state/teamUpdate/report/invoice/itemCreate/itemUpdate/stockCount/stockAdjust/
 * stockTransfer/customerCreate/customerUpdate/statement/collect/outcome. Each
 * method validates the version, builds the exact body through
 * ManagementProtocol and hands the call to the shared PosPayApi executor, so
 * the credential, the route and the response checks stay native. state
 * carries no business fields; its input is the empty object. A stock write or
 * a collection confirm repeats the same input fields plus reviewedRevision;
 * the plugin never retries a confirm implicitly, the page reads the outcome.
 */
@CapacitorPlugin(name = "PosPayManagement")
public final class PosPayManagement extends Plugin {
    @PluginMethod
    public void state(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (MobilePolicy.validInput(call)) session().managementCall(call, document, Action.MANAGEMENT_STATE, new JSONObject());
    }

    @PluginMethod
    public void teamUpdate(PluginCall call) {
        send(call, Action.MANAGEMENT_TEAM_UPDATE);
    }

    @PluginMethod
    public void report(PluginCall call) {
        send(call, Action.MANAGEMENT_REPORT);
    }

    @PluginMethod
    public void invoice(PluginCall call) {
        send(call, Action.MANAGEMENT_INVOICE);
    }

    @PluginMethod
    public void itemCreate(PluginCall call) {
        send(call, Action.MANAGEMENT_ITEM_CREATE);
    }

    @PluginMethod
    public void itemUpdate(PluginCall call) {
        send(call, Action.MANAGEMENT_ITEM_UPDATE);
    }

    @PluginMethod
    public void stockCount(PluginCall call) {
        send(call, Action.MANAGEMENT_STOCK_COUNT);
    }

    @PluginMethod
    public void stockAdjust(PluginCall call) {
        send(call, Action.MANAGEMENT_STOCK_ADJUST);
    }

    @PluginMethod
    public void stockTransfer(PluginCall call) {
        send(call, Action.MANAGEMENT_STOCK_TRANSFER);
    }

    @PluginMethod
    public void customerCreate(PluginCall call) {
        send(call, Action.MANAGEMENT_CUSTOMER_CREATE);
    }

    @PluginMethod
    public void customerUpdate(PluginCall call) {
        send(call, Action.MANAGEMENT_CUSTOMER_UPDATE);
    }

    @PluginMethod
    public void statement(PluginCall call) {
        send(call, Action.MANAGEMENT_STATEMENT);
    }

    @PluginMethod
    public void collect(PluginCall call) {
        send(call, Action.MANAGEMENT_COLLECT);
    }

    @PluginMethod
    public void outcome(PluginCall call) {
        send(call, Action.MANAGEMENT_OUTCOME);
    }

    private void send(PluginCall call, Action action) {
        long document = MainActivity.takeDocument(call);
        JSObject data = call.getData();
        if (!MobilePolicy.validVersion(data.opt("version"))) {
            call.reject("Unsupported mobile version", "MOBILE_VERSION_UNSUPPORTED");
            return;
        }
        data.remove("version");
        JSONObject input = ManagementProtocol.input(action, data);
        if (input == null) MobilePolicy.badInput(call);
        else session().managementCall(call, document, action, input);
    }

    private PosPayApi session() {
        PluginHandle handle = getBridge().getPlugin("PosPayApi");
        return (PosPayApi) handle.getInstance();
    }
}

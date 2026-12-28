package systems.pospay.mobile;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;
import systems.pospay.mobile.MobileTransport.Action;

@CapacitorPlugin(name = "PosPayAccount")
public final class PosPayAccount extends Plugin {
    @PluginMethod
    public void context(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (MobilePolicy.validInput(call)) session().account(call, document, Action.CONTEXT, null);
    }

    @PluginMethod
    public void selectContext(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (!MobilePolicy.validInput(call, call.getData().has("branchId")
            ? new String[] {"tenantId", "branchId"} : new String[] {"tenantId"})) return;
        call.getData().remove("version");
        JSONObject input = AccountProtocol.input(Action.SELECT_CONTEXT, call.getData());
        if (input == null) MobilePolicy.badInput(call);
        else session().account(call, document, Action.SELECT_CONTEXT, input);
    }

    @PluginMethod
    public void account(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (!MobilePolicy.validVersion(call.getData().opt("version"))) {
            call.reject("Unsupported mobile version", "MOBILE_VERSION_UNSUPPORTED");
            return;
        }
        Object name = call.getData().opt("action");
        Object args = call.getData().remove("input");
        Action action = name instanceof String ? Action.accountAction((String) name) : null;
        if (call.getData().length() != 2 || action == null || !(args instanceof JSONObject)) {
            MobilePolicy.badInput(call);
            return;
        }
        JSONObject input = AccountProtocol.input(action, (JSONObject) args);
        if (input == null) MobilePolicy.badInput(call);
        else session().account(call, document, action, input);
    }

    @PluginMethod
    public void pendingLink(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (MobilePolicy.validInput(call)) session().pendingLink(call, document);
    }

    private PosPayApi session() {
        PluginHandle handle = getBridge().getPlugin("PosPayApi");
        return (PosPayApi) handle.getInstance();
    }
}

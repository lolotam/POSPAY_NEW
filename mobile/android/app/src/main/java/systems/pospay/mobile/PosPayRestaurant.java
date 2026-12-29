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
 * Restaurant bridge (037-E1 T033): the eight versioned actions
 * state/orderCreate/orderSend/orderStatus/splitOrder/kitchenState/kitchenAction/
 * deliveryUpdate. Each method validates the version, builds the exact body
 * through RestaurantProtocol and hands the call to the shared PosPayApi
 * executor, so the credential, the route and the response checks stay native.
 * state and kitchenState carry no business fields; their input is the empty
 * object.
 */
@CapacitorPlugin(name = "PosPayRestaurant")
public final class PosPayRestaurant extends Plugin {
    @PluginMethod
    public void state(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (MobilePolicy.validInput(call)) session().restaurantCall(call, document, Action.RESTAURANT_STATE, new JSONObject());
    }

    @PluginMethod
    public void orderCreate(PluginCall call) {
        send(call, Action.RESTAURANT_ORDER_CREATE);
    }

    @PluginMethod
    public void orderSend(PluginCall call) {
        send(call, Action.RESTAURANT_ORDER_SEND);
    }

    @PluginMethod
    public void orderStatus(PluginCall call) {
        send(call, Action.RESTAURANT_ORDER_STATUS);
    }

    @PluginMethod
    public void splitOrder(PluginCall call) {
        send(call, Action.RESTAURANT_SPLIT);
    }

    @PluginMethod
    public void kitchenState(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (MobilePolicy.validInput(call)) session().restaurantCall(call, document, Action.RESTAURANT_KITCHEN_STATE, new JSONObject());
    }

    @PluginMethod
    public void kitchenAction(PluginCall call) {
        send(call, Action.RESTAURANT_KITCHEN_ACTION);
    }

    @PluginMethod
    public void deliveryUpdate(PluginCall call) {
        send(call, Action.RESTAURANT_DELIVERY);
    }

    private void send(PluginCall call, Action action) {
        long document = MainActivity.takeDocument(call);
        JSObject data = call.getData();
        if (!MobilePolicy.validVersion(data.opt("version"))) {
            call.reject("Unsupported mobile version", "MOBILE_VERSION_UNSUPPORTED");
            return;
        }
        data.remove("version");
        JSONObject input = RestaurantProtocol.input(action, data);
        if (input == null) MobilePolicy.badInput(call);
        else session().restaurantCall(call, document, action, input);
    }

    private PosPayApi session() {
        PluginHandle handle = getBridge().getPlugin("PosPayApi");
        return (PosPayApi) handle.getInstance();
    }
}

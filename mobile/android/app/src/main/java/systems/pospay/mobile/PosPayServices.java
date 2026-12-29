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
 * Services bridge (037-E2 T034/T035): the twelve versioned actions state/
 * appointmentCreate/appointmentUpdate/appointmentStatus/serviceInvoice/
 * productSale/workOrderCreate/workOrderUpdate/workOrderInvoice/vehicleCreate/
 * vehicleUpdate/vehicleSale. Each method validates the version, builds the
 * exact body through ServicesProtocol and hands the call to the shared
 * PosPayApi executor, so the credential, the route and the response checks
 * stay native. state carries no business fields; its input is the empty
 * object.
 */
@CapacitorPlugin(name = "PosPayServices")
public final class PosPayServices extends Plugin {
    @PluginMethod
    public void state(PluginCall call) {
        long document = MainActivity.takeDocument(call);
        if (MobilePolicy.validInput(call)) session().servicesCall(call, document, Action.SERVICES_STATE, new JSONObject());
    }

    @PluginMethod
    public void appointmentCreate(PluginCall call) {
        send(call, Action.SERVICES_APPOINTMENT_CREATE);
    }

    @PluginMethod
    public void appointmentUpdate(PluginCall call) {
        send(call, Action.SERVICES_APPOINTMENT_UPDATE);
    }

    @PluginMethod
    public void appointmentStatus(PluginCall call) {
        send(call, Action.SERVICES_APPOINTMENT_STATUS);
    }

    @PluginMethod
    public void serviceInvoice(PluginCall call) {
        send(call, Action.SERVICES_SERVICE_INVOICE);
    }

    @PluginMethod
    public void productSale(PluginCall call) {
        send(call, Action.SERVICES_PRODUCT_SALE);
    }

    @PluginMethod
    public void workOrderCreate(PluginCall call) {
        send(call, Action.SERVICES_WORK_ORDER_CREATE);
    }

    @PluginMethod
    public void workOrderUpdate(PluginCall call) {
        send(call, Action.SERVICES_WORK_ORDER_UPDATE);
    }

    @PluginMethod
    public void workOrderInvoice(PluginCall call) {
        send(call, Action.SERVICES_WORK_ORDER_INVOICE);
    }

    @PluginMethod
    public void vehicleCreate(PluginCall call) {
        send(call, Action.SERVICES_VEHICLE_CREATE);
    }

    @PluginMethod
    public void vehicleUpdate(PluginCall call) {
        send(call, Action.SERVICES_VEHICLE_UPDATE);
    }

    @PluginMethod
    public void vehicleSale(PluginCall call) {
        send(call, Action.SERVICES_VEHICLE_SALE);
    }

    private void send(PluginCall call, Action action) {
        long document = MainActivity.takeDocument(call);
        JSObject data = call.getData();
        if (!MobilePolicy.validVersion(data.opt("version"))) {
            call.reject("Unsupported mobile version", "MOBILE_VERSION_UNSUPPORTED");
            return;
        }
        data.remove("version");
        JSONObject input = ServicesProtocol.input(action, data);
        if (input == null) MobilePolicy.badInput(call);
        else session().servicesCall(call, document, action, input);
    }

    private PosPayApi session() {
        PluginHandle handle = getBridge().getPlugin("PosPayApi");
        return (PosPayApi) handle.getInstance();
    }
}

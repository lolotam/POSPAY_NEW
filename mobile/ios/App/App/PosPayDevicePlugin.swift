import AVFoundation
import Capacitor
import UIKit
import WebKit

@objc(PosPayDevicePlugin)
final class PosPayDevicePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "PosPayDevicePlugin"
    let jsName = "PosPayDevice"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "cameraPermission", returnType: CAPPluginReturnPromise)
    ]

    @objc func cameraPermission(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard MobilePolicy.isEntryPoint(self.webView?.url) else { return call.fail(.invalidInput) }
            guard call.validateMobileOptions() else { return }
            guard UIApplication.shared.applicationState == .active,
                  AVCaptureDevice.default(for: .video) != nil else {
                return call.resolve(["granted": false])
            }
            switch AVCaptureDevice.authorizationStatus(for: .video) {
            case .authorized: call.resolve(["granted": true])
            case .notDetermined:
                AVCaptureDevice.requestAccess(for: .video) { granted in
                    DispatchQueue.main.async {
                        guard MobilePolicy.isEntryPoint(self.webView?.url) else { return }
                        call.resolve(["granted": granted])
                    }
                }
            default: call.resolve(["granted": false])
            }
        }
    }
}

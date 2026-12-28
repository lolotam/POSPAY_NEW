import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Packaging of the locally bundled PosPay client (station 037).
 *
 * `dist/` is the Vite output and the only code the privileged WebView loads.
 * There is no `server.url`, no `allowNavigation` exemption and no cleartext
 * override: a release must never run remote pages or scripts with access to the
 * native plugins (specs/037-pospay-mobile/contracts/mobile.md, "Bundled UI and
 * online session"). `appId` stays proposed until its registration is confirmed.
 */
const config: CapacitorConfig = {
  appId: 'systems.pospay.mobile',
  appName: 'PosPay',
  webDir: 'dist',
  loggingBehavior: 'none',
  android: { allowMixedContent: false, webContentsDebuggingEnabled: false },
  ios: { webContentsDebuggingEnabled: false },
  plugins: {
    CapacitorCookies: { disabled: true },
    CapacitorHttp: { disabled: true },
  },
};

export default config;

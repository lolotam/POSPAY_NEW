// @vitest-environment node

import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import config from '../capacitor.config'

const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (source: string, options: { contentType: string }) => { window: { document: Document } }
}

const androidMain = new URL('../android/app/src/main/', import.meta.url)
const androidApp = new URL('../android/app/', import.meta.url)
const iosApp = new URL('../ios/App/App/', import.meta.url)
const iosProject = new URL('../ios/App/App.xcodeproj/project.pbxproj', import.meta.url)
const androidNs = 'http://schemas.android.com/apk/res/android'

const apiContractMethods = ['configuration', 'login', 'status', 'readBranch', 'logout'] as const
const forbiddenBridgeMethods = [
  'fetch',
  'request',
  'httpRequest',
  'getToken',
  'readToken',
  'getCredential',
  'readStorage',
  'writeStorage',
] as const

const forbiddenAndroidPermissions = [
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.MANAGE_EXTERNAL_STORAGE',
  'android.permission.RECORD_AUDIO',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.REQUEST_INSTALL_PACKAGES',
  'android.permission.READ_PHONE_STATE',
  'android.permission.READ_CONTACTS',
  'android.permission.READ_SMS',
] as const

function readXml(file: URL): Document {
  return new JSDOM(readFileSync(file, 'utf8'), { contentType: 'text/xml' }).window.document
}

function plistValue(dictionary: Element | null, key: string): Element | null {
  const entry = Array.from(dictionary?.children ?? []).find(
    (child) => child.localName === 'key' && child.textContent === key,
  )
  return entry?.nextElementSibling ?? null
}

function readNativeSources(directory: URL, extensions: readonly string[]) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && extensions.some((ext) => file.name.endsWith(ext)))
    .map((file) => ({
      name: basename(file.name).replace(/\.[^.]+$/, ''),
      code: readFileSync(join(file.parentPath, file.name), 'utf8')
        .replace(/\/\*[\s\S]*?\*\/|^\s*\/\/[^\n]*/gm, ''),
    }))
}

describe('Capacitor release hardening (037-A1)', () => {
  it('pins the proposed app identifier and disables WebView debugging and debug logging', () => {
    expect(config.appId).toBe('systems.pospay.mobile')
    expect(config.android?.webContentsDebuggingEnabled).toBe(false)
    expect(config.ios?.webContentsDebuggingEnabled).toBe(false)
    expect(config.loggingBehavior).not.toBe('debug')
  })
})

describe('Android security configuration (037-A1)', () => {
  it('keeps manifest non-debuggable, non-launcher components unexported, and free of custom URL schemes', () => {
    const manifest = readXml(new URL('AndroidManifest.xml', androidMain))
    const application = manifest.querySelector('manifest > application')!

    expect(application.getAttributeNS(androidNs, 'debuggable')).not.toBe('true')

    for (const element of manifest.querySelectorAll('manifest > application > provider, manifest > application > service, manifest > application > receiver')) {
      expect(element.getAttributeNS(androidNs, 'exported'), element.tagName).not.toBe('true')
    }

    for (const activity of manifest.querySelectorAll('manifest > application > activity')) {
      const isLauncher = Array.from(activity.querySelectorAll('intent-filter > action')).some(
        (action) => action.getAttributeNS(androidNs, 'name') === 'android.intent.action.MAIN',
      )
      if (!isLauncher) {
        expect(activity.getAttributeNS(androidNs, 'exported'), activity.getAttributeNS(androidNs, 'name') ?? 'activity').not.toBe('true')
      }
    }

    for (const data of manifest.querySelectorAll('intent-filter > data')) {
      const scheme = data.getAttributeNS(androidNs, 'scheme')
      if (scheme) expect(scheme).toBe('https')
    }
  })

  it('requests no broad permissions outside the 037-A Foundation surface', () => {
    const manifest = readXml(new URL('AndroidManifest.xml', androidMain))
    const permissions = Array.from(
      manifest.querySelectorAll('manifest > uses-permission, manifest > uses-permission-sdk-23'),
      (node) => node.getAttributeNS(androidNs, 'name'),
    )
    for (const forbidden of forbiddenAndroidPermissions) {
      expect(permissions, forbidden).not.toContain(forbidden)
    }
  })

  it('pins applicationId and keeps the release build type non-debuggable in Gradle', () => {
    const gradle = readFileSync(new URL('build.gradle', androidApp), 'utf8')
    expect(gradle).toMatch(/\bapplicationId\s*[= ]?\s*["']systems\.pospay\.mobile["']/)
    const releaseBlock = gradle.match(/release\s*\{([\s\S]*?)\}/)?.[1] ?? ''
    expect(releaseBlock).not.toMatch(/\bdebuggable\s+true\b/)
  })
})

describe('iOS security configuration (037-A1)', () => {
  it('exposes no custom URL schemes or file sharing in Info.plist and pins the bundle identifier', () => {
    const plist = readXml(new URL('Info.plist', iosApp)).querySelector('plist > dict')

    const urlTypes = plistValue(plist, 'CFBundleURLTypes')
    expect(urlTypes?.children.length ?? 0).toBe(0)
    expect(plistValue(plist, 'UIFileSharingEnabled')?.localName).not.toBe('true')
    expect(plistValue(plist, 'LSSupportsOpeningDocumentsInPlace')?.localName).not.toBe('true')

    const pbxproj = readFileSync(iosProject, 'utf8')
    expect(pbxproj).toMatch(/PRODUCT_BUNDLE_IDENTIFIER\s*=\s*"?systems\.pospay\.mobile"?;/)
  })
})

describe('native Foundation plugin protocol surface and transport safety', () => {
  it('exposes only the contracted PosPayApi and PosPayDevice methods on Android without TLS bypasses', () => {
    const files = readNativeSources(new URL('java/', androidMain), ['.java', '.kt'])
    const findPlugin = (bridgeName: string) =>
      files.find(({ code, name }) => {
        const annotation = code.match(/@CapacitorPlugin(?:\s*\(([\s\S]*?)\))?\s+(?:public\s+|final\s+)*class\s/)
        const exposedName = annotation?.[1]?.match(/\bname\s*=\s*"([^"]+)"/)?.[1] ?? name
        return Boolean(annotation && exposedName === bridgeName)
      })

    const apiPlugin = findPlugin('PosPayApi')
    expect(apiPlugin, 'Missing Android @CapacitorPlugin source for PosPayApi').toBeDefined()
    for (const method of apiContractMethods) {
      const pattern = new RegExp(`@PluginMethod[\\s\\S]{0,160}\\b${method}\\s*\\(`)
      expect(apiPlugin!.code, `Missing Android PosPayApi @PluginMethod ${method}`).toMatch(pattern)
    }
    for (const forbidden of forbiddenBridgeMethods) {
      const pattern = new RegExp(`@PluginMethod[\\s\\S]{0,160}\\b${forbidden}\\s*\\(`)
      expect(apiPlugin!.code, `Unexpected Android generic bridge method ${forbidden}`).not.toMatch(pattern)
    }

    const devicePlugin = findPlugin('PosPayDevice')
    expect(devicePlugin, 'Missing Android @CapacitorPlugin source for PosPayDevice').toBeDefined()
    expect(devicePlugin!.code).toMatch(/@PluginMethod[\s\S]{0,160}\bcameraPermission\s*\(/)

    for (const { name, code } of files) {
      expect(code, `TLS hostname bypass in Android ${name}`).not.toMatch(/\bALLOW_ALL_HOSTNAME_VERIFIER\b|HostnameVerifier\s*\([^)]*\)\s*->\s*true/i)
      expect(code, `Insecure cleartext API URL in Android ${name}`).not.toMatch(/["']http:\/\/[^"']*\/api\/mobile/i)
    }
  })

  it('exposes only the contracted PosPayApi and PosPayDevice methods on iOS without TLS bypasses', () => {
    const files = readNativeSources(iosApp, ['.swift'])
    const findPlugin = (bridgeName: string) => {
      const namePattern = new RegExp(`\\bjsName\\s*(?::\\s*String\\s*)?=\\s*"${bridgeName}"`)
      return files
        .flatMap(({ code }) => code.split(/(?=\bclass\s+\w+\s*:)/))
        .find((segment) => /^class\s+\w+[^{]*\bCAPBridgedPlugin\b/.test(segment) && namePattern.test(segment))
    }

    const apiPlugin = findPlugin('PosPayApi')
    expect(apiPlugin, 'Missing iOS CAPBridgedPlugin source for PosPayApi').toBeDefined()
    for (const method of apiContractMethods) {
      const pattern = new RegExp(`CAPPluginMethod\\s*\\(\\s*name\\s*:\\s*"${method}"`)
      expect(apiPlugin!, `Missing iOS PosPayApi CAPPluginMethod ${method}`).toMatch(pattern)
    }
    for (const forbidden of forbiddenBridgeMethods) {
      const pattern = new RegExp(`CAPPluginMethod\\s*\\(\\s*name\\s*:\\s*"${forbidden}"`)
      expect(apiPlugin!, `Unexpected iOS generic bridge method ${forbidden}`).not.toMatch(pattern)
    }

    const devicePlugin = findPlugin('PosPayDevice')
    expect(devicePlugin, 'Missing iOS CAPBridgedPlugin source for PosPayDevice').toBeDefined()
    expect(devicePlugin!).toMatch(/CAPPluginMethod\s*\(\s*name\s*:\s*"cameraPermission"/)

    for (const { name, code } of files) {
      expect(code, `TLS trust bypass in iOS ${name}`).not.toMatch(/URLCredential\s*\(\s*trust\s*:/)
      expect(code, `Insecure cleartext API URL in iOS ${name}`).not.toMatch(/"http:\/\/[^"]*\/api\/mobile/i)
    }
  })
})

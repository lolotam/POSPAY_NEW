// @vitest-environment node

import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import config from '../capacitor.config'

const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (source: string, options: { contentType: string }) => { window: { document: Document } }
}

const android = new URL('../android/app/src/main/', import.meta.url)
const ios = new URL('../ios/App/App/', import.meta.url)
const androidNamespace = 'http://schemas.android.com/apk/res/android'
const requiredPlugins = ['PosPayApi', 'PosPayDevice']

function xml(file: URL): Document {
  return new JSDOM(readFileSync(file, 'utf8'), { contentType: 'text/xml' }).window.document
}

function plistValue(dictionary: Element | null, key: string): Element | null {
  const entry = Array.from(dictionary?.children ?? []).find((child) => child.localName === 'key' && child.textContent === key)
  return entry?.nextElementSibling ?? null
}

function sources(directory: URL, extension: string) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && file.name.endsWith(extension))
    .map((file) => ({
      name: basename(file.name, extension),
      code: readFileSync(join(file.parentPath, file.name), 'utf8')
        .replace(/\/\*[\s\S]*?\*\/|^\s*\/\/[^\n]*/gm, ''),
    }))
}

describe('native release configuration', () => {
  it.each(['CapacitorHttp', 'CapacitorCookies'])('keeps the generic %s bridge disabled', (plugin) => {
    // Capacitor's `enabled` flag only toggles web API patching.
    expect(config.plugins?.[plugin]?.disabled).toBe(true)
  })

  it('keeps cleartext and mixed content disabled on Android', () => {
    const manifest = xml(new URL('AndroidManifest.xml', android))
    const application = manifest.querySelector('manifest > application')!
    expect([null, 'false']).toContain(application.getAttributeNS(androidNamespace, 'usesCleartextTraffic'))
    expect(config.android?.allowMixedContent).not.toBe(true)

    const networkConfig = application.getAttributeNS(androidNamespace, 'networkSecurityConfig')
    if (networkConfig) {
      expect(networkConfig).toMatch(/^@xml\/\w+$/)
      const policy = xml(new URL(`res/${networkConfig.slice(1)}.xml`, android))
      expect(policy.querySelector('base-config')?.getAttribute('cleartextTrafficPermitted')).toBe('false')
      expect(policy.querySelector('[cleartextTrafficPermitted="true"], debug-overrides, certificates:not([src="system"])')).toBeNull()
    }
  })

  it('opts the Android app out of OS backup', () => {
    const manifest = xml(new URL('AndroidManifest.xml', android))
    expect(manifest.querySelector('manifest > application')?.getAttributeNS(androidNamespace, 'allowBackup')).toBe('false')
  })

  it('declares the Android camera permission', () => {
    const manifest = xml(new URL('AndroidManifest.xml', android))
    const permissionNames = Array.from(manifest.querySelectorAll('manifest > uses-permission'), (permission) =>
      permission.getAttributeNS(androidNamespace, 'name'),
    )
    expect(permissionNames).toContain('android.permission.CAMERA')
  })

  it('keeps iOS App Transport Security strict', () => {
    const plist = xml(new URL('Info.plist', ios)).querySelector('plist > dict')
    const ats = plistValue(plist, 'NSAppTransportSecurity')
    if (ats) expect(ats.localName).toBe('dict')
    for (const key of ['NSAllowsArbitraryLoads', 'NSAllowsArbitraryLoadsForMedia', 'NSAllowsArbitraryLoadsInWebContent', 'NSAllowsLocalNetworking']) {
      expect([undefined, 'false'], key).toContain(plistValue(ats, key)?.localName)
    }
    expect(plistValue(ats, 'NSExceptionDomains')?.children.length ?? 0).toBe(0)
  })

  it('declares a user-facing iOS camera usage description', () => {
    const plist = xml(new URL('Info.plist', ios)).querySelector('plist > dict')
    const purpose = plistValue(plist, 'NSCameraUsageDescription')
    expect(purpose?.localName).toBe('string')
    expect(purpose?.textContent?.trim()).toBeTruthy()
  })
})

describe('Foundation plugin registration in native sources', () => {
  it.each(requiredPlugins)('registers %s in Android', (plugin) => {
    const files = sources(new URL('java/', android), '.java')
    const declaration = files.find(({ code, name }) => {
      const annotation = code.match(/@CapacitorPlugin(?:\s*\(([\s\S]*?)\))?\s+(?:public\s+|final\s+)*class\s/)
      const exposedName = annotation?.[1]?.match(/\bname\s*=\s*"([^"]+)"/)?.[1] ?? name
      return annotation && exposedName === plugin
    })
    expect(declaration, `Missing @CapacitorPlugin with bridge name ${plugin}`).toBeDefined()
    const registration = new RegExp(`\\bregisterPlugins?\\s*\\([^;]*\\b${declaration?.name}\\s*\\.\\s*class\\b`)
    expect(files.some(({ code }) => registration.test(code)), `${plugin} is not registered with the Android bridge`).toBe(true)
  })

  it.each(requiredPlugins)('registers %s in iOS', (plugin) => {
    const files = sources(ios, '.swift')
    const pluginName = new RegExp(`\\bjsName\\s*(?::\\s*String\\s*)?=\\s*"${plugin}"`)
    const declaration = files.flatMap(({ code }) => code.split(/(?=\bclass\s+\w+\s*:)/))
      .find((declaration) => /^class\s+\w+[^{]*\bCAPBridgedPlugin\b/.test(declaration) && pluginName.test(declaration))
    const type = declaration?.match(/^class\s+(\w+)/)?.[1]
    expect(type, `Missing CAPBridgedPlugin with bridge name ${plugin}`).toBeDefined()
    const registration = new RegExp(`\\b(?:registerPluginInstance\\s*\\(\\s*${type}\\s*\\(|registerPluginType\\s*\\(\\s*${type}\\s*\\.self\\s*\\))`)
    expect(files.some(({ code }) => registration.test(code)), `${plugin} is not registered with the iOS bridge`).toBe(true)
  })
})

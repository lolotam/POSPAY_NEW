// @vitest-environment jsdom

import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { URL } from 'node:url'
import { describe, expect, it } from 'vitest'
import config from '../capacitor.config'

const webview = new URL('https://packaged.pospay.test/')
const mobileRoot = existsSync(resolve(process.cwd(), 'capacitor.config.ts'))
  ? process.cwd()
  : resolve(process.cwd(), 'mobile')
const packaged = resolve(mobileRoot, 'dist')

function bundledPath(reference: string | null) {
  if (!reference) throw new Error('Expected a packaged asset reference')
  expect(reference).not.toMatch(/^\s*(?:[\w+.-]+:|[\\/]{2})|\\/)
  const url = new URL(reference, webview)
  expect(url.origin).toBe(webview.origin)
  return url.pathname
}

function inspectIndex(file: string) {
  const document = new DOMParser().parseFromString(readFileSync(file, 'utf8'), 'text/html')
  expect(document.querySelector('iframe, frame, frameset, object, embed, base, meta[http-equiv="refresh" i]')).toBeNull()

  const policy = document.head.querySelector('meta[http-equiv="Content-Security-Policy" i]')
  const content = policy?.getAttribute('content')
  if (!policy || !content) throw new Error('The bundled entry point must declare its Content Security Policy')

  const directives = new Map<string, string[]>()
  for (const directive of content.split(';')) {
    const [name, ...sources] = directive.trim().split(/\s+/)
    if (!name) continue
    expect(directives.has(name.toLowerCase()), `Repeated CSP directive ${name}`).toBe(false)
    directives.set(name.toLowerCase(), sources)
  }
  const defaults = directives.get('default-src')
  const scripts = directives.get('script-src') ?? defaults
  expect(directives.get('script-src-elem') ?? scripts).toEqual(["'self'"])
  for (const [name, sources] of [
    ['script-src', scripts],
    ['script-src-attr', directives.get('script-src-attr') ?? scripts],
    ['connect-src', directives.get('connect-src') ?? defaults],
  ] as const) {
    expect([["'none'"], ["'self'"]], name).toContainEqual(sources)
  }
  const children = directives.get('child-src')
  expect(directives.get('frame-src') ?? children ?? defaults, 'frame-src').toEqual(["'none'"])
  expect(directives.get('object-src') ?? defaults, 'object-src').toEqual(["'none'"])
  expect(directives.get('worker-src') ?? children ?? scripts, 'worker-src').toEqual(["'none'"])

  const scriptElements = [...document.querySelectorAll('script')]
  expect(scriptElements.length).toBeGreaterThan(0)
  const paths = scriptElements.map((script) => {
    expect(script.textContent?.trim()).toBe('')
    expect(policy.compareDocumentPosition(script) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    return bundledPath(script.getAttribute('src'))
  })
  for (const link of document.querySelectorAll('link[href]')) {
    paths.push(bundledPath(link.getAttribute('href')))
  }
  return paths
}

describe('the bundled Capacitor webview', () => {
  it('serves dist with no remote server, navigation exemptions, or cleartext override', () => {
    expect(config.webDir).toBe('dist')
    expect(config.server ?? {}).not.toHaveProperty('url')
    expect(config.server?.allowNavigation ?? []).toEqual([])
    expect(config.server?.cleartext).not.toBe(true)
  })

  it('restricts the Vite entry point to local assets and disables frames and workers', () => {
    inspectIndex(resolve(mobileRoot, 'index.html'))
  })

  it('preserves the policy in dist and references assets present on disk', () => {
    const index = resolve(packaged, 'index.html')
    expect(existsSync(index), 'Run npm --prefix mobile run build before the packaging tests').toBe(true)
    const paths = inspectIndex(index)
    for (const assetPath of paths) {
      const assetFile = resolve(packaged, assetPath.replace(/^\/+/, ''))
      const rel = relative(packaged, assetFile)
      expect(rel !== '' && !rel.startsWith('..') && !isAbsolute(rel), `Asset escapes dist: ${assetPath}`).toBe(true)
      const asset = statSync(assetFile, { throwIfNoEntry: false })
      expect(asset?.isFile(), `Missing packaged asset file ${assetPath}`).toBe(true)
    }
  })
})

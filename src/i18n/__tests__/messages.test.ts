/** @jest-environment node */

import fs from 'node:fs'
import path from 'node:path'
import { navLabelKey } from '../nav-label'
import { NAMESPACES, loadMessages } from '../messages'

const MESSAGES_DIR = path.join(process.cwd(), 'messages')

function keyPaths(value: unknown, prefix = ''): string[] {
  if (value === null || typeof value !== 'object') return [prefix]
  return Object.entries(value).flatMap(([key, child]) => keyPaths(child, prefix ? `${prefix}.${key}` : key))
}

function readNamespace(locale: string, file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(MESSAGES_DIR, locale, file), 'utf8'))
}

describe('message files', () => {
  const files = fs.readdirSync(path.join(MESSAGES_DIR, 'en')).sort()

  it('ship the same namespaces in Arabic and English', () => {
    expect(fs.readdirSync(path.join(MESSAGES_DIR, 'ar')).sort()).toEqual(files)
  })

  it.each(files)('%s has the same keys in both languages, none empty', (file) => {
    const en = readNamespace('en', file)
    const ar = readNamespace('ar', file)
    expect(keyPaths(ar).sort()).toEqual(keyPaths(en).sort())
    for (const key of keyPaths(ar)) {
      const value = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], ar)
      expect(typeof value === 'string' && value.trim().length > 0).toBe(true)
    }
  })

  it('translate every sidebar, module-tab and admin label', () => {
    const sources = ['src/lib/navigation/module-sidebar.ts', 'src/lib/navigation/admin-sidebar.ts']
    const english = new Set<string>()
    for (const source of sources) {
      const text = fs.readFileSync(path.join(process.cwd(), source), 'utf8')
      for (const match of text.matchAll(/(?:label|title): '([^']+)'/g)) english.add(match[1])
    }
    const terminology = fs.readFileSync(path.join(process.cwd(), 'src/lib/terminology.ts'), 'utf8')
    for (const field of ['items', 'categories', 'customers', 'sales', 'stockModule', 'sellingModule']) {
      for (const match of terminology.matchAll(new RegExp(`\\b${field}: '([^']+)'`, 'g'))) english.add(match[1])
    }
    // Guards the scan itself: these come only from terminology.ts.
    expect(english.has('Menu Items')).toBe(true)
    expect(english.has('Pantry')).toBe(true)

    const labels = readNamespace('ar', 'nav.json').labels as Record<string, string>
    const missing = [...english].filter((label) => !(navLabelKey(label) in labels))
    expect(missing).toEqual([])
  })

  it('loads all registered namespaces including 2.3 namespaces in both locales', async () => {
    const [enMessages, arMessages] = await Promise.all([loadMessages('en'), loadMessages('ar')])

    expect(Object.keys(enMessages).sort()).toEqual([...NAMESPACES].sort())
    expect(Object.keys(arMessages).sort()).toEqual([...NAMESPACES].sort())

    expect(enMessages.pos.register.productsTab).toBe('Products')
    expect(arMessages.pos.register.productsTab).toBe('المنتجات')
    expect(enMessages.sales.itemSearch.available).toBe('avail')
    expect(arMessages.sales.itemSearch.available).toBe('متوفر')
    expect(enMessages.posCheckout.payment.exactAmount).toBe('Exact')
    expect(arMessages.posCheckout.payment.exactAmount).toBe('المبلغ بالضبط')
    expect(enMessages.restaurant.orderStatus.open).toBe('Open')
    expect(arMessages.restaurant.orderStatus.open).toBe('مفتوح')
  })
})

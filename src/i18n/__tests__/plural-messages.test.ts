/** @jest-environment node */

import fs from 'node:fs'
import path from 'node:path'
import { IntlMessageFormat } from 'intl-messageformat'
import { intlLocaleOf } from '../config'
import { createFormatting } from '../formatting'

const MESSAGES_DIR = path.join(process.cwd(), 'messages')
const NAMESPACES = ['inventory', 'purchasing']

function valuesFor(text: string, pluralVariable: string, count: number): Record<string, string | number> {
  const values: Record<string, string | number> = {}
  for (const match of text.matchAll(/\{(\w+)[,}]/g)) values[match[1]] = 'x'
  values[pluralVariable] = count
  return values
}

function flatten(value: unknown, prefix = ''): Array<[string, string]> {
  if (typeof value === 'string') return [[prefix, value]]
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key))
}

describe.each(NAMESPACES)('%s plural messages', (namespace) => {
  const read = (locale: string) =>
    flatten(JSON.parse(fs.readFileSync(path.join(MESSAGES_DIR, locale, `${namespace}.json`), 'utf8')))
  const arPlurals = read('ar').filter(([, text]) => /\{\w+, plural,/.test(text))

  it('has Arabic plural messages that parse and format every count without leftover syntax', () => {
    expect(arPlurals.length).toBeGreaterThan(0)
    for (const [key, text] of arPlurals) {
      const variable = /\{(\w+), plural,/.exec(text)![1]
      for (const count of [0, 1, 2, 3, 11, 100]) {
        const out = new IntlMessageFormat(text, 'ar').format(valuesFor(text, variable, count)) as string
        expect({ key, count, ok: out.length > 0 && !/[{}]/.test(out) }).toEqual({ key, count, ok: true })
      }
    }
  })

  it('writes the Arabic dual form for count 2 differently from the plural form for count 11 where the message defines them', () => {
    const withDual = arPlurals.filter(([, text]) => /\btwo \{/.test(text) && /\bmany \{/.test(text))
    for (const [key, text] of withDual) {
      const variable = /\{(\w+), plural,/.exec(text)![1]
      const fmt = new IntlMessageFormat(text, 'ar')
      expect({ key, differs: fmt.format(valuesFor(text, variable, 2)) !== fmt.format(valuesFor(text, variable, 11)) }).toEqual({ key, differs: true })
    }
  })
})

describe.each(['en', 'ar'] as const)('station plural values in %s', (locale) => {
  const read = (namespace: string) =>
    new Map(flatten(JSON.parse(fs.readFileSync(path.join(MESSAGES_DIR, locale, `${namespace}.json`), 'utf8'))))
  const formatting = createFormatting({
    locale,
    channel: 'screen',
    dateFormat: null,
    timeFormat: null,
    timeZone: 'Asia/Kuwait',
    currency: 'KWD',
    referenceTime: new Date('2026-01-01T00:00:00Z'),
  })

  it.each([
    ['inventory', 'items.selectedCount'],
    ['accountingDocs', 'paymentReconciliation.allocationsProposed'],
    ['ui', 'grid.groupItemCount'],
    ['workspace', 'customizer.blockLabels.shortcuts'],
  ])('%s.%s selects with a raw count and inserts the grouped display value', (namespace, key) => {
    const message = read(namespace).get(key)
    expect(message).toBeDefined()
    const format = new IntlMessageFormat(message!, intlLocaleOf(locale))
    if (locale === 'ar' || namespace !== 'inventory') {
      expect(format.format({ count: 1, countText: '1' }))
        .not.toEqual(format.format({ count: 2, countText: '1' }))
    }
    const count = 1234
    expect(format.format({ count, countText: formatting.formatQuantity(count) })).toContain('1,234')
  })
})

/** @jest-environment node */

/**
 * The words of station 2.6.
 *
 * The screens of the station read the words of their own namespaces, and
 * every word they can ask for has to exist in both languages: a missing key
 * shows its own name on the screen instead of the name of the thing.
 */

import fs from 'node:fs'
import path from 'node:path'
import { printTemplateDocumentTypes } from '@/lib/setup/seed-data'
import { getExportFields, getExportableEntities } from '@/lib/import-export/entity-config'

const MESSAGES_DIR = path.join(process.cwd(), 'messages')

function readNamespace(locale: string, file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(MESSAGES_DIR, locale, file), 'utf8'))
}

/** The Arabic script, so a name that was never translated is caught. */
const ARABIC = /[\u0600-\u06FF]/

describe('the words of the screens of station 2.6', () => {
  it('names every document type a print template can be made for, in both languages', () => {
    const en = readNamespace('en', 'print.json').documentTypes as Record<string, string>
    const ar = readNamespace('ar', 'print.json').documentTypes as Record<string, string>

    for (const { type } of printTemplateDocumentTypes) {
      expect(typeof en[type]).toBe('string')
      expect(typeof ar[type]).toBe('string')
      expect(en[type].trim().length).toBeGreaterThan(0)
      expect(ar[type].trim().length).toBeGreaterThan(0)
      expect(ar[type]).toMatch(ARABIC)
    }
  })

  it('names every column of every export, in both languages', () => {
    const en = readNamespace('en', 'importExport.json').export as Record<string, unknown>
    const ar = readNamespace('ar', 'importExport.json').export as Record<string, unknown>
    const enLabels = en.columnLabels as Record<string, string>
    const arLabels = ar.columnLabels as Record<string, string>

    const keys = new Set<string>()
    for (const entity of getExportableEntities()) {
      for (const field of getExportFields(entity)) keys.add(field.key)
    }

    expect(keys.size).toBeGreaterThan(0)
    for (const key of keys) {
      expect(typeof enLabels[key]).toBe('string')
      expect(typeof arLabels[key]).toBe('string')
      expect(enLabels[key].trim().length).toBeGreaterThan(0)
      expect(arLabels[key].trim().length).toBeGreaterThan(0)
      expect(arLabels[key]).toMatch(ARABIC)
    }
  })

  it('gives the same columns to the two languages', () => {
    const en = readNamespace('en', 'importExport.json').export as Record<string, unknown>
    const ar = readNamespace('ar', 'importExport.json').export as Record<string, unknown>

    expect(Object.keys(ar.columnLabels as object).sort()).toEqual(
      Object.keys(en.columnLabels as object).sort(),
    )
  })
})

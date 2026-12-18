/** @jest-environment node */

/**
 * The registry of the message namespaces (station 2.6, foundation).
 *
 * The registry is the one place where a namespace is declared, and the
 * loader, the parity check and the request resolver all read it. This test
 * keeps the list, the files and the dictionaries of the namespaces in step.
 */
import fs from 'node:fs'
import path from 'node:path'
import { NAMESPACES, loadMessages } from '../messages'
import { ERROR_CATALOGUE, type ErrorCode } from '@/lib/errors/catalogue'
import { ERROR_MESSAGE_KEYS } from '@/lib/errors/message-keys'

const MESSAGES_DIR = path.join(process.cwd(), 'messages')

/** The namespaces of the app before station 2.6. */
const BASELINE_NAMESPACES = [
  'common', 'nav', 'ui', 'layout', 'importExport', 'workspace', 'settings', 'pos',
  'sales', 'posCheckout', 'restaurant', 'catalog', 'inventory', 'purchasing',
  'reports', 'accounting', 'accountingDocs', 'staff',
]

/** The namespaces main added next to the baseline. */
const MAIN_NAMESPACES = [
  'commissions', 'account', 'dealership',
]

/** The namespaces station 2.6 registers. */
const STATION_26_NAMESPACES = [
  'auth', 'onboarding', 'print', 'notificationSettings', 'communications', 'errors', 'auditChecks',
]

function readNamespace(locale: string, file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(MESSAGES_DIR, locale, file), 'utf8'))
}

describe('the registry of the message namespaces', () => {
  it('keeps the eighteen namespaces of the baseline, the three added after the baseline and the seven of station 2.6', () => {
    expect(NAMESPACES).toHaveLength(
      BASELINE_NAMESPACES.length + MAIN_NAMESPACES.length + STATION_26_NAMESPACES.length + 3,
    )
    expect(NAMESPACES).toContain('autoService')
    expect(NAMESPACES).toContain('sysControl')
    expect(NAMESPACES).toContain('serviceAppointments')
    for (const namespace of BASELINE_NAMESPACES) {
      expect(NAMESPACES).toContain(namespace)
    }
    for (const namespace of MAIN_NAMESPACES) {
      expect(NAMESPACES).toContain(namespace)
    }
    for (const namespace of STATION_26_NAMESPACES) {
      expect(NAMESPACES).toContain(namespace)
    }
  })

  it('ships a readable file of every registered namespace in both languages', () => {
    for (const locale of ['ar', 'en']) {
      for (const namespace of NAMESPACES) {
        const file = path.join(MESSAGES_DIR, locale, `${namespace}.json`)
        expect(fs.existsSync(file)).toBe(true)
        expect(() => JSON.parse(fs.readFileSync(file, 'utf8'))).not.toThrow()
      }
    }
  })

  it('loads every registered namespace in both languages', async () => {
    const [en, ar] = await Promise.all([loadMessages('en'), loadMessages('ar')])

    expect(Object.keys(en).sort()).toEqual([...NAMESPACES].sort())
    expect(Object.keys(ar).sort()).toEqual([...NAMESPACES].sort())
  })

  it('gives every public error code a sentence in both languages', () => {
    const en = readNamespace('en', 'errors.json').codes as Record<string, string>
    const ar = readNamespace('ar', 'errors.json').codes as Record<string, string>

    expect(Object.keys(en).sort()).toEqual(Object.keys(ar).sort())

    for (const code of Object.keys(ERROR_CATALOGUE) as ErrorCode[]) {
      expect(typeof en[code]).toBe('string')
      expect(en[code].trim().length).toBeGreaterThan(0)
      expect(typeof ar[code]).toBe('string')
      expect(ar[code].trim().length).toBeGreaterThan(0)
      expect(ERROR_MESSAGE_KEYS[code]).toBe(`codes.${code}`)
    }
  })

  it('writes the sentence of the pilot outcome in Arabic, not in English', () => {
    const en = readNamespace('en', 'errors.json').codes as Record<string, string>
    const ar = readNamespace('ar', 'errors.json').codes as Record<string, string>

    expect(en.CUSTOMER_NOT_FOUND).toBe('Customer not found')
    expect(ar.CUSTOMER_NOT_FOUND).toBe('العميل غير موجود')
    expect(ar.CUSTOMER_NOT_FOUND).toMatch(/[\u0600-\u06FF]/)
  })

  it('keeps the fallback sentences of the two languages in step', () => {
    const en = readNamespace('en', 'errors.json').fallback as Record<string, unknown>
    const ar = readNamespace('ar', 'errors.json').fallback as Record<string, unknown>

    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort())
    expect(Object.keys(ar.status as object).sort()).toEqual(Object.keys(en.status as object).sort())
  })
})

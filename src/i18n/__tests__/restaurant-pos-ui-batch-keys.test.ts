/** @jest-environment node */

/**
 * The words of the restaurant POS batch.
 *
 * Every screen of the batch reads the words of its own namespaces, and every
 * word it can ask for has to exist in both languages: a missing key shows its
 * own name on the screen instead of the name of the thing.
 */

import fs from 'node:fs'
import path from 'node:path'

const MESSAGES_DIR = path.join(process.cwd(), 'messages')

function readNamespace(locale: string, file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(MESSAGES_DIR, locale, `${file}.json`), 'utf8'))
}

/** The Arabic script, so a name that was never translated is caught. */
const ARABIC = /[\u0600-\u06FF]/

/** The interpolation arguments of a caption, in order. */
function argumentsOf(value: string): string[] {
  const found = new Set<string>()
  for (const match of value.matchAll(/\{([A-Za-z0-9_]+)[,}]/g)) {
    found.add(match[1])
  }
  return [...found].sort()
}

interface PlannedKey {
  namespace: string
  /** The path of the key inside its namespace, separated by dots. */
  path: string
}

const PLANNED_KEYS: PlannedKey[] = [
  ...['title','question','body','keep','confirm','processing'].map(field => ({
    namespace: 'sales', path: 'cancellation.withdrawal.' + field,
  })),
  ...['deliveryAddress', 'deliveryPhone', 'deliveryFee', 'invalidFee', 'feeSeparate'].map(field => ({
    namespace: 'restaurant', path: 'orders.create.' + field,
  })),
  // The cart inputs of the register (T003).
  { namespace: 'pos', path: 'cart.quantityLabel' },
  { namespace: 'pos', path: 'cart.unitPriceLabel' },
  // The date of the daily summary (T004).
  { namespace: 'posCheckout', path: 'dailySummary.dateLabel' },
  // The zones of the setup (T010).
  { namespace: 'onboarding', path: 'businessProfile.timezones.midway' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.honolulu' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.anchorage' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.pacificTime' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.mountainTime' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.centralTime' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.easternTime' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.brasilia' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.azores' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.london' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.paris' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.istanbul' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.kuwait' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.riyadh' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.doha' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.manama' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.dubai' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.muscat' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.karachi' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.india' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.dhaka' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.bangkok' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.singapore' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.beijing' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.tokyo' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.sydney' },
  { namespace: 'onboarding', path: 'businessProfile.timezones.auckland' },
  { namespace: 'onboarding', path: 'warehouses.namePlaceholder' },
  // The support dialog (T011).
  { namespace: 'common', path: 'bugReport.title' },
  { namespace: 'common', path: 'bugReport.instructions' },
  { namespace: 'common', path: 'bugReport.titleLabel' },
  { namespace: 'common', path: 'bugReport.titlePlaceholder' },
  { namespace: 'common', path: 'bugReport.descriptionLabel' },
  { namespace: 'common', path: 'bugReport.descriptionPlaceholder' },
  { namespace: 'common', path: 'bugReport.improveWithAi' },
  { namespace: 'common', path: 'bugReport.improving' },
  { namespace: 'common', path: 'bugReport.aiAnalysis' },
  { namespace: 'common', path: 'bugReport.severityLabel' },
  { namespace: 'common', path: 'bugReport.severity.info' },
  { namespace: 'common', path: 'bugReport.severity.warning' },
  { namespace: 'common', path: 'bugReport.severity.error' },
  { namespace: 'common', path: 'bugReport.severity.critical' },
  { namespace: 'common', path: 'bugReport.severityDescription.info' },
  { namespace: 'common', path: 'bugReport.severityDescription.warning' },
  { namespace: 'common', path: 'bugReport.severityDescription.error' },
  { namespace: 'common', path: 'bugReport.severityDescription.critical' },
  { namespace: 'common', path: 'bugReport.pageLabel' },
  { namespace: 'common', path: 'bugReport.submit' },
  { namespace: 'common', path: 'bugReport.submitting' },
  { namespace: 'common', path: 'bugReport.titleRequired' },
  { namespace: 'common', path: 'bugReport.aiFailed' },
  { namespace: 'common', path: 'bugReport.improved' },
  { namespace: 'common', path: 'bugReport.submitted' },
  { namespace: 'common', path: 'bugReport.submitFailed' },
  // The floating button of the chat (T012).
  { namespace: 'common', path: 'openChat' },
  { namespace: 'common', path: 'closeChatMenu' },
  // The reasons of a restaurant order (T011).
  { namespace: 'sales', path: 'cancellation.builtin.customerLeft' },
  { namespace: 'sales', path: 'cancellation.builtin.kitchenIssue' },
  { namespace: 'sales', path: 'cancellation.builtin.ingredientUnavailable' },
  { namespace: 'sales', path: 'cancellation.builtin.longWaitTime' },
  { namespace: 'sales', path: 'cancellation.builtin.wrongOrder' },
]

function readPath(source: unknown, path: string): unknown {
  let current: unknown = source
  for (const part of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

describe('the words of the restaurant POS batch', () => {
  it('names every planned caption in both languages', () => {
    const caches = new Map<string, Record<string, unknown>>()
    const namespaceOf = (locale: string, namespace: string) => {
      const key = `${locale}/${namespace}`
      if (!caches.has(key)) caches.set(key, readNamespace(locale, namespace))
      return caches.get(key)!
    }

    expect(PLANNED_KEYS.length).toBeGreaterThan(0)

    for (const key of PLANNED_KEYS) {
      const en = readPath(namespaceOf('en', key.namespace), key.path)
      const ar = readPath(namespaceOf('ar', key.namespace), key.path)

      expect(typeof en).toBe('string')
      expect(typeof ar).toBe('string')
      expect((en as string).trim().length).toBeGreaterThan(0)
      expect((ar as string).trim().length).toBeGreaterThan(0)
      // The Arabic caption is really Arabic.
      expect(ar as string).toMatch(ARABIC)

      // The two languages take the same arguments.
      expect(argumentsOf(ar as string)).toEqual(argumentsOf(en as string))
    }
  })

  it('keeps the selling label of the navigation in both languages', () => {
    const en = readNamespace('en', 'nav').labels as Record<string, string>
    const ar = readNamespace('ar', 'nav').labels as Record<string, string>

    expect(typeof en.selling).toBe('string')
    expect(typeof ar.selling).toBe('string')
    expect(en.selling.trim().length).toBeGreaterThan(0)
    expect(ar.selling.trim().length).toBeGreaterThan(0)
    expect(ar.selling).toMatch(ARABIC)
  })
})

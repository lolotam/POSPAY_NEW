/** @jest-environment node */

/**
 * Station 4.6, T047 (spec.md US5 scenarios 1, 7 and 8): the navigation of the
 * two destinations of the station and the permissions that open them.
 *
 * The management destination lives in the settings module and needs Manage
 * Commissions; the settlement destination lives in the accounting module and
 * needs Manage Accounting. A person who holds one of them sees that
 * destination and nothing of the other module, a person who holds both sees
 * both, and a person who is not known to be at company level sees neither:
 * both screens are company-only.
 *
 * The scope is always passed explicitly: `undefined` is a scope of its own
 * (the read of the scope failed) and must never fall back to the company one.
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  MODULE_TABS,
  getModuleFromPathname,
  getModuleSidebar,
  isDetailPage,
  isModuleTabVisible,
  type ModuleTab,
  type NavScope,
} from '@/lib/navigation/module-sidebar'
import { buildShortcutCatalog } from '@/lib/workspace/shortcut-catalog'
import { navLabelKey } from '@/i18n/nav-label'

const MANAGEMENT_HREF = '/settings/salon-statements'
const SETTLEMENT_HREF = '/accounting/commission-settlements'

const COMPANY: NavScope = { mode: 'company' }
const SCOPED: NavScope = { mode: 'scoped' }
const LOADING: NavScope = null
const FAILED: NavScope = undefined

const SETTINGS_TAB: ModuleTab = MODULE_TABS.find((tab) => tab.key === 'settings')!
const ACCOUNTING_TAB: ModuleTab = MODULE_TABS.find((tab) => tab.key === 'accounting')!

interface SidebarEntry {
  href: string
  label: string
  permission?: string
}

function entriesOf(moduleKey: string, role: string, scope: NavScope): SidebarEntry[] {
  return getModuleSidebar(moduleKey, 'salon', role, undefined, scope).flatMap(
    (section) => section.items,
  )
}

function hrefsOf(moduleKey: string, role: string, scope: NavScope): string[] {
  return entriesOf(moduleKey, role, scope).map((item) => item.href)
}

function shortcutHrefs(role: string, scope: NavScope): string[] {
  return buildShortcutCatalog('salon', role, undefined, scope)
    .flatMap((group) => group.items)
    .map((item) => item.href)
}

describe('station 4.6 US5: the navigation of the salon statement destinations', () => {
  it('offers the management destination to a commission-only actor and nothing of accounting', () => {
    expect(isModuleTabVisible(SETTINGS_TAB, 'salon', 'sales_manager', undefined, COMPANY)).toBe(true)
    expect(hrefsOf('settings', 'sales_manager', COMPANY)).toContain(MANAGEMENT_HREF)
    expect(shortcutHrefs('sales_manager', COMPANY)).toContain(MANAGEMENT_HREF)

    // The entry is governed by Manage Commissions, so the restricted view of
    // the settings module keeps it and nothing else changes.
    const entry = entriesOf('settings', 'sales_manager', COMPANY).find(
      (item) => item.href === MANAGEMENT_HREF,
    )
    expect(entry).toBeDefined()
    expect(entry?.permission).toBe('manageCommissions')

    // The settlement destination and the accounting module stay closed.
    expect(isModuleTabVisible(ACCOUNTING_TAB, 'salon', 'sales_manager', undefined, COMPANY)).toBe(
      false,
    )
    expect(hrefsOf('accounting', 'sales_manager', COMPANY)).not.toContain(SETTLEMENT_HREF)
    expect(shortcutHrefs('sales_manager', COMPANY)).not.toContain(SETTLEMENT_HREF)
  })

  it('offers the settlement destination to an accounting-only actor and nothing of the commission settings', () => {
    expect(isModuleTabVisible(ACCOUNTING_TAB, 'salon', 'accounts_manager', undefined, COMPANY)).toBe(
      true,
    )
    expect(hrefsOf('accounting', 'accounts_manager', COMPANY)).toContain(SETTLEMENT_HREF)
    expect(shortcutHrefs('accounts_manager', COMPANY)).toContain(SETTLEMENT_HREF)

    const entry = entriesOf('accounting', 'accounts_manager', COMPANY).find(
      (item) => item.href === SETTLEMENT_HREF,
    )
    expect(entry).toBeDefined()
    expect(entry?.permission).toBe('manageAccounting')

    // The settings module and the management destination stay closed.
    expect(isModuleTabVisible(SETTINGS_TAB, 'salon', 'accounts_manager', undefined, COMPANY)).toBe(
      false,
    )
    expect(hrefsOf('settings', 'accounts_manager', COMPANY)).not.toContain(MANAGEMENT_HREF)
    expect(shortcutHrefs('accounts_manager', COMPANY)).not.toContain(MANAGEMENT_HREF)
  })

  it('offers both destinations to an actor holding both permissions', () => {
    for (const role of ['owner', 'manager']) {
      expect(isModuleTabVisible(SETTINGS_TAB, 'salon', role, undefined, COMPANY)).toBe(true)
      expect(isModuleTabVisible(ACCOUNTING_TAB, 'salon', role, undefined, COMPANY)).toBe(true)
      expect(hrefsOf('settings', role, COMPANY)).toContain(MANAGEMENT_HREF)
      expect(hrefsOf('accounting', role, COMPANY)).toContain(SETTLEMENT_HREF)
      expect(shortcutHrefs(role, COMPANY)).toEqual(
        expect.arrayContaining([MANAGEMENT_HREF, SETTLEMENT_HREF]),
      )
    }
  })

  it('offers neither destination to an actor without the permissions or without the company scope', () => {
    // An actor of the company who holds neither permission.
    for (const role of ['cashier', 'stylist']) {
      expect(hrefsOf('settings', role, COMPANY)).not.toContain(MANAGEMENT_HREF)
      expect(hrefsOf('accounting', role, COMPANY)).not.toContain(SETTLEMENT_HREF)
      expect(shortcutHrefs(role, COMPANY)).not.toContain(MANAGEMENT_HREF)
      expect(shortcutHrefs(role, COMPANY)).not.toContain(SETTLEMENT_HREF)
    }

    // A person who is not known to be at company level: both screens are
    // company-only, so the navigation says nothing about them.
    for (const scope of [SCOPED, LOADING, FAILED]) {
      for (const role of ['owner', 'manager', 'sales_manager', 'accounts_manager']) {
        for (const moduleKey of MODULE_TABS.map((tab) => tab.key)) {
          const hrefs = hrefsOf(moduleKey, role, scope)
          expect(hrefs).not.toContain(MANAGEMENT_HREF)
          expect(hrefs).not.toContain(SETTLEMENT_HREF)
        }
        const shortcuts = shortcutHrefs(role, scope)
        expect(shortcuts).not.toContain(MANAGEMENT_HREF)
        expect(shortcuts).not.toContain(SETTLEMENT_HREF)
      }
    }
  })

  it('keeps both destinations and the statement detail inside their module, whatever the role', () => {
    expect(getModuleFromPathname(MANAGEMENT_HREF)).toBe('settings')
    expect(getModuleFromPathname('/c/my-salon' + MANAGEMENT_HREF)).toBe('settings')
    expect(getModuleFromPathname(SETTLEMENT_HREF)).toBe('accounting')
    expect(getModuleFromPathname('/c/my-salon' + SETTLEMENT_HREF)).toBe('accounting')

    // The detail of a statement stays in the settings module and keeps the
    // module sidebar: it is not a full-width document page.
    const detail = MANAGEMENT_HREF + '/11111111-2222-4333-8444-555555555555'
    expect(getModuleFromPathname(detail)).toBe('settings')
    expect(getModuleFromPathname('/c/my-salon' + detail)).toBe('settings')
    expect(isDetailPage(detail)).toBe(false)
    expect(isDetailPage('/c/my-salon' + detail)).toBe(false)

    // The module of a destination never depends on the role of the person.
    for (const role of ['owner', 'manager', 'sales_manager', 'accounts_manager', 'cashier']) {
      expect(hrefsOf('settings', role, COMPANY).includes(MANAGEMENT_HREF)).toBe(
        role === 'owner' || role === 'manager' || role === 'sales_manager',
      )
      expect(hrefsOf('accounting', role, COMPANY).includes(SETTLEMENT_HREF)).toBe(
        role === 'owner' || role === 'manager' || role === 'accounts_manager',
      )
    }
  })

  it('translates both labels in Arabic and English', () => {
    expect(navLabelKey('Salon Statements')).toBe('salonStatements')
    expect(navLabelKey('Commission Settlements')).toBe('commissionSettlements')

    for (const locale of ['ar', 'en']) {
      const messages = JSON.parse(
        fs.readFileSync(path.join(process.cwd(), 'messages', locale, 'nav.json'), 'utf8'),
      ) as { labels?: Record<string, string> }
      const labels = messages.labels ?? {}
      for (const key of ['salonStatements', 'commissionSettlements']) {
        expect(typeof labels[key]).toBe('string')
        expect((labels[key] ?? '').trim().length).toBeGreaterThan(0)
      }
    }

    // The Arabic label is a translation and not the English text.
    const arabic = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'messages', 'ar', 'nav.json'), 'utf8'),
    ) as { labels: Record<string, string> }
    expect(arabic.labels.salonStatements).not.toBe('Salon Statements')
    expect(arabic.labels.commissionSettlements).not.toBe('Commission Settlements')
  })
})

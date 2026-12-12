/** @jest-environment node */

/**
 * The contract of the accounting audit (station 2.6, part h).
 *
 * The contract names every check, names the outcome of every check and
 * declares the values of that outcome. The names of the old contract are
 * mapped to the ids of the new one, and a response the contract does not
 * describe is refused instead of guessed.
 */
import fs from 'node:fs'
import path from 'node:path'
import { IntlMessageFormat } from 'intl-messageformat'
import {
  AUDIT_CHECK_IDS,
  AUDIT_OUTCOMES_BY_CHECK,
  auditCheckIdOfLegacyName,
  builtInAccountIdOfLegacyLabel,
  isAuditCheckId,
  isAuditOutcome,
  readAuditParams,
} from '@/lib/accounting/audit-contract'

const MESSAGES_DIR = path.join(process.cwd(), 'messages')

function readNamespace(locale: string, file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(MESSAGES_DIR, locale, file), 'utf8'))
}

function flatten(value: unknown, prefix = ''): Array<[string, string]> {
  if (typeof value === 'string') return [[prefix, value]]
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key))
}

describe('the identity of the checks of the audit', () => {
  it('names the seven checks of the audit', () => {
    expect(AUDIT_CHECK_IDS).toHaveLength(7)
    expect([...AUDIT_CHECK_IDS]).toEqual([
      'debitCreditBalance',
      'accountBalanceConsistency',
      'unpostedSales',
      'unpostedPurchases',
      'systemAccountConfiguration',
      'costCenterCoverageSales',
      'orphanedGlEntries',
    ])
  })

  it('maps the names of the old contract to the ids of the new one', () => {
    expect(auditCheckIdOfLegacyName('Debit/Credit Balance')).toBe('debitCreditBalance')
    expect(auditCheckIdOfLegacyName('Account Balance Consistency')).toBe('accountBalanceConsistency')
    expect(auditCheckIdOfLegacyName('Unposted Sales')).toBe('unpostedSales')
    expect(auditCheckIdOfLegacyName('Unposted Purchases')).toBe('unpostedPurchases')
    expect(auditCheckIdOfLegacyName('System Account Configuration')).toBe('systemAccountConfiguration')
    expect(auditCheckIdOfLegacyName('Cost Center Coverage (Sales)')).toBe('costCenterCoverageSales')
    expect(auditCheckIdOfLegacyName('Orphaned GL Entries')).toBe('orphanedGlEntries')
  })

  it('names no check for a name the contract does not know', () => {
    expect(auditCheckIdOfLegacyName('Some New Check')).toBeNull()
    expect(auditCheckIdOfLegacyName('')).toBeNull()
    expect(isAuditCheckId('debitCreditBalance')).toBe(true)
    expect(isAuditCheckId('someNewCheck')).toBe(false)
  })

  it('maps the eight labels of the built-in accounts and nothing else', () => {
    expect(builtInAccountIdOfLegacyLabel('Cash')).toBe('cash')
    expect(builtInAccountIdOfLegacyLabel('Bank')).toBe('bank')
    expect(builtInAccountIdOfLegacyLabel('Receivable')).toBe('receivable')
    expect(builtInAccountIdOfLegacyLabel('Payable')).toBe('payable')
    expect(builtInAccountIdOfLegacyLabel('Income')).toBe('income')
    expect(builtInAccountIdOfLegacyLabel('COGS')).toBe('cogs')
    expect(builtInAccountIdOfLegacyLabel('Stock')).toBe('stock')
    expect(builtInAccountIdOfLegacyLabel('Tax')).toBe('tax')
    // A name of the chart of accounts is not a built-in account.
    expect(builtInAccountIdOfLegacyLabel('Cash in Hand')).toBeNull()
  })
})

describe('the outcomes of the checks', () => {
  it('accepts the outcomes of the check and refuses the outcomes of another check', () => {
    expect(isAuditOutcome('debitCreditBalance', 'balanced')).toBe(true)
    expect(isAuditOutcome('debitCreditBalance', 'imbalanced')).toBe(true)
    expect(isAuditOutcome('debitCreditBalance', 'allPosted')).toBe(false)
    expect(isAuditOutcome('unpostedSales', 'allPosted')).toBe(true)
    expect(isAuditOutcome('unpostedSales', 'somethingElse')).toBe(false)
    expect(isAuditOutcome('unpostedSales', 42)).toBe(false)
  })

  it('gives every check the failure of the check itself', () => {
    for (const checkId of AUDIT_CHECK_IDS) {
      expect(AUDIT_OUTCOMES_BY_CHECK[checkId]).toContain('checkFailed')
    }
  })
})

describe('the typed parameters of the outcomes', () => {
  it('reads the parameters of every check', () => {
    expect(
      readAuditParams('debitCreditBalance', {
        totalDebit: '1200.000',
        totalCredit: '1195.000',
        imbalance: '5.000',
      }),
    ).toEqual({ totalDebit: '1200.000', totalCredit: '1195.000', imbalance: '5.000' })

    expect(
      readAuditParams('accountBalanceConsistency', {
        driftCount: 1,
        driftRows: [
          {
            accountNumber: '1100',
            name: 'Cash in Hand',
            runningBalance: '100.000',
            calculatedBalance: '90.000',
            drift: '10.000',
          },
        ],
      }),
    ).toMatchObject({ driftCount: 1 })

    expect(readAuditParams('unpostedSales', { count: 3 })).toEqual({ count: 3 })

    expect(
      readAuditParams('systemAccountConfiguration', {
        missingAccountIds: ['cash'],
        autoPostSales: true,
        autoPostPurchases: false,
      }),
    ).toEqual({ missingAccountIds: ['cash'], autoPostSales: true, autoPostPurchases: false })

    expect(readAuditParams('costCenterCoverageSales', { percent: 75, assigned: 15, total: 20 })).toEqual({
      percent: 75,
      assigned: 15,
      total: 20,
    })

    expect(
      readAuditParams('orphanedGlEntries', { total: 2, entries: [{ voucherType: 'sale', count: 2 }] }),
    ).toEqual({ total: 2, entries: [{ voucherType: 'sale', count: 2 }] })
  })

  it('refuses the parameters the contract does not describe', () => {
    expect(readAuditParams('debitCreditBalance', { totalDebit: '1200.000' })).toBeNull()
    expect(readAuditParams('debitCreditBalance', { totalDebit: 1200, totalCredit: '1', imbalance: '0' })).toBeNull()
    expect(readAuditParams('unpostedSales', { count: -1 })).toBeNull()
    expect(readAuditParams('unpostedSales', { count: 1.5 })).toBeNull()
    expect(readAuditParams('unpostedSales', null)).toBeNull()
    expect(readAuditParams('systemAccountConfiguration', { missingAccountIds: ['cash'], autoPostSales: true })).toBeNull()
    expect(
      readAuditParams('systemAccountConfiguration', {
        missingAccountIds: ['notAnAccount'],
        autoPostSales: true,
        autoPostPurchases: true,
      }),
    ).toBeNull()
    expect(readAuditParams('orphanedGlEntries', { total: 1, entries: [{ voucherType: 'sale' }] })).toBeNull()
    expect(readAuditParams('accountBalanceConsistency', { driftCount: 1, driftRows: 'rows' })).toBeNull()
  })
})

describe('the dictionary of the audit checks', () => {
  it('has the same keys in both languages and writes them in Arabic', () => {
    const en = readNamespace('en', 'auditChecks.json')
    const ar = readNamespace('ar', 'auditChecks.json')

    expect(flatten(ar).map(([key]) => key).sort()).toEqual(flatten(en).map(([key]) => key).sort())

    for (const [key, text] of flatten(ar)) {
      expect({ key, arabic: /[\u0600-\u06FF]/.test(text) || key.startsWith('outcomes.') === false }).toEqual({
        key,
        arabic: /[\u0600-\u06FF]/.test(text) || key.startsWith('outcomes.') === false,
      })
      expect(text.trim().length).toBeGreaterThan(0)
    }
  })

  it('formats every Arabic plural of the namespace for every count', () => {
    const ar = readNamespace('ar', 'auditChecks.json')
    const plurals = flatten(ar).filter(([, text]) => /\{\w+, plural,/.test(text))

    expect(plurals.length).toBeGreaterThan(0)

    for (const [key, text] of plurals) {
      const variable = /\{(\w+), plural,/.exec(text)![1]
      for (const count of [0, 1, 2, 3, 11, 100]) {
        const values: Record<string, string | number> = { [variable]: count }
        for (const match of text.matchAll(/\{(\w+)[,}]/g)) {
          if (match[1] !== variable) values[match[1]] = 'x'
        }
        const out = new IntlMessageFormat(text, 'ar').format(values) as string
        expect({ key, count, ok: out.length > 0 && !/[{}]/.test(out) }).toEqual({ key, count, ok: true })
      }
    }
  })
})

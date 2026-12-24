/** @jest-environment node */
/**
 * Pure unit tests for the read-only PAYMENT-METHOD-DUPLICATES inventory and
 * audit report (T012 / FR-003, station 034).
 *
 * Importing directly verifies the module loads without throwing in Node
 * without a DB, while the static import-boundary test below prevents future
 * runtime imports of `@/lib/auth` or `@/lib/db*` (other than
 * `@/lib/db/schema`).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  auditPaymentMethodDuplicates,
  type PosProfilePaymentMethodInventoryRow,
} from '@/lib/pos/payment-method-duplicates-audit'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'
const PROFILE_A1 = 'aaaa0000-0000-4000-8000-000000000001'
const PROFILE_A2 = 'aaaa0000-0000-4000-8000-000000000002'
const ACCOUNT_1 = 'cccc0000-0000-4000-8000-000000000001'
const ACCOUNT_2 = 'cccc0000-0000-4000-8000-000000000002'

function makeRow(
  overrides: Partial<PosProfilePaymentMethodInventoryRow> &
    Pick<PosProfilePaymentMethodInventoryRow, 'id'>,
): PosProfilePaymentMethodInventoryRow {
  return {
    tenantId: TENANT_A,
    posProfileId: PROFILE_A1,
    paymentMethod: 'cash',
    isDefault: false,
    allowInReturns: true,
    sortOrder: 0,
    accountId: null,
    ...overrides,
  }
}

function deepFreezeRows(
  rows: readonly PosProfilePaymentMethodInventoryRow[],
): readonly PosProfilePaymentMethodInventoryRow[] {
  return Object.freeze(rows.map((row) => Object.freeze({ ...row })))
}

describe('auditPaymentMethodDuplicates', () => {
  it('returns an empty zeroed report for empty input', () => {
    const report = auditPaymentMethodDuplicates([])

    expect(report).toEqual({
      totalRowsScanned: 0,
      duplicateGroupCount: 0,
      duplicateRowCount: 0,
      conflictingGroupCount: 0,
      conflictCounts: {
        isDefault: 0,
        accountId: 0,
        allowInReturns: 0,
        sortOrder: 0,
      },
      groups: [],
    })
  })

  it('reports zero duplicates when every (tenantId, posProfileId, paymentMethod) key is unique', () => {
    const rows = deepFreezeRows([
      makeRow({ id: 'pm-1', paymentMethod: 'cash', isDefault: true, sortOrder: 1 }),
      makeRow({ id: 'pm-2', paymentMethod: 'card', isDefault: false, sortOrder: 2 }),
      makeRow({ id: 'pm-3', paymentMethod: 'bank_transfer', isDefault: false, sortOrder: 3 }),
    ])

    const report = auditPaymentMethodDuplicates(rows)

    expect(report).toEqual({
      totalRowsScanned: 3,
      duplicateGroupCount: 0,
      duplicateRowCount: 0,
      conflictingGroupCount: 0,
      conflictCounts: {
        isDefault: 0,
        accountId: 0,
        allowInReturns: 0,
        sortOrder: 0,
      },
      groups: [],
    })
  })

  it('detects and reports conflicts across all four fields while retaining every row verbatim', () => {
    const cashRow1 = makeRow({
      id: 'pm-cash-1',
      paymentMethod: 'cash',
      isDefault: false,
      accountId: null,
      allowInReturns: false,
      sortOrder: 10,
    })
    const cashRow2 = makeRow({
      id: 'pm-cash-2',
      paymentMethod: 'cash',
      isDefault: true,
      accountId: ACCOUNT_1,
      allowInReturns: true,
      sortOrder: 2,
    })
    const cardRow1 = makeRow({
      id: 'pm-card-1',
      paymentMethod: 'card',
      isDefault: false,
      accountId: ACCOUNT_2,
      allowInReturns: true,
      sortOrder: 3,
    })
    const cardRow2 = makeRow({
      id: 'pm-card-2',
      paymentMethod: 'card',
      isDefault: false,
      accountId: ACCOUNT_1,
      allowInReturns: true,
      sortOrder: 3,
    })
    const uniqueRow = makeRow({
      id: 'pm-knet-1',
      paymentMethod: 'knet',
      isDefault: false,
      accountId: ACCOUNT_1,
      allowInReturns: false,
      sortOrder: 4,
    })

    const report = auditPaymentMethodDuplicates(
      deepFreezeRows([cashRow1, cardRow1, uniqueRow, cashRow2, cardRow2]),
    )

    expect(report.totalRowsScanned).toBe(5)
    expect(report.duplicateGroupCount).toBe(2)
    expect(report.duplicateRowCount).toBe(4)
    expect(report.conflictingGroupCount).toBe(2)
    expect(report.conflictCounts).toEqual({
      isDefault: 1,
      accountId: 2,
      allowInReturns: 1,
      sortOrder: 1,
    })

    expect(report.groups).toHaveLength(2)

    // Groups sorted by (tenantId, posProfileId, paymentMethod): 'card' before 'cash'.
    const [cardGroup, cashGroup] = report.groups

    // UUID vs UUID conflict: non-null accountIds sorted ascending.
    expect(cardGroup).toEqual({
      tenantId: TENANT_A,
      posProfileId: PROFILE_A1,
      paymentMethod: 'card',
      rowCount: 2,
      conflicts: {
        isDefault: false,
        accountId: true,
        allowInReturns: false,
        sortOrder: false,
        hasAnyConflict: true,
      },
      distinctValues: {
        isDefault: [false],
        accountId: [ACCOUNT_1, ACCOUNT_2],
        allowInReturns: [true],
        sortOrder: [3],
      },
      rows: [cardRow1, cardRow2],
    })

    // All four fields conflict; null accountId sorts last; sortOrder sorts numerically (2 before 10).
    expect(cashGroup).toEqual({
      tenantId: TENANT_A,
      posProfileId: PROFILE_A1,
      paymentMethod: 'cash',
      rowCount: 2,
      conflicts: {
        isDefault: true,
        accountId: true,
        allowInReturns: true,
        sortOrder: true,
        hasAnyConflict: true,
      },
      distinctValues: {
        isDefault: [false, true],
        accountId: [ACCOUNT_1, null],
        allowInReturns: [false, true],
        sortOrder: [2, 10],
      },
      rows: [cashRow2, cashRow1],
    })
  })

  it('reports non-conflicting exact duplicates with zero conflict flags', () => {
    const row1 = makeRow({
      id: 'pm-exact-1',
      paymentMethod: 'card',
      isDefault: true,
      accountId: ACCOUNT_1,
      allowInReturns: false,
      sortOrder: 5,
    })
    const row2 = makeRow({
      id: 'pm-exact-2',
      paymentMethod: 'card',
      isDefault: true,
      accountId: ACCOUNT_1,
      allowInReturns: false,
      sortOrder: 5,
    })

    const report = auditPaymentMethodDuplicates(deepFreezeRows([row2, row1]))

    expect(report).toEqual({
      totalRowsScanned: 2,
      duplicateGroupCount: 1,
      duplicateRowCount: 2,
      conflictingGroupCount: 0,
      conflictCounts: {
        isDefault: 0,
        accountId: 0,
        allowInReturns: 0,
        sortOrder: 0,
      },
      groups: [
        {
          tenantId: TENANT_A,
          posProfileId: PROFILE_A1,
          paymentMethod: 'card',
          rowCount: 2,
          conflicts: {
            isDefault: false,
            accountId: false,
            allowInReturns: false,
            sortOrder: false,
            hasAnyConflict: false,
          },
          distinctValues: {
            isDefault: [true],
            accountId: [ACCOUNT_1],
            allowInReturns: [false],
            sortOrder: [5],
          },
          rows: [row1, row2],
        },
      ],
    })
  })

  it('never merges rows across different tenants or different POS profiles', () => {
    const rows = deepFreezeRows([
      makeRow({ id: 'pm-1', tenantId: TENANT_A, posProfileId: PROFILE_A1, paymentMethod: 'cash' }),
      makeRow({ id: 'pm-2', tenantId: TENANT_B, posProfileId: PROFILE_A1, paymentMethod: 'cash' }),
      makeRow({ id: 'pm-3', tenantId: TENANT_A, posProfileId: PROFILE_A2, paymentMethod: 'cash' }),
    ])

    const report = auditPaymentMethodDuplicates(rows)

    expect(report.totalRowsScanned).toBe(3)
    expect(report.duplicateGroupCount).toBe(0)
    expect(report.duplicateRowCount).toBe(0)
    expect(report.conflictingGroupCount).toBe(0)
    expect(report.groups).toEqual([])
  })

  it('avoids key collisions when identifiers contain delimiter characters (:, |, ,)', () => {
    const rows = deepFreezeRows([
      makeRow({ id: 'pm-pipe-1', tenantId: 'a|b', posProfileId: 'c', paymentMethod: 'cash' }),
      makeRow({ id: 'pm-pipe-2', tenantId: 'a', posProfileId: 'b|c', paymentMethod: 'cash' }),
      makeRow({ id: 'pm-colon-1', tenantId: 'a:b', posProfileId: 'c,d', paymentMethod: 'e' }),
      makeRow({ id: 'pm-colon-2', tenantId: 'a', posProfileId: 'b:c,d', paymentMethod: 'e' }),
      makeRow({ id: 'pm-method-1', tenantId: 't', posProfileId: 'p|cash', paymentMethod: 'card' }),
      makeRow({ id: 'pm-method-2', tenantId: 't', posProfileId: 'p', paymentMethod: 'cash|card' }),
    ])

    const report = auditPaymentMethodDuplicates(rows)

    expect(report.totalRowsScanned).toBe(6)
    expect(report.duplicateGroupCount).toBe(0)
    expect(report.duplicateRowCount).toBe(0)
    expect(report.groups).toEqual([])
  })

  it('sorts groups by (tenantId, posProfileId, paymentMethod) and rows by (sortOrder, id) deterministically', () => {
    const rowA1CashLate = makeRow({
      id: 'z-id',
      tenantId: TENANT_A,
      posProfileId: PROFILE_A1,
      paymentMethod: 'cash',
      sortOrder: 2,
      isDefault: true,
    })
    const rowA1CashEarlyB = makeRow({
      id: 'b-id',
      tenantId: TENANT_A,
      posProfileId: PROFILE_A1,
      paymentMethod: 'cash',
      sortOrder: 1,
      isDefault: false,
    })
    const rowA1CashEarlyA = makeRow({
      id: 'a-id',
      tenantId: TENANT_A,
      posProfileId: PROFILE_A1,
      paymentMethod: 'cash',
      sortOrder: 1,
      isDefault: false,
    })
    const rowA1Card1 = makeRow({
      id: 'card-1',
      tenantId: TENANT_A,
      posProfileId: PROFILE_A1,
      paymentMethod: 'card',
      sortOrder: 0,
    })
    const rowA1Card2 = makeRow({
      id: 'card-2',
      tenantId: TENANT_A,
      posProfileId: PROFILE_A1,
      paymentMethod: 'card',
      sortOrder: 0,
    })
    const rowA2Cash1 = makeRow({
      id: 'a2-1',
      tenantId: TENANT_A,
      posProfileId: PROFILE_A2,
      paymentMethod: 'cash',
      sortOrder: 0,
    })
    const rowA2Cash2 = makeRow({
      id: 'a2-2',
      tenantId: TENANT_A,
      posProfileId: PROFILE_A2,
      paymentMethod: 'cash',
      sortOrder: 0,
    })
    const rowB1Cash1 = makeRow({
      id: 'b1-1',
      tenantId: TENANT_B,
      posProfileId: PROFILE_A1,
      paymentMethod: 'cash',
      sortOrder: 0,
    })
    const rowB1Cash2 = makeRow({
      id: 'b1-2',
      tenantId: TENANT_B,
      posProfileId: PROFILE_A1,
      paymentMethod: 'cash',
      sortOrder: 0,
    })

    const firstOrder = deepFreezeRows([
      rowB1Cash2,
      rowA1CashLate,
      rowA2Cash2,
      rowA1Card2,
      rowA1CashEarlyB,
      rowB1Cash1,
      rowA1CashEarlyA,
      rowA2Cash1,
      rowA1Card1,
    ])
    const reversedOrder = deepFreezeRows([...firstOrder].reverse())

    const report1 = auditPaymentMethodDuplicates(firstOrder)
    const report2 = auditPaymentMethodDuplicates(reversedOrder)

    expect(report1).toEqual(report2)
    expect(
      report1.groups.map((group) => [group.tenantId, group.posProfileId, group.paymentMethod]),
    ).toEqual([
      [TENANT_A, PROFILE_A1, 'card'],
      [TENANT_A, PROFILE_A1, 'cash'],
      [TENANT_A, PROFILE_A2, 'cash'],
      [TENANT_B, PROFILE_A1, 'cash'],
    ])
    expect(report1.groups[1].rows.map((row) => [row.sortOrder, row.id])).toEqual([
      [1, 'a-id'],
      [1, 'b-id'],
      [2, 'z-id'],
    ])
  })

  it('never mutates frozen inputs and returns fresh row copies', () => {
    const inputRow1 = Object.freeze(
      makeRow({
        id: 'pm-imm-1',
        paymentMethod: 'cash',
        isDefault: false,
        accountId: ACCOUNT_1,
        allowInReturns: false,
        sortOrder: 1,
      }),
    )
    const inputRow2 = Object.freeze(
      makeRow({
        id: 'pm-imm-2',
        paymentMethod: 'cash',
        isDefault: true,
        accountId: null,
        allowInReturns: true,
        sortOrder: 2,
      }),
    )
    const inputRows = Object.freeze([inputRow1, inputRow2])
    const snapshotBefore = JSON.stringify(inputRows)

    const report = auditPaymentMethodDuplicates(inputRows)

    expect(JSON.stringify(inputRows)).toBe(snapshotBefore)
    expect(report.groups).toHaveLength(1)
    expect(report.groups[0].rows).not.toBe(inputRows)
    expect(report.groups[0].rows[0]).toEqual(inputRow1)
    expect(report.groups[0].rows[1]).toEqual(inputRow2)
    expect(report.groups[0].rows[0]).not.toBe(inputRow1)
    expect(report.groups[0].rows[1]).not.toBe(inputRow2)
  })

  it('keeps zero runtime imports from @/lib/auth or @/lib/db* except @/lib/db/schema', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/lib/pos/payment-method-duplicates-audit.ts'),
      'utf8',
    )

    const isForbiddenRuntimeTarget = (specifier: string) =>
      specifier === '@/lib/auth' ||
      specifier.startsWith('@/lib/auth/') ||
      ((specifier === '@/lib/db' || specifier.startsWith('@/lib/db/')) &&
        specifier !== '@/lib/db/schema')

    const runtimeImportTargets = Array.from(
      source.matchAll(/^import\s+(?!type\b).*?from\s+['"]([^'"]+)['"]/gm),
      (match) => match[1],
    )
    const requireTargets = Array.from(
      source.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
      (match) => match[1],
    )

    expect(runtimeImportTargets.filter(isForbiddenRuntimeTarget)).toEqual([])
    expect(requireTargets.filter(isForbiddenRuntimeTarget)).toEqual([])
    expect(source).toMatch(/^import type \{ TenantDb \} from '@\/lib\/db'\r?$/m)
  })
})

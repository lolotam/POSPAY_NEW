/** @jest-environment node */

/**
 * The shared validator of spec 007, without a database: normalization,
 * deduplication, distinct parent requirements, empty sets, mixed sets, the
 * identity of the dedicated error and the propagation of unrelated failures.
 */

import { getTableName } from 'drizzle-orm'
import { setRequestScope, COMPANY_SCOPE, type BranchScope } from '@/lib/branches/scope'
import {
  assertReferencesAvailable,
  ReferenceUnavailableError,
  type ReferenceDb,
  type TenantReference,
} from '@/lib/validation/tenant-references'
import { IDS } from '@/lib/db/test-support/tenant-reference-fixtures'

const TENANT = IDS.tenantA

interface StubCall {
  table: string
}

/**
 * A transaction look-alike that answers with the rows the test declares, and
 * records the tables it was asked for.
 */
function stubTx(rows: Record<string, unknown[]>, options: { failWith?: Error } = {}) {
  const calls: StubCall[] = []
  const tx = {
    select: () => {
      let table = ''
      const builder: Record<string, unknown> = {}
      const answer = () => {
        if (options.failWith) return Promise.reject(options.failWith)
        return Promise.resolve(rows[table] ?? [])
      }
      builder.from = (value: unknown) => {
        table = getTableName(value as never)
        calls.push({ table })
        return builder
      }
      builder.where = () => builder
      builder.orderBy = () => builder
      builder.innerJoin = () => builder
      builder.leftJoin = () => builder
      builder.for = () => answer()
      builder.then = (resolve: (value: unknown[]) => unknown, reject?: (reason: unknown) => unknown) =>
        answer().then(resolve, reject)
      return builder
    },
  }
  return { tx: tx as unknown as ReferenceDb, calls }
}

function sessionWith(scope: BranchScope) {
  const session = { user: { id: IDS.ownerA, tenantId: TENANT } }
  setRequestScope(session, scope)
  return session
}

describe('assertReferencesAvailable (unit)', () => {
  it('resolves an empty set without an availability query', async () => {
    const { tx, calls } = stubTx({})
    await expect(assertReferencesAvailable(tx, sessionWith(COMPANY_SCOPE), [])).resolves.toBeUndefined()
    expect(calls).toHaveLength(0)
  })

  it('normalizes and deduplicates the identifiers of one physical lookup', async () => {
    const { tx, calls } = stubTx({ customers: [{ id: IDS.customerA }] })
    const refs: TenantReference[] = [
      { kind: 'customer', id: IDS.customerA.toUpperCase() },
      { kind: 'customer', id: ` ${IDS.customerA} ` },
      { kind: 'customer', id: IDS.customerA },
    ]
    await expect(assertReferencesAvailable(tx, sessionWith(COMPANY_SCOPE), refs)).resolves.toBeUndefined()
    expect(calls).toHaveLength(1)
    expect(calls[0].table).toBe('customers')
  })

  it('keeps both requirements when one child is asked under two parents', async () => {
    const { tx } = stubTx({
      work_order_parts: [{ id: IDS.estimateLineA, workOrderId: IDS.workOrderA1 }],
    })
    const refs: TenantReference[] = [
      { kind: 'workOrderPart', id: IDS.estimateLineA, workOrderId: IDS.workOrderA1 },
      { kind: 'workOrderPart', id: IDS.estimateLineA, workOrderId: IDS.workOrderA2 },
    ]
    await expect(assertReferencesAvailable(tx, sessionWith(COMPANY_SCOPE), refs)).rejects.toBeInstanceOf(
      ReferenceUnavailableError,
    )
  })

  it('accepts a child that belongs to the required parent', async () => {
    // The parent is locked in its own tenant-filtered statement and decides
    // the scope of the child, so the fixture declares it like the database
    // would answer it.
    const { tx, calls } = stubTx({
      work_order_parts: [{ id: IDS.estimateLineA, workOrderId: IDS.workOrderA1 }],
      work_orders: [{ id: IDS.workOrderA1, branchId: null }],
    })
    const refs: TenantReference[] = [
      { kind: 'workOrderPart', id: IDS.estimateLineA, workOrderId: IDS.workOrderA1 },
    ]
    await expect(assertReferencesAvailable(tx, sessionWith(COMPANY_SCOPE), refs)).resolves.toBeUndefined()
    expect(calls.map((call) => call.table).sort()).toEqual(['work_order_parts', 'work_orders'])
  })

  it('refuses a mixed set whose last reference is unavailable', async () => {
    const { tx } = stubTx({
      customers: [{ id: IDS.customerA }],
      items: [],
    })
    const refs: TenantReference[] = [
      { kind: 'customer', id: IDS.customerA },
      { kind: 'item', id: IDS.itemB },
    ]
    await expect(assertReferencesAvailable(tx, sessionWith(COMPANY_SCOPE), refs)).rejects.toBeInstanceOf(
      ReferenceUnavailableError,
    )
  })

  it('refuses an identifier that is not a uuid without asking the database', async () => {
    const { tx, calls } = stubTx({})
    await expect(
      assertReferencesAvailable(tx, sessionWith(COMPANY_SCOPE), [{ kind: 'customer', id: 'not-a-uuid' }]),
    ).rejects.toBeInstanceOf(ReferenceUnavailableError)
    expect(calls).toHaveLength(0)
  })

  it('refuses without disclosing the submitted identifier', async () => {
    const { tx } = stubTx({ customers: [] })
    const error = await assertReferencesAvailable(tx, sessionWith(COMPANY_SCOPE), [
      { kind: 'customer', id: IDS.customerB },
    ]).catch((thrown: unknown) => thrown)

    expect(error).toBeInstanceOf(ReferenceUnavailableError)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).not.toContain(IDS.customerB)
    expect((error as Error).name).toBe('ReferenceUnavailableError')
  })

  it('does not convert an unrelated database failure into a reference refusal', async () => {
    const failure = new Error('connection terminated unexpectedly')
    const { tx } = stubTx({}, { failWith: failure })
    const error = await assertReferencesAvailable(tx, sessionWith(COMPANY_SCOPE), [
      { kind: 'customer', id: IDS.customerA },
    ]).catch((thrown: unknown) => thrown)

    expect(error).toBe(failure)
    expect(error).not.toBeInstanceOf(ReferenceUnavailableError)
  })

  it('fails closed when the request never loaded a scope', async () => {
    const { tx } = stubTx({ customers: [{ id: IDS.customerA }] })
    const session = { user: { id: IDS.ownerA, tenantId: TENANT } }
    await expect(
      assertReferencesAvailable(tx, session, [{ kind: 'customer', id: IDS.customerA }]),
    ).rejects.toThrow(/scope/i)
  })

  it('queries one table per participating kind, whatever the number of references', async () => {
    const { tx, calls } = stubTx({
      customers: [{ id: IDS.customerA }],
      items: [{ id: IDS.itemA }],
      service_types: [{ id: IDS.serviceTypeA }],
    })
    const refs: TenantReference[] = [
      { kind: 'customer', id: IDS.customerA },
      { kind: 'item', id: IDS.itemA },
      { kind: 'item', id: IDS.itemA },
      { kind: 'serviceType', id: IDS.serviceTypeA },
      { kind: 'serviceType', id: IDS.serviceTypeA },
    ]
    await expect(assertReferencesAvailable(tx, sessionWith(COMPANY_SCOPE), refs)).resolves.toBeUndefined()
    expect(calls.map((call) => call.table).sort()).toEqual(['customers', 'items', 'service_types'])
  })
})

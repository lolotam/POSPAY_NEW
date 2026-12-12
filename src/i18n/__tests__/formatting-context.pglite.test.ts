/** @jest-environment node */

/**
 * Station 2.7 (2.7a, T012) — the formatting context of a real tenant.
 *
 * Two tenants with different preferences, permitted and forbidden branch ids,
 * invalid document and event zones, branch and tenant zone candidates, null
 * inheritance and the unauthorized foreign-tenant lookups. The settings are
 * read through the production loaders with explicit tenant predicates, and
 * the statements of the database are counted for one row and for a hundred
 * rows.
 */
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool>

/** The statements the application sent to the database. */
let statements = 0

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

import { and, eq } from 'drizzle-orm'
import { branches } from '@/lib/db/schema'
import { __resetAppRoleCheckForTests, withTenant } from '@/lib/db/tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'
import {
  loadCompanyMembership,
  loadCompanyTenant,
} from '@/lib/company/screen-context'
import { createFormatting, resolveTimeZone, type FormattingContext } from '../formatting'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '11111111-1111-4111-8111-111111111112'

const ACT_A = '33333333-3333-4333-8333-333333333331'
const ACT_B = '33333333-3333-4333-8333-333333333332'

/** The permitted branch of the first tenant, with its own zone. */
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
/** The branch of the first tenant without a zone. */
const BRANCH_A_NULL = '44444444-4444-4444-8444-444444444442'
/** The branch of the first tenant with a zone the runtime does not know. */
const BRANCH_A_INVALID = '44444444-4444-4444-8444-444444444443'
/** The branch of the second tenant. */
const BRANCH_B = '44444444-4444-4444-8444-444444444444'

/** The owner of the first tenant. */
const USER_A = '55555555-5555-4555-8555-555555555551'
/** The owner of the second tenant. */
const USER_B = '55555555-5555-4555-8555-555555555552'

interface Settings {
  dateFormat: string
  timeFormat: string
  timeZone: string
  currency: string
}

const originalAppRole = process.env.DATABASE_APP_ROLE

describe('Station 2.7: the formatting context of a tenant (PGlite)', () => {

  beforeAll(async () => {
    pglite = await createMigratedPglite()

    // The pool of the application, over the same session, counting the
    // statements that reach the database.
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async connect() {
        const client = await basePool.connect()
        return {
          async query(
            queryOrText: string | { text: string; values?: unknown[] },
            values?: unknown[],
          ) {
            statements += 1
            return client.query(queryOrText, values)
          },
          release: () => client.release(),
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type, date_format, time_format, timezone, currency)
       VALUES ($1, 'Tenant A', 'tenant-a', 'a@example.com', 'retail', 'DD/MM/YYYY', '24h', 'Asia/Kuwait', 'KWD'),
              ($2, 'Tenant B', 'tenant-b', 'b@example.com', 'retail', 'MM/DD/YYYY', '12h', 'UTC', 'KWD')`,
      [TENANT_A, TENANT_B],
    )

    await pglite.query(
      `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active)
       VALUES ($1, $3, 'Retail A', 'retail', true, true),
              ($2, $4, 'Retail B', 'retail', true, true)`,
      [ACT_A, ACT_B, TENANT_A, TENANT_B],
    )

    await pglite.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, code, timezone, is_default, is_active)
       VALUES ($1, $5, $7, 'Branch A', 'BR-A', 'Asia/Dubai', true, true),
              ($2, $5, $7, 'Branch A null', 'BR-A-N', NULL, false, true),
              ($3, $5, $7, 'Branch A invalid', 'BR-A-I', 'Not/AZone', false, true),
              ($4, $6, $8, 'Branch B', 'BR-B', 'America/New_York', true, true)`,
      [
        BRANCH_A,
        BRANCH_A_NULL,
        BRANCH_A_INVALID,
        BRANCH_B,
        TENANT_A,
        TENANT_B,
        ACT_A,
        ACT_B,
      ],
    )

    await pglite.query(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, is_active)
       VALUES ($1, $3, 'owner-a@example.com', 'hash', 'Owner A', 'owner', true),
              ($2, $4, 'owner-b@example.com', 'hash', 'Owner B', 'owner', true)`,
      [USER_A, USER_B, TENANT_A, TENANT_B],
    )
  }, 240_000)

  /** The settings of the tenant, read with an explicit tenant predicate. */
  async function readTenantSettings(tenantId: string): Promise<Settings> {
    const tenant = await loadCompanyTenant({ tenantId, slug: tenantId === TENANT_A ? 'tenant-a' : 'tenant-b' })
    if (!tenant) throw new Error(`the tenant ${tenantId} does not exist`)

    return {
      dateFormat: tenant.dateFormat,
      timeFormat: tenant.timeFormat,
      timeZone: tenant.timezone,
      currency: tenant.currency,
    }
  }

  /** The zone of one branch, read inside the tenant context of its owner. */
  async function readBranchTimeZone(
    tenantId: string,
    branchId: string,
  ): Promise<string | null | undefined> {
    const rows = await withTenant(systemTenant(tenantId, 'station 2.7 reads the branch zone'), (tdb) =>
      tdb
        .select({ timeZone: branches.timezone })
        .from(branches)
        .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId))),
    )

    return rows[0]?.timeZone
  }

  it('reads the settings of the tenant it belongs to', async () => {
    const first = await readTenantSettings(TENANT_A)
    const second = await readTenantSettings(TENANT_B)

    expect(first).toEqual({
      dateFormat: 'DD/MM/YYYY',
      timeFormat: '24h',
      timeZone: 'Asia/Kuwait',
      currency: 'KWD',
    })
    expect(second.dateFormat).toBe('MM/DD/YYYY')
    expect(second.timeFormat).toBe('12h')
    expect(second.timeZone).toBe('UTC')
  })

  it('reads the zone of a branch of the same tenant', async () => {
    await expect(readBranchTimeZone(TENANT_A, BRANCH_A)).resolves.toBe('Asia/Dubai')
  })

  it('never shows the branch of another tenant', async () => {
    await expect(readBranchTimeZone(TENANT_A, BRANCH_B)).resolves.toBeUndefined()
    await expect(readBranchTimeZone(TENANT_B, BRANCH_A)).resolves.toBeUndefined()
  })

  it('reads a branch without a zone and a branch with an unknown zone', async () => {
    await expect(readBranchTimeZone(TENANT_A, BRANCH_A_NULL)).resolves.toBeNull()
    await expect(readBranchTimeZone(TENANT_A, BRANCH_A_INVALID)).resolves.toBe('Not/AZone')
  })

  it('takes the branch zone, the tenant zone and then Kuwait', async () => {
    const settings = await readTenantSettings(TENANT_A)
    const branchZone = await readBranchTimeZone(TENANT_A, BRANCH_A)

    expect(
      resolveTimeZone({
        documentTimeZone: 'Not/AZone',
        branchTimeZone: branchZone ?? null,
        tenantTimeZone: settings.timeZone,
      }),
    ).toBe('Asia/Dubai')

    expect(
      resolveTimeZone({
        documentTimeZone: 'Not/AZone',
        branchTimeZone: await readBranchTimeZone(TENANT_A, BRANCH_A_INVALID),
        tenantTimeZone: settings.timeZone,
      }),
    ).toBe('Asia/Kuwait')

    expect(
      resolveTimeZone({
        documentTimeZone: 'Not/AZone',
        branchTimeZone: null,
        tenantTimeZone: 'Nowhere/Special',
      }),
    ).toBe('Asia/Kuwait')
  })

  it('uses the tenant zone for a report that spans the branches', async () => {
    const settings = await readTenantSettings(TENANT_A)

    expect(
      resolveTimeZone({
        documentTimeZone: 'Europe/Paris',
        branchTimeZone: 'America/New_York',
        tenantTimeZone: settings.timeZone,
        aggregate: true,
      }),
    ).toBe('Asia/Kuwait')
  })

  it('reads the settings once for one row and once for a hundred rows', async () => {
    const loadSettings = async (): Promise<Settings> => {
      const settings = await readTenantSettings(TENANT_A)
      const branchZone = await readBranchTimeZone(TENANT_A, BRANCH_A)
      return {
        ...settings,
        timeZone: resolveTimeZone({
          branchTimeZone: branchZone ?? null,
          tenantTimeZone: settings.timeZone,
        }),
      }
    }

    const contextOf = (settings: Settings): FormattingContext => ({
      locale: 'en',
      channel: 'screen',
      dateFormat: settings.dateFormat as FormattingContext['dateFormat'],
      timeFormat: settings.timeFormat as FormattingContext['timeFormat'],
      timeZone: settings.timeZone,
      currency: settings.currency,
      referenceTime: new Date('2026-01-02T09:00:00Z'),
    })

    statements = 0
    const oneSettings = await loadSettings()
    const one = createFormatting(contextOf(oneSettings))
    const oneOutput = Array.from({ length: 1 }, () => one.formatDateTime('2026-01-01T21:05:00Z'))
    const oneStatements = statements

    statements = 0
    const manySettings = await loadSettings()
    const many = createFormatting(contextOf(manySettings))
    const manyOutput = Array.from({ length: 100 }, () => many.formatDateTime('2026-01-01T21:05:00Z'))
    const manyStatements = statements

    expect(manyStatements).toBe(oneStatements)
    // The zone of the branch wins over the zone of the tenant: 21:05Z is
    // 01:05 in Dubai.
    expect(oneOutput[0]).toBe('02/01/2026 01:05')
    expect(manyOutput[0]).toBe(oneOutput[0])
    expect(manyOutput).toHaveLength(100)
  })
})

describe('Station 2.7: the screen context of a company (PGlite)', () => {
  it('reads the tenant of the session and not the tenant of the slug alone', async () => {
    const tenant = await loadCompanyTenant({ tenantId: TENANT_A, slug: 'tenant-a' })

    expect(tenant?.id).toBe(TENANT_A)
    expect(tenant?.slug).toBe('tenant-a')
  })

  it('never shows the tenant of another slug', async () => {
    await expect(loadCompanyTenant({ tenantId: TENANT_A, slug: 'tenant-b' })).resolves.toBeNull()
    await expect(loadCompanyTenant({ tenantId: TENANT_B, slug: 'tenant-a' })).resolves.toBeNull()
  })

  it('reads the membership of the session inside the tenant of the session', async () => {
    const member = await loadCompanyMembership({ tenantId: TENANT_A, userId: USER_A })
    expect(member?.role).toBe('owner')

    const other = await loadCompanyMembership({ tenantId: TENANT_B, userId: USER_B })
    expect(other?.role).toBe('owner')
  })

  it('never shows the membership of another tenant', async () => {
    await expect(loadCompanyMembership({ tenantId: TENANT_A, userId: USER_B })).resolves.toBeNull()
    await expect(loadCompanyMembership({ tenantId: TENANT_B, userId: USER_A })).resolves.toBeNull()
  })

  it('hands the date and the clock over as they are stored', async () => {
    const tenant = await loadCompanyTenant({ tenantId: TENANT_A, slug: 'tenant-a' })

    expect(tenant?.dateFormat).toBe('DD/MM/YYYY')
    expect(tenant?.timeFormat).toBe('24h')
  })

  it('sends the same number of statements for one row and for a hundred rows', async () => {
    const contextOf = (tenant: {
      dateFormat: string
      timeFormat: string
      timezone: string
      currency: string
    }): FormattingContext => ({
      locale: 'en',
      channel: 'screen',
      dateFormat: tenant.dateFormat as FormattingContext['dateFormat'],
      timeFormat: tenant.timeFormat as FormattingContext['timeFormat'],
      timeZone: tenant.timezone,
      currency: tenant.currency,
      referenceTime: new Date('2026-01-02T09:00:00Z'),
    })

    // The layout reads the settings once, and the rows of the list are
    // written with them.
    statements = 0
    const oneTenant = await loadCompanyTenant({ tenantId: TENANT_A, slug: 'tenant-a' })
    const one = createFormatting(contextOf(oneTenant!))
    Array.from({ length: 1 }, () => one.formatDateTime('2026-01-01T21:05:00Z'))
    const oneStatements = statements

    statements = 0
    const manyTenant = await loadCompanyTenant({ tenantId: TENANT_A, slug: 'tenant-a' })
    const many = createFormatting(contextOf(manyTenant!))
    Array.from({ length: 100 }, () => many.formatDateTime('2026-01-01T21:05:00Z'))
    const manyStatements = statements

    expect(manyStatements).toBe(oneStatements)
  })
})

afterAll(async () => {
  if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = originalAppRole
  __resetAppRoleCheckForTests()
  if (pglite) await pglite.close()
})

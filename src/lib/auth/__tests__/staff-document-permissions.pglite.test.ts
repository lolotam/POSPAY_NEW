/** @jest-environment node */

/**
 * Station 4.13, T005: the permission of the staff file.
 *
 * The suite reads the permission of the station FRESH, from the rows of the
 * company, inside the transaction of the request:
 *
 *   - the defaults of the system (the owner and the manager of the staff);
 *   - the permissions that do NOT grant the station, whatever they are;
 *   - the explicit rows of a company (the built-in roles and the custom
 *     roles), and the precedence of the levels;
 *   - the module that carries the permission;
 *   - the actor, the membership and the ambiguity of the account;
 *   - the company scope and the availability of the station.
 *
 * The eight refusals of the fresh read are answered by the table of the
 * contract, and the table is asserted for every one of them.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

const TENANT_A = '11111111-1111-4111-8111-111111114616'
const TENANT_B = '22222222-2222-4222-8222-222222224616'
const ACCOUNT_OWNER = '33333333-3333-4333-8333-333333334616'
const ACCOUNT_HR = '33333333-3333-4333-8333-333333334617'
const ACCOUNT_MANAGER = '33333333-3333-4333-8333-333333334618'
const ACCOUNT_FILES = '33333333-3333-4333-8333-333333334619'
const ACCOUNT_SCOPED = '33333333-3333-4333-8333-33333333461a'
const ACCOUNT_CUSTOM = '33333333-3333-4333-8333-33333333461b'
const ACCOUNT_AMBIG = '33333333-3333-4333-8333-33333333461c'
const ACCOUNT_INACTIVE = '33333333-3333-4333-8333-33333333461d'
const ACCOUNT_NONE = '33333333-3333-4333-8333-33333333461e'
const OWNER_A = '44444444-4444-4444-8444-444444444616'
const HR_A = '55555555-5555-4555-8555-555555555616'
const MANAGER_A = '66666666-6666-4666-8666-666666666616'
const FILES_A = '77777777-7777-4777-8777-777777777616'
const SCOPED_HR_A = '88888888-8888-4888-8888-888888888616'
const CUSTOM_A = '99999999-9999-4999-8999-999999999616'
const SECOND_ROW_A = '12121212-1212-4121-8121-121212121216'
const AMBIG_B = '12121212-1212-4121-8121-121212121217'
const INACTIVE_A = '13131313-1313-4131-8131-131313131316'
const NO_MEMBER_A = '14141414-1414-4141-8141-141414141416'
const CUSTOM_ROLE_A = '15151515-1515-4151-8151-151515151516'

let pglite: PGliteType

async function exec(text: string): Promise<void> {
  await pglite.exec(text)
}

/**
 * One transaction of the application role, with the company in the context of
 * the transaction. The fresh read needs a real transaction: it opens a
 * savepoint of its own, and a savepoint needs a transaction.
 */
async function inTenantTransaction<T>(
  tenantId: string | null,
  callback: (tx: TenantDb) => Promise<T>,
): Promise<T> {
  return pglite.transaction(async (pgTx) => {
    await pgTx.exec('SET LOCAL ROLE app_user')
    await pgTx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId ?? ''])
    await pgTx.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])

    const client = {
      async query(
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
        const result = await pgTx.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined,
        )
        return {
          rows: result.rows,
          rowCount: result.affectedRows ?? result.rows.length,
          fields: result.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const tx = drizzle({ query: client.query.bind(client), release: () => {} } as never, { schema })
    return callback(tx as unknown as TenantDb)
  })
}

import { ROLE_PERMISSIONS } from '@/lib/auth/roles'
import {
  authorizeStaffDocuments,
  guardStaffDocumentsRequest,
  staffDocumentRefusalFor,
} from '@/lib/staff-documents/access'
import { loadBranchScope, requireCompanyScreen } from '@/lib/branches/scope'
import { BranchScopeError } from '@/lib/branches/errors'

describe('the permission of the staff file (station 4.13)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')) as {
      entries: Array<{ tag: string }>
    }
    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
        await pglite.exec(piece)
      }
    }

    await exec(
      `INSERT INTO public.tenants (id, name, slug, email, business_type, currency)
       VALUES ('${TENANT_A}', 'Salon A', 'salon-a-4616', 'a@salon4616.test', 'salon', 'KWD'),
              ('${TENANT_B}', 'Salon B', 'salon-b-4616', 'b@salon4616.test', 'salon', 'KWD')`,
    )
    await exec(
      `INSERT INTO public.accounts (id, email, password_hash, full_name)
       VALUES ('${ACCOUNT_OWNER}', 'owner-a@salon4616.test', 'h', 'Owner A'),
              ('${ACCOUNT_HR}', 'hr-a@salon4616.test', 'h', 'HR A'),
              ('${ACCOUNT_MANAGER}', 'manager-a@salon4616.test', 'h', 'Manager A'),
              ('${ACCOUNT_FILES}', 'files-a@salon4616.test', 'h', 'Files A'),
              ('${ACCOUNT_SCOPED}', 'scoped-a@salon4616.test', 'h', 'Scoped A'),
              ('${ACCOUNT_CUSTOM}', 'custom-a@salon4616.test', 'h', 'Custom A'),
              ('${ACCOUNT_AMBIG}', 'ambig-a@salon4616.test', 'h', 'Ambig A'),
              ('${ACCOUNT_INACTIVE}', 'gone-a@salon4616.test', 'h', 'Gone A'),
              ('${ACCOUNT_NONE}', 'nomember-a@salon4616.test', 'h', 'No member A')`,
    )
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ('${OWNER_A}', '${TENANT_A}', '${ACCOUNT_OWNER}', 'owner@salon4616.test', 'h', 'Owner', 'owner', 'company', true),
              ('${HR_A}', '${TENANT_A}', '${ACCOUNT_HR}', 'hr@salon4616.test', 'h', 'HR', 'hr_manager', 'company', true),
              ('${MANAGER_A}', '${TENANT_A}', '${ACCOUNT_MANAGER}', 'manager@salon4616.test', 'h', 'Manager', 'manager', 'company', true),
              ('${FILES_A}', '${TENANT_A}', '${ACCOUNT_FILES}', 'files@salon4616.test', 'h', 'Files', 'manager', 'company', true),
              ('${SCOPED_HR_A}', '${TENANT_A}', '${ACCOUNT_SCOPED}', 'scoped@salon4616.test', 'h', 'Scoped', 'hr_manager', 'scoped', true),
              ('${CUSTOM_A}', '${TENANT_A}', '${ACCOUNT_CUSTOM}', 'custom@salon4616.test', 'h', 'Custom', 'cashier', 'company', true),
              ('${SECOND_ROW_A}', '${TENANT_A}', '${ACCOUNT_AMBIG}', 'second@salon4616.test', 'h', 'Second', 'cashier', 'company', true),
              ('${AMBIG_B}', '${TENANT_A}', '${ACCOUNT_AMBIG}', 'ambig-b@salon4616.test', 'h', 'Ambig B', 'cashier', 'company', true),
              ('${INACTIVE_A}', '${TENANT_A}', '${ACCOUNT_INACTIVE}', 'gone@salon4616.test', 'h', 'Gone', 'hr_manager', 'company', false),
              ('${NO_MEMBER_A}', '${TENANT_A}', '${ACCOUNT_NONE}', 'nomember@salon4616.test', 'h', 'No member', 'hr_manager', 'company', true)`,
    )
    await exec(
      `INSERT INTO public.account_tenants (id, tenant_id, account_id, role, is_owner, is_active)
       VALUES (gen_random_uuid(), '${TENANT_A}', '${ACCOUNT_OWNER}', 'owner', true, true),
              (gen_random_uuid(), '${TENANT_A}', '${ACCOUNT_HR}', 'hr_manager', false, true),
              (gen_random_uuid(), '${TENANT_A}', '${ACCOUNT_MANAGER}', 'manager', false, true),
              (gen_random_uuid(), '${TENANT_A}', '${ACCOUNT_FILES}', 'manager', false, true),
              (gen_random_uuid(), '${TENANT_A}', '${ACCOUNT_SCOPED}', 'hr_manager', false, true),
              (gen_random_uuid(), '${TENANT_A}', '${ACCOUNT_CUSTOM}', 'cashier', false, true),
              (gen_random_uuid(), '${TENANT_A}', '${ACCOUNT_AMBIG}', 'cashier', false, true),
              (gen_random_uuid(), '${TENANT_A}', '${ACCOUNT_INACTIVE}', 'hr_manager', false, true)`,
    )

    // The database creates the membership of the account of a member of the
    // staff. The membership of the last account is removed, so the suite can
    // read the refusal of a company that carries no membership at all.
    await exec(
      `DELETE FROM public.account_tenants WHERE tenant_id = '${TENANT_A}' AND account_id = '${ACCOUNT_NONE}'`,
    )
  }, 300_000)

  it('grants the permission by default to the owner and to the manager of the staff only', () => {
    expect(ROLE_PERMISSIONS.manageStaffDocuments).toEqual(['owner', 'hr_manager'])
  })

  it('grants the permission to the owner and to the manager of the staff of the company', async () => {
    const owner = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, { tenantId: TENANT_A, userId: OWNER_A, accountId: ACCOUNT_OWNER }),
    )
    const hr = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, { tenantId: TENANT_A, userId: HR_A, accountId: ACCOUNT_HR }),
    )
    expect(owner.kind).toBe('granted')
    expect(hr.kind).toBe('granted')
  })

  it('refuses a person whose role does not hold the permission', async () => {
    const manager = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, { tenantId: TENANT_A, userId: MANAGER_A, accountId: ACCOUNT_MANAGER }),
    )
    expect(manager).toEqual({ kind: 'refused', status: 403, code: 'PERMISSION_NOT_HELD' })
  })

  it('refuses a person who only holds the permissions of the general files', async () => {
    await exec(
      `INSERT INTO public.role_permission_overrides (id, tenant_id, role, permission_key, is_granted)
       VALUES (gen_random_uuid(), '${TENANT_A}', 'manager', 'manageFiles', true),
              (gen_random_uuid(), '${TENANT_A}', 'manager', 'uploadFiles', true),
              (gen_random_uuid(), '${TENANT_A}', 'manager', 'deleteFiles', true),
              (gen_random_uuid(), '${TENANT_A}', 'manager', 'manageUsers', true),
              (gen_random_uuid(), '${TENANT_A}', 'manager', 'manageEmployees', true),
              (gen_random_uuid(), '${TENANT_A}', 'manager', 'viewPayroll', true)`,
    )
    const files = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, { tenantId: TENANT_A, userId: FILES_A, accountId: ACCOUNT_FILES }),
    )
    expect(files).toEqual({ kind: 'refused', status: 403, code: 'PERMISSION_NOT_HELD' })
  })

  it('refuses a person whose membership in the company is not active', async () => {
    await exec(
      `UPDATE public.account_tenants SET is_active = false
        WHERE tenant_id = '${TENANT_A}' AND account_id = '${ACCOUNT_HR}'`,
    )
    const refused = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, { tenantId: TENANT_A, userId: HR_A, accountId: ACCOUNT_HR }),
    )
    expect(refused).toEqual({ kind: 'refused', status: 403, code: 'COMPANY_ACCESS_DENIED' })
    await exec(
      `UPDATE public.account_tenants SET is_active = true
        WHERE tenant_id = '${TENANT_A}' AND account_id = '${ACCOUNT_HR}'`,
    )
  })

  it('refuses a person whose company carries no membership at all', async () => {
    const refused = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, { tenantId: TENANT_A, userId: NO_MEMBER_A, accountId: ACCOUNT_NONE }),
    )
    expect(refused).toEqual({ kind: 'refused', status: 403, code: 'COMPANY_ACCESS_DENIED' })
  })

  it('refuses a person who is not an active member of the staff', async () => {
    const refused = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, {
        tenantId: TENANT_A,
        userId: INACTIVE_A,
        accountId: ACCOUNT_INACTIVE,
      }),
    )
    expect(refused).toEqual({ kind: 'refused', status: 403, code: 'COMPANY_ACCESS_DENIED' })
  })

  it('refuses a person whose account has several rows in the company', async () => {
    // The account is named without its person: the helper reads every row of
    // the account, and two rows leave the role of the person undecided.
    const refused = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, {
        tenantId: TENANT_A,
        accountId: ACCOUNT_AMBIG,
      }),
    )
    expect(refused).toEqual({ kind: 'refused', status: 403, code: 'COMPANY_ACCESS_DENIED' })
  })

  it('refuses a person whose company carries no context', async () => {
    const refused = await inTenantTransaction(null, (tx) =>
      authorizeStaffDocuments(tx, { tenantId: TENANT_A, userId: HR_A, accountId: ACCOUNT_HR }),
    )
    expect(refused).toEqual({ kind: 'refused', status: 503, code: 'PERMISSION_UNREADABLE' })
  })

  it('refuses a person whose company closed the module of the station', async () => {
    await exec(
      `INSERT INTO public.module_access (id, tenant_id, role, module_key, is_enabled)
       VALUES (gen_random_uuid(), '${TENANT_A}', 'hr_manager', 'hr', false)`,
    )
    const refused = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, { tenantId: TENANT_A, userId: HR_A, accountId: ACCOUNT_HR }),
    )
    expect(refused).toEqual({ kind: 'refused', status: 403, code: 'MODULE_DISABLED' })

    await exec(`DELETE FROM public.module_access WHERE tenant_id = '${TENANT_A}'`)
    const granted = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, { tenantId: TENANT_A, userId: HR_A, accountId: ACCOUNT_HR }),
    )
    expect(granted.kind).toBe('granted')
  })

  it('reads the explicit row of a company over the default of the system', async () => {
    await exec(
      `INSERT INTO public.role_permission_overrides (id, tenant_id, role, permission_key, is_granted)
       VALUES (gen_random_uuid(), '${TENANT_A}', 'manager', 'manageStaffDocuments', true)`,
    )
    const manager = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, {
        tenantId: TENANT_A,
        userId: MANAGER_A,
        accountId: ACCOUNT_MANAGER,
      }),
    )
    expect(manager.kind).toBe('granted')

    // The refusal of the company wins over the grant of the system.
    await exec(
      `DELETE FROM public.role_permission_overrides WHERE tenant_id = '${TENANT_A}'`,
    )
    await exec(
      `INSERT INTO public.role_permission_overrides (id, tenant_id, role, permission_key, is_granted)
       VALUES (gen_random_uuid(), '${TENANT_A}', 'manager', 'manageStaffDocuments', false)`,
    )
    const refused = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, {
        tenantId: TENANT_A,
        userId: MANAGER_A,
        accountId: ACCOUNT_MANAGER,
      }),
    )
    expect(refused).toEqual({ kind: 'refused', status: 403, code: 'PERMISSION_NOT_HELD' })

    await exec(`DELETE FROM public.role_permission_overrides WHERE tenant_id = '${TENANT_A}'`)
  })

  it('reads the row of a custom role and the row of its base role', async () => {
    await exec(
      `INSERT INTO public.custom_roles (id, tenant_id, name, slug, base_role)
       VALUES ('${CUSTOM_ROLE_A}', '${TENANT_A}', 'Documents', 'documents', 'cashier')`,
    )
    await exec(
      `UPDATE public.users SET custom_role_id = '${CUSTOM_ROLE_A}' WHERE id = '${CUSTOM_A}'`,
    )
    const refused = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, { tenantId: TENANT_A, userId: CUSTOM_A, accountId: ACCOUNT_CUSTOM }),
    )
    expect(refused).toEqual({ kind: 'refused', status: 403, code: 'PERMISSION_NOT_HELD' })

    await exec(
      `INSERT INTO public.role_permission_overrides (id, tenant_id, custom_role_id, permission_key, is_granted)
       VALUES (gen_random_uuid(), '${TENANT_A}', '${CUSTOM_ROLE_A}', 'manageStaffDocuments', true)`,
    )
    const granted = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, { tenantId: TENANT_A, userId: CUSTOM_A, accountId: ACCOUNT_CUSTOM }),
    )
    expect(granted.kind).toBe('granted')

    await exec(
      `DELETE FROM public.role_permission_overrides WHERE tenant_id = '${TENANT_A}'
        AND custom_role_id = '${CUSTOM_ROLE_A}'`,
    )
  })

  it('answers every refusal of the fresh read with the documented status and code', () => {
    expect(staffDocumentRefusalFor('NO_TENANT_CONTEXT')).toEqual({
      status: 503,
      code: 'PERMISSION_UNREADABLE',
    })
    expect(staffDocumentRefusalFor('NO_ACTIVE_ACTOR')).toEqual({
      status: 403,
      code: 'COMPANY_ACCESS_DENIED',
    })
    expect(staffDocumentRefusalFor('AMBIGUOUS_ACTOR')).toEqual({
      status: 403,
      code: 'COMPANY_ACCESS_DENIED',
    })
    expect(staffDocumentRefusalFor('MEMBERSHIP_MISSING')).toEqual({
      status: 403,
      code: 'COMPANY_ACCESS_DENIED',
    })
    expect(staffDocumentRefusalFor('MEMBERSHIP_INACTIVE')).toEqual({
      status: 403,
      code: 'COMPANY_ACCESS_DENIED',
    })
    expect(staffDocumentRefusalFor('PERMISSION_NOT_HELD')).toEqual({
      status: 403,
      code: 'PERMISSION_NOT_HELD',
    })
    expect(staffDocumentRefusalFor('MODULE_DISABLED')).toEqual({
      status: 403,
      code: 'MODULE_DISABLED',
    })
    expect(staffDocumentRefusalFor('PERMISSION_UNREADABLE')).toEqual({
      status: 503,
      code: 'PERMISSION_UNREADABLE',
    })
  })
})
describe('the operations of the staff file (station 4.13, T040)', () => {
  const EMPLOYEE_A = '17171717-1717-4171-8171-171717171716'
  const RETAIL_TENANT = '18181818-1818-4181-8181-181818181816'
  const RETAIL_OWNER = '19191919-1919-4191-9191-191919191916'
  const SUSPENDED_TENANT = '1a1a1a1a-1a1a-41a1-81a1-1a1a1a1a1a16'
  const SUSPENDED_OWNER = '1b1b1b1b-1b1b-41b1-81b1-1b1b1b1b1b16'

  beforeAll(async () => {
    // The suite starts from a company without any explicit row: the rows the
    // tests of the matrix wrote are removed, so every test of this block
    // reads the state it sets itself.
    await exec(
      `DELETE FROM public.role_permission_overrides WHERE tenant_id = '${TENANT_A}'`,
    )
    await exec(`DELETE FROM public.module_access WHERE tenant_id = '${TENANT_A}'`)

    await exec(
      `INSERT INTO public.tenants (id, name, slug, email, business_type, currency)
       VALUES ('${RETAIL_TENANT}', 'Retail 4130', 'retail-4130', 'retail@salon4130.test', 'retail', 'KWD'),
              ('${SUSPENDED_TENANT}', 'Suspended 4130', 'suspended-4130', 'susp@salon4130.test', 'salon', 'KWD')`,
    )
    await exec(
      `UPDATE public.tenants SET status = 'suspended' WHERE id = '${SUSPENDED_TENANT}'`,
    )
    await exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ('${EMPLOYEE_A}', '${TENANT_A}', NULL, 'employee@salon4616.test', 'h', 'Employee', 'technician', 'company', true),
              ('${RETAIL_OWNER}', '${RETAIL_TENANT}', NULL, 'retail-owner@salon4130.test', 'h', 'Retail Owner', 'owner', 'company', true),
              ('${SUSPENDED_OWNER}', '${SUSPENDED_TENANT}', NULL, 'susp@salon4130.test', 'h', 'Suspended Owner', 'owner', 'company', true)`,
    )
  })

  /**
   * The guard of the station, the one that every one of the five handlers
   * calls before any protected work.
   */
  async function guardOf(tenantId: string, userId: string, accountId: string | null = null) {
    return inTenantTransaction(tenantId, (tx) =>
      guardStaffDocumentsRequest(tx, {
        user: { id: userId, accountId, tenantId },
      }),
    )
  }

  async function refusalOf(tenantId: string, userId: string, accountId: string | null = null) {
    const guard = await guardOf(tenantId, userId, accountId)
    if (guard.ok) throw new Error('the operation was not refused.')
    const body = (await guard.response.json()) as { code?: string }
    return { status: guard.response.status, code: body.code }
  }

  it('refuses an ordinary employee on every operation of the station', async () => {
    expect(await refusalOf(TENANT_A, EMPLOYEE_A)).toEqual({
      status: 403,
      code: 'PERMISSION_NOT_HELD',
    })
  })

  it('refuses a person who only holds the permissions of the general files', async () => {
    await exec(
      `INSERT INTO public.role_permission_overrides (id, tenant_id, role, permission_key, is_granted)
       VALUES (gen_random_uuid(), '${TENANT_A}', 'manager', 'manageFiles', true),
              (gen_random_uuid(), '${TENANT_A}', 'manager', 'uploadFiles', true),
              (gen_random_uuid(), '${TENANT_A}', 'manager', 'manageEmployees', true)`,
    )
    expect(await refusalOf(TENANT_A, MANAGER_A, ACCOUNT_MANAGER)).toEqual({
      status: 403,
      code: 'PERMISSION_NOT_HELD',
    })
    await exec(
      `DELETE FROM public.role_permission_overrides WHERE tenant_id = '${TENANT_A}'`,
    )
  })

  it('refuses a person whose grant of the company was revoked', async () => {
    await exec(
      `INSERT INTO public.role_permission_overrides (id, tenant_id, role, permission_key, is_granted)
       VALUES (gen_random_uuid(), '${TENANT_A}', 'manager', 'manageStaffDocuments', true)`,
    )
    const granted = await guardOf(TENANT_A, MANAGER_A, ACCOUNT_MANAGER)
    expect(granted.ok).toBe(true)

    // The revocation of the company is read fresh: no cache waits for it.
    await exec(
      `DELETE FROM public.role_permission_overrides WHERE tenant_id = '${TENANT_A}'
        AND permission_key = 'manageStaffDocuments'`,
    )
    expect(await refusalOf(TENANT_A, MANAGER_A, ACCOUNT_MANAGER)).toEqual({
      status: 403,
      code: 'PERMISSION_NOT_HELD',
    })
  })

  it('refuses a person whose default grant of the system was revoked by the company', async () => {
    await exec(
      `INSERT INTO public.role_permission_overrides (id, tenant_id, role, permission_key, is_granted)
       VALUES (gen_random_uuid(), '${TENANT_A}', 'hr_manager', 'manageStaffDocuments', false)`,
    )
    expect(await refusalOf(TENANT_A, HR_A, ACCOUNT_HR)).toEqual({
      status: 403,
      code: 'PERMISSION_NOT_HELD',
    })
    await exec(
      `DELETE FROM public.role_permission_overrides WHERE tenant_id = '${TENANT_A}'`,
    )
    const granted = await guardOf(TENANT_A, HR_A, ACCOUNT_HR)
    expect(granted.ok).toBe(true)
  })

  it('refuses a person whose module of the station is closed', async () => {
    await exec(
      `INSERT INTO public.module_access (id, tenant_id, role, module_key, is_enabled)
       VALUES (gen_random_uuid(), '${TENANT_A}', 'hr_manager', 'hr', false)`,
    )
    expect(await refusalOf(TENANT_A, HR_A, ACCOUNT_HR)).toEqual({
      status: 403,
      code: 'MODULE_DISABLED',
    })
    await exec(`DELETE FROM public.module_access WHERE tenant_id = '${TENANT_A}'`)
    const granted = await guardOf(TENANT_A, HR_A, ACCOUNT_HR)
    expect(granted.ok).toBe(true)
  })

  it('refuses a person who is not an active member of the staff', async () => {
    expect(await refusalOf(TENANT_A, INACTIVE_A, ACCOUNT_INACTIVE)).toEqual({
      status: 403,
      code: 'COMPANY_ACCESS_DENIED',
    })
  })

  it('reads the membership of the company at the instant of the operation', async () => {
    await exec(
      `UPDATE public.account_tenants SET is_active = false
        WHERE tenant_id = '${TENANT_A}' AND account_id = '${ACCOUNT_HR}'`,
    )
    expect(await refusalOf(TENANT_A, HR_A, ACCOUNT_HR)).toEqual({
      status: 403,
      code: 'COMPANY_ACCESS_DENIED',
    })

    await exec(
      `UPDATE public.account_tenants SET is_active = true
        WHERE tenant_id = '${TENANT_A}' AND account_id = '${ACCOUNT_HR}'`,
    )
    const granted = await guardOf(TENANT_A, HR_A, ACCOUNT_HR)
    expect(granted.ok).toBe(true)
  })

  it('refuses a person who is limited to some branches before any protected work', async () => {
    const scope = await inTenantTransaction(TENANT_A, (tx) =>
      loadBranchScope(tx, TENANT_A, SCOPED_HR_A),
    )
    expect(scope.mode).toBe('scoped')

    expect(() => requireCompanyScreen(scope)).toThrow(BranchScopeError)
    try {
      requireCompanyScreen(scope)
    } catch (error) {
      expect((error as BranchScopeError).reason).toBe('COMPANY_SCOPE_REQUIRED')
    }

    // The permission itself is held: the refusal of the scope is the reason
    // of the answer, and not the permission of the person.
    const access = await inTenantTransaction(TENANT_A, (tx) =>
      authorizeStaffDocuments(tx, {
        tenantId: TENANT_A,
        userId: SCOPED_HR_A,
        accountId: ACCOUNT_SCOPED,
      }),
    )
    expect(access.kind).toBe('granted')
  })

  it('refuses a company for which the station is not available', async () => {
    expect(await refusalOf(RETAIL_TENANT, RETAIL_OWNER)).toEqual({
      status: 403,
      code: 'FEATURE_UNAVAILABLE',
    })
  })

  it('refuses a company that is no longer active', async () => {
    expect(await refusalOf(SUSPENDED_TENANT, SUSPENDED_OWNER)).toEqual({
      status: 403,
      code: 'COMPANY_ACCESS_DENIED',
    })
  })
})

// The database of the suite is closed once, at the end of the file: the
// groups of tests share it.
afterAll(async () => {
  if (pglite) await pglite.close()
})


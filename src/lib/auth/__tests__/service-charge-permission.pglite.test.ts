/** @jest-environment node */
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PoolClient } from 'pg'
import { f, pg, request } from '@/lib/db/test-support/kitchen-settlement'
import { authWithCompany } from '@/lib/auth'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  OWNER_ONLY_PERMISSIONS,
  ROLE_PERMISSIONS,
  getEffectivePermissions,
  hasPermission,
  registerPermissionOverrides,
  resetPermissionOverrides,
  type Permission,
  type UserRole,
} from '@/lib/auth/roles'
import { PERMISSION_MODULE, requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { GET as getEffective } from '@/app/api/role-permissions/effective/route'
import { POST as resetRolePermissions } from '@/app/api/role-permissions/reset/route'
import { PUT as updateRolePermissions } from '@/app/api/role-permissions/route'

type PermissionReader = (tenantId: string, role: string, permission: string) => boolean | undefined
type CustomPermissionReader = (tenantId: string, customRoleId: string, permission: string) => boolean | undefined
type BaseRoleReader = (tenantId: string, customRoleId: string) => string | undefined

function session(userId: string, role: string, extra: Record<string, unknown> = {}) {
  return {
    user: {
      id: userId,
      tenantId: f.a.tenantId,
      tenantSlug: 'kitchen-a',
      role,
      mode: 'company',
      isOwner: role === 'owner',
      businessType: 'restaurant',
      ...extra,
    },
  }
}

function mockSession(userId: string, role: string, extra: Record<string, unknown> = {}) {
  ;(authWithCompany as jest.Mock).mockResolvedValue(session(userId, role, extra))
}

/** Runs the freshest permission read inside the tenant transaction of the app role. */
async function inTenantTransaction<T>(callback: (tx: TenantDb) => Promise<T>): Promise<T> {
  return pg.transaction(async (pgTx) => {
    await pgTx.exec('SET LOCAL ROLE app_user')
    await pgTx.query("SELECT set_config('app.tenant_id', $1, true)", [f.a.tenantId])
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

    const db = drizzle(client as unknown as PoolClient, { schema })
    return callback(db as unknown as TenantDb)
  })
}

function decide(permission: Permission = 'removeServiceCharge', userId: string = f.waiter) {
  return inTenantTransaction((tx) => requireFreshPermission(tx, { permission, userId }))
}

/** Changes the role of the scoped fixture waiter, and restores it afterwards. */
async function withActorRole<T>(role: UserRole, callback: () => Promise<T>): Promise<T> {
  await pg.query('update users set role=$1, custom_role_id=null where id=$2', [role, f.waiter])
  try {
    return await callback()
  } finally {
    await pg.query("update users set role='manager', custom_role_id=null where id=$1", [f.waiter])
  }
}

async function insertOverride(input: {
  role?: string | null
  customRoleId?: string | null
  permissionKey: string
  isGranted: boolean
}) {
  const id = crypto.randomUUID()
  await pg.query(
    `insert into role_permission_overrides (id, tenant_id, role, custom_role_id, permission_key, is_granted)
     values ($1, $2, $3, $4, $5, $6)`,
    [id, f.a.tenantId, input.role ?? null, input.customRoleId ?? null, input.permissionKey, input.isGranted],
  )
  return id
}

beforeEach(() => {
  jest.clearAllMocks()
  resetPermissionOverrides()
  mockSession(f.cashier, 'owner')
})

afterEach(() => {
  resetPermissionOverrides()
})

describe('removeServiceCharge permission registration', () => {
  it('grants the permission to owner, manager and cashier by default only', () => {
    const granted = ROLE_PERMISSIONS.removeServiceCharge as readonly string[]
    expect([...granted]).toEqual(['owner', 'manager', 'cashier'])
    expect(OWNER_ONLY_PERMISSIONS).not.toContain('removeServiceCharge')
    expect(PERMISSION_MODULE.removeServiceCharge).toBe('restaurant')

    for (const role of ['owner', 'manager', 'cashier']) {
      expect(hasPermission(role, 'removeServiceCharge')).toBe(true)
    }
    for (const role of ['waiter', 'chef', 'technician', 'pos_user', 'sales_manager', 'system_manager']) {
      expect(hasPermission(role, 'removeServiceCharge')).toBe(false)
    }

    expect(getEffectivePermissions('cashier').removeServiceCharge).toBe(true)
    expect(getEffectivePermissions('waiter').removeServiceCharge).toBe(false)
    expect(getEffectivePermissions('manager').removeServiceCharge).toBe(true)
  })

  it('resolves custom-role and built-in override levels in the hasPermission order', () => {
    const builtin = new Map<string, boolean>()
    const custom = new Map<string, boolean>()
    const bases = new Map<string, string>([['cr-1', 'waiter']])
    const getPermissionOverride: PermissionReader = (_tenantId, role, permission) =>
      builtin.get(role + ':' + permission)
    const getCustomRolePermission: CustomPermissionReader = (_tenantId, customRoleId, permission) =>
      custom.get(customRoleId + ':' + permission)
    const getCustomRoleBaseRole: BaseRoleReader = (_tenantId, customRoleId) => bases.get(customRoleId)
    registerPermissionOverrides({
      getPermissionOverride,
      getCustomRolePermission,
      getCustomRoleBaseRole,
      arePermissionOverridesUnknown: () => false,
    })

    // The custom role grants over a base role that refuses.
    custom.set('cr-1:removeServiceCharge', true)
    expect(hasPermission('cashier', 'removeServiceCharge', f.a.tenantId, 'cr-1')).toBe(true)
    // The custom role refuses over a built-in role that grants.
    custom.set('cr-1:removeServiceCharge', false)
    builtin.set('waiter:removeServiceCharge', true)
    expect(hasPermission('cashier', 'removeServiceCharge', f.a.tenantId, 'cr-1')).toBe(false)
    // Fall back to the built-in override, then to the base role default.
    custom.delete('cr-1:removeServiceCharge')
    expect(hasPermission('cashier', 'removeServiceCharge', f.a.tenantId, 'cr-1')).toBe(true)
    builtin.delete('waiter:removeServiceCharge')
    expect(hasPermission('cashier', 'removeServiceCharge', f.a.tenantId, 'cr-1')).toBe(false)
    builtin.set('manager:removeServiceCharge', false)
    expect(hasPermission('manager', 'removeServiceCharge', f.a.tenantId)).toBe(false)
    // The owner cannot be overridden.
    builtin.set('owner:removeServiceCharge', false)
    expect(hasPermission('owner', 'removeServiceCharge', f.a.tenantId)).toBe(true)
  })

  it('fails closed for a cashier when the overrides of the company are unknown', () => {
    registerPermissionOverrides({
      getPermissionOverride: null,
      getCustomRolePermission: null,
      getCustomRoleBaseRole: null,
      arePermissionOverridesUnknown: () => true,
    })
    expect(hasPermission('cashier', 'removeServiceCharge', f.a.tenantId)).toBe(false)
    expect(getEffectivePermissions('cashier', f.a.tenantId).removeServiceCharge).toBe(false)
    expect(hasPermission('owner', 'removeServiceCharge', f.a.tenantId)).toBe(true)
  })
})

describe('fresh removeServiceCharge read (PGlite)', () => {
  it('grants the default roles and refuses roles without the permission', async () => {
    await withActorRole('cashier', async () => {
      const granted = await decide()
      expect(granted).toMatchObject({ kind: 'granted', permission: 'removeServiceCharge', role: 'cashier' })
    })
    await withActorRole('manager', async () => {
      expect(await decide()).toMatchObject({ kind: 'granted', role: 'manager' })
    })
    await withActorRole('waiter', async () => {
      const refused = await decide()
      expect(refused).toMatchObject({ kind: 'refused', code: 'PERMISSION_NOT_HELD' })
    })
  })

  it('refuses the very next call after the role override revokes the permission', async () => {
    await withActorRole('cashier', async () => {
      expect(await decide()).toMatchObject({ kind: 'granted' })
      const overrideId = await insertOverride({
        role: 'cashier', permissionKey: 'removeServiceCharge', isGranted: false,
      })
      try {
        expect(await decide()).toMatchObject({ kind: 'refused', code: 'PERMISSION_NOT_HELD' })
      } finally {
        await pg.query('delete from role_permission_overrides where id=$1', [overrideId])
      }
      // The grant comes back with no cache delay.
      expect(await decide()).toMatchObject({ kind: 'granted' })
    })
  })

  it('resolves a custom role grant and its revocation', async () => {
    const customRoleId = crypto.randomUUID()
    await pg.query(
      `insert into custom_roles (id, tenant_id, name, slug, base_role)
       values ($1, $2, 'Service removal role', $3, 'waiter')`,
      [customRoleId, f.a.tenantId, 'service-' + customRoleId],
    )
    await pg.query('update users set role=$1, custom_role_id=$2 where id=$3', ['cashier', customRoleId, f.waiter])
    try {
      expect(await decide()).toMatchObject({ kind: 'refused', code: 'PERMISSION_NOT_HELD' })
      const grantId = await insertOverride({
        customRoleId, permissionKey: 'removeServiceCharge', isGranted: true,
      })
      try {
        expect(await decide()).toMatchObject({
          kind: 'granted', permission: 'removeServiceCharge', role: 'waiter', customRoleId,
        })
        await pg.query('update role_permission_overrides set is_granted=false where id=$1', [grantId])
        expect(await decide()).toMatchObject({ kind: 'refused', code: 'PERMISSION_NOT_HELD' })
      } finally {
        await pg.query('delete from role_permission_overrides where id=$1', [grantId])
      }
    } finally {
      await pg.query("update users set role='manager', custom_role_id=null where id=$1", [f.waiter])
      await pg.query('delete from role_permission_overrides where custom_role_id=$1', [customRoleId])
      await pg.query('delete from custom_roles where id=$1', [customRoleId])
    }
  })

  it('refuses the permission when the restaurant module is closed for the role', async () => {
    await withActorRole('cashier', async () => {
      const moduleRowId = crypto.randomUUID()
      await pg.query(
        `insert into module_access (id, tenant_id, module_key, role, is_enabled)
         values ($1, $2, 'restaurant', 'cashier', false)`,
        [moduleRowId, f.a.tenantId],
      )
      try {
        expect(await decide()).toMatchObject({ kind: 'refused', code: 'MODULE_DISABLED' })
        await pg.query('update module_access set is_enabled=true where id=$1', [moduleRowId])
        expect(await decide()).toMatchObject({ kind: 'granted' })
      } finally {
        await pg.query('delete from module_access where id=$1', [moduleRowId])
      }
    })
  })
})

describe('removeServiceCharge effective permission API and role settings', () => {
  it('projects the permission and preserves the allowed order types', async () => {
    mockSession(f.cashier, 'owner')
    const owner = await getEffective()
    expect(owner.status).toBe(200)
    const ownerBody = await owner.json()
    expect(ownerBody.permissions.removeServiceCharge).toBe(true)
    expect(ownerBody.allowedOrderTypes).toEqual(['dine_in', 'takeaway', 'delivery', 'drive_through'])
    expect(ownerBody.canDispatchDelivery).toBe(true)

    mockSession(f.waiter, 'cashier')
    const cashier = await (await getEffective()).json()
    expect(cashier.permissions.removeServiceCharge).toBe(true)
    expect(cashier.allowedOrderTypes).toEqual(['dine_in', 'takeaway', 'delivery', 'drive_through'])

    mockSession(f.waiter, 'waiter')
    const waiter = await (await getEffective()).json()
    expect(waiter.permissions.removeServiceCharge).toBe(false)
    expect(waiter.allowedOrderTypes).toEqual(['dine_in', 'drive_through'])
  })

  it('keeps the 503 answer for a non-owner while the overrides are unavailable', async () => {
    registerPermissionOverrides({
      getPermissionOverride: null,
      getCustomRolePermission: null,
      getCustomRoleBaseRole: null,
      arePermissionOverridesUnknown: () => true,
    })
    mockSession(f.waiter, 'cashier')
    const unavailable = await getEffective()
    expect(unavailable.status).toBe(503)
    expect(await unavailable.json()).toMatchObject({ error: 'Permissions are temporarily unavailable' })

    mockSession(f.cashier, 'owner')
    expect((await getEffective()).status).toBe(200)
  })

  it('resets stored removeServiceCharge overrides back to the system defaults', async () => {
    const overrideId = await insertOverride({
      role: 'cashier', permissionKey: 'removeServiceCharge', isGranted: false,
    })
    mockSession(f.cashier, 'owner')
    const reset = await resetRolePermissions(request('role-permissions/reset', 'POST', { role: 'cashier' }))
    if (!reset) throw new Error('role-permissions reset route returned no response')
    expect(reset.status).toBe(200)
    expect(await reset.json()).toMatchObject({ success: true })
    const rows = await pg.query(
      `select id from role_permission_overrides
       where tenant_id=$1 and role='cashier' and permission_key='removeServiceCharge'`,
      [f.a.tenantId],
    )
    expect(rows.rows).toEqual([])
    // The override is gone whichever path had removed it.
    const remaining = await pg.query('select id from role_permission_overrides where id=$1', [overrideId])
    expect(remaining.rows).toEqual([])
  })

  it('accepts a grant of removeServiceCharge to a non-owner role', async () => {
    mockSession(f.cashier, 'owner')
    const put = await updateRolePermissions(request('role-permissions', 'PUT', {
      role: 'waiter',
      overrides: { removeServiceCharge: true },
    }))
    if (!put) throw new Error('role-permissions update route returned no response')
    expect(put.status).toBe(200)
    const rows = await pg.query<{ is_granted: boolean }>(
      `select is_granted from role_permission_overrides
       where tenant_id=$1 and role='waiter' and permission_key='removeServiceCharge'`,
      [f.a.tenantId],
    )
    expect(rows.rows).toEqual([{ is_granted: true }])
    await pg.query(
      `delete from role_permission_overrides
       where tenant_id=$1 and role='waiter' and permission_key='removeServiceCharge'`,
      [f.a.tenantId],
    )
  })
})

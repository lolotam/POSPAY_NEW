/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite } from '../test-support/replay-migrations'
import { seedRestaurantDeliveryFixture } from '../test-support/restaurant-delivery-fixture'

const tables = [
  'restaurant_delivery_policies',
  'restaurant_delivery_areas',
  'restaurant_delivery_calendar_exceptions',
]

async function setScope(db: PGlite, tenantId: string | null, branches: string) {
  await db.query("select set_config('app.tenant_id', $1, false)", [tenantId ?? ''])
  await db.query("select set_config('app.branch_ids', $1, false)", [branches])
}

async function seedDraftOrder(
  db: PGlite,
  input: { tenantId: string; branchId: string; orderNo: string; clientOrderId: string },
) {
  const result = await db.query<{ id: string }>(
    `insert into restaurant_orders
       (tenant_id, branch_id, order_no, order_type, delivery_policy_state, delivery_fee, client_order_id)
     values ($1, $2, $3, 'delivery', 'draft', null, $4) returning id`,
    [input.tenantId, input.branchId, input.orderNo, input.clientOrderId],
  )
  return result.rows[0].id
}

describe('migration 0186 tenant and branch isolation under app_user', () => {
  it('enforces forced RLS, least-privilege column grants and security invoker functions', async () => {
    const db = await createMigratedPglite()
    try {
      const catalog = await db.query<{ name: string; enabled: boolean; forced: boolean }>(
        `select relname as name, relrowsecurity as enabled, relforcerowsecurity as forced
         from pg_class where relnamespace = 'public'::regnamespace and relname = any($1::text[])
         order by relname`,
        [tables],
      )
      expect(catalog.rows).toEqual([...tables].sort().map(name => ({ name, enabled: true, forced: true })))

      const privileges = await db.query<{
        name: string
        readable: boolean
        insertable: boolean
        excess: boolean
        updates: string[]
      }>(
        `select relname as name,
           has_table_privilege('app_user', pg_class.oid, 'SELECT') as readable,
           has_table_privilege('app_user', pg_class.oid, 'INSERT') as insertable,
           has_table_privilege('app_user', pg_class.oid, 'UPDATE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN') as excess,
           array(select attname from pg_attribute
             where attrelid = pg_class.oid and attnum > 0 and not attisdropped
               and has_column_privilege('app_user', pg_class.oid, attnum, 'UPDATE')
             order by attname) as updates
         from pg_class
         where relnamespace = 'public'::regnamespace and relname = any($1::text[])
         order by relname`,
        [tables],
      )
      expect(privileges.rows).toEqual([
        ['restaurant_delivery_areas', ['fee', 'free_delivery_from', 'is_active', 'minimum_order', 'name_ar', 'name_en',
          'normalized_name_ar', 'normalized_name_en', 'updated_at']],
        ['restaurant_delivery_calendar_exceptions', ['hours', 'updated_at']],
        ['restaurant_delivery_policies', ['activated_at', 'is_active', 'revision', 'updated_at', 'updated_by', 'weekly_hours']],
      ].map(([name, updates]) => ({ name, readable: true, insertable: true, excess: false, updates })))
      const deletePrivileges = await db.query<{ name: string; deletable: boolean }>(
        `select relname as name,
           has_table_privilege('app_user', pg_class.oid, 'DELETE') as deletable
         from pg_class where relnamespace = 'public'::regnamespace and relname = any($1::text[])
         order by relname`,
        [tables],
      )
      expect(deletePrivileges.rows).toEqual([
        { name: 'restaurant_delivery_areas', deletable: false },
        { name: 'restaurant_delivery_calendar_exceptions', deletable: true },
        { name: 'restaurant_delivery_policies', deletable: false },
      ])

      const policies = await db.query<{
        tablename: string
        policyname: string
        permissive: string
        cmd: string
        roles: string[]
        qual: string
        with_check: string
      }>(
        `select tablename, policyname, permissive, cmd, roles::text[] as roles, qual, with_check
         from pg_policies where schemaname = 'public' and tablename = any($1::text[])
         order by tablename, policyname`,
        [tables],
      )
      for (const table of tables) {
        const tenantPolicy = policies.rows.find(row => row.tablename === table && row.policyname === 'tenant_isolation_policy')
        expect(tenantPolicy).toMatchObject({
          permissive: 'PERMISSIVE',
          cmd: 'ALL',
          roles: ['app_user'],
        })
        expect(tenantPolicy?.qual).toContain("app.tenant_id")
        expect(tenantPolicy?.with_check).toContain("app.tenant_id")
        const branchPolicy = policies.rows.find(row => row.tablename === table && row.policyname === 'branch_scope_policy')
        expect(branchPolicy).toMatchObject({
          permissive: 'RESTRICTIVE',
          cmd: 'ALL',
          roles: ['app_user'],
        })
        expect(branchPolicy?.qual).toContain('pospay_branch_scope_all()')
        expect(branchPolicy?.qual).toContain('pospay_branch_scope_ids()')
        expect(branchPolicy?.with_check).toContain('pospay_branch_scope_ids()')
      }

      const trigger = await db.query<{ name: string; fn: string; definer: boolean }>(
        `select t.tgname as name, p.proname as fn, p.prosecdef as definer
         from pg_trigger t join pg_proc p on p.oid = t.tgfoid
         where t.tgrelid = 'public.restaurant_orders'::regclass and not t.tgisinternal
           and t.tgname = 'guard_restaurant_delivery_order_state'`,
      )
      expect(trigger.rows).toEqual([{
        name: 'guard_restaurant_delivery_order_state',
        fn: 'guard_restaurant_delivery_order_state',
        definer: false,
      }])
    } finally {
      await db.close()
    }
  }, 60_000)

  it('isolates two tenants and two branches per tenant on policies, areas, exceptions and scoped order replay', async () => {
    const db = await createMigratedPglite()
    try {
      const f = await seedRestaurantDeliveryFixture(db)
      const query = db.query.bind(db)
      const { a1, a2, b1 } = f

      // Two tenants reuse the same area labels; the fixture kept them separate.
      const seededNames = await query<{ tenant_id: string; name_en: string }>(
        "select tenant_id, name_en from restaurant_delivery_areas where name_en = 'Salmiya' order by tenant_id",
      )
      expect(seededNames.rows.map(row => row.tenant_id).sort()).toEqual([f.a.tenantId, f.b.tenantId].sort())

      // Orders with a shared draft identity across tenants and branch-scoped keys.
      const sharedKey = randomUUID()
      const otherBranchKey = randomUUID()
      const a1Order = await seedDraftOrder(db, {
        tenantId: f.a.tenantId, branchId: a1.branchId, orderNo: 'A1-ORDER', clientOrderId: sharedKey,
      })
      const a2Order = await seedDraftOrder(db, {
        tenantId: f.a.tenantId, branchId: a2.branchId, orderNo: 'A2-ORDER', clientOrderId: otherBranchKey,
      })
      const b1Order = await seedDraftOrder(db, {
        tenantId: f.b.tenantId, branchId: b1.branchId, orderNo: 'B1-ORDER', clientOrderId: sharedKey,
      })

      await db.exec('SET ROLE app_user')
      expect((await query('select current_user as role')).rows).toEqual([{ role: 'app_user' }])

      // No company context: nothing is readable or writable.
      for (const table of tables) {
        expect((await query(`select count(*)::int as n from ${table}`)).rows).toEqual([{ n: 0 }])
      }
      expect((await query('select count(*)::int as n from restaurant_orders')).rows).toEqual([{ n: 0 }])

      // Tenant A with company-wide branch scope.
      await setScope(db, f.a.tenantId, '*')
      expect((await query('select branch_id, revision, is_active from restaurant_delivery_policies order by branch_id')).rows)
        .toEqual([
          { branch_id: a1.branchId, revision: f.policies.a1!.revision, is_active: true },
          { branch_id: a2.branchId, revision: f.policies.a2!.revision, is_active: false },
        ].sort((left, right) => (
          left.branch_id < right.branch_id ? -1 : left.branch_id > right.branch_id ? 1 : 0
        )))
      expect((await query('select count(*)::int as n from restaurant_delivery_areas')).rows).toEqual([{ n: 3 }])
      expect((await query('select branch_id, local_date::text as local_date from restaurant_delivery_calendar_exceptions')).rows)
        .toEqual([{ branch_id: a1.branchId, local_date: f.money.closedLocalDate }])
      expect((await query('select id from restaurant_orders where client_order_id = $1', [otherBranchKey])).rows)
        .toEqual([{ id: a2Order }])
      // Tenant B rows (including its identical Salmiya label) are not visible.
      expect((await query('select count(*)::int as n from restaurant_delivery_policies where tenant_id = $1', [f.b.tenantId])).rows)
        .toEqual([{ n: 0 }])
      expect((await query('select count(*)::int as n from restaurant_delivery_areas where tenant_id = $1', [f.b.tenantId])).rows)
        .toEqual([{ n: 0 }])
      // Cross-tenant insert is refused by the WITH CHECK policy.
      await expect(query(
        `insert into restaurant_delivery_areas
           (tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en, fee)
         values ($1, $2, 'اسم', 'Name', 'اسم', 'name', '0.750')`,
        [f.b.tenantId, b1.branchId],
      )).rejects.toMatchObject({ code: '42501' })

      // Branch scope of A1 hides A2 rows and refuses writes outside the scope.
      await setScope(db, f.a.tenantId, a1.branchId)
      expect((await query('select branch_id from restaurant_delivery_policies')).rows)
        .toEqual([{ branch_id: a1.branchId }])
      expect((await query('select count(*)::int as n from restaurant_delivery_areas')).rows).toEqual([{ n: 2 }])
      const hiddenArea = await query(
        'update restaurant_delivery_areas set fee = $2 where id = $1',
        [f.areas.a2Active!.id, '9.999'],
      )
      expect(hiddenArea.affectedRows).toBe(0)
      const hiddenPolicy = await query(
        "update restaurant_delivery_policies set revision = 9 where branch_id = $1",
        [a2.branchId],
      )
      expect(hiddenPolicy.affectedRows).toBe(0)
      await expect(query(
        `insert into restaurant_delivery_areas
           (tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en, fee)
         values ($1, $2, 'Hawally', 'Hawally', 'حولي', 'hawally', '1.250')`,
        [f.a.tenantId, a2.branchId],
      )).rejects.toMatchObject({ code: '42501' })

      // Empty branch scope reads nothing; a foreign branch id reads nothing.
      await setScope(db, f.a.tenantId, '')
      for (const table of tables) {
        expect((await query(`select count(*)::int as n from ${table}`)).rows).toEqual([{ n: 0 }])
      }
      await setScope(db, f.a.tenantId, b1.branchId)
      expect((await query('select count(*)::int as n from restaurant_delivery_policies')).rows).toEqual([{ n: 0 }])

      // Column grants: allowed configuration columns update, identity columns do not.
      await setScope(db, f.a.tenantId, '*')
      await query(
        `update restaurant_delivery_policies
         set revision = revision + 1, weekly_hours = '{"mode":"all_day"}'::jsonb, updated_at = now()
         where branch_id = $1`,
        [a1.branchId],
      )
      const updatedPolicy = await query<{ revision: number }>(
        'select revision from restaurant_delivery_policies where branch_id = $1',
        [a1.branchId],
      )
      expect(updatedPolicy.rows[0].revision).toBe(f.policies.a1!.revision + 1)
      await expect(query('update restaurant_delivery_policies set branch_id = $2 where branch_id = $1', [
        a1.branchId, a2.branchId,
      ])).rejects.toMatchObject({ code: '42501' })
      await expect(query('update restaurant_delivery_policies set revision = 0 where branch_id = $1', [
        a1.branchId,
      ])).rejects.toMatchObject({ code: '23514' })
      await query('update restaurant_delivery_areas set fee = $2, updated_at = now() where id = $1', [
        f.areas.a1Active!.id, '0.800',
      ])
      await expect(query('update restaurant_delivery_areas set tenant_id = $2 where id = $1', [
        f.areas.a1Active!.id, f.b.tenantId,
      ])).rejects.toMatchObject({ code: '42501' })
      await expect(query('delete from restaurant_delivery_areas where id = $1', [f.areas.a1Active!.id]))
        .rejects.toMatchObject({ code: '42501' })
      await expect(query('delete from restaurant_delivery_policies where branch_id = $1', [a1.branchId]))
        .rejects.toMatchObject({ code: '42501' })

      // The exception table permits hours replacement and deletion only within scope.
      await query(
        `update restaurant_delivery_calendar_exceptions
         set hours = '{"mode":"all_day"}'::jsonb, updated_at = now() where id = $1`,
        [f.exceptions.a1Closed!.id],
      )
      await expect(query(
        'update restaurant_delivery_calendar_exceptions set local_date = $2 where id = $1',
        [f.exceptions.a1Closed!.id, '2027-01-01'],
      )).rejects.toMatchObject({ code: '42501' })
      expect((await query('delete from restaurant_delivery_calendar_exceptions where id = $1', [f.exceptions.a1Closed!.id])).affectedRows)
        .toBe(1)

      // Composite foreign keys and unique names still apply under app_user.
      await expect(query(
        `insert into restaurant_delivery_policies (tenant_id, branch_id, is_active, revision, updated_by)
         values ($1, $2, false, 1, $3)`,
        [f.a.tenantId, b1.branchId, f.a.roles.owner.id],
      )).rejects.toMatchObject({ code: '23503' })
      await expect(query(
        `insert into restaurant_delivery_areas
           (tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en, fee)
         values ($1, $2, 'Salmiya', 'Salmiya', 'السالمية', 'salmiya', '0.750')`,
        [f.a.tenantId, a1.branchId],
      )).rejects.toMatchObject({ code: '23505', constraint: 'restaurant_delivery_areas_active_name_ar' })
      // The same active identity in another branch of the same tenant is allowed.
      await query(
        `insert into restaurant_delivery_areas
           (tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en, fee)
         values ($1, $2, 'السالمية', 'Salmiya', 'السالمية', 'salmiya', '1.250')`,
        [f.a.tenantId, a2.branchId],
      )

      // Scoped replay and concealment on restaurant_orders by client order id.
      await setScope(db, f.a.tenantId, a1.branchId)
      expect((await query('select id from restaurant_orders where client_order_id = $1', [sharedKey])).rows)
        .toEqual([{ id: a1Order }])
      expect((await query('select id from restaurant_orders where client_order_id = $1', [sharedKey])).rows)
        .not.toContainEqual({ id: b1Order })
      expect((await query('select client_order_id from restaurant_orders where id = $1', [a2Order])).rows).toEqual([])
      expect((await query('select id from restaurant_orders where client_order_id = $1', [otherBranchKey])).rows).toEqual([])
      expect((await query('select id from restaurant_orders')).rows).toEqual([{ id: a1Order }])
      await expect(query(
        `insert into restaurant_orders (tenant_id, branch_id, order_no, order_type, delivery_policy_state, delivery_fee)
         values ($1, $2, 'A2-NEW', 'delivery', 'draft', null)`,
        [f.a.tenantId, a2.branchId],
      )).rejects.toMatchObject({ code: '42501' })
      // Duplicate draft identity inside the tenant is blocked by offline_client_order.
      await expect(query(
        `insert into restaurant_orders (tenant_id, branch_id, order_no, order_type, delivery_policy_state, delivery_fee, client_order_id)
         values ($1, $2, 'A1-DUPLICATE', 'delivery', 'draft', null, $3)`,
        [f.a.tenantId, a1.branchId, sharedKey],
      )).rejects.toMatchObject({ code: '23505', constraint: 'offline_client_order' })

      // Tenant B sees only its own order under the same draft identity.
      await setScope(db, f.b.tenantId, b1.branchId)
      expect((await query('select id from restaurant_orders where client_order_id = $1', [sharedKey])).rows)
        .toEqual([{ id: b1Order }])
      expect((await query('select count(*)::int as n from restaurant_delivery_policies')).rows).toEqual([{ n: 1 }])
      expect((await query('select count(*)::int as n from restaurant_delivery_areas')).rows).toEqual([{ n: 1 }])
    } finally {
      await db.close()
    }
  }, 90_000)
})

/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { createLegacyItem, createUomTenant, type UomTenantFixture } from '@/lib/uom/test-support/fixtures'

jest.setTimeout(300000)

describe('units of measure forced RLS and least-privilege grants (T007)', () => {
  let pg: PGlite
  let a: UomTenantFixture
  let b: UomTenantFixture
  let aItem: string
  let bItem: string
  let aUnitId: string
  let bUnitId: string
  let bMappingId: string

  beforeAll(async () => {
    pg = await createMigratedPglite()
    a = await createUomTenant(pg, 'uom-rls-a')
    b = await createUomTenant(pg, 'uom-rls-b')
    aItem = await createLegacyItem(pg, a.tenantId, { name: 'A Item', unit: 'pcs' })
    bItem = await createLegacyItem(pg, b.tenantId, { name: 'B Item', unit: 'pcs' })
    aUnitId = (await pg.query<{ id: string }>(
      'SELECT id FROM units_of_measure WHERE tenant_id = $1 LIMIT 1', [a.tenantId],
    )).rows[0].id
    bUnitId = (await pg.query<{ id: string }>(
      'SELECT id FROM units_of_measure WHERE tenant_id = $1 LIMIT 1', [b.tenantId],
    )).rows[0].id
    bMappingId = (await pg.query<{ id: string }>(
      'SELECT id FROM item_units WHERE tenant_id = $1 AND item_id = $2', [b.tenantId, bItem],
    )).rows[0].id
  })

  afterAll(async () => {
    if (pg) await pg.close()
  })

  it('enables and forces RLS on both tables with tenant policies and minimal table grants', async () => {
    const { rows } = await pg.query<{
      relname: string
      relrowsecurity: boolean
      relforcerowsecurity: boolean
      can_select: boolean
      can_insert: boolean
      can_update: boolean
      can_delete: boolean
      excess: boolean
      policy_name: string
      policy_ok: boolean
    }>(`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
        has_table_privilege('app_user', c.oid, 'SELECT') AS can_select,
        has_table_privilege('app_user', c.oid, 'INSERT') AS can_insert,
        has_table_privilege('app_user', c.oid, 'UPDATE') AS can_update,
        has_table_privilege('app_user', c.oid, 'DELETE') AS can_delete,
        has_table_privilege('app_user', c.oid, 'TRUNCATE, REFERENCES, TRIGGER, MAINTAIN') AS excess,
        p.policyname AS policy_name,
        (p.cmd = 'ALL' AND p.roles = ARRAY['app_user'::name]
          AND p.qual LIKE '%app.tenant_id%' AND p.with_check LIKE '%app.tenant_id%') AS policy_ok
      FROM pg_class c
      JOIN pg_policies p ON p.schemaname = 'public' AND p.tablename = c.relname
      WHERE c.relname IN ('units_of_measure', 'item_units')
      ORDER BY c.relname
    `)
    expect(rows).toEqual([
      {
        relname: 'item_units', relrowsecurity: true, relforcerowsecurity: true,
        can_select: true, can_insert: true, can_update: true, can_delete: true,
        excess: false, policy_name: 'item_units_tenant_policy', policy_ok: true,
      },
      {
        relname: 'units_of_measure', relrowsecurity: true, relforcerowsecurity: true,
        can_select: true, can_insert: true, can_update: true, can_delete: true,
        excess: false, policy_name: 'units_of_measure_tenant_policy', policy_ok: true,
      },
    ])
  })

  it('returns no rows without tenant context and refuses inserts with no context', async () => {
    await pg.exec('SET ROLE app_user')
    try {
      await pg.query("SELECT set_config('app.tenant_id', '', false)")
      expect((await pg.query('SELECT id FROM units_of_measure')).rows).toEqual([])
      expect((await pg.query('SELECT id FROM item_units')).rows).toEqual([])
      await expect(pg.query(
        'INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar) VALUES ($1, $2, $3, $4)',
        [a.tenantId, 'noctx', 'No Context', 'بدون سياق'],
      )).rejects.toMatchObject({ code: '42501' })
      await expect(pg.query(
        `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
            allow_purchase, allow_sale, allow_consumption)
         VALUES ($1, $2, $3, 1, 0.0010, true, true, true)`,
        [a.tenantId, aItem, aUnitId],
      )).rejects.toMatchObject({ code: '42501' })
    } finally {
      await pg.exec('RESET ROLE')
      await pg.query("SELECT set_config('app.tenant_id', '', false)")
    }
  })

  it('scopes cross-tenant CRUD to the active tenant under app_user', async () => {
    await pg.exec('SET ROLE app_user')
    try {
      await pg.query("SELECT set_config('app.tenant_id', $1, false)", [a.tenantId])
      const units = await pg.query<{ tenant_id: string }>('SELECT tenant_id FROM units_of_measure')
      expect(units.rows.length).toBeGreaterThan(0)
      expect(units.rows.every((row) => row.tenant_id === a.tenantId)).toBe(true)
      const mappings = await pg.query<{ tenant_id: string }>('SELECT tenant_id FROM item_units')
      expect(mappings.rows.length).toBeGreaterThan(0)
      expect(mappings.rows.every((row) => row.tenant_id === a.tenantId)).toBe(true)

      const foreignUpdate = await pg.query(
        'UPDATE units_of_measure SET name_en = $2 WHERE id = $1', [bUnitId, 'Hijacked'],
      )
      expect(foreignUpdate.affectedRows).toBe(0)
      const foreignDelete = await pg.query('DELETE FROM item_units WHERE id = $1', [bMappingId])
      expect(foreignDelete.affectedRows).toBe(0)

      await expect(pg.query(
        'INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar) VALUES ($1, $2, $3, $4)',
        [b.tenantId, 'foreign-write', 'Foreign', 'أجنبي'],
      )).rejects.toMatchObject({ code: '42501' })

      const inserted = await pg.query<{ id: string }>(
        `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
         VALUES ($1, 'crate', 'Crate', 'صندوق كبير') RETURNING id`,
        [a.tenantId],
      )
      const newId = inserted.rows[0].id
      expect((await pg.query('UPDATE units_of_measure SET name_en = $2 WHERE id = $1', [newId, 'Crate Updated'])).affectedRows).toBe(1)
      expect((await pg.query('DELETE FROM units_of_measure WHERE id = $1', [newId])).affectedRows).toBe(1)
    } finally {
      await pg.exec('RESET ROLE')
      await pg.query("SELECT set_config('app.tenant_id', '', false)")
    }
    // The other tenant still owns its row unchanged.
    expect((await pg.query<{ name_en: string }>(
      'SELECT name_en FROM units_of_measure WHERE id = $1', [bUnitId],
    )).rows[0].name_en).not.toBe('Hijacked')
  })

  it('denies administrative statements to app_user on both tables', async () => {
    await pg.exec('SET ROLE app_user')
    try {
      for (const table of ['units_of_measure', 'item_units']) {
        await expect(pg.exec(`ALTER TABLE public.${table} DISABLE ROW LEVEL SECURITY`))
          .rejects.toMatchObject({ code: '42501' })
        await expect(pg.exec(`DROP POLICY ${table}_tenant_policy ON public.${table}`))
          .rejects.toMatchObject({ code: '42501' })
        await expect(pg.exec(`TRUNCATE public.${table}`)).rejects.toMatchObject({ code: '42501' })
      }
    } finally {
      await pg.exec('RESET ROLE')
    }
    expect((await pg.query<{ relforcerowsecurity: boolean }>(
      "SELECT relforcerowsecurity FROM pg_class WHERE relname = 'units_of_measure'",
    )).rows[0].relforcerowsecurity).toBe(true)
  })
})

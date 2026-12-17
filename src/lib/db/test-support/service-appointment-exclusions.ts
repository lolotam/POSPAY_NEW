import type { PGlite } from '@electric-sql/pglite'

export async function readExclusionInventory(db: PGlite) {
  const constraints = await db.query(`
    SELECT c.conname, c.conrelid::regclass::text AS relation,
      i.relname AS index, c.convalidated, c.condeferrable, c.condeferred,
      pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    LEFT JOIN pg_class i ON i.oid = c.conindid
    WHERE n.nspname = 'public' AND c.contype = 'x'
    ORDER BY c.conname
  `)
  const indexes = await db.query(`
    SELECT t.relname AS relation, i.relname AS index, am.amname,
      ix.indisvalid, ix.indisready, ix.indimmediate, c.conname
    FROM pg_index ix
    JOIN pg_class i ON i.oid = ix.indexrelid
    JOIN pg_class t ON t.oid = ix.indrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_am am ON am.oid = i.relam
    LEFT JOIN pg_constraint c ON c.conindid = ix.indexrelid AND c.conrelid = ix.indrelid AND c.contype = 'x'
    WHERE n.nspname = 'public' AND ix.indisexclusion
    ORDER BY i.relname
  `)
  return { constraints: constraints.rows, indexes: indexes.rows }
}

export const expectedExclusionInventory = {
  constraints: [{
    conname: 'service_appointments_staff_excl', relation: 'service_appointments',
    index: 'service_appointments_staff_excl', convalidated: true, condeferrable: false, condeferred: false,
    definition: "EXCLUDE USING gist (tenant_id WITH =, staff_user_id WITH =, tstzrange(starts_at, blocked_until, '[)'::text) WITH &&) WHERE ((status <> ALL (ARRAY['cancelled'::appointment_status, 'no_show'::appointment_status])))",
  }],
  indexes: [{
    relation: 'service_appointments', index: 'service_appointments_staff_excl', amname: 'gist',
    indisvalid: true, indisready: true, indimmediate: true, conname: 'service_appointments_staff_excl',
  }],
}

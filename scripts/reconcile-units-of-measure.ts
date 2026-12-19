/**
 * Local read-only reconciliation report for station 6.1 units of measure.
 * Usage:
 *   npx tsx scripts/reconcile-units-of-measure.ts [--tenant <uuid>]
 *     [--capture-baseline <path>] [--baseline <path>]
 * Capture the baseline before migration 0183, then pass the file after migration.
 * Never mutates data. Connects with DATABASE_PRIVILEGED_URL when present because
 * the storage recount calls calculate_tenant_storage_bytes(), whose EXECUTE
 * privilege is intentionally unavailable to app_user (migration 0138).
 * Refuses to run without DATABASE_PRIVILEGED_URL or DATABASE_URL.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { Pool } from 'pg'
import {
  collectReconciliationBaseline,
  reconcileUnitsOfMeasure,
  type UomReconciliationBaseline,
} from '@/lib/uom/reconciliation'
import type { UomQueryable } from '@/lib/uom/resolve'

interface BaselineFile {
  version: number
  baselines: Record<string, UomReconciliationBaseline>
}

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag)
  if (index < 0) return undefined
  const value = process.argv[index + 1]
  if (!value || value.startsWith('--')) throw new Error(flag + ' requires a value')
  return value
}

async function readBaselineFile(path: string | undefined): Promise<Record<string, UomReconciliationBaseline>> {
  if (!path) return {}
  const parsed = JSON.parse(await readFile(path, 'utf8')) as Partial<BaselineFile>
  if (parsed.version !== 1 || typeof parsed.baselines !== 'object' || parsed.baselines === null) {
    throw new Error('Unsupported baseline file format; expected version 1 with a baselines object')
  }
  return parsed.baselines
}

async function main() {
  const connectionString = process.env.DATABASE_PRIVILEGED_URL || process.env.DATABASE_URL
  if (!connectionString) {
    console.error('DATABASE_PRIVILEGED_URL or DATABASE_URL is required')
    process.exitCode = 1
    return
  }
  const tenantFilter = argValue('--tenant')
  const baselinePath = argValue('--baseline')
  const capturePath = argValue('--capture-baseline')
  const storedBaselines = await readBaselineFile(baselinePath)
  const captureOnly = Boolean(capturePath && !baselinePath)
  const pool = new Pool({ connectionString, max: 1 })
  try {
    if (!captureOnly) {
      const privilege = await pool.query<{ current_user: string; allowed: boolean }>(
        "SELECT current_user, has_function_privilege(current_user, 'public.calculate_tenant_storage_bytes(uuid)', 'EXECUTE') AS allowed",
      )
      const row = privilege.rows[0]
      if (row && !row.allowed) {
        throw new Error(
          'The connected role ' + row.current_user + ' cannot execute calculate_tenant_storage_bytes(); set DATABASE_PRIVILEGED_URL to the privileged login for the storage recount',
        )
      }
    }
    const tenants = tenantFilter
      ? await pool.query<{ id: string }>('SELECT id FROM tenants WHERE id = $1 ORDER BY id', [tenantFilter])
      : await pool.query<{ id: string }>('SELECT id FROM tenants ORDER BY id')
    const reports = []
    const captured: Record<string, UomReconciliationBaseline> = {}
    for (const tenant of tenants.rows) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN READ ONLY')
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.id])
        await client.query("SELECT set_config('app.branch_ids', '*', true)")
        const reader: UomQueryable = {
          async query<R = Record<string, unknown>>(text: string, params?: unknown[]) {
            const result = await client.query(text, params)
            return { rows: result.rows as R[] }
          },
        }
        let capturedBaseline: UomReconciliationBaseline | undefined
        if (capturePath) {
          capturedBaseline = await collectReconciliationBaseline(reader, tenant.id)
          captured[tenant.id] = capturedBaseline
        }
        // Capture-only mode never queries item_units, so it also works on a
        // pre-0183 database. A pre-migration capture is not reconciled yet.
        if (!captureOnly && !(capturedBaseline && !capturedBaseline.mappingsCaptured && !storedBaselines[tenant.id])) {
          const baseline = storedBaselines[tenant.id] ?? capturedBaseline
          reports.push(await reconcileUnitsOfMeasure(reader, tenant.id, baseline))
        }
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        client.release()
      }
    }
    if (capturePath) {
      await writeFile(capturePath, JSON.stringify({ version: 1, baselines: captured }, null, 2), 'utf8')
    }
    if (reports.length > 0 || !capturePath) {
      console.log(JSON.stringify(reports, null, 2))
    }
    if (capturePath) {
      console.log(JSON.stringify({ capturedBaselines: Object.keys(captured).length, baselineFile: capturePath }, null, 2))
    }
  } finally {
    await pool.end()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

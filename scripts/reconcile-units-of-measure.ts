/**
 * Local read-only reconciliation report for station 6.1 units of measure.
 * Usage: npx tsx scripts/reconcile-units-of-measure.ts [--tenant <uuid>]
 * Never mutates data. Refuses to run without DATABASE_URL.
 */
import { Pool } from 'pg'
import { collectReconciliationBaseline, reconcileUnitsOfMeasure } from '@/lib/uom/reconciliation'

async function main() {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    console.error('DATABASE_URL is required')
    process.exitCode = 1
    return
  }
  const tenants = await (async () => {
    const pool = new Pool({ connectionString, max: 1 })
    try {
      const filterIndex = process.argv.indexOf('--tenant')
      const filter = filterIndex >= 0 ? process.argv[filterIndex + 1] : undefined
      const result = filter
        ? await pool.query<{ id: string }>('SELECT id FROM tenants WHERE id = $1 ORDER BY id', [filter])
        : await pool.query<{ id: string }>('SELECT id FROM tenants ORDER BY id')
      const reports = []
      for (const row of result.rows) {
        const baseline = await collectReconciliationBaseline(pool, row.id)
        const report = await reconcileUnitsOfMeasure(pool, row.id, baseline)
        reports.push(report)
      }
      return reports
    } finally {
      await pool.end()
    }
  })()
  console.log(JSON.stringify(tenants, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

// Background import job runner
// Processes rows in batches of 500, each batch in its own DB transaction
// Broadcasts progress via WebSocket after each batch

import { withTenantTransaction } from '@/lib/db'
import { broadcastAccountChange, logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { getImportFields, type EntityConfig, type EntityFieldConfig } from './entity-config'
import { LookupCache, type LookupConfig } from './lookup-cache'
import { type ParsedRow } from './import-utils'
import { getJob, updateJob } from './import-job-store'
import * as schema from '@/lib/db/schema'
import { sql, and, eq } from 'drizzle-orm'
import type { EntityType } from '@/lib/websocket/events'
import { systemTenant } from '@/lib/db/system-tenant'

const BATCH_SIZE = 500

export interface ImportJobParams {
  jobId: string
  tenantId: string
  userId: string
  entityName: string
  entityConfig: EntityConfig
  businessType: string | undefined
  validRows: ParsedRow[]
  mode: 'insert' | 'update'
  skipErrors: boolean
}

/**
 * Salon station 4.2: the state of the item an update row points at. The rules
 * of a service need to know the kind and the duration the item has today.
 */
interface ExistingItemState {
  id: string
  kind: 'product' | 'service'
  durationMinutes: number | null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getSchemaTable(tableName: string): any {
  const tableMap: Record<string, unknown> = {
    categories: schema.categories,
    items: schema.items,
    customers: schema.customers,
    suppliers: schema.suppliers,
    vehicles: schema.vehicles,
    service_types: schema.serviceTypes,
    service_type_groups: schema.serviceTypeGroups,
  }
  return tableMap[tableName] || null
}

export async function runImportJob(params: ImportJobParams): Promise<void> {
  const {
    jobId, tenantId, userId, entityName, entityConfig,
    businessType, validRows, mode, skipErrors,
  } = params

  const importFields = getImportFields(entityConfig, businessType)
  const lookupFields = importFields.filter(f => f.type === 'lookup' && f.lookup)

  // Job-level accumulators
  let imported = 0
  let skipped = 0
  let autoCreated = 0
  const errors: { row: number; message: string }[] = []
  const warnings: { row: number; message: string }[] = []

  // Pre-resolved lookup maps (survive across batch transactions)
  const resolvedLookups = new Map<string, Map<string, string>>()
  const lookupConfigs = new Map<string, LookupConfig>()

  // Vehicle compatibility maps
  const isItemsImport = entityName === 'items'
  const makesMap = new Map<string, string>()
  const modelsMap = new Map<string, Map<string, string>>()
  const compatFieldKeys = new Set(['compatibleModels', 'compatibleMake', 'compatibleModel', 'compatibleYearFrom', 'compatibleYearTo'])

  function broadcastProgress(status: 'processing' | 'done' | 'error', extra?: Record<string, unknown>) {
    const job = getJob(jobId)
    if (!job) return
    broadcastAccountChange(userId, 'import-job', 'updated', jobId, {
      jobId,
      status,
      processed: job.processed,
      total: job.total,
      imported,
      skipped,
      autoCreated,
      errors: errors.slice(0, 50),
      warnings: warnings.slice(0, 50),
      // The descriptor of the failure of the job (station 2.6g-rest): the
      // wizard translates it instead of showing the prose of the server.
      issue: job.issue,
      ...extra,
    })
  }

  try {
    // Phase 1: Pre-resolve all lookups in a single read transaction
    await withTenantTransaction(systemTenant(tenantId, 'the import job reads every branch'), async (db) => {
      const lookupCache = new LookupCache(getSchemaTable, { ttl: 10 * 60 * 1000, batchSize: 500 })

      for (const field of lookupFields) {
        const lookup = field.lookup!
        const config: LookupConfig = {
          entity: lookup.entity,
          table: lookup.table,
          matchField: lookup.matchField,
          valueField: lookup.valueField,
        }
        lookupConfigs.set(field.key, config)

        const values = new Set<string>()
        for (const row of validRows) {
          const val = row.data[field.key] as string
          if (val && val.trim()) values.add(val)
        }

        if (values.size > 0) {
          try {
            const resolved = await lookupCache.getBatch(config, Array.from(values), db)
            resolvedLookups.set(field.key, resolved)
            if (values.size > 50) {
              console.log(`[ImportJob] Resolved ${resolved.size}/${values.size} values for ${config.table}`)
            }
          } catch (error) {
            console.error(`[ImportJob] Lookup resolution failed for ${config.table}:`, error)
            resolvedLookups.set(field.key, new Map())
          }
        } else {
          resolvedLookups.set(field.key, new Map())
        }
      }

      // Pre-fetch vehicle makes/models for compatibility
      const hasCompatData = isItemsImport && validRows.some(r => {
        const v = r.data.compatibleModels
        const m = r.data.compatibleMake
        return (v && String(v).trim() !== '') || (m && String(m).trim() !== '')
      })

      if (hasCompatData) {
        const allMakes = await db.select({ id: schema.vehicleMakes.id, name: schema.vehicleMakes.name })
          .from(schema.vehicleMakes)
        for (const m of allMakes) {
          makesMap.set(m.name.toLowerCase(), m.id)
        }

        const allModels = await db.select({
          id: schema.vehicleModels.id,
          name: schema.vehicleModels.name,
          makeId: schema.vehicleModels.makeId,
        }).from(schema.vehicleModels)

        const makeIdToName = new Map<string, string>()
        for (const m of allMakes) {
          makeIdToName.set(m.id, m.name.toLowerCase())
        }
        for (const m of allModels) {
          const makeName = makeIdToName.get(m.makeId)
          if (makeName) {
            if (!modelsMap.has(makeName)) modelsMap.set(makeName, new Map())
            modelsMap.get(makeName)!.set(m.name.toLowerCase(), m.id)
          }
        }
      }
    })

    // Phase 2: Process rows in batches
    const batches = chunk(validRows, BATCH_SIZE)
    const schemaTable = getSchemaTable(entityConfig.table)
    if (!schemaTable) throw new Error('Schema table not found')

    for (let batchIdx = 0; batchIdx < batches.length; batchIdx++) {
      const batch = batches[batchIdx]

      try {
        await withTenantTransaction(systemTenant(tenantId, 'the import job reads every branch'), async (db) => {
          // Auto-create helpers scoped to this transaction's db
          async function autoCreateLookup(field: EntityFieldConfig, rawValue: string): Promise<string | null> {
            const lookup = field.lookup!
            const lookupTable = getSchemaTable(lookup.table)
            if (!lookupTable) return null
            const name = String(rawValue).trim()
            if (!name) return null
            try {
              const [created] = await db.insert(lookupTable).values({ tenantId, name }).returning() as { id: string }[]
              if (created?.id) {
                const config = lookupConfigs.get(field.key)
                if (config) {
                  const resolvedMap = resolvedLookups.get(field.key)
                  if (resolvedMap) resolvedMap.set(name.toLowerCase(), created.id)
                }
                autoCreated++
                return created.id
              }
            } catch (err) {
              console.error(`[ImportJob] Auto-create ${lookup.entity} "${name}" failed:`, err)
            }
            return null
          }

          // Salon station 4.2: lock the item an update row points at and read
          // the state the rules of a service need: the kind it has today and
          // the duration it has today.
          async function lockItemState(row: ParsedRow): Promise<ExistingItemState | null> {
            const itemId = row.data.id as string | undefined
            if (itemId) {
              const [found] = await db
                .select({
                  id: schema.items.id,
                  kind: schema.items.kind,
                  durationMinutes: schema.items.durationMinutes,
                })
                .from(schema.items)
                .where(eq(schema.items.id, itemId))
                .for('update')
              return found ?? null
            }

            for (const matchField of entityConfig.uniqueMatchFields ?? []) {
              const matchValue = row.data[matchField] as string | undefined
              if (!matchValue) continue
              const dbField = schema.items[matchField as keyof typeof schema.items]
              if (!dbField) continue
              const [found] = await db
                .select({
                  id: schema.items.id,
                  kind: schema.items.kind,
                  durationMinutes: schema.items.durationMinutes,
                })
                .from(schema.items)
                .where(sql`${dbField} = ${matchValue}`)
                .for('update')
              if (found) return found
            }

            return null
          }

          // Salon station 4.2: a product that becomes a service may not keep
          // a stock, a batch or a serial number.
          async function blocksServiceConversion(itemId: string): Promise<boolean> {
            const [stockRow] = await db
              .select({ count: sql<number>`count(*)::int` })
              .from(schema.warehouseStock)
              .where(and(
                eq(schema.warehouseStock.tenantId, tenantId),
                eq(schema.warehouseStock.itemId, itemId),
                sql`CAST(${schema.warehouseStock.currentStock} AS DECIMAL) <> 0 OR CAST(${schema.warehouseStock.reservedStock} AS DECIMAL) <> 0`
              ))

            if ((stockRow?.count ?? 0) > 0) return true

            const [batchRow] = await db
              .select({ count: sql<number>`count(*)::int` })
              .from(schema.itemBatches)
              .where(and(
                eq(schema.itemBatches.tenantId, tenantId),
                eq(schema.itemBatches.itemId, itemId)
              ))

            if ((batchRow?.count ?? 0) > 0) return true

            const [serialRow] = await db
              .select({ count: sql<number>`count(*)::int` })
              .from(schema.itemSerialNumbers)
              .where(and(
                eq(schema.itemSerialNumbers.tenantId, tenantId),
                eq(schema.itemSerialNumbers.itemId, itemId)
              ))

            return (serialRow?.count ?? 0) > 0
          }

          // Build values for a single row
          async function buildRowValues(parsedRow: ParsedRow, existingItem?: ExistingItemState | null): Promise<{ values: Record<string, unknown> | null; compatRaw: string }> {
            const values: Record<string, unknown> = { tenantId }
            let compatRaw = ''

            const separateMake = parsedRow.data.compatibleMake ? String(parsedRow.data.compatibleMake).trim() : ''
            const separateModel = parsedRow.data.compatibleModel ? String(parsedRow.data.compatibleModel).trim() : ''
            const separateYearFrom = parsedRow.data.compatibleYearFrom ? String(parsedRow.data.compatibleYearFrom).trim() : ''
            const separateYearTo = parsedRow.data.compatibleYearTo ? String(parsedRow.data.compatibleYearTo).trim() : ''
            const combinedRaw = parsedRow.data.compatibleModels ? String(parsedRow.data.compatibleModels).trim() : ''

            if (separateMake) {
              const makes = separateMake.split(';').map(s => s.trim()).filter(Boolean)
              const models = separateModel ? separateModel.split(';').map(s => s.trim()) : []
              const yearsFrom = separateYearFrom ? separateYearFrom.split(';').map(s => s.trim()) : []
              const yearsTo = separateYearTo ? separateYearTo.split(';').map(s => s.trim()) : []
              const separateEntries = makes.map((make, i) => {
                const model = models[i] || ''
                const yf = yearsFrom[i] || ''
                const yt = yearsTo[i] || ''
                let entry = make
                if (model) entry += ` ${model}`
                if (yf && yt) entry += ` ${yf}-${yt}`
                else if (yf) entry += ` ${yf}-${yf}`
                return entry
              })
              compatRaw = combinedRaw ? combinedRaw + '; ' + separateEntries.join('; ') : separateEntries.join('; ')
            } else if (combinedRaw) {
              compatRaw = combinedRaw
            }

            for (const field of importFields) {
              const rawValue = parsedRow.data[field.key]
              if (rawValue === undefined || rawValue === null || rawValue === '') continue
              if (compatFieldKeys.has(field.key)) continue

              if (field.type === 'lookup' && field.lookup) {
                const resolvedMap = resolvedLookups.get(field.key)
                let resolved = resolvedMap?.get(String(rawValue).toLowerCase())
                if (!resolved) {
                  const createdId = await autoCreateLookup(field, String(rawValue))
                  if (createdId) resolved = createdId
                }
                if (resolved) {
                  const fkColumn = field.lookup.entity === 'categories' ? 'categoryId' :
                    field.lookup.entity === 'suppliers' ? 'supplierId' :
                    field.lookup.entity === 'customers' ? 'customerId' :
                    field.lookup.entity === 'serviceTypeGroups' ? 'groupId' :
                    field.key.replace('Name', 'Id')
                  values[fkColumn] = resolved
                } else {
                  errors.push({ row: parsedRow.rowIndex, message: `Could not resolve ${field.label}: "${rawValue}"` })
                }
              } else {
                values[field.key] = rawValue
              }
            }

            // Salon station 4.2: the import writes straight to the database,
            // so the rules of a service are applied here, before the write.
            if (isItemsImport) {
              const kindError = applyItemKindRules(values, parsedRow.data.kind, mode, existingItem ?? null)
              if (kindError) {
                errors.push({ row: parsedRow.rowIndex, message: kindError })
                skipped++
                return { values: null, compatRaw: '' }
              }
            }

            return { values, compatRaw }
          }

          async function insertCompatibility(itemId: string, compatRaw: string, rowIndex: number) {
            const entries = parseCompatibleModels(compatRaw)
            for (const entry of entries) {
              // vehicle_makes/vehicle_models are shared across tenants and only platform admins
              // may change them, so an unknown name skips the link instead of creating the row.
              const makeId = makesMap.get(entry.makeName.toLowerCase())
              if (!makeId) {
                warnings.push({ row: rowIndex, message: `Make "${entry.makeName}" is not in the vehicle catalog; compatibility link skipped` })
                continue
              }
              let modelId: string | null = null
              if (entry.modelName) {
                const modelMap = modelsMap.get(entry.makeName.toLowerCase())
                modelId = modelMap?.get(entry.modelName.toLowerCase()) || null
                if (!modelId) {
                  warnings.push({ row: rowIndex, message: `Model "${entry.modelName}" for make "${entry.makeName}" is not in the vehicle catalog; compatibility link skipped` })
                  continue
                }
              }
              await db.insert(schema.partCompatibility).values({
                tenantId,
                itemId,
                makeId,
                modelId,
                yearFrom: entry.yearFrom || null,
                yearTo: entry.yearTo || null,
              })
            }
          }

          if (mode === 'insert') {
            const rowsWithCompat: { values: Record<string, unknown>; rowIndex: number; compatRaw: string }[] = []
            const plainRows: { values: Record<string, unknown>; rowIndex: number }[] = []

            for (const parsedRow of batch) {
              const result = await buildRowValues(parsedRow)
              if (!result.values) continue
              if (result.compatRaw) {
                rowsWithCompat.push({ values: result.values, rowIndex: parsedRow.rowIndex, compatRaw: result.compatRaw })
              } else {
                plainRows.push({ values: result.values, rowIndex: parsedRow.rowIndex })
              }
            }

            // Batch insert plain rows
            if (plainRows.length > 0) {
              try {
                await db.insert(schemaTable).values(plainRows.map(r => r.values))
                imported += plainRows.length
              } catch {
                // Fallback to row-by-row
                for (const row of plainRows) {
                  try {
                    await db.insert(schemaTable).values(row.values)
                    imported++
                  } catch (rowErr) {
                    skipped++
                    errors.push({ row: row.rowIndex, message: 'Insert failed' })
                    if (!skipErrors) throw rowErr
                  }
                }
              }
            }

            // Row-by-row for rows with compatibility data
            for (const row of rowsWithCompat) {
              try {
                const insertResult = await db.insert(schemaTable).values(row.values).returning() as { id: string }[]
                imported++
                if (row.compatRaw && insertResult[0]?.id) {
                  await insertCompatibility(insertResult[0].id, row.compatRaw, row.rowIndex)
                }
              } catch (rowErr) {
                skipped++
                errors.push({ row: row.rowIndex, message: 'Insert failed' })
                if (!skipErrors) throw rowErr
              }
            }
          } else {
            // Update mode: row-by-row
            for (const parsedRow of batch) {
              try {
                // Salon station 4.2: the rules of a service need the state of
                // the item the row points at, so the row is locked and read
                // before the values are built.
                const existingItem = isItemsImport ? await lockItemState(parsedRow) : null
                const { values } = await buildRowValues(parsedRow, existingItem)
                if (!values) continue

                // A product that becomes a service may not keep a stock, a
                // batch or a serial number. The row is skipped with an error.
                if (
                  isItemsImport &&
                  existingItem &&
                  existingItem.kind === 'product' &&
                  values.kind === 'service' &&
                  await blocksServiceConversion(existingItem.id)
                ) {
                  skipped++
                  errors.push({
                    row: parsedRow.rowIndex,
                    message: 'The item still has stock, batches or serial numbers, so it cannot become a service',
                  })
                  continue
                }
                const id = parsedRow.data.id as string
                if (id) {
                  await db.update(schemaTable)
                    .set(values)
                    .where(sql`${schemaTable['id' as keyof typeof schemaTable]} = ${id}`)
                  imported++
                } else if (entityConfig.uniqueMatchFields) {
                  let matched = false
                  for (const matchField of entityConfig.uniqueMatchFields) {
                    const matchValue = parsedRow.data[matchField] as string
                    if (matchValue) {
                      const dbField = schemaTable[matchField as keyof typeof schemaTable]
                      if (dbField) {
                        const result = await db.update(schemaTable)
                          .set(values)
                          .where(sql`${dbField} = ${matchValue}`)
                          .returning()
                        if ((result as unknown[]).length > 0) {
                          matched = true
                          imported++
                          break
                        }
                      }
                    }
                  }
                  if (!matched) {
                    skipped++
                    errors.push({ row: parsedRow.rowIndex, message: 'No matching record found' })
                  }
                }
              } catch (err) {
                skipped++
                errors.push({ row: parsedRow.rowIndex, message: 'Update failed' })
                if (!skipErrors) throw err
              }
            }
          }
        })
      } catch (batchErr) {
        // If skipErrors is false, the batch threw — stop processing
        if (!skipErrors) {
          updateJob(jobId, {
            status: 'error',
            processed: (batchIdx + 1) * BATCH_SIZE,
            imported,
            skipped,
            autoCreated,
            errors: [...errors],
            warnings: [...warnings],
            errorMessage: 'Import stopped due to errors',
            issue: { code: 'IMPORT_ROWS_INVALID' },
            completedAt: Date.now(),
          })
          broadcastProgress('error', { errorMessage: 'Import stopped due to errors' })
          logError('import-job-batch', batchErr, { errorSource: 'system', context: { jobId, batch: batchIdx } })
          return
        }
        // If skipErrors, log and continue
        logError('import-job-batch', batchErr, { errorSource: 'system', context: { jobId, batch: batchIdx } })
      }

      // Update progress after each batch
      const processed = Math.min((batchIdx + 1) * BATCH_SIZE, validRows.length)
      updateJob(jobId, { processed, imported, skipped, autoCreated, errors: [...errors], warnings: [...warnings] })
      broadcastProgress('processing')
    }

    // Phase 3: Finalize
    updateJob(jobId, {
      status: 'done',
      processed: validRows.length,
      imported,
      skipped,
      autoCreated,
      errors: [...errors],
      warnings: [...warnings],
      completedAt: Date.now(),
    })
    broadcastProgress('done')

    // Activity log
    const entityTypeMap: Record<string, EntityType> = {
      items: 'item',
      customers: 'customer',
      suppliers: 'supplier',
      categories: 'category',
      vehicles: 'vehicle',
      'service-types': 'service',
    }
    const broadcastType = entityTypeMap[entityName]
    if (broadcastType) {
      logAndBroadcast(tenantId, broadcastType, 'created', '', {
        userId,
        activityAction: 'import',
        // Station 1.9b, review round 2: a bulk import spans every branch of
        // the company, so the event carries no branch and the scoped listeners
        // do not get it (B17, B18); their lists refetch on navigation.
        branchIds: [],
        description: `Imported ${imported} ${entityConfig.label.toLowerCase()} records (${skipped} skipped${autoCreated > 0 ? `, ${autoCreated} lookups auto-created` : ''})`,
        metadata: { mode, imported, skipped, autoCreated },
      })
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    updateJob(jobId, {
      status: 'error',
      errorMessage: message,
      issue: { code: 'IMPORT_FAILED' },
      completedAt: Date.now(),
    })
    broadcastProgress('error', { errorMessage: message })
    logError('import-job', err, { errorSource: 'system', context: { jobId, entityName } })
  }
}

/**
 * Salon station 4.2: the rules of a service, applied to a row of an import
 * before it is written.
 *
 * An empty kind means a product in an insert and leaves the kind of the row
 * alone in an update. A service needs a duration in minutes and is never
 * stock-tracked. A product never carries a duration.
 *
 * `existing` is the state of the item the row points at, read and locked
 * before the row is built. It carries the duration of a service the row does
 * not name, so an update of an existing service does not need to repeat it.
 *
 * Returns the message of the rule the row breaks, or null when the row is
 * ready to be written.
 */
function applyItemKindRules(
  values: Record<string, unknown>,
  kindRaw: unknown,
  mode: 'insert' | 'update',
  existing: ExistingItemState | null = null
): string | null {
  const named = kindRaw === undefined || kindRaw === null ? '' : String(kindRaw).trim().toLowerCase()
  const durationGiven = values.durationMinutes !== undefined && values.durationMinutes !== null && values.durationMinutes !== ''

  if (named === '') {
    if (mode === 'insert') {
      values.kind = 'product'
      delete values.durationMinutes
      return null
    }

    // Update mode: an empty kind leaves the kind of the item alone.
    if (existing && existing.kind === 'service') {
      // A service is never stock-tracked, whatever the row says.
      values.trackStock = false
      values.trackBatches = false
      values.trackSerialNumbers = false

      if (durationGiven) {
        const duration = Number(values.durationMinutes)
        if (!Number.isFinite(duration) || duration < 1 || duration > 1440) {
          return 'A service needs a duration in minutes (1-1440)'
        }
        values.durationMinutes = Math.round(duration)
      }
      return null
    }

    if (durationGiven) {
      // A duration without a kind belongs to a service, and this item is one.
      return 'Only a service can have a duration'
    }
    return null
  }

  if (named !== 'product' && named !== 'service') {
    return `Kind must be product or service, got "${kindRaw}"`
  }

  values.kind = named

  if (named === 'service') {
    // The duration of the row, or the one the item has today when the row
    // does not name it.
    const duration = durationGiven
      ? Number(values.durationMinutes)
      : (existing && existing.kind === 'service' ? existing.durationMinutes : null)

    if (duration === null || !Number.isFinite(duration) || duration < 1 || duration > 1440) {
      return 'A service needs a duration in minutes (1-1440)'
    }
    values.durationMinutes = Math.round(duration)
    // A service is never stock-tracked.
    values.trackStock = false
    values.trackBatches = false
    values.trackSerialNumbers = false
    return null
  }

  // A product never carries a duration.
  if (durationGiven) {
    return 'Only a service can have a duration'
  }
  delete values.durationMinutes
  if (mode === 'update') {
    // A service that becomes a product loses its duration.
    values.durationMinutes = null
  }
  return null
}

function parseCompatibleModels(raw: string): { makeName: string; modelName?: string; yearFrom?: number; yearTo?: number }[] {
  if (!raw || !raw.trim()) return []
  return raw.split(';').map(s => s.trim()).filter(Boolean).map(entry => {
    const yearMatch = entry.match(/\s+(\d{4})\s*[-–]\s*(\d{4})$/)
    let yearFrom: number | undefined
    let yearTo: number | undefined
    let rest = entry
    if (yearMatch) {
      yearFrom = parseInt(yearMatch[1])
      yearTo = parseInt(yearMatch[2])
      rest = entry.slice(0, yearMatch.index!).trim()
    } else {
      const singleYear = rest.match(/\s+(\d{4})$/)
      if (singleYear) {
        yearFrom = parseInt(singleYear[1])
        yearTo = yearFrom
        rest = rest.slice(0, singleYear.index!).trim()
      }
    }
    const parts = rest.split(/\s+/)
    const makeName = parts[0] || ''
    const modelName = parts.slice(1).join(' ') || undefined
    return { makeName, modelName, yearFrom, yearTo }
  }).filter(e => e.makeName)
}

function chunk<T>(arr: T[], size: number): T[][] {
  const result: T[][] = []
  for (let i = 0; i < arr.length; i += size) result.push(arr.slice(i, i + size))
  return result
}

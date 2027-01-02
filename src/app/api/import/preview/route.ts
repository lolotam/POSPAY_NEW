import { CustomerError, customerRefusal, protectedPolicyFields } from '@/lib/customers/policy'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { getEntityConfig, getImportFields } from '@/lib/import-export/entity-config'
import { parseCsv, parseCustomerCsv, parseXlsx, mapColumns, validateRows, checkImportUpload, checkImportFileType, ImportFileError } from '@/lib/import-export/import-utils'
import { LookupCache, type LookupConfig } from '@/lib/import-export/lookup-cache'
import { withTenant } from '@/lib/db'
import { sql } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { logError } from '@/lib/ai/error-logger'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { errorResponse } from '@/lib/errors/response'

/**
 * The descriptor of the refusal of an uploaded file (station 2.6g-rest).
 */
function importFileIssue(error: { status: number; error: string; code?: string }) {
  if (error.status === 413) return { code: 'IMPORT_FILE_TOO_LARGE' as const }
  if (error.error.includes('Legacy .xls')) {
    return { code: 'IMPORT_LEGACY_XLS_UNSUPPORTED' as const }
  }
  return { code: 'IMPORT_FILE_TYPE_UNSUPPORTED' as const }
}

export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return errorResponse(
        request,
        { error: 'Unauthorized' },
        { status: 401, issue: { code: 'UNAUTHORIZED' } }
      )
    }

    // Station 1.9b: a company screen refuses a branch-limited person before
    // the request is read (B7). The file is read and parsed outside the tenant
    // transaction, so the refusal opens a short transaction that loads the
    // scope and nothing else.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })

    const formData = await request.formData()
    const file = formData.get('file') as File
    const entityName = formData.get('entity') as string
    const mode = (formData.get('mode') as string) || 'insert'

    if (!file || !entityName) {
      return errorResponse(
        request,
        { error: 'File and entity are required' },
        { status: 400, issue: { code: 'IMPORT_FILE_REQUIRED' } }
      )
    }

    const entityConfig = getEntityConfig(entityName)
    if (!entityConfig) {
      return errorResponse(
        request,
        { error: `Unknown entity: ${entityName}` },
        {
          status: 400,
          issue: { code: 'IMPORT_ENTITY_UNKNOWN', params: { entity: entityName } },
        }
      )
    }

    if (!entityConfig.importable) {
      return errorResponse(
        request,
        { error: `Import not supported for: ${entityName}` },
        {
          status: 400,
          issue: { code: 'IMPORT_ENTITY_NOT_SUPPORTED', params: { entity: entityName } },
        }
      )
    }

    const permError = requirePermission(session, entityConfig.permission as Parameters<typeof requirePermission>[1])
    if (permError) return permError

    // The size and the file name are checked before the bytes are read.
    const uploadError = checkImportUpload(file)
    if (uploadError) {
      return errorResponse(
        request,
        { error: uploadError.error, ...(uploadError.code ? { code: uploadError.code } : {}) },
        { status: uploadError.status, issue: importFileIssue(uploadError) }
      )
    }

    // The real type comes from the bytes, never from the file name or the MIME type.
    const fileBytes = await file.arrayBuffer()
    const typeError = checkImportFileType(file, new Uint8Array(fileBytes))
    if (typeError) {
      return errorResponse(
        request,
        { error: typeError.error, ...(typeError.code ? { code: typeError.code } : {}) },
        { status: typeError.status, issue: importFileIssue(typeError) }
      )
    }

    const businessType = session.user.businessType || undefined

    // Parse file
    let rawRows: Record<string, string>[]
    const fileName = file.name.toLowerCase()

    try {
      if (fileName.endsWith('.xlsx') || fileName.endsWith('.xls')) {
        rawRows = await parseXlsx(fileBytes, entityConfig.name === 'customers' ? { businessType } : undefined)
      } else if (fileName.endsWith('.csv')) {
        // The CSV is decoded from the bytes that were already read and checked.
        const text = new TextDecoder().decode(fileBytes)
        rawRows = entityConfig.name === 'customers' ? await parseCustomerCsv(text, businessType) : parseCsv(text)
      } else {
        return errorResponse(
          request,
          { error: 'Unsupported file format. Use CSV or XLSX.' },
          { status: 400, issue: { code: 'IMPORT_FILE_TYPE_UNSUPPORTED' } }
        )
      }
    } catch (error) {
      if (error instanceof ImportFileError) {
        return errorResponse(
          request,
          { error: error.message },
          { status: 400, issue: { code: 'IMPORT_FILE_PARSE_FAILED' } }
        )
      }
      logError('import-preview-file-parse', error, {
        errorSource: 'system',
        context: { fileName, entity: entityName, fileSize: file.size }
      })
      return errorResponse(
        request,
        { error: 'Failed to parse file. Check file format and content.' },
        { status: 400, issue: { code: 'IMPORT_FILE_PARSE_FAILED' } }
      )
    }

    if (rawRows.length === 0) {
      return errorResponse(
        request,
        { error: 'File contains no data rows' },
        { status: 400, issue: { code: 'IMPORT_FILE_EMPTY' } }
      )
    }

    // Map columns — use custom mapping if provided, otherwise auto-detect
    const headers = Object.keys(rawRows[0])
    const customMappingStr = formData.get('columnMapping') as string | null
    let columnMapping: Record<string, string>
    if (customMappingStr) {
      try {
        columnMapping = JSON.parse(customMappingStr)
      } catch {
        return errorResponse(
          request,
          { error: 'Invalid column mapping format' },
          { status: 400, issue: { code: 'IMPORT_COLUMN_MAPPING_INVALID' } }
        )
      }
    } else {
      columnMapping = mapColumns(headers, entityConfig, businessType)
    }

    if (entityName === 'customers' && (protectedPolicyFields(rawRows[0], columnMapping ?? {}) ||
        rawRows.some(row => protectedPolicyFields(row)))) {
      const policyRefusal = customerRefusal(request, new CustomerError('CUSTOMER_CREDIT_FORBIDDEN'))
      if (policyRefusal) return policyRefusal
    }

    // Validate rows
    const validation = validateRows(rawRows, entityConfig, columnMapping, mode as 'insert' | 'update', businessType)

    // Resolve lookups and check duplicates server-side
    const lookupFields = getImportFields(entityConfig, businessType).filter(f => f.type === 'lookup' && f.lookup)
    const lookupWarnings: { row: number; column: string; message: string }[] = []
    const duplicateWarnings: { row: number; column: string; message: string }[] = []

    await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // Initialize LookupCache with schema resolver
      const lookupCache = new LookupCache(
        getSchemaTable,
        {
          ttl: 10 * 60 * 1000, // 10 minutes for import operations
          batchSize: 500
        }
      )

      // Pre-resolve all lookups using batch resolution
      const lookupConfigs = new Map<string, LookupConfig>()
      const lookupValues = new Map<string, Set<string>>()
      
      for (const field of lookupFields) {
        const lookup = field.lookup!
        const config: LookupConfig = {
          tenantId: session.user.tenantId,
          entity: lookup.entity,
          table: lookup.table,
          matchField: lookup.matchField,
          valueField: lookup.valueField
        }
        lookupConfigs.set(field.key, config)
        
        // Collect all values for this lookup field
        if (!lookupValues.has(field.key)) {
          lookupValues.set(field.key, new Set())
        }
        for (const row of [...validation.validRows, ...validation.invalidRows]) {
          const val = row.data[field.key] as string
          if (val && val.trim()) {
            lookupValues.get(field.key)!.add(val)
          }
        }
      }

      // Batch resolve all lookup values
      const resolvedLookups = new Map<string, Map<string, string>>()
      for (const [fieldKey, config] of Array.from(lookupConfigs.entries())) {
        const values = Array.from(lookupValues.get(fieldKey) || [])
        if (values.length > 0) {
          try {
            const resolved = await lookupCache.getBatch(config, values, db)
            resolvedLookups.set(fieldKey, resolved)
            // Log statistics for large batches
            if (values.length > 50) {
              console.log(`LookupCache: Resolved ${resolved.size}/${values.length} values for ${config.table}`)
            }
          } catch (error) {
            logError('import-preview-lookup', error, {
              errorSource: 'system',
              context: { entity: entityName, field: fieldKey, table: config.table, valueCount: values.length }
            })
            // Initialize empty map on error - will show warnings for all values
            resolvedLookups.set(fieldKey, new Map())
          }
        } else {
          resolvedLookups.set(fieldKey, new Map())
        }
      }

      // Check each row for missing lookups
      for (const field of lookupFields) {
        const resolvedMap = resolvedLookups.get(field.key)
        if (!resolvedMap) continue

        const missingValues = new Set<string>()
        for (const row of validation.validRows) {
          const val = row.data[field.key] as string
          if (!val) continue
          const normalizedValue = val.toLowerCase().trim()
          const resolved = resolvedMap.get(normalizedValue)
          if (!resolved && !missingValues.has(normalizedValue)) {
            missingValues.add(normalizedValue)
            lookupWarnings.push({
              row: row.rowIndex,
              column: field.label,
              message: `"${val}" not found in ${field.lookup!.entity} — will be auto-created`,
            })
          }
        }
      }

      // Check compatible models (items only) — makes/models missing from the shared catalog are not created; their compatibility links are skipped
      if (entityName === 'items') {
        const allMakes = await db.select({ id: schema.vehicleMakes.id, name: schema.vehicleMakes.name })
          .from(schema.vehicleMakes)
        const makesSet = new Map<string, string>()
        for (const m of allMakes) makesSet.set(m.name.toLowerCase(), m.id)

        const allModels = await db.select({ id: schema.vehicleModels.id, name: schema.vehicleModels.name, makeId: schema.vehicleModels.makeId })
          .from(schema.vehicleModels)
        const makeIdToName = new Map<string, string>()
        for (const m of allMakes) makeIdToName.set(m.id, m.name.toLowerCase())
        const modelsSet = new Map<string, Map<string, string>>()
        for (const m of allModels) {
          const makeName = makeIdToName.get(m.makeId)
          if (makeName) {
            if (!modelsSet.has(makeName)) modelsSet.set(makeName, new Map())
            modelsSet.get(makeName)!.set(m.name.toLowerCase(), m.id)
          }
        }

        for (const row of validation.validRows) {
          const compatRaw = row.data.compatibleModels as string || ''
          const separateMake = row.data.compatibleMake as string || ''
          // Build entries from combined + separate columns
          const entries: string[] = []
          if (compatRaw.trim()) entries.push(...compatRaw.split(';').map(s => s.trim()).filter(Boolean))
          if (separateMake.trim()) {
            const makes = separateMake.split(';').map(s => s.trim()).filter(Boolean)
            const models = (row.data.compatibleModel as string || '').split(';').map(s => s.trim())
            makes.forEach((make, i) => {
              const model = models[i] || ''
              entries.push(model ? `${make} ${model}` : make)
            })
          }

          for (const entry of entries) {
            // Strip year range from end
            const rest = entry.replace(/\s+\d{4}\s*[-–]\s*\d{4}$/, '').replace(/\s+\d{4}$/, '').trim()
            const parts = rest.split(/\s+/)
            const makeName = parts[0] || ''
            const modelName = parts.slice(1).join(' ') || ''

            if (makeName && !makesSet.has(makeName.toLowerCase())) {
              lookupWarnings.push({
                row: row.rowIndex,
                column: 'Compatible Models',
                message: `Make "${makeName}" is not in the vehicle catalog — the compatibility link will be skipped`,
              })
              // Add to set so we don't warn again for same make
              makesSet.set(makeName.toLowerCase(), 'pending')
            }
            if (modelName && makesSet.has(makeName.toLowerCase())) {
              const modelMap = modelsSet.get(makeName.toLowerCase())
              if (!modelMap || !modelMap.has(modelName.toLowerCase())) {
                lookupWarnings.push({
                  row: row.rowIndex,
                  column: 'Compatible Models',
                  message: `Model "${modelName}" (${makeName}) is not in the vehicle catalog — the compatibility link will be skipped`,
                })
                // Track to avoid duplicate warnings
                if (!modelsSet.has(makeName.toLowerCase())) modelsSet.set(makeName.toLowerCase(), new Map())
                modelsSet.get(makeName.toLowerCase())!.set(modelName.toLowerCase(), 'pending')
              }
            }
          }
        }
      }

      // Check for duplicates in insert mode
      if (mode === 'insert' && entityConfig.uniqueMatchFields) {
        for (const matchField of entityConfig.uniqueMatchFields) {
          const importField = getImportFields(entityConfig, businessType).find(f => f.key === matchField)
          if (!importField) continue

          const allValues = new Set<string>()
          for (const row of validation.validRows) {
            const val = row.data[matchField] as string
            if (val) allValues.add(val)
          }

          if (allValues.size === 0) continue

          const schemaTable = getSchemaTable(entityConfig.table)
          if (!schemaTable) continue

          const dbField = schemaTable[matchField as keyof typeof schemaTable]
          if (!dbField) continue

          const existingValues = await db
            .select({ value: dbField })
            .from(schemaTable)
            .where(sql`${dbField} IN ${Array.from(allValues)}`)

          const existingSet = new Set((existingValues as { value: string }[]).map(r => String(r.value).toLowerCase()))

          for (const row of validation.validRows) {
            const val = row.data[matchField] as string
            if (val && existingSet.has(val.toLowerCase())) {
              duplicateWarnings.push({
                row: row.rowIndex,
                column: importField.label,
                message: `${importField.label} "${val}" already exists — will be skipped in insert mode`,
              })
            }
          }
        }
      }
    })

    // Build preview response — lookup warnings are NOT errors (auto-created during import)
    const previewRows = [...validation.validRows, ...validation.invalidRows]
      .sort((a, b) => a.rowIndex - b.rowIndex)
      .slice(0, 100) // Show first 100 rows in preview
      .map(row => ({
        row: row.rowIndex,
        status: row.errors.length > 0 ? 'error' as const : 'valid' as const,
        data: row.data,
        errors: row.errors,
        warnings: [
          ...row.warnings,
          ...lookupWarnings.filter(w => w.row === row.rowIndex),
          ...duplicateWarnings.filter(w => w.row === row.rowIndex),
        ],
      }))

    return NextResponse.json({
      totalRows: validation.totalRows,
      validRows: validation.validCount,
      errorRows: validation.errorCount,
      columns: Object.keys(columnMapping),
      mappedColumns: columnMapping,
      preview: previewRows,
      errors: validation.errors,
      warnings: [...validation.warnings, ...lookupWarnings, ...duplicateWarnings],
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/import/preview', error)
    return errorResponse(
      request,
      { error: 'Import preview failed' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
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

import { CustomerError, customerRefusal, protectedPolicyFields } from '@/lib/customers/policy'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { getEntityConfig } from '@/lib/import-export/entity-config'
import { parseCsv, parseCustomerCsv, parseXlsx, mapColumns, validateRows, checkImportUpload, checkImportFileType, ImportFileError } from '@/lib/import-export/import-utils'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { createJob, getJob, updateJob } from '@/lib/import-export/import-job-store'
import { runImportJob } from '@/lib/import-export/run-import-job'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { withTenant } from '@/lib/db'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { randomUUID } from 'crypto'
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

    // Station 1.9b: the import screen has no branch dimension, so it is a
    // company screen: a scoped person is refused before anything is read or
    // written (B7, OD-3). The check opens its own tenant transaction, because
    // this handler runs no transaction of its own.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })

    const formData = await request.formData()
    const file = formData.get('file') as File
    const entityName = formData.get('entity') as string
    const mode = (formData.get('mode') as string) || 'insert'
    const skipErrors = formData.get('skipErrors') === 'true'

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

    const quotaError = await requireQuota(session.user.tenantId, 'file')
    if (quotaError) return quotaError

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

    // Parse file synchronously before returning response
    let rawRows: Record<string, string>[]
    const fileName = file.name.toLowerCase()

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

    if (rawRows.length === 0) {
      return errorResponse(
        request,
        { error: 'File contains no data rows' },
        { status: 400, issue: { code: 'IMPORT_FILE_EMPTY' } }
      )
    }

    // Map columns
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

    if (!skipErrors && validation.errorCount > 0) {
      return errorResponse(
        request,
        {
          error: `${validation.errorCount} rows have validation errors. Fix them or enable "Skip invalid rows".`,
          errors: validation.errors.slice(0, 20),
        },
        {
          status: 400,
          issue: { code: 'IMPORT_ROWS_INVALID', params: { count: validation.errorCount } },
        }
      )
    }

    if (validation.validRows.length === 0) {
      return errorResponse(
        request,
        { error: 'No valid rows to import' },
        { status: 400, issue: { code: 'IMPORT_NO_VALID_ROWS' } }
      )
    }

    // Create job and return immediately
    const jobId = randomUUID()
    const tenantId = session.user.tenantId
    const userId = session.user.id

    createJob({
      jobId,
      tenantId,
      userId,
      entityName,
      status: 'processing',
      total: validation.validRows.length,
      processed: 0,
      imported: 0,
      skipped: 0,
      autoCreated: 0,
      errors: [],
      warnings: [],
      startedAt: Date.now(),
    })

    // Kick off background processing (detached — no await)
    runImportJob({
      jobId,
      tenantId,
      userId,
      entityName,
      entityConfig,
      businessType,
      validRows: validation.validRows,
      mode: mode as 'insert' | 'update',
      skipErrors,
    }).catch((err) => {
      console.error('[ImportJob] Unhandled error:', err)
      updateJob(jobId, {
        status: 'error',
        errorMessage: 'Internal error',
        issue: { code: 'IMPORT_FAILED' },
        completedAt: Date.now(),
      })
      broadcastAccountChange(userId, 'import-job', 'updated', jobId, {
        ...getJob(jobId),
        status: 'error',
        errorMessage: 'Internal error',
        issue: { code: 'IMPORT_FAILED' },
      })
      logError('import-job-unhandled', err, { errorSource: 'system', context: { jobId, entityName } })
    })

    return NextResponse.json({ jobId })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    if (error instanceof ImportFileError) {
      return errorResponse(
        request,
        { error: error.message },
        { status: 400, issue: { code: 'IMPORT_FILE_PARSE_FAILED' } }
      )
    }
    logError('api/import/execute', error)
    return errorResponse(
      request,
      { error: 'Import failed to start' },
      { status: 500, issue: { code: 'IMPORT_FAILED' } }
    )
  }
}

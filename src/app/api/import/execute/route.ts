import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { getEntityConfig } from '@/lib/import-export/entity-config'
import { parseCsv, parseXlsx, mapColumns, validateRows, checkImportUpload, checkImportFileType, ImportFileError } from '@/lib/import-export/import-utils'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { createJob, getJob, updateJob } from '@/lib/import-export/import-job-store'
import { runImportJob } from '@/lib/import-export/run-import-job'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { withTenant } from '@/lib/db'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { randomUUID } from 'crypto'

export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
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
      return NextResponse.json({ error: 'File and entity are required' }, { status: 400 })
    }

    const entityConfig = getEntityConfig(entityName)
    if (!entityConfig) {
      return NextResponse.json({ error: `Unknown entity: ${entityName}` }, { status: 400 })
    }

    if (!entityConfig.importable) {
      return NextResponse.json({ error: `Import not supported for: ${entityName}` }, { status: 400 })
    }

    const permError = requirePermission(session, entityConfig.permission as Parameters<typeof requirePermission>[1])
    if (permError) return permError

    // The size and the file name are checked before the bytes are read.
    const uploadError = checkImportUpload(file)
    if (uploadError) {
      return NextResponse.json(
        { error: uploadError.error, ...(uploadError.code ? { code: uploadError.code } : {}) },
        { status: uploadError.status }
      )
    }

    const quotaError = await requireQuota(session.user.tenantId, 'file')
    if (quotaError) return quotaError

    // The real type comes from the bytes, never from the file name or the MIME type.
    const fileBytes = await file.arrayBuffer()
    const typeError = checkImportFileType(file, new Uint8Array(fileBytes))
    if (typeError) {
      return NextResponse.json(
        { error: typeError.error, ...(typeError.code ? { code: typeError.code } : {}) },
        { status: typeError.status }
      )
    }

    const businessType = session.user.businessType || undefined

    // Parse file synchronously before returning response
    let rawRows: Record<string, string>[]
    const fileName = file.name.toLowerCase()

    if (fileName.endsWith('.xlsx') || fileName.endsWith('.xls')) {
      rawRows = await parseXlsx(fileBytes)
    } else if (fileName.endsWith('.csv')) {
      // The CSV is decoded from the bytes that were already read and checked.
      const text = new TextDecoder().decode(fileBytes)
      rawRows = parseCsv(text)
    } else {
      return NextResponse.json({ error: 'Unsupported file format. Use CSV or XLSX.' }, { status: 400 })
    }

    if (rawRows.length === 0) {
      return NextResponse.json({ error: 'File contains no data rows' }, { status: 400 })
    }

    // Map columns
    const headers = Object.keys(rawRows[0])
    const customMappingStr = formData.get('columnMapping') as string | null
    let columnMapping: Record<string, string>
    if (customMappingStr) {
      try {
        columnMapping = JSON.parse(customMappingStr)
      } catch {
        return NextResponse.json({ error: 'Invalid column mapping format' }, { status: 400 })
      }
    } else {
      columnMapping = mapColumns(headers, entityConfig, businessType)
    }

    // Validate rows
    const validation = validateRows(rawRows, entityConfig, columnMapping, mode as 'insert' | 'update', businessType)

    if (!skipErrors && validation.errorCount > 0) {
      return NextResponse.json({
        error: `${validation.errorCount} rows have validation errors. Fix them or enable "Skip invalid rows".`,
        errors: validation.errors.slice(0, 20),
      }, { status: 400 })
    }

    if (validation.validRows.length === 0) {
      return NextResponse.json({ error: 'No valid rows to import' }, { status: 400 })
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
      updateJob(jobId, { status: 'error', errorMessage: 'Internal error', completedAt: Date.now() })
      broadcastAccountChange(userId, 'import-job', 'updated', jobId, {
        ...getJob(jobId),
        status: 'error',
        errorMessage: 'Internal error',
      })
      logError('import-job-unhandled', err, { errorSource: 'system', context: { jobId, entityName } })
    })

    return NextResponse.json({ jobId })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    if (error instanceof ImportFileError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    logError('api/import/execute', error)
    console.error('POST /api/import/execute error:', error)
    return NextResponse.json({ error: 'Import failed to start' }, { status: 500 })
  }
}

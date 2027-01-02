import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { getEntityConfig, getImportFields } from '@/lib/import-export/entity-config'
import { parseCsv, parseCustomerCsv, parseXlsx, mapColumns, checkImportUpload, checkImportFileType, ImportFileError } from '@/lib/import-export/import-utils'
import { logError } from '@/lib/ai/error-logger'
import { requirePermission, type Permission } from '@/lib/auth/roles'
import { errorResponse } from '@/lib/errors/response'

/**
 * The descriptor of the refusal of an uploaded file (station 2.6g-rest).
 *
 * The upload check and the type check answer with the same shape, so the
 * reason of the refusal is read from the status and the code of the check.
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

    const formData = await request.formData()
    const file = formData.get('file') as File
    const entityName = formData.get('entity') as string

    if (!file || !entityName) {
      return errorResponse(
        request,
        { error: 'File and entity are required' },
        { status: 400, issue: { code: 'IMPORT_FILE_REQUIRED' } }
      )
    }

    const entityConfig = getEntityConfig(entityName)
    if (!entityConfig || !entityConfig.importable) {
      return errorResponse(
        request,
        { error: `Import not supported for: ${entityName}` },
        {
          status: 400,
          issue: { code: 'IMPORT_ENTITY_NOT_SUPPORTED', params: { entity: entityName } },
        }
      )
    }

    // Check entity-specific permission
    const permError = requirePermission(session, entityConfig.permission as Permission)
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

    // Parse file to get headers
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
          { error: 'Unsupported file format' },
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
      logError('import-parse-headers-file-parse', error, {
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

    const headers = Object.keys(rawRows[0])
    const suggestedMapping = mapColumns(headers, entityConfig, businessType)
    const importFields = getImportFields(entityConfig, businessType)

    // Return first few sample values per column for user context
    const sampleData: Record<string, string[]> = {}
    for (const header of headers) {
      sampleData[header] = rawRows
        .slice(0, 3)
        .map(r => r[header] || '')
        .filter(v => v !== '')
    }

    return NextResponse.json({
      headers,
      suggestedMapping,
      rowCount: rawRows.length,
      sampleData,
      fields: importFields.map(f => ({
        key: f.key,
        label: f.label,
        type: f.type,
        required: !!f.required,
      })),
    })
  } catch (error) {
    console.error('POST /api/import/parse-headers error:', error)
    return errorResponse(
      request,
      { error: 'Failed to parse file headers' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
}

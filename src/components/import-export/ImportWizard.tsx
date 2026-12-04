'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import {
  Upload, FileSpreadsheet, FileText, Check,
  AlertCircle, CheckCircle, ChevronLeft, ChevronRight, Loader2,
  ArrowRight, Link2Off,
} from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/toast'
import { getEntityConfig, getImportableEntities, getImportFields } from '@/lib/import-export/entity-config'
import { useDataChange } from '@/hooks/useWebSocket'

interface ImportWizardProps {
  isOpen: boolean
  onClose: () => void
  defaultEntity?: string
  onComplete?: () => void
}

interface PreviewRow {
  row: number
  status: 'valid' | 'error'
  data: Record<string, unknown>
  errors: { column: string; message: string }[]
  warnings: { column: string; message: string }[]
}

interface PreviewData {
  totalRows: number
  validRows: number
  errorRows: number
  columns: string[]
  mappedColumns: Record<string, string>
  preview: PreviewRow[]
  errors: { row: number; column: string; message: string; value: unknown }[]
  warnings: { row: number; column: string; message: string }[]
}

interface ImportResult {
  success: boolean
  imported: number
  skipped: number
  autoCreated?: number
  errors: { row: number; message: string }[]
  warnings: { row: number; message: string }[]
}

interface ParseHeadersResult {
  headers: string[]
  suggestedMapping: Record<string, string>
  rowCount: number
  sampleData: Record<string, string[]>
  fields: { key: string; label: string; type: string; required: boolean }[]
}

interface ImportProgress {
  processed: number
  total: number
  imported: number
  skipped: number
  autoCreated: number
  errors: { row: number; message: string }[]
  warnings: { row: number; message: string }[]
  status: 'processing' | 'done' | 'error'
  errorMessage?: string
}

type Step = 'select' | 'upload' | 'mapping' | 'preview' | 'importing' | 'result'

export function ImportWizard({ isOpen, onClose, defaultEntity, onComplete }: ImportWizardProps) {
  const [step, setStep] = useState<Step>('select')
  const [entity, setEntity] = useState(defaultEntity || '')
  const [mode, setMode] = useState<'insert' | 'update'>('insert')
  const [file, setFile] = useState<File | null>(null)
  const [previewData, setPreviewData] = useState<PreviewData | null>(null)
  const [importResult, setImportResult] = useState<ImportResult | null>(null)
  const [skipErrors, setSkipErrors] = useState(true)
  const [loading, setLoading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Column mapping state
  const [headerData, setHeaderData] = useState<ParseHeadersResult | null>(null)
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({})

  // Background job state
  const [jobId, setJobId] = useState<string | null>(null)
  const [importProgress, setImportProgress] = useState<ImportProgress>({
    processed: 0,
    total: 0,
    imported: 0,
    skipped: 0,
    autoCreated: 0,
    errors: [],
    warnings: [],
    status: 'processing',
  })
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const jobCompleteHandled = useRef(false)

  const importableEntities = getImportableEntities()
  const entityConfig = entity ? getEntityConfig(entity) : null

  // WebSocket listener for import progress
  useDataChange('import-job', (event) => {
    if (!jobId || event.id !== jobId) return
    const d = event.data as {
      status: 'processing' | 'done' | 'error'
      processed: number
      total: number
      imported: number
      skipped: number
      autoCreated: number
      errors: { row: number; message: string }[]
      warnings?: { row: number; message: string }[]
      errorMessage?: string
    }
    if (!d) return

    setImportProgress({
      processed: d.processed,
      total: d.total,
      imported: d.imported,
      skipped: d.skipped,
      autoCreated: d.autoCreated,
      errors: d.errors,
      warnings: d.warnings ?? [],
      status: d.status,
      errorMessage: d.errorMessage,
    })

    if (d.status === 'done' || d.status === 'error') {
      handleJobComplete({ ...d, status: d.status })
    }
  }, [jobId])

  // Polling fallback when on 'importing' step
  useEffect(() => {
    if (step !== 'importing' || !jobId) return
    jobCompleteHandled.current = false

    pollIntervalRef.current = setInterval(async () => {
      if (jobCompleteHandled.current) return
      try {
        const res = await fetch(`/api/import/jobs/${jobId}`)
        if (!res.ok) return
        const d = await res.json()
        setImportProgress({
          processed: d.processed,
          total: d.total,
          imported: d.imported,
          skipped: d.skipped,
          autoCreated: d.autoCreated,
          errors: d.errors,
          warnings: d.warnings ?? [],
          status: d.status,
          errorMessage: d.errorMessage,
        })
        if (d.status === 'done' || d.status === 'error') {
          handleJobComplete(d)
        }
      } catch {
        // Silent — next poll will retry
      }
    }, 2000)

    return () => {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current)
        pollIntervalRef.current = null
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, jobId])

  function handleJobComplete(d: {
    status: 'done' | 'error'
    imported?: number
    skipped?: number
    autoCreated?: number
    errors?: { row: number; message: string }[]
    warnings?: { row: number; message: string }[]
    errorMessage?: string
  }) {
    // Guard against double-completion from WS + polling firing simultaneously
    if (jobCompleteHandled.current) return
    jobCompleteHandled.current = true

    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current)
      pollIntervalRef.current = null
    }
    setLoading(false)

    if (d.status === 'error') {
      toast.error(d.errorMessage || 'Import failed')
      setStep('preview')
      return
    }

    setImportResult({
      success: true,
      imported: d.imported || 0,
      skipped: d.skipped || 0,
      autoCreated: d.autoCreated || 0,
      errors: d.errors || [],
      warnings: d.warnings || [],
    })
    setStep('result')
    toast.success(`Import complete: ${d.imported || 0} records imported${(d.skipped || 0) > 0 ? `, ${d.skipped} skipped` : ''}`)
    onComplete?.()
  }

  function handleClose() {
    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current)
    setStep('select')
    setEntity(defaultEntity || '')
    setMode('insert')
    setFile(null)
    setPreviewData(null)
    setImportResult(null)
    setSkipErrors(true)
    setLoading(false)
    setHeaderData(null)
    setColumnMapping({})
    setJobId(null)
    setImportProgress({ processed: 0, total: 0, imported: 0, skipped: 0, autoCreated: 0, errors: [], warnings: [], status: 'processing' })
    onClose()
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    if (f) {
      const ext = f.name.toLowerCase()
      if (!ext.endsWith('.csv') && !ext.endsWith('.xlsx')) {
        toast.error('Please upload a CSV or XLSX file')
        return
      }
      setFile(f)
    }
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault()
    const f = e.dataTransfer.files?.[0]
    if (f) {
      const ext = f.name.toLowerCase()
      if (!ext.endsWith('.csv') && !ext.endsWith('.xlsx')) {
        toast.error('Please upload a CSV or XLSX file')
        return
      }
      setFile(f)
    }
  }

  async function downloadTemplate(format: 'csv' | 'xlsx') {
    try {
      const res = await fetch(`/api/export/template?entity=${entity}&format=${format}`)
      if (!res.ok) {
        toast.error('Failed to download template')
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${entity}_template.${format}`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } catch {
      toast.error('Failed to download template')
    }
  }

  // Parse headers and get auto-mapping suggestions
  const handleParseHeaders = useCallback(async () => {
    if (!file || !entity) return
    setLoading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('entity', entity)

      const res = await fetch('/api/import/parse-headers', { method: 'POST', body: formData })
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Failed to parse file' }))
        toast.error(err.error || 'Failed to parse file')
        return
      }

      const data: ParseHeadersResult = await res.json()
      setHeaderData(data)

      // Initialize column mapping from suggestions
      const initialMapping: Record<string, string> = {}
      for (const header of data.headers) {
        initialMapping[header] = data.suggestedMapping[header] || ''
      }
      setColumnMapping(initialMapping)
      setStep('mapping')
    } catch {
      toast.error('Failed to parse file headers')
    } finally {
      setLoading(false)
    }
  }, [file, entity])

  const handlePreview = useCallback(async () => {
    if (!file || !entity) return
    setLoading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('entity', entity)
      formData.append('mode', mode)

      // Send custom column mapping (only mapped columns)
      const activeMapping: Record<string, string> = {}
      for (const [header, fieldKey] of Object.entries(columnMapping)) {
        if (fieldKey) activeMapping[header] = fieldKey
      }
      formData.append('columnMapping', JSON.stringify(activeMapping))

      const res = await fetch('/api/import/preview', { method: 'POST', body: formData })
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Preview failed' }))
        toast.error(err.error || 'Preview failed')
        return
      }

      const data = await res.json()
      setPreviewData(data)
      setStep('preview')
    } catch {
      toast.error('Preview failed')
    } finally {
      setLoading(false)
    }
  }, [file, entity, mode, columnMapping])

  async function handleImport() {
    if (!file || !entity) return
    setLoading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('entity', entity)
      formData.append('mode', mode)
      formData.append('skipErrors', String(skipErrors))

      // Send custom column mapping
      const activeMapping: Record<string, string> = {}
      for (const [header, fieldKey] of Object.entries(columnMapping)) {
        if (fieldKey) activeMapping[header] = fieldKey
      }
      formData.append('columnMapping', JSON.stringify(activeMapping))

      const res = await fetch('/api/import/execute', { method: 'POST', body: formData })
      const data = await res.json()

      if (!res.ok) {
        toast.error(data.error || 'Import failed to start')
        setLoading(false)
        return
      }

      // Server returned { jobId } — switch to importing step
      setJobId(data.jobId)
      setImportProgress({
        processed: 0,
        total: previewData?.validRows || 0,
        imported: 0,
        skipped: 0,
        autoCreated: 0,
        errors: [],
        warnings: [],
        status: 'processing',
      })
      setStep('importing')
      // Loading stays true — will be cleared by handleJobComplete
    } catch {
      toast.error('Import failed to start. Please try again.')
      setLoading(false)
    }
  }

  // Column mapping helpers
  function updateMapping(header: string, fieldKey: string) {
    setColumnMapping(prev => ({ ...prev, [header]: fieldKey }))
  }

  function getMappedFieldKeys(): Set<string> {
    return new Set(Object.values(columnMapping).filter(v => v !== ''))
  }

  function getUnmappedRequiredFields(): { key: string; label: string }[] {
    if (!headerData) return []
    const mapped = getMappedFieldKeys()
    return headerData.fields
      .filter(f => f.required && !mapped.has(f.key))
      .map(f => ({ key: f.key, label: f.label }))
  }

  function getDuplicateMappings(): string[] {
    const counts: Record<string, number> = {}
    for (const fieldKey of Object.values(columnMapping)) {
      if (fieldKey) {
        counts[fieldKey] = (counts[fieldKey] || 0) + 1
      }
    }
    return Object.keys(counts).filter(k => counts[k] > 1)
  }

  function canProceedFromMapping(): boolean {
    if (mode === 'insert') {
      const unmappedRequired = getUnmappedRequiredFields()
      if (unmappedRequired.length > 0) return false
    }
    const duplicates = getDuplicateMappings()
    if (duplicates.length > 0) return false
    // At least one column must be mapped
    const mapped = getMappedFieldKeys()
    return mapped.size > 0
  }

  function renderStepIndicator() {
    const steps: { key: Step; label: string }[] = [
      { key: 'select', label: 'Setup' },
      { key: 'upload', label: 'Upload' },
      { key: 'mapping', label: 'Map' },
      { key: 'preview', label: 'Preview' },
      { key: 'importing', label: 'Import' },
      { key: 'result', label: 'Done' },
    ]
    const currentIdx = steps.findIndex(s => s.key === step)

    return (
      <div className="flex flex-wrap items-center gap-1 mb-4">
        {steps.map((s, i) => (
          <div key={s.key} className="flex items-center">
            <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
              i < currentIdx ? 'bg-pp-success-soft text-pp-success' :
              i === currentIdx ? 'bg-pp-info-soft text-pp-primary' :
              'bg-pp-surface-2 text-pp-fg-muted'
            }`}>
              {i < currentIdx ? <Check size={12} /> : <span>{i + 1}</span>}
              {s.label}
            </div>
            {i < steps.length - 1 && (
              <ChevronRight size={14} className="mx-0.5 text-pp-fg-muted rtl:-scale-x-100" />
            )}
          </div>
        ))}
      </div>
    )
  }

  function renderSelectStep() {
    return (
      <div className="space-y-4">
        {renderStepIndicator()}

        {!defaultEntity && (
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1.5">Data Type</label>
            <select
              value={entity}
              onChange={(e) => setEntity(e.target.value)}
              className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
            >
              <option value="">Select data type...</option>
              {importableEntities.map(e => (
                <option key={e.name} value={e.name}>{e.label}</option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1.5">Import Mode</label>
          <div className="space-y-2">
            <label className={`flex items-start gap-3 p-3 rounded border-2 cursor-pointer transition-all ${
              mode === 'insert'
                ? 'border-pp-primary bg-pp-info-soft'
                : 'border-pp-border hover:border-pp-border'
            }`}>
              <input
                type="radio"
                checked={mode === 'insert'}
                onChange={() => setMode('insert')}
                className="mt-0.5"
              />
              <div>
                <div className="text-sm font-medium text-pp-fg">Insert new records</div>
                <div className="text-xs text-pp-fg-muted">Create new records from the file data</div>
              </div>
            </label>
            <label className={`flex items-start gap-3 p-3 rounded border-2 cursor-pointer transition-all ${
              mode === 'update'
                ? 'border-pp-primary bg-pp-info-soft'
                : 'border-pp-border hover:border-pp-border'
            }`}>
              <input
                type="radio"
                checked={mode === 'update'}
                onChange={() => setMode('update')}
                className="mt-0.5"
              />
              <div>
                <div className="text-sm font-medium text-pp-fg">Update existing records</div>
                <div className="text-xs text-pp-fg-muted">
                  Match by {entityConfig?.uniqueMatchFields?.join(' or ') || 'ID'} and update fields
                </div>
              </div>
            </label>
          </div>
        </div>

        {entity && (
          <div className="p-3 bg-pp-surface-2 rounded border border-pp-border">
            <div className="text-sm font-medium text-pp-fg-soft mb-2">Download Template</div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => downloadTemplate('xlsx')}
                className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-xs bg-pp-surface border-pp-border text-pp-fg hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
              >
                <FileSpreadsheet size={14} />
                Excel Template
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => downloadTemplate('csv')}
                className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-xs bg-pp-surface border-pp-border text-pp-fg hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
              >
                <FileText size={14} />
                CSV Template
              </Button>
            </div>
          </div>
        )}
      </div>
    )
  }

  function renderUploadStep() {
    return (
      <div className="space-y-4">
        {renderStepIndicator()}

        <div
          onDrop={handleDrop}
          onDragOver={(e) => e.preventDefault()}
          className={`border-2 border-dashed rounded p-8 text-center transition-colors ${
            file
              ? 'border-pp-success bg-pp-success-soft'
              : 'border-pp-border hover:border-pp-primary'
          }`}
        >
          {file ? (
            <div className="space-y-2">
              <CheckCircle size={40} className="mx-auto text-pp-success" />
              <div className="text-sm font-medium text-pp-fg">{file.name}</div>
              <div className="text-xs text-pp-fg-muted">
                {(file.size / 1024).toFixed(1)} KB
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => { setFile(null); if (fileInputRef.current) fileInputRef.current.value = '' }}
                className="h-auto min-h-[44px] xl:min-h-0 text-xs text-pp-danger hover:underline hover:bg-pp-danger-soft dark:hover:bg-pp-danger-soft hover:text-pp-danger dark:hover:text-pp-danger"
              >
                Remove
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <Upload size={40} className="mx-auto text-pp-fg-muted" />
              <div className="text-sm text-pp-fg-soft">
                Drag & drop a CSV or Excel file here
              </div>
              <div className="text-xs text-pp-fg-muted">or</div>
              <Button
                type="button"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                className="h-auto min-h-[44px] xl:min-h-0 px-4 py-1.5 text-sm text-pp-primary border-pp-primary bg-pp-surface hover:bg-pp-info-soft dark:bg-transparent dark:text-pp-primary dark:border-pp-primary dark:hover:bg-pp-info-soft active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
              >
                Browse files
              </Button>
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx"
            onChange={handleFileChange}
            className="hidden"
          />
        </div>

        <div className="text-xs text-pp-fg-muted">
          Accepted formats: .csv, .xlsx | Max: 30,000 rows per file
        </div>
      </div>
    )
  }

  function renderMappingStep() {
    if (!headerData) return null

    const mappedKeys = getMappedFieldKeys()
    const unmappedRequired = getUnmappedRequiredFields()
    const duplicates = getDuplicateMappings()
    const mappedCount = Object.values(columnMapping).filter(v => v !== '').length
    const totalHeaders = headerData.headers.length

    return (
      <div className="space-y-4">
        {renderStepIndicator()}

        {/* Summary bar */}
        <div className="flex items-center justify-between text-xs text-pp-fg-soft">
          <span>{headerData.rowCount.toLocaleString()} rows detected</span>
          <span className="font-medium text-pp-primary">
            {mappedCount}/{totalHeaders} columns mapped
          </span>
        </div>

        {/* Warnings */}
        {unmappedRequired.length > 0 && mode === 'insert' && (
          <div className="flex items-start gap-2 p-2.5 bg-pp-warning-soft border border-pp-warning rounded text-xs">
            <AlertCircle size={14} className="text-pp-warning mt-0.5 shrink-0" />
            <div>
              <span className="font-medium text-pp-warning">Required fields not mapped: </span>
              <span className="text-pp-warning">
                {unmappedRequired.map(f => f.label).join(', ')}
              </span>
            </div>
          </div>
        )}

        {duplicates.length > 0 && (
          <div className="flex items-start gap-2 p-2.5 bg-pp-danger-soft border border-pp-danger rounded text-xs">
            <AlertCircle size={14} className="text-pp-danger mt-0.5 shrink-0" />
            <div>
              <span className="font-medium text-pp-danger">Duplicate mappings: </span>
              <span className="text-pp-danger">
                {duplicates.map(k => headerData.fields.find(f => f.key === k)?.label || k).join(', ')}
              </span>
            </div>
          </div>
        )}

        {/* Mapping table */}
        <div className="border border-pp-border rounded overflow-hidden">
          <div className="max-h-[360px] overflow-auto">
            <table className="w-full text-xs md:text-sm">
              <thead className="bg-pp-surface-2 sticky top-0 z-10">
                <tr>
                  <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-soft w-[40%]">
                    File Column
                  </th>
                  <th className="px-1 py-2 text-center text-xs font-medium text-pp-fg-muted w-[24px]"></th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-soft w-[45%]">
                    Maps To
                  </th>
                </tr>
              </thead>
              <tbody>
                {headerData.headers.map((header) => {
                  const fieldKey = columnMapping[header] || ''
                  const isSkipped = fieldKey === ''
                  const isDuplicate = fieldKey && duplicates.includes(fieldKey)
                  const samples = headerData.sampleData[header] || []

                  return (
                    <tr
                      key={header}
                      className={`border-t border-pp-border ${
                        isDuplicate ? 'bg-pp-danger-soft' :
                        isSkipped ? 'bg-pp-surface-2/50' : ''
                      }`}
                    >
                      <td className="px-3 py-2">
                        <div className="font-medium text-pp-fg text-xs truncate" title={header}>
                          {header}
                        </div>
                        {samples.length > 0 && (
                          <div className="text-[10px] text-pp-fg-muted truncate mt-0.5" title={samples.join(', ')}>
                            e.g. {samples.slice(0, 2).join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="px-1 py-2 text-center">
                        {isSkipped ? (
                          <Link2Off size={12} className="text-pp-fg-muted mx-auto" />
                        ) : (
                          <ArrowRight size={12} className="text-pp-primary mx-auto rtl:-scale-x-100" />
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={fieldKey}
                          onChange={(e) => updateMapping(header, e.target.value)}
                          className={`min-h-[44px] xl:min-h-0 w-full px-2 py-1.5 text-xs border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring ${
                            isDuplicate
                              ? 'border-pp-danger bg-pp-danger-soft'
                              : isSkipped
                              ? 'border-pp-border text-pp-fg-muted bg-pp-surface'
                              : 'border-pp-border bg-pp-surface'
                          }`}
                        >
                          <option value="">-- Skip (do not import) --</option>
                          {headerData.fields.map(f => {
                            const isAlreadyMapped = mappedKeys.has(f.key) && fieldKey !== f.key
                            return (
                              <option
                                key={f.key}
                                value={f.key}
                                disabled={isAlreadyMapped}
                              >
                                {f.label}{f.required ? ' *' : ''} ({f.type}){isAlreadyMapped ? ' [mapped]' : ''}
                              </option>
                            )
                          })}
                        </select>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="text-[10px] text-pp-fg-muted">
          * = required field for insert mode. Unmapped columns will be skipped.
        </div>
      </div>
    )
  }

  function renderPreviewStep() {
    if (!previewData) return null
    const importFields = entityConfig ? getImportFields(entityConfig) : []

    return (
      <div className="space-y-4">
        {renderStepIndicator()}

        {/* Summary */}
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1 p-3 bg-pp-success-soft rounded text-center">
            <div className="text-xl font-bold text-pp-success">{previewData.validRows}</div>
            <div className="text-xs text-pp-success">Valid</div>
          </div>
          <div className="flex-1 p-3 bg-pp-danger-soft rounded text-center">
            <div className="text-xl font-bold text-pp-danger">{previewData.errorRows}</div>
            <div className="text-xs text-pp-danger">Errors</div>
          </div>
          <div className="flex-1 p-3 bg-pp-surface-2 rounded text-center">
            <div className="text-xl font-bold text-pp-fg-soft">{previewData.totalRows}</div>
            <div className="text-xs text-pp-fg-muted">Total</div>
          </div>
        </div>

        {/* Preview Table */}
        <div className="border border-pp-border rounded overflow-hidden">
          <div className="max-h-64 overflow-auto">
            <table className="w-full text-xs md:text-sm">
              <thead className="bg-pp-surface-2 sticky top-0">
                <tr>
                  <th className="px-2 py-1.5 text-start font-medium text-pp-fg-soft">Row</th>
                  <th className="px-2 py-1.5 text-start font-medium text-pp-fg-soft">Status</th>
                  {importFields.slice(0, 5).map(f => (
                    <th key={f.key} className="px-2 py-1.5 text-start font-medium text-pp-fg-soft max-w-[120px] truncate">
                      {f.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {previewData.preview.slice(0, 50).map((row) => (
                  <tr key={row.row} className={`border-t border-pp-border ${
                    row.status === 'error' ? 'bg-pp-danger-soft' : ''
                  }`}>
                    <td className="px-2 py-1.5 text-pp-fg-muted">{row.row}</td>
                    <td className="px-2 py-1.5">
                      {row.status === 'valid' ? (
                        <CheckCircle size={14} className="text-pp-success" />
                      ) : (
                        <AlertCircle size={14} className="text-pp-danger" />
                      )}
                    </td>
                    {importFields.slice(0, 5).map(f => (
                      <td key={f.key} className="px-2 py-1.5 max-w-[120px] truncate">
                        {String(row.data[f.key] || '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Errors */}
        {previewData.errors.length > 0 && (
          <div className="border border-pp-danger rounded p-3 bg-pp-danger-soft">
            <div className="text-xs font-medium text-pp-danger mb-1.5">
              Errors ({previewData.errors.length})
            </div>
            <div className="max-h-24 overflow-y-auto space-y-0.5">
              {previewData.errors.slice(0, 20).map((err, i) => (
                <div key={i} className="text-xs text-pp-danger">
                  Row {err.row}: {err.column} — {err.message}
                </div>
              ))}
              {previewData.errors.length > 20 && (
                <div className="text-xs text-pp-danger italic">...and {previewData.errors.length - 20} more</div>
              )}
            </div>
          </div>
        )}

        {/* Warnings */}
        {previewData.warnings.length > 0 && (
          <div className="border border-pp-warning rounded p-3 bg-pp-warning-soft">
            <div className="text-xs font-medium text-pp-warning mb-1.5">
              Warnings ({previewData.warnings.length})
            </div>
            <div className="max-h-16 overflow-y-auto space-y-0.5">
              {previewData.warnings.slice(0, 10).map((warn, i) => (
                <div key={i} className="text-xs text-pp-warning">
                  Row {warn.row}: {warn.column} — {warn.message}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Skip errors option */}
        {previewData.errorRows > 0 && (
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={skipErrors}
              onChange={(e) => setSkipErrors(e.target.checked)}
              className="w-4 h-4 rounded border-pp-border text-pp-primary"
            />
            <span className="text-sm text-pp-fg-soft">
              Skip invalid rows and import valid ones only
            </span>
          </label>
        )}
      </div>
    )
  }

  function renderImportingStep() {
    const { processed, total, imported, skipped, autoCreated } = importProgress
    const pct = total > 0 ? Math.round((processed / total) * 100) : 0

    return (
      <div className="space-y-6 py-4">
        {renderStepIndicator()}

        <div className="text-center space-y-2">
          <Loader2 size={40} className="mx-auto text-pp-primary animate-spin" />
          <div className="text-base font-medium text-pp-fg">
            Importing...
          </div>
          <div className="text-sm text-pp-fg-muted">
            {processed.toLocaleString()} / {total.toLocaleString()} rows ({pct}%)
          </div>
        </div>

        {/* Progress bar */}
        <div className="w-full bg-pp-surface-3 rounded-full h-3 overflow-hidden">
          <div
            className="bg-pp-primary h-3 rounded-full transition-all duration-500 ease-out"
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Live counters */}
        <div className="flex flex-col sm:flex-row gap-3 text-sm">
          <div className="flex-1 text-center p-2 bg-pp-success-soft rounded">
            <div className="font-semibold text-pp-success">{imported.toLocaleString()}</div>
            <div className="text-xs text-pp-success">Imported</div>
          </div>
          <div className="flex-1 text-center p-2 bg-pp-warning-soft rounded">
            <div className="font-semibold text-pp-warning">{skipped.toLocaleString()}</div>
            <div className="text-xs text-pp-warning">Skipped</div>
          </div>
          {autoCreated > 0 && (
            <div className="flex-1 text-center p-2 bg-pp-info-soft rounded">
              <div className="font-semibold text-pp-primary">{autoCreated.toLocaleString()}</div>
              <div className="text-xs text-pp-primary">Auto-created</div>
            </div>
          )}
        </div>

        <div className="text-xs text-center text-pp-fg-muted">
          Please keep this window open. You can minimize the browser tab.
        </div>
      </div>
    )
  }

  function renderResultStep() {
    if (!importResult) return null

    return (
      <div className="space-y-4 text-center py-4">
        {importResult.imported > 0 ? (
          <CheckCircle size={48} className="mx-auto text-pp-success" />
        ) : (
          <AlertCircle size={48} className="mx-auto text-pp-danger" />
        )}

        <div>
          <div className="text-lg font-semibold text-pp-fg">
            {importResult.imported > 0 ? 'Import Complete' : 'Import Failed'}
          </div>
          <div className="text-sm text-pp-fg-muted mt-1">
            {importResult.imported > 0 && (
              <span className="text-pp-success font-medium">
                {importResult.imported} records imported
              </span>
            )}
            {importResult.autoCreated ? (
              <span className="text-pp-primary ms-2">
                {importResult.autoCreated} lookups auto-created
              </span>
            ) : null}
            {importResult.skipped > 0 && (
              <span className="text-pp-danger ms-2">
                {importResult.skipped} skipped
              </span>
            )}
          </div>
        </div>

        {importResult.errors.length > 0 && (
          <div className="text-start border border-pp-danger rounded p-3 bg-pp-danger-soft">
            <div className="text-xs font-medium text-pp-danger mb-1">Errors</div>
            <div className="max-h-32 overflow-y-auto space-y-0.5">
              {importResult.errors.map((err, i) => (
                <div key={i} className="text-xs text-pp-danger">
                  Row {err.row}: {err.message}
                </div>
              ))}
            </div>
          </div>
        )}

        {importResult.warnings.length > 0 && (
          <div className="text-start border border-pp-warning rounded p-3 bg-pp-warning-soft">
            <div className="text-xs font-medium text-pp-warning mb-1.5">
              Warnings ({importResult.warnings.length})
            </div>
            <div className="max-h-32 overflow-y-auto space-y-0.5">
              {importResult.warnings.map((warn, i) => (
                <div key={i} className="text-xs text-pp-warning">
                  Row {warn.row}: {warn.message}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    )
  }

  function renderFooter() {
    switch (step) {
      case 'select':
        return (
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleClose}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-fg-soft bg-pp-surface-2 border-pp-border hover:bg-pp-surface-3 dark:bg-pp-surface-2 dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-3 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => setStep('upload')}
              disabled={!entity}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              Next <ChevronRight size={16} className="rtl:-scale-x-100" />
            </Button>
          </div>
        )
      case 'upload':
        return (
          <div className="flex flex-wrap justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setStep('select')}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-fg-soft bg-pp-surface-2 border-pp-border hover:bg-pp-surface-3 dark:bg-pp-surface-2 dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-3 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
            >
              <ChevronLeft size={16} className="rtl:-scale-x-100" /> Back
            </Button>
            <Button
              type="button"
              onClick={handleParseHeaders}
              disabled={!file || loading}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : null}
              {loading ? 'Analyzing...' : 'Next'} {!loading && <ChevronRight size={16} className="rtl:-scale-x-100" />}
            </Button>
          </div>
        )
      case 'mapping':
        return (
          <div className="flex flex-wrap justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => { setStep('upload'); setHeaderData(null); setColumnMapping({}) }}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-fg-soft bg-pp-surface-2 border-pp-border hover:bg-pp-surface-3 dark:bg-pp-surface-2 dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-3 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
            >
              <ChevronLeft size={16} className="rtl:-scale-x-100" /> Back
            </Button>
            <Button
              type="button"
              onClick={handlePreview}
              disabled={!canProceedFromMapping() || loading}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : null}
              {loading ? 'Validating...' : 'Next'} {!loading && <ChevronRight size={16} className="rtl:-scale-x-100" />}
            </Button>
          </div>
        )
      case 'preview':
        return (
          <div className="flex flex-wrap justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => { setStep('mapping'); setPreviewData(null) }}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-fg-soft bg-pp-surface-2 border-pp-border hover:bg-pp-surface-3 dark:bg-pp-surface-2 dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-3 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
            >
              <ChevronLeft size={16} className="rtl:-scale-x-100" /> Back
            </Button>
            <Button
              type="button"
              onClick={handleImport}
              disabled={loading || (previewData?.validRows === 0)}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
              {loading ? 'Starting...' : `Import ${previewData?.validRows || 0} Records`}
            </Button>
          </div>
        )
      case 'importing':
        return (
          <div className="flex justify-end">
            <Button
              type="button"
              disabled
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              <Loader2 size={16} className="animate-spin" />
              Importing...
            </Button>
          </div>
        )
      case 'result':
        return (
          <div className="flex justify-end">
            <Button
              type="button"
              onClick={handleClose}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              Done
            </Button>
          </div>
        )
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={`Import ${entityConfig?.label || 'Data'}`}
      size="lg"
      footer={renderFooter()}
    >
      {step === 'select' && renderSelectStep()}
      {step === 'upload' && renderUploadStep()}
      {step === 'mapping' && renderMappingStep()}
      {step === 'preview' && renderPreviewStep()}
      {step === 'importing' && renderImportingStep()}
      {step === 'result' && renderResultStep()}
    </Modal>
  )
}

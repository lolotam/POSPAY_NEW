'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import {
  Upload, FileSpreadsheet, FileText, Check,
  AlertCircle, CheckCircle, ChevronLeft, ChevronRight, ChevronDown, Loader2,
  ArrowRight, Link2Off,
} from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/toast'
import { getEntityConfig, getImportableEntities, getImportFields } from '@/lib/import-export/entity-config'
import { useDataChange } from '@/hooks/useWebSocket'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'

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
  /** The descriptor of the failure of the job (station 2.6g-rest). */
  issue?: { code: string }
}

type Step = 'select' | 'upload' | 'mapping' | 'preview' | 'importing' | 'result'

/**
 * The value of the option that leaves a column of the file unmapped.
 *
 * The list of ui-sdk carries no empty value, so the column that is not
 * mapped holds this marker instead.
 */
const SKIP_COLUMN = '__skip__'

export function ImportWizard({ isOpen, onClose, defaultEntity, onComplete }: ImportWizardProps) {
  const t = useTranslations('importExport')
  const { describe, describeNetwork } = useErrorDisplay()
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
  // The options of the type of data, each with the label of the screen.
  const entityItems = importableEntities.map((e) => {
    const key = `entities.${e.name}` as Parameters<typeof t.has>[0]
    return { value: e.name, label: t.has(key) ? t(key) : e.label }
  })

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
      issue?: { code: string }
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
      issue: d.issue,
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
        const res = await fetch(`/api/import/jobs/${jobId}`, {
          headers: errorContractHeaders(),
        })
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
          issue: d.issue,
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
    issue?: { code: string }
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
      // The prose of the server stays in the job for the log; the screen
      // shows the outcome of the contract, in the language of the screen.
      const descriptor = resolveErrorDescriptor(d)
      toast.error(descriptor ? describe(descriptor) : t('wizard.errors.importFailed'))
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
    const importedCount = d.imported || 0
    const skippedCount = d.skipped || 0
    toast.success(
      skippedCount > 0
        ? t('wizard.toasts.completeWithSkipped', {
            imported: importedCount,
            importedText: String(importedCount),
            skipped: skippedCount,
            skippedText: String(skippedCount),
          })
        : t('wizard.toasts.complete', {
            imported: importedCount,
            importedText: String(importedCount),
          }),
    )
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
        toast.error(t('wizard.errors.invalidFile'))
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
        toast.error(t('wizard.errors.invalidFile'))
        return
      }
      setFile(f)
    }
  }

  async function downloadTemplate(format: 'csv' | 'xlsx') {
    try {
      const res = await fetch(`/api/export/template?entity=${entity}&format=${format}`)
      if (!res.ok) {
        toast.error(t('wizard.errors.downloadTemplateFailed'))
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
      toast.error(t('wizard.errors.downloadTemplateFailed'))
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

      const res = await fetch('/api/import/parse-headers', {
        method: 'POST',
        headers: errorContractHeaders(),
        body: formData,
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(body)
        toast.error(descriptor ? describe(descriptor) : t('wizard.errors.parseFileFailed'))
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
      toast.error(describeNetwork())
    } finally {
      setLoading(false)
    }
  }, [file, entity, t, describeNetwork, describe])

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

      const res = await fetch('/api/import/preview', {
        method: 'POST',
        headers: errorContractHeaders(),
        body: formData,
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(body)
        toast.error(descriptor ? describe(descriptor) : t('wizard.errors.previewFailed'))
        return
      }

      const data = await res.json()
      setPreviewData(data)
      setStep('preview')
    } catch {
      toast.error(describeNetwork())
    } finally {
      setLoading(false)
    }
  }, [file, entity, mode, columnMapping, t, describeNetwork, describe])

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

      const res = await fetch('/api/import/execute', {
        method: 'POST',
        headers: errorContractHeaders(),
        body: formData,
      })
      const data = await res.json()

      if (!res.ok) {
        const descriptor = resolveErrorDescriptor(data)
        toast.error(descriptor ? describe(descriptor) : t('wizard.errors.startFailed'))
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
      toast.error(describeNetwork())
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
      { key: 'select', label: t('wizard.steps.select') },
      { key: 'upload', label: t('wizard.steps.upload') },
      { key: 'mapping', label: t('wizard.steps.mapping') },
      { key: 'preview', label: t('wizard.steps.preview') },
      { key: 'importing', label: t('wizard.steps.importing') },
      { key: 'result', label: t('wizard.steps.result') },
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
            <label className="block text-sm font-medium text-pp-fg-soft mb-1.5">{t('wizard.setup.dataType')}</label>
            <Select<string>
              items={entityItems}
              value={entity}
              onValueChange={(value) => setEntity(value ?? '')}
            >
              <SelectTrigger
                aria-label={t('wizard.setup.dataType')}
                className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border bg-pp-surface text-pp-fg rounded flex items-center justify-between gap-2"
              >
                <SelectValue placeholder={t('wizard.setup.selectDataType')} className="truncate" />
                <ChevronDown size={16} className="text-pp-fg-muted flex-shrink-0" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent
                side="bottom"
                align="start"
                sideOffset={4}
                className="z-50 min-w-[var(--anchor-width)] max-w-[calc(100dvw-1rem)] [--list-h:var(--available-height)] max-h-[min(var(--list-h,15rem),15rem)] overflow-y-auto bg-pp-surface border border-pp-border rounded-pp-lg shadow-pp-md text-pp-fg"
              >
                {entityItems.map(item => (
                  <SelectItem
                    key={item.value}
                    value={item.value}
                    label={item.label}
                    className="w-full px-3 py-2 min-h-[44px] xl:min-h-0 text-start flex items-center gap-2 cursor-pointer outline-none transition-colors data-highlighted:bg-pp-surface-2"
                  >
                    <span className="w-4 flex-shrink-0">
                      <SelectItemIndicator className="text-pp-accent">
                        <Check size={16} aria-hidden="true" />
                      </SelectItemIndicator>
                    </span>
                    <span className="flex-1 truncate">{item.label}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1.5">{t('wizard.setup.importMode')}</label>
          <RadioGroup
            value={mode}
            onValueChange={(value) => {
              if (value === 'insert' || value === 'update') setMode(value)
            }}
            className="space-y-2"
          >
            <label className={`flex items-start gap-3 p-3 rounded border-2 cursor-pointer transition-all ${
              mode === 'insert'
                ? 'border-pp-primary bg-pp-info-soft'
                : 'border-pp-border hover:border-pp-border'
            }`}>
              <Radio value="insert" aria-label={t('wizard.setup.insertTitle')} className="mt-0.5 text-pp-primary">
                <RadioIndicator />
              </Radio>
              <div>
                <div className="text-sm font-medium text-pp-fg">{t('wizard.setup.insertTitle')}</div>
                <div className="text-xs text-pp-fg-muted">{t('wizard.setup.insertDesc')}</div>
              </div>
            </label>
            <label className={`flex items-start gap-3 p-3 rounded border-2 cursor-pointer transition-all ${
              mode === 'update'
                ? 'border-pp-primary bg-pp-info-soft'
                : 'border-pp-border hover:border-pp-border'
            }`}>
              <Radio value="update" aria-label={t('wizard.setup.updateTitle')} className="mt-0.5 text-pp-primary">
                <RadioIndicator />
              </Radio>
              <div>
                <div className="text-sm font-medium text-pp-fg">{t('wizard.setup.updateTitle')}</div>
                <div className="text-xs text-pp-fg-muted">
                  {t('wizard.setup.updateDesc', {
                    fields: entityConfig?.uniqueMatchFields?.join(t('wizard.setup.orSeparator')) || t('wizard.setup.idFallback'),
                  })}
                </div>
              </div>
            </label>
          </RadioGroup>
        </div>

        {entity && (
          <div className="p-3 bg-pp-surface-2 rounded border border-pp-border">
            <div className="text-sm font-medium text-pp-fg-soft mb-2">{t('wizard.setup.downloadTemplate')}</div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => downloadTemplate('xlsx')}
                className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-xs bg-pp-surface border-pp-border text-pp-fg hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
              >
                <FileSpreadsheet size={14} />
                {t('wizard.setup.excelTemplate')}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => downloadTemplate('csv')}
                className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-xs bg-pp-surface border-pp-border text-pp-fg hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
              >
                <FileText size={14} />
                {t('wizard.setup.csvTemplate')}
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
                {t('wizard.upload.remove')}
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <Upload size={40} className="mx-auto text-pp-fg-muted" />
              <div className="text-sm text-pp-fg-soft">
                {t('wizard.upload.dropzone')}
              </div>
              <div className="text-xs text-pp-fg-muted">{t('wizard.upload.or')}</div>
              <Button
                type="button"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                className="h-auto min-h-[44px] xl:min-h-0 px-4 py-1.5 text-sm text-pp-primary border-pp-primary bg-pp-surface hover:bg-pp-info-soft dark:bg-transparent dark:text-pp-primary dark:border-pp-primary dark:hover:bg-pp-info-soft active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
              >
                {t('wizard.upload.browse')}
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
          {t('wizard.upload.hint')}
        </div>
      </div>
    )
  }

  function renderMappingStep() {
    if (!headerData) return null

    const mappedKeys = getMappedFieldKeys()

    /**
     * The options of the mapping of one column of the file.
     *
     * A field that another column already takes is offered, but disabled,
     * and it says so in its label.
     */
    const mappingItemsFor = (currentFieldKey: string) => [
      { value: SKIP_COLUMN, label: t('wizard.mapping.skipOption'), disabled: false },
      ...headerData.fields.map(f => {
        const isAlreadyMapped = mappedKeys.has(f.key) && currentFieldKey !== f.key
        return {
          value: f.key,
          label: `${f.label}${f.required ? ' *' : ''} (${f.type})${
            isAlreadyMapped ? ` ${t('wizard.mapping.mappedTag')}` : ''
          }`,
          disabled: isAlreadyMapped,
        }
      }),
    ]
    const unmappedRequired = getUnmappedRequiredFields()
    const duplicates = getDuplicateMappings()
    const mappedCount = Object.values(columnMapping).filter(v => v !== '').length
    const totalHeaders = headerData.headers.length

    return (
      <div className="space-y-4">
        {renderStepIndicator()}

        {/* Summary bar */}
        <div className="flex items-center justify-between text-xs text-pp-fg-soft">
          <span>
            {t('wizard.mapping.rowsDetected', {
              count: headerData.rowCount,
              countText: headerData.rowCount.toLocaleString(),
            })}
          </span>
          <span className="font-medium text-pp-primary">
            {t('wizard.mapping.columnsMapped', {
              mapped: mappedCount,
              mappedText: String(mappedCount),
              total: totalHeaders,
              totalText: String(totalHeaders),
            })}
          </span>
        </div>

        {/* Warnings */}
        {unmappedRequired.length > 0 && mode === 'insert' && (
          <div className="flex items-start gap-2 p-2.5 bg-pp-warning-soft border border-pp-warning rounded text-xs">
            <AlertCircle size={14} className="text-pp-warning mt-0.5 shrink-0" />
            <div>
              <span className="font-medium text-pp-warning">{t('wizard.mapping.requiredNotMapped')}</span>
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
              <span className="font-medium text-pp-danger">{t('wizard.mapping.duplicateMappings')}</span>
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
                    {t('wizard.mapping.fileColumn')}
                  </th>
                  <th className="px-1 py-2 text-center text-xs font-medium text-pp-fg-muted w-[24px]"></th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-soft w-[45%]">
                    {t('wizard.mapping.mapsTo')}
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
                            {t('wizard.mapping.samplePrefix', { samples: samples.slice(0, 2).join(', ') })}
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
                        <Select<string>
                          items={mappingItemsFor(fieldKey)}
                          value={fieldKey === '' ? SKIP_COLUMN : fieldKey}
                          onValueChange={(value) =>
                            updateMapping(header, !value || value === SKIP_COLUMN ? '' : value)
                          }
                        >
                          <SelectTrigger
                            aria-label={t('wizard.mapping.mapsTo')}
                            className={`min-h-[44px] xl:min-h-0 w-full px-2 py-1.5 text-xs border rounded flex items-center justify-between gap-2 ${
                              isDuplicate
                                ? 'border-pp-danger bg-pp-danger-soft'
                                : isSkipped
                                ? 'border-pp-border text-pp-fg-muted bg-pp-surface'
                                : 'border-pp-border bg-pp-surface'
                            }`}
                          >
                            <SelectValue className="truncate" />
                            <ChevronDown size={14} className="text-pp-fg-muted flex-shrink-0" aria-hidden="true" />
                          </SelectTrigger>
                          <SelectContent
                            side="bottom"
                            align="start"
                            sideOffset={4}
                            className="z-50 min-w-[var(--anchor-width)] max-w-[calc(100dvw-1rem)] [--list-h:var(--available-height)] max-h-[min(var(--list-h,15rem),15rem)] overflow-y-auto bg-pp-surface border border-pp-border rounded-pp-lg shadow-pp-md text-pp-fg"
                          >
                            {mappingItemsFor(fieldKey).map(item => (
                              <SelectItem
                                key={item.value}
                                value={item.value}
                                disabled={item.disabled}
                                className="w-full px-3 py-2 min-h-[44px] xl:min-h-0 text-start flex items-center gap-2 cursor-pointer outline-none transition-colors data-highlighted:bg-pp-surface-2"
                              >
                                <span className="w-4 flex-shrink-0">
                                  <SelectItemIndicator className="text-pp-accent">
                                    <Check size={14} aria-hidden="true" />
                                  </SelectItemIndicator>
                                </span>
                                <span className="flex-1 truncate">{item.label}</span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="text-[10px] text-pp-fg-muted">
          {t('wizard.mapping.footnote')}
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
            <div className="text-xs text-pp-success">{t('wizard.preview.valid')}</div>
          </div>
          <div className="flex-1 p-3 bg-pp-danger-soft rounded text-center">
            <div className="text-xl font-bold text-pp-danger">{previewData.errorRows}</div>
            <div className="text-xs text-pp-danger">{t('wizard.preview.errors')}</div>
          </div>
          <div className="flex-1 p-3 bg-pp-surface-2 rounded text-center">
            <div className="text-xl font-bold text-pp-fg-soft">{previewData.totalRows}</div>
            <div className="text-xs text-pp-fg-muted">{t('wizard.preview.total')}</div>
          </div>
        </div>

        {/* Preview Table */}
        <div className="border border-pp-border rounded overflow-hidden">
          <div className="max-h-64 overflow-auto">
            <table className="w-full text-xs md:text-sm">
              <thead className="bg-pp-surface-2 sticky top-0">
                <tr>
                  <th className="px-2 py-1.5 text-start font-medium text-pp-fg-soft">{t('wizard.preview.row')}</th>
                  <th className="px-2 py-1.5 text-start font-medium text-pp-fg-soft">{t('wizard.preview.status')}</th>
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
              {t('wizard.preview.errorsHeading', { count: previewData.errors.length })}
            </div>
            <div className="max-h-24 overflow-y-auto space-y-0.5">
              {previewData.errors.slice(0, 20).map((err, i) => (
                <div key={i} className="text-xs text-pp-danger">
                  {t('wizard.preview.rowMessage', { row: err.row, column: err.column, message: err.message })}
                </div>
              ))}
              {previewData.errors.length > 20 && (
                <div className="text-xs text-pp-danger italic">{t('wizard.preview.moreErrors', { count: previewData.errors.length - 20 })}</div>
              )}
            </div>
          </div>
        )}

        {/* Warnings */}
        {previewData.warnings.length > 0 && (
          <div className="border border-pp-warning rounded p-3 bg-pp-warning-soft">
            <div className="text-xs font-medium text-pp-warning mb-1.5">
              {t('wizard.preview.warningsHeading', { count: previewData.warnings.length })}
            </div>
            <div className="max-h-16 overflow-y-auto space-y-0.5">
              {previewData.warnings.slice(0, 10).map((warn, i) => (
                <div key={i} className="text-xs text-pp-warning">
                  {t('wizard.preview.rowMessage', { row: warn.row, column: warn.column, message: warn.message })}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Skip errors option */}
        {previewData.errorRows > 0 && (
          <label className="flex items-center gap-2 min-h-[44px] xl:min-h-0 cursor-pointer">
            <Checkbox
              checked={skipErrors}
              onCheckedChange={(checked) => setSkipErrors(checked === true)}
              aria-label={t('wizard.preview.skipErrors')}
              className="w-4 h-4 flex-shrink-0 rounded border-pp-border text-pp-primary"
            >
              <CheckboxIndicator>
                <Check size={12} className="text-pp-primary-fg" aria-hidden="true" />
              </CheckboxIndicator>
            </Checkbox>
            <span className="text-sm text-pp-fg-soft">
              {t('wizard.preview.skipErrors')}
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
            {t('wizard.importing.title')}
          </div>
          <div className="text-sm text-pp-fg-muted">
            {t.rich('wizard.importing.progress', {
              processed: processed.toLocaleString(),
              totalCount: total,
              total: total.toLocaleString(),
              pct,
              ltr: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
            })}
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
            <div className="text-xs text-pp-success">{t('wizard.importing.imported')}</div>
          </div>
          <div className="flex-1 text-center p-2 bg-pp-warning-soft rounded">
            <div className="font-semibold text-pp-warning">{skipped.toLocaleString()}</div>
            <div className="text-xs text-pp-warning">{t('wizard.importing.skipped')}</div>
          </div>
          {autoCreated > 0 && (
            <div className="flex-1 text-center p-2 bg-pp-info-soft rounded">
              <div className="font-semibold text-pp-primary">{autoCreated.toLocaleString()}</div>
              <div className="text-xs text-pp-primary">{t('wizard.importing.autoCreated')}</div>
            </div>
          )}
        </div>

        <div className="text-xs text-center text-pp-fg-muted">
          {t('wizard.importing.keepOpen')}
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
            {importResult.imported > 0 ? t('wizard.result.completeTitle') : t('wizard.result.failedTitle')}
          </div>
          <div className="text-sm text-pp-fg-muted mt-1">
            {importResult.imported > 0 && (
              <span className="text-pp-success font-medium">
                {t('wizard.result.importedCount', {
                  count: importResult.imported,
                  countText: String(importResult.imported),
                })}
              </span>
            )}
            {importResult.autoCreated ? (
              <span className="text-pp-primary ms-2">
                {t('wizard.result.autoCreatedCount', {
                  count: importResult.autoCreated,
                  countText: String(importResult.autoCreated),
                })}
              </span>
            ) : null}
            {importResult.skipped > 0 && (
              <span className="text-pp-danger ms-2">
                {t('wizard.result.skippedCount', { count: importResult.skipped })}
              </span>
            )}
          </div>
        </div>

        {importResult.errors.length > 0 && (
          <div className="text-start border border-pp-danger rounded p-3 bg-pp-danger-soft">
            <div className="text-xs font-medium text-pp-danger mb-1">{t('wizard.result.errorsHeading')}</div>
            <div className="max-h-32 overflow-y-auto space-y-0.5">
              {importResult.errors.map((err, i) => (
                <div key={i} className="text-xs text-pp-danger">
                  {t('wizard.result.rowMessage', { row: err.row, message: err.message })}
                </div>
              ))}
            </div>
          </div>
        )}

        {importResult.warnings.length > 0 && (
          <div className="text-start border border-pp-warning rounded p-3 bg-pp-warning-soft">
            <div className="text-xs font-medium text-pp-warning mb-1.5">
              {t('wizard.result.warningsHeading', { count: importResult.warnings.length })}
            </div>
            <div className="max-h-32 overflow-y-auto space-y-0.5">
              {importResult.warnings.map((warn, i) => (
                <div key={i} className="text-xs text-pp-warning">
                  {t('wizard.result.rowMessage', { row: warn.row, message: warn.message })}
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
              {t('wizard.footer.cancel')}
            </Button>
            <Button
              type="button"
              onClick={() => setStep('upload')}
              disabled={!entity}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {t('wizard.footer.next')} <ChevronRight size={16} className="rtl:-scale-x-100" />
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
              <ChevronLeft size={16} className="rtl:-scale-x-100" /> {t('wizard.footer.back')}
            </Button>
            <Button
              type="button"
              onClick={handleParseHeaders}
              disabled={!file || loading}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : null}
              {loading ? t('wizard.footer.analyzing') : t('wizard.footer.next')} {!loading && <ChevronRight size={16} className="rtl:-scale-x-100" />}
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
              <ChevronLeft size={16} className="rtl:-scale-x-100" /> {t('wizard.footer.back')}
            </Button>
            <Button
              type="button"
              onClick={handlePreview}
              disabled={!canProceedFromMapping() || loading}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : null}
              {loading ? t('wizard.footer.validating') : t('wizard.footer.next')} {!loading && <ChevronRight size={16} className="rtl:-scale-x-100" />}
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
              <ChevronLeft size={16} className="rtl:-scale-x-100" /> {t('wizard.footer.back')}
            </Button>
            <Button
              type="button"
              onClick={handleImport}
              disabled={loading || (previewData?.validRows === 0)}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
              {loading
                ? t('wizard.footer.starting')
                : t('wizard.footer.importRecords', {
                    count: previewData?.validRows || 0,
                    countText: String(previewData?.validRows || 0),
                  })}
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
              {t('wizard.footer.importing')}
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
              {t('wizard.footer.done')}
            </Button>
          </div>
        )
    }
  }

  const entityKey = entityConfig ? (`entities.${entityConfig.name}` as Parameters<typeof t.has>[0]) : null
  const entityLabel =
    entityKey && t.has(entityKey) ? t(entityKey) : (entityConfig?.label || t('wizard.titleFallback'))

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t('wizard.title', { entity: entityLabel })}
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

'use client'

import { useState, useEffect, useRef, ReactNode, useCallback } from 'react'
import { NextIntlClientProvider, useLocale, useMessages, useTranslations } from 'next-intl'
import { X, Printer, Settings2, FileText, Minus, Plus } from 'lucide-react'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { DocumentType, PaperSize, PrintSettings, PAPER_SIZES, DEFAULT_PRINT_SETTINGS, MAX_MARGIN, MAX_COPIES } from '@/lib/print/types'
import { executePrint, buildPrintStyles, resolvePrintLocale } from '@/lib/print/print-executor'
import { toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { useErrorDisplay, type ErrorDescriptor } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useFormattingClock } from '@/components/i18n/FormattingClockProvider'
import { capturePrintContext, type PrintContext } from '@/lib/print/print-context'
import { PrintFormattingProvider } from './print-formatting'
import { dirOf, type AppLocale } from '@/i18n/config'
import enPrint from '../../../messages/en/print.json'
import arPrint from '../../../messages/ar/print.json'
import enErrors from '../../../messages/en/errors.json'
import arErrors from '../../../messages/ar/errors.json'

/**
 * The messages of the printed document, in the two languages.
 *
 * The preview opens its own provider with the language of the preview, so the
 * document, its words and its direction stay in the language the preview was
 * opened in, even when the page changes its language while the preview is
 * open.
 */
const PREVIEW_MESSAGES = {
  en: { print: enPrint, errors: enErrors },
  ar: { print: arPrint, errors: arErrors },
} as const

/** The translator of the print namespace inside the preview. */
type PreviewTranslator = ReturnType<typeof useTranslations<'print'>>

interface PrintPreviewProps {
  isOpen: boolean
  onClose: () => void
  documentType: DocumentType
  title: string
  children: ReactNode | ((settings: PrintSettings) => ReactNode)
  onPrint?: () => void
  /**
   * The language of the printed document.
   *
   * A caller that opened the preview captures the language of its screen and
   * passes it here. Without it, the language of the page is captured when the
   * preview opens.
   */
  locale?: AppLocale
  branchTimeZone?: string | null
  currencyCode?: string | null
}

export function PrintPreview({
  isOpen,
  onClose,
  documentType,
  title,
  children,
  onPrint,
  locale,
  branchTimeZone,
  currencyCode,
}: PrintPreviewProps) {
  const activeLocale = useLocale()
  const pageMessages = useMessages()
  const company = useCompanyOptional()
  const clock = useFormattingClock()

  /**
   * The context of the printed document (station 2.7h).
   *
   * The language, date pattern, clock, effective branch zone and document currency
   * are captured when the preview opens, before the settings are
   * loaded, and they do not change while the preview stays open.
   */
  const captureContext = useCallback(
    () =>
      capturePrintContext({
        locale: locale ?? activeLocale,
        dateFormat: company?.dateFormat ?? null,
        timeFormat: company?.timeFormat ?? null,
        branchTimeZone,
        tenantTimeZone: company?.timezone ?? null,
        currency: currencyCode ?? company?.currency ?? null,
        referenceTime: clock ?? new Date(),
      }),
    [
      locale,
      activeLocale,
      company?.dateFormat,
      company?.timeFormat,
      branchTimeZone,
      company?.timezone,
      currencyCode,
      company?.currency,
      clock,
    ],
  )

  // The language, the title and the settings of the document are captured when
  // the preview opens, before the settings are loaded, and they do not change
  // while it stays open.
  const [wasOpen, setWasOpen] = useState(isOpen)
  const [snapshot, setSnapshot] = useState<{
    locale: AppLocale
    title: string
    context: PrintContext
  }>(() => ({
    locale: resolvePrintLocale(locale ?? activeLocale),
    title,
    context: captureContext(),
  }))

  if (isOpen !== wasOpen) {
    setWasOpen(isOpen)
    if (isOpen) {
      setSnapshot({
        locale: resolvePrintLocale(locale ?? activeLocale),
        title,
        context: captureContext(),
      })
    }
  }

  if (!isOpen) return null

  // The provider of the preview keeps the words of the page and takes the
  // words of the document and of its failures from the frozen language.
  const previewMessages = {
    ...pageMessages,
    ...PREVIEW_MESSAGES[snapshot.locale],
  }

  return (
    <NextIntlClientProvider
      locale={snapshot.locale}
      messages={previewMessages}
      timeZone={snapshot.context.timeZone}
    >
      <PrintFormattingProvider value={snapshot.context}>
        <PrintPreviewDialog
          isOpen={isOpen}
          onClose={onClose}
          documentType={documentType}
          title={snapshot.title}
          locale={snapshot.locale}
          onPrint={onPrint}
        >
          {children}
        </PrintPreviewDialog>
      </PrintFormattingProvider>
    </NextIntlClientProvider>
  )
}

interface PrintPreviewDialogProps {
  isOpen: boolean
  onClose: () => void
  documentType: DocumentType
  title: string
  locale: AppLocale
  children: ReactNode | ((settings: PrintSettings) => ReactNode)
  onPrint?: () => void
}

function PrintPreviewDialog({
  isOpen,
  onClose,
  documentType,
  title,
  locale,
  children,
  onPrint,
}: PrintPreviewDialogProps) {
  const t = useTranslations('print')
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()
  const [settings, setSettings] = useState<PrintSettings>(DEFAULT_PRINT_SETTINGS[documentType])
  const [showSettings, setShowSettings] = useState(false)
  const [loading, setLoading] = useState(true)
  const contentRef = useRef<HTMLDivElement>(null)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Remember updatedAt from the dialog's load so concurrent edits since open are caught
  const updatedAtRef = useRef<string | null>(null)
  // Keep one PUT in flight at a time so queued edits always carry the latest returned token
  const inFlightRef = useRef(false)
  const queuedSettingsRef = useRef<PrintSettings | null>(null)

  /**
   * Loads the print settings of the document.
   *
   * The answer tells the caller whether the settings arrived and, when they
   * did not, the status of the refusal, so the sentence of the screen names
   * the real outcome.
   */
  const loadSettings = useCallback(async (): Promise<{ ok: boolean; status: number }> => {
    setLoading(true)
    try {
      const res = await fetch('/api/print-settings')
      if (res.ok) {
        updatedAtRef.current = res.headers?.get('X-Settings-Updated-At') || null
        const allSettings = await res.json()
        if (allSettings[documentType]) {
          setSettings(allSettings[documentType])
        }
        return { ok: true, status: res.status }
      }
      return { ok: false, status: res.status }
    } catch (error) {
      console.error('Failed to load print settings:', error)
      return { ok: false, status: 0 }
    } finally {
      setLoading(false)
    }
  }, [documentType])

  useEffect(() => {
    if (isOpen) {
      loadSettings()
    }
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      queuedSettingsRef.current = null
    }
  }, [isOpen, loadSettings])

  // Debounced save (500ms)
  function debouncedSave(newSettings: PrintSettings) {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null
      void saveSettings(newSettings)
    }, 500)
  }

  async function saveSettings(newSettings: PrintSettings) {
    if (inFlightRef.current) {
      queuedSettingsRef.current = newSettings
      return
    }

    inFlightRef.current = true
    queuedSettingsRef.current = newSettings
    try {
      while (queuedSettingsRef.current) {
        const nextSettings = queuedSettingsRef.current
        queuedSettingsRef.current = null

        const payload: Record<string, unknown> = {
          [documentType]: nextSettings,
        }
        if (updatedAtRef.current) {
          payload.expectedUpdatedAt = updatedAtRef.current
        }

        const saveRes = await fetch('/api/print-settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (saveRes.status === 409) {
          // Drop queued edits so stale local changes never overwrite after reload
          queuedSettingsRef.current = null
          if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current)
            saveTimerRef.current = null
          }
          const data = await saveRes.json().catch(() => ({}))
          toast.error(describeConflict(data, saveRes.status, describe, describeStatus))
          const reloaded = await loadSettings()
          if (!reloaded.ok) {
            toast.error(reloaded.status ? describeStatus(reloaded.status) : describeNetwork())
          }
          return
        }
        if (saveRes.ok) {
          const nextUpdatedAt = saveRes.headers?.get('X-Settings-Updated-At') || null
          if (nextUpdatedAt) {
            updatedAtRef.current = nextUpdatedAt
          }
        } else {
          toast.error(describeStatus(saveRes.status))
        }
      }
    } catch (error) {
      console.error('Failed to save print settings:', error)
      toast.error(describeNetwork())
    } finally {
      inFlightRef.current = false
    }
  }

  function updateSettings(updates: Partial<PrintSettings>) {
    const newSettings = { ...settings, ...updates }
    setSettings(newSettings)
    debouncedSave(newSettings)
  }

  function updateMargin(side: 'top' | 'right' | 'bottom' | 'left', value: number) {
    const clamped = Math.max(0, Math.min(MAX_MARGIN, value))
    const newSettings = {
      ...settings,
      margins: { ...settings.margins, [side]: clamped }
    }
    setSettings(newSettings)
    debouncedSave(newSettings)
  }

  async function handlePrint() {
    if (!contentRef.current) return

    try {
      const paperSize = PAPER_SIZES[settings.paperSize]
      const isLandscape = settings.orientation === 'landscape'
      const width = isLandscape ? paperSize.height : paperSize.width
      const height = isLandscape ? paperSize.width : paperSize.height
      const printStyles = buildPrintStyles(settings, width, height)

      const success = await executePrint(title, printStyles, contentRef.current.innerHTML, locale)
      if (!success) {
        toast.error(describe({ code: 'PRINT_FAILED' }))
      }
      onPrint?.()
    } catch {
      toast.error(describe({ code: 'PRINT_ERROR' }))
    }
  }

  const paperSize = PAPER_SIZES[settings.paperSize]
  const isLandscape = settings.orientation === 'landscape'
  const previewWidth = isLandscape ? paperSize.height : paperSize.width
  const previewHeight = isLandscape ? paperSize.width : paperSize.height

  // Scale preview to fit
  const maxPreviewWidth = 500
  const scale = Math.min(1, maxPreviewWidth / previewWidth)

  const paperOptions = (Object.keys(PAPER_SIZES) as PaperSize[]).map(value => ({
    value,
    label: paperSizeLabel(t, value, PAPER_SIZES[value].label),
  }))

  return (
    <Dialog open={isOpen} modal closeOnOutsidePress={false} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogBackdrop className="fixed inset-0 z-50 bg-[var(--pp-overlay)]" />
      <DialogContent
        aria-label={t('preview.dialogLabel', { title })}
        dir={dirOf(locale)}
        className="fixed inset-0 z-50 m-auto h-fit w-[calc(100%-1rem)] md:w-[calc(100%-2rem)] max-w-6xl max-h-[calc(100dvh-1rem)] md:max-h-[90dvh] border-0 p-0 gap-0 bg-pp-surface text-pp-fg rounded-md shadow-pp-lg flex flex-col"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between px-4 md:px-6 py-3 md:py-4 border-b border-pp-border">
          <div className="flex items-center gap-3 min-w-0">
            <FileText className="w-5 h-5 text-pp-fg-soft shrink-0" />
            <DialogTitle className="text-base md:text-lg font-semibold truncate">{t('preview.heading')} - {title}</DialogTitle>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setShowSettings(!showSettings)}
              className={cn(
                'size-[44px] xl:size-8 p-2',
                showSettings
                  ? 'bg-pp-info-soft text-pp-primary hover:bg-pp-info-soft hover:text-pp-primary dark:hover:bg-pp-info-soft dark:hover:text-pp-primary'
                  : 'text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg'
              )}
              aria-label={t('preview.toggleSettings')}
              title={t('preview.settingsTitle')}
            >
              <Settings2 className="w-5 h-5" />
            </Button>
            <DialogClose
              render={<Button type="button" variant="ghost" size="icon" />}
              className="size-[44px] xl:size-8 p-2 text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg"
              aria-label={t('preview.close')}
            >
              <X className="w-5 h-5" />
            </DialogClose>
          </div>
        </div>

        <div className="flex min-h-0 flex-col md:flex-row flex-1 overflow-hidden">
          {/* Preview Area */}
          <div className="flex-1 min-w-0 bg-pp-surface-2 p-2 md:p-6 overflow-auto flex items-start justify-center">
            {loading ? (
              <div className="flex items-center justify-center h-full">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-pp-primary" />
              </div>
            ) : (
              <div
                className="bg-pp-surface shadow-pp-lg"
                style={{
                  width: `${previewWidth}mm`,
                  minHeight: `${previewHeight}mm`,
                  transform: `scale(${scale})`,
                  transformOrigin: 'top center',
                  padding: `${settings.margins.top}mm ${settings.margins.right}mm ${settings.margins.bottom}mm ${settings.margins.left}mm`
                }}
              >
                <div ref={contentRef}>
                  {typeof children === 'function' ? children(settings) : children}
                </div>
              </div>
            )}
          </div>

          {/* Settings Panel */}
          {showSettings && (
            <div className="w-full md:w-72 border-t md:border-t-0 md:border-s border-pp-border bg-pp-surface p-4 overflow-y-auto max-h-60 md:max-h-none">
              <h3 className="font-semibold mb-4">{t('preview.settingsTitle')}</h3>

              {/* Paper Size */}
              <div className="mb-4">
                <Select<PaperSize>
                  items={paperOptions}
                  value={settings.paperSize}
                  onValueChange={(value) => { if (value) updateSettings({ paperSize: value }) }}
                >
                  <SelectLabel className="block text-sm font-medium text-pp-fg-soft mb-1">
                    {t('preview.paperSize')}
                  </SelectLabel>
                  <SelectTrigger className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 text-start border border-pp-border rounded focus:ring-2 focus:ring-pp-ring focus:border-pp-primary">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="z-[60] min-w-[var(--anchor-width)] max-h-[var(--available-height)] overflow-y-auto bg-pp-surface text-pp-fg border border-pp-border rounded shadow-pp-lg">
                    {paperOptions.map(({ value, label }) => (
                      <SelectItem key={value} value={value} className="flex items-center min-h-[44px] xl:min-h-0 cursor-pointer px-3 py-2 data-highlighted:bg-pp-surface-2">
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Orientation */}
              <div className="mb-4">
                <span className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('preview.orientation')}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => updateSettings({ orientation: 'portrait' })}
                    className={`flex-1 min-h-[44px] xl:min-h-0 px-3 py-2 border rounded text-sm font-medium transition-colors ${
                      settings.orientation === 'portrait'
                        ? 'bg-pp-info-soft border-pp-primary text-pp-primary'
                        : 'border-pp-border hover:bg-pp-surface-2'
                    }`}
                    aria-pressed={settings.orientation === 'portrait'}
                  >
                    {t('preview.portrait')}
                  </button>
                  <button
                    type="button"
                    onClick={() => updateSettings({ orientation: 'landscape' })}
                    className={`flex-1 min-h-[44px] xl:min-h-0 px-3 py-2 border rounded text-sm font-medium transition-colors ${
                      settings.orientation === 'landscape'
                        ? 'bg-pp-info-soft border-pp-primary text-pp-primary'
                        : 'border-pp-border hover:bg-pp-surface-2'
                    }`}
                    aria-pressed={settings.orientation === 'landscape'}
                  >
                    {t('preview.landscape')}
                  </button>
                </div>
              </div>

              {/* Copies */}
              <div className="mb-4">
                <label className="block text-sm font-medium text-pp-fg-soft mb-1" htmlFor="print-copies">
                  {t('preview.copies')}
                </label>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => updateSettings({ copies: Math.max(1, settings.copies - 1) })}
                    className="size-[44px] xl:size-8 p-2 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                    aria-label={t('preview.decreaseCopies')}
                  >
                    <Minus className="w-4 h-4" />
                  </Button>
                  <Input
                    id="print-copies"
                    type="number"
                    value={settings.copies}
                    onChange={(e) => updateSettings({ copies: Math.max(1, Math.min(MAX_COPIES, parseInt(e.target.value) || 1)) })}
                    className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 w-16 px-3 py-2 text-center text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                    min={1}
                    max={MAX_COPIES}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => updateSettings({ copies: Math.min(MAX_COPIES, settings.copies + 1) })}
                    className="size-[44px] xl:size-8 p-2 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                    aria-label={t('preview.increaseCopies')}
                  >
                    <Plus className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              {/* Margins */}
              <div className="mb-4">
                <span className="block text-sm font-medium text-pp-fg-soft mb-2">
                  {t('preview.margins')}
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
                    <div key={side}>
                      <label className="block text-xs text-pp-fg-muted mb-1" htmlFor={`margin-${side}`}>
                        {t(`preview.margin${side[0].toUpperCase()}${side.slice(1)}` as Parameters<typeof t>[0])}
                      </label>
                      <Input
                        id={`margin-${side}`}
                        type="number"
                        value={settings.margins[side]}
                        onChange={(e) => updateMargin(side, parseInt(e.target.value) || 0)}
                        className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 w-full px-2 py-1 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                        min={0}
                        max={MAX_MARGIN}
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Display Options */}
              <div className="mb-4">
                <span className="block text-sm font-medium text-pp-fg-soft mb-2">
                  {t('preview.displayOptions')}
                </span>
                <div className="space-y-2">
                  <label className="flex items-center gap-2 min-h-[44px] xl:min-h-0">
                    <input
                      type="checkbox"
                      checked={settings.showHeader}
                      onChange={(e) => updateSettings({ showHeader: e.target.checked })}
                      className="rounded border-pp-border"
                    />
                    <span className="text-sm">{t('preview.showHeader')}</span>
                  </label>
                  <label className="flex items-center gap-2 min-h-[44px] xl:min-h-0">
                    <input
                      type="checkbox"
                      checked={settings.showFooter}
                      onChange={(e) => updateSettings({ showFooter: e.target.checked })}
                      className="rounded border-pp-border"
                    />
                    <span className="text-sm">{t('preview.showFooter')}</span>
                  </label>
                  <label className="flex items-center gap-2 min-h-[44px] xl:min-h-0">
                    <input
                      type="checkbox"
                      checked={settings.showLogo}
                      onChange={(e) => updateSettings({ showLogo: e.target.checked })}
                      className="rounded border-pp-border"
                    />
                    <span className="text-sm">{t('preview.showLogo')}</span>
                  </label>
                </div>
              </div>

              {/* Watermark */}
              <div className="mb-4">
                <span className="block text-sm font-medium text-pp-fg-soft mb-2">
                  {t('preview.watermark')}
                </span>
                <div className="space-y-2">
                  <label className="flex items-center gap-2 min-h-[44px] xl:min-h-0">
                    <input
                      type="checkbox"
                      checked={!!settings.watermark?.text}
                      onChange={(e) => {
                        if (e.target.checked) {
                          updateSettings({ watermark: { text: t('printPreview.defaultWatermark'), opacity: 0.08, rotation: -45 } })
                        } else {
                          updateSettings({ watermark: null })
                        }
                      }}
                      className="rounded border-pp-border"
                    />
                    <span className="text-sm">{t('preview.enableWatermark')}</span>
                  </label>
                  {settings.watermark?.text && (
                    <>
                      <div>
                        <label className="block text-xs text-pp-fg-muted mb-1" htmlFor="watermark-text">
                          {t('preview.watermarkText')}
                        </label>
                        <Input
                          id="watermark-text"
                          type="text"
                          value={settings.watermark.text}
                          onChange={(e) => {
                            const text = e.target.value.slice(0, 20)
                            updateSettings({ watermark: { ...settings.watermark!, text } })
                          }}
                          className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 w-full px-2 py-1 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                          maxLength={20}
                          placeholder={t('printPreview.defaultWatermark')}
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-pp-fg-muted mb-1" htmlFor="watermark-opacity">
                          {t('preview.watermarkOpacity', { percent: Math.round((settings.watermark.opacity || 0.08) * 100) })}
                        </label>
                        <input
                          id="watermark-opacity"
                          type="range"
                          min={5}
                          max={30}
                          value={Math.round((settings.watermark.opacity || 0.08) * 100)}
                          onChange={(e) => {
                            updateSettings({ watermark: { ...settings.watermark!, opacity: parseInt(e.target.value) / 100 } })
                          }}
                          className="w-full min-h-[44px] xl:min-h-0"
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 px-4 md:px-6 py-3 md:py-4 border-t border-pp-border bg-pp-surface-2">
          <DialogClose
            render={<Button type="button" variant="ghost" />}
            className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 px-4 py-2 text-pp-fg-soft hover:bg-pp-surface-3 hover:text-pp-fg active:bg-pp-surface-3 dark:hover:bg-pp-surface-3 dark:hover:text-pp-fg"
          >
            {t('preview.cancel')}
          </DialogClose>
          <Button
            type="button"
            onClick={handlePrint}
            disabled={loading}
            className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 px-6 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            aria-label={t('preview.printDocument')}
          >
            <Printer className="w-4 h-4" />
            {t('preview.print')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The name of a paper size in the language of the preview, or the name the
 * product knows when the size is not one of them.
 */
function paperSizeLabel(
  t: PreviewTranslator,
  key: string,
  fallback: string
): string {
  const translated = t(`paperSizes.${key}` as Parameters<PreviewTranslator>[0])
  return translated || fallback
}

/**
 * The sentence of a save that another user won.
 *
 * The body of the answer names the outcome, and the adapter turns it into the
 * sentence of the screen. A body the adapter does not know falls back to the
 * sentence of the status.
 */
function describeConflict(
  body: unknown,
  status: number,
  describe: (descriptor: ErrorDescriptor) => string,
  describeStatus: (status: number) => string
): string {
  const descriptor = resolveErrorDescriptor(body)
  if (descriptor && descriptor.code === 'CONFLICT') {
    return describe(descriptor)
  }
  return describeStatus(status)
}

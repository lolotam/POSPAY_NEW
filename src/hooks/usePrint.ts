'use client'

import { useState, useCallback } from 'react'
import { useLocale } from 'next-intl'
import { DocumentType, PaperSize, PrintSettings, DocumentPrintSettings, DEFAULT_PRINT_SETTINGS, PAPER_SIZES } from '@/lib/print/types'
import { executePrint, buildPrintStyles, resolvePrintLocale } from '@/lib/print/print-executor'
import { capturePrintContext, type PrintContext } from '@/lib/print/print-context'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useFormattingClock } from '@/components/i18n/FormattingClockProvider'
import { toAppLocale, type AppLocale } from '@/i18n/config'

interface UsePrintOptions {
  documentType: DocumentType
  title: string
  getContent: (context: PrintContext) => string
  businessInfo?: {
    name: string
    address?: string
    phone?: string
    email?: string
    taxId?: string
  }
}

interface UsePrintReturn {
  isPrintPreviewOpen: boolean
  openPrintPreview: () => void
  closePrintPreview: () => void
  printDirect: () => Promise<void>
  settings: PrintSettings
  loadSettings: () => Promise<void>
  /** The language of the preview, captured when the preview was opened. */
  previewLocale: AppLocale
  /**
   * The context of the printed document (station 2.7h): the language, the date
   * pattern, the clock, the zone and the currency captured when the preview
   * opened or when the direct print started. It is null before the first
   * print.
   */
  previewContext: PrintContext | null
}

export function usePrint(options: UsePrintOptions): UsePrintReturn {
  const { documentType, title, getContent } = options
  const activeLocale = useLocale()
  const company = useCompanyOptional()
  const clock = useFormattingClock()
  const [isPrintPreviewOpen, setIsPrintPreviewOpen] = useState(false)
  const [settings, setSettings] = useState<PrintSettings>(DEFAULT_PRINT_SETTINGS[documentType])
  const [previewLocale, setPreviewLocale] = useState<AppLocale>(
    () => resolvePrintLocale(toAppLocale(activeLocale))
  )
  const [previewContext, setPreviewContext] = useState<PrintContext | null>(null)

  /**
   * The context of the printed document (station 2.7h).
   *
   * The language, the date pattern, the clock, the zone and the currency of
   * the tenant are captured before the settings of the printer are loaded, so
   * the document of a print that begins in one language and finishes in
   * another is the document of the beginning.
   */
  const captureContext = useCallback(
    () =>
      capturePrintContext({
        locale: activeLocale,
        dateFormat: company?.dateFormat ?? null,
        timeFormat: company?.timeFormat ?? null,
        tenantTimeZone: company?.timezone ?? null,
        currency: company?.currency ?? null,
        referenceTime: clock ?? new Date(),
      }),
    [
      activeLocale,
      company?.dateFormat,
      company?.timeFormat,
      company?.timezone,
      company?.currency,
      clock,
    ],
  )

  const loadLatestSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/print-settings')
      if (res.ok) {
        const allSettings: DocumentPrintSettings = await res.json()
        if (allSettings[documentType]) {
          setSettings(allSettings[documentType])
          return allSettings[documentType]
        }
      }
    } catch (error) {
      console.error('Failed to load print settings:', error)
    }
  }, [documentType])

  const loadSettings = useCallback(async () => {
    await loadLatestSettings()
  }, [loadLatestSettings])

  const openPrintPreview = useCallback(() => {
    // The context of the document is captured here, before the settings are
    // loaded, and it does not change while the preview stays open.
    const context = captureContext()
    setPreviewLocale(context.locale)
    setPreviewContext(context)
    loadSettings()
    setIsPrintPreviewOpen(true)
  }, [captureContext, loadSettings])

  const closePrintPreview = useCallback(() => {
    setIsPrintPreviewOpen(false)
  }, [])

  const printDirect = useCallback(async () => {
    // The context, the title and the content of the document are captured at
    // the call, before the first wait, so the document is printed in the
    // language and with the settings of the screen that asked for it.
    const context = captureContext()
    const locale = context.locale
    const documentTitle = title
    const content = getContent(context)

    if (!content) {
      console.error('No content to print')
      return
    }

    const printSettings = await loadLatestSettings() ?? settings
    const paperSize = PAPER_SIZES[printSettings.paperSize]
    const isLandscape = printSettings.orientation === 'landscape'
    const width = isLandscape ? paperSize.height : paperSize.width
    const height = isLandscape ? paperSize.width : paperSize.height
    const printStyles = buildPrintStyles(printSettings, width, height)

    const success = await executePrint(documentTitle, printStyles, content, locale)
    if (!success) {
      console.error('Print failed - popup may be blocked')
    }
  }, [captureContext, settings, title, getContent, loadLatestSettings])

  return {
    isPrintPreviewOpen,
    openPrintPreview,
    closePrintPreview,
    printDirect,
    settings,
    loadSettings,
    previewLocale,
    previewContext
  }
}

// Quick print function for one-off printing without hooks
export async function quickPrint(
  documentType: DocumentType,
  title: string,
  content: string,
  options?: { paperSize?: PaperSize; locale?: AppLocale }
): Promise<boolean> {
  // The language of the document is captured at the call, before the first
  // wait: the receipt is printed in the language of the screen that asked for
  // it, whatever the settings request returns later.
  const locale = resolvePrintLocale(options?.locale)

  let settings = DEFAULT_PRINT_SETTINGS[documentType]

  try {
    const res = await fetch('/api/print-settings')
    if (res.ok) {
      const allSettings: DocumentPrintSettings = await res.json()
      if (allSettings[documentType]) {
        settings = allSettings[documentType]
      }
    }
  } catch (error) {
    console.error('Failed to load print settings:', error)
  }

  // Allow caller to override paper size (e.g. from POS profile receiptPrintFormat)
  if (options?.paperSize && PAPER_SIZES[options.paperSize]) {
    settings = { ...settings, paperSize: options.paperSize }
  }

  const paperSize = PAPER_SIZES[settings.paperSize]
  const isLandscape = settings.orientation === 'landscape'
  const width = isLandscape ? paperSize.height : paperSize.width
  const height = isLandscape ? paperSize.width : paperSize.height
  const printStyles = buildPrintStyles(settings, width, height)

  return executePrint(title, printStyles, content, locale)
}

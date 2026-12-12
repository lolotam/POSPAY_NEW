'use client'

import { useState, useCallback } from 'react'
import { useLocale } from 'next-intl'
import { DocumentType, PaperSize, PrintSettings, DocumentPrintSettings, DEFAULT_PRINT_SETTINGS, PAPER_SIZES } from '@/lib/print/types'
import { executePrint, buildPrintStyles, resolvePrintLocale } from '@/lib/print/print-executor'
import { toAppLocale, type AppLocale } from '@/i18n/config'

interface UsePrintOptions {
  documentType: DocumentType
  title: string
  getContent: () => string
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
}

export function usePrint(options: UsePrintOptions): UsePrintReturn {
  const { documentType, title, getContent } = options
  const activeLocale = useLocale()
  const [isPrintPreviewOpen, setIsPrintPreviewOpen] = useState(false)
  const [settings, setSettings] = useState<PrintSettings>(DEFAULT_PRINT_SETTINGS[documentType])
  const [previewLocale, setPreviewLocale] = useState<AppLocale>(
    () => resolvePrintLocale(toAppLocale(activeLocale))
  )

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/print-settings')
      if (res.ok) {
        const allSettings: DocumentPrintSettings = await res.json()
        if (allSettings[documentType]) {
          setSettings(allSettings[documentType])
        }
      }
    } catch (error) {
      console.error('Failed to load print settings:', error)
    }
  }, [documentType])

  const openPrintPreview = useCallback(() => {
    // The language of the document is captured here, before the settings are
    // loaded, and it does not change while the preview stays open.
    setPreviewLocale(resolvePrintLocale(toAppLocale(activeLocale)))
    loadSettings()
    setIsPrintPreviewOpen(true)
  }, [activeLocale, loadSettings])

  const closePrintPreview = useCallback(() => {
    setIsPrintPreviewOpen(false)
  }, [])

  const printDirect = useCallback(async () => {
    // The language, the title and the content of the document are captured at
    // the call, before the first wait, so the document is printed in the
    // language of the screen that asked for it.
    const locale = resolvePrintLocale(toAppLocale(activeLocale))
    const documentTitle = title
    const content = getContent()

    await loadSettings()

    if (!content) {
      console.error('No content to print')
      return
    }

    const paperSize = PAPER_SIZES[settings.paperSize]
    const isLandscape = settings.orientation === 'landscape'
    const width = isLandscape ? paperSize.height : paperSize.width
    const height = isLandscape ? paperSize.width : paperSize.height
    const printStyles = buildPrintStyles(settings, width, height)

    const success = await executePrint(documentTitle, printStyles, content, locale)
    if (!success) {
      console.error('Print failed - popup may be blocked')
    }
  }, [activeLocale, settings, title, getContent, loadSettings])

  return {
    isPrintPreviewOpen,
    openPrintPreview,
    closePrintPreview,
    printDirect,
    settings,
    loadSettings,
    previewLocale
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

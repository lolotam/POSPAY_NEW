'use client'

import { useState, useRef, useEffect } from 'react'
import { Download, FileSpreadsheet, FileText, Printer, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { exportToExcel, exportToCSV, exportToPrint, type ExportColumn } from '@/lib/reports/export'

interface ReportExportButtonProps {
  data: Record<string, unknown>[]
  columns: ExportColumn[]
  reportName: string
  printElementId?: string
}

// The look of the report buttons: the same one the Button wrapper gave them
// before the ui-sdk migration, so the screens do not change shape.
const EXPORT_BUTTON_CLASS =
  'inline-flex h-auto min-h-[44px] xl:h-8 xl:min-h-0 items-center justify-center gap-2 whitespace-nowrap rounded border border-pp-border bg-pp-surface px-3 py-2 text-sm font-medium text-pp-fg-soft shadow-sm transition-colors hover:bg-pp-surface-2 active:bg-pp-surface-3 active:border-pp-fg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3'

const MENU_BUTTON_CLASS =
  'inline-flex h-auto min-h-[44px] xl:min-h-0 w-full items-center justify-start gap-2 whitespace-nowrap rounded-none px-3 py-2 text-sm font-normal text-pp-fg-soft transition-colors hover:bg-pp-surface-2 hover:text-pp-fg active:bg-pp-surface-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60 dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg'

export function ReportExportButton({ data, columns, reportName, printElementId }: ReportExportButtonProps) {
  const t = useTranslations('reports.shell')
  const [open, setOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  async function handleExcel() {
    setExporting(true)
    try {
      await exportToExcel(data, columns, reportName)
    } finally {
      setExporting(false)
      setOpen(false)
    }
  }

  function handleCSV() {
    exportToCSV(data, columns, reportName)
    setOpen(false)
  }

  function handlePrint() {
    if (printElementId) {
      exportToPrint(printElementId)
    }
    setOpen(false)
  }

  const disabled = !data || data.length === 0

  return (
    <div ref={ref} className="relative">
      <Button
        type="button"
        data-pospay-button=""
        pendingAnnouncement=""
        onClick={() => setOpen(!open)}
        disabled={disabled}
        className={EXPORT_BUTTON_CLASS}
      >
        {exporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
        <span>{t('export.label')}</span>
      </Button>

      {open && (
        <div className="absolute end-0 top-full mt-1 w-48 max-w-[calc(100vw-2rem)] bg-pp-surface border border-pp-border rounded shadow-pp-lg z-50 py-1">
          <Button
            type="button"
            data-pospay-button=""
            pendingAnnouncement=""
            onClick={handleExcel}
            disabled={exporting}
            className={MENU_BUTTON_CLASS}
          >
            <FileSpreadsheet size={14} className="text-pp-success" />
            <span>{t('export.excel')}</span>
          </Button>
          <Button
            type="button"
            data-pospay-button=""
            pendingAnnouncement=""
            onClick={handleCSV}
            className={MENU_BUTTON_CLASS}
          >
            <FileText size={14} className="text-pp-primary" />
            <span>{t('export.csv')}</span>
          </Button>
          {printElementId && (
            <Button
              type="button"
              data-pospay-button=""
              pendingAnnouncement=""
              onClick={handlePrint}
              className={MENU_BUTTON_CLASS}
            >
              <Printer size={14} className="text-pp-fg-soft" />
              <span>{t('export.print')}</span>
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

'use client'

import { useState, useRef, useEffect } from 'react'
import { Download, FileSpreadsheet, FileText, Printer, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { exportToExcel, exportToCSV, exportToPrint, type ExportColumn } from '@/lib/reports/export'

interface ReportExportButtonProps {
  data: Record<string, unknown>[]
  columns: ExportColumn[]
  reportName: string
  printElementId?: string
}

export function ReportExportButton({ data, columns, reportName, printElementId }: ReportExportButtonProps) {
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
        variant="outline"
        onClick={() => setOpen(!open)}
        disabled={disabled}
        className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
      >
        {exporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
        Export
      </Button>

      {open && (
        <div className="absolute end-0 top-full mt-1 w-48 max-w-[calc(100vw-2rem)] bg-pp-surface border border-pp-border rounded shadow-pp-lg z-50 py-1">
          <Button
            type="button"
            variant="ghost"
            onClick={handleExcel}
            disabled={exporting}
            className="w-full justify-start rounded-none h-auto min-h-[44px] xl:min-h-0 px-3 py-2 font-normal text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg-soft dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg-soft"
          >
            <FileSpreadsheet size={14} className="text-pp-success" />
            Excel (.xlsx)
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={handleCSV}
            className="w-full justify-start rounded-none h-auto min-h-[44px] xl:min-h-0 px-3 py-2 font-normal text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg-soft dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg-soft"
          >
            <FileText size={14} className="text-pp-primary" />
            CSV (.csv)
          </Button>
          {printElementId && (
            <Button
              type="button"
              variant="ghost"
              onClick={handlePrint}
              className="w-full justify-start rounded-none h-auto min-h-[44px] xl:min-h-0 px-3 py-2 font-normal text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg-soft dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg-soft"
            >
              <Printer size={14} className="text-pp-fg-soft" />
              Print / PDF
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Loader2, AlertCircle, Download, Search, X, ChevronUp, ChevronDown } from 'lucide-react'
import { toast } from '@/components/ui/toast'
import type { CellValue, Workbook, Worksheet } from 'exceljs'

interface ExcelViewerProps {
  contentUrl: string
  fileName: string
  fileType: string
}

interface CellPosition {
  row: number
  col: number
}

interface SelectionRange {
  startRow: number
  startCol: number
  endRow: number
  endCol: number
}

const MAX_ROWS = 10000
const MIN_COL_WIDTH = 60
const MAX_COL_WIDTH = 300
const DEFAULT_COL_WIDTH = 100


function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

// ExcelJS returns dates as UTC-based Date objects, so read the UTC fields
function formatDate(date: Date): string {
  const hasTime = date.getUTCHours() !== 0 || date.getUTCMinutes() !== 0 || date.getUTCSeconds() !== 0
  const time = `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}${date.getUTCSeconds() ? `:${pad2(date.getUTCSeconds())}` : ''}`
  // Time-only cells are stored on the 1899-12-30 epoch
  if (date.getUTCFullYear() <= 1900) return time
  const day = `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
  return hasTime ? `${day} ${time}` : day
}

// Apply the common number formats (decimals, thousands separator, percent); anything else shows the raw number
function formatNumber(value: number, numFmt?: string): string {
  if (!numFmt || numFmt === 'General') return String(value)
  const section = numFmt.split(';')[0].replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')
  if (/e[+-]/i.test(section)) return String(value) // scientific notation is not reproduced
  const match = /([#0?,]+)(?:\.([0#?]+))?(%?)/.exec(section)
  if (!match) return String(value)
  const [, integerPart, decimalPart = '', percent] = match
  const decimals = decimalPart.length
  const shown = percent ? value * 100 : value
  const text = shown.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: integerPart.includes(','),
  })
  return percent ? `${text}%` : text
}

// Convert an ExcelJS cell value to the text shown in the grid
// (rich text -> plain text, formula -> cached result, hyperlink -> display text)
function displayValue(value: CellValue | undefined, numFmt?: string): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return formatDate(value)
  if (typeof value === 'string') return value
  if (typeof value === 'number') return formatNumber(value, numFmt)
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if ('richText' in value) return value.richText.map(part => part.text).join('')
  if ('hyperlink' in value) {
    const text = value.text as unknown
    return typeof text === 'string' ? text : displayValue(text as CellValue, numFmt)
  }
  if ('formula' in value || 'sharedFormula' in value) return displayValue(value.result as CellValue | undefined, numFmt)
  if ('error' in value) return value.error
  return ''
}

function worksheetToRows(sheet: Worksheet): { rows: string[][]; totalRows: number } {
  const totalRows = sheet.rowCount
  const rows: string[][] = []

  for (let rowNumber = 1; rowNumber <= Math.min(totalRows, MAX_ROWS); rowNumber++) {
    const cells: string[] = []
    sheet.findRow(rowNumber)?.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      while (cells.length < colNumber - 1) cells.push('')
      cells[colNumber - 1] = displayValue(cell.value, cell.numFmt)
    })
    rows.push(cells)
  }

  // Drop trailing blank rows (e.g. styled-but-empty rows)
  while (rows.length > 0 && rows[rows.length - 1].every(cell => cell === '')) rows.pop()

  return { rows, totalRows: totalRows > MAX_ROWS ? totalRows : rows.length }
}

function getColumnLabel(index: number): string {
  let label = ''
  let n = index
  while (n >= 0) {
    label = String.fromCharCode(65 + (n % 26)) + label
    n = Math.floor(n / 26) - 1
  }
  return label
}

function normalizeRange(range: SelectionRange): SelectionRange {
  return {
    startRow: Math.min(range.startRow, range.endRow),
    startCol: Math.min(range.startCol, range.endCol),
    endRow: Math.max(range.startRow, range.endRow),
    endCol: Math.max(range.startCol, range.endCol),
  }
}

function isCellInRange(row: number, col: number, range: SelectionRange | null): boolean {
  if (!range) return false
  const r = normalizeRange(range)
  return row >= r.startRow && row <= r.endRow && col >= r.startCol && col <= r.endCol
}

export default function ExcelViewer({ contentUrl, fileName }: ExcelViewerProps) {
  const t = useTranslations('ui')
  // Core state
  const [workbook, setWorkbook] = useState<Workbook | null>(null)
  const [activeSheet, setActiveSheet] = useState<string>('')
  const [sheetData, setSheetData] = useState<string[][]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [truncated, setTruncated] = useState(false)
  const [totalRows, setTotalRows] = useState(0)

  // Selection
  const [selectedCell, setSelectedCell] = useState<CellPosition | null>(null)
  const [selectionRange, setSelectionRange] = useState<SelectionRange | null>(null)

  // Search
  const [showSearch, setShowSearch] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchMatches, setSearchMatches] = useState<CellPosition[]>([])
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0)

  // Column widths
  const [colWidths, setColWidths] = useState<number[]>([])

  // Refs
  const containerRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  // Load file
  useEffect(() => {
    let cancelled = false

    async function loadFile() {
      setLoading(true)
      setError(null)
      try {
        const [response, ExcelJS] = await Promise.all([
          fetch(contentUrl),
          import('exceljs'),
        ])

        if (!response.ok) throw new Error(t('docxViewer.loadStatus', { status: response.status }))
        const arrayBuffer = await response.arrayBuffer()

        // OLE2 container signature: legacy .xls (BIFF) or an encrypted/password-protected .xlsx
        const signature = new Uint8Array(arrayBuffer.slice(0, 4))
        if (signature[0] === 0xd0 && signature[1] === 0xcf && signature[2] === 0x11 && signature[3] === 0xe0) {
          throw new Error(fileName.toLowerCase().endsWith('.xls')
            ? t('excelViewer.legacy', { oldExtension: '.xls', newExtension: '.xlsx' })
            : t('excelViewer.password'))
        }

        const wb = new (ExcelJS.default ?? ExcelJS).Workbook()
        // exceljs types declare Buffer, but JSZip accepts an ArrayBuffer in the browser
        await wb.xlsx.load(arrayBuffer as unknown as Parameters<typeof wb.xlsx.load>[0])

        if (!cancelled) {
          setWorkbook(wb)
          if (wb.worksheets.length > 0) {
            setActiveSheet(wb.worksheets[0].name)
          }
        }
      } catch (err) {
        if (!cancelled) {
          const message = err instanceof Error ? err.message : t('excelViewer.loadFailed')
          if (message.includes('password') || message.includes('encrypt')) {
            setError(t('excelViewer.password'))
          } else {
            setError(message)
          }
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadFile()
    return () => { cancelled = true }
  }, [contentUrl, fileName, t])

  // Parse active sheet into 2D array
  useEffect(() => {
    if (!workbook || !activeSheet) return

    const sheet = workbook.getWorksheet(activeSheet)
    if (!sheet) return

    const { rows, totalRows: sheetTotalRows } = worksheetToRows(sheet)

    setTotalRows(sheetTotalRows)
    setTruncated(sheetTotalRows > MAX_ROWS)

    setSheetData(rows)

    // Auto-calculate column widths
    const maxCols = rows.reduce((max, row) => Math.max(max, row.length), 0)
    const widths: number[] = []
    for (let col = 0; col < maxCols; col++) {
      let maxLen = getColumnLabel(col).length
      for (let row = 0; row < Math.min(rows.length, 100); row++) {
        const val = rows[row]?.[col] || ''
        maxLen = Math.max(maxLen, val.length)
      }
      widths.push(Math.min(MAX_COL_WIDTH, Math.max(MIN_COL_WIDTH, maxLen * 8 + 16)))
    }
    setColWidths(widths)

    // Reset selection when sheet changes
    setSelectedCell(null)
    setSelectionRange(null)
    setSearchQuery('')
    setSearchMatches([])
  }, [workbook, activeSheet])

  // Search
  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchMatches([])
      setCurrentMatchIndex(0)
      return
    }

    const query = searchQuery.toLowerCase()
    const matches: CellPosition[] = []
    for (let row = 0; row < sheetData.length; row++) {
      for (let col = 0; col < sheetData[row].length; col++) {
        if (sheetData[row][col].toLowerCase().includes(query)) {
          matches.push({ row, col })
        }
      }
    }
    setSearchMatches(matches)
    setCurrentMatchIndex(0)
  }, [searchQuery, sheetData])

  // Scroll search match into view
  useEffect(() => {
    if (searchMatches.length === 0) return
    const match = searchMatches[currentMatchIndex]
    if (!match) return

    const cellEl = containerRef.current?.querySelector(`[data-cell="${match.row}-${match.col}"]`)
    cellEl?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' })
  }, [currentMatchIndex, searchMatches])

  const maxCols = useMemo(() => {
    return sheetData.reduce((max, row) => Math.max(max, row.length), 0)
  }, [sheetData])

  // Cell click handler
  const handleCellClick = useCallback((row: number, col: number, shiftKey: boolean) => {
    if (shiftKey && selectedCell) {
      setSelectionRange({
        startRow: selectedCell.row,
        startCol: selectedCell.col,
        endRow: row,
        endCol: col,
      })
    } else {
      setSelectedCell({ row, col })
      setSelectionRange(null)
    }
  }, [selectedCell])

  // Copy selected cells
  const handleCopy = useCallback(() => {
    let text = ''

    if (selectionRange) {
      const r = normalizeRange(selectionRange)
      for (let row = r.startRow; row <= r.endRow; row++) {
        const rowCells: string[] = []
        for (let col = r.startCol; col <= r.endCol; col++) {
          rowCells.push(sheetData[row]?.[col] || '')
        }
        text += rowCells.join('\t') + '\n'
      }
    } else if (selectedCell) {
      text = sheetData[selectedCell.row]?.[selectedCell.col] || ''
    }

    if (text) {
      navigator.clipboard.writeText(text.trimEnd()).then(() => {
        toast.success(t('excelViewer.copied'))
      }).catch(() => {
        toast.error(t('excelViewer.copyFailed'))
      })
    }
  }, [selectionRange, selectedCell, sheetData, t])

  // Keyboard handler
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const ctrl = e.ctrlKey || e.metaKey

      // Ctrl+F: toggle search
      if (ctrl && e.key === 'f') {
        e.preventDefault()
        e.stopPropagation()
        setShowSearch(prev => {
          if (!prev) {
            setTimeout(() => searchInputRef.current?.focus(), 50)
          }
          return !prev
        })
        return
      }

      // Ctrl+C: copy
      if (ctrl && e.key === 'c') {
        e.preventDefault()
        e.stopPropagation()
        handleCopy()
        return
      }

      // Escape: close search or clear selection
      if (e.key === 'Escape') {
        if (showSearch) {
          setShowSearch(false)
          setSearchQuery('')
          setSearchMatches([])
        } else {
          setSelectedCell(null)
          setSelectionRange(null)
        }
        return
      }

      // Search navigation
      if (showSearch && searchMatches.length > 0) {
        if (e.key === 'Enter') {
          e.preventDefault()
          setCurrentMatchIndex(prev =>
            e.shiftKey
              ? (prev - 1 + searchMatches.length) % searchMatches.length
              : (prev + 1) % searchMatches.length
          )
          return
        }
      }

      // Arrow key navigation
      if (selectedCell && !showSearch) {
        const { row, col } = selectedCell
        let newRow = row
        let newCol = col

        switch (e.key) {
          case 'ArrowUp': newRow = Math.max(0, row - 1); break
          case 'ArrowDown': newRow = Math.min(sheetData.length - 1, row + 1); break
          case 'ArrowLeft': newCol = Math.max(0, col - 1); break
          case 'ArrowRight': newCol = Math.min(maxCols - 1, col + 1); break
          case 'Tab':
            e.preventDefault()
            newCol = e.shiftKey ? Math.max(0, col - 1) : Math.min(maxCols - 1, col + 1)
            break
          default: return
        }

        if (newRow !== row || newCol !== col) {
          e.preventDefault()
          if (e.shiftKey && e.key.startsWith('Arrow')) {
            setSelectionRange(prev => ({
              startRow: prev ? prev.startRow : row,
              startCol: prev ? prev.startCol : col,
              endRow: newRow,
              endCol: newCol,
            }))
          } else {
            setSelectedCell({ row: newRow, col: newCol })
            setSelectionRange(null)
          }

          // Scroll into view
          const cellEl = containerRef.current?.querySelector(`[data-cell="${newRow}-${newCol}"]`)
          cellEl?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [selectedCell, selectionRange, showSearch, searchMatches, sheetData, maxCols, handleCopy])

  // Column resize handler
  const handleColumnResize = useCallback((colIndex: number, startX: number) => {
    const startWidth = colWidths[colIndex] || DEFAULT_COL_WIDTH

    function onMouseMove(e: MouseEvent) {
      const delta = e.clientX - startX
      setColWidths(prev => {
        const next = [...prev]
        next[colIndex] = Math.max(MIN_COL_WIDTH, Math.min(MAX_COL_WIDTH, startWidth + delta))
        return next
      })
    }

    function onMouseUp() {
      document.removeEventListener('mousemove', onMouseMove)
      document.removeEventListener('mouseup', onMouseUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }

    document.addEventListener('mousemove', onMouseMove)
    document.addEventListener('mouseup', onMouseUp)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }, [colWidths])

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center text-pp-fg p-8">
        <Loader2 size={32} className="animate-spin mb-3" />
        <p className="text-sm text-pp-fg-muted">{t('excelViewer.loadingSpreadsheet')}</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center text-pp-fg p-8">
        <AlertCircle size={48} className="text-pp-warning mb-4" />
        <p className="text-lg mb-2">{t('excelViewer.cannotPreview')}</p>
        <p className="text-sm text-pp-fg-muted mb-4">{error}</p>
        <a
          href={contentUrl}
          download={fileName}
          className="min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover rounded transition flex items-center gap-2"
        >
          <Download size={16} />
          {t('docxViewer.download', { name: fileName })}
        </a>
      </div>
    )
  }

  if (!workbook) return null

  return (
    <div className="w-full h-full flex flex-col" onClick={(e) => e.stopPropagation()}>
      {/* Search bar */}
      {showSearch && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 bg-pp-surface-2 border-b border-pp-border flex-shrink-0">
          <Search size={14} className="text-pp-fg-muted" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('excelViewer.find')}
            className="flex-1 min-w-0 bg-pp-surface text-pp-fg text-sm px-2 py-1 rounded border border-pp-border-strong placeholder:text-pp-fg-muted focus:outline-none focus:ring-1 focus:ring-pp-ring max-w-xs"
            autoFocus
          />
          {searchMatches.length > 0 && (
            <span className="text-xs text-pp-fg-muted whitespace-nowrap">
              {t('excelViewer.matchCount', { current: currentMatchIndex + 1, count: searchMatches.length })}
            </span>
          )}
          {searchQuery && searchMatches.length === 0 && (
            <span className="text-xs text-pp-fg-muted">{t('excelViewer.noMatches')}</span>
          )}
          <button
            type="button"
            onClick={() => setCurrentMatchIndex(prev => (prev - 1 + searchMatches.length) % searchMatches.length)}
            disabled={searchMatches.length === 0}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-fg disabled:opacity-30 rounded"
            title={t('excelViewer.previous', { shortcut: 'Shift+Enter' })}
          >
            <ChevronUp size={14} />
          </button>
          <button
            type="button"
            onClick={() => setCurrentMatchIndex(prev => (prev + 1) % searchMatches.length)}
            disabled={searchMatches.length === 0}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-fg disabled:opacity-30 rounded"
            title={t('excelViewer.next', { shortcut: 'Enter' })}
          >
            <ChevronDown size={14} />
          </button>
          <button
            type="button"
            onClick={() => {
              setShowSearch(false)
              setSearchQuery('')
              setSearchMatches([])
            }}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-fg rounded"
            title={t('excelViewer.close', { shortcut: 'Esc' })}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Truncation warning */}
      {truncated && (
        <div className="px-3 py-1.5 bg-pp-warning-soft text-pp-warning text-xs flex-shrink-0">
          {t('excelViewer.truncatedRows', { shown: MAX_ROWS.toLocaleString(), total: totalRows.toLocaleString() })}
        </div>
      )}

      {/* Selected cell info */}
      {selectedCell && (
        <div className="px-3 py-1 bg-pp-surface-2 border-b border-pp-border text-xs text-pp-fg-muted flex items-center gap-3 flex-shrink-0">
          <span className="font-mono text-pp-fg">
            <bdi dir="ltr">{getColumnLabel(selectedCell.col)}{selectedCell.row + 1}</bdi>
          </span>
          <span className="text-pp-border-strong">|</span>
          <span className="truncate max-w-md">
            {sheetData[selectedCell.row]?.[selectedCell.col] || t('excelViewer.empty')}
          </span>
        </div>
      )}

      {/* Spreadsheet grid */}
      <div
        ref={containerRef}
        dir="ltr"
        className="flex-1 overflow-auto bg-pp-surface"
      >
        <table className="border-collapse text-xs sm:text-sm" style={{ minWidth: '100%' }}>
          <thead className="sticky top-0 z-10">
            <tr>
              {/* Corner cell */}
              <th className="sticky start-0 z-20 bg-pp-surface-3 border-b border-e border-pp-border-strong w-12 min-w-[48px]" />
              {/* Column headers */}
              {Array.from({ length: maxCols }, (_, colIdx) => (
                <th
                  key={colIdx}
                  className="relative bg-pp-surface-2 border-b border-e border-pp-border-strong px-1 py-1.5 text-xs font-medium text-pp-fg-soft text-center select-none"
                  style={{ width: colWidths[colIdx] || DEFAULT_COL_WIDTH, minWidth: MIN_COL_WIDTH }}
                >
                  {getColumnLabel(colIdx)}
                  {/* Resize handle */}
                  <div
                    className="absolute top-0 end-0 w-1 h-full cursor-col-resize hover:bg-pp-accent"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      handleColumnResize(colIdx, e.clientX)
                    }}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheetData.map((row, rowIdx) => (
              <tr key={rowIdx}>
                {/* Row number */}
                <td className="sticky start-0 z-[5] bg-pp-surface-2 border-b border-e border-pp-border text-xs text-pp-fg-muted text-center font-mono py-0.5 select-none">
                  {rowIdx + 1}
                </td>
                {/* Data cells */}
                {Array.from({ length: maxCols }, (_, colIdx) => {
                  const value = row[colIdx] || ''
                  const isSelected = selectedCell?.row === rowIdx && selectedCell?.col === colIdx
                  const isInRange = isCellInRange(rowIdx, colIdx, selectionRange)
                  const isSearchMatch = searchMatches.some(m => m.row === rowIdx && m.col === colIdx)
                  const isCurrentMatch = searchMatches[currentMatchIndex]?.row === rowIdx &&
                    searchMatches[currentMatchIndex]?.col === colIdx

                  return (
                    <td
                      key={colIdx}
                      data-cell={`${rowIdx}-${colIdx}`}
                      onClick={(e) => handleCellClick(rowIdx, colIdx, e.shiftKey)}
                      className={`border-b border-e border-pp-border px-2 py-0.5 text-xs sm:text-sm text-pp-fg whitespace-nowrap cursor-cell truncate ${
                        isCurrentMatch
                          ? 'bg-pp-accent-soft text-pp-accent-soft-fg'
                          : isSearchMatch
                            ? 'bg-pp-warning-soft'
                            : isInRange
                              ? 'bg-pp-info-soft'
                              : ''
                      } ${isSelected ? 'ring-2 ring-pp-ring ring-inset z-[1] relative' : ''}`}
                      style={{
                        maxWidth: colWidths[colIdx] || DEFAULT_COL_WIDTH,
                        minWidth: MIN_COL_WIDTH,
                      }}
                      title={value}
                    >
                      {value}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Sheet tabs */}
      {workbook.worksheets.length > 1 && (
        <div className="flex items-center gap-0 bg-pp-surface-2 border-t border-pp-border flex-shrink-0 overflow-x-auto">
          {workbook.worksheets.map(({ name }) => (
            <button
              key={name}
              type="button"
              onClick={() => setActiveSheet(name)}
              className={`min-h-[44px] xl:min-h-0 px-4 py-2 text-xs font-medium whitespace-nowrap border-e border-pp-border transition-colors ${
                activeSheet === name
                  ? 'bg-pp-surface text-pp-fg'
                  : 'text-pp-fg-muted hover:text-pp-fg hover:bg-pp-surface-3'
              }`}
            >
              {name}
            </button>
          ))}
        </div>
      )}

      {/* Keyboard hints */}
      <div className="flex flex-wrap items-center gap-4 px-3 py-1 bg-pp-surface-2 border-t border-pp-border text-[10px] text-pp-fg-muted flex-shrink-0">
        <span>{t('excelViewer.findShortcut', { shortcut: 'Ctrl+F' })}</span>
        <span>{t('excelViewer.copyShortcut', { shortcut: 'Ctrl+C' })}</span>
        <span>{t('excelViewer.navigateShortcut')}</span>
        <span>{t('excelViewer.rangeShortcut', { shortcut: 'Shift+Click' })}</span>
      </div>
    </div>
  )
}

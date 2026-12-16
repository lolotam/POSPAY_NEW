'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useMemo } from 'react'
import { Loader2, AlertCircle, Download } from 'lucide-react'

interface TextViewerProps {
  contentUrl: string
  fileName: string
  fileType: string
  mode?: 'text' | 'csv'
}

const MAX_LINES = 5000
const MAX_CSV_ROWS = 10000

function getColumnLabel(index: number): string {
  let label = ''
  let n = index
  while (n >= 0) {
    label = String.fromCharCode(65 + (n % 26)) + label
    n = Math.floor(n / 26) - 1
  }
  return label
}

export default function TextViewer({ contentUrl, fileName, fileType, mode: modeProp }: TextViewerProps) {
  const t = useTranslations('ui')
  const [content, setContent] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Determine mode from prop or file type
  const mode = modeProp || (fileType === 'text/csv' || fileName.endsWith('.csv') ? 'csv' : 'text')

  useEffect(() => {
    let cancelled = false

    async function loadFile() {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(contentUrl)
        if (!res.ok) throw new Error(t('docxViewer.loadStatus', { status: res.status }))
        const text = await res.text()
        if (!cancelled) setContent(text)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : t('textViewer.loadFailed'))
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadFile()
    return () => { cancelled = true }
  }, [contentUrl, t])

  // Parse CSV into rows
  const csvData = useMemo(() => {
    if (mode !== 'csv' || !content) return null

    const lines = content.split('\n').filter(l => l.trim())
    const truncated = lines.length > MAX_CSV_ROWS
    const rows = lines.slice(0, MAX_CSV_ROWS).map(line => {
      // Simple CSV parse: handle quoted fields
      const cells: string[] = []
      let current = ''
      let inQuotes = false
      for (let i = 0; i < line.length; i++) {
        const char = line[i]
        if (char === '"') {
          if (inQuotes && line[i + 1] === '"') {
            current += '"'
            i++
          } else {
            inQuotes = !inQuotes
          }
        } else if (char === ',' && !inQuotes) {
          cells.push(current.trim())
          current = ''
        } else {
          current += char
        }
      }
      cells.push(current.trim())
      return cells
    })

    return { rows, truncated, totalLines: lines.length }
  }, [content, mode])

  // Text lines
  const textLines = useMemo(() => {
    if (mode !== 'text' || !content) return null
    const lines = content.split('\n')
    const truncated = lines.length > MAX_LINES
    return {
      lines: lines.slice(0, MAX_LINES),
      truncated,
      totalLines: lines.length,
    }
  }, [content, mode])

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center text-pp-fg p-8">
        <Loader2 size={32} className="animate-spin mb-3" />
        <p className="text-sm text-pp-fg-muted">{mode === 'csv' ? t('excelViewer.loadingSpreadsheet') : t('textViewer.loadingText')}</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center text-pp-fg p-8">
        <AlertCircle size={48} className="text-pp-danger mb-4" />
        <p className="text-lg mb-2">{t('textViewer.loadFailed')}</p>
        <p className="text-sm text-pp-fg-muted mb-4">{error}</p>
        <a
          href={contentUrl}
          download={fileName}
          className="min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover rounded transition flex items-center gap-2"
        >
          <Download size={16} />
          {t('textViewer.download')}
        </a>
      </div>
    )
  }

  // CSV table view
  if (mode === 'csv' && csvData) {
    const maxCols = csvData.rows.reduce((max, row) => Math.max(max, row.length), 0)

    return (
      <div className="w-full max-w-6xl mx-auto p-4">
        {csvData.truncated && (
          <div className="mb-2 px-3 py-1.5 bg-pp-warning-soft text-pp-warning text-xs rounded">
            {t('excelViewer.truncatedRows', { shown: MAX_CSV_ROWS.toLocaleString(), total: csvData.totalLines.toLocaleString() })}
          </div>
        )}
        <div className="bg-pp-surface border border-pp-border rounded shadow-pp-md overflow-auto" style={{ maxHeight: 'calc(100dvh - 10rem)' }}>
          <table className="w-full border-collapse text-xs sm:text-sm">
            <thead className="sticky top-0 z-10">
              <tr className="bg-pp-surface-2 text-pp-fg-soft">
                <th className="sticky start-0 z-20 bg-pp-surface-3 text-pp-fg-muted text-xs font-normal px-2 py-1.5 border-b border-e border-pp-border-strong w-12 text-center">
                  #
                </th>
                {Array.from({ length: maxCols }, (_, i) => (
                  <th key={i} className="px-3 py-1.5 border-b border-e border-pp-border-strong text-xs font-medium text-start whitespace-nowrap">
                    {getColumnLabel(i)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {csvData.rows.map((row, rowIdx) => (
                <tr key={rowIdx} className="hover:bg-pp-surface-2">
                  <td className="sticky start-0 bg-pp-surface-2 text-pp-fg-muted text-xs px-2 py-1 border-b border-e border-pp-border text-center font-mono">
                    {rowIdx + 1}
                  </td>
                  {Array.from({ length: maxCols }, (_, colIdx) => (
                    <td key={colIdx} className="px-3 py-1 border-b border-e border-pp-border text-pp-fg whitespace-nowrap max-w-[300px] truncate">
                      {row[colIdx] || ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  // Plain text view
  if (mode === 'text' && textLines) {
    return (
      <div className="w-full max-w-5xl mx-auto p-4">
        {textLines.truncated && (
          <div className="mb-2 px-3 py-1.5 bg-pp-warning-soft text-pp-warning text-xs rounded">
            {t('textViewer.truncatedLines', { shown: MAX_LINES.toLocaleString(), total: textLines.totalLines.toLocaleString() })}
          </div>
        )}
        <div className="bg-pp-surface border border-pp-border rounded shadow-pp-md overflow-auto" style={{ maxHeight: 'calc(100dvh - 10rem)' }}>
          <table className="w-full font-mono text-xs sm:text-sm">
            <tbody>
              {textLines.lines.map((line, i) => (
                <tr key={i} className="hover:bg-pp-surface-2">
                  <td className="text-pp-fg-muted text-end px-3 py-0.5 select-none border-e border-pp-border sticky start-0 bg-pp-surface-2 w-12 text-xs">
                    {i + 1}
                  </td>
                  <td className="text-pp-fg px-3 py-0.5 whitespace-pre">{line}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  return null
}

'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect } from 'react'
import { Loader2, AlertCircle, Download } from 'lucide-react'
import { sanitizeHtml } from '@/lib/utils/sanitize-html'

interface DocxViewerProps {
  contentUrl: string
  fileName: string
  fileType: string
}

export default function DocxViewer({ contentUrl, fileName, fileType }: DocxViewerProps) {
  const t = useTranslations('ui')
  const [html, setHtml] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // .doc (old binary format) is not supported by mammoth
  const isOldDocFormat = fileType === 'application/msword' || fileName.endsWith('.doc')

  useEffect(() => {
    if (isOldDocFormat) {
      setLoading(false)
      setError(t('docxViewer.oldFormat', { extension: '.doc', app: 'Microsoft Word' }))
      return
    }

    let cancelled = false

    async function loadDocument() {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(contentUrl)
        if (!res.ok) throw new Error(t('docxViewer.loadStatus', { status: res.status }))
        const arrayBuffer = await res.arrayBuffer()

        const mammoth = await import('mammoth')
        const result = await mammoth.convertToHtml({ arrayBuffer })

        if (!cancelled) {
          setHtml(sanitizeHtml(result.value))
          if (result.messages.length > 0) {
            console.warn('Mammoth conversion warnings:', result.messages)
          }
        }
      } catch (err) {
        if (!cancelled) {
          const message = err instanceof Error ? err.message : t('docxViewer.loadFailed')
          if (message.includes('password') || message.includes('encrypted')) {
            setError(t('docxViewer.password'))
          } else {
            setError(message)
          }
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadDocument()
    return () => { cancelled = true }
  }, [contentUrl, isOldDocFormat, t])

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center text-pp-fg p-8">
        <Loader2 size={32} className="animate-spin mb-3" />
        <p className="text-sm text-pp-fg-muted">{t('docxViewer.loading')}</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center text-pp-fg p-8">
        <AlertCircle size={48} className="text-pp-warning mb-4" />
        <p className="text-lg mb-2">{t('docxViewer.cannotPreview')}</p>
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

  return (
    <div className="w-full max-w-4xl mx-auto p-4">
      <div
        className="bg-pp-surface border border-pp-border rounded shadow-pp-md overflow-auto"
        style={{ maxHeight: 'calc(100dvh - 10rem)' }}
      >
        <div
          className="p-8 prose prose-sm max-w-none
            prose-headings:text-pp-fg prose-p:text-pp-fg-soft
            prose-a:text-pp-accent prose-strong:text-pp-fg
            prose-table:border-collapse
            prose-th:border prose-th:border-pp-border-strong prose-th:px-3 prose-th:py-2 prose-th:bg-pp-surface-2
            prose-td:border prose-td:border-pp-border prose-td:px-3 prose-td:py-2
            prose-img:max-w-full prose-img:rounded"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
    </div>
  )
}

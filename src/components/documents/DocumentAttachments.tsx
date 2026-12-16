'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { Paperclip, Upload, Download, Trash2, Loader2, FileText, Image, File as FileIcon } from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { Button } from '@ui-sdk/react/button'
import { formatDate } from '@/lib/utils/date-format'
import { attachmentUrlOf } from '@/lib/files/attachment-url'

interface Attachment {
  id: string
  fileName: string
  fileType: string | null
  fileSize: number | null
  contentUrl?: string | null
  filePath?: string | null
  category: string | null
  description: string | null
  createdAt: string
  uploadedByUser?: { fullName: string | null } | null
}

interface DocumentAttachmentsProps {
  entityType: string
  entityId: string
  apiBasePath: string // e.g. '/api/purchase-orders/[id]/attachments'
  permission?: boolean
  onCountChange?: (count: number) => void
}

function getFileIcon(fileType: string | null) {
  if (!fileType) return <FileIcon className="h-4 w-4 text-pp-fg-muted" />
  // eslint-disable-next-line jsx-a11y/alt-text -- lucide-react icon, not an img element
  if (fileType.startsWith('image/')) return <Image className="h-4 w-4 text-pp-info" />
  if (fileType === 'application/pdf') return <FileText className="h-4 w-4 text-pp-danger" />
  return <FileIcon className="h-4 w-4 text-pp-fg-muted" />
}

function formatFileSize(bytes: number | null) {
  if (!bytes) return '-'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function DocumentAttachments({ entityType: _entityType, entityId: _entityId, apiBasePath, permission = true, onCountChange }: DocumentAttachmentsProps) {
  const t = useTranslations('ui')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const fetchAttachments = useCallback(async () => {
    try {
      const res = await fetch(apiBasePath)
      if (res.ok) {
        const data = await res.json()
        setAttachments(data)
        onCountChange?.(data.length)
      }
    } catch {
      // Silent fail
    } finally {
      setLoading(false)
    }
  }, [apiBasePath, onCountChange])

  useEffect(() => {
    fetchAttachments()
  }, [fetchAttachments])

  async function uploadFile(file: File) {
    setUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)

      const res = await fetch(apiBasePath, {
        method: 'POST',
        body: formData,
      })

      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || t('attachments.uploadFailed'))
      }

      toast.success(t('attachments.uploaded'))
      fetchAttachments()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('attachments.uploadFailed'))
    } finally {
      setUploading(false)
    }
  }

  async function handleDelete(attachmentId: string) {
    if (!confirm(t('attachments.deleteConfirm'))) return
    setDeleting(attachmentId)
    try {
      const res = await fetch(`${apiBasePath}?attachmentId=${attachmentId}`, {
        method: 'DELETE',
      })
      if (!res.ok) throw new Error('Failed')
      toast.success(t('attachments.deleted'))
      fetchAttachments()
    } catch {
      toast.error(t('attachments.deleteFailed'))
    } finally {
      setDeleting(null)
    }
  }

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (file) uploadFile(file)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files?.[0]
    if (file) uploadFile(file)
  }

  return (
    <div className="bg-pp-surface rounded border border-pp-border">
      <div className="flex items-center justify-between gap-2 p-4 border-b border-pp-border">
        <div className="flex items-center gap-2 min-w-0">
          <Paperclip className="h-4 w-4 text-pp-fg-muted flex-shrink-0" />
          <h3 className="text-sm font-medium text-pp-fg truncate">
            {t('attachments.titleWithCount', { count: attachments.length })}
          </h3>
        </div>
        {permission && (
          <>
            <Button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              {t('attachments.upload')}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={handleFileSelect}
              accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv"
            />
          </>
        )}
      </div>

      {/* Drop zone */}
      {permission && (
        <div
          onDragOver={e => { e.preventDefault(); setIsDragging(true) }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`mx-4 mt-3 mb-1 border-2 border-dashed rounded p-4 text-center transition-colors ${
            isDragging ? 'border-pp-accent bg-pp-accent-soft' : 'border-pp-border-strong'
          }`}
        >
          <p className="text-xs text-pp-fg-muted">
            {uploading ? t('attachments.uploading') : t('attachments.dropHere')}
          </p>
        </div>
      )}

      {/* File list */}
      <div className="p-4">
        {loading ? (
          <div className="text-center py-4 text-pp-fg-muted">
            <Loader2 className="h-4 w-4 animate-spin mx-auto" />
          </div>
        ) : attachments.length === 0 ? (
          <p className="text-center py-4 text-sm text-pp-fg-muted">{t('attachments.empty')}</p>
        ) : (
          <div className="space-y-2">
            {attachments.map(att => (
              <div key={att.id} className="flex items-center justify-between gap-2 p-2 rounded hover:bg-pp-surface-2 group">
                <div className="flex items-center gap-3 min-w-0">
                  {getFileIcon(att.fileType)}
                  <div className="min-w-0">
                    <a
                      href={attachmentUrlOf(att) ?? undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-medium text-pp-fg hover:text-pp-accent truncate block"
                    >
                      {att.fileName}
                    </a>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-pp-fg-muted">
                      <span>{formatFileSize(att.fileSize)}</span>
                      <span>{formatDate(att.createdAt)}</span>
                      {att.uploadedByUser?.fullName && <span>{t('documentAttachments.uploadedBy', { name: att.uploadedByUser.fullName })}</span>}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex-shrink-0">
                  <a href={attachmentUrlOf(att) ?? undefined} download className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 hover:bg-pp-surface-3 rounded">
                    <Download className="h-3.5 w-3.5 text-pp-fg-muted" />
                  </a>
                  {permission && (
                    <button
                      type="button"
                      onClick={() => handleDelete(att.id)}
                      disabled={deleting === att.id}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 hover:bg-pp-danger-soft rounded"
                    >
                      {deleting === att.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-pp-danger" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5 text-pp-danger" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

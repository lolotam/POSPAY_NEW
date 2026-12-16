'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback, useRef } from 'react'
import {
  X,
  Star,
  Download,
  Trash2,
  Tag,
  Edit2,
  FileText,
  Image as ImageIcon,
  History,
  Shield,
  ChevronDown,
  ChevronRight,
  Upload,
  Loader2,
  File,
  FileSpreadsheet,
  Folder,
  Check,
} from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { useFormatting } from '@/hooks/useFormatting'
import type { Formatting } from '@/i18n/formatting'
import { FileTagInput } from './FileTagInput'

interface FileRecord {
  id: string
  fileName: string
  /**
   * The route that streams the object of a row of a branch document
   * (station 1.9c.iv): the URL of the object is not answered for those rows.
   */
  contentUrl?: string | null
  fileUrl?: string | null
  fileSize: number | null
  fileType: string | null
  contentHash: string | null
  thumbnailUrl?: string | null
  isPrivate: boolean
  isFolder: boolean
  folderId: string | null
  attachedToType: string | null
  attachedToId: string | null
  description: string | null
  category: string | null
  tags: string[] | null
  isStarred: boolean
  versionNumber: number | null
  metadata: Record<string, unknown> | null
  uploadedBy: string | null
  uploadedByUser?: { fullName: string } | null
  createdAt: string
  updatedAt: string
}

interface FileVersion {
  id: string
  versionNumber: number
  fileUrl: string
  fileSize: number | null
  changeDescription: string | null
  uploadedBy: string | null
  uploadedByUser?: { fullName: string } | null
  createdAt: string
}

interface AuditLogEntry {
  id: string
  action: string
  fileName: string | null
  userId: string | null
  user?: { fullName: string } | null
  details: Record<string, unknown> | null
  createdAt: string
}

interface FileDetailPanelProps {
  file: FileRecord | null
  onClose: () => void
  onRefresh: () => void
  onDelete?: (file: FileRecord) => void
}

/**
 * The size of a file, in the units of the screen.
 *
 * The number is a count of bytes: it is grouped by the language of the
 * screen, and the fraction of a kilobyte or of a megabyte keeps one decimal.
 */
function formatSize(bytes: number | null, formatting: Formatting): string {
  if (bytes === null || bytes === undefined) return '-'
  if (bytes < 1024) return `${formatting.formatCount(bytes)} B`
  if (bytes < 1024 * 1024) {
    return `${formatting.formatQuantity(bytes / 1024, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })} KB`
  }
  return `${formatting.formatQuantity(bytes / (1024 * 1024), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} MB`
}

/**
 * The day a file was written on.
 *
 * The instant of the file is read in the effective zone of the screen, and
 * the day is written in the long form of the language.
 */
function formatDate(dateStr: string, formatting: Formatting): string {
  return formatting.formatCivilDate(dateStr, { style: 'long' })
}

/**
 * The day and the time a file was written on.
 *
 * The instant is read in the effective zone of the screen, the day in the
 * pattern of the tenant and the time in its clock.
 */
function formatDateTime(dateStr: string, formatting: Formatting): string {
  return formatting.formatDateTime(dateStr)
}

function getFileIcon(fileType: string | null, size = 18) {
  if (!fileType) return <File size={size} className="text-pp-fg-muted" />
  if (fileType.startsWith('image/')) return <ImageIcon size={size} className="text-pp-info" />
  if (fileType === 'application/pdf') return <FileText size={size} className="text-pp-danger" />
  if (fileType.includes('spreadsheet') || fileType.includes('excel') || fileType.includes('csv'))
    return <FileSpreadsheet size={size} className="text-pp-success" />
  return <File size={size} className="text-pp-fg-muted" />
}

export function FileDetailPanel({ file, onClose, onRefresh, onDelete }: FileDetailPanelProps) {
  const t = useTranslations('workspace')

  function getFileTypeLabel(fileType: string | null): string {
    if (!fileType) return t('fileDetailPanel.unknown')
    if (fileType.startsWith('image/')) return t('fileDetailPanel.image')
    if (fileType === 'application/pdf') return 'PDF'
    if (fileType.includes('spreadsheet') || fileType.includes('excel') || fileType.includes('csv')) return t('fileDetailPanel.spreadsheet')
    if (fileType.includes('word') || fileType.includes('document')) return t('fileDetailPanel.document')
    return fileType.split('/')[1]?.toUpperCase() || t('fileDetailPanel.file')
  }

  function getAuditActionLabel(action: string): string {
    const labels: Record<string, string> = {
      viewed: t('fileDetailPanel.viewed'),
      downloaded: t('fileDetailPanel.downloaded'),
      uploaded: t('fileDetailPanel.uploaded'),
      deleted: t('fileDetailPanel.deleted'),
      renamed: t('fileDetailPanel.renamed'),
      moved: t('fileDetailPanel.moved'),
      shared: t('fileDetailPanel.shared'),
      version_created: t('fileDetailPanel.newVersion'),
      restored: t('fileDetailPanel.restored'),
      starred: t('fileDetailPanel.starred'),
      unstarred: t('fileDetailPanel.unstarred'),
      tagged: t('fileDetailPanel.tagsUpdated'),
    }
    return labels[action] || action
  }
  // The formatting of the screen: the sizes and the timestamps of the panel
  // are read through the shared layer.
  const formatting = useFormatting()
  // Edit states
  const [editingName, setEditingName] = useState(false)
  const [editName, setEditName] = useState('')
  const [editingDescription, setEditingDescription] = useState(false)
  const [editDescription, setEditDescription] = useState('')
  const [saving, setSaving] = useState(false)

  // Version & audit state
  const [versions, setVersions] = useState<FileVersion[]>([])
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([])
  const [versionsExpanded, setVersionsExpanded] = useState(false)
  const [auditExpanded, setAuditExpanded] = useState(false)
  const [loadingVersions, setLoadingVersions] = useState(false)
  const [loadingAudit, setLoadingAudit] = useState(false)
  const [togglingStarred, setTogglingStarred] = useState(false)

  // Upload version
  const versionInputRef = useRef<HTMLInputElement>(null)
  const [uploadingVersion, setUploadingVersion] = useState(false)

  // Name input ref for auto-focus
  const nameInputRef = useRef<HTMLInputElement>(null)

  // Reset state when file changes
  useEffect(() => {
    if (file) {
      setEditingName(false)
      setEditName(file.fileName)
      setEditingDescription(false)
      setEditDescription(file.description || '')
      setVersions([])
      setAuditLogs([])
      setVersionsExpanded(false)
      setAuditExpanded(false)
    }
  }, [file?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Focus name input when editing starts
  useEffect(() => {
    if (editingName && nameInputRef.current) {
      nameInputRef.current.focus()
      nameInputRef.current.select()
    }
  }, [editingName])

  const fetchVersions = useCallback(async () => {
    if (!file) return
    setLoadingVersions(true)
    try {
      const res = await fetch(`/api/files/${file.id}/versions`)
      if (res.ok) {
        const data = await res.json()
        setVersions(Array.isArray(data) ? data : data.data || [])
      }
    } catch {
      // Silently fail - versions may not be available yet
    } finally {
      setLoadingVersions(false)
    }
  }, [file])

  const fetchAuditLogs = useCallback(async () => {
    if (!file) return
    setLoadingAudit(true)
    try {
      const res = await fetch(`/api/files/${file.id}/audit`)
      if (res.ok) {
        const data = await res.json()
        setAuditLogs(Array.isArray(data) ? data : data.data || [])
      }
    } catch {
      // Silently fail - audit may not be available yet
    } finally {
      setLoadingAudit(false)
    }
  }, [file])

  // Fetch versions when expanded
  useEffect(() => {
    if (versionsExpanded && versions.length === 0) {
      fetchVersions()
    }
  }, [versionsExpanded, versions.length, fetchVersions])

  // Fetch audit logs when expanded
  useEffect(() => {
    if (auditExpanded && auditLogs.length === 0) {
      fetchAuditLogs()
    }
  }, [auditExpanded, auditLogs.length, fetchAuditLogs])

  const handleSaveName = useCallback(async () => {
    if (!file || !editName.trim() || editName.trim() === file.fileName) {
      setEditingName(false)
      return
    }
    setSaving(true)
    try {
      const res = await fetch(`/api/files/${file.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: editName.trim() }),
      })
      if (res.ok) {
        toast.success(t('fileDetailPanel.renameSuccess'))
        onRefresh()
      } else {
        const err = await res.json()
        toast.error(err.error || t('collectionSidebar.renameFailedShort'))
      }
    } catch {
      toast.error(t('fileDetailPanel.renameFailed'))
    } finally {
      setSaving(false)
      setEditingName(false)
    }
  }, [file, editName, onRefresh, t])

  const handleSaveDescription = useCallback(async () => {
    if (!file) return
    if (editDescription === (file.description || '')) {
      setEditingDescription(false)
      return
    }
    setSaving(true)
    try {
      const res = await fetch(`/api/files/${file.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: editDescription || null }),
      })
      if (res.ok) {
        toast.success(t('fileDetailPanel.descriptionUpdated'))
        onRefresh()
      } else {
        const err = await res.json()
        toast.error(err.error || t('fileDetailPanel.descriptionFailed'))
      }
    } catch {
      toast.error(t('fileDetailPanel.descriptionFailed'))
    } finally {
      setSaving(false)
      setEditingDescription(false)
    }
  }, [file, editDescription, onRefresh, t])

  const handleTagsChange = useCallback(async (newTags: string[]) => {
    if (!file) return
    try {
      const res = await fetch(`/api/files/${file.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: newTags }),
      })
      if (res.ok) {
        onRefresh()
      } else {
        const err = await res.json()
        toast.error(err.error || t('fileDetailPanel.tagsFailed'))
      }
    } catch {
      toast.error(t('fileDetailPanel.tagsFailed'))
    }
  }, [file, onRefresh, t])

  const handleToggleStar = useCallback(async () => {
    if (!file || togglingStarred) return
    setTogglingStarred(true)
    try {
      const res = await fetch(`/api/files/${file.id}/star`, {
        method: 'POST',
      })
      if (res.ok) {
        onRefresh()
      } else {
        toast.error(t('fileDetailPanel.starFailed'))
      }
    } catch {
      toast.error(t('fileDetailPanel.starFailed'))
    } finally {
      setTogglingStarred(false)
    }
  }, [file, togglingStarred, onRefresh, t])

  const handleUploadVersion = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!file || !e.target.files || e.target.files.length === 0) return
    const uploadFile = e.target.files[0]
    setUploadingVersion(true)
    try {
      const formData = new FormData()
      formData.append('file', uploadFile)

      const res = await fetch(`/api/files/${file.id}/versions`, {
        method: 'POST',
        body: formData,
      })
      if (res.ok) {
        toast.success(t('fileDetailPanel.versionUploaded'))
        onRefresh()
        fetchVersions()
      } else {
        const err = await res.json()
        toast.error(err.error || t('fileDetailPanel.versionFailed'))
      }
    } catch {
      toast.error(t('fileDetailPanel.versionFailed'))
    } finally {
      setUploadingVersion(false)
      // Reset file input
      if (versionInputRef.current) {
        versionInputRef.current.value = ''
      }
    }
  }, [file, onRefresh, fetchVersions, t])

  const handleDownload = useCallback(() => {
    if (!file) return
    // Station 1.9c.iv: a row of a branch document carries the route that
    // streams the object and no URL of the object.
    const url =
      file.contentUrl ?? (file.isPrivate ? `/api/files/${file.id}/download` : file.fileUrl)
    window.open(url ?? '', '_blank')
  }, [file])

  if (!file) return null

  const isImage = file.fileType?.startsWith('image/')
  // A row of a branch document is previewed through the route that streams
  // the object: neither its URL nor its thumbnail is answered (station 1.9c.iv).
  const thumbnailUrl =
    (file.contentUrl
      ? file.contentUrl
      : file.thumbnailUrl
        ? (file.isPrivate ? `/api/files/${file.id}/thumbnail` : file.thumbnailUrl)
        : (file.isPrivate ? `/api/files/${file.id}/thumbnail` : file.fileUrl)) ?? undefined

  return (
    <div className="fixed inset-0 z-50 md:static md:z-auto w-full md:w-80 border-s border-pp-border bg-pp-surface flex flex-col h-full overflow-hidden flex-shrink-0">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-pp-border flex-shrink-0">
        <h3 className="text-sm font-semibold text-pp-fg truncate">
          {t('fileDetailPanel.title')}
        </h3>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-fg hover:bg-pp-surface-2 rounded transition-colors"
          aria-label={t('fileDetailPanel.close')}
        >
          <X size={16} />
        </button>
      </div>

      {/* Scrollable content */}
      <div className="flex-1 overflow-y-auto">
        {/* Preview */}
        <div className="h-40 flex items-center justify-center bg-pp-surface-2 border-b border-pp-border">
          {isImage ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={thumbnailUrl}
              alt={file.fileName}
              className="max-w-full max-h-full object-contain"
              decoding="async"
            />
          ) : file.isFolder ? (
            <Folder size={48} className="text-pp-warning" />
          ) : (
            getFileIcon(file.fileType, 48)
          )}
        </div>

        {/* File name */}
        <div className="px-4 py-3 border-b border-pp-border">
          {editingName ? (
            <div className="flex items-center gap-1">
              <input
                ref={nameInputRef}
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveName()
                  if (e.key === 'Escape') {
                    setEditingName(false)
                    setEditName(file.fileName)
                  }
                }}
                className="flex-1 min-w-0 text-sm font-medium text-pp-fg bg-pp-surface border border-pp-border-strong rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-pp-ring"
                disabled={saving}
              />
              <button
                type="button"
                onClick={handleSaveName}
                disabled={saving}
                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-success hover:bg-pp-success-soft rounded transition-colors"
                aria-label={t('fileDetailPanel.saveName')}
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingName(false)
                  setEditName(file.fileName)
                }}
                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:bg-pp-surface-2 rounded transition-colors"
                aria-label={t('fileDetailPanel.cancelRename')}
              >
                <X size={14} />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 group">
              <span className="text-sm font-medium text-pp-fg truncate flex-1" title={file.fileName}>
                {file.fileName}
              </span>
              {!file.isFolder && (
                <button
                  type="button"
                  onClick={() => {
                    setEditName(file.fileName)
                    setEditingName(true)
                  }}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted opacity-100 md:opacity-0 md:group-hover:opacity-100 hover:text-pp-fg transition-all"
                  aria-label={t('fileDetailPanel.renameFile')}
                >
                  <Edit2 size={12} />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Quick actions */}
        {!file.isFolder && (
          <div className="flex flex-wrap items-center gap-1 px-4 py-2 border-b border-pp-border">
            <button
              type="button"
              onClick={handleToggleStar}
              disabled={togglingStarred}
              className={`min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-2 py-1 text-xs rounded transition-colors ${
                file.isStarred
                  ? 'text-pp-warning bg-pp-warning-soft'
                  : 'text-pp-fg-muted hover:bg-pp-surface-2'
              }`}
              title={file.isStarred ? t('bulkActionsBar.unstar') : t('bulkActionsBar.star')}
            >
              <Star size={14} fill={file.isStarred ? 'currentColor' : 'none'} />
              {file.isStarred ? t('fileDetailPanel.starred') : t('bulkActionsBar.star')}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-2 py-1 text-xs text-pp-fg-muted hover:bg-pp-surface-2 rounded transition-colors"
              title={t('fileDetailPanel.download')}
            >
              <Download size={14} />
              {t('fileDetailPanel.download')}
            </button>
            {onDelete && (
              <button
                type="button"
                onClick={() => onDelete(file)}
                className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-2 py-1 text-xs text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                title={t('bulkActionsBar.delete')}
              >
                <Trash2 size={14} />
                {t('bulkActionsBar.delete')}
              </button>
            )}
          </div>
        )}

        {/* Metadata */}
        <div className="px-4 py-3 space-y-2 border-b border-pp-border">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-pp-fg-muted w-20 flex-shrink-0">{t('fileDetailPanel.type')}</span>
            <span className="text-pp-fg flex items-center gap-1">
              {getFileIcon(file.fileType, 12)}
              {file.isFolder ? t('fileDetailPanel.folder') : getFileTypeLabel(file.fileType)}
            </span>
          </div>
          {!file.isFolder && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-pp-fg-muted w-20 flex-shrink-0">{t('fileDetailPanel.size')}</span>
              <span className="text-pp-fg">{formatSize(file.fileSize, formatting)}</span>
            </div>
          )}
          {file.versionNumber && file.versionNumber > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-pp-fg-muted w-20 flex-shrink-0">{t('fileDetailPanel.version')}</span>
              <span className="text-pp-fg">{t('fileDetailPanel.versionCompact', { number: file.versionNumber })}</span>
            </div>
          )}
          <div className="flex items-center gap-2 text-xs">
            <span className="text-pp-fg-muted w-20 flex-shrink-0">{t('fileDetailPanel.uploadedBy')}</span>
            <span className="text-pp-fg">{file.uploadedByUser?.fullName || '-'}</span>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-pp-fg-muted w-20 flex-shrink-0">{t('fileDetailPanel.created')}</span>
            <span className="text-pp-fg">{formatDateTime(file.createdAt, formatting)}</span>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-pp-fg-muted w-20 flex-shrink-0">{t('fileDetailPanel.updated')}</span>
            <span className="text-pp-fg">{formatDateTime(file.updatedAt, formatting)}</span>
          </div>
          {file.category && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-pp-fg-muted w-20 flex-shrink-0">{t('fileDetailPanel.category')}</span>
              <span className="px-1.5 py-0.5 bg-pp-surface-2 text-pp-fg-soft rounded text-xs">
                {file.category}
              </span>
            </div>
          )}
        </div>

        {/* Description */}
        {!file.isFolder && (
          <div className="px-4 py-3 border-b border-pp-border">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-medium text-pp-fg-muted">{t('fileDetailPanel.description')}</span>
              {!editingDescription && (
                <button
                  type="button"
                  onClick={() => {
                    setEditDescription(file.description || '')
                    setEditingDescription(true)
                  }}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-0.5 text-pp-fg-muted hover:text-pp-fg transition-colors"
                  aria-label={t('fileDetailPanel.editDescription')}
                >
                  <Edit2 size={11} />
                </button>
              )}
            </div>
            {editingDescription ? (
              <div className="space-y-1.5">
                <textarea
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  rows={3}
                  className="w-full text-xs text-pp-fg bg-pp-surface border border-pp-border-strong rounded px-2 py-1.5 placeholder:text-pp-fg-muted focus:outline-none focus:ring-1 focus:ring-pp-ring resize-none"
                  placeholder={t('fileDetailPanel.descriptionPlaceholder')}
                  disabled={saving}
                />
                <div className="flex items-center gap-1 justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingDescription(false)
                      setEditDescription(file.description || '')
                    }}
                    className="min-h-[44px] xl:min-h-0 px-2 py-0.5 text-xs text-pp-fg-soft hover:bg-pp-surface-2 rounded transition-colors"
                  >
                    {t('collectionSidebar.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveDescription}
                    disabled={saving}
                    className="min-h-[44px] xl:min-h-0 px-2 py-0.5 text-xs text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover rounded transition-colors disabled:opacity-50 flex items-center gap-1"
                  >
                    {saving && <Loader2 size={10} className="animate-spin" />}
                    {t('fileDetailPanel.save')}
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-pp-fg-soft">
                {file.description || <span className="text-pp-fg-muted italic">{t('fileDetailPanel.noDescription')}</span>}
              </p>
            )}
          </div>
        )}

        {/* Tags */}
        {!file.isFolder && (
          <div className="px-4 py-3 border-b border-pp-border">
            <div className="flex items-center gap-1.5 mb-1.5">
              <Tag size={12} className="text-pp-fg-muted" />
              <span className="text-xs font-medium text-pp-fg-muted">{t('bulkActionsBar.tags')}</span>
            </div>
            <FileTagInput
              tags={file.tags || []}
              onChange={handleTagsChange}
            />
          </div>
        )}

        {/* Version History */}
        {!file.isFolder && (
          <div className="border-b border-pp-border">
            <button
              type="button"
              onClick={() => setVersionsExpanded(!versionsExpanded)}
              className="min-h-[44px] xl:min-h-0 w-full flex items-center justify-between px-4 py-2.5 text-xs font-medium text-pp-fg-muted hover:bg-pp-surface-2 transition-colors"
            >
              <div className="flex items-center gap-1.5">
                <History size={12} />
                {t('fileDetailPanel.versionHistory')}
              </div>
              {versionsExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} className="rtl:-scale-x-100" />}
            </button>
            {versionsExpanded && (
              <div className="px-4 pb-3">
                {/* Upload new version button */}
                <button
                  type="button"
                  onClick={() => versionInputRef.current?.click()}
                  disabled={uploadingVersion}
                  className="min-h-[44px] xl:min-h-0 w-full flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs text-pp-accent-soft-fg bg-pp-accent-soft hover:bg-pp-accent-soft/80 rounded border border-pp-accent/30 transition-colors mb-2 disabled:opacity-50"
                >
                  {uploadingVersion ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Upload size={12} />
                  )}
                  {uploadingVersion ? t('fileDetailPanel.uploading') : t('fileDetailPanel.uploadVersion')}
                </button>
                <input
                  ref={versionInputRef}
                  type="file"
                  className="hidden"
                  onChange={handleUploadVersion}
                />

                {loadingVersions ? (
                  <div className="flex items-center justify-center py-4">
                    <Loader2 size={16} className="animate-spin text-pp-fg-muted" />
                  </div>
                ) : versions.length === 0 ? (
                  <p className="text-xs text-pp-fg-muted text-center py-2">{t('fileDetailPanel.noVersions')}</p>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {versions.map((v) => (
                      <div key={v.id} className="flex items-start gap-2 text-xs p-1.5 rounded hover:bg-pp-surface-2">
                        <div className="w-5 h-5 rounded-full bg-pp-surface-2 flex items-center justify-center flex-shrink-0 mt-0.5">
                          <span className="text-[10px] font-medium text-pp-fg-soft">{t('fileDetailPanel.versionCompact', { number: v.versionNumber })}</span>
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-pp-fg">
                            {v.changeDescription || t('fileDetailPanel.versionNumber', { number: v.versionNumber })}
                          </p>
                          <p className="text-pp-fg-muted">
                            {v.uploadedByUser?.fullName || t('fileDetailPanel.unknown')} &middot; {formatDate(v.createdAt, formatting)}
                            {v.fileSize ? ` · ${formatSize(v.fileSize, formatting)}` : ''}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Audit Log */}
        {!file.isFolder && (
          <div className="border-b border-pp-border">
            <button
              type="button"
              onClick={() => setAuditExpanded(!auditExpanded)}
              className="min-h-[44px] xl:min-h-0 w-full flex items-center justify-between px-4 py-2.5 text-xs font-medium text-pp-fg-muted hover:bg-pp-surface-2 transition-colors"
            >
              <div className="flex items-center gap-1.5">
                <Shield size={12} />
                {t('fileDetailPanel.activityLog')}
              </div>
              {auditExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} className="rtl:-scale-x-100" />}
            </button>
            {auditExpanded && (
              <div className="px-4 pb-3">
                {loadingAudit ? (
                  <div className="flex items-center justify-center py-4">
                    <Loader2 size={16} className="animate-spin text-pp-fg-muted" />
                  </div>
                ) : auditLogs.length === 0 ? (
                  <p className="text-xs text-pp-fg-muted text-center py-2">{t('fileDetailPanel.noActivity')}</p>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="flex items-start gap-2 text-xs p-1.5">
                        <div className="w-1.5 h-1.5 rounded-full bg-pp-border-strong mt-1.5 flex-shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-pp-fg">
                            <span className="font-medium">{getAuditActionLabel(log.action)}</span>
                            {log.user && (
                              <span className="text-pp-fg-muted">{' '}{t('fileDetailPanel.activityBy', { name: log.user.fullName })}</span>
                            )}
                          </p>
                          <p className="text-pp-fg-muted">
                            {formatDateTime(log.createdAt, formatting)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

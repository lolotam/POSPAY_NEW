'use client'
import { useTranslations } from 'next-intl'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react'
import dynamic from 'next/dynamic'
import { usePaginatedData } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
import type { Formatting } from '@/i18n/formatting'
import { FileDetailPanel } from '@/components/files/FileDetailPanel'
import { CollectionSidebar } from '@/components/files/CollectionSidebar'
import { ContextMenu, ContextMenuItem } from '@/components/ui/context-menu'

// Lazy-load modals and heavy components — not needed for initial render
const ConfirmModal = dynamic(() => import('@/components/ui/confirm-modal').then(m => ({ default: m.ConfirmModal })), { ssr: false })
const FileUploadModal = dynamic(() => import('@/components/files/FileUploadModal').then(m => ({ default: m.FileUploadModal })), { ssr: false })
const FolderCreateModal = dynamic(() => import('@/components/files/FolderCreateModal').then(m => ({ default: m.FolderCreateModal })), { ssr: false })
const BulkActionsBar = dynamic(() => import('@/components/files/BulkActionsBar').then(m => ({ default: m.BulkActionsBar })), { ssr: false })
const DocumentViewer = dynamic(() => import('@/components/ui/document-viewer').then(m => ({ default: m.DocumentViewer })), { ssr: false })
const MoveToFolderModal = dynamic(() => import('@/components/files/MoveToFolderModal').then(m => ({ default: m.MoveToFolderModal })), { ssr: false })
import { useFileClipboard } from '@/lib/stores/file-clipboard-store'
import { Pagination } from '@/components/ui/pagination'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/toast'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import {
  FolderPlus,
  Upload,
  Trash2,
  Folder,
  FileText,
  Image as ImageIcon,
  File,
  FileSpreadsheet,
  Download,
  Lock,
  ChevronRight,
  Home,
  LayoutGrid,
  List,
  Star,
  PanelRightClose,
  PanelRightOpen,
  Copy,
  Scissors,
  ClipboardPaste,
  Pencil,
  FolderInput,
  Info,
  Video,
} from 'lucide-react'

interface FileRecord {
  id: string
  fileName: string
  /**
   * The URL of the object. The rows of a branch document carry none while the
   * private mode is on (station 1.9c.iv, R-A1): the URL of the object never
   * leaves the server, so the field is absent on those rows.
   */
  fileUrl?: string | null
  /**
   * The route that streams the object, answered for the rows of a branch
   * document while the private mode is on (station 1.9c.iv, R-A1).
   */
  contentUrl?: string | null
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

interface FolderBreadcrumb {
  id: string | null
  name: string
}

type ViewMode = 'grid' | 'list'
type TypeFilter = 'all' | 'image' | 'document' | 'starred'

function getFileIcon(file: FileRecord, size = 18) {
  if (file.isFolder) return <Folder size={size} className="text-pp-warning" />
  if (!file.fileType) return <File size={size} className="text-pp-fg-muted" />
  if (file.fileType.startsWith('image/')) return <ImageIcon size={size} className="text-pp-info" />
  if (file.fileType === 'application/pdf') return <FileText size={size} className="text-pp-danger" />
  if (file.fileType.includes('spreadsheet') || file.fileType.includes('excel') || file.fileType.includes('csv'))
    return <FileSpreadsheet size={size} className="text-pp-success" />
  if (file.fileType.includes('wordprocessingml') || file.fileType === 'application/msword')
    return <FileText size={size} className="text-pp-info" />
  if (file.fileType.startsWith('video/'))
    return <Video size={size} className="text-pp-accent" />
  return <File size={size} className="text-pp-fg-muted" />
}

function getFileIconLarge(file: FileRecord) {
  return getFileIcon(file, 40)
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

function isImageFile(file: FileRecord): boolean {
  return !file.isFolder && !!file.fileType?.startsWith('image/')
}

function isPreviewableFile(file: FileRecord): boolean {
  if (file.isFolder) return false
  if (!file.fileType) return false

  // Images and PDFs
  if (file.fileType.startsWith('image/')) return true
  if (file.fileType === 'application/pdf') return true

  // Spreadsheets
  if (file.fileType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') return true
  if (file.fileType === 'application/vnd.ms-excel') return true

  // Word documents
  if (file.fileType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return true
  if (file.fileType === 'application/msword') return true

  // Videos
  if (file.fileType.startsWith('video/')) return true

  // Text files
  if (file.fileType === 'text/csv') return true
  if (file.fileType === 'text/plain') return true

  // Fallback: check extension
  const ext = file.fileName.split('.').pop()?.toLowerCase()
  if (ext && ['xlsx', 'xls', 'docx', 'doc', 'csv', 'txt', 'mp4', 'webm', 'mov', 'ogg'].includes(ext)) return true

  return false
}

function FilesPageInner() {
  const t = useTranslations('workspace')
  // View state
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    if (typeof window !== 'undefined') {
      return (localStorage.getItem('files-view-mode') as ViewMode) || 'grid'
    }
    return 'grid'
  })
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')

  // Folder navigation
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null)
  const [folderPath, setFolderPath] = useState<FolderBreadcrumb[]>([{ id: null, name: '' }])

  // Modals
  const [showUploadModal, setShowUploadModal] = useState(false)
  const [showFolderModal, setShowFolderModal] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deletingFile, setDeletingFile] = useState<FileRecord | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [showMoveModal, setShowMoveModal] = useState(false)
  const [moveFileIds, setMoveFileIds] = useState<string[]>([])

  // Document viewer
  const [viewerOpen, setViewerOpen] = useState(false)
  const [viewerIndex, setViewerIndex] = useState(0)

  // Selection state
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set())
  const lastSelectedRef = useRef<string | null>(null)
  const selectedFilesRef = useRef<Set<string>>(new Set())
  selectedFilesRef.current = selectedFiles

  // Detail panel
  const [detailFile, setDetailFile] = useState<FileRecord | null>(null)
  const detailFileRef = useRef<FileRecord | null>(null)
  detailFileRef.current = detailFile

  // Collections sidebar
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null)
  const [showCollections, setShowCollections] = useState(true)

  // Context menu
  const [contextMenu, setContextMenu] = useState<{ position: { x: number; y: number }; file: FileRecord | null } | null>(null)

  // Inline rename
  const [renamingFileId, setRenamingFileId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')

  // Clipboard
  const clipboard = useFileClipboard()

  // Build additional params based on filters
  const additionalParams = useMemo(() => {
    const params: Record<string, string> = {}
    if (currentFolderId) params.folderId = currentFolderId
    if (typeFilter === 'image' || typeFilter === 'document') params.type = typeFilter
    if (typeFilter === 'starred') params.starred = 'true'
    if (activeCollectionId) params.collectionId = activeCollectionId
    return params
  }, [currentFolderId, typeFilter, activeCollectionId])

  const {
    data: fileList,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<FileRecord>({
    endpoint: '/api/files',
    entityType: 'file',
    storageKey: 'files-page-size',
    additionalParams,
  })

  // Stable ref for fileList — used inside callbacks to avoid recreating them
  const fileListRef = useRef<FileRecord[]>([])
  fileListRef.current = fileList

  // Build attachments array for DocumentViewer (only previewable files) - lazy
  const viewerAttachments = useMemo(() => {
    if (!viewerOpen) return [] // Skip computation when viewer is closed
    // File types that need client-side parsing (fetch as ArrayBuffer/text)
    const needsFetchTypes = new Set([
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/msword',
      'text/csv',
      'text/plain',
    ])

    return fileList
      .filter((f) => isPreviewableFile(f))
      .map((f) => {
        // Use /view endpoint for private files or files that need client-side parsing
        // Also check extension in case MIME type is generic (e.g., application/octet-stream)
        const ext = f.fileName.split('.').pop()?.toLowerCase()
        const extNeedsFetch = ext ? ['xlsx', 'xls', 'docx', 'doc', 'csv', 'txt'].includes(ext) : false
        const needsViewEndpoint = f.isPrivate || needsFetchTypes.has(f.fileType || '') || extNeedsFetch
        // Thumbnail for image files — use pre-generated thumbnail or thumbnail API
        const isImg = f.fileType?.startsWith('image/')
        let thumbnailPath: string | null = null
        if (isImg) {
          // A row of a branch document carries neither its thumbnail nor its
          // URL: it is previewed through the route that streams the object.
          thumbnailPath = f.contentUrl
            ? f.contentUrl
            : f.thumbnailUrl
              ? (f.isPrivate ? `/api/files/${f.id}/thumbnail` : f.thumbnailUrl)
              : (f.isPrivate ? `/api/files/${f.id}/thumbnail` : null)
        }
        return {
          id: f.id,
          fileName: f.fileName,
          fileType: f.fileType || '',
          fileSize: f.fileSize || 0,
          contentUrl: f.contentUrl ?? (needsViewEndpoint ? `/api/files/${f.id}/view` : f.fileUrl) ?? '',
          thumbnailPath,
          category: f.category,
          description: f.description,
          createdAt: f.createdAt,
          uploadedByUser: f.uploadedByUser,
        }
      })
  }, [fileList, viewerOpen])

  // Cut file IDs for visual dimming
  const cutFileIds = useMemo(() => {
    if (clipboard.mode === 'cut') return new Set(clipboard.fileIds)
    return new Set<string>()
  }, [clipboard.mode, clipboard.fileIds])

  function changeViewMode(mode: ViewMode) {
    setViewMode(mode)
    localStorage.setItem('files-view-mode', mode)
  }

  function navigateToFolder(file: FileRecord) {
    if (!file.isFolder) return
    setCurrentFolderId(file.id)
    setFolderPath((prev) => [...prev, { id: file.id, name: file.fileName }])
  }

  function navigateToBreadcrumb(index: number) {
    const crumb = folderPath[index]
    setCurrentFolderId(crumb.id)
    setFolderPath((prev) => prev.slice(0, index + 1))
  }

  function handleDeleteClick(file: FileRecord, e?: React.MouseEvent) {
    e?.stopPropagation()
    setDeletingFile(file)
    setShowDeleteConfirm(true)
  }

  async function handleDelete() {
    if (!deletingFile) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/files/${deletingFile.id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success(deletingFile.isFolder ? t('filesPage.folderDeleted') : t('filesPage.fileDeleted'))
        if (detailFile?.id === deletingFile.id) {
          setDetailFile(null)
        }
        // Remove from selection
        setSelectedFiles((prev) => {
          const next = new Set(prev)
          next.delete(deletingFile.id)
          return next
        })
        refresh()
      } else {
        const err = await res.json()
        toast.error(err.error || t('filesPage.deleteFailed'))
      }
    } catch {
      toast.error(t('filesPage.deleteFailed'))
    } finally {
      setDeleting(false)
      setShowDeleteConfirm(false)
      setDeletingFile(null)
    }
  }

  // Handle file click - open detail panel for files, navigate for folders
  const handleFileClick = useCallback((file: FileRecord) => {
    if (file.isFolder) {
      // Inline folder navigation to avoid stale closure over navigateToFolder
      setCurrentFolderId(file.id)
      setFolderPath((prev) => [...prev, { id: file.id, name: file.fileName }])
      return
    }

    // Show detail panel
    setDetailFile(file)
  }, [])

  // Double-click to open in viewer or download
  const handleFileDoubleClick = useCallback((file: FileRecord) => {
    if (file.isFolder) return

    if (isPreviewableFile(file)) {
      const previewableFiles = fileListRef.current.filter((f) => isPreviewableFile(f))
      const idx = previewableFiles.findIndex((f) => f.id === file.id)
      if (idx >= 0) {
        setViewerIndex(idx)
        setViewerOpen(true)
      }
      return
    }

    // Non-previewable: download
    if (file.isPrivate) {
      window.open(`/api/files/${file.id}/download`, '_blank')
    } else {
      window.open(file.contentUrl ?? file.fileUrl ?? '', '_blank')
    }
  }, []) // Stable — reads fileList from ref

  // Selection handling
  const handleToggleSelect = useCallback((fileId: string, shiftKey: boolean) => {
    setSelectedFiles((prev) => {
      const next = new Set(prev)

      if (shiftKey && lastSelectedRef.current) {
        // Range selection — read from ref to keep callback stable
        const currentList = fileListRef.current
        const lastIdx = currentList.findIndex((f) => f.id === lastSelectedRef.current)
        const currentIdx = currentList.findIndex((f) => f.id === fileId)
        if (lastIdx >= 0 && currentIdx >= 0) {
          const start = Math.min(lastIdx, currentIdx)
          const end = Math.max(lastIdx, currentIdx)
          for (let i = start; i <= end; i++) {
            next.add(currentList[i].id)
          }
        }
      } else {
        if (next.has(fileId)) {
          next.delete(fileId)
        } else {
          next.add(fileId)
        }
      }

      lastSelectedRef.current = fileId
      return next
    })
  }, []) // Stable — reads fileList from ref

  const handleClearSelection = useCallback(() => {
    setSelectedFiles(new Set())
    lastSelectedRef.current = null
  }, [])

  // Star toggle directly from grid/list views
  const handleToggleStar = useCallback(async (file: FileRecord, e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      const res = await fetch(`/api/files/${file.id}/star`, { method: 'POST' })
      if (res.ok) {
        refresh()
      } else {
        toast.error(t('filesPage.starFailed'))
      }
    } catch {
      toast.error(t('filesPage.starFailed'))
    }
  }, [refresh, t])

  function handleTypeFilter(filter: TypeFilter) {
    setTypeFilter(filter)
    setPage(1)
  }

  // When detail panel refreshes, also refresh the list to keep in sync
  const handleDetailRefresh = useCallback(() => {
    refresh()
  }, [refresh])

  // Keep detail panel in sync with file list data
  useEffect(() => {
    if (detailFileRef.current) {
      const updated = fileList.find((f) => f.id === detailFileRef.current!.id)
      if (updated && updated.updatedAt !== detailFileRef.current!.updatedAt) {
        setDetailFile(updated)
      }
    }
  }, [fileList])

  const selectedIdsArray = useMemo(() => Array.from(selectedFiles), [selectedFiles])
  const selectedIdsArrayRef = useRef<string[]>([])
  selectedIdsArrayRef.current = selectedIdsArray

  // =====================================================
  // Clipboard operations
  // =====================================================

  function getTargetFileIds(contextFile: FileRecord | null): string[] {
    // If right-clicked file is already in selection, use entire selection
    if (contextFile && selectedFiles.has(contextFile.id)) {
      return selectedIdsArray
    }
    // Otherwise use just the right-clicked file
    if (contextFile) return [contextFile.id]
    return selectedIdsArray
  }

  const handleCopy = useCallback((ids?: string[]) => {
    const fileIds = ids || selectedIdsArray
    if (fileIds.length === 0) return
    clipboard.copy(fileIds, currentFolderId)
    toast.success(t('filesPage.copied', { count: fileIds.length }))
  }, [selectedIdsArray, currentFolderId, clipboard, t])

  const handleCut = useCallback((ids?: string[]) => {
    const fileIds = ids || selectedIdsArray
    if (fileIds.length === 0) return
    clipboard.cut(fileIds, currentFolderId)
    toast.success(t('filesPage.cut', { count: fileIds.length }))
  }, [selectedIdsArray, currentFolderId, clipboard, t])

  const handlePaste = useCallback(async () => {
    if (!clipboard.mode || clipboard.fileIds.length === 0) return

    try {
      if (clipboard.mode === 'cut') {
        // Move files
        const res = await fetch('/api/files/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'move',
            fileIds: clipboard.fileIds,
            targetFolderId: currentFolderId,
          }),
        })
        if (res.ok) {
          toast.success(t('filesPage.moved', { count: clipboard.fileIds.length }))
          clipboard.clear()
          refresh()
        } else {
          const err = await res.json()
          toast.error(err.error || t('filesPage.moveFailed'))
        }
      } else {
        // Copy files
        const res = await fetch('/api/files/bulk-copy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileIds: clipboard.fileIds,
            targetFolderId: currentFolderId,
          }),
        })
        if (res.ok) {
          toast.success(t('filesPage.pasted', { count: clipboard.fileIds.length }))
          refresh()
        } else {
          const err = await res.json()
          toast.error(err.error || t('filesPage.copyFailed'))
        }
      }
    } catch {
      toast.error(t('filesPage.pasteFailed'))
    }
  }, [clipboard, currentFolderId, refresh, t])

  // =====================================================
  // Inline rename
  // =====================================================

  function startRename(file: FileRecord) {
    setRenamingFileId(file.id)
    setRenameValue(file.fileName)
  }

  async function commitRename() {
    if (!renamingFileId || !renameValue.trim()) {
      setRenamingFileId(null)
      return
    }

    try {
      const res = await fetch(`/api/files/${renamingFileId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: renameValue.trim() }),
      })
      if (res.ok) {
        toast.success(t('filesPage.renamed'))
        refresh()
      } else {
        const err = await res.json()
        toast.error(err.error || t('filesPage.renameFailed'))
      }
    } catch {
      toast.error(t('filesPage.renameFailed'))
    } finally {
      setRenamingFileId(null)
    }
  }

  // =====================================================
  // Context menu
  // =====================================================

  const handleContextMenu = useCallback((e: React.MouseEvent, file: FileRecord | null) => {
    e.preventDefault()
    e.stopPropagation()
    setContextMenu({ position: { x: e.clientX, y: e.clientY }, file })
  }, [])

  const closeContextMenu = useCallback(() => {
    setContextMenu(null)
  }, [])

  // Build context menu items — lazy: skip computation when menu is closed
  const contextMenuItems = useMemo((): ContextMenuItem[] => {
    if (!contextMenu) return [] // Skip expensive computation when closed
    const file = contextMenu.file
    const items: ContextMenuItem[] = []

    if (file) {
      const targetIds = getTargetFileIds(file)
      const multipleSelected = targetIds.length > 1

      if (!multipleSelected) {
        // Single file actions
        if (file.isFolder) {
          items.push({
            label: t('filesPage.openFolder'),
            icon: <Folder size={14} />,
            onClick: () => navigateToFolder(file),
          })
        } else {
          if (isPreviewableFile(file)) {
            items.push({
              label: t('filesPage.preview'),
              icon: <ImageIcon size={14} />,
              onClick: () => handleFileDoubleClick(file),
            })
          }
          items.push({
            label: t('filesPage.download'),
            icon: <Download size={14} />,
            onClick: () => {
              const url = file.contentUrl ?? (file.isPrivate ? `/api/files/${file.id}/download` : file.fileUrl)
              window.open(url ?? '', '_blank')
            },
          })
        }

        items.push({ label: '', onClick: () => {}, divider: true })

        items.push({
          label: t('filesPage.rename'),
          icon: <Pencil size={14} />,
          onClick: () => startRename(file),
          shortcut: 'F2',
        })
      }

      // Copy / Cut (single or multi)
      if (!file.isFolder || !multipleSelected) {
        items.push({
          label: multipleSelected ? t('filesPage.copyCount', { count: targetIds.length }) : t('filesPage.copy'),
          icon: <Copy size={14} />,
          onClick: () => handleCopy(targetIds),
          shortcut: 'Ctrl+C',
        })
        items.push({
          label: multipleSelected ? t('filesPage.cutCount', { count: targetIds.length }) : t('filesPage.cutAction'),
          icon: <Scissors size={14} />,
          onClick: () => handleCut(targetIds),
          shortcut: 'Ctrl+X',
        })
      }

      // Move to
      items.push({
        label: multipleSelected ? t('filesPage.moveCount', { count: targetIds.length }) : t('filesPage.move'),
        icon: <FolderInput size={14} />,
        onClick: () => {
          setMoveFileIds(targetIds)
          setShowMoveModal(true)
        },
      })

      items.push({ label: '', onClick: () => {}, divider: true })

      // Star / unstar
      if (!file.isFolder) {
        items.push({
          label: file.isStarred ? t('filesPage.unstar') : t('filesPage.star'),
          icon: <Star size={14} />,
          onClick: async () => {
            await fetch(`/api/files/${file.id}/star`, { method: 'POST' })
            refresh()
          },
        })
      }

      // Properties
      if (!multipleSelected && !file.isFolder) {
        items.push({
          label: t('filesPage.properties'),
          icon: <Info size={14} />,
          onClick: () => setDetailFile(file),
        })
      }

      items.push({ label: '', onClick: () => {}, divider: true })

      // Delete
      items.push({
        label: multipleSelected ? t('filesPage.deleteCount', { count: targetIds.length }) : t('filesPage.delete'),
        icon: <Trash2 size={14} />,
        onClick: () => {
          if (multipleSelected) {
            // Bulk delete via BulkActionsBar would handle this, but trigger confirm
            setDeletingFile(file)
            setShowDeleteConfirm(true)
          } else {
            handleDeleteClick(file)
          }
        },
        danger: true,
      })
    } else {
      // Empty space context menu
      if (clipboard.mode && clipboard.fileIds.length > 0) {
        items.push({
          label: t('filesPage.pasteCount', { count: clipboard.fileIds.length }),
          icon: <ClipboardPaste size={14} />,
          onClick: handlePaste,
          shortcut: 'Ctrl+V',
        })
        items.push({ label: '', onClick: () => {}, divider: true })
      }

      items.push({
        label: t('filesPage.uploadFiles'),
        icon: <Upload size={14} />,
        onClick: () => setShowUploadModal(true),
      })
      items.push({
        label: t('filesPage.newFolder'),
        icon: <FolderPlus size={14} />,
        onClick: () => setShowFolderModal(true),
      })

      if (selectedFiles.size > 0) {
        items.push({ label: '', onClick: () => {}, divider: true })
        items.push({
          label: t('filesPage.selectAll'),
          icon: <List size={14} />,
          onClick: () => setSelectedFiles(new Set(fileList.map(f => f.id))),
          shortcut: 'Ctrl+A',
        })
        items.push({
          label: t('filesPage.clearSelection'),
          onClick: handleClearSelection,
        })
      }
    }

    return items
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextMenu, selectedFiles, clipboard, fileList, currentFolderId, t])

  // =====================================================
  // Keyboard shortcuts
  // =====================================================

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      // Skip when typing in inputs
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return

      const ctrl = e.ctrlKey || e.metaKey

      if (e.key === 'Escape') {
        setContextMenu(null)
        setSelectedFiles(new Set())
        lastSelectedRef.current = null
        return
      }

      if (ctrl && e.key === 'a') {
        e.preventDefault()
        setSelectedFiles(new Set(fileListRef.current.map(f => f.id)))
        return
      }

      if (ctrl && e.key === 'c') { e.preventDefault(); handleCopy(); return }
      if (ctrl && e.key === 'x') { e.preventDefault(); handleCut(); return }
      if (ctrl && e.key === 'v') { e.preventDefault(); handlePaste(); return }

      if (e.key === 'Delete') {
        if (selectedFilesRef.current.size > 0) {
          e.preventDefault()
          const firstId = selectedIdsArrayRef.current[0]
          const file = fileListRef.current.find(f => f.id === firstId)
          if (file) {
            setDeletingFile(file)
            setShowDeleteConfirm(true)
          }
        }
        return
      }

      if (e.key === 'F2') {
        if (selectedFilesRef.current.size === 1) {
          e.preventDefault()
          const fileId = selectedIdsArrayRef.current[0]
          const file = fileListRef.current.find(f => f.id === fileId)
          if (file) startRename(file)
        }
        return
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [handleCopy, handleCut, handlePaste]) // Minimal deps — rest via refs

  // =====================================================
  // Move modal handler (for BulkActionsBar)
  // =====================================================

  const handleBulkMove = useCallback(() => {
    setMoveFileIds(selectedIdsArray)
    setShowMoveModal(true)
  }, [selectedIdsArray])

  const handleMoveComplete = useCallback(() => {
    handleClearSelection()
    refresh()
  }, [handleClearSelection, refresh])

  return (
    <ListPageLayout
      module={t('filesPage.module')}
      moduleHref="/files"
      title={t('filesPage.title')}
      actionContent={
        <div className="flex flex-wrap items-center gap-2">
          {/* Clipboard indicator */}
          {clipboard.mode && clipboard.fileIds.length > 0 && (
            <div className="flex items-center gap-1.5 px-2 py-1 text-xs bg-pp-warning-soft text-pp-warning border border-pp-warning rounded">
              {clipboard.mode === 'cut' ? <Scissors size={12} /> : <Copy size={12} />}
              <span>
                {clipboard.mode === 'cut'
                  ? t('filesPage.clipboardCut', { count: clipboard.fileIds.length })
                  : t('filesPage.clipboardCopied', { count: clipboard.fileIds.length })}
              </span>
              <button
                type="button"
                onClick={() => clipboard.clear()}
                className="ms-1 min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center hover:text-pp-fg"
                title={t('filesPage.clearClipboard')}
              >
                ×
              </button>
            </div>
          )}

          {/* Collections sidebar toggle */}
          <button
            type="button"
            onClick={() => setShowCollections(!showCollections)}
            className={`min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 transition-colors rounded ${
              showCollections
                ? 'bg-pp-accent-soft text-pp-accent-soft-fg'
                : 'text-pp-fg-muted hover:bg-pp-surface-2'
            }`}
            title={showCollections ? t('filesPage.hideCollections') : t('filesPage.showCollections')}
          >
            {showCollections ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
          </button>

          {/* View toggle */}
          <div className="flex items-center border border-pp-border-strong rounded-md overflow-hidden">
            <button
              type="button"
              onClick={() => changeViewMode('grid')}
              className={`min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 transition-colors ${
                viewMode === 'grid'
                  ? 'bg-pp-accent-soft text-pp-accent-soft-fg'
                  : 'text-pp-fg-muted hover:bg-pp-surface-2'
              }`}
              title={t('filesPage.gridView')}
            >
              <LayoutGrid size={16} />
            </button>
            <button
              type="button"
              onClick={() => changeViewMode('list')}
              className={`min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 transition-colors ${
                viewMode === 'list'
                  ? 'bg-pp-accent-soft text-pp-accent-soft-fg'
                  : 'text-pp-fg-muted hover:bg-pp-surface-2'
              }`}
              title={t('filesPage.listView')}
            >
              <List size={16} />
            </button>
          </div>

          <Button
            type="button"
            variant="outline"
            onClick={() => setShowFolderModal(true)}
            aria-label={t('filesPage.newFolder')}
            className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border-pp-border-strong rounded hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg-soft dark:border-pp-border-strong dark:hover:bg-pp-surface-2 transition-colors"
          >
            <FolderPlus size={16} />
            <span className="hidden sm:inline">{t('filesPage.newFolder')}</span>
          </Button>
          <Button
            type="button"
            onClick={() => setShowUploadModal(true)}
            aria-label={t('filesPage.upload')}
            className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center gap-1.5 px-3 py-1.5 text-sm text-pp-primary-fg bg-pp-primary rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover transition-colors"
          >
            <Upload size={16} />
            <span className="hidden sm:inline">{t('filesPage.upload')}</span>
          </Button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('filesPage.search')}
      filterContent={
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { value: 'all', label: t('filesPage.filterAll') },
            { value: 'image', label: t('filesPage.filterImages') },
            { value: 'document', label: t('filesPage.filterDocuments') },
            { value: 'starred', label: t('filesPage.filterStarred') },
          ] as const).map(({ value: filter, label }) => (
            <button
              key={filter}
              type="button"
              onClick={() => handleTypeFilter(filter)}
              className={`min-h-[44px] min-w-[44px] justify-center xl:min-h-0 xl:min-w-0 px-3 py-1 text-xs font-medium rounded-full transition-colors flex items-center gap-1 ${
                typeFilter === filter
                  ? 'bg-pp-accent-soft text-pp-accent-soft-fg'
                  : 'bg-pp-surface-2 text-pp-fg-soft hover:bg-pp-surface-3'
              }`}
            >
              {filter === 'starred' && <Star size={10} fill={typeFilter === 'starred' ? 'currentColor' : 'none'} />}
              {label}
            </button>
          ))}
        </div>
      }
    >
      {/* Main content area with optional sidebars */}
      <div className="flex flex-col md:flex-row flex-1 overflow-hidden relative">
        {/* Collections sidebar */}
        {showCollections && (
          <CollectionSidebar
            activeCollectionId={activeCollectionId}
            onSelectCollection={setActiveCollectionId}
            onRefresh={refresh}
          />
        )}

        {/* File list area */}
        <div className="flex-1 flex flex-col overflow-hidden min-w-0">
          {/* Folder breadcrumbs */}
          {typeFilter === 'all' && !activeCollectionId && (
            <div className="flex items-center gap-1 text-sm px-4 py-2 bg-pp-surface border-b border-pp-border flex-wrap flex-shrink-0">
              {folderPath.map((crumb, i) => (
                <span key={crumb.id ?? 'root'} className="flex items-center gap-1">
                  {i > 0 && <ChevronRight size={14} className="text-pp-fg-muted rtl:-scale-x-100" />}
                  <button
                    type="button"
                    onClick={() => navigateToBreadcrumb(i)}
                    className={`min-h-[44px] xl:min-h-0 px-1.5 py-0.5 rounded hover:bg-pp-surface-2 flex items-center gap-1 ${
                      i === folderPath.length - 1
                        ? 'font-medium text-pp-fg'
                        : 'text-pp-fg-muted'
                    }`}
                  >
                    {i === 0 && <Home size={14} />}
                    {crumb.id === null ? t('filesPage.home') : crumb.name}
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* Active collection indicator */}
          {activeCollectionId && (
            <div className="flex items-center gap-2 px-4 py-2 bg-pp-accent-soft border-b border-pp-border flex-shrink-0">
              <span className="text-xs text-pp-accent-soft-fg font-medium">
                {t('filesPage.collectionFilter')}
              </span>
              <button
                type="button"
                onClick={() => setActiveCollectionId(null)}
                className="min-h-[44px] xl:min-h-0 text-xs text-pp-accent hover:text-pp-accent-hover hover:underline"
              >
                {t('filesPage.clearFilter')}
              </button>
            </div>
          )}

          {/* Content */}
          <div
            className="flex-1 overflow-y-auto"
            onContextMenu={(e) => {
              // Right-click on empty space
              if ((e.target as HTMLElement).closest('[data-file-card]') || (e.target as HTMLElement).closest('[data-file-row]')) return
              handleContextMenu(e, null)
            }}
          >
            {viewMode === 'grid' ? (
              <GridView
                files={fileList}
                loading={loading}
                search={search}
                selectedFiles={selectedFiles}
                cutFileIds={cutFileIds}
                renamingFileId={renamingFileId}
                renameValue={renameValue}
                onRenameChange={setRenameValue}
                onRenameCommit={commitRename}
                onRenameCancel={() => setRenamingFileId(null)}
                onFileClick={handleFileClick}
                onFileDoubleClick={handleFileDoubleClick}
                onDelete={handleDeleteClick}
                onToggleSelect={handleToggleSelect}
                onToggleStar={handleToggleStar}
                onContextMenu={handleContextMenu}
              />
            ) : (
              <ListView
                files={fileList}
                loading={loading}
                search={search}
                selectedFiles={selectedFiles}
                cutFileIds={cutFileIds}
                renamingFileId={renamingFileId}
                renameValue={renameValue}
                onRenameChange={setRenameValue}
                onRenameCommit={commitRename}
                onRenameCancel={() => setRenamingFileId(null)}
                onFileClick={handleFileClick}
                onFileDoubleClick={handleFileDoubleClick}
                onDelete={handleDeleteClick}
                onToggleSelect={handleToggleSelect}
                onToggleStar={handleToggleStar}
                onContextMenu={handleContextMenu}
              />
            )}
          </div>

          {/* Pagination */}
          <div className="bg-pp-surface border-t border-pp-border flex-shrink-0">
            <Pagination
              page={pagination.page}
              pageSize={pagination.pageSize}
              total={pagination.total}
              totalPages={pagination.totalPages}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              className="px-4"
            />
          </div>
        </div>

        {/* File detail panel */}
        {detailFile && (
          <FileDetailPanel
            file={detailFile}
            onClose={() => setDetailFile(null)}
            onRefresh={handleDetailRefresh}
            onDelete={(file) => handleDeleteClick(file)}
          />
        )}
      </div>

      {/* Context menu */}
      <ContextMenu
        items={contextMenuItems}
        position={contextMenu?.position || null}
        onClose={closeContextMenu}
      />

      {/* Bulk actions bar */}
      <BulkActionsBar
        selectedIds={selectedIdsArray}
        currentFolderId={currentFolderId}
        onClear={handleClearSelection}
        onComplete={refresh}
        onCopy={handleCopy}
        onCut={handleCut}
        onMove={handleBulkMove}
      />

      {/* Document Viewer */}
      <DocumentViewer
        isOpen={viewerOpen}
        onClose={() => setViewerOpen(false)}
        attachments={viewerAttachments}
        initialIndex={viewerIndex}
      />

      {/* Modals */}
      <FileUploadModal
        isOpen={showUploadModal}
        onClose={() => setShowUploadModal(false)}
        folderId={currentFolderId}
        onUploaded={refresh}
      />

      <FolderCreateModal
        isOpen={showFolderModal}
        onClose={() => setShowFolderModal(false)}
        parentFolderId={currentFolderId}
        onCreated={refresh}
      />

      <MoveToFolderModal
        isOpen={showMoveModal}
        onClose={() => setShowMoveModal(false)}
        fileIds={moveFileIds}
        onMoved={handleMoveComplete}
      />

      <ConfirmModal
        isOpen={showDeleteConfirm}
        onClose={() => {
          setShowDeleteConfirm(false)
          setDeletingFile(null)
        }}
        onConfirm={handleDelete}
        title={deletingFile?.isFolder ? t('filesPage.deleteFolder') : t('filesPage.deleteFile')}
        message={deletingFile?.isFolder ? t('filesPage.confirmDeleteFolder', { name: deletingFile?.fileName ?? '' }) : t('filesPage.confirmDeleteFile', { name: deletingFile?.fileName ?? '' })}
        confirmText={t('filesPage.delete')}
        processing={deleting}
      />
    </ListPageLayout>
  )
}

// =====================================================
// Grid View
// =====================================================

interface ViewProps {
  files: FileRecord[]
  loading: boolean
  search: string
  selectedFiles: Set<string>
  cutFileIds: Set<string>
  renamingFileId: string | null
  renameValue: string
  onRenameChange: (value: string) => void
  onRenameCommit: () => void
  onRenameCancel: () => void
  onFileClick: (file: FileRecord) => void
  onFileDoubleClick: (file: FileRecord) => void
  onDelete: (file: FileRecord, e?: React.MouseEvent) => void
  onToggleSelect: (fileId: string, shiftKey: boolean) => void
  onToggleStar: (file: FileRecord, e: React.MouseEvent) => void
  onContextMenu: (e: React.MouseEvent, file: FileRecord | null) => void
}

const GridView = React.memo(function GridView({
  files,
  loading,
  search,
  selectedFiles,
  cutFileIds,
  renamingFileId,
  renameValue,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
  onFileClick,
  onFileDoubleClick,
  onDelete,
  onToggleSelect,
  onToggleStar,
  onContextMenu,
}: ViewProps) {
  const t = useTranslations('workspace')
  // The formatting of the screen: the size and the day of a file are read
  // through the shared layer.
  const formatting = useFormatting()
  if (loading) {
    return (
      <div className="bg-pp-surface p-4">
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="border border-pp-border rounded overflow-hidden animate-pulse">
              <div className="h-[140px] bg-pp-surface-2" />
              <div className="p-2 space-y-1.5">
                <div className="h-3 bg-pp-surface-2 rounded w-3/4" />
                <div className="h-2 bg-pp-surface-2 rounded w-1/2" />
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (files.length === 0) {
    return (
      <div className="bg-pp-surface border border-pp-border px-4 py-16 text-center text-pp-fg-muted">
        <File size={40} className="mx-auto mb-3 text-pp-fg-muted" />
        <p>{search ? t('filesPage.noMatches') : t('filesPage.empty')}</p>
        <p className="text-sm mt-1">{t('filesPage.emptyHint')}</p>
      </div>
    )
  }

  return (
    <div className="bg-pp-surface p-4">
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
        {files.map((file, index) => (
          <FileCard
            key={file.id}
            file={file}
            formatting={formatting}
            index={index}
            isSelected={selectedFiles.has(file.id)}
            isCut={cutFileIds.has(file.id)}
            isRenaming={renamingFileId === file.id}
            renameValue={renameValue}
            onRenameChange={onRenameChange}
            onRenameCommit={onRenameCommit}
            onRenameCancel={onRenameCancel}
            onClick={() => onFileClick(file)}
            onDoubleClick={() => onFileDoubleClick(file)}
            onDelete={(e) => onDelete(file, e)}
            onToggleSelect={(e) => onToggleSelect(file.id, e.shiftKey)}
            onToggleStar={(e) => onToggleStar(file, e)}
            onContextMenu={(e) => onContextMenu(e, file)}
          />
        ))}
      </div>
    </div>
  )
})

const FileCard = React.memo(function FileCard({
  file,
  formatting,
  index = 0,
  isSelected,
  isCut,
  isRenaming,
  renameValue,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
  onClick,
  onDoubleClick,
  onDelete,
  onToggleSelect,
  onToggleStar,
  onContextMenu,
}: {
  file: FileRecord
  formatting: Formatting
  index?: number
  isSelected: boolean
  isCut: boolean
  isRenaming: boolean
  renameValue: string
  onRenameChange: (value: string) => void
  onRenameCommit: () => void
  onRenameCancel: () => void
  onClick: () => void
  onDoubleClick: () => void
  onDelete: (e: React.MouseEvent) => void
  onToggleSelect: (e: React.MouseEvent) => void
  onToggleStar: (e: React.MouseEvent) => void
  onContextMenu: (e: React.MouseEvent) => void
}) {
  const t = useTranslations('workspace')
  const [imgError, setImgError] = useState(false)
  const showThumbnail = isImageFile(file) && !imgError
  // Prefer pre-generated thumbnail: for public files use CDN URL directly, for private use thumbnail API
  const thumbnailUrl =
    (file.contentUrl
      ? file.contentUrl
      : file.thumbnailUrl
        ? (file.isPrivate ? `/api/files/${file.id}/thumbnail` : file.thumbnailUrl)
        : (file.isPrivate ? `/api/files/${file.id}/thumbnail` : file.fileUrl)) ?? undefined

  return (
    <div
      data-file-card
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      className={`group relative border rounded overflow-hidden cursor-pointer hover:shadow-pp-md transition-all bg-pp-surface ${
        isCut ? 'opacity-50' : ''
      } ${
        isSelected
          ? 'border-pp-accent ring-1 ring-pp-ring/50'
          : 'border-pp-border hover:border-pp-accent'
      }`}
    >
      {/* Thumbnail / Icon area */}
      <div className="h-[140px] flex items-center justify-center bg-pp-surface-2 overflow-hidden relative">
        {showThumbnail ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={thumbnailUrl}
            alt={file.fileName}
            className="w-full h-full object-cover"
            onError={() => setImgError(true)}
            loading={index < 6 ? 'eager' : 'lazy'}
            decoding="async"
            fetchPriority={index < 6 ? 'high' : 'low'}
          />
        ) : file.isFolder ? (
          <Folder size={48} className="text-pp-warning" />
        ) : (
          getFileIconLarge(file)
        )}

        {/* Checkbox overlay - top start */}
        <div
          className={`absolute top-2 start-2 transition-opacity ${
            isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onToggleSelect(e)
            }}
            className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-colors ${
              isSelected
                ? 'bg-pp-accent border-pp-accent text-pp-primary-fg'
                : 'bg-pp-surface/90 border-pp-border-strong hover:border-pp-accent'
            }`}
            aria-label={isSelected ? t('filesPage.deselect') : t('filesPage.select')}
          >
            {isSelected && (
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                <path d="M1.5 5L4 7.5L8.5 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </button>
        </div>

        {/* Star - top start next to checkbox */}
        {!file.isFolder && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onToggleStar(e)
            }}
            className={`absolute top-2 start-9 transition-opacity ${
              file.isStarred ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            }`}
            title={file.isStarred ? t('filesPage.unstar') : t('filesPage.star')}
          >
            <Star
              size={14}
              className={file.isStarred ? 'text-pp-warning fill-pp-warning' : 'text-pp-fg-muted hover:text-pp-warning'}
              fill={file.isStarred ? 'currentColor' : 'none'}
            />
          </button>
        )}
      </div>

      {/* Info area */}
      <div className="p-2.5">
        {isRenaming ? (
          <input
            type="text"
            value={renameValue}
            onChange={(e) => onRenameChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onRenameCommit()
              if (e.key === 'Escape') onRenameCancel()
            }}
            onBlur={onRenameCommit}
            onClick={(e) => e.stopPropagation()}
            className="w-full text-sm font-medium text-pp-fg bg-pp-surface border border-pp-accent rounded px-1 py-0.5 focus:outline-none focus:ring-1 focus:ring-pp-ring"
            autoFocus
          />
        ) : (
          <p className="text-sm font-medium text-pp-fg truncate" title={file.fileName}>
            {file.fileName}
          </p>
        )}
        <div className="flex items-center gap-1.5 mt-1">
          {!file.isFolder && (
            <span className="text-xs text-pp-fg-muted">
              {formatSize(file.fileSize, formatting)}
            </span>
          )}
          {!file.isFolder && (
            <>
              <span className="text-xs text-pp-border-strong">&middot;</span>
              <span className="text-xs text-pp-fg-muted">
                {formatDate(file.createdAt, formatting)}
              </span>
            </>
          )}
          {file.isFolder && (
            <span className="text-xs text-pp-fg-muted">{t('filesPage.folder')}</span>
          )}
        </div>
      </div>

      {/* Badges & actions overlay */}
      <div className="absolute top-2 end-2 flex items-center gap-1">
        {file.isPrivate && (
          <span className="p-1 bg-pp-surface/90 border border-pp-border rounded" title={t('filesPage.private')}>
            <Lock size={12} className="text-pp-fg" />
          </span>
        )}
      </div>

      {/* Hover actions */}
      <div className="absolute bottom-12 end-2 flex items-center gap-1 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto transition-opacity">
        {!file.isFolder && (
          <a
            href={file.contentUrl ?? (file.isPrivate ? `/api/files/${file.id}/download` : file.fileUrl) ?? undefined}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 bg-pp-surface rounded-md shadow-pp-xs border border-pp-border text-pp-fg-soft hover:text-pp-accent transition-colors"
            title={t('filesPage.download')}
          >
            <Download size={14} />
          </a>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onDelete(e)
          }}
          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 bg-pp-surface rounded-md shadow-pp-xs border border-pp-border text-pp-fg-soft hover:text-pp-danger transition-colors"
          title={t('filesPage.delete')}
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  )
})

// =====================================================
// List View
// =====================================================

const ListView = React.memo(function ListView({
  files,
  loading,
  search,
  selectedFiles,
  cutFileIds,
  renamingFileId,
  renameValue,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
  onFileClick,
  onFileDoubleClick,
  onDelete,
  onToggleSelect,
  onToggleStar,
  onContextMenu,
}: ViewProps) {
  const t = useTranslations('workspace')
  // The formatting of the screen: the size and the day of a file are read
  // through the shared layer.
  const formatting = useFormatting()
  return (
    <div className="bg-pp-surface overflow-x-auto">
      <table className="w-full text-xs sm:text-sm">
        <caption className="sr-only">{t('filesPage.listCaption')}</caption>
        <thead className="table-sticky-header bg-pp-surface-2">
          <tr className="text-start text-xs font-medium text-pp-fg-muted uppercase border-b border-pp-border">
            <th scope="col" className="px-2 py-3 w-10">
              {/* Select all placeholder */}
            </th>
            <th scope="col" className="px-4 py-3 whitespace-nowrap">{t('filesPage.name')}</th>
            <th scope="col" className="px-4 py-3 whitespace-nowrap">{t('filesPage.type')}</th>
            <th scope="col" className="px-4 py-3 whitespace-nowrap">{t('filesPage.size')}</th>
            <th scope="col" className="px-4 py-3 whitespace-nowrap">{t('filesPage.uploadedBy')}</th>
            <th scope="col" className="px-4 py-3 whitespace-nowrap">{t('filesPage.date')}</th>
            <th scope="col" className="px-4 py-3 w-20"></th>
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <>
              {Array.from({ length: 8 }).map((_, i) => (
                <tr key={i} className="border-b border-pp-border animate-pulse">
                  <td className="px-2 py-3"><div className="w-4 h-4 bg-pp-surface-2 rounded" /></td>
                  <td className="px-4 py-3"><div className="flex items-center gap-2"><div className="w-5 h-5 bg-pp-surface-2 rounded" /><div className="h-3 bg-pp-surface-2 rounded w-32" /></div></td>
                  <td className="px-4 py-3"><div className="h-3 bg-pp-surface-2 rounded w-16" /></td>
                  <td className="px-4 py-3"><div className="h-3 bg-pp-surface-2 rounded w-12" /></td>
                  <td className="px-4 py-3"><div className="h-3 bg-pp-surface-2 rounded w-20" /></td>
                  <td className="px-4 py-3"><div className="h-3 bg-pp-surface-2 rounded w-16" /></td>
                  <td className="px-4 py-3"><div className="h-3 bg-pp-surface-2 rounded w-8" /></td>
                </tr>
              ))}
            </>
          ) : files.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-4 py-12 text-center text-pp-fg-muted">
                {search ? t('filesPage.noMatches') : t('filesPage.empty')}
              </td>
            </tr>
          ) : (
            files.map((file) => {
              const isSelected = selectedFiles.has(file.id)
              const isCut = cutFileIds.has(file.id)
              const isRenaming = renamingFileId === file.id
              return (
                <tr
                  key={file.id}
                  data-file-row
                  className={`border-b border-pp-border last:border-b-0 cursor-pointer transition-colors ${
                    isCut ? 'opacity-50' : ''
                  } ${
                    isSelected
                      ? 'bg-pp-accent-soft'
                      : 'hover:bg-pp-surface-2'
                  }`}
                  onClick={() => onFileClick(file)}
                  onDoubleClick={() => onFileDoubleClick(file)}
                  onContextMenu={(e) => onContextMenu(e, file)}
                >
                  {/* Checkbox */}
                  <td className="px-2 py-3" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onToggleSelect(file.id, e.shiftKey)
                      }}
                      className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
                        isSelected
                          ? 'bg-pp-accent border-pp-accent text-pp-primary-fg'
                          : 'border-pp-border-strong hover:border-pp-accent'
                      }`}
                      aria-label={isSelected ? t('filesPage.deselect') : t('filesPage.select')}
                    >
                      {isSelected && (
                        <svg width="8" height="8" viewBox="0 0 10 10" fill="none">
                          <path d="M1.5 5L4 7.5L8.5 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      )}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      {getFileIcon(file)}
                      {isRenaming ? (
                        <input
                          type="text"
                          value={renameValue}
                          onChange={(e) => onRenameChange(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') onRenameCommit()
                            if (e.key === 'Escape') onRenameCancel()
                          }}
                          onBlur={onRenameCommit}
                          onClick={(e) => e.stopPropagation()}
                          className="text-sm font-medium text-pp-fg bg-pp-surface border border-pp-accent rounded px-1.5 py-0.5 focus:outline-none focus:ring-1 focus:ring-pp-ring w-48 max-w-full"
                          autoFocus
                        />
                      ) : (
                        <span className="text-xs sm:text-sm font-medium text-pp-fg truncate max-w-xs">
                          {file.fileName}
                        </span>
                      )}
                      {file.isPrivate && <Lock size={12} className="text-pp-fg-muted flex-shrink-0" />}
                      {/* Star icon */}
                      {!file.isFolder && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            onToggleStar(file, e)
                          }}
                          className={`flex-shrink-0 p-0.5 rounded transition-colors ${
                            file.isStarred
                              ? 'text-pp-warning'
                              : 'text-pp-fg-muted hover:text-pp-warning'
                          }`}
                          title={file.isStarred ? t('filesPage.unstar') : t('filesPage.star')}
                        >
                          <Star size={12} fill={file.isStarred ? 'currentColor' : 'none'} />
                        </button>
                      )}
                      {/* Tags */}
                      {file.tags && file.tags.length > 0 && (
                        <div className="hidden lg:flex items-center gap-1 flex-shrink-0">
                          {file.tags.slice(0, 2).map((tag) => (
                            <span
                              key={tag}
                              className="inline-block bg-pp-info-soft text-pp-info text-[10px] px-1.5 py-0 rounded-full"
                            >
                              {tag}
                            </span>
                          ))}
                          {file.tags.length > 2 && (
                            <span className="text-[10px] text-pp-fg-muted">
                              +{file.tags.length - 2}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-muted whitespace-nowrap">
                    {file.isFolder ? t('filesPage.folder') : (file.fileType?.split('/')[1] || '-')}
                  </td>
                  <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-muted whitespace-nowrap">
                    {file.isFolder ? '-' : formatSize(file.fileSize, formatting)}
                  </td>
                  <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-muted whitespace-nowrap">
                    {file.uploadedByUser?.fullName || '-'}
                  </td>
                  <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-muted whitespace-nowrap">
                    {formatDate(file.createdAt, formatting)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      {!file.isFolder && (
                        <a
                          href={file.contentUrl ?? (file.isPrivate ? `/api/files/${file.id}/download` : file.fileUrl) ?? undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-accent rounded"
                          title={t('filesPage.download')}
                        >
                          <Download size={14} />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={(e) => onDelete(file, e)}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-danger rounded"
                        title={t('filesPage.delete')}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })
          )}
        </tbody>
      </table>
    </div>
  )
})

export default function FilesPage() {
  return (
    <CompanyScopeGuard>
      <FilesPageInner />
    </CompanyScopeGuard>
  )
}

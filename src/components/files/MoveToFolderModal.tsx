'use client'

import { useState, useEffect, useCallback } from 'react'
import { Modal, ModalBody, ModalFooter } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/toast'
import { Folder, ChevronRight, Home, Loader2, FolderOpen } from 'lucide-react'

interface FolderItem {
  id: string
  fileName: string
  isFolder: boolean
  folderId: string | null
}

interface MoveToFolderModalProps {
  isOpen: boolean
  onClose: () => void
  fileIds: string[]
  onMoved: () => void
}

export function MoveToFolderModal({ isOpen, onClose, fileIds, onMoved }: MoveToFolderModalProps) {
  const [folders, setFolders] = useState<FolderItem[]>([])
  const [loading, setLoading] = useState(false)
  const [moving, setMoving] = useState(false)
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null)
  const [breadcrumbs, setBreadcrumbs] = useState<{ id: string | null; name: string }[]>([
    { id: null, name: 'Home' },
  ])
  const [selectedFolderId, setSelectedFolderId] = useState<string | null | 'root'>('root')

  const fetchFolders = useCallback(async (parentId: string | null) => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ all: 'true' })
      if (parentId) params.set('folderId', parentId)
      const res = await fetch(`/api/files?${params}`)
      if (res.ok) {
        const data = await res.json()
        const folderList = (Array.isArray(data) ? data : data.data || []).filter(
          (f: FolderItem) => f.isFolder && !fileIds.includes(f.id)
        )
        setFolders(folderList)
      }
    } catch {
      toast.error('Failed to load folders')
    } finally {
      setLoading(false)
    }
  }, [fileIds])

  useEffect(() => {
    if (isOpen) {
      setCurrentFolderId(null)
      setBreadcrumbs([{ id: null, name: 'Home' }])
      setSelectedFolderId('root')
      fetchFolders(null)
    }
  }, [isOpen, fetchFolders])

  function navigateInto(folder: FolderItem) {
    setCurrentFolderId(folder.id)
    setBreadcrumbs(prev => [...prev, { id: folder.id, name: folder.fileName }])
    setSelectedFolderId(folder.id)
    fetchFolders(folder.id)
  }

  function navigateToBreadcrumb(index: number) {
    const crumb = breadcrumbs[index]
    setCurrentFolderId(crumb.id)
    setBreadcrumbs(prev => prev.slice(0, index + 1))
    setSelectedFolderId(crumb.id === null ? 'root' : crumb.id)
    fetchFolders(crumb.id)
  }

  async function handleMove() {
    const targetId = selectedFolderId === 'root' ? null : selectedFolderId
    setMoving(true)
    try {
      const res = await fetch('/api/files/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'move',
          fileIds,
          targetFolderId: targetId,
        }),
      })
      if (res.ok) {
        const data = await res.json()
        toast.success(`Moved ${data.affected} file${data.affected !== 1 ? 's' : ''}`)
        onMoved()
        onClose()
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to move files')
      }
    } catch {
      toast.error('Failed to move files')
    } finally {
      setMoving(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Move To Folder" size="md">
      <ModalBody>
        <p className="text-sm text-pp-fg-muted mb-3">
          Select destination for {fileIds.length} file{fileIds.length !== 1 ? 's' : ''}
        </p>

        {/* Breadcrumbs */}
        <div className="flex items-center gap-1 text-sm mb-3 flex-wrap">
          {breadcrumbs.map((crumb, i) => (
            <span key={crumb.id ?? 'root'} className="flex items-center gap-1">
              {i > 0 && <ChevronRight size={12} className="text-pp-fg-muted rtl:-scale-x-100" />}
              <button
                type="button"
                onClick={() => navigateToBreadcrumb(i)}
                className={`min-h-[44px] xl:min-h-0 px-1.5 py-0.5 rounded hover:bg-pp-surface-2 flex items-center gap-1 ${
                  i === breadcrumbs.length - 1
                    ? 'font-medium text-pp-fg'
                    : 'text-pp-fg-muted'
                }`}
              >
                {i === 0 && <Home size={12} />}
                {crumb.name}
              </button>
            </span>
          ))}
        </div>

        {/* Current folder as destination option */}
        <div
          onClick={() => setSelectedFolderId(currentFolderId === null ? 'root' : currentFolderId)}
          className={`flex items-center gap-2 px-3 py-2 rounded border cursor-pointer transition-colors mb-2 ${
            selectedFolderId === (currentFolderId === null ? 'root' : currentFolderId)
              ? 'border-pp-accent bg-pp-accent-soft'
              : 'border-pp-border hover:bg-pp-surface-2'
          }`}
        >
          <FolderOpen size={16} className="text-pp-warning flex-shrink-0" />
          <span className="text-sm font-medium text-pp-fg">
            Move here ({breadcrumbs[breadcrumbs.length - 1].name})
          </span>
        </div>

        {/* Subfolder list */}
        <div className="border border-pp-border rounded max-h-64 overflow-y-auto">
          {loading ? (
            <div className="px-4 py-8 text-center text-pp-fg-muted">
              <Loader2 size={20} className="animate-spin mx-auto mb-2" />
              Loading folders...
            </div>
          ) : folders.length === 0 ? (
            <div className="px-4 py-6 text-center text-pp-fg-muted text-sm">
              No subfolders
            </div>
          ) : (
            folders.map((folder) => (
              <div
                key={folder.id}
                className={`flex items-center gap-2 px-3 py-2.5 cursor-pointer transition-colors border-b last:border-b-0 border-pp-border ${
                  selectedFolderId === folder.id
                    ? 'bg-pp-accent-soft'
                    : 'hover:bg-pp-surface-2'
                }`}
                onClick={() => setSelectedFolderId(folder.id)}
                onDoubleClick={() => navigateInto(folder)}
              >
                <Folder size={16} className="text-pp-warning flex-shrink-0" />
                <span className="text-sm text-pp-fg flex-1 truncate">
                  {folder.fileName}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    navigateInto(folder)
                  }}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-0.5 text-pp-fg-muted hover:text-pp-fg rounded"
                  title="Open folder"
                >
                  <ChevronRight size={14} className="rtl:-scale-x-100" />
                </button>
              </div>
            ))
          )}
        </div>
      </ModalBody>

      <ModalFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={moving}
          className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-fg bg-pp-surface border-pp-border-strong rounded-md hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2 disabled:opacity-50"
        >
          Cancel
        </Button>
        <Button
          type="button"
          onClick={handleMove}
          disabled={moving || selectedFolderId === undefined}
          className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary rounded-md hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
        >
          {moving && <Loader2 size={14} className="animate-spin" />}
          {moving ? 'Moving...' : 'Move Here'}
        </Button>
      </ModalFooter>
    </Modal>
  )
}

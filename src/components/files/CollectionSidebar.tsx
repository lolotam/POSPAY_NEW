'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback, useRef } from 'react'
import { FolderHeart, Plus, MoreVertical, Loader2, X, Pencil, Trash2, Check } from 'lucide-react'
import { toast } from '@/components/ui/toast'

interface Collection {
  id: string
  name: string
  description: string | null
  color: string | null
  icon: string | null
  fileCount: number
}

interface CollectionSidebarProps {
  activeCollectionId: string | null
  onSelectCollection: (id: string | null) => void
  onRefresh?: () => void
}

const PRESET_COLORS = [
  '#3B82F6', // blue
  '#10B981', // green
  '#F59E0B', // amber
  '#EF4444', // red
  '#8B5CF6', // purple
  '#EC4899', // pink
  '#06B6D4', // cyan
  '#F97316', // orange
]

export function CollectionSidebar({ activeCollectionId, onSelectCollection, onRefresh }: CollectionSidebarProps) {
  const t = useTranslations('workspace')
  const [collections, setCollections] = useState<Collection[]>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState(PRESET_COLORS[0])
  const [savingNew, setSavingNew] = useState(false)

  // Context menu state
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const newInputRef = useRef<HTMLInputElement>(null)
  const editInputRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const fetchCollections = useCallback(async () => {
    try {
      const res = await fetch('/api/collections')
      if (res.ok) {
        const data = await res.json()
        setCollections(Array.isArray(data) ? data : data.data || [])
      }
    } catch {
      // Silently fail - collections may not exist yet
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchCollections()
  }, [fetchCollections])

  // Focus new input when creating
  useEffect(() => {
    if (creating && newInputRef.current) {
      newInputRef.current.focus()
    }
  }, [creating])

  // Focus edit input
  useEffect(() => {
    if (editingId && editInputRef.current) {
      editInputRef.current.focus()
      editInputRef.current.select()
    }
  }, [editingId])

  // Close menu on click outside
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpenId(null)
      }
    }
    if (menuOpenId) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [menuOpenId])

  const handleCreateCollection = useCallback(async () => {
    if (!newName.trim()) {
      setCreating(false)
      return
    }
    setSavingNew(true)
    try {
      const res = await fetch('/api/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName.trim(), color: newColor }),
      })
      if (res.ok) {
        toast.success(t('collectionSidebar.created'))
        setCreating(false)
        setNewName('')
        setNewColor(PRESET_COLORS[0])
        fetchCollections()
        onRefresh?.()
      } else {
        const err = await res.json()
        toast.error(err.error || t('collectionSidebar.createFailed'))
      }
    } catch {
      toast.error(t('collectionSidebar.createFailed'))
    } finally {
      setSavingNew(false)
    }
  }, [newName, newColor, fetchCollections, onRefresh, t])

  const handleRenameCollection = useCallback(async (id: string) => {
    if (!editName.trim()) {
      setEditingId(null)
      return
    }
    try {
      const res = await fetch(`/api/collections/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: editName.trim() }),
      })
      if (res.ok) {
        toast.success(t('collectionSidebar.renamed'))
        fetchCollections()
      } else {
        const err = await res.json()
        toast.error(err.error || t('collectionSidebar.renameFailedShort'))
      }
    } catch {
      toast.error(t('collectionSidebar.renameFailed'))
    } finally {
      setEditingId(null)
      setEditName('')
    }
  }, [editName, fetchCollections, t])

  const handleDeleteCollection = useCallback(async (id: string) => {
    setDeletingId(id)
    try {
      const res = await fetch(`/api/collections/${id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        toast.success(t('collectionSidebar.deleted'))
        if (activeCollectionId === id) {
          onSelectCollection(null)
        }
        fetchCollections()
        onRefresh?.()
      } else {
        const err = await res.json()
        toast.error(err.error || t('collectionSidebar.deleteFailedShort'))
      }
    } catch {
      toast.error(t('collectionSidebar.deleteFailed'))
    } finally {
      setDeletingId(null)
      setMenuOpenId(null)
    }
  }, [activeCollectionId, onSelectCollection, fetchCollections, onRefresh, t])

  return (
    <div className="w-full max-h-48 md:max-h-none md:w-56 border-b md:border-b-0 md:border-e border-pp-border bg-pp-surface flex flex-col md:h-full overflow-hidden flex-shrink-0">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-pp-border">
        <div className="flex items-center gap-1.5">
          <FolderHeart size={14} className="text-pp-fg-muted" />
          <span className="text-xs font-semibold text-pp-fg-soft uppercase tracking-wide">
            {t('collectionSidebar.title')}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            setCreating(true)
            setNewName('')
          }}
          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-accent hover:bg-pp-surface-2 rounded transition-colors"
          title={t('collectionSidebar.newCollection')}
          aria-label={t('collectionSidebar.createCollection')}
        >
          <Plus size={14} />
        </button>
      </div>

      {/* Scrollable list */}
      <div className="flex-1 overflow-y-auto py-1">
        {/* "All Files" option */}
        <button
          type="button"
          onClick={() => onSelectCollection(null)}
          className={`min-h-[44px] xl:min-h-0 w-full flex items-center gap-2 px-3 py-2 text-sm transition-colors ${
            activeCollectionId === null
              ? 'bg-pp-accent-soft text-pp-accent-soft-fg font-medium'
              : 'text-pp-fg-soft hover:bg-pp-surface-2'
          }`}
        >
          <div className="w-2.5 h-2.5 rounded-full bg-pp-surface-3 flex-shrink-0" />
          <span className="truncate">{t('collectionSidebar.allFiles')}</span>
        </button>

        {/* New collection input */}
        {creating && (
          <div className="px-3 py-2 space-y-2">
            <input
              ref={newInputRef}
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreateCollection()
                if (e.key === 'Escape') {
                  setCreating(false)
                  setNewName('')
                }
              }}
              placeholder={t('collectionSidebar.namePlaceholder')}
              className="w-full px-2 py-1 text-xs border border-pp-border-strong rounded bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus:outline-none focus:ring-1 focus:ring-pp-ring"
              disabled={savingNew}
            />
            {/* Color picker */}
            <div className="flex items-center gap-1">
              {PRESET_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => setNewColor(color)}
                  className={`w-4 h-4 rounded-full border-2 transition-all ${
                    newColor === color
                      ? 'border-pp-fg scale-110'
                      : 'border-transparent hover:border-pp-border-strong'
                  }`}
                  style={{ backgroundColor: color }}
                  title={color}
                />
              ))}
            </div>
            <div className="flex items-center gap-1 justify-end">
              <button
                type="button"
                onClick={() => {
                  setCreating(false)
                  setNewName('')
                }}
                className="min-h-[44px] xl:min-h-0 px-2 py-0.5 text-xs text-pp-fg-soft hover:bg-pp-surface-2 rounded transition-colors"
              >
                {t('collectionSidebar.cancel')}
              </button>
              <button
                type="button"
                onClick={handleCreateCollection}
                disabled={savingNew || !newName.trim()}
                className="min-h-[44px] xl:min-h-0 px-2 py-0.5 text-xs text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover rounded transition-colors disabled:opacity-50 flex items-center gap-1"
              >
                {savingNew && <Loader2 size={10} className="animate-spin" />}
                {t('collectionSidebar.create')}
              </button>
            </div>
          </div>
        )}

        {/* Loading */}
        {loading && (
          <div className="flex items-center justify-center py-6">
            <Loader2 size={16} className="animate-spin text-pp-fg-muted" />
          </div>
        )}

        {/* Collections list */}
        {!loading && collections.map((collection) => (
          <div key={collection.id} className="relative group">
            {editingId === collection.id ? (
              <div className="flex items-center gap-1 px-3 py-1.5">
                <input
                  ref={editInputRef}
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRenameCollection(collection.id)
                    if (e.key === 'Escape') {
                      setEditingId(null)
                      setEditName('')
                    }
                  }}
                  className="flex-1 min-w-0 px-1.5 py-0.5 text-xs border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring"
                />
                <button
                  type="button"
                  onClick={() => handleRenameCollection(collection.id)}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-0.5 text-pp-success hover:bg-pp-success-soft rounded"
                >
                  <Check size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(null)
                    setEditName('')
                  }}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-0.5 text-pp-fg-muted hover:bg-pp-surface-2 rounded"
                >
                  <X size={12} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onSelectCollection(collection.id)}
                className={`min-h-[44px] xl:min-h-0 w-full flex items-center gap-2 px-3 py-2 text-sm transition-colors ${
                  activeCollectionId === collection.id
                    ? 'bg-pp-accent-soft text-pp-accent-soft-fg font-medium'
                    : 'text-pp-fg-soft hover:bg-pp-surface-2'
                }`}
              >
                <div
                  className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                  style={{ backgroundColor: collection.color || '#6B7280' }}
                />
                <span className="truncate flex-1 text-start">{collection.name}</span>
                <span className="text-[10px] text-pp-fg-muted flex-shrink-0">
                  {collection.fileCount}
                </span>
                {/* Inline context menu button */}
                <div
                  className="relative sm:opacity-0 sm:pointer-events-none sm:group-hover:opacity-100 sm:group-hover:pointer-events-auto transition-opacity"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setMenuOpenId(menuOpenId === collection.id ? null : collection.id)
                    }}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 -my-2 xl:my-0 inline-flex items-center justify-center p-0.5 text-pp-fg-muted hover:text-pp-fg rounded transition-colors"
                    aria-label={t('collectionSidebar.options')}
                  >
                    <MoreVertical size={12} />
                  </button>

                  {/* Dropdown menu */}
                  {menuOpenId === collection.id && (
                    <div
                      ref={menuRef}
                      className="absolute end-0 top-full mt-0.5 w-32 max-w-[calc(100dvw-1rem)] bg-pp-surface border border-pp-border rounded-md shadow-pp-md py-1 z-50"
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          setEditingId(collection.id)
                          setEditName(collection.name)
                          setMenuOpenId(null)
                        }}
                        className="min-h-[44px] xl:min-h-0 w-full flex items-center gap-2 px-3 py-1.5 text-xs text-pp-fg-soft hover:bg-pp-surface-2 transition-colors"
                      >
                        <Pencil size={12} />
                        {t('collectionSidebar.rename')}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleDeleteCollection(collection.id)
                        }}
                        disabled={deletingId === collection.id}
                        className="min-h-[44px] xl:min-h-0 w-full flex items-center gap-2 px-3 py-1.5 text-xs text-pp-danger hover:bg-pp-danger-soft transition-colors disabled:opacity-50"
                      >
                        {deletingId === collection.id ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <Trash2 size={12} />
                        )}
                        {t('bulkActionsBar.delete')}
                      </button>
                    </div>
                  )}
                </div>
              </button>
            )}
          </div>
        ))}

        {/* Empty state */}
        {!loading && collections.length === 0 && !creating && (
          <div className="px-3 py-6 text-center">
            <FolderHeart size={24} className="mx-auto mb-2 text-pp-fg-muted" />
            <p className="text-xs text-pp-fg-muted">{t('collectionSidebar.empty')}</p>
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="min-h-[44px] xl:min-h-0 mt-2 text-xs text-pp-accent hover:text-pp-accent-hover hover:underline"
            >
              {t('collectionSidebar.createFirst')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

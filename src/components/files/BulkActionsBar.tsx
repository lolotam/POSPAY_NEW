'use client'

import { useTranslations } from 'next-intl'
import { useState, useCallback } from 'react'
import { Trash2, Star, StarOff, Tag, X, Loader2, Copy, Scissors, FolderInput } from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { ConfirmDialog } from '@/components/ui/dialog'

interface BulkActionsBarProps {
  selectedIds: string[]
  currentFolderId?: string | null
  onClear: () => void
  onComplete: () => void
  onCopy?: (ids?: string[]) => void
  onCut?: (ids?: string[]) => void
  onMove?: () => void
}

type BulkAction = 'star' | 'unstar' | 'delete' | 'addTags'

export function BulkActionsBar({ selectedIds, onClear, onComplete, onCopy, onCut, onMove }: BulkActionsBarProps) {
  const t = useTranslations('workspace')
  const [processing, setProcessing] = useState(false)
  const [currentAction, setCurrentAction] = useState<BulkAction | null>(null)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [showTagInput, setShowTagInput] = useState(false)
  const [tagValue, setTagValue] = useState('')

  const count = selectedIds.length

  const executeBulkAction = useCallback(async (action: string, extra?: Record<string, unknown>) => {
    setProcessing(true)
    setCurrentAction(action as BulkAction)
    try {
      const res = await fetch('/api/files/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          fileIds: selectedIds,
          ...extra,
        }),
      })
      if (res.ok) {
        const data = await res.json()
        toast.success(data.message || t('bulkActionsBar.completed', { count }))
        onComplete()
        onClear()
      } else {
        const err = await res.json()
        toast.error(err.error || t('bulkActionsBar.failed'))
      }
    } catch {
      toast.error(t('bulkActionsBar.failed'))
    } finally {
      setProcessing(false)
      setCurrentAction(null)
    }
  }, [selectedIds, count, onComplete, onClear, t])

  const handleStar = useCallback(() => executeBulkAction('star'), [executeBulkAction])
  const handleUnstar = useCallback(() => executeBulkAction('unstar'), [executeBulkAction])

  const handleDelete = useCallback(() => {
    setShowDeleteConfirm(true)
  }, [])

  const confirmDelete = useCallback(() => {
    setShowDeleteConfirm(false)
    executeBulkAction('delete')
  }, [executeBulkAction])

  const handleAddTags = useCallback(() => {
    if (!tagValue.trim()) return
    const tags = tagValue.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean)
    if (tags.length === 0) return
    executeBulkAction('addTags', { tags })
    setShowTagInput(false)
    setTagValue('')
  }, [tagValue, executeBulkAction])

  if (count === 0) return null

  return (
    <>
      <div
        className="fixed bottom-4 inset-x-0 mx-auto w-fit max-w-[calc(100dvw-1rem)] z-40 bg-pp-surface text-pp-fg border border-pp-border rounded-pp-md shadow-pp-lg px-3 sm:px-4 py-2 sm:py-3 flex flex-wrap items-center justify-center gap-2 sm:gap-3 animate-in slide-in-from-bottom-2"
        role="toolbar"
        aria-label={t('bulkActionsBar.toolbar')}
      >
        {/* Count */}
        <span className="text-sm font-medium whitespace-nowrap">
          {t('bulkActionsBar.selected', { count })}
        </span>

        {/* Divider */}
        <div className="w-px h-5 bg-pp-border" />

        {/* Clipboard actions */}
        {onCopy && (
          <button
            type="button"
            onClick={() => onCopy(selectedIds)}
            disabled={processing}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs rounded text-pp-fg-soft hover:bg-pp-surface-2 transition-colors disabled:opacity-50"
            title={t('bulkActionsBar.copyShortcut', { shortcut: 'Ctrl+C' })}
          >
            <Copy size={14} />
            <span className="hidden sm:inline">{t('bulkActionsBar.copy')}</span>
          </button>
        )}

        {onCut && (
          <button
            type="button"
            onClick={() => onCut(selectedIds)}
            disabled={processing}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs rounded text-pp-fg-soft hover:bg-pp-surface-2 transition-colors disabled:opacity-50"
            title={t('bulkActionsBar.cutShortcut', { shortcut: 'Ctrl+X' })}
          >
            <Scissors size={14} />
            <span className="hidden sm:inline">{t('bulkActionsBar.cut')}</span>
          </button>
        )}

        {onMove && (
          <button
            type="button"
            onClick={onMove}
            disabled={processing}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs rounded text-pp-fg-soft hover:bg-pp-surface-2 transition-colors disabled:opacity-50"
            title={t('bulkActionsBar.moveToFolder')}
          >
            <FolderInput size={14} />
            <span className="hidden sm:inline">{t('bulkActionsBar.move')}</span>
          </button>
        )}

        {(onCopy || onCut || onMove) && (
          <div className="w-px h-5 bg-pp-border" />
        )}

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={handleStar}
            disabled={processing}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs rounded text-pp-fg-soft hover:bg-pp-surface-2 transition-colors disabled:opacity-50"
            title={t('bulkActionsBar.starSelected')}
          >
            {processing && currentAction === 'star' ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Star size={14} />
            )}
            <span className="hidden sm:inline">{t('bulkActionsBar.star')}</span>
          </button>

          <button
            type="button"
            onClick={handleUnstar}
            disabled={processing}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs rounded text-pp-fg-soft hover:bg-pp-surface-2 transition-colors disabled:opacity-50"
            title={t('bulkActionsBar.unstarSelected')}
          >
            {processing && currentAction === 'unstar' ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <StarOff size={14} />
            )}
            <span className="hidden sm:inline">{t('bulkActionsBar.unstar')}</span>
          </button>

          {/* Tag input */}
          {showTagInput ? (
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={tagValue}
                onChange={(e) => setTagValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddTags()
                  if (e.key === 'Escape') {
                    setShowTagInput(false)
                    setTagValue('')
                  }
                }}
                placeholder={t('bulkActionsBar.tagExample')}
                className="w-32 px-2 py-1 text-xs bg-pp-surface border border-pp-border-strong rounded text-pp-fg placeholder:text-pp-fg-muted focus:outline-none focus:ring-1 focus:ring-pp-ring"
                autoFocus
              />
              <button
                type="button"
                onClick={handleAddTags}
                disabled={processing || !tagValue.trim()}
                className="min-h-[44px] xl:min-h-0 px-2 py-1 text-xs bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover rounded transition-colors disabled:opacity-50"
              >
                {t('bulkActionsBar.add')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowTagInput(false)
                  setTagValue('')
                }}
                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-fg transition-colors"
              >
                <X size={12} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowTagInput(true)}
              disabled={processing}
              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs rounded text-pp-fg-soft hover:bg-pp-surface-2 transition-colors disabled:opacity-50"
              title={t('bulkActionsBar.addTags')}
            >
              {processing && currentAction === 'addTags' ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Tag size={14} />
              )}
              <span className="hidden sm:inline">{t('bulkActionsBar.tags')}</span>
            </button>
          )}

          {/* Divider */}
          <div className="w-px h-5 bg-pp-border mx-1" />

          <button
            type="button"
            onClick={handleDelete}
            disabled={processing}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs text-pp-danger hover:bg-pp-danger-soft rounded transition-colors disabled:opacity-50"
            title={t('bulkActionsBar.deleteSelected')}
          >
            {processing && currentAction === 'delete' ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Trash2 size={14} />
            )}
            <span className="hidden sm:inline">{t('bulkActionsBar.delete')}</span>
          </button>
        </div>

        {/* Divider */}
        <div className="w-px h-5 bg-pp-border" />

        {/* Clear selection */}
        <button
          type="button"
          onClick={onClear}
          disabled={processing}
          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-fg transition-colors disabled:opacity-50"
          title={t('bulkActionsBar.clearSelection')}
          aria-label={t('bulkActionsBar.clearSelection')}
        >
          <X size={16} />
        </button>
      </div>

      {/* Delete confirmation */}
      <ConfirmDialog
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={confirmDelete}
        title={t('bulkActionsBar.deleteTitle')}
        message={t('bulkActionsBar.deleteMessage', { count })}
        confirmText={t('bulkActionsBar.delete')}
        variant="danger"
        processing={processing}
      />
    </>
  )
}

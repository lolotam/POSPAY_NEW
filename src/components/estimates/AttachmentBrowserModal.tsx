'use client'

import { useState, useEffect, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { Search, ChevronDown, ChevronRight, FileText, Check, Link2 } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { attachmentUrlOf } from '@/lib/files/attachment-url'

interface Attachment {
  id: string
  fileName: string
  fileType: string
  fileSize: number
  contentUrl?: string | null
  filePath?: string | null
  fileHash: string | null
  category: string | null
  createdAt: Date
}

interface EstimateGroup {
  estimateId: string
  estimateNo: string
  customerName: string | null
  vehicleInfo: string | null
  attachments: Attachment[]
}

interface Props {
  isOpen: boolean
  onClose: () => void
  estimateId: string
  onLink: (attachmentIds: string[]) => Promise<void>
}

export function AttachmentBrowserModal({ isOpen, onClose, estimateId, onLink }: Props) {
  const t = useTranslations('ui.attachments')
  const [groups, setGroups] = useState<EstimateGroup[]>([])
  const [loading, setLoading] = useState(false)
  const [linking, setLinking] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [expandedEstimates, setExpandedEstimates] = useState<Set<string>>(new Set())

  // Fetch attachments when modal opens
  useEffect(() => {
    async function fetchAttachments() {
      if (!isOpen) return

      setLoading(true)
      try {
        const res = await fetch(`/api/insurance-estimates/attachments/browse?excludeEstimateId=${estimateId}`)
        if (res.ok) {
          const data = await res.json()
          setGroups(data)
          // Expand first group by default
          if (data.length > 0) {
            setExpandedEstimates(new Set([data[0].estimateId]))
          }
        }
      } catch (error) {
        console.error('Error fetching attachments:', error)
      } finally {
        setLoading(false)
      }
    }

    fetchAttachments()
    // Reset selection when modal opens
    setSelectedIds(new Set())
    setSearchQuery('')
  }, [isOpen, estimateId])

  // Filter groups and attachments by search query
  const filteredGroups = useMemo(() => {
    if (!searchQuery.trim()) return groups

    const query = searchQuery.toLowerCase()
    return groups.map(group => ({
      ...group,
      attachments: group.attachments.filter(a =>
        a.fileName.toLowerCase().includes(query) ||
        (a.category && a.category.toLowerCase().includes(query))
      ),
    })).filter(group =>
      group.attachments.length > 0 ||
      group.estimateNo.toLowerCase().includes(query) ||
      (group.customerName && group.customerName.toLowerCase().includes(query)) ||
      (group.vehicleInfo && group.vehicleInfo.toLowerCase().includes(query))
    )
  }, [groups, searchQuery])

  const toggleEstimateExpand = (estimateId: string) => {
    setExpandedEstimates(prev => {
      const next = new Set(prev)
      if (next.has(estimateId)) {
        next.delete(estimateId)
      } else {
        next.add(estimateId)
      }
      return next
    })
  }

  const toggleAttachmentSelection = (attachmentId: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(attachmentId)) {
        next.delete(attachmentId)
      } else {
        next.add(attachmentId)
      }
      return next
    })
  }

  const handleLinkSelected = async () => {
    if (selectedIds.size === 0) return

    setLinking(true)
    try {
      await onLink(Array.from(selectedIds))
      onClose()
    } catch (error) {
      console.error('Error linking attachments:', error)
    } finally {
      setLinking(false)
    }
  }

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  if (!isOpen) return null

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => { if (!linking) onClose() }}
      title={t('browseTitle')}
      size="xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm text-pp-fg-soft">
            {selectedIds.size > 0 && (
              <span className="font-medium">{t('filesSelected', { count: selectedIds.size })}</span>
            )}
          </div>
          <div className="flex gap-2">
            <Button
              type="button"
              data-variant="secondary"
              onClick={onClose}
              disabled={linking}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3"
            >
              {t('cancel')}
            </Button>
            <Button
              type="button"
              onClick={handleLinkSelected}
              disabled={selectedIds.size === 0 || linking}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
            >
              <Link2 size={16} aria-hidden="true" />
              {linking ? t('linking') : t('link')}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Search bar */}
        <div className="pb-4 border-b border-pp-border">
          <div className="relative">
            <Search size={18} className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" />
            <Input
              type="text"
              placeholder={t('searchPlaceholder')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-auto min-h-[44px] xl:min-h-0 w-full ps-10 pe-4 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent placeholder:text-pp-fg-muted"
            />
          </div>
        </div>

        {/* Content */}
        <div>
          {loading ? (
            <div className="text-center py-8 text-pp-fg-muted">{t('loading')}</div>
          ) : filteredGroups.length === 0 ? (
            <div className="text-center py-8 text-pp-fg-muted">
              {searchQuery ? t('noMatch') : t('empty')}
            </div>
          ) : (
            <div className="space-y-4">
              {filteredGroups.map(group => (
                <div key={group.estimateId} className="border border-pp-border rounded overflow-hidden">
                  {/* Estimate header */}
                  <button
                    type="button"
                    onClick={() => toggleEstimateExpand(group.estimateId)}
                    className="min-h-[44px] xl:min-h-0 w-full flex items-center gap-3 p-3 bg-pp-surface-2 hover:bg-pp-surface-3 text-start"
                  >
                    {expandedEstimates.has(group.estimateId) ? (
                      <ChevronDown size={18} className="text-pp-fg-muted" />
                    ) : (
                      <ChevronRight size={18} className="text-pp-fg-muted rtl:-scale-x-100" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-pp-fg"><bdi dir="ltr">{group.estimateNo}</bdi></div>
                      <div className="text-sm text-pp-fg-muted">
                        {group.customerName}
                        {group.vehicleInfo && ` - ${group.vehicleInfo}`}
                      </div>
                    </div>
                    <span className="text-xs bg-pp-info-soft text-pp-info px-2 py-0.5 rounded-full">
                      {t('fileCount', { count: group.attachments.length })}
                    </span>
                  </button>

                  {/* Attachments grid */}
                  {expandedEstimates.has(group.estimateId) && (
                    <div className="p-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                      {group.attachments.map(attachment => {
                        const isSelected = selectedIds.has(attachment.id)
                        return (
                          <button
                            type="button"
                            key={attachment.id}
                            onClick={() => toggleAttachmentSelection(attachment.id)}
                            className={`relative text-start rounded border-2 overflow-hidden transition-colors ${
                              isSelected
                                ? 'border-pp-accent ring-2 ring-pp-ring/30'
                                : 'border-transparent hover:border-pp-border-strong'
                            }`}
                          >
                            {/* Thumbnail */}
                            <div className="aspect-square bg-pp-surface-2">
                              {attachment.fileType.startsWith('image/') ? (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={attachmentUrlOf(attachment) ?? undefined}
                                  alt={attachment.fileName}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="flex items-center justify-center w-full h-full">
                                  <FileText size={32} className="text-pp-fg-muted" />
                                </div>
                              )}
                            </div>

                            {/* Selection indicator */}
                            <div className={`absolute top-2 end-2 w-6 h-6 rounded-full flex items-center justify-center ${
                              isSelected
                                ? 'bg-pp-accent text-pp-accent-fg'
                                : 'bg-pp-surface/80 border border-pp-border-strong'
                            }`}>
                              {isSelected && <Check size={14} />}
                            </div>

                            {/* Info */}
                            <div className="p-2">
                              <p className="text-xs font-medium text-pp-fg truncate" title={attachment.fileName}>
                                {attachment.fileName}
                              </p>
                              <p className="text-xs text-pp-fg-muted">
                                {formatFileSize(attachment.fileSize)}
                              </p>
                              {attachment.category && (
                                <span className="inline-block mt-1 px-1.5 py-0.5 bg-pp-info-soft text-pp-info text-xs rounded">
                                  {attachment.category}
                                </span>
                              )}
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}

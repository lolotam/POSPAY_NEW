'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { MessageSquare, Send, Trash2, History, Loader2 } from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { Timeline, TimelineItemData } from '@/components/ui/timeline'
import { useRealtimeData } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
import { useListReferenceTime } from '@/hooks/useListReferenceTime'
import type { EntityType } from '@/lib/websocket/events'
import { Button } from './button'
import { Input } from './input'

interface Comment {
  id: string
  content: string
  createdAt: string
  userId: string
  user: { fullName: string } | null
}

interface ActivityLog {
  id: string
  action: string
  description: string | null
  metadata: Record<string, unknown> | null
  createdAt: string
  user: { fullName: string } | null
}

interface DocumentCommentsAndActivityProps {
  documentType: string // e.g., 'purchase_order', 'work_order'
  documentId: string
  entityType: EntityType | EntityType[] // for real-time updates, e.g., 'purchase-order'
}

const actionToTimelineType: Record<string, TimelineItemData['type']> = {
  create: 'created',
  update: 'updated',
  delete: 'deleted',
  status_change: 'status_change',
  submit: 'status_change',
  approve: 'status_change',
  reject: 'status_change',
  cancel: 'deleted',
  convert: 'document',
}

export function DocumentCommentsAndActivity({
  documentType,
  documentId,
  entityType,
}: DocumentCommentsAndActivityProps) {
  const t = useTranslations('ui')
  const { data: session } = useSession()
  // One context and one moment for the whole panel (station 2.7): the
  // comments of a document are measured from the same instant, in the
  // language of the screen.
  const [activeTab, setActiveTab] = useState<'comments' | 'activity'>('comments')
  const [comments, setComments] = useState<Comment[]>([])
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([])
  const commentsReferenceTime = useListReferenceTime(comments)
  const activityReferenceTime = useListReferenceTime(activityLogs)
  const formatting = useFormatting({ referenceTime: commentsReferenceTime })
  const [newComment, setNewComment] = useState('')
  const [loadingComments, setLoadingComments] = useState(false)
  const [loadingActivity, setLoadingActivity] = useState(false)
  const [posting, setPosting] = useState(false)

  const fetchComments = useCallback(async () => {
    if (!documentId) return
    setLoadingComments(true)
    try {
      const res = await fetch(`/api/comments?documentType=${documentType}&documentId=${documentId}`)
      if (res.ok) {
        const data = await res.json()
        setComments(data)
      }
    } catch (error) {
      console.error('Error fetching comments:', error)
    } finally {
      setLoadingComments(false)
    }
  }, [documentType, documentId])

  const fetchActivity = useCallback(async () => {
    if (!documentId) return
    setLoadingActivity(true)
    try {
      const res = await fetch(`/api/document-activity?entityType=${documentType}&entityId=${documentId}`)
      if (res.ok) {
        const data = await res.json()
        setActivityLogs(data)
      }
    } catch (error) {
      console.error('Error fetching activity:', error)
    } finally {
      setLoadingActivity(false)
    }
  }, [documentType, documentId])

  useEffect(() => {
    fetchComments()
    fetchActivity()
  }, [fetchComments, fetchActivity])

  // Real-time updates
  useRealtimeData(
    useCallback(async () => {
      fetchComments()
      fetchActivity()
    }, [fetchComments, fetchActivity]),
    { entityType, refreshOnMount: false }
  )

  async function handleAddComment() {
    if (!newComment.trim()) return
    setPosting(true)
    try {
      const res = await fetch('/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentType,
          documentId,
          content: newComment.trim(),
        }),
      })
      if (res.ok) {
        setNewComment('')
        fetchComments()
      } else {
        const data = await res.json()
        toast.error(data.error || t('comments.addFailed'))
      }
    } catch (error) {
      console.error('Error adding comment:', error)
      toast.error(t('comments.addFailed'))
    } finally {
      setPosting(false)
    }
  }

  async function handleDeleteComment(commentId: string) {
    try {
      const res = await fetch(`/api/comments/${commentId}`, { method: 'DELETE' })
      if (res.ok) {
        setComments(prev => prev.filter(c => c.id !== commentId))
      } else {
        toast.error(t('comments.deleteFailed'))
      }
    } catch {
      toast.error(t('comments.deleteFailed'))
    }
  }

  const timelineItems = useMemo<TimelineItemData[]>(() => activityLogs.map(log => ({
    id: log.id,
    type: actionToTimelineType[log.action] || 'default',
    title: log.description || `${log.action}`,
    user: log.user ? { name: log.user.fullName } : undefined,
    timestamp: log.createdAt,
    metadata: log.metadata as TimelineItemData['metadata'],
  })), [activityLogs])

  return (
    <div className="rounded-pp-lg border border-pp-border bg-pp-surface">
      {/* Tabs — two independent Button controls: two Tab stops, click/Enter/Space */}
      <div className="flex border-b border-pp-border">
        <Button
          type="button"
          variant="ghost"
          aria-pressed={activeTab === 'comments'}
          onClick={() => setActiveTab('comments')}
          className={`min-h-[44px] xl:min-h-0 px-4 py-2.5 text-sm font-medium rounded-none border-b-2 transition-colors ${
            activeTab === 'comments'
              ? 'border-pp-accent text-pp-accent hover:bg-pp-surface-2 hover:text-pp-accent'
              : 'border-transparent text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-fg'
          }`}
        >
          <MessageSquare size={14} aria-hidden="true" />
          {t('comments.tabs.comments')}
          {comments.length > 0 && (
            <span className="ms-1 px-1.5 py-0.5 text-[10px] font-semibold bg-pp-surface-2 text-pp-fg-soft rounded-full">
              {comments.length}
            </span>
          )}
        </Button>
        <Button
          type="button"
          variant="ghost"
          aria-pressed={activeTab === 'activity'}
          onClick={() => setActiveTab('activity')}
          className={`min-h-[44px] xl:min-h-0 px-4 py-2.5 text-sm font-medium rounded-none border-b-2 transition-colors ${
            activeTab === 'activity'
              ? 'border-pp-accent text-pp-accent hover:bg-pp-surface-2 hover:text-pp-accent'
              : 'border-transparent text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-fg'
          }`}
        >
          <History size={14} aria-hidden="true" />
          {t('comments.tabs.activity')}
          {activityLogs.length > 0 && (
            <span className="ms-1 px-1.5 py-0.5 text-[10px] font-semibold bg-pp-surface-2 text-pp-fg-soft rounded-full">
              {activityLogs.length}
            </span>
          )}
        </Button>
      </div>

      {/* Content */}
      <div className="p-4">
        {activeTab === 'comments' ? (
          <div className="space-y-3">
            {/* Comment input */}
            <div className="flex gap-2">
              <Input
                type="text"
                value={newComment}
                onChange={(e) => setNewComment(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleAddComment() } }}
                placeholder={t('comments.placeholder')}
                aria-label={t('comments.addLabel')}
                className="flex-1 min-h-[44px] xl:min-h-0"
                disabled={posting}
              />
              <Button
                type="button"
                onClick={handleAddComment}
                disabled={posting || !newComment.trim()}
                aria-label={t('comments.send')}
                title={t('comments.send')}
                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 px-3"
              >
                {posting ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
              </Button>
            </div>

            {/* Comments list */}
            <div className="space-y-2 max-h-[300px] overflow-y-auto">
              {loadingComments ? (
                <div className="flex justify-center py-4">
                  <Loader2 size={20} className="animate-spin text-pp-fg-muted" aria-hidden="true" />
                </div>
              ) : comments.length === 0 ? (
                <p className="text-sm text-pp-fg-muted text-center py-4">{t('comments.empty')}</p>
              ) : (
                comments.map(comment => (
                  <div key={comment.id} className="flex gap-2 group">
                    <div className="w-7 h-7 rounded-full bg-pp-accent-soft flex items-center justify-center flex-shrink-0 mt-0.5">
                      <span className="text-xs font-semibold text-pp-accent-soft-fg">
                        {(comment.user?.fullName || 'U')[0].toUpperCase()}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-pp-fg">
                          {comment.user?.fullName || t('comments.unknownUser')}
                        </span>
                        <span className="text-[10px] text-pp-fg-muted">
                          {formatting.formatRelativeTime(comment.createdAt)}
                        </span>
                        {comment.userId === session?.user?.id && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => handleDeleteComment(comment.id)}
                            aria-label={t('comments.delete')}
                            title={t('comments.delete')}
                            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft opacity-100 xl:opacity-0 xl:group-hover:opacity-100 focus-visible:opacity-100"
                          >
                            <Trash2 size={12} aria-hidden="true" />
                          </Button>
                        )}
                      </div>
                      <p className="text-sm text-pp-fg-soft whitespace-pre-wrap break-words">{comment.content}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          <div className="max-h-[300px] overflow-y-auto">
            {loadingActivity ? (
              <div className="flex justify-center py-4">
                <Loader2 size={20} className="animate-spin text-pp-fg-muted" aria-hidden="true" />
              </div>
            ) : timelineItems.length === 0 ? (
              <p className="text-sm text-pp-fg-muted text-center py-4">{t('comments.noActivity')}</p>
            ) : (
              <Timeline items={timelineItems} referenceTime={activityReferenceTime} />
            )}
          </div>
        )}
      </div>
    </div>
  )
}

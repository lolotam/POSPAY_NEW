'use client'

import * as React from 'react'
import { useTranslations } from 'next-intl'
import {
  Timeline as SdkTimeline,
  TimelineConnector as SdkTimelineConnector,
  TimelineDescription as SdkTimelineDescription,
  TimelineItem as SdkTimelineItem,
  TimelineMarker as SdkTimelineMarker,
  TimelineTime as SdkTimelineTime,
  TimelineTitle as SdkTimelineTitle,
} from '@ui-sdk/react/timeline'
import {
  Circle,
  Clock,
  User,
  Edit,
  Trash2,
  Plus,
  FileText,
  MessageSquare,
  Settings,
  ArrowRight,
  Activity,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useFormatting } from '@/hooks/useFormatting'
import { useListReferenceTime } from '@/hooks/useListReferenceTime'
import { parseInstant } from '@/i18n/formatting'
import { Button } from './button'
import { Input } from './input'

// ============================================
// TYPES
// ============================================

export type TimelineItemType =
  | 'default'
  | 'created'
  | 'updated'
  | 'deleted'
  | 'status_change'
  | 'comment'
  | 'assignment'
  | 'document'
  | 'system'

export interface TimelineItemData {
  id: string
  type: TimelineItemType
  title: string
  description?: string
  user?: {
    name: string
    avatar?: string
  }
  timestamp: Date | string
  metadata?: {
    fromStatus?: string
    toStatus?: string
    fieldName?: string
    oldValue?: string
    newValue?: string
  }
}

// ============================================
// TIMELINE ITEM ICONS
// ============================================

const typeIcons: Record<TimelineItemType, React.ComponentType<{ size: number; className?: string }>> = {
  default: Circle,
  created: Plus,
  updated: Edit,
  deleted: Trash2,
  status_change: ArrowRight,
  comment: MessageSquare,
  assignment: User,
  document: FileText,
  system: Settings,
}

const typeColors: Record<TimelineItemType, string> = {
  default: 'bg-pp-surface-2 text-pp-fg-muted',
  created: 'bg-pp-success-soft text-pp-success',
  updated: 'bg-pp-info-soft text-pp-info',
  deleted: 'bg-pp-danger-soft text-pp-danger',
  status_change: 'bg-pp-accent-soft text-pp-accent-soft-fg',
  comment: 'bg-pp-warning-soft text-pp-warning',
  assignment: 'bg-pp-info-soft text-pp-info',
  document: 'bg-pp-surface-2 text-pp-fg-soft',
  system: 'bg-pp-surface-2 text-pp-fg-muted',
}

// ============================================
// TIMELINE ITEM COMPONENT
// ============================================

interface TimelineItemProps {
  item: TimelineItemData
  /**
   * The distance of the item to the moment of the list (station 2.7).
   *
   * The list reads it once and hands it to every row, so the rows of one
   * list never show two different distances.
   */
  timeAgo: string
  isLast?: boolean
  showLine?: boolean
}

function TimelineItem({ item, timeAgo, isLast = false, showLine = true }: TimelineItemProps) {
  const t = useTranslations('ui')
  const Icon = typeIcons[item.type] || Circle
  const colorClass = typeColors[item.type] || typeColors.default

  // The instant of the row, read by the one parser of the instants (station
  // 2.7): the attribute of `<time>` has to name the same moment the text of
  // the row shows, whatever the zone of the machine that renders it. A text
  // without a zone is not an instant, so it is read the way the shared layer
  // reads it: the attribute is left out instead of naming a moment of the
  // zone of the machine, which differs between the server and the browser
  // (review round 2, P3-11).
  const instant =
    typeof item.timestamp === 'string'
      ? parseInstant(item.timestamp)
      : Number.isNaN(item.timestamp.getTime())
        ? null
        : item.timestamp
  const dateTimeAttr = instant ? instant.toISOString() : undefined

  return (
    <SdkTimelineItem
      value={item.id}
      className="relative grid grid-cols-[2rem_1fr] gap-x-3"
    >
      {/* Marker & connector column (logical alignment in both LTR and RTL) */}
      <div className="col-start-1 row-start-1 flex flex-col items-center">
        <SdkTimelineMarker
          className={cn(
            'relative z-10 flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center',
            colorClass
          )}
        >
          <Icon
            size={14}
            className={item.type === 'status_change' ? 'rtl:-scale-x-100' : undefined}
            aria-hidden="true"
          />
        </SdkTimelineMarker>
        {showLine && !isLast && (
          <SdkTimelineConnector className="w-0.5 flex-1 min-h-4 bg-pp-border mt-1" />
        )}
      </div>

      {/* Content column */}
      <div className={cn('col-start-2 row-start-1 flex-1 min-w-0', !isLast && 'pb-4')}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex-1 min-w-0">
            <SdkTimelineTitle className="text-pp-sm font-medium text-pp-fg">
              {item.title}
            </SdkTimelineTitle>
            {item.description && (
              <SdkTimelineDescription className="mt-0.5 text-pp-sm text-pp-fg-muted">
                {item.description}
              </SdkTimelineDescription>
            )}
            {/* Status change display */}
            {item.type === 'status_change' && item.metadata?.fromStatus && item.metadata?.toStatus && (
              <div className="mt-1 flex items-center gap-2 text-pp-sm">
                <span className="px-2 py-0.5 rounded-pp-sm text-pp-xs bg-pp-surface-2 text-pp-fg-soft">
                  {item.metadata.fromStatus}
                </span>
                <ArrowRight size={12} className="text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
                <span className="px-2 py-0.5 rounded-pp-sm text-pp-xs bg-pp-info-soft text-pp-info">
                  {item.metadata.toStatus}
                </span>
              </div>
            )}
            {/* Field change display */}
            {item.type === 'updated' && item.metadata?.fieldName && (
              <div className="mt-1 text-pp-xs text-pp-fg-muted">
                <span className="font-medium">{item.metadata.fieldName}:</span>{' '}
                {item.metadata.oldValue && (
                  <>
                    <span className="line-through">{item.metadata.oldValue}</span>
                    {' '}
                    <span className="inline-block rtl:-scale-x-100">→</span>
                    {' '}
                  </>
                )}
                <span className="text-pp-fg-soft">{item.metadata.newValue}</span>
              </div>
            )}
          </div>
          <div className="flex-shrink-0 text-end">
            <SdkTimelineTime dateTime={dateTimeAttr} className="block text-pp-xs text-pp-fg-muted">
              {timeAgo}
            </SdkTimelineTime>
            {item.user && (
              <p className="text-pp-xs text-pp-fg-muted">
                {t('timeline.byUser', { name: item.user.name })}
              </p>
            )}
          </div>
        </div>
      </div>
    </SdkTimelineItem>
  )
}

// ============================================
// TIMELINE COMPONENT
// ============================================

export interface TimelineProps {
  items: TimelineItemData[]
  referenceTime?: Date
  className?: string
  showLine?: boolean
  maxItems?: number
  emptyMessage?: string
}

export function Timeline({
  items,
  referenceTime,
  className,
  showLine = true,
  maxItems,
  emptyMessage,
}: TimelineProps) {
  const t = useTranslations('ui')
  // One context and one moment for the whole list (station 2.7): every row
  // is measured from the same instant, in the language of the screen.
  const listReferenceTime = useListReferenceTime(items)
  const formatting = useFormatting({ referenceTime: referenceTime ?? listReferenceTime })
  const resolvedEmptyMessage = emptyMessage ?? t('timeline.empty')
  const displayItems = maxItems ? items.slice(0, maxItems) : items
  const hasMore = maxItems && items.length > maxItems

  if (items.length === 0) {
    return (
      <div className={cn('text-center py-8', className)}>
        <Clock size={24} className="mx-auto text-pp-fg-muted mb-2" aria-hidden="true" />
        <p className="text-pp-sm text-pp-fg-muted">{resolvedEmptyMessage}</p>
      </div>
    )
  }

  return (
    <div className={className}>
      <SdkTimeline aria-label={t('timeline.label')} className="flex flex-col">
        {displayItems.map((item, index) => (
          <TimelineItem
            key={item.id}
            item={item}
            timeAgo={formatting.formatRelativeTime(item.timestamp)}
            isLast={index === displayItems.length - 1}
            showLine={showLine}
          />
        ))}
      </SdkTimeline>
      {hasMore && (
        <div className="text-center pt-2">
          <Button
            type="button"
            className="text-pp-sm text-pp-accent hover:text-pp-accent-hover min-h-[44px] xl:min-h-0 px-2"
          >
            {(() => {
              const remaining = items.length - (maxItems || 0)
              return t('timeline.showMore', { count: remaining, countText: formatting.formatCount(remaining) })
            })()}
          </Button>
        </div>
      )}
    </div>
  )
}

// ============================================
// ACTIVITY FEED COMPONENT (with input)
// ============================================

export interface ActivityFeedProps {
  items: TimelineItemData[]
  onAddComment?: (comment: string) => void
  className?: string
  placeholder?: string
  showCommentInput?: boolean
}

export function ActivityFeed({
  items,
  onAddComment,
  className,
  placeholder,
  showCommentInput = true,
}: ActivityFeedProps) {
  const t = useTranslations('ui')
  const resolvedPlaceholder = placeholder ?? t('comments.placeholder')
  const [comment, setComment] = React.useState('')
  const [isSubmitting, setIsSubmitting] = React.useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!comment.trim() || !onAddComment || isSubmitting) return

    setIsSubmitting(true)
    try {
      await onAddComment(comment.trim())
      setComment('')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className={className}>
      {/* Comment input */}
      {showCommentInput && onAddComment && (
        <form onSubmit={handleSubmit} className="mb-4">
          <div className="flex gap-2">
            <Input
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={resolvedPlaceholder}
              aria-label={resolvedPlaceholder}
              disabled={isSubmitting}
              className="flex-1 min-w-0 min-h-[44px] xl:min-h-0 px-3 py-2 text-pp-sm border border-pp-border-strong rounded-pp-md bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring disabled:opacity-50"
            />
            <Button
              type="submit"
              disabled={!comment.trim() || isSubmitting}
              className="min-h-[44px] xl:min-h-0 px-4 py-2 text-pp-sm font-medium text-pp-primary-fg bg-pp-primary rounded-pp-md hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {isSubmitting ? t('timeline.posting') : t('timeline.post')}
            </Button>
          </div>
        </form>
      )}

      {/* Timeline */}
      <Timeline items={items} />
    </div>
  )
}

// ============================================
// SIMPLE ACTIVITY LIST COMPONENT
// ============================================

export interface ActivityListItem {
  id: string
  action: string
  user: string
  timestamp: Date | string
  icon?: React.ReactNode
}

export interface ActivityListProps {
  items: ActivityListItem[]
  className?: string
  maxItems?: number
}

export function ActivityList({ items, className, maxItems = 10 }: ActivityListProps) {
  const t = useTranslations('ui')
  // One context and one moment for the whole list (station 2.7).
  const referenceTime = useListReferenceTime(items)
  const formatting = useFormatting({ referenceTime })
  const displayItems = items.slice(0, maxItems)

  if (items.length === 0) {
    return (
      <div className={cn('text-center py-4 text-pp-sm text-pp-fg-muted', className)}>
        {t('timeline.noRecent')}
      </div>
    )
  }

  return (
    <div className={cn('space-y-2', className)}>
      <SdkTimeline aria-label={t('timeline.label')} className="flex flex-col">
        {displayItems.map((item) => {
          const timeAgo = formatting.formatRelativeTime(item.timestamp)

          return (
            <SdkTimelineItem
              key={item.id}
              value={item.id}
              className="grid grid-cols-[1.25rem_1fr] gap-x-3 items-start"
            >
              <div className="col-start-1 row-start-1">
                <SdkTimelineMarker className="flex h-5 w-5 items-center justify-center rounded-full bg-pp-surface-2 text-pp-fg-muted">
                  {item.icon ?? <Activity size={12} aria-hidden="true" />}
                </SdkTimelineMarker>
              </div>
              <div className="col-start-2 row-start-1 min-w-0">
                <SdkTimelineTitle className="text-pp-sm text-pp-fg-soft">
                  <span className="font-medium text-pp-fg">{item.user}</span>{' '}
                  {item.action}
                </SdkTimelineTitle>
                <SdkTimelineTime className="text-pp-xs text-pp-fg-muted">{timeAgo}</SdkTimelineTime>
              </div>
            </SdkTimelineItem>
          )
        })}
      </SdkTimeline>
      {items.length > maxItems && (
        <div className="text-center">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-pp-sm text-pp-accent hover:text-pp-accent-hover min-h-[44px] xl:min-h-0 px-2"
          >
            {t('timeline.viewAll')}
          </Button>
        </div>
      )}
    </div>
  )
}

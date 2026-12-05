'use client'

import * as React from 'react'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from '@ui-sdk/react/collapsible'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

// ============================================
// SECTION CARD COMPONENT
// ============================================

export interface SectionCardProps {
  title: string
  icon?: React.ReactNode
  children: React.ReactNode
  collapsible?: boolean
  defaultCollapsed?: boolean
  actions?: React.ReactNode
  className?: string
  contentClassName?: string
  headerClassName?: string
  noPadding?: boolean
}

export function SectionCard({
  title,
  icon,
  children,
  collapsible = false,
  defaultCollapsed = false,
  actions,
  className,
  contentClassName,
  headerClassName,
  noPadding = false,
}: SectionCardProps) {
  const cardClasses = cn(
    'bg-pp-surface rounded-pp-lg border border-pp-border shadow-pp-xs',
    className
  )

  const headerClasses = cn(
    'flex items-center justify-between px-4 py-2 border-b border-pp-border',
    headerClassName
  )

  const bodyContent = (
    <div className={cn(!noPadding && 'p-3', contentClassName)}>
      {children}
    </div>
  )

  if (!collapsible) {
    return (
      <div className={cardClasses}>
        <div className={headerClasses}>
          <div className="flex items-center gap-2 min-w-0">
            {icon && <span className="text-pp-fg-muted shrink-0">{icon}</span>}
            <h3 className="text-pp-md font-medium text-pp-fg truncate">{title}</h3>
          </div>
          {actions && (
            <div className="flex items-center gap-2 ms-2 shrink-0">
              {actions}
            </div>
          )}
        </div>
        {!defaultCollapsed && bodyContent}
      </div>
    )
  }

  return (
    <Collapsible defaultOpen={!defaultCollapsed} className={cardClasses}>
      <div className={headerClasses}>
        <CollapsibleTrigger
          render={(triggerProps) => (
            <h3 className="m-0 flex-1 min-w-0 flex">
              <button {...triggerProps} />
            </h3>
          )}
          className={cn(
            'flex flex-1 min-w-0 items-center gap-2 text-start bg-transparent border-0 p-0 cursor-pointer select-none',
            'min-h-[44px] xl:min-h-0',
            'hover:bg-pp-surface-2 rounded-pp-sm transition-colors',
            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring'
          )}
        >
          {(state) => (
            <>
              {state.open ? (
                <ChevronDown size={16} className="shrink-0 text-pp-fg-muted" aria-hidden="true" />
              ) : (
                <ChevronRight size={16} className="shrink-0 text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
              )}
              {icon && <span className="text-pp-fg-muted shrink-0">{icon}</span>}
              <span className="text-pp-md font-medium text-pp-fg truncate">{title}</span>
            </>
          )}
        </CollapsibleTrigger>
        {actions && (
          <div className="flex items-center gap-2 ms-2 shrink-0" onClick={(e) => e.stopPropagation()}>
            {actions}
          </div>
        )}
      </div>

      <CollapsiblePanel>{bodyContent}</CollapsiblePanel>
    </Collapsible>
  )
}

// ============================================
// FIELD DISPLAY COMPONENT
// ============================================

export interface FieldProps {
  label: string
  value?: React.ReactNode
  className?: string
  labelClassName?: string
  valueClassName?: string
  icon?: React.ReactNode
  href?: string
  onClick?: () => void
  copyable?: boolean
  /**
   * Isolates a string value in its own direction (e.g. "ltr" for phones and
   * codes). The copied value stays the raw string.
   */
  valueDir?: 'ltr' | 'rtl'
}

export function Field({
  label,
  value,
  className,
  labelClassName,
  valueClassName,
  icon,
  href,
  onClick,
  copyable,
  valueDir,
}: FieldProps) {
  const t = useTranslations('ui')
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    if (value && typeof value === 'string') {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  const renderValue = () => {
    if (!value && value !== 0) {
      return <span className="text-pp-fg-muted">-</span>
    }

    const shownValue =
      valueDir && typeof value === 'string' ? <bdi dir={valueDir}>{value}</bdi> : value

    if (href) {
      return (
        <a
          href={href}
          className="text-pp-accent hover:opacity-80 hover:underline"
        >
          {shownValue}
        </a>
      )
    }

    if (onClick) {
      return (
        <button
          type="button"
          onClick={onClick}
          className="text-pp-accent hover:opacity-80 hover:underline text-start min-h-[44px] xl:min-h-0"
        >
          {shownValue}
        </button>
      )
    }

    return <>{shownValue}</>
  }

  return (
    <div className={cn('space-y-0.5', className)}>
      <dt
        className={cn(
          'text-pp-xs font-medium text-pp-fg-muted uppercase tracking-wide',
          labelClassName
        )}
      >
        {label}
      </dt>
      <dd
        className={cn(
          'text-pp-sm text-pp-fg flex items-center gap-2',
          valueClassName
        )}
      >
        {icon && <span className="text-pp-fg-muted">{icon}</span>}
        {renderValue()}
        {copyable && value && typeof value === 'string' && (
          <button
            type="button"
            onClick={handleCopy}
            className="text-pp-fg-muted hover:text-pp-fg p-1 min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center rounded-pp-sm"
            title={t('sectionCard.copyToClipboard')}
            aria-label={t('sectionCard.copyToClipboard')}
          >
            {copied ? (
              <svg className="w-4 h-4 text-pp-success" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            ) : (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
            )}
          </button>
        )}
      </dd>
    </div>
  )
}

// ============================================
// FIELD GRID COMPONENT
// ============================================

export interface FieldGridProps {
  children: React.ReactNode
  columns?: 1 | 2 | 3 | 4
  className?: string
}

export function FieldGrid({ children, columns = 2, className }: FieldGridProps) {
  const columnClasses = {
    1: 'grid-cols-1',
    2: 'grid-cols-1 sm:grid-cols-2',
    3: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
    4: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4',
  }

  return (
    <dl className={cn('grid gap-3', columnClasses[columns], className)}>
      {children}
    </dl>
  )
}

// ============================================
// INFO CARD COMPONENT
// ============================================

export interface InfoCardProps {
  title: string
  value: React.ReactNode
  subtitle?: string
  icon?: React.ReactNode
  trend?: {
    value: number
    label?: string
  }
  className?: string
}

export function InfoCard({
  title,
  value,
  subtitle,
  icon,
  trend,
  className,
}: InfoCardProps) {
  return (
    <div
      className={cn(
        'bg-pp-surface rounded-pp-lg border border-pp-border p-4 shadow-pp-xs',
        className
      )}
    >
      <div className="flex items-start justify-between">
        <div>
          <p className="text-pp-sm font-medium text-pp-fg-muted">
            {title}
          </p>
          <p className="mt-1 text-pp-2xl font-semibold text-pp-fg tabular-nums">
            {value}
          </p>
          {subtitle && (
            <p className="mt-1 text-pp-xs text-pp-fg-muted">
              {subtitle}
            </p>
          )}
          {trend && (
            <p
              className={cn(
                'mt-1 text-pp-xs font-medium flex items-center gap-1',
                trend.value >= 0
                  ? 'text-pp-success'
                  : 'text-pp-danger'
              )}
            >
              {trend.value >= 0 ? (
                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 10l7-7m0 0l7 7m-7-7v18" />
                </svg>
              ) : (
                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 14l-7 7m0 0l-7-7m7 7V3" />
                </svg>
              )}
              {Math.abs(trend.value)}%{trend.label && ` ${trend.label}`}
            </p>
          )}
        </div>
        {icon && (
          <div className="p-2 bg-pp-surface-2 rounded-pp-md text-pp-fg-soft">
            {icon}
          </div>
        )}
      </div>
    </div>
  )
}

// ============================================
// EMPTY STATE COMPONENT
// ============================================

export interface EmptyStateProps {
  icon?: React.ReactNode
  title: string
  description?: string
  action?: React.ReactNode
  className?: string
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center py-12 px-4 text-center',
        className
      )}
    >
      {icon && (
        <div className="w-12 h-12 rounded-full bg-pp-surface-2 flex items-center justify-center mb-4 text-pp-fg-muted">
          {icon}
        </div>
      )}
      <h3 className="text-pp-sm font-medium text-pp-fg">
        {title}
      </h3>
      {description && (
        <p className="mt-1 text-pp-sm text-pp-fg-muted max-w-sm">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

// ============================================
// STAT CARD COMPONENT (Dashboard)
// ============================================

export interface StatCardProps {
  label: string
  value: string | number
  icon?: React.ReactNode
  change?: {
    value: number
    type: 'increase' | 'decrease'
  }
  className?: string
}

export function StatCard({ label, value, icon, change, className }: StatCardProps) {
  return (
    <div
      className={cn(
        'bg-pp-surface rounded-pp-lg border border-pp-border p-4 shadow-pp-xs',
        className
      )}
    >
      <div className="flex items-center justify-between">
        <p className="text-pp-sm font-medium text-pp-fg-muted">{label}</p>
        {icon && (
          <span className="text-pp-fg-muted">{icon}</span>
        )}
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <p className="text-pp-2xl font-semibold text-pp-fg tabular-nums">{value}</p>
        {change && (
          <span
            className={cn(
              'text-pp-xs font-medium',
              change.type === 'increase'
                ? 'text-pp-success'
                : 'text-pp-danger'
            )}
          >
            {change.type === 'increase' ? '+' : '-'}
            {Math.abs(change.value)}%
          </span>
        )}
      </div>
    </div>
  )
}

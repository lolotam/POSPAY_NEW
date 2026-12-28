import type { ReactNode } from 'react'
import { cx } from './styles'

interface PanelProps {
  title: string
  description: string
  icon: ReactNode
  tone?: 'teal' | 'orange'
  className?: string
  children?: ReactNode
}

export function Panel({ title, description, icon, tone = 'teal', className, children }: PanelProps) {
  return (
    <section className={cx('card flex min-w-0 flex-col gap-5 p-5 md:p-6', className)}>
      <div className="flex items-start gap-4">
        <span className={cx('icon-tile', tone === 'orange' ? 'icon-tile-orange' : 'icon-tile-teal')}>{icon}</span>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold leading-snug">{title}</h2>
          <p className="mt-1 text-pm-fg-soft">{description}</p>
        </div>
      </div>
      {children}
    </section>
  )
}

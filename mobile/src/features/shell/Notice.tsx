import type { ReactNode } from 'react'
import { CircleAlertIcon, CircleCheckIcon, InfoIcon, TriangleAlertIcon } from './icons'
import { cx } from './styles'

export type Tone = 'info' | 'success' | 'warning' | 'error'

const TONES = {
  info: { Icon: InfoIcon, frame: 'border-pm-border bg-pm-surface-2', text: 'text-pm-fg', mark: 'text-pm-teal-fg' },
  success: { Icon: CircleCheckIcon, frame: 'border-pm-success/30 bg-pm-success-soft', text: 'text-pm-success', mark: 'text-pm-success' },
  warning: { Icon: CircleAlertIcon, frame: 'border-pm-warning/30 bg-pm-warning-soft', text: 'text-pm-warning', mark: 'text-pm-warning' },
  error: { Icon: TriangleAlertIcon, frame: 'border-pm-danger/30 bg-pm-danger-soft', text: 'text-pm-danger', mark: 'text-pm-danger' },
} as const

// One message in one text node, announced when it appears. A refusal or a problem
// interrupts; good news and neutral notes wait their turn.
export function Notice({ tone, message, action, className }: { tone: Tone; message: string; action?: ReactNode; className?: string }) {
  const { Icon, frame, text, mark } = TONES[tone]
  const live = tone === 'info' || tone === 'success' ? 'status' : 'alert'

  return (
    <div
      role={live}
      className={cx(
        'grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-3 rounded-2xl border p-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]',
        frame,
        className,
      )}
    >
      <Icon className={cx('mt-0.5 size-5', mark)} />
      <p className={cx('min-w-0', text)}>{message}</p>
      {action ? <div className="col-start-2 sm:col-start-3 sm:self-center">{action}</div> : null}
    </div>
  )
}

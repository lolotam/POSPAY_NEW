'use client'

import { cn } from '@/lib/utils'
import { useEffect, useState } from 'react'
import type { PreviewStrings } from '../strings'

const COLOUR_TOKENS = [
  '--pp-bg',
  '--pp-surface',
  '--pp-surface-2',
  '--pp-surface-3',
  '--pp-paper',
  '--pp-fg',
  '--pp-fg-soft',
  '--pp-fg-muted',
  '--pp-border',
  '--pp-border-strong',
  '--pp-primary',
  '--pp-accent',
  '--pp-accent-soft',
  '--pp-success',
  '--pp-warning',
  '--pp-danger',
  '--pp-info',
  '--pp-gold',
]

const TYPE_TOKENS = [
  { token: '--pp-text-2xs', size: '11px', className: 'text-pp-2xs' },
  { token: '--pp-text-xs', size: '12px', className: 'text-pp-xs' },
  { token: '--pp-text-sm', size: '13px', className: 'text-pp-sm' },
  { token: '--pp-text-md', size: '14px', className: 'text-pp-md' },
  { token: '--pp-text-lg', size: '16px', className: 'text-pp-lg' },
  { token: '--pp-text-xl', size: '18px', className: 'text-pp-xl' },
  { token: '--pp-text-2xl', size: '22px', className: 'text-pp-2xl' },
  { token: '--pp-text-3xl', size: '28px', className: 'text-pp-3xl' },
  { token: '--pp-text-4xl', size: '36px', className: 'text-pp-4xl' },
]

const RADIUS_TOKENS = ['--pp-radius-sm', '--pp-radius-md', '--pp-radius-lg', '--pp-radius-xl', '--pp-radius-full']

const SHADOW_TOKENS = ['--pp-shadow-xs', '--pp-shadow-sm', '--pp-shadow-md', '--pp-shadow-lg']

const SPACING = [4, 8, 12, 16, 24, 32]

function useTokenValues(theme: string | undefined) {
  const [values, setValues] = useState<Record<string, string>>({})

  useEffect(() => {
    const styles = getComputedStyle(document.documentElement)
    const next: Record<string, string> = {}
    for (const token of [...COLOUR_TOKENS, ...RADIUS_TOKENS, ...SHADOW_TOKENS]) {
      next[token] = styles.getPropertyValue(token).trim()
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setValues(next)
  }, [theme])

  return values
}

export function FoundationSection({ t, theme }: { t: PreviewStrings; theme?: 'light' | 'dark' }) {
  const values = useTokenValues(theme)

  return (
    <section className="flex flex-col gap-[20px]">
      <h2 className="text-pp-2xl font-semibold text-pp-fg">{t.sections.foundation}</h2>

      <div className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.foundation.colours}</h3>
        <div className="grid grid-cols-2 gap-[12px] sm:grid-cols-3 lg:grid-cols-6">
          {COLOUR_TOKENS.map((token) => (
            <div key={token} className="overflow-hidden rounded-pp-md border border-pp-border bg-pp-surface">
              <div className="h-[44px] w-full" style={{ backgroundColor: `var(${token})` }} />
              <div className="p-[8px]">
                <p className="truncate text-pp-xs font-medium text-pp-fg">
                  <bdi dir="ltr">{token}</bdi>
                </p>
                <p className="truncate text-pp-2xs text-pp-fg-muted">
                  <bdi dir="ltr">{values[token] || '—'}</bdi>
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.foundation.typeScale}</h3>
        <div className="rounded-pp-lg border border-pp-border bg-pp-surface p-[16px]">
          {TYPE_TOKENS.map((entry) => (
            <div
              key={entry.token}
              className="flex flex-wrap items-baseline justify-between gap-[12px] border-b border-pp-border py-[8px] last:border-b-0"
            >
              <span className={cn('text-pp-fg', entry.className)}>
                {t.foundation.sample} <bdi dir="ltr">124.500</bdi>
              </span>
              <span className="text-pp-xs text-pp-fg-muted">
                <bdi dir="ltr">
                  {entry.token} · {entry.size}
                </bdi>
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-[20px] lg:grid-cols-2">
        <div className="flex flex-col gap-[12px]">
          <h3 className="text-pp-lg font-semibold text-pp-fg">{t.foundation.radii}</h3>
          <div className="flex flex-wrap gap-[16px] rounded-pp-lg border border-pp-border bg-pp-surface p-[16px]">
            {RADIUS_TOKENS.map((token) => (
              <div key={token}>
                <div
                  className="size-[48px] border border-pp-border bg-pp-surface-2"
                  style={{ borderRadius: `var(${token})` }}
                />
                <p className="mt-[8px] text-pp-2xs text-pp-fg-muted">
                  <bdi dir="ltr">{token}</bdi>
                </p>
                <p className="text-pp-2xs text-pp-fg-muted">
                  <bdi dir="ltr">{values[token] || '—'}</bdi>
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-[12px]">
          <h3 className="text-pp-lg font-semibold text-pp-fg">{t.foundation.shadows}</h3>
          <div className="flex flex-wrap gap-[16px] rounded-pp-lg border border-pp-border bg-pp-surface p-[16px]">
            {SHADOW_TOKENS.map((token) => (
              <div key={token}>
                <div
                  className="size-[48px] rounded-pp-md bg-pp-surface"
                  style={{ boxShadow: `var(${token})` }}
                />
                <p className="mt-[8px] text-pp-2xs text-pp-fg-muted">
                  <bdi dir="ltr">{token}</bdi>
                </p>
                <p className="text-pp-2xs text-pp-fg-muted">
                  <bdi dir="ltr">{values[token] || '—'}</bdi>
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.foundation.spacing}</h3>
        <div className="flex flex-wrap items-end gap-[16px] rounded-pp-lg border border-pp-border bg-pp-surface p-[16px]">
          {SPACING.map((size) => (
            <div key={size}>
              <div className="h-[24px] rounded-pp-sm bg-pp-accent-soft" style={{ width: `${size}px` }} />
              <p className="mt-[8px] text-pp-2xs text-pp-fg-muted">{size}px</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

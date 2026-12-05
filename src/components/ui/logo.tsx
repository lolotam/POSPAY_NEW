/**
 * PosPay Logo Component
 *
 * Usage:
 *   <Logo />                        — Icon only, default 32px
 *   <Logo variant="full" />         — Icon + "PosPay" wordmark
 *   <Logo size={48} />              — Custom size
 *   <Logo onDark />                 — White text for dark backgrounds
 *   <Logo variant="full" subtitle="Point of Sale System" />
 */

import { cn } from '@/lib/utils'

interface LogoProps {
  /** "icon" = mark only, "full" = mark + wordmark */
  variant?: 'icon' | 'full'
  /** Icon size in pixels (text scales proportionally) */
  size?: number
  /** Use white text (for dark/image backgrounds) */
  onDark?: boolean
  /** Optional subtitle below the name */
  subtitle?: string
  className?: string
}

/** The brand files in public/brand (owner, 2026-12-05). */
const MARK = { width: 414, height: 512, src: '/brand/logo-mark.png' }
const MARK_SIMPLE = { width: 400, height: 512, src: '/brand/logo-mark-simple.png' }
const MARK_CREAM = '/brand/logo-mark-cream.png'

/**
 * The PosPay mark: the patterned P.
 *
 * On a light surface the transparent P sits on the page; below 40px the
 * simpler cut keeps its stripes readable. Its navy stripes would vanish on a
 * dark surface, so the dark theme (or `onDark`) shows the P on its cream tile.
 * The box is `size` square either way, so layouts do not shift between themes.
 */
function LogoMark({ size = 32 }: { size?: number }) {
  const light = size >= 40 ? MARK : MARK_SIMPLE
  return (
    <span
      data-slot="logo-mark"
      aria-hidden="true"
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={light.src}
        alt=""
        width={Math.round((size * light.width) / light.height)}
        height={size}
        className="h-full w-auto object-contain dark:hidden"
        draggable={false}
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={MARK_CREAM}
        alt=""
        width={size}
        height={size}
        className="hidden size-full rounded-[22%] object-contain dark:block"
        draggable={false}
      />
    </span>
  )
}

export function Logo({
  variant = 'icon',
  size = 32,
  onDark = false,
  subtitle,
  className = '',
}: LogoProps) {
  if (variant === 'icon') {
    return (
      <span className={cn(onDark && 'dark', className)}>
        <LogoMark size={size} />
      </span>
    )
  }

  // Full variant — icon + wordmark
  const textSize = size >= 40 ? 'text-pp-xl' : size >= 32 ? 'text-pp-lg' : 'text-pp-sm'
  const subSize = size >= 40 ? 'text-pp-sm' : 'text-pp-xs'

  return (
    <span className={cn('inline-flex items-center gap-2.5', onDark && 'dark', className)}>
      <LogoMark size={size} />
      <span className="flex flex-col leading-tight">
        <span
          data-slot="logo-wordmark"
          dir="ltr"
          className={cn('font-bold tracking-tight text-pp-fg', textSize)}
        >
          Pos<span className="text-pp-accent">Pay</span>
        </span>
        {subtitle && (
          <span className={cn('text-pp-fg-muted', subSize)}>
            {subtitle}
          </span>
        )}
      </span>
    </span>
  )
}

export default Logo

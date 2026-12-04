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

/**
 * The PosPay mark: an ink tile holding a receipt, with a vermilion tear line.
 * Fixed brand colours, so the mark reads the same on light, dark and ink backgrounds.
 */
function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="16" fill="#182033" />
      <rect x="0.5" y="0.5" width="63" height="63" rx="15.5" stroke="#ffffff" strokeOpacity="0.14" />
      {/* Receipt */}
      <path
        d="M20 14h24a2 2 0 0 1 2 2v34l-4-3-4 3-4-3-4 3-4-3-4 3-4-3V16a2 2 0 0 1 2-2z"
        fill="#ffffff"
      />
      {/* Lines on the receipt */}
      <rect x="24" y="21" width="16" height="3" rx="1.5" fill="#182033" opacity="0.85" />
      <rect x="24" y="28" width="11" height="3" rx="1.5" fill="#182033" opacity="0.45" />
      {/* Vermilion total */}
      <rect x="24" y="36" width="16" height="4" rx="2" fill="#d64020" />
    </svg>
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
      <span className={className}>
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

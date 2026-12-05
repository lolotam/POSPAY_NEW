import { cn } from '@/lib/utils'

/**
 * The wordmark of the landing site.
 *
 * The P mark sits before the name, and the name stays text: it has to read
 * the same in both languages, and the accent marks the part that carries the
 * meaning. On a dark surface (the footer band, dark theme) the cream tile of
 * the mark replaces the plain one, so the mark keeps its contrast.
 */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('lp-wordmark', className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- static brand file, fixed size */}
      <img
        src="/brand/logo-mark-simple.png"
        alt=""
        aria-hidden="true"
        width={25}
        height={32}
        className="lp-wordmark__mark lp-wordmark__mark--light"
      />
      {/* eslint-disable-next-line @next/next/no-img-element -- static brand file, fixed size */}
      <img
        src="/brand/logo-mark-cream.png"
        alt=""
        aria-hidden="true"
        width={32}
        height={32}
        className="lp-wordmark__mark lp-wordmark__mark--dark"
      />
      <span>
        Pos<span className="lp-wordmark__accent">Pay</span>
      </span>
    </span>
  )
}

export default Wordmark

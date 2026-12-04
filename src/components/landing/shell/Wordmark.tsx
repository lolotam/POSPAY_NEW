import { cn } from '@/lib/utils'

/**
 * The wordmark of the landing site.
 *
 * A text mark, not a picture: the name has to read the same in both
 * languages, and the accent marks the part that carries the meaning.
 */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('lp-wordmark', className)}>
      Pos<span className="lp-wordmark__accent">Pay</span>
    </span>
  )
}

export default Wordmark

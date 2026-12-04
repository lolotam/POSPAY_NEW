import { cn } from '@/lib/utils'

interface LandingImageProps {
  /** The name of the picture under `public/landing`, without size and format. */
  name: string
  alt: string
  width: number
  height: number
  /** The sizes the browser needs, for the pictures it may pick. */
  sizes: string
  /** The picture above the fold: it is fetched at once and never lazily. */
  priority?: boolean
  className?: string
}

/**
 * A picture of the landing site.
 *
 * Every picture is served in two formats and two widths, so a phone never
 * downloads the large one. The width and the height are written down, so the
 * browser reserves the box before the picture arrives and the page does not
 * jump.
 */
export function LandingImage({
  name,
  alt,
  width,
  height,
  sizes,
  priority = false,
  className,
}: LandingImageProps) {
  return (
    <picture>
      <source
        type="image/avif"
        srcSet={`/landing/${name}-800.avif 800w, /landing/${name}-1600.avif 1600w`}
        sizes={sizes}
      />
      <source
        type="image/webp"
        srcSet={`/landing/${name}-800.webp 800w, /landing/${name}-1600.webp 1600w`}
        sizes={sizes}
      />
      <img
        src={`/landing/${name}-1600.webp`}
        alt={alt}
        width={width}
        height={height}
        sizes={sizes}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        decoding={priority ? 'sync' : 'async'}
        className={cn(className)}
      />
    </picture>
  )
}

export default LandingImage

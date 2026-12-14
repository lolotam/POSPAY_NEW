/**
 * The Content-Security-Policy of the app (next.config.ts), and the origin of
 * the public file CDN it allows.
 *
 * Uploaded files (logos, photos, attachments) are served from R2_PUBLIC_URL
 * (src/lib/files/r2.ts builds every public file URL from it), so the CSP and
 * the image optimizer allow exactly that origin. A change of the CDN host is
 * then an env change, not a code change.
 */

/** The public file CDN when R2_PUBLIC_URL is unset or unreadable (owner decision 2026-12-15). */
export const DEFAULT_R2_PUBLIC_ORIGIN = 'https://cdn.pospay.systems'

/** The https origin of R2_PUBLIC_URL, or the default CDN. */
export function r2PublicOrigin(publicUrl: string | undefined = process.env.R2_PUBLIC_URL): string {
  if (!publicUrl) return DEFAULT_R2_PUBLIC_ORIGIN
  try {
    const url = new URL(publicUrl)
    return url.protocol === 'https:' ? url.origin : DEFAULT_R2_PUBLIC_ORIGIN
  } catch {
    return DEFAULT_R2_PUBLIC_ORIGIN
  }
}

/** The CSP header value, with the given public file CDN origin. */
export function contentSecurityPolicy(cdnOrigin: string = r2PublicOrigin()): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://*.myfatoorah.com https://static.cloudflareinsights.com https://www.googletagmanager.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    `img-src 'self' data: blob: ${cdnOrigin} https://lh3.googleusercontent.com https://images.unsplash.com https://www.google-analytics.com https://www.googletagmanager.com`,
    `media-src 'self' blob: ${cdnOrigin}`,
    "connect-src 'self' https://*.pospay.systems wss://*.pospay.systems ws://localhost:* https://api.resend.com https://*.myfatoorah.com https://generativelanguage.googleapis.com https://api.deepseek.com https://*.cloudflareinsights.com https://www.google-analytics.com https://www.googletagmanager.com https://analytics.google.com https://*.google-analytics.com https://stats.g.doubleclick.net",
    `frame-src 'self' blob: ${cdnOrigin} https://*.myfatoorah.com`,
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self' https://*.myfatoorah.com",
  ].join('; ')
}

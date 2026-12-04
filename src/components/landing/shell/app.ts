/**
 * The doors into the app.
 *
 * The app lives on its own domain, so the links leave the landing host. The
 * address is read at build time, the same way the old navigation read it.
 */

const appDomain = process.env.NEXT_PUBLIC_APP_DOMAIN
const protocol = process.env.NODE_ENV === 'production' ? 'https' : 'http'

/** The address of the app, or an empty string when it is not configured. */
export const appBase = appDomain ? `${protocol}://${appDomain}` : ''

/** A path on the app, such as `/login` or `/register`. */
export function appHref(path: string): string {
  return `${appBase}${path}`
}

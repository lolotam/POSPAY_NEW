/**
 * The doors into the app.
 *
 * The app lives on its own domain, so the links leave the landing host. The
 * address is read from `NEXT_PUBLIC_APP_DOMAIN`, the same variable the old
 * navigation read.
 *
 * The variable is a bare host in this deployment, and may carry a scheme, a
 * trailing slash, a path or a port in another. The value is therefore parsed
 * and only its origin is kept, so a link can never come out with a double
 * scheme or a double slash. A host that is reached over http in development
 * keeps `http`, so a production build served on `localhost` does not point at
 * a port that speaks no TLS.
 */

/** The hosts that are reached over http, not https. */
const LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1']

/** The host of a value that may carry a scheme, a path and a port. */
function hostOf(value: string): string {
  return value
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    .split(':')[0]
    .toLowerCase()
}

/**
 * The origin of the app, or an empty string when it is not configured or
 * cannot be parsed.
 *
 * A value that already carries a scheme keeps it; a bare host gets `http` on
 * a local host and `https` everywhere else.
 */
export function resolveAppOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_APP_DOMAIN?.trim()
  if (!configured) return ''

  const candidate = /^https?:\/\//i.test(configured)
    ? configured
    : `${LOCAL_HOSTS.includes(hostOf(configured)) ? 'http' : 'https'}://${configured}`

  try {
    return new URL(candidate).origin
  } catch {
    return ''
  }
}

/**
 * A path on the app, such as `/login` or `/register`.
 *
 * With no configured app domain the path stays relative, so the link points at
 * the host the visitor is already on instead of at a made-up origin.
 */
export function appHref(path: string): string {
  return `${resolveAppOrigin()}${path}`
}

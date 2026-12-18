/**
 * The guard of the local database of the kitchen seed.
 *
 * The module is pure on purpose: it imports nothing (no pg, no fs), so it can
 * be unit tested without a database and without loading the client.
 *
 * The refusal is strict because the connection string is parsed by two
 * different parsers: this module and pg-connection-string. The parameters of
 * the query string win over the host of the URL in pg-connection-string, and
 * the protocol "socket:" replaces the host with the path of the socket, so a
 * string that looks local can still open a connection somewhere else.
 */

/** The only hosts the script may write into. */
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1']

/** The only protocols of a PostgreSQL connection string. */
const LOCAL_PROTOCOLS = ['postgres:', 'postgresql:']

/**
 * The parameters of the query string that can move the connection to another
 * host: pg-connection-string copies them into the config of the client, and
 * they win over the host of the URL.
 */
const FORBIDDEN_PARAMETERS = ['host', 'hostaddr', 'service']

/** The host of a URL, without the brackets of an IPv6 literal. */
export function normalizeHost(host: string): string {
  const trimmed = host.trim()
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) return trimmed.slice(1, -1)
  return trimmed
}

/** True when the host is one of the hosts of this machine. */
export function isLocalHost(host: string): boolean {
  return LOCAL_HOSTS.includes(normalizeHost(host).toLowerCase())
}

/**
 * Refuses every connection string that is not a local PostgreSQL database.
 * Throws an Error with the reason of the refusal.
 */
export function assertLocalDatabaseUrl(databaseUrl: string): void {
  let parsed: URL
  try {
    parsed = new URL(databaseUrl)
  } catch {
    throw new Error('DATABASE_URL is not a valid URL.')
  }

  if (!LOCAL_PROTOCOLS.includes(parsed.protocol)) {
    throw new Error(
      'refusing to write into the database of "' +
        parsed.protocol +
        '": only postgres: and postgresql: are allowed.'
    )
  }

  for (const parameter of FORBIDDEN_PARAMETERS) {
    if (parsed.searchParams.has(parameter)) {
      throw new Error(
        'refusing to write into the database: the "' +
          parameter +
          '" parameter of DATABASE_URL can point the connection at another host.'
      )
    }
  }

  if (!isLocalHost(parsed.hostname)) {
    throw new Error(
      'refusing to write into the database of "' +
        parsed.hostname +
        '": only localhost, 127.0.0.1 and ::1 are allowed.'
    )
  }
}

/**
 * Refuses the host the client will really connect to. The host of the client
 * is the one pg-connection-string built, which is not always the host of the
 * URL (a socket path, for example).
 */
export function assertLocalDatabaseHost(host: string): void {
  if (!isLocalHost(host)) {
    throw new Error(
      'refusing to write into the database of "' +
        host +
        '": only localhost, 127.0.0.1 and ::1 are allowed.'
    )
  }
}

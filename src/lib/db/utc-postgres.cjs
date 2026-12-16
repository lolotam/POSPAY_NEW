const UTC_POSTGRES_OPTIONS = '-c TimeZone=UTC'

/** @param {string} connectionString */
function parseUrl(connectionString) {
  try {
    return new URL(connectionString)
  } catch {
    return null
  }
}

/** @param {URL} url */
function pinUtc(url) {
  // pg uses the last value of a repeated URL parameter. Preserve the other
  // startup settings and put the UTC assignment last.
  const options = url.searchParams.getAll('options').at(-1) ?? ''
  const otherOptions = options.replace(/(^|\s)-c\s+TimeZone=UTC(?=\s|$)/gi, '$1').trim()
  url.searchParams.set('options', otherOptions ? `${otherOptions} ${UTC_POSTGRES_OPTIONS}` : UTC_POSTGRES_OPTIONS)
  return url.toString()
}

/** @param {string} connectionString */
function withUtcPostgresUrl(connectionString) {
  const url = parseUrl(connectionString)
  return url ? pinUtc(url) : connectionString
}

/** @param {string | undefined} connectionString */
function utcPostgresConfig(connectionString) {
  // pg gives URL options precedence over the constructor's options field.
  const url = connectionString ? parseUrl(connectionString) : null
  return {
    connectionString: url?.searchParams.has('options') ? pinUtc(url) : connectionString,
    options: UTC_POSTGRES_OPTIONS,
  }
}

module.exports = { utcPostgresConfig, withUtcPostgresUrl }

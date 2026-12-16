const UTC_POSTGRES_OPTIONS = '-c TimeZone=UTC'

/** @param {string} connectionString */
function withUtcPostgresUrl(connectionString) {
  const url = new URL(connectionString)
  const options = url.searchParams.get('options')
  url.searchParams.set('options', options ? `${options} ${UTC_POSTGRES_OPTIONS}` : UTC_POSTGRES_OPTIONS)
  return url.toString()
}

/** @param {string | undefined} connectionString */
function utcPostgresConfig(connectionString) {
  // pg gives URL options precedence over the constructor's options field.
  const hasUrlOptions = connectionString && new URL(connectionString).searchParams.has('options')
  return {
    connectionString: hasUrlOptions ? withUtcPostgresUrl(connectionString) : connectionString,
    options: UTC_POSTGRES_OPTIONS,
  }
}

module.exports = { utcPostgresConfig, withUtcPostgresUrl }

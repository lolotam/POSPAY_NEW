const PG_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?)(Z|[+-]\d{2}:?\d{2})?$/

/** Serialize a raw PostgreSQL timestamp whose zone-less values are stored in UTC. */
export function utcTimestampToIso(value: unknown): string | null {
  if (typeof value === 'string') {
    const match = PG_TIMESTAMP.exec(value)
    if (!match) return null
    value = new Date(`${match[1]}T${match[2]}${match[3] ?? 'Z'}`)
  }

  return value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString() : null
}

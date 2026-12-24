import { PgDialect } from 'drizzle-orm/pg-core'
import { salesPeriod } from '../sales-period'

const dialect = new PgDialect()

describe('salesPeriod', () => {
  it('computes half-open bounds for a single and multi-day Kuwait range', () => {
    const single = salesPeriod({
      fromDate: '2026-12-14',
      toDate: '2026-12-14',
      timeZone: 'Asia/Kuwait',
    })
    expect(single.timeZone).toBe('Asia/Kuwait')
    expect(single.start.toISOString()).toBe('2026-12-13T21:00:00.000Z')
    expect(single.endExclusive.toISOString()).toBe('2026-12-14T21:00:00.000Z')
    expect(dialect.sqlToQuery(single.localCreatedAt)).toEqual({
      sql: '(("sales"."created_at" AT TIME ZONE \'UTC\') AT TIME ZONE \'Asia/Kuwait\')',
      params: [],
    })
    expect(dialect.sqlToQuery(single.day)).toEqual({
      sql: 'TO_CHAR((("sales"."created_at" AT TIME ZONE \'UTC\') AT TIME ZONE \'Asia/Kuwait\'), \'YYYY-MM-DD\')',
      params: [],
    })

    const range = salesPeriod({
      fromDate: '2026-12-30',
      toDate: '2026-12-31',
      timeZone: 'Asia/Kuwait',
    })
    expect(range.start.toISOString()).toBe('2026-12-29T21:00:00.000Z')
    expect(range.endExclusive.toISOString()).toBe('2026-12-31T21:00:00.000Z')
  })

  it('handles spring and fall daylight saving transitions in America/New_York', () => {
    const spring = salesPeriod({
      fromDate: '2026-03-08',
      toDate: '2026-03-08',
      timeZone: 'America/New_York',
    })
    expect(spring.timeZone).toBe('America/New_York')
    expect(spring.start.toISOString()).toBe('2026-03-08T05:00:00.000Z')
    expect(spring.endExclusive.toISOString()).toBe('2026-03-09T04:00:00.000Z')
    expect(dialect.sqlToQuery(spring.day)).toEqual({
      sql: 'TO_CHAR((("sales"."created_at" AT TIME ZONE \'UTC\') AT TIME ZONE \'America/New_York\'), \'YYYY-MM-DD\')',
      params: [],
    })

    const fall = salesPeriod({
      fromDate: '2026-11-01',
      toDate: '2026-11-01',
      timeZone: 'America/New_York',
    })
    expect(fall.timeZone).toBe('America/New_York')
    expect(fall.start.toISOString()).toBe('2026-11-01T04:00:00.000Z')
    expect(fall.endExclusive.toISOString()).toBe('2026-11-02T05:00:00.000Z')
  })

  it('falls back to Asia/Kuwait when timeZone is missing, empty, or invalid', () => {
    for (const timeZone of [undefined, '', '   ', 'Not/A_Zone']) {
      const result = salesPeriod({
        fromDate: '2026-12-14',
        toDate: '2026-12-14',
        timeZone,
      })
      expect(result.timeZone).toBe('Asia/Kuwait')
      expect(result.start.toISOString()).toBe('2026-12-13T21:00:00.000Z')
      expect(result.endExclusive.toISOString()).toBe('2026-12-14T21:00:00.000Z')
    }
  })

  it('handles UTC bounds and renders the UTC zone literal without bound params', () => {
    const utc = salesPeriod({
      fromDate: '2026-12-14',
      toDate: '2026-12-14',
      timeZone: 'UTC',
    })
    expect(utc.timeZone).toBe('UTC')
    expect(utc.start.toISOString()).toBe('2026-12-14T00:00:00.000Z')
    expect(utc.endExclusive.toISOString()).toBe('2026-12-15T00:00:00.000Z')
    expect(dialect.sqlToQuery(utc.day)).toEqual({
      sql: 'TO_CHAR((("sales"."created_at" AT TIME ZONE \'UTC\') AT TIME ZONE \'UTC\'), \'YYYY-MM-DD\')',
      params: [],
    })
  })

  it('rejects invalid civil dates', () => {
    expect(() =>
      salesPeriod({
        fromDate: '2026-02-30',
        toDate: '2026-02-30',
        timeZone: 'Asia/Kuwait',
      }),
    ).toThrow(RangeError)
    expect(() =>
      salesPeriod({
        fromDate: '2026-13-01',
        toDate: '2026-13-01',
        timeZone: 'Asia/Kuwait',
      }),
    ).toThrow(RangeError)
    expect(() =>
      salesPeriod({
        fromDate: '2026-00-15',
        toDate: '2026-00-15',
        timeZone: 'Asia/Kuwait',
      }),
    ).toThrow(RangeError)
  })
})

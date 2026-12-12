/**
 * The captured context of a printed document (station 2.7, part 2.7h).
 *
 * The suite characterizes the two modules that the part adds: the capture of
 * the context and the formatters of a captured context. The context cannot
 * fail before the module exists — the module *is* the capture — so this suite
 * is a characterization of the new layer and not evidence of a failure.
 */

import {
  capturePrintContext,
  createPrintFormatting,
} from '@/lib/print/print-context'

describe('the captured context of a printed document', () => {
  it('takes the first valid zone of PM5: the document, the branch, the tenant, then Kuwait', () => {
    expect(
      capturePrintContext({
        documentTimeZone: 'Europe/Istanbul',
        branchTimeZone: 'America/New_York',
        tenantTimeZone: 'UTC',
      }).timeZone,
    ).toBe('Europe/Istanbul')

    expect(
      capturePrintContext({
        branchTimeZone: 'America/New_York',
        tenantTimeZone: 'UTC',
      }).timeZone,
    ).toBe('America/New_York')

    expect(
      capturePrintContext({ tenantTimeZone: 'UTC' }).timeZone,
    ).toBe('UTC')
  })

  it('skips an invalid zone on its own and inherits the next one', () => {
    expect(
      capturePrintContext({
        documentTimeZone: 'Not/AZone',
        branchTimeZone: 'America/New_York',
        tenantTimeZone: 'UTC',
      }).timeZone,
    ).toBe('America/New_York')

    expect(
      capturePrintContext({
        branchTimeZone: 'Not/AZone',
        tenantTimeZone: 'UTC',
      }).timeZone,
    ).toBe('UTC')

    expect(
      capturePrintContext({ tenantTimeZone: 'Not/AZone' }).timeZone,
    ).toBe('Asia/Kuwait')
  })

  it('falls back to the convention of the language for the pattern and for the clock', () => {
    expect(capturePrintContext({ locale: 'ar' }).dateFormat).toBe('DD/MM/YYYY')
    expect(capturePrintContext({ locale: 'en' }).dateFormat).toBe('MM/DD/YYYY')
    expect(capturePrintContext({ locale: 'ar', dateFormat: '' }).dateFormat).toBe('DD/MM/YYYY')
    expect(capturePrintContext({ locale: 'en', dateFormat: 'DD.MM.YYYY' }).dateFormat).toBe(
      'DD.MM.YYYY',
    )

    expect(capturePrintContext({ locale: 'ar' }).timeFormat).toBeNull()
    expect(capturePrintContext({ locale: 'ar', timeFormat: 'nonsense' }).timeFormat).toBeNull()
    expect(capturePrintContext({ locale: 'ar', timeFormat: '12h' }).timeFormat).toBe('12h')
  })

  it('keeps the captured context frozen and builds its formatters from it', () => {
    const captured = capturePrintContext({
      locale: 'ar',
      dateFormat: 'DD.MM.YYYY',
      timeFormat: '24h',
      tenantTimeZone: 'Asia/Kuwait',
      currency: 'KWD',
      referenceTime: new Date('2026-12-12T00:00:00.000Z'),
    })

    const formatting = createPrintFormatting(captured)

    expect(formatting.context.locale).toBe('ar')
    expect(formatting.context.dateFormat).toBe('DD.MM.YYYY')
    expect(formatting.context.timeFormat).toBe('24h')
    expect(formatting.context.timeZone).toBe('Asia/Kuwait')
    expect(formatting.context.currency).toBe('KWD')
    expect(formatting.context.referenceTime.toISOString()).toBe(
      '2026-12-12T00:00:00.000Z',
    )

    // The instant of the document is read in the captured zone and clock.
    expect(formatting.formatDateTime('2026-12-01T09:30:00.000Z')).toBe(
      '01.12.2026 12:30',
    )
    expect(formatting.formatMoney('1234.566', { symbol: false })).toBe('1,234.566')
  })
})

import {
  evaluateDeliveryHours,
  type EvaluateDeliveryHoursInput,
} from '../delivery/hours'
import type { DeliveryDayHours, WeeklyHours } from '../delivery/types'
import { weeklyHoursSchema } from '@/lib/validation/schemas/restaurant-delivery'

const KUWAIT = 'Asia/Kuwait'
const closedDay: DeliveryDayHours = { mode: 'closed' }
const allDay: DeliveryDayHours = { mode: 'all_day' }

function periods(...ranges: Array<[string, string]>): DeliveryDayHours {
  return { mode: 'periods', periods: ranges.map(([open, close]) => ({ open, close })) }
}

function closedWeekly(): WeeklyHours {
  return {
    sunday: closedDay,
    monday: closedDay,
    tuesday: closedDay,
    wednesday: closedDay,
    thursday: closedDay,
    friday: closedDay,
    saturday: closedDay,
  }
}

function weekWith(overrides: Partial<WeeklyHours>): WeeklyHours {
  return { ...closedWeekly(), ...overrides }
}

function everyDay(hours: DeliveryDayHours): WeeklyHours {
  return weekWith({
    sunday: hours,
    monday: hours,
    tuesday: hours,
    wednesday: hours,
    thursday: hours,
    friday: hours,
    saturday: hours,
  })
}

/** A local Asia/Kuwait wall time (UTC+3, no DST) as a UTC instant. */
function kwt(local: string): string {
  return new Date(local + '+03:00').toISOString()
}

const HOURS_10_23 = everyDay(periods(['10:00', '23:00']))

function evaluateAt(
  now: string,
  overrides: Partial<EvaluateDeliveryHoursInput> = {},
) {
  return evaluateDeliveryHours({
    weeklyHours: HOURS_10_23,
    exceptions: [],
    timeZone: KUWAIT,
    now,
    ...overrides,
  })
}

type Row = [label: string, now: string, status: string, code: string | null]

describe('US5 delivery hours and 30-minute preparation cutoff', () => {
  describe('ordinary opening, cutoff and closing boundaries', () => {
    const rows: Row[] = [
      ['09:59:59 before opening is closed', kwt('2026-12-20T09:59:59'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['09:59:59.999 before opening is closed', kwt('2026-12-20T09:59:59.999'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['10:00:00 opening is inclusive and eligible', kwt('2026-12-20T10:00:00'), 'open', null],
      ['10:00:01 is eligible', kwt('2026-12-20T10:00:01'), 'open', null],
      ['12:00:00 midday is eligible', kwt('2026-12-20T12:00:00'), 'open', null],
      ['15:00:00 afternoon is eligible', kwt('2026-12-20T15:00:00'), 'open', null],
      ['20:00:00 evening is eligible', kwt('2026-12-20T20:00:00'), 'open', null],
      ['22:29:59 last ordinary second is eligible', kwt('2026-12-20T22:29:59'), 'open', null],
      ['22:29:59.999 last ordinary millisecond is eligible', kwt('2026-12-20T22:29:59.999'), 'open', null],
      ['22:30:00 exact cutoff', kwt('2026-12-20T22:30:00'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['22:30:00.001 after cutoff starts', kwt('2026-12-20T22:30:00.001'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['22:45:00 inside cutoff', kwt('2026-12-20T22:45:00'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['22:59:59.999 last cutoff millisecond', kwt('2026-12-20T22:59:59.999'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['23:00:00 closing is exclusive', kwt('2026-12-20T23:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['23:00:01 after closing is closed', kwt('2026-12-20T23:00:01'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['23:59:59 late night is closed', kwt('2026-12-20T23:59:59'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['00:00:00 midnight is closed', kwt('2026-12-20T00:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(rows)('ordinary calendar: %s', (_label, now, status, code) => {
      const result = evaluateAt(now)
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
      expect(result.acceptsOrdinaryDelivery).toBe(status === 'open')
    })

    it('returns interval, cutoff and closing evidence for an open instant', () => {
      const now = kwt('2026-12-20T10:00:00')
      const result = evaluateAt(now)
      expect(result).toMatchObject({
        status: 'open',
        refusalCode: null,
        timeZone: KUWAIT,
        evaluatedAt: now,
        localDate: '2026-12-20',
        localTime: '10:00:00',
        cutoffLocal: '22:30',
        closingLocal: '23:00',
        interval: {
          localDate: '2026-12-20',
          openLocal: '10:00',
          closeLocal: '23:00',
          cutoffLocal: '22:30',
          openAt: kwt('2026-12-20T10:00:00'),
          closeAt: kwt('2026-12-20T23:00:00'),
          cutoffAt: kwt('2026-12-20T22:30:00'),
        },
      })
    })

    it('returns cutoff evidence during the final 30 minutes', () => {
      const result = evaluateAt(kwt('2026-12-20T22:30:00'))
      expect(result.status).toBe('cutoff')
      expect(result.cutoffLocal).toBe('22:30')
      expect(result.closingLocal).toBe('23:00')
      expect(result.interval).toMatchObject({
        localDate: '2026-12-20',
        openLocal: '10:00',
        closeLocal: '23:00',
      })
    })

    it('returns no interval evidence outside every opening interval', () => {
      const result = evaluateAt(kwt('2026-12-20T09:00:00'))
      expect(result).toMatchObject({
        status: 'closed',
        refusalCode: 'DELIVERY_BRANCH_CLOSED',
        interval: null,
        cutoffLocal: null,
        closingLocal: null,
      })
      expect(result.nextOpening).toEqual({
        localDate: '2026-12-20',
        openLocal: '10:00',
        closeLocal: '23:00',
        cutoffLocal: '22:30',
        openAt: kwt('2026-12-20T10:00:00'),
        closeAt: kwt('2026-12-20T23:00:00'),
        cutoffAt: kwt('2026-12-20T22:30:00'),
      })
    })
  })

  describe('split periods on one day', () => {
    const split = everyDay(periods(['10:00', '15:00'], ['17:00', '23:00']))
    const rows: Row[] = [
      ['09:59:59 closed before first period', kwt('2026-12-20T09:59:59'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['10:00:00 first period opens', kwt('2026-12-20T10:00:00'), 'open', null],
      ['14:29:59 eligible before first cutoff', kwt('2026-12-20T14:29:59'), 'open', null],
      ['14:30:00 first period cutoff', kwt('2026-12-20T14:30:00'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['14:59:59 end of first cutoff', kwt('2026-12-20T14:59:59'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['15:00:00 closing exclusive between periods', kwt('2026-12-20T15:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['15:00:01 gap between periods is closed', kwt('2026-12-20T15:00:01'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['16:59:59 last gap second is closed', kwt('2026-12-20T16:59:59'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['17:00:00 second period opens', kwt('2026-12-20T17:00:00'), 'open', null],
      ['17:30:00 second period eligible', kwt('2026-12-20T17:30:00'), 'open', null],
      ['22:29:59 second period still eligible', kwt('2026-12-20T22:29:59'), 'open', null],
      ['22:30:00 second period cutoff', kwt('2026-12-20T22:30:00'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['23:00:00 second period closes', kwt('2026-12-20T23:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(rows)('split hours: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { weeklyHours: split })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    it('reports the second period as the next opening from the gap', () => {
      const result = evaluateAt(kwt('2026-12-20T16:00:00'), { weeklyHours: split })
      expect(result.status).toBe('closed')
      expect(result.nextOpening).toMatchObject({
        localDate: '2026-12-20',
        openLocal: '17:00',
        closeLocal: '23:00',
        cutoffLocal: '22:30',
      })
    })
  })

  describe('overnight periods and closed weekdays', () => {
    const overnight = weekWith({ friday: periods(['20:00', '02:00']) })
    const rows: Row[] = [
      ['Friday 19:59:59 closed before opening', kwt('2026-12-25T19:59:59'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['Friday 20:00:00 opens', kwt('2026-12-25T20:00:00'), 'open', null],
      ['Friday 23:00:00 still open', kwt('2026-12-25T23:00:00'), 'open', null],
      ['Saturday 00:00:00 overnight carryover is open', kwt('2026-12-26T00:00:00'), 'open', null],
      ['Saturday 01:29:59 last ordinary second', kwt('2026-12-26T01:29:59'), 'open', null],
      ['Saturday 01:30:00 overnight cutoff', kwt('2026-12-26T01:30:00'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['Saturday 01:59:59 cutoff continues', kwt('2026-12-26T01:59:59'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['Saturday 02:00:00 overnight closes', kwt('2026-12-26T02:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['Saturday 02:00:01 after overnight close is closed', kwt('2026-12-26T02:00:01'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(rows)('overnight Friday-Saturday: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { weeklyHours: overnight })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    it('keeps the opening local date and next-day closing clock in evidence', () => {
      const result = evaluateAt(kwt('2026-12-26T01:29:59'), { weeklyHours: overnight })
      expect(result.interval).toEqual({
        localDate: '2026-12-25',
        openLocal: '20:00',
        closeLocal: '02:00',
        cutoffLocal: '01:30',
        openAt: kwt('2026-12-25T20:00:00'),
        closeAt: kwt('2026-12-26T02:00:00'),
        cutoffAt: kwt('2026-12-26T01:30:00'),
      })
      expect(result.cutoffLocal).toBe('01:30')
      expect(result.closingLocal).toBe('02:00')
    })

    it('finds the next overnight opening after closing', () => {
      const result = evaluateAt(kwt('2026-12-26T12:00:00'), { weeklyHours: overnight })
      expect(result.status).toBe('closed')
      expect(result.nextOpening).toMatchObject({
        localDate: '2027-01-01',
        openLocal: '20:00',
        closeLocal: '02:00',
        cutoffLocal: '01:30',
      })
    })
  })

  describe('adjoining periods merge before the cutoff', () => {
    const adjoining = weekWith({
      friday: periods(['20:00', '02:00']),
      saturday: periods(['02:00', '04:00']),
    })
    const rows: Row[] = [
      ['Saturday 01:59:59 still in Friday service', kwt('2026-12-26T01:59:59'), 'open', null],
      ['Saturday 02:00:00 adjoining service continues', kwt('2026-12-26T02:00:00'), 'open', null],
      ['Saturday 03:29:59 continuous service eligible', kwt('2026-12-26T03:29:59'), 'open', null],
      ['Saturday 03:30:00 merged cutoff', kwt('2026-12-26T03:30:00'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['Saturday 03:59:59 merged cutoff continues', kwt('2026-12-26T03:59:59'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['Saturday 04:00:00 merged service closes', kwt('2026-12-26T04:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(rows)('adjoining periods: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { weeklyHours: adjoining })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    it('reports one continuous interval from Friday 20:00 to Saturday 04:00', () => {
      const result = evaluateAt(kwt('2026-12-26T02:00:00'), { weeklyHours: adjoining })
      expect(result.status).toBe('open')
      expect(result.interval).toEqual({
        localDate: '2026-12-25',
        openLocal: '20:00',
        closeLocal: '04:00',
        cutoffLocal: '03:30',
        openAt: kwt('2026-12-25T20:00:00'),
        closeAt: kwt('2026-12-26T04:00:00'),
        cutoffAt: kwt('2026-12-26T03:30:00'),
      })
      expect(result.closingLocal).toBe('04:00')
    })

    it('rejects an overlapping Saturday period and accepts the adjoining one', () => {
      const base = {
        ...closedWeekly(),
        friday: periods(['20:00', '02:00']),
      }
      expect(weeklyHoursSchema.safeParse({ ...base, saturday: periods(['01:00', '04:00']) }).success).toBe(false)
      expect(weeklyHoursSchema.safeParse({ ...base, saturday: periods(['02:00', '04:00']) }).success).toBe(true)
    })
  })

  describe('dated exceptions', () => {
    const overnight = weekWith({ friday: periods(['20:00', '02:00']) })
    const closure = [{ localDate: '2026-12-26', hours: closedDay }]
    const closureRows: Row[] = [
      ['Friday 23:29:59 eligible before truncated cutoff', kwt('2026-12-25T23:29:59'), 'open', null],
      ['Friday 23:30 cutoff because effective closing is midnight', kwt('2026-12-25T23:30:00'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['Friday 23:59:59 cutoff before closure', kwt('2026-12-25T23:59:59'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['Saturday 00:00:00 dated closure is closed', kwt('2026-12-26T00:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['Saturday 00:30:00 dated closure is closed', kwt('2026-12-26T00:30:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['Saturday 01:30:00 dated closure suppresses carryover', kwt('2026-12-26T01:30:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(closureRows)('dated full closure: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { weeklyHours: overnight, exceptions: closure })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    it('recalculates the truncation cutoff from the midnight closing instant', () => {
      const result = evaluateAt(kwt('2026-12-25T23:30:00'), { weeklyHours: overnight, exceptions: closure })
      expect(result.interval).toEqual({
        localDate: '2026-12-25',
        openLocal: '20:00',
        closeLocal: '00:00',
        cutoffLocal: '23:30',
        openAt: kwt('2026-12-25T20:00:00'),
        closeAt: kwt('2026-12-26T00:00:00'),
        cutoffAt: kwt('2026-12-25T23:30:00'),
      })
    })

    const special = [{ localDate: '2026-12-27', hours: periods(['16:00', '21:00']) }]
    const specialRows: Row[] = [
      ['15:59:59 before special opening is closed', kwt('2026-12-27T15:59:59'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['16:00:00 special opening is eligible', kwt('2026-12-27T16:00:00'), 'open', null],
      ['20:29:59 special period eligible', kwt('2026-12-27T20:29:59'), 'open', null],
      ['20:30:00 special period cutoff', kwt('2026-12-27T20:30:00'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['20:59:59 special cutoff continues', kwt('2026-12-27T20:59:59'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['21:00:00 special closing is closed', kwt('2026-12-27T21:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['22:00:00 ordinary Sunday evening is suppressed', kwt('2026-12-27T22:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(specialRows)('dated special hours: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { exceptions: special })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    const restoredRows: Row[] = [
      ['10:00:00 weekly hours restored', kwt('2026-12-27T10:00:00'), 'open', null],
      ['22:29:59 weekly cutoff restored', kwt('2026-12-27T22:29:59'), 'open', null],
      ['22:30:00 weekly cutoff restored', kwt('2026-12-27T22:30:00'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
    ]
    it.each(restoredRows)('removing the exception restores weekly hours: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { exceptions: [] })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    it('truncates incoming overnight service when the next date has special hours', () => {
      const exceptions = [{ localDate: '2026-12-26', hours: periods(['16:00', '21:00']) }]
      expect(evaluateAt(kwt('2026-12-25T23:29:59'), { weeklyHours: overnight, exceptions }).status).toBe('open')
      expect(evaluateAt(kwt('2026-12-25T23:30:00'), { weeklyHours: overnight, exceptions }).status).toBe('cutoff')
      expect(evaluateAt(kwt('2026-12-26T00:00:00'), { weeklyHours: overnight, exceptions }).status).toBe('closed')
      expect(evaluateAt(kwt('2026-12-26T15:59:59'), { weeklyHours: overnight, exceptions }).status).toBe('closed')
      expect(evaluateAt(kwt('2026-12-26T16:00:00'), { weeklyHours: overnight, exceptions }).status).toBe('open')
    })

    it('merges an all-day replacement that opens at midnight with truncated incoming service', () => {
      const exceptions = [{ localDate: '2026-12-26', hours: allDay }]
      expect(evaluateAt(kwt('2026-12-25T20:00:00'), { weeklyHours: overnight, exceptions }).status).toBe('open')
      expect(evaluateAt(kwt('2026-12-26T23:29:59'), { weeklyHours: overnight, exceptions }).status).toBe('open')
      expect(evaluateAt(kwt('2026-12-26T23:30:00'), { weeklyHours: overnight, exceptions }).status).toBe('cutoff')
      expect(evaluateAt(kwt('2026-12-27T00:00:00'), { weeklyHours: overnight, exceptions }).status).toBe('closed')
    })

    it('skips a future dated closure when reporting the next opening', () => {
      const exceptions = [{ localDate: '2026-12-21', hours: closedDay }]
      const result = evaluateAt(kwt('2026-12-20T23:30:00'), { exceptions })
      expect(result.status).toBe('closed')
      expect(result.nextOpening).toMatchObject({
        localDate: '2026-12-22',
        openLocal: '10:00',
      })
    })

    it('uses future special hours as the next opening', () => {
      const exceptions = [{ localDate: '2026-12-21', hours: periods(['16:00', '21:00']) }]
      const result = evaluateAt(kwt('2026-12-20T23:30:00'), { exceptions })
      expect(result.status).toBe('closed')
      expect(result.nextOpening).toMatchObject({
        localDate: '2026-12-21',
        openLocal: '16:00',
        closeLocal: '21:00',
        cutoffLocal: '20:30',
      })
    })
  })

  describe('short periods, closed weekdays and continuous service', () => {
    const thirtyMinutes = weekWith({ sunday: periods(['10:00', '10:30']) })
    const short30: Row[] = [
      ['09:59:59 before a 30-minute interval is closed', kwt('2026-12-20T09:59:59'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['10:00:00 a 30-minute interval has no acceptance window', kwt('2026-12-20T10:00:00'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['10:00:01 a 30-minute interval stays cutoff', kwt('2026-12-20T10:00:01'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['10:15:00 a 30-minute interval stays cutoff', kwt('2026-12-20T10:15:00'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['10:29:59.999 a 30-minute interval stays cutoff', kwt('2026-12-20T10:29:59.999'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['10:30:00 a 30-minute interval closes', kwt('2026-12-20T10:30:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(short30)('30-minute interval: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { weeklyHours: thirtyMinutes })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    const twentyMinutes = weekWith({ sunday: periods(['10:00', '10:20']) })
    const short20: Row[] = [
      ['09:59:59 before a 20-minute interval is closed', kwt('2026-12-20T09:59:59'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['10:00:00 a 20-minute interval has no acceptance window', kwt('2026-12-20T10:00:00'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['10:19:59 a 20-minute interval stays cutoff', kwt('2026-12-20T10:19:59'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['10:20:00 a 20-minute interval closes', kwt('2026-12-20T10:20:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(short20)('20-minute interval: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { weeklyHours: twentyMinutes })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    const closedTuesday = weekWith({ tuesday: closedDay })
    const tuesday: Row[] = [
      ['Tuesday 00:00 is closed', kwt('2026-12-22T00:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['Tuesday 10:00 adds no opening', kwt('2026-12-22T10:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['Tuesday 12:00 is closed', kwt('2026-12-22T12:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['Tuesday 22:29 is closed', kwt('2026-12-22T22:29:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['Tuesday 23:59 is closed', kwt('2026-12-22T23:59:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(tuesday)('closed weekday: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { weeklyHours: closedTuesday })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    const allClosed = closedWeekly()
    const allClosedRows: Row[] = [
      ['00:00 is closed', kwt('2026-12-20T00:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['10:00 is closed', kwt('2026-12-20T10:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['12:00 is closed', kwt('2026-12-20T12:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['22:30 is closed', kwt('2026-12-20T22:30:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['23:59 is closed', kwt('2026-12-20T23:59:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(allClosedRows)('all-closed calendar: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { weeklyHours: allClosed })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
      expect(result.nextOpening).toBeNull()
    })

    const continuous = everyDay(allDay)
    const continuousRows: Row[] = [
      ['2026-12-20 00:00 is open', kwt('2026-12-20T00:00:00'), 'open', null],
      ['2026-12-20 03:00 is open', kwt('2026-12-20T03:00:00'), 'open', null],
      ['2026-12-20 12:00 is open', kwt('2026-12-20T12:00:00'), 'open', null],
      ['2026-12-20 23:29:59 is open', kwt('2026-12-20T23:29:59'), 'open', null],
      ['2026-12-20 23:59:59 is open', kwt('2026-12-20T23:59:59'), 'open', null],
      ['2026-12-21 00:00 has no artificial cutoff', kwt('2026-12-21T00:00:00'), 'open', null],
      ['2026-12-21 12:00 is open', kwt('2026-12-21T12:00:00'), 'open', null],
      ['2026-12-26 23:59:59 is open', kwt('2026-12-26T23:59:59'), 'open', null],
    ]
    it.each(continuousRows)('continuous 24-hour service: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { weeklyHours: continuous })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
      expect(result.cutoffLocal).toBeNull()
      expect(result.closingLocal).toBeNull()
      expect(result.interval?.closeLocal).toBeNull()
      expect(result.interval?.cutoffLocal).toBeNull()
    })

    it('reports the current local date for continuous service evidence', () => {
      const result = evaluateAt(kwt('2026-12-20T12:00:00'), { weeklyHours: continuous })
      expect(result.interval).toMatchObject({
        localDate: '2026-12-20',
        openLocal: '00:00',
        closeLocal: null,
        cutoffLocal: null,
      })
    })

    const closureBreaksContinuous = [{ localDate: '2026-12-21', hours: closedDay }]
    const continuousClosed: Row[] = [
      ['2026-12-20 23:29:59 still open before closure', kwt('2026-12-20T23:29:59'), 'open', null],
      ['2026-12-20 23:30 cutoff before closure', kwt('2026-12-20T23:30:00'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['2026-12-21 00:00 closure date is closed', kwt('2026-12-21T00:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['2026-12-21 01:00 closure date is closed', kwt('2026-12-21T01:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(continuousClosed)('continuous service broken by closure: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { weeklyHours: continuous, exceptions: closureBreaksContinuous })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    it('reports the real next opening after a dated closure breaks continuous service', () => {
      const result = evaluateAt(kwt('2026-12-21T01:00:00'), {
        weeklyHours: continuous,
        exceptions: closureBreaksContinuous,
      })
      expect(result.status).toBe('closed')
      expect(result.refusalCode).toBe('DELIVERY_BRANCH_CLOSED')
      expect(result.nextOpening).toEqual({
        localDate: '2026-12-22',
        openLocal: '00:00',
        closeLocal: null,
        cutoffLocal: null,
        openAt: kwt('2026-12-22T00:00:00'),
        closeAt: null,
        cutoffAt: null,
      })
    })

    it('preserves the actual opening time when a partial-day replacement adjoins continuous service', () => {
      const partialIntoContinuous = [{ localDate: '2026-12-20', hours: periods(['16:00', '00:00']) }]
      const expectedOpening = {
        localDate: '2026-12-20',
        openLocal: '16:00',
        closeLocal: null,
        cutoffLocal: null,
        openAt: kwt('2026-12-20T16:00:00'),
        closeAt: null,
        cutoffAt: null,
      }

      const beforeService = evaluateAt(kwt('2026-12-20T15:59:59'), {
        weeklyHours: continuous,
        exceptions: partialIntoContinuous,
      })
      expect(beforeService.status).toBe('closed')
      expect(beforeService.refusalCode).toBe('DELIVERY_BRANCH_CLOSED')
      expect(beforeService.interval).toBeNull()
      expect(beforeService.nextOpening).toEqual(expectedOpening)

      const atOpening = evaluateAt(kwt('2026-12-20T16:00:00'), {
        weeklyHours: continuous,
        exceptions: partialIntoContinuous,
      })
      expect(atOpening.status).toBe('open')
      expect(atOpening.refusalCode).toBeNull()
      expect(atOpening.interval).toEqual(expectedOpening)
      expect(atOpening.cutoffLocal).toBeNull()
      expect(atOpening.closingLocal).toBeNull()

      const pastMidnightCutoff = evaluateAt(kwt('2026-12-20T23:30:00'), {
        weeklyHours: continuous,
        exceptions: partialIntoContinuous,
      })
      expect(pastMidnightCutoff.status).toBe('open')
      expect(pastMidnightCutoff.refusalCode).toBeNull()
      expect(pastMidnightCutoff.interval).toEqual(expectedOpening)
      expect(pastMidnightCutoff.cutoffLocal).toBeNull()
      expect(pastMidnightCutoff.closingLocal).toBeNull()
    })

    const oneAllDay = weekWith({ sunday: allDay })
    const oneAllDayRows: Row[] = [
      ['Sunday 00:00 is open', kwt('2026-12-20T00:00:00'), 'open', null],
      ['Sunday 23:29:59 is open', kwt('2026-12-20T23:29:59'), 'open', null],
      ['Sunday 23:30 is cutoff', kwt('2026-12-20T23:30:00'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['Sunday 23:59:59 is cutoff', kwt('2026-12-20T23:59:59'), 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['Monday 00:00 is closed', kwt('2026-12-21T00:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['Monday 01:00 is closed', kwt('2026-12-21T01:00:00'), 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(oneAllDayRows)('single all-day date: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { weeklyHours: oneAllDay })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })
  })

  describe('authoritative time zone and UTC conversion', () => {
    const kuwaitUtc: Row[] = [
      ['07:00 UTC is 10:00 local and eligible', '2026-12-20T07:00:00.000Z', 'open', null],
      ['06:59:59.999 UTC is 09:59:59.999 local and closed', '2026-12-20T06:59:59.999Z', 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['19:29:59 UTC is 22:29:59 local and eligible', '2026-12-20T19:29:59.000Z', 'open', null],
      ['19:30:00 UTC is 22:30:00 local and cutoff', '2026-12-20T19:30:00.000Z', 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['20:00:00 UTC is 23:00:00 local and closed', '2026-12-20T20:00:00.000Z', 'closed', 'DELIVERY_BRANCH_CLOSED'],
      ['03:00:00 UTC is 06:00:00 local and closed', '2026-12-20T03:00:00.000Z', 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(kuwaitUtc)('Asia/Kuwait conversion: %s', (_label, now, status, code) => {
      const result = evaluateAt(now)
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    const utcRows: Row[] = [
      ['10:00:00 UTC opens', '2026-12-20T10:00:00.000Z', 'open', null],
      ['22:29:59 UTC eligible', '2026-12-20T22:29:59.000Z', 'open', null],
      ['22:30:00 UTC cutoff', '2026-12-20T22:30:00.000Z', 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['23:00:00 UTC closed', '2026-12-20T23:00:00.000Z', 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(utcRows)('UTC zone calendar: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { timeZone: 'UTC' })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    const riyadhRows: Row[] = [
      ['07:00 UTC is 10:00 in Riyadh and eligible', '2026-12-20T07:00:00.000Z', 'open', null],
      ['19:30 UTC is 22:30 in Riyadh and cutoff', '2026-12-20T19:30:00.000Z', 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['20:00 UTC is 23:00 in Riyadh and closed', '2026-12-20T20:00:00.000Z', 'closed', 'DELIVERY_BRANCH_CLOSED'],
    ]
    it.each(riyadhRows)('Asia/Riyadh conversion: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { timeZone: 'Asia/Riyadh' })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    const newYorkRows: Row[] = [
      ['winter 10:00 EST is 15:00 UTC and eligible', '2026-01-15T15:00:00.000Z', 'open', null],
      ['winter 22:30 EST is 03:30 UTC next day and cutoff', '2026-01-16T03:30:00.000Z', 'cutoff', 'DELIVERY_PREP_CUTOFF'],
      ['summer 10:00 EDT is 14:00 UTC and eligible', '2026-07-15T14:00:00.000Z', 'open', null],
      ['summer 22:30 EDT is 02:30 UTC next day and cutoff', '2026-07-16T02:30:00.000Z', 'cutoff', 'DELIVERY_PREP_CUTOFF'],
    ]
    it.each(newYorkRows)('America/New_York DST conversion: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { timeZone: 'America/New_York' })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    const londonRows: Row[] = [
      ['winter 10:00 GMT is 10:00 UTC and eligible', '2026-01-15T10:00:00.000Z', 'open', null],
      ['summer 10:00 BST is 09:00 UTC and eligible', '2026-07-15T09:00:00.000Z', 'open', null],
      ['summer 22:30 BST is 21:30 UTC and cutoff', '2026-07-15T21:30:00.000Z', 'cutoff', 'DELIVERY_PREP_CUTOFF'],
    ]
    it.each(londonRows)('Europe/London DST conversion: %s', (_label, now, status, code) => {
      const result = evaluateAt(now, { timeZone: 'Europe/London' })
      expect(result.status).toBe(status)
      expect(result.refusalCode).toBe(code)
    })

    it('uses the local date in the branch zone for a late UTC instant', () => {
      const result = evaluateAt('2026-12-20T19:30:00.000Z')
      expect(result.localDate).toBe('2026-12-20')
      expect(result.localTime).toBe('22:30:00')
      expect(result).toMatchObject({
        evaluatedAt: '2026-12-20T19:30:00.000Z',
        localDate: '2026-12-20',
        localTime: '22:30:00',
        status: 'cutoff',
      })
    })
  })

  describe('bounded next-opening lookup', () => {
    it('reports tomorrow as the next opening after tonight cutoff', () => {
      const result = evaluateAt(kwt('2026-12-20T22:30:00'))
      expect(result.status).toBe('cutoff')
      expect(result.nextOpening).toMatchObject({
        localDate: '2026-12-21',
        openLocal: '10:00',
        closeLocal: '23:00',
        cutoffLocal: '22:30',
      })
    })

    it('returns null next opening when every configured day is closed', () => {
      const result = evaluateAt(kwt('2026-12-20T12:00:00'), { weeklyHours: closedWeekly() })
      expect(result.status).toBe('closed')
      expect(result.nextOpening).toBeNull()
    })

    it('bounds the next-opening search by the requested lookahead', () => {
      const sundayOnly = weekWith({ sunday: periods(['10:00', '23:00']) })
      const bounded = evaluateAt(kwt('2026-12-21T12:00:00'), {
        weeklyHours: sundayOnly,
        maxLookaheadDays: 2,
      })
      expect(bounded.status).toBe('closed')
      expect(bounded.nextOpening).toBeNull()

      const withinBound = evaluateAt(kwt('2026-12-21T12:00:00'), {
        weeklyHours: sundayOnly,
        maxLookaheadDays: 7,
      })
      expect(withinBound.status).toBe('closed')
      expect(withinBound.nextOpening).toMatchObject({
        localDate: '2026-12-27',
        openLocal: '10:00',
      })
    })

    it('prefers the nearest future opening across a closed weekday', () => {
      const saturdayClosed = { ...HOURS_10_23, saturday: closedDay }
      const result = evaluateAt(kwt('2026-12-25T23:30:00'), { weeklyHours: saturdayClosed })
      expect(result.status).toBe('closed')
      expect(result.nextOpening).toMatchObject({
        localDate: '2026-12-27',
        openLocal: '10:00',
      })
    })
  })

  describe('unavailable governed availability', () => {
    it.each([null, '', 'Not/AZone', '+03:00', 'GMT+3'])(
      'refuses governed evaluation with invalid time zone %p',
      (timeZone) => {
        const result = evaluateDeliveryHours({
          weeklyHours: HOURS_10_23,
          exceptions: [],
          timeZone,
          now: kwt('2026-12-20T12:00:00'),
        })
        expect(result.status).toBe('unavailable')
        expect(result.refusalCode).toBe('DELIVERY_AVAILABILITY_UNAVAILABLE')
        expect(result.reason).toBe('invalid_time_zone')
        expect(result.acceptsOrdinaryDelivery).toBe(false)
      },
    )

    it('refuses governed evaluation when the weekly calendar is missing', () => {
      const result = evaluateAt(kwt('2026-12-20T12:00:00'), { weeklyHours: null })
      expect(result).toMatchObject({
        status: 'unavailable',
        refusalCode: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
        reason: 'missing_calendar',
      })
    })

    it('refuses governed evaluation when the weekly calendar is malformed', () => {
      const malformed = { ...closedWeekly(), sunday: { mode: 'periods', periods: [] } } as unknown as WeeklyHours
      const result = evaluateAt(kwt('2026-12-20T12:00:00'), { weeklyHours: malformed })
      expect(result).toMatchObject({
        status: 'unavailable',
        refusalCode: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
        reason: 'invalid_calendar',
      })
    })

    it('refuses governed evaluation when the decision instant is invalid', () => {
      const result = evaluateAt('not-a-date')
      expect(result).toMatchObject({
        status: 'unavailable',
        refusalCode: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
        reason: 'invalid_decision_instant',
      })
    })

    it('refuses governed evaluation when a local boundary does not exist (DST gap)', () => {
      const dstGap = weekWith({ sunday: periods(['02:30', '05:00']) })
      const result = evaluateDeliveryHours({
        weeklyHours: dstGap,
        exceptions: [],
        timeZone: 'America/New_York',
        now: '2026-03-08T12:00:00.000Z',
      })
      expect(result).toMatchObject({
        status: 'unavailable',
        refusalCode: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
        reason: 'unresolved_local_boundary',
      })
    })
  })
})

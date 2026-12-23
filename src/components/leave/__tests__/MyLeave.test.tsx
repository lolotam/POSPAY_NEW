import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { assertTouchTargets, mount, reply, branch } from '../../attendance/test-support'
import { MyLeave } from '../MyLeave'

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD', timezone: 'Asia/Kuwait' }),
}))
const list = {
  branches: [branch], types: [{ id: 'annual', name: 'Annual', paid: true }], requests: [
    { id: 'r', typeName: 'Other', state: 'pending', version: 1, startDate: '2026-01-02', endDate: '2026-01-02', canWithdraw: true },
  ]
}
const dates = [{ day: '2026-01-01' }, { day: '2026-01-02' }]
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))
test('personal options, all dates, private intent and same-key recovery after refresh', async () => {
  const writes: RequestInit[] = []
  global.fetch = jest.fn(async (url, init) => {
    if (String(url).endsWith('/preview')) return reply({ dates, timeZone: 'UTC', slices: [{ year: 2026, available: 5, days: 2, projected: 3 }], previewRevision: 'v' })
    if (init?.method === 'POST') {
      writes.push(init)
      if (writes.length === 1) throw Error('lost')
      return reply({ state: writes.length === 2 ? 'pending' : 'withdrawn' })
    }
    return reply({ ...list, balances: [] })
  })
  mount(<MyLeave />)
  await screen.findByRole('button', { name: /Annual/ })
  for (const [name, date] of [['Start date', '01/01/2026'], ['End date', '01/02/2026']]) {
    const [first] = within(screen.getByRole('group', { name })).getAllByRole('spinbutton')
    fireEvent.paste(first, { clipboardData: { getData: () => date } })
  }
  fireEvent.change(screen.getByLabelText('Private reason'), { target: { value: 'private' } })
  expect(createAgent().snapshot().map(c => c.label)).toContain('Preview')
  await click('Preview')
  expect(await screen.findByText(/Projected.*3/)).toBeTruthy()
  assertTouchTargets()
  for (const { day } of dates) expect(document.body.textContent).toContain(day)
  await click('Submit request')
  await click('Retry same request')
  await waitFor(() => expect(writes).toHaveLength(2))
  expect(writes[1]).toEqual(writes[0])
  expect(JSON.parse(String(writes[0].body))).toMatchObject({
    startDate: '2026-01-01', endDate: '2026-01-02', reason: 'private',
  })
  expect(new Headers(writes[0].headers).get('Idempotency-Key')).toBeTruthy()
  await click('Withdraw')
  await screen.findByText('Withdrawn')
  expect(writes).toHaveLength(3)
  assertTouchTargets()
})
test.each([null, 0, 1])('cannot submit against %s days', async available => {
  global.fetch = jest.fn(async url => String(url).endsWith('/preview') ? reply({ dates, slices: [{ year: 2026, available, days: 2, projected: available === null ? null : available - 2 }] }) : reply({ ...list, balances: [] }))
  mount(<MyLeave />)
  await screen.findByRole('button', { name: /Annual/ })
  await click('Preview')
  await screen.findByText(available === null ? /Not set/ : /Insufficient/)
  expect(screen.queryByRole('button', { name: 'Submit request' })).toBeNull()
})

test('Arabic preview explains payroll protection for the employee', async () => {
  global.fetch = jest.fn(async url => String(url).endsWith('/preview') ?
    reply({ code: 'PERIOD_PROTECTED' }, 409) : reply({ ...list, balances: [] }))
  mount(<MyLeave />, 'ar')
  await screen.findByRole('button', { name: /Annual/ })
  await click('معاينة')
  expect(await screen.findByRole('alert')).toHaveTextContent('الشهر بالكامل محمي لهذا الموظف')
})

test.each(['en','ar'] as const)('original year credit in %s', async locale => {
  global.fetch = jest.fn(async () => reply({ ...list, balances: [{ type: list.types[0], available: 5, opening: 5, pending: 0,
    history: [{ id: 'c', kind: 'credit', calendarYear: 2025, daysReturned: 2, balanceBefore: 3, balanceAfter: 5,
      recordedAt: '2026-01-14T00:00:00Z' }] }] }))
  mount(<MyLeave />, locale)
  expect(await screen.findByText(/2025.*3.*5/)).toBeVisible()
})

const DATE_ORDER_EN = 'End date must be on or after the start date.'
const DATE_ORDER_AR = 'يجب أن يكون تاريخ النهاية في تاريخ البداية أو بعده.'
const OLD_DATE_ORDER_AR = 'يجب ألا يسبق تاريخ البداية تاريخ النهاية.'

test.each(['en', 'ar'] as const)('reversed dates show dedicated dateOrder message on client preview guard in %s', async locale => {
  const requests = jest.fn(async () => reply({ ...list, balances: [] }))
  global.fetch = requests
  mount(<MyLeave />, locale)
  await screen.findByRole('button', { name: /Annual/ })
  const startLabel = locale === 'en' ? 'Start date' : 'تاريخ البداية'
  const endLabel = locale === 'en' ? 'End date' : 'تاريخ النهاية'
  const [startSegment] = within(screen.getByRole('group', { name: startLabel })).getAllByRole('spinbutton')
  const [endSegment] = within(screen.getByRole('group', { name: endLabel })).getAllByRole('spinbutton')
  // 01/10/2026 > 01/05/2026 under both MM/DD/YYYY (en) and DD/MM/YYYY (ar).
  fireEvent.paste(startSegment, { clipboardData: { getData: () => '01/10/2026' } })
  fireEvent.paste(endSegment, { clipboardData: { getData: () => '01/05/2026' } })
  requests.mockClear()
  await click(locale === 'en' ? 'Preview' : 'معاينة')
  const alert = await screen.findByRole('alert')
  const text = alert.textContent ?? ''
  expect(requests).not.toHaveBeenCalledWith(expect.stringContaining('/preview'), expect.anything())
  expect(text).not.toMatch(/[{}]/)
  if (locale === 'en') {
    expect(text).not.toMatch(/Check dates and inputs/i)
    expect(text).toBe(DATE_ORDER_EN)
  } else {
    expect(text).not.toContain('راجع التواريخ والبيانات')
    expect(text).not.toContain(OLD_DATE_ORDER_AR)
    expect(text).toBe(DATE_ORDER_AR)
  }
})

test.each(['en', 'ar'] as const)('server 400 DATE_ORDER maps to dedicated dateOrder message in %s', async locale => {
  global.fetch = jest.fn(async url =>
    String(url).endsWith('/preview')
      ? reply({ code: 'DATE_ORDER' }, 400)
      : reply({ ...list, balances: [] }),
  )
  mount(<MyLeave />, locale)
  await screen.findByRole('button', { name: /Annual/ })
  await click(locale === 'en' ? 'Preview' : 'معاينة')
  const alert = await screen.findByRole('alert')
  const text = alert.textContent ?? ''
  expect(text).not.toMatch(/[{}]/)
  expect(text).not.toContain('dateOrder')
  if (locale === 'en') {
    expect(text).not.toMatch(/Check dates and inputs/i)
    expect(text).toBe(DATE_ORDER_EN)
  } else {
    expect(text).not.toContain('راجع التواريخ والبيانات')
    expect(text).not.toContain(OLD_DATE_ORDER_AR)
    expect(text).toBe(DATE_ORDER_AR)
  }
})

function expectDayPlural(
  text: string,
  locale: 'en' | 'ar',
  days: 1 | 2 | 3 | 11 | 100,
  context: 'quantity' | 'cancellationCredit' = 'quantity',
) {
  expect(text).not.toMatch(/[{}]/)
  if (locale === 'en') {
    expect(text).toContain(days === 1 ? '1 day' : `${days} days`)
    if (days === 1) expect(text).not.toMatch(/\b1 days\b/)
    return
  }
  if (days === 1) {
    expect(text).toMatch(/يوم واحد|\b1\s+يوم\b/)
    expect(text).not.toMatch(/1\s+يوم[اً]+/)
  } else if (days === 2) {
    if (context === 'cancellationCredit') {
      expect(text).toContain('يومين')
      expect(text).not.toContain('يومان')
    } else {
      expect(text).toMatch(/يومان|يومين|\b2\s+يوم/)
      expect(text).not.toMatch(/2\s+يوم\b(?!ان|ين)/)
    }
  } else if (days === 3) {
    expect(text).toMatch(/3\s+أيام/)
    expect(text).not.toMatch(/3\s+يوم/)
  } else if (days === 11) {
    expect(text).toMatch(/11\s+يوم[اً]+/)
    expect(text).not.toMatch(/11\s+أيام/)
  } else {
    expect(text).toContain('100 يوم')
    expect(text).not.toContain('100 يومًا')
    expect(text).not.toContain('100 يوماً')
  }
}

test.each([
  ['en', 1],
  ['en', 2],
  ['en', 3],
  ['en', 11],
  ['en', 100],
  ['ar', 1],
  ['ar', 2],
  ['ar', 3],
  ['ar', 11],
  ['ar', 100],
] as const)('formats quantity in request history, preview slices, and cancellationCredit in %s for %i days', async (locale, days) => {
  global.fetch = jest.fn(async url => {
    if (String(url).endsWith('/preview')) {
      return reply({
        dates,
        timeZone: 'UTC',
        slices: [{ year: 2026, available: 120, days, pending: 0, projected: 120 - days }],
        previewRevision: 'v',
      })
    }
    return reply({
      ...list,
      requests: [
        {
          id: 'r',
          typeName: 'Annual',
          paid: true,
          state: 'pending',
          version: 1,
          startDate: '2026-01-01',
          endDate: '2026-01-02',
          slices: [{ year: 2026, days }],
          canWithdraw: true,
        },
      ],
      balances: [
        {
          type: list.types[0],
          available: 120,
          opening: 120,
          pending: 0,
          history: [
            {
              id: 'c',
              kind: 'credit',
              calendarYear: 2025,
              daysReturned: days,
              balanceBefore: 3,
              balanceAfter: 3 + days,
              recordedAt: '2026-01-14T00:00:00Z',
            },
          ],
        },
      ],
    })
  })
  mount(<MyLeave />, locale)
  const historyItem = await screen.findByText(/2026\s*·/)
  expectDayPlural(historyItem.textContent ?? '', locale, days, 'quantity')
  const creditItem = await screen.findByText(/2025.*3/)
  expectDayPlural(creditItem.textContent ?? '', locale, days, 'cancellationCredit')
  await click(locale === 'en' ? 'Preview' : 'معاينة')
  await waitFor(() => {
    const projected = screen.getByText(locale === 'en' ? /Projected/ : /المتبقي المتوقع/)
    expect(projected).toBeVisible()
  })
  const sliceTexts = screen.getAllByText(/2026\s*·/).map(el => el.textContent ?? '')
  expect(sliceTexts.length).toBeGreaterThanOrEqual(2)
  for (const sliceText of sliceTexts) {
    expectDayPlural(sliceText, locale, days, 'quantity')
  }
})

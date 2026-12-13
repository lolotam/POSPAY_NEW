import { createFormatting } from '@/i18n/formatting'
import { reportVariance } from './variance'

it('calculates report variance when the amounts are JavaScript float sums', () => {
  const formatting = createFormatting({
    locale: 'en',
    channel: 'screen',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '24h',
    timeZone: 'Asia/Kuwait',
    currency: 'KWD',
    referenceTime: new Date('2026-12-01T00:00:00Z'),
  })

  expect(reportVariance(100.1 + 200.2, 50.05 + 100.1, 'KWD', formatting)).toEqual({
    direction: 1,
    amount: '+' + formatting.formatMoney('150.150', { currency: 'KWD', symbol: true }),
    percent: '+100.0%',
  })
})

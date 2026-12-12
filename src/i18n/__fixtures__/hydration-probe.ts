/**
 * The probe of the hydration test of station 2.7.
 *
 * The script prints what the formatting layer reads for one instant, so a
 * test can run it in two processes with two zones of the host and compare
 * the two answers. The file is not a test: it lives outside __tests__ on
 * purpose.
 */
import { createFormatting } from '../formatting'

const formatting = createFormatting({
  locale: 'en',
  channel: 'screen',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  timeZone: 'Asia/Kuwait',
  currency: 'KWD',
  referenceTime: new Date('2026-01-02T09:00:00Z'),
})

console.log(
  JSON.stringify({
    zone: process.env.TZ ?? null,
    relative: formatting.formatRelativeTime('2026-01-02T08:57:00Z'),
    local: formatting.formatRelativeTime('2026-01-02T08:57:00'),
    instant: formatting.formatDateTime('2026-01-01T21:05:00Z'),
    date: formatting.formatCivilDate('2026-01-02'),
  }),
)

import { layawayNoOfSummaryReference } from '../summary-reference'

// Review round 6 (Codex, P1-c): only a number DOCUMENT_SERIES.layaway can
// write names a contract; anything else is a summary that proves nothing.
describe('layawayNoOfSummaryReference', () => {
  it.each(['LAY-000001', 'LAY-999999', 'LAY-1000000'])('reads %s as a layaway number', (no) => {
    expect(layawayNoOfSummaryReference(`LAYAWAY_SUMMARY:${no}`)).toBe(no)
  })

  it.each(['garbage', '', 'LAY-000000', 'LAY-0000001', 'LAY-00001', 'LAY-A-001'])(
    'refuses %p as a layaway number',
    (no) => {
      expect(layawayNoOfSummaryReference(`LAYAWAY_SUMMARY:${no}`)).toBeNull()
    },
  )
})

jest.mock('@/hooks/useRealtimeData',()=>({useRealtimeData:jest.fn()}))
import {screen} from '@testing-library/react'
import {renderWithIntl} from '@/test-utils/intl'
import {RunningBillsModal} from '../RunningBillsModal'

/**
 * Every target the cashier can touch in the modal of the running bills is at
 * least 44x44px on a phone and on a tablet.
 *
 * The root font of the application is 14px, so `min-h-11` is 38.5px and not
 * the 44px a finger needs: the size of the touch is written in pixels below
 * 1280px, the way the other screens of the POS do it.
 */
it('gives every target of the running bills modal a 44px hit area below xl', async () => {
  const scope = globalThis as unknown as { fetch: typeof fetch; CSS: typeof CSS }
  const originalFetch = scope.fetch
  const originalCss = scope.CSS
  scope.CSS = { ...originalCss, supports: () => false } as typeof CSS
  scope.fetch = jest.fn(async () => ({ ok: true, json: async () => ({
    data: [{ id: '1', orderNo: 'R1', orderType: 'delivery', splitMode: 'equal',
      splitSummary: { partCount: 3, unsettledPartCount: 2, protected: false },
      items: [], unsentQuantity: 0, total: '5.000' }],
    pagination: { total: 1 },
  }) })) as unknown as typeof fetch
  try {
    renderWithIntl(<RunningBillsModal currency="KWD" onSelect={jest.fn()} onClose={jest.fn()} />, { locale: 'en' })
    await screen.findByText('KWD 5.000')
    const targets = [
      ...screen.getAllByRole('button'),
      ...screen.getAllByRole('link'),
      ...screen.getAllByRole('textbox'),
    ]
    expect(targets.length).toBeGreaterThan(4)
    for (const target of targets) {
      expect(target).toHaveClass('max-xl:min-h-[44px]', 'max-xl:min-w-[44px]')
    }
  } finally {
    scope.fetch = originalFetch
    scope.CSS = originalCss
  }
})

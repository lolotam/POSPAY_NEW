/**
 * The receipt button of the restaurant flow (station 5.2, T055).
 *
 * The guest document carries one financial service row and the COPY marking
 * of the print pipeline; this suite pins the restaurant-side contract: a
 * fresh settlement prints the original, any later print is a copy, and an
 * offline register never reaches for the printer silently.
 */

import { fireEvent, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'

jest.mock('@/lib/print/saved-receipt', () => ({
  printSavedReceipt: jest.fn(async () => true),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}))

import { printSavedReceipt } from '@/lib/print/saved-receipt'
import { OrderReceipt } from '../OrderReceipt'

const printMock = printSavedReceipt as jest.MockedFunction<typeof printSavedReceipt>

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Cafe',
  businessType: 'restaurant',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { value: online, configurable: true })
}

function renderReceipt(saleId: string, fresh: boolean) {
  return renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <OrderReceipt saleId={saleId} fresh={fresh} />
    </CompanyContextProvider>,
  )
}

beforeEach(() => {
  printMock.mockClear()
  printMock.mockResolvedValue(true)
  setOnline(true)
})

afterEach(() => {
  setOnline(true)
})

test('a fresh settlement prints the original receipt with the service evidence (AC-037)', async () => {
  renderReceipt('sale-1', true)
  fireEvent.click(screen.getByRole('button', { name: /^print receipt$/i }))
  await screen.findByRole('button', { name: /print receipt copy/i })
  expect(printMock).toHaveBeenCalledTimes(1)
  expect(printMock).toHaveBeenCalledWith(expect.objectContaining({
    saleId: 'sale-1',
    copy: false,
    fallbackCurrency: 'KWD',
  }))
})

test('every later print of a settled bill is a copy (AC-037)', async () => {
  renderReceipt('sale-2', false)
  const copy = screen.getByRole('button', { name: /print receipt copy/i })
  fireEvent.click(copy)
  await screen.findByRole('button', { name: /print receipt copy/i })
  expect(printMock).toHaveBeenCalledWith(expect.objectContaining({
    saleId: 'sale-2',
    copy: true,
  }))
})

test('a failed print keeps the receipt available for another attempt', async () => {
  printMock.mockResolvedValueOnce(false)
  renderReceipt('sale-3', true)
  fireEvent.click(screen.getByRole('button', { name: /^print receipt$/i }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Failed to print receipt')
  expect(screen.getByRole('button', { name: /^print receipt$/i })).toBeVisible()
})

test('an offline register refuses the print instead of half-printing a receipt', async () => {
  setOnline(false)
  renderReceipt('sale-4', true)
  fireEvent.click(screen.getByRole('button', { name: /^print receipt$/i }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Failed to print receipt')
  expect(printMock).not.toHaveBeenCalled()
})

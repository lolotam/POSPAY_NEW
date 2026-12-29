// @vitest-environment jsdom

import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { api, operations } = vi.hoisted(() => ({
  api: {
    configuration: vi.fn(async () => ({ configured: true })),
    login: vi.fn(async () => ({ authenticated: true })),
    status: vi.fn(async () => ({ authenticated: true })),
    readBranch: vi.fn(async () => ({ id: 'branch', name: 'Main' })),
    logout: vi.fn(async () => ({ authenticated: false })),
  },
  operations: {
    confirm: vi.fn<(input: unknown) => Promise<unknown>>(),
  },
}))

vi.mock('@capacitor/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@capacitor/core')>()
  return {
    ...core,
    Capacitor: {
      ...core.Capacitor,
      getPlatform: () => 'android',
      isNativePlatform: () => true,
      isPluginAvailable: (name: string) => name === 'PosPayApi' || name === 'PosPayOperations',
    },
    registerPlugin(name: string) {
      if (name === 'PosPayApi') return api
      if (name === 'PosPayOperations') return operations
      return core.registerPlugin(name)
    },
  }
})

import { I18nProvider } from '../src/i18n'
import { SessionProvider } from '../src/session'
import { PaymentPanel } from '../src/features/pos/Payment'

const OPERATION = '37000000-0000-4000-8000-0000000000a1'
const SALE = '37000000-0000-4000-8000-0000000000b1'
const ITEM = '37000000-0000-4000-8000-000000000051'

function confirmation() {
  return {
    operationId: OPERATION,
    state: 'committed',
    revision: 1,
    generation: 1,
    resultRef: SALE,
    receipt: {
      saleId: SALE,
      receiptNo: 'DEMO-37000000',
      total: '1.500',
      payment: 'simulated',
      lines: [{ itemId: ITEM, name: 'Demo Water', quantity: 1, price: '1.500', subtotal: '1.500' }],
    },
    tenders: [{ method: 'cash', amount: '2.000', change: '0.500' }],
    cashKept: '1.500',
    change: '0.500',
    outputIntent: { kind: 'receipt', documentId: SALE, revision: 1, state: 'unclaimed', created: true },
    settledAttempt: null,
  }
}

function renderPanel(onCommitted: (receipt: unknown) => void) {
  return render(
    <I18nProvider>
      <SessionProvider>
        <PaymentPanel
          operation={{ operationId: OPERATION, state: 'reserved', attempt: null, evidence: null }}
          total="1.500"
          customerId={null}
          onChange={() => {}}
          onCommitted={onCommitted}
          onClosed={() => {}}
          onSessionEnded={() => {}}
          onError={() => {}}
          onNotice={() => {}}
        />
      </SessionProvider>
    </I18nProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US'])
})

describe('037-D payment surface cash change arithmetic', () => {
  it('collects cash gross 2.000 with change 0.500 against total 1.500 as net 1.500 and sends the change to confirmation', async () => {
    const user = userEvent.setup()
    operations.confirm.mockResolvedValueOnce(confirmation())
    const onCommitted = vi.fn()
    renderPanel(onCommitted)

    // The cash leg is added with the Add tender button and accepts the gross
    // handed over plus the change returned.
    await user.click(await screen.findByRole('button', { name: 'Add tender' }))
    await user.type(screen.getByLabelText('Cash tendered (gross)'), '2.000')
    await user.type(screen.getByLabelText('Change'), '0.500')

    // Net collection is 1.500, not the 2.000 gross: collected after change and
    // the cash kept in the drawer both read 1.500 and the total is fully met.
    const collected = screen.getByText('Collected (after change)').closest('.pos-total-row') as HTMLElement
    expect(collected).toHaveTextContent('KWD 1.500')
    expect(screen.queryByText('Remaining')).toBeNull()
    const changeRow = screen.getByText('Cash kept in the drawer').closest('.pos-total-row') as HTMLElement
    expect(changeRow).toHaveTextContent('KWD 1.500')
    const confirm = screen.getByRole('button', { name: 'Confirm payment' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(false)

    await user.click(confirm)
    await waitFor(() => expect(operations.confirm).toHaveBeenCalledWith({
      version: 1,
      operationId: OPERATION,
      tenders: [{ method: 'cash', amount: '2.000', change: '0.500' }],
    }))
    await waitFor(() => expect(onCommitted).toHaveBeenCalledWith(expect.objectContaining({
      total: '1.500', saleId: SALE,
    })))
  })

  it('keeps Confirm payment disabled while the gross is taken as the collection (no change entered)', async () => {
    const user = userEvent.setup()
    renderPanel(vi.fn())

    await user.click(await screen.findByRole('button', { name: 'Add tender' }))
    await user.type(screen.getByLabelText('Cash tendered (gross)'), '2.000')

    // 2.000 gross without change is not 1.500: the remaining 1.500 - 2.000 is
    // clamped to zero but the legs do not balance and confirmation stays closed.
    const confirm = screen.getByRole('button', { name: 'Confirm payment' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    expect(operations.confirm).not.toHaveBeenCalled()
  })
})

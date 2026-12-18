/** @jest-environment node */
import { GLAccountInvalidError } from '@/lib/accounting/gl'
import { depositRouteError } from '@/lib/appointments/deposits/route-error'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({}))

it('answers a refusal of the business with a conflict and a fault of the accounts with an unprocessable answer (P2-9)', async () => {
  const conflict = depositRouteError(new Error('DEPOSIT_CHANGED'))
  expect(conflict.status).toBe(409)
  expect(await conflict.json()).toEqual({ code: 'DEPOSIT_CHANGED' })

  const checkout = depositRouteError(new Error('DEPOSIT_CHECKOUT_CHANGED'))
  expect(checkout.status).toBe(409)

  for (const code of ['DEPOSIT_GL_ACCOUNTS_MISSING', 'DEPOSIT_GL_ACCOUNTS_INVALID']) {
    const unprocessable = depositRouteError(new Error(code))
    expect(unprocessable.status).toBe(422)
    expect(await unprocessable.json()).toEqual({ code })
  }

  // The refusal of the writer of the ledger is a fault of the accounts of the
  // company: the staff has to fix them, and the screen stays usable.
  const invalid = depositRouteError(new GLAccountInvalidError('The account is not active.'))
  expect(invalid.status).toBe(422)
  expect(await invalid.json()).toEqual({ code: 'DEPOSIT_GL_ACCOUNTS_INVALID' })

  // A refusal that is wrapped keeps its code.
  const wrapped = depositRouteError(new Error('outer', { cause: new Error('DEPOSIT_CHANGED') }))
  expect(wrapped.status).toBe(409)

  // A fault of the server stays a fault of the server.
  expect(depositRouteError(new Error('boom')).status).toBe(503)
})

/** @jest-environment node */
import { GLAccountInvalidError } from '@/lib/accounting/gl'
import { depositRouteError, depositRouteRefusal } from '@/lib/appointments/deposits/route-error'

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

it('answers the refusal of the database that promises the money twice with a conflict', async () => {
  // The guard of the deposit raises its refusal at the COMMIT of the
  // transaction: the deferred trigger of the parent projection compares the
  // row of the deposit with the facts of the deposit.
  const guard = depositRouteError(Object.assign(
    new Error('SERVICE_DEPOSIT_EVENT_BALANCE_MISMATCH'), { code: 'P4012' }))
  expect(guard.status).toBe(409)
  expect(await guard.json()).toEqual({ code: 'DEPOSIT_CHANGED' })

  // The constraint of the row of the deposit raises it when the row is
  // written: the money of the customer may not be promised twice.
  const cap = depositRouteError(Object.assign(
    new Error('new row for relation "service_deposits" violates check constraint "service_deposits_liability_cap"'),
    { code: '23514', constraint: 'service_deposits_liability_cap' }))
  expect(cap.status).toBe(409)
  expect(await cap.json()).toEqual({ code: 'DEPOSIT_CHANGED' })

  const totals = depositRouteError(Object.assign(
    new Error('new row for relation "service_deposits" violates check constraint "service_deposits_totals"'),
    { code: '23514', constraint: 'service_deposits_totals' }))
  expect(totals.status).toBe(409)

  // The refusal of the database that is wrapped keeps its answer.
  const wrapped = depositRouteError(new Error('outer', { cause: Object.assign(
    new Error('violates check constraint "service_deposits_liability_cap"'),
    { code: '23514', constraint: 'service_deposits_liability_cap' }) }))
  expect(wrapped.status).toBe(409)
  expect(await wrapped.json()).toEqual({ code: 'DEPOSIT_CHANGED' })

  // A check of another table is not a conflict of the deposit: it stays a
  // fault of the server.
  const other = depositRouteError(Object.assign(
    new Error('violates check constraint "some_other_constraint"'),
    { code: '23514', constraint: 'some_other_constraint' }))
  expect(other.status).toBe(503)
})

it('answers a refusal of the deposit of a sale with a conflict or an unprocessable answer (finding 7)', async () => {
  // The world moved under the write: the caller reloads the deposit and
  // decides again.
  for (const code of ['DEPOSIT_CHANGED', 'DEPOSIT_CHECKOUT_CHANGED', 'DEPOSIT_CHECKOUT_BALANCE',
    'DEPOSIT_EXCESS_METHOD']) {
    const conflict = depositRouteError(new Error(code))
    expect(conflict.status).toBe(409)
    expect(await conflict.json()).toEqual({ code })
  }
  // The accounts of the company, the input of the caller or the policy of the
  // owner: the caller has to fix it, the screen stays usable.
  for (const code of ['DEPOSIT_GL_ACCOUNTS_MISSING', 'DEPOSIT_GL_ACCOUNTS_INVALID', 'DEPOSIT_INVALID_AMOUNT',
    'DEPOSIT_CREDIT_UNAVAILABLE', 'DEPOSIT_EXCESS_REQUIRED']) {
    const unprocessable = depositRouteError(new Error(code))
    expect(unprocessable.status).toBe(422)
    expect(await unprocessable.json()).toEqual({ code })
  }
  // The refusal of the database (P4012 and 23514) is a conflict, and the
  // refusal of the policy of the credit (P4017) is unprocessable.
  expect(depositRouteError(Object.assign(new Error('mismatch'), { code: 'P4012' })).status).toBe(409)
  expect(depositRouteError(Object.assign(new Error('mismatch'), { code: '23514',
    constraint: 'service_deposits_liability_cap' })).status).toBe(409)
  expect(depositRouteError(Object.assign(new Error('policy'), { code: 'P4017' })).status).toBe(422)
})

it('leaves a failure that is not a refusal of the deposit to the route (finding 7)', () => {
  // A fault of the server stays a fault of the server: the route answers it
  // the way it always did.
  expect(depositRouteRefusal(new Error('boom'))).toBeNull()
  expect(depositRouteRefusal(Object.assign(new Error('other'), { code: '23514',
    constraint: 'some_other_constraint' }))).toBeNull()
  // The refusals of the deposit are mapped.
  expect(depositRouteRefusal(new Error('DEPOSIT_GL_ACCOUNTS_MISSING'))?.status).toBe(422)
  expect(depositRouteRefusal(Object.assign(new Error('mismatch'), { code: 'P4012' }))?.status).toBe(409)
})

it('answers the refusal of the database that forbids the store credit with an unprocessable answer', async () => {
  // The store credit of the customer is a choice of the staff for the money of
  // a RETURNED deposit only. The application refuses it with
  // DEPOSIT_CREDIT_UNAVAILABLE and the database refuses the same rule (P4017)
  // when the money of the customer moves.
  const credit = depositRouteError(Object.assign(
    new Error('SERVICE_DEPOSIT_REFUND_INSTRUCTION_POLICY_INVALID'), { code: 'P4017' }))
  expect(credit.status).toBe(422)
  expect(await credit.json()).toEqual({ code: 'DEPOSIT_CREDIT_UNAVAILABLE' })

  // A refusal that is wrapped keeps its answer.
  const wrapped = depositRouteError(new Error('outer', { cause: Object.assign(
    new Error('SERVICE_DEPOSIT_REFUND_INSTRUCTION_POLICY_INVALID'), { code: 'P4017' }) }))
  expect(wrapped.status).toBe(422)
  expect(await wrapped.json()).toEqual({ code: 'DEPOSIT_CREDIT_UNAVAILABLE' })
})

it('answers the conflict of the open instructions of a deposit with a conflict (finding B)', async () => {
  // The unique index of the open instructions of a deposit allows only ONE
  // instruction per deposit: a write that meets an open instruction is a
  // conflict of the world (the money of the customer is already claimed by
  // it), never a fault of the server.
  const conflict = depositRouteError(Object.assign(
    new Error('duplicate key value violates unique constraint "service_deposit_refund_open_key"'),
    { code: '23505', constraint: 'service_deposit_refund_open_key' }))
  expect(conflict.status).toBe(409)
  expect(await conflict.json()).toEqual({ code: 'DEPOSIT_REFUND_CHANGED' })

  // The refusal that is wrapped keeps its answer.
  const wrapped = depositRouteError(new Error('outer', { cause: Object.assign(
    new Error('duplicate key value violates unique constraint "service_deposit_refund_open_key"'),
    { code: '23505', constraint: 'service_deposit_refund_open_key' }) }))
  expect(wrapped.status).toBe(409)
  expect(await wrapped.json()).toEqual({ code: 'DEPOSIT_REFUND_CHANGED' })

  // The route of a sale that writes more than the deposit maps it too: the
  // sale of a deposit that meets an open instruction is a conflict as well.
  expect(depositRouteRefusal(Object.assign(
    new Error('duplicate key value violates unique constraint "service_deposit_refund_open_key"'),
    { code: '23505', constraint: 'service_deposit_refund_open_key' }))?.status).toBe(409)

  // The code of the application answers the same way.
  expect(depositRouteError(new Error('DEPOSIT_REFUND_CHANGED')).status).toBe(409)

  // Another unique index is not a conflict of the deposit: it stays a fault of
  // the server.
  expect(depositRouteError(Object.assign(new Error('duplicate key'),
    { code: '23505', constraint: 'some_other_index' })).status).toBe(503)
})

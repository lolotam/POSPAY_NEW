import {
  activateDisplay, displayBranch, displayDevice, guestQuery, pickup, reassignDisplay,
  registerDisplay, updateDisplayPolicy, validationRefusal,
} from '../customer-display'
import { guestBoard, guestRefusal, staffRefusal } from '@/lib/restaurant/customer-display/contracts'

const branchId = '87e09950-d4ec-43e1-89ae-c24ac54309f1'
const policy = { branchId, enabled: true, orderTypes: ['delivery', 'dine_in'], expectedRevision: 0 }
const command = { expectedPreparationRevision: '3', paymentChecked: true }
const device = { branchId, expectedDeviceRevision: 1 }

it('canonicalizes only valid selections and revisions', () => {
  expect(updateDisplayPolicy.parse(policy).orderTypes).toEqual(['dine_in', 'delivery'])
  expect(updateDisplayPolicy.safeParse({ ...policy, enabled: false, orderTypes: [] }).success).toBe(true)
  for (const orderTypes of [[], null, 'delivery', ['delivery', 'delivery'], ['other'], [1]]) {
    expect(validationRefusal(updateDisplayPolicy.safeParse({ ...policy, orderTypes }))).toEqual({
      status: 400, error: 'CUSTOMER_DISPLAY_INVALID_TYPES', code: 'CUSTOMER_DISPLAY_INVALID_TYPES',
    })
  }
  for (const expectedRevision of [-1, 0.5, '0', Number.MAX_SAFE_INTEGER + 1]) {
    expect(updateDisplayPolicy.safeParse({ ...policy, expectedRevision }).success).toBe(false)
  }
  expect(validationRefusal(displayBranch.safeParse({}))?.code).toBe('CUSTOMER_DISPLAY_BRANCH_REQUIRED')
  expect(displayDevice.safeParse({ ...device, expectedDeviceRevision: 0 }).success).toBe(false)
  expect(reassignDisplay.safeParse({ ...device, targetBranchId: branchId }).success).toBe(false)
  expect(registerDisplay.parse({ branchId, label: ' Lobby ', expectedPolicyRevision: 1 }).label).toBe('Lobby')
})

it('rejects scope, actor, coverage and financial injection', () => {
  for (const key of ['actor', 'handedBy', 'tenantId', 'branchId', 'coverage', 'quantity', 'amount']) {
    expect(validationRefusal(pickup.safeParse({ ...command, [key]: branchId }))?.code)
      .toBe('CUSTOMER_DISPLAY_INVALID_REQUEST')
  }
  expect(pickup.parse(command)).toEqual(command)
  for (const paymentChecked of [undefined, false, 1, 'true']) {
    expect(validationRefusal(pickup.safeParse({ ...command, paymentChecked }))?.code)
      .toBe('CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED')
  }
  expect(updateDisplayPolicy.safeParse({ ...policy, tenantId: branchId }).success).toBe(false)
  expect(activateDisplay.safeParse({ pairing: 'a'.repeat(43), branchId }).success).toBe(false)
  expect(guestQuery.safeParse({ tenantId: branchId }).success).toBe(false)
  expect(guestQuery.safeParse({ branchId }).success).toBe(false)
})

it('separates the public allow-list and neutral refusals from staff errors', () => {
  const board = { ready: ['RO-000001'], preparing: [], announcements: [], cursor: 'a'.repeat(43) }
  expect(guestBoard.parse(board)).toEqual(board)
  for (const extra of [{ id: branchId }, { ready: [branchId] }, { preparing: board.ready },
    { announcements: ['RO-000002'] }, { cursor: branchId }]) {
    expect(guestBoard.safeParse({ ...board, ...extra }).success).toBe(false)
  }
  const denied = { status: 401, code: 'CUSTOMER_DISPLAY_UNAUTHORIZED', error: 'CUSTOMER_DISPLAY_UNAUTHORIZED' }
  expect(guestRefusal.parse(denied)).toEqual(denied)
  expect(guestRefusal.safeParse({ ...denied, error: branchId }).success).toBe(false)
  const stale = { status: 409, code: 'CUSTOMER_DISPLAY_NOT_READY', error: 'CUSTOMER_DISPLAY_NOT_READY' }
  expect(staffRefusal.parse(stale)).toEqual(stale)
  expect(guestRefusal.safeParse(stale).success).toBe(false)
  expect(staffRefusal.safeParse({ ...stale, status: 403 }).success).toBe(false)
})

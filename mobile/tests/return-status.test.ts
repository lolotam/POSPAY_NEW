// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest'

const { operations } = vi.hoisted(() => ({
  operations: {
    status: vi.fn<(input: unknown) => Promise<unknown>>(),
    returnStatus: vi.fn<(input: unknown) => Promise<unknown>>(),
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
      isPluginAvailable: (name: string) => name === 'PosPayOperations',
    },
    registerPlugin(name: string) {
      if (name === 'PosPayOperations') return operations
      return core.registerPlugin(name)
    },
  }
})

import { operationsBridge, parseOperationStatus } from '../src/api/operations'
import { returnsBridge } from '../src/api/returns'

const OPERATION = '37000000-0000-4000-8000-0000000000a1'
const WORK_REF = '37000000-0000-4000-8000-0000000000f1'
const RESULT_REF = '37000000-0000-4000-8000-0000000000b1'
const UPDATED_AT = '2026-12-28T10:00:00.000Z'

/** The status view the native bridge hands the page after it validated the server answer. */
function statusView(kind: string, overrides: Record<string, unknown> = {}) {
  return {
    operationId: OPERATION,
    kind,
    workRef: WORK_REF,
    revision: 2,
    generation: 1,
    state: 'committed',
    resultRef: RESULT_REF,
    updatedAt: UPDATED_AT,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('037-D operation status view kind contract', () => {
  it('parses the shared status view only for the kind the endpoint serves', () => {
    expect(parseOperationStatus(statusView('return'), 'return')).toEqual(statusView('return'))
    expect(parseOperationStatus(statusView('sale'), 'sale')).toEqual(statusView('sale'))
    expect(parseOperationStatus(statusView('sale'), 'return')).toBeUndefined()
    expect(parseOperationStatus(statusView('return'), 'sale')).toBeUndefined()
    expect(parseOperationStatus(statusView('other'), 'return')).toBeUndefined()
    expect(parseOperationStatus({ ...statusView('return'), updatedAt: undefined }, 'return')).toBeUndefined()
  })

  it('accepts a committed return view on the return status bridge and refuses a sale view', async () => {
    operations.returnStatus.mockResolvedValueOnce(statusView('return'))
    await expect(returnsBridge.status(OPERATION)).resolves.toEqual({
      ok: true,
      value: statusView('return'),
    })
    expect(operations.returnStatus).toHaveBeenCalledWith({ version: 1, operationId: OPERATION })

    operations.returnStatus.mockResolvedValueOnce(statusView('sale'))
    await expect(returnsBridge.status(OPERATION)).resolves.toEqual({ ok: false, failure: 'invalid-response' })
  })

  it('accepts a sale view on the sale status bridge and refuses a return view', async () => {
    operations.status.mockResolvedValueOnce(statusView('sale'))
    await expect(operationsBridge.status(OPERATION)).resolves.toEqual({
      ok: true,
      value: statusView('sale'),
    })
    expect(operations.status).toHaveBeenCalledWith({ version: 1, operationId: OPERATION })

    operations.status.mockResolvedValueOnce(statusView('return'))
    await expect(operationsBridge.status(OPERATION)).resolves.toEqual({ ok: false, failure: 'invalid-response' })
  })
})

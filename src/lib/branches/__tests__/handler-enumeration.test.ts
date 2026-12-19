/** @jest-environment node */
import fs from 'node:fs'
import path from 'node:path'
import { DELEGATED_ROUTE_FACTORIES } from '@/lib/api/delegated-route-factories'
import {
  delegatedFactorySource,
  exportedHandlers,
  stripComments,
} from '@/lib/branches/handler-enumeration'

const REPO_ROOT = path.resolve(__dirname, '../../../..')

describe('the delegated route factories', () => {
  it('names exactly the factories that build a route handler in a library', () => {
    expect([...DELEGATED_ROUTE_FACTORIES]).toEqual([
      'depositExceptionRoute',
      'depositLinkRoute',
      'refundMutationRoute',
    ])
  })
})

describe('the enumeration of a call-shaped export', () => {
  it('keeps the body of an inline handler instead of calling it a factory', () => {
    // A call that is not a delegated factory keeps the handler in the route
    // file: the wrapper only opens the transaction of the session around it,
    // so the body is read from the route and not from a library.
    const source = stripComments(
      [
        'export const GET = withAuthTenant(async () => {',
        '  const rows = await readRows()',
        '  return NextResponse.json(rows)',
        '})',
      ].join('\n')
    )

    const handlers = exportedHandlers(source)

    expect(handlers).toHaveLength(1)
    const [handler] = handlers
    expect(handler.method).toBe('GET')
    expect(handler.factory).toBeUndefined()
    expect(handler.body.length).toBeGreaterThan(0)
    expect(handler.body).toContain('await readRows()')
  })

  it('resolves a listed factory as a delegated handler without a body', () => {
    const source = stripComments('export const POST = depositExceptionRoute(true)')

    const handlers = exportedHandlers(source)

    expect(handlers).toHaveLength(1)
    const [handler] = handlers
    expect(handler.method).toBe('POST')
    expect(handler.factory).toBe('depositExceptionRoute')
    expect(handler.body).toBe('')
  })

  it('resolves the factory of a real route through its import', () => {
    const relPath = 'src/app/api/service-appointments/[id]/deposit/adjust/route.ts'
    const source = stripComments(fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8'))

    const [handler] = exportedHandlers(source)
    const factory = handler.factory
    expect(factory).toBe('depositExceptionRoute')
    if (!factory) throw new Error('the route is not a delegated factory')

    const factorySource = delegatedFactorySource(REPO_ROOT, relPath, source, factory)
    expect(factorySource).not.toBeNull()
    expect(factorySource).toContain('export function depositExceptionRoute')
  })
})

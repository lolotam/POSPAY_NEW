/**
 * Station 2.7 — the hydration of the formatting layer.
 *
 * The screen of the server and the screen of the client have to read the
 * same value. The values of an instant, of a civil date and of a relative
 * time may not depend on the zone of the host: the same rendering is read
 * in UTC and in Asia/Kuwait, and the hydration never differs.
 */
import { act } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { IntlTestProvider } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'
import { useFormatting } from '@/hooks/useFormatting'

/** The clock of the screen: the relative times are measured from it. */
const CLOCK = new Date('2026-01-02T09:00:00Z')

const COMPANY: CompanyContext = {
  tenantId: 'tenant-a',
  tenantSlug: 'tenant-a',
  tenantName: 'Tenant A',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  timezone: 'Asia/Kuwait',
}

/** The screen of the company: the values a reader of the screen sees. */
function Screen() {
  const formatting = useFormatting()

  return (
    <div>
      <span data-testid="relative">{formatting.formatRelativeTime('2026-01-02T08:57:00Z')}</span>
      <span data-testid="local">{formatting.formatRelativeTime('2026-01-02T08:57:00')}</span>
      <span data-testid="instant">{formatting.formatDateTime('2026-01-01T21:05:00Z')}</span>
      <span data-testid="date">{formatting.formatCivilDate('2026-01-02')}</span>
    </div>
  )
}

function tree() {
  return (
    <IntlTestProvider locale="en">
      <CompanyContextProvider value={COMPANY}>
        <FormattingClockProvider referenceTime={CLOCK}>
          <Screen />
        </FormattingClockProvider>
      </CompanyContextProvider>
    </IntlTestProvider>
  )
}

/** The screen of the server, read under one zone of the host. */
function serverHtml(timeZone: string): string {
  const previous = process.env.TZ
  process.env.TZ = timeZone
  try {
    return renderToString(tree())
  } finally {
    process.env.TZ = previous
  }
}

/**
 * The answer of the formatting layer in another process, under one zone of
 * the host. The probe is the production module itself.
 */
function probeIn(timeZone: string): Record<string, unknown> {
  const root = process.cwd()
  const cli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  const probe = path.join(root, 'src', 'i18n', '__fixtures__', 'hydration-probe.ts')

  const output = execFileSync(process.execPath, [cli, probe], {
    env: { ...process.env, TZ: timeZone },
    encoding: 'utf8',
    cwd: root,
  })

  return JSON.parse(output.trim().split(/\r?\n/).pop() ?? '{}') as Record<string, unknown>
}

describe('the hydration of the formatting layer', () => {
  it('reads the same screen under UTC and under Asia/Kuwait', () => {
    const utc = serverHtml('UTC')
    const kuwait = serverHtml('Asia/Kuwait')

    expect(kuwait).toBe(utc)
    expect(utc).toContain('3 minutes ago')
    expect(utc).toContain('02/01/2026 00:05')
  })

  it('refuses a moment without a zone in every zone of the host', () => {
    expect(serverHtml('UTC')).toContain('>-<')
    expect(serverHtml('Asia/Kuwait')).toContain('>-<')
  })

  it('hydrates the screen of the server without a difference', async () => {
    const container = document.createElement('div')
    container.innerHTML = serverHtml('Asia/Kuwait')
    document.body.appendChild(container)

    const errors: string[] = []
    const spy = jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map((argument) => String(argument)).join(' '))
    })

    await act(async () => {
      hydrateRoot(container, tree())
    })
    spy.mockRestore()

    expect(errors).toEqual([])
    expect(container.textContent).toContain('3 minutes ago')
    expect(container.textContent).toContain('02/01/2026 00:05')
  })

  it('reads the same values in two processes with two zones of the host', () => {
    const utc = probeIn('UTC')
    const kuwait = probeIn('Asia/Kuwait')

    expect(utc.relative).toBe('3 minutes ago')
    expect(kuwait.relative).toBe(utc.relative)
    expect(kuwait.local).toBe(utc.local)
    expect(kuwait.instant).toBe(utc.instant)
    expect(kuwait.date).toBe(utc.date)
    expect(kuwait.local).toBe('-')
  })
})

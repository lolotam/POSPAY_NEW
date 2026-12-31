import { act, cleanup, render, screen, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import ar from '../../../../messages/ar/serviceAppointments.json'
import en from '../../../../messages/en/serviceAppointments.json'
import { DepositCollection } from '../DepositCollection'
import { DepositLink } from '../DepositLink'

const start = Date.parse('2026-12-30T09:00:00Z')
const deadline = 1000
const originalFetch = global.fetch
const allowedRead = /^GET \/api\/service-appointments\/(one|two)\/deposit(\/payment-link)?$/
const readLimit = 12

function attempt(id: string, lifetime = deadline) {
  return { id, url: `https://example.invalid/${id}`, phone: '+96512345678',
    expiresAt: new Date(start + lifetime).toISOString() }
}

type Snapshot = {
  state: 'link_pending' | 'awaiting' | 'held'
  version: number
  attempt: (Omit<ReturnType<typeof attempt>, 'url'> & { url: string | null }) | null
  reviewRequired?: boolean
}

const active: Snapshot = { state: 'link_pending', version: 1, attempt: attempt('first') }
const awaiting: Snapshot = { state: 'awaiting', version: 2, attempt: null }
const unswept: Snapshot = { ...active, attempt: null }

function delay() {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release: () => act(async () => { release() }) }
}

async function advance(ms: number) {
  await act(async () => { jest.advanceTimersByTime(ms) })
}

describe.each(['en', 'ar'] as const)('deposit link deadline (%s)', locale => {
  const messages = { serviceAppointments: locale === 'ar' ? ar : en }
  const { deposit, depositLink: link } = messages.serviceAppointments
  let current: Snapshot
  let waitForLink: Promise<void> | undefined
  let reads: string[]

  beforeEach(() => {
    jest.useFakeTimers({ now: start, doNotFake: ['performance'] })
    current = active
    waitForLink = undefined
    reads = []
    global.fetch = async (input, init) => {
      const path = String(input)
      const read = `${init?.method ?? 'GET'} ${path}`
      reads.push(read)
      if (reads.length > readLimit || !allowedRead.test(read)) {
        throw new Error('Unexpected deposit read or write')
      }
      // A late response carries the snapshot from request time, not the current fixture.
      const snapshot = current
      const { state, version } = snapshot
      const isLink = path.endsWith('/payment-link')
      if (isLink) await waitForLink
      const body = isLink ? { ...snapshot, providers: ['tap'] } : {
        appointmentVersion: 1, branchId: 'east', currency: 'KWD', quotedTotal: '10.000',
        canAgree: false, methods: [], openings: [], salonMobile: null,
        deposit: { state, version, agreedAmount: '2.000', remaining: state === 'held' ? '2.000' : '0.000' },
      }
      return { ok: true, status: 200, json: async () => body } as Response
    }
  })

  afterEach(() => {
    cleanup()
    global.fetch = originalFetch
    jest.useRealTimers()
    expect(reads.length).toBeLessThanOrEqual(readLimit)
    for (const read of reads) expect(read).toMatch(allowedRead)
  })

  function card(refresh = 1, appointmentId = 'one') {
    return <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <div dir={locale === 'ar' ? 'rtl' : 'ltr'}>
        <DepositCollection appointmentId={appointmentId} refresh={refresh} />
      </div>
    </NextIntlClientProvider>
  }

  async function mount() {
    const ui = render(card())
    await act(async () => {})
    return async (refresh: number, id = 'one') => {
      await act(async () => { ui.rerender(card(refresh, id)) })
    }
  }

  function expectActive(id = 'first') {
    expect(screen.getByText(deposit.pending)).toBeVisible()
    for (const name of [link.sms, link.email, link.cancel]) expect(screen.getByRole('button', { name })).toBeEnabled()
    expect(screen.getByRole('link', { name: link.whatsapp })).toHaveAttribute('href',
      `https://wa.me/96512345678?text=${encodeURIComponent(attempt(id).url)}`)
    expect(screen.queryByRole('button', { name: link.create })).toBeNull()
  }

  function expectNoSharing() {
    for (const name of [link.sms, link.email, link.cancel]) expect(screen.queryByRole('button', { name })).toBeNull()
    expect(screen.queryByRole('link', { name: link.whatsapp })).toBeNull()
    expect(screen.queryByText(link.preparing)).toBeNull()
    expect(screen.queryByText(deposit.pending)).toBeNull()
  }

  function expectReplaceable() {
    expect(screen.getByRole('button', { name: link.create })).toBeEnabled()
    expectNoSharing()
    expect(screen.queryByText(deposit.collected)).toBeNull()
  }

  it.each([unswept, awaiting])('retires pending at expiry with $state v$version and no attempt', async next => {
    const refresh = await mount()
    await advance(deadline - 1)
    expectActive()
    current = next
    await advance(1)
    expectReplaceable()
    await refresh(2)
    await advance(10_000)
    expectReplaceable()
  })

  it('stops sharing and showing pending before the expiry read returns', async () => {
    await mount()
    expectActive()
    const gate = delay()
    waitForLink = gate.promise
    current = unswept
    await advance(deadline)
    expectNoSharing()
    await gate.release()
    expectReplaceable()
  })

  it('never exposes a stale first response delivered after its deadline', async () => {
    const gate = delay()
    waitForLink = gate.promise
    await mount()
    expect(reads).toContain('GET /api/service-appointments/one/deposit/payment-link')
    await advance(deadline + 1)
    current = unswept
    await gate.release()
    expectNoSharing()
    await advance(1)
    expectReplaceable()
  })

  it('does not reinstate an expired attempt on a later refresh', async () => {
    const refresh = await mount()
    expectActive()
    current = unswept
    await advance(deadline)
    current = { ...active, version: 2, attempt: attempt('older', deadline - 100) }
    await refresh(2)
    expectNoSharing()
    await advance(10_000)
    expectReplaceable()
  })

  it('keeps a replacement when the expiry read returns the original attempt last', async () => {
    const refresh = await mount()
    expectActive()
    const gate = delay()
    waitForLink = gate.promise
    await advance(deadline)
    waitForLink = undefined
    current = { ...active, version: 3, attempt: attempt('replacement', 30_000) }
    await refresh(2)
    expectActive('replacement')
    await gate.release()
    await advance(10_000)
    expectActive('replacement')
  })

  it('keeps a valid replacement when a previous link read finishes last', async () => {
    const gate = delay()
    waitForLink = gate.promise
    const refresh = await mount()
    expect(reads).toContain('GET /api/service-appointments/one/deposit/payment-link')
    await advance(deadline)
    waitForLink = undefined
    current = { ...active, version: 3, attempt: attempt('replacement', 30_000) }
    await refresh(2)
    expectActive('replacement')
    await gate.release()
    await advance(1000)
    expectActive('replacement')
  })

  it('keeps a different live attempt with the same deadline after switching appointments', async () => {
    const refresh = await mount()
    expectActive()
    const gate = delay()
    waitForLink = gate.promise
    current = { ...active, attempt: attempt('second') }
    await refresh(1, 'two')
    expectNoSharing()
    await gate.release()
    expectActive('second')
    current = awaiting
    await advance(deadline)
    expectReplaceable()
  })

  describe('same appointment version skew', () => {
    const first = attempt('first')
    const replacement = attempt('replacement', deadline + 86_400_000)
    const next = { ...active, version: 3, attempt: replacement }
    let waitForParent: Promise<void> | undefined
    let parentBound: string | undefined
    let requested: string[]
    let delivered: string[]

    beforeEach(() => {
      waitForParent = undefined
      parentBound = undefined
      requested = []
      delivered = []
      global.fetch = async (input, init) => {
        const path = '/api/service-appointments/one/deposit'
        const isLink = input === `${path}/payment-link`
        const read = `${init?.method ?? 'GET'} ${input}`
        reads.push(read)
        if ((!isLink && input !== path) || init?.body != null || !allowedRead.test(read) || reads.length > readLimit) {
          reads.push('Unexpected request')
          throw new Error('Expected only inert deposit GETs for appointment one')
        }
        const { state, version, attempt } = current
        const live = attempt && Date.parse(attempt.expiresAt) > Date.now() ? attempt : null
        const body = isLink ? { state, version, attempt: live, providers: ['tap'], reviewRequired: false, creationUnknown: false } : {
          appointmentVersion: 1, branchId: 'east', currency: 'KWD', quotedTotal: null,
          canAgree: false, methods: [], openings: [], salonMobile: null,
          deposit: { state, version, agreedAmount: '2.000', remaining: state === 'held' ? '2.000' : '0.000',
            ...(state === 'link_pending' && { pendingLinkExpiresAt: parentBound ?? live?.expiresAt ?? null }) },
        }
        const label = `${isLink ? 'child' : 'parent'} v${version}`
        requested.push(label)
        await (isLink ? waitForLink : waitForParent)
        return { ok: true, status: 200, json: async () => {
          delivered.push(label)
          return body
        } } as Response
      }
    })

    function visibleLink() {
      const pending = screen.queryByText(deposit.pending)
      if (pending) expect(pending).toBeVisible()
      const buttons = [link.sms, link.email, link.cancel, link.create].filter(name => {
        const control = screen.queryByRole('button', { name })
        if (control) expect(control).toBeEnabled()
        return !!control
      })
      return { pending: !!pending, buttons,
        href: screen.queryByRole('link', { name: link.whatsapp })?.getAttribute('href') ?? null }
    }

    it.each([1, 2])('keeps the expiry replacement while the v%i parent stalls and after it arrives late', async version => {
      current = { ...active, version }
      const refresh = await mount()
      await advance(deadline - 1)
      expectActive()
      const stale = delay()
      waitForParent = stale.promise
      requested = []
      delivered = []
      await refresh(2)
      expect(requested).toContain(`parent v${version}`)
      current = { ...next, version: version + 2 }
      await advance(1)
      expect(delivered).toContain(`child v${version + 2}`)
      expect(delivered).not.toContain(`parent v${version}`)
      const stalled = visibleLink()
      await stale.release()
      expect(delivered).toContain(`parent v${version}`)
      const late = visibleLink()
      await refresh(3)
      expect(delivered).toContain(`parent v${version + 2}`)
      expectActive(replacement.id)
      const live = { pending: true, buttons: [link.sms, link.email, link.cancel],
        href: `https://wa.me/96512345678?text=${encodeURIComponent(replacement.url)}` }
      expect({ stalled, late }).toEqual({ stalled: live, late: live })
    })

    it('shows v3 at expiry without a parent refresh and retires it at its own deadline', async () => {
      await mount()
      expectActive()
      current = next
      await advance(deadline)
      expect(delivered).toContain('child v3')
      expectActive(replacement.id)
      await advance(86_400_000 - 1)
      expectActive(replacement.id)
      await advance(1)
      expectReplaceable()
    })

    it('keeps the ready v3 link when a still-live v1 child arrives after the parent caught up', async () => {
      const stale = delay()
      waitForLink = stale.promise
      const refresh = await mount()
      expect(requested).toContain('child v1')
      expect(delivered).not.toContain('child v1')
      // Cancellation and reissue can finish while the original GET is still in flight.
      current = { ...next, attempt: attempt(replacement.id, 86_400_000) }
      waitForLink = undefined
      await refresh(2)
      expect(delivered).toContain('parent v3')
      expectActive(replacement.id)
      await stale.release()
      expect(delivered).toContain('child v1')
      expectActive(replacement.id)
      await advance(deadline)
      expectActive(replacement.id)
    })

    it('respects the earlier parent bound even when the child returns a longer deadline for the same v3', async () => {
      current = next
      parentBound = first.expiresAt
      await mount()
      await advance(deadline - 1)
      expectActive(replacement.id)
      await advance(1)
      expectNoSharing()
    })

    it.each(['held', 'awaiting'] as const)('does not revive a delayed v3 replacement after v4 becomes %s', async state => {
      const refresh = await mount()
      expectActive()
      const stale = delay()
      waitForLink = stale.promise
      current = next
      await advance(deadline)
      expect(requested).toContain('child v3')
      expect(delivered).not.toContain('child v3')
      current = { ...awaiting, version: 4, state }
      waitForLink = undefined
      await refresh(2)
      expect(delivered).toContain('parent v4')
      expectNoSharing()
      await stale.release()
      expect(delivered).toContain('child v3')
      expectNoSharing()
      if (state === 'held') {
        expect(screen.getByText(deposit.collected)).toBeVisible()
        expect(screen.queryByRole('button', { name: link.create })).toBeNull()
      } else expectReplaceable()
    })
  })

  describe.each(['viewer', 'collector'] as const)('mounted appointment switch (%s)', role => {
    const first = attempt('first')
    const second = attempt('second', 3000)
    const previous = [
      { boundary: 'retired', prior: null },
      { boundary: 'shorter', prior: first },
    ]

    async function switchAppointment(prior: typeof first | null, version: number) {
      const parent = delay()
      const child = delay()
      global.fetch = async (input, init) => {
        const path = String(input)
        const read = `${init?.method ?? 'GET'} ${path}`
        reads.push(read)
        if (!allowedRead.test(read) || reads.length > readLimit) throw new Error('Unexpected deposit read or write')
        const isSecond = path.includes('/two/')
        const isLink = path.endsWith('/payment-link')
        const current = isSecond ? second : prior
        const snapshot = { state: 'link_pending', version: isSecond ? version : 1 }
        const live = current && Date.parse(current.expiresAt) > Date.now() ? current : null
        if (isSecond) await (isLink ? child : parent).promise
        if (isLink && role === 'viewer') {
          return { ok: false, status: 404, json: async () => ({ code: 'NOT_FOUND' }) } as Response
        }
        const body = isLink ? { ...snapshot, attempt: live, providers: ['tap'] } : {
          appointmentVersion: 1, branchId: 'east', currency: 'KWD', quotedTotal: null,
          canAgree: false, methods: [], openings: [], salonMobile: null,
          deposit: { ...snapshot, agreedAmount: isSecond ? '7.000' : '2.000', remaining: '0.000',
            pendingLinkExpiresAt: live?.expiresAt ?? null },
        }
        return { ok: true, status: 200, json: async () => body } as Response
      }
      const refresh = await mount()
      expect(screen.getByText(/2\.000/)).toBeVisible()
      if (!prior) expectNoSharing()
      else if (role === 'collector') expectActive(first.id)
      else expect(screen.getByText(deposit.pending)).toBeVisible()
      await refresh(1, 'two')
      expect(reads).toContain('GET /api/service-appointments/two/deposit')
      return { parent, child }
    }

    it.each(previous)('hides the $boundary appointment while the next deposit is loading', async ({ prior }) => {
      const { parent, child } = await switchAppointment(prior, 1)
      await advance(100)
      const oldAmount = screen.queryByText(/2\.000/) !== null
      expectNoSharing()
      expect(screen.queryByRole('button', { name: link.create })).toBeNull()
      await parent.release()
      expect(screen.getByText(/7\.000/)).toBeVisible()
      expect(screen.queryByText(/2\.000/)).toBeNull()
      expectNoSharing()
      await child.release()
      expect(oldAmount).toBe(false)
    })

    it.each([
      ...previous.map(row => ({ ...row, version: 1 })),
      { boundary: 'retired', prior: null, version: 3 },
    ])('isolates the $boundary deadline from the second appointment v$version', async ({ prior, version }) => {
      const { parent, child } = await switchAppointment(prior, version)
      await advance(100)
      await parent.release()
      await advance(100)
      await child.release()
      expect(screen.getByText(/7\.000/)).toBeVisible()
      expect(screen.queryByText(/2\.000/)).toBeNull()
      const shared = role === 'collector'
      function state() {
        const pending = screen.queryByText(deposit.pending)
        if (pending) expect(pending).toBeVisible()
        const buttons = [link.sms, link.email, link.cancel, link.create].filter(name => {
          const button = screen.queryByRole('button', { name })
          if (button) expect(button).toBeEnabled()
          return !!button
        })
        const href = screen.queryByRole('link', { name: link.whatsapp })?.getAttribute('href') ?? null
        return { pending: !!pending, buttons, href }
      }
      const live = { pending: true, buttons: shared ? [link.sms, link.email, link.cancel] : [],
        href: shared ? `https://wa.me/96512345678?text=${encodeURIComponent(second.url)}` : null }
      const loaded = state()
      await advance(deadline - 200 - 1)
      const before = state()
      await advance(1)
      const equal = state()
      await advance(3000 - deadline - 1)
      const last = state()
      await advance(1)
      expectNoSharing()
      if (!shared) expect(screen.queryByRole('button', { name: link.create })).toBeNull()
      expect({ loaded, before, equal, last }).toEqual({ loaded: live, before: live, equal: live, last: live })
    })
  })

  it('preserves pending while an unexpired link is preparing without offering delivery', async () => {
    current = { ...active, attempt: { ...attempt('preparing'), url: null } }
    await mount()
    await advance(deadline - 1)
    expect(screen.getByText(deposit.pending)).toBeVisible()
    expect(screen.getByText(link.preparing)).toBeVisible()
    expect(screen.getByRole('button', { name: link.cancel })).toBeEnabled()
    for (const name of [link.create, link.email, link.sms]) expect(screen.queryByRole('button', { name })).toBeNull()
    expect(screen.queryByRole('link', { name: link.whatsapp })).toBeNull()
  })

  it('reflects cancellation on refresh before the original expiry', async () => {
    const refresh = await mount()
    expectActive()
    current = awaiting
    await refresh(2)
    expectReplaceable()
    await advance(deadline)
    expectReplaceable()
  })

  it('preserves a collected deposit across the old deadline', async () => {
    const refresh = await mount()
    expectActive()
    current = { ...awaiting, state: 'held' }
    await refresh(2)
    await advance(deadline)
    expect(screen.getByText(deposit.collected)).toBeVisible()
    expectNoSharing()
    expect(screen.queryByRole('button', { name: link.create })).toBeNull()
  })

  it('keeps review visible and blocks both delivery and replacement', async () => {
    current = { ...awaiting, reviewRequired: true }
    await mount()
    await advance(deadline)
    expect(screen.getByText(link.review)).toBeVisible()
    expectNoSharing()
    expect(screen.queryByRole('button', { name: link.create })).toBeNull()
  })
})

describe('deposit link delayed activation', () => {
  const path = '/api/service-appointments/one/deposit/payment-link'
  const link = en.depositLink
  let actions: { request: string; body: unknown }[]

  beforeEach(async () => {
    jest.useFakeTimers({ now: start, doNotFake: ['performance'] })
    actions = []
    global.fetch = async (input, init) => {
      const request = `${init?.method ?? 'GET'} ${input}`
      if (!allowedRead.test(request)) {
        actions.push({ request, body: init?.body })
        return { ok: false, status: 409, json: async () => ({ code: 'DEPOSIT_LINK_CHANGED' }) } as Response
      }
      const body = String(input) === path ? { ...active, providers: ['tap'] } : {
        appointmentVersion: 1, branchId: 'east', currency: 'KWD', quotedTotal: null,
        canAgree: false, methods: [], openings: [], salonMobile: null,
        deposit: { state: active.state, version: active.version, agreedAmount: '2.000', remaining: '0.000' },
      }
      return { ok: true, status: 200, json: async () => body } as Response
    }
    render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: en }} timeZone="UTC">
      <DepositCollection appointmentId="one" />
    </NextIntlClientProvider>)
    await act(async () => {})
  })

  afterEach(() => {
    cleanup()
    global.fetch = originalFetch
    jest.useRealTimers()
  })

  describe.each([
    { timing: 'before expiry', offset: -1, expired: false },
    { timing: 'after expiry but before the timer runs', offset: 1, expired: true },
  ])('$timing', ({ offset, expired }) => {
    it.each([
      { type: 'click', button: 0, title: 'allows the WhatsApp draft only while valid' },
      { type: 'auxclick', button: 1, title: 'allows the WhatsApp draft on auxclick only while valid' },
    ] as const)('$title', async ({ type, button }) => {
      const anchor = screen.getByRole('link', { name: link.whatsapp })
      expect(anchor).toHaveAttribute('href', `https://wa.me/96512345678?text=${encodeURIComponent(attempt('first').url)}`)
      const click = new MouseEvent(type, { button, bubbles: true, cancelable: true })
      let prevented: boolean | undefined
      // Observe the application's decision before unconditionally blocking navigation in jsdom.
      function intercept(event: MouseEvent) {
        prevented = event.defaultPrevented
        event.preventDefault()
      }
      document.addEventListener(type, intercept)
      try {
        jest.setSystemTime(start + deadline + offset)
        await act(async () => { anchor.dispatchEvent(click) })
      } finally {
        document.removeEventListener(type, intercept)
      }
      expect(click.defaultPrevented).toBe(true)
      expect(actions).toEqual([])
      expect(prevented).toBe(expired)
    })

    it.each(['sms', 'email'] as const)('dispatches %s only while valid', async channel => {
      const button = screen.getByRole('button', { name: link[channel] })
      expect(button).toBeEnabled()
      jest.setSystemTime(start + deadline + offset)
      await act(async () => { button.click() })
      if (expired) {
        expect(actions).toEqual([])
      } else {
        expect(actions).toHaveLength(1)
        expect(actions[0].request).toBe(`POST ${path}/first/send`)
        expect(JSON.parse(String(actions[0].body))).toEqual({ branchId: 'east', channel, locale: 'en' })
      }
    })
  })
})

describe.each(['en', 'ar'] as const)('deposit link read continuity (%s)', locale => {
  const messages = { serviceAppointments: locale === 'ar' ? ar : en }
  const { deposit, depositLink: link } = messages.serviceAppointments
  let parent: Snapshot & { pendingLinkExpiresAt?: string | null }
  let details: Snapshot | null
  let latency: number
  let reads: string[]
  let completedLinks: number

  beforeEach(() => {
    jest.useFakeTimers({ now: start, doNotFake: ['performance'] })
    parent = active
    details = active
    latency = 0
    reads = []
    completedLinks = 0
    global.fetch = async (input, init) => {
      const request = `${init?.method ?? 'GET'} ${input}`
      reads.push(request)
      if (!allowedRead.test(request) || reads.length > readLimit) throw new Error('Unexpected deposit request')
      const isLink = request.endsWith('/payment-link')
      const response = details
      const { state, version, pendingLinkExpiresAt } = parent
      if (latency) await new Promise<void>(resolve => setTimeout(resolve, latency))
      if (isLink) {
        completedLinks++
        if (!response) return { ok: false, status: 404, json: async () => ({ code: 'NOT_FOUND' }) } as Response
        return { ok: true, status: 200, json: async () => ({ ...response, providers: ['tap'] }) } as Response
      }
      return { ok: true, status: 200, json: async () => ({
        appointmentVersion: 1, branchId: 'east', currency: 'KWD', quotedTotal: null,
        canAgree: false, methods: [], openings: [], salonMobile: null,
        deposit: { state, version, agreedAmount: '2.000', remaining: '0.000',
          ...(pendingLinkExpiresAt !== undefined && { pendingLinkExpiresAt }) },
      }) } as Response
    }
  })

  afterEach(() => {
    cleanup()
    global.fetch = originalFetch
    jest.useRealTimers()
    expect(reads.length).toBeLessThanOrEqual(readLimit)
    for (const read of reads) expect(read).toMatch(allowedRead)
  })

  function card(refresh = 1) {
    return <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <div dir={locale === 'ar' ? 'rtl' : 'ltr'}>
        <DepositCollection appointmentId="one" refresh={refresh} />
      </div>
    </NextIntlClientProvider>
  }

  function expectNoDelivery() {
    for (const name of [link.sms, link.email, link.cancel, link.retry]) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.queryByRole('link', { name: link.whatsapp })).toBeNull()
  }

  it('refreshes a live attempt at the earlier parent deadline', async () => {
    parent = { ...active, pendingLinkExpiresAt: attempt('first').expiresAt }
    details = { ...active, attempt: attempt('first', 30_000) }
    render(card())
    await advance(0)
    const initialReads = completedLinks
    await advance(deadline - 1)
    expect(screen.getByRole('button', { name: link.sms })).toBeEnabled()
    expect(completedLinks).toBe(initialReads)
    const replacement = attempt('replacement', 60_000)
    details = { ...active, version: 2, attempt: replacement }
    await advance(1)
    expect(completedLinks).toBe(initialReads + 1)
    expect(screen.getByRole('link', { name: link.whatsapp })).toHaveAttribute('href',
      `https://wa.me/96512345678?text=${encodeURIComponent(replacement.url)}`)
  })

  it.each([
    { role: 'viewer', version: 1, reason: 'elapsed', bound: new Date(start - 1).toISOString() },
    { role: 'collector', version: 2, reason: 'null', bound: null },
  ])('hides $role pending and sharing in the first commit when the deadline becomes $reason', async ({ role, version, bound }) => {
    // The collector's child already knows v2 when the parent catches up.
    details = role === 'viewer' ? null : { ...active, version, attempt: attempt('first', 30_000) }
    const observe = jest.fn()
    function panel(depositVersion: number, pendingDeadline: string | null, capture = false) {
      return <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
        <div dir={locale === 'ar' ? 'rtl' : 'ltr'} ref={node => {
          // Capture primitive values during commit, before passive effects can retire the link.
          if (!node || !capture) return
          const ui = within(node)
          observe({
            pending: !!ui.queryByText(deposit.pending),
            buttons: [link.sms, link.email, link.cancel].filter(name => ui.queryByRole('button', { name })),
            whatsapp: !!ui.queryByRole('link', { name: link.whatsapp }),
          })
        }}>
          <DepositLink appointmentId="one" branchId="east" appointmentVersion={1} depositVersion={depositVersion}
            pendingText={deposit.pending} pendingDeadline={pendingDeadline} />
        </div>
      </NextIntlClientProvider>
    }
    const ui = render(panel(1, attempt('first', 30_000).expiresAt))
    await advance(0)
    expect(screen.getByText(deposit.pending)).toBeVisible()
    if (role === 'collector') expect(screen.getByRole('button', { name: link.sms })).toBeEnabled()
    else expectNoDelivery()
    await act(async () => { ui.rerender(panel(version, bound, true)) })
    expect(observe).toHaveBeenNthCalledWith(1, { pending: false, buttons: [], whatsapp: false })
  })

  it.each([1000, 3000])('shows a ready link when every read takes %i ms', async ms => {
    latency = ms
    const ready = attempt('slow', 60_000)
    details = { ...active, attempt: { ...ready, url: null } }
    render(card())
    await advance(ms)
    await advance(ms)
    expect(screen.getByText(link.preparing)).toBeVisible()
    expect(screen.getByText(deposit.pending)).toBeVisible()
    details = { ...active, attempt: ready }
    // Let React process each completed read before advancing to the next polling tick.
    for (let elapsed = 0; elapsed < 12_000; elapsed += 500) await advance(500)
    expect(completedLinks).toBeGreaterThanOrEqual(2)
    expect(screen.queryByText(link.preparing)).toBeNull()
    expect(screen.getByText(deposit.pending)).toBeVisible()
    for (const name of [link.sms, link.email]) expect(screen.getByRole('button', { name })).toBeEnabled()
    expect(screen.getByRole('link', { name: link.whatsapp })).toHaveAttribute('href',
      `https://wa.me/96512345678?text=${encodeURIComponent(ready.url)}`)
  })

  it('retains the read-only pending status on link 404 until a deposit refresh clears it', async () => {
    details = null
    const ui = render(card())
    await advance(0)
    expect(completedLinks).toBeGreaterThan(0)
    expect(screen.getByRole('region', { name: deposit.title })).toBeVisible()
    expectNoDelivery()
    expect(screen.queryByRole('button', { name: link.create })).toBeNull()
    const statusesBeforeRefresh = screen.queryAllByRole('status').map(status => status.textContent)
    parent = awaiting
    await act(async () => { ui.rerender(card(2)) })
    expect(screen.getByText(deposit.unavailable)).toBeVisible()
    expectNoDelivery()
    expect(screen.queryByRole('button', { name: link.create })).toBeNull()
    expect(screen.queryByText(deposit.pending)).toBeNull()
    expect(statusesBeforeRefresh).toContain(deposit.pending)
  })

  it('does not present a known expired attempt as pending or shareable before or after refresh', async () => {
    const ui = render(card())
    await advance(0)
    expect(screen.getByRole('button', { name: link.sms })).toBeEnabled()
    details = unswept
    await advance(deadline)
    expectNoDelivery()
    expect(screen.queryByText(deposit.pending)).toBeNull()
    expect(screen.getByRole('button', { name: link.create })).toBeEnabled()
    parent = awaiting
    details = awaiting
    await act(async () => { ui.rerender(card(2)) })
    expect(screen.getByText(deposit.unavailable)).toBeVisible()
    expectNoDelivery()
    expect(screen.queryByText(deposit.pending)).toBeNull()
  })

  describe('collector boundary during refresh', () => {
    const original = attempt('first', 60_000)
    const retired = { pending: false, sms: false, email: false, whatsapp: null }
    function sharing(id: string) {
      return { pending: true, sms: true, email: true,
        whatsapp: `https://wa.me/96512345678?text=${encodeURIComponent(attempt(id).url)}` }
    }

    function controls() {
      expect(screen.getByRole('region', { name: deposit.title })).toBeVisible()
      const status = screen.queryByText(deposit.pending)
      const sms = screen.queryByRole('button', { name: link.sms })
      const email = screen.queryByRole('button', { name: link.email })
      const whatsapp = screen.queryByRole('link', { name: link.whatsapp })
      if (status) expect(status).toBeVisible()
      if (sms) expect(sms).toBeEnabled()
      if (email) expect(email).toBeEnabled()
      return { pending: !!status, sms: !!sms, email: !!email, whatsapp: whatsapp?.getAttribute('href') ?? null }
    }

    async function refreshCollector(next: typeof original | null) {
      parent = { ...active, pendingLinkExpiresAt: original.expiresAt }
      details = { ...active, attempt: original }
      const ui = render(card())
      await advance(0)
      expect(controls()).toEqual(sharing(original.id))
      const completed = completedLinks
      parent = { ...active, pendingLinkExpiresAt: next?.expiresAt ?? null }
      details = { ...active, attempt: next }
      latency = 600
      await act(async () => { ui.rerender(card(2)) })
      await advance(latency - 1)
      expect(controls()).toEqual(sharing(original.id))
      await advance(1)
      expect(reads.filter(read => read.endsWith('/payment-link'))).toHaveLength(completed + 1)
      expect(completedLinks).toBe(completed)
      return { ui, completed }
    }

    it.each([
      { change: 'a shorter deadline', next: attempt(original.id), live: sharing(original.id) },
      { change: 'explicit retirement', next: null, live: retired },
    ])('honors $change without waiting for link details', async ({ next, live }) => {
      const { completed } = await refreshCollector(next)
      const refreshed = controls()
      await advance(deadline - latency - 1)
      const before = controls()
      await advance(1)
      const equal = controls()
      await advance(1)
      const after = controls()
      expect(completedLinks).toBe(completed)
      await advance(2 * latency - deadline - 1)
      expect(completedLinks).toBeGreaterThan(completed)
      expect(controls()).toEqual(retired)
      expect({ refreshed, before, equal, after }).toEqual({ refreshed: live, before: live, equal: retired, after: retired })
    })

    it('keeps the newer version shareable when the shortened attempt arrives last', async () => {
      const { ui, completed } = await refreshCollector(attempt(original.id))
      await advance(deadline - latency + 1)
      const replacement = attempt('replacement', 30_000)
      parent = { ...active, version: 3, pendingLinkExpiresAt: replacement.expiresAt }
      details = { ...active, version: 3, attempt: replacement }
      latency = 0
      await act(async () => { ui.rerender(card(3)) })
      expect(completedLinks).toBe(completed + 1)
      expect(controls()).toEqual(sharing(replacement.id))
      await advance(1200 - deadline - 1)
      expect(completedLinks).toBeGreaterThan(completed + 1)
      expect(controls()).toEqual(sharing(replacement.id))
    })
  })

  describe('viewer deadline with link 404', () => {
    const expiresAt = new Date(start + deadline).toISOString()

    function expectReadOnly() {
      expect(completedLinks).toBeGreaterThan(0)
      expect(screen.getByRole('region', { name: deposit.title })).toBeVisible()
      expectNoDelivery()
      expect(screen.queryByRole('button', { name: link.create })).toBeNull()
    }

    it('shows pending only until the parent deadline without a refresh', async () => {
      details = null
      parent = { ...unswept, pendingLinkExpiresAt: expiresAt }
      render(card())
      await advance(0)
      await advance(deadline - 1)
      expectReadOnly()
      const before = screen.queryAllByRole('status').map(status => status.textContent)
      const beforeReads = reads.length
      await advance(1)
      expectReadOnly()
      expect(reads).toHaveLength(beforeReads)
      expect(screen.queryByText(deposit.pending)).toBeNull()
      expect(before).toContain(deposit.pending)
    })

    it.each([
      { reason: 'expired', pendingLinkExpiresAt: expiresAt },
      { reason: 'explicitly null', pendingLinkExpiresAt: null },
    ])('ignores stale pending on an $reason deadline, including after a refresh', async ({ pendingLinkExpiresAt }) => {
      details = null
      parent = { ...unswept, pendingLinkExpiresAt }
      await advance(deadline + 1)
      const ui = render(card())
      await act(async () => {})
      expectReadOnly()
      expect(screen.queryByText(deposit.pending)).toBeNull()
      await act(async () => { ui.rerender(card(2)) })
      expectReadOnly()
      expect(screen.queryByText(deposit.pending)).toBeNull()
    })

    describe('viewer boundary during refresh', () => {
      const long = new Date(start + 86_399_900).toISOString()

      function viewerPending() {
        expectReadOnly()
        const status = screen.queryByText(deposit.pending)
        if (status) expect(status).toBeVisible()
        return status !== null
      }

      async function refreshViewer(initial: string | undefined, next: string | null, delay: number, at = 0) {
        details = null
        parent = { ...unswept, pendingLinkExpiresAt: initial }
        const ui = render(card())
        await advance(0)
        expect(viewerPending()).toBe(true)
        const completed = completedLinks
        await advance(at)
        parent = { ...unswept, pendingLinkExpiresAt: next }
        latency = delay
        await act(async () => { ui.rerender(card(2)) })
        await advance(delay)
        expect(reads.filter(read => read.endsWith('/payment-link'))).toHaveLength(completed + 1)
        expect(completedLinks).toBe(completed)
        return { ui, completed }
      }

      it.each([
        { prior: 'long', initial: long },
        { prior: 'omitted', initial: undefined },
      ])('shortens a $prior deadline before the next 404 settles', async ({ initial }) => {
        const { completed } = await refreshViewer(initial, expiresAt, 600)
        const refreshed = viewerPending()
        await advance(deadline - 600 - 1)
        const before = viewerPending()
        await advance(1)
        const equal = viewerPending()
        await advance(1)
        const after = viewerPending()
        expect(completedLinks).toBe(completed)
        await advance(1200 - deadline - 1)
        expect(completedLinks).toBe(completed + 1)
        expect(viewerPending()).toBe(false)
        expect({ refreshed, before, equal, after }).toEqual({ refreshed: true, before: true, equal: false, after: false })
      })

      it.each([
        { reason: 'at equality', next: expiresAt, at: 0, delay: deadline },
        { reason: 'already elapsed on arrival', next: expiresAt, at: 0, delay: deadline + 1 },
        { reason: 'explicitly retired', next: null, at: deadline, delay: 100 },
      ])('retires pending immediately when the parent is $reason', async ({ next, at, delay }) => {
        const { completed } = await refreshViewer(long, next, delay, at)
        const refreshed = viewerPending()
        await advance(delay - 1)
        const before404 = viewerPending()
        expect(completedLinks).toBe(completed)
        await advance(1)
        expect(completedLinks).toBe(completed + 1)
        expect(viewerPending()).toBe(false)
        expect({ refreshed, before404 }).toEqual({ refreshed: false, before404: false })
      })

      it('keeps the shorter same-version bound after a fresh 404 and a later omission', async () => {
        const { ui, completed } = await refreshViewer(long, expiresAt, 400)
        await advance(400)
        expect(completedLinks).toBe(completed + 1)
        expect(viewerPending()).toBe(true)
        parent = unswept
        latency = 0
        await act(async () => { ui.rerender(card(3)) })
        expect(completedLinks).toBe(completed + 2)
        await advance(deadline - 800 - 1)
        expect(viewerPending()).toBe(true)
        await advance(1)
        expect(viewerPending()).toBe(false)
      })

      it('keeps a newer version pending when the old 404 arrives last', async () => {
        const { ui, completed } = await refreshViewer(long, expiresAt, 600)
        await advance(deadline - 600 + 1)
        parent = { ...unswept, version: 3, pendingLinkExpiresAt: new Date(start + 2000).toISOString() }
        latency = 0
        await act(async () => { ui.rerender(card(3)) })
        expect(completedLinks).toBe(completed + 1)
        expect(viewerPending()).toBe(true)
        await advance(1200 - deadline - 1)
        expect(completedLinks).toBe(completed + 2)
        expect(viewerPending()).toBe(true)
        await advance(799)
        expect(viewerPending()).toBe(true)
        await advance(1)
        expect(viewerPending()).toBe(false)
      })
    })

    describe('omitted viewer deadline', () => {
      async function mountViewer(pendingLinkExpiresAt: string | null) {
        details = null
        parent = { ...unswept, pendingLinkExpiresAt }
        const ui = render(card())
        await advance(0)
        expectReadOnly()
        return async (next: typeof parent = unswept) => {
          parent = next
          await act(async () => { ui.rerender(card(2)) })
          expectReadOnly()
        }
      }

      it('does not revive an expired status on a same-version refresh', async () => {
        const refresh = await mountViewer(expiresAt)
        expect(screen.getByText(deposit.pending)).toBeVisible()
        await advance(deadline)
        expectReadOnly()
        expect(screen.queryByText(deposit.pending)).toBeNull()
        await refresh()
        expect(screen.queryByText(deposit.pending)).toBeNull()
      })

      it('still expires on time when the same version refreshes before expiry', async () => {
        const refresh = await mountViewer(expiresAt)
        await advance(deadline - 1)
        expect(screen.getByText(deposit.pending)).toBeVisible()
        await refresh()
        expect(screen.getByText(deposit.pending)).toBeVisible()
        await advance(1)
        expectReadOnly()
        expect(screen.queryByText(deposit.pending)).toBeNull()
      })

      it('keeps pending until the exact deadline during a delayed viewer 404', async () => {
        const refresh = await mountViewer(expiresAt)
        expect(screen.getByText(deposit.pending)).toBeVisible()
        const completed = completedLinks
        // The parent omits its deadline at 600 ms; the follow-up 404 arrives at 1200 ms.
        latency = 600
        await refresh()
        await advance(latency)
        expectReadOnly()
        const afterRefresh = screen.queryByText(deposit.pending) !== null
        await advance(deadline - latency - 1)
        expectReadOnly()
        const beforeExpiry = screen.queryByText(deposit.pending) !== null
        await advance(1)
        expect(completedLinks).toBe(completed)
        expectReadOnly()
        expect(screen.queryByText(deposit.pending)).toBeNull()
        await advance(2 * latency - deadline)
        expect(completedLinks).toBeGreaterThan(completed)
        expectReadOnly()
        expect(screen.queryByText(deposit.pending)).toBeNull()
        expect({ afterRefresh, beforeExpiry }).toEqual({ afterRefresh: true, beforeExpiry: true })
      })

      it('keeps an explicit null retirement on a same-version refresh', async () => {
        const refresh = await mountViewer(null)
        expect(screen.queryByText(deposit.pending)).toBeNull()
        await refresh()
        expect(screen.queryByText(deposit.pending)).toBeNull()
      })

      it.each([
        { kind: 'legacy', next: { ...unswept, version: 3 } },
        { kind: 'unexpired', next: { ...unswept, version: 3, pendingLinkExpiresAt: expiresAt } },
      ])('does not carry retirement into a newer $kind pending version', async ({ next }) => {
        const refresh = await mountViewer(null)
        expect(screen.queryByText(deposit.pending)).toBeNull()
        await refresh(next)
        expect(screen.getByText(deposit.pending)).toBeVisible()
      })
    })
  })

  describe('legacy parent after known expiry', () => {
    async function expireWithUnavailableDetails() {
      const ui = render(card())
      await advance(0)
      await advance(deadline - 1)
      expect(screen.getByText(deposit.pending)).toBeVisible()
      expect(screen.getByRole('button', { name: link.sms })).toBeEnabled()
      const previousReads = completedLinks
      details = null
      await advance(1)
      expect(completedLinks).toBeGreaterThan(previousReads)
      expectNoDelivery()
      expect(screen.queryByRole('button', { name: link.create })).toBeNull()
      return ui
    }

    it('does not revive pending on a 404 at expiry or a same-version refresh', async () => {
      const ui = await expireWithUnavailableDetails()
      const atExpiry = screen.queryByText(deposit.pending) !== null
      await act(async () => { ui.rerender(card(2)) })
      expect(screen.getByRole('region', { name: deposit.title })).toBeVisible()
      expectNoDelivery()
      expect(screen.queryByRole('button', { name: link.create })).toBeNull()
      expect({ atExpiry, afterRefresh: screen.queryByText(deposit.pending) !== null })
        .toEqual({ atExpiry: false, afterRefresh: false })
    })

    it('shows a live replacement on a newer deposit version after the 404', async () => {
      const ui = await expireWithUnavailableDetails()
      const replacement = attempt('replacement', 30_000)
      parent = { ...active, version: 3 }
      details = { ...parent, attempt: replacement }
      await act(async () => { ui.rerender(card(2)) })
      expect(screen.getByText(deposit.pending)).toBeVisible()
      for (const name of [link.sms, link.email]) expect(screen.getByRole('button', { name })).toBeEnabled()
      expect(screen.getByRole('link', { name: link.whatsapp })).toHaveAttribute('href',
        `https://wa.me/96512345678?text=${encodeURIComponent(replacement.url)}`)
    })
  })
})

describe.each(['en', 'ar'] as const)('WP01-R7-GPT-01 viewer (%s)', locale => {
  const serviceAppointments = locale === 'ar' ? ar : en
  const { deposit, depositLink: link } = serviceAppointments
  const path = '/api/service-appointments/one/deposit'
  const child = path + '/payment-link'

  function card(refresh = 1) {
    return <NextIntlClientProvider locale={locale} messages={{ serviceAppointments }} timeZone="UTC">
      <div dir={locale === 'ar' ? 'rtl' : 'ltr'}>
        <DepositCollection appointmentId="one" refresh={refresh} />
      </div>
    </NextIntlClientProvider>
  }

  beforeEach(() => jest.useFakeTimers({ now: start, doNotFake: ['performance'] }))
  afterEach(() => {
    cleanup()
    global.fetch = originalFetch
    jest.useRealTimers()
  })

  async function openViewer() {
    const first = delay()
    const reads: string[] = []
    const settled: number[] = []
    global.fetch = async (input, init) => {
      reads.push((init?.method ?? 'GET') + ' ' + input)
      if (String(input) === path) return { ok: true, status: 200, json: async () => ({
        appointmentVersion: 1, branchId: 'east', currency: 'KWD', quotedTotal: null,
        canAgree: false, methods: [], openings: [], salonMobile: null,
        deposit: { state: 'link_pending', version: 1, agreedAmount: '2.000', remaining: '0.000',
          pendingLinkExpiresAt: new Date(start + deadline).toISOString() },
      }) } as Response
      if (String(input) !== child) throw new Error('Unexpected viewer request')
      const status = settled.length ? 404 : 503
      if (status === 503) await first.promise
      return { ok: false, status, json: async () => {
        settled.push(status)
        return status === 404 ? { code: 'NOT_FOUND' } : {}
      } } as Response
    }
    const ui = render(card())
    await advance(0)
    expect(reads).toEqual(['GET ' + path, 'GET ' + child])
    return { ui, first, reads, settled }
  }

  function viewerPending() {
    expect(screen.getByRole('region', { name: deposit.title })).toBeVisible()
    for (const name of [link.sms, link.email, link.cancel, link.create]) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.queryByRole('link', { name: link.whatsapp })).toBeNull()
    const status = screen.queryByText(deposit.pending)
    if (status) {
      expect(status).toHaveAttribute('role', 'status')
      expect(status).toBeVisible()
    }
    return status !== null
  }

  it('hides pending during the first child GET', async () => {
    const { first, settled } = await openViewer()
    expect(settled).toEqual([])
    expect(viewerPending()).toBe(false)
    await first.release()
    expect(settled).toEqual([503])
  })

  it('shows read-only pending after 503 until the exact deadline', async () => {
    const { first, settled } = await openViewer()
    await first.release()
    expect(settled).toEqual([503])
    const after503 = viewerPending()
    await advance(deadline - 1)
    const before = viewerPending()
    await advance(1)
    expect({ after503, before, atDeadline: viewerPending() }).toEqual({ after503: true, before: true, atDeadline: false })
  })

  it('retries the child on unchanged v1 refresh and keeps pending through 404 until expiry', async () => {
    const { ui, first, reads, settled } = await openViewer()
    await first.release()
    expect(settled).toEqual([503])
    const after503 = viewerPending()
    await act(async () => { ui.rerender(card(2)) })
    expect({ reads, settled }).toEqual({
      reads: ['GET ' + path, 'GET ' + child, 'GET ' + path, 'GET ' + child], settled: [503, 404],
    })
    const after404 = viewerPending()
    await advance(deadline - 1)
    const before = viewerPending()
    await advance(1)
    expect({ after503, after404, before, atDeadline: viewerPending() })
      .toEqual({ after503: true, after404: true, before: true, atDeadline: false })
  })
})

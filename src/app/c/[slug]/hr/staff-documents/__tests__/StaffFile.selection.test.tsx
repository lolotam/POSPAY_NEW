import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { toast } from '@/components/ui/toast'
import StaffFile from '../StaffFile'

jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn() } }))
jest.mock('@/hooks/useFormatting', () => ({ useFormatting: () => ({ formatCount: String }) }))

const alpha = { userId: 'Alpha', fullName: 'Fixture Alpha', isActive: true }
const beta = { userId: 'Beta', fullName: 'Fixture Beta', isActive: true }
const base = '/api/hr/staff-documents'
const originalFetch = globalThis.fetch

function response(body: unknown, status = 200) {
  return { ok: status === 200, status, json: async () => body }
}

function pendingFile(staff: typeof alpha, withPicker = false) {
  const documents = withPicker
    ? [{ documentType: 'residence_permit', status: 'missing', document: null }]
    : []
  const { promise, resolve, reject } = Promise.withResolvers<ReturnType<typeof response>>()
  return {
    promise,
    finish: async (outcome: 'success' | 'refusal' | 'rejection' | 'HTTP 500') => {
      await act(async () => {
        if (outcome === 'rejection') reject(new Error('Synthetic read failure'))
        else if (outcome === 'refusal') resolve(response({ code: 'PERMISSION_NOT_HELD' }, 403))
        else if (outcome === 'HTTP 500') resolve(response({ code: 'INTERNAL_ERROR' }, 500))
        else resolve(response({ staff, asOfDate: '2026-12-30', timeZone: 'Asia/Kuwait', documents }))
      })
    },
  }
}

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe.each(['ar', 'en'] as const)('Staff file selection (%s)', (locale) => {
  const active = locale === 'ar' ? 'نشط' : 'Active'
  const loading = locale === 'ar' ? 'جارٍ تحميل ملف الموظفين...' : 'Loading the staff file...'
  const name = (staff: typeof alpha) => `${staff.fullName} ${active}`

  async function mount({ withPicker = false } = {}) {
    const user = userEvent.setup()
    const first = pendingFile(alpha, withPicker)
    const second = pendingFile(beta, withPicker)
    const read = jest.fn(async (url: string, init?: RequestInit) => {
      if (init?.method && init.method !== 'GET') throw new Error('Read-only fixture')
      if (url.startsWith(`${base}?`)) return response({ data: [alpha, beta] })
      if (url === `${base}/Alpha`) return first.promise
      if (url === `${base}/Beta`) return second.promise
      throw new Error('Unexpected staff request')
    })
    Object.assign(globalThis, { fetch: read })
    renderWithIntl(<div dir={locale === 'ar' ? 'rtl' : 'ltr'}><StaffFile /></div>, { locale })
    const a = await screen.findByRole('button', { name: name(alpha) })
    const b = screen.getByRole('button', { name: name(beta) })
    await user.click(a)
    expect(a).toHaveAttribute('aria-pressed', 'true')
    expect(read.mock.calls[1][0]).toBe(`${base}/Alpha`)
    expect(screen.getByText(loading)).toBeVisible()

    async function selectBeta() {
      await user.click(b)
      expect(read.mock.calls[2][0]).toBe(`${base}/Beta`)
      expect(a).toHaveAttribute('aria-pressed', 'false')
      expect(b).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByText(loading)).toBeVisible()
    }
    function expectOnlyReads(last: 'Alpha' | 'Beta' | 'list') {
      expect(read.mock.calls.map(([url, init]) => [init?.method ?? 'GET', url])).toEqual([
        ['GET', expect.stringMatching(/^\/api\/hr\/staff-documents\?/)],
        ['GET', `${base}/Alpha`],
        ['GET', last === 'list' ? expect.stringMatching(/^\/api\/hr\/staff-documents\?.*\bstatus=all\b/) : `${base}/${last}`],
      ])
    }
    return { first, second, selectBeta, user, read, expectOnlyReads }
  }

  function expectFile(staff: typeof alpha) {
    expect(screen.getByRole('button', { pressed: true })).toHaveAccessibleName(name(staff))
    expect(screen.queryByText(loading)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    const region = screen.getByRole('region')
    expect(region).toHaveAccessibleName(staff.fullName)
    expect(within(region).getByRole('heading', { level: 2, name: staff.fullName })).toBeVisible()
  }

  it('displays each selected employee when requests complete in order', async () => {
    const { first, second, selectBeta } = await mount()
    await first.finish('success')
    expectFile(alpha)
    await selectBeta()
    await second.finish('success')
    expectFile(beta)
  })

  it('reports a refusal for the current employee', async () => {
    const { first } = await mount()
    await first.finish('refusal')
    expect(screen.getByRole('alert')).toHaveTextContent(locale === 'ar'
      ? 'ليس لديك صلاحية فتح ملف الموظفين.'
      : 'You do not have the permission to open the staff file.')
    expect(screen.queryByText(loading)).not.toBeInTheDocument()
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })

  it.each(['success', 'refusal', 'rejection'] as const)(
    'keeps Beta visible after a late Alpha %s', async (outcome) => {
      const { first, second, selectBeta } = await mount()
      await selectBeta()
      await second.finish('success')
      expectFile(beta)
      await first.finish(outcome)
      expectFile(beta)
    },
  )

  it('keeps loading Beta when Alpha completes first', async () => {
    const { first, second, selectBeta } = await mount()
    await selectBeta()
    await first.finish('success')
    expect(screen.getByRole('button', { pressed: true })).toHaveAccessibleName(name(beta))
    expect(screen.queryByText(loading)).toBeVisible()
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
    await second.finish('success')
    expectFile(beta)
  })

  const denied = locale === 'ar'
    ? 'ليس لديك صلاحية فتح ملف الموظفين.'
    : 'You do not have the permission to open the staff file.'
  const failed = locale === 'ar' ? 'تعذّر تحميل ملف الموظفين.' : 'The staff file could not be loaded.'
  const picker = locale === 'ar' ? 'اختر ملفاً' : 'Choose a file'

  it.each(['success', 'rejection'] as const)(
    'keeps the list refusal visible after pending detail %s', async (outcome) => {
      const { first, user, read, expectOnlyReads } = await mount()
      read.mockResolvedValueOnce(response({ code: 'PERMISSION_NOT_HELD' }, 403))
      await user.selectOptions(screen.getByRole('combobox'), 'all')
      expect(await screen.findByText(denied)).toBeVisible()
      expect(screen.queryByRole('button', { name: name(alpha) })).not.toBeInTheDocument()
      expect(screen.getByText(loading)).toBeVisible()
      await first.finish(outcome)
      expectOnlyReads('list')
      expect(screen.queryByText(loading)).not.toBeInTheDocument()
      expect(screen.getByText(denied, { exact: false })).toBeVisible()
    },
  )

  it.each(['restored list', 'unreadable body with list notice', 'new retry pending'] as const)(
    'ignores a stale detail 403 after list retirement: %s', async (order) => {
      const { first, user, read } = await mount({ withPicker: true })
      await first.finish('success')
      expectFile(alpha)
      const input = screen.getByLabelText(picker)
      const member = () => screen.getByRole('button', { name: name(alpha) })
      const filter = screen.getByRole('combobox')
      const headers = Promise.withResolvers<ReturnType<typeof response>>()
      const body = Promise.withResolvers<void>()
      read.mockImplementationOnce(() => headers.promise)
      await user.click(member())
      expect(screen.getByText(loading)).toBeVisible()
      expect(screen.getByLabelText(picker)).toBe(input)

      const scope = locale === 'ar'
        ? 'هذه الشاشة متاحة فقط للمستخدمين على مستوى الشركة.'
        : 'This screen is only available to company-wide users.'
      read.mockResolvedValueOnce(response({ code: 'COMPANY_SCOPE_REQUIRED' }, 403))
      await user.selectOptions(filter, 'all')
      expect(await screen.findByRole('alert')).toHaveTextContent(scope)
      expect(screen.queryByRole('button', { name: name(alpha) })).not.toBeInTheDocument()
      expect(input).not.toBeInTheDocument()
      expect(screen.getByText(loading)).toBeVisible()

      const listStillRefused = order === 'unreadable body with list notice'
      if (!listStillRefused) {
        await user.selectOptions(filter, 'active')
        expect(member()).toBeVisible()
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
        expect(screen.getByText(loading)).toBeVisible()
      }
      const alerts = () => screen.queryAllByRole('alert').map((alert) => alert.textContent)
      await act(async () => {
        headers.resolve({
          ok: false, status: 403,
          json: async () => {
            await body.promise
            if (listStillRefused) throw new SyntaxError('Unreadable response')
            return { code: 'PERMISSION_NOT_HELD' }
          },
        })
      })
      const atStatus = alerts()
      expect(screen.queryByRole('region')).not.toBeInTheDocument()
      expect(screen.queryByLabelText(picker)).not.toBeInTheDocument()

      const fresh = pendingFile(alpha, true)
      async function retry() {
        read.mockImplementationOnce(() => fresh.promise)
        await user.click(member())
        expect(screen.getByText(loading)).toBeVisible()
      }
      if (order === 'new retry pending') await retry()
      await act(async () => { body.resolve() })
      const afterBody = alerts()
      expect(screen.queryByRole('region')).not.toBeInTheDocument()
      expect(screen.queryByLabelText(picker)).not.toBeInTheDocument()
      if (order === 'new retry pending') {
        expect(screen.getByText(loading)).toBeVisible()
      } else {
        expect(screen.queryByText(loading)).not.toBeInTheDocument()
        if (listStillRefused) await user.selectOptions(filter, 'active')
        await retry()
      }
      await fresh.finish('success')
      expectFile(alpha)
      expect(screen.getByLabelText(picker)).not.toBe(input)
      expect(read.mock.calls.map(([url, init]) => [init?.method ?? 'GET', url])).toEqual([
        ['GET', expect.stringMatching(/^\/api\/hr\/staff-documents\?.*\bstatus=active\b/)],
        ['GET', `${base}/Alpha`],
        ['GET', `${base}/Alpha`],
        ['GET', expect.stringMatching(/^\/api\/hr\/staff-documents\?.*\bstatus=all\b/)],
        ['GET', expect.stringMatching(/^\/api\/hr\/staff-documents\?.*\bstatus=active\b/)],
        ['GET', `${base}/Alpha`],
      ])
      const expected = listStillRefused ? [scope] : []
      expect({ atStatus, afterBody }).toEqual({ atStatus: expected, afterBody: expected })
    },
  )

  describe('settled selection notices', () => {
    const scope = locale === 'ar'
      ? 'هذه الشاشة متاحة فقط للمستخدمين على مستوى الشركة.'
      : 'This screen is only available to company-wide users.'
    const permission = { code: 'PERMISSION_NOT_HELD' }
    const company = { reason: 'COMPANY_SCOPE_REQUIRED' }
    const alerts = () => screen.queryAllByRole('alert').map((alert) => alert.textContent)
    const member = () => screen.getByRole('button', { name: name(alpha) })

    async function displayedEmployee() {
      const { first, user, read } = await mount({ withPicker: true })
      await first.finish('success')
      expectFile(alpha)
      const input = screen.getByLabelText(picker)
      const filter = screen.getByRole('combobox')

      async function refuseDetail(body: typeof permission | typeof company, message: string) {
        read.mockResolvedValueOnce(response(body, 403))
        await user.click(member())
        expect(await screen.findByRole('alert')).toBeVisible()
        expect(alerts()).toEqual([message])
        expect(screen.queryByText(loading)).not.toBeInTheDocument()
        expect(screen.queryByRole('region')).not.toBeInTheDocument()
        expect(screen.queryByLabelText(picker)).not.toBeInTheDocument()
      }

      function expectReads(...steps: ('active' | 'all' | 'Alpha' | 'Beta')[]) {
        expect(read.mock.calls.map(([url, init]) => [init?.method ?? 'GET', url])).toEqual(
          ['active', 'Alpha', ...steps].map((step) => ['GET', step === 'active' || step === 'all'
            ? expect.stringMatching(new RegExp(`^${base}\\?.*\\bstatus=${step}\\b`))
            : `${base}/${step}`]),
        )
      }
      return { user, read, input, filter, refuseDetail, expectReads }
    }

    it.each([
      { detail: permission, detailMessage: denied, list: company, listMessage: scope },
      { detail: company, detailMessage: scope, list: permission, listMessage: denied },
    ])('retires the published detail notice "$detailMessage" on list refusal and recovery', async ({
      detail, detailMessage, list, listMessage,
    }) => {
      const { user, read, filter, refuseDetail, expectReads } = await displayedEmployee()
      await refuseDetail(detail, detailMessage)
      const headers = Promise.withResolvers<ReturnType<typeof response>>()
      const body = Promise.withResolvers<unknown>()
      read.mockImplementationOnce(() => headers.promise)
      await user.selectOptions(filter, 'all')
      expect(screen.getByText(loading)).toBeVisible()
      expect(screen.getByText(detailMessage)).toBeVisible()
      await act(async () => { headers.resolve({ ok: false, status: 403, json: () => body.promise }) })
      expect(screen.queryByRole('button', { name: name(alpha) })).not.toBeInTheDocument()
      const atRetirement = alerts()
      await act(async () => { body.resolve(list) })
      expect(screen.getByText(listMessage)).toBeVisible()
      expect(screen.queryByText(loading)).not.toBeInTheDocument()
      const afterRefusal = alerts()

      await user.selectOptions(filter, 'active')
      expect(member()).toBeVisible()
      expect(screen.queryByText(loading)).not.toBeInTheDocument()
      expect(screen.queryByRole('region')).not.toBeInTheDocument()
      expect(screen.queryByLabelText(picker)).not.toBeInTheDocument()
      expectReads('Alpha', 'all', 'active')
      expect({ atRetirement, afterRefusal, afterRecovery: alerts() }).toEqual({
        atRetirement: [], afterRefusal: [listMessage], afterRecovery: [],
      })
    })

    it('keeps a fresh detail refusal after list refusal and recovery until another choice', async () => {
      const { user, read, filter, refuseDetail, expectReads } = await displayedEmployee()
      read.mockResolvedValueOnce(response(company, 403))
      await user.selectOptions(filter, 'all')
      expect(screen.getByRole('alert')).toHaveTextContent(scope)
      expect(screen.queryByRole('region')).not.toBeInTheDocument()
      await user.selectOptions(filter, 'active')
      expect(alerts()).toEqual([])
      await refuseDetail(permission, denied)
      await user.selectOptions(filter, 'all')
      expect(screen.getByRole('alert')).toHaveTextContent(denied)
      const next = pendingFile(beta, true)
      read.mockImplementationOnce(() => next.promise)
      await user.click(screen.getByRole('button', { name: name(beta) }))
      expect(alerts()).toEqual([])
      await next.finish('success')
      expectFile(beta)
      expectReads('all', 'active', 'Alpha', 'all', 'Beta')
    })

    it('preserves the valid detail and picker through a transient list 503 and recovery', async () => {
      const { user, read, input, filter, expectReads } = await displayedEmployee()
      read.mockResolvedValueOnce(response({ code: 'INTERNAL_ERROR' }, 503))
      await user.selectOptions(filter, 'all')
      expect(screen.getByRole('alert')).toHaveTextContent(failed)
      expect(member()).toHaveAttribute('aria-pressed', 'true')
      expect(within(screen.getByRole('region', { name: alpha.fullName })).getByLabelText(picker)).toBe(input)
      await user.selectOptions(filter, 'active')
      expectFile(alpha)
      expect(screen.getByLabelText(picker)).toBe(input)
      expectReads('all', 'active')
    })
  })

  async function chooseLocalFile() {
    const view = await mount({ withPicker: true })
    await view.first.finish('success')
    expectFile(alpha)
    const input = screen.getByLabelText<HTMLInputElement>(picker)
    const file = new File([], 'inert.pdf', { type: 'application/pdf' })
    await view.user.upload(input, file)
    expect(input.files?.[0]).toBe(file)
    expect(view.read).toHaveBeenCalledTimes(2)
    return { ...view, input, file }
  }

  async function repeatSelection(outcome: 'HTTP 500' | 'rejection' | 'refusal') {
    const { user, read, input, file, expectOnlyReads } = await chooseLocalFile()
    const retry = pendingFile(alpha)
    read.mockImplementationOnce(() => retry.promise)
    await user.click(screen.getByRole('button', { name: name(alpha), pressed: true }))
    expect(screen.getByText(loading)).toBeVisible()
    expect(screen.getByLabelText(picker)).toBe(input)
    expect(input.files?.[0]).toBe(file)
    await retry.finish(outcome)
    expectOnlyReads('Alpha')
    expect(screen.queryByText(loading)).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(outcome === 'refusal' ? denied : failed)
    return { input, file }
  }

  it.each(['rejection', 'HTTP 500'] as const)(
    'retains the same picker and local File on repeat selection after %s', async (outcome) => {
      const { input, file } = await repeatSelection(outcome)
      expect(input).toBeInTheDocument()
      const region = screen.getByRole('region', { name: alpha.fullName })
      expect(within(region).getByLabelText(picker)).toBe(input)
      expect(input.files?.[0]).toBe(file)
    },
  )

  it('discards the picker on a 403 for the same employee', async () => {
    const { input } = await repeatSelection('refusal')
    expect(input).not.toBeInTheDocument()
    expect(screen.queryByLabelText(picker)).not.toBeInTheDocument()
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })

  it.each([200, 503] as const)(
    'retains the picker only for transient failures on unreadable detail JSON (HTTP %i)', async (status) => {
      const { first, read, user, expectOnlyReads } = await mount({ withPicker: true })
      await first.finish('success')
      expectFile(alpha)
      const input = screen.getByLabelText(picker)
      expect(input).toBeVisible()
      read.mockResolvedValueOnce({
        ok: status === 200,
        status,
        json: async () => { throw new SyntaxError('Unexpected end of JSON input') },
      })
      await user.click(screen.getByRole('button', { name: name(alpha), pressed: true }))
      expect(await screen.findByRole('alert')).toHaveTextContent(failed)
      expect(screen.queryByText(loading)).not.toBeInTheDocument()
      expectOnlyReads('Alpha')
      const retained = status === 503
      expect({
        detail: !!screen.queryByRole('region'),
        picker: !!screen.queryByLabelText(picker),
        originalAttached: input.isConnected,
      }).toEqual({ detail: retained, picker: retained, originalAttached: retained })
      if (retained) expect(within(screen.getByRole('region', { name: alpha.fullName })).getByLabelText(picker)).toBe(input)
    },
  )

  describe('detail status before JSON', () => {
    async function startRetry(withDocument = false) {
      const { first, read, user } = await mount({ withPicker: true })
      await first.finish('success')
      const member = screen.getByRole('button', { name: name(alpha), pressed: true })
      if (withDocument) {
        read.mockResolvedValueOnce(response({
          staff: alpha, asOfDate: '2026-12-30', timeZone: 'Asia/Kuwait',
          documents: [{
            documentType: 'residence_permit', status: 'valid',
            document: {
              id: 'fixture-revision', expiresOn: '2027-12-30', uploadedAt: '2026-12-01T00:00:00Z',
              mimeType: 'application/pdf', fileSize: 1024,
            },
          }],
        }))
        await user.click(member)
      }
      expectFile(alpha)
      const region = screen.getByRole('region', { name: alpha.fullName })
      const input = within(region).getByLabelText(picker)
      const headers = Promise.withResolvers<ReturnType<typeof response>>()
      const body = Promise.withResolvers<unknown>()
      read.mockImplementationOnce(() => headers.promise)
      await user.click(member)
      expect(screen.getByText(loading)).toBeVisible()
      expect(screen.getByLabelText(picker)).toBe(input)
      expect(input).toBeVisible()

      return {
        user, input, region,
        async respond(status: 403 | 503) {
          await act(async () => {
            headers.resolve({ ok: false, status, json: () => body.promise })
          })
        },
        async finish(code: 'PERMISSION_NOT_HELD' | 'INTERNAL_ERROR') {
          await act(async () => { body.resolve({ code }) })
        },
        async recover() {
          const next = pendingFile(alpha, true)
          read.mockImplementationOnce(() => next.promise)
          await user.click(member)
          expect(screen.getByText(loading)).toBeVisible()
          await next.finish('success')
          return screen.getByLabelText(picker)
        },
        expectReads(detailCount: number) {
          expect(read.mock.calls.map(([url, init]) => [init?.method ?? 'GET', url])).toEqual([
            ['GET', expect.stringMatching(/^\/api\/hr\/staff-documents\?/)],
            ...Array.from({ length: detailCount }, () => ['GET', `${base}/Alpha`]),
          ])
        },
      }
    }

    it('retires the visible detail and picker at 403 without waiting for the message', async () => {
      const view = await startRetry()
      await view.respond(403)
      const atStatus = {
        detail: !!screen.queryByRole('region'), picker: !!screen.queryByLabelText(picker),
        originalAttached: view.input.isConnected,
      }
      await view.finish('PERMISSION_NOT_HELD')
      expect(screen.getByRole('alert')).toHaveTextContent(denied)
      expect(screen.queryByText(loading)).not.toBeInTheDocument()
      expect(screen.queryByRole('region')).not.toBeInTheDocument()
      expect(screen.queryByLabelText(picker)).not.toBeInTheDocument()
      view.expectReads(2)
      expect(atStatus).toEqual({ detail: false, picker: false, originalAttached: false })
    })

    it('closes the pending confirmation at 403 and never revives it on recovery', async () => {
      const view = await startRetry(true)
      const remove = locale === 'ar' ? 'إزالة المستند' : 'Remove the document'
      // jsdom lacks the CSS feature check used by the dialog's scroll lock.
      const css = globalThis.CSS
      globalThis.CSS = { ...css, supports: css.supports ?? (() => false) }
      try {
        await view.user.click(within(view.region).getByRole('button', { name: remove }))
        const dialog = await screen.findByRole('dialog')
        expect(dialog).toBeVisible()
        expect(dialog).toHaveAttribute('data-open')
        await view.respond(403)
        const openAtStatus = dialog.isConnected && dialog.hasAttribute('data-open')
        await view.finish('PERMISSION_NOT_HELD')
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        await view.recover()
        const reopened = !!screen.queryByRole('dialog')
        view.expectReads(4)
        expect({ openAtStatus, reopened }).toEqual({ openAtStatus: false, reopened: false })
      } finally {
        globalThis.CSS = css
      }
    })

    it('starts a fresh form on deliberate recovery before the 403 message arrives', async () => {
      const view = await startRetry()
      await view.respond(403)
      const recovered = await view.recover()
      await view.finish('PERMISSION_NOT_HELD')
      expectFile(alpha)
      expect(screen.getByLabelText(picker)).toBe(recovered)
      view.expectReads(3)
      expect(recovered).not.toBe(view.input)
    })

    it('ignores a prior retry whose 403 status arrives after the newer success', async () => {
      const view = await startRetry()
      const current = await view.recover()
      await view.respond(403)
      expectFile(alpha)
      expect(screen.getByLabelText(picker)).toBe(current)
      await view.finish('PERMISSION_NOT_HELD')
      expectFile(alpha)
      expect(screen.getByLabelText(picker)).toBe(current)
      view.expectReads(3)
    })

    it('retains the current detail and picker across a transient 503', async () => {
      const view = await startRetry()
      await view.respond(503)
      expect(view.region).toBeVisible()
      expect(screen.getByLabelText(picker)).toBe(view.input)
      await view.finish('INTERNAL_ERROR')
      expect(screen.getByRole('alert')).toHaveTextContent(failed)
      expect(screen.queryByText(loading)).not.toBeInTheDocument()
      expect(view.region).toBeVisible()
      expect(screen.getByLabelText(picker)).toBe(view.input)
      view.expectReads(2)
    })
  })

  describe('staff pagination', () => {
    const next = locale === 'ar' ? 'الصفحة التالية' : 'Next page'
    const previous = locale === 'ar' ? 'الصفحة السابقة' : 'Previous page'

    function expectSecondPage() {
      expect(screen.getByText('26-50 / 60')).toBeVisible()
      const pager = within(screen.getByRole('navigation'))
      expect(pager.getByText('2 / 3')).toBeVisible()
      expect(pager.getByRole('button', { name: previous })).toBeEnabled()
      expect(pager.getByRole('button', { name: next })).toBeEnabled()
    }

    it.each([403, 500])('shows only authorized page information after list HTTP %i', async (status) => {
      const user = userEvent.setup()
      const scope = locale === 'ar'
        ? 'هذه الشاشة متاحة فقط للمستخدمين على مستوى الشركة.'
        : 'This screen is only available to company-wide users.'
      const read = jest.fn(async (url: string) => {
        const params = new URLSearchParams(url.split('?')[1])
        if (params.get('status') === 'all') {
          return response({ code: status === 403 ? 'COMPANY_SCOPE_REQUIRED' : 'INTERNAL_ERROR' }, status)
        }
        const page = Number(params.get('page'))
        return response({ data: [alpha, beta], pagination: { page, pageSize: 25, total: 60, totalPages: 3 } })
      })
      Object.assign(globalThis, { fetch: read })
      renderWithIntl(<StaffFile />, { locale })
      await user.click(await screen.findByRole('button', { name: next }))
      expectSecondPage()
      await user.selectOptions(screen.getByRole('combobox'), 'all')
      expect(await screen.findByRole('alert')).toHaveTextContent(status === 403 ? scope : failed)
      if (status === 500) {
        expectSecondPage()
        return
      }
      expect(screen.queryByRole('button', { name: name(alpha) })).not.toBeInTheDocument()
      expect({
        range: screen.queryByText('26-50 / 60')?.textContent,
        page: screen.queryByText('2 / 3')?.textContent,
        navigation: screen.queryAllByRole('navigation').length,
      }).toEqual({ range: undefined, page: undefined, navigation: 0 })
    })
  })

  describe('document operations', () => {
    const download = locale === 'ar' ? 'تحميل المستند' : 'Download the document'
    const submit = locale === 'ar' ? 'رفع المستند' : 'File the document'
    const remove = locale === 'ar' ? 'إزالة المستند' : 'Remove the document'
    const confirm = locale === 'ar' ? 'تأكيد' : 'Confirm'
    const filed = locale === 'ar' ? 'تم رفع المستند.' : 'The document was filed.'
    const removed = locale === 'ar' ? 'تمت إزالة المستند.' : 'The document was removed.'

    beforeEach(() => {
      jest.mocked(toast.success).mockClear()
    })

    async function start(action: 'upload' | 'remove' | 'download') {
      const user = userEvent.setup()
      const operation = Promise.withResolvers<ReturnType<typeof response>>()
      const revision = action === 'upload' ? null : {
        id: 'doc-1', expiresOn: '2027-12-31', uploadedAt: '2026-12-01T00:00:00Z',
        fileSize: 1, mimeType: 'application/pdf',
      }
      const [method, path] = {
        upload: ['POST', 'upload'],
        remove: ['DELETE', 'doc-1'],
        download: ['GET', 'doc-1/download'],
      }[action]
      const request = jest.fn(async (url: string, init?: RequestInit) => {
        if (url === `${base}/Alpha/${path}` && (init?.method ?? 'GET') === method) return operation.promise
        if (url.startsWith(`${base}?`)) return response({ data: [alpha, beta] })
        if (url === `${base}/Alpha` || url === `${base}/Beta`) {
          const staff = url === `${base}/Alpha` ? alpha : beta
          return response({
            staff, asOfDate: '2026-12-30', timeZone: 'Asia/Kuwait',
            documents: staff === alpha
              ? [{ documentType: 'residence_permit', status: revision ? 'valid' : 'missing', document: revision }]
              : [],
          })
        }
        throw new Error('Unexpected staff request')
      })
      Object.assign(globalThis, { fetch: request })
      renderWithIntl(<div dir={locale === 'ar' ? 'rtl' : 'ltr'}><StaffFile /></div>, { locale })
      await user.click(await screen.findByRole('button', { name: name(alpha) }))
      expectFile(alpha)
      if (action === 'upload') {
        await user.upload(screen.getByLabelText(picker), new File(['x'], 'permit.pdf', { type: 'application/pdf' }))
        const button = screen.getByRole('button', { name: submit })
        await user.click(button)
        expect(button).toBeDisabled()
      } else if (action === 'remove') {
        await user.click(screen.getByRole('button', { name: remove }))
        const dialog = await screen.findByRole('dialog')
        await user.click(within(dialog).getByRole('button', { name: confirm }))
      } else {
        await user.click(screen.getByRole('button', { name: download }))
      }
      expect(request.mock.calls.map(([url, init]) => [init?.method ?? 'GET', url])).toEqual([
        ['GET', expect.stringMatching(/^\/api\/hr\/staff-documents\?/)],
        ['GET', `${base}/Alpha`],
        [method, `${base}/Alpha/${path}`],
      ])

      async function switchToBeta() {
        await user.click(screen.getByRole('button', { name: name(beta) }))
        expectFile(beta)
      }
      async function finish(result: ReturnType<typeof response>) {
        await act(async () => { operation.resolve(result) })
      }
      return { switchToBeta, finish }
    }

    describe('download', () => {
      const originalURL = globalThis.URL
      const objectURL = 'blob:staff-permit'
      const create = jest.fn(() => objectURL)
      const revoke = jest.fn()
      const click = jest.fn()
      let anchorClick: jest.SpiedFunction<typeof HTMLAnchorElement.prototype.click>

      beforeEach(() => {
        create.mockClear()
        revoke.mockClear()
        click.mockClear()
        globalThis.URL = class extends originalURL {
          static createObjectURL = create
          static revokeObjectURL = revoke
        }
        anchorClick = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
          click(this.href, this.download)
        })
      })

      afterEach(() => {
        anchorClick.mockRestore()
        globalThis.URL = originalURL
      })

      function attachment(blob: () => Promise<Blob>) {
        return {
          ...response(null),
          headers: { get: (key: string) => key.toLowerCase() === 'content-disposition'
            ? 'attachment; filename="server-permit.pdf"' : null },
          blob,
        }
      }

      it.each(['fetch', 'blob'] as const)('discards Alpha bytes when Beta is selected during %s', async (stage) => {
        const view = await start('download')
        const bytes = Promise.withResolvers<Blob>()
        const blob = jest.fn(() => bytes.promise)
        if (stage === 'blob') {
          await view.finish(attachment(blob))
          expect(blob).toHaveBeenCalledTimes(1)
        }
        await view.switchToBeta()
        await act(async () => { bytes.resolve(new Blob(['x'])) })
        if (stage === 'fetch') await view.finish(attachment(blob))
        expectFile(beta)
        expect({
          bodyReads: blob.mock.calls.length,
          urlsCreated: create.mock.calls.length,
          clicks: click.mock.calls,
        }).toEqual({ bodyReads: stage === 'fetch' ? 0 : 1, urlsCreated: 0, clicks: [] })
      })

      it.each([403, 500])('keeps Beta free of late Alpha download HTTP %i alerts', async (status) => {
        const view = await start('download')
        await view.switchToBeta()
        await view.finish(response({ code: status === 403 ? 'PERMISSION_NOT_HELD' : 'INTERNAL_ERROR' }, status))
        expectFile(beta)
        expect(create).not.toHaveBeenCalled()
        expect(click).not.toHaveBeenCalled()
      })

      it('downloads the current document under the server filename and revokes its URL', async () => {
        const view = await start('download')
        const bytes = new Blob(['x'])
        await view.finish(attachment(async () => bytes))
        expectFile(alpha)
        expect(create).toHaveBeenCalledTimes(1)
        expect(create).toHaveBeenCalledWith(bytes)
        expect(click).toHaveBeenCalledTimes(1)
        expect(click).toHaveBeenCalledWith(objectURL, 'server-permit.pdf')
        expect(revoke).toHaveBeenCalledTimes(1)
        expect(revoke).toHaveBeenCalledWith(objectURL)
        expect(click.mock.invocationCallOrder[0]).toBeLessThan(revoke.mock.invocationCallOrder[0])
      })
    })

    describe.each(['upload', 'remove'] as const)('%s', (action) => {
      const success = response({ operation: action === 'upload' ? 'filed' : 'removed' })

      // The confirmation dialog checks CSS support when locking scroll in jsdom.
      const needsSupports = action === 'remove' && typeof CSS.supports !== 'function'
      beforeAll(() => {
        if (needsSupports) Object.defineProperty(CSS, 'supports', { value: () => false, configurable: true })
      })
      afterAll(() => {
        if (needsSupports) Reflect.deleteProperty(CSS, 'supports')
      })

      it('suppresses late Alpha success after switching to Beta', async () => {
        const view = await start(action)
        await view.switchToBeta()
        await view.finish(success)
        expectFile(beta)
        expect(toast.success).not.toHaveBeenCalled()
      })

      it('announces success for the current selection', async () => {
        const view = await start(action)
        await view.finish(success)
        expectFile(alpha)
        expect(toast.success).toHaveBeenCalledTimes(1)
        expect(toast.success).toHaveBeenCalledWith(action === 'upload' ? filed : removed)
      })
    })

    it.each([403, 500, 200])('reports non-JSON upload HTTP %i and enables retry', async (status) => {
      const view = await start('upload')
      await view.finish({
        ok: status === 200, status,
        json: async () => { throw new SyntaxError('Unexpected end of JSON input') },
      })
      expect(screen.getByRole('alert')).toHaveTextContent(failed)
      expect(screen.getByRole('button', { name: submit })).toBeEnabled()
      expect(toast.success).not.toHaveBeenCalled()
    })
  })

  it('never carries the local File to a different employee', async () => {
    const { input, selectBeta, second, expectOnlyReads } = await chooseLocalFile()
    await selectBeta()
    expect(input).not.toBeInTheDocument()
    await second.finish('success')
    expectOnlyReads('Beta')
    expectFile(beta)
    const next = screen.getByLabelText<HTMLInputElement>(picker)
    expect(next).not.toBe(input)
    expect(next.files).toHaveLength(0)
  })
})

describe.each(['ar', 'en'] as const)('Visible Beta file on list scope refusal (%s)', (locale) => {
  const picker = locale === 'ar' ? 'اختر ملفاً' : 'Choose a file'
  const scopeRequired = locale === 'ar'
    ? 'هذه الشاشة متاحة فقط للمستخدمين على مستوى الشركة.'
    : 'This screen is only available to company-wide users.'

  it.each(['HTTP 500', 'success'] as const)(
    'removes the detail and picker immediately and after delayed %s', async (outcome) => {
      const user = userEvent.setup()
      const initial = pendingFile(beta, true)
      const retry = pendingFile(beta, true)
      let opened = false
      const read = jest.fn(async (url: string, init?: RequestInit) => {
        if (init?.method && init.method !== 'GET') throw new Error('Read-only fixture')
        if (url.startsWith(`${base}?`)) {
          const status = new URLSearchParams(url.split('?')[1]).get('status')
          if (status === 'active') return response({ data: [beta] })
          if (status === 'all') return response({ code: 'COMPANY_SCOPE_REQUIRED' }, 403)
        }
        if (url === `${base}/Beta`) {
          if (opened) return retry.promise
          opened = true
          return initial.promise
        }
        throw new Error('Unexpected staff request')
      })
      Object.assign(globalThis, { fetch: read })
      renderWithIntl(<div dir={locale === 'ar' ? 'rtl' : 'ltr'}><StaffFile /></div>, { locale })
      const member = await screen.findByRole('button', { name: /Fixture Beta/ })
      await user.click(member)
      await initial.finish('success')
      const region = screen.getByRole('region', { name: beta.fullName })
      const input = within(region).getByLabelText<HTMLInputElement>(picker)
      const file = new File([], 'inert.pdf', { type: 'application/pdf' })
      await user.upload(input, file)
      await user.click(member)
      expect(member).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByText(locale === 'ar' ? 'جارٍ تحميل ملف الموظفين...' : 'Loading the staff file...')).toBeVisible()
      expect(screen.getByLabelText(picker)).toBe(input)
      expect(input.files?.[0]).toBe(file)

      const detailState = () => ({
        detailPresent: screen.queryByRole('region', { name: beta.fullName }) !== null,
        pickerPresent: screen.queryByLabelText(picker) !== null,
        originalInputAttached: input.isConnected,
      })
      await user.selectOptions(screen.getByRole('combobox'), 'all')
      expect(await screen.findByText(scopeRequired)).toBeVisible()
      const onRefusal = detailState()
      await retry.finish(outcome)
      expect(screen.getByText(scopeRequired)).toBeVisible()
      expect(read.mock.calls.map(([url, init]) => [init?.method ?? 'GET', url])).toEqual([
        ['GET', expect.stringContaining(`${base}?`)],
        ['GET', `${base}/Beta`],
        ['GET', `${base}/Beta`],
        ['GET', expect.stringContaining(`${base}?`)],
      ])
      const cleared = { detailPresent: false, pickerPresent: false, originalInputAttached: false }
      expect({ onRefusal, afterRetry: detailState() }).toEqual({ onRefusal: cleared, afterRetry: cleared })
    },
  )
})

it('keeps the selected Beta picker and local File after a list filter HTTP 500', async () => {
  const user = userEvent.setup()
  const detail = pendingFile(beta, true)
  const read = jest.fn(async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') throw new Error('Read-only fixture')
    if (url === `${base}/Beta`) return detail.promise
    if (url.startsWith(`${base}?`)) {
      const status = new URLSearchParams(url.split('?')[1]).get('status')
      if (status === 'active') return response({ data: [beta] })
      if (status === 'all') return response({ code: 'INTERNAL_ERROR' }, 500)
    }
    throw new Error('Unexpected staff request')
  })
  Object.assign(globalThis, { fetch: read })
  renderWithIntl(<StaffFile />, { locale: 'en' })
  await user.click(await screen.findByRole('button', { name: 'Fixture Beta Active' }))
  await detail.finish('success')
  const region = screen.getByRole('region', { name: beta.fullName })
  const input = within(region).getByLabelText<HTMLInputElement>('Choose a file')
  const file = new File([], 'inert.pdf', { type: 'application/pdf' })
  await user.upload(input, file)
  expect(input.files?.[0]).toBe(file)

  await user.selectOptions(screen.getByRole('combobox', { name: 'Staff member' }), 'all')
  const alert = await screen.findByRole('alert')
  expect(alert).toBeVisible()
  expect(alert).toHaveTextContent('The staff file could not be loaded.')
  expect(read.mock.calls.map(([url, init]) => [init?.method ?? 'GET', url])).toEqual([
    ['GET', expect.stringContaining(`${base}?`)],
    ['GET', `${base}/Beta`],
    ['GET', expect.stringMatching(/^\/api\/hr\/staff-documents\?.*\bstatus=all\b/)],
  ])
  expect(input).toBeInTheDocument()
  const retained = screen.getByRole('region', { name: beta.fullName })
  expect(within(retained).getByLabelText('Choose a file')).toBe(input)
  expect(input.files?.[0]).toBe(file)
})

it.each([403, 500] as const)(
  'handles a non-JSON list HTTP %i while Beta detail refresh is pending', async (status) => {
    const user = userEvent.setup()
    const initial = pendingFile(beta, true)
    const retry = pendingFile(beta, true)
    const read = jest.fn(async (_url: string, _init?: RequestInit): Promise<ReturnType<typeof response>> => {
      throw new Error('Unexpected staff request')
    })
      .mockResolvedValueOnce(response({ data: [beta] }))
      .mockImplementationOnce(() => initial.promise)
      .mockImplementationOnce(() => retry.promise)
      .mockResolvedValueOnce({
        ok: false,
        status,
        json: async () => { throw new SyntaxError('Unexpected end of JSON input') },
      })
    Object.assign(globalThis, { fetch: read })
    renderWithIntl(<StaffFile />, { locale: 'en' })
    const member = await screen.findByRole('button', { name: 'Fixture Beta Active' })
    await user.click(member)
    await initial.finish('success')
    const region = screen.getByRole('region', { name: beta.fullName })
    const input = within(region).getByLabelText('Choose a file')
    expect(input).toBeVisible()
    await user.click(member)
    expect(screen.getByText('Loading the staff file...')).toBeVisible()
    expect(screen.getByLabelText('Choose a file')).toBe(input)

    const detailState = () => ({
      detailPresent: screen.queryByRole('region', { name: beta.fullName }) !== null,
      pickerPresent: screen.queryByLabelText('Choose a file') !== null,
      originalInputAttached: input.isConnected,
    })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Staff member' }), 'all')
    const alert = await screen.findByRole('alert')
    expect(alert).toBeVisible()
    expect(alert).toHaveTextContent(/\S/)
    const onListFailure = detailState()
    await retry.finish('success')
    expect(screen.getByRole('alert')).toBeVisible()
    expect(read.mock.calls.map(([url, init]) => [init?.method ?? 'GET', url])).toEqual([
      ['GET', expect.stringContaining(`${base}?`)],
      ['GET', `${base}/Beta`],
      ['GET', `${base}/Beta`],
      ['GET', expect.stringMatching(/^\/api\/hr\/staff-documents\?.*\bstatus=all\b/)],
    ])
    const retained = status === 500
    const expected = { detailPresent: retained, pickerPresent: retained, originalInputAttached: retained }
    expect({ onListFailure, afterSuccess: detailState() }).toEqual({ onListFailure: expected, afterSuccess: expected })
    if (retained) expect(screen.getByLabelText('Choose a file')).toBe(input)
  },
)

describe('Staff list recovery with a visible selection', () => {
  const picker = 'Choose a file'
  const betaButton = { name: 'Fixture Beta Active' }

  async function openBeta(listFailure: ReturnType<typeof response>) {
    const user = userEvent.setup()
    const operation = Promise.withResolvers<ReturnType<typeof response>>()
    const detail = jest.fn(() => response({
      staff: beta,
      asOfDate: '2026-12-30',
      timeZone: 'Asia/Kuwait',
      documents: [{ documentType: 'residence_permit', status: 'missing', document: null }],
    }))
    const request = jest.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      if (method === 'POST' && url === `${base}/Beta/upload`) return operation.promise
      if (method === 'GET' && url === `${base}/Beta`) return detail()
      if (method === 'GET' && url.startsWith(`${base}?`)) {
        const filter = new URLSearchParams(url.split('?')[1]).get('status')
        if (filter === 'active') return response({ data: [alpha, beta] })
        if (filter === 'all') return listFailure
      }
      throw new Error('Unexpected fixture request')
    })
    Object.assign(globalThis, { fetch: request })
    renderWithIntl(<StaffFile />, { locale: 'en' })
    await user.click(await screen.findByRole('button', betaButton))
    const region = await screen.findByRole('region', { name: beta.fullName })
    const input = within(region).getByLabelText<HTMLInputElement>(picker)
    const file = new File([], 'inert.pdf', { type: 'application/pdf' })
    await user.upload(input, file)
    expect(input.files?.[0]).toBe(file)
    expect(detail).toHaveBeenCalledTimes(1)
    const filter = screen.getByRole('combobox', { name: 'Staff member' })

    async function startOperation() {
      await user.click(within(region).getByRole('button', { name: 'File the document' }))
      expect(request).toHaveBeenCalledTimes(3)
      expect(request).toHaveBeenLastCalledWith(`${base}/Beta/upload`, expect.objectContaining({ method: 'POST' }))
      expect(detail).toHaveBeenCalledTimes(1)
    }

    async function completeOperation() {
      await act(async () => { operation.resolve(response({ operation: 'filed' })) })
    }

    async function failList() {
      await user.selectOptions(filter, 'all')
      expect(await screen.findByRole('alert')).toBeVisible()
      expect(detail).toHaveBeenCalledTimes(1)
    }

    async function restoreList() {
      await user.selectOptions(filter, 'active')
      await screen.findByRole('button', betaButton)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    }

    return { user, detail, input, file, operation, startOperation, completeOperation, failList, restoreList }
  }

  const refusal = response({ code: 'COMPANY_SCOPE_REQUIRED' }, 403)

  it('refreshes Beta on completion while the same selection remains valid', async () => {
    const view = await openBeta(refusal)
    await view.startOperation()
    await view.completeOperation()
    expect(view.detail).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('region', { name: beta.fullName })).toBeVisible()
  })

  it('does not reload a retired selection on late completion before an explicit choice', async () => {
    const view = await openBeta(refusal)
    await view.startOperation()
    await view.failList()
    expect(screen.getByRole('alert')).toHaveTextContent('This screen is only available to company-wide users.')
    expect(view.input).not.toBeInTheDocument()
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
    await view.completeOperation()
    expect({
      detailReads: view.detail.mock.calls.length,
      detailVisible: screen.queryByRole('region') !== null,
      pickerVisible: screen.queryByLabelText(picker) !== null,
    }).toEqual({ detailReads: 1, detailVisible: false, pickerVisible: false })
    await view.restoreList()
    expect(view.detail).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
    await view.user.click(screen.getByRole('button', betaButton))
    expect(await screen.findByRole('region', { name: beta.fullName })).toBeVisible()
    expect(view.detail).toHaveBeenCalledTimes(2)
    expect(screen.getByLabelText<HTMLInputElement>(picker).files).toHaveLength(0)
  })

  it.each([403, 500] as const)('handles rows and picker after a non-JSON list %i and permits a fresh read', async (status) => {
    const view = await openBeta({
      ok: false,
      status,
      json: async () => { throw new SyntaxError('Unexpected end of JSON input') },
    })
    await view.failList()
    const onFailure = {
      alpha: !!screen.queryByRole('button', { name: 'Fixture Alpha Active' }),
      beta: !!screen.queryByRole('button', { ...betaButton, pressed: true }),
      samePicker: screen.queryByLabelText(picker) === view.input,
    }
    if (status === 500) {
      expect(view.input).toBeVisible()
      expect(view.input.files?.[0]).toBe(view.file)
    } else {
      expect(screen.queryByRole('region')).not.toBeInTheDocument()
      expect(screen.queryByLabelText(picker)).not.toBeInTheDocument()
    }
    await view.restoreList()
    expect(view.detail).toHaveBeenCalledTimes(1)
    await view.user.click(screen.getByRole('button', betaButton))
    expect(view.detail).toHaveBeenCalledTimes(2)
    expect(await screen.findByRole('region', { name: beta.fullName })).toBeVisible()
    const retained = status === 500
    expect(onFailure).toEqual({ alpha: retained, beta: retained, samePicker: retained })
  })

  describe('Staff refusal ordering', () => {
    async function refuseBetaRetry() {
      const view = await openBeta(refusal)
      await view.startOperation()
      view.detail.mockReturnValueOnce(response({ code: 'PERMISSION_NOT_HELD' }, 403))
      await view.user.click(screen.getByRole('button', { ...betaButton, pressed: true }))
      expect(view.detail).toHaveBeenCalledTimes(2)
      expect(await screen.findByRole('alert')).toHaveTextContent('You do not have the permission to open the staff file.')
      expect(screen.queryByRole('region')).not.toBeInTheDocument()
      expect(screen.queryByLabelText(picker)).not.toBeInTheDocument()
      return view
    }

    it('does not reopen Beta on late completion after a manual detail retry was refused', async () => {
      const view = await refuseBetaRetry()
      await view.completeOperation()
      expect({
        detailReads: view.detail.mock.calls.length,
        alertVisible: screen.queryByRole('alert') !== null,
        detailVisible: screen.queryByRole('region') !== null,
        pickerVisible: screen.queryByLabelText(picker) !== null,
      }).toEqual({ detailReads: 2, alertVisible: true, detailVisible: false, pickerVisible: false })
    })

    it('allows a new explicit Beta retry to succeed after the detail refusal', async () => {
      const view = await refuseBetaRetry()
      await view.user.click(screen.getByRole('button', betaButton))
      expect(view.detail).toHaveBeenCalledTimes(3)
      const region = await screen.findByRole('region', { name: beta.fullName })
      expect(within(region).getByLabelText(picker)).toBeVisible()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      await view.completeOperation()
      expect(screen.getByRole('region', { name: beta.fullName })).toBeVisible()
    })

    describe('operation ownership after a same-person retry', () => {
      const conflict = response({ code: 'DOCUMENT_CONFLICT' }, 409)

      describe.each(['list', 'detail'] as const)('after %s refusal', (source) => {
        it.each(['success', 'rejection', 'conflict'] as const)(
          'ignores the old operation’s %s after explicit recovery', async (outcome) => {
            const view = source === 'detail' ? await refuseBetaRetry() : await openBeta(refusal)
            if (source === 'list') {
              await view.startOperation()
              await view.failList()
              expect(screen.queryByRole('region')).not.toBeInTheDocument()
              await view.restoreList()
            }
            expect(view.input).not.toBeInTheDocument()
            await view.user.click(screen.getByRole('button', betaButton))
            const reads = source === 'detail' ? 3 : 2
            expect(view.detail).toHaveBeenCalledTimes(reads)
            const region = await screen.findByRole('region', { name: beta.fullName })
            const recovered = within(region).getByLabelText(picker)
            expect(recovered).toBeVisible()
            expect(screen.queryByRole('alert')).not.toBeInTheDocument()

            if (outcome === 'success') await view.completeOperation()
            else if (outcome === 'conflict') await act(async () => { view.operation.resolve(conflict) })
            else await act(async () => { view.operation.reject(new Error('Synthetic operation failure')) })

            expect(screen.getByLabelText(picker)).toBe(recovered)
            expect({
              detailReads: view.detail.mock.calls.length,
              alerts: screen.queryAllByRole('alert').map((alert) => alert.textContent),
            }).toEqual({ detailReads: reads, alerts: [] })
          },
        )
      })

      it('reloads and reports a live conflict after a successful retry without refusal', async () => {
        const view = await openBeta(refusal)
        await view.startOperation()
        await view.user.click(screen.getByRole('button', { ...betaButton, pressed: true }))
        expect(view.detail).toHaveBeenCalledTimes(2)
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
        await act(async () => { view.operation.resolve(conflict) })
        expect(view.detail).toHaveBeenCalledTimes(3)
        expect(screen.getByRole('alert')).toHaveTextContent('The document was changed by somebody else. The file was reloaded.')
      })
    })

    it('keeps stale initial rows out after a newer list filter is refused', async () => {
      const user = userEvent.setup()
      const initial = Promise.withResolvers<ReturnType<typeof response>>()
      const filters: string[] = []
      const read = jest.fn(async (url: string, init?: RequestInit) => {
        if ((init?.method ?? 'GET') !== 'GET' || !url.startsWith(`${base}?`)) {
          throw new Error('Unexpected fixture request')
        }
        const filter = new URLSearchParams(url.split('?')[1]).get('status') ?? ''
        filters.push(filter)
        if (filter === 'active') return initial.promise
        if (filter === 'all') return refusal
        throw new Error('Unexpected list filter')
      })
      Object.assign(globalThis, { fetch: read })
      renderWithIntl(<StaffFile />, { locale: 'en' })
      expect(filters).toEqual(['active'])
      expect(screen.getByText('Loading the staff file...')).toBeVisible()
      const filter = screen.getByRole('combobox', { name: 'Staff member' })
      await user.selectOptions(filter, 'all')
      expect(filters).toEqual(['active', 'all'])
      expect(await screen.findByRole('alert')).toHaveTextContent('This screen is only available to company-wide users.')
      expect(screen.queryByRole('button', betaButton)).not.toBeInTheDocument()
      await act(async () => { initial.resolve(response({ data: [alpha, beta] })) })
      expect(read).toHaveBeenCalledTimes(2)
      expect(filter).toHaveValue('all')
      expect(screen.getByRole('alert')).toBeVisible()
      expect(screen.queryAllByRole('button', { name: /^Fixture (Alpha|Beta) Active$/ })).toHaveLength(0)
    })
  })
})

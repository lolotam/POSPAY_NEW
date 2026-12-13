import * as React from 'react'
import { screen, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

// jsdom has no Web Animations API and no performance entries; ui-sdk checks them.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

// Importing the barrel (`@/components/ui`) transitively evaluates `connection-status` -> `useWebSocket` -> `next-auth/react` (ESM).
jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

import { Pagination } from '@/components/ui/pagination'
import { Pagination as BarrelPagination } from '@/components/ui'

function getPageNumberButtons(nav: HTMLElement) {
  return within(nav)
    .getAllByRole('button')
    .filter((btn) => /^\d+$/.test(btn.textContent?.trim() ?? ''))
}

describe('Pagination on ui-sdk', () => {
  it('exports Pagination identically from direct and barrel entry points', () => {
    expect(BarrelPagination).toBe(Pagination)
  })

  it('returns null for falsy total (0 or NaN)', () => {
    const { container, rerender } = renderWithIntl(
      <Pagination
        page={1}
        pageSize={25}
        total={0}
        totalPages={1}
        onPageChange={jest.fn()}
      />,
    )
    expect(container.firstChild).toBeNull()

    rerender(
      <Pagination
        page={1}
        pageSize={25}
        total={Number.NaN}
        totalPages={1}
        onPageChange={jest.fn()}
      />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('renders single page with all endpoint buttons natively disabled and out of tab order', async () => {
    const user = userEvent.setup()
    const onPageChange = jest.fn()

    renderWithIntl(
      <div>
        <button type="button">Before</button>
        <Pagination
          page={1}
          pageSize={25}
          total={10}
          totalPages={1}
          onPageChange={onPageChange}
          onPageSizeChange={jest.fn()}
        />
        <button type="button">After</button>
      </div>,
    )

    const nav = screen.getByRole('navigation', { name: 'Pagination' })
    expect(within(nav).getByRole('list')).toBeInTheDocument()

    const firstBtn = within(nav).getByRole('button', { name: 'First page' })
    const prevBtn = within(nav).getByRole('button', { name: 'Previous page' })
    const nextBtn = within(nav).getByRole('button', { name: 'Next page' })
    const lastBtn = within(nav).getByRole('button', { name: 'Last page' })
    const page1Btn = within(nav).getByRole('button', { name: '1' })

    expect(firstBtn).toBeDisabled()
    expect(prevBtn).toBeDisabled()
    expect(nextBtn).toBeDisabled()
    expect(lastBtn).toBeDisabled()
    expect(page1Btn).toHaveAttribute('aria-current', 'page')

    // Disabled endpoints must not be reachable via Tab
    const beforeBtn = screen.getByRole('button', { name: 'Before' })
    beforeBtn.focus()
    await user.tab()
    expect(document.activeElement).toBe(page1Btn)
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Per page:' }))
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }))

    await user.click(firstBtn)
    await user.click(prevBtn)
    await user.click(nextBtn)
    await user.click(lastBtn)
    expect(onPageChange).not.toHaveBeenCalled()
  })

  it('shows all pages when totalPages <= 7 with no ellipsis', () => {
    renderWithIntl(
      <Pagination
        page={4}
        pageSize={10}
        total={70}
        totalPages={7}
        onPageChange={jest.fn()}
      />,
    )

    const nav = screen.getByRole('navigation', { name: 'Pagination' })
    const numbers = getPageNumberButtons(nav).map((b) => b.textContent?.trim())
    expect(numbers).toEqual(['1', '2', '3', '4', '5', '6', '7'])
    expect(within(nav).queryByText('...')).toBeNull()
  })

  it('preserves legacy page-window rules for > 7 pages (start edge, middle, end edge)', () => {
    const { rerender } = renderWithIntl(
      <Pagination
        page={1}
        pageSize={10}
        total={100}
        totalPages={10}
        onPageChange={jest.fn()}
      />,
    )

    const nav = screen.getByRole('navigation', { name: 'Pagination' })
    expect(getPageNumberButtons(nav).map((b) => b.textContent?.trim())).toEqual(['1', '2', '10'])
    expect(within(nav).getAllByText('...')).toHaveLength(1)

    rerender(
      <Pagination
        page={3}
        pageSize={10}
        total={100}
        totalPages={10}
        onPageChange={jest.fn()}
      />,
    )
    expect(getPageNumberButtons(nav).map((b) => b.textContent?.trim())).toEqual(['1', '2', '3', '4', '10'])
    expect(within(nav).getAllByText('...')).toHaveLength(1)

    rerender(
      <Pagination
        page={5}
        pageSize={10}
        total={100}
        totalPages={10}
        onPageChange={jest.fn()}
      />,
    )
    expect(getPageNumberButtons(nav).map((b) => b.textContent?.trim())).toEqual(['1', '4', '5', '6', '10'])
    expect(within(nav).getAllByText('...')).toHaveLength(2)

    rerender(
      <Pagination
        page={8}
        pageSize={10}
        total={100}
        totalPages={10}
        onPageChange={jest.fn()}
      />,
    )
    expect(getPageNumberButtons(nav).map((b) => b.textContent?.trim())).toEqual(['1', '7', '8', '9', '10'])
    expect(within(nav).getAllByText('...')).toHaveLength(1)

    rerender(
      <Pagination
        page={10}
        pageSize={10}
        total={100}
        totalPages={10}
        onPageChange={jest.fn()}
      />,
    )
    expect(getPageNumberButtons(nav).map((b) => b.textContent?.trim())).toEqual(['1', '9', '10'])
    expect(within(nav).getAllByText('...')).toHaveLength(1)
  })

  it('formats partial last page and locale numbers in info text and respects showInfo=false', () => {
    const { rerender } = renderWithIntl(
      <Pagination
        page={3}
        pageSize={25}
        total={55}
        totalPages={3}
        onPageChange={jest.fn()}
      />,
    )

    expect(screen.getByText('51-55 / 55')).toBeInTheDocument()

    rerender(
      <Pagination
        page={1}
        pageSize={25}
        total={12345}
        totalPages={494}
        onPageChange={jest.fn()}
      />,
    )
    expect(screen.getByText(`1-25 / ${(12345).toLocaleString()}`)).toBeInTheDocument()

    rerender(
      <Pagination
        page={1}
        pageSize={25}
        total={12345}
        totalPages={494}
        showInfo={false}
        onPageChange={jest.fn()}
      />,
    )
    expect(screen.queryByText(/1-25/)).toBeNull()
  })

  it('uses caller totalPages even when inconsistent with total / pageSize', async () => {
    const user = userEvent.setup()
    const onPageChange = jest.fn()

    renderWithIntl(
      <Pagination
        page={2}
        pageSize={25}
        total={100}
        totalPages={6}
        onPageChange={onPageChange}
      />,
    )

    const nav = screen.getByRole('navigation', { name: 'Pagination' })
    expect(getPageNumberButtons(nav).map((b) => b.textContent?.trim())).toEqual(['1', '2', '3', '4', '5', '6'])
    expect(screen.getByText('2 / 6')).toBeInTheDocument()

    await user.click(within(nav).getByRole('button', { name: 'Last page' }))
    expect(onPageChange).toHaveBeenCalledTimes(1)
    expect(onPageChange.mock.calls[0]).toEqual([6])
  })

  it('invokes onPageChange exactly once with a single number for first, prev, next, last, and other pages', async () => {
    const user = userEvent.setup()
    const onPageChange = jest.fn()

    renderWithIntl(
      <Pagination
        page={3}
        pageSize={25}
        total={150}
        totalPages={6}
        onPageChange={onPageChange}
      />,
    )

    const nav = screen.getByRole('navigation', { name: 'Pagination' })

    await user.click(within(nav).getByRole('button', { name: 'First page' }))
    expect(onPageChange).toHaveBeenLastCalledWith(1)
    expect(onPageChange.mock.calls[0]).toHaveLength(1)

    await user.click(within(nav).getByRole('button', { name: 'Previous page' }))
    expect(onPageChange).toHaveBeenLastCalledWith(2)
    expect(onPageChange.mock.calls[1]).toHaveLength(1)

    await user.click(within(nav).getByRole('button', { name: 'Next page' }))
    expect(onPageChange).toHaveBeenLastCalledWith(4)
    expect(onPageChange.mock.calls[2]).toHaveLength(1)

    await user.click(within(nav).getByRole('button', { name: 'Last page' }))
    expect(onPageChange).toHaveBeenLastCalledWith(6)
    expect(onPageChange.mock.calls[3]).toHaveLength(1)

    await user.click(within(nav).getByRole('button', { name: '5' }))
    expect(onPageChange).toHaveBeenLastCalledWith(5)
    expect(onPageChange.mock.calls[4]).toHaveLength(1)

    expect(onPageChange).toHaveBeenCalledTimes(5)
  })

  it('invokes onPageChange exactly once with current page when clicking or activating the active page', async () => {
    const user = userEvent.setup()
    const onPageChange = jest.fn()

    renderWithIntl(
      <Pagination
        page={2}
        pageSize={25}
        total={150}
        totalPages={6}
        onPageChange={onPageChange}
      />,
    )

    const currentBtn = screen.getByRole('button', { name: '2' })
    expect(currentBtn).toHaveAttribute('aria-current', 'page')

    await user.click(currentBtn)
    expect(onPageChange).toHaveBeenCalledTimes(1)
    expect(onPageChange.mock.calls[0]).toEqual([2])

    currentBtn.focus()
    await user.keyboard('{Enter}')
    expect(onPageChange).toHaveBeenCalledTimes(2)
    expect(onPageChange.mock.calls[1]).toEqual([2])
  })

  it('handles disabled endpoints on first and last page and skips them in tab order', async () => {
    const user = userEvent.setup()
    const onPageChange = jest.fn()

    const { rerender } = renderWithIntl(
      <div>
        <button type="button">Before</button>
        <Pagination
          page={1}
          pageSize={25}
          total={150}
          totalPages={6}
          onPageChange={onPageChange}
        />
        <button type="button">After</button>
      </div>,
    )

    const firstBtn = screen.getByRole('button', { name: 'First page' })
    const prevBtn = screen.getByRole('button', { name: 'Previous page' })
    const nextBtn = screen.getByRole('button', { name: 'Next page' })
    const lastBtn = screen.getByRole('button', { name: 'Last page' })

    expect(firstBtn).toBeDisabled()
    expect(prevBtn).toBeDisabled()
    expect(nextBtn).toBeEnabled()
    expect(lastBtn).toBeEnabled()

    await user.click(firstBtn)
    await user.click(prevBtn)
    expect(onPageChange).not.toHaveBeenCalled()

    screen.getByRole('button', { name: 'Before' }).focus()
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '1' }))

    rerender(
      <div>
        <button type="button">Before</button>
        <Pagination
          page={6}
          pageSize={25}
          total={150}
          totalPages={6}
          onPageChange={onPageChange}
        />
        <button type="button">After</button>
      </div>,
    )

    expect(firstBtn).toBeEnabled()
    expect(prevBtn).toBeEnabled()
    expect(nextBtn).toBeDisabled()
    expect(lastBtn).toBeDisabled()

    await user.click(nextBtn)
    await user.click(lastBtn)
    expect(onPageChange).not.toHaveBeenCalled()

    screen.getByRole('button', { name: '6' }).focus()
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }))
  })

  it('renders page-size picker with defaults, custom options, no implicit page reset, and hides when disabled or missing callback', async () => {
    const user = userEvent.setup()
    const onPageChange = jest.fn()
    const onPageSizeChange = jest.fn()

    const { rerender } = renderWithIntl(
      <Pagination
        page={2}
        pageSize={25}
        total={150}
        totalPages={6}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />,
    )

    const select = screen.getByRole('combobox', { name: 'Per page:' })
    expect(select).toHaveTextContent('25')
    select.focus()
    await user.keyboard('{Enter}')
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['25', '50', '100'])

    await user.keyboard('{ArrowDown}{Enter}')
    expect(select).toHaveFocus()
    expect(onPageSizeChange).toHaveBeenCalledTimes(1)
    expect(onPageSizeChange.mock.calls[0]).toEqual([50])
    expect(onPageChange).not.toHaveBeenCalled()

    rerender(
      <Pagination
        page={2}
        pageSize={20}
        total={150}
        totalPages={8}
        pageSizeOptions={[10, 20, 40]}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />,
    )
    expect(select).toHaveTextContent('20')
    await user.click(select)
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['10', '20', '40'])
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(select).toHaveFocus()

    rerender(
      <Pagination
        page={2}
        pageSize={25}
        total={150}
        totalPages={6}
        showPageSize={false}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />,
    )
    expect(screen.queryByLabelText('Per page:')).toBeNull()

    rerender(
      <Pagination
        page={2}
        pageSize={25}
        total={150}
        totalPages={6}
        showPageSize={true}
        onPageChange={onPageChange}
      />,
    )
    expect(screen.queryByLabelText('Per page:')).toBeNull()
  })

  it('gives two pagers on the same page distinct per-instance label and select IDs', () => {
    renderWithIntl(
      <div>
        <Pagination
          page={1}
          pageSize={25}
          total={100}
          totalPages={4}
          onPageChange={jest.fn()}
          onPageSizeChange={jest.fn()}
        />
        <Pagination
          page={2}
          pageSize={50}
          total={200}
          totalPages={4}
          onPageChange={jest.fn()}
          onPageSizeChange={jest.fn()}
        />
      </div>,
    )

    const selects = screen.getAllByLabelText('Per page:')
    expect(selects).toHaveLength(2)
    expect(selects[0].id).toBeTruthy()
    expect(selects[1].id).toBeTruthy()
    expect(selects[0].id).not.toBe(selects[1].id)

    const labels = screen.getAllByText('Per page:')
    expect(labels[0].id).not.toBe(labels[1].id)
    expect(selects[0]).toHaveAttribute('aria-labelledby', labels[0].id)
    expect(selects[1]).toHaveAttribute('aria-labelledby', labels[1].id)
  })

  it('does not submit a surrounding <form> when clicking any pager button and sets type="button"', async () => {
    const user = userEvent.setup()
    const onSubmit = jest.fn((e: React.FormEvent) => e.preventDefault())
    const onPageChange = jest.fn()

    renderWithIntl(
      <form onSubmit={onSubmit}>
        <Pagination
          page={3}
          pageSize={25}
          total={150}
          totalPages={6}
          onPageChange={onPageChange}
        />
      </form>,
    )

    const buttons = screen.getAllByRole('button')
    expect(buttons.length).toBeGreaterThan(0)
    for (const button of buttons) {
      expect(button).toHaveAttribute('type', 'button')
      await user.click(button)
    }

    expect(onSubmit).not.toHaveBeenCalled()
    expect(onPageChange).toHaveBeenCalledTimes(buttons.length)
  })

  it('wraps the whole mobile fraction and range text in <bdi dir="ltr"> and mirrors directional icons in RTL', () => {
    const { container } = renderWithIntl(
      <div dir="rtl">
        <Pagination
          page={2}
          pageSize={25}
          total={150}
          totalPages={6}
          onPageChange={jest.fn()}
          className="custom-pager"
        />
      </div>,
    )

    const bdis = Array.from(container.querySelectorAll('bdi'))
    expect(bdis).toHaveLength(2)
    for (const bdi of bdis) {
      expect(bdi).toHaveAttribute('dir', 'ltr')
    }
    expect(bdis[0].textContent?.trim()).toBe('26-50 / 150')
    expect(bdis[1].textContent?.trim()).toBe('2 / 6')

    const nav = screen.getByRole('navigation', { name: 'Pagination' })
    const stepButtons = [
      within(nav).getByRole('button', { name: 'First page' }),
      within(nav).getByRole('button', { name: 'Previous page' }),
      within(nav).getByRole('button', { name: 'Next page' }),
      within(nav).getByRole('button', { name: 'Last page' }),
    ]
    for (const btn of stepButtons) {
      const svg = btn.querySelector('svg')
      expect(svg).not.toBeNull()
      expect(svg).toHaveAttribute('aria-hidden', 'true')
      expect(svg).toHaveClass('rtl:rotate-180')
      expect(btn).toHaveClass('min-w-[44px]', 'min-h-[44px]')
    }

    // Outer layout keeps caller className
    expect(container.querySelector('.custom-pager')).toBeInTheDocument()
  })

  it('renders Arabic translations when locale is ar', () => {
    renderWithIntl(
      <div dir="rtl">
        <Pagination
          page={2}
          pageSize={25}
          total={150}
          totalPages={6}
          onPageChange={jest.fn()}
          onPageSizeChange={jest.fn()}
        />
      </div>,
      { locale: 'ar' },
    )

    expect(screen.getByRole('navigation', { name: 'ترقيم الصفحات' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'الصفحة التالية' })).toBeInTheDocument()
    expect(screen.getByText('في الصفحة:')).toBeInTheDocument()

    expect(screen.queryByRole('navigation', { name: 'Pagination' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument()
    expect(screen.queryByText('Per page:')).not.toBeInTheDocument()
  })
})

describe('Pagination through the shared formatting layer (station 2.7)', () => {
  it('groups the counts of the pager with the language of the screen and not with the default locale of the runtime', () => {
    // The runtime of the browser groups a number with its own locale; the
    // pager reads its counts through the shared layer, so the language of the
    // screen decides the grouping.
    const runtimeLocale = jest
      .spyOn(Number.prototype, 'toLocaleString')
      .mockImplementation(() => '9.999.999')

    try {
      renderWithIntl(
        <Pagination
          page={2}
          pageSize={25}
          total={1234567}
          totalPages={49383}
          onPageChange={jest.fn()}
        />,
        { locale: 'ar' },
      )

      expect(screen.getByText('26-50 / 1,234,567')).toBeInTheDocument()
    } finally {
      runtimeLocale.mockRestore()
    }
  })

  it('keeps the page indexes numeric and raw', () => {
    renderWithIntl(
      <Pagination
        page={2}
        pageSize={25}
        total={150}
        totalPages={6}
        onPageChange={jest.fn()}
      />,
      { locale: 'ar' },
    )

    const nav = screen.getByRole('navigation', { name: 'ترقيم الصفحات' })
    expect(getPageNumberButtons(nav).map((b) => b.textContent?.trim())).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
    ])
  })
})

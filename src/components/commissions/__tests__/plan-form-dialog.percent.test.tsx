/**
 * The dialog of a commission plan asks for the percentage of its rule
 * (QA, station 4.4).
 *
 * The percentage is required: the dialog refuses to save a plan without one,
 * and it says so in the language of the reader.
 */

import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  PlanFormDialog,
  type PlanFormValues,
} from '@/components/commissions/plan-form-dialog'

/** The name of the plan, as the reader types it. */
async function typeName(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.type(screen.getByLabelText(/^(Name|الاسم)/), 'Plan')
}

/** The percentage of the rule, as the reader types it. */
async function typePercent(
  user: ReturnType<typeof userEvent.setup>,
  value: string,
): Promise<void> {
  await user.type(screen.getByLabelText(/^(Percent|النسبة المئوية)/), value)
}

describe('the dialog of a commission plan', () => {
  beforeAll(() => {
    // jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint
    // entries, and element geometry: the ui-sdk Dialog reads them.
    Element.prototype.getAnimations = () => []
    HTMLElement.prototype.checkVisibility = function checkVisibility() {
      if (this.closest('[hidden]')) return false
      const style = getComputedStyle(this)
      return style.display !== 'none' && style.visibility !== 'hidden'
    }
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

  it('refuses to save a plan without a percentage', async () => {
    const user = userEvent.setup({ delay: null })
    const onSubmit = jest.fn<void, [PlanFormValues]>()

    renderWithIntl(
      <PlanFormDialog
        open
        plan={null}
        submitting={false}
        error={null}
        onOpenChange={() => {}}
        onSubmit={onSubmit}
      />,
    )

    await typeName(user)
    await user.click(screen.getByRole('button', { name: /^(Create|إنشاء)/ }))

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('The percentage is required')
  })

  it('says in Arabic that the percentage is required', async () => {
    const user = userEvent.setup({ delay: null })
    const onSubmit = jest.fn<void, [PlanFormValues]>()

    renderWithIntl(
      <PlanFormDialog
        open
        plan={null}
        submitting={false}
        error={null}
        onOpenChange={() => {}}
        onSubmit={onSubmit}
      />,
      { locale: 'ar' },
    )

    await typeName(user)
    await user.click(screen.getByRole('button', { name: /^(Create|إنشاء)/ }))

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('النسبة المئوية مطلوبة')
  })

  it('saves the plan with the percentage the person typed', async () => {
    const user = userEvent.setup({ delay: null })
    const onSubmit = jest.fn<void, [PlanFormValues]>()

    renderWithIntl(
      <PlanFormDialog
        open
        plan={null}
        submitting={false}
        error={null}
        onOpenChange={() => {}}
        onSubmit={onSubmit}
      />,
    )

    await typeName(user)
    await typePercent(user, '12.5')
    await user.click(screen.getByRole('button', { name: /^(Create|إنشاء)/ }))

    expect(onSubmit).toHaveBeenCalledTimes(1)
    const values = onSubmit.mock.calls[0][0]
    expect(values.plan.base).toEqual({ enabled: true, calc: { kind: 'PCT', bps: 1250 } })
  })
})

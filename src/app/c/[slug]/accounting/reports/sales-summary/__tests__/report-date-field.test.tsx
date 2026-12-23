import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { ReportDateField } from '../ReportDateField'

/**
 * The date field of the sales report (2.7-gap item 1).
 *
 * The day is written and read in the pattern of the tenant, not in the
 * pattern of the language of the screen. The screen of the report is English
 * in one case and Arabic in the other, and the tenant writes its dates with
 * a pattern of its own in both.
 */

const BASE_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
  timezone: 'Asia/Kuwait',
}

function renderField(
  { locale, dateFormat, value = '2026-12-05', onChange = jest.fn(), onInvalid = jest.fn() }: {
    locale: 'en' | 'ar'
    dateFormat: string
    value?: string | null
    onChange?: (value: string | null) => void
    onInvalid?: (invalid: boolean) => void
  },
) {
  renderWithIntl(
    <CompanyContextProvider value={{ ...BASE_COMPANY, dateFormat }}>
      <ReportDateField
        id="sales-summary-from"
        label="From date"
        value={value}
        onChange={onChange}
        onInvalid={onInvalid}
        today="2026-12-05"
        locale={locale === 'ar' ? 'ar-KW-u-nu-latn' : 'en-US'}
        timeZone="Asia/Kuwait"
      />
    </CompanyContextProvider>,
    { locale },
  )
  return { onChange, onInvalid }
}

describe('the date field of the sales report (2.7-gap item 1)', () => {
  it('shows the day in the pattern of the tenant on an English screen', () => {
    renderField({ locale: 'en', dateFormat: 'YYYY-MM-DD' })

    expect(screen.getByLabelText('From date')).toHaveValue('2026-12-05')
  })

  it('shows the day in the pattern of the tenant on an Arabic screen, with Latin digits', () => {
    renderField({ locale: 'ar', dateFormat: 'DD.MM.YYYY' })

    expect(screen.getByLabelText('From date')).toHaveValue('05.12.2026')
  })

  it('reads the day the tenant writes', async () => {
    const user = userEvent.setup({ delay: null })
    const { onChange } = renderField({ locale: 'en', dateFormat: 'YYYY-MM-DD' })

    const field = screen.getByLabelText('From date')
    await user.clear(field)
    await user.type(field, '2026-12-25')
    await user.tab()

    expect(onChange).toHaveBeenCalledWith('2026-12-25')
  })

  it('reads the day of a tenant that writes its days and its months first', async () => {
    const user = userEvent.setup({ delay: null })
    const { onChange } = renderField({ locale: 'ar', dateFormat: 'DD.MM.YYYY' })

    const field = screen.getByLabelText('From date')
    await user.clear(field)
    await user.type(field, '25.12.2026')
    await user.tab()

    expect(onChange).toHaveBeenCalledWith('2026-12-25')
  })

  it('keeps a text that is not a day of the tenant, and does not move the value', async () => {
    const user = userEvent.setup({ delay: null })
    const { onChange, onInvalid } = renderField({ locale: 'en', dateFormat: 'YYYY-MM-DD' })

    const field = screen.getByLabelText('From date')
    await user.clear(field)
    await user.type(field, '25.12.2026')
    await user.tab()

    expect(onChange).not.toHaveBeenCalled()
    expect(onInvalid).toHaveBeenCalledWith(true)
    expect(field).toHaveAttribute('aria-invalid', 'true')
  })

  it('shows the error of a day the calendar does not know', async () => {
    const user = userEvent.setup({ delay: null })
    const { onChange, onInvalid } = renderField({ locale: 'en', dateFormat: 'DD/MM/YYYY' })

    const field = screen.getByLabelText('From date')
    await user.clear(field)
    await user.type(field, '31/02/2026')
    await user.tab()

    expect(onChange).not.toHaveBeenCalled()
    expect(onInvalid).toHaveBeenCalledWith(true)
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Enter a valid date in the format of the company (DD/MM/YYYY).',
    )
  })

  it('keeps the day it has when the field is left without a change', async () => {
    const user = userEvent.setup({ delay: null })
    const { onChange, onInvalid } = renderField({ locale: 'en', dateFormat: 'YYYY-MM-DD' })

    const field = screen.getByLabelText('From date')
    await user.click(field)
    await user.tab()

    expect(onChange).not.toHaveBeenCalled()
    expect(onInvalid).not.toHaveBeenCalled()
    expect(field).toHaveValue('2026-12-05')
  })

  it('empties the day when the person empties the field', async () => {
    const user = userEvent.setup({ delay: null })
    const { onChange } = renderField({ locale: 'en', dateFormat: 'YYYY-MM-DD' })

    const field = screen.getByLabelText('From date')
    await user.clear(field)
    await user.tab()

    expect(onChange).toHaveBeenCalledWith(null)
  })

  it('opens the calendar with Alt+ArrowDown', async () => {
    const user = userEvent.setup({ delay: null })
    renderField({ locale: 'en', dateFormat: 'YYYY-MM-DD' })

    const field = screen.getByLabelText('From date')
    await user.click(field)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.keyboard('{Alt>}{ArrowDown}{/Alt}')

    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('stops the report while a typed text is not read yet (review round 2)', async () => {
    const user = userEvent.setup({ delay: null })
    const { onChange, onInvalid } = renderField({ locale: 'en', dateFormat: 'DD/MM/YYYY' })

    const field = screen.getByLabelText('From date')
    await user.clear(field)
    await user.type(field, '31/02/2026')

    // The field still has the focus: the report is stopped, the old day is not sent.
    expect(onInvalid).toHaveBeenLastCalledWith(true)
    expect(onChange).not.toHaveBeenCalled()
    expect(field).not.toHaveAttribute('aria-invalid')
  })

  it('lets the report go once a typed day is read (review round 2)', async () => {
    const user = userEvent.setup({ delay: null })
    const { onChange, onInvalid } = renderField({ locale: 'en', dateFormat: 'DD/MM/YYYY' })

    const field = screen.getByLabelText('From date')
    await user.clear(field)
    await user.type(field, '01/12/2026')
    await user.tab()

    expect(onChange).toHaveBeenLastCalledWith('2026-12-01')
    expect(onInvalid).toHaveBeenLastCalledWith(false)
  })
})

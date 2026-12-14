import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { ReportDateField } from '../page'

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
  { locale, dateFormat, value = '2026-12-05', onChange = jest.fn() }: {
    locale: 'en' | 'ar'
    dateFormat: string
    value?: string | null
    onChange?: (value: string | null) => void
  },
) {
  renderWithIntl(
    <CompanyContextProvider value={{ ...BASE_COMPANY, dateFormat }}>
      <ReportDateField
        id="sales-summary-from"
        label="From date"
        value={value}
        onChange={onChange}
        today="2026-12-05"
        locale={locale === 'ar' ? 'ar-KW-u-nu-latn' : 'en-US'}
        timeZone="Asia/Kuwait"
      />
    </CompanyContextProvider>,
    { locale },
  )
  return onChange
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
    const onChange = renderField({ locale: 'en', dateFormat: 'YYYY-MM-DD' })

    const field = screen.getByLabelText('From date')
    await user.clear(field)
    await user.type(field, '2026-12-25')
    await user.tab()

    expect(onChange).toHaveBeenCalledWith('2026-12-25')
  })

  it('reads the day of a tenant that writes its days and its months first', async () => {
    const user = userEvent.setup({ delay: null })
    const onChange = renderField({ locale: 'ar', dateFormat: 'DD.MM.YYYY' })

    const field = screen.getByLabelText('From date')
    await user.clear(field)
    await user.type(field, '25.12.2026')
    await user.tab()

    expect(onChange).toHaveBeenCalledWith('2026-12-25')
  })

  it('keeps a text that is not a day of the tenant, and does not move the value', async () => {
    const user = userEvent.setup({ delay: null })
    const onChange = renderField({ locale: 'en', dateFormat: 'YYYY-MM-DD' })

    const field = screen.getByLabelText('From date')
    await user.clear(field)
    await user.type(field, '25.12.2026')
    await user.tab()

    expect(onChange).not.toHaveBeenCalled()
    expect(field).toHaveAttribute('aria-invalid', 'true')
  })
})

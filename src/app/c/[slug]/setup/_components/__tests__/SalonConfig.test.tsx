import { useState } from 'react'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl as render } from '@/test-utils/intl'
import { SalonConfig } from '../SalonConfig'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'

/** The service categories every new salon starts with. */
const DEFAULT_CATEGORIES = [
  'Hair Services',
  'Colour & Treatment',
  'Styling & Blow-dry',
  'Nail Care',
  'Skin & Facial',
]

/** The step owns the selection, so the test drives it like the wizard does. */
function SalonConfigHarness({ initial = [] }: { initial?: string[] }) {
  const [data, setData] = useState<SetupWizardData>({
    coaTemplate: 'numbered',
    selectedCategories: initial,
    paymentMethods: ['cash'],
    posProfileName: 'Default POS',
    receiptFormat: '80mm',
  })

  return (
    <SalonConfig
      data={data}
      onChange={(updates) => setData((previous) => ({ ...previous, ...updates }))}
    />
  )
}

describe('SalonConfig', () => {
  it('shows the title and the description of the step', () => {
    render(<SalonConfigHarness />)

    expect(screen.getByText('Service Categories')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Every new salon starts with these service categories. Add more if you need them.'
      )
    ).toBeInTheDocument()
  })

  it('starts with the five default service categories selected', () => {
    render(<SalonConfigHarness />)

    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(5)
    for (const checkbox of checkboxes) {
      expect(checkbox).toBeChecked()
    }

    for (const name of DEFAULT_CATEGORIES) {
      expect(screen.getByText(name)).toBeInTheDocument()
    }
  })

  it('adds a category with the add button', async () => {
    const user = userEvent.setup()
    render(<SalonConfigHarness />)

    const input = screen.getByRole('textbox', { name: 'Add custom category...' })
    await user.type(input, 'Bridal Makeup')
    await user.click(screen.getByRole('button', { name: 'Add category' }))

    expect(screen.getByText('Bridal Makeup')).toBeInTheDocument()
    expect(input).toHaveValue('')
  })

  it('adds a category with the Enter key', async () => {
    const user = userEvent.setup()
    render(<SalonConfigHarness />)

    const input = screen.getByRole('textbox', { name: 'Add custom category...' })
    await user.type(input, 'Hair Extensions{Enter}')

    expect(screen.getByText('Hair Extensions')).toBeInTheDocument()
  })

  it('removes an added category', async () => {
    const user = userEvent.setup()
    render(<SalonConfigHarness initial={[...DEFAULT_CATEGORIES, 'Bridal Makeup']} />)

    await user.click(screen.getByRole('button', { name: 'Remove Bridal Makeup' }))

    expect(screen.queryByText('Bridal Makeup')).not.toBeInTheDocument()
  })

  it('rejects a default category written in another case', async () => {
    const user = userEvent.setup()
    render(<SalonConfigHarness />)

    const input = screen.getByRole('textbox', { name: 'Add custom category...' })
    await user.type(input, 'hair services')
    await user.click(screen.getByRole('button', { name: 'Add category' }))

    expect(screen.queryByText('hair services')).not.toBeInTheDocument()
    expect(screen.getAllByRole('checkbox')).toHaveLength(5)
  })

  it('rejects a category that was already added', async () => {
    const user = userEvent.setup()
    render(<SalonConfigHarness initial={[...DEFAULT_CATEGORIES, 'Bridal Makeup']} />)

    const input = screen.getByRole('textbox', { name: 'Add custom category...' })
    await user.type(input, 'bridal makeup')
    await user.click(screen.getByRole('button', { name: 'Add category' }))

    expect(screen.getAllByText('Bridal Makeup')).toHaveLength(1)
  })
})

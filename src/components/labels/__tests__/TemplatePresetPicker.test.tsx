import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

jest.mock('@/lib/labels/label-renderer', () => ({
  renderLabelHtml: jest.fn(async () => '<div>Preset Preview</div>'),
}))

jest.mock('@/hooks/useCurrency', () => ({
  useCurrency: () => ({ currency: 'KWD', currencySymbol: 'د.ك', fCurrency: jest.fn() }),
}))

import { TemplatePresetPicker } from '@/components/labels/TemplatePresetPicker'
import { LABEL_PRESETS } from '@/lib/labels/presets'

describe('TemplatePresetPicker', () => {
  it('renders presets filtered by businessType plus universal presets', () => {
    render(
      <TemplatePresetPicker
        businessType="restaurant"
        onSelect={jest.fn()}
        onSkip={jest.fn()}
      />,
    )

    expect(screen.getByRole('heading', { name: 'Start from a Preset' })).toBeInTheDocument()
    // Restaurant presets + universal ('all') preset
    expect(screen.getByRole('button', { name: /Standard Price Tag/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Food Label/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Kitchen Prep Label/ })).toBeInTheDocument()
    // Non-restaurant presets excluded
    expect(screen.queryByRole('button', { name: /Jewelry Tag/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Shelf Label/ })).not.toBeInTheDocument()
  })

  it('keeps Use This Preset disabled until a preset is selected, toggles preview, and calls onSelect with chosen preset', async () => {
    const user = userEvent.setup({ delay: null })
    const onSelect = jest.fn()
    const expectedPreset = LABEL_PRESETS.find((p) => p.id === 'retail-jewelry')!

    render(
      <TemplatePresetPicker
        businessType="retail"
        onSelect={onSelect}
        onSkip={jest.fn()}
      />,
    )

    const useButton = screen.getByRole('button', { name: 'Use This Preset' })
    expect(useButton).toBeDisabled()

    const jewelryButton = screen.getByRole('button', { name: /Jewelry Tag/ })
    expect(jewelryButton).toHaveAttribute('aria-pressed', 'false')
    await user.click(jewelryButton)
    expect(jewelryButton).toHaveAttribute('aria-pressed', 'true')

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Preview: Jewelry Tag' })).toBeInTheDocument()
    })
    expect(useButton).toBeEnabled()

    // Clicking the same preset again deselects it
    await user.click(jewelryButton)
    expect(jewelryButton).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('heading', { name: 'Preview: Jewelry Tag' })).not.toBeInTheDocument()
    expect(useButton).toBeDisabled()

    await user.click(jewelryButton)
    await user.click(useButton)

    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenCalledWith(expectedPreset)
  })

  it('calls onSkip when Start Blank is clicked', async () => {
    const user = userEvent.setup({ delay: null })
    const onSkip = jest.fn()
    const onSelect = jest.fn()

    render(
      <TemplatePresetPicker
        onSelect={onSelect}
        onSkip={onSkip}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Start Blank' }))

    expect(onSkip).toHaveBeenCalledTimes(1)
    expect(onSelect).not.toHaveBeenCalled()
  })
})

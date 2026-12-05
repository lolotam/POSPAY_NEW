import * as React from 'react'
import { act, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

const mockInstall = jest.fn()
const mockUseInstallPrompt = jest.fn()

jest.mock('@/hooks/useInstallPrompt', () => ({
  useInstallPrompt: () => mockUseInstallPrompt(),
}))

import { InstallPromptPopup } from '@/components/ui/install-prompt-popup'

describe('InstallPromptPopup', () => {
  const originalUserAgent = navigator.userAgent

  beforeEach(() => {
    jest.useFakeTimers()
    mockInstall.mockReset()
    mockUseInstallPrompt.mockReturnValue({
      isInstalled: false,
      isIOS: false,
      install: mockInstall,
      canInstall: true,
    })
  })

  afterEach(() => {
    jest.useRealTimers()
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: originalUserAgent,
    })
  })

  it('appears after 2000ms delay with logical anchoring and does not steal focus', () => {
    renderWithIntl(
      <div>
        <button type="button">Keep Focus</button>
        <InstallPromptPopup />
      </div>,
    )

    const keepFocusBtn = screen.getByRole('button', { name: 'Keep Focus' })
    keepFocusBtn.focus()
    expect(document.activeElement).toBe(keepFocusBtn)

    const title = screen.getByText('Install PosPay')
    const wrapper = title.closest('.fixed') as HTMLElement
    expect(wrapper).toHaveClass('end-6', 'opacity-0', 'pointer-events-none')

    act(() => {
      jest.advanceTimersByTime(1999)
    })
    expect(wrapper).toHaveClass('opacity-0', 'pointer-events-none')

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(wrapper).toHaveClass('opacity-100')
    expect(wrapper).not.toHaveClass('pointer-events-none')
    expect(document.activeElement).toBe(keepFocusBtn)
  })

  it('renders nothing when already installed or standalone', () => {
    mockUseInstallPrompt.mockReturnValue({
      isInstalled: true,
      isIOS: false,
      install: mockInstall,
      canInstall: false,
    })

    renderWithIntl(<InstallPromptPopup />)
    expect(screen.queryByText('Install PosPay')).toBeNull()
  })

  it('renders iOS Safari and non-Safari instructions', () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
    })
    mockUseInstallPrompt.mockReturnValue({
      isInstalled: false,
      isIOS: true,
      install: mockInstall,
      canInstall: true,
    })

    const { rerender } = renderWithIntl(<InstallPromptPopup />)
    expect(screen.getByText(/Add to Home Screen/i)).toBeInTheDocument()

    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) CriOS/120.0.0.0 Mobile/15E148 Safari/604.1',
    })
    rerender(<InstallPromptPopup />)
    expect(screen.getByText(/Open in/i)).toBeInTheDocument()
    expect(screen.getByText('Safari')).toBeInTheDocument()
  })

  it('closes on accepted install, stays visible on declined install, and closes on dismiss', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    mockInstall.mockResolvedValueOnce(false).mockResolvedValueOnce(true)

    renderWithIntl(<InstallPromptPopup />)
    act(() => {
      jest.advanceTimersByTime(2000)
    })

    const wrapper = screen.getByText('Install PosPay').closest('.fixed') as HTMLElement
    const installBtn = screen.getByRole('button', { name: 'Install App' })

    // Declined install keeps prompt visible
    await user.click(installBtn)
    expect(mockInstall).toHaveBeenCalledTimes(1)
    expect(wrapper).toHaveClass('opacity-100')

    // Accepted install closes prompt
    await user.click(installBtn)
    expect(mockInstall).toHaveBeenCalledTimes(2)
    await waitFor(() => {
      expect(wrapper).toHaveClass('opacity-0', 'pointer-events-none')
    })
  })

  it('dismisses when close button is clicked and shows fallback instructions when canInstall is false', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    mockUseInstallPrompt.mockReturnValue({
      isInstalled: false,
      isIOS: false,
      install: mockInstall,
      canInstall: false,
    })

    renderWithIntl(<InstallPromptPopup />)
    act(() => {
      jest.advanceTimersByTime(2000)
    })

    expect(screen.getByText('Bookmark')).toBeInTheDocument()
    expect(screen.getByText('Create a shortcut')).toBeInTheDocument()

    const wrapper = screen.getByText('Install PosPay').closest('.fixed') as HTMLElement
    await user.click(screen.getByRole('button', { name: 'Dismiss install prompt' }))
    expect(wrapper).toHaveClass('opacity-0', 'pointer-events-none')
  })
})

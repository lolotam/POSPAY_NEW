// The status of the link belongs to next/link, so the test stands in for it.
const mockUseLinkStatus = jest.fn()

jest.mock('next/link', () => ({
  __esModule: true,
  ...jest.requireActual('next/link'),
  useLinkStatus: () => mockUseLinkStatus(),
}))

import { render, screen } from '@testing-library/react'
import { LinkPendingIndicator } from '@/components/layout/LinkPendingIndicator'

describe('LinkPendingIndicator', () => {
  beforeEach(() => {
    mockUseLinkStatus.mockReset()
  })

  it('renders nothing while the link waits for nothing', () => {
    mockUseLinkStatus.mockReturnValue({ pending: false })

    const { container } = render(<LinkPendingIndicator />)

    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByTestId('link-pending-indicator')).not.toBeInTheDocument()
  })

  it('renders a decorative dot while the link is pending', () => {
    mockUseLinkStatus.mockReturnValue({ pending: true })

    render(<LinkPendingIndicator />)

    const dot = screen.getByTestId('link-pending-indicator')
    expect(dot).toBeInTheDocument()
    expect(dot).toHaveAttribute('aria-hidden', 'true')
  })
})

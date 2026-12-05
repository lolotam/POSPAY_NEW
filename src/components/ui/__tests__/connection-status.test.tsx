import * as React from 'react'
import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

const mockUseWebSocketContext = jest.fn()

jest.mock('@/components/providers/WebSocketProvider', () => ({
  useWebSocketContext: () => mockUseWebSocketContext(),
}))

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

import { ConnectionStatus, ConnectionDot } from '@/components/ui/connection-status'
import { ConnectionStatus as BarrelConnectionStatus } from '@/components/ui'

describe('ConnectionStatus and ConnectionDot', () => {
  beforeEach(() => {
    mockUseWebSocketContext.mockReturnValue({ status: 'disconnected' })
  })

  it('exports ConnectionStatus identically from direct and barrel entry points', () => {
    expect(BarrelConnectionStatus).toBe(ConnectionStatus)
  })

  it.each([
    ['connected', 'Connected', 'Real-time updates active', 'bg-pp-success'],
    ['connecting', 'Connecting...', 'Connecting to real-time server', 'bg-pp-warning'],
    ['reconnecting', 'Reconnecting...', 'Reconnecting to real-time server', 'bg-pp-warning'],
    ['disconnected', 'Offline', 'Real-time updates unavailable (using polling)', 'bg-pp-fg-muted'],
  ] as const)(
    'renders %s state with label, title, and semantic pp color',
    (status, label, title, dotClass) => {
      mockUseWebSocketContext.mockReturnValue({ status })
      const { container } = renderWithIntl(<ConnectionStatus showLabel size="md" className="extra" />)

      const wrapper = container.firstElementChild as HTMLElement
      expect(wrapper).toHaveAttribute('title', title)
      expect(wrapper).toHaveClass('extra')

      const dot = wrapper.querySelector('span')
      expect(dot).toHaveClass('h-3', 'w-3', dotClass)
      if (status === 'connecting' || status === 'reconnecting') {
        expect(dot).toHaveClass('animate-pulse')
      }

      const labelEl = screen.getByText(label)
      expect(labelEl).toHaveClass('text-pp-xs', 'text-pp-fg-muted')
    },
  )

  it('hides label text when showLabel is false (default)', () => {
    mockUseWebSocketContext.mockReturnValue({ status: 'connected' })
    renderWithIntl(<ConnectionStatus />)
    expect(screen.queryByText('Connected')).toBeNull()
  })

  it.each([
    ['connected', 'Real-time updates active', 'bg-pp-success'],
    ['connecting', 'Connecting...', 'bg-pp-warning'],
    ['reconnecting', 'Reconnecting...', 'bg-pp-warning'],
    ['disconnected', 'Offline (using polling)', 'bg-pp-fg-muted'],
  ] as const)('renders ConnectionDot for %s state', (status, title, colorClass) => {
    mockUseWebSocketContext.mockReturnValue({ status })
    const { container } = renderWithIntl(<ConnectionDot className="dot-extra" />)
    const dot = container.firstElementChild as HTMLElement
    expect(dot).toHaveAttribute('title', title)
    expect(dot).toHaveClass('dot-extra', colorClass)
  })
})

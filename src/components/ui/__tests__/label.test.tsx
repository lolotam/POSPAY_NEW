import * as React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'

// Importing the barrel (`@/components/ui`) transitively evaluates `connection-status` -> `useWebSocket` -> `next-auth/react` (ESM).
jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

import { Label as BarrelLabel } from '@/components/ui'

describe('Label', () => {
  it('exports Label from both direct and barrel entry points', () => {
    expect(BarrelLabel).toBe(Label)
    expect(Label.displayName).toBe('Label')
  })

  it('renders a native label element and forwards ref to HTMLLabelElement', () => {
    const ref = React.createRef<HTMLLabelElement>()
    render(<Label ref={ref}>Customer Name</Label>)

    const label = screen.getByText('Customer Name')
    expect(label.tagName).toBe('LABEL')
    expect(ref.current).toBeInstanceOf(HTMLLabelElement)
    expect(ref.current).toBe(label)
  })

  it('applies default classes and merges caller className last', () => {
    const { rerender } = render(<Label>Amount</Label>)
    const label = screen.getByText('Amount')
    expect(label).toHaveClass(
      'text-sm',
      'font-medium',
      'leading-none',
      'peer-disabled:cursor-not-allowed',
      'peer-disabled:opacity-70'
    )

    rerender(<Label className="text-lg font-bold custom-label">Amount</Label>)
    expect(label).toHaveClass(
      'peer-disabled:cursor-not-allowed',
      'peer-disabled:opacity-70',
      'text-lg',
      'font-bold',
      'custom-label'
    )
    expect(label).not.toHaveClass('text-sm', 'font-medium')
  })

  it('forwards htmlFor and provides accessible name via getByLabelText and getByRole', () => {
    render(
      <div>
        <Label htmlFor="email-field">Email Address</Label>
        <Input id="email-field" type="email" />
      </div>
    )

    const label = screen.getByText('Email Address')
    expect(label).toHaveAttribute('for', 'email-field')

    const byLabel = screen.getByLabelText('Email Address')
    const byRole = screen.getByRole('textbox', { name: 'Email Address' })
    expect(byLabel).toBe(byRole)
    expect(byLabel).toHaveAttribute('id', 'email-field')
  })

  it('associates with a wrapped control via accessible name', () => {
    render(
      <Label>
        Store Code
        <Input />
      </Label>
    )

    const input = screen.getByRole('textbox', { name: 'Store Code' })
    expect(screen.getByLabelText('Store Code')).toBe(input)
  })

  it('toggles a wrapped checkbox exactly once per label click', async () => {
    const user = userEvent.setup()
    const onChange = jest.fn()

    render(
      <Label>
        <Input type="checkbox" onChange={(e) => onChange(e.target.checked)} />
        Accept terms
      </Label>
    )

    const checkbox = screen.getByRole('checkbox', { name: 'Accept terms' })
    expect(checkbox).not.toBeChecked()

    await user.click(screen.getByText('Accept terms'))
    expect(checkbox).toBeChecked()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenLastCalledWith(true)

    await user.click(screen.getByText('Accept terms'))
    expect(checkbox).not.toBeChecked()
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(onChange).toHaveBeenLastCalledWith(false)
  })

  it('forwards native click events on the label', async () => {
    const user = userEvent.setup()
    const onClick = jest.fn()

    render(<Label onClick={onClick}>Clickable Label</Label>)
    await user.click(screen.getByText('Clickable Label'))

    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('ignores spread render SDK option and keeps a native label root', () => {
    const sdkOptions = {
      render: () => <span>Hijacked</span>,
    } as Partial<React.ComponentProps<typeof Label>>

    render(<Label {...sdkOptions}>Protected Label</Label>)

    const label = screen.getByText('Protected Label')
    expect(label.tagName).toBe('LABEL')
    expect(label).toBeInstanceOf(HTMLLabelElement)
  })
})

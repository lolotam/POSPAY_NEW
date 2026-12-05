import * as React from 'react'
import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { ErrorBoundary } from '@/components/ui/error-boundary'

function Thrower({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error('Boom during render')
  }
  return <p>Healthy child</p>
}

describe('ErrorBoundary', () => {
  it('logs caught error, renders error message, and recovers on Try Again without reload', async () => {
    const user = userEvent.setup()
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    let shouldThrow = true

    function DynamicChild() {
      return <Thrower shouldThrow={shouldThrow} />
    }

    renderWithIntl(
      <ErrorBoundary>
        <DynamicChild />
      </ErrorBoundary>,
    )

    expect(errorSpy).toHaveBeenCalledWith(
      'ErrorBoundary caught:',
      expect.any(Error),
      expect.objectContaining({ componentStack: expect.any(String) }),
    )
    expect(screen.getByText('Something went wrong')).toBeInTheDocument()
    expect(screen.getByText('Boom during render')).toBeInTheDocument()

    shouldThrow = false
    await user.click(screen.getByRole('button', { name: /Try Again/i }))

    expect(screen.getByText('Healthy child')).toBeInTheDocument()
    expect(screen.queryByText('Something went wrong')).toBeNull()

    errorSpy.mockRestore()
  })

  it('prefers custom fallback over default error UI', () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    renderWithIntl(
      <ErrorBoundary fallback={<div>Custom fallback UI</div>}>
        <Thrower shouldThrow />
      </ErrorBoundary>,
    )

    expect(screen.getByText('Custom fallback UI')).toBeInTheDocument()
    expect(screen.queryByText('Something went wrong')).toBeNull()

    errorSpy.mockRestore()
  })
})

import * as React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Button, buttonVariants } from '@/components/ui/button'

// Importing the barrel (`@/components/ui`) transitively evaluates `connection-status` -> `useWebSocket` -> `next-auth/react` (ESM).
jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

import {
  Button as BarrelButton,
  buttonVariants as barrelButtonVariants,
} from '@/components/ui'

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('Button', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  describe('appearance and API', () => {
    it('exports Button and buttonVariants from both direct and barrel entry points', () => {
      expect(BarrelButton).toBe(Button)
      expect(barrelButtonVariants).toBe(buttonVariants)
      expect(Button.displayName).toBe('Button')
    })

    it.each([
      ['default', ['bg-pp-primary', 'text-pp-primary-fg']],
      ['destructive', ['bg-pp-danger', 'text-pp-primary-fg']],
      ['outline', ['border', 'border-pp-border-strong', 'bg-pp-surface']],
      ['secondary', ['bg-pp-fg-soft', 'text-pp-surface']],
      ['ghost', ['hover:bg-pp-surface-2', 'hover:text-pp-fg']],
      ['link', ['text-pp-accent-soft-fg', 'underline-offset-4']],
      ['success', ['bg-pp-success', 'text-pp-primary-fg']],
      ['warning', ['bg-pp-warning', 'text-pp-primary-fg']],
      ['brand', ['bg-pp-accent', 'text-pp-accent-fg']],
    ] as const)('applies %s variant classes', (variant, expectedClasses) => {
      render(<Button variant={variant}>Action</Button>)
      const button = screen.getByRole('button', { name: 'Action' })
      for (const cls of expectedClasses) {
        expect(button).toHaveClass(cls)
      }
    })

    it.each([
      ['xs', ['h-6', 'px-2', 'text-xs']],
      ['sm', ['h-7', 'px-2.5', 'text-xs']],
      ['default', ['h-8', 'px-3', 'py-1.5']],
      ['lg', ['h-9', 'px-6']],
      ['xl', ['h-10', 'px-8', 'text-base']],
      ['icon', ['h-8', 'w-8', 'min-h-[44px]', 'min-w-[44px]', 'xl:min-h-0', 'xl:min-w-0']],
      ['mobile-lg', ['h-11', 'px-6', 'text-base']],
      ['mobile-sm', ['h-10', 'px-4', 'text-sm']],
    ] as const)('applies %s size classes', (size, expectedClasses) => {
      render(<Button size={size}>Sized</Button>)
      const button = screen.getByRole('button', { name: 'Sized' })
      for (const cls of expectedClasses) {
        expect(button).toHaveClass(cls)
      }
    })

    it('gives the icon size a 44x44 hit area below xl and keeps the compact box on the desktop', () => {
      render(
        <Button size="icon" aria-label="Icon button">
          <span aria-hidden="true">X</span>
        </Button>,
      )

      const button = screen.getByRole('button', { name: 'Icon button' })
      expect(button).toHaveClass('min-h-[44px]', 'min-w-[44px]')
      expect(button).toHaveClass('xl:min-h-0', 'xl:min-w-0')
      expect(button).toHaveClass('h-8', 'w-8')
    })

    it('leaves the other sizes without the 44px touch minimum', () => {
      render(<Button size="default">Plain</Button>)

      const button = screen.getByRole('button', { name: 'Plain' })
      expect(button).not.toHaveClass('min-h-[44px]', 'min-w-[44px]')
    })

    it.each(['default', 'destructive', 'outline', 'secondary', 'ghost', 'link', 'success', 'warning', 'brand'] as const)(
      'the %s variant is built from theme tokens only: no hex colour and no dark: pair',
      (variant) => {
        const classes = buttonVariants({ variant })

        expect(classes).not.toMatch(/#[0-9a-fA-F]{3,8}/)
        expect(classes).not.toContain('dark:')
      },
    )

    it('uses default variant, default size, and non-fullWidth when props are omitted', () => {
      render(<Button>Default</Button>)
      const button = screen.getByRole('button', { name: 'Default' })
      expect(button).toHaveClass('bg-pp-primary', 'h-8', 'px-3')
      expect(button).not.toHaveClass('w-full')
    })

    it('applies w-full when fullWidth is true', () => {
      render(<Button fullWidth>Full</Button>)
      expect(screen.getByRole('button', { name: 'Full' })).toHaveClass('w-full')
    })

    it('allows caller className to override variant and size utilities', () => {
      render(
        <Button variant="default" size="default" className="bg-purple-600 h-14 custom-btn">
          Override
        </Button>
      )
      const button = screen.getByRole('button', { name: 'Override' })
      expect(button).toHaveClass('bg-purple-600', 'h-14', 'custom-btn')
      expect(button).not.toHaveClass('bg-pp-primary', 'h-8')
    })

    it('keeps buttonVariants usable as a standalone class generator on non-Button elements', () => {
      const classes = buttonVariants({
        variant: 'link',
        size: 'lg',
        fullWidth: true,
        className: 'custom-link',
      })
      render(
        <a href="#details" className={classes}>
          Standalone Link
        </a>
      )
      const link = screen.getByRole('link', { name: 'Standalone Link' })
      expect(link).toHaveClass('text-pp-accent-soft-fg', 'h-9', 'w-full', 'custom-link')
      expect(link).not.toHaveAttribute('data-pospay-button')
    })

    it('renders leftIcon, children, and rightIcon in order', () => {
      render(
        <Button
          leftIcon={<span data-testid="left-icon">L</span>}
          rightIcon={<span data-testid="right-icon">R</span>}
        >
          Label
        </Button>
      )
      const button = screen.getByRole('button')
      const contentSpan = button.querySelector('span')
      expect(contentSpan).not.toBeNull()
      const childrenNodes = Array.from(contentSpan!.childNodes)
      expect(childrenNodes).toHaveLength(3)
      expect(childrenNodes[0]).toContainElement(screen.getByTestId('left-icon'))
      expect(childrenNodes[1].textContent).toBe('Label')
      expect(childrenNodes[2]).toContainElement(screen.getByTestId('right-icon'))
    })

    it('shows loading overlay, keeps content mounted with invisible, and restores after loading', () => {
      const { rerender } = render(
        <Button
          loading
          leftIcon={<span data-testid="left-icon">L</span>}
          rightIcon={<span data-testid="right-icon">R</span>}
        >
          Save
        </Button>
      )

      const button = screen.getByRole('button')
      expect(button).toHaveClass('relative')
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('aria-disabled', 'true')

      const spinner = button.querySelector('svg.animate-spin')
      expect(spinner).toBeInTheDocument()

      const leftIcon = screen.getByTestId('left-icon')
      const rightIcon = screen.getByTestId('right-icon')
      expect(leftIcon).toBeInTheDocument()
      expect(rightIcon).toBeInTheDocument()
      const contentWrapper = leftIcon.parentElement?.parentElement
      expect(contentWrapper).toHaveClass('invisible')
      expect(contentWrapper).toHaveTextContent('LSaveR')

      rerender(
        <Button
          loading={false}
          leftIcon={<span data-testid="left-icon">L</span>}
          rightIcon={<span data-testid="right-icon">R</span>}
        >
          Save
        </Button>
      )

      expect(button).not.toHaveClass('relative')
      expect(button).toBeEnabled()
      expect(button.querySelector('svg.animate-spin')).not.toBeInTheDocument()
      expect(screen.getByTestId('left-icon').parentElement?.parentElement).not.toHaveClass(
        'invisible'
      )
    })
  })

  describe('interaction and form semantics', () => {
    it('submits the form once when type is omitted', async () => {
      const user = userEvent.setup()
      const onSubmit = jest.fn((e: React.FormEvent) => e.preventDefault())

      render(
        <form onSubmit={onSubmit}>
          <Button>Submit Omitted</Button>
        </form>
      )

      const button = screen.getByRole('button', { name: 'Submit Omitted' })
      expect(button).toHaveAttribute('type', 'submit')

      await user.click(button)
      expect(onSubmit).toHaveBeenCalledTimes(1)
    })

    it('submits the form once when type="submit" is explicit', async () => {
      const user = userEvent.setup()
      const onSubmit = jest.fn((e: React.FormEvent) => e.preventDefault())

      render(
        <form onSubmit={onSubmit}>
          <Button type="submit">Submit Explicit</Button>
        </form>
      )

      await user.click(screen.getByRole('button', { name: 'Submit Explicit' }))
      expect(onSubmit).toHaveBeenCalledTimes(1)
    })

    it('does not submit the form when type="button"', async () => {
      const user = userEvent.setup()
      const onSubmit = jest.fn((e: React.FormEvent) => e.preventDefault())
      const onClick = jest.fn()

      render(
        <form onSubmit={onSubmit}>
          <Button type="button" onClick={onClick}>
            Plain Button
          </Button>
        </form>
      )

      const button = screen.getByRole('button', { name: 'Plain Button' })
      expect(button).toHaveAttribute('type', 'button')

      await user.click(button)
      expect(onClick).toHaveBeenCalledTimes(1)
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it('restores form values and does not submit when type="reset"', async () => {
      const user = userEvent.setup()
      const onSubmit = jest.fn((e: React.FormEvent) => e.preventDefault())

      render(
        <form onSubmit={onSubmit}>
          <input aria-label="Field" defaultValue="initial" />
          <Button type="reset">Reset</Button>
        </form>
      )

      const input = screen.getByLabelText('Field') as HTMLInputElement
      await user.clear(input)
      await user.type(input, 'changed')
      expect(input.value).toBe('changed')

      await user.click(screen.getByRole('button', { name: 'Reset' }))
      expect(input.value).toBe('initial')
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it('cancels form submission when onClick calls event.preventDefault()', async () => {
      const user = userEvent.setup()
      const onSubmit = jest.fn((e: React.FormEvent) => e.preventDefault())
      const onClick = jest.fn((e: React.MouseEvent<HTMLButtonElement>) => {
        e.preventDefault()
      })

      render(
        <form onSubmit={onSubmit}>
          <Button onClick={onClick}>Cancel Submit</Button>
        </form>
      )

      await user.click(screen.getByRole('button', { name: 'Cancel Submit' }))
      expect(onClick).toHaveBeenCalledTimes(1)
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it('forwards form, name, and value attributes', () => {
      render(
        <Button form="ext-form" name="intent" value="publish">
          Publish
        </Button>
      )
      const button = screen.getByRole('button', { name: 'Publish' })
      expect(button).toHaveAttribute('form', 'ext-form')
      expect(button).toHaveAttribute('name', 'intent')
      expect(button).toHaveAttribute('value', 'publish')
    })

    it('activates on Enter and Space when enabled', async () => {
      const user = userEvent.setup()
      const onClick = jest.fn()

      render(<Button onClick={onClick}>Press Me</Button>)
      const button = screen.getByRole('button', { name: 'Press Me' })

      button.focus()
      expect(button).toHaveFocus()

      await user.keyboard('{Enter}')
      await user.keyboard(' ')
      expect(onClick).toHaveBeenCalledTimes(2)
    })

    it('blocks activation, blocks form submit, and is skipped by Tab when disabled', async () => {
      const user = userEvent.setup()
      const onClick = jest.fn()
      const onSubmit = jest.fn((e: React.FormEvent) => e.preventDefault())

      render(
        <form onSubmit={onSubmit}>
          <button type="button">Before</button>
          <Button disabled onClick={onClick}>
            Disabled
          </Button>
          <button type="button">After</button>
        </form>
      )

      const before = screen.getByRole('button', { name: 'Before' })
      const disabledBtn = screen.getByRole('button', { name: 'Disabled' })
      const after = screen.getByRole('button', { name: 'After' })

      expect(disabledBtn).toBeDisabled()
      await user.click(disabledBtn)
      fireEvent.click(disabledBtn)
      expect(onClick).not.toHaveBeenCalled()
      expect(onSubmit).not.toHaveBeenCalled()

      before.focus()
      await user.tab()
      expect(after).toHaveFocus()
    })

    it('blocks activation, blocks form submit, and is skipped by Tab when loading', async () => {
      const user = userEvent.setup()
      const onClick = jest.fn()
      const onSubmit = jest.fn((e: React.FormEvent) => e.preventDefault())

      render(
        <form onSubmit={onSubmit}>
          <button type="button">Before</button>
          <Button loading onClick={onClick}>
            Loading
          </Button>
          <button type="button">After</button>
        </form>
      )

      const before = screen.getByRole('button', { name: 'Before' })
      const loadingBtn = screen.getByRole('button', { name: 'Loading' })
      const after = screen.getByRole('button', { name: 'After' })

      expect(loadingBtn).toBeDisabled()
      await user.click(loadingBtn)
      fireEvent.click(loadingBtn)
      expect(onClick).not.toHaveBeenCalled()
      expect(onSubmit).not.toHaveBeenCalled()

      before.focus()
      await user.tab()
      expect(after).toHaveFocus()
    })

    it('forwards ref to the actual focusable HTMLButtonElement', () => {
      const ref = React.createRef<HTMLButtonElement>()
      render(<Button ref={ref}>Ref Button</Button>)

      const button = screen.getByRole('button', { name: 'Ref Button' })
      expect(ref.current).toBeInstanceOf(HTMLButtonElement)
      expect(ref.current).toBe(button)

      ref.current!.focus()
      expect(document.activeElement).toBe(ref.current)
    })

    it('lets synchronous errors in onClick reach window error listeners like a native button', async () => {
      const user = userEvent.setup()
      const boom = new Error('sync click failure')
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
      const windowErrors: ErrorEvent[] = []
      const onWindowError = (event: ErrorEvent) => {
        event.preventDefault()
        windowErrors.push(event)
      }
      window.addEventListener('error', onWindowError)

      try {
        render(
          <Button
            type="button"
            onClick={() => {
              throw boom
            }}
          >
            Explode
          </Button>
        )

        await user.click(screen.getByRole('button', { name: 'Explode' }))

        expect(windowErrors).toHaveLength(1)
        expect(windowErrors[0].error).toBe(boom)
      } finally {
        window.removeEventListener('error', onWindowError)
        consoleErrorSpy.mockRestore()
      }
    })

    it('ignores spread SDK-only options and wrapper-owned attributes', async () => {
      jest.useFakeTimers()
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      const deferred = createDeferred()
      const sdkOptions = {
        focusableWhenDisabled: true,
        pendingAnnouncement: 'Submitting now...',
        render: () => <a href="#hijack">Hijacked</a>,
        'data-pospay-button': 'x',
      } as Partial<React.ComponentProps<typeof Button>>

      const { rerender } = render(
        <Button type="button" loading {...sdkOptions}>
          Save
        </Button>
      )

      const button = screen.getByRole('button', { name: 'Save' })
      expect(button.tagName).toBe('BUTTON')
      expect(screen.queryByRole('link', { name: 'Hijacked' })).not.toBeInTheDocument()
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('disabled')
      expect(button).toHaveAttribute('data-pospay-button', '')

      rerender(
        <Button type="button" {...sdkOptions} onClick={() => deferred.promise}>
          Save
        </Button>
      )

      await user.click(button)
      await act(async () => {
        jest.advanceTimersByTime(1200)
        await Promise.resolve()
      })

      const announcers = document.querySelectorAll(
        '[data-ui-sdk-announcer], [role="status"], [role="alert"]'
      )
      for (const region of Array.from(announcers)) {
        expect(region.textContent ?? '').not.toContain('Submitting now...')
      }

      await act(async () => {
        deferred.resolve()
        await deferred.promise
      })
    })
  })

  describe('async onClick compatibility', () => {
    it('calls async onClick twice without disabling, setting aria-busy, or announcing after 1s', async () => {
      jest.useFakeTimers()
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      const deferred = createDeferred()
      const onClick = jest.fn(() => deferred.promise)

      render(
        <Button type="button" onClick={onClick}>
          Async Save
        </Button>
      )

      const button = screen.getByRole('button', { name: 'Async Save' })

      await user.click(button)
      await user.click(button)

      expect(onClick).toHaveBeenCalledTimes(2)
      expect(button).toBeEnabled()
      expect(button).not.toHaveAttribute('aria-busy')
      expect(button).not.toHaveAttribute('data-pending')
      expect(button).not.toHaveAttribute('aria-disabled', 'true')

      await act(async () => {
        jest.advanceTimersByTime(1200)
        await Promise.resolve()
      })

      const announcers = document.querySelectorAll(
        '[data-ui-sdk-announcer], [role="status"], [role="alert"]'
      )
      for (const region of Array.from(announcers)) {
        expect(region.textContent?.trim() ?? '').toBe('')
      }

      await act(async () => {
        deferred.resolve()
        await deferred.promise
      })

      jest.useRealTimers()
    })

    it('supports caller-controlled explicit loading state around an async handler', async () => {
      const user = userEvent.setup()
      const deferred = createDeferred()
      const calls: number[] = []

      function CallerControlled() {
        const [loading, setLoading] = React.useState(false)
        const handleClick = async () => {
          calls.push(1)
          setLoading(true)
          try {
            await deferred.promise
          } finally {
            setLoading(false)
          }
        }
        return (
          <Button type="button" loading={loading} onClick={handleClick}>
            Submit
          </Button>
        )
      }

      render(<CallerControlled />)
      const button = screen.getByRole('button', { name: 'Submit' })

      await user.click(button)
      expect(calls).toHaveLength(1)
      expect(button).toBeDisabled()

      await user.click(button)
      expect(calls).toHaveLength(1)

      await act(async () => {
        deferred.resolve()
        await deferred.promise
      })

      expect(button).toBeEnabled()
      await user.click(button)
      expect(calls).toHaveLength(2)
    })

    it('does not enter pending or busy state when onClick returns a rejected Promise and still handles a second press', async () => {
      const user = userEvent.setup()
      const deferred = createDeferred()
      deferred.promise.catch(() => {})
      const onClick = jest.fn(() => deferred.promise)

      render(
        <Button type="button" onClick={onClick}>
          Async Reject
        </Button>
      )

      const button = screen.getByRole('button', { name: 'Async Reject' })

      await user.click(button)
      expect(onClick).toHaveBeenCalledTimes(1)

      await act(async () => {
        deferred.reject(new Error('request failed'))
        await Promise.resolve()
      })

      expect(button).toBeEnabled()
      expect(button).not.toHaveAttribute('aria-busy')
      expect(button).not.toHaveAttribute('data-pending')
      expect(button).not.toHaveAttribute('aria-disabled', 'true')

      await user.click(button)
      expect(onClick).toHaveBeenCalledTimes(2)
    })
  })
})

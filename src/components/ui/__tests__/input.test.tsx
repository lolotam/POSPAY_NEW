import * as React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Input } from '@/components/ui/input'

// Importing the barrel (`@/components/ui`) transitively evaluates `connection-status` -> `useWebSocket` -> `next-auth/react` (ESM).
jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

import { Input as BarrelInput } from '@/components/ui'

describe('Input', () => {
  it('exports Input from both direct and barrel entry points', () => {
    expect(BarrelInput).toBe(Input)
    expect(Input.displayName).toBe('Input')
  })

  it.each([
    ['default', ['h-8', 'px-2.5', 'py-1', 'text-sm']],
    ['sm', ['h-7', 'px-2', 'py-0.5', 'text-xs']],
    ['lg', ['h-9', 'px-3', 'py-1.5', 'text-sm']],
    ['mobile', ['h-11', 'px-4', 'py-2.5', 'text-base', 'min-h-[44px]']],
  ] as const)(
    'applies %s size classes and never leaks size to the DOM attribute',
    (size, expectedClasses) => {
      render(<Input size={size} aria-label="Sized input" />)
      const input = screen.getByLabelText('Sized input')
      for (const cls of expectedClasses) {
        expect(input).toHaveClass(cls)
      }
      expect(input).not.toHaveAttribute('size')
    }
  )

  it('uses default size classes when size is omitted and never sets a DOM size attribute', () => {
    render(<Input aria-label="Default input" />)
    const input = screen.getByLabelText('Default input')
    expect(input).toHaveClass('h-8', 'px-2.5', 'py-1', 'text-sm')
    expect(input).not.toHaveAttribute('size')
  })

  it('is built from theme tokens only: no hex colour and no dark: pair', () => {
    render(<Input aria-label="Tokens" />)
    const classes = screen.getByLabelText('Tokens').className

    expect(classes).toContain('border-pp-border-strong')
    expect(classes).toContain('bg-pp-surface')
    expect(classes).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    expect(classes).not.toContain('dark:')
  })

  it.each(['default', 'sm', 'lg', 'mobile'] as const)(
    'a %s text field gets 16px text on a phone and a 44px target below xl',
    (size) => {
      render(<Input aria-label="Phone" size={size} />)

      expect(screen.getByLabelText('Phone')).toHaveClass(
        'max-md:text-[16px]',
        'max-xl:min-h-[44px]',
        'max-xl:min-w-[44px]',
      )
    },
  )

  it.each(['checkbox', 'radio', 'range', 'color', 'file'] as const)(
    'a %s input keeps its own size, with no 44px touch minimum',
    (type) => {
      render(<Input aria-label="Not text" type={type} />)

      const input = screen.getByLabelText('Not text')
      expect(input).not.toHaveClass('max-md:text-[16px]')
      expect(input).not.toHaveClass('max-xl:min-h-[44px]')
      expect(input).not.toHaveClass('max-xl:min-w-[44px]')
    },
  )

  it('keeps the mobile size at 44px on the desktop as well', () => {
    render(<Input aria-label="Mobile field" size="mobile" />)

    expect(screen.getByLabelText('Mobile field')).toHaveClass('min-h-[44px]')
  })

  it('allows caller className to override base and size utilities', () => {
    render(<Input size="default" className="h-12 px-8 custom-input" aria-label="Override" />)
    const input = screen.getByLabelText('Override')
    expect(input).toHaveClass('h-12', 'px-8', 'custom-input')
    expect(input).not.toHaveClass('h-8', 'px-2.5')
  })

  it('delivers the original React event once per edit in controlled mode', async () => {
    const user = userEvent.setup()
    const observedEvents: Array<{ value: string; isInputTarget: boolean }> = []

    function ControlledInput() {
      const [val, setVal] = React.useState('')
      const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        observedEvents.push({
          value: e.target.value,
          isInputTarget: e.target instanceof HTMLInputElement,
        })
        setVal(e.target.value)
      }
      return <Input aria-label="Controlled" value={val} onChange={handleChange} />
    }

    render(<ControlledInput />)
    const input = screen.getByLabelText('Controlled') as HTMLInputElement

    await user.type(input, 'abc')

    expect(input.value).toBe('abc')
    expect(observedEvents).toEqual([
      { value: 'a', isInputTarget: true },
      { value: 'ab', isInputTarget: true },
      { value: 'abc', isInputTarget: true },
    ])
  })

  it('supports uncontrolled editing and form reset', async () => {
    const user = userEvent.setup()

    render(
      <form>
        <Input aria-label="Uncontrolled" defaultValue="initial" />
        <button type="reset">Reset</button>
      </form>
    )

    const input = screen.getByLabelText('Uncontrolled') as HTMLInputElement
    expect(input.value).toBe('initial')

    await user.clear(input)
    await user.type(input, 'updated')
    expect(input.value).toBe('updated')

    await user.click(screen.getByRole('button', { name: 'Reset' }))
    expect(input.value).toBe('initial')
  })

  it('renders numeric zero as "0" for value={0}', () => {
    render(<Input aria-label="Numeric zero" value={0} onChange={jest.fn()} />)
    const input = screen.getByLabelText('Numeric zero') as HTMLInputElement
    expect(input.value).toBe('0')
    expect(input).toHaveValue('0')
  })

  it('forwards native onSelect handler', () => {
    const onSelect = jest.fn()
    render(<Input aria-label="Selectable" defaultValue="hello world" onSelect={onSelect} />)
    const input = screen.getByLabelText('Selectable') as HTMLInputElement

    fireEvent.select(input, { target: { selectionStart: 0, selectionEnd: 5 } })
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect.mock.calls[0][0].target).toBe(input)
  })

  it('retains text input behavior when type is omitted and forwards explicit type', () => {
    const { rerender } = render(<Input aria-label="Typed" />)
    const textInput = screen.getByRole('textbox', { name: 'Typed' }) as HTMLInputElement
    expect(textInput.type).toBe('text')

    rerender(<Input aria-label="Typed" type="email" />)
    expect((screen.getByLabelText('Typed') as HTMLInputElement).type).toBe('email')

    rerender(<Input aria-label="Typed" type="password" />)
    expect((screen.getByLabelText('Typed') as HTMLInputElement).type).toBe('password')
  })

  it('supports checkbox checked and defaultChecked states', async () => {
    const user = userEvent.setup()
    const onChange = jest.fn()

    function ControlledCheckbox() {
      const [checked, setChecked] = React.useState(false)
      return (
        <Input
          type="checkbox"
          aria-label="Agree"
          checked={checked}
          onChange={(e) => {
            onChange(e.target.checked)
            setChecked(e.target.checked)
          }}
        />
      )
    }

    render(
      <>
        <ControlledCheckbox />
        <Input type="checkbox" aria-label="Default checked" defaultChecked />
      </>
    )

    const controlled = screen.getByRole('checkbox', { name: 'Agree' })
    const uncontrolled = screen.getByRole('checkbox', { name: 'Default checked' })

    expect(controlled).not.toBeChecked()
    expect(uncontrolled).toBeChecked()

    await user.click(controlled)
    expect(controlled).toBeChecked()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(true)

    await user.click(uncontrolled)
    expect(uncontrolled).not.toBeChecked()
  })

  it('supports file selection on type="file"', async () => {
    const user = userEvent.setup()
    const onChange = jest.fn()
    const file = new File(['hello'], 'receipt.txt', { type: 'text/plain' })

    render(<Input type="file" aria-label="Upload file" onChange={onChange} />)
    const input = screen.getByLabelText('Upload file') as HTMLInputElement

    await user.upload(input, file)

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(input.files).toHaveLength(1)
    expect(input.files?.[0]).toBe(file)
  })

  it('respects disabled and readOnly attributes', async () => {
    const user = userEvent.setup()
    const onChange = jest.fn()

    render(
      <>
        <button type="button">Before</button>
        <Input aria-label="Disabled" disabled defaultValue="locked" onChange={onChange} />
        <Input aria-label="ReadOnly" readOnly defaultValue="static" onChange={onChange} />
      </>
    )

    const before = screen.getByRole('button', { name: 'Before' })
    const disabledInput = screen.getByLabelText('Disabled') as HTMLInputElement
    const readOnlyInput = screen.getByLabelText('ReadOnly') as HTMLInputElement

    expect(disabledInput).toBeDisabled()
    expect(readOnlyInput).toHaveAttribute('readonly')

    await user.type(disabledInput, 'abc')
    await user.type(readOnlyInput, 'xyz')

    expect(disabledInput.value).toBe('locked')
    expect(readOnlyInput.value).toBe('static')
    expect(onChange).not.toHaveBeenCalled()

    before.focus()
    await user.tab()
    expect(readOnlyInput).toHaveFocus()
  })

  it('forwards ref to the actual focusable HTMLInputElement', () => {
    const ref = React.createRef<HTMLInputElement>()
    render(<Input ref={ref} aria-label="Ref input" />)

    const input = screen.getByLabelText('Ref input')
    expect(ref.current).toBeInstanceOf(HTMLInputElement)
    expect(ref.current).toBe(input)

    ref.current!.focus()
    expect(document.activeElement).toBe(ref.current)
  })

  it('retains standalone text value on Escape and lets Escape bubble', async () => {
    const user = userEvent.setup()
    const parentKeyDown = jest.fn()

    render(
      <div onKeyDown={parentKeyDown}>
        <Input aria-label="Standalone" defaultValue="keep me" />
      </div>
    )

    const input = screen.getByLabelText('Standalone') as HTMLInputElement
    input.focus()
    await user.keyboard('{Escape}')

    expect(input.value).toBe('keep me')
    expect(parentKeyDown).toHaveBeenCalledTimes(1)
    expect(parentKeyDown.mock.calls[0][0].key).toBe('Escape')
    expect(parentKeyDown.mock.calls[0][0].defaultPrevented).toBe(false)
  })

  it('keeps React controlled value semantics across direct DOM writes, parent renders, 0, and null', async () => {
    const user = userEvent.setup()
    const ref = React.createRef<HTMLInputElement>()
    const onChange = jest.fn()

    function ControlledParent({
      value,
      renderCount,
    }: {
      value: string
      renderCount: number
    }) {
      return (
        <Input
          ref={ref}
          aria-label="Controlled empty"
          value={value}
          onChange={onChange}
          data-render-count={renderCount}
        />
      )
    }

    const { rerender } = render(<ControlledParent value="" renderCount={1} />)
    expect(ref.current!.value).toBe('')

    ref.current!.value = 'script'
    await Promise.resolve()
    expect(ref.current!.value).toBe('script')

    rerender(<ControlledParent value="" renderCount={2} />)
    expect(ref.current!.value).toBe('')

    rerender(<ControlledParent value="updated" renderCount={3} />)
    expect(ref.current!.value).toBe('updated')

    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    try {
      render(
        <>
          <Input aria-label="Zero value" value={0} onChange={jest.fn()} />
          <Input aria-label="Null value" value={null as never} />
        </>
      )

      expect((screen.getByLabelText('Zero value') as HTMLInputElement).value).toBe('0')

      const nullInput = screen.getByLabelText('Null value') as HTMLInputElement
      await user.type(nullInput, 'typed')
      expect(nullInput.value).toBe('typed')
    } finally {
      consoleErrorSpy.mockRestore()
    }
  })

  it('ignores spread render and onValueChange SDK options', async () => {
    const user = userEvent.setup()
    const onChange = jest.fn()
    const onValueChange = jest.fn()
    const sdkOptions = {
      render: () => <textarea aria-label="Hijacked" />,
      onValueChange,
    } as Partial<React.ComponentProps<typeof Input>>

    render(<Input aria-label="Protected input" onChange={onChange} {...sdkOptions} />)

    const input = screen.getByLabelText('Protected input') as HTMLInputElement
    expect(input.tagName).toBe('INPUT')
    expect(screen.queryByLabelText('Hijacked')).not.toBeInTheDocument()

    await user.type(input, 'hi')
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(onValueChange).not.toHaveBeenCalled()
  })
})

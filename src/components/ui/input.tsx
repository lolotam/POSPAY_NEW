import * as React from 'react'
import { cn } from '@/lib/utils'
import { Input as UiSdkInput } from '@ui-sdk/react/input'

export type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> & {
  /** Size variant for responsive design */
  size?: 'default' | 'sm' | 'lg' | 'mobile'
}

/**
 * Options the SDK owns. They are not part of the PosPay Input contract, so a
 * caller that spreads an object holding them must not reach the SDK internals.
 */
type SdkOnlyInputOptions = {
  onValueChange?: unknown
  controller?: unknown
  debug?: boolean
  render?: unknown
}

/**
 * The SDK's `value` option is a string, and an undefined value makes it treat
 * the field as uncontrolled and follow the DOM, which fights React's
 * controlled inputs. PosPay keeps React's semantics: `undefined` and `null`
 * leave the field uncontrolled, every other value is its text.
 */
function sdkText(
  value: React.InputHTMLAttributes<HTMLInputElement>['value']
): string | undefined {
  if (value === undefined || value === null) {
    return undefined
  }
  return typeof value === 'string' ? value : String(value)
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, size = 'default', value, defaultValue, onSelect, ...rest }, ref) => {
    const {
      onValueChange: _onValueChange,
      controller: _controller,
      debug: _debug,
      render: _render,
      ...props
    } = rest as typeof rest & SdkOnlyInputOptions

    const sizeClasses = {
      default: 'h-8 px-2.5 py-1 text-sm',
      sm: 'h-7 px-2 py-0.5 text-xs',
      lg: 'h-9 px-3 py-1.5 text-sm',
      mobile: 'h-11 px-4 py-2.5 text-base min-h-[44px]',
    }

    const sizeKey = size as keyof typeof sizeClasses

    // A file input takes no value: the DOM only accepts the empty string.
    const isFile = type === 'file'

    return (
      <UiSdkInput
        {...props}
        ref={ref}
        type={type}
        value={isFile ? undefined : sdkText(value)}
        defaultValue={isFile ? undefined : sdkText(defaultValue)}
        data-pospay-input=""
        className={cn(
          'flex w-full rounded border border-[#ced4da] bg-white dark:bg-transparent shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-[#6c757d] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#0d6efd] focus-visible:border-[#86b7fe] disabled:cursor-not-allowed disabled:opacity-50',
          'text-base sm:text-sm', // Larger text on mobile for better readability
          sizeClasses[sizeKey],
          className
        )}
        // The SDK narrows `value`/`defaultValue` to strings and drops the native
        // `onSelect`, so the native element keeps PosPay's wider contract: the
        // caller's own value, in React's own types.
        render={(nativeProps) => (
          <input
            {...nativeProps}
            value={isFile ? undefined : value}
            defaultValue={isFile ? undefined : defaultValue}
            onSelect={onSelect}
          />
        )}
      />
    )
  }
)
Input.displayName = 'Input'

export { Input }

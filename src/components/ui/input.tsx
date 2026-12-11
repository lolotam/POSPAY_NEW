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

    // On a phone a text-like field gets 16px text, so iOS does not zoom on focus. Below xl
    // the same field needs a 44px touch target. The root font is 14px, so rem sizes
    // (text-base, h-11) fall short of both, and the theme's own phone rule skips elements
    // that carry a data-slot, such as this one. Same exclusions as that rule.
    const isTextLike = !['checkbox', 'radio', 'range', 'color', 'file'].includes(type ?? 'text')

    return (
      <UiSdkInput
        {...props}
        ref={ref}
        type={type}
        value={isFile ? undefined : sdkText(value)}
        defaultValue={isFile ? undefined : sdkText(defaultValue)}
        data-pospay-input=""
        className={cn(
          'flex w-full rounded border border-pp-border-strong bg-pp-surface text-pp-fg shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-pp-fg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-ring disabled:cursor-not-allowed disabled:opacity-50',
          'sm:text-sm', // as before: size sm and mobile keep 14px text from 640px up
          sizeClasses[sizeKey],
          isTextLike && 'max-md:text-[16px] max-xl:min-h-[44px] max-xl:min-w-[44px]',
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

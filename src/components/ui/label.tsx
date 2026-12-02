import * as React from 'react'
import { cn } from '@/lib/utils'
import { Label as UiSdkLabel } from '@ui-sdk/react/label'

/**
 * Options the SDK owns. They are not part of the PosPay Label contract, so a
 * caller that spreads an object holding them must not reach the SDK internals.
 */
type SdkOnlyLabelOptions = {
  debug?: boolean
  render?: unknown
}

const Label = React.forwardRef<
  HTMLLabelElement,
  React.LabelHTMLAttributes<HTMLLabelElement>
>(({ className, ...rest }, ref) => {
  const { debug: _debug, render: _render, ...props } = rest as typeof rest &
    SdkOnlyLabelOptions

  return (
    <UiSdkLabel
      {...props}
      ref={ref}
      data-pospay-label=""
      className={cn(
        'text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70',
        className
      )}
    />
  )
})
Label.displayName = 'Label'

export { Label }

import { DateInput } from '@ui-sdk/react/date-input'
import { useLocale } from 'next-intl'
import { cn } from '@/lib/utils'

type LocaleDateInputProps = {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  'aria-label'?: string
  className?: string
  dir?: 'ltr' | 'rtl' | 'auto'
}

export function LocaleDateInput({ value, onChange, disabled, 'aria-label': label, className, dir }: LocaleDateInputProps) {
  const locale = useLocale()

  return <DateInput
    locale={locale + '-u-ca-gregory-nu-latn'}
    value={value || null}
    onValueChange={date => onChange(date ?? '')}
    disabled={disabled}
    aria-label={label}
    dir={dir}
    className={cn(
      'flex h-auto min-h-[44px] min-w-0 max-w-full flex-wrap items-center gap-1',
      '[&_[role=spinbutton]]:min-h-[44px] [&_[role=spinbutton]]:min-w-[44px] [&_[role=spinbutton]]:text-center',
      className,
    )}
  />
}

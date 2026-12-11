'use client'

import { useTranslations } from 'next-intl'
import {
  OTPInput as OtpInput,
  OTPInputGroup,
  OTPInputSlot,
} from '@ui-sdk/react/otp-input'

interface OTPInputProps {
  length?: number
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}

/**
 * The one-time code of the registration.
 *
 * The field keeps the five-digit length, the copy and paste of the whole
 * code, and the one-time-code autofill of the browser. The slots are the
 * ui-sdk ones, so the code is one real field and the slots only show it.
 */
export function OTPInput({ length = 5, value, onChange, disabled }: OTPInputProps) {
  const t = useTranslations('auth')

  return (
    <OtpInput
      value={value}
      onValueChange={(next) => onChange(next)}
      maxLength={length}
      disabled={disabled}
      aria-label={t('register.verification.codeLabel')}
      className="w-full"
    >
      <OTPInputGroup className="flex gap-2 sm:gap-3 justify-center">
        {Array.from({ length }, (_, index) => (
          <OTPInputSlot
            key={index}
            index={index}
            className="w-12 h-14 sm:w-14 sm:h-16 text-center text-2xl font-bold border-2 border-white/20 rounded-md bg-white/5 text-white transition-all data-focused:ring-2 data-focused:ring-emerald-500 data-focused:border-emerald-500 disabled:opacity-50"
          />
        ))}
      </OTPInputGroup>
    </OtpInput>
  )
}

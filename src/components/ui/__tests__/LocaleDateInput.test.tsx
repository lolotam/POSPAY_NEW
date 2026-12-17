import { useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { LocaleDateInput } from '../LocaleDateInput'

function setup({ locale = 'en', initialValue = '', disabled = false, className }: {
  locale?: 'ar' | 'en'
  initialValue?: string
  disabled?: boolean
  className?: string
} = {}) {
  const onChange = jest.fn()
  function ControlledDate() {
    const [value, setValue] = useState(initialValue)
    return <LocaleDateInput aria-label="Date" value={value} disabled={disabled} className={className} onChange={date => {
      setValue(date)
      onChange(date)
    }} />
  }
  render(<NextIntlClientProvider locale={locale} timeZone="UTC">
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'}><ControlledDate /></div>
  </NextIntlClientProvider>)
  const group = screen.getByRole('group', { name: 'Date' })
  return { group, onChange, segments: within(group).getAllByRole<HTMLInputElement>('spinbutton') }
}

test('an empty string renders empty date segments', () => {
  const { group, onChange, segments } = setup()
  expect(group).toHaveAttribute('data-empty')
  expect(segments).toHaveLength(3)
  for (const segment of segments) expect(segment).toHaveValue('')
  expect(onChange).not.toHaveBeenCalled()
})

test('entering a date emits YYYY-MM-DD and clearing emits an empty string', () => {
  const { onChange, segments } = setup()
  fireEvent.paste(segments[0], { clipboardData: { getData: () => '12/17/2026' } })
  expect(onChange).toHaveBeenLastCalledWith('2026-12-17')
  fireEvent.keyDown(segments[0], { key: 'Delete' })
  expect(onChange).toHaveBeenLastCalledWith('')
  expect(segments[0]).toHaveValue('')
})

test('disabled date segments cannot be edited', () => {
  const { onChange, segments } = setup({ initialValue: '2026-12-17', disabled: true })
  for (const segment of segments) expect(segment).toBeDisabled()
  fireEvent.keyDown(segments[0], { key: 'ArrowUp' })
  expect(onChange).not.toHaveBeenCalled()
})

test('Arabic uses Latin digits and avoids the native mm/dd/yyyy placeholder', () => {
  const { group, segments } = setup({ locale: 'ar', initialValue: '2026-12-17' })
  expect(group).toHaveAttribute('dir', 'ltr')
  expect(segments.map(segment => segment.value)).toEqual(['17', '12', '2026'])
  expect(group.innerHTML).not.toMatch(/mm\/dd\/yyyy/i)
})

test.each(['ar', 'en'] as const)('empty date segments can wrap and have 44px target classes in %s', locale => {
  const { group } = setup({ locale, className: 'flex-nowrap h-8 min-h-8 [&_[role=spinbutton]]:min-w-8' })
  expect(group).toHaveClass('flex-wrap', 'h-auto', 'min-h-[44px]', 'max-w-full',
    '[&_[role=spinbutton]]:min-h-[44px]', '[&_[role=spinbutton]]:min-w-[44px]')
  expect(group).not.toHaveClass('flex-nowrap', 'h-8', 'min-h-8', '[&_[role=spinbutton]]:min-w-8')
  expect(group.innerHTML).not.toMatch(/mm\/dd\/yyyy/i)
})

/**
 * Station 2.7b, review round 4: the defects the next fix must remove.
 *
 * These tests fail on 74cdf63d:
 * - a float amount reaches the presentation as its shortest round-trip text, so
 *   the representation noise of a float product survives and the amount rounds
 *   down: 10.09 * 15 / 100 shows 1.513 while the server posts 1.514, and
 *   0.255 * 2.3 shows 0.586 instead of 0.587;
 * - the factory of the formatting layer refuses a number it cannot read
 *   exactly, so 0.1 + 0.2 shows the placeholder instead of KWD 0.300;
 * - a screen computes a money amount with floats before it shows it, instead
 *   of asking the money module the way the server does.
 */
import fs from 'node:fs'
import path from 'node:path'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { IntlTestProvider } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'
import { useCurrency } from '@/hooks/useCurrency'
import { displayMoney } from '@/lib/utils/money-values'
import { createFormatting, type FormattingContext } from '../formatting'

const REFERENCE = new Date('2026-01-02T09:00:00Z')

const COMPANY: CompanyContext = {
  tenantId: 'tenant-a',
  tenantSlug: 'tenant-a',
  tenantName: 'Tenant A',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  timezone: 'Asia/Kuwait',
  locale: 'en',
}

function Providers({ children }: { children: ReactNode }) {
  return (
    <IntlTestProvider>
      <CompanyContextProvider value={COMPANY}>
        <FormattingClockProvider referenceTime={REFERENCE}>{children}</FormattingClockProvider>
      </CompanyContextProvider>
    </IntlTestProvider>
  )
}

const CONTEXT: FormattingContext = {
  locale: 'en',
  channel: 'screen',
  dateFormat: 'DD/MM/YYYY' as FormattingContext['dateFormat'],
  timeFormat: '24h' as FormattingContext['timeFormat'],
  timeZone: 'Asia/Kuwait',
  currency: 'KWD',
  referenceTime: REFERENCE,
}

function fCurrencyOf(): (amount: number | string | null | undefined, decimals?: number) => string {
  const { result } = renderHook(() => useCurrency(), { wrapper: Providers })
  return result.current.fCurrency
}

/** The amount of a fifteen percent refund of 10.090, computed the way a screen computes it. */
const FLOAT_PERCENT = (10.09 * 15) / 100
/** The amount of 2.3 units at 0.255, computed the way a screen computes it. */
const FLOAT_PRODUCT = 0.255 * 2.3

describe('2.7b review round 4: a float amount reaches the presentation without its noise', () => {
  it('displayMoney shows the percentage the server posts', () => {
    // percentOf('10.090', 15, 'KWD') is 1.514: the half rounds away from zero.
    expect(displayMoney(FLOAT_PERCENT, 'KWD')).toBe('1.514')
  })

  it('fCurrency shows the percentage the server posts', () => {
    const text = fCurrencyOf()(FLOAT_PERCENT)
    expect(text).toContain('1.514')
    expect(text).not.toContain('1.513')
  })

  it('displayMoney shows the product the server posts', () => {
    // mulMoney('0.255', '2.3', 'KWD') is 0.587.
    expect(displayMoney(FLOAT_PRODUCT, 'KWD')).toBe('0.587')
  })

  it('fCurrency shows the product the server posts', () => {
    const text = fCurrencyOf()(FLOAT_PRODUCT)
    expect(text).toContain('0.587')
    expect(text).not.toContain('0.586')
  })

  it('displayMoney still rounds an amount below the half once, to 1.234', () => {
    expect(displayMoney(1.2344999, 'KWD')).toBe('1.234')
  })

  it('displayMoney keeps every digit of a wide amount', () => {
    expect(displayMoney(Number('9999999999999.998'), 'KWD')).toBe('9,999,999,999,999.998')
    expect(displayMoney(Number.MAX_SAFE_INTEGER, 'KWD')).toBe('9,007,199,254,740,991.000')
  })

  it('fCurrency keeps every digit of a wide amount', () => {
    const fCurrency = fCurrencyOf()
    expect(fCurrency(Number('9999999999999.998'))).toContain('9,999,999,999,999.998')
    expect(fCurrency(Number.MAX_SAFE_INTEGER)).toBe('د.ك 9,007,199,254,740,991.000')
  })

  it('reads the exponent form of a number as the decimal it stands for', () => {
    expect(displayMoney(1e21, 'KWD')).toBe('1,000,000,000,000,000,000,000.000')
    expect(displayMoney(1e-7, 'KWD')).toBe('0.000')
    expect(displayMoney(-1e-7, 'KWD')).toBe('0.000')
  })

  it('keeps the behaviour of a value that cannot be read', () => {
    expect(() => displayMoney(Number.NaN, 'KWD')).toThrow(TypeError)
    expect(() => displayMoney(Number.POSITIVE_INFINITY, 'KWD')).toThrow(TypeError)
    expect(() => displayMoney(Number.NEGATIVE_INFINITY, 'KWD')).toThrow(TypeError)

    const fCurrency = fCurrencyOf()
    expect(fCurrency(Number.NaN)).toBe('د.ك 0.000')
    expect(fCurrency(Number.POSITIVE_INFINITY)).toBe('د.ك 0.000')
    expect(fCurrency(Number.NEGATIVE_INFINITY)).toBe('د.ك 0.000')
  })
})

describe('2.7b review round 4: the factory reads a number the way the screen helpers do', () => {
  it('shows the amount of a float sum instead of the placeholder', () => {
    const formatting = createFormatting(CONTEXT)
    expect(formatting.formatMoney(0.1 + 0.2)).toBe('KWD 0.300')
  })

  it('shows the amount of a float product', () => {
    const formatting = createFormatting(CONTEXT)
    expect(formatting.formatMoney(FLOAT_PERCENT)).toBe('KWD 1.514')
  })

  it('keeps the placeholder of a value it cannot read', () => {
    const formatting = createFormatting(CONTEXT)
    expect(formatting.formatMoney(Number.NaN)).toBe('-')
    expect(formatting.formatMoney(Number.POSITIVE_INFINITY)).toBe('-')
    expect(formatting.formatMoney(Number.NEGATIVE_INFINITY)).toBe('-')
  })
})

describe('2.7b review round 4: a screen computes money with the money module', () => {
  /** The roots of the screens of the app; API routes are server code. */
  const ROOTS = ['src/app', 'src/components']
  /** The calls that put an amount on a screen. */
  const DISPLAY_CALLS = ['displayMoney', 'fCurrency', 'formatMoney']

  function screenFiles(root: string): string[] {
    const files: string[] = []
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      const full = path.join(root, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === '__tests__' || entry.name === 'api') continue
        files.push(...screenFiles(full))
        continue
      }
      if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) files.push(full)
    }
    return files
  }

  /** The text of a call without its string literals, so a path in a string is not an operator. */
  function withoutLiterals(text: string): string {
    return text.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, '""')
  }

  /** The first argument of a call, at the top level of its parentheses. */
  function firstArgument(source: string, afterOpen: number): string {
    let depth = 1
    let index = afterOpen
    while (index < source.length && depth > 0) {
      const character = source[index]
      if (character === '(') depth += 1
      else if (character === ')') depth -= 1
      else if (character === ',' && depth === 1) return source.slice(afterOpen, index)
      index += 1
    }
    return source.slice(afterOpen, index)
  }

  it('computes no amount with floats inside a call that shows money', () => {
    const offenders: string[] = []

    for (const root of ROOTS) {
      for (const file of screenFiles(root)) {
        const source = fs.readFileSync(file, 'utf8')

        for (const name of DISPLAY_CALLS) {
          const pattern = new RegExp(`\\b${name}\\s*\\(`, 'g')
          let match = pattern.exec(source)
          while (match) {
            const argument = withoutLiterals(firstArgument(source, match.index + match[0].length))
            const arithmetic = /[*/+]/.test(argument) || /[\w)\]]\s*-\s*[\w(.]/.test(argument)
            if (arithmetic) {
              const line = source.slice(0, match.index).split('\n').length
              offenders.push(`${file}:${line} ${name}(${argument.replace(/\s+/g, ' ').trim()})`)
            }
            match = pattern.exec(source)
          }
        }
      }
    }

    expect(offenders).toEqual([])
  })
})

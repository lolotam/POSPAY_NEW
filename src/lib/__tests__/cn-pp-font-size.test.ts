import { cn } from '@/lib/utils'

describe('cn with PosPay font-size classes', () => {
  it('keeps both font-size and foreground colour classes', () => {
    expect(cn('text-pp-sm', 'text-pp-fg-soft')).toBe('text-pp-sm text-pp-fg-soft')
  })

  it('keeps only the latter PosPay font-size class when two sizes conflict', () => {
    expect(cn('text-pp-sm', 'text-pp-lg')).toBe('text-pp-lg')
  })

  it('keeps only the latter PosPay colour class when two colours conflict', () => {
    expect(cn('text-pp-fg', 'text-pp-accent')).toBe('text-pp-accent')
  })

  it('resolves a standard Tailwind font-size class against a PosPay font-size class', () => {
    expect(cn('text-sm', 'text-pp-xs')).toBe('text-pp-xs')
  })
})

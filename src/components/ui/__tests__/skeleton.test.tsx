import * as React from 'react'
import { render } from '@testing-library/react'

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

import {
  Skeleton,
  SkeletonText,
  SkeletonAvatar,
  SkeletonCard,
  SkeletonTable,
  SkeletonForm,
  SkeletonListItem,
  SkeletonList,
  PageSkeleton,
} from '@/components/ui/skeleton'
import {
  Skeleton as BarrelSkeleton,
  SkeletonText as BarrelSkeletonText,
  SkeletonAvatar as BarrelSkeletonAvatar,
  SkeletonCard as BarrelSkeletonCard,
  SkeletonTable as BarrelSkeletonTable,
  SkeletonForm as BarrelSkeletonForm,
  SkeletonListItem as BarrelSkeletonListItem,
  SkeletonList as BarrelSkeletonList,
  PageSkeleton as BarrelPageSkeleton,
} from '@/components/ui'

describe('Skeleton suite', () => {
  it('exports all nine components identically from direct and barrel entry points', () => {
    expect(BarrelSkeleton).toBe(Skeleton)
    expect(BarrelSkeletonText).toBe(SkeletonText)
    expect(BarrelSkeletonAvatar).toBe(SkeletonAvatar)
    expect(BarrelSkeletonCard).toBe(SkeletonCard)
    expect(BarrelSkeletonTable).toBe(SkeletonTable)
    expect(BarrelSkeletonForm).toBe(SkeletonForm)
    expect(BarrelSkeletonListItem).toBe(SkeletonListItem)
    expect(BarrelSkeletonList).toBe(SkeletonList)
    expect(BarrelPageSkeleton).toBe(PageSkeleton)
  })

  it('supports pulse/shimmer animations and inline style with pp surface token', () => {
    const { container, rerender } = render(<Skeleton style={{ width: 120 }} />)
    const el = container.firstElementChild as HTMLElement
    expect(el).toHaveClass('bg-pp-surface-3', 'rounded-pp-md', 'animate-pulse')
    expect(el).toHaveStyle({ width: '120px' })

    rerender(<Skeleton animation="shimmer" className="h-6" />)
    expect(container.firstElementChild).toHaveClass('skeleton-shimmer', 'h-6')
    expect(container.firstElementChild).not.toHaveClass('animate-pulse')
  })

  it('renders SkeletonText with line count and lastLineWidth', () => {
    const { container } = render(<SkeletonText lines={3} lastLineWidth="1/2" />)
    const lines = container.firstElementChild?.children
    expect(lines).toHaveLength(3)
    expect(lines?.[0]).toHaveClass('w-full')
    expect(lines?.[1]).toHaveClass('w-full')
    expect(lines?.[2]).toHaveClass('w-1/2')
  })

  it('renders SkeletonAvatar sizes', () => {
    const { container, rerender } = render(<SkeletonAvatar size="sm" />)
    expect(container.firstElementChild).toHaveClass('rounded-full', 'h-8', 'w-8')
    rerender(<SkeletonAvatar size="xl" />)
    expect(container.firstElementChild).toHaveClass('h-16', 'w-16')
  })

  it('renders SkeletonCard, SkeletonTable, SkeletonForm, SkeletonList, and PageSkeleton layouts', () => {
    const { container: cardC } = render(<SkeletonCard hasHeader lines={2} hasFooter />)
    expect(cardC.firstElementChild).toHaveClass('bg-pp-surface', 'border-pp-border')

    const { container: tableC } = render(
      <SkeletonTable columns={3} rows={2} columnWidths={['20%', 'auto', '30%']} />,
    )
    expect(tableC.querySelectorAll('.animate-pulse')).toHaveLength(3 + 2 * 3)

    const { container: formC } = render(<SkeletonForm fields={3} columns={2} hasSubmit />)
    expect(formC.querySelector('.md\\:grid-cols-2')).toBeInTheDocument()

    const { container: listC } = render(<SkeletonList items={4} dividers />)
    expect(listC.firstElementChild).toHaveClass('divide-y', 'divide-pp-border')
    expect(listC.firstElementChild?.children).toHaveLength(4)

    for (const layout of ['list', 'detail', 'form', 'dashboard'] as const) {
      const { container } = render(<PageSkeleton layout={layout} />)
      expect(container.firstElementChild).not.toBeNull()
    }
  })
})

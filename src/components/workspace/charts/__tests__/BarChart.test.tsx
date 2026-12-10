jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}))

import React from 'react'
import { render } from '@testing-library/react'
import BarChart from '@/components/workspace/charts/BarChart'

describe('BarChart', () => {
  it('renders a visible bar below the baseline for a negative value while keeping all-positive bars above the baseline', () => {
    const { container: negContainer } = render(
      <BarChart
        labels={['Positive', 'Negative']}
        datasets={[{ label: 'Net', data: [100, -50] }]}
      />,
    )

    const negBaseline = negContainer.querySelector('line[stroke="var(--pp-border-strong)"]')
    expect(negBaseline).not.toBeNull()
    const negZeroY = Number(negBaseline!.getAttribute('y1'))

    const negBars = Array.from(negContainer.querySelectorAll('g[style*="cursor: pointer"] rect'))
    expect(negBars).toHaveLength(2)

    const [posRect, negRect] = negBars
    const posY = Number(posRect.getAttribute('y'))
    const posHeight = Number(posRect.getAttribute('height'))
    expect(Number(posRect.getAttribute('width'))).toBeGreaterThan(0)
    expect(posHeight).toBeGreaterThan(0)
    expect(posY + posHeight).toBeCloseTo(negZeroY, 5)

    const negY = Number(negRect.getAttribute('y'))
    const negHeight = Number(negRect.getAttribute('height'))
    expect(Number(negRect.getAttribute('width'))).toBeGreaterThan(0)
    expect(negHeight).toBeGreaterThan(0)
    expect(negY).toBeCloseTo(negZeroY, 5)
    expect(negY + negHeight).toBeGreaterThan(negZeroY)

    const { container: posContainer } = render(
      <BarChart
        labels={['Jan', 'Feb']}
        datasets={[{ label: 'Sales', data: [100, 200] }]}
      />,
    )

    const posBaseline = posContainer.querySelector('line[stroke="var(--pp-border-strong)"]')
    expect(posBaseline).not.toBeNull()
    const posZeroY = Number(posBaseline!.getAttribute('y1'))
    expect(posZeroY).toBe(240)

    const posBars = Array.from(posContainer.querySelectorAll('g[style*="cursor: pointer"] rect'))
    expect(posBars).toHaveLength(2)
    for (const bar of posBars) {
      const y = Number(bar.getAttribute('y'))
      const height = Number(bar.getAttribute('height'))
      expect(Number(bar.getAttribute('width'))).toBeGreaterThan(0)
      expect(height).toBeGreaterThan(0)
      expect(y).toBeLessThan(posZeroY)
      expect(y + height).toBeCloseTo(posZeroY, 5)
    }
  })
})

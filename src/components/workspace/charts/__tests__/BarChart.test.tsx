// The language of the screen: the chart writes its abbreviated values in
// the compact form of that language.
const mockLocaleState = { locale: 'en' }

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => mockLocaleState.locale,
}))

jest.mock('@/components/i18n/FormattingClockProvider', () => ({
  useFormattingClock: () => new Date('2024-01-15T12:00:00Z'),
}))

import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import BarChart from '@/components/workspace/charts/BarChart'
import LineChart from '@/components/workspace/charts/LineChart'

it('builds formatters on first use and reuses them across a hundred chart labels', () => {
  const labels = Array.from({ length: 100 }, (_, index) => `L${index}`)
  const data = Array.from({ length: 100 }, (_, index) => index + 0.125)

  const built = jest.spyOn(Intl, 'NumberFormat')
  try {
    const { container } = render(
      <BarChart labels={labels} datasets={[{ label: 'Sales', data }]} />,
    )
    const axisFormatters = built.mock.calls.length
    expect(axisFormatters).toBeGreaterThan(0)
    const bars = container.querySelectorAll('g[style*="cursor: pointer"]')
    expect(bars).toHaveLength(100)

    fireEvent.mouseEnter(bars[0])
    const firstTooltipFormatters = built.mock.calls.length - axisFormatters
    expect(firstTooltipFormatters).toBeGreaterThan(0)
    bars.forEach((bar, index) => {
      fireEvent.mouseEnter(bar)
      expect(bar.querySelector('text')).toHaveTextContent(`${index}.125`)
    })
    expect(built).toHaveBeenCalledTimes(axisFormatters + firstTooltipFormatters)
  } finally {
    built.mockRestore()
  }
})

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

  it('renders a non-zero height bar inside the svg when given a single negative value [-10]', () => {
    const { container } = render(
      <BarChart
        labels={['Loss']}
        datasets={[{ label: 'Net', data: [-10] }]}
      />,
    )

    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    const [, , svgWidth, svgHeight] = svg!.getAttribute('viewBox')!.split(' ').map(Number)

    const baseline = container.querySelector('line[stroke="var(--pp-border-strong)"]')
    expect(baseline).not.toBeNull()
    const zeroY = Number(baseline!.getAttribute('y1'))
    expect(zeroY).toBeGreaterThanOrEqual(0)
    expect(zeroY).toBeLessThan(svgHeight)

    const bars = Array.from(container.querySelectorAll('g[style*="cursor: pointer"] rect'))
    expect(bars).toHaveLength(1)

    const x = Number(bars[0].getAttribute('x'))
    const y = Number(bars[0].getAttribute('y'))
    const width = Number(bars[0].getAttribute('width'))
    const height = Number(bars[0].getAttribute('height'))

    expect(width).toBeGreaterThan(0)
    expect(height).toBeGreaterThan(0)
    expect(x).toBeGreaterThanOrEqual(0)
    expect(x + width).toBeLessThanOrEqual(svgWidth)
    expect(y).toBeCloseTo(zeroY, 5)
    expect(y).toBeGreaterThanOrEqual(0)
    expect(y + height).toBeLessThanOrEqual(svgHeight)
  })

  it('draws all bars and the zero line within the plot area for all-negative values [-20, -10]', () => {
    const { container } = render(
      <BarChart
        labels={['Jan', 'Feb']}
        datasets={[{ label: 'Net', data: [-20, -10] }]}
      />,
    )

    const baseline = container.querySelector('line[stroke="var(--pp-border-strong)"]')
    expect(baseline).not.toBeNull()

    // Plot area bounds from BarChart layout: left=60, right=580, top=20, bottom=240
    const plotLeft = 60
    const plotRight = 580
    const plotTop = 20
    const plotBottom = 240

    const zeroX1 = Number(baseline!.getAttribute('x1'))
    const zeroX2 = Number(baseline!.getAttribute('x2'))
    const zeroY1 = Number(baseline!.getAttribute('y1'))
    const zeroY2 = Number(baseline!.getAttribute('y2'))
    expect(zeroX1).toBe(plotLeft)
    expect(zeroX2).toBe(plotRight)
    expect(zeroY1).toBe(zeroY2)
    expect(zeroY1).toBeGreaterThanOrEqual(plotTop)
    expect(zeroY1).toBeLessThan(plotBottom)

    const bars = Array.from(container.querySelectorAll('g[style*="cursor: pointer"] rect'))
    expect(bars).toHaveLength(2)

    for (const bar of bars) {
      const x = Number(bar.getAttribute('x'))
      const y = Number(bar.getAttribute('y'))
      const width = Number(bar.getAttribute('width'))
      const height = Number(bar.getAttribute('height'))

      expect(width).toBeGreaterThan(0)
      expect(height).toBeGreaterThan(0)
      expect(x).toBeGreaterThanOrEqual(plotLeft)
      expect(x + width).toBeLessThanOrEqual(plotRight)
      expect(y).toBeCloseTo(zeroY1, 5)
      expect(y).toBeGreaterThanOrEqual(plotTop)
      expect(y + height).toBeLessThanOrEqual(plotBottom)
    }

    expect(Number(bars[0].getAttribute('height'))).toBeGreaterThan(Number(bars[1].getAttribute('height')))
  })

  it('keeps all tick y-coordinates inside the plot and renders unique keys without React key warnings for [-0.8]', () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { container } = render(
        <BarChart
          labels={['Loss']}
          datasets={[{ label: 'Net', data: [-0.8] }]}
        />,
      )

      const keyWarnings = errorSpy.mock.calls.filter((args) =>
        args.some((arg) => String(arg).toLowerCase().includes('same key')),
      )
      expect(keyWarnings).toHaveLength(0)

      // Plot vertical bounds: paddingTop = 20, svgHeight - paddingBottom = 240
      const plotTop = 20
      const plotBottom = 240
      const gridLines = Array.from(container.querySelectorAll('line[stroke="var(--pp-border)"]'))
      expect(gridLines).toHaveLength(6)

      for (const line of gridLines) {
        const y1 = Number(line.getAttribute('y1'))
        const y2 = Number(line.getAttribute('y2'))
        expect(y1).toBeCloseTo(y2, 5)
        expect(y1).toBeGreaterThanOrEqual(plotTop - 1e-6)
        expect(y1).toBeLessThanOrEqual(plotBottom + 1e-6)
      }
    } finally {
      errorSpy.mockRestore()
    }
  })
})

describe('BarChart through the shared formatting layer (station 2.7)', () => {
  afterEach(() => {
    mockLocaleState.locale = 'en'
  })

  it.each([
    ['bar', BarChart, 'g[style*="cursor: pointer"]'],
    ['line', LineChart, 'g[style*="cursor: pointer"]'],
  ] as const)('keeps the original value in the %s tooltip', (_kind, Chart, pointSelector) => {
    mockLocaleState.locale = 'ar'
    const { container, rerender } = render(
      <Chart labels={['a']} datasets={[{ label: 'Sales', data: [0.04] }]} />,
    )
    fireEvent.mouseEnter(container.querySelector(pointSelector)!)
    expect(screen.getByText('0.04')).toBeInTheDocument()
    rerender(<Chart labels={['a']} datasets={[{ label: 'Sales', data: [0.04] }]} money />)
    expect(screen.getByText('0.040')).toBeInTheDocument()
  })

  it('writes the abbreviated values of the chart in the compact form of the language', () => {
    mockLocaleState.locale = 'ar'

    const { container } = render(
      <BarChart
        labels={['يناير']}
        datasets={[{ label: 'المبيعات', data: [1500000] }]}
      />,
    )

    // The chart abbreviates its values, so the abbreviation is the compact
    // form of the language of the screen.
    expect(container.textContent).toContain('مليون')
    expect(container.textContent).not.toContain('1.5M')
  })

  it('keeps the raw points of the chart and their order', () => {
    const { container } = render(
      <BarChart
        labels={['a', 'b', 'c']}
        datasets={[{ label: 'Sales', data: [100, 200, 300] }]}
      />,
    )

    const bars = Array.from(container.querySelectorAll('g[style*="cursor: pointer"] rect'))
    const heights = bars.map((bar) => Number(bar.getAttribute('height')))

    expect(heights).toHaveLength(3)
    expect(heights[0]).toBeLessThan(heights[1])
    expect(heights[1]).toBeLessThan(heights[2])
  })
})

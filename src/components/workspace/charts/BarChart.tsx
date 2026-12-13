'use client'

import React, { useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'

const DEFAULT_COLORS = ['#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#ef4444', '#06b6d4', '#f97316', '#ec4899']

const THEME_COLORS: Record<string, string> = {
  blue: '#3b82f6',
  green: '#22c55e',
  violet: '#8b5cf6',
  amber: '#f59e0b',
  emerald: '#10b981',
  red: '#ef4444',
  purple: '#a855f7',
  slate: '#64748b',
}

interface ChartProps {
  labels: string[]
  datasets: Array<{
    label: string
    data: number[]
    colors?: string[]
  }>
  height?: number
  color?: string
  money?: boolean
}

export default function BarChart({ labels, datasets, height = 300, color = 'blue', money }: ChartProps) {
  const t = useTranslations('workspace')
  // The formatting of the screen: one set of formatters for the whole chart.
  const formatting = useFormatting()
  const [hoveredBar, setHoveredBar] = useState<{ datasetIndex: number; barIndex: number } | null>(null)

  const themeColor = THEME_COLORS[color] || THEME_COLORS.blue

  const { maxValue, minValue, yTicks, hasData } = useMemo(() => {
    const allValues = datasets.flatMap(d => d.data.map(v => Number(v) || 0))
    if (allValues.length === 0 || allValues.every(v => v === 0)) {
      return { maxValue: 0, minValue: 0, yTicks: [0], hasData: false }
    }
    const rawMax = Math.max(...allValues)
    const rawMin = Math.min(...allValues)
    // Round up to a nice number
    const magnitude = Math.pow(10, Math.floor(Math.log10(Math.max(Math.abs(rawMax), Math.abs(rawMin)) || 1)))
    // The domain of the values always holds the zero: the bars stand on the
    // zero line of the chart, up for a positive value and down for a negative
    // one. When every value is negative the zero line stands at the top of
    // the chart and the bars grow down from it; without the zero the line
    // would leave the chart and the bars would be clipped.
    const maxValue = rawMax > 0 ? Math.ceil(rawMax / magnitude) * magnitude : 0
    const minValue = rawMin < 0 ? Math.floor(rawMin / magnitude) * magnitude : 0
    const tickCount = 5
    const ticks: number[] = []
    for (let i = 0; i <= tickCount; i++) {
      // The coordinate of a tick keeps its precision. A rounded tick can
      // leave the range of the values: with a single value of -0.8 the
      // range reaches -1, and the line of the tick is drawn outside of the
      // chart.
      ticks.push(minValue + ((maxValue - minValue) / tickCount) * i)
    }
    return { maxValue, minValue, yTicks: ticks, hasData: true }
  }, [datasets])

  if (!labels.length || !datasets.length || !hasData) {
    return (
      <div
        style={{ height, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        className="text-sm text-pp-fg-muted"
      >
        {t('blocks.noData')}
      </div>
    )
  }

  // Layout constants
  const svgWidth = 600
  const svgHeight = 300
  const paddingLeft = 60
  const paddingRight = 20
  const paddingTop = 20
  const paddingBottom = 60
  const chartWidth = svgWidth - paddingLeft - paddingRight
  const chartHeight = svgHeight - paddingTop - paddingBottom

  // The scale of the chart: from the lowest value to the highest one. The
  // bars stand on the zero line of that scale: up for a positive value, down
  // for a negative one. With only positive values the zero line is the
  // bottom of the chart, as it always was.
  const scaleHeight = maxValue - minValue
  const zeroY = scaleHeight > 0
    ? paddingTop + chartHeight * (maxValue / scaleHeight)
    : paddingTop + chartHeight

  const datasetCount = datasets.length
  const groupCount = labels.length
  const groupWidth = chartWidth / groupCount
  const groupPadding = groupWidth * 0.2
  const barAreaWidth = groupWidth - groupPadding
  const barWidth = Math.min(barAreaWidth / datasetCount, 60)
  const barGap = datasetCount > 1 ? Math.max((barAreaWidth - barWidth * datasetCount) / (datasetCount - 1), 2) : 0
  const totalBarsWidth = barWidth * datasetCount + barGap * (datasetCount - 1)
  const barGroupOffset = (groupWidth - totalBarsWidth) / 2

  const shouldRotateLabels = groupCount > 6

  /**
   * The label of an axis tick.
   *
   * The chart abbreviates its values, so the abbreviation is the compact
   * form of the language: "1.5 مليون" in Arabic and "1.5M" in English. The
   * point itself keeps its own value: the chart draws the raw number.
   */
  const formatValue = (v: number | undefined | null) =>
    formatting.formatCompact(Number(v) || 0, {
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    })

  // The label of a tick is rounded for the reader; the line of the tick
  // keeps the exact coordinate of the value.
  const roundTick = (value: number) => Math.round(value * 100) / 100

  return (
    <div style={{ width: '100%', height }}>
      <svg
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        width="100%"
        height="100%"
        preserveAspectRatio="xMidYMid meet"
        style={{ overflow: 'visible' }}
      >
        {/* Gridlines */}
        {yTicks.map((tick, index) => {
          const y = zeroY - (tick / scaleHeight) * chartHeight
          return (
            // The key is the place of the tick: two ticks of the same value
            // would be the same key, and the chart would lose one of them.
            <g key={`grid-${index}`}>
              <line
                x1={paddingLeft}
                y1={y}
                x2={svgWidth - paddingRight}
                y2={y}
                stroke="var(--pp-border)"
                strokeWidth={1}
                strokeDasharray={tick === 0 ? undefined : '4,4'}
              />
              <text
                x={paddingLeft - 8}
                y={y + 4}
                textAnchor="end"
                fill="var(--pp-fg-muted)"
                fontSize={11}
              >
                {formatValue(roundTick(tick))}
              </text>
            </g>
          )
        })}

        {/* X-axis baseline */}
        <line
          x1={paddingLeft}
          y1={zeroY}
          x2={svgWidth - paddingRight}
          y2={zeroY}
          stroke="var(--pp-border-strong)"
          strokeWidth={1}
        />

        {/* Bars */}
        {datasets.map((dataset, di) =>
          dataset.data.map((rawValue, bi) => {
            const value = Number(rawValue) || 0
            // The bar stands on the zero line: up for a positive value, down
            // for a negative one.
            const barHeight = scaleHeight > 0 ? (Math.abs(value) / scaleHeight) * chartHeight : 0
            const x = paddingLeft + bi * groupWidth + barGroupOffset + di * (barWidth + barGap)
            const y = value >= 0 ? zeroY - barHeight : zeroY
            const barColor = dataset.colors?.[bi]
              || (datasetCount > 1 ? DEFAULT_COLORS[di % DEFAULT_COLORS.length] : themeColor)
            const isHovered = hoveredBar?.datasetIndex === di && hoveredBar?.barIndex === bi
            const opacity = hoveredBar === null ? 1 : isHovered ? 1 : 0.5
            const tooltip = isHovered && (money
              ? formatting.formatMoney(value, { symbol: false })
              : formatting.formatQuantity(value))
            const tooltipWidth = Math.max(60, (tooltip || '').length * 7 + 16)

            return (
              <g
                key={`bar-${di}-${bi}`}
                onMouseEnter={() => setHoveredBar({ datasetIndex: di, barIndex: bi })}
                onMouseLeave={() => setHoveredBar(null)}
                style={{ cursor: 'pointer' }}
              >
                <rect
                  x={x}
                  y={y}
                  width={barWidth}
                  height={Math.max(barHeight, 0)}
                  fill={barColor}
                  rx={2}
                  ry={2}
                  opacity={opacity}
                  style={{
                    transition: 'height 0.4s ease, y 0.4s ease, opacity 0.2s ease',
                  }}
                />
                {tooltip && (
                  <g>
                    <rect
                      x={x + (barWidth - tooltipWidth) / 2}
                      y={value >= 0 ? y - 28 : y + barHeight + 6}
                      width={tooltipWidth}
                      height={22}
                      rx={4}
                      fill="#1f2937"
                    />
                    <text
                      x={x + barWidth / 2}
                      y={value >= 0 ? y - 13 : y + barHeight + 21}
                      textAnchor="middle"
                      fill="white"
                      fontSize={11}
                      fontWeight={500}
                    >
                      {tooltip}
                    </text>
                  </g>
                )}
              </g>
            )
          })
        )}

        {/* X-axis labels */}
        {labels.map((label, i) => {
          const x = paddingLeft + i * groupWidth + groupWidth / 2
          const y = paddingTop + chartHeight + 16
          const truncated = label.length > 12 ? label.slice(0, 11) + '...' : label

          return (
            <text
              key={`label-${i}`}
              x={shouldRotateLabels ? x : x}
              y={shouldRotateLabels ? y : y}
              textAnchor={shouldRotateLabels ? 'end' : 'middle'}
              fill="var(--pp-fg-muted)"
              fontSize={11}
              transform={shouldRotateLabels ? `rotate(-35, ${x}, ${y})` : undefined}
            >
              {truncated}
            </text>
          )
        })}

        {/* Legend (for multiple datasets) */}
        {datasetCount > 1 && (
          <g>
            {datasets.map((dataset, di) => {
              const legendX = paddingLeft + di * 120
              const legendY = svgHeight - 5
              const legendColor = DEFAULT_COLORS[di % DEFAULT_COLORS.length]
              return (
                <g key={`legend-${di}`}>
                  <rect x={legendX} y={legendY - 8} width={10} height={10} fill={legendColor} rx={2} />
                  <text x={legendX + 14} y={legendY} fill="var(--pp-fg-muted)" fontSize={11}>
                    {dataset.label}
                  </text>
                </g>
              )
            })}
          </g>
        )}
      </svg>
    </div>
  )
}

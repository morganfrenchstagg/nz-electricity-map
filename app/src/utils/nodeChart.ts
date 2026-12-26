import type Highcharts from 'highcharts'
import type { RecentData } from '../types'
import type { AggregatePeriod } from '../hooks/useAggregates'
import {
  DATETIME_LABEL_FORMATS,
  FIT_TO_CONTAINER,
  columnFillEvents,
  midnightPlotLines,
  timeCrosshair,
  withGaps,
} from './chart'
import type { ChartData } from './chart'
import { PERCENT_UNIT } from './format'
import { nzLocalMs } from './time'
import type { TooltipRow } from './tooltipHtml'

const identity = (value: number) => value

interface NodeChartOptions {
  chartData: ChartData
  aggregatePeriod: AggregatePeriod | null
  // The codes the user has shown; the rest are charted hidden
  effectiveCodes: Set<string>
  // A generator's units are areas, which become columns for the aggregate
  // views' totals. A substation's buses and generators are lines.
  type: 'area' | 'line'
  stacking?: Highcharts.OptionsStackingValue
  labelFor: (code: string) => string
  colourFor: (code: string) => string
  // Applied to every value, e.g. to chart a substation's load
  transformValue?: (value: number) => number
  // Charted after the codes' series
  extraSeries?: Highcharts.SeriesOptionsType[]
  // Charted before them, so on top of their stack
  topSeries?: Highcharts.SeriesOptionsType[]
  legend?: boolean
  yAxis: Highcharts.YAxisOptions
  tooltipFormatter: Highcharts.TooltipFormatterCallbackFunction
  // The chart's name and description for screen readers (see timeChartAccessibility)
  accessibility: Pick<Highcharts.Options, 'lang' | 'accessibility'>
}

// The chart GeneratorPanel and SubstationPanel share: a series per code, and a
// line at each midnight of the dispatch data, around each panel's own axis,
// tooltip and extra series.
export function nodeChartOptions({
  chartData,
  aggregatePeriod,
  effectiveCodes,
  type,
  stacking,
  labelFor,
  colourFor,
  transformValue = identity,
  extraSeries = [],
  topSeries = [],
  legend = false,
  yAxis,
  tooltipFormatter,
  accessibility,
}: NodeChartOptions): Highcharts.Options {
  const isAggregate = aggregatePeriod !== null
  // Aggregate totals: stacked areas become stacked columns (which already stack
  // negative values separately, so no 'neg' stack), and lines get markers.
  const columns = isAggregate && type === 'area'

  const series: Highcharts.SeriesOptionsType[] = chartData.codes.map((code) => {
    const points: [number, number][] = chartData.rows.map((row) => [
      nzLocalMs(row.time),
      transformValue(row[code] as number),
    ])
    const colour = colourFor(code)
    return {
      type: columns ? 'column' : type,
      // Its code, which the tooltip finds it by (see codeOf)
      id: code,
      name: labelFor(code),
      color: colour,
      // Highcharts rounds each column's edges to whole pixels separately, so a
      // boundary landing on a half pixel can round apart and leave a 1px gap.
      // A border in the column's own colour (see plotOptions.column) covers it.
      // Zero-height columns skip the border, or it would draw as a 1px line.
      borderColor: colour,
      visible: effectiveCodes.has(code),
      data: isAggregate ? points.map(([x, y]) => (y === 0 ? { x, y, borderWidth: 0 } : [x, y])) : withGaps(points),
      stack: isAggregate ? undefined : chartData.rows.some((row) => (row[code] as number) < 0) ? 'neg' : 'pos',
      marker: { enabled: isAggregate && type === 'line', radius: 3 },
      events: columnFillEvents(aggregatePeriod),
      animation: false,
    }
  })

  return {
    chart: {
      ...FIT_TO_CONTAINER,
      type,
      height: null,
      animation: false,
      backgroundColor: 'var(--color-surface)',
      className: columns ? 'aggregate-columns' : undefined, // see index.css
    },
    title: { text: undefined },
    ...accessibility,
    credits: { enabled: false },
    legend: { enabled: legend, itemStyle: { fontWeight: 'normal' } },
    xAxis: {
      type: 'datetime',
      dateTimeLabelFormats: DATETIME_LABEL_FORMATS,
      plotLines: isAggregate ? [] : midnightPlotLines(chartData.rows.map((row) => row.time)),
      crosshair: timeCrosshair(columns),
    },
    yAxis,
    tooltip: {
      shared: true,
      useHTML: true,
      formatter: tooltipFormatter,
    },
    plotOptions: {
      area: {
        lineWidth: 1.5,
        fillOpacity: 0.8,
        stacking,
      },
      column: {
        borderWidth: 1,
        borderRadius: 0,
        pointPadding: 0,
        groupPadding: 0,
        stacking,
      },
    },
    // Each in its place, as a chart updated in place would otherwise add a
    // series shown again after the rest, at the bottom of the stack
    series: [...topSeries, ...series, ...extraSeries].map((s, index) => ({ ...s, index })),
  }
}

// Each charted code's price at each dispatch timestamp. Built once per chart
// rather than per tooltip, which fires on every mouse move. A node can have no
// price at some timestamps, so values may be null.
export function pricesByTime(
  recentData: RecentData | null,
  codes: string[],
): Map<number, Record<string, number | null>> {
  const prices = new Map<number, Record<string, number | null>>()
  if (!recentData?.pricing) return prices
  const indices = codes.map((c) => recentData.series.indexOf(c) + 1)
  for (const row of recentData.pricing) {
    const ms = nzLocalMs(row[0] as string)
    const entry: Record<string, number | null> = {}
    codes.forEach((code, i) => {
      entry[code] = row[indices[i]] as number | null
    })
    prices.set(ms, entry)
  }
  return prices
}

interface TooltipRowContext {
  // The charted codes, in series order
  codes: string[]
  // Each code's price at the tooltip's time
  prices: Record<string, number | null> | undefined
  // Whether it has a column of them (see hasPrices)
  priced: boolean
  formatValue: (value: number) => string
  // A point's value and its share of the total, where it's charted at its
  // share (e.g. a unit's generation), for the column of shares
  valueFor?: (point: Highcharts.Point) => number
}

// The heading of a tooltip's column of prices
export const PRICE_COLUMN = '$/MWh'

// Whether a chart's tooltip has a column of prices: at every time if it has any,
// rather than coming and going with them as the pointer moves
export function hasPrices(prices: ReturnType<typeof pricesByTime>): boolean {
  return [...prices.values()].some((entry) => Object.values(entry).some((price) => price != null))
}

// The code a point's series charts, or undefined for any other series
export function codeOf(point: Highcharts.Point, codes: string[]): string | undefined {
  const id = point.series.options.id
  return id !== undefined && codes.includes(id) ? id : undefined
}

// A point's row in a node chart's tooltip: its colour, its series' name (or
// `name`), its value, its share where that's what's charted, and its node's price
export function nodeTooltipRow(
  point: Highcharts.Point,
  { codes, prices, priced, formatValue, valueFor }: TooltipRowContext,
  name = point.series.name,
): TooltipRow {
  const value = valueFor ? valueFor(point) : (point.y ?? 0)
  const price = prices?.[codeOf(point, codes) ?? '']
  return {
    name,
    swatch: { colour: point.color as string },
    idle: value === 0,
    cells: [
      formatValue(value),
      ...(valueFor ? [point.y ? PERCENT_UNIT.format(point.y) : '0%'] : []),
      ...(priced ? [price != null ? price.toFixed(2) : '–'] : []),
    ],
  }
}

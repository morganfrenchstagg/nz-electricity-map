import type Highcharts from 'highcharts'
import type { AggregatePeriod } from '../hooks/useAggregates'
import type { RecentData } from '../types'
import { CHARGING_FUEL_CODE, RENEWABLE_FUEL_CODES } from './colours'
import {
  DATETIME_LABEL_FORMATS,
  FIT_TO_CONTAINER,
  dataInterval,
  midnightPlotLines,
  timeChartAccessibility,
  timeCrosshair,
  tooltipTime,
  withGaps,
} from './chart'
import type { AlignedPrior } from './compareChart'
import { priorDescription, priorLine, priorSection } from './compareChart'
import type { PriorPeriod } from './compare'
import { PERCENT_UNIT } from './format'
import type { DisplayUnit } from './format'
import { nzLocalMs } from './time'
import { tooltipHtml } from './tooltipHtml'

// What was generated at a row of the data, and how much of it from renewable
// fuels: MW, or on the aggregate views MWh. The percentage is null where
// nothing was generated.
export interface RenewableShare {
  renewable: number
  total: number
  percent: number | null
}

// The renewable share of the generation at each of the data's rows, of the
// fuels' columns given (see RENEWABLE_FUEL_CODES). Distributed solar counts
// towards both, as it's charted with the rest. A battery charging draws power
// rather than generating it, and the HVDC's imports are the other island's
// generation, so neither counts.
export function renewableShares(
  data: RecentData,
  fuelToIndices: Map<string, number[]>,
  solarValues: (number | null)[],
): RenewableShare[] {
  const indicesOf = (include: (fuel: string) => boolean) =>
    [...fuelToIndices.entries()].filter(([fuel]) => include(fuel)).flatMap(([, indices]) => indices)
  const renewableIndices = indicesOf((fuel) => RENEWABLE_FUEL_CODES.has(fuel))
  const generationIndices = indicesOf((fuel) => fuel !== CHARGING_FUEL_CODE)
  return data.data.map((row, r) => {
    const solar = solarValues[r] ?? 0
    const sum = (indices: number[]) => indices.reduce((s, i) => s + ((row[i] as number) || 0), solar)
    const total = sum(generationIndices)
    const renewable = sum(renewableIndices)
    return { renewable, total, percent: total > 0 ? (renewable / total) * 100 : null }
  })
}

// A renewable share, e.g. "87%", to a decimal place from 99%, "99.6%", where
// a whole number would read as all renewable. To `digits` decimal places
// otherwise, and never shown as 100% while anything else is generated, nor as
// 0% while any renewable is.
export function formatRenewablePercent(percent: number, digits = 0): string {
  const places = percent >= 99 && percent < 100 ? Math.max(digits, 1) : digits
  const step = 10 ** -places
  const rounded = Number(percent.toFixed(places))
  const shown = rounded >= 100 && percent < 100 ? 100 - step : rounded <= 0 && percent > 0 ? step : rounded
  return `${shown.toFixed(places)}%`
}

const RENEWABLE_COLOUR = 'rgb(46, 157, 79)'
const RENEWABLE = 'Renewable'

// The change from an earlier share to the view's, in percentage points to
// `digits` decimal places, e.g. "+1.6 pts", or with `unit` "%" "+2%": ±0 where
// it rounds to nothing
export function pointsChange(now: number, before: number, digits = 1, unit = ' pts'): string {
  const diff = now - before
  const size = Math.abs(diff).toFixed(digits)
  const sign = Number(size) === 0 ? '±' : diff < 0 ? '−' : '+'
  return `${sign}${size}${unit}`
}

interface RenewableChartInput {
  data: RecentData
  shares: RenewableShare[]
  // Whose generation it is, e.g. "North Island"
  place: string
  // The span each of an aggregate view's totals covers, null for dispatch data
  aggregatePeriod: AggregatePeriod | null
  // The earlier period compared with, its shares, and its rows' times
  prior: { period: PriorPeriod; shares: RenewableShare[]; ms: number[]; aligned: AlignedPrior } | null
}

// The renewable share of the generation over time, as a percentage, with an
// earlier period's as a dotted line.
export function renewableChartOptions({ data, shares, place, aggregatePeriod, prior }: RenewableChartInput): {
  options: Highcharts.Options
  unit: DisplayUnit
} {
  const isAggregate = aggregatePeriod !== null
  const times = data.data.map((row) => row[0] as string)
  const ms = times.map(nzLocalMs)
  const points: [number, number | null][] = ms.map((x, r) => [x, shares[r].percent])
  const rowByMs = new Map(ms.map((x, r) => [x, r]))

  const series: Highcharts.SeriesOptionsType[] = [
    {
      type: 'area',
      id: 'renewable',
      name: RENEWABLE,
      color: RENEWABLE_COLOUR,
      fillOpacity: 0.25,
      threshold: 0,
      lineWidth: 2,
      // withGaps would read every step between aggregate totals as a gap
      data: isAggregate ? points : withGaps(points),
      // The aggregate views' totals, marked at each period
      marker: { enabled: isAggregate, radius: 2.5, symbol: 'circle' },
      animation: false,
    },
  ]
  if (prior) {
    series.push(
      priorLine({
        name: `${RENEWABLE}, ${prior.period.label}`,
        colour: RENEWABLE_COLOUR,
        data: prior.aligned.points(prior.shares.map((s) => s.percent)),
        aggregate: isAggregate,
        lineWidth: 2,
      }),
    )
  }

  const options: Highcharts.Options = {
    chart: {
      ...FIT_TO_CONTAINER,
      type: 'area',
      height: null,
      animation: false,
      backgroundColor: 'var(--color-surface)',
    },
    title: { text: undefined },
    ...timeChartAccessibility(
      `${place} renewable share of generation`,
      'The share of the generation from renewable fuels' + priorDescription(prior?.period ?? null),
      aggregatePeriod,
      PERCENT_UNIT,
      dataInterval(times),
    ),
    credits: { enabled: false },
    legend: { enabled: false },
    xAxis: {
      type: 'datetime',
      dateTimeLabelFormats: DATETIME_LABEL_FORMATS,
      plotLines: isAggregate ? [] : midnightPlotLines(times),
      crosshair: timeCrosshair(false),
    },
    yAxis: {
      title: { text: PERCENT_UNIT.label },
      min: 0,
      max: 100,
      gridLineDashStyle: 'Dash',
    },
    tooltip: {
      shared: true,
      useHTML: true,
      formatter: function () {
        const r = rowByMs.get(this.x)
        const share = r === undefined ? null : shares[r]
        if (!share || share.percent === null) return false
        const percent = (value: number) => formatRenewablePercent(value, 1)
        // The earlier period's share at the same time, and how it's changed since
        const p = prior?.aligned.indexAt(this.x)
        const before = p === undefined ? null : (prior?.shares[p].percent ?? null)
        return tooltipHtml({
          title: tooltipTime(this.x, aggregatePeriod),
          columns: [],
          sections: [
            { rows: [{ name: RENEWABLE, swatch: { colour: RENEWABLE_COLOUR }, cells: [percent(share.percent)] }] },
            priorSection(
              p === undefined ? undefined : prior?.ms[p],
              [{ name: RENEWABLE, colour: RENEWABLE_COLOUR, before, now: share.percent }],
              percent,
              aggregatePeriod,
              pointsChange,
            ),
          ],
        })
      },
    },
    // Each with an id, as the chart's updated in place
    series: series.map((s, index) => ({ ...s, index })),
  }
  return { options, unit: PERCENT_UNIT }
}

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
  tooltipTime,
  withGaps,
} from './chart'
import type { AlignedPrior } from './compareChart'
import { priorDescription, priorLine } from './compareChart'
import type { PriorPeriod } from './compare'
import { energyUnit, MW_UNIT, PERCENT_UNIT } from './format'
import type { DisplayUnit } from './format'
import { nzLocalMs } from './time'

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

export const RENEWABLE_COLOUR = 'rgb(46, 157, 79)'
const RENEWABLE = 'Renewable'

// The change from an earlier share to the view's, in percentage points
function pointsChange(now: number, before: number): string {
  const diff = now - before
  return `${diff < 0 ? '−' : '+'}${Math.abs(diff).toFixed(1)} pts`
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
// earlier period's as a dotted line. The tooltip gives what it's a share of.
export function renewableChartOptions({ data, shares, place, aggregatePeriod, prior }: RenewableChartInput): {
  options: Highcharts.Options
  unit: DisplayUnit
} {
  const isAggregate = aggregatePeriod !== null
  const times = data.data.map((row) => row[0] as string)
  const ms = times.map(nzLocalMs)
  const points: [number, number | null][] = ms.map((x, r) => [x, shares[r].percent])
  const rowByMs = new Map(ms.map((x, r) => [x, r]))
  // Aggregate totals are MWh, given in GWh unless they stay small
  const unit = isAggregate ? energyUnit(Math.max(0, ...shares.map((s) => s.total))) : MW_UNIT

  const series: Highcharts.SeriesOptionsType[] = [
    {
      type: 'area',
      id: 'renewable',
      name: RENEWABLE,
      color: RENEWABLE_COLOUR,
      fillOpacity: 0.25,
      // Filled down to the axis's minimum, which needn't be zero (see yAxis)
      threshold: null,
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
    },
    // Zoomed in to the share's range, which usually sits high, but at least
    // 20 points of it so the 5-minute data's jitter doesn't read as swings
    yAxis: {
      title: { text: PERCENT_UNIT.label },
      floor: 0,
      max: 100,
      minRange: 20,
      gridLineDashStyle: 'Dash',
    },
    tooltip: {
      shared: true,
      useHTML: true,
      formatter: function () {
        const r = rowByMs.get(this.x)
        const share = r === undefined ? null : shares[r]
        if (!share || share.percent === null) return false
        const muted = 'color:var(--color-text-muted)'
        // The earlier period's share at the same time, and how it's changed since
        const p = prior?.aligned.indexAt(this.x)
        const before = p === undefined ? null : (prior?.shares[p].percent ?? null)
        const earlier =
          p === undefined || before === null
            ? ''
            : `<br/><span style="${muted}">${tooltipTime(prior!.ms[p], aggregatePeriod)}: <b>${PERCENT_UNIT.format(before)}</b> · ${pointsChange(share.percent, before)}</span>`
        return (
          `<b>${tooltipTime(this.x, aggregatePeriod)}</b><br/>` +
          `<span style="color:${RENEWABLE_COLOUR}">●</span> ${RENEWABLE}: <b>${PERCENT_UNIT.format(share.percent)}</b><br/>` +
          `<span style="${muted}">${unit.format(share.renewable / unit.size)} of ${unit.format(share.total / unit.size)} generated</span>` +
          earlier
        )
      },
    },
    // Each with an id, as the chart's updated in place
    series: series.map((s, index) => ({ ...s, index })),
  }
  return { options, unit: PERCENT_UNIT }
}

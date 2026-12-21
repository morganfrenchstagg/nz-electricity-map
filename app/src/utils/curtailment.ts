import type Highcharts from 'highcharts'
import { aggregatePeriodOf, aggregateWindow } from '../hooks/useAggregates'
import type { AggregatePeriod } from '../hooks/useAggregates'
import { datesBetween, isAggregateMode, periodOf } from '../hooks/useDispatchData'
import type { DateMode } from '../hooks/useDispatchData'
import { columnFillEvents, withGaps } from './chart'
import { fuelCodeColour, fuelCodeLabel } from './colours'
import type { CurtailmentDay, CurtailmentRange } from '../api'

// The first day there's curtailment for: when Kaiwera Downs was commissioned,
// as far back as the API's dispatch goes with what each unit was dispatched to
const CURTAILMENT_START = '2023-08-01'

// The most days the API gives daily totals for in one request
const MAX_DAILY_DAYS = 366

// The fuels that can be curtailed: wind and solar, which the market system
// takes to generate what they forecast they can unless dispatched under it
export const CURTAILABLE_FUEL_CODES = ['WIN', 'SOL'] as const

export function isCurtailable(unit: { fuelCode: string }): boolean {
  return (CURTAILABLE_FUEL_CODES as readonly string[]).includes(unit.fuelCode)
}

const DAY_MS = 24 * 60 * 60 * 1000

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

// What a view's curtailment is fetched as: each of its days' 5-minute MW, or
// totals (MWh) by day or month over its span
export type CurtailmentRequest =
  | { kind: 'days'; dates: string[] }
  | { kind: 'range'; from: string; to: string; resolution: CurtailmentRange['resolution'] }

// The curtailment a chart's times need (NZ times, or on the aggregate views
// each period's first day): its days, or totals from its first period on, by
// day for daily and weekly totals and by month for the rest. Null when it's
// all before there's any, or all today: a day's curtailment is only calculated
// once EMI publishes its dispatch and offers, a day or two after, so today's
// is never there and isn't asked for.
export function curtailmentRequestOf(
  times: string[],
  aggregatePeriod: AggregatePeriod | null,
  today: string,
): CurtailmentRequest | null {
  const dates = times.map((time) => time.slice(0, 10))
  if (aggregatePeriod === null) {
    const days = [...new Set(dates)].filter((date) => date >= CURTAILMENT_START && date < today)
    return days.length > 0 ? { kind: 'days', dates: days } : null
  }
  if (dates.length === 0) return null
  const from = dates[0] < CURTAILMENT_START ? CURTAILMENT_START : dates[0]
  if (from >= today) return null
  const resolution = aggregatePeriod === 'daily' || aggregatePeriod === 'weekly' ? 'daily' : 'monthly'
  return { kind: 'range', from, to: today, resolution }
}

// The curtailment a view needs, worked out from the view alone, so it's
// fetched alongside the view's data rather than once the data's arrived: a
// dispatch view's days, or an aggregate view's totals from the first day it charts
export function curtailmentRequestOfMode(mode: DateMode, today: string): CurtailmentRequest | null {
  if (isAggregateMode(mode)) return curtailmentRequestOf([aggregateWindow(mode).from], aggregatePeriodOf(mode), today)
  const { from, to } = periodOf(mode)
  const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10)
  return curtailmentRequestOf(datesBetween(isoDate(from), isoDate(to)), null, today)
}

// A range split into spans the API takes in one request each
export function rangeChunks({ from, to, resolution }: Extract<CurtailmentRequest, { kind: 'range' }>): {
  from: string
  to: string
}[] {
  if (resolution === 'monthly') return [{ from, to }]
  const chunks: { from: string; to: string }[] = []
  for (let start = from; start <= to; start = addDays(start, MAX_DAILY_DAYS)) {
    const end = addDays(start, MAX_DAILY_DAYS - 1)
    chunks.push({ from: start, to: end < to ? end : to })
  }
  return chunks
}

// What's been fetched for a request: each day's, null where it isn't
// calculated yet, or the range's spans, null for those after the latest day calculated
export type CurtailmentData =
  | { kind: 'days'; days: Map<string, CurtailmentDay | null> }
  | { kind: 'range'; ranges: (CurtailmentRange | null)[] }

// The curtailment of the units `include` keeps at each of a chart's times (see
// curtailmentRequestOf): MW at each time, or on the aggregate views MWh over
// each period. Null at times with none calculated: before it starts, a day not
// calculated yet, or periods after the latest day.
export function curtailmentRows(
  times: string[],
  curtailment: CurtailmentData,
  include: (node: string) => boolean,
): (number | null)[] {
  const sum = (series: string[], values: number[]) =>
    series.reduce((total, node, i) => (include(node) ? total + (values[i] || 0) : total), 0)

  if (curtailment.kind === 'days') {
    const intervals = new Map<string, number>()
    for (const day of curtailment.days.values()) {
      if (!day) continue
      for (const [time, ...values] of day.data) intervals.set(time, sum(day.series, values))
    }
    return times.map((time) => intervals.get(time) ?? null)
  }

  // Each period's first day, and the days covered: those calculated, from the
  // first span's start to the last span's end
  const starts = times.map((time) => time.slice(0, 10))
  const ranges = curtailment.ranges.filter((range): range is CurtailmentRange => range !== null)
  if (ranges.length === 0) return starts.map(() => null)
  const coveredFrom = ranges[0].from
  const coveredTo = ranges[ranges.length - 1].to
  const rows = starts.map((start, r): number | null => {
    const next = starts[r + 1]
    return start <= coveredTo && (next === undefined || next > coveredFrom) ? 0 : null
  })
  for (const range of ranges) {
    for (const [date, ...values] of range.data) {
      // The last period starting on or before it
      let r = starts.length - 1
      while (r >= 0 && starts[r] > date) r--
      const row = rows[r]
      if (row !== null && row !== undefined) rows[r] = row + sum(range.series, values)
    }
  }
  return rows
}

export const CURTAILED = 'Curtailed'
// Drawn faintly in its fuel's colour, with its edge dashed
export const CURTAILED_COLOUR = fuelCodeColour('WIN')

// A fuel's curtailment's name, e.g. "Wind curtailed"
export function curtailedLabel(fuel: string): string {
  return `${fuelCodeLabel(fuel)} curtailed`
}

// The fuel colours are all written as rgb(r, g, b)
function faint(colour: string): string {
  return colour.replace(/^rgb\((.*)\)$/, 'rgba($1, 0.3)')
}

// Curtailment's points only where there's some, and at 0 either side of it, so
// it's drawn rising from and falling back to the generation. Elsewhere it's
// null, which leaves no dashed edge along the top of the generation.
export function onlyWhereCurtailed(points: [number, number | null][]): [number, number | null][] {
  const curtailed = (i: number) => (points[i]?.[1] ?? 0) > 0
  return points.map(([x, y], i) => [x, curtailed(i) || curtailed(i - 1) || curtailed(i + 1) ? y : null])
}

interface CurtailedSeriesOptions {
  // Each time's curtailment in the chart's unit, null where there's none calculated
  points: [number, number | null][]
  type: 'area' | 'column' | 'line'
  // Stacked over the generation, in its stack
  stacked: boolean
  stack: string | undefined
  aggregatePeriod: AggregatePeriod | null
  colour?: string
  // A fuel's own, when the curtailment's charted by fuel
  id?: string
  name?: string
}

// The curtailment's series, put before the generation's so it's charted on
// top of their stack (or as its own dashed line). It's found by its id.
export function curtailedSeries({
  points,
  type,
  stacked,
  stack,
  aggregatePeriod,
  colour = CURTAILED_COLOUR,
  id = 'curtailed',
  name = CURTAILED,
}: CurtailedSeriesOptions): Highcharts.SeriesOptionsType {
  const fill = faint(colour)
  return {
    type,
    id,
    name,
    color: type === 'column' ? fill : colour,
    fillColor: fill,
    borderColor: colour,
    dashStyle: 'ShortDash',
    stacking: stacked ? 'normal' : undefined,
    stack: stacked ? stack : undefined,
    lineWidth: stacked ? 1 : 2,
    // Kept as thin when hovered
    states: { hover: { lineWidthPlus: 0 } },
    // withGaps would read every step between aggregate totals as a gap
    data: aggregatePeriod !== null ? onlyWhereCurtailed(points) : withGaps(onlyWhereCurtailed(points)),
    marker: { enabled: false },
    events: type === 'column' ? columnFillEvents(aggregatePeriod) : undefined,
    animation: false,
  }
}

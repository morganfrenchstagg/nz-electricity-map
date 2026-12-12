import { useEffect, useMemo, useState } from 'react'
import type { RecentData } from '../types'
import { isAggregateMode, mergeData } from './useDispatchData'
import type { AggregateMode, AllAggregation, DateMode } from './useDispatchData'
import { fetchAggregates, fetchQuarterlyGeneration } from '../api'
import type { QuarterlyGeneration } from '../api'
import { DISTRIBUTED_SOLAR_FUEL_CODE, fuelCodeOf } from '../utils/colours'
import { nzLocalMs, todayNZ } from '../utils/time'

export const NINETY_DAY_RANGE_WEEKS = 13
export const WEEKLY_RANGE_WEEKS = 52
export const MONTHLY_RANGE_MONTHS = 60
// Metered generation reaches back to 1 August 1997, but it's less complete
// before 2009, so for now the date pickers and links stop there. The All view
// charts every total the aggregates API has, from AGGREGATES_FIRST_DAY.
export const FIRST_DAY = '2009-01-01'
// The first day the aggregates API has totals for. It starts a month, so All's
// months start here, but its quarter and year would only be partly covered,
// so All's quarters and years start with the first complete ones.
export const AGGREGATES_FIRST_DAY = '1997-08-01'
const FIRST_COMPLETE_QUARTER = '1997-10-01'
const FIRST_COMPLETE_YEAR = '1998-01-01'
const DAY_MS = 86400000

export type AggregatePeriod = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'annual'

// The 90d, 1y, 5y and All views swap the 5-minute dispatch data for MWh
// totals, each covering this period. Null for the views that chart dispatch data.
export function aggregatePeriodOf(mode: DateMode): AggregatePeriod | null {
  return isAggregateMode(mode) ? mode.aggregation : null
}

// The midnight starting today in NZ, in the "local time as UTC" convention
function todayMs(): number {
  return nzLocalMs(`${todayNZ()}T00:00:00`)
}

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

// The most recent complete NZ day, as "YYYY-MM-DD". The date pickers cap at
// this; using UTC yesterday instead would hide NZ yesterday until 1pm NZST.
export function yesterdayNZ(): string {
  return isoDate(todayMs() - DAY_MS)
}

// Each view's window runs to the day, week, month, quarter or year that today
// falls in. The aggregates API totals today as it goes, so that last total
// only covers it so far.

// The Monday this NZ week started on
function thisMonday(): number {
  const today = todayMs()
  return today - ((new Date(today).getUTCDay() + 6) % 7) * DAY_MS
}

// The first Monday on or after a "YYYY-MM-DD" date
function firstMondayFrom(date: string): string {
  const ms = Date.parse(`${date}T00:00:00Z`)
  return isoDate(ms + ((8 - new Date(ms).getUTCDay()) % 7) * DAY_MS)
}

// The last `weeks` Monday-to-Sunday NZ weeks, ending this week. Weekly rows
// are keyed by the Monday each week starts on, so `from` and `to` are both
// Mondays.
function weekWindow(weeks: number): { from: string; to: string } {
  const monday = thisMonday()
  return { from: isoDate(monday - (weeks - 1) * 7 * DAY_MS), to: isoDate(monday) }
}

// The 1st of the NZ month `ago` months before this one
function monthsAgo(ago: number): string {
  const d = new Date(todayMs())
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() - ago)
  return isoDate(d.getTime())
}

// The last `months` NZ months, ending this month. Monthly rows are keyed by
// the 1st of each month.
function monthWindow(months: number): { from: string; to: string } {
  return { from: monthsAgo(months - 1), to: monthsAgo(0) }
}

// The calendar quarter a "YYYY-MM-DD" date falls in, by its first day: 1
// January, April, July or October
export function quarterStart(date: string): string {
  const month = Number(date.slice(5, 7))
  return `${date.slice(0, 4)}-${String(month - ((month - 1) % 3)).padStart(2, '0')}-01`
}

// Every NZ month of data, ending with this one. Monthly rows are keyed by the
// 1st of each month.
function allMonthsWindow(): { from: string; to: string } {
  return { from: AGGREGATES_FIRST_DAY, to: monthsAgo(0) }
}

// Every complete NZ calendar quarter of data, ending with this one. Quarterly
// rows are keyed by each quarter's first day (see sumQuarters).
function quarterWindow(): { from: string; to: string } {
  return { from: FIRST_COMPLETE_QUARTER, to: quarterStart(monthsAgo(0)) }
}

// Every complete NZ year of data, ending with this one. Annual rows are keyed
// by 1 January of each year.
function yearWindow(): { from: string; to: string } {
  return { from: FIRST_COMPLETE_YEAR, to: `${todayNZ().slice(0, 4)}-01-01` }
}

function monthsBetween(from: string, to: string): string[] {
  const months: string[] = []
  const cur = new Date(from.slice(0, 7) + '-01T00:00:00Z')
  while (cur.toISOString().slice(0, 7) <= to.slice(0, 7)) {
    months.push(cur.toISOString().slice(0, 7).replace('-', '/'))
    cur.setUTCMonth(cur.getUTCMonth() + 1)
  }
  return months
}

// The weekly API groups weeks by ISO week-numbering year, where a week belongs
// to the year its Thursday falls in (so 2026 starts on Monday 2025-12-29).
function weeklyYearsBetween(fromMonday: string, toMonday: string): string[] {
  const isoYear = (monday: string) => new Date(new Date(monday + 'T00:00:00Z').getTime() + 3 * DAY_MS).getUTCFullYear()
  const years: string[] = []
  for (let y = isoYear(fromMonday); y <= isoYear(toMonday); y++) years.push(`${y}/weekly`)
  return years
}

function monthlyYearsBetween(from: string, to: string): string[] {
  const years: string[] = []
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) years.push(`${y}/monthly`)
  return years
}

// How far back a view's earlier period is (see utils/compare): whole days for
// the 5-minute views and the daily and weekly totals, or whole months
export type Shift = { days: number } | { months: number }

// A "YYYY-MM-DD" date `shift` earlier, or later with `sign` 1
export function shiftDate(date: string, shift: Shift, sign: 1 | -1 = -1): string {
  const ms = Date.parse(`${date}T00:00:00Z`)
  if ('days' in shift) return isoDate(ms + sign * shift.days * DAY_MS)
  const d = new Date(ms)
  d.setUTCMonth(d.getUTCMonth() + sign * shift.months)
  return isoDate(d.getTime())
}

// The dates an aggregate view's chart covers, before any shift
function viewWindow(mode: AggregateMode): { from: string; to: string } {
  if (mode.kind === 'last90' || mode.kind === 'lastYear') {
    const weeks = weekWindow(mode.kind === 'last90' ? NINETY_DAY_RANGE_WEEKS : WEEKLY_RANGE_WEEKS)
    // Daily totals cover the same weeks, by day, to today
    return mode.aggregation === 'daily' ? { from: weeks.from, to: todayNZ() } : weeks
  }
  if (mode.kind === '5y') {
    const months = monthWindow(MONTHLY_RANGE_MONTHS)
    // Weekly totals cover the same months, by the weeks starting in them
    return mode.aggregation === 'weekly' ? { from: firstMondayFrom(months.from), to: isoDate(thisMonday()) } : months
  }
  if (mode.aggregation === 'annual') return yearWindow()
  return mode.aggregation === 'monthly' ? allMonthsWindow() : quarterWindow()
}

// The dates an aggregate view's chart covers, `shift` earlier when it's the
// period compared with, and the aggregate files (see fetchAggregates) holding them.
export function aggregateWindow(mode: AggregateMode, shift?: Shift): { from: string; to: string; paths: string[] } {
  const window = viewWindow(mode)
  const { from, to } = shift ? { from: shiftDate(window.from, shift), to: shiftDate(window.to, shift) } : window
  switch (mode.aggregation) {
    case 'daily':
      return { from, to, paths: monthsBetween(from, to) }
    case 'weekly':
      return { from, to, paths: weeklyYearsBetween(from, to) }
    // Every year's totals are in the one file
    case 'annual':
      return { from, to, paths: ['annual'] }
    // Months come from each year's monthly totals, and so do quarters, as there's
    // no quarterly API (see sumQuarters). Years with no data yet 404, and are
    // fetched as empty (see fetchAggregates).
    default:
      return { from, to, paths: monthlyYearsBetween(from, to) }
  }
}

// Rows, in order, summed into a row for each longer period, keyed by the
// period's first day (`startOf` a row's). A period missing rows sums the ones it has.
function sumPeriods(rows: (string | number)[][], startOf: (date: string) => string): (string | number)[][] {
  const periods: (string | number)[][] = []
  for (const [date, ...values] of rows) {
    const start = startOf(date as string)
    const period = periods[periods.length - 1]
    if (period?.[0] === start)
      values.forEach((v, i) => {
        period[i + 1] = (period[i + 1] as number) + (v as number)
      })
    else periods.push([start, ...values])
  }
  return periods
}

// Monthly rows, in order, summed into a row for each calendar quarter, keyed
// by the quarter's first day. A quarter missing months sums the ones it has.
export function sumQuarters(rows: (string | number)[][]): (string | number)[][] {
  return sumPeriods(rows, quarterStart)
}

// GridOverviewPanel's All view charts New Zealand's generation by fuel from
// 1974 (see fetchQuarterlyGeneration), which only comes by quarter, so it has
// no monthly totals.
export const NATIONAL_FIRST_YEAR = '1974'
export type NationalAggregation = Exclude<AllAggregation, 'monthly'>

// New Zealand had no grid-scale solar before 2016, so the national totals'
// solar before then is embedded solar (MBIE's), charted as such. The estimate
// of embedded solar (see utils/distributedSolar) takes over from July 2015.
const EMBEDDED_SOLAR_UNTIL = '2016-01-01'

// A national total's fuel code in the quarter starting on `date`
function nationalFuelCode(fuel: string, date: string): string {
  const code = fuelCodeOf(fuel)
  return code === 'SOL' && date < EMBEDDED_SOLAR_UNTIL ? DISTRIBUTED_SOLAR_FUEL_CODE : code
}

// The national quarterly totals shaped like dispatch data, with a column for
// each fuel code instead of each node (the fuels with the same code summed), by
// quarter or summed into years, each timestamped at local midnight at its start.
// The current quarter and year are the ones so far.
export function nationalRows(generation: QuarterlyGeneration, aggregation: NationalAggregation): RecentData {
  const codes = generation.data.map(([date]) => generation.series.map((fuel) => nationalFuelCode(fuel, date)))
  const series = [...new Set(codes.flat())]
  const quarters = generation.data.map(([date, ...values], q) => {
    const row: (string | number)[] = [date, ...series.map(() => 0)]
    values.forEach((v, i) => {
      const column = series.indexOf(codes[q][i]) + 1 // +1: col 0 is the date
      row[column] = (row[column] as number) + v
    })
    return row
  })
  const rows = aggregation === 'annual' ? sumPeriods(quarters, (date) => `${date.slice(0, 4)}-01-01`) : quarters
  return { series, data: rows.map(([date, ...values]) => [`${date}T00:00:00`, ...values]), pricing: [] }
}

/**
 * New Zealand's generation by fuel since 1974, by quarter or year (see
 * nationalRows), for GridOverviewPanel's All view. Null to skip fetching.
 */
export function useNationalGeneration(aggregation: NationalAggregation | null): {
  aggregateData: RecentData | null
  loading: boolean
  error: string | null
} {
  const [generation, setGeneration] = useState<QuarterlyGeneration | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const enabled = aggregation !== null

  // One file has both views' totals, so switching between them doesn't fetch it
  // again. Fetched again once it's expired (see cachedJson) when it's next enabled.
  useEffect(() => {
    if (!enabled) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchQuarterlyGeneration()
      .then((g) => {
        if (cancelled) return
        setGeneration(g)
        setLoading(false)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : 'Unknown error')
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [enabled])

  const aggregateData = useMemo(
    () => (generation && aggregation ? nationalRows(generation, aggregation) : null),
    [generation, aggregation],
  )
  return { aggregateData, loading, error }
}

/**
 * Adds each moved unit's totals at its old node into its current node's series
 * (see GeneratorAdapter.movedNodes), so its history reads as one unit. Energy totals
 * can be summed; dispatch pricing can't, so this is only for aggregates.
 */
export function foldMovedNodes(data: RecentData, movedNodes: Record<string, string>): RecentData {
  if (!data.series.some((s) => s in movedNodes)) return data
  const series: string[] = []
  const columnOf = data.series.map((s) => {
    const target = movedNodes[s] ?? s
    if (!series.includes(target)) series.push(target)
    return series.indexOf(target) + 1 // +1: col 0 is the timestamp
  })
  return {
    series,
    data: data.data.map(([time, ...values]) => {
      const row: (string | number)[] = [time, ...series.map(() => 0)]
      values.forEach((v, i) => {
        row[columnOf[i]] = (row[columnOf[i]] as number) + (v as number)
      })
      return row
    }),
    pricing: [],
  }
}

/**
 * Energy totals (MWh) for the given nodes over an aggregate view: daily or
 * weekly over the last 13 or 52 weeks, monthly or weekly over the last 60
 * months, or annually, quarterly or monthly over everything since data begins, each
 * ending with the one so far. Rows are shaped like dispatch data, timestamped at local
 * midnight at the start of each day/week/month/quarter/year, so they can go
 * through the same chart helpers. The HVDC's totals each way come with them as
 * `hvdc`, timestamped the same. Pass 'all' for every node, or null to skip
 * fetching. `shift` fetches the same view's window that much earlier, the
 * period it's compared with (see utils/compare).
 */
export function useAggregates(
  nodes: string[] | 'all' | null,
  mode: AggregateMode | null,
  shift?: Shift,
): {
  aggregateData: RecentData | null
  loading: boolean
  error: string | null
} {
  // A new dateMode object for the same view (e.g. its button clicked again)
  // doesn't fetch it again
  const modeKey = mode && JSON.stringify([mode, shift ?? null])
  // Tagged with its view so a switch between e.g. 90d and 1y doesn't briefly
  // chart one view's rows formatted as the other while the new ones load.
  const [result, setResult] = useState<{ modeKey: string; data: RecentData } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nodesKey = nodes === 'all' ? '' : nodes && nodes.length > 0 ? nodes.join(',') : null

  useEffect(() => {
    if (nodesKey === null || !mode || !modeKey) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)

    const { from, to, paths } = aggregateWindow(mode, shift)
    // A file's rows over the window, by quarter where they're summed from months,
    // each timestamped at local midnight
    const windowRows = (rows: (string | number)[][]) =>
      (aggregatePeriodOf(mode) === 'quarterly' ? sumQuarters(rows) : rows)
        .filter((row) => (row[0] as string) >= from && (row[0] as string) <= to)
        .map(([date, ...values]) => [`${date}T00:00:00`, ...values])
    Promise.all(paths.map((p) => fetchAggregates(p, nodesKey)))
      .then((responses) => {
        if (cancelled) return
        const merged = mergeData(responses.map((r) => ({ ...r, pricing: [] })))
        setResult({
          modeKey,
          data: {
            series: merged.series,
            data: windowRows(merged.data),
            pricing: [],
            // The HVDC's totals are all numbers
            ...(merged.hvdc && {
              hvdc: { series: merged.hvdc.series, data: windowRows(merged.hvdc.data as (string | number)[][]) },
            }),
          },
        })
        setLoading(false)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : 'Unknown error')
        setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [nodesKey, modeKey]) // oxlint-disable-line react-hooks/exhaustive-deps

  return { aggregateData: result?.modeKey === modeKey ? result.data : null, loading, error }
}

import { useEffect, useState } from 'react'
import type { RecentData } from '../types'
import { fetchDispatch, peekDispatch } from '../api'
import { aggregateWindow } from './useAggregates'
import { nzLocalMs, nzNowMs, todayNZ } from '../utils/time'
import type { Period } from '../utils/time'
import { pollWhileVisible } from '../utils/poll'
import { mergeHvdc } from '../utils/hvdc'

// Cheap: only reaches the network once a day's cached dispatch expires, which for
// today is when its next interval is due (see fetchDispatch in api.ts)
const POLL_MS = 15 * 1000
export const MAX_RANGE_DAYS = 31

export type DateMode =
  | { kind: 'recent' }
  | { kind: 'today' }
  | { kind: 'date'; date: string }
  | { kind: 'range'; from: string; to: string }
  | { kind: 'last90'; aggregation: NinetyDayAggregation }
  | { kind: 'lastYear'; aggregation: YearAggregation }
  | { kind: '5y'; aggregation: FiveYearAggregation }
  | { kind: 'all'; aggregation: AllAggregation }

// The 90d view's totals: one for each day (the default), or each week
export type NinetyDayAggregation = 'daily' | 'weekly'

// The 1y view's totals: one for each day, or each week (the default)
export type YearAggregation = 'daily' | 'weekly'

// The 5y view's totals: one for each week, or each month (the default)
export type FiveYearAggregation = 'weekly' | 'monthly'

// The All view's totals: one for each month, calendar quarter, or year (the default)
export type AllAggregation = 'monthly' | 'quarterly' | 'annual'

// A period's view. 90d, 1y, 5y and All are on the totals given, when they're
// one of that view's choices, or else on its default ones: daily for 90d, and
// the coarsest for the rest. Switching to another view gives it its default,
// rather than carrying over totals picked for the last one.
export function periodMode(kind: Exclude<DateMode['kind'], 'date' | 'range'>, aggregation?: string | null): DateMode {
  switch (kind) {
    case 'last90':
      return { kind, aggregation: aggregation === 'weekly' ? 'weekly' : 'daily' }
    case 'lastYear':
      return { kind, aggregation: aggregation === 'daily' ? 'daily' : 'weekly' }
    case '5y':
      return { kind, aggregation: aggregation === 'weekly' ? 'weekly' : 'monthly' }
    case 'all':
      return { kind, aggregation: aggregation === 'monthly' || aggregation === 'quarterly' ? aggregation : 'annual' }
    default:
      return { kind }
  }
}

// The views that chart aggregates (see isAggregateMode), each with a choice of
// totals (see AggregationToggle)
export type AggregateMode = Extract<DateMode, { kind: 'last90' | 'lastYear' | '5y' | 'all' }>

// Today and 7d are the only views kept up to date. Past days and aggregates are
// left alone until one of them is picked again.
export function isLiveMode(mode: DateMode): mode is Extract<DateMode, { kind: 'recent' | 'today' }> {
  return mode.kind === 'recent' || mode.kind === 'today'
}

// The 90d, 1y, 5y and All views chart aggregates (useAggregates) in the node
// panels and GridOverviewPanel; the map keeps showing live data underneath them,
// as it was when the view was picked.
export function isAggregateMode(mode: DateMode): mode is AggregateMode {
  return 'aggregation' in mode
}

// A day or range picked from the date picker, which stops at yesterday. Every
// other view reaches up to now.
export function isPastMode(mode: DateMode): mode is Extract<DateMode, { kind: 'date' | 'range' }> {
  return mode.kind === 'date' || mode.kind === 'range'
}

// How much the 7d view's rolling window holds
const RECENT_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

// The span of time a view's data covers, to show the units in service then. The
// 90d, 1y, 5y and All views cover their charts' days through to now, as the map shows
// live data under them, so it has every generator they chart, retired ones too.
// Their charts show every unit's history regardless (see GeneratorAdapter.getCodes).
export function periodOf(mode: DateMode): Period {
  const now = nzNowMs()
  const dayStart = (date: string) => nzLocalMs(`${date}T00:00:00`)
  switch (mode.kind) {
    case 'recent':
      return { from: now - RECENT_DAYS * DAY_MS, to: now }
    case 'today':
      return { from: dayStart(todayNZ()), to: now }
    case 'date':
      return { from: dayStart(mode.date), to: dayStart(mode.date) + DAY_MS - 1 }
    case 'range':
      return { from: dayStart(mode.from), to: dayStart(mode.to) + DAY_MS - 1 }
    default:
      return { from: dayStart(aggregateWindow(mode).from), to: now }
  }
}

export function datesBetween(from: string, to: string): string[] {
  const dates: string[] = []
  let cur = new Date(from + 'T00:00:00Z')
  const end = new Date(to + 'T00:00:00Z')
  while (cur <= end && dates.length < MAX_RANGE_DAYS) {
    dates.push(cur.toISOString().slice(0, 10))
    cur = new Date(cur.getTime() + 86400000)
  }
  return dates
}

// Inclusive day count between two ISO dates. Unlike datesBetween this isn't
// capped at MAX_RANGE_DAYS, so it can tell when a range is too long.
export function daysBetween(from: string, to: string): number {
  const ms = Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')
  return Math.round(ms / 86400000) + 1
}

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

// The NZ days of dispatch a view fetches, oldest first: each day it covers.
// 7d's 168 hours reach into 8 of them (see within). The aggregate views chart
// MWh totals, but take today's for the map under them, which shows its latest
// interval.
export function dispatchDatesOf(mode: DateMode): string[] {
  if (isAggregateMode(mode)) return [todayNZ()]
  const { from, to } = periodOf(mode)
  return datesBetween(isoDate(from), isoDate(to))
}

// A view's rows from `from` on, which keeps 7d to its last 168 hours of the 8
// days it fetches
export function within(data: RecentData, from: number): RecentData {
  const start = new Date(from).toISOString().slice(0, 19)
  const inWindow = (row: (string | number | null)[]) => (row[0] as string) >= start
  return {
    ...data,
    data: data.data.filter(inWindow),
    pricing: (data.pricing ?? []).filter(inWindow),
    ...(data.hvdc && { hvdc: { ...data.hvdc, data: data.hvdc.data.filter(inWindow) } }),
  }
}

export function mergeData(days: RecentData[]): RecentData {
  if (days.length === 1) return days[0]

  const seriesUnion: string[] = []
  const seen = new Set<string>()
  for (const day of days) {
    for (const s of day.series) {
      if (!seen.has(s)) {
        seen.add(s)
        seriesUnion.push(s)
      }
    }
  }

  const allData: (string | number)[][] = []
  const allPricing: (string | number | null)[][] = []

  for (const day of days) {
    const idxMap = seriesUnion.map((s) => day.series.indexOf(s))
    // A series missing from a day generated 0 MW, but its price is unknown
    const remap = <T>(row: T[], missing: T): T[] => {
      const out: T[] = [row[0]]
      for (const idx of idxMap) out.push(idx >= 0 ? row[idx + 1] : missing)
      return out
    }
    allData.push(...day.data.map((row) => remap(row, 0)))
    allPricing.push(...(day.pricing ?? []).map((row) => remap(row, null)))
  }

  const byTs = (a: (string | number | null)[], b: (string | number | null)[]) => (String(a[0]) < String(b[0]) ? -1 : 1)

  const hvdc = mergeHvdc(days.map((day) => day.hvdc))
  return { series: seriesUnion, data: allData.sort(byTs), pricing: allPricing.sort(byTs), ...(hvdc && { hvdc }) }
}

const EMPTY_DAY: RecentData = { series: [], data: [], pricing: [] }

// The days the API has no data for (null, as it 404s them), and the rest
// merged, which is an empty day when there are none
export function mergeDays(dates: string[], days: (RecentData | null)[]): { data: RecentData; missing: string[] } {
  const held = days.filter((day) => day !== null)
  return {
    data: held.length ? mergeData(held) : EMPTY_DAY,
    missing: dates.filter((_, i) => days[i] === null),
  }
}

// A view's dispatch data, or nothing for a null mode. `loadedFor` is the mode
// recentData was loaded for, which is the last one's until the new one loads.
// `missingDays` are the days the view charts that the API has no data for,
// which leaves out today's under the aggregate views, as that's only the map's.
export function useDispatchData(mode: DateMode | null): {
  recentData: RecentData | null
  loadedFor: DateMode | null
  loading: boolean
  error: string | null
  missingDays: string[]
} {
  const [recentData, setRecentData] = useState<RecentData | null>(null)
  const [loadedFor, setLoadedFor] = useState<DateMode | null>(null)
  const [loading, setLoading] = useState(mode !== null)
  const [error, setError] = useState<string | null>(null)
  const [missingDays, setMissingDays] = useState<string[]>([])

  useEffect(() => {
    if (!mode) {
      setRecentData(null)
      setLoadedFor(null)
      setLoading(false)
      setError(null)
      setMissingDays([])
      return
    }
    const view = mode
    let cancelled = false
    let shown: (RecentData | null)[] | null = null
    const live = isLiveMode(mode)

    function show(dates: string[], days: (RecentData | null)[]) {
      const prev = shown
      // Most polls hand back the same cached days, which would re-chart for nothing
      if (prev && days.length === prev.length && days.every((d, i) => d === prev[i])) return
      shown = days
      const { data, missing } = mergeDays(dates, days)
      setRecentData(view.kind === 'recent' ? within(data, periodOf(view).from) : data)
      setMissingDays(isAggregateMode(view) ? [] : missing)
      setLoadedFor(view)
      setLoading(false)
      setError(null)
    }

    async function load() {
      // Worked out on each load, so the live views move on to the next day at midnight
      const dates = dispatchDatesOf(view)
      const cached = dates.map((date) => peekDispatch(date))
      if (cached.every((d) => d !== undefined)) show(dates, cached)
      else {
        setLoading(true)
        setError(null)
      }
      try {
        const days = await Promise.all(dates.map((date) => fetchDispatch(date)))
        if (!cancelled) show(dates, days)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unknown error')
          setLoading(false)
        }
      }
    }

    void load()
    const stopPolling = live ? pollWhileVisible(() => void load(), POLL_MS) : undefined

    return () => {
      cancelled = true
      stopPolling?.()
    }
  }, [mode])

  return { recentData, loadedFor, loading, error, missingDays }
}

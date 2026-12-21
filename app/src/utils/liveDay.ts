import type { RecentData } from '../types'

// How many of the newest intervals held are fetched again with each poll of
// today's live day (see loadLiveDay in api.ts). The API never changes a live
// interval once it's written, so this is a margin rather than a correction.
// The API answers a `since` within the day's last 12 intervals from a small
// cached tail, so keep it below 12.
export const REFETCHED_INTERVALS = 6

// The interval to fetch everything after (dispatch/:date?since=): the one
// before the last REFETCHED_INTERVALS held, or the oldest when there are fewer
export function refetchSince(day: RecentData): string | undefined {
  const row = day.data[Math.max(day.data.length - 1 - REFETCHED_INTERVALS, 0)]
  return row?.[0] as string | undefined
}

type Row = (string | number | null)[]

// Takes the intervals of a day fetched after `since` in place of those held,
// so it matches what fetching the whole day would give. Only rows after
// `since` are taken, so an API that ignores `since` and sends everything is
// fine too. The day's whole HVDC comes every time, so it replaces the one
// held. Gives back `held` itself when nothing has changed, so it isn't
// re-charted.
//
// Null when the nodes have changed, as the held rows' columns no longer line
// up with the new ones and the day needs fetching again.
export function appendToDay(held: RecentData, added: RecentData, since: string): RecentData | null {
  if (added.series.length !== held.series.length || added.series.some((s, i) => s !== held.series[i])) return null

  const isAfter = (row: Row) => (row[0] as string) > since
  const heldPricing = held.pricing ?? []
  const data = added.data.filter(isAfter)
  const pricing = (added.pricing ?? []).filter(isAfter)
  const hvdc = added.hvdc ?? held.hvdc
  // em6 publishes each half hour well after the dispatch, so it can bring something new on its own
  const newestHvdc = (h: RecentData['hvdc']) => h?.data[h.data.length - 1]?.[0]
  const hvdcIsNew = newestHvdc(hvdc) !== newestHvdc(held.hvdc)
  const unchanged = sameRows(held.data.filter(isAfter), data) && sameRows(heldPricing.filter(isAfter), pricing)
  if (unchanged) return hvdcIsNew ? { ...held, hvdc } : held

  return {
    ...held,
    data: [...held.data.filter((row) => !isAfter(row)), ...data],
    pricing: [...heldPricing.filter((row) => !isAfter(row)), ...pricing],
    ...(hvdc && { hvdc }),
  }
}

function sameRows(a: Row[], b: Row[]): boolean {
  return a.length === b.length && a.every((row, i) => row.length === b[i].length && row.every((v, j) => v === b[i][j]))
}

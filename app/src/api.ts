import type { Generator, HvdcData, RecentData, Substation } from './types'
import { nzLocalMs, nzNowMs, todayNZ } from './utils/time'
import { appendToDay, refetchSince } from './utils/liveDay'

// Every API request belongs here. Freshness follows each response's max-age, so
// this cache agrees with the browser's HTTP cache instead of keeping its own
// copy of how long each endpoint lasts.
// VITE_API_BASE points the app at another API, e.g. a local `wrangler dev` (see README)
const API_BASE = (import.meta.env.VITE_API_BASE || 'https://api.electricitymap.frenchsta.gg/v1').replace(/\/$/, '')
// The distributed solar estimate comes from its own API (nz-solar-stats-api).
// VITE_SOLAR_API_BASE points the app at another, e.g. a local `wrangler dev` (see README)
const SOLAR_API_BASE = (import.meta.env.VITE_SOLAR_API_BASE || 'https://api-solar.electricitymap.frenchsta.gg').replace(
  /\/$/,
  '',
)

const DISPATCH_INTERVAL_MS = 5 * 60 * 1000
const MINUTE_MS = 60 * 1000
const DAY_MS = 24 * 60 * MINUTE_MS
// How long the solar API allows its production job to store a run (see solarHasDay)
const SOLAR_RUN_MS = 2 * MINUTE_MS

export interface DefinitionsResponse {
  generators: Generator[]
  substations: Substation[]
}

export interface Offer {
  tranche: number
  megawatts: number
  price: number
}

export interface OffersData {
  date: string
  data: Record<string, Record<string, Offer[]>>
}

export interface OutageRecord {
  outageBlock: string
  timeStart: string
  timeEnd: string
  mwattLost: number
}

export type OutageData = Record<string, OutageRecord[]>

// An estimate of each GXP's distributed solar output over an NZ day
export interface SolarProduction {
  date: string
  // The day's 15-minute instants, in UTC
  profileTimes: string[]
  // Up to this instant (in UTC) the estimate is from satellite readings, and
  // after it from the forecast. Null for a day with no readings yet.
  observedUntil: string | null
  // Each GXP's installed distributed solar as at the last month end on or
  // before `date`, and its estimated MW at each of profileTimes
  gxps: { gxp: string; distributedMw: number; profileMw: number[] }[]
}

// The estimate added up into energy at each GXP, over each period of a file
export interface SolarEnergy {
  // GXPs, the most energy first, which can differ from one file to the next
  series: string[]
  // Each period's first and last NZ dates, how many of its days have been
  // estimated so far, and the MWh at each of series in them
  data: { from: string; to: string; days: number; totalMwh: number; mwh: number[] }[]
}

export interface AggregateResponse {
  series: string[]
  data: (string | number)[][]
  // The MWh the HVDC sent north and south in each period, whatever `nodes` asks for
  hvdc?: HvdcData
}

interface CacheOptions<T> {
  notFound?: T
  freshFor?: (value: T) => number
  // In place of fetching `path`, e.g. to fetch only what's new since the value held
  load?: (held: T | undefined) => Promise<{ value: T; maxAgeMs: number }>
}

interface CacheEntry {
  promise: Promise<unknown>
  value?: unknown
  expires: number
}

const cache = new Map<string, CacheEntry>()

// `notFound` is the value for a 404, or for any of `notFoundStatuses` where an
// endpoint answers a request for what it has nothing for with another status
async function getJson<T>(
  path: string,
  notFound?: T,
  base = API_BASE,
  notFoundStatuses: readonly number[] = [404],
): Promise<{ value: T; maxAgeMs: number }> {
  const res = await fetch(`${base}/${path}`)
  if (notFoundStatuses.includes(res.status) && notFound !== undefined) return { value: notFound, maxAgeMs: 0 }
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const maxAge = /\bmax-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')
  return { value: (await res.json()) as T, maxAgeMs: maxAge ? Number(maxAge[1]) * 1000 : 0 }
}

function cachedJson<T>(path: string, { notFound, freshFor, load }: CacheOptions<T> = {}): Promise<T> {
  const hit = cache.get(path)
  if (hit && Date.now() < hit.expires) return hit.promise as Promise<T>
  const entry: CacheEntry = {
    value: hit?.value,
    expires: Infinity, // so callers share the request while it's in flight
    promise: (load ? load(hit?.value as T | undefined) : getJson(path, notFound)).then(
      ({ value, maxAgeMs }) => {
        entry.value = value
        entry.expires = Date.now() + (freshFor ? freshFor(value) : maxAgeMs)
        return value
      },
      (err: unknown) => {
        entry.expires = 0 // retried next call, without losing the last value for peek*
        throw err
      },
    ),
  }
  cache.set(path, entry)
  return entry.promise as Promise<T>
}

// Hooks render this straight away, even if stale, then call the matching fetch*
function lastJson<T>(path: string): T | undefined {
  return cache.get(path)?.value as T | undefined
}

// Nothing new can arrive for today's live day until an interval after its
// newest row. The API publishes each interval a few minutes late, so after
// that it's checked again once a minute, as is a day with none yet.
function untilNextDispatch(data: RecentData | null): number {
  const newest = data?.data[data.data.length - 1]
  const due = newest ? nzLocalMs(newest[0] as string) + DISPATCH_INTERVAL_MS - nzNowMs() : 0
  return Math.max(due, MINUTE_MS)
}

export function fetchDefinitions(): Promise<DefinitionsResponse> {
  return cachedJson('definitions')
}

export function peekDefinitions(): DefinitionsResponse | undefined {
  return lastJson('definitions')
}

// Transpower's transmission lines, as GeoJSON, which the map both draws and
// pieces the network together from to estimate their flows (see gridNetwork)
export function fetchTransmissionLines(): Promise<GeoJSON.FeatureCollection> {
  return cachedJson('transmission-lines')
}

// Today's live day, which gains an interval every 5 minutes. Once some of it is
// held, only the newest few intervals are fetched again along with any new ones
// (see refetchSince), after their time of day, as the date is in the path. The
// whole day is fetched with nothing held, or again when its nodes have changed,
// as the held rows' columns no longer line up (see appendToDay).
async function loadLiveDay(
  day: string,
  held: RecentData | null | undefined,
): Promise<{ value: RecentData | null; maxAgeMs: number }> {
  const path = `dispatch/${day}`
  const since = held && refetchSince(held)
  if (!held || !since) return getJson(path, null)
  const added = await getJson<RecentData>(`${path}?since=${since.slice(11)}`)
  const value = appendToDay(held, added.value, since)
  return value ? { ...added, value } : getJson(path, null)
}

// `day` is a "YYYY-MM-DD" NZ date. Today's is the live dispatch so far, kept up
// to date from its newest intervals. Every other day follows its max-age:
// yesterday's is fetched again every few minutes while it's still live, until
// EMI's file for it replaces it, and EMI's days are kept for a day. Null for a
// day the API 404s, as today's does until its first interval lands, which is
// asked for again on the next call.
export function fetchDispatch(day: string): Promise<RecentData | null> {
  const path = `dispatch/${day}`
  if (day !== todayNZ()) return cachedJson<RecentData | null>(path, { notFound: null })
  return cachedJson(path, { freshFor: untilNextDispatch, load: (held) => loadLiveDay(day, held) })
}

export function peekDispatch(day: string): RecentData | null | undefined {
  return lastJson(`dispatch/${day}`)
}

// How far back latestDispatchDayBefore looks
const LOOKBACK_DAYS = 7

// The latest day before `day` that the API has dispatch for, newest first and
// up to a week back, or null if none of them have any
export async function latestDispatchDayBefore(day: string): Promise<string | null> {
  for (let back = 1; back <= LOOKBACK_DAYS; back++) {
    const date = new Date(Date.parse(`${day}T00:00:00Z`) - back * DAY_MS).toISOString().slice(0, 10)
    if (await fetchDispatch(date)) return date
  }
  return null
}

// `date` is a "YYYY-MM-DD" date, or 'latest' for the latest-available date.
export function fetchOffers(date: string): Promise<OffersData> {
  return cachedJson(`offers/${date}`)
}

export function peekOffers(date: string): OffersData | undefined {
  return lastJson(`offers/${date}`)
}

// The outages going on now and over the next few days, or with `date` ("YYYY-MM-DD"),
// those going on at any time in that NZ day, from POCP's history of them
function outagesPath(date?: string): string {
  return date ? `outages/${date}` : 'outages'
}

export function fetchOutages(date?: string): Promise<OutageData> {
  return cachedJson(outagesPath(date))
}

export function peekOutages(date?: string): OutageData | undefined {
  return lastJson(outagesPath(date))
}

// How far the solar API's estimates reach: every day from estimatedFrom to
// estimatedTo has been estimated and added into its energy totals. Null before
// any have.
interface SolarCoverage {
  estimatedFrom: string | null
  estimatedTo: string | null
}

// The solar API 404s for a day or period it has no estimate for, so each is
// checked against its coverage rather than asked for. Its max-age runs to the
// API's next aggregate run, which moves estimatedTo on.
function fetchSolarCoverage(): Promise<SolarCoverage> {
  return cachedJson('solar-energy', {
    load: async () => {
      const { value, maxAgeMs } = await getJson<{ result: SolarCoverage }>('solar-energy', undefined, SOLAR_API_BASE)
      return { value: value.result, maxAgeMs }
    },
  })
}

// Whether the solar API has an estimate for a "YYYY-MM-DD" NZ date. Its
// production job stores today's every 10 minutes from midnight, so it's there
// once the day's first run has had the time the API allows it, and none for
// days to come. Past days are there back to the first it's estimated. If its
// coverage can't be had, a past day is asked for anyway.
async function solarHasDay(date: string): Promise<boolean> {
  const today = todayNZ()
  if (date >= today) return date === today && nzNowMs() >= nzLocalMs(`${today}T00:00:00`) + SOLAR_RUN_MS
  const coverage = await fetchSolarCoverage().catch(() => null)
  return !coverage || (coverage.estimatedFrom !== null && date >= coverage.estimatedFrom)
}

// Whether the solar API has energy totals for any of the days in an aggregates
// path's file (see aggregatePathDays). If its coverage can't be had, it's asked for anyway.
async function solarHasTotals(path: string): Promise<boolean> {
  const coverage = await fetchSolarCoverage().catch(() => null)
  if (!coverage) return true
  const { estimatedFrom, estimatedTo } = coverage
  if (estimatedFrom === null || estimatedTo === null) return false
  const [from, until] = aggregatePathDays(path)
  return from <= estimatedTo && until > estimatedFrom
}

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

// The Monday an ISO week-numbering year starts on: that of its week with 4 January in it
function isoYearStart(year: number): string {
  const jan4 = Date.UTC(year, 0, 4)
  return isoDate(jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY_MS)
}

// The NZ dates an aggregates path's file covers, from its first to the day
// after its last: a month's ("2026/09"), an ISO week-numbering year's weeks
// ("2026/weekly"), a year's months ("2026/monthly"), or every year ("annual")
function aggregatePathDays(path: string): [string, string] {
  const [year, period] = path.split('/')
  if (!period) return ['0000-01-01', '9999-12-31']
  if (period === 'weekly') return [isoYearStart(Number(year)), isoYearStart(Number(year) + 1)]
  if (period === 'monthly') return [`${year}-01-01`, `${Number(year) + 1}-01-01`]
  return [`${year}-${period}-01`, isoDate(Date.UTC(Number(year), Number(period), 1))]
}

// The solar API's max-age runs to its next update: a minute or so for today
// and yesterday, which it estimates every 10 minutes, and hours for days and
// periods it's done with
function solarProductionPath(date: string): string {
  return `solar-production/${date}`
}

// `date` is a "YYYY-MM-DD" date. Null for a day the API has no estimate for,
// which isn't asked for if its coverage says so. That's checked again on the
// next call, against the coverage held until it expires.
export function fetchSolarProduction(date: string): Promise<SolarProduction | null> {
  const path = solarProductionPath(date)
  return cachedJson(path, {
    load: async () => {
      if (!(await solarHasDay(date))) return { value: null, maxAgeMs: 0 }
      const { value, maxAgeMs } = await getJson<{ result: SolarProduction } | null>(path, null, SOLAR_API_BASE)
      return { value: value?.result ?? null, maxAgeMs }
    },
  })
}

export function peekSolarProduction(date: string): SolarProduction | null | undefined {
  return lastJson(solarProductionPath(date))
}

// The solar API's file for the same periods as an aggregates path (see
// fetchAggregates): "2026/09" is daily/2026-09, "2026/weekly" weekly/2026, and
// "annual" annual
function solarEnergyPath(path: string): string {
  const [year, period] = path.split('/')
  if (!period) return `solar-energy/${year}`
  if (/^\d{2}$/.test(period)) return `solar-energy/daily/${year}-${period}`
  return `solar-energy/${period}/${year}`
}

// `path` is an aggregates path (see fetchAggregates). Null for one the API has
// nothing for yet, e.g. a year before its backfill reaches, which isn't asked
// for if its coverage says so (as with fetchSolarProduction).
export function fetchSolarEnergy(path: string): Promise<SolarEnergy | null> {
  const solarPath = solarEnergyPath(path)
  return cachedJson(solarPath, {
    load: async () => {
      if (!(await solarHasTotals(path))) return { value: null, maxAgeMs: 0 }
      const { value, maxAgeMs } = await getJson<{ result: SolarEnergy } | null>(solarPath, null, SOLAR_API_BASE)
      return { value: value?.result ?? null, maxAgeMs }
    },
  })
}

// `path` is a month of daily totals ("2026/09"), a year of weekly or monthly
// totals ("2026/weekly", "2026/monthly"), or every year's totals ("annual").
// `nodes` are prefix-matched by the API, so a substation siteId returns every
// bus and generator at that site. Empty `nodes` returns every node.
export function fetchAggregates(path: string, nodes: string): Promise<AggregateResponse> {
  const query = nodes ? `?nodes=${encodeURIComponent(nodes)}` : ''
  // A month or year with nothing aggregated yet (e.g. on the 1st) 404s
  return cachedJson(`dispatch/aggregates/${path}${query}`, { notFound: { series: [], data: [] } })
}

// New Zealand's generation (MWh) by fuel, named as unit.fuel is, in each
// calendar quarter since 1974: a row for each quarter, by its first day. The
// quarters before October 1997 are MBIE's, the rest the metered data's.
export interface QuarterlyGeneration {
  series: string[]
  data: [string, ...number[]][]
}

export function fetchQuarterlyGeneration(): Promise<QuarterlyGeneration> {
  return cachedJson('dispatch/aggregates/quarterly')
}

// Why a unit was curtailed, in MWh: held at the offers it priced under the
// nodal price, being stepped back up once the price is over them again, or
// for some other reason, e.g. a constraint
export interface CurtailmentEnergy {
  price: number
  release: number
  other: number
}

// How much more each wind and solar unit could have generated than it was
// dispatched to, in each 5-minute interval of an NZ day (MW), by node, and
// over the day by cause
export interface CurtailmentDay {
  date: string
  series: string[]
  data: [string, ...number[]][]
  energy: Record<string, CurtailmentEnergy>
}

// Each curtailed unit's MWh in each day or month (by its first day) from
// `from` to `to`, and over them all by cause
export interface CurtailmentRange {
  from: string
  to: string
  resolution: 'daily' | 'monthly'
  series: string[]
  data: [string, ...number[]][]
  energy: Record<string, CurtailmentEnergy>
}

// `date` is a "YYYY-MM-DD" NZ date. Null for a day not calculated yet, which is
// a day or two after it, once EMI has published its dispatch and offers.
export function fetchCurtailmentDay(date: string): Promise<CurtailmentDay | null> {
  return cachedJson<CurtailmentDay | null>(`curtailment/${date}`, { notFound: null })
}

// Up to 366 days of daily totals, or any span of monthly ones. The API stops
// the range at the latest day it's calculated, and 400s one starting after it,
// which is null here.
export function fetchCurtailmentRange(
  from: string,
  to: string,
  resolution: CurtailmentRange['resolution'],
): Promise<CurtailmentRange | null> {
  const path = `curtailment?from=${from}&to=${to}&resolution=${resolution}`
  return cachedJson<CurtailmentRange | null>(path, { load: () => getJson(path, null, API_BASE, [400, 404]) })
}

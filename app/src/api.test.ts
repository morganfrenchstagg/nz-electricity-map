import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecentData } from './types'
import { REFETCHED_INTERVALS } from './utils/liveDay'

const series = ['ATI2201 ATI0']

const recent = (...rows: [string, number][]): RecentData => ({
  series,
  data: rows,
  pricing: rows.map(([ts]) => [ts, 100]),
})

// What the API answers each request with in turn: a day, or a status with no day
let responses: (RecentData | number)[]
let requested: URL[]
let api: typeof import('./api')

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime('2026-10-14T09:10:00Z') // 10:10pm NZDT, so the 22:00 interval's next one is overdue
  responses = []
  requested = []
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      requested.push(new URL(url))
      const response = responses.shift()
      return Promise.resolve(
        typeof response === 'number'
          ? Response.json({ message: 'No data for this date' }, { status: response })
          : Response.json(response, { headers: { 'Cache-Control': 'max-age=30' } }),
      )
    }),
  )
  // a fresh copy of the module each time, so nothing is cached from the last test
  vi.resetModules()
  api = await import('./api')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const TODAY = '2026-10-14'

// The 5-minute intervals of 14 October 2026 from `from` to `to`, as NZ times
function intervals(from: string, to: string): string[] {
  const times: string[] = []
  for (let ms = Date.parse(`${TODAY}T${from}Z`); ms <= Date.parse(`${TODAY}T${to}Z`); ms += 5 * 60 * 1000) {
    times.push(new Date(ms).toISOString().slice(0, 19))
  }
  return times
}

// fetches a day again, once what's cached has expired
async function refetch(day = TODAY) {
  vi.advanceTimersByTime(60 * 1000)
  return api.fetchDispatch(day)
}

describe("fetchDispatch(today's date)", () => {
  it('fetches the whole day to begin with', async () => {
    responses.push(recent(['2026-10-14T21:55:00', 48], ['2026-10-14T22:00:00', 50]))

    expect(await api.fetchDispatch(TODAY)).toEqual(recent(['2026-10-14T21:55:00', 48], ['2026-10-14T22:00:00', 50]))
    expect(requested[0].pathname).toBe('/v1/dispatch/2026-10-14')
    expect(requested[0].search).toBe('')
  })

  it(`then fetches the intervals after the time of the one ${REFETCHED_INTERVALS} from the newest, and adds them on`, async () => {
    const held = intervals('21:00:00', '22:00:00').map((ts): [string, number] => [ts, 50])
    responses.push(recent(...held))
    await api.fetchDispatch(TODAY)

    const since = held[held.length - 1 - REFETCHED_INTERVALS][0]
    const newer = held.filter(([ts]) => ts > since)
    responses.push(recent(...newer, ['2026-10-14T22:05:00', 52]))
    const updated = await refetch()

    expect(since).toBe('2026-10-14T21:30:00')
    expect(requested[1].pathname).toBe('/v1/dispatch/2026-10-14')
    expect(requested[1].searchParams.get('since')).toBe('21:30:00')
    expect(updated).toEqual(recent(...held, ['2026-10-14T22:05:00', 52]))
    expect(api.peekDispatch(TODAY)).toBe(updated)
  })

  it('keeps the same data when nothing new has arrived', async () => {
    responses.push(recent(['2026-10-14T22:00:00', 50]))
    const first = await api.fetchDispatch(TODAY)

    responses.push(recent())
    expect(await refetch()).toBe(first)
  })

  it('fetches the whole day again when its nodes have changed', async () => {
    responses.push(recent(['2026-10-14T21:55:00', 48], ['2026-10-14T22:00:00', 50]))
    await api.fetchDispatch(TODAY)

    const reorganised = {
      series: [...series, 'ARI1101 ARI0'],
      data: [
        ['2026-10-14T21:55:00', 48, 0],
        ['2026-10-14T22:00:00', 50, 0],
        ['2026-10-14T22:05:00', 52, 5],
      ],
      pricing: [
        ['2026-10-14T21:55:00', 100, 0],
        ['2026-10-14T22:00:00', 100, 0],
        ['2026-10-14T22:05:00', 100, 90],
      ],
    }
    responses.push({ ...reorganised, data: reorganised.data.slice(1), pricing: reorganised.pricing.slice(1) })
    responses.push(reorganised)

    expect(await refetch()).toEqual(reorganised)
    expect(requested.map((url) => url.search)).toEqual(['', '?since=21:55:00', ''])
  })

  it('is null until its first interval lands, which the API 404s for', async () => {
    responses.push(404)
    expect(await api.fetchDispatch(TODAY)).toBeNull()
    expect(api.peekDispatch(TODAY)).toBeNull()

    // and it's checked again a minute later, in full
    responses.push(recent(['2026-10-14T00:00:00', 40]))
    expect(await refetch()).toEqual(recent(['2026-10-14T00:00:00', 40]))
    expect(requested.map((url) => url.search)).toEqual(['', ''])
  })
})

describe("fetchDispatch(a past day's date)", () => {
  it('fetches the whole day every time, as its max-age runs out', async () => {
    responses.push(recent(['2026-10-13T22:00:00', 50]))
    await api.fetchDispatch('2026-10-13')
    responses.push(recent(['2026-10-13T22:00:00', 50], ['2026-10-13T22:05:00', 52]))

    expect(await refetch('2026-10-13')).toEqual(recent(['2026-10-13T22:00:00', 50], ['2026-10-13T22:05:00', 52]))
    expect(requested.map((url) => url.pathname + url.search)).toEqual([
      '/v1/dispatch/2026-10-13',
      '/v1/dispatch/2026-10-13',
    ])
  })

  it('is null when the API has no such day, and is asked for again next time', async () => {
    responses.push(404)
    expect(await api.fetchDispatch('2026-10-13')).toBeNull()

    responses.push(recent(['2026-10-13T22:00:00', 50]))
    expect(await api.fetchDispatch('2026-10-13')).toEqual(recent(['2026-10-13T22:00:00', 50]))
  })

  it('is an error when the API fails, rather than a day without data', async () => {
    responses.push(500)
    await expect(api.fetchDispatch('2026-10-13')).rejects.toThrow('HTTP 500')
  })
})

describe('latestDispatchDayBefore', () => {
  it('is the newest earlier day the API has', async () => {
    responses.push(404, recent(['2026-10-12T22:00:00', 50]))
    expect(await api.latestDispatchDayBefore(TODAY)).toBe('2026-10-12')
    expect(requested.map((url) => url.pathname.split('/').pop())).toEqual(['2026-10-13', '2026-10-12'])
  })

  it('crosses month ends', async () => {
    responses.push(recent(['2026-09-30T22:00:00', 50]))
    expect(await api.latestDispatchDayBefore('2026-10-01')).toBe('2026-09-30')
  })

  it('gives up after a week of days without data', async () => {
    responses.push(...Array<number>(7).fill(404))
    expect(await api.latestDispatchDayBefore(TODAY)).toBeNull()
    expect(requested).toHaveLength(7)
  })
})

// Serves the solar API's files by path, as their results, and 404s any other
function stubSolarApi(files: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      requested.push(new URL(url))
      const path = new URL(url).pathname.slice(1)
      return Promise.resolve(
        path in files
          ? Response.json({ result: files[path] }, { headers: { 'Cache-Control': 'max-age=30' } })
          : new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } }),
      )
    }),
  )
}

const solarPaths = () => requested.map((url) => url.pathname)

// Estimated up to yesterday, as at 10:10pm on 14 October
const coverage = { estimatedFrom: '2015-07-03', estimatedTo: '2026-10-13' }

describe('fetchSolarEnergy', () => {
  const energy = { series: [], data: [] }

  it('fetches the solar API’s file for the same periods as an aggregates path', async () => {
    stubSolarApi({
      'solar-energy': coverage,
      'solar-energy/daily/2026-09': energy,
      'solar-energy/weekly/2026': energy,
      'solar-energy/monthly/2026': energy,
      'solar-energy/annual': energy,
    })

    for (const path of ['2026/09', '2026/weekly', '2026/monthly', 'annual'])
      expect(await api.fetchSolarEnergy(path)).toEqual(energy)
    expect(requested.map((url) => `${url.origin}${url.pathname}`)).toEqual([
      'https://api-solar.electricitymap.frenchsta.gg/solar-energy',
      'https://api-solar.electricitymap.frenchsta.gg/solar-energy/daily/2026-09',
      'https://api-solar.electricitymap.frenchsta.gg/solar-energy/weekly/2026',
      'https://api-solar.electricitymap.frenchsta.gg/solar-energy/monthly/2026',
      'https://api-solar.electricitymap.frenchsta.gg/solar-energy/annual',
    ])
  })

  it('doesn’t ask for a file without any of the days the API has estimated', async () => {
    stubSolarApi({ 'solar-energy': coverage })

    for (const path of ['2014/monthly', '2015/06', '2026/11', '2027/weekly', '2027/monthly'])
      expect(await api.fetchSolarEnergy(path)).toBeNull()
    for (const path of ['2015/monthly', '2015/07', '2026/10', '2015/weekly']) await api.fetchSolarEnergy(path)
    expect(solarPaths()).toEqual([
      '/solar-energy',
      '/solar-energy/monthly/2015',
      '/solar-energy/daily/2015-07',
      '/solar-energy/daily/2026-10',
      '/solar-energy/weekly/2015',
    ])
  })

  it('asks for an ISO year’s weeks from the Monday it starts on', async () => {
    // 2026's first week starts on Monday 29 December 2025
    stubSolarApi({ 'solar-energy': { ...coverage, estimatedTo: '2025-12-28' } })
    await api.fetchSolarEnergy('2026/weekly')
    expect(solarPaths()).toEqual(['/solar-energy'])

    vi.advanceTimersByTime(31 * 1000)
    stubSolarApi({ 'solar-energy': { ...coverage, estimatedTo: '2025-12-29' } })
    await api.fetchSolarEnergy('2026/weekly')
    expect(solarPaths()).toEqual(['/solar-energy', '/solar-energy', '/solar-energy/weekly/2026'])
  })

  it('doesn’t ask for anything before the API has estimated a day', async () => {
    stubSolarApi({ 'solar-energy': { estimatedFrom: null, estimatedTo: null } })
    expect(await api.fetchSolarEnergy('annual')).toBeNull()
    expect(solarPaths()).toEqual(['/solar-energy'])
  })

  it('asks anyway when it can’t tell what the API has', async () => {
    stubSolarApi({})
    expect(await api.fetchSolarEnergy('2014/monthly')).toBeNull()
    expect(solarPaths()).toEqual(['/solar-energy', '/solar-energy/monthly/2014'])
  })
})

describe('fetchSolarProduction', () => {
  const estimate = { date: '2026-10-14', profileTimes: [], observedUntil: null, gxps: [] }

  it('keeps an estimate for the max-age the solar API sends', async () => {
    responses.push({ result: estimate } as unknown as RecentData)
    await api.fetchSolarProduction('2026-10-14')
    vi.advanceTimersByTime(29 * 1000)
    expect(await api.fetchSolarProduction('2026-10-14')).toEqual(estimate)
    expect(requested).toHaveLength(1)

    responses.push({ result: estimate } as unknown as RecentData)
    vi.advanceTimersByTime(2 * 1000)
    await api.fetchSolarProduction('2026-10-14')
    expect(requested).toHaveLength(2)
  })

  it('asks for a past day the API has estimated back to', async () => {
    stubSolarApi({ 'solar-energy': coverage, 'solar-production/2015-07-03': estimate })
    expect(await api.fetchSolarProduction('2015-07-03')).toEqual(estimate)
    expect(solarPaths()).toEqual(['/solar-energy', '/solar-production/2015-07-03'])
  })

  it('asks again for a day it had no estimate for, as the 404 isn’t to be kept', async () => {
    stubSolarApi({ 'solar-energy': coverage })
    expect(await api.fetchSolarProduction('2026-10-10')).toBeNull()
    expect(await api.fetchSolarProduction('2026-10-10')).toBeNull()
    expect(solarPaths()).toEqual(['/solar-energy', '/solar-production/2026-10-10', '/solar-production/2026-10-10'])
  })

  it('doesn’t ask for a day before the first estimated, or days to come, and keeps them as having none', async () => {
    stubSolarApi({ 'solar-energy': coverage })
    expect(await api.fetchSolarProduction('2015-07-02')).toBeNull()
    expect(await api.fetchSolarProduction('2026-10-15')).toBeNull()
    expect(solarPaths()).toEqual(['/solar-energy'])
    expect(api.peekSolarProduction('2015-07-02')).toBeNull()
  })

  it('doesn’t ask for today until the production job’s first run of the day has had its 2 minutes', async () => {
    vi.setSystemTime('2026-10-14T11:01:00Z') // 12:01am NZDT on the 15th
    stubSolarApi({ 'solar-production/2026-10-15': estimate })
    expect(await api.fetchSolarProduction('2026-10-15')).toBeNull()
    expect(requested).toHaveLength(0)

    vi.setSystemTime('2026-10-14T11:02:00Z')
    expect(await api.fetchSolarProduction('2026-10-15')).toEqual(estimate)
    expect(solarPaths()).toEqual(['/solar-production/2026-10-15'])
  })
})

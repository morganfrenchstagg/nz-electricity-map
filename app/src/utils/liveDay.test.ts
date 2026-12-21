import { describe, expect, it } from 'vitest'
import type { RecentData } from '../types'
import { appendToDay, REFETCHED_INTERVALS, refetchSince } from './liveDay'

const series = ['ATI2201 ATI0', 'ALB0331']

const held: RecentData = {
  series,
  data: [
    ['2026-10-14T21:55:00', 48, -20],
    ['2026-10-14T22:00:00', 50, -21],
  ],
  pricing: [
    ['2026-10-14T21:55:00', 110, 115],
    ['2026-10-14T22:00:00', 120.5, 125],
  ],
}

// The 5-minute intervals from 14 October 2026 00:00, as NZ times
const intervals = (count: number) =>
  Array.from({ length: count }, (_, i) => new Date(Date.UTC(2026, 9, 14, 0, i * 5)).toISOString().slice(0, 19))

describe('refetchSince', () => {
  it(`is the interval before the newest ${REFETCHED_INTERVALS} held`, () => {
    const timestamps = intervals(20)
    const recent = { series, data: timestamps.map((ts) => [ts, 50, -20]), pricing: [] }
    expect(refetchSince(recent)).toBe(timestamps[20 - 1 - REFETCHED_INTERVALS])
  })

  it(`is the oldest interval held when there are no more than ${REFETCHED_INTERVALS}`, () => {
    expect(refetchSince(held)).toBe('2026-10-14T21:55:00')
  })

  it('is undefined when nothing is held', () => {
    expect(refetchSince({ series: [], data: [], pricing: [] })).toBeUndefined()
  })
})

describe('appendToDay', () => {
  const since = '2026-10-14T21:55:00'

  it('adds the intervals after the newest one held', () => {
    const added = {
      series,
      data: [held.data[1], ['2026-10-14T22:05:00', 52, -22]],
      pricing: [held.pricing[1], ['2026-10-14T22:05:00', 118, 124]],
    }
    expect(appendToDay(held, added, since)).toEqual({
      series,
      data: [...held.data, ['2026-10-14T22:05:00', 52, -22]],
      pricing: [...held.pricing, ['2026-10-14T22:05:00', 118, 124]],
    })
  })

  it('takes the values the API now has for the intervals held after since', () => {
    // e.g. an interval first fetched with values that the API has since replaced
    const added = {
      series,
      data: [
        ['2026-10-14T22:00:00', 49, -21],
        ['2026-10-14T22:05:00', 52, -22],
      ],
      pricing: [
        ['2026-10-14T22:00:00', 120.5, 125],
        ['2026-10-14T22:05:00', 118, 124],
      ],
    }
    expect(appendToDay(held, added, since)?.data).toEqual([held.data[0], ...added.data])
  })

  it('fills in an interval the API had skipped when it was last fetched', () => {
    const gappy = {
      series,
      data: [held.data[0], ['2026-10-14T22:05:00', 52, -22]],
      pricing: [held.pricing[0], ['2026-10-14T22:05:00', 118, 124]],
    }
    const added = {
      series,
      data: [held.data[1], ['2026-10-14T22:05:00', 52, -22]],
      pricing: [held.pricing[1], ['2026-10-14T22:05:00', 118, 124]],
    }
    expect(appendToDay(gappy, added, since)?.data.map((row) => row[0])).toEqual([
      '2026-10-14T21:55:00',
      '2026-10-14T22:00:00',
      '2026-10-14T22:05:00',
    ])
  })

  it('gives back the held data itself when nothing has changed, so it is not re-charted', () => {
    const added = { series, data: [[...held.data[1]]], pricing: [[...held.pricing[1]]] }
    expect(appendToDay(held, added, since)).toBe(held)
    expect(appendToDay(held, { series, data: [], pricing: [] }, '2026-10-14T22:00:00')).toBe(held)
  })

  it('only takes rows after since, in case the API sent every interval', () => {
    const added = {
      series,
      data: [['2026-10-14T21:55:00', 0, 0], held.data[1], ['2026-10-14T22:05:00', 52, -22]],
      pricing: [['2026-10-14T21:55:00', 0, 0], held.pricing[1], ['2026-10-14T22:05:00', 118, 124]],
    }
    expect(appendToDay(held, added, since)).toEqual({
      series,
      data: [...held.data, ['2026-10-14T22:05:00', 52, -22]],
      pricing: [...held.pricing, ['2026-10-14T22:05:00', 118, 124]],
    })
    expect(appendToDay(held, held, since)).toBe(held)
  })

  describe('the HVDC', () => {
    const hvdcSeries = ['northFlow', 'southFlow', 'northLimit', 'southLimit']
    const hvdc = { series: hvdcSeries, data: [['2026-10-14T21:30:00', 600, 0, 1200, -650]] }
    const newerHvdc = { series: hvdcSeries, data: [...hvdc.data, ['2026-10-14T22:00:00', 550, 0, 1200, -650]] }
    const heldWithHvdc = { ...held, hvdc }
    const unchanged = { series, data: [held.data[1]], pricing: [held.pricing[1]] }

    it("replaces the HVDC held with the day's sent alongside new intervals", () => {
      const added = {
        series,
        data: [held.data[1], ['2026-10-14T22:05:00', 52, -22]],
        pricing: [held.pricing[1], ['2026-10-14T22:05:00', 118, 124]],
        hvdc: newerHvdc,
      }
      expect(appendToDay(heldWithHvdc, added, since)?.hvdc).toBe(newerHvdc)
    })

    it('takes a newer HVDC sent without new intervals, as em6 publishes after the dispatch', () => {
      const appended = appendToDay(heldWithHvdc, { ...unchanged, hvdc: newerHvdc }, since)
      expect(appended).toEqual({ ...held, hvdc: newerHvdc })
    })

    it('gives back the held data itself when neither has anything new', () => {
      expect(appendToDay(heldWithHvdc, { ...unchanged, hvdc: { ...hvdc } }, since)).toBe(heldWithHvdc)
    })

    it('keeps the HVDC held when the API sends none', () => {
      const added = {
        series,
        data: [held.data[1], ['2026-10-14T22:05:00', 52, -22]],
        pricing: [held.pricing[1], ['2026-10-14T22:05:00', 118, 124]],
      }
      expect(appendToDay(heldWithHvdc, added, since)?.hvdc).toBe(hvdc)
      expect(appendToDay(held, added, since)).not.toHaveProperty('hvdc')
    })
  })

  it.each([
    ['a node is added', [...series, 'ARI1101 ARI0']],
    ['the nodes are reordered', [...series].reverse()],
    ['the API has nothing', []],
  ])('is null when %s, as the held columns no longer line up', (_, newSeries) => {
    expect(appendToDay(held, { series: newSeries, data: [], pricing: [] }, since)).toBeNull()
  })
})

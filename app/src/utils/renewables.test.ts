import { describe, expect, it } from 'vitest'
import type Highcharts from 'highcharts'
import type { RecentData } from '../types'
import { renewableChartOptions, renewableShares } from './renewables'

// Hydro, gas, a battery charging then discharging, and wind
const data: RecentData = {
  series: ['HYD1', 'GAS1', 'BAT1', 'BAT1C', 'WIN1'],
  data: [
    ['2026-12-08T12:00:00', 300, 100, 0, -50, 100],
    ['2026-12-08T12:05:00', 0, 0, 0, 0, 0],
    ['2026-12-08T12:10:00', 200, 200, 100, 0, 0],
  ],
  pricing: [],
}
const fuelToIndices = new Map([
  ['HYD', [1]],
  ['GAS', [2]],
  ['BESS', [3]],
  ['BESS-C', [4]],
  ['WIN', [5]],
])

describe('renewableShares', () => {
  it("gives the renewable fuels' share of the generation, leaving a battery's charging out", () => {
    expect(renewableShares(data, fuelToIndices, [])[0]).toEqual({ renewable: 400, total: 500, percent: 80 })
  })

  it('counts a battery discharging as renewable', () => {
    expect(renewableShares(data, fuelToIndices, [])[2]).toEqual({ renewable: 300, total: 500, percent: 60 })
  })

  it('has no percentage where nothing was generated', () => {
    expect(renewableShares(data, fuelToIndices, [])[1].percent).toBeNull()
  })

  it('counts distributed solar towards both, where there is an estimate', () => {
    const shares = renewableShares(data, fuelToIndices, [100, 50, null])
    expect(shares[0]).toEqual({ renewable: 500, total: 600, percent: (500 / 600) * 100 })
    expect(shares[1]).toEqual({ renewable: 50, total: 50, percent: 100 })
    expect(shares[2].percent).toBe(60)
  })
})

describe('renewableChartOptions', () => {
  it('charts each time’s percentage, from 0 to 100%', () => {
    const { options, unit } = renewableChartOptions({
      data,
      shares: renewableShares(data, fuelToIndices, []),
      place: 'New Zealand',
      aggregatePeriod: null,
      prior: null,
    })
    expect(unit.label).toBe('%')
    expect(options.yAxis).toMatchObject({ min: 0, max: 100 })
    const series = options.series as Highcharts.SeriesAreaOptions[]
    expect(series).toHaveLength(1)
    expect((series[0].data as [number, number | null][]).map(([, y]) => y)).toEqual([80, null, 60])
  })
})

import { describe, expect, it } from 'vitest'
import { DEFAULT_CHART_SETTINGS, readChartSettings, writeChartSettings } from './chartSettings'

describe('readChartSettings', () => {
  it('reads a setting from its param', () => {
    expect(readChartSettings(new URLSearchParams('chart=line'))).toEqual({
      ...DEFAULT_CHART_SETTINGS,
      chartType: 'line',
    })
    expect(readChartSettings(new URLSearchParams('chart=proportion'))).toEqual({
      ...DEFAULT_CHART_SETTINGS,
      chartType: 'proportion',
    })
    expect(readChartSettings(new URLSearchParams('solar=combined'))).toEqual({
      ...DEFAULT_CHART_SETTINGS,
      solar: 'combined',
    })
    expect(readChartSettings(new URLSearchParams('fossil=combined'))).toEqual({
      ...DEFAULT_CHART_SETTINGS,
      fossil: 'combined',
    })
  })

  it('reads every setting a link gives', () => {
    expect(readChartSettings(new URLSearchParams('chart=line&solar=combined'))).toEqual({
      ...DEFAULT_CHART_SETTINGS,
      chartType: 'line',
      solar: 'combined',
    })
  })

  it('defaults a setting the link leaves out', () => {
    expect(readChartSettings(new URLSearchParams('mode=today'))).toEqual(DEFAULT_CHART_SETTINGS)
  })

  it('defaults a setting given a value that is not one of its options', () => {
    expect(readChartSettings(new URLSearchParams('chart=pie'))).toEqual(DEFAULT_CHART_SETTINGS)
  })

  it('keeps solar separate by default', () => {
    expect(DEFAULT_CHART_SETTINGS.solar).toBe('separate')
  })

  it('keeps fossil fuels separate by default', () => {
    expect(DEFAULT_CHART_SETTINGS.fossil).toBe('separate')
  })
})

describe('writeChartSettings', () => {
  it('writes a setting that is not its default', () => {
    const params = new URLSearchParams()
    writeChartSettings({ ...DEFAULT_CHART_SETTINGS, chartType: 'line' }, params)
    expect(params.toString()).toBe('chart=line')
  })

  it('leaves out a setting that is its default', () => {
    const params = new URLSearchParams()
    writeChartSettings(DEFAULT_CHART_SETTINGS, params)
    expect(params.toString()).toBe('')
  })

  it('reads back what it writes', () => {
    const params = new URLSearchParams()
    const settings = { chartType: 'line', solar: 'combined', fossil: 'combined', curtailed: 'hidden' } as const
    writeChartSettings(settings, params)
    expect(params.toString()).toBe('chart=line&solar=combined&fossil=combined&curtailed=hidden')
    expect(readChartSettings(params)).toEqual(settings)
  })
})

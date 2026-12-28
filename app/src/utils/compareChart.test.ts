import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeText, priorSection } from './compareChart'
import { columnFormat, formatMWh } from './format'

describe('changeText', () => {
  it('rounds the change to whole units where the values are shown whole', () => {
    expect(changeText(1506.67, 1440, formatMWh)).toBe('+67 MWh (+5%)')
    expect(changeText(1440, 1506.67, formatMWh)).toBe('−67 MWh (−4%)')
  })

  it('keeps the change as precise as the values, and no more', () => {
    expect(changeText(66.67, 60, formatMWh)).toBe('+6.67 MWh (+11%)')
    expect(changeText(592.9, 544.32, formatMWh)).toBe('+48.6 MWh (+9%)')
    expect(changeText(0.097, 0, formatMWh)).toBe('+0.097 MWh')
  })

  it('leaves the percentage off where there is no room for it', () => {
    expect(changeText(1506.67, 1440, formatMWh, false)).toBe('+67 MWh')
  })

  it('is neither up nor down where nothing changed', () => {
    expect(changeText(0, 0, formatMWh)).toBe('±0 MWh')
    expect(changeText(0, 0.0001, columnFormat([12, 0.0001]))).toBe('±0')
  })
})

describe('priorSection', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const entry = (name: string, before: number | null, now: number | null) => ({ name, colour: '#000', before, now })
  const week = Date.UTC(2025, 9, 13)

  it('says what the view is compared to', () => {
    vi.useFakeTimers()
    vi.setSystemTime('2026-12-17T00:00:00Z')
    expect(priorSection(week, [entry('Unit', 1440, 1507)], formatMWh, 'weekly')?.heading).toBe(
      'Compared to 13 Oct – 19 Oct 2025',
    )
  })

  it('gives each earlier value and the change since, where the view has one', () => {
    const section = priorSection(week, [entry('North', 1440, 1507), entry('South', 8, null)], formatMWh, 'weekly')
    expect(section?.rows.map(({ name, cells }) => [name, ...cells])).toEqual([
      ['North', '1,440 MWh', '+67 MWh (+5%)'],
      ['South', '8 MWh', null],
    ])
  })

  it('leaves out what has no earlier value, and all of it at a time with none', () => {
    expect(priorSection(week, [entry('Unit', null, 1507)], formatMWh, 'weekly')?.rows).toEqual([])
    expect(priorSection(undefined, [entry('Unit', 1440, 1507)], formatMWh, 'weekly')).toBeNull()
  })
})

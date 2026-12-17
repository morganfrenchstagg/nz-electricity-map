import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeText, priorTooltip } from './compareChart'
import { formatMWh } from './format'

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

  it('is neither up nor down where nothing changed', () => {
    expect(changeText(0, 0, formatMWh)).toBe('±0 MWh')
  })
})

describe('priorTooltip', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const entry = (name: string, before: number, now: number) => ({ name, colour: '#000', before, now })
  const week = Date.UTC(2025, 9, 13)

  it('says what the view is compared to', () => {
    vi.useFakeTimers()
    vi.setSystemTime('2026-12-17T00:00:00Z')
    expect(priorTooltip(week, [entry('Unit', 1440, 1507)], formatMWh, 'weekly')).toContain(
      'Compared to 13 Oct – 19 Oct 2025',
    )
  })

  it("leaves a single entry unnamed when the view's own row is", () => {
    const html = priorTooltip(week, [entry('Te Herenga o Te Rā', 1440, 1507)], formatMWh, 'weekly', false)
    expect(html).not.toContain('Te Herenga o Te Rā')
    expect(html).toContain('1,440 MWh')
  })

  it('names the entries when there are several, or the view names its own', () => {
    const several = priorTooltip(week, [entry('North', 10, 12), entry('South', 8, 6)], formatMWh, 'weekly', false)
    expect(several).toContain('North')
    expect(several).toContain('South')
    expect(priorTooltip(week, [entry('Total', 1440, 1507)], formatMWh, 'weekly')).toContain('Total')
  })
})

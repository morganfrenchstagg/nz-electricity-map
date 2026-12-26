import { describe, expect, it } from 'vitest'
import { columnFormat, energyUnit, formatEnergy, formatGWh, formatMonthYear, formatMW, formatMWh } from './format'

describe('formatMW', () => {
  it('rounds 1000 and over to whole numbers with thousands separators', () => {
    expect(formatMW(1000)).toBe('1,000 MW')
    expect(formatMW(1234.6)).toBe('1,235 MW')
    expect(formatMW(-2500.4)).toBe('-2,500 MW')
  })

  it('shows whole numbers as they are', () => {
    expect(formatMW(250)).toBe('250 MW')
    expect(formatMW(3)).toBe('3 MW')
    expect(formatMW(0)).toBe('0 MW')
    expect(formatMW(-0)).toBe('0 MW')
  })

  it('gives 100 and over one decimal place', () => {
    expect(formatMW(123.456)).toBe('123.5 MW')
    expect(formatMW(999.94)).toBe('999.9 MW')
    expect(formatMW(-150.25)).toBe('-150.3 MW')
  })

  it('gives 5 and over two decimal places', () => {
    expect(formatMW(5.5)).toBe('5.50 MW')
    expect(formatMW(12.3456)).toBe('12.35 MW')
    expect(formatMW(-7.5)).toBe('-7.50 MW')
  })

  it('gives under 5 three decimal places', () => {
    expect(formatMW(4.25)).toBe('4.250 MW')
    expect(formatMW(0.1234)).toBe('0.123 MW')
    expect(formatMW(-0.5)).toBe('-0.500 MW')
  })

  it("is as precise as another value, where it's given one", () => {
    expect(formatMW(48.58, 592.9)).toBe('48.6 MW')
    expect(formatMW(27.68, 1504)).toBe('28 MW')
    expect(formatMW(0.097, 0.097)).toBe('0.097 MW')
    expect(formatMW(40, 592.9)).toBe('40 MW')
  })
})

describe('formatMWh', () => {
  it('uses the same precision as formatMW', () => {
    expect(formatMWh(48213.7)).toBe('48,214 MWh')
    expect(formatMWh(12.3456)).toBe('12.35 MWh')
    expect(formatMWh(0)).toBe('0 MWh')
  })
})

describe('formatGWh', () => {
  it('uses the same precision as formatMW', () => {
    expect(formatGWh(4213.7)).toBe('4,214 GWh')
    expect(formatGWh(12.3456)).toBe('12.35 GWh')
    expect(formatGWh(0)).toBe('0 GWh')
  })
})

describe('energyUnit', () => {
  it('picks MWh under 5 GWh', () => {
    expect(energyUnit(0)).toMatchObject({ label: 'MWh', size: 1 })
    expect(energyUnit(4999.9)).toMatchObject({ label: 'MWh', size: 1 })
    expect(energyUnit(-4999.9)).toMatchObject({ label: 'MWh', size: 1 })
  })

  it('picks GWh from 5 GWh', () => {
    expect(energyUnit(5000)).toMatchObject({ label: 'GWh', size: 1000 })
    expect(energyUnit(-120000)).toMatchObject({ label: 'GWh', size: 1000 })
  })
})

describe('formatEnergy', () => {
  it('formats under 5 GWh in MWh', () => {
    expect(formatEnergy(4213.7)).toBe('4,214 MWh')
    expect(formatEnergy(12.3456)).toBe('12.35 MWh')
  })

  it('formats 5 GWh and over in GWh', () => {
    expect(formatEnergy(5000)).toBe('5 GWh')
    expect(formatEnergy(48213.7)).toBe('48.21 GWh')
    expect(formatEnergy(1234567)).toBe('1,235 GWh')
  })
})

describe('formatMonthYear', () => {
  it("gives a date's month and year", () => {
    expect(formatMonthYear('2026-03-30')).toBe('Mar 2026')
    expect(formatMonthYear('2028-12-31')).toBe('Dec 2028')
  })

  it('keeps the 1st in its own month west of UTC', () => {
    expect(formatMonthYear('2026-03-01')).toBe('Mar 2026')
  })
})

describe('columnFormat', () => {
  const column = (...values: number[]) => values.map(columnFormat(values))

  it('gives every value the decimal places of the largest', () => {
    expect(column(4548.2, 748.83, 59.5)).toEqual(['4,548', '749', '60'])
    expect(column(231.24, 59.5, 12)).toEqual(['231.2', '59.5', '12.0'])
  })

  it('leaves whole numbers whole', () => {
    expect(column(720, 156)).toEqual(['720', '156'])
  })

  it('never rounds a value away to nothing', () => {
    expect(column(4548.2, 0.42, 0)).toEqual(['4,548', '0.4', '0'])
  })

  it('writes a negative with a minus sign', () => {
    expect(column(4548.2, -12.31, -0.42)).toEqual(['4,548', '−12', '−0.4'])
  })
})

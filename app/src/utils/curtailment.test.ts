import { describe, expect, it } from 'vitest'
import type { CurtailmentDay, CurtailmentRange } from '../api'
import {
  curtailmentRequestOf,
  curtailmentRequestOfMode,
  curtailmentRows,
  onlyWhereCurtailed,
  rangeChunks,
} from './curtailment'

// The units on the island shown: a wind farm and a solar farm, not SI1
const include = (node: string) => node === 'WND1 W0' || node === 'SOL1 S0'

const day = (date: string, data: [string, ...number[]][]): CurtailmentDay => ({
  date,
  series: ['WND1 W0', 'SOL1 S0', 'SI1 W0'],
  data,
  energy: {},
})

describe('curtailmentRequestOf', () => {
  it("asks for a dispatch view's days from when there's curtailment", () => {
    const times = ['2023-07-31T23:55:00', '2023-08-01T00:00:00', '2023-08-02T00:00:00']
    expect(curtailmentRequestOf(times, null, '2026-12-20')).toEqual({
      kind: 'days',
      dates: ['2023-08-01', '2023-08-02'],
    })
  })

  it('never asks for today, as its curtailment isn’t calculated until a day or two after', () => {
    const times = ['2026-12-19T23:55:00', '2026-12-20T00:00:00']
    expect(curtailmentRequestOf(times, null, '2026-12-20')).toEqual({ kind: 'days', dates: ['2026-12-19'] })
    expect(curtailmentRequestOf(['2026-12-20T09:00:00'], null, '2026-12-20')).toBeNull()
    expect(curtailmentRequestOf(['2026-12-20'], 'daily', '2026-12-20')).toBeNull()
  })

  it('asks for nothing for days before curtailment starts', () => {
    expect(curtailmentRequestOf(['2023-07-31T00:00:00'], null, '2026-12-20')).toBeNull()
  })

  it('asks for daily totals for weekly views, and monthly totals for coarser ones', () => {
    const times = ['2020-01-06', '2026-12-14']
    expect(curtailmentRequestOf(times, 'weekly', '2026-12-20')).toEqual({
      kind: 'range',
      from: '2023-08-01',
      to: '2026-12-20',
      resolution: 'daily',
    })
    expect(curtailmentRequestOf(times, 'quarterly', '2026-12-20')).toMatchObject({ resolution: 'monthly' })
  })
})

describe('curtailmentRequestOfMode', () => {
  it("asks for a dispatch view's days without its data", () => {
    expect(curtailmentRequestOfMode({ kind: 'range', from: '2026-12-01', to: '2026-12-03' }, '2026-12-20')).toEqual({
      kind: 'days',
      dates: ['2026-12-01', '2026-12-02', '2026-12-03'],
    })
  })

  it("asks for an aggregate view's totals from when there's curtailment", () => {
    expect(curtailmentRequestOfMode({ kind: 'all', aggregation: 'monthly' }, '2026-12-20')).toEqual({
      kind: 'range',
      from: '2023-08-01',
      to: '2026-12-20',
      resolution: 'monthly',
    })
  })
})

describe('rangeChunks', () => {
  it('splits daily totals into spans of up to 366 days', () => {
    expect(rangeChunks({ kind: 'range', from: '2024-01-01', to: '2025-02-01', resolution: 'daily' })).toEqual([
      { from: '2024-01-01', to: '2024-12-31' },
      { from: '2025-01-01', to: '2025-02-01' },
    ])
  })

  it('asks for monthly totals at once', () => {
    expect(rangeChunks({ kind: 'range', from: '2023-08-01', to: '2026-12-20', resolution: 'monthly' })).toEqual([
      { from: '2023-08-01', to: '2026-12-20' },
    ])
  })
})

describe('curtailmentRows', () => {
  it("sums each interval's units included, null for days not calculated", () => {
    const times = ['2026-12-18T00:00:00', '2026-12-18T00:05:00', '2026-12-19T00:00:00']
    const days = new Map([
      [
        '2026-12-18',
        day('2026-12-18', [
          ['2026-12-18T00:00:00', 5, 1, 50],
          ['2026-12-18T00:05:00', 0, 0, 50],
        ]),
      ],
      ['2026-12-19', null],
    ])
    expect(curtailmentRows(times, { kind: 'days', days }, include)).toEqual([6, 0, null])
  })

  it("sums daily totals into the chart's periods, null for those after the latest day calculated", () => {
    const range: CurtailmentRange = {
      from: '2026-11-30',
      to: '2026-12-10',
      resolution: 'daily',
      series: ['WND1 W0', 'SOL1 S0'],
      data: [
        ['2026-11-30', 10, 1],
        ['2026-12-06', 5, 0],
        ['2026-12-08', 7, 2],
      ],
      energy: {},
    }
    expect(
      curtailmentRows(['2026-11-30', '2026-12-07', '2026-12-14'], { kind: 'range', ranges: [range] }, include),
    ).toEqual([16, 9, null])
  })

  it('gives null for periods before curtailment starts', () => {
    const range: CurtailmentRange = {
      from: '2023-08-01',
      to: '2024-12-31',
      resolution: 'monthly',
      series: ['WND1 W0'],
      data: [
        ['2023-08-01', 4],
        ['2024-03-01', 6],
      ],
      energy: {},
    }
    expect(
      curtailmentRows(['2022-01-01', '2023-01-01', '2024-01-01'], { kind: 'range', ranges: [range] }, include),
    ).toEqual([null, 4, 6])
  })
})

describe('onlyWhereCurtailed', () => {
  it('keeps curtailment and the zeros either side of it, and leaves the rest out', () => {
    const points: [number, number | null][] = [
      [1, 0],
      [2, 0],
      [3, 5],
      [4, 7],
      [5, 0],
      [6, 0],
      [7, null],
    ]
    expect(onlyWhereCurtailed(points)).toEqual([
      [1, null],
      [2, 0],
      [3, 5],
      [4, 7],
      [5, 0],
      [6, null],
      [7, null],
    ])
  })
})

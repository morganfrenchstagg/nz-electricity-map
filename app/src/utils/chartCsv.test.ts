import { describe, expect, it } from 'vitest'
import type Highcharts from 'highcharts'
import { chartCsv } from './chartCsv'
import { withGaps } from './chart'
import { nzLocalMs } from './time'

const at = (time: string) => nzLocalMs(`2026-12-04T${time}:00`)

function options(series: Highcharts.SeriesOptionsType[], title = 'New Zealand generation by fuel'): Highcharts.Options {
  return { lang: { accessibility: { defaultChartTitle: title } }, series }
}

const lines = (text: string) => text.split('\r\n').filter(Boolean)

describe('chartCsv', () => {
  it('has a column for each series, in the unit, and a row at each time', () => {
    const csv = chartCsv(
      options([
        {
          type: 'area',
          name: 'Wind',
          data: [
            [at('10:00'), 100],
            [at('10:05'), 110.5],
          ],
        },
        // Columns of zero are given as objects
        {
          type: 'area',
          name: 'Hydro',
          data: [{ x: at('10:00'), y: 0 }, [at('10:05'), 2000]],
        },
      ]),
      'MW',
      null,
    )
    expect(lines(csv.text)).toEqual([
      'Time (NZ),Wind (MW),Hydro (MW)',
      '2026-12-04 10:00,100,0',
      '2026-12-04 10:05,110.5,2000',
    ])
    expect(csv.text.endsWith('\r\n')).toBe(true)
  })

  it('leaves out series charted hidden, and those kept out of the export', () => {
    const data: [number, number][] = [[at('10:00'), 5]]
    const csv = chartCsv(
      options([
        { type: 'line', name: 'ATI0', data },
        { type: 'line', name: 'ATI1', data, visible: false },
        { type: 'line', name: 'Total, 3 Dec', data },
        { type: 'line', name: 'Total, 3 Dec background', data, includeInDataExport: false },
      ]),
      'MW',
      null,
    )
    expect(lines(csv.text)).toEqual(['Time (NZ),ATI0 (MW),"Total, 3 Dec (MW)"', '2026-12-04 10:00,5,5'])
  })

  it('leaves out the nulls a line is broken at a gap with, but keeps a value missing at a time', () => {
    const csv = chartCsv(
      options([
        {
          type: 'line',
          name: 'Wind',
          data: withGaps([
            [at('10:00'), 1],
            [at('11:00'), 2],
          ]),
        },
        {
          type: 'line',
          name: 'Embedded solar (estimate)',
          data: withGaps([
            [at('10:00'), null],
            [at('11:00'), 3],
          ]),
        },
      ]),
      'MW',
      null,
    )
    expect(lines(csv.text).slice(1)).toEqual(['2026-12-04 10:00,1,', '2026-12-04 11:00,2,3'])
  })

  it("gives a step line's value at each row, rather than rows of its own", () => {
    const csv = chartCsv(
      options([
        {
          type: 'area',
          name: 'ATI0',
          data: [
            [at('10:00'), 50],
            [at('10:05'), 60],
            [at('10:10'), 70],
          ],
        },
        {
          type: 'line',
          name: 'Capacity',
          step: 'left',
          data: [
            { x: at('10:00'), y: 100 },
            // An outage starting between rows
            { x: at('10:03'), y: 80 },
            { x: at('10:10'), y: 80 },
          ],
        },
      ]),
      'MW',
      null,
    )
    expect(lines(csv.text).slice(1)).toEqual([
      '2026-12-04 10:00,50,100',
      '2026-12-04 10:05,60,80',
      '2026-12-04 10:10,70,80',
    ])
  })

  it('keeps both of the times the clocks going back repeats', () => {
    const twice = nzLocalMs('2026-04-05T02:00:00')
    const csv = chartCsv(
      options([
        {
          type: 'line',
          name: 'Wind',
          data: [
            [twice, 1],
            [twice, 2],
          ],
        },
        {
          type: 'line',
          name: 'Hydro',
          data: [
            [twice, 3],
            [twice, 4],
          ],
        },
      ]),
      'MW',
      null,
    )
    expect(lines(csv.text).slice(1)).toEqual(['2026-04-05 02:00,1,3', '2026-04-05 02:00,2,4'])
  })

  it("rounds away the floating point noise in the chart's sums and shares", () => {
    const csv = chartCsv(
      options([
        {
          type: 'area',
          name: 'Wind',
          data: [
            [at('10:00'), 0.1 + 0.2],
            [at('10:05'), 100 / 3],
          ],
        },
      ]),
      '%',
      null,
    )
    expect(lines(csv.text).slice(1)).toEqual(['2026-12-04 10:00,0.3', '2026-12-04 10:05,33.3333'])
  })

  it("writes an aggregate view's totals by the period each covers", () => {
    const series = (x: number): Highcharts.SeriesOptionsType[] => [{ type: 'column', name: 'Wind', data: [[x, 1.5]] }]
    const jan = Date.UTC(2026, 0, 1)
    expect(lines(chartCsv(options(series(jan)), 'GWh', 'daily').text)).toEqual(['Day,Wind (GWh)', '2026-01-01,1.5'])
    expect(lines(chartCsv(options(series(jan)), 'GWh', 'weekly').text)[0]).toBe('Week starting,Wind (GWh)')
    expect(lines(chartCsv(options(series(jan)), 'GWh', 'monthly').text)).toEqual(['Month,Wind (GWh)', '2026-01,1.5'])
    expect(lines(chartCsv(options(series(jan)), 'GWh', 'quarterly').text)[1]).toBe('2026-01,1.5')
    expect(lines(chartCsv(options(series(jan)), 'GWh', 'annual').text)).toEqual(['Year,Wind (GWh)', '2026,1.5'])
  })

  it('is named for the chart and the days it spans', () => {
    const data = (...times: string[]): [number, number][] => times.map((t) => [nzLocalMs(t), 1])
    expect(
      chartCsv(
        options([{ type: 'line', name: 'Wind', data: data('2026-12-01T00:00:00', '2026-12-04T10:00:00') }]),
        'MW',
        null,
      ).filename,
    ).toBe('new-zealand-generation-by-fuel_2026-12-01_to_2026-12-04.csv')
    expect(
      chartCsv(options([{ type: 'line', name: 'Wind', data: data('2026-12-04T10:00:00') }], 'Ōtāhuhu load'), 'MW', null)
        .filename,
    ).toBe('otahuhu-load_2026-12-04.csv')
    expect(
      chartCsv(
        options([{ type: 'column', name: 'Wind', data: data('2016-01-01T00:00:00', '2026-01-01T00:00:00') }]),
        'GWh',
        'annual',
      ).filename,
    ).toBe('new-zealand-generation-by-fuel_2016_to_2026.csv')
  })
})

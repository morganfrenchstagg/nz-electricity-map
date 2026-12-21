import type Highcharts from 'highcharts'
import type { AggregatePeriod } from '../hooks/useAggregates'

// A chart's data as a CSV file, as it's charted: each series it shows a column,
// in the chart's unit, and a row at each of its times. It's read from the
// chart's own options, so it follows whatever the panel charts (the fuels or
// units shown, the chart type, the settings, an earlier period compared with).

type Value = number | null

interface Column {
  name: string
  points: [number, Value][]
  // A step line holds each value until its next point, e.g. a generator's
  // capacity, which steps wherever an outage starts or ends
  step: boolean
}

interface Row {
  x: number
  // Which of the rows at the same x this is, as the day the clocks go back has
  // its hour from 2am twice
  n: number
  values: Value[]
}

// What the time column's called, and how its times are written: the minute of
// dispatch data, or the day, week, month, quarter or year a total covers by
// when it starts. Times are "local time as UTC" (see nzLocalMs), so they're
// written as they read in NZ.
const TIME_COLUMNS: Record<AggregatePeriod | 'dispatch', { header: string; length: number }> = {
  dispatch: { header: 'Time (NZ)', length: 16 },
  daily: { header: 'Day', length: 10 },
  weekly: { header: 'Week starting', length: 10 },
  monthly: { header: 'Month', length: 7 },
  quarterly: { header: 'Quarter starting', length: 7 },
  annual: { header: 'Year', length: 4 },
}

// A series' points as [x, y], whichever of the two forms each is given in
function pointsOf(data: unknown[] = []): [number, Value][] {
  return data.flatMap((point): [number, Value][] => {
    if (Array.isArray(point)) return [[point[0] as number, (point[1] as Value | undefined) ?? null]]
    const { x, y } = (point ?? {}) as { x?: number; y?: Value }
    return x === undefined ? [] : [[x, y ?? null]]
  })
}

// The series the chart shows, of those with data to export. A series hidden
// behind its button is charted hidden, and one that's only there to draw
// another (e.g. the band behind an earlier period's total) leaves itself out.
function columnsOf(options: Highcharts.Options): Column[] {
  return (options.series ?? [])
    .filter((s) => s.visible !== false && s.includeInDataExport !== false)
    .map((s) => ({
      name: s.name ?? '',
      points: pointsOf((s as { data?: unknown[] }).data),
      step: 'step' in s && Boolean(s.step),
    }))
}

// A row at each time any series that isn't a step line has a point, as a step
// line's own points can fall between them. Rows where none of those series has
// a value are left out, which drops the nulls withGaps breaks a line with. Each
// step line's value at a row is then the one it's holding then.
function rowsOf(columns: Column[]): Row[] {
  const stepped = (column: Column) => column.step && columns.some((c) => !c.step)
  const byKey = new Map<string, Row>()
  columns.forEach((column, c) => {
    if (stepped(column)) return
    const seen = new Map<number, number>()
    for (const [x, y] of column.points) {
      const n = seen.get(x) ?? 0
      seen.set(x, n + 1)
      const key = `${x}:${n}`
      let row = byKey.get(key)
      if (!row) byKey.set(key, (row = { x, n, values: columns.map(() => null) }))
      row.values[c] = y
    }
  })
  const rows = [...byKey.values()]
    .filter((row) => row.values.some((v) => v !== null))
    .sort((a, b) => a.x - b.x || a.n - b.n)

  columns.forEach((column, c) => {
    if (!stepped(column)) return
    let i = -1
    for (const row of rows) {
      while (i + 1 < column.points.length && column.points[i + 1][0] <= row.x) i++
      row.values[c] = i >= 0 ? column.points[i][1] : null
    }
  })
  return rows
}

// A field, quoted where it has a comma, quote or line break in it
function field(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

// A value to 4 decimal places, enough for a GWh total's tenth of a MWh, without
// the floating point noise of the chart's sums and shares
function valueText(value: Value): string {
  return value === null ? '' : String(Math.round(value * 10000) / 10000)
}

// A name fit for a file's, e.g. "otahuhu-load" for "Ōtāhuhu load"
function slug(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

export interface ChartCsv {
  // Named for the chart and the span of its rows, e.g.
  // new-zealand-generation-by-fuel_2026-12-01_to_2026-12-04.csv
  filename: string
  text: string
}

// The chart's data as a CSV file. `unit` is what its values are in, e.g. MW,
// GWh or %, and `period` the span each of an aggregate view's totals covers,
// or null for dispatch data.
export function chartCsv(options: Highcharts.Options, unit: string, period: AggregatePeriod | null): ChartCsv {
  const columns = columnsOf(options)
  const rows = rowsOf(columns)
  const time = TIME_COLUMNS[period ?? 'dispatch']
  const timeText = (x: number) => new Date(x).toISOString().slice(0, time.length).replace('T', ' ')

  const lines = [
    [time.header, ...columns.map((column) => `${column.name} (${unit})`)].map(field).join(','),
    ...rows.map((row) => [timeText(row.x), ...row.values.map(valueText)].join(',')),
  ]

  const name = slug(options.lang?.accessibility?.defaultChartTitle ?? '') || 'chart'
  const days = [...new Set([rows[0], rows[rows.length - 1]].filter(Boolean).map((row) => timeText(row.x).slice(0, 10)))]
  return { filename: `${[name, days.join('_to_')].filter(Boolean).join('_')}.csv`, text: lines.join('\r\n') + '\r\n' }
}

// Has the browser save `csv`. It starts with a byte order mark, so Excel reads
// it as UTF-8 and keeps the macrons in names like Ōtāhuhu.
export function downloadCsv({ filename, text }: ChartCsv) {
  const url = URL.createObjectURL(new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  // Once the download has started with it
  setTimeout(() => URL.revokeObjectURL(url))
}

import type Highcharts from 'highcharts'
import type { HvdcData } from '../types'
import type { AggregatePeriod } from '../hooks/useAggregates'
import {
  chartReach,
  columnFillEvents,
  DATETIME_LABEL_FORMATS,
  endLabel,
  FIT_TO_CONTAINER,
  midnightPlotLines,
  timeChartAccessibility,
  timeCrosshair,
  tooltipTime,
  withGaps,
} from './chart'
import { fuelCodeColour, HVDC_IMPORT_CODE } from './colours'
import { columnFormat, energyUnit, formatMW, MW_UNIT } from './format'
import type { DisplayUnit } from './format'
import { hvdcEnergies, hvdcPoints } from './hvdc'
import { nzLocalMs } from './time'
import type { HvdcPoint } from './hvdc'
import { alignPrior, priorDescription, priorLine, priorSection } from './compareChart'
import type { PriorPeriod } from './compare'
import { tooltipHtml } from './tooltipHtml'
import type { TooltipRow } from './tooltipHtml'

// As GeneratorPanel's capacity line
const LIMIT_COLOUR = 'var(--color-reference)'
const HALF_HOUR_MS = 30 * 60 * 1000

// A limit's step line, each half hour's held until the next, labelled at its end
// as GeneratorPanel's capacity line is. The south limit's label goes `below` its
// line, away from the transfer above it.
function limitSeries(
  points: HvdcPoint[],
  id: string,
  name: string,
  limitOf: (point: HvdcPoint) => number | null,
  below = false,
): Highcharts.SeriesLineOptions {
  const data = points.map((point) => [point.ms, limitOf(point)] as [number, number | null])
  const last = [...data].reverse().find((point): point is [number, number] => point[1] !== null)
  return {
    type: 'line',
    id,
    name,
    data: withGaps(data),
    dataLabels: last
      ? endLabel(last[0], `${name}: ${formatMW(Math.abs(last[1]))}`, {
          verticalAlign: below ? 'top' : 'bottom',
          y: below ? 2 : -2,
        })
      : { enabled: false },
    color: LIMIT_COLOUR,
    lineWidth: 1.5,
    step: 'left',
    marker: { enabled: false },
    animation: false,
    enableMouseTracking: false,
  }
}

// The HVDC over an earlier period a view's compared with (see utils/compare)
export interface HvdcPrior {
  hvdc: HvdcData
  period: PriorPeriod
}

// The HVDC's transfer over its half hours (see HvdcData): flowing north above
// zero and south below it, between step lines of its limits each way where em6
// has them. It spans `times`, the view's dispatch timestamps, so days without
// the HVDC are left blank rather than cut off. An earlier period it's compared
// with is a dotted transfer line. Null with no flows.
export function hvdcChartOptions(
  hvdc: HvdcData,
  times = hvdc.data.map((row) => row[0] as string),
  prior?: HvdcPrior,
): Highcharts.Options | null {
  const points = hvdcPoints(hvdc)
  if (points.length === 0) return null
  const byMs = new Map(points.map((point) => [point.ms, point]))
  const colour = fuelCodeColour(HVDC_IMPORT_CODE)
  const min = Math.min(nzLocalMs(times[0]), points[0].ms)
  const viewMax = Math.max(nzLocalMs(times[times.length - 1]), points[points.length - 1].ms)

  // The earlier period's transfer, charted on to the end of the view's last day
  const priorPoints = prior ? hvdcPoints(prior.hvdc) : []
  const aligned = prior
    ? alignPrior(
        priorPoints.map((point) => point.ms),
        prior.period,
        [min, viewMax],
        false,
      )
    : null
  const priorXs = aligned ? aligned.xs.filter((_, i) => aligned.charted[i]) : []
  const max = Math.max(viewMax, ...priorXs)

  return {
    chart: {
      ...FIT_TO_CONTAINER,
      type: 'line',
      height: null,
      animation: false,
      backgroundColor: 'var(--color-surface)',
    },
    title: { text: undefined },
    ...timeChartAccessibility(
      'HVDC transfer',
      "The HVDC's transfer between the islands, flowing north above zero and south below it, with its limit each way" +
        priorDescription(prior && priorXs.length > 0 ? prior.period : null),
      null,
      MW_UNIT,
      HALF_HOUR_MS,
    ),
    credits: { enabled: false },
    legend: { enabled: false },
    xAxis: {
      type: 'datetime',
      dateTimeLabelFormats: DATETIME_LABEL_FORMATS,
      min,
      max,
      plotLines: midnightPlotLines(times),
      crosshair: timeCrosshair(false),
    },
    yAxis: {
      title: { text: 'Transfer (MW)' },
      gridLineDashStyle: 'Dash',
      plotLines: [{ value: 0, color: 'var(--color-text-faint)', width: 1, zIndex: 3 }],
    },
    tooltip: {
      shared: true,
      useHTML: true,
      formatter: function () {
        const point = byMs.get(this.x)
        if (!point) return false
        const mw = Math.round(point.north)
        const limits: [string, number | null][] = [
          ['North limit', point.northLimit],
          ['South limit', point.southLimit],
        ]
        // The earlier period's transfer at the same time, north positive as on the chart
        const p = aligned?.indexAt(point.ms)
        const before = p === undefined ? null : priorPoints[p]
        const format = columnFormat([mw, ...limits.map(([, value]) => value ?? 0), before?.north ?? 0])
        return tooltipHtml({
          title: tooltipTime(point.ms, null),
          columns: [MW_UNIT.label],
          sections: [
            {
              rows: [
                {
                  name: mw === 0 ? 'No transfer' : `Transfer ${mw > 0 ? 'north' : 'south'}`,
                  swatch: { colour },
                  idle: mw === 0,
                  cells: [format(Math.abs(mw))],
                },
                ...limits.flatMap(([name, value]): TooltipRow[] =>
                  value === null ? [] : [{ name, muted: true, cells: [format(Math.abs(value))] }],
                ),
              ],
            },
            priorSection(
              before?.ms,
              [{ name: 'Transfer (north +)', colour, before: before?.north ?? null, now: point.north }],
              format,
              null,
            ),
          ],
        })
      },
    },
    // Each with an id: the chart's updated in place, and a comparison put first
    // would otherwise shift the rest into each other's places, keeping options
    // they leave out, like a limit's step and its label
    series: [
      ...(aligned && prior
        ? [
            priorLine({
              name: `Transfer, ${prior.period.label}`,
              colour,
              data: aligned.points(priorPoints.map((point) => point.north)),
              aggregate: false,
              lineWidth: 2,
            }),
          ]
        : []),
      {
        type: 'line',
        id: 'transfer',
        name: 'Transfer',
        color: colour,
        lineWidth: 2,
        data: withGaps(points.map((point) => [point.ms, point.north])),
        marker: { enabled: false },
        animation: false,
      },
      limitSeries(points, 'north-limit', 'North limit', (point) => point.northLimit),
      limitSeries(
        points,
        'south-limit',
        'South limit',
        (point) => (point.southLimit === null ? null : -Math.abs(point.southLimit)),
        true,
      ),
    ],
  }
}

// The unit hvdcEnergyChartOptions charts the HVDC's totals in: GWh unless the
// columns stay small
export function hvdcEnergyUnit(hvdc: HvdcData): DisplayUnit {
  return energyUnit(
    chartReach(
      hvdcEnergies(hvdc).map((energy) => [energy.north, -energy.south]),
      true,
    ),
  )
}

// The MWh the HVDC sent each way in each of an aggregate view's periods (see
// HvdcData), as columns: north above zero and south below it, as it can have
// flowed both ways. An earlier period it's compared with is a dotted line each
// way. Null with no totals.
export function hvdcEnergyChartOptions(
  hvdc: HvdcData,
  period: AggregatePeriod,
  prior?: HvdcPrior,
): Highcharts.Options | null {
  const energies = hvdcEnergies(hvdc)
  if (energies.length === 0) return null
  const byMs = new Map(energies.map((energy) => [energy.ms, energy]))
  const colour = fuelCodeColour(HVDC_IMPORT_CODE)
  const unit = hvdcEnergyUnit(hvdc)

  const priorEnergies = prior ? hvdcEnergies(prior.hvdc) : []
  const aligned = prior
    ? alignPrior(
        priorEnergies.map((energy) => energy.ms),
        prior.period,
        energies.map((energy) => energy.ms),
        true,
      )
    : null
  const priorSeries =
    aligned && prior
      ? [
          priorLine({
            name: `North, ${prior.period.label}`,
            colour: 'var(--color-reference)',
            data: aligned.points(priorEnergies.map((energy) => energy.north / unit.size)),
            aggregate: true,
            lineWidth: 2,
          }),
          priorLine({
            name: `South, ${prior.period.label}`,
            colour: 'var(--color-reference)',
            data: aligned.points(priorEnergies.map((energy) => -energy.south / unit.size || 0)),
            aggregate: true,
            lineWidth: 2,
          }),
        ]
      : []

  const columns = (
    name: string,
    mwhOf: (energy: (typeof energies)[number]) => number,
  ): Highcharts.SeriesColumnOptions => ({
    type: 'column',
    name,
    color: colour,
    // Covers 1px rounding gaps between columns (see GridOverviewPanel)
    borderColor: colour,
    data: energies.map((energy) => {
      const y = mwhOf(energy) / unit.size
      return y === 0 ? { x: energy.ms, y, borderWidth: 0 } : [energy.ms, y]
    }),
    events: columnFillEvents(period),
    animation: false,
  })

  return {
    chart: {
      ...FIT_TO_CONTAINER,
      type: 'column',
      height: null,
      animation: false,
      backgroundColor: 'var(--color-surface)',
      className: 'aggregate-columns', // see index.css
    },
    title: { text: undefined },
    ...timeChartAccessibility(
      'HVDC transfer',
      'The energy the HVDC sent between the islands, north above zero and south below it' +
        priorDescription(priorSeries.length > 0 ? (prior?.period ?? null) : null),
      period,
      unit,
    ),
    credits: { enabled: false },
    legend: { enabled: false },
    xAxis: { type: 'datetime', dateTimeLabelFormats: DATETIME_LABEL_FORMATS },
    yAxis: {
      title: { text: `Transfer (${unit.label})` },
      gridLineDashStyle: 'Dash',
      plotLines: [{ value: 0, color: 'var(--color-text-faint)', width: 1, zIndex: 3 }],
    },
    plotOptions: {
      column: { borderWidth: 1, borderRadius: 0, pointPadding: 0, groupPadding: 0, stacking: 'normal' },
    },
    tooltip: {
      shared: true,
      useHTML: true,
      formatter: function () {
        const energy = byMs.get(this.x)
        if (!energy) return false
        // The earlier period's totals each way, and how they've changed
        const p = aligned?.indexAt(energy.ms)
        const before = p === undefined ? null : priorEnergies[p]
        const ways = (['north', 'south'] as const).map((way) => ({
          name: way === 'north' ? 'North' : 'South',
          colour,
          now: energy[way] / unit.size,
          before: before && before[way] / unit.size,
        }))
        const format = columnFormat(ways.flatMap((way) => [way.now, way.before ?? 0]))
        return tooltipHtml({
          title: tooltipTime(energy.ms, period),
          columns: [unit.label],
          sections: [
            {
              rows: ways.map(({ name, now }) => ({ name, swatch: { colour }, idle: now === 0, cells: [format(now)] })),
            },
            priorSection(before?.ms, ways, format, period),
          ],
        })
      },
    },
    series: [
      columns('North', (energy) => energy.north),
      columns('South', (energy) => -energy.south || 0),
      ...priorSeries,
    ], // 0, not -0
  }
}

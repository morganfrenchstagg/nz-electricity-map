import type Highcharts from 'highcharts'
import type { AggregatePeriod } from '../hooks/useAggregates'
import { tooltipTime, withGaps } from './chart'
import { shiftedMs } from './compare'
import type { PriorPeriod } from './compare'

// How an earlier period compared with a view (see utils/compare) is charted:
// dotted lines over the view's own, moved forward onto its times. They aren't
// hovered themselves; each panel's tooltip looks up their values at its time.

const DAY_MS = 24 * 60 * 60 * 1000
// The furthest a view's time can be from an earlier point and still be read
// as at it: a half-hour trading period, which the oldest dispatch data is by
const DISPATCH_TOLERANCE_MS = 30 * 60 * 1000

// An earlier period's times, moved onto a view's
export interface AlignedPrior {
  // Each earlier row's time on the view's axis, and whether it's charted:
  // within the view's span, which runs on to the end of its last day on the
  // 5-minute views, so Today's earlier day is charted to midnight
  xs: number[]
  charted: boolean[]
  // The earlier row at or just before a time on the view's axis, if it's charted
  indexAt: (x: number) => number | undefined
  // Each charted row's value, at its time on the view's axis
  points: (values: (number | null)[]) => [number, number | null][]
}

// `priorMs`, an earlier period's rows' times in order, moved forward over the
// view's, `viewMs`. `aggregate` for the 90d, 1y and 5y views' totals, whose
// periods line up exactly.
export function alignPrior(priorMs: number[], period: PriorPeriod, viewMs: number[], aggregate: boolean): AlignedPrior {
  const xs = priorMs.map((ms) => shiftedMs(ms, period.shift))
  const first = viewMs[0] ?? -Infinity
  const last = viewMs[viewMs.length - 1] ?? Infinity
  const end = aggregate ? last : (Math.floor(last / DAY_MS) + 1) * DAY_MS - 1
  const charted = xs.map((x) => x >= first && x <= end)
  const tolerance = aggregate ? 0 : DISPATCH_TOLERANCE_MS

  const indexAt = (x: number) => {
    let lo = 0
    let hi = xs.length - 1
    let found = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (xs[mid] <= x) {
        found = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    return found >= 0 && x - xs[found] <= tolerance && charted[found] ? found : undefined
  }

  const points = (values: (number | null)[]) =>
    xs.flatMap((x, i): [number, number | null][] => (charted[i] ? [[x, values[i] ?? null]] : []))

  return { xs, charted, indexAt, points }
}

interface PriorLineOptions {
  name: string
  colour: string
  data: [number, number | null][]
  // The aggregate views' totals, marked at each period as their columns are
  aggregate: boolean
  lineWidth?: number
}

// An earlier period's colour: its series' own hue, at least a step darker in
// light mode and lighter in dark, so its dotted line stands apart from that
// series' own fill as well as from the background, however light or dark the
// fill. Lightened, it's paler too, so it shows against light fills like solar's.
function priorColour(colour: string): string {
  return (
    `light-dark(oklch(from ${colour} min(l - 0.3, 0.5) c h), ` +
    `oklch(from ${colour} max(l + 0.3, 0.85) calc(c * 0.5) h))`
  )
}

// An earlier period's dotted line. A line from zero, whatever the chart's
// series stack as, and drawn over them.
export function priorLine({
  name,
  colour,
  data,
  aggregate,
  lineWidth = 1.5,
}: PriorLineOptions): Highcharts.SeriesLineOptions {
  return {
    type: 'line',
    id: `prior-${name}`,
    name,
    className: 'prior-line',
    // Unstacked outright: a chart updated in place can hand this line a
    // stacked series' place, and Highcharts keeps the options left out
    stacking: undefined,
    stack: undefined,
    color: priorColour(colour),
    dashStyle: 'ShortDot',
    lineWidth,
    data: aggregate ? data : withGaps(data),
    marker: { enabled: aggregate, radius: 2.5, symbol: 'circle' },
    enableMouseTracking: false,
    // Not faded while the view's own series are hovered, as the tooltip reads it out then
    states: { inactive: { enabled: false } },
    showInLegend: false,
    zIndex: 6,
    animation: false,
  }
}

// A dotted total over a stack, a little heavier than a fuel's own line
export function priorTotalLine(options: PriorLineOptions): Highcharts.SeriesLineOptions {
  return priorLine({ ...options, lineWidth: 2 })
}

// The change from an earlier value to the view's, e.g. "+12 MW (+5%)". Whole,
// where the values are shown whole (from 1000, see utils/format), rather than
// more precise than the values it's between.
export function changeText(now: number, before: number, format: (value: number) => string): string {
  const exact = now - before
  const diff = Math.max(Math.abs(now), Math.abs(before)) >= 1000 ? Math.round(exact) : exact
  const sign = diff === 0 ? '±' : diff < 0 ? '−' : '+'
  const pct = before !== 0 ? ` (${sign}${Math.abs(Math.round((diff / before) * 100))}%)` : ''
  return `${sign}${format(Math.abs(diff))}${pct}`
}

export interface PriorTooltipEntry {
  name: string
  colour: string
  // The earlier value, and the view's at the same time, in the chart's unit
  before: number | null
  now: number | null
}

// The earlier period's part of a tooltip: what it's compared to, then each
// entry's earlier value and how the view's has changed from it. Unnamed, like
// the view's own rows, where those are a single series left unnamed
// (`showName`) and it has just the one entry too.
export function priorTooltip(
  priorMs: number | undefined,
  entries: PriorTooltipEntry[],
  format: (value: number) => string,
  period: AggregatePeriod | null,
  showName = true,
): string {
  const rows = entries.filter((e) => e.before !== null)
  if (priorMs === undefined || rows.length === 0) return ''
  const named = showName || rows.length > 1
  const row = ({ name, colour, before, now }: PriorTooltipEntry) =>
    `<tr><td><span style="color:${priorColour(colour)}">┅</span> ${named ? name : ''}</td><td><b>${format(before!)}</b></td>` +
    `<td style="color:var(--color-text-muted);padding-left:var(--space-md)">${now !== null ? changeText(now, before!, format) : ''}</td></tr>`
  return `<table style="margin-top:var(--space-sm)"><tr><td colspan="3" class="eyebrow">Compared to ${tooltipTime(priorMs, period)}</td></tr>${rows.map(row).join('')}</table>`
}

// The end of a chart's description for screen readers, when it's compared
export function priorDescription(period: PriorPeriod | null): string {
  return period ? `, with ${period.label} as dotted lines to compare` : ''
}

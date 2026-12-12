import { todayNZ } from '../utils/time'
import { rangeLabel } from './dateLabels'

// The days a view charts that the API has no data for (see useDispatchData's
// missingDays), said rather than left blank. Not for days that failed to load,
// which say so in DateControls or the chart area.

// e.g. "today", "9 Dec 2026 and today", or "3 of these days"
export function missingDaysLabel(days: string[]): string {
  if (days.length > 2) return `${days.length} of these days`
  const today = todayNZ()
  return days.map((day) => (day === today ? 'today' : rangeLabel({ start: day, end: day }))).join(' and ')
}

// In place of the chart, when none of the view's days have data
export function MissingDaysMessage({ days, height = 240 }: { days: string[]; height?: number }) {
  return (
    <div className="missing-days-message" role="status" style={{ height }}>
      <WarningIcon />
      <span>No data available for {missingDaysLabel(days)}</span>
      <span className="missing-days-message-hint">Please check back later</span>
    </div>
  )
}

// Above the chart, when some of the view's days have data and some don't
export default function MissingDaysNotice({ days }: { days: string[] }) {
  if (days.length === 0) return null
  return (
    <div className="missing-days-notice" role="status">
      No data available for {missingDaysLabel(days)}
    </div>
  )
}

export function WarningIcon() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10.3 3.9 1.8 18.5A2 2 0 0 0 3.5 21.5h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4.5M12 17.5h.01" />
    </svg>
  )
}

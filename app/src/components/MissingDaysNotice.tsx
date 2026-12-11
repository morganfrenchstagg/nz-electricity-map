import { todayNZ } from '../utils/time'
import { rangeLabel } from './dateLabels'

// e.g. "today", "9 Dec 2026 and today", or "3 of these days"
export function missingDaysLabel(days: string[]): string {
  if (days.length > 2) return `${days.length} of these days`
  const today = todayNZ()
  return days.map((day) => (day === today ? 'today' : rangeLabel({ start: day, end: day }))).join(' and ')
}

// Above the chart, for the days a view charts that the API has no data for
// (see useDispatchData's missingDays), rather than leaving them blank. Not for
// days that failed to load, which say so in DateControls or the chart area.
export default function MissingDaysNotice({ days }: { days: string[] }) {
  if (days.length === 0) return null
  return (
    <div className="missing-days-notice" role="status">
      No data available for {missingDaysLabel(days)}
    </div>
  )
}

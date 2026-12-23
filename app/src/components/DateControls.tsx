import { isAggregateMode, MAX_RANGE_DAYS } from '../hooks/useDispatchData'
import type { DateMode } from '../hooks/useDispatchData'
import { FIRST_DAY, yesterdayNZ } from '../hooks/useAggregates'
import type { useDateRangePicker } from '../hooks/useDateRangePicker'
import type { ToolbarLayout } from '../hooks/useToolbarLayout'
import type { Compare } from '../utils/compare'
import { AggregationToggle, PeriodToggle } from './ToggleGroup'
import { DateRangePicker } from './LazyDatePickers'
import CompareMenu from './CompareMenu'

interface Props {
  dateMode: DateMode
  picker: ReturnType<typeof useDateRangePicker>
  // The earlier period the view is compared with (see CompareMenu)
  compare: Compare | null
  onCompareChange: (compare: Compare | null) => void
  layout: ToolbarLayout
  lastUpdated: string | null
  loading: boolean
  error: string | null
  // The earlier period compared with failed to load
  priorError?: boolean
  // Nothing to chart, so the chart area shows the error instead
  empty: boolean
  // All charts the national totals from 1974, by quarter or year (see useNationalGeneration)
  national?: boolean
}

// Names the controls the toolbar has for a view, for useToolbarLayout
export function dateControlsKey(dateMode: DateMode, compare: Compare | null): string {
  return `${dateMode.kind} ${isAggregateMode(dateMode) ? dateMode.aggregation : ''} ${compare ?? ''}`
}

// The period toggle with its date range picker's calendar button (and the 90d,
// 1y, 5y and All views' totals toggle), the compare menu and data status in
// every panel's toolbar. GeneratorPanel's Offers view has its own.
export default function DateControls({
  dateMode,
  picker,
  compare,
  onCompareChange,
  layout,
  lastUpdated,
  loading,
  error,
  priorError = false,
  empty,
  national = false,
}: Props) {
  const {
    pickerRange,
    pickerOpen,
    setPickerOpen,
    customDates,
    showDateInputs,
    rangeError,
    handleRangeChange,
    handlePeriodClick,
    handleAggregationClick,
    handleCustomClick,
  } = picker
  const compact = layout.compactDates

  const rangePicker = (
    <DateRangePicker
      value={pickerRange}
      onChange={handleRangeChange}
      min={FIRST_DAY}
      max={yesterdayNZ()}
      maxDays={MAX_RANGE_DAYS}
      error={rangeError}
      // The compact dropdown already says Custom dates
      isActive={customDates && !compact}
      isOpen={pickerOpen}
      onOpenChange={setPickerOpen}
    />
  )

  return (
    <>
      <PeriodToggle
        dateMode={dateMode}
        onSelect={handlePeriodClick}
        compact={compact}
        short={layout.shortLabels}
        customDates={customDates}
        onCustom={handleCustomClick}
        calendar={rangePicker}
        national={national}
      />
      {compact && showDateInputs && (
        <div data-transient className="toggle-group">
          {rangePicker}
        </div>
      )}
      {isAggregateMode(dateMode) && !customDates && (
        <AggregationToggle
          dateMode={dateMode}
          onSelect={handleAggregationClick}
          compact={compact}
          national={national}
        />
      )}
      <CompareMenu
        dateMode={dateMode}
        compare={compare}
        onCompareChange={onCompareChange}
        iconOnly={layout.compactCompare}
      />
      {compact ? (
        // No room to spare for text that comes and goes, so a bar along the toolbar's edge
        loading && <div role="progressbar" aria-label="Loading" className="toolbar-progress" />
      ) : (
        <div className="toolbar-status">
          {loading ? (
            <span className="status-text">Loading…</span>
          ) : (
            // Once gone it stays gone, rather than coming back in the room a dropdown frees
            lastUpdated &&
            !layout.compactLead && (
              <div className="toolbar-last-updated">
                <div className="divider" />
                <span className="status-text">{lastUpdated}</span>
              </div>
            )
          )}
        </div>
      )}
      {error && !empty && (
        <span data-transient className="status-text is-error">
          Failed to load data
        </span>
      )}
      {priorError && !error && (
        <span data-transient className="status-text is-error">
          Couldn't load the comparison
        </span>
      )}
    </>
  )
}

import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Button, Menu, MenuItem, MenuTrigger, Popover } from 'react-aria-components'
import type { AggregateMode, AllAggregation, DateMode, FiveYearAggregation } from '../hooks/useDispatchData'
import { NATIONAL_FIRST_YEAR } from '../hooks/useAggregates'
import type { NationalAggregation } from '../hooks/useAggregates'

interface ToggleOption {
  key: string
  label: string
  // Label in the compact dropdown, where the neighbouring options aren't there to give it context
  menuLabel?: string
  // Label on the compact dropdown's button when it's short, if not `label`
  shortLabel?: string
  title?: string
  active: boolean
  onClick: () => void
}

interface ToggleGroupProps {
  options: ToggleOption[]
  // Render as a dropdown, for toolbars too narrow for the buttons, or always (the island's)
  compact?: boolean
  // The dropdown's button has the option's label rather than its menuLabel, for toolbars narrower still
  short?: boolean
  // Also how useCompactWhenOverflowing finds it to keep its focus between layouts
  ariaLabel: string
  // A last button of the caller's own, e.g. PeriodToggle's calendar. The dropdown leaves it out.
  trail?: ReactNode
}

// Segmented button group, e.g. Generation / Offers.
export function ToggleGroup({ options, compact = false, short = false, ariaLabel, trail }: ToggleGroupProps) {
  // A single button stays a button: a one-option dropdown has nothing to choose from
  if (compact && options.length > 1) return <ToggleDropdown options={options} short={short} ariaLabel={ariaLabel} />

  return (
    <div role="group" aria-label={ariaLabel} data-control={ariaLabel} className="toggle-group">
      {options.map((o) => (
        <button key={o.key} onClick={o.onClick} title={o.title} aria-pressed={o.active}>
          {o.label}
        </button>
      ))}
      {trail}
    </div>
  )
}

// ToggleGroup's compact form: a button like CompareMenu's, opening a menu of the options
function ToggleDropdown({ options, short, ariaLabel }: Pick<ToggleGroupProps, 'options' | 'short' | 'ariaLabel'>) {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const active = options.find((o) => o.active)
  const activeLabel = active?.menuLabel ?? active?.label ?? ''

  function select(option: ToggleOption) {
    // Closed, with focus back on the button, before the choice is made: that can
    // swap the toolbar's layout, which only moves focus on from a control that
    // has it (see useCompactWhenOverflowing), or open the date picker
    flushSync(() => setOpen(false))
    buttonRef.current?.focus()
    option.onClick()
  }

  return (
    <MenuTrigger isOpen={open} onOpenChange={setOpen}>
      <Button
        ref={buttonRef}
        aria-label={`${ariaLabel}: ${activeLabel}`}
        data-control={ariaLabel}
        className="dropdown-button"
      >
        {short ? (active?.shortLabel ?? active?.label) : activeLabel}
        <span aria-hidden="true" className="dropdown-chevron">
          ▾
        </span>
      </Button>
      <Popover placement="bottom start" offset={4} className="popover">
        <Menu
          aria-label={ariaLabel}
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={active ? [active.key] : []}
          className="dropdown-options"
        >
          {options.map((o) => (
            <MenuItem key={o.key} id={o.key} onAction={() => select(o)} className="menu-item">
              {o.menuLabel ?? o.label}
            </MenuItem>
          ))}
        </Menu>
      </Popover>
    </MenuTrigger>
  )
}

export type Period = 'today' | 'recent' | 'last90' | 'lastYear' | '5y' | 'all'

const PERIODS: { kind: Period; label: string; menuLabel?: string; title?: string }[] = [
  { kind: 'today', label: 'Today' },
  { kind: 'recent', label: '7d', menuLabel: '7 days', title: 'Last 7 days' },
  { kind: 'last90', label: '90d', menuLabel: '90 days', title: 'Last 13 weeks' },
  { kind: 'lastYear', label: '1y', menuLabel: '1 year', title: 'Last 52 weeks' },
  { kind: '5y', label: '5y', menuLabel: '5 years', title: 'Last 60 months' },
  { kind: 'all', label: 'All', menuLabel: 'All time', title: 'Everything since data begins in August 1997' },
]

interface PeriodToggleProps {
  dateMode: DateMode
  onSelect: (period: Period) => void
  compact?: boolean
  short?: boolean
  // A date or range is picked, or being picked, with the date range picker
  customDates: boolean
  // The compact toolbar hides the calendar button, so its dropdown has an option to show it
  onCustom: () => void
  // DateRangePicker's button, after All
  calendar: ReactNode
  // All charts the national totals from 1974 (see useNationalGeneration)
  national?: boolean
}

// The Today | 7d | 90d | 1y | 5y | All toggle shared by the node panels and GridOverviewPanel.
export function PeriodToggle({
  dateMode,
  onSelect,
  compact = false,
  short = false,
  customDates,
  onCustom,
  calendar,
  national = false,
}: PeriodToggleProps) {
  const options: ToggleOption[] = PERIODS.map((p) => ({
    key: p.kind,
    label: p.label,
    menuLabel: p.menuLabel,
    title: national && p.kind === 'all' ? `Everything since ${NATIONAL_FIRST_YEAR}` : p.title,
    active: !customDates && dateMode.kind === p.kind,
    onClick: () => onSelect(p.kind),
  }))
  if (compact) {
    options.push({
      key: 'custom',
      label: 'Custom dates',
      shortLabel: 'Custom',
      active: customDates,
      onClick: onCustom,
    })
  }
  return <ToggleGroup compact={compact} short={short} ariaLabel="Period" options={options} trail={calendar} />
}

interface Aggregation<A extends string> {
  kind: A
  label: string
  title: string
}

const WEEKLY: Aggregation<'weekly'> = { kind: 'weekly', label: 'Weekly', title: 'Every Monday-to-Sunday week' }

// Each view's choice of totals, finest first. Each view starts on its default
// (see periodMode).
const DAILY_WEEKLY: Aggregation<'daily' | 'weekly'>[] = [{ kind: 'daily', label: 'Daily', title: 'Every day' }, WEEKLY]

const FIVE_YEAR_AGGREGATIONS: Aggregation<FiveYearAggregation>[] = [
  WEEKLY,
  { kind: 'monthly', label: 'Monthly', title: 'Every month' },
]

const ALL_AGGREGATIONS: Aggregation<AllAggregation>[] = [
  { kind: 'monthly', label: 'Monthly', title: 'Every month since August 1997' },
  { kind: 'quarterly', label: 'Quarterly', title: 'Every calendar quarter since October 1997' },
  { kind: 'annual', label: 'Yearly', title: 'Every year since 1998' },
]

const NATIONAL_ALL_AGGREGATIONS: Aggregation<NationalAggregation>[] = [
  { kind: 'quarterly', label: 'Quarterly', title: `Every calendar quarter since ${NATIONAL_FIRST_YEAR}` },
  { kind: 'annual', label: 'Yearly', title: `Every year since ${NATIONAL_FIRST_YEAR}` },
]

// A view's choice of totals as toggle options
function aggregationOptions<A extends string>(
  aggregations: Aggregation<A>[],
  aggregation: A,
  onSelect: (aggregation: A) => void,
): ToggleOption[] {
  return aggregations.map((a) => ({
    key: a.kind,
    label: a.label,
    title: a.title,
    active: aggregation === a.kind,
    onClick: () => onSelect(a.kind),
  }))
}

function viewAggregationOptions(
  dateMode: AggregateMode,
  onSelect: (dateMode: AggregateMode) => void,
  national: boolean,
): ToggleOption[] {
  switch (dateMode.kind) {
    case 'last90':
      return aggregationOptions(DAILY_WEEKLY, dateMode.aggregation, (aggregation) =>
        onSelect({ kind: 'last90', aggregation }),
      )
    case 'lastYear':
      return aggregationOptions(DAILY_WEEKLY, dateMode.aggregation, (aggregation) =>
        onSelect({ kind: 'lastYear', aggregation }),
      )
    case '5y':
      return aggregationOptions(FIVE_YEAR_AGGREGATIONS, dateMode.aggregation, (aggregation) =>
        onSelect({ kind: '5y', aggregation }),
      )
    case 'all':
      return aggregationOptions<AllAggregation>(
        national ? NATIONAL_ALL_AGGREGATIONS : ALL_AGGREGATIONS,
        dateMode.aggregation,
        (aggregation) => onSelect({ kind: 'all', aggregation }),
      )
  }
}

interface AggregationToggleProps {
  dateMode: AggregateMode
  onSelect: (dateMode: AggregateMode) => void
  compact?: boolean
  // All charts the national totals, which have no Monthly (see useNationalGeneration)
  national?: boolean
}

// The toggle beside PeriodToggle for the totals of the view picked: 90d's and
// 1y's Daily | Weekly, 5y's Weekly | Monthly or All's Monthly | Quarterly | Yearly
// (Quarterly | Yearly for the national totals)
export function AggregationToggle({ dateMode, onSelect, compact = false, national = false }: AggregationToggleProps) {
  return (
    <ToggleGroup compact={compact} ariaLabel="Totals" options={viewAggregationOptions(dateMode, onSelect, national)} />
  )
}

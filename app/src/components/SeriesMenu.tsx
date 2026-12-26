import type { ReactNode } from 'react'
import { Button, DialogTrigger } from 'react-aria-components'
import { OptionsPopover } from './FilterDropdown'

export interface SeriesMenuOption {
  id: string
  label: string
  colour: string
  // Indented under this one, which is for all of them
  parts?: Omit<SeriesMenuOption, 'parts'>[]
}

export interface SeriesMenuProps {
  // What its options are, e.g. "Fuels"
  name: string
  // Each charted series
  options: SeriesMenuOption[]
  // Those shown, other than the ones with parts, which follow theirs
  shown: Set<string>
  onChange: (shown: Set<string>) => void
  // Shift-click: shows these alone, one or all of an option's parts
  onIsolate: (ids: string[]) => void
  // Not everything shown by default is, or something else is too
  filtered: boolean
  // Whether everything's hidden, so there's only selecting it all again
  cleared: boolean
  // Left out where there's a series that always shows
  onClear?: () => void
  // Just its icon, in a toolbar too narrow for its label (see useToolbarLayout)
  iconOnly?: boolean
  // For the buttons that don't fit in their row: what its button says, which
  // looks like theirs, and its name (see SeriesButtonRow)
  more?: { label: ReactNode; name: string }
  // Beside Clear, under the options
  footer?: ReactNode
}

// A chart's series buttons as one dropdown, for the toolbar of a panel too
// narrow for a row of them, or for those that don't fit in the row. Picking one
// leaves it open, so the chart can be seen changing behind it.
export default function SeriesMenu({
  name,
  options,
  shown,
  onChange,
  onIsolate,
  filtered,
  cleared,
  onClear,
  iconOnly = false,
  more,
  footer,
}: SeriesMenuProps) {
  // Each option, then its parts, with the series it shows or hides. One with
  // parts is ticked while they all are, so picking it shows them all, or hides
  // them once they are.
  const rows = options.flatMap(({ parts = [], ...option }) => {
    const row = (o: typeof option, ids: string[], partOf?: string) => {
      const count = ids.filter((id) => shown.has(id)).length
      return { ...o, ids, partOf, picked: count === ids.length, mixed: count > 0 && count < ids.length }
    }
    const ids = parts.length > 0 ? parts.map(({ id }) => id) : [option.id]
    return [row(option, ids), ...parts.map((part) => row(part, [part.id], option.label))]
  })
  const seriesIds = [...new Set(rows.flatMap(({ ids }) => ids))]

  function pick(ids: Set<string>) {
    const next = new Set(shown)
    for (const row of rows) {
      if (ids.has(row.id) === row.picked) continue
      for (const id of row.ids) {
        if (row.picked) next.delete(id)
        else next.add(id)
      }
    }
    onChange(next)
  }

  const shownCount = seriesIds.filter((id) => shown.has(id)).length
  const buttonClass = more ? 'series-button series-button--neutral hit-area' : 'dropdown-button'
  return (
    <DialogTrigger>
      <Button
        isDisabled={options.length === 0}
        aria-label={`${more?.name ?? name}${filtered ? `: ${shownCount} of ${seriesIds.length} shown` : ''}`}
        className={filtered ? `${buttonClass} is-active` : buttonClass}
      >
        {iconOnly ? <FunnelIcon /> : (more?.label ?? name)}
        <span aria-hidden="true" className="dropdown-chevron">
          ▾
        </span>
      </Button>
      <OptionsPopover
        name={name}
        options={rows.map(({ id, label, colour, mixed, partOf }) => ({
          id,
          label,
          swatch: { background: colour },
          mixed,
          partOf,
        }))}
        active={new Set(rows.filter(({ picked }) => picked).map(({ id }) => id))}
        onChange={pick}
        onIsolate={(id) => {
          const row = rows.find((r) => r.id === id)
          if (row) onIsolate(row.ids)
        }}
        placement="bottom start"
        footer={
          (footer || onClear) && (
            <div className="series-menu-footer">
              {footer}
              {onClear && (
                <button onClick={onClear} className="button-secondary hit-area">
                  {cleared ? 'Select all' : 'Clear'}
                </button>
              )}
            </div>
          )
        }
      />
    </DialogTrigger>
  )
}

function FunnelIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2 2.5h12L9.5 8v5.5l-3-1.5V8z" />
    </svg>
  )
}

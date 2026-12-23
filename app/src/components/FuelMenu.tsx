import type { ReactNode } from 'react'
import { Button, DialogTrigger } from 'react-aria-components'
import { OptionsPopover } from './FilterDropdown'

interface Props {
  // Each charted series, with its colour
  options: { id: string; label: string; colour: string }[]
  shown: Set<string>
  onChange: (shown: Set<string>) => void
  // Shift-click: shows this one alone
  onIsolate: (id: string) => void
  // Not everything shown by default is, or something else is too
  filtered: boolean
  // Whether every fuel's hidden, so there's only selecting them all again
  cleared: boolean
  onClear: () => void
  // Just its icon, in a toolbar too narrow for its label (see useToolbarLayout)
  iconOnly: boolean
  // Beside Clear, under the options
  footer?: ReactNode
}

// GridOverviewPanel's fuel buttons as one dropdown, for the toolbar of a panel
// too narrow for a row of them. Picking a fuel leaves it open, so the chart can
// be seen changing behind it.
export default function FuelMenu({
  options,
  shown,
  onChange,
  onIsolate,
  filtered,
  cleared,
  onClear,
  iconOnly,
  footer,
}: Props) {
  return (
    <DialogTrigger>
      <Button
        isDisabled={options.length === 0}
        aria-label={filtered ? `Fuels: ${shown.size} of ${options.length} shown` : 'Fuels'}
        className={filtered ? 'dropdown-button is-active' : 'dropdown-button'}
      >
        {iconOnly ? <FunnelIcon /> : 'Fuels'}
        <span aria-hidden="true" className="dropdown-chevron">
          ▾
        </span>
      </Button>
      <OptionsPopover
        name="Fuels"
        options={options.map(({ id, label, colour }) => ({ id, label, swatch: { background: colour } }))}
        active={shown}
        onChange={onChange}
        onIsolate={onIsolate}
        placement="bottom start"
        footer={
          <div className="fuel-menu-footer">
            {footer}
            <button onClick={onClear} className="button-secondary hit-area">
              {cleared ? 'Select all' : 'Clear'}
            </button>
          </div>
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

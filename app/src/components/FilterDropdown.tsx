import { useRef } from 'react'
import { Button, Dialog, DialogTrigger, ListBox, ListBoxItem, Popover } from 'react-aria-components'

interface Props {
  // What it filters by, e.g. "Fuel"
  name: string
  // Shown while nothing is picked
  label?: string
  // Shown while several are picked
  countLabel?: (count: number) => string
  options: string[]
  active: Set<string>
  onChange: (active: Set<string>) => void
  // Each option's swatch, when it has one
  swatch?: (option: string) => React.CSSProperties | undefined
  // The popover's edge to line up with the button's
  align?: 'start' | 'end'
}

// A filter button that opens a popover of options to pick any number of, with a
// button beside it to clear them once some are
export default function FilterDropdown({
  name,
  label = name,
  countLabel = (n) => `${name}: ${n}`,
  options,
  active,
  onChange,
  swatch,
  align = 'start',
}: Props) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const isActive = active.size > 0
  const summary = active.size === 0 ? label : active.size === 1 ? [...active][0] : countLabel(active.size)

  return (
    // Stretches to the height of whatever shares its row, e.g. a search input
    <div className={isActive ? 'filter is-active' : 'filter'}>
      <DialogTrigger>
        <Button ref={buttonRef} className="filter-button" aria-label={isActive ? `${name}: ${summary}` : undefined}>
          {summary}
          <span aria-hidden="true" className="filter-chevron">
            ▾
          </span>
        </Button>
        <Popover placement={`bottom ${align}`} offset={4} className="popover">
          <Dialog aria-label={name} className="filter-dialog">
            <ListBox
              aria-label={name}
              autoFocus
              selectionMode="multiple"
              selectedKeys={active}
              onSelectionChange={(keys) => onChange(new Set(keys === 'all' ? options : [...keys].map(String)))}
              // Escape closes the popover, rather than clearing the filter
              escapeKeyBehavior="none"
              className="filter-options"
            >
              {options.map((opt) => {
                const swatchStyle = swatch?.(opt)
                return (
                  <ListBoxItem key={opt} id={opt} textValue={opt} className="menu-item">
                    {swatchStyle && (
                      <span style={{ width: 10, height: 10, borderRadius: 3, flexShrink: 0, ...swatchStyle }} />
                    )}
                    <span style={{ flex: 1 }}>{opt}</span>
                    <span aria-hidden="true" className="filter-tick">
                      ✓
                    </span>
                  </ListBoxItem>
                )
              })}
            </ListBox>
          </Dialog>
        </Popover>
      </DialogTrigger>
      {isActive && (
        <button
          onClick={() => {
            onChange(new Set())
            // This button goes with the filter, so focus would be lost
            buttonRef.current?.focus()
          }}
          className="filter-clear"
          aria-label={`Clear ${name.toLowerCase()} filter`}
        >
          ✕
        </button>
      )}
    </div>
  )
}

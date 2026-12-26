import { useRef } from 'react'
import type { ReactNode } from 'react'
import { Button, Dialog, DialogTrigger, ListBox, ListBoxItem, Popover } from 'react-aria-components'
import type { PopoverProps } from 'react-aria-components'

interface OptionsPopoverProps extends Pick<PopoverProps, 'placement' | 'triggerRef'> {
  // What its options are of
  name: string
  // Each with its swatch, when it has one. One that's part of another (named by
  // `partOf`) is indented under it, and that one's mixed while only some of its parts are picked.
  options: { id: string; label: string; swatch?: React.CSSProperties; partOf?: string; mixed?: boolean }[]
  active: Set<string>
  onChange: (active: Set<string>) => void
  // Shift-click, or Shift and Enter or Space, on an option
  onIsolate?: (id: string) => void
  // Shows what's picked, without letting it be changed
  disabled?: boolean
  // Under the options
  footer?: ReactNode
}

// Handlers for onIsolate, around the list. They come before its own, which would
// pick every option from the last one picked to this one.
function isolateHandlers(onIsolate: (id: string) => void) {
  const isolate = (e: React.MouseEvent | React.KeyboardEvent) => {
    const id = (e.target as Element).closest<HTMLElement>('[data-option]')?.dataset.option
    if (id === undefined) return
    e.preventDefault()
    e.stopPropagation()
    onIsolate(id)
  }
  return {
    onPointerDownCapture: (e: React.PointerEvent) => {
      if (e.shiftKey) e.stopPropagation()
    },
    // Stops shift-click extending the page's text selection
    onMouseDownCapture: (e: React.MouseEvent) => {
      if (e.shiftKey) e.preventDefault()
    },
    onClickCapture: (e: React.MouseEvent) => {
      if (e.shiftKey) isolate(e)
    },
    onKeyDownCapture: (e: React.KeyboardEvent) => {
      if (e.shiftKey && (e.key === 'Enter' || e.key === ' ')) isolate(e)
    },
  }
}

// The popover of options to pick any number of, for a button in the same DialogTrigger
export function OptionsPopover({
  name,
  options,
  active,
  onChange,
  onIsolate,
  disabled = false,
  footer,
  ...popover
}: OptionsPopoverProps) {
  return (
    <Popover offset={4} className="popover" {...popover}>
      <Dialog aria-label={name} className="filter-dialog">
        <div {...(onIsolate && !disabled && isolateHandlers(onIsolate))}>
          <ListBox
            aria-label={name}
            autoFocus
            selectionMode="multiple"
            selectedKeys={active}
            disabledKeys={disabled ? options.map((o) => o.id) : []}
            onSelectionChange={(keys) =>
              onChange(new Set(keys === 'all' ? options.map((o) => o.id) : [...keys].map(String)))
            }
            // Escape closes the popover, rather than clearing what's picked
            escapeKeyBehavior="none"
            className="filter-options"
          >
            {options.map(({ id, label, swatch, partOf, mixed }) => (
              <ListBoxItem
                key={id}
                id={id}
                textValue={label}
                aria-label={partOf ? `${partOf}: ${label}` : mixed ? `${label}, partly shown` : label}
                className={partOf ? 'menu-item menu-item--part' : 'menu-item'}
                data-option={id}
                data-mixed={mixed || undefined}
              >
                {swatch && <span style={{ width: 10, height: 10, borderRadius: 3, flexShrink: 0, ...swatch }} />}
                <span style={{ flex: 1 }}>{label}</span>
                <span aria-hidden="true" className="filter-tick">
                  {mixed ? '–' : '✓'}
                </span>
              </ListBoxItem>
            ))}
          </ListBox>
        </div>
        {footer && <div className="filter-footer">{footer}</div>}
      </Dialog>
    </Popover>
  )
}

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
        <OptionsPopover
          name={name}
          options={options.map((opt) => ({ id: opt, label: opt, swatch: swatch?.(opt) }))}
          active={active}
          onChange={onChange}
          placement={`bottom ${align}`}
        />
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

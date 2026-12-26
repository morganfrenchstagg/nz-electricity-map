import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { Button, DialogTrigger } from 'react-aria-components'
import type { ToolbarLayout } from '../hooks/useToolbarLayout'
import { OptionsPopover } from './FilterDropdown'
import type { PanelProps } from './Panel'
import SeriesMenu from './SeriesMenu'
import type { SeriesMenuProps } from './SeriesMenu'

const GAP = 6

// Whether it's in SeriesButtonRow's hidden copy, for measuring
const MeasuringContext = createContext(false)

interface SeriesButtonProps {
  colour: string
  // Mixed when it's several series' button and only some are showing
  active: boolean | 'mixed'
  onClick: () => void
  // Shift-click: shows this series alone
  onIsolate?: () => void
  children: ReactNode
}

// A series toggle button: its colour's dot is filled when it's showing. The label
// is in the text's colour, as many of the series' (e.g. solar's yellow) are too
// light to read, or to read text on.
export function SeriesButton({ colour, active, onClick, onIsolate, children }: SeriesButtonProps) {
  return (
    <button
      className="series-button hit-area"
      aria-pressed={active}
      // Stops shift-click extending the page's text selection
      onMouseDown={(e) => {
        if (e.shiftKey && onIsolate) e.preventDefault()
      }}
      onClick={(e) => (e.shiftKey && onIsolate ? onIsolate() : onClick())}
      style={{ '--series-colour': colour } as React.CSSProperties}
    >
      {children}
    </button>
  )
}

interface SeriesGroupButtonProps {
  // What its two series are both, e.g. "Solar"
  label: string
  // While they're both showing, or neither is
  colour: string
  // The two series. `label` is what the menu calls it, and `shortLabel` what
  // follows the group's label while it's the only one showing.
  parts: { id: string; label: string; shortLabel: string; colour: string }[]
  shown: Set<string>
  // Picked from the menu
  onChange: (shown: Set<string>) => void
  onClick: () => void
  // Shift-click: shows these alone, both from the toggle or one from the menu
  onIsolate: (ids: string[]) => void
  // Whether the menu can't pick either, e.g. while they're charted as one
  menuDisabled?: boolean
  // Under the two in the menu
  menuFooter?: ReactNode
}

// One toggle button for two series, joined to a button that opens a menu to
// pick either. Its dot has a half for each, filled while it's showing.
export function SeriesGroupButton({
  label,
  colour,
  parts,
  shown,
  onChange,
  onClick,
  onIsolate,
  menuDisabled,
  menuFooter,
}: SeriesGroupButtonProps) {
  const groupRef = useRef<HTMLDivElement>(null)
  const measuring = useContext(MeasuringContext)
  const shownParts = parts.filter((part) => shown.has(part.id))
  const only = shownParts.length === 1 ? shownParts[0] : null
  const groupColour = only?.colour ?? colour
  return (
    <div ref={groupRef} className="series-group">
      <SeriesButton
        colour={groupColour}
        active={only ? 'mixed' : shownParts.length > 0}
        onClick={onClick}
        onIsolate={() => onIsolate(parts.map((part) => part.id))}
      >
        <svg width="11" height="11" viewBox="0 0 12 12" strokeWidth="1.3" aria-hidden="true">
          {parts.map((part, i) => (
            <path
              key={part.id}
              d={i === 0 ? 'M5.4 1.2A4.9 4.9 0 0 0 5.4 10.8Z' : 'M6.6 1.2A4.9 4.9 0 0 1 6.6 10.8Z'}
              stroke={part.colour}
              fill={shown.has(part.id) ? part.colour : 'none'}
            />
          ))}
        </svg>
        {/* Measured without which one's showing, which is cut short where there's no room for it. So
            picking one of them from its menu never puts it, and the menu, or any other button behind
            "+N". */}
        {only && !measuring ? (
          <span className="series-group-label" title={`${label}: ${only.shortLabel}`}>
            <span>{label}</span>
            <span>: {only.shortLabel}</span>
          </span>
        ) : (
          label
        )}
      </SeriesButton>
      <DialogTrigger>
        <Button
          aria-label={`Filter ${label}`}
          className={`series-button series-group-menu hit-area${shownParts.length > 0 ? ' is-active' : ''}`}
          style={{ '--series-colour': groupColour } as React.CSSProperties}
        >
          <span aria-hidden="true" className="filter-chevron">
            ▾
          </span>
        </Button>
        <OptionsPopover
          name={label}
          options={parts.map((part) => ({ id: part.id, label: part.label, swatch: { background: part.colour } }))}
          active={new Set(shownParts.map((part) => part.id))}
          onChange={onChange}
          onIsolate={(id) => onIsolate([id])}
          disabled={menuDisabled}
          footer={menuFooter}
          placement="bottom start"
          triggerRef={groupRef}
        />
      </DialogTrigger>
    </div>
  )
}

// Narrowest panel with a row of series buttons. On phones, and panels as
// narrow, few of them would fit, so they're a SeriesMenu instead.
const MENU_BELOW_PX = 480

// `leadWidth` is for a row whose fixed buttons need more than that
export function hasSeriesMenu(
  { isMobile = false, expanded, panelWidth }: Pick<PanelProps, 'isMobile' | 'expanded' | 'panelWidth'>,
  leadWidth = 0,
) {
  // On mobile the panel's always expanded, and its width the window's
  return (isMobile || !expanded) && panelWidth < MENU_BELOW_PX + leadWidth / 2
}

// Room kept for the buttons before the toolbar gives anything up for them: about
// this much for each, for a couple of them and the menu's
const ITEM_PX = 100
const ROOMY_PX = 260
// And after that, just the menu's
const TIGHT_PX = 95

// A button, or a few joined into one, with its key
export interface SeriesItem {
  button: ReactElement
  // Its dot on the menu's button, split between its series
  dot: { colour: string; shown: boolean }[]
}

interface Props {
  // Always shown, at the start of the row, and about how wide they are, gaps included
  lead?: ReactElement[]
  leadWidth?: number
  // As many as fit after the lead, the rest behind the menu
  items: SeriesItem[]
  // What the items are, e.g. "fuels", to count them by once none fit
  noun: string
  // For all of the items, not just those behind it
  menu: Omit<SeriesMenuProps, 'iconOnly' | 'more'>
  layout: ToolbarLayout
}

// A row of series buttons filling a panel's toolbar, between the dates and the
// chart's buttons. Whatever doesn't fit goes behind a "+N" button, with a dot
// for each, which opens a menu of them all, Clear included. With room for only
// one they all do, unless it's the only one showing, which always has a place.
export default function SeriesButtonRow({ lead = [], leadWidth = 0, items, noun, menu, layout }: Props) {
  const rowRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const [fitCount, setFitCount] = useState(items.length)
  // Whether there's room for the menu's dots when it's the only one
  const [dotsFit, setDotsFit] = useState(true)
  const active = items.filter(({ dot }) => dot.some(({ shown }) => shown))
  const keepIndex = active.length === 1 ? items.indexOf(active[0]) : -1
  // Those shown, of the items or their widths, with room for `count`
  const firstOf = <T,>(all: T[], count: number): T[] =>
    count > 0 && keepIndex >= count ? [...all.slice(0, count - 1), all[keepIndex]] : all.slice(0, count)

  // Fits items against the hidden copy's natural widths, leaving room for the
  // menu's button when some don't fit. Re-run after every render (labels change
  // width, e.g. Hide/Show generators) and whenever the row resizes.
  const updateFitRef = useRef(() => {})
  useLayoutEffect(() => {
    updateFitRef.current = () => {
      const row = rowRef.current
      const measure = measureRef.current
      if (!row || !measure) return
      const widths = [...measure.children].map((el) => el.getBoundingClientRect().width)
      const leadWidths = widths.splice(0, lead.length)
      const itemWidths = widths.splice(0, items.length)
      const [clearWidth, ...moreWidths] = widths
      const lineWidth = (ws: number[]) => ws.reduce((sum, w) => sum + w, 0) + GAP * Math.max(0, ws.length - 1)
      const available = row.getBoundingClientRect().width
      let count = items.length
      while (
        count > 0 &&
        lineWidth([
          ...leadWidths,
          ...firstOf(itemWidths, count),
          count < items.length ? moreWidths[items.length - count] : clearWidth,
        ]) > available
      )
        count--
      // One on its own says little about the rest, so it joins them, unless it's the one to keep
      const fitting = count === 1 && items.length > 1 && keepIndex === -1 ? 0 : count
      setFitCount(fitting)
      setDotsFit(fitting > 0 || lineWidth([...leadWidths, moreWidths[items.length]]) <= available)
    }
    updateFitRef.current()
  })
  useEffect(() => {
    const observer = new ResizeObserver(() => updateFitRef.current())
    if (rowRef.current) observer.observe(rowRef.current)
    return () => observer.disconnect()
  }, [])

  const shownItems = firstOf(items, fitCount)
  const hidden = items.filter((item) => !shownItems.includes(item))
  const clear = menu.onClear && (
    <button onClick={menu.onClear} className="button-ghost hit-area">
      {menu.cleared ? 'Select all' : 'Clear'}
    </button>
  )
  // The menu's button, with so many behind it
  const moreLabel = (count: number, dots: SeriesItem[]) => (
    <>
      {count === items.length ? `${count} ${noun}` : `+${count}`}
      {dots.length > 0 && <SeriesDots items={dots} />}
    </>
  )
  return (
    <>
      <div className="divider" />
      <div
        ref={rowRef}
        className="series-row"
        style={{
          gap: GAP,
          minWidth: leadWidth + (layout.compactLead ? TIGHT_PX : Math.min(ROOMY_PX, items.length * ITEM_PX)),
        }}
      >
        {lead}
        {shownItems.map(({ button }) => button)}
        {hidden.length > 0 ? (
          <SeriesMenu
            {...menu}
            more={{
              label: moreLabel(hidden.length, dotsFit ? hidden : []),
              name: hidden.length === items.length ? `${items.length} ${noun}` : `+${hidden.length} more`,
            }}
          />
        ) : (
          clear
        )}
        {/* Zero-size, clipped copy of every button at its natural width, for measuring */}
        <div
          aria-hidden
          style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden', visibility: 'hidden' }}
        >
          <div ref={measureRef} style={{ display: 'flex', alignItems: 'center', width: 'max-content' }}>
            <MeasuringContext.Provider value={true}>
              {lead}
              {items.map(({ button }) => button)}
              {clear ?? <span />}
            </MeasuringContext.Provider>
            {/* The menu's button with each number of items there could be behind it. With none, it's just its text. */}
            {Array.from({ length: items.length + 1 }, (_, n) => (
              <button key={n} className="series-button series-button--neutral">
                {moreLabel(n || items.length, items.slice(0, n))}
                <span className="dropdown-chevron">▾</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}

// A dot for each button behind the menu, with a half for each of a pair's
// series, faded while they're hidden
function SeriesDots({ items }: { items: SeriesItem[] }) {
  return (
    <span aria-hidden="true" className="series-dots">
      {items.map(({ button, dot }) => {
        const [first, last = first] = dot.map(({ colour, shown }) =>
          shown ? colour : `color-mix(in srgb, ${colour} 20%, var(--color-surface))`,
        )
        return <span key={button.key} style={{ background: `linear-gradient(90deg, ${first} 50%, ${last} 50%)` }} />
      })}
    </span>
  )
}

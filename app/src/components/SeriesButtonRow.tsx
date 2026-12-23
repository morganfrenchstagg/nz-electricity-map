import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { Button, DialogTrigger } from 'react-aria-components'
import { OptionsPopover } from './FilterDropdown'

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
            "+N more". */}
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
          aria-label={`Filter ${label.toLowerCase()}`}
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

const NEUTRAL_CLASS = 'series-button series-button--neutral hit-area'

// Deselects every series in a row, or selects them all again once cleared
export function ClearButton({ cleared, onClick }: { cleared: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`${NEUTRAL_CLASS} series-clear`}
      aria-label={cleared ? undefined : 'Clear'}
      title={cleared ? undefined : 'Clear'}
    >
      {cleared ? 'Select all' : <CrossIcon />}
    </button>
  )
}

// As tall as a line of text, so its button matches the labelled ones beside it
function CrossIcon() {
  return (
    <svg
      width="9"
      viewBox="0 0 9 9"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
      style={{ height: '1lh' }}
    >
      <path d="M1 1l7 7M8 1l-7 7" />
    </svg>
  )
}

interface Props {
  // Always shown, at the start of the row
  lead?: ReactElement[]
  // As many as fit on one line after the lead; the rest collapse behind "+N more"
  items: ReactElement[]
  // What the items are, e.g. "fuels", to count them by once none fit
  noun: string
  // The key of an item to show even if it's past those that fit, in place of the last of them
  keep?: ReactElement['key']
  // Always shown, at the end of the row (after "+N more")
  trail?: ReactElement[]
}

// A row of series buttons that never overflows its width: whatever doesn't fit
// on one line goes behind a "+N more" button, which expands the row to wrap.
// With room for only one, they all do, unless it's the one to keep.
export default function SeriesButtonRow({ lead = [], items, noun, keep, trail = [] }: Props) {
  const rowRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const [fitCount, setFitCount] = useState(items.length)
  const [expanded, setExpanded] = useState(false)
  const keepIndex = keep == null ? -1 : items.findIndex((item) => item.key === keep)
  // Those shown, of the items or their widths, with room for `count`
  const firstOf = <T,>(all: T[], count: number): T[] =>
    count > 0 && keepIndex >= count ? [...all.slice(0, count - 1), all[keepIndex]] : all.slice(0, count)

  // Fits items against the hidden copy's natural widths, leaving room for
  // "+N more" when some don't fit. Re-run after every render (labels change
  // width, e.g. Hide/Show generators) and whenever the row resizes.
  const updateFitRef = useRef(() => {})
  useLayoutEffect(() => {
    updateFitRef.current = () => {
      const row = rowRef.current
      const measure = measureRef.current
      if (!row || !measure) return
      const widths = [...measure.children].map((el) => el.getBoundingClientRect().width)
      const moreWidth = widths.pop() ?? 0
      const leadWidths = widths.slice(0, lead.length)
      const itemWidths = widths.slice(lead.length, lead.length + items.length)
      const trailWidths = widths.slice(lead.length + items.length)
      const lineWidth = (ws: number[]) => ws.reduce((sum, w) => sum + w, 0) + GAP * Math.max(0, ws.length - 1)
      const available = row.getBoundingClientRect().width
      let count = itemWidths.length
      while (
        count > 0 &&
        lineWidth([
          ...leadWidths,
          ...firstOf(itemWidths, count),
          ...(count < itemWidths.length ? [moreWidth] : []),
          ...trailWidths,
        ]) > available
      )
        count--
      // One on its own says little about the rest, so it joins them, unless it's the one to keep
      setFitCount(count === 1 && itemWidths.length > 1 && keepIndex === -1 ? 0 : count)
    }
    updateFitRef.current()
  })
  useEffect(() => {
    const observer = new ResizeObserver(() => updateFitRef.current())
    if (rowRef.current) observer.observe(rowRef.current)
    return () => observer.disconnect()
  }, [])

  const hiddenCount = items.length - fitCount
  // Kept to one line, which cuts a group's label short rather than wrapping,
  // unless it's opened or even its fixed buttons might not fit
  const wraps = fitCount === 0 || (expanded && hiddenCount > 0)
  return (
    <div
      ref={rowRef}
      className="series-row"
      style={{
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        flexWrap: wraps ? 'wrap' : 'nowrap',
        columnGap: GAP,
      }}
    >
      {lead}
      {expanded || hiddenCount <= 0 ? items : firstOf(items, fitCount)}
      {hiddenCount > 0 && (
        <button onClick={() => setExpanded((v) => !v)} className={NEUTRAL_CLASS}>
          {expanded ? 'Show fewer ▲' : fitCount === 0 ? `${hiddenCount} ${noun} ▼` : `+${hiddenCount} more ▼`}
        </button>
      )}
      {trail}
      {/* Zero-size, clipped copy of every button at its natural width, for measuring */}
      <div aria-hidden style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden', visibility: 'hidden' }}>
        <div ref={measureRef} style={{ display: 'flex', alignItems: 'center', gap: GAP, width: 'max-content' }}>
          <MeasuringContext.Provider value={true}>
            {lead}
            {items}
            {trail}
          </MeasuringContext.Provider>
          <button className={NEUTRAL_CLASS}>{`+${items.length} more ▼`}</button>
        </div>
      </div>
    </div>
  )
}

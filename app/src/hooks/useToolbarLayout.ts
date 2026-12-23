import { useCompactLevel } from './useCompactWhenOverflowing'

// How a panel's toolbar fits its width. It gives things up one at a time as it
// narrows, so the period's buttons last as long as they can. "Last updated" is
// the first to go, by CSS alone (see .toolbar-status), then in turn:
export function useToolbarLayout(contents: string) {
  const [toolbarRef, level] = useCompactLevel<HTMLDivElement>(6, contents)
  return {
    toolbarRef,
    // The toggle before the dates, e.g. the island's, is a dropdown
    compactLead: level >= 1,
    // The chart's buttons are gathered into its settings menu (see ChartTools)
    collapseTools: level >= 2,
    // The dates' toggles are dropdowns
    compactDates: level >= 3,
    // The compare button is just its icon
    compactCompare: level >= 4,
    // The dropdowns before the compare button have their shortest labels, or an icon
    shortLabels: level >= 5,
    // Out of things to give up, so it wraps
    wrap: level >= 6,
  }
}

export type ToolbarLayout = ReturnType<typeof useToolbarLayout>

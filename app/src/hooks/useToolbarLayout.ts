import { useCompactLevel } from './useCompactWhenOverflowing'

// How a panel's toolbar fits its width. It gives things up one at a time as it
// narrows, so the period's buttons last as long as they can. The series
// buttons go behind their menu first (see SeriesButtonRow), then in turn:
export function useToolbarLayout(contents: string) {
  const [toolbarRef, level] = useCompactLevel<HTMLDivElement>(5, contents)
  return {
    toolbarRef,
    // The Generation / Offers toggle is a dropdown, and the series buttons keep less room
    compactLead: level >= 1,
    // The chart's buttons are gathered into its settings menu (see ChartTools)
    collapseTools: level >= 2,
    // The dates' toggles are dropdowns
    compactDates: level >= 3,
    // The dropdowns before the compare button have their shortest labels, or an icon
    shortLabels: level >= 4,
    // Out of things to give up, so it wraps
    wrap: level >= 5,
  }
}

export type ToolbarLayout = ReturnType<typeof useToolbarLayout>

import { useCallback, useLayoutEffect, useRef, useState } from 'react'

// For a single-line toolbar with a compact layout to fall back on (dropdowns
// instead of segmented buttons): true once the full layout overflows the
// toolbar, and false again once the toolbar is wide enough for it. Measured
// from the toolbar itself rather than the viewport, since the panels it sits
// in are resizable.
//
// The full layout can't be measured while it's compact, so it's given another
// go once what's in it changes: when `contents`, naming the controls it has,
// does, or when text that comes and goes (marked data-transient) has gone.
export function useCompactWhenOverflowing<T extends HTMLElement>(contents = '') {
  const ref = useRef<T>(null)
  const [compact, setCompact] = useState(false)
  // The full layout when it last overflowed: the width it needed, and what was in it
  const overflowed = useRef({ width: 0, contents, transient: false })
  // The label of the control that had focus when the layouts were last swapped
  const focusedLabel = useRef<string | null>(null)

  const check = useCallback(() => {
    const el = ref.current
    if (!el) return
    const { left, width } = el.getBoundingClientRect()
    const transient = el.querySelector('[data-transient]') !== null
    if (!compact) {
      // Measured from the children, as scrollWidth leaves out the right padding
      const childrenRight = Math.max(left, ...Array.from(el.children, (c) => c.getBoundingClientRect().right))
      const neededWidth = childrenRight - left + parseFloat(getComputedStyle(el).paddingRight)
      // Half a pixel's slack for subpixel rounding
      if (neededWidth > width + 0.5) {
        overflowed.current = { width: neededWidth, contents, transient }
        focusedLabel.current ??= labelOfFocused(el)
        setCompact(true)
        return
      }
    } else {
      const last = overflowed.current
      const changed = contents !== last.contents || (last.transient && !transient)
      // Not from under an open popover, which would lose its place
      if (width + 0.5 >= last.width || (changed && !el.querySelector('[aria-expanded="true"]'))) {
        focusedLabel.current ??= labelOfFocused(el)
        setCompact(false)
        return
      }
    }
    if (focusedLabel.current !== null) {
      focusLabelled(el, focusedLabel.current)
      focusedLabel.current = null
    }
  }, [compact, contents])

  // After every render, as the toolbar's contents change (loading text, offers mode)
  useLayoutEffect(check)

  // And whenever the toolbar is resized
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(check)
    observer.observe(el)
    return () => observer.disconnect()
  }, [check])

  return [ref, compact] as const
}

// Each layout has its own elements for a control, a group of buttons or a
// dropdown with the same label, so focus is moved from one's to the other's
function labelOfFocused(el: HTMLElement): string | null {
  const focused = document.activeElement
  return focused && el.contains(focused)
    ? (focused.closest('select, [role="group"]')?.getAttribute('aria-label') ?? null)
    : null
}

function focusLabelled(el: HTMLElement, label: string) {
  if (el.contains(document.activeElement)) return
  const control = [...el.querySelectorAll<HTMLElement>('select, [role="group"]')].find(
    (c) => c.getAttribute('aria-label') === label,
  )
  const target = control?.matches('select') ? control : control?.querySelector<HTMLElement>('[aria-pressed="true"]')
  target?.focus()
}

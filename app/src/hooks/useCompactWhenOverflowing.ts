import { useCallback, useLayoutEffect, useRef, useState } from 'react'

// For a single-line toolbar with a compact layout to fall back on: true once
// the full layout overflows the toolbar, and false again once the toolbar is
// wide enough for it
export function useCompactWhenOverflowing<T extends HTMLElement>(contents = '') {
  const [ref, level] = useCompactLevel<T>(1, contents)
  return [ref, level > 0] as const
}

// For a toolbar with several layouts to fall back on, each more compact than
// the last: how many of them it's had to, from 0, the full layout, to
// `maxLevel`. Measured from the toolbar itself rather than the viewport, since
// the panels it sits in are resizable.
//
// A layout can't be measured while a more compact one is shown, so they're all
// given another go once what's in them changes: when `contents`, naming the
// controls they have, does, or when text that comes and goes (marked
// data-transient) has gone.
export function useCompactLevel<T extends HTMLElement>(maxLevel: number, contents: string) {
  const ref = useRef<T>(null)
  const [level, setLevel] = useState(0)
  // Each level's layout when it last overflowed: the width it needed, and what was in it
  const overflowed = useRef<{ width: number; contents: string; transient: boolean }[]>([])
  // The label of the control that had focus when the layouts were last swapped
  const focusedLabel = useRef<string | null>(null)

  const check = useCallback(() => {
    const el = ref.current
    if (!el) return
    const { left, width } = el.getBoundingClientRect()
    const transient = el.querySelector('[data-transient]') !== null
    const swapTo = (next: number) => {
      focusedLabel.current ??= labelOfFocused(el)
      setLevel(next)
    }
    if (level > 0) {
      const last = overflowed.current[level - 1]
      const changed = contents !== last.contents || (last.transient && !transient)
      // Not from under an open popover, which would lose its place
      if (changed && !el.querySelector('[aria-expanded="true"]')) return swapTo(0)
      if (width + 0.5 >= last.width) return swapTo(level - 1)
    }
    if (level < maxLevel) {
      // Measured from the children, as scrollWidth leaves out the right padding
      const childrenRight = Math.max(left, ...Array.from(el.children, (c) => c.getBoundingClientRect().right))
      const neededWidth = childrenRight - left + parseFloat(getComputedStyle(el).paddingRight)
      // Half a pixel's slack for subpixel rounding
      if (neededWidth > width + 0.5) {
        overflowed.current[level] = { width: neededWidth, contents, transient }
        return swapTo(level + 1)
      }
    }
    if (focusedLabel.current !== null) {
      focusLabelled(el, focusedLabel.current)
      focusedLabel.current = null
    }
  }, [level, maxLevel, contents])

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

  return [ref, level] as const
}

// Each layout has its own elements for a control, e.g. ToggleGroup's buttons or
// dropdown, with the same data-control, so focus is moved from one's to the other's
function labelOfFocused(el: HTMLElement): string | null {
  const focused = document.activeElement
  return focused && el.contains(focused)
    ? (focused.closest<HTMLElement>('[data-control]')?.dataset.control ?? null)
    : null
}

function focusLabelled(el: HTMLElement, label: string) {
  if (el.contains(document.activeElement)) return
  const control = [...el.querySelectorAll<HTMLElement>('[data-control]')].find((c) => c.dataset.control === label)
  const target = control?.matches('button')
    ? control
    : (control?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? control?.querySelector('button'))
  target?.focus()
}

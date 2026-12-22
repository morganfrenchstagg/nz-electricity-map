import { useRef, useState } from 'react'
import type { HTMLAttributes } from 'react'

const MIN_PX = 300
const MAX_OFFSET_PX = 50
// How far an arrow key moves it
const KEY_STEP_PX = 20

// The width of a panel on the left of the window, and what makes an element the
// handle on its right edge: dragged with a mouse, finger or pen, or moved with
// the arrow keys, Home and End
export function useResizableWidth(defaultPx: number) {
  const [width, setWidth] = useState(defaultPx)
  // How far in from the edge the handle was grabbed, so the panel doesn't jump to the pointer
  const grabbedAt = useRef(0)
  const max = window.innerWidth - MAX_OFFSET_PX
  const resize = (px: number) => setWidth(Math.max(MIN_PX, Math.min(max, px)))

  const handleProps: HTMLAttributes<HTMLElement> = {
    role: 'separator',
    tabIndex: 0,
    'aria-orientation': 'vertical',
    'aria-valuenow': Math.round(width),
    'aria-valuemin': MIN_PX,
    'aria-valuemax': max,
    // The handle keeps getting the pointer's moves until it's let go, wherever it goes
    onPointerDown: (e) => {
      e.currentTarget.setPointerCapture(e.pointerId)
      grabbedAt.current = width - e.clientX
    },
    onPointerMove: (e) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX + grabbedAt.current)
    },
    onKeyDown: (e) => {
      const px = {
        ArrowLeft: width - KEY_STEP_PX,
        ArrowRight: width + KEY_STEP_PX,
        Home: MIN_PX,
        End: max,
      }[e.key]
      if (px === undefined) return
      e.preventDefault()
      resize(px)
    },
  }

  return { width, handleProps }
}

import type { ReactElement } from 'react'
import { Tooltip, TooltipTrigger } from 'react-aria-components'

// Says what an icon-only button does, while it's hovered or has the keyboard's
// focus. The button is a react-aria one, with its own aria-label.
export default function WithTooltip({
  label,
  isDisabled,
  children,
}: {
  label: string
  // While the button has a label of its own
  isDisabled?: boolean
  children: ReactElement
}) {
  return (
    <TooltipTrigger delay={400} closeDelay={0} isDisabled={isDisabled}>
      {children}
      <Tooltip placement="bottom" offset={6} className="tooltip">
        {label}
      </Tooltip>
    </TooltipTrigger>
  )
}

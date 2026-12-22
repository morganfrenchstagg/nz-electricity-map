import type { CSSProperties, ReactNode } from 'react'
import { Dialog, Heading, Modal as AriaModal, ModalOverlay } from 'react-aria-components'

interface Props {
  onClose: () => void
  // Its size
  style: CSSProperties
  role?: 'dialog' | 'alertdialog'
  className?: string
  // For a modal without a ModalHeader, which otherwise names it
  'aria-label'?: string
  'aria-describedby'?: string
  children: ReactNode
}

// The frame every modal sits in, over the whole page: Escape or a click outside
// closes it, Tab stays within it, and focus goes back to what opened it
export default function Modal({ onClose, style, className, children, ...dialog }: Props) {
  return (
    <ModalOverlay isOpen isDismissable onOpenChange={(open) => !open && onClose()} className="modal-backdrop">
      <AriaModal className="modal" style={style}>
        <Dialog {...dialog} className={className ? `modal-dialog ${className}` : 'modal-dialog'}>
          {children}
        </Dialog>
      </AriaModal>
    </ModalOverlay>
  )
}

// A modal's title, which names it, then anything of the modal's own and Close
export function ModalHeader({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children?: ReactNode
}) {
  return (
    <div className="section section--header" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <Heading slot="title" className="title" style={{ flex: 1, margin: 0 }}>
        {title}
      </Heading>
      {children}
      <button onClick={onClose} className="button-secondary hit-area">
        Close
      </button>
    </div>
  )
}

import { useEffect } from 'react'
import { rangeLabel } from './dateLabels'
import { WarningIcon } from './MissingDaysNotice'

// Says the Today view has moved to `day`, the latest day with data, as the API
// has none for today yet (see useTodayFallback)
export default function DataBehindModal({ day, onClose }: { day: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div onClick={onClose} className="modal-backdrop" style={{ padding: 'var(--space-xl)' }}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="modal data-behind-modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="data-behind-title"
        aria-describedby="data-behind-body data-behind-day"
      >
        <WarningIcon />
        <div id="data-behind-title" className="title">
          Data is running behind
        </div>
        <p id="data-behind-body">
          No data is available from the Electricity Authority for today yet, please try again later.
        </p>
        <p id="data-behind-day">Displayed data is {rangeLabel({ start: day, end: day })}.</p>
        <button onClick={onClose} className="button-primary" autoFocus>
          OK
        </button>
      </div>
    </div>
  )
}

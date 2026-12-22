import { Heading } from 'react-aria-components'
import { rangeLabel } from './dateLabels'
import { WarningIcon } from './MissingDaysNotice'
import Modal from './Modal'

// Says the Today view has moved to `day`, the latest day with data, as the API
// has none for today yet (see useTodayFallback)
export default function DataBehindModal({ day, onClose }: { day: string; onClose: () => void }) {
  return (
    <Modal
      onClose={onClose}
      style={{ maxWidth: 400 }}
      className="data-behind-modal"
      role="alertdialog"
      aria-describedby="data-behind-body data-behind-day"
    >
      <WarningIcon />
      <Heading slot="title" className="title" style={{ margin: 0 }}>
        Data is running behind
      </Heading>
      <p id="data-behind-body">
        No data is available from the Electricity Authority for today yet, please try again later.
      </p>
      <p id="data-behind-day">Displayed data is {rangeLabel({ start: day, end: day })}.</p>
      <button onClick={onClose} className="button-primary" autoFocus>
        OK
      </button>
    </Modal>
  )
}

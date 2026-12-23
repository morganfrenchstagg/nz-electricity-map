import type Highcharts from 'highcharts'
import { Button } from 'react-aria-components'
import type { AggregatePeriod } from '../hooks/useAggregates'
import type { DisplayUnit } from '../utils/format'
import WithTooltip from './WithTooltip'
import { chartCsv, downloadCsv } from '../utils/chartCsv'

interface Props {
  // The panel's chart, null while there isn't one
  options: Highcharts.Options | null
  // What the chart's values are in
  unit: DisplayUnit | undefined
  // The span each of an aggregate view's totals covers, null for dispatch data
  period: AggregatePeriod | null
  // With its label, as in ChartSettingsMenu, rather than a tooltip of it
  labelled?: boolean
}

// A button, for the end of a panel's toolbar, that saves the chart's data as
// it's charted to a CSV file (see chartCsv)
export default function ChartDownloadButton({ options, unit, period, labelled = false }: Props) {
  const button = (
    <Button
      aria-label="Download CSV"
      className={labelled ? 'dropdown-button' : 'icon-button'}
      isDisabled={!options || !unit}
      onPress={() => options && unit && downloadCsv(chartCsv(options, unit.label, period))}
    >
      <DownloadIcon />
      {labelled && 'Download CSV'}
    </Button>
  )
  return labelled ? button : <WithTooltip label="Download CSV">{button}</WithTooltip>
}

function DownloadIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 2v8M4.5 6.5L8 10l3.5-3.5M2.5 11v2.5h11V11" />
    </svg>
  )
}

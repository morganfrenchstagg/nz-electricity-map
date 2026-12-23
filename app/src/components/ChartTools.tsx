import type { ComponentProps } from 'react'
import { ToggleButton } from 'react-aria-components'
import ChartDownloadButton from './ChartDownloadButton'
import ChartSettingsMenu from './ChartSettingsMenu'
import { ToggleGroup } from './ToggleGroup'
import WithTooltip from './WithTooltip'

interface Props {
  // Gathered into the settings menu, in a toolbar too narrow for a button each (see useToolbarLayout)
  collapsed: boolean
  download: ComponentProps<typeof ChartDownloadButton>
  // Left out where the panel's chart has none, or offers none while it doesn't follow them
  settings?: ComponentProps<typeof ChartSettingsMenu>
  // GridOverviewPanel's choice of charting the renewable share instead
  renewables?: { shown: boolean; onChange: (shown: boolean) => void }
}

// The buttons for a panel's chart at its toolbar's end, under the header's Close
export default function ChartTools({ collapsed, download, settings, renewables }: Props) {
  return (
    <div className="toolbar-end" data-control="Chart tools">
      {/* Without settings there's only the download button, so nothing to gather */}
      {collapsed && settings ? (
        <ChartSettingsMenu
          {...settings}
          before={
            renewables && (
              <div className="chart-setting">
                <span className="eyebrow">Show</span>
                <ToggleGroup
                  ariaLabel="Show"
                  options={[
                    {
                      key: 'generation',
                      label: 'Generation',
                      active: !renewables.shown,
                      onClick: () => renewables.onChange(false),
                    },
                    {
                      key: 'renewables',
                      label: 'Renewable share',
                      active: renewables.shown,
                      onClick: () => renewables.onChange(true),
                    },
                  ]}
                />
              </div>
            )
          }
          after={<ChartDownloadButton {...download} labelled />}
        />
      ) : (
        <>
          {renewables && (
            <WithTooltip label="Renewable share">
              <ToggleButton
                aria-label="Renewable share"
                className="icon-button"
                isSelected={renewables.shown}
                onChange={renewables.onChange}
              >
                <LeafIcon />
              </ToggleButton>
            </WithTooltip>
          )}
          <ChartDownloadButton {...download} />
          {settings && settings.offered.length > 0 && <ChartSettingsMenu {...settings} />}
        </>
      )}
    </div>
  )
}

function LeafIcon() {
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
      <path d="M3 13C3 7 7 3 13.5 2.5 13 9 9 13 3 13zM3 13l5.5-5.5" />
    </svg>
  )
}

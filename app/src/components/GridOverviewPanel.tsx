import { useState, useMemo, useCallback, lazy, Suspense } from 'react'
import { HighchartsReact } from 'highcharts-react-official'
import Highcharts from 'highcharts'
import { isAggregateMode, isLiveMode, periodOf } from '../hooks/useDispatchData'
import type { DateMode } from '../hooks/useDispatchData'
import { aggregatePeriodOf, useAggregates, useNationalGeneration } from '../hooks/useAggregates'
import type { NationalAggregation } from '../hooks/useAggregates'
import {
  chartKind,
  useDistributedSolar,
  useDistributedSolarEnergy,
  useShownWithSolar,
} from '../hooks/useDistributedSolar'
import type { Generator, RecentData, SelectedNode, Unit } from '../types'
import type { SolarEnergy, SolarProduction } from '../api'
import type { Period } from '../utils/time'
import type { Compare, PriorData } from '../utils/compare'
import { alignPrior, changeText, priorDescription, priorLine, priorTotalLine } from '../utils/compareChart'
import { CompareLegend } from './CompareMenu'
import { inServiceAt, inServiceDuring, isCommissioning } from '../utils/generators'
import { useDefinitions } from '../hooks/useDefinitions'
import {
  fuelCodeColour,
  fuelCodeLabel,
  CHARGING_FUEL_CODE,
  DISTRIBUTED_SOLAR_FUEL_CODE,
  FOSSIL_FUEL_CODE,
  FOSSIL_FUEL_CODES,
  FUEL_CODE_ORDER,
  HVDC_EXPORT_CODE,
  HVDC_IMPORT_CODE,
} from '../utils/colours'
import { hvdcEnergyInto, hvdcInto } from '../utils/hvdc'
import {
  distributedSolarAt,
  distributedSolarCapacities,
  distributedSolarEnergy,
  solarSoFar,
} from '../utils/distributedSolar'
import {
  CHART_CONTAINER_PROPS,
  DATETIME_LABEL_FORMATS,
  FIT_TO_CONTAINER,
  chartReach,
  columnFillEvents,
  dataInterval,
  midnightPlotLines,
  timeChartAccessibility,
  tooltipTime,
  withGaps,
} from '../utils/chart'
import { energyUnit, formatMW, MW_UNIT, PERCENT_UNIT } from '../utils/format'
import type { DisplayUnit } from '../utils/format'
import type { ChartSettings } from '../utils/chartSettings'
import { nzLocalMs, nzNowMs, todayNZ } from '../utils/time'
import { useLastUpdated } from '../hooks/useLastUpdated'
import { useToolbarLayout } from '../hooks/useToolbarLayout'
import { useDateRangePicker } from '../hooks/useDateRangePicker'
import SeriesButtonRow, { hasSeriesMenu, SeriesButton, SeriesGroupButton } from './SeriesButtonRow'
import { ToggleGroup } from './ToggleGroup'
import DateControls, { dateControlsKey } from './DateControls'
import MissingDaysNotice, { MissingDaysMessage } from './MissingDaysNotice'
import { SettingCheckbox } from './ChartSettingsMenu'
import ChartTools from './ChartTools'
import SeriesMenu from './SeriesMenu'
import type { SeriesMenuOption } from './SeriesMenu'
import Panel, { PanelToolbar, TitleButton } from './Panel'
import type { PanelProps } from './Panel'
import { ANALYSIS_PATH } from '../utils/stationPaths'
import { formatRenewablePercent, pointsChange, renewableChartOptions, renewableShares } from '../utils/renewables'
import { useCurtailment } from '../hooks/useCurtailment'
import {
  CURTAILABLE_FUEL_CODES,
  curtailedLabel,
  curtailedSeries,
  curtailmentRequestOfMode,
  curtailmentRows,
  isCurtailable,
} from '../utils/curtailment'

type Island = 'all' | 'NI' | 'SI'

// What the chart shows: each fuel's generation, or the renewable share of it
type View = 'generation' | 'renewables'

const ISLAND_NAMES: Record<Island, string> = { all: 'New Zealand', NI: 'North Island', SI: 'South Island' }

// A fuel's name in the chart. The HVDC's is the island at its other end.
function fuelLabel(fuel: string, island: Island): string {
  const otherIsland = island === 'SI' ? 'North Island' : 'South Island'
  if (fuel === HVDC_IMPORT_CODE) return `Imported from ${otherIsland}`
  if (fuel === HVDC_EXPORT_CODE) return `Exported to ${otherIsland}`
  return fuelCodeLabel(fuel)
}

// The fuels a series charts, of those there are. With the solar combined,
// grid-scale solar's has embedded solar's in it too, and the fossil fuels'
// series, there only when they're combined, has each of them.
function fuelsOf(seriesFuel: string, fuels: string[], combineSolar: boolean): string[] {
  if (seriesFuel === FOSSIL_FUEL_CODE) return fuels.filter((f) => FOSSIL_FUEL_CODES.has(f))
  return combineSolar && seriesFuel === 'SOL' ? [DISTRIBUTED_SOLAR_FUEL_CODE, 'SOL'] : [seriesFuel]
}

// Pairs of fuels with one button between them, where there's both, with a menu
// to show either. What each is called in the menu, and on the button while it's
// the only one showing.
const FUEL_PAIRS = [
  {
    label: 'Solar',
    colourFuel: 'SOL',
    parts: [
      { fuel: DISTRIBUTED_SOLAR_FUEL_CODE, label: 'Embedded (est.)', shortLabel: 'embedded' },
      { fuel: 'SOL', label: 'Grid-scale', shortLabel: 'grid-scale' },
    ],
  },
  {
    label: 'Battery',
    colourFuel: 'BESS',
    parts: [
      { fuel: 'BESS', label: 'Discharging', shortLabel: 'discharging' },
      { fuel: CHARGING_FUEL_CODE, label: 'Charging', shortLabel: 'charging' },
    ],
  },
  {
    label: 'HVDC',
    colourFuel: HVDC_IMPORT_CODE,
    parts: [
      { fuel: HVDC_IMPORT_CODE, label: 'Imported', shortLabel: 'imported' },
      { fuel: HVDC_EXPORT_CODE, label: 'Exported', shortLabel: 'exported' },
    ],
  },
] as const

const FUEL_ORDER: readonly string[] = FUEL_CODE_ORDER

// Fuels hidden until their button's clicked. Other, only in the All view's
// quarters before October 1997 (see nationalRows), ends abruptly where the
// metered data takes over.
const HIDDEN_BY_DEFAULT: ReadonlySet<string> = new Set(['OTH'])

function sameFuels(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((f) => b.has(f))
}

const NodePickerModal = lazy(() => import('./NodePickerModal'))
const PipelineModal = lazy(() => import('./PipelineModal'))

// Fuels the tooltip lists under one heading when two or more of them are in
// it: the heading, its dot's fuel, whether it totals them, and what each
// fuel's series (keyed by its name) is called under it, in order. A battery's
// charging and discharging aren't totalled, as they're power going opposite ways.
const TOOLTIP_GROUPS: { label: string; colourFuel: string; totals: boolean; parts: [string, string][] }[] = [
  {
    label: 'Solar',
    colourFuel: 'SOL',
    totals: true,
    parts: [
      [fuelCodeLabel(DISTRIBUTED_SOLAR_FUEL_CODE), 'Embedded (estimate)'],
      [fuelCodeLabel('SOL'), 'Grid-scale'],
    ],
  },
  {
    label: 'Battery',
    colourFuel: 'BESS',
    totals: false,
    parts: [
      [fuelCodeLabel('BESS'), 'Discharging'],
      [fuelCodeLabel(CHARGING_FUEL_CODE), 'Charging'],
    ],
  },
]
// Listed with them while the fossil fuels are charted as one series
const FOSSIL_TOOLTIP_GROUP: (typeof TOOLTIP_GROUPS)[number] = {
  label: fuelCodeLabel(FOSSIL_FUEL_CODE),
  colourFuel: FOSSIL_FUEL_CODE,
  totals: true,
  parts: ['GAS', 'CLG', 'DIE'].map((fuel) => [fuelCodeLabel(fuel), fuelCodeLabel(fuel)]),
}

// What the HVDC brought into the island shown, and took out of it, at each of
// the data's rows, with its limits each way: MW at each time, or on the
// aggregate views MWh over each period, in which it can have flowed both ways.
// The 7d view only has em6's last day of it (see HvdcData). Null for all of NZ.
type HvdcRow = { in: number; out: number; inLimit: number; outLimit: number } | null

function hvdcRowsOf(data: RecentData | null, island: Island, isAggregate: boolean): HvdcRow[] | null {
  if (island === 'all' || !data?.hvdc) return null
  const times = data.data.map((row) => row[0] as string)
  return isAggregate
    ? hvdcEnergyInto(island, data.hvdc, times).map((energy) => energy && { ...energy, inLimit: 0, outLimit: 0 })
    : hvdcInto(island, data.hvdc, times).map(
        (t) => t && { in: Math.max(t.mw, 0), out: Math.max(-t.mw, 0), inLimit: t.inLimit, outLimit: t.outLimit },
      )
}

// The estimated output of solar that isn't dispatched, at the GXPs kept,
// charted as a fuel of its own: its MW at each of the data's times, or on the
// aggregate views its MWh in each period, with today's estimate so far added
// to the period so far, null where there's no estimate. Null when the estimate
// covers none of them.
function distributedSolarOf(
  data: RecentData | null,
  solarDays: SolarProduction[] | undefined,
  solarEnergyFiles: SolarEnergy[] | undefined,
  includeGxp: (gxp: string) => boolean,
  isAggregate: boolean,
): { values: (number | null)[]; capacityByDate: Map<string, number> } | null {
  if (!data || !solarDays || !solarEnergyFiles || (isAggregate ? solarEnergyFiles : solarDays).length === 0) return null
  if (isAggregate) {
    const today = todayNZ()
    const energy = distributedSolarEnergy(
      solarEnergyFiles,
      includeGxp,
      today,
      solarSoFar(solarDays, today, nzNowMs(), includeGxp),
    )
    const values = data.data.map((row) => energy.get((row[0] as string).slice(0, 10))?.mwh ?? null)
    return values.some((v) => v !== null) ? { values, capacityByDate: new Map<string, number>() } : null
  }
  const values = distributedSolarAt(
    solarDays,
    data.data.map((row) => nzLocalMs(row[0] as string)),
    includeGxp,
  )
  return values.some((v) => v !== null)
    ? { values, capacityByDate: distributedSolarCapacities(solarDays, includeGxp) }
    : null
}

// Each fuel's columns in the data, of the units on the island shown. The live
// views also chart units still being commissioned once they're dispatching,
// though they don't count towards capacity, and the aggregate views include
// retired units' history.
function fuelIndicesOf(
  data: RecentData,
  generators: Generator[],
  island: Island,
  period: Period,
  live: boolean,
  isAggregate: boolean,
): Map<string, number[]> {
  const fuelToIndices = new Map<string, number[]>()
  for (const gen of generators) {
    if (island !== 'all' && gen.island !== island) continue
    for (const unit of gen.units) {
      if (!inServiceDuring(unit, period) && !(live && isCommissioning(unit, period.to)) && !isAggregate) continue
      const idx = data.series.indexOf(unit.node)
      if (idx === -1) continue
      fuelToIndices.set(unit.fuelCode, [...(fuelToIndices.get(unit.fuelCode) ?? []), idx + 1])
    }
  }
  return fuelToIndices
}

// Each fuel's column in the All view's national totals, which come by fuel
// code rather than by node (see nationalRows). Their embedded solar is charted
// with the estimate of it instead (see withNationalSolar).
function fuelColumnsOf(data: RecentData): Map<string, number[]> {
  return new Map(
    data.series.flatMap((fuel, i): [string, number[]][] =>
      fuel === DISTRIBUTED_SOLAR_FUEL_CODE ? [] : [[fuel, [i + 1]]],
    ),
  )
}

// The distributed solar estimate with the embedded solar the national totals
// have before it (see nationalRows) added in, so they're charted as one
function withNationalSolar(
  data: RecentData,
  estimate: ReturnType<typeof distributedSolarOf>,
): ReturnType<typeof distributedSolarOf> {
  const column = data.series.indexOf(DISTRIBUTED_SOLAR_FUEL_CODE) + 1
  if (column === 0) return estimate
  const values = data.data.map((row, r) => {
    const reported = row[column] as number
    const estimated = estimate?.values[r] ?? null
    return reported ? (estimated ?? 0) + reported : estimated
  })
  return values.some((v) => v !== null)
    ? { values, capacityByDate: estimate?.capacityByDate ?? new Map<string, number>() }
    : null
}

// The All view charts the national totals, which have no months, so All's
// Monthly, picked in a node panel, is charted by quarter here. Null for the other views.
function nationalAggregationOf(mode: DateMode): NationalAggregation | null {
  if (mode.kind !== 'all') return null
  return mode.aggregation === 'monthly' ? 'quarterly' : mode.aggregation
}

// A fuel's total at a row of the data. The HVDC's is what flowed in, or out
// (as a negative), and null where there's none. Stacked, distributed solar is
// charted at 0 where there's no estimate, as nulls part way up a stack draw
// from 0 instead. Its line just breaks.
function fuelTotalOf(
  data: RecentData,
  fuelToIndices: Map<string, number[]>,
  hvdc: HvdcRow[] | null,
  solarValues: (number | null)[],
  stacked: boolean,
) {
  const hvdcPart = (fuel: string, r: number) => {
    const transfer = hvdc?.[r]
    return !transfer ? null : fuel === HVDC_IMPORT_CODE ? transfer.in : -transfer.out || 0 // 0, not -0
  }
  return (fuel: string, r: number): number | null =>
    fuel === DISTRIBUTED_SOLAR_FUEL_CODE
      ? (solarValues[r] ?? (stacked ? 0 : null))
      : fuelToIndices.has(fuel)
        ? fuelToIndices.get(fuel)!.reduce((sum, i) => sum + ((data.data[r][i] as number) || 0), 0)
        : hvdcPart(fuel, r)
}

// The island's demand at each of the data's rows: everything generated there,
// embedded solar included, plus what the HVDC brought in, less what it took
// out, and less what its batteries took to charge, which the data has as
// negative. Null where there's no HVDC data, and altogether when there's none,
// as for all of NZ.
function demandOf(
  data: RecentData,
  fuelToIndices: Map<string, number[]>,
  hvdc: HvdcRow[] | null,
  solarValues: (number | null)[],
): (number | null)[] | null {
  if (!hvdc?.some(Boolean)) return null
  const indices = [...fuelToIndices.values()].flat()
  return data.data.map((row, r) => {
    const transfer = hvdc[r]
    if (!transfer) return null
    const net = indices.reduce((sum, i) => sum + ((row[i] as number) || 0), solarValues[r] ?? 0)
    return net + transfer.in - transfer.out
  })
}

const DEMAND = 'Demand'
const DEMAND_COLOUR = 'var(--color-reference)'
// The tooltip's capacity or change column, set apart from the generation
const MUTED_CELL = 'color:var(--color-text-muted);padding-left:var(--space-lg)'

// The island's demand as a line over the chart. It isn't hovered itself;
// the tooltip gives its value at the time hovered.
function demandLine(data: [number, number | null][], aggregate: boolean): Highcharts.SeriesLineOptions {
  return {
    type: 'line',
    id: 'demand',
    name: DEMAND,
    color: DEMAND_COLOUR,
    lineWidth: 2,
    // Unstacked outright, as the chart's updated in place (see priorLine)
    stacking: undefined,
    stack: undefined,
    data: aggregate ? data : withGaps(data),
    enableMouseTracking: false,
    showInLegend: false,
    animation: false,
    // The aggregate views' totals, marked at each period as their columns are
    marker: { enabled: aggregate, radius: 2.5, symbol: 'circle' },
    zIndex: 6,
  }
}

interface Props extends PanelProps {
  dateMode: DateMode
  onDateModeChange: (m: DateMode) => void
  // The earlier period the view is compared with, and its data (see utils/compare)
  compare: Compare | null
  onCompareChange: (compare: Compare | null) => void
  prior: PriorData | null
  onNodeSelect: (node: NonNullable<SelectedNode>) => void
  visible: boolean
  recentData: RecentData | null
  loading: boolean
  error: string | null
  // The view's days the API has no data for (see useDispatchData)
  missingDays: string[]
  // The fuels charted, or null for all of them
  activeFuels: Set<string> | null
  onActiveFuelsChange: (fuels: Set<string> | null) => void
  chartSettings: ChartSettings
  onChartSettingsChange: (settings: ChartSettings) => void
  pipelineOpen: boolean
  onPipelineOpenChange: (open: boolean) => void
}

export default function GridOverviewPanel({
  dateMode: pickedDateMode,
  onDateModeChange,
  compare,
  onCompareChange,
  prior,
  onNodeSelect,
  visible,
  recentData,
  loading,
  error,
  missingDays,
  activeFuels,
  onActiveFuelsChange,
  chartSettings,
  onChartSettingsChange,
  pipelineOpen,
  onPipelineOpenChange,
  ...panel
}: Props) {
  const { generators, substations } = useDefinitions()
  // All charts New Zealand's generation by fuel since 1974, by quarter or year,
  // in place of every node's totals since 1997. It's national, so the islands
  // aren't offered.
  const nationalAggregation = nationalAggregationOf(pickedDateMode)
  const national = nationalAggregation !== null
  const dateMode = useMemo(
    (): DateMode =>
      nationalAggregation && pickedDateMode.kind === 'all' && pickedDateMode.aggregation !== nationalAggregation
        ? { kind: 'all', aggregation: nationalAggregation }
        : pickedDateMode,
    [pickedDateMode, nationalAggregation],
  )
  const lastUpdated = useLastUpdated(recentData, dateMode)
  const [pickedIsland, setIsland] = useState<Island>('all')
  const island: Island = national ? 'all' : pickedIsland
  const [view, setView] = useState<View>('generation')
  const [demandShown, setDemandShown] = useState(true)
  const [pickerOpen, setPickerOpen] = useState(false)
  const narrow = hasSeriesMenu(panel)
  const toolbar = useToolbarLayout(
    `${view} ${island} ${narrow} ${chartSettings.chartType} ${dateControlsKey(dateMode, compare)}`,
  )

  // The 90d, 1y and 5y views chart every node's MWh totals instead of the
  // 5-minute dispatch data, and All the national totals. Not fetched while the
  // panel is hidden.
  const aggregatePeriod = aggregatePeriodOf(dateMode)
  const isAggregate = aggregatePeriod !== null
  const nodeAggregates = useAggregates('all', isAggregateMode(dateMode) && !national && visible ? dateMode : null)
  const nationalGeneration = useNationalGeneration(visible ? nationalAggregation : null)
  const aggregates = national ? nationalGeneration : nodeAggregates
  const dataLoading = isAggregate ? aggregates.loading : loading
  const dataError = isAggregate ? aggregates.error : error

  // How much more wind and solar could have generated than they were
  // dispatched to, charted over the generation, though not as a share of it.
  // Fetched only while it's shown, alongside the view's data.
  // Kept in the link, so it carries over to a generator's panel
  const curtailedShown = chartSettings.curtailed === 'shown'
  const curtailedCharted = view === 'generation' && chartSettings.chartType !== 'proportion'
  // Today's NZ date is worked out on each render, so the live views move on to the next day at midnight
  const today = todayNZ()
  const curtailmentRequest = useMemo(
    () => (curtailedCharted && curtailedShown && visible ? curtailmentRequestOfMode(dateMode, today) : null),
    [curtailedCharted, curtailedShown, visible, dateMode, today],
  )
  const curtailmentLoad = useCurtailment(curtailmentRequest)
  const curtailmentLoading = curtailmentLoad.loading

  // The data is charted with its distributed solar estimate and curtailment,
  // rather than them following it a moment later, unless they're slow (see useShownWithSolar)
  const solar = useDistributedSolar(dateMode, visible)
  const solarEnergy = useDistributedSolarEnergy(dateMode, visible)
  const { shown, waiting: waitingForSolar } = useShownWithSolar(
    {
      data: isAggregate ? aggregates.aggregateData : recentData,
      solarDays: solar.days,
      solarEnergy: solarEnergy.files,
      curtailment: curtailmentLoad.curtailment,
    },
    JSON.stringify(dateMode),
    chartKind(dateMode),
    visible,
    !dataLoading,
    solar.loaded && solarEnergy.loaded && !curtailmentLoading,
  )
  const data = shown?.data ?? null
  const solarDays = shown?.solarDays
  const solarEnergyFiles = shown?.solarEnergy
  const curtailment = shown?.curtailment ?? null

  const datePicker = useDateRangePicker(dateMode, onDateModeChange, toolbar.compactDates)

  // The GXPs on the island shown, for its distributed solar estimate
  const includeGxp = useMemo(() => {
    const islandOf = new Map(substations.map((s) => [s.siteId, s.island === 'north' ? 'NI' : 'SI']))
    return (gxp: string) => island === 'all' || islandOf.get(gxp) === island
  }, [substations, island])

  const hvdc = useMemo(() => hvdcRowsOf(data, island, isAggregate), [data, island, isAggregate])
  const distributedSolar = useMemo(() => {
    const estimate = distributedSolarOf(data, solarDays, solarEnergyFiles, includeGxp, isAggregate)
    return national && data ? withNationalSolar(data, estimate) : estimate
  }, [data, national, isAggregate, solarDays, solarEnergyFiles, includeGxp])

  // The earlier period the view's compared with, charted once its data and its
  // distributed solar estimate have loaded: App's dispatch data for it, or every
  // node's totals that far back. Not fetched while the panel is hidden.
  const priorMode = prior?.period.mode ?? null
  const priorAggregateMode = priorMode && isAggregateMode(priorMode) && visible ? priorMode : null
  const priorDispatchMode = priorMode && !isAggregateMode(priorMode) ? priorMode : null
  const priorAggregates = useAggregates('all', priorAggregateMode, prior?.period.shift)
  const priorSolar = useDistributedSolar(priorDispatchMode ?? dateMode, visible && priorDispatchMode !== null)
  const priorSolarEnergy = useDistributedSolarEnergy(
    priorAggregateMode ?? dateMode,
    priorAggregateMode !== null,
    prior?.period.shift,
  )
  const priorLoaded = priorSolar.loaded && priorSolarEnergy.loaded
  const priorData =
    !prior || !priorLoaded ? null : priorAggregateMode ? priorAggregates.aggregateData : prior.recentData
  const priorLoading = prior !== null && (priorAggregateMode ? priorAggregates.loading : prior.loading)
  const priorError = prior !== null && (priorAggregateMode ? priorAggregates.error : prior.error) !== null
  const priorFuels = useMemo(() => {
    if (!priorData || !priorMode || generators.length === 0) return null
    // The earlier period's own units, in service then
    const fuelToIndices = fuelIndicesOf(priorData, generators, island, periodOf(priorMode), false, isAggregate)
    const solar = distributedSolarOf(priorData, priorSolar.days, priorSolarEnergy.files, includeGxp, isAggregate)
    return {
      data: priorData,
      fuelToIndices,
      hvdc: hvdcRowsOf(priorData, island, isAggregate),
      solarValues: solar?.values ?? [],
    }
  }, [priorData, priorMode, generators, island, isAggregate, priorSolar.days, priorSolarEnergy.files, includeGxp])

  const { fuels, fuelToIndices, fuelToUnits } = useMemo(() => {
    if (!data || generators.length === 0)
      return { fuels: [], fuelToIndices: new Map<string, number[]>(), fuelToUnits: new Map<string, Unit[]>() }
    const period = periodOf(dateMode)
    const fuelToIndices = national
      ? fuelColumnsOf(data)
      : fuelIndicesOf(data, generators, island, period, isLiveMode(dateMode), isAggregate)
    // Capacity counts every unit in service, including those that didn't
    // dispatch, which the data leaves out
    const fuelToUnits = new Map<string, Unit[]>()
    for (const gen of generators) {
      if (island !== 'all' && gen.island !== island) continue
      for (const unit of gen.units) {
        if (inServiceDuring(unit, period))
          fuelToUnits.set(unit.fuelCode, [...(fuelToUnits.get(unit.fuelCode) ?? []), unit])
      }
    }
    // Each way the HVDC flowed at some point
    const hvdcCodes = new Set<string>()
    if (hvdc?.some((t) => t && t.in > 0)) hvdcCodes.add(HVDC_IMPORT_CODE)
    if (hvdc?.some((t) => t && t.out > 0)) hvdcCodes.add(HVDC_EXPORT_CODE)
    const fuels = [
      ...FUEL_CODE_ORDER.filter(
        (f) => fuelToIndices.has(f) || hvdcCodes.has(f) || (f === DISTRIBUTED_SOLAR_FUEL_CODE && distributedSolar),
      ),
      ...[...fuelToIndices.keys()].filter((f) => !(FUEL_CODE_ORDER as readonly string[]).includes(f)),
    ]
    return { fuels, fuelToIndices, fuelToUnits }
  }, [data, generators, island, isAggregate, dateMode, national, hvdc, distributedSolar])

  // The island's demand, of all its fuels whichever are shown
  const demand = useMemo(
    () => (data ? demandOf(data, fuelToIndices, hvdc, distributedSolar?.values ?? []) : null),
    [data, fuelToIndices, hvdc, distributedSolar],
  )

  // The renewable share of the generation at each time, whichever fuels are shown
  const shares = useMemo(
    () => (data ? renewableShares(data, fuelToIndices, distributedSolar?.values ?? []) : null),
    [data, fuelToIndices, distributedSolar],
  )

  // Memoised so the chart options below don't rebuild on every render. With
  // none picked, every fuel but those hidden by default.
  const defaultFuels = useMemo(() => new Set(fuels.filter((f) => !HIDDEN_BY_DEFAULT.has(f))), [fuels])
  const effectiveFuels = useMemo(() => activeFuels ?? defaultFuels, [activeFuels, defaultFuels])
  // The fuels picked, or null for the default ones, which the URL leaves out
  const pickFuels = (picked: Set<string>) => onActiveFuelsChange(sameFuels(picked, defaultFuels) ? null : picked)

  // Each series' fuel. Combined, embedded solar is charted in grid-scale
  // solar's series while they're both showing, and the fossil fuels in one
  // series of their own (see fuelsOf).
  const combineSolar =
    chartSettings.solar === 'combined' &&
    [DISTRIBUTED_SOLAR_FUEL_CODE, 'SOL'].every((f) => fuels.includes(f) && effectiveFuels.has(f))
  const combineFossil = chartSettings.fossil === 'combined' && fuels.some((f) => FOSSIL_FUEL_CODES.has(f))
  const seriesFuels = useMemo(() => {
    const series = fuels.filter(
      (f) => !(combineSolar && f === DISTRIBUTED_SOLAR_FUEL_CODE) && !(combineFossil && FOSSIL_FUEL_CODES.has(f)),
    )
    if (!combineFossil) return series
    // Before the first fuel after it in the order, or one that isn't in it
    const order = (f: string) => FUEL_ORDER.indexOf(f)
    const at = series.findIndex((f) => order(f) === -1 || order(f) > order(FOSSIL_FUEL_CODE))
    return at === -1 ? [...series, FOSSIL_FUEL_CODE] : [...series.slice(0, at), FOSSIL_FUEL_CODE, ...series.slice(at)]
  }, [fuels, combineSolar, combineFossil])
  const isShown = useCallback(
    (fuel: string) => fuelsOf(fuel, fuels, combineSolar).some((f) => effectiveFuels.has(f)),
    [fuels, combineSolar, effectiveFuels],
  )

  // Shows `shown` of a button's fuels, and hides the rest of them
  function showFuels(buttonFuels: string[], shown: ReadonlySet<string>) {
    const next = new Set([...effectiveFuels].filter((f) => !buttonFuels.includes(f)))
    for (const f of shown) next.add(f)
    // Hiding the only fuel showing shows the default ones again
    if (next.size === 0) onActiveFuelsChange(null)
    else pickFuels(next)
  }

  // Shows a button's fuels, or hides them if any are showing
  function toggleFuels(buttonFuels: string[]) {
    showFuels(buttonFuels, new Set(buttonFuels.some((f) => effectiveFuels.has(f)) ? [] : buttonFuels))
  }

  // Shows these alone, hiding every other
  const isolateFuels = (isolated: string[]) => pickFuels(new Set(isolated))

  // What some fuels are generating at the data's last row, whichever are shown.
  // Below zero for the HVDC's exports, or a battery that's charging.
  const latestOf = (buttonFuels: string[]) => {
    if (!data || data.data.length === 0) return 0
    const fuelTotal = fuelTotalOf(data, fuelToIndices, hvdc, distributedSolar?.values ?? [], true)
    return buttonFuels.reduce((sum, fuel) => sum + (fuelTotal(fuel, data.data.length - 1) ?? 0), 0)
  }

  // A button for each series, or one for both of a pair's, from the most
  // generation at the data's last row to the least. Those level stay in the chart's order.
  const pairs = FUEL_PAIRS.filter((pair) => pair.parts.every(({ fuel }) => fuels.includes(fuel)))
  const pairOf = (fuel: string) => pairs.find((pair) => pair.parts.some((part) => part.fuel === fuel))
  const fuelButtons = seriesFuels
    .flatMap((fuel, i) => {
      const pair = pairOf(fuel)
      if (!pair) {
        const buttonFuels = fuelsOf(fuel, fuels, combineSolar)
        const button = (
          <SeriesButton
            key={fuel}
            colour={fuelCodeColour(fuel)}
            active={isShown(fuel)}
            onClick={() => toggleFuels(buttonFuels)}
            onIsolate={() => isolateFuels(buttonFuels)}
          >
            {fuelLabel(fuel, island)}
          </SeriesButton>
        )
        const dot = [{ colour: fuelCodeColour(fuel), shown: isShown(fuel) }]
        return [{ button, dot, latest: latestOf(buttonFuels) }]
      }
      if (seriesFuels.findIndex((f) => pairOf(f) === pair) !== i) return []
      const pairFuels = pair.parts.map((part) => part.fuel)
      const button = (
        <SeriesGroupButton
          key={pair.label}
          label={pair.label}
          colour={fuelCodeColour(pair.colourFuel)}
          parts={pair.parts.map((part) => ({ ...part, id: part.fuel, colour: fuelCodeColour(part.fuel) }))}
          shown={effectiveFuels}
          onChange={(shown) => showFuels(pairFuels, shown)}
          onClick={() => toggleFuels(pairFuels)}
          onIsolate={isolateFuels}
          // They're one series while they're combined, so there's no picking either
          menuDisabled={pair.label === 'Solar' && combineSolar}
          menuFooter={
            pair.label === 'Solar' && (
              <SettingCheckbox
                setting="solar"
                settings={chartSettings}
                onChange={onChartSettingsChange}
                // There's nothing to combine with only one showing
                disabled={!pairFuels.every((f) => effectiveFuels.has(f))}
              />
            )
          }
        />
      )
      const dot = pairFuels.map((f) => ({ colour: fuelCodeColour(f), shown: effectiveFuels.has(f) }))
      return [{ button, dot, latest: latestOf(pairFuels) }]
    })
    .sort((a, b) => b.latest - a.latest)

  // Stacked, the fuels are charted as their totals or, as proportions, as their
  // shares of the total generation (the tooltip's), which add up to 100%
  const { chartType } = chartSettings
  const stacked = chartType !== 'line'
  const proportion = chartType === 'proportion'
  // The island's demand is charted over its generation, but not as a share of it
  const demandCharted = demand !== null && !proportion
  const shownDemand = demandCharted && demandShown ? demand : null

  // Hides every fuel, or shows the default ones again once they all are
  const cleared = activeFuels !== null && activeFuels.size === 0
  const clearOrSelectAll = () => onActiveFuelsChange(cleared ? null : new Set())

  // The fuel menu's options, in the buttons' order. A pair's is over one for
  // each of its fuels, as in the tooltip. Solar set to be combined is one option
  // even while it's hidden, so the options don't change as they're picked.
  const bothSolars = [DISTRIBUTED_SOLAR_FUEL_CODE, 'SOL'].every((f) => fuels.includes(f))
  const oneSolar = bothSolars && chartSettings.solar === 'combined'
  const optionIds = seriesFuels.filter((fuel) => !(oneSolar && fuel === DISTRIBUTED_SOLAR_FUEL_CODE))
  const optionFuels = (id: string) => fuelsOf(id, fuels, oneSolar)
  const shownOptions = new Set(optionIds.filter((id) => optionFuels(id).some((f) => effectiveFuels.has(f))))
  const fuelOptions = optionIds
    .flatMap((fuel, i): { option: SeriesMenuOption; latest: number }[] => {
      const pair = oneSolar && fuel === 'SOL' ? undefined : pairOf(fuel)
      if (!pair) {
        const option = { id: fuel, label: fuelLabel(fuel, island), colour: fuelCodeColour(fuel) }
        return [{ option, latest: latestOf(optionFuels(fuel)) }]
      }
      if (optionIds.findIndex((f) => pairOf(f) === pair) !== i) return []
      const parts = pair.parts.map((part) => ({ id: part.fuel, label: part.label, colour: fuelCodeColour(part.fuel) }))
      return [
        {
          option: { id: pair.label, label: pair.label, colour: fuelCodeColour(pair.colourFuel), parts },
          latest: latestOf(parts.map(({ id }) => id)),
        },
      ]
    })
    .sort((a, b) => b.latest - a.latest)
    .map(({ option }) => option)

  function pickFuelOptions(picked: Set<string>) {
    const changed = optionIds.filter((id) => picked.has(id) !== shownOptions.has(id))
    if (changed.length === 0) return
    showFuels(changed.flatMap(optionFuels), new Set(changed.filter((id) => picked.has(id)).flatMap(optionFuels)))
  }

  // The fuel of each wind and solar unit on the island shown, by node
  const curtailableFuelOf = useMemo(
    () =>
      new Map(
        generators
          .filter((gen) => island === 'all' || gen.island === island)
          .flatMap((gen) => gen.units.filter(isCurtailable).map((unit) => [unit.node, unit.fuelCode] as const)),
      ),
    [generators, island],
  )

  // Each shown fuel's curtailment at each of the data's rows, null where it
  // isn't calculated. A fuel that wasn't curtailed at all is left out. Null when none are.
  const shownCurtailed = useMemo(() => {
    if (!curtailment || !data) return null
    const times = data.data.map((row) => row[0] as string)
    const byFuel = CURTAILABLE_FUEL_CODES.filter((fuel) => effectiveFuels.has(fuel))
      .map((fuel) => ({
        fuel,
        values: curtailmentRows(times, curtailment, (node) => curtailableFuelOf.get(node) === fuel),
      }))
      .filter(({ values }) => values.some((value) => value !== null && value > 0))
    return byFuel.length > 0 ? byFuel : null
  }, [curtailment, data, curtailableFuelOf, effectiveFuels])

  // The chart, and the unit its values are in, for its CSV
  const generationChart = useMemo((): { options: Highcharts.Options; unit: DisplayUnit } | null => {
    if (view !== 'generation') return null
    if (!data || !shares || generators.length === 0 || fuels.length === 0 || effectiveFuels.size === 0) return null

    // Each shown series' fuel, and the fuels it charts that are shown
    const shownFuels = seriesFuels.filter(isShown)
    const shownFuelsOf = (fuel: string) => fuelsOf(fuel, fuels, combineSolar).filter((f) => effectiveFuels.has(f))
    // Distributed solar is left out of the tooltip where there's no estimate (see fuelTotalOf)
    const solarValues = distributedSolar?.values ?? []
    const noSolarEstimateMs = new Set(
      data.data.filter((_, r) => solarValues[r] === null).map((row) => nzLocalMs(row[0] as string)),
    )
    const fuelTotal = fuelTotalOf(data, fuelToIndices, hvdc, solarValues, stacked)
    // Each shown series' total at each time: its shown fuels', null where they're all null
    const seriesTotals = (total: typeof fuelTotal, rows: number) =>
      Array.from({ length: rows }, (_, r) =>
        shownFuels.map((fuel) => {
          const totals = shownFuelsOf(fuel).map((f) => total(f, r))
          return totals.every((t) => t === null) ? null : totals.reduce((sum: number, t) => sum + (t ?? 0), 0)
        }),
      )
    const fuelTotals = seriesTotals(fuelTotal, data.data.length)
    // The earlier period's, by its own rows, and its rows' times on the view's axis
    const priorFuelTotal =
      priorFuels &&
      fuelTotalOf(priorFuels.data, priorFuels.fuelToIndices, priorFuels.hvdc, priorFuels.solarValues, stacked)
    const priorTotals = priorFuels && priorFuelTotal ? seriesTotals(priorFuelTotal, priorFuels.data.data.length) : null
    const priorMs = priorFuels?.data.data.map((row) => nzLocalMs(row[0] as string)) ?? []
    const aligned =
      prior && priorTotals
        ? alignPrior(
            priorMs,
            prior.period,
            data.data.map((row) => nzLocalMs(row[0] as string)),
            isAggregate,
          )
        : null
    // The earlier period's renewable share, for the tooltip's change in it
    const priorShares = priorFuels
      ? renewableShares(priorFuels.data, priorFuels.fuelToIndices, priorFuels.solarValues)
      : null
    // The earlier period's demand, for the tooltip's change in it
    const priorDemand =
      shownDemand && priorFuels
        ? demandOf(priorFuels.data, priorFuels.fuelToIndices, priorFuels.hvdc, priorFuels.solarValues)
        : null
    // How far the chart reaches from zero. The demand is within the stack, but
    // reaches past the fuels' lines.
    // The curtailment's stacked on top of the fuels, or its own line.
    const reach = (shownDemand ?? []).reduce(
      (max: number, value) => Math.max(max, value ?? 0),
      chartReach(
        shownCurtailed
          ? fuelTotals.map((totals, r) => [...totals, ...shownCurtailed.map(({ values }) => values[r])])
          : fuelTotals,
        stacked,
      ),
    )
    // Aggregate totals are MWh, charted in GWh unless the columns stay small
    const unit = isAggregate ? energyUnit(reach) : MW_UNIT
    // Live MW reaching past 2 GW is labelled on the axis in GW, which keeps its
    // numbers short. The data and the tooltip stay in MW, alongside the capacities.
    const axisInGW = !isAggregate && !proportion && reach > 2000
    // The total generation at each time, as the tooltip gives it: what's stacked above zero
    const generationOf = (totals: (number | null)[]) =>
      totals.reduce((sum: number, total) => sum + Math.max(total ?? 0, 0), 0)
    const generationTotals = fuelTotals.map(generationOf)
    const priorGeneration = priorTotals?.map(generationOf) ?? []
    const shareOf = (total: number, r: number) => (generationTotals[r] > 0 ? (total / generationTotals[r]) * 100 : 0)

    // Aggregate totals: stacked areas become stacked columns, which already stack
    // negative values (battery charging) separately. Stacked areas don't, so
    // those below zero get a stack of their own. As lines, every fuel is charted
    // from zero, whichever the view.
    const columns = stacked && isAggregate
    const series: Highcharts.SeriesOptionsType[] = shownFuels.map((fuel, f) => {
      const points: [number, number | null][] = data.data.map((row, r) => {
        const total = fuelTotals[r][f]
        return [nzLocalMs(row[0] as string), total === null ? null : proportion ? shareOf(total, r) : total / unit.size]
      })
      const colour = fuelCodeColour(fuel)
      return {
        type: !stacked ? 'line' : columns ? 'column' : 'area',
        // Each fuel's own, so an update in place matches series by fuel rather
        // than by position, which the earlier period's dotted lines can take
        id: fuel,
        name: fuelLabel(fuel, island),
        color: colour,
        // Covers 1px rounding gaps between columns (see nodeChartOptions)
        borderColor: colour,
        stacking: stacked ? 'normal' : undefined,
        stack:
          stacked && !isAggregate
            ? fuel === CHARGING_FUEL_CODE || fuel === HVDC_EXPORT_CODE
              ? 'positive'
              : 'negative'
            : undefined,
        fillOpacity: 0.8,
        lineWidth: stacked ? 1 : 2,
        // withGaps would read every step between aggregate totals as a gap
        data: columns
          ? points.map(([x, y]) => (y === 0 ? { x, y, borderWidth: 0 } : [x, y]))
          : isAggregate
            ? points
            : withGaps(points),
        marker: { enabled: false },
        events: columns ? columnFillEvents(aggregatePeriod) : undefined,
        animation: false,
      }
    })

    // On top of the stack, as the first series are, each fuel's in its colour
    if (shownCurtailed) {
      series.unshift(
        ...shownCurtailed.map(({ fuel, values }) =>
          curtailedSeries({
            points: data.data.map((row, r) => {
              const value = values[r]
              return [nzLocalMs(row[0] as string), value === null ? null : value / unit.size]
            }),
            type: !stacked ? 'line' : columns ? 'column' : 'area',
            stacked,
            stack: isAggregate ? undefined : 'negative',
            aggregatePeriod,
            colour: fuelCodeColour(fuel),
            id: `curtailed-${fuel}`,
            name: curtailedLabel(fuel),
          }),
        ),
      )
    }

    if (shownDemand) {
      series.push(
        demandLine(
          data.data.map((row, r) => {
            const value = shownDemand[r]
            return [nzLocalMs(row[0] as string), value === null ? null : value / unit.size]
          }),
          isAggregate,
        ),
      )
    }

    // The earlier period's dotted lines: stacked, its total generation of the
    // fuels shown, over the stack; as lines, each fuel's. Shares always add up
    // to 100%, so the proportion chart only has it in the tooltip.
    if (aligned && prior && priorTotals) {
      const label = prior.period.label
      if (stacked && !proportion) {
        series.push(
          priorTotalLine({
            name: `Total, ${label}`,
            colour: 'var(--color-reference)',
            data: aligned.points(priorGeneration.map((total) => total / unit.size)),
            aggregate: isAggregate,
          }),
        )
      } else if (!stacked) {
        series.push(
          ...shownFuels.map((fuel, f) =>
            priorLine({
              name: `${fuelLabel(fuel, island)}, ${label}`,
              colour: fuelCodeColour(fuel),
              data: aligned.points(priorTotals.map((totals) => (totals[f] === null ? null : totals[f] / unit.size))),
              aggregate: isAggregate,
            }),
          ),
        )
      }
    }

    // Each time's row of the data, for the tooltip's fuel totals
    const rowByMs = new Map(data.data.map((row, r) => [nzLocalMs(row[0] as string), r]))

    // Build per-timestamp pricing lookup for Otahuhu (NI reference) and Benmore (SI reference).
    // Aggregates have no pricing.
    const otaIdx = data.series.findIndex((s) => s.startsWith('OTA'))
    const benIdx = data.series.findIndex((s) => s.startsWith('BEN'))
    const refPricingByMs = new Map<number, { ota: number | null; ben: number | null }>()
    for (const row of data.pricing ?? []) {
      const ms = nzLocalMs(row[0] as string)
      refPricingByMs.set(ms, {
        ota: otaIdx >= 0 ? ((row[otaIdx + 1] as number) ?? null) : null,
        ben: benIdx >= 0 ? ((row[benIdx + 1] as number) ?? null) : null,
      })
    }

    // Each fuel's units, keyed by the series name shown in the tooltip (fuelLabel)
    // so the shared formatter can look them up per point
    const unitsByName = new Map<string, Unit[]>()
    for (const fuel of fuels) {
      unitsByName.set(fuelLabel(fuel, island), fuelToUnits.get(fuel) ?? [])
    }
    // A fuel's total installed capacity (MSGC) at a time: its units in service then.
    // The HVDC's is its transfer limit the way it's flowing. Distributed solar has
    // no units, so it's the installed capacity that day's estimate is from.
    const hvdcByMs = new Map(hvdc ? data.data.map((row, r) => [nzLocalMs(row[0] as string), hvdc[r]]) : [])
    const capacityAt = (name: string, ms: number) => {
      if (name === fuelLabel(HVDC_IMPORT_CODE, island)) return hvdcByMs.get(ms)?.inLimit ?? 0
      if (name === fuelLabel(HVDC_EXPORT_CODE, island)) return hvdcByMs.get(ms)?.outLimit ?? 0
      if (name === fuelLabel(DISTRIBUTED_SOLAR_FUEL_CODE, island))
        return distributedSolar?.capacityByDate.get(new Date(ms).toISOString().slice(0, 10)) ?? 0
      return (unitsByName.get(name) ?? []).filter((u) => inServiceAt(u, ms)).reduce((sum, u) => sum + u.capacity, 0)
    }

    const options: Highcharts.Options = {
      chart: {
        ...FIT_TO_CONTAINER,
        type: 'area',
        height: null,
        animation: false,
        backgroundColor: 'var(--color-surface)',
        className: columns ? 'aggregate-columns' : undefined, // see index.css
      },
      title: { text: undefined },
      ...timeChartAccessibility(
        `${ISLAND_NAMES[island]} generation by fuel`,
        (proportion
          ? "Each fuel's share of the total generation, stacked"
          : stacked
            ? 'Generation from each fuel, stacked'
            : 'Generation from each fuel') +
          (shownDemand ? ", with the island's demand, its generation plus imports less exports, as a line" : '') +
          (shownCurtailed
            ? `, and how much more ${shownCurtailed.map(({ fuel }) => fuelCodeLabel(fuel).toLowerCase()).join(' and ')} could have generated than ${shownCurtailed.length > 1 ? 'they were' : 'it was'} dispatched to`
            : '') +
          priorDescription(aligned && !proportion ? (prior?.period ?? null) : null),
        aggregatePeriod,
        proportion ? PERCENT_UNIT : unit,
        dataInterval(data.data.map((row) => row[0] as string)),
      ),
      credits: { enabled: false },
      legend: { enabled: false },
      xAxis: {
        type: 'datetime',
        dateTimeLabelFormats: DATETIME_LABEL_FORMATS,
        plotLines: isAggregate ? [] : midnightPlotLines(data.data.map((row) => row[0] as string)),
      },
      yAxis: {
        title: { text: axisInGW ? 'GW' : (proportion ? PERCENT_UNIT : unit).label },
        // A tick at each whole GW, rather than at each half. The axis then stops
        // at the lowest value, so a battery charging doesn't stretch it to -1 GW.
        tickInterval: axisInGW ? 1000 : undefined,
        startOnTick: !axisInGW,
        // The chart is updated in place, which keeps options that are left out,
        // so the formatter is cleared outright when the axis goes back to MW
        labels: {
          formatter: axisInGW
            ? function () {
                return String((this.value as number) / 1000)
              }
            : undefined,
        },
        softMin: 0,
        // The shares' floating point sums can come out a hair over 100
        max: proportion ? 100 : undefined,
        gridLineDashStyle: 'Dash',
      },
      plotOptions: {
        area: {
          lineWidth: 1,
          stacking: 'normal',
          fillOpacity: 0.8,
        },
        column: {
          borderWidth: 1,
          borderRadius: 0,
          pointPadding: 0,
          groupPadding: 0,
          stacking: 'normal',
        },
      },
      tooltip: {
        shared: true,
        useHTML: true,
        formatter: function () {
          const points = this.points ?? []
          const x = this.x
          const time = tooltipTime(x, aggregatePeriod)
          const formatValue = unit.format
          // Each fuel of each point's series, with its generation. That's looked
          // up from the fuel's total, as the proportion chart's points are shares
          // of the total, and a combined series' point is its fuels' added up.
          const r = rowByMs.get(x)
          // The earlier period's row at the same time, whose changes since take
          // the capacity column's place
          const pr = aligned?.indexAt(x)
          const comparing = aligned !== null
          const beforeOf = (fuel: string) => {
            const before = pr === undefined || !priorFuelTotal ? null : priorFuelTotal(fuel, pr)
            return before === null ? null : before / unit.size
          }
          // By the series' id, as the curtailment's isn't a fuel
          const fuelPoints = points.flatMap((p) =>
            shownFuels.includes(String(p.series.options.id))
              ? shownFuelsOf(String(p.series.options.id)).flatMap((fuel) => {
                  const total = r === undefined ? null : fuelTotal(fuel, r)
                  return total === null || (fuel === DISTRIBUTED_SOLAR_FUEL_CODE && noSolarEstimateMs.has(x))
                    ? []
                    : [
                        {
                          name: fuelLabel(fuel, island),
                          colour: fuelCodeColour(fuel),
                          y: total / unit.size,
                          before: beforeOf(fuel),
                        },
                      ]
                })
              : [],
          )
          // The total is what's stacked above zero: the generation, and in an
          // island's views whatever the HVDC brings in. What's below it, a
          // battery charging or the HVDC taking power out, is a share of that
          // too, so the island's exports read as the part of its generation sent away.
          const total = fuelPoints.reduce((sum, p) => sum + Math.max(p.y, 0), 0)

          // The columns after the generation: capacity, live and not compared;
          // the share of the total; then, compared, the change since the earlier period
          const capacityShown = !comparing && !isAggregate
          const changeCell = (text: string | null, style = '') =>
            comparing ? `<td style="${style}${MUTED_CELL}">${text ?? '–'}</td>` : ''
          // A fuel's row: its generation, capacity, share of the total and
          // change. A group's parts are indented, and not bold, to set its heading apart.
          const row = (
            label: string,
            colour: string,
            y: number,
            cap: number,
            before: number | null,
            indent = false,
          ) => {
            const bold = (text: string) => (indent ? text : `<b>${text}</b>`)
            const val = formatValue(y)
            const formatted = y === 0 ? val : bold(val)
            const ratioOfTotal = total > 0 ? y / total : 0
            const percentageStr =
              ratioOfTotal !== 0 ? bold(`${(ratioOfTotal * 100).toFixed(1)}%`) : total > 0 ? '0%' : '–'
            const capCell = capacityShown ? `<td style="${MUTED_CELL}">${cap > 0 ? formatMW(cap) : '–'}</td>` : ''
            const labelStyle = indent ? ' style="padding-left:var(--space-lg)"' : ''
            return (
              `<tr><td${labelStyle}><span style="color:${colour}">●</span> ${label}</td><td> ${formatted}</td>${capCell}` +
              `<td style="padding-left:var(--space-lg)">${percentageStr}</td>` +
              `${changeCell(before !== null ? changeText(y, before, formatValue) : null)}</tr>`
            )
          }

          // Under a wind or grid-scale solar row, what was curtailed, and its
          // share of what the fuel could have generated. Left out where none was.
          const curtailedRow = (p: (typeof fuelPoints)[number]) => {
            const curtailed = shownCurtailed?.find(({ fuel }) => fuelLabel(fuel, island) === p.name)
            const value = r === undefined || !curtailed ? null : curtailed.values[r]
            if (!curtailed || value === null || value <= 0) return ''
            const y = value / unit.size
            const potential = y + Math.max(p.y, 0)
            const colour = fuelCodeColour(curtailed.fuel)
            const rest = (capacityShown ? 1 : 0) + 1 + (comparing ? 1 : 0)
            return (
              `<tr style="color:var(--color-text-muted)"><td style="padding-left:var(--space-lg)">` +
              `<span style="color:${colour}">○</span> Curtailed</td><td> ${formatValue(y)}</td>` +
              `<td colspan="${rest}" style="padding-left:var(--space-lg)">${((y / potential) * 100).toFixed(1)}% of potential</td></tr>`
            )
          }

          // Each group's points, in its parts' order, where two or more are in the tooltip (see TOOLTIP_GROUPS)
          const groups = (combineFossil ? [...TOOLTIP_GROUPS, FOSSIL_TOOLTIP_GROUP] : TOOLTIP_GROUPS)
            .map((group) => ({
              group,
              points: group.parts.flatMap(([name, label]) => {
                const p = fuelPoints.find((p) => p.name === name)
                return p ? [{ p, label }] : []
              }),
            }))
            .filter(({ points }) => points.length > 1)
          const groupOf = (p: (typeof fuelPoints)[number]) =>
            groups.find(({ points }) => points.some((part) => part.p === p))
          // A group's heading and parts take the place of the last of its points
          // in the series' order. That puts Battery at the bottom, where charging is.
          const rows = fuelPoints
            .map((p) => {
              const grouped = groupOf(p)
              if (!grouped) return row(p.name, p.colour, p.y, capacityAt(p.name, x), p.before) + curtailedRow(p)
              if (fuelPoints.filter((s) => groupOf(s) === grouped).pop() !== p) return ''
              const { group, points: parts } = grouped
              const colour = fuelCodeColour(group.colourFuel)
              const partsBefore = parts.every(({ p }) => p.before === null)
                ? null
                : parts.reduce((sum, { p }) => sum + (p.before ?? 0), 0)
              const heading = group.totals
                ? row(
                    group.label,
                    colour,
                    parts.reduce((sum, { p }) => sum + p.y, 0),
                    parts.reduce((sum, { p }) => sum + capacityAt(p.name, x), 0),
                    partsBefore,
                  )
                : `<tr><td><span style="color:${colour}">●</span> ${group.label}</td></tr>`
              return (
                heading +
                parts
                  .map(
                    ({ p, label }) =>
                      row(label, p.colour, p.y, capacityAt(p.name, x), p.before, true) + curtailedRow(p),
                  )
                  .join('')
              )
            })
            .join('')

          const prices = refPricingByMs.get(this.x)
          const priceParts = [
            prices?.ota != null ? `Ōtāhuhu price: <b>$${prices.ota.toFixed(2)}/MWh</b>` : null,
            prices?.ben != null ? `Benmore price: <b>$${prices.ben.toFixed(2)}/MWh</b>` : null,
          ].filter(Boolean)
          const priceRow = priceParts.length > 0 ? `<br/><span>${priceParts.join('<br/>')}</span>` : ''
          // What's compared to, named once at the top, the changes since in its column
          const priorTime = pr === undefined ? null : tooltipTime(priorMs[pr], aggregatePeriod)
          const heading = comparing
            ? `<b>${time}</b> <span style="color:var(--color-text-muted)">compared to ${priorTime ?? prior?.period.label ?? ''}</span>`
            : ''
          const header =
            `<tr><th>${comparing ? '' : time}</th><th>Generation</th>` +
            (capacityShown ? '<th style="padding-left:var(--space-lg)">Capacity</th>' : '') +
            '<th style="padding-left:var(--space-lg)">% of total gen</th>' +
            (comparing ? '<th style="padding-left:var(--space-lg)">Change</th>' : '') +
            '</tr>'
          // The total, the island's demand and its renewable share, below the
          // fuels, each with its change since the earlier period
          const summaryRow = (label: string, value: string, change: string | null, first = false) => {
            const gap = first ? 'padding-top:var(--space-sm);' : ''
            return (
              `<tr><td style="${gap}">${label}</td><td style="${gap}"><b>${value}</b></td>` +
              `${capacityShown ? '<td></td>' : ''}<td></td>${changeCell(change, gap)}</tr>`
            )
          }
          const totalBefore = pr === undefined ? null : priorGeneration[pr] / unit.size
          const inUnit = (value: number | null | undefined) => (value == null ? null : value / unit.size)
          const demandNow = inUnit(r === undefined ? null : shownDemand?.[r])
          const demandBefore = inUnit(pr === undefined ? null : priorDemand?.[pr])
          const renewableNow = r === undefined ? null : shares[r].percent
          const renewableBefore = pr === undefined || !priorShares ? null : priorShares[pr].percent
          const summary =
            summaryRow(
              'Total',
              formatValue(total),
              totalBefore === null ? null : changeText(total, totalBefore, formatValue),
              true,
            ) +
            (demandNow === null
              ? ''
              : summaryRow(
                  DEMAND,
                  formatValue(demandNow),
                  demandBefore === null ? null : changeText(demandNow, demandBefore, formatValue),
                )) +
            (renewableNow === null
              ? ''
              : summaryRow(
                  'Renewable',
                  formatRenewablePercent(renewableNow),
                  renewableBefore === null ? null : pointsChange(renewableNow, renewableBefore, 0, '%'),
                ))
          // Kept to one line a row, as the longer labels would otherwise wrap the table on a narrow panel
          return `${heading}<table style="white-space:nowrap">${header}${rows}${summary}</table>${priceRow}`
        },
      },
      // Each in its place, which is the order they stack in. The fuels are
      // matched by id when the chart's updated in place, and one shown again
      // would otherwise be added after the rest, at the bottom of the stack.
      series: series.map((s, index) => ({ ...s, index })),
    }
    return { options, unit: proportion ? PERCENT_UNIT : unit }
  }, [
    view,
    data,
    shares,
    generators,
    fuels,
    seriesFuels,
    combineSolar,
    combineFossil,
    fuelToIndices,
    fuelToUnits,
    effectiveFuels,
    isShown,
    isAggregate,
    aggregatePeriod,
    island,
    hvdc,
    distributedSolar,
    shownDemand,
    shownCurtailed,
    stacked,
    proportion,
    prior,
    priorFuels,
  ])

  // The renewable share over time, with the earlier period's to compare
  const renewablesChart = useMemo(() => {
    if (view !== 'renewables' || !data || !shares || generators.length === 0) return null
    const priorShares =
      prior && priorFuels ? renewableShares(priorFuels.data, priorFuels.fuelToIndices, priorFuels.solarValues) : null
    const priorMs = priorFuels?.data.data.map((row) => nzLocalMs(row[0] as string)) ?? []
    return renewableChartOptions({
      data,
      shares,
      place: ISLAND_NAMES[island],
      aggregatePeriod,
      prior:
        prior && priorShares
          ? {
              period: prior.period,
              shares: priorShares,
              ms: priorMs,
              aligned: alignPrior(
                priorMs,
                prior.period,
                data.data.map((row) => nzLocalMs(row[0] as string)),
                isAggregate,
              ),
            }
          : null,
    })
  }, [view, data, shares, generators, island, aggregatePeriod, isAggregate, prior, priorFuels])

  // The fuels' menu, on its own in a narrow panel's toolbar, or for the buttons that don't fit in a wider one's
  const fuelMenu = {
    name: 'Fuels',
    options: fuelOptions,
    shown: shownOptions,
    onChange: pickFuelOptions,
    onIsolate: (ids: string[]) => isolateFuels(ids.flatMap(optionFuels)),
    filtered: activeFuels !== null,
    cleared,
    onClear: clearOrSelectAll,
    footer: bothSolars && (
      <SettingCheckbox
        setting="solar"
        label="Combine solar"
        settings={chartSettings}
        onChange={onChartSettingsChange}
        // There's nothing to combine with only one showing
        disabled={![DISTRIBUTED_SOLAR_FUEL_CODE, 'SOL'].every((f) => effectiveFuels.has(f))}
      />
    ),
  }

  const chart = view === 'renewables' ? renewablesChart : generationChart
  const chartOptions = chart?.options ?? null

  // On the narrowest panels the title is cut short to keep the picker's ▾ in view
  const header = (
    <div style={{ display: 'flex', minWidth: 0 }}>
      <TitleButton onClick={() => setPickerOpen(true)}>
        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>NZ Grid Generation</span>
      </TitleButton>
    </div>
  )

  return (
    <Panel
      {...panel}
      visible={visible}
      header={header}
      status={lastUpdated}
      links={[
        { label: 'Analysis', href: ANALYSIS_PATH },
        { label: 'Pipeline', onClick: () => onPipelineOpenChange(true) },
      ]}
    >
      <Suspense fallback={null}>
        {visible && pickerOpen && (
          <NodePickerModal
            generators={generators}
            substations={substations}
            onSelect={(node) => {
              onNodeSelect(node)
              setPickerOpen(false)
            }}
            onClose={() => setPickerOpen(false)}
          />
        )}
        {visible && pipelineOpen && <PipelineModal onClose={() => onPipelineOpenChange(false)} />}
      </Suspense>

      {/* Island, dates and fuels toolbar */}
      <PanelToolbar layout={toolbar}>
        {!national && (
          <>
            <ToggleGroup
              compact={toolbar.compactLead}
              short={toolbar.shortLabels}
              ariaLabel="Island"
              options={(['all', 'NI', 'SI'] as const).map((opt) => ({
                key: opt,
                label: opt === 'all' ? 'All' : opt === 'NI' ? 'North Island' : 'South Island',
                menuLabel: opt === 'all' ? 'All islands' : undefined,
                shortLabel: opt === 'all' ? 'NZ' : opt,
                active: island === opt,
                onClick: () => setIsland(opt),
              }))}
            />
            {!toolbar.compactLead && <div className="divider" />}
          </>
        )}
        {narrow && view === 'generation' && (
          <SeriesMenu
            {...fuelMenu}
            options={[...(demandCharted ? [{ id: DEMAND, label: DEMAND, colour: DEMAND_COLOUR }] : []), ...fuelOptions]}
            shown={new Set([...(shownDemand ? [DEMAND] : []), ...shownOptions])}
            onChange={(picked) => {
              if (demandCharted) setDemandShown(picked.has(DEMAND))
              pickFuelOptions(picked)
            }}
            // Demand's isn't a fuel to show alone
            onIsolate={(ids) => {
              if (!ids.includes(DEMAND)) fuelMenu.onIsolate(ids)
            }}
            filtered={fuelMenu.filtered || (demandCharted && !demandShown)}
            iconOnly={toolbar.shortLabels}
          />
        )}
        <DateControls
          dateMode={dateMode}
          picker={datePicker}
          compare={compare}
          onCompareChange={onCompareChange}
          layout={toolbar}
          loading={dataLoading || waitingForSolar || priorLoading || curtailmentLoading}
          error={dataError}
          priorError={priorError}
          empty={!data}
          national={national}
        />
        {/* The renewable share is of every fuel, whichever are shown, so it has no buttons for them */}
        {!narrow && view === 'generation' && fuelButtons.length > 0 && (
          <SeriesButtonRow
            lead={
              demandCharted
                ? [
                    <SeriesButton
                      key="demand"
                      colour={DEMAND_COLOUR}
                      active={demandShown}
                      onClick={() => setDemandShown(!demandShown)}
                    >
                      {DEMAND}
                    </SeriesButton>,
                    <div key="divider" className="divider" />,
                  ]
                : []
            }
            leadWidth={demandCharted ? 95 : 0}
            items={fuelButtons}
            noun="fuels"
            menu={fuelMenu}
            layout={toolbar}
          />
        )}
        <ChartTools
          collapsed={toolbar.collapseTools}
          download={{ options: chartOptions, unit: chart?.unit, period: aggregatePeriod }}
          settings={{
            settings: chartSettings,
            onChange: onChartSettingsChange,
            // The renewables chart doesn't follow them
            offered:
              view === 'renewables'
                ? []
                : curtailedCharted
                  ? ['chartType', 'fossil', 'curtailed']
                  : ['chartType', 'fossil'],
          }}
          renewables={{
            shown: view === 'renewables',
            onChange: (shown) => setView(shown ? 'renewables' : 'generation'),
          }}
        />
      </PanelToolbar>

      {/* Chart area */}
      <div style={{ paddingTop: 'var(--space-md)', flex: 1, minHeight: 0, height: '100%' }}>
        {chartOptions && <MissingDaysNotice days={missingDays} />}
        {prior && priorFuels && chartOptions && (
          <CompareLegend
            dateMode={dateMode}
            period={prior.period}
            note={
              view === 'renewables'
                ? undefined
                : chartType === 'proportion'
                  ? 'in the tooltip'
                  : chartType === 'line'
                    ? 'each fuel'
                    : undefined
            }
          />
        )}
        {(dataLoading || waitingForSolar) && !data && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: 500,
              color: 'var(--color-text-muted)',
            }}
          >
            Loading…
          </div>
        )}
        {dataError && !data && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: 500,
              color: 'var(--color-danger)',
            }}
          >
            Failed to load data
          </div>
        )}
        {!chartOptions && !dataLoading && !waitingForSolar && !dataError && missingDays.length > 0 && (
          <MissingDaysMessage days={missingDays} height={500} />
        )}
        {chartOptions && (
          <HighchartsReact
            key={`${String(panel.expanded)}-${aggregatePeriod ?? 'live'}-${view === 'renewables' ? view : chartType}`}
            highcharts={Highcharts}
            options={chartOptions}
            containerProps={CHART_CONTAINER_PROPS}
          />
        )}
      </div>
    </Panel>
  )
}

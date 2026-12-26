import { useState, useMemo, useEffect, useCallback } from 'react'
import type Highcharts from 'highcharts'
import type { RecentData, SubstationNode, Unit } from '../types'
import { useDefinitions } from '../hooks/useDefinitions'
import { useCodeSelection, useNodeData, usePriorNodeData } from '../hooks/useNodeData'
import { alignPrior, priorDescription, priorLine, priorSection } from '../utils/compareChart'
import { CompareLegend } from './CompareMenu'
import {
  chartKind,
  useDistributedSolar,
  useDistributedSolarEnergy,
  useShownWithSolar,
} from '../hooks/useDistributedSolar'
import { SUBSTATION_SOLAR } from '../featureFlags'
import {
  busLabel,
  chartReach,
  dataInterval,
  isGeneratorCode,
  substationCodes,
  timeChartAccessibility,
  tooltipTime,
  unitOfCode,
} from '../utils/chart'
import type { ChartData } from '../utils/chart'
import { codeOf, nodeChartOptions, nodeTooltipRow, PRICE_COLUMN, pricesByTime, hasPrices } from '../utils/nodeChart'
import { tooltipHtml } from '../utils/tooltipHtml'
import { DISTRIBUTED_SOLAR_FUEL_CODE, fuelCodeColour, fuelCodeLabel, fuelColour, voltageColour } from '../utils/colours'
import {
  distributedSolarAt,
  distributedSolarEnergy,
  observedSolar,
  solarPeriodNote,
  solarSoFar,
} from '../utils/distributedSolar'
import { columnFormat, energyUnit, MW_UNIT } from '../utils/format'
import type { DisplayUnit } from '../utils/format'
import { nzLocalMs, nzNowMs, todayNZ } from '../utils/time'
import { unitLabel } from '../utils/generators'
import { substationsOf, substationsTitle } from '../utils/substations'
import SeriesButtonRow, { hasSeriesMenu, SeriesButton } from './SeriesButtonRow'
import SeriesMenu from './SeriesMenu'
import { useLastUpdated } from '../hooks/useLastUpdated'
import { useCompactWhenOverflowing } from '../hooks/useCompactWhenOverflowing'
import { useDateRangePicker } from '../hooks/useDateRangePicker'
import { useToolbarLayout } from '../hooks/useToolbarLayout'
import Panel, { hasHeaderMenu, PanelToolbar } from './Panel'
import ChartTools from './ChartTools'
import DateControls, { dateControlsKey } from './DateControls'
import { NodeChart, NodeTitle } from './NodePanelParts'
import type { NodePanelProps } from './NodePanelParts'

const TOTAL = 'Total'
const TOTAL_COLOUR = 'var(--color-reference)'
const SOLAR = fuelCodeLabel(DISTRIBUTED_SOLAR_FUEL_CODE)
const SOLAR_COLOUR = fuelCodeColour(DISTRIBUTED_SOLAR_FUEL_CODE)
const DEMAND_WITH_SOLAR = `Demand + ${SOLAR}`
// The series that aren't codes, which the tooltip lists apart from them
const EXTRA_SERIES = [TOTAL, SOLAR, DEMAND_WITH_SOLAR]

// The data has a substation's load as negative generation
const toLoad = (value: number) => -value

// A bus code's voltage colour (see busLabel for the code's parts)
function busColour(code: string): string {
  return voltageColour(code.length >= 4 ? parseInt(code.slice(-4, -1), 10) : NaN)
}

// The substation's load at each time, over every code charted, shown or not
function totalLoads({ rows, codes }: ChartData): number[] {
  return rows.map((row) => codes.reduce((sum, code) => sum + toLoad(row[code] as number), 0))
}

// The substation's demand at each time: its buses' load, without the
// generators that Total nets off it
function demandLoads({ rows, codes }: ChartData): number[] {
  return totalLoads({ rows, codes: codes.filter((code) => !isGeneratorCode(code)) })
}

// The Total line, its loads divided by unitSize to chart them in the panel's unit
function totalSeries(
  { rows }: ChartData,
  loads: number[],
  visible: boolean,
  unitSize: number,
): Highcharts.SeriesLineOptions {
  return {
    type: 'line',
    name: TOTAL,
    visible,
    color: TOTAL_COLOUR,
    lineWidth: 2,
    zIndex: 5,
    data: rows.map((row, i) => [nzLocalMs(row.time), loads[i] / unitSize]),
    marker: { enabled: false },
    animation: false,
  }
}

// The distributed solar estimated at the substation, charted above 0 (unlike
// its generators, which are negative load), and a dashed line adding it back
// onto the demand (see demandLoads): the demand there would be without it. Both are left off where
// there's no estimate.
function distributedSolarSeries(
  { rows }: ChartData,
  solar: (number | null)[],
  demand: number[],
  shown: { solar: boolean; demand: boolean },
  unitSize: number,
): Highcharts.SeriesLineOptions[] {
  const points = (value: (estimate: number, i: number) => number) =>
    rows.map((row, i): [number, number | null] => {
      const estimate = solar[i]
      return [nzLocalMs(row.time), estimate === null ? null : value(estimate, i) / unitSize]
    })
  return [
    {
      type: 'line',
      name: SOLAR,
      visible: shown.solar,
      color: SOLAR_COLOUR,
      data: points((estimate) => estimate),
      marker: { enabled: false },
      animation: false,
    },
    {
      type: 'line',
      name: DEMAND_WITH_SOLAR,
      visible: shown.demand,
      color: TOTAL_COLOUR,
      dashStyle: 'Dash',
      lineWidth: 2,
      zIndex: 5,
      data: points((estimate, i) => demand[i] + estimate),
      marker: { enabled: false },
      animation: false,
    },
  ]
}

interface Props extends NodePanelProps {
  node: SubstationNode
}

// A substation's load by bus, and the generators connected there, or several
// substations' together
export default function SubstationPanel({
  node,
  onClear,
  dateMode,
  onDateModeChange,
  compare,
  onCompareChange,
  prior,
  recentData,
  loading,
  error,
  missingDays,
  onNodeChange,
  ...panel
}: Props) {
  const substations = useMemo(() => substationsOf(node), [node])
  const multiple = substations.length > 1
  const title = substationsTitle(substations)
  const siteIds = useMemo(() => substations.map((s) => s.siteId), [substations])
  // Keys this selection's charts and solar estimate apart from another's
  const siteKey = siteIds.join(',')
  const { generators } = useDefinitions()
  const lastUpdated = useLastUpdated(recentData, dateMode)
  // The title shrinks, and the toolbar collapses to dropdowns, when too narrow
  const [headerRef, compactHeader] = useCompactWhenOverflowing<HTMLDivElement>(title)
  // A narrow panel's header menu has Clear, rather than the title
  const headerMenu = hasHeaderMenu(panel)

  const unitFor = useCallback(
    (code: string): Unit | null => {
      if (!isGeneratorCode(code)) return null
      for (const gen of generators) {
        const unit = gen.units.find((u) => u.node === code)
        if (unit) return unit
      }
      return null
    },
    [generators],
  )

  // Buses first, by substation, then generators alphabetically by name
  const getCodes = useCallback(
    (recent: RecentData) => {
      const codes = [...new Set(substations.flatMap((s) => substationCodes(recent, s.siteId)))]
      const genName = (code: string) => {
        const unit = unitFor(code)
        return unit ? unitLabel(unit) : code
      }
      return [
        ...codes.filter((c) => !isGeneratorCode(c)),
        ...codes
          .filter(isGeneratorCode)
          .sort((a, b) => genName(a).localeCompare(genName(b), undefined, { numeric: true })),
      ]
    },
    [substations, unitFor],
  )

  const {
    aggregatePeriod,
    isAggregate,
    allCodes,
    chartData: loadedChartData,
    loading: dataLoading,
    error: dataError,
  } = useNodeData({
    dateMode,
    recentData,
    loading,
    error,
    queryNodes: siteIds,
    getCodes,
  })
  const { effectiveCodes, setActiveCodes, toggleCode } = useCodeSelection(allCodes, node)
  // The earlier period the view's compared with, charted as dotted lines
  const priorNode = usePriorNodeData(prior, dateMode, { queryNodes: siteIds, getCodes })
  const priorChartData = prior && priorNode.chartData

  // With several substations, each bus is named with its substation's. The
  // generators' units are named with theirs already.
  const labelFor = useCallback(
    (code: string) => {
      const unit = unitFor(code)
      if (unit) return unitLabel(unit)
      if (isGeneratorCode(code)) return unitOfCode(code)
      const bus = busLabel(code, allCodes)
      const site = multiple ? substations.find((s) => code.startsWith(s.siteId)) : undefined
      return site ? `${site.description} ${bus}` : bus
    },
    [unitFor, allCodes, multiple, substations],
  )

  const colourFor = useCallback(
    (code: string) => {
      const unit = unitFor(code)
      return unit ? fuelColour(unit.fuel) : busColour(code)
    },
    [unitFor],
  )

  const hasGenerators = allCodes.some(isGeneratorCode)
  const generatorsShown = hasGenerators && [...effectiveCodes].some(isGeneratorCode)

  // The distributed solar estimated at the substations: its MW at each of the
  // chart's times, up to where it turns to the forecast (see observedSolar), or
  // on the aggregate views its MWh in each period (and the periods, for the
  // tooltip's note on the period so far), with today's so far up to the same
  // point added to the period so far, null where there's no estimate. Null
  // when it has none in the view, or the flag is off. The panel is only
  // rendered while it's showing, so that's all it waits on. The data is
  // charted with it, rather than it following a moment later, unless it's slow
  // (see useShownWithSolar).
  const solarProduction = useDistributedSolar(dateMode, SUBSTATION_SOLAR)
  const solarTotals = useDistributedSolarEnergy(dateMode, SUBSTATION_SOLAR)
  const { shown, waiting: waitingForSolar } = useShownWithSolar(
    { chartData: loadedChartData, solarDays: solarProduction.days, solarEnergy: solarTotals.files },
    `${siteKey} ${JSON.stringify(dateMode)}`,
    chartKind(dateMode, siteKey),
    SUBSTATION_SOLAR,
    !dataLoading,
    solarProduction.loaded && solarTotals.loaded,
  )
  const chartData = shown?.chartData ?? null
  const solarDays = shown?.solarDays
  const solarEnergy = shown?.solarEnergy
  const solarEstimate = useMemo(() => {
    const atSubstation = (gxp: string) => siteIds.includes(gxp)
    if (!chartData || !solarDays || !solarEnergy) return null
    if (isAggregate) {
      if (!solarEnergy.some((file) => file.series.some(atSubstation))) return null
      const today = todayNZ()
      const energy = distributedSolarEnergy(
        solarEnergy,
        atSubstation,
        today,
        solarSoFar(solarDays, today, nzNowMs(), atSubstation, true),
      )
      const periods = chartData.rows.map((row) => energy.get(row.time.slice(0, 10)))
      const values = periods.map((period) => period?.mwh ?? null)
      return values.some((v) => v !== null) ? { values, periods } : null
    }
    if (!solarDays.some((day) => day.gxps.some((g) => atSubstation(g.gxp)))) return null
    const times = chartData.rows.map((row) => nzLocalMs(row.time))
    const values = observedSolar(solarDays, times, distributedSolarAt(solarDays, times, atSubstation))
    return values.some((v) => v !== null) ? { values, periods: [] } : null
  }, [chartData, isAggregate, solarDays, solarEnergy, siteIds])
  const solar = solarEstimate?.values ?? null
  const hasSolar = solar !== null

  // A lone code's Total would just repeat it
  const hasTotal = allCodes.length > 1
  // Until the user toggles it, Total shows only when the substation has
  // generators, or distributed solar: with no generators, Total is the demand
  // the dashed line adds the estimate to. Compared with an earlier period, it
  // shows too, as the line the earlier one's is charted for.
  const [totalToggled, setTotalToggled] = useState<boolean | null>(null)
  const totalByDefault = hasGenerators || hasSolar || prior !== null
  const totalShown = hasTotal && (totalToggled ?? totalByDefault)
  const [solarToggled, setSolarToggled] = useState<boolean | null>(null)
  const solarShown = hasSolar && (solarToggled ?? true)
  const [solarDemandToggled, setSolarDemandToggled] = useState<boolean | null>(null)
  const solarDemandShown = hasSolar && (solarDemandToggled ?? true)
  useEffect(() => {
    setTotalToggled(null)
    setSolarToggled(null)
    setSolarDemandToggled(null)
  }, [node])
  const extrasShown = [totalShown, solarShown, solarDemandShown].filter(Boolean).length

  // Turns Total, distributed solar and the dashed demand line all on or all off
  function setExtrasToggled(shown: boolean) {
    setTotalToggled(shown)
    setSolarToggled(shown)
    setSolarDemandToggled(shown)
  }

  // Deselects every generator, or selects them all again. If no buses are
  // selected either, hiding falls back to all buses so the chart isn't empty.
  // The Total line includes the generators, so it's switched with them.
  function toggleGenerators() {
    const buses = [...effectiveCodes].filter((c) => !isGeneratorCode(c))
    if (!generatorsShown) {
      setActiveCodes(new Set([...buses, ...allCodes.filter(isGeneratorCode)]))
    } else {
      const remaining = buses.length > 0 ? buses : allCodes.filter((c) => !isGeneratorCode(c))
      if (remaining.length === 0) return
      setActiveCodes(new Set(remaining))
    }
    setTotalToggled(!generatorsShown)
  }

  // As on the grid overview: Clear deselects every series, Total included, and
  // once nothing is selected it becomes Select all, which turns them all on.
  const nothingSelected = effectiveCodes.size === 0 && extrasShown === 0
  function clearOrSelectAll() {
    setActiveCodes(nothingSelected ? null : new Set())
    setExtrasToggled(nothingSelected)
  }

  // Clicking the only series showing selects them all again, as Select all does
  const onlyOneShown = effectiveCodes.size + extrasShown === 1
  function selectAll() {
    setActiveCodes(null)
    setExtrasToggled(true)
  }
  function toggleExtra(shown: boolean, setToggled: (shown: boolean) => void) {
    if (shown && onlyOneShown) selectAll()
    else setToggled(!shown)
  }
  function toggleUnit(code: string) {
    if (effectiveCodes.has(code) && onlyOneShown) selectAll()
    else toggleCode(code, extrasShown > 0)
  }

  // Shift-click shows one series alone, or the generators: codes, or one of EXTRA_SERIES with no codes
  function isolate(series: string | string[]) {
    const alone = [series].flat()
    setActiveCodes(new Set(alone.filter((s) => !EXTRA_SERIES.includes(s))))
    setTotalToggled(alone.includes(TOTAL))
    setSolarToggled(alone.includes(SOLAR))
    setSolarDemandToggled(alone.includes(DEMAND_WITH_SOLAR))
  }

  // The chart, and the unit its values are in, for its CSV
  const chart = useMemo((): { options: Highcharts.Options; unit: DisplayUnit } | null => {
    if (!chartData) return null

    const prices = pricesByTime(isAggregate ? null : recentData, chartData.codes)
    const priced = hasPrices(prices)

    // Aggregate totals are MWh, charted in GWh unless the lines stay low
    const totals = hasTotal ? totalLoads(chartData) : []
    const demand = demandLoads(chartData)
    const shownCodes = chartData.codes.filter((code) => effectiveCodes.has(code))
    const unit = isAggregate
      ? energyUnit(
          chartReach(
            chartData.rows.map((row, i) => [
              ...shownCodes.map((code) => row[code] as number),
              ...(totalShown ? [totals[i]] : []),
              ...(solarShown ? [solar[i] ?? 0] : []),
              ...(solarDemandShown ? [demand[i] + (solar[i] ?? 0)] : []),
            ]),
            false,
          ),
        )
      : MW_UNIT

    // The earlier period's lines: its Total, or with three or fewer series
    // showing (or Total hidden), each series it shares with the view. Each
    // has its load at each earlier row, and the view's at each of its own.
    const twinEach = shownCodes.length + (totalShown ? 1 : 0) <= 3 || !totalShown
    const viewMs = chartData.rows.map((row) => nzLocalMs(row.time))
    const priorMs = priorChartData?.rows.map((row) => nzLocalMs(row.time)) ?? []
    const aligned = prior && priorChartData ? alignPrior(priorMs, prior.period, viewMs, isAggregate) : null
    const twins = !priorChartData
      ? []
      : [
          ...(totalShown
            ? [{ name: TOTAL, colour: TOTAL_COLOUR, before: totalLoads(priorChartData), now: totals }]
            : []),
          ...(!twinEach
            ? []
            : shownCodes
                .filter((code) => priorChartData.codes.includes(code))
                .map((code) => ({
                  name: labelFor(code),
                  colour: colourFor(code),
                  before: priorChartData.rows.map((row) => toLoad(row[code] as number)),
                  now: chartData.rows.map((row) => toLoad(row[code] as number)),
                }))),
        ]
    const priorSeries =
      aligned && prior
        ? twins.map((twin) =>
            priorLine({
              name: `${twin.name}, ${prior.period.label}`,
              colour: twin.colour,
              data: aligned.points(twin.before.map((load) => load / unit.size)),
              aggregate: isAggregate,
              lineWidth: twin.name === TOTAL ? 2 : 1.5,
            }),
          )
        : []
    const rowByMs = new Map(viewMs.map((ms, i) => [ms, i]))

    const options = nodeChartOptions({
      chartData,
      aggregatePeriod,
      effectiveCodes,
      type: 'line',
      labelFor,
      colourFor,
      transformValue: (value) => toLoad(value) / unit.size,
      extraSeries: [
        ...(hasTotal ? [totalSeries(chartData, totals, totalShown, unit.size)] : []),
        ...(solar
          ? distributedSolarSeries(chartData, solar, demand, { solar: solarShown, demand: solarDemandShown }, unit.size)
          : []),
        ...priorSeries,
      ],
      yAxis: {
        title: { text: `Load (${unit.label})` },
        softMin: 0,
        gridLineDashStyle: 'Dash',
      },
      tooltipFormatter: function () {
        const points = (this.points ?? []).filter((p) => !EXTRA_SERIES.includes(p.series.name))
        const isGenerator = (p: Highcharts.Point) => isGeneratorCode(codeOf(p, chartData.codes) ?? '')
        const buses = points.filter((p) => !isGenerator(p))
        // The estimate isn't part of the substation's load, so it's listed after the total
        const solarPoints = (this.points ?? []).filter(
          (p) => p.series.name === SOLAR || p.series.name === DEMAND_WITH_SOLAR,
        )
        const total = points.reduce((sum, p) => sum + (p.y ?? 0), 0)
        // A bus on its own is the panel's title, so it isn't named again
        const onlyName = points.length === 1 && buses.length === 1 ? 'Load' : undefined
        // The earlier period's values at the same time, and how they've changed
        const r = rowByMs.get(this.x)
        const p = aligned?.indexAt(this.x)
        const earlier = twins.map((twin) => ({
          name: (twins.length === 1 && onlyName) || twin.name,
          colour: twin.colour,
          before: p === undefined ? null : twin.before[p] / unit.size,
          now: r === undefined ? null : twin.now[r] / unit.size,
        }))
        const formatValue = columnFormat([
          total,
          ...[...points, ...solarPoints].map((point) => point.y ?? 0),
          ...earlier.map(({ before }) => before ?? 0),
        ])
        const context = { codes: chartData.codes, prices: prices.get(this.x), priced, formatValue }
        return tooltipHtml({
          title: tooltipTime(this.x, aggregatePeriod),
          columns: [unit.label, ...(priced ? [PRICE_COLUMN] : [])],
          sections: [
            { rows: buses.map((point) => nodeTooltipRow(point, context, onlyName)) },
            { heading: 'Generation', rows: points.filter(isGenerator).map((point) => nodeTooltipRow(point, context)) },
            {
              rows: points.length > 1 ? [{ name: TOTAL, cells: [formatValue(total), ...(priced ? [null] : [])] }] : [],
            },
            {
              heading: 'Estimate',
              rows: solarPoints.map((point) => nodeTooltipRow(point, context)),
              note: solarPoints.length > 0 ? solarPeriodNote(solarEstimate?.periods[solarPoints[0].index]) : null,
            },
            priorSection(p === undefined ? undefined : priorMs[p], earlier, formatValue, aggregatePeriod),
          ],
        })
      },
      accessibility: timeChartAccessibility(
        `${title} load`,
        (hasGenerators ? 'Load on each bus, with generation as negative load' : 'Load on each bus') +
          (solar
            ? ", and embedded solar estimated from the weather, both on its own and added back onto the buses' load"
            : '') +
          priorDescription(priorSeries.length > 0 ? (prior?.period ?? null) : null),
        aggregatePeriod,
        unit,
        dataInterval(chartData.rows.map((row) => row.time)),
      ),
    })
    return { options, unit }
  }, [
    chartData,
    effectiveCodes,
    labelFor,
    colourFor,
    recentData,
    hasTotal,
    totalShown,
    solar,
    solarEstimate,
    solarShown,
    solarDemandShown,
    isAggregate,
    aggregatePeriod,
    title,
    hasGenerators,
    prior,
    priorChartData,
  ])
  const chartOptions = chart?.options ?? null

  // Which lines the earlier period's charted for, for the legend
  const priorShownCodes = allCodes.filter((code) => effectiveCodes.has(code)).length
  const priorNote = totalShown && priorShownCodes + 1 > 3 ? `${TOTAL} only` : undefined

  // The lines that aren't a bus's or generator's
  const extras = [
    ...(hasTotal ? [{ id: TOTAL, colour: TOTAL_COLOUR, shown: totalShown, setToggled: setTotalToggled }] : []),
    ...(hasSolar
      ? [
          {
            id: DEMAND_WITH_SOLAR,
            colour: TOTAL_COLOUR,
            shown: solarDemandShown,
            setToggled: setSolarDemandToggled,
          },
          { id: SOLAR, colour: SOLAR_COLOUR, shown: solarShown, setToggled: setSolarToggled },
        ]
      : []),
  ]
  const extraButtons = extras.map(({ id, colour, shown, setToggled }) => ({
    button: (
      <SeriesButton
        key={id}
        colour={colour}
        active={shown}
        onClick={() => toggleExtra(shown, setToggled)}
        onIsolate={() => isolate(id)}
      >
        {id}
      </SeriesButton>
    ),
    dot: [{ colour, shown }],
  }))

  // The generators toggle and Total lead the buttons that can go behind the
  // menu, which start with the distributed solar's
  const leadButtons = [
    ...(hasGenerators
      ? [
          <button
            key="generators"
            onClick={toggleGenerators}
            className={`series-button series-button--neutral hit-area${generatorsShown ? ' is-active' : ''}`}
          >
            {generatorsShown ? 'Hide generators' : 'Show generators'}
          </button>,
        ]
      : []),
    ...(hasTotal ? [extraButtons[0].button, <div key="divider" className="divider" />] : []),
  ]
  const leadWidth = (hasGenerators ? 125 : 0) + (hasTotal ? 80 : 0)

  // One code is the only line it could be, but for the distributed solar's
  const unitCodes = allCodes.length > 1 ? allCodes : []
  const solarButtons = extraButtons.slice(hasTotal ? 1 : 0)
  const seriesButtons = [
    ...solarButtons,
    ...unitCodes.map((code, i) => {
      const colour = colourFor(code)
      const shown = effectiveCodes.has(code)
      const button = (
        <SeriesButton
          key={code}
          colour={colour}
          active={shown}
          onClick={() => toggleUnit(code)}
          onIsolate={() => isolate(code)}
        >
          {labelFor(code)}
        </SeriesButton>
      )
      // The buses come first; a divider leads the first generator, and the first
      // bus after the distributed solar buttons
      const divided = i === 0 ? solarButtons.length > 0 : isGeneratorCode(code) && !isGeneratorCode(unitCodes[i - 1])
      return {
        button: divided ? (
          <div key={code} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <div className="divider" />
            {button}
          </div>
        ) : (
          button
        ),
        dot: [{ colour, shown }],
      }
    }),
  ]

  // Every line in the menu, the generators under one option for them all
  const codeOption = (code: string) => ({ id: code, label: labelFor(code), colour: colourFor(code) })
  const generatorOptions = unitCodes.filter(isGeneratorCode).map(codeOption)
  const seriesMenu = {
    name: 'Series',
    options: [
      ...extras.map(({ id, colour }) => ({ id, label: id, colour })),
      ...unitCodes.filter((code) => !isGeneratorCode(code)).map(codeOption),
      ...(generatorOptions.length > 1
        ? [{ id: 'generators', label: 'Generators', colour: generatorOptions[0].colour, parts: generatorOptions }]
        : generatorOptions),
    ],
    shown: new Set([
      ...extras.filter(({ shown }) => shown).map(({ id }) => id),
      ...unitCodes.filter((code) => effectiveCodes.has(code)),
    ]),
    onChange: pickSeries,
    onIsolate: isolate,
    filtered:
      unitCodes.some((code) => !effectiveCodes.has(code)) ||
      extras.some(({ id, shown }) => shown !== (id === TOTAL ? totalByDefault : true)),
    cleared: nothingSelected,
    // A lone code always shows
    onClear: unitCodes.length > 0 ? clearOrSelectAll : undefined,
  }

  function pickSeries(picked: Set<string>) {
    // Hiding the only one showing shows them all, as its button does
    if (picked.size === 0) return selectAll()
    for (const { id, shown, setToggled } of extras) if (picked.has(id) !== shown) setToggled(picked.has(id))
    if (unitCodes.some((code) => picked.has(code) !== effectiveCodes.has(code)))
      setActiveCodes(new Set(unitCodes.filter((code) => picked.has(code))))
  }

  const narrow = hasSeriesMenu(panel, leadWidth)
  const toolbar = useToolbarLayout(`${narrow} ${leadWidth} ${seriesButtons.length} ${dateControlsKey(dateMode)}`)
  const datePicker = useDateRangePicker(dateMode, onDateModeChange, toolbar.compactDates)

  const header = (
    // Past two, the title names only the first, so the line under it names them all
    <NodeTitle
      node={node}
      title={title}
      compact={compactHeader}
      onNodeChange={onNodeChange}
      onClear={headerMenu ? undefined : onClear}
      subtitle={substations.length > 2 ? substations.map((s) => s.description).join(', ') : undefined}
    />
  )

  return (
    <Panel
      {...panel}
      header={header}
      headerRef={headerRef}
      status={compactHeader ? null : lastUpdated}
      menuItems={headerMenu ? [{ label: 'Clear selection', onClick: onClear }] : undefined}
    >
      <PanelToolbar layout={toolbar}>
        {narrow && seriesButtons.length > 0 && <SeriesMenu {...seriesMenu} iconOnly={toolbar.shortLabels} />}
        <DateControls
          dateMode={dateMode}
          picker={datePicker}
          compare={compare}
          onCompareChange={onCompareChange}
          layout={toolbar}
          loading={dataLoading || waitingForSolar || priorNode.loading}
          error={dataError}
          priorError={priorNode.error !== null}
          empty={allCodes.length === 0}
        />
        {!narrow && seriesButtons.length > 0 && (
          <SeriesButtonRow
            lead={leadButtons}
            leadWidth={leadWidth}
            items={seriesButtons}
            noun="series"
            menu={seriesMenu}
            layout={toolbar}
          />
        )}
        <ChartTools
          collapsed={toolbar.collapseTools}
          download={{ options: chartOptions, unit: chart?.unit, period: aggregatePeriod }}
        />
      </PanelToolbar>

      {/* Chart area */}
      <div style={{ paddingTop: 'var(--space-md)', flex: 1, minHeight: 0, height: '100%' }}>
        {prior && priorChartData && chartOptions && (
          <CompareLegend dateMode={dateMode} period={prior.period} note={priorNote} />
        )}
        <NodeChart
          chartKey={`${siteKey}-${String(panel.expanded)}-${aggregatePeriod ?? 'live'}`}
          options={chartOptions}
          loading={dataLoading || waitingForSolar}
          error={dataError}
          empty={!chartData}
          missingDays={missingDays}
        />
      </div>
    </Panel>
  )
}

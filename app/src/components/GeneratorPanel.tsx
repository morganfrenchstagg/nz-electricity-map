import { useState, useMemo, useEffect, useCallback, lazy, Suspense } from 'react'
import type Highcharts from 'highcharts'
import type { GeneratorNode, Unit } from '../types'
import { isAggregateMode, isLiveMode, isPastMode, periodOf } from '../hooks/useDispatchData'
import type { DateMode } from '../hooks/useDispatchData'
import { yesterdayNZ } from '../hooks/useAggregates'
import { useOutages } from '../hooks/useOutages'
import type { OutageRecord } from '../api'
import { capacityLeftAfter, maxOutageMWOf, mergeOutageSegments, outageEasesAt } from '../utils/outages'
import type { OutageSegment } from '../utils/outages'
import { useCodeSelection, useNodeData, usePriorNodeData } from '../hooks/useNodeData'
import { chartReach, dataInterval, timeChartAccessibility, tooltipTime, totalMWh } from '../utils/chart'
import type { ChartRow } from '../utils/chart'
import { alignPrior, priorDescription, priorLine, priorSection, priorTotalLine } from '../utils/compareChart'
import { CompareLegend } from './CompareMenu'
import { codeOf, nodeChartOptions, nodeTooltipRow, PRICE_COLUMN, pricesByTime, hasPrices } from '../utils/nodeChart'
import { createGeneratorAdapter, createMultiGeneratorAdapter } from '../utils/generatorAdapter'
import { columnFormat, energyUnit, formatEnergy, formatMW, formatMWh, MW_UNIT, PERCENT_UNIT } from '../utils/format'
import type { DisplayUnit } from '../utils/format'
import type { ChartSettings } from '../utils/chartSettings'
import { tooltipHtml } from '../utils/tooltipHtml'
import type { TooltipRow } from '../utils/tooltipHtml'
import { nzLocalMs, outageMs, todayNZ } from '../utils/time'
import SeriesButtonRow, { hasSeriesMenu, SeriesButton } from './SeriesButtonRow'
import SeriesMenu from './SeriesMenu'
import { ToggleGroup } from './ToggleGroup'
import { useLastUpdated } from '../hooks/useLastUpdated'
import { useCompactWhenOverflowing } from '../hooks/useCompactWhenOverflowing'
import { useDateRangePicker } from '../hooks/useDateRangePicker'
import { useToolbarLayout } from '../hooks/useToolbarLayout'
import { offersIsoDate, useOffers, useOffersDispatch, tradingPeriodLabel } from '../hooks/useOffers'
import type { ViewMode } from '../hooks/useUrlState'
import Panel, { hasHeaderMenu, PanelToolbar } from './Panel'
import DateControls, { dateControlsKey } from './DateControls'
import ChartTools from './ChartTools'
import { DatePicker } from './LazyDatePickers'
import { ChartMessage, NodeChart, NodeTitle } from './NodePanelParts'
import type { NodePanelProps } from './NodePanelParts'
import GenerationRecords from './GenerationRecords'
import { isCharging } from '../utils/generators'
import { fuelCodeColour } from '../utils/colours'
import { useCurtailment } from '../hooks/useCurtailment'
import {
  curtailedSeries,
  CURTAILED,
  CURTAILED_COLOUR,
  curtailmentRequestOfMode,
  curtailmentRows,
  isCurtailable,
} from '../utils/curtailment'

const OutageModal = lazy(() => import('./OutageModal'))

// The outages a view lists: those that hadn't ended by its end, where capacity is
// read (see periodOf), which is now outside a past day or range. A past day or
// range lists every one going on in it.
function outagesListedFrom(mode: DateMode): number {
  const period = periodOf(mode)
  return isPastMode(mode) ? period.from : period.to
}

const loadOfferChart = () => import('./OfferChart')
const OfferChart = lazy(loadOfferChart)

// `date` is built from outage timestamps via the "local time as UTC" convention
// (see outageMs in utils/time.ts), so it must be read back out with timeZone: 'UTC'
// to get the raw values the API sent — reading with 'Pacific/Auckland' would shift them again.
// A date in another year than this one in NZ says which, as the outage modal's do.
function formatOutageEnd(date: Date): string {
  const endNZ = date.toLocaleDateString('en-CA', { timeZone: 'UTC' })
  const today = todayNZ()
  if (endNZ === today) {
    return date.toLocaleTimeString('en-NZ', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' })
  }
  const year = endNZ.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric'
  return date.toLocaleDateString('en-NZ', { timeZone: 'UTC', day: 'numeric', month: 'short', year })
}

interface Props extends NodePanelProps {
  node: GeneratorNode
  viewMode: ViewMode
  onViewModeChange: (mode: ViewMode) => void
  // The trading period the Offers view shows
  tradingPeriod: number
  onTradingPeriodChange: (period: number) => void
  // How the Generation view's chart shows the units, shared with GridOverviewPanel's
  chartSettings: ChartSettings
  onChartSettingsChange: (settings: ChartSettings) => void
}

// A generator's units, or several generators', against their capacity and
// outages, with an Offers view of what they bid into the market
export default function GeneratorPanel({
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
  viewMode,
  onViewModeChange,
  tradingPeriod,
  onTradingPeriodChange,
  chartSettings,
  onChartSettingsChange,
  ...panel
}: Props) {
  const outages = useOutages(dateMode)
  const lastUpdated = useLastUpdated(recentData, dateMode)
  // A narrow panel's header menu has Clear, rather than the title
  const headerMenu = hasHeaderMenu(panel)

  // The period is read as the adapter's made, so live views' capacity keeps up with the outages polled
  const adapter = useMemo(
    () =>
      node.kind === 'generator'
        ? createGeneratorAdapter(node.generator, outages, periodOf(dateMode), isLiveMode(dateMode))
        : createMultiGeneratorAdapter(node.generators, outages, periodOf(dateMode), isLiveMode(dateMode)),
    [node, outages, dateMode],
  )
  // The header hides its capacity readout, or total, when too narrow
  const [headerRef, compactHeader] = useCompactWhenOverflowing<HTMLDivElement>(
    `${adapter.title} ${isAggregateMode(dateMode)}`,
  )

  const {
    aggregatePeriod,
    isAggregate,
    allCodes,
    chartData,
    loading: dataLoading,
    error: dataError,
  } = useNodeData({
    dateMode,
    recentData,
    loading,
    error,
    queryNodes: adapter.queryNodes,
    movedNodes: adapter.movedNodes,
    getCodes: adapter.getCodes,
  })
  const generationSelection = useCodeSelection(allCodes, node)
  const { effectiveCodes } = generationSelection
  // The earlier period the view's compared with, charted as dotted lines
  const priorNode = usePriorNodeData(prior, dateMode, {
    queryNodes: adapter.queryNodes,
    movedNodes: adapter.movedNodes,
    getCodes: adapter.getCodes,
  })
  const priorChartData = prior && priorNode.chartData
  // The units counted towards capacity and outages. The data leaves out units that
  // didn't dispatch, so they aren't charted or picked out, but while every unit
  // charted is shown, they're counted too (the adapter keeps to those in service).
  const capacityCodes = useMemo(
    () => (effectiveCodes.size === allCodes.length ? new Set(adapter.queryNodes) : effectiveCodes),
    [effectiveCodes, allCodes, adapter],
  )
  const [outageModalOpen, setOutageModalOpen] = useState(false)

  const offerDate =
    viewMode === 'offers'
      ? isLiveMode(dateMode) || isAggregateMode(dateMode)
        ? 'latest'
        : dateMode.kind === 'date'
          ? dateMode.date
          : dateMode.from
      : null
  const { offersData, loading: offersLoading, error: offersError } = useOffers(offerDate)
  const offersDispatch = useOffersDispatch(offersData?.date ?? null)
  // The units with offers that day, which the Offers view's unit buttons pick
  // between. They're picked apart from the Generation view's.
  const offerCodes = useMemo(() => {
    if (!offersData) return []
    const offered = new Set(Object.values(offersData.data).flatMap((period) => Object.keys(period)))
    return adapter.unitCodes.filter((code) => offered.has(code))
  }, [offersData, adapter])
  const offerSelection = useCodeSelection(offerCodes, node)
  // Units are buttoned alphabetically, though the charts stack them by fuel
  const unitCodes = viewMode === 'offers' ? offerCodes : allCodes
  const buttonCodes = useMemo(() => {
    const label = (code: string) => adapter.shortLabelFor(code)
    return [...unitCodes].sort((a, b) => label(a).localeCompare(label(b), undefined, { numeric: true }))
  }, [unitCodes, adapter])
  const buttonSelection = viewMode === 'offers' ? offerSelection : generationSelection
  // Fetch the chart code alongside the offers data rather than after it arrives
  useEffect(() => {
    // A failed fetch shows when OfferChart itself loads it
    if (viewMode === 'offers') loadOfferChart().catch(() => {})
  }, [viewMode])

  const maxTradingPeriod = offersData ? Math.max(...Object.keys(offersData.data).map(Number)) : 48
  // The trading period dropdown's options, each with its half hour once the
  // offers' date is known (Latest's isn't until they load)
  const periodDate = offersData?.date ?? (offerDate !== 'latest' ? offerDate : null)
  const tradingPeriodOptions = useMemo(
    () =>
      Array.from({ length: maxTradingPeriod }, (_, i) => {
        const tp = i + 1
        return { tp, label: periodDate ? `Period ${tp} · ${tradingPeriodLabel(tp, periodDate)}` : `Period ${tp}` }
      }),
    [maxTradingPeriod, periodDate],
  )

  const narrow = hasSeriesMenu(panel)
  const toolbar = useToolbarLayout(
    `${narrow} ${buttonCodes.length} ${viewMode === 'offers' ? viewMode : dateControlsKey(dateMode)}`,
  )
  const datePicker = useDateRangePicker(dateMode, onDateModeChange, toolbar.compactDates)
  const {
    fromDate,
    setFromDate,
    setCustomRequested,
    customDates,
    showDateInputs,
    pickerOpen,
    setPickerOpen,
    handleFromChange,
    handlePeriodClick,
    handleCustomClick,
  } = datePicker

  // When the latest offers load, reflect their actual date in the date picker
  useEffect(() => {
    if (offersData && offerDate === 'latest') setFromDate(offersIsoDate(offersData.date))
  }, [offersData, offerDate, setFromDate])

  const handleViewModeChange = useCallback(
    (mode: ViewMode) => {
      onViewModeChange(mode)
      // A custom date asked for but not yet picked doesn't carry over to the other view
      setCustomRequested(false)
      // Nor does the latest offers' date, which Offers shows in the date input
      if (mode === 'generation' && offerDate === 'latest') setFromDate('')
    },
    [offerDate, onViewModeChange, setCustomRequested, setFromDate],
  )

  const nodeKey = node.kind === 'generator' ? node.generator.site : node.generators.map((g) => g.site).join(',')

  const capacity = adapter.capacityMW(capacityCodes)
  const normalCapacity = adapter.normalCapacityMW(capacityCodes)
  const totalOutageMW = useMemo(
    () => [...capacityCodes].reduce((sum, code) => sum + adapter.unitOutageMW(code), 0),
    [capacityCodes, adapter],
  )

  const findUnit = useCallback(
    (code: string) => {
      const generators = node.kind === 'generator' ? [node.generator] : node.generators
      for (const g of generators) {
        const unit = g.units.find((u) => u.node === code)
        if (unit) return unit
      }
      return null
    },
    [node],
  )

  // Each unit's outages listed (see outagesListedFrom)
  const unitOutages = useMemo(() => {
    if (!outages) return []
    const fromMs = outagesListedFrom(dateMode)
    const result: { code: string; unit: Unit; segments: OutageSegment[] }[] = []
    for (const code of capacityCodes) {
      const unit = findUnit(code)
      if (unit)
        result.push({ code, unit, segments: mergeOutageSegments(outages[code] ?? [], fromMs, maxOutageMWOf(unit)) })
    }
    return result
  }, [outages, capacityCodes, findUnit, dateMode])

  // The soonest any outage under way where capacity is read starts to ease, rather
  // than the soonest any record ends: a record that hasn't started yet, or overlaps
  // another on the same block, doesn't end anything
  const soonestOutageEnd = useMemo(() => {
    const atMs = periodOf(dateMode).to
    let soonest: number | null = null
    for (const { segments } of unitOutages) {
      const endMs = outageEasesAt(segments, atMs)
      if (endMs !== null && (soonest === null || endMs < soonest)) soonest = endMs
    }
    return soonest === null ? null : new Date(soonest)
  }, [unitOutages, dateMode])

  const outageDetails = useMemo(() => {
    const details: { code: string; label: string; record: OutageRecord; capacityRemaining: number | null }[] = []
    for (const { code, unit, segments } of unitOutages) {
      segments.forEach((seg, i) => {
        const rec: OutageRecord = {
          outageBlock: `merged-${code}-${i}`,
          timeStart: new Date(seg.start).toISOString(),
          timeEnd: new Date(seg.end).toISOString(),
          mwattLost: seg.mw,
        }
        details.push({
          code,
          label: adapter.labelFor(code),
          record: rec,
          capacityRemaining: capacityLeftAfter(unit, seg.mw),
        })
      })
    }
    return details
  }, [unitOutages, adapter])

  // First segment of each outageBlock (e.g. "RUK_STN" -> "RUK") identifies the
  // plant in Transpower's POCP outage portal, used to build the "view in POCP" link.
  const outageBlockPrefixes = useMemo(() => {
    if (!outages) return []
    const fromMs = outagesListedFrom(dateMode)
    const prefixes = new Set<string>()
    for (const code of capacityCodes) {
      for (const rec of outages[code] ?? []) {
        if (outageMs(rec.timeEnd) <= fromMs) continue
        prefixes.add(rec.outageBlock.split('_')[0])
      }
    }
    return [...prefixes]
  }, [outages, capacityCodes, dateMode])

  const currentGeneration = useMemo(() => {
    if (!chartData || chartData.rows.length === 0) return null
    const lastRow = chartData.rows[chartData.rows.length - 1]
    return [...effectiveCodes]
      .filter((code) => chartData.codes.includes(code))
      .reduce((sum, code) => sum + ((lastRow[code] as number) ?? 0), 0)
  }, [chartData, effectiveCodes])

  // The units shown that generate, which the records are found for: not a battery's charging unit
  const recordCodes = useMemo(
    () =>
      allCodes.filter((code) => {
        const unit = findUnit(code)
        return effectiveCodes.has(code) && !(unit && isCharging(unit))
      }),
    [allCodes, effectiveCodes, findUnit],
  )

  // MWh over the displayed period, for the units shown
  const totalGenerationMWh = useMemo(() => {
    if (!chartData) return null
    return totalMWh(
      chartData.rows,
      [...effectiveCodes].filter((code) => chartData.codes.includes(code)),
      isAggregate,
    )
  }, [chartData, effectiveCodes, isAggregate])

  // Clear deselects every unit, and once none are selected becomes Select all
  const nothingSelected = buttonSelection.effectiveCodes.size === 0
  function clearOrSelectAll() {
    buttonSelection.setActiveCodes(nothingSelected ? null : new Set())
  }

  // As proportions, the units are charted as their shares of the shown units'
  // generation, stacked up to 100%. Unlike GridOverviewPanel's fuels, a battery
  // charging has no share rather than a negative one, as at one site it can
  // outweigh everything generated there. Their capacity, in MW, has no place
  // on that chart.
  const { chartType } = chartSettings
  const proportion = chartType === 'proportion'

  // How much more the wind and solar units shown could have generated than
  // they were dispatched to, stacked over their generation, though not as a
  // share of it. Fetched only while it's shown.
  // Kept in the link, so it carries over from the grid overview
  const curtailedShown = chartSettings.curtailed === 'shown'
  // From the station's units rather than its data, so curtailment's fetched alongside the data
  const curtailableCodes = useMemo(
    () =>
      new Set(
        (node.kind === 'generator' ? [node.generator] : node.generators)
          .flatMap((g) => g.units)
          .filter(isCurtailable)
          .map((unit) => unit.node),
      ),
    [node],
  )
  const curtailedCharted = viewMode === 'generation' && !proportion && curtailableCodes.size > 0
  // In the fuel's colour, a station's units all being wind or all solar
  const curtailedColour = useMemo(() => {
    const [code] = curtailableCodes
    const unit = code === undefined ? null : findUnit(code)
    return unit === null ? CURTAILED_COLOUR : fuelCodeColour(unit.fuelCode)
  }, [curtailableCodes, findUnit])
  // Today's NZ date is worked out on each render, so the live views move on to the next day at midnight
  const today = todayNZ()
  const curtailmentRequest = useMemo(
    () => (curtailedCharted && curtailedShown ? curtailmentRequestOfMode(dateMode, today) : null),
    [curtailedCharted, curtailedShown, dateMode, today],
  )
  const { curtailment, loading: curtailmentLoading } = useCurtailment(curtailmentRequest)
  const shownCurtailed = useMemo(() => {
    if (!curtailmentRequest || !curtailment || !chartData) return null
    return curtailmentRows(
      chartData.rows.map((row) => row.time),
      curtailment,
      (node) => curtailableCodes.has(node) && effectiveCodes.has(node),
    )
  }, [curtailmentRequest, curtailment, chartData, curtailableCodes, effectiveCodes])

  // The chart, and the unit its values are in, for its CSV
  const chart = useMemo((): { options: Highcharts.Options; unit: DisplayUnit } | null => {
    if (!chartData) return null

    const capSeries = isAggregate || proportion ? null : adapter.capacitySeries(chartData.rows, capacityCodes)

    // Step-left lookup: capacity at a given timestamp from the step-line data
    const capPoints = capSeries ? ((capSeries as Highcharts.SeriesLineOptions).data as [number, number][]) : null
    function capacityAt(ms: number): number | null {
      if (!capPoints) return null
      let val: number | null = null
      for (const [x, y] of capPoints) {
        if (x <= ms) val = y
        else break
      }
      return val
    }

    const prices = pricesByTime(isAggregate ? null : recentData, chartData.codes)
    const priced = hasPrices(prices)

    // Aggregate totals are MWh, charted in GWh unless the columns stay small.
    // As lines, every unit is charted from zero.
    // A single unit is stacked too under its curtailment
    const stacked = chartType !== 'line' && (chartData.codes.length > 1 || shownCurtailed !== null)
    const shownCodes = chartData.codes.filter((code) => effectiveCodes.has(code))
    const unit = isAggregate
      ? energyUnit(
          chartReach(
            chartData.rows.map((row, r) => [
              ...shownCodes.map((code) => row[code] as number),
              shownCurtailed?.[r] ?? 0,
            ]),
            stacked,
          ),
        )
      : MW_UNIT

    const shares = proportion
      ? chartData.rows.map((row) => {
          const generation = (code: string) => Math.max((row[code] as number) || 0, 0)
          const total = shownCodes.reduce((sum, code) => sum + generation(code), 0)
          return {
            ...row,
            ...Object.fromEntries(
              chartData.codes.map((code) => [code, total > 0 ? (generation(code) / total) * 100 : 0]),
            ),
          }
        })
      : null
    // Each time's row, for the tooltip's generation where the points are shares
    const rowByMs = new Map(chartData.rows.map((row) => [nzLocalMs(row.time), row]))

    // The earlier period's lines: stacked (or a single unit), the shown units'
    // generation together, over the stack; as lines, each shown unit's. Shares
    // always add up to 100%, so the proportion chart has none.
    const generationOf = (row: ChartRow, codes: string[]) =>
      codes.reduce((sum, code) => sum + Math.max((row[code] as number) || 0, 0), 0)
    const priorMs = priorChartData?.rows.map((row) => nzLocalMs(row.time)) ?? []
    const aligned =
      prior && priorChartData && !proportion
        ? alignPrior(
            priorMs,
            prior.period,
            chartData.rows.map((row) => nzLocalMs(row.time)),
            isAggregate,
          )
        : null
    const twins =
      !aligned || !priorChartData
        ? []
        : chartType === 'line' && shownCodes.length > 1
          ? shownCodes
              .filter((code) => priorChartData.codes.includes(code))
              .map((code) => {
                const value = (row: ChartRow) => (row[code] as number) || 0
                return { name: adapter.labelFor(code), colour: adapter.colourFor(code), before: value, now: value }
              })
          : [
              {
                name: shownCodes.length === 1 ? adapter.labelFor(shownCodes[0]) : 'Total',
                colour: shownCodes.length === 1 ? adapter.colourFor(shownCodes[0]) : 'var(--color-reference)',
                before: (row: ChartRow) =>
                  generationOf(
                    row,
                    shownCodes.filter((code) => priorChartData.codes.includes(code)),
                  ),
                now: (row: ChartRow) => generationOf(row, shownCodes),
              },
            ]
    const total = twins.length === 1 && shownCodes.length > 1
    const priorSeries =
      aligned && prior && priorChartData
        ? twins.flatMap((twin) => {
            const options = {
              name: `${twin.name}, ${prior.period.label}`,
              colour: twin.colour,
              data: aligned.points(priorChartData.rows.map((row) => twin.before(row) / unit.size)),
              aggregate: isAggregate,
            }
            return total ? priorTotalLine(options) : priorLine(options)
          })
        : []

    const options = nodeChartOptions({
      chartData: shares ? { ...chartData, rows: shares } : chartData,
      aggregatePeriod,
      effectiveCodes,
      type: chartType === 'line' ? 'line' : 'area',
      stacking: stacked ? 'normal' : undefined,
      labelFor: adapter.labelFor,
      colourFor: adapter.colourFor,
      transformValue: proportion ? undefined : (value) => value / unit.size,
      extraSeries: [...(capSeries ? [capSeries] : []), ...priorSeries],
      topSeries: shownCurtailed
        ? [
            curtailedSeries({
              points: chartData.rows.map((row, r) => {
                const value = shownCurtailed[r]
                return [nzLocalMs(row.time), value === null ? null : value / unit.size]
              }),
              type: chartType === 'line' ? 'line' : isAggregate ? 'column' : 'area',
              stacked,
              stack: isAggregate ? undefined : 'pos',
              aggregatePeriod,
              colour: curtailedColour,
            }),
          ]
        : [],
      legend: adapter.showLegend,
      yAxis: proportion
        ? // The shares' floating point sums can come out a hair over 100
          { title: { text: PERCENT_UNIT.label }, softMin: 0, max: 100, gridLineDashStyle: 'Dash' }
        : isAggregate
          ? { title: { text: unit.label }, softMin: 0, gridLineDashStyle: 'Dash' }
          : adapter.yAxisOptions(capacityCodes, chartData.rows),
      tooltipFormatter: function () {
        // The units' points, without the curtailment's, which has a row of its own
        const allPoints = this.points ?? []
        const points = allPoints.filter((p) => codeOf(p, chartData.codes) !== undefined)
        const curtailedPoint = allPoints.find((p) => p.series.options.id === 'curtailed')
        const row = rowByMs.get(this.x)
        const valueFor = proportion
          ? (p: Highcharts.Point) => ((row?.[codeOf(p, chartData.codes) ?? ''] as number) || 0) / unit.size
          : undefined
        const values = points.map((p) => (valueFor ? valueFor(p) : (p.y ?? 0)))
        const total = values.reduce((sum, value) => sum + value, 0)
        // No capacity comparison for aggregate totals, or shares
        const cap = isAggregate || proportion ? null : capacityAt(this.x)
        const curtailed = row ? (curtailedPoint?.y ?? null) : null
        // The earlier period's values at the same time, and how they've changed
        const p = aligned?.indexAt(this.x)
        const earlier = twins.map((twin) => ({
          // A unit on its own is the panel's title, so it isn't named again
          name: points.length > 1 ? twin.name : 'Generation',
          colour: twin.colour,
          before: p === undefined || !priorChartData ? null : twin.before(priorChartData.rows[p]) / unit.size,
          now: row ? twin.now(row) / unit.size : null,
        }))
        const formatValue = columnFormat([
          ...values,
          total,
          cap ?? 0,
          curtailed ?? 0,
          ...earlier.map(({ before }) => before ?? 0),
        ])
        const context = { codes: chartData.codes, prices: prices.get(this.x), priced, formatValue, valueFor }

        const summary: TooltipRow[] = []
        if (points.length > 1) {
          // Its cells are each filled in, so it stays under the generation
          summary.push({
            name: 'Total',
            cells: [formatValue(total), ...(proportion ? [null] : []), ...(priced ? [null] : [])],
          })
        }
        if (cap !== null) {
          // None of it's in use while a battery's charging
          const used = cap > 0 ? Math.max(total / cap, 0) * 100 : 0
          summary.push({ name: 'Capacity', muted: true, cells: [formatValue(cap), `${used.toFixed(1)}% used`] })
        }
        // What was curtailed, and its share of what the wind and solar units
        // shown could have generated
        if (curtailed !== null && row) {
          const generated =
            [...curtailableCodes]
              .filter((code) => effectiveCodes.has(code))
              .reduce((sum, code) => sum + Math.max((row[code] as number) || 0, 0), 0) / unit.size
          const potential = curtailed + generated
          summary.push({
            name: CURTAILED,
            swatch: { colour: curtailedColour, kind: 'outline' },
            muted: true,
            cells: [
              formatValue(curtailed),
              potential > 0 ? `${((curtailed / potential) * 100).toFixed(1)}% of potential` : null,
            ],
          })
        }
        return tooltipHtml({
          title: tooltipTime(this.x, aggregatePeriod),
          columns: [unit.label, ...(proportion ? ['Share'] : []), ...(priced ? [PRICE_COLUMN] : [])],
          sections: [
            { rows: points.map((p) => nodeTooltipRow(p, context, points.length > 1 ? undefined : 'Generation')) },
            { rows: summary },
            priorSection(p === undefined ? undefined : priorMs[p], earlier, formatValue, aggregatePeriod),
          ],
        })
      },
      accessibility: timeChartAccessibility(
        `${adapter.title} generation`,
        (proportion
          ? "Each unit's share of the generation, stacked"
          : stacked
            ? 'Generation from each unit, stacked'
            : 'Generation') +
          (shownCurtailed ? ', with how much more could have been generated than was dispatched, above it' : '') +
          priorDescription(priorSeries.length > 0 ? (prior?.period ?? null) : null),
        aggregatePeriod,
        proportion ? PERCENT_UNIT : unit,
        dataInterval(chartData.rows.map((row) => row.time)),
      ),
    })
    return { options, unit: proportion ? PERCENT_UNIT : unit }
  }, [
    chartData,
    effectiveCodes,
    capacityCodes,
    adapter,
    recentData,
    isAggregate,
    aggregatePeriod,
    chartType,
    proportion,
    prior,
    priorChartData,
    shownCurtailed,
    curtailedColour,
    curtailableCodes,
  ])
  const chartOptions = chart?.options ?? null

  // A button per unit, when there's more than one
  const unitButtons =
    buttonCodes.length < 2
      ? []
      : buttonCodes.map((code) => {
          const colour = adapter.colourFor(code)
          const shown = buttonSelection.effectiveCodes.has(code)
          return {
            button: (
              <SeriesButton
                key={code}
                colour={colour}
                active={shown}
                onClick={() => buttonSelection.toggleCode(code)}
                onIsolate={() => buttonSelection.isolateCode(code)}
              >
                {adapter.shortLabelFor(code)}
              </SeriesButton>
            ),
            dot: [{ colour, shown }],
          }
        })
  const unitMenu = {
    name: 'Units',
    options: buttonCodes.map((code) => ({
      id: code,
      label: adapter.shortLabelFor(code),
      colour: adapter.colourFor(code),
    })),
    shown: buttonSelection.effectiveCodes,
    onChange: (shown: Set<string>) => buttonSelection.setActiveCodes(shown.size === 0 ? null : shown),
    onIsolate: ([code]: string[]) => buttonSelection.isolateCode(code),
    filtered: buttonSelection.effectiveCodes.size < buttonCodes.length,
    cleared: nothingSelected,
    onClear: clearOrSelectAll,
  }

  const header = (
    <>
      <NodeTitle
        node={node}
        title={adapter.title}
        compact={compactHeader}
        onNodeChange={onNodeChange}
        onClear={headerMenu ? undefined : onClear}
        subtitle={adapter.subtitle}
        fuels={adapter.subtitleFuels}
      />
      {/* The aggregate views have no current reading to compare with capacity, so they only show the total */}
      {!compactHeader && isAggregate && totalGenerationMWh !== null && (
        <div
          className="header-readout"
          style={{
            alignSelf: 'center',
            fontSize: 'var(--font-size-xs)',
            color: 'var(--color-text-secondary)',
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          Total: {formatEnergy(totalGenerationMWh)}
        </div>
      )}
      {!compactHeader && !isAggregate && currentGeneration !== null && (
        <div
          className="header-readout"
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            alignSelf: 'center',
            gap: 5,
            minWidth: 140,
            flexShrink: 0,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <div
            style={{
              fontSize: 'var(--font-size-xs)',
              color: 'var(--color-text-secondary)',
              textAlign: 'right',
              whiteSpace: 'nowrap',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: 4,
            }}
          >
            {totalOutageMW > 0 ? (
              <>
                <span>{formatMW(currentGeneration)} /</span>
                <s style={{ color: 'var(--color-text-faint)' }}>{normalCapacity.toFixed(0)} MW</s>
                <span>
                  {formatMW(capacity)} ({capacity > 0 ? Math.round((currentGeneration / capacity) * 100) : 0}%)
                </span>
                <button
                  onClick={() => setOutageModalOpen(true)}
                  title="View outage details"
                  className="hit-area"
                  style={{
                    background: 'var(--color-danger-subtle)',
                    color: 'var(--color-danger)',
                    border: 'none',
                    borderRadius: 4,
                    padding: '0 var(--space-sm)',
                    fontSize: 'var(--font-size-2xs)',
                    fontWeight: 600,
                    lineHeight: '16px',
                    whiteSpace: 'nowrap',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 3,
                  }}
                >
                  {formatMW(totalOutageMW)} Outage
                  {soonestOutageEnd ? ` until ${formatOutageEnd(soonestOutageEnd)}` : ''}
                  <svg width="9" height="9" viewBox="0 0 16 16" fill="none" style={{ flexShrink: 0 }}>
                    <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.5" />
                    <circle cx="8" cy="4.5" r="0.9" fill="currentColor" />
                    <path d="M8 7.5V11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </button>
              </>
            ) : (
              <span>
                {formatMW(currentGeneration)} / {formatMW(capacity)} (
                {normalCapacity > 0 ? Math.round((Math.abs(currentGeneration) / normalCapacity) * 100) : 0}%)
              </span>
            )}
          </div>
          <div
            style={{ height: 6, background: 'var(--color-fill)', borderRadius: 3, overflow: 'hidden', display: 'flex' }}
          >
            {allCodes.map((code) => {
              if (!effectiveCodes.has(code)) return null
              const lastRow = chartData?.rows[chartData.rows.length - 1]
              const val = lastRow ? ((lastRow[code] as number) ?? 0) : 0
              const colour = adapter.colourFor(code)
              const denom = (capacity > 0 ? capacity : 1) + totalOutageMW
              const genPct = (Math.abs(val) / denom) * 100
              return (
                <span key={code} style={{ display: 'contents' }}>
                  <div style={{ height: '100%', width: `${genPct}%`, flexShrink: 0, background: colour }} />
                </span>
              )
            })}
            {totalOutageMW > 0 && (
              <>
                <div
                  id="empty-bar"
                  style={{
                    height: '100%',
                    width: `${((normalCapacity - totalOutageMW - (currentGeneration ?? 0)) / (normalCapacity ?? 1)) * 100}%`,
                    flexShrink: 0,
                    background: 'var(--color-fill)',
                  }}
                />
                <div
                  id="outage-bar"
                  style={{
                    height: '100%',
                    width: `${(totalOutageMW / (normalCapacity ?? 1)) * 100}%`,
                    flexShrink: 0,
                    background: `repeating-linear-gradient(45deg, #aaa666 0, #aaa666 2px, transparent 2px, transparent 5px)`,
                  }}
                />
              </>
            )}
          </div>
          {totalGenerationMWh !== null && (
            <div
              style={{
                fontSize: 'var(--font-size-xs)',
                color: 'var(--color-text-faint)',
                textAlign: 'right',
                whiteSpace: 'nowrap',
              }}
            >
              Total: {formatMWh(totalGenerationMWh)}
            </div>
          )}
        </div>
      )}
    </>
  )

  return (
    <Panel
      {...panel}
      header={header}
      headerRef={headerRef}
      status={viewMode === 'generation' && !compactHeader ? lastUpdated : null}
      menuItems={headerMenu ? [{ label: 'Clear selection', onClick: onClear }] : undefined}
    >
      <PanelToolbar layout={toolbar}>
        <ToggleGroup
          compact={toolbar.compactLead}
          ariaLabel="View"
          options={[
            {
              key: 'generation',
              label: 'Generation',
              active: viewMode === 'generation',
              onClick: () => handleViewModeChange('generation'),
            },
            {
              key: 'offers',
              label: 'Offers',
              active: viewMode === 'offers',
              onClick: () => handleViewModeChange('offers'),
            },
          ]}
        />
        {!toolbar.compactLead && <div className="divider" />}
        {narrow && unitButtons.length > 0 && <SeriesMenu {...unitMenu} iconOnly={toolbar.shortLabels} />}
        {viewMode === 'offers' ? (
          <>
            <ToggleGroup
              compact={toolbar.compactDates}
              ariaLabel="Offers date"
              options={[
                { key: 'latest', label: 'Latest', active: !customDates, onClick: () => handlePeriodClick('today') },
                // The compact toolbar hides the date input, so its dropdown has an option to show it
                ...(toolbar.compactDates
                  ? [{ key: 'custom', label: 'Custom date', active: customDates, onClick: handleCustomClick }]
                  : []),
              ]}
            />
            {!toolbar.compactDates && <div className="divider" />}
            {showDateInputs && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                <DatePicker
                  value={fromDate}
                  onChange={handleFromChange}
                  min="2020-09-11"
                  max={yesterdayNZ()}
                  isOpen={pickerOpen}
                  onOpenChange={setPickerOpen}
                  ariaLabel="Offers date"
                />
              </div>
            )}

            {/* Trading period stepper */}
            {!toolbar.compactDates && <div className="divider" />}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              <button
                onClick={() => onTradingPeriodChange(Math.max(1, tradingPeriod - 1))}
                disabled={tradingPeriod <= 1}
                className="stepper-button"
                aria-label="Previous trading period"
              >
                ◀
              </button>
              <select
                value={tradingPeriod}
                onChange={(e) => onTradingPeriodChange(Number(e.target.value))}
                aria-label="Trading period"
                className="toggle-select"
              >
                {tradingPeriodOptions.map(({ tp, label }) => (
                  <option key={tp} value={tp}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                onClick={() => onTradingPeriodChange(Math.min(maxTradingPeriod, tradingPeriod + 1))}
                disabled={tradingPeriod >= maxTradingPeriod}
                className="stepper-button"
                aria-label="Next trading period"
              >
                ▶
              </button>
            </div>
            {offersLoading && (
              <span data-transient className="status-text">
                Loading…
              </span>
            )}
            {offersError && <span className="status-text is-error">Failed to load offers</span>}
          </>
        ) : (
          <DateControls
            dateMode={dateMode}
            picker={datePicker}
            compare={compare}
            onCompareChange={onCompareChange}
            layout={toolbar}
            loading={dataLoading || priorNode.loading || curtailmentLoading}
            error={dataError}
            priorError={priorNode.error !== null}
            empty={allCodes.length === 0}
          />
        )}
        {!narrow && unitButtons.length > 0 && (
          <SeriesButtonRow items={unitButtons} noun="units" menu={unitMenu} layout={toolbar} />
        )}
        {/* The Offers chart doesn't follow the settings, or download */}
        {viewMode === 'generation' && (
          <ChartTools
            collapsed={toolbar.collapseTools}
            download={{ options: chartOptions, unit: chart?.unit, period: aggregatePeriod }}
            settings={{
              settings: chartSettings,
              onChange: onChartSettingsChange,
              offered: curtailedCharted ? ['chartType', 'curtailed'] : ['chartType'],
            }}
          />
        )}
      </PanelToolbar>

      {/* Chart area */}
      <div style={{ paddingTop: 'var(--space-md)', flex: 1, minHeight: 0, height: '100%' }}>
        {viewMode === 'offers' ? (
          offersLoading && !offersData ? (
            <ChartMessage>Loading…</ChartMessage>
          ) : offersError && !offersData ? (
            <ChartMessage error>Failed to load offers</ChartMessage>
          ) : offersData ? (
            <Suspense fallback={<ChartMessage>Loading…</ChartMessage>}>
              <OfferChart
                offersData={offersData}
                dispatch={offersDispatch}
                shownCodes={offerSelection.effectiveCodes}
                tradingPeriod={tradingPeriod}
                node={node}
                title={adapter.title}
              />
            </Suspense>
          ) : null
        ) : (
          <>
            {/* Shares always add up to 100%, so they aren't compared */}
            {prior && priorChartData && chartOptions && !proportion && (
              <CompareLegend
                dateMode={dateMode}
                period={prior.period}
                note={effectiveCodes.size > 1 && chartType === 'line' ? 'each unit' : undefined}
              />
            )}
            <NodeChart
              chartKey={`${nodeKey}-${String(panel.expanded)}-${aggregatePeriod ?? 'live'}-${chartType}`}
              options={chartOptions}
              loading={dataLoading}
              error={dataError}
              empty={allCodes.length === 0}
              missingDays={missingDays}
            />
          </>
        )}
      </div>
      {viewMode === 'generation' && dateMode.kind === 'all' && (dataLoading || allCodes.length > 0) && (
        <GenerationRecords
          queryNodes={adapter.queryNodes}
          movedNodes={adapter.movedNodes}
          codes={recordCodes}
          someUnits={effectiveCodes.size < allCodes.length}
          chartLoading={dataLoading}
        />
      )}
      <Suspense fallback={null}>
        {outageModalOpen && (
          <OutageModal
            outages={outageDetails}
            outageBlockPrefixes={outageBlockPrefixes}
            atMs={periodOf(dateMode).to}
            days={
              dateMode.kind === 'date'
                ? { from: dateMode.date, to: dateMode.date }
                : dateMode.kind === 'range'
                  ? dateMode
                  : undefined
            }
            onClose={() => setOutageModalOpen(false)}
          />
        )}
      </Suspense>
    </Panel>
  )
}

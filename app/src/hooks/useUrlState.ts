import { useCallback, useEffect, useState } from 'react'
import type { Generator, GeneratorNode, IslandView, SelectedNode, Substation } from '../types'
import { periodMode } from './useDispatchData'
import type { DateMode } from './useDispatchData'
import { FIRST_DAY } from './useAggregates'
import { CHART_SETTING_PARAMS, readChartSettings, writeChartSettings } from '../utils/chartSettings'
import type { ChartSettings } from '../utils/chartSettings'
import { generatorSlug, isHistoricPath, nodeParamOfPath, stationPath, substationSlug } from '../utils/stationPaths'
import { parseCompare } from '../utils/compare'
import type { Compare } from '../utils/compare'
import {
  DEFAULT_PIPELINE_FILTERS,
  PIPELINE_PARAMS,
  readPipelineFilters,
  writePipelineFilters,
} from '../utils/pipelineFilters'
import type { PipelineFilters } from '../utils/pipelineFilters'

export type ViewMode = 'generation' | 'offers'
export type MapStyle = 'street' | 'satellite'

// Everything a link carries, in the order it's written:
//   /generator/huntly, /substation/otahuhu or /hvdc
//                   the open panel, when it's a single station (see stationPaths),
//                   or /generator/huntly/historic, a generator at All, or
//   ?node=          several stations: generators:HLY,TCC or substations:OTA,PEN, or
//                   any node while the pipeline is open. A single station's
//                   ?node=generator:HLY, substation:OTA or hvdc, from older links,
//                   opens its page.
//   ?mode=          today | recent | last90 | lastYear | 5y | all (today by
//                   default, recent, the last 3 days, on a station's page, and
//                   all on a generator's history's, which leaves it out), with
//   ?aggregation=   a view's totals when they aren't its default: weekly for
//                   90d, daily for 1y, weekly for 5y, or monthly or quarterly
//                   for All, or instead
//   ?date=          a single day, or
//   ?from=&to=      a custom range
//   ?compare=       the earlier period the view is compared with: prev | week |
//                   year, or the "YYYY-MM-DD" day it starts (see utils/compare)
//   ?view=offers    the generator panel's Offers view, with
//   ?tp=            its trading period
//   ?units=         a station panel's units or buses charted, when not all of them
//   ?island=        the grid overview's island: north | south (all of NZ by default)
//   ?fuels=         the grid overview's fuels, when not all of them
//   ?chart=line     the charts' lines in place of stacks, and any other chart
//                   setting that isn't its default under its own param (see chartSettings)
//   ?map=satellite  the map's aerial imagery, in place of its streets
//   ?expanded=true  the panel is expanded
//   /pipeline       the pipeline modal is open, in place of the station's path, with
//   ?projectFuels=, ?statuses=, ?years=, ?operators= and ?sort=
//                   its filters and sort (see pipelineFilters)
// Any other params the link had (e.g. utm_source, or a flag in featureFlags.ts)
// are kept, after these.
const PARAMS = [
  'node',
  'mode',
  'aggregation',
  'date',
  'from',
  'to',
  'compare',
  'view',
  'tp',
  'units',
  'island',
  'fuels',
  ...CHART_SETTING_PARAMS,
  'map',
  'expanded',
  ...PIPELINE_PARAMS,
]

const PERIOD_MODES = ['today', 'recent', 'last90', 'lastYear', '5y', 'all'] as const

// Each island's ?island=
const ISLAND_PARAMS: Record<Exclude<IslandView, 'all'>, string> = { NI: 'north', SI: 'south' }

interface UrlState {
  node: string | null
  // The open station's page, when it has one
  nodePath: string | null
  dateMode: DateMode
  compare: Compare | null
  viewMode: ViewMode
  tradingPeriod: number
  // The open station's units or buses charted, or null for all of them
  units: Set<string> | null
  island: IslandView
  activeFuels: Set<string> | null
  chartSettings: ChartSettings
  mapStyle: MapStyle
  expanded: boolean
  pipelineOpen: boolean
  pipelineFilters: PipelineFilters
}

function readUrl(): UrlState {
  const p = new URLSearchParams(window.location.search)
  // A day before the data starts is dropped, so the link opens its period instead
  const day = (key: string) => {
    const d = p.get(key)
    return d && d >= FIRST_DAY ? d : null
  }
  const from = day('from'),
    to = day('to'),
    date = day('date')
  // The 30d view was dropped for 90d, which its old links open instead
  const mode = p.get('mode') === 'last30' ? 'last90' : p.get('mode')
  // A station's page opens at its last 3 days, a generator's history at All, and
  // the rest of the site at today
  const pathNode = nodeParamOfPath(window.location.pathname)
  const period =
    PERIOD_MODES.find((m) => m === mode) ??
    (isHistoricPath(window.location.pathname) ? 'all' : pathNode ? 'recent' : 'today')
  const viewMode = p.get('view') === 'offers' ? 'offers' : 'generation'
  const tp = parseInt(p.get('tp') ?? '', 10)
  const fuels = p.get('fuels')
  const units = p.get('units')
  const island = (['NI', 'SI'] as const).find((code) => ISLAND_PARAMS[code] === p.get('island')) ?? 'all'
  return {
    node: pathNode ?? p.get('node'),
    nodePath: pathNode ? window.location.pathname : null,
    dateMode:
      from && to
        ? { kind: 'range', from, to }
        : date
          ? { kind: 'date', date }
          : periodMode(period, p.get('aggregation')),
    compare: parseCompare(p.get('compare')),
    viewMode,
    tradingPeriod: viewMode === 'offers' && !isNaN(tp) ? tp : 1,
    units: units ? new Set(units.split(',').filter(Boolean)) : null,
    island,
    activeFuels: fuels ? new Set(fuels.split(',').filter(Boolean)) : null,
    chartSettings: readChartSettings(p),
    mapStyle: p.get('map') === 'satellite' ? 'satellite' : 'street',
    expanded: p.get('expanded') === 'true',
    pipelineOpen: window.location.pathname === '/pipeline',
    pipelineFilters: readPipelineFilters(p),
  }
}

function writeUrl(state: UrlState) {
  const p = new URLSearchParams()
  if (state.node && (state.pipelineOpen || !state.nodePath)) p.set('node', state.node)
  const { dateMode } = state
  // A generator's history is All, so its path says so
  const historicPath = !state.pipelineOpen && state.nodePath !== null && isHistoricPath(state.nodePath)
  if (dateMode.kind === 'date') p.set('date', dateMode.date)
  else if (dateMode.kind === 'range') {
    p.set('from', dateMode.from)
    p.set('to', dateMode.to)
  } else {
    if (!(historicPath && dateMode.kind === 'all')) p.set('mode', dateMode.kind)
    const defaultMode = periodMode(dateMode.kind)
    if ('aggregation' in dateMode && 'aggregation' in defaultMode && dateMode.aggregation !== defaultMode.aggregation) {
      p.set('aggregation', dateMode.aggregation)
    }
  }
  if (state.compare) p.set('compare', state.compare)
  if (state.viewMode === 'offers') {
    p.set('view', 'offers')
    p.set('tp', String(state.tradingPeriod))
  }
  if (state.node && state.units) p.set('units', [...state.units].join(','))
  if (state.island !== 'all') p.set('island', ISLAND_PARAMS[state.island])
  if (state.activeFuels) p.set('fuels', [...state.activeFuels].join(','))
  writeChartSettings(state.chartSettings, p)
  if (state.mapStyle === 'satellite') p.set('map', 'satellite')
  if (state.expanded) p.set('expanded', 'true')
  if (state.pipelineOpen) writePipelineFilters(state.pipelineFilters, p)
  for (const [key, value] of new URLSearchParams(window.location.search)) {
    if (!PARAMS.includes(key)) p.append(key, value)
  }

  // Opening the pipeline is a new history entry, so Back closes it
  const onPipeline = window.location.pathname === '/pipeline'
  const path = state.pipelineOpen ? '/pipeline' : (state.nodePath ?? '/')
  const url = `${path}?${p.toString()}`
  if (state.pipelineOpen && !onPipeline) window.history.pushState({}, '', url)
  else window.history.replaceState({}, '', url)
}

function nodeParam(node: NonNullable<SelectedNode>): string {
  if (node.kind === 'generator') return `generator:${node.generator.site}`
  if (node.kind === 'generators') return `generators:${node.generators.map((g) => g.site).join(',')}`
  if (node.kind === 'hvdc') return 'hvdc'
  if (node.kind === 'substations') return `substations:${node.substations.map((s) => s.siteId).join(',')}`
  return `substation:${node.substation.siteId}`
}

// A single station is matched by its site code, or by its page's slug (see stationPaths)
function resolveNode(param: string, generators: Generator[], substations: Substation[]): SelectedNode {
  if (param === 'hvdc') return { kind: 'hvdc' }
  if (param.startsWith('generator:')) {
    const key = param.slice('generator:'.length)
    const gen =
      generators.find((g) => g.site === key) ??
      generators.find((g) => generatorSlug(g, generators) === key) ??
      generators.find((g) => g.site.toLowerCase() === key)
    return gen ? { kind: 'generator', generator: gen } : null
  }
  if (param.startsWith('generators:')) {
    const sites = param.slice('generators:'.length).split(',')
    const gens = sites.map((s) => generators.find((g) => g.site === s)).filter(Boolean) as Generator[]
    if (gens.length === 1) return { kind: 'generator', generator: gens[0] }
    return gens.length > 1 ? { kind: 'generators', generators: gens } : null
  }
  if (param.startsWith('substation:')) {
    const key = param.slice('substation:'.length)
    const sub =
      substations.find((s) => s.siteId === key) ??
      substations.find((s) => substationSlug(s, substations) === key) ??
      substations.find((s) => s.siteId.toLowerCase() === key)
    return sub ? { kind: 'substation', substation: sub } : null
  }
  if (param.startsWith('substations:')) {
    const siteIds = param.slice('substations:'.length).split(',')
    const subs = siteIds.map((id) => substations.find((s) => s.siteId === id)).filter(Boolean) as Substation[]
    if (subs.length === 1) return { kind: 'substation', substation: subs[0] }
    return subs.length > 1 ? { kind: 'substations', substations: subs } : null
  }
  return null
}

// The state kept in the URL, read from it once on load and written back whole
// whenever any of it changes, so the URL never depends on which part changed
// first. The URL's ?node= is resolved against the definitions once they load.
export function useUrlState(generators: Generator[], substations: Substation[]) {
  const [initial] = useState(readUrl)
  // ?node= stays in the URL as it was until it's resolved
  const [linkedNode, setLinkedNode] = useState(initial.node)
  // ...and the path it came from stays too
  const [linkedPath, setLinkedPath] = useState(initial.nodePath)
  const [selectedNode, setSelectedNode] = useState<SelectedNode>(null)
  const [dateMode, setDateMode] = useState(initial.dateMode)
  const [compare, setCompare] = useState(initial.compare)
  const [viewMode, setViewModeState] = useState(initial.viewMode)
  const [tradingPeriod, setTradingPeriod] = useState(initial.tradingPeriod)
  const [units, setUnits] = useState(initial.units)
  const [island, setIsland] = useState(initial.island)
  const [activeFuels, setActiveFuels] = useState(initial.activeFuels)
  const [chartSettings, setChartSettings] = useState(initial.chartSettings)
  const [mapStyle, setMapStyle] = useState(initial.mapStyle)
  const [expanded, setExpanded] = useState(initial.expanded)
  const [pipelineOpen, setPipelineOpen] = useState(initial.pipelineOpen)
  const [pipelineFilters, setPipelineFilters] = useState(initial.pipelineFilters)
  // The generator the URL opened at, once it's found, which the map zooms in on
  // (see Map). Picking another node does away with it, but closing the panel
  // doesn't, as on mobile that's the way to the map.
  const [openedGenerator, setOpenedGenerator] = useState<GeneratorNode | null>(null)

  // Offers opens at the first trading period, unless a link gave one
  const setViewMode = useCallback((mode: ViewMode) => {
    setViewModeState(mode)
    if (mode === 'generation') setTradingPeriod(1)
  }, [])

  // The Offers view belongs to the generator panel, so goes when it does
  const showNode = useCallback(
    (node: SelectedNode) => {
      setLinkedNode(null)
      setLinkedPath(null)
      setSelectedNode(node)
      if (node !== null) setOpenedGenerator(null)
      if (node === null || node.kind === 'substation' || node.kind === 'substations' || node.kind === 'hvdc')
        setViewMode('generation')
    },
    [setViewMode],
  )
  // Another node's picked with all its units charted. The link's node keeps the link's.
  const selectNode = useCallback(
    (node: SelectedNode) => {
      setUnits(null)
      showNode(node)
    },
    [showNode],
  )

  useEffect(() => {
    if (linkedNode === null || (generators.length === 0 && substations.length === 0)) return
    const node = resolveNode(linkedNode, generators, substations)
    showNode(node)
    if (node?.kind === 'generator') setOpenedGenerator(node)
  }, [linkedNode, generators, substations, showNode])

  // The pipeline opens with every project, unless a link gave filters, so
  // closing it clears them
  const openPipeline = useCallback((open: boolean) => {
    setPipelineOpen(open)
    if (!open) setPipelineFilters(DEFAULT_PIPELINE_FILTERS)
  }, [])

  // Back from /pipeline closes the pipeline modal, and Forward opens it again
  // with the filters it had
  useEffect(() => {
    const onPopState = () => {
      setPipelineOpen(window.location.pathname === '/pipeline')
      setPipelineFilters(readPipelineFilters(new URLSearchParams(window.location.search)))
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const node = linkedNode ?? (selectedNode && nodeParam(selectedNode))
  const nodePath =
    linkedNode !== null
      ? linkedPath
      : selectedNode && stationPath(selectedNode, generators, substations, dateMode.kind === 'all')
  useEffect(() => {
    writeUrl({
      node,
      nodePath,
      dateMode,
      compare,
      viewMode,
      tradingPeriod,
      units,
      island,
      activeFuels,
      chartSettings,
      mapStyle,
      expanded,
      pipelineOpen,
      pipelineFilters,
    })
  }, [
    node,
    nodePath,
    dateMode,
    compare,
    viewMode,
    tradingPeriod,
    units,
    island,
    activeFuels,
    chartSettings,
    mapStyle,
    expanded,
    pipelineOpen,
    pipelineFilters,
  ])

  return {
    selectedNode,
    selectNode,
    openedGenerator,
    dateMode,
    setDateMode,
    compare,
    setCompare,
    viewMode,
    setViewMode,
    tradingPeriod,
    setTradingPeriod,
    units,
    setUnits,
    island,
    setIsland,
    activeFuels,
    setActiveFuels,
    chartSettings,
    setChartSettings,
    mapStyle,
    setMapStyle,
    expanded,
    setExpanded,
    pipelineOpen,
    setPipelineOpen: openPipeline,
    pipelineFilters,
    setPipelineFilters,
  }
}

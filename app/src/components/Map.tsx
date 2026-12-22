import { useEffect, useMemo, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { useDefinitions } from '../hooks/useDefinitions'
import { useOutages } from '../hooks/useOutages'
import { isLiveMode, isPastMode, periodOf } from '../hooks/useDispatchData'
import type { DateMode } from '../hooks/useDispatchData'
import {
  generatorAreasToGeoJson,
  generatorsToGeoJson,
  substationsToGeoJson,
  underConstructionToGeoJson,
} from '../utils/geo'
import type { GeneratorAreas, UnderConstructionUnit } from '../utils/geo'
import { underConstruction } from '../data/underConstruction'
import { MAPLIBRE_COLOUR_EXPRESSION, MAPLIBRE_VOLTAGE_COLOUR_EXPRESSION } from '../utils/colours'
import { unitsByNode } from '../utils/generators'
import {
  HVDC_CABLE,
  HVDC_CABLE_ANGLE,
  HVDC_CABLE_MIDDLE,
  HVDC_DESIGN_KV,
  hvdcDirection,
  latestHvdcNorth,
} from '../utils/hvdc'
import { buildGridNetwork } from '../utils/gridNetwork'
import type { GridNetwork } from '../utils/gridNetwork'
import { estimateLineFlows, flowArrowsToGeoJson, lineSectionsToGeoJson } from '../utils/lineFlows'
import type { LineFlows } from '../utils/lineFlows'
import { generatorPopupHtml, linesPopupHtml, substationPopupHtml, underConstructionPopupHtml } from './mapPopups'
import { fetchTransmissionLines } from '../api'
import { DATA_ATTRIBUTION_HTML } from '../attribution'
import type { OutageData } from '../api'
import type { InitialView } from '../utils/mapView'
import type { Generator, GeneratorNode, Substation, SubstationNode, SelectedNode, RecentData } from '../types'
import { substationsOf } from '../utils/substations'

// maplibre's worker is a separate file. Vite bundles it (?worker&url) and maplibre is
// told where it ended up, as it can't find it beside its own module once bundled.
maplibregl.setWorkerUrl(maplibreWorkerUrl)

const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty'
const LINZ_AERIAL_URL =
  'https://basemaps.linz.govt.nz/v1/tiles/aerial/WebMercatorQuad/{z}/{x}/{y}.webp?api=c01kw0f06zmga8j2dmxg0fjz0ny'
const INITIAL_CENTER: [number, number] = [172.5, -41.3]
const INITIAL_ZOOM = 5
// How far in the map opens on a generator's page, enough to see the station and what's around it
const OPENED_GENERATOR_ZOOM = 11

// The HVDC's hover areas, wider than its lines: its overhead line, and its cables across Cook Strait
const HVDC_HOVER_LAYERS = ['hvdc-line-hover-layer', 'hvdc-cables-hover-layer']
// The lines' hover area while their flows are shown
const LINE_FLOW_HOVER_LAYER = 'line-flows-hover-layer'
// Where the HVDC and the lines run close enough together to be hovered at once,
// they share the popup
const LINE_HOVER_LAYERS = [...HVDC_HOVER_LAYERS, LINE_FLOW_HOVER_LAYER]
// How wide they are (px): for a mouse, and on mobile for a finger
const LINE_HOVER_WIDTH = { mouse: 10, touch: 20 }

// The ground the generators cover (see generatorAreasToGeoJson). They show once they're big
// enough to make out, and hovering or clicking anywhere on one is as on its generator.
const GENERATOR_AREAS_LAYER = 'generator-areas-layer'
const GENERATOR_AREAS_MIN_ZOOM = 8
const GENERATOR_LAYERS = ['generators-layer', GENERATOR_AREAS_LAYER]

// Hoverable layers in priority order: generators > under-construction > substations >
// generators' areas > HVDC > lines. This prevents a nearby substation from stealing the
// popup when the cursor is over a generator, the area of a generator from stealing it from
// the stations inside it, and the HVDC and the lines from stealing it from the stations
// along them.
const HOVER_LAYERS = [
  'generators-layer',
  'under-construction-layer',
  'substations-layer',
  GENERATOR_AREAS_LAYER,
  ...LINE_HOVER_LAYERS,
]

// Those of them that clicking opens nothing for
const HOVER_ONLY_LAYERS = ['under-construction-layer', LINE_FLOW_HOVER_LAYER]

// Each hoverable source promotes its id property to the feature id, or numbers its features,
// so this names the features under the cursor and the popup is only rebuilt when they change.
// The HVDC's popup is the same all along it, so it's one feature.
const hoverKey = (features: maplibregl.MapGeoJSONFeature[]) =>
  [...new Set(features.map((f) => (HVDC_HOVER_LAYERS.includes(f.layer.id) ? 'hvdc' : `${f.layer.id}:${f.id}`)))]
    .sort()
    .join()

// What the open panel is for: circled, or for the HVDC, its lines in this colour
const SELECTED_COLOUR = '#3b82f6'

// The HVDC's overhead line
const HVDC_LINE_FILTER: maplibregl.ExpressionSpecification = [
  '==',
  ['to-number', ['get', 'designvolt']],
  HVDC_DESIGN_KV,
]

// The HVDC's lines, a touch darker than the grey of the voltages without a colour of
// their own, and the chevrons on its cables for the way it's flowing, darker again to
// stand out on them
const HVDC_COLOUR = '#76817f'
const HVDC_CHEVRON_COLOUR = '#5f6b6d'
const HVDC_HALO = 'rgba(255,255,255,0.8)'
// Its lines' width (px), thicker than the other lines' to be easier to see, and how
// much wider their white outline is
const HVDC_WIDTH = 2
const HVDC_OUTLINE_WIDTH = 1.5

// The chevrons show once Cook Strait is wide enough on the map to hold them
const HVDC_CHEVRONS_MIN_ZOOM = 7.5

// Three chevrons pointing east, each over a white halo to stand out on the cables and
// the satellite map. They're lit in turn the way they point (see index.css).
const HVDC_CHEVRONS_SVG = `<svg width="44" height="20" viewBox="0 0 44 20" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${[
  7, 18, 29,
]
  .map((x) => {
    const d = `M${x} 4 L${x + 8} 10 L${x} 16`
    return `<g><path d="${d}" stroke="${HVDC_HALO}" stroke-width="7"/><path d="${d}" stroke="${HVDC_CHEVRON_COLOUR}" stroke-width="3.5"/></g>`
  })
  .join('')}</svg>`

// The lines' estimated flows (see lineFlows), shown on the power flow page: each
// section of a line thicker the more it carries, a chevron partway along it the
// way it's flowing, as the HVDC's, and its estimate when hovered. The HVDC's lines
// are as thick as the others' for its flow.
const LINE_FLOW_LAYERS = ['line-flows-layer', 'line-flow-arrows-layer', LINE_FLOW_HOVER_LAYER]
// Each line's width (px) at these MW, and in between
const LINE_FLOW_WIDTHS: [number, number][] = [
  [0, 1.5],
  [100, 3],
  [400, 6],
  [1000, 9],
]
const LINE_FLOW_WIDTH: maplibregl.ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['coalesce', ['feature-state', 'mw'], 0],
  ...LINE_FLOW_WIDTHS.flat(),
]
function lineFlowWidth(mw: number): number {
  const above = LINE_FLOW_WIDTHS.findIndex(([at]) => mw < at)
  if (above === -1) return LINE_FLOW_WIDTHS[LINE_FLOW_WIDTHS.length - 1][1]
  if (above === 0) return LINE_FLOW_WIDTHS[0][1]
  const [[mw0, px0], [mw1, px1]] = [LINE_FLOW_WIDTHS[above - 1], LINE_FLOW_WIDTHS[above]]
  return px0 + ((px1 - px0) * (mw - mw0)) / (mw1 - mw0)
}
const LINE_FLOW_CHEVRON = 'line-flow-chevron'
// A chevron's size, bigger for a bigger flow, and smaller the further out the map's
// zoomed, where the lines' sections are shorter on screen, so they don't overlap
const chevronSize = (scale: number): maplibregl.ExpressionSpecification => [
  'interpolate',
  ['linear'],
  ['get', 'mw'],
  0,
  0.8 * scale,
  400,
  1.1 * scale,
  1000,
  1.4 * scale,
]
const LINE_FLOW_CHEVRON_SIZE: maplibregl.ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['zoom'],
  6,
  chevronSize(0.45),
  10,
  chevronSize(0.6),
  13,
  chevronSize(1),
]
const NO_FEATURES: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

// One of the HVDC's chevrons, pointing north, for the map to turn to a flow's bearing
function lineFlowChevron(): ImageData {
  const scale = 2 // for high-density screens, at pixelRatio 2
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 20 * scale
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)
  ctx.lineCap = ctx.lineJoin = 'round'
  const chevron = new Path2D('M4 14 L10 6 L16 14')
  for (const [colour, width] of [
    [HVDC_HALO, 7],
    [HVDC_CHEVRON_COLOUR, 3.5],
  ] as const) {
    ctx.strokeStyle = colour
    ctx.lineWidth = width
    ctx.stroke(chevron)
  }
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

// The generation pipeline is what's being built now, so past days and ranges leave it off the map
const pipelineFor = (mode: DateMode) => (isPastMode(mode) ? [] : underConstruction)

// Where each of the selected generators or substations is, as [lng, lat]
function selectionPoints(node: GeneratorNode | SubstationNode): [number, number][] {
  if (node.kind === 'generator') return [[node.generator.location.long, node.generator.location.lat]]
  if (node.kind === 'generators') return node.generators.map((g) => [g.location.long, g.location.lat])
  return substationsOf(node).map((s) => [s.long, s.lat])
}

// The sites of the selected generators, whose areas are outlined
function selectedSites(node: SelectedNode): string[] {
  if (node?.kind === 'generator') return [node.generator.site]
  if (node?.kind === 'generators') return node.generators.map((g) => g.site)
  return []
}

interface Props {
  onGeneratorClick: (generator: Generator) => void
  onSubstationClick: (substation: Substation) => void
  onHvdcClick: () => void
  onClear: () => void
  selectedNode: SelectedNode
  // The generator the page was opened at (see useUrlState). The map zooms in on it,
  // once: as the map's made, or as it's found. A node picked any other way keeps the zoom.
  openedGenerator: GeneratorNode | null
  leftPanelOpen: boolean
  panelWidth: number
  // Where the map opens beside the panel, in place of INITIAL_CENTER and INITIAL_ZOOM
  initialView?: Pick<InitialView, 'center' | 'zoom'> | null
  recentData: RecentData | null
  // The generators in service during it are on the map, with its outages (see useOutages)
  dateMode: DateMode
  // Whether the lines' estimated flows are shown, as they are on the power flow
  // page (see FlowsPage), a hidden feature for now: nothing links to it, but it
  // links back to the home page
  showFlows?: boolean
  isMobile?: boolean
}

export default function Map({
  onGeneratorClick,
  onSubstationClick,
  onHvdcClick,
  onClear,
  selectedNode,
  openedGenerator,
  leftPanelOpen,
  panelWidth,
  initialView,
  recentData,
  dateMode,
  showFlows = false,
  isMobile = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  // Whether the map has zoomed in on openedGenerator
  const zoomedInRef = useRef(false)
  const [showAerial, setShowAerial] = useState(false)
  const [lines, setLines] = useState<GeoJSON.FeatureCollection | null>(null)
  const { generators, substations } = useDefinitions()
  const generatorsRef = useRef<Generator[]>(generators)
  const substationsRef = useRef<Substation[]>(substations)
  const nodeUnits = useMemo(() => unitsByNode(generators), [generators])
  // Loaded apart from the app, as the map's first view is too far out to show them
  const [generatorAreas, setGeneratorAreas] = useState<GeneratorAreas>({})
  useEffect(() => {
    void import('../data/generatorAreas.json').then((m) => setGeneratorAreas(m.default as GeneratorAreas))
  }, [])
  const unitsByNodeRef = useRef(nodeUnits)
  const recentDataRef = useRef<RecentData | null>(null)
  // Null while they're not shown
  const lineFlowsRef = useRef<{ network: GridNetwork; flows: LineFlows } | null>(null)
  // Rebuilds the open hover popup; set once the map has loaded
  const refreshHoverRef = useRef(() => {})
  // Set once the load handler has added the map's sources and layers
  const mapLoadedRef = useRef(false)
  const hvdcFlowMarkerRef = useRef<maplibregl.Marker | null>(null)
  // Runs `update` once the sources are added. Not isStyleLoaded(), which is false again
  // while a source reloads after setData, and 'load' doesn't fire again to run it then.
  const whenLoaded = (map: maplibregl.Map, update: () => void) =>
    mapLoadedRef.current ? update() : map.once('load', update)
  const leftPanelOpenRef = useRef(leftPanelOpen)
  useEffect(() => {
    leftPanelOpenRef.current = leftPanelOpen
  }, [leftPanelOpen])
  const panelWidthRef = useRef(panelWidth)
  useEffect(() => {
    panelWidthRef.current = panelWidth
  }, [panelWidth])
  // The share of the map's width that's its left padding, where the panel covers it
  const paddingShareRef = useRef(0)
  const isMobileRef = useRef(isMobile)
  useEffect(() => {
    isMobileRef.current = isMobile
  }, [isMobile])
  // Ahead of recentData's, so a popup refreshed for a new day's data shows that day's units
  const dateModeRef = useRef(dateMode)
  useEffect(() => {
    dateModeRef.current = dateMode
  }, [dateMode])
  useEffect(() => {
    recentDataRef.current = recentData
    refreshHoverRef.current()
  }, [recentData])
  const outages = useOutages(dateMode)
  // The nodes dispatching in the live views, where units still being commissioned are shown once they are
  const dispatching = useMemo(
    () => (isLiveMode(dateMode) && recentData ? new Set(recentData.series) : undefined),
    [dateMode, recentData],
  )
  const outagesRef = useRef<OutageData | null>(outages)
  useEffect(() => {
    outagesRef.current = outages
    refreshHoverRef.current()
  }, [outages])

  useEffect(() => {
    generatorsRef.current = generators
  }, [generators])
  useEffect(() => {
    substationsRef.current = substations
  }, [substations])
  useEffect(() => {
    unitsByNodeRef.current = nodeUnits
  }, [nodeUnits])

  useEffect(() => {
    fetchTransmissionLines()
      .then(setLines)
      .catch(() => {})
  }, [])
  const network = useMemo(
    () => (showFlows && lines && substations.length > 0 ? buildGridNetwork(lines, substations) : null),
    [showFlows, lines, substations],
  )
  // At the newest of the data's intervals, as the popups show
  const flows = useMemo(
    () => (network && recentData ? estimateLineFlows(network, recentData) : null),
    [network, recentData],
  )

  // Keep callback refs so map event handlers always see the latest callbacks
  const onGeneratorClickRef = useRef(onGeneratorClick)
  const onSubstationClickRef = useRef(onSubstationClick)
  const onHvdcClickRef = useRef(onHvdcClick)
  const onClearRef = useRef(onClear)
  useEffect(() => {
    onGeneratorClickRef.current = onGeneratorClick
  }, [onGeneratorClick])
  useEffect(() => {
    onSubstationClickRef.current = onSubstationClick
  }, [onSubstationClick])
  useEffect(() => {
    onHvdcClickRef.current = onHvdcClick
  }, [onHvdcClick])
  useEffect(() => {
    onClearRef.current = onClear
  }, [onClear])

  useEffect(() => {
    if (!containerRef.current) return

    // On mobile the map's only made once the panel's closed, by when the generator's been found
    const opened = openedGenerator && { center: selectionPoints(openedGenerator)[0], zoom: OPENED_GENERATOR_ZOOM }
    zoomedInRef.current = !!opened
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE_URL,
      center: opened?.center ?? initialView?.center ?? INITIAL_CENTER,
      zoom: opened?.zoom ?? initialView?.zoom ?? INITIAL_ZOOM,
      attributionControl: { compact: true, customAttribution: DATA_ATTRIBUTION_HTML },
    })
    // Compact attribution starts open until the map is first dragged; start on just its ⓘ button
    map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')

    map.addControl(new maplibregl.NavigationControl(), 'top-right')

    // The chevrons on the HVDC's cables for the way it's flowing, added to the map while
    // em6 has a flow (see hvdcFlow below). A marker, so the browser animates them without
    // the map redrawing every frame. Turned with the map, to lie along the cables.
    const chevrons = document.createElement('div')
    chevrons.className = 'hvdc-flow'
    chevrons.innerHTML = HVDC_CHEVRONS_SVG
    hvdcFlowMarkerRef.current = new maplibregl.Marker({ element: chevrons, rotationAlignment: 'map' }).setLngLat(
      HVDC_CABLE_MIDDLE,
    )
    const showChevrons = () => chevrons.classList.toggle('is-hidden', map.getZoom() < HVDC_CHEVRONS_MIN_ZOOM)
    showChevrons()
    map.on('zoom', showChevrons)

    // The panel keeps its share of the window as that's resized, so the padding does too,
    // which keeps what's centred beside the panel there
    map.on('resize', () =>
      map.setPadding({ left: paddingShareRef.current * window.innerWidth, right: 0, top: 0, bottom: 0 }),
    )

    map.on('load', () => {
      if (leftPanelOpenRef.current && !isMobileRef.current) {
        map.setPadding({ left: panelWidthRef.current, right: 0, top: 0, bottom: 0 })
      }

      map.addSource('linz-aerial', {
        type: 'raster',
        tiles: [LINZ_AERIAL_URL],
        tileSize: 256,
        // Credited in DATA_ATTRIBUTION_HTML, so it shows in either map style
      })
      map.addLayer({
        id: 'linz-aerial-layer',
        type: 'raster',
        source: 'linz-aerial',
        layout: { visibility: 'none' },
        paint: { 'raster-opacity': 1 },
      })

      // Beneath the lines, so they show crossing a station, as the HVDC does Benmore
      map.addSource('generator-areas', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        promoteId: 'site',
      })
      map.addLayer({
        id: GENERATOR_AREAS_LAYER,
        type: 'fill',
        source: 'generator-areas',
        minzoom: GENERATOR_AREAS_MIN_ZOOM,
        paint: { 'fill-color': MAPLIBRE_COLOUR_EXPRESSION, 'fill-opacity': 0.2 },
      })
      map.addLayer({
        id: 'generator-areas-outline-layer',
        type: 'line',
        source: 'generator-areas',
        minzoom: GENERATOR_AREAS_MIN_ZOOM,
        paint: { 'line-color': MAPLIBRE_COLOUR_EXPRESSION, 'line-width': 1.5, 'line-opacity': 0.8 },
      })
      // The selected generators' areas, outlined in the selection's blue (see selectedNode below)
      map.addLayer({
        id: 'generator-areas-selected-layer',
        type: 'line',
        source: 'generator-areas',
        minzoom: GENERATOR_AREAS_MIN_ZOOM,
        filter: ['literal', false],
        paint: { 'line-color': SELECTED_COLOUR, 'line-width': 2.5 },
      })

      map.addSource('transmission-lines', {
        type: 'geojson',
        data: NO_FEATURES,
      })
      // The HVDC, from Benmore to Haywards, thicker than the other lines to be easier to see,
      // and outlined in white for the satellite map. Beneath the other lines, so it doesn't
      // cover them where they meet or run alongside it. Its undersea cables, which the
      // transmission lines leave out, carry its overhead line across Cook Strait, dashed as
      // they're under the sea.
      map.addSource('hvdc-cables', {
        type: 'geojson',
        data: { type: 'Feature', geometry: { type: 'LineString', coordinates: HVDC_CABLE }, properties: {} },
      })
      const hvdcOutline: maplibregl.LineLayerSpecification['paint'] = {
        'line-color': '#ffffff',
        'line-width': HVDC_WIDTH + HVDC_OUTLINE_WIDTH,
        'line-opacity': 0.5,
      }
      map.addLayer({
        id: 'hvdc-line-outline-layer',
        type: 'line',
        source: 'transmission-lines',
        filter: HVDC_LINE_FILTER,
        layout: { 'line-cap': 'round' },
        paint: hvdcOutline,
      })
      map.addLayer({
        id: 'hvdc-cables-outline-layer',
        type: 'line',
        source: 'hvdc-cables',
        layout: { 'line-cap': 'round' },
        paint: hvdcOutline,
      })
      map.addLayer({
        id: 'hvdc-line-layer',
        type: 'line',
        source: 'transmission-lines',
        filter: HVDC_LINE_FILTER,
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': HVDC_COLOUR, 'line-width': HVDC_WIDTH },
      })
      map.addLayer({
        id: 'hvdc-cables-layer',
        type: 'line',
        source: 'hvdc-cables',
        paint: { 'line-color': HVDC_COLOUR, 'line-width': HVDC_WIDTH, 'line-dasharray': [3, 2] },
      })
      map.addLayer({
        id: 'transmission-lines-layer',
        type: 'line',
        source: 'transmission-lines',
        filter: ['!', HVDC_LINE_FILTER], // drawn on its own, just beneath
        paint: {
          'line-color': MAPLIBRE_VOLTAGE_COLOUR_EXPRESSION,
          'line-width': 1.5,
          'line-opacity': 0.7,
        },
      })
      // Over the lines they're estimated for, which show beneath them where a line
      // has nothing estimated
      map.addSource('line-flows', { type: 'geojson', data: NO_FEATURES })
      map.addLayer({
        id: 'line-flows-layer',
        type: 'line',
        source: 'line-flows',
        layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': MAPLIBRE_VOLTAGE_COLOUR_EXPRESSION,
          'line-width': LINE_FLOW_WIDTH,
          'line-opacity': 0.85,
        },
      })
      map.addImage(LINE_FLOW_CHEVRON, lineFlowChevron(), { pixelRatio: 2 })
      map.addSource('line-flow-arrows', { type: 'geojson', data: NO_FEATURES })
      map.addLayer({
        id: 'line-flow-arrows-layer',
        type: 'symbol',
        source: 'line-flow-arrows',
        layout: {
          visibility: 'none',
          'icon-image': LINE_FLOW_CHEVRON,
          'icon-rotate': ['get', 'bearing'],
          'icon-rotation-alignment': 'map',
          'icon-size': LINE_FLOW_CHEVRON_SIZE,
          // Never hiding the map's place names, nor hidden by them, the biggest flows' on top
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'symbol-sort-key': ['get', 'mw'],
        },
        // Zoomed out, only the bigger flows' show, so they don't crowd the map
        paint: {
          'icon-opacity': [
            'step',
            ['zoom'],
            ['case', ['>=', ['get', 'mw'], 150], 1, 0],
            6.5,
            ['case', ['>=', ['get', 'mw'], 40], 1, 0],
            7.5,
            1,
          ],
        },
      })
      // Hovering anywhere along the HVDC shows its flow, and along a line its estimated
      // flow while they're shown. Unseen, and wider than the lines to be easier to find
      // (wider again on mobile, see LINE_HOVER_WIDTH).
      const hoverPaint: maplibregl.LineLayerSpecification['paint'] = {
        'line-color': '#000000',
        'line-width': LINE_HOVER_WIDTH.mouse,
        'line-opacity': 0,
      }
      map.addLayer({
        id: LINE_FLOW_HOVER_LAYER,
        type: 'line',
        source: 'line-flows',
        layout: { visibility: 'none' },
        paint: hoverPaint,
      })
      map.addLayer({
        id: 'hvdc-line-hover-layer',
        type: 'line',
        source: 'transmission-lines',
        filter: HVDC_LINE_FILTER,
        paint: hoverPaint,
      })
      map.addLayer({ id: 'hvdc-cables-hover-layer', type: 'line', source: 'hvdc-cables', paint: hoverPaint })

      map.addSource('under-construction', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        promoteId: 'id',
      })
      map.addLayer({
        id: 'under-construction-layer',
        type: 'circle',
        source: 'under-construction',
        paint: {
          'circle-color': MAPLIBRE_COLOUR_EXPRESSION,
          'circle-radius': 5,
          'circle-stroke-width': 1,
          'circle-stroke-color': '#ffffff',
        },
      })

      map.addSource('substations', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        promoteId: 'siteId',
      })
      map.addLayer({
        id: 'substations-layer',
        type: 'circle',
        source: 'substations',
        paint: {
          'circle-color': '#888888',
          'circle-radius': 4,
          'circle-stroke-width': 1,
          'circle-stroke-color': '#ffffff',
        },
      })

      map.addSource('generators', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        promoteId: 'site',
      })
      map.addLayer({
        id: 'generators-layer',
        type: 'circle',
        source: 'generators',
        paint: {
          'circle-color': MAPLIBRE_COLOUR_EXPRESSION,
          'circle-radius': 7,
          'circle-stroke-width': 1,
          'circle-stroke-color': '#ffffff',
        },
      })

      map.addSource('selected-node', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      })
      map.addLayer({
        id: 'selected-node-layer',
        type: 'circle',
        source: 'selected-node',
        paint: {
          'circle-color': 'transparent',
          'circle-radius': 13,
          'circle-stroke-width': 3,
          'circle-stroke-color': SELECTED_COLOUR,
        },
      })

      // Place names (towns, cities, regions, the country) above everything added here, so
      // the generators and substations don't hide them. Other basemap labels, like roads
      // and points of interest, stay beneath.
      for (const layer of map.getStyle().layers) {
        if (layer.type === 'symbol' && layer['source-layer'] === 'place') map.moveLayer(layer.id)
      }
      mapLoadedRef.current = true

      // The generator on the layer under the click
      const generatorAt = (point: maplibregl.PointLike, layer: string) => {
        const site = map.queryRenderedFeatures(point, { layers: [layer] })[0]?.properties?.site as string | undefined
        return site === undefined ? undefined : generatorsRef.current.find((g) => g.site === site)
      }

      map.on('click', (e) => {
        // Generators take priority over substations when both overlap
        const generator = generatorAt(e.point, 'generators-layer')
        if (generator) {
          onGeneratorClickRef.current(generator)
          return
        }

        const subFeatures = map.queryRenderedFeatures(e.point, { layers: ['substations-layer'] })
        if (subFeatures.length > 0) {
          const siteId = subFeatures[0].properties?.siteId as string | undefined
          const substation = substationsRef.current.find((s) => s.siteId === siteId)
          if (substation) onSubstationClickRef.current(substation)
          return
        }

        // One being built has only its popup, so clicking it leaves the panel as it is
        if (map.queryRenderedFeatures(e.point, { layers: ['under-construction-layer'] }).length > 0) return

        // Then anywhere on a generator's area, as a substation inside it is picked above
        const generatorOfArea = generatorAt(e.point, GENERATOR_AREAS_LAYER)
        if (generatorOfArea) {
          onGeneratorClickRef.current(generatorOfArea)
          return
        }

        // Then the HVDC, anywhere along it
        if (map.queryRenderedFeatures(e.point, { layers: HVDC_HOVER_LAYERS }).length > 0) {
          onHvdcClickRef.current()
          return
        }

        onClearRef.current()
      })

      const hoverPopup = new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 10,
        maxWidth: '380px',
      })
      // One feature, or the lines under the cursor where they run close together
      let hovered: maplibregl.MapGeoJSONFeature[] = []

      const hoverHtml = (features: maplibregl.MapGeoJSONFeature[]): string | null => {
        const [feature] = features
        if (!feature) return null
        const p = feature.properties
        if (GENERATOR_LAYERS.includes(feature.layer.id)) {
          const generator = generatorsRef.current.find((g) => g.site === p.site)
          return generator
            ? generatorPopupHtml(
                generator,
                recentDataRef.current,
                outagesRef.current,
                periodOf(dateModeRef.current),
                isLiveMode(dateModeRef.current),
                pipelineFor(dateModeRef.current),
                unitsByNodeRef.current,
              )
            : null
        }
        if (feature.layer.id === 'under-construction-layer') {
          return underConstructionPopupHtml(
            String(p.name ?? ''),
            JSON.parse(String(p.units ?? '[]')) as UnderConstructionUnit[],
          )
        }
        if (LINE_HOVER_LAYERS.includes(feature.layer.id)) {
          // The HVDC has none on past days EMI hasn't published its flows for
          const transfer = features.some((f) => HVDC_HOVER_LAYERS.includes(f.layer.id))
            ? latestHvdcNorth(recentDataRef.current)
            : null
          const lineFlows = lineFlowsRef.current
          const sections = lineFlows
            ? [...new Set(features.filter((f) => f.layer.id === LINE_FLOW_HOVER_LAYER).map((f) => Number(f.id)))].map(
                (index) => ({ index, mw: lineFlows.flows.sections[index] }),
              )
            : []
          return linesPopupHtml(transfer, lineFlows?.network ?? null, sections)
        }
        const substation = substationsRef.current.find((s) => s.siteId === p.siteId)
        return substation ? substationPopupHtml(substation, recentDataRef.current, unitsByNodeRef.current) : null
      }

      // Builds the popup for the hovered features; only called when they or the data change
      const renderHover = () => {
        const html = hoverHtml(hovered)
        map.getCanvas().style.cursor =
          html && hovered.some((f) => !HOVER_ONLY_LAYERS.includes(f.layer.id)) ? 'pointer' : ''
        if (!html) {
          hoverPopup.remove()
          return
        }
        hoverPopup.setHTML(html)
        if (!hoverPopup.isOpen()) hoverPopup.addTo(map)
      }
      refreshHoverRef.current = () => {
        if (hovered.length > 0) renderHover()
      }

      map.on('mousemove', (e) => {
        const features = map.queryRenderedFeatures(e.point, { layers: HOVER_LAYERS })
        const feature = HOVER_LAYERS.map((layer) => features.find((f) => f.layer.id === layer)).find((f) => f)
        // On a line, those within its hover area's width run close enough to it to share the popup
        const near = (isMobileRef.current ? LINE_HOVER_WIDTH.touch : LINE_HOVER_WIDTH.mouse) / 2
        const nearPoint = (dx: number, dy: number): [number, number] => [e.point.x + dx, e.point.y + dy]
        const next = !feature
          ? []
          : LINE_HOVER_LAYERS.includes(feature.layer.id)
            ? map.queryRenderedFeatures([nearPoint(-near, -near), nearPoint(near, near)], { layers: LINE_HOVER_LAYERS })
            : [feature]
        // Following the cursor is cheap; the popup is rebuilt only when the cursor reaches other features
        hoverPopup.setLngLat(e.lngLat)
        if (hoverKey(next) === hoverKey(hovered)) return
        hovered = next
        renderHover()
      })

      map.getCanvas().addEventListener('mouseleave', () => {
        hovered = []
        renderHover()
      })
    })

    mapRef.current = map
    return () => map.remove()
    // The map is built once; initialView and openedGenerator are only where it starts
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const generatorPoints = useMemo(
    () => generatorsToGeoJson(generators, periodOf(dateMode), dispatching),
    [generators, dateMode, dispatching],
  )
  useEffect(() => {
    const map = mapRef.current
    if (!map || generators.length === 0) return
    const update = () => {
      void map.getSource<maplibregl.GeoJSONSource>('generators')?.setData(generatorPoints)
    }
    whenLoaded(map, update)
  }, [generators, generatorPoints])

  useEffect(() => {
    const map = mapRef.current
    if (!map || generators.length === 0) return
    const update = () => {
      const src = map.getSource<maplibregl.GeoJSONSource>('generator-areas')
      void src?.setData(generatorAreasToGeoJson(generatorAreas, generatorPoints))
    }
    whenLoaded(map, update)
  }, [generators, generatorPoints, generatorAreas])

  useEffect(() => {
    const map = mapRef.current
    if (!map || generators.length === 0) return
    const update = () => {
      const src = map.getSource<maplibregl.GeoJSONSource>('under-construction')
      void src?.setData(underConstructionToGeoJson(pipelineFor(dateMode), generators, periodOf(dateMode), dispatching))
    }
    whenLoaded(map, update)
  }, [generators, dateMode, dispatching])

  // The chevrons point east along the cables for a flow north, as the North Island is
  // to the right of Cook Strait, or west for a flow south. Past days' dispatch has no
  // HVDC, so they have none.
  const hvdcFlow = hvdcDirection(latestHvdcNorth(recentData))
  useEffect(() => {
    const map = mapRef.current
    const marker = hvdcFlowMarkerRef.current
    if (!map || !marker) return
    if (!hvdcFlow) {
      marker.remove()
      return
    }
    // Marker rotation is clockwise, and the cables run anticlockwise of east
    marker.setRotation((hvdcFlow === 'north' ? 0 : 180) - HVDC_CABLE_ANGLE).addTo(map)
  }, [hvdcFlow])

  useEffect(() => {
    const map = mapRef.current
    if (!map || substations.length === 0) return
    const update = () => {
      const src = map.getSource<maplibregl.GeoJSONSource>('substations')
      void src?.setData(substationsToGeoJson(substations))
    }
    whenLoaded(map, update)
  }, [substations])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const update = () => {
      const src = map.getSource<maplibregl.GeoJSONSource>('selected-node')
      if (!src) return
      // The HVDC is picked out in the selection's blue rather than circled
      const hvdcColour = selectedNode?.kind === 'hvdc' ? SELECTED_COLOUR : HVDC_COLOUR
      for (const layer of ['hvdc-line-layer', 'hvdc-cables-layer'])
        map.setPaintProperty(layer, 'line-color', hvdcColour)
      map.setFilter('generator-areas-selected-layer', ['in', ['get', 'site'], ['literal', selectedSites(selectedNode)]])
      if (!selectedNode || selectedNode.kind === 'hvdc') {
        void src.setData({ type: 'FeatureCollection', features: [] })
        return
      }
      void src.setData({
        type: 'FeatureCollection',
        features: selectionPoints(selectedNode).map((coords) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: coords },
          properties: {},
        })),
      })
    }
    whenLoaded(map, update)
  }, [selectedNode])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const panelPadding = isMobile
      ? { left: 0, right: 0, top: 0, bottom: 0 }
      : { left: panelWidthRef.current, right: 0, top: 0, bottom: 0 }
    const zeroPadding = { left: 0, right: 0, top: 0, bottom: 0 }
    const besidePanel = leftPanelOpen || (selectedNode && selectedNode.kind !== 'hvdc')
    paddingShareRef.current = besidePanel ? panelPadding.left / window.innerWidth : 0

    // The HVDC runs the length of the South Island, so the map stays where it was clicked
    if (selectedNode && selectedNode.kind !== 'hvdc') {
      // A selection of several is centred on the first
      const center = selectionPoints(selectedNode)[0]
      if (selectedNode === openedGenerator && !zoomedInRef.current) {
        zoomedInRef.current = true
        map.jumpTo({ center, zoom: OPENED_GENERATOR_ZOOM, padding: panelPadding })
      } else {
        map.easeTo({ center, padding: panelPadding, duration: isMobile ? 0 : 400 })
      }
    } else {
      map.easeTo({ padding: leftPanelOpen ? panelPadding : zeroPadding, duration: 300 })
    }
  }, [selectedNode, openedGenerator, leftPanelOpen, isMobile])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const set = () => {
      if (map.getLayer('linz-aerial-layer')) {
        map.setLayoutProperty('linz-aerial-layer', 'visibility', showAerial ? 'visible' : 'none')
      }
    }
    whenLoaded(map, set)
  }, [showAerial])

  // A finger is less precise than a mouse, so on mobile the HVDC and the lines are easier to tap
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    whenLoaded(map, () => {
      for (const layer of LINE_HOVER_LAYERS)
        map.setPaintProperty(layer, 'line-width', isMobile ? LINE_HOVER_WIDTH.touch : LINE_HOVER_WIDTH.mouse)
    })
  }, [isMobile])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !lines) return
    whenLoaded(map, () => {
      void map.getSource<maplibregl.GeoJSONSource>('transmission-lines')?.setData(lines)
    })
  }, [lines])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !network) return
    whenLoaded(map, () => {
      void map.getSource<maplibregl.GeoJSONSource>('line-flows')?.setData(lineSectionsToGeoJson(network))
    })
  }, [network])

  useEffect(() => {
    lineFlowsRef.current = showFlows && network && flows ? { network, flows } : null
    refreshHoverRef.current()
  }, [showFlows, network, flows])

  // Each section's MW is set on it as feature state, rather than redrawing all
  // of the lines each interval, but its chevron turns with the flow
  useEffect(() => {
    const map = mapRef.current
    if (!map || !network) return
    whenLoaded(map, () => {
      network.sections.forEach((_, i) =>
        map.setFeatureState({ source: 'line-flows', id: i }, { mw: flows ? Math.abs(flows.sections[i]) : 0 }),
      )
      const arrows = map.getSource<maplibregl.GeoJSONSource>('line-flow-arrows')
      void arrows?.setData(flows ? flowArrowsToGeoJson(network, flows.sections) : NO_FEATURES)
    })
  }, [network, flows])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    whenLoaded(map, () => {
      for (const layer of LINE_FLOW_LAYERS) map.setLayoutProperty(layer, 'visibility', showFlows ? 'visible' : 'none')
    })
  }, [showFlows])

  // With the flows shown, the HVDC's as thick as a line carrying its transfer, the
  // one the lines' flows are estimated with
  const hvdcWidth = showFlows && flows ? lineFlowWidth(Math.abs(flows.hvdcNorth)) : HVDC_WIDTH
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    whenLoaded(map, () => {
      for (const layer of ['hvdc-line-layer', 'hvdc-cables-layer']) map.setPaintProperty(layer, 'line-width', hvdcWidth)
      for (const layer of ['hvdc-line-outline-layer', 'hvdc-cables-outline-layer'])
        map.setPaintProperty(layer, 'line-width', hvdcWidth + HVDC_OUTLINE_WIDTH)
    })
  }, [hvdcWidth])

  // How much of the map's left side the panel covers
  const panelInset = !isMobile && leftPanelOpen ? panelWidth : 0

  return (
    <div
      style={
        {
          position: 'relative',
          width: '100%',
          height: '100vh',
          '--map-panel-inset': `${panelInset}px`,
        } as React.CSSProperties
      }
    >
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      <div
        style={{
          position: 'absolute',
          top: 10,
          left: panelInset + 10,
          zIndex: 10,
          display: 'flex',
          gap: 'var(--space-md)',
        }}
      >
        <div role="group" aria-label="Map style" className="toggle-group toggle-group--map">
          {(['street', 'aerial'] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => setShowAerial(mode === 'aerial')}
              aria-pressed={(mode === 'aerial') === showAerial}
            >
              {mode === 'street' ? 'Street' : 'Satellite'}
            </button>
          ))}
        </div>
        {showFlows && (
          <div className="toggle-group toggle-group--map">
            <a href="/">← Live map</a>
          </div>
        )}
      </div>
    </div>
  )
}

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
import { HVDC_CABLE, HVDC_CABLE_ANGLE, HVDC_CABLE_MIDDLE, hvdcDirection, latestHvdcNorth } from '../utils/hvdc'
import { generatorPopupHtml, hvdcPopupHtml, substationPopupHtml, underConstructionPopupHtml } from './mapPopups'
import { TRANSMISSION_LINES_URL } from '../api'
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
// How wide they are (px): for a mouse, and on mobile for a finger
const HVDC_HOVER_WIDTH = { mouse: 10, touch: 20 }

// The ground the generators cover (see generatorAreasToGeoJson). They show once they're big
// enough to make out, and hovering or clicking anywhere on one is as on its generator.
const GENERATOR_AREAS_LAYER = 'generator-areas-layer'
const GENERATOR_AREAS_MIN_ZOOM = 8
const GENERATOR_LAYERS = ['generators-layer', GENERATOR_AREAS_LAYER]

// Hoverable layers in priority order: generators > under-construction > substations >
// generators' areas > HVDC. This prevents a nearby substation from stealing the popup when
// the cursor is over a generator, the area of a generator from stealing it from the stations
// inside it, and the HVDC from stealing it from the stations along it.
const HOVER_LAYERS = [
  'generators-layer',
  'under-construction-layer',
  'substations-layer',
  GENERATOR_AREAS_LAYER,
  ...HVDC_HOVER_LAYERS,
]

// Each hoverable source promotes its id property to the feature id, so this names the feature
// under the cursor and the popup is only rebuilt when it changes. The HVDC's popup is the same
// all along it, so it's one feature.
const hoverKey = (feature?: maplibregl.MapGeoJSONFeature) =>
  feature && (HVDC_HOVER_LAYERS.includes(feature.layer.id) ? 'hvdc' : `${feature.layer.id}:${feature.id}`)

// What the open panel is for: circled, or for the HVDC, its lines in this colour
const SELECTED_COLOUR = '#3b82f6'

// The HVDC's overhead line, the only one at 350 kV
const HVDC_LINE_FILTER: maplibregl.ExpressionSpecification = ['==', ['to-number', ['get', 'designvolt']], 350]

// The HVDC's lines, a touch darker than the grey of the voltages without a colour of
// their own, and the chevrons on its cables for the way it's flowing, darker again to
// stand out on them
const HVDC_COLOUR = '#76817f'
const HVDC_CHEVRON_COLOUR = '#5f6b6d'
const HVDC_HALO = 'rgba(255,255,255,0.8)'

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
  isMobile = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  // Whether the map has zoomed in on openedGenerator
  const zoomedInRef = useRef(false)
  const [showAerial, setShowAerial] = useState(false)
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
        data: TRANSMISSION_LINES_URL,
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
        'line-width': 3.5,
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
        paint: { 'line-color': HVDC_COLOUR, 'line-width': 2 },
      })
      map.addLayer({
        id: 'hvdc-cables-layer',
        type: 'line',
        source: 'hvdc-cables',
        paint: { 'line-color': HVDC_COLOUR, 'line-width': 2, 'line-dasharray': [3, 2] },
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
      // Hovering anywhere along the HVDC shows its flow. Unseen, and wider than its lines
      // to be easier to find (wider again on mobile, see HVDC_HOVER_WIDTH).
      const hvdcHoverPaint: maplibregl.LineLayerSpecification['paint'] = {
        'line-color': '#000000',
        'line-width': HVDC_HOVER_WIDTH.mouse,
        'line-opacity': 0,
      }
      map.addLayer({
        id: 'hvdc-line-hover-layer',
        type: 'line',
        source: 'transmission-lines',
        filter: HVDC_LINE_FILTER,
        paint: hvdcHoverPaint,
      })
      map.addLayer({ id: 'hvdc-cables-hover-layer', type: 'line', source: 'hvdc-cables', paint: hvdcHoverPaint })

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
      let hovered: maplibregl.MapGeoJSONFeature | undefined

      const hoverHtml = (feature: maplibregl.MapGeoJSONFeature): string | null => {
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
        // None on past days, as their dispatch has no HVDC
        if (HVDC_HOVER_LAYERS.includes(feature.layer.id)) {
          const transfer = latestHvdcNorth(recentDataRef.current)
          return transfer && hvdcPopupHtml(transfer)
        }
        const substation = substationsRef.current.find((s) => s.siteId === p.siteId)
        return substation ? substationPopupHtml(substation, recentDataRef.current, unitsByNodeRef.current) : null
      }

      // Builds the popup for the hovered feature; only called when that feature or the data changes
      const renderHover = () => {
        const html = hovered && hoverHtml(hovered)
        map.getCanvas().style.cursor = html ? 'pointer' : ''
        if (!html) {
          hoverPopup.remove()
          return
        }
        hoverPopup.setHTML(html)
        if (!hoverPopup.isOpen()) hoverPopup.addTo(map)
      }
      refreshHoverRef.current = () => {
        if (hovered) renderHover()
      }

      map.on('mousemove', (e) => {
        const features = map.queryRenderedFeatures(e.point, { layers: HOVER_LAYERS })
        const feature = HOVER_LAYERS.map((layer) => features.find((f) => f.layer.id === layer)).find((f) => f)
        // Following the cursor is cheap; the popup is rebuilt only when the cursor reaches another feature
        hoverPopup.setLngLat(e.lngLat)
        if (hoverKey(feature) === hoverKey(hovered)) return
        hovered = feature
        renderHover()
      })

      map.getCanvas().addEventListener('mouseleave', () => {
        hovered = undefined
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

  // A finger is less precise than a mouse, so on mobile the HVDC is easier to tap
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    whenLoaded(map, () => {
      for (const layer of HVDC_HOVER_LAYERS)
        map.setPaintProperty(layer, 'line-width', isMobile ? HVDC_HOVER_WIDTH.touch : HVDC_HOVER_WIDTH.mouse)
    })
  }, [isMobile])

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
        role="group"
        aria-label="Map style"
        className="toggle-group toggle-group--map"
        style={{ position: 'absolute', top: 10, left: panelInset + 10, zIndex: 10 }}
      >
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
    </div>
  )
}

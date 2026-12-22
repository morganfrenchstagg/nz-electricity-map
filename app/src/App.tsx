import { useState, useCallback, useEffect, useMemo, lazy, Suspense } from 'react'
import GeneratorPanel from './components/GeneratorPanel'
import SubstationPanel from './components/SubstationPanel'
import HvdcPanel from './components/HvdcPanel'
import GridOverviewPanel from './components/GridOverviewPanel'
import DataBehindModal from './components/DataBehindModal'
import type { Generator, Substation } from './types'
import { isAggregateMode, useDispatchData } from './hooks/useDispatchData'
import { priorPeriod } from './utils/compare'
import type { PriorData } from './utils/compare'
import { useDefinitions } from './hooks/useDefinitions'
import { useResizableWidth } from './hooks/useResizableWidth'
import { useIsMobile } from './hooks/useIsMobile'
import { useUrlState } from './hooks/useUrlState'
import { useTodayFallback } from './hooks/useTodayFallback'
import { viewBesideNz } from './utils/mapView'
import { substationsOf, substationsTitle } from './utils/substations'
import { todayNZ } from './utils/time'
import {
  generatorHistoricTitle,
  generatorTitle,
  HOME_TITLE,
  HVDC_TITLE,
  nodeParamOfPath,
  PIPELINE_TITLE,
  SITE_NAME,
  substationTitle,
} from './utils/stationPaths'

// maplibre is the largest library by far, so the panel doesn't wait for it
const loadMap = () => import('./components/Map')
const Map = lazy(loadMap)

// Where the map is until it's there, so nothing moves when it arrives
const mapPlaceholder = <div style={{ width: '100%', height: '100vh' }} />

export default function App() {
  const { generators, substations } = useDefinitions()
  const isMobile = useIsMobile()
  const {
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
    activeFuels,
    setActiveFuels,
    chartSettings,
    setChartSettings,
    expanded,
    setExpanded,
    pipelineOpen,
    setPipelineOpen,
  } = useUrlState(generators, substations)
  const [gridPanelVisible, setGridPanelVisible] = useState(true)
  const leftPanelOpen = selectedNode !== null || gridPanelVisible

  // On mobile the panel covers the map, so the map, with its tiles and
  // transmission lines, waits for the panel to first close. From then on it
  // stays, so reopening the panel doesn't lose it.
  const mapCovered = isMobile && leftPanelOpen
  const [mapWanted, setMapWanted] = useState(!mapCovered)
  if (!mapCovered && !mapWanted) setMapWanted(true)
  // Its code alone is fetched once the page has loaded, so Show map doesn't wait for it
  useEffect(() => {
    if (mapWanted) return
    let timer: number | undefined
    const prefetch = () => {
      timer = window.setTimeout(loadMap, 1000)
    }
    if (document.readyState === 'complete') prefetch()
    else window.addEventListener('load', prefetch, { once: true })
    return () => {
      window.removeEventListener('load', prefetch)
      window.clearTimeout(timer)
    }
  }, [mapWanted])

  const closeNode = useCallback(() => {
    selectNode(null)
  }, [selectNode])

  // On desktop the panel starts as wide as it can with all of NZ in view on the map beside it.
  // On mobile, where the panel covers the map, or a viewport too small for both, it starts
  // at 60% and the map at its default view.
  const [initialView] = useState(() => (isMobile ? null : viewBesideNz(window.innerWidth, window.innerHeight)))
  const { width: panelWidth, handleProps: resizeHandleProps } = useResizableWidth(
    initialView?.panelWidth ?? Math.round(window.innerWidth * 0.6),
  )

  // Keep the document/tab title in sync with whichever panel is open, titling a
  // station as its own page is (see stationPaths), and a generator at All as its
  // history's page. A station page keeps its title while its station is being
  // found. The pipeline, open over the grid panel, has its own.
  const historic = dateMode.kind === 'all'
  useEffect(() => {
    if (pipelineOpen && selectedNode === null && gridPanelVisible) {
      document.title = PIPELINE_TITLE
    } else if (selectedNode === null) {
      if (!nodeParamOfPath(window.location.pathname)) document.title = HOME_TITLE
    } else if (selectedNode.kind === 'generator') {
      document.title = historic
        ? generatorHistoricTitle(selectedNode.generator)
        : generatorTitle(selectedNode.generator)
    } else if (selectedNode.kind === 'substation') {
      document.title = substationTitle(selectedNode.substation)
    } else if (selectedNode.kind === 'hvdc') {
      document.title = HVDC_TITLE
    } else {
      const names =
        selectedNode.kind === 'generators'
          ? selectedNode.generators.length <= 2
            ? selectedNode.generators.map((g) => g.name).join(', ')
            : `${selectedNode.generators[0].name} +${selectedNode.generators.length - 1} more`
          : substationsTitle(substationsOf(selectedNode))
      document.title = `${names} | ${SITE_NAME}`
    }
  }, [selectedNode, pipelineOpen, gridPanelVisible, historic])

  // Single source of dispatch data for the date-driven panels, so the node
  // panels and GridOverviewPanel share one fetch instead of each running
  // their own hook (and firing duplicate requests on date changes).
  const { recentData, loadedFor, loading, error, missingDays } = useDispatchData(dateMode)
  const todayFallback = useTodayFallback(
    dateMode,
    loadedFor === dateMode && missingDays.includes(todayNZ()),
    setDateMode,
  )

  // The earlier period the view is compared with, if it is. The 5-minute
  // views' is a day or range of dispatch data, fetched here once for every
  // panel as the view's own is. The aggregate views' are fetched by each panel
  // with its own totals (see useAggregates' shift).
  const priorPeriodShown = useMemo(() => priorPeriod(dateMode, compare), [dateMode, compare])
  const priorDispatchMode = priorPeriodShown && !isAggregateMode(priorPeriodShown.mode) ? priorPeriodShown.mode : null
  const priorDispatch = useDispatchData(priorDispatchMode)
  const prior = useMemo(
    (): PriorData | null =>
      priorPeriodShown && {
        period: priorPeriodShown,
        // Until this period's own has loaded, the last one's isn't charted against it
        recentData: priorDispatch.loadedFor === priorDispatchMode ? priorDispatch.recentData : null,
        loading: priorDispatchMode !== null && priorDispatch.loading,
        error: priorDispatchMode !== null ? priorDispatch.error : null,
      },
    [
      priorPeriodShown,
      priorDispatchMode,
      priorDispatch.loadedFor,
      priorDispatch.recentData,
      priorDispatch.loading,
      priorDispatch.error,
    ],
  )

  const handleGeneratorClick = useCallback(
    (generator: Generator) => {
      selectNode({ kind: 'generator', generator })
      setGridPanelVisible(false)
    },
    [selectNode],
  )

  const handleSubstationClick = useCallback(
    (substation: Substation) => {
      selectNode({ kind: 'substation', substation })
      setGridPanelVisible(false)
    },
    [selectNode],
  )

  const handleHvdcClick = useCallback(() => {
    selectNode({ kind: 'hvdc' })
    setGridPanelVisible(false)
  }, [selectNode])

  const effectivePanelWidth = isMobile ? window.innerWidth : panelWidth

  const nodePanelProps = {
    onClose: closeNode,
    onClear: () => {
      selectNode(null)
      setGridPanelVisible(true)
    },
    dateMode,
    onDateModeChange: setDateMode,
    compare,
    onCompareChange: setCompare,
    prior,
    recentData,
    loading,
    error,
    missingDays,
    panelWidth: effectivePanelWidth,
    resizeHandleProps,
    expanded: isMobile ? true : expanded,
    onExpandedChange: setExpanded,
    onNodeChange: selectNode,
    isMobile,
  }

  return (
    <>
      {mapWanted ? (
        <Suspense fallback={mapPlaceholder}>
          <Map
            onGeneratorClick={handleGeneratorClick}
            onSubstationClick={handleSubstationClick}
            onHvdcClick={handleHvdcClick}
            onClear={() => {
              if (leftPanelOpen) {
                selectNode(null)
                setGridPanelVisible(true)
              }
            }}
            selectedNode={selectedNode}
            openedGenerator={openedGenerator}
            leftPanelOpen={leftPanelOpen}
            panelWidth={effectivePanelWidth}
            initialView={initialView}
            recentData={recentData}
            dateMode={dateMode}
            isMobile={isMobile}
          />
        </Suspense>
      ) : (
        mapPlaceholder
      )}
      {selectedNode &&
        (selectedNode.kind === 'substation' || selectedNode.kind === 'substations' ? (
          <SubstationPanel node={selectedNode} {...nodePanelProps} />
        ) : selectedNode.kind === 'hvdc' ? (
          <HvdcPanel node={selectedNode} {...nodePanelProps} />
        ) : (
          <GeneratorPanel
            node={selectedNode}
            {...nodePanelProps}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            tradingPeriod={tradingPeriod}
            onTradingPeriodChange={setTradingPeriod}
            chartSettings={chartSettings}
            onChartSettingsChange={setChartSettings}
          />
        ))}
      <GridOverviewPanel
        dateMode={dateMode}
        onDateModeChange={setDateMode}
        compare={compare}
        onCompareChange={setCompare}
        prior={prior}
        onClose={() => setGridPanelVisible(false)}
        onNodeSelect={(node) => {
          selectNode(node)
          setGridPanelVisible(false)
        }}
        visible={!selectedNode && gridPanelVisible}
        recentData={recentData}
        // Loading until the data's the view's, as the hook only says it's
        // loading once its effect runs, a render after the view changes. Until
        // then the last view's data would be charted with this view's estimate.
        loading={loading || (!error && loadedFor !== dateMode)}
        error={error}
        missingDays={missingDays}
        panelWidth={effectivePanelWidth}
        resizeHandleProps={resizeHandleProps}
        expanded={isMobile ? true : expanded}
        onExpandedChange={setExpanded}
        isMobile={isMobile}
        activeFuels={activeFuels}
        onActiveFuelsChange={setActiveFuels}
        chartSettings={chartSettings}
        onChartSettingsChange={setChartSettings}
        pipelineOpen={pipelineOpen}
        onPipelineOpenChange={setPipelineOpen}
      />
      {!selectedNode && !gridPanelVisible && (
        <button
          onClick={() => setGridPanelVisible(true)}
          style={{
            position: 'fixed',
            bottom: isMobile ? 80 : 24,
            left: 24,
            zIndex: 10,
            background: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
            borderRadius: 'var(--radius-lg)',
            boxShadow: 'var(--shadow-floating)',
            padding: isMobile ? 'var(--space-lg) var(--space-xl)' : 'var(--space-md) var(--space-xl)',
            minHeight: isMobile ? 44 : undefined,
            cursor: 'pointer',
            fontSize: isMobile ? 'var(--font-size-lg)' : 'var(--font-size-base)',
            color: 'var(--color-text)',
            fontWeight: 500,
          }}
        >
          NZ Grid Generation ↑
        </button>
      )}
      {todayFallback.fallbackDay && <DataBehindModal day={todayFallback.fallbackDay} onClose={todayFallback.dismiss} />}
    </>
  )
}

import { lazy, Suspense, useEffect } from 'react'
import { useDefinitions } from '../hooks/useDefinitions'
import { useIsMobile } from '../hooks/useIsMobile'
import { periodMode, useDispatchData } from '../hooks/useDispatchData'
import { FLOWS_TITLE, generatorPath, HVDC_PATH, substationPath } from '../utils/stationPaths'

const Map = lazy(() => import('./Map'))

const TODAY = periodMode('today')

// /flows: the map of the transmission lines' estimated power flow at the newest
// interval (see lineFlows), on its own, without the panels. Clicking a station or
// the HVDC opens its page on the home page's map.
export default function FlowsPage() {
  const { generators, substations } = useDefinitions()
  const isMobile = useIsMobile()
  const { recentData } = useDispatchData(TODAY)

  useEffect(() => {
    document.title = FLOWS_TITLE
  }, [])

  const mapPlaceholder = <div style={{ width: '100%', height: '100vh' }} />
  return (
    <Suspense fallback={mapPlaceholder}>
      <Map
        onGeneratorClick={(g) => window.location.assign(generatorPath(g, generators))}
        onSubstationClick={(s) => window.location.assign(substationPath(s, substations))}
        onHvdcClick={() => window.location.assign(HVDC_PATH)}
        onClear={() => {}}
        selectedNode={null}
        openedGenerator={null}
        leftPanelOpen={false}
        panelWidth={0}
        recentData={recentData}
        dateMode={TODAY}
        showFlows
        isMobile={isMobile}
      />
    </Suspense>
  )
}

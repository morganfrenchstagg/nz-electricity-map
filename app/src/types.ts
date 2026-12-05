export interface Unit {
  name: string
  unitCode: string
  node: string
  capacity: number
  fuel: string
  fuelCode: string
  // When the unit came into and went out of service, as ISO instants (see utils/generators)
  commissioned?: string
  decomissioned?: string
  installedCapacity?: number
  outageBlock?: string
  // The nodes of the units this one stands in for, when they were only metered
  // together (as Southdown's two were), until this one is decommissioned. It has
  // no capacity of its own: the units it combines hold it (see combinedUnitOf).
  combines?: string[]
}

export interface Generator {
  site: string
  name: string
  units: Unit[]
  location: { lat: number; long: number }
  gridZone: string
  island: 'NI' | 'SI'
  operator: string
  secondaryOperator?: string
  scheme?: string
  alias?: string
}

export interface Substation {
  siteId: string
  description: string
  lat: number
  long: number
  type: 'ACSTN' | 'TEE'
  gridZone: number
  island: 'north' | 'south'
}

// The island the grid overview shows, as a generator's island is coded, or all of NZ
export type IslandView = 'all' | Generator['island']

// A generation project in the pipeline (see data/underConstruction). It sits
// on the map at its location, or else with the generator at its site.
export interface UnderConstructionNode {
  name: string
  locationDescription?: string
  site?: string
  substation?: string
  fuel: string
  operator: string
  status: string
  costMillionDollars?: number
  capacityMW?: number
  capacityMWp?: number
  capacityMWh?: number
  yearlyGenerationGWh?: number
  openBy?: string
  link?: string
  location?: { lat: number; long: number }
}

export interface RecentData {
  series: string[]
  data: (string | number)[][]
  pricing: (string | number | null)[][] // null where a node has no price
  hvdc?: HvdcData
  // From dispatch/:date: whether the rows are the real-time dispatch's
  // intervals so far, as today's are, and yesterday's until EMI publishes its
  // file for it, rather than EMI's file
  live?: boolean
}

// The HVDC's flows and transfer limits (MW), a row for each half hour: its NZ
// time, then northFlow, southFlow, northLimit and southLimit (as named in
// `series`), or null where there's none. A day's dispatch/:date has em6's half
// hours, and EMI's metered flows once EMI has published them, with em6's
// limits, which are only kept from October 2026. em6 gives the south limit as
// negative.
//
// On the aggregate views, a row for each period, timestamped as the dispatch
// rows are, with the MWh sent northFlow and southFlow (see useAggregates).
export interface HvdcData {
  series: string[]
  data: (string | number | null)[][]
}

// A generator, or several picked together (see NodePickerModal)
export type GeneratorNode =
  { kind: 'generator'; generator: Generator } | { kind: 'generators'; generators: Generator[] }

// A substation, or several picked together (see NodePickerModal)
export type SubstationNode =
  { kind: 'substation'; substation: Substation } | { kind: 'substations'; substations: Substation[] }

// The HVDC link between the islands, picked from the map (see HvdcPanel)
export type HvdcNode = { kind: 'hvdc' }

export type SelectedNode = GeneratorNode | SubstationNode | HvdcNode | null

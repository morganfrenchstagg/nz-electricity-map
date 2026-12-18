// Prints src/data/generatorAreas.json, the ground each generator covers on the map,
// from OpenStreetMap (© OpenStreetMap contributors, ODbL). Run it again to pick up
// changes in OSM, or after adding a generator to AREAS, with
//
//   npm run generator-areas
//
// which replaces the file once it's done. Needs Node 22.18 or later, which runs
// TypeScript as it is.
import type { MultiPolygon, Position } from 'geojson'

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter'

// Each generator's site, and the OSM power=plant ways and relations it's mapped
// as, checked by hand: matching by name and distance pairs some generators with a
// neighbour (Kapuni's gas with the solar farm beside it, Kawerau's co-generation and
// TOPP2 with Kawerau or Te Ahi O Maui, Glenbrook-Ohurua's battery with the steel
// mill's generation). A generator that's left out has no area in OSM.
const AREAS: Record<string, string[]> = {
  ARA: ['way/410732354'],
  ARI: ['relation/11009688'],
  ATI: ['relation/19962528'],
  AVI: ['way/165277560'],
  BEN: ['relation/12455469'],
  BRR: ['relation/12568807'],
  CLB: ['way/1442514369'],
  COB: ['relation/12200238'],
  COL: ['way/403005270'],
  CYD: ['relation/11211038'],
  DVK: ['way/1516694558'],
  EDS: ['way/1444631953'],
  GLN: ['way/1196861316'],
  HBK: ['relation/12618188'],
  HLY: ['way/167293886'],
  HRP: ['relation/13730358'],
  HTR: ['way/1410036411'],
  JRD: ['way/781973296'],
  KAG: ['way/170175198'],
  KPO: ['relation/10987561'],
  KPS: ['relation/21223567'],
  KSF: ['way/1126147888'],
  KTW: ['way/216943486'],
  KUM: ['relation/12568803'],
  KWD: ['relation/17250859'],
  KWK: ['relation/19754078'],
  LAU: ['way/1383072076'],
  MAH: ['relation/12139653'],
  MAN: ['way/194912653'],
  MCK: ['relation/8550044'],
  MHO: ['way/175693283'],
  MKE: ['relation/13108944'],
  MOK: ['way/170176583'],
  MTI: ['relation/8056852'],
  NAP: ['way/167285262'],
  NGB: ['relation/11871344'],
  NTM: ['way/270555062'],
  NZW: ['relation/6122225'],
  OHA: ['relation/12200234'],
  OHB: ['relation/11111269'],
  OHC: ['relation/12200233'],
  OHK: ['relation/19963450'],
  OKI: ['way/143397051'],
  PPI: ['way/171571719'],
  PRI: ['way/986072121'],
  PSF: ['way/992983920'],
  PTA: ['relation/12550529'],
  RGT: ['way/1389207750'],
  RHO: ['way/1363799736'],
  RKA: ['way/99428426'],
  ROX: ['relation/11819261'],
  RPO: ['way/989021414'],
  RUK: ['way/1395935526'],
  RWI: ['way/1411665342'],
  SFD: ['relation/17609409'],
  TAA: ['way/169516349'],
  TAB: ['way/965573000'],
  TAH: ['relation/19726847'],
  TAM: ['way/956295751'],
  TAP: ['relation/3666831'],
  THI: ['way/275188675'],
  TKA: ['way/704227872'],
  TKB: ['way/270012792'],
  TKU: ['way/410466850'],
  TOH: ['way/1411807433'],
  TRS: ['way/1418281925'],
  TUI: ['way/216744819'],
  TUK: ['relation/12165811'],
  TUR: ['relation/13560722'],
  TWF: ['relation/6122226'],
  WHE: ['way/409969758', 'relation/12568804'],
  WHI: ['way/95512220'],
  WHL: ['relation/8776651'],
  WKM: ['relation/13342076'],
  WPA: ['relation/11112164'],
  WPI: ['relation/12550514', 'relation/12550513', 'relation/12550512', 'relation/12550511'],
  WPP: ['relation/13458398'],
  WRK: ['way/170298057'],
  WTA: ['way/1441734217'],
  WTK: ['way/90890913'],
  WWD: ['relation/8550043'],
}

// A wind farm is mapped as its turbines, so its area reaches their blades' tips
const BLADE_M = 60

const METRES_PER_DEGREE = 111_320

type Point = { lon: number; lat: number }
type Member = { type: 'node' | 'way' | 'relation'; role: string; lon?: number; lat?: number; geometry?: Point[] }
type Element = {
  type: 'way' | 'relation'
  id: number
  tags: Record<string, string>
  geometry?: Point[]
  members?: Member[]
}

const position = (p: Point): Position => [Math.round(p.lon * 1e5) / 1e5, Math.round(p.lat * 1e5) / 1e5]

// Whether the point is inside the ring, by the even-odd rule
function inRing([x, y]: Position, ring: Position[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

// A multipolygon's outer or inner ways joined end to end into closed rings. OSM
// splits a long boundary into several ways, which can run either way round.
function joinRings(ways: Position[][]): Position[][] {
  const same = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1]
  const left = ways.map((w) => [...w])
  const rings: Position[][] = []
  while (left.length > 0) {
    const ring = left.shift()!
    while (!same(ring[0], ring[ring.length - 1])) {
      const end = ring[ring.length - 1]
      const next = left.findIndex((w) => same(w[0], end) || same(w[w.length - 1], end))
      if (next === -1) throw new Error(`A ring doesn't close at ${end.join(', ')}`)
      const [way] = left.splice(next, 1)
      ring.push(...(same(way[0], end) ? way : way.reverse()).slice(1))
    }
    rings.push(ring)
  }
  return rings
}

function multipolygon(members: Member[]): Position[][][] {
  const ringsOf = (role: string) =>
    joinRings(members.filter((m) => m.role === role && m.geometry).map((m) => m.geometry!.map(position)))
  const inners = ringsOf('inner')
  return ringsOf('outer').map((outer) => [outer, ...inners.filter((inner) => inRing(inner[0], outer))])
}

// The convex hull (Andrew's monotone chain) around a site's parts: its turbines, or
// its dam, powerhouse and substation. Worked out in metres east and north of the
// first point, so the blades' reach is the same in every direction.
function hull(points: Point[], padM: number): Position[][][] {
  const { lon: lon0, lat: lat0 } = points[0]
  const xScale = METRES_PER_DEGREE * Math.cos((lat0 * Math.PI) / 180)
  const padded = points.flatMap((p) => {
    const x = (p.lon - lon0) * xScale
    const y = (p.lat - lat0) * METRES_PER_DEGREE
    if (padM === 0) return [[x, y]]
    return Array.from({ length: 16 }, (_, i) => {
      const angle = (i / 16) * 2 * Math.PI
      return [x + padM * Math.cos(angle), y + padM * Math.sin(angle)]
    })
  })
  padded.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const half = (pts: number[][]) => {
    const out: number[][] = []
    for (const p of pts) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop()
      out.push(p)
    }
    return out.slice(0, -1)
  }
  const ring = [...half(padded), ...half([...padded].reverse())]
  if (ring.length < 3) throw new Error('A site with too few points for an area')
  return [[[...ring, ring[0]].map(([x, y]) => position({ lon: lon0 + x / xScale, lat: lat0 + y / METRES_PER_DEGREE }))]]
}

function polygons(element: Element): Position[][][] {
  if (element.type === 'way') return [[element.geometry!.map(position)]]
  const members = element.members ?? []
  if (element.tags.type === 'multipolygon') return multipolygon(members)
  // A site relation, which groups the plant's parts but doesn't outline it
  const points = members.flatMap((m) => m.geometry ?? (m.lon === undefined ? [] : [{ lon: m.lon, lat: m.lat! }]))
  return hull(points, element.tags['plant:source'] === 'wind' ? BLADE_M : 0)
}

async function overpass(query: string): Promise<Element[]> {
  // The public server turns queries away when it's busy, so wait and try again
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(OVERPASS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'generator-areas-script' },
      body: new URLSearchParams({ data: query }),
    })
    if (res.ok) return ((await res.json()) as { elements: Element[] }).elements
    if (attempt === 4) throw new Error(`Overpass answered ${res.status}: ${await res.text()}`)
    await new Promise((resolve) => setTimeout(resolve, 5000 * 2 ** attempt))
  }
}

const refs = Object.values(AREAS).flat()
const idsOf = (type: string) =>
  refs
    .filter((r) => r.startsWith(`${type}/`))
    .map((r) => r.split('/')[1])
    .join(',')
const elements = await overpass(
  `[out:json][timeout:120];(way(id:${idsOf('way')});relation(id:${idsOf('relation')}););out geom;`,
)
const byRef = new Map(elements.map((e) => [`${e.type}/${e.id}`, e]))

const lines = Object.entries(AREAS)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([site, siteRefs]) => {
    const area: MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: siteRefs.flatMap((ref) => {
        const element = byRef.get(ref)
        if (!element) throw new Error(`${site}'s ${ref} isn't in OSM any more, or isn't a power plant`)
        return polygons(element)
      }),
    }
    return `  ${JSON.stringify(site)}: ${JSON.stringify(area)}`
  })
// A site a line, so a change in OSM shows as a change to that site's line
console.log(`{\n${lines.join(',\n')}\n}`)

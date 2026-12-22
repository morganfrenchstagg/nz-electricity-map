import { useState, useMemo } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Checkbox } from 'react-aria-components'
import type { Generator, Substation, SelectedNode } from '../types'
import { fuelColour, fuelFamilies, fuelFamily } from '../utils/colours'
import { isRetired } from '../utils/generators'
import { substationsOf } from '../utils/substations'
import FilterDropdown from './FilterDropdown'
import Modal from './Modal'

interface Props {
  generators: Generator[]
  substations: Substation[]
  currentNode?: NonNullable<SelectedNode>
  onSelect: (node: NonNullable<SelectedNode>) => void
  onClose: () => void
}

type Tab = 'generation' | 'substation'

const GRID_ZONE_NAMES: Record<number, string> = {
  1: 'Northland',
  2: 'Auckland',
  3: 'Hamilton',
  4: 'Edgecumbe',
  5: 'Hawkes Bay',
  6: 'Taranaki',
  7: 'Bunnythorpe',
  8: 'Wellington',
  9: 'Nelson',
  10: 'Christchurch',
  11: 'Canterbury',
  12: 'West Coast',
  13: 'Otago',
  14: 'Southland',
}

interface TickRowProps {
  ticked: boolean
  // Some of a group's are ticked
  partial?: boolean
  onToggle: () => void
  className: string
  children: ReactNode
}

// A row that's ticked by clicking anywhere on it
function TickRow({ ticked, partial = false, onToggle, className, children }: TickRowProps) {
  return (
    <Checkbox isSelected={ticked} isIndeterminate={partial} onChange={onToggle} className={className}>
      <span className="checkbox-box" aria-hidden="true">
        {partial ? '–' : '✓'}
      </span>
      {children}
    </Checkbox>
  )
}

// The list has hundreds of rows, so the arrow keys move between them, and Tab
// leaves the list rather than going through the rest of them: it's moved to the
// row at that end first, for the browser to carry on from there
function handleListKeys(e: KeyboardEvent<HTMLElement>) {
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('input[type="checkbox"]')]
  const index = rows.findIndex((row) => row === document.activeElement)
  if (index === -1) return
  if (e.key === 'Tab') {
    rows[e.shiftKey ? 0 : rows.length - 1].focus({ preventScroll: true })
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    rows[index + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
  }
}

// Adds `keys` to `set`, or takes them all out if they're all in it already
function toggleAll(set: Set<string>, keys: string[]): Set<string> {
  const next = new Set(set)
  if (keys.every((k) => next.has(k))) keys.forEach((k) => next.delete(k))
  else keys.forEach((k) => next.add(k))
  return next
}

export default function NodePickerModal({ generators, substations, currentNode, onSelect, onClose }: Props) {
  const [tab, setTab] = useState<Tab>(
    currentNode?.kind === 'substation' || currentNode?.kind === 'substations' ? 'substation' : 'generation',
  )
  const [query, setQuery] = useState('')

  const initialSites =
    currentNode?.kind === 'generator'
      ? new Set([currentNode.generator.site])
      : currentNode?.kind === 'generators'
        ? new Set(currentNode.generators.map((g) => g.site))
        : new Set<string>()
  const [selectedSites, setSelectedSites] = useState<Set<string>>(initialSites)
  const initialSubstations =
    currentNode?.kind === 'substation' || currentNode?.kind === 'substations'
      ? new Set(substationsOf(currentNode).map((s) => s.siteId))
      : new Set<string>()
  const [selectedSubstations, setSelectedSubstations] = useState<Set<string>>(initialSubstations)
  const [selectedFuels, setSelectedFuels] = useState<Set<string>>(new Set())
  const [selectedSchemes, setSelectedSchemes] = useState<Set<string>>(new Set())

  const availableSchemes = useMemo(() => {
    const schemes = generators.map((g) => g.scheme).filter((s): s is string => !!s)
    return [...new Set(schemes)].sort((a, b) => a.localeCompare(b))
  }, [generators])

  const availableFuels = useMemo(
    () => fuelFamilies(generators.flatMap((g) => g.units.map((u) => u.fuel))).map((f) => f.label),
    [generators],
  )

  const toggleSite = (site: string) => setSelectedSites((prev) => toggleAll(prev, [site]))
  const toggleSubstation = (siteId: string) => setSelectedSubstations((prev) => toggleAll(prev, [siteId]))

  // The open tab's selection, which its footer counts, clears and views
  const picked = tab === 'generation' ? selectedSites : selectedSubstations
  const setPicked = tab === 'generation' ? setSelectedSites : setSelectedSubstations
  const pickedNoun = tab === 'generation' ? 'generator' : 'substation'

  const confirmSelection = () => {
    if (picked.size === 0) return
    if (tab === 'generation') {
      const selected = generators.filter((g) => selectedSites.has(g.site))
      if (selected.length === 1) onSelect({ kind: 'generator', generator: selected[0] })
      else onSelect({ kind: 'generators', generators: selected })
    } else {
      const selected = substations.filter((s) => selectedSubstations.has(s.siteId))
      if (selected.length === 1) onSelect({ kind: 'substation', substation: selected[0] })
      else onSelect({ kind: 'substations', substations: selected })
    }
    onClose()
  }

  // Reset search and filters when switching tabs
  const handleTabChange = (t: Tab) => {
    setTab(t)
    setQuery('')
    setSelectedFuels(new Set())
    setSelectedSchemes(new Set())
  }

  const norm = (s: string) =>
    s
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase()
  const q = norm(query)
  const filteredGenerators = generators
    .filter((g) => norm(g.name).includes(q) || norm(g.operator).includes(q))
    .filter((g) => selectedFuels.size === 0 || g.units.some((u) => selectedFuels.has(fuelFamily(u.fuel))))
    .filter((g) => selectedSchemes.size === 0 || (g.scheme != null && selectedSchemes.has(g.scheme)))
    .sort((a, b) => a.name.localeCompare(b.name))
  const filteredSubstations = substations
    .filter((s) => norm(s.description).includes(q) || s.siteId.toLowerCase().includes(q))
    .sort((a, b) => a.description.localeCompare(b.description))

  const tabClass = (t: Tab) => (tab === t ? 'tab is-active' : 'tab')

  return (
    // A fixed height, so searching doesn't move the search box
    <Modal onClose={onClose} aria-label="Find a station" style={{ width: 560, height: 'min(720px, 85vh)' }}>
      {/* Tabs */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          borderBottom: '1px solid var(--color-divider)',
          padding: '0 var(--space-xl) 0 var(--space-md)',
        }}
      >
        <button
          className={tabClass('generation')}
          aria-pressed={tab === 'generation'}
          onClick={() => handleTabChange('generation')}
        >
          Generation
        </button>
        <button
          className={tabClass('substation')}
          aria-pressed={tab === 'substation'}
          onClick={() => handleTabChange('substation')}
        >
          Substations
        </button>
        <button onClick={onClose} className="button-secondary hit-area" style={{ marginLeft: 'auto' }}>
          Close
        </button>
      </div>

      {/* Search + filter dropdowns */}
      {(() => {
        const searchInput = (
          <input
            // Not on a touchscreen, where its keyboard would cover the list
            autoFocus={window.matchMedia('(pointer: fine)').matches}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            aria-label={`Search ${pickedNoun}s`}
            className="search-input"
            style={{ flex: 1, minWidth: 0 }}
          />
        )
        if (tab !== 'generation') {
          return (
            <div className="section" style={{ display: 'flex' }}>
              {searchInput}
            </div>
          )
        }
        return (
          <div className="section" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {searchInput}
            <FilterDropdown
              name="Scheme"
              label="All schemes"
              countLabel={(n) => `${n} schemes`}
              options={availableSchemes}
              active={selectedSchemes}
              onChange={setSelectedSchemes}
              align="end"
            />
            <FilterDropdown
              name="Fuel"
              label="All fuels"
              countLabel={(n) => `${n} fuels`}
              options={availableFuels}
              active={selectedFuels}
              onChange={setSelectedFuels}
              swatch={(fuel) => ({ background: fuelColour(fuel) })}
              align="end"
            />
          </div>
        )
      })()}

      {/* List */}
      <div onKeyDownCapture={handleListKeys} className="picker-list">
        {tab === 'generation' &&
          (() => {
            if (filteredGenerators.length === 0) return <div className="empty-state">No results</div>
            const byOperator = new Map<string, typeof filteredGenerators>()
            for (const g of filteredGenerators) {
              const group = byOperator.get(g.operator) ?? []
              group.push(g)
              byOperator.set(g.operator, group)
            }
            const sortedOperators = [...byOperator.keys()].sort((a, b) => a.localeCompare(b))
            return sortedOperators.map((operator) => {
              const operatorGens = byOperator.get(operator)!
              const allChecked = operatorGens.every((g) => selectedSites.has(g.site))
              const someChecked = !allChecked && operatorGens.some((g) => selectedSites.has(g.site))
              const toggleOperator = () =>
                setSelectedSites((prev) =>
                  toggleAll(
                    prev,
                    operatorGens.map((g) => g.site),
                  ),
                )
              return (
                <div key={operator} role="group" aria-label={operator}>
                  <TickRow
                    ticked={allChecked}
                    partial={someChecked}
                    onToggle={toggleOperator}
                    className="eyebrow picker-group"
                  >
                    {operator}
                  </TickRow>
                  {operatorGens.map((g) => {
                    const fuels = [...new Set(g.units.map((u) => fuelFamily(u.fuel)))]
                    return (
                      <TickRow
                        key={g.site}
                        ticked={selectedSites.has(g.site)}
                        onToggle={() => toggleSite(g.site)}
                        className="list-item"
                      >
                        <span style={{ flex: 1 }}>
                          {g.name}
                          {/* Retired generators are only on the map for views back to when they ran, but their history can still be charted */}
                          {isRetired(g) && (
                            <span
                              style={{
                                marginLeft: 6,
                                fontSize: 'var(--font-size-2xs)',
                                padding: '0 var(--space-sm)',
                                borderRadius: 3,
                                border: '1px solid var(--color-border)',
                                color: 'var(--color-text-secondary)',
                                fontWeight: 600,
                                verticalAlign: 'middle',
                              }}
                            >
                              Retired
                            </span>
                          )}
                        </span>
                        <span style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                          {fuels.map((fuel) => (
                            <span key={fuel} className="fuel-tag">
                              <span style={{ background: fuelColour(fuel) }} />
                              {fuel}
                            </span>
                          ))}
                        </span>
                      </TickRow>
                    )
                  })}
                </div>
              )
            })
          })()}
        {tab === 'substation' &&
          (() => {
            if (filteredSubstations.length === 0) return <div className="empty-state">No results</div>
            const islands: { key: 'north' | 'south'; label: string }[] = [
              { key: 'north', label: 'North Island' },
              { key: 'south', label: 'South Island' },
            ]
            return islands.map(({ key, label }) => {
              const islandSubs = filteredSubstations.filter((s) => s.island === key)
              if (islandSubs.length === 0) return null
              const byZone = new Map<number, typeof islandSubs>()
              for (const s of islandSubs) {
                const group = byZone.get(s.gridZone) ?? []
                group.push(s)
                byZone.set(s.gridZone, group)
              }
              const sortedZones = [...byZone.keys()].sort((a, b) => a - b)
              return (
                <div key={key} role="group" aria-label={label}>
                  <div
                    style={{
                      position: 'sticky',
                      top: 0,
                      zIndex: 2,
                      padding: 'var(--space-md) var(--space-xl) var(--space-xs)',
                      fontSize: 'var(--font-size-sm)',
                      fontWeight: 700,
                      color: 'var(--color-text)',
                      background: 'var(--color-surface-muted)',
                      borderBottom: '1px solid var(--color-divider)',
                      borderTop: '1px solid var(--color-divider)',
                    }}
                  >
                    {label}
                  </div>
                  {sortedZones.map((zone) => {
                    const zoneSubs = byZone.get(zone)!
                    const zoneName = GRID_ZONE_NAMES[zone] ?? `Grid Zone ${zone}`
                    const allChecked = zoneSubs.every((s) => selectedSubstations.has(s.siteId))
                    const someChecked = !allChecked && zoneSubs.some((s) => selectedSubstations.has(s.siteId))
                    return (
                      <div key={zone} role="group" aria-label={zoneName}>
                        <TickRow
                          ticked={allChecked}
                          partial={someChecked}
                          onToggle={() =>
                            setSelectedSubstations((prev) =>
                              toggleAll(
                                prev,
                                zoneSubs.map((s) => s.siteId),
                              ),
                            )
                          }
                          className="eyebrow picker-group picker-group--zone"
                        >
                          <span>
                            {zoneName} <span style={{ fontWeight: 400 }}>GZ{zone}</span>
                          </span>
                        </TickRow>
                        {zoneSubs.map((s) => (
                          <TickRow
                            key={s.siteId}
                            ticked={selectedSubstations.has(s.siteId)}
                            onToggle={() => toggleSubstation(s.siteId)}
                            className="list-item list-item--indented"
                          >
                            <span>
                              {s.description}
                              <span
                                style={{
                                  fontSize: 'var(--font-size-xs)',
                                  color: 'var(--color-text-faint)',
                                  marginLeft: 6,
                                }}
                              >
                                {s.siteId}
                              </span>
                            </span>
                          </TickRow>
                        ))}
                      </div>
                    )
                  })}
                </div>
              )
            })
          })()}
      </div>

      {/* Selection footer */}
      <div
        style={{
          padding: 'var(--space-lg) var(--space-xl)',
          borderTop: '1px solid var(--color-divider)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <span role="status" style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}>
          {picked.size === 0
            ? `No ${pickedNoun}s selected`
            : `${picked.size} ${pickedNoun}${picked.size !== 1 ? 's' : ''} selected`}
        </span>
        <div style={{ display: 'flex', gap: 8 }}>
          {picked.size > 0 && (
            <button
              onClick={() => setPicked(new Set())}
              className="button-secondary hit-area"
              style={{
                padding: 'var(--space-sm) var(--space-xl)',
                borderRadius: 'var(--radius-md)',
                fontWeight: 600,
                lineHeight: 'normal',
              }}
            >
              Clear
            </button>
          )}
          <button onClick={confirmSelection} disabled={picked.size === 0} className="button-primary">
            View
          </button>
        </div>
      </div>
    </Modal>
  )
}

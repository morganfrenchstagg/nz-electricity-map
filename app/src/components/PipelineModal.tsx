import { useState, useMemo } from 'react'
import { underConstruction } from '../data/underConstruction'
import type { UnderConstructionNode } from '../types'
import { fuelColour, statusColour } from '../utils/colours'
import { formatMonthYear } from '../utils/format'
import FilterDropdown from './FilterDropdown'
import Modal, { ModalHeader } from './Modal'

const STATUS_ORDER = ['Commissioning', 'Pre-Commissioning', 'Under Construction', 'Early Works', 'Committed']

const ALL_FUELS = [...new Set(underConstruction.map((n) => n.fuel))].sort()
const ALL_OPERATORS = [...new Set(underConstruction.map((n) => n.operator))].sort()
const ALL_YEARS = [
  ...new Set(underConstruction.map((n) => n.openBy?.slice(0, 4)).filter((y): y is string => !!y)),
].sort()

type SortCol = 'name' | 'fuel' | 'operator' | 'status' | 'capacity' | 'generation' | 'cost' | 'openBy'
type SortDir = 'asc' | 'desc'

function sortRows(rows: UnderConstructionNode[], col: SortCol, dir: SortDir): UnderConstructionNode[] {
  const sign = dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    let cmp = 0
    if (col === 'name') cmp = a.name.localeCompare(b.name)
    else if (col === 'fuel') cmp = a.fuel.localeCompare(b.fuel)
    else if (col === 'operator') cmp = a.operator.localeCompare(b.operator)
    else if (col === 'status') cmp = STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)
    else if (col === 'capacity') cmp = (a.capacityMW ?? a.capacityMWp ?? 0) - (b.capacityMW ?? b.capacityMWp ?? 0)
    else if (col === 'generation') cmp = (a.yearlyGenerationGWh ?? 0) - (b.yearlyGenerationGWh ?? 0)
    else if (col === 'cost') cmp = (a.costMillionDollars ?? 0) - (b.costMillionDollars ?? 0)
    else if (col === 'openBy') {
      if (a.openBy && b.openBy) cmp = a.openBy.localeCompare(b.openBy)
      else if (a.openBy) cmp = -1
      else if (b.openBy) cmp = 1
    }
    return cmp * sign
  })
}

interface Props {
  onClose: () => void
}

export default function PipelineModal({ onClose }: Props) {
  const [fuels, setFuels] = useState<Set<string>>(new Set())
  const [years, setYears] = useState<Set<string>>(new Set())
  const [operators, setOperators] = useState<Set<string>>(new Set())
  const [statuses, setStatuses] = useState<Set<string>>(new Set())
  const [sortCol, setSortCol] = useState<SortCol>('openBy')
  const [sortDir, setSortDir] = useState<SortDir>('asc')

  function handleSort(col: SortCol) {
    if (col === sortCol) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else {
      setSortCol(col)
      setSortDir('asc')
    }
  }

  const filtered = useMemo(() => {
    const rows = underConstruction.filter(
      (n) =>
        (fuels.size === 0 || fuels.has(n.fuel)) &&
        (years.size === 0 || (n.openBy ? years.has(n.openBy.slice(0, 4)) : false)) &&
        (operators.size === 0 || operators.has(n.operator)) &&
        (statuses.size === 0 || statuses.has(n.status)),
    )
    return sortRows(rows, sortCol, sortDir)
  }, [fuels, years, operators, statuses, sortCol, sortDir])

  const hasFilters = fuels.size > 0 || years.size > 0 || operators.size > 0 || statuses.size > 0

  return (
    // A fixed height, so filtering doesn't move the filters
    <Modal onClose={onClose} style={{ width: '100%', maxWidth: 1200, height: '90vh' }}>
      <ModalHeader title="Generation Pipeline" onClose={onClose} />

      {/* Filter bar */}
      <div className="section" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <FilterDropdown
          name="Fuel"
          options={ALL_FUELS}
          active={fuels}
          onChange={setFuels}
          swatch={(fuel) => ({ background: fuelColour(fuel), borderRadius: '50%' })}
        />
        <FilterDropdown
          name="Status"
          options={STATUS_ORDER}
          active={statuses}
          onChange={setStatuses}
          swatch={(status) => ({
            background: statusColour(status).bg,
            border: `1px solid ${statusColour(status).text}`,
          })}
        />
        <FilterDropdown name="Year" options={ALL_YEARS} active={years} onChange={setYears} />
        <FilterDropdown name="Operator" options={ALL_OPERATORS} active={operators} onChange={setOperators} />
        {hasFilters && (
          <button
            onClick={() => {
              setFuels(new Set())
              setYears(new Set())
              setOperators(new Set())
              setStatuses(new Set())
            }}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--color-accent-text)',
              fontSize: 'var(--font-size-sm)',
              cursor: 'pointer',
              padding: 'var(--space-2xs) var(--space-xs)',
              fontWeight: 500,
              whiteSpace: 'nowrap',
            }}
          >
            Clear all
          </button>
        )}
      </div>

      {/* Table */}
      <div style={{ overflowY: 'auto', flex: 1 }}>
        <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr
              style={{
                background: 'var(--color-surface-subtle)',
                borderBottom: '1px solid var(--color-divider)',
                position: 'sticky',
                top: 0,
                zIndex: 1,
              }}
            >
              <SortTh col="name" label="Project" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
              <SortTh col="fuel" label="Fuel" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
              <SortTh col="operator" label="Operator" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
              <SortTh col="status" label="Status" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} />
              <SortTh
                col="capacity"
                label="Capacity"
                sortCol={sortCol}
                sortDir={sortDir}
                onSort={handleSort}
                align="right"
              />
              <SortTh
                col="generation"
                label="Annual gen"
                sortCol={sortCol}
                sortDir={sortDir}
                onSort={handleSort}
                align="right"
              />
              <SortTh col="cost" label="Cost" sortCol={sortCol} sortDir={sortDir} onSort={handleSort} align="right" />
              <SortTh
                col="openBy"
                label="Open by"
                sortCol={sortCol}
                sortDir={sortDir}
                onSort={handleSort}
                align="right"
              />
              <th className="eyebrow" style={th()}></th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr>
                <td colSpan={9} className="empty-state">
                  No projects match the selected filters
                </td>
              </tr>
            )}
            {filtered.map((n, i) => {
              const pillColour = statusColour(n.status)
              const capacityStr =
                n.capacityMW != null
                  ? `${n.capacityMW} MW${n.capacityMWh ? ` / ${n.capacityMWh} MWh` : ''}`
                  : n.capacityMWp != null
                    ? `${n.capacityMWp} MWp`
                    : '—'
              return (
                <tr key={i} className="data-row">
                  <td style={{ ...td(), fontWeight: 500 }}>
                    {n.name}
                    {n.locationDescription && (
                      <span
                        style={{
                          fontWeight: 400,
                          color: 'var(--color-text-muted)',
                          marginLeft: 5,
                          fontSize: 'var(--font-size-sm)',
                        }}
                      >
                        {n.locationDescription}
                      </span>
                    )}
                  </td>
                  <td style={td()}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <span
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: '50%',
                          background: fuelColour(n.fuel),
                          flexShrink: 0,
                          display: 'inline-block',
                        }}
                      />
                      {n.fuel}
                    </span>
                  </td>
                  <td style={{ ...td(), color: 'var(--color-text-secondary)' }}>{n.operator}</td>
                  <td style={td()}>
                    <span
                      style={{
                        fontSize: 'var(--font-size-xs)',
                        padding: 'var(--space-2xs) var(--space-md)',
                        borderRadius: 10,
                        background: pillColour.bg,
                        color: pillColour.text,
                        fontWeight: 500,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {n.status}
                    </span>
                  </td>
                  <td style={{ ...td(), textAlign: 'right', whiteSpace: 'nowrap' }}>{capacityStr}</td>
                  <td
                    style={{
                      ...td(),
                      textAlign: 'right',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    {n.yearlyGenerationGWh != null ? `${n.yearlyGenerationGWh} GWh` : '—'}
                  </td>
                  <td
                    style={{
                      ...td(),
                      textAlign: 'right',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    {n.costMillionDollars != null ? `$${n.costMillionDollars}M` : '—'}
                  </td>
                  <td style={{ ...td(), textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {n.openBy ? formatMonthYear(n.openBy) : '—'}
                  </td>
                  <td style={{ ...td(), paddingLeft: 'var(--space-xs)' }}>
                    {n.link ? (
                      <a
                        href={n.link}
                        target="_blank"
                        rel="noreferrer"
                        className="hit-area"
                        style={{
                          color: 'var(--color-accent-text)',
                          fontSize: 'var(--font-size-sm)',
                          textDecoration: 'none',
                        }}
                        title="Source"
                        aria-label={`Source for ${n.name}`}
                      >
                        ↗
                      </a>
                    ) : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}

function SortTh({
  col,
  label,
  sortCol,
  sortDir,
  onSort,
  align = 'left',
}: {
  col: SortCol
  label: string
  sortCol: SortCol
  sortDir: SortDir
  onSort: (col: SortCol) => void
  align?: 'left' | 'right'
}) {
  const active = sortCol === col
  return (
    <th
      aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
      style={{ ...th(), textAlign: align }}
    >
      <button
        onClick={() => onSort(col)}
        className="eyebrow sort-button hit-area"
        style={{
          flexDirection: align === 'right' ? 'row-reverse' : 'row',
          color: active ? 'var(--color-text-strong)' : 'var(--color-text-secondary)',
        }}
      >
        {label}
        <span aria-hidden="true" style={{ fontSize: 'var(--font-size-2xs)', opacity: active ? 1 : 0.3 }}>
          {active ? (sortDir === 'asc' ? '▲' : '▼') : '▲'}
        </span>
      </button>
    </th>
  )
}

function th(): React.CSSProperties {
  return { textAlign: 'left', whiteSpace: 'nowrap' }
}

function td(): React.CSSProperties {
  return { verticalAlign: 'middle' }
}

// The one layout every Highcharts tooltip in the app shares (styled in
// index.css as .chart-tooltip__*, with the built pages' own tooltips): what's
// hovered, then a table with the units in its headings, in ruled-off sections.

export interface TooltipRow {
  name: string
  // The series' colour, as the chart draws it: filled, or for a curtailment an
  // outline, or for an earlier period a dotted line
  swatch?: { colour: string; kind?: 'fill' | 'outline' | 'dotted' }
  // Its value, then what goes under the other headings. With fewer than there
  // are headings, the last spans the rest.
  cells: (string | null)[]
  // One of the parts of the row above
  indent?: boolean
  // At zero, so it's faded, but keeps its place as the pointer moves
  idle?: boolean
  // Set back from the rest, e.g. what was curtailed
  muted?: boolean
}

export interface TooltipSection {
  heading?: string
  rows: TooltipRow[]
  note?: string | null
}

interface TooltipContent {
  title?: string
  subtitle?: string
  columns: string[]
  sections: (TooltipSection | null)[]
}

const cls = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ')

// The property its colour goes in. Inline, as Highcharts drops custom properties
// from a tooltip's HTML.
const SWATCH_STYLES = { fill: 'background', outline: 'border-color', dotted: 'border-top-color' }

function swatchHtml({ colour, kind = 'fill' }: NonNullable<TooltipRow['swatch']>): string {
  return `<span class="chart-tooltip__swatch chart-tooltip__swatch--${kind}" style="${SWATCH_STYLES[kind]}:${colour}"></span>`
}

function rowHtml({ name, swatch, cells, indent, idle, muted }: TooltipRow, headings: number): string {
  // The first cell filled in is the row's value, e.g. a share under the second heading
  const valueAt = cells.findIndex((cell) => cell !== null)
  const tds = cells.map((cell, i) => {
    const span = i === cells.length - 1 ? headings - i : 1
    return `<td${span > 1 ? ` colspan="${span}"` : ''}${i === valueAt ? ' class="is-value"' : ''}>${cell ?? ''}</td>`
  })
  const rowClass = cls(indent && 'is-part', idle && 'is-idle', muted && 'is-muted')
  return (
    `<tr${rowClass && ` class="${rowClass}"`}>` +
    `<th scope="row"><span class="chart-tooltip__name">${swatch ? swatchHtml(swatch) : ''}<span>${name}</span></span></th>${tds.join('')}</tr>`
  )
}

export function tooltipHtml({ title, subtitle, columns, sections }: TooltipContent): string {
  const shown = sections.filter((section) => section !== null && section.rows.length > 0) as TooltipSection[]
  // A row can have more to say than there are headings for
  const width = Math.max(columns.length, ...shown.flatMap(({ rows }) => rows.map(({ cells }) => cells.length)))
  const headings = columns.map((column) => `<th scope="col">${column}</th>`).join('')
  const bodies = shown.map(
    ({ heading, rows, note }) =>
      '<tbody>' +
      (heading ? `<tr><th colspan="${width + 1}" class="chart-tooltip__heading">${heading}</th></tr>` : '') +
      rows.map((row) => rowHtml(row, columns.length)).join('') +
      (note ? `<tr><td colspan="${width + 1}" class="chart-tooltip__note"><div>${note}</div></td></tr>` : '') +
      '</tbody>',
  )
  return (
    '<div class="chart-tooltip__content">' +
    (title ? `<div class="chart-tooltip__title">${title}</div>` : '') +
    (subtitle ? `<div class="chart-tooltip__subtitle">${subtitle}</div>` : '') +
    `<table class="chart-tooltip__table">${headings && `<thead><tr><td></td>${headings}</tr></thead>`}${bodies.join('')}</table></div>`
  )
}

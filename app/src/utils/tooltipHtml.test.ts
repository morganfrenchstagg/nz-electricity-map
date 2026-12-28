import { describe, expect, it } from 'vitest'
import { tooltipHtml } from './tooltipHtml'

describe('tooltipHtml', () => {
  const html = (content: Partial<Parameters<typeof tooltipHtml>[0]>) =>
    tooltipHtml({ columns: ['MW', 'Share', 'Capacity'], sections: [], ...content })

  it("spans a row's last cell over the columns it has nothing for", () => {
    const out = html({ sections: [{ rows: [{ name: 'Curtailed', cells: ['12', '9.1% of potential'] }] }] })
    expect(out).toContain('<td class="is-value">12</td><td colspan="2">9.1% of potential</td>')
  })

  it('makes the value the first cell filled in', () => {
    const out = html({ sections: [{ rows: [{ name: 'Renewable', cells: [null, '98.7%', null] }] }] })
    expect(out).toContain('<td></td><td class="is-value">98.7%</td><td></td>')
  })

  it('keeps values under their heading, beside a row with more cells than headings', () => {
    const rows = [
      { name: 'Generation', cells: ['120'] },
      { name: 'Capacity', cells: ['140', '86% used'] },
    ]
    const out = html({ columns: ['MW'], sections: [{ rows }] })
    expect(out).toContain('<td class="is-value">120</td></tr>')
    expect(out).toContain('<td class="is-value">140</td><td>86% used</td></tr>')
  })

  it('leaves out sections with no rows, with their headings and notes', () => {
    const out = html({ sections: [null, { heading: 'Estimate', rows: [], note: 'So far' }] })
    expect(out).not.toContain('<tbody>')
    expect(out).not.toContain('Estimate')
  })
})

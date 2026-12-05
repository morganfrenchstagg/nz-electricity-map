import { describe, expect, it } from 'vitest'
import { DEFAULT_PIPELINE_FILTERS, readPipelineFilters, writePipelineFilters } from './pipelineFilters'
import type { PipelineFilters } from './pipelineFilters'

function written(filters: PipelineFilters): string {
  const params = new URLSearchParams()
  writePipelineFilters(filters, params)
  return params.toString()
}

describe('readPipelineFilters', () => {
  it('reads each filter from its param', () => {
    expect(
      readPipelineFilters(
        new URLSearchParams(
          'projectFuels=Solar,Wind&statuses=Under Construction&years=2027&operators=Contact Energy / Lightsource bp',
        ),
      ),
    ).toEqual({
      ...DEFAULT_PIPELINE_FILTERS,
      fuels: new Set(['Solar', 'Wind']),
      statuses: new Set(['Under Construction']),
      years: new Set(['2027']),
      operators: new Set(['Contact Energy / Lightsource bp']),
    })
  })

  it('reads a sort, descending after a -', () => {
    expect(readPipelineFilters(new URLSearchParams('sort=capacity'))).toEqual({
      ...DEFAULT_PIPELINE_FILTERS,
      sortCol: 'capacity',
      sortDir: 'asc',
    })
    expect(readPipelineFilters(new URLSearchParams('sort=-capacity'))).toEqual({
      ...DEFAULT_PIPELINE_FILTERS,
      sortCol: 'capacity',
      sortDir: 'desc',
    })
  })

  it('defaults what the link leaves out, or a sort that is not a column', () => {
    expect(readPipelineFilters(new URLSearchParams('mode=today&fuels=SOL'))).toEqual(DEFAULT_PIPELINE_FILTERS)
    expect(readPipelineFilters(new URLSearchParams('sort=-price'))).toEqual(DEFAULT_PIPELINE_FILTERS)
  })
})

describe('writePipelineFilters', () => {
  it('leaves out the filters with nothing picked, and the default sort', () => {
    expect(written(DEFAULT_PIPELINE_FILTERS)).toBe('')
  })

  it('round-trips through the URL', () => {
    const filters: PipelineFilters = {
      fuels: new Set(['Battery']),
      statuses: new Set(),
      years: new Set(['2026', '2027']),
      operators: new Set(['Nova Energy / Meridian Energy']),
      sortCol: 'cost',
      sortDir: 'desc',
    }
    const url = written(filters)
    expect(url).toBe('projectFuels=Battery&years=2026%2C2027&operators=Nova+Energy+%2F+Meridian+Energy&sort=-cost')
    expect(readPipelineFilters(new URLSearchParams(url))).toEqual(filters)
  })
})

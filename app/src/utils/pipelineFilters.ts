// What the pipeline modal shows of the projects (see PipelineModal): the values
// picked in each of its filters, none for all of them, and the column they're
// sorted by. Kept in a link while the pipeline's open (see useUrlState), each
// filter under its param as a comma-separated list, and the sort under ?sort=
// as its column, after a - when it's descending: sort=-capacity. The default
// sort, the soonest open first, is left out.

export type PipelineSortCol = 'name' | 'fuel' | 'operator' | 'status' | 'capacity' | 'generation' | 'cost' | 'openBy'
export type PipelineSortDir = 'asc' | 'desc'

const SORT_COLS: readonly PipelineSortCol[] = [
  'name',
  'fuel',
  'operator',
  'status',
  'capacity',
  'generation',
  'cost',
  'openBy',
]

export interface PipelineFilters {
  fuels: Set<string>
  statuses: Set<string>
  years: Set<string>
  operators: Set<string>
  sortCol: PipelineSortCol
  sortDir: PipelineSortDir
}

type FilterKey = 'fuels' | 'statuses' | 'years' | 'operators'

// The projects' fuels are names, e.g. Solar, so they're kept apart from the
// grid overview's ?fuels=, which are codes
const FILTER_PARAMS: Record<FilterKey, string> = {
  fuels: 'projectFuels',
  statuses: 'statuses',
  years: 'years',
  operators: 'operators',
}
const FILTER_KEYS = Object.keys(FILTER_PARAMS) as FilterKey[]

export const PIPELINE_PARAMS = [...Object.values(FILTER_PARAMS), 'sort']

export const DEFAULT_PIPELINE_FILTERS: PipelineFilters = {
  fuels: new Set(),
  statuses: new Set(),
  years: new Set(),
  operators: new Set(),
  sortCol: 'openBy',
  sortDir: 'asc',
}

// The filters and sort in a link's params. A sort that isn't one of the
// columns is the default.
export function readPipelineFilters(params: URLSearchParams): PipelineFilters {
  const sort = params.get('sort') ?? ''
  const sortDir = sort.startsWith('-') ? 'desc' : 'asc'
  const sortCol = SORT_COLS.find((col) => col === sort.replace(/^-/, ''))
  return {
    ...(Object.fromEntries(
      FILTER_KEYS.map((key) => [key, new Set((params.get(FILTER_PARAMS[key]) ?? '').split(',').filter(Boolean))]),
    ) as Record<FilterKey, Set<string>>),
    ...(sortCol ? { sortCol, sortDir } : { sortCol: 'openBy', sortDir: 'asc' }),
  }
}

// Sets the params of each filter with values picked, and of the sort if it
// isn't the default
export function writePipelineFilters(filters: PipelineFilters, params: URLSearchParams) {
  for (const key of FILTER_KEYS) {
    if (filters[key].size > 0) params.set(FILTER_PARAMS[key], [...filters[key]].join(','))
  }
  const { sortCol, sortDir } = filters
  if (sortCol !== DEFAULT_PIPELINE_FILTERS.sortCol || sortDir !== DEFAULT_PIPELINE_FILTERS.sortDir)
    params.set('sort', `${sortDir === 'desc' ? '-' : ''}${sortCol}`)
}

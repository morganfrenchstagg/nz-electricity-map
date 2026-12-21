import { useEffect, useState } from 'react'
import { fetchCurtailmentDay, fetchCurtailmentRange } from '../api'
import { rangeChunks } from '../utils/curtailment'
import type { CurtailmentData, CurtailmentRequest } from '../utils/curtailment'

async function load(request: CurtailmentRequest): Promise<CurtailmentData> {
  if (request.kind === 'days') {
    const days = await Promise.all(request.dates.map(fetchCurtailmentDay))
    return { kind: 'days', days: new Map(request.dates.map((date, i) => [date, days[i]])) }
  }
  const ranges = await Promise.all(
    rangeChunks(request).map(({ from, to }) => fetchCurtailmentRange(from, to, request.resolution)),
  )
  return { kind: 'range', ranges }
}

// The wind and solar curtailment a view asks for (see curtailmentRequestOf),
// once it's loaded: until then, and with no request, null. Days and periods
// not calculated yet come back empty rather than failing the rest.
export function useCurtailment(request: CurtailmentRequest | null): {
  curtailment: CurtailmentData | null
  loading: boolean
  error: string | null
} {
  // Keyed by what's asked for, as the request's rebuilt on every render
  const key = request ? JSON.stringify(request) : null
  const [result, setResult] = useState<{ key: string; curtailment: CurtailmentData | null; error: string | null }>()

  useEffect(() => {
    if (!key) return
    let cancelled = false
    load(JSON.parse(key) as CurtailmentRequest).then(
      (curtailment) => !cancelled && setResult({ key, curtailment, error: null }),
      (err: unknown) => !cancelled && setResult({ key, curtailment: null, error: String(err) }),
    )
    return () => {
      cancelled = true
    }
  }, [key])

  if (!key) return { curtailment: null, loading: false, error: null }
  if (result?.key !== key) return { curtailment: null, loading: true, error: null }
  return { curtailment: result.curtailment, loading: false, error: result.error }
}

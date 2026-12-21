import { useCallback, useEffect, useState } from 'react'
import { latestDispatchDayBefore } from '../api'
import { todayNZ } from '../utils/time'
import type { DateMode } from './useDispatchData'

// When the API has no data for today, as when EMI's dispatch is running behind,
// the Today view moves to the latest day it does have, which is returned until
// it's dismissed (see DataBehindModal). Only the Today view: the 7d view still
// has its earlier days to chart, and a past day the API hasn't got says so.
export function useTodayFallback(
  dateMode: DateMode,
  todayMissing: boolean,
  setDateMode: (mode: DateMode) => void,
): { fallbackDay: string | null; dismiss: () => void } {
  const [fallbackDay, setFallbackDay] = useState<string | null>(null)
  const onToday = dateMode.kind === 'today'

  useEffect(() => {
    if (!onToday || !todayMissing) return
    let cancelled = false
    latestDispatchDayBefore(todayNZ()).then(
      (day) => {
        if (cancelled || !day) return
        setDateMode({ kind: 'date', date: day })
        setFallbackDay(day)
      },
      // Today's own "No data available" message stays up instead
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [onToday, todayMissing, setDateMode])

  const dismiss = useCallback(() => setFallbackDay(null), [])
  return { fallbackDay, dismiss }
}

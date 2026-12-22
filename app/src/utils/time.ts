// Dispatch timestamps are NZ local time with no offset (e.g. "2026-10-13T14:30:00").
// The app treats them as "local time as UTC" by appending 'Z' so Highcharts and
// comparisons are independent of the browser's timezone. Anything measuring how
// old a timestamp is must express "now" in that same convention; comparing
// against Date.now() directly would be off by NZ's UTC offset.

export function nzLocalMs(ts: string): number {
  return new Date(ts + 'Z').getTime()
}

// Formats an instant as its NZ clock time, e.g. "2026-10-13 14:30:00". Shared, as
// making one is slow, and charts ask for the time once for each of their points.
const NZ_CLOCK = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Pacific/Auckland',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
})

// An instant's NZ wall-clock time, in the same convention
export function nzWallClockMs(ms: number): number {
  return nzLocalMs(NZ_CLOCK.format(ms).replace(' ', 'T'))
}

export function nzNowMs(): number {
  return nzWallClockMs(Date.now())
}

// A span of time, both ends included, in the same convention
export interface Period {
  from: number
  to: number
}

// Today's NZ date, as "YYYY-MM-DD"
export function todayNZ(): string {
  return new Date(nzNowMs()).toISOString().slice(0, 10)
}

// The instant a "YYYY-MM-DD" day starts in NZ, as a real timestamp rather than
// local time as UTC. That's 13 hours before UTC midnight in NZDT, 12 in NZST;
// NZ's clocks change at 2am or 3am, so midnight is never skipped or repeated.
export function nzMidnightMs(isoDate: string): number {
  const wallClock = nzLocalMs(`${isoDate}T00:00:00`)
  const nzdt = wallClock - 13 * 60 * 60 * 1000
  return nzWallClockMs(nzdt) === wallClock ? nzdt : wallClock - 12 * 60 * 60 * 1000
}

// Outage timestamps carry an offset (e.g. "2026-10-13T14:30:00+13:00"), but
// their clock time is already NZ local, so dropping the offset puts them in
// the same convention as dispatch timestamps.
export function outageMs(iso: string): number {
  return nzLocalMs(iso.replace(/([+-]\d{2}:\d{2}|Z)$/, ''))
}

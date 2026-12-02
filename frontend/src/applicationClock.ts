import { createContext, useContext, useState } from 'react'

export type ApplicationClock = {
  date: string; fixedDate?: string; mode: 'SYSTEM' | 'FIXED'; timeZone: string;
  now: string; systemNow: string; version: number;
}
export type ClockContextValue = {
  clock: ApplicationClock; busy: boolean; error: string;
  refresh: () => Promise<void>; changeDate: (date: string | null) => Promise<void>;
}
export const ApplicationClockContext = createContext<ClockContextValue | null>(null)
export function useApplicationClock() {
  const value = useContext(ApplicationClockContext)
  if (!value) throw new Error('Application clock is not ready')
  return value
}
export const businessDateLabel = (date: string) => date.split('-').reverse().join('.')
const moscowDateOptions = {
  timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
} satisfies Intl.DateTimeFormatOptions
const moscowMinuteOptions = { ...moscowDateOptions, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const
const moscowFormats = {
  date: new Intl.DateTimeFormat('ru-RU', moscowDateOptions),
  minute: new Intl.DateTimeFormat('ru-RU', moscowMinuteOptions),
  dateTime: new Intl.DateTimeFormat('ru-RU', { ...moscowMinuteOptions, second: '2-digit' }),
}
export function moscowInstantLabel(value: string | null | undefined, display: keyof typeof moscowFormats = 'dateTime') {
  if (!value) return '—'
  const instant = Date.parse(value)
  if (Number.isNaN(instant)) return '—'
  return moscowFormats[display].format(instant)
}
// Form values are Moscow wall time, independent of the browser's time zone.
export function businessDateTime(clock: ApplicationClock) {
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: clock.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(clock.now))
  return `${clock.date}T${time}`
}
export function useBusinessDateTime() {
  const { clock } = useApplicationClock()
  const [entered, setEntered] = useState<string>()
  // Follow the calendar until the user changes or clears the value.
  return [entered ?? businessDateTime(clock), setEntered] as const
}
function moscowWallTime(instant: number) {
  const parts = moscowFormats.dateTime.formatToParts(instant)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)!.value
  return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:${part('second')}`
}
function moscowOffsetAt(instant: number) {
  const wholeSecond = Math.floor(instant / 1000) * 1000
  return Date.parse(moscowWallTime(wholeSecond) + 'Z') - wholeSecond
}
function utcIso(instant: number, input: string) {
  const iso = new Date(instant).toISOString()
  const fraction = input.match(/\.(\d{4,})/)?.[1]
  return fraction ? iso.replace(/\.\d{3}Z$/, '.' + fraction + 'Z') : iso
}
export function businessDateTimeToInstant(value: string, original?: string | null) {
  // Keep the source precision when the visible form value hasn't changed.
  if (original && value === instantToBusinessDateTime(original, value.length > 16 ? 'millisecond' : 'minute')) {
    return utcIso(Date.parse(original), original)
  }
  const wall = Date.parse(value + 'Z')
  // On historical clock changes prefer the earlier occurrence, moving a skipped time forward.
  const before = moscowOffsetAt(wall - 86_400_000)
  const candidate = wall - before
  const after = moscowOffsetAt(candidate)
  const resolved = before !== after && moscowOffsetAt(wall - after) === after ? wall - after : candidate
  return utcIso(resolved, value)
}
export function instantToBusinessDateTime(value: string, precision: 'minute' | 'millisecond' = 'minute') {
  const instant = new Date(value)
  const wall = moscowWallTime(instant.getTime())
  return precision === 'minute' ? wall.slice(0, 16) : wall + '.' + String(instant.getUTCMilliseconds()).padStart(3, '0')
}
export function shiftBusinessDate(date: string, days: number) {
  const value = new Date(date + 'T12:00:00Z')
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

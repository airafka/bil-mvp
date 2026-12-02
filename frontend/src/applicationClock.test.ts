import { describe, expect, it, vi } from 'vitest'
import { businessDateTime, businessDateTimeToInstant, instantToBusinessDateTime, moscowInstantLabel, type ApplicationClock } from './applicationClock'

describe('form dates use the MVP calendar and Moscow time', () => {
  const clock: ApplicationClock = { date: '2096-02-29', mode: 'FIXED', timeZone: 'Europe/Moscow', now: '2096-02-28T21:05:00Z', systemNow: '2026-11-17T21:05:00Z', version: 1 }
  it('uses the working date and server time, including midnight and leap day', () => {
    expect(businessDateTime(clock)).toBe('2096-02-29T00:05')
    expect(businessDateTime({ ...clock, date: '2095-12-31' })).toBe('2095-12-31T00:05')
  })
  it('sends and edits the same Moscow date regardless of browser time zone', () => {
    const instant = businessDateTimeToInstant('2096-02-29T00:05')
    expect(instant).toBe('2096-02-28T21:05:00.000Z')
    expect(instantToBusinessDateTime(instant)).toBe('2096-02-29T00:05')
  })
  it('shows an API instant in Moscow through midnight independently of the local zone', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles')
    try {
      const instant = '2026-12-31T21:05:08.059213Z'
      expect(moscowInstantLabel(instant, 'date')).toBe('01.01.2027')
      expect(moscowInstantLabel(instant)).toContain('01.01.2027')
      expect(moscowInstantLabel(instant)).toContain('00:05:08')
      expect(moscowInstantLabel(instant, 'minute')).toContain('00:05')
      expect(instantToBusinessDateTime(instant, 'millisecond')).toBe('2027-01-01T00:05:08.059')
      expect(businessDateTimeToInstant('2027-01-01T00:05:08.059', instant)).toBe(instant)
      expect(businessDateTimeToInstant('2027-01-01T00:05:08.059213')).toBe(instant)
      expect(businessDateTimeToInstant('2027-01-01T00:05', instant)).toBe(instant)
      expect(businessDateTimeToInstant('2027-01-01T00:05', '2027-01-01T00:05:08.059213+03:00')).toBe(instant)
      expect(businessDateTimeToInstant('2027-01-01T00:06', instant)).toBe('2026-12-31T21:06:00.000Z')
      expect(moscowInstantLabel(null)).toBe('—')
    } finally {
      vi.unstubAllEnvs()
    }
  })
  it('uses the historical Moscow offset for a wall time entered on an older date', () => {
    expect(businessDateTimeToInstant('2012-01-01T00:10')).toBe('2011-12-31T20:10:00.000Z')
    expect(businessDateTimeToInstant('2014-10-26T01:30')).toBe('2014-10-25T21:30:00.000Z')
    expect(businessDateTimeToInstant('2011-03-27T02:30')).toBe('2011-03-26T23:30:00.000Z')
  })
})

import { describe, expect, it } from 'vitest'
import {
  anonymousAddress,
  anonymousCargo,
  anonymousCondition,
  anonymousLocation,
} from './anonymous.js'

describe('need to know: nothing about the customer or the order gets through', () => {
  it('keeps the number and the kind of an order, and nothing else', () => {
    expect(anonymousCargo('Bestelling #12 (eten)', true)).toBe('Bestelling #12 (eten)')
    expect(anonymousCargo('1× Hamburger, 1× Gelato voor Arthur Wouters', true)).toBe(
      'Lading aan boord',
    )
    expect(anonymousCargo('Bestelling #12 (eten) voor Arthur Wouters', true)).toBe(
      'Lading aan boord',
    )
    expect(anonymousCargo(null, true)).toBe('Lading aan boord')
    expect(anonymousCargo('Bestelling #12 (eten)', false)).toBeNull()
  })

  it('knows no street, only general words for where the robot is', () => {
    expect(anonymousAddress('Onderweg')).toBe('Onderweg')
    expect(anonymousAddress('Bij de winkel')).toBe('Bij de winkel')
    expect(anonymousAddress('Locatie A, Kortrijk')).toBe('Locatie A, Kortrijk')
    expect(anonymousAddress('Onderweg naar Oefenweg 14')).toBe('Locatie')
    expect(anonymousAddress('Marksesteenweg 58, Kortrijk')).toBe('Locatie')
    expect(anonymousAddress(undefined)).toBe('Locatie')
  })

  it('cleans a location and a condition as a whole, and keeps the point on the map', () => {
    const place = {
      country: 'BE',
      address: 'Demostraat 12',
      geometry: { type: 'Point', coordinates: [3.2, 50.8] },
    }
    expect(anonymousLocation(place)).toEqual({ ...place, address: 'Locatie' })
    expect(anonymousLocation(null)).toBeNull()
    const condition = anonymousCondition({
      hasCargo: true,
      cargoSummary: 'Gelato voor Klant 3',
      location: place,
    })
    expect(condition).toEqual({
      hasCargo: true,
      cargoSummary: 'Lading aan boord',
      location: { ...place, address: 'Locatie' },
    })
    expect(anonymousCondition(null)).toBeNull()
  })
})

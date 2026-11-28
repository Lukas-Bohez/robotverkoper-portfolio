import { describe, expect, it } from 'vitest'
import { appendToTrail, coordinateOf, mapboxToken, trailFeature, type Coordinate } from '@/lib/map'

describe('the map of the technician view', () => {
  it('takes the Mapbox token of the build, and none when it is empty', () => {
    expect(mapboxToken(' pk.abc ')).toBe('pk.abc')
    expect(mapboxToken('')).toBeNull()
    expect(mapboxToken('   ')).toBeNull()
    expect(mapboxToken(undefined)).toBeNull()
  })

  it('writes places as [longitude, latitude]', () => {
    expect(coordinateOf({ latitude: 50.8, longitude: 3.2 })).toEqual([3.2, 50.8])
  })

  it('keeps the places a robot passed, without repeating one it stands on', () => {
    let trail: Coordinate[] = []
    trail = appendToTrail(trail, { latitude: 50.8, longitude: 3.2 })
    trail = appendToTrail(trail, { latitude: 50.8, longitude: 3.2 })
    expect(trail).toHaveLength(1)
    trail = appendToTrail(trail, { latitude: 50.801, longitude: 3.201 })
    expect(trail).toEqual([
      [3.2, 50.8],
      [3.201, 50.801],
    ])
  })

  it('keeps only the last places', () => {
    let trail: Coordinate[] = []
    for (let i = 0; i < 10; i++) trail = appendToTrail(trail, { latitude: 50 + i * 0.001, longitude: 3 }, 4)
    expect(trail).toHaveLength(4)
    expect(trail.at(-1)).toEqual([3, 50.009])
  })

  it('draws a line only from two places on', () => {
    expect(trailFeature([[3, 50]]).geometry.coordinates).toEqual([])
    expect(
      trailFeature([
        [3, 50],
        [3.1, 50.1],
      ]).geometry.coordinates,
    ).toHaveLength(2)
  })
})

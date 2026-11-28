/**
 * The map of the technician view: Mapbox, with the places the robot reported shown as a trail behind it.
 * Kept free of the map library itself so it can be tested.
 */
export interface MapPoint {
  latitude: number
  longitude: number
}

/** [longitude, latitude] (GeoJSON and Mapbox order) */
export type Coordinate = [number, number]

/**
 * The Mapbox token out of the value of `VITE_MAPBOX_TOKEN`; null without one, then the view shows a pin on a plain block.
 * The caller passes the value itself: a default of `import.meta.env` would make `mapboxToken(undefined)` depend on the
 * `.env` of whoever runs the tests.
 */
export function mapboxToken(value: string | undefined): string | null {
  const token = value?.trim()
  return token ? token : null
}

export function coordinateOf(point: MapPoint): Coordinate {
  return [point.longitude, point.latitude]
}

/** About a metre in degrees: a place that moved less than this is the same place */
const SAME_PLACE = 0.00001

/** The places the robot was at, newest last, without repeats, at most [max] of them */
export function appendToTrail(trail: Coordinate[], point: MapPoint, max = 80): Coordinate[] {
  const next = coordinateOf(point)
  const last = trail.at(-1)
  if (last && Math.abs(last[0] - next[0]) < SAME_PLACE && Math.abs(last[1] - next[1]) < SAME_PLACE) return trail
  return [...trail, next].slice(-max)
}

/** The trail as a GeoJSON line (an empty line while there is only one place) */
export function trailFeature(trail: Coordinate[]) {
  return {
    type: 'Feature' as const,
    properties: {},
    geometry: { type: 'LineString' as const, coordinates: trail.length >= 2 ? trail : [] },
  }
}

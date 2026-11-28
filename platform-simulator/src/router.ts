/**
 * Walking routes along real roads and footpaths, for the robot trips and for the way back to the shop.
 * Same order as the real platform: Mapbox Directions (profile `walking`) when a MAPBOX_TOKEN is set, else the
 * public OpenStreetMap foot router (no key). Any failure gives null: the robot then drives a straight line.
 */
export interface Place {
  lat: number
  lng: number
}

/** GeoJSON order: [lng, lat] */
export type RoutePoint = [number, number]

export type RouteFinder = (from: Place, to: Place) => Promise<RoutePoint[] | null>

export interface RouterOptions {
  /** A Mapbox access token; without it the OpenStreetMap foot router is used */
  token?: string
  fetcher?: typeof fetch
  timeoutMs?: number
}

function urlFor(from: Place, to: Place, token: string | undefined): string {
  const path = `${from.lng},${from.lat};${to.lng},${to.lat}`
  if (token) {
    return `https://api.mapbox.com/directions/v5/mapbox/walking/${path}?geometries=geojson&overview=full&access_token=${encodeURIComponent(token)}`
  }
  return `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${path}?overview=full&geometries=geojson`
}

export function createRouter(options: RouterOptions = {}): RouteFinder {
  const fetcher = options.fetcher ?? fetch
  const timeoutMs = options.timeoutMs ?? 6_000
  const cache = new Map<string, RoutePoint[] | null>()

  async function ask(url: string): Promise<RoutePoint[] | null> {
    try {
      const response = await fetcher(url, { signal: AbortSignal.timeout(timeoutMs) })
      if (!response.ok) return null
      const body = (await response.json()) as { routes?: { geometry?: { coordinates?: unknown } }[] }
      const coordinates = body.routes?.[0]?.geometry?.coordinates
      if (!Array.isArray(coordinates) || coordinates.length < 2) return null
      return coordinates.map((pair) => [Number((pair as number[])[0]), Number((pair as number[])[1])] as RoutePoint)
    } catch {
      return null
    }
  }

  return async (from, to) => {
    const key = [from.lat, from.lng, to.lat, to.lng].map((n) => n.toFixed(5)).join(',')
    if (cache.has(key)) return cache.get(key)!
    // Mapbox first when there is a token; the free router when Mapbox does not answer
    let route = options.token ? await ask(urlFor(from, to, options.token)) : null
    route ??= await ask(urlFor(from, to, undefined))
    // Only a route that was found is kept: a failure may be a hiccup of the network
    if (route) cache.set(key, route)
    return route
  }
}

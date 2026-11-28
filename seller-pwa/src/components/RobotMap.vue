<script setup lang="ts">
import 'mapbox-gl/dist/mapbox-gl.css'
import type { GeoJSONSource, Map as MapboxMap, Marker } from 'mapbox-gl'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { appendToTrail, coordinateOf, mapboxToken, trailFeature, type Coordinate, type MapPoint } from '@/lib/map'

/**
 * Where the robot is, on a Mapbox map that follows it: a pin on the last reported place and a line behind it along
 * the places it passed (so along the roads it drove). Without a Mapbox token, or when the map cannot start (no WebGL),
 * a plain block with a pin is shown instead: the address next to it says the same.
 */
const props = defineProps<{ point: MapPoint; label: string; incidents?: readonly MapPoint[] }>()

const { t } = useI18n()
const token = mapboxToken(import.meta.env.VITE_MAPBOX_TOKEN)
const container = ref<HTMLDivElement | null>(null)
const fallback = ref(!token)

let map: MapboxMap | null = null
let marker: Marker | null = null
let ready = false
let disposed = false
let observer: ResizeObserver | null = null
let trail: Coordinate[] = []

function follow(): void {
  if (!props.incidents) trail = appendToTrail(trail, props.point)
  if (!map || !marker) return
  const here = coordinateOf(props.point)
  marker.setLngLat(here)
  map.easeTo({ center: here, duration: 800 })
  if (ready) (map.getSource('trail') as GeoJSONSource | undefined)?.setData(trailFeature(trail))
}

onMounted(async () => {
  if (!token || !container.value) return
  try {
    const mapbox = (await import('mapbox-gl')).default
    if (disposed || !container.value) return
    mapbox.accessToken = token
    trail = appendToTrail([], props.point)
    const center = coordinateOf(props.point)
    map = new mapbox.Map({ container: container.value, style: 'mapbox://styles/mapbox/streets-v12', center, zoom: 15.5 })
    map.addControl(new mapbox.NavigationControl({ showCompass: false }), 'top-right')
    observer = new ResizeObserver(() => map?.resize())
    observer.observe(container.value)
    marker = new mapbox.Marker({ color: '#2563eb' }).setLngLat(center).addTo(map)
    map.on('load', () => {
      if (props.incidents) {
        const locations = props.incidents.map(coordinateOf)
        map?.addSource('incidents', {
          type: 'geojson',
          data: {
            type: 'FeatureCollection',
            features: locations.map(coordinates => ({
              type: 'Feature',
              properties: {},
              geometry: { type: 'Point', coordinates },
            })),
          },
        })
        map?.addLayer({
          id: 'incidents',
          type: 'circle',
          source: 'incidents',
          paint: { 'circle-color': '#be123c', 'circle-radius': 6, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
        })
        const bounds = new mapbox.LngLatBounds()
        for (const coordinates of locations) bounds.extend(coordinates)
        if (locations.length > 1) map?.fitBounds(bounds, { padding: 40, maxZoom: 15.5, duration: 0 })
        ready = true
        return
      }
      map?.addSource('trail', { type: 'geojson', data: trailFeature(trail) })
      map?.addLayer({
        id: 'trail',
        type: 'line',
        source: 'trail',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#2563eb', 'line-width': 5, 'line-opacity': 0.7 },
      })
      ready = true
    })
    // A wrong token or no network: the plain block is better than an empty map
    map.on('error', (event) => {
      const status = (event.error as { status?: number } | undefined)?.status
      if (!ready || status === 401 || status === 403) fallback.value = true
    })
  } catch {
    fallback.value = true
  }
})

watch(() => [props.point.latitude, props.point.longitude], follow)

onBeforeUnmount(() => {
  disposed = true
  observer?.disconnect()
  map?.remove()
  map = null
  marker = null
})
</script>

<template>
  <div class="h-56 overflow-hidden rounded-lg bg-elevated md:h-72" data-testid="robot-map">
    <div v-if="fallback" class="flex h-full flex-col items-center justify-center gap-3 px-4 text-center" role="status">
      <UIcon name="i-lucide-map-pin" class="size-8 text-(--figma-primary-text)" aria-hidden="true" />
      <p class="text-small text-muted">{{ t(token ? 'map.unavailable' : 'map.missingToken') }}</p>
      <p class="text-small">{{ label }}</p>
    </div>
    <div v-else ref="container" class="size-full" role="img" :aria-label="label" />
  </div>
</template>

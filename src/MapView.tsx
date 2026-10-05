import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { CATEGORY_COLOR, type Waypoint } from './types';
// 本番ビルドでは maplibre 内の import.meta.url からの worker 解決が壊れるため、
// Vite に worker をバンドルさせてその URL を明示的に指定する
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

maplibregl.setWorkerUrl(maplibreWorkerUrl);

const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

export interface MapViewHandle {
  flyTo: (lng: number, lat: number, zoom?: number) => void;
  getBounds: () => { west: number; south: number; east: number; north: number };
}

export interface MapViewProps {
  waypoints: Waypoint[];
  geometry: [number, number][] | null;
  onMapClick: (lng: number, lat: number) => void;
  onMarkerClick: (id: string) => void;
  onMarkerDragEnd: (id: string, lng: number, lat: number) => void;
  handle?: Ref<MapViewHandle>;
}

export default function MapView({ waypoints, geometry, onMapClick, onMarkerClick, onMarkerDragEnd, handle }: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const map = () => mapRef.current;

  useImperativeHandle(handle, () => ({
    flyTo: (lng, lat, zoom) => {
      const m = map();
      if (!m) return;
      m.flyTo({ center: [lng, lat], zoom: zoom ?? Math.max(m.getZoom(), 12), speed: 1.4 });
    },
    getBounds: () => {
      const b = map()?.getBounds();
      if (!b) return { west: -180, south: -90, east: 180, north: 90 };
      return { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
    },
  }));
  const markersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const draggingRef = useRef<Set<string>>(new Set());
  const callbacks = useRef({ onMapClick, onMarkerClick, onMarkerDragEnd });
  callbacks.current = { onMapClick, onMarkerClick, onMarkerDragEnd };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE_URL,
      center: [138.0, 36.0], // 日本中央付近
      zoom: 6,
    });
    map.addControl(new maplibregl.NavigationControl(), 'top-right');
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 120 }), 'bottom-left');

    map.on('click', (e) => callbacks.current.onMapClick(e.lngLat.lng, e.lngLat.lat));

    map.once('load', () => {
      map.addSource('route', {
        type: 'geojson',
        data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } },
      });
      map.addLayer({
        id: 'route-casing',
        type: 'line',
        source: 'route',
        paint: { 'line-color': '#1e3a8a', 'line-width': 8, 'line-opacity': 0.5 },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      });
      map.addLayer({
        id: 'route-line',
        type: 'line',
        source: 'route',
        paint: { 'line-color': '#2563eb', 'line-width': 4 },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      });
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      markersRef.current.clear();
    };
  }, []);

  // Sync markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const existing = markersRef.current;
    const wanted = new Set(waypoints.map((w) => w.id));

    for (const [id, marker] of existing) {
      if (!wanted.has(id)) {
        marker.remove();
        existing.delete(id);
      }
    }

    waypoints.forEach((w, i) => {
      const marker = existing.get(w.id);
      if (marker) {
        // Update in place: position, number, color, tooltip
        marker.setLngLat([w.lng, w.lat]);
        const el = marker.getElement();
        el.textContent = String(i + 1);
        (el as HTMLElement).style.background = CATEGORY_COLOR[w.category];
        el.title = w.name;
      } else {
        const el = document.createElement('div');
        el.className = 'pin-marker';
        el.style.background = CATEGORY_COLOR[w.category];
        el.textContent = String(i + 1);
        el.title = w.name;
        const m = new maplibregl.Marker({ element: el, anchor: 'bottom', draggable: true })
          .setLngLat([w.lng, w.lat])
          .addTo(map);
        const id = w.id;
        m.on('dragstart', () => {
          draggingRef.current.add(id);
          el.classList.add('dragging');
        });
        m.on('dragend', () => {
          el.classList.remove('dragging');
          const { lng, lat } = m.getLngLat();
          // ドラッグ直後の map クリック（誤って新ピンを追加する）とマーカークリックを無視する
          setTimeout(() => draggingRef.current.delete(id), 0);
          callbacks.current.onMarkerDragEnd(id, lng, lat);
        });
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (draggingRef.current.has(id)) return;
          callbacks.current.onMarkerClick(id);
        });
        existing.set(id, m);
      }
    });
  }, [waypoints]);

  // Sync route line
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getSource('route')) return;
    (map.getSource('route') as maplibregl.GeoJSONSource).setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: geometry ?? [] },
    });
  }, [geometry]);

  return <div ref={containerRef} className="map-container" />;
}

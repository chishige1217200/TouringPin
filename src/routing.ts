import type { Leg, LineString, Waypoint } from './types';

// Public OSRM demo server. Rate-limited — for heavy use, self-host OSRM with Docker.
const OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving';

interface OsrmRoute {
  legs: { distance: number; duration: number }[];
  geometry: { coordinates: [number, number][] };
}

async function fetchOsrm(coords: [number, number][]): Promise<OsrmRoute[]> {
  const pointStr = coords.map(([lng, lat]) => `${lng},${lat}`).join(';');
  const url = `${OSRM_BASE}/${pointStr}?overview=full&geometries=geojson`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`OSRM ${res.status}`);
  const json = await res.json();
  if (json.code !== 'Ok' || !json.routes?.length) {
    throw new Error(`OSRM error: ${json.code}`);
  }
  return json.routes;
}

/**
 * Compute route geometry through all waypoints (in order).
 * Tries a single OSRM request, falls back to per-segment requests,
 * and finally to straight lines so the app keeps working offline.
 */
export async function computeRoute(
  waypoints: Waypoint[],
): Promise<{ geometry: LineString; legs: Leg[]; fallback: boolean }> {
  const pts = waypoints.map((w) => [w.lng, w.lat] as [number, number]);

  if (pts.length >= 2) {
    try {
      const [route] = await fetchOsrm(pts);
      return {
        geometry: { type: 'LineString', coordinates: route.geometry.coordinates },
        legs: route.legs.map((l) => ({ distanceM: l.distance, durationS: l.duration })),
        fallback: false,
      };
    } catch {
      // fall through to per-segment
    }

    try {
      const coords: [number, number][] = [];
      const legs: Leg[] = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const [route] = await fetchOsrm([pts[i], pts[i + 1]]);
        if (i > 0) coords.shift(); // drop duplicated joint point
        coords.push(...route.geometry.coordinates);
        legs.push({
          distanceM: route.legs[0].distance,
          durationS: route.legs[0].duration,
        });
      }
      return { geometry: { type: 'LineString', coordinates: coords }, legs, fallback: false };
    } catch {
      // fall through to straight lines
    }
  }

  return {
    geometry: { type: 'LineString', coordinates: pts },
    legs: pts.slice(0, -1).map(() => ({ distanceM: 0, durationS: 0 })),
    fallback: pts.length >= 2,
  };
}

export function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

export function formatDuration(s: number): string {
  if (s <= 0) return '-';
  const h = Math.floor(s / 3600);
  const min = Math.round((s % 3600) / 60);
  return h > 0 ? `${h}時間${min}分` : `${min}分`;
}

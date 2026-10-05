import { toKML } from '@placemarkio/tokml';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { CATEGORY_LABEL, type Waypoint } from './types';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function safeFileName(title: string): string {
  return (title.trim() || 'route').replace(/[\\/:*?"<>|]/g, '_');
}

function download(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** GPX 1.1: ウェイポイント（wpt）+ ルート軌跡（trk） */
export function buildGPX(
  title: string,
  waypoints: Waypoint[],
  geometry: [number, number][] | null,
): string {
  const now = new Date().toISOString();
  const wpts = waypoints
    .map(
      (w, i) =>
        `  <wpt lat="${w.lat}" lon="${w.lng}">\n` +
        `    <name>${esc(`${i + 1}. ${w.name}`)}</name>\n` +
        `    <desc>${esc(CATEGORY_LABEL[w.category])}</desc>\n` +
        `  </wpt>`,
    )
    .join('\n');
  const trk =
    geometry && geometry.length >= 2
      ? `  <trk>\n    <name>${esc(title)}</name>\n    <trkseg>\n` +
        geometry.map(([lng, lat]) => `      <trkpt lat="${lat}" lon="${lng}"></trkpt>`).join('\n') +
        `\n    </trkseg>\n  </trk>`
      : '';
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<gpx version="1.1" creator="TouringPin" xmlns="http://www.topografix.com/GPX/1/1">\n` +
    `  <metadata>\n    <name>${esc(title)}</name>\n    <time>${now}</time>\n  </metadata>\n` +
    `${wpts}${trk ? `\n${trk}` : ''}\n` +
    `</gpx>\n`
  );
}

/** KML: ルート polyline + 番号付きウェイポイント */
export function buildKML(
  title: string,
  waypoints: Waypoint[],
  geometry: [number, number][] | null,
): string {
  const fc: FeatureCollection<Geometry> = {
    type: 'FeatureCollection',
    features: [
      ...(geometry && geometry.length >= 2
        ? [
            {
              type: 'Feature',
              properties: { name: title },
              geometry: { type: 'LineString', coordinates: geometry },
            } as Feature<Geometry>,
          ]
        : []),
      ...waypoints.map(
        (w, i) =>
          ({
            type: 'Feature',
            properties: { name: `${i + 1}. ${w.name}`, description: CATEGORY_LABEL[w.category] },
            geometry: { type: 'Point', coordinates: [w.lng, w.lat] },
          }) as Feature<Geometry>,
      ),
    ],
  };
  return toKML(fc);
}

export function exportGPX(
  title: string,
  waypoints: Waypoint[],
  geometry: [number, number][] | null,
) {
  download(
    `${safeFileName(title)}.gpx`,
    buildGPX(title, waypoints, geometry),
    'application/gpx+xml',
  );
}

export function exportKML(
  title: string,
  waypoints: Waypoint[],
  geometry: [number, number][] | null,
) {
  download(
    `${safeFileName(title)}.kml`,
    buildKML(title, waypoints, geometry),
    'application/vnd.google-earth.kml+xml',
  );
}

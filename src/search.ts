import type { Category } from './types';

/** Nominatim（OpenStreetMap）による場所・POI 検索 */

export interface PoiResult {
  placeId: number;
  lat: number;
  lng: number;
  name: string;
  address: string;
  category: Category;
}

export interface SearchBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

interface NominatimHit {
  place_id: number;
  lat: string;
  lon: string;
  display_name: string;
  name?: string;
  /** jsonv2 では category。旧 API では class */
  category?: string;
  class?: string;
  type?: string;
}

const FOOD_TYPES = new Set([
  'restaurant',
  'fast_food',
  'cafe',
  'pub',
  'bar',
  'bakery',
  'food_court',
  'ice_cream',
  'confectionery',
  'izakaya',
]);

function guessCategory(cls?: string, type?: string): Category {
  if (!cls || !type) return 'other';
  if (cls === 'highway' && type === 'services') return 'sapa';
  if (cls === 'lodging') return 'stay';
  if (cls === 'amenity' && FOOD_TYPES.has(type)) return 'food';
  if (
    (cls === 'natural' && type === 'hot_spring') ||
    (cls === 'tourism' && (type === 'onsen' || type === 'bath')) ||
    (cls === 'leisure' && type === 'bath')
  )
    return 'onsen';
  if (
    cls === 'tourism' ||
    cls === 'historic' ||
    (cls === 'amenity' && type === 'viewpoint') ||
    (cls === 'natural' && (type === 'peak' || type === 'beach'))
  )
    return 'view';
  return 'other';
}

function splitHit(h: NominatimHit): { name: string; address: string } {
  const parts = h.display_name.split(', ');
  const short = (h.name ?? '').trim() || parts[0];
  const address = short && h.display_name.startsWith(`${short},`)
    ? h.display_name.slice(short.length + 2)
    : parts.slice(1).join(', ');
  return { name: short || parts[0], address };
}

export async function searchPlaces(
  query: string,
  bounds?: SearchBounds,
  signal?: AbortSignal,
): Promise<PoiResult[]> {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('limit', '10');
  url.searchParams.set('addressdetails', '1');
  // 地図の現在範囲を優先してランク付け（範囲外結果も出る）
  if (bounds) {
    url.searchParams.set('viewbox', `${bounds.west},${bounds.north},${bounds.east},${bounds.south}`);
  }
  const res = await fetch(url.toString(), {
    signal,
    headers: { 'Accept-Language': 'ja' },
  });
  if (!res.ok) throw new Error(`Nominatim error: ${res.status}`);
  const hits = (await res.json()) as NominatimHit[];
  return hits.map((h) => {
    const { name, address } = splitHit(h);
    return {
      placeId: h.place_id,
      lat: Number(h.lat),
      lng: Number(h.lon),
      name,
      address,
      category: guessCategory(h.category ?? h.class, h.type),
    };
  });
}

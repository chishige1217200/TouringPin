export type Category = 'other' | 'food' | 'onsen' | 'view' | 'sapa' | 'stay';

export const CATEGORY_LABEL: Record<Category, string> = {
  other: 'その他',
  food: '食事',
  onsen: '温泉',
  view: '景勝地',
  sapa: 'SA/PA',
  stay: '宿泊',
};

export const CATEGORY_COLOR: Record<Category, string> = {
  other: '#2563eb',
  food: '#ea580c',
  onsen: '#0d9488',
  view: '#7c3aed',
  sapa: '#65a30d',
  stay: '#db2777',
};

export interface Waypoint {
  id: string;
  lat: number;
  lng: number;
  name: string;
  category: Category;
  memo?: string;
}

export interface LineString {
  type: 'LineString';
  coordinates: [number, number][];
}

export interface Leg {
  distanceM: number;
  durationS: number;
}

export interface RouteSummary {
  geometry: LineString;
  legs: Leg[];
  distanceM: number;
  durationS: number;
  /** true when OSRM was unreachable and straight lines were used */
  fallback: boolean;
}

export interface TouringRoute {
  id: string;
  title: string;
  date?: string;
  waypoints: Waypoint[];
  geometry?: LineString;
  distanceM?: number;
  durationS?: number;
  createdAt: number;
  updatedAt: number;
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

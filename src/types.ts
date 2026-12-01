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
  /** その地点で滞在する時間（分）。所要時間計算に加算される */
  dwellMin?: number;
}

/**
 * 移動手段。OSRM は「自動車・自由流（渋滞なし）」で所要時間を返すため、
 * 車種ごとの平均速度上限を掛けないと実走より短く出る。
 * 原付は法定速度 30 km/h、高速道路本線は通行不可。
 */
export type TravelProfile = 'moped' | 'motorcycle' | 'car';

export const PROFILE_LABEL: Record<TravelProfile, string> = {
  moped: '原付',
  motorcycle: '自動二輪',
  car: '自動車',
};

/** 平均速度の上限（km/h）。これを超える平均速度で走る区間は長さで引き上げる */
export const PROFILE_MAX_KMH: Record<TravelProfile, number> = {
  moped: 30,
  motorcycle: 60,
  car: 100,
};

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

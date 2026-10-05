import type { Waypoint } from './types';

const OSRM_BASE = 'https://router.project-osrm.org';

/**
 * OSRM table プラグインで実道路距離行列を取得する。
 * 失敗時は Haversine 直線距離でフォールバックする。
 */
async function distanceMatrix(points: { lng: number; lat: number }[]): Promise<number[][]> {
  const coords = points.map((p) => `${p.lng},${p.lat}`).join(';');
  try {
    const res = await fetch(`${OSRM_BASE}/table/v1/driving/${coords}?annotations=distance`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data.code !== 'Ok' || !Array.isArray(data.distances)) throw new Error(data.code ?? 'OSRM error');
    // 到達不能（null）は巨大値に置換
    return data.distances.map((row: (number | null)[]) => row.map((d) => (d == null ? Number.MAX_VALUE : d)));
  } catch {
    return haversineMatrix(points);
  }
}

function haversineMatrix(points: { lng: number; lat: number }[]): number[][] {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const n = points.length;
  const m: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = points[i].lng, b = points[i].lat;
      const c = points[j].lng, d = points[j].lat;
      const h =
        Math.sin(rad(d - b) / 2) ** 2 +
        Math.cos(rad(b)) * Math.cos(rad(d)) * Math.sin(rad(c - a) / 2) ** 2;
      const dist = 2 * R * Math.asin(Math.sqrt(h));
      m[i][j] = dist;
      m[j][i] = dist;
    }
  }
  return m;
}

/**
 * 出発地（1番目のピン）を固定したまま、往復しない開いた経路の総距離を
 * 最近傍法 + 2-opt で最小化する順序を求める。
 * 戻り値は元配列のインデックスの並び順。
 */
export function solveOrder(dist: number[][]): number[] {
  const n = dist.length;
  if (n <= 2) return Array.from({ length: n }, (_, i) => i);

  // 最近傍法（0 番目＝出発地から開始）
  const order: number[] = [0];
  const used = new Array(n).fill(false);
  used[0] = true;
  for (let step = 1; step < n; step++) {
    const last = order[order.length - 1];
    let best = -1;
    let bestD = Infinity;
    for (let j = 0; j < n; j++) {
      if (!used[j] && dist[last][j] < bestD) {
        bestD = dist[last][j];
        best = j;
      }
    }
    order.push(best);
    used[best] = true;
  }

  // 2-opt: 出発地を固定し、経路 i..j を反転して改善する
  let improved = true;
  let guard = 0;
  while (improved && guard < 100) {
    improved = false;
    guard++;
    for (let i = 1; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = order[i - 1];
        const b = order[i];
        const c = order[j];
        const dNext = j + 1 < n ? order[j + 1] : -1;
        const gain =
          dist[a][b] + (dNext >= 0 ? dist[c][dNext] : 0) - dist[a][c] - (dNext >= 0 ? dist[b][dNext] : 0);
        if (gain > 1) {
          const seg = order.slice(i, j + 1).reverse();
          order.splice(i, seg.length, ...seg);
          improved = true;
        }
      }
    }
  }
  return order;
}

/**
 * 経由地の並び順を実道路距離ベースで最適化する。
 * 出発地（1番目のピン）は固定。
 */
export async function optimizeWaypointOrder(waypoints: Waypoint[]): Promise<Waypoint[]> {
  if (waypoints.length < 3) return waypoints;
  const dist = await distanceMatrix(waypoints.map((w) => ({ lng: w.lng, lat: w.lat })));
  const order = solveOrder(dist);
  return order.map((i) => waypoints[i]);
}

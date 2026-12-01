import { adjustDurationS } from './routing';
import type { TravelProfile } from './types';

// 経路計算はルート編集と同じ OSRM デモサーバ。steps=true で曲がる情報を取る。
const OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving';

/** ルート上の「曲がる地点」1 件 */
export interface NavStep {
  legIndex: number;
  stepIndex: number;
  /** ルート開始からの累積距離（m）。マニューバ地点の位置 */
  at: number;
  lng: number;
  lat: number;
  /** このマニューバの後に続く区間の長さ（m） */
  stepDistance: number;
  durationS: number;
  /** 音声で読み上げる曲がり方の文言 */
  phrase: string;
  /** 道路名（無ければ空） */
  road: string;
  /** 交差点名（OSM に無ければ空） */
  junction: string;
}

/** 経由地 1 地点分の区間 */
export interface NavLeg {
  name: string;
  /** この経由地に到達する時点の累積距離（m） */
  endAt: number;
  /** 走行時間（車種別の平均速度上限で補正済み・秒） */
  durationS: number;
  /** この地点での滞在時間（秒） */
  dwellS: number;
  /** 前区間の終点（累積距離 m）。区間ごとの按分用 */
  startAt: number;
}

export interface NavRoute {
  /** ルート全体の形状 */
  coords: [number, number][];
  /** coords 各点までの累積距離（m） */
  cum: number[];
  steps: NavStep[];
  legs: NavLeg[];
  distanceM: number;
  /** 走行時間（補正済み）+ 滞在時間の合計（秒） */
  durationS: number;
  /** OSRM に到達できず直線フォールバックした場合 true */
  fallback: boolean;
}

const R = 6371000;

export function haversine(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function buildCum(coords: [number, number][]): number[] {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) {
    cum.push(cum[i - 1] + haversine(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]));
  }
  return cum;
}

/**
 * 道路名のラベル。OSRM は路線番号を ref（複数あると ';' 区切り）、道路名を name で返す。
 * 日本語の道路名があればそれを優先し、無ければ路線番号を「246号」のように整える。
 */
export function roadLabel(ref?: string, name?: string): string {
  const split = (s?: string) =>
    (s ?? '')
      .split(';')
      .map((p) => p.trim())
      .filter(Boolean);
  const names = split(name);
  if (names.length) return names.join('、');
  return split(ref)
    .map((p) => (/^\d+$/.test(p) ? `${p}号` : p))
    .join('、');
}

function turnPhrase(modifier?: string): string {
  switch (modifier) {
    case 'left':
      return '左方向';
    case 'right':
      return '右方向';
    case 'slight_left':
      return '斜め左方向';
    case 'slight_right':
      return '斜め右方向';
    case 'sharp_left':
      return '大きく左方向';
    case 'sharp_right':
      return '大きく右方向';
    case 'uturn':
      return 'U ターン';
    case 'straight':
      return '直進';
    default:
      return '道なり';
  }
}

/** OSRM の maneuver を日本語の音声文言へ変換する */
function maneuverPhrase(type: string, modifier?: string, road?: string): string {
  switch (type) {
    case 'depart':
      return road ? `${road}を進みます` : '道なりに進みます';
    case 'arrive':
      return '目的地に到着です';
    case 'turn':
    case 'roundabout turn':
      return turnPhrase(modifier);
    case 'new name':
      return road ? `${road}に入ります` : '道なりに進みます';
    case 'continue':
      return modifier === 'straight' ? 'そのまま直進' : turnPhrase(modifier);
    case 'merge':
      return '本線に合流';
    case 'on ramp':
      return 'ランプを登ります';
    case 'off ramp':
      return 'ランプで出ます';
    case 'fork':
      if (modifier?.includes('left')) return '分岐を左へ';
      if (modifier?.includes('right')) return '分岐を右へ';
      return '分岐を直進';
    case 'end of road':
      return `突き当たりを${turnPhrase(modifier)}`;
    case 'roundabout':
    case 'rotary':
      return 'ロータリーを進みます';
    case 'exit roundabout':
      return 'ロータリーを出ます';
    default:
      return '道なりに進みます';
  }
}

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
/** 交差点名ノードを探す半径（m） */
const JUNCTION_RADIUS = 25;

interface OverpassElement {
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

/** 交差点らしさの優先度（小さいほど良い）。-1 は対象外 */
function junctionPriority(tags: Record<string, string>): number {
  if (tags.junction === 'intersection' || tags.highway === 'motorway_junction') return 0;
  if (tags.highway === 'traffic_signals' || tags.highway === 'crossing') return 1;
  // 日本のバス停は交差点名と同名のことが多い
  if (tags.highway === 'bus_stop') return 2;
  return -1;
}

/** 曲がり地点周辺の交差点名を Overpass で一括検索し、step.junction に書き込む */
async function attachJunctionNames(steps: NavStep[]): Promise<void> {
  if (!steps.length) return;
  const CHUNK = 40;
  for (let i = 0; i < steps.length; i += CHUNK) {
    const part = steps.slice(i, i + CHUNK);
    const q =
      '[out:json][timeout:25];(' +
      part.map((s) => `nwr["name"](around:${JUNCTION_RADIUS},${s.lat},${s.lng});`).join('') +
      ')out tags center;';
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      const res = await fetch(OVERPASS_URL, {
        method: 'POST',
        body: new URLSearchParams({ data: q }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json = (await res.json()) as { elements?: OverpassElement[] };
      const elements = json.elements ?? [];
      for (const s of part) {
        let bestName = '';
        let bestRank = Number.POSITIVE_INFINITY;
        let bestDist = Number.POSITIVE_INFINITY;
        for (const el of elements) {
          const name = el.tags?.name;
          const lat = el.lat ?? el.center?.lat;
          const lon = el.lon ?? el.center?.lon;
          if (!name || lat === undefined || lon === undefined) continue;
          const rank = junctionPriority(el.tags!);
          if (rank < 0) continue;
          const dist = haversine(s.lng, s.lat, lon, lat);
          if (dist > JUNCTION_RADIUS) continue;
          if (rank < bestRank || (rank === bestRank && dist < bestDist)) {
            bestName = name;
            bestRank = rank;
            bestDist = dist;
          }
        }
        s.junction = bestName;
      }
    } catch {
      // Overpass 失敗時は交差点名なしで案内を続ける
    }
  }
}

interface OsrmStep {
  distance: number;
  duration: number;
  name?: string;
  ref?: string;
  maneuver: { type: string; modifier?: string; location: [number, number] };
  geometry: { coordinates: [number, number][] };
}

interface OsrmLeg {
  distance: number;
  duration: number;
  steps: OsrmStep[];
}

/**
 * 現在位置 → 経由地（順不同ではなく指定順）のルートを、曲がる情報付きで取得する。
 * OSRM 失敗時は直線ルート（depart / arrive のみ）にフォールバックする。
 * @param dwellSecs points と同じ長さの滞在時間（秒）。points[0]（出発地）は通常 0
 * @param profile 移動手段。OSRM の自由流想定を実車種に合わせて補正する
 */
export async function fetchNavRoute(
  points: [number, number][],
  names: string[],
  dwellSecs: number[],
  profile: TravelProfile,
): Promise<NavRoute> {
  const dwellAt = (i: number) => Math.max(0, dwellSecs[i] ?? 0);
  const pointStr = points.map(([lng, lat]) => `${lng},${lat}`).join(';');
  try {
    const res = await fetch(`${OSRM_BASE}/${pointStr}?overview=full&geometries=geojson&steps=true`);
    if (!res.ok) throw new Error(`OSRM ${res.status}`);
    const json = await res.json();
    if (json.code !== 'Ok' || !json.routes?.length) throw new Error(`OSRM error: ${json.code}`);
    const route = json.routes[0];
    const legs: OsrmLeg[] = route.legs;

    const coords: [number, number][] = [];
    const steps: NavStep[] = [];
    const navLegs: NavLeg[] = [];
    // 交差点名を検索する対象（曲がる地点のみ）
    const junctionTargets: NavStep[] = [];
    const JUNCTION_TYPES = new Set([
      'turn',
      'new name',
      'continue',
      'merge',
      'on ramp',
      'off ramp',
      'fork',
      'end of road',
      'roundabout turn',
    ]);
    let run = 0; // 累積距離

    legs.forEach((leg, legIndex) => {
      const legStart = run; // この区間の始点（累積距離）
      leg.steps.forEach((st, stepIndex) => {
        const pts = st.geometry.coordinates;
        if (pts.length === 0) return;
        if (coords.length > 0) {
          // 区間結合点の重複を除く（除いた分の距離は累積済み）
          coords.push(...pts.slice(1));
        } else {
          coords.push(...pts);
        }
        const road = roadLabel(st.ref, st.name);
        steps.push({
          legIndex,
          stepIndex,
          at: run,
          lng: st.maneuver.location[0],
          lat: st.maneuver.location[1],
          stepDistance: st.distance,
          durationS: st.duration,
          phrase: maneuverPhrase(st.maneuver.type, st.maneuver.modifier, road),
          road,
          junction: '',
        });
        // 交差点名は曲がる地点だけ調べる（出発地・到着地は不要）
        if (JUNCTION_TYPES.has(st.maneuver.type)) junctionTargets.push(steps[steps.length - 1]);
        run += st.distance;
      });
      navLegs.push({
        name: names[legIndex + 1] ?? `地点 ${legIndex + 1}`,
        endAt: run,
        durationS: adjustDurationS(leg.distance, leg.duration, profile),
        dwellS: dwellAt(legIndex + 1),
        startAt: legStart,
      });
    });

    await attachJunctionNames(junctionTargets);

    return {
      coords,
      cum: buildCum(coords),
      steps,
      legs: navLegs,
      distanceM: route.distance,
      durationS:
        navLegs.reduce((s, l) => s + l.durationS + l.dwellS, 0) + dwellAt(0),
      fallback: false,
    };
  } catch {
    // オフライン等: 直線ルート（出発・到着のみ）
    const coords = points;
    const cum = buildCum(coords);
    const total = cum[cum.length - 1];
    const steps: NavStep[] = [
      {
        legIndex: 0,
        stepIndex: 0,
        at: 0,
        lng: coords[0][0],
        lat: coords[0][1],
        stepDistance: total,
        durationS: 0,
        phrase: '道なりに進みます',
        road: '',
        junction: '',
      },
      {
        legIndex: coords.length - 2,
        stepIndex: 0,
        at: total,
        lng: coords[coords.length - 1][0],
        lat: coords[coords.length - 1][1],
        stepDistance: 0,
        durationS: 0,
        phrase: '目的地に到着です',
        road: '',
        junction: '',
      },
    ];
    // OSRM 不通なので直線距離を車種別平均速度で走った時間として推定
    const navLegs: NavLeg[] = coords.slice(1).map((_, i) => ({
      name: names[i + 1] ?? `地点 ${i + 1}`,
      endAt: cum[i + 1],
      startAt: cum[i],
      durationS: adjustDurationS(cum[i + 1] - cum[i], 0, profile),
      dwellS: dwellAt(i + 1),
    }));
    const rideS = navLegs.reduce((s, l) => s + l.durationS, 0);
    return {
      coords,
      cum,
      steps,
      legs: navLegs,
      distanceM: total,
      durationS: rideS + navLegs.reduce((s, l) => s + l.dwellS, 0) + dwellAt(0),
      fallback: true,
    };
  }
}

export interface RouteProjection {
  /** ルート開始からの進行距離（m） */
  at: number;
  /** ルートからの垂直方向の逸脱距離（m） */
  offsetM: number;
  /** 最も近いセグメントの開始点インデックス */
  index: number;
  /** 垂線の足（経度・緯度） */
  lng: number;
  lat: number;
}

/** 現在位置をルート上に射影し、進行距離と逸脱距離を求める */
export function projectOnRoute(
  coords: [number, number][],
  cum: number[],
  lng: number,
  lat: number,
): RouteProjection {
  if (coords.length === 0) return { at: 0, offsetM: Infinity, index: 0, lng, lat };
  if (coords.length === 1) return { at: 0, offsetM: haversine(coords[0][0], coords[0][1], lng, lat), index: 0, lng: coords[0][0], lat: coords[0][1] };

  // 短距離なので緯度基準の平面近似で十分
  const kx = Math.cos((lat * Math.PI) / 180) * 111320;
  const ky = 111320;
  let best = { d2: Infinity, i: 0, t: 0 };
  for (let i = 0; i < coords.length - 1; i++) {
    const ax = coords[i][0] * kx;
    const ay = coords[i][1] * ky;
    const bx = coords[i + 1][0] * kx;
    const by = coords[i + 1][1] * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((lng * kx - ax) * dx + (lat * ky - ay) * dy) / len2));
    const px = ax + t * dx - lng * kx;
    const py = ay + t * dy - lat * ky;
    const d2 = px * px + py * py;
    if (d2 < best.d2) best = { d2, i, t };
  }
  const i = best.i;
  const seg = cum[i + 1] - cum[i];
  const footLng = coords[i][0] + (coords[i + 1][0] - coords[i][0]) * best.t;
  const footLat = coords[i][1] + (coords[i + 1][1] - coords[i][1]) * best.t;
  return {
    at: cum[i] + seg * best.t,
    offsetM: Math.sqrt(best.d2),
    index: i,
    lng: footLng,
    lat: footLat,
  };
}

/** 進行位置でルートを分割する（走行済み / 未走行） */
export function splitRouteAt(
  coords: [number, number][],
  cum: number[],
  at: number,
): { traveled: [number, number][]; remaining: [number, number][] } {
  if (coords.length < 2) return { traveled: [], remaining: coords };
  let i = 0;
  while (i < cum.length - 1 && cum[i + 1] < at) i++;
  const seg = cum[i + 1] - cum[i];
  const t = seg > 0 ? (at - cum[i]) / seg : 0;
  const pt: [number, number] = [
    coords[i][0] + (coords[i + 1][0] - coords[i][0]) * t,
    coords[i][1] + (coords[i + 1][1] - coords[i][1]) * t,
  ];
  return {
    traveled: [...coords.slice(0, i + 1), pt],
    remaining: [pt, ...coords.slice(i + 1)],
  };
}

/** ルート上の進行距離 at（m）に対応する座標（シミュレーションの仮想位置用） */
export function pointAtDistance(
  coords: [number, number][],
  cum: number[],
  at: number,
): [number, number] {
  if (coords.length === 0) return [0, 0];
  let i = 0;
  while (i < cum.length - 1 && cum[i + 1] < at) i++;
  if (i >= coords.length - 1) return coords[coords.length - 1];
  const seg = cum[i + 1] - cum[i];
  const t = seg > 0 ? Math.max(0, Math.min(1, (at - cum[i]) / seg)) : 0;
  return [
    coords[i][0] + (coords[i + 1][0] - coords[i][0]) * t,
    coords[i][1] + (coords[i + 1][1] - coords[i][1]) * t,
  ];
}

/** 音声ガイダンスの文言（例: 「300m先、青江西を右方向、県道123号」。soon 指定で「まもなく、…」） */
export function announceText(
  step: NavStep,
  distToStep: number,
  soon = false,
): string {
  const d = soon
    ? 'まもなく'
    : distToStep >= 1000
      ? `${(distToStep / 1000).toFixed(1)}km`
      : `${Math.max(10, Math.round(distToStep / 10) * 10)}m`;
  const road = step.road && step.phrase.includes(step.road) ? '' : step.road;
  const j = step.junction ? `${step.junction}を` : '';
  return `${d}${soon ? '' : '先'}、${j}${step.phrase}${road ? `、${road}` : ''}`;
}

/** 進行位置の直後にある次のマニューバ（無ければ null） */
export function nextStepAfter(route: NavRoute, at: number): NavStep | null {
  for (const s of route.steps) {
    if (s.at > at + 5) return s;
  }
  return null;
}

/**
 * 進行位置から終点までの残り時間（秒）。
 * 走行時間は区間内で距離に比例按分し、まだ到達していない経由地の滞在時間を加える。
 */
export function remainingDurationS(route: NavRoute, at: number): number {
  if (route.distanceM <= 0) return route.durationS;
  const pos = Math.max(0, at);
  let sum = 0;
  for (const leg of route.legs) {
    if (leg.endAt <= pos) continue; // 走行済み（滞在済み）
    const remainInLeg = leg.endAt - Math.max(pos, leg.startAt);
    const legLen = leg.endAt - leg.startAt;
    sum += legLen > 0 ? leg.durationS * (remainInLeg / legLen) : 0;
    sum += leg.dwellS;
  }
  return Math.max(0, sum);
}

export interface GuidanceCue {
  /** 1 回だけ発話するためのキー */
  key: string;
  text: string;
}

// 接近段階（遠い順）。各段階で 1 回だけ案内する。soon は距離を言わず「まもなく」と読む。
const CUE_TIERS: { d: number; label: string; soon?: boolean }[] = [
  { d: 700, label: 'far' },
  { d: 300, label: 'mid' },
  { d: 100, label: 'near' },
  { d: 20, label: 'crossing', soon: true }, // 交差点直前
];

/** 進行位置に応じていま読み上げるべき案内を返す（到着案内は含まない） */
export function guidanceCue(step: NavStep, distToStep: number): GuidanceCue | null {
  if (distToStep <= 0) return null;
  // 進入した段階のうち最も近い（d が最小）ものを選ぶ。
  // 遠い順に走査すると 700m 以内では常に far に当たり、以降の段階が二度と発火しない。
  for (let i = CUE_TIERS.length - 1; i >= 0; i--) {
    const t = CUE_TIERS[i];
    if (distToStep <= t.d) {
      return {
        key: `${step.legIndex}-${step.stepIndex}-${t.label}`,
        text: announceText(step, distToStep, t.soon),
      };
    }
  }
  return null;
}

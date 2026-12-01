import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MapView, { type MapViewHandle, type NavOverlay, type UserLocation } from './MapView';
import {
  computeRoute,
  formatDistance,
  formatDuration,
  totalDurationS,
} from './routing';
import {
  announceText,
  fetchNavRoute,
  guidanceCue,
  haversine,
  nextStepAfter,
  pointAtDistance,
  projectOnRoute,
  splitRouteAt,
  type NavRoute,
} from './navigation';
import NavigationPanel, { NavSummaryStrip, type NavPanelData } from './NavigationPanel';
import { speak, stopSpeaking } from './voice';
import { useScreenWakeLock } from './wakeLock';
import { deleteRoute, listRoutes, saveRoute } from './db';
import { exportGPX, exportKML } from './export';
import { optimizeWaypointOrder } from './optimize';
import { searchPlaces, type PoiResult } from './search';
import {
  buildShareUrl,
  currentUrlWithoutHash,
  decodeShareHash,
  SHARE_URL_WARN_LENGTH,
} from './share';
import {
  IconAlert,
  IconChevronDown,
  IconChevronUp,
  IconClock,
  IconCrosshair,
  IconFolder,
  IconGlobe,
  IconInfo,
  IconList,
  IconMapPin,
  IconNavigation,
  IconPencil,
  IconPlus,
  IconRoute,
  IconSave,
  IconSearch,
  IconShare,
  IconShuffle,
  IconTrack,
  IconTrash,
  IconWifiOff,
  IconX,
  IconZap,
} from './icons';
import {
  CATEGORY_LABEL,
  newId,
  PROFILE_LABEL,
  type Category,
  type TouringRoute,
  type TravelProfile,
  type Waypoint,
} from './types';

const CATEGORIES = Object.keys(CATEGORY_LABEL) as Category[];
const PROFILES = Object.keys(PROFILE_LABEL) as TravelProfile[];
const PROFILE_STORAGE_KEY = 'touringpin.profile';
const KEEP_AWAKE_STORAGE_KEY = 'touringpin.keepAwake';

export default function App() {
  const [routeId, setRouteId] = useState<string>(() => newId());
  const [title, setTitle] = useState('無題のルート');
  const [date, setDate] = useState('');
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [geometry, setGeometry] = useState<[number, number][] | null>(null);
  const [legs, setLegs] = useState<{ distanceM: number; durationS: number }[]>([]);
  const [fallback, setFallback] = useState(false);
  const [computing, setComputing] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [optimizeMsg, setOptimizeMsg] = useState<string | null>(null);
  const [saved, setSaved] = useState<TouringRoute[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [query, setQuery] = useState('');
  const [poiResults, setPoiResults] = useState<PoiResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [userLoc, setUserLoc] = useState<UserLocation | null>(null);
  const [geoTracking, setGeoTracking] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const [shared, setShared] = useState(false); // 共有リンクから読み込んだルート
  // 移動手段（所要時間計算に使う。OSRM は自動車・渋滞なしで返すため補正する）
  const [profile, setProfile] = useState<TravelProfile>(
    () => (localStorage.getItem(PROFILE_STORAGE_KEY) as TravelProfile) ?? 'moped',
  );
  // モバイル（上下分割レイアウト）でサイドバーパネルを開くかどうか
  const [panelOpen, setPanelOpen] = useState(false);
  // --- ナビゲーション ---
  const [navRoute, setNavRoute] = useState<NavRoute | null>(null);
  const [navProgressAt, setNavProgressAt] = useState<number | null>(null);
  const [navOffsetM, setNavOffsetM] = useState<number | null>(null);
  const [navArrived, setNavArrived] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  const [following, setFollowing] = useState(false);
  const [navStarting, setNavStarting] = useState(false);
  const [navError, setNavError] = useState<string | null>(null);
  const [navOverlay, setNavOverlay] = useState<NavOverlay | null>(null);
  const [navSpeedKmh, setNavSpeedKmh] = useState<number | null>(null);
  // シミュレーション: 位置情報の代わりに仮想位置をルート上を走らせる
  const [simActive, setSimActive] = useState(false);
  const [simSpeedKmh, setSimSpeedKmh] = useState(60);
  // 案内中に Screen Wake Lock API で画面スリープを抑止する（ユーザーが切替可能）
  const [keepAwake, setKeepAwake] = useState(
    () => localStorage.getItem(KEEP_AWAKE_STORAGE_KEY) !== 'off',
  );
  const mapHandle = useRef<MapViewHandle>(null);
  const abortRef = useRef<AbortController | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const navWatchIdRef = useRef<number | null>(null);
  const flewToUserRef = useRef(false);
  const shareConsumedRef = useRef(false);
  const spokenCuesRef = useRef<Set<string>>(new Set());
  const navRouteRef = useRef<NavRoute | null>(null);
  const navPointsRef = useRef<[number, number][]>([]);
  const voiceOnRef = useRef(voiceOn);
  const lastPosRef = useRef<{ lng: number; lat: number; t: number } | null>(null);
  const simTimerRef = useRef<number | null>(null);
  const simAtRef = useRef(0);
  const simSpeedRef = useRef(60 / 3.6); // m/s

  // 位置情報のコールバック（非同期）から最新の値を参照できるようにする
  useEffect(() => {
    navRouteRef.current = navRoute;
    voiceOnRef.current = voiceOn;
  }, [navRoute, voiceOn]);

  // 案内中（実ナビ・シミュレーション共通、到着後は除く）だけ画面スリープを抑止する
  const wakeLockStatus = useScreenWakeLock(keepAwake && !!navRoute && !navArrived);

  useEffect(() => {
    localStorage.setItem(KEEP_AWAKE_STORAGE_KEY, keepAwake ? 'on' : 'off');
  }, [keepAwake]);

  useEffect(() => {
    listRoutes().then(setSaved);
  }, []);

  useEffect(() => {
    localStorage.setItem(PROFILE_STORAGE_KEY, profile);
  }, [profile]);

  // 共有リンクの生成とクリップボードコピー
  const shareRoute = useCallback(async () => {
    setShareMsg(null);
    const url = buildShareUrl(title, date, waypoints);
    setShareUrl(url);
    try {
      await navigator.clipboard.writeText(url);
      setShareMsg(
        url.length > SHARE_URL_WARN_LENGTH
          ? 'リンクをコピーしました（URL が長めです）'
          : 'リンクをクリップボードにコピーしました',
      );
    } catch {
      setShareMsg('自動コピーに失敗しました。下の URL をコピーしてください');
    }
  }, [title, date, waypoints]);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  // 現在位置の計測を停止する
  const stopTracking = useCallback(() => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setGeoTracking(false);
  }, []);

  const startTracking = useCallback(() => {
    if (!('geolocation' in navigator)) {
      setGeoError('このブラウザは現在位置の取得に対応していません');
      return;
    }
    setGeoError(null);
    setGeoTracking(true);
    flewToUserRef.current = false;
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const { longitude, latitude, accuracy } = pos.coords;
        setUserLoc({ lng: longitude, lat: latitude, accuracy });
        // 初回取得時のみ地図を移動する
        if (!flewToUserRef.current) {
          flewToUserRef.current = true;
          mapHandle.current?.flyTo(longitude, latitude, 13);
        }
      },
      (err) => {
        setGeoTracking(false);
        if (watchIdRef.current !== null) {
          navigator.geolocation.clearWatch(watchIdRef.current);
          watchIdRef.current = null;
        }
        setGeoError(
          err.code === err.PERMISSION_DENIED
            ? '位置情報の利用が許可されませんでした（ブラウザの設定で許可してください）'
            : err.code === err.POSITION_UNAVAILABLE
              ? '現在位置を取得できませんでした'
              : '位置情報の取得がタイムアウトしました',
        );
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
  }, []);

  const toggleTracking = useCallback(() => {
    if (geoTracking) stopTracking();
    else startTracking();
  }, [geoTracking, startTracking, stopTracking]);

  // ページ離脱時に計測を停止する
  useEffect(() => stopTracking, [stopTracking]);

  // --- ナビゲーション -------------------------------------------------------

  const stopNav = useCallback(() => {
    if (navWatchIdRef.current !== null) {
      navigator.geolocation.clearWatch(navWatchIdRef.current);
      navWatchIdRef.current = null;
    }
    if (simTimerRef.current !== null) {
      window.clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    setSimActive(false);
    stopSpeaking();
    mapHandle.current?.setFollow(false);
    setNavRoute(null);
    setNavProgressAt(null);
    setNavOffsetM(null);
    setNavArrived(false);
    setNavOverlay(null);
    setNavSpeedKmh(null);
    setFollowing(false);
    spokenCuesRef.current.clear();
    lastPosRef.current = null;
  }, []);

  // 位置 1 件をルート上に射影し、進行状況と音声案内を更新する（実測・シミュレーション共通）
  const handleNavFix = useCallback((longitude: number, latitude: number, accuracy: number) => {
    const route = navRouteRef.current;
    setUserLoc({ lng: longitude, lat: latitude, accuracy });

    if (!route) return;
    const p = projectOnRoute(route.coords, route.cum, longitude, latitude);
    setNavProgressAt(p.at);
    setNavOffsetM(p.offsetM);

    // 速度（自前計算。Geolocation の speed は信用できない環境がある）
    const now = Date.now();
    const prev = lastPosRef.current;
    if (prev) {
      const dt = (now - prev.t) / 1000;
      if (dt > 0.5) {
        const kmh = (haversine(prev.lng, prev.lat, longitude, latitude) / 1000 / dt) * 3600;
        setNavSpeedKmh(kmh);
        lastPosRef.current = { lng: longitude, lat: latitude, t: now };
      }
    } else {
      lastPosRef.current = { lng: longitude, lat: latitude, t: now };
    }

    // 走行済み / 未走行の描画
    const { traveled, remaining } = splitRouteAt(route.coords, route.cum, p.at);
    // 進行方向はルート上の前後点から求める
    const fp = splitRouteAt(route.coords, route.cum, Math.min(route.distanceM, p.at + 30))
      .remaining[0];
    let heading: number | null = null;
    if (fp) {
      const dLng = fp[0] - p.lng;
      const dLat = fp[1] - p.lat;
      heading = (Math.atan2(dLng, dLat) * 180) / Math.PI;
      if (heading < 0) heading += 360;
    }
    setNavOverlay({ traveled, remaining, heading });

    const next = nextStepAfter(route, p.at);
    const arrived = p.at >= route.distanceM - 25;
    setNavArrived(arrived);

    if (arrived) {
      if (!spokenCuesRef.current.has('arrive')) {
        spokenCuesRef.current.add('arrive');
        if (voiceOnRef.current) speak('目的地に到着しました。ナビゲーションを終了します');
        // 到着したら位置計測は止める（パネルは結果表示のため残す）
        if (navWatchIdRef.current !== null) {
          navigator.geolocation.clearWatch(navWatchIdRef.current);
          navWatchIdRef.current = null;
        }
        if (simTimerRef.current !== null) {
          window.clearInterval(simTimerRef.current);
          simTimerRef.current = null;
          setSimActive(false);
        }
        mapHandle.current?.setFollow(false);
      }
      return;
    }
    if (!next) return;
    const cue = guidanceCue(next, next.at - p.at);
    if (!cue || spokenCuesRef.current.has(cue.key)) return;
    spokenCuesRef.current.add(cue.key);
    if (voiceOnRef.current) speak(cue.text);
  }, []);

  const startNavWatch = useCallback(() => {
    if (navWatchIdRef.current !== null) {
      navigator.geolocation.clearWatch(navWatchIdRef.current);
      navWatchIdRef.current = null;
    }
    navWatchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => handleNavFix(pos.coords.longitude, pos.coords.latitude, pos.coords.accuracy),
      (err) => {
        setNavError(
          err.code === err.PERMISSION_DENIED
            ? '位置情報の利用が許可されませんでした（ブラウザの設定で許可してください）'
            : err.code === err.POSITION_UNAVAILABLE
              ? '現在位置を取得できませんでした'
              : '位置情報の取得がタイムアウトしました',
        );
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 2000 },
    );
  }, [handleNavFix]);

  // ナビ案内開始時は地図の自動追従をデフォルト ON にする
  const enableNavFollow = useCallback(() => {
    setFollowing(true);
    mapHandle.current?.setFollow(true);
  }, []);

  const stopSim = useCallback(() => {
    if (simTimerRef.current !== null) {
      window.clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    setSimActive(false);
  }, []);

  // シミュレーション: 経由地順のルートを仮想走行し、音声案内・到着判定を確認する
  const startSimNav = useCallback(async () => {
    if (waypoints.length < 2) {
      setNavError('ナビには 2 つ以上の経由地が必要です');
      return;
    }
    setNavError(null);
    setNavStarting(true);
    try {
      // 実ナビの計測が残っていれば止める
      if (navWatchIdRef.current !== null) {
        navigator.geolocation.clearWatch(navWatchIdRef.current);
        navWatchIdRef.current = null;
      }
      const points = waypoints.map((w) => [w.lng, w.lat] as [number, number]);
      const names = waypoints.map((w) => w.name);
      const route = await fetchNavRoute(
        points,
        names,
        waypoints.map((w) => (w.dwellMin ?? 0) * 60),
        profile,
      );
      navPointsRef.current = points;
      spokenCuesRef.current.clear();
      lastPosRef.current = null;
      setNavRoute(route);
      setNavArrived(false);
      setNavOffsetM(0);
      setSimActive(true);

      // 仮想位置を 1 秒ごとに simSpeedKmh で進める
      simAtRef.current = 0;
      simSpeedRef.current = simSpeedKmh / 3.6;
      const tick = () => {
        const r = navRouteRef.current;
        if (!r) return;
        simAtRef.current = Math.min(r.distanceM, simAtRef.current + simSpeedRef.current);
        const pt = pointAtDistance(r.coords, r.cum, simAtRef.current);
        handleNavFix(pt[0], pt[1], 5);
      };
      simTimerRef.current = window.setInterval(tick, 1000);
      tick();
      enableNavFollow();
      mapHandle.current?.flyTo(points[0][0], points[0][1], 12);
      if (voiceOnRef.current) speak('シミュレーションを開始します');
    } finally {
      setNavStarting(false);
    }
  }, [waypoints, simSpeedKmh, profile, handleNavFix, enableNavFollow]);

  // ルート編集時の経由地順で、現在位置からナビを開始する
  const startNav = useCallback(async () => {
    if (waypoints.length < 2) {
      setNavError('ナビには 2 つ以上の経由地が必要です');
      return;
    }
    if (!('geolocation' in navigator)) {
      setNavError('このブラウザは現在位置の取得に対応していません');
      return;
    }
    stopSim(); // 実ナビとシミュレーションは同時に行わない
    setNavError(null);
    setNavStarting(true);
    try {
      // 現在位置を起点にする（未取得なら出発地から）
      let origin: [number, number] | null = null;
      try {
        const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 5000,
          });
        });
        origin = [pos.coords.longitude, pos.coords.latitude];
        setUserLoc({ lng: origin[0], lat: origin[1], accuracy: pos.coords.accuracy });
      } catch {
        origin = null; // 位置が取れなければ出発地基準で案内のみ
      }
      const points: [number, number][] = origin
        ? [origin, ...waypoints.map((w) => [w.lng, w.lat] as [number, number])]
        : waypoints.map((w) => [w.lng, w.lat] as [number, number]);
      const names = origin
        ? ['現在地', ...waypoints.map((w) => w.name)]
        : waypoints.map((w) => w.name);
      // points[0] は現在地（滞在なし）なので、滞在時間は経由地分だけ後ろにずらす
      const dwellSecs = origin
        ? [0, ...waypoints.map((w) => (w.dwellMin ?? 0) * 60)]
        : waypoints.map((w) => (w.dwellMin ?? 0) * 60);

      const route = await fetchNavRoute(points, names, dwellSecs, profile);
      navPointsRef.current = points;
      spokenCuesRef.current.clear();
      lastPosRef.current = null;
      setNavRoute(route);
      setNavArrived(false);
      setNavProgressAt(null);
      setNavOffsetM(null);
      startNavWatch();
      enableNavFollow();
      mapHandle.current?.flyTo(points[0][0], points[0][1], 14);
      if (voiceOnRef.current) speak('ナビゲーションを開始します');
    } finally {
      setNavStarting(false);
    }
  }, [waypoints, startNavWatch, stopSim, profile, enableNavFollow]);

  // 逸脱時: 現在位置から残りの経由地へルートを組み直す
  const rerouteNav = useCallback(async () => {
    const route = navRouteRef.current;
    const at = navProgressAt;
    const pos = userLoc;
    if (!route || at === null || !pos) return;
    // legs[i] は navPoints[i+1] への区間。未到達の経由地だけ残す
    const targets = route.legs
      .map((l, i) => ({ leg: l, pt: navPointsRef.current[i + 1] }))
      .filter((x) => x.leg.endAt > at + 25 && x.pt);
    if (targets.length === 0) return;
    const route2 = await fetchNavRoute(
      [[pos.lng, pos.lat], ...targets.map((x) => x.pt as [number, number])],
      ['現在地', ...targets.map((x) => x.leg.name)],
      [0, ...targets.map((x) => x.leg.dwellS)],
      profile,
    );
    navPointsRef.current = [[pos.lng, pos.lat], ...targets.map((x) => x.pt as [number, number])];
    spokenCuesRef.current.clear();
    setNavRoute(route2);
    setNavProgressAt(0);
    setNavOffsetM(0);
    setNavArrived(false);
    if (voiceOnRef.current) speak('現在位置からルートを組み直しました');
  }, [navProgressAt, userLoc, profile]);

  const toggleNavFollow = useCallback(() => {
    setFollowing((f) => {
      const next = !f;
      mapHandle.current?.setFollow(next);
      return next;
    });
  }, []);

  const toggleVoice = useCallback(() => {
    setVoiceOn((v) => {
      const next = !v;
      if (!next) stopSpeaking();
      if (next && voiceOnRef.current !== next) speak('音声ガイダンスをオンにしました');
      return next;
    });
  }, []);

  const toggleKeepAwake = useCallback(() => {
    setKeepAwake((k) => !k);
  }, []);

  // ナビ終了・アンマウント時に位置計測と音声を止める
  useEffect(() => {
    return () => {
      if (navWatchIdRef.current !== null) {
        navigator.geolocation.clearWatch(navWatchIdRef.current);
        navWatchIdRef.current = null;
      }
      if (simTimerRef.current !== null) {
        window.clearInterval(simTimerRef.current);
        simTimerRef.current = null;
      }
      stopSpeaking();
    };
  }, []);

  const navPanelData: NavPanelData | null = navRoute
    ? (() => {
        const next = navProgressAt !== null ? nextStepAfter(navRoute, navProgressAt) : null;
        const leg =
          navProgressAt !== null ? navRoute.legs.find((l) => l.endAt > navProgressAt + 25) : null;
        return {
          route: navRoute,
          progressAt: navProgressAt,
          offsetM: navOffsetM,
          position: userLoc,
          nextStep: next
            ? {
                text:
                  navProgressAt !== null && next.at - navProgressAt > 0
                    ? announceText(next, next.at - navProgressAt)
                    : next.phrase,
                road: next.road,
              }
            : null,
          nextLeg: leg ? { name: leg.name, distToLeg: leg.endAt - (navProgressAt ?? 0) } : null,
          arrived: navArrived,
          voiceOn,
          geoError: navError,
          speedKmh: navSpeedKmh,
          keepAwake,
          wakeLockStatus,
        };
      })()
    : null;

  const totals = useMemo(() => {
    const d = legs.reduce((s, l) => s + l.distanceM, 0);
    return { distanceM: d, durationS: totalDurationS(legs, waypoints, profile) };
  }, [legs, waypoints, profile]);

  const recompute = useCallback(async (wps: Waypoint[]) => {
    if (wps.length < 2) {
      setGeometry(wps.map((w) => [w.lng, w.lat]));
      setLegs([]);
      setFallback(false);
      return;
    }
    setComputing(true);
    try {
      const r = await computeRoute(wps);
      setGeometry(r.geometry.coordinates);
      setLegs(r.legs);
      setFallback(r.fallback);
    } finally {
      setComputing(false);
    }
  }, []);

  // URL フラグメント（#r=...）から共有ルートを読み込む
  const importShare = useCallback(
    (hash: string) => {
      const d = decodeShareHash(hash);
      if (!d) return;
      if (!d.ok) {
        setShareMsg(d.error);
        return;
      }
      setRouteId(newId()); // 受け取り側では別ルートとして扱う（既存ルートを上書きしない）
      setTitle(d.route.title);
      setDate(d.route.date ?? '');
      setWaypoints(d.route.waypoints);
      setShared(true);
      void recompute(d.route.waypoints);
      const pts = d.route.waypoints;
      if (pts.length > 0) {
        const lng = pts.reduce((s, w) => s + w.lng, 0) / pts.length;
        const lat = pts.reduce((s, w) => s + w.lat, 0) / pts.length;
        mapHandle.current?.flyTo(lng, lat, pts.length > 1 ? 8 : 12);
      }
    },
    [recompute],
  );

  useEffect(() => {
    if (shareConsumedRef.current) return;
    shareConsumedRef.current = true;
    if (!window.location.hash.startsWith('#r=')) return;
    importShare(window.location.hash);
    // 読み込み後はフラグメントを消して、再読み込みで重複適用しないようにする
    history.replaceState(null, '', currentUrlWithoutHash());
  }, [importShare]);

  const addWaypoint = useCallback(
    (lng: number, lat: number) => {
      const w: Waypoint = {
        id: newId(),
        lng,
        lat,
        name: `地点 ${waypoints.length + 1}`,
        category: 'other',
      };
      const next = [...waypoints, w];
      setWaypoints(next);
      void recompute(next);
    },
    [waypoints, recompute],
  );

  const removeWaypoint = useCallback(
    (id: string) => {
      const next = waypoints.filter((w) => w.id !== id);
      setWaypoints(next);
      void recompute(next);
    },
    [waypoints, recompute],
  );

  const moveWaypoint = useCallback(
    (index: number, dir: -1 | 1) => {
      const next = [...waypoints];
      const j = index + dir;
      if (j < 0 || j >= next.length) return;
      [next[index], next[j]] = [next[j], next[index]];
      setWaypoints(next);
      void recompute(next);
    },
    [waypoints, recompute],
  );

  const updateWaypoint = useCallback(
    (id: string, patch: Partial<Waypoint>) => {
      const next = waypoints.map((w) => (w.id === id ? { ...w, ...patch } : w));
      setWaypoints(next);
    },
    [waypoints],
  );

  const changeCategory = useCallback(
    (id: string, category: Category) => {
      const next = waypoints.map((w) => (w.id === id ? { ...w, category } : w));
      setWaypoints(next);
    },
    [waypoints],
  );

  const dragWaypoint = useCallback(
    (id: string, lng: number, lat: number) => {
      const next = waypoints.map((w) => (w.id === id ? { ...w, lng, lat } : w));
      setWaypoints(next);
      void recompute(next);
    },
    [waypoints, recompute],
  );

  const addPoi = useCallback(
    (poi: PoiResult) => {
      const w: Waypoint = {
        id: newId(),
        lng: poi.lng,
        lat: poi.lat,
        name: poi.name,
        category: poi.category,
        memo: poi.address || undefined,
      };
      const next = [...waypoints, w];
      setWaypoints(next);
      mapHandle.current?.flyTo(poi.lng, poi.lat);
      void recompute(next);
    },
    [waypoints, recompute],
  );

  // 現在位置をピンとして追加する
  const addUserPin = useCallback(() => {
    if (!userLoc) return;
    const w: Waypoint = {
      id: newId(),
      lng: userLoc.lng,
      lat: userLoc.lat,
      name: '現在地',
      category: 'other',
    };
    const next = [...waypoints, w];
    setWaypoints(next);
    void recompute(next);
  }, [userLoc, waypoints, recompute]);

  const runSearch = useCallback(async () => {
    const q = query.trim();
    if (!q) {
      setPoiResults([]);
      setSearchError(null);
      return;
    }
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setSearching(true);
    setSearchError(null);
    try {
      const bounds = mapHandle.current?.getBounds();
      const results = await searchPlaces(q, bounds, ac.signal);
      if (!ac.signal.aborted) {
        setPoiResults(results);
        if (results.length === 0) setSearchError('該当する場所が見つかりませんでした');
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setSearchError('検索に失敗しました。時間をおいて再試行してください');
    } finally {
      if (abortRef.current === ac) setSearching(false);
    }
  }, [query]);

  const optimizeOrder = useCallback(async () => {
    if (waypoints.length < 3) return;
    setOptimizing(true);
    setOptimizeMsg(null);
    try {
      const before = totals.distanceM;
      const beforeS = totals.durationS;
      const next = await optimizeWaypointOrder(waypoints);
      const r = await computeRoute(next);
      setWaypoints(next);
      setGeometry(r.geometry.coordinates);
      setLegs(r.legs);
      setFallback(r.fallback);
      const after = r.legs.reduce((s, l) => s + l.distanceM, 0);
      const afterS = totalDurationS(r.legs, next, profile);
      if (before > 0 && after < before - 1) {
        setOptimizeMsg(
          `${formatDistance(before)} → ${formatDistance(after)} ・ ${formatDuration(beforeS)} → ${formatDuration(afterS)}`
        );
      } else {
        setOptimizeMsg('これ以上短縮できません');
      }
    } finally {
      setOptimizing(false);
    }
  }, [waypoints, totals.distanceM, totals.durationS, profile]);

  const save = useCallback(async () => {
    const now = Date.now();
    const rec: TouringRoute = {
      id: routeId,
      title: title.trim() || '無題のルート',
      date: date || undefined,
      waypoints,
      geometry: geometry ? { type: 'LineString', coordinates: geometry } : undefined,
      distanceM: totals.distanceM,
      durationS: totals.durationS,
      createdAt: saved.find((r) => r.id === routeId)?.createdAt ?? now,
      updatedAt: now,
    };
    await saveRoute(rec);
    setSaved(await listRoutes());
  }, [routeId, title, date, waypoints, geometry, totals, saved]);

  const load = useCallback(
    async (rec: TouringRoute) => {
      setRouteId(rec.id);
      setTitle(rec.title);
      setDate(rec.date ?? '');
      setWaypoints(rec.waypoints);
      setGeometry(rec.geometry?.coordinates ?? null);
      setLegs([]);
      setFallback(false);
      setShared(false);
      setShareUrl(null);
      setShareMsg(null);
      if (rec.waypoints.length >= 2) await recompute(rec.waypoints);
    },
    [recompute],
  );

  const newRoute = useCallback(() => {
    setRouteId(newId());
    setTitle('無題のルート');
    setDate('');
    setWaypoints([]);
    setGeometry(null);
    setLegs([]);
    setFallback(false);
    setShared(false);
    setShareUrl(null);
    setShareMsg(null);
  }, []);

  const removeSaved = useCallback(async (id: string) => {
    await deleteRoute(id);
    setSaved(await listRoutes());
  }, []);

  return (
    <div className={`app${panelOpen ? ' panel-open' : ''}`}>
      <aside className="sidebar">
        <header className="side-head">
          <button
            className="panel-handle"
            onClick={() => setPanelOpen((o) => !o)}
            title={panelOpen ? '地図を大きく表示' : 'ルート編集パネルを開く'}
          >
            {panelOpen ? <IconChevronDown size={14} /> : <IconChevronUp size={14} />}
            {panelOpen ? '地図を表示' : 'ルート編集パネル'}
          </button>
          <h1>
            <IconRoute size={19} /> TouringPin
          </h1>
          <div className="stats">
            <span className="stat" title="ピン数">
              <IconMapPin size={12} />
              {waypoints.length} 箇所
            </span>
            <span className="stat" title="総距離">
              <IconTrack size={12} />
              {totals.distanceM > 0 ? formatDistance(totals.distanceM) : '-'}
            </span>
            <span className="stat" title="総所要時間">
              <IconClock size={12} />
              {formatDuration(totals.durationS)}
            </span>
            {optimizeMsg && (
              <span className="stat" title="直前の順路最適化による距離・所要時間の変化">
                <IconShuffle size={12} />
                {optimizeMsg}
              </span>
            )}
          </div>

          {/* パネルを畳んでいてもナビ内容を把握できる帯（モバイルでのみ表示） */}
          {navPanelData && <NavSummaryStrip data={navPanelData} onOpen={() => setPanelOpen(true)} />}
        </header>

        {navPanelData && (
          <NavigationPanel
            data={navPanelData}
            onStop={stopNav}
            onToggleVoice={toggleVoice}
            onReroute={() => void rerouteNav()}
            onToggleFollow={toggleNavFollow}
            onToggleKeepAwake={toggleKeepAwake}
            following={following}
          />
        )}

        {shared && (
          <p className="note info">
            <IconInfo size={14} />
            共有リンクからルートを読み込みました。「保存」でマイルートに追加できます。
          </p>
        )}

        <section>
          <h2>
            <IconRoute size={14} />
            ルート
          </h2>
          <input
            className="title-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="ルート名"
          />
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <div className="row">
            <button className="primary" onClick={save} disabled={waypoints.length === 0}>
              <IconSave size={13} />
              保存
            </button>
            <button onClick={newRoute}>
              <IconPlus size={13} />
              新規
            </button>
          </div>
        </section>

        <section>
          <h2>
            <IconZap size={14} />
            ツール
          </h2>
          <div className="tool-grid">
            <button
              onClick={optimizeOrder}
              disabled={waypoints.length < 3 || optimizing || computing}
              title="出発地を固定し、2番目以降の順番を組み替えて総距離を短縮します"
            >
              <IconShuffle size={16} />
              <span>{optimizing ? '最適化中…' : '順路最適化'}</span>
            </button>
            <button
              onClick={() => exportGPX(title, waypoints, geometry)}
              disabled={waypoints.length === 0}
              title="ウェイポイントとトラックを GPX でダウンロード"
            >
              <IconTrack size={16} />
              <span>GPX 出力</span>
            </button>
            <button
              onClick={() => exportKML(title, waypoints, geometry)}
              disabled={waypoints.length === 0}
              title="ルートと経由地を KML でダウンロード（Google アース等）"
            >
              <IconGlobe size={16} />
              <span>KML 出力</span>
            </button>
            <button
              onClick={shareRoute}
              disabled={waypoints.length === 0}
              title="ルート情報を URL に埋め込んで共有します（サーバ不要）"
            >
              <IconShare size={16} />
              <span>共有リンク</span>
            </button>
            <button
              onClick={toggleTracking}
              className={geoTracking ? 'primary' : undefined}
              title="ブラウザの位置情報を使って現在位置を地図に表示します"
            >
              <IconCrosshair size={16} />
              <span>{geoTracking ? '位置情報: ON' : '現在位置'}</span>
            </button>
            <button onClick={addUserPin} disabled={!userLoc} title="現在位置をピンとして追加">
              <IconMapPin size={16} />
              <span>現在地をピンに</span>
            </button>
            <button
              onClick={() => (navRoute ? stopNav() : void startNav())}
              className={navRoute ? 'primary' : undefined}
              disabled={waypoints.length < 2 || navStarting}
              title="現在位置を追跡しながら、音声つきでルート案内します"
            >
              <IconNavigation size={16} />
              <span>
                {navStarting ? 'ナビ準備中…' : navRoute ? 'ナビ終了' : '音声ナビ開始'}
              </span>
            </button>
            <button
              onClick={() => (simActive ? stopSim() : void startSimNav())}
              className={simActive ? 'primary' : undefined}
              disabled={waypoints.length < 2 || navStarting}
              title="位置情報を使わず、経由地順に仮想走行して音声案内を確認します"
            >
              <IconZap size={16} />
              <span>{simActive ? 'シミュ停止' : 'シミュレーション'}</span>
            </button>
            {simActive && (
              <label className="sim-speed">
                速度
                <select
                  value={simSpeedKmh}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setSimSpeedKmh(v);
                    simSpeedRef.current = v / 3.6;
                  }}
                >
                  <option value={20}>20 km/h</option>
                  <option value={40}>40 km/h</option>
                  <option value={60}>60 km/h</option>
                  <option value={120}>120 km/h</option>
                  <option value={300}>300 km/h</option>
                </select>
              </label>
            )}
          </div>
          <label className="profile-select">
            移動手段
            <select
              value={profile}
              title="OSRM は自動車・渋滞なしの想定で所要時間を返します。車種を選ぶと平均速度上限で補正し、経由地の滞在時間加算も反映します"
              onChange={(e) => setProfile(e.target.value as TravelProfile)}
            >
              {PROFILES.map((p) => (
                <option key={p} value={p}>
                  {PROFILE_LABEL[p]}
                </option>
              ))}
            </select>
          </label>
          <p className="muted">
            所要時間 = 走行時間（車種別の平均速度上限で補正）＋ 経由地の滞在時間。OSRM
            は渋滞を考慮しないため、実際の所要時間はこれより長くなることがあります。
          </p>
          {shareUrl && (
            <input
              className="share-url"
              value={shareUrl}
              readOnly
              onFocus={(e) => e.target.select()}
              title="この URL を開くとルートが読み込まれます"
            />
          )}
          {shareMsg && (
            <p className={shareMsg.startsWith('自動コピー') ? 'warn' : 'note info'}>
              <IconInfo size={13} />
              {shareMsg}
            </p>
          )}
          {geoError && (
            <p className="warn">
              <IconAlert size={13} />
              {geoError}
            </p>
          )}
          {userLoc && (
            <div className="loc-line">
              <span className="muted">
                <IconCrosshair size={12} />
                {userLoc.lat.toFixed(5)}, {userLoc.lng.toFixed(5)}（精度 ±
                {Math.round(userLoc.accuracy)} m）
              </span>
              <button
                className="icon-btn"
                onClick={() => mapHandle.current?.flyTo(userLoc.lng, userLoc.lat, 14)}
                title="現在位置へ地図を移動"
              >
                <IconCrosshair size={13} />
              </button>
            </div>
          )}
          <div className="status">
            {computing && <span className="muted">ルート計算中…</span>}
            {!online && (
              <span className="warn">
                <IconWifiOff size={12} />
                オフライン（キャッシュ済み地図のみ表示）
              </span>
            )}
            {fallback && (
              <span className="warn">
                <IconAlert size={12} />
                経路取得失敗（直線表示）
              </span>
            )}
          </div>
        </section>

        <section>
          <h2>
            <IconSearch size={14} />
            場所・POI 検索
          </h2>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch();
            }}
          >
            <input
              className="search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="例: 道後温泉, 舞子浜, セブンイレブン"
            />
            <button className="primary" type="submit" disabled={searching || !query.trim()}>
              {searching ? <IconSearch size={13} className="spin" /> : <IconSearch size={13} />}
              検索
            </button>
          </form>
          {searchError && (
            <p className="warn">
              <IconAlert size={13} />
              {searchError}
            </p>
          )}
          {poiResults.length > 0 && (
            <ul className="poi-list">
              {poiResults.map((p) => (
                <li key={p.placeId}>
                  <button
                    className="poi-open"
                    title={`${p.address}\nクリックでピンとして追加`}
                    onClick={() => addPoi(p)}
                  >
                    <strong>{p.name}</strong>
                    <span className="muted">{p.address}</span>
                  </button>
                  <button
                    className="icon-btn"
                    title="この場所へ地図を移動"
                    onClick={() => mapHandle.current?.flyTo(p.lng, p.lat)}
                  >
                    <IconCrosshair size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="muted">検索結果をクリックするとピンとして追加されます。</p>
        </section>

        <section>
          <h2>
            <IconList size={14} />
            経由地 <span className="count">（地図クリックで追加）</span>
          </h2>
          <ol className="waypoint-list">
            {waypoints.map((w, i) => (
              <li key={w.id}>
                <span className="order">{i + 1}</span>
                {editingId === w.id ? (
                  <input
                    autoFocus
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    onBlur={() => {
                      updateWaypoint(w.id, { name: editName || w.name });
                      setEditingId(null);
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                  />
                ) : (
                  <span
                    className="wp-name"
                    onDoubleClick={() => {
                      setEditingId(w.id);
                      setEditName(w.name);
                    }}
                  >
                    {w.name}
                  </span>
                )}
                <button
                  className="icon-btn"
                  title="名称を編集"
                  onClick={() => {
                    setEditingId(w.id);
                    setEditName(w.name);
                  }}
                >
                  <IconPencil size={13} />
                </button>
                <select
                  value={w.category}
                  onChange={(e) => changeCategory(w.id, e.target.value as Category)}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABEL[c]}
                    </option>
                  ))}
                </select>
                <label className="dwell" title="この地点での滞在時間（分）。総所要時間に加算されます">
                  <input
                    type="number"
                    min={0}
                    max={720}
                    step={5}
                    inputMode="numeric"
                    value={w.dwellMin ?? 0}
                    onChange={(e) => {
                      const v = Math.max(0, Math.min(720, Math.round(Number(e.target.value) || 0)));
                      updateWaypoint(w.id, { dwellMin: v || undefined });
                    }}
                  />
                  分
                </label>
                <button className="icon-btn" title="上へ" onClick={() => moveWaypoint(i, -1)}>
                  <IconChevronUp size={14} />
                </button>
                <button className="icon-btn" title="下へ" onClick={() => moveWaypoint(i, 1)}>
                  <IconChevronDown size={14} />
                </button>
                <button className="icon-btn danger" title="削除" onClick={() => removeWaypoint(w.id)}>
                  <IconX size={14} />
                </button>
              </li>
            ))}
          </ol>
          {waypoints.length === 0 && (
            <p className="muted">地図をクリックしてピンを追加してください。</p>
          )}
        </section>

        <section>
          <h2>
            <IconFolder size={14} />
            保存済みルート <span className="count">（{saved.length}）</span>
          </h2>
          <ul className="saved-list">
            {saved.map((r) => (
              <li key={r.id}>
                <button className="saved-open" onClick={() => load(r)}>
                  <strong>{r.title}</strong>
                  <span className="muted">
                    {r.waypoints.length}箇所 ・ {r.distanceM ? formatDistance(r.distanceM) : '-'}
                    {r.date ? ` ・ ${r.date}` : ''}
                  </span>
                </button>
                <button className="icon-btn danger" title="削除" onClick={() => removeSaved(r.id)}>
                  <IconTrash size={14} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      </aside>

      <MapView
        waypoints={waypoints}
        geometry={geometry}
        userLocation={userLoc}
        navOverlay={navOverlay}
        onMapClick={addWaypoint}
        onMarkerClick={() => undefined}
        onMarkerDragEnd={dragWaypoint}
        handle={mapHandle}
      />
    </div>
  );
}

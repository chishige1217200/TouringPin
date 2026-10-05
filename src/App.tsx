import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MapView, { type MapViewHandle, type UserLocation } from './MapView';
import { computeRoute, formatDistance, formatDuration } from './routing';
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
  type Category,
  type TouringRoute,
  type Waypoint,
} from './types';

const CATEGORIES = Object.keys(CATEGORY_LABEL) as Category[];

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
  // モバイル（上下分割レイアウト）でサイドバーパネルを開くかどうか
  const [panelOpen, setPanelOpen] = useState(false);
  const mapHandle = useRef<MapViewHandle>(null);
  const abortRef = useRef<AbortController | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const flewToUserRef = useRef(false);
  const shareConsumedRef = useRef(false);

  useEffect(() => {
    listRoutes().then(setSaved);
  }, []);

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

  const totals = useMemo(() => {
    const d = legs.reduce((s, l) => s + l.distanceM, 0);
    const t = legs.reduce((s, l) => s + l.durationS, 0);
    return { distanceM: d, durationS: t };
  }, [legs]);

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
      const afterS = r.legs.reduce((s, l) => s + l.durationS, 0);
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
  }, [waypoints, totals.distanceM]);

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
        </header>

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
          </div>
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
        onMapClick={addWaypoint}
        onMarkerClick={() => undefined}
        onMarkerDragEnd={dragWaypoint}
        handle={mapHandle}
      />
    </div>
  );
}

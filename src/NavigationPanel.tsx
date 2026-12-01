import { remainingDurationS, type NavRoute } from './navigation';

export interface NavPanelData {
  route: NavRoute;
  /** ルート開始からの現在進行距離（m）。位置未取得なら null */
  progressAt: number | null;
  /** ルートからの逸脱距離（m） */
  offsetM: number | null;
  position: { lng: number; lat: number; accuracy: number } | null;
  /** 直近の次のマニューバ */
  nextStep: { text: string; road: string } | null;
  /** 直近の次の経由地 */
  nextLeg: { name: string; distToLeg: number } | null;
  arrived: boolean;
  voiceOn: boolean;
  geoError: string | null;
  speedKmh: number | null;
}

interface Props {
  data: NavPanelData;
  onStop: () => void;
  onToggleVoice: () => void;
  onReroute: () => void;
  onToggleFollow: () => void;
  following: boolean;
}

function fmtDist(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

function fmtEta(s: number): string {
  if (s <= 0) return '';
  const min = Math.round(s / 60);
  return min >= 60 ? `${Math.floor(min / 60)}時間${min % 60}分` : `${min}分`;
}

/**
 * ルート編集パネルを閉じたときでもナビ内容を確認できる帯（モバイルでのみ表示）。
 * タップするとフルのパネルを開く。
 */
export function NavSummaryStrip({ data, onOpen }: { data: NavPanelData; onOpen: () => void }) {
  const { route, progressAt, nextStep, arrived } = data;
  const remainingM = progressAt === null ? route.distanceM : Math.max(0, route.distanceM - progressAt);
  const offRoute = data.offsetM !== null && data.offsetM > 60 && !arrived;

  return (
    <button
      type="button"
      className="nav-strip"
      onClick={onOpen}
      title="ナビの詳細を表示"
    >
      <span className={arrived ? 'nav-live arrived' : 'nav-live'}>
        <span className="nav-dot" aria-hidden="true" />
        {arrived ? '到着' : 'ナビ中'}
      </span>
      <span className="nav-strip-main">
        {arrived ? '🏁 目的地に到着しました' : nextStep ? nextStep.text : 'ルートを進んでいます…'}
      </span>
      {offRoute && <span className="nav-strip-warn">逸脱 {fmtDist(data.offsetM ?? 0)}</span>}
      <span className="nav-strip-remain">残り {fmtDist(remainingM)}</span>
    </button>
  );
}

export default function NavigationPanel({
  data,
  onStop,
  onToggleVoice,
  onReroute,
  onToggleFollow,
  following,
}: Props) {
  const { route, progressAt, position, nextStep, nextLeg, arrived, voiceOn, geoError } = data;
  const remainingM = progressAt === null ? route.distanceM : Math.max(0, route.distanceM - progressAt);
  const progressPct =
    progressAt === null || route.distanceM === 0
      ? 0
      : Math.min(100, (progressAt / route.distanceM) * 100);
  const remainingS =
    progressAt === null ? route.durationS : remainingDurationS(route, progressAt);
  const offRoute = data.offsetM !== null && data.offsetM > 60 && !arrived;

  return (
    <div className="nav-panel">
      <div className="nav-head">
        <span className={arrived ? 'nav-live arrived' : 'nav-live'}>
          <span className="nav-dot" aria-hidden="true" />
          {arrived ? '到着' : 'ナビ中'}
        </span>
        <span className="nav-remain">
          残り {fmtDist(remainingM)}
          {remainingS > 0 ? `（約 ${fmtEta(remainingS)}）` : ''}
        </span>
      </div>

      <div
        className="nav-progress"
        role="progressbar"
        aria-valuenow={Math.round(progressPct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="nav-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>

      {arrived ? (
        <div className="nav-next arrived">
          <span className="nav-next-main">🏁 目的地に到着しました</span>
        </div>
      ) : nextStep ? (
        <div className="nav-next">
          <span className="nav-next-main">{nextStep.text}</span>
          {nextLeg && (
            <span className="nav-next-sub">
              次の経由地「{nextLeg.name}」まで {fmtDist(nextLeg.distToLeg)}
            </span>
          )}
        </div>
      ) : (
        <div className="nav-next">
          <span className="nav-next-main">
            {position ? 'ルートを進んでいます…' : '現在位置を取得しています…'}
          </span>
        </div>
      )}

      {geoError && <div className="warn">{geoError}</div>}
      {route.fallback && (
        <div className="warn">OSRM に到達できないため直線ルートで案内しています。</div>
      )}
      {offRoute && (
        <div className="warn">
          ルートから {fmtDist(data.offsetM ?? 0)} 逸脱しています。現在位置から再計算できます。
        </div>
      )}

      <div className="nav-meta">
        <span>
          精度 ±{position ? Math.round(position.accuracy) : '-'}m
          {data.speedKmh !== null && data.speedKmh > 2 ? ` / ${Math.round(data.speedKmh)} km/h` : ''}
        </span>
        <span>
          全長 {fmtDist(route.distanceM)}
          {route.durationS > 0 ? ` ・ 所要 ${fmtEta(route.durationS)}` : ''}
        </span>
      </div>

      <div className="nav-actions">
        <button
          className={voiceOn ? 'primary' : undefined}
          onClick={onToggleVoice}
          title="音声ガイダンスの ON / OFF"
        >
          {voiceOn ? '🔊 音声 ON' : '🔇 音声 OFF'}
        </button>
        <button
          className={following ? 'primary' : undefined}
          onClick={onToggleFollow}
          title="地図を現在位置に追従させる"
        >
          {following ? '🎯 追従 ON' : '🎯 追従 OFF'}
        </button>
        {offRoute && (
          <button onClick={onReroute} title="現在位置からルートを組み直す">
            ↻ 再計算
          </button>
        )}
        <button className="danger" onClick={onStop}>
          ■ ナビ終了
        </button>
      </div>
    </div>
  );
}

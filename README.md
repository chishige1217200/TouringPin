# TouringPin

マップにピンを10箇所以上打って、ツーリングルートを作成・管理する Web アプリ。

## 技術スタック

- **React + TypeScript + Vite** — UI
- **MapLibre GL JS** — 地図描画（タイルは OpenFreeMap / OpenMapTiles / OpenStreetMap）
- **OSRM**（public demo サーバ）— 実道路に沿ったルート計算。本番利用時は Docker で自前ホスティング推奨
- **Dexie.js（IndexedDB）** — ルートのローカル保存（バックエンド不要）
- **@placemarkio/tokml** — KML 出力生成
- **Nominatim**（OpenStreetMap 公開サーバ）— 場所・POI 検索
- **vite-plugin-pwa**（Workbox）— PWA 化・オフライン閲覧

## 使い方

```powershell
npm install
npm run dev   # http://localhost:5173
```

1. 「場所・POI 検索」で地名・スポットを検索（例: 道後温泉、セブンイレブン）→ 結果クリックでピン追加。◎ で地図を飛行。カテゴリ（食事・温泉・景勝地など）は OSM タグから自動推定
2. 地図をクリック → ピン追加（番号・カテゴリ色付き）
3. サイドバーで名称変更（ダブルクリック）、カテゴリ選択、↑↓で順序入替、✕で削除
4. ピンは地図上でドラッグして位置を動かせる（離すとルート再計算）
5. 「順路最適化」で出発地を固定したまま 2 番目以降の順番を組み替え、総距離を短縮
6. 隣接ピン間を OSRM で自動結線 → 総距離・所要時間表示
7. 「保存」で IndexedDB に保存。保存済みルートは一覧から読み込み・削除可能
8. 「GPX出力」「KML出力」でダウンロード（Garmin / Google アース等に取り込み可能）
9. 「現在位置を表示」で GPS 位置を青いマーカー＋精度円で表示（再クリックで停止）。◎ で現在位置へ飛行、「現在地をピンに追加」で現在位置を経由地として登録

## 順路最適化の仕組み

- OSRM `table` プラグインでピン間の実道路距離行列を取得（失敗時は Haversine 直線距離にフォールバック）
- 出発地（1 番目のピン）を固定し、最近傍法 + 2-opt で開いた経路（TSP 開変種）の順序を改善
- 改善幅が 1 m 未満なら「これ以上短縮できません」と表示（再実行しても順序は変わらない）

## エクスポート

- **GPX 1.1** — 各経由地を `<wpt>`（番号付き名称・カテゴリ）、道路軌跡を `<trk><trkseg>` として出力
- **KML** — ルート polyline と番号付きウェイポイントを `@placemarkio/tokml` で生成（Google アース / My Maps に取り込み可）
- ファイル名はルート名（不正文字は `_` に置換）。すべてブラウザ内で生成するためサーバー不要

## PWA・オフライン閲覧

- Service Worker（Workbox）がアプリ本体（HTML/JS/CSS/アイコン）を precache するため、オフラインでもアプリが起動する
- 地図スタイル JSON は StaleWhileRevalidate（7 日）、ベクトルタイル・フォント・スプライトは CacheFirst（最大 4000 エントリ / 30 日）でキャッシュ。一度表示したエリアはオフラインでも表示できる
- オフライン検出時はサイドバーに「オフライン（キャッシュ済み地図のみ表示）」と表示。OSRM・Nominatim はオンライン時のみ利用可
- ホーム画面に追加するとスタンドアロン表示で起動できる（アイコンは `scripts/make-icons.ps1` で生成、`public/icons/` に配置）
- オフライン動作の確認は `npm run build && npm run preview` の本番プレビューで行う（開発サーバーでは Service Worker を有効化していない）

## 主なファイル

- `src/App.tsx` — 状態管理とサイドバー UI
- `src/MapView.tsx` — MapLibre 地図・マーカー・ルート polyline
- `src/routing.ts` — OSRM 呼び出し（単発→セグメント→直線のフォールバック）
- `src/optimize.ts` — 順路最適化（OSRM table + 最近傍法 + 2-opt）
- `src/export.ts` — GPX / KML 生成とダウンロード
- `src/search.ts` — Nominatim による場所・POI 検索とカテゴリ自動推定
- `src/db.ts` — Dexie による保存
- `src/types.ts` — Waypoint / TouringRoute 型定義

## 今後の拡張候補

- ルート共有リンク（URL にルートデータをエンコードして共有）
- 高低差プロファイル・1 日あたりの走行距離分割
- 複数ルートの整理（タグ・並び替え）

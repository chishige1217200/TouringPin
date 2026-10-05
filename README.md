# TouringPin

マップにピンを10箇所以上打って、ツーリングルートを作成・管理する Web アプリ。

## 技術スタック

- **React + TypeScript + Vite** — UI
- **MapLibre GL JS** — 地図描画（タイルは OpenFreeMap / OpenMapTiles / OpenStreetMap）
- **OSRM**（public demo サーバ）— 実道路に沿ったルート計算。本番利用時は Docker で自前ホスティング推奨
- **Dexie.js（IndexedDB）** — ルートのローカル保存（バックエンド不要）

## 使い方

```powershell
npm install
npm run dev   # http://localhost:5173
```

1. 地図をクリック → ピン追加（番号・カテゴリ色付き）
2. サイドバーで名称変更（ダブルクリック）、カテゴリ選択、↑↓で順序入替、✕で削除
3. 隣接ピン間を OSRM で自動結線 → 総距離・所要時間表示
4. 「保存」で IndexedDB に保存。保存済みルートは一覧から読み込み・削除可能

## 主なファイル

- `src/App.tsx` — 状態管理とサイドバー UI
- `src/MapView.tsx` — MapLibre 地図・マーカー・ルート polyline
- `src/routing.ts` — OSRM 呼び出し（単発→セグメント→直線のフォールバック）
- `src/db.ts` — Dexie による保存
- `src/types.ts` — Waypoint / TouringRoute 型定義

## 今後の拡張候補

- GPX/KML エクスポート（`@placemarkio/tokml` インストール済み）
- 経由地順の自動最適化（OSRM trip プラグイン）
- PWA 化（オフライン閲覧）
- 住所・POI 検索（Nominatim / Google Places）

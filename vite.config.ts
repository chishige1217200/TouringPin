import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icons/*.png'],
      manifest: {
        name: 'TouringPin — ツーリングルート作成',
        short_name: 'TouringPin',
        description: 'マップにピンを打ってツーリングルートを作成・管理するアプリ',
        lang: 'ja',
        start_url: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#2563eb',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // アプリ本体（HTML/JS/CSS/アイコン）を precache してオフライン起動を可能にする
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,ico,woff2}'],
        // OSRM/Nominatim 等の API はキャッシュしない（NetworkOnly 相当にしたいが
        // precache 対象外なのでデフォルトの navigateFallback だけ効かせる）
        navigateFallback: '/index.html',
        runtimeCaching: [
          {
            // 地図スタイル JSON（変更があっても古いキャッシュで起動させる）
            urlPattern: /^https:\/\/tiles\.openfreemap\.org\/styles\/.*/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'map-style',
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 7 },
            },
          },
          {
            // ベクトルタイル・スプライト・フォント（グリフ）をオフライン用に保持
            urlPattern: /^https:\/\/tiles\.openfreemap\.org\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'map-tiles',
              expiration: {
                maxEntries: 4000,
                maxAgeSeconds: 60 * 60 * 24 * 30, // 30 日
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  // maplibre-gl bundles its worker via import.meta.url; excluding it from
  // dependency optimization keeps the worker URL resolvable in dev.
  optimizeDeps: {
    exclude: ['maplibre-gl'],
  },
})

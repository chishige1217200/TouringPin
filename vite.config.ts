import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // maplibre-gl bundles its worker via import.meta.url; excluding it from
  // dependency optimization keeps the worker URL resolvable in dev.
  optimizeDeps: {
    exclude: ['maplibre-gl'],
  },
})

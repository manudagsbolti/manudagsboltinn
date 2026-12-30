import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'Mánudagsboltinn',
        short_name: 'Mánudagsboltinn',
        description: 'Offline-first skráning og tölfræði fyrir Mánudagsboltann.',
        theme_color: '#101214',
        background_color: '#101214',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/pwa-192.svg', sizes: '192x192', type: 'image/svg+xml' },
          { src: '/pwa-512.svg', sizes: '512x512', type: 'image/svg+xml' }
        ]
      },
      workbox: {
        // Keep presentation illustrations available offline, including v3 artwork.
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        navigateFallback: '/index.html',
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,ico}'],
        // Keep older images on the server without preloading art no current slide uses.
        globIgnores: ['presentation-art/attendance-v2.png','presentation-art/choke-v2.png','presentation-art/choke-v3.png','presentation-art/nix-v2.png','presentation-art/nix-v3.png','presentation-art/sweep-one-v2.png','presentation-art/sweep-two-v2.png']
      }
    })
  ]
})

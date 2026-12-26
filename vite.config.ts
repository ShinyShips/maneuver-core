import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// https://vite.dev/config/
export default defineConfig(async ({ command, mode }) => ({
  // Only the interactive dev server needs SWC for React Fast Refresh.
  esbuild:
    command === 'build' || mode === 'test'
      ? {
          jsx: 'automatic',
          jsxImportSource: 'react',
          tsconfigRaw: { compilerOptions: { useDefineForClassFields: true } },
        }
      : undefined,
  plugins: [
    command === 'serve' && mode !== 'test' && (await import('@vitejs/plugin-react-swc')).default(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      devOptions: {
        enabled: false, // Disabled in dev to prevent false update prompts - only active in production
      },
      includeAssets: [
        'favicon.ico',
        'apple-touch-icon.png',
        'android-chrome-192x192.png',
        'android-chrome-512x512.png',
      ],
      workbox: {
        // Everything needed offline. The .wasm file is the QR decoder.
        globPatterns: ['**/*.{js,css,html,wasm}'],
        // Serve the legacy bookmark redirect even when the app is offline.
        navigateFallbackDenylist: [/^\/utilities\.html(?:\?|$)/],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024, // 3 MB (increase from default 2 MB)
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.destination === 'document',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'html-cache',
            },
          },
          {
            urlPattern: ({ request }) => request.destination === 'script',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'js-cache',
            },
          },
          {
            urlPattern: ({ request }) => request.destination === 'style',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'css-cache',
            },
          },
          {
            urlPattern: ({ request }) => request.destination === 'image',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'image-cache',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 30 * 24 * 60 * 60, // Cache images for 30 days
              },
            },
          },
        ],
      },
      injectRegister: 'auto',
    }),
  ],
  server: {
    host: true, // same as "--host" flag
    allowedHosts: ['.ngrok-free.dev', '.ngrok-free.app', '.ngrok.io'],
  },
  build: {
    rollupOptions: {
      onwarn(warning, warn) {
        // Match the React plugin's handling of module directives and their source maps.
        if (
          warning.code === 'SOURCEMAP_ERROR' &&
          warning.pos === 0 &&
          warning.message.includes('resolve original location')
        )
          return;
        if (
          warning.code === 'MODULE_LEVEL_DIRECTIVE' &&
          /use (client|server)/.test(warning.message)
        )
          return;
        warn(warning);
      },
      input: {
        app: path.resolve(__dirname, 'index.html'),
        utilities: path.resolve(__dirname, 'utilities.html'),
      },
      output: {
        // Keep each asset within the offline cache limit now that both views share the shell.
        manualChunks: { firebase: ['firebase/app', 'firebase/auth', 'firebase/firestore'] },
      },
    },
  },
  resolve: {
    alias: {
      '@/core': path.resolve(__dirname, './src/core'),
      '@/game': path.resolve(__dirname, './src/game-template'),
      '@': path.resolve(__dirname, './src'),
    },
  },
}));

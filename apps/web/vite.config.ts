import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Production-only Content Security Policy. connect-src 'self' means the page cannot send image bytes anywhere:
 * the "nothing is uploaded" promise is enforced by the browser, not just by our code.
 */
const csp = (): Plugin => ({
  name: 'csp',
  apply: 'build',
  transformIndexHtml: (html) =>
    html.replace(
      '<meta charset="UTF-8" />',
      `<meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'" />`,
    ),
});

export default defineConfig(({ mode }) => {
  // `vite build --mode native` builds for the Capacitor iOS/Android shell: the app ships inside the native
  // bundle, so there is no service worker or web manifest, and the output goes to its own folder.
  const native = mode === 'native';
  // Path the site is served under. "/" locally and in the iOS app; the GitHub Pages workflow sets
  // BASE_PATH=/<repo>/ because Pages serves the site from https://<user>.github.io/<repo>/.
  const base = native ? '/' : (process.env.BASE_PATH ?? '/');
  return {
    base,
    build: native ? { outDir: 'dist-native', emptyOutDir: true } : undefined,
    plugins: [
      react(),
      tailwindcss(),
      csp(),
      !native &&
        VitePWA({
          registerType: 'autoUpdate',
          injectRegister: 'script-defer',
          includeAssets: ['icon.svg', 'apple-touch-icon.png'],
          manifest: {
            name: 'Signal Remover',
            short_name: 'Signal Remover',
            description: 'Remove AI provenance labels, location and camera metadata from photos. Runs on your device.',
            theme_color: '#0f172a',
            background_color: '#f8fafc',
            display: 'standalone',
            start_url: base,
            scope: base,
            icons: [
              { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
              { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
              { src: 'maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
            ],
          },
          workbox: {
            globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
            navigateFallback: `${base}index.html`,
          },
        }),
    ],
    worker: { format: 'es' },
  };
});

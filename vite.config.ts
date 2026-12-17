import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';
import { fileURLToPath } from 'url';
import { readFileSync } from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appVersion: string = JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')).version;

/** Replace the landing page's version placeholder from package.json at build time. */
const appVersionHtml = {
  name: 'astraea-app-version',
  transformIndexHtml: {
    order: 'pre' as const,
    handler(html: string): string {
      return html.replaceAll('%APP_VERSION%', appVersion);
    },
  },
};

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
  // Relative asset paths so the same build works from the dev server root and
  // from a hosted subpath (GitHub Pages serves this repo at /astraea/).
  base: './',
  plugins: [
    appVersionHtml,
    react(),
    tailwindcss()
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  },
  build: {
    // The lazy-loaded three.js chunk (~984 kB) renders the 3D viewport on
    // demand. CI checks the entire static import graph for both pages.
    chunkSizeWarningLimit: 1000,
    // The landing-entry budget check reads the actual built import graph.
    // Output-only artifact; it changes no runtime asset or hash.
    manifest: true,
    rolldownOptions: {
      // Two pages: the product landing page at / and the workstation at /app/.
      input: {
        landing: path.resolve(__dirname, 'index.html'),
        app: path.resolve(__dirname, 'app/index.html'),
      },
      output: {
        // Long-lived vendor chunks: an app update re-downloads only the app
        // chunk, and the three.js stack loads in parallel with React.
        //
        // entriesAware keeps a group chunk out of an entry that does not use
        // it. Without it the landing page (/ has no React or 3D consumer)
        // inherits the whole vendor chunk, which imports three.js and React:
        // 1,493 kB decoded / 434 kB transfer of unused JS on a zero-canvas
        // page. With it the landing entry keeps only its own 1.4 kB chunk;
        // the app entry still gets three, React and vendor unchanged.
        codeSplitting: {
          groups: [
            { name: 'three', entriesAware: true, test: /node_modules[\\/](three|three-stdlib|@react-three|troika-[^\\/]+|camera-controls|maath|meshline)[\\/]/ },
            { name: 'maplibre', entriesAware: true, test: /node_modules[\\/](maplibre-gl|pmtiles)[\\/]/ },
            { name: 'react', entriesAware: true, test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'vendor', entriesAware: true, test: /node_modules[\\/]/ },
          ],
        },
      },
    },
  },
  server: {
    watch: {
      // Vite must not watch Rust build artifacts: when cargo relinks
      // src-tauri/target while a watch is active, chokidar raises an
      // unhandled EBUSY and takes the whole dev server down (observed
      // repeatedly during native acceptance testing on Windows).
      ignored: ['**/src-tauri/target/**']
    }
  },
  test: {
    globals: true,
    environment: 'node',
    // The benchmark-emitter suite shells out to git and re-runs vitest, so its
    // cases can exceed the 5s default when the full suite runs in parallel.
    // 20s removes that flake without hiding a genuine hang.
    testTimeout: 20000
  }
});

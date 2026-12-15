import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import pkg from './package.json';

export default defineConfig(({ mode }) => {
  return {
    plugins: [react(), tailwindcss()],
    // `vite build --mode mobile`: the Android app (src/mobile/, src/lib/platform.ts)
    define: {
      ...(mode === 'mobile' ? { 'import.meta.env.VITE_TARGET': JSON.stringify('mobile') } : {}),
      // The version (set by the CI for each release) and where releases are published:
      // the phone app looks for newer versions there (src/mobile/appUpdate.ts).
      'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version),
      'import.meta.env.VITE_RELEASES_REPO': JSON.stringify(`${pkg.build.publish[0].owner}/${pkg.build.publish[0].repo}`),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});

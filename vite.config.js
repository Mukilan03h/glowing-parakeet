import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    // The 3D scene (three.js) is loaded lazily, so the UI and data layer start first.
    chunkSizeWarningLimit: 900,
  },
});

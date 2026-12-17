import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Strict CSP for the shipped app: no third-party hosts at all, so the page cannot phone home.
// Injected at build time only, because the dev server needs an inline React refresh preamble.
const CSP = "default-src 'self'; font-src 'self' data:; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'";

const cspPlugin = {
  name: 'memory-jar-csp',
  apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }],
};

export default defineConfig({
  base: './',
  plugins: [react(), cspPlugin],
  build: {
    target: 'es2020',
    // The 3D scene (three.js) is loaded lazily, so the UI and data layer start first.
    chunkSizeWarningLimit: 900,
  },
});

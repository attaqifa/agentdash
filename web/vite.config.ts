import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [svelte()],
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    target: 'es2023',
    assetsInlineLimit: 0, // the page's security policy only allows files from the server
    modulePreload: { polyfill: false },
  },
  // `npm run dev:web` shows a running agentdash. Open its token link once first, so this browser has the cookie.
  server: { host: '127.0.0.1', proxy: { '/api': { target: process.env.AGENTDASH_URL ?? 'http://127.0.0.1:7451', changeOrigin: true } } },
});

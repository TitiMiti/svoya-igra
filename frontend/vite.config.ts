import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';
import { shareOrigin } from '../backend/src/shared/connection';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const advertisedOrigin = shareOrigin(process.env.SHARE_ORIGIN || process.env.PUBLIC_ORIGIN);

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, '../backend/src/shared'),
    },
  },
  build: {
    // Build into the backend's public folder so Express can serve it
    outDir: '../backend/public',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    host: '127.0.0.1', // The LAN launcher supplies the selected --host explicitly.
    strictPort: true,
    // Permit only the configured advertised hostname, keeping Vite's normal
    // DNS-rebinding protection for every other hostname.
    allowedHosts: advertisedOrigin ? [new URL(advertisedOrigin).hostname] : [],
    proxy: {
      '/api': `http://127.0.0.1:${process.env.DEV_BACKEND_PORT ?? 3001}`,
      '/media': `http://127.0.0.1:${process.env.DEV_BACKEND_PORT ?? 3001}`,
      '/socket.io': { target: `http://127.0.0.1:${process.env.DEV_BACKEND_PORT ?? 3001}`, ws: true },
    },
  },
});

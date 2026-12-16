/// <reference types="vitest" />
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // Le .env est à la racine du dépôt.
  const env = loadEnv(mode, '..', '');
  const apiUrl = env.API_URL ?? 'http://localhost:3001';
  // /ws : temps réel (WebSocket), envoyé au serveur du site comme /api
  const ws = { target: apiUrl, ws: true };

  return {
    plugins: [react()],
    server: { port: 5173, proxy: { '/api': apiUrl, '/ws': ws } },
    preview: { port: 4173, proxy: { '/api': apiUrl, '/ws': ws } },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./test/setup.ts'],
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,tsx}'],
        exclude: ['src/main.tsx'],
        reporter: ['text', 'html', 'lcov'],
        thresholds: { lines: 60, functions: 60, branches: 60, statements: 60 },
      },
    },
  };
});

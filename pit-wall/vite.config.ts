import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { offlinePlugin } from './scripts/vite-offline.ts';

export default defineConfig({
  base: './',
  plugins: [react(), offlinePlugin()],
  test: { environment: 'node', testTimeout: 60000 },
} as any);

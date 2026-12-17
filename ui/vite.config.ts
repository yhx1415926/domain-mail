import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const worker = 'http://localhost:8787';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5180,
    proxy: {
      '/api': worker,
      '/open_api': worker,
      '^/console/.+': worker,
    },
  },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 800 },
});

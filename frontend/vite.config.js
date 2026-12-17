import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev`   -> http://localhost:5173 (proxies /api to Spring Boot)
// `npm run build` -> writes the website into the backend, so Spring Boot serves it at http://localhost:8080
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8080',
      // file upload + chat lives in the Python service (with Whisper) on port 9000
      '/files-api': { target: 'http://127.0.0.1:9000', rewrite: (p) => p.replace(/^\/files-api/, '') },
    },
  },
  build: { outDir: '../backend/src/main/resources/static', emptyOutDir: true },
});

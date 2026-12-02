import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // En développement, /api et /sync sont redirigés vers le serveur de synchro (npm run server)
  server: {
    port: 5173,
    // xfwd : le serveur reçoit l'adresse réelle de la tablette (sinon elle passerait pour le PC lui-même)
    proxy: {
      '/api': { target: 'http://localhost:3000', xfwd: true },
      '/sync': { target: 'ws://localhost:3000', ws: true, xfwd: true },
    },
  },
  build: { chunkSizeWarningLimit: 1200 },
});

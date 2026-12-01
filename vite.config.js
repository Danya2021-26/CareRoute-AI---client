
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],

  server: {
    host: '0.0.0.0',
    port: 3000,

    proxy: {
      '/api': {
        target: 'https://careroute-ai-backend.onrender.com',
        changeOrigin: true
      },

      '/socket.io': {
        target: 'https://careroute-ai-backend.onrender.com',
        changeOrigin: true,
        ws: true
      },

      '/uploads': {
        target: 'https://careroute-ai-backend.onrender.com',
        changeOrigin: true
      }
    }
  }
});

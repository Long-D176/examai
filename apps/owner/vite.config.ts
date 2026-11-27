import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Site Admin (OWNER) chạy riêng với app chính; chỉ gọi /api/v1/owner/*.
export default defineConfig({
  plugins: [react()],
  server: { port: 5175, proxy: { '/api': process.env.API_PROXY_TARGET ?? 'http://localhost:3000' } },
});

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  optimizeDeps: { include: ['@examai/contracts/spreadsheet'] },
  server: { port: 5173, proxy: { '/api': process.env.API_PROXY_TARGET ?? 'http://localhost:3000' } },
  build: {
    commonjsOptions: { include: [/node_modules/, /packages[\\/]contracts[\\/]spreadsheet\.js$/] },
    rollupOptions: {
      output: {
        // Thư viện ít thay đổi tách chunk riêng để trình duyệt giữ cache qua các lần cập nhật ứng dụng.
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          icons: ['lucide-react'],
        },
      },
    },
  },
});

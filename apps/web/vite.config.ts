import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, proxy: { '/api': process.env.API_PROXY_TARGET ?? 'http://localhost:3000' } },
  build: {
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (!id.includes('/node_modules/')) return;
          if (/\/node_modules\/(?:react|react-dom|react-router(?:-dom)?|scheduler)\//.test(id)) return 'react';
          if (id.includes('/node_modules/lucide-react/')) return 'icons';
          if (/\/node_modules\/(?:@tiptap\/|prosemirror-)/.test(id)) return 'editor';
        },
      },
    },
  },
});

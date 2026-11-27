import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: path.resolve(__dirname, 'license-manager'),
  define: {
    __BS_LICENSE_SERVER_URL__: JSON.stringify(process.env.VITE_LICENSE_SERVER_URL || '')
  },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'shared')
    }
  },
  build: {
    outDir: path.resolve(__dirname, 'dist-license-manager'),
    emptyOutDir: true
  }
});

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': resolve(__dirname, 'src') },
  },
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
  // Required for ethers.js / @solana/web3.js in the browser
  define: {
    global: 'globalThis',
  },
  optimizeDeps: {
    include: ['ethers', '@solana/web3.js', 'bs58'],
  },
});

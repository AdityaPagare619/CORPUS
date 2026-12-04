import { defineConfig } from 'vitest/config';

// Vite config for @corpus/web. React JSX is handled by esbuild (no extra
// plugin). Web Workers are emitted as separate chunks; pdfjs is lazy-loaded
// inside the worker. No WASM execution.
export default defineConfig({
  appType: 'spa',
  server: { host: true, port: 5173 },
  build: {
    target: 'ES2022',
    outDir: 'dist',
    sourcemap: false,
    // pdfjs worker is built as its own module worker chunk
    rollupOptions: {},
  },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['pdfjs-dist'] },
  test: { environment: 'node', globals: false },
});

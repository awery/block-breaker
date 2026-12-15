import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset paths so the build can be served from any folder on a static host.
  base: './',
  build: {
    target: 'es2022',
    // The Rapier physics engine is one 4.3 MB file with its WebAssembly inside; it loads on its own, alongside world generation.
    chunkSizeWarningLimit: 4500,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});

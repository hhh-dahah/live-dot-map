import { fileURLToPath, URL } from 'node:url';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(here, '..', '..');

export default defineConfig({
  root: here,
  base: '/cloud/',
  plugins: [vue()],
  resolve: {
    alias: {
      '@': resolve(here, 'src'),
      '@shared': resolve(repoRoot, 'src/shared'),
      '@web': resolve(repoRoot, 'src/web'),
    },
  },
  server: {
    fs: {
      allow: [here, resolve(repoRoot, 'src/shared'), resolve(repoRoot, 'src/web')],
    },
  },
  build: {
    outDir: resolve(repoRoot, '.deploy/cloud'),
    emptyOutDir: true,
    assetsDir: 'assets',
    target: 'es2020',
  },
  preview: {
    port: 4173,
  },
});

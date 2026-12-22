import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: '@', replacement: resolve(fileURLToPath(new URL('.', import.meta.url)), 'src') },
      // The IVS Web Player bundle imports the Node EventEmitter API.
      { find: /^events$/, replacement: require.resolve('events/') },
    ],
  },
  test: { environment: 'jsdom', setupFiles: './src/test-setup.ts', exclude: [...configDefaults.exclude, '**/.stryker-tmp*/**'] },
});

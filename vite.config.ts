import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: {
      // theme.test.ts imports the stylesheet with ?inline to audit tokens.
      include: [/src\/styles\.css/],
    },
    clearMocks: true,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: [
        'src/lib/schedule.ts',
        'src/lib/clockTracker.ts',
        'src/lib/time.ts',
        'src/lib/storage.ts',
        'src/lib/customRules.ts',
        'src/hooks/useOcrClock.ts',
        'src/hooks/useMiniPlayer.ts',
      ],
      reporter: ['text', 'json-summary', 'html'],
      thresholds: {
        statements: 90,
        branches: 85,
        functions: 90,
        lines: 90,
      },
    },
  },
});

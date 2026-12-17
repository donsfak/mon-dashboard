import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.ts'

// Interface tests (npm run test:ui): components and hooks in a simulated browser (jsdom).
// The server's tests stay on node:test (npm test).
export default mergeConfig(viteConfig, defineConfig({
  // Never the project's .env (secrets, local dev URLs): tests see the production defaults
  envDir: 'src/test',
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
    restoreMocks: true,
    unstubGlobals: true,
  },
}))

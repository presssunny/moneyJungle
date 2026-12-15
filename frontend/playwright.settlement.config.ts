import { defineConfig, devices } from '@playwright/test';

// C4 card-settlement browser check. The isolated backends and Vite servers are started by the caller (flag on and
// flag off, each against a throwaway database); this config never starts or reuses the live services. No retries.
export default defineConfig({
  testDir: './tests/e2e', testMatch: 'card-settlement.real.spec.ts', workers: 1, retries: 0, timeout: 480000, expect: { timeout: 15000 },
  outputDir: process.env.MJ_C4_OUT ?? './test-results/c4',
  use: { baseURL: process.env.MJ_C4_ON_URL, trace: 'off' },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }],
});

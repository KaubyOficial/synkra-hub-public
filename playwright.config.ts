import { defineConfig, devices } from '@playwright/test'

/** Smoke E2E (S9.3): sobe o Vite dev e roda o fluxo load → projeto → board. */
export default defineConfig({
  testDir: './e2e',
  // o modo nuvem tem config própria (porta 5275, Supabase de mentira): `npm run e2e:nuvem`
  testIgnore: /nuvem\.spec\.ts/,
  fullyParallel: true,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:5273',
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5273',
    reuseExistingServer: true,
    timeout: 60_000,
  },
})

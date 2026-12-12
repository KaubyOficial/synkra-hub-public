import { defineConfig, devices } from '@playwright/test'

/**
 * E2E do MODO NUVEM (story 08.4): sobe `vite --mode nuvemdemo` na porta 5275 — o site com login lendo um
 * Supabase de mentira em memória, com dados de exemplo. Nunca fala com um Supabase de verdade e não precisa
 * do hub local (5273/5274/5296): por isso a porta é outra e `reuseExistingServer` fica desligado (se a 5275
 * estiver ocupada, falha alto em vez de testar o servidor errado).
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: /nuvem\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:5275',
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run dev:nuvem',
    url: 'http://localhost:5275',
    reuseExistingServer: false,
    timeout: 60_000,
  },
})

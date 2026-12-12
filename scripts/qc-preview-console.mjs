// 06.6 — abre o build de produção (vite preview) nas telas do hub e falha se o console tiver erro.
// Uso: hub de pé (`python -m autopilot api` + `npx vite preview --port 4173`) → node scripts/qc-preview-console.mjs
import { chromium } from '@playwright/test'

const BASE = process.env.QC_BASE ?? 'http://localhost:4173'
const TELAS = ['/', '/mapa', '/agentes', '/pendencias', '/a/artigos', '/a/tarefas', '/settings']

const browser = await chromium.launch()
const erros = []
for (const largura of [1280, 390]) {
  const page = await browser.newPage({ viewport: { width: largura, height: 900 } })
  page.on('console', (m) => { if (m.type() === 'error') erros.push(`${largura}px ${page.url()}: ${m.text()}`) })
  page.on('pageerror', (e) => erros.push(`${largura}px ${page.url()}: ${e.message}`))
  for (const t of TELAS) {
    const t0 = Date.now()
    // o SSE (/autopilot/eventos) fica aberto: `networkidle` nunca chega — espera o load + as chamadas da tela
    await page.goto(BASE + t, { waitUntil: 'load' })
    await page.waitForTimeout(2500)
    const lateral = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
    console.log(`${largura}px ${t.padEnd(16)} ${String(Date.now() - t0).padStart(5)} ms${lateral ? '  ⚠ rolagem lateral' : ''}`)
    if (lateral) erros.push(`${largura}px ${t}: rolagem lateral`)
  }
  await page.close()
}
// Início ≤ 2 s (06.6): do pedido da página até a lista «Esperando você» desenhada, 5 vezes, cache frio
for (let i = 0; i < 5; i++) {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  const t0 = Date.now()
  await page.goto(BASE + '/', { waitUntil: 'commit' })
  await page.getByText(/Esperando você|Nada esperando/).first().waitFor({ timeout: 15000 })
  console.log(`Início pronto em ${Date.now() - t0} ms`)
  await ctx.close()
}
await browser.close()
if (erros.length) {
  console.log(`\n${erros.length} erro(s):\n` + erros.join('\n'))
  process.exit(1)
}
console.log('\nconsole limpo nas', TELAS.length * 2, 'telas')

import { expect, test } from '@playwright/test'

test('home renderiza o overview e o grid de projetos', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible()
  // Pelo menos um card de projeto vindo da memória.
  const cards = page.locator('a[href^="/p/"]')
  await expect(cards.first()).toBeVisible()
  expect(await cards.count()).toBeGreaterThan(0)
})

test('abrir um projeto mostra a página de detalhe', async ({ page }) => {
  await page.goto('/')
  await page.locator('a[href^="/p/"]').first().click()
  await expect(page.getByRole('link', { name: '← projetos' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Tasks', exact: false })).toBeVisible()
})

test('board global mostra as colunas do Kanban', async ({ page }) => {
  await page.goto('/board')
  await expect(page.getByRole('heading', { name: 'Board global' })).toBeVisible()
  await expect(page.getByText('A fazer', { exact: true })).toBeVisible()
  // 07.10: «Feito» vem fechado e mostra só o número
  await expect(page.getByTestId('feito-toggle')).toContainText(/^Feito · \d+/)
})

test('command palette abre e busca', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /Buscar/ }).first().click()
  const input = page.getByPlaceholder('Buscar projetos, links, tasks…')
  await expect(input).toBeVisible()
  await input.fill('rede')
  await expect(page.locator('li button').first()).toBeVisible()
})

test('links hub agrega e filtra links', async ({ page }) => {
  await page.goto('/links')
  await expect(page.getByRole('heading', { name: 'Links' })).toBeVisible()
  await expect(page.getByText('no total')).toBeVisible()
})

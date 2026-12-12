import { expect, test, type Page } from '@playwright/test'

/**
 * EPIC 07 · 07.10 (board leve) e 07.3 (botões de tarefa vencida) com um servidor de escrita FALSO dentro do teste:
 * `/api/health` e `/api/data` respondem uma fixture, PATCH/POST alteram o estado em memória. Nada toca a memória
 * real nem depende do `npm run hub` que estiver de pé.
 */

interface T {
  id: string
  title: string
  status: 'todo' | 'doing' | 'done' | 'blocked'
  due?: string
  sub?: string
  projectId: string
  projectName: string
}

const proj = (id: string, name: string, tasks: T[], over: Record<string, unknown> = {}) => ({
  id,
  name,
  file: `${id}.md`,
  description: '',
  status: 'active',
  progress: 0,
  progressMode: 'auto',
  tags: [],
  links: [],
  tasks,
  hasHubBlock: true,
  lastTouched: 1_000,
  warnings: [],
  filhos: [],
  ...over,
})

function montar() {
  const t = (pid: string, pname: string, i: number, over: Partial<T> = {}): T => ({
    id: `${pid}:task:${i}`,
    title: `tarefa ${pid} ${i}`,
    status: 'todo',
    projectId: pid,
    projectName: pname,
    ...over,
  })
  const feitas = Array.from({ length: 45 }, (_, i) => t('garden', 'Garden', i + 10, { title: `feita ${i}`, status: 'done' }))
  const longo = 'Diário de bordo muito longo. '.repeat(700)
  return {
    generatedAt: '2026-11-04T12:00:00Z',
    memoryDir: 'fixture',
    sourceMtime: 0,
    schemaVersion: 2,
    reminders: [],
    projects: [
      proj(
        'garden',
        'Garden',
        [
          t('garden', 'Garden', 0, { title: 'Aberta normal' }),
          t('garden', 'Garden', 1, { title: 'Pendência velha', due: '2020-01-01' }),
          t('garden', 'Garden', 2, { title: longo }),
          ...feitas,
        ],
        { tipo: 'negocio', filhos: ['demo-site'] },
      ),
      proj('demo-site', 'Garden Shop', [t('demo-site', 'Garden Shop', 0, { title: 'Religar o agendador' })], {
        pai: 'garden',
        rotulo: 'Loja',
      }),
      proj('proj-kappa', 'CANAL-KAPPA', [t('proj-kappa', 'CANAL-KAPPA', 0, { title: 'parada do kappa' })], {
        status: 'paused',
        tipo: 'negocio',
      }),
    ],
  }
}

async function servidorFalso(page: Page) {
  const data = montar()
  const chamadas: { method: string; url: string; body: Record<string, string> | null }[] = []
  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url()).pathname
    if (url === '/api/health') return route.fulfill({ json: { ok: true } })
    if (url === '/api/data') return route.fulfill({ json: data })
    const body = req.postDataJSON() as Record<string, string>
    chamadas.push({ method: req.method(), url, body })
    const p = data.projects.find((x) => x.id === body.projectId)!
    if (url === '/api/task' && req.method() === 'PATCH') {
      const task = p.tasks.find((x) => x.id === body.taskId)!
      task.status = body.status as T['status']
    }
    if (url === '/api/task/remove') {
      p.tasks = p.tasks.filter((x) => x.id !== body.taskId).map((x, i) => ({ ...x, id: `${p.id}:task:${i}` }))
    }
    return route.fulfill({ json: { ok: true, mtime: 1 } })
  })
  return { data, chamadas }
}

test('«Feito» vem fechado, abre com 20, «mais 20» pagina; pausados fora; rótulo do filho; título cortado', async ({ page }) => {
  await servidorFalso(page)
  await page.goto('/board')
  await expect(page.getByRole('heading', { name: 'Board global' })).toBeVisible()

  const toggle = page.getByTestId('feito-toggle')
  await expect(toggle).toContainText('Feito · 45')
  await expect(page.getByTestId('coluna-done').locator('[data-testid^="card-task-"]')).toHaveCount(0)

  // pausado fora; filho com o rótulo «Garden › Loja»
  await expect(page.getByText('parada do kappa')).toHaveCount(0)
  await expect(page.getByTestId('card-task-demo-site:task:0').getByTestId('card-origem')).toHaveText('Garden › Loja')

  // título de 20 mil caracteres: cortado em 3 linhas (altura do card pequena), texto inteiro no hover
  const longo = page.locator('[data-testid^="card-task-garden:task:2"]')
  await expect(longo.locator('[title]').first()).toHaveAttribute('title', /Diário de bordo muito longo\./)
  expect((await longo.boundingBox())!.height).toBeLessThan(160)

  await toggle.click()
  const cards = page.getByTestId('coluna-done').locator('[data-testid^="card-task-"]')
  await expect(cards).toHaveCount(20)
  await expect(page.getByTestId('feito-mais')).toContainText('mais 20')
  await page.getByTestId('feito-mais').click()
  await expect(cards).toHaveCount(40)
  await page.getByTestId('feito-mais').click()
  await expect(cards).toHaveCount(45)
  await expect(page.getByTestId('feito-mais')).toHaveCount(0)
  await toggle.click()
  await expect(cards).toHaveCount(0)
})

test('arrastar um card para o «Feito» fechado marca como feito (PATCH) e o número sobe', async ({ page }) => {
  const { chamadas } = await servidorFalso(page)
  await page.goto('/board')
  await expect(page.getByTestId('feito-toggle')).toContainText('Feito · 45')

  const card = page.getByTestId('card-task-garden:task:0')
  const alvo = page.getByTestId('feito-toggle')
  const a = (await card.boundingBox())!
  const b = (await alvo.boundingBox())!
  await page.mouse.move(a.x + 20, a.y + 10)
  await page.mouse.down()
  await page.mouse.move(a.x + 40, a.y + 20, { steps: 4 })
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
  await page.mouse.up()

  await expect(page.getByTestId('feito-toggle')).toContainText('Feito · 46')
  expect(chamadas.find((c) => c.method === 'PATCH')?.body).toMatchObject({ projectId: 'garden', taskId: 'garden:task:0', status: 'done' })
  await expect(page.getByTestId('card-task-garden:task:0')).toHaveCount(0) // Feito segue fechado
})

test('tarefa vencida há > 14 dias: rótulo + «feito» / «não precisa mais» gravam pelo servidor', async ({ page }) => {
  const { chamadas, data } = await servidorFalso(page)
  await page.goto('/board')

  const velha = page.getByTestId('card-task-garden:task:1')
  await expect(velha.getByTestId('vencida-rotulo')).toContainText(/^venceu há \d+ dias — ainda vale\?$/)
  await expect(page.getByTestId('card-task-garden:task:0').getByTestId('vencida-rotulo')).toHaveCount(0)

  await velha.getByRole('button', { name: 'não precisa mais' }).click()
  await expect(page.getByText('Pendência velha')).toHaveCount(0)
  expect(chamadas.at(-1)).toMatchObject({ method: 'POST', url: '/api/task/remove', body: { taskId: 'garden:task:1' } })
  expect(data.projects[0].tasks.some((t) => t.title === 'Pendência velha')).toBe(false)

  // detalhe do projeto: mesma ação, agora «feito»
  data.projects[0].tasks.push({ id: 'garden:task:99', title: 'Outra velha', status: 'todo', due: '2020-02-02', projectId: 'garden', projectName: 'Garden' })
  await page.goto('/p/garden')
  const linha = page.locator('li', { hasText: 'Outra velha' })
  await expect(linha.getByTestId('vencida-rotulo')).toBeVisible()
  await linha.getByRole('button', { name: 'feito', exact: true }).click()
  await expect(page.locator('li', { hasText: 'Outra velha' }).getByTestId('vencida-rotulo')).toHaveCount(0)
  expect(chamadas.at(-1)).toMatchObject({ method: 'PATCH', body: { taskId: 'garden:task:99', status: 'done' } })
})

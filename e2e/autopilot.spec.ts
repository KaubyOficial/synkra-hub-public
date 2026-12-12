import { expect, test, type Page, type Route } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { AGENTES, BOTOES, INBOX, detalhe, mapaGlobal } from '../src/test/autopilotFixtures.ts'

/** Épico 04: o grafo do alpha gerado pelo `autopilot/grafo.py` sobre o registro real (src/test/grafo-alpha.json). */
const GRAFO_ALPHA = JSON.parse(readFileSync(new URL('../src/test/grafo-alpha.json', import.meta.url), 'utf-8'))
const GRAFO_GAMMA = JSON.parse(readFileSync(new URL('../src/test/grafo-gamma.json', import.meta.url), 'utf-8'))

/**
 * Story 03.8 — os fluxos da tela contra uma API FALSA (page.route): nada toca o daemon, o SQLite nem a
 * planilha. Cada teste monta o que a API responderia e confere o que a tela faz com isso.
 */
interface Falsa {
  senha?: string
  pedidos: { url: string; metodo: string; corpo: unknown }[]
  config: { modos: Record<string, string>; tick_segundos: number; pausado: boolean }
  /** 09.2: a cópia da tabela `donos` que o PC guarda; `donosFalha` = a frase com que o PC recusa gravar (sem rede) */
  donos: Record<string, unknown>[]
  donosFalha?: string
}

const ESTADO = {
  versao: 1,
  gerado_em: new Date().toISOString(),
  daemon: { vivo: true, ultimo_tick: new Date().toISOString(), pausado: false, tick_segundos: 60 },
  projetos: [
    { id: 'beta', tipo: 'fila', slug: 'beta', modo: 'autonomo', inativo: null, erro: null, avisos: [],
      contagens: { total: 5, humano: 2, ia: 1, codigo: 0, terceiro: 0, parados: 1, fim: 1 }, rodando: [],
      mais_antigo_dele: null },
    { id: 'alpha', tipo: 'fila', slug: 'alpha', modo: 'pausado', inativo: null, erro: null, avisos: [],
      contagens: { total: 0, humano: 0, ia: 0, codigo: 0, terceiro: 0, parados: 0, fim: 0 }, rodando: [],
      mais_antigo_dele: null },
  ],
}

const PENDENCIAS = {
  arquivo: 'PENDENCIAS.md',
  mtime: Date.now() / 1000,
  secoes: [
    { grupo: '', nivel: 2, prioridade: '🔥', numero: '', titulo: 'Se você só fizer 1 coisa esta semana', projeto: null,
      resumo: '', itens: ['Comprar o certificado A1'],
      linhas: [['1', 'Comprar o certificado A1', '2 min', 'O prazo legal já venceu']] },
    { grupo: '', nivel: 2, prioridade: '🗓️', numero: '', titulo: 'Datas que não são negociáveis', projeto: null,
      resumo: '', itens: [],
      linhas: [['🔴 01/09/2026 — VENCIDA', 'Go-live obrigatório da fatura', 'demo-faturas'], ['15/12/2099', 'Uma data que ainda não chegou', 'garden']] },
    { grupo: 'SEÇÃO B', nivel: 2, prioridade: '🔴', numero: '8', titulo: 'Garden Dashboard — 7 pendências',
      projeto: 'garden-dashboard', resumo: '', itens: ['Deploy do Tier IA'] },
  ],
}

async function apiFalsa(page: Page, opts: { senha?: string } = {}): Promise<Falsa> {
  const f: Falsa = {
    senha: opts.senha,
    pedidos: [],
    config: { modos: { beta: 'autonomo', alpha: 'pausado' }, tick_segundos: 60, pausado: false },
    donos: [],
  }
  let autenticado = !opts.senha
  const json = (route: Route, corpo: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) })

  // só a API: o padrão '**/autopilot/**' pegaria também os módulos do Vite (/src/components/autopilot/…)
  await page.route((u) => u.pathname.startsWith('/autopilot/'), async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const p = url.pathname
    const metodo = req.method()
    const corpo = req.postData() ? (() => { try { return JSON.parse(req.postData() as string) } catch { return req.postData() } })() : null
    if (metodo !== 'GET') f.pedidos.push({ url: p, metodo, corpo })

    if (p === '/autopilot/eventos') {
      return route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'retry: 60000\n\n' })
    }
    if (p === '/autopilot/health') {
      return json(route, { ok: true, versao: 't', token: !!f.senha, autenticado,
        daemon: { vivo: true, ultimo_tick: new Date().toISOString(), pausado: f.config.pausado, tick_segundos: 60 } })
    }
    if (p === '/autopilot/token' && metodo === 'POST') {
      if (req.headers()['x-synkra-token'] !== f.senha) return json(route, { erro: 'senha' }, 401)
      autenticado = true
      return json(route, { ok: true, exigido: true })
    }
    if (!autenticado) return json(route, { erro: 'senha do hub ausente ou errada.' }, 401)
    if (p === '/autopilot/estado') return json(route, ESTADO)
    if (p === '/autopilot/inbox') return json(route, INBOX)
    if (p === '/autopilot/botoes') return json(route, { botoes: BOTOES })
    if (p === '/autopilot/agentes') return json(route, { agentes: AGENTES })
    if (p === '/autopilot/pendencias') return json(route, PENDENCIAS)
    if (p === '/autopilot/config' && metodo === 'GET') {
      return json(route, { ...f.config, senha_ligada: !!f.senha, modos_validos: ['autonomo', 'observar', 'pausado'] })
    }
    if (p === '/autopilot/config' && metodo === 'PUT') {
      const c = corpo as { modos?: Record<string, string>; pausado?: boolean }
      Object.assign(f.config.modos, c.modos ?? {})
      if (c.pausado !== undefined) f.config.pausado = c.pausado
      return json(route, { ...f.config, senha_ligada: !!f.senha, modos_validos: ['autonomo', 'observar', 'pausado'],
        mudou: Object.keys(c.modos ?? {}).map((k) => `modos.${k}`) })
    }
    if (p === '/autopilot/itens/beta/J.011/arquivo/outline') {
      return route.fulfill({ status: 200, contentType: 'text/markdown', body: '# OUTLINE\n| # | Bloco |\n|---|---|\n| 1 | COLD OPEN |' })
    }
    if (p.startsWith('/autopilot/itens/beta/J.011/arquivo/')) return json(route, { erro: 'x' }, 404)
    if (p === '/autopilot/itens/beta/J.011') {
      const d = detalhe()
      return json(route, { ...d, arquivos: d.arquivos.filter((a) => a.nome !== 'revisao') })
    }
    // 09.2: o hub local troca o dono PELO PC (que grava na nuvem): a cópia da tabela, o PUT e o «voltar ao padrão»
    if (p === '/autopilot/donos' && metodo === 'GET') {
      return json(route, { linhas: f.donos, quando: '2026-12-02T14:03:00-03:00', aviso: '', pessoas: [{ id: 'u-person_a', nome: 'Alex' }, { id: 'u-person_b', nome: 'Sam' }] })
    }
    if (p === '/autopilot/donos' && metodo === 'PUT') {
      if (f.donosFalha) return json(route, { erro: f.donosFalha }, 503)
      const c = corpo as { projetos: string[]; etapa: string; dono: string; quem: string | null; prazo_dias: number | null; responsavel: string }
      f.donos = f.donos.filter((l) => !(l.etapa === c.etapa && c.projetos.includes(l.projeto as string)))
      for (const projeto of c.projetos) {
        f.donos.push({ projeto, etapa: c.etapa, dono: c.dono, quem: c.quem, prazo_dias: c.prazo_dias, responsavel: c.responsavel,
          atualizado_por: c.responsavel === 'person_a' ? 'u-person_a' : 'u-person_b', atualizado_em: '2026-12-02T17:05:00Z' })
      }
      return json(route, { ok: true, gravadas: c.projetos.length, copia: true })
    }
    if (p === '/autopilot/donos/padrao' && metodo === 'POST') {
      if (f.donosFalha) return json(route, { erro: f.donosFalha }, 503)
      const c = corpo as { projetos: string[]; etapa: string }
      f.donos = f.donos.filter((l) => !(l.etapa === c.etapa && c.projetos.includes(l.projeto as string)))
      return json(route, { ok: true, copia: true })
    }
    if (p === '/autopilot/projetos/alpha/loop') return json(route, GRAFO_ALPHA)
    if (p === '/autopilot/mapa') {
      return json(route, { gerado_em: new Date().toISOString(), daemon: { vivo: true },
        projetos: mapaGlobal(GRAFO_ALPHA, GRAFO_GAMMA) })
    }
    if (p === '/autopilot/projetos/alpha/itens') return json(route, { projeto: 'alpha', modo: 'observar', itens: [], contagem: {} })
    if (p === '/autopilot/projetos/beta/itens') return json(route, { projeto: 'beta', modo: 'autonomo', itens: [], contagem: {} })
    if (p.startsWith('/autopilot/acoes/')) {
      const nome = p.split('/').pop()
      return json(route, { ok: true, duplicado: false, pedido_id: 1, depois_pedido: null, mensagem: `✅ ${nome} feito`, linhas: [] })
    }
    return json(route, { erro: `rota falsa sem ${p}` }, 404)
  })
  return f
}

test('07.5 quadro: 1 clique no bloco leva ao botão do gate; 2º clique fecha; «Ver tudo» abre todas', async ({ page }) => {
  await apiFalsa(page)
  await page.goto('/')
  // o quadro: 1 bloco por projeto, o mais antigo primeiro (alpha 80 h, depois beta 5 h… gamma 1 h)
  const blocos = page.getByTestId('quadro-inbox').locator('button[data-testid^="bloco-"]')
  await expect(blocos).toHaveCount(3)
  await expect(page.getByTestId('bloco-gamma')).toContainText('1')
  await expect(page.getByTestId('inbox-H.009')).toHaveCount(0)            // lista fechada: nenhuma linha
  await page.getByTestId('bloco-gamma').click()
  await expect(page.getByTestId('inbox-H.009').getByRole('button', { name: 'Escrita final OK' })).toBeVisible()
  await page.getByTestId('bloco-gamma').click()
  await expect(page.getByTestId('inbox-H.009')).toHaveCount(0)
  await page.getByTestId('ver-tudo').click()
  await expect(page.getByTestId('inbox-H.009')).toBeVisible()
  await expect(page.getByTestId('inbox-J.004')).toBeVisible()
  await expect(page.getByTestId('inbox-K.proximo')).toBeVisible()
})

test('07.4 Início: pendência de cara (vencida em vermelho) e Lembretes inteiro clicável → /pendencias', async ({ page }) => {
  await apiFalsa(page)
  await page.goto('/')
  const card = page.getByTestId('pendencia-de-cara')
  await expect(card).toBeVisible()
  await expect(card).toContainText('Se você só fizer 1 coisa esta semana')
  await expect(card).toContainText('Comprar o certificado A1')
  const datas = card.getByTestId('datas-inegociaveis').locator('li')
  await expect(datas.nth(0)).toHaveAttribute('data-vencida', 'sim')
  await expect(datas.nth(0)).toContainText('VENCIDA')
  await expect(datas.nth(1)).toHaveAttribute('data-vencida', 'nao')
  expect(await datas.nth(0).evaluate((el) => getComputedStyle(el).color)).not.toBe(await datas.nth(1).evaluate((el) => getComputedStyle(el).color))
  // o cartão vem antes do Esperando você
  const ordem = await page.evaluate(() => {
    const a = document.querySelector('[data-testid="pendencia-de-cara"]')!
    const b = document.querySelector('section[aria-label="Esperando você"]')!
    return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
  })
  expect(ordem).toBe(true)
  // lembretes: clicar no TEXTO do cartão (não só no título) vai para /pendencias
  const lembretes = page.getByTestId('lembretes')
  await expect(lembretes).toBeVisible()
  await lembretes.scrollIntoViewIfNeeded()
  const li = (await lembretes.locator('li').first().boundingBox())!
  await page.mouse.click(li.x + li.width - 10, li.y + li.height / 2)   // clique de verdade no texto: o link do título cobre o cartão
  await expect(page).toHaveURL(/\/pendencias$/)
})

test('login por senha: a faixa pede, a senha entra, o inbox aparece', async ({ page }) => {
  const f = await apiFalsa(page, { senha: 's3nha' })
  await page.goto('/')
  await expect(page.getByLabel('Senha do hub')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Esperando você' })).toHaveCount(0)
  await page.getByLabel('Senha do hub').fill('errada')
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByText('senha errada')).toBeVisible()
  await page.getByLabel('Senha do hub').fill('s3nha')
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByRole('region', { name: 'Esperando você' })).toBeVisible()
  expect(f.pedidos.filter((p) => p.url === '/autopilot/token')).toHaveLength(2)
})

test('inbox com parada: Relançar manda o botão certo', async ({ page }) => {
  const f = await apiFalsa(page)
  await page.goto('/')
  await page.getByTestId('bloco-beta').click()     // 07.5: a lista abre ao clicar no bloco do projeto
  const linha = page.getByTestId('inbox-J.004')
  await expect(linha).toBeVisible()
  await linha.getByRole('button', { name: 'Relançar' }).click()
  await expect(linha.getByRole('status')).toContainText('Pronto: a parada foi fechada')   // 06.1 R3-8
  expect(f.pedidos.map((p) => [p.url, p.corpo])).toContainEqual(['/autopilot/acoes/relancar', { projeto: 'beta', item: 'J.004' }])
  // a tabela de contagens e o grid antigo continuam abaixo
  await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible()
})

test('item: lê o outline inline e aprova', async ({ page }) => {
  const f = await apiFalsa(page)
  await page.goto('/a/beta/J.011')
  await expect(page.getByRole('heading', { name: 'J.011' })).toBeVisible()
  await expect(page.getByText('COLD OPEN')).toBeVisible()
  await page.getByRole('button', { name: 'Aprovar outline' }).click()
  await expect(page.getByRole('status')).toContainText('Pronto: outline aprovado')   // 06.1 R3-8
  expect(f.pedidos.some((p) => p.url === '/autopilot/acoes/aprovar_outline')).toBe(true)
})

test('agentes: um card por agente', async ({ page }) => {
  await apiFalsa(page)
  await page.goto('/agentes')
  await expect(page.getByRole('heading', { name: 'Agentes' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 3 })).toHaveCount(10)
  await expect(page.getByTestId('agente-estado-agente-0')).toContainText('rodando em')
})

test('pendências: seções na ordem do arquivo, só leitura', async ({ page }) => {
  await apiFalsa(page)
  await page.goto('/pendencias')
  await expect(page.getByRole('heading', { name: 'Pendências', exact: true })).toBeVisible()
  await expect(page.getByText('Comprar o certificado A1')).toBeVisible()
  await expect(page.getByText('Garden Dashboard — 7 pendências')).toBeVisible()
  await expect(page.getByRole('button', { name: /salvar|marcar/i })).toHaveCount(0)
})

test('ajustes: muda o modo e a API devolve o novo', async ({ page }) => {
  const f = await apiFalsa(page)
  await page.goto('/settings')
  const sel = page.getByLabel('Modo de beta')
  await expect(sel).toHaveValue('autonomo')
  await sel.selectOption('observar')
  await expect(page.getByText('salvo: modos.beta')).toBeVisible()
  await expect(sel).toHaveValue('observar')
  expect(f.pedidos).toContainEqual({ url: '/autopilot/config', metodo: 'PUT', corpo: { modos: { beta: 'observar' } } })
})

test('celular (390 px): uma coluna, botão com 44 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await apiFalsa(page)
  await page.goto('/')
  // quadro em 2 colunas no celular, sem estourar a largura
  const colunas = await page.getByTestId('quadro-inbox').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
  expect(colunas).toBe(2)
  await page.getByTestId('bloco-beta').click()
  const botao = page.getByTestId('inbox-J.011').getByRole('link', { name: /Ler o outline e aprovar/ })   // 06.1 R3-5: ler antes de aprovar
  await expect(botao).toBeVisible()
  const caixa = await botao.boundingBox()
  expect(caixa?.height ?? 0).toBeGreaterThanOrEqual(44)
  const largura = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(largura).toBeLessThanOrEqual(390)
})

test('mapa do loop: desenha o registro, mostra as fichas e a ficha leva ao item', async ({ page }) => {
  await apiFalsa(page)
  await page.goto('/a/alpha')
  const mapa = page.getByTestId('loop-map')
  await expect(mapa).toBeVisible()
  await expect(mapa.locator('[data-no]')).toHaveCount(GRAFO_ALPHA.nos.length)
  await expect(mapa.locator('[data-ficha="K.007"]')).toBeVisible()
  await expect(mapa.locator('[data-grupo="concluido"]')).toContainText('×5')
  // clique no nó: a lista daquele nó aparece abaixo do mapa
  await mapa.locator('[data-no="roteiro.aprovar"]').click()
  await expect(page.getByTestId('lista-do-no')).toContainText('K.004')
  // 09.2: o clique na etapa também abre o menu de dono (Esc fecha)
  await expect(page.getByTestId('menu-dono')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('menu-dono')).toHaveCount(0)
  // clique na ficha: a tela do item
  await mapa.locator('[data-ficha="K.005"]').click()
  await expect(page).toHaveURL(/\/a\/alpha\/K\.005$/)
})

// ── 04.3: interação e responsivo ──

/** Largura que sobra para os lados: 0 = nada rola de lado (nem a página nem o quadro do mapa). */
async function rolagemLateral(page: Page): Promise<number> {
  return page.evaluate(() => {
    const doc = document.documentElement.scrollWidth - document.documentElement.clientWidth
    const quadro = document.querySelector('[data-layout]')
    const q = quadro ? quadro.scrollWidth - quadro.clientWidth : 0
    return Math.max(doc, q, 0)
  })
}

test('mapa a 1280 px: inteiro, sem rolar de lado; hover mostra a dica da ficha', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await apiFalsa(page)
  await page.goto('/a/alpha')
  await expect(page.locator('[data-layout="linha"]')).toBeVisible()
  const mapa = page.getByTestId('loop-map')
  await expect(mapa.locator('[data-no]')).toHaveCount(GRAFO_ALPHA.nos.length)
  expect(await rolagemLateral(page)).toBe(0)
  const cardW = Number(await mapa.getAttribute('data-card-w'))
  expect(cardW).toBeGreaterThanOrEqual(83)
  // passar o mouse na ficha: título, etapa, desde
  await mapa.locator('[data-ficha="K.007"]').hover()
  const dica = page.getByTestId('dica-ficha')
  await expect(dica).toContainText('K.007')
  await expect(dica).toContainText('rodando')
  await page.mouse.move(5, 5)
  await expect(dica).toHaveCount(0)
})

test('09.2 · hub local: trocar o dono pelo menu grava pelo PC; sem rede o menu diz que não deu', async ({ page }) => {
  const f = await apiFalsa(page)
  await page.goto('/a/alpha')
  const mapa = page.getByTestId('loop-map')
  await expect(mapa).toBeVisible()
  await mapa.locator('[data-no="roteiro.aprovar"]').click()
  const menu = page.getByTestId('menu-dono')
  await expect(menu.getByTestId('menu-dono-atual')).toContainText('Dono agora: Alex')
  await expect(menu.getByTestId('menu-responsavel')).toHaveValue('person_a') // o hub local é o PC do Alex
  await expect(menu.getByTestId('menu-sem-auto')).toContainText('Automático não vale aqui')
  await expect(menu.getByTestId('menu-escopo')).toContainText('os 6 canais') // a lista vem do mapa do registro

  // sem rede: o PC recusa e a frase aparece; nada é dado como trocado
  f.donosFalha = 'Sem conexão com a nuvem: a troca não foi gravada.'
  await menu.getByLabel('Sam').check()
  await menu.getByTestId('menu-salvar').click()
  await expect(menu.getByTestId('menu-erro')).toHaveText('Sem conexão com a nuvem: a troca não foi gravada.')
  await expect(menu.getByTestId('menu-gravado')).toHaveCount(0)
  expect(f.donos).toHaveLength(0)

  // com rede: grava (uma linha por projeto, só os campos combinados) e o mapa já mostra o dono novo
  f.donosFalha = undefined
  await menu.getByTestId('menu-responsavel').selectOption('person_b') // no hub local quem grava é a pessoa escolhida em «quem está trocando»
  await menu.getByTestId('menu-salvar').click()
  await expect(menu.getByTestId('menu-gravado')).toBeVisible()
  expect(f.pedidos.filter((p) => p.metodo === 'PUT').at(-1)?.corpo).toEqual({
    projetos: ['alpha'],
    etapa: 'roteiro.aprovar',
    dono: 'person_b',
    quem: null,
    prazo_dias: null,
    responsavel: 'person_b',
  })
  await menu.getByTestId('menu-fechar').click()
  await expect(mapa.locator('[data-no="roteiro.aprovar"]').locator('text').last()).toContainText('Sam')
  await expect(mapa.locator('[data-no="roteiro.aprovar"]')).toHaveAttribute('data-trocado', '')

  // «Voltar ao padrão»
  await mapa.locator('[data-no="roteiro.aprovar"]').click()
  await expect(page.getByTestId('menu-dono-trocado')).toContainText('trocado por Sam')
  await page.getByTestId('menu-padrao').click()
  await expect(page.getByTestId('menu-gravado')).toBeVisible()
  await page.getByTestId('menu-fechar').click()
  expect(f.donos).toHaveLength(0)
  await expect(mapa.locator('[data-no="roteiro.aprovar"]').locator('text').last()).toContainText('Alex')
})

test('09.3 · hub local: «Com terceiros» no Início (item, com quem, há quantos dias, prazo) e «Cobrar» na lista de quem cobra', async ({ page }) => {
  await apiFalsa(page)
  // o PC já trouxe a lista: um terceiro dentro do prazo, um sem prazo e um vencido (que também é «Cobrar» do responsável)
  const cobrar = INBOX.grupos[0].etapas[0].itens[0]
  const comCobranca = {
    ...INBOX,
    com_terceiros: [
      { projeto: 'alpha', item: 'K.004', etapa: 'roteiro.aprovar', rotulo: 'Aprovar o outline', titulo: 'Os 10 rios', quem: 'Ana (edição)',
        desde: null, dias: 8, prazo_dias: 5, vencido: true, responsavel: 'person_a' },
      { projeto: 'gamma', item: 'H.009', etapa: 'roteiro.otimizar', rotulo: 'Otimizar a escrita final', titulo: '', quem: 'o locutor (freelancer)',
        desde: null, dias: 3, prazo_dias: null, vencido: false, responsavel: 'person_a' },
    ],
    grupos: [
      { ...INBOX.grupos[0], etapas: [{ ...INBOX.grupos[0].etapas[0], itens: [{ ...cobrar, cobranca: { quem: 'Ana (edição)', dias: 8, prazo_dias: 5, responsavel: 'person_a' } }] }] },
      ...INBOX.grupos.slice(1),
    ],
  }
  await page.route((u) => u.pathname === '/autopilot/inbox', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(comCobranca) }),
  )
  await page.goto('/')
  const lista = page.getByTestId('com-terceiros')
  await expect(lista).toBeVisible()
  await expect(lista.getByRole('heading')).toContainText('Com terceiros 2')
  await expect(page.getByTestId('com-terceiro-K.004-linha')).toHaveText('com Ana (edição) · há 8 dias em «Aprovar o outline» · prazo de 5 dias')
  await expect(page.getByTestId('com-terceiro-K.004-vencido')).toContainText('«Cobrar Ana (edição)» está na lista de Alex')
  await expect(page.getByTestId('com-terceiro-H.009-linha')).toContainText('sem prazo (sem cobrança)')
  await expect(page.getByTestId('com-terceiro-H.009-vencido')).toHaveCount(0)
  // a cobrança entra na lista de quem cobra, com o texto
  await page.getByTestId('ver-tudo').click()
  await expect(page.getByTestId(`cobrar-${cobrar.item}`)).toContainText(`Cobrar Ana (edição): ${cobrar.item}`)
  // celular: a lista cabe sem rolar de lado
  await page.setViewportSize({ width: 390, height: 800 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('mapa: os 3 cliques — ficha abre o item, nó abre a lista, «×N» abre a lista', async ({ page }) => {
  await apiFalsa(page)
  await page.goto('/a/alpha')
  const mapa = page.getByTestId('loop-map')
  await mapa.locator('[data-grupo="concluido"]').click()
  await expect(page.getByTestId('lista-do-no').locator('li')).toHaveCount(5)
  await mapa.locator('[data-no="montagem.parada"]').click()
  await expect(page.getByTestId('lista-do-no')).toContainText('K.006')
  await page.keyboard.press('Escape') // 09.2: o clique na etapa abre o menu de dono
  await mapa.locator('[data-ficha="K.003-S1"]').click()
  await expect(page).toHaveURL(/\/a\/alpha\/K\.003-S1$/)
})

test('filtros do mapa: só parados / só os meus / só rodando, na URL', async ({ page }) => {
  await apiFalsa(page)
  await page.goto('/a/alpha')
  const mapa = page.getByTestId('loop-map')
  await page.getByTestId('filtro-parados').click()
  await expect(page).toHaveURL(/\?ver=parados$/)
  await expect(mapa.locator('[data-ficha]')).toHaveCount(1)
  await expect(mapa.locator('[data-ficha="K.006"]')).toBeVisible()
  await expect(mapa.locator('[data-no="roteiro.aprovar"]')).toHaveAttribute('data-apagado', '')
  // a URL guarda o filtro: recarregar abre igual
  await page.reload()
  await expect(page.getByTestId('filtro-parados')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('loop-map').locator('[data-ficha]')).toHaveCount(1)
  await page.getByTestId('filtro-meus').click()
  await expect(page).toHaveURL(/\?ver=meus$/)
  const meus = GRAFO_ALPHA.fichas.filter((f: { dele: boolean }) => f.dele).map((f: { item: string }) => f.item)
  for (const i of meus) await expect(page.getByTestId('loop-map').locator(`[data-ficha="${i}"]`)).toBeVisible()
  await expect(page.getByTestId('loop-map').locator('[data-ficha="K.007"]')).toHaveCount(0)
  await page.getByTestId('filtro-rodando').click()
  await expect(page.getByTestId('loop-map').locator('[data-ficha]')).toHaveCount(1)
  await expect(page.getByTestId('loop-map').locator('[data-ficha="K.007"]')).toBeVisible()
  // clicar de novo desliga
  await page.getByTestId('filtro-rodando').click()
  await expect(page).not.toHaveURL(/ver=/)
})

test('mapa a 390 px: em coluna, sem rolar de lado, sem perder ficha; toque longo mostra a dica', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await apiFalsa(page)
  await page.goto('/a/alpha')
  const mapa = page.getByTestId('loop-map-coluna')
  await expect(mapa).toBeVisible()
  await expect(page.getByTestId('loop-map')).toHaveCount(0)
  await expect(mapa.locator('[data-no]')).toHaveCount(GRAFO_ALPHA.nos.length)
  expect(await rolagemLateral(page)).toBe(0)
  // toda ficha está no mapa: visível ou contada num «×N»
  const visiveis = await mapa.locator('[data-ficha]').count()
  const grupos = await mapa.locator('[data-grupo]').allTextContents()
  const escondidas = grupos.reduce((s, t) => s + Number(t.replace('×', '')), 0) - grupos.length * 5
  expect(visiveis + escondidas).toBe(GRAFO_ALPHA.fichas.length)
  // fluxo de cima para baixo: «Falta título» acima de «No ar»
  const topo = async (id: string) => (await mapa.locator(`[data-no="${id}"]`).boundingBox())!.y
  expect(await topo('titulo')).toBeLessThan(await topo('concluido'))
  // ramo recolhível: recolher esconde as etapas, o resumo continua dizendo que há item ali
  const short = mapa.locator('[data-ramo="short"]')
  await expect(short.locator('[data-no="short.ok"]')).toBeVisible()
  await short.locator('summary').click()
  await expect(short.locator('[data-no="short.ok"]')).toBeHidden()
  await expect(short.locator('[data-resumo-ramo]')).toContainText('1 item')
  await short.locator('summary').click()
  // toque longo: a dica aparece e o item NÃO abre
  const ficha = mapa.locator('[data-ficha="K.007"]')
  await ficha.scrollIntoViewIfNeeded()
  const b = (await ficha.boundingBox())!
  const toque = { pointerType: 'touch', isPrimary: true, clientX: b.x + 5, clientY: b.y + 5, bubbles: true }
  await ficha.dispatchEvent('pointerdown', toque)
  await page.waitForTimeout(600)
  await ficha.dispatchEvent('pointerup', toque)
  await ficha.dispatchEvent('click')
  const dica = page.getByTestId('dica-ficha')
  await expect(dica).toContainText('K.007')
  await expect(page).toHaveURL(/\/a\/alpha$/)
  // o link da dica abre o item
  await dica.getByRole('link', { name: /abrir o item/ }).click()
  await expect(page).toHaveURL(/\/a\/alpha\/K\.007$/)
})

// ── 04.4: visão global ──

test('visão global: abre pelo topo, mostra os projetos e o mini-mapa leva ao mapa cheio', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await apiFalsa(page)
  await page.goto('/')
  // exact: com dados de exemplo mais cheios, o cartão do Quick Launchers («… TABELA DE PORTAS») também casa com «Mapa»
  await page.getByRole('link', { name: 'Mapa', exact: true }).click()
  await expect(page).toHaveURL(/\/mapa$/)
  await expect(page.getByRole('heading', { name: 'Mapa', exact: true })).toBeVisible()
  await expect(page.getByTestId(/^mapa-card-/)).toHaveCount(9)
  // o com mais paradas primeiro; o pausado por último
  await expect(page.getByTestId(/^mapa-card-/).first()).toHaveAttribute('data-testid', 'mapa-card-omega')
  await expect(page.getByTestId(/^mapa-card-/).last()).toHaveAttribute('data-testid', 'mapa-card-kappa')
  expect(await rolagemLateral(page)).toBe(0)
  await page.getByTestId('mapa-card-alpha').click()
  await expect(page).toHaveURL(/\/a\/alpha$/)
  await expect(page.getByTestId('loop-map')).toBeVisible()
})

test('visão global: Cmd-K «Mapa» abre; a 390 px fica em uma coluna sem rolar de lado', async ({ page }) => {
  await apiFalsa(page)
  await page.goto('/agentes')
  await expect(page.getByTestId('agente-estado-agente-0')).toBeVisible()
  await page.keyboard.press('Control+k')
  await page.getByPlaceholder('Buscar projetos, links, tasks…').fill('mapa')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/mapa$/)
  await expect(page.getByTestId(/^mapa-card-/)).toHaveCount(9)
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await rolagemLateral(page)).toBe(0)
  const a = (await page.getByTestId('mapa-card-alpha').boundingBox())!
  const b = (await page.getByTestId('mapa-card-delta').boundingBox())!
  expect(Math.abs(a.x - b.x)).toBeLessThan(1)
})

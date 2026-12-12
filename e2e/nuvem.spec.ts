import { expect, test, type Page } from '@playwright/test'

/**
 * Modo nuvem (story 08.4) com o Supabase de mentira e dados de exemplo (`npm run e2e:nuvem`, porta 5275):
 * entrar, ver o Início, clicar um botão e ver «na fila». Em TODOS os testes vigia-se que nenhum pedido sai
 * para /api nem /autopilot (o hub local).
 */

const SENHA = 'senha-certa-123'
const PASTA_FOTOS = process.env.SYNKRA_FOTOS_NUVEM

function vigiar(page: Page) {
  const proibidos: string[] = []
  page.on('request', (r) => {
    const { pathname } = new URL(r.url())
    if (/^\/(api|autopilot)(\/|$)/.test(pathname)) proibidos.push(`${r.method()} ${pathname}`)
  })
  return proibidos
}

async function entrar(page: Page, email = 'person_b@exemplo.com') {
  await page.goto('/')
  await page.getByLabel('E-mail').fill(email)
  await page.getByLabel('Senha').fill(SENHA)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
}

/** Espera os movimentos da tela ACABAREM (o framer-motion reposiciona os cards quando chega o inbox): os retângulos de
 *  cards e títulos iguais em 10 quadros seguidos — nunca um tempo fixo. Sem isto a foto pega cards no meio do deslize. */
async function esperarAssentar(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const ler = () =>
          [...document.querySelectorAll('[data-testid^="card-"], h1, h2, h3, svg[data-testid="loop-map"] g')]
            .map((e) => {
              const r = e.getBoundingClientRect()
              return `${r.x.toFixed(2)},${r.y.toFixed(2)},${r.width.toFixed(2)},${r.height.toFixed(2)},${getComputedStyle(e).opacity}`
            })
            .join('|')
        let ultimo = ''
        let iguais = 0
        const passo = () => {
          const agora = ler()
          iguais = agora === ultimo ? iguais + 1 : 0
          ultimo = agora
          if (iguais >= 10) resolve()
          else requestAnimationFrame(passo)
        }
        requestAnimationFrame(passo)
      }),
  )
}

async function semRolagemDeLado(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

const cruza = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1

test('tela «Entrar»: e-mail e senha, «esqueci a senha» manda falar com o Alex', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 375, height: 760 })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible()
  await expect(page.getByLabel('E-mail')).toBeVisible()
  await expect(page.getByLabel('Senha')).toBeVisible()
  // cabe em 375 px sem rolagem horizontal
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.getByRole('button', { name: 'Esqueci a senha' }).click()
  await expect(page.getByTestId('esqueci-senha')).toContainText('Fale com o Alex')
  if (PASTA_FOTOS) await page.screenshot({ path: `${PASTA_FOTOS}/login-375.png`, fullPage: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  if (PASTA_FOTOS) await page.screenshot({ path: `${PASTA_FOTOS}/login-1280.png` })
  expect(proibidos).toEqual([])
})

test('senha errada mostra uma frase simples e continua na entrada', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('E-mail').fill('person_b@exemplo.com')
  await page.getByLabel('Senha').fill('errada')
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('E-mail ou senha incorretos.')
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible()
})

test('conta que entrou mas não foi liberada vê o aviso e pode sair', async ({ page }) => {
  await entrar(page, 'visitante@exemplo.com')
  await expect(page.getByRole('heading', { name: /ainda não foi liberada/ })).toBeVisible()
  await page.getByRole('button', { name: 'Sair', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible()
})

test('entrar, ver o Início, clicar um botão e ver «na fila» — sem tocar em /api nem /autopilot', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await entrar(page)
  await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible()
  await expect(page.getByTestId('pessoa-logada')).toHaveText('Sam')
  // PC ligado e lendo: nenhuma faixa de aviso
  await expect(page.getByTestId('faixa-pc-fora')).toHaveCount(0)
  // 08.5: o Início abre na lista de quem entrou
  const secao = page.getByRole('region', { name: 'Esperando você' })
  await expect(secao).toBeVisible()
  await expect(page.getByTestId('visao-person_b')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('quadro-inbox')).toBeVisible()
  if (PASTA_FOTOS) {
    await esperarAssentar(page)
    await page.screenshot({ path: `${PASTA_FOTOS}/inicio-1280.png` })
  }

  // ela olha a lista do Alex («Esperando Alex») e tem os mesmos botões dele
  await page.getByTestId('visao-person_a').click()
  await expect(page.getByRole('region', { name: 'Esperando Alex' })).toBeVisible()
  await page.getByTestId('quadro-inbox').getByText('gamma').first().click()
  const lista = page.getByTestId('lista-gamma')
  await expect(lista).toContainText('Cycling in country X')
  await lista.getByRole('button', { name: 'Escrita final OK' }).click()
  // 08.3: a escrita final é uma aprovação guardada — o texto é «Aprovado, esperando o PC» (nunca «feito» antes de o PC confirmar)
  await expect(lista.getByRole('button', { name: /Escrita final OK · Aprovado, esperando o PC/ })).toBeDisabled()
  await expect(page.getByTestId('pedidos-H.009')).toContainText('Aprovado, esperando o PC')
  // a frase de sucesso só aparece depois de «feito» (o PC de mentira leva ~7 s)
  await expect(page.getByText(/Pronto: escrita final marcada/)).toHaveCount(0)
  // («executando» dura 3 s e a tela pergunta de 5 em 5 s: pode não ser vista; o que não pode é pular direto de «na fila» para o fim sem passar por aqui)
  await expect(page.getByTestId('pedidos-H.009')).toContainText(/executando|feito/, { timeout: 15_000 })
  await expect(page.getByTestId('pedidos-H.009')).toContainText('feito', { timeout: 15_000 })
  await expect(page.getByTestId('pedidos-H.009')).toContainText('Pronto: escrita final marcada')
  expect(proibidos).toEqual([])
})

test('aprovar com o PC DESLIGADO: «Aprovado, esperando o PC», continua depois de recarregar e a outra pessoa também vê', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/?pc=desligado')
  await page.getByLabel('E-mail').fill('person_a@exemplo.com')
  await page.getByLabel('Senha').fill(SENHA)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page.getByTestId('faixa-pc-fora')).toContainText(/o PC do Alex está desligado ou sem internet/)
  const ver = page.getByTestId('ver-tudo')
  await ver.click() // a lista abre recolhida: «Ver tudo» mostra o gamma
  const cartao = page.getByTestId('inbox-H.009')
  await cartao.getByRole('button', { name: 'Escrita final OK' }).click()
  await expect(page.getByTestId('pedidos-H.009')).toContainText('Aprovado, esperando o PC')
  await expect(page.getByTestId('pedidos-H.009')).toContainText('mesmo com o PC desligado')
  // o PC está desligado: passa o tempo em que o PC de mentira teria terminado e NADA vira «feito»
  await page.waitForTimeout(9_000)
  await expect(page.getByTestId('pedidos-H.009')).not.toContainText('feito')
  await expect(page.getByText(/Pronto: escrita final marcada/)).toHaveCount(0)
  if (PASTA_FOTOS) await page.screenshot({ path: `${PASTA_FOTOS}/aprovado-esperando-pc-1280.png` })

  // recarrega a página: o pedido vem do banco e continua «Aprovado, esperando o PC»
  await page.reload()
  await expect(page.getByTestId('faixa-pc-fora')).toBeVisible()
  const ver2 = page.getByTestId('ver-tudo')
  await ver2.click() // a lista abre recolhida: «Ver tudo» mostra o gamma
  await expect(page.getByTestId('inbox-H.009').getByRole('button', { name: /Escrita final OK · Aprovado, esperando o PC/ })).toBeDisabled()
  await expect(page.getByTestId('pedidos-H.009')).toContainText('Aprovado, esperando o PC')

  // a outra pessoa entra e também vê que está guardado (e de quem foi)
  await page.getByRole('button', { name: 'Sair', exact: true }).click()
  await page.getByLabel('E-mail').fill('person_b@exemplo.com')
  await page.getByLabel('Senha').fill(SENHA)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.getByTestId('visao-person_a').click()
  const ver3 = page.getByTestId('ver-tudo')
  await ver3.click() // a lista abre recolhida: «Ver tudo» mostra o gamma
  await expect(page.getByTestId('pedidos-H.009')).toContainText('Aprovado, esperando o PC')
  await expect(page.getByTestId('pedidos-H.009')).toContainText('pedido de Alex')
  expect(proibidos).toEqual([])
})

test('aprovar o outline com o PC desligado: o botão espera o texto aparecer e o pedido fica guardado', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/?pc=desligado')
  await page.getByLabel('E-mail').fill('person_a@exemplo.com')
  await page.getByLabel('Senha').fill(SENHA)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible()
  await page.goto('/a/beta/J.011')
  await expect(page.getByText('Abertura: o Reno como espinha do país')).toBeVisible()
  const aprovar = page.getByRole('button', { name: /^Aprovar outline/ })
  await expect(aprovar).toBeEnabled() // só liga depois de o texto do outline aparecer (a prova nasce dele)
  await aprovar.click()
  await expect(page.getByTestId('pedidos-J.011')).toContainText('Aprovado, esperando o PC')
  await page.reload()
  await expect(page.getByTestId('pedidos-J.011')).toContainText('Aprovado, esperando o PC')
  await expect(page.getByRole('button', { name: /^Aprovar outline · Aprovado, esperando o PC/ })).toBeDisabled()
  expect(proibidos).toEqual([])
})

test('no celular (375 px) o Início cabe e a faixa de pessoa e o botão «Sair» aparecem', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 375, height: 800 })
  await entrar(page)
  await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sair', exact: true })).toBeVisible()
  if (PASTA_FOTOS) await page.screenshot({ path: `${PASTA_FOTOS}/inicio-375.png`, fullPage: true })
  expect(proibidos).toEqual([])
})

test('PC desligado: a faixa diz há quantos minutos a produção foi lida', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 375, height: 800 })
  await page.goto('/?pc=desligado')
  await page.getByLabel('E-mail').fill('person_b@exemplo.com')
  await page.getByLabel('Senha').fill(SENHA)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  const faixa = page.getByTestId('faixa-pc-fora')
  await expect(faixa).toContainText(/Produção lida há 2\d min — o PC do Alex está desligado ou sem internet/)
  // e o site abre mesmo assim, com a última leitura
  await expect(page.getByRole('region', { name: 'Esperando você' })).toBeVisible()
  if (PASTA_FOTOS) await page.screenshot({ path: `${PASTA_FOTOS}/inicio-pc-desligado-375.png`, fullPage: true })
  expect(proibidos).toEqual([])
})

test('PC que nunca enviou nada: «o PC ainda não enviou nada»', async ({ page }) => {
  await page.goto('/?pc=semenvio')
  await page.getByLabel('E-mail').fill('person_b@exemplo.com')
  await page.getByLabel('Senha').fill(SENHA)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page.getByTestId('faixa-sem-envio')).toContainText('O PC ainda não enviou nada')
})

test('links: os da tabela abrem direto; sem linha «indisponível online» e «abrir» cai no pedido ao PC; recarregar mantém o login', async ({ page }) => {
  const proibidos = vigiar(page)
  await entrar(page)
  await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible()
  await page.goto('/links')
  // os 2 links de projeto que têm linha na tabela abrem; o que não tem (Pasta de mapas) fica «indisponível online»
  await expect(page.getByRole('link', { name: /Planilha de roteiros/ })).toHaveAttribute('href', /^https:\/\/docs\.google\.com\/spreadsheets\//)
  await expect(page.getByRole('link', { name: /Roteiro do país X/ })).toHaveAttribute('href', /^https:\/\/docs\.google\.com\/document\//)
  await expect(page.getByTestId('link-indisponivel').first()).toContainText('link indisponível online')
  expect(await page.locator('a[href^="http"]').count()).toBe(2)
  await page.goto('/a/beta/J.011') // rota direta (o servidor entrega o index.html; o app abre o item)
  await expect(page.getByText('Os 10 rios mais longos do país').first()).toBeVisible()
  // a planilha tem linha na tabela: abre direto; o painel local é «só no PC»; o Doc do roteiro (sem linha) abre pelo pedido
  await expect(page.getByTestId('link-planilha').first()).toHaveAttribute('href', /^https:\/\/docs\.google\.com\/spreadsheets\//)
  await expect(page.getByTestId('so-no-pc').first()).toContainText('só no PC')
  await page.getByRole('button', { name: /abrir/ }).first().click()
  await expect(page.getByText(/na fila/).first()).toBeVisible()
  await expect(page.getByRole('link', { name: /abrir agora/ })).toBeVisible({ timeout: 20_000 })
  const href = await page.getByRole('link', { name: /abrir agora/ }).getAttribute('href')
  expect(href).toMatch(/^https:\/\//)
  expect(proibidos).toEqual([])
})

test('link permanente abre com o PC DESLIGADO: sem pedido ao PC, em nova aba, e sair apaga os endereços', async ({ page, context }) => {
  const proibidos = vigiar(page)
  await page.goto('/?pc=desligado')
  await page.getByLabel('E-mail').fill('person_a@exemplo.com')
  await page.getByLabel('Senha').fill(SENHA)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page.getByTestId('faixa-pc-fora')).toContainText(/o PC do Alex está desligado ou sem internet/)
  const ver = page.getByTestId('ver-tudo')
  await ver.click() // espera o botão (a lista chega depois da faixa: o `isVisible()` de antes corria contra ela)
  const doc =page.getByTestId('inbox-H.009').getByTestId('link-doc_roteiro')
  await expect(doc).toHaveAttribute('href', 'https://docs.google.com/document/d/exemplo-roteiro-pais-x/edit')
  await expect(doc).toHaveAttribute('target', '_blank')
  await expect(doc).toHaveAttribute('rel', 'noopener noreferrer')
  // abre de verdade numa aba nova, sem pedir nada ao PC (nenhum pedido «na fila»)
  await context.route('https://docs.google.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: 'ok' })) // nada vai à internet
  const [nova] = await Promise.all([context.waitForEvent('page'), doc.click()])
  expect(nova.url()).toContain('docs.google.com')
  await nova.close()
  await expect(page.getByText(/na fila/)).toHaveCount(0)
  // sair apaga o que veio da tabela: ao entrar de novo, o link só volta depois de ler outra vez
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Sair desta conta' }).click()
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible()
  expect(await page.content()).not.toContain('exemplo-roteiro-pais-x')
  expect(proibidos).toEqual([])
})

test('Ajustes: o que só existe no PC diz «só no PC»; sair apaga a leitura da tela', async ({ page }) => {
  const proibidos = vigiar(page)
  await entrar(page)
  await page.goto('/settings')
  await expect(page.getByTestId('so-no-pc').first()).toContainText('só no PC')
  await expect(page.getByRole('button', { name: /Pausar o daemon/ })).toBeVisible()
  await page.getByRole('button', { name: 'Sair desta conta' }).click()
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible()
  await expect(page.getByText('Esperando você')).toHaveCount(0)
  // nada da leitura ficou guardado no navegador
  const guardado = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))
  expect(guardado).not.toMatch(/rios mais longos|Projeto Beta|escrita_final_ok/)
  expect(proibidos).toEqual([])
})

// ───────────────────────── story 08.5: «Esperando você» por pessoa + visão da empresa ─────────────────────────

test('08.5 · a Sam abre na lista dela: instrução do `espera` e links (a planilha abre pela tabela)', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await entrar(page)
  await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible()
  await expect(page.getByTestId('seletor-visao')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Esperando você' }).getByRole('heading', { level: 2 })).toContainText('Esperando você 3')
  await page.getByTestId('ver-tudo').click()
  const edicao = page.getByTestId('inbox-O.003')
  await expect(edicao.getByTestId('espera-O.003')).toContainText('a sócia juntar as 3 partes')
  // a planilha dela abre pela tabela `links` (decisão de projeto), com o PC ligado ou não
  await expect(edicao.getByTestId('link-planilha')).toHaveAttribute('href', /^https:\/\/docs\.google\.com\/spreadsheets\//)
  const narracao = page.getByTestId('inbox-O.002')
  await expect(narracao.getByTestId('link-planilha')).toContainText('ainda não foi enviado') // sem linha ainda: nada de «só no PC»
  await expect(narracao.getByTestId('espera-O.002')).toContainText('o locutor gravar a narração; a sócia cortar em 3 partes')
  const post = page.getByTestId('inbox-K-P-0012')
  await expect(post).toContainText('Escreva SIM ou NÃO na col J')
  await expect(post.getByTestId('link-studio')).toBeVisible() // o Studio abre pelo pedido ao PC
  // o que é da memória do Alex não aparece na lista dela
  await expect(page.getByTestId('so-do-person_a')).toBeVisible()
  await expect(page.getByText('Próximas ações')).toHaveCount(0)
  await expect(page.getByText('Se você só fizer 1 coisa')).toHaveCount(0)
  if (PASTA_FOTOS) {
    await esperarAssentar(page)
    await page.screenshot({ path: `${PASTA_FOTOS}/inicio-person_b-1280.png` })
  }
  expect(proibidos).toEqual([])
})

test('08.5 · «Empresa»: tudo, agrupado por pessoa, com as contagens (Alex + Sam + terceiros)', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await entrar(page)
  await page.getByTestId('visao-empresa').click()
  await expect(page.getByRole('region', { name: 'Esperando na empresa' })).toBeVisible()
  await expect(page.getByTestId('empresa-contagem')).toHaveText(/^8 itens esperam alguém: Alex 4 \+ Sam 3 \+ terceiros 1/)
  await expect(page.getByTestId('empresa-person_a').getByRole('heading', { level: 3 })).toHaveText('Alex 4')
  await expect(page.getByTestId('empresa-person_b').getByRole('heading', { level: 3 })).toHaveText('Sam 3')
  // 09.3: os terceiros não têm mais coluna própria — «Com terceiros» é o único lugar (a contagem «terceiros 1» acima não mudou)
  await expect(page.getByTestId('empresa-terceiro')).toHaveCount(0)
  await expect(page.getByTestId('com-terceiros').getByRole('heading', { level: 3 })).toHaveText('Com terceiros 1')
  if (PASTA_FOTOS) {
    await esperarAssentar(page)
    await page.screenshot({ path: `${PASTA_FOTOS}/inicio-empresa-1280.png` })
  }
  for (const d of ['person_a', 'person_b']) await page.getByTestId(`${d}-ver-tudo`).click()
  // cada item aparece uma vez
  const ids = await page.locator('[data-testid^="inbox-"]:not([data-testid="inbox-empresa"])').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
  expect(ids).toHaveLength(8)
  expect(new Set(ids).size).toBe(8)
  await expect(page.getByTestId('empresa-person_b').getByTestId('inbox-O.002')).toBeVisible()
  await expect(page.getByTestId('com-terceiros').getByTestId('inbox-O.005')).toBeVisible()
  expect(proibidos).toEqual([])
})

test('08.5 · o Alex abre na lista dele, com os avisos dele; a escolha lembrada some num login novo', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await entrar(page, 'person_a@exemplo.com')
  await expect(page.getByTestId('visao-person_a')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('region', { name: 'Esperando você' }).getByRole('heading', { level: 2 })).toContainText('Esperando você 4')
  await expect(page.getByText('Próximas ações')).toBeVisible() // os avisos de prazo são da memória dele
  if (PASTA_FOTOS) {
    await esperarAssentar(page)
    await page.screenshot({ path: `${PASTA_FOTOS}/inicio-person_a-1280.png` })
  }
  // lembra a escolha ao recarregar (mesma sessão)…
  await page.getByTestId('visao-person_b').click()
  await expect(page.getByRole('region', { name: 'Esperando Sam' })).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('visao-person_b')).toHaveAttribute('aria-pressed', 'true')
  // …mas um login novo começa na lista da própria pessoa
  await page.getByRole('button', { name: 'Sair', exact: true }).click()
  await page.getByLabel('E-mail').fill('person_a@exemplo.com')
  await page.getByLabel('Senha').fill(SENHA)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page.getByTestId('visao-person_a')).toHaveAttribute('aria-pressed', 'true')
  expect(proibidos).toEqual([])
})

test('08.5 · celular (375 px): as três listas cabem, sem rolar de lado', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await entrar(page)
  await expect(page.getByTestId('seletor-visao')).toBeVisible()
  for (const [v, foto] of [['person_b', 'person_b'], ['person_a', 'person_b-olhando-person_a'], ['empresa', 'empresa']] as const) {
    await page.getByTestId(`visao-${v}`).click()
    await expect(page.getByTestId(`visao-${v}`)).toHaveAttribute('aria-pressed', 'true')
    await semRolagemDeLado(page)
    if (PASTA_FOTOS) {
      await esperarAssentar(page)
      await page.screenshot({ path: `${PASTA_FOTOS}/inicio-${foto}-375.png`, fullPage: true })
    }
  }
  // o Alex, com a lista dele
  await page.getByRole('button', { name: 'Sair', exact: true }).click()
  await page.getByLabel('E-mail').fill('person_a@exemplo.com')
  await page.getByLabel('Senha').fill(SENHA)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page.getByTestId('visao-person_a')).toHaveAttribute('aria-pressed', 'true')
  await semRolagemDeLado(page)
  if (PASTA_FOTOS) {
    await esperarAssentar(page)
    await page.screenshot({ path: `${PASTA_FOTOS}/inicio-person_a-375.png`, fullPage: true })
  }
})

test('08.5 · (c) texto que começa com «-» é avisado antes de enviar', async ({ page }) => {
  await entrar(page, 'person_a@exemplo.com')
  await page.getByTestId('quadro-inbox').getByText('beta').first().click()
  const lista = page.getByTestId('lista-beta')
  await lista.getByRole('button', { name: 'Responder / pedir mudança' }).click()
  await lista.getByLabel('Sua resposta').fill('- mude o começo')
  await expect(lista.getByTestId('aviso-traco-fala')).toContainText('não pode começar com «-»')
  await expect(lista.getByRole('button', { name: /^Enviar:/ })).toBeDisabled()
  await lista.getByLabel('Sua resposta').fill('mude o começo - com calma')
  await expect(lista.getByTestId('aviso-traco-fala')).toHaveCount(0)
  await expect(lista.getByRole('button', { name: /^Enviar:/ })).toBeEnabled()
})

test('08.5 · o mapa diz o dono por extenso: 1280 px sem estourar o quadro, e a coluna no celular', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await entrar(page)
  await page.goto('/a/alpha')
  const mapa = page.getByTestId('loop-map')
  await expect(mapa).toBeVisible()
  await esperarAssentar(page)
  // cada etapa mostra o dono: Alex, Sam (a Comunidade) e automático (as de IA/código); o texto cabe no cartão
  for (const [no, dono] of [['titulo', 'Alex'], ['comunidade.gate', 'Sam'], ['roteiro.escrita', 'automático']] as const) {
    const g = mapa.locator(`[data-no="${no}"]`)
    await expect(g.locator('text').last()).toContainText(dono)
    const quadro = (await mapa.boundingBox())!
    const t = (await g.locator('text').last().boundingBox())!
    const c = (await g.locator('rect').first().boundingBox())!
    expect(t.x + t.width, `${no}: o dono passa da direita do cartão`).toBeLessThanOrEqual(c.x + c.width + 1)
    expect(t.x + t.width).toBeLessThanOrEqual(quadro.x + quadro.width + 1)
  }
  // o quadro do mapa não rola de lado em 1280 px
  expect(await page.locator('[data-layout]').first().evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
  await semRolagemDeLado(page)
  if (PASTA_FOTOS) await page.screenshot({ path: `${PASTA_FOTOS}/mapa-1280.png`, fullPage: true })
  // celular: a coluna escreve o dono por extenso em cada etapa
  await page.setViewportSize({ width: 375, height: 800 })
  const coluna = page.getByTestId('loop-map-coluna')
  await expect(coluna).toBeVisible()
  await esperarAssentar(page)
  await expect(coluna.locator('[data-no="comunidade.gate"]')).toContainText('Sam')
  await expect(coluna.locator('[data-no="titulo"]')).toContainText('Alex')
  await semRolagemDeLado(page)
  if (PASTA_FOTOS) await page.screenshot({ path: `${PASTA_FOTOS}/mapa-coluna-375.png`, fullPage: true })
})

test('08.5 · depois de assentar, os cards do Início não cobrem «Próximas ações» nem «Projetos» (o deslize do framer-motion é só transitório)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await entrar(page, 'person_a@exemplo.com')
  await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible()
  await expect(page.getByText('Próximas ações')).toBeVisible()
  await esperarAssentar(page)
  const prox = (await page.getByText('Próximas ações').first().locator('xpath=ancestor::div[contains(@class,"rounded")][1]').boundingBox())!
  const projetos = (await page.getByRole('heading', { name: /^Projetos/ }).boundingBox())!
  const cards = page.locator('[data-testid^="card-"]')
  const n = await cards.count()
  expect(n).toBeGreaterThan(0)
  const caixas = []
  for (let i = 0; i < n; i++) caixas.push((await cards.nth(i).boundingBox())!)
  for (const c of caixas) {
    expect(cruza(c, prox), 'card sobre «Próximas ações»').toBe(false)
    expect(cruza(c, projetos), 'card sobre «Projetos»').toBe(false)
  }
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) expect(cruza(caixas[i], caixas[j]), `card ${i} × ${j}`).toBe(false)
})

// ── Story 09.2 · trocar o dono no mapa ─────────────────────────────────────────────────────────────────

/** Abre o mapa de um projeto SEM recarregar a página (o modo demonstração guarda as trocas em memória e na sessão). */
async function abrirProjeto(page: Page, projeto: string) {
  await page.evaluate((p) => {
    history.pushState({}, '', `/a/${p}`)
    dispatchEvent(new PopStateEvent('popstate'))
  }, projeto)
}

test('09.2 · trocar uma etapa para a Sam muda a contagem das duas pessoas (mapa em linha, 1280 px)', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await entrar(page, 'person_a@exemplo.com')
  await page.getByTestId('visao-empresa').click()
  await expect(page.getByTestId('empresa-contagem')).toHaveText(/^8 itens esperam alguém: Alex 4 \+ Sam 3 \+ terceiros 1/)

  await abrirProjeto(page, 'beta')
  const mapa = page.getByTestId('loop-map')
  await expect(mapa).toBeVisible()
  await esperarAssentar(page)
  const etapa = mapa.locator('[data-no="roteiro.aprovar"]')
  await expect(etapa.locator('text').last()).toContainText('Alex')
  await etapa.click()

  // o menu: Alex · Sam · Terceirizado, e uma linha explica por que não há «Automático» num gate humano
  const menu = page.getByTestId('menu-dono')
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('heading')).toHaveText('De quem é «Aprovar o outline»?')
  await expect(menu.getByTestId('menu-dono-atual')).toContainText('Dono agora: Alex')
  await expect(menu.getByRole('group', { name: 'Passar a etapa para' }).getByRole('radio')).toHaveCount(3)
  await expect(menu.getByTestId('menu-sem-auto')).toContainText('Automático não vale aqui')
  await expect(menu.getByTestId('menu-padrao')).toBeDisabled() // ainda não há troca
  await expect(menu.getByTestId('menu-escopo')).toContainText('os 3 canais') // alpha · gamma · beta (do mapa do registro)
  if (PASTA_FOTOS) await page.screenshot({ path: `${PASTA_FOTOS}/menu-dono-1280.png` })

  await menu.getByLabel('Sam').check()
  await menu.getByTestId('menu-salvar').click()
  await expect(menu.getByTestId('menu-gravado')).toContainText('A pendência muda na lista de cada um em até 2 minutos')
  await menu.getByTestId('menu-fechar').click()
  await expect(menu).toHaveCount(0)

  // a etapa mostra o dono novo (e, na lista da etapa, quem trocou e quando)
  await expect(etapa.locator('text').last()).toContainText('Sam')
  await expect(etapa).toHaveAttribute('data-trocado', '')
  await expect(page.getByTestId('no-dono')).toContainText(/Dono: Sam\s*trocado por Alex em \d\d\/\d\d \d\d:\d\d/)

  // o «PC» de mentira baixa a tabela no tick seguinte e as pendências mudam: Alex 4 → 3, Sam 3 → 4 (recarregar a página
  // refaz o mesmo caminho que o PC faz a cada tick — a troca está guardada no banco de mentira da sessão)
  await page.reload()
  await page.getByRole('link', { name: '← início' }).click()
  await page.getByTestId('visao-empresa').click()
  await expect(page.getByTestId('empresa-contagem')).toHaveText(/^8 itens esperam alguém: Alex 3 \+ Sam 4 \+ terceiros 1/)
  await expect(page.getByTestId('empresa-person_b').getByRole('heading', { level: 3 })).toHaveText('Sam 4')
  await expect(page.getByTestId('empresa-person_a').getByRole('heading', { level: 3 })).toHaveText('Alex 3')

  // «Voltar ao padrão» devolve as contagens
  await abrirProjeto(page, 'beta')
  await esperarAssentar(page)
  await page.getByTestId('loop-map').locator('[data-no="roteiro.aprovar"]').click()
  const menu2 = page.getByTestId('menu-dono')
  await expect(menu2.getByTestId('menu-dono-trocado')).toContainText('trocado por Alex')
  await menu2.getByTestId('menu-padrao').click()
  await expect(menu2.getByTestId('menu-gravado')).toBeVisible()
  await page.reload()
  await page.getByRole('link', { name: '← início' }).click()
  await page.getByTestId('visao-empresa').click()
  await expect(page.getByTestId('empresa-contagem')).toHaveText(/^8 itens esperam alguém: Alex 4 \+ Sam 3 \+ terceiros 1/)
  expect(proibidos).toEqual([])
})

test('09.3 · «Com terceiros» no Início e na Empresa; terceirizar com prazo passa a mostrar prazo e dias', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await entrar(page, 'person_a@exemplo.com')
  // o editor contratado (sem prazo) está com um terceiro: aparece em «Com terceiros», fora da conta dos dois
  const lista = page.getByTestId('com-terceiros')
  await expect(lista.getByTestId('com-terceiro-O.005-linha')).toContainText('com o editor contratado')
  await expect(lista.getByTestId('com-terceiro-O.005-linha')).toContainText('sem prazo (sem cobrança)')
  await page.getByTestId('visao-empresa').click()
  await expect(page.getByTestId('com-terceiros').getByTestId('com-terceiro-O.005')).toBeVisible()
  await expect(page.getByTestId('empresa-contagem')).toHaveText(/terceiros 1/)

  // terceiriza uma etapa de um item que está no inbox (beta · roteiro.aprovar, do Alex) com prazo de 5 dias
  await abrirProjeto(page, 'beta')
  await esperarAssentar(page)
  await page.getByTestId('loop-map').locator('[data-no="roteiro.aprovar"]').click()
  const menu = page.getByTestId('menu-dono')
  await menu.getByLabel('Terceirizado').check()
  await menu.getByLabel('Com quem').fill('Ana (edição)')
  await menu.getByLabel('Prazo em dias').fill('5')
  await menu.getByTestId('menu-salvar').click()
  await expect(menu.getByTestId('menu-gravado')).toBeVisible()
  await page.reload() // o «PC» de mentira baixa a tabela e refaz as pendências
  await page.getByRole('link', { name: '← início' }).click()
  await page.getByTestId('visao-empresa').click()
  await expect(page.getByTestId('com-terceiros').getByTestId('com-terceiro-J.011-linha')).toContainText('com Ana (edição)')
  await expect(page.getByTestId('com-terceiro-J.011-linha')).toContainText('prazo de 5 dias')
  await expect(page.getByTestId('empresa-contagem')).toHaveText(/Alex 3 \+ Sam 3 \+ terceiros 2/)
  expect(proibidos).toEqual([])
})

test('09.2 · celular (375 px): tocar na etapa abre o menu, que cabe na tela; Automático só onde há ação e avisa o modo do projeto', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await entrar(page)
  await abrirProjeto(page, 'alpha')
  const coluna = page.getByTestId('loop-map-coluna')
  await expect(coluna).toBeVisible()
  await esperarAssentar(page)

  // gate humano: sem «Automático» + a linha do porquê
  await coluna.locator('[data-no="roteiro.aprovar"] > button').click()
  const menu = page.getByTestId('menu-dono')
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('group', { name: 'Passar a etapa para' }).getByRole('radio')).toHaveCount(3)
  await expect(menu.getByTestId('menu-sem-auto')).toBeVisible()
  await menu.getByLabel('Terceirizado').check()
  await expect(menu.getByLabel('Com quem')).toBeVisible()
  await expect(menu.getByLabel('Prazo em dias')).toBeVisible()
  await expect(menu.getByTestId('menu-salvar')).toBeDisabled() // falta «com quem»
  await semRolagemDeLado(page)
  const caixa = (await menu.boundingBox())!
  expect(caixa.x).toBeGreaterThanOrEqual(0)
  expect(caixa.x + caixa.width).toBeLessThanOrEqual(375 + 1)
  if (PASTA_FOTOS) await page.screenshot({ path: `${PASTA_FOTOS}/menu-dono-375.png` })
  await menu.getByTestId('menu-fechar').click()
  await expect(menu).toHaveCount(0)

  // etapa de IA com ação: tem «Automático»; o alpha está em «observar», então o menu avisa que não dispara
  await coluna.locator('[data-no="roteiro.pesquisa"] > button').click()
  const menu2 = page.getByTestId('menu-dono')
  await expect(menu2.getByRole('group', { name: 'Passar a etapa para' }).getByRole('radio')).toHaveCount(4)
  await expect(menu2.getByTestId('menu-sem-auto')).toHaveCount(0)
  await menu2.getByLabel(/Automático/).check()
  await expect(menu2.getByTestId('menu-aviso-auto')).toHaveText('automático, mas não dispara: projeto em observar')
  await menu2.getByTestId('menu-salvar').click()
  await expect(menu2.getByTestId('menu-gravado')).toBeVisible()
  await menu2.getByTestId('menu-fechar').click()
  const pesquisa = coluna.locator('[data-no="roteiro.pesquisa"]')
  await expect(pesquisa.getByTestId('no-aviso-auto')).toHaveText('automático, mas não dispara: projeto em observar')
  await expect(pesquisa.getByTestId('no-troca')).toContainText('trocado por Sam')
  await semRolagemDeLado(page)
})

test('09.2 · PC desligado: o mapa já mostra o dono novo e a faixa diz que a pendência só muda quando o PC voltar', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/?pc=desligado')
  await page.getByLabel('E-mail').fill('person_b@exemplo.com')
  await page.getByLabel('Senha').fill(SENHA)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page.getByTestId('faixa-pc-fora')).toBeVisible()
  await abrirProjeto(page, 'beta')
  const mapa = page.getByTestId('loop-map')
  await expect(mapa).toBeVisible()
  await esperarAssentar(page)
  await expect(page.getByTestId('faixa-donos-aguardando')).toHaveCount(0)
  await mapa.locator('[data-no="roteiro.aprovar"]').click()
  const menu = page.getByTestId('menu-dono')
  await expect(menu.getByTestId('menu-responsavel')).toHaveValue('person_b') // quem entrou é quem troca
  await menu.getByLabel('Sam').check()
  await menu.getByTestId('menu-salvar').click()
  await expect(menu.getByTestId('menu-gravado')).toContainText('com o PC desligado, quando ele voltar')
  await menu.getByTestId('menu-fechar').click()
  await expect(mapa.locator('[data-no="roteiro.aprovar"]').locator('text').last()).toContainText('Sam')
  await expect(page.getByTestId('faixa-donos-aguardando')).toContainText('a pendência só muda na lista de cada um quando o PC do Alex voltar')
  // o PC está desligado: a lista de pendências NÃO mudou (quem a muda é o PC)
  await page.getByRole('link', { name: '← início' }).click()
  await page.getByTestId('visao-empresa').click()
  await expect(page.getByTestId('empresa-contagem')).toHaveText(/^8 itens esperam alguém: Alex 4 \+ Sam 3 \+ terceiros 1/)
  expect(proibidos).toEqual([])
})

// ── Story 09.5 · processos da empresa ───────────────────────────────────────────────────────────────────
/** O número do título «Esperando você N· …» da lista de quem está aberta. */
async function numeroEsperando(page: Page): Promise<number> {
  // espera o título com o número: ler antes dele desenhar dava NaN
  await expect(page.locator('main h2').first()).toContainText(/Esperando (?:você|Alex|Sam|na empresa) \d+/)
  const t = (await page.locator('main h2').first().textContent()) ?? ''
  return Number(/Esperando (?:você|Alex|Sam|na empresa) (\d+)/.exec(t)?.[1])
}

async function criarProcessoDiario(page: Page, area: string, nome: string) {
  await page.getByTestId('visao-empresa').click()
  await page.getByTestId('processo-novo').click()
  const form = page.getByTestId('form-processo')
  await form.getByLabel('Área').fill(area)
  await form.getByLabel('Nome do processo').fill(nome)
  await form.getByLabel('Cadência').selectOption('diaria')
  await form.getByTestId('proc-salvar').click()
  await expect(form).toHaveCount(0)
}

test('09.5 · criar um processo na «Empresa», vê-lo no «Esperando você» e marcar «feito» (sai da lista; recarregar mantém)', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await entrar(page, 'person_a@exemplo.com')
  await expect(page.getByRole('region', { name: 'Esperando você' })).toBeVisible()
  const antes = await numeroEsperando(page)
  await criarProcessoDiario(page, 'Financeiro', 'Conferir o caixa do dia')
  const tela = page.getByTestId('processos-empresa')
  await expect(tela.getByTestId('area-Financeiro')).toContainText('Conferir o caixa do dia')
  await expect(tela.getByText('todo dia', { exact: false }).first()).toBeVisible()
  // na lista do Alex (o dono sugerido é quem criou) o processo espera, com o prazo
  await page.getByTestId('visao-person_a').click()
  const lista = page.getByTestId('processos-pendentes')
  await expect(lista).toContainText('Conferir o caixa do dia')
  await expect(lista).toContainText('vence hoje')
  expect(await numeroEsperando(page)).toBe(antes + 1)
  // «feito»: sai da lista e o número cai
  await lista.getByRole('button', { name: 'feito', exact: true }).click()
  await expect(page.getByTestId('processos-pendentes').getByRole('listitem')).toHaveCount(0)
  expect(await numeroEsperando(page)).toBe(antes)
  // «desfazer» devolve; e depois de recarregar o «feito» continua gravado (a tela lê das tabelas, não de memória)
  await page.getByRole('button', { name: 'desfazer', exact: true }).click()
  await expect(page.getByTestId('processos-pendentes')).toContainText('Conferir o caixa do dia')
  await page.getByTestId('processos-pendentes').getByRole('button', { name: 'feito', exact: true }).click()
  await expect(page.getByTestId('processos-pendentes').getByRole('listitem')).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('region', { name: 'Esperando você' })).toBeVisible()
  await expect(page.getByTestId('processos-pendentes')).toHaveCount(0)
  expect(await numeroEsperando(page)).toBe(antes)
  await page.getByTestId('visao-empresa').click()
  await expect(page.getByTestId('processos-empresa')).toContainText('feito por Alex')
  expect(proibidos).toEqual([])
})

test('09.5 · PC desligado: criar e marcar «feito» funcionam e a Sam vê o que é dela na lista dela', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/?pc=desligado')
  await page.getByLabel('E-mail').fill('person_b@exemplo.com')
  await page.getByLabel('Senha').fill(SENHA)
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(page.getByTestId('faixa-pc-fora')).toBeVisible()
  const antes = await numeroEsperando(page)
  await criarProcessoDiario(page, 'Máquina', 'Trocar o cookie do YouTube')
  await page.getByTestId('visao-person_b').click()
  await expect(page.getByTestId('processos-pendentes')).toContainText('Trocar o cookie do YouTube')
  expect(await numeroEsperando(page)).toBe(antes + 1)
  await page.getByTestId('processos-pendentes').getByRole('button', { name: 'com nota' }).click()
  await page.getByPlaceholder('Nota (opcional)').fill('feito no celular')
  await page.getByRole('button', { name: 'Marcar feito' }).click()
  await expect(page.getByTestId('processos-pendentes').getByRole('listitem')).toHaveCount(0)
  expect(await numeroEsperando(page)).toBe(antes)
  await page.getByTestId('visao-empresa').click()
  await expect(page.getByTestId('processos-empresa')).toContainText('feito por Sam')
  await expect(page.getByTestId('processos-empresa')).toContainText('feito no celular')
  expect(proibidos).toEqual([])
})

test('09.5 · celular (375 px): a tela «Empresa», o formulário e o «feito» cabem, sem rolar de lado', async ({ page }) => {
  const proibidos = vigiar(page)
  await page.setViewportSize({ width: 375, height: 800 })
  await entrar(page, 'person_a@exemplo.com')
  await page.getByTestId('visao-empresa').click()
  await page.getByTestId('processo-novo').click()
  const form = page.getByTestId('form-processo')
  await expect(form).toBeVisible()
  await form.getByLabel('Dono').selectOption('terceiro')
  await form.getByLabel('Cadência').selectOption('mensal')
  const caixa = await form.boundingBox()
  expect(caixa!.x).toBeGreaterThanOrEqual(0)
  expect(caixa!.x + caixa!.width).toBeLessThanOrEqual(375)
  await semRolagemDeLado(page)
  await form.getByLabel('Área').fill('Financeiro')
  await form.getByLabel('Nome do processo').fill('Guia do imposto')
  await form.getByLabel('Com quem').fill('a contabilidade')
  await form.getByLabel('Dia do mês').fill('1')
  await form.getByTestId('proc-salvar').click()
  await expect(form).toHaveCount(0)
  // dia 1 já passou (a menos que hoje seja dia 1): terceiro vencido vira «Cobrar» na lista de quem cobra; senão fica em «Com terceiros»
  await expect(page.getByTestId('com-terceiros')).toContainText('a contabilidade')
  await semRolagemDeLado(page)
  for (const b of await page.getByTestId('processos-empresa').getByRole('button').all()) {
    const m = await b.boundingBox()
    expect(m!.height).toBeGreaterThanOrEqual(43)
  }
  expect(proibidos).toEqual([])
})

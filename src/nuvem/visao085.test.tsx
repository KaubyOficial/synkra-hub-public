import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Esta suíte roda o app COMO SE o build fosse `VITE_MODO=nuvem`.
vi.mock('../lib/modo.ts', () => ({ MODO_NUVEM: true }))

import type { ApGrafo, ApInbox } from '../lib/autopilot.ts'
import { useVisaoStore } from '../lib/nuvem/visaoStore.ts'
import { contarInbox } from '../lib/pessoa.ts'
import { PESSOA_B, PESSOA_A, dadosExemplo } from '../dev/dadosExemplo.ts'
import { criarClienteFalso } from '../dev/clienteFalso.ts'
import { definirCliente } from '../lib/nuvem/sessao.ts'
import { Leitor } from '../lib/nuvem/leitor.ts'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { useNuvemStore } from '../store/useNuvemStore.ts'
import { ContagensTabela, InboxBlock } from '../components/autopilot/Inbox.tsx'
import { Botoes } from '../components/autopilot/Botoes.tsx'
import { LoopMap } from '../components/autopilot/LoopMap.tsx'
import { LoopMapColuna } from '../components/autopilot/LoopMapColuna.tsx'
import { TaskList } from '../components/TaskList.tsx'
import { BOTOES, item } from '../test/autopilotFixtures.ts'
import { ligarGanchos } from './ligarGanchos.ts'
import { SENHA_EXEMPLO } from '../dev/dadosExemplo.ts'

ligarGanchos()

const D = dadosExemplo(Date.now())
const INBOX = D['/autopilot/inbox'] as ApInbox
const ESTADO = D['/autopilot/estado'] as never
const ALPHA = D['/autopilot/projetos/alpha/loop'] as ApGrafo
/** O mapa de exemplo com as duas etapas da Comunidade como o registro de hoje as escreve (da sócia, ator `terceiro`). */
const ALPHA_COM_SOCIA: ApGrafo = {
  ...ALPHA,
  nos: ALPHA.nos.map((n) =>
    n.id === 'comunidade.gate' || n.id === 'comunidade.colar'
      ? { ...n, ator: 'terceiro' as const, quem: 'a sócia', dono: 'person_b' as const }
      : n,
  ),
}
const MARTA = { id: '00000000-0000-4000-8000-0000000000b1', nome: 'Marta', apelidos: ['a contadora'] }

function entrouComo(p: typeof PESSOA_B) {
  useNuvemStore.setState({ status: 'ok', pessoa: p, pessoas: [PESSOA_B, PESSOA_A], aviso: null, conexao: true })
}
function tela(ui: React.ReactNode = <InboxBlock />) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}
const titulo = () => screen.getByRole('heading', { level: 2 }).textContent

beforeEach(() => {
  useVisaoStore.getState().reiniciar()
  useAutopilotStore.setState({ online: true, inbox: INBOX, estado: ESTADO, erro: null, botoes: BOTOES, ligarSSE: () => () => undefined })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useVisaoStore.getState().reiniciar()
})

describe('o Início abre na pendência de quem entrou', () => {
  it('Sam: «Esperando você» = a lista dela (3), com «5 com outra pessoa» e os 3 itens dela', async () => {
    entrouComo(PESSOA_B)
    tela()
    await screen.findByTestId('seletor-visao')
    expect(titulo()).toBe('Esperando você 3· 5 com outra pessoa')
    expect(screen.getByTestId('visao-person_b').getAttribute('aria-pressed')).toBe('true')
    // o quadro: só projetos em que há coisa esperando alguém; o dela em destaque
    fireEvent.click(screen.getByTestId('ver-tudo'))
    for (const i of ['K-P-0012', 'O.002', 'O.003']) expect(screen.getByTestId(`inbox-${i}`)).toBeTruthy()
  })

  it('Alex: «Esperando você» = a lista dele (4) — o MESMO que o hub local mostra', async () => {
    entrouComo(PESSOA_A)
    tela()
    await screen.findByTestId('seletor-visao')
    expect(titulo()).toBe('Esperando você 4· 4 com outra pessoa')
    expect(screen.getByTestId('visao-person_a').getAttribute('aria-pressed')).toBe('true')
  })

  it('conta que não casa com ninguém (Marta): abre na «Empresa» e avisa — nunca na pessoa errada', async () => {
    entrouComo(MARTA)
    tela()
    await screen.findByTestId('seletor-visao')
    expect(screen.getByTestId('inbox-empresa')).toBeTruthy()
    expect(screen.getByTestId('visao-empresa').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('visao-sem-par').textContent).toContain('Não achei o seu nome')
    // dá para escolher uma lista; o aviso continua
    fireEvent.click(screen.getByTestId('visao-person_a'))
    expect(titulo()).toBe('Esperando Alex 4· 4 com outra pessoa')
  })

  it('o e-mail não decide nada: a conta «Alex» com e-mail da Sam continua sendo o Alex', async () => {
    useNuvemStore.setState({ status: 'ok', pessoa: PESSOA_A, pessoas: [PESSOA_B, PESSOA_A], email: 'person_b@exemplo.com' })
    tela()
    await screen.findByTestId('seletor-visao')
    expect(screen.getByTestId('visao-person_a').getAttribute('aria-pressed')).toBe('true')
  })
})

describe('seletor Alex | Sam | Empresa', () => {
  it('a Sam olhando a lista do Alex lê «Esperando Alex» (e o botão do Alex já mostra o número)', async () => {
    entrouComo(PESSOA_B)
    tela()
    await screen.findByTestId('seletor-visao')
    expect(screen.getByTestId('visao-person_a').textContent).toBe('Alex4')
    fireEvent.click(screen.getByTestId('visao-person_a'))
    expect(titulo()).toBe('Esperando Alex 4· 4 com outra pessoa')
    expect(screen.getByRole('region', { name: 'Esperando Alex' })).toBeTruthy()
    expect(screen.getByTestId('bloco-esperando-beta').textContent).toBe('2 esperando Alex')
  })

  it('«Empresa» = tudo, agrupado por pessoa, com as contagens; a soma das duas pessoas + terceiros', async () => {
    entrouComo(PESSOA_B)
    tela()
    await screen.findByTestId('seletor-visao')
    fireEvent.click(screen.getByTestId('visao-empresa'))
    const c = contarInbox(INBOX)
    expect(c.total).toBe(c.person_a + c.person_b + c.terceiro)
    expect(titulo()).toBe(`Esperando na empresa ${c.total}`)
    expect(screen.getByTestId('empresa-contagem').textContent).toMatch(/^8 itens esperam alguém: Alex 4 \+ Sam 3 \+ terceiros 1( · lido das fontes há \d+ min)?$/)
    expect(within(screen.getByTestId('empresa-person_a')).getByRole('heading', { level: 3 }).textContent).toBe('Alex 4')
    expect(within(screen.getByTestId('empresa-person_b')).getByRole('heading', { level: 3 }).textContent).toBe('Sam 3')
    // 09.3: os terceiros não têm mais coluna própria: «Com terceiros» é o único lugar deles (a contagem acima não mudou)
    expect(screen.queryByTestId('empresa-terceiro')).toBeNull()
    expect(within(screen.getByTestId('com-terceiros')).getByRole('heading', { level: 3 }).textContent).toBe('Com terceiros 1')
    // cada item aparece uma vez, na lista de quem está com ele
    for (const d of ['person_a', 'person_b']) fireEvent.click(screen.getByTestId(`${d}-ver-tudo`))
    const itens = [...document.querySelectorAll('[data-testid^="inbox-"]')]
      .map((e) => e.getAttribute('data-testid'))
      .filter((id) => id !== 'inbox-empresa')
    expect(itens).toHaveLength(8)
    expect(new Set(itens).size).toBe(8)
    expect(within(screen.getByTestId('empresa-person_b')).getByTestId('inbox-O.002')).toBeTruthy()
    // o item do terceiro vem inteiro dentro de «Com terceiros» (instrução, links e botões), junto de com quem, dias e prazo
    expect(within(screen.getByTestId('com-terceiros')).getByTestId('inbox-O.005')).toBeTruthy()
    expect(within(screen.getByTestId('com-terceiros')).getByTestId('terceiro-O.005').textContent).toContain('o editor entregar o Ferramenta')
    expect(screen.getByTestId('com-terceiro-O.005-linha').textContent).toContain('sem prazo (sem cobrança)')
  })

  it('a escolha fica lembrada neste aparelho, mas um login novo começa na lista da própria pessoa', async () => {
    entrouComo(PESSOA_B)
    const a = tela()
    await screen.findByTestId('seletor-visao')
    fireEvent.click(screen.getByTestId('visao-empresa'))
    expect(localStorage.getItem('synkra_visao')).toContain('empresa')
    a.unmount()
    // recarregou a página com a sessão aberta: a escolha continua
    tela()
    await screen.findByTestId('seletor-visao')
    expect(screen.getByTestId('visao-empresa').getAttribute('aria-pressed')).toBe('true')
    cleanup()
    // login novo (`entrar`) → volta para a lista dela
    const c = criarClienteFalso({
      pessoas: [PESSOA_B, PESSOA_A],
      contas: [{ email: 'person_b@exemplo.com', senha: SENHA_EXEMPLO, userId: PESSOA_B.id }],
    })
    for (const [k, v] of Object.entries(D)) c.subir(k, v)
    definirCliente(c, new Leitor(c))
    expect(await useNuvemStore.getState().entrar('person_b@exemplo.com', SENHA_EXEMPLO)).toBeNull()
    tela()
    await screen.findByTestId('seletor-visao')
    expect(screen.getByTestId('visao-person_b').getAttribute('aria-pressed')).toBe('true')
    expect(localStorage.getItem('synkra_visao')).toBeNull()
    definirCliente(null, null)
  })

  it('a escolha lembrada de OUTRA conta não vale para esta', async () => {
    useVisaoStore.getState().escolher(PESSOA_A.id, 'empresa')
    entrouComo(PESSOA_B)
    tela()
    await screen.findByTestId('seletor-visao')
    expect(screen.getByTestId('visao-person_b').getAttribute('aria-pressed')).toBe('true')
  })

  it('navegador sem storage (lança erro): o seletor funciona só nesta aba', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('cota')
    })
    entrouComo(PESSOA_B)
    tela()
    await screen.findByTestId('seletor-visao')
    fireEvent.click(screen.getByTestId('visao-person_a'))
    expect(titulo()).toContain('Esperando Alex')
    vi.restoreAllMocks()
  })

  it('PC que ainda não manda o dono: avisa em vez de mostrar uma lista errada', async () => {
    const antigo = JSON.parse(JSON.stringify(INBOX, (k, v) => (k === 'dono' ? undefined : v))) as ApInbox
    useAutopilotStore.setState({ inbox: antigo })
    entrouComo(PESSOA_B)
    tela()
    await waitFor(() => expect(screen.getByTestId('sem-dono-no-pc')).toBeTruthy())
    expect(screen.queryByRole('region', { name: 'Esperando você' })).toBeNull()
  })
})

describe('o que a Sam vê nos itens dela: instrução, link e botões', () => {
  it('a instrução do `espera` (etapa sem gate) e o link, em português simples', async () => {
    entrouComo(PESSOA_B)
    tela()
    await screen.findByTestId('seletor-visao')
    fireEvent.click(screen.getByTestId('ver-tudo'))
    const f216 = screen.getByTestId('inbox-O.003')
    expect(within(f216).getByTestId('espera-O.003').textContent).toContain('a sócia juntar as 3 partes, pôr o disclaimer')
    expect(within(f216).queryByTestId('terceiro-O.003')).toBeNull() // não é «⏳ com …»: é dela
    expect(within(f216).getByText('Sam')).toBeTruthy() // o chip diz o dono
    // a planilha abre pela tabela `links` (decisão de projeto); sem linha ainda: «ainda não foi enviado», sem pedir ao PC
    await waitFor(() => expect(within(f216).getByTestId('link-planilha').textContent).toContain('ainda não foi enviado'))
    expect(within(f216).queryByRole('button', { name: /planilha/i })).toBeNull()
    // a narração alemã diz as duas pontas, como o registro escreve
    expect(screen.getByTestId('espera-O.002').textContent).toContain('o locutor gravar a narração; a sócia cortar em 3 partes')
    // o post da Comunidade: instrução do gate + «studio» que abre pelo PC; a aba (planilha) abre pela tabela `links`
    const post = screen.getByTestId('inbox-K-P-0012')
    expect(post.textContent).toContain('Escreva SIM ou NÃO na col J')
    await waitFor(() => expect(within(post).getByTestId('link-aba_comunidade').textContent).toContain('ainda não foi enviado'))
    expect(within(post).getByTestId('link-studio')).toBeTruthy()
  })

  it('na lista do Alex ela tem os MESMOS botões dele; o item dela aparece ali como «com a sócia»', async () => {
    entrouComo(PESSOA_B)
    tela()
    await screen.findByTestId('seletor-visao')
    fireEvent.click(screen.getByTestId('visao-person_a'))
    fireEvent.click(screen.getByTestId('ver-tudo'))
    const m011 = screen.getByTestId('inbox-J.011')
    expect(within(m011).queryByTestId('terceiro-J.011')).toBeNull() // é da lista que ela está olhando
    expect(within(screen.getByTestId('inbox-O.003')).getByTestId('terceiro-O.003').textContent).toContain('com a sócia')
    const t009 = screen.getByTestId('inbox-H.009')
    expect(within(t009).getByRole('button', { name: 'Escrita final OK' }).hasAttribute('disabled')).toBe(false)
  })
})

describe('a tabela de contagens e o resto do texto, só online', () => {
  const tabela = () => tela(<ContagensTabela semPausados />)

  it('«esperam você» para ela conta o que é dela; na lista do Alex «esperam Alex»; na Empresa «esperam gente»', async () => {
    entrouComo(PESSOA_B)
    tabela()
    const celulaRede = () => screen.getByText('omega').closest('tr')!.querySelectorAll('td')[1].textContent
    expect(screen.getByText(/^esperam você$/)).toBeTruthy()
    expect(celulaRede()).toBe('2') // gravacao_de + edicao (o Ferramenta é do terceiro)
    cleanup()
    useVisaoStore.getState().escolher(PESSOA_B.id, 'person_a')
    tabela()
    expect(screen.getByText(/^esperam Alex$/)).toBeTruthy()
    expect(screen.getByText('beta').closest('tr')!.querySelectorAll('td')[1].textContent).toBe('1') // o parado vai na coluna «parados»
    cleanup()
    useVisaoStore.getState().escolher(PESSOA_B.id, 'empresa')
    tabela()
    expect(screen.getByText(/^esperam gente$/)).toBeTruthy()
    expect(screen.getByText('omega').closest('tr')!.querySelectorAll('td')[1].textContent).toBe('3')
  })

  it('o mapa: cada etapa diz o dono por extenso; a ficha dela espera «você» só na lista dela', async () => {
    entrouComo(PESSOA_B)
    const { container } = tela(<LoopMap grafo={ALPHA_COM_SOCIA} />)
    const donos = new Set([...container.querySelectorAll('[data-no]')].map((g) => g.querySelector('title')!.textContent!.split('\n').find((l) => l.startsWith('dono: '))))
    expect([...donos].sort()).toEqual(['dono: Sam', 'dono: Alex', 'dono: automático', 'dono: fim'].sort())
    const comunidade = container.querySelector('[data-no="comunidade.gate"]')!
    expect(comunidade.getAttribute('aria-label')).toContain('de Sam (terceiro — a sócia)')
  })

  it('a coluna do celular e o ramo recolhido contam «seus» só para a dona da lista', async () => {
    entrouComo(PESSOA_B)
    const g: ApGrafo = {
      ...ALPHA_COM_SOCIA,
      fichas: [
        { projeto: 'alpha-comunidade', item: 'K-P-0012', no: 'comunidade.gate', tipo: 'post', titulo: '', desde: null, rodando: false, parada: false, dele: false, dono: 'person_b', fim: false, agente: null, acao: null },
        { projeto: 'alpha', item: 'K.007', no: 'titulo', tipo: 'video', titulo: '', desde: null, rodando: false, parada: false, dele: true, dono: 'person_a', fim: false, agente: null, acao: null },
      ],
    }
    const { container } = tela(<LoopMapColuna grafo={g} />)
    const ramo = container.querySelector('[data-ramo="comunidade"] [data-resumo-ramo]')!
    expect(ramo.textContent).toContain('1 seu(s)')
    expect(container.querySelector('[data-no="comunidade.gate"]')!.textContent).toContain('Sam')
    expect(container.querySelector('[data-no="comunidade.gate"]')!.textContent).toContain('— a sócia')
    expect(container.querySelector('[data-no="titulo"]')!.textContent).toContain('Alex')
    // a ficha do Alex NÃO é «dela»
    const fPersonA = container.querySelector('[data-ficha="K.007"]')!
    expect(fPersonA.getAttribute('aria-label')).not.toContain('espera você')
    expect(container.querySelector('[data-ficha="K-P-0012"]')!.getAttribute('aria-label')).toContain('espera você')
  })

  it('o aviso «Se o Alex só fizer 1 coisa» e a legenda não chamam o Alex de «você» para a Sam', async () => {
    entrouComo(PESSOA_B)
    const { LegendaLoop } = await import('../components/autopilot/LoopMap.tsx')
    tela(<LegendaLoop />)
    expect(screen.queryByText('você')).toBeNull()
    expect(screen.getByText('Alex')).toBeTruthy()
  })
})

describe('(c) texto que começa com «-» o PC recusa: o site avisa ANTES de enviar', () => {
  const comCampo = () => {
    const it = item({ gate: { instrucao: 'Troque o título', botoes: ['trocar_titulo'], links: [] } })
    useAutopilotStore.setState({ botoes: { trocar_titulo: { campos: ['titulo'], escopo: false, pesado: false, depois: null } } })
    return it
  }

  it('«- algo» (também depois de espaços): aviso na hora e o envio fica desligado; «algo - outro» passa', async () => {
    entrouComo(PESSOA_A)
    tela(<Botoes item={comCampo()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Trocar o título' }))
    const campo = screen.getByLabelText(/Título novo/) as HTMLInputElement
    const enviar = () => screen.getByRole('button', { name: /^Enviar:/ })
    expect(screen.queryByTestId('aviso-traco-titulo')).toBeNull()
    fireEvent.change(campo, { target: { value: '  - lista' } })
    expect(screen.getByTestId('aviso-traco-titulo').textContent).toContain('não pode começar com «-»')
    expect(enviar().hasAttribute('disabled')).toBe(true)
    fireEvent.change(campo, { target: { value: 'Bike plan - what stays' } })
    expect(screen.queryByTestId('aviso-traco-titulo')).toBeNull()
    expect(enviar().hasAttribute('disabled')).toBe(false)
  })
})

describe('(e) tarefa cujo título sobe alterado não se edita online: «só no PC»', () => {
  const t = (id: string, title: string, extra: object = {}) => ({ id, title, status: 'todo' as const, projectId: 'x', projectName: 'X', ...extra })

  it('marca do PC (`tituloAlterado`) ou as marcas da saída (‹link›, ‹oculto›…): botão desligado e a nota', () => {
    tela(
      <TaskList
        tasks={[
          t('x:task:0', 'Ler ‹link› hoje'),
          t('x:task:1', 'Colar a chave ‹oculto›'),
          t('x:task:2', 'Qualquer título', { tituloAlterado: true }),
          t('x:task:3', 'Tarefa comum'),
        ]}
      />,
    )
    const botoes = screen.getAllByRole('button', { name: /Status:/ })
    expect(botoes.map((b) => b.hasAttribute('disabled'))).toEqual([true, true, true, false].map((x) => x))
    expect(screen.getAllByTestId('so-no-pc')).toHaveLength(3)
  })
})

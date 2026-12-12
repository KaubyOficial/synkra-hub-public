import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ap } from '../autopilot.ts'
import { apNuvem } from './fonte.ts'
import { Leitor } from './leitor.ts'
import { definirCliente } from './sessao.ts'
import { criarClienteFalso, type ClienteFalso } from '../../dev/clienteFalso.ts'
import { PESSOA_B, dadosExemplo } from '../../dev/dadosExemplo.ts'
import { InboxBlock } from '../../components/autopilot/Inbox.tsx'
import { useAutopilotStore } from '../../store/useAutopilotStore.ts'
import { fetchFalso } from '../../test/autopilotFixtures.ts'

/**
 * «Mesma tela, dois modos, mesma saída»: as funções `ap.*` do hub local (HTTP) e as da nuvem (snapshot) devolvem
 * EXATAMENTE o mesmo JSON, e a mesma tela, alimentada por uma ou outra, desenha o mesmo HTML.
 * Este arquivo roda com o modo local ligado (é o `ap` de sempre); `apNuvem` é a fonte da nuvem chamada direto.
 */

const AGORA = Date.now()
const D = dadosExemplo(AGORA)
let c: ClienteFalso

/** O hub local: cada rota devolve o JSON que a API 5296 devolveria. Rotas mais longas primeiro (casa por prefixo). */
function rotasLocais() {
  const rotas: Record<string, unknown> = {}
  for (const chave of Object.keys(D).sort((a, b) => b.length - a.length)) {
    if (chave === '/_leitura') continue
    if (chave.includes('/arquivo/')) rotas[chave] = (D[chave] as { texto: string }).texto
    else rotas[chave] = D[chave]
  }
  return rotas
}

beforeEach(() => {
  c = criarClienteFalso({ pessoas: [PESSOA_B], sessao: { userId: PESSOA_B.id, email: 'j@exemplo.com' } })
  for (const [k, v] of Object.entries(D)) c.subir(k, v)
  c.baterCoracao(new Date(AGORA).toISOString())
  definirCliente(c, new Leitor(c))
  useAutopilotStore.setState({ ligarSSE: () => () => undefined })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  definirCliente(null, null)
})

describe('as funções de dados dão a mesma saída nos dois modos', () => {
  it.each([
    ['estado', (a: typeof ap) => a.estado()],
    ['inbox', (a: typeof ap) => a.inbox()],
    ['mapa', (a: typeof ap) => a.mapa()],
    ['agentes', (a: typeof ap) => a.agentes()],
    ['pendencias', (a: typeof ap) => a.pendencias()],
    ['config', (a: typeof ap) => a.config()],
    ['botoes', (a: typeof ap) => a.botoes()],
    ['loop(alpha)', (a: typeof ap) => a.loop('alpha')],
    ['itensDoProjeto(gamma)', (a: typeof ap) => a.itensDoProjeto('gamma')],
    ['item(beta, J.011)', (a: typeof ap) => a.item('beta', 'J.011')],
  ])('%s', async (_nome, chamar) => {
    const { fn } = fetchFalso(rotasLocais())
    vi.stubGlobal('fetch', fn)
    const local = await chamar(ap)
    vi.unstubAllGlobals()
    const nuvem = await chamar(apNuvem as unknown as typeof ap)
    expect(nuvem).toEqual(local)
  })

  it('o texto do arquivo inline é o mesmo', async () => {
    const { fn } = fetchFalso(rotasLocais())
    vi.stubGlobal('fetch', fn)
    const local = await ap.arquivo('/autopilot/itens/beta/J.011/arquivo/outline')
    vi.unstubAllGlobals()
    expect(await apNuvem.arquivo('/autopilot/itens/beta/J.011/arquivo/outline')).toBe(local)
  })

  it('a hora de leitura é a de _leitura, mesmo com o corpo guardado velho', async () => {
    const velho = { ...(D['/autopilot/inbox'] as object), gerado_em: '2020-01-01T00:00:00Z' }
    c.subir('/autopilot/inbox', velho)
    const r = await apNuvem.inbox()
    expect(r.gerado_em).toBe((D['/_leitura'] as { ultimo_tick: string }).ultimo_tick)
  })
})

describe('a MESMA tela desenha o mesmo HTML', () => {
  function desenhar() {
    const { container, unmount } = render(
      <MemoryRouter>
        <InboxBlock />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByTestId('ver-tudo'))
    const html = container.innerHTML
    unmount()
    return html
  }

  it('Início «Esperando você»: local × nuvem', async () => {
    const { fn } = fetchFalso(rotasLocais())
    vi.stubGlobal('fetch', fn)
    const [estado, inbox, botoes, pendencias] = await Promise.all([ap.estado(), ap.inbox(), ap.botoes(), ap.pendencias()])
    vi.unstubAllGlobals()
    useAutopilotStore.setState({ online: true, estado, inbox, botoes: botoes.botoes, pendencias, health: null, erro: null })
    const htmlLocal = desenhar()

    const [e2, i2, b2, p2] = await Promise.all([apNuvem.estado(), apNuvem.inbox(), apNuvem.botoes(), apNuvem.pendencias()])
    useAutopilotStore.setState({ online: true, estado: e2, inbox: i2, botoes: b2.botoes, pendencias: p2, health: null, erro: null })
    const htmlNuvem = desenhar()

    expect(htmlLocal.length).toBeGreaterThan(500)
    expect(htmlNuvem).toBe(htmlLocal)
  })
})

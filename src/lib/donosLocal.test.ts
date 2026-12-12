import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDonosLocal } from './donosLocal.ts'

/**
 * Story 09.2 — o HUB LOCAL: a leitura vem da API do PC (a cópia da tabela) e a gravação passa por ela, que grava na nuvem.
 * Sem rede o PC responde que não deu; a tela mostra a frase e nada é dado como trocado.
 */

const LINHA = {
  projeto: 'alpha',
  etapa: 'roteiro.aprovar',
  dono: 'person_b',
  quem: null,
  prazo_dias: null,
  responsavel: 'person_a',
  atualizado_por: 'u1',
  atualizado_em: '2026-12-02T17:03:00Z',
}

function resposta(status: number, corpo: unknown) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(corpo) } as Response
}

let fetchFalso: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchFalso = vi.fn()
  vi.stubGlobal('fetch', fetchFalso)
  useDonosLocal.getState().limpar()
})
afterEach(() => vi.unstubAllGlobals())

describe('hub local: a troca de dono pela API do PC', () => {
  it('lê a cópia da tabela e os nomes de `pessoas`', async () => {
    fetchFalso.mockResolvedValueOnce(
      resposta(200, { linhas: [LINHA, { lixo: 1 }], quando: '2026-12-02T14:03:00-03:00', aviso: '', pessoas: [{ id: 'u1', nome: 'Alex' }] }),
    )
    await useDonosLocal.getState().carregar()
    const s = useDonosLocal.getState()
    expect(s.linhas).toEqual([LINHA]) // a linha estragada não entra
    expect(s.nomes).toEqual({ u1: 'Alex' })
    expect(fetchFalso.mock.calls[0][0]).toBe('/autopilot/donos')
  })

  it('PC que nunca baixou a tabela (`quando` nulo): linhas = null — o mapa não sobrepõe nada', async () => {
    fetchFalso.mockResolvedValueOnce(resposta(200, { linhas: [], quando: null, aviso: '', pessoas: [] }))
    await useDonosLocal.getState().carregar()
    expect(useDonosLocal.getState().linhas).toBeNull()
  })

  it('gravar manda PUT com SÓ os campos combinados, para todos os projetos de uma vez, e relê', async () => {
    fetchFalso.mockResolvedValueOnce(resposta(200, { ok: true, gravadas: 2, copia: true }))
    fetchFalso.mockResolvedValueOnce(resposta(200, { linhas: [LINHA], quando: '2026-12-02T14:04:00-03:00', aviso: '', pessoas: [] }))
    const r = await useDonosLocal.getState().gravar({
      projetos: ['alpha', 'beta'],
      etapa: 'roteiro.aprovar',
      dono: 'terceiro',
      quem: ' Ana ',
      prazo_dias: 5,
      responsavel: 'person_a',
    })
    expect(r).toEqual({ ok: true })
    const [url, init] = fetchFalso.mock.calls[0]
    expect(url).toBe('/autopilot/donos')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body)).toEqual({
      projetos: ['alpha', 'beta'],
      etapa: 'roteiro.aprovar',
      dono: 'terceiro',
      quem: 'Ana',
      prazo_dias: 5,
      responsavel: 'person_a',
    })
    expect(useDonosLocal.getState().linhas).toEqual([LINHA])
  })

  it('a validação da tela barra antes de ir ao PC (terceirizado sem «com quem»)', async () => {
    const r = await useDonosLocal.getState().gravar({ projetos: ['alpha'], etapa: 'x', dono: 'terceiro', quem: '', prazo_dias: null, responsavel: 'person_a' })
    expect(r).toMatchObject({ ok: false, motivo: expect.stringMatching(/com quem/) })
    expect(fetchFalso).not.toHaveBeenCalled()
  })

  it('o PC sem rede responde 503: a frase dele chega ao menu e nada é dado como trocado', async () => {
    fetchFalso.mockResolvedValueOnce(resposta(503, { erro: 'Sem conexão com a nuvem: a troca não foi gravada.' }))
    const r = await useDonosLocal.getState().gravar({ projetos: ['alpha'], etapa: 'x', dono: 'person_b', quem: null, prazo_dias: null, responsavel: 'person_a' })
    expect(r).toEqual({ ok: false, motivo: 'Sem conexão com a nuvem: a troca não foi gravada.' })
    expect(fetchFalso).toHaveBeenCalledTimes(1) // nenhuma releitura «otimista»
  })

  it('o hub do PC fora do ar: a frase diz que a troca não foi gravada', async () => {
    fetchFalso.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const r = await useDonosLocal.getState().voltarAoPadrao(['alpha'], 'roteiro.aprovar')
    expect(r).toMatchObject({ ok: false, motivo: expect.stringMatching(/não foi gravada/) })
  })

  it('voltar ao padrão: POST em /donos/padrao', async () => {
    fetchFalso.mockResolvedValueOnce(resposta(200, { ok: true, copia: true }))
    fetchFalso.mockResolvedValueOnce(resposta(200, { linhas: [], quando: '2026-12-02T14:05:00-03:00', aviso: '', pessoas: [] }))
    expect(await useDonosLocal.getState().voltarAoPadrao(['alpha'], 'roteiro.aprovar')).toEqual({ ok: true })
    const [url, init] = fetchFalso.mock.calls[0]
    expect(url).toBe('/autopilot/donos/padrao')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ projetos: ['alpha'], etapa: 'roteiro.aprovar' })
  })
})

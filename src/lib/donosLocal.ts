import { useEffect } from 'react'
import { create } from 'zustand'
import { useAutopilotStore } from '../store/useAutopilotStore.ts'
import { ApErro, donosLocalApi } from './autopilot.ts'
import { ehLinhaDono, linhaParaGravar, validarPedido, type DonosUso, type LinhaDono, type PedidoDono, type ResultadoDono } from './donos.ts'
import { PESSOA_A } from './pessoa.ts'

/**
 * A troca de dono por etapa no HUB LOCAL (EPIC 09 · 09.2): a leitura vem da API do PC (a cópia da tabela `donos`) e a
 * gravação passa por ela, que GRAVA NA NUVEM — o hub local não tem login. Sem rede o PC responde que não deu e o menu mostra
 * a frase; nada é dado como trocado.
 */

/** A frase do que a API devolveu de errado (ou de a API nem responder). */
export function motivoLocal(e: unknown): string {
  if (e instanceof ApErro) return e.message
  return 'O hub do PC não respondeu agora. A troca não foi gravada.'
}

interface DonosLocalState {
  linhas: LinhaDono[] | null
  nomes: Record<string, string>
  erroLeitura: string | null
  carregar: () => Promise<void>
  gravar: (pedido: PedidoDono) => Promise<ResultadoDono>
  voltarAoPadrao: (projetos: string[], etapa: string) => Promise<ResultadoDono>
  limpar: () => void
}

let lendo: Promise<void> | null = null

export const useDonosLocal = create<DonosLocalState>((set, get) => ({
  linhas: null,
  nomes: {},
  erroLeitura: null,

  carregar() {
    if (lendo) return lendo
    lendo = (async () => {
      try {
        const r = await donosLocalApi.ler()
        const nomes: Record<string, string> = {}
        for (const p of r.pessoas ?? []) nomes[p.id] = p.nome
        // `quando = null`: o PC nunca baixou a tabela — não se sabe; o mapa fica como o PC o monta (sem sobrepor nada)
        set({ linhas: r.quando ? (r.linhas ?? []).filter(ehLinhaDono) : null, nomes, erroLeitura: null })
      } catch (e) {
        set({ erroLeitura: motivoLocal(e) })
      } finally {
        lendo = null
      }
    })()
    return lendo
  },

  async gravar(pedido) {
    const recusa = validarPedido(pedido)
    if (recusa) return { ok: false, motivo: recusa }
    const base = linhaParaGravar(pedido, pedido.projetos[0])
    try {
      await donosLocalApi.gravar({
        projetos: pedido.projetos,
        etapa: base.etapa,
        dono: base.dono,
        quem: base.quem,
        prazo_dias: base.prazo_dias,
        responsavel: base.responsavel,
      })
    } catch (e) {
      return { ok: false, motivo: motivoLocal(e) }
    }
    await get().carregar()
    return { ok: true }
  },

  async voltarAoPadrao(projetos, etapa) {
    try {
      await donosLocalApi.voltarAoPadrao(projetos, etapa)
    } catch (e) {
      return { ok: false, motivo: motivoLocal(e) }
    }
    await get().carregar()
    return { ok: true }
  },

  limpar() {
    lendo = null
    set({ linhas: null, nomes: {}, erroLeitura: null })
  },
}))

const RELER_MS = 30_000
const SEM_AVISO = () => undefined

/** O gancho do hub local: lê a cópia de `donos` do PC, relê a cada 30 s enquanto o mapa está aberto e grava pela API do PC. */
export function useDonosDoPc(): DonosUso {
  const d = useDonosLocal()
  const pausado = useAutopilotStore((s) => !!s.health?.daemon?.pausado)
  useEffect(() => {
    void useDonosLocal.getState().carregar()
    const relogio = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void useDonosLocal.getState().carregar()
    }, RELER_MS)
    return () => clearInterval(relogio)
  }, [])
  return {
    linhas: d.linhas,
    erroLeitura: d.erroLeitura,
    nomes: d.nomes,
    eu: PESSOA_A, // o hub local é o PC do Alex
    daemonPausado: pausado,
    gravar: d.gravar,
    voltarAoPadrao: d.voltarAoPadrao,
    recarregar: d.carregar,
    avisarDivergentes: SEM_AVISO, // a faixa do hub local é a do autopilot (o PC está de pé: não há «quando o PC voltar»)
  }
}

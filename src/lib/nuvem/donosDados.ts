import { create } from 'zustand'
import { linhaParaGravar, validarPedido, type LinhaDono, type PedidoDono, type ResultadoDono } from '../donos.ts'
import { clienteAtual } from './sessao.ts'
import { ErroNuvem } from './tipos.ts'

/**
 * A troca de dono por etapa no modo nuvem (EPIC 09 · 09.2): lida e gravada DIRETO no Supabase pelo cliente logado, sem passar
 * pelo PC — por isso o mapa mostra o dono novo mesmo com o PC desligado. O banco confere a pessoa (RLS) e carimba quem e
 * quando; a tela confere antes só para dar o motivo certo. Com o PC ligado o trabalhador baixa a mesma tabela a cada tick e a
 * pendência muda na lista de cada um em até ~2 min.
 *
 * Gravar é otimista na leitura: depois que o banco confirma, a linha já aparece aqui (não espera os 30 s do relógio).
 */

/** Frase para quem lê: o que o servidor disse + o que isso quer dizer para a troca. */
export function motivoDaFalha(e: unknown, aGravar: boolean): string {
  if (e instanceof ErroNuvem) {
    if (e.codigo === 'rede') {
      return aGravar
        ? 'Sem conexão com a internet: não deu para gravar a troca. Confira o mapa e tente de novo.'
        : 'Sem conexão com a internet: não deu para ler os donos agora.'
    }
    return e.message
  }
  return aGravar ? 'Não deu certo agora. A troca não foi gravada.' : 'Não deu certo agora. Tente de novo em instantes.'
}

interface DonosState {
  linhas: LinhaDono[] | null
  erroLeitura: string | null
  /** quantas etapas, por mapa aberto, mostram um dono que o snapshot do PC ainda não tem */
  divergentes: Record<string, number>
  usuarios: number
  carregar: () => Promise<void>
  gravar: (euId: string | null, pedido: PedidoDono) => Promise<ResultadoDono>
  voltarAoPadrao: (projetos: string[], etapa: string) => Promise<ResultadoDono>
  avisarDivergentes: (chave: string, n: number) => void
  usar: () => () => void
  limpar: () => void
}

let lendo: Promise<void> | null = null

export const useDonosNuvem = create<DonosState>((set, get) => ({
  linhas: null,
  erroLeitura: null,
  divergentes: {},
  usuarios: 0,

  carregar() {
    if (lendo) return lendo
    lendo = (async () => {
      try {
        const linhas = await clienteAtual().lerDonos()
        set({ linhas, erroLeitura: null })
      } catch (e) {
        // a última leitura boa continua à vista; só o motivo muda
        set({ erroLeitura: motivoDaFalha(e, false) })
      } finally {
        lendo = null
      }
    })()
    return lendo
  },

  async gravar(euId, pedido) {
    const recusa = validarPedido(pedido)
    if (recusa) return { ok: false, motivo: recusa }
    const linhas = pedido.projetos.map((p) => linhaParaGravar(pedido, p))
    try {
      await clienteAtual().gravarDonos(linhas)
    } catch (e) {
      return { ok: false, motivo: motivoDaFalha(e, true) }
    }
    const agora = new Date().toISOString()
    set((s) => {
      const resto = (s.linhas ?? []).filter((l) => !(l.etapa === pedido.etapa && pedido.projetos.includes(l.projeto)))
      return { linhas: [...resto, ...linhas.map((l) => ({ ...l, atualizado_por: euId, atualizado_em: agora }))] }
    })
    void get().carregar() // traz o carimbo de verdade (quem e quando, do banco)
    return { ok: true }
  },

  async voltarAoPadrao(projetos, etapa) {
    try {
      await clienteAtual().apagarDonos(projetos, etapa)
    } catch (e) {
      return { ok: false, motivo: motivoDaFalha(e, true) }
    }
    set((s) => ({ linhas: (s.linhas ?? []).filter((l) => !(l.etapa === etapa && projetos.includes(l.projeto))) }))
    void get().carregar()
    return { ok: true }
  },

  avisarDivergentes(chave, n) {
    const atual = get().divergentes
    if ((atual[chave] ?? 0) === n) return
    const novo = { ...atual }
    if (n > 0) novo[chave] = n
    else delete novo[chave]
    set({ divergentes: novo })
  },

  usar() {
    set((s) => ({ usuarios: s.usuarios + 1 }))
    return () => set((s) => ({ usuarios: Math.max(0, s.usuarios - 1) }))
  },

  /** Ao sair da conta: nenhuma troca fica na memória. */
  limpar() {
    lendo = null
    set({ linhas: null, erroLeitura: null, divergentes: {}, usuarios: 0 })
  },
}))

/** Quantas etapas, em todos os mapas abertos, mostram um dono que o snapshot do PC ainda não tem (a faixa do topo). */
export function totalDivergentes(d: Record<string, number>): number {
  return Object.values(d).reduce((s, n) => s + n, 0)
}

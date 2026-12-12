import { create } from 'zustand'
import { chaveFeito, type CamposProcesso, type LinhaFeito, type LinhaProcesso, type ResultadoProcesso } from '../processos.ts'
import { clienteAtual } from './sessao.ts'
import { ErroNuvem } from './tipos.ts'

/**
 * Os processos da empresa no modo nuvem (EPIC 09 · 09.5): lidos e gravados DIRETO no Supabase pelo cliente logado, sem passar
 * pelo PC — por isso funcionam com ele desligado. O banco confere a pessoa (RLS), valida (CHECKs) e carimba quem e quando; a
 * tela confere antes só para dar o motivo certo. Aqui só mora o estado e a gravação; TODA conta (período, vencimento,
 * pendência, contagem) é de `src/lib/processos.ts`.
 *
 * Quem lê: um relógio único de 30 s enquanto houver alguma tela usando (o Início, o seletor, o Placar e a tela «Empresa»
 * usam a mesma leitura). Gravar espera o banco confirmar (a linha só sai da lista depois do «ok», nunca «feito» de mentira) e
 * relê em seguida, para trazer o carimbo de verdade.
 */

const RELER_MS = 30_000

/** A frase para quem lê: o que o servidor disse + o que isso quer dizer para a gravação. */
export function motivoDoProcesso(e: unknown, aGravar: boolean): string {
  if (e instanceof ErroNuvem) {
    if (e.codigo === 'rede') {
      return aGravar
        ? 'Sem conexão com a internet: não deu para gravar. Confira a tela e tente de novo.'
        : 'Sem conexão com a internet: não deu para ler os processos agora.'
    }
    return e.message
  }
  return aGravar ? 'Não deu certo agora. Nada foi gravado.' : 'Não deu certo agora. Tente de novo em instantes.'
}

interface ProcessosState {
  processos: LinhaProcesso[] | null
  feitos: LinhaFeito[] | null
  erroLeitura: string | null
  usuarios: number
  carregar: () => Promise<void>
  criar: (c: CamposProcesso) => Promise<ResultadoProcesso>
  mudar: (id: string, c: Partial<CamposProcesso>) => Promise<ResultadoProcesso>
  apagar: (id: string) => Promise<ResultadoProcesso>
  marcarFeito: (euId: string | null, id: string, periodo: string, nota: string) => Promise<ResultadoProcesso>
  desmarcarFeito: (id: string, periodo: string) => Promise<ResultadoProcesso>
  marcarParou: (id: string, parou: boolean) => Promise<ResultadoProcesso>
  usar: () => () => void
  limpar: () => void
}

let lendo: Promise<void> | null = null
let outraLeitura = false
let relogio: ReturnType<typeof setInterval> | null = null

function pararRelogio() {
  if (relogio) clearInterval(relogio)
  relogio = null
}

export const useProcessosNuvem = create<ProcessosState>((set, get) => {
  /** Relê depois de gravar: se já há uma leitura em andamento (anterior à gravação), faz outra logo depois dela. */
  const reler = () => {
    if (lendo) outraLeitura = true
    return get().carregar()
  }

  async function gravar(fazer: () => Promise<void>): Promise<ResultadoProcesso> {
    try {
      await fazer()
    } catch (e) {
      return { ok: false, motivo: motivoDoProcesso(e, true) }
    }
    void reler()
    return { ok: true }
  }

  return {
    processos: null,
    feitos: null,
    erroLeitura: null,
    usuarios: 0,

    carregar() {
      if (lendo) return lendo
      lendo = (async () => {
        try {
          const c = clienteAtual()
          const [processos, feitos] = await Promise.all([c.lerProcessos(), c.lerFeitos()])
          set({ processos, feitos, erroLeitura: null })
        } catch (e) {
          // a última leitura boa continua à vista; só o motivo muda
          set({ erroLeitura: motivoDoProcesso(e, false) })
        } finally {
          lendo = null
          if (outraLeitura) {
            outraLeitura = false
            void get().carregar()
          }
        }
      })()
      return lendo
    },

    criar: (c) => gravar(() => clienteAtual().criarProcesso(c)),
    mudar: (id, c) => gravar(() => clienteAtual().mudarProcesso(id, c)),
    apagar: (id) => gravar(() => clienteAtual().apagarProcesso(id)),

    marcarParou: (id, parou) => gravar(() => clienteAtual().mudarProcesso(id, { parou_em: parou ? new Date().toISOString() : null })),

    async marcarFeito(euId, id, periodo, nota) {
      // Sem otimismo: a linha só sai da lista quando o banco CONFIRMA (se falhar, ela continua lá e a frase aparece no botão).
      const limpa = nota.trim() || null
      try {
        await clienteAtual().marcarFeito({ processo_id: id, periodo, nota: limpa })
      } catch (e) {
        return { ok: false, motivo: motivoDoProcesso(e, true) }
      }
      const agora: LinhaFeito = { processo_id: id, periodo, feito_por: euId, feito_em: new Date().toISOString(), nota: limpa }
      set((s) => ({ feitos: [...(s.feitos ?? []).filter((f) => chaveFeito(f.processo_id, f.periodo) !== chaveFeito(id, periodo)), agora] }))
      void reler() // traz o carimbo de verdade (quem e quando, do banco)
      return { ok: true }
    },

    async desmarcarFeito(id, periodo) {
      try {
        await clienteAtual().desmarcarFeito(id, periodo)
      } catch (e) {
        return { ok: false, motivo: motivoDoProcesso(e, true) }
      }
      set((s) => ({ feitos: (s.feitos ?? []).filter((f) => chaveFeito(f.processo_id, f.periodo) !== chaveFeito(id, periodo)) }))
      void reler()
      return { ok: true }
    },

    usar() {
      const n = get().usuarios + 1
      set({ usuarios: n })
      if (n === 1) {
        void get().carregar()
        relogio = setInterval(() => {
          if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void get().carregar()
        }, RELER_MS)
      }
      let solto = false
      return () => {
        if (solto) return
        solto = true
        const resto = Math.max(0, get().usuarios - 1)
        set({ usuarios: resto })
        if (resto === 0) pararRelogio()
      }
    },

    /** Ao sair da conta: nenhum processo fica na memória. */
    limpar() {
      lendo = null
      outraLeitura = false
      pararRelogio()
      set({ processos: null, feitos: null, erroLeitura: null, usuarios: 0 })
    },
  }
})

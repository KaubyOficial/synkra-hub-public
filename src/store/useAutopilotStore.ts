import { create } from 'zustand'
import { MODO_NUVEM } from '../lib/modo.ts'
import { ap, ApErro, type ApBotao, type ApEstado, type ApHealth, type ApInbox, type ApPendencias } from '../lib/autopilot.ts'

export interface ApEvento {
  tipo: string
  quando: string
  projeto?: string
  item?: string
  [k: string]: unknown
}

interface AutopilotState {
  /** null = ainda não perguntou; false = a API (5296) não respondeu */
  online: boolean | null
  precisaSenha: boolean
  health: ApHealth | null
  estado: ApEstado | null
  inbox: ApInbox | null
  /** Épico 05 · 05.5: o PENDENCIAS.md (só leitura) — o rodapé "N pendências" dos cards do grid */
  pendencias: ApPendencias | null
  botoes: Record<string, ApBotao>
  erro: string | null
  carregando: boolean
  /** o último evento do SSE (as telas de item escutam o do seu item) */
  ultimoEvento: ApEvento | null
  sseLigado: boolean
  carregar: () => Promise<void>
  recarregar: () => void
  entrar: (senha: string) => Promise<boolean>
  ligarSSE: () => () => void
  /** Ao sair da conta (modo nuvem): apaga tudo o que foi lido. */
  reiniciar: () => void
}

let timer: ReturnType<typeof setTimeout> | null = null
let fonte: EventSource | null = null
let usuarios = 0
// `comando_online` (08.3): o PC executou um clique feito no site; o hub local recarrega a tela e as telas de item/projeto
// (que escutam `ultimoEvento`) leem de novo — o evento leva `projeto` e `item`.
const TIPOS = ['tick', 'item_mudou', 'job_inicio', 'job_fim', 'parada', 'acao_pedida', 'comando_online']

export const useAutopilotStore = create<AutopilotState>((set, get) => ({
  online: null,
  precisaSenha: false,
  health: null,
  estado: null,
  inbox: null,
  pendencias: null,
  botoes: {},
  erro: null,
  carregando: false,
  ultimoEvento: null,
  sseLigado: false,

  reiniciar() {
    set({ online: null, precisaSenha: false, health: null, estado: null, inbox: null, pendencias: null, botoes: {}, erro: null, carregando: false, ultimoEvento: null, sseLigado: false })
  },

  async carregar() {
    set({ carregando: true })
    let health: ApHealth
    try {
      health = await ap.health()
    } catch {
      set({ online: false, carregando: false, health: null })
      return
    }
    if (health.token && !health.autenticado) {
      set({ online: true, precisaSenha: true, health, carregando: false })
      return
    }
    try {
      const [estado, inbox, botoes, pendencias] = await Promise.all([
        ap.estado(),
        ap.inbox(),
        Object.keys(get().botoes).length ? Promise.resolve({ botoes: get().botoes }) : ap.botoes(),
        // o rodapé dos cards é enfeite: se a leitura falhar, fica o que já havia (não derruba o inbox)
        ap.pendencias().catch(() => get().pendencias),
      ])
      set({
        online: true,
        precisaSenha: false,
        health,
        estado,
        inbox,
        pendencias,
        botoes: botoes.botoes,
        erro: null,
        carregando: false,
      })
    } catch (e) {
      if (e instanceof ApErro && e.status === 401) set({ online: true, precisaSenha: true, health, carregando: false })
      else set({ online: true, health, erro: e instanceof Error ? e.message : String(e), carregando: false })
    }
  },

  recarregar() {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      void get().carregar()
    }, 300)
  },

  async entrar(senha: string) {
    try {
      await ap.entrar(senha)
    } catch {
      return false
    }
    await get().carregar()
    return !get().precisaSenha
  },

  ligarSSE() {
    // Modo nuvem: não há SSE (o site consulta a cada 20 s); nenhum pedido sai para /autopilot.
    if (MODO_NUVEM) return () => undefined
    usuarios += 1
    if (!fonte && typeof EventSource !== 'undefined') {
      fonte = new EventSource('/autopilot/eventos', { withCredentials: true })
      fonte.onopen = () => set({ sseLigado: true })
      fonte.onerror = () => set({ sseLigado: false })
      for (const t of TIPOS) {
        fonte.addEventListener(t, (ev) => {
          let dado: ApEvento = { tipo: t, quando: new Date().toISOString() }
          try {
            dado = JSON.parse((ev as MessageEvent).data) as ApEvento
          } catch {
            /* evento sem corpo */
          }
          set({ ultimoEvento: dado })
          get().recarregar()
        })
      }
    }
    return () => {
      usuarios -= 1
      if (usuarios <= 0 && fonte) {
        fonte.close()
        fonte = null
        usuarios = 0
        set({ sseLigado: false })
      }
    }
  },
}))

import { create } from 'zustand'
import { Leitor } from '../lib/nuvem/leitor.ts'
import { useVisaoStore } from '../lib/nuvem/visaoStore.ts'
import { useComandosStore } from '../lib/nuvem/comandos.ts'
import { useDonosNuvem } from '../lib/nuvem/donosDados.ts'
import { useProcessosNuvem } from '../lib/nuvem/processosDados.ts'
import { useLinksStore } from '../lib/nuvem/links.ts'
import { useVistoStore } from '../lib/nuvem/visto.ts'
import { clienteAtual, definirCliente, definirPessoa, haCliente } from '../lib/nuvem/sessao.ts'
import { ErroNuvem, type ClienteNuvem, type Pessoa, type SessaoNuvem } from '../lib/nuvem/tipos.ts'
import { useAutopilotStore } from './useAutopilotStore.ts'
import { useHubStore } from './useHubStore.ts'

/**
 * Sessão do modo nuvem: quem entrou, se a conta está liberada em `pessoas`, e o pulso do PC do Alex.
 *
 * Quem precisar saber QUEM está logado (a pendência «de quem», o dono da etapa — story 08.5) lê daqui:
 *   `useNuvemStore((s) => s.pessoa)`  →  { id, nome, apelidos }   (null enquanto ninguém entrou)
 * ou, fora de componente, `pessoaAtual()`.
 */

export type StatusNuvem = 'iniciando' | 'configuracao-invalida' | 'sem-sessao' | 'nao-liberada' | 'ok'

export interface Pulso {
  /** false = a tabela `batimento` está vazia: o PC nunca enviou nada */
  temBatimento: boolean
  /** a última vez que o PC terminou um envio sem erro */
  visto_em: string | null
  /** a última vez que o PC LEU as fontes (a idade real dos dados) */
  ultimo_tick: string | null
  pausado: boolean
  /** épico 09: a troca de dono por etapa não pôde ser baixada neste tick (o PC usa a última cópia); ausente/null = tudo certo */
  donos_aviso?: string | null
}

interface NuvemState {
  status: StatusNuvem
  /** frase para a tela de entrada (sessão vencida, sem internet…) */
  aviso: string | null
  erroConfig: string | null
  pessoa: Pessoa | null
  pessoas: Pessoa[]
  email: string | null
  pulso: Pulso | null
  /** false = este aparelho está sem internet (o site mostra a última leitura que já tinha) */
  conexao: boolean
  iniciar: (abrir: () => Promise<ClienteNuvem>) => Promise<void>
  iniciarDeVerdade: (abrir: () => Promise<ClienteNuvem>) => Promise<void>
  /** só para os testes: esquece que já iniciou */
  zerarInicio: () => void
  entrar: (email: string, senha: string) => Promise<string | null>
  sair: () => Promise<void>
  sessaoExpirou: () => void
  falhouConfig: (motivo: string) => void
  definirPulso: (p: Pulso | null) => void
  definirConexao: (ok: boolean) => void
}

let desligarAviso: (() => void) | null = null
let conferindo: Promise<void> | null = null
let inicio: Promise<void> | null = null

/** Apaga TUDO o que veio do snapshot: memória do app, pedidos, leitor. Nada fica em localStorage (nunca foi gravado). */
function apagarDadosEmMemoria() {
  definirPessoa(null)
  useVisaoStore.getState().reiniciar()
  useComandosStore.getState().limpar()
  useVistoStore.getState().limpar() // o outline que estava na tela e a prova dele também são da sessão
  useLinksStore.getState().limpar() // os endereços permanentes também são dados da sessão
  useHubStore.getState().reiniciar()
  useAutopilotStore.getState().reiniciar()
  useDonosNuvem.getState().limpar() // a troca de dono por etapa também é da sessão
  useProcessosNuvem.getState().limpar() // e os processos da empresa
}

export const useNuvemStore = create<NuvemState>((set, get) => {
  async function aposSessao(sessao: SessaoNuvem) {
    if (conferindo) return conferindo
    conferindo = (async () => {
      try {
        const pessoas = await clienteAtual().pessoas()
        const eu = pessoas.find((p) => p.id === sessao.userId)
        if (!eu) {
          definirPessoa(null)
          set({ status: 'nao-liberada', email: sessao.email, pessoa: null, pessoas: [], aviso: null })
          return
        }
        definirPessoa(eu)
        set({ status: 'ok', email: sessao.email, pessoa: eu, pessoas, aviso: null })
      } catch (e) {
        if (e instanceof ErroNuvem && e.codigo === 'sessao') {
          set({ status: 'sem-sessao', aviso: 'Sua sessão venceu. Entre de novo.', pessoa: null })
        } else {
          set({ status: 'sem-sessao', aviso: 'Não deu para conferir a sua conta agora. Veja a internet e entre de novo.', pessoa: null })
        }
      } finally {
        conferindo = null
      }
    })()
    return conferindo
  }

  return {
    status: 'iniciando',
    aviso: null,
    erroConfig: null,
    pessoa: null,
    pessoas: [],
    email: null,
    pulso: null,
    conexao: true,

    iniciar(abrir) {
      // StrictMode (dev) monta duas vezes: um cliente só
      if (!inicio) inicio = get().iniciarDeVerdade(abrir)
      return inicio
    },

    async iniciarDeVerdade(abrir) {
      set({ status: 'iniciando', aviso: null })
      let cliente: ClienteNuvem
      try {
        cliente = await abrir()
      } catch (e) {
        set({ status: 'configuracao-invalida', erroConfig: e instanceof Error ? e.message : String(e) })
        return
      }
      definirCliente(cliente, new Leitor(cliente))
      desligarAviso?.()
      desligarAviso = cliente.aoMudarSessao((s) => {
        const st = get().status
        if (!s && (st === 'ok' || st === 'nao-liberada')) get().sessaoExpirou()
        else if (s && st === 'sem-sessao') void aposSessao(s)
      })
      const s = await cliente.sessao()
      if (s) await aposSessao(s)
      else set({ status: 'sem-sessao' })
    },

    async entrar(email, senha) {
      try {
        // um login NOVO começa na lista da própria pessoa (a escolha lembrada do seletor é da sessão anterior)
        useVisaoStore.getState().reiniciar()
        await clienteAtual().entrar(email, senha)
        const s = await clienteAtual().sessao()
        if (!s) return 'Não foi possível entrar. Tente de novo.'
        await aposSessao(s)
        return get().status === 'sem-sessao' ? get().aviso : null
      } catch (e) {
        return e instanceof Error ? e.message : 'Não foi possível entrar. Tente de novo.'
      }
    },

    async sair() {
      const cliente = haCliente() ? clienteAtual() : null
      apagarDadosEmMemoria()
      set({ status: 'sem-sessao', pessoa: null, pessoas: [], email: null, pulso: null, aviso: null, conexao: true })
      await cliente?.sair()
    },

    sessaoExpirou() {
      const st = get().status
      if (st !== 'ok' && st !== 'nao-liberada') return // já voltou para a entrada: nada de laço de erro
      const cliente = haCliente() ? clienteAtual() : null
      apagarDadosEmMemoria()
      set({ status: 'sem-sessao', pessoa: null, pessoas: [], email: null, pulso: null, aviso: 'Sua sessão venceu. Entre de novo.' })
      void cliente?.sair()
    },

    zerarInicio() {
      inicio = null
    },

    falhouConfig(motivo) {
      set({ status: 'configuracao-invalida', erroConfig: motivo })
    },

    definirPulso(p) {
      set({ pulso: p })
    },

    definirConexao(ok) {
      if (get().conexao !== ok) set({ conexao: ok })
    },
  }
})

/** Quem está logado agora (para quem não é componente). */
export function pessoaAtual(): Pessoa | null {
  return useNuvemStore.getState().pessoa
}

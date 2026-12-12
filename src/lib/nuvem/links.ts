import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import type { HubLink } from '../types.ts'
import { clienteAtual, haCliente } from './sessao.ts'
import type { EscopoLinks, LinhaLink } from './tipos.ts'

/**
 * Os links permanentes (08.2): a tabela `links` do Supabase, lida só por quem está logado e liberado.
 * É o ÚNICO lugar da nuvem que guarda um endereço: o `snapshot` nunca leva URL, e o site não guarda nada no navegador
 * (a memória some ao sair da conta: `limpar()`).
 *
 *  · link de ITEM  — (projeto, item, nome): o botão do inbox e da página do item abrem direto, com o PC desligado;
 *  · link de PROJETO — (projeto, item = '', nome = id do link do hub-data): a lista de links e a busca.
 *
 * Lê por escopo (os links de um projeto, ou os de projeto de todos) e só de novo depois de `VALIDADE_MS`: os
 * endereços mudam raramente e o plano grátis do Supabase limita a saída de dados.
 */

export const VALIDADE_MS = 5 * 60_000
/** Um escopo que deu erro tenta de novo logo (o clique cai no pedido ao PC enquanto isso). */
export const VALIDADE_ERRO_MS = 30_000

const SEP = '\u0001'
export const chaveLinha = (projeto: string, item: string, nome: string) => [projeto, item, nome].join(SEP)
const chaveEscopo = (e: EscopoLinks) => ('hub' in e ? 'hub' : `p${SEP}${e.projeto}`)

/** Só endereço https:// de verdade vira link clicável; qualquer outra coisa (javascript:, http:, texto) é texto. */
export function enderecoSeguro(texto: string | null | undefined): string | null {
  if (!texto) return null
  try {
    const u = new URL(texto.trim())
    return u.protocol === 'https:' ? u.href : null
  } catch {
    return null
  }
}

interface Escopo {
  estado: 'carregando' | 'pronto' | 'erro'
  /** quando a leitura terminou (relógio local, só para decidir quando ler de novo) */
  em: number
  alvo: EscopoLinks
}

interface LinksState {
  linhas: Record<string, LinhaLink>
  escopos: Record<string, Escopo>
  /** Lê o escopo se ainda não leu ou se a leitura venceu. Nunca levanta. */
  garantir: (alvo: EscopoLinks) => Promise<void>
  /** Lê de novo os escopos já pedidos cuja leitura venceu (o ciclo de 20 s chama isto). */
  renovar: () => Promise<void>
  /** Sair da conta: esquece tudo. Uma leitura que ainda estava a caminho é descartada quando chegar. */
  limpar: () => void
}

let geracao = 0

const pertence = (l: LinhaLink, alvo: EscopoLinks) => ('hub' in alvo ? l.item === '' : l.projeto === alvo.projeto && l.item !== '')

export const useLinksStore = create<LinksState>((set, get) => ({
  linhas: {},
  escopos: {},

  async garantir(alvo) {
    const k = chaveEscopo(alvo)
    const atual = get().escopos[k]
    const agora = Date.now()
    if (atual) {
      if (atual.estado === 'carregando') return
      if (agora - atual.em < (atual.estado === 'erro' ? VALIDADE_ERRO_MS : VALIDADE_MS)) return
    }
    if (!haCliente()) {
      // sem conexão com o Supabase (ainda ou mais): nada a ler, e o botão não fica esperando para sempre
      set((s) => ({ escopos: { ...s.escopos, [k]: { estado: 'erro', em: agora, alvo } } }))
      return
    }
    const minha = geracao
    set((s) => ({ escopos: { ...s.escopos, [k]: { estado: 'carregando', em: atual?.em ?? 0, alvo } } }))
    try {
      const novas = await clienteAtual().lerLinks(alvo)
      if (minha !== geracao) return
      set((s) => {
        const linhas: Record<string, LinhaLink> = {}
        for (const [c, l] of Object.entries(s.linhas)) if (!pertence(l, alvo)) linhas[c] = l
        for (const l of novas) linhas[chaveLinha(l.projeto, l.item, l.nome)] = l
        return { linhas, escopos: { ...s.escopos, [k]: { estado: 'pronto', em: Date.now(), alvo } } }
      })
    } catch {
      if (minha !== geracao) return
      // as linhas que já estavam lidas ficam; o botão cai no pedido ao PC até a próxima tentativa
      set((s) => ({ escopos: { ...s.escopos, [k]: { estado: 'erro', em: Date.now(), alvo } } }))
    }
  },

  async renovar() {
    await Promise.all(Object.values(get().escopos).map((e) => get().garantir(e.alvo)))
  },

  limpar() {
    geracao += 1
    set({ linhas: {}, escopos: {} })
  },
}))

export type SituacaoLink = 'ok' | 'carregando' | 'sem-linha'

/** O endereço permanente do link de ITEM `nome`. `sem-linha` = a leitura terminou e não há linha (ou ela não é https). */
export function useLinkPermanente(projeto: string, item: string, nome: string): { url: string | null; situacao: SituacaoLink } {
  useEffect(() => {
    void useLinksStore.getState().garantir({ projeto })
  }, [projeto])
  const linha = useLinksStore((s) => s.linhas[chaveLinha(projeto, item, nome)])
  const estado = useLinksStore((s) => s.escopos[chaveEscopo({ projeto })]?.estado)
  const url = linha ? enderecoSeguro(linha.url) : null
  if (url) return { url, situacao: 'ok' }
  return { url: null, situacao: estado === 'pronto' || estado === 'erro' ? 'sem-linha' : 'carregando' }
}

/** O endereço de um link de PROJETO (hub-data), só se a linha é DESTE link (mesmo título) e é https; senão `''`. */
export function urlDoLinkDoHub(linhas: Record<string, LinhaLink>, l: HubLink): string {
  const linha = linhas[chaveLinha(l.projectId, '', l.id)]
  if (!linha || linha.rotulo !== l.label) return ''
  return enderecoSeguro(linha.url) ?? ''
}

/** O resolvedor de endereços dos links de projeto (liga a leitura da tabela). Para o gancho do modo nuvem. */
export function useResolvedorDeLinksDoHub(): (l: HubLink) => string {
  useEffect(() => {
    void useLinksStore.getState().garantir({ hub: true })
  }, [])
  const linhas = useLinksStore((s) => s.linhas)
  return useMemo(() => (l: HubLink) => urlDoLinkDoHub(linhas, l), [linhas])
}

import { create } from 'zustand'
import { visaoValida, type Visao } from '../pessoa.ts'

/**
 * A escolha do seletor «Alex | Sam | Empresa» (story 08.5, só no modo nuvem).
 *
 *  · Quem entrou abre na lista DELE/DELA (ou na «Empresa», se a conta não casa com ninguém do PC): isso é calculado em
 *    `ligarGanchos` — aqui só mora o que a pessoa ESCOLHEU.
 *  · A escolha fica lembrada neste aparelho (localStorage, tudo em try/catch: navegador sem storage = vale só na aba) e
 *    só vale para a MESMA conta. Um login novo (`reiniciar`, chamado por `entrar`/`sair`/sessão vencida) começa de novo
 *    na lista da própria pessoa. Recarregar a página com a sessão aberta mantém a escolha.
 *  · Nada do snapshot é guardado: só `{pessoa, ver}`.
 */
const CHAVE = 'synkra_visao'

export interface Lembrada {
  pessoa: string
  ver: Visao
}

function ler(): Lembrada | null {
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE) ?? 'null') as Partial<Lembrada> | null
    return v && typeof v.pessoa === 'string' && visaoValida(v.ver) ? { pessoa: v.pessoa, ver: v.ver } : null
  } catch {
    return null
  }
}

function gravar(l: Lembrada | null) {
  try {
    if (l) localStorage.setItem(CHAVE, JSON.stringify(l))
    else localStorage.removeItem(CHAVE)
  } catch {
    /* sem storage: a escolha vale só nesta aba */
  }
}

interface VisaoState {
  lembrada: Lembrada | null
  escolher: (pessoaId: string, ver: Visao) => void
  reiniciar: () => void
}

export const useVisaoStore = create<VisaoState>((set) => ({
  lembrada: ler(),
  escolher(pessoaId, ver) {
    const l = { pessoa: pessoaId, ver }
    gravar(l)
    set({ lembrada: l })
  },
  reiniciar() {
    gravar(null)
    set({ lembrada: null })
  },
}))

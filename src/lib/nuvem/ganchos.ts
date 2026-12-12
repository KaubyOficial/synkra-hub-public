import { useDonosDoPc } from '../donosLocal.ts'
import type { DonosUso } from '../donos.ts'
import { OLHAR_LOCAL, type Olhar } from '../pessoa.ts'
import type { HubLink } from '../types.ts'
import { SEM_PROCESSOS, type ProcessosUso } from '../processos.ts'
import type { Comando, Pessoa } from './tipos.ts'

/**
 * Os ganchos (hooks) do modo nuvem que as telas compartilhadas usam (Botoes, Ajustes…).
 *
 * No hub local eles não fazem nada (devolvem listas vazias constantes). A raiz do modo nuvem
 * (`src/nuvem/Raiz.tsx`) troca por os de verdade ANTES de desenhar a primeira tela. Assim as telas não
 * importam a fila de pedidos (nem o Supabase) e o pacote do modo local fica sem eles.
 */

export const SEM_PEDIDOS: readonly Comando[] = []
export const SEM_CHAVES: readonly string[] = []
export const SEM_PESSOAS: { euId: string | null; pessoas: readonly Pessoa[] } = { euId: null, pessoas: [] }

/** No hub local o endereço do link é o que veio no dado (`url`). */
const ENDERECO_LOCAL = (l: HubLink): string => l.url

export const ganchos = {
  /** 08.2: o endereço de um link de PROJETO. Local: o do dado. Nuvem: o da tabela `links` (vazio = «indisponível online»). */
  useEnderecoDeLink: (): ((l: HubLink) => string) => ENDERECO_LOCAL,
  /** Todos os pedidos recentes (de qualquer pessoa), do mais antigo para o mais novo. */
  usePedidos: (): readonly Comando[] => SEM_PEDIDOS,
  /** Chaves de pedidos cuja resposta se perdeu na rede e ainda estão sendo conferidas. */
  useIncertos: (): readonly string[] => SEM_CHAVES,
  /** Quem está logado e quem são as duas pessoas (para escrever «pedido de Sam»). */
  usePessoas: (): { euId: string | null; pessoas: readonly Pessoa[] } => SEM_PESSOAS,
  /** 08.5: quem olha e de quem é a lista que o Início mostra. No hub local: o Alex, a lista do Alex, como sempre. */
  useOlhar: (): Olhar => OLHAR_LOCAL,
  /**
   * 09.2: a troca de dono por etapa (ler a tabela `donos`, trocar, voltar ao padrão). Hub local: pela API do PC, que grava na
   * nuvem. Nuvem: direto no Supabase (funciona com o PC desligado).
   */
  useDonos: (): DonosUso => useDonosDoPc(),
  /**
   * 09.5: os processos da empresa (lista com cadência, «feito» à mão). Hub local: `disponivel = false` (o PC não escreve nestas
   * tabelas: a lista vive na nuvem). Nuvem: direto no Supabase, sem passar pelo PC (funciona com ele desligado).
   */
  useProcessos: (): ProcessosUso => SEM_PROCESSOS,
}

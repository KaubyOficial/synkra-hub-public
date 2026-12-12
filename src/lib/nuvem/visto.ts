import { create } from 'zustand'

/**
 * Aprovação ONLINE que não vence em 24 h (decisão de projeto) — o lado da tela. Contrato completo e o que o PC confere:
 * docs/nuvem/08-comandos.md §9.
 *
 * Só três botões (`APROVACOES_DURAVEIS`) ficam guardados até o PC ligar, e cada um só sai com a PROVA do que a pessoa VIU:
 *
 *  · outline — `{v, etapa, outline: {arquivo, versao, sha256}}`. A impressão (sha256 dos bytes do arquivo) chega JUNTO do texto, na
 *    mesma leitura (`ap.arquivoComProva`); a tela só a registra aqui (`mostrar`) DEPOIS que esse texto está desenhado. Um
 *    recarregamento posterior nunca troca a impressão sem trocar o texto: o par vive junto e vai embora junto.
 *  · escrita final — `{v, etapa, doc}`: a impressão do Doc que o PC publicou no próprio item (sem URL, sem id).
 *
 * Sem prova, o botão online fica desligado, com a razão escrita. A prova nunca é lida de nenhum outro lugar.
 */

export const ETAPA_OUTLINE = 'roteiro.aprovar'
export const ETAPA_ESCRITA = 'roteiro.otimizar'

/** A lista branca (espelho de `provas.DURAVEIS` no PC): nome do botão → etapa em que ele existe. */
export const APROVACOES_DURAVEIS: Readonly<Record<string, string>> = {
  aprovar_outline: ETAPA_OUTLINE,
  aprovar_outline_com_problemas: ETAPA_OUTLINE,
  escrita_final_ok: ETAPA_ESCRITA,
}

export const ehAprovacaoDuravel = (nome: string): boolean => Object.prototype.hasOwnProperty.call(APROVACOES_DURAVEIS, nome)

export interface ProvaOutline {
  v: 1
  etapa: typeof ETAPA_OUTLINE
  outline: { arquivo: string; versao: number; sha256: string }
}

export interface ProvaEscrita {
  v: 1
  etapa: typeof ETAPA_ESCRITA
  doc: string
}

export type ProvaAprovacao = ProvaOutline | ProvaEscrita

const RE_SHA = /^[0-9a-f]{64}$/
const RE_DOC = /^[0-9a-f]{32}$/
const RE_ARQUIVO = /^outline(?:\.v\d{1,3})?\.md$/

const mesmasChaves = (o: Record<string, unknown>, chaves: string[]) => {
  const k = Object.keys(o)
  return k.length === chaves.length && chaves.every((c) => k.includes(c))
}

/** A prova do outline que veio do PC — só se o formato é EXATAMENTE o contrato (a tela não inventa nem completa). */
export function lerProvaDoOutline(x: unknown): ProvaOutline | null {
  if (!x || typeof x !== 'object') return null
  const p = x as Record<string, unknown>
  if (!mesmasChaves(p, ['v', 'etapa', 'outline']) || p.v !== 1 || p.etapa !== ETAPA_OUTLINE) return null
  const o = p.outline as Record<string, unknown> | null
  if (!o || typeof o !== 'object' || !mesmasChaves(o, ['arquivo', 'versao', 'sha256'])) return null
  if (typeof o.arquivo !== 'string' || !RE_ARQUIVO.test(o.arquivo)) return null
  if (typeof o.versao !== 'number' || !Number.isInteger(o.versao) || o.versao < 1 || o.versao > 999) return null
  if (typeof o.sha256 !== 'string' || !RE_SHA.test(o.sha256)) return null
  return { v: 1, etapa: ETAPA_OUTLINE, outline: { arquivo: o.arquivo, versao: o.versao, sha256: o.sha256 } }
}

export function lerProvaDaEscrita(x: unknown): ProvaEscrita | null {
  if (!x || typeof x !== 'object') return null
  const p = x as Record<string, unknown>
  if (!mesmasChaves(p, ['v', 'etapa', 'doc']) || p.v !== 1 || p.etapa !== ETAPA_ESCRITA) return null
  if (typeof p.doc !== 'string' || !RE_DOC.test(p.doc)) return null
  return { v: 1, etapa: ETAPA_ESCRITA, doc: p.doc }
}

export const chaveDoItem = (projeto: string, item: string): string => `${projeto}|${item}`

interface VistoState {
  /** O outline que está DESENHADO na tela agora, por item: a prova que veio junto desse texto. */
  outline: Record<string, ProvaOutline>
  mostrar: (projeto: string, item: string, prova: ProvaOutline) => void
  esquecer: (projeto: string, item: string) => void
  limpar: () => void
}

export const useVistoStore = create<VistoState>((set) => ({
  outline: {},
  mostrar: (projeto, item, prova) => set((s) => ({ outline: { ...s.outline, [chaveDoItem(projeto, item)]: prova } })),
  esquecer: (projeto, item) =>
    set((s) => {
      const { [chaveDoItem(projeto, item)]: _fora, ...resto } = s.outline
      void _fora
      return { outline: resto }
    }),
  limpar: () => set({ outline: {} }),
}))

export const MOTIVO_OUTLINE_SEM_TEXTO =
  'Para aprovar online, o texto do outline precisa estar carregado aqui na tela. O botão liga sozinho assim que ele aparecer.'
export const MOTIVO_ESCRITA_SEM_DOC =
  'O PC ainda não informou qual é o Doc deste roteiro, então não dá para aprovar online agora. Espere a próxima leitura (até 1 minuto).'
export const MOTIVO_OUTRA_ETAPA = 'Este item já não está na etapa deste botão. A tela vai se atualizar.'

interface ItemDaProva {
  projeto: string
  item: string
  etapa: string
  prova_escrita?: unknown
}

/**
 * A prova que o clique de `nome` leva, ou o MOTIVO (em português) de o botão online estar desligado. Botão fora da lista branca:
 * `{ prova: null, motivo: null }` (não precisa de prova).
 */
export function provaDaAprovacao(
  nome: string,
  item: ItemDaProva,
  visto: ProvaOutline | undefined,
): { prova: ProvaAprovacao | null; motivo: string | null } {
  if (!ehAprovacaoDuravel(nome)) return { prova: null, motivo: null }
  if (item.etapa !== APROVACOES_DURAVEIS[nome]) return { prova: null, motivo: MOTIVO_OUTRA_ETAPA }
  if (APROVACOES_DURAVEIS[nome] === ETAPA_OUTLINE) {
    return visto ? { prova: visto, motivo: null } : { prova: null, motivo: MOTIVO_OUTLINE_SEM_TEXTO }
  }
  const p = lerProvaDaEscrita(item.prova_escrita)
  return p ? { prova: p, motivo: null } : { prova: null, motivo: MOTIVO_ESCRITA_SEM_DOC }
}

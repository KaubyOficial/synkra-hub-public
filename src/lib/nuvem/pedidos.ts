import type { Comando, NovoComando } from './tipos.ts'
import { ehAprovacaoDuravel } from './visto.ts'

/**
 * Regras PURAS dos pedidos (sem store, sem rede): quem decide «é o mesmo pedido», se está aberto e o que
 * dizer de cada estado. Ficam separadas de `comandos.ts` para as telas as importarem sem puxar a fila inteira.
 */

export const JANELA_RECENTES_MS = 24 * 3600_000

export type ChaveComando = string

type Identidade = Pick<NovoComando, 'tipo' | 'nome' | 'projeto' | 'item'> & { args?: Record<string, unknown> }

function ordenado(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(ordenado)
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, x]) => [k, ordenado(x)]),
    )
  }
  return v
}

/**
 * «O mesmo pedido»: ação e link = o mesmo botão no mesmo item (não importa o texto digitado); pedido de
 * edição do hub = o mesmo pedido com os mesmos argumentos (duas tarefas diferentes andam em paralelo).
 */
export function chaveDe(c: Identidade): ChaveComando {
  const base = `${c.tipo}|${c.nome}|${c.projeto ?? ''}|${c.item ?? ''}`
  return c.tipo === 'hub' ? `${base}|${JSON.stringify(ordenado(c.args ?? {}))}` : base
}

export const ABERTO: ReadonlySet<string> = new Set(['pendente', 'executando'])
export const estaAberto = (c: Pick<Comando, 'status'>) => ABERTO.has(c.status)

/** O pedido mais novo para esta chave (aberto, ou o último que terminou). */
export function ultimoDaChave(lista: Record<number, Comando>, chave: ChaveComando): Comando | undefined {
  let achado: Comando | undefined
  for (const c of Object.values(lista)) {
    if (chaveDe(c) !== chave) continue
    if (!achado || c.id > achado.id) achado = c
  }
  return achado
}

export function haAbertoComPrefixo(lista: Record<number, Comando>, prefixo: string): boolean {
  return Object.values(lista).some((c) => estaAberto(c) && chaveDe(c).startsWith(prefixo))
}

/** Aprovação que NÃO vence em 24 h (decisão de projeto): fica guardada até o PC ligar. Só `tipo: acao` e só os 3 botões da lista branca. */
export function ehDuravel(c: Pick<Comando, 'tipo' | 'nome'>): boolean {
  return c.tipo === 'acao' && ehAprovacaoDuravel(c.nome)
}

/** Os textos com que o PC recusa uma aprovação que mudou (ele escreve a frase inteira; a tela a mostra como veio). */
const RECUSA_DE_APROVACAO = /^(Mudou depois da sua aprovação|Não deu para confirmar no último instante)/

/** Frase curta do andamento, em português simples. Passe o comando inteiro: o botão de aprovação tem frases próprias. */
export function rotuloStatus(c: Pick<Comando, 'status' | 'mensagem'> & Partial<Pick<Comando, 'tipo' | 'nome'>>): string {
  const duravel = !!c.tipo && !!c.nome && ehDuravel({ tipo: c.tipo, nome: c.nome })
  switch (c.status) {
    case 'pendente':
      return duravel ? 'Aprovado, esperando o PC' : 'na fila'
    case 'executando':
      return 'executando'
    case 'feito':
      return 'feito'
    default:
      if (duravel && c.mensagem && RECUSA_DE_APROVACAO.test(c.mensagem)) return c.mensagem
      return c.mensagem ? `deu erro: ${c.mensagem}` : 'deu erro'
  }
}

/** Há mais tempo que isso, um pedido terminado já não precisa aparecer em lugar nenhum. */
export const VISIVEL_DEPOIS_DE_TERMINAR_MS = 10 * 60_000
/** Uma aprovação recusada fica à vista por mais tempo: quem volta no dia seguinte precisa ler POR QUE ela não valeu. */
export const VISIVEL_APROVACAO_RECUSADA_MS = 24 * 3600_000

export function terminouRecente(c: Comando, agora = Date.now()): boolean {
  if (estaAberto(c)) return true
  const t = Date.parse(c.executado_em ?? c.criado_em)
  const janela = ehDuravel(c) && c.status === 'erro' ? VISIVEL_APROVACAO_RECUSADA_MS : VISIVEL_DEPOIS_DE_TERMINAR_MS
  return Number.isNaN(t) ? false : agora - t < janela
}

/** Pedido que só espera o PC ligar (aprovação guardada): não precisa do ciclo curto de 5 s, o de 20 s basta. */
export function soEsperaOPc(c: Pick<Comando, 'tipo' | 'nome' | 'status'>): boolean {
  return ehDuravel(c) && c.status === 'pendente'
}

/** Os campos de texto livre que o PC lê como argumento de um comando: um «-» na frente seria lido como opção. */
export const CAMPOS_SEM_TRACO = ['fala', 'titulo'] as const

/** O aviso (antes de enviar) para texto que começa com «-», depois de espaços e linhas em branco; `null` = pode enviar.
 *  O PC recusa o mesmo texto («o texto não pode começar com «-»») — a regra é a de `comandos.py`. */
export function avisoDeTraco(campo: string, valor: string): string | null {
  if (!(CAMPOS_SEM_TRACO as readonly string[]).includes(campo)) return null
  return valor.trimStart().startsWith('-')
    ? 'O texto não pode começar com «-» (o PC o leria como uma opção). Comece com uma palavra.'
    : null
}

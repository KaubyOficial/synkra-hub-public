/**
 * A fonte «nuvem» das mesmas funções de `src/lib/autopilot.ts` (`ap`) e `src/lib/api.ts` (`api`):
 * lê da tabela `snapshot` e escreve na fila `comandos`. As telas não sabem a diferença
 * (contrato das chaves: docs/nuvem/08-respostas.md).
 *
 * Nenhuma função daqui faz `fetch` para /api nem /autopilot.
 */
import {
  ApErro,
  type ApAgente,
  type ApBotao,
  type ApConfig,
  type ApEstado,
  type ApGrafo,
  type ApHealth,
  type ApInbox,
  type ApItem,
  type ApItemDetalhe,
  type ApLog,
  type ApMapaProjeto,
  type ApPendencias,
  type ApResposta,
  type CamposAcao,
} from '../autopilot.ts'
import type { HubData, TaskStatus } from '../types.ts'
import { useHubStore } from '../../store/useHubStore.ts'
import { useNuvemStore } from '../../store/useNuvemStore.ts'
import { atualizarAgora } from './ciclo.ts'
import { useComandosStore } from './comandos.ts'
import { ChaveAusente } from './leitor.ts'
import { leitorAtual } from './sessao.ts'
import { ErroNuvem, type Comando, type NovoComando } from './tipos.ts'
import { tituloAlterado } from '../tarefa.ts'

/** Mais velho que isso, o PC do Alex é considerado desligado ou sem internet. */
export const LIMITE_PC_MIN = 3

const enc = encodeURIComponent

function traduzir(e: unknown): Error {
  if (e instanceof ApErro) return e
  if (e instanceof ErroNuvem) {
    if (e.codigo === 'sessao') {
      useNuvemStore.getState().sessaoExpirou()
      return new ApErro(401, e.message)
    }
    return new ApErro(e.codigo === 'rede' ? 503 : 500, e.message)
  }
  return e instanceof Error ? e : new Error(String(e))
}

async function ler<T>(chave: string): Promise<T> {
  const leitor = leitorAtual()
  try {
    return await leitor.ler<T>(chave)
  } catch (e) {
    if (e instanceof ChaveAusente) {
      // «o PC ainda não enviou nada» (primeiro uso) é diferente de «esta chave não sobe» (log, item sem gente)
      const [leitura, pulso] = await Promise.all([leitor.leitura().catch(() => null), leitor.batimento().catch(() => null)])
      throw new ApErro(404, !leitura && !pulso ? 'o PC ainda não enviou nada' : 'detalhe só no PC')
    }
    throw traduzir(e)
  }
}

// ── Leituras (`ap.*`) ─────────────────────────────────────────────────────────

async function health(): Promise<ApHealth> {
  const leitor = leitorAtual()
  try {
    const [leitura, pulso] = await Promise.all([leitor.leitura(), leitor.batimento()])
    const visto = pulso ? Date.parse(pulso.visto_em) : NaN
    const vivo = !Number.isNaN(visto) && Date.now() - visto <= LIMITE_PC_MIN * 60_000
    return {
      ok: true,
      versao: leitura?.versao ?? pulso?.versao ?? '',
      token: false,
      autenticado: true,
      daemon: {
        vivo,
        ultimo_tick: leitura?.ultimo_tick ?? null,
        pausado: pulso ? pulso.daemon === 'pausado' : !!leitura?.pausado,
        tick_segundos: leitura?.tick_segundos ?? null,
      },
    }
  } catch (e) {
    throw traduzir(e)
  }
}

const estado = () => ler<ApEstado>('/autopilot/estado')
const inbox = () => ler<ApInbox>('/autopilot/inbox')
const mapa = () => ler<{ gerado_em: string; daemon: ApEstado['daemon']; projetos: ApMapaProjeto[] }>('/autopilot/mapa')
const agentes = () => ler<{ agentes: ApAgente[] }>('/autopilot/agentes')
const pendencias = () => ler<ApPendencias>('/autopilot/pendencias')
const config = () => ler<ApConfig>('/autopilot/config')
const botoes = () => ler<{ botoes: Record<string, ApBotao> }>('/autopilot/botoes')
const loop = (p: string) => ler<ApGrafo>(`/autopilot/projetos/${enc(p)}/loop`)
const itensDoProjeto = (p: string) =>
  ler<{ projeto: string; modo: string; itens: ApItem[]; contagem: Record<string, number> }>(`/autopilot/projetos/${enc(p)}/itens`)
const item = (p: string, i: string) => ler<ApItemDetalhe>(`/autopilot/itens/${enc(p)}/${enc(i)}`)

/** `ver` é a própria chave do arquivo (docs/nuvem/08-respostas.md §1); o corpo vem em `{texto}`. */
async function arquivo(ver: string): Promise<string> {
  if (!ver.startsWith('/autopilot/itens/')) throw new ApErro(404, 'detalhe só no PC')
  const r = await ler<{ texto?: string }>(ver)
  return typeof r.texto === 'string' ? r.texto : ''
}

/** O texto do arquivo e a prova que veio na MESMA linha do banco (08.3): um não anda sem o outro. */
async function arquivoComProva(ver: string): Promise<{ texto: string; prova: unknown }> {
  if (!ver.startsWith('/autopilot/itens/')) throw new ApErro(404, 'detalhe só no PC')
  const r = await ler<{ texto?: string; prova?: unknown }>(ver)
  return { texto: typeof r.texto === 'string' ? r.texto : '', prova: r.prova ?? null }
}

function log(): Promise<ApLog> {
  return Promise.reject(new ApErro(404, 'o log ao vivo só existe no PC do Alex'))
}

function entrar(): Promise<boolean> {
  return Promise.reject(new ApErro(400, 'aqui o acesso é pela conta (e-mail e senha)'))
}

// ── Escritas: viram pedidos ───────────────────────────────────────────────────

const CAMPOS_ARGS = ['fala', 'titulo', 'politica', 'url', 'n', 'escopo'] as const

async function enfileirar(novo: NovoComando): Promise<Comando> {
  try {
    const c = await useComandosStore.getState().enviar(novo)
    void atualizarAgora()
    return c
  } catch (e) {
    throw traduzir(e)
  }
}

/** Botão do gate: `nome` = o botão do registro; `args` = só os campos preenchidos. */
async function acao(nome: string, campos: CamposAcao): Promise<ApResposta> {
  const args: Record<string, unknown> = {}
  for (const k of CAMPOS_ARGS) {
    const v = campos[k]
    if (v !== undefined && v !== '' && v !== null) args[k] = v
  }
  // 08.3: a prova do que a pessoa viu viaja em `args.prova`, separada dos campos do botão (o PC a tira antes de executar)
  if (campos.prova !== undefined && campos.prova !== null) args.prova = campos.prova
  const c = await enfileirar({ tipo: 'acao', nome, projeto: campos.projeto, item: campos.item, args })
  // `ok` só diz que ENTROU na fila; a frase de sucesso só aparece quando o pedido fica «feito»
  return { ok: true, na_fila: true, comando_id: c.id, mensagem: 'na fila' }
}

/** `abrir ↗` online, só de RESERVA (08.2): o link permanente abre da tabela `links`; isto é para o que ainda não tem linha. O PC devolve o endereço em `mensagem` (vale 10 min). Quem mostra é `AbrirLink`. */
export function pedirLink(projeto: string, item: string, nome: string): Promise<Comando> {
  return enfileirar({ tipo: 'abrir_link', nome, projeto, item, args: {} })
}

async function salvarConfig(c: { modos?: Record<string, string>; tick_segundos?: number; pausado?: boolean }): Promise<ApConfig> {
  if (c.tick_segundos !== undefined) throw new ApErro(400, 'o tempo do ciclo só muda no PC')
  const args: Record<string, unknown> = {}
  if (c.modos && Object.keys(c.modos).length) args.modos = c.modos
  if (c.pausado !== undefined) args.pausado = c.pausado
  if (!Object.keys(args).length) return { ...(await config()), mudou: [] }
  await enfileirar({ tipo: 'hub', nome: 'config', projeto: null, item: null, args })
  return { ...(await config()), mudou: [] }
}

export const apNuvem = {
  health,
  entrar,
  estado,
  inbox,
  itensDoProjeto,
  item,
  arquivo,
  arquivoComProva,
  log,
  loop,
  mapa,
  agentes,
  pendencias,
  config,
  salvarConfig,
  botoes,
  acao,
}

// ── `api.*` (write-back do hub) ───────────────────────────────────────────────

interface TaskBody {
  projectId: string
  taskId: string
  tituloEsperado?: string
}

/** As tarefas são endereçadas por POSIÇÃO: um pedido atrasado numa lista mudada acertaria a tarefa errada.
 *  Por isso vai o título que quem clicou estava vendo, e o PC recusa se a posição já não tiver esse título. */
function titulo(b: TaskBody): string {
  if (!b.tituloEsperado) throw new ErroNuvem('outro', 'Faltou o nome da tarefa neste pedido. Recarregue a página e tente de novo.')
  // 08.5: o título que a nuvem mostra NÃO é o do arquivo (tinha link ou dado protegido): o PC recusaria sempre; nem pede
  if (tituloAlterado({ title: b.tituloEsperado })) {
    throw new ErroNuvem('outro', 'Esta tarefa tem um link ou um dado protegido no título: só dá para mudá-la no PC.')
  }
  return b.tituloEsperado
}

async function pedidoDoHub(novo: NovoComando, aoEntrar?: (id: number) => void, aoFalhar?: () => void): Promise<{ ok: true; mtime: number }> {
  try {
    const c = await enfileirar(novo)
    aoEntrar?.(c.id)
    return { ok: true, mtime: 0 }
  } catch (e) {
    aoFalhar?.()
    throw e
  }
}

export const apiNuvem = {
  getData: () => ler<HubData>('/api/data'),
  patchTask: (b: TaskBody & { status?: TaskStatus; due?: string | null }) => {
    const args: Record<string, unknown> = { taskId: b.taskId, titulo_esperado: titulo(b) }
    if (b.status !== undefined) args.status = b.status
    if (b.due !== undefined) args.due = b.due
    return pedidoDoHub(
      { tipo: 'hub', nome: 'task_patch', projeto: b.projectId, item: null, args },
      (id) => useHubStore.getState().vincularEdicao(b.projectId, b.taskId, id),
      () => useHubStore.getState().descartarEdicao(b.projectId, b.taskId),
    )
  },
  removeTask: (b: TaskBody) =>
    pedidoDoHub({ tipo: 'hub', nome: 'task_remove', projeto: b.projectId, item: null, args: { taskId: b.taskId, titulo_esperado: titulo(b) } }),
  addTask: (b: { projectId: string; title: string; status?: TaskStatus; due?: string }) => {
    const args: Record<string, unknown> = { title: b.title }
    if (b.status !== undefined) args.status = b.status
    if (b.due !== undefined) args.due = b.due
    return pedidoDoHub({ tipo: 'hub', nome: 'task_add', projeto: b.projectId, item: null, args })
  },
  addLink: (b: { projectId: string; label: string; url: string; type?: string }) => {
    const args: Record<string, unknown> = { label: b.label, url: b.url }
    if (b.type !== undefined) args.type = b.type
    return pedidoDoHub({ tipo: 'hub', nome: 'link_add', projeto: b.projectId, item: null, args })
  },
  setProgress: (projectId: string, progress: number | 'auto') =>
    pedidoDoHub({ tipo: 'hub', nome: 'progress_set', projeto: projectId, item: null, args: { progress } }),
}

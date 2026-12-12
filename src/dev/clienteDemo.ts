import type { HubData } from '../lib/types.ts'
import type { ClienteNuvem, Comando } from '../lib/nuvem/tipos.ts'
import type { ApInbox } from '../lib/autopilot.ts'
import type { LinhaDono } from '../lib/donos.ts'
import type { LinhaFeito, LinhaProcesso } from '../lib/processos.ts'
import { criarClienteFalso } from './clienteFalso.ts'
import { inboxComDonos } from './refletirDonos.ts'
import { LINKS_EXEMPLO, PESSOA_B, PESSOA_A, SENHA_EXEMPLO, dadosExemplo } from './dadosExemplo.ts'

/**
 * O «Supabase» do modo demonstração (`npm run dev:nuvem`, vite --mode nuvemdemo): troca o cliente de verdade
 * (vite.config.ts) por um em memória, com dados de exemplo e um «PC» de mentira que anda com os pedidos:
 * na fila por 4 s → executando por 3 s → feito.
 *
 * Contas: person_b@exemplo.com e person_a@exemplo.com (liberadas) e visitante@exemplo.com (entra, mas não está em
 * `pessoas`). Senha de todas: a de SENHA_EXEMPLO. Variações pela URL:
 *   ?pc=desligado  o PC parou há 25 min (faixa «Produção lida há 27 min…») e NÃO anda com nenhum pedido: o que se pede fica
 *                  «na fila» / «aprovado, esperando o PC» (os pedidos sobrevivem a recarregar a página, como no banco de verdade)
 *   ?pc=semenvio   o PC nunca enviou nada
 *   ?pedidos=erro  todo pedido termina com erro
 */

const NA_FILA_MS = 4_000
const EXECUTANDO_MS = 3_000

export async function abrirCliente(): Promise<ClienteNuvem> {
  const agora = Date.now()
  const busca = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams()
  const pc = busca.get('pc')
  const falho = busca.get('pedidos') === 'erro'

  // a sessão sobrevive a recarregar a página (como no Supabase de verdade, que guarda a sessão no navegador)
  const CHAVE_SESSAO = 'synkra-demo-sessao'
  let sessaoGuardada = null as { userId: string; email: string | null } | null
  try {
    sessaoGuardada = JSON.parse(sessionStorage.getItem(CHAVE_SESSAO) ?? 'null')
  } catch {
    sessaoGuardada = null
  }
  // os pedidos também sobrevivem a recarregar (no banco de verdade eles ficam na tabela `comandos`)
  const CHAVE_PEDIDOS = 'synkra-demo-comandos'
  let pedidosGuardados: Comando[] = []
  try {
    const lido = JSON.parse(sessionStorage.getItem(CHAVE_PEDIDOS) ?? '[]')
    if (Array.isArray(lido)) pedidosGuardados = lido as Comando[]
  } catch {
    pedidosGuardados = []
  }
  // a troca de dono por etapa também sobrevive a recarregar (no banco de verdade é a tabela `donos`)
  const CHAVE_DONOS = 'synkra-demo-donos'
  let donosGuardados: LinhaDono[] = []
  try {
    const lido = JSON.parse(sessionStorage.getItem(CHAVE_DONOS) ?? '[]')
    if (Array.isArray(lido)) donosGuardados = lido as LinhaDono[]
  } catch {
    donosGuardados = []
  }
  // os processos da empresa e os «feitos» também (no banco de verdade são as tabelas `processos` e `processo_feitos`); começam VAZIOS,
  // como no banco: a pessoa cria pela tela «Empresa»
  const CHAVE_PROCESSOS = 'synkra-demo-processos'
  let processosGuardados = { processos: [], feitos: [] } as { processos: LinhaProcesso[]; feitos: LinhaFeito[] }
  try {
    const lido = JSON.parse(sessionStorage.getItem(CHAVE_PROCESSOS) ?? 'null') as typeof processosGuardados | null
    if (lido && Array.isArray(lido.processos) && Array.isArray(lido.feitos)) processosGuardados = lido
  } catch {
    /* sem storage: vale só nesta aba */
  }
  const cliente = criarClienteFalso({
    processos: processosGuardados.processos,
    feitos: processosGuardados.feitos,
    donos: donosGuardados,
    sessao: sessaoGuardada,
    comandos: pedidosGuardados,
    pessoas: [PESSOA_B, PESSOA_A],
    contas: [
      { email: 'person_b@exemplo.com', senha: SENHA_EXEMPLO, userId: PESSOA_B.id },
      { email: 'person_a@exemplo.com', senha: SENHA_EXEMPLO, userId: PESSOA_A.id },
      { email: 'visitante@exemplo.com', senha: SENHA_EXEMPLO, userId: '00000000-0000-4000-8000-0000000000ff' },
    ],
  })

  const guardarPedidos = () => {
    try {
      sessionStorage.setItem(CHAVE_PEDIDOS, JSON.stringify(cliente.banco.comandos))
    } catch {
      /* sem storage: vale só nesta aba */
    }
  }
  const inserirDeVerdade = cliente.inserirComando.bind(cliente)
  cliente.inserirComando = async (c) => {
    const id = await inserirDeVerdade(c)
    guardarPedidos()
    return id
  }

  // 09.2: com o PC ligado, o «trabalhador» baixa a tabela `donos` no tick seguinte e refaz as pendências de cada um (o inbox sobe de novo)
  const pcAnda = pc !== 'desligado' && pc !== 'semenvio'
  const refletirDonos = () => {
    if (!pcAnda) return
    const t = Date.now()
    const inbox = dadosExemplo(t)['/autopilot/inbox'] as ApInbox
    cliente.subir('/autopilot/inbox', inboxComDonos(inbox, cliente.banco.donos), new Date(t).toISOString())
  }
  const guardarDonos = () => {
    try {
      sessionStorage.setItem(CHAVE_DONOS, JSON.stringify(cliente.banco.donos))
    } catch {
      /* sem storage: vale só nesta aba */
    }
    setTimeout(refletirDonos, 1_500)
  }
  const gravarDonosDeVerdade = cliente.gravarDonos.bind(cliente)
  cliente.gravarDonos = async (linhas) => {
    await gravarDonosDeVerdade(linhas)
    guardarDonos()
  }
  const apagarDonosDeVerdade = cliente.apagarDonos.bind(cliente)
  cliente.apagarDonos = async (projetos, etapa) => {
    await apagarDonosDeVerdade(projetos, etapa)
    guardarDonos()
  }

  // 09.5: os processos não passam pelo «PC»: o site os lê e grava direto (funciona com o PC desligado). Só se guarda para recarregar.
  const guardarProcessos = () => {
    try {
      sessionStorage.setItem(CHAVE_PROCESSOS, JSON.stringify({ processos: cliente.banco.processos, feitos: cliente.banco.feitos }))
    } catch {
      /* sem storage: vale só nesta aba */
    }
  }
  for (const m of ['criarProcesso', 'mudarProcesso', 'apagarProcesso', 'marcarFeito', 'desmarcarFeito'] as const) {
    const deVerdade = (cliente[m] as (...a: never[]) => Promise<void>).bind(cliente)
    ;(cliente as unknown as Record<string, unknown>)[m] = async (...a: never[]) => {
      await deVerdade(...a)
      guardarProcessos()
    }
  }

  // os endereços permanentes (tabela `links`): existem com o PC ligado ou desligado
  for (const l of LINKS_EXEMPLO) cliente.subirLink(l)

  cliente.aoMudarSessao((sessao) => {
    try {
      if (sessao) sessionStorage.setItem(CHAVE_SESSAO, JSON.stringify(sessao))
      else sessionStorage.removeItem(CHAVE_SESSAO)
    } catch {
      /* sem storage: vale só nesta aba */
    }
  })

  const subirTudo = (t: number, tick: number) => {
    const dados = dadosExemplo(tick)
    for (const [chave, v] of Object.entries(dados)) cliente.subir(chave, v, new Date(t).toISOString())
  }

  if (pc !== 'semenvio') {
    if (pc === 'desligado') {
      subirTudo(agora - 27 * 60_000, agora - 27 * 60_000)
      cliente.baterCoracao(new Date(agora - 25 * 60_000).toISOString())
    } else {
      subirTudo(agora, agora)
      if (cliente.banco.donos.length) refletirDonos() // recarregou a página: o PC já tinha baixado a troca
      cliente.baterCoracao(new Date(agora).toISOString())
      // o PC vivo: a cada 20 s sobe a hora da leitura e o batimento
      setInterval(() => {
        const t = Date.now()
        const leitura = dadosExemplo(t)['/_leitura'] as Record<string, unknown>
        cliente.subir('/_leitura', leitura, new Date(t).toISOString())
        cliente.baterCoracao(new Date(t).toISOString())
      }, 20_000)
    }
  }

  // o «PC» andando com os pedidos — parado quando o PC está «desligado» (nada anda: o pedido espera)
  if (pc !== 'desligado') {
    setInterval(() => {
      const t = Date.now()
      let mexeu = false
      for (const c of cliente.banco.comandos) {
        const idade = t - Date.parse(c.criado_em)
        if (c.status === 'pendente' && idade > NA_FILA_MS) {
          cliente.andar(c.id, 'executando')
          mexeu = true
        } else if (c.status === 'executando' && idade > NA_FILA_MS + EXECUTANDO_MS) {
          concluir(cliente, c, falho)
          mexeu = true
        }
      }
      if (mexeu) guardarPedidos()
    }, 500)
  }

  return cliente
}

function concluir(cliente: ReturnType<typeof criarClienteFalso>, c: Comando, falho: boolean) {
  if (falho) return cliente.andar(c.id, 'erro', 'o PC do Alex recusou o pedido (exemplo)')
  if (c.tipo === 'abrir_link') return cliente.andar(c.id, 'feito', 'https://docs.google.com/document/d/exemplo-roteiro-pais-x/edit')
  if (c.tipo === 'hub' && c.nome === 'task_patch') {
    const linha = cliente.banco.snapshot.get('/api/data')
    const dados = linha?.dados as HubData | undefined
    if (dados) {
      const a = c.args as { taskId?: string; status?: string }
      for (const p of dados.projects) for (const k of p.tasks) if (k.id === a.taskId && a.status) k.status = a.status as typeof k.status
      cliente.subir('/api/data', dados)
    }
  }
  cliente.andar(c.id, 'feito', null)
}
